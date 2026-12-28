/*
 * Rehearsal owns only a sheet. Never pass a candidate to the live dashboard,
 * Studio draft, preference store or device handlers. Button arguments are
 * positions in this projection, never household identifiers.
 */
class Rehearsal {
  /** The installer already added the integration. Start here without a scan. */
  rehearsalWelcome() {
    return (
      '<div class="rh-welcome">' +
      '<strong>See your home in Ensemble</strong>' +
      "<p>Rehearsal checks your rooms and devices locally. Try a dashboard without switching anything on or changing your setup.</p>" +
      renderButton("rehearsal:fresh", "Get started " + renderIcon("next", 18), "wide") +
      "<small>Other ways to set up · live tools</small>" +
      list(
        line("layers", "Import existing profile", "Open Profile Management", "profile:open") +
        line("house", "Set up manually", "Open Home Studio", "studio:open") +
        line("backstage", "Backstage", "Diagnostics and settings", "setup"),
      ) +
      "</div>"
    );
  }

  /** The public, offline demonstration never offers a live home scan. */
  rehearsalLink() {
    return this.options?.preview || !this.d.admin
      ? ""
      : line("layers", "Rehearsal", "Review this home or try a fresh setup", "rehearsal:open");
  }

  /** A single local read per explicit start or recheck. Ignore late replies. */
  async rehearsalScan(panel, mode) {
    const p = panel.pilot, epoch = this.epoch;
    p.mode = mode;
    p.view = "loading";
    p.data = null;
    p.on.clear();
    this.draw();
    const current = () =>
      this.stack.at(-1) === panel && this.epoch === epoch && this.d?.admin;
    try {
      const response = await this.h.fetchWithAuth("/api/ensemble/profile/rehearsal?mode=" + mode, {
        method: "GET",
        cache: "no-store",
      });
      if (!current()) return;
      if (response.status === 401 || response.status === 403) return this.hide();
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!current()) return;
      if (data.mode !== mode || data.revision !== this.d.revision) throw new Error();
      const valid = new Set(data.rooms.flatMap(r => r.controls.map(c => this.rehearsalKey(c))));
      p.picks = new Set([...p.picks].filter(k => valid.has(k)));
      p.data = data;
      p.view = "home";
      p.active = 0;
      p.checked = (p.checked || 0) + 1;
    } catch {
      if (!current()) return;
      p.data = null;
      p.view = "error";
    }
    this.draw();
  }

  /** Moving a control or changing group membership invalidates a choice. */
  rehearsalKey(c) {
    return JSON.stringify([c.area, c.key, c.kind, c.group || ""]);
  }

  /** A proposed scene needs a light, fan or display. Switches stay in All Rooms. */
  rehearsalModel(p) {
    const { rooms, saved } = p.data;
    const picked = c => p.picks.has(this.rehearsalKey(c));
    const areas = rooms.map((r, index) => {
      const controls = [], checks = [], directory = [];
      for (const [i, c] of r.controls.entries()) {
        if (c.group) checks.push({ i, c, group: true, selected: picked(c) });
        if (c.group && !picked(c)) continue;
        directory.push(c);
        if (c.kind === "light") controls.push(c);
      }
      for (const kind of ["fan", "tv"]) {
        const items = directory.filter(c => c.kind === kind);
        const primary = items.length === 1 ? items[0] : items.find(picked);
        if (primary) controls.push(primary);
        if (items.length > 1) {
          for (const c of items)
            checks.push({ i: r.controls.indexOf(c), c, selected: c === primary, primary });
        }
      }
      return { ...r, index, controls, directory, checks };
    });
    let pages;
    if (p.mode === "current") {
      const all = new Map(rooms.flatMap(r => r.controls.map(c => [c.key, c])));
      pages = saved.map(s => ({
        ...s,
        controls: s.controls.map(k => all.get(k)).filter(Boolean),
        why: "Saved scene",
        available: areas.filter(r => s.areas.includes(r.area)).flatMap(r =>
          r.directory.filter(c => c.kind !== "switch" && !s.controls.includes(c.key) &&
            (c.kind === "light" || r.area === s.area))),
      }));
    } else {
      const viable = areas.filter(r => r.controls.length);
      const recommended = viable.filter(r => r.score >= 15 || r.controls.some(picked));
      // Useful rooms with unfamiliar names can qualify without an English name bonus.
      const ordinary = viable.filter(r => !r.utility && r.controls.length >= 2);
      const defaults = recommended.length ? recommended : ordinary.length ? ordinary : viable.slice(0, 1);
      const included = p.order?.map(id => viable.find(r => r.area === id)).filter(Boolean);
      pages = included?.length ? included : defaults.slice(0, 4);
    }
    return { areas, pages, picked };
  }

  /** Only practice buttons can mutate this sheet's temporary selections. */
  async rehearsalAction(action, index, item) {
    if (this.options?.preview || !this.d.admin) return;
    let panel = this.stack.at(-1);
    if (panel?.[0] !== "rehearsal") {
      if (!["open", "fresh"].includes(action)) return;
      panel = ["rehearsal"];
      panel.pilot = { view: "intro", on: new Set(), picks: new Set() };
      await this.open(panel);
      if (this.stack.at(-1) !== panel || !this.d?.admin) return;
    }
    const p = panel.pilot;
    if (action === "exit") return this.act("back");
    if (action === "open" || p.view === "loading") return;
    if (action === "recheck" && p.mode) return this.rehearsalScan(panel, p.mode);
    if (p.view === "intro" && ["current", "fresh"].includes(action))
      return this.rehearsalScan(panel, action);
    if (!p.data) return;
    const { areas, pages, picked } = this.rehearsalModel(p);
    const room = areas[+index];
    if (action === "toggle") {
      const row = (p.view === "room" ? areas[p.room]?.directory : pages[p.active]?.controls)?.[+index];
      if (!row) return;
      if (p.on.has(row.key)) p.on.delete(row.key);
      else p.on.add(row.key);
      return this.draw(true);
    }
    if (action === "pick" && room && p.mode === "fresh") {
      const check = room.checks.find(x => x.i === +item);
      if (!check) return;
      const c = check.c, undo = picked(c);
      for (const other of room.checks) {
        if (other.c === c || (!check.group && other.c.kind === c.kind))
          p.picks.delete(this.rehearsalKey(other.c));
      }
      if (!undo) p.picks.add(this.rehearsalKey(c));
      p.on.clear();
      p.active = 0;
      if (p.view === "home" && !pages.length) return this.draw();
      return this.draw(true);
    }
    if (action === "scene" && pages[+index]) {
      p.active = +index;
      p.view = "home";
    } else if (action === "room" && room) {
      p.room = +index;
      p.view = "room";
    } else if (action === "first" && room?.controls.length && p.mode === "fresh") {
      p.order = [room.area, ...pages.map(r => r.area).filter(id => id !== room.area)].slice(0, 4);
      p.active = 0;
      p.view = "home";
    } else if (["home", "report", "rooms"].includes(action)) {
      p.view = action;
    }
    this.draw();
  }

  /** Only the local Set can change. Do not copy or display actual states. */
  rehearsalTiles(rows, p) {
    return '<div class="rh-tiles">' + joinMarkup(rows, (c, i) => {
      const on = p.on.has(c.key);
      const icon = { light: "bulb", tv: "tv", fan: "fan", switch: "plug" }[c.kind];
      return renderButton(
        "rehearsal:toggle:" + i,
        renderIcon(icon, 22) + renderLabel(c.name, on ? "Preview on" : "Preview off"),
        "rh-tile" + (on ? " rh-on" : ""),
      );
    }) + "</div>";
  }

  /** Show each ambiguity once. Undo removes its effect from both views. */
  rehearsalChecks(r) {
    if (!r.checks.length) return "";
    return section(r.name) + list(joinMarkup(r.checks, ({ i, c, group, selected }) => {
      const advice = group
        ? "Hidden group members · confirm as one light or leave it out"
        : "Choose primary " + (c.kind === "tv" ? "display" : "fan") + " or leave the slot empty";
      return line(selected ? "check" : "layers", c.name, selected ? "Included · tap to undo" : advice,
        "rehearsal:pick:" + r.index + ":" + i);
    }));
  }

  /** A suggested scene is separate from the physical directory. */
  rehearsalHome(p, model) {
    const { pages, areas } = model, fresh = p.mode === "fresh";
    const scene = pages[p.active] || pages[0];
    const affected = pages.filter(s => s.issues?.length);
    let html = "";
    if (!fresh && affected.length)
      html += section("Needs attention") + list(joinMarkup(affected, s =>
        line("house", s.name, s.issues.join(" "), "rehearsal:scene:" + pages.indexOf(s)))) +
        helpText("Review these assignments in Home Studio after exiting. Saved scenes stay unchanged.");
    if (scene) {
      const checks = pages.filter(r => r.checks?.some(c => !c.selected && !c.primary));
      const monitored = p.data.offline.filter(c =>
        pages.some(r => (r.areas || [r.area]).includes(c.area)));
      html += '<div class="studio-house rh-stage">' +
        '<div class="rh-strip">' + joinMarkup(pages, (r, i) =>
          renderButton("rehearsal:scene:" + i, escapeHtml(r.name),
            "rh-tab" + (r === scene ? " rh-on" : ""))) + "</div>" +
        renderLabel(scene.name, (fresh && scene === pages[0] ? "Opens first · " : "") + scene.why) +
        (scene.controls.length ? this.rehearsalTiles(scene.controls, p) :
          helpText("No saved light, fan or display is ready to try.")) + "</div>" +
        helpText("Tap a tile to simulate it. All Rooms also includes devices outside these scenes.");
      if (fresh && scene.readings.length)
        html += helpText("Reading sources · " + scene.readings.map(c => c.name).join(", "));
      if (fresh && checks.length)
        html += section("Control checks") + joinMarkup(checks, r => this.rehearsalChecks(r));
      if (fresh) {
        const extras = this.rehearsalExtras(p.data, pages);
        if (extras.length)
          html += list(line("layers", "Optional improvements · " + extras.length,
            "For these scenes · review in the checklist", "rehearsal:report"));
      }
      if (!fresh && scene.available.length)
        html += section("Available in this scene’s areas") +
          helpText("Unassigned to this scene. Review in Home Studio if useful.") +
          list(joinMarkup(scene.available, c => line("layers", c.name, c.kind)));
      if (monitored.length)
        html += section("Monitored in these areas") +
          list(joinMarkup(monitored, c => line("history", c.name, "Offline · check again when available")));
    } else if (!fresh) {
      html += helpText("No saved scenes to review. Exit and try Preview a fresh setup.");
    } else {
      const choices = areas.filter(r => r.checks.length);
      const example = p.data.firstControl;
      html += section("One control can start a scene");
      if (choices.length)
        html += helpText("Make one temporary choice here to preview your first room.") +
          this.rehearsalChecks(choices[0]);
      else if (example)
        html += helpText("Assign " + example + " to an area in Home Assistant under Settings → Devices & services. Then recheck.");
      else if (p.data.firstOffline)
        html += helpText("Reconnect " + p.data.firstOffline + " in Home Assistant, then recheck.");
      else
        html += helpText("No eligible lights, fans or displays yet. In Home Assistant, enable one and give it an area. Switches alone stay in All Rooms.") +
          this.rehearsalExclusions(p.data);
    }
    return html;
  }

  /** Exclusions are informational. Never encourage bypassing a permission. */
  rehearsalExclusions(data) {
    return list(joinMarkup(Object.entries(data.withheld), ([why, n]) =>
      line("layers", why, n + " omitted")));
  }

  /** Reuse the same guidance for the starter count and the full report. */
  rehearsalExtras(data, areas) {
    const extras = [];
    for (const r of areas) {
      if (!r.directory.length) continue;
      if (data.hasFloors && !r.floor)
        extras.push(line("house", r.name, "Set a floor in Home Assistant to group this area, or keep it ungrouped."));
      for (const choice of r.choices)
        extras.push(line("layers", r.name, choice.count + " " + choice.metric +
          " sensors · choose a preferred sensor in Home Assistant or leave the reading blank."));
      const duplicate = r.directory.filter(c => c.duplicate);
      if (duplicate.length)
        extras.push(line("edit", r.name, "Distinguish matching names in Home Assistant. Keep entity IDs unchanged. " +
          duplicate.map(c => c.name).join(", ")));
    }
    return extras;
  }

  /** Keep every optional suggestion and observation off the critical path. */
  rehearsalReport(p, model) {
    const { areas } = model, data = p.data;
    const loose = data.unassigned, room = id => areas.find(r => r.area === id)?.name || "";
    let html = section("Whole home") + helpText("These totals include the areas in your preview.");
    if (p.mode === "fresh") {
      const checks = areas.filter(r => r.checks.length);
      if (checks.length)
        html += section("Control checks") + joinMarkup(checks, r => this.rehearsalChecks(r));
    }
    if (p.mode === "fresh" && model.pages.length) {
      const starters = new Set(model.pages.map(r => r.area));
      const relevant = this.rehearsalExtras(data, model.pages);
      if (relevant.length)
        html += section("Optional for these scenes · " + relevant.length) + list(relevant.join(""));
      // Show the remainder only once, even if an area has multiple findings.
      for (const r of areas) r.featured = starters.has(r.area);
    }
    if (loose.length)
      html += section("Missing areas · " + loose.length) +
        helpText("These controls stay out. In Home Assistant → Settings → Devices & services, assign the device to an area. An entity’s own area takes priority. Recheck here.") +
        list(joinMarkup(loose, name => line("house", name, "No area assigned")));
    html += section("Monitored · " + data.offline.length) +
      (data.offline.length ? list(joinMarkup(data.offline,
        c => line("history", c.name, room(c.area) + " · offline, recheck when available"))) :
        helpText("No eligible controls are offline."));
    const extras = this.rehearsalExtras(data, areas.filter(r => !r.featured));
    html += section((areas.some(r => r.featured) ? "Other optional improvements · " :
      "Optional improvements · ") + extras.length) +
      (list(extras.join("")) || helpText("No other naming, floor or reading suggestions."));
    const exclusions = this.rehearsalExclusions(data);
    if (exclusions) html += section("Outside the preview") + exclusions;
    return html;
  }

  /** Render an authorized projection. The Back action disposes of this sheet. */
  rehearsalView(panel) {
    const p = panel.pilot;
    const button = (action, label, primary = false) =>
      renderButton("rehearsal:" + action, escapeHtml(label), "wide" + (primary ? " studio-primary" : ""));
    let title = "Rehearsal", html = "";
    if (p.view === "intro") {
      html = helpText("Run one local, read-only check. Only you see the results. Exiting discards them.") +
        list(line("house", "Review current dashboard", "Check saved scenes against this home", "rehearsal:current") +
          line("layers", "Preview a fresh setup", "Try suggested scenes with your devices", "rehearsal:fresh"));
    } else if (p.view === "loading") {
      html = '<div role="status">Checking your rooms and controls…</div>';
    } else {
      if (p.view === "error") {
        html = helpText("Couldn’t read this home. Check your connection and try again.");
      } else {
        const model = this.rehearsalModel(p);
        if (p.view === "home") {
          title = p.mode === "fresh" ? "Dashboard preview" : "Current dashboard";
          html = this.rehearsalHome(p, model);
          if (model.areas.some(r => r.directory.length))
            html += button("rooms", "All Rooms");
          html += button("report", "Whole-home checklist");
        } else {
          html = button("home", "Back to preview");
          if (p.view === "report") html += this.rehearsalReport(p, model);
          if (p.view === "rooms") {
            title = "All Rooms";
            html += helpText("Browse by physical area. Opening a room leaves your starting scene unchanged.") +
              list(joinMarkup(model.areas.filter(r => r.directory.length), r =>
                line("house", r.name, [r.floor, r.directory.length + " available"].filter(Boolean).join(" · "),
                  "rehearsal:room:" + r.index)));
          }
          if (p.view === "room") {
            const r = model.areas[p.room];
            title = r.name;
            html += this.rehearsalTiles(r.directory, p) +
              list(joinMarkup(r.readings, c => line("layers", c.name, c.metric + " source")));
            if (p.mode === "fresh") {
              html += this.rehearsalChecks(r);
              if (r.controls.length)
                html += button("first:" + r.index, "Open this scene first") +
                  helpText("Try this room first. With four scenes, the last moves to All Rooms only.");
            }
            html += button("rooms", "Browse All Rooms");
          }
        }
      }
      if (p.checked > 1 && p.data) html += helpText("Rechecked · showing the latest results.");
      html += button("recheck", "Recheck", !p.data);
    }
    html += button("exit", "Exit preview");
    return [title, '<div class="studio-form rh-form">' + html + "</div>",
      "Simulation only · nothing is saved or operated"];
  }
}
