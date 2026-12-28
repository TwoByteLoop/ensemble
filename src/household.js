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
  "#ffdc9e",
  "#aab3ff",
  "#86e4c2",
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
    if (kind === "atmosphere") {
      const overview = this.atmoOverview(key);
      return ["Atmosphere", this.atmosphere(key, overview), overview.context];
    }
    if (kind === "airRoom" || (kind === "climateRoom" && !parts[2])) return this.metricList(parts);
    return this.overlayView(parts);
  }

  // Keep floor choices independent for Climate and Air Quality.
  fitFloors(dialog, panel, preserve) {
    if (preserve) return;
    const saved = panel.folds?.get(panel[1] || "climate");
    for (const floor of dialog.querySelectorAll(".metric-floor details")) {
      if (saved?.has(floor.dataset.run)) floor.open = saved.get(floor.dataset.run);
    }
  }

  plotIcon() {
    return '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.6" aria-hidden="true"><path d="M3 3v18h18M7 15l4-6 4 3 6-8"/></svg>';
  }

  roomCount(n) {
    return n + (n === 1 ? " room" : " rooms");
  }

  atmoOverview(tab) {
    const app = this.d.pages.apps;
    const rows = app.climate.flatMap((g) => g.rows);
    const hasAir = rows.some((r) => app.air[r.name]);
    const climate = (r) => r.temp || r.humidity;
    const hasClimate = rows.some(climate);
    const air = hasAir && (!hasClimate || tab === "air");
    const visible = rows.filter((r) => (air ? app.air[r.name] : climate(r)));
    const indoor = visible.filter((r) => !r.outside);
    const outside = visible.filter((r) => r.outside);
    const context = indoor.length
      ? this.roomCount(indoor.length) + (outside.length ? " and outdoors" : "")
      : outside.length
        ? "Outdoors"
        : "";
    return { hasAir, hasClimate, air, indoor, outside, visible, context };
  }

  /** Omit missing sources, retain unavailable readings, and hide empty sections. */
  atmosphere(tab, overview = this.atmoOverview(tab)) {
    const app = this.d.pages.apps;
    const { hasAir, hasClimate, air, indoor, outside, visible } = overview;
    let html =
      hasClimate && hasAir
        ? '<div class="atmo-tabs">' +
          B("atmosphere:climate", I("thermo", 17) + "Climate", air ? "" : "selected") +
          B("atmosphere:air", I("wind", 17) + "Air Quality", air ? "selected" : "") +
          "</div>"
        : "";
    if (!visible.length) return help("No visible readings are assigned to these areas.");
    const idsFor = (row, field) => {
      if (air) return [app.air[row.name]?.[field]];
      return field === "dew" ? [row.temp, row.humidity] : [row[field]];
    };
    const metrics = air ? ["CO₂", "VOC", "PM2.5"] : ["temp", "humidity", "dew"];
    const labels = { temp: "Temp", humidity: "RH", dew: "Dew" };
    // Keep columns aligned across floors. Only qualify individual readings
    // if sources in the same column report different units.
    const units = (field) =>
      new Set(
        visible.flatMap((row) => {
          const ids = idsFor(row, field);
          if (!ids.every(Boolean)) return [];
          if (!air && field !== "humidity") return [this.isFahrenheit(ids[0]) ? "°F" : "°C"];
          return [(this.attr(ids[0]).unit_of_measurement || "").trim()];
        }),
      );
    const byField = new Map(metrics.map((m) => [m, units(m)]));
    const cell = (row, field) => {
      const ids = idsFor(row, field);
      let value = "—";
      if (ids.every(Boolean)) {
        const raw = ids.map((id) => this.state(id));
        if (raw.some((v) => offline(v))) value = "N/A";
        else if (air) value = this.measurement(raw[0], field === "PM2.5");
        else value = this.currentMetric(ids);
      }
      const unit = air && ids[0] ? (this.attr(ids[0]).unit_of_measurement || "").trim() : "";
      const mixed = byField.get(field).size > 1;
      const shown =
        mixed && air && value !== "—" && value !== "N/A"
          ? value + this.unitSuffix(unit)
          : mixed
            ? value
            : value.replace(/°[CF]$/, "°");
      return (
        '<span aria-label="' + esc(field + " " + value + " " + unit) + '">' + esc(shown) + "</span>"
      );
    };
    const table = (items) =>
      '<div class="metric-list" style="--cols:3">' +
      '<div class="metric-grid metrics-head"><strong>Room</strong>' +
      join(metrics, (k) => "<span>" + esc(labels[k] || k) + "</span>") +
      "</div>" +
      join(items, (row) =>
        B(
          air ? "airRoom:" + row.area : this.roomRoute(row),
          "<strong>" +
            I(row.outside ? "tree" : this.areaIcon(row.area), 17) +
            esc(row.name) +
            "</strong>" +
            join(metrics, (k) => cell(row, k)),
          "metric-grid",
        ),
      ) +
      "</div>";
    let first = true;
    for (const g of app.climate) {
      const items = g.rows.filter((r) => indoor.includes(r));
      if (!items.length) continue;
      const compare = metrics.some((m) => items.some((r) => idsFor(r, m).every(Boolean)))
        ? B(
            "floorPlot:" + encodeURIComponent(g.name) + (air ? ":air" : ""),
            this.plotIcon(),
            "floor-compare",
            "Compare " + g.name,
          )
        : "";
      html +=
        '<div class="metric-floor">' +
        compare +
        "<details " +
        (first || air ? "open " : "") +
        'data-run="floor-' +
        esc(g.name) +
        '"><summary>' +
        I("down", 16) +
        "<b>" +
        esc(g.name) +
        "</b><small>" +
        this.roomCount(items.length) +
        "</small></summary>" +
        table(items) +
        "</details></div>";
      first = false;
    }
    if (outside.length) html += '<div class="metric-floor outdoors">' + table(outside) + "</div>";
    const temp = byField.get("temp");
    const note = air
      ? metrics
          .filter((m) => byField.get(m).size)
          .map((m) => {
            const units = [...byField.get(m)];
            return m + " in " + (units.length === 1 && units[0] ? units[0] : "sensor units");
          })
          .join(" · ")
      : (temp.size === 1 ? "Temp and dew point in " + [...temp][0] + " · " : "") +
        "RH is relative humidity";
    return html + help(note);
  }

  airRoute(name, label, index) {
    const app = this.d.pages.apps;
    const row = app.climate.flatMap((g) => g.rows).find((r) => r.name === name);
    const key = Object.keys(app.air).indexOf(name);
    const metric = { "CO₂": "co2", "PM2.5": "pm25", VOC: "voc" }[label];
    return row && typeof metric === "string"
      ? "climateRoom:" + row.area + ":" + metric
      : "trend:air:" + key + ":" + index;
  }
  metrics(parts) {
    const row = this.atmoRow(parts[1]),
      app = this.d.pages.apps;
    const climate = [];
    for (const [k, label] of [
      ["temp", "Temperature"],
      ["humidity", "Humidity"],
      ["dew", "Dew point"],
    ]) {
      const ids = k === "dew" ? [row.temp, row.humidity] : [row[k]];
      if (ids.every(Boolean))
        climate.push({ label, ids, action: "climateRoom:" + row.area + ":" + k });
    }
    const air = Object.entries(app.air[row.name] || {}).map(([label, id], i) => ({
      label,
      ids: [id],
      action: this.airRoute(row.name, label, i),
    }));
    const order = ["CO₂", "VOC", "PM2.5"];
    const rank = (item) => (order.includes(item.label) ? order.indexOf(item.label) : order.length);
    air.sort((a, b) => rank(a) - rank(b));
    const categories = [
      ["Climate", climate],
      ["Air Quality", air],
    ];
    return parts[0] === "airRoom" ? categories.reverse() : categories;
  }
  metricList(parts) {
    const row = this.atmoRow(parts[1]),
      groups = this.metrics(parts);
    const floor = this.d.pages.apps.climate.find((g) => g.rows.includes(row));
    let html = "",
      idx = 0;
    for (const [title, items] of groups) {
      if (!items.length) continue;
      html += section(title) + '<div class="room-metrics">';
      for (const item of items) {
        const i = idx++,
          selected = parts.reading === JSON.stringify(item);
        const unit =
          item.ids.length === 2
            ? this.isFahrenheit(item.ids[0])
              ? "°F"
              : "°C"
            : this.attr(item.ids[0]).unit_of_measurement || "";
        const value = this.currentMetric(item.ids);
        const reading =
          unit && value.endsWith(unit)
            ? esc(value.slice(0, -unit.length)) + "<small>" + esc(unit) + "</small>"
            : esc(value);
        html += B(
          "inspect:" + i,
          I("down", 16) + esc(item.label) + "<strong>" + reading + "</strong>",
          "room-reading" + (selected ? " selected" : ""),
        ).replace("<button", '<button aria-expanded="' + selected + '"');
        if (!selected) continue;
        const data = parts.samples;
        const detail = !data
          ? '<span class="help">Loading 24 hours…</span>'
          : !data.length
            ? '<span class="help">No history available.</span>'
            : this.sparkline(data) + this.atmoStats(data, unit, item.label === "PM2.5");
        html +=
          '<section class="inline-reading">' +
          B(
            item.action,
            '<span class="spark-head">Last 24 hours' +
              this.plotIcon() +
              "</span>" +
              '<span id="reading-preview">' +
              detail +
              "</span>",
            "wide",
            "Open full " + item.label + " chart",
          ).replace("<button", '<button aria-describedby="reading-preview"') +
          "</section>";
      }
      html += "</div>";
    }
    return [
      row.name,
      html + this.sourceDetails(groups.flatMap(([, items]) => items.flatMap((i) => i.ids))),
      row.outside ? "" : floor?.name,
    ];
  }
  async inspectReading(index) {
    const p = this.stack.at(-1);
    if (!p || !["climateRoom", "airRoom"].includes(p[0])) return;
    const item = this.metrics(p).flatMap(([, items]) => items)[index];
    if (!item) return;
    const id = JSON.stringify(item);
    p.samples = p.chart = null;
    if (id === p.reading) {
      p.reading = null;
      this.draw(true);
      this.$(".body").scrollTop = p.readingY || 0;
      return;
    }
    if (!p.reading) p.readingY = this.$(".body").scrollTop;
    p.reading = id;
    this.draw(true);
    const end = Date.now(),
      start = end - 86400000;
    try {
      const result = await this.h.callWS({
        type: "recorder/statistics_during_period",
        statistic_ids: item.ids,
        period: "hour",
        types: ["mean"],
        start_time: new Date(start).toISOString(),
        end_time: new Date(end).toISOString(),
      });
      if (p.reading !== id) return;
      const [a, b] = item.ids,
        humidity = new Map((result[b] || []).map((r) => [r.start, r.mean]));
      p.samples = (result[a] || [])
        .map((r) => ({
          t: r.start,
          y: b ? dewPoint(r.mean, humidity.get(r.start), this.isFahrenheit(a)) : r.mean,
        }))
        .filter((r) => r.t >= start && r.t < end && Number.isFinite(r.y));
    } catch {
      if (p.reading !== id) return;
      p.samples = [];
    }
    if (this.stack.at(-1) !== p) return;
    this.draw(true);
    // Only move this sheet. Bring the expanded detail and its label into view
    // together, keeping the label visible if the chart exceeds the viewport.
    const body = this.$(".body"),
      detail = this.$(".inline-reading");
    if (detail) {
      const bounds = body.getBoundingClientRect();
      const start = detail.previousElementSibling.getBoundingClientRect().top - bounds.top;
      const end = detail.getBoundingClientRect().bottom - bounds.bottom;
      body.scrollTop += Math.min(start, Math.max(0, end));
    }
  }

  sourceDetails(ids) {
    return (
      '<details class="sensor-details"><summary>Sensor details</summary>' +
      list(
        join([...new Set(ids.filter(Boolean))], (id) =>
          line(
            "activity",
            this.displayName(this.attr(id).friendly_name, "Room sensor"),
            this.value(id),
          ),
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
    const selected = floor ? group.rows.filter((x) => !x.outside) : [this.atmoRow(key)];
    const outdoors = all.filter((r) => r.outside);

    // Floor air comparisons use the three overview measurements. Additional
    // measurements (AQI, NOx, etc.) remain available inside their own room.
    const air = ["air", "co2", "pm25", "voc"].includes(parts[2]);
    const sources = { co2: "CO₂", pm25: "PM2.5", voc: "VOC" };
    const fields = air
      ? { co2: "CO₂", voc: "VOC", pm25: "PM2.5" }
      : { temp: "Temperature", humidity: "Humidity", dew: "Dew point" };
    const getIds = (row, m) =>
      air ? [app.air[row.name]?.[sources[m]]] : m === "dew" ? [row.temp, row.humidity] : [row[m]];
    const allowed = (row, m) => getIds(row, m).every(Boolean);
    const metrics = Object.keys(fields).filter((m) => selected.some((row) => allowed(row, m)));
    const metric = metrics.includes(parts[2]) ? parts[2] : metrics[0];
    const units = (row) => {
      const id = getIds(row, metric)[0];
      return air
        ? (this.attr(id).unit_of_measurement || "").trim()
        : metric === "humidity"
          ? "%"
          : this.isFahrenheit(id)
            ? "°F"
            : "°C";
    };
    const rows = selected.filter((row) => metric && allowed(row, metric));
    const unit = rows.length ? units(rows[0]) : "";
    const outside =
      rows.length &&
      unit &&
      !rows.some((r) => r.outside) &&
      outdoors.find(
        (candidate) =>
          !selected.includes(candidate) &&
          allowed(candidate, metric) &&
          units(candidate) === unit &&
          !rows.some(
            (row) => getIds(row, metric).join("|") === getIds(candidate, metric).join("|"),
          ),
      );
    const available = !!outside;
    if (available && parts.outside?.has(metric)) rows.push(outside);
    const series = new Map();
    for (const row of rows) {
      if (units(row) !== unit) continue;
      const ids = getIds(row, metric);
      const id = ids.join("|");
      if (!series.has(id))
        series.set(id, { ids, names: [], outside: !!row.outside && !selected.includes(row) });
      const trace = series.get(id);
      trace.names.push(row.name);
    }
    return {
      available,
      unit,
      mixedUnits: rows.some((r) => units(r) !== unit),
      title: floor ? group.name : selected[0].name,
      metric,
      metrics,
      fields,
      series: [...series.values()],
      hours: this.rangeHours(parts, floor ? "comparison" : air ? "air_quality" : "climate"),
    };
  }

  /** Fetch all selected statistics in one request. Bind results to the exact
   * selection to avoid redisplaying stale readings after permission changes. */
  async loadOverlay(parts) {
    const plan = this.overlayPlan(parts),
      ids = [...new Set(plan.series.flatMap((s) => s.ids))];
    parts.identity = JSON.stringify(plan);
    const request = (parts.request = (parts.request || 0) + 1);
    parts.failed = false;
    parts.until = this.windowFor(parts, plan.hours).until;
    parts.chart = parts.data = null;
    this.draw();
    if (!ids.length) return;
    try {
      const result = await this.h.callWS({
        type: "recorder/statistics_during_period",
        statistic_ids: ids,
        period: "hour",
        types: ["mean"],
        start_time: new Date(parts.until - plan.hours * 3600000).toISOString(),
        end_time: new Date(parts.until).toISOString(),
      });
      if (!this.stack.includes(parts) || request !== parts.request) return;
      parts.data = plan.series.map(({ ids: [t, rh] }) => {
        const humidity = new Map((result[rh] || []).map((p) => [p.start, p.mean]));
        return (result[t] || [])
          .map((p) => ({
            t: p.start,
            y: rh ? dewPoint(p.mean, humidity.get(p.start), this.isFahrenheit(t)) : p.mean,
          }))
          .filter(
            (p) =>
              Number.isFinite(p.t) &&
              Number.isFinite(p.y) &&
              p.t < parts.until &&
              p.t >= parts.until - plan.hours * 3600000,
          );
      });
    } catch {
      if (request !== parts.request) return;
      parts.data = [];
      parts.failed = true;
    }
    if (this.stack.at(-1) === parts) this.draw(true);
  }
  isFahrenheit(id) {
    return (this.attr(id).unit_of_measurement || this.h.config?.unit_system?.temperature) === "°F";
  }
  currentMetric([t, rh]) {
    if (!rh) {
      const unit = this.attr(t).unit_of_measurement;
      const value = this.value(t);
      return unit && value.endsWith(unit)
        ? value.slice(0, -unit.length) + this.unitSuffix(unit)
        : value;
    }
    const f = this.isFahrenheit(t);
    const numeric = (id) => {
      const raw = this.state(id);
      return raw == null || String(raw).trim() === "" ? NaN : Number(raw);
    };
    const dew = dewPoint(numeric(t), numeric(rh), f);
    return dew === null ? "—" : this.measurement(dew) + (f ? "°F" : "°C");
  }

  overlayView(parts) {
    parts.chart = null;
    const [kind, key] = parts;
    const plan = this.overlayPlan(parts);
    if (!plan.metric) return [plan.title, help("No readings available.")];
    if (parts.identity !== JSON.stringify(plan))
      return [plan.title, help("Sources changed. Reopen this chart.")];
    const metric = plan.fields[plan.metric];
    if (parts.editDate) return this.datePicker(parts, plan.title, metric);
    const indoor = plan.series.filter((s) => !s.outside);
    const count = indoor.reduce((n, s) => n + s.names.length, 0);
    const air = ["co2", "pm25", "voc"].includes(plan.metric);
    const context =
      (air ? "Air Quality" : "Climate") +
      (kind === "floorPlot" ? " · " + this.roomCount(count) : "");
    const tabs = join(plan.metrics, (m) =>
      B(kind + ":" + key + ":" + m, esc(plan.fields[m]), m === plan.metric ? "selected" : ""),
    );
    let html =
      '<div class="atmo-tabs chart-fields">' +
      tabs +
      "</div>" +
      this.rangeButtons(parts, plan.hours, plan.unit);
    if (!parts.data) html += help("Loading history…");
    else if (parts.failed) html += help("History unavailable. Check Recorder.");
    else {
      html += this.historyChart(
        parts,
        parts.data,
        plan.series,
        plan.unit,
        plan.hours,
        plan.metric === "pm25",
      );
      const label =
        kind === "floorPlot" && indoor.length === 1 ? indoor[0].names.join(" · ") : metric;
      html += this.chartReadings(parts, label, plan.available && plan.metric);
    }
    if (plan.mixedUnits) html += help("Readings with different units are shown in their rooms.");
    return [plan.title, html, context];
  }

  traceColor(series, index) {
    return series.outside ? "#88caff" : traceColors[index % traceColors.length];
  }
}
