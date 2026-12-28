/** Lighting input is relative to the last accepted or pending level. */
class LightGestures {
  requestedLevel(key, reported) {
    return this.adjustments?.get(key)?.value ?? reported;
  }

  // Keep a real button for switch and assistive activation. Physical taps
  // wait for a possible second tap; a drag, hold or navigation cancels it.
  lightFace(el) {
    const face = el.closest(".fill,.device.row");
    if (!face || el.closest(".lighting-access")) return null;
    const button = face.querySelector("button[data-a]:enabled");
    if (!button) return null;
    const [kind, id] = button.dataset.a.split(":");
    if (kind === "dev" && this.d.devices[id]?.kind !== "light") return null;
    if (!["dev", "light", "zlight"].includes(kind)) return null;
    return { face, button, vertical: face.matches(".demo-fill"), input: face.querySelector("input[data-range]") };
  }

  clearLightTap(send = false) {
    const tap = this.lightTap;
    if (!tap) return;
    clearTimeout(tap.timer);
    this.lightTap = null;
    if (send && this.d && tap.page === this.page && tap.sheet === this.stack.at(-1) &&
        tap.button.isConnected && !tap.button.disabled && !tap.button.closest("[inert]"))
      this.act(tap.button.dataset.a);
    if (this.needsPaint) this.queue();
  }

  beginLight(g, f, e) {
    const pending = this.lightTap;
    f.second = pending?.button === f.button && e.timeStamp - pending.time <= 260 &&
      Math.hypot(g.x - pending.x, g.y - pending.y) <= 38;
    this.clearLightTap(!f.second);
    g.fill = f;
    if (!f.input) return;
    f.start = this.requestedLevel(f.input.dataset.range, +f.input.value);
    f.base = f.current = f.start;
    const box = f.face.getBoundingClientRect();
    f.travel = Math.max(1, f.vertical ? box.height : f.face.querySelector(".dim-track").getBoundingClientRect().width);
    if (f.vertical) {
      const page = this.d.pages[f.button.dataset.a.split(":")[1]];
      f.members = this.visibleLights(page).map((id) => {
        const level = this.level(id), spec = page.lighting[id];
        return { level, spec, dim: spec.dim && !this.d.devices[id].on_off_only };
      });
    }
    this.hold = setTimeout(() => {
      if (this.g !== g || g.axis || !f.face.isConnected) return;
      this.unmountSlides(g);
      f.held = true;
      this.focusLight(f, g.x);
      this.paintLevel(f.input, f.start);
    }, 300);
  }

  lightMenu(f) {
    this.clearLightTap();
    const [kind, id, , zone] = f.button.dataset.a.split(":");
    if (kind === "dev") {
      if (this.stack.at(-1)?.[0] === "lamp") return this.act("back");
      return this.open(["lamp", id]);
    }
    if (zone) return this.open(["lightZone", id, zone]);
    return this.act("lights:" + id);
  }

  finishLight(g, e) {
    const f = g.fill;
    if (g.levelDrag || f.held) {
      if (g.levelDrag && f.input && f.face.isConnected) {
        this.trackLevel(g, e, true);
        if (f.job && !f.job.failed) this.sendLevel(f.job, f.current, true);
      }
      this.endLight(g);
      this.block = Date.now() + 300;
      return true;
    }
    if (g.axis || Math.hypot(e.clientX - g.x, e.clientY - g.y) >= 9) return false;
    this.block = Date.now() + 280;
    if (e.timeStamp - g.downTime >= 300) return true;
    if (f.second) this.lightMenu(f);
    else {
      const tap = this.lightTap = {
        button: f.button, page: g.page, sheet: g.sheet, time: e.timeStamp, x: e.clientX, y: e.clientY,
      };
      tap.timer = setTimeout(() => {
        if (this.lightTap === tap) this.clearLightTap(true);
      }, 260);
    }
    return true;
  }

  focusLight(f, x) {
    if (!f.face.classList.contains("adjusting")) {
      f.face.classList.add("adjusting");
      if (!f.vertical) {
        this.$("#app").classList.add("adjusting");
        const title = this.$("#sheetTitle");
        if (title) {
          this.$("#sheet").classList.add("dimming");
          f.title = document.createElement("span");
          f.title.className = "dim-name";
          f.title.textContent = f.button.querySelector("strong,.group-label")?.textContent || "Brightness";
          title.after(f.title);
        }
      }
    }
    if (!f.vertical) {
      const box = f.face.getBoundingClientRect();
      const fraction = (x - box.left) / box.width;
      const side = f.face.dataset.label;
      // Leave a small dead band at the center, so the number doesn't flicker.
      if (!side || fraction < 0.44 || fraction > 0.56)
        f.face.dataset.label = fraction <= 0.5 ? "right" : "left";
    }
  }

  endLight(g, canceled = false) {
    const f = g?.fill;
    if (!f) return;
    if (canceled && f.job && this.adjustments?.get(f.job.key) === f.job) {
      // A live level may already have reached the device. Never issue a
      // compensating command over a physical switch or a new user's intent.
      clearTimeout(f.job.timer);
      this.adjustments.delete(f.job.key);
      this.queue();
    }
    f.face.classList.remove("adjusting");
    delete f.face.dataset.label;
    f.title?.remove();
    this.$("#app").classList.remove("adjusting");
    this.$("#sheet").classList.remove("dimming");
    if (g.levelDrag) this.queue();
  }

  paintLevel(input, value) {
    input.value = String(value);
    input.setAttribute("aria-valuetext", input.value + "%");
    const face = input.closest(".fill");
    face.style.setProperty("--v", value + "%");
    face.classList.toggle("engaged", value > 0);
    for (const span of face.querySelectorAll(".dim-percent")) span.textContent = value + "%";
  }

  trackLevel(g, event, release = false) {
    const f = g.fill;
    if (!f.input || f.job?.failed) return;
    const coordinate = f.vertical ? -event.clientY : event.clientX;
    if (f.anchor == null) {
      const origin = f.vertical ? -g.y : g.x;
      f.anchor = origin + Math.sign(coordinate - origin) * g.slop;
    }
    if (!release) this.focusLight(f, event.clientX);
    const exact = f.base + (coordinate - f.anchor) * 100 / f.travel;
    const bounded = Math.min(+f.input.max, Math.max(+f.input.min, exact));
    if (bounded !== exact) {
      // A reversal responds immediately even after overshooting an end.
      f.anchor = coordinate;
      f.base = bounded;
    }
    const value = Math.round(bounded);
    if (value === f.current) return;
    f.current = value;
    this.paintLevel(f.input, value);
    if (f.members) {
      const peak = Math.max(0, ...f.members.filter((m) => m.dim).map((m) => m.level));
      const count = f.members.filter(({ level, spec, dim }) => {
        if (!dim) return level;
        if (peak) return level && (spec.min || Math.round(level * value / peak));
        return value && (spec.starter === "native" || spec.starter > 0);
      }).length;
      for (const span of f.face.querySelectorAll(".dim-count"))
        span.textContent = count ? count + " on" : "Off";
    }
    f.job ??= this.levelJob(f.input.dataset.range);
    if (!release) this.sendLevel(f.job, value, false);
  }

  levelJob(key) {
    const [kind, target, zone] = key.split(":");
    const command = kind === "mix"
      ? { room: target, operation: "dim", ...(zone ? { zone: decodeURIComponent(zone) } : {}) }
      : { device: target, operation: "device" };
    const changes = (this.adjustments ??= new Map());
    const previous = changes.get(key);
    clearTimeout(previous?.timer);
    const job = { key, command, step: 0, interval: 100, next: 0 };
    job.session = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
    changes.set(key, job);
    return job;
  }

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

  async flushLevel(job) {
    const current = () => this.adjustments?.get(job.key) === job && !!this.d;
    if (!current() || job.busy) return;
    const delay = job.next - performance.now();
    if (!job.final && delay > 0) {
      job.timer = setTimeout(() => this.flushLevel(job), delay);
      return;
    }
    job.busy = true;
    const { value, final } = job;
    const data = { ...job.command, level: value, dim_session: job.session, dim_step: job.step++, final };
    const started = performance.now();
    try {
      // A single confirmed service call refreshes HA at release. Intermediate
      // values use HA's state events and don't rebuild the entire snapshot.
      if (final) {
        await this.service("set_lighting", data);
        for (let i = 0; i < 8 && current() && !this.levelMatches(data); i++)
          await new Promise((resolve) => setTimeout(resolve, 80));
      } else {
        await this.h.callService("ensemble", "set_lighting", data);
        const elapsed = performance.now() - started;
        job.interval = Math.min(400, Math.max(100, job.interval * 0.5 + elapsed * 0.75));
        job.next = started + job.interval;
      }
    } catch (error) {
      job.failed = true;
      if (current()) this.say(error.message || "Could not adjust brightness");
    } finally {
      job.busy = false;
      if (current()) {
        if (final || job.failed) {
          this.adjustments.delete(job.key);
          this.queue();
        } else if (job.final || value !== job.value) this.flushLevel(job);
      }
    }
  }

  levelMatches(cmd) {
    if (cmd.device) return Math.abs(this.level(cmd.device) - cmd.level) <= 2;
    const lights = this.d.pages[cmd.room]?.lighting || {};
    const active = Object.keys(lights).filter(
      (id) => lights[id].dim && (!cmd.zone || lights[id].zone === cmd.zone),
    );
    return Math.abs(Math.max(0, ...active.map((id) => this.level(id))) - cmd.level) <= 2;
  }
}
