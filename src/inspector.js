/** Shared hourly chart for room climate, floor comparisons and air quality.
 * Values stay at Recorder precision until they reach a label. No interpolation
 * is performed across recording gaps, even while inspecting a trace.
 */
class Inspector {
  rangeHours(parts, kind) {
    const settings = this.d.pages.apps.atmosphere || {};
    const hours = { "24h": 24, "72h": 72, "7d": 168, "30d": 720 };
    const fallback = { comparison: 168, air_quality: 24, climate: settings.history_hours || 72 };
    return parts.hours || hours[settings.chart_ranges?.[kind]] || fallback[kind];
  }

  dateKey(t) {
    const items = new Intl.DateTimeFormat("en-CA", {
      timeZone: this.h.config?.time_zone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(t);
    const p = Object.fromEntries(items.map((x) => [x.type, x.value]));
    return p.year + "-" + p.month + "-" + p.day;
  }
  // Search actual local day boundaries, including midnight offset changes.
  dayStart(key) {
    let lo = Date.parse(key + "T00:00:00Z") - 86400000,
      hi = lo + 172800000;
    if (!Number.isFinite(lo)) throw Error("Select a date.");
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.dateKey(mid) < key) lo = mid;
      else hi = mid;
    }
    return hi;
  }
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
      const { from: a, to: b } = draft;
      if (!a || !b || b < a || b > today) return this.say("Choose dates in order through today.");
      panel.dates = { start: this.dayStart(a), end: this.dayStart(this.dateShift(b, 1)) };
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
    const fields = join(["from", "to"], (k) => {
      const value = panel.editDate[k];
      return B(
        "dates:" + k,
        "<small>" +
          (k === "from" ? "Start" : "End") +
          "</small><b>" +
          (value ? esc(stamp.format(Date.parse(value))) : "Select date") +
          "</b>",
        field === k ? "selected" : "",
      ).replace("<button", '<button aria-pressed="' + (field === k) + '"');
    });
    const year = +month.slice(0, 4),
      current = +today.slice(0, 4);
    const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
    const options = (n, label, selected, disabled = false) =>
      '<option value="' +
      n +
      '"' +
      (selected ? " selected" : "") +
      (disabled ? " disabled" : "") +
      ">" +
      esc(label) +
      "</option>";
    const months = join(
      Array.from({ length: 12 }, (_, i) => i + 1),
      (n) =>
        options(
          String(n).padStart(2, "0"),
          monthName.format(Date.UTC(year, n - 1, 1)),
          n === date.getUTCMonth() + 1,
          year === current && n > +today.slice(5, 7),
        ),
    );
    const years = join(
      Array.from({ length: current - 1899 }, (_, i) => current - i),
      (y) => options(y, y, y === year),
    );
    const select = (id, label, options) =>
      '<select id="chart-' + id + '" aria-label="' + label + '">' + options + "</select>";
    const nav =
      B("dates:month-" + prev, I("back"), "", "Previous month", prev < "1900-01") +
      select("month", "Month", months) +
      select("year", "Year", years) +
      B("dates:month-" + next, I("next"), "", "Next month", next > today);
    let grid =
      join([..."SMTWTFS"], (letter) => "<b>" + letter + "</b>") +
      "<span></span>".repeat(date.getUTCDay());
    for (let day = 1; day <= days; day++) {
      const key = this.dateShift(first, day - 1);
      const inside = key === from || (key >= from && key <= to);
      const edge = key === from || key === to;
      const cls =
        (inside ? "inside" : "") + (key === from ? " start" : "") + (key === to ? " end" : "");
      grid +=
        '<span class="' +
        cls +
        '">' +
        B(
          "dates:day-" + key,
          day,
          edge ? "selected" : "",
          stamp.format(Date.parse(key)),
          key > today,
        ).replace("<button", '<button aria-pressed="' + inside + '"') +
        "</span>";
    }
    const n = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
    const duration = !to ? "Choose an end date" : n + (n === 1 ? " day" : " days");
    const body =
      '<div class="chart-calendar">' +
      '<div class="date-fields">' +
      fields +
      '</div><div class="month-nav">' +
      nav +
      '</div><div class="month-grid">' +
      grid +
      '</div><div class="date-apply">' +
      '<span aria-live="polite">' +
      duration +
      "</span>" +
      B("dates:apply", "Apply dates", "", "", !to) +
      "</div></div>";
    return ["Custom dates", body, title + " · " + metric];
  }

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
    const custom = !!panel.dates || !periods.some(([n]) => n === hours);
    return (
      '<div class="chart-period">' +
      join(periods, ([n, title]) =>
        B("period:" + n, title, !custom && n === hours ? "selected" : ""),
      ) +
      B("dates:choose", "Custom", custom ? "selected" : "") +
      "</div>" +
      '<div class="chart-date">' +
      B(
        "dates:choose",
        I("calendar", 17) + esc(range) + I("down", 13),
        "",
        "Change dates, " + range,
      ) +
      "<span>" +
      esc(unit) +
      "</span></div>"
    );
  }

  unitSuffix(raw) {
    const unit = (raw || "").trim();
    return !unit || /^(°|%)/.test(unit) ? unit : " " + unit;
  }

  // Never bridge missing Recorder hours, even in the miniature preview or
  // the floor envelope. A single observation is a point, not a flat line.
  hourlyRuns(points) {
    const chunks = [];
    for (const [i, p] of points.entries()) {
      if (!i || p.t - points[i - 1].t > 5400000) chunks.push([]);
      chunks.at(-1).push(p);
    }
    return chunks;
  }

  sparkline(data) {
    const values = data.map((p) => p.y);
    const min = Math.min(...values),
      max = Math.max(...values);
    const first = data[0].t,
      last = data.at(-1).t;
    const x = (p) => (first === last ? 160 : 4 + (312 * (p.t - first)) / (last - first));
    const y = (p) => (min === max ? 28 : 50 - (44 * (p.y - min)) / (max - min));
    const lines = join(
      this.hourlyRuns(data),
      (segment) =>
        '<polyline points="' +
        join(segment, (p) => x(p) + "," + y(p) + " ") +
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

  atmoStats(data, unit, particles) {
    let low = Infinity,
      high = -Infinity,
      sum = 0;
    for (const { y } of data) {
      low = Math.min(low, y);
      high = Math.max(high, y);
      sum += y;
    }
    const stats = [
      ["Low", low],
      ["Average", sum / data.length],
      ["High", high],
    ];
    return (
      '<span class="atmo-metrics">' +
      join(stats, ([name, value]) =>
        txt(this.measurement(value, particles) + this.unitSuffix(unit), name),
      ) +
      "</span>"
    );
  }

  historyChart(panel, rows, series, unit, hours, particles = false) {
    panel.chart = null;
    const points = rows.map((line, i) => (panel.hidden?.has(i) ? [] : line));
    const all = points.flat();
    const hour = 3600000;
    const times = [...new Set(all.map((p) => p.t))].sort((a, b) => a - b);
    const first = times[0],
      last = times.at(-1);
    const indoor = series.filter((s) => !s.outside);
    const many = indoor.length >= 4;
    const band = many && !panel.allLines;
    const selected =
      indoor[panel.selected] && points[panel.selected]?.length
        ? panel.selected
        : indoor.findIndex((s, i) => points[i]?.length);
    const colors = series.map((s, i) =>
      band && !s.outside ? (i === selected ? traceColors[0] : "#dbd7d3") : this.traceColor(s, i),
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
      samples: points.map((row) => new Map(row.map((p) => [p.t, p.y]))),
    });
    if (!all.length) return help("No recorded history available for this selection.");
    const min = all.reduce((v, p) => Math.min(v, p.y), Infinity);
    const max = all.reduce((v, p) => Math.max(v, p.y), -Infinity);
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
    const left = Math.min(122, Math.max(29, 8 + Math.max(...labels.map((s) => s.length)) * glyph));
    const x = (chart.x = (t) =>
      first === last ? 171 : left + ((338 - left) * (t - first)) / (last - first));
    const y = (chart.y = (v) => 184 - (170 * (v - low)) / (step * count));
    const label = (a, b, text, anchor = "end") =>
      '<text x="' + a + '" y="' + b + '" text-anchor="' + anchor + '">' + esc(text) + "</text>";
    let grid = join(labels, (value, i) => {
      const py = y(low + i * step);
      return (
        '<path d="M' +
        left +
        " " +
        py +
        'H338" stroke="#ffffff20"/>' +
        label(left - 7, py + 4, value)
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
      const t = first + ((last - first) * i) / Math.max(ticks - 1, 1);
      const text = short ? fmt.format(t).replace(/\s/g, "").toLowerCase() : fmt.format(t);
      if (text !== previous)
        grid += label(
          x(t),
          206,
          text,
          ticks === 1 ? "middle" : i === 0 ? "start" : i === ticks - 1 ? "end" : "middle",
        );
      previous = text;
    }
    const path = (segment, edge) =>
      join(segment, (p, i) => (i ? "L" : "M") + x(p.t).toFixed(2) + " " + y(p[edge]).toFixed(2));
    if (band) {
      const limits = [];
      for (const t of times) {
        const samples = indoor.map((s, i) => chart.samples[i]?.get(t)).filter(Number.isFinite);
        if (samples.length)
          limits.push({ t, high: Math.max(...samples), low: Math.min(...samples) });
      }
      grid += join(this.hourlyRuns(limits), (run) => {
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
    const paths = join(points, (line, i) => {
      if (band && !series[i].outside && i !== selected) return "";
      return join(this.hourlyRuns(line), (segment) => {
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
        const d = path(segment, "y");
        const shade =
          indoor.length === 1 && !series[i].outside
            ? '<path d="' +
              d +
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
          d +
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
    const partial = points.some(
      (line, i) => !panel.hidden?.has(i) && line.length < Math.floor(hours),
    );
    const coverage = hours + " hours" + (partial ? " · Partial history" : "");
    return (
      '<div class="studyGraph atmo-chart">' +
      '<svg class="chartArea" tabindex="0" role="slider" aria-valuemin="0" aria-valuemax="' +
      (times.length - 1) +
      '" aria-label="Hourly history, ' +
      esc(coverage) +
      '. Tap, drag or use arrow keys to inspect." viewBox="0 0 346 214" fill="none">' +
      '<defs><linearGradient id="goldFade" x2="0" y2="1"><stop stop-color="#ffda93" stop-opacity=".17"/><stop offset="1" stop-color="#ffda93" stop-opacity=".01"/></linearGradient></defs>' +
      grid +
      paths +
      '<g class="cursor"></g></svg></div>'
    );
  }

  // A single set of interactive rows is both the legend and the readout.
  chartReadings(panel, label, outsideMetric) {
    const { indoor, series, selected, many, band, colors, points, suffix, particles } = panel.chart;
    const sample = (i) => '<span data-sample="' + i + '">—</span>';
    const out = series.findIndex((s) => s.outside);
    const outside = !outsideMetric
      ? ""
      : B(
          "outside:" + outsideMetric,
          out < 0 ? I("plus", 15) + "Outside" : "<i></i>Outside " + sample(out),
          "outside" + (out < 0 ? "" : " selected"),
        ).replace("<button", '<button aria-pressed="' + (out >= 0) + '"');
    const reset = outside
      ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 3v6h6M4 9a8.5 8.5 0 1 1 0 6"/></svg>'
      : "Reset";
    let html =
      '<div class="history-readout"><time>—</time>' +
      B("chartReset", reset, "", "Reset to latest reading") +
      outside +
      "</div>";
    if (indoor.length === 1) {
      html += '<div class="single-reading">' + esc(label) + sample(0) + "</div>";
      if (points[0]?.length) html += this.atmoStats(points[0], suffix, particles);
      return html;
    }
    if (many)
      html +=
        '<div class="band-bar"><span>' +
        (band ? "<i></i>Room range" : "Visible rooms") +
        " <b></b></span>" +
        B("band", (band ? "All lines" : "Room range") + I("next", 14)) +
        "</div>";
    html +=
      '<div class="chart-rooms' +
      (many ? " many" : "") +
      (band ? " band" : "") +
      '">' +
      join(indoor, (s, i) => {
        const pressed = band ? selected === i : !panel.hidden?.has(i);
        return B(
          (band ? "highlight:" : "trace:") + i,
          "<i></i><strong>" + esc(s.names.join(" · ")) + "</strong>" + sample(i),
          "atmo-row" + (pressed ? " selected" : ""),
        ).replace(
          "<button",
          '<button style="--trace:' + colors[i] + '" aria-pressed="' + pressed + '"',
        );
      }) +
      "</div>";
    return html + help(band ? "Tap a room to highlight it" : "Tap a room to hide or show its line");
  }

  // Look up irregularly spaced samples without traversing the entire
  // selected history for each pointer movement.
  nearestHour(times, time) {
    let lo = 0,
      hi = times.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (times[mid] < time) lo = mid + 1;
      else hi = mid;
    }
    return lo && time - times[lo - 1] <= times[lo] - time ? times[lo - 1] : times[lo];
  }

  syncInspector(panel) {
    const chart = panel.chart;
    if (!chart || panel.editDate) return;
    const visible = chart.indoor.filter((s, i) => !panel.hidden?.has(i));
    const range = this.$(".band-bar b");
    if (range) range.textContent = chart.band ? "—" : visible.length + " of " + chart.indoor.length;
    const svg = this.$(".studyGraph .chartArea");
    if (!svg || !chart.times.length) return;
    const time = panel.inspected ?? chart.last;
    const closest = this.nearestHour(chart.times, time);
    this.inspectPoint(svg, chart, closest);
  }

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
    for (const [i, s] of series.entries()) {
      const value = samples[i]?.get(time);
      const element = this.$('[data-sample="' + i + '"]');
      if (element) element.textContent = value === undefined ? "—" : format(value) + suffix;
      if (value === undefined) continue;
      descriptions.push(s.names.join(", ") + " " + format(value) + this.unitSuffix(chart.unit));
      if (!s.outside) indoor.push(value);
      if (band && i !== selected && !s.outside) continue;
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
    root.addEventListener("change", (e) => {
      if (!e.target.matches(".month-nav select")) return;
      this.changeDates("month-" + this.$("#chart-year").value + "-" + this.$("#chart-month").value);
    });
    const move = (e) => {
      const svg = e.target.closest(".chartArea"),
        chart = this.stack.at(-1)?.chart;
      if (!svg || !chart?.times.length) return;
      if (e.type === "pointerdown") svg.setPointerCapture(e.pointerId);
      else if (!svg.hasPointerCapture(e.pointerId)) return;
      const px = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse()).x;
      const time =
        chart.first === chart.last
          ? chart.first
          : chart.first +
            ((px - chart.x(chart.first)) * (chart.last - chart.first)) /
              (chart.x(chart.last) - chart.x(chart.first));
      const nearest = this.nearestHour(chart.times, time);
      this.stack.at(-1).inspected = nearest;
      if (nearest !== chart.time) this.inspectPoint(svg, chart, nearest);
    };
    root.addEventListener("pointerdown", move);
    root.addEventListener("pointermove", move);
    root.addEventListener("keydown", (e) => {
      if (
        !e.target.matches(".chartArea") ||
        !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
      )
        return;
      const chart = this.stack.at(-1)?.chart;
      if (!chart) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const index =
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? chart.times.length - 1
            : chart.times.indexOf(chart.time ?? chart.last) + (e.key === "ArrowLeft" ? -1 : 1);
      const time = chart.times[Math.max(0, Math.min(index, chart.times.length - 1))];
      this.stack.at(-1).inspected = time;
      this.inspectPoint(e.target, chart, time);
    });
  }
}
