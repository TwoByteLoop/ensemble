/*
 * Home Studio is a multi-step editor. The session holds the household being edited. Its
 * draft describes one unfinished scene. Review prepares the proposed changes in memory.
 * Save asks the server to apply that reviewed copy. The public practice preview never writes a
 * household profile.
 */
/** Home Studio uses a private working copy. Only the reviewed profile
 * transaction can write. All tests and previews in this sheet are inert. */
class Studio {
  // Send a signed-in request to load, review or apply a profile. Report the explanation from the
  // server if it rejects the request.
  async studioRequest(action, payload, token) {
    const response = await this.h.fetchWithAuth(
      "/api/ensemble/profile/studio" + action,
      payload
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Ensemble-Review": token || "" },
            body: JSON.stringify(payload),
          }
        : {},
    );
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Check your access and try again.");
    return result;
  }

  /**
   * Turn a dashboard scene into an editable rehearsal. Return its settings and register each
   * permitted sensor or player through add. The original dashboard stays intact.
   */
  practiceScene(scene, add) {
    const zones = Object.create(null);
    for (const [entity, record] of Object.entries(scene.lighting)) {
      (zones[record.zone || "Lighting"] ??= []).push({
        entity,
        name: record.name,
        min: record.min,
        max: record.max,
        default: record.starter ?? undefined,
        calm: record.calm ?? undefined,
        movie: record.movie ?? undefined,
        focus: record.focus ?? undefined,
      });
    }
    const sensors = {};
    for (const [k, metric] of [
      ["temperature", "temperature"],
      ["humidity", "humidity"],
      ["lux", "illuminance"],
    ]) {
      const sensor = scene.readings?.[k];
      if (!sensor?.startsWith("sensor.")) continue;
      sensors[metric] = sensor;
      add(sensor, scene.area, metric, this.label(scene.area) + " " + metric);
    }
    for (const [key, name] of Object.entries({
      tv: "TV",
      apple: "Apple TV",
      google: "Google TV",
      cast: "Cast",
      googleRemote: "Google TV Remote",
      appleRemote: "Apple TV Remote",
    }))
      add(scene.av?.[key], scene.area, key.endsWith("Remote") ? "remote" : "media_player", name);
    // The authorized card snapshot describes audio as an endpoint, not
    // a writable hardware command. Mirror it only in the practice draft.
    const equipment = scene.av ? structuredClone(scene.av) : undefined;
    if (equipment?.audio?.entity && !equipment.audio.routes && !equipment.audio.fallback && !equipment.soundbar)
      equipment.soundbar = equipment.audio.ir
        ? { remote: equipment.audio.entity }
        : { player: equipment.audio.entity };
    if (equipment) delete equipment.audio;
    add(equipment?.soundbar?.player, scene.area, "media_player", "Audio");
    return {
      title: scene.title,
      areas: scene.areas || [scene.area],
      icon: scene.icon,
      controls: scene.controls,
      background: scene.background,
      nearby: scene.nearby,
      fan: scene.fan,
      sensors,
      zones,
      av: equipment,
    };
  }
  // Create a practice inventory from the offline example so the same forms can run without an HA
  // server.
  practiceHome() {
    const dashboard = this.d,
      scenes = {},
      entities = {},
      groups = Object.create(null),
      areas = Object.fromEntries(this.areas().map((id) => [id, this.label(id)]));
    // Use only the authorized profile snapshot. A rehearsal never enumerates
    // the whole state registry, guesses missing labels or writes to the card.
    const add = (id, area, kind, name, reason = "") => {
      if (!id || entities[id]) return;
      const attributes = this.attr(id);
      entities[id] = {
        area,
        kind,
        name: name || attributes.friendly_name || displayTitle(kind),
        reason: reason || (offline(this.state(id)) || attributes.restored ? "Offline" : ""),
      };
    };
    for (const [id, record] of Object.entries(dashboard.devices))
      add(
        id,
        record.area,
        record.kind,
        record.name,
        record.hidden
          ? "Hidden, disabled or excluded"
          : !record.area
            ? "Assign an area"
            : record.control === false
              ? "No control permission"
              : "",
      );
    for (const [id, name] of Object.entries(dashboard.running || {}))
      add(id, dashboard.runningAreas?.[id], "running", name);
    add(dashboard.weather, "", "weather");
    // Alternatives in the offline preview come from its simulated inventory.
    for (const [id, area] of Object.entries(dashboard.weatherChoices || {})) {
      add(id, "", "weather");
      entities[id].weatherArea = area;
    }
    for (const app of dashboard.pages.apps?.items || [])
      (groups[app.group || "Residence"] ??= []).push(structuredClone(app));
    for (const floor of dashboard.pages.apps?.climate || [])
      for (const row of floor.rows) {
        if (row.temp?.startsWith("sensor.")) add(row.temp, row.area, "temperature");
        if (row.humidity?.startsWith("sensor.")) add(row.humidity, row.area, "humidity");
      }
    for (const id of dashboard.order) {
      const scene = dashboard.pages[id];
      if (!scene.area) continue;
      scenes[id] = this.practiceScene(scene, add);
    }
    return {
      common: {
        catalog: structuredClone(dashboard.catalog),
        weather: dashboard.weather,
        weather_location: dashboard.weatherLocation || "",
        navigation: {
          home: dashboard.home,
          swipe_order: dashboard.order,
          resume_minutes: dashboard.resumeMinutes,
        },
      },
      scenes,
      apps: { groups },
      entities,
      areas,
      photos: [
        ...new Set(dashboard.order.map((k) => dashboard.pages[k].background).filter(Boolean)),
      ],
    };
  }
  // Start an editing session and keep an independent copy of the original scenes for comparison.
  studioDraft(raw) {
    const nav = raw.common.navigation;
    return {
      ...raw,
      // Copy nested arrays and objects too. Sharing a light list here would make an edit change
      // the “before” side of the comparison.
      original: structuredClone(raw.scenes),
      drafts: new Map(),
      previousCheck: null,
      step: 0,
      order: nav.swipe_order.filter((k) => Object.hasOwn(raw.scenes, k)),
      home: nav.home,
      weather: raw.common.weather || "",
      weatherLocation: raw.common.weather_location || "",
      resume: nav.resume_minutes ?? 30,
      catalog: raw.common.catalog || {},
      appAccess: {},
      pictures: {},
    };
  }
  // Resume an unfinished scene, copy a saved one into form fields or start a blank one.
  studioEdit(session, key) {
    if (key && !Object.hasOwn(session.scenes, key)) throw Error("Check the selected scene.");
    const saved = session.drafts.get(key);
    if (saved) {
      session.edit = saved.edit;
      session.step = saved.step;
      return;
    }
    const scene = key
      ? session.scenes[key]
      : { title: "", areas: [], nearby: [], icon: "house", background: session.photos[0] };
    const find = (area) =>
      Object.hasOwn(session.areas, area)
        ? area
        : Object.keys(session.areas).find((areaId) => session.areas[areaId] === area) || area;
    // Use the entity ID as the lookup key so a light can be edited the same way whether it came
    // from a zone or the plain list.
    const lights = Object.fromEntries([
      ...(scene.lights || []).map((light) => [light.entity, { ...light, zone: "" }]),
      ...Object.entries(scene.zones || {}).flatMap(([zone, items]) =>
        items.map((light) => [light.entity, { ...light, zone }]),
      ),
    ]);
    session.edit = {
      key,
      base: scene,
      title: scene.title,
      areas: scene.areas.map(find),
      primary: scene.areas.length ? find(scene.areas[0]) : "",
      nearby: (scene.nearby || []).map(find),
      icon: scene.icon || "house",
      background: scene.background,
      lights,
      fan: scene.fan || "",
      sensors: { ...scene.sensors },
      equipment: scene.controls?.includes("equipment"),
      preferred: scene.av?.preferred?.[0] || "apple",
      audio: scene.av?.soundbar?.player || "",
      av: scene.av
        ? { ports: {}, inputs: {}, channels: [], googleApps: [], ...structuredClone(scene.av) }
        : null,
    };
    session.step = 1;
  }

  // Remember the current scene and step so Back can leave the form without losing an unfinished
  // edit.
  rememberStudioEdit(session) {
    if (session?.edit && session.step >= 1 && session.step <= 5)
      session.drafts.set(session.edit.key, { edit: session.edit, step: session.step });
  }

  // Build form controls and a lookup table connecting each one to its draft value.
  studioFields(session) {
    session.bindings = [];
    // Store an index in the HTML. The matching array entry points back to the object and field
    // to update when the user types.
    function bind(obj, field, mode, fn) {
      return ' data-bind="' + (session.bindings.push({ obj, field, mode, fn }) - 1) + '"';
    }
    const input = (title, obj, key, type = "text", hint = "", maxLength = 0) =>
      "<label>" +
      escapeHtml(title) +
      '<input type="' +
      type +
      '" value="' +
      escapeHtml(obj[key] ?? "") +
      '" placeholder="' +
      escapeHtml(hint) +
      '"' +
      (maxLength ? ' maxlength="' + maxLength + '"' : "") +
      bind(obj, key, type) +
      "></label>";
    const pick = (title, obj, key, opts, empty = true) => {
      const values = Object.entries(opts);
      if (obj[key] && !Object.hasOwn(opts, obj[key]))
        values.push([obj[key], obj[key] + " · Check availability"]);
      return (
        "<label>" +
        escapeHtml(title) +
        "<select" +
        bind(obj, key, "select") +
        ">" +
        (empty ? '<option value="">None</option>' : "") +
        joinMarkup(
          values,
          ([optionId, optionLabel]) =>
            '<option value="' +
            escapeHtml(optionId) +
            '" ' +
            (obj[key] === optionId ? "selected" : "") +
            ">" +
            escapeHtml(optionLabel) +
            "</option>",
        ) +
        "</select></label>"
      );
    };
    const tick = (title, on, onChange) =>
      '<label class="studio-choice"><input type="checkbox" ' +
      (on ? "checked" : "") +
      bind(null, null, "check", onChange) +
      ">" +
      escapeHtml(title) +
      "</label>";
    const many = (label, items, opts) =>
      section(label) +
      joinMarkup(Object.entries(opts), ([id, name]) =>
        tick(name, items.includes(id), (on) => {
          if (on && !items.includes(id)) items.push(id);
          else if (!on) items.splice(items.indexOf(id), 1);
        }),
      );
    const choices = (domain, area, kind) =>
      Object.fromEntries(
        Object.entries(session.entities)
          .filter(
            ([id, entity]) =>
              id.startsWith(domain + ".") &&
              (!area || entity.area === area) &&
              (!kind || entity.kind === kind) &&
              !entity.reason,
          )
          .map(([id, entity]) => [
            id,
            entity.name + " · " + (session.areas[entity.area] || domain),
          ]),
      );
    return { input, pick, tick, many, choices };
  }
  // Use the field's binding to update the right draft property. Changing a field invalidates the
  // previous review.
  studioChange(input) {
    const session = this.studio,
      binding = session?.bindings?.[input.dataset.bind];
    if (!binding || !this.d?.admin || session.busy || this.stack.at(-1)?.[0] !== "studio") return;
    if (binding.obj === session && binding.field === "weather" && session.weather !== input.value) {
      // An override belongs to its source. Never silently move it to another.
      session.weather = input.value;
      session.weatherLocation = "";
      session.review = null;
      return this.draw(true);
    }
    // Some controls need a custom handler, such as a checkbox that changes a list. An empty
    // optional number means omit that setting.
    if (binding.fn) binding.fn(input.checked);
    else if (binding.mode === "number" && input.value === "") delete binding.obj[binding.field];
    else binding.obj[binding.field] = binding.mode === "number" ? Number(input.value) : input.value;
    session.review = null;
  }
  // Flatten plain and zoned lists into a single list of configured lights.
  studioLights(scene) {
    return [...(scene?.lights || []), ...Object.values(scene?.zones || {}).flat()];
  }
  // Collect the distinct lights, fan, readings and media endpoints referenced by this scene.
  studioMembers(scene) {
    const equipment = scene?.av;
    return new Set(
      [
        ...this.studioLights(scene).map((light) => light.entity),
        scene?.fan,
        ...Object.values(scene?.sensors || {}),
        ...["tv", "apple", "appleRemote", "google", "googleRemote", "cast"].map(
          (field) => equipment?.[field],
        ),
        equipment?.soundbar?.player,
        equipment?.soundbar?.remote,
      ].filter(Boolean),
    );
  }
  // Group the available and unavailable items by area so an administrator can review assignments
  // before editing.
  studioCheck(session) {
    const rooms = new Map(
      Object.entries(session.areas).map(([id, name]) => [id, { name, rows: [] }]),
    );
    rooms.set("", { name: "No assigned area", rows: [] });
    const membership = new Map(),
      labels = new Map();
    for (const scene of Object.values(session.scenes))
      for (const id of this.studioMembers(scene)) {
        if (!membership.has(id)) membership.set(id, []);
        membership.get(id).push(scene.title);
      }
    const entries = Object.entries(session.entities);
    let attention = 0,
      newCount = 0;
    for (const [id, entity] of entries) {
      const area = rooms.has(entity.area) ? entity.area : "";
      const duplicate = JSON.stringify([area, entity.name.trim().toLowerCase()]);
      labels.set(duplicate, (labels.get(duplicate) || 0) + 1);
      const gained = !entity.reason && session.previousCheck && !session.previousCheck.has(id);
      if (gained) newCount++;
      if (entity.reason) attention++;
      rooms.get(area).rows.push({ id, v: entity, gained, duplicate });
    }
    let html =
      helpText(
        entries.length -
          attention +
          " eligible · " +
          attention +
          " need review" +
          (session.previousCheck ? " · " + newCount + " newly eligible" : ""),
      ) +
      helpText(
        "Home Check shows devices this administrator can read. An entity’s own area takes priority over its device’s area. Scene membership is separate.",
      ) +
      '<details data-run="check-guidance"><summary>How devices qualify</summary>' +
      helpText(
        "In Home Assistant, open Settings → Devices & services → Entities. Check the area, visibility, permissions and connection. A light group appears once in place of its members. Hidden, disabled and excluded controls stay out of the inventory.",
      ) +
      helpText(
        "Lights and fans qualify automatically. Apply the " +
          (this.d.label || "Ensemble") +
          " label to each outlet or dedicated running sensor individually. A powered outlet alone does not show that an appliance is running.",
      ) +
      helpText(
        "Ensemble Exclude and configured exclusions take priority. Check identical names in the same area. A matching name alone does not prove two entries are the same device.",
      ) +
      "</details>";
    for (const [area, { name, rows }] of rooms) {
      if (!rows.length) continue;
      const blocked = rows.filter(({ v: entity }) => entity.reason).length;
      html +=
        '<details data-run="area-' +
        escapeHtml(area) +
        '"><summary>' +
        escapeHtml(name) +
        " · " +
        rows.length +
        (blocked ? " · " + blocked + " to review" : "") +
        "</summary>" +
        list(
          joinMarkup(rows, ({ id, v: entity, gained, duplicate }) => {
            const kind = id.split(".")[0];
            const device = this.d.devices[id];
            const icon =
              device?.nativeIcon ||
              this.attr(id).icon ||
              {
                light: "bulb",
                fan: "fan",
                switch: "plug",
                binary_sensor: "laundry",
                media_player: "tv",
                remote: "remote",
                sensor: "thermo",
                weather: "cloud",
              }[kind] ||
              "layers";
            const note = [
              displayTitle(entity.kind),
              entity.reason || (gained ? "Newly eligible" : "Eligible"),
            ];
            if (membership.has(id)) note.push("Used by " + membership.get(id).join(", "));
            if (labels.get(duplicate) > 1)
              note.push("Same name in this area · check in Home Assistant");
            if (this.d.applianceOutlets?.[id]) note.push("Counted once while its appliance runs");
            return line(icon, entity.name, note.join(" · "));
          }),
        ) +
        "</details>";
    }
    return html;
  }
  // Compare membership before and after an edit to show which devices will join or leave a
  // scene.
  studioChanges(session, key, next) {
    const before = this.studioMembers(session.original[key]);
    const after = this.studioMembers(next);
    const named = (id) => {
      const device = session.entities[id];
      return device
        ? [device.name, session.areas[device.area]].filter(Boolean).join(" · ")
        : "Unavailable " + displayTitle(id.split(".")[0]);
    };
    const changed = (label, from, to) => {
      const names = [...from].filter((id) => !to.has(id)).map(named);
      return names.length ? helpText(label + " · " + names.join(", ")) : "";
    };
    return changed("Added", after, before) + changed("Removed", before, after);
  }

  /**
   * Look for devices this draft shares with another scene. Return the related scene names and
   * any conflicting dimmer limits so the preview can explain the overlap.
   */
  studioConflicts(session, key, scene, lights) {
    const member = this.studioMembers(scene);
    const peers = Object.entries(session.scenes).filter(([id]) => id !== key);
    const warnings = [];
    const shared = new Set();
    // A shared lamp is still one physical lamp. Compare limits across all scenes containing it
    // before the user saves.
    for (const [, peer] of peers) {
      const ids = this.studioMembers(peer);
      if ([...member].some((id) => ids.has(id))) shared.add(peer.title);
      for (const source of this.studioLights(peer)) {
        const light = lights.find((candidateLight) => candidateLight.entity === source.entity);
        if (light && (light.min !== source.min || light.max !== source.max))
          warnings.push(
            (light.name || session.entities[light.entity]?.name || "Light") +
              " · Check shared dimming limits in " +
              peer.title,
          );
      }
    }
    return { shared, warnings };
  }

  /**
   * Choose the uploaded picture first, then the saved scene background. Return the image and
   * style text for the preview without saving either one.
   */
  studioBackground(session, scene) {
    const styleKey = this.d.order.find(
      (pageId) => this.d.pages[pageId].background === scene.background,
    );
    // A newly selected photo is still local. Use its draft image if it exists before looking up
    // a saved background.
    const uploaded = session.pictures[scene.background];
    const mime = { jpg: "jpeg", jpeg: "jpeg", png: "png", webp: "webp" }[scene.background?.split(".").pop()];
    const photo =
      uploaded && mime
        ? '<img alt="" src="data:image/' + mime + ";base64," + escapeHtml(uploaded) + '">'
        : "";
    const background =
      styleKey && /^[a-z][a-z0-9_]*$/.test(styleKey)
        ? ' style="background-image:var(--' + styleKey + '-photo)"'
        : "";
    return { photo:photo || (!background && galleryImage(this,session,scene.background)) || "", background };
  }

  /**
   * Render a miniature scene from current readings and proposed controls. These tiles are only
   * labels. They have no buttons that could operate a real device.
   */
  studioSceneCard(session, key, scene, lights, available, photo, background) {
    const associated = (area) => session.areas[area] || area;
    const tile = (icon, label, status = "", active = false) =>
      '<span class="studio-tile' +
      (active ? " active" : "") +
      (icon === "tv" || icon === "layers" ? " full" : "") +
      '">' +
      renderIcon(icon, 24) +
      renderLabel(label, status) +
      "</span>";
    const visible = lights.filter(
      (light) => session.entities[light.entity] && !session.entities[light.entity].reason,
    );
    const on = visible.filter((light) => this.state(light.entity) === "on").length;
    const readings = this.facts({
      readings: Object.fromEntries(
        Object.entries(scene.sensors || {}).filter(([, id]) => available(id)),
      ),
    });
    const current = this.d.pages[key]?.av;
    const playing =
      scene.av &&
      current &&
      ["tv", "google", "apple", "cast"].every((k) => current[k] === scene.av[k])
        ? this.media(key)
        : null;
    // Draw a preview from the draft. Review the choices without sending a command to the
    // equipment.
    let html =
      '<section class="studio-preview"><div class="studio-house"' +
      background +
      ">" +
      photo +
      '<div class="studio-name">' +
      renderIcon(scene.icon, 24) +
      "<h3>" +
      escapeHtml(scene.title) +
      "</h3></div>" +
      helpText(scene.areas.map(associated).join(" · ")) +
      (readings ? '<div class="studio-climate">' + readings + "</div>" : "") +
      (playing?.dest && playing.title && !playing.pending
        ? '<div class="studio-song">' +
          renderIcon("wave", 22) +
          renderLabel(playing.title, playing.name) +
          "</div>"
        : "") +
      '<div class="studio-tiles">' +
      (lights.length
        ? tile(
            "bulb",
            "Lights",
            visible.length === lights.length
              ? on
                ? on + " on"
                : "Off"
              : visible.length + " of " + lights.length + " available",
            on > 0,
          )
        : "") +
      (scene.fan
        ? tile(
            "fan",
            "Fan",
            available(scene.fan) ? displayTitle(this.state(scene.fan)) : "Unavailable",
            available(scene.fan) && this.state(scene.fan) === "on",
          )
        : "") +
      (scene.controls?.includes("equipment") ? tile("layers", "Equipment") : "") +
      (scene.av ? tile("tv", "Entertainment", playing?.status || "", !!playing?.dest) : "") +
      "</div>" +
      (scene.nearby?.length
        ? helpText("Nearby · " + scene.nearby.map(associated).join(" · "))
        : "") +
      "</div>";
    if (!photo && !background) html += helpText("Photo preview unavailable.");
    return html;
  }

  /**
   * List the proposed lights and fan, including limits for each dimmer. The key keeps this
   * detail panel separate from other scenes in a batch.
   */
  studioControlPreview(session, key, scene, lights, zones) {
    let html = "";
    if (lights.length || scene.fan)
      html +=
        '<details data-run="controls-' +
        escapeHtml(key) +
        '"><summary>Scene controls · ' +
        (lights.length + Number(!!scene.fan)) +
        "</summary>" +
        list(
          joinMarkup(lights, (light) => {
            const info = session.entities[light.entity];
            const zone = zones.find((zoneId) => scene.zones[zoneId].includes(light));
            const limits =
              light.min != null || light.max != null
                ? (light.min ?? 0) + "–" + (light.max ?? 100) + "%"
                : "";
            return line(
              this.d.devices[light.entity]?.nativeIcon || "bulb",
              light.name || info?.name || "Light",
              [zone, info ? info.reason : "Unavailable", limits, light.default ?? "Native recall"]
                .filter((x) => x || x === 0)
                .join(" · "),
            );
          }) +
            (scene.fan
              ? line(
                  "fan",
                  session.entities[scene.fan]?.name || "Fan",
                  session.entities[scene.fan]?.reason || "",
                )
              : ""),
        ) +
        "</details>";
    return html;
  }

  /**
   * Explain how TV inputs and players would connect. The available function checks the current
   * inventory without contacting the equipment.
   */
  studioMediaPreview(session, scene, available) {
    let html = "";
    if (scene.av) {
      // Show the proposed port mapping along with any device whose status could not be checked.
      const ports = Object.entries(scene.av.ports || {}).map(
        ([inputId, inputName]) =>
          (scene.av.inputs?.[inputId]?.name || sources[inputId] || "Input") + " · " + inputName,
      );
      const disconnected = ["tv", "apple", "google", "appleRemote", "googleRemote", "cast"].filter(
        (k) => scene.av[k] && !available(scene.av[k]),
      );
      if (ports.length) html += helpText(ports.join("  /  "));
      if (disconnected.length)
        html += helpText(
          "Check availability · " +
            disconnected.map((k) => displayTitle(k.replace("Remote", " Remote"))).join(", "),
        );
      if (scene.av.adapter === "lg" && ports.length)
        html +=
          '<details data-run="practice-input"><summary>Practice a failed input change</summary>' +
          helpText("Simulation only. No commands are sent to the TV.") +
          '<p role="status">' +
          (session.practiceRetry
            ? "Simulated retry complete. Confirm the TV is showing the selected input before continuing."
            : "The TV did not confirm the input. Check the source name and connection, then retry.") +
          "</p>" +
          renderButton(
            "studio:retry",
            session.practiceRetry ? "Repeat simulation" : "Retry in preview",
            "wide",
          ) +
          "</details>";
      else if (scene.av.adapter === "player")
        html += helpText("Choose the input manually on the TV.");
    }
    return html;
  }
  // Show the proposed scene and possible conflicts using the draft. The preview can be read
  // without operating devices.
  studioPreview(session, key, scene) {
    const lights = this.studioLights(scene);
    const zones = Object.keys(scene.zones || {});
    const { photo, background } = this.studioBackground(session, scene);
    const lightSet = new Set(lights.map((light) => light.entity));
    const others = Object.entries(session.entities).filter(
      ([id, entity]) =>
        id.startsWith("light.") &&
        scene.areas.includes(entity.area) &&
        !entity.reason &&
        !lightSet.has(id),
    );
    const { shared, warnings } = this.studioConflicts(session, key, scene, lights);
    const available = (id) => session.entities[id] && !session.entities[id].reason;
    let html = this.studioSceneCard(session, key, scene, lights, available, photo, background);
    html += this.studioChanges(session, key, scene);
    if (shared.size) html += helpText("Shared with " + [...shared].join(", "));
    if (others.length)
      html += helpText(
        "Other lights in All Rooms · " + others.map(([, entity]) => entity.name).join(", "),
      );
    if (warnings.length) html += joinMarkup(warnings, helpText);
    html += this.studioControlPreview(session, key, scene, lights, zones);
    html += this.studioMediaPreview(session, scene, available);
    return html + "</section>";
  }

  /**
   * List the scenes and household settings. Each control records which setting to change in the
   * working copy when the user edits it.
   */
  studioHomeFields({ session, btn, names, pick, tick, weatherFields, input }) {
    let html = list(this.rehearsalLink());
    html +=
      section("Scene order") +
      helpText(
        "Each scene is a page. It can include one or more Home Assistant areas. All Rooms stays organized by area.",
      ) +
      joinMarkup(
        session.order,
        (id, i) =>
          '<div class="studio-scene">' +
          renderButton(
            "studio:edit:" + id,
            escapeHtml(names[id]) + (session.drafts.has(id) ? " · Draft" : ""),
            "task",
            "Edit scene · " + names[id],
          ) +
          renderButton("studio:up:" + id, renderIcon("up", 18), "task", "Move earlier", i === 0) +
          renderButton(
            "studio:down:" + id,
            renderIcon("down", 18),
            "task",
            "Move later",
            i === session.order.length - 1,
          ) +
          renderButton(
            "studio:remove:" + id,
            renderIcon("close", 16),
            "task",
            "Remove from swipe order",
            session.order.length === 1,
          ) +
          "</div>",
      ) +
      btn("new", session.drafts.has(undefined) ? "Resume new scene" : "Add scene", true) +
      btn("check", "Home Check");
    if (!session.order.length)
      html += helpText(
        "First, assign an area and one light or fan in Home Assistant. Run Home Check, then choose Add scene. Your existing dashboards stay available.",
      );
    if (session.order.length) {
      html +=
        section("Home settings") +
        pick("Home scene", session, "home", names, false) +
        input(
          "Resume after minutes · 0 returns home, −1 always resumes",
          session,
          "resume",
          "number",
        ) +
        weatherFields() +
        section("Administrator-only apps");
      // The Management group is already restricted. Offer individual access choices for the
      // other groups.
      for (const [group, items] of Object.entries(session.apps?.groups || {})) {
        if (group === "Management") continue;
        items.forEach((item, i) => {
          const key = group + "/" + i;
          if (!["setup", "active"].includes(item.sheet))
            html += tick(
              item.name,
              session.appAccess[key] ?? item.admin,
              (on) => (session.appAccess[key] = on),
            );
        });
      }
      html += btn("review", "Review home changes", true);
    }
    html += btn("backups", "Backups and recovery");
    return html;
  }

  /**
   * Summarize the reviewed household before the user saves it. This step displays changes and
   * offers actions. The save action performs the write.
   */
  studioReviewFields({ session, btn, location }) {
    let html = "";
    html +=
      helpText(
        this.options?.preview
          ? "Review the simulated changes. No profile or backup will be written."
          : "This updates the home profile for all users. Household access follows HA permissions. Verify shared controls, app access and backgrounds before applying.",
      ) +
      section("Scene order") +
      list(
        joinMarkup(session.order, (id) =>
          line(
            "house",
            session.scenes[id].title,
            (id === session.home ? "Home · " : "") +
              session.scenes[id].areas.map((areaId) => session.areas[areaId] || areaId).join(" · "),
          ),
        ),
      ) +
      // Include both the proposed order and the original list. A removed scene would
      // disappear from the comparison if we looked only at the draft.
      joinMarkup([...new Set([...session.order, ...Object.keys(session.original)])], (key) => {
        const scene = session.scenes[key];
        const changes = this.studioChanges(session, key, scene);
        const flag = !scene
          ? "Deactivated"
          : !session.original[key]
            ? "Added scene"
            : (
                  this.options?.preview
                    ? JSON.stringify(scene) !== JSON.stringify(session.original[key])
                    : session.review?.changes?.includes(key)
                )
              ? "Updated"
              : "";
        return flag || changes
          ? section((scene || session.original[key]).title + " · " + (flag || "Updated")) + changes
          : "";
      }) +
      section("Home settings") +
      helpText(
        [
          "Resume · " +
            (session.resume === -1
              ? "Always"
              : session.resume === 0
                ? "Home"
                : session.resume + " min"),
          "Weather · " +
            (session.weather ? session.entities[session.weather]?.name || "Configured" : "None"),
        ].join("  /  "),
      ) +
      (session.weather ? helpText("Weather location · " + location) : "") +
      joinMarkup(Object.entries(session.appAccess), ([key, on]) => {
        // Split at the last slash. Any earlier slash belongs to the group name.
        const group = key.slice(0, key.lastIndexOf("/")),
          index = key.slice(key.lastIndexOf("/") + 1);
        const app = session.apps?.groups?.[group]?.[index];
        return app && !!app.admin !== on
          ? helpText(
              app.name +
                " · " +
                (on ? "Administrators only" : "Household access subject to permissions"),
            )
          : "";
      }) +
      helpText(
        this.options?.preview
          ? "No equipment commands are sent."
          : "Removed scenes become inactive. A verified restore point is saved first. No equipment commands are sent.",
      ) +
      btn("save", this.options?.preview ? "Finish practice" : "Apply reviewed profile", true) +
      btn("home", "Keep editing");
    return html;
  }

  /**
   * Look up the heading and three prompts for one scene question. Step numbers start at 1 so
   * they match the progress label on screen.
   */
  studioStepGuide(step) {
    const guide = [
      null,
      [
        "Choose areas",
        "Select a primary room first. Combine areas or create a scene for each.",
        "Assign devices to areas under Settings → Areas, labels & zones.",
        "At least one area is selected.",
      ],
      [
        "Design",
        "Choose the name, icon, photo and Nearby links.",
        "Keep the physical area names in Home Assistant.",
        "The scene has a recognizable name and background.",
      ],
      [
        "Scene controls",
        "Select lights, name zones and adjust presets. Leave Default blank for native recall.",
        "Check entity visibility, area and dimming support. Label each outlet or running sensor individually.",
        "A single working light or fan is enough.",
      ],
      [
        "Entertainment",
        "Optional. Match each player to its remote and check TV inputs.",
        "Confirm input names, wake support, sound output and player integrations.",
        "Each connected player has a remote and each automatic input a unique port.",
      ],
      [
        "Preview & save",
        "Check the household view, then review the complete change.",
        "Check user permissions on shared devices.",
        "The areas, controls and input assignments match your home.",
      ],
    ];
    return guide[step];
  }

  /**
   * Choose rooms for one scene or ask for a separate scene for each area. The checkbox updates
   * only the draft.
   */
  studioAreaFields({ session, draft, many, tick }) {
    let html = "";
    // A batch creates separate scenes. Otherwise one scene can control lights across all
    // selected areas.
    html += many("Home Assistant areas", draft.areas, session.areas);
    if (!draft.key)
      html += tick("Create one scene per selected area", draft.batch, (on) => (draft.batch = on));
    return html;
  }

  /**
   * Build the name, primary area and appearance fields for a new or existing scene.
   */
  studioIdentityFields({ session, draft, input, pick, many }) {
    let html = "";
    html +=
      input(draft.batch ? "Optional name prefix" : "Scene name", draft, "title") +
      pick(
        "Primary area",
        draft,
        "primary",
        Object.fromEntries(draft.areas.map((areaId) => [areaId, session.areas[areaId]])),
        false,
      ) +
      pick(
        "Icon",
        draft,
        "icon",
        Object.fromEntries(
          ["house", "sofa", "tv", "suite", "clapper", "game", "bulb", "tree", "dine", "layers"].map(
            (iconId) => [iconId, displayTitle(iconId)],
          ),
        ),
        false,
      ) +
      pick(
        "Background",
        draft,
        "background",
        Object.fromEntries(session.photos.map((filename) => [filename, filename])),
        false,
      ) +
      '<label>Add a local photo<input type="file" accept="image/jpeg,image/png,image/webp" id="studioPhoto"></label>' +
      many("Nearby", draft.nearby, session.areas);
    return html;
  }

  /**
   * Match the selected areas to available devices. Each field stores the entity ID so two lamps
   * can have the same display name.
   */
  studioDeviceFields({ session, draft, choices, entries, input, pick, tick }) {
    let html = "";
    html +=
      section("Lights") +
      helpText(
        "Scene controls are shortcuts. All Rooms follows area discovery and Home Assistant permissions. Removing a shortcut does not revoke access.",
      );
    // Keep a saved light visible even if it is missing from the new inventory so its
    // assignment can be reviewed.
    for (const [id, row] of Object.entries(draft.lights)) {
      if (!session.entities[id])
        html += tick(
          (row.name || "Light") + " · Missing assignment · clear to remove",
          true,
          (on) => {
            if (!on) delete draft.lights[id];
            this.draw(true);
          },
        );
    }
    for (const [id, entity] of entries.filter(
      ([id, entity]) =>
        id.startsWith("light.") && (draft.areas.includes(entity.area) || draft.lights[id]),
    )) {
      const row = draft.lights[id];
      if (entity.reason && !row) {
        html += helpText(entity.name + " · " + entity.reason);
        continue;
      }
      html += tick(
        entity.name +
          " · " +
          (session.areas[entity.area] || "No area") +
          (entity.reason ? " · " + entity.reason : ""),
        !!row,
        (on) => {
          if (on) draft.lights[id] = { entity: id, zone: "" };
          else delete draft.lights[id];
          this.draw(true);
        },
      );
      // Show extra settings only for a light that has been selected. The details element
      // lets the browser collapse them.
      if (row)
        html +=
          '<details data-run="' +
          escapeHtml(id) +
          '"><summary>Zone, label, presets and limits</summary>' +
          input("Zone", row, "zone") +
          input("Display name", row, "name", "text", entity.name) +
          '<div class="date-pair">' +
          joinMarkup(["min", "max", "default", "calm", "movie", "focus"], (field) =>
            input(
              displayTitle(field),
              row,
              field,
              ["min", "max"].includes(field) ? "number" : "text",
              "1–100, on, off, keep",
            ),
          ) +
          "</div></details>";
    }
    if (draft.batch) {
      draft.fans ??= {};
      for (const area of draft.areas)
        html += pick("Fan · " + session.areas[area], draft.fans, area, choices("fan", area));
    } else html += pick("Fan shortcut", draft, "fan", choices("fan", draft.areas[0]));
    html += tick("Equipment shortcut", draft.equipment, (on) => (draft.equipment = on));
    if (!draft.batch)
      for (const metric of ["temperature", "humidity", "illuminance"])
        html += pick("Preferred " + metric, draft.sensors, metric, choices("sensor", null, metric));
    return html;
  }

  /**
   * Build the optional entertainment controls. A batch needs its individual scenes created
   * before any one of them can have its own TV.
   */
  studioMediaFields({ session, draft, btn, choices, input, many, pick, tick }) {
    let html = "";
    if (draft.batch) html += helpText("Add entertainment individually after creating the scenes.");
    else if (!draft.av) html += btn("av", "Set up entertainment");
    else {
      const equipment = draft.av;
      html += pick(
        "TV control",
        equipment,
        "adapter",
        { lg: "Automatic input selection · LG", player: "Manual input selection" },
        false,
      );
      for (const id of ["tv", "apple", "appleRemote", "google", "googleRemote", "cast"])
        html += pick(
          { tv: "TV", appleRemote: "Apple TV Remote", googleRemote: "Google TV Remote" }[id] ||
            sources[id],
          equipment,
          id,
          choices(id.endsWith("Remote") ? "remote" : "media_player"),
        );
      html +=
        pick(
          "Preferred player",
          draft,
          "preferred",
          { apple: "Apple TV", google: "Google TV" },
          false,
        ) +
        tick("Allow waking players", equipment.wakePlayers, (on) => (equipment.wakePlayers = on));
      if (!equipment.systemVol && !equipment.soundbar?.remote) {
        const audio = choices("media_player");
        for (const id of [equipment.tv, equipment.apple, equipment.google, equipment.cast])
          delete audio[id];
        html +=
          pick("Audio player", draft, "audio", { "": "TV when supported", ...audio }, false) +
          helpText("Use the mapped TV or choose a separate soundbar or receiver.");
      } else html += helpText("Audio uses the infrared remote configured in this scene.");
      // The player and the TV input are different choices. A port describes where the TV
      // should look for the picture.
      html += section("Automatic TV inputs");
      for (const src of ["apple", "google", "live"])
        html += input(
          sources[src] + " source",
          equipment.ports,
          src,
          "text",
          src === "live" ? "Live TV" : "HDMI1",
        );
      for (const [key, inputSettings] of Object.entries(equipment.inputs))
        html +=
          input("Input name", inputSettings, "name") +
          input("Source", equipment.ports, key) +
          tick("Protect this input", inputSettings.protect, (on) => (inputSettings.protect = on)) +
          btn("deleteInput:" + key, "Remove input");
      html += btn("addInput", "Add named HDMI input") + section("Live TV");
      equipment.channels.forEach((channel, i) => {
        html +=
          input("Channel", channel, "number", "text", "2-1") +
          input("Name", channel, "name") +
          btn("dropStation:" + i, "Remove channel");
      });
      html +=
        btn("addStation", "Add channel") +
        many(
          "Google TV apps",
          equipment.googleApps,
          Object.fromEntries(
            Object.entries(session.catalog).map(([appId, catalogEntry]) => [
              appId,
              catalogEntry[0],
            ]),
          ),
        ) +
        '<details data-run="catalog"><summary>App catalog</summary>' +
        joinMarkup(
          Object.values(session.catalog),
          (appSettings) =>
            input("App name", appSettings, 0) +
            input("Apple source", appSettings, 1) +
            input("Android app ID", appSettings, 2),
        ) +
        btn("addApp", "Add app") +
        "</details>" +
        btn("noAV", "Remove entertainment");
    }
    return html;
  }

  /**
   * Show each proposed scene with current device states. No commands or profile changes are
   * sent from this step.
   */
  studioPreviewFields({ session }) {
    let html = "";
    html +=
      section("Household preview") +
      helpText(
        "Read-only layout with current device states. Actual visibility depends on each person’s Home Assistant permissions.",
      ) +
      joinMarkup(this.sceneDrafts(session), ([key, scene]) =>
        this.studioPreview(session, key, scene),
      );
    html += helpText(
      "Preview only. Other visible devices remain available in All Rooms. Removing a shortcut does not revoke access.",
    );
    return html;
  }

  /**
   * Assemble the title, instructions, fields and navigation for one scene question. Only build
   * the visible question. Building a hidden field would also give it a position in the input
   * list.
   */
  studioSceneQuestion(form) {
    const { session, draft, btn } = form;
    const stepGuide = this.studioStepGuide(session.step);
    let html = "";
    html +=
      helpText(
        "Step " +
          session.step +
          " of 5" +
          (draft.key ? " · Edit scene · " + (draft.title || draft.base.title) : " · Add scene"),
      ) +
      joinMarkup(
        ["In Ensemble", "In Home Assistant", "Ready when"],
        (heading, guideIndex) =>
          "<p><strong>" + heading + "</strong>" + escapeHtml(stepGuide[guideIndex + 1]) + "</p>",
      );
    if (session.step === 1) html += this.studioAreaFields(form);
    else if (session.step === 2) html += this.studioIdentityFields(form);
    else if (session.step === 3) html += this.studioDeviceFields(form);
    else if (session.step === 4) html += this.studioMediaFields(form);
    else html += this.studioPreviewFields(form);
    html +=
      btn("next", session.step === 5 ? "Review changes" : "Continue", true) +
      btn("previous", session.step === 1 ? "Cancel" : "Previous") +
      btn("refresh", "Check again");
    return { title: stepGuide[0], html };
  }
  // Choose the form and navigation buttons for the current step of the editor.
  studioView() {
    const session = this.studio;
    if (!session) return ["Home Studio", helpText("Checking the home…")];
    const { input, pick, tick, choices, many } = this.studioFields(session);
    const btn = (action, title, primary = false) =>
      renderButton(
        "studio:" + action,
        escapeHtml(title),
        primary ? "wide studio-primary" : "wide",
        title,
        !!session.busy,
      );
    const entries = Object.entries(session.entities),
      draft = session.edit;
    const names = Object.fromEntries(session.order.map((id) => [id, session.scenes[id].title]));
    let html = this.options?.preview
      ? helpText("Offline practice · Changes stay in this preview.")
      : "";
    if (session.notice) html += '<p role="status">' + escapeHtml(session.notice) + "</p>";
    const automatic = session.entities[session.weather]?.weatherArea || "Home forecast";
    const weatherFields = () =>
      pick("Weather source", session, "weather", choices("weather"), !session.weatherOnly) +
      (session.weather
        ? input("Location label", session, "weatherLocation", "text", automatic, 80) +
          helpText("The label changes only what you see. Changing the source resets the label.") +
          btn("autoWeather", "Use automatic location · " + automatic)
        : "");
    const location = session.weatherLocation?.trim() || "Automatic · " + automatic;
    // All fields share one list of bindings. The page is rebuilt after a step changes.
    // Each question names the tools it uses inside braces in its parameter list. For
    // example, the area question needs tick for a checkbox and many for the area list.
    const form = {
      session,
      draft,
      btn,
      entries,
      names,
      location,
      weatherFields,
      input,
      pick,
      tick,
      choices,
      many,
    };
    let title = "Home Studio";
    // Editing the weather from the forecast skips the room questions. Both routes still go
    // through review.
    if (session.weatherOnly) {
      if (session.step === 7) {
        title = "Review weather";
        html +=
          section("Weather source") +
          helpText(session.entities[session.weather]?.name || "Current source") +
          section("Location label") +
          helpText(location) +
          (this.options?.preview
            ? ""
            : helpText(
                "This changes Weather for everyone. A verified restore point is saved first.",
              )) +
          btn("save", this.options?.preview ? "Apply in preview" : "Save weather settings", true) +
          btn("home", "Keep editing");
      } else {
        title = "Weather settings";
        html += weatherFields() + btn("review", "Review changes", true);
      }
    } else if (!session.step) {
      html += this.studioHomeFields(form);
    } else if (session.step === 6) {
      title = "Home Check";
      html +=
        helpText(
          "Read-only. Correct assignments in Home Assistant, then check again. Floors, photos, Recorder and entertainment are optional.",
        ) + btn("refresh", "Check again");
      html += this.studioCheck(session);
      html += btn("home", "Return to Home Studio");
    } else if (session.step === 7) {
      title = "Review home changes";
      html += this.studioReviewFields(form);
    } else {
      const question = this.studioSceneQuestion(form);
      title = question.title;
      html += question.html;
    }
    return [
      title,
      '<div class="studio-form">' +
        (session.error ? '<p role="alert">' + escapeHtml(session.error) + "</p>" : "") +
        html +
        "</div>",
    ];
  }

  // Translate the form back into profile objects. A batch produces one scene for each selected
  // area.
  sceneDrafts(session) {
    const draft = session.edit;
    return (draft.batch ? draft.areas.map((areaId) => [areaId]) : [draft.areas]).map(
      (areas, index) => {
        const scene = structuredClone(draft.base);
        scene.title = draft.batch
          ? [draft.title, session.areas[areas[0]]].filter(Boolean).join(" ")
          : draft.title.trim();
        // A slug is the short identifier used in filenames. Keep an existing scene's identifier
        // stable even after renaming its title.
        const slug = scene.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 44);
        const key = draft.key || "scene_" + (slug || "home") + "_" + (index + 1);
        if (!draft.key && Object.hasOwn(session.scenes, key))
          throw Error("That scene name is already in use.");
        Object.assign(scene, {
          areas,
          background: draft.background,
          nearby: draft.nearby,
          icon: draft.icon,
        });
        const zones = Object.create(null);
        delete scene.lights;
        delete scene.zones;
        const rows = Object.values(draft.lights).filter(
          (light) => !draft.batch || areas.includes(session.entities[light.entity]?.area),
        );
        // Rebuild either a flat list or named zones. If some lights have no zone, collect them
        // under Lighting.
        const grouped = rows.some((light) => light.zone);
        for (const { zone, ...row } of rows) {
          for (const field of ["default", "movie", "calm", "focus", "name"]) {
            if (row[field] === "") delete row[field];
            if (field !== "name" && typeof row[field] === "string" && /^\d+$/.test(row[field]))
              row[field] = Number(row[field]);
          }
          (zones[zone || "Lighting"] ??= []).push(row);
        }
        if (grouped) scene.zones = zones;
        else if (rows.length) scene.lights = zones.Lighting;
        const fan = draft.batch ? draft.fans?.[areas[0]] : draft.fan;
        if (fan) scene.fan = fan;
        else delete scene.fan;
        scene.controls = [
          ...(rows.length ? ["lights"] : []),
          ...(fan ? ["fan"] : []),
          ...(draft.equipment ? ["equipment"] : []),
        ];
        if (!rows.length && !fan && !draft.av)
          throw Error("Choose a light or fan in " + session.areas[areas[0]] + ".");
        scene.sensors = Object.fromEntries(Object.entries(draft.sensors).filter(([, id]) => id));
        if (draft.av) {
          const equipment = structuredClone(draft.av);
          for (const field of ["tv", "apple", "appleRemote", "google", "googleRemote", "cast"])
            if (!equipment[field]) delete equipment[field];
          equipment.preferred = ["apple", "google"]
            .filter((x) => equipment[x])
            .sort((x, y) => Number(y === draft.preferred) - Number(x === draft.preferred));
          equipment.ports = Object.fromEntries(
            Object.entries(equipment.ports).filter(([, v]) => v),
          );
          if (!equipment.systemVol && !equipment.soundbar?.remote) {
            if (draft.audio) equipment.soundbar = { player: draft.audio };
            else delete equipment.soundbar;
          }
          if (
            new Set(Object.values(equipment.ports).map((v) => v.trim().toLowerCase())).size !==
            Object.keys(equipment.ports).length
          )
            throw Error("Choose a different port for each input.");
          scene.av = equipment;
        } else delete scene.av;
        return [key, scene];
      },
    );
  }

  /**
   * Open the requested editor on an authorized dashboard. Remember which screen requested it. A
   * response from an earlier visit must never reopen a dismissed screen.
   */
  async openStudio(action, key, epoch, origin) {
    const weatherOnly = action === "weather";
    if (weatherOnly && (origin?.[0] !== "weather" || !this.d.discovery)) return;
    if (
      action !== "open" &&
      !weatherOnly &&
      (origin?.[0] !== "setup" || !this.d.discovery || !this.d.pages[key]?.area)
    )
      return;
    if (
      action.startsWith("fix") &&
      !this.configurationRepairs(key).some(([kind]) => kind === action)
    )
      return;
    // Never publish unrelated Home Studio drafts via the location shortcut.
    let draft = weatherOnly ? null : this.studio;
    if (!draft) {
      const raw = this.options?.preview ? this.practiceHome() : await this.studioRequest("");
      if (epoch !== this.epoch || !this.d?.admin || this.stack.at(-1) !== origin) return;
      draft = this.studioDraft(raw);
    }
    draft.error = draft.notice = "";
    draft.review = draft.payload = null;
    if (weatherOnly) {
      draft.weatherOnly = true;
      draft.previous = this.studio;
    } else if (action === "open") draft.step = 0;
    else {
      if (draft.scenes[key]?.composition) return openComposer(this, "manage");
      this.studioEdit(draft, key);
      if (action === "fixLighting") draft.step = 3;
      if (action === "fixAudio") draft.step = 4;
    }
    this.studio = draft;
    return this.open(["studio"]);
  }

  /**
   * Take a copy of the current choices and request a review. Store the result only if this
   * exact editor session is still on screen. Review never saves a profile.
   */
  async reviewStudio(session, epoch, origin) {
    const { scenes, revision, digest, order, home, weather, appAccess, resume, pictures, catalog } =
      session;
    const base = {
      revision,
      digest,
      weather,
      weather_location: weather ? session.weatherLocation.trim() : "",
    };
    session.payload = session.weatherOnly
      ? { ...base, weather_only: true }
      : structuredClone({ ...base, scenes, order, home, appAccess, resume, pictures, catalog });
    session.busy = true;
    const review = this.options?.preview
      ? { changes: order }
      : await this.studioRequest("-review", session.payload);
    if (
      this.epoch !== epoch ||
      this.studio !== session ||
      !this.d?.admin ||
      this.stack.at(-1) !== origin
    )
      return;
    session.review = review;
    session.step = 7;
  }

  /**
   * Check this question and prepare the next one. A true result asks the caller to review the
   * finished scene. Throwing an error keeps the current question visible.
   */
  advanceStudio(session) {
    const draft = session.edit;
    if (session.step === 1) {
      if (!draft.areas.length) throw Error("Choose at least one area.");
      draft.primary = draft.areas[0];
      if (!draft.title && !draft.batch) draft.title = session.areas[draft.primary];
    }
    if (session.step === 2) {
      if (!draft.title.trim() && !draft.batch) throw Error("Give the scene a name.");
      draft.areas = [draft.primary, ...draft.areas.filter((area) => area !== draft.primary)];
      if (!draft.key && !draft.initialized) {
        for (const [id, record] of Object.entries(session.entities))
          if (draft.areas.includes(record.area) && id.startsWith("light.") && !record.reason)
            draft.lights[id] = { entity: id, zone: "" };
        draft.initialized = true;
      }
    }
    if (session.step === 4) {
      session.practiceRetry = false;
      this.sceneDrafts(session);
    }
    if (session.step === 5) {
      const rows = this.sceneDrafts(session);
      for (const [id, scene] of rows) {
        if (!session.order.includes(id)) session.order.push(id);
        session.scenes[id] = scene;
      }
      session.drafts.delete(draft.key);
      draft.key = rows[0][0];
      if (!session.scenes[session.home]) session.home = session.order[0];
      session.step = 0;
      return true;
    }
    session.step++;
    return false;
  }

  /**
   * Edit the working copy in place. Reordering a scene keeps its ID. Removing the home scene
   * also selects the first remaining scene as the new home.
   */
  editStudioList(session, action, key) {
    switch (action) {
      case "home":
        session.step = 0;
        break;
      case "check":
        session.step = 6;
        break;
      case "new":
        this.studioEdit(session);
        break;
      case "edit":
        if (session.scenes[key]?.composition)
          throw Error("Edit this scene in Backstage → Scene Management. Finish any open Home Studio edits first.");
        this.studioEdit(session, key);
        break;
      case "up":
      case "down": {
        // Move the entry by swapping neighbors, keeping the scene ID and all its assignments
        // intact.
        const currentIndex = session.order.indexOf(key),
          nextIndex = currentIndex + (action === "up" ? -1 : 1);
        if (currentIndex >= 0 && nextIndex >= 0 && nextIndex < session.order.length)
          [session.order[currentIndex], session.order[nextIndex]] = [
            session.order[nextIndex],
            session.order[currentIndex],
          ];
        break;
      }
      case "remove":
        if (session.order.length > 1) {
          session.drafts.delete(key);
          delete session.scenes[key];
          session.order = session.order.filter((k) => k !== key);
          if (session.home === key) session.home = session.order[0];
        }
        break;
    }
  }

  /**
   * Change the draft without writing to Home Assistant. The key identifies an item such as a
   * station or HDMI input. No network request is needed for these edits.
   */
  editStudioDraft(session, action, key) {
    const draft = session.edit;
    switch (action) {
      case "retry":
        if (session.step === 5 && draft?.av) session.practiceRetry = !session.practiceRetry;
        break;
      case "av":
        draft.av = { adapter: "player", ports: {}, channels: [], inputs: {}, googleApps: [] };
        draft.preferred = "apple";
        break;
      case "noAV":
        draft.av = null;
        break;
      case "addStation":
        draft.av.channels.push({ name: "", number: "" });
        break;
      case "dropStation":
        draft.av.channels.splice(+key, 1);
        break;
      case "addApp":
        session.catalog["app_" + Date.now()] = ["", "", ""];
        break;
      case "deleteInput":
        delete draft.av.inputs[key];
        delete draft.av.ports[key];
        break;
      case "addInput": {
        let inputNumber = 1;
        while (Object.values(draft.av.ports).includes("HDMI" + inputNumber)) inputNumber++;
        const source = "input_" + Date.now();
        draft.av.inputs[source] = { name: "Console", icon: "game", protect: true };
        draft.av.ports[source] = "HDMI" + inputNumber;
        break;
      }
      case "previous":
        if (session.step === 1) session.drafts.delete(draft.key);
        session.step--;
        break;

      default:
        // The remaining local actions operate on the scene list, even without an open draft.
        this.editStudioList(session, action, key);
    }
  }
  // Handle editor navigation, scanning, review and the explicit save. Verify the same session
  // still owns each delayed reply.
  async studioAction(action, key) {
    if (!this.d?.admin || this.studio?.busy) return;
    const epoch = this.epoch;
    const origin = this.stack.at(-1);
    if (["open", "scene", "fixLighting", "fixAudio", "weather"].includes(action)) {
      return this.openStudio(action, key, epoch, origin);
    }
    const session = this.studio;
    if (!session || origin?.[0] !== "studio") return;
    if (action !== "save") session.review = null;
    session.error = "";
    session.notice = "";
    try {
      switch (action) {
        case "autoWeather":
          session.weatherLocation = "";
          return this.draw(true);
        case "backups":
          return this.profileAction("open");
        case "refresh": {
          // Check for a newer household configuration before using refreshed device information
          // in this draft.
          const current = this.options?.preview
            ? this.practiceHome()
            : await this.studioRequest("");
          if (session.digest !== current.digest || session.revision !== current.revision)
            throw Error("Profile changed. Reopen Home Studio.");
          if (this.studio !== session || this.epoch !== epoch || !this.d?.admin) return;
          session.previousCheck = new Set(
            Object.keys(session.entities).filter((id) => !session.entities[id].reason),
          );
          session.entities = current.entities;
          session.areas = current.areas;
          session.notice = "Home checked · choices preserved";
          break;
        }
        case "next":
          // Only the last question asks for a review. Earlier steps simply change the
          // step number and reach the shared redraw at the bottom of this method.
          if (this.advanceStudio(session)) await this.reviewStudio(session, epoch, origin);
          break;
        case "review":
          await this.reviewStudio(session, epoch, origin);
          break;
        case "save":
          // Only a reviewed payload can be saved. The practice preview never submits the
          // changes to HA.
          if (!session.review || session.step !== 7 || !session.payload || !this.d?.admin) return;
          session.busy = true;
          if (this.options?.preview) {
            const { weather, weather_location } = session.payload;
            if (weather !== this.d.weather || weather_location !== (this.d.weatherLocation || "")) {
              this.h.practiceWeather?.(weather, weather_location);
              await this.sync();
            }
            if (!session.weatherOnly) {
              session.step = 0;
              session.notice = "Practice complete · no profile written";
              break;
            }
            if (this.studio !== session || this.stack.at(-1) !== origin) return;
            this.studio = session.previous;
            this.stack.pop();
            await this.open(["weather"]);
            this.say("Weather updated in this preview");
            return;
          }
          // Only this request writes the approved changes. The token links it to the server's
          // earlier review.
          await this.studioRequest("-apply", session.payload, session.review.token);
          if (this.studio === session && this.stack.at(-1) === origin) {
            this.hide();
            const synced = await this.sync();
            if (
              synced &&
              session.weatherOnly &&
              this.d?.weather &&
              !this.stack.length &&
              this.epoch === epoch
            )
              await this.open(["weather"]);
            this.say("Profile saved · backup verified");
          }
          return;
        default:
          this.editStudioDraft(session, action, key);
      }
    } catch (err) {
      session.error = err.message || "Check your configuration.";
      if (session.step === 7) session.step = 0;
    } finally {
      session.busy = false;
    }
    if (this.studio === session && this.stack.at(-1)?.[0] === "studio")
      this.draw(action === "refresh" || action === "retry");
  }
}
