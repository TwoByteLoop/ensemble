/** Room facts, dimmers, quick controls and directory. */
class Scenes {
  /** Resolve visible room labels in configured order. */
  sceneNames(p) {
    const areas = p.areas || [
      ...new Set([p.area, ...Object.values(p.lighting).map((l) => l.area)]),
    ];
    const zones = [
      ...new Set(
        Object.values(p.lighting)
          .map((l) => l.zone)
          .filter(Boolean),
      ),
    ];
    if (p.unresolved) return [p.unresolved];
    return (p.custom_zones && zones.length) || (areas.length === 1 && zones.length > 1)
      ? zones
      : areas
          .filter(Boolean)
          .map((a) => this.label(a))
          .filter(Boolean);
  }

  /** Omit unavailable readings from the heading. */
  facts(p) {
    const r = p.readings,
      temp = r.temperature ? this.state(r.temperature) : this.attr(r.zone).current_temperature,
      hum = r.humidity ? this.state(r.humidity) : this.attr(r.zone).current_humidity;
    const unit =
      this.attr(r.temperature).unit_of_measurement ||
      this.h.config?.unit_system?.temperature ||
      "°";
    return [
      temp != null &&
        String(temp).trim() &&
        Number.isFinite(+temp) &&
        !offline(String(temp)) &&
        "<span>" + this.measurement(temp) + esc(unit) + I("temp", 18) + "</span>",
      hum != null &&
        String(hum).trim() &&
        Number.isFinite(+hum) &&
        !offline(String(hum)) &&
        "<span>" + this.measurement(hum) + "%" + I("drop", 18) + "</span>",
    ]
      .filter(Boolean)
      .join("");
  }

  dimmerDevice(id) {
    const d = this.d.devices[id];
    return d.kind === "light" && !d.on_off_only && (d.dim || this.attr(id).brightness != null);
  }

  lightButton(dimmable) {
    return '<button aria-keyshortcuts="M Shift+F10" aria-description="Double-tap for lighting controls.' +
      (dimmable ? ' Hold or slide horizontally for brightness.' : '') + '"';
  }

  // Decorative only. The real range remains in the tab order and owns the value.
  dimScale(level) {
    return (
      '<span class="dim-scale" aria-hidden="true"><span class="dim-bulb">' +
      I(localIcon("bulb"), 21) +
      '</span><span class="dim-track"><i></i></span><span class="dim-percent">' +
      Number(level) +
      "%</span></span>"
    );
  }

  // Both faces use identical geometry. The fill boundary clips the dark
  // lettering as it rises so labels stay readable at any brightness.
  dimTile(level, count) {
    const copy =
      disc(localIcon("bulb"), "", 24) +
      '<span class="dim-caption">Lights<span class="dim-count">' +
      esc(count) +
      '</span></span><span class="dim-percent">' +
      Number(level) +
      "%</span>";
    return (
      '<span class="dim-tile" aria-hidden="true"><span class="dim-line">' +
      copy +
      '</span><span class="dim-line">' +
      copy +
      "</span></span>"
    );
  }

  /** Render a control according to its device kind and effective permissions. */
  device(id, prefix = "", localName = "", offOnly = false) {
    const d = this.d.devices[id],
      on = this.level(id),
      n = prefix + this.displayName(localName || d.name, cap(d.kind)),
      s = this.state(id),
      dim = this.dimmerDevice(id);
    const icon =
      d.nativeIcon ||
      this.attr(id).icon ||
      (d.kind === "fan" ? "fan" : d.kind === "switch" ? "plug" : /lamp/i.test(n) ? "lamp" : "bulb");
    const slider = dim && this.d.controls && d.control && !offline(s);
    const key = "device:" + id;
    const position = this.requestedLevel(key, on);
    return (
      this.fillFace("device row" + (on ? " enabled" : ""), slider ? "fill-row" : "", position) +
      B(
        "dev:" + id + (offOnly ? ":off" : ""),
        disc(localIcon(icon), on ? "gold" : "", 24) +
          txt(n, offline(s) ? "Unavailable" : d.special || "") +
          (offline(s) ? "" : '<span class="state-label">' + (on ? "On" : "Off") + "</span>"),
        "devbtn",
        offOnly && d.control ? "Turn off " + n : n,
        offline(s) || !this.d.controls || !d.control,
      ).replace("<button", d.kind === "light" ? this.lightButton(slider) : "<button") +
      (slider ? this.dimScale(position) + range(key, position, n + " brightness") : "") +
      "</div>"
    );
  }

  visibleLights(page) {
    return Object.keys(page.lighting).filter((id) => {
      const device = this.d.devices[id];
      return device?.kind === "light" && !device.hidden;
    });
  }

  visibleDevices(area) {
    return this.ids(area).filter((id) => !this.d.devices[id].hidden);
  }

  /** Pair adjacent numbered switches only for room controls. Dimmers need
   * a full-width drag surface even when their names suggest a pair. */
  deviceRows(ids, names = null, pair = false, offOnly = false) {
    const devices = this.d.devices;
    const name = (id) => {
      const d = devices[id];
      const raw = names?.[id]?.name || d.name;
      if (!raw || !offOnly || d.kind !== "fan") return raw;
      const area = this.label(d.area);
      const short = raw.slice(area.length).replace(/^[\s·–-]+/, "");
      return raw.toLowerCase().startsWith(area.toLowerCase() + " ") && short ? short : raw;
    };
    const render = (id) => this.device(id, "", name(id), offOnly);
    let rows = "";
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i],
        next = ids[i + 1];
      const label = name(id);
      if (
        pair &&
        next &&
        !this.dimmerDevice(id) &&
        !this.dimmerDevice(next) &&
        label?.length <= 17 &&
        / 1$/.test(label) &&
        name(next) === label.slice(0, -1) + "2" &&
        devices[id].kind === devices[next].kind &&
        devices[id].area === devices[next].area
      ) {
        rows += '<div class="device-pair">' + render(id) + render(next) + "</div>";
        i++;
      } else rows += render(id);
    }
    return rows;
  }

  /** Render a filtered collection in display order. */
  devices(ids, names = null, pair = false, offOnly = false) {
    return ids.length
      ? '<div class="list">' + this.deviceRows(ids, names, pair, offOnly) + "</div>"
      : help(
          this.d.discovery ? "No visible controls in this area." : "No labeled controls here yet.",
        );
  }

  /** Keep a native range for keyboard access. Pointer gestures use the whole face. */
  groupFill(k, zone = null) {
    const p = this.d.pages[k];
    const ids = Object.keys(p.lighting).filter((id) => !zone || p.lighting[id].zone === zone);
    const visible = ids.filter(
      (id) => this.d.devices[id]?.kind === "light" && !this.d.devices[id].hidden,
    );
    const dimmers = visible.filter(
      (id) => p.lighting[id].dim && !this.d.devices[id].on_off_only,
    );
    const active = dimmers.filter((id) => this.level(id));
    const on = visible.some((id) => this.level(id));
    const fromOff = !on && dimmers.some((id) => {
      const starter = p.lighting[id].starter;
      return starter === "native" || starter > 0;
    });
    const key = "mix:" + k + (zone ? ":" + encodeURIComponent(zone) : "");
    const level = this.requestedLevel(key, Math.max(0, ...active.map((id) => this.level(id))));
    // Explain a disabled group without revealing details about hidden members.
    let reason = "";
    if (!this.d.controls) reason = "View only";
    else if (visible.some((id) => offline(this.state(id)))) reason = "Unavailable";
    else if (!p.complete || !ids.length || ids.length !== visible.length) reason = "Check setup";
    else if (visible.some((id) => !this.d.devices[id].control)) reason = "View only";
    const ready = !reason;
    return {
      key,
      reason,
      ready,
      on,
      level,
      slider:
        ready && (active.length || fromOff)
          ? range(key, level, (zone || "Group") + " brightness", this.d.discovery ? 0 : 1)
          : "",
    };
  }

  /** Only numeric percentages are interpolated into styles. */
  fillFace(classes, kind, level) {
    const base = kind ? classes + " fill " + kind + (level ? " engaged" : "") : classes;
    return '<div class="' + base + '"' + (kind ? ' style="--v:' + Number(level) + '%"' : "") + ">";
  }

  /** Reflect current playback or a pending start on the main card. */
  entertainment(k) {
    const d = this.d,
      p = d.pages[k];
    let ent = "";
    if (p.av) {
      const m = this.media(k),
        on = m.dest && !m.pending;
      let buttons = B("pick:" + k, I("apps", 22) + "Apps", "", "Entertainment apps");
      if (on) buttons += B("remote:" + k, I("remote", 22) + "Remote", "", "Open remote");
      if ((on || m.pending) && d.controls && p.av.canOff)
        buttons += B("off:" + k, I("power", 21) + "Off", "power", "Entertainment Off");
      const label = on
        ? txt("Entertainment", m.status)
        : disc("tv", "gold", 22) +
          txt("Entertainment", m.status === "Off" ? "Choose an app or input" : m.status) +
          I("next", 17);
      const heading = on
        ? '<div class="ent-title">' + label + "</div>"
        : B(
            (m.pending ? "sources:" : "pick:") + k,
            label,
            "ent-title",
            "Entertainment · " + m.status,
          );
      ent =
        '<div class="ent glass ' +
        (on ? "on" : "idle") +
        '"><div class="ent-row">' +
        heading +
        (on || m.pending ? '<div class="tools">' + buttons + "</div>" : "") +
        "</div></div>";
    }
    return ent;
  }

  /** Compose shortcuts for the configured scene capabilities. */
  controls(k) {
    const p = this.d.pages[k],
      d = this.d,
      ids = this.visibleLights(p),
      n = ids.filter((x) => this.level(x)).length;
    const top = (icon, sub, t, active) =>
      disc(localIcon(icon), active ? "gold" : "", 24) +
      '<span class="quick-text"><strong>' +
      esc(t) +
      "</strong><small>" +
      esc(sub) +
      "</small></span>";
    const group = this.groupFill(k);
    const count = n ? n + " on" : "Off";
    let lights =
      this.fillFace(
        "quick glass light" +
          (n ? " lit" : "") +
          (group.ready && ids.some((id) => p.lighting[id].dim) ? " dimmable" : ""),
        "demo-fill",
        group.level,
      ) +
      B(
        group.ready ? "light:" + k + ":toggle" : "lights:" + k,
        top(
          "bulb",
          !ids.length
            ? "Set up"
            : ids.some((x) => offline(this.state(x)))
              ? "Check lights"
              : count,
          "Lights",
          n > 0,
        ),
        "big",
      ).replace(
        "<button",
        '<button aria-keyshortcuts="M Shift+F10" aria-description="' +
          (group.ready
            ? "Tap to toggle. Double-tap for lighting controls." +
              (group.slider ? " Hold or slide vertically for brightness." : "")
            : "Open lighting controls.") +
          '"',
      ) +
      (group.ready ? B("lights:" + k, "", "lighting-access", "Lighting controls") : "") +
      (group.slider
        ? this.dimTile(group.level, count) +
          group.slider.replace("<input", '<input aria-orientation="vertical"')
        : "") +
      "</div>";
    const tiles = { lights };
    for (const control of p.controls.filter((t) => t !== "lights")) {
      const tools = control === "equipment";
      const fan = p.fan,
        active = tools
          ? this.visibleDevices(p.area).filter(
              (x) => d.devices[x].kind !== "light" && this.level(x),
            ).length
          : this.level(fan);
      const second =
        '<div class="quick glass ' +
        (tools ? "tools" : "fan") +
        (active ? " lit" : "") +
        '">' +
        B(
          tools || !fan ? "room:" + p.area : "dev:" + fan,
          top(
            tools ? "plug" : (fan && (d.devices[fan]?.nativeIcon || this.attr(fan).icon)) || "fan",
            active
              ? tools
                ? active + " on"
                : "On"
              : tools
                ? "Devices"
                : !fan
                  ? "Set up"
                  : offline(this.state(fan))
                    ? "Unavailable"
                    : "Off",
            tools ? "Equipment" : "Ceiling Fan",
            !!active,
          ),
          "big",
          "",
          !!fan && (!d.devices[fan]?.control || offline(this.state(fan))),
        ) +
        "</div>";
      tiles[control] = second;
    }
    lights = join(p.controls, (id) => tiles[id]);
    if (p.controls.length > 1) lights = '<div class="pair">' + lights + "</div>";
    const ent = this.entertainment(k);
    const nearby = join(p.nearby, (a) =>
      B(
        "room:" + a,
        '<span class="near-icon">' +
          I(localIcon(this.areaIcon(a)), 24) +
          "</span><span>" +
          esc(this.label(a)) +
          "</span>",
        "near",
      ),
    );
    return (
      '<div class="locals"><div class="group">' +
      lights +
      ent +
      "</div>" +
      (nearby
        ? '<section class="nearby">' +
          section("Nearby") +
          '<div class="neighbors">' +
          nearby +
          "</div></section>"
        : "") +
      "</div>"
    );
  }

  /** Restrict the directory to visible areas. */
  areas() {
    if (this.d.directory)
      return Object.keys(this.d.directory).filter((a) => !this.d.directory[a]?.hidden);
    return [
      ...new Set(
        Object.values(this.d.devices)
          .filter((x) => !x.hidden)
          .map((x) => x.area),
      ),
    ].sort((a, b) => this.label(a).localeCompare(this.label(b)));
  }

  /** Preserve the configured floor order when filtering. */
  physicalFloors() {
    return this.floors().filter((f) => !["Other", "Other areas"].includes(f)).length;
  }

  floors() {
    if (this.d.directory) return this.d.floor_order;
    const present = [...new Set(Object.values(this.d.devices).map((x) => x.floor))];
    return [...new Set([...this.d.floor_order.filter((f) => present.includes(f)), ...present])];
  }

  /** Group visible controls by room for the directory. */
  roomList() {
    const q = this.query.toLowerCase(),
      inventory = this.inventory();
    return (
      join(
        this.floors().filter((f) => !this.floor || this.floor === f),
        (f) => {
          const items = this.areas().filter(
            (a) =>
              (this.d.directory?.[a]?.floor === f &&
                (this.label(a) + " " + f).toLowerCase().includes(q)) ||
              this.visibleDevices(a).some((k) => {
                const d = this.d.devices[k];
                return (
                  d.floor === f &&
                  [d.room, d.name, k, d.kind, f].join(" ").toLowerCase().includes(q)
                );
              }),
          );
          return items.length
            ? section(f, "<span>" + items.length + "</span>") +
                '<div class="room-grid">' +
                join(items, (a) => {
                  return this.roomCard(a, inventory);
                }) +
                "</div>"
            : "";
        },
      ) ||
      help(
        q
          ? "No matches."
          : "Add the " +
              this.d.label +
              " label to individual controls and assign their areas in Home Assistant.",
      )
    );
  }

  /** Render filters and the resulting rooms without changing the active scene. */
  directory() {
    const floors = ["", ...this.floors()];
    return (
      '<div class="directory"><div class="finder"><label>' +
      I("search", 18) +
      '<input id="q" placeholder="Find a room or device" aria-label="Find a room or device" autocomplete="off" value="' +
      esc(this.query) +
      '"></label>' +
      B("clear", I("close", 16), "clear", "Clear search").replace(
        "<button",
        this.query ? "<button" : "<button hidden",
      ) +
      '</div><div class="chips"' +
      (this.physicalFloors() ? "" : " hidden") +
      ">" +
      join(floors, (f, i) =>
        B(
          "zone:" + i,
          esc(f === "Other areas" ? "Other" : f || "All"),
          f === this.floor ? "selected" : "",
        ),
      ) +
      '</div><div class="results">' +
      this.roomList() +
      "</div></div>"
    );
  }

  /** Summarize monitored groups without treating unavailable as clear. */
  status(ids, g) {
    let n = ids.filter((x) => this.state(x) === "on").length,
      u = ids.filter((x) => !["on", "off"].includes(this.state(x))).length;
    g = this.d.pages.security.types[g] || "activity";
    const label =
      g === "activity"
        ? "active"
        : g === "occupancy"
          ? "occupied"
          : ["water", "smoke"].includes(g)
            ? "alerts"
            : "open";
    return [
      n
        ? n + " " + label
        : u
          ? ""
          : !ids.length
            ? "Unconfigured"
            : label === "open"
              ? "All closed"
              : label === "occupied"
                ? "No occupancy"
                : "Clear",
      u ? u + " unknown" : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  /** Escape display text before combining it with an internal action. */
  tile(a, t, g, sub = "", tone = "") {
    return B(
      a,
      disc(g, tone, 24) + txt(t, sub) + I("next", 17),
      "entry glass " + (!sub ? "app-entry" : ""),
    );
  }
}
