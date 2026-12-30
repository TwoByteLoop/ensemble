/*
 * A scene is the set of controls chosen for one page. A physical area is a room in Home
 * Assistant. A scene may span several areas or use only some of a room's lights. Keep those two
 * lists separate whenever you build a control.
 */
/** Room facts, dimmers, quick controls and directory. */
class Scenes {
  /** Resolve visible room labels in configured order. */
  sceneNames(scene) {
    const areas = scene.areas || [
      ...new Set([scene.area, ...Object.values(scene.lighting).map((light) => light.area)]),
    ];
    const zones = [
      ...new Set(
        Object.values(scene.lighting)
          .map((light) => light.zone)
          .filter(Boolean),
      ),
    ];
    if (scene.unresolved) return [scene.unresolved];
    return (scene.custom_zones && zones.length) || (areas.length === 1 && zones.length > 1)
      ? zones
      : areas
          .filter(Boolean)
          .map((areaId) => this.label(areaId))
          .filter(Boolean);
  }

  /** Omit unavailable readings from the heading. */
  facts(scene) {
    const readings = scene.readings,
      temp = readings.temperature
        ? this.state(readings.temperature)
        : this.attr(readings.zone).current_temperature,
      hum = readings.humidity
        ? this.state(readings.humidity)
        : this.attr(readings.zone).current_humidity;
    const unit =
      this.attr(readings.temperature).unit_of_measurement ||
      this.h.config?.unit_system?.temperature ||
      "°";
    return [
      temp != null &&
        String(temp).trim() &&
        Number.isFinite(+temp) &&
        !offline(String(temp)) &&
        "<span>" + this.measurement(temp) + escapeHtml(unit) + renderIcon("temp", 18) + "</span>",
      hum != null &&
        String(hum).trim() &&
        Number.isFinite(+hum) &&
        !offline(String(hum)) &&
        "<span>" + this.measurement(hum) + "%" + renderIcon("drop", 18) + "</span>",
    ]
      .filter(Boolean)
      .join("");
  }

  // An explicit on/off setting wins even if the light reports a brightness value.
  dimmerDevice(id) {
    const device = this.d.devices[id];
    return (
      device.kind === "light" &&
      !device.on_off_only &&
      (device.dim || this.attr(id).brightness != null)
    );
  }

  // Describe the extra ways to reach light controls to keyboard and screen reader users.
  lightButton(dimmable) {
    return (
      '<button aria-keyshortcuts="M Shift+F10" aria-description="Double-tap for lighting controls.' +
      (dimmable ? " Hold or slide horizontally for brightness." : "") +
      '"'
    );
  }

  // Decorative only. The real range remains in the tab order and owns the value.
  dimScale(level) {
    return (
      '<span class="dim-scale" aria-hidden="true"><span class="dim-bulb">' +
      renderIcon(localIcon("bulb"), 21) +
      '</span><span class="dim-track"><i></i></span><span class="dim-percent">' +
      Number(level) +
      "%</span></span>"
    );
  }

  // Both faces use identical geometry. The fill boundary clips the dark
  // lettering as it rises so labels stay readable at any brightness.
  dimTile(level, count, symbol) {
    const copy =
      disc(symbol || localIcon("bulb"), "", 24) +
      '<span class="dim-caption">Lights<span class="dim-count">' +
      escapeHtml(count) +
      '</span></span><span class="dim-percent">' +
      Number(level) +
      "%</span>";
    return (
      '<span class="dim-tile" aria-hidden="true"><span class="dim-line">' +
      copy +
      '</span><span class="dim-line">' +
      copy +
      "</span></span>"
    );
  }

  /** Render a control according to its device kind and effective permissions. */
  device(deviceId, prefix = "", localName = "", offOnly = false) {
    const device = this.d.devices[deviceId],
      level = this.level(deviceId),
      deviceName = prefix + this.displayName(localName || device.name, displayTitle(device.kind)),
      state = this.state(deviceId),
      dim = this.dimmerDevice(deviceId);
    const icon =
      device.nativeIcon ||
      this.attr(deviceId).icon ||
      (device.kind === "fan"
        ? "fan"
        : device.kind === "switch"
          ? "plug"
          : /lamp/i.test(deviceName)
            ? "lamp"
            : "bulb");
    // Showing a device and being able to adjust it require different checks. A read-only user
    // can still see the state.
    const slider = dim && this.d.controls && device.control && !offline(state);
    const key = "device:" + deviceId;
    const position = this.requestedLevel(key, level);
    return (
      this.fillFace("device row" + (level ? " enabled" : ""), slider ? "fill-row" : "", position) +
      renderButton(
        "dev:" + deviceId + (offOnly ? ":off" : ""),
        disc(localIcon(icon), level ? "gold" : "", 24) +
          renderLabel(deviceName, offline(state) ? "Unavailable" : device.special || "") +
          (offline(state) ? "" : '<span class="state-label">' + (level ? "On" : "Off") + "</span>"),
        "devbtn",
        offOnly && device.control ? "Turn off " + deviceName : deviceName,
        offline(state) || !this.d.controls || !device.control,
      ).replace("<button", device.kind === "light" ? this.lightButton(slider) : "<button") +
      (slider ? this.dimScale(position) + range(key, position, deviceName + " brightness") : "") +
      "</div>"
    );
  }

  // Intersect the lights assigned to this scene with the devices the current user can see.
  visibleLights(page) {
    return Object.keys(page.lighting).filter((id) => {
      const device = this.d.devices[id];
      return device?.kind === "light" && !device.hidden;
    });
  }

  // List the controls shown for a physical area, including devices outside the selected scene.
  visibleDevices(area) {
    return this.ids(area).filter((id) => !this.d.devices[id].hidden);
  }

  /** Pair adjacent numbered switches only for room controls. Dimmers need
   * a full-width drag surface even when their names suggest a pair. */
  deviceRows(ids, names = null, pair = false, offOnly = false) {
    const devices = this.d.devices;
    const name = (id) => {
      const device = devices[id];
      const raw = names?.[id]?.name || device.name;
      if (!raw || !offOnly || device.kind !== "fan") return raw;
      const area = this.label(device.area);
      const short = raw.slice(area.length).replace(/^[\s·–-]+/, "");
      return raw.toLowerCase().startsWith(area.toLowerCase() + " ") && short ? short : raw;
    };
    // Order the rendered labels without changing the profile or the IDs used by gestures.
    ids = ids.slice().sort((left, right) => sceneLights.cmp(name(left), name(right)));
    const render = (id) => this.device(id, "", name(id), offOnly);
    let rows = "";
    for (let index = 0; index < ids.length; index++) {
      const id = ids[index],
        next = ids[index + 1];
      const label = name(id);
      if (
        pair &&
        next &&
        !this.dimmerDevice(id) &&
        !this.dimmerDevice(next) &&
        label?.length <= 17 &&
        / 1$/.test(label) &&
        name(next) === label.slice(0, -1) + "2" &&
        devices[id].kind === devices[next].kind &&
        devices[id].area === devices[next].area
      ) {
        rows += '<div class="device-pair">' + render(id) + render(next) + "</div>";
        index++;
      } else rows += render(id);
    }
    return rows;
  }

  /** Render a filtered collection in display order. */
  devices(ids, names = null, pair = false, offOnly = false) {
    return ids.length
      ? '<div class="list">' + this.deviceRows(ids, names, pair, offOnly) + "</div>"
      : helpText(
          this.d.discovery ? "No visible controls in this area." : "No labeled controls here yet.",
        );
  }

  /** Keep a native range for keyboard access. Pointer gestures use the whole face. */
  groupFill(sceneId, zone = null, shortcut = false) {
    const scene = this.d.pages[sceneId];
    const ids = sceneLights.members(scene, zone, shortcut);
    const custom = sceneLights.zone(scene, zone);
    const groupName = custom?.name || zone || "Group";
    const visible = ids.filter(
      (id) => this.d.devices[id]?.kind === "light" && !this.d.devices[id].hidden,
    );
    const dimmers = visible.filter(
      (id) => scene.lighting[id].dim && !this.d.devices[id].on_off_only,
    );
    const active = dimmers.filter((id) => this.level(id));
    const on = visible.some((id) => this.level(id));
    // From darkness only dimmers with an enabled starting level can join a drag. A lit on/off
    // switch alone cannot set a dimming ratio.
    const fromOff =
      !on &&
      dimmers.some((id) => {
        const starter = scene.lighting[id].starter;
        return !!custom || starter === "native" || starter > 0;
      });
    const key = "mix:" + sceneId + (zone ? ":" + encodeURIComponent(zone) : "");
    // A group slider represents its brightest active dimmer. An empty list has a peak of zero.
    const level = this.requestedLevel(key, Math.max(0, ...active.map((id) => this.level(id))));
    // Explain a disabled group without revealing details about hidden members.
    let reason = "";
    if (!this.d.controls) reason = "View only";
    else if (visible.some((id) => offline(this.state(id)))) reason = "Unavailable";
    else if (!scene.complete || !ids.length || ids.length !== visible.length)
      reason = "Check setup";
    else if (visible.some((id) => !this.d.devices[id].control)) reason = "View only";
    const ready = !reason;
    return {
      key,
      reason,
      ready,
      on,
      level,
      slider:
        ready && (active.length || fromOff)
          ? range(key, level, groupName + " brightness", this.d.discovery ? 0 : 1)
          : "",
    };
  }

  /** Only numeric percentages are interpolated into styles. */
  fillFace(classes, kind, level) {
    const base = kind ? classes + " fill " + kind + (level ? " engaged" : "") : classes;
    return '<div class="' + base + '"' + (kind ? ' style="--v:' + Number(level) + '%"' : "") + ">";
  }

  /** Reflect current playback or a pending start on the main card. */
  entertainment(sceneId) {
    const dashboard = this.d,
      scene = dashboard.pages[sceneId];
    if (scene.entertainment?.systems?.length) return this.systemTile(sceneId);
    let ent = "";
    if (scene.av) {
      const playback = this.media(sceneId),
        isActive = playback.dest && !playback.pending;
      let buttons = renderButton(
        "pick:" + sceneId,
        renderIcon("apps", 22) + "Apps",
        "",
        "Entertainment apps",
      );
      if (isActive)
        buttons += renderButton(
          "remote:" + sceneId,
          renderIcon("remote", 22) + "Remote",
          "",
          "Open remote",
        );
      if ((isActive || playback.pending) && dashboard.controls && scene.av.canOff)
        buttons += renderButton(
          "off:" + sceneId,
          renderIcon("power", 21) + "Off",
          "power",
          "Entertainment Off",
        );
      const label = isActive
        ? renderLabel("Entertainment", playback.status)
        : disc("tv", "gold", 22) +
          renderLabel(
            "Entertainment",
            playback.status === "Off" ? "Choose an app or input" : playback.status,
          ) +
          renderIcon("next", 17);
      const heading = isActive
        ? '<div class="ent-title">' + label + "</div>"
        : renderButton(
            (playback.pending ? "sources:" : "pick:") + sceneId,
            label,
            "ent-title",
            "Entertainment · " + playback.status,
          );
      ent =
        '<div class="ent glass ' +
        (isActive ? "on" : "idle") +
        '"><div class="ent-row">' +
        heading +
        (isActive || playback.pending ? '<div class="tools">' + buttons + "</div>" : "") +
        "</div></div>";
    }
    return ent;
  }

  /**
   * Render the lighting shortcut for this scene. A group that can dim gets a vertical slider.
   * Its label counts only the visible lights that are on.
   */
  sceneLightTile(sceneId, scene, ids, lightsOn, top) {
    const group = this.groupFill(sceneId,null,true);
    const count = lightsOn ? lightsOn + " on" : "Off";
    return (
      this.fillFace(
        "quick glass light" +
          (lightsOn ? " lit" : "") +
          (group.ready && ids.some((id) => scene.lighting[id].dim) ? " dimmable" : ""),
        "demo-fill",
        group.level,
      ) +
      renderButton(
        group.ready ? "light:" + sceneId + ":toggle" : "lights:" + sceneId,
        top(
          this.summaryIcon(ids, "light"),
          !ids.length
            ? "Set up"
            : ids.some((entityId) => offline(this.state(entityId)))
              ? "Check lights"
              : count,
          "Lights",
          lightsOn > 0,
        ),
        "big",
      ).replace(
        "<button",
        '<button aria-keyshortcuts="M Shift+F10" aria-description="' +
          (group.ready
            ? "Tap to toggle. Double-tap for lighting controls." +
              (group.slider ? " Hold or slide vertically for brightness." : "")
            : "Open lighting controls.") +
          '"',
      ) +
      (group.ready
        ? renderButton("lights:" + sceneId, "", "lighting-access", "Lighting controls")
        : "") +
      (group.slider
        ? this.dimTile(group.level, count, this.summaryIcon(ids, "light")) +
          group.slider.replace("<input", '<input aria-orientation="vertical"')
        : "") +
      "</div>"
    );
  }
  /** Compose shortcuts for the configured scene capabilities. */
  controls(sceneId) {
    const scene = this.d.pages[sceneId],
      dashboard = this.d,
      ids = scene.composition?.lights || this.visibleLights(scene),
      lightsOn = ids.filter((entityId) => this.level(entityId)).length;
    const top = (icon, subtitle, title, active) =>
      disc(localIcon(icon), active ? "gold" : "", 24) +
      '<span class="quick-text"><strong>' +
      escapeHtml(title) +
      "</strong><small>" +
      escapeHtml(subtitle) +
      "</small></span>";
    let lights = this.sceneLightTile(sceneId, scene, ids, lightsOn, top);
    // Build each tile once and remember it by its control name. The profile determines the
    // order in which these tiles appear.
    const tiles = { lights };
    for (const control of scene.controls.filter((t) => t !== "lights")) {
      if (scene.composition && (control==="fan" || control==="switch")) {
        const members=scene.composition[control+"_button"];
        const count=members.filter(id=>this.level(id)).length;
        const ready=members.length && members.every(id=>dashboard.devices[id]?.control && !offline(this.state(id)));
        const fan=control==="fan";
        tiles[control]='<div class="quick glass fan'+(count?' lit':'')+'">'+
          renderButton("light:"+sceneId+":"+(fan?"fans":"switches"),
            top(this.summaryIcon(members,control), !ready?"Unavailable":count?count+" on":"Off",
                fan?"Fans":"Switches & Outlets", !!count),"big","",!ready)+"</div>";
        continue;
      }
      const tools = control === "equipment";
      const fan = scene.fan,
        active = tools
          ? this.visibleDevices(scene.area).filter(
              (entityId) => dashboard.devices[entityId].kind !== "light" && this.level(entityId),
            ).length
          : this.level(fan);
      const second =
        '<div class="quick glass ' +
        (tools ? "tools" : "fan") +
        (active ? " lit" : "") +
        '">' +
        renderButton(
          tools || !fan ? "room:" + scene.area : "dev:" + fan,
          top(
            tools
              ? this.summaryIcon(this.visibleDevices(scene.area).filter(
                  (id) => dashboard.devices[id].kind !== "light" && this.level(id)), "switch")
              : this.summaryIcon(fan ? [fan] : [], "fan"),
            active
              ? tools
                ? active + " on"
                : "On"
              : tools
                ? "Devices"
                : !fan
                  ? "Set up"
                  : offline(this.state(fan))
                    ? "Unavailable"
                    : "Off",
            tools ? "Equipment" : "Ceiling Fan",
            !!active,
          ),
          "big",
          "",
          !!fan && (!dashboard.devices[fan]?.control || offline(this.state(fan))),
        ) +
        "</div>";
      tiles[control] = second;
    }
    // A pair shares a row. A single control needs no extra container.
    lights = joinMarkup(scene.controls, (id) => tiles[id]);
    if (scene.controls.length > 2 && scene.composition)
      lights = '<div class="pair">'+tiles.lights+tiles.fan+'</div>'+tiles.switch;
    else if (scene.controls.length > 1) lights = '<div class="pair">' + lights + "</div>";
    if (scene.composition && !lights && (this.visibleLights(scene).length || scene.composition.fans.length || scene.composition.switches.length))
      lights = renderButton("destination:"+sceneId, "Scene controls "+renderIcon("next",18),"wide glass");
    const ent = this.entertainment(sceneId);
    const nearby = joinMarkup(scene.nearby, (areaId) =>
      renderButton(
        "room:" + areaId,
        '<span class="near-icon">' +
          renderIcon(localIcon(this.areaIcon(areaId)), 24) +
          "</span><span>" +
          escapeHtml(this.label(areaId)) +
          "</span>",
        "near",
      ),
    );
    return (
      '<div class="locals"><div class="group">' +
      lights +
      ent +
      "</div>" +
      (nearby
        ? '<section class="nearby">' +
          section("Nearby") +
          '<div class="neighbors">' +
          nearby +
          "</div></section>"
        : "") +
      "</div>"
    );
  }

  /** Restrict the directory to visible areas. */
  areas() {
    if (this.d.directory)
      return Object.keys(this.d.directory).filter((a) => !this.d.directory[a]?.hidden);
    return [
      ...new Set(
        Object.values(this.d.devices)
          .filter((x) => !x.hidden)
          .map((x) => x.area),
      ),
    ].sort((a, b) => this.label(a).localeCompare(this.label(b)));
  }

  /** Preserve the configured floor order when filtering. */
  physicalFloors() {
    return this.floors().filter((floorName) => !["Other", "Other areas"].includes(floorName))
      .length;
  }

  // Keep the configured order. Older profiles may also have devices on floors absent from that
  // list.
  floors() {
    if (this.d.directory) return this.d.floor_order;
    const present = [...new Set(Object.values(this.d.devices).map((x) => x.floor))];
    return [...new Set([...this.d.floor_order.filter((f) => present.includes(f)), ...present])];
  }

  /** Group visible controls by room for the directory. */
  roomList() {
    const query = this.query.toLowerCase(),
      inventory = this.inventory(),
      gaps = this.activityReadings().missing,
      areas = this.areas().sort((a,b) => activityCompare(this.label(a), this.label(b)));
    return (
      joinMarkup(
        this.floors().filter((floorName) => !this.floor || this.floor === floorName),
        (floorName) => {
          const items = areas.filter(
            (areaId) =>
              (this.d.directory?.[areaId]?.floor === floorName &&
                (this.label(areaId) + " " + floorName).toLowerCase().includes(query)) ||
              this.visibleDevices(areaId).some((entityId) => {
                const device = this.d.devices[entityId];
                return (
                  device.floor === floorName &&
                  [device.room, device.name, entityId, device.kind, floorName]
                    .join(" ")
                    .toLowerCase()
                    .includes(query)
                );
              }),
          );
          return items.length
            ? section(floorName, "<span>" + items.length + "</span>") +
                '<div class="room-grid">' +
                joinMarkup(items, (areaId) => {
                  return this.roomCard(areaId, inventory, gaps.get(areaId)?.length || 0);
                }) +
                "</div>"
            : "";
        },
      ) ||
      helpText(
        query
          ? "No matches."
          : "Add the " +
              this.d.label +
              " label to individual controls and assign their areas in Home Assistant.",
      )
    );
  }

  /** Render filters and the resulting rooms without changing the active scene. */
  directory() {
    const floors = ["", ...this.floors()];
    return (
      '<div class="directory"><div class="finder"><label>' +
      renderIcon("search", 18) +
      '<input id="q" placeholder="Find a room or device" aria-label="Find a room or device" autocomplete="off" value="' +
      escapeHtml(this.query) +
      '"></label>' +
      renderButton("clear", renderIcon("close", 16), "clear", "Clear search").replace(
        "<button",
        this.query ? "<button" : "<button hidden",
      ) +
      '</div><div class="chips"' +
      (this.physicalFloors() ? "" : " hidden") +
      ">" +
      joinMarkup(floors, (floorName, i) =>
        renderButton(
          "zone:" + i,
          escapeHtml(floorName === "Other areas" ? "Other" : floorName || "All"),
          floorName === this.floor ? "selected" : "",
        ),
      ) +
      '</div><div class="results">' +
      this.roomList() +
      "</div></div>"
    );
  }

  /** Summarize monitored groups without treating unavailable as clear. */
  status(ids, groupKey) {
    let activeCount = ids.filter((entityId) => this.state(entityId) === "on").length,
      unknownCount = ids.filter((entityId) => !["on", "off"].includes(this.state(entityId))).length;
    groupKey = this.d.pages.security.types[groupKey] || "activity";
    const label =
      groupKey === "activity"
        ? "active"
        : groupKey === "occupancy"
          ? "occupied"
          : ["water", "smoke"].includes(groupKey)
            ? "alerts"
            : "open";
    return [
      activeCount
        ? activeCount + " " + label
        : unknownCount
          ? ""
          : !ids.length
            ? "Unconfigured"
            : label === "open"
              ? "All closed"
              : label === "occupied"
                ? "No occupancy"
                : "Clear",
      unknownCount ? unknownCount + " unknown" : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  /** Escape display text before combining it with an internal action. */
  tile(action, title, iconName, sub = "", tone = "") {
    return renderButton(
      action,
      disc(iconName, tone, 24) + renderLabel(title, sub) + renderIcon("next", 17),
      "entry glass " + (!sub ? "app-entry" : ""),
    );
  }
}
