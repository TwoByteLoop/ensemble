/*
 * A sheet is a menu displayed over the current page. Each entry in this.stack is an array like
 * ["lamp", "light.demo_panel"]. The first value tells describe what to show. Additional values
 * identify the item. Opening a child keeps the parent so Back can restore it.
 */
/** Render and maintain the nested sheet stack. */
class Sheets {
  /** Discard an invalid branch before paint. Parent panels retain focus and scroll. */
  reconcilePanels() {
    // Find the first menu that has lost its data. All menus opened from it depend on that
    // missing parent too.
    const cut = this.stack.findIndex((panel) => !this.panelAvailable(panel));
    if (cut < 0) return;
    const removed = this.stack.splice(cut);
    if (removed.some(([kind]) => kind === "weather" || kind === "weatherPlace")) this.stopWeatherUpdates();
    this.plot = null;
    this.plotRequest++;
    this.review = this.approval = null;
    if (removed.some(([type]) => type === "profileReview")) this.profileDraft = null;
    if (!this.stack.length) this.hide();
  }

  /** A page can remain visible after losing just one group, source or reading. */
  panelAvailable(panel) {
    // Unpacking an array assigns names to its positions. The same key can mean a room, sensor
    // group or device depending on kind.
    const [kind, key, argument] = panel;
    const dashboard = this.d;
    const page = dashboard.pages[key];
    const apps = dashboard.pages.apps;
    switch (kind) {
      case "systemPick":
      case "systemChannels":
      case "systemRemote":
        return !!this.sceneSystem(key, argument);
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
        return Array.isArray(dashboard.pages.security?.groups?.[key]);
      case "recent":
        return !!dashboard.pages.security;
      case "climate":
        return !!apps?.climate?.length;
      case "air":
        return !!apps?.air && Object.keys(apps.air).length > 0;
      case "weatherPlace":
      case "weather":
        return !!dashboard.weather;
      case "roomOffline":
        return this.areas().includes(decodeURIComponent(key));
      case "readingInfo":
        return this.activityReadings().rows.has(decodeURIComponent(key));
      case "active":
        return dashboard.showActive;
      case "review":
        return dashboard.controls && !!this.review;
      case "via":
        return !!dashboard.catalog[argument] && !!page?.av?.destinations?.[argument]?.length;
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
        return dashboard.admin && !!page?.av;
      case "assign":
      case "approve":
        return dashboard.admin && !!page && !!dashboard.review?.[key];
      case "rehearsal":
      case "studio":
      case "profiles":
      case "history":
      case "setup":
        return dashboard.admin;
      case "profileReview":
        return dashboard.admin && !!this.profileDraft;
      case "lamp":
        return dashboard.devices[key]?.kind === "light" && !dashboard.devices[key].hidden;
      case "lightZone":
        return (
          !!page?.lighting &&
          sceneLights.members(page, decodeURIComponent(argument)).some(
            (id) => dashboard.devices[id]?.kind === "light" && !dashboard.devices[id].hidden,
          )
        );
      case "destination":
      case "lights":
        return !!page?.area;
      case "readings":
        return !!page?.readings;
      case "room":
        return (
          dashboard.directory?.[key] ||
          Object.values(dashboard.devices).some((x) => x.area === key) ||
          dashboard.order.some((id) => dashboard.pages[id].area === key)
        );
      default:
        return true;
    }
  }

  /** @param {string[]} panel Ordered panel kind, page or group, and optional argument. */
  describe(panel) {
    const [kind] = panel;
    if (["systemPick", "systemRemote", "systemChannels"].includes(kind)) return this.systemView(panel);
    if (kind === "rehearsal" && this.d.admin) return this.rehearsalView(panel);
    if (kind === "studio" && this.d.admin) return this.studioView();
    if (["nav", "room", "destination", "lights", "readings", "lamp", "lightZone"].includes(kind))
      return this.navigationPanelView(panel) ?? this.unavailable();
    if (kind === "playingInfo") {
      const playback = this.media(panel[1]);
      return [
        "Now Playing",
        '<div class="full-title">' +
          this.mediaIcon(playback) +
          "<strong>" +
          escapeHtml(
            playback.pending ? playback.status : playback.title || playback.app || playback.name,
          ) +
          "</strong>" +
          escapeHtml(
            [playback.context, playback.playing ? "Playing" : playback.paused ? "Paused" : ""]
              .filter(Boolean)
              .join(" · "),
          ) +
          "</div>",
      ];
    }
    if (["pick", "via", "sources", "remote", "keyboard", "confirm", "recovery"].includes(kind))
      return this.entertainmentPanelView(panel) ?? this.unavailable();
    if (["readingInfo", "roomOffline"].includes(kind)) return this.readingPanel(panel);
    if (["review", "active", "recent", "security"].includes(kind))
      return this.householdPanelView(panel) ?? this.unavailable();
    if (["calendar", "atmosphere", "climateRoom", "floorPlot", "airRoom"].includes(kind))
      return this.housePanel(panel);
    if (kind === "weatherPlace") return this.weatherPicker(panel);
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
    return ["Ensemble", helpText("Unavailable")];
  }

  /** Navigation and scene controls. */
  navigationPanelView([kind, targetKey, argument]) {
    const dashboard = this.d;
    const page = dashboard.pages[targetKey];
    switch (kind) {
      case "nav":
        return [
          "Quick Navigation",
          '<div class="jump-utilities">' +
            joinMarkup(
              dashboard.order.filter(
                (pageId) =>
                  ["rooms", "apps", "security"].includes(pageId) &&
                  dashboard.pages[pageId] &&
                  !dashboard.pages[pageId].area,
              ),
              (id) =>
                renderButton(
                  "go:" + id,
                  renderIcon(dashboard.pages[id].icon || id, 22) +
                    renderLabel(
                      dashboard.pages[id].title,
                      { rooms: "Directory", apps: "Services", security: "Status" }[id],
                    ) +
                    (this.page === id ? renderIcon("check", 19) : ""),
                  "jump-utility" + (this.page === id ? " selected" : ""),
                ),
            ) +
            '</div><hr class="jump-divider"><div class="jump-grid">' +
            joinMarkup(
              dashboard.order.filter((id) => dashboard.pages[id].area),
              (id) => {
                const destinationPage = dashboard.pages[id];
                return renderButton(
                  "go:" + id,
                  '<span class="jump-thumb" style="background-image:var(--' +
                    id +
                    '-photo)">' +
                    renderIcon(destinationPage.icon) +
                    "</span>" +
                    renderLabel(
                      destinationPage.title,
                      this.sceneNames(destinationPage).join(" · "),
                    ) +
                    (id === this.page ? renderIcon("check", 19) : ""),
                  "jump-card " + (id === this.page ? "selected" : ""),
                );
              },
            ) +
            "</div>",
        ];
      case "room": {
        return [this.label(targetKey), this.roomPanel(targetKey)];
      }
      case "destination":
        return [page.title, this.destination(targetKey)];
      case "lamp": {
        const details = this.lightDetails(targetKey);
        // Only a scene drawer supplies a local name. All Rooms retains the HA label.
        const from = this.stack.filter(parts => parts[0] !== "lamp").at(-1);
        if (from && ["lights", "lightZone", "destination"].includes(from[0])) {
          const spec = dashboard.pages[from[1]]?.composition;
          const zone = spec?.lightZones?.find(z => z.ids.length === 1 && z.ids[0] === targetKey);
          details[0] = zone?.name || spec?.controlNames?.[targetKey] || details[0];
        }
        return details;
      }
      case "lightZone": {
        const key = decodeURIComponent(argument);
        const zone = sceneLights.zone(page, key);
        const members = new Set(sceneLights.members(page, key));
        const ids = this.visibleLights(page).filter(id => members.has(id));
        return [zone?.name || key, this.devices(ids, sceneLights.names(page))];
      }
      case "lights":
        return ["Lights", this.lights(targetKey)];
      case "readings":
        return [
          page.title,
          list(
            joinMarkup(Object.entries(page.readings), ([name, id]) =>
              line("activity", displayTitle(name), this.value(id)),
            ),
          ) +
            buttonRow(
              renderButton("lights:" + targetKey, "Lights", "task") +
                renderButton("room:" + page.area, "Room controls", "task"),
            ),
        ];
    }
  }

  /** Entertainment, source recovery and keyboard. */
  entertainmentPanelView([kind, targetKey, argument]) {
    const dashboard = this.d;
    const page = dashboard.pages[targetKey];
    switch (kind) {
      case "pick":
        return ["Entertainment", this.picker(targetKey)];
      case "via":
        return [
          dashboard.catalog[argument][0],
          list(
            joinMarkup(this.players(targetKey, argument), (player) =>
              line(
                this.deviceGlyph(player),
                sources[player],
                this.state(page.av[player]) || "Unavailable",
                "start:" + targetKey + ":" + argument + ":" + player,
              ),
            ),
          ),
        ];
      case "sources":
        return ["Devices", this.equipment(targetKey)];
      case "remote":
        return [this.media(targetKey).name || "Entertainment", this.remote(targetKey)];
      case "keyboard":
        return [
          "Keyboard",
          '<label class="finder"><input type="text" id="keys" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="send" maxlength="70" placeholder="Search on TV" aria-label="Search on TV" aria-describedby="keyboardStatus"></label>' +
            renderButton(
              "send:" + targetKey + ":" + argument,
              "Send to " + this.source(targetKey, argument),
              "wide",
              "Send to " + this.source(targetKey, argument),
              !this.canKey(targetKey, argument, "keyboard"),
            ) +
            '<p id="keyboardStatus" class="help" role="status"></p>',
        ];
      case "confirm":
        return this.confirmAV(this.stack.at(-1).intent);
      case "recovery": {
        const shutdown = this.failed === "off:" + targetKey;
        return [
          shutdown ? "Power off unconfirmed" : "Entertainment",
          helpText(
            shutdown
              ? "Check the TV and players in Devices. The last playback title may be out of date."
              : "The activity did not finish. Check the selected player and TV input.",
          ) +
            buttonRow(
              renderButton("again:" + targetKey, "Retry", "task") +
                renderButton("sources:" + targetKey, "Devices", "task"),
            ),
        ];
      }
    }
  }

  /** Active devices, recent activity and security groups. */
  householdPanelView(panel) {
    const [kind, targetKey] = panel;
    const dashboard = this.d;
    const sec = dashboard.pages.security;
    switch (kind) {
      case "review":
        return [
          "Turn off these lights?",
          list(
            joinMarkup(this.review, (id) =>
              line(
                "bulb",
                dashboard.devices[id]?.name || "Unavailable",
                dashboard.devices[id]?.room || "",
              ),
            ),
          ) +
            buttonRow(
              renderButton("back", "Cancel", "task") +
                renderButton(
                  "approvedLights",
                  "Turn off listed lights",
                  "task",
                  "Confirm listed lights",
                  this.offBusy,
                ),
            ),
        ];
      case "active":
        if (!dashboard.showActive) break;
        return ["What’s On", this.active(panel)];
      case "recent":
        return this.recentPanel(targetKey || "all");
      case "security":
        return [groups[targetKey]?.[0] || displayTitle(targetKey), this.sensorView(sec, targetKey)];
    }
  }

  /** Climate, weather and air quality. */
  environmentPanelView([kind, targetKey, argument]) {
    const dashboard = this.d;
    const app = dashboard.pages.apps;
    switch (kind) {
      case "climate":
        return ["Climate", this.climateView(app)];
      case "trend":
        return this.trendView(targetKey, argument);
      case "air":
        return [
          "Air Quality",
          joinMarkup(
            Object.entries(app.air),
            ([room, vals], i) =>
              section(room) +
              list(
                joinMarkup(Object.entries(vals), ([readingName, readingValue], index) =>
                  line(
                    "wind",
                    readingName.toUpperCase(),
                    this.value(readingValue),
                    "trend:air:" + i + ":" + index,
                  ),
                ),
              ),
          ),
        ];
      case "weather":
        return ["Weather", this.forecastView()];
    }
  }

  /** Live TV station management. */
  stationsPanelView([kind, targetKey, argument]) {
    const dashboard = this.d;
    const page = dashboard.pages[targetKey];
    switch (kind) {
      case "stations":
        if (dashboard.admin && page?.av?.ports?.live) {
          const rows = page.av.favorites || [];
          return [
            "Live TV favorites",
            helpText(
              "These favorites are shared with the household. Saving a number leaves the current channel alone.",
            ) +
              '<div class="favForm"><div class="finder"><input type="text" aria-label="Channel number" id="stationNumber" maxlength="8" placeholder="Channel · 2-1" value="' +
              escapeHtml(this.channelDraft || "") +
              '"></div>' +
              '<div class="finder"><input type="text" aria-label="Station name" id="stationName" maxlength="32" placeholder="Station name (optional)" value="' +
              escapeHtml(this.nameDraft || "") +
              '"></div>' +
              renderButton("saveStation:" + targetKey, "Save favorite", "wide") +
              "</div>" +
              (rows.length
                ? section("Saved stations") +
                  list(
                    joinMarkup(rows, (station) =>
                      line(
                        "tv",
                        station.name,
                        station.number,
                        "editStation:" + targetKey + ":" + station.number,
                      ),
                    ),
                  )
                : "") +
              (page.av.channels.length
                ? section("From scene settings") +
                  list(
                    joinMarkup(page.av.channels, (station) =>
                      line("tv", station.name, station.number),
                    ),
                  )
                : ""),
          ];
        }
        break;
      case "station":
        if (dashboard.admin && page?.av) {
          const row = page.av.favorites?.find((station) => station.number === argument);
          if (!row) return ["Live TV", helpText("Favorite removed.")];
          return [
            row.name,
            helpText("Channel " + row.number) +
              renderButton("renameStation:" + targetKey + ":" + argument, "Edit name", "wide") +
              renderButton(
                "removeStation:" + targetKey + ":" + argument,
                "Remove favorite",
                "wide",
              ),
          ];
        }
        break;
    }
  }

  /** Label review and profile import. */
  profilePanelView([kind, targetKey, argument]) {
    const dashboard = this.d;
    const page = dashboard.pages[targetKey];
    switch (kind) {
      case "assign":
        if (dashboard.admin && dashboard.review?.[targetKey])
          return [page.title, this.assignments(targetKey)];
        break;
      case "approve":
        if (dashboard.admin && this.approval?.room === targetKey) {
          const approved = this.approval.entities;
          return [
            "Confirm labels",
            helpText(
              "Add the " +
                dashboard.label +
                " label to these controls in Home Assistant. Ensemble will create the label if needed. Users with household access will be able to operate them.",
            ) +
              '<div class="assignments">' +
              list(joinMarkup(approved, (id) => line(id.startsWith("fan.") ? "fan" : "bulb", id))) +
              "</div>" +
              renderButton(
                "apply:" + targetKey,
                "Apply " + escapeHtml(dashboard.label) + " label",
                "wide",
              ) +
              renderButton("back", "Cancel", "wide"),
          ];
        }
        break;
      case "profiles":
        if (dashboard.admin) return this.profilePanel();
        break;
      case "profileReview":
        if (dashboard.admin && this.profileDraft) return this.profileReview();
        break;
    }
  }

  /** Setup and execution history. */
  adminPanelView([kind, targetKey, argument]) {
    const dashboard = this.d;
    switch (kind) {
      case "setup":
        if (dashboard.admin) return ["Backstage", this.backstage()];
        break;
      case "history":
        if (dashboard.admin) return ["Execution History", this.historyView()];
        break;
    }
  }

  /**
   * Restore expanded sections on a redrawn panel. Move fixed controls outside the scrolling
   * area before measuring content and applying labels.
   */
  arrangePanel(dialog, kind, preserve, preview, known, opened) {
    for (const disclosure of dialog.querySelectorAll("details[data-run]")) {
      if (preserve && known.has(disclosure.dataset.run))
        disclosure.open = opened.has(disclosure.dataset.run);
      else if (!preserve && !preview && kind.disclosures?.has(disclosure.dataset.run))
        disclosure.open = kind.disclosures.get(disclosure.dataset.run);
    }
    // A fixed sibling keeps the last visible app separate from the action row.
    if (kind[0] === "pick" || kind[0] === "remote") {
      const footer = dialog.querySelector(".body > .av-controls");
      if (footer) dialog.append(footer);
    }
    // Keep filters outside the scrollport. A sticky transparent filter would
    // overlap timeline events and readings as they scroll toward the header.
    if (["atmosphere", "recent"].includes(kind[0])) {
      const tabs = dialog.querySelector(".body > .atmo-tabs");
      if (tabs) dialog.querySelector(".body").before(tabs);
      if (kind[0] === "atmosphere") this.fitFloors(dialog, kind, preserve);
    }
    this.annotate(dialog, kind);
    this.placeComparison();
  }

  /**
   * Keep the same room or sensor in view when rows above it change height. Use the measured
   * time labels to restore the horizontal forecast as well.
   */
  restorePanelScroll(body, anchor, roomAnchor, offset, scrollX) {
    if (anchor) {
      const current = body.querySelector(
        roomAnchor
          ? '[data-a="' + CSS.escape(anchor.dataset.a) + '"]'
          : '[data-sensor="' + CSS.escape(anchor.dataset.sensor) + '"]',
      );
      if (current) body.scrollTop += current.getBoundingClientRect().top - offset;
    }
    if (this.$(".hourly")) {
      const element = this.$(".hourly");
      // Fit a whole number of forecast columns using the real, localized time
      // labels. A larger system font can require fewer columns.
      const labels = [...element.querySelectorAll(".wx-hour > :first-child")];
      const widest = Math.max(58, ...labels.map((node) => node.getBoundingClientRect().width + 9));
      const count = Math.max(1, Math.min(5, Math.floor(element.clientWidth / widest)));
      element.style.setProperty("--hour-columns", count);
      element.scrollLeft = scrollX || 0;
      element.addEventListener("scroll", () => this.weatherScroll(), { passive: true });
      this.weatherScroll();
    }
  }
  // Keep the live toolbar (including focus and pointer targets) while Recorder
  // answers. A different route or set of measurements needs a fresh toolbar.
  updateHistory(dialog, title, subtitle, content, back) {
    const body = dialog.querySelector(".body");
    const current = body.querySelector(".history-content");
    if (
      !current ||
      dialog.querySelector("#sheetTitle").textContent !== title ||
      !!dialog.querySelector('.sheetTop [data-a="back"]') !== !!back
    )
      return false;
    const next = document.createElement("template");
    next.innerHTML = content;
    const replacement = next.content.querySelector(".history-content");
    if (!replacement) return false;
    const selector = ".atmo-tabs button,.chart-period button";
    const buttons = [...body.querySelectorAll(selector)];
    const options = next.content.querySelectorAll(selector);
    if (
      buttons.length !== options.length ||
      buttons.some((button, i) => button.dataset.a !== options[i].dataset.a)
    )
      return false;

    // The panel grows from the bottom. Keep its current height even if a
    // metric has fewer rooms. A resize or a different panel releases it.
    if (!dialog.style.height) dialog.style.height = dialog.getBoundingClientRect().height + "px";
    const context = dialog.querySelector(".av-heading small");
    if (context.textContent !== subtitle) context.textContent = subtitle;
    buttons.forEach((button, i) => {
      const selected = options[i].classList.contains("selected");
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    const date = body.querySelector(".chart-date");
    const newDate = next.content.querySelector(".chart-date");
    const button = date.querySelector("button");
    const label = newDate.querySelector("button");
    if (button.textContent !== label.textContent) {
      button.replaceChildren(...label.childNodes);
      button.setAttribute("aria-label", label.getAttribute("aria-label"));
    }
    date.querySelector("span").textContent = newDate.querySelector("span").textContent;
    current.replaceWith(replacement);
    return true;
  }

  // Retain scroll position and expanded history rows during background updates.
  draw(preserve = false, preview = null) {
    // A draft lives only in the input. Keep that node when an unrelated HA
    // update arrives while the text field is blurred or a send is pending.
    if (!preview && preserve && this.stack.at(-1)?.[0] === "keyboard" && this.$("#keys"))
      return this.keyboardStatus();
    // The title and content come from the same panel description. Only this sheet changes when
    // the user opens a child.
    const dialog = this.$("#sheet"),
      kind = preview || this.stack.at(-1),
      [title, content, context] = this.describe(kind);
    const updating =
      !preview &&
      kind.chart &&
      !kind.editDate &&
      dialog.dataset.panel === kind[0] &&
      dialog.querySelector(".history-content");
    if (updating) preserve = true;
    let scrollTop = preserve ? this.$(".body")?.scrollTop || 0 : kind.scroll || 0;
    // Preserve the first in-view record when an alert is inserted above it.
    const roomAnchor = kind[0] === "active";
    const anchor =
      preserve && scrollTop > 0 && (roomAnchor || ["security", "recent"].includes(kind[0]))
        ? [...dialog.querySelectorAll(roomAnchor ? ".active-heading" : "[data-sensor]")].find(
            (node) =>
              node.getBoundingClientRect().bottom >
              this.$(".body").getBoundingClientRect().top + 55,
          )
        : null;
    const offset = anchor?.getBoundingClientRect().top;
    const known = new Set([...dialog.querySelectorAll("details")].map((x) => x.dataset.run));
    const opened = new Set([...dialog.querySelectorAll("details[open]")].map((x) => x.dataset.run));
    const back =
      this.stack.length > 1 || kind.editDate
        ? renderButton("back", renderIcon("back", 22), "round", "Back")
        : "";
    const handle = '<div class="grab"><i></i></div>',
      nav = kind[0] === "nav";
    const room = this.d.pages[kind[1]];
    const avContext = ["pick", "sources", "remote", "confirm"].includes(kind[0]) && room?.av;
    const status = avContext && kind[0] === "pick" ? this.media(kind[1]) : null;
    const subtitle = avContext
      ? [room.title, status?.dest && !status.pending && status.name + " active"]
          .filter(Boolean)
          .join(" · ")
      : context || "";
    this.$("#veil").classList.toggle("from-top", nav);
    const scrollX = preserve ? this.$(".hourly")?.scrollLeft : 0;
    // Refreshing the sheet replaces its buttons. Keep keyboard events inside the
    // card when the focused action survives, even after an asynchronous HA reply.
    const focus = preserve ? this.rememberControl(dialog) : kind.returnFocus;
    const sideY = (preserve ? this.$(".companion")?.scrollTop : null) ?? kind.sideY ?? 0;
    dialog.dataset.panel = kind[0];
    this.$(".companion")?.remove();
    if (!updating || !this.updateHistory(dialog, title, subtitle, content, back)) {
      dialog.style.removeProperty("height");
      this.releaseChartBody();
      dialog.innerHTML =
        (nav ? "" : handle) +
        '<div class="sheetTop">' +
        back +
        (kind[0] === "weather"
          ? '<div class="wx-heading">'
          : subtitle
            ? '<div class="av-heading">'
            : "") +
        '<h2 id="sheetTitle">' +
        escapeHtml(title) +
        "</h2>" +
        (kind[0] === "weather"
          ? this.weatherLocationView() + "</div>"
          : subtitle
            ? "<small>" + escapeHtml(subtitle) + "</small></div>"
            : "") +
        renderButton("dismiss", renderIcon("close", 22), "round", "Close") +
        '</div><div class="body">' +
        content +
        "</div>" +
        (nav ? handle : "");
    }
    // Restore both expanded and collapsed groups before measuring the scroll target.
    this.arrangePanel(dialog, kind, preserve, preview, known, opened);
    if (!preview && kind.chart) this.syncInspector(kind);
    const body = this.$(".body");
    if (kind[0] === "weatherPlace" && !preview) this.bindWeatherPicker(body, kind);
    if (kind[0] === "calendar" && !this.options?.preview) this.attachCalendar(body);
    if (kind[0] === "rehearsal" && !preview) this.bindNotes(kind.pilot);
    body.classList.toggle("scrollable", body.scrollHeight > body.clientHeight + 1);
    if (this.$(".companion")) this.$(".companion").scrollTop = sideY;
    body.scrollTop = scrollTop;
    this.restorePanelScroll(body, anchor, roomAnchor, offset, scrollX);
    if (kind[0] === "lights" || kind[0] === "destination") sceneLights.sticky(body);
    if (preview) return;
    if (focus) this.recallControl(dialog, focus);
    else if (!preserve) dialog.focus({ preventScroll: true });
  }

  /** Accept administrative history only from the current connection. */
  async fetchHistory() {
    const epoch = this.epoch;
    const panel = this.stack.at(-1);
    // Opening History and a live refresh can both ask for the same list.
    // Only the newest request for this exact panel may replace its rows.
    const request = ++this.historyRequest;
    const current = () =>
      this.epoch === epoch &&
      this.d?.admin &&
      this.stack.at(-1) === panel &&
      this.historyRequest === request;
    try {
      const history = await this.h.callWS({ type: "ensemble/history" });
      if (current()) this.history = history;
    } catch {
      if (current()) this.say("Could not read history.");
    }
  }

  /**
   * Save the current panel’s scroll positions, keyboard focus and expanded rows before covering
   * it. Return its entry so the next panel can inherit the right history.
   */
  rememberPanel(parts) {
    if (this.stack.length) {
      // The index -1 means the last entry. Capture what the user was looking at before replacing
      // its contents.
      const parent = this.stack.at(-1);
      parent.scroll = this.$(".body")?.scrollTop;
      parent.sideY = this.$(".companion")?.scrollTop ?? parent.sideY;
      parent.returnFocus = this.rememberControl(this.$("#sheet"));
      parent.disclosures = new Map(
        [...this.$("#sheet").querySelectorAll("details[data-run]")].map((disclosure) => [
          disclosure.dataset.run,
          disclosure.open,
        ]),
      );
    }
    const prior = this.stack.at(-1);
    if (prior?.[0] === "atmosphere") {
      prior.folds ??= new Map();
      prior.folds.set(
        prior[1] || "climate",
        new Map(
          [...this.$(".body").querySelectorAll("details")].map((disclosure) => [
            disclosure.dataset.run,
            disclosure.open,
          ]),
        ),
      );
      if (parts[0] === "atmosphere") parts.folds = prior.folds;
    }
    // Switching a filter replaces its menu. Otherwise Back would have to step through every
    // previous filter.
    if (prior?.[0] === parts[0] && !(parts[0] === "climateRoom" && !prior[2] && parts[2])) {
      this.stack.pop();
      if (["recent", "atmosphere"].includes(parts[0])) {
        const first = parts[0] === "recent" ? "all" : "climate";
        if (parts[0] === "recent") {
          parts.groups = prior.groups || new Map();
          parts.groups.set(prior[1] || first, prior.disclosures);
          parts.disclosures = parts.groups.get(parts[1] || first);
        }
        parts.positions = prior.positions || new Map();
        parts.positions.set(prior[1] || first, prior.scroll);
        parts.scroll = parts.positions.get(parts[1] || first) || 0;
      }
      if (prior[1] === parts[1]) {
        parts.hours = prior.hours;
        parts.dates = prior.dates;
        parts.outside = prior.outside;
        if (parts[0] === "floorPlot")
          parts.selectedArea =
            prior.selectedArea ?? prior.chart?.indoor[prior.chart.selected]?.areas[0];
        if (prior.inspected != null) parts.inspected = prior.inspected;
      }
    }
    return prior;
  }
  /** Push a panel and start any panel-specific data request after first paint. */
  async open(parts) {
    this.clearLightTap();
    if (Object.keys(this.starting).length) this.request++;
    const prior = this.rememberPanel(parts);
    if (["remote", "pick", "sources"].includes(parts[0])) {
      const existingIndex = this.stack.findIndex(
        (existingPanel) => existingPanel[0] === parts[0] && existingPanel[1] === parts[1],
      );
      if (existingIndex !== -1) this.stack.splice(existingIndex);
      if (parts[0] === "remote") {
        parts.src = this.media(parts[1]).dest;
        this.keypad = false;
        this.digits = "";
      }
    }
    if (parts[0] === "weather" || prior?.[0] === "weather") this.stopWeatherUpdates();
    if (parts[0] === "weather") this.forecast = null;
    if (parts[0] === "trend") {
      this.plot = null;
      this.chartIndex = Number(parts[3] || 0);
      if (!this.resolveTrend(parts)) return;
    }
    if (!this.panelAvailable(parts)) return;
    if (!this.stack.length) {
      // Save a logical trigger, not a DOM node that HA updates can replace.
      const active = this.shadowRoot.activeElement;
      const owner = active?.matches(":focus-visible") && active.closest("#scene,#head,#dock");
      parts.origin =
        prior?.origin ||
        (owner && {
          owner: owner.id,
          page: this.page,
          control: this.rememberControl(owner),
        });
    }
    this.stack.push(parts);

    this.$("#veil").hidden = false;
    this.$("#scene").inert = true;
    if (parts[0] === "floorPlot" || (parts[0] === "climateRoom" && parts[2]))
      return this.loadOverlay(parts);
    this.draw();
    if (["recent", "security"].includes(parts[0])) this.loadActivity();
    if (parts[0] === "remote" && parts.src === "apple" && this.keyboardFocus(parts[1]) === "on")
      this.followSource();
    if (parts[0] === "keyboard") {
      const equipment = this.d.pages[parts[1]].av;
      parts.player = equipment[parts[2]];
      parts.focusSensor = parts[2] === "apple" ? equipment.appleKeyboardFocus : null;
      this.keyboardStatus();
      this.$("#keys")?.focus({ preventScroll: true });
    }
    if (parts[0] === "trend") return this.loadTrend(parts);
    if (parts[0] === "history") {
      await this.fetchHistory();
      if (this.stack.at(-1) === parts) this.draw(true);
    }
    if (parts[0] === "weather") {
      const eid = this.d.weather;
      this.startWeatherUpdates(parts);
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
      // Both forecast requests can run at once. Promise.all returns results in request order
      // even if the hourly data arrives first.
      const [daily, hourly] = await Promise.all([fetchRows("daily", 7), fetchRows("hourly", 24)]);
      if (this.stack.includes(parts) && this.d?.weather === eid) {
        this.forecast = { daily, hourly };
        if (this.stack.at(-1) === parts) this.draw(true);
      }
    }
  }

  // Some Chromium builds keep the detached body of a chart sheet alive.
  // Empty it while still attached, before replacing the parent or hiding it.
  releaseChartBody() {
    const body = this.$("#sheet .body");
    if (body?.querySelector(".chartArea")) body.replaceChildren();
  }

  /** Cancel dismissal animation and clear ephemeral confirmation state. */
  hide(restoreFocus = false) {
    this.stopWeatherUpdates();
    this.pendingWeatherLabel = null;
    this.clearLightTap();
    const origin = restoreFocus && this.stack[0]?.origin;
    this.studio = null;
    this.expanded = new Set();
    this.profileDraft = this.profileStatus = null;
    this.exit?.cancel();
    this.exit = null;
    this.stack = [];
    this.$("#scene").inert = false;
    this.releaseChartBody();
    this.$("#veil").hidden = true;
    this.$(".companion")?.remove();
    this.graphAnchor = null;
    this.noteCleanup?.();
    this.$("#sheet").style.removeProperty("height");
    this.$("#sheet").classList.remove("comparison");
    this.$("#sheet").textContent = "";
    this.digits = "";
    this.keypad = false;
    this.failed = null;
    this.review = null;
    this.interruption = null;
    dashboardRefresh.check();
    if (origin && origin.page === this.page)
      this.recallControl(this.$("#" + origin.owner), origin.control);
  }

  /** HA actions always run as the caller. Refresh once after completion. */
  async service(name, data) {
    // Wait until HA accepts or rejects the action. The following snapshot includes server
    // decisions that a local button cannot predict.
    await this.h.callService("ensemble", name, data);
    await this.sync();
  }
}
