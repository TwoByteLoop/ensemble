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

  rangeButtons(hours) {
    const options = [24, 72, 168, 720];
    if (!options.includes(hours)) options.push(hours);
    return (
      '<div class="studyRange">' +
      join(
        options.sort((a, b) => a - b),
        (n) =>
          B(
            "period:" + n,
            n >= 168 && n % 24 === 0 ? n / 24 + "D" : n + "H",
            n === hours ? "selected" : "",
          ),
      ) +
      "</div>"
    );
  }

  historyChart(panel, rows, series, unit, hours, particles = false) {
    const points = rows.map((line, i) => (panel.hidden?.has(i) ? [] : line));
    const all = points.flat();
    if (!all.length) return help("No recorded history available for this selection.");
    const hour = 3600000,
      times = [...new Set(all.map((p) => p.t))].sort((a, b) => a - b);
    const first = times[0],
      last = times.at(-1);
    const values = all.map((p) => p.y);
    const min = Math.min(...values),
      max = Math.max(...values);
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
      new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const ticks =
      first === last ? [first] : [0, 1, 2, 3].map((n) => first + ((last - first) * n) / 3);
    for (const [i, t] of ticks.entries()) {
      const text =
        last - first < 48 * hour
          ? new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
          : date(t);
      grid += label(x(t), 186, text, !i ? "start" : i === 3 ? "end" : "middle");
    }
    const paths = join(points, (line, i) => {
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
          '" stroke-width="2" stroke="' +
          colors[i] +
          '" ' +
          (series[i].outside ? 'stroke-dasharray="5 4"' : "") +
          "/>"
        );
      });
    });
    const coverage =
      times.length < hours - 1
        ? times.length + " of " + hours + " hours"
        : hours >= 168
          ? "Past " + hours / 24 + " days"
          : "Past " + hours + " hours";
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
          (points.length > 2 ? series[i].names.join(" / ") + " " : "") +
            this.measurement(point.y, particles) +
            unit,
        ) +
        "</span>";
    }
    svg.querySelector(".cursor").innerHTML = dots;
    header.innerHTML =
      "<span>" +
      esc(
        new Date(time).toLocaleString(undefined, {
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
