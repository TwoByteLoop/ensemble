/** Compact current conditions and simultaneous hourly and daily forecasts. */
class Weather {
  /** An installation name and a provider's friendly name needn't identify a place. */
  weatherLocationView() {
    const d = this.d;
    const location = d.weatherLocation?.trim() || d.weatherArea?.trim() || "Home forecast";
    const pin = I("wxPin", 16) + "<span>" + esc(location) + "</span>";
    return d.admin && d.discovery
      ? B(
          "weatherHint",
          pin,
          "wx-location",
          location + " · Hold or press Shift + F10 to edit weather settings",
          false,
          "studio:weather",
        )
      : '<div class="wx-location">' + pin + "</div>";
  }

  /** Keep the current conditions usable while optional forecasts load. */
  forecastView() {
    const w = this.weather(),
      a = this.attr(this.d.weather);
    const zone = this.h.config?.time_zone || "UTC";
    const now = Date.now(),
      localDay = this.dateKey(now);
    const valid = (row) => Number.isFinite(Date.parse(row?.datetime));
    const dateOrdered = (a, b) => Date.parse(a.datetime) - Date.parse(b.datetime);
    const days = (this.forecast?.daily || []).filter(valid).sort(dateOrdered).slice(0, 7);
    const hours = (this.forecast?.hourly || [])
      .filter((row) => Date.parse(row?.datetime) > now)
      .sort(dateOrdered);
    const first = days.find((row) => this.dateKey(Date.parse(row.datetime)) === localDay);
    const fmt = (x, s = "°") => (Number.isFinite(x) ? Math.round(x) + s : "—");
    const chance = (x) =>
      Number.isFinite(x) && x >= 0 && x <= 100
        ? '<small aria-label="' +
          fmt(x, "%") +
          ' chance of precipitation">' +
          fmt(x, "%") +
          "</small>"
        : "<small></small>";
    const condition = (s) =>
      ({
        __proto__: null,
        "clear-night": "Clear night",
        "lightning-rainy": "Thunderstorms",
        partlycloudy: "Partly cloudy",
        "snowy-rainy": "Sleet",
        "windy-variant": "Windy",
      })[s] ||
      cap(s) ||
      "Unknown";
    const icon = (s, n) => {
      const g = {
        __proto__: null,
        sunny: "sun",
        "clear-night": "moon",
        partlycloudy: "weather",
        cloudy: "cloud",
        fog: "fog",
        snowy: "snow",
        "snowy-rainy": "snow",
        hail: "snow",
        windy: "wind",
        "windy-variant": "wind",
        lightning: "lightning",
        "lightning-rainy": "lightning",
        rainy: "rain",
        pouring: "rain",
      }[s];
      return (
        '<span class="wx-symbol wx-' +
        (g || "unknown") +
        '" role="img" aria-label="' +
        esc(condition(s)) +
        '">' +
        (g ? I(g, n) : "—") +
        "</span>"
      );
    };
    const name = this.displayName(a.friendly_name, "");
    const source = name && name !== this.h.config?.location_name ? name : "Home forecast";
    const observation = Date.parse(a.observation_time || a.observed_at);
    const updated = Date.parse(this.h.states[this.d.weather]?.last_updated);
    const stamp = (time) =>
      new Date(time).toLocaleString(undefined, {
        timeZone: zone,
        dateStyle: this.dateKey(time) === localDay ? undefined : "medium",
        timeStyle: "short",
      });
    const time =
      Number.isFinite(observation) && observation <= now && !offline(w.s)
        ? "Observed " + stamp(observation)
        : Number.isFinite(updated) && updated <= now
          ? "Home Assistant updated " + stamp(updated)
          : "";
    const fact = (g, value, label) =>
      '<div class="line"><span class="label"><strong>' +
      esc(value) +
      I(g, 16) +
      "</strong><small>" +
      label +
      "</small></span></div>";
    const observations = offline(w.s)
      ? ""
      : (Number.isFinite(a.humidity) ? fact("drop", fmt(a.humidity, "%"), "Humidity") : "") +
        (Number.isFinite(a.wind_speed) && a.wind_speed_unit
          ? fact("wind", fmt(a.wind_speed, " " + a.wind_speed_unit), "Wind")
          : "") +
        (Number.isFinite(a.uv_index) ? fact("sun", String(a.uv_index), "UV index") : "");
    const details =
      (observations ? '<div class="wx-facts">' + observations + "</div>" : "") +
      '<div class="wx-source"><span>' +
      esc(source) +
      "</span>" +
      (time ? "<span>" + I("wxClock", 14) + esc(time) + "</span>" : "") +
      "</div>";
    const limit = (x, label, g) =>
      Number.isFinite(x)
        ? '<span aria-label="' + label + " " + fmt(x) + '">' + fmt(x) + I(g, 15) + "</span>"
        : "";
    const range =
      limit(first?.temperature, "High", "wxRise") + limit(first?.templow, "Low", "wxFall");
    const current =
      '<div class="wx-now"><span class="wx-temp">' +
      esc(w.temp) +
      "</span>" +
      (offline(w.s) ? "" : icon(w.s, 32)) +
      '<span class="wx-quality"><strong>' +
      esc(offline(w.s) ? "Unavailable" : condition(w.s)) +
      "</strong>" +
      (!offline(w.s) && Number.isFinite(a.apparent_temperature)
        ? "<small>Feels like " + fmt(a.apparent_temperature) + "</small>"
        : "") +
      "</span>" +
      (range ? '<span class="wx-range">' + range + "</span>" : "") +
      I("down", 17) +
      "</div>";
    let result =
      '<details data-run="conditions"><summary>' + current + "</summary>" + details + "</details>";
    if (this.forecast === null) return result + help("Loading forecast…");
    if (hours.length) {
      // Use the household clock, including half-hour and quarter-hour zones.
      const clock = new Intl.DateTimeFormat([], { timeZone: zone, hour: "numeric" });
      const precise = new Intl.DateTimeFormat([], {
        timeZone: zone,
        hour: "numeric",
        minute: "2-digit",
      });
      const minutes = new Intl.DateTimeFormat("en", { timeZone: zone, minute: "numeric" });
      result +=
        section(
          "Hourly",
          '<div class="hour-nav">' +
            B("forecastPage:-1", I("back", 17), "", "Earlier hours") +
            B("forecastPage:1", I("next", 17), "", "Later hours") +
            "</div>",
        ) +
        '<div class="hourly" role="region" aria-label="Hourly weather" tabindex="0">' +
        join(hours, (row) => {
          const when = new Date(row.datetime);
          const label = (Number(minutes.format(when)) ? precise : clock).format(when);
          return (
            '<div class="wx-hour"><span>' +
            esc(label) +
            "</span>" +
            icon(row.condition, 21) +
            "<strong>" +
            fmt(row.temperature) +
            "</strong>" +
            chance(row.precipitation_probability) +
            "</div>"
          );
        }) +
        "</div>";
    }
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
        join(days, (row) => {
          const today = this.dateKey(Date.parse(row.datetime)) === localDay;
          const name = today
            ? "Today"
            : new Date(row.datetime).toLocaleDateString([], { weekday: "short", timeZone: zone });
          const bar =
            Number.isFinite(row.temperature) &&
            Number.isFinite(row.templow) &&
            row.temperature >= row.templow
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
            icon(row.condition, 21) +
            chance(row.precipitation_probability) +
            "<span>" +
            fmt(row.templow) +
            '</span><div class="scale">' +
            bar +
            (today && bar && Number.isFinite(w.value)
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
