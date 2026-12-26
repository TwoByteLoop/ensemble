/** Pointer direction, scrolling, hold and swipe recognition. */
class Gestures {
  // Let inner lists scroll until the swipe reaches the relevant boundary.
  gesture(x, y, target) {
    const g = { x, y, page: this.page, sheet: this.stack.at(-1), up: true, down: true };
    for (let node = target; node && node !== this.shadowRoot; node = node.parentElement) {
      if (
        !node.matches(".body,.results,.content,.wrap") ||
        node.scrollHeight <= node.clientHeight + 2
      )
        continue;
      if (!/auto|scroll/.test(getComputedStyle(node).overflowY)) continue;
      if (node.scrollTop > 2) g.down = false;
      if (node.scrollTop + node.clientHeight < node.scrollHeight - 2) g.up = false;
    }
    return g;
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
          { transform: "translateY(0)", opacity: 1 },
          { transform: "translateY(" + (top ? "-" : "") + "105%)", opacity: 0.15 },
        ],
        { duration: 180, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" },
      ));
      anim.onfinish = () => {
        if (this.exit === anim) this.hide();
      };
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

  /** Keep taps, edits and completed range changes distinct. */
  bindControls(root) {
    root.addEventListener("click", (e) => {
      if (this.exit || Date.now() < (this.block || 0)) {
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
      this.act(a.dataset.a);
    });
    root.addEventListener("input", (e) => {
      const x = e.target;
      if (x.id === "q") {
        this.query = x.value;
        this.$(".results").innerHTML = this.roomList();
      }
      if (x.id === "stationNumber") this.channelDraft = x.value;
      if (x.id === "stationName") this.nameDraft = x.value;
      if (x.id === "channel") this.digits = x.value;
      if (x.closest(".fill")) this.paintLevel(x, Number(x.value));
      if (x.dataset.range) x.style.setProperty("--pct", x.value + "%");
    });
    root.addEventListener("change", (e) => {
      const x = e.target;
      if (x.id === "hapticChoice") {
        this.hapticChoice = x.value;
        this.preference("haptic", x.value === "default" ? null : x.value);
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
          x.style.setProperty("--pct", x.value + "%");
          this.canceledRange = null;
          x.blur();
          return;
        }
        const [cmd, k, z] = x.dataset.range.split(":"),
          level = Number(x.value);
        x.blur();
        if (cmd === "volume") {
          this.service("audio", { room: k, command: "set", level }).catch((err) => {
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
      if (e.key === "Enter" && e.target.id === "keys") {
        e.preventDefault();
        this.$('#sheet [data-a^="send:"]')?.click();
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
      if (e.target.matches("input,select")) {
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
      if (e.target.closest("[data-hold]")) e.preventDefault();
    });
    root.addEventListener("pointerdown", (e) => {
      if (
        !this.d ||
        this.exit ||
        !e.isPrimary ||
        e.button !== 0 ||
        e.target.closest("input:not([data-range]),select,.chips,.hourly,details,.chartArea")
      )
        return;
      this.block = 0;
      this.canceledRange = null;
      const hold = e.target.closest("button:not(:disabled)[data-hold]")?.dataset.hold;
      this.g = {
        ...this.gesture(e.clientX, e.clientY, e.target),
        id: e.pointerId,
        pad: e.target.closest("[data-pad]")?.dataset.pad,
        el: e.target.closest("button") || e.target,
      };
      const face = e.target.closest(".fill");
      if (face && !e.target.closest(".details")) {
        const input = face.querySelector("input[data-range]");
        // A dormant group has a toggle but cannot start a set of dimmers by dragging.
        this.g.fill = { face, input, vertical: face.classList.contains("demo-fill") };
      }
      if (this.g.pad) {
        if (this.g.el.disabled) {
          this.g = null;
          return;
        }
        this.g.player = this.g.el.dataset.player;
      }
      if (e.target.dataset.range) this.g.range = { el: e.target, value: e.target.value };
      if (hold)
        this.hold = setTimeout(() => {
          this.block = Date.now() + 600;
          this.g = null;
          this.touch = null;
          this.act(hold);
        }, 510);
    });
  }

  /** Complete one swipe or hold and prevent the corresponding synthetic click. */
  bindPointerEnd(root) {
    root.addEventListener("pointermove", (e) => {
      const g = this.g;
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x,
        dy = e.clientY - g.y;
      if (Math.hypot(dx, dy) < 9 && !g.axis) return;
      if (g.fill) {
        g.axis ??= Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        if (g.axis === (g.fill.vertical ? "y" : "x")) {
          clearTimeout(this.hold);
          if (!g.levelDrag) g.fill.face.setPointerCapture(g.id);
          g.levelDrag = true;
          if (g.fill.input) this.trackLevel(g.fill, e);
          return;
        }
      }
      clearTimeout(this.hold);
      if (g.range) {
        if (Math.abs(dy) > Math.abs(dx)) this.canceledRange = g.range;
        return;
      }
      if (g.pad && Math.max(Math.abs(dx), Math.abs(dy)) > 22) {
        g.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
        if (!g.timer) {
          const repeat = async () => {
            if (
              this.g !== g ||
              g.sheet !== this.stack.at(-1) ||
              this.media(g.pad).dest !== g.player ||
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
            if (this.g === g) g.timer = setTimeout(repeat, 215);
          };
          g.count = 0;
          g.timer = setTimeout(repeat, 480);
        }
      }
      if (!g.moved) {
        g.moved = true;
        try {
          g.el.setPointerCapture(g.id);
        } catch {}
      }
    });
    root.addEventListener("pointercancel", () => {
      if (this.g?.levelDrag) {
        this.touch = null;
        this.queue();
      }
      if (this.g?.range) this.canceledRange = this.g.range;
      this.g = null;
      clearTimeout(this.hold);
      if (this.needsPaint) this.queue();
    });
    root.addEventListener("pointerup", (e) => {
      const g = this.g;
      if (!g || e.pointerId !== g.id) return;
      this.g = null;
      clearTimeout(this.hold);
      if (this.needsPaint) this.queue();
      const dx = e.clientX - g.x,
        dy = e.clientY - g.y,
        h = Math.abs(dx) > Math.abs(dy) * 1.1;
      this.touch = null;
      if (g.levelDrag) {
        this.block = Date.now() + 300;
        if (g.fill.input && g.fill.face.isConnected) {
          const value = this.trackLevel(g.fill, e);
          this.commitLevel(g.fill.input, value);
        }
        return;
      }
      if (g.range) {
        if (h || Math.abs(dy) < 10) return;
        this.canceledRange = g.range;
      }
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 15) return;
      this.block = Date.now() + 300;
      if (g.pad) {
        if (g.count || g.sheet !== this.stack.at(-1) || this.media(g.pad).dest !== g.player) return;
        const key = h ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
        return this.act("key:" + g.pad + ":" + g.player + ":" + key);
      }
      if (h && g.sheet && g.sheet[0] !== "nav" && dx > 66 && Math.abs(dy) < dx * 0.52)
        return this.hide();
      if (h && !g.sheet && Math.abs(dx) > 48) this.act(dx < 0 ? "step:1" : "step:-1");
      else if (Math.abs(dy) >= 48 && Math.abs(dx) < Math.abs(dy) * 0.8) this.vertical(g, dy > 0);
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
          if (this.g?.levelDrag) {
            this.touch = null;
            this.queue();
          }
          if (this.g?.range) this.canceledRange = this.g.range;
          this.g = null;
          clearTimeout(this.hold);
          return;
        }
        if (
          !this.d ||
          e.target.closest("input:not([data-range]),select,[data-pad],.chips,.chartArea")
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
        if (g.range) this.canceledRange = g.range;
        this.block = Date.now() + 300;
        this.vertical(g, dy > 0);
      },
      { passive: true },
    );
  }
}
