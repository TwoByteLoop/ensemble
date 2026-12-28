/*
 * Atmosphere starts with floors and rooms. A room has individual readings. Expanding one can
 * show a 24-hour preview or open a full comparison. Recorder supplies past values. Current
 * values come from the live Home Assistant state.
 */
/** Climate graphs use recorder statistics. Missing hours stay empty.
 * A dew point is valid only for a finite temperature and RH in (0, 100].
 */
function dewPoint(temperature, relativeHumidity, fahrenheit) {
  if (
    !Number.isFinite(temperature) ||
    !Number.isFinite(relativeHumidity) ||
    relativeHumidity <= 0 ||
    relativeHumidity > 100
  )
    return null;
  // The dew point approximation uses Celsius. Convert back to the caller's units only after the
  // calculation.
  const celsius = fahrenheit ? ((temperature - 32) * 5) / 9 : temperature;
  if (celsius < -100 || celsius > 100) return null;
  const coefficient = 17.62,
    temperatureScale = 243.12,
    logRatio =
      Math.log(relativeHumidity / 100) + (coefficient * celsius) / (temperatureScale + celsius);
  const result = (temperatureScale * logRatio) / (coefficient - logRatio);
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

  // Use example events in the offline demo or reserve a place for the installed HA calendar.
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
      : helpText(
          this.d.admin
            ? "Add permitted calendar entities under calendar.entities in apps.yaml, then reload configuration."
            : "No calendars available.",
        );
  }

  // Find the room by area ID even if it moved to a different floor in the displayed list.
  atmoRow(area) {
    return this.d.pages.apps?.climate
      ?.flatMap((floorGroup) => floorGroup.rows)
      .find((room) => room.area === area);
  }
  // Combine available temperature and humidity labels for a short directory row.
  roomSummary(area) {
    const row = this.atmoRow(area);
    if (!row) return "No controls";
    return (
      [row.temp, row.humidity]
        .filter(Boolean)
        .map((entityId) => this.value(entityId))
        .join(" · ") || "Air Quality"
    );
  }
  // Link the physical room to the same details used by Atmosphere.
  roomReadings(area) {
    const row = this.atmoRow(area);
    if (!row) return "";
    return list(line("thermo", "Atmosphere", this.roomSummary(area), this.roomRoute(row)));
  }
  // Prefer climate details when temperature or humidity is available. Air-only rooms open their
  // air measurements first.
  roomRoute(row) {
    return (row.temp || row.humidity ? "climateRoom:" : "airRoom:") + row.area;
  }

  // Pick the correct menu for a calendar, floor or room. A chart adds a metric to the room's
  // route.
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

  // Draw the small chart symbol used next to a link to history.
  plotIcon() {
    return '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.6" aria-hidden="true"><path d="M3 3v18h18M7 15l4-6 4 3 6-8"/></svg>';
  }

  // Choose the singular or plural label for the number of rooms shown.
  roomCount(count) {
    return count + (count === 1 ? " room" : " rooms");
  }

  // Select the measurements and headings for the active tab before building any rows.
  atmoOverview(tab) {
    const app = this.d.pages.apps;
    const rows = app.climate.flatMap((floorGroup) => floorGroup.rows);
    const hasAir = rows.some((room) => app.air[room.name]);
    const climate = (room) => room.temp || room.humidity;
    const hasClimate = rows.some(climate);
    const air = hasAir && (!hasClimate || tab === "air");
    const visible = rows.filter((room) => (air ? app.air[room.name] : climate(room)));
    const indoor = visible.filter((room) => !room.outside);
    const outside = visible.filter((room) => room.outside);
    const context = indoor.length
      ? this.roomCount(indoor.length) + (outside.length ? " and outdoors" : "")
      : outside.length
        ? "Outdoors"
        : "";
    return { hasAir, hasClimate, air, indoor, outside, visible, context };
  }

  /**
   * Prepare table headings and cells for the selected climate or air quality view. Collect
   * units across visible rooms before choosing the common column labels.
   */
  atmosphereTable(app, air, visible) {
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
    const byField = new Map(metrics.map((metric) => [metric, units(metric)]));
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
        '<span aria-label="' +
        escapeHtml(field + " " + value + " " + unit) +
        '">' +
        escapeHtml(shown) +
        "</span>"
      );
    };
    const table = (items) =>
      '<div class="metric-list" style="--cols:3">' +
      '<div class="metric-grid metrics-head"><strong>Room</strong>' +
      joinMarkup(
        metrics,
        (metricKey) => "<span>" + escapeHtml(labels[metricKey] || metricKey) + "</span>",
      ) +
      "</div>" +
      joinMarkup(items, (row) =>
        renderButton(
          air ? "airRoom:" + row.area : this.roomRoute(row),
          "<strong>" +
            renderIcon(row.outside ? "tree" : this.areaIcon(row.area), 17) +
            escapeHtml(row.name) +
            "</strong>" +
            joinMarkup(metrics, (metricKey) => cell(row, metricKey)),
          "metric-grid",
        ),
      ) +
      "</div>";
    return { metrics, idsFor, table, byField };
  }
  /** Omit missing sources, retain unavailable readings, and hide empty sections. */
  atmosphere(tab, overview = this.atmoOverview(tab)) {
    const app = this.d.pages.apps;
    const { hasAir, hasClimate, air, indoor, outside, visible } = overview;
    let html =
      hasClimate && hasAir
        ? '<div class="atmo-tabs">' +
          renderButton(
            "atmosphere:climate",
            renderIcon("thermo", 17) + "Climate",
            air ? "" : "selected",
          ) +
          renderButton(
            "atmosphere:air",
            renderIcon("wind", 17) + "Air Quality",
            air ? "selected" : "",
          ) +
          "</div>"
        : "";
    if (!visible.length) return helpText("No visible readings are assigned to these areas.");
    const { metrics, idsFor, table, byField } = this.atmosphereTable(app, air, visible);
    let first = true;
    for (const floorGroup of app.climate) {
      const items = floorGroup.rows.filter((room) => indoor.includes(room));
      if (!items.length) continue;
      const compare = metrics.some((metric) =>
        items.some((room) => idsFor(room, metric).every(Boolean)),
      )
        ? renderButton(
            "floorPlot:" + encodeURIComponent(floorGroup.name) + (air ? ":air" : ""),
            this.plotIcon(),
            "floor-compare",
            "Compare " + floorGroup.name,
          )
        : "";
      html +=
        '<div class="metric-floor">' +
        compare +
        "<details " +
        (first || air ? "open " : "") +
        'data-run="floor-' +
        escapeHtml(floorGroup.name) +
        '"><summary>' +
        renderIcon("down", 16) +
        "<b>" +
        escapeHtml(floorGroup.name) +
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
          .filter((metric) => byField.get(metric).size)
          .map((metric) => {
            const units = [...byField.get(metric)];
            return metric + " in " + (units.length === 1 && units[0] ? units[0] : "sensor units");
          })
          .join(" · ")
      : (temp.size === 1 ? "Temp and dew point in " + [...temp][0] + " · " : "") +
        "RH is relative humidity";
    return html + helpText(note);
  }

  // Use the room chart for common air measurements and a single-series graph for other sensors.
  airRoute(name, label, index) {
    const app = this.d.pages.apps;
    const row = app.climate
      .flatMap((floorGroup) => floorGroup.rows)
      .find((room) => room.name === name);
    const key = Object.keys(app.air).indexOf(name);
    const metric = { "CO₂": "co2", "PM2.5": "pm25", VOC: "voc" }[label];
    return row && typeof metric === "string"
      ? "climateRoom:" + row.area + ":" + metric
      : "trend:air:" + key + ":" + index;
  }
  // Describe each visible measurement, the source IDs it needs and the action that opens its
  // graph.
  metrics(parts) {
    const row = this.atmoRow(parts[1]),
      app = this.d.pages.apps;
    const climate = [];
    for (const [metricKey, label] of [
      ["temp", "Temperature"],
      ["humidity", "Humidity"],
      ["dew", "Dew point"],
    ]) {
      // A dew point needs two simultaneous measurements. Leave it out when either source is
      // missing.
      const ids = metricKey === "dew" ? [row.temp, row.humidity] : [row[metricKey]];
      if (ids.every(Boolean))
        climate.push({ label, ids, action: "climateRoom:" + row.area + ":" + metricKey });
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
  // Render the room's readings with one expandable preview directly under the selected row.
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
            ? escapeHtml(value.slice(0, -unit.length)) + "<small>" + escapeHtml(unit) + "</small>"
            : escapeHtml(value);
        html += renderButton(
          "inspect:" + i,
          renderIcon("down", 16) + escapeHtml(item.label) + "<strong>" + reading + "</strong>",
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
          renderButton(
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
  // Toggle a reading and load its last 24 hours. A second selection supersedes the first
  // request.
  async inspectReading(index) {
    const readingPanel = this.stack.at(-1);
    if (!readingPanel || !["climateRoom", "airRoom"].includes(readingPanel[0])) return;
    const item = this.metrics(readingPanel).flatMap(([, items]) => items)[index];
    if (!item) return;
    const readingId = JSON.stringify(item);
    // Closing and reopening Temperature can produce two reads of the same
    // sensor. Give every selection a unique identity, even a repeat selection.
    const request = (readingPanel.readingRequest = (readingPanel.readingRequest || 0) + 1);
    const current = () =>
      this.stack.includes(readingPanel) &&
      readingPanel.readingRequest === request &&
      readingPanel.reading === readingId;
    readingPanel.samples = readingPanel.chart = null;
    if (readingId === readingPanel.reading) {
      readingPanel.reading = null;
      this.draw(true);
      this.$(".body").scrollTop = readingPanel.readingY || 0;
      return;
    }
    if (!readingPanel.reading) readingPanel.readingY = this.$(".body").scrollTop;
    readingPanel.reading = readingId;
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
      if (!current()) return;
      const [primaryId, humidityId] = item.ids,
        humidity = new Map((result[humidityId] || []).map((sample) => [sample.start, sample.mean]));
      readingPanel.samples = (result[primaryId] || [])
        .map((sample) => ({
          t: sample.start,
          y: humidityId
            ? dewPoint(sample.mean, humidity.get(sample.start), this.isFahrenheit(primaryId))
            : sample.mean,
        }))
        .filter((sample) => sample.t >= start && sample.t < end && Number.isFinite(sample.y));
    } catch {
      if (!current()) return;
      readingPanel.samples = [];
    }
    if (this.stack.at(-1) !== readingPanel) return;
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

  // Show which sensors supplied the measurements when source details are available.
  sourceDetails(ids) {
    return (
      '<details class="sensor-details"><summary>Sensor details</summary>' +
      list(
        joinMarkup([...new Set(ids.filter(Boolean))], (id) =>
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
      all = app.climate.flatMap((floorGroup) => floorGroup.rows);
    const floor = kind === "floorPlot";
    const group = floor
      ? app.climate.find((floorGroup) => floorGroup.name === decodeURIComponent(key))
      : null;
    const selected = floor ? group.rows.filter((x) => !x.outside) : [this.atmoRow(key)];
    const outdoors = all.filter((room) => room.outside);

    // Floor air comparisons use the three overview measurements. Additional
    // measurements (AQI, NOx, etc.) remain available inside their own room.
    const air = ["air", "co2", "pm25", "voc"].includes(parts[2]);
    const sources = { co2: "CO₂", pm25: "PM2.5", voc: "VOC" };
    const fields = air
      ? { co2: "CO₂", voc: "VOC", pm25: "PM2.5" }
      : { temp: "Temperature", humidity: "Humidity", dew: "Dew point" };
    const getIds = (row, metricName) =>
      air
        ? [app.air[row.name]?.[sources[metricName]]]
        : metricName === "dew"
          ? [row.temp, row.humidity]
          : [row[metricName]];
    const allowed = (row, metricName) => getIds(row, metricName).every(Boolean);
    const metrics = Object.keys(fields).filter((metricName) =>
      selected.some((row) => allowed(row, metricName)),
    );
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
      !rows.some((room) => room.outside) &&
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
    // Rooms can share a sensor. Draw its line once and attach each room name to that same
    // series.
    const series = new Map();
    for (const row of rows) {
      if (units(row) !== unit) continue;
      const ids = getIds(row, metric);
      const id = ids.join("|");
      if (!series.has(id))
        series.set(id, { ids, names: [], areas: [], outside: !!row.outside && !selected.includes(row) });
      const trace = series.get(id);
      trace.names.push(row.name);
      trace.areas.push(row.area);
    }
    return {
      available,
      unit,
      mixedUnits: rows.some((room) => units(room) !== unit),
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
      ids = [...new Set(plan.series.flatMap((series) => series.ids))];
    // Changing metrics can reorder rooms, omit a sensor or merge rooms sharing one
    // sensor. Keep the preferred area through a temporary fallback or a slow reply.
    if (parts.selectedArea) {
      const index = plan.series.findIndex(
        (series) => !series.outside && series.areas.includes(parts.selectedArea),
      );
      parts.selected = index < 0 ? undefined : index;
    }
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
      parts.data = plan.series.map(({ ids: [temperatureId, humidityId] }) => {
        // Index humidity by hour. Combining readings from unrelated hours could produce a dew
        // point that never occurred.
        const humidity = new Map(
          (result[humidityId] || []).map((sample) => [sample.start, sample.mean]),
        );
        return (result[temperatureId] || [])
          .map((sample) => ({
            t: sample.start,
            y: humidityId
              ? dewPoint(sample.mean, humidity.get(sample.start), this.isFahrenheit(temperatureId))
              : sample.mean,
          }))
          .filter(
            (sample) =>
              Number.isFinite(sample.t) &&
              Number.isFinite(sample.y) &&
              sample.t < parts.until &&
              sample.t >= parts.until - plan.hours * 3600000,
          );
      });
    } catch {
      if (request !== parts.request) return;
      parts.data = [];
      parts.failed = true;
    }
    if (this.stack.at(-1) === parts) this.draw(true);
  }
  // Look for the sensor's own unit before using the household temperature preference.
  isFahrenheit(id) {
    return (this.attr(id).unit_of_measurement || this.h.config?.unit_system?.temperature) === "°F";
  }
  // Format one reading, or compute dew point from a temperature and relative humidity pair.
  currentMetric([temperatureId, humidityId]) {
    if (!humidityId) {
      const unit = this.attr(temperatureId).unit_of_measurement;
      const value = this.value(temperatureId);
      return unit && value.endsWith(unit)
        ? value.slice(0, -unit.length) + this.unitSuffix(unit)
        : value;
    }
    const fahrenheit = this.isFahrenheit(temperatureId);
    const numeric = (id) => {
      const raw = this.state(id);
      return raw == null || String(raw).trim() === "" ? NaN : Number(raw);
    };
    const dew = dewPoint(numeric(temperatureId), numeric(humidityId), fahrenheit);
    return dew === null ? "—" : this.measurement(dew) + (fahrenheit ? "°F" : "°C");
  }

  // Check that the selected sources still match the data before drawing the comparison and its
  // legend.
  overlayView(parts) {
    parts.chart = null;
    const [kind, key] = parts;
    const plan = this.overlayPlan(parts);
    if (!plan.metric) return [plan.title, helpText("No readings available.")];
    if (parts.identity !== JSON.stringify(plan))
      return [plan.title, helpText("Sources changed. Reopen this chart.")];
    const metric = plan.fields[plan.metric];
    if (parts.editDate) return this.datePicker(parts, plan.title, metric);
    const indoor = plan.series.filter((series) => !series.outside);
    const count = indoor.reduce((n, series) => n + series.names.length, 0);
    const air = ["co2", "pm25", "voc"].includes(plan.metric);
    const context =
      (air ? "Air Quality" : "Climate") +
      (kind === "floorPlot" ? " · " + this.roomCount(count) : "");
    const tabs = joinMarkup(plan.metrics, (metricName) =>
      renderButton(
        kind + ":" + key + ":" + metricName,
        escapeHtml(plan.fields[metricName]),
        metricName === plan.metric ? "selected" : "",
      ),
    );
    let html =
      '<div class="atmo-tabs chart-fields">' +
      tabs +
      "</div>" +
      this.rangeButtons(parts, plan.hours, plan.unit);
    const label = kind === "floorPlot" && indoor.length === 1 ? indoor[0].names.join(" · ") : metric;
    html += this.historyContent(
      parts, parts.data, plan.series, plan.unit, plan.hours, plan.metric === "pm25",
      { label, outside: plan.available && plan.metric, failed: parts.failed, mixed: plan.mixedUnits },
    );
    return [plan.title, html, context];
  }

  // Reserve blue for the outdoor reference and cycle through the palette for indoor lines.
  traceColor(series, index) {
    return series.outside ? "#88caff" : traceColors[index % traceColors.length];
  }
}
