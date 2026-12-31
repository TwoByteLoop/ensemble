// Browser transport double. All device data in the contract tests originates
// in the actual b6 server projection, with separate fictional media folders.
async ({cases, active}) => {
  const data = await (await provider("profile/studio",{})).json();
  const rev = ui.d.revision;
  window.inputs = cases;
  window.attempts = [];
  window.visits = [];
  window.browsed = [];
  window.activate = (name, index = 0) => {
    window.activeCase = name;
    window.step = inputs[name].steps[index];
    for (const [id,entry] of Object.entries(step.scan.entities)) {
      data.entities[id] = structuredClone(entry);
      ui.h.states[id] = {state:entry.state, attributes:{source:entry.source}};
    }
    for (const area of inputs[name].areas) data.areas[area] ||= "Room " + area;
    if (ui.composer?.d) {
      Object.assign(ui.composer.s.areas, data.areas);
      Object.assign(ui.composer.e, data.entities);
      ui.composer.d.areas = inputs[name].areas;
    }
  };
  activate(active);
  ui.h.callWS = async (req) => {
    if (req.type !== "media_player/browse_media") { attempts.push(req.type); throw Error(); }
    browsed.push(req);
    if (window.slow === req.entity_id)
      await new Promise((resolve) => { window.releaseRead = resolve; });
    if (window.denied === req.entity_id) throw {code:"forbidden"};
    return structuredClone(step.pages[req.entity_id]?.[req.media_content_type || "root"] || {children:[]});
  };
  ui.h.fetchWithAuth = async (path,opts) => {
    if (path.startsWith("/api/ensemble/gallery/") && !opts?.method) return {ok:false};
    if (path.endsWith("/studio") && !opts.method) return {ok:true,json:async()=>structuredClone(data)};
    if (!path.endsWith("/studio-discover") || opts.method !== "POST") {
      attempts.push(path);
      throw Error("Unexpected write");
    }
    const req = JSON.parse(opts.body);
    visits.push(req);
    const v = structuredClone(req.check ? step.check : step.scan);
    v.revision = rev;
    v.ignored = {};
    for (const [id,r] of Object.entries(v.entities)) {
      if (req.ignore.includes(r.identity)) {
        v.ignored[id] = {name:step.scan.entities[id].name,area:r.area,identity:r.identity};
        delete v.entities[id];
      }
    }
    return {ok:true,json:async()=>v};
  };
  ui.act("compose:manage");
}
