/** Preview is scoped to a single visit to Tune the Lights. Serialize commands
 * per light, coalescing slider movement while a previous request is in flight. */
class MoodPreview {
  constructor(editor){
    this.editor=editor;
    this.enabled=false;
    this.original=new Map();
    this.queues=new Map();
    this.wanted=new Map();
  }
  adjust(id,level){
    if(!this.enabled)return;
    const c=this.editor,x=c.e[id],state=c.card.h.states[id];
    if(level==null&&!this.original.has(id))return;
    if(!this.original.has(id)){
      if(!x||x.group||!["on","off"].includes(state?.state)||
        (x.dim&&state.state==="on"&&!Number.isFinite(state.attributes?.brightness))){
        c.el.querySelector('[role="alert"]').textContent="Saved to the draft only. A single light with a known state is needed to preview.";
        return;
      }
      this.original.set(id,state.state==="off"?0:x.dim?Math.max(1,Math.round(state.attributes.brightness*100/255)):100);
    }
    this.wanted.set(id,level);
    if(this.queues.has(id))return;
    const drain=async()=>{
      while(this.wanted.has(id)&&c.current()){
        const value=this.wanted.get(id);
        this.wanted.delete(id);
        try{
          await c.card.h.callService("ensemble","set_lighting",{
            operation:"studio_test",device:id,studio_revision:c.s.revision,
            studio_area:x.area,level:value??this.original.get(id)
          });
          if(value==null&&!this.wanted.has(id))this.original.delete(id);
        }catch{
          if(c.current())c.el.querySelector('[role="alert"]').textContent="Check the light in Home Assistant. The last change could not be confirmed.";
        }
      }
      this.queues.delete(id);
    };
    this.queues.set(id,Promise.resolve().then(drain));
  }
  async end(keep=false){
    if(!keep)for(const id of this.original.keys())this.adjust(id,null);
    await Promise.all(this.queues.values());
    if(!keep&&this.original.size)throw Error("Some lights could not be restored. Check them or try again.");
    this.enabled=false;this.original.clear();
  }
}

/** Changes below only affect the active draft. No restoration data is serialized. */
class RoomChanges {
  constructor(editor){
    this.editor=editor;
    this.removed=new Map();
    this.setAside=new Map();
    this.nextMood=0;
    this.messages=[];
  }
  capture(room){
    const c=this.editor,d=c.d,belongs=id=>c.e[id]?.area===room;
    const take=rows=>Object.fromEntries(Object.entries(rows).filter(([key])=>belongs(key)));
    const lists={};
    for(const key of ["lights","fans","fan_button","switches","switch_button"])lists[key]=d.spec[key].filter(belongs);
    const moods=d.spec.moods.map((m,index)=>({m,index,levels:take(m.levels)})).filter(x=>Object.keys(x.levels).length);
    const sensors=Object.fromEntries(Object.entries(d.sensors).filter(([,id])=>belongs(id)));
    const av=d.av;
    const equipment=av?["tv","apple","google","cast","appleRemote","googleRemote"].filter(k=>belongs(av[k])):[];
    if(av&&(belongs(av.soundbar?.remote)||belongs(av.soundbar?.player)))equipment.push("soundbar");
    if(av&&belongs(av.audioOutput?.player))equipment.push("audioOutput");
    return {lists,lights:take(d.lights),moods,sensors,equipment};
  }
  impact(room,primary){
    const c=this.editor,{lists,lights,moods,sensors,equipment}=this.capture(room);
    const info=[];
    const count=(n,label)=>{if(n)info.push(n+" "+label)};
    count(Object.keys(lights).length,"lights");
    count(lists.fans.length,"fans");count(lists.switches.length,"switches or outlets");
    count(lists.lights.length+lists.fan_button.length+lists.switch_button.length,"button assignments");
    count(moods.length,"custom moods");
    count(Object.keys(sensors).length,"reading overrides");
    if(equipment.length){
      const av=c.d.av;
      const devices=equipment.map(k=>c.e[av[k]?.player||av[k]?.remote||av[k]]?.name||k);
      const inputs=Object.entries(av.ports||{}).filter(([k])=>equipment.includes("tv")||equipment.includes(k)||equipment.includes(k+"Remote")).map(([,v])=>v);
      const apps=equipment.some(k=>/apple|google/i.test(k))?(av.sceneApps||av.googleApps||[]).map(id=>c.catalog[id]?.[0]||id):[];
      info.push([...devices,...inputs,...apps].join(" · ")+". Review dependent inputs, shortcuts and audio in the remaining rooms.");
    }
    if(!info.length)return "";
    if(primary!==room&&c.pending[0]===room)info.push(primary?c.s.areas[primary]+" becomes primary.":"Choose a new primary room to continue.");
    return info.join(" · ")+" Add this room back before Save Scene to restore its settings.";
  }
  remove(room){
    const c=this.editor,d=c.d,record=this.capture(room);
    this.removed.set(room,record);
    for(const [key,ids] of Object.entries(record.lists))d.spec[key]=d.spec[key].filter(id=>!ids.includes(id));
    for(const id of Object.keys(record.lights))delete d.lights[id];
    for(const metric of Object.keys(record.sensors))delete d.sensors[metric];
    for(const item of record.moods){
      for(const id of Object.keys(item.levels))delete item.m.levels[id];
      item.key=item.m.draftKey??=++this.nextMood;
      if(!Object.keys(item.m.levels).length)this.setAside.set(item.key,{name:item.m.name,icon:item.m.icon,index:item.index});
    }
    c.trimMoods(d.spec.moods,Object.keys(d.lights));
  }
  // Compute dependencies from the complete setup so restoring a player
  // before its display (or vice versa) cannot resurrect missing endpoints.
  project(full){
    if(!full)return null;
    const av=structuredClone(full);
    const absent=id=>this.removed.has(this.editor.e[id]?.area);
    if(absent(av.tv)){
      delete av.tv;av.ports={};av.inputs={};av.channels=[];
    }
    if(absent(av.audioOutput?.player))delete av.audioOutput;
    if(absent(av.soundbar?.remote)||absent(av.soundbar?.player)){
      delete av.soundbar;av.volumeVia="none";
    }
    for(const k of ["google","apple"]){
      if(!absent(av[k])&&!absent(av[k+"Remote"]))continue;
      delete av[k];delete av[k+"Remote"];
    }
    if(!av.google||absent(av.cast))delete av.cast;
    return cleanEquipment(av,this.editor.catalog);
  }
  reconcile(){
    if(!this.full)return;
    const c=this.editor,d=c.d,projected=this.project(this.full);
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    if(same(d.av,this.last)){
      d.av=projected;
    }else if(!d.av||!projected||d.av.tv&&projected.tv&&d.av.tv!==projected.tv){
      // A replacement display owns its own ports and explicit removal wins.
      this.messages.push("Review entertainment. Your newer choice was kept.");
    }else{
      const current=this.project(d.av)||{};
      const merged={...projected};
      let conflict=false;
      for(const k of new Set([...Object.keys(current),...Object.keys(this.last||{})])){
        if(same(current[k],this.last?.[k]))continue;
        if(!same(projected[k],this.last?.[k])&&!same(current[k],projected[k]))conflict=true;
        if(k in current)merged[k]=current[k];else delete merged[k];
      }
      d.av=cleanEquipment(merged,c.catalog);
      if(conflict)this.messages.push("Review entertainment. Your newer choices were kept.");
    }
    this.last=structuredClone(projected);
    if(!this.removed.size)this.full=this.last=null;
  }
  restore(room){
    const c=this.editor,d=c.d,r=this.removed.get(room);
    if(!r)return;
    this.removed.delete(room);
    Object.assign(d.lights,r.lights);
    for(const [k,ids] of Object.entries(r.lists))d.spec[k]=[...new Set([...d.spec[k],...ids])];
    const conflict=field=>this.messages.push("Review "+field+" for "+c.s.areas[room]+". A newer choice was kept.");
    for(const {key,levels} of r.moods){
      let active=d.spec.moods.find(x=>x.draftKey===key);
      const saved=this.setAside.get(key);
      if(!active&&saved&&d.spec.moods.length<5&&!d.spec.moods.some(x=>x.name.toLowerCase()===saved.name.toLowerCase())){
        active={name:saved.name,levels:{},draftKey:key};
        if(saved.icon)active.icon=saved.icon;
        d.spec.moods.splice(saved.index,0,active);
        this.setAside.delete(key);
      }
      if(active)Object.assign(active.levels,levels);else conflict("moods");
    }
    for(const [k,id] of Object.entries(r.sensors)){
      if(!d.sensors[k]&&!d.spec.hide.includes(k))d.sensors[k]=id;else conflict(k);
    }
  }
  apply(areas){
    const c=this.editor,d=c.d;
    this.messages=[];
    for(const a of d.areas)if(!areas.includes(a))this.remove(a);
    if(!this.full&&d.av&&[...this.removed.values()].some(r=>r.equipment.length)){
      this.full=this.last=structuredClone(d.av);
    }
    d.areas=[...areas];
    for(const a of [...areas].reverse())this.restore(a);
    this.reconcile();
    const byRoom=(a,b)=>areas.indexOf(c.e[a]?.area)-areas.indexOf(c.e[b]?.area);
    d.lights=Object.fromEntries(Object.keys(d.lights).sort(byRoom).map(id=>[id,d.lights[id]]));
    for(const k of ["lights","fans","fan_button","switches","switch_button"])d.spec[k].sort(byRoom);
    for(const k of ["light","fan","switch"])if(c.ids(k).length&&!d.spec[c.mainKey(k)].length)
      this.messages.push("Review the "+k+" button. Individual controls are still available.");
    if([...this.removed.values()].some(r=>r.equipment.length))this.messages.push("Review entertainment assignments before saving.");
  }
}

/** Prune links with no endpoint after a room removal or a disconnection. */
function cleanEquipment(av,catalog){
  const players=["apple","google"].filter(k=>av[k]);
  const available=new Set(players);
  av.preferred=[...new Set([...(av.preferred||[]).filter(k=>available.has(k)),...players])];
  av.ports??={};
  for(const k of ["apple","google"])if(!available.has(k))delete av.ports[k];
  const keys=new Set([...players,...Object.keys(av.ports)]);
  if(av.labels)for(const key in av.labels)if(!keys.has(key))delete av.labels[key];
  if(av.hidden)av.hidden=av.hidden.filter(key=>keys.has(key));
  if(av.volumeVia&&!available.has(av.volumeVia))av.volumeVia="none";
  if(av.wakeProxy!=="manual"&&!available.has(av.wakeProxy))delete av.wakeProxy;
  if(!av.google){delete av.cast;delete av.castSignal;av.googleApps=[]}
  if(!av.apple)delete av.airplaySignal;
  if(av.receiverApps){
    if(!av.cast)delete av.receiverApps.cast;
    if(!av.apple)delete av.receiverApps.airplay;
  }
  if(av.sceneApps)av.sceneApps=av.sceneApps.filter(id=>{
    const k=av.appPlayer?.[id];
    if(k)return available.has(k);
    return av.apple&&catalog[id]?.[1]||av.google&&av.googleApps?.includes(id);
  });
  if(av.appPlayer)for(const id in av.appPlayer)if(!av.sceneApps?.includes(id))delete av.appPlayer[id];
  if(av.sceneApps)av.googleApps=(av.googleApps||[]).filter(id=>av.sceneApps.includes(id));
  if(!Object.keys(av.ports).length){
    if(!players.length)return null;
    av.adapter="player";
  }
  return av;
}
