/*
 * One press can produce several browser events. Pointer events carry a position and an ID for a
 * finger, stylus or mouse. Touch events help when the phone takes over scrolling. A browser may
 * then send a click as well. This file makes those signals count as one interaction.
 */
/** Pointer direction, scrolling, hold and swipe recognition. */
class Gestures {
  // Let inner lists scroll until the swipe reaches the relevant boundary.
  gesture(x, y, target) {
    const gesture = { x, y, page: this.page, sheet: this.stack.at(-1), up: true, down: true };
    for (let node = target; node && node !== this.shadowRoot; node = node.parentElement) {
      if (
        !node.matches("main,.body,.results,.content,.wrap,.companion,.hero,.chips") ||
        node.scrollHeight <= node.clientHeight + 2
      )
        continue;
      if (!/auto|scroll/.test(getComputedStyle(node).overflowY)) continue;
      if (node.scrollTop > 2) gesture.down = false;
      if (node.scrollTop + node.clientHeight < node.scrollHeight - 2) gesture.up = false;
    }
    gesture.started = performance.now();
    return gesture;
  }

  // Preview the same panel that will open, without starting requests, adding
  // history, moving focus or turning the pointer target inert during the drag.
  revealPanel(gesture, distanceY) {
    const down = distanceY > 0;
    const parts = down
      ? ["nav"]
      : this.d.pages[gesture.page]?.area
        ? ["destination", gesture.page]
        : gesture.page === "security"
          ? ["recent"]
          : ["active"];
    const veil = this.$("#veil");
    if (
      !(down ? gesture.down : gesture.up) ||
      !this.panelAvailable(parts) ||
      this.exit ||
      this.stack.length ||
      this.page !== gesture.page
    ) {
      this.clearReveal(gesture);
      return;
    }
    if (gesture.preview !== parts[0]) {
      veil.classList.add("revealing");
      veil.inert = true;
      veil.hidden = false;
      gesture.preview = parts[0];
      this.draw(false, parts);
      const bounds = this.$("#sheet").getBoundingClientRect();
      const box = this.getBoundingClientRect();
      gesture.travel = down ? bounds.bottom - box.top : box.bottom - bounds.top;
    }
    // Clamp travel to one full sheet. Dragging farther should not pull the sheet past its open
    // position.
    const progress = Math.min(1, Math.abs(distanceY) / Math.max(1, gesture.travel));
    gesture.offset = (down ? -1 : 1) * gesture.travel * (1 - progress);
    this.$("#sheet").style.transform = "translateY(" + gesture.offset + "px)";
    veil.style.opacity = String(Math.min(1, progress * 3));
  }

  // Return a half-open preview to its resting position and allow the next real panel to receive
  // focus.
  clearReveal(gesture) {
    if (!gesture?.preview) return;
    const veil = this.$("#veil");
    if (!this.stack.length) {
      veil.hidden = true;
      this.$("#sheet").textContent = "";
    }
    this.$("#sheet").style.transform = "";
    veil.style.opacity = "";
    veil.inert = false;
    veil.classList.remove("revealing");
    gesture.preview = null;
  }

  // Top navigation closes upward. Scene controls and other sheets close downward.
  vertical(gesture, down) {
    if (
      this.exit ||
      !this.d ||
      gesture.page !== this.page ||
      gesture.sheet !== this.stack.at(-1) ||
      !(down ? gesture.down : gesture.up)
    )
      return;
    if (gesture.sheet) {
      if (down && gesture.sheet[0] === "playingInfo") return this.act("back");
      const top = gesture.sheet[0] === "nav";
      if (top === down) return;
      if (matchMedia("(prefers-reduced-motion:reduce)").matches) return this.hide();
      const anim = (this.exit = this.$("#sheet").animate(
        [
          { transform: gesture.closingFrom || "translateY(0)", opacity: 1 },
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
      const direction = input.dataset.direction;
      if ((direction === "up" && input.value < 0) || (direction === "down" && input.value > 0))
        input.value = "0";
      const steps = Number(input.value);
      const text = volumeStepText(steps);
      input.style.setProperty("--pct", 50 + (50 * steps) / Number(input.max) + "%");
      input.setAttribute("aria-valuetext", text);
      input.closest(".volume").querySelector("output").value = steps ? text : input.dataset.idle;
      return;
    }
    input.style.setProperty("--pct", input.value + "%");
    input.setAttribute("aria-valuetext", input.value + "%");
    if (/^(volume|systemVolume):/.test(input.dataset.range)) {
      const readout = input.closest(".volume:not(.is-muted)")?.querySelector("output");
      if (readout) readout.value = input.value + "%";
    }
  }

  /**
   * Choose one arrow for a pad tap or a swipe. The larger distance wins. A tie uses the
   * vertical direction, and a negative vertical distance means up.
   */
  padDirection(horizontal, vertical) {
    if (Math.abs(horizontal) > Math.abs(vertical)) return horizontal < 0 ? "left" : "right";
    return vertical < 0 ? "up" : "down";
  }

  /**
   * Handle the final value after editing ends. This is the point where a slider can send its
   * settled value or a newly selected photo can enter the editor.
   */
  commitControlChange(event) {
    const input = event.target;
    if (input.id === "studioPhoto" && input.files[0]) {
      const session = this.studio,
        file = input.files[0];
      if (!session?.edit || !this.d?.admin || session.step !== 2) return;
      const editor = session.edit;
      const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[file.type];
      if (!ext || file.size > 12000000) return this.say("Use a JPG, PNG or WebP up to 12 MB.");
      // Read a selected picture in the browser. The editor may close while this runs, so check
      // the same draft again in onload.
      const reader = new FileReader();
      reader.onload = () => {
        if (
          this.studio !== session ||
          !this.d?.admin ||
          session.edit !== editor ||
          session.step !== 2 ||
          this.stack.at(-1)?.[0] !== "studio"
        )
          return;
        const name = "scene_" + Date.now() + "." + ext;
        session.pictures[name] = reader.result.split(",")[1];
        session.photos.push(name);
        session.edit.background = name;
        this.draw(true);
      };
      reader.readAsDataURL(file);
      return;
    }
    if (input.dataset.filter) {
      this.filters[input.dataset.filter] = input.value;
      this.draw(true);
    }
    if (input.dataset.range) {
      // Mobile browsers can emit change after a scroll canceled the pointer.
      if (this.canceledRange?.el === input) {
        input.value = this.canceledRange.value;
        this.paintRange(input);
        this.canceledRange = null;
        input.blur();
        return;
      }
      const [cmd, targetId] = input.dataset.range.split(":"),
        level = Number(input.value);
      if (!input.matches(":focus-visible")) input.blur();
      if (cmd === "systemVolume") return this.systemAction(targetId, "volume", level);
      if (cmd === "volume" || cmd === "volumeSteps") {
        const relative = cmd === "volumeSteps";
        if (relative) {
          input.value = "0";
          this.paintRange(input);
          if (!level) return;
        }
        const request = relative
          ? { room: targetId, command: level > 0 ? "up" : "down", steps: Math.abs(level) }
          : { room: targetId, command: "set", level };
        this.service("audio", request).catch((err) => {
          this.say(err.message || "Could not adjust volume");
          this.queue();
        });
        return;
      }
      this.commitLevel(input, level);
    }
  }

  /** Keep taps, edits and completed range changes distinct. */
  bindControls(root) {
    // Listen on the shared root. A click on an icon travels up to this listener, even after a
    // repaint replaced the original button.
    root.addEventListener("click", (event) => {
      if (this.exit || (event.detail && Date.now() < (this.block || 0))) {
        event.preventDefault();
        return;
      }
      if (event.target === this.$("#veil")) return this.hide();
      const button = event.target.closest("button[data-a]");
      if (!button || button.disabled) return;
      if (button.dataset.pad && event.detail) {
        // Measure from the center in fractions of the pad. The left edge is −0.5.
        // The middle half on both axes counts as Select. Outside it, the larger
        // offset chooses horizontal or vertical movement. A tie goes vertical.
        const bounds = button.getBoundingClientRect(),
          offsetX = (event.clientX - bounds.left) / bounds.width - 0.5,
          offsetY = (event.clientY - bounds.top) / bounds.height - 0.5;
        if (Math.max(Math.abs(offsetX), Math.abs(offsetY)) > 0.25) {
          const key = this.padDirection(offsetX, offsetY);
          return this.act("key:" + button.dataset.pad + ":" + button.dataset.player + ":" + key);
        }
      }
      const command = button.dataset.a;
      if (/^(dev:|z?light:)/.test(command)) {
        const now = performance.now();
        // A switch can flip from "default" to "off" between two clicks. Remove
        // that changing word from the comparison key. For 280 ms a repeat click
        // on the same target counts as the same press. Other lamps still work.
        const target = command.replace(/^(z?light:[^:]+):(?:toggle|default|off)(?=:|$)/, "$1");
        if (this.lastToggle?.target === target && now - this.lastToggle.time < 280) return;
        this.lastToggle = { target, time: now };
      }
      this.act(command);
    });
    // Input fires while a person edits or slides. This handler updates the local display as each
    // value changes.
    root.addEventListener("input", (event) => {
      const input = event.target;
      if (input.hasAttribute("data-bind")) this.studioChange(input);
      if (input.id === "q") {
        this.query = input.value;
        this.$(".finder .clear").hidden = !input.value;
        this.$(".results").innerHTML = this.roomList();
      }
      if (input.id === "stationNumber") this.channelDraft = input.value;
      if (input.id === "stationName") this.nameDraft = input.value;
      if (input.id === "channel") this.digits = input.value;
      if (input.closest(".fill")) this.paintLevel(input, Number(input.value));
      if (input.dataset.range) {
        if (this.canceledRange?.el === input) input.value = this.canceledRange.value;
        this.paintRange(input);
      }
    });
    // Change signals a committed value. Audio sends one request here, while a light drag can
    // also send previews during movement.
    root.addEventListener("change", (event) => this.commitControlChange(event));
  }

  /** Preserve input focus and resolve Escape inside the current panel. */
  bindKeyboard(root) {
    root.addEventListener("focusout", () => {
      if (this.needsPaint) this.queue();
    });
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && (this.g?.fill || this.lightTap)) {
        event.preventDefault();
        this.cancelInteraction();
        return;
      }
      const light = this.lightFace(event.target);
      if (light && (event.key.toLowerCase() === "m" || (event.key === "F10" && event.shiftKey))) {
        event.preventDefault();
        if (!event.repeat) this.lightMenu(light);
        return;
      }
      if (event.key === "Enter" && event.target.id === "keys") {
        if (event.isComposing) return;
        event.preventDefault();
        if (!event.repeat) this.$('#sheet [data-a^="send:"]')?.click();
        return;
      }
      if (
        event.target.closest("[data-pad]") &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
      ) {
        event.preventDefault();
        const pad = event.target.closest("[data-pad]");
        if (!pad.disabled)
          this.act(
            "key:" +
              pad.dataset.pad +
              ":" +
              pad.dataset.player +
              ":" +
              event.key.slice(5).toLowerCase(),
          );
        return;
      }
      if (event.key === "Escape") {
        this.act("back");
        return;
      }
      if (event.key === "F10" && event.shiftKey && event.target.dataset.hold) {
        event.preventDefault();
        return this.act(event.target.dataset.hold);
      }
      if (event.target.closest(".hourly")) return;
      if (event.target.matches("input,select,textarea,[contenteditable=true]")) {
        this.canceledRange = null;
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const down = event.key === "ArrowDown",
          gesture = this.gesture(0, 0, this.$(".body") || event.target);
        if (down ? gesture.down : gesture.up) {
          event.preventDefault();
          if (!event.repeat) this.vertical(gesture, down);
        }
      } else if (!this.stack.length && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault();
        this.act(event.key === "ArrowLeft" ? "step:-1" : "step:1");
      }
    });
  }

  /** Capture scroll boundaries and the current AV owner at touch-down. */
  bindPointerStart(root) {
    root.addEventListener("contextmenu", (event) => {
      if (event.target.closest("[data-hold],.fill")) event.preventDefault();
    });
    root.addEventListener("pointerdown", (event) => {
      if (
        !this.d ||
        this.exit ||
        !event.isPrimary ||
        event.button !== 0 ||
        event.target.closest("input:not([data-range]),select,textarea,.hourly,.system-stations,summary,.chartArea")
      )
        return;
      const lightControl = this.lightFace(event.target);
      if (!lightControl) this.clearLightTap();
      this.block = 0;
      this.canceledRange = null;
      const hold = event.target.closest("button:not(:disabled)[data-hold]")?.dataset.hold;
      // Keep this pointer's ID and original menu. Later events from another finger must not
      // finish this gesture.
      this.g = {
        ...this.gesture(event.clientX, event.clientY, event.target),
        id: event.pointerId,
        width: Math.max(1, this.clientWidth),
        downTime: event.timeStamp,
        pad: event.target.closest("[data-pad]")?.dataset.pad,
        el: event.target.closest("button") || event.target,
      };
      // A touch browser may retarget a tap in the narrow outside margin to
      // the nearest control. The press coordinates still identify the veil.
      const sheet = this.g.sheet && event.target.closest("#sheet");
      if (sheet && event.pointerType === "touch") {
        const bounds = sheet.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX >= bounds.right ||
          event.clientY < bounds.top ||
          event.clientY >= bounds.bottom
        ) {
          this.g.outsideSheet = true;
          this.g.pad = null;
          return;
        }
      }
      if (lightControl) this.beginLight(this.g, lightControl, event);
      if (this.g.pad) {
        if (this.g.el.disabled) {
          this.g = null;
          return;
        }
        this.g.player = this.g.el.dataset.player;
      }
      if (event.target.dataset.range && !lightControl)
        this.g.range = { el: event.target, value: event.target.value };
      this.mountSlides(this.g);
      if (hold)
        this.hold = setTimeout(() => {
          if (
            !this.g ||
            this.g.id !== event.pointerId ||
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

  /**
   * Start or continue a held arrow. A change of direction cancels the old timer. Each repeat
   * checks that the same gesture still owns the pad before sending another key.
   */
  repeatPadKey(gesture, distanceX, distanceY) {
    // The distance check has already ruled out a tap in the middle. From here on,
    // the only question is which arrow the finger is pointing toward.
    const direction = this.padDirection(distanceX, distanceY);
    // A long moving stroke is still one key. Start the initial repeat
    // wait only once the finger settles, and stop on a return to center.
    if (
      gesture.dir !== direction ||
      (!gesture.count && Math.hypot(distanceX - gesture.anchorX, distanceY - gesture.anchorY) > 6)
    ) {
      clearTimeout(gesture.timer);
      gesture.timer = null;
      gesture.anchorX = distanceX;
      gesture.anchorY = distanceY;
    }
    gesture.dir = direction;
    if (!gesture.timer) {
      const repeat = async () => {
        if (
          this.g !== gesture ||
          gesture.sheet !== this.stack.at(-1) ||
          gesture.dir !== direction ||
          !this.canKey(gesture.pad, gesture.player, gesture.dir) ||
          gesture.count >= 12
        )
          return;
        gesture.count++;
        this.block = Date.now() + 360;
        try {
          this.feedback("", gesture.dir);
          if (gesture.sheet?.[0] === "systemRemote")
            await this.systemAction(gesture.pad, "key", gesture.dir);
          else await this.service("remote", {
            room: gesture.pad,
            player: gesture.player,
            command: gesture.dir,
          });
        } catch {
          this.say("Check the player in Devices");
          return;
        }
        if (this.g === gesture && gesture.dir === direction)
          gesture.timer = setTimeout(repeat, 215);
      };
      gesture.count ??= 0;
      gesture.timer = setTimeout(repeat, 480);
    }
  }

  /**
   * Track one moving pointer by its ID. Let the first clear movement decide whether the user is
   * adjusting a value, swiping between scenes or moving a panel.
   */
  movePointer(event) {
    const gesture = this.g;
    if (!gesture || event.pointerId !== gesture.id) return;
    const distanceX = event.clientX - gesture.x,
      distanceY = event.clientY - gesture.y;
    if (!gesture.axis) {
      const span = Math.max(Math.abs(distanceX), Math.abs(distanceY));
      const fast =
        event.timeStamp - gesture.downTime < 36 &&
        Math.min(Math.abs(distanceX), Math.abs(distanceY)) < span * 0.6;
      // Ignore small hand movements until there is enough distance to choose a direction. A
      // fast straight stroke needs fewer pixels.
      gesture.slop = fast ? 5 : 8;
      if (span < gesture.slop) return;
      if (
        gesture.fill?.held &&
        Math.abs(distanceX) > Math.abs(distanceY) * 1.1 === gesture.fill.vertical
      )
        return;
      gesture.axis = Math.abs(distanceX) > Math.abs(distanceY) * 1.1 ? "x" : "y";
      if (gesture.axis === "y") this.unmountSlides(gesture);
    }
    // A tile dims vertically and a row dims horizontally. Capturing the pointer keeps the same
    // control in charge if the finger leaves it.
    if (gesture.fill && gesture.axis === (gesture.fill.vertical ? "y" : "x")) {
      clearTimeout(this.hold);
      if (!gesture.levelDrag) gesture.fill.face.setPointerCapture(gesture.id);
      gesture.levelDrag = true;
      this.trackLevel(gesture, event);
      return;
    }
    clearTimeout(this.hold);
    if (gesture.range) {
      if (gesture.axis === "y") this.cancelRangeDrag(gesture.range);
      return;
    }
    if (gesture.pad && Math.max(Math.abs(distanceX), Math.abs(distanceY)) <= 22) {
      clearTimeout(gesture.timer);
      gesture.timer = null;
      gesture.dir = null;
    }
    if (gesture.pad && Math.max(Math.abs(distanceX), Math.abs(distanceY)) > 22) {
      this.repeatPadKey(gesture, distanceX, distanceY);
    }
    if (!gesture.pad && !gesture.sheet && gesture.axis === "x")
      this.previewSlide(gesture, distanceX, event.timeStamp);
    if (
      !gesture.pad &&
      !gesture.sheet &&
      gesture.axis === "y" &&
      !gesture.range &&
      !matchMedia("(prefers-reduced-motion:reduce)").matches
    )
      this.revealPanel(gesture, distanceY);
    if (gesture.sheetEl) gesture.sheetEl.style.transform = "";
    if (
      gesture.sheet &&
      !gesture.pad &&
      gesture.axis === "y" &&
      (gesture.sheet[0] === "nav" ? distanceY < 0 && gesture.up : distanceY > 0 && gesture.down) &&
      !matchMedia("(prefers-reduced-motion:reduce)").matches
    ) {
      gesture.sheetEl = this.$("#sheet");
      gesture.sheetEl.style.transform = "translateY(" + distanceY + "px)";
    }
    if (!gesture.moved) {
      gesture.moved = true;
      try {
        gesture.el.setPointerCapture(gesture.id);
      } catch {}
    }
  }

  /**
   * Finish a tap or drag once the finger lifts. Clear the pending timers before dispatching a
   * command so a held key cannot repeat on the next screen.
   */
  releasePointer(event) {
    const gesture = this.g;
    if (!gesture || event.pointerId !== gesture.id) return;
    this.g = null;
    if (!gesture.slide) this.unmountSlides(gesture);
    clearTimeout(this.hold);
    clearTimeout(gesture.timer);
    if (this.needsPaint) this.queue();
    const distanceX = event.clientX - gesture.x,
      distanceY = event.clientY - gesture.y,
      isHorizontal = Math.abs(distanceX) > Math.abs(distanceY) * 1.1;
    this.touch = null;
    const offset = gesture.preview ? gesture.offset : null;
    this.clearReveal(gesture);
    if (gesture.sheetEl) {
      gesture.closingFrom = gesture.sheetEl.style.transform;
      gesture.sheetEl.style.transform = "";
    }
    if (gesture.outsideSheet && !gesture.axis && Math.hypot(distanceX, distanceY) < 8) {
      this.block = Date.now() + 300;
      if (gesture.sheet === this.stack.at(-1)) this.hide();
      return;
    }
    if (gesture.fill && this.finishLight(gesture, event)) return;
    if (gesture.range) {
      if (gesture.axis === "y" || (!gesture.axis && !isHorizontal && Math.abs(distanceY) >= 8))
        this.cancelRangeDrag(gesture.range);
      return;
    }
    if (
      gesture.slide ||
      (gesture.axis === "x" && !gesture.sheet && !gesture.pad && !gesture.levelDrag)
    ) {
      this.block = Date.now() + 280;
      return this.releaseSlide(gesture, distanceX, event.timeStamp);
    }
    if (gesture.moved) this.block = Date.now() + 280;
    if (Math.max(Math.abs(distanceX), Math.abs(distanceY)) < 15) return;
    this.block = Date.now() + 300;
    if (gesture.pad) {
      if (
        gesture.count ||
        gesture.sheet !== this.stack.at(-1) ||
        (gesture.sheet?.[0] === "systemRemote"
          ? this.sceneSystem(gesture.pad, gesture.sheet[2])?.current
          : this.media(gesture.pad).dest) !== gesture.player
      )
        return;
      const key = isHorizontal ? (distanceX > 0 ? "right" : "left") : distanceY > 0 ? "down" : "up";
      return this.act("key:" + gesture.pad + ":" + gesture.player + ":" + key);
    }
    if (
      isHorizontal &&
      gesture.sheet &&
      gesture.sheet[0] !== "nav" &&
      distanceX > 66 &&
      Math.abs(distanceY) < distanceX * 0.52
    )
      return this.hide();
    if (isHorizontal && !gesture.sheet && !gesture.axis && Math.abs(distanceX) >= 5)
      return this.releaseSlide(gesture, distanceX, event.timeStamp);
    else if (Math.abs(distanceY) >= 48 && Math.abs(distanceX) < Math.abs(distanceY) * 0.8) {
      this.vertical(gesture, distanceY > 0);
      if (offset !== null && this.stack.length) {
        const sheet = this.$("#sheet");
        sheet.getAnimations().forEach((animation) => animation.cancel());
        sheet.animate(
          [{ transform: "translateY(" + offset + "px)" }, { transform: "translateY(0)" }],
          { duration: 165, easing: "cubic-bezier(.22,.72,.29,1)" },
        );
      }
    }
  }
  /** Complete one swipe or hold and prevent the corresponding synthetic click. */
  bindPointerEnd(root) {
    root.addEventListener("pointermove", (event) => this.movePointer(event));
    root.addEventListener("lostpointercapture", (event) => {
      if (this.g?.levelDrag && this.g.id === event.pointerId && this.g.fill.face === event.target)
        this.cancelInteraction();
    });
    // The browser might take over for native scrolling. Clean up the preview and stop any
    // repeating key before deciding whether touchend can finish a swipe.
    root.addEventListener("pointercancel", (event) => {
      if (this.g && event.pointerId !== this.g.id) return;
      const gesture = this.g;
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
      clearTimeout(gesture?.timer);
      if (this.needsPaint) this.queue();
    });
    // Release the gesture before dispatching. The next screen is then free to repaint or accept
    // another press.
    root.addEventListener("pointerup", (event) => this.releasePointer(event));
  }

  /** Keep card swipes separate from native scrolling and its momentum. */
  bindTouchFallback(root) {
    // A browser that takes over a native scroll sends pointercancel. Only
    // those touches reach this fallback. A handled pointerup clears it.
    root.addEventListener(
      "touchstart",
      (event) => {
        this.touch = null;
        if (event.touches.length !== 1) {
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
          event.target.closest(
            "input:not([data-range]),select,textarea,[data-pad],.chartArea,.hourly,.system-stations",
          )
        )
          return;
        const touch = event.touches[0];
        this.touch = this.g || this.gesture(touch.clientX, touch.clientY, event.target);
      },
      { passive: true },
    );
    // A fast swipe can leave Chromium tracking a fling even on a fixed
    // surface. The next tap then stops the fling instead of clicking a button.
    // Claim only drags on fixed surfaces. Scrollable lists and sliders keep
    // their native behavior, including pointercancel and the fallback below.
    root.addEventListener(
      "touchmove",
      (event) => {
        const gesture = this.g;
        if (
          !event.cancelable ||
          event.touches.length !== 1 ||
          !gesture ||
          gesture.range ||
          !gesture.up ||
          !gesture.down
        )
          return;
        const touch = event.touches[0];
        if (Math.hypot(touch.clientX - gesture.x, touch.clientY - gesture.y) >= 10)
          event.preventDefault();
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
      (event) => {
        const gesture = this.touch;
        this.touch = null;
        if (this.needsPaint) this.queue();
        if (!gesture || !event.changedTouches.length || event.target.closest(".neighbors")?.scrollingNearby) return;
        const distanceX = event.changedTouches[0].clientX - gesture.x,
          distanceY = event.changedTouches[0].clientY - gesture.y;
        if (Math.abs(distanceY) < 48 || Math.abs(distanceX) >= Math.abs(distanceY) * 0.8) return;
        if (gesture.range) return this.cancelRangeDrag(gesture.range);
        this.block = Date.now() + 300;
        this.vertical(gesture, distanceY > 0);
      },
      { passive: true },
    );
  }
}
