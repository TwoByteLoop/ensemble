/** Read the live HA state without mutating the shared snapshot. */
// Home Assistant MediaPlayerEntityFeature values supplied by supported_features.
const VOLUME_SET = 4;
const VOLUME_MUTE = 8;
const VOLUME_STEP = 1024;

class State {
  /** Prefer derived room occupancy over individual entity states. */
  state(id) {
    const entity = this.h.states[id];
    return (
      this.d?.occupancy?.[id] ?? (entity?.attributes?.restored ? "unavailable" : entity?.state)
    );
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
    if (offline(String(s ?? ""))) return s === "unavailable" ? "N/A" : "—";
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
      s = a.restored ? "unknown" : this.state(this.d.weather);
    const value = !offline(s) && Number.isFinite(a.temperature) ? a.temperature : null;
    return {
      icon: s === "sunny" ? "sun" : s === "clear-night" ? "moon" : s === "rainy" ? "rain" : "cloud",
      temp: value !== null ? Math.round(value) + "°" : "—",
      value,
      unit: a.temperature_unit || this.h.config?.unit_system?.temperature || "",
      s,
    };
  }

  /** Choose the configured area icon with a neutral fallback. */
  areaIcon(a) {
    const area = this.d.directory?.[a];
    if (isNativeIcon(area?.icon)) return area.icon;
    const configured = this.d.icons?.[a];
    const symbol =
      configured || (!area && Object.values(this.d.devices).find((x) => x.area === a)?.icon);
    return isNativeIcon(symbol) || Object.hasOwn(glyphs, symbol) ? symbol : "house";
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
    if (!image) return '<span class="service-name">' + esc(title) + "</span>";
    const body =
      '<image width="120" height="50" href="data:image/' +
      (image.startsWith("iVBOR") ? "png" : "svg+xml") +
      ";base64," +
      esc(image) +
      '"/>';
    return '<svg class="wordmark" aria-hidden="true" viewBox="0 0 120 50">' + body + "</svg>";
  }

  // An off remote may still support waking equipment. A restored state is stale.
  avAvailable(id) {
    return !!id && !offline(this.state(id)) && !this.attr(id).restored;
  }

  canRemote(k, player) {
    const a = this.d?.pages[k]?.av;
    if (!a || !this.d.controls || !a.commands.includes(player)) return false;
    const m = this.media(k);
    if (m.pending || m.dest !== player) return false;
    if (player === "live") return this.avAvailable(a.tv);
    return (
      this.avAvailable(a[player]) &&
      awake(this.state(a[player])) &&
      this.avAvailable(a[player + "Remote"])
    );
  }

  /** The same remote may have one service temporarily unavailable. */
  canKey(k, player, command) {
    if (!this.canRemote(k, player)) return false;
    if (player === "live") return ["channel_up", "channel_down", "channel"].includes(command);
    if (!["apple", "google"].includes(player)) return false;
    const services = this.h.services;
    if (command === "play") {
      const a = this.d.pages[k].av;
      const flags = this.attr(a[player]).supported_features;
      // An absent feature mask is not evidence of missing support.
      return (
        (!services || !!services.media_player?.media_play_pause) &&
        (!Number.isInteger(flags) || Boolean(flags & (1 | 16384)))
      );
    }
    if (command === "keyboard" && player === "apple")
      return !services || !!services.apple_tv?.set_keyboard_text;
    return (
      ["keyboard", "back", "home", "ok", "up", "down", "left", "right"].includes(command) &&
      (!services || !!services.remote?.send_command)
    );
  }

  canPower(k, player) {
    const a = this.d?.pages[k]?.av;
    return !!(
      this.d?.controls &&
      a?.equipment?.includes(player) &&
      !this.media(k).pending &&
      this.avAvailable(a[player]) &&
      (player === "tv" || this.avAvailable(a[player + "Remote"]))
    );
  }

  shutdownConfirmed(k) {
    const a = this.d?.pages[k]?.av;
    if (!a || this.d.pending[k]) return false;
    const asleep = (id) => this.avAvailable(id) && ["off", "standby"].includes(this.state(id));
    return (
      (a.adapter !== "lg" || asleep(a.tv)) &&
      a.preferred.every((player) => asleep(a[player])) &&
      !["playing", "paused", "buffering"].includes(this.state(a.cast))
    );
  }

  // Prefer the confirmed HDMI input. A pending operation never proves playback.
  media(k) {
    const a = this.d.pages[k]?.av;
    if (!a) return {};
    const lg = a.adapter === "lg",
      tv = this.state(a.tv);
    let dest;
    const mapped =
      lg && awake(tv)
        ? Object.keys(a.ports).find((x) => a.ports[x] === this.attr(a.tv).source)
        : null;
    const unmapped = lg && awake(tv) && !mapped;
    if (lg && awake(tv)) dest = mapped || "tv";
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
      name = unmapped ? "Unknown input" : this.source(k, dest) || "TV",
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
    const friendly = (v) => {
      if (typeof v !== "string") return "";
      const text = v.trim();
      if (
        /^(?:unknown|unavailable|null)$/i.test(text) ||
        /^(?:[a-z_][a-z0-9_-]*(?:[.][a-z0-9_-]+){2,}|(?:com|org|net|io|tv|app|android|media_player|remote)[.][a-z0-9_-]+)(?:\/[^ ]*)?$/i.test(
          text,
        )
      )
        return "";
      return text;
    };
    const readable = friendly(app) || this.d.catalog[active]?.[0] || "";
    const title =
      dest === "live" || (player && awake(state)) ? friendly(x.media_title) || readable : "";
    const season = String(x.media_season ?? "");
    const episode = String(x.media_episode ?? "");
    const episodeLabel = /^\d+$/.test(episode)
      ? (/^\d+$/.test(season) ? "S" + season + " " : "") + "E" + episode
      : friendly(episode);
    // The same name may arrive as title, show, app and source. Preserve
    // available episode context once without fabricating missing fields.
    const seen = new Set([title.toLowerCase()]);
    const context = [friendly(x.media_series_title), episodeLabel, readable, name]
      .filter((part) => {
        const key = part?.toLowerCase();
        if (!part || seen.has(key) || (part === episodeLabel && title.toLowerCase().includes(key)))
          return false;
        seen.add(key);
        return true;
      })
      .join(" · ");
    return {
      context,
      dest,
      origin: unmapped ? "@unmapped" : dest || "@idle",
      status,
      name,
      app: readable,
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
    if (!endpoint || !this.d.controls || this.media(k).pending) return "";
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
    if (
      !endpoint.ir &&
      awake(this.state(id)) &&
      !x.restored &&
      !(flags & (VOLUME_SET | VOLUME_MUTE | VOLUME_STEP))
    )
      return "";
    if (awake(this.state(id)) && !x.restored && (set || step || mute)) {
      const cmd = "audio:" + k + ":";
      const muted = !endpoint.ir && x.is_volume_muted === true;
      const pct = set ? Math.round(x.volume_level * 100) : 0;
      return (
        '<div class="volume' +
        (muted ? " is-muted" : "") +
        '">' +
        (mute
          ? B(
              cmd + "mute",
              I(muted || endpoint.ir ? "mute" : "volume", 22),
              muted ? "muted" : "",
              muted ? "Unmute" : endpoint.ir ? "Toggle mute" : "Mute",
            )
          : "") +
        (set
          ? range("volume:" + k, pct, "Soundbar volume") +
            '<output aria-hidden="true">' +
            (muted ? "Muted" : pct + "%") +
            "</output>"
          : step
            ? '<div class="relative">' +
              B(cmd + "down", "−", "step", "Volume down", !step) +
              "<span>Soundbar</span>" +
              B(cmd + "up", "+", "step", "Volume up", !step) +
              "</div>"
            : "") +
        "</div>"
      );
    }
    return help("Audio controls are temporarily unavailable. Check the audio player in Devices.");
  }

  /** Combine playback context while avoiding duplicate app and title text. */
  caption(k, m) {
    if (!m.dest || !m.title || m.pending) return "";
    const art = I(m.playing ? "wave" : m.paused ? "pause" : "tv", 25);
    const subtitle = [m.paused && "Paused", m.context].filter(Boolean).join(" · ");
    return B(
      "remote:" + k,
      '<span class="word">' + art + "</span>" + txt(m.title, subtitle) + I("next", 15),
      "playing",
      "Now playing · " + m.title + " · Open remote",
    );
  }
}
