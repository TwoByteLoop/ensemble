/** Climate graphs use recorder statistics. Missing hours stay empty.
 * A dew point is valid only for a finite temperature and RH in (0, 100].
 */
function dewPoint(t, rh, fahrenheit) {
  if (!Number.isFinite(t) || !Number.isFinite(rh) || rh <= 0 || rh > 100) return null;
  const c = fahrenheit ? ((t - 32) * 5) / 9 : t;
  if (c < -100 || c > 100) return null;
  const a = 17.62,
    b = 243.12,
    g = Math.log(rh / 100) + (a * c) / (b + c);
  const result = (b * g) / (a - g);
  return fahrenheit ? 32 + (result * 9) / 5 : result;
}

const traceColors = [
  "#ffda93",
  "#88d3ff",
  "#99e2be",
  "#f4ada1",
  "#c9affa",
  "#ecd481",
  "#db9eca",
  "#b5cbe7",
];
class Household {
  /** Never cache calendar data across logins. The native card owns its own event requests. */
  async attachCalendar(body) {
    const holder = body.querySelector(".native-calendar");
    if (!holder) return;
    const options = this.d.pages.apps.calendar;
    try {
      const helpers = await window.loadCardHelpers();
      if (!holder.isConnected) return;
      const card = helpers.createCardElement({ type: "calendar", ...options });
      card.hass = this.h;
      holder.replaceChildren(card);
    } catch {
      if (holder.isConnected)
        holder.textContent = "Calendar could not load. Check Home Assistant and reopen Calendar.";
    }
  }

  calendarView() {
    if (this.options?.preview)
      return (
        section("This week", "Simulated") +
        list(
          line("calendar", "Family dinner", "Today · 6 PM") +
            line("calendar", "Library visit", "Tomorrow · 10 AM"),
        )
      );
    return this.d.pages.apps.calendar.entities.length
      ? '<div class="native-calendar">Loading calendar…</div>'
      : help(
          this.d.admin
            ? "Add permitted calendar entities under calendar.entities in apps.yaml, then reload configuration."
            : "No calendars available.",
        );
  }

  atmoRow(area) {
    return this.d.pages.apps?.climate?.flatMap((g) => g.rows).find((r) => r.area === area);
  }
  roomSummary(area) {
    const row = this.atmoRow(area);
    if (!row) return "No controls";
    return (
      [row.temp, row.humidity]
        .filter(Boolean)
        .map((x) => this.value(x))
        .join(" · ") || "Air Quality"
    );
  }
  roomReadings(area) {
    const row = this.atmoRow(area);
    if (!row) return "";
    return list(line("thermo", "Atmosphere", this.roomSummary(area), this.roomRoute(row)));
  }
  roomRoute(row) {
    return (row.temp || row.humidity ? "climateRoom:" : "airRoom:") + row.area;
  }

  housePanel(parts) {
    const [kind, key] = parts;
    if (kind === "calendar") return ["Calendar", this.calendarView()];
    if (kind === "atmosphere") return ["Atmosphere", this.atmosphere(key)];
    if (kind === "airRoom") return this.airDetails(this.atmoRow(key));
    return this.overlayView(parts);
  }

  /** Omit missing sources, retain unavailable readings, and hide empty sections. */
  atmosphere(tab) {
    const app = this.d.pages.apps;
    const rows = app.climate.flatMap((g) => g.rows);
    const hasAir = Object.keys(app.air).length > 0;
    const hasClimate = rows.some((r) => r.temp || r.humidity);
    const air = hasAir && (!hasClimate || tab === "air");
    let html =
      hasClimate && hasAir
        ? '<div class="atmo-tabs">' +
          B("atmosphere:climate", I("thermo", 17) + "Climate", air ? "" : "selected") +
          B("atmosphere:air", I("wave", 17) + "Air Quality", air ? "selected" : "") +
          "</div>"
        : "";
    if (!hasAir && !hasClimate) return help("No visible readings are assigned to these areas.");
    if (!air && rows.filter((r) => r.compare && r.temp).length >= 2)
      html += list(
        line(
          "activity",
          this.chartSource("compare").title,
          app.comparison_days + " days",
          "trend:compare",
          "gold",
        ),
      );
    for (const [index, g] of app.climate.entries()) {
      const items = g.rows.filter((row) => (air ? app.air[row.name] : row.temp || row.humidity));
      if (!items.length) continue;
      const compare =
        !air && items.some((r) => !r.outside)
          ? B("floorPlot:" + encodeURIComponent(g.name), "Compare", "text-action")
          : "";
      html +=
        section(
          g.name,
          compare + (air ? "<small>CO₂　 PM₂.₅　 AQI</small>" : "<small>Temp.　 Humidity</small>"),
        ) +
        list(
          join(items, (row) => {
            const sensors = app.air[row.name];
            const labels = air
              ? ["CO₂", "PM2.5", "AQI"]
                  .filter((k) => sensors[k])
                  .map((k) => this.state(sensors[k]) || "—")
              : [row.temp, row.humidity].filter(Boolean).map((id) => this.value(id));
            return B(
              air ? "airRoom:" + row.area : this.roomRoute(row),
              "<strong>" +
                esc(row.name) +
                (sensors && !air ? I("wave", 15) : "") +
                "</strong><span>" +
                esc(labels.join(" · ")) +
                "</span>" +
                I("next", 15),
              "atmo-row",
            );
          }),
        );
    }
    return html;
  }

  airDetails(row) {
    const app = this.d.pages.apps,
      sensors = app.air[row.name] || {};
    const idx = Object.keys(app.air).indexOf(row.name);
    return [
      row.name,
      section("Air Quality") +
        this.airCards(row.name) +
        section("History") +
        list(
          join(Object.entries(sensors), ([name, id], i) =>
            line("wave", name, this.value(id), "trend:air:" + idx + ":" + i),
          ),
        ) +
        this.sourceDetails(Object.values(sensors)),
    ];
  }

  airCards(name) {
    const app = this.d.pages.apps,
      readings = app.air[name];
    const room = Object.keys(app.air).indexOf(name);
    if (!readings) return "";
    return (
      '<div class="atmo-metrics">' +
      join(Object.entries(readings).slice(0, 3), ([label, id], index) =>
        B("trend:air:" + room + ":" + index, txt(this.value(id), label), "reading"),
      ) +
      "</div>"
    );
  }

  sourceDetails(ids) {
    return (
      '<details class="sensor-details"><summary>Sensor details</summary>' +
      list(
        join([...new Set(ids.filter(Boolean))], (id) =>
          line("activity", this.attr(id).friendly_name || id, id),
        ),
      ) +
      "</details>"
    );
  }

  /** Plan a single series per source, or source pair for calculated dew point. */
  overlayPlan(parts) {
    const [kind, key] = parts,
      app = this.d.pages.apps,
      all = app.climate.flatMap((g) => g.rows);
    const floor = kind === "floorPlot";
    const group = floor ? app.climate.find((g) => g.name === decodeURIComponent(key)) : null;
    const selected = floor ? group.rows : [this.atmoRow(key)];
    const outside = all.find((r) => r.outside);
    const rows = [...selected];
    if (outside && !rows.includes(outside)) rows.push(outside);
    const fields = { temp: "Temperature", humidity: "Humidity", dew: "Dew point" };
    const allowed = (row, m) => (m === "dew" ? row.temp && row.humidity : row[m]);
    const metrics = Object.keys(fields).filter((m) => selected.some((row) => allowed(row, m)));
    const metric = metrics.includes(parts[2]) ? parts[2] : metrics[0];
    const series = new Map();
    for (const row of rows) {
      if (!metric || !allowed(row, metric)) continue;
      const ids = metric === "dew" ? [row.temp, row.humidity] : [row[metric]];
      const id = ids.join("|");
      if (!series.has(id)) series.set(id, { ids, names: [], outside: false });
      const trace = series.get(id);
      trace.names.push(row.name);
      trace.outside ||= row.outside;
    }
    return {
      title: floor ? group.name : selected[0].name,
      metric,
      metrics,
      fields,
      series: [...series.values()],
      hours: app.atmosphere.history_hours,
    };
  }

  /** Fetch all selected statistics in one request. Bind results to the exact
   * selection to avoid redisplaying stale readings after permission changes. */
  async loadOverlay(parts) {
    const plan = this.overlayPlan(parts),
      ids = [...new Set(plan.series.flatMap((s) => s.ids))];
    parts.identity = JSON.stringify(plan);
    parts.until = Date.now();
    parts.data = null;
    this.draw();
    if (!ids.length) return;
    try {
      const result = await this.h.callWS({
        type: "recorder/statistics_during_period",
        statistic_ids: ids,
        period: "hour",
        types: ["mean"],
        start_time: new Date(parts.until - plan.hours * 3600000).toISOString(),
      });
      if (!this.stack.includes(parts)) return;
      parts.data = plan.series.map(({ ids: [t, rh] }) => {
        const humidity = new Map((result[rh] || []).map((p) => [p.start, p.mean]));
        return (result[t] || [])
          .map((p) => ({
            t: p.start,
            y: rh ? dewPoint(p.mean, humidity.get(p.start), this.isFahrenheit(t)) : p.mean,
          }))
          .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.y));
      });
    } catch {
      parts.data = [];
      parts.failed = true;
    }
    if (this.stack.at(-1) === parts) this.draw(true);
  }
  isFahrenheit(id) {
    return (this.attr(id).unit_of_measurement || this.h.config?.unit_system?.temperature) === "°F";
  }
  currentMetric([t, rh]) {
    if (!rh) return this.value(t);
    const f = this.isFahrenheit(t);
    const dew = dewPoint(parseFloat(this.state(t)), parseFloat(this.state(rh)), f);
    return dew === null ? "—" : dew.toFixed(1) + (f ? "°F" : "°C");
  }

  overlayView(parts) {
    const [kind, key] = parts;
    const plan = this.overlayPlan(parts);
    if (!plan.metric) return [plan.title, help("No readings available.")];
    const row = kind === "climateRoom" ? this.atmoRow(key) : null;
    const tabs = join(plan.metrics, (m) =>
      B(kind + ":" + key + ":" + m, esc(plan.fields[m]), m === plan.metric ? "selected" : ""),
    );
    let html =
      '<div class="atmo-tabs">' + tabs + "</div>" + section("Past " + plan.hours + " hours");
    if (parts.identity !== JSON.stringify(plan))
      return [plan.title, help("Sources changed. Reopen this chart.")];
    if (!parts.data) html += help("Loading history…");
    else if (parts.failed) html += help("History unavailable. Check Recorder.");
    else html += this.overlayChart(plan, parts);
    html +=
      section("Current readings") +
      list(
        join(plan.series, (s, i) =>
          B(
            "trace:" + i,
            '<i style="background:' +
              this.traceColor(s, i) +
              '"></i><strong>' +
              esc(s.names.join(" · ")) +
              "</strong><span>" +
              esc(this.currentMetric(s.ids)) +
              "</span>",
            "atmo-row" + (parts.hidden?.has(i) ? " muted" : ""),
          ),
        ),
      );
    if (row && parts.data?.[0]?.length) {
      const y = parts.data[0].map((p) => p.y);
      const stats = [
        ["Low", Math.min(...y)],
        ["Average", y.reduce((a, b) => a + b, 0) / y.length],
        ["High", Math.max(...y)],
      ];
      html +=
        '<div class="atmo-metrics">' +
        join(stats, ([label, value]) => txt(value.toFixed(1), label)) +
        "</div>";
    }
    if (row && this.d.pages.apps.air[row.name])
      html +=
        section("Air Quality") +
        this.airCards(row.name) +
        list(line("wave", "Air Quality", "View readings", "airRoom:" + key, "gold"));
    if (row) html += this.sourceDetails([row.temp, row.humidity]);
    return [plan.title, html];
  }

  traceColor(series, index) {
    return series.outside ? "#88caff" : traceColors[index % traceColors.length];
  }
  overlayChart(plan, parts) {
    const series = parts.data.map((points, i) => (parts.hidden?.has(i) ? [] : points));
    const values = series.flatMap((points) => points.map((p) => p.y));
    if (values.length < 2) return help("No recorded history available for this selection.");
    const lo = values.reduce((a, b) => Math.min(a, b)),
      hi = values.reduce((a, b) => Math.max(a, b)),
      span = plan.hours * 3600000;
    const x = (t) => (((t - parts.until + span) / span) * 300 + 10).toFixed(2);
    const y = (v) => (hi === lo ? 69 : (120 - ((v - lo) / (hi - lo)) * 102).toFixed(2));
    let shapes = join([18, 52, 86, 120], (n) => '<path d="M10 ' + n + 'H310" stroke="#ffffff20"/>');
    for (const [i, points] of series.entries()) {
      const s = plan.series[i];
      const d = join(
        points,
        (point, j) =>
          (!j || point.t - points[j - 1].t > 5400000 ? "M" : "L") +
          x(point.t) +
          " " +
          y(point.y) +
          " ",
      );
      shapes +=
        '<path d="' +
        d +
        '" stroke-width="1.8" stroke="' +
        this.traceColor(s, i) +
        '" ' +
        (s.outside ? 'stroke-dasharray="4 3"' : "") +
        "/>";
    }
    const unit =
      plan.metric === "humidity" ? "%" : this.isFahrenheit(plan.series[0].ids[0]) ? "°F" : "°C";
    return (
      '<div class="atmo-chart"><div>' +
      hi.toFixed(1) +
      unit +
      '</div><svg role="img" aria-label="' +
      plan.fields[plan.metric] +
      ' history" viewBox="0 0 320 140" fill="none">' +
      shapes +
      "</svg><div>" +
      lo.toFixed(1) +
      unit +
      " · " +
      plan.hours +
      "h ago<span>Now</span></div></div>"
    );
  }
}
