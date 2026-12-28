/** Compose the stage and dock. Keep the last room for Home. */
class Navigation {
  /** Build page content from the current authorized snapshot. */
  stage(k) {
    const d = this.d,
      p = d.pages[k],
      layout = p.layout || { rooms: "directory", apps: "tools", security: "status" }[k],
      primary = !!p.area;
    let meta = "",
      body = "";
    if (primary) {
      const m = this.media(k),
        facts = this.facts(p);
      meta =
        '<p class="roomline">' +
        this.sceneNames(p).map(esc).join(" <i>·</i> ") +
        "</p>" +
        B(
          "readings:" + k,
          facts || I("activity", 18) + " Room details",
          "readings",
          "Room details",
        );
      if (p.av) meta += '<div class="play-slot">' + this.caption(k, m) + "</div>";
      body = this.controls(k);
    } else if (k === "rooms") {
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
      if (k === "security") {
        const order = ["smoke", "water", "occupancy", "garage", "doors", "windows"];
        body = join(
          Object.entries(p.groups).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b)),
          ([g, ids]) =>
            this.tile(
              "security:" + g,
              groups[g]?.[0] || cap(g),
              groups[g]?.[1],
              this.status(ids, g),
              ids.some((x) => this.level(x))
                ? ["door", "garage", "window"].includes(p.types[g])
                  ? "blue"
                  : p.types[g] === "occupancy"
                    ? "gold"
                    : "peach"
                : "",
            ),
        );
      } else
        body = join(p.items, (x, i) =>
          this.tile(
            "app:" + i,
            x.name,
            x.icon,
            "",
            x.sheet === "active" ? "gold" : x.sheet === "climate" ? "blue" : "",
          ),
        );
      if (k === "apps") {
        const menu = p.items
          .map((x, i) => ({ ...x, i }))
          .filter(
            (x) =>
              (!x.admin || d.admin) &&
              x.sheet !== "setup" &&
              x.group !== "Management" &&
              !/^\/lovelace(?:\/|$)/.test(x.path),
          )
          .map((x) => ({
            ...x,
            group: ["active", "atmosphere"].includes(x.sheet)
              ? "Residence"
              : x.sheet === "calendar" || x.path
                ? "Lifestyle"
                : x.group || "Residence",
          }))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
        body = join(
          [...new Set(menu.map((x) => x.group))].sort(
            (a, b) => Number(b === "Residence") - Number(a === "Residence"),
          ),
          (group) =>
            '<div class="app-group">' +
            section(group) +
            '<div class="service-grid">' +
            join(
              menu.filter((x) => (x.group || "Residence") === group),
              (x) =>
                B(
                  "app:" + x.i,
                  disc(
                    x.icon,
                    x.sheet === "atmosphere"
                      ? "blue"
                      : x.sheet === "active" || x.icon === "star"
                        ? "gold"
                        : "",
                    25,
                  ) +
                    txt(x.name) +
                    I(x.path ? "beyond" : "next", 17),
                  "entry glass app-entry" + (x.path ? " app-link" : ""),
                  x.path ? x.name + " · Open dashboard" : x.name,
                ),
            ) +
            "</div></div>",
        );
        if (d.admin)
          body += B(
            "setup",
            I("backstage", 25) + "<b>Backstage</b>" + I("next", 17),
            "wide backstage",
          );
      } else {
        body =
          '<div class="service-grid security-grid">' +
          body +
          "</div>" +
          B(
            "recent",
            I("activity", 22) + txt("Recent Activity", this.latestActivity(p)) + I("next", 17),
            "recent-entry glass",
          );
      }
    }
    const nav =
      '<div class="pager">' +
      B("step:-1", I("back", 17), "", "Previous screen") +
      '<span class="position" style="--page-count:' +
      d.order.length +
      '" role="img" aria-label="Page ' +
      (d.order.indexOf(k) + 1) +
      " of " +
      d.order.length +
      '">' +
      join(d.order, (id) => '<i class="' + (id === k ? "current" : "") + '"></i>') +
      "</span>" +
      B("step:1", I("next", 17), "", "Next screen") +
      "</div>";
    return (
      '<div class="slide layout-' +
      layout +
      " " +
      (primary ? "primary" : k === "rooms" ? "overview" : "") +
      '"><div class="photo" style="background-image:var(--' +
      k +
      "-photo);--fx:" +
      (p.focus ?? 50) +
      "%;--fy:" +
      (p.focus_y ?? 50) +
      "%;--wide-y:" +
      (p.wide_y ?? p.focus_y ?? 50) +
      '%"></div><div class="wash"></div><div class="wrap"><main><div class="hero"><div class="eyebrow">' +
      esc(p.floor || "Whole home") +
      "</div><h1 " +
      (d.appearance.title_size_px ? 'style="font-size:' + d.appearance.title_size_px + 'px"' : "") +
      ">" +
      esc(p.title) +
      "</h1>" +
      meta +
      nav +
      '</div><div class="content">' +
      body +
      "</div></main></div></div>"
    );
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
    const k = this.page,
      d = this.d,
      scene = this.$("#scene"),
      w = this.weather(),
      warn = d.admin && (d.error || d.issues?.length || this.assignmentIssues().length);
    const owner =
      !direction && !this.stack.length
        ? this.shadowRoot.activeElement?.closest("#head,#dock,#scene")
        : null;
    const focus = this.rememberControl(owner);
    this.$("#head").innerHTML =
      B(
        d.showActive ? "active" : "",
        I("mark", 26) + (warn ? '<i class="alert"></i>' : "") + "<span>Ensemble</span>",
        "brand",
        "Ensemble · What’s On",
      ) + (d.weather ? B("weather", esc(w.temp) + I(w.icon, 24), "weather", "Weather") : "");
    this.$("#dock").innerHTML = join(
      d.dock
        .filter((id) =>
          id === "home"
            ? this.last && d.order.includes(this.last)
            : d.order.includes(id) && d.pages[id],
        )
        .map((id) =>
          id === "home"
            ? [id, d.homeIcon, d.homeLabel]
            : [id, d.pages[id].icon || id, d.pages[id].short || d.pages[id].title],
        ),
      ([id, g, title]) => {
        const home = id === "home";
        if (!(home ? this.last : d.pages[id])) return "";
        return B(
          home ? "home" : "go:" + id,
          I(g, 22, Boolean(home ? d.pages[k].area : k === id)) + "<span>" + esc(title) + "</span>",
          (home ? d.pages[k].area : k === id) ? "chosen" : "",
          title,
          false,
          home ? "nav" : "",
        );
      },
    );
    this.annotate(this.$("#dock"));
    const old = scene.firstElementChild;
    if (swipe) {
      // Keep the exact DOM and scroll position previewed under the finger.
      this.settleSlides(swipe, direction);
      return;
    }
    this.finishSettle();
    const records = [".wrap", "main", ".hero", ".content", ".results", ".chips"].map((c) => [
      c,
      this.$(c)?.scrollTop || 0,
      this.$(c)?.scrollLeft || 0,
    ]);
    scene.innerHTML = this.stage(k);
    if (!direction) {
      for (const [sel, y, x] of records) {
        const el = this.$(sel);
        if (el) {
          el.scrollTop = y;
          el.scrollLeft = x;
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
  keyboardFocus(k) {
    const id = this.d?.pages[k]?.av?.appleKeyboardFocus;
    return id && this.avAvailable(id) ? this.state(id) : null;
  }

  keyboardStatus() {
    const panel = this.stack.at(-1);
    if (panel?.[0] !== "keyboard") return;
    const [, k, player] = panel;
    const state = player === "apple" ? this.keyboardFocus(k) : null;
    if (panel.lastFocus !== state) {
      panel.lastFocus = state;
      panel.error = null;
    }
    const target = this.source(k, player);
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
      !!panel.sending || state === "off" || !this.canKey(k, player, "keyboard");
  }

  // Follow source changes only in an already open remote or keyboard.
  followSource() {
    const top = this.stack.at(-1);
    if (!top) return;
    const [kind, k, arg] = top;
    if (!["remote", "keyboard"].includes(kind)) return;
    if (!this.d.pages[k]?.av) return this.hide();
    const m = this.media(k);
    const a = this.d.pages[k].av,
      sleep = (id) => ["off", "standby"].includes(this.state(id));
    const confirmedOff =
      a.adapter === "lg"
        ? sleep(a.tv)
        : a.preferred.every((key) => sleep(a[key])) &&
          !["playing", "paused", "buffering"].includes(this.state(a.cast));
    if (!m.dest && confirmedOff && !m.pending) return this.hide();
    const focus = m.dest === "apple" ? this.keyboardFocus(k) : null;
    if (kind === "keyboard") {
      const input = this.$("#keys");
      const revoked =
        m.dest !== arg ||
        top.player !== a[arg] ||
        (top.focusSensor && top.focusSensor !== a.appleKeyboardFocus) ||
        !this.canKey(k, arg, "keyboard");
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
    if (owner?.[0] === "remote" && owner.src !== m.dest) {
      this.$("#channel")?.blur();
      owner.src = m.dest;
      owner.scroll = 0;
      this.keypad = false;
      this.digits = "";
      if (this.$(".body")) this.$(".body").scrollTop = 0;
      owner.focusSeen = false;
    }
    if (owner?.[0] !== "remote") return;
    if (focus === "off" || m.dest !== "apple") owner.focusSeen = false;
    if (
      focus === "on" &&
      !owner.focusSeen &&
      !document.hidden &&
      !this.leftAt &&
      !this.exit &&
      this.canKey(k, "apple", "keyboard")
    ) {
      if (this.g || this.touch) {
        this.needsPaint = true;
        return;
      }
      // A dismissal or successful send consumes this focus interval. Only
      // another field acquisition may open the panel again in this Remote.
      owner.focusSeen = true;
      const keyboard = ["keyboard", k, "apple"];
      keyboard.auto = true;
      this.open(keyboard);
    }
  }

  /** Switch pages and keep the most recent room available to Home. */
  go(k, dir, swipe = null) {
    if (!this.d?.order.includes(k) || !this.d.pages[k]) return;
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
    const i = this.d.order.indexOf(this.page),
      j = this.d.order.indexOf(k);
    if (this.d.pages[k].area) this.last = k;
    this.page = k;
    this.paint(i === j ? 0 : dir || Math.sign(j - i), swipe);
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
    if (k === "security") this.loadActivity();
  }
}
