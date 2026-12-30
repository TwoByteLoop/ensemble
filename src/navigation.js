/*
 * The stage is the page behind any open menu. stage returns an HTML string. paint places that
 * string on screen and restores focus. go changes the page. Device updates can trigger paint
 * without changing pages.
 */
/** Compose the stage and dock. Keep the last room for Home. */
class Navigation {
  /**
   * Build the app groups that this account can see. The original index is the button address,
   * even after the entries move into alphabetical order.
   */
  appGroups(page, dashboard) {
    // Preserve each original index before filtering and sorting. The app button must still
    // point to the same entry in the server list.
    const menu = page.items
      .map((app, originalIndex) => ({ ...app, i: originalIndex }))
      .filter(
        (app) =>
          (!app.admin || dashboard.admin) &&
          app.sheet !== "setup" &&
          app.group !== "Management" &&
          !/^\/lovelace(?:\/|$)/.test(app.path),
      )
      .map((app) => ({
        ...app,
        group: ["active", "atmosphere"].includes(app.sheet)
          ? "Residence"
          : app.sheet === "calendar" || app.path
            ? "Lifestyle"
            : app.group || "Residence",
      }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    let body = joinMarkup(
      [...new Set(menu.map((app) => app.group))].sort(
        (a, b) => Number(b === "Residence") - Number(a === "Residence"),
      ),
      (group) =>
        '<div class="app-group">' +
        section(group) +
        '<div class="service-grid">' +
        joinMarkup(
          menu.filter((app) => (app.group || "Residence") === group),
          (app) =>
            renderButton(
              "app:" + app.i,
              disc(
                app.icon,
                app.sheet === "atmosphere"
                  ? "blue"
                  : app.sheet === "active" || app.icon === "star"
                    ? "gold"
                    : "",
                25,
              ) +
                renderLabel(app.name) +
                renderIcon(app.path ? "beyond" : "next", 17),
              "entry glass app-entry" + (app.path ? " app-link" : ""),
              app.path ? app.name + " · Open dashboard" : app.name,
            ),
        ) +
        "</div></div>",
    );
    // Backstage is a separate administrator shortcut. HA checks permissions again when an
    // action arrives.
    if (dashboard.admin)
      body += renderButton(
        "setup",
        renderIcon("backstage", 25) + "<b>Backstage</b>" + renderIcon("next", 17),
        "wide backstage",
      );
    return body;
  }

  /**
   * Build a utility page. Security follows the fixed alert order. The apps page substitutes the
   * grouped menu after checking account access.
   */
  utilityPage(pageId, page, dashboard) {
    let body = "";
    if (pageId === "security") {
      const order = ["smoke", "water", "occupancy", "garage", "doors", "windows"];
      body = joinMarkup(
        Object.entries(page.groups).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b)),
        ([category, ids]) =>
          this.tile(
            "security:" + category,
            groups[category]?.[0] || displayTitle(category),
            groups[category]?.[1],
            this.status(ids, category),
            ids.some((entityId) => this.level(entityId))
              ? ["door", "garage", "window"].includes(page.types[category])
                ? "blue"
                : page.types[category] === "occupancy"
                  ? "gold"
                  : "peach"
              : "",
          ),
      );
    } else
      body = joinMarkup(page.items, (app, originalIndex) =>
        this.tile(
          "app:" + originalIndex,
          app.name,
          app.icon,
          "",
          app.sheet === "active" ? "gold" : app.sheet === "climate" ? "blue" : "",
        ),
      );
    if (pageId === "apps") {
      body = this.appGroups(page, dashboard);
    } else {
      body =
        '<div class="service-grid security-grid">' +
        body +
        "</div>" +
        renderButton(
          "recent",
          renderIcon("activity", 22) +
            renderLabel("Recent Activity", this.latestActivity(page)) +
            renderIcon("next", 17),
          "recent-entry glass",
        );
    }
    return body;
  }
  /** Build page content from the current authorized snapshot. */
  stage(pageId) {
    const dashboard = this.d,
      page = dashboard.pages[pageId],
      layout = page.layout || { rooms: "directory", apps: "tools", security: "status" }[pageId],
      primary = !!page.area,
      firstRun = pageId === "apps" && dashboard.admin && dashboard.starter && !this.options?.preview;
    let meta = "",
      body = "";
    if (primary) {
      const playback = this.media(pageId),
        facts = this.facts(page);
      meta =
        '<p class="roomline">' +
        this.sceneNames(page).map(escapeHtml).join(" <i>·</i> ") +
        "</p>" +
        renderButton(
          "readings:" + pageId,
          facts || renderIcon("activity", 18) + " Room details",
          "readings",
          "Room details",
        );
      if (page.entertainment?.systems?.length)
        meta += '<div class="play-slot">' + this.systemCaption(pageId) + "</div>";
      else if (page.av) meta += '<div class="play-slot">' + this.caption(pageId, playback) + "</div>";
      body = this.controls(pageId);
    } else if (pageId === "rooms") {
      meta =
        '<span class="note">' +
        this.areas().length +
        " areas" +
        (this.physicalFloors()
          ? " · " + this.physicalFloors() + (this.physicalFloors() === 1 ? " floor" : " floors")
          : "") +
        "</span>";
      body = this.directory();
    } else {
      if (firstRun) meta = '<div class="rh-message">Every home has its own rhythm. Bring your lighting, entertainment, and comfort together in a dashboard composed around the way you live.<em>You’re the composer.</em></div>';
      body = firstRun ? this.rehearsalWelcome() : this.utilityPage(pageId, page, dashboard);
    }
    const nav =
      '<div class="pager">' +
      renderButton("step:-1", renderIcon("back", 17), "", "Previous screen") +
      '<span class="position" style="--page-count:' +
      dashboard.order.length +
      '" role="img" aria-label="Page ' +
      (dashboard.order.indexOf(pageId) + 1) +
      " of " +
      dashboard.order.length +
      '">' +
      joinMarkup(
        dashboard.order,
        (id) => '<i class="' + (id === pageId ? "current" : "") + '"></i>',
      ) +
      "</span>" +
      renderButton("step:1", renderIcon("next", 17), "", "Next screen") +
      "</div>";
    return (
      '<div class="slide layout-' +
      layout +
      " " +
      (firstRun ? "overture" : primary ? "primary" : pageId === "rooms" ? "overview" : "") +
      '"><div class="photo" style="background-image:var(--' +
      pageId +
      "-photo);--fx:" +
      (page.focus ?? 50) +
      "%;--fy:" +
      (page.focus_y ?? 50) +
      "%;--wide-y:" +
      (page.wide_y ?? page.focus_y ?? 50) +
      '%"></div><div class="wash"></div><div class="wrap"><main><div class="hero"><div class="eyebrow">' +
      escapeHtml(firstRun ? "Overture" : page.floor || "Whole home") +
      "</div><h1 " +
      (dashboard.appearance.title_size_px
        ? 'style="font-size:' + dashboard.appearance.title_size_px + 'px"'
        : "") +
      ">" +
      escapeHtml(firstRun ? "Welcome to Ensemble" : page.title) +
      "</h1>" +
      meta +
      (firstRun ? "" : nav) +
      '</div><div class="content">' +
      body +
      "</div></main></div></div>"
    );
  }

  /**
   * Replace the header and dock for this page. The active marker follows the destination.
   * Annotate the new buttons after their labels are in place.
   */
  paintNavigation(dashboard, warn, weather, pageId) {
    this.$("#head").innerHTML =
      renderButton(
        dashboard.showActive ? "active" : "",
        renderIcon("mark", 26) + (warn ? '<i class="alert"></i>' : "") + "<span>Ensemble</span>",
        "brand",
        "Ensemble · What’s On",
      ) +
      (dashboard.weather
        ? renderButton(
            "weather",
            escapeHtml(weather.temp) + renderIcon(weather.icon, 24),
            "weather",
            "Weather",
          )
        : "");
    this.$("#dock").innerHTML = joinMarkup(
      dashboard.dock
        .filter((id) =>
          id === "home"
            ? this.last && dashboard.order.includes(this.last)
            : dashboard.order.includes(id) && dashboard.pages[id],
        )
        .map((id) =>
          id === "home"
            ? [id, dashboard.homeIcon, dashboard.homeLabel]
            : [
                id,
                dashboard.pages[id].icon || id,
                dashboard.pages[id].short || dashboard.pages[id].title,
              ],
        ),
      ([id, iconName, title]) => {
        const home = id === "home";
        if (!(home ? this.last : dashboard.pages[id])) return "";
        return renderButton(
          home ? "home" : "go:" + id,
          renderIcon(iconName, 22, Boolean(home ? dashboard.pages[pageId].area : pageId === id)) +
            "<span>" +
            escapeHtml(title) +
            "</span>",
          (home ? dashboard.pages[pageId].area : pageId === id) ? "chosen" : "",
          title,
          false,
          home ? "nav" : "",
        );
      },
    );
    this.annotate(this.$("#dock"));
  }
  /** Refresh the stage and dock while retaining panel and focus state. */
  paint(direction = 0, swipe = null) {
    // A WebView can cancel the pointer before touchend. Keep the original
    // touch target attached during a state refresh until the finger lifts.
    if (this.d && ["keyboard", "remote"].includes(this.stack.at(-1)?.[0])) this.followSource();
    if (
      !this.d ||
      (!direction && (this.settling || this.lightTap)) ||
      this.g ||
      this.touch ||
      (this.shadowRoot.activeElement?.matches("input:focus:not([type=range]),select:focus") &&
        !direction)
    ) {
      this.needsPaint = true;
      return;
    }
    if (!swipe) this.needsPaint = false;
    else if (swipe.current.matches(".primary") && swipe.incoming.matches(".primary")) {
      // Neither the header nor the active Home item changes between rooms.
      return this.settleSlides(swipe, direction);
    }
    const pageId = this.page,
      dashboard = this.d,
      scene = this.$("#scene"),
      weather = this.weather(),
      warn =
        dashboard.admin &&
        (dashboard.error || dashboard.issues?.length || this.assignmentIssues().length);
    const owner =
      !direction && !this.stack.length
        ? this.shadowRoot.activeElement?.closest("#head,#dock,#scene")
        : null;
    const focus = this.rememberControl(owner);
    this.paintNavigation(dashboard, warn, weather, pageId);
    const old = scene.firstElementChild;
    if (swipe) {
      // Keep the exact DOM and scroll position previewed under the finger.
      this.settleSlides(swipe, direction);
      return;
    }
    this.finishSettle();
    // Replacing HTML also replaces the scrolling elements. Remember both directions so a state
    // refresh won't jump back to the start.
    const records = [".neighbors", ".wrap", "main", ".hero", ".content", ".results", ".chips"].map((c) => [
      c,
      this.$(c)?.scrollTop || 0,
      this.$(c)?.scrollLeft || 0,
    ]);
    scene.innerHTML = this.stage(pageId);
    if (!direction) {
      for (const [sel, scrollTop, scrollLeft] of records) {
        const element = this.$(sel);
        if (element) {
          element.scrollTop = scrollTop;
          element.scrollLeft = scrollLeft;
        }
      }
      this.recallControl(owner, focus);
    }
    this.annotate(scene);
    if (
      direction &&
      old?.matches(".slide") &&
      !matchMedia("(prefers-reduced-motion:reduce)").matches
    ) {
      const incoming = scene.firstElementChild;
      // A direct jump can skip several pages. Animate it on the same track.
      scene.append(old);
      this.settleSlides({ current: old, incoming, offset: 0, duration: 245 }, direction);
    } else this.prepareSlides();
    if (this.stack.length) this.draw(true);
  }

  // Only the authorized Apple TV focus sensor can initiate text entry.
  // The keyboard button works without a sensor on either platform.
  keyboardFocus(pageId) {
    const focusSensorId = this.d?.pages[pageId]?.av?.appleKeyboardFocus;
    return focusSensorId && this.avAvailable(focusSensorId) ? this.state(focusSensorId) : null;
  }

  // Explain whether the TV is ready for text and enable Send only while the current target
  // supports it.
  keyboardStatus() {
    const panel = this.stack.at(-1);
    if (panel?.[0] !== "keyboard") return;
    const [, pageId, player] = panel;
    const state = player === "apple" ? this.keyboardFocus(pageId) : null;
    if (panel.lastFocus !== state) {
      panel.lastFocus = state;
      panel.error = null;
    }
    const target = this.source(pageId, player);
    const status = this.$("#keyboardStatus");
    if (!status) return;
    const message = panel.sending
      ? "Sending…"
      : panel.error ||
        (state === "on"
          ? "Apple TV is ready. Tap the box to enter a search. Avoid passwords."
          : "Select a search field on " + target + " first. Use this for searches only.");
    if (status.textContent !== message) status.textContent = message;
    this.$('#sheet [data-a^="send:"]').disabled =
      !!panel.sending || state === "off" || !this.canKey(pageId, player, "keyboard");
  }

  // Follow source changes only in an already open remote or keyboard.
  followSource() {
    const top = this.stack.at(-1);
    if (!top) return;
    const [kind, pageId, arg] = top;
    if (!["remote", "keyboard"].includes(kind)) return;
    if (!this.d.pages[pageId]?.av) return this.hide();
    const playback = this.media(pageId);
    const equipment = this.d.pages[pageId].av,
      sleep = (id) => ["off", "standby"].includes(this.state(id));
    const confirmedOff =
      equipment.adapter === "lg"
        ? sleep(equipment.tv)
        : equipment.preferred.every((key) => sleep(equipment[key])) &&
          !["playing", "paused", "buffering"].includes(this.state(equipment.cast));
    if (!playback.dest && confirmedOff && !playback.pending) return this.hide();
    const focus = playback.dest === "apple" ? this.keyboardFocus(pageId) : null;
    if (kind === "keyboard") {
      const input = this.$("#keys");
      // A draft belongs to one player. If the source or its focus sensor changes, discard that
      // text before showing another remote.
      const revoked =
        playback.dest !== arg ||
        top.player !== equipment[arg] ||
        (top.focusSensor && top.focusSensor !== equipment.appleKeyboardFocus) ||
        !this.canKey(pageId, arg, "keyboard");
      if (revoked || (top.auto && focus === "off" && !input?.value && !top.sending)) {
        if (input) {
          input.value = "";
          input.blur();
        }
        this.stack.pop();
        if (!this.stack.length) return this.hide();
      } else {
        // Keep an unsent draft if the TV loses focus briefly.
        const parent = this.stack.at(-2);
        if (parent?.[0] === "remote" && focus) parent.focusSeen = focus === "on";
        this.keyboardStatus();
        return;
      }
    }
    const owner = this.stack.at(-1);
    if (owner?.[0] === "remote" && owner.src !== playback.dest) {
      this.$("#channel")?.blur();
      owner.src = playback.dest;
      owner.scroll = 0;
      this.keypad = false;
      this.digits = "";
      if (this.$(".body")) this.$(".body").scrollTop = 0;
      owner.focusSeen = false;
    }
    if (owner?.[0] !== "remote") return;
    if (focus === "off" || playback.dest !== "apple") owner.focusSeen = false;
    if (
      focus === "on" &&
      !owner.focusSeen &&
      !document.hidden &&
      !this.leftAt &&
      !this.exit &&
      this.canKey(pageId, "apple", "keyboard")
    ) {
      if (this.g || this.touch) {
        this.needsPaint = true;
        return;
      }
      // A dismissal or successful send consumes this focus interval. Only
      // another field acquisition may open the panel again in this Remote.
      owner.focusSeen = true;
      const keyboard = ["keyboard", pageId, "apple"];
      keyboard.auto = true;
      this.open(keyboard);
    }
  }

  /** Switch pages and keep the most recent room available to Home. */
  go(pageId, dir, swipe = null) {
    if (!this.d?.order.includes(pageId) || !this.d.pages[pageId]) return;
    if (!swipe && (this.g || this.touch || this.lightTap)) this.cancelInteraction();
    const control = this.shadowRoot.activeElement;
    const keyboard =
      control &&
      control.matches(":focus-visible") &&
      control.closest("#dock,.pager,[data-panel=nav]");
    const source = keyboard && control.dataset.a;
    const dock = control?.closest("#dock");
    this.hide();
    this.query = "";
    this.floor = "";
    this.request++;
    // The positions in the authorized page list determine the animation direction for a direct
    // jump.
    const currentIndex = this.d.order.indexOf(this.page),
      nextIndex = this.d.order.indexOf(pageId);
    if (this.d.pages[pageId].area) this.last = pageId;
    this.page = pageId;
    this.paint(currentIndex === nextIndex ? 0 : dir || Math.sign(nextIndex - currentIndex), swipe);
    if (source) {
      // Keyboard activation replaces the old DOM. Keep repeated arrow presses
      // on the new pager. Announce the destination after leaving the jump list.
      const target = dock
        ? this.$('#dock [data-a="' + CSS.escape(source) + '"]')
        : source.startsWith("step:")
          ? this.$('#scene .slide:not([inert]) .pager [data-a="' + CSS.escape(source) + '"]')
          : this.$("#scene .slide:not([inert]) h1");
      if (target && target.tagName === "H1") target.tabIndex = -1;
      target?.focus({ preventScroll: true });
    }
    if (pageId === "security") this.loadActivity();
  }
}
