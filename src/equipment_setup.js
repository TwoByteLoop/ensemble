/**
 * Compose and Backstage use the same Studio inventory, staging and review API.
 * A system refers to real equipment by entity, never by room or display name.
 * Keep draft wiring out of the scene payload even when editing in Compose.
 */
const equipmentBookKey = "av:hardware";
const avText = (value) => escapeHtml(String(value ?? ""));
const avCopy = (value) => structuredClone(value);
const avSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const avUnique = (values) => [...new Set(values.filter(Boolean))];
const avJoin = (...parts) => parts.filter(Boolean).join(" · ");
const avCount = (n, label) => (n ? n + " " + label + (n === 1 ? "" : "s") : "");
const avConnection = (db, id, target) =>
  !!db[id]?.input &&
  (db[id].to === target || (db[id].to && db[db[id].to]?.input && db[db[id].to].to === target));
const avAudio = (row) => ["receiver", "speaker", "soundbar"].includes(row?.kind);
const avPlayer = (row) => ["player", "console"].includes(row?.kind);
const avUsed = (s, db) =>
  avUnique([
    s.id,
    db[s.id]?.output,
    db[s.id]?.volume,
    ...(s.sources || []),
    ...(s.sources || []).map((k) => db[k]?.to),
  ]);
function avProblem(s, db) {
  const root = db[s.id];
  if (!root) return "Choose equipment";
  if (avPlayer(root)) return "Connect a display or receiver";
  if (root.kind === "display" && !root.output && !root.audio) return "Choose sound";
  if (avAudio(root) && root.purpose === "watch" && !root.to) return "Connect a display";
  if ((s.sources || []).some((k) => !avConnection(db, k, s.id) || !db[k]?.input)) return "Review inputs";
  for (const app of s.apps || []) {
    const choices = avAppPlayers(s, db, app);
    if (!avAppPlayer(s, choices, app, db)) return "Choose an app player";
  }
  return "";
}
const openHardware = (c) => c._avDraft || c.book?.records.get(equipmentBookKey);
function equipmentNeedsReview(c) {
  const dirty = openHardware(c)?.changed || {},
    db = { ...c.s.common.equipment, ...dirty };
  return !!c.d?.entertainment?.systems?.some((s) => avUsed(s, db).some((k) => dirty[k]));
}
async function equipmentDropObservations(c, draftId) {
  const hardware = openHardware(c);
  let removed = false;
  for (const [source, row] of Object.entries(hardware?.observations || {})) {
    if (draftId && row.draftId !== draftId) continue;
    await c.card.h
      .callWS({ type: "ensemble/observation", action: "stop", source, target: row.target })
      .catch(() => {});
    delete hardware.observations[source];
    removed = true;
  }
  if (removed) await c.book.put(equipmentBookKey, hardware);
}
function equipmentPending(c) {
  const saved = c.s.common.equipment || {};
  return (
    equipmentNeedsReview(c) ||
    !!c.d?.avResume ||
    !!c.d?.entertainment?.systems?.some((s) => avProblem(s, saved))
  );
}
function equipmentReady(c, scene) {
  const saved = c.s.common.equipment || {},
    old = c.d.base?.entertainment;
  const copy = scene.entertainment;
  if (!copy) return;
  const dirty = openHardware(c)?.changed || {};
  copy.systems = copy.systems
    .map((s) =>
      avProblem(s, saved) || avUsed(s, saved).some((id) => dirty[id])
        ? avCopy(old?.systems?.find((x) => x.id === s.id))
        : s,
    )
    .filter(Boolean);
  if (copy.systems.length) {
    if (!copy.systems.some((s) => s.id === copy.default)) copy.default = copy.systems[0].id;
  } else {
    delete scene.entertainment;
    if (c.d.base?.av) scene.av = avCopy(c.d.base.av);
  }
}
function sceneEntertainmentSummary(c) {
  const systems = c.d?.entertainment?.systems;
  if (!systems) return c.d?.avResume ? "Needs Setup" : c.d?.av ? "1 system" : "";
  const db = { ...c.s.common.equipment, ...openHardware(c)?.changed };
  if (systems.length > 1) return avCount(systems.length, "system");
  const s = systems[0];
  if (!s) return "";
  const kind = db[s.id]?.kind;
  return avJoin(
    kind === "display" ? "1 TV" : avAudio(db[s.id]) ? "1 audio system" : "1 player",
    avCount(s.sources?.length, "device"),
    (avProblem(s, db) || c.d.avResume) && "Needs Setup",
  );
}
async function equipmentOpen(c, { backstage = false, state, review = false } = {}) {
  const editor = new DiscoverySetup(c, backstage);
  await editor.open(state, review);
}
const equipmentSummary = sceneEntertainmentSummary;
const openSceneEntertainment = (c, state) => equipmentOpen(c, { state: state || c.d?.avResume });
const openEquipmentLibrary = (c) => equipmentOpen(c, { backstage: true });
const equipmentReview = (c) => equipmentOpen(c, { review: true });

class EquipmentSetup {
  constructor(c, backstage) {
    this.c = c;
    this.backstage = backstage;
    this.frames = [];
    this.hardware = {};
    this.applying = false;
    this.sceneSetup = avCopy(c.d?.entertainment || { systems: [], default: "" });
  }
  get baseline() {
    return this.c.s.common.equipment || {};
  }
  get db() {
    return { ...this.baseline, ...this.hardware.changed };
  }
  get top() {
    return this.frames.at(-1);
  }
  get sceneName() {
    return this.c.d?.title?.trim() || "this new scene";
  }
  get heading() {
    return this.backstage ? "Backstage" : avJoin("Compose", this.c.d?.title);
  }
  get dirty() {
    return !!Object.keys(this.hardware.changed).length;
  }
  entry(id) {
    return this.c.e[id] || {};
  }
  allowed(id) {
    const entity = this.c.e[id];
    return !!entity && (!entity.reason || entity.reason === "Offline");
  }
  name(id) {
    return this.allowed(id) ? this.entry(id).name || id : "Unavailable device";
  }
  model(id) {
    const e = this.entry(id);
    return avUnique([e.manufacturer, e.model, e.model_id]).join(" ") || e.platform || "";
  }
  place(id) {
    const area = this.entry(id).area;
    const room = this.c.s.areas[area] || "Unassigned";
    const floor = this.c.meta[area]?.floor;
    return avJoin(room, searchText(room) === searchText(floor) ? "" : floor);
  }
  onScene(id) {
    return this.backstage || this.c.d.areas.includes(this.entry(id).area);
  }
  ids(domain = "media_player") {
    return Object.keys(this.c.e)
      .filter((k) => k.startsWith(domain + ".") && this.allowed(k))
      .sort((x, y) => cmp(this.name(x), this.name(y)));
  }
  state(id) {
    return this.allowed(id) ? this.c.card.h.states?.[id] : null;
  }
  available(id) {
    return this.allowed(id) && !this.entry(id).reason && this.entry(id).available !== false;
  }
  system(id) {
    return this.sceneSetup.systems.find((s) => s.id === id);
  }
  icon(id) {
    const kind = this.db[id]?.kind;
    if (id?.startsWith("remote.")) return "remote";
    return avAudio(this.db[id])
      ? "volume"
      : kind === "console"
        ? "game"
        : kind === "player"
          ? "remote"
          : "tv";
  }
  ports(id) {
    return avUnique((this.entry(id).inputs || []).filter((x) => typeof x === "string" && x.trim()));
  }
  remoteChoices(id) {
    const e = this.entry(id);
    return !e.equipment
      ? []
      : this.ids("remote").filter((k) => this.available(k) && this.entry(k).equipment === e.equipment);
  }
  device(id, kind) {
    const item = this.db[id];
    if (item) return avCopy(item);
    const remotes = this.remoteChoices(id);
    const e = this.entry(id);
    const row = { kind };
    if (remotes.length === 1) row.remote = remotes[0];
    if (e.apps?.length) row.apps = avCopy(e.apps);
    if (kind === "display" && e.tuner) row.tuner = e.tuner;
    if (kind === "display" && e.channels?.length) row.channels = avCopy(e.channels);
    return row;
  }
  async open(state, review) {
    const c = this.c;
    const hardware = await c.book.get(equipmentBookKey);
    if (!c.current()) return;
    const stored = hardware || c._avDraft;
    this.hardware = stored || { changed: {}, base: {}, observations: {} };
    this.hardware.observations ||= {};
    this.conflicts = Object.keys(this.hardware.changed).filter(
      (id) =>
        !avSame(this.hardware.base[id], this.baseline[id]) &&
        !avSame(this.hardware.changed[id], this.baseline[id]),
    );
    for (const id of Object.keys(this.hardware.changed)) {
      if (avSame(this.hardware.changed[id], this.baseline[id])) delete this.hardware.changed[id];
    }
    c._avDraft = this.hardware;
    if (this.conflicts.length) return this.conflict();
    await Promise.all(
      Object.entries(this.hardware.observations).map(async ([source, row]) => {
        try {
          const status = await this.observe("read", source, row.target);
          if (!status.active && !status.suggestion) delete this.hardware.observations[source];
          else row.suggestion = status.suggestion;
        } catch {
          delete this.hardware.observations[source];
        }
      }),
    );
    if (!c.current()) return;
    if (state?.frames?.length && state.frames.every((f) => this.canResume(f))) {
      this.frames = avCopy(state.frames);
      delete c.d.avResume;
      this.hasLocal = true;
      return this.render();
    }
    if (review) return this.review();
    if (this.backstage) return this.go("library");
    if (this.sceneSetup.systems.length > 1) return this.go("systems");
    if (this.sceneSetup.systems.length) return this.go("summary", { id: this.sceneSetup.systems[0].id });
    if (c.d.av) return this.go("legacy");
    this.addSystem();
  }
  canResume(f) {
    return (
      [
        "library",
        "systems",
        "summary",
        "legacy",
        "reuse",
        "start",
        "choose",
        "display",
        "sound",
        "purpose",
        "connection",
        "inputs",
        "media",
        "speaker",
        "controls",
        "commands",
        "action",
        "favorites",
        "apps",
        "catalog",
        "manualApp",
        "appPlayer",
        "channels",
        "manualChannel",
        "music",
        "rename",
        "identify",
        "preferred",
        "destination",
        "test",
        "appsFor",
        "stationSettings",
        "signal",
      ].includes(f.view) &&
      (!f.id || this.allowed(f.id)) &&
      (!f.target || this.allowed(f.target))
    );
  }
  async persist() {
    if (!this.c.current()) return;
    this.hardware.needsSave = this.dirty;
    if (this.dirty || Object.keys(this.hardware.observations).length || this.hardware.resume)
      await this.c.book.put(equipmentBookKey, avCopy(this.hardware));
    else await this.c.book.drop(equipmentBookKey);
  }
  change(id, value) {
    if (!this.allowed(id)) throw Error("Check access to the selected device.");
    if (avSame(value, this.baseline[id])) {
      delete this.hardware.base[id];
      delete this.hardware.changed[id];
    } else {
      if (!Object.hasOwn(this.hardware.changed, id)) this.hardware.base[id] = avCopy(this.baseline[id]);
      this.hardware.changed[id] = avCopy(value);
    }
    this.hardware.needsSave = this.dirty;
    this.persist();
  }
  remember(force = false) {
    const c = this.c;
    if (!c.current()) return;
    if (this.backstage) {
      if (this.top?.view !== "library" && (this.dirty || this.frames.some((f) => this.modified(f)))) {
        this.hardware.resume = avCopy(this.frames);
        this.persist();
      }
      return;
    }
    const changed = !avSame(this.sceneSetup, c.d.entertainment || { systems: [], default: "" });
    if (changed) c.d.entertainment = avCopy(this.sceneSetup);
    if (changed || force || this.frames.some((f) => this.modified(f))) this.hasLocal = true;
    if (this.hasLocal) c.remember("av", { frames: avCopy(this.frames) });
  }
  putSystem(id, patch = {}) {
    let s = this.system(id);
    if (!s) {
      s = { id, sources: [], apps: [], channels: [], overrides: {}, pins: [] };
      this.sceneSetup.systems.push(s);
      this.sceneSetup.default ||= id;
    }
    Object.assign(s, avCopy(patch));
    return s;
  }
  dropSystem(id) {
    this.sceneSetup.systems = this.sceneSetup.systems.filter((s) => s.id !== id);
    if (this.sceneSetup.default === id) this.sceneSetup.default = this.sceneSetup.systems[0]?.id || "";
  }
  routePlayers(id) {
    const db = this.db;
    return Object.keys(db).filter((k) => this.allowed(k) && avPlayer(db[k]) && avConnection(db, k, id));
  }
  link(id, patch = {}) {
    if (this.backstage) return;
    const connected = this.routePlayers(id);
    const refs = this.sceneSetup.systems.filter(
      (s) =>
        s.id !== id &&
        avConnection(this.db, s.id, id) &&
        (avPlayer(this.db[s.id]) || this.db[s.id]?.purpose === "watch"),
    );
    const s = this.system(id) || this.putSystem(id, { sources: connected });
    for (const ref of refs) {
      s.sources = avUnique([...(s.sources || []), ...(ref.sources || []), ...connected]);
      s.apps = avUnique([...(s.apps || []), ...(ref.apps || [])]);
      s.overrides = { ...ref.overrides, ...s.overrides };
      s.preferred ||= ref.preferred;
      if (!s.preferred) delete s.preferred;
      this.dropSystem(ref.id);
    }
    Object.assign(s, avCopy(patch));
    this.remember();
    return s;
  }
  /** Every route is data, not a closure over a stale form or an HA object. */
  capture() {
    if (this.top) this.top.scroll = this.c.el.querySelector(".cs-body")?.scrollTop || 0;
  }
  go(view, fields = {}, replace = false) {
    this.capture();
    if (replace) this.frames.pop();
    this.frames.push({ view, ...fields });
    return this.render();
  }
  task(view, fields, values) {
    return this.go(view, { ...fields, initial: avCopy(values), work: avCopy(values) });
  }
  modified(f) {
    return !!f?.work && !avSame(f.work, f.initial);
  }
  render() {
    const f = this.top;
    if (!f || !this.c.current()) return;
    this.remember();
    return this[f.view](f);
  }
  pop() {
    this.frames.pop();
    if (!this.frames.length) return this.finish();
    return this.render();
  }
  back() {
    if (!this.modified(this.top)) return this.pop();
    const c = this.c,
      a = actions(c);
    sheet(
      c,
      "Keep your changes?",
      "<p>Your other scene settings will be kept.</p>",
      a("Keep Editing", () => {}) +
        a("Discard Changes", () => this.discardVisit(), "soft av-danger") +
        (this.accept
          ? a(avText(this.accept.label), this.accept.fn, "primary")
          : a("Finish Later", () => this.finish(true), "primary")),
    );
  }
  discardVisit() {
    const c = this.c,
      a = actions(c);
    sheet(
      c,
      "Discard changes to " + (this.taskTitle || "this task") + "?",
      "<p>Your other scene settings will be kept.</p>",
      a("Keep Editing", () => {}) + a("Discard Changes", () => this.pop(), "primary"),
    );
  }
  finish(park = false) {
    if (this.backstage) {
      if (park) {
        this.remember();
        return this.c.close();
      }
      if (this.frames.length && this.top.view !== "library") return this.root("library");
      return this.c.close();
    }
    if (park) {
      this.remember(true);
      this.c.d.avResume = { frames: avCopy(this.frames) };
    } else delete this.c.d.avResume;
    this.c.editor();
  }
  root(view, fields = {}) {
    this.frames = [];
    return this.go(view, fields);
  }
  hub(id) {
    if (this.backstage) return this.root("summary", { id });
    if (this.sceneSetup.systems.length > 1) this.frames = [{ view: "systems" }];
    else this.frames = [];
    return this.go("summary", { id });
  }
  row(...args) {
    return this.c.row(...args);
  }
  linkButton(label, fn, extra = "") {
    return this.c.btn(avText(label), fn, "link " + extra);
  }
  primary(label, fn, disabled = false) {
    return this.c.primary(label, fn, disabled);
  }
  later() {
    return this.linkButton("Finish Later", () => this.finish(true));
  }
  acceptButton(label, fn, disabled = false) {
    this.accept = disabled ? null : { label, fn };
    return this.primary(label, fn, disabled);
  }
  page(tag, title, text = "", id = "", back = () => this.back()) {
    const c = this.c;
    this.taskTitle = title;
    this.accept = null;
    c.page(tag, title, text, back);
    c.resume = () => this.render();
    if (id && this.allowed(id)) c.intro += this.identity(id);
    if (this.backstage)
      c.top =
        c.btn(renderIcon("back", 16) + " Back", back, "soft") +
        "<small>ENSEMBLE</small>" +
        c.btn("Close", () => this.finish(true), "soft");
  }
  mount(content, footer = "") {
    const c = this.c;
    c.mount('<div class="eq-body">' + content + "</div>", footer);
    const area = c.el.querySelector(".cs-body");
    area.scrollTop = this.top?.scroll || 0;
    area.onscroll = () => {
      if (this.top) this.top.scroll = area.scrollTop;
    };
    this.bindDrag?.(area);
  }
  reportedControls(e) {
    const flags = e.features || 0;
    return [
      (flags & 384) === 384 ? "Power" : flags & 128 ? "Power on" : flags & 256 && "Power off",
      flags & 2048 && "Input selection",
      flags & (4 | 1024) && "Volume",
      flags & 8 && "Mute",
      flags & (1 | 16 | 32 | 4096 | 16384) && "Playback",
      flags & 131072 && "Media browsing",
    ].filter(Boolean);
  }
  detailTable(id) {
    if (!this.allowed(id)) return "";
    const e = this.entry(id),
      g = this.db[id] || {};
    const controls = this.reportedControls(e);
    const rows = [
      ["Home Assistant", e.name],
      ["Manufacturer", e.manufacturer],
      ["Model", e.model],
      ["Model number", e.model_id !== e.model && e.model_id],
      ["Integration", e.platform],
      ["Location", this.place(id)],
      ["Availability", e.reason || (e.available === false ? "Unavailable" : "Available")],
      ["Controls", controls.join(" · ")],
      ["Entity", id],
      ["Remote", this.allowed(g.remote) && g.remote],
    ];
    return (
      "<dl>" +
      rows
        .filter(([, value]) => value)
        .map(([field, value]) => "<dt>" + field + "</dt><dd>" + avText(value) + "</dd>")
        .join("") +
      "</dl>"
    );
  }
  details(id) {
    if (!this.allowed(id)) return "";
    return (
      '<details class="eq-info"><summary aria-label="' +
      avText("Device details for " + this.name(id)) + '">' +
      renderIcon("info", 19) + "</summary>" + this.detailTable(id) + "</details>"
    );
  }
  identity(id) {
    return (
      '<div class="eq-identity">' +
      avText(avJoin(this.model(id), this.place(id))) +
      this.details(id) +
      "</div>"
    );
  }
  deviceRow(id, fn, action = "", extra = "", selected = false) {
    const e = this.entry(id);
    const hint = this.allowed(id)
      ? [this.model(id), this.place(id), e.reason, extra].filter(Boolean)
      : [];
    const name = this.backstage ? "" : this.system(id)?.name;
    return (
      '<div class="eq-device">' +
      this.c.btn(
        "<i>" +
          renderIcon(this.icon(id), 20) +
          "</i><span><b>" +
          avText(name || this.name(id)) +
          "</b>" +
          hint.map((t) => "<small>" + avText(t) + "</small>").join("") +
          "</span><em>" +
          avText(action) +
          "</em>" +
          renderIcon(selected ? "check" : "next", 17),
        fn,
        "cs-row",
        !this.allowed(id),
      ) +
      this.details(id) +
      "</div>"
    );
  }
  groups(ids, makeRow, label = "In This Scene", showEmpty = true) {
    const here = ids.filter((id) => this.onScene(id)),
      others = ids.filter((id) => !this.onScene(id));
    let body = here.length
      ? this.c.heading(this.backstage ? "Available equipment" : label) + here.map(makeRow).join("")
      : "";
    if (!this.backstage) {
      const groups = new Map();
      for (const id of others) {
        const key = this.place(id);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(id);
      }
      if (others.length || showEmpty)
        body +=
          '<details class="eq-other"><summary>Browse Other Areas</summary>' +
          ([...groups]
            .sort(([a], [b]) => cmp(a, b))
            .map(([key, list]) => this.c.heading(key) + list.map(makeRow).join(""))
            .join("") || "<p>No other compatible devices.</p>") +
          "</details>";
    }
    return body;
  }
  async refresh() {
    const c = this.c;
    const raw = await c.card.studioRequest("");
    if (!c.current()) return;
    if (raw.revision !== c.s.revision || raw.digest !== c.s.digest)
      throw Error("The profile changed. Reopen Compose to review your draft.");
    c.e = raw.entities;
    c.meta = raw.areaInfo;
    c.s.areas = raw.areas;
    this.capture();
    this.render();
  }
  async resetDraft(saved = false) {
    if (!saved) await equipmentDropObservations(this.c);
    this.hardware = { changed: {}, base: {}, observations: saved ? this.hardware.observations : {} };
    this.c._avDraft = this.hardware;
    this.conflicts = [];
    return this.persist();
  }
  conflict() {
    this.page(
      "Shared equipment",
      "Review your draft",
      "The saved equipment has changed since your last edit. Your scene is still intact.",
      "",
      () => this.c.close(),
    );
    this.mount(
      this.conflicts.map((k) => this.deviceRow(k, () => {})).join(""),
      this.c.btn("Keep Draft", () => this.c.close(), "soft") +
        this.primary("Use Saved Equipment", async () => {
          await this.resetDraft();
          return this.open();
        }),
    );
  }
  discardEquipment() {
    const c = this.c,
      a = actions(c);
    sheet(
      c,
      "Discard equipment edits?",
      "<p>Your saved connections and scene choices will stay in place.</p>",
      a("Cancel", () => {}) +
        a(
          "Discard Equipment Draft",
          async () => {
            await this.resetDraft();
            this.backstage ? this.root("library") : this.finish();
          },
          "primary",
        ),
    );
  }
  notice() {
    const c = this.c;
    if (!this.dirty) return "";
    return (
      '<section class="eq-notice">' +
      c.heading("Shared equipment") +
      this.row(
        "Review Equipment",
        "Changes apply across scenes only after you save.",
        () => this.review(),
        "edit",
      ) +
      this.linkButton("Discard Equipment Draft", () => this.discardEquipment(), "av-danger") +
      "</section>"
    );
  }
  async review(disconnect = null) {
    const c = this.c;
    if (!disconnect && !this.dirty) return this.finish();
    if (c.book.blocked.has(equipmentBookKey))
      throw Error("This equipment draft changed in another tab. Reopen Compose.");
    const { digest, revision } = c.s;
    // Disconnect reviews one link against the saved graph. Do not stage that
    // removal in the draft, or include unrelated edits in its transaction.
    const changes = disconnect || this.hardware.changed;
    const equipment = avCopy({ ...this.baseline, ...changes });
    const payload = { digest, revision, equipment_only: true, equipment };
    const review = await c.card.studioRequest("-review", payload);
    if (!c.current()) return;
    if (!review.token || revision !== c.card.d.revision)
      throw Error("Reopen Compose to review newer changes.");
    const impacted = Array.isArray(review.changes) ? review.changes : [];
    const connection = (row) => (row?.to ? avJoin(this.name(row.to), row.input) : "No connection");
    const done = () => (this.top ? this.render() : c.editor());
    const back = done;
    this.page(
      "Shared equipment",
      disconnect ? "Disconnect Device" : "Review Equipment",
      "Changing equipment updates every scene that uses it. Playback will continue uninterrupted.",
      "",
      back,
    );
    let html = Object.entries(changes)
      .map(([id, row]) => {
        const prev = this.baseline[id];
        const hint =
          row.to !== prev?.to || row.input !== prev?.input
            ? connection(prev) + " → " + connection(row)
            : avJoin(
                this.model(id),
                this.place(id),
                row.output && row.output !== "none" && this.name(row.output),
              );
        const power = row.controls?.wake
          ? "Custom wake action"
          : row.wake === "direct"
            ? "Wake automatically"
            : "Turn on manually";
        const details = avJoin(hint, power, row.remote && this.name(row.remote));
        return (
          "<p><b>" + avText(this.name(id)) + "</b><br>" + avText(details) + "</p>" + this.details(id)
        );
      })
      .join("");
    html += c.heading(
      impacted.length
        ? avCount(impacted.length, "scene") + " affected"
        : "No saved scenes use this connection",
    );
    for (const id of impacted) {
      const scene = c.s.scenes[id],
        affected = [];
      for (const system of scene?.entertainment?.systems || []) {
        for (const app of system.apps || []) {
          const before = avAppPlayer(
            system,
            avAppPlayers(system, this.baseline, app),
            app,
            this.baseline,
          );
          const after = avAppPlayer(system, avAppPlayers(system, equipment, app), app, equipment);
          if (before && before !== after)
            affected.push(this.baseline[before]?.apps?.find((x) => x.id === app)?.name || app);
        }
      }
      html +=
        "<p>" +
        avText(scene?.title || "Saved scene") +
        (affected.length
          ? "<br>Review these shortcuts · " + avText(avUnique(affected).join(", "))
          : "") +
        "</p>";
    }
    const label = disconnect
      ? impacted.length > 1
        ? "Disconnect from All Scenes"
        : "Disconnect Device"
      : impacted.length
        ? "Update All " + avCount(impacted.length, "Scene")
        : "Save Equipment";
    this.mount(
      html,
      c.btn("Cancel", back, "soft") +
        this.primary(label, async () => {
          if (c.book.blocked.has(equipmentBookKey) || c.card.d.revision !== revision)
            throw Error("A newer version is available. Review again.");
          c.applying = true;
          try {
            const result = await c.card.studioRequest("-apply", payload, review.token);
            if (!c.current()) return;
            await c.card.sync();
            const raw = await c.card.studioRequest("");
            if (!c.current()) return;
            if (result.revision !== raw.revision || raw.revision !== c.card.d.revision)
              throw Error("The profile changed. Reopen Compose.");
            Object.assign(c.s, {
              common: raw.common,
              digest: raw.digest,
              revision: raw.revision,
              scenes: raw.scenes,
            });
            c.e = raw.entities;
            if (!disconnect) await this.resetDraft(true);
            await c.renewDraft?.();
            done();
          } finally {
            c.applying = false;
          }
        }),
    );
  }
}
