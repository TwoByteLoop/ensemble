/*
 * This file keeps buttons reachable when a keyboard, rotation or a swipe changes the space
 * available. A slide is one rendered page. During a swipe the active page and two neighbors move
 * together. A neighbor marked inert can be seen but cannot receive a tap.
 */
/** Preserve the household member's selection as the usable viewport changes. */
class Adaptive {
  // Save a description of the focused control before replacing the HTML. A reference to the old
  // button would point to a detached element.
  rememberControl(root) {
    const element = this.shadowRoot.activeElement;
    if (!root || !element || root === element) return null;
    // A chart can move between inline and companion without changing its identity.
    const region = root.id === "sheet" ? this.$("#veil") : root;
    if (!region.contains(element)) return null;
    const heading = [...region.querySelectorAll("h1,h2,.section,summary")]
      .filter(
        (candidate) =>
          candidate.getClientRects().length && candidate.compareDocumentPosition(element) & 4,
      )
      .at(-1);
    // The next action flips between default and off. The group itself is stable.
    // Prefer stable identifiers like the slider's range key. The text on a toggle can change
    // from On to Off between renders.
    const field = ["data-range", "id", "data-studio", "data-group", "data-a", "data-bind"].find(
      (attributeName) => element.getAttribute(attributeName),
    );
    const name =
      element.getAttribute("aria-label") ||
      element.querySelector("strong")?.textContent ||
      element.textContent.trim();
    const indexed =
      field === "data-a" && /^(?:app|zone|series|inspect):\d+$/.test(element.dataset.a);
    const selector = element.matches(".chartArea")
      ? ".chartArea"
      : element.matches("summary")
        ? "summary"
        : indexed
          ? '[data-a^="' + element.dataset.a.split(":")[0] + ':"]'
          : field
            ? "[" + field + '="' + CSS.escape(element.getAttribute(field)) + '"]'
            : "";
    return {
      selector,
      name,
      indexed,
      run: element.closest("[data-run]")?.dataset.run,
      heading: heading?.textContent.trim(),
      headingRun: heading?.closest("[data-run]")?.dataset.run,
      selection:
        typeof element.selectionStart === "number"
          ? [element.selectionStart, element.selectionEnd, element.selectionDirection]
          : null,
    };
  }

  // Find the equivalent control in the new layout. Fall back to its heading if the original
  // choice disappeared.
  recallControl(root, saved) {
    if (!root || !saved) return;
    const region = root.id === "sheet" ? this.$("#veil") : root;
    const controls = saved.selector
      ? [...region.querySelectorAll(saved.selector)].filter(
          (element) =>
            !element.disabled &&
            element.getClientRects().length &&
            !element.closest("[inert]") &&
            (!saved.run || element.closest("[data-run]")?.dataset.run === saved.run),
        )
      : [];
    let target = controls.find(
      (element) =>
        (element.getAttribute("aria-label") ||
          element.querySelector("strong")?.textContent ||
          element.textContent.trim()) === saved.name,
    );
    if (!target && !saved.indexed && controls.length === 1) target = controls[0];
    if (!target) {
      target =
        [...root.querySelectorAll("h1,h2,.section,summary")].find(
          (candidate) =>
            candidate.getClientRects().length &&
            (saved.headingRun
              ? candidate.matches("summary") &&
                candidate.closest("[data-run]")?.dataset.run === saved.headingRun
              : saved.heading && candidate.textContent.trim() === saved.heading),
        ) ||
        root.querySelector("h1,h2") ||
        root;
      if (!target.matches("summary,button")) target.tabIndex = -1;
    }
    target.focus({ preventScroll: true });
    if (saved.selection && typeof target.selectionStart === "number")
      target.setSelectionRange(...saved.selection);
  }

  // Stop unfinished presses, drags and animations when their starting page or permissions
  // change.
  cancelInteraction() {
    this.clearLightTap();
    if (this.settling) {
      this.finishSettle();
      this.queue();
    }
    const gesture = this.g || this.touch;
    clearTimeout(this.homeKey?.timer);
    this.homeKey = null;
    clearTimeout(this.hold);
    if (!gesture) return;
    clearTimeout(gesture.timer);
    if (gesture.range) this.cancelRangeDrag(gesture.range);
    this.g = this.touch = null;
    this.stopDrag(gesture);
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

  // Cancel layout work and remove the scroll listener when this card leaves the dashboard.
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
    // WeakMap lets the browser forget a saved position when its scrolling element is removed.
    this.scrollAnchors = new WeakMap();
    this.rememberScroll = ({ target }) => {
      if (!target.matches?.(".body,.results,.content,main,.companion")) return;
      if (target.clientHeight >= target.scrollHeight) return;
      if (!target.scrollTop) return void this.scrollAnchors.delete(target);
      const top = target.getBoundingClientRect().top;
      const anchor = [
        ...target.querySelectorAll("summary,[data-sensor],button,.chartArea,.section"),
      ].find((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.height && bounds.bottom > top + 1 && bounds.top < top + target.clientHeight;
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

  // Measure the visible portion of the window and preserve the reader's place as it changes.
  measureViewport(settle = false) {
    const rect = this.getBoundingClientRect(),
      viewport = window.visualViewport;
    const width = rect.width || innerWidth;
    const bottom = Math.min(
      innerHeight,
      (viewport?.height || innerHeight) + (viewport?.offsetTop || 0),
    );
    const height = Math.max(180, bottom - Math.max(0, rect.top));
    const before = this.geometry;
    const change =
      before && (Math.abs(width - before.width) > 1 || Math.abs(height - before.height) > 2);
    const target = this.shadowRoot.activeElement;
    const keyboard =
      target?.matches("input:not([type=range]),textarea") &&
      innerHeight - (viewport?.height || innerHeight) > 100;
    this.geometry = { width, height };
    this.trackScroll();
    if (change) {
      this.cancelInteraction();
      this.$("#sheet").style.removeProperty("height");
    }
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
    ].map((element) => [element, this.scrollAnchors.get(element)]);
    cancelAnimationFrame(this.fitFrame);
    // Wait until the next frame so the browser has the new dimensions before we restore scroll
    // and focus.
    this.fitFrame = requestAnimationFrame(() => {
      for (const [element, saved] of anchors) {
        if (
          saved?.anchor.isConnected &&
          element.contains(saved.anchor) &&
          saved.anchor.getClientRects().length
        )
          element.scrollTop +=
            saved.anchor.getBoundingClientRect().top -
            element.getBoundingClientRect().top -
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

  // Put back temporary elements and cancel the lighting preview for an abandoned gesture.
  stopDrag(gesture) {
    this.clearReveal(gesture);
    this.unmountSlides(gesture);
    if (gesture?.sheetEl) gesture.sheetEl.style.transform = "";
    this.endLight(gesture, true);
  }
  // Measure recent travel in viewport widths. An intentional pullback must
  // remain visible to the release decision even after a long forward drag.
  sampleSlide(gesture, distanceX, time) {
    const fraction = Math.max(-1, Math.min(1, distanceX / gesture.width));
    const track = (gesture.track ??= [[gesture.downTime, 0]]);
    track.push([time, fraction]);
    while (track.length > 2 && track[1][0] < time - 85) track.shift();
    const [startTime, startFraction] = track[0];
    const dir = Math.sign(fraction);
    let velocity = (dir * (fraction - startFraction) * 1000) / Math.max(12, time - startTime);
    // Record the most recent turn. A short, fast reverse can be hidden by a
    // much longer outgoing stroke in the same sampling window. Ignore jitter.
    if (
      !gesture.extreme ||
      Math.sign(gesture.extreme[1]) !== dir ||
      Math.abs(fraction) >= Math.abs(gesture.extreme[1])
    ) {
      gesture.extreme = [time, fraction];
    } else {
      const back = dir * (gesture.extreme[1] - fraction),
        elapsed = time - gesture.extreme[0];
      if (back >= 0.04 && elapsed <= 110)
        velocity = Math.min(velocity, (-back * 1000) / Math.max(12, elapsed));
    }
    return { pct: fraction * 100, speed: Math.max(-3, Math.min(3, velocity)) };
  }

  /** Build both inert neighbors before a gesture. Keep them off-tree at rest
   * so selectors, assistive technology and hit tests see just the current page.
   * A two-page order needs distinct left and right copies of the same page. */
  prepareSlides() {
    const order = this.d.order;
    if (order.length < 2 || matchMedia("(prefers-reduced-motion:reduce)").matches) {
      this.neighbors = null;
      return;
    }
    const index = order.indexOf(this.page);
    this.neighbors = [-1, 1].map((side, i) => {
      const key = order[(index + side + order.length) % order.length];
      const markup = this.stage(key);
      const old = this.neighbors?.[i];
      if (old?.key === key && old.markup === markup) return old;
      const container = document.createElement("div");
      container.innerHTML = markup;
      const element = container.firstElementChild;
      element.inert = true;
      element.setAttribute("aria-hidden", "true");
      this.annotate(element);
      element.style.transform = this.slidePosition(100 * side);
      const slide = { side, key, el: element, markup, image: old?.key === key ? old.image : null };
      this.warmPhoto(slide);
      return slide;
    });
  }

  // Decode only the two adjacent photo blobs. Their object URLs and lifecycle
  // are owned by the active profile. CSS still supplies the visible background.
  warmPhoto(slide) {
    const url = this.urls[slide.key];
    if (!url || slide.image?.src === url) return;
    const image = (slide.image = new Image());
    image.decoding = "async";
    image.src = url;
    image.decode?.().catch(() => {});
  }

  // Convert a signed percentage of page width to the CSS instruction that moves a slide.
  slidePosition(pct) {
    return "translate3d(" + pct + "%,0,0)";
  }

  // Attach prepared pages while a room swipe is possible. A remote or a slider owns its own
  // drag.
  mountSlides(gesture) {
    if (this.settling || !this.neighbors || gesture.sheet || gesture.pad || gesture.range) return;
    const scene = this.$("#scene");
    gesture.cards = this.neighbors;
    for (const { el: element } of gesture.cards) scene.append(element);
  }

  // Detach the previews and park them one page to either side for the next swipe.
  unmountSlides(gesture) {
    if (!gesture?.cards) return;
    for (const { el: element, side } of gesture.cards) {
      element.remove();
      element.style.transform = this.slidePosition(100 * side);
    }
    gesture.cards = null;
    if (gesture.slide) gesture.slide.style.transform = "";
  }

  // The next gesture can catch an in-flight transition. Start from its
  // interpolated position instead of forcing the new center to zero first.
  finishSettle() {
    const prior = this.settling;
    if (!prior) return 0;
    this.settling = null;
    const progress = prior.animations[0].effect.getComputedTiming().progress ?? 1;
    prior.outgoing.remove();
    for (const a of prior.animations) a.cancel();
    return prior.from * (1 - progress);
  }

  // Animate from the finger's last position to the final page, or back to the original after a
  // short swipe.
  settleSlides({ current, incoming, offset, duration }, direction) {
    const scene = this.$("#scene");
    const active = direction ? incoming : current;
    const outgoing = direction ? current : incoming;
    const from = direction * 100 + offset;
    const edge = direction ? -direction : offset < 0 ? 1 : -1;
    // Retain the incoming node at release. Move only the outgoing element.
    outgoing.inert = true;
    outgoing.setAttribute("aria-hidden", "true");
    if (scene.firstElementChild !== active) scene.append(outgoing);
    active.inert = false;
    active.removeAttribute("aria-hidden");
    const animations = [active, outgoing].map((element, i) => {
      const end = i * edge * 100;
      element.style.transform = i ? this.slidePosition(end) : "";
      return element.animate(
        [{ transform: this.slidePosition(from + end) }, { transform: this.slidePosition(end) }],
        { duration, easing: direction ? "cubic-bezier(.22,.72,.29,1)" : "ease-out" },
      );
    });
    if (direction) this.neighbors = null;
    const flight = (this.settling = { from, outgoing, animations });
    // Refill off-tree once the first settle frame has been submitted. A quick
    // second gesture can then take over with both directions ready.
    if (direction)
      requestAnimationFrame(() => {
        if (this.settling === flight) this.prepareSlides();
      });
    animations[0].onfinish = () => {
      if (this.settling !== flight) return;
      this.finishSettle();
      if (this.needsPaint) this.queue();
      if (direction && !this.neighbors && this.d) this.prepareSlides();
    };
  }

  // Turn finger travel in pixels into a shared position for the center and neighboring pages.
  previewSlide(gesture, distanceX, time) {
    const { pct } = this.sampleSlide(gesture, distanceX, time);
    if (this.d.order.length < 2 || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
    if (!gesture.slide) {
      gesture.startPct = this.finishSettle();
      if (!this.neighbors) this.prepareSlides();
      if (!gesture.cards) this.mountSlides(gesture);
      gesture.slide = this.$("#scene").firstElementChild;
    }
    const offset = this.offsetFor(gesture, pct);
    gesture.slide.style.transform = this.slidePosition(offset);
    for (const { el: element, side } of gesture.cards)
      element.style.transform = this.slidePosition(offset + 100 * side);
  }

  // Blend in the position left by an interrupted animation. Its influence falls to zero after
  // one page of travel.
  offsetFor(gesture, pct) {
    return pct + gesture.startPct * (1 - Math.abs(pct) / 100);
  }

  // Decide where to land using both distance and recent speed. A quick reversal can cancel a
  // long drag.
  releaseSlide(gesture, distanceX, time) {
    if (!this.d || this.d.order.length < 2 || gesture.page !== this.page || this.stack.length)
      return this.stopDrag(gesture);
    const { pct, speed } = this.sampleSlide(gesture, distanceX, time);
    const travel = Math.abs(pct) / 100;
    // A slow drag needs 30% of the width. A quick flick can qualify at 8.5%. Speed is in page
    // widths per second, with a negative value for motion back.
    const commit = (travel >= 0.3 && speed > -0.62) || (travel >= 0.085 && speed >= 0.78);
    const remain = commit ? 1 - travel : travel;
    const duration = Math.max(135, Math.min(269, 135 + 145 * remain - 41 * Math.max(0, speed)));
    const dir = distanceX < 0 ? 1 : -1;
    if (!gesture.slide) {
      this.stopDrag(gesture);
      if (commit) this.act("step:" + dir);
      return;
    }
    const offset = this.offsetFor(gesture, pct);
    const edge = commit ? dir : offset < 0 ? 1 : -1;
    const { key, el: element } = gesture.cards.find((slide) => slide.side === edge);
    const other = gesture.cards.find((slide) => slide.side !== edge);
    other.el.remove();
    other.el.style.transform = this.slidePosition(100 * other.side);
    const swipe = { current: gesture.slide, incoming: element, offset, duration };
    if (commit) this.go(key, dir, swipe);
    else this.settleSlides(swipe, 0);
  }
}
