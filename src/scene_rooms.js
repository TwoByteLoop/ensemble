// Scene-specific room order, Nearby navigation, copies and read-only discovery.
const esc = escapeHtml,
  I = renderIcon,
  cmp = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
const slot = (arr, from, to) => arr.splice(to, 0, ...arr.splice(from, 1));
const roomSymbol = (c, id) => c.meta[id]?.icon || c.card.areaIcon(id) || "house";
const searchText = (s) =>
  String(s || "")
    .toLocaleLowerCase()
    .trim();
const match = (text, q) =>
  searchText(q)
    .split(/\s+/)
    .every((t) => searchText(text).includes(t));
const names = {
  all: ["device", "Scene", "layers"],
  light: ["light", "Lighting", "bulb"],
  fan: ["fan", "Fans", "fan"],
  switch: ["switch or outlet", "Switches & Outlets", "plug"],
  media_player: ["display", "Entertainment", "tv"],
  sensor: ["sensor", "Readings", "temp"],
};
function sheet(c, title, body, footer = "", back) {
  const box = document.createElement("dialog");
  box.className = "rSheet";
  box.setAttribute("aria-label", title);
  box.innerHTML =
    '<div class="rHead"><h2>' +
    esc(title) +
    '</h2><button class="cs-mini rClose" aria-label="Close">' +
    I("close", 20) +
    '</button></div><div class="rContent">' +
    body +
    "</div>" +
    (footer ? "<footer>" + footer + "</footer>" : "");
  const focus = c.card.shadowRoot.activeElement;
  const close = () => {
    box.close();
    box.remove();
    if (focus?.isConnected) focus.focus({ preventScroll: true });
  };
  const cancel = () => {
    close();
    back?.();
  };
  box.oncancel = (e) => {
    e.preventDefault();
    e.stopPropagation();
    cancel();
  };
  box.querySelector(".rClose").onclick = cancel;
  box.addEventListener("click", (e) => {
    const n = e.target.closest("[data-r]");
    if (!n) return;
    const fn = c._rActions[n.dataset.r];
    if (c.current() && !c.busy && fn) {
      close();
      c.run(fn);
    }
  });
  c.el.append(box);
  box.showModal();
  return { box, close };
}
function actions(c) {
  c._rActions = [];
  return (title, fn, cls = "soft", attr = "") =>
    '<button type="button" data-r="' +
    (c._rActions.push(fn) - 1) +
    '" class="' +
    cls +
    '" ' +
    attr +
    ">" +
    title +
    "</button>";
}
function attachTrack(track) {
  if (track.rBound) return;
  track.rBound = true;
  const edges = () => {
    track.classList.toggle("rLeft", track.scrollLeft > 1);
    track.classList.toggle("rRight", track.scrollWidth - track.clientWidth - track.scrollLeft > 1);
  };
  track.addEventListener("scroll", edges, { passive: true });
  track.rEdges = edges;
  edges();
  if (!track.isConnected) requestAnimationFrame(edges);
  let coast = 0,
    stopClick = false;
  track.addEventListener(
    "click",
    (e) => {
      if (stopClick && e.detail) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  track.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || !ev.isPrimary) return;
    ev.stopPropagation();
    cancelAnimationFrame(coast);
    track.scrollingNearby = stopClick = false;
    let x = ev.clientX,
      y = ev.clientY,
      t = performance.now(),
      v = 0,
      drag = false,
      lastX = x;
    (ev.target.closest(".near") || track).setPointerCapture?.(ev.pointerId);
    const start = track.scrollLeft;
    const move = (e) => {
      if (e.pointerId !== ev.pointerId) return;
      const dx = e.clientX - x;
      if (!drag) {
        if (Math.abs(dx) < 5 || Math.abs(e.clientY - y) > Math.abs(dx)) return;
        track.scrollingNearby = drag = true;
        stopClick = true;
        track.setPointerCapture?.(ev.pointerId);
      }
      const now = performance.now();
      v = (lastX - e.clientX) / Math.max(8, now - t);
      lastX = e.clientX;
      t = now;
      track.scrollLeft = start - dx;
    };
    const done = (e) => {
      if (e.pointerId !== ev.pointerId) return;
      track.onpointermove =
        track.onpointerup =
        track.onpointercancel =
        track.onlostpointercapture =
          null;
      if (!drag) return;
      setTimeout(() => (stopClick = false), 350);
      if (
        e.type !== "pointerup" ||
        performance.now() - t > 70 ||
        matchMedia("(prefers-reduced-motion: reduce)").matches
      )
        return;
      v = Math.min(2.6, Math.max(-2.6, v));
      const fling = () => {
        const a = track.scrollLeft;
        track.scrollLeft += v * 15;
        v *= 0.91;
        if (track.isConnected && Math.abs(v) > 0.04 && track.scrollLeft !== a)
          coast = requestAnimationFrame(fling);
      };
      fling();
    };
    track.onpointermove = move;
    track.onpointerup = track.onpointercancel = done;
    track.onlostpointercapture = (e) => {
      if (e.target === track) done(e);
    };
  });
  // Vertical touches belong to the dashboard fallback after pointercancel.
  // Horizontal movement locks the shortcut strip until the next contact.
  if (track.matches(".rNearPreview"))
    track.addEventListener("touchstart", (e) => e.stopPropagation(), { passive: true });
  track.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const next =
      e.key === "ArrowLeft" ? e.target.previousElementSibling : e.target.nextElementSibling;
    if (next) next.focus();
  });
}
const eligible = (id, e) =>
  e &&
  (!id.startsWith("sensor.") || ["temperature", "humidity", "illuminance"].includes(e.kind)) &&
  !e.restricted &&
  !e.private &&
  e.allowed !== false &&
  e.access !== false &&
  !/permission|restricted|unauthorized/i.test(e.reason || "") &&
  Object.hasOwn(names, id.split(".")[0]);
const label = (c, id) =>
  (c.work?.controlNames || c.d.spec.controlNames)?.[id] || c.e[id]?.name || "Device";
const finding = (c, id) => {
  const e = c.e[id],
    area = c.s.areas[e.area] || "No area",
    kind = id.split(".")[0];
  const desc = String(e.reason || ""),
    loc = c.d.areas.includes(e.area);
  const type = names[kind],
    alias = label(c, id),
    zone = (c.work?.lightZones || c.d.spec.lightZones || []).find((z) => z.ids.includes(id));
  const info = (reason, action, route = "") => ({
    id,
    area,
    kind,
    type,
    loc,
    alias,
    zone,
    reason,
    action,
    route,
  });
  if (/parent.*disabled|device disabled/i.test(desc))
    return info(
      "Device disabled",
      "Check the device in Home Assistant and enable it if intended. Then recheck its entities.",
    );
  if (/disabled/i.test(desc))
    return info(
      "Entity disabled",
      "Check whether the entity is enabled in Home Assistant, then recheck.",
    );
  if (/hidden/i.test(desc))
    return info(
      "Hidden in Home Assistant",
      "Review the entity’s visibility in Home Assistant. Make it visible if intended and recheck.",
    );
  if (/exclud/i.test(desc))
    return info(
      "Excluded from Ensemble",
      "Check for the Ensemble Exclude label or a profile exclusion. Remove it only if you want this device to appear.",
    );
  if (!e.area || !c.s.areas[e.area])
    return info(
      "No area assigned",
      "Assign the device or its entity to an area in Home Assistant, then recheck.",
    );
  if (!loc && kind !== "sensor" && !c.el.querySelector(".rPicker"))
    return info(
      "In another room",
      "This device belongs to " + area + ". Review the rooms included in this scene.",
      "rooms",
    );
  if (kind === "switch" && /label|opt.in|include|tag/i.test(desc))
    return info(
      "Label required",
      "Add the “" +
        (c.s.common.label || "Ensemble") +
        "” label to this individual switch or outlet entity in Home Assistant. Then recheck.",
    );
  if (/offline|unavailable|unknown|restored/i.test(desc)) {
    return kind === "media_player" && e.kind === "tv"
      ? info(
          "The display may be off",
          "Turn the display on when convenient and recheck, or finish setup later.",
        )
      : info(
          "No current reading",
          "Check whether this device is reporting in Home Assistant, then recheck.",
        );
  }
  if (/group|member/i.test(desc))
    return info(
      "Group needs review",
      "Check the light group and its membership in Home Assistant. Verify that each member is still available.",
    );
  if (/duplicate|already represented/i.test(desc) || e.platform === "cast") {
    const same = Object.entries(c.e).find(
      ([s, x]) =>
        id !== s &&
        s.startsWith("media_player.") &&
        eligible(s, x) &&
        e.equipment >= 0 &&
        x.equipment === e.equipment &&
        x.platform !== "cast",
    );
    return info(
      "Supporting media connection",
      same
        ? "Look for " +
            same[1].name +
            " in Entertainment. This connection does not need another input."
        : "Look for its associated streaming device in Entertainment. It may already provide this connection.",
    );
  }
  if (kind === "sensor" && !["temperature", "humidity"].includes(e.kind))
    return info(
      "Not a room reading",
      "Room readings support temperature and humidity. This sensor provides a different measurement.",
    );
  if (desc || !c.options.includes(id))
    return info(
      /unsupported|capabil/i.test(desc) ? "Unsupported capability" : "Not currently available",
      /unsupported|capabil/i.test(desc)
        ? "Review its device type and supported controls. Only compatible controls appear in this picker."
        : "Check its name, visibility, assigned area and current reading in Home Assistant. Then recheck.",
    );
  if (c.el.querySelector(".rPicker"))
    return info("Available in " + area, "Return to Rooms to include this room in your scene.");
  if (kind === "media_player" && e.kind !== "tv")
    return info(
      e.kind === "speaker" ? "Audio device" : "Streaming device",
      "Use Entertainment to configure this device under the selected display.",
      "show",
    );
  const query = c.el.querySelector(".cs-body input[type=search]")?.value;
  if (query && !match([area, e.name, alias].join(" "), query))
    return info(
      "Hidden by the filter",
      "Clear the search to reveal this item in the picker.",
      "filter",
    );
  if (alias !== e.name)
    return info(
      "Listed as " + alias,
      "Find " + alias + (zone ? " in " + zone.name : "") + ". The Home Assistant name is unchanged.",
      "show",
    );
  if (e.group)
    return info(
      "Optional light group",
      "Choose the group or its individual lights. Avoid adding the same light twice.",
      "show",
    );
  if (
    (["light", "fan", "switch"].includes(kind) &&
      ((c.work?.k === kind && c.work.all.has(id)) || c.ids(kind).includes(id))) ||
    c.d.sensors[e.kind] === id ||
    c.d.av?.tv === id
  )
    return info(
      "Already included",
      "Look for this device in " + (zone?.name || area) + " to review its selection.",
      "show",
    );
  return info(
    "Available to select",
    "Review the matching row and decide whether to include this device.",
    "show",
  );
};
function filterControls(c, q) {
  const body = c.el.querySelector(".cs-body"),
    w = c.work;
  let n = 0;
  for (const [i, row] of [...body.querySelectorAll(".cs-grid:not(.labels)")].entries()) {
    const id = row.dataset.id || w.choices[i],
      e = c.e[id] || {};
    row.hidden = !match([e.name, c.s.areas[e.area], label(c, id)].join(" "), q);
    if (!row.hidden) n++;
  }
  for (const head of body.querySelectorAll("[data-room-heading],[data-zone-heading]")) {
    let row = head.nextElementSibling,
      visible = false;
    while (
      row &&
      !row.matches("[data-room-heading]") &&
      !(head.hasAttribute("data-zone-heading") && row.matches("[data-zone-heading]"))
    ) {
      if (row.matches(".cs-grid:not(.labels)") && !row.hidden) {
        visible = true;
        break;
      }
      row = row.nextElementSibling;
    }
    head.hidden = !visible;
  }
  const empty = body.querySelector(".rNotFound");
  if (empty) empty.hidden = n !== 0;
  body.querySelectorAll(".rHelp").forEach((x) => (x.hidden = !n));
}

class SceneRoomEditor extends SceneComposer {
  rDrag(container, rowSelector, handleSelector, axis, moveFn, labelFn) {
    const x = axis === "x",
      rows = [...container.querySelectorAll(rowSelector)],
      n = rows.length;
    const coord = x ? "clientX" : "clientY",
      startEdge = x ? "left" : "top",
      endEdge = x ? "right" : "bottom",
      scroll = x ? "scrollLeft" : "scrollTop",
      size = x ? "width" : "height",
      transform = x ? "translateX" : "translateY";
    const move = (i, j) => {
      if (j === i || j < 0 || j >= n) return;
      moveFn(i, j);
      const next = this.el.querySelectorAll(rowSelector)[j]?.querySelector(handleSelector);
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    rows.forEach((row, i) => {
      const h = row.querySelector(handleSelector);
      if (!h || n < 2) return;
      const menu = () => {
        const b = actions(this);
        const choices = [
          [i - 1, x ? "Move left" : "Move up"],
          [i + 1, x ? "Move right" : "Move down"],
          [0, "Move to first"],
          [n - 1, "Move to last"],
        ];
        const seen = new Set([i]);
        const html = choices
          .map(([j, name]) => {
            if (j < 0 || j >= n || seen.has(j)) return "";
            seen.add(j);
            return b(name, () => move(i, j), "cs-row");
          })
          .join("");
        sheet(
          this,
          "Move " + labelFn(i),
          html,
          b("Cancel", () => {}),
        );
      };
      let blocked = false;
      h.onclick = (e) => {
        e.stopPropagation();
        if (!blocked) menu();
      };
      h.onkeydown = (e) => {
        const d =
          e.key === (x ? "ArrowLeft" : "ArrowUp")
            ? -1
            : e.key === (x ? "ArrowRight" : "ArrowDown")
              ? 1
              : 0;
        if (d) {
          e.preventDefault();
          e.stopPropagation();
          move(i, i + d);
        }
      };
      const target = x ? row : h;
      target.oncontextmenu = (e) => e.preventDefault();
      target.onpointerdown = (e) => {
        if (this.busy || e.button !== 0 || !e.isPrimary || e.target.closest(".rDrop")) return;
        const press = e[coord],
          origin = container[scroll],
          touch = x && e.pointerType === "touch";
        const rects = rows.map((r) => r.getBoundingClientRect());
        const gap = rects[1]?.[startEdge] - rects[0][endEdge] || 0,
          step = rects[i][size] + gap;
        let pos = press,
          drop = i,
          moving = false,
          scrolling = false,
          frame,
          delay;
        blocked = false;
        const tick = () => {
          if (!container.isConnected) return end(false);
          const box = container.getBoundingClientRect();
          if (pos < box[startEdge] + 26) container[scroll] -= 6;
          else if (pos > box[endEdge] - 26) container[scroll] += 6;
          const offset = container[scroll] - origin;
          row.style.transform = transform + "(" + (pos - press + offset) + "px)";
          drop = rects.reduce(
            (m, r, j) => m + Number(j !== i && pos + offset > (r[startEdge] + r[endEdge]) / 2),
            0,
          );
          rows.forEach((r, j) => {
            if (i !== j)
              r.style.transform =
                transform +
                "(" +
                (j > i && j <= drop ? -step : j < i && j >= drop ? step : 0) +
                "px)";
          });
          frame = requestAnimationFrame(tick);
        };
        const lift = () => {
          if (scrolling || moving) return;
          moving = true;
          blocked = true;
          row.classList.add("rLift");
          tick();
        };
        const end = (commit) => {
          clearTimeout(delay);
          cancelAnimationFrame(frame);
          target.onpointermove =
            target.onpointerup =
            target.onpointercancel =
            target.onlostpointercapture =
              null;
          this.cancelMove = null;
          row.classList.remove("rLift");
          rows.forEach((r) => (r.style.transform = ""));
          if (blocked) setTimeout(() => (blocked = false), 380);
          if (commit && moving && i !== drop) move(i, drop);
        };
        const capture = e.target.closest(handleSelector) || target;
        capture.setPointerCapture?.(e.pointerId);
        if (touch) delay = setTimeout(lift, 380);
        target.onpointermove = (ev) => {
          if (ev.pointerId !== e.pointerId) return;
          pos = ev[coord];
          if (!moving && Math.abs(pos - press) > 5) {
            if (touch) {
              clearTimeout(delay);
              scrolling = true;
              blocked = true;
              container[scroll] = origin + press - pos;
            } else lift();
          }
        };
        target.onpointerup = () => end(true);
        this.cancelMove = target.onpointercancel = target.onlostpointercapture = () => end(false);
      };
    });
  }
  rooms(returning = false, keep = false) {
    if (!keep) {
      this.pending = [...this.d.areas];
      this._rQuery = "";
      this._rSearching = false;
    }
    this.rChoose(false, returning, keep);
  }
  rNearby() {
    this.rPending = [...new Set(this.d.nearby || [])];
    this._rSearching = false;
    this._rQuery = "";
    this.rChoose(true, true, false);
  }
  rChoose(near, edit, keep) {
    const arr = near ? this.rPending : this.pending,
      s = this.s,
      rooms = s.areas,
      total = arr.length;
    const old = keep ? this.el.querySelector(".rTiles")?.scrollLeft || 0 : 0;
    const redraw = () => this.rChoose(near, edit, true);
    const back = edit
      ? () => (this.rRoomReturn && !near ? this.rRoomReturn(false) : this.editor())
      : () => {
          this.card.composeDraft = { revision: s.revision, digest: s.digest, areas: [...arr] };
          s.order.length ? this.library() : this.close();
        };
    let label = edit
      ? "Cancel"
      : s.order.length
        ? "Your Scenes"
        : this.entry === "report"
          ? "Rehearsal"
          : this.entry === "manage"
            ? "Backstage"
            : "Welcome";
    const text = near
      ? "Keep the spaces you visit most just a touch away. Choose nearby areas and arrange them in the order you prefer."
      : edit
        ? "Drag to arrange your rooms. Your primary room leads the scene."
        : "You’re the composer. Bring the controls for one or more rooms together on a single dashboard page.";
    this.page(
      near ? "Compose · Navigation" : "Compose",
      near ? "Within Reach" : edit ? "Edit Rooms" : "Create a Scene",
      text,
      back,
      label,
      keep,
    );
    this.resume = redraw;
    if (edit) this.top = this.btn(I("back", 17) + "Cancel", back, "soft") + "<small>ENSEMBLE</small>";
    const remove = (id) => {
      const apply = () => {
        if (arr.includes(id)) arr.splice(arr.indexOf(id), 1);
        redraw();
      };
      const impact =
        !near &&
        this.roomChanges.impact(
          id,
          arr.find((x) => x !== id),
        );
      if (!impact) return apply();
      const b = actions(this);
      sheet(
        this,
        "Remove " + rooms[id] + "?",
        "<p>" + esc(impact) + "</p>",
        b("Keep room", () => {}) + b("Remove room", apply, "primary"),
      );
    };
    const rows = arr
      .map((id, i) => {
        const grip = this.btn("⠿", () => {}, "cs-mini rGrip", total === 1, "Move " + rooms[id]);
        const del = this.btn(
          I("close", 16),
          () => remove(id),
          "cs-mini rDrop",
          false,
          "Remove " + rooms[id],
        );
        return near
          ? '<div class="rTile">' +
              grip +
              del +
              I(roomSymbol(this, id), 22) +
              "<b>" +
              esc(rooms[id] || id) +
              "</b></div>"
          : '<div class="cs-chosen rChosen">' +
              grip +
              "<b>" +
              esc(rooms[id] || id) +
              "</b>" +
              (i ? "" : "<em>Primary</em>") +
              del +
              "</div>";
      })
      .join("");
    const floors = new Map((s.floors || []).map((f) => [f, []])),
      available = [];
    for (const a of Object.keys(rooms).sort((a, b) => cmp(rooms[a], rooms[b]))) {
      if (this.meta[a]?.hidden || this.card.d.directory?.[a]?.hidden) continue;
      const hints = near
        ? []
        : ["light", "fan", "switch", "media_player"]
            .map((k, i) => {
              const n = this.candidates(k, [a]).length;
              return n
                ? n +
                    " " +
                    ["light", "fan", "switch", "player"][i] +
                    (n === 1 ? "" : i === 2 ? "es" : "s")
                : "";
            })
            .filter(Boolean);
      if (!near && !hints.length) continue;
      const floor = this.meta[a]?.floor || "Other rooms";
      if (!floors.has(floor)) floors.set(floor, []);
      const terms =
        rooms[a] +
        " " +
        floor +
        " " +
        (near
          ? ""
          : this.options
              .filter((id) => this.e[id].area === a)
              .map((id) => this.e[id].name)
              .join(" "));
      if (!near && arr.includes(a)) continue;
      const row = this.row(
        rooms[a],
        hints.join(" · "),
        () => {
          if (arr.includes(a)) return remove(a);
          arr.push(a);
          redraw();
          const tiles = this.el.querySelector(".rTiles");
          if (tiles) tiles.scrollLeft = tiles.scrollWidth;
        },
        roomSymbol(this, a),
        "",
        arr.includes(a),
      );
      floors.get(floor).push('<div data-find="' + esc(terms) + '">' + row + "</div>");
    }
    let html = near
      ? this.heading("Nearby Areas · " + total + " selected")
      : this.heading("Selected Rooms · " + total);
    if (rows) html += near ? '<div class="rTiles">' + rows + "</div>" : rows;
    if (!near && !edit && total < 2)
      html +=
        "<p>" +
        esc(
          total
            ? "Add rooms to complement " + rooms[arr[0]] + ", or continue with just this room."
            : "Choose your primary room first.",
        ) +
        "</p>";
    if (near) {
      for (const [f] of floors)
        for (const a of Object.keys(rooms)
          .filter(
            (a) =>
              (this.meta[a]?.floor || "Other rooms") === f &&
              !this.meta[a]?.hidden &&
              !this.card.d.directory?.[a]?.hidden,
          )
          .sort((a, b) => cmp(rooms[a], rooms[b])))
          available.push(a);
      html +=
        '<div class="rBar">' +
        this.btn(
          "Select All",
          () => {
            arr.push(...available.filter((a) => !arr.includes(a)));
            redraw();
          },
          "link",
          total === available.length,
        ) +
        this.btn(
          "Clear All",
          () => {
            arr.splice(0);
            redraw();
          },
          "link",
          !total,
        ) +
        "</div>";
    }
    html +=
      '<div class="rBar">' +
      this.heading(near ? "Available Areas" : "Available Rooms") +
      this.btn(
        I(this._rSearching ? "close" : "search", 18),
        () => {
          this._rSearching = !this._rSearching;
          this._rQuery = "";
          redraw();
          this.el.querySelector("input[type=search]")?.focus();
        },
        "cs-mini",
        false,
        this._rSearching ? "Close search" : near ? "Search areas" : "Search rooms",
      ) +
      "</div>";
    const list = [...floors]
      .map(([f, rows]) =>
        rows.length ? "<div data-section>" + this.heading(f) + rows.join("") + "</div>" : "",
      )
      .join("");
    if (this._rSearching) html += this.search(near ? "Find an area" : "Find a room or control");
    html +=
      list ||
      "<p>" +
        (total
          ? "Every available room is selected."
          : "Assign a light, fan or display to a room in Home Assistant to get started.") +
        "</p>";
    if (!near)
      html += this.btn("Missing a device?", () => this.rFind("all", "Rooms"), "link rRoomHelp");
    this.mount(
      '<div class="rPicker">' + html + "</div>",
      this.primary(
        near ? "Apply Nearby" : edit ? "Apply Rooms" : "Compose Your Scene",
        () => {
          if (near) {
            this.d.nearby = [...arr];
            this.editor();
          } else if (this.rRoomReturn) {
            this.roomChanges.apply(arr);
            this.rRoomReturn(true);
          } else this.acceptRooms();
        },
        !near && !total,
      ),
    );
    const body = this.el.querySelector(".cs-body"),
      tiles = this.el.querySelector(".rTiles");
    const search = body.querySelector("input[type=search]");
    if (search) {
      search.oninput = () => (this._rQuery = search.value);
      if (this._rQuery) {
        search.value = this._rQuery;
        this.handlers[search.dataset.input](search);
      }
    }
    if (tiles) tiles.scrollLeft = old;
    this.rDrag(
      tiles || body,
      near ? ".rTile" : ".rChosen",
      ".rGrip",
      near ? "x" : "y",
      (i, j) => {
        slot(arr, i, j);
        redraw();
      },
      (i) => rooms[arr[i]],
    );
    if (!edit && !s.order.length) this.offerUndo();
  }
  create(...args) {
    this.rRoomReturn = null;
    this.work = null;
    this.av = null;
    return super.create(...args);
  }
  editor() {
    this.rRoomReturn = null;
    this.work = null;

    if (this.rCopy) {
      this.d.title = this.rCopy;
      this.rCopy = null;
      this.d.base = structuredClone(this.d.base);
      this.key = this.d.key = "";
    }
    super.editor();
    const header = this.el.querySelector("header");
    if (!header || !this.el.querySelector(".cs-title")) return;
    header.insertAdjacentHTML(
      "beforeend",
      this.btn(
        I("more", 21),
        () => {
          const b = actions(this);
          sheet(
            this,
            "Scene options",
            b(I("search", 20) + "Missing a device?", () => this.rFind("all", "Scene"), "cs-row"),
            b("Cancel", () => {}),
          );
        },
        "soft rOptions",
        false,
        "Scene options",
      ),
    );
    addScenePreview(this, header);
    const ids = this.d.nearby || [];
    const tiles = ids
      .map(
        (id) =>
          "<span>" +
          I(roomSymbol(this, id), 22) +
          "<small>" +
          esc(this.s.areas[id] || id) +
          "</small></span>",
      )
      .join("");
    const panel = this.el.querySelector(".cs-body"),
      anchor = panel.querySelector(".link,.soft,p:last-child");
    const block =
      '<div class="rNearEditor">' +
      this.btn(
        "Nearby " + I("edit", 16),
        () => this.rNearby(),
        "rNearEdit link",
        false,
        "Edit Nearby Areas",
      ) +
      (ids.length ? '<div class="rNearPreview">' + tiles + "</div>" : "") +
      "</div>";
    if (anchor) anchor.insertAdjacentHTML("beforebegin", block);
    else panel.insertAdjacentHTML("beforeend", block);
    const track = panel.querySelector(".rNearPreview");
    if (track) attachTrack(track);
  }
  buildScene() {
    const scene = super.buildScene();
    scene.nearby = [...new Set(this.d.nearby || [])];
    return scene;
  }
  rCopyScene(key) {
    const exists = (name) => this.s.order.some((k) => cmp(this.s.scenes[k].title.trim(), name) === 0);
    const title = this.s.scenes[key].title.trim();
    let n = 1,
      result;
    do {
      const postfix = n === 1 ? " Copy" : " Copy " + n;
      result = title.slice(0, 48 - postfix.length).trimEnd() + postfix;
      n++;
    } while (exists(result));
    this.rCopy = result;
    this.create(key);
  }
  rAdd() {
    if (!this.s.order.length) return this.create();
    const b = actions(this);
    const option = (title, hint, icon, fn, cls = "") =>
      b(
        "<i>" +
          I(icon, 21) +
          "</i><span><b>" +
          esc(title) +
          "</b><small>" +
          esc(hint) +
          "</small></span>" +
          I("next", 18),
        fn,
        "cs-row rChoice " + cls,
      );
    sheet(
      this,
      "Add a Scene",
      "<p>Begin with a blank canvas or draw inspiration from a scene you’ve already composed.</p>" +
        option("Create a Scene", "Start fresh with your choice of rooms and controls.", "plus", () =>
          this.create(),
        ) +
        option(
          "Duplicate a Scene",
          "Build on an existing scene and make it your own.",
          "layers",
          () => this.rSources(),
          "rBlue",
        ),
      b("Cancel", () => {}),
    );
  }
  rSources() {
    const b = actions(this);
    const rows = this.s.order
      .map((id) => {
        const scene = this.s.scenes[id],
          img = this.card.studioBackground(this.s, scene);
        return b(
          '<span class="thumb"' +
            img.background +
            ">" +
            img.photo +
            "</span><span><b>" +
            esc(scene.title) +
            "</b><small>" +
            esc(scene.areas.map((a) => this.s.areas[a] || a).join(" · ")) +
            "</small></span>" +
            I("next", 18),
          () => this.rCopyScene(id),
          "cs-row",
        );
      })
      .join("");
    sheet(
      this,
      "Duplicate a Scene",
      "<p>Choose a scene as your starting point. Your original will remain unchanged.</p>" + rows,
      b("Back", () => this.rAdd(), "link") + b("Cancel", () => {}),
    );
  }
  library() {
    super.library();
    const add = this.el.querySelector("footer .soft");
    if (add) this.handlers[add.dataset.c] = () => this.rAdd();
    this.el.querySelectorAll(".cs-managed .thumb").forEach((thumb, i) => {
      let timer,
        skip = false;
      const stop = () => clearTimeout(timer),
        key = this.s.order[i],
        view = thumb.closest(".view");
      thumb.oncontextmenu = (e) => e.preventDefault();
      thumb.ondragstart = (e) => e.preventDefault();
      view.addEventListener(
        "click",
        (e) => {
          if (skip) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        },
        true,
      );
      thumb.onpointerdown = (e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        stop();
        skip = false;
        thumb.setPointerCapture?.(e.pointerId);
        const x = e.clientX,
          y = e.clientY;
        thumb.onpointermove = (a) => {
          if (Math.hypot(a.clientX - x, a.clientY - y) > 6) stop();
        };
        thumb.onpointerup = thumb.onpointercancel = thumb.onlostpointercapture = stop;
        timer = setTimeout(() => {
          if (!thumb.isConnected || this.cancelMove || !this.current()) return;
          skip = true;
          setTimeout(() => (skip = false), 650);
          const b = actions(this);
          sheet(
            this,
            this.s.scenes[key].title,
            b(I("layers", 19) + "Duplicate Scene", () => this.rCopyScene(key), "cs-row"),
            b("Cancel", () => {}),
          );
        }, 520);
      };
    });
  }
  // Device help stays in its own dialog to preserve the live editor's DOM and pending choices.
  mount(...args) {
    super.mount(...args);
    if (!this.current() || !this.d) return;
    const body = this.el.querySelector(".cs-body"),
      title = this.el.querySelector("h1")?.textContent.trim();
    const matrix = body?.querySelector(".cs-grid.labels");
    const kind = matrix
      ? this.work.k
      : title === "Room Readings"
        ? "sensor"
        : ["Set Up Entertainment", "Choose a display"].includes(title)
          ? "media_player"
          : "";
    if (!kind) return;
    const help = this.btn(
      "Missing a " + names[kind][0] + "?",
      () => this.rFind(kind, names[kind][1]),
      "link rHelp",
    );
    body.insertAdjacentHTML("beforeend", help);
    if (matrix) {
      const w = this.work;
      const open = () => {
        w.rSearch = !w.rSearch;
        w.rQuery = "";
        this.matrix(true);
        if (w.rSearch) this.el.querySelector(".rSearch")?.focus();
      };
      const b = matrix.querySelector("b");
      if (b)
        b.innerHTML = this.btn(
          b.innerHTML + I(w.rSearch ? "close" : "search", 15),
          open,
          "link rFilter",
          false,
          "Search " + names[kind][1],
        );
      if (w.rSearch)
        matrix.insertAdjacentHTML(
          "afterend",
          '<input type="search" class="rSearch" aria-label="Filter controls" placeholder="Find a ' +
            names[kind][0] +
            '" value="' +
            esc(w.rQuery || "") +
            '" data-input="' +
            this.on((t) => {
              w.rQuery = t.value;
              filterControls(this, w.rQuery);
            }) +
            '"><div class="rNotFound" hidden>No matching controls. ' +
            help.replace(" rHelp", "") +
            "</div>",
        );
      if (w.rQuery)
        queueMicrotask(() => {
          if (matrix.isConnected) filterControls(this, w.rQuery);
        });
    } else {
      const empty = body.querySelector(".no-results");
      if (empty) empty.insertAdjacentHTML("beforeend", help.replace(" rHelp", ""));
    }
  }
  rFind(k = "all", back = "Scene") {
    const c = this,
      f = { q: c.el.querySelector(".cs-body input[type=search]")?.value || "", offset: 0, limit: 24 };
    const available = () =>
      Object.entries(c.e).filter(
        ([id, e]) => eligible(id, e) && (k === "all" || id.startsWith(k + ".")),
      );
    const fields = names[k],
      title = "Find a " + fields[0].replace(/(^|\s)(?!or\b)\w/g, (s) => s.toUpperCase());
    const entry = (id) => finding(c, id);
    function show(id) {
      const d = entry(id),
        prev = c.el.querySelector(".cs-body input[type=search]");
      if (prev) {
        prev.value = "";
        c.handlers[prev.dataset.input]?.(prev);
      }
      if (d.kind === "sensor") c.readings(c.e[id].kind);
      else if (d.kind === "media_player") {
        if (
          !c.av ||
          !["Set Up Entertainment", "Choose a display"].includes(
            c.el.querySelector("h1")?.textContent.trim(),
          )
        )
          c.entertainment();
        else c.avScreen();
        if (c.e[id].kind === "tv") {
          const display = c.el.querySelector(".cs-body .cs-row");
          if (display) c.handlers[display.dataset.c]?.();
        }
      } else if (c.work?.k === d.kind && c.el.querySelector(".cs-grid.labels")) {
        if (!c.work.choices.includes(id)) c.work.choices.push(id);
        c.work.rQuery = "";
        c.matrix(true);
      } else c.configure(d.kind);
      queueMicrotask(() => {
        let target = [...c.el.querySelectorAll(".cs-grid")].find((row) => row.dataset.id === id);
        target ??= [...c.el.querySelectorAll("[data-find]")].find((el) =>
          el.dataset.find.includes(id),
        );
        if (!target)
          target = [...c.el.querySelectorAll(".cs-row")].find((el) =>
            el.textContent.includes(c.e[id].name),
          );
        if (target) {
          if (target.closest("details")) target.closest("details").open = true;
          target.scrollIntoView({ block: "center" });
          target.querySelector("input,button")?.focus({ preventScroll: true });
          target.animate?.([{ background: "#ffda9438" }, { background: "transparent" }], {
            duration: 1550,
          });
        }
      });
    }
    function browse(msg = "") {
      const b = actions(c);
      const { box } = sheet(
        c,
        title,
        "<p>Let’s find the " +
          fields[0] +
          ' you expected to see.</p><input type="search" placeholder="Search by room or device" aria-label="Search by room or device" value="' +
          esc(f.q) +
          '">' +
          (msg ? '<p role="status">' + esc(msg) + "</p>" : "") +
          '<div class="rMatches"></div>',
        b(I("back", 15) + "Back to " + esc(back), () => {}, "link") +
          b("Recheck Devices", () => check(), "soft"),
      );
      const input = box.querySelector("input"),
        matches = box.querySelector(".rMatches"),
        baseCount = c._rActions.length;
      function fill() {
        c._rActions.length = baseCount;
        const result = available()
          .map(([id]) => entry(id))
          .filter((x) => match([x.alias, c.e[x.id].name, x.area, x.zone?.name].join(" "), f.q))
          .sort(
            (a, b) => Number(b.loc) - Number(a.loc) || cmp(a.alias, b.alias) || cmp(a.area, b.area),
          );
        let prev = "";
        matches.innerHTML =
          result
            .slice(0, f.limit)
            .map((x) => {
              const h = x.loc ? "In your rooms" : "Other devices",
                head = h !== prev ? c.heading(h) : "";
              prev = h;
              return (
                head +
                b(
                  "<i>" +
                    I(x.type[2], 19) +
                    "</i><span><b>" +
                    esc(c.e[x.id].name) +
                    "</b><small>" +
                    esc(x.area + " · " + x.reason) +
                    "</small></span>" +
                    I("next", 17),
                  () => {
                    f.offset = box.querySelector(".rContent").scrollTop;
                    detail(x.id);
                  },
                  "cs-row",
                )
              );
            })
            .join("") +
            (result.length > f.limit
              ? b(
                  "Show more",
                  () => {
                    f.offset = box.querySelector(".rContent").scrollTop;
                    f.limit += 24;
                    browse();
                  },
                  "link",
                )
              : "") ||
          "<p>I couldn’t confirm a match. Check the device’s name, area and availability in Home Assistant, then recheck.</p>";
      }
      input.oninput = () => {
        f.q = input.value;
        f.limit = 24;
        fill();
      };
      fill();
      box.querySelector(".rContent").scrollTop = f.offset;
    }
    function detail(id, msg = "") {
      const d = entry(id),
        b = actions(c),
        e = c.e[id];
      const route =
        d.route === "rooms"
          ? "Review Rooms"
          : d.route === "filter"
            ? "Clear Filter"
            : d.route === "show"
              ? "Show in " + d.type[1]
              : "";
      const jump = () => {
        if (d.route !== "rooms") return show(id);
        const origin = c.el.querySelector(".cs-body");
        const y = origin.scrollTop,
          wasMatrix = !!origin.querySelector(".cs-grid.labels");
        const inEntertainment = k === "media_player";
        if (wasMatrix || inEntertainment) {
          c.rRoomReturn = (applied) => {
            c.rRoomReturn = null;
            if (wasMatrix) {
              const w = c.work;
              if (applied) {
                const ids = [...new Set([...c.candidates(w.k), ...c.ids(w.k)])];
                w.choices = ids;
                for (const group of [w.all, w.main])
                  for (const id of group) if (!ids.includes(id)) group.delete(id);
              }
              c.matrix();
            } else c.avScreen();
            c.el.querySelector(".cs-body").scrollTop = y;
          };
        }
        c.rooms(true);
      };

      sheet(
        c,
        e.name,
        "<p>" +
          esc(d.area + " · " + (e.kind || d.type[0])) +
          "</p>" +
          (msg ? '<p class="rSuccess" role="status">' + esc(msg) + "</p>" : "") +
          c.heading("Why isn’t it available?") +
          "<p>" +
          esc(d.reason) +
          "</p>" +
          c.heading("What can I do?") +
          "<p>" +
          esc(d.action) +
          "</p>" +
          (route ? b(esc(route), jump, "primary") : "") +
          (c.card.d.admin
            ? "<details><summary>Device Details</summary><code>" + esc(id) + "</code></details>"
            : "") +
          b("Results", () => browse(), "link"),
        b(I("back", 15) + "Back to " + esc(back), () => {}, "link") +
          b("Recheck Devices", () => check(id), "soft"),
      );
    }
    async function check(id) {
      const before = new Set(c.options);
      const back = () => (id && c.e[id] ? detail(id) : browse());
      try {
        const raw = await c.card.studioRequest("");
        if (!c.current()) return;
        if (raw.revision !== c.s.revision || raw.digest !== c.s.digest)
          throw Error("Your profile changed. Reopen Compose before saving.");
        const updated = c.card.studioDraft(raw);
        // Refresh discovery only. Keep the existing form, draft, uploads, catalog and unsaved choices.
        for (const key of ["areas", "areaInfo", "floors", "entities"])
          if (updated[key]) c.s[key] = updated[key];
        c.e = raw.entities;
        c.meta = raw.areaInfo || {};
        c.options = Object.keys(c.e).filter((key) => {
          const row = c.e[key];
          return (
            !row.reason ||
            (row.reason === "Offline" && key.startsWith("media_player.") && row.kind === "tv")
          );
        });
        const added = c.options.filter((key) => !before.has(key));
        for (const key of added) (c.rRecovered ??= new Set()).add(key);
        const body = c.el.querySelector(".cs-body"),
          y = body.scrollTop;
        if (body.querySelector(".cs-grid.labels")) {
          const w = c.work;
          w.choices = [
            ...new Set([...c.candidates(w.k), ...w.choices.filter((i) => eligible(i, c.e[i]))]),
          ];
          c.matrix(true);
        } else if (body.querySelector(".rPicker")) c.resume?.();
        c.el.querySelector(".cs-body").scrollTop = y;
        if (id && eligible(id, c.e[id]))
          detail(id, added.includes(id) ? c.e[id].name + " is now available." : "Devices rechecked.");
        else browse(added.length ? "New devices are available." : "Devices rechecked.");
      } catch (error) {
        if (!c.current()) return;
        const b = actions(c);
        sheet(
          c,
          "Couldn’t recheck devices",
          "<p>Your draft and selections are still here.</p><p>" + esc(error.message) + "</p>",
          b("Back", back) + b("Retry", () => check(id), "primary"),
        );
      }
    }
    browse();
  }
  matrix(...args) {
    const w = this.work;
    if (w && !w.rSeen) {
      w.rSeen = true;
      for (const id of this.rRecovered || [])
        if (!this.ids(w.k).includes(id)) {
          w.all.delete(id);
          w.main.delete(id);
        }
    }
    return super.matrix(...args);
  }
}
