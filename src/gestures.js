/** Pointer direction, scrolling, hold and swipe recognition. */
class Gestures {
  // Let inner lists scroll until the swipe reaches the relevant boundary.
  gesture(x, y, target) {
    const g = { x, y, page: this.page, sheet: this.stack.at(-1), up: true, down: true };
    for (let node = target; node && node !== this.shadowRoot; node = node.parentElement) {
      if (
        !node.matches("main,.body,.results,.content,.wrap,.companion,.hero,.chips") ||
        node.scrollHeight <= node.clientHeight + 2
      )
        continue;
      if (!/auto|scroll/.test(getComputedStyle(node).overflowY)) continue;
      if (node.scrollTop > 2) g.down = false;
      if (node.scrollTop + node.clientHeight < node.scrollHeight - 2) g.up = false;
    }
    g.started = performance.now();
    return g;
  }

  // Preview the same panel that will open, without starting requests, adding
  // history, moving focus or turning the pointer target inert during the drag.
  revealPanel(g, dy) {
    const down = dy > 0;
    const parts = down
      ? ["nav"]
      : this.d.pages[g.page]?.area
        ? ["destination", g.page]
        : g.page === "security"
          ? ["recent"]
          : ["active"];
    const veil = this.$("#veil");
    if (
      !(down ? g.down : g.up) ||
      !this.panelAvailable(parts) ||
      this.exit ||
      this.stack.length ||
      this.page !== g.page
    ) {
      this.clearReveal(g);
      return;
    }
    if (g.preview !== parts[0]) {
      veil.classList.add("revealing");
      veil.inert = true;
      veil.hidden = false;
      g.preview = parts[0];
      this.draw(false, parts);
      const r = this.$("#sheet").getBoundingClientRect();
      const box = this.getBoundingClientRect();
      g.travel = down ? r.bottom - box.top : box.bottom - r.top;
    }
    const progress = Math.min(1, Math.abs(dy) / Math.max(1, g.travel));
    g.offset = (down ? -1 : 1) * g.travel * (1 - progress);
    this.$("#sheet").style.transform = "translateY(" + g.offset + "px)";
    veil.style.opacity = String(Math.min(1, progress * 3));
  }

  clearReveal(g) {
    if (!g?.preview) return;
    const veil = this.$("#veil");
    if (!this.stack.length) {
      veil.hidden = true;
      this.$("#sheet").textContent = "";
    }
    this.$("#sheet").style.transform = "";
    veil.style.opacity = "";
    veil.inert = false;
    veil.classList.remove("revealing");
    g.preview = null;
  }

  // Top navigation closes upward. Scene controls and other sheets close downward.
  vertical(g, down) {
    if (
      this.exit ||
      !this.d ||
      g.page !== this.page ||
      g.sheet !== this.stack.at(-1) ||
      !(down ? g.down : g.up)
    )
      return;
    if (g.sheet) {
      if (down && g.sheet[0] === "playingInfo") return this.act("back");
      const top = g.sheet[0] === "nav";
      if (top === down) return;
      if (matchMedia("(prefers-reduced-motion:reduce)").matches) return this.hide();
      const anim = (this.exit = this.$("#sheet").animate(
        [
          { transform: g.closingFrom || "translateY(0)", opacity: 1 },
          { transform: "translateY(" + (top ? "-" : "") + "105%)", opacity: 0.15 },
        ],
        { duration: 180, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" },
      ));
      // Use the animation promise and a bounded fallback. A WebView can
      // postpone delivery of the finish event after the sheet has left.
      const finish = () => {
        if (this.exit === anim) this.hide();
      };
      const limit = setTimeout(finish, 210);
      anim.finished.then(
        () => {
          clearTimeout(limit);
          finish();
        },
        () => clearTimeout(limit),
      );
      return;
    }
    if (down) return this.act("nav");
    if (this.d.pages[this.page]?.area) return this.act("destination:" + this.page);
    if (this.page === "security") return this.act("recent");
    if (this.d.showActive) return this.act("active");
  }

  /** Register each input path once. Pointer cancellation hands native scrolling to touchend. */
  bind() {
    this.bindControls(this.shadowRoot);
    this.bindChart(this.shadowRoot);
    this.bindKeyboard(this.shadowRoot);
    this.bindPointerStart(this.shadowRoot);
    this.bindPointerEnd(this.shadowRoot);
    this.bindTouchFallback(this.shadowRoot);
  }

  // Follow the pointer visually. The change event owns the single audio request.
  paintRange(input) {
    if (input.dataset.range?.startsWith("volumeSteps:")) {
      const steps = Number(input.value);
      const text = volumeStepText(steps);
      input.style.setProperty("--pct", 50 + 50 * steps / Number(input.max) + "%");
      input.setAttribute("aria-valuetext", text);
      input.closest(".volume").querySelector("output").value = steps ? text : input.dataset.idle;
      return;
    }
    input.style.setProperty("--pct", input.value + "%");
    input.setAttribute("aria-valuetext", input.value + "%");
    if (input.dataset.range?.startsWith("volume:")) {
      const readout = input.closest(".volume:not(.is-muted)")?.querySelector("output");
      if (readout) readout.value = input.value + "%";
    }
  }

  /** Keep taps, edits and completed range changes distinct. */
  bindControls(root) {
    root.addEventListener("click", (e) => {
      if (this.exit || (e.detail && Date.now() < (this.block || 0))) {
        e.preventDefault();
        return;
      }
      if (e.target === this.$("#veil")) return this.hide();
      const a = e.target.closest("button[data-a]");
      if (!a || a.disabled) return;
      if (a.dataset.pad && e.detail) {
        const b = a.getBoundingClientRect(),
          x = (e.clientX - b.left) / b.width - 0.5,
          y = (e.clientY - b.top) / b.height - 0.5;
        if (Math.max(Math.abs(x), Math.abs(y)) > 0.25) {
          const key =
            Math.abs(x) > Math.abs(y) ? (x < 0 ? "left" : "right") : y < 0 ? "up" : "down";
          return this.act("key:" + a.dataset.pad + ":" + a.dataset.player + ":" + key);
        }
      }
      const command = a.dataset.a;
      if (/^(dev:|z?light:)/.test(command)) {
        const now = performance.now();
        // The group command alternates between "default" and "off" as
        // soon as feedback arrives. Debounce the same switch across that flip.
        const target = command.replace(/^(z?light:[^:]+):(?:toggle|default|off)(?=:|$)/, "$1");
        if (this.lastToggle?.target === target && now - this.lastToggle.time < 280) return;
        this.lastToggle = { target, time: now };
      }
      this.act(command);
    });
    root.addEventListener("input", (e) => {
      const x = e.target;
      if (x.hasAttribute("data-bind")) this.studioChange(x);
      if (x.id === "q") {
        this.query = x.value;
        this.$(".finder .clear").hidden = !x.value;
        this.$(".results").innerHTML = this.roomList();
      }
      if (x.id === "stationNumber") this.channelDraft = x.value;
      if (x.id === "stationName") this.nameDraft = x.value;
      if (x.id === "channel") this.digits = x.value;
      if (x.closest(".fill")) this.paintLevel(x, Number(x.value));
      if (x.dataset.range) {
        if (this.canceledRange?.el === x) x.value = this.canceledRange.value;
        this.paintRange(x);
      }
    });
    root.addEventListener("change", (e) => {
      const x = e.target;
      if (x.id === "studioPhoto" && x.files[0]) {
        const s = this.studio,
          f = x.files[0];
        if (!s?.edit || !this.d?.admin || s.step !== 2) return;
        const editor = s.edit;
        const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[f.type];
        if (!ext || f.size > 12000000) return this.say("Use a JPG, PNG or WebP up to 12 MB.");
        const reader = new FileReader();
        reader.onload = () => {
          if (
            this.studio !== s ||
            !this.d?.admin ||
            s.edit !== editor ||
            s.step !== 2 ||
            this.stack.at(-1)?.[0] !== "studio"
          )
            return;
          const name = "scene_" + Date.now() + "." + ext;
          s.pictures[name] = reader.result.split(",")[1];
          s.photos.push(name);
          s.edit.background = name;
          this.draw(true);
        };
        reader.readAsDataURL(f);
        return;
      }
      if (x.dataset.filter) {
        this.filters[x.dataset.filter] = x.value;
        this.draw(true);
      }
      if (x.dataset.range) {
        // Mobile browsers can emit change after a scroll canceled the pointer.
        if (this.canceledRange?.el === x) {
          x.value = this.canceledRange.value;
          this.paintRange(x);
          this.canceledRange = null;
          x.blur();
          return;
        }
        const [cmd, k, z] = x.dataset.range.split(":"),
          level = Number(x.value);
        if (!x.matches(":focus-visible")) x.blur();
        if (cmd === "volume" || cmd === "volumeSteps") {
          const relative = cmd === "volumeSteps";
          if (relative) {
            x.value = "0";
            this.paintRange(x);
            if (!level) return;
          }
          const request = relative
            ? { room: k, command: level > 0 ? "up" : "down", steps: Math.abs(level) }
            : { room: k, command: "set", level };
          this.service("audio", request).catch((err) => {
            this.say(err.message || "Could not adjust volume");
            this.queue();
          });
          return;
        }
        this.commitLevel(x, level);
      }
    });
  }

  /** Preserve input focus and resolve Escape inside the current panel. */
  bindKeyboard(root) {
    root.addEventListener("focusout", () => {
      if (this.needsPaint) this.queue();
    });
    root.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && (this.g?.fill || this.lightTap)) {
        e.preventDefault();
        this.cancelInteraction();
        return;
      }
      const light = this.lightFace(e.target);
      if (light && (e.key.toLowerCase() === "m" || (e.key === "F10" && e.shiftKey))) {
        e.preventDefault();
        if (!e.repeat) this.lightMenu(light);
        return;
      }
      if (e.key === "Enter" && e.target.id === "keys") {
        if (e.isComposing) return;
        e.preventDefault();
        if (!e.repeat) this.$('#sheet [data-a^="send:"]')?.click();
        return;
      }
      if (
        e.target.closest("[data-pad]") &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
      ) {
        e.preventDefault();
        const pad = e.target.closest("[data-pad]");
        if (!pad.disabled)
          this.act(
            "key:" +
              pad.dataset.pad +
              ":" +
              pad.dataset.player +
              ":" +
              e.key.slice(5).toLowerCase(),
          );
        return;
      }
      if (e.key === "Escape") {
        this.act("back");
        return;
      }
      if (e.key === "F10" && e.shiftKey && e.target.dataset.hold) {
        e.preventDefault();
        return this.act(e.target.dataset.hold);
      }
      if (e.target.closest(".hourly")) return;
      if (e.target.matches("input,select,textarea,[contenteditable=true]")) {
        this.canceledRange = null;
        return;
      }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        const down = e.key === "ArrowDown",
          g = this.gesture(0, 0, this.$(".body") || e.target);
        if (down ? g.down : g.up) {
          e.preventDefault();
          if (!e.repeat) this.vertical(g, down);
        }
      } else if (!this.stack.length && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        this.act(e.key === "ArrowLeft" ? "step:-1" : "step:1");
      }
    });
  }

  /** Capture scroll boundaries and the current AV owner at touch-down. */
  bindPointerStart(root) {
    root.addEventListener("contextmenu", (e) => {
      if (e.target.closest("[data-hold],.fill")) e.preventDefault();
    });
    root.addEventListener("pointerdown", (e) => {
      if (
        !this.d ||
        this.exit ||
        !e.isPrimary ||
        e.button !== 0 ||
        e.target.closest("input:not([data-range]),select,textarea,.hourly,summary,.chartArea")
      )
        return;
      const f = this.lightFace(e.target);
      if (!f) this.clearLightTap();
      this.block = 0;
      this.canceledRange = null;
      const hold = e.target.closest("button:not(:disabled)[data-hold]")?.dataset.hold;
      this.g = {
        ...this.gesture(e.clientX, e.clientY, e.target),
        id: e.pointerId,
        width: Math.max(1, this.clientWidth),
        downTime: e.timeStamp,
        pad: e.target.closest("[data-pad]")?.dataset.pad,
        el: e.target.closest("button") || e.target,
      };
      // A touch browser may retarget a tap in the narrow outside margin to
      // the nearest control. The press coordinates still identify the veil.
      const sheet = this.g.sheet && e.target.closest("#sheet");
      if (sheet && e.pointerType === "touch") {
        const r = sheet.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX >= r.right ||
          e.clientY < r.top ||
          e.clientY >= r.bottom
        ) {
          this.g.outsideSheet = true;
          this.g.pad = null;
          return;
        }
      }
      if (f) this.beginLight(this.g, f, e);
      if (this.g.pad) {
        if (this.g.el.disabled) {
          this.g = null;
          return;
        }
        this.g.player = this.g.el.dataset.player;
      }
      if (e.target.dataset.range && !f) this.g.range = { el: e.target, value: e.target.value };
      this.mountSlides(this.g);
      if (hold)
        this.hold = setTimeout(() => {
          if (
            !this.g ||
            this.g.id !== e.pointerId ||
            this.g.page !== this.page ||
            this.g.sheet !== this.stack.at(-1) ||
            !this.g.el?.isConnected ||
            this.g.el.disabled
          )
            return;
          this.block = Date.now() + 600;
          this.unmountSlides(this.g);
          this.g = null;
          this.touch = null;
          this.feedback(hold, "hold");
          this.act(hold);
        }, 510);
    });
  }

  // Native ranges retain keyboard and track behavior. A vertical slip or
  // system cancellation restores the starting value and never moves a sheet.
  cancelRangeDrag(range) {
    if (!range) return;
    this.canceledRange = range;
    range.el.value = range.value;
    this.paintRange(range.el);
  }

  /** Complete one swipe or hold and prevent the corresponding synthetic click. */
  bindPointerEnd(root) {
    root.addEventListener("pointermove", (e) => {
      const g = this.g;
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x,
        dy = e.clientY - g.y;
      if (!g.axis) {
        const span = Math.max(Math.abs(dx), Math.abs(dy));
        const fast =
          e.timeStamp - g.downTime < 36 && Math.min(Math.abs(dx), Math.abs(dy)) < span * 0.6;
        g.slop = fast ? 5 : 8;
        if (span < g.slop) return;
        if (g.fill?.held && (Math.abs(dx) > Math.abs(dy) * 1.1) === g.fill.vertical) return;
        g.axis = Math.abs(dx) > Math.abs(dy) * 1.1 ? "x" : "y";
        if (g.axis === "y") this.unmountSlides(g);
      }
      if (g.fill && g.axis === (g.fill.vertical ? "y" : "x")) {
        clearTimeout(this.hold);
        if (!g.levelDrag) g.fill.face.setPointerCapture(g.id);
        g.levelDrag = true;
        this.trackLevel(g, e);
        return;
      }
      clearTimeout(this.hold);
      if (g.range) {
        if (g.axis === "y") this.cancelRangeDrag(g.range);
        return;
      }
      if (g.pad && Math.max(Math.abs(dx), Math.abs(dy)) <= 22) {
        clearTimeout(g.timer);
        g.timer = null;
        g.dir = null;
      }
      if (g.pad && Math.max(Math.abs(dx), Math.abs(dy)) > 22) {
        const direction =
          Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
        // A long moving stroke is still one key. Start the initial repeat
        // wait only once the finger settles, and stop on a return to center.
        if (g.dir !== direction || (!g.count && Math.hypot(dx - g.anchorX, dy - g.anchorY) > 6)) {
          clearTimeout(g.timer);
          g.timer = null;
          g.anchorX = dx;
          g.anchorY = dy;
        }
        g.dir = direction;
        if (!g.timer) {
          const repeat = async () => {
            if (
              this.g !== g ||
              g.sheet !== this.stack.at(-1) ||
              g.dir !== direction ||
              !this.canKey(g.pad, g.player, g.dir) ||
              g.count >= 12
            )
              return;
            g.count++;
            this.block = Date.now() + 360;
            try {
              this.feedback("", g.dir);
              await this.service("remote", { room: g.pad, player: g.player, command: g.dir });
            } catch {
              this.say("Check the player in Devices");
              return;
            }
            if (this.g === g && g.dir === direction) g.timer = setTimeout(repeat, 215);
          };
          g.count ??= 0;
          g.timer = setTimeout(repeat, 480);
        }
      }
      if (!g.pad && !g.sheet && g.axis === "x") this.previewSlide(g, dx, e.timeStamp);
      if (
        !g.pad &&
        !g.sheet &&
        g.axis === "y" &&
        !g.range &&
        !matchMedia("(prefers-reduced-motion:reduce)").matches
      )
        this.revealPanel(g, dy);
      if (g.sheetEl) g.sheetEl.style.transform = "";
      if (
        g.sheet &&
        !g.pad &&
        g.axis === "y" &&
        (g.sheet[0] === "nav" ? dy < 0 && g.up : dy > 0 && g.down) &&
        !matchMedia("(prefers-reduced-motion:reduce)").matches
      ) {
        g.sheetEl = this.$("#sheet");
        g.sheetEl.style.transform = "translateY(" + dy + "px)";
      }
      if (!g.moved) {
        g.moved = true;
        try {
          g.el.setPointerCapture(g.id);
        } catch {}
      }
    });
    root.addEventListener("lostpointercapture", (e) => {
      if (this.g?.levelDrag && this.g.id === e.pointerId && this.g.fill.face === e.target)
        this.cancelInteraction();
    });
    root.addEventListener("pointercancel", (event) => {
      if (this.g && event.pointerId !== this.g.id) return;
      const g = this.g;
      this.stopDrag(this.g);
      if (this.g?.levelDrag || this.g?.fill?.held) {
        this.touch = null;
        this.queue();
      }
      if (this.g?.range) {
        this.cancelRangeDrag(this.g.range);
        this.touch = null;
      }
      this.g = null;
      clearTimeout(this.hold);
      clearTimeout(g?.timer);
      if (this.needsPaint) this.queue();
    });
    root.addEventListener("pointerup", (e) => {
      const g = this.g;
      if (!g || e.pointerId !== g.id) return;
      this.g = null;
      if (!g.slide) this.unmountSlides(g);
      clearTimeout(this.hold);
      clearTimeout(g.timer);
      if (this.needsPaint) this.queue();
      const dx = e.clientX - g.x,
        dy = e.clientY - g.y,
        h = Math.abs(dx) > Math.abs(dy) * 1.1;
      this.touch = null;
      const offset = g.preview ? g.offset : null;
      this.clearReveal(g);
      if (g.sheetEl) {
        g.closingFrom = g.sheetEl.style.transform;
        g.sheetEl.style.transform = "";
      }
      if (g.outsideSheet && !g.axis && Math.hypot(dx, dy) < 8) {
        this.block = Date.now() + 300;
        if (g.sheet === this.stack.at(-1)) this.hide();
        return;
      }
      if (g.fill && this.finishLight(g, e)) return;
      if (g.range) {
        if (g.axis === "y" || (!g.axis && !h && Math.abs(dy) >= 8)) this.cancelRangeDrag(g.range);
        return;
      }
      if (g.slide || (g.axis === "x" && !g.sheet && !g.pad && !g.levelDrag)) {
        this.block = Date.now() + 280;
        return this.releaseSlide(g, dx, e.timeStamp);
      }
      if (g.moved) this.block = Date.now() + 280;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 15) return;
      this.block = Date.now() + 300;
      if (g.pad) {
        if (g.count || g.sheet !== this.stack.at(-1) || this.media(g.pad).dest !== g.player) return;
        const key = h ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
        return this.act("key:" + g.pad + ":" + g.player + ":" + key);
      }
      if (h && g.sheet && g.sheet[0] !== "nav" && dx > 66 && Math.abs(dy) < dx * 0.52)
        return this.hide();
      if (h && !g.sheet && !g.axis && Math.abs(dx) >= 5)
        return this.releaseSlide(g, dx, e.timeStamp);
      else if (Math.abs(dy) >= 48 && Math.abs(dx) < Math.abs(dy) * 0.8) {
        this.vertical(g, dy > 0);
        if (offset !== null && this.stack.length) {
          const sheet = this.$("#sheet");
          sheet.getAnimations().forEach((animation) => animation.cancel());
          sheet.animate(
            [{ transform: "translateY(" + offset + "px)" }, { transform: "translateY(0)" }],
            { duration: 165, easing: "cubic-bezier(.22,.72,.29,1)" },
          );
        }
      }
    });
  }

  /** Keep card swipes separate from native scrolling and its momentum. */
  bindTouchFallback(root) {
    // A browser that takes over a native scroll sends pointercancel. Only
    // those touches reach this fallback. A handled pointerup clears it.
    root.addEventListener(
      "touchstart",
      (e) => {
        this.touch = null;
        if (e.touches.length !== 1) {
          this.stopDrag(this.g);
          if (this.g?.levelDrag || this.g?.fill?.held) {
            this.touch = null;
            this.queue();
          }
          if (this.g?.range) {
            this.cancelRangeDrag(this.g.range);
            this.touch = null;
          }
          this.g = null;
          clearTimeout(this.hold);
          return;
        }
        if (
          !this.d ||
          e.target.closest("input:not([data-range]),select,textarea,[data-pad],.chartArea,.hourly")
        )
          return;
        const t = e.touches[0];
        this.touch = this.g || this.gesture(t.clientX, t.clientY, e.target);
      },
      { passive: true },
    );
    // A fast swipe can leave Chromium tracking a fling even on a fixed
    // surface. The next tap then stops the fling instead of clicking a button.
    // Claim only drags on fixed surfaces. Scrollable lists and sliders keep
    // their native behavior, including pointercancel and the fallback below.
    root.addEventListener(
      "touchmove",
      (e) => {
        const g = this.g;
        if (!e.cancelable || e.touches.length !== 1 || !g || g.range || !g.up || !g.down) return;
        const t = e.touches[0];
        if (Math.hypot(t.clientX - g.x, t.clientY - g.y) >= 10) e.preventDefault();
      },
      { passive: false },
    );
    root.addEventListener(
      "touchcancel",
      () => {
        this.touch = null;
        if (this.needsPaint) this.queue();
      },
      { passive: true },
    );
    root.addEventListener(
      "touchend",
      (e) => {
        const g = this.touch;
        this.touch = null;
        if (this.needsPaint) this.queue();
        if (!g || !e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - g.x,
          dy = e.changedTouches[0].clientY - g.y;
        if (Math.abs(dy) < 48 || Math.abs(dx) >= Math.abs(dy) * 0.8) return;
        if (g.range) return this.cancelRangeDrag(g.range);
        this.block = Date.now() + 300;
        this.vertical(g, dy > 0);
      },
      { passive: true },
    );
  }
}
