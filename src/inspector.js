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
  changeDates(kind) {
    const panel = this.stack.at(-1);
    if (kind === "choose") {
      panel.editDate = true;
      return this.draw(true);
    }
    if (kind === "cancel") {
      panel.editDate = false;
      return this.draw(true);
    }
    const a = this.$("#fromDay").value,
      b = this.$("#toDay").value;
    if (!a || !b || b < a || b > this.dateKey(Date.now()))
      return this.say("Choose dates in order through today.");
    const next = new Date(Date.parse(b + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
    panel.dates = { start: this.dayStart(a), end: this.dayStart(next) };
    panel.hours = (panel.dates.end - panel.dates.start) / 3600000;
    panel.editDate = false;
    return panel[0] === "trend" ? this.loadTrend(panel) : this.loadOverlay(panel);
  }
  rangeButtons(hours) {
    const p = this.stack.at(-1);
    const { from, until } = this.windowFor(p, hours);
    const start = this.dateKey(from),
      end = this.dateKey(until - 1),
      today = this.dateKey(Date.now());
    return (
      '<div class="studyRange chart-period">' +
      join(
        [
          [24, "24 Hours"],
          [72, "3 Days"],
          [168, "7 Days"],
          [720, "Last Month"],
        ],
        ([n, title]) => B("period:" + n, title, !p.dates && n === hours ? "selected" : ""),
      ) +
      B("dates:choose", "Custom", p.dates ? "selected" : "") +
      "</div>" +
      (p.editDate
        ? '<div class="date-pair"><label>From<input type="date" id="fromDay" value="' +
          start +
          '" max="' +
          today +
          '"></label><label>Through<input type="date" id="toDay" value="' +
          end +
          '" max="' +
          today +
          '"></label>' +
          B("dates:cancel", "Cancel", "task") +
          B("dates:apply", "Apply", "task") +
          "</div>"
        : help(start + " – " + end))
    );
  }

  unitSuffix(raw) {
    const unit = (raw || "").trim();
    return !unit || /^(°|%)/.test(unit) ? unit : " " + unit;
  }

  historyChart(panel, rows, series, unit, hours, particles = false) {
    panel.chart = null;
    const points = rows.map((line, i) => (panel.hidden?.has(i) ? [] : line));
    const all = points.flat();
    if (!all.length)
      return help(
        rows.length && rows.every((_, i) => panel.hidden?.has(i))
          ? "Select a room below to show its history."
          : "No recorded history available for this selection.",
      );
    const hour = 3600000,
      times = [...new Set(all.map((p) => p.t))].sort((a, b) => a - b);
    const first = times[0],
      last = times.at(-1);
    const values = all.map((p) => p.y);
    const min = values.reduce((v, n) => Math.min(v, n), Infinity),
      max = values.reduce((v, n) => Math.max(v, n), -Infinity);
    const step = Math.max(
      particles ? 0.1 : 1,
      Math.ceil(((max - min) / 4) * (particles ? 10 : 1)) / (particles ? 10 : 1),
    );
    const low = Math.floor((max + min) / 2 / step) * step - 2 * step;
    const count = Math.max(4, Math.ceil((max - low) / step));
    const x = (t) => (first === last ? 180 : 42 + (278 * (t - first)) / (last - first));
    const y = (v) => 166 - (154 * (v - low)) / (step * count);
    const colors = series.map((trace, i) => this.traceColor(trace, i));
    const label = (a, b, text, anchor = "end") =>
      '<text x="' + a + '" y="' + b + '" text-anchor="' + anchor + '">' + esc(text) + "</text>";
    let grid = "";
    for (let i = 0; i <= count; i++) {
      const tick = low + i * step,
        py = y(tick);
      grid +=
        '<path d="M42 ' +
        py +
        ' H320" stroke="#ffffff20"/>' +
        label(
          35,
          py + 4,
          this.measurement(tick, particles) + (unit.startsWith("°") || unit === "%" ? unit : ""),
        );
    }
    const date = (t) =>
      new Date(t).toLocaleDateString(undefined, {
        timeZone: this.h.config?.time_zone,
        month: "short",
        day: "numeric",
      });
    const ticks =
      first === last ? [first] : [0, 1, 2, 3].map((n) => first + ((last - first) * n) / 3);
    for (const [i, t] of ticks.entries()) {
      const text =
        last - first < 48 * hour
          ? new Date(t).toLocaleTimeString(undefined, {
              timeZone: this.h.config?.time_zone,
              hour: "numeric",
              minute: "2-digit",
            })
          : date(t);
      grid += label(x(t), 186, text, !i ? "start" : i === 3 ? "end" : "middle");
    }
    const indoor = series
      .map((s, i) => (s.outside ? -1 : i))
      .filter((i) => i >= 0 && points[i]?.length);
    const band =
      series.filter((s) => !s.outside).length >= 4 && indoor.length > 1 && !panel.allLines;
    const selected = indoor.includes(panel.selected) ? panel.selected : indoor[0];
    if (band || (indoor.length === 1 && series.filter((s) => !s.outside).length === 1)) {
      [colors[0], colors[selected]] = [colors[selected], "#ffdc9e"];
    }
    if (band) {
      const columns = new Map();
      for (const i of indoor)
        for (const p of points[i]) {
          if (!columns.has(p.t)) columns.set(p.t, []);
          columns.get(p.t).push(p.y);
        }
      let prev;
      for (const t of times) {
        const sample = columns.get(t);
        if (!sample) {
          prev = null;
          continue;
        }
        const top = x(t) + "," + y(Math.max(...sample)),
          bottom = x(t) + "," + y(Math.min(...sample));
        if (prev && t - prev.t <= hour * 1.1)
          grid +=
            '<polygon points="' +
            [prev.top, top, bottom, prev.bottom].join(" ") +
            '" fill="#FFE5AD33"/>';
        prev = { t, top, bottom };
      }
    }
    const paths = join(points, (line, i) => {
      if (band && !series[i].outside && i !== selected) return "";
      const chunks = [];
      for (const [j, p] of line.entries()) {
        if (!j || p.t - line[j - 1].t > hour * 1.5) chunks.push([]);
        chunks.at(-1).push(p);
      }
      return join(chunks, (segment) => {
        const d = join(
          segment,
          (p, j) => (j ? "L" : "M") + x(p.t).toFixed(2) + " " + y(p.y).toFixed(2),
        );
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
        const shade =
          points.length === 1
            ? '<path d="' +
              d +
              "L" +
              x(segment.at(-1).t) +
              " 166H" +
              x(segment[0].t) +
              'Z" fill="url(#goldFade)"/>'
            : "";
        return (
          shade +
          '<path d="' +
          d +
          '" stroke-width="' +
          (indoor.length >= 2 && !panel.allLines && selected === i ? 3 : 2) +
          '" stroke="' +
          colors[i] +
          '" ' +
          (series[i].outside ? 'stroke-linecap="round" stroke-dasharray="0.1 5"' : "") +
          "/>"
        );
      });
    });
    const coverage =
      times.length < Math.floor(hours)
        ? times.length + " of " + hours + " hours"
        : points.some((line, i) => !panel.hidden?.has(i) && line.length < Math.floor(hours))
          ? hours + " hours · Partial"
          : hours + " hours";
    const title = date(first) + (date(first) !== date(last) ? " – " + date(last) : "");
    panel.chart = { x, y, first, last, times, colors, points, series, particles, unit };
    return (
      '<div class="studyGraph atmo-chart"><div class="studyHead"><span>' +
      esc(title) +
      '</span><span class="coverage">' +
      esc([unit, coverage].filter(Boolean).join(" · ")) +
      "</span></div>" +
      '<svg class="chartArea" tabindex="0" role="img" aria-label="Hourly history. Tap, drag or use arrow keys to inspect." viewBox="0 0 336 196" fill="none"><defs><linearGradient id="goldFade" x2="0" y2="1"><stop stop-color="#ffda93" stop-opacity=".2"/><stop offset="1" stop-color="#ffda93" stop-opacity=".01"/></linearGradient></defs>' +
      grid +
      paths +
      '<g class="cursor"></g></svg></div>'
    );
  }

  inspectPoint(svg, chart, time) {
    const { x, y, points, series, colors, unit, particles } = chart;
    const header = svg.parentElement.querySelector(".studyHead");
    let dots = '<path d="M' + x(time) + ' 10V166" stroke="#ffffff90"/>';
    let text = "";
    for (const [i, line] of points.entries()) {
      const point = line.find((p) => p.t === time);
      if (!point) continue;
      dots +=
        '<circle cx="' +
        x(time) +
        '" cy="' +
        y(point.y) +
        '" r="7" fill="' +
        colors[i] +
        '" fill-opacity=".22"/><circle cx="' +
        x(time) +
        '" cy="' +
        y(point.y) +
        '" r="4" fill="' +
        colors[i] +
        '" stroke="#29292b"/>';
      text +=
        '<span style="color:' +
        colors[i] +
        '">' +
        esc(
          (points.length > 1 ? series[i].names.join(" / ") + " " : "") +
            this.measurement(point.y, particles) +
            this.unitSuffix(unit),
        ) +
        "</span>";
    }
    svg.querySelector(".cursor").innerHTML = dots;
    header.innerHTML =
      "<span>" +
      esc(
        new Date(time).toLocaleString(undefined, {
          timeZone: this.h.config?.time_zone,
          month: "short",
          day: "numeric",
          hour: "numeric",
        }),
      ) +
      '</span><div class="points">' +
      text +
      "</div>";
    chart.time = time;
  }

  /** Delegate once. A drag on the graph must never turn into a room swipe. */
  bindChart(root) {
    const move = (e) => {
      const svg = e.target.closest(".chartArea"),
        chart = this.stack.at(-1)?.chart;
      if (!svg || !chart) return;
      if (e.type === "pointerdown") svg.setPointerCapture(e.pointerId);
      else if (!svg.hasPointerCapture(e.pointerId)) return;
      const px = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse()).x;
      const nearest = chart.times.reduce((a, t) =>
        Math.abs(chart.x(t) - px) < Math.abs(chart.x(a) - px) ? t : a,
      );
      this.inspectPoint(svg, chart, nearest);
    };
    root.addEventListener("pointerdown", move);
    root.addEventListener("pointermove", move);
    root.addEventListener("keydown", (e) => {
      if (!e.target.matches(".chartArea") || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      const chart = this.stack.at(-1)?.chart;
      if (!chart) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const index =
        chart.times.indexOf(chart.time ?? chart.last) + (e.key === "ArrowLeft" ? -1 : 1);
      this.inspectPoint(
        e.target,
        chart,
        chart.times[Math.max(0, Math.min(index, chart.times.length - 1))],
      );
    });
  }
}
