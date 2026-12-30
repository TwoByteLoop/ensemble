/**
 * Scene-specific organization and display preferences. The profile owns these
 * settings. Home Assistant names and assignments remain the source of truth.
 */
function createSceneLights() {
  const E = escapeHtml;
  const alpha = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  const cmp = (a, b) => alpha.compare(a, b);
  const norm = (n) =>
    String(n || "")
      .trim()
      .toLocaleLowerCase()
      .replace(/\s+/g, " ");
  const label = (c, id, aliases) => aliases?.[id] || c.e[id]?.name || id;
  const sort = (c, ids, aliases) =>
    ids.slice().sort((a, b) => cmp(label(c, a, aliases), label(c, b, aliases)));
  const roomIds = (c, area) => [...c.work.all].filter((id) => c.e[id]?.area === area);
  const zones = (w, a) => (w.lightZones || []).filter((z) => z.area === a);
  function pruneZones(zs, set) {
    return (zs || [])
      .map((z) => ({ ...z, ids: z.ids.filter((id) => set.has(id)) }))
      .filter((z) => z.ids.length);
  }
  function pruneNames(ns, set) {
    return Object.fromEntries(Object.entries(ns || {}).filter(([k]) => set.has(k)));
  }
  function order(c, ids, spec) {
    const names = spec.controlNames,
      ordered = sort(c, ids, names);
    return [...new Set([...c.d.areas, ...ids.map((id) => c.e[id]?.area)])].flatMap((a) => {
      const inRoom = ordered.filter((id) => c.e[id]?.area === a);
      const grouped = zones(spec, a).flatMap((z) => inRoom.filter((id) => z.ids.includes(id)));
      return [...grouped, ...inRoom.filter((id) => !grouped.includes(id))];
    });
  }
  // Sheet-local dialogs use Compose's own action dispatch. No new global routes.
  function mini(c, name, markup) {
    c.el.querySelector("dialog.cs-options-dialog")?.remove();
    const box = document.createElement("dialog");
    box.className = "cs-options-dialog";
    box.setAttribute("aria-label", name);
    const close = () => {
      box.close();
      box.remove();
    };
    box.innerHTML =
      '<div class="cs-dialog-title"><h2>' +
      E(name) +
      "</h2>" +
      c.btn(renderIcon("close", 19), close, "soft", false, "Close " + name) +
      "</div>" +
      markup(close) +
      '<div class="cs-dialog-problem" aria-live="polite"></div>';
    box.oncancel = (e) => {
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    c.el.append(box);
    box.showModal();
  }
  function fail(c, msg) {
    const n = c.el.querySelector(".cs-dialog-problem") || c.el.querySelector("[role=alert]");
    if (n) n.textContent = msg;
  }
  const groupMenus = (c, a) => {
    const w = c.work;
    mini(c, c.s.areas[a] || "Controls", (close) =>
      roomIds(c, a).length
        ? (w.k === "light"
            ? c.row(
                "Organize into Zones",
                "Group lights you use together.",
                () => {
                  close();
                  editZones(c, a);
                },
                "layers",
              )
            : "") +
          c.row(
            "Rename Controls",
            "Change a display name for this scene.",
            () => {
              close();
              editNames(c, a);
            },
            "edit",
          )
        : "<p>Include a control in the scene to customize it.</p>",
    );
  };
  const fallbackIcons = {
    heart: "M12 21C7 16 2 13 2 8a5.5 5.5 0 0 1 10-3 5.5 5.5 0 0 1 10 3c0 5-5 8-10 13Z",
    sparkles: "M11 3c1 6 2 8 8 9-6 1-7 3-8 9-1-6-2-8-8-9 6-1 7-3 8-9ZM19 2v5m-2.5-2.5h5M4 18v4m-2-2h4",
    party: "M3 21 8 7l9 9zM7 12l5 6m-7-1 2 2M13 3q2 3-1 5m4 2 5-5m-3 8q3-2 4 0M4 4v.3M21 19v.3M17 2v.3",
    sunrise: "M2 17h20m-17 4h14M6 17a6 6 0 0 1 12 0M12 7V2m-3 3 3-3 3 3M3 10l2 2m14 0 2-2",
    sunset: "M2 17h20m-17 4h14M6 17a6 6 0 0 1 12 0M12 7V2m-3 2 3 3 3-3M3 10l2 2m14 0 2-2",
    night: "M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11ZM17 2v7m-3.5-3.5h7M21 9v3m-1.5-1.5h3",
    fire: "M8 5q-1 6 2 6 5 0 2-9c9 6 11 19 0 19C5 21 1 14 8 5Zm4 8q-6 7 0 8 6-1 0-8Z",
    lotus: "M12 3Q4 12 12 20 20 12 12 3ZM8 9 3 6q0 11 9 14 9-3 9-14l-5 3M4 13H1q4 8 11 7 7 1 11-7h-3",
    popcorn: "M5 9h14l-2 12H7zM9 10l1 11m5-11-1 11M5 9a3 3 0 0 1 1-6q2-2 4 0 3-3 6 0 6 0 3 6",
    book: "M12 6C9 3 5 3 2 4v15c3-1 7-1 10 2 3-3 7-3 10-2V4c-3-1-7-1-10 2v15",
  };
  for (const [k, path] of Object.entries(fallbackIcons))
    if (!glyphs[k]) glyphs[k] = '<path d="' + path + '"/>';
  const iconGroups = [
      [
        "Lighting & Atmosphere",
        [
          ["moon", "Crescent moon", "calm|relax|unwind"],
          ["bulb", "Lightbulb", "cleaning|bright"],
          ["fire", "Fire", "fireplace|cozy"],
          ["lotus", "Lotus", "meditation|yoga"],
        ],
      ],
      [
        "Entertainment",
        [
          ["clapper", "Clapperboard", "movie|cinema|theater"],
          ["popcorn", "Popcorn", "popcorn"],
          ["music", "Musical notes", "music|listening"],
          ["game", "Game controller", "gaming|play"],
        ],
      ],
      [
        "Activities",
        [
          ["focus", "Focus", "focus|study|work"],
          ["book", "Open book", "reading|book"],
          ["dining", "Silverware", "dinner|dining"],
        ],
      ],
      [
        "Favorites & Occasions",
        [
          ["heart", "Heart", "romantic|date night"],
          ["party", "Party popper", "party|celebration"],
          ["tree", "Christmas tree", "christmas|holiday"],
          ["sparkles", "Sparkles", "sparkles"],
        ],
      ],
      [
        "Time of Day",
        [
          ["sunrise", "Sunrise", "morning|wake up"],
          ["sunset", "Sunset", "evening|sunset"],
          ["night", "Moon and stars", "sleep|bedtime|night"],
        ],
      ],
    ],
    iconChoices = iconGroups.flatMap((x) => x[1]);
  function suggestIcon(name) {
    const text =
      " " +
      String(name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ") +
      " ";
    return (
      iconChoices.find(([, lab, match]) =>
        match.split("|").some((tok) => text.includes(" " + tok + " ")),
      )?.[0] || "sparkles"
    );
  }
  function glyph(m) {
    return iconChoices.some((x) => x[0] === m.icon) ? m.icon : suggestIcon(m.name);
  }
  function iconPicker(c, render) {
    const mood = c.mood,
      key = glyph(mood),
      suggest = suggestIcon(mood.name);
    mini(c, "Choose an Icon", (close) => {
      const use = (k) => {
        if (k) mood.icon = k;
        else delete mood.icon;
        close();
        render();
      };
      const groups = iconGroups.slice();
      groups.splice(3, 0, groups.pop());
      return (
        "<p>" +
        renderIcon(suggest, 23) +
        " Suggested for " +
        E(mood.name || "your mood") +
        "</p>" +
        c.btn("Use Suggested Icon", () => use(""), "link") +
        '<input type="search" placeholder="Find an icon" aria-label="Find an icon" data-input="' +
        c.on((t) => {
          const query = norm(t.value);
          c.el.querySelectorAll(".cs-icon-section").forEach((g) => {
            for (const b of g.querySelectorAll("button"))
              b.hidden = !norm(b.dataset.keywords).includes(query);
            g.hidden = !g.querySelector("button:not([hidden])");
          });
        }) +
        '">' +
        groups
          .map(
            ([name, arr]) =>
              '<div class="cs-icon-section">' +
              c.heading(name) +
              '<div class="cs-icon-grid">' +
              arr
                .map(([id, title, words]) =>
                  c
                    .btn(renderIcon(id, 23), () => use(id), id === key ? "chosen" : "soft", false, title)
                    .replace(
                      "<button",
                      '<button aria-pressed="' +
                        String(id === key) +
                        '" title="' +
                        E(title) +
                        '" data-keywords="' +
                        E(title + " " + words + " " + name) +
                        '"',
                    ),
                )
                .join("") +
              "</div></div>",
          )
          .join("") +
        c.btn("Cancel", close, "link")
      );
    });
  }

  function moodTitle(c) {
    const mood = c.mood;
    const render = () => {
      const key = glyph(mood);
      const button = c.el.querySelector(".cs-mood-icon");
      const title = iconChoices.find((choice) => choice[0] === key)[1];
      button.innerHTML = renderIcon(key, 28) + "<i>" + renderIcon("edit", 12) + "</i>";
      button.setAttribute(
        "aria-label",
        "Choose an Icon · " + title + (mood.icon ? " · Custom" : " · Suggested"),
      );
    };
    return (
      '<div class="cs-mood-name">' +
      c.btn(
        renderIcon(glyph(mood), 28) + "<i>" + renderIcon("edit", 12) + "</i>",
        () => iconPicker(c, render),
        "cs-mood-icon soft",
        false,
        "Choose an Icon",
      ) +
      c.input(
        "Mood name",
        mood.name,
        (next) => {
          mood.name = next;
          render();
        },
        32,
      ) +
      "</div>"
    );
  }

  /** Apply only committed selections, retaining set-aside rooms until Save Scene. */
  function commit(c, w) {
    const spec = c.d.spec;
    const selected = new Set(w.choices);
    const keep = (id) => !selected.has(id) || w.all.has(id);
    spec.controlNames = Object.fromEntries(Object.entries(w.controlNames).filter(([id]) => keep(id)));
    if (w.k === "light") {
      spec.lightZones = w.lightZones
        .map((z) => ({ ...z, ids: z.ids.filter(keep) }))
        .filter((z) => z.ids.length);
    }
  }
  function serialize(c, spec) {
    const lights = c.ids("light");
    spec.controlNames = pruneNames(spec.controlNames, new Set([...lights, ...spec.fans, ...spec.switches]));
    spec.lightZones = pruneZones(spec.lightZones, new Set(lights));
    if (!spec.lightZones.length) delete spec.lightZones;
    if (!Object.keys(spec.controlNames).length) delete spec.controlNames;
  }
  function roomTitle(c, area, options = false) {
    const room = c.s.areas[area] || "Review assignment";
    const primary = options && area === c.d.areas[0] ? " · Primary" : "";
    const more =
      options && c.s.areas[area]
        ? c.btn(
            renderIcon("more", 22),
            () => groupMenus(c, area),
            "cs-room-options",
            false,
            "Options for " + room,
          )
        : "";
    return '<h3 data-room-heading="' + E(room) + '">' + E(room + primary) + more + "</h3>";
  }
  function groupTitle(z) {
    return '<div class="cs-zone-title" data-zone-heading="' + E(z.name) + '">' + E(z.name) + "</div>";
  }
  function member(z) {
    return z ? ' data-zone-member="' + E(z.name) + '"' : "";
  }
  function rename(c, id, ns, group, refresh) {
    const src = label(c, id),
      name = label(c, id, ns);
    let next = name;
    mini(c, "Display Name", (close) => {
      function apply() {
        const clean = next.trim();
        if (!clean) return fail(c, "Enter a display name.");
        if (group.some((v) => id !== v && norm(label(c, v, ns)) === norm(clean)))
          return fail(c, "Choose a distinct name in this group.");
        if (clean === src) delete ns[id];
        else ns[id] = clean;
        close();
        refresh();
      }
      return (
        "<p>Home Assistant · <b>" +
        E(src) +
        "</b></p>" +
        c.input("Display name", name, (v) => (next = v), 64) +
        "<p>This name appears only in this scene.</p>" +
        c.btn(
          "Use Original Name",
          () => {
            next = src;
            c.el.querySelector(".cs-options-dialog input").value = src;
          },
          "link",
        ) +
        "<footer>" +
        c.btn("Cancel", close, "soft") +
        c.btn("Apply", apply, "primary") +
        "</footer>"
      );
    });
  }
  function simplify(c, ids, ns, title, refresh) {
    const part = title.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      rx = new RegExp("^" + part + "[\\s·—:–-]+", "i");
    const orig = ids.map((id) => label(c, id, ns)),
      next = orig.map((name) => name.replace(rx, "").trim());
    const pairs = [];
    if (part)
      ids.forEach((id, i) => {
        const candidate = norm(next[i]);
        if (
          ns[id] ||
          !candidate ||
          next[i] === orig[i] ||
          orig.some((n) => norm(n) === candidate) ||
          next.filter((n) => norm(n) === candidate).length > 1
        )
          return;
        pairs.push([id, orig[i], next[i]]);
      });
    mini(c, "Simplify Names", (close) => {
      if (!pairs.length)
        return (
          "<p>No repeated zone names can be shortened without losing clarity.</p>" +
          c.btn("Done", close, "soft")
        );
      return (
        pairs.map(([id, was, to]) => "<p>" + E(was) + " → <b>" + E(to) + "</b></p>").join("") +
        "<footer>" +
        c.btn("Cancel", close, "soft") +
        c.btn(
          "Apply",
          () => {
            pairs.forEach(([id, was, to]) => (ns[id] = to));
            close();
            refresh();
          },
          "primary",
        ) +
        "</footer>"
      );
    });
  }
  function editNames(c, a, keep = false) {
    const w = c.work,
      names = w.controlNames,
      list = roomIds(c, a),
      zs = zones(w, a);
    const plain = list.filter((id) => !zs.some((z) => z.ids.includes(id)));
    c.page(
      "Compose · " + c.s.areas[a],
      "Rename Controls",
      "Give your controls a name that feels natural in this space.",
      () => c.matrix(),
      "Controls",
      keep,
    );
    const group = (title, ids) =>
      !ids.length
        ? ""
        : (title ? c.heading(title) : "") +
          sort(c, ids, names)
            .map((id) => {
              const n = label(c, id, names);
              return c.btn(
                "<b>" + E(n) + "</b>" + renderIcon("edit", 18),
                () => rename(c, id, names, ids, () => editNames(c, a, true)),
                "cs-row cs-name-row",
                false,
                "Rename " + n,
              );
            })
            .join("");
    c.mount(
      zs
        .map((z) =>
          group(
            z.name,
            z.ids.filter((id) => list.includes(id)),
          ),
        )
        .join("") + group(zs.length ? "Individual lights" : "", plain),
      c.primary("Done", () => c.matrix()),
    );
  }
  function editZones(c, a, keep = false) {
    const w = c.work,
      zs = zones(w, a),
      ids = roomIds(c, a),
      loose = ids.filter((id) => !zs.some((z) => z.ids.includes(id)));
    c.page(
      "Compose · Lighting",
      "Lighting Zones",
      "Give each part of your room its own place in the performance. Group lights you frequently control together.",
      () => c.matrix(),
      "Lights",
      keep,
    );
    let html = c.heading(c.s.areas[a]);
    for (const z of zs) {
      const n = z.ids.filter((id) => ids.includes(id)).length;
      html +=
        '<div class="cs-zone-row">' +
        c.btn("⠿", () => {}, "cs-mini rGrip", zs.length < 2, "Move " + z.name) +
        c.btn(
          "<span><b>" +
            E(z.name) +
            "</b><small>" +
            n +
            (n === 1 ? " light" : " lights") +
            "</small></span>" +
            renderIcon("edit", 18),
          () => editZone(c, a, z),
          "cs-row cs-name-row",
          false,
          "Edit " + z.name,
        ) +
        "</div>";
    }
    if (zs.length) {
      if (loose.length)
        html +=
          c.btn("+ Add Zone", () => editZone(c, a), "soft") +
          c.heading("Individual lights") +
          sort(c, loose, w.controlNames)
            .map((id) => "<p>" + E(label(c, id, w.controlNames)) + "</p>")
            .join("");
    } else if (loose.length) {
      const chosen = new Set();
      html += sort(c, loose, w.controlNames)
        .map(
          (id) =>
            '<label class="cs-zone-choice"><input type="checkbox" data-change="' +
            c.on((t) => {
              if (t.checked) chosen.add(id);
              else chosen.delete(id);
              c.el.querySelector(".cs-zone-create").disabled = !chosen.size;
            }) +
            '">' +
            E(label(c, id, w.controlNames)) +
            "</label>",
        )
        .join("");
      html += c.btn("Create Zone", () => editZone(c, a, null, [...chosen]), "soft cs-zone-create", true);
    }
    c.mount(
      html,
      c.primary("Done", () => c.matrix()),
    );
    if (zs.length > 1)
      c.rDrag(
        c.el.querySelector(".cs-body"),
        ".cs-zone-row",
        ".rGrip",
        "y",
        (i, j) => {
          const sorted = zs.slice();
          sorted.splice(j, 0, ...sorted.splice(i, 1));
          w.lightZones = w.lightZones.map((z) => (z.area === a ? sorted.shift() : z));
          editZones(c, a, true);
        },
        (i) => zs[i].name,
      );
  }
  function editZone(c, a, zone, initial = []) {
    const w = c.work,
      available = roomIds(c, a).filter((id) => !zones(w, a).some((z) => z !== zone && z.ids.includes(id)));
    const ns = { ...w.controlNames },
      members = new Set((zone?.ids || initial).filter((id) => available.includes(id)));
    let title = zone?.name || "";
    const leave = () => editZones(c, a);
    function save() {
      const ids = [...members],
        name = title.trim();
      if (!name) return fail(c, "Name this zone.");
      if (!ids.length) return fail(c, "Include at least one light.");
      if (zones(w, a).some((z) => z !== zone && norm(z.name) === norm(name)))
        return fail(c, "Choose a distinct zone name in this room.");
      if (new Set(ids.map((id) => norm(label(c, id, ns)))).size !== ids.length)
        return fail(c, "Use a distinct display name for each light in this zone.");
      if (zone) Object.assign(zone, { name, ids });
      else w.lightZones.push({ area: a, name, ids });
      w.controlNames = ns;
      leave();
    }
    function remove() {
      mini(
        c,
        "Remove " + zone.name + "?",
        (close) =>
          "<p>The lights stay in the scene. Your button and mood settings stay the same.</p><footer>" +
          c.btn("Cancel", close, "soft") +
          c.btn(
            "Remove Zone",
            () => {
              w.lightZones = w.lightZones.filter((z) => z !== zone);
              close();
              leave();
            },
            "soft",
          ) +
          "</footer>",
      );
    }
    function render(keep = false) {
      c.page(
        "Compose · Lighting",
        zone ? "Edit Zone" : "Create Zone",
        "Give your lights a name that feels natural in this space.",
        leave,
        "Zones",
        keep,
      );
      const again = () => render(true);
      function list(ids, inc) {
        return sort(c, ids, ns)
          .map((id) => {
            const name = label(c, id, ns);
            return (
              '<div class="cs-zone-row"><label class="cs-zone-choice"><input type="checkbox" ' +
              (inc ? "checked " : "") +
              'data-change="' +
              c.on((t) => {
                if (t.checked) members.add(id);
                else members.delete(id);
                again();
              }) +
              '">' +
              E(name) +
              "</label>" +
              (inc
                ? c.btn(
                    renderIcon("edit", 17),
                    () => rename(c, id, ns, [...members], again),
                    "cs-mini",
                    false,
                    "Rename " + name,
                  )
                : "") +
              "</div>"
            );
          })
          .join("");
      }
      const loose = available.filter((id) => !members.has(id));
      c.mount(
        c.input("Zone name", title, (v) => (title = v), 48) +
          c.heading("Included Lights") +
          list([...members], true) +
          (members.size
            ? c.btn("Simplify Names", () => simplify(c, [...members], ns, title, again), "link")
            : "") +
          (loose.length ? c.heading("Add Lights") + list(loose, false) : "") +
          (zone ? c.btn("Remove Zone", remove, "link") : ""),
        c.btn("Cancel", leave, "soft") + c.primary("Save Zone", save),
      );
    }
    render();
  }

  // Keep a single informational strip for both the room and its active zone.
  // A zero-height anchor preserves the existing document flow.
  function sticky(body) {
    if (!body || body.querySelector(".room-context")) return;
    const heads = [...body.querySelectorAll("[data-room-heading]")];
    if (!heads.length) return;
    const labels = body.querySelector(".cs-grid.labels");
    const items = [...body.querySelectorAll("[data-room-heading],[data-zone-heading],[data-zone-member]")];
    const host = document.createElement("div");
    host.className = "room-context";
    host.setAttribute("aria-hidden", "true");
    const gap = parseFloat(getComputedStyle(body).rowGap) || 0;
    if (gap) host.style.setProperty("margin-bottom", -gap + "px", "important");
    heads[0].before(host);
    host.addEventListener("click", (e) => e.stopPropagation());
    let last = "";
    function update() {
      const external = getComputedStyle(body).overflowY === "visible";
      const top = external
        ? Math.max(0, body.closest("#composer")?.getBoundingClientRect().top || 0)
        : body.getBoundingClientRect().top;
      const h = labels && !external ? labels.getBoundingClientRect().height : 0;
      if (host.style.top !== h + "px") host.style.top = h + "px";
      const edge = top + h;
      let room = "",
        zone = "",
        prevZone = "";
      if (external || body.scrollHeight > body.clientHeight + 1) {
        for (const item of items) {
          if (item.hidden) continue;
          const rect = item.getBoundingClientRect(),
            data = item.dataset;
          if (data.roomHeading) {
            if (rect.bottom <= edge + 0.5) {
              room = data.roomHeading;
              prevZone = "";
              zone = "";
            } else {
              if (rect.top < edge + 29) room = "";
              break;
            }
          } else if (data.zoneHeading) {
            if (rect.bottom > edge + 0.5) break;
            prevZone = data.zoneHeading;
          } else if (data.zoneMember && rect.bottom > edge + 29) {
            if (data.zoneMember === prevZone && rect.top <= edge + 44) zone = data.zoneMember;
            break;
          }
        }
      }
      const html = room
        ? "<div><span>" +
          E(room) +
          "</span>" +
          (zone ? renderIcon("next", 14) + "<b>" + E(zone) + "</b>" : "") +
          "</div>"
        : "";
      if (last !== html) {
        host.innerHTML = html;
        last = html;
      }
    }
    body.addEventListener("scroll", update, { passive: true });
    const composer = body.closest("#composer");
    if (composer) {
      composer.addEventListener("scroll", update, { passive: true });
    }
    if (window.ResizeObserver) {
      const observer = new ResizeObserver(() => {
        if (host.isConnected) return update();
        observer.disconnect();
        composer?.removeEventListener("scroll", update);
      });
      observer.observe(body);
      if (labels) observer.observe(labels);
    }
    update();
  }
  /** Keep user-created zones distinct from the physical groups used in All Rooms. */
  function zone(scene, key) {
    return key ? scene?.composition?.lightZones?.find((z) => z.key === key) : undefined;
  }
  function members(scene, key, shortcut = false) {
    const selected = zone(scene, key);
    if (selected) return selected.ids;
    if (!key && shortcut && scene.composition) return scene.composition.lights;
    return Object.keys(scene.lighting).filter((id) => !key || scene.lighting[id].zone === key);
  }
  function names(scene) {
    const entries = { ...scene.lighting };
    for (const [id, name] of Object.entries(scene.composition?.controlNames || {})) entries[id] = { name };
    return entries;
  }
  function sectionTitle(room) {
    return '<div class="section" data-room-heading="' + E(room) + '"><h3>' + E(room) + "</h3></div>";
  }
  function roomLights(card, sceneId, area, selected, labels) {
    if (!selected.length) return "";
    const scene = card.d.pages[sceneId],
      rest = new Set(selected);
    let html = sectionTitle(card.label(area));
    for (const z of zones(scene.composition, area)) {
      if (!z.key || !z.ids.length || !z.ids.every((id) => rest.has(id))) continue;
      for (const id of z.ids) rest.delete(id);
      if (z.ids.length === 1) {
        html += '<div class="list">' + card.device(z.ids[0], "", z.name) + "</div>";
        continue;
      }
      const key = "zone-" + sceneId + "-" + encodeURIComponent(z.key);
      const expanded = card.expanded?.has(key);
      html +=
        '<div class="zone-row" data-zone-heading="' +
        E(z.name) +
        '">' +
        card.lightingToggle(sceneId, z.name, z.key) +
        card.disclose(key, z.name, expanded) +
        "</div>";
      if (expanded) html += '<div class="list"' + member(z) + ">" + card.deviceRows(z.ids, labels) + "</div>";
    }
    return html + (rest.size ? card.devices([...rest], labels) : "");
  }
  return {
    cmp,
    label,
    order,
    glyph,
    moodTitle,
    commit,
    serialize,
    roomTitle,
    groupTitle,
    member,
    sticky,
    zone,
    members,
    names,
    sectionTitle,
    roomLights,
  };
}
const sceneLights = createSceneLights();
