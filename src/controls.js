/*
 * These helpers build lighting menus. The rows under a scene and the rows in All Rooms may look
 * alike. Only a configured scene or zone can issue a group command. The menu returns markup.
 * actions.js decides what a button does.
 */
/** Scene controls and setup approval summaries. */
class Controls {
  /** Render only eligible light groups and approved presets. */
  lightingGroups(sceneId, rooms = null, hasOthers = false) {
    if (
      !this.d.pages[sceneId].controls.includes("lights") &&
      !Object.keys(this.d.pages[sceneId].lighting).length
    )
      return rooms ? this.sceneRooms(sceneId, rooms) : "";
    const scene = this.d.pages[sceneId],
      dashboard = this.d,
      ids = this.visibleLights(scene);
    const zones = [...new Set(ids.map((id) => scene.lighting[id].zone))];
    const names = dashboard.discovery ? scene.lighting : null;
    const { ready, reason } = this.groupFill(sceneId);
    const moods =
      scene.complete && scene.presets?.length
        ? '<div class="moods">' +
          joinMarkup(scene.presets, (id) =>
            renderButton(
              "light:" + sceneId + ":" + id,
              renderIcon(id === "max" ? "sun" : sceneLights.glyph({
                name: scene.moodNames?.[id] || displayTitle(id),
                icon: scene.moodIcons?.[id],
              }), 19) +
                escapeHtml(scene.moodNames?.[id] || displayTitle(id)),
              dashboard.moods[sceneId] === id ? "selected" : "",
              ready ? "" : displayTitle(id) + " · " + reason,
              !ready,
            ),
          ) +
          "</div>"
        : scene.complete
          ? ""
          : helpText(
              dashboard.controls
                ? dashboard.discovery
                  ? "Check group membership, area assignments and visibility in Home Assistant."
                  : "Group controls need every listed light labeled and assigned to the correct area."
                : "View only",
            );
    if (scene.composition) {
      const labels = sceneLights.names(scene);
      return moods + (ids.length ? renderButton("light:"+sceneId+":off",
        "All Off · "+ids.length+(ids.length===1?" light":" lights"),"wide","",!ready) : "") +
        joinMarkup(this.sceneAreas(scene), area => {
          const selected=ids.filter(id=>dashboard.devices[id].area===area);
          return sceneLights.roomLights(this, sceneId, area, selected, labels);
        });
    }
    if (!ids.length && rooms) return this.sceneRooms(sceneId, rooms);
    let markup =
      moods +
      (ids.length > 1
        ? this.lightingToggle(sceneId, hasOthers ? "All scene lights" : "All lights")
        : "");
    if (rooms) return markup + this.sceneRooms(sceneId, rooms);
    if (zones.length <= 1 && !scene.custom_zones) return markup + this.devices(ids, names);
    for (const zoneName of zones) {
      const items = ids.filter((id) => scene.lighting[id].zone === zoneName);
      if (items.length === 1) {
        markup += this.device(
          items[0],
          "",
          [zoneName, names?.[items[0]]?.name || dashboard.devices[items[0]].name]
            .filter((name, i) => name && (!i || (name !== zoneName && !/^lights?$/i.test(name))))
            .join(" · "),
        );
        continue;
      }
      const key = "zone-" + sceneId + "-" + encodeURIComponent(zoneName);
      const expanded = this.expanded?.has(key);
      markup +=
        '<div class="zone-row">' +
        this.lightingToggle(sceneId, zoneName, zoneName) +
        this.disclose(key, zoneName, expanded) +
        "</div>" +
        (expanded ? this.devices(items, names) : "");
    }
    return markup;
  }

  // Put the next action and the current level on the same group row. Use a separate focus key
  // for each copy of that row.
  lightingToggle(sceneId, title, zoneName, inRoom = false) {
    const group = this.groupFill(sceneId, zoneName);
    const act =
      (zoneName ? "zlight:" : "light:") +
      sceneId +
      ":" +
      (group.on ? "off" : "default") +
      (zoneName ? ":" + encodeURIComponent(zoneName) : "");
    const label = group.reason || (group.on ? "Turn off" : "Turn on");
    const lit = group.ready && group.on;
    const zone = sceneLights.zone(this.d.pages[sceneId], zoneName);
    const count = zone && group.ready
      ? zone.ids.filter(id => this.level(id)).length + " of " + zone.ids.length + " on"
      : "";
    const symbol = zone ? this.summaryIcon(zone.ids, "light") : localIcon("bulb");
    // A room and the full scene can expose the same set of lights in one sheet.
    const focusKey = (inRoom ? "room:" : "scene:") + group.key;
    return (
      this.fillFace("section" + (lit ? " group-on" : ""), "ribbon", group.ready ? group.level : 0) +
      renderButton(
        act,
        disc(symbol, lit ? "gold" : "", 24) +
          '<span class="group-label">' +
          escapeHtml(title) +
          '</span><span class="text-action">' +
          (count || label) +
          "</span>",
        "group-toggle",
        (zoneName && !zone && title !== zoneName ? zoneName + " · " : "") +
          title + " " + label + (count ? " · " + count : ""),
        !group.ready,
      ).replace(
        "<button",
        this.lightButton(group.slider) + ' data-group="' + escapeHtml(focusKey) + '"',
      ) +
      (group.slider ? this.dimScale(group.level) + group.slider : "") +
      "</div>"
    );
  }

  /** Present the readings available for the selected scene. */
  sceneInfo(sceneId, lights) {
    const scene = this.d.pages[sceneId],
      facts = this.facts(scene),
      label = lights ? scene.title : scene.floor;
    return renderButton(
      "readings:" + sceneId,
      facts + '<span class="floor-name">' + escapeHtml(label) + "</span>",
      "mini",
      "Room details",
    );
  }

  // Area discovery is a directory, not an instruction to expand a scene.
  // Only a configured scene or zone gets a group command.
  sceneLighting(sceneId, areas, grouped = false) {
    const scene = this.d.pages[sceneId],
      configured = this.visibleLights(scene);
    // These extra lamps are useful for individual control. They must stay outside every command
    // addressed to the scene.
    if(scene.composition) return this.lightingGroups(sceneId);
    const other = areas
      .flatMap((areaId) => this.visibleDevices(areaId))
      .filter((id) => this.d.devices[id].kind === "light" && !Object.hasOwn(scene.lighting, id));
    const heading = (name, ids) =>
      section(name + " · " + ids.filter((id) => this.level(id)).length + " on");
    return (
      (configured.length ? heading("Scene Lights", configured) : "") +
      this.lightingGroups(sceneId, grouped ? areas : null, other.length > 0) +
      (other.length
        ? '<div class="other-lights">' +
          heading("Other Lights", other) +
          this.devices(other) +
          "</div>"
        : "")
    );
  }

  // Collect each area once, preserving the first appearance in the profile.
  sceneAreas(scene) {
    return [
      ...new Set(
        scene.areas || [scene.area, ...Object.values(scene.lighting).map((light) => light.area)],
      ),
    ].filter(Boolean);
  }

  // Build the whole Lights sheet from the scene header and the lights in its areas.
  lights(sceneId) {
    return (
      this.sceneInfo(sceneId, true) +
      this.sceneLighting(sceneId, this.sceneAreas(this.d.pages[sceneId]))
    );
  }

  // Combine one lamp's power button with five-point steps when brightness control is available.
  lightDetails(deviceId) {
    const device = this.d.devices[deviceId],
      level = this.requestedLevel("device:" + deviceId, this.level(deviceId));
    const disabled = !this.d.controls || !device.control || offline(this.state(deviceId));
    const steps = this.dimmerDevice(deviceId);
    return [
      this.displayName(device.name, "Light"),
      section(this.label(device.area)) +
        this.device(deviceId) +
        '<div class="moods lamp-adjust">' +
        (steps
          ? renderButton(
              "level:" + deviceId + ":-5",
              "−5%",
              "",
              "Decrease by 5 percent",
              disabled || !level,
            )
          : "") +
        renderButton("dev:" + deviceId, level ? "Turn off" : "Turn on", "", "", disabled) +
        (steps
          ? renderButton(
              "level:" + deviceId + ":5",
              "+5%",
              "",
              "Increase by 5 percent",
              disabled || level >= (device.max ?? 100),
            )
          : "") +
        "</div>",
    ];
  }

  /** A scene-room header only reveals controls. Commands stay on the
   * individual devices or an explicitly authorized, exact light group. */
  sceneRooms(sceneId, areas) {
    const activity = this.inventory();
    return joinMarkup(areas, (area) => {
      const ids = this.visibleDevices(area).filter(
        (id) =>
          this.d.devices[id].kind !== "light" || Object.hasOwn(this.d.pages[sceneId].lighting, id),
      );
      // Copy the room counts before narrowing them. Other parts of the dashboard still need the
      // complete inventory.
      const counts = new Map(activity.get(area));
      counts.set(
        "light",
        new Set(ids.filter((id) => this.d.devices[id].kind === "light" && this.level(id))),
      );
      if (!ids.length) return "";
      const key = "scene-" + sceneId + "-" + area;
      const expanded = !!this.expanded?.has(key);
      const title = this.label(area);
      const trigger = renderButton(
        "fold:" + encodeURIComponent(key),
        disc(localIcon(this.areaIcon(area)), "", 24) +
          "<strong>" +
          escapeHtml(title) +
          "</strong>" +
          this.badges(counts, true) +
          renderIcon(expanded ? "down" : "next", 18),
        "area-lighting disclose room-trigger",
      ).replace("<button", '<button aria-expanded="' + expanded + '"');
      const header = '<div class="zone-row scene-room">' + trigger + "</div>";
      if (!expanded) return header;
      const byKind = (kind) => ids.filter((id) => this.d.devices[id].kind === kind);
      const lights = byKind("light");
      const group = lights.length > 1 ? this.physicalLighting(lights, "All lights", sceneId) : "";
      return (
        header +
        '<div class="list room-children">' +
        group +
        this.deviceRows(lights, this.d.discovery ? this.d.pages[sceneId].lighting : null, true) +
        this.deviceRows(byKind("fan")) +
        this.deviceRows(byKind("switch"), null, true) +
        "</div>"
      );
    });
  }

  /** Collect controls for the active scene without changing its page. */
  destination(sceneId) {
    const scene = this.d.pages[sceneId],
      devices = this.d.devices;
    const areas = this.sceneAreas(scene);
    const grouped = areas.length > 1 && !scene.custom_zones;
    let html = this.sceneInfo(sceneId, false) + this.sceneLighting(sceneId, areas, grouped);
    if (scene.entertainment?.systems?.length) {
      html += list(line("tv", "Entertainment", this.sceneSystem(sceneId).name, "system:" + sceneId + ":open"));
    } else if (scene.av) {
      const playback = this.media(sceneId);
      html += list(
        line(
          "tv",
          "Entertainment",
          playback.status,
          (playback.pending ? "sources:" : playback.dest ? "remote:" : "pick:") + sceneId,
        ),
      );
    }
    if(scene.composition) {
      const labels = sceneLights.names(scene);
      return html + joinMarkup(areas,area=>{
        const ids=[...scene.composition.fans,...scene.composition.switches].filter(id=>devices[id]?.area===area);
        return ids.length ? sceneLights.sectionTitle(this.label(area)) + this.devices(ids,labels) : "";
      });
    }
    if (grouped) return html;
    const other = areas
      .flatMap((areaId) => this.visibleDevices(areaId))
      .filter(
        (id) => !Object.hasOwn(scene.lighting, id) && (!scene.custom_zones || id === scene.fan),
      );
    for (const kind of ["fan", "switch"]) {
      const ids = other.filter((id) => devices[id].kind === kind);
      if (ids.length)
        html += section({ fan: "Fans", switch: "Equipment" }[kind]) + this.devices(ids);
    }
    return html;
  }

  /** Summarize server-approved label choices before any changes. */
  assignments(sceneId) {
    const rows = this.d.review[sceneId];
    const eligible = rows.filter((x) => x.status === "Add label");
    const equipment = this.d.pages[sceneId].av;
    const detail = (row) => {
      let status = row.status;
      if (status === "Assigned")
        status = offline(this.state(row.id)) ? "Check connection" : "Ready";
      const device = this.d.devices[row.id];
      const original = device?.original_name;
      const detail =
        original && original !== device.name
          ? status + " · " + row.area + " · " + original
          : status + " · " + row.area;
      return line(row.id.startsWith("fan.") ? "fan" : "bulb", row.id, detail);
    };
    let body =
      helpText(
        this.d.discovery
          ? "Controls use Home Assistant areas. Hide an entity or add Ensemble Exclude to omit it."
          : "Review individual lights and fan motors. Existing labels and areas stay in place.",
      ) +
      '<div class="assignments">' +
      list(joinMarkup(rows, detail)) +
      "</div>" +
      (eligible.length
        ? renderButton(
            "approve:" + sceneId,
            "Review " +
              eligible.length +
              " label " +
              (eligible.length === 1 ? "change" : "changes"),
            "wide",
          )
        : "");
    if (equipment) {
      const ids = ["tv", "apple", "google", "cast", "appleRemote", "googleRemote"].filter(
        (id) => equipment[id],
      );
      const input =
        equipment.adapter === "lg" ? "LG · confirm HDMI switching on the TV" : "TV input is manual";
      const apps = this.attr(equipment.apple).source_list || [];
      const apple = Object.values(this.d.catalog).filter((x) => x[1] && apps.includes(x[1])).length;
      body +=
        section("Entertainment") +
        helpText(input) +
        list(
          (equipment.apple ? line("tv", "Apple TV", apple + " matching apps") : "") +
            line(
              "volume",
              "Soundbar",
              equipment.audio
                ? (equipment.audio.ir ? "Relative IR" : "Media player") +
                    " · " +
                    (this.state(equipment.audio.entity) || "Unavailable")
                : "No endpoint assigned",
            ) +
            line(
              "wave",
              "Automatic input",
              equipment.incoming?.length
                ? equipment.incoming.map((x) => sources[x]).join(" · ")
                : "No receiver signal assigned",
            ),
        ) +
        '<div class="assignments">' +
        list(
          joinMarkup(ids, (x) =>
            line("tv", equipment[x], this.state(equipment[x]) || "Unavailable"),
          ),
        ) +
        "</div>";
      if (equipment.ports?.live)
        body += renderButton("stations:" + sceneId, "Manage Live TV favorites", "wide");
    }
    return body;
  }
}
