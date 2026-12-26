/** Read the live HA state without mutating the shared snapshot. */
// Home Assistant MediaPlayerEntityFeature values supplied by supported_features.
const VOLUME_SET = 4;
const VOLUME_MUTE = 8;
const VOLUME_STEP = 1024;

class State {
  /** Prefer derived room occupancy over individual entity states. */
  state(id) {
    return this.d?.occupancy?.[id] ?? this.h.states[id]?.state;
  }

  /** Return a neutral attribute map for missing entities. */
  attr(id) {
    return this.h.states[id]?.attributes || {};
  }

  /** Preserve raw values for math. Round at presentation time only. */
  measurement(value, particles = false) {
    if (value == null || value === "" || !Number.isFinite(+value)) return "—";
    const text = Number(value).toFixed(particles ? 1 : 0);
    return Number(text) === 0 ? text.replace("-", "") : text;
  }

  /** Format a reading with its reported unit and unavailable-state fallback. */
  value(id) {
    const a = this.attr(id),
      s = id?.startsWith("climate.") ? a.current_temperature : this.state(id);
    if (id?.startsWith("@occupancy/"))
      return s === "on" ? "Occupied" : s === "off" ? "Clear" : "Unknown";
    if (offline(String(s ?? ""))) return "—";
    const pm =
      a.device_class === "pm25" ||
      (this.d.pages.apps?.air &&
        Object.values(this.d.pages.apps.air).some((m) => m["PM2.5"] === id));
    return (Number.isFinite(+s) ? this.measurement(s, pm) : s) + (a.unit_of_measurement || "");
  }

  /** Honor binary-only overrides even when the device advertises brightness. */
  level(id) {
    if (this.d?.devices?.[id]?.on_off_only) return this.state(id) === "on" ? 100 : 0;
    return this.state(id) === "on"
      ? Math.max(1, Math.round(((this.attr(id).brightness ?? 255) * 100) / 255))
      : 0;
  }

  /** Resolve area names from the authorized catalog or visible controls. */
  label(a) {
    return (
      this.d.names[a] || Object.values(this.d.devices).find((x) => x.area === a)?.room || cap(a)
    );
  }

  /** Select the current page or area controls. */
  ids(a) {
    return Object.keys(this.d.devices).filter((k) => this.d.devices[k].area === a);
  }

  /** Read current conditions without a separate forecast request. */
  weather() {
    const a = this.attr(this.d.weather),
      s = this.state(this.d.weather);
    return {
      icon: s === "sunny" ? "sun" : s === "clear-night" ? "moon" : s === "rainy" ? "rain" : "cloud",
      temp: a.temperature != null ? Math.round(a.temperature) + "°" : "—",
      s,
    };
  }

  /** Choose the configured area icon with a neutral fallback. */
  areaIcon(a) {
    if (this.d.directory?.[a]) {
      const custom = this.d.icons[a],
        assigned = this.d.directory[a].icon;
      if (Object.hasOwn(glyphs, custom)) return custom;
      if (/^mdi:[a-z0-9-]+$/.test(assigned)) {
        const known = assigned.slice(4);
        return Object.hasOwn(glyphs, known) ? known : assigned;
      }
      return "house";
    }
    const icon = this.d.icons[a] || Object.values(this.d.devices).find((x) => x.area === a)?.icon;
    return Object.hasOwn(glyphs, icon) ? icon : "house";
  }

  /** Resolve a device icon independently of its display name. */
  deviceGlyph(id) {
    if (!["apple", "google"].includes(id)) return id;
    const vector = this.d.playerPaths?.[id];
    return vector ? { vector } : "tv";
  }

  /** Use the configured label for an input or destination. */
  source(k, id) {
    return this.d.pages[k]?.av?.inputs?.[id]?.name || sources[id];
  }

  // Only inert images are allowed. No profile-supplied markup enters the shadow tree.
  serviceColor(id) {
    if (this.d.artwork?.[id] || !this.d.discovery) return this.d.tileColors[id] || "";
    const tones = {
      youtube: ["#873d39", "#592426"],
      paramount: ["#355482", "#172d5a"],
      netflix: ["#87314a", "#44152d"],
      appletv: ["#4f6076", "#253142"],
      disney: ["#176773", "#21366d"],
      peacock: ["#764372", "#40325a"],
      tablo: ["#477579", "#214143"],
      prime: ["#245e83", "#193455"],
      pluto: ["#896142", "#452b20"],
      max: ["#56568b", "#312a58"],
      tubi: ["#814266", "#4b2658"],
    };
    const colors = tones[id];
    return colors ? "linear-gradient(135deg," + colors.join(",") + ")" : "";
  }

  mark(id) {
    const image = this.d.artwork?.[id],
      title = this.d.catalog[id]?.[0];
    if (!title) return "";
    if (this.d.discovery && !image) return '<span class="service-name">' + esc(title) + "</span>";
    const body = image
      ? '<image width="120" height="50" href="data:image/' +
        (image.startsWith("iVBOR") ? "png" : "svg+xml") +
        ";base64," +
        esc(image) +
        '"/>'
      : '<text x="60" y="33" text-anchor="middle" font-family="sans-serif" font-size="21" fill="currentColor" textLength="104" lengthAdjust="spacingAndGlyphs">' +
        esc(title) +
        "</text>";
    return '<svg class="wordmark" aria-hidden="true" viewBox="0 0 120 50">' + body + "</svg>";
  }

  // Prefer the confirmed HDMI input. A pending operation never proves playback.
  media(k) {
    const a = this.d.pages[k]?.av;
    if (!a) return {};
    const lg = a.adapter === "lg",
      tv = this.state(a.tv);
    let dest;
    if (lg && awake(tv))
      dest = Object.keys(a.ports).find((x) => a.ports[x] === this.attr(a.tv).source) || "tv";
    if (!lg) {
      const order = [...a.preferred].sort(
        (x, y) => Number(y === this.d.selected[k]) - Number(x === this.d.selected[k]),
      );
      dest =
        order.find(
          (x) =>
            this.state(a[x]) === "playing" || (x === "google" && this.state(a.cast) === "playing"),
        ) || order.find((x) => awake(this.state(a[x])));
    }
    const eid =
      dest === "google" && this.state(a.cast) === "playing"
        ? a.cast
        : dest === "google" || dest === "apple"
          ? a[dest]
          : a.tv;
    const x = this.attr(eid),
      name = this.source(k, dest) || this.attr(a.tv).source || "TV",
      pending = this.d.pending[k] || this.starting?.[k]?.label;
    const unavailable = lg
      ? offline(tv)
      : offline(this.state(a.apple)) && offline(this.state(a.google));
    const status = pending
      ? pending === "off"
        ? "Stopping…"
        : this.starting?.[k]?.details && a.stage
          ? a.stage
          : "Starting " + (this.d.catalog[pending]?.[0] || this.source(k, pending) || pending) + "…"
      : dest
        ? name
        : unavailable
          ? "Unavailable"
          : "Off";
    const state = this.state(eid),
      player = ["apple", "google"].includes(dest);
    const app =
      player && awake(state)
        ? x.app_name || (dest === "apple" ? x.source : "")
        : dest === "live"
          ? x.media_channel
          : "";
    const active =
      player && awake(state)
        ? Object.keys(this.d.catalog).find((key) => {
            const [title, apple, google] = this.d.catalog[key];
            if (dest === "google" && x.app_id) return !!google && google === x.app_id;
            return (
              app &&
              [title, dest === "apple" ? apple : ""].includes(app) &&
              !["Home", "TV Home"].includes(app)
            );
          })
        : null;
    const title = dest === "live" || (player && awake(state)) ? x.media_title || app : "";
    return {
      dest,
      status,
      name,
      app,
      title,
      active,
      playing: state === "playing",
      paused: state === "paused",
      pending,
      unavailable,
    };
  }

  /** Offer only operations supported by the selected audio endpoint. */
  volume(k) {
    const endpoint = this.d.pages[k]?.av?.audio;
    if (endpoint && this.d.controls && !this.media(k).pending) {
      const id = endpoint.entity,
        x = this.attr(id);
      const flags = x.supported_features || 0;
      const set =
        !endpoint.ir &&
        flags & VOLUME_SET &&
        Number.isFinite(x.volume_level) &&
        x.volume_level >= 0 &&
        x.volume_level <= 1;
      const mute = endpoint.ir
        ? endpoint.mute
        : flags & VOLUME_MUTE && typeof x.is_volume_muted === "boolean";
      const step = endpoint.ir || flags & VOLUME_STEP;
      if (awake(this.state(id)) && !x.restored && (set || step || mute)) {
        const cmd = "audio:" + k + ":";
        const muted = !endpoint.ir && x.is_volume_muted === true;
        return (
          '<div class="volume">' +
          B(cmd + "mute", I("mute", 17), muted ? "muted" : "", muted ? "Unmute" : "Mute", !mute) +
          (set
            ? range("volume:" + k, Math.round(x.volume_level * 100), "Soundbar volume") +
              I("volume", 18)
            : '<div class="relative">' +
              B(cmd + "down", "−", "step", "Volume down", !step) +
              "<span>Soundbar</span>" +
              B(cmd + "up", "+", "step", "Volume up", !step) +
              "</div>") +
          "</div>"
        );
      }
    }
    // Reserve the original soundbar controls. Never display a guessed level.
    return (
      '<div class="volume locked" title="Soundbar control unavailable">' +
      B("", I("mute", 17), "", "Mute unavailable", true) +
      '<input type="range" aria-label="Soundbar volume unavailable" disabled>' +
      B("", I("volume", 18), "", "Volume unavailable", true) +
      "</div>"
    );
  }

  /** Combine playback context while avoiding duplicate app and title text. */
  caption(k, m) {
    if (!m.dest || !m.title || m.pending) return "";
    const art = this.mark(m.active) || I(m.playing ? "wave" : m.paused ? "pause" : "tv", 21);
    const subtitle = [
      m.paused && "Paused",
      (!this.d.discovery || !m.active) && m.title !== m.app && m.app,
      m.name,
    ]
      .filter(Boolean)
      .join(" · ");
    return B(
      "remote:" + k,
      '<span class="word" style="background:' +
        esc(this.serviceColor(m.active)) +
        '">' +
        art +
        "</span>" +
        txt(m.title, subtitle),
      "playing",
      "Now playing · " + m.title + " · Open remote",
    );
  }
}
