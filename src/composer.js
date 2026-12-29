/** Explicitly opened, admin-only editor. Only a reviewed proposal may be committed. */
function openComposer(card,entry) {
  if (!card.d?.admin || card.options?.preview || card.composer) return;
  const editor=card.composer=new SceneComposer(card,entry);
  return editor.start();
}
class SceneComposer {
  constructor(card,entry){
    this.card=card;
    this.entry=entry;
    this.epoch=card.epoch;
    this.el=document.createElement("dialog");
    this.el.id="composer";
    this.el.setAttribute("aria-label","Compose");
    this.origin=card.shadowRoot.activeElement;
    card.shadowRoot.append(this.el);
    for(const name of ["click","input","change","keydown","keyup","pointerdown","pointerup","pointercancel","pointermove","touchstart","touchmove","touchend","dblclick","contextmenu"])
      this.el.addEventListener(name,e=>e.stopPropagation());
    this.el.oncancel=e=>{e.preventDefault();if(!this.busy)this.back?.()};
    this.el.onclick=e=>{
      const btn=e.target.closest("[data-c]");
      if(!btn || btn.disabled || this.busy || !this.current())return;
      const cb=this.handlers[btn.dataset.c];
      if(cb)this.run(cb);
    };
    this.el.oninput=e=>{
      const cb=this.handlers[e.target.dataset.input];
      if(cb && !this.busy && this.current()) cb(e.target);
    };
    this.el.onchange=e=>{
      const cb=this.handlers[e.target.dataset.change];
      if(cb && !this.busy && this.current())this.run(()=>cb(e.target));
    };
    this.el.showModal();
  }
  current(){return this.card.composer===this && this.epoch===this.card.epoch && this.card.d?.admin && this.el.open}
  close(){
    this.el.close();this.el.remove();this.handlers=[];
    clearTimeout(this.tapTimer);
    if(this.card.composer===this)this.card.composer=null;
    if(this.origin?.isConnected)this.origin.focus({preventScroll:true});
  }
  async run(cb){
    if(!this.current()||this.busy)return;
    this.busy=true;this.el.setAttribute("aria-busy","true");
    try {await cb()}
    catch(e){
      if(this.current()){
        const node=this.el.querySelector('[role="alert"]');
        node.textContent=e.message||"Couldn’t finish. Check your connection.";
        node.scrollIntoView({block:"nearest"});
      }
    }finally{this.busy=false;this.el.removeAttribute("aria-busy")}
  }
  start(){
    return this.run(async()=>{
      this.page("Compose","Opening Home Studio","Reading your rooms and saved scenes…",()=>this.close());
      this.mount("");
      await this.load();
      if(!this.current())return;
      if(this.s.order.length)this.library();else this.create();
    });
  }
  async load(){
    const raw=await this.card.studioRequest("");
    if(!this.current())return;
    if(raw.revision!==this.card.d.revision)throw Error("Your profile changed. Reopen Compose.");
    this.s=this.card.studioDraft(raw);this.e=raw.entities;this.meta=raw.areaInfo||{};
    this.options=Object.keys(this.e).filter(id=>{
      const x=this.e[id];
      return !x.reason || (x.reason==="Offline" && id.startsWith("media_player.") && x.kind==="tv");
    });
  }
  page(tag,title,text,back,label="Back",preserve=false){
    this.y=preserve?this.el.querySelector(".cs-body")?.scrollTop||0:0;
    this.handlers=[];this.back=back;
    this.top=this.btn(renderIcon("back",17)+escapeHtml(label),back,"soft")+
      "<small>ENSEMBLE</small>"+this.btn("Close",()=>this.exit(),"soft");
    this.intro='<span class="cs-tag">'+escapeHtml(tag)+'</span><h1 tabindex="-1">'+escapeHtml(title)+'</h1>'+(text?"<p>"+escapeHtml(text)+"</p>":"");
  }
  mount(content,footer=""){
    if(!this.current())return;
    const photo=this.card.studioBackground(this.s||{pictures:{}},{background:this.d?.background||this.card.d.pages.apps?.background});
    this.el.innerHTML=`<div class="cs-photo"${photo.background}>${photo.photo}</div>
      <header>${this.top}</header><main><div class="cs-intro">${this.intro}</div>
      <section class="cs-panel"><div class="cs-body">${content}</div><div role="alert"></div>
      ${footer?'<footer>'+footer+'</footer>':""}</section></main>`;
    this.el.querySelector(".cs-body").scrollTop=this.y;
    this.el.scrollTop=0;this.el.querySelector("h1")?.focus({preventScroll:true});
  }
  on(fn){return this.handlers.push(fn)-1}
  btn(body,fn,cls="",disabled=false,label=""){
    return `<button type="button" class="${cls}" data-c="${this.on(fn)}" ${disabled?"disabled":""} ${label?'aria-label="'+escapeHtml(label)+'"':""}>${body}</button>`
  }
  primary(label,fn,disabled=false){return this.btn(escapeHtml(label)+renderIcon("next",18),fn,"primary",disabled)}
  row(title,hint,fn,icon="layers",value="",selected=false){
    return this.btn(`<i>${renderIcon(icon,21)}</i><span><b>${escapeHtml(title)}</b>${hint?'<small>'+escapeHtml(hint)+'</small>':""}</span><em>${escapeHtml(value)}</em>${renderIcon(selected?"check":"next",18)}`,fn,"cs-row"+(selected?" chosen":""));
  }
  heading(label){return '<h3>'+escapeHtml(label)+'</h3>'}
  input(label,value,cb,limit=48){
    return `<label class="cs-input">${escapeHtml(label)}<input type="text" maxlength="${limit}" value="${escapeHtml(value||"")}" data-input="${this.on(t=>cb(t.value))}"></label>`
  }
  search(label){
    return `<input type="search" placeholder="${label}" aria-label="${label}" data-input="${this.on(i=>{
      const q=i.value.toLocaleLowerCase().trim();
      let matched=0;
      for(const item of this.el.querySelectorAll("[data-find]")){
        item.hidden=!item.dataset.find.toLocaleLowerCase().includes(q);
        if(!item.hidden)matched++;
      }
      for(const group of this.el.querySelectorAll("[data-section]")){
        group.hidden=!group.querySelector("[data-find]:not([hidden])");
        if(group.tagName==="DETAILS")group.open=!!q;
      }
      this.el.querySelector(".no-results").hidden=matched>0;
    })}"><p hidden class="no-results">No matches. Try another name.</p>`
  }
  picker(title,options,selected,done,back){
    this.page("Compose",title,"",back);
    let html=options.length>5?this.search("Search options"):"";
    html+=options.map(o=>`<div data-find="${escapeHtml(o.title+" "+(o.hint||"")+" "+(o.id||""))}">${this.row(o.title,o.hint,()=>{done(o.id);back()},o.icon||"layers",o.value,selected===o.id)}</div>`).join("");
    this.mount(html||"<p>No available choices.</p>",this.btn("Cancel",back,"soft"));
  }
  exit(){
    if(!this.d)return this.close();
    if(this.confirming)return;
    this.confirming=true;
    const resume=()=>{this.confirming=false;this.resume?.()};
    this.page("Compose","Discard draft?","Your saved scenes stay in place. Live device changes remain.",resume);
    this.mount(this.btn("Discard Draft",()=>this.close(),"soft"),this.primary("Keep editing",resume));
  }
  library(){
    this.d=null;this.live=false;this.resume=null;
    const s=this.s;
    this.page("Home Studio","Your Scenes","Open a scene to change its rooms and controls, or add another.",()=>this.close(),this.entry==="report"?"Rehearsal":this.entry==="saved"?"Dashboard":"Backstage");
    const html=s.order.map(k=>this.row(s.scenes[k].title,k===s.home?"Opens first":s.scenes[k].areas.map(a=>s.areas[a]||a).join(" · "),()=>this.create(k),"edit")+
      (s.home===k?"":this.btn("Open first",()=>this.review(k,true),"link"))).join("");
    this.mount(html,this.btn("+ Add Scene",()=>this.create(),"soft")+this.primary("Finish",()=>{
      const card=this.card;this.close();card.hide();
      if(card.d.pages[s.home])card.go(s.home);
    }));
  }
  create(key=""){
    const s=this.s;
    this.card.studioEdit(s,key);
    const e=this.d=s.edit;
    this.key=key;this.maps=new Map();this.live=false;this.confirming=false;this.catalog=structuredClone(s.catalog);
    const oldMoods=["calm","movie","focus"].map(k=>{
      const levels={};
      for(const [id,x] of Object.entries(e.lights)){
        const n=x[k];
        if(n!=null && n!=="keep")levels[id]=n==="on"||n===true?100:n==="off"||n===false?0:+n;
      }
      return {name:displayTitle(k),levels};
    }).filter(m=>Object.keys(m.levels).length);
    e.spec=structuredClone(e.base.composition||{lights:Object.keys(e.lights),fans:e.fan?[e.fan]:[],fan_button:e.fan?[e.fan]:[],switches:[],switch_button:[],moods:oldMoods});
    e.spec.hide??=[];
    e.ready=new Set(key?["light","fan","switch"].filter(k=>this.ids(k).length):[]);
    e.av=structuredClone(e.base.av||null);
    if(key)this.editor();
    else {
      const previous=this.card.composeDraft;
      if(previous?.revision===s.revision && previous.digest===s.digest)e.areas=previous.areas.filter(id=>Object.hasOwn(s.areas,id));
      this.rooms();
    }
  }
  ids(k){return k==="light"?Object.keys(this.d.lights):this.d.spec[k==="fan"?"fans":"switches"]}
  mainKey(k){return k==="light"?"lights":k+"_button"}
  candidates(kind,areas=this.d.areas){
    return areas.flatMap(area=>this.options.filter(id=>id.startsWith(kind+".") && this.e[id].area===area));
  }
  rooms(returning=false,keep=false){
    const d=this.d,s=this.s;
    if(!keep)this.pending=[...d.areas];
    const a=this.pending,redraw=()=>this.rooms(returning,true);
    this.resume=redraw;
    const back=returning?()=>this.editor():()=>{this.card.composeDraft={revision:s.revision,digest:s.digest,areas:[...a]};s.order.length?this.library():this.close()};
    const label=returning?"Scene":s.order.length?"Your Scenes":this.entry==="report"?"Rehearsal":this.entry==="manage"?"Backstage":"Welcome";
    this.page("Compose",this.key?"Edit a Scene":"Create a Scene","You’re the composer. Bring the controls for one or more rooms together on a single dashboard page.",back,label,keep);
    const names=s.areas;
    const selections=a.map((id,i)=>'<div class="cs-chosen"><b>'+ (i+1)+" · "+escapeHtml(names[id]||id)+'</b>'+(i===0?"<em>Primary</em>":"")+
      (a.length>1?[-1,1].map(delta=>this.btn(delta<0?"↑":"↓",()=>{a.splice(i+delta,0,...a.splice(i,1));redraw()},"cs-mini",!a[i+delta],delta<0?"Move earlier":"Move later")).join(""):"")+
      this.btn("×",()=>{a.splice(i,1);redraw()},"cs-mini",false,"Remove "+names[id])+"</div>").join("");
    const floors=new Map((s.floors||[]).map(f=>[f,[]]));
    let total=0;
    for(const area of Object.keys(names).sort((a,b)=>names[a].localeCompare(names[b]))){
      const rows=["light","fan","switch","media_player"].map((k,i)=>{
        const ids=this.candidates(k,[area]);
        return ids.length?ids.length+" "+["light","fan","switch","player"][i]+(ids.length===1?"":i===2?"es":"s"):"";
      }).filter(Boolean);
      if(!rows.length)continue;
      total++;
      const {floor,icon}=this.meta[area]||{},key=floor||"Other rooms";
      if(!floors.has(key))floors.set(key,[]);
      const search=names[area]+" "+this.options.filter(id=>this.e[id].area===area).map(id=>this.e[id].name).join(" ");
      floors.get(key).push('<div data-find="'+escapeHtml(search)+'">'+this.row(names[area],rows.join(" · "),()=>{
        if(a.includes(area))a.splice(a.indexOf(area),1);else a.push(area);
        redraw()
      },isNativeIcon(icon)?icon:"house","",a.includes(area))+"</div>");
    }
    const hint=!a.length?"Choose your primary room first.":a.length===1?"Add rooms to complement "+names[a[0]]+", or continue with just this room.":"Use the arrows to set room order. The first room sets the suggested controls.";
    const list=[...floors].map(([f,rows])=>rows.length?'<div data-section>'+this.heading(f)+rows.join("")+'</div>':"").join("");
    const info="<p>For switches and outlets, add the "+escapeHtml(s.common.label)+" label to each eligible entity in Home Assistant, then reopen Compose.</p>";
    this.mount(this.heading("Choose rooms · "+total)+selections+"<p>"+escapeHtml(hint)+"</p>"+(total?this.search("Find a room or control")+list:"<p>Assign a light, fan or supported player to a room in Home Assistant to get started.</p>")+info,
      this.primary("Compose Your Scene",()=>this.acceptRooms(),!a.length));
  }
  acceptRooms(force=false){
    const d=this.d, a=this.pending;
    const removed=d.areas.filter(x=>!a.includes(x)),belongs=id=>removed.includes(this.e[id]?.area);
    const av=d.av && ["apple","google","cast","tv","appleRemote","googleRemote"].some(k=>belongs(d.av[k]));
    if(removed.length && !force){
      const back=()=>this.rooms(true,true);
      this.page("Compose","Remove rooms?","Their controls and moods will leave this scene."+(av?" Set up entertainment again after removing its equipment.":""),back);
      return this.mount(this.btn("Keep rooms",back,"soft"),this.primary("Remove rooms",()=>this.acceptRooms(true)));
    }
    if(av)d.av=null;
    for(const [k,id] of Object.entries(d.sensors))if(belongs(id))delete d.sensors[k];
    for(const id of Object.keys(d.lights))if(belongs(id))delete d.lights[id];
    for(const key of ["fans","fan_button","switches","switch_button","lights"])d.spec[key]=d.spec[key].filter(id=>!belongs(id));
    this.trimMoods(d.spec.moods,Object.keys(d.lights));
    d.areas=[...a];delete this.card.composeDraft;this.editor();
  }
  floor(){
    const a=this.d.areas,floors=new Set(a.map(id=>this.meta[id]?.floor).filter(Boolean));
    return this.d.spec.floor||this.meta[a[0]]?.floor||(floors.size===1?[...floors][0]:"");
  }
  sensor(metric){
    const d=this.d;
    if(d.spec.hide.includes(metric))return "";
    const room=d.areas[0],list=this.sensorIds(metric).filter(id=>this.e[id].area===room);
    return d.sensors[metric]||this.meta[room]?.preferred?.[metric]||(list.length===1?list[0]:"");
  }
  sensorIds(metric){return this.options.filter(id=>id.startsWith("sensor.")&&this.e[id].kind===metric)}
  reading(id){
    const state=this.card.h.states[id];
    if(!state||offline(state.state))return "—";
    return state.state+(state.attributes.unit_of_measurement||"");
  }
  readings(tab="temperature"){
    const d=this.d,selected=this.sensor(tab),list=this.sensorIds(tab);
    this.page("Compose","Room Readings","Choose a source for each reading. Only the values appear on your scene.",()=>this.editor());
    let html='<div class="cs-tabs">'+["temperature","humidity"].map(metric=>this.btn(displayTitle(metric),()=>this.readings(metric),metric===tab?"chosen":"")).join("")+"</div>";
    html+=this.search("Find a room or sensor");
    const choose=id=>{
      d.spec.hide=d.spec.hide.filter(x=>x!==tab);delete d.sensors[tab];
      if(id)d.sensors[tab]=id;else if(id==="")d.spec.hide.push(tab);
      this.readings(tab);
    };
    const area=id=>this.e[id].area;
    const entries=(ids,group)=>'<div data-section>'+this.heading(group)+ids.map(id=>{
      const name=this.s.areas[area(id)]||"No area";
      const many=list.filter(x=>area(x)===area(id)).length>1;
      const title=this.e[id].name;
      return '<div data-find="'+escapeHtml(name+" "+title+" "+id)+'">'+this.row(name,many?title:"",()=>choose(id),tab==="temperature"?"temp":"drop",this.reading(id),id===d.sensors[tab])+'</div>';
    }).join("")+"</div>";
    html+=this.row("Automatic","Use the primary room’s preferred or only sensor",()=>choose(null),"house",selected&&!d.sensors[tab]?this.reading(selected):"",!d.spec.hide.includes(tab)&&!d.sensors[tab]);
    const current=d.areas.flatMap(k=>list.filter(id=>area(id)===k)),other=list.filter(id=>!d.areas.includes(area(id)));
    if(current.length)html+=entries(current,"In this scene");
    if(other.length)html+='<details data-section '+(other.includes(selected)?"open":"")+'><summary>Other rooms</summary>'+entries(other,"")+"</details>";
    html+=this.row("Don’t display","",()=>choose(""),"close","",d.spec.hide.includes(tab));
    this.mount(html,this.primary("Done",()=>this.editor()));
  }
  editor(){
    const d=this.d,back=()=>this.editor();
    this.resume=back;
    this.page("Home Studio",d.title||"Name Your Scene","",()=>this.rooms(true),"Rooms");
    this.intro=this.btn(escapeHtml(this.floor()||"Select Floor")+renderIcon("edit",16),()=>this.picker("Scene Floor",
      [{id:"",title:"Automatic"},...(this.s.floors||[]).map(id=>({id,title:id}))],d.spec.floor||"",id=>{if(id)d.spec.floor=id;else delete d.spec.floor},back),"cs-tag")+
      '<h1 tabindex="-1">'+this.btn(escapeHtml(d.title||"Name Your Scene")+renderIcon("edit",24),()=>this.rename(),"cs-title")+"</h1><p>"+
      escapeHtml(d.areas.map(id=>this.s.areas[id]).join(" · "))+"</p>";
    const readings=["temperature","humidity"].filter(k=>this.sensor(k)).map(k=>renderIcon(k==="temperature"?"temp":"drop",20)+escapeHtml(this.reading(this.sensor(k)))).join(" ");
    this.intro+=this.btn(readings?readings+renderIcon("edit",18):"Select Readings",()=>this.readings(),"read-edit")+this.btn("Select Background",()=>this.backgrounds(),"soft");
    let content="";
    for(const [k,name,icon] of [["light","Lights","bulb"],["fan","Fans","fan"],["switch","Switches & Outlets","plug"]]){
      if(!this.candidates(k).length&&!this.ids(k).length)continue;
      const selected=this.ids(k),main=d.spec[this.mainKey(k)],ready=d.ready.has(k);
      const state=main.filter(id=>this.card.h.states[id]?.state==="on").length;
      const note=!ready?"Set up":main.length?this.live?state+" on":main.length+" on button":selected.length?"Individual only":"Disabled";
      const configure=()=>this.configure(k);
      content+='<div class="cs-control '+(ready?"":"empty")+'">'+this.btn(renderIcon(icon,25)+"<span><b>"+name+"</b><small>"+note+"</small></span>",!ready?configure:()=>this.use(k),"tile "+k,ready&&!main.length)+
        this.btn(ready?renderIcon("edit",18):"+",configure,"cs-mini",false,"Edit "+name)+"</div>";
    }
    if(d.av || this.candidates("media_player").length)
      content+=this.row("Entertainment",d.av?"Edit display, inputs and audio":"Set up entertainment",()=>this.entertainment(),"tv");
    const count=["light","fan","switch"].reduce((s,k)=>s+this.ids(k).length,0);
    const footer=this.primary("Review Scene",()=>d.title.trim()?this.review():this.rename(),!count&&!d.av);
    this.mount(this.heading("Scene controls")+(content||"<p>Choose rooms with available equipment.</p>")+
      (count?this.btn("Individual controls"+(this.ids("light").length?" & moods":""),()=>this.individual(),"link"):"")+
      (count?this.btn(this.live?"Live controls on · Disable":"Enable live controls",()=>this.live?this.disable():this.enable(back),"soft"):"")+
      "<p>"+(this.live?"Taps operate real devices. Use the pencils to edit.":"Choose a control to set it up. Only assigned buttons appear after saving.")+"</p>",footer);
    this.gestures();
  }
  rename(){
    let title=this.d.title || this.d.areas.map(a=>this.s.areas[a]).join(" + ").slice(0,48);
    this.page("Compose","Name Your Scene","Choose the title you’ll see on the dashboard.",()=>this.editor());
    this.mount(this.input("Scene title",title,t=>{title=t}),this.primary("Set Title",()=>{
      if(!title.trim())throw Error("Enter a title.");
      this.d.title=title.trim();this.editor()
    }));
    this.el.querySelector("input").select();
  }
  backgrounds(){
    const d=this.d;
    this.page("Compose","Select Background","Use a profile image or add a JPG, PNG or WebP file.",()=>this.editor());
    const pick=async t=>{
      const file=t.files[0];if(!file)return;
      if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>4*1024**2)throw Error("Choose a JPG, PNG or WebP up to 4 MB.");
      const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file)});
      if(!this.current())return;
      const name="scene_"+Date.now()+"."+file.type.split("/")[1].replace("jpeg","jpg");
      this.s.pictures[name]=data.split(",")[1];d.background=name;this.editor();
    };
    const items=[...this.s.photos,...Object.keys(this.s.pictures)].map(name=>{
      const img=this.card.studioBackground(this.s,{background:name});
      return this.btn('<span class="thumb"'+img.background+'>'+img.photo+'</span><span>'+escapeHtml(name)+'</span>'+renderIcon(d.background===name?"check":"next",18),()=>{d.background=name;this.editor()},"cs-row");
    }).join("");
    this.mount(items+`<label class="cs-input">Add a photo<input type="file" accept="image/jpeg,image/png,image/webp" data-change="${this.on(pick)}"></label>`);
  }
  trimMoods(moods,ids){
    for(const m of moods)for(const id of Object.keys(m.levels))if(!ids.includes(id))delete m.levels[id];
    for(let i=moods.length-1;i>=0;i--)if(!Object.keys(moods[i].levels).length)moods.splice(i,1);
  }
  configure(k){
    const d=this.d,ids=this.ids(k);
    const choices=[...new Set([...this.candidates(k),...ids])];
    const all=d.ready.has(k)?ids:choices.filter(id=>k!=="switch" && !this.e[id]?.group);
    const main=d.ready.has(k)?d.spec[this.mainKey(k)]:all.filter(id=>this.e[id]?.area===d.areas[0]);
    this.work={k,choices,all:new Set(all),main:new Set(main),moods:structuredClone(d.spec.moods)};
    this.matrix();
  }
  matrix(keep=false){
    const {k,choices,all,main}=this.work;
    const name=k==="light"?"Lights":k==="fan"?"Fans":"Switches";
    const noun=k==="switch"?"switches and outlets":name.toLowerCase();
    this.page("Compose · "+name,k==="light"?"Light the Stage":k==="fan"?"Set Up Fans":"Switches & Outlets",
      "Include the "+noun+" you want to see when you swipe up. Choose which ones switch together when you tap "+name+".",()=>this.editor(),"Scene",keep);
    const bulk=(which,on)=>{
      if(which===all){all.clear();if(on)choices.forEach(id=>all.add(id));else main.clear()}
      else {main.clear();if(on)all.forEach(id=>main.add(id))}
      this.matrix(true)
    };
    const col=(title,set)=>'<div><b>'+title+"</b><em>"+set.size+" selected</em><div>"+this.btn("All",()=>bulk(set,true),"cs-mini",false,title+" · All")+this.btn("Clear",()=>bulk(set,false),"cs-mini",false,title+" · Clear")+"</div></div>";
    let html='<div class="cs-grid labels"><b>'+name+'</b>'+col("Include in Scene",all)+col("Control with "+name+" Button",main)+'</div>';
    const check=(id,set,disabled=false)=>`<label><input type="checkbox" aria-label="${escapeHtml(this.e[id]?.name||id)} · ${set===all?"Include in scene":"Control with "+name+" button"}" ${disabled?"disabled":""} ${set.has(id)?"checked":""} data-change="${this.on(t=>{
      if(t.checked)set.add(id);else {set.delete(id);if(set===all)main.delete(id)}
      this.matrix(true)
    })}"></label>`;
    let group;
    for(const id of choices){
      const item=this.e[id]||{},room=item.area||"missing";
      if(room!==group){group=room;html+=this.heading((this.s.areas[room]||"Review assignment")+(room===this.d.areas[0]?" · Primary":""))}
      html+='<div class="cs-grid"><span>'+escapeHtml(item.name||id)+'<small>'+escapeHtml(item.reason||(item.group?"Light group":item.dim?"Dimmable":"On and off"))+'</small></span>'+check(id,all)+check(id,main,!all.has(id))+"</div>";
    }
    this.mount(html,(k==="light"?this.btn("Mood Lighting",()=>this.moods(),"soft",!all.size):"")+this.primary("Done",()=>this.done()));
  }
  done(){
    const w=this.work,d=this.d,ids=w.choices.filter(id=>w.all.has(id));
    d.spec[this.mainKey(w.k)]=ids.filter(id=>w.main.has(id));
    if(w.k==="light"){
      d.lights=Object.fromEntries(ids.map(id=>{
        const row={entity:id,...d.lights[id]};
        const [lo,hi]=this.e[id]?.bounds||[0,100];
        if(lo && row.min==null)row.min=lo;
        if(hi!==100 && row.max==null)row.max=hi;
        return [id,row];
      }));
      this.trimMoods(w.moods,ids);d.spec.moods=w.moods;
    }else d.spec[w.k==="fan"?"fans":"switches"]=ids;
    d.ready.add(w.k);this.editor();
  }
  moods(){
    const w=this.work;
    this.trimMoods(w.moods,[...w.all]);
    this.page("Compose · Lighting","Set the Mood","Choose a suggestion or create a mood. Set up to five, plus Max.",()=>this.matrix(),"Lights");
    let html=this.heading("Scene moods · "+w.moods.length+" of 5 custom");
    w.moods.forEach((m,i)=>{
      const levels=Object.values(m.levels);
      const shift=n=>{w.moods.splice(i+n,0,...w.moods.splice(i,1));this.moods()};
      html+='<div class="cs-chosen">'+this.btn(escapeHtml(m.name)+renderIcon("edit",16),()=>this.tune(i),"link")+
        this.btn("↑",()=>shift(-1),"cs-mini",!i,"Earlier")+this.btn("↓",()=>shift(1),"cs-mini",i===w.moods.length-1,"Later")+
        this.btn("×",()=>{w.moods.splice(i,1);this.moods()},"cs-mini",false,"Remove "+m.name)+"</div><small>"+
        levels.filter(v=>v>0).length+" on · "+levels.filter(v=>v===0).length+" off · "+(w.all.size-levels.length)+" unchanged</small>";
    });
    html+='<p><b>Max</b> · Every light in this scene at its highest allowed brightness.</p>';
    if(w.moods.length<5){
      html+=this.heading("Suggestions");
      for(const [name,desc] of [["Calm","Soft light for unwinding"],["Movie","Low light for watching a movie"]]){
        if(!w.moods.some(m=>m.name===name))html+=this.row(name,desc,()=>this.tune(-1,name),name==="Calm"?"moon":"clapper");
      }
      html+=this.btn("+ Add a mood",()=>this.tune(-1),"soft");
    }
    this.mount(html,this.primary("Done",()=>this.done()));
  }
  tune(index,suggestion=""){
    const w=this.work;
    this.mood=structuredClone(w.moods[index]||{name:suggestion,levels:{}});
    if(suggestion)for(const id of w.all){
      const x=this.e[id];
      if(x && x.area===this.d.areas[0])this.mood.levels[id]=x.dim?(suggestion==="Calm"?35:12):0;
    }
    this.tuning(index);
  }
  tuning(i,preserve=false){
    const w=this.work,m=this.mood,levels=m.levels,again=()=>this.tuning(i,true);
    this.page("Mood Lighting","Set the Mood","Choose a level for each light. Unchanged leaves its current setting alone.",()=>this.moods(),"Moods",preserve);
    let html=this.input("Mood name",m.name,t=>{m.name=t},32);
    let group;
    for(const id of w.choices.filter(id=>w.all.has(id))){
      const x=this.e[id];if(!x)continue;
      if(group!==x.area){group=x.area;html+=this.heading(this.s.areas[group])}
      const v=levels[id];
      const set=val=>{if(val===undefined)delete levels[id];else levels[id]=val;again()};
      html+='<div class="cs-lamp"><b>'+escapeHtml(x.name)+'</b><div class="cs-tabs">'+
        this.btn("Unchanged",()=>set(undefined),v==null?"chosen":"")+
        this.btn("Off",()=>set(0),v===0?"chosen":"")+this.btn("On",()=>set(100),v>0?"chosen":"")+"</div>"+
        (v>0 && x.dim?this.range(id,v,n=>{levels[id]=n}):"")+"</div>";
    }
    this.mount(html,this.btn(this.live?"Test on lights":"Enable live test",()=>this.live?this.send(levels,again):this.enable(again),"soft",!Object.keys(levels).length)+this.primary("Set Mood",()=>{
      m.name=m.name.trim();
      if(!m.name || m.name.toLowerCase()==="max"||w.moods.some((v,j)=>i!==j&&v.name.toLowerCase()===m.name.toLowerCase()))throw Error("Give this mood a unique name. Max is reserved.");
      if(!Object.keys(levels).length)throw Error("Choose a setting for at least one light.");
      if(i>=0)w.moods[i]=m;else w.moods.push(m);
      this.moods();
    }));
  }
  range(id,v,input,change){
    const [lo,hi]=this.e[id].bounds||[0,100];
    return `<label class="cs-range"><input type="range" min="${Math.max(1,lo)}" max="${hi}" value="${v}" aria-label="${escapeHtml(this.e[id].name)} brightness" data-input="${this.on(t=>{t.nextElementSibling.textContent=t.value+"%";input(+t.value)})}" data-change="${this.on(t=>change?.(+t.value))}"><output>${Math.max(lo,Math.min(v,hi))}%</output></label>`;
  }
  disable(){this.live=false;this.editor()}
  enable(back){
    this.page("Compose","Enable live controls?","Your taps and tests will operate real lights, fans and switches. Leaving without saving won’t undo those changes.",back);
    this.mount("<p>Lighting groups and entertainment become available on the saved dashboard.</p>",
      this.btn("Cancel",back,"soft")+this.primary("Enable live controls",()=>{this.live=true;back()}));
  }
  async send(values,after){
    if(!this.live || !this.current())return;
    if(!Object.keys(values).length)throw Error("Select a device to test.");
    if(Object.keys(values).some(id=>!this.e[id]||this.e[id].group))throw Error("Test light groups from the saved dashboard.");
    for(const [id,level] of Object.entries(values)){
      if(!this.current()||!this.live)return;
      await this.card.h.callService("ensemble","set_lighting",{operation:"studio_test",device:id,level,studio_area:this.e[id].area,studio_revision:this.s.revision});
    }
    if(this.current())after();
  }
  use(k){
    if(!this.live)return this.enable(()=>this.editor());
    if(this.tapTimer){
      clearTimeout(this.tapTimer);this.tapTimer=null;
      if(this.tapKind===k && this.tapView===this.handlers)return this.individual(k);
    }
    this.tapKind=k;this.tapView=this.handlers;
    const token=this.handlers;
    this.tapTimer=setTimeout(()=>{
      this.tapTimer=null;
      if(this.handlers!==token)return;
      const ids=this.d.spec[this.mainKey(k)];
      const on=ids.some(id=>this.card.h.states[id]?.state==="on");
      this.run(()=>this.send(Object.fromEntries(ids.map(id=>[id,on?0:100])),()=>this.editor()));
    },285);
  }
  gestures(){
    const tile=this.el.querySelector(".tile.light");
    if(!tile||!this.live || !this.d.ready.has("light"))return;
    let y=null;
    tile.onpointerdown=e=>{y=e.clientY;tile.setPointerCapture(e.pointerId)};
    tile.onpointercancel=()=>{y=null};
    tile.onpointerup=e=>{
      if(y===null || Math.abs(e.clientY-y)<9)return;
      const ids=this.d.spec.lights.filter(id=>this.e[id]?.dim);
      const n=Math.round(Math.max(1,Math.min(100,100*(tile.getBoundingClientRect().bottom-e.clientY)/tile.offsetHeight)));
      y=null;tile.disabled=true;
      this.run(()=>this.send(Object.fromEntries(ids.map(id=>[id,n])),()=>this.editor())).finally(()=>tile.disabled=false);
    };
    tile.style.touchAction="none";
  }
  individual(kind=""){
    const back=()=>this.editor(),again=()=>this.individual(kind),d=this.d;
    this.page("Compose","Scene controls",this.live?"Changes here operate real devices.":"Enable live controls to test these devices.",back,"Scene");
    let html="";
    if((!kind||kind==="light")&&this.ids("light").length){
      const all=n=>Object.fromEntries(this.ids("light").map(id=>[id,n]));
      html='<div class="cs-tabs">'+d.spec.moods.map(m=>this.btn(escapeHtml(m.name),()=>this.send(m.levels,again),"soft",!this.live)).join("")+this.btn("Max",()=>this.send(all(100),again),"soft",!this.live)+this.btn("All Off",()=>this.send(all(0),again),"soft",!this.live)+"</div>";
    }
    for(const a of d.areas){
      const ids=(kind?[kind]:["light","fan","switch"]).flatMap(k=>this.ids(k)).filter(id=>this.e[id]?.area===a);
      if(ids.length)html+=this.heading(this.s.areas[a]);
      for(const id of ids){
        const x=this.e[id],state=this.card.h.states[id],on=state?.state==="on";
        html+='<div class="cs-chosen"><b>'+escapeHtml(x.name)+"</b>"+this.btn(on?"On":"Off",()=>this.send({[id]:on?0:100},again),on?"chosen":"soft",!this.live||x.group)+"</div>";
        if(this.live && x.dim && !x.group)html+=this.range(id,on?Math.round((state.attributes.brightness||255)/2.55):0,()=>{},n=>this.send({[id]:n},again));
      }
    }
    this.mount(html,this.live?this.primary("Done",back):this.primary("Enable live controls",()=>this.enable(again)));
  }
  entertainment(){
    this.maps=new Map();
    this.av=structuredClone(this.d.av||{});
    this.apps=structuredClone(this.catalog);
    this.av.ports??={};this.av.inputs??={};this.av.googleApps??=[];
    this.avScreen();
  }
  avScreen(){
    const v=this.av,back=()=>this.editor(),refresh=()=>this.avScreen();
    const names=id=>this.e[id]?.name||id||"Choose";
    const players=this.candidates("media_player"),remotes=this.candidates("remote");
    const pick=(title,key,ids,icon)=>{
      const options=[{id:"",title:"None"},...ids.map(id=>({id,title:names(id),hint:this.s.areas[this.e[id].area],icon}))];
      return this.row(title,names(v[key]),()=>this.picker(title,options,v[key]||"",id=>{
        if(key==="tv"&&id!==v.tv){
          this.maps??=new Map();
          this.maps.set(v.tv,{ports:v.ports,inputs:v.inputs,channels:v.channels});
          Object.assign(v,this.maps.get(id)||{ports:{},inputs:{},channels:[]});
        }
        if(id)v[key]=id;else delete v[key];
        if(!id&&["apple","google"].includes(key)){
          delete v[key+"Remote"];delete v.ports[key];
          if(key==="google"){delete v.cast;v.googleApps=[]}
        }
      },refresh),icon);
    };
    const state=this.card.h.states[v.tv],ats=state?.attributes||{};
    const ports=Array.isArray(ats.source_list)?[...new Set(ats.source_list.filter(x=>typeof x==="string"&&x.trim()&&x.length<=160))]:[];
    const screens=players.filter(id=>this.e[id].kind==="tv" && !["apple_tv","cast","androidtv","roku"].includes(this.e[id].platform));
    this.page("Compose · Entertainment",v.tv?names(v.tv):"Choose a display","Select a display first. Assign only inputs you recognize. You can also use a player with a manual display.",back,"Scene");
    let html=this.heading("Display")+pick("TV or display","tv",[...new Set([...screens,...players])],"tv");
    if(v.tv){
      html+=this.heading("Inputs on "+names(v.tv));
      if(!ports.length)html+="<p>Your TV may be off. Turn it on and refresh to see available inputs, enter an input yourself, or finish this step later.</p>";
      html+=this.btn("Refresh inputs",refresh,"link");
      const source=(name)=>{
        const key=Object.keys(v.ports).find(k=>v.ports[k]===name);
        return this.row(name,key?(v.inputs[key]?.name||({apple:"Apple TV",google:"Google TV",live:"Live TV"})[key]||key):"Unassigned",()=>this.inputSource(name),"tv");
      };
      html+=[...new Set([...ports,...Object.values(v.ports)])].map(source).join("");
      html+=this.btn("+ Add an input",()=>this.inputSource(""),"link");
    }
    html+=this.heading("Players and remotes");
    for(const [k,label] of [["apple","Apple TV"],["google","Google TV"]]){
      html+=pick(label,k,players.filter(id=>id!==v.tv && !this.e[id].reason),"tv");
      if(v[k])html+=pick(label+" remote",k+"Remote",remotes,"remote");
    }
    if(v.google)html+=pick("Cast receiver","cast",players.filter(id=>id!==v.tv&&!this.e[id].reason),"tv");
    if(v.apple||v.google){
      html+=this.heading("Apps")+Object.entries(this.apps).map(([key,[name,,google]])=>{
        const on=v.googleApps.includes(key);
        return google && v.google ? this.btn(escapeHtml(name)+" · Google TV "+(on?"✓":"+"),()=>{
          v.googleApps=on?v.googleApps.filter(x=>x!==key):[...v.googleApps,key];refresh()
        },"soft"):"<p>"+escapeHtml(name)+"</p>";
      }).join("")+this.btn("+ Add an app",()=>this.addApp(),"link");
    }
    html+=this.heading("Audio and volume")+this.row("Audio output",v.soundbar?.remote?"Existing IR remote":v.soundbar?.player?names(v.soundbar.player):"Display or player",()=>{
      this.picker("Audio output",[{id:"",title:"Display or player"},...players.filter(id=>id!==v.tv&&!this.e[id].reason).map(id=>({id,title:names(id),hint:this.s.areas[this.e[id].area]}))],v.soundbar?.player||"",id=>{if(id)v.soundbar={player:id};else delete v.soundbar},refresh);
    },"activity");
    this.mount(html,this.btn("Remove",()=>{this.d.av=null;back()},"soft")+this.primary("Done",()=>{
      const active=["apple","google"].filter(k=>v[k]);
      for(const id of active)if(!v[id+"Remote"])throw Error("Pair each player with its remote.");
      const auto=Object.keys(v.ports).length>0;
      if(!auto&&!active.length)throw Error("Assign a TV input or a supported player. To skip entertainment, go back to Scene.");
      if(auto&&(!v.tv||["apple","google"].some(k=>!!v.ports[k]!==!!v[k])))throw Error("Assign one matching input to each selected player or leave every input unassigned for manual switching.");
      v.adapter=auto?"lg":"player";
      v.preferred=[...new Set([...(v.preferred||[]).filter(k=>active.includes(k)),...active])];
      this.d.av=structuredClone(v);this.catalog=this.apps;back();
    }));
  }
  inputSource(name){
    const v=this.av,back=()=>this.avScreen();
    const key=Object.keys(v.ports).find(k=>v.ports[k]===name);
    let port=name,custom=v.inputs[key]?.name||"";
    this.page("Entertainment",name||"Add an input","Assign this input on "+this.e[v.tv].name+".",back);
    const assign=k=>{
      if(!port.trim())throw Error("Enter the exact input name from your display.");
      if(k && v.ports[k] && k!==key)throw Error("Unassign the previous input for this device first.");
      if(k==="custom"&&!custom.trim())throw Error("Name the connected device.");
      if(key){delete v.ports[key];delete v.inputs[key];if(key==="live"&&k!=="live")v.channels=[]}
      if(k==="custom"){k="input_"+Date.now();v.inputs[k]={name:custom.trim(),icon:"tv",protect:true}}
      if(k)v.ports[k]=port.trim();back();
    };
    const items=[["apple","Apple TV"],["google","Google TV"],["live","Live TV"],["","Unassigned"]];
    this.mount((name?"":this.input("Input name",port,t=>port=t,160))+items.map(([k,label])=>this.row(label,"",()=>assign(k),"tv","",key===k)).join("")+
      this.input("Other connected device",custom,t=>custom=t)+this.btn("Assign device",()=>assign("custom"),"soft"));
  }
  addApp(){
    let title="",apple="",google="";
    this.page("Entertainment","Add an app","Use the source name or package supplied by your player. New apps join the shared catalog.",()=>this.avScreen());
    this.mount(this.input("App name","",t=>title=t)+(this.av.apple?this.input("Apple TV source","",t=>apple=t,160):"")+(this.av.google?this.input("Google TV package","",t=>google=t,160):""),
      this.primary("Add app",()=>{
        if(!title.trim()||(!apple.trim()&&!google.trim()))throw Error("Enter the app name and at least one source.");
        const key="app_"+Date.now();
        this.apps[key]=[title.trim(),apple.trim(),google.trim()];
        if(google.trim())this.av.googleApps.push(key);
        this.avScreen();
      }));
  }

  buildScene(){
    const d=this.d,scene=structuredClone(d.base);
    if(!d.title.trim())throw Error("Name your scene.");
    if(this.s.order.some(id=>id!==this.key&&this.s.scenes[id].title.trim().toLowerCase()===d.title.trim().toLowerCase()))throw Error("Choose a different scene title.");
    Object.assign(scene,{title:d.title.trim(),areas:[...d.areas],background:d.background,icon:d.icon,sensors:d.sensors,composition:d.spec});
    delete scene.fan;delete scene.controls;delete scene.lights;delete scene.zones;
    if(d.av)scene.av=d.av;else delete scene.av;
    const ids=this.ids("light");
    const zoned=ids.some(id=>d.lights[id].zone);
    for(const id of ids){
      const {zone,calm,movie,focus,...row}=d.lights[id];
      if(zoned)((scene.zones??=Object.create(null))[zone||"Lighting"]??=[]).push(row);
      else (scene.lights??=[]).push(row);
    }
    return scene;
  }
  async review(opening="",only=false){
    const s=this.s,scenes=structuredClone(s.scenes),order=[...s.order];
    let title,body="",home=opening||s.home,pictures={};
    if(!only){
      const scene=this.buildScene();
      const key=this.key||"scene_"+crypto.getRandomValues(new Uint32Array(2)).join("_");
      scenes[key]=scene;
      if(!order.includes(key))order.push(key);
      if(order.length===1)home=key;
      title=scene.title;
      if(s.pictures[scene.background])pictures[scene.background]=s.pictures[scene.background];
      body=this.heading(scene.areas.map(a=>s.areas[a]).join(" · "));
      for(const [k,label] of [["light","Lights"],["fan","Fans"],["switch","Switches"]]){
        const all=this.ids(k),main=scene.composition[this.mainKey(k)];
        if(all.length)body+="<p><b>"+label+"</b> · "+all.length+" in scene · "+main.length+" on button</p>";
      }
      if(this.ids("light").length)body+="<p>Moods · "+escapeHtml([...scene.composition.moods.map(m=>m.name),"Max"].join(" · "))+"</p>";
      if(scene.av)body+="<p>Entertainment · "+escapeHtml(this.e[scene.av.tv]?.name||"Player")+"</p>";
    }else title=scenes[home].title;
    const payload=structuredClone({digest:s.digest,revision:s.revision,scenes,order,home,pictures,catalog:only?s.catalog:this.catalog,resume:s.resume});
    const review=await this.card.studioRequest("-review",payload);
    if(!this.current())return;
    if(!review.token)throw Error("Review expired. Please try again.");
    const back=only?()=>this.library():()=>this.editor();
    this.resume=back;
    this.page("Home Studio · Review",title,only?"Make this the first scene when you open Ensemble.":"Saving updates the installed dashboard and creates a private backup.",back,only?"Your Scenes":"Scene");
    if(!s.order.length)body+="<p>First setup enables the dashboard and room directory for household users, subject to their Home Assistant permissions.</p>";
    body+="<p>Opening scene · "+escapeHtml(scenes[home]?.title)+"</p>"+
      '<details><summary>Profile changes</summary>'+Object.entries(review.files||{}).map(([verb,files])=>files.length?"<p>"+escapeHtml(verb+" · "+files.join(", "))+"</p>":"").join("")+"</details>";
    this.mount(body,this.btn("Back",back,"soft")+this.primary(only?"Set opening scene":"Save Scene",()=>this.apply(payload,review.token)));
  }
  async apply(payload,token){
    if(!this.current()||this.applying || this.card.d.revision!==payload.revision)return;
    this.applying=true;
    this.el.querySelector("footer").innerHTML="<p>Saving your dashboard…</p>";
    try{
      await this.card.studioRequest("-apply",payload,token);
      if(!this.current())return;
      const c=this.card;
      c.hide();c.studio=null;c.composeDraft=null;this.d=null;
      this.entry="saved";
      await c.sync();
      if(!this.current())return;
      await this.load();
      if(this.current())this.library();
    }catch(err){
      if(this.current()){
        this.page("Compose","Check your dashboard","Reopen Scene Management to verify the saved version before retrying.",()=>this.close());
        this.mount("");
        throw err;
      }
    }finally{this.applying=false}
  }
}
