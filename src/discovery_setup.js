/**
 * Adapt explicit inclusion to the existing b5 editors. Discovery never
 * manufactures wiring or controls. Unsupported choices stay in the scene
 * draft until the user changes them or a compatible editor is available.
 */
class DiscoverySetup extends EquipmentFavorites {
  get selection() { return this.backstage ? [] : this.c.d?.equipmentChoices || []; }
  get profile() { return this.c.book.records.get("scan:" + this.c.draftId); }
  canResume(f) {
    return f.view === "discover" || f.view === "unresolved" || super.canResume(f);
  }
  addSystem() {
    if (this.backstage || this.sceneSetup.systems.length || this.c.d.av) return super.addSystem();
    this.go("discover", {page:"discover"});
  }
  discover(f) {
    // Only undo the automatic first step of the editor. Never roll back
    // a confirmed edit or another scene's newer shared equipment draft.
    const mark = f.visit;
    if (mark) {
      delete f.visit;
      const {id, before, opened} = mark;
      if (avSame(this.sceneSetup, opened.scene) &&
          avSame(this.db[id], opened.device) && avSame(this.baseline[id], mark.base)) {
        if (before.entertainment) this.c.d.entertainment = avCopy(before.entertainment);
        else delete this.c.d.entertainment;
        this.sceneSetup = avCopy(before.entertainment || {systems:[],default:""});
        if (!avSame(before.device, opened.device)) {
          if (before.device) this.change(id, before.device);
          else {
            delete this.hardware.changed[id];
            delete this.hardware.base[id];
            this.persist();
          }
        }
        delete this.c.d.equipmentChoices;
        this.remember(true);
      }
    }
    new SceneDiscovery(this, f).start();
  }
  choice(id) {
    const item = this.selection.find((s) => s.id === id);
    return item && this.entry(id).identity === item.identity ? item : null;
  }
  allowed(id) {
    if (!super.allowed(id)) return false;
    if (this.backstage) return true;
    const entry = this.entry(id);
    if (this.profile?.prefs.ignore.includes(entry.identity)) return false;
    const saved = this.baseline[id]?.identity;
    if (saved && saved !== entry.identity) return false;
    const expected = this.selection.find((row) => row.id === id);
    return !expected || entry.identity === expected.identity;
  }
  compatible(id, role) {
    const choice = this.choice(id);
    if (!choice || this.db[id]) return super.compatible(id, role);
    if (role === "audio") return avAudio(choice);
    if (role === "player") return avPlayer(choice);
    return role === choice.kind;
  }
  device(id, kind) {
    const choice = this.choice(id);
    const row = super.device(id, choice?.kind || kind);
    if (choice && !this.db[id]) {
      // A physical output may share its registry device with other zones.
      // Never give it a remote merely because a sibling has one.
      delete row.remote;
      const scan = this.profile?.entries[id];
      const remote = scan?.remote;
      if (scan?.identity === choice.identity && remote && this.allowed(remote) &&
          this.profile.entries[remote]?.identity === this.entry(remote).identity) row.remote = remote;
    }
    return row;
  }
  ports(id) {
    const row = this.profile?.entries[id];
    if (!this.choice(id) || row?.identity !== this.entry(id).identity || !row?.sources?.length)
      return super.ports(id);
    return avUnique(row.sources.filter((source) =>
      source.kind === "input" || source.kind === "unknown").map((source) => source.name));
  }
  excludeDiscovery(id) {
    this.dropSystem(id);
    for (const s of this.sceneSetup.systems) {
      s.sources = (s.sources || []).filter((k) => k !== id);
    }
    this.c.d.equipmentChoices = this.selection.filter((x) => x.id !== id);
    this.remember(true);
  }
  continueDiscovery(scan, model) {
    const c = this.c;
    const chosen = model.choices.filter((row) => row.selected);
    const kinds = {tv:"display", projector:"display", player:"player", console:"console",
      audio:"speaker", speaker:"speaker", receiver:"receiver", soundbar:"soundbar"};
    c.d.equipmentChoices = chosen.map((row) => {
      const id = row.id, r = scan.data.entries[id] || c.e[id];
      if (row.manual) return {id, manual:true, role:row.role};
      const role = row.type || row.role;
      const kind = row.type ? kinds[role] : this.db[id]?.kind || kinds[role];
      const incompatible = !!this.db[id] && this.db[id].kind !== kind;
      return {id, role, identity:r.identity, kind:kind || "", incompatible};
    });
    // Reuse the scan for TV feature previews even if the player is now asleep.
    c.displayCatalogs ??= new WeakMap();
    for (const item of this.selection) {
      const id = item.id, r = scan.data.entries[id];
      if (!r || !c.e[id]) continue;
      const lists = displayLists({}, {});
      for (const key of ["apps", "channels"]) {
        const records = r[key + "Found"];
        for (const rec of records) lists[key].values.add(key === "apps" ? rec.name : displayChannel(rec));
        lists[key].retained = records.some((rec) => rec.earlier);
        lists[key].partial = r.checking || ["partial","timeout","failed"].includes(r.outcomes[key]);
        lists[key].status = ({empty:"Empty list",failed:"Couldn’t read list",timeout:"Read timed out",
          unsupported:"No list reported"})[r.outcomes[key]] || "";
      }
      c.displayCatalogs.set(c.e[id], {lists, read:Promise.resolve(), retained:!!r.restored || !!r.resumed});
    }
    const pending = this.unfinished();
    const first = pending.find((item) => !item.issue);
    scan.destroy();
    this.remember(true);
    if (!first) {
      if (pending.length) return this.go("unresolved");
      return this.sceneSetup.systems.length > 1 ? this.root("systems") : this.hub(this.sceneSetup.default);
    }
    const {id} = first, f = this.top;
    const before = avCopy({entertainment:c.d.entertainment, device:this.db[id]});
    const result = this.beginChoice(first);
    if (this.frames.includes(f)) {
      f.visit = {id, before, base:avCopy(this.baseline[id]),
        opened:avCopy({scene:this.sceneSetup, device:this.db[id]})};
      this.remember(true);
    }
    return result;
  }
  beginChoice(item) {
    const {id,kind} = item;
    if (!this.allowed(id)) return this.go("unresolved");
    const role = avPlayer(item) ? "player" : kind === "display" ? "display" : "audio";
    return this.select({role, guided:true}, id);
  }
  dependencyAvailable(id) {
    // A saved link may have disappeared or been excluded since it was made.
    const db = this.db, target = db[id]?.to, root = target && db[target]?.to;
    return [target,root].filter(Boolean).every((key) => !!db[key] && this.allowed(key));
  }
  unfinished() {
    if (!this.selection.length) return [];
    const used = new Set(this.sceneSetup.systems.flatMap((s) => avUsed(s, this.db)));
    return this.selection.filter((item) => !used.has(item.id) || item.incompatible).map((item) => {
      let issue = "";
      if (item.manual) issue = item.role === "external" ? "Set up external audio in Sound." :
        "An input-only source needs a confirmed destination.";
      else if (!this.allowed(item.id)) issue = "Check device access.";
      else if (!this.dependencyAvailable(item.id)) issue = "Check access to the saved connection.";
      else if (item.incompatible) issue = "Review existing connections before changing this type.";
      else if (!item.kind) issue = "This equipment type needs a compatible setup.";
      return {...item, issue};
    });
  }
  unresolved() {
    const pending = this.unfinished();
    if (!pending.length) return this.finish();
    const edit = () => {
      this.frames = [];
      return this.go("discover",{page:"choose"});
    };
    this.page(this.heading, "Needs Setup", "Your selection is saved in this draft. Confirm connections only for equipment you use.", "", edit);
    const rows = pending.map((item) => {
      const manual = this.profile?.prefs.manual.find((x) => x.id === item.id);
      const label = item.manual ? manual?.name || "Manual equipment" : this.name(item.id);
      if (item.issue) return "<p><b>" + avText(label) + "</b><br>" + avText(item.issue) + "</p>";
      return this.row(label, "Continue setup", () => this.beginChoice(item), this.icon(item.id));
    }).join("");
    this.mount(rows + this.linkButton("Choose Equipment", edit) +
      this.linkButton("Set Up Other Equipment", () => this.go("start")),
      this.linkButton("Finish Later", () => this.finish(true)));
  }
  // Keep selected devices one tap away in the existing b5 editor. Asking
  // which input a player uses is a separate decision from including it.
  selectedPlayers(target, root, guided) {
    return this.unfinished().filter((item) => avPlayer(item) && !item.issue && item.id !== target)
      .map((item) => this.deviceRow(item.id, () => this.select({role:"player",target,root,guided}, item.id),
        "Connect", "Selected for this scene")).join("");
  }
  finish(park = false) {
    if (!this.backstage && !park && this.selection.length && this.top?.view !== "discover") {
      if (this.unfinished().length && this.top?.view !== "unresolved") return this.go("unresolved");
      delete this.c.d.equipmentChoices;
    }
    return super.finish(park);
  }
}
