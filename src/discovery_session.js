/** One passive, bounded job, shared between Discovery and Choose Equipment.
 * Only the requesting scene and owner can consume a response. */
class DiscoverySession {
  constructor(setup, frame) {
    this.setup = setup;
    this.c = setup.c;
    this.frame = frame;
    this.key = "scan:" + this.c.draftId;
    this.rooms = [...this.c.d.areas];
    this.saved = this.c.book.records.get(this.key);
    this.data = freshDiscovery();
    this.generation = 0;
    this.pending = new Set();
    this.requests = new Set();
    this.ui = new SceneDiscoveryUI(this.c, (...args) => this.dispatch(...args));
  }
  get page() { return this.frame.page || "discover"; }
  get prefs() { return this.data.prefs; }
  current(n = this.generation) {
    return this.c.current() && this.c.discovery === this && n === this.generation &&
      this.c.task === "av" && this.frame === this.setup.top && avSame(this.c.d.areas, this.rooms);
  }
  start() {
    this.c.discovery?.destroy();
    this.c.discovery = this;
    this.visibility = () => {
      if (!document.hidden && this.current() && this.verified && !this.busy)
        this.authorized(this.generation).catch(() => {
          // authorized() has already revoked or hidden affected results.
        });
    };
    document.addEventListener("visibilitychange",this.visibility);
    this.c.resume = () => this.paint();
    this.c.task = "av";
    this.scan(this.saved?.read && avSame(this.saved.areas, this.rooms) ? "resume" : "full");
  }
  stop() {
    ++this.generation;
    for (const request of this.requests) request.abort();
    this.requests.clear();
    this.pending.clear();
    this.preview = null;
    this.busy = false;
    this.ui.invalidate();
  }
  destroy() {
    this.stop();
    document.removeEventListener("visibilitychange",this.visibility);
    this.ui.destroy();
    if (this.c.discovery === this) delete this.c.discovery;
  }
  save(edit = false) {
    if (!this.current() || !this.verified) return;
    this.data.areas = this.rooms;
    this.c.book.put(this.key, this.data);
    if (edit) {
      this.frame.position = this.ui.position();
      this.setup.remember(true);
    }
  }
  linked() {
    const s = this.setup;
    return new Set(s.sceneSetup.systems.flatMap((item) => avUsed(item, s.db)));
  }
  async request(check, prefs = this.prefs) {
    // Stable identities allow renames without automatically including
    // equipment which took over another entity ID in the meantime.
    const chosen = [...prefs.extra, ...prefs.pick.filter((k) => !k.startsWith("manual-"))];
    const include = avUnique([...chosen, ...[...this.linked()].filter(scanEntry)]);
    const payload = { areas:this.rooms, include, ignore:prefs.ignore, check };
    const controller = new AbortController(), generation = this.generation;
    this.requests.add(controller);
    let timer;
    try {
      const read = async () => {
        const response = await this.c.card.h.fetchWithAuth("/api/ensemble/profile/studio-discover", {
          method:"POST", headers:{"Content-Type":"application/json"}, cache:"no-store",
          body:JSON.stringify(payload), signal:controller.signal,
        });
        if (!response.ok) throw Object.assign(Error(), { denied: [401,403].includes(response.status) });
        const result = await response.json();
        if (!result?.entities || !result.home || !result.owner || result.revision !== this.c.s.revision)
          throw Object.assign(Error(), { stale:true });
        return result;
      };
      return await Promise.race([read(), new Promise((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(Error()); }, 8000);
      })]);
    } catch (error) {
      if (error.denied && this.current(generation)) {
        this.purge();
        this.ui.invalidate();
        this.paint();
      }
      throw error;
    } finally {
      clearTimeout(timer);
      this.requests.delete(controller);
    }
  }
  async scan(mode) {
    if (this.busy) { if (mode === "additional") this.more = true; return; }
    const previous = this.saved || this.data;
    const started = performance.now();
    this.stop();
    this.busy = true;
    this.message = "";
    this.paint(this.frame.position);
    const n = this.generation;
    try {
      const raw = await this.request(mode === "resume", previous.prefs);
      if (!this.current(n)) return;
      if (previous.home && (raw.home !== previous.home || raw.owner !== previous.owner)) {
        this.purge();
        this.busy = false;
        return this.scan("full");
      }
      const checks = this.accept(raw, previous, mode);
      const browsing = checks.length > 0;
      this.save();
      this.paint(this.frame.position);
      const deadline = started + 32000;
      const worker = async () => {
        while (checks.length && this.current(n) && performance.now() < deadline) {
          const id = checks.shift(), row = this.data.entries[id];
          if (row) await this.catalog(n, id, row);
        }
      };
      let timeout;
      try {
        if (checks.length) await Promise.race([
          Promise.all(Array.from({length:Math.min(3,checks.length)}, worker)),
          new Promise((resolve) => { timeout = setTimeout(resolve, Math.max(0, deadline - performance.now())); }),
        ]);
      } finally { clearTimeout(timeout); }
      if (!this.current(n)) return;
      for (const id of this.pending) {
        const row = this.data.entries[id];
        if (row) { row.checking = false; row.outcomes = {apps:"timeout",channels:"timeout"}; }
      }
      this.pending.clear();
      if (browsing) {
        try { await this.authorized(n); }
        catch (error) {
          if (!error.removed) throw error;
          this.message = error.message;
        }
      }
      if (!this.current(n)) return;
      if (mode !== "resume") this.data.duration = Math.round(performance.now() - started);
      this.busy = false;
      this.save();
      this.paint();
      if (this.more) { this.more = false; return this.scan("additional"); }
    } catch (error) {
      if (!this.current(n)) return;
      this.stop();
      this.message = error.stale ? "The profile changed. Reopen Compose to check your equipment." :
        error.denied ? "Access changed. Reopen Compose to check your equipment." :
          "Couldn’t check this scene. Check your connection and select Scan Again.";
      // Failure to verify authorization never exposes the stored profile.
      this.verified = false;
      this.paint();
    }
  }
  accept(raw, old, mode) {
    const prefs = avCopy(old.prefs), entries = {}, checks = [];
    const byKey = new Map(Object.entries(old.entries).map(([id,r]) => [r.identity, [id,r]]));
    this.last = {version:raw.version, diagnostics:raw.diagnostics};
    this.saved = null;
    this.verified = true;
    this.data = { ...old, prefs, entries, ignored:raw.ignored || {}, home:raw.home, owner:raw.owner, read:true };
    const now = Date.now(), resumed = mode === "resume";
    for (const [id, item] of Object.entries(raw.entities)) {
      if (!item.identity || (item.reason && item.reason !== "Offline")) continue;
      if (scanEntry(id) && prefs.ignore.includes(item.identity)) continue;
      const [beforeId, before] = byKey.get(item.identity) || [];
      const prior = scanSame(before, item) ? before : null;
      if (before && !prior) this.forget(item.identity);
      if (resumed && !prior) continue;
      if (!scanEntry(id)) {
        entries[id] = { identity:item.identity, device:item.device, area:item.area };
        continue;
      }
      const reread = !resumed && (mode === "full" || !prior);
      const r = entries[id] = reread ? scanMergeRow(item, prior, now) :
        { ...prior, physical:item.physical, endpoint:item.endpoint,
          interfaceOnly:item.interfaceOnly, area:item.area, checking:false };
      if (resumed) {
        // A resumed result is the last scan, never a claim of current input.
        r.source = "";
        r.resumed = true;
        if (this.c.e[id]?.name) r.name = this.c.e[id].name;
        if (r.remoteStatus === "available") r.remoteStatus = "unknown";
        if (before?.checking) r.outcomes = {apps:"partial", channels:"partial"};
        if (r.remote && !item.remotes?.includes(r.remote)) {
          delete r.remote;
          r.remoteStatus = item.remotes?.length ? "unknown" : "";
        }
      }
      if (prior && beforeId !== id) delete this.c.e[beforeId];
      if (!reread) {
        // A registry-only check can retract a companion but can never add
        // one to a saved reading or treat old availability as fresh.
        r.remotes = (r.remotes || []).filter((key) => item.remotes?.includes(key));
        if (!r.remotes.length) {
          r.remoteStatus = "";
          delete r.remote;
        }
      }
      if (reread && scanBrowse(r)) {
        this.pending.add(id);
        r.checking = true;
        checks.push(id);
      }
      if (reread) this.refreshStudio(id, item, !!before && !prior);
      else if (this.c.e[id]?.identity === r.identity) {
        const current = this.c.e[id];
        current.area = item.area;
        current.remotes = [...r.remotes];
        if (!r.remotes.includes(current.remote)) delete current.remote;
      }
    }
    for (const [id,r] of Object.entries(old.entries)) {
      if (!scanEntry(id)) {
        if (!entries[id] && this.c.e[id]?.identity === r.identity) delete this.c.e[id];
        continue;
      }
      if (!this.rooms.includes(r.area) && !prefs.extra.includes(r.identity) && !prefs.pick.includes(r.identity)) continue;
      if (!entries[id] && !raw.ignored?.[id] && this.c.e[id]?.identity === r.identity) delete this.c.e[id];
      if (!Object.hasOwn(raw.ignored || {},id) && !Object.values(entries).some((e) => scanSame(r,e))) this.forget(r.identity);
    }
    for (const row of Object.values(entries)) {
      if (row.members) row.members = row.members.filter((key) => entries[key]);
    }
    if (!resumed) this.data.passes++;
    return checks;
  }
  refreshStudio(id, item, replaced) {
    const old = this.c.e[id];
    const safe = !replaced && old?.identity === item.identity ? {...old} : {};
    for (const field of ["remote","appCount","channelCount","source","channel","playing","cec"])
      delete safe[field];
    for (const field of ["name","area","identity","model","manufacturer","model_id","platform","icon",
      "available","reason","kind","features","apps","channels","remote","remotes","live","tuner","native",
      "appCount","channelCount","source","channel","playing","cec"]) if (Object.hasOwn(item, field)) safe[field] = item[field];
    safe.integrationName = item.integration;
    // The b5 editor lets a user confirm a custom label by hand. An
    // unclassified source is never an automatically confirmed connection.
    if (item.sources) safe.inputs = item.sources.filter((s) =>
      s.kind === "input" || s.kind === "unknown").map((s) => s.name);
    this.c.e[id] = safe;
  }
  async catalog(n, id, r) {
    const valid = () => this.current(n) && this.pending.has(id) && this.data.entries[id] === r;
    const lists = displayLists({}, {});
    const items = {apps:[],channels:[]};
    const allowed = await readDisplayLists(this.c.card.h, id, lists, valid, (kind, name, item) => {
      if (valid()) items[kind].push(scanBrowseItem(kind, name, item));
    });
    if (!valid()) return;
    if (allowed === false) return this.revoke([id]);
    this.pending.delete(id);
    r.checking = false;
    for (const kind of ["apps","channels"]) {
      const key = kind + "Found", values = r[key];
      r[key] = scanMergeItems(values.filter((item) => item.earlier),
        [...values.filter((item) => !item.earlier), ...items[kind]], r.at, kind === "channels");
      r.outcomes[kind] = scanListStatus(lists[kind]);
      if (!lists[kind].partial && r[key].some((item) => !item.earlier)) r.outcomes[kind] = "read";
    }
    this.save();
    this.paint();
  }
  purge() {
    this.preview = null;
    this.c.book.drop(this.key);
    this.saved = null;
    this.data = freshDiscovery();
    this.verified = false;
    this.last = null;
  }
  forget(key) {
    const p = this.prefs;
    for (const field of ["pick","extra","separate","ignore"]) p[field] = p[field].filter((k) => k !== key);
    delete p.types[key];
    p.pairs = p.pairs.filter((pair) => !pair.includes(key));
  }
  revoke(ids) {
    this.ui.invalidate();
    this.preview = null;
    for (const id of ids) {
      const row = this.data.entries[id];
      if (row) this.forget(row.identity);
      this.pending.delete(id);
      delete this.data.entries[id];
      delete this.data.ignored[id];
      delete this.c.e[id];
      for (const item of Object.values(this.data.entries)) {
        if (item.remotes?.includes(id)) {
          item.remotes = item.remotes.filter((v) => v !== id);
          item.remoteStatus = "";
          delete item.remote;
        }
        if (item.members) item.members = item.members.filter((v) => v !== id);
        if (item.signals) item.signals = item.signals.filter((v) => v.entity !== id);
      }
    }
    this.save();
    this.paint();
  }
  changed(before, after) {
    if (!this.current()) return;
    if (this.ui.model?.beta && this.last && !discoveryBeta(this.c.card, this.last)) {
      this.preview = null;
      this.ui.invalidate();
      this.paint();
    }
    const lost = Object.keys(this.data.entries).filter((id) =>
      (before?.states?.[id] && !after?.states?.[id]) ||
      (after?.entities?.[id]?.hidden_by || after?.entities?.[id]?.disabled_by));
    if (lost.length) this.revoke(lost);
  }
}
