/** Room facts, dimmers, quick controls and directory. */
class Scenes {
  /** Resolve visible room labels in configured order. */
  sceneNames(p) {
    const areas = p.areas || [
      ...new Set([p.area, ...Object.values(p.lighting).map((l) => l.area)]),
    ];
    const zones = [...new Set(Object.values(p.lighting).map((l) => l.zone))];
    if (p.unresolved) return [p.unresolved];
    return (p.custom_zones && zones.length) || (areas.length === 1 && zones.length > 1)
      ? zones
      : areas.map((a) => this.label(a));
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
      !offline(temp) && "<span>" + I("temp", 18) + esc(temp) + esc(unit) + "</span>",
      !offline(hum) && "<span>" + I("drop", 18) + esc(hum) + "%</span>",
    ]
      .filter(Boolean)
      .join("");
  }

  /** Render a control according to its device kind and effective permissions. */
  device(id, prefix = "", localName = "") {
    const d = this.d.devices[id],
      on = this.level(id),
      n = prefix + (localName || d.name),
      s = this.state(id),
      dim = d.kind === "light" && !d.on_off_only && (d.dim || this.attr(id).brightness != null);
    const icon =
      d.kind === "fan" ? "fan" : d.kind === "switch" ? "plug" : /lamp/i.test(n) ? "lamp" : "bulb";
    return (
      '<div class="device row ' +
      (on ? "enabled" : "") +
      '">' +
      B(
        "dev:" + id,
        disc(icon, on ? "gold" : "", 19) +
          txt(n, offline(s) ? "Unavailable" : d.special || "") +
          '<span class="sw"></span>',
        "devbtn",
        n,
        offline(s) || !d.control,
      ) +
      (dim && d.control && !offline(s) ? range("device:" + id, on, n + " brightness") : "") +
      "</div>"
    );
  }

  /** Render a filtered collection in display order. */
  devices(ids, names = null) {
    return ids.length
      ? '<div class="list">' + join(ids, (k) => this.device(k, "", names?.[k]?.name)) + "</div>"
      : help(
          this.d.discovery ? "No visible controls in this area." : "No labeled controls here yet.",
        );
  }

  /** Offer group dimming only for active dimmable circuits. */
  groupMix(k, inline = false, zone = null) {
    const p = this.d.pages[k],
      level = Math.max(
        0,
        ...Object.keys(p.lighting)
          .filter((id) => p.lighting[id].dim && (!zone || p.lighting[id].zone === zone))
          .map((id) => this.level(id)),
      );
    return level && p.complete
      ? '<div class="mix ' +
          (inline ? "inline" : "") +
          '">' +
          range(
            "mix:" + k + (zone ? ":" + encodeURIComponent(zone) : ""),
            level,
            zone ? zone + " brightness" : "Group brightness",
            this.d.discovery ? 0 : 1,
          ) +
          "</div>"
      : "";
  }

  /** Reflect current playback or a pending start on the main card. */
  entertainment(k) {
    const d = this.d,
      p = d.pages[k];
    let ent = "";
    if (p.av) {
      const m = this.media(k),
        on = m.dest && !m.pending;
      let buttons = B("pick:" + k, I("rooms", 19) + "Apps", "", "Entertainment apps");
      if (on) buttons += B("remote:" + k, I("remote", 20) + "Remote", "", "Open remote");
      if ((on || m.pending) && d.controls && p.av.canOff)
        buttons += B("off:" + k, I("power", 21) + "Off", "power", "Entertainment Off");
      ent =
        '<div class="ent glass ' +
        (on ? "on" : "") +
        '"><div class="ent-row">' +
        B(
          (m.pending ? "sources:" : on ? "remote:" : "pick:") + k,
          disc("tv") + txt("Entertainment", m.status),
          "ent-title",
          "Entertainment · " + m.status,
        ) +
        '<div class="tools">' +
        buttons +
        "</div></div>" +
        (on ? this.volume(k) : "") +
        "</div>";
    }
    return ent;
  }

  /** Compose shortcuts for the configured scene capabilities. */
  controls(k) {
    const p = this.d.pages[k],
      d = this.d,
      ids = Object.keys(p.lighting),
      n = ids.filter((x) => this.level(x)).length;
    const top = (icon, sub, t) =>
      '<span class="utility-top">' + I(icon, 18) + esc(sub) + "</span><strong>" + t + "</strong>";
    let lights =
      '<div class="quick glass light ' +
      (n ? "lit" : "") +
      '">' +
      B(
        p.complete ? "light:" + k + ":toggle" : "lights:" + k,
        top(
          "bulb",
          n
            ? n + " on"
            : !ids.length
              ? "Set up"
              : ids.some((x) => offline(this.state(x)))
                ? "Check lights"
                : "Off",
          "Lights",
        ),
        "big",
        "Lights",
        false,
        "lights:" + k,
      ) +
      B("lights:" + k, I("more", 19), "details", "Lighting controls") +
      this.groupMix(k, true) +
      "</div>";
    const tiles = { lights };
    for (const control of p.controls.filter((t) => t !== "lights")) {
      const tools = control === "equipment";
      const fan = p.fan,
        active = tools
          ? this.ids(p.area).filter((x) => d.devices[x].kind !== "light" && this.level(x)).length
          : this.level(fan);
      const second =
        '<div class="quick glass ' +
        (tools ? "tools" : "fan") +
        (active ? " lit" : "") +
        '">' +
        B(
          tools || !fan ? "room:" + p.area : "dev:" + fan,
          top(
            tools ? "plug" : "fan",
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
          I(this.areaIcon(a), 22) +
          "</span><span>" +
          esc(this.label(a)) +
          "</span>",
        "near " + (this.ids(a).some((id) => this.level(id)) ? "active" : ""),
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
    if (this.d.directory) return Object.keys(this.d.directory);
    return [...new Set(Object.values(this.d.devices).map((x) => x.area))].sort((a, b) =>
      this.label(a).localeCompare(this.label(b)),
    );
  }

  /** Preserve the configured floor order when filtering. */
  floors() {
    if (this.d.directory) return this.d.floor_order;
    const present = [...new Set(Object.values(this.d.devices).map((x) => x.floor))];
    return [...new Set([...this.d.floor_order.filter((f) => present.includes(f)), ...present])];
  }

  /** Group visible controls by room for the directory. */
  roomList() {
    const q = this.query.toLowerCase();
    return (
      join(
        this.floors().filter((f) => !this.floor || this.floor === f),
        (f) => {
          const items = this.areas().filter(
            (a) =>
              (this.d.directory?.[a]?.floor === f &&
                (this.label(a) + " " + f).toLowerCase().includes(q)) ||
              this.ids(a).some((k) => {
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
                  const ids = this.ids(a),
                    n = ids.filter((x) => this.level(x)).length,
                    missing = ids.filter((x) => offline(this.state(x))).length;
                  return B(
                    "room:" + a,
                    disc(this.areaIcon(a), n ? "gold" : "", 19) +
                      txt(
                        this.label(a),
                        [
                          !ids.length ? this.roomSummary(a) : n ? n + " on" : missing ? "" : "Off",
                          missing ? missing + " offline" : "",
                        ]
                          .filter(Boolean)
                          .join(" · "),
                      ),
                    "room-card glass",
                  );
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
      B("clear", I("close", 16), "clear", "Clear search") +
      '</div><div class="chips">' +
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
