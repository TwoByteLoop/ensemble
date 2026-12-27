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
    if (kind === "airRoom" || (kind === "climateRoom" && !parts[2])) return this.metricList(parts);
    return this.overlayView(parts);
  }

  // Open the first group and any further floor whose first measurement fits.
  // A return visit restores the household member's own choices per tab.
  fitFloors(dialog, panel, preserve) {
    if (preserve) return;
    const body = dialog.querySelector(".body");
    const saved = panel.folds?.get(panel[1] || "climate");
    for (const [i, floor] of [...body.querySelectorAll("details")].entries()) {
      if (saved?.has(floor.dataset.run)) floor.open = saved.get(floor.dataset.run);
      else if (i) {
        const first = floor.querySelector("button.metric-grid");
        if (first && first.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom)
          floor.open = false;
      }
    }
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
    // Reserve one column per supported metric for the entire tab. Missing
    // values never shift a reading into a neighbouring column.
    const idsFor = (row, field) => {
      if (air) return [app.air[row.name]?.[field]];
      return field === "dew" ? [row.temp, row.humidity] : [row[field]];
    };
    const metrics = air ? ["CO₂", "VOC", "PM2.5"] : ["temp", "humidity", "dew"];

    const labels = { temp: "Temp", humidity: "RH", dew: "Dew", "PM2.5": "PM₂.₅" };
    const mixedUnits = new Set(
      air
        ? metrics.filter(
            (field) =>
              new Set(
                rows
                  .map((row) => idsFor(row, field)[0])
                  .filter(Boolean)
                  .map((id) => (this.attr(id).unit_of_measurement || "").trim()),
              ).size > 1,
          )
        : [],
    );
    const cell = (row, field) => {
      const ids = idsFor(row, field);
      let value = "—";
      if (ids.every(Boolean)) {
        const raw = ids.map((id) => this.state(id));
        if (raw.some((v) => offline(v))) value = "N/A";
        else if (air) value = this.measurement(raw[0], field === "PM2.5");
        else value = this.currentMetric(ids);
      }
      const unit = air ? (this.attr(ids[0]).unit_of_measurement || "").trim() : "";
      const shown =
        mixedUnits.has(field) && value !== "—" && value !== "N/A"
          ? value + this.unitSuffix(unit)
          : value;
      return (
        '<span aria-label="' + esc(field + " " + value + " " + unit) + '">' + esc(shown) + "</span>"
      );
    };
    const floors = app.climate.map((g) => ({ ...g, rows: g.rows.filter((r) => !r.outside) }));
    floors.push({ name: "Outside", rows: rows.filter((r) => r.outside) });

    for (const g of floors) {
      const items = g.rows.filter((row) => (air ? app.air[row.name] : row.temp || row.humidity));
      if (!items.length) continue;
      const fields = metrics.filter((field) =>
        items.some((row) => idsFor(row, field).every(Boolean)),
      );
      const compare =
        fields.length && items.some((r) => !r.outside)
          ? B(
              "floorPlot:" + encodeURIComponent(g.name) + (air ? ":air" : ""),
              I("activity", 22),
              "floor-compare",
              "Compare " + g.name,
            )
          : "";
      html +=
        '<div class="metric-floor">' +
        compare +
        '<details open data-run="floor-' +
        esc(g.name) +
        '"><summary>' +
        I("down", 18) +
        esc(g.name) +
        "</summary>" +
        '<div class="metric-list" style="--cols:' +
        fields.length +
        '">' +
        '<div class="metric-grid metrics-head"><strong>Room</strong>' +
        join(fields, (k) => "<span>" + esc(labels[k] || k) + "</span>") +
        "</div>" +
        join(items, (row) =>
          B(
            air ? "airRoom:" + row.area : this.roomRoute(row),
            "<strong>" +
              esc(row.name) +
              (app.air[row.name] && !air ? I("wave", 14) : "") +
              "</strong>" +
              join(fields, (k) => cell(row, k)),
            "metric-grid",
          ),
        ) +
        "</div></details></div>";
    }
    return (
      html +
      help(
        air
          ? "Open a room to view units and additional readings."
          : "RH is relative humidity. Dew is the calculated dew point.",
      )
    );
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
    const categories = [
      ["Climate", climate],
      ["Air Quality", air],
    ];
    return parts[0] === "airRoom" ? categories.reverse() : categories;
  }
  metricList(parts) {
    const row = this.atmoRow(parts[1]),
      groups = this.metrics(parts);
    let html = "",
      idx = 0;
    for (const [title, items] of groups) {
      if (!items.length) continue;
      html += section(title);
      for (const item of items) {
        const i = idx++,
          selected = parts.reading === JSON.stringify(item);
        html += list(
          line(
            "wave",
            item.label === "PM2.5" ? "PM₂.₅" : item.label,
            this.currentMetric(item.ids),
            "inspect:" + i,
            selected ? "gold" : "",
          ).replace("<button", '<button aria-expanded="' + selected + '"'),
        );
        if (!selected) continue;
        const data = parts.samples;
        html += '<section class="inline-reading">';
        if (!data) html += help("Loading 24 hours…");
        else if (!data.length) html += help("No history available.");
        else {
          const values = data.map((p) => p.y),
            part = item.label.startsWith("PM");
          const unit =
            item.ids.length === 2
              ? this.isFahrenheit(item.ids[0])
                ? "°F"
                : "°C"
              : this.attr(item.ids[0]).unit_of_measurement || "";
          html += this.historyChart(parts, [data], [{ names: [item.label] }], unit, 24, part);
          html +=
            '<div class="atmo-metrics">' +
            join(
              [
                ["Low", Math.min(...values)],
                ["Average", values.reduce((a, b) => a + b, 0) / values.length],
                ["High", Math.max(...values)],
              ],
              ([label, val]) =>
                txt((part ? val.toFixed(1) : this.measurement(val)) + this.unitSuffix(unit), label),
            ) +
            "</div>";
        }
        html += B(item.action, "Open full chart", "wide") + "</section>";
      }
    }
    return [
      row.name,
      html + this.sourceDetails(groups.flatMap(([, items]) => items.flatMap((i) => i.ids))),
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

  airCards(name) {
    const app = this.d.pages.apps,
      readings = app.air[name];
    if (!readings) return "";
    const entries = Object.entries(readings);
    return (
      '<div class="atmo-metrics">' +
      join([...new Set(["CO₂", "PM2.5", "VOC", ...Object.keys(readings)])], (label) => {
        const id = readings[label];
        if (!id) return "";
        const index = entries.findIndex(([name]) => name === label);
        return B(
          this.airRoute(name, label, index),
          txt(this.value(id), label === "PM2.5" ? "PM₂.₅" : label),
          "reading",
        );
      }) +
      "</div>"
    );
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
      ? { co2: "CO₂", pm25: "PM₂.₅", voc: "VOC" }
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
    const [kind, key] = parts;
    const plan = this.overlayPlan(parts);
    if (!plan.metric) return [plan.title, help("No readings available.")];
    const row = kind === "climateRoom" ? this.atmoRow(key) : null;
    const tabs = join(plan.metrics, (m) =>
      B(kind + ":" + key + ":" + m, esc(plan.fields[m]), m === plan.metric ? "selected" : ""),
    );
    let html = '<div class="atmo-tabs">' + tabs + "</div>" + this.rangeButtons(plan.hours);
    const indoor = plan.series.filter((s) => !s.outside);
    const many = indoor.length >= 4;
    const selected =
      indoor[parts.selected] &&
      !parts.hidden?.has(parts.selected) &&
      parts.data?.[parts.selected]?.length
        ? parts.selected
        : indoor.findIndex((s, i) => !parts.hidden?.has(i) && parts.data?.[i]?.length);
    if (plan.mixedUnits) html += help("Readings with different units are shown in their rooms.");
    if (plan.available || many) html += '<div class="chart-options">';
    if (plan.available)
      html += B(
        "outside:" + plan.metric,
        (parts.outside?.has(plan.metric) ? "− " : "+ ") + "Outside",
        "task outside" + (parts.outside?.has(plan.metric) ? " selected" : ""),
      );
    if (many) html += B("band", parts.allLines ? "Room range" : "All lines", "task");
    if (plan.available || many) html += "</div>";
    if (indoor.length >= 2)
      html +=
        '<div class="studyRange chart-rooms">' +
        join(plan.series, (s, i) =>
          s.outside
            ? ""
            : B(
                "highlight:" + i,
                esc(s.names.join(" · ")),
                selected === i && !parts.allLines ? "selected" : "",
              ).replace(
                "<button",
                '<button aria-pressed="' + (selected === i && !parts.allLines) + '"',
              ),
        ) +
        "</div>";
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
              (parts.chart?.colors?.[i] || this.traceColor(s, i)) +
              '"></i><strong>' +
              esc(s.names.join(" · ")) +
              "</strong><span>" +
              esc(this.currentMetric(s.ids)) +
              "</span>",
            "atmo-row" + (parts.hidden?.has(i) ? " muted" : ""),
          ).replace("<button", '<button aria-pressed="' + !parts.hidden?.has(i) + '"'),
        ),
      );
    if ((row || indoor.length === 1) && !parts.hidden?.has(0) && parts.data?.[0]?.length) {
      const y = parts.data[0].map((p) => p.y);
      const stats = [
        ["Low", Math.min(...y)],
        ["Average", y.reduce((a, b) => a + b, 0) / y.length],
        ["High", Math.max(...y)],
      ];
      html +=
        '<div class="atmo-metrics">' +
        join(stats, ([label, value]) =>
          txt(this.measurement(value, plan.metric === "pm25") + this.unitSuffix(plan.unit), label),
        ) +
        "</div>";
    }
    if (row && !["co2", "pm25", "voc"].includes(plan.metric) && this.d.pages.apps.air[row.name])
      html +=
        section("Air Quality") +
        this.airCards(row.name) +
        list(line("wave", "Air Quality", "View readings", "airRoom:" + key, "gold"));
    if (row)
      html += this.sourceDetails(
        ["co2", "pm25", "voc"].includes(plan.metric)
          ? plan.series.flatMap((x) => x.ids)
          : [row.temp, row.humidity],
      );
    return [plan.title, html];
  }

  traceColor(series, index) {
    return series.outside ? "#88caff" : traceColors[index % traceColors.length];
  }
  overlayChart(plan, parts) {
    return this.historyChart(
      parts,
      parts.data,
      plan.series,
      plan.unit,
      plan.hours,
      plan.metric === "pm25",
    );
  }
}
