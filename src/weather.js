/** Daily and hourly forecast layouts. */
class Weather {
  /** Keep the current conditions usable while optional forecasts load. */
  forecastView() {
    const w = this.weather(),
      a = this.attr(this.d.weather);
    const icon = (c, n) => {
      const g =
        {
          sunny: "sun",
          "clear-night": "moon",
          partlycloudy: "weather",
          rainy: "rain",
          pouring: "rain",
        }[c] || "cloud";
      return (
        '<span class="wx-symbol wx-' +
        g +
        '" role="img" aria-label="' +
        esc(cap(c) || "Unknown") +
        '">' +
        I(g, n) +
        "</span>"
      );
    };
    const fmt = (x, s = "°") =>
      x == null || !Number.isFinite(Number(x)) ? "—" : Math.round(x) + s;
    const days = this.forecast?.daily || [],
      hours = this.forecast?.hourly || [],
      first = days[0];
    let result =
      '<div class="wx-now"><div><div class="wx-temp">' +
      esc(w.temp) +
      '</div><div class="wx-range">' +
      (first ? "High " + fmt(first.temperature) + " &nbsp; Low " + fmt(first.templow) : "") +
      "</div></div><div>" +
      icon(w.s, 40) +
      "<strong>" +
      esc(offline(w.s) ? "Unavailable" : cap(w.s)) +
      "</strong><small>" +
      (a.apparent_temperature != null ? "Feels like " + fmt(a.apparent_temperature) : "") +
      "</small></div></div>";
    if (this.forecast === null) return result + help("Loading forecast…");
    if (hours.length)
      result +=
        section(
          "Hourly forecast",
          '<div class="hour-nav">' +
            B("forecastPage:-1", I("back", 16), "", "Earlier hours") +
            B("forecastPage:1", I("next", 16), "", "Later hours") +
            "</div>",
        ) +
        '<div class="hourly" role="region" aria-label="Hourly weather" tabindex="0">' +
        join(hours, (row, i) => {
          const when = new Date(row.datetime);
          const label =
            i === 0 && Math.abs(+when - Date.now()) < 3600000
              ? "Now"
              : when.toLocaleTimeString([], { hour: "numeric" });
          return (
            '<div class="wx-hour"><span>' +
            esc(label) +
            "</span>" +
            icon(row.condition, 22) +
            "<strong>" +
            fmt(row.temperature) +
            "</strong><small>" +
            fmt(row.precipitation_probability, "%") +
            "</small></div>"
          );
        }) +
        "</div>";
    if (days.length) {
      const data = days
        .flatMap((x) => [x.temperature, x.templow])
        .concat(a.temperature)
        .filter(Number.isFinite);
      const min = Math.min(...data) - 1,
        max = Math.max(...data) + 1;
      const pos = (x) => (100 * (x - min)) / (max - min);
      result +=
        section(days.length + "-day forecast") +
        '<div class="list">' +
        join(days, (row, i) => {
          const today = new Date(row.datetime).toDateString() === new Date().toDateString();
          const name = today
            ? "Today"
            : new Date(row.datetime).toLocaleDateString([], { weekday: "short" });
          const bar =
            Number.isFinite(row.temperature) && Number.isFinite(row.templow)
              ? '<i style="left:' +
                pos(row.templow) +
                "%;right:" +
                (100 - pos(row.temperature)) +
                '%"></i>'
              : "";
          return (
            '<div class="day-row row"><strong>' +
            esc(name) +
            "</strong>" +
            icon(row.condition, 22) +
            "<small>" +
            fmt(row.precipitation_probability, "%") +
            "</small><span>" +
            fmt(row.templow) +
            '</span><div class="scale">' +
            bar +
            (today && Number.isFinite(a.temperature)
              ? '<em style="left:' + pos(a.temperature) + '%"></em>'
              : "") +
            "</div><b>" +
            fmt(row.temperature) +
            "</b></div>"
          );
        }) +
        "</div>";
    }
    if (!days.length && !hours.length) result += help("Forecast unavailable.");
    return (
      result +
      section("Conditions") +
      list(
        line("drop", "Humidity", fmt(a.humidity, "%")) +
          line("wind", "Wind", fmt(a.wind_speed, " " + (a.wind_speed_unit || ""))) +
          (a.uv_index != null ? line("sun", "UV index", String(a.uv_index)) : ""),
      )
    );
  }

  /** Update forecast paging controls after horizontal scrolling. */
  weatherScroll() {
    const el = this.$(".hourly");
    if (!el) return;
    const [prev, next] = this.shadowRoot.querySelectorAll(".hour-nav button");
    prev.disabled = el.scrollLeft < 1;
    next.disabled = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
  }
}
