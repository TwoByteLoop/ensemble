/** Home Studio uses a private working copy. Only the reviewed profile
 * transaction can write. All tests and previews in this sheet are inert. */
class Studio {
  async studioRequest(action, payload, token) {
    const r = await this.h.fetchWithAuth(
      "/api/ensemble/profile/studio" + action,
      payload
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Ensemble-Review": token || "" },
            body: JSON.stringify(payload),
          }
        : {},
    );
    const result = await r.json();
    if (!r.ok) throw Error(result.error || "Check your access and try again.");
    return result;
  }
  practiceHome() {
    const d = this.d,
      scenes = {},
      entities = {},
      groups = Object.create(null),
      areas = Object.fromEntries(this.areas().map((id) => [id, this.label(id)]));
    // Use only the authorized profile snapshot. A rehearsal never enumerates
    // the whole state registry, guesses missing labels or writes to the card.
    const add = (id, area, kind, name, reason = "") => {
      if (!id || entities[id]) return;
      const a = this.attr(id);
      entities[id] = {
        area,
        kind,
        name: name || a.friendly_name || cap(kind),
        reason: reason || (offline(this.state(id)) || a.restored ? "Offline" : ""),
      };
    };
    for (const [id, v] of Object.entries(d.devices))
      add(
        id,
        v.area,
        v.kind,
        v.name,
        v.hidden
          ? "Hidden, disabled or excluded"
          : !v.area
            ? "Assign an area"
            : v.control === false
              ? "No control permission"
              : "",
      );
    for (const [id, name] of Object.entries(d.running || {}))
      add(id, d.runningAreas?.[id], "running", name);
    add(d.weather, "", "weather");
    // Alternatives in the offline preview come from its simulated inventory.
    for (const [id, area] of Object.entries(d.weatherChoices || {})) {
      add(id, "", "weather");
      entities[id].weatherArea = area;
    }
    for (const app of d.pages.apps?.items || [])
      (groups[app.group || "Residence"] ??= []).push(structuredClone(app));
    for (const floor of d.pages.apps?.climate || [])
      for (const row of floor.rows) {
        if (row.temp?.startsWith("sensor.")) add(row.temp, row.area, "temperature");
        if (row.humidity?.startsWith("sensor.")) add(row.humidity, row.area, "humidity");
      }
    for (const id of d.order) {
      const p = d.pages[id];
      if (!p.area) continue;
      const zones = Object.create(null);
      for (const [entity, v] of Object.entries(p.lighting)) {
        (zones[v.zone || "Lighting"] ??= []).push({
          entity,
          name: v.name,
          min: v.min,
          max: v.max,
          default: v.starter ?? undefined,
          calm: v.calm ?? undefined,
          movie: v.movie ?? undefined,
          focus: v.focus ?? undefined,
        });
      }
      const sensors = {};
      for (const [k, metric] of [
        ["temperature", "temperature"],
        ["humidity", "humidity"],
        ["lux", "illuminance"],
      ]) {
        const sensor = p.readings?.[k];
        if (!sensor?.startsWith("sensor.")) continue;
        sensors[metric] = sensor;
        add(sensor, p.area, metric, this.label(p.area) + " " + metric);
      }
      for (const [key, name] of Object.entries({
        tv: "TV",
        apple: "Apple TV",
        google: "Google TV",
        cast: "Cast",
        googleRemote: "Google TV Remote",
        appleRemote: "Apple TV Remote",
      }))
        add(p.av?.[key], p.area, key.endsWith("Remote") ? "remote" : "media_player", name);
      // The authorized card snapshot describes audio as an endpoint, not
      // a writable hardware command. Mirror it only in the practice draft.
      const av = p.av ? structuredClone(p.av) : undefined;
      if (av?.audio?.entity && !av.audio.fallback && !av.soundbar)
        av.soundbar = av.audio.ir ? { remote: av.audio.entity } : { player: av.audio.entity };
      if (av) delete av.audio;
      add(av?.soundbar?.player, p.area, "media_player", "Audio");
      scenes[id] = {
        title: p.title,
        areas: p.areas || [p.area],
        icon: p.icon,
        controls: p.controls,
        background: p.background,
        nearby: p.nearby,
        fan: p.fan,
        sensors,
        zones,
        av,
      };
    }
    return {
      common: {
        catalog: structuredClone(d.catalog),
        weather: d.weather,
        weather_location: d.weatherLocation || "",
        navigation: { home: d.home, swipe_order: d.order, resume_minutes: d.resumeMinutes },
      },
      scenes,
      apps: { groups },
      entities,
      areas,
      photos: [...new Set(d.order.map((k) => d.pages[k].background).filter(Boolean))],
    };
  }
  studioDraft(raw) {
    const nav = raw.common.navigation;
    return {
      ...raw,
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
  studioEdit(s, key) {
    if (key && !Object.hasOwn(s.scenes, key)) throw Error("Check the selected scene.");
    const saved = s.drafts.get(key);
    if (saved) {
      s.edit = saved.edit;
      s.step = saved.step;
      return;
    }
    const p = key
      ? s.scenes[key]
      : { title: "", areas: [], nearby: [], icon: "house", background: s.photos[0] };
    const find = (a) =>
      Object.hasOwn(s.areas, a) ? a : Object.keys(s.areas).find((k) => s.areas[k] === a) || a;
    const lights = Object.fromEntries([
      ...(p.lights || []).map((x) => [x.entity, { ...x, zone: "" }]),
      ...Object.entries(p.zones || {}).flatMap(([zone, items]) =>
        items.map((x) => [x.entity, { ...x, zone }]),
      ),
    ]);
    s.edit = {
      key,
      base: p,
      title: p.title,
      areas: p.areas.map(find),
      primary: p.areas.length ? find(p.areas[0]) : "",
      nearby: (p.nearby || []).map(find),
      icon: p.icon || "house",
      background: p.background,
      lights,
      fan: p.fan || "",
      sensors: { ...p.sensors },
      equipment: p.controls?.includes("equipment"),
      preferred: p.av?.preferred?.[0] || "apple",
      audio: p.av?.soundbar?.player || "",
      av: p.av
        ? { ports: {}, inputs: {}, channels: [], googleApps: [], ...structuredClone(p.av) }
        : null,
    };
    s.step = 1;
  }

  rememberStudioEdit(s) {
    if (s?.edit && s.step >= 1 && s.step <= 5)
      s.drafts.set(s.edit.key, { edit: s.edit, step: s.step });
  }

  studioFields(s) {
    s.bindings = [];
    function bind(obj, field, mode, fn) {
      return ' data-bind="' + (s.bindings.push({ obj, field, mode, fn }) - 1) + '"';
    }
    const input = (title, obj, key, type = "text", hint = "", maxLength = 0) =>
      "<label>" +
      esc(title) +
      '<input type="' +
      type +
      '" value="' +
      esc(obj[key] ?? "") +
      '" placeholder="' +
      esc(hint) +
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
        esc(title) +
        "<select" +
        bind(obj, key, "select") +
        ">" +
        (empty ? '<option value="">None</option>' : "") +
        join(
          values,
          ([k, v]) =>
            '<option value="' +
            esc(k) +
            '" ' +
            (obj[key] === k ? "selected" : "") +
            ">" +
            esc(v) +
            "</option>",
        ) +
        "</select></label>"
      );
    };
    const tick = (title, on, fn) =>
      '<label class="studio-choice"><input type="checkbox" ' +
      (on ? "checked" : "") +
      bind(null, null, "check", fn) +
      ">" +
      esc(title) +
      "</label>";
    const many = (label, items, opts) =>
      section(label) +
      join(Object.entries(opts), ([id, name]) =>
        tick(name, items.includes(id), (on) => {
          if (on && !items.includes(id)) items.push(id);
          else if (!on) items.splice(items.indexOf(id), 1);
        }),
      );
    const choices = (domain, area, kind) =>
      Object.fromEntries(
        Object.entries(s.entities)
          .filter(
            ([id, e]) =>
              id.startsWith(domain + ".") &&
              (!area || e.area === area) &&
              (!kind || e.kind === kind) &&
              !e.reason,
          )
          .map(([id, e]) => [id, e.name + " · " + (s.areas[e.area] || domain)]),
      );
    return { input, pick, tick, many, choices };
  }
  studioChange(x) {
    const s = this.studio,
      b = s?.bindings?.[x.dataset.bind];
    if (!b || !this.d?.admin || s.busy || this.stack.at(-1)?.[0] !== "studio") return;
    if (b.obj === s && b.field === "weather" && s.weather !== x.value) {
      // An override belongs to its source. Never silently move it to another.
      s.weather = x.value;
      s.weatherLocation = "";
      s.review = null;
      return this.draw(true);
    }
    if (b.fn) b.fn(x.checked);
    else if (b.mode === "number" && x.value === "") delete b.obj[b.field];
    else b.obj[b.field] = b.mode === "number" ? Number(x.value) : x.value;
    s.review = null;
  }
  studioLights(p) {
    return [...(p?.lights || []), ...Object.values(p?.zones || {}).flat()];
  }
  studioMembers(p) {
    const av = p?.av;
    return new Set(
      [
        ...this.studioLights(p).map((l) => l.entity),
        p?.fan,
        ...Object.values(p?.sensors || {}),
        ...["tv", "apple", "appleRemote", "google", "googleRemote", "cast"].map((k) => av?.[k]),
        av?.soundbar?.player,
        av?.soundbar?.remote,
      ].filter(Boolean),
    );
  }
  studioCheck(s) {
    const rooms = new Map(Object.entries(s.areas).map(([id, name]) => [id, { name, rows: [] }]));
    rooms.set("", { name: "No assigned area", rows: [] });
    const membership = new Map(),
      labels = new Map();
    for (const p of Object.values(s.scenes))
      for (const id of this.studioMembers(p)) {
        if (!membership.has(id)) membership.set(id, []);
        membership.get(id).push(p.title);
      }
    const entries = Object.entries(s.entities);
    let attention = 0,
      newCount = 0;
    for (const [id, v] of entries) {
      const area = rooms.has(v.area) ? v.area : "";
      const duplicate = JSON.stringify([area, v.name.trim().toLowerCase()]);
      labels.set(duplicate, (labels.get(duplicate) || 0) + 1);
      const gained = !v.reason && s.previousCheck && !s.previousCheck.has(id);
      if (gained) newCount++;
      if (v.reason) attention++;
      rooms.get(area).rows.push({ id, v, gained, duplicate });
    }
    let html =
      help(
        entries.length -
          attention +
          " eligible · " +
          attention +
          " need review" +
          (s.previousCheck ? " · " + newCount + " newly eligible" : ""),
      ) +
      help(
        "Home Check shows devices this administrator can read. An entity’s own area takes priority over its device’s area. Scene membership is separate.",
      ) +
      '<details data-run="check-guidance"><summary>How devices qualify</summary>' +
      help(
        "In Home Assistant, open Settings → Devices & services → Entities. Check the area, visibility, permissions and connection. A light group appears once in place of its members. Hidden, disabled and excluded controls stay out of the inventory.",
      ) +
      help(
        "Lights and fans qualify automatically. Apply the " +
          (this.d.label || "Ensemble") +
          " label to each outlet or dedicated running sensor individually. A powered outlet alone does not show that an appliance is running.",
      ) +
      help(
        "Ensemble Exclude and configured exclusions take priority. Check identical names in the same area. A matching name alone does not prove two entries are the same device.",
      ) +
      "</details>";
    for (const [area, { name, rows }] of rooms) {
      if (!rows.length) continue;
      const blocked = rows.filter(({ v }) => v.reason).length;
      html +=
        '<details data-run="area-' +
        esc(area) +
        '"><summary>' +
        esc(name) +
        " · " +
        rows.length +
        (blocked ? " · " + blocked + " to review" : "") +
        "</summary>" +
        list(
          join(rows, ({ id, v, gained, duplicate }) => {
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
            const note = [cap(v.kind), v.reason || (gained ? "Newly eligible" : "Eligible")];
            if (membership.has(id)) note.push("Used by " + membership.get(id).join(", "));
            if (labels.get(duplicate) > 1)
              note.push("Same name in this area · check in Home Assistant");
            if (this.d.applianceOutlets?.[id]) note.push("Counted once while its appliance runs");
            return line(icon, v.name, note.join(" · "));
          }),
        ) +
        "</details>";
    }
    return html;
  }
  studioChanges(s, key, next) {
    const before = this.studioMembers(s.original[key]);
    const after = this.studioMembers(next);
    const named = (id) => {
      const device = s.entities[id];
      return device
        ? [device.name, s.areas[device.area]].filter(Boolean).join(" · ")
        : "Unavailable " + cap(id.split(".")[0]);
    };
    const changed = (label, from, to) => {
      const names = [...from].filter((id) => !to.has(id)).map(named);
      return names.length ? help(label + " · " + names.join(", ")) : "";
    };
    return changed("Added", after, before) + changed("Removed", before, after);
  }
  studioPreview(s, key, p) {
    const lights = this.studioLights(p);
    const member = this.studioMembers(p);
    const zones = Object.keys(p.zones || {});
    const associated = (area) => s.areas[area] || area;
    const peers = Object.entries(s.scenes).filter(([id]) => id !== key);
    const warnings = [];
    const shared = new Set();
    const styleKey = this.d.order.find((k) => this.d.pages[k].background === p.background);
    const uploaded = s.pictures[p.background];
    const mime = { jpg: "jpeg", png: "png", webp: "webp" }[p.background?.split(".").pop()];
    const photo =
      uploaded && mime
        ? '<img alt="" src="data:image/' + mime + ";base64," + esc(uploaded) + '">'
        : "";
    const background =
      styleKey && /^[a-z][a-z0-9_]*$/.test(styleKey)
        ? ' style="background-image:var(--' + styleKey + '-photo)"'
        : "";
    const lightSet = new Set(lights.map((l) => l.entity));
    const others = Object.entries(s.entities).filter(
      ([id, v]) =>
        id.startsWith("light.") && p.areas.includes(v.area) && !v.reason && !lightSet.has(id),
    );
    for (const [, peer] of peers) {
      const ids = this.studioMembers(peer);
      if ([...member].some((id) => ids.has(id))) shared.add(peer.title);
      for (const source of this.studioLights(peer)) {
        const light = lights.find((l) => l.entity === source.entity);
        if (light && (light.min !== source.min || light.max !== source.max))
          warnings.push(
            (light.name || s.entities[light.entity]?.name || "Light") +
              " · Check shared dimming limits in " +
              peer.title,
          );
      }
    }
    const tile = (icon, label, status = "", active = false) =>
      '<span class="studio-tile' +
      (active ? " active" : "") +
      (icon === "tv" || icon === "layers" ? " full" : "") +
      '">' +
      I(icon, 24) +
      txt(label, status) +
      "</span>";
    const visible = lights.filter((l) => s.entities[l.entity] && !s.entities[l.entity].reason);
    const on = visible.filter((l) => this.state(l.entity) === "on").length;
    const available = (id) => s.entities[id] && !s.entities[id].reason;
    const readings = this.facts({
      readings: Object.fromEntries(
        Object.entries(p.sensors || {}).filter(([, id]) => available(id)),
      ),
    });
    const current = this.d.pages[key]?.av;
    const playing =
      p.av && current && ["tv", "google", "apple", "cast"].every((k) => current[k] === p.av[k])
        ? this.media(key)
        : null;
    let html =
      '<section class="studio-preview"><div class="studio-house"' +
      background +
      ">" +
      photo +
      '<div class="studio-name">' +
      I(p.icon, 24) +
      "<h3>" +
      esc(p.title) +
      "</h3></div>" +
      help(p.areas.map(associated).join(" · ")) +
      (readings ? '<div class="studio-climate">' + readings + "</div>" : "") +
      (playing?.dest && playing.title && !playing.pending
        ? '<div class="studio-song">' + I("wave", 22) + txt(playing.title, playing.name) + "</div>"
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
      (p.fan
        ? tile(
            "fan",
            "Fan",
            available(p.fan) ? cap(this.state(p.fan)) : "Unavailable",
            available(p.fan) && this.state(p.fan) === "on",
          )
        : "") +
      (p.controls?.includes("equipment") ? tile("layers", "Equipment") : "") +
      (p.av ? tile("tv", "Entertainment", playing?.status || "", !!playing?.dest) : "") +
      "</div>" +
      (p.nearby?.length ? help("Nearby · " + p.nearby.map(associated).join(" · ")) : "") +
      "</div>";
    if (!photo && !background) html += help("Photo preview unavailable.");
    html += this.studioChanges(s, key, p);
    if (shared.size) html += help("Shared with " + [...shared].join(", "));
    if (others.length)
      html += help("Other lights in All Rooms · " + others.map(([, v]) => v.name).join(", "));
    if (warnings.length) html += join(warnings, help);
    if (lights.length || p.fan)
      html +=
        '<details data-run="controls-' +
        esc(key) +
        '"><summary>Scene controls · ' +
        (lights.length + Number(!!p.fan)) +
        "</summary>" +
        list(
          join(lights, (l) => {
            const info = s.entities[l.entity];
            const zone = zones.find((k) => p.zones[k].includes(l));
            const limits =
              l.min != null || l.max != null ? (l.min ?? 0) + "–" + (l.max ?? 100) + "%" : "";
            return line(
              this.d.devices[l.entity]?.nativeIcon || "bulb",
              l.name || info?.name || "Light",
              [zone, info ? info.reason : "Unavailable", limits, l.default ?? "Native recall"]
                .filter((x) => x || x === 0)
                .join(" · "),
            );
          }) +
            (p.fan
              ? line("fan", s.entities[p.fan]?.name || "Fan", s.entities[p.fan]?.reason || "")
              : ""),
        ) +
        "</details>";
    if (p.av) {
      const ports = Object.entries(p.av.ports || {}).map(
        ([k, v]) => (p.av.inputs?.[k]?.name || sources[k] || "Input") + " · " + v,
      );
      const disconnected = ["tv", "apple", "google", "appleRemote", "googleRemote", "cast"].filter(
        (k) => p.av[k] && !available(p.av[k]),
      );
      if (ports.length) html += help(ports.join("  /  "));
      if (disconnected.length)
        html += help(
          "Check availability · " +
            disconnected.map((k) => cap(k.replace("Remote", " Remote"))).join(", "),
        );
      if (p.av.adapter === "lg" && ports.length)
        html +=
          '<details data-run="practice-input"><summary>Practice a failed input change</summary>' +
          help("Simulation only. No commands are sent to the TV.") +
          '<p role="status">' +
          (s.practiceRetry
            ? "Simulated retry complete. Confirm the TV is showing the selected input before continuing."
            : "The TV did not confirm the input. Check the source name and connection, then retry.") +
          "</p>" +
          B("studio:retry", s.practiceRetry ? "Repeat simulation" : "Retry in preview", "wide") +
          "</details>";
      else if (p.av.adapter === "player") html += help("Choose the input manually on the TV.");
    }
    return html + "</section>";
  }
  studioView() {
    const s = this.studio;
    if (!s) return ["Home Studio", help("Checking the home…")];
    const { input, pick, tick, choices, many } = this.studioFields(s);
    const btn = (action, title, primary = false) =>
      B("studio:" + action, esc(title), primary ? "wide studio-primary" : "wide", title, !!s.busy);
    const entries = Object.entries(s.entities),
      e = s.edit;
    const names = Object.fromEntries(s.order.map((id) => [id, s.scenes[id].title]));
    let html = this.options?.preview
      ? help("Offline practice · Changes stay in this preview.")
      : "";
    if (s.notice) html += '<p role="status">' + esc(s.notice) + "</p>";
    const automatic = s.entities[s.weather]?.weatherArea || "Home forecast";
    const weatherFields = () =>
      pick("Weather source", s, "weather", choices("weather"), !s.weatherOnly) +
      (s.weather
        ? input("Location label", s, "weatherLocation", "text", automatic, 80) +
          help("The label changes only what you see. Changing the source resets the label.") +
          btn("autoWeather", "Use automatic location · " + automatic)
        : "");
    const location = s.weatherLocation?.trim() || "Automatic · " + automatic;
    let title = "Home Studio";
    if (s.weatherOnly) {
      if (s.step === 7) {
        title = "Review weather";
        html +=
          section("Weather source") +
          help(s.entities[s.weather]?.name || "Current source") +
          section("Location label") +
          help(location) +
          (this.options?.preview
            ? ""
            : help("This changes Weather for everyone. A verified restore point is saved first.")) +
          btn("save", this.options?.preview ? "Apply in preview" : "Save weather settings", true) +
          btn("home", "Keep editing");
      } else {
        title = "Weather settings";
        html += weatherFields() + btn("review", "Review changes", true);
      }
    } else if (!s.step) {
      html +=
        section("Scene order") +
        help(
          "Each scene is a page. It can include one or more Home Assistant areas. All Rooms stays organized by area.",
        ) +
        join(
          s.order,
          (id, i) =>
            '<div class="studio-scene">' +
            B(
              "studio:edit:" + id,
              esc(names[id]) + (s.drafts.has(id) ? " · Draft" : ""),
              "task",
              "Edit scene · " + names[id],
            ) +
            B("studio:up:" + id, I("up", 18), "task", "Move earlier", i === 0) +
            B("studio:down:" + id, I("down", 18), "task", "Move later", i === s.order.length - 1) +
            B(
              "studio:remove:" + id,
              I("close", 16),
              "task",
              "Remove from swipe order",
              s.order.length === 1,
            ) +
            "</div>",
        ) +
        btn("new", s.drafts.has(undefined) ? "Resume new scene" : "Add scene", true) +
        btn("check", "Home Check");
      if (!s.order.length)
        html += help(
          "First, assign an area and one light or fan in Home Assistant. Run Home Check, then choose Add scene. Your existing dashboards stay available.",
        );
      if (s.order.length) {
        html +=
          section("Home settings") +
          pick("Home scene", s, "home", names, false) +
          input("Resume after minutes · 0 returns home, −1 always resumes", s, "resume", "number") +
          weatherFields() +
          section("Administrator-only apps");
        for (const [group, items] of Object.entries(s.apps?.groups || {})) {
          if (group === "Management") continue;
          items.forEach((item, i) => {
            const key = group + "/" + i;
            if (!["setup", "active"].includes(item.sheet))
              html += tick(
                item.name,
                s.appAccess[key] ?? item.admin,
                (on) => (s.appAccess[key] = on),
              );
          });
        }
        html += btn("review", "Review home changes", true);
      }
      html += btn("backups", "Backups and recovery");
    } else if (s.step === 6) {
      title = "Home Check";
      html +=
        help(
          "Read-only. Correct assignments in Home Assistant, then check again. Floors, photos, Recorder and entertainment are optional.",
        ) + btn("refresh", "Check again");
      html += this.studioCheck(s);
      html += btn("home", "Return to Home Studio");
    } else if (s.step === 7) {
      title = "Review home changes";
      html +=
        help(
          this.options?.preview
            ? "Review the simulated changes. No profile or backup will be written."
            : "This updates the home profile for all users. Household access follows HA permissions. Verify shared controls, app access and backgrounds before applying.",
        ) +
        section("Scene order") +
        list(
          join(s.order, (id) =>
            line(
              "house",
              s.scenes[id].title,
              (id === s.home ? "Home · " : "") +
                s.scenes[id].areas.map((k) => s.areas[k] || k).join(" · "),
            ),
          ),
        ) +
        join([...new Set([...s.order, ...Object.keys(s.original)])], (key) => {
          const p = s.scenes[key];
          const changes = this.studioChanges(s, key, p);
          const flag = !p
            ? "Deactivated"
            : !s.original[key]
              ? "Added scene"
              : (
                    this.options?.preview
                      ? JSON.stringify(p) !== JSON.stringify(s.original[key])
                      : s.review?.changes?.includes(key)
                  )
                ? "Updated"
                : "";
          return flag || changes
            ? section((p || s.original[key]).title + " · " + (flag || "Updated")) + changes
            : "";
        }) +
        section("Home settings") +
        help(
          [
            "Resume · " +
              (s.resume === -1 ? "Always" : s.resume === 0 ? "Home" : s.resume + " min"),
            "Weather · " + (s.weather ? s.entities[s.weather]?.name || "Configured" : "None"),
          ].join("  /  "),
        ) +
        (s.weather ? help("Weather location · " + location) : "") +
        join(Object.entries(s.appAccess), ([key, on]) => {
          const group = key.slice(0, key.lastIndexOf("/")),
            index = key.slice(key.lastIndexOf("/") + 1);
          const app = s.apps?.groups?.[group]?.[index];
          return app && !!app.admin !== on
            ? help(
                app.name +
                  " · " +
                  (on ? "Administrators only" : "Household access subject to permissions"),
              )
            : "";
        }) +
        help(
          this.options?.preview
            ? "No equipment commands are sent."
            : "Removed scenes become inactive. A verified restore point is saved first. No equipment commands are sent.",
        ) +
        btn("save", this.options?.preview ? "Finish practice" : "Apply reviewed profile", true) +
        btn("home", "Keep editing");
    } else {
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
      const g = guide[s.step];
      title = g[0];
      html +=
        help(
          "Step " +
            s.step +
            " of 5" +
            (e.key ? " · Edit scene · " + (e.title || e.base.title) : " · Add scene"),
        ) +
        join(
          ["In Ensemble", "In Home Assistant", "Ready when"],
          (x, i) => "<p><strong>" + x + "</strong>" + esc(g[i + 1]) + "</p>",
        );
      if (s.step === 1) {
        html += many("Home Assistant areas", e.areas, s.areas);
        if (!e.key)
          html += tick("Create one scene per selected area", e.batch, (on) => (e.batch = on));
      } else if (s.step === 2) {
        html +=
          input(e.batch ? "Optional name prefix" : "Scene name", e, "title") +
          pick(
            "Primary area",
            e,
            "primary",
            Object.fromEntries(e.areas.map((a) => [a, s.areas[a]])),
            false,
          ) +
          pick(
            "Icon",
            e,
            "icon",
            Object.fromEntries(
              [
                "house",
                "sofa",
                "tv",
                "suite",
                "clapper",
                "game",
                "bulb",
                "tree",
                "dine",
                "layers",
              ].map((k) => [k, cap(k)]),
            ),
            false,
          ) +
          pick(
            "Background",
            e,
            "background",
            Object.fromEntries(s.photos.map((x) => [x, x])),
            false,
          ) +
          '<label>Add a local photo<input type="file" accept="image/jpeg,image/png,image/webp" id="studioPhoto"></label>' +
          many("Nearby", e.nearby, s.areas);
      } else if (s.step === 3) {
        html +=
          section("Lights") +
          help(
            "Scene controls are shortcuts. All Rooms follows area discovery and Home Assistant permissions. Removing a shortcut does not revoke access.",
          );
        for (const [id, row] of Object.entries(e.lights)) {
          if (!s.entities[id])
            html += tick(
              (row.name || "Light") + " · Missing assignment · clear to remove",
              true,
              (on) => {
                if (!on) delete e.lights[id];
                this.draw(true);
              },
            );
        }
        for (const [id, v] of entries.filter(
          ([id, v]) => id.startsWith("light.") && (e.areas.includes(v.area) || e.lights[id]),
        )) {
          const row = e.lights[id];
          if (v.reason && !row) {
            html += help(v.name + " · " + v.reason);
            continue;
          }
          html += tick(
            v.name + " · " + (s.areas[v.area] || "No area") + (v.reason ? " · " + v.reason : ""),
            !!row,
            (on) => {
              if (on) e.lights[id] = { entity: id, zone: "" };
              else delete e.lights[id];
              this.draw(true);
            },
          );
          if (row)
            html +=
              '<details data-run="' +
              esc(id) +
              '"><summary>Zone, label, presets and limits</summary>' +
              input("Zone", row, "zone") +
              input("Display name", row, "name", "text", v.name) +
              '<div class="date-pair">' +
              join(["min", "max", "default", "calm", "movie", "focus"], (f) =>
                input(
                  cap(f),
                  row,
                  f,
                  ["min", "max"].includes(f) ? "number" : "text",
                  "1–100, on, off, keep",
                ),
              ) +
              "</div></details>";
        }
        if (e.batch) {
          e.fans ??= {};
          for (const area of e.areas)
            html += pick("Fan · " + s.areas[area], e.fans, area, choices("fan", area));
        } else html += pick("Fan shortcut", e, "fan", choices("fan", e.areas[0]));
        html += tick("Equipment shortcut", e.equipment, (on) => (e.equipment = on));
        if (!e.batch)
          for (const metric of ["temperature", "humidity", "illuminance"])
            html += pick("Preferred " + metric, e.sensors, metric, choices("sensor", null, metric));
      } else if (s.step === 4) {
        if (e.batch) html += help("Add entertainment individually after creating the scenes.");
        else if (!e.av) html += btn("av", "Set up entertainment");
        else {
          const a = e.av;
          html += pick(
            "TV control",
            a,
            "adapter",
            { lg: "Automatic input selection · LG", player: "Manual input selection" },
            false,
          );
          for (const id of ["tv", "apple", "appleRemote", "google", "googleRemote", "cast"])
            html += pick(
              { tv: "TV", appleRemote: "Apple TV Remote", googleRemote: "Google TV Remote" }[id] ||
                sources[id],
              a,
              id,
              choices(id.endsWith("Remote") ? "remote" : "media_player"),
            );
          html +=
            pick(
              "Preferred player",
              e,
              "preferred",
              { apple: "Apple TV", google: "Google TV" },
              false,
            ) + tick("Allow waking players", a.wakePlayers, (on) => (a.wakePlayers = on));
          if (!a.soundbar?.remote) {
            const audio = choices("media_player");
            for (const id of [a.tv, a.apple, a.google, a.cast]) delete audio[id];
            html +=
              pick("Audio player", e, "audio", { "": "TV when supported", ...audio }, false) +
              help("Use the mapped TV or choose a separate soundbar or receiver.");
          } else html += help("Audio uses the infrared remote configured in this scene.");
          html += section("Automatic TV inputs");
          for (const src of ["apple", "google", "live"])
            html += input(
              sources[src] + " source",
              a.ports,
              src,
              "text",
              src === "live" ? "Live TV" : "HDMI1",
            );
          for (const [key, v] of Object.entries(a.inputs))
            html +=
              input("Input name", v, "name") +
              input("Source", a.ports, key) +
              tick("Protect this input", v.protect, (on) => (v.protect = on)) +
              btn("deleteInput:" + key, "Remove input");
          html += btn("addInput", "Add named HDMI input") + section("Live TV");
          a.channels.forEach((ch, i) => {
            html +=
              input("Channel", ch, "number", "text", "2-1") +
              input("Name", ch, "name") +
              btn("dropStation:" + i, "Remove channel");
          });
          html +=
            btn("addStation", "Add channel") +
            many(
              "Google TV apps",
              a.googleApps,
              Object.fromEntries(Object.entries(s.catalog).map(([k, v]) => [k, v[0]])),
            ) +
            '<details data-run="catalog"><summary>App catalog</summary>' +
            join(
              Object.values(s.catalog),
              (v) =>
                input("App name", v, 0) +
                input("Apple source", v, 1) +
                input("Android app ID", v, 2),
            ) +
            btn("addApp", "Add app") +
            "</details>" +
            btn("noAV", "Remove entertainment");
        }
      } else {
        html +=
          section("Household preview") +
          help(
            "Read-only layout with current device states. Actual visibility depends on each person’s Home Assistant permissions.",
          ) +
          join(this.sceneDrafts(s), ([key, p]) => this.studioPreview(s, key, p));
        html += help(
          "Preview only. Other visible devices remain available in All Rooms. Removing a shortcut does not revoke access.",
        );
      }
      html +=
        btn("next", s.step === 5 ? "Review changes" : "Continue", true) +
        btn("previous", s.step === 1 ? "Cancel" : "Previous") +
        btn("refresh", "Check again");
    }
    return [
      title,
      '<div class="studio-form">' +
        (s.error ? '<p role="alert">' + esc(s.error) + "</p>" : "") +
        html +
        "</div>",
    ];
  }

  sceneDrafts(s) {
    const e = s.edit;
    return (e.batch ? e.areas.map((a) => [a]) : [e.areas]).map((areas, index) => {
      const p = structuredClone(e.base);
      p.title = e.batch ? [e.title, s.areas[areas[0]]].filter(Boolean).join(" ") : e.title.trim();
      const slug = p.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 44);
      const key = e.key || "scene_" + (slug || "home") + "_" + (index + 1);
      if (!e.key && Object.hasOwn(s.scenes, key)) throw Error("That scene name is already in use.");
      Object.assign(p, { areas, background: e.background, nearby: e.nearby, icon: e.icon });
      const zones = Object.create(null);
      delete p.lights;
      delete p.zones;
      const rows = Object.values(e.lights).filter(
        (v) => !e.batch || areas.includes(s.entities[v.entity]?.area),
      );
      const grouped = rows.some((x) => x.zone);
      for (const { zone, ...row } of rows) {
        for (const k of ["default", "movie", "calm", "focus", "name"]) {
          if (row[k] === "") delete row[k];
          if (k !== "name" && typeof row[k] === "string" && /^\d+$/.test(row[k]))
            row[k] = Number(row[k]);
        }
        (zones[zone || "Lighting"] ??= []).push(row);
      }
      if (grouped) p.zones = zones;
      else if (rows.length) p.lights = zones.Lighting;
      const fan = e.batch ? e.fans?.[areas[0]] : e.fan;
      if (fan) p.fan = fan;
      else delete p.fan;
      p.controls = [
        ...(rows.length ? ["lights"] : []),
        ...(fan ? ["fan"] : []),
        ...(e.equipment ? ["equipment"] : []),
      ];
      if (!rows.length && !fan && !e.av)
        throw Error("Choose a light or fan in " + s.areas[areas[0]] + ".");
      p.sensors = Object.fromEntries(Object.entries(e.sensors).filter(([, id]) => id));
      if (e.av) {
        const a = structuredClone(e.av);
        for (const k of ["tv", "apple", "appleRemote", "google", "googleRemote", "cast"])
          if (!a[k]) delete a[k];
        a.preferred = ["apple", "google"]
          .filter((x) => a[x])
          .sort((x, y) => Number(y === e.preferred) - Number(x === e.preferred));
        a.ports = Object.fromEntries(Object.entries(a.ports).filter(([, v]) => v));
        if (!a.soundbar?.remote) {
          if (e.audio) a.soundbar = { player: e.audio };
          else delete a.soundbar;
        }
        if (
          new Set(Object.values(a.ports).map((v) => v.trim().toLowerCase())).size !==
          Object.keys(a.ports).length
        )
          throw Error("Choose a different port for each input.");
        p.av = a;
      } else delete p.av;
      return [key, p];
    });
  }
  async studioAction(action, key) {
    if (!this.d?.admin || this.studio?.busy) return;
    const epoch = this.epoch;
    const origin = this.stack.at(-1);
    if (["open", "scene", "fixLighting", "fixAudio", "weather"].includes(action)) {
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
        this.studioEdit(draft, key);
        if (action === "fixLighting") draft.step = 3;
        if (action === "fixAudio") draft.step = 4;
      }
      this.studio = draft;
      return this.open(["studio"]);
    }
    const s = this.studio;
    if (!s || origin?.[0] !== "studio") return;
    if (action !== "save") s.review = null;
    const e = s.edit;
    s.error = "";
    s.notice = "";
    const review = async () => {
      const {
        scenes,
        revision,
        digest,
        order,
        home,
        weather,
        appAccess,
        resume,
        pictures,
        catalog,
      } = s;
      const base = {
        revision,
        digest,
        weather,
        weather_location: weather ? s.weatherLocation.trim() : "",
      };
      s.payload = s.weatherOnly
        ? { ...base, weather_only: true }
        : structuredClone({ ...base, scenes, order, home, appAccess, resume, pictures, catalog });
      s.busy = true;
      const review = this.options?.preview
        ? { changes: order }
        : await this.studioRequest("-review", s.payload);
      if (
        this.epoch !== epoch ||
        this.studio !== s ||
        !this.d?.admin ||
        this.stack.at(-1) !== origin
      )
        return;
      s.review = review;
      s.step = 7;
    };
    try {
      switch (action) {
        case "autoWeather":
          s.weatherLocation = "";
          return this.draw(true);
        case "home":
          s.step = 0;
          break;
        case "check":
          s.step = 6;
          break;
        case "backups":
          return this.profileAction("open");
        case "new":
          this.studioEdit(s);
          break;
        case "edit":
          this.studioEdit(s, key);
          break;
        case "up":
        case "down": {
          const i = s.order.indexOf(key),
            j = i + (action === "up" ? -1 : 1);
          if (i >= 0 && j >= 0 && j < s.order.length)
            [s.order[i], s.order[j]] = [s.order[j], s.order[i]];
          break;
        }
        case "remove":
          if (s.order.length > 1) {
            s.drafts.delete(key);
            delete s.scenes[key];
            s.order = s.order.filter((k) => k !== key);
            if (s.home === key) s.home = s.order[0];
          }
          break;
        case "retry":
          if (s.step === 5 && e?.av) s.practiceRetry = !s.practiceRetry;
          break;
        case "refresh": {
          const current = this.options?.preview
            ? this.practiceHome()
            : await this.studioRequest("");
          if (s.digest !== current.digest || s.revision !== current.revision)
            throw Error("Profile changed. Reopen Home Studio.");
          if (this.studio !== s || this.epoch !== epoch || !this.d?.admin) return;
          s.previousCheck = new Set(Object.keys(s.entities).filter((id) => !s.entities[id].reason));
          s.entities = current.entities;
          s.areas = current.areas;
          s.notice = "Home checked · choices preserved";
          break;
        }
        case "av":
          e.av = { adapter: "player", ports: {}, channels: [], inputs: {}, googleApps: [] };
          e.preferred = "apple";
          break;
        case "noAV":
          e.av = null;
          break;
        case "addStation":
          e.av.channels.push({ name: "", number: "" });
          break;
        case "dropStation":
          e.av.channels.splice(+key, 1);
          break;
        case "addApp":
          s.catalog["app_" + Date.now()] = ["", "", ""];
          break;
        case "deleteInput":
          delete e.av.inputs[key];
          delete e.av.ports[key];
          break;
        case "addInput": {
          let n = 1;
          while (Object.values(e.av.ports).includes("HDMI" + n)) n++;
          const source = "input_" + Date.now();
          e.av.inputs[source] = { name: "Console", icon: "game", protect: true };
          e.av.ports[source] = "HDMI" + n;
          break;
        }
        case "previous":
          if (s.step === 1) s.drafts.delete(e.key);
          s.step--;
          break;
        case "next":
          if (s.step === 1) {
            if (!e.areas.length) throw Error("Choose at least one area.");
            e.primary = e.areas[0];
            if (!e.title && !e.batch) e.title = s.areas[e.primary];
          }
          if (s.step === 2) {
            if (!e.title.trim() && !e.batch) throw Error("Give the scene a name.");
            e.areas = [e.primary, ...e.areas.filter((a) => a !== e.primary)];
            if (!e.key && !e.initialized) {
              for (const [id, v] of Object.entries(s.entities))
                if (e.areas.includes(v.area) && id.startsWith("light.") && !v.reason)
                  e.lights[id] = { entity: id, zone: "" };
              e.initialized = true;
            }
          }
          if (s.step === 4) {
            s.practiceRetry = false;
            this.sceneDrafts(s);
          }
          if (s.step === 5) {
            const rows = this.sceneDrafts(s);
            for (const [id, p] of rows) {
              if (!s.order.includes(id)) s.order.push(id);
              s.scenes[id] = p;
            }
            s.drafts.delete(e.key);
            e.key = rows[0][0];
            if (!s.scenes[s.home]) s.home = s.order[0];
            s.step = 0;
            await review();
          } else s.step++;
          break;
        case "review":
          await review();
          break;
        case "save":
          if (!s.review || s.step !== 7 || !s.payload || !this.d?.admin) return;
          s.busy = true;
          if (this.options?.preview) {
            const { weather, weather_location } = s.payload;
            if (weather !== this.d.weather || weather_location !== (this.d.weatherLocation || "")) {
              this.h.practiceWeather?.(weather, weather_location);
              await this.sync();
            }
            if (!s.weatherOnly) {
              s.step = 0;
              s.notice = "Practice complete · no profile written";
              break;
            }
            if (this.studio !== s || this.stack.at(-1) !== origin) return;
            this.studio = s.previous;
            this.stack.pop();
            await this.open(["weather"]);
            this.say("Weather updated in this preview");
            return;
          }
          await this.studioRequest("-apply", s.payload, s.review.token);
          if (this.studio === s && this.stack.at(-1) === origin) {
            this.hide();
            const synced = await this.sync();
            if (
              synced &&
              s.weatherOnly &&
              this.d?.weather &&
              !this.stack.length &&
              this.epoch === epoch
            )
              await this.open(["weather"]);
            this.say("Profile saved · backup verified");
          }
          return;
      }
    } catch (err) {
      s.error = err.message || "Check your configuration.";
      if (s.step === 7) s.step = 0;
    } finally {
      s.busy = false;
    }
    if (this.studio === s && this.stack.at(-1)?.[0] === "studio")
      this.draw(action === "refresh" || action === "retry");
  }
}
