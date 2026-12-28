/** One view of the backend's permission-filtered inventory. Counts use actual
 * states, never a shortcut, an availability guess or an inferred load. */
class Inventory {
  annotate(root, panel = this.stack.at(-1)) {
    if (root.dataset?.panel === "active") {
      const body = root.querySelector(".body");
      if (panel) {
        panel.categories ??= new Map();
        for (const category of root.querySelectorAll(".activity-category")) {
          category.addEventListener("toggle", () => {
            if (category.isConnected) panel.categories.set(category.dataset.run, category.open);
          });
        }
      }
      // Decide against the actual available sheet height, including text wrapping.
      if (body && panel && panel.autoOpen === undefined) {
        panel.autoOpen = body.scrollHeight <= body.clientHeight;
        if (!panel.autoOpen)
          for (const button of body.querySelectorAll(".active-heading[aria-expanded=true]")) {
            if (panel.rooms?.get(button.dataset.a.slice("activeRoom:".length))) continue;
            button.setAttribute("aria-expanded", "false");
            if (button.nextElementSibling?.matches(".list")) button.nextElementSibling.remove();
          }
      }
    }
    for (const el of root.querySelectorAll("button[data-a]")) {
      const a = el.dataset.a;
      if (a.startsWith("dev:") || a.startsWith("light:") || a.startsWith("zlight:")) {
        const id = a.split(":")[1],
          state = this.state(id);
        if (a.startsWith("dev:") && offline(state)) {
          el.classList.add("unavailable");
          el.setAttribute(
            "aria-label",
            (el.getAttribute("aria-label") || el.textContent) + " · Unavailable",
          );
        } else if (a.startsWith("dev:") || el.matches(".big,.group-toggle:enabled")) {
          el.setAttribute(
            "aria-pressed",
            String(a.startsWith("dev:") ? state === "on" : !!el.closest(".lit,.engaged,.group-on")),
          );
        }
      }
      if (el.closest(".moods:not(.lamp-adjust)"))
        el.setAttribute("aria-pressed", String(el.classList.contains("selected")));
      if (el.matches(".selected,.chosen"))
        el.setAttribute(
          el.closest("#dock,[data-panel=nav]") ? "aria-current" : "aria-pressed",
          "true",
        );
    }
  }
  disclose(key, title, open) {
    return B(
      "fold:" + encodeURIComponent(key),
      I(open ? "down" : "next", 18),
      "disclose",
      title + " details",
    ).replace("<button", '<button aria-expanded="' + !!open + '"');
  }
  activeSource(id) {
    return this.state(id) === "on" && !this.attr(id).restored;
  }
  inventory(actionableLights = false) {
    const groupsByRoom = new Map();
    const put = (area, kind, id) => {
      if (!area || !this.activeSource(id)) return;
      if (!groupsByRoom.has(area)) groupsByRoom.set(area, new Map());
      const room = groupsByRoom.get(area);
      if (!room.has(kind)) room.set(kind, new Set());
      room.get(kind).add(id);
    };
    for (const [id, d] of Object.entries(this.d.devices))
      if (
        !d.hidden &&
        (!actionableLights || d.kind !== "light" || (this.d.controls && d.control)) &&
        !(this.d.applianceSources?.[id] ?? [this.d.applianceOutlets?.[id]]).some(
          (source) => source && this.activeSource(source),
        )
      )
        put(d.area, d.kind, id);
    for (const id of Object.keys(this.d.running || {}))
      put(this.d.runningAreas?.[id], "running", id);
    const sec = this.d.pages.security;
    for (const [grp, ids] of Object.entries(sec?.groups || {})) {
      const kind = sec.types[grp];
      if (["garage", "door", "window", "water"].includes(kind))
        for (const id of ids) put(sec.locations[id], kind, id);
    }
    return groupsByRoom;
  }
  badges(room, controls = false) {
    const kinds = {
      light: ["bulb", "lights"],
      fan: ["fan", "fans"],
      switch: ["plug", "outlets"],
      running: ["laundry", "appliances"],
      door: ["door", "doors"],
      garage: ["garage", "garage doors"],
      window: ["window", "windows"],
      water: ["drop", "leaks"],
    };
    const rows = Object.keys(kinds).filter(
      (k) => room?.get(k)?.size && (!controls || ["light", "fan", "switch"].includes(k)),
    );
    return rows.length
      ? '<span class="counts" style="--cols:' +
          (rows.length > 6 ? 4 : rows.length > 4 ? 3 : rows.length) +
          '">' +
          join(rows, (k) => {
            const n = room.get(k).size;
            return (
              '<span class="count ' +
              k +
              '" aria-label="' +
              n +
              " " +
              kinds[k][1] +
              '">' +
              n +
              I(localIcon(kinds[k][0]), 18) +
              "</span>"
            );
          }) +
          "</span>"
      : "";
  }
  roomCard(a, inventory) {
    const room = inventory.get(a),
      missing = this.visibleDevices(a).filter((x) => offline(this.state(x))).length;
    return B(
      "room:" + a,
      I(localIcon(this.areaIcon(a)), 24) +
        '<span class="room-label"><strong>' +
        esc(this.label(a)) +
        "</strong>" +
        this.badges(room) +
        (missing ? "<small>" + missing + " offline</small>" : "") +
        "</span>",
      "room-card glass" +
        (room?.size > 4 ? " dense" : "") +
        (room?.size >= 4 ? " packed" : "") +
        (room?.size >= 3 && [...room.values()].some((x) => x.size > 9) ? " oversize" : "") +
        (room ? " busy" : " quiet"),
    );
  }
  // Only an existing authorized scene or zone with the identical membership can
  // execute a physical room command. A partial match must stay disclosure-only.
  physicalLighting(lights, title = "Lighting", scene = null) {
    if (!this.d.controls || !lights.every((id) => this.d.devices[id].control)) return "";
    const same = (ids) => ids.length === lights.length && ids.every((id) => lights.includes(id));
    for (const key of scene ? [scene] : this.d.order) {
      const p = this.d.pages[key];
      if (!p?.complete || !p.lighting) continue;
      const ids = Object.keys(p.lighting);
      if (same(ids)) return this.lightingToggle(key, title, null, true);
      const zone = p.lighting[lights[0]]?.zone;
      if (zone && same(ids.filter((id) => p.lighting[id].zone === zone)))
        return this.lightingToggle(key, title, zone, true);
    }
    return "";
  }

  roomMetrics(area, sensorOnly) {
    const row = this.atmoRow(area);
    if (!row) return "";
    const air = this.d.pages.apps?.air?.[row.name] || {};
    const fields = [
      ["temp", row.temp],
      ["drop", row.humidity],
      ["CO₂", air["CO₂"]],
      ["PM₂.₅", air["PM2.5"]],
      ["VOC", air.VOC],
    ];
    const render = (fields) =>
      join(
        fields.filter(([, id]) => id),
        ([field, id]) => {
          const climate = field === "temp" || field === "drop";
          const v = this.state(id);
          const value = climate
            ? this.value(id)
            : offline(v)
              ? v === "unavailable"
                ? "N/A"
                : "—"
              : this.measurement(v, field === "PM₂.₅");
          return (
            "<span>" +
            esc(value) +
            (climate ? I(field, 18) : "<small>" + field + "</small>") +
            "</span>"
          );
        },
      );
    const data = join(
      [render(fields.slice(0, 2)), render(fields.slice(2))].filter(Boolean),
      (items) => '<span class="reading-set">' + items + "</span>",
    );
    const lead = B(
      this.roomRoute(row),
      '<span class="quick-values">' + (data || "Atmosphere") + "</span>" + I("next", 18),
      "room-readings",
      "Atmosphere for " + this.label(area),
    );
    if (!sensorOnly) return lead;
    const dew =
      row.temp && row.humidity
        ? line("drop", "Dew point", this.currentMetric([row.temp, row.humidity]))
        : "";
    const aqi = air.AQI ? line("wave", "Air quality index", this.value(air.AQI)) : "";
    return lead + list(dew + aqi);
  }

  roomPanel(area) {
    const ids = this.visibleDevices(area),
      lights = ids.filter((id) => this.d.devices[id].kind === "light");
    const key = "room-" + area;
    let h = this.roomMetrics(area, !ids.length);
    if (lights.length === 1) h += this.devices(lights);
    if (lights.length > 1) {
      const expanded = this.expanded?.has(key);
      const group = this.physicalLighting(lights);
      h +=
        '<div class="zone-row">' +
        (group
          ? group + this.disclose(key, "Lighting", expanded)
          : B(
              "fold:" + encodeURIComponent(key),
              disc(localIcon("bulb"), lights.some((x) => this.level(x)) ? "gold" : "", 24) +
                '<span class="group-label">Lighting</span><span class="sensor-count">' +
                lights.length +
                "</span>" +
                I(expanded ? "down" : "next", 18),
              "area-lighting disclose",
              "Lighting details",
            ).replace("<button", '<button aria-expanded="' + !!expanded + '"')) +
        "</div>" +
        (expanded ? this.devices(lights, null, true) : "");
    }
    for (const [type, label] of [
      ["fan", "Fans"],
      ["switch", "Outlets"],
    ]) {
      const items = ids.filter((id) => this.d.devices[id].kind === type);
      if (items.length) h += section(label) + this.devices(items, null, true);
    }
    const sec = this.d.pages.security;
    let signals = "";
    for (const [g, items] of Object.entries(sec?.groups || {})) {
      const contacts = items.filter((id) => sec.locations[id] === area);
      if (contacts.length)
        signals += list(
          join(contacts, (id) =>
            line(
              this.sensorIcon(sec, g, id),
              sec.types[g] === "occupancy" && this.sensorName(sec, id, true) === this.label(area)
                ? "Occupancy"
                : this.sensorName(sec, id, true),
              this.statusLabel(sec.types[g], this.state(id)),
              "",
              this.state(id) === "on"
                ? ["door", "window", "garage"].includes(sec.types[g])
                  ? "blue"
                  : sec.types[g] === "occupancy"
                    ? "gold"
                    : "peach"
                : "",
            ),
          ),
        );
    }
    if (signals) h += section("Sensors") + signals;
    const scenes = this.d.order.filter((id) => {
      const p = this.d.pages[id];
      return p.area === area || p.areas?.includes(area);
    });
    if (scenes.length) h += section("Related scenes");
    return (
      h +
        list(join(scenes, (k) => line("house", this.d.pages[k].title, "Open scene", "go:" + k))) ||
      help("No visible controls or readings assigned to this area.")
    );
  }
  active(top = this.stack.at(-1) || {}) {
    const d = this.d,
      sec = d.pages.security,
      inventory = this.inventory(true);
    let h = "";
    const priorities = [];
    // Each priority summary retains a breakdown even while collapsed.
    const summary = (title, kind, icon, items, badge) => {
      if (!items.length) {
        top.categories?.delete("activity-" + kind);
        return "";
      }
      const counts = new Map();
      for (const { symbol, label } of items) {
        const entry = counts.get(symbol) || { count: 0, label };
        entry.count++;
        counts.set(symbol, entry);
      }
      const key = "activity-" + kind;
      const expanded = top.categories?.get(key) ?? kind === "safety";
      priorities.push([key, expanded, items.map(({ symbol, label }) => [symbol, label])]);
      return (
        '<details class="activity-category ' +
        kind +
        '" data-run="' +
        key +
        '"' +
        (expanded ? " open" : "") +
        "><summary>" +
        disc(icon, kind === "safety" ? "peach" : kind === "security" ? "blue" : "gold", 24) +
        '<div class="priority"><div><strong>' +
        esc(title) +
        "</strong><span>" +
        items.length +
        " " +
        badge +
        '</span></div><div class="activity-types">' +
        join(
          [...counts],
          ([symbol, { count, label }]) =>
            '<span aria-label="' +
            count +
            " " +
            esc(label) +
            '">' +
            count +
            I(localIcon(symbol), 18) +
            "</span>",
        ) +
        "</div></div>" +
        I("next", 18) +
        "</summary>" +
        list(join(items, ({ row }) => row)) +
        "</details>"
      );
    };
    const symbols = {
      smoke: ["flame", "smoke"],
      carbon_monoxide: ["carbonMonoxide", "carbon monoxide"],
      water: ["drop", "water"],
      garage: ["garage", "garage doors"],
      door: ["door", "doors"],
      window: ["window", "windows"],
    };
    for (const [title, types] of [
      ["Safety", ["smoke", "water"]],
      ["Security", ["garage", "door", "window"]],
    ]) {
      const items = [];
      for (const type of types)
        for (const g of Object.keys(sec?.groups || {}).filter((g) => sec.types[g] === type)) {
          for (const id of sec.groups[g].filter((id) => this.activeSource(id))) {
            const co = (sec.classes?.[id] || this.attr(id).device_class) === "carbon_monoxide";
            const [symbol, label] = symbols[co ? "carbon_monoxide" : type];
            items.push({
              symbol,
              label,
              row: line(
                this.sensorIcon(sec, g, id) || symbol,
                this.sensorName(sec, id),
                this.statusLabel(type, this.state(id)),
                "",
                title === "Safety" ? "peach" : "blue",
              ),
            });
          }
        }
      h +=
        title === "Safety"
          ? summary(title, "safety", "flame", items, items.length === 1 ? "alert" : "alerts")
          : summary(title, "security", "security", items, "open");
    }
    const running = Object.keys(d.running || {})
      .filter((id) => this.activeSource(id))
      .map((id) => {
        const symbol = d.runningIcons?.[id] || this.attr(id).icon || "laundry";
        const label = this.displayName(d.running[id], "Appliance");
        return {
          symbol,
          label,
          row: line(
            symbol,
            label,
            d.runningAreas?.[id] ? this.label(d.runningAreas[id]) : "Running",
            "",
            "gold",
          ),
        };
      });
    h += summary("Appliances", "running", running[0]?.symbol, running, "running");
    const rooms = [];
    for (const [area, room] of inventory) {
      const ids = ["light", "fan", "switch"].flatMap((k) => [...(room.get(k) || [])]);
      if (ids.length) rooms.push({ area, ids, room });
    }
    const listed = this.listedLights();
    if (listed.length)
      h +=
        '<div class="activity-tools">' +
        section(
          "Lights on · " + listed.length,
          B("checklist", "Turn off listed lights", "text-action"),
        ) +
        "</div>";
    else if (rooms.length) h += section("By room");
    top.rooms ??= new Map();
    // Reconsider the automatic default on a real size or inventory change.
    // Deliberately opened and closed rooms take precedence.
    const layout = JSON.stringify([
      this.clientWidth,
      this.clientHeight,
      priorities,
      rooms.map((r) => [r.area, r.ids]),
    ]);
    if (top.roomLayout !== layout) {
      top.autoOpen = undefined;
      top.roomLayout = layout;
    }
    // Skip a large transient render when even the minimum height cannot fit.
    if (
      top.autoOpen === undefined &&
      rooms.reduce((n, r) => n + 56 * (1 + r.ids.length), 0) > this.clientHeight
    )
      top.autoOpen = false;
    const fits = top.autoOpen ?? true;
    for (const area of top.rooms.keys())
      if (!rooms.some((r) => r.area === area)) top.rooms.delete(area);
    for (const { area, ids, room } of rooms) {
      const open = top.rooms.get(area) ?? fits;
      h +=
        B(
          "activeRoom:" + area,
          "<strong>" +
            esc(this.label(area)) +
            "</strong>" +
            this.badges(room, true) +
            I("next", 18),
          "active-heading",
        ).replace("<button", '<button aria-expanded="' + open + '"') +
        (open ? this.devices(ids, null, false, true) : "");
    }
    const missing = [
      ...Object.keys(d.devices).filter((id) => !d.devices[id].hidden),
      ...Object.keys(d.running || {}),
      ...Object.values(sec?.groups || {}).flat(),
    ].filter((id) => offline(this.state(id)));
    if (missing.length) h += help(missing.length + " controls or sensors have no current reading.");
    return h || help("No activity reported.");
  }
  displayName(name, fallback) {
    return !name || /^[a-z_]+\.[a-z0-9_]+$/.test(name) ? fallback : name;
  }
  // A Studio shortcut is useful only when the mapping itself needs repair.
  // Offline equipment, access restrictions and HA alerts need a different fix.
  configurationRepairs(key) {
    const d = this.d,
      p = d.pages[key];
    const fixes = [];
    if (!d.admin || !d.discovery || !p?.area || !Object.hasOwn(d.review || {}, key)) return fixes;
    if (d.review[key].some((x) => x.id.startsWith("light.") && x.status === "Missing entity"))
      fixes.push(["fixLighting", "Replace a missing light", "Scene controls"]);
    if (p.av?.audioMappingMissing)
      fixes.push(["fixAudio", "Replace a missing audio player", "Entertainment"]);
    return fixes;
  }

  // The directory's icon describes a room. Only entity artwork or a device
  // symbol belongs next to an individual assignment.
  assignmentIcon(id, nativeIcon) {
    const icon = this.d.devices[id]?.nativeIcon || nativeIcon || this.attr(id).icon;
    return isNativeIcon(icon) ? icon : localIcon(id.startsWith("fan.") ? "fan" : "bulb");
  }

  assignmentInfo(k, x) {
    const d = this.d;
    const name =
      d.devices[x.id]?.name ||
      x.name ||
      d.pages[k].lighting?.[x.id]?.name ||
      (x.status !== "Permission needed" && this.attr(x.id).friendly_name);
    const label = this.displayName(name, x.id.startsWith("fan.") ? "Fan" : "Light");
    const state =
      x.status === "Assigned"
        ? offline(this.state(x.id)) || this.attr(x.id).restored
          ? "Offline"
          : "Ready"
        : x.status;
    return { ...x, label, state };
  }

  assignmentIssues() {
    const d = this.d;
    if (!d?.admin || !d.discovery) return [];
    const issues = [];
    for (const [key, items] of Object.entries(d.review || {})) {
      if (!d.pages[key]?.area) continue;
      for (const item of items) {
        const info = this.assignmentInfo(key, item);
        if (info.state !== "Ready") issues.push({ key, ...info });
      }
    }
    return issues;
  }

  assignmentNotice({ key, id, label, state, nativeIcon }) {
    const missing = state === "Missing entity" && id.startsWith("light.");
    const guidance =
      {
        "Missing entity": missing
          ? "Replace the light in Home Studio."
          : "Review the fan in Home Studio.",
        "Permission needed": "Review Home Assistant read and control access.",
        "Disabled in Home Assistant": "Check the entity in Home Assistant.",
        "Device disabled in Home Assistant": "Check the parent device in Home Assistant.",
        "Hidden in Home Assistant": "Review entity visibility in Home Assistant.",
        "Excluded in rooms.yaml": "Review the profile’s room exclusions.",
        "Ensemble Exclude label": "Review entity and device labels.",
        "Missing scene area": "Review the scene’s areas in Home Studio.",
        "No area assigned": "Assign an area in Home Assistant.",
        "Outside scene areas": "Compare the entity area with the scene in Home Studio.",
        "Overlapping light assignments": "Choose the group or its individual members.",
        "Repeated group member": "Remove duplicate or circular group membership.",
        "Group spans multiple areas": "Review member areas in Home Assistant.",
        "Group member hidden, disabled or excluded": "Review member visibility and exclusions.",
        Offline: "Check the device connection in Home Assistant.",
      }[state] ||
      (state.toLowerCase().includes("group")
        ? "Review the light group in Home Assistant."
        : "Check the assignment in Home Studio.");
    return line(
      this.assignmentIcon(id, nativeIcon),
      label,
      this.d.pages[key].title + " · " + state + ". " + guidance,
      missing ? "studio:fixLighting:" + key : "",
      "peach",
    );
  }

  inventoryScene(k, items) {
    const d = this.d,
      p = d.pages[k];
    const info = items.map((x) => this.assignmentInfo(k, x));
    const ready = info.filter((x) => x.state === "Ready").length;
    const names = (p.areas || [p.area]).map((a) => this.label(a)).join(" · ");
    const available = (d.unassigned?.[k] || []).filter((id) => d.devices[id]);
    const heading = disc(p.icon) + txt(p.title, ready + " of " + items.length + " ready");
    if (!d.discovery)
      return line(
        p.icon,
        p.title,
        names + " · " + ready + " of " + items.length + " ready",
        "assign:" + k,
      );
    return (
      '<details class="scene-audit" data-run="scene-' +
      esc(k) +
      '"><summary>' +
      heading +
      I("next", 17) +
      "</summary>" +
      '<div class="audit-name">' +
      txt("Areas", names) +
      B("studio:scene:" + k, I("edit", 20), "edit-scene", "Edit scene · " + p.title) +
      "</div>" +
      (info.length
        ? list(
            join(info, (x) =>
              line(
                this.assignmentIcon(x.id, x.nativeIcon),
                x.label,
                (x.area ? this.label(x.area) + " · " : "") + x.state,
              ),
            ),
          )
        : help("No light or fan assignments.")) +
      (p.av
        ? list(
            line(
              "tv",
              "Entertainment",
              p.av.audioMappingMissing
                ? "Check audio assignment"
                : p.av.audio?.fallback
                  ? "TV audio"
                  : p.av.audio
                    ? "Audio assigned"
                    : "Configured",
            ),
          )
        : "") +
      (available.length
        ? section("Available to add") +
          list(
            join(available, (id) =>
              line(this.assignmentIcon(id), d.devices[id].name, this.label(d.devices[id].area)),
            ),
          )
        : "") +
      (info.length || available.length || p.av
        ? '<details class="technical" data-run="technical-' +
          esc(k) +
          '"><summary>Technical details</summary>' +
          list(
            join(info, (x) => line("layers", x.label, x.id)) +
              join(available, (id) => line("layers", d.devices[id].name + " · Available", id)) +
              (p.av ? this.avDiagnostics(p.av) : ""),
          ) +
          "</details>"
        : "") +
      "</details>"
    );
  }

  backstage() {
    const d = this.d;
    if (!d.admin) return "";
    const rows = Object.entries(d.review || {}).filter(([k]) => d.pages[k]?.area);
    let h = list(line("ha", "Home Assistant", "Open dashboard", "openHA"));
    const repairs = join(rows, ([k]) =>
      join(
        this.configurationRepairs(k).filter(([route]) => route !== "fixLighting"),
        ([route, title, step]) =>
          line(
            "bell",
            title,
            d.pages[k].title + " · " + step,
            "studio:" + route + ":" + k,
            "peach",
          ),
      ),
    );
    const notices =
      join(this.assignmentIssues(), (item) => this.assignmentNotice(item)) +
      join(d.issues || [], (x) => line("bell", x.name, x.detail, "", "peach")) +
      (d.error ? help(d.error) : "");
    if (repairs || notices) h += section("Needs attention") + list(repairs + notices);
    if (!rows.length)
      h += help(
        "Welcome. Open Home Studio to choose your first area. You can also import an existing profile.",
      );
    else
      h +=
        '<details data-run="scenes"><summary>Scene inventory · ' +
        rows.length +
        "</summary>" +
        join(rows, ([k, items]) => this.inventoryScene(k, items)) +
        "</details>";
    return (
      h +
      section("Diagnostics") +
      list(
        line("history", "Execution History", "Recent actions and failures", "history") +
          line("check", "Redacted report", "Download a summary", "report"),
      ) +
      section("Configuration") +
      list(
        line("house", "Home Studio", "Scenes, Home Check and settings", "studio:open") +
          line("layers", "Profile Management", "Import, export and restore", "profile:open") +
          line("layers", "Reload configuration", "Validate household files", "reload"),
      ) +
      section("About") +
      help("Ensemble " + d.version + " · Schema " + (d.schema || (d.discovery ? 3 : 2)))
    );
  }
  // Only the administrator inventory shows HA entity IDs.
  avDiagnostics(a) {
    if (!this.d.admin) return "";
    const targets = [
      ["Apple TV remote", a.appleRemote],
      ["Google TV remote", a.googleRemote],
      ["Apple TV keyboard focus", a.appleKeyboardFocus],
      ["Cast", a.cast],
      [a.audio?.fallback ? "TV audio" : "Audio player", a.audio?.entity],
    ];
    return join(
      targets.filter(([, id]) => id),
      ([label, id]) => line("layers", label + " · " + cap(this.state(id) || "Unavailable"), id),
    );
  }

  equipment(k) {
    const a = this.d.pages[k].av,
      m = this.media(k);
    const state = (id) => cap(this.state(id) || "Unavailable");
    const header = (name, glyph, detail, action = "") =>
      '<div class="device-head">' + disc(glyph, "gold", 22) + txt(name, detail) + action + "</div>";
    const items = ["tv", ...a.preferred].filter((id) => a[id]);
    const rows = join(items, (id) => {
      const tv = id === "tv",
        awakeNow = awake(this.state(a[id])),
        name = tv ? "TV" : this.source(k, id);
      const active = !m.pending && m.dest === id;
      const casting = active && id === "google" && this.state(a.cast) === "playing";
      const context = tv ? (m.dest ? m.name : "") : active ? m.app : "";
      const detail = [state(a[id]), casting && "Casting", context !== name && context]
        .filter(Boolean)
        .join(" · ");
      // A sleeping remote is still connected. Only flag a missing response
      // on the device that depends on it, without exposing a technical ID.
      const remote = !tv && a[id + "Remote"];
      const warning = !this.avAvailable(a[id])
        ? "Check the " + name + " connection."
        : remote && !this.avAvailable(remote)
          ? "Remote unavailable. Check the " + name + " connection."
          : "";
      const verb = tv ? (awakeNow ? "Turn off" : "Turn on") : awakeNow ? "Sleep" : "Wake";
      const power =
        a.equipment?.includes(id) && this.d.controls && this.avAvailable(a[id])
          ? B(
              "hardware:" + k + ":" + id + ":" + (awakeNow ? "sleep" : "wake"),
              I("power", 18) + verb,
              "equipment-power" + (tv && awakeNow ? " danger" : ""),
              verb + " " + name,
              !this.canPower(k, id),
            )
          : "";

      const actions =
        !tv && active && a.commands.includes(id) && this.d.controls
          ? '<div class="device-actions">' +
            B(
              "key:" + k + ":" + id + ":play",
              I(m.playing ? "pause" : "play", 18) + (m.playing ? "Pause" : "Play"),
              "",
              m.playing ? "Pause" : "Play",
              !this.canKey(k, id, "play"),
            ) +
            B(
              "key:" + k + ":" + id + ":home",
              I("house", 18) + "Home",
              "",
              "Home",
              !this.canKey(k, id, "home"),
            ) +
            B("remote:" + k, I("remote", 18) + "Remote", "", "Open Remote") +
            "</div>"
          : "";
      return (
        '<section class="equipment-item" data-player="' +
        id +
        '">' +
        header(name, this.deviceGlyph(id), detail, power) +
        (warning
          ? '<p class="equipment-warning" role="status">' + I("bell", 17) + esc(warning) + "</p>"
          : "") +
        actions +
        "</section>"
      );
    });
    return '<div class="equipment-list">' + rows + "</div>";
  }
}
