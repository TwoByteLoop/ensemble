/** Keep each requested fill independent of stale HA snapshots during a command. */
class LightGestures {
  requestedLevel(key, reported) {
    return this.adjustments?.get(key)?.value ?? reported;
  }

  paintLevel(input, value) {
    input.value = String(value);
    input.setAttribute("aria-valuetext", input.value + "%");
    const face = input.closest(".fill");
    face.style.setProperty("--v", value + "%");
    face.classList.toggle("engaged", value > 0);
  }

  trackLevel({ face, input, vertical }, event) {
    const box = face.getBoundingClientRect();
    const fraction = vertical
      ? (box.bottom - event.clientY) / box.height
      : (event.clientX - box.left) / box.width;
    const value = Math.max(+input.min, Math.min(100, Math.round(fraction * 100)));
    this.paintLevel(input, value);
    return value;
  }

  async commitLevel(input, value) {
    const key = input.dataset.range;
    const [kind, target, zone] = key.split(":");
    const changes = (this.adjustments ??= new Map());
    const job = { value };
    changes.set(key, job);
    const command =
      kind === "mix"
        ? {
            room: target,
            operation: "dim",
            level: value,
            ...(zone ? { zone: decodeURIComponent(zone) } : {}),
          }
        : { device: target, operation: "device", level: value };
    try {
      // The integration waits for physical confirmation. Do not race the final state packet.
      await this.service("set_lighting", command);
      for (let i = 0; i < 8 && changes.get(key) === job && this.d; i++) {
        if (this.levelMatches(command)) break;
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
    } catch (error) {
      if (changes.get(key) === job) this.say(error.message || "Could not adjust brightness");
    } finally {
      if (changes.get(key) === job) {
        changes.delete(key);
        this.queue();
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
