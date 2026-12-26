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
        const ids = Object.keys(p.groups)
          .filter((g) => ["door", "window", "garage"].includes(p.types[g]))
          .flatMap((g) => p.groups[g]);
        meta = B(
          "recent",
          I(ids.some((id) => this.level(id)) ? "window" : "security", 19) +
            esc(this.securitySummary(p)),
          "note",
          "Recent activity",
        );
        body = join(Object.entries(p.groups), ([g, ids]) =>
          this.tile(
            "security:" + g,
            groups[g]?.[0] || cap(g),
            groups[g]?.[1],
            this.status(ids, g),
            ids.some((x) => this.level(x)) ? "peach" : "",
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
      if (k === "apps" && p.items.some((x) => x.group)) {
        body = join([...new Set(p.items.map((x) => x.group))], (group) => {
          const cards = join(p.items, (x, i) =>
            x.group === group
              ? this.tile(
                  "app:" + i,
                  x.name,
                  x.icon,
                  "",
                  x.sheet === "active" ? "gold" : x.sheet === "atmosphere" ? "blue" : "",
                )
              : "",
          );
          return (
            '<div class="app-group ' +
            (group === "Management" ? "utilities" : "") +
            '">' +
            section(group) +
            '<div class="service-grid">' +
            cards +
            "</div></div>"
          );
        });
      } else body = '<div class="service-grid">' + body + "</div>";
    }
    const nav =
      '<div class="pager">' +
      B("step:-1", I("back", 17), "", "Previous screen") +
      join(d.order, (id) =>
        B("go:" + id, "<i></i>", id === k ? "current" : "", d.pages[id].title),
      ) +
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
  paint(direction = 0) {
    // A WebView can cancel the pointer before touchend. Keep the original
    // touch target attached during a state refresh until the finger lifts.
    if (this.d && ["keyboard", "remote"].includes(this.stack.at(-1)?.[0])) this.followSource();
    if (
      !this.d ||
      this.g ||
      this.touch ||
      (this.shadowRoot.activeElement?.matches("input:focus,select:focus") && !direction)
    ) {
      this.needsPaint = true;
      return;
    }
    this.needsPaint = false;
    const k = this.page,
      d = this.d,
      scene = this.$("#scene"),
      w = this.weather(),
      warn = d.admin && (d.error || d.issues?.length);
    this.$("#head").innerHTML =
      B(
        d.showActive ? "active" : "",
        I("mark", 26) + (warn ? '<i class="alert"></i>' : "") + "<span>Ensemble</span>",
        "brand",
        "Ensemble · What’s On",
      ) + (d.weather ? B("weather", I(w.icon, 24) + esc(w.temp), "weather", "Weather") : "");
    this.$("#dock").innerHTML = join(
      d.dock.map((id) =>
        id === "home"
          ? [id, d.homeIcon, d.homeLabel]
          : [id, d.pages[id].icon || id, d.pages[id].short || d.pages[id].title],
      ),
      ([id, g, title]) => {
        const home = id === "home";
        if (!(home ? this.last : d.pages[id])) return "";
        return B(
          home ? "home" : "go:" + id,
          I(g, 21) + "<span>" + esc(title) + "</span>",
          (home ? d.pages[k].area : k === id) ? "chosen" : "",
          title,
          false,
          home ? "nav" : "",
        );
      },
    );
    const records = [".wrap", ".content", ".results"].map((c) => [c, this.$(c)?.scrollTop || 0]);
    const old = scene.lastElementChild;
    scene.innerHTML = this.stage(k);
    if (!direction) {
      for (const [sel, y] of records) if (this.$(sel)) this.$(sel).scrollTop = y;
    }
    if (direction && old && !matchMedia("(prefers-reduced-motion:reduce)").matches) {
      const now = scene.lastElementChild;
      old.inert = true;
      scene.prepend(old);
      const opts = { duration: 245, easing: "cubic-bezier(.22,.72,.29,1)" };
      old.animate(
        [{ transform: "translateX(0)" }, { transform: "translateX(" + -direction * 100 + "%)" }],
        opts,
      ).onfinish = () => old.remove();
      now.animate(
        [{ transform: "translateX(" + direction * 100 + "%)" }, { transform: "translateX(0)" }],
        opts,
      );
    }
    if (this.stack.length) this.draw(true);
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
    if (kind === "keyboard" && m.dest !== arg) {
      this.$("#keys")?.blur();
      this.stack.pop();
      if (!this.stack.length) return this.hide();
    }
    const owner = this.stack.at(-1);
    if (owner?.[0] === "remote" && owner.src !== m.dest) {
      this.$("#channel")?.blur();
      owner.src = m.dest;
      owner.scroll = 0;
      this.keypad = false;
      this.digits = "";
      if (this.$(".body")) this.$(".body").scrollTop = 0;
    }
  }

  /** Switch pages and keep the most recent room available to Home. */
  go(k, dir) {
    if (!this.d.pages[k]) return;
    this.hide();
    this.query = "";
    this.floor = "";
    this.request++;
    const i = this.d.order.indexOf(this.page),
      j = this.d.order.indexOf(k);
    if (this.d.pages[k].area) this.last = k;
    this.page = k;
    this.paint(i === j ? 0 : dir || Math.sign(j - i));
    if (k === "security") this.loadActivity();
  }
}
