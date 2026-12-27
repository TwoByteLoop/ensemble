/** Security state, issues and batch controls. */
class Sensors {
  /** Prefer the user language and fall back to English for unsupported states. */
  statusLabel(type, state) {
    if (state === "unavailable") return "Unavailable";
    const terms = words[this.h.language?.split("-")[0]] || words.en;
    const pair = terms[type] || terms.activity;
    return !["on", "off"].includes(state) ? terms.unknown : pair[state === "on" ? 1 : 0];
  }

  sensorIcon(sec, key, id) {
    const assigned = sec.native_icons?.[id] || this.attr(id).icon;
    if (assigned) return assigned;
    const kind = sec.classes?.[id] || this.attr(id).device_class;
    return kind === "carbon_monoxide" ? "carbonMonoxide" : groups[key]?.[1];
  }

  /** The HA entity's effective area also disambiguates identical contact names. */
  sensorName(sec, id, local = false) {
    const area = sec.areaInfo?.[sec.locations?.[id]]?.name;
    let name = this.displayName(sec.labels[id] || this.attr(id).friendly_name, "Sensor");
    if (
      (sec.classes?.[id] || this.attr(id).device_class) === "carbon_monoxide" &&
      /^co$/i.test(name)
    )
      name = "CO";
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
    const verified = (id) => {
      const state = this.state(id),
        a = this.activity;
      const live = this.d.events?.[id],
        recorded = a?.latest?.[id];
      const event = !live || Date.parse(recorded?.time) > Date.parse(live.time) ? recorded : live;
      if (
        !["on", "off"].includes(state) ||
        event?.uncertain ||
        event?.state !== state ||
        Date.parse(event.time) > Date.now()
      )
        return;
      return event.time;
    };
    const record = (name, icon, state, time, anchor) => {
      const valid = state === "on" || state === "off";
      const duration = valid && this.elapsed(time);
      const start = duration && new Date(time);
      const since =
        start &&
        start.toLocaleString(undefined, {
          ...(start.toDateString() !== new Date().toDateString() ? { dateStyle: "medium" } : {}),
          timeStyle: "short",
        });
      const tone =
        state === "on"
          ? occupancy
            ? "gold"
            : ["door", "window", "garage"].includes(type)
              ? "blue"
              : "peach"
          : "";
      return (
        '<div class="sensor-record' +
        (valid ? "" : " uncertain") +
        '" data-sensor="' +
        esc(anchor) +
        '">' +
        '<div class="sensor-name">' +
        disc(icon, tone, 19) +
        txt(name, this.statusLabel(type, state)) +
        "</div>" +
        (duration
          ? '<span class="duration">' +
            esc(duration) +
            '</span><time datetime="' +
            esc(time) +
            '">' +
            esc(since) +
            "</time>"
          : '<span class="unknown-time">Time unknown</span>') +
        "</div>"
      );
    };
    const row = (id, local) =>
      record(
        this.sensorName(sec, id, local),
        this.sensorIcon(sec, key, id),
        this.state(id),
        verified(id),
        (local ? "local/" : "summary/") + id,
      );
    const table = (items) =>
      '<div class="sensor-table"><div class="sensor-head"><span>Sensor</span><span>Duration</span><span>Since</span></div>' +
      items +
      "</div>";
    const ids = [...sec.groups[key]].sort((a, b) =>
      this.sensorName(sec, a).localeCompare(this.sensorName(sec, b), undefined, { numeric: true }),
    );
    for (const id of ids) {
      const area = sec.areaInfo?.[sec.locations?.[id]];
      const group = sec.locations?.[id] || area?.name || "Other";
      if (!rooms.has(group)) rooms.set(group, []);
      rooms.get(group).push(id);
      if (this.state(id) === "on") active.push(id);
    }
    const age = (id) => Date.parse(verified(id)) || Infinity;
    active.sort((a, b) => age(a) - age(b));
    const verb = occupancy
      ? "Occupied"
      : ["door", "window", "garage"].includes(type)
        ? "Open"
        : "Detected";
    let html = active.length
      ? section(verb + " now", String(active.length)) + table(join(active, (id) => row(id, false)))
      : "";
    const ordered = [...rooms].sort(
      (a, b) =>
        Number(b[1].some((x) => active.includes(x))) -
          Number(a[1].some((x) => active.includes(x))) || a[0].localeCompare(b[0]),
    );
    html += section("All rooms", String(rooms.size));
    for (const [key, members] of ordered) {
      const n = members.filter((id) => active.includes(id)).length;
      const name = sec.areaInfo?.[key]?.name || key;
      const contributors = members.flatMap((id) => sec.contributors?.[id] || []);
      const count = contributors.length || members.length;
      const activeCount = contributors.length
        ? contributors.filter((x) => x.state === "on").length
        : n;
      html +=
        '<details data-run="room-' +
        esc(key) +
        '" ' +
        (n ? "open" : "") +
        "><summary>" +
        esc(name) +
        " · " +
        activeCount +
        " of " +
        count +
        " active" +
        "</summary>" +
        table(
          join(members, (id) => row(id, true)) +
            join(contributors, (x, i) =>
              record(
                this.displayName(x.name, "Occupancy sensor"),
                x.icon || "person",
                x.state,
                !x.uncertain && x.time,
                "contributor/" + key + "/" + i,
              ),
            ),
        ) +
        "</details>";
    }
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
      if (
        !event.uncertain &&
        activity.categories.has(event.id) &&
        t >= cutoff &&
        t <= Date.now() &&
        ["on", "off"].includes(event.state)
      )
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
      a.latest = reply.latest || {};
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
      if (
        a === this.activity &&
        (this.page === "security" || ["security", "recent"].includes(this.stack.at(-1)?.[0]))
      )
        this.queue();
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
    let previous;
    for (const e of [...a.events.values()].sort((x, y) => y.t - x.t)) {
      const key = a.categories.get(e.id),
        type = sec.types[key];
      const category = classify(type);
      if (filter !== "all" && filter !== category) {
        previous = null;
        continue;
      }
      const time = new Date(e.t),
        day = time.toDateString();
      const label =
        day === today.toDateString()
          ? "Today"
          : day === yesterday.toDateString()
            ? "Yesterday"
            : day;
      if (!days.has(label)) days.set(label, []);
      const rows = days.get(label),
        last = rows.at(-1);
      if (
        category === "access" &&
        last &&
        previous === last &&
        last.type === type &&
        last.state === e.state &&
        sec.locations?.[e.id] &&
        sec.locations[e.id] === sec.locations[last.id] &&
        !last.members.some((member) => member.id === e.id) &&
        last.t - e.t <= 300000
      )
        last.members.push(e);
      else rows.push({ ...e, key, type, category, members: [e] });
      previous = rows.at(-1);
    }
    for (const [title, rows] of days)
      html +=
        section(title) +
        '<div class="day-timeline">' +
        join(rows, (entry) => {
          const { id, state, t, type, members, key, category } = entry;
          const grouped = members.length > 1;
          const time = (m) => new Date(m.t).toLocaleTimeString();
          const short = (m) =>
            new Date(m.t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
          const interval = grouped ? short(members.at(-1)) + " – " + short(entry) : short(entry);
          const title = grouped
            ? sec.areaInfo?.[sec.locations[id]]?.name || this.sensorName(sec, id)
            : this.sensorName(sec, id);
          const more = grouped
            ? '<details data-run="event-' +
              esc(id + t) +
              '"><summary>' +
              members.length +
              " " +
              esc(groups[key]?.[0] || "sensors") +
              "</summary>" +
              join(
                members,
                (m) =>
                  "<div>" + esc(this.sensorName(sec, m.id, true)) + " · " + esc(time(m)) + "</div>",
              ) +
              "</details>"
            : "";
          return (
            '<div data-sensor="' +
            esc(id + "/" + t) +
            '"><time title="' +
            esc(time(entry)) +
            '">' +
            esc(interval) +
            "</time>" +
            line(
              this.sensorIcon(sec, key, id),
              title,
              this.statusLabel(type, state),
              "",
              state === "on"
                ? category === "occupancy"
                  ? "gold"
                  : category === "access"
                    ? "blue"
                    : "peach"
                : "",
            ) +
            more +
            "</div>"
          );
        }) +
        "</div>";
    if (!days.size && a.loaded)
      html += help("No confirmed changes in the past " + sec.max_age_hours + " hours.");
    return html;
  }

  latestActivity(sec) {
    const a = this.activity;
    if (!a) return this.securitySummary(sec);
    this.mergeEvents(a, []);
    const e = [...a.events.values()].sort((x, y) => y.t - x.t)[0];
    return e
      ? [
          this.sensorName(sec, e.id),
          this.statusLabel(sec.types[a.categories.get(e.id)], e.state),
          new Date(e.t)
            .toLocaleString(undefined, {
              ...(new Date(e.t).toDateString() === new Date().toDateString()
                ? {}
                : { month: "short", day: "numeric" }),
              hour: "numeric",
              minute: "2-digit",
            })
            .replaceAll(" ", "\u00a0"),
        ].join(" · ")
      : this.securitySummary(sec);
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

  /** Sort visible, controllable targets for an exact comparison on confirmation. */
  listedLights() {
    return [...this.inventory(true).values()]
      .flatMap((room) => [...(room.get("light") || [])])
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
