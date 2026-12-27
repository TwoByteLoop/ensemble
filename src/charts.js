/** History adapters, series selection and chart drawing. */
class Charts {
  /** Show comparison only when at least two readings are visible. */
  climateView(app) {
    const rows = app.climate.flatMap((g) => g.rows);
    return (
      (rows.filter((x) => x.compare && x.temp).length >= 2
        ? B(
            "trend:compare",
            I("activity", 19) +
              esc(this.chartSource("compare").title) +
              " · " +
              app.comparison_days +
              " days",
            "wide",
          )
        : "") +
      join(
        app.climate,
        (g) =>
          section(g.name) +
          list(
            join(g.rows, (r) =>
              line(
                "temp",
                r.name,
                [r.temp && this.value(r.temp), r.humidity && this.value(r.humidity)]
                  .filter(Boolean)
                  .join(" · "),
                "trend:row:" + rows.indexOf(r),
              ),
            ),
          ),
      )
    );
  }

  /** Resolve visible series in the same order as the metric selector. */
  chartSource(kind, key) {
    const p = this.d.pages.apps,
      rows = p.climate.flatMap((g) => g.rows);
    if (kind === "compare")
      return {
        title:
          p.comparison_title ||
          rows
            .filter((r) => r.compare && r.temp)
            .map((r) => r.name)
            .join(" and "),
        days: p.comparison_days,
        series: rows.filter((x) => x.compare && x.temp).map((x) => [x.name, x.temp]),
      };
    if (kind === "row") {
      const row = rows[Number(key)];
      return {
        title: row.name,
        days: (p.atmosphere?.history_hours || 72) / 24,
        series: [
          ["Temperature", row.temp],
          ["Humidity", row.humidity],
        ].filter((x) => x[1]),
      };
    }
    const [room, readings] = Object.entries(p.air)[Number(key)];
    return {
      title: room,
      days: (p.atmosphere?.history_hours || 72) / 24,
      series: Object.entries(readings).map(([label, id]) => [label.toUpperCase(), id]),
    };
  }

  /** Pin a trend to its entities. Array indexes may change during a live refresh. */
  resolveTrend(panel) {
    const [, kind, key] = panel;
    const app = this.d.pages.apps;
    if (!app) return false;
    const entries =
      kind === "air"
        ? Object.entries(app.air || {})
        : (app.climate || []).flatMap((group) => group.rows);
    const identity = (item) => JSON.stringify(kind === "air" ? item : [item.temp, item.humidity]);
    if (kind === "compare") {
      const ids = entries.filter((item) => item.compare && item.temp).map(identity);
      if (ids.length < 2) return false;
      panel.identity ??= JSON.stringify(ids);
      return panel.identity === JSON.stringify(ids);
    }
    if (!panel.identity && entries[key]) panel.identity = identity(entries[key]);
    const index = entries.findIndex((item) => identity(item) === panel.identity);
    if (index < 0) return false;
    panel[2] = String(index);
    return Boolean(this.chartSource(kind, index).series[this.chartIndex]);
  }

  /** Aggregate thermostat events by HA civil day, weighting each reading by
   * its duration. Invalid samples end the interval instead of extending it.
   * Find the first millisecond of each local date, including 23/25-hour days.
   */
  dailyTemperature(points, timeZone, from, until) {
    const date = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const days = new Map();
    function dayStart(t) {
      const label = date.format(t);
      if (!days.has(label)) {
        let left = t - 36 * 3600000,
          right = t;
        while (right - left > 1) {
          const mid = Math.floor((left + right) / 2);
          if (date.format(mid) === label) right = mid;
          else left = mid;
        }
        days.set(label, right);
      }
      return days.get(label);
    }
    const bins = new Map();
    const sorted = points.filter((point) => Number.isFinite(point.t)).sort((a, b) => a.t - b.t);
    for (const [i, point] of sorted.entries()) {
      if (!Number.isFinite(point.y)) continue;
      const stop = Math.min(sorted[i + 1]?.t ?? until, until);
      let cursor = Math.max(point.t, from);
      while (cursor < stop) {
        const start = dayStart(cursor);
        const end = Math.min(stop, dayStart(start + 36 * 3600000));
        if (end <= cursor) break;
        const bin = bins.get(start) || {
          t: start,
          min: point.y,
          max: point.y,
          total: 0,
          elapsed: 0,
        };
        bin.min = Math.min(bin.min, point.y);
        bin.max = Math.max(bin.max, point.y);
        bin.total += point.y * (end - cursor);
        bin.elapsed += end - cursor;
        bins.set(start, bin);
        cursor = end;
      }
    }
    return Array.from(bins.values(), ({ t, min, max, total, elapsed }) => ({
      t,
      min,
      max,
      y: total / elapsed,
    }));
  }

  trendHours(parts, days) {
    // The legacy paired comparison has its own configurable duration.
    if (parts[1] === "compare") return parts.hours || days * 24;
    return this.rangeHours(parts, parts[1] === "air" ? "air_quality" : "climate");
  }

  /** Ignore late responses when a panel or its selected series has changed. */
  async loadTrend(parts) {
    const [, kind, key] = parts;
    const chart = this.chartSource(kind, key);
    const one = chart.series[this.chartIndex];
    const compare = kind === "compare",
      ids = compare ? chart.series.map((x) => x[1]) : [one[1]];
    const hours = this.trendHours(parts, chart.days);
    const { from, until } = this.windowFor(parts, hours);
    parts.plotWindow = { from, until };
    const seq = ++this.plotRequest;
    this.plot = null;
    this.draw(true);
    // Statistics and thermostat attributes have different wire formats. Isolate failed series.
    const rows = await Promise.all(
      ids.map(async (id) => {
        const history = id.startsWith("climate.");
        const request = history
          ? {
              type: "history/history_during_period",
              entity_ids: [id],
              significant_changes_only: false,
            }
          : {
              type: "recorder/statistics_during_period",
              statistic_ids: [id],
              period: compare ? "day" : "hour",
              types: ["min", "mean", "max"],
            };
        try {
          const out = await this.h.callWS({
            ...request,
            start_time: new Date(from).toISOString(),
            end_time: new Date(until).toISOString(),
          });
          const raw = (out[id] || []).map((x) => {
            const y = history ? x.a?.current_temperature : x.mean;
            return { t: history ? x.lu * 1000 : x.start, y, min: x.min ?? y, max: x.max ?? y };
          });
          const points = raw.filter(
            (x) => x.t >= from && x.t < until && [x.t, x.y, x.min, x.max].every(Number.isFinite),
          );
          if (!history || !compare) return points;
          return this.dailyTemperature(raw, this.h.config?.time_zone || "UTC", from, until);
        } catch {
          // Keep other series visible even when one recorder request fails.
          return null;
        }
      }),
    );
    if (this.stack.at(-1) === parts && seq === this.plotRequest) {
      this.plotFailures = rows.filter((row) => row === null).length;
      this.plot = rows.map((row) => row || []);
      this.draw(true);
    }
  }

  /** Draw discontinuities across missing intervals. Compare daily ranges on one scale. */
  trendView(kind, key) {
    const { series, title, days } = this.chartSource(kind, key);
    const compare = kind === "compare";
    const chips = compare
      ? ""
      : '<div class="atmo-tabs air-series">' +
        join(series, ([name], i) =>
          B(
            "series:" + i,
            esc(name === "PM2.5" ? "PM₂.₅" : name),
            "task" + (this.chartIndex === i ? " selected" : ""),
          ),
        ) +
        "</div>";
    const shown = compare ? series : [series[this.chartIndex]];
    if (kind === "air") {
      const parts = this.stack.at(-1),
        hours = this.rangeHours(parts, "air_quality");
      const [metric, id] = shown[0],
        unit = this.attr(id).unit_of_measurement || "";
      let html = chips + this.rangeButtons(hours);
      if (!this.plot) html += help("Loading history…");
      else if (this.plotFailures) html += help("History unavailable. Check Recorder.");
      else {
        html += this.historyChart(
          parts,
          this.plot,
          [{ names: [metric] }],
          unit,
          hours,
          metric === "PM2.5",
        );
        const values = this.plot[0].map((p) => p.y);
        if (values.length)
          html +=
            '<div class="atmo-metrics">' +
            join(
              [
                ["Low", Math.min(...values)],
                ["Average", values.reduce((a, b) => a + b, 0) / values.length],
                ["High", Math.max(...values)],
              ],
              ([label, y]) =>
                txt(this.measurement(y, metric === "PM2.5") + this.unitSuffix(unit), label),
            ) +
            "</div>";
      }
      return [title, html];
    }
    const panel = this.stack.at(-1);
    const hours = this.trendHours(panel, days);
    const summary = section(compare ? "Daily range and mean" : hours + " hours");
    let contents = chips + this.rangeButtons(hours) + summary;
    if (!this.plot) return [title, contents + help("Loading history…")];
    if (this.plotFailures) {
      contents += help("Some history could not be loaded. Try reopening the chart.");
      if (this.plot.every((series) => !series.length)) return [title, contents];
    }
    const samples = this.plot.flat();
    if (!samples.length) return [title, contents + help("No recorded history available.")];
    const { from, until: now } = panel.plotWindow || this.windowFor(panel, hours);
    const lo = Math.min(...samples.map((x) => x.min)),
      hi = Math.max(...samples.map((x) => x.max));
    const x = (t) => Math.max(0, Math.min(304, ((t - from) * 304) / (now - from))) + 8;
    const y = (n) => (hi === lo ? 72 : 132 - (120 * (n - lo)) / (hi - lo));
    let shapes = "",
      labels = "";
    for (const [i, [name, eid]] of shown.entries()) {
      const data = this.plot[i] || [],
        color = [this.d.appearance.accent_color, "#8bd5ff", "#a0dfbb"][i % 3];
      const unit =
        this.attr(eid).unit_of_measurement || this.h.config?.unit_system?.temperature || "";
      if (data.length) {
        if (data.length === 1)
          shapes +=
            '<circle cx="' +
            x(data[0].t) +
            '" cy="' +
            y(data[0].y) +
            '" r="3" fill="' +
            color +
            '"/>';
        const line = join(
          data,
          (a, index) =>
            (!index || a.t - data[index - 1].t > (compare ? 129600000 : 7200000) ? "M" : "L") +
            x(a.t).toFixed(2) +
            " " +
            y(a.y).toFixed(2) +
            " ",
        );
        if (compare)
          shapes +=
            '<path stroke="' +
            color +
            '" opacity=".28" stroke-width="2" d="' +
            join(
              data,
              (a) =>
                "M" + x(a.t).toFixed(2) + " " + y(a.min).toFixed(2) + "V" + y(a.max).toFixed(2),
            ) +
            '"/>';
        shapes +=
          '<path stroke="' +
          color +
          '" stroke-linejoin="round" stroke-width="2.2" d="' +
          line +
          '"/>';
      }
      const mean = data.length ? data.reduce((sum, n) => sum + n.y, 0) / data.length : 0;
      const stats = data.length
        ? "Low " +
          Math.min(...data.map((a) => a.min)).toFixed(1) +
          unit +
          " · Mean " +
          mean.toFixed(1) +
          unit +
          " · High " +
          Math.max(...data.map((a) => a.max)).toFixed(1) +
          unit
        : "No records";
      labels +=
        '<div class="line">' +
        txt(name, stats) +
        '<span style="color:' +
        color +
        '">●</span></div>';
    }
    return [
      title,
      contents +
        '<div class="climate-top"><svg role="img" aria-label="Recorded trend" viewBox="0 0 320 144" width="100%" fill="none">' +
        shapes +
        "</svg></div>" +
        list(labels),
    ];
  }
}
