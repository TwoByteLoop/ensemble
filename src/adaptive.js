/** Preserve the household member's selection as the usable viewport changes. */
class Adaptive {
  rememberControl(root) {
    const el = this.shadowRoot.activeElement;
    if (!root || !el || root === el) return null;
    // A chart can move between inline and companion without changing its identity.
    const region = root.id === "sheet" ? this.$("#veil") : root;
    if (!region.contains(el)) return null;
    const heading = [...region.querySelectorAll("h1,h2,.section,summary")]
      .filter((e) => e.getClientRects().length && e.compareDocumentPosition(el) & 4)
      .at(-1);
    // The next action flips between default and off. The group itself is stable.
    const field = ["data-range", "id", "data-studio", "data-group", "data-a", "data-bind"].find(
      (k) => el.getAttribute(k),
    );
    const name =
      el.getAttribute("aria-label") ||
      el.querySelector("strong")?.textContent ||
      el.textContent.trim();
    const indexed = field === "data-a" && /^(?:app|zone|series|inspect):\d+$/.test(el.dataset.a);
    const selector = el.matches(".chartArea")
      ? ".chartArea"
      : el.matches("summary")
        ? "summary"
        : indexed
          ? '[data-a^="' + el.dataset.a.split(":")[0] + ':"]'
          : field
            ? "[" + field + '="' + CSS.escape(el.getAttribute(field)) + '"]'
            : "";
    return {
      selector,
      name,
      indexed,
      run: el.closest("[data-run]")?.dataset.run,
      heading: heading?.textContent.trim(),
      headingRun: heading?.closest("[data-run]")?.dataset.run,
      selection:
        typeof el.selectionStart === "number"
          ? [el.selectionStart, el.selectionEnd, el.selectionDirection]
          : null,
    };
  }

  recallControl(root, saved) {
    if (!root || !saved) return;
    const region = root.id === "sheet" ? this.$("#veil") : root;
    const controls = saved.selector
      ? [...region.querySelectorAll(saved.selector)].filter(
          (el) =>
            !el.disabled &&
            el.getClientRects().length &&
            !el.closest("[inert]") &&
            (!saved.run || el.closest("[data-run]")?.dataset.run === saved.run),
        )
      : [];
    let target = controls.find(
      (el) =>
        (el.getAttribute("aria-label") ||
          el.querySelector("strong")?.textContent ||
          el.textContent.trim()) === saved.name,
    );
    if (!target && !saved.indexed && controls.length === 1) target = controls[0];
    if (!target) {
      target =
        [...root.querySelectorAll("h1,h2,.section,summary")].find(
          (e) =>
            e.getClientRects().length &&
            (saved.headingRun
              ? e.matches("summary") && e.closest("[data-run]")?.dataset.run === saved.headingRun
              : saved.heading && e.textContent.trim() === saved.heading),
        ) ||
        root.querySelector("h1,h2") ||
        root;
      if (!target.matches("summary,button")) target.tabIndex = -1;
    }
    target.focus({ preventScroll: true });
    if (saved.selection && typeof target.selectionStart === "number")
      target.setSelectionRange(...saved.selection);
  }

  cancelInteraction() {
    const g = this.g || this.touch;
    clearTimeout(this.homeKey?.timer);
    this.homeKey = null;
    clearTimeout(this.hold);
    if (!g) return;
    clearTimeout(g.timer);
    if (g.range) this.cancelRangeDrag(g.range);
    if (g.levelDrag && g.fill?.input)
      this.paintLevel(g.fill.input, Number(g.fill.input.defaultValue));
    this.g = this.touch = null;
    this.stopDrag(g);
    this.block = Date.now() + 300;
    this.queue();
  }

  // A fixed timer cannot distinguish a still-changing WebView from a stable one.
  // Keep the provisional bottom allowance until 3 consecutive reports agree.
  reserveInset() {
    clearTimeout(this.unreserve);
    this.style.setProperty("--reserve", "48px");
    const view = () =>
      [
        innerHeight,
        window.visualViewport?.height,
        window.visualViewport?.offsetTop,
        this.clientWidth,
        this.getBoundingClientRect().top,
        getComputedStyle(this.$("#app")).getPropertyValue("--platform-bottom"),
      ].join("/");
    let prior = view(),
      stable = 0;
    const confirm = () => {
      if (!this.isConnected) return;
      const current = view();
      stable = current === prior ? stable + 1 : 0;
      prior = current;
      if (stable < 3) this.unreserve = setTimeout(confirm, 120);
      else {
        this.style.removeProperty("--reserve");
        this.size();
      }
    };
    this.unreserve = setTimeout(confirm, 120);
  }

  releaseFit() {
    clearTimeout(this.unreserve);
    cancelAnimationFrame(this.fitFrame);
    if (this.rememberScroll)
      this.shadowRoot.removeEventListener("scroll", this.rememberScroll, true);
    this.rememberScroll = null;
    this.style.removeProperty("--reserve");
  }

  // Remember the first visible content row, not just a scroll offset. Store DOM
  // references only for the lifetime of each individual scroller.
  trackScroll() {
    if (this.rememberScroll) return;
    this.scrollAnchors = new WeakMap();
    this.rememberScroll = ({ target }) => {
      if (!target.matches?.(".body,.results,.content,main,.companion")) return;
      if (target.clientHeight >= target.scrollHeight) return;
      if (!target.scrollTop) return void this.scrollAnchors.delete(target);
      const top = target.getBoundingClientRect().top;
      const anchor = [
        ...target.querySelectorAll("summary,[data-sensor],button,.chartArea,.section"),
      ].find((el) => {
        const r = el.getBoundingClientRect();
        return r.height && r.bottom > top + 1 && r.top < top + target.clientHeight;
      });
      if (anchor)
        this.scrollAnchors.set(target, {
          anchor,
          y: target.scrollTop,
          offset: anchor.getBoundingClientRect().top - top,
        });
    };
    this.shadowRoot.addEventListener("scroll", this.rememberScroll, true);
  }

  measureViewport(settle = false) {
    const rect = this.getBoundingClientRect(),
      v = window.visualViewport;
    const width = rect.width || innerWidth;
    const bottom = Math.min(innerHeight, (v?.height || innerHeight) + (v?.offsetTop || 0));
    const height = Math.max(180, bottom - Math.max(0, rect.top));
    const before = this.geometry;
    const change =
      before && (Math.abs(width - before.width) > 1 || Math.abs(height - before.height) > 2);
    const target = this.shadowRoot.activeElement;
    const keyboard =
      target?.matches("input:not([type=range]),textarea") &&
      innerHeight - (v?.height || innerHeight) > 100;
    this.geometry = { width, height };
    this.trackScroll();
    if (change) this.cancelInteraction();
    this.style.setProperty("--available", height + "px");
    // A visual viewport may already exclude the navigation bar or keyboard.
    this.style.setProperty("--excluded-bottom", Math.max(0, innerHeight - bottom) + "px");
    this.$("#app").dataset.size =
      width >= 1120
        ? "desktop"
        : width >= 760
          ? "wide"
          : width >= 520
            ? "medium"
            : width < 360
              ? "compact"
              : "phone";
    this.$("#app").classList.toggle("short", height < 620);
    if (keyboard) {
      clearTimeout(this.unreserve);
      this.style.removeProperty("--reserve");
    } else if ((change || settle) && /Android/i.test(navigator.userAgent)) this.reserveInset();
    this.placeComparison();
    if (!change) return;
    const anchors = [
      ...this.shadowRoot.querySelectorAll("main,.results,.content,.body,.companion"),
    ].map((el) => [el, this.scrollAnchors.get(el)]);
    cancelAnimationFrame(this.fitFrame);
    this.fitFrame = requestAnimationFrame(() => {
      for (const [el, saved] of anchors) {
        if (
          saved?.anchor.isConnected &&
          el.contains(saved.anchor) &&
          saved.anchor.getClientRects().length
        )
          el.scrollTop +=
            saved.anchor.getBoundingClientRect().top -
            el.getBoundingClientRect().top -
            saved.offset;
      }
      if (!target?.isConnected || target.id === "sheet" || target !== this.shadowRoot.activeElement)
        return;
      if (keyboard && height < 245 && target.id === "q") return target.blur();
      target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    });
  }

  // Inert outgoing slides still exist while the new scene is animating. Measure
  // the destination only. Use the real top of the dock, including system insets.
  placeComparison() {
    const sheet = this.$("#sheet");
    if (!sheet || this.$("#veil").hidden) return;
    const active = this.$("#scene .slide:not([inert])");
    const pager = active?.querySelector(".hero .pager");
    const panel = this.stack.at(-1);
    const graph = this.$(".studyGraph"),
      side = this.$(".companion");
    const security = sheet.dataset.panel === "security" && this.page === "security";
    const room = Math.floor(
      this.$("#dock").getBoundingClientRect().top -
        (pager?.getBoundingClientRect().bottom || Infinity) -
        42,
    );
    const split =
      !!(graph || security) &&
      this.geometry?.width >= 1120 &&
      (active?.querySelector(".hero")?.getBoundingClientRect().width || 0) >= 480 &&
      room >= 270;
    sheet.classList.toggle("comparison", split);
    const focus = this.shadowRoot.activeElement;
    if (!split) {
      if (side && panel) {
        // A fold may arrive before the browser delivers the latest scroll event.
        panel.sideY =
          side.scrollHeight > side.clientHeight
            ? side.scrollTop
            : (this.scrollAnchors?.get(side)?.y ?? side.scrollTop);
      }
      if (side && graph && this.graphAnchor?.isConnected) this.graphAnchor.replaceWith(graph);
      if (side?.contains(focus)) {
        const heading = sheet.querySelector("h2") || sheet;
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
      side?.remove();
    } else if (!side) {
      const pane = document.createElement("section");
      pane.className = "companion glass";
      pane.setAttribute("aria-label", security ? "Security overview" : "Chart detail");
      if (security) {
        const overview = active.querySelector(".service-grid")?.cloneNode(true);
        if (!overview) return;
        for (const btn of overview.querySelectorAll("button")) {
          if (btn.dataset.a === "security:" + panel?.[1]) btn.setAttribute("aria-current", "true");
        }
        pane.append(overview);
      } else {
        this.graphAnchor = document.createComment("inline chart");
        graph.before(this.graphAnchor);
        pane.append(graph);
      }
      this.$("#veil").prepend(pane);
      pane.style.maxHeight = room + "px";
      this.holdComparisonWidth(pane);
      pane.scrollTop = panel?.sideY || 0;
    } else {
      side.style.maxHeight = room + "px";
      this.holdComparisonWidth(side);
    }
    if (focus?.isConnected && graph?.contains(focus) && this.shadowRoot.activeElement !== focus)
      focus.focus({ preventScroll: true });
  }

  // Keep the SVG from shrinking and clamping the pane's scroll offset to zero
  // before the resize handler can move the chart back inline. Recalculate on
  // each split layout so wider and narrower desktop panes still track the host.
  holdComparisonWidth(pane) {
    pane.style.removeProperty("min-width");
    pane.style.minWidth = pane.getBoundingClientRect().width + "px";
  }

  stopDrag(g) {
    this.clearReveal(g);
    g?.ghost?.remove();
    if (g?.slide) g.slide.style.transform = "";
    if (g?.sheetEl) g.sheetEl.style.transform = "";
    this.$("#app").classList.remove("adjusting");
    this.$(".dragging")?.classList.remove("dragging");
    if (g?.levelDrag) this.queue();
  }
  // Measure recent travel in viewport widths. An intentional pullback must
  // remain visible to the release decision even after a long forward drag.
  sampleSlide(g, dx, time) {
    const d = Math.max(-1, Math.min(1, dx / g.width));
    const track = (g.track ??= [[g.downTime, 0]]);
    track.push([time, d]);
    while (track.length > 2 && track[1][0] < time - 85) track.shift();
    const [t0, d0] = track[0];
    const dir = Math.sign(d);
    let v = (dir * (d - d0) * 1000) / Math.max(12, time - t0);
    // Record the most recent turn. A short, fast reverse can be hidden by a
    // much longer outgoing stroke in the same sampling window. Ignore jitter.
    if (!g.extreme || Math.sign(g.extreme[1]) !== dir || Math.abs(d) >= Math.abs(g.extreme[1])) {
      g.extreme = [time, d];
    } else {
      const back = dir * (g.extreme[1] - d),
        dt = time - g.extreme[0];
      if (back >= 0.04 && dt <= 110) v = Math.min(v, (-back * 1000) / Math.max(12, dt));
    }
    return { pct: d * 100, speed: Math.max(-3, Math.min(3, v)) };
  }

  previewSlide(g, dx, time) {
    const { pct } = this.sampleSlide(g, dx, time);
    if (this.d.order.length < 2 || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
    const dir = dx < 0 ? 1 : -1;
    const scene = this.$("#scene");
    if (!g.slide) {
      for (const s of [...scene.children]) if (s.inert) s.remove();
      g.slide = scene.lastElementChild;
      g.slide.getAnimations().forEach((a) => a.cancel());
    }
    if (g.edge !== dir) {
      g.ghost?.remove();
      const ids = this.d.order;
      const next = ids[(ids.indexOf(g.page) + dir + ids.length) % ids.length];
      scene.insertAdjacentHTML("afterbegin", this.stage(next));
      g.ghost = scene.firstElementChild;
      g.ghost.inert = true;
      g.edge = dir;
    }
    g.slide.style.transform = "translate3d(" + pct + "%,0,0)";
    g.ghost.style.transform = "translate3d(" + (dir * 100 + pct) + "%,0,0)";
  }
  releaseSlide(g, dx, time) {
    if (!this.d || this.d.order.length < 2 || g.page !== this.page || this.stack.length)
      return this.stopDrag(g);
    const { pct, speed } = this.sampleSlide(g, dx, time);
    const travel = Math.abs(pct) / 100;
    const commit = (travel >= 0.3 && speed > -0.62) || (travel >= 0.085 && speed >= 0.78);
    const remain = commit ? 1 - travel : travel;
    const duration = Math.max(135, Math.min(269, 135 + 145 * remain - 41 * Math.max(0, speed)));
    if (!commit && g.slide) {
      for (const [el, end] of [
        [g.slide, 0],
        [g.ghost, 100 * g.edge],
      ]) {
        const a = el.animate(
          [{ transform: el.style.transform }, { transform: "translateX(" + end + "%)" }],
          { duration, easing: "ease-out" },
        );
        el.style.transform = "translateX(" + end + "%)";
        if (el === g.ghost) a.onfinish = () => el.remove();
      }
    } else {
      this.stopDrag(g);
      if (commit) {
        if (g.slide) this.slideRelease = { pct, duration };
        this.act(dx < 0 ? "step:1" : "step:-1");
      }
    }
  }
}
