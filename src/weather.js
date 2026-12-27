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
    const fmt = (x, s = "°") => (Number.isFinite(x) ? Math.round(x) + s : "—");
    const zone = this.h.config?.time_zone || "UTC";
    const now = Date.now(),
      localDay = this.dateKey(now);
    const valid = (row) => Number.isFinite(Date.parse(row.datetime));
    const dateOrdered = (a, b) => Date.parse(a.datetime) - Date.parse(b.datetime);
    const days = (this.forecast?.daily || []).filter(valid).sort(dateOrdered).slice(0, 7);
    const hours = (this.forecast?.hourly || [])
      .filter((row) => Date.parse(row.datetime) > now)
      .sort(dateOrdered);
    const first = days.find((row) => this.dateKey(Date.parse(row.datetime)) === localDay);
    const source = this.displayName(a.friendly_name, "");
    const location = this.displayName(this.h.config?.location_name, source);
    const observation = Date.parse(a.observation_time || a.observed_at);
    const updated = Date.parse(this.h.states[this.d.weather]?.last_updated);
    const stamp = (time) =>
      new Date(time).toLocaleString(undefined, {
        timeZone: zone,
        dateStyle: "medium",
        timeStyle: "short",
      });
    const time =
      Number.isFinite(observation) && observation <= now && !offline(w.s)
        ? "Observed " + stamp(observation)
        : Number.isFinite(updated) && updated <= now
          ? "Home Assistant updated " + stamp(updated)
          : "";
    const observations = offline(w.s)
      ? ""
      : (Number.isFinite(a.humidity) ? line("drop", fmt(a.humidity, "%"), "Humidity") : "") +
        (Number.isFinite(a.wind_speed) && a.wind_speed_unit
          ? line("wind", fmt(a.wind_speed, " " + a.wind_speed_unit), "Wind")
          : "") +
        (Number.isFinite(a.uv_index) ? line("sun", String(a.uv_index), "UV index") : "");
    const details =
      list(observations) + (source ? help("Source · " + source) : "") + (time ? help(time) : "");
    const current =
      '<div class="wx-now"><div><div class="wx-temp">' +
      esc(w.temp) +
      '</div><div class="wx-range">' +
      [
        Number.isFinite(first?.temperature) ? "High " + fmt(first.temperature) : "",
        Number.isFinite(first?.templow) ? "Low " + fmt(first.templow) : "",
      ]
        .filter(Boolean)
        .join(" &nbsp; ") +
      "</div></div><div>" +
      icon(w.s, 40) +
      "<strong>" +
      esc(offline(w.s) ? "Unavailable" : cap(w.s)) +
      "</strong><small>" +
      (!offline(w.s) && Number.isFinite(a.apparent_temperature)
        ? "Feels like " + fmt(a.apparent_temperature)
        : "") +
      "</small></div></div>";
    let result =
      (location ? help(location) : "") +
      (details
        ? '<details data-run="conditions"><summary>' +
          current +
          I("down", 17) +
          "</summary>" +
          details +
          "</details>"
        : current);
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
          const label = when.toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
            timeZone: zone,
          });
          return (
            '<div class="wx-hour"><span>' +
            esc(label) +
            "</span>" +
            icon(row.condition, 22) +
            "<strong>" +
            fmt(row.temperature) +
            "</strong><small>" +
            (row.precipitation_probability == null ? "" : fmt(row.precipitation_probability, "%")) +
            "</small></div>"
          );
        }) +
        "</div>";
    if (days.length) {
      const data = days
        .flatMap((x) => [x.temperature, x.templow])
        .concat(w.value)
        .filter(Number.isFinite);
      const min = Math.min(...data) - 1,
        max = Math.max(...data) + 1;
      const pos = (x) => (100 * (x - min)) / (max - min);
      result +=
        section(days.length + "-day forecast") +
        '<div class="list">' +
        join(days, (row, i) => {
          const today = this.dateKey(Date.parse(row.datetime)) === localDay;
          const name = today
            ? "Today"
            : new Date(row.datetime).toLocaleDateString([], { weekday: "short", timeZone: zone });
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
            (row.precipitation_probability == null ? "" : fmt(row.precipitation_probability, "%")) +
            "</small><span>" +
            fmt(row.templow) +
            '</span><div class="scale">' +
            bar +
            (today && Number.isFinite(w.value)
              ? '<em style="left:' + pos(w.value) + '%"></em>'
              : "") +
            "</div><b>" +
            fmt(row.temperature) +
            "</b></div>"
          );
        }) +
        "</div>";
    }
    if (!days.length && !hours.length) result += help("Forecast unavailable.");
    return result;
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
