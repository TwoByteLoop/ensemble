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
    // The square Tablo tile has a horizontal wordmark at its center.
    // Leave the full square visible in the playback row.
    const bounds =
      id === "tablo" && logoType(image)
        ? 'x="12" y="-23" width="96" height="96"'
        : 'width="120" height="50"';
    const body =
      "<image " +
      bounds +
      ' href="data:image/' +
      (logoType(image) || "svg+xml") +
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

  // Resolve identity once for the scene, Remote, details and app chooser.
  // App name and Apple source can arrive in separate HA state updates.
  mediaSample(a, dest, previous) {
    const cast =
      dest === "google" &&
      (this.state(a.cast) === "playing" ||
        (this.state(a.cast) === "paused" && this.state(a.google) !== "playing"));
    const player = dest === "apple" || dest === "google";
    const eid = cast ? a.cast : player ? a[dest] : dest === "live" ? a.tv : null;
    const state = eid && this.state(eid);
    const x = awake(state) ? this.attr(eid) : {};
    const friendly = (value) => {
      if (typeof value !== "string") return "";
      const text = value.trim();
      if (
        /^(?:unknown|unavailable|null|undefined|[a-z]+:\/\/.*)$/i.test(text) ||
        /^(?:[a-z_][a-z0-9_-]*(?:[.][a-z0-9_-]+){2,}|(?:com|org|net|io|tv|app|android|media_player|remote)[.][a-z0-9_-]+)(?:\/[^ ]*)?$/i.test(
          text,
        )
      )
        return "";
      return text;
    };
    const appName = friendly(x.app_name);
    const source = dest === "apple" ? friendly(x.source) : "";
    const pkg = dest === "google" && !cast ? x.app_id || "" : "";
    const sameName = previous && previous.eid === eid && appName === previous.appName;
    const preferSource = sameName && (source !== previous.source || previous.preferSource);
    // Google may publish the new package while still naming the old app.
    const staleName = pkg && sameName && (pkg !== previous.pkg || previous.staleName);
    const label = staleName
      ? ""
      : player
        ? preferSource
          ? source || appName
          : appName || source
        : friendly(x.media_channel);
    const home = /^(?:(?:Apple |Google |Android )?TV )?Home(?: Screen)?$/i.test(label);
    const catalog = Object.entries(this.d.catalog);
    const byPackage = pkg && catalog.find(([, row]) => row[2] === pkg);
    const match =
      player &&
      !home &&
      (byPackage ||
        catalog.find(
          ([, row]) =>
            label &&
            [row[0], dest === "apple" && row[1]].some(
              (name) => name && name.toLowerCase() === label.toLowerCase(),
            ),
        ));
    const appId = match?.[0] || null;
    const app = home ? "" : match?.[1]?.[0] || label;
    const season = String(x.media_season ?? "");
    const episode = String(x.media_episode ?? "");
    return {
      eid,
      state,
      appId,
      app,
      appName,
      source,
      preferSource,
      pkg,
      staleName,
      home,
      identity: appId || pkg || app,
      title: friendly(x.media_title),
      series: friendly(x.media_series_title),
      episode: /^\d+$/.test(episode)
        ? (/^\d+$/.test(season) ? "S" + season + " " : "") + "E" + episode
        : friendly(episode),
    };
  }

  // The source command is acknowledged before playback metadata is verified.
  // Never combine the new app's mark with the previous program or episode.
  mediaDetails(k, a, dest, pending, name) {
    this.mediaRecords ??= new Map();
    if (!this.mediaRecords.has(k)) this.mediaRecords.set(k, {});
    const record = this.mediaRecords.get(k);
    const previous = record.sample;
    const blank = { title: "", context: "", playing: false, paused: false };
    if (pending) {
      const appId = this.d.catalog[pending] ? pending : null;
      const job = this.starting[k];
      if (!appId) record.choice = null;
      else if (record.choice?.id !== appId || record.choice?.token !== job?.launchId) {
        const target = job?.target || dest;
        record.choice = {
          id: appId,
          token: job?.launchId,
          priorToken: a.launchId,
          target,
          visible: previous,
          before: this.mediaSample(a, target, previous),
        };
      }
      return { ...blank, appId, active: appId, app: this.d.catalog[appId]?.[0] || "" };
    }
    const sample = this.mediaSample(a, dest, previous);
    let { app, appId } = sample;
    let verified =
      !sample.home && (dest === "live" || ["playing", "paused"].includes(sample.state));
    const choice = record.choice;
    const accepted =
      choice &&
      a.launchId &&
      choice.target === dest &&
      awake(sample.state) &&
      (choice.token ? a.launchId === choice.token : a.launchId !== choice.priorToken);
    const changed =
      previous && (sample.eid !== previous.eid || sample.identity !== previous.identity);
    let block;
    if (
      accepted &&
      (!sample.home || choice.before.home) &&
      (!sample.identity ||
        sample.identity === choice.id ||
        sample.identity === choice.before.identity)
    ) {
      // Compare against the snapshots from before the launch. A new title
      // may arrive before its app ID or vice versa.
      if (choice.visible?.identity !== choice.id || choice.visible?.eid !== sample.eid)
        block = [choice.visible, choice.before].filter(Boolean);
      if (sample.appId === choice.id) record.choice = null;
      else {
        appId = choice.id;
        app = this.d.catalog[appId][0];
        verified = false;
      }
    } else {
      // Failed or superseded requests never override the current player.
      record.choice = null;
      if (changed) block = [previous];
    }
    record.sample = sample;
    // Stop withholding a field once it has been replaced. An episode number
    // such as S1 E1 can legitimately recur on later programs in this app.
    if (block)
      record.blocked = Object.fromEntries(
        ["title", "series", "episode"].map((field) => [field, block.map((old) => old[field])]),
      );
    const fresh = (field) => {
      const value = sample[field];
      if (!verified || !value || record.blocked?.[field]?.includes(value)) return "";
      if (record.blocked) delete record.blocked[field];
      return value;
    };
    const program = fresh("title");
    const title = program || app;
    const episode = program && fresh("episode");
    const seen = new Set([title.toLowerCase()]);
    const context = [program && fresh("series"), episode, app, title && name]
      .filter((part) => {
        const key = part?.toLowerCase();
        if (!part || seen.has(key) || (part === episode && title.toLowerCase().includes(key)))
          return false;
        seen.add(key);
        return true;
      })
      .join(" · ");
    return {
      title,
      context,
      app,
      appId,
      active: appId,
      playing: verified && sample.state === "playing",
      paused: verified && sample.state === "paused",
    };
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
    const name = unmapped ? "Unknown input" : this.source(k, dest) || "TV",
      pending = this.starting?.[k]?.label || this.d.pending[k];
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
    return {
      ...this.mediaDetails(k, a, dest, pending, name),
      dest,
      origin: unmapped ? "@unmapped" : dest || "@idle",
      status,
      name,
      pending,
      unavailable,
    };
  }

  /** Offer only operations supported by the selected audio endpoint. */
  volume(k) {
    const endpoint = this.d.pages[k]?.av?.audio;
    if (!endpoint || !this.d.controls) return "";
    const id = endpoint.entity,
      x = this.attr(id),
      label = endpoint.fallback ? "TV volume" : "Volume",
      available = awake(this.state(id)) && !x.restored;
    const flags =
      Number.isInteger(x.supported_features) && x.supported_features > 0 ? x.supported_features : 0;
    const hasLevel =
      !endpoint.ir && Number.isFinite(x.volume_level) && x.volume_level >= 0 && x.volume_level <= 1;
    const set = hasLevel && flags & VOLUME_SET;
    const mute = endpoint.ir
      ? endpoint.mute
      : flags & VOLUME_MUTE && typeof x.is_volume_muted === "boolean";
    const step = endpoint.ir || flags & VOLUME_STEP;
    if (!endpoint.ir && available && !(flags & (VOLUME_SET | VOLUME_MUTE | VOLUME_STEP))) return "";
    const pending = this.media(k).pending;
    if (!pending && available && (set || step || mute)) {
      const cmd = "audio:" + k + ":";
      const muted = !endpoint.ir && x.is_volume_muted === true;
      const pct = hasLevel ? Math.round(x.volume_level * 100) : null;
      const idle = muted ? "Muted" : hasLevel ? pct + "%" : volumeStepText(0);
      return (
        '<div class="volume' +
        (muted ? " is-muted" : "") +
        '">' +
        (mute
          ? B(
              cmd + "mute",
              I(muted || endpoint.ir ? "mute" : "volume", 22) +
                (!set && !step ? (muted ? "Unmute" : "Mute") : ""),
              muted ? "muted" : "",
              muted ? "Unmute" : endpoint.ir ? "Toggle mute" : "Mute",
            )
          : "") +
        (set
          ? range("volume:" + k, pct, label) + '<output aria-hidden="true">' + idle + "</output>"
          : step
            ? volumeStepRange(k, label, idle)
            : "") +
        "</div>"
      );
    }
    // Never draw a zero slider for missing feedback. Keep one compact status
    // row so a transient outage does not hide the reason or shift the footer.
    const recovery = endpoint.fallback ? "Devices" : endpoint.ir ? "the IR remote" : "the player";
    const notice = pending
      ? "Volume paused while switching"
      : available
        ? "Waiting for volume feedback"
        : "Volume temporarily unavailable · Check " + recovery;
    return (
      '<div class="audio-status" role="status" aria-disabled="true">' +
      I("volume", 20) +
      "<span>" +
      notice +
      "</span></div>"
    );
  }

  /** Reuse the same verified identity for the scene, Remote and details. */
  mediaIcon(m) {
    const id = m.appId,
      name = this.d.catalog[id]?.[0]?.toLowerCase(),
      image = id && (this.d.playbackArt?.[id] || this.d.artwork?.[id]),
      symbol = Object.hasOwn(playbackSymbols, name) && playbackSymbols[name],
      player = name === "apple tv" ? "apple" : m.dest;
    let art;
    if (logoType(image))
      art = playbackArt(
        "#17171a",
        '<image width="48" height="48" href="data:image/' +
          logoType(image) +
          ";base64," +
          esc(image) +
          '"/>',
      );
    else if (symbol) art = playbackArt(...symbol);
    else if (image && name !== "apple tv") art = this.mark(id);
    else if (player === "live")
      art = playbackArt(
        "#872a3d",
        '<rect x="7" y="13" width="34" height="24" rx="5" fill="none" stroke="white" stroke-width="3"/><circle cx="24" cy="25" r="6"/>',
      );
    else if (player === "google" && !this.d.playerPaths?.google)
      art = playbackArt(
        "#fff",
        '<path d="M9 9h30" stroke="#4285f4" stroke-width="7"/><path d="M9 20h18" stroke="#ea4335" stroke-width="7"/><path d="M9 31h18" stroke="#fbbc04" stroke-width="7"/><path d="M31 20h8v15h-8Z" fill="#34a853"/>',
      );
    else if (player === "apple" && !this.d.playerPaths?.apple)
      art = playbackArt(
        "#111114",
        '<path d="M14 10v20q0 8 7 6M8 19h12m3-1 8 18 8-18" stroke="white" stroke-width="4.5" stroke-linejoin="round" fill="none"/>',
      );
    else art = I(this.deviceGlyph(["apple", "google"].includes(player) ? player : "tv"), 24);
    return (
      '<i class="media-icon word' +
      (m.paused ? " paused" : "") +
      '" data-app="' +
      esc(id || "") +
      '" data-source="' +
      esc(player || "tv") +
      '" aria-hidden="true">' +
      art +
      "</i>"
    );
  }

  caption(k, m) {
    const title = m.pending && m.appId ? m.status : m.title;
    if (!title || (!m.dest && !m.appId)) return "";
    const subtitle = [m.paused && "Paused", m.context].filter(Boolean).join(" · ");
    return B(
      "remote:" + k,
      this.mediaIcon(m) + txt(title, subtitle) + (m.pending ? "" : I("next", 15)),
      "playing",
      m.pending
        ? title
        : "Now playing · " + title + (m.paused ? " · Paused" : "") + " · Open remote",
      !!m.pending,
    );
  }
}
