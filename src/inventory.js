/*
 * The inventory connects a person’s physical rooms to the devices the server says they can see.
 * It powers All Rooms, What's On and the administrator's Backstage view. A Map pairs keys with
 * values. A Set collects unique items, so one device can appear in two scenes and count only
 * once in a room.
 */
/** One view of the backend's permission-filtered inventory. Counts use actual
 * states, never a shortcut, an availability guess or an inferred load. */
class Inventory {
  // After rendering, set accessible button states and decide how many groups fit in the visible
  // space.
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
    for (const element of root.querySelectorAll("button[data-a]")) {
      const action = element.dataset.a;
      if (
        action.startsWith("dev:") ||
        action.startsWith("light:") ||
        action.startsWith("zlight:")
      ) {
        const id = action.split(":")[1],
          state = this.state(id);
        if (action.startsWith("dev:") && offline(state)) {
          element.classList.add("unavailable");
          element.setAttribute(
            "aria-label",
            (element.getAttribute("aria-label") || element.textContent) + " · Unavailable",
          );
        } else if (action.startsWith("dev:") || element.matches(".big,.group-toggle:enabled")) {
          element.setAttribute(
            "aria-pressed",
            String(
              action.startsWith("dev:")
                ? state === "on"
                : !!element.closest(".lit,.engaged,.group-on"),
            ),
          );
        }
      }
      if (element.closest(".moods:not(.lamp-adjust)"))
        element.setAttribute("aria-pressed", String(element.classList.contains("selected")));
      if (element.matches(".selected,.chosen"))
        element.setAttribute(
          element.closest("#dock,[data-panel=nav]") ? "aria-current" : "aria-pressed",
          "true",
        );
    }
  }
  // Build a button that expands a list. Its expanded flag tells a screen reader whether the
  // contents are visible.
  disclose(key, title, open) {
    return renderButton(
      "fold:" + encodeURIComponent(key),
      renderIcon(open ? "down" : "next", 18),
      "disclose",
      title + " details",
    ).replace("<button", '<button aria-expanded="' + !!open + '"');
  }
  // Count a current on report. A restored state from the last HA session is too old to establish
  // activity.
  activeSource(id) {
    return this.state(id) === "on" && !this.attr(id).restored;
  }
  // Group active items by area and device type. The optional flag narrows the light list to
  // devices this user can control.
  inventory(actionableLights = false) {
    const groupsByRoom = new Map();
    // For each active item, find its room, then its category, then add its ID to the set for
    // that category.
    const put = (area, kind, id) => {
      if (!area || !this.activeSource(id)) return;
      if (!groupsByRoom.has(area)) groupsByRoom.set(area, new Map());
      const room = groupsByRoom.get(area);
      if (!room.has(kind)) room.set(kind, new Set());
      room.get(kind).add(id);
    };
    for (const [id, device] of Object.entries(this.d.devices))
      if (
        !device.hidden &&
        (!actionableLights || device.kind !== "light" || (this.d.controls && device.control)) &&
        !(this.d.applianceSources?.[id] ?? [this.d.applianceOutlets?.[id]]).some(
          (source) => source && this.activeSource(source),
        )
      )
        put(device.area, device.kind, id);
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
  // Turn per-category counts into the small summary symbols next to a room.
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
      (category) =>
        room?.get(category)?.size && (!controls || ["light", "fan", "switch"].includes(category)),
    );
    return rows.length
      ? '<span class="counts" style="--cols:' +
          (rows.length > 6 ? 4 : rows.length > 4 ? 3 : rows.length) +
          '">' +
          joinMarkup(rows, (category) => {
            const count = room.get(category).size;
            return (
              '<span class="count ' +
              category +
              '" aria-label="' +
              count +
              " " +
              kinds[category][1] +
              '">' +
              count +
              renderIcon(localIcon(kinds[category][0]), 18) +
              "</span>"
            );
          }) +
          "</span>"
      : "";
  }
  // Build a directory entry with the room name, picture and activity summary.
  roomCard(areaId, inventory) {
    const room = inventory.get(areaId),
      missing = this.visibleDevices(areaId).filter((x) => offline(this.state(x))).length;
    return renderButton(
      "room:" + areaId,
      renderIcon(localIcon(this.areaIcon(areaId)), 24) +
        '<span class="room-label"><strong>' +
        escapeHtml(this.label(areaId)) +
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
      const scenePage = this.d.pages[key];
      if (!scenePage?.complete || !scenePage.lighting) continue;
      const ids = Object.keys(scenePage.lighting);
      if (same(ids)) return this.lightingToggle(key, title, null, true);
      const zone = scenePage.lighting[lights[0]]?.zone;
      if (zone && same(ids.filter((id) => scenePage.lighting[id].zone === zone)))
        return this.lightingToggle(key, title, zone, true);
    }
    return "";
  }

  // Find the temperature, humidity and other measurements available for this physical room.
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
      joinMarkup(
        fields.filter(([, id]) => id),
        ([field, id]) => {
          const climate = field === "temp" || field === "drop";
          const reading = this.state(id);
          const value = climate
            ? this.value(id)
            : offline(reading)
              ? reading === "unavailable"
                ? "N/A"
                : "—"
              : this.measurement(reading, field === "PM₂.₅");
          return (
            "<span>" +
            escapeHtml(value) +
            (climate ? renderIcon(field, 18) : "<small>" + field + "</small>") +
            "</span>"
          );
        },
      );
    const data = joinMarkup(
      [render(fields.slice(0, 2)), render(fields.slice(2))].filter(Boolean),
      (items) => '<span class="reading-set">' + items + "</span>",
    );
    const lead = renderButton(
      this.roomRoute(row),
      '<span class="quick-values">' + (data || "Atmosphere") + "</span>" + renderIcon("next", 18),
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

  // Combine room readings and device controls with links to the scenes that use this room.
  roomPanel(area) {
    const ids = this.visibleDevices(area),
      lights = ids.filter((id) => this.d.devices[id].kind === "light");
    const key = "room-" + area;
    let markup = this.roomMetrics(area, !ids.length);
    if (lights.length === 1) markup += this.devices(lights);
    if (lights.length > 1) {
      const expanded = this.expanded?.has(key);
      const group = this.physicalLighting(lights);
      markup +=
        '<div class="zone-row">' +
        (group
          ? group + this.disclose(key, "Lighting", expanded)
          : renderButton(
              "fold:" + encodeURIComponent(key),
              disc(localIcon("bulb"), lights.some((x) => this.level(x)) ? "gold" : "", 24) +
                '<span class="group-label">Lighting</span><span class="sensor-count">' +
                lights.length +
                "</span>" +
                renderIcon(expanded ? "down" : "next", 18),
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
      if (items.length) markup += section(label) + this.devices(items, null, true);
    }
    const sec = this.d.pages.security;
    let signals = "";
    for (const [groupName, items] of Object.entries(sec?.groups || {})) {
      const contacts = items.filter((id) => sec.locations[id] === area);
      if (contacts.length)
        signals += list(
          joinMarkup(contacts, (id) =>
            line(
              this.sensorIcon(sec, groupName, id),
              sec.types[groupName] === "occupancy" &&
                this.sensorName(sec, id, true) === this.label(area)
                ? "Occupancy"
                : this.sensorName(sec, id, true),
              this.statusLabel(sec.types[groupName], this.state(id)),
              "",
              this.state(id) === "on"
                ? ["door", "window", "garage"].includes(sec.types[groupName])
                  ? "blue"
                  : sec.types[groupName] === "occupancy"
                    ? "gold"
                    : "peach"
                : "",
            ),
          ),
        );
    }
    if (signals) markup += section("Sensors") + signals;
    const scenes = this.d.order.filter((id) => {
      const scene = this.d.pages[id];
      return scene.area === area || scene.areas?.includes(area);
    });
    if (scenes.length) markup += section("Related scenes");
    return (
      markup +
        list(
          joinMarkup(scenes, (sceneId) =>
            line("house", this.d.pages[sceneId].title, "Open scene", "go:" + sceneId),
          ),
        ) || helpText("No visible controls or readings assigned to this area.")
    );
  }

  /**
   * Create one expandable category for What’s On. Remember the expanded categories in the panel
   * and count higher priority sections before deciding which rooms fit.
   */
  activityCategory(top, priorities, title, kind, icon, items, badge) {
    if (!items.length) {
      top.categories?.delete("activity-" + kind);
      return "";
    }
    // Count each symbol separately so several open doors share one summary.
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
      escapeHtml(title) +
      "</strong><span>" +
      items.length +
      " " +
      badge +
      '</span></div><div class="activity-types">' +
      joinMarkup(
        [...counts],
        ([symbol, { count, label }]) =>
          '<span aria-label="' +
          count +
          " " +
          escapeHtml(label) +
          '">' +
          count +
          renderIcon(localIcon(symbol), 18) +
          "</span>",
      ) +
      "</div></div>" +
      renderIcon("next", 18) +
      "</summary>" +
      list(joinMarkup(items, ({ row }) => row)) +
      "</details>"
    );
  }

  /**
   * Build the safety, security and appliance summaries first. Each uses the same category
   * renderer so the following rooms know how much space is already taken.
   */
  activityPriorities(top, priorities, sec, dashboard) {
    let markup = "";
    const summary = (title, kind, icon, items, badge) =>
      this.activityCategory(top, priorities, title, kind, icon, items, badge);
    // Pair each known class of alarm with an icon and a short name for the summary.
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
            const isCarbonMonoxide =
              (sec.classes?.[id] || this.attr(id).device_class) === "carbon_monoxide";
            const [symbol, label] = symbols[isCarbonMonoxide ? "carbon_monoxide" : type];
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
      markup +=
        title === "Safety"
          ? summary(title, "safety", "flame", items, items.length === 1 ? "alert" : "alerts")
          : summary(title, "security", "security", items, "open");
    }
    // Only list an appliance when the current reading indicates that it is running.
    const running = Object.keys(dashboard.running || {})
      .filter((id) => this.activeSource(id))
      .map((id) => {
        const symbol = dashboard.runningIcons?.[id] || this.attr(id).icon || "laundry";
        const label = this.displayName(dashboard.running[id], "Appliance");
        return {
          symbol,
          label,
          row: line(
            symbol,
            label,
            dashboard.runningAreas?.[id] ? this.label(dashboard.runningAreas[id]) : "Running",
            "",
            "gold",
          ),
        };
      });
    markup += summary("Appliances", "running", running[0]?.symbol, running, "running");
    return markup;
  }
  // Build What's On from current reports. Remember the sections the user expanded as the list
  // changes.
  active(top = this.stack.at(-1) || {}) {
    const dashboard = this.d,
      sec = dashboard.pages.security,
      inventory = this.inventory(true);
    const priorities = [];
    let markup = this.activityPriorities(top, priorities, sec, dashboard);
    const rooms = [];
    for (const [area, room] of inventory) {
      const ids = ["light", "fan", "switch"].flatMap((category) => [...(room.get(category) || [])]);
      if (ids.length) rooms.push({ area, ids, room });
    }
    const listed = this.listedLights();
    if (listed.length)
      markup +=
        '<div class="activity-tools">' +
        section(
          "Lights on · " + listed.length,
          renderButton("checklist", "Turn off listed lights", "text-action"),
        ) +
        "</div>";
    else if (rooms.length) markup += section("By room");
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
      rooms.reduce((height, roomGroup) => height + 56 * (1 + roomGroup.ids.length), 0) >
        this.clientHeight
    )
      top.autoOpen = false;
    const fits = top.autoOpen ?? true;
    for (const area of top.rooms.keys())
      if (!rooms.some((roomGroup) => roomGroup.area === area)) top.rooms.delete(area);
    for (const { area, ids, room } of rooms) {
      const open = top.rooms.get(area) ?? fits;
      markup +=
        renderButton(
          "activeRoom:" + area,
          "<strong>" +
            escapeHtml(this.label(area)) +
            "</strong>" +
            this.badges(room, true) +
            renderIcon("next", 18),
          "active-heading",
        ).replace("<button", '<button aria-expanded="' + open + '"') +
        (open ? this.devices(ids, null, false, true) : "");
    }
    const missing = [
      ...Object.keys(dashboard.devices).filter((id) => !dashboard.devices[id].hidden),
      ...Object.keys(dashboard.running || {}),
      ...Object.values(sec?.groups || {}).flat(),
    ].filter((id) => offline(this.state(id)));
    if (missing.length)
      markup += helpText(missing.length + " controls or sensors have no current reading.");
    return markup || helpText("No activity reported.");
  }
  // Use a short fallback if a readable label is missing or looks like a raw entity ID.
  displayName(name, fallback) {
    return !name || /^[a-z_]+\.[a-z0-9_]+$/.test(name) ? fallback : name;
  }
  // A Studio shortcut is useful only when the mapping itself needs repair.
  // Offline equipment, access restrictions and HA alerts need a different fix.
  configurationRepairs(key) {
    const dashboard = this.d,
      scene = dashboard.pages[key];
    const fixes = [];
    if (
      !dashboard.admin ||
      !dashboard.discovery ||
      !scene?.area ||
      !Object.hasOwn(dashboard.review || {}, key)
    )
      return fixes;
    if (
      dashboard.review[key].some((x) => x.id.startsWith("light.") && x.status === "Missing entity")
    )
      fixes.push(["fixLighting", "Replace a missing light", "Scene controls"]);
    if (scene.av?.audioMappingMissing)
      fixes.push(["fixAudio", "Replace a missing audio player", "Entertainment"]);
    return fixes;
  }

  // The directory's icon describes a room. Only entity artwork or a device
  // symbol belongs next to an individual assignment.
  assignmentIcon(id, nativeIcon) {
    const icon = this.d.devices[id]?.nativeIcon || nativeIcon || this.attr(id).icon;
    return isNativeIcon(icon) ? icon : localIcon(id.startsWith("fan.") ? "fan" : "bulb");
  }

  // Pair the configured name with the current assignment result. An assigned device may still be
  // offline.
  assignmentInfo(sceneId, assignment) {
    const dashboard = this.d;
    const name =
      dashboard.devices[assignment.id]?.name ||
      assignment.name ||
      dashboard.pages[sceneId].lighting?.[assignment.id]?.name ||
      (assignment.status !== "Permission needed" && this.attr(assignment.id).friendly_name);
    const label = this.displayName(name, assignment.id.startsWith("fan.") ? "Fan" : "Light");
    const state =
      assignment.status === "Assigned"
        ? offline(this.state(assignment.id)) || this.attr(assignment.id).restored
          ? "Offline"
          : "Ready"
        : assignment.status;
    return { ...assignment, label, state };
  }

  // Collect setup problems from visible scenes for the administrator's warning indicator.
  assignmentIssues() {
    const dashboard = this.d;
    if (!dashboard?.admin || !dashboard.discovery) return [];
    const issues = [];
    for (const [key, items] of Object.entries(dashboard.review || {})) {
      if (!dashboard.pages[key]?.area) continue;
      for (const item of items) {
        const info = this.assignmentInfo(key, item);
        if (info.state !== "Ready") issues.push({ key, ...info });
      }
    }
    return issues;
  }

  // Match a particular warning to the place where the administrator can address it.
  assignmentNotice({ key, id, label, state, nativeIcon }) {
    // A missing light can be replaced in Studio. An offline light still exists and may just need
    // to reconnect.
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

  // Show assignments and any relevant repairs for one configured scene.
  inventoryScene(sceneId, items) {
    const dashboard = this.d,
      scene = dashboard.pages[sceneId];
    const info = items.map((x) => this.assignmentInfo(sceneId, x));
    const ready = info.filter((x) => x.state === "Ready").length;
    const names = (scene.areas || [scene.area]).map((areaId) => this.label(areaId)).join(" · ");
    const available = (dashboard.unassigned?.[sceneId] || []).filter((id) => dashboard.devices[id]);
    const heading =
      disc(scene.icon) + renderLabel(scene.title, ready + " of " + items.length + " ready");
    if (!dashboard.discovery)
      return line(
        scene.icon,
        scene.title,
        names + " · " + ready + " of " + items.length + " ready",
        "assign:" + sceneId,
      );
    return (
      '<details class="scene-audit" data-run="scene-' +
      escapeHtml(sceneId) +
      '"><summary>' +
      heading +
      renderIcon("next", 17) +
      "</summary>" +
      '<div class="audit-name">' +
      renderLabel("Areas", names) +
      renderButton(
        "studio:scene:" + sceneId,
        renderIcon("edit", 20),
        "edit-scene",
        "Edit scene · " + scene.title,
      ) +
      "</div>" +
      (info.length
        ? list(
            joinMarkup(info, (x) =>
              line(
                this.assignmentIcon(x.id, x.nativeIcon),
                x.label,
                (x.area ? this.label(x.area) + " · " : "") + x.state,
              ),
            ),
          )
        : helpText("No light or fan assignments.")) +
      (scene.av
        ? list(
            line(
              "tv",
              "Entertainment",
              scene.av.audioMappingMissing
                ? "Check audio assignment"
                : scene.av.audio?.fallback
                  ? "TV audio"
                  : scene.av.audio
                    ? "Audio assigned"
                    : "Configured",
            ),
          )
        : "") +
      (available.length
        ? section("Available to add") +
          list(
            joinMarkup(available, (id) =>
              line(
                this.assignmentIcon(id),
                dashboard.devices[id].name,
                this.label(dashboard.devices[id].area),
              ),
            ),
          )
        : "") +
      (info.length || available.length || scene.av
        ? '<details class="technical" data-run="technical-' +
          escapeHtml(sceneId) +
          '"><summary>Technical details</summary>' +
          list(
            joinMarkup(info, (x) => line("layers", x.label, x.id)) +
              joinMarkup(available, (id) =>
                line("layers", dashboard.devices[id].name + " · Available", id),
              ) +
              (scene.av ? this.avDiagnostics(scene.av) : ""),
          ) +
          "</details>"
        : "") +
      "</details>"
    );
  }

  // Assemble administrator tools, integration details and the per-scene inventory.
  backstage() {
    const dashboard = this.d;
    if (!dashboard.admin) return "";
    const rows = Object.entries(dashboard.review || {}).filter(
      ([sceneId]) => dashboard.pages[sceneId]?.area,
    );
    let markup = list(line("ha", "Home Assistant", "Open dashboard", "openHA"));
    const repairs = joinMarkup(rows, ([sceneId]) =>
      joinMarkup(
        this.configurationRepairs(sceneId).filter(([route]) => route !== "fixLighting"),
        ([route, title, step]) =>
          line(
            "bell",
            title,
            dashboard.pages[sceneId].title + " · " + step,
            "studio:" + route + ":" + sceneId,
            "peach",
          ),
      ),
    );
    const notices =
      joinMarkup(this.assignmentIssues(), (item) => this.assignmentNotice(item)) +
      joinMarkup(dashboard.issues || [], (x) => line("bell", x.name, x.detail, "", "peach")) +
      (dashboard.error ? helpText(dashboard.error) : "");
    if (repairs || notices) markup += section("Needs attention") + list(repairs + notices);
    if (!rows.length)
      markup += helpText(
        "Welcome. Open Home Studio to choose your first area. You can also import an existing profile.",
      );
    else
      markup +=
        '<details data-run="scenes"><summary>Scene inventory · ' +
        rows.length +
        "</summary>" +
        joinMarkup(rows, ([sceneId, items]) => this.inventoryScene(sceneId, items)) +
        "</details>";
    return (
      markup +
      section("Diagnostics") +
      list(
        line("history", "Execution History", "Recent actions and failures", "history") +
          line("check", "Redacted report", "Download a summary", "report"),
      ) +
      section("Configuration") +
      list(
        this.rehearsalLink() +
          (this.options?.preview ? "" : line("edit", "Scene Management", "Create and edit scenes in Compose", "compose:manage")) +
          line("house", "Home Studio", "Scenes, Home Check and settings", "studio:open") +
          line("layers", "Profile Management", "Import, export and restore", "profile:open") +
          line("layers", "Reload configuration", "Validate household files", "reload"),
      ) +
      section("About") +
      helpText(
        "Ensemble " +
          dashboard.version +
          " · Schema " +
          (dashboard.schema || (dashboard.discovery ? 3 : 2)),
      )
    );
  }
  // Only the administrator inventory shows HA entity IDs.
  avDiagnostics(equipment) {
    if (!this.d.admin) return "";
    const targets = [
      ["Apple TV remote", equipment.appleRemote],
      ["Google TV remote", equipment.googleRemote],
      ["Apple TV keyboard focus", equipment.appleKeyboardFocus],
      ["Cast", equipment.cast],
      [equipment.audio?.fallback ? "TV audio" : "Audio player", equipment.audio?.entity],
    ];
    return joinMarkup(
      targets.filter(([, id]) => id),
      ([label, id]) =>
        line("layers", label + " · " + displayTitle(this.state(id) || "Unavailable"), id),
    );
  }

  // Group equipment controls and availability warnings by device on the Devices sheet.
  equipment(sceneId) {
    const equipment = this.d.pages[sceneId].av,
      playback = this.media(sceneId);
    const state = (id) => displayTitle(this.state(id) || "Unavailable");
    const header = (name, glyph, detail, action = "") =>
      '<div class="device-head">' +
      disc(glyph, "gold", 22) +
      renderLabel(name, detail) +
      action +
      "</div>";
    const items = ["tv", ...equipment.preferred].filter((id) => equipment[id]);
    const rows = joinMarkup(items, (id) => {
      const isTelevision = id === "tv",
        awakeNow = awake(this.state(equipment[id])),
        name = isTelevision ? "TV" : this.source(sceneId, id);
      const active = !playback.pending && playback.dest === id;
      const casting = active && id === "google" && this.state(equipment.cast) === "playing";
      const context = isTelevision
        ? playback.dest
          ? playback.name
          : ""
        : active
          ? playback.app
          : "";
      const detail = [state(equipment[id]), casting && "Casting", context !== name && context]
        .filter(Boolean)
        .join(" · ");
      // A sleeping remote is still connected. Only flag a missing response
      // on the device that depends on it, without exposing a technical ID.
      const remote = !isTelevision && equipment[id + "Remote"];
      const warning = !this.avAvailable(equipment[id])
        ? "Check the " + name + " connection."
        : remote && !this.avAvailable(remote)
          ? "Remote unavailable. Check the " + name + " connection."
          : "";
      const verb = isTelevision ? (awakeNow ? "Turn off" : "Turn on") : awakeNow ? "Sleep" : "Wake";
      const power =
        equipment.equipment?.includes(id) && this.d.controls && this.avAvailable(equipment[id])
          ? renderButton(
              "hardware:" + sceneId + ":" + id + ":" + (awakeNow ? "sleep" : "wake"),
              renderIcon("power", 18) + verb,
              "equipment-power" + (isTelevision && awakeNow ? " danger" : ""),
              verb + " " + name,
              !this.canPower(sceneId, id),
            )
          : "";

      const actions =
        !isTelevision && active && equipment.commands.includes(id) && this.d.controls
          ? '<div class="device-actions">' +
            renderButton(
              "key:" + sceneId + ":" + id + ":play",
              renderIcon(playback.playing ? "pause" : "play", 18) +
                (playback.playing ? "Pause" : "Play"),
              "",
              playback.playing ? "Pause" : "Play",
              !this.canKey(sceneId, id, "play"),
            ) +
            renderButton(
              "key:" + sceneId + ":" + id + ":home",
              renderIcon("house", 18) + "Home",
              "",
              "Home",
              !this.canKey(sceneId, id, "home"),
            ) +
            renderButton(
              "remote:" + sceneId,
              renderIcon("remote", 18) + "Remote",
              "",
              "Open Remote",
            ) +
            "</div>"
          : "";
      return (
        '<section class="equipment-item" data-player="' +
        id +
        '">' +
        header(name, this.deviceGlyph(id), detail, power) +
        (warning
          ? '<p class="equipment-warning" role="status">' +
            renderIcon("bell", 17) +
            escapeHtml(warning) +
            "</p>"
          : "") +
        actions +
        "</section>"
      );
    });
    return '<div class="equipment-list">' + rows + "</div>";
  }
}
