/*
 * A sensor's current state and the time it last changed answer different questions. Home
 * Assistant can know that a door is open even if its history has a gap. We show a duration only
 * when a confirmed change supports it. This file also handles the reviewed list of lights in
 * What's On.
 */
/** Security state, issues and batch controls. */
class Sensors {
  /** Prefer the user language and fall back to English for unsupported states. */
  statusLabel(type, state) {
    if (state === "unavailable") return "Unavailable";
    const terms = words[this.h.language?.split("-")[0]] || words.en;
    const pair = terms[type] || terms.activity;
    return !["on", "off"].includes(state) ? terms.unknown : pair[state === "on" ? 1 : 0];
  }

  // Use the assigned picture first. Give carbon monoxide its own symbol if the group also
  // includes smoke sensors.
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

  // Turn a recorded time into a short duration. Ignore invalid or future timestamps.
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

  // Security and What’s On share the same rule for recorded transitions.
  sensorSince(id) {
    const sec = this.d.pages.security, state = this.state(id);
    if (sec?.uncertain?.[id] || !["on", "off"].includes(state)) return;
    const live = this.d.events?.[id];
    const event = live?.time ? live : this.activity?.latest?.[id];
    if (!live?.uncertain && event?.state === state && !event.uncertain)
      return validReadingTime(event.time);
  }

  /**
   * Prepare the row and table builders for one type of sensor. Match live readings to recorded
   * changes before using a timestamp. A missing timestamp leaves the age unknown.
   */
  sensorRows(sec, occupancy, type, key) {
    const verified = (state, live, recorded) => {
      if (!["on", "off"].includes(state) || live?.uncertain) return;
      const event = live?.time ? live : recorded;
      if (event?.state === state && !event.uncertain && Date.parse(event.time) <= Date.now())
        return event.time;
    };
    const sinceFor = (id) => this.sensorSince(id);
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
        escapeHtml(anchor) +
        '">' +
        '<div class="sensor-name">' +
        disc(icon, tone, 19) +
        renderLabel(name, this.statusLabel(type, state)) +
        "</div>" +
        (duration
          ? '<span class="duration">' +
            escapeHtml(duration) +
            '</span><time datetime="' +
            escapeHtml(time) +
            '">' +
            escapeHtml(since) +
            "</time>"
          : '<span class="unknown-time">' +
            (!valid ? "—" : this.activity?.busy ? "Checking history…" : "Time unknown") +
            "</span>") +
        "</div>"
      );
    };
    // A device reading and the time it began come from separate lookups. A missing timestamp
    // leaves the state intact.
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
    return { verified, sinceFor, record, row, table };
  }
  /** Keep the directory stable during live updates. The alert summary is a second
   * view of the same open contacts, never a subtraction from the full list. */
  sensorView(sec, key) {
    const type = sec.types[key],
      occupancy = type === "occupancy";
    const rooms = new Map(),
      active = [];
    const { verified, sinceFor, record, row, table } = this.sensorRows(sec, occupancy, type, key);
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
      ? section(verb + " now", String(active.length)) +
        table(joinMarkup(active, (id) => row(id, false)))
      : "";
    const ordered = [...rooms].sort(
      (firstRoom, secondRoom) =>
        Number(secondRoom[1].some((x) => active.includes(x))) -
          Number(firstRoom[1].some((x) => active.includes(x))) ||
        firstRoom[0].localeCompare(secondRoom[0]),
    );
    // Use the room count for this heading. Several sensors can belong to a single room.
    html += section("All rooms", String(rooms.size));
    for (const [key, members] of ordered) {
      const activeMemberCount = members.filter((id) => active.includes(id)).length;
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
        : activeMemberCount;
      html +=
        '<details data-run="room-' +
        escapeHtml(key) +
        '" ' +
        (activeMemberCount ? "open" : "") +
        "><summary>" +
        escapeHtml(name) +
        " · " +
        activeCount +
        " of " +
        count +
        " active" +
        "</summary>" +
        table(
          joinMarkup(members, (id) => row(id, true)) +
            joinMarkup(contributors, (x, i) =>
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
    return html || helpText("No sensors available.");
  }

  /** Only keep live transitions for the current, permitted projection. No
   * browser persistence or background polling of Recorder is required. */
  collectActivity(dashboard) {
    const sec = dashboard.pages.security;
    if (!sec) {
      this.activity = null;
      return;
    }
    // A signature here is a text description of which sensors and rooms this user can see. A
    // different description starts a fresh local history.
    const signature = JSON.stringify([
      dashboard.revision,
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
    const activity = this.activity;
    const seen = new Map();
    function track(id, index, state, uncertain) {
      // The room has index -1. Each individual sensor gets its own position so one sensor
      // changing cannot erase every other duration.
      const slot = id + "|" + index;
      const value = uncertain ? "uncertain" : state;
      seen.set(slot, value);
      if (!activity.seen || activity.seen.get(slot) === value) return;
      activity.invalid?.push([id, index]);
      if (index === -1) delete activity.latest?.[id];
      else delete activity.contributors?.[id]?.[index];
    }
    for (const id of activity.categories.keys()) {
      track(id, -1, this.state(id), sec.uncertain?.[id] || dashboard.events?.[id]?.uncertain);
      sec.contributors?.[id]?.forEach((x, i) => track(id, i, x.state, x.uncertain));
    }
    activity.seen = seen;
    this.mergeEvents(
      this.activity,
      Object.entries(dashboard.events || {}).map(([id, event]) => ({ ...event, id })),
    );
    if (this.page === "security" && !this.activity.loaded) this.loadActivity();
  }

  // Combine live changes and Recorder history. A matching sensor, time and state describe the
  // same event in both sources.
  mergeEvents(activity, rows) {
    const cutoff = Date.now() - this.d.pages.security.max_age_hours * 3600000;
    for (const event of rows) {
      const timestamp = Date.parse(event.time);
      if (
        !event.uncertain &&
        activity.categories.has(event.id) &&
        timestamp >= cutoff &&
        timestamp <= Date.now() &&
        ["on", "off"].includes(event.state)
      )
        activity.events.set(event.id + "|" + timestamp + "|" + event.state, {
          ...event,
          t: timestamp,
        });
    }
    for (const [key, event] of activity.events) if (event.t < cutoff) activity.events.delete(key);
  }

  // Fetch the permitted history at most once per minute on demand. Drop replies for an older
  // group of sensors.
  async loadActivity() {
    const activity = this.activity;
    if (!activity || activity.busy || Date.now() - activity.loaded < 60000) return;
    activity.busy = true;
    activity.invalid = [];
    try {
      const reply = await this.h.callWS({ type: "ensemble/activity" });
      if (
        activity !== this.activity ||
        (reply.revision != null && reply.revision !== this.d.revision)
      )
        return;
      this.mergeEvents(activity, reply.rows || []);
      activity.latest = reply.latest || {};
      activity.contributors = reply.contributors || {};
      // A live change can arrive while Recorder is retrieving old rows. Keep the history but
      // discard any start time the new state already disproved.
      for (const [id, index] of activity.invalid) {
        if (index === -1) delete activity.latest[id];
        else delete activity.contributors[id]?.[index];
      }
      activity.notice = reply.unavailable
        ? "History unavailable. Showing confirmed live changes."
        : reply.partial
          ? "Some history is unavailable."
          : "";
    } catch {
      activity.notice = "History unavailable. Showing confirmed live changes.";
    } finally {
      activity.loaded = Date.now();
      activity.busy = false;
      activity.invalid = null;
      if (
        activity === this.activity &&
        (this.page === "security" || ["security", "recent"].includes(this.stack.at(-1)?.[0]))
      )
        this.queue();
    }
  }

  // Return the timeline content without its sheet title.
  recentView(filter) {
    return this.recentPanel(filter)[1];
  }

  // Filter and count individual changes before combining nearby events into expandable rows.
  recentPanel(filter) {
    const title = "Recent Activity";
    const sec = this.d.pages.security,
      activity = this.activity;
    if (!activity) return [title, helpText("No history available.")];
    const classify = (type) =>
      type === "occupancy"
        ? "occupancy"
        : ["door", "window", "garage"].includes(type)
          ? "access"
          : "safety";
    const types = new Set(Object.values(sec.types).map(classify));
    const choices = [
      "all",
      ...["access", "occupancy", "safety"].filter((category) => types.has(category)),
    ];
    if (!choices.includes(filter) || types.size < 2) filter = "all";
    let html =
      types.size < 2
        ? ""
        : '<div class="atmo-tabs recent-tabs" role="group" aria-label="Filter events">' +
          joinMarkup(choices, (category) =>
            renderButton(
              "recent:" + category,
              displayTitle(category),
              category === filter ? "selected" : "",
            ).replace("<button", '<button aria-pressed="' + (category === filter) + '"'),
          ) +
          "</div>";
    if (activity.busy || !activity.loaded) html += helpText("Loading history…");
    if (activity.notice) html += helpText(activity.notice);
    const days = new Map(),
      today = new Date(),
      yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    this.mergeEvents(activity, []);
    let previous,
      count = 0;
    // Do not merge across a hidden event, midnight or a second report
    // from the same contact. Count each change before collapsing rows.
    for (const entry of [...activity.events.values()].sort((x, y) => y.t - x.t)) {
      const key = activity.categories.get(entry.id),
        type = sec.types[key],
        category = classify(type);
      if (filter !== "all" && filter !== category) {
        previous = null;
        continue;
      }
      count++;
      const time = new Date(entry.t),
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
        last.state === entry.state &&
        sec.locations?.[entry.id] &&
        sec.locations[entry.id] === sec.locations[last.id] &&
        !last.members.some((member) => member.id === entry.id) &&
        last.t - entry.t <= 300000
      )
        last.members.push(entry);
      else rows.push({ ...entry, key, type, category, members: [entry] });
      previous = rows.at(-1);
    }
    const short = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
    for (const [day, rows] of days) {
      html +=
        section(day) +
        '<div class="day-timeline">' +
        joinMarkup(rows, (entry) => this.activityRow(sec, entry, short)) +
        "</div>";
    }
    const period = sec.max_age_hours + (sec.max_age_hours === 1 ? " hour" : " hours");
    if (!count && activity.loaded && !activity.busy && !activity.notice)
      html += helpText("No confirmed changes in the past " + period + ".");
    return [title, html, count + (count === 1 ? " event" : " events") + " · Last " + period];
  }

  // Draw a single event or a group whose details show the individual sensors and times.
  activityRow(sec, entry, clock) {
    const { id, state, t: timestamp, type, members, key, category } = entry;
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
    const description = (member) => {
      if (category === "occupancy") return this.statusLabel(type, state);
      const label = this.sensorName(sec, member.id, true);
      if (!area && !grouped) return displayTitle(action);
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
      last = clock.format(timestamp);
    const interval = grouped ? first + " – " + last : last;
    // Drop a repeated suffix only when both sides share that day period.
    const period = (time) => clock.formatToParts(time).find((p) => p.type === "dayPeriod")?.value;
    const suffix = grouped && period(timestamp);
    const start =
      suffix && first.endsWith(suffix) && last.endsWith(suffix)
        ? first.slice(0, -suffix.length).trimEnd()
        : first;
    const content =
      '<time datetime="' +
      escapeHtml(entry.time) +
      '" title="' +
      escapeHtml(interval) +
      '">' +
      (grouped ? "<span>" + escapeHtml(start) + "–</span>" : "") +
      escapeHtml(last) +
      '</time><div class="line">' +
      disc(this.sensorIcon(sec, key, id), tone, 17) +
      renderLabel(title, text) +
      (grouped ? renderIcon("next", 16) : "") +
      "</div>";
    const row = ' data-sensor="' + escapeHtml(id + "/" + timestamp) + '"';
    if (!grouped) return "<div" + row + ">" + content + "</div>";
    return (
      '<details data-run="event-' +
      escapeHtml(id + "/" + timestamp) +
      '"><summary' +
      row +
      ' aria-label="' +
      escapeHtml(title + ", " + text + ", " + interval) +
      '">' +
      content +
      '</summary><div class="trail-detail">' +
      joinMarkup(
        members,
        (member) =>
          "<div><span>" +
          escapeHtml(description(member)) +
          '</span><time datetime="' +
          escapeHtml(member.time) +
          '">' +
          escapeHtml(clock.format(member.t)) +
          "</time></div>",
      ) +
      "</div></details>"
    );
  }

  // Pick the latest confirmed event still inside the history window. Otherwise summarize the
  // present door and window states.
  latestActivity(sec) {
    const activity = this.activity;
    if (!activity) return this.securitySummary(sec);
    this.mergeEvents(activity, []);
    const entry = [...activity.events.values()].sort((x, y) => y.t - x.t)[0];
    return entry
      ? [
          this.sensorName(sec, entry.id),
          this.statusLabel(sec.types[activity.categories.get(entry.id)], entry.state),
          new Date(entry.t)
            .toLocaleString(undefined, {
              ...(new Date(entry.t).toDateString() === new Date().toDateString()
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
    for (const key of Object.keys(sec.groups).filter((category) => titles[sec.types[category]])) {
      const ids = sec.groups[key] || [],
        openCount = ids.filter((id) => this.state(id) === "on").length;
      total += ids.length;
      unknown += ids.filter((id) => !["on", "off"].includes(this.state(id))).length;
      if (openCount)
        open.push(openCount + " " + titles[sec.types[key]] + (openCount > 1 ? "s" : ""));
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
  listedLights(inventory = this.inventory(true)) {
    return [...inventory.values()]
      .flatMap((room) => [...(room.get("light") || [])])
      .sort();
  }

  /** Recheck the reviewed set after a fresh response and before each command. */
  async confirmLights() {
    if (this.offBusy) return;
    const top = this.stack.at(-1);
    if (top?.[0] !== "review") return;
    const epoch = this.epoch;
    this.offBusy = true;
    try {
      if (!(await this.sync())) return;
      if (this.stack.at(-1) !== top) return;
      if (!this.review?.length || this.review.join() !== this.listedLights().join()) {
        this.act("back");
        this.say("Lights changed. Review the current list.");
        return;
      }
      // Copy the approved list. A lamp turned on later must never be added to the batch while
      // earlier commands are running.
      const ids = [...this.review];
      for (const lightId of ids) {
        if (this.stack.at(-1) !== top) return;
        if (!this.listedLights().includes(lightId)) continue;
        await this.h.callService("ensemble", "set_lighting", {
          operation: "device",
          device: lightId,
          level: 0,
        });
      }
      if (this.stack.at(-1) === top) this.act("back");
    } catch {
      if (this.epoch === epoch) this.say("Check the remaining lights and Execution History.");
    } finally {
      // Disconnect already reset this login. A new login owns its own batch.
      if (this.epoch === epoch) {
        this.offBusy = false;
        this.sync();
      }
    }
  }
}
