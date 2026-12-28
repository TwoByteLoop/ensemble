/*
 * A series is the sequence of readings for one measurement. Legacy profiles can compare daily
 * temperatures. Some entities publish one statistic per hour and others send an update only when
 * the temperature changes. The second case needs elapsed time to get a fair daily average.
 */
/** History adapters, series selection and chart drawing. */
class Charts {
  /** Show comparison only when at least two readings are visible. */
  climateView(app) {
    const rows = app.climate.flatMap((floorGroup) => floorGroup.rows);
    return (
      (rows.filter((roomRow) => roomRow.compare && roomRow.temp).length >= 2
        ? renderButton(
            "trend:compare",
            renderIcon("activity", 19) +
              escapeHtml(this.chartSource("compare").title) +
              " · " +
              app.comparison_days +
              " days",
            "wide",
          )
        : "") +
      joinMarkup(
        app.climate,
        (floorGroup) =>
          section(floorGroup.name) +
          list(
            joinMarkup(floorGroup.rows, (room) =>
              line(
                "temp",
                room.name,
                [room.temp && this.value(room.temp), room.humidity && this.value(room.humidity)]
                  .filter(Boolean)
                  .join(" · "),
                "trend:row:" + rows.indexOf(room),
              ),
            ),
          ),
      )
    );
  }

  /** Resolve visible series in the same order as the metric selector. */
  chartSource(kind, key) {
    const appsPage = this.d.pages.apps,
      rows = appsPage.climate.flatMap((floorGroup) => floorGroup.rows);
    if (kind === "compare")
      return {
        title:
          appsPage.comparison_title ||
          rows
            .filter((roomRow) => roomRow.compare && roomRow.temp)
            .map((roomRow) => roomRow.name)
            .join(" and "),
        days: appsPage.comparison_days,
        series: rows
          .filter((roomRow) => roomRow.compare && roomRow.temp)
          .map((roomRow) => [roomRow.name, roomRow.temp]),
      };
    if (kind === "row") {
      const row = rows[Number(key)];
      return {
        title: row.name,
        days: (appsPage.atmosphere?.history_hours || 72) / 24,
        series: [
          ["Temperature", row.temp],
          ["Humidity", row.humidity],
        ].filter((reading) => reading[1]),
      };
    }
    const [room, readings] = Object.entries(appsPage.air)[Number(key)];
    return {
      title: room,
      days: (appsPage.atmosphere?.history_hours || 72) / 24,
      series: Object.entries(readings),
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
    // Use the sensor IDs as the identity. A different row may now occupy the original position
    // after a list was reordered.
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
    function dayStart(timestamp) {
      const label = date.format(timestamp);
      if (!days.has(label)) {
        let left = timestamp - 36 * 3600000,
          right = timestamp;
        // Halve the time window until the first instant on the requested local date is known to
        // one millisecond.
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
    const sorted = points
      .filter((point) => Number.isFinite(point.t))
      .sort((left, right) => left.t - right.t);
    for (const [index, point] of sorted.entries()) {
      if (!Number.isFinite(point.y)) continue;
      const stop = Math.min(sorted[index + 1]?.t ?? until, until);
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
    return Array.from(bins.values(), ({ t: timestamp, min, max, total, elapsed }) => ({
      t: timestamp,
      min,
      max,
      y: total / elapsed,
    }));
  }

  // Use the comparison's day count for a paired graph. Other charts follow the selected room
  // range.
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
    // Remember the request number before any waiting. A newer chart can finish while an older
    // request is still in progress.
    const seq = ++this.plotRequest;
    parts.chart = null;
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
          // History timestamps arrive in seconds. JavaScript dates and the statistics response
          // use milliseconds.
          const raw = (out[id] || []).map((report) => {
            const measurement = history ? report.a?.current_temperature : report.mean;
            return {
              t: history ? report.lu * 1000 : report.start,
              y: measurement,
              min: report.min ?? measurement,
              max: report.max ?? measurement,
            };
          });
          const points = raw.filter(
            (sample) =>
              sample.t >= from &&
              sample.t < until &&
              [sample.t, sample.y, sample.min, sample.max].every(Number.isFinite),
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

  /**
   * Convert recorded samples to a drawing and its legend. Use one range across series so equal
   * values line up and split the line where data is missing.
   */
  trendDrawing(panel, hours, samples, shown, compare) {
    const { from, until: now } = panel.plotWindow || this.windowFor(panel, hours);
    const minimum = Math.min(...samples.map((x) => x.min)),
      maximum = Math.max(...samples.map((x) => x.max));
    const x = (t) => Math.max(0, Math.min(304, ((t - from) * 304) / (now - from))) + 8;
    const y = (n) => (maximum === minimum ? 72 : 132 - (120 * (n - minimum)) / (maximum - minimum));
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
        const line = joinMarkup(
          data,
          (sample, index) =>
            (!index || sample.t - data[index - 1].t > (compare ? 129600000 : 7200000) ? "M" : "L") +
            x(sample.t).toFixed(2) +
            " " +
            y(sample.y).toFixed(2) +
            " ",
        );
        // The daily comparison adds the low and high values to the line showing the mean.
        if (compare)
          shapes +=
            '<path stroke="' +
            color +
            '" opacity=".28" stroke-width="2" d="' +
            joinMarkup(
              data,
              (sample) =>
                "M" +
                x(sample.t).toFixed(2) +
                " " +
                y(sample.min).toFixed(2) +
                "V" +
                y(sample.max).toFixed(2),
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
          Math.min(...data.map((sample) => sample.min)).toFixed(1) +
          unit +
          " · Mean " +
          mean.toFixed(1) +
          unit +
          " · High " +
          Math.max(...data.map((sample) => sample.max)).toFixed(1) +
          unit
        : "No records";
      labels +=
        '<div class="line">' +
        renderLabel(name, stats) +
        '<span style="color:' +
        color +
        '">●</span></div>';
    }
    return { shapes, labels };
  }
  /** Draw discontinuities across missing intervals. Compare daily ranges on one scale. */
  trendView(kind, key) {
    const { series, title, days } = this.chartSource(kind, key);
    const compare = kind === "compare";
    const shown = compare ? series : [series[this.chartIndex]];
    // Secondary readings (for example AQI and NOx) share their own tabs.
    // Retain the original indices used by the Recorder request.
    const primary = (name) => ["CO₂", "VOC", "PM2.5"].includes(name);
    const chips = compare
      ? ""
      : '<div class="atmo-tabs air-series">' +
        joinMarkup(series, ([name], i) => {
          if (kind === "air" && primary(name) !== primary(shown[0][0])) return "";
          return renderButton(
            "series:" + i,
            escapeHtml(name),
            "task" + (this.chartIndex === i ? " selected" : ""),
          );
        }) +
        "</div>";
    const panel = this.stack.at(-1);
    if (panel.editDate) return this.datePicker(panel, title, compare ? "Climate" : shown[0][0]);
    if (kind === "air") {
      const hours = this.rangeHours(panel, "air_quality");
      const [metric, id] = shown[0],
        unit = this.attr(id).unit_of_measurement || "";
      let html = chips + this.rangeButtons(panel, hours, unit);
      if (!this.plot) html += helpText("Loading history…");
      else if (this.plotFailures) html += helpText("History unavailable. Check Recorder.");
      else {
        html += this.historyChart(
          panel,
          this.plot,
          [{ names: [metric] }],
          unit,
          hours,
          metric === "PM2.5",
        );
        html += this.chartReadings(panel, metric);
      }
      return [title, html, "Air Quality"];
    }
    const hours = this.trendHours(panel, days);
    const summary = section(compare ? "Daily range and mean" : hours + " hours");
    let contents = chips + this.rangeButtons(panel, hours) + summary;
    // A missing plot means the request is pending. A completed plot can still have empty rows
    // if only some sources answered.
    if (!this.plot) return [title, contents + helpText("Loading history…")];
    if (this.plotFailures) {
      contents += helpText("Some history could not be loaded. Try reopening the chart.");
      if (this.plot.every((series) => !series.length)) return [title, contents];
    }
    const samples = this.plot.flat();
    if (!samples.length) return [title, contents + helpText("No recorded history available.")];
    const { shapes, labels } = this.trendDrawing(panel, hours, samples, shown, compare);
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
