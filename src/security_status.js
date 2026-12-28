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
    const verified = (state, live, recorded) => {
      if (!["on", "off"].includes(state) || live?.uncertain) return;
      const event = live?.time ? live : recorded;
      if (event?.state === state && !event.uncertain && Date.parse(event.time) <= Date.now())
        return event.time;
    };
    const sinceFor = (id) =>
      !sec.uncertain?.[id] &&
      verified(this.state(id), this.d.events?.[id], this.activity?.latest?.[id]);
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
          : '<span class="unknown-time">' +
            (!valid ? "—" : this.activity?.busy ? "Checking history…" : "Time unknown") +
            "</span>") +
        "</div>"
      );
    };
    const row = (id, local) =>
      record(
        this.sensorName(sec, id, local),
        this.sensorIcon(sec, key, id),
        this.state(id),
        sinceFor(id),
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
    const age = (id) => Date.parse(sinceFor(id)) || Infinity;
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
      const contributors = members.flatMap((id) =>
        (sec.contributors?.[id] || []).map((x, i) => ({
          ...x,
          time: verified(x.state, x, this.activity?.contributors?.[id]?.[i]),
        })),
      );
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
    const signature = JSON.stringify([
      d.revision,
      sec.groups,
      sec.locations,
      sec.max_age_hours,
      Object.entries(sec.contributors || {}).map(([id, list]) => [
        id,
        list.map((x) => [x.name, x.icon]),
      ]),
    ]);
    if (this.activity?.signature !== signature) {
      const categories = new Map();
      for (const [group, ids] of Object.entries(sec.groups)) {
        for (const id of ids) categories.set(id, group);
      }
      this.activity = { signature, categories, events: new Map() };
    }
    // A cached interval cannot survive a state change or an interruption,
    // even if the same value returns before the next history request.
    const a = this.activity;
    const seen = new Map();
    function track(id, index, state, uncertain) {
      const slot = id + "|" + index;
      const value = uncertain ? "uncertain" : state;
      seen.set(slot, value);
      if (!a.seen || a.seen.get(slot) === value) return;
      a.invalid?.push([id, index]);
      if (index === -1) delete a.latest?.[id];
      else delete a.contributors?.[id]?.[index];
    }
    for (const id of a.categories.keys()) {
      track(id, -1, this.state(id), sec.uncertain?.[id] || d.events?.[id]?.uncertain);
      sec.contributors?.[id]?.forEach((x, i) => track(id, i, x.state, x.uncertain));
    }
    a.seen = seen;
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
    a.invalid = [];
    try {
      const reply = await this.h.callWS({ type: "ensemble/activity" });
      if (a !== this.activity || (reply.revision != null && reply.revision !== this.d.revision))
        return;
      this.mergeEvents(a, reply.rows || []);
      a.latest = reply.latest || {};
      a.contributors = reply.contributors || {};
      for (const [id, index] of a.invalid) {
        if (index === -1) delete a.latest[id];
        else delete a.contributors[id]?.[index];
      }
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
      a.invalid = null;
      if (
        a === this.activity &&
        (this.page === "security" || ["security", "recent"].includes(this.stack.at(-1)?.[0]))
      )
        this.queue();
    }
  }

  recentView(filter) {
    return this.recentPanel(filter)[1];
  }

  recentPanel(filter) {
    const title = "Recent Activity";
    const sec = this.d.pages.security,
      a = this.activity;
    if (!a) return [title, help("No history available.")];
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
      types.size < 2
        ? ""
        : '<div class="atmo-tabs recent-tabs" role="group" aria-label="Filter events">' +
          join(choices, (k) =>
            B("recent:" + k, cap(k), k === filter ? "selected" : "").replace(
              "<button",
              '<button aria-pressed="' + (k === filter) + '"',
            ),
          ) +
          "</div>";
    if (a.busy || !a.loaded) html += help("Loading history…");
    if (a.notice) html += help(a.notice);
    const days = new Map(),
      today = new Date(),
      yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    this.mergeEvents(a, []);
    let previous,
      count = 0;
    // Do not merge across a hidden event, midnight or a second report
    // from the same contact. Count each change before collapsing rows.
    for (const e of [...a.events.values()].sort((x, y) => y.t - x.t)) {
      const key = a.categories.get(e.id),
        type = sec.types[key],
        category = classify(type);
      if (filter !== "all" && filter !== category) {
        previous = null;
        continue;
      }
      count++;
      const time = new Date(e.t),
        day = time.toDateString();
      const label =
        day === today.toDateString()
          ? "Today"
          : day === yesterday.toDateString()
            ? "Yesterday"
            : time.toLocaleDateString(undefined, {
                weekday: "short",
                month: "short",
                day: "numeric",
              });
      if (!days.has(label)) days.set(label, []);
      const rows = days.get(label),
        last = rows.at(-1);
      if (
        category === "access" &&
        last &&
        previous === last &&
        last.key === key &&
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
    const short = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
    for (const [day, rows] of days) {
      html +=
        section(day) +
        '<div class="day-timeline">' +
        join(rows, (entry) => this.activityRow(sec, entry, short)) +
        "</div>";
    }
    const period = sec.max_age_hours + (sec.max_age_hours === 1 ? " hour" : " hours");
    if (!count && a.loaded && !a.busy && !a.notice)
      html += help("No confirmed changes in the past " + period + ".");
    return [title, html, count + (count === 1 ? " event" : " events") + " · Last " + period];
  }

  activityRow(sec, entry, clock) {
    const { id, state, t, type, members, key, category } = entry;
    const grouped = members.length > 1;
    const area = sec.areaInfo?.[sec.locations?.[id]]?.name;
    const title = area || this.sensorName(sec, id);
    const active = state === "on";
    const tone = !active
      ? "muted"
      : category === "occupancy"
        ? "gold"
        : category === "access"
          ? "blue"
          : "peach";
    const action =
      category === "access" ? (active ? "opened" : "closed") : active ? "detected" : "cleared";
    const description = (m) => {
      if (category === "occupancy") return this.statusLabel(type, state);
      const label = this.sensorName(sec, m.id, true);
      if (!area && !grouped) return cap(action);
      const name =
        area && label.toLowerCase().startsWith(area.toLowerCase() + " ")
          ? label.slice(area.length).replace(/^[\s·–-]+/, "")
          : label;
      return (name || label) + " " + action;
    };
    const text = grouped
      ? members.length + " " + (groups[key]?.[0] || "sensors").toLowerCase() + " " + action
      : description(entry);
    const first = clock.format(members.at(-1).t),
      last = clock.format(t);
    const interval = grouped ? first + " – " + last : last;
    // Drop a repeated suffix only when both sides share that day period.
    const period = (time) => clock.formatToParts(time).find((p) => p.type === "dayPeriod")?.value;
    const suffix = grouped && period(t);
    const start =
      suffix && first.endsWith(suffix) && last.endsWith(suffix)
        ? first.slice(0, -suffix.length).trimEnd()
        : first;
    const content =
      '<time datetime="' +
      esc(entry.time) +
      '" title="' +
      esc(interval) +
      '">' +
      (grouped ? "<span>" + esc(start) + "–</span>" : "") +
      esc(last) +
      '</time><div class="line">' +
      disc(this.sensorIcon(sec, key, id), tone, 17) +
      txt(title, text) +
      (grouped ? I("next", 16) : "") +
      "</div>";
    const row = ' data-sensor="' + esc(id + "/" + t) + '"';
    if (!grouped) return "<div" + row + ">" + content + "</div>";
    return (
      '<details data-run="event-' +
      esc(id + "/" + t) +
      '"><summary' +
      row +
      ' aria-label="' +
      esc(title + ", " + text + ", " + interval) +
      '">' +
      content +
      '</summary><div class="trail-detail">' +
      join(
        members,
        (m) =>
          "<div><span>" +
          esc(description(m)) +
          '</span><time datetime="' +
          esc(m.time) +
          '">' +
          esc(clock.format(m.t)) +
          "</time></div>",
      ) +
      "</div></details>"
    );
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
