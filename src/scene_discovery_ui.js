/**
 * Both discovery screens render the controller's authorized snapshot. They
 * never request equipment state or modify a device, scene or scan directly.
 */
class SceneDiscoveryUI {
  static roles = {
    tv: "Television", player: "Streaming player", receiver: "AV receiver",
    audio: "Audio device", speaker: "Speaker", soundbar: "Soundbar",
    smartDisplay: "Smart display", projector: "Projector", console: "Game console",
    external: "External audio", input: "Input only", group: "Speaker group",
    service: "Media service", unknown: "Unknown",
  };
  static icons = {
    tv: "tv", player: "play", receiver: "receiver", audio: "cast", speaker: "speaker",
    soundbar: "volume", smartDisplay: "tv", projector: "tv", console: "game",
    external: "speaker", input: "tv", group: "zones", service: "music", unknown: "layers",
  };
  static shapes = {
    apple: '<path stroke="none" fill="currentColor" d="M17 12.6c0-2 1.3-3.4 2.5-4.1-1-1.4-2.5-2.2-4-2.2-1.7 0-2.6.9-3.7.9-1 0-2.1-.9-3.6-.8C5.1 6.4 3 9 3 12.5c0 2.9 1.5 6.4 3.2 8.4 1 1.2 1.7 1.5 2.5 1.5 1.2 0 1.9-.8 3.5-.8 1.5 0 2.1.8 3.5.8 1.1 0 2-.6 3-1.9.7-1 1.5-2.5 1.9-3.6-2.2-.7-3.6-2.3-3.6-4.3M16 1c-2.2.1-4.8 2.4-4.6 5 2.2.2 4.8-2.3 4.6-5"/>',
    google: '<path stroke="none" fill="currentColor" d="M21.7 10H12v4h5.6a6 6 0 1 1-1.6-6.5l3-3A10.2 10.2 0 1 0 22 12z"/>',
    speaker: '<rect x="5" y="2" width="14" height="20" rx="3"/><circle cx="12" cy="14" r="4"/><circle cx="12" cy="6" r=".7"/>',
    receiver: '<rect x="2" y="5" width="20" height="13" rx="2"/><path d="M5 10h8M5 13h4M6 19h2m8 0h2"/><circle cx="17" cy="12" r="2"/>',
    refresh: '<path d="M20 3v7h-7m7-1a8.5 8.5 0 1 0 .2 6"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  };

  constructor(composer, dispatch) {
    this.c = composer;
    this.dispatch = dispatch;
    this.positions = {};
    this.revision = 0;
  }

  icon(kind, size = 20) {
    if (!Object.hasOwn(SceneDiscoveryUI.shapes, kind)) return renderIcon(kind, size);
    return `<svg class="icon" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
      ${SceneDiscoveryUI.shapes[kind]}</svg>`;
  }

  deviceIcon(row) {
    if (isNativeIcon(row.icon) && customElements.get("ha-icon")) return renderIcon(row.icon, 22);
    const role = row.type || row.role;
    if (role === "player") {
      const platform = this.integration(row);
      const brand = platform.includes("Apple TV") ? "apple" : platform.includes("Android TV Remote") ? "google" : "";
      if (brand) return this.c.card.d?.playerPaths?.[brand]
        ? renderIcon(this.c.card.deviceGlyph(brand), 22) : this.icon(brand, 22);
    }
    return this.icon(SceneDiscoveryUI.icons[role] || "layers", 22);
  }

  // Only static markup or escaped values may be passed as body and attributes.
  button(action, body, cls = "", id = "", label = "", attrs = "") {
    return `<button type="button" data-sd="${action}" data-id="${escapeHtml(id)}" class="${cls}"
      ${label ? `aria-label="${escapeHtml(label)}"` : ""} ${attrs}>${body}</button>`;
  }

  primary(action, name, disabled = false) {
    return this.button(action, name + renderIcon("next", 17), "primary", "", "", disabled ? "disabled" : "");
  }

  pair(label, value) {
    return `<div class="pair"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`;
  }

  note(text) {
    return text ? `<p class="sdHint">${escapeHtml(text)}</p>` : "";
  }

  count(n, word, plural = word + "s") {
    return `${Number(n) || 0} ${n === 1 ? word : plural}`;
  }

  row(action, title, detail, icon, id = "", suffix = "") {
    return this.button(action, `<i>${icon}</i><span><b>${escapeHtml(title)}</b>
      ${detail ? `<small>${escapeHtml(detail)}</small>` : ""}</span>${suffix || renderIcon("next", 16)}`, "cs-row", id);
  }

  focusKey(el) {
    return el?.dataset?.sd ? [el.dataset.sd, el.dataset.id] : null;
  }

  restoreFocus(key, scope = this.main) {
    if (!key || !scope) return false;
    const target = [...scope.querySelectorAll("button[data-sd]:enabled")].find(
      (btn) => btn.dataset.sd === key[0] && btn.dataset.id === key[1],
    );
    target?.focus({ preventScroll: true });
    return !!target;
  }

  position() {
    const { el } = this.c;
    const active = el.getRootNode().activeElement;
    return {
      outer: el.scrollTop, top: this.main?.querySelector(".cs-body")?.scrollTop || 0,
      focus: this.origin || this.focusKey(active),
    };
  }

  invalidate() {
    this.revision++;
    if (!this.pop) return;
    this.pop.close();
    this.pop.remove();
    this.pop = null;
    this.dialog = null;
    this.preview = null;
    this.backDetail = null;
    this.main?.querySelector('[aria-expanded="true"]')?.setAttribute("aria-expanded", "false");
    this.restoreFocus(this.origin);
    this.origin = null;
  }

  destroy() {
    this.invalidate();
    if (this.main) this.main.onclick = null;
    this.main = this.model = null;
    this.positions = {};
  }

  handleClick(event) {
    const button = event.target.closest("button[data-sd]");
    if (!button || button.disabled || !this.c.current() || this.c.busy) return;
    // Some touch browsers leave the old element focused after a tap.
    if (this.c.el.getRootNode().activeElement !== button) button.focus({ preventScroll: true });
    this.c.run(() => this.act(button.dataset.sd, button.dataset.id, button));
  }

  render(model, position) {
    const { c } = this;
    if (!c.current()) return;
    const choose = model.page === "choose";
    const changed = !this.main?.isConnected || this.main.classList.contains("sdChoose") !== choose;
    if (this.main?.isConnected) this.positions[this.main.classList.contains("sdChoose") ? "choose" : "discover"] = this.position();
    const pos = position || this.positions[model.page];
    this.model = model;
    if (changed) {
      this.invalidate();
      c.page("Compose", "Entertainment", "", () => this.dispatch("back"));
      c.top = c.btn(renderIcon("back", 16) + " Back", c.back, "soft") +
        "<small>ENSEMBLE</small>" + c.btn("Close", () => this.dispatch("close"), "soft");
      c.mount("");
      this.main = c.el.querySelector("main");
      this.main.className = choose ? "sdPage sdChoose" : "sdPage scanGrid";
      this.main.onclick = (event) => this.handleClick(event);
      if (c.d?.background) c.el.querySelector(".cs-photo")?.classList.add("photo");
    }
    const active = c.el.getRootNode().activeElement;
    const hadListFocus = active?.classList?.contains("cs-body");
    this.main.innerHTML = choose ? this.choose() : this.discovery();
    const body = this.main.querySelector(".cs-body");
    if (this.pop?.open) this.refreshDialog();
    else if (!this.restoreFocus(pos?.focus)) {
      if (hadListFocus && !changed) body.focus({ preventScroll: true });
      else if (changed || !active?.isConnected) this.main.querySelector("h1").focus({ preventScroll: true });
    }
    body.scrollTop = pos?.top || 0;
    c.el.scrollTop = pos?.outer || 0;
  }

  get tag() {
    const scene = this.c.d?.title?.trim();
    return `<div class="cs-tag">Compose${scene ? " · " + escapeHtml(scene) : ""}</div>`;
  }

  get defer() {
    const { edited, selected, ignored } = this.model;
    return this.button("later", edited || selected.length || ignored.length ? "Finish Later" : "Set Up Later", "soft");
  }

  get additions() {
    return `<div class="wrapline addChoices">
      ${this.button("addManual", renderIcon("plus", 16) + "Add Equipment", "link")}
      ${this.button("browseAreas", "Browse Other Areas", "link")}</div>`;
  }

  integration(row) {
    return row.integrations?.filter(Boolean).join(" + ") || row.integration || "Name unavailable";
  }

  displayType(role) {
    return Object.hasOwn(SceneDiscoveryUI.roles, role) ? SceneDiscoveryUI.roles[role] : "Unknown";
  }

  remote(row) {
    const { remoteCount, availableCount, remoteStatus } = row;
    if (remoteCount > 1) {
      return avJoin(this.count(remoteCount, "remote"), remoteStatus === "multiple" || availableCount == null ? "Availability unknown" : availableCount + " available");
    }
    if (remoteStatus === "unknown") return "Availability unknown";
    if (remoteStatus === "multiple") return "Multiple remotes";
    if (remoteStatus) return remoteStatus[0].toUpperCase() + remoteStatus.slice(1);
    return !remoteCount ? "" : availableCount == null ? "Availability unknown" : availableCount ? "Available" : "Unavailable";
  }

  sourceLabels(row) {
    const names = row.sources?.filter((s) => s.kind !== "app").map((s) => s.name);
    return [...new Set([...(names || []), ...(row.inputs || [])].filter(Boolean))];
  }

  finding(row) {
    if (row.summary) return row.summary;
    const inputs = this.sourceLabels(row);
    const hdmi = inputs.filter((name) => /^hdmi\b|^hdmi\d/i.test(name)).length;
    const apps = row.appCount || row.apps?.length;
    const channels = row.channelCount || row.channels?.length;
    const facts = avJoin(
      hdmi ? this.count(hdmi, "HDMI input") : inputs.length && this.count(inputs.length, "source"),
      apps ? this.count(apps, "app") : row.observed && "1 app observed",
      channels && this.count(channels, "channel"),
      this.remote(row) === "Available" && "Remote available",
    );
    return avJoin(facts || row.evidence || this.integration(row), row.earlier && "Earlier scan", row.partial && "Partial results");
  }

  identity(row) {
    const room = row.room || "Unassigned", name = row.name || this.displayType(row.role);
    const label = name.toLowerCase().startsWith(room.toLowerCase() + ":") ? name : room + ": " + name;
    return row.model && !label.toLowerCase().includes(row.model.toLowerCase()) ? label + " (" + row.model + ")" : label;
  }

  result(row, n, group) {
    const title = this.identity(row);
    const details = this.button("info", `<span class="seq">${n}</span><span><b>${escapeHtml(title)}</b>
      <small>${escapeHtml(this.finding(row))}</small></span>${renderIcon("next", 16)}`, "resultRow",
      row.id, "Details for " + row.name + " · " + group, 'aria-haspopup="dialog" aria-expanded="false"');
    const ignore = this.button("ignore", "Ignore", "ignoreEntry", row.id, "Ignore " + row.name + " for this scene");
    return `<div class="entryLine">${details}${ignore}</div>`;
  }

  discovery() {
    const { entries, busy, read, rooms, found, total, checked, partial, ignored, saved, beta, message } = this.model;
    const sections = [
      ["on", "On now", "On now"], ["cast", "Identified via Cast", "Via Cast"],
      ["off", "Reported off", "Reported off"], ["unavailable", "Unavailable", "Unavailable"],
      ["unknown", "Unknown", "Unknown"],
    ];
    const groups = new Map(sections.map(([key]) => [key, []]));
    for (const row of entries) (groups.get(row.group) || groups.get("unknown")).push(row);
    let n = 0;
    const rows = sections.map(([key, label]) => {
      const group = groups.get(key);
      return group.length ? `<h3>${label} · ${group.length}</h3>` + group.map((row) => this.result(row, ++n, label)).join("") : "";
    }).join("");
    const stats = sections.slice(0, 4).map(([key, , name]) =>
      `<div><b>${groups.get(key).length}</b><span>${name}</span></div>`).join("");
    const off = groups.get("off").length > 0;
    const count = this.count(entries.length, "entry", "entries");
    const scope = this.count(new Set(entries.map((row) => row.room).filter(Boolean)).size, "room");
    const extras = [entries.some((row) => row.zone) && "zones", entries.some((row) => row.cast) && "Cast"].filter(Boolean);
    const status = busy ? "Scanning your scene" : !read ? "Discovery cleared" : partial ? "Partial results" : "Scan complete";
    const progress = total ? `${Number(checked) || 0} of ${this.count(total, "device")} checked` : "Checking your rooms…";
    const heading = busy ? progress : read ? this.count(found, "device") + " found" : "Ready to scan";
    const summary = busy ? "Checking " + (rooms.join(" and ") || "your scene") + "…"
      : !read ? "Your scene draft is unchanged." : !entries.length ? "No results in these rooms"
      : count + " across " + scope + (extras.length ? " · Includes " + extras.join(" and ") : "");
    const reminder = "Ensemble remembers what it discovers with each scan.";
    const advice = busy ? "Ensemble checks for inputs, apps, channels and controls. You can continue with equipment off."
      : !read ? "Your choices are still here. Select <b>Scan Again</b> to check these rooms."
      : !entries.length ? "Add equipment by hand or browse other areas."
      : off ? "Turn on any devices listed under <b>Reported Off</b>, then select <b>Scan Again</b> to continue building your equipment profile."
      : reminder;
    const disabled = busy || !read;
    const exportHint = busy ? "Available when the scan finishes." : "Scan again to export diagnostics.";
    const exportButton = beta ? this.button("diagnostics", this.icon("download", 15) + "Export Diagnostics",
      "link exportDiscovery", "", "", disabled ? 'disabled aria-describedby="sd-export-hint"' : 'aria-haspopup="dialog"') +
      (disabled ? `<small id="sd-export-hint">${exportHint}</small>` : "") : "";
    const empty = busy ? "Checking your rooms…" : read ? "No equipment found."
      : "Discovery results cleared. Scan again or continue with your existing choices.";
    return `<section class="cs-panel stage">
      ${this.tag}<h1 tabindex="-1">Discover Your Equipment</h1><div class="tagline">Let’s set the stage for entertainment.</div>
      <div class="scanArt" aria-hidden="true"><div class="landscape">${busy ? '<i class="pulse"></i>' : renderIcon(read ? "check" : "search", read ? 44 : 34)}</div></div>
      <div class="reading" role="status"><h3>${status}</h3><h2>${heading}</h2><small>${escapeHtml(summary)}</small></div>
      ${busy ? `<progress aria-label="Devices checked" max="${Number(total) || 1}" value="${Number(checked) || 0}"></progress>` : ""}
      ${read ? `<div class="scanStats" aria-label="Discovery entries by status">${stats}</div>` : ""}
      <div class="instructions"><p>${advice}</p>${off && !busy && read ? `<p>${reminder}</p>` : ""}</div>
      <div class="scanActions">
        ${this.button("scan", this.icon("refresh", 17) + (busy ? "Scanning…" : "Scan Again"), "soft rescan", "", "", busy ? "disabled" : "")}
        ${this.button("clear", "Clear Discovery Results", "subtle", "", "", !read && !busy ? "disabled" : "")}
      </div>${exportButton}</section>
      <section class="cs-panel inventory">
        <div class="between resultHead"><h2>Equipment</h2><span>${count} discovered</span></div>
        <small>${escapeHtml(rooms.join(" · "))}</small>
        <div class="cs-body" tabindex="0" aria-label="Scene discovery results">
          ${saved ? this.row("saved", "Saved equipment", "Reuse saved connections.", renderIcon("layers", 21)) : ""}
          ${rows || `<p class="emptyScan">${empty}</p>${busy ? "" : this.additions}`}
        </div>
        <div class="resultHint"><small>${rows ? "Open an entry for details. Ignore hides it for this scene." : ""}</small>
          ${ignored.length ? this.button("ignored", `Ignored (${ignored.length})`, "link compact") : ""}</div>
        <div role="alert">${escapeHtml(message || (partial && !busy ? "Some checks were incomplete. Select Scan Again to retry." : ""))}</div>
        <p class="readyChoice">When you’re ready, choose what belongs in your scene.</p>
        <footer>${this.defer}${this.primary("choose", "Choose Equipment", busy && !entries.length && !this.model.choices.length)}</footer>
      </section>`;
  }

  picker(row, i) {
    const selected = this.model.selected.includes(row.id);
    const type = this.displayType(row.type || row.role);
    const corrected = row.type && row.type !== row.role;
    const desc = "sd-type-" + i;
    const title = row.manual ? `<span class="manualType" id="${desc}">${escapeHtml(type)}</span>`
      : this.button("editType", escapeHtml(type) + renderIcon("down", 13), "typeLink" + (corrected ? " corrected" : ""),
        row.id, "Change device type for " + row.name + ", " + type, `id="${desc}" aria-haspopup="dialog"`);
    const body = `<i>${this.deviceIcon(row)}</i><b>${escapeHtml(row.name)}</b>
      <span class="check">${selected ? renderIcon("check", 16) : ""}</span>`;
    const toggle = this.button("toggle", body, "pickdev", row.id, row.name,
      `role="checkbox" aria-checked="${selected}" aria-describedby="${desc}"`);
    const info = this.button("info", renderIcon("info", 20), "ico", row.id, "Details for " + row.name,
      'aria-haspopup="dialog" aria-expanded="false"');
    return `<div class="pickline${selected ? " marked" : ""}">${toggle}${title}${info}</div>`;
  }

  areas(rows, format) {
    // Keep the scene's area order and the order supplied within each area.
    const groups = new Map(this.model.rooms.map((room) => [room, []]));
    const manual = [];
    for (const row of rows) {
      if (row.manual) manual.push(row);
      else {
        const room = row.room || "Unassigned";
        if (!groups.has(room)) groups.set(room, []);
        groups.get(room).push(row);
      }
    }
    let i = 0;
    return [...groups, ["Added by you", manual]].filter(([, items]) => items.length)
      .map(([title, items]) => `<section class="pickArea" aria-label="${escapeHtml(title)}">
        <h3>${escapeHtml(title)}</h3>${items.map((row) => format(row, i++)).join("")}</section>`).join("");
  }

  choose() {
    const { choices, selected, message } = this.model;
    const steps = ["Discovery", "Choose Equipment", "Connections", "Favorites", "Review"]
      .map((label, i) => this.button(i ? "step" : "discover", "<span></span>", i < 2 ? "on" : "", String(i),
        label, i ? "disabled" + (i === 1 ? ' aria-current="step"' : "") : "")).join("");
    const total = choices.length;
    const n = choices.filter((row) => selected.includes(row.id)).length;
    const list = this.areas(choices, (row, i) => this.picker(row, i));
    return `<section class="cs-intro">${this.tag}
      <h1 tabindex="-1">Entertainment</h1><p>Which equipment belongs in this scene?</p>
      <p class="gold">You can include devices even when they’re off.</p></section>
      <section class="cs-panel"><div class="cs-body">
        <div class="steps"><h3>Choose Equipment</h3><span>2 of 5</span></div>
        <div class="stepbar">${steps}</div>
        ${list || this.note("Add equipment by hand or browse other areas. You can also go back to Discovery.")}
        ${this.additions}
      </div><div role="alert">${escapeHtml(message)}</div>
      <footer><div class="footcol">
        <div class="between pickSummary"><small aria-live="polite">${n} selected</small>
        ${total ? this.button("all", n === total ? "Deselect all" : "Select all", "link compact") : ""}</div>
        <div class="footrow">${this.defer}${this.primary("connections", "Connections", !n)}</div>
      </div></footer></section>`;
  }

  // One native modal hosts details, its read-only previews and the short forms.
  // A native Back gesture, Escape and Done all return to the same prior focus.
  modal(kind, id, title, content, footer, back = false) {
    if (!this.pop) {
      this.origin = this.focusKey(this.c.el.getRootNode().activeElement);
      this.pop = document.createElement("dialog");
      this.pop.className = "sdModal";
      this.pop.setAttribute("aria-labelledby", "sd-modal-title");
      this.pop.onclick = (e) => this.handleClick(e);
      // Search inputs ordinarily consume Escape to clear a query first.
      // Keep a single Back action consistent with the dialog's Done button.
      this.pop.onkeydown = (e) => {
        if (e.key === "Escape" && e.target.type === "search" && !e.isComposing) {
          e.preventDefault();
          if (!this.c.busy) this.dismiss();
        }
      };
      this.pop.oncancel = (e) => {
        e.preventDefault();
        if (!this.c.busy) this.dismiss();
      };
      this.c.el.append(this.pop);
    }
    this.dialog = { kind, id };
    this.pop.innerHTML = `<div class="modalHead">
      ${back ? this.button("dismiss", renderIcon("back", 20), "ico", "", "Go back") : ""}
      <h2 id="sd-modal-title" tabindex="-1">${escapeHtml(title)}</h2>
      ${this.button("dismiss", renderIcon("close", 20), "ico", "", "Close dialog")}</div>
      <div class="inside">${content}<div role="alert"></div></div>
      ${footer ? `<footer>${footer}</footer>` : ""}`;
    if (!this.pop.open) this.pop.showModal();
    this.pop.querySelector("h2").focus({ preventScroll: true });
  }

  dismiss() {
    if (this.dialog?.kind === "diagnostics") this.dispatch("cancelDiagnostics");
    const detail = this.backDetail;
    if (detail) {
      this.backDetail = null;
      const row = this.find(detail.id);
      if (row) {
        this.details(row);
        this.pop.querySelector(".inside").scrollTop = detail.scroll;
        this.restoreFocus([detail.kind, detail.id], this.pop);
        return;
      }
    }
    this.invalidate();
  }

  find(id) {
    const { page, entries, choices } = this.model;
    return (page === "choose" ? choices : entries).find((row) => row.id === id);
  }

  refreshDialog() {
    const { kind, id } = this.dialog;
    const row = id && this.find(id);
    if (id && !row) return this.invalidate();
    if (kind === "diagnostics") return this.invalidate();
    if (kind !== "info" && kind !== "apps" && kind !== "channels") return;
    const source = [...this.main.querySelectorAll('[data-sd="info"]')].find((btn) => btn.dataset.id === id);
    source?.setAttribute("aria-expanded", "true");
    const active = this.c.el.getRootNode().activeElement;
    const focus = this.focusKey(active);
    const old = this.pop.querySelector("input");
    const scroll = this.pop.querySelector(".inside").scrollTop;
    if (kind === "info" || !row[kind]?.length) {
      this.backDetail = null;
      this.details(row);
    } else this.catalog(row, kind);
    const input = this.pop.querySelector("input");
    if (old && input) {
      input.value = old.value;
      input.oninput();
    }
    if (active === old && input) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(old.selectionStart, old.selectionEnd);
    } else this.restoreFocus(focus, this.pop);
    this.pop.querySelector(".inside").scrollTop = scroll;
  }

  controls(row) {
    const names = {
      turn_on: "Power", turn_off: "Power", select_source: "Input selection", volume_set: "Volume",
      volume_step: "Volume", volume_mute: "Mute", play: "Playback", pause: "Playback", stop: "Playback",
      play_media: "Playback", next_track: "Playback", previous_track: "Playback", seek: "Playback",
      browse_media: "Media browsing", select_sound_mode: "Sound modes", grouping: "Grouping",
      shuffle_set: "Shuffle", repeat_set: "Repeat", enqueue: "Queue",
    };
    const labels = (row.controls || []).map((s) => Object.hasOwn(names, s) ? names[s] : s.includes("_") ? displayTitle(s) : s);
    const order = ["Power", "Input selection", "Volume", "Mute", "Playback", "Media browsing", "Sound modes"];
    return [...new Set([...order.filter((name) => labels.includes(name)), ...labels])].join(" · ") || "None reported";
  }

  sources(row) {
    const names = this.sourceLabels(row);
    const missing = Math.max(0, (row.sourceCount || 0) - names.length);
    if (!names.length && !missing) return "";
    const items = names.map((name) => {
      const active = row.activeInput === name && row.group === "on" && !this.model.busy;
      return `<span class="sourceName${active ? " active" : ""}">${escapeHtml(name)}
        ${active ? "<strong>Active</strong>" : ""}</span>`;
    }).join("");
    return `<div class="pair sources"><span>Sources</span><div class="sourceSet">${items}
      ${missing ? `<small>${this.count(missing, "label")} unavailable</small>` : ""}</div></div>`;
  }

  listInfo(row, kind) {
    const apps = kind === "apps";
    const items = (row[kind] || []).filter((item) => item?.name || (!apps && item?.number != null));
    const count = Math.max(items.length, (apps ? row.appCount : row.channelCount) || 0);
    const title = this.count(count, apps ? "App" : "Channel") + " Discovered";
    const earlier = items.some((item) => item.earlier);
    const partial = count > items.length || row[kind + "Partial"] || row.partial;
    const icon = renderIcon(apps ? "apps" : "broadcast", 21);
    return { items, count, title, earlier, partial, icon };
  }

  catalogRows(row) {
    let content = "";
    for (const kind of ["channels", "apps"]) {
      const { items, count, title, earlier, partial, icon } = this.listInfo(row, kind);
      if (!count) continue;
      if (!items.length) {
        content += `<div class="catalogNote">${icon}<span><b>${title}</b>
          <small>Only the count was reported. Names are unavailable.</small></span></div>`;
        continue;
      }
      const hint = avJoin("Preview " + kind, earlier && "Earlier scan",
        count > items.length ? this.count(items.length, "name") + " available" : partial && "Partial list");
      content += this.row(kind, title, hint, icon, row.id);
    }
    if (row.observed && !row.apps?.length && !row.appCount) {
      const name = typeof row.observed === "string" ? row.observed : row.observed.name;
      content += `<div class="catalogNote">${renderIcon("apps", 20)}
        <span><b>1 App Observed</b><small>${escapeHtml(name || "Name unavailable")} · Active app only</small></span></div>`;
    }
    return content ? "<h3>Apps &amp; Channels</h3>" + content : "";
  }

  details(row) {
    const discover = this.model.page === "discover";
    let content;
    if (row.manual) {
      content = this.note(row.role === "external" ? "External audio output · Manual volume"
        : "Input-only source · Use the original controller.");
    } else {
      const remote = this.remote(row);
      const state = row.state === "off" ? "Home Assistant reports Off" :
        !row.state || row.state === "unknown" ? "Current state unknown" :
        row.state[0].toUpperCase() + row.state.slice(1);
      content = this.pair("Room", row.room || "Unassigned") + this.pair("Last scan", state) +
        this.pair("Home Assistant Integration", this.integration(row)) +
        (row.model ? this.pair("Model / name", row.model) : "") +
        this.pair("Reported controls", this.controls(row)) +
        (remote ? this.pair(row.remoteCount > 1 ? "Remotes" : "Remote", remote) : "") + this.sources(row) +
        this.note(row.earlier ? "Some details come from an earlier scan. Controls may be unavailable." : "") +
        this.note(row.note || (row.partial ? "Some details couldn’t be read. Select Scan Again to retry." : "")) +
        this.catalogRows(row);
    }
    const secondary = discover ? this.button("ignore", "Ignore for This Scene", "soft", row.id)
      : row.manual ? this.button("remove", "Remove", "soft", row.id) : "";
    this.modal("info", row.id, row.name, `<div class="deviceInfo">${content}</div>`,
      secondary + this.button("dismiss", "Done", "primary"));
  }

  appIcon(item, marks) {
    const id = marks.get(item.name?.trim().toLocaleLowerCase());
    const card = this.c.card;
    if (id && card.d?.artwork?.[id]) return card.mark(id);
    const symbol = isNativeIcon(item.icon) && customElements.get("ha-icon") ? item.icon : "apps";
    return `<span class="emptyArt">${renderIcon(symbol, 17)}</span>`;
  }

  catalog(row, kind) {
    const { items, count, title, earlier, partial } = this.listInfo(row, kind);
    if (!items.length) return this.dismiss();
    if (!this.backDetail) this.backDetail = { id: row.id, kind, scroll: this.pop.querySelector(".inside").scrollTop };
    const apps = kind === "apps";
    const marks = new Map(Object.entries(this.c.card.d?.catalog || {}).map(([id, item]) =>
      [String(item[0] || "").trim().toLocaleLowerCase(), id]));
    const allEarlier = items.every((item) => item.earlier);
    const results = items.map((item) => {
      const label = item.earlier && !allEarlier ? "<small>Earlier scan</small>" : "";
      const name = escapeHtml(item.name || "Name unavailable");
      const entry = apps ? `<span class="miniart" aria-hidden="true">${this.appIcon(item, marks)}</span>
        <span>${name}${label}</span>` : `<span>${escapeHtml(item.number)}</span><b>${name}${label}</b>`;
      return `<div class="${apps ? "appEntry" : "pair"}" role="listitem">${entry}</div>`;
    }).join("");
    const kept = earlier ? this.note(allEarlier ? "These entries were kept from an earlier scan."
      : "Some entries were kept from an earlier scan.") : "";
    const incomplete = count > items.length ? this.note(`Showing ${items.length} of ${count} ${kind}.`) :
      partial ? this.note("Partial list. Select Scan Again to check for more.") : "";
    const placeholder = apps ? "Search apps" : "Find a name or channel number";
    this.modal(kind, row.id, title, `<div class="previewDevice">${escapeHtml(avJoin(row.name, row.room))}</div>
      ${incomplete}${kept}<label class="field appSearch">
      <input type="search" placeholder="${placeholder}" aria-label="Search ${kind}" autocomplete="off"></label>
      <div class="filterResults" aria-live="polite" hidden></div><div role="list">${results}</div>`,
      this.button("dismiss", "Done", "primary"), true);
    const input = this.pop.querySelector("input");
    const status = this.pop.querySelector(".filterResults");
    const rows = [...this.pop.querySelectorAll('[role="listitem"]')];
    input.oninput = () => {
      const q = input.value.trim().toLocaleLowerCase();
      let matches = 0;
      rows.forEach((el, i) => {
        el.hidden = !avJoin(items[i].number, items[i].name).toLocaleLowerCase().includes(q);
        if (!el.hidden) matches++;
      });
      status.textContent = !matches ? `No matching ${kind}.` : q ? this.count(matches, "match", "matches") : "";
      status.hidden = !status.textContent;
    };
  }

  select(label, options, value) {
    const rows = options.map(([key, title]) =>
      `<option value="${escapeHtml(key)}"${key === value ? " selected" : ""}>${escapeHtml(title)}</option>`).join("");
    return `<label class="field">${escapeHtml(label)}<select>${rows}</select></label>`;
  }

  get cancel() {
    return this.button("dismiss", "Cancel", "soft");
  }

  editType(row) {
    const options = [["", "Use detected type"], ...Object.entries(SceneDiscoveryUI.roles)
      .filter(([id]) => id !== row.role && !["external", "input", "group", "service"].includes(id))];
    const related = row.paired ? this.pair("Grouped with", row.paired) +
      this.button("separate", "Separate", "link", row.id) : (row.peers || []).map((item) =>
        this.button("match", `<span>${escapeHtml(item.name)}</span><em>Same device</em>`,
          "cs-row matchChoice", item.id)).join("");
    this.modal("editType", row.id, "Device type",
      this.pair("Device", row.name) + this.pair("Room", row.room || "Unassigned") +
      this.pair("Detected type", this.displayType(row.role)) +
      this.select("Use in Ensemble", options, row.type || "") +
      this.note("Changing the type keeps the original scan and Home Assistant settings. You can check any affected routes in Connections.") +
      (related ? "<h3>Device matching</h3>" + related : ""),
      this.cancel + this.button("applyType", "Apply", "primary", row.id));
  }

  manualForm() {
    const types = [["console", "Game console"], ["input", "Other input"], ["external", "External audio · Manual volume"]];
    this.modal("addManual", "", "Add Equipment", this.note("Add the name you want to see in Entertainment.") +
      this.select("Equipment type", types, types[0][0]) +
      '<label class="field">Name<input type="text" autocomplete="off" maxlength="54"></label>' +
      this.note("This creates a manual entry. It adds no remote or playback commands.") +
      this.button("manual", "Set up infrared controls", "link"),
      this.cancel + this.primary("saveManual", "Add to Scene"));
  }

  listOthers() {
    const list = this.areas(this.model.others, (row) => this.row("browse", row.name, this.displayType(row.type || row.role),
      this.deviceIcon(row), row.id, renderIcon("plus", 17)));
    this.modal("browseAreas", "", "Browse Other Areas",
      (list || this.note("No other equipment is available.")) +
      this.row("addManual", "Add Equipment", "Name an unlisted device.", renderIcon("plus", 21)),
      this.button("dismiss", "Done", "primary"));
  }

  listIgnored() {
    this.modal("ignored", "", "Ignored in this scene",
      this.model.ignored.map((row) => this.row("restore", row.name, row.room, this.deviceIcon(row),
        row.id, "<em>Restore</em>")).join("") || this.note("No ignored devices."),
      this.button("dismiss", "Done", "primary"));
  }

  async exclude(row, confirmed = false) {
    const { selected } = this.model;
    if (!confirmed && (row.manual || row.selected || row.linked || selected.includes(row.id))) {
      this.modal("exclude", row.id, `Remove ${row.name}?`,
        this.note(row.manual ? "This removes the manual entry from this scene. Other scenes and saved equipment stay unchanged."
          : "This removes the selection and ignores the entry in this scene. Other scenes and saved equipment stay unchanged."),
        this.cancel + this.button("exclude", row.manual ? "Remove" : "Remove from Scene", "primary", row.id));
      return;
    }
    const rows = [...this.main.querySelectorAll(row.manual ? ".pickdev" : ".resultRow")];
    const i = rows.findIndex((el) => el.dataset.id === row.id);
    const next = this.focusKey(rows[i + 1] || rows[i - 1]);
    this.invalidate();
    await this.dispatch(row.manual ? "remove" : "ignore", row.id);
    if (this.main?.isConnected && !this.restoreFocus(next)) {
      this.main.querySelector('[data-sd="ignored"], [data-sd="addManual"]')?.focus({ preventScroll: true });
    }
  }

  async diagnostics() {
    if (!this.model.beta || !this.model.read || this.model.busy || this.model.page !== "discover") return;
    const version = this.revision;
    const report = await this.dispatch("diagnostics");
    if (!report || !this.c.current() || !this.main?.isConnected || version !== this.revision || !this.model.beta) return;
    this.preview = typeof report === "string" ? report : JSON.stringify(report, null, 2);
    this.modal("diagnostics", "", "Export Diagnostics",
      this.note("Review this file before sharing it. Ensemble saves it to your device. You decide who receives it.") +
      `<pre class="previewJson" tabindex="0">${escapeHtml(this.preview)}</pre>`,
      this.cancel + this.button("download", "Download JSON", "primary"));
  }

  async download() {
    if (this.dialog?.kind !== "diagnostics" || !this.preview || !this.model?.beta) return;
    const pop = this.pop;
    try {
      if (await this.dispatch("download", "", this.preview)) this.invalidate();
      else if (this.pop === pop) this.failure("Couldn’t download the file. Please try again.");
    } catch {
      if (this.pop === pop) {
        this.invalidate();
        this.failure("Couldn’t verify this report. Review Export Diagnostics again to retry.");
      }
    }
  }

  failure(message) {
    const error = (this.pop || this.main)?.querySelector('[role="alert"]');
    if (error) {
      error.textContent = message;
      error.scrollIntoView({ block: "nearest" });
    }
  }

  async act(action, id, button) {
    const row = this.find(id);
    switch (action) {
      case "dismiss": return this.dismiss();
      case "info":
        if (row) {
          button.setAttribute("aria-expanded", "true");
          this.details(row);
        }
        return;
      case "apps":
      case "channels": return row && this.catalog(row, action);
      case "editType": return row && this.editType(row);
      case "applyType": {
        const value = this.pop.querySelector("select").value;
        this.invalidate();
        return this.dispatch("type", id, value || null);
      }
      case "match": {
        const origin = this.find(this.dialog.id);
        if (!origin?.peers?.some((peer) => peer.id === id)) return this.invalidate();
        this.invalidate();
        return this.dispatch("match", origin.id, id);
      }
      case "separate":
      case "browse":
      case "manual":
        this.invalidate();
        return this.dispatch(action, id);
      case "clear": {
        const scope = this.model.rooms.join(" and ") || "this scene";
        return this.modal("clear", "", "Clear Discovery Results?",
          this.note(`Remove the discovery results for ${scope}. Your choices, ignored entries, connections, favorites and saved equipment will stay in place.`),
          this.cancel + this.button("clearConfirmed", "Clear Discovery Results", "primary"));
      }
      case "clearConfirmed":
        this.invalidate();
        return this.dispatch("clear");
      case "ignore":
      case "remove":
      case "exclude": return row && this.exclude(row, action === "exclude");
      case "ignored": return this.listIgnored();
      case "restore":
        this.invalidate();
        await this.dispatch("restore", id);
        if (this.main?.isConnected && !this.restoreFocus(["info", id])) this.restoreFocus(["scan", ""]);
        return;
      case "browseAreas": return this.listOthers();
      case "addManual": return this.manualForm();
      case "saveManual": {
        const name = this.pop.querySelector("input").value.trim();
        const role = this.pop.querySelector("select").value;
        const duplicate = this.model.choices.some((r) => r.name.toLocaleLowerCase() === name.toLocaleLowerCase());
        if (!name || duplicate) return this.failure("Enter a unique equipment name.");
        this.invalidate();
        return this.dispatch("add", role, name);
      }
      case "diagnostics": return this.diagnostics();
      case "download": return this.download();
      default: return this.dispatch(action, id);
    }
  }
}
