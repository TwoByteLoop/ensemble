/** Render and maintain the nested sheet stack. */
class Sheets {
  /** Discard an invalid branch before paint. Parent panels retain focus and scroll. */
  reconcilePanels() {
    const cut = this.stack.findIndex((panel) => !this.panelAvailable(panel));
    if (cut < 0) return;
    const removed = this.stack.splice(cut);
    this.plot = null;
    this.plotRequest++;
    this.review = this.approval = null;
    if (removed.some(([type]) => type === "profileReview")) this.profileDraft = null;
    if (!this.stack.length) this.hide();
  }

  /** A page can remain visible after losing just one group, source or reading. */
  panelAvailable(panel) {
    const [kind, key, arg] = panel;
    const d = this.d;
    const page = d.pages[key];
    const apps = d.pages.apps;
    switch (kind) {
      case "calendar":
        return !!apps?.calendar;
      case "atmosphere":
        return !!apps?.atmosphere;
      case "climateRoom":
      case "airRoom":
        return !!this.atmoRow(key);
      case "floorPlot":
        return !!apps?.climate?.some((group) => group.name === decodeURIComponent(key));
      case "trend":
        return this.resolveTrend(panel);
      case "security":
        return Array.isArray(d.pages.security?.groups?.[key]);
      case "recent":
        return !!d.pages.security;
      case "climate":
        return !!apps?.climate?.length;
      case "air":
        return !!apps?.air && Object.keys(apps.air).length > 0;
      case "weather":
        return !!d.weather;
      case "active":
        return d.showActive;
      case "review":
        return d.controls && !!this.review;
      case "via":
        return !!d.catalog[arg] && !!page?.av?.destinations?.[arg]?.length;
      case "playingInfo":
      case "pick":
      case "sources":
      case "keyboard":
      case "remote":
      case "recovery":
      case "confirm":
        return !!page?.av;
      case "stations":
      case "station":
        return d.admin && !!page?.av;
      case "assign":
      case "approve":
        return d.admin && !!page && !!d.review?.[key];
      case "profiles":
      case "history":
      case "setup":
        return d.admin;
      case "profileReview":
        return d.admin && !!this.profileDraft;
      case "destination":
      case "lights":
        return !!page?.area;
      case "readings":
        return !!page?.readings;
      case "room":
        return (
          d.directory?.[key] ||
          Object.values(d.devices).some((x) => x.area === key) ||
          d.order.some((id) => d.pages[id].area === key)
        );
      default:
        return true;
    }
  }

  /** @param {string[]} panel Ordered panel kind, page or group, and optional argument. */
  describe(panel) {
    const [kind] = panel;
    if (["nav", "room", "destination", "lights", "readings"].includes(kind))
      return this.navigationPanelView(panel) ?? this.unavailable();
    if (kind === "playingInfo") {
      const m = this.media(panel[1]);
      return [
        "Now Playing",
        '<div class="full-title">' +
          (this.mark(m.active) || "") +
          "<strong>" +
          esc(m.title || m.app || m.name) +
          "</strong>" +
          esc(
            [m.app, m.name, m.playing ? "Playing" : m.paused ? "Paused" : ""]
              .filter(Boolean)
              .join(" · "),
          ) +
          "</div>",
      ];
    }
    if (["pick", "via", "sources", "remote", "keyboard", "confirm", "recovery"].includes(kind))
      return this.entertainmentPanelView(panel) ?? this.unavailable();
    if (["review", "active", "recent", "security"].includes(kind))
      return this.householdPanelView(panel) ?? this.unavailable();
    if (["calendar", "atmosphere", "climateRoom", "floorPlot", "airRoom"].includes(kind))
      return this.housePanel(panel);
    if (["climate", "trend", "air", "weather"].includes(kind))
      return this.environmentPanelView(panel) ?? this.unavailable();
    if (["stations", "station"].includes(kind))
      return this.stationsPanelView(panel) ?? this.unavailable();
    if (["assign", "approve", "profiles", "profileReview"].includes(kind))
      return this.profilePanelView(panel) ?? this.unavailable();
    if (["setup", "history"].includes(kind))
      return this.adminPanelView(panel) ?? this.unavailable();
    return this.unavailable();
  }

  /** Safe fallback when an action outlives its target. */
  unavailable() {
    return ["Ensemble", help("Unavailable")];
  }

  /** Navigation and scene controls. */
  navigationPanelView([kind, k, arg]) {
    const d = this.d;
    const p = d.pages[k];
    switch (kind) {
      case "nav":
        return [
          "Quick Navigation",
          '<div class="jump-utilities">' +
            join(
              d.order.filter((x) => !d.pages[x].area),
              (id) =>
                B(
                  "go:" + id,
                  I(d.pages[id].icon || id, 22) +
                    txt(
                      d.pages[id].title,
                      { rooms: "Directory", apps: "Services", security: "Status" }[id],
                    ),
                  "jump-utility",
                ),
            ) +
            '</div><hr class="jump-divider"><div class="jump-grid">' +
            join(
              d.order.filter((id) => d.pages[id].area),
              (id) => {
                const s = d.pages[id];
                return B(
                  "go:" + id,
                  '<span class="jump-thumb" style="background-image:var(--' +
                    id +
                    '-photo)">' +
                    I(s.icon) +
                    "</span>" +
                    txt(s.title, this.sceneNames(s).join(" · ")) +
                    (id === this.page ? I("check", 19) : ""),
                  "jump-card " + (id === this.page ? "selected" : ""),
                );
              },
            ) +
            "</div>",
        ];
      case "room": {
        let keys = d.order.filter((id) => d.pages[id].area === k);
        return [
          this.label(k),
          (this.ids(k).length
            ? this.devices(this.ids(k))
            : this.atmoRow(k)
              ? ""
              : help("No visible controls or readings assigned to this area.")) +
            this.roomReadings(k) +
            list(
              join(keys, (id) => line("house", d.pages[id].title, "Open destination", "go:" + id)),
            ),
        ];
      }
      case "destination":
        return [p.title, this.destination(k)];
      case "lights":
        return ["Lights", this.lights(k)];
      case "readings":
        return [
          p.title,
          list(
            join(Object.entries(p.readings), ([name, id]) =>
              line("activity", cap(name), this.value(id)),
            ),
          ) +
            grid(B("lights:" + k, "Lights", "task") + B("room:" + p.area, "Room controls", "task")),
        ];
    }
  }

  /** Entertainment, source recovery and keyboard. */
  entertainmentPanelView([kind, k, arg]) {
    const d = this.d;
    const p = d.pages[k];
    switch (kind) {
      case "pick":
        return ["Entertainment", this.picker(k)];
      case "via":
        return [
          d.catalog[arg][0],
          list(
            join(this.players(k, arg), (player) =>
              line(
                this.deviceGlyph(player),
                sources[player],
                this.state(p.av[player]) || "Unavailable",
                "start:" + k + ":" + arg + ":" + player,
              ),
            ),
          ),
        ];
      case "sources":
        return [
          "Devices",
          this.inputs(k, true) +
            section("Status") +
            list(
              join(
                ["tv", "apple", "google", "cast", "appleRemote", "googleRemote"].filter(
                  (id) => p.av[id],
                ),
                (id) =>
                  line(
                    this.deviceGlyph(id),
                    sources[id] || cap(id),
                    [this.state(p.av[id]) || "Unavailable", this.attr(p.av[id]).source]
                      .filter(Boolean)
                      .join(" · "),
                  ),
              ),
            ) +
            (this.media(k).dest ? this.footer(k, true) : "") +
            this.preferencesView(),
        ];
      case "remote":
        return [this.media(k).name || "Entertainment", this.remote(k)];
      case "keyboard":
        return [
          "Keyboard",
          '<label class="finder"><input type="text" id="keys" autocomplete="off" autocapitalize="off" maxlength="70" placeholder="Search on TV" aria-label="Search on TV"></label>' +
            B(
              "send:" + k + ":" + arg,
              "Send to " + this.source(k, arg),
              "wide",
              "Send to " + this.source(k, arg),
              !d.controls,
            ) +
            help("Focus a search field on the TV first. Use this for searches only."),
        ];
      case "confirm":
        return [
          "Interrupt " + this.source(k, arg) + "?",
          help("This will interrupt the game on this TV.") +
            grid(B("back", "Cancel", "task") + B("proceed:" + k + ":" + arg, "Continue", "task")),
        ];
      case "recovery":
        return [
          "Entertainment",
          help("The activity did not finish. Check the selected player and TV input.") +
            grid(B("again:" + k, "Retry", "task") + B("sources:" + k, "Devices", "task")),
        ];
    }
  }

  /** Active devices, recent activity and security groups. */
  householdPanelView([kind, k, arg]) {
    const d = this.d;
    const sec = d.pages.security;
    switch (kind) {
      case "review":
        return [
          "Turn off these lights?",
          list(
            join(this.review, (id) =>
              line("bulb", d.devices[id]?.name || "Unavailable", d.devices[id]?.room || ""),
            ),
          ) +
            grid(
              B("back", "Cancel", "task") +
                B(
                  "approvedLights",
                  "Turn off listed lights",
                  "task",
                  "Confirm listed lights",
                  this.offBusy,
                ),
            ),
        ];
      case "active":
        if (!d.showActive) break;
        return ["What’s On", this.active()];
      case "recent":
        return ["Recent activity", this.recentView(k || "all")];
      case "security":
        return [groups[k]?.[0] || cap(k), this.sensorView(sec, k)];
    }
  }

  /** Climate, weather and air quality. */
  environmentPanelView([kind, k, arg]) {
    const d = this.d;
    const app = d.pages.apps;
    switch (kind) {
      case "climate":
        return ["Climate", this.climateView(app)];
      case "trend":
        return this.trendView(k, arg);
      case "air":
        return [
          "Air Quality",
          join(
            Object.entries(app.air),
            ([room, vals], i) =>
              section(room) +
              list(
                join(Object.entries(vals), ([k, v], index) =>
                  line("wind", k.toUpperCase(), this.value(v), "trend:air:" + i + ":" + index),
                ),
              ),
          ),
        ];
      case "weather":
        return ["Weather", this.forecastView()];
    }
  }

  /** Live TV station management. */
  stationsPanelView([kind, k, arg]) {
    const d = this.d;
    const p = d.pages[k];
    switch (kind) {
      case "stations":
        if (d.admin && p?.av?.ports?.live) {
          const rows = p.av.favorites || [];
          return [
            "Live TV favorites",
            help(
              "These favorites are shared with the household. Saving a number leaves the current channel alone.",
            ) +
              '<div class="favForm"><div class="finder"><input type="text" aria-label="Channel number" id="stationNumber" maxlength="8" placeholder="Channel · 2-1" value="' +
              esc(this.channelDraft || "") +
              '"></div>' +
              '<div class="finder"><input type="text" aria-label="Station name" id="stationName" maxlength="32" placeholder="Station name (optional)" value="' +
              esc(this.nameDraft || "") +
              '"></div>' +
              B("saveStation:" + k, "Save favorite", "wide") +
              "</div>" +
              (rows.length
                ? section("Saved stations") +
                  list(
                    join(rows, (x) =>
                      line("tv", x.name, x.number, "editStation:" + k + ":" + x.number),
                    ),
                  )
                : "") +
              (p.av.channels.length
                ? section("From scene settings") +
                  list(join(p.av.channels, (x) => line("tv", x.name, x.number)))
                : ""),
          ];
        }
        break;
      case "station":
        if (d.admin && p?.av) {
          const row = p.av.favorites?.find((x) => x.number === arg);
          if (!row) return ["Live TV", help("Favorite removed.")];
          return [
            row.name,
            help("Channel " + row.number) +
              B("renameStation:" + k + ":" + arg, "Edit name", "wide") +
              B("removeStation:" + k + ":" + arg, "Remove favorite", "wide"),
          ];
        }
        break;
    }
  }

  /** Label review and profile import. */
  profilePanelView([kind, k, arg]) {
    const d = this.d;
    const p = d.pages[k];
    switch (kind) {
      case "assign":
        if (d.admin && d.review?.[k]) return [p.title, this.assignments(k)];
        break;
      case "approve":
        if (d.admin && this.approval?.room === k) {
          const approved = this.approval.entities;
          return [
            "Confirm labels",
            help(
              "Add the " +
                d.label +
                " label to these controls in Home Assistant. Ensemble will create the label if needed. Users with household access will be able to operate them.",
            ) +
              '<div class="assignments">' +
              list(join(approved, (id) => line(id.startsWith("fan.") ? "fan" : "bulb", id))) +
              "</div>" +
              B("apply:" + k, "Apply " + esc(d.label) + " label", "wide") +
              B("back", "Cancel", "wide"),
          ];
        }
        break;
      case "profiles":
        if (d.admin) return this.profilePanel();
        break;
      case "profileReview":
        if (d.admin && this.profileDraft) return this.profileReview();
        break;
    }
  }

  /** Setup and execution history. */
  adminPanelView([kind, k, arg]) {
    const d = this.d;
    switch (kind) {
      case "setup":
        if (d.admin)
          return [
            "Setup & Diagnostics",
            list(
              line("history", "Execution History", "Recent actions and failures", "history") +
                line("layers", "Profile Management", "Import, export and restore", "profile:open") +
                line(
                  "layers",
                  "Reload configuration",
                  "Validate and apply household files",
                  "reload",
                ) +
                line(
                  "check",
                  "Ensemble " + d.version,
                  Object.keys(d.devices).length +
                    (d.discovery ? " visible controls" : " labeled controls"),
                ),
            ) +
              this.issues() +
              (d.inactive?.length
                ? section("Inactive scenes") +
                  help(d.inactive.join(" · ") + " — add the file ID to swipe_order to enable.")
                : "") +
              section("Scene setup") +
              help(
                Object.keys(d.review || {}).length
                  ? d.discovery
                    ? "Choose a scene to review areas, visibility and connections."
                    : "Choose a scene to review labels, areas and connections. Group lighting needs every listed light."
                  : "Welcome. Import a ZIP in Profile Management or edit common.yaml and your scene files in /config/custom_components/ensemble/userdata/config/. After manual edits, choose Reload configuration. See CONFIGURATION.md for an example.",
              ) +
              list(
                join(Object.entries(d.review || {}), ([key, rows]) => {
                  const ready = rows.filter(
                    (x) => x.status === "Assigned" && !offline(this.state(x.id)),
                  ).length;
                  return line(
                    d.pages[key].icon,
                    d.pages[key].title,
                    ready + " of " + rows.length + " ready",
                    "assign:" + key,
                  );
                }),
              ) +
              join(Object.entries(d.unassigned || {}), ([key, ids]) =>
                ids.length && d.pages[key]
                  ? section(d.pages[key].title + " · Available to add") +
                    help(
                      "These controls are available in All Rooms. Add them to a zone only if wanted.",
                    ) +
                    list(
                      join(ids, (id) =>
                        line(d.devices[id].kind === "fan" ? "fan" : "bulb", d.devices[id].name, id),
                      ),
                    )
                  : "",
              ) +
              help("Download redacted diagnostics from the Ensemble entry in Devices & services."),
          ];
        break;
      case "history":
        if (d.admin) return ["Execution History", this.historyView()];
        break;
    }
  }

  // Retain scroll position and expanded history rows during background updates.
  draw(preserve = false) {
    const dialog = this.$("#sheet"),
      kind = this.stack.at(-1),
      [title, content] = this.describe(kind);
    let y = preserve ? this.$(".body")?.scrollTop || 0 : kind.scroll || 0;
    // Preserve the first in-view record when an alert is inserted above it.
    const anchor =
      preserve && y > 0 && ["security", "recent"].includes(kind[0])
        ? [...dialog.querySelectorAll("[data-sensor]")].find(
            (node) =>
              node.getBoundingClientRect().bottom >
              this.$(".body").getBoundingClientRect().top + 55,
          )
        : null;
    const offset = anchor?.getBoundingClientRect().top;
    const opened = new Set([...dialog.querySelectorAll("details[open]")].map((x) => x.dataset.run));
    const back = this.stack.length > 1 ? B("back", I("back", 22), "round", "Back") : "";
    const handle = '<div class="grab"><i></i></div>',
      nav = kind[0] === "nav";
    this.$("#veil").classList.toggle("from-top", nav);
    const scrollX = preserve ? this.$(".hourly")?.scrollLeft : 0;
    // Refreshing the sheet replaces its buttons. Keep keyboard events inside the
    // card when the focused action survives, even after an asynchronous HA reply.
    const active = this.shadowRoot.activeElement;
    const restore = preserve && dialog.contains(active) && active !== dialog;
    const action = restore ? active.dataset.a : null;
    dialog.dataset.panel = kind[0];
    dialog.innerHTML =
      (nav ? "" : handle) +
      '<div class="sheetTop">' +
      back +
      '<h2 id="sheetTitle">' +
      esc(title) +
      "</h2>" +
      B("dismiss", I("close", 22), "round", "Close") +
      '</div><div class="body">' +
      content +
      "</div>" +
      (nav ? handle : "");
    for (const x of dialog.querySelectorAll("details")) x.open = opened.has(x.dataset.run);
    const body = this.$(".body");
    if (kind[0] === "calendar" && !this.options?.preview) this.attachCalendar(body);
    body.classList.toggle("scrollable", body.scrollHeight > body.clientHeight + 1);
    body.scrollTop = y;
    if (anchor) {
      const current = body.querySelector(
        '[data-sensor="' + CSS.escape(anchor.dataset.sensor) + '"]',
      );
      if (current) body.scrollTop += current.getBoundingClientRect().top - offset;
    }
    if (this.$(".hourly")) {
      const el = this.$(".hourly");
      el.scrollLeft = scrollX || 0;
      el.addEventListener("scroll", () => this.weatherScroll(), { passive: true });
      this.weatherScroll();
    }
    if (!preserve) dialog.focus({ preventScroll: true });
    else if (restore) {
      const target =
        action &&
        Array.from(dialog.querySelectorAll("button:not(:disabled)")).find(
          (button) => button.dataset.a === action,
        );
      (target || dialog).focus({ preventScroll: true });
    }
  }

  /** Accept administrative history only from the current connection. */
  async fetchHistory() {
    const e = this.epoch;
    try {
      const history = await this.h.callWS({ type: "ensemble/history" });
      if (this.epoch === e) this.history = history;
    } catch {
      this.say("Could not read history.");
    }
  }

  /** Push a panel and start any panel-specific data request after first paint. */
  async open(parts) {
    if (Object.keys(this.starting).length) this.request++;
    if (this.stack.length) this.stack.at(-1).scroll = this.$(".body")?.scrollTop;
    const prior = this.stack.at(-1);
    if (prior?.[0] === parts[0]) {
      this.stack.pop();
      if (["recent", "atmosphere"].includes(parts[0])) {
        const first = parts[0] === "recent" ? "all" : "climate";
        parts.positions = prior.positions || new Map();
        parts.positions.set(prior[1] || first, prior.scroll);
        parts.scroll = parts.positions.get(parts[1] || first) || 0;
      }
      if (prior[1] === parts[1]) parts.hours = prior.hours;
    }
    if (["remote", "pick", "sources"].includes(parts[0])) {
      const at = this.stack.findIndex((x) => x[0] === parts[0] && x[1] === parts[1]);
      if (at !== -1) this.stack.splice(at);
      if (parts[0] === "remote") {
        parts.src = this.media(parts[1]).dest;
        this.keypad = false;
        this.digits = "";
      }
    }
    if (parts[0] === "weather") this.forecast = null;
    if (parts[0] === "trend") {
      this.plot = null;
      this.chartIndex = Number(parts[3] || 0);
      if (!this.resolveTrend(parts)) return;
    }
    if (!this.panelAvailable(parts)) return;
    this.stack.push(parts);

    this.$("#veil").hidden = false;
    this.$("#scene").inert = true;
    if (["climateRoom", "floorPlot"].includes(parts[0])) return this.loadOverlay(parts);
    this.draw();
    if (parts[0] === "recent") this.loadActivity();
    if (parts[0] === "keyboard") this.$("#keys")?.focus({ preventScroll: true });
    if (parts[0] === "trend") return this.loadTrend(parts);
    if (parts[0] === "history") {
      await this.fetchHistory();
      if (this.stack.at(-1) === parts) this.draw(true);
    }
    if (parts[0] === "weather") {
      const eid = this.d.weather;
      const fetchRows = async (type, n) => {
        if (!eid) return [];
        try {
          const reply = await this.h.callWS({
            type: "call_service",
            domain: "weather",
            service: "get_forecasts",
            service_data: { type },
            target: { entity_id: eid },
            return_response: true,
          });
          return reply.response?.[eid]?.forecast?.slice(0, n) || [];
        } catch {
          return [];
        }
      };
      const [daily, hourly] = await Promise.all([fetchRows("daily", 7), fetchRows("hourly", 24)]);
      if (this.stack.at(-1) === parts) {
        this.forecast = { daily, hourly };
        this.draw(true);
      }
    }
  }

  /** Cancel dismissal animation and clear ephemeral confirmation state. */
  hide() {
    this.profileDraft = this.profileStatus = null;
    this.exit?.cancel();
    this.exit = null;
    this.stack = [];
    this.$("#scene").inert = false;
    this.$("#veil").hidden = true;
    this.$("#sheet").textContent = "";
    this.digits = "";
    this.keypad = false;
    this.failed = null;
    this.review = null;
    this.interruption = null;
  }

  /** HA actions always run as the caller. Refresh once after completion. */
  async service(name, data) {
    await this.h.callService("ensemble", name, data);
    await this.sync();
  }
}
