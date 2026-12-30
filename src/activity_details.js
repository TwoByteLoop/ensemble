/*
 * Shared by What's On and All Rooms. Only traverse the current user's Ensemble projection.
 * HA's state dictionary supplies readings for those IDs, never discovery or access decisions.
 */
const activityCompare = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
const compareReadings = (a, b) => activityCompare(a.name, b.name) || activityCompare(a.room, b.room);
const validReadingTime = (time) => (Date.parse(time) <= Date.now() ? time : null);

// Compare local calendar dates so the change to daylight saving time does not move yesterday.
function readingSince(time, now = new Date()) {
  if (!time) return "";
  const start = new Date(time);
  if (!(start <= now)) return "";
  const clock = start.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (start.toDateString() === now.toDateString()) return "Since " + clock;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return start.toDateString() === yesterday.toDateString()
    ? "Since yesterday, " + clock
    : "Since " + start.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

class ActivityDetails {
  // Store a prior reading only in this card session, and only while its gap is current.
  // last_changed belongs to the new condition. last_updated can change with any attribute.
  trackReading(id, before, after) {
    this.checkedReadings?.delete(id);
    if (after && !offline(after.state) && !after.attributes?.restored) {
      this.readingGaps?.delete(id);
      return;
    }
    const fresh = before && !offline(before.state) && !before.attributes?.restored;
    const previous = fresh ? null : this.readingGaps?.get(id);
    const start = (entity) => !entity?.attributes?.restored && validReadingTime(entity?.last_changed);
    this.readingGaps ??= new Map();
    this.readingGaps.set(id, {
      time: previous?.time || (!fresh && start(before)) || start(after) || null,
      history: fresh ? { state: before.state, time: validReadingTime(before.last_changed) } : previous?.history,
    });
  }

  // One pass over the authorized sources. A sensor may be both an alert and an unavailable
  // reading. It is counted once, and both views display the same status and start time.
  activityReadings() {
    const d = this.d, sec = d.pages.security;
    const rows = new Map(), seen = new Set(), missing = new Map();
    let incomplete = false, readOnlyLights = false;
    const observe = (id, area, type, category, name, icon, removed = false) => {
      if (!id || seen.has(id) || d.devices[id]?.hidden || d.directory?.[area]?.hidden) return;
      seen.add(id);
      const liveEntry = this.h.states[id];
      const sample = this.checkedReadings?.get(id);
      // A single-item GET can arrive before the websocket update. Use it for this report
      // only, never for sending commands, and discard it on the next pushed reading.
      const checked = sample && sample.previous === liveEntry && sample.until > Date.now();
      const entry = checked ? sample.value : liveEntry;
      const state = checked ? entry.state : this.state(id);
      const gap = removed || offline(state);
      if (type === "light" && state === "on" && (!d.controls || !d.devices[id]?.control))
        readOnlyLights = true;
      if (checked && state === "on" && type === "light") incomplete = true;
      if (!gap && (!category || state !== "on")) {
        if (category && state !== "off") incomplete = true;
        return;
      }
      const prior = gap && this.readingGaps?.get(id);
      const active = !gap && !sec?.uncertain?.[id] && !d.events?.[id]?.uncertain;
      const live = !removed && !entry?.attributes?.restored && entry?.state === state &&
        validReadingTime(entry?.last_changed);
      const time = gap ? prior?.time || live : active && (live || (!checked && this.sensorSince(id)));
      const status = removed ? "No longer found"
        : state === "unknown" ? "Awaiting reading"
        : gap ? (type === "tv" ? "May be powered off" : "Unavailable")
        : category === "Security" ? "Open"
        : type === "water" ? "Leak detected"
        : type === "carbon_monoxide" ? "CO detected" : "Smoke detected";
      const row = {
        id, area, type, gap, category, status, removed, state, time, history: prior?.history,
        name: name(), room: area ? this.label(area) : "Other", icon: icon(),
      };
      rows.set(id, row);
      if (gap) {
        if (!missing.has(area)) missing.set(area, []);
        missing.get(area).push(row);
      }
    };

    for (const [key, ids] of Object.entries(sec?.groups || {})) {
      const type = sec.types[key];
      const category = ["water", "smoke", "carbon_monoxide"].includes(type)
        ? "Safety"
        : ["door", "window", "garage"].includes(type) ? "Security" : "";
      for (const id of ids) {
        const carbon = (sec.classes?.[id] || this.attr(id).device_class) === "carbon_monoxide";
        observe(id, sec.locations[id], carbon ? "carbon_monoxide" : type, category,
          () => this.sensorName(sec, id, true), () => this.sensorIcon(sec, key, id) || "security");
      }
    }
    for (const [id, name] of Object.entries(d.running || {}))
      observe(id, d.runningAreas?.[id], "running", "", () => this.displayName(name, "Appliance"),
        () => d.runningIcons?.[id] || this.attr(id).icon || "laundry");
    for (const [id, device] of Object.entries(d.devices))
      observe(id, device.area, device.kind, "", () => this.displayName(device.name, displayTitle(device.kind)),
        () => this.summaryIcon([id], device.kind));
    for (const scene of Object.values(d.pages)) {
      if (!scene.area) continue;
      const tv = scene.av?.tv;
      if (tv) observe(tv, scene.area, "tv", "", () => this.displayName(this.attr(tv).friendly_name, "TV"),
        () => this.attr(tv).icon || "tv");
      for (const [kind, id] of Object.entries(scene.readings || {}))
        observe(id, scene.area, kind, "", () => this.displayName(this.attr(id).friendly_name, displayTitle(kind)),
          () => this.attr(id).icon || (kind === "humidity" ? "drop" : "temp"));
    }
    // A missing state alone is not proof of removal. Only an explicit registry finding made
    // after the administrator's permission check can identify a missing assignment.
    if (d.admin) for (const [key, assignments] of Object.entries(d.review || {})) {
      if (!d.pages[key]) continue;
      for (const item of assignments) {
        if (item.status !== "Missing entity" || this.h.states[item.id]) continue;
        const type = item.id.startsWith("fan.") ? "fan" : "light";
        observe(item.id, item.area, type, "", () => this.displayName(item.name, displayTitle(type)),
          () => this.summaryIcon([], type), true);
      }
    }
    const total = [...missing.values()].reduce((n, items) => n + items.length, 0);
    return { rows, missing, total, monitored: seen.size, incomplete, readOnlyLights };
  }

  readingRow(row, detail = false) {
    const color = row.gap ? "gap" : row.category === "Safety" ? "alert" : "open";
    const stamp = readingSince(row.time);
    const contents = disc(localIcon(row.icon)) + renderLabel(row.name, row.room) +
      '<span class="reading-status">' + escapeHtml(row.status) +
      (stamp ? "<small>" + escapeHtml(stamp) + "</small>" : "") + "</span>";
    const classes = "line reading-row reading-" + color;
    return detail ? '<div class="' + classes + '">' + contents + "</div>"
      : renderButton("readingInfo:" + encodeURIComponent(row.id), contents, classes);
  }

  missingReadings(missing, room = null) {
    const rooms = room === null ? [...missing.keys()] : [room];
    rooms.sort((a, b) => activityCompare(missing.get(a)[0].room, missing.get(b)[0].room));
    return joinMarkup(rooms, (area) => {
      const rows = missing.get(area);
      if (!rows?.length) return "";
      return (room === null ? section(rows[0].room) : "") +
        list(joinMarkup(rows.sort(compareReadings), (row) => this.readingRow(row)));
    });
  }

  readingPanel(panel) {
    const [kind, encoded] = panel;
    const key = decodeURIComponent(encoded);
    const readings = this.activityReadings();
    if (kind === "roomOffline") {
      const count = readings.missing.get(key)?.length;
      return ["Unavailable" + (count ? " · " + count : ""),
        this.missingReadings(readings.missing, key) || helpText("Current readings are available again."),
        this.label(key)];
    }
    const row = readings.rows.get(key);
    if (!row) return ["Reading", helpText("The previous condition has cleared.")];
    let html = list(this.readingRow(row, true));
    const exact = (time) => new Date(time).toLocaleString(undefined, {dateStyle:"medium", timeStyle:"short"});
    if (row.time) html += helpText((row.gap ? "Reporting stopped" : "Condition began") +
      " · " + exact(row.time) + " · " + this.elapsed(row.time));
    if (row.history) {
      const past = row.history;
      const label = row.category ? this.statusLabel(row.type, past.state) : displayTitle(past.state);
      html += helpText("Historical reading · " + label + (past.time ? " · " + exact(past.time) : ""));
    }
    if (row.gap) {
      const guidance = row.removed
        ? "Check whether this device was renamed or removed in Home Assistant. Review its assignment in Compose."
        : row.status === "May be powered off"
          ? "Some TVs stop reporting when switched off. Turn the display on when convenient and recheck."
          : row.status === "Awaiting reading"
            ? "Allow the sensor time to report, then recheck."
            : "Check the device’s power and connection in Home Assistant, then recheck.";
      html += helpText(guidance);
    }
    if (this.d.admin) html += '<details class="reading-tech" data-run="reading-tech"><summary>Technical details</summary>' +
      helpText(row.id) + helpText("State · " + (row.state || "No state")) + "</details>";
    if (panel.notice) html += '<p class="help" role="status">' + escapeHtml(panel.notice) + "</p>";
    html += renderButton("recheckReading", panel.busy ? "Checking…" : panel.failed ? "Retry" : "Recheck",
      "wide glass", "", !!panel.busy);
    return ["Reading", html];
  }

  // Recheck the chosen state via the signed-in HA client. The state subscription remains
  // authoritative. Never write to hass.states or trigger an integration update service.
  async recheckReading() {
    const panel = this.stack.at(-1);
    if (panel?.[0] !== "readingInfo" || panel.busy) return;
    const id = decodeURIComponent(panel[1]);
    const row = this.activityReadings().rows.get(id);
    if (!row) return;
    const epoch = this.epoch;
    panel.busy = true;
    panel.notice = "";
    this.draw(true);
    try {
      if (!row.removed && !id.startsWith("@") && this.h.callApi) {
        const previous = this.h.states[id];
        const result = await this.h.callApi("GET", "states/" + encodeURIComponent(id));
        if (!result || result.entity_id !== id || !result.state) throw Error();
        if (this.epoch !== epoch || this.stack.at(-1) !== panel || !this.d) return;
        if (this.h.states[id] === previous && this.activityReadings().rows.has(id) &&
            !result.attributes?.restored && result.state !== this.state(id) &&
            !(Date.parse(result.last_changed) < Date.parse(previous?.last_changed))) {
          this.checkedReadings ??= new Map();
          this.checkedReadings.set(id, {
            previous, value: {state:result.state, last_changed:result.last_changed},
            until:Date.now()+30000,
          });
        }
      } else {
        // Derived occupancy and removed assignments only exist in the authorized projection.
        const result = await this.h.callWS({ type: "ensemble/snapshot" });
        if (this.epoch !== epoch || this.stack.at(-1) !== panel) return;
        if (!result?.pages) throw Error();
        if (row.removed || id.startsWith("@")) await this.sync();
      }
      panel.failed = false;
      panel.notice = "Reading unchanged.";
    } catch {
      panel.failed = true;
      panel.notice = "Couldn’t refresh this reading. Try again.";
    } finally {
      panel.busy = false;
      if (this.epoch === epoch && this.stack.at(-1) === panel && this.d) {
        const next = this.activityReadings().rows.get(id);
        if (!next || next.status !== row.status) {
          await this.act("back");
          this.say(next?.status || "Reading restored.");
        } else this.draw(true);
      }
    }
  }
}
