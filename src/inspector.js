/*
 * The graph uses SVG, a set of drawing instructions in the web page. A point has time t in
 * milliseconds and value y in sensor units. The inspector moves the guide line and updates the
 * readout at a real sample time, using the same data for touch and keyboard input.
 */
/** Shared hourly chart for room climate, floor comparisons and air quality.
 * Values stay at Recorder precision until they reach a label. No interpolation
 * is performed across recording gaps, even while inspecting a trace.
 */
class Inspector {
  // Use a temporary user selection first, then a saved preference, then the default for this
  // kind of chart.
  rangeHours(parts, kind) {
    const settings = this.d.pages.apps.atmosphere || {};
    const hours = { "24h": 24, "72h": 72, "7d": 168, "30d": 720 };
    const fallback = { comparison: 168, air_quality: 24, climate: settings.history_hours || 72 };
    return parts.hours || hours[settings.chart_ranges?.[kind]] || fallback[kind];
  }

  // Convert a moment into a sortable YYYY-MM-DD string in the home's time zone.
  dateKey(timestamp, zone = this.h.config?.time_zone || "UTC") {
    const items = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(timestamp);
    // Collect the named year, month and day parts so the browser's preferred date order does not
    // affect comparisons.
    const dateParts = Object.fromEntries(items.map((part) => [part.type, part.value]));
    return dateParts.year + "-" + dateParts.month + "-" + dateParts.day;
  }
  // Search actual local day boundaries, including midnight offset changes.
  dayStart(key) {
    let lowerBound = Date.parse(key + "T00:00:00Z") - 86400000,
      upperBound = lowerBound + 172800000;
    if (!Number.isFinite(lowerBound)) throw Error("Select a date.");
    // Each pass discards half the possible times until we locate the start of the selected local
    // date.
    while (upperBound - lowerBound > 1) {
      const mid = Math.floor((lowerBound + upperBound) / 2);
      if (this.dateKey(mid) < key) lowerBound = mid;
      else upperBound = mid;
    }
    return upperBound;
  }
  // Return the start and end in milliseconds. A custom date selection takes precedence over a
  // rolling number of hours.
  windowFor(panel, hours) {
    const until = panel.dates?.end ?? Date.now(),
      from = panel.dates?.start ?? until - hours * 3600000;
    return { from, until };
  }
  // Calendar days use ISO keys for ordering. Only the final endpoints are
  // mapped onto Home Assistant's local clock. DST days can be 23 or 25 hours.
  dateShift(key, days) {
    return new Date(Date.parse(key) + days * 86400000).toISOString().slice(0, 10);
  }

  // Edit a temporary pair of dates. Only an accepted range triggers a new history request.
  changeDates(kind) {
    const panel = this.stack.at(-1);
    if (!panel) return;
    if (kind === "choose") {
      const { from, to, hours } = panel.dateWindow || {};
      if (!from || !to) return;
      panel.editDate = {
        from: hours === 24 && !panel.dates ? this.dateShift(to, -6) : from,
        to,
        month: to.slice(0, 7),
        field: "from",
        scroll: this.$(".body").scrollTop,
      };
      this.draw(true);
      this.$(".body").scrollTop = 0;
      return;
    }
    const draft = panel.editDate;
    if (!draft) return;
    if (kind === "cancel") {
      panel.editDate = null;
      this.draw(true);
      this.$(".body").scrollTop = draft.scroll;
      return;
    }
    const today = this.dateKey(Date.now());
    if (kind === "apply") {
      const { from: startDate, to: endDate } = draft;
      if (!startDate || !endDate || endDate < startDate || endDate > today)
        return this.say("Choose dates in order through today.");
      panel.dates = {
        start: this.dayStart(startDate),
        end: this.dayStart(this.dateShift(endDate, 1)),
      };
      panel.hours = (panel.dates.end - panel.dates.start) / 3600000;
      panel.editDate = panel.inspected = null;
      return panel[0] === "trend" ? this.loadTrend(panel) : this.loadOverlay(panel);
    }
    if (kind === "from" || kind === "to") {
      draft.field = kind;
      draft.month = (draft[kind] || draft.from).slice(0, 7);
    } else if (kind.startsWith("day-")) {
      const key = kind.slice(4);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key > today || key < "1900-01-01") return;
      if (draft.field === "from") {
        draft.from = key;
        draft.to = "";
        draft.field = "to";
      } else {
        [draft.from, draft.to] = [draft.from, key].sort();
        draft.field = "from";
      }
    } else if (kind.startsWith("month-")) {
      const month = kind.slice(6);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < "1900-01") return;
      draft.month = month > today ? today.slice(0, 7) : month;
    }
    this.draw(true);
  }

  /**
   * Build month and year choices for the draft calendar. Disable navigation outside the
   * supported dates while the user is choosing a range.
   */
  calendarNavigation(month, today, date, prev, next) {
    const year = +month.slice(0, 4),
      current = +today.slice(0, 4);
    const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
    const options = (optionValue, label, selected, disabled = false) =>
      '<option value="' +
      optionValue +
      '"' +
      (selected ? " selected" : "") +
      (disabled ? " disabled" : "") +
      ">" +
      escapeHtml(label) +
      "</option>";
    // Build the calendar controls for the draft date range. The visible chart keeps its
    // previous range until the user applies these choices.
    const months = joinMarkup(
      Array.from({ length: 12 }, (_, i) => i + 1),
      (monthNumber) =>
        options(
          String(monthNumber).padStart(2, "0"),
          monthName.format(Date.UTC(year, monthNumber - 1, 1)),
          monthNumber === date.getUTCMonth() + 1,
          year === current && monthNumber > +today.slice(5, 7),
        ),
    );
    const years = joinMarkup(
      Array.from({ length: current - 1899 }, (_, i) => current - i),
      (yearNumber) => options(yearNumber, yearNumber, yearNumber === year),
    );
    const select = (id, label, options) =>
      '<select id="chart-' + id + '" aria-label="' + label + '">' + options + "</select>";
    return (
      renderButton(
        "dates:month-" + prev,
        renderIcon("back"),
        "",
        "Previous month",
        prev < "1900-01",
      ) +
      select("month", "Month", months) +
      select("year", "Year", years) +
      renderButton("dates:month-" + next, renderIcon("next"), "", "Next month", next > today)
    );
  }
  // Build the monthly calendar and highlight the draft start and end dates.
  datePicker(panel, title, metric) {
    const { from, to, month, field } = panel.editDate;
    const today = this.dateKey(Date.now());
    const first = month + "-01";
    const date = new Date(first);
    const prev = this.dateShift(first, -1).slice(0, 7);
    const next = this.dateShift(first, 31).slice(0, 7);
    const days = (Date.parse(next + "-01") - Date.parse(first)) / 86400000;
    const stamp = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
    const fields = joinMarkup(["from", "to"], (fieldName) => {
      const value = panel.editDate[fieldName];
      return renderButton(
        "dates:" + fieldName,
        "<small>" +
          (fieldName === "from" ? "Start" : "End") +
          "</small><b>" +
          (value ? escapeHtml(stamp.format(Date.parse(value))) : "Select date") +
          "</b>",
        field === fieldName ? "selected" : "",
      ).replace("<button", '<button aria-pressed="' + (field === fieldName) + '"');
    });
    const nav = this.calendarNavigation(month, today, date, prev, next);
    let dayButtons =
      joinMarkup([..."SMTWTFS"], (letter) => "<b>" + letter + "</b>") +
      "<span></span>".repeat(date.getUTCDay());
    for (let day = 1; day <= days; day++) {
      const key = this.dateShift(first, day - 1);
      const inside = key === from || (key >= from && key <= to);
      const edge = key === from || key === to;
      const cls =
        (inside ? "inside" : "") + (key === from ? " start" : "") + (key === to ? " end" : "");
      dayButtons +=
        '<span class="' +
        cls +
        '">' +
        renderButton(
          "dates:day-" + key,
          day,
          edge ? "selected" : "",
          stamp.format(Date.parse(key)),
          key > today,
        ).replace("<button", '<button aria-pressed="' + inside + '"') +
        "</span>";
    }
    const dayCount = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
    const duration = !to ? "Choose an end date" : dayCount + (dayCount === 1 ? " day" : " days");
    const body =
      '<div class="chart-calendar">' +
      '<div class="date-fields">' +
      fields +
      '</div><div class="month-nav">' +
      nav +
      '</div><div class="month-grid">' +
      dayButtons +
      '</div><div class="date-apply">' +
      '<span aria-live="polite">' +
      duration +
      "</span>" +
      renderButton("dates:apply", "Apply dates", "", "", !to) +
      "</div></div>";
    return ["Custom dates", body, title + " · " + metric];
  }

  // Build time-range shortcuts and a link to the custom date picker.
  rangeButtons(panel, hours, unit = "") {
    const until = panel.dates?.end ?? panel.until ?? panel.plotWindow?.until ?? Date.now();
    const from = panel.dates?.start ?? until - hours * 3600000;
    panel.dateWindow = { from: this.dateKey(from), to: this.dateKey(until - 1), hours };
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: this.h.config?.time_zone || "UTC",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    const range = fmt.formatRange(from, until - 1);
    const periods = [
      [24, "24 Hours"],
      [168, "7 Days"],
      [720, "Last Month"],
    ];
    const custom = !!panel.dates || !periods.some(([hourCount]) => hourCount === hours);
    return (
      '<div class="chart-period">' +
      joinMarkup(periods, ([hourCount, title]) =>
        renderButton(
          "period:" + hourCount,
          title,
          !custom && hourCount === hours ? "selected" : "",
        ),
      ) +
      renderButton("dates:choose", "Custom", custom ? "selected" : "") +
      "</div>" +
      '<div class="chart-date">' +
      renderButton(
        "dates:choose",
        renderIcon("calendar", 17) + escapeHtml(range) + renderIcon("down", 13),
        "",
        "Change dates, " + range,
      ) +
      "<span>" +
      escapeHtml(unit) +
      "</span></div>"
    );
  }

  // Format the amount of space between a number and its unit.
  unitSuffix(raw) {
    const unit = (raw || "").trim();
    return !unit || /^(°|%)/.test(unit) ? unit : " " + unit;
  }

  // Never bridge missing Recorder hours, even in the miniature preview or
  // the floor envelope. A single observation is a point, not a flat line.
  hourlyRuns(points) {
    const chunks = [];
    for (const [index, point] of points.entries()) {
      // Samples are normally an hour apart. Start a new line after 90 minutes
      // (5,400,000 milliseconds) so a missing hour stays visible as a gap.
      if (!index || point.t - points[index - 1].t > 5400000) chunks.push([]);
      chunks.at(-1).push(point);
    }
    return chunks;
  }

  // Draw a miniature history preview with a separate path for each continuous stretch of
  // readings.
  sparkline(data) {
    const values = data.map((point) => point.y);
    const min = Math.min(...values),
      max = Math.max(...values);
    const first = data[0].t,
      last = data.at(-1).t;
    const x = (point) => (first === last ? 160 : 4 + (312 * (point.t - first)) / (last - first));
    const y = (point) => (min === max ? 28 : 50 - (44 * (point.y - min)) / (max - min));
    const lines = joinMarkup(
      this.hourlyRuns(data),
      (segment) =>
        '<polyline points="' +
        joinMarkup(segment, (point) => x(point) + "," + y(point) + " ") +
        '" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>' +
        '<circle cx="' +
        x(segment.at(-1)) +
        '" cy="' +
        y(segment.at(-1)) +
        '" r="3" fill="currentColor"/>',
    );
    return (
      '<svg class="chartArea" viewBox="0 0 320 56" fill="none" aria-hidden="true">' +
      '<path d="M2 4H318 M2 28H318 M2 52H318" stroke="#ffffff20"/>' +
      lines +
      "</svg>"
    );
  }

  // Find the lowest, average and highest values in the available samples. Round only when
  // preparing labels.
  atmoStats(data, unit, particles) {
    let low = Infinity,
      high = -Infinity,
      sum = 0;
    for (const { y: value } of data) {
      low = Math.min(low, value);
      high = Math.max(high, value);
      sum += value;
    }
    const stats = [
      ["Low", low],
      ["Average", data.length ? sum / data.length : 0],
      ["High", high],
    ];
    return (
      '<span class="atmo-metrics">' +
      joinMarkup(stats, ([name, value]) =>
        renderLabel(
          data.length ? this.measurement(value, particles) + this.unitSuffix(unit) : "—",
          name,
        ),
      ) +
      "</span>"
    );
  }

  /**
   * Map time to horizontal position and readings to height. Save both conversions on the chart
   * for touch inspection. Return the grid and labels as SVG, the browser’s drawing language.
   */
  historyAxes(chart, all, hour) {
    const { particles, first, last, times } = chart;
    const min = all.reduce((v, point) => Math.min(v, point.y), Infinity);
    const max = all.reduce((v, point) => Math.max(v, point.y), -Infinity);
    // A tenth of a unit can matter for particle counts. Work at that precision before
    // rounding a tick interval so adjacent labels remain distinct.
    const scale = particles ? 10 : 1;
    const step = Math.max(1, Math.ceil(((max - min) * scale) / 4)) / scale;
    const low = Math.floor((max + min) / 2 / step) * step - 2 * step;
    const count = Math.max(4, Math.ceil((max - low) / step));
    const labels = Array.from({ length: count + 1 }, (_, i) =>
      this.measurement(low + i * step, particles),
    );
    // SVG coordinates scale with the plot, while text honors the user's root size.
    const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const glyph = Math.max(9, 0.56 * rootSize);
    const left = Math.min(
      122,
      Math.max(29, 8 + Math.max(...labels.map((seriesEntry) => seriesEntry.length)) * glyph),
    );
    // Save the same two functions for the cursor. Time grows to the right. SVG counts
    // pixels down from the top, so higher readings must move toward smaller y values.
    const x = (chart.x = (timestamp) =>
      first === last ? 171 : left + ((338 - left) * (timestamp - first)) / (last - first));
    const y = (chart.y = (v) => 184 - (170 * (v - low)) / (step * count));
    const label = (a, b, text, anchor = "end") =>
      '<text x="' +
      a +
      '" y="' +
      b +
      '" text-anchor="' +
      anchor +
      '">' +
      escapeHtml(text) +
      "</text>";
    let axisMarkup = joinMarkup(labels, (value, i) => {
      const tickY = y(low + i * step);
      return (
        '<path d="M' +
        left +
        " " +
        tickY +
        'H338" stroke="#ffffff20"/>' +
        label(left - 7, tickY + 4, value)
      );
    });
    const timeZone = this.h.config?.time_zone || "UTC";
    const short = last - first < 48 * hour;
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      ...(short ? { hour: "numeric" } : { month: "short", day: "numeric" }),
    });
    const ticks = Math.min(
      rootSize > 21 ? 2 : short ? 4 : 3,
      times.length,
      Math.ceil((last - first) / (short ? hour : 24 * hour)) + 1,
    );
    let previous;
    for (let i = 0; i < ticks; i++) {
      const timestamp = first + ((last - first) * i) / Math.max(ticks - 1, 1);
      const text = short
        ? fmt.format(timestamp).replace(/\s/g, "").toLowerCase()
        : fmt.format(timestamp);
      if (text !== previous)
        axisMarkup += label(
          x(timestamp),
          206,
          text,
          ticks === 1 ? "middle" : i === 0 ? "start" : i === ticks - 1 ? "end" : "middle",
        );
      previous = text;
    }
    return axisMarkup;
  }

  /**
   * Draw the optional band and the visible lines in that order. Every gap starts a new segment
   * so a missing reading cannot look like a measured trend.
   */
  historyPaths(chart, panel) {
    const { x, y, band, times, indoor, points, series, selected, colors } = chart;
    let bandMarkup = "";
    // In an SVG path, M moves to the first point without drawing. Each L draws a line to the
    // next sample.
    const path = (segment, edge) =>
      joinMarkup(
        segment,
        (point, i) => (i ? "L" : "M") + x(point.t).toFixed(2) + " " + y(point[edge]).toFixed(2),
      );
    if (band) {
      const limits = [];
      // Collect the lowest and highest indoor readings at each time. Tracing one edge backwards
      // closes the shaded region.
      for (const timestamp of times) {
        const samples = indoor
          .map((seriesEntry, i) => chart.samples[i]?.get(timestamp))
          .filter(Number.isFinite);
        if (samples.length)
          limits.push({ t: timestamp, high: Math.max(...samples), low: Math.min(...samples) });
      }
      bandMarkup += joinMarkup(this.hourlyRuns(limits), (run) => {
        const upper = path(run, "high");
        const lower = path([...run].reverse(), "low");
        return (
          '<path class="envelope" d="' +
          upper +
          "L" +
          lower.slice(1) +
          'Z" fill="#9caabf" fill-opacity=".21"/><path d="' +
          upper +
          lower +
          '" stroke="#c1cbd6" stroke-opacity=".55" stroke-width="1"/>'
        );
      });
    }
    const paths = joinMarkup(points, (line, i) => {
      if (band && !series[i].outside && i !== selected) return "";
      return joinMarkup(this.hourlyRuns(line), (segment) => {
        if (segment.length === 1)
          return (
            '<circle cx="' +
            x(segment[0].t) +
            '" cy="' +
            y(segment[0].y) +
            '" r="2.6" fill="' +
            colors[i] +
            '"/>'
          );
        const pathData = path(segment, "y");
        const shade =
          indoor.length === 1 && !series[i].outside
            ? '<path d="' +
              pathData +
              "L" +
              x(segment.at(-1).t) +
              " 184H" +
              x(segment[0].t) +
              'Z" fill="url(#goldFade)"/>'
            : "";
        const highlight = band || (indoor.length > 1 && panel.selected === i && !panel.allLines);
        return (
          shade +
          '<path d="' +
          pathData +
          '" stroke-width="' +
          (highlight ? 3 : 2) +
          '" stroke="' +
          colors[i] +
          '" stroke-linejoin="round" ' +
          (series[i].outside ? 'stroke-linecap="round" stroke-dasharray="0.1 5"' : "") +
          "/>"
        );
      });
    });
    return bandMarkup + paths;
  }
  // Reserve the graph and its readout even on the first request. Never display
  // samples from a prior measurement under the newly selected units.
  historyContent(panel, rows, series, unit, hours, particles, options) {
    const { label, outside, failed, mixed } = options;
    const graph = this.historyChart(
      panel, rows || series.map(() => []), series, unit, hours, particles,
    );
    const message = !rows
      ? "Loading history…"
      : failed
        ? "History unavailable. Check Recorder."
        : "";
    return (
      '<div class="history-content">' +
      (message ? this.historyMessage(message) : graph) +
      this.chartReadings(panel, label, outside) +
      (mixed ? helpText("Readings with different units are shown in their rooms.") : "") +
      "</div>"
    );
  }

  historyMessage(message) {
    return (
      '<div class="studyGraph atmo-chart"><span class="history-status" role="status">' +
      escapeHtml(message) + "</span></div>"
    );
  }

  // Turn the readings into axes, labeled lines or a range band. Keep the coordinate functions
  // for later inspection.
  historyChart(panel, rows, series, unit, hours, particles = false) {
    panel.chart = null;
    const points = rows.map((line, i) => (panel.hidden?.has(i) ? [] : line));
    const all = points.flat();
    const hour = 3600000;
    const times = [...new Set(all.map((point) => point.t))].sort((a, b) => a - b);
    const first = times[0],
      last = times.at(-1);
    const indoor = series.filter((seriesEntry) => !seriesEntry.outside);
    const many = indoor.length >= 4;
    const band = many && !panel.allLines;
    const selected =
      indoor[panel.selected] && (!all.length || points[panel.selected]?.length)
        ? panel.selected
        : indoor.findIndex((seriesEntry, i) => points[i]?.length);
    const colors = series.map((seriesEntry, i) =>
      band && !seriesEntry.outside
        ? i === selected
          ? traceColors[0]
          : "#dbd7d3"
        : this.traceColor(seriesEntry, i),
    );
    const suffix = unit.startsWith("°") ? "°" : unit === "%" ? "%" : "";
    // Keep room labels and toggle buttons available even when a selected
    // series has no history, so another trace can be enabled.
    const chart = (panel.chart = {
      times,
      first,
      last,
      series,
      indoor,
      colors,
      points,
      selected,
      many,
      band,
      particles,
      suffix,
      unit,
      samples: points.map((row) => new Map(row.map((point) => [point.t, point.y]))),
    });
    if (!all.length) return this.historyMessage("No recorded history available for this selection.");
    const axisMarkup = this.historyAxes(chart, all, hour);
    const paths = this.historyPaths(chart, panel);
    const partial = points.some(
      (line, i) => !panel.hidden?.has(i) && line.length < Math.floor(hours),
    );
    const coverage = hours + " hours" + (partial ? " · Partial history" : "");
    return (
      '<div class="studyGraph atmo-chart">' +
      '<svg class="chartArea" tabindex="0" role="slider" aria-valuemin="0" aria-valuemax="' +
      (times.length - 1) +
      '" aria-label="Hourly history, ' +
      escapeHtml(coverage) +
      '. Tap, drag or use arrow keys to inspect." viewBox="0 0 346 214" fill="none">' +
      '<defs><linearGradient id="goldFade" x2="0" y2="1"><stop stop-color="#ffda93" stop-opacity=".17"/><stop offset="1" stop-color="#ffda93" stop-opacity=".01"/></linearGradient></defs>' +
      axisMarkup +
      paths +
      '<g class="cursor"></g></svg></div>'
    );
  }

  // A single set of interactive rows is both the legend and the readout.
  chartReadings(panel, label, outsideMetric) {
    const { indoor, series, selected, many, band, colors, points, suffix, particles } = panel.chart;
    const sample = (i) => '<span data-sample="' + i + '">—</span>';
    const out = series.findIndex((seriesEntry) => seriesEntry.outside);
    const outside = !outsideMetric
      ? ""
      : renderButton(
          "outside:" + outsideMetric,
          out < 0 ? renderIcon("plus", 15) + "Outside" : "<i></i>Outside " + sample(out),
          "outside" + (out < 0 ? "" : " selected"),
        ).replace("<button", '<button aria-pressed="' + (out >= 0) + '"');
    const reset = outside
      ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 3v6h6M4 9a8.5 8.5 0 1 1 0 6"/></svg>'
      : "Reset";
    let html =
      '<div class="history-readout"><time>—</time>' +
      renderButton("chartReset", reset, "", "Reset to latest reading") +
      outside +
      "</div>";
    if (indoor.length === 1) {
      html += '<div class="single-reading">' + escapeHtml(label) + sample(0) + "</div>";
      html += this.atmoStats(points[0] || [], suffix, particles);
      return html;
    }
    if (many)
      html +=
        '<div class="band-bar"><span>' +
        (band ? "<i></i>Room range" : "Visible rooms") +
        " <b></b></span>" +
        renderButton("band", (band ? "All lines" : "Room range") + renderIcon("next", 14)) +
        "</div>";
    html +=
      '<div class="chart-rooms' +
      (many ? " many" : "") +
      (band ? " band" : "") +
      '">' +
      joinMarkup(indoor, (seriesEntry, i) => {
        const pressed = band ? selected === i : !panel.hidden?.has(i);
        return renderButton(
          (band ? "highlight:" : "trace:") + i,
          "<i></i><strong>" + escapeHtml(seriesEntry.names.join(" · ")) + "</strong>" + sample(i),
          "atmo-row" + (pressed ? " selected" : ""),
        ).replace(
          "<button",
          '<button style="--trace:' + colors[i] + '" aria-pressed="' + pressed + '"',
        );
      }) +
      "</div>";
    return (
      html + helpText(band ? "Tap a room to highlight it" : "Tap a room to hide or show its line")
    );
  }

  // Look up irregularly spaced samples without traversing the entire
  // selected history for each pointer movement.
  nearestHour(times, time) {
    let leftIndex = 0,
      rightIndex = times.length - 1;
    // The times are sorted. Check the middle item to discard half the remaining choices, then
    // compare the closest two times.
    while (leftIndex < rightIndex) {
      const mid = Math.floor((leftIndex + rightIndex) / 2);
      if (times[mid] < time) leftIndex = mid + 1;
      else rightIndex = mid;
    }
    return leftIndex && time - times[leftIndex - 1] <= times[leftIndex] - time
      ? times[leftIndex - 1]
      : times[leftIndex];
  }

  // When the chart is redrawn, restore the selected hour or start at the latest recorded sample.
  syncInspector(panel) {
    const chart = panel.chart;
    if (!chart || panel.editDate) return;
    const visible = chart.indoor.filter((seriesEntry, i) => !panel.hidden?.has(i));
    const range = this.$(".band-bar b");
    if (range) range.textContent = chart.band ? "—" : visible.length + " of " + chart.indoor.length;
    const svg = this.$(".studyGraph .chartArea");
    if (!svg || !chart.times.length) return;
    const time = panel.inspected ?? chart.last;
    const closest = this.nearestHour(chart.times, time);
    this.inspectPoint(svg, chart, closest);
  }

  // Place the line and dots at one hour and update the text a screen reader can announce.
  inspectPoint(svg, chart, time) {
    const { x, y, samples, series, colors, suffix, particles, band, selected } = chart;
    let dots =
      '<line x1="' +
      x(time) +
      '" x2="' +
      x(time) +
      '" y1="10" y2="184" stroke="#ffffff90" style="stroke-dasharray:3 3"/>';
    const indoor = [],
      descriptions = [];
    const format = (value) => this.measurement(value, particles);
    for (const [i, seriesEntry] of series.entries()) {
      const value = samples[i]?.get(time);
      const element = this.$('[data-sample="' + i + '"]');
      if (element) element.textContent = value === undefined ? "—" : format(value) + suffix;
      if (value === undefined) continue;
      descriptions.push(
        seriesEntry.names.join(", ") + " " + format(value) + this.unitSuffix(chart.unit),
      );
      if (!seriesEntry.outside) indoor.push(value);
      if (band && i !== selected && !seriesEntry.outside) continue;
      dots +=
        '<circle cx="' +
        x(time) +
        '" cy="' +
        y(value) +
        '" r="4" fill="' +
        colors[i] +
        '" stroke="#29292b" stroke-width="1.5"/>';
    }
    svg.querySelector(".cursor").innerHTML = dots;
    const range = this.$(".band-bar b");
    if (range && band)
      range.textContent = indoor.length
        ? format(Math.min(...indoor)) + "–" + format(Math.max(...indoor)) + suffix
        : "—";
    const timeZone = this.h.config?.time_zone || "UTC";
    const stamp = new Date(time);
    const when =
      stamp.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric" }) +
      " · " +
      stamp.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
    const field = this.$(".history-readout time");
    field.dateTime = stamp.toISOString();
    field.textContent = when;
    svg.setAttribute("aria-valuenow", chart.times.indexOf(time));
    svg.setAttribute("aria-valuetext", [when, ...descriptions].join(", "));
    chart.time = time;
  }

  /** Delegate once. A drag on the graph must never turn into a room swipe. */
  bindChart(root) {
    root.addEventListener("change", (event) => {
      if (!event.target.matches(".month-nav select")) return;
      this.changeDates("month-" + this.$("#chart-year").value + "-" + this.$("#chart-month").value);
    });
    // Convert the pointer location inside the chart into a time before selecting the nearest
    // recorded hour.
    const move = (event) => {
      const svg = event.target.closest(".chartArea"),
        chart = this.stack.at(-1)?.chart;
      if (!svg || !chart?.times.length) return;
      if (event.type === "pointerdown") svg.setPointerCapture(event.pointerId);
      else if (!svg.hasPointerCapture(event.pointerId)) return;
      const chartX = new DOMPoint(event.clientX, event.clientY).matrixTransform(
        svg.getScreenCTM().inverse(),
      ).x;
      const time =
        chart.first === chart.last
          ? chart.first
          : chart.first +
            ((chartX - chart.x(chart.first)) * (chart.last - chart.first)) /
              (chart.x(chart.last) - chart.x(chart.first));
      const nearest = this.nearestHour(chart.times, time);
      this.stack.at(-1).inspected = nearest;
      if (nearest !== chart.time) this.inspectPoint(svg, chart, nearest);
    };
    root.addEventListener("pointerdown", move);
    root.addEventListener("pointermove", move);
    root.addEventListener("keydown", (event) => {
      if (
        !event.target.matches(".chartArea") ||
        !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
      )
        return;
      const chart = this.stack.at(-1)?.chart;
      if (!chart) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const index =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? chart.times.length - 1
            : chart.times.indexOf(chart.time ?? chart.last) + (event.key === "ArrowLeft" ? -1 : 1);
      const time = chart.times[Math.max(0, Math.min(index, chart.times.length - 1))];
      this.stack.at(-1).inspected = time;
      this.inspectPoint(event.target, chart, time);
    });
  }
}
