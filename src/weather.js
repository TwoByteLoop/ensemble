/*
 * The header uses the current weather entity. The sheet requests hourly and daily rows
 * separately in popup_sheets.js. A saved location is only a display label. The selected entity
 * determines which forecast the provider returns.
 */
/** Compact current conditions and simultaneous hourly and daily forecasts. */
class Weather {
  /** An installation name and a provider's friendly name needn't identify a place. */
  weatherLocationView() {
    const selected = this.weatherSelection(this.stack.at(-1));
    const location = selected.alias || selected.name;
    const pin = renderIcon("wxPin", 16) + "<span>" + escapeHtml(location) + "</span>" + renderIcon("next",14);
    return renderButton("weatherHint", pin, "wx-location",
      location + " · Weather Location", false, "weatherHint");
  }

  /**
   * Provide shared formatters for the current conditions, hourly strip and day rows. A missing
   * reading should stay missing. A measured value of zero still belongs on screen.
   */
  forecastFormatters() {
    const formatValue = (value, suffix = "°") =>
      Number.isFinite(value) ? Math.round(value) + suffix : "—";
    // Zero is a meaningful chance of rain. Leave a gap only if the provider supplied no usable
    // percentage.
    const chance = (value) =>
      Number.isFinite(value) && value >= 0 && value <= 100
        ? '<small aria-label="' +
          formatValue(value, "%") +
          ' chance of precipitation">' +
          formatValue(value, "%") +
          "</small>"
        : "<small></small>";
    const condition = (conditionCode) =>
      ({
        __proto__: null,
        "clear-night": "Clear night",
        "lightning-rainy": "Thunderstorms",
        partlycloudy: "Partly cloudy",
        "snowy-rainy": "Sleet",
        "windy-variant": "Windy",
      })[conditionCode] ||
      displayTitle(conditionCode) ||
      "Unknown";
    // Map provider condition codes to the icons we can draw locally. Unknown codes still get a
    // text description.
    const icon = (conditionCode, size) => {
      const iconName = {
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
      }[conditionCode];
      return (
        '<span class="wx-symbol wx-' +
        (iconName || "unknown") +
        '" role="img" aria-label="' +
        escapeHtml(condition(conditionCode)) +
        '">' +
        (iconName ? renderIcon(iconName, size) : "—") +
        "</span>"
      );
    };
    return { formatValue, chance, condition, icon };
  }

  /**
   * Describe current conditions and their source. Only use an actual observation time if it is
   * valid and in the past. The last update is a separate fallback.
   */
  currentConditions(
    { weather, attributes, zone, now, localDay, first },
    { formatValue, condition, icon },
  ) {
    const name = this.displayName(attributes.friendly_name, "");
    const source = name && name !== this.h.config?.location_name ? name : "Home forecast";
    const observation = Date.parse(attributes.observation_time || attributes.observed_at);
    const updated = attributes === this.attr(this.d.weather) ? Date.parse(this.h.states[this.d.weather]?.last_updated) : NaN;
    const stamp = (time) =>
      new Date(time).toLocaleString(undefined, {
        timeZone: zone,
        dateStyle: this.dateKey(time, zone) === localDay ? undefined : "medium",
        timeStyle: "short",
      });
    const time =
      Number.isFinite(observation) && observation <= now && !offline(weather.s)
        ? "Observed " + stamp(observation)
        : Number.isFinite(updated) && updated <= now
          ? "Home Assistant updated " + stamp(updated)
          : "";
    const fact = (iconName, value, label) =>
      '<div class="line"><span class="label"><strong>' +
      escapeHtml(value) +
      renderIcon(iconName, 16) +
      "</strong><small>" +
      label +
      "</small></span></div>";
    const observations = offline(weather.s)
      ? ""
      : (Number.isFinite(attributes.humidity)
          ? fact("drop", formatValue(attributes.humidity, "%"), "Humidity")
          : "") +
        (Number.isFinite(attributes.wind_speed) && attributes.wind_speed_unit
          ? fact(
              "wind",
              formatValue(attributes.wind_speed, " " + attributes.wind_speed_unit),
              "Wind",
            )
          : "") +
        (Number.isFinite(attributes.uv_index)
          ? fact("sun", String(attributes.uv_index), "UV index")
          : "");
    // Keep the source visible even when none of the optional observations are available.
    const details =
      (observations ? '<div class="wx-facts">' + observations + "</div>" : "") +
      '<div class="wx-source"><span>' +
      escapeHtml(source) +
      "</span>" +
      (time ? "<span>" + renderIcon("wxClock", 14) + escapeHtml(time) + "</span>" : "") +
      "</div>";
    const limit = (value, label, iconName) =>
      Number.isFinite(value)
        ? '<span aria-label="' +
          label +
          " " +
          formatValue(value) +
          '">' +
          formatValue(value) +
          renderIcon(iconName, 15) +
          "</span>"
        : "";
    const range =
      limit(first?.temperature, "High", "wxRise") + limit(first?.templow, "Low", "wxFall");
    const current =
      '<div class="wx-now"><span class="wx-temp">' +
      escapeHtml(weather.temp) +
      "</span>" +
      (offline(weather.s) ? "" : icon(weather.s, 32)) +
      '<span class="wx-quality"><strong>' +
      escapeHtml(offline(weather.s) ? "Unavailable" : condition(weather.s)) +
      "</strong>" +
      (!offline(weather.s) && Number.isFinite(attributes.apparent_temperature)
        ? "<small>Feels like " + formatValue(attributes.apparent_temperature) + "</small>"
        : "") +
      "</span>" +
      (range ? '<span class="wx-range">' + range + "</span>" : "") +
      renderIcon("down", 17) +
      "</div>";
    return (
      '<details data-run="conditions"><summary>' + current + "</summary>" + details + "</details>"
    );
  }

  /**
   * Build the horizontal hourly strip from future observations. A home in a different time zone
   * may need minute labels, even on the hour where the viewer lives.
   */
  hourlyForecast(hours, zone, { formatValue, chance, icon }) {
    // Use the household clock, including half-hour and quarter-hour zones.
    const clock = new Intl.DateTimeFormat([], { timeZone: zone, hour: "numeric" });
    const precise = new Intl.DateTimeFormat([], {
      timeZone: zone,
      hour: "numeric",
      minute: "2-digit",
    });
    const minutes = new Intl.DateTimeFormat("en", { timeZone: zone, minute: "numeric" });
    return (
      section(
        "Hourly",
        '<div class="hour-nav">' +
          renderButton("forecastPage:-1", renderIcon("back", 17), "", "Earlier hours") +
          renderButton("forecastPage:1", renderIcon("next", 17), "", "Later hours") +
          "</div>",
      ) +
      '<div class="hourly" role="region" aria-label="Hourly weather" tabindex="0">' +
      joinMarkup(hours, (row) => {
        const when = new Date(row.datetime);
        const label = (Number(minutes.format(when)) ? precise : clock).format(when);
        return (
          '<div class="wx-hour"><span>' +
          escapeHtml(label) +
          "</span>" +
          icon(row.condition, 21) +
          "<strong>" +
          formatValue(row.temperature) +
          "</strong>" +
          chance(row.precipitation_probability) +
          "</div>"
        );
      }) +
      "</div>"
    );
  }

  /**
   * Place daily temperatures on a common scale so bars are comparable. Include the current
   * reading in that scale and show its marker on the home’s current date.
   */
  dailyForecast(days, weather, zone, localDay, { formatValue, chance, icon }) {
    const data = days
      .flatMap((forecastDay) => [forecastDay.temperature, forecastDay.templow])
      .concat(weather.value)
      .filter(Number.isFinite);
    const min = Math.min(...data) - 1,
      max = Math.max(...data) + 1;
    const positionPercent = (value) => (100 * (value - min)) / (max - min);
    return (
      section(days.length + "-day forecast") +
      '<div class="list">' +
      joinMarkup(days, (row) => {
        const today = this.dateKey(Date.parse(row.datetime), zone) === localDay;
        const name = today
          ? "Today"
          : new Date(row.datetime).toLocaleDateString([], { weekday: "short", timeZone: zone });
        const bar =
          Number.isFinite(row.temperature) &&
          Number.isFinite(row.templow) &&
          row.temperature >= row.templow
            ? '<i style="left:' +
              positionPercent(row.templow) +
              "%;right:" +
              (100 - positionPercent(row.temperature)) +
              '%"></i>'
            : "";
        return (
          '<div class="day-row row"><strong>' +
          escapeHtml(name) +
          "</strong>" +
          icon(row.condition, 21) +
          chance(row.precipitation_probability) +
          "<span>" +
          formatValue(row.templow) +
          '</span><div class="scale">' +
          bar +
          (today && bar && Number.isFinite(weather.value)
            ? '<em style="left:' + positionPercent(weather.value) + '%"></em>'
            : "") +
          "</div><b>" +
          formatValue(row.temperature) +
          "</b></div>"
        );
      }) +
      "</div>"
    );
  }
  /** Keep the current conditions usable while optional forecasts load. */
  forecastView() {
    const sheet = this.stack.at(-1);
    const regional = sheet?.regional;
    const weather = regional?.weather || this.weather(),
      attributes = regional?.attributes || this.attr(this.d.weather),
      forecast = regional?.forecast || this.forecast;
    // Calendar days follow the selected place.
    const zone = regional?.zone || this.h.config?.time_zone || "UTC";
    const now = Date.now(),
      localDay = this.dateKey(now, zone);
    const valid = (row) => Number.isFinite(Date.parse(row?.datetime));
    const dateOrdered = (earlier, later) =>
      Date.parse(earlier.datetime) - Date.parse(later.datetime);
    // Discard unreadable dates before sorting. For hourly entries we also skip observations that
    // have already passed.
    const days = (forecast?.daily || []).filter(valid).sort(dateOrdered).slice(0, 7);
    const hours = (forecast?.hourly || [])
      .filter((row) => Date.parse(row?.datetime) > now)
      .sort(dateOrdered);
    // The first row might be tomorrow. Only today’s row may supply the high and low
    // beside the current temperature.
    const first = days.find((row) => this.dateKey(Date.parse(row.datetime), zone) === localDay);
    const formatters = this.forecastFormatters();
    let result = this.currentConditions(
      { weather, attributes, zone, now, localDay, first },
      formatters,
    );
    // A null forecast means the requests are still running. Empty arrays mean they finished
    // without usable rows.
    if (sheet?.placeNotice) result = helpText(sheet.placeNotice) + result;
    if (forecast === null) return result + helpText("Loading forecast…");
    if (hours.length) result += this.hourlyForecast(hours, zone, formatters);
    if (days.length) result += this.dailyForecast(days, weather, zone, localDay, formatters);
    if (!days.length && !hours.length) result += helpText("Forecast unavailable.");
    if (regional) result += weatherAttribution;
    return result;
  }

  /** Update forecast paging controls after horizontal scrolling. */
  weatherScroll() {
    const element = this.$(".hourly");
    if (!element) return;
    const [prev, next] = this.shadowRoot.querySelectorAll(".hour-nav button");
    prev.disabled = element.scrollLeft < 1;
    next.disabled = element.scrollLeft + element.clientWidth >= element.scrollWidth - 1;
  }
}
