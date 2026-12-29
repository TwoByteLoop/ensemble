/*
 * Follow one press through beginLight, trackLevel and finishLight. The gesture records
 * the whole press. Its fill property holds the lightControl details. A job remembers a
 * requested percentage until HA can report it. Actual device commands come
 * from lighting.py.
 */
/** Lighting input is relative to the last accepted or pending level. */
class LightGestures {
  /**
   * @param {string} key The slider ID, for example "device:light.demo_panel".
   * @param {number} reported Last known percentage from the device or the slider.
   * @returns {number} The requested percentage while a change is pending, otherwise reported.
   * The double question mark keeps zero, since zero is a real request to turn the light off.
   */
  requestedLevel(key, reported) {
    return this.adjustments?.get(key)?.value ?? reported;
  }

  // Keep a real button for switch and assistive activation. Physical taps
  // wait for a possible second tap; a drag, hold or navigation cancels it.
  lightFace(element) {
    const face = element.closest(".fill,.device.row");
    if (!face || element.closest(".lighting-access")) return null;
    const button = face.querySelector("button[data-a]:enabled");
    if (!button) return null;
    const [kind, id] = button.dataset.a.split(":");
    if (kind === "dev" && this.d.devices[id]?.kind !== "light") return null;
    if (!["dev", "light", "zlight"].includes(kind)) return null;
    return {
      face,
      button,
      vertical: face.matches(".demo-fill"),
      input: face.querySelector("input[data-range]"),
    };
  }

  // Cancel the single-tap timer. Send only if the same enabled button still belongs to the same
  // page and menu.
  clearLightTap(send = false) {
    const tap = this.lightTap;
    if (!tap) return;
    clearTimeout(tap.timer);
    this.lightTap = null;
    if (
      send &&
      this.d &&
      tap.page === this.page &&
      tap.sheet === this.stack.at(-1) &&
      tap.button.isConnected &&
      !tap.button.disabled &&
      !tap.button.closest("[inert]")
    )
      this.act(tap.button.dataset.a);
    if (this.needsPaint) this.queue();
  }

  // Remember where the press began and the brightness at that instant. Waiting without moving
  // reveals a label.
  beginLight(gesture, lightControl, event) {
    const pending = this.lightTap;
    // Both time and distance matter. Two quick touches on nearby but different controls are
    // separate commands.
    lightControl.second =
      pending?.button === lightControl.button &&
      event.timeStamp - pending.time <= 260 &&
      Math.hypot(gesture.x - pending.x, gesture.y - pending.y) <= 38;
    this.clearLightTap(!lightControl.second);
    gesture.fill = lightControl;
    if (!lightControl.input) return;
    // The slider value arrives as text. A leading plus converts it to a number before we do
    // arithmetic.
    lightControl.start = this.requestedLevel(
      lightControl.input.dataset.range,
      +lightControl.input.value,
    );
    lightControl.base = lightControl.current = lightControl.start;
    const box = lightControl.face.getBoundingClientRect();
    lightControl.travel = Math.max(
      1,
      lightControl.vertical
        ? box.height
        : lightControl.face.querySelector(".dim-track").getBoundingClientRect().width,
    );
    if (lightControl.vertical) {
      const page = this.d.pages[lightControl.button.dataset.a.split(":")[1]];
      lightControl.members = (page.composition?.lights || this.visibleLights(page)).map((id) => {
        const level = this.level(id),
          spec = page.lighting[id];
        return { level, spec, dim: spec.dim && !this.d.devices[id].on_off_only };
      });
    }
    this.hold = setTimeout(() => {
      if (this.g !== gesture || gesture.axis || !lightControl.face.isConnected) return;
      this.unmountSlides(gesture);
      lightControl.held = true;
      this.focusLight(lightControl, gesture.x);
      this.paintLevel(lightControl.input, lightControl.start);
    }, 300);
  }

  // A double-tap opens the relevant lamp, zone or scene controls. It sends no power command.
  lightMenu(lightControl) {
    this.clearLightTap();
    const [kind, id, , zone] = lightControl.button.dataset.a.split(":");
    if (kind === "dev") {
      if (this.stack.at(-1)?.[0] === "lamp") return this.act("back");
      return this.open(["lamp", id]);
    }
    if (zone) return this.open(["lightZone", id, zone]);
    return this.act("lights:" + id);
  }

  // Finish a drag immediately. For a quiet tap, allow a short second-tap window before switching
  // power.
  finishLight(gesture, event) {
    const lightControl = gesture.fill;
    if (gesture.levelDrag || lightControl.held) {
      if (gesture.levelDrag && lightControl.input && lightControl.face.isConnected) {
        this.trackLevel(gesture, event, true);
        if (lightControl.job && !lightControl.job.failed)
          this.sendLevel(lightControl.job, lightControl.current, true);
      }
      this.endLight(gesture);
      this.block = Date.now() + 300;
      return true;
    }
    if (gesture.axis || Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) >= 9)
      return false;
    this.block = Date.now() + 280;
    if (event.timeStamp - gesture.downTime >= 300) return true;
    if (lightControl.second) this.lightMenu(lightControl);
    else {
      const tap = (this.lightTap = {
        button: lightControl.button,
        page: gesture.page,
        sheet: gesture.sheet,
        time: event.timeStamp,
        x: event.clientX,
        y: event.clientY,
      });
      tap.timer = setTimeout(() => {
        if (this.lightTap === tap) this.clearLightTap(true);
      }, 260);
    }
    return true;
  }

  // Show the current percentage away from the finger. A horizontal row also puts the light name
  // in the sheet header.
  focusLight(lightControl, x) {
    if (!lightControl.face.classList.contains("adjusting")) {
      lightControl.face.classList.add("adjusting");
      if (!lightControl.vertical) {
        this.$("#app").classList.add("adjusting");
        const title = this.$("#sheetTitle");
        if (title) {
          this.$("#sheet").classList.add("dimming");
          lightControl.title = document.createElement("span");
          lightControl.title.className = "dim-name";
          lightControl.title.textContent =
            lightControl.button.querySelector("strong,.group-label")?.textContent || "Brightness";
          title.after(lightControl.title);
        }
      }
    }
    if (!lightControl.vertical) {
      const box = lightControl.face.getBoundingClientRect();
      const fraction = (x - box.left) / box.width;
      const side = lightControl.face.dataset.label;
      // Leave a small dead band at the center, so the number doesn't flicker.
      if (!side || fraction < 0.44 || fraction > 0.56)
        lightControl.face.dataset.label = fraction <= 0.5 ? "right" : "left";
    }
  }

  // Remove the temporary name and fill styling. On cancellation, stop sending outstanding
  // samples for this gesture.
  endLight(gesture, canceled = false) {
    const lightControl = gesture?.fill;
    if (!lightControl) return;
    if (
      canceled &&
      lightControl.job &&
      this.adjustments?.get(lightControl.job.key) === lightControl.job
    ) {
      // A live level may already have reached the device. Never issue a
      // compensating command over a physical switch or a new user's intent.
      clearTimeout(lightControl.job.timer);
      this.adjustments.delete(lightControl.job.key);
      this.queue();
    }
    lightControl.face.classList.remove("adjusting");
    delete lightControl.face.dataset.label;
    lightControl.title?.remove();
    this.$("#app").classList.remove("adjusting");
    this.$("#sheet").classList.remove("dimming");
    if (gesture.levelDrag) this.queue();
  }

  // Update the slider, accessible text and visible fill together. This step only changes the
  // display.
  paintLevel(input, value) {
    input.value = String(value);
    input.setAttribute("aria-valuetext", input.value + "%");
    const face = input.closest(".fill");
    face.style.setProperty("--v", value + "%");
    face.classList.toggle("engaged", value > 0);
    for (const span of face.querySelectorAll(".dim-percent")) span.textContent = value + "%";
  }

  // Convert distance since the press to a percentage change and show the resulting light count.
  trackLevel(gesture, event, release = false) {
    const lightControl = gesture.fill;
    if (!lightControl.input || lightControl.job?.failed) return;
    // Screen Y grows downward. Negating it makes an upward drag increase brightness just as a
    // rightward drag does.
    const coordinate = lightControl.vertical ? -event.clientY : event.clientX;
    if (lightControl.anchor == null) {
      const origin = lightControl.vertical ? -gesture.y : gesture.x;
      // Subtract the few pixels used to decide the gesture direction. This prevents a sudden
      // jump when dimming begins.
      lightControl.anchor = origin + Math.sign(coordinate - origin) * gesture.slop;
    }
    if (!release) this.focusLight(lightControl, event.clientX);
    // Moving half of the usable track adds 50 percentage points to the starting level, wherever
    // the finger first landed.
    const exact =
      lightControl.base + ((coordinate - lightControl.anchor) * 100) / lightControl.travel;
    const bounded = Math.min(+lightControl.input.max, Math.max(+lightControl.input.min, exact));
    if (bounded !== exact) {
      // A reversal responds immediately even after overshooting an end.
      lightControl.anchor = coordinate;
      lightControl.base = bounded;
    }
    const value = Math.round(bounded);
    if (value === lightControl.current) return;
    lightControl.current = value;
    this.paintLevel(lightControl.input, value);
    if (lightControl.members) {
      // If the brightest lamp starts at 80 and another at 40, a new peak of 60 predicts 30 for
      // the second lamp before individual limits.
      const peak = Math.max(
        0,
        ...lightControl.members.filter((member) => member.dim).map((member) => member.level),
      );
      const count = lightControl.members.filter(({ level, spec, dim }) => {
        if (!dim) return level;
        if (peak) return level && (spec.min || Math.round((level * value) / peak));
        return value && (spec.starter === "native" || spec.starter > 0);
      }).length;
      for (const span of lightControl.face.querySelectorAll(".dim-count"))
        span.textContent = count ? count + " on" : "Off";
    }
    lightControl.job ??= this.levelJob(lightControl.input.dataset.range);
    if (!release) this.sendLevel(lightControl.job, value, false);
  }

  // Translate the slider name into a device or scene command. Each new drag gets its own ID and
  // sequence of steps.
  levelJob(key) {
    const [kind, target, zone] = key.split(":");
    const command =
      kind === "mix"
        ? { room: target, operation: "dim", ...(zone ? { zone: decodeURIComponent(zone) } : {}) }
        : { device: target, operation: "device" };
    // Map gives each slider its own entry. The ??= operator creates this collection only on
    // first use.
    const changes = (this.adjustments ??= new Map());
    const previous = changes.get(key);
    clearTimeout(previous?.timer);
    const job = { key, command, step: 0, interval: 100, next: 0 };
    job.session = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    changes.set(key, job);
    return job;
  }

  // Send a single final adjustment for a keyboard change or a five-point button press.
  commitLevel(input, value) {
    return this.sendLevel(this.levelJob(input.dataset.range), value, true);
  }

  // Never build a queue of intermediate service calls. The newest sample
  // replaces the pending value. Release skips the timer and always confirms.
  sendLevel(job, value, final) {
    job.value = value;
    job.final = final;
    clearTimeout(job.timer);
    return this.flushLevel(job);
  }

  // Send at most one sample at a time for this job. If movement continues during the wait, pick
  // up the newest sample afterwards.
  async flushLevel(job) {
    // An older request can finish after a new drag starts. Compare the actual job objects before
    // clearing or updating anything.
    const current = () => this.adjustments?.get(job.key) === job && !!this.d;
    if (!current() || job.busy) return;
    const delay = job.next - performance.now();
    if (!job.final && delay > 0) {
      job.timer = setTimeout(() => this.flushLevel(job), delay);
      return;
    }
    job.busy = true;
    const { value, final } = job;
    const data = {
      ...job.command,
      level: value,
      dim_session: job.session,
      dim_step: job.step++,
      final,
    };
    const started = performance.now();
    try {
      // A single confirmed service call refreshes HA at release. Intermediate
      // values use HA's state events and don't rebuild the entire snapshot.
      if (final) {
        await this.service("set_lighting", data);
        for (let attempt = 0; attempt < 8 && current() && !this.levelMatches(data); attempt++)
          await new Promise((resolve) => setTimeout(resolve, 80));
      } else {
        await this.h.callService("ensemble", "set_lighting", data);
        const elapsed = performance.now() - started;
        // A slow response increases the gap between preview requests. The final release bypasses
        // this delay.
        job.interval = Math.min(400, Math.max(100, job.interval * 0.5 + elapsed * 0.75));
        job.next = started + job.interval;
      }
    } catch (error) {
      job.failed = true;
      if (current()) this.say(error.message || "Could not adjust brightness");
    } finally {
      // The finally block runs after success or failure, so one rejected service call cannot
      // leave the job permanently busy.
      job.busy = false;
      if (current()) {
        if (final || job.failed) {
          this.adjustments.delete(job.key);
          this.queue();
        } else if (job.final || value !== job.value) this.flushLevel(job);
      }
    }
  }

  // Check the reported lamp or group peak against the request with a small allowance for
  // hardware rounding.
  levelMatches(cmd) {
    if (cmd.device) return Math.abs(this.level(cmd.device) - cmd.level) <= 2;
    const lights = this.d.pages[cmd.room]?.lighting || {};
    const active = (!cmd.zone && this.d.pages[cmd.room]?.composition?.lights || Object.keys(lights)).filter(
      (id) => lights[id].dim && (!cmd.zone || lights[id].zone === cmd.zone),
    );
    return Math.abs(Math.max(0, ...active.map((id) => this.level(id))) - cmd.level) <= 2;
  }
}
