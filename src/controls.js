/** Scene controls and setup approval summaries. */
class Controls {
  /** Render only eligible light groups and approved presets. */
  lightingGroups(k, rooms = null, hasOthers = false) {
    if (
      !this.d.pages[k].controls.includes("lights") &&
      !Object.keys(this.d.pages[k].lighting).length
    )
      return rooms ? this.sceneRooms(k, rooms) : "";
    const p = this.d.pages[k],
      d = this.d,
      ids = this.visibleLights(p);
    const zones = [...new Set(ids.map((id) => p.lighting[id].zone))];
    const names = d.discovery ? p.lighting : null;
    const { ready, reason } = this.groupFill(k);
    const moods =
      p.complete && p.presets?.length
        ? '<div class="moods">' +
          join(p.presets, (id) =>
            B(
              "light:" + k + ":" + id,
              I({ calm: "moon", movie: "clapper", focus: "focus", max: "sun" }[id], 19) + cap(id),
              d.moods[k] === id ? "selected" : "",
              ready ? "" : cap(id) + " · " + reason,
              !ready,
            ),
          ) +
          "</div>"
        : p.complete
          ? ""
          : help(
              d.controls
                ? d.discovery
                  ? "Check group membership, area assignments and visibility in Home Assistant."
                  : "Group controls need every listed light labeled and assigned to the correct area."
                : "View only",
            );
    if (!ids.length && rooms) return this.sceneRooms(k, rooms);
    let h = moods + (ids.length > 1 ? this.lightingToggle(k, hasOthers ? "All scene lights" : "All lights") : "");
    if (rooms) return h + this.sceneRooms(k, rooms);
    if (zones.length <= 1 && !p.custom_zones) return h + this.devices(ids, names);
    for (const z of zones) {
      const items = ids.filter((id) => p.lighting[id].zone === z);
      if (items.length === 1) {
        h += this.device(
          items[0],
          "",
          [z, names?.[items[0]]?.name || d.devices[items[0]].name]
            .filter((name, i) => name && (!i || (name !== z && !/^lights?$/i.test(name))))
            .join(" · "),
        );
        continue;
      }
      const key = "zone-" + k + "-" + encodeURIComponent(z);
      const expanded = this.expanded?.has(key);
      h +=
        '<div class="zone-row">' +
        this.lightingToggle(k, z, z) +
        this.disclose(key, z, expanded) +
        "</div>" +
        (expanded ? this.devices(items, names) : "");
    }
    return h;
  }

  lightingToggle(k, title, z, inRoom = false) {
    const group = this.groupFill(k, z);
    const act =
      (z ? "zlight:" : "light:") +
      k +
      ":" +
      (group.on ? "off" : "default") +
      (z ? ":" + encodeURIComponent(z) : "");
    const label = group.reason || (group.on ? "Turn off" : "Turn on");
    const lit = group.ready && group.on;
    // A room and the full scene can expose the same set of lights in one sheet.
    const focusKey = (inRoom ? "room:" : "scene:") + group.key;
    return (
      this.fillFace("section" + (lit ? " group-on" : ""), "ribbon", group.ready ? group.level : 0) +
      B(
        act,
        disc(localIcon("bulb"), lit ? "gold" : "", 24) +
          '<span class="group-label">' +
          esc(title) +
          '</span><span class="text-action">' +
          label +
          "</span>",
        "group-toggle",
        (z && title !== z ? z + " · " : "") + title + " " + label,
        !group.ready,
      ).replace("<button", this.lightButton(group.slider) + ' data-group="' + esc(focusKey) + '"') +
      (group.slider ? this.dimScale(group.level) + group.slider : "") +
      "</div>"
    );
  }

  /** Present the readings available for the selected scene. */
  sceneInfo(k, lights) {
    const p = this.d.pages[k],
      facts = this.facts(p),
      label = lights ? p.title : p.floor;
    return B(
      "readings:" + k,
      facts + '<span class="floor-name">' + esc(label) + "</span>",
      "mini",
      "Room details",
    );
  }

  // Area discovery is a directory, not an instruction to expand a scene.
  // Only a configured scene or zone gets a group command.
  sceneLighting(k, areas, grouped = false) {
    const p = this.d.pages[k], configured = this.visibleLights(p);
    const other = areas.flatMap((a) => this.visibleDevices(a)).filter(
      (id) => this.d.devices[id].kind === "light" && !Object.hasOwn(p.lighting, id),
    );
    const heading = (name, ids) => section(name + " · " + ids.filter((id) => this.level(id)).length + " on");
    return (configured.length ? heading("Scene Lights", configured) : "") +
      this.lightingGroups(k, grouped ? areas : null, other.length > 0) +
      (other.length ? '<div class="other-lights">' + heading("Other Lights", other) +
        this.devices(other) + "</div>" : "");
  }

  sceneAreas(p) {
    return [...new Set(p.areas || [p.area, ...Object.values(p.lighting).map((l) => l.area)])].filter(Boolean);
  }

  lights(k) {
    return this.sceneInfo(k, true) + this.sceneLighting(k, this.sceneAreas(this.d.pages[k]));
  }

  lightDetails(id) {
    const device = this.d.devices[id], level = this.requestedLevel("device:" + id, this.level(id));
    const disabled = !this.d.controls || !device.control || offline(this.state(id));
    const steps = this.dimmerDevice(id);
    return [this.displayName(device.name, "Light"),
      section(this.label(device.area)) + this.device(id) + '<div class="moods lamp-adjust">' +
      (steps ? B("level:" + id + ":-5", "−5%", "", "Decrease by 5 percent", disabled || !level) : "") +
      B("dev:" + id, level ? "Turn off" : "Turn on", "", "", disabled) +
      (steps ? B("level:" + id + ":5", "+5%", "", "Increase by 5 percent", disabled || level >= (device.max ?? 100)) : "") +
      "</div>"];
  }

  /** A scene-room header only reveals controls. Commands stay on the
   * individual devices or an explicitly authorized, exact light group. */
  sceneRooms(k, areas) {
    const activity = this.inventory();
    return join(areas, (area) => {
      const ids = this.visibleDevices(area).filter(
        (id) => this.d.devices[id].kind !== "light" || Object.hasOwn(this.d.pages[k].lighting, id),
      );
      const counts = new Map(activity.get(area));
      counts.set("light", new Set(ids.filter((id) => this.d.devices[id].kind === "light" && this.level(id))));
      if (!ids.length) return "";
      const key = "scene-" + k + "-" + area;
      const expanded = !!this.expanded?.has(key);
      const title = this.label(area);
      const trigger = B(
        "fold:" + encodeURIComponent(key),
        disc(localIcon(this.areaIcon(area)), "", 24) +
          "<strong>" +
          esc(title) +
          "</strong>" +
          this.badges(counts, true) +
          I(expanded ? "down" : "next", 18),
        "area-lighting disclose room-trigger",
      ).replace("<button", '<button aria-expanded="' + expanded + '"');
      const header = '<div class="zone-row scene-room">' + trigger + "</div>";
      if (!expanded) return header;
      const byKind = (kind) => ids.filter((id) => this.d.devices[id].kind === kind);
      const lights = byKind("light");
      const group = lights.length > 1 ? this.physicalLighting(lights, "All lights", k) : "";
      return (
        header +
        '<div class="list room-children">' +
        group +
        this.deviceRows(lights, this.d.discovery ? this.d.pages[k].lighting : null, true) +
        this.deviceRows(byKind("fan")) +
        this.deviceRows(byKind("switch"), null, true) +
        "</div>"
      );
    });
  }

  /** Collect controls for the active scene without changing its page. */
  destination(k) {
    const p = this.d.pages[k],
      devices = this.d.devices;
    const areas = this.sceneAreas(p);
    const grouped = areas.length > 1 && !p.custom_zones;
    let html = this.sceneInfo(k, false) + this.sceneLighting(k, areas, grouped);
    if (p.av) {
      const m = this.media(k);
      html += list(
        line(
          "tv",
          "Entertainment",
          m.status,
          (m.pending ? "sources:" : m.dest ? "remote:" : "pick:") + k,
        ),
      );
    }
    if (grouped) return html;
    const other = areas
      .flatMap((a) => this.visibleDevices(a))
      .filter((id) => !Object.hasOwn(p.lighting, id) && (!p.custom_zones || id === p.fan));
    for (const kind of ["fan", "switch"]) {
      const ids = other.filter((id) => devices[id].kind === kind);
      if (ids.length)
        html +=
          section({ fan: "Fans", switch: "Equipment" }[kind]) +
          this.devices(ids);
    }
    return html;
  }

  /** Summarize server-approved label choices before any changes. */
  assignments(k) {
    const rows = this.d.review[k];
    const eligible = rows.filter((x) => x.status === "Add label");
    const av = this.d.pages[k].av;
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
      help(
        this.d.discovery
          ? "Controls use Home Assistant areas. Hide an entity or add Ensemble Exclude to omit it."
          : "Review individual lights and fan motors. Existing labels and areas stay in place.",
      ) +
      '<div class="assignments">' +
      list(join(rows, detail)) +
      "</div>" +
      (eligible.length
        ? B(
            "approve:" + k,
            "Review " +
              eligible.length +
              " label " +
              (eligible.length === 1 ? "change" : "changes"),
            "wide",
          )
        : "");
    if (av) {
      const ids = ["tv", "apple", "google", "cast", "appleRemote", "googleRemote"].filter(
        (id) => av[id],
      );
      const input =
        av.adapter === "lg" ? "LG · confirm HDMI switching on the TV" : "TV input is manual";
      const apps = this.attr(av.apple).source_list || [];
      const apple = Object.values(this.d.catalog).filter((x) => x[1] && apps.includes(x[1])).length;
      body +=
        section("Entertainment") +
        help(input) +
        list(
          (av.apple ? line("tv", "Apple TV", apple + " matching apps") : "") +
            line(
              "volume",
              "Soundbar",
              av.audio
                ? (av.audio.ir ? "Relative IR" : "Media player") +
                    " · " +
                    (this.state(av.audio.entity) || "Unavailable")
                : "No endpoint assigned",
            ) +
            line(
              "wave",
              "Automatic input",
              av.incoming?.length
                ? av.incoming.map((x) => sources[x]).join(" · ")
                : "No receiver signal assigned",
            ),
        ) +
        '<div class="assignments">' +
        list(join(ids, (x) => line("tv", av[x], this.state(av[x]) || "Unavailable"))) +
        "</div>";
      if (av.ports?.live) body += B("stations:" + k, "Manage Live TV favorites", "wide");
    }
    return body;
  }
}
