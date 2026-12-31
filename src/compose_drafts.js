/**
 * Recover work on this browser, independently of published profiles. IndexedDB
 * preserves Maps, Sets and staged images without putting them in URLs, history
 * or Home Assistant state. Only the active administrator opens a notebook.
 * Never save service tokens, live consent, handlers or a copy of HA state.
 */
class SceneDraftBook {
  constructor(editor) {
    this.editor = editor;
    this.user = editor.card.h?.user?.id;
    this.scope = this.user ? JSON.stringify([location.origin, this.user]) : null;
    this.records = new Map();
    this.versions = new Map();
    this.blocked = new Set();
    // Track every outstanding key, not just the outcome of the final
    // transaction. A successful scene write cannot repair a lost AV edit.
    this.pending = new Set();
    this.tail = Promise.resolve();
  }

  permitted() {
    return this.editor.current() && this.user === this.editor.card.h?.user?.id;
  }

  async connect() {
    if (!this.scope || !this.permitted()) return;
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("ensemble-compose", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("drafts");
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => reject();
    });
    if (!this.permitted()) return db.close();
    this.db = db;
    db.onversionchange = () => { db.close(); if (this.db === db) this.db = null; };
    return db;
  }

  async open() {
    try {
      const db = await this.connect();
      if (!db) return;
      const tx = db.transaction("drafts");
      const range = IDBKeyRange.bound([this.scope], [this.scope, []], false, true);
      const scan = tx.objectStore("drafts").openCursor(range);
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor || !this.permitted()) return;
        const { value, version } = cursor.value;
        this.records.set(cursor.key[1], value);
        this.versions.set(cursor.key[1], version);
        cursor.continue();
      };
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = reject;
      });
    } catch {
      this.db?.close();
      this.db = null;
    }
  }

  async list() { return this.permitted() ? structuredClone(this.records) : new Map(); }
  async get(key) { return this.permitted() ? structuredClone(this.records.get(key)) : undefined; }
  put(key, value) { return this.write(key, structuredClone(value)); }
  drop(key) { return this.write(key, undefined); }

  // Update the editor synchronously. Compare the stored version in the same
  // transaction as the write so a stale tab cannot replace another tab's work.
  write(key, value) {
    if (!this.permitted()) return Promise.resolve(false);
    if (value === undefined) this.records.delete(key);
    else this.records.set(key, value);
    this.pending.add(key);
    this.tail = this.tail.then(async () => {
      if (this.blocked.has(key)) return false;
      if (this.records.get(key) !== value) return true;
      if (!this.db) throw Error("Session only");
      const address = [this.scope, key];
      const store = this.db.transaction("drafts", "readwrite").objectStore("drafts");
      const read = store.get(address);
      const version = crypto.getRandomValues(new Uint32Array(4)).join("-");
      read.onsuccess = () => {
        if (read.result?.version !== this.versions.get(key)) {
          this.blocked.add(key);
          return store.transaction.abort();
        }
        if (value === undefined) store.delete(address);
        else store.put({ version, value }, address);
      };
      await new Promise((resolve, reject) => {
        store.transaction.oncomplete = resolve;
        store.transaction.onabort = reject;
      });
      if (value === undefined) this.versions.delete(key);
      else this.versions.set(key, version);
      if (this.records.get(key) === value) this.pending.delete(key);
      return true;
    }).catch(() => {
      if (this.permitted()) {
        const alert = this.editor.el.querySelector('[role="alert"]');
        if (alert && !alert.textContent) alert.textContent = this.blocked.has(key)
          ? "This draft changed in another tab. Reopen Compose before continuing."
          : "Draft storage is unavailable. Keep Compose open until you save.";
      }
      return false;
    });
    return this.tail;
  }

  async settled() {
    // The shared equipment and scene drafts can be queued independently.
    let last;
    do {
      last = this.tail;
      await last;
    } while (last !== this.tail);
    return !this.pending.size;
  }

  async retry() {
    if (await this.settled() || !this.permitted()) return;
    this.db?.close();
    this.db = null;
    // Reconnect without reading over the user's newer in-memory values.
    // The original per-key versions still guard concurrent edits.
    try { await this.connect(); } catch { return; }
    if (!this.db || !this.permitted()) return;
    for (const key of this.pending) {
      if (!this.blocked.has(key)) this.write(key, this.records.get(key));
    }
    await this.settled();
  }

  close() {
    this.tail.then(() => this.db?.close());
  }
}

function sameSceneChoice(a, b) {
  const ordered = (_, value) => value instanceof Set ? [...value].sort() : value;
  return JSON.stringify(a, ordered) === JSON.stringify(b, ordered);
}

function changedSceneFields(before, after) {
  const a = before.spec, b = after.spec;
  const differs = (x, y) => !sameSceneChoice(x, y);
  return [
    (before.title !== after.title || after.nameInput != null) && "Scene name",
    (differs(before.areas, after.areas) || a.floor !== b.floor) && "Rooms and floor",
    before.background !== after.background && "Background",
    (differs(before.sensors, after.sensors) || differs(a.hide, b.hide)) && "Room readings",
    differs(before.nearby, after.nearby) && "Nearby Areas",
    (differs(before.lights, after.lights) || differs(a.lights, b.lights) ||
      differs(a.lightZones, b.lightZones)) && "Lighting",
    differs(a.moods, b.moods) && "Mood Lighting",
    differs(a.controlNames, b.controlNames) && "Control names",
    (differs(a.fans, b.fans) || differs(a.fan_button, b.fan_button)) && "Fans",
    (differs(a.switches, b.switches) || differs(a.switch_button, b.switch_button)) && "Switches & Outlets",
    (differs(before.av, after.av) || differs(before.entertainment, after.entertainment) || differs(before.avResume, after.avResume)) && "Entertainment",
  ].filter(Boolean);
}

// The original per-visit values remain in the snapshot. Cancelling an edit
// after a reload therefore restores the same choice as an immediate Cancel.
function storedTask(editor) {
  const c = editor;
  const task = c.task || "editor";
  const state = { task, scroll: c.el.querySelector(".cs-body")?.scrollTop || 0, outer: c.el.scrollTop };
  if (task === "controls" || task === "moods" || task === "tuning") {
    Object.assign(state, { work: c.work, originalWork: c.originalWork });
    if (task === "tuning") Object.assign(state, {
      mood: c.mood, moodIndex: c.moodIndex, originalMood: c.originalMood,
    });
  } else if (task === "rooms" || task === "nearby") {
    Object.assign(state, {
      pending: task === "rooms" ? c.pending : c.rPending,
      query: c._rQuery || "", searching: c._rSearching,
    });
  } else if (task === "readings") {
    Object.assign(state, { readingStart: c.readingStart, tab: c.readingTab });
  } else if (task === "av" || task === "gallery") state.state = c.taskState;
  return state;
}

function sceneTaskChange(editor) {
  const c = editor;
  switch (c.task) {
    case "rooms": return !sameSceneChoice(c.pending, c.d.areas) && "Rooms";
    case "nearby": return !sameSceneChoice(c.rPending, c.d.nearby || []) && "Nearby Areas";
    case "tuning":
      if (!sameSceneChoice(c.mood, c.originalMood)) return "Mood Lighting";
      // A previous, unapplied change may also be waiting in the matrix.
    case "moods":
    case "controls":
      return c.workChanged() && ({ light: "Lights", fan: "Fans", switch: "Switches & Outlets" })[c.work.k];
    case "av": return c.taskState != null && "Entertainment";
    case "gallery": return c.taskState?.chosen && c.taskState.chosen !== c.d.background && "Background";
  }
  return false;
}

class ComposeSession extends AudioSystemsEditor {
  // Returning to the editor does not save to the profile. Recompute changes
  // against the original edit, never against the most recently visited screen.
  remember(task, state) {
    if (!this.entered || !this.d || this.restoring || !this.current()) return;
    if (task) {
      this.task = task;
      this.taskState = state;
    }
    const changes = changedSceneFields(this.initial, this.d);
    const pending = sceneTaskChange(this);
    if (pending && !changes.includes(pending)) changes.push(pending);
    if (this.key && !changes.length && !this.pendingEquipment) {
      if (this.book.records.has(this.draftId)) this.book.drop(this.draftId);
      return;
    }
    if (this.pendingEquipment) changes.push("Entertainment tasks awaiting setup");
    // Keep only the staged photos for this scene, not another scene's uploads.
    const pictures = {};
    for (const key of [this.d.background, this.taskState?.chosen, this.taskState?.name]) {
      if (key && Object.hasOwn(this.s.pictures, key)) pictures[key] = this.s.pictures[key];
    }
    const { editor, ...rooms } = this.roomChanges;
    const catalogUpdates = Object.fromEntries(Object.entries(this.catalog).filter(
      ([key, value]) => !sameSceneChoice(this.s.catalog[key], value)
    ));
    this.book.put(this.draftId, {
      id: this.draftId, key: this.key, d: this.d, initial: this.initial, changes, rooms, catalogUpdates,
      revision: this.s.revision, digest: this.s.digest, pictures, pendingEquipment: this.pendingEquipment,
      ...storedTask(this),
    });
  }

  renewDraft() {
    if (!this.entered || !this.d) return;
    this.s.edit = this.d;
    if (this.key && this.s.scenes[this.key]) {
      this.d.base = this.initial.base = structuredClone(this.s.scenes[this.key]);
    }
    this.remember();
  }

  workChanged() {
    const values = w => [w.all, w.main, w.moods, w.controlNames, w.lightZones];
    return this.work && this.originalWork && !sameSceneChoice(values(this.work), values(this.originalWork));
  }

  async resumeDraft(id) {
    const draft = await this.book.get(id);
    if (!draft || !this.current()) return;
    const { key, d, task } = draft;
    if (!d?.areas?.length) throw Error("This draft has no rooms. Discard it and choose a room to start.");
    const blocked = d.areas.some(area => !Object.hasOwn(this.s.areas, area) || this.meta[area]?.hidden);
    if (blocked) throw Error("A room in this draft is unavailable. Check access in Home Assistant and try again.");
    this.restoring = true;
    try {
      this.key = key;
      this.draftId = id;
      this.entered = true;
      this.maps = new Map();
      this.catalog = { ...structuredClone(this.s.catalog), ...draft.catalogUpdates };
      this.d = this.s.edit = d;
      this.initial = draft.initial;
      this.pendingEquipment = draft.pendingEquipment;
      this.roomChanges = Object.assign(new RoomChanges(this), draft.rooms);
      this.conflict = (!!key && !sameSceneChoice(this.initial.base, this.s.scenes[key])) ||
        (!!Object.keys(draft.catalogUpdates || {}).length && draft.digest !== this.s.digest);
      this.work = this.readingStart = this.editorPosition = this.rRoomReturn = null;
      Object.assign(this.s.pictures, draft.pictures);
      this.editor();
      this.task = task;
      this.taskState = draft.state;
      if (task === "rooms" || task === "nearby") {
        this[task === "rooms" ? "pending" : "rPending"] = draft.pending;
        this._rQuery = draft.query;
        this._rSearching = draft.searching;
        this.rChoose(task === "nearby", true, true);
      } else if (task === "controls" || task === "moods" || task === "tuning") {
        this.originalWork = draft.originalWork;
        this.work = draft.work;
        if (task === "controls") this.matrix();
        if (task === "moods") this.moods();
        if (task === "tuning") {
          this.mood = draft.mood;
          this.originalMood = draft.originalMood;
          this.preview = new MoodPreview(this);
          this.tuning(draft.moodIndex, true);
        }
      } else if (task === "readings") {
        this.readingStart = draft.readingStart;
        this.readings(draft.tab);
      } else if (task === "gallery") await openSceneGallery(this, draft.state);
      else if (task === "av") await this.entertainment(draft.state);
      if (!this.current()) return;
      const body = this.el.querySelector(".cs-body");
      if (body) body.scrollTop = draft.scroll;
      this.el.scrollTop = draft.outer;
    } finally {
      this.restoring = false;
    }
  }

  draftRows() {
    let html = "";
    for (const [id, draft] of this.book.records) {
      if (!id.startsWith("scene:")) continue;
      const d = draft.d, title = d?.title?.trim() || "New Scene";
      const rooms = (d?.areas || []).map(area => this.s.areas[area]).filter(Boolean).join(" · ");
      const { photo, background } = this.card.studioBackground(
        { ...this.s, pictures: draft.pictures || {} }, { background: d?.background });
      const resume = () => this.resumeDraft(id);
      const info = '<span class="thumb"' + background + '>' + photo + '</span><span><b>' +
        esc(title) + '</b><small>' + (rooms ? esc(rooms) + ' · ' : '') +
        '<span class="arr-label">Draft</span></small></span>';
      html += '<div class="cs-managed arr-draft">' + this.btn(info, resume, "view", false, "Continue editing " + title) +
        '<div>' + this.btn(I("edit",19), resume, "cs-mini", false, "Edit draft " + title) +
        this.btn(I("mdi:trash-can-outline",19), () => this.discardDraft(id, true),
          "cs-mini delete", false, "Discard draft " + title) + '</div></div>';
    }
    return html;
  }

  discardDraft(id = this.draftId, fromList = false, resume) {
    if (!fromList && !resume) this.remember();
    const record = this.book.records.get(id);
    if (!record) return this.leaveEditor();
    const title = record.d?.title || "New Scene";
    const rooms = (record.d?.areas || []).map(id => this.s.areas[id]).filter(Boolean).join(" · ");
    const changes = (record.changes || []).map(change => "<li>" + esc(change) + "</li>").join("");
    const cancel = () => resume ? this.resumeDraft(id) : undefined;
    this.prompt("Discard Scene Draft",
      "<p>Discard the draft for “" + esc(title) + "”" + (rooms ? " (" + esc(rooms) + ")" : "") +
      "? Your saved scenes, other drafts and shared equipment will stay as they are.</p>" +
      (changes ? "<ul>" + changes + "</ul>" : ""),
      [["Cancel", cancel], ["Discard Scene Draft", async () => {
        if (typeof equipmentDropObservations === "function") await equipmentDropObservations(this, id);
        if (!this.current()) return;
        this.entered = false;
        if (this.book.records.has("scan:" + id)) await this.book.drop("scan:" + id);
        await this.book.drop(id);
        if (!this.current()) return;
        if (fromList || record.key) this.library();
        else this.leaveEditor();
      }, "soft cs-caution"]], cancel);
  }

  prompt(title, text, buttons, cancel) {
    const b = actions(this);
    const { box } = sheet(this, title, text, buttons.map(([name, fn, style]) => b(esc(name), fn, style)).join(""), cancel);
    box.classList.add("cs-decision");
  }

  leaveEditor() {
    this.entered = false;
    if (this.s.order.length || this.undo || this.hasDrafts()) return this.library();
    this.close();
  }

  hasDrafts() {
    return [...this.book.records.keys()].some(id => id.startsWith("scene:"));
  }

  exit() {
    if (!this.d) return this.close();
    if (!this.entered) return this.leaveEditor();
    this.remember();
    if (!this.book.records.has(this.draftId)) return this.leaveEditor();
    const choices = [["Keep Editing", () => {}]];
    if (this.task !== "editor") choices.push(["Review Scene Before Discarding", async () => {
      if (this.task === "tuning") await this.preview.end();
      if (!this.current()) return;
      this.restoring = true;
      try { this.editor(); } finally { this.restoring = false; }
      this.discardDraft(this.draftId, false, true);
    }, "link"]);
    choices.push(["Resume Later", async () => {
      if (this.task === "tuning") await this.preview.end();
      if (!this.current()) return;
      this.remember();
      await this.book.tail;
      if (!this.current()) return;
      this.managementScroll = 0;
      this.library();
    }, "primary"]);
    this.prompt("Pause this scene?", "<p>Return to this draft in Scene Management on this device.</p>", choices);
  }

  guardTask(label, changed, apply, discard) {
    if (!changed) return discard();
    this.prompt("Keep changes to " + label + "?", "<p>Your other scene settings will be kept.</p>", [
      ["Keep Editing", () => {}],
      ["Discard Changes", discard, "soft cs-caution"],
      [apply, () => {
        const button = this.el.querySelector(".cs-panel > footer .primary");
        if (!button || button.disabled) throw Error("Finish this selection first.");
        return this.handlers[button.dataset.c]();
      }, "primary"],
    ]);
  }
}
