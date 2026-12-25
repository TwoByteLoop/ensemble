/** Security state, issues and batch controls. */
class Sensors {
  /** Prefer the user language and fall back to English for unsupported states. */
  statusLabel(type, state) {
    const terms = words[this.h.language?.split("-")[0]] || words.en;
    const pair = terms[type] || terms.activity;
    return !["on", "off"].includes(state) ? terms.unknown : pair[state === "on" ? 1 : 0];
  }

  /** Count open and unknown contacts separately. */
  securitySummary(sec) {
    const open = [],
      titles = { door: "door", garage: "garage door", window: "window" };
    let total = 0,
      unknown = 0;
    for (const key of Object.keys(sec.groups).filter((k) => titles[sec.types[k]])) {
      const ids = sec.groups[key] || [],
        n = ids.filter((id) => this.state(id) === "on").length;
      total += ids.length;
      unknown += ids.filter((id) => !["on", "off"].includes(this.state(id))).length;
      if (n) open.push(n + " " + titles[sec.types[key]] + (n > 1 ? "s" : ""));
    }
    return [
      open.length
        ? open.join(" · ") + " open"
        : !total
          ? "Unconfigured"
          : unknown
            ? ""
            : "All closed",
      unknown ? unknown + " unknown" : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  /** Only administrators receive active repair details. */
  issues() {
    const d = this.d;
    if (!d.admin) return "";
    const html =
      join(d.issues || [], (x) => line("bell", x.name, x.detail, "", "peach")) +
      (d.error ? help(d.error) : "");
    return html ? section("Home Assistant · Needs attention") + list(html) : "";
  }

  /** Sort visible, controllable targets for an exact comparison on confirmation. */
  listedLights() {
    return Object.keys(this.d.devices)
      .filter((id) => {
        const control = this.d.devices[id];
        return (
          control.kind === "light" && control.control && !control.hidden && this.state(id) === "on"
        );
      })
      .sort();
  }

  /** Recheck the reviewed set after a fresh response and before each command. */
  async confirmLights() {
    if (this.offBusy) return;
    const top = this.stack.at(-1);
    if (top?.[0] !== "review") return;
    this.offBusy = true;
    try {
      if (!(await this.sync())) return;
      if (this.stack.at(-1) !== top) return;
      if (!this.review?.length || this.review.join() !== this.listedLights().join()) {
        this.act("back");
        this.say("Lights changed. Review the current list.");
        return;
      }
      const ids = [...this.review];
      for (const id of ids) {
        if (this.stack.at(-1) !== top) return;
        if (!this.listedLights().includes(id)) continue;
        await this.h.callService("ensemble", "set_lighting", {
          operation: "device",
          device: id,
          level: 0,
        });
      }
      if (this.stack.at(-1) === top) this.act("back");
    } catch {
      this.say("Check the remaining lights and Execution History.");
    } finally {
      this.offBusy = false;
      this.sync();
    }
  }
}
