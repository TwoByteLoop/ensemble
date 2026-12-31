class SceneDiscovery extends DiscoverySession {
  model() {
    const c = this.c, p = this.prefs;
    const entries = this.verified ? this.data.entries : {};
    const {physical, outputs} = scanGroups(entries, p);
    const pending = new Set([...this.pending].map((id) => physical.get(id)));
    const devices = new Set([...physical.values()].filter((v) => v != null));
    const members = this.linked();
    const rows = new Map();
    const roomOrder = (id) => {
      const index = this.rooms.indexOf(entries[id]?.area || c.e[id]?.area);
      return index < 0 ? this.rooms.length : index;
    };
    const order = ["tv","projector","player","console","receiver","soundbar","speaker","audio","smartDisplay"];
    const rank = (r) => { const i = order.indexOf(r.role); return i < 0 ? 99 : i; };
    const compare = (a,b) => roomOrder(a.id) - roomOrder(b.id) || rank(a) - rank(b) || cmp(a.name,b.name);
    for (const [id,r] of Object.entries(entries)) {
      if (!scanEntry(id) || p.ignore.includes(r.identity)) continue;
      const row = scanPresentation(c, r, id, p);
      row.linked = members.has(id);
      row.zone = !row.cast && [...physical.keys()].some((other) =>
        other !== id && physical.get(id) != null && physical.get(id) === physical.get(other) &&
        entries[other].platform !== "cast" && entries[other].endpoint !== r.endpoint);
      rows.set(id, row);
    }
    const choices = [];
    if (this.verified && !this.data.read) {
      for (const [id,entry] of Object.entries(c.e)) {
        if (scanEntry(id) && this.setup.allowed(id) && p.pick.includes(entry.identity)) {
          choices.push({id, name:this.setup.name(id), role:scanRole(entry), type:p.types[entry.identity],
            room:c.s.areas[entry.area] || "Unassigned", selected:true, state:"Not checked yet"});
        }
      }
    }
    for (const ids of outputs) {
      const parts = ids.map((id) => rows.get(id)).filter(Boolean);
      if (!parts.length) continue;
      const first = parts[0];
      // Only group control interfaces. Independent zones are separate rows.
      if (parts.length > 1) {
        first.integrations = avUnique(parts.flatMap((x) => x.integrations));
        first.paired = parts.slice(1).map((x) => x.name).join(" · ");
        first.selected = parts.some((x) => x.selected);
        first.type ||= parts.find((x) => x.type)?.type;
      }
      choices.push({ ...first });
    }
    choices.sort(compare);
    for (const row of choices) {
      if (!entries[row.id] || row.paired || row.zone || ["group","service"].includes(row.role)) continue;
      row.peers = choices.filter((item) => item.id !== row.id && entries[item.id] && !item.paired && !item.zone &&
        !["group","service"].includes(item.role) && entries[item.id].area === entries[row.id].area &&
        (row.cast || item.cast || (row.role === item.role && entries[row.id].platform !== entries[item.id].platform)))
        .map(({ id, name }) => ({ id, name }));
    }
    if (this.verified) for (const item of p.manual) {
      choices.push({ ...item, manual:true, room:"Added Equipment", selected:p.pick.includes(item.id) });
    }
    const selected = choices.filter((r) => r.selected).map((r) => r.id);
    const others = this.setup.ids().filter((id) => !this.rooms.includes(c.e[id].area) &&
      !entries[id] && !p.ignore.includes(c.e[id].identity) && !this.data.ignored[id] && !this.data.revoked?.includes(id))
      .map((id) => ({id, name:this.setup.name(id), room:c.s.areas[c.e[id].area] || "Unassigned",
        role:scanRole(c.e[id]), icon:c.e[id].icon}));
    const ignored = !this.verified ? [] : Object.entries(this.data.ignored)
      .filter(([,item]) => p.ignore.includes(item.identity))
      .map(([id,r]) => ({id,name:r.name,room:c.s.areas[r.area] || "Unassigned",role:scanRole(r)}));
    const roomIds = [...new Set([...rows.keys()].map((id) => entries[id].area))];
    const areas = avUnique([...this.rooms, ...roomIds]).filter((area) => roomIds.includes(area));
    const rooms = areas.map((area) => c.s.areas[area] || "Unassigned");
    if (roomIds.some((id) => !id)) rooms.push("Unassigned");
    const list = [...rows.values()].sort(compare);
    return {
      page:this.page, entries:list, choices, selected, ignored, others, rooms,
      edited: !!this.setup.hasLocal, saved:this.setup.candidates().some((id) => !p.ignore.includes(c.e[id]?.identity)),
      busy:!!this.busy, read:!!this.verified && this.data.read, message:this.message,
      found:devices.size, total:devices.size, checked:[...devices].filter((d) => !pending.has(d)).length,
      partial:list.some((row) => row.partial), beta:discoveryBeta(c.card, this.last || {version:c.card.d.version,diagnostics:true}),
    };
  }
  paint(position) {
    if (this.current()) this.ui.render(this.model(), position);
  }
  navigate(page) {
    const previous = this.page;
    this.frame[previous] = this.ui.position();
    this.frame.page = page;
    this.preview = null;
    this.paint(this.frame[page] || {outer:0,top:0});
    // Browsing and inspecting devices never creates an equipment edit.
    this.frame.position = this.ui.position();
    if (this.setup.hasLocal) this.setup.remember();
  }
  async authorized(n) {
    let raw;
    try {
      raw = await this.request(true);
    } catch (error) {
      if (this.current(n)) {
        this.verified = false;
        this.preview = null;
        this.message = "Couldn’t verify access. Select Scan Again to retry.";
        this.ui.invalidate();
        this.paint();
      }
      throw error;
    }
    if (!this.current(n) || raw.home !== this.data.home || raw.owner !== this.data.owner) {
      if (this.current(n)) { this.purge(); this.ui.invalidate(); this.paint(); }
      throw Error("Reopen the scene to verify access.");
    }
    for (const [id, item] of Object.entries(this.data.ignored)) {
      if (raw.ignored?.[id]?.identity !== item.identity) delete this.data.ignored[id];
    }
    if (!this.data.read) {
      for (const item of this.model().choices) {
        if (item.manual || !item.selected) continue;
        if (!raw.entities[item.id] || raw.entities[item.id].identity !== this.c.e[item.id]?.identity) {
          this.revoke([item.id]);
          throw Error("Access changed. Select Scan Again.");
        }
      }
    }
    const wrong = Object.entries(this.data.entries).filter(([id,r]) =>
      !scanSame(r, raw.entities[id]) || r.area !== raw.entities[id].area ||
        r.remotes?.some((key) => !raw.entities[id].remotes?.includes(key))).map(([id]) => id);
    if (wrong.length) {
      this.revoke(wrong);
      throw Object.assign(Error("Equipment access changed. Select Scan Again."), {removed:true});
    }
    return raw;
  }
  async diagnostics(download, text) {
    const blocked = () => !this.current() || this.page !== "discover" || !this.verified ||
      this.busy || !this.data.read || !discoveryBeta(this.c.card, this.last);
    if (blocked()) throw Error("Diagnostic export is unavailable.");
    const n = this.generation;
    const auth = await this.authorized(n);
    if (blocked() || !discoveryBeta(this.c.card, auth)) throw Error("Diagnostic export is unavailable.");
    const json = discoverySummary(this.c.card, auth, this.data);
    if (!download) return this.preview = json;
    if (json !== this.preview || text !== json) throw Error("The results changed. Review the file again.");
    const url = URL.createObjectURL(new Blob([json], {type:"application/json"}));
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = "ensemble-discovery-diagnostics.json";
      link.click();
      this.preview = null;
      return true;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 30000); }
  }
  async dispatch(action, id, value) {
    if (!this.current()) return;
    if (action === "download" || action === "diagnostics") return this.diagnostics(action === "download", value);
    this.preview = null;
    if (action === "cancelDiagnostics") return;
    const p = this.prefs;
    const e = this.data.entries;
    const r = e[id];
    const model = this.model();
    const item = model.choices.find((x) => x.id === id);
    const token = (key) => e[key]?.identity || this.c.e[key]?.identity || key;
    const group = (id) => scanGroups(e,p).outputs.find((ids) => ids.includes(id)) || [id];
    const unpick = (ids) => { p.pick = p.pick.filter((key) => !ids.map(token).includes(key)); };
    switch (action) {
      case "back":
        if (this.page === "choose") return this.navigate("discover");
        return this.leave();
      case "later": return this.leave();
      case "close":
        this.save(!!this.setup.hasLocal);
        return this.c.exit();
      case "scan": return void this.scan("full");
      case "choose": return this.navigate("choose");
      case "discover": return this.navigate("discover");
      case "clear": {
        this.stop();
        this.more = false;
        this.saved = null;
        // Erase the separate preview sets used by b5, too.
        for (const key of Object.keys(e)) {
          const entity = this.c.e[key];
          if (entity) this.c.displayCatalogs?.delete(entity);
        }
        this.data = { ...freshDiscovery(), home:this.data.home, owner:this.data.owner,
          ignored:this.data.ignored, prefs:p };
        this.message = "";
        break;
      }
      case "restore": {
        const key = this.data.ignored[id]?.identity;
        if (!key) return;
        p.ignore = p.ignore.filter((k) => k !== key);
        delete this.data.ignored[id];
        this.save(true);
        return void this.scan("additional");
      }
      case "ignore":
        if (!r) return;
        p.ignore = avUnique([...p.ignore,r.identity]);
        this.data.ignored[id] = { name:r.name, identity:r.identity, device:r.device, area:r.area, role:r.role };
        this.pending.delete(id);
        unpick([id]);
        if (this.linked().has(id)) this.setup.excludeDiscovery(id);
        delete e[id];
        for (const [key, other] of Object.entries(e)) {
          if (!scanEntry(key) && !Object.values(e).some((x) => x.remotes?.includes(key))) delete e[key];
          if (other.members) other.members = other.members.filter((member) => member !== id);
        }
        break;
      case "toggle":
        if (!item) return;
        unpick(group(id));
        if (!item.selected) p.pick.push(token(id));
        break;
      case "all": {
        const select = !model.choices.every((x) => x.selected);
        unpick(model.choices.flatMap((x) => group(x.id)));
        if (select) p.pick = avUnique([...p.pick,...model.choices.map((x) => token(x.id))]);
        break;
      }
      case "type":
        if (!item || !r) return;
        if (value) p.types[r.identity] = value;
        else for (const key of group(id)) delete p.types[token(key)];
        break;
      case "match":
        if (!item?.peers?.some((other) => other.id === value) || !e[value]) return;
        p.separate = p.separate.filter((k) => ![r.identity,token(value)].includes(k));
        p.pairs.push([r.identity,token(value)]);
        if (item.selected || p.pick.includes(token(value))) {
          unpick([id,value]);
          p.pick.push(token(id));
        }
        break;
      case "separate": {
        const keys = group(id).map(token);
        p.pairs = p.pairs.filter((pair) => !pair.some((key) => keys.includes(key)));
        p.separate = avUnique([...p.separate,...keys]);
        break;
      }
      case "remove":
        if (!item?.manual) return;
        p.manual = p.manual.filter((x) => x.id !== id);
        unpick([id]);
        break;
      case "add": {
        const name = displayLabel(value);
        if (!name || !["console","input","external"].includes(id)) return;
        const key = "manual-" + crypto.getRandomValues(new Uint32Array(3)).join("-");
        p.manual.push({id:key,role:id,name});
        p.pick.push(key);
        break;
      }
      case "browse": {
        if (!model.others.some((x) => x.id === id) || !this.c.e[id]?.identity) return;
        p.extra = avUnique([...p.extra, this.c.e[id].identity]);
        this.save(true);
        return void this.scan("additional");
      }
      case "connections": {
        if (!model.selected.length || !this.verified || this.moving) return;
        this.moving = true;
        try {
          const n = this.generation;
          await this.authorized(n);
          if (!this.current(n) || !avSame(this.model().selected, model.selected)) return;
          this.frame.position = this.ui.position();
          this.save(true);
          return this.setup.continueDiscovery(this, model);
        } finally { this.moving = false; }
      }
      case "saved": case "manual":
        this.frame.position = this.ui.position();
        this.save(!!this.setup.hasLocal);
        this.destroy();
        if (action === "saved") return this.setup.go("reuse");
        return this.c.addAudio(() => {
          this.c.renewDraft?.();
          this.setup.render();
        });
      default: return;
    }
    if (this.c.d.equipmentChoices && this.verified) {
      const selected = new Set(this.model().selected);
      this.c.d.equipmentChoices = this.setup.selection.filter((item) => selected.has(item.id));
      if (!this.setup.selection.length) delete this.c.d.equipmentChoices;
    }
    this.save(true);
    this.paint();
  }
  leave() {
    this.frame.position = this.ui.position();
    const park = this.setup.hasLocal || this.prefs.pick.length > 0 || this.prefs.ignore.length > 0;
    this.save(park);
    this.destroy();
    if (this.setup.frames.length > 1) return this.setup.pop();
    return this.setup.finish(park);
  }
}
