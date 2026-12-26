/** Security state, issues and batch controls. */
class Sensors {
  /** Prefer the user language and fall back to English for unsupported states. */
  statusLabel(type, state) {
    const terms = words[this.h.language?.split("-")[0]] || words.en;
    const pair = terms[type] || terms.activity;
    return !["on", "off"].includes(state) ? terms.unknown : pair[state === "on" ? 1 : 0];
  }

  /** The HA entity's effective area also disambiguates identical contact names. */
  sensorName(sec, id, local = false) {
    const area = sec.areaInfo?.[sec.locations?.[id]]?.name;
    const name = sec.labels[id] || this.attr(id).friendly_name || cap(id.split(".").at(-1));
    if (local || !area || name.toLowerCase().includes(area.toLowerCase())) return name;
    return area + " · " + name;
  }

  elapsed(when) {
    const total = Math.floor((Date.now() - Date.parse(when)) / 60000);
    if (!Number.isFinite(total) || total < 0) return "";
    const hours = Math.floor(total / 60),
      days = Math.floor(hours / 24);
    if (days)
      return (
        days + (days === 1 ? " day" : " days") + (hours % 24 ? " " + (hours % 24) + " hr" : "")
      );
    if (hours) return hours + " hr" + (total % 60 ? " " + (total % 60) + " min" : "");
    return total ? total + " min" : "Just now";
  }

  /** Keep the directory stable during live updates. The alert summary is a second
   * view of the same open contacts, never a subtraction from the full list. */
  sensorView(sec, key) {
    const type = sec.types[key],
      occupancy = type === "occupancy";
    const rooms = new Map(),
      active = [];
    const row = (id, local) => {
      const state = this.state(id),
        event = this.d.events[id];
      const time = event?.state === state ? event.time : this.h.states[id]?.last_changed;
      const duration = ["on", "off"].includes(state) ? this.elapsed(time) : "";
      return (
        '<div data-sensor="' +
        esc((local ? "local/" : "summary/") + id) +
        '">' +
        line(
          groups[key]?.[1],
          this.sensorName(sec, id, local),
          [state === "unavailable" ? "Unavailable" : this.statusLabel(type, state), duration]
            .filter(Boolean)
            .join(" · "),
          "",
          state === "on" ? (occupancy ? "gold" : "peach") : "",
        ) +
        "</div>"
      );
    };
    const ids = [...sec.groups[key]].sort((a, b) =>
      this.sensorName(sec, a).localeCompare(this.sensorName(sec, b), undefined, { numeric: true }),
    );
    for (const id of ids) {
      const area = sec.areaInfo?.[sec.locations?.[id]];
      const group = (occupancy ? area?.floor : area?.name) || "Other";
      if (!rooms.has(group)) rooms.set(group, []);
      rooms.get(group).push(id);
      if (!occupancy && this.state(id) === "on") active.push(id);
    }
    let html = active.length
      ? section(["door", "window", "garage"].includes(type) ? "Open" : "Detected") +
        list(join(active, (id) => row(id, false)))
      : "";
    const order = this.d.floor_order || [];
    const rank = (name) => (order.includes(name) ? order.indexOf(name) : order.length);
    const names = [...rooms.keys()].sort(
      (a, b) => (occupancy ? rank(a) - rank(b) : 0) || a.localeCompare(b),
    );
    for (const name of names)
      html += section(name) + list(join(rooms.get(name), (id) => row(id, !occupancy)));
    return html || help("No sensors available.");
  }

  /** Only keep live transitions for the current, permitted projection. No
   * browser persistence or background polling of Recorder is required. */
  collectActivity(d) {
    const sec = d.pages.security;
    if (!sec) {
      this.activity = null;
      return;
    }
    const signature = JSON.stringify([sec.groups, sec.locations, sec.max_age_hours]);
    if (this.activity?.signature !== signature) {
      const categories = new Map();
      for (const [group, ids] of Object.entries(sec.groups)) {
        for (const id of ids) categories.set(id, group);
      }
      this.activity = { signature, categories, events: new Map() };
    }
    this.mergeEvents(
      this.activity,
      Object.entries(d.events || {}).map(([id, event]) => ({ ...event, id })),
    );
    if (this.page === "security" && !this.activity.loaded) this.loadActivity();
  }

  mergeEvents(activity, rows) {
    const cutoff = Date.now() - this.d.pages.security.max_age_hours * 3600000;
    for (const event of rows) {
      const t = Date.parse(event.time);
      if (activity.categories.has(event.id) && t >= cutoff && ["on", "off"].includes(event.state))
        activity.events.set(event.id + "|" + t + "|" + event.state, { ...event, t });
    }
    for (const [key, event] of activity.events) if (event.t < cutoff) activity.events.delete(key);
  }

  async loadActivity() {
    const a = this.activity;
    if (!a || a.busy || Date.now() - a.loaded < 60000) return;
    a.busy = true;
    try {
      const reply = await this.h.callWS({ type: "ensemble/activity" });
      if (a !== this.activity) return;
      this.mergeEvents(a, reply.rows || []);
      a.notice = reply.unavailable
        ? "History unavailable. Showing confirmed live changes."
        : reply.partial
          ? "Some history is unavailable."
          : "";
    } catch {
      a.notice = "History unavailable. Showing confirmed live changes.";
    } finally {
      a.loaded = Date.now();
      a.busy = false;
      if (a === this.activity && this.stack.at(-1)?.[0] === "recent") this.queue();
    }
  }

  recentView(filter) {
    const sec = this.d.pages.security,
      a = this.activity;
    if (!a) return help("No history available.");
    const classify = (type) =>
      type === "occupancy"
        ? "occupancy"
        : ["door", "window", "garage"].includes(type)
          ? "access"
          : "safety";
    const types = new Set(Object.values(sec.types).map(classify));
    const choices = ["all", ...["access", "occupancy", "safety"].filter((k) => types.has(k))];
    if (!choices.includes(filter) || types.size < 2) filter = "all";
    let html =
      '<div class="atmo-tabs">' +
      join(choices, (k) => B("recent:" + k, cap(k), k === filter ? "selected" : "")) +
      "</div>";
    if (types.size < 2) html = "";
    if (a.busy || !a.loaded) html += help("Loading history…");
    if (a.notice) html += help(a.notice);
    const days = new Map(),
      today = new Date(),
      yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    this.mergeEvents(a, []);
    for (const e of [...a.events.values()].sort((x, y) => y.t - x.t)) {
      const key = a.categories.get(e.id),
        type = sec.types[key];
      const category = classify(type);
      if (filter !== "all" && filter !== category) continue;
      const time = new Date(e.t),
        day = time.toDateString();
      const label =
        day === today.toDateString()
          ? "Today"
          : day === yesterday.toDateString()
            ? "Yesterday"
            : day;
      if (!days.has(label)) days.set(label, []);
      days
        .get(label)
        .push(
          '<div data-sensor="' +
            esc(e.id + "/" + e.t) +
            '">' +
            line(
              groups[key]?.[1],
              this.sensorName(sec, e.id),
              this.statusLabel(type, e.state) + " · " + time.toLocaleTimeString(),
              "",
              e.state === "on" && category !== "occupancy" ? "peach" : "",
            ) +
            "</div>",
        );
    }
    for (const [title, rows] of days) html += section(title) + list(rows.join(""));
    if (!days.size && a.loaded)
      html += help("No confirmed changes in the past " + sec.max_age_hours + " hours.");
    return html;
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
