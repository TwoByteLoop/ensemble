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
    this.el.oncancel=e=>{e.preventDefault();if(this.cancelMove)this.cancelMove();else if(!this.busy)this.back?.()};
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
    clearTimeout(this.tapTimer);clearTimeout(this.undoTimer);this.cancelMove?.();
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
    const origin=this.el.querySelector(":focus");
    const index=[...this.el.querySelectorAll("button")].indexOf(origin);
    const leave=()=>{
      back();
      const buttons=[...this.el.querySelectorAll("button")];
      const label=origin?.querySelector("b")?.textContent;
      if(this.el.querySelector(".cs-input")&&title==="Audio output")return this.el.querySelector("input")?.focus();
      const field=buttons.find(b=>label&&b.querySelector("b")?.textContent===label)||buttons[index];
      field?.focus();
    };
    this.page("Compose",title,"",leave);
    let html=options.length>5?this.search("Search options"):"";
    html+=options.map(o=>`<div data-find="${escapeHtml(o.title+" "+(o.hint||"")+" "+(o.id||""))}">${this.row(o.title,o.hint,()=>{done(o.id);leave()},o.icon||"layers",o.value,selected===o.id)}</div>`).join("");
    this.mount(html||"<p>No available choices.</p>",this.btn("Cancel",leave,"soft"));
    this.el.querySelector(".chosen")?.scrollIntoView({block:"nearest"});
  }
  exit(){
    if(!this.d)return this.close();
    if(this.confirming)return;
    this.confirming=true;
    const resume=()=>{this.confirming=false;this.resume?.()};
    this.page("Compose","Discard this draft?","Your saved scenes stay in place. Live device changes remain.",resume);
    this.top="<small>ENSEMBLE</small>";
    this.mount("",this.btn("Discard Draft",()=>{delete this.card.composeDraft;this.s.order.length?this.library():this.close()},"soft")+this.primary("Keep editing",resume));
  }

  library(){
    this.d=null;this.live=false;this.resume=null;
    const s=this.s;
    this.page("Home Studio",this.entry==="manage"?"Scene Management":"Your Scenes",
      "Arrange your scenes to reflect the rhythm of your home. Keep the spaces you move between most often just a swipe apart.",
      ()=>this.close(),this.entry==="report"?"Rehearsal":this.entry==="saved"?"Dashboard":"Backstage");
    const html=s.order.map((k,i)=>{
      const scene=s.scenes[k],name=scene.title;
      const {photo,background}=this.card.studioBackground(s,scene);
      const room=scene.areas.map(a=>s.areas[a]||a).join(" · ");
      const floor=scene.composition?.floor||this.meta[scene.areas[0]]?.floor||this.card.d.pages[k]?.floor;
      const button=(icon,label,fn,cls="",off=false)=>this.btn(renderIcon(icon,19),fn,"cs-mini "+cls,off,label+" "+name);
      return `<div class="cs-managed" data-index="${i}">
        ${this.btn("⠿",()=>this.moveMenu(i),"cs-mini grip",s.order.length===1,"Move "+name)}
        ${this.btn(`<span class="thumb"${background}>${photo}</span><span><b>${escapeHtml(name)}</b><small>${escapeHtml([floor,room].filter(Boolean).join(" · "))}</small></span>`,()=>{this.close();this.card.hide();this.card.go(k)},"view",false,"Open "+name)}
        <div>${button("house",s.home===k?"Opening scene":"Open first",()=>this.review(k,true),s.home===k?"chosen":"muted",s.home===k)}
        ${button("edit","Edit",()=>this.create(k))}${button("mdi:trash-can-outline","Delete",()=>this.deleteScene(k),"delete")}</div></div>`;
    }).join("");
    this.mount(html,this.btn("+ Add Scene",()=>this.create(),"soft")+this.primary("Finish",()=>{
      const card=this.card;this.close();card.hide();
      if(card.d.pages[s.home])card.go(s.home);
    }));
    this.offerUndo();
    this.el.querySelectorAll(".grip").forEach((handle,i)=>this.drag(handle,i));
    const body=this.el.querySelector(".cs-body");
    body.scrollTop=this.managementScroll||0;
    body.onscroll=()=>{this.managementScroll=body.scrollTop};
  }
  moveMenu(i){
    const s=this.s,k=s.order[i],back=()=>this.library();
    this.page("Scene Management","Move "+s.scenes[k].title,"Choose a new position.",back);
    this.mount(this.btn("↑ Move up",()=>this.move(i,i-1),"soft",!i)+this.btn("↓ Move down",()=>this.move(i,i+1),"soft",i===s.order.length-1),this.btn("Cancel",back,"soft"));
  }
  drag(handle,i){
    const body=handle.closest(".cs-body"),row=handle.parentElement;
    handle.onkeydown=e=>{
      if(!["ArrowUp","ArrowDown"].includes(e.key))return;
      e.preventDefault();this.run(()=>this.move(i,i+(e.key==="ArrowUp"?-1:1)));
    };
    handle.onpointerdown=e=>{
      if(this.busy||e.button!==0)return;
      const rows=[...body.querySelectorAll(".cs-managed")],start=e.clientY,top=body.scrollTop;
      let y=start,dest=i,frame,moving=false;
      handle.setPointerCapture(e.pointerId);
      const tick=()=>{
        const box=body.getBoundingClientRect();
        if(y>box.bottom-35)body.scrollTop+=7;
        if(y<box.top+35)body.scrollTop-=7;
        row.style.transform="translateY("+(y-start+body.scrollTop-top)+"px)";
        dest=rows.reduce((n,r,j)=>j===i?n:n+Number(y>box.top+r.offsetTop-body.scrollTop+r.offsetHeight/2),0);
        rows.forEach((r,j)=>{
          if(j!==i)r.style.transform="translateY("+(j>i&&j<=dest?-row.offsetHeight:j<i&&j>=dest?row.offsetHeight:0)+"px)";
        });
        frame=requestAnimationFrame(tick);
      };
      handle.onpointermove=ev=>{
        y=ev.clientY;
        if(!moving&&Math.abs(y-start)>5){moving=true;row.classList.add("lift");tick()}
      };
      const stop=commit=>{
        cancelAnimationFrame(frame);
        handle.onpointerup=handle.onpointercancel=handle.onpointermove=handle.onlostpointercapture=null;
        this.cancelMove=null;
        row.classList.remove("lift");rows.forEach(r=>r.style.transform="");
        if(moving){
          const suppress=ev=>{ev.stopPropagation();ev.preventDefault()};
          handle.addEventListener("click",suppress,{once:true});
          setTimeout(()=>handle.removeEventListener("click",suppress),400);
          if(commit&&i!==dest)this.run(()=>this.move(i,dest));
        }
      };
      handle.onpointerup=()=>stop(true);
      this.cancelMove=handle.onlostpointercapture=handle.onpointercancel=()=>stop(false);
    };
  }
  move(i,j){
    const order=[...this.s.order];
    if(i===j||!order[j])return;
    order.splice(j,0,...order.splice(i,1));
    return this.commitList(order,this.s.scenes,this.s.home,"Order saved");
  }
  deleteScene(k,replacement=""){
    const s=this.s,order=s.order.filter(id=>id!==k),back=()=>this.library(),other=k===s.home&&order.length;
    this.page("Scene Management","Delete "+s.scenes[k].title+"?","This scene and its settings will be removed from Ensemble. Your devices and Home Assistant configuration will remain unchanged.",back);
    this.top="<small>ENSEMBLE</small>";
    let html="";
    if(other)html=this.row("Opening scene",s.scenes[replacement]?.title||"Choose a replacement",()=>{
      this.picker("Choose the opening scene",order.map(id=>({id,title:s.scenes[id].title})),replacement,id=>replacement=id,()=>this.deleteScene(k,replacement));
    },"house");
    this.mount(html,this.btn("Cancel",back,"soft")+this.btn("Delete Scene",()=>{
      const scenes={...s.scenes};delete scenes[k];
      return this.commitList(order,scenes,other?replacement:order.length?s.home:"apps","Scene deleted",k);
    },"primary",!!other&&!replacement));
  }
  async commitList(order,scenes,home,message,remove){
    const {revision,digest,resume}=this.s;
    const old=structuredClone({order:this.s.order,scenes:this.s.scenes,home:this.s.home});
    const payload=structuredClone({revision,digest,resume,order,scenes,home,remove});
    const review=await this.card.studioRequest("-review",payload);
    if(!this.current()||!review.token)throw Error("Reopen Scene Management to refresh your scenes.");
    this.undo=message?{...old,message,until:Date.now()+12000}:null;
    await this.apply(payload,review.token,true);
  }
  offerUndo(){
    const saved=this.undo;
    if(!saved||Date.now()>=saved.until)return;
    const el=document.createElement("div");
    el.className="cs-undo";el.innerHTML=escapeHtml(saved.message)+this.btn("Undo",()=>this.commitList(saved.order,saved.scenes,saved.home),"link");
    this.el.querySelector(".cs-panel").prepend(el);
    clearTimeout(this.undoTimer);
    this.undoTimer=setTimeout(()=>{el.remove();this.undo=null},saved.until-Date.now());
  }

  create(key=""){
    const s=this.s;
    this.card.studioEdit(s,key);
    const e=this.d=s.edit;
    this.roomChanges=new RoomChanges(this);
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
    const label=returning?"Cancel":s.order.length?"Your Scenes":this.entry==="report"?"Rehearsal":this.entry==="manage"?"Backstage":"Welcome";
    this.page("Compose",returning?"Edit Rooms":"Create a Scene","You’re the composer. Bring the controls for one or more rooms together on a single dashboard page.",back,label,keep);
    const names=s.areas;
    const remove=id=>{
      const apply=()=>{a.splice(a.indexOf(id),1);redraw()};
      const effect=this.roomChanges.impact(id,a.find(x=>x!==id));
      if(!effect)return apply();
      this.page("Edit Rooms","Remove "+names[id]+"?",effect,redraw,"Keep room");
      this.top="<small>ENSEMBLE</small>";
      this.mount("",this.btn("Keep room",redraw,"soft")+this.primary("Remove room",apply));
    };
    const selections=a.map((id,i)=>'<div class="cs-chosen"><b>'+ (i+1)+" · "+escapeHtml(names[id]||id)+'</b>'+(i===0?"<em>Primary</em>":"")+
      (a.length>1?[-1,1].map(delta=>this.btn(delta<0?"↑":"↓",()=>{a.splice(i+delta,0,...a.splice(i,1));redraw()},"cs-mini",!a[i+delta],delta<0?"Move earlier":"Move later")).join(""):"")+
      this.btn("×",()=>remove(id),"cs-mini",false,"Remove "+names[id])+"</div>").join("");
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
        if(a.includes(area))return remove(area);a.push(area);
        redraw()
      },isNativeIcon(icon)?icon:"house","",a.includes(area))+"</div>");
    }
    const hint=!a.length?"Choose your primary room first.":a.length===1?"Add rooms to complement "+names[a[0]]+", or continue with just this room.":"Use the arrows to set room order. The first room sets the suggested controls.";
    const list=[...floors].map(([f,rows])=>rows.length?'<div data-section>'+this.heading(f)+rows.join("")+'</div>':"").join("");
    const info="<p>For switches and outlets, add the "+escapeHtml(s.common.label)+" label to each eligible entity in Home Assistant, then reopen Compose.</p>";
    this.mount(this.heading("Choose rooms · "+total)+selections+"<p>"+escapeHtml(hint)+"</p>"+(total?this.search("Find a room or control")+list:"<p>Assign a light, fan or supported player to a room in Home Assistant to get started.</p>")+info,
      this.primary(returning?"Apply Rooms":"Compose Your Scene",()=>this.acceptRooms(),!a.length));
    if(!returning&&!s.order.length)this.offerUndo();
  }
  acceptRooms(){
    this.roomChanges.apply(this.pending);
    delete this.card.composeDraft;
    this.editor();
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
    const leave=()=>{this.editor();this.el.querySelector(".read-edit")?.focus()};
    this.page("Compose","Room Readings","Choose a source for each reading. Only the values appear on your scene.",leave);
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

      const title=this.e[id].name;
      return '<div data-find="'+escapeHtml(name+" "+title+" "+id)+'">'+this.row(name,title,()=>choose(id),tab==="temperature"?"temp":"drop",this.reading(id),id===d.sensors[tab])+'</div>';
    }).join("")+"</div>";
    html+=this.row("Automatic","Use the primary room’s preferred or only sensor",()=>choose(null),"house",selected&&!d.sensors[tab]?this.reading(selected):"",!d.spec.hide.includes(tab)&&!d.sensors[tab]);
    const current=d.areas.flatMap(k=>list.filter(id=>area(id)===k)),other=list.filter(id=>!d.areas.includes(area(id)));
    if(current.length)html+=entries(current,"In this scene");
    if(other.length)html+='<details data-section '+(other.includes(selected)?"open":"")+'><summary>Other rooms</summary>'+entries(other,"")+"</details>";
    html+=this.row("Don’t show","",()=>choose(""),"close","",d.spec.hide.includes(tab));
    this.mount(html,this.primary("Done",leave));
    this.el.querySelector(".cs-row.chosen")?.scrollIntoView({block:"nearest"});
  }
  editor(){
    const d=this.d,back=()=>this.editor();
    this.resume=back;
    this.page("Home Studio",d.title||"Name Your Scene","",()=>this.exit());
    this.top="<small>"+renderIcon("mark",22)+" ENSEMBLE</small><small>Home Studio</small>";
    this.intro=this.btn(escapeHtml(this.floor()||"Select Floor")+renderIcon("edit",16),()=>this.picker("Scene Floor",
      [{id:"",title:"Automatic"},...(this.s.floors||[]).map(id=>({id,title:id}))],d.spec.floor||"",id=>{if(id)d.spec.floor=id;else delete d.spec.floor},back),"cs-tag")+
      '<h1 tabindex="-1">'+this.btn(escapeHtml(d.title||"Name Your Scene")+renderIcon("edit",24),()=>this.rename(),"cs-title")+"</h1><p>"+
      this.btn(escapeHtml(d.areas.map(id=>this.s.areas[id]).join(" · "))+renderIcon("edit",18),()=>this.rooms(true),"cs-rooms",false,"Edit Rooms")+"</p>";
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
    const footer=this.btn("× Discard Draft",()=>this.exit(),"soft")+this.primary("Save Scene",()=>d.title.trim()?this.review():this.rename(),!count&&!d.av);
    this.mount(this.heading("Scene controls")+this.roomChanges.messages.map(x=>"<p>"+escapeHtml(x)+"</p>").join("")+(content||"<p>Choose rooms with available equipment.</p>")+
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
    this.mount((k==="light"?this.lightTabs(false):"")+html,this.primary("Done",()=>this.done()));
  }
  lightTabs(mood){
    return '<div class="cs-tabs">'+this.btn("Lighting Controls",()=>this.matrix(),mood?"":"chosen")+
      this.btn("Mood Lighting",()=>this.moods(),mood?"chosen":"",!this.work.all.size)+"</div>";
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
    let html=this.lightTabs(true)+this.heading("Scene moods · "+w.moods.length+" of 5 custom");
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
      for(const [name,desc] of [["Calm","Soft light for unwinding"],["Movie","Low light for watching a movie"],["Focus","Bright in your primary room, soft in the background"]]){
        if(!w.moods.some(m=>m.name===name))html+=this.row(name,desc,()=>this.tune(-1,name),name==="Calm"?"moon":name==="Focus"?"bulb":"clapper");
      }
      html+=this.btn("+ Add a mood",()=>this.tune(-1),"soft");
    }
    this.mount(html,this.primary("Done",()=>this.done()));
  }
  tune(index,suggestion=""){
    const w=this.work;
    this.mood=structuredClone(w.moods[index]||{name:suggestion,levels:{}});
    this.preview=new MoodPreview(this);
    if(suggestion)for(const id of w.all){
      const x=this.e[id],primary=x?.area===this.d.areas[0];
      if(!x)continue;
      if(suggestion==="Focus")this.mood.levels[id]=x.dim?(primary?90:30):(primary?100:0);
      else if(primary)this.mood.levels[id]=x.dim?(suggestion==="Calm"?35:12):0;
    }
    this.tuning(index);
  }
  tuning(i,preserve=false){
    const w=this.work,m=this.mood,levels=m.levels,again=()=>this.tuning(i,true),preview=this.preview;
    const cancel=async()=>{await preview.end();this.moods()};
    this.page("Compose · Mood Lighting","Tune the Lights","Every light plays a part. Adjust the brightness, soften the background, and bring the right elements forward. When everything feels in harmony, set the mood.",cancel,"Moods",preserve);
    this.top=this.btn("‹ Moods",cancel,"soft")+"<small>ENSEMBLE</small>";
    let html=this.input("Mood name",m.name,t=>m.name=t,32)+
      this.btn('<span>Live Preview<small>See your lighting change as you compose.</small></span><i></i>',async()=>{
        if(preview.enabled)await preview.end();else preview.enabled=true;
        again();
      },"cs-row cs-preview"+(preview.enabled?" chosen":""));
    let area;
    for(const id of w.choices){
      if(!w.all.has(id))continue;
      const x=this.e[id]||{},v=levels[id];
      const set=(n,update=true)=>{
        if(n==null)delete levels[id];else levels[id]=n;
        preview.adjust(id,n);
        if(update)again();
      };
      if(area!==x.area){area=x.area;html+=this.heading(this.s.areas[area]||"Other lights")}
      html+='<div class="cs-lamp"><div class="cs-tools">'+
        this.btn(renderIcon("bulb",20)+escapeHtml(x.name||id),()=>set(v>0?0:100),v>0?"link":"")+
        "<small>"+(v==null?"Unchanged":v===0?"Off":"On")+"</small>"+
        this.btn("↺",()=>set(null),"cs-mini",v==null,"Leave "+(x.name||id)+" unchanged")+"</div>"+
        (x.dim?this.range(id,v||0,n=>set(n,false),n=>set(n)):"")+"</div>";
    }
    this.mount(html,this.btn("Cancel",cancel,"soft")+this.primary("Set Mood",async()=>{
      m.name=m.name.trim();
      if(!m.name || m.name.toLowerCase()==="max"||w.moods.some((v,j)=>i!==j&&v.name.toLowerCase()===m.name.toLowerCase()))throw Error("Give this mood a unique name. Max is reserved.");
      if(!Object.keys(levels).length)throw Error("Choose a setting for at least one light.");
      await preview.end(true);
      if(i>=0)w.moods[i]=m;else w.moods.push(m);
      this.moods();
    }));
    const button=this.el.querySelector(".cs-preview");
    button.setAttribute("role","switch");button.setAttribute("aria-checked",String(preview.enabled));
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
    const a=this.av;
    a.ports??={};a.inputs??={};a.googleApps??=[];a.hidden??=[];a.labels??={};
    a.preferred??=["apple","google"].filter(k=>a[k]);
    if(!this.d.av)a.sceneApps=[];
    this.avScreen();
  }
  /** Use the physical relationship reported by HA. A name match alone
   * must never pair a remote or suppress an HDMI Chromecast. */
  linked(id,kind,platform){
    const x=this.e[id];
    if(!x?.equipment)return "";
    const options=this.options.filter(k=>k.startsWith(kind+".")&&this.e[k].equipment===x.equipment&&
      (!platform||this.e[k].platform===platform)&&!this.e[k].reason);
    return options.length===1?options[0]:"";
  }
  avName(id){return this.e[id]?.name||id||"Choose"}
  sources(){
    const attrs=this.card.h.states[this.av.tv]?.attributes,raw=attrs?.source_list;
    return Array.isArray(raw)?[...new Set(raw.filter(x=>typeof x==="string"&&x.trim()&&x.length<=160))]:[];
  }
  // Remember the listening setup independently of the one endpoint
  // that receives volume commands. A named, external output has no service.
  audioSettings(options,back){
    const v=this.av,other=v.audioOutput?.name;
    const output=other?"other":v.audioOutput==="none"?"":v.audioOutput?.player||v.soundbar?.player||v.tv||"";
    const volume=v.volumeVia==="none"?"":v.soundbar?.remote?"ir":v.soundbar?.player||v[v.volumeVia||"tv"]||"";
    const external=()=>{
      let label=other||"";
      this.page("Compose · Entertainment","Other audio output","Name the sound system connected to your display.",back);
      this.mount(this.input("Output name",label,x=>label=x,64),this.btn("Cancel",back,"soft")+this.primary("Done",()=>{
        if(!label.trim())throw Error("Enter a name for this output.");
        v.audioOutput={name:label.trim()};back();
      }));
    };
    const outputChoices=[{id:"",title:"None"},...options,{id:"other",title:"Other audio output",hint:other}];
    const volumeChoices=[{id:"",title:"No volume control"},...options];
    if(v.soundbar?.remote)volumeChoices.push({id:"ir",title:"Existing IR remote"});
    return this.heading("Audio & Volume")+"<p>Where should the sound come from? Record your setup here. Select the physical output on your TV or receiver.</p>"+
      this.row("Audio output",other||(output?this.avName(output):"None"),()=>{
        let openName=false;
        this.picker("Audio output",outputChoices,output,id=>{
          if(id==="other")openName=true;
          else v.audioOutput=id?{player:id}:"none";
        },()=>openName?external():back());
      },"activity")+
      this.row("Volume controls",volume==="ir"?"Existing IR remote":volume?this.avName(volume):"No volume control",()=>{
        this.picker("Volume controls",volumeChoices,volume,id=>{
          if(id==="ir"||id===volume)return;
          if(!v.audioOutput&&output)v.audioOutput={player:output};
          delete v.soundbar;delete v.volumeVia;
          if(!id)v.volumeVia="none";
          else if(id===v.apple||id===v.google)v.volumeVia=id===v.apple?"apple":"google";
          else if(id!==v.tv)v.soundbar={player:id};
        },back);
      },"activity");
  }
  avScreen(){
    const v=this.av,back=()=>this.editor(),refresh=()=>this.avScreen();
    const players=this.candidates("media_player"),screens=players.filter(id=>this.e[id].kind==="tv" && !["apple_tv","cast","androidtv","androidtv_remote","roku"].includes(this.e[id].platform));
    const display=this.avName(v.tv),ports=this.sources();
    const options=ids=>ids.map(id=>({id,title:this.avName(id),hint:this.s.areas[this.e[id]?.area],icon:"tv"}));
    this.page("Compose · Entertainment","Set Up Entertainment","Choose your screen, then bring your favorite devices and apps together.",back,"Scene");
    let html=this.heading("Display")+this.row("TV or display",v.tv?display:"Which screen are you using?",()=>{
      this.picker("Choose a display",options([...new Set([...screens,...players.filter(id=>!["cast","apple_tv","androidtv_remote"].includes(this.e[id].platform))])]),v.tv,id=>{
        if(id===v.tv)return;
        this.maps.set(v.tv,structuredClone(v));
        this.av=this.maps.get(id)||{tv:id,inputs:{},ports:{},labels:{},hidden:[],preferred:[],googleApps:[],sceneApps:[]};
      },refresh);
    },"tv",v.tv?"Change":"Select");
    if(v.tv){
      html+=this.heading("Connected Devices")+'<b>What’s connected to your TV?</b><p>Choose the devices you enjoy using with '+escapeHtml(display)+". Ensemble will help you connect each one to the right input.</p>";
      if(!ports.length)html+="<p>Your TV may be off. Try again during use, enter an input label, or set up later.</p>"+this.btn("Refresh inputs",refresh,"link");
    }
    const paired=new Set();
    for(const id of players){
      if(this.e[id].platform!=="cast"){
        const other=this.linked(id,"media_player","cast");
        if(other)paired.add(other);
      }
    }
    const shown=new Set();
    const device=(k,name,id="",remote="")=>{
      if(shown.has(k))return "";
      shown.add(k);
      const label=v.labels[k]||v.inputs[k]?.name||name;
      const hint=k==="live"?"TV channels":remote?"Automatic remote":k==="apple"||k==="google"?"Streaming player":"Input only";
      return this.row(label,hint+(v.hidden.includes(k)?" · Shortcut hidden":""),()=>this.connect(k,name,id,remote),"tv",v.ports[k]||"Select input");
    };
    for(const k of ["apple","google"])if(v[k])html+=device(k,this.avName(v[k]),v[k],v[k+"Remote"]);
    for(const [k,x] of Object.entries(v.inputs))html+=device(k,x.name);
    if(v.tv)html+=device("live","Live TV");
    for(const id of players){
      const x=this.e[id];
      if(!x||x.reason||screens.includes(id)||id===v.tv||paired.has(id)||id===v.cast||[v.apple,v.google].includes(id)||x.kind==="speaker")continue;
      if(x.platform==="cast"&&v.tv&&x.area!==this.e[v.tv]?.area)continue;
      const family=x.platform==="apple_tv"?"apple":["androidtv_remote","androidtv"].includes(x.platform)?"google":"";
      const remote=family&&(this.linked(id,"remote",x.platform)||this.linked(id,"remote"));
      if(remote&&(!v[family]||v[family]===id))html+=device(family,x.name,id,remote);
      else if(v.tv&&!Object.values(v.inputs).some(y=>y.name===x.name))html+=device("new"+players.indexOf(id),x.name,id);
    }
    if(v.tv)html+=this.btn("+ Add another device",()=>this.connect("new","",""),"link");
    const audio=options(players.filter(id=>!paired.has(id)&&id!==v.cast&&(!this.e[id].reason||id===v.tv)));
    html+=this.audioSettings(audio,refresh);
    const active=v.preferred.filter(k=>v[k]);
    html+=this.heading("Streaming Apps");
    if(active.length){
      html+=this.row("Preferred Streaming Device",this.avName(v[active[0]]),()=>{
        this.picker("Preferred Streaming Device",active.map(id=>({id,title:this.avName(v[id]),hint:"Use for apps available on both players"})),active[0],id=>v.preferred=[id,...active.filter(k=>k!==id)],refresh);
      },"tv")+this.row("Choose Your Apps","Select and arrange shortcuts",()=>this.chooseApps(),"layers",String(v.sceneApps?.length??v.googleApps.length));
    }else html+="<p>Connect a streaming device with a paired remote to choose apps.</p>";
    this.mount(html,this.btn(this.d.av?"Remove":"Set up later",()=>{this.d.av=null;back()},"soft")+this.primary("Done",()=>{
      if(!Object.keys(v.ports).length&&!active.length){if(!this.d.av)return back();throw Error("Choose an input, or remove entertainment.")}
      v.adapter=Object.keys(v.ports).length?"lg":"player";
      if(v.adapter==="lg"&&active.some(k=>!v.ports[k]))throw Error("Choose an input for each streaming device.");
      this.d.av=structuredClone(v);this.catalog=this.apps;back();
    }));
  }
  connect(key,initial,id="",remote=""){
    const v=this.av,manual=key.startsWith("new"),k=manual?"input_"+Date.now():key;
    const back=()=>this.avScreen(),tv=this.avName(v.tv);
    let title=v.labels[k]||initial,port=v.ports[k]||"",show=!v.hidden.includes(k);
    const pick=()=>{
      const options=this.sources().map(id=>({id,title:id,hint:tv,icon:"tv"}));
      this.picker("Select input",options,port,id=>port=id,edit);
    };
    const identify=()=>{
      const state=this.card.h.states[v.tv],name=state?.attributes?.source;
      const ok=typeof name==="string"&&!!name.trim()&&!["off","unknown","unavailable"].includes(state?.state)&&!state.attributes.restored;
      this.page("Connected Devices","Help me identify the input","Switch to "+(title||"this device")+" with your existing remote, then check which input "+tv+" reports.",edit);
      this.mount("<p>"+(ok?[title||"Device",tv,name].map(escapeHtml).join(" · "):"The TV may be off or still switching. Try again during use.")+"</p>"+
        this.btn("Check again",identify,"link")+this.btn("Select input",pick,"link")+this.btn("Enter label manually",edit,"link"),
        this.btn("Set up later",back,"soft")+(ok?this.primary("Use this input",()=>{port=name;edit()}):""));
    };
    const edit=()=>{
      this.page("Connected Devices",initial||"Add another device",initial?"Choose the input for this device on "+tv+".":"Have a gaming console or another media device? Give it a name and select its TV input. Ensemble can switch to that input on supported TVs, even when direct device controls aren’t available.",back);
      let html=this.input("Device name",title,x=>title=x);
      if(v.tv)html+=this.row("Select input",tv,pick,"tv",port||"Choose")+
        this.btn("Help me identify the input",identify,"link")+this.input("Input label",port,x=>port=x,160);
      html+=this.btn("Show shortcut · "+(show?"On":"Off"),()=>{show=!show;edit()},"soft");
      if(v.ports[k]||v[k])html+=this.btn("Disconnect",()=>{
        delete v.ports[k];delete v.inputs[k];delete v.labels[k];delete v[k];delete v[k+"Remote"];
        if(k==="live")v.channels=[];
        if(k==="google"){v.googleApps=[];delete v.cast}
        if(v.wakeProxy===k)delete v.wakeProxy;
        cleanEquipment(v,this.apps);
        v.hidden=v.hidden.filter(x=>x!==k);v.preferred=v.preferred.filter(x=>x!==k);back();
      },"link");
      this.mount(html,this.btn("Set up later",back,"soft")+this.primary("Connect",()=>{
        title=title.trim();port=port.trim();
        if(!title||(!port&&(!remote||v.tv)))throw Error("Choose a name and an input or set up later.");
        if(port&&Object.entries(v.ports).some(([other,val])=>other!==k&&val.toLowerCase()===port.toLowerCase()))throw Error("This input is already assigned. Choose another or disconnect the previous device.");
        if(port)v.ports[k]=port;
        if(remote){
          v[k]=id;v[k+"Remote"]=remote;
          if(!v.preferred.includes(k))v.preferred.push(k);
          const cast=this.linked(id,"media_player","cast");
          if(k==="google"&&cast)v.cast=cast;
        }else if(k!=="live")v.inputs[k]={...v.inputs[k],name:title,icon:v.inputs[k]?.icon||"tv",protect:v.inputs[k]?.protect??true};
        v.labels[k]=title;v.hidden=v.hidden.filter(x=>x!==k);
        if(!show)v.hidden.push(k);
        back();
      }));
    };
    edit();
  }


  chooseApps(preserve=false,catalog=false){
    const v=this.av,back=()=>this.avScreen(),active=v.preferred[0],target=v[active];
    const info=streamingInventory(this),selected=v.sceneApps??=Object.keys(this.apps).filter(id=>v.googleApps.includes(id)||info.detected.apple?.has(id));
    const again=()=>this.chooseApps(true,catalog);
    const select=(id,on)=>{
      const data=info.choices.get(id);
      if(on){
        this.apps[id]=data;
        if(!selected.includes(id))selected.push(id);
        if(data[2]&&v.google&&!v.googleApps.includes(id))v.googleApps.push(id);
      }else{
        v.sceneApps=selected.filter(k=>k!==id);
        v.googleApps=v.googleApps.filter(k=>k!==id);
        if(v.appPlayer)delete v.appPlayer[id];
      }
      again();
    };
    this.page("Compose · Entertainment",catalog?"Choose from catalog":"Choose Your Apps","Bring your favorite entertainment together in one place. Select the apps you’d like at your fingertips in this scene.",back,"Devices",preserve);
    let html=this.heading("Preferred Streaming Device")+"<b>"+escapeHtml([this.avName(target),this.s.areas[this.e[target]?.area]].filter(Boolean).join(" · "))+"</b>"+
      "<p>For the best results, turn on your streaming device and ensure it’s connected to Home Assistant.</p>"+
      (v.google?"<p>Automatic app discovery may not be supported on Google TV. You can still choose from popular apps or add your own.</p>":"")+
      "<details><summary>Learn more</summary><p>Apple TV can share its app list when supported. Android TV Remote can report the current app and configured suggestions. Checking installed packages requires optional debugging, an authorized ADB connection and an integration that shares that list with Home Assistant.</p></details>"+
      this.btn("Refresh apps",again,"link")+this.btn("+ Add another app",()=>this.appMenu(),"link")+this.search("Search apps");
    const groups=[[],[],[],[]];
    for(const [id,[name,apple,google]] of info.choices){
      const position=selected.indexOf(id),on=position>=0;
      const available=v.preferred.filter(k=>info.detected[k].has(id));
      const prior=v.preferred.filter(k=>info.previous[k].has(id));
      if(!on&&!(v.apple&&apple||v.google&&google))continue;
      const label=available.length?"Detected":prior.length?"Previously used":"Unverified";
      const hint=[label,...(available.length?available:prior).map(k=>this.avName(v[k]))].join(" · ");
      const move=d=>{selected.splice(position+d,0,...selected.splice(position,1));again()};
      const row=`<div class="cs-tools" data-find="${escapeHtml(name)}"><label><input type="checkbox" aria-label="Include ${escapeHtml(name)} in Scene" ${on?"checked":""} data-change="${this.on(t=>select(id,t.checked))}">${renderIcon("clapper",17)}<span>${escapeHtml(name)}<small>${escapeHtml(hint)}</small></span></label>${on?this.btn("↑",()=>move(-1),"cs-mini",!position,"Move "+name+" up")+this.btn("↓",()=>move(1),"cs-mini",position===selected.length-1,"Move "+name+" down"):""}</div>`;
      if(on)groups[0][position]=row;
      else groups[available.includes(active)?1:available.length?2:3].push(row);
    }
    groups.forEach((items,i)=>{if(items.length)html+='<div data-section>'+this.heading(["In this scene","Detected","Other connected devices","Popular apps & suggestions"][i])+items.join("")+"</div>"});
    this.mount(html,this.primary("Done",back));
    if(catalog&&!preserve)this.el.querySelector("input[type=search]")?.focus();
  }
  appMenu(){
    const v=this.av,back=()=>this.chooseApps();
    this.page("Streaming Apps","Add another app","Make sure the app is installed on your streaming device before adding it to your scene. Ensemble adds a shortcut and does not install the app.",back);
    this.mount(this.row("Choose from catalog","Browse popular apps",()=>this.chooseApps(false,true))+
      this.row("Add Your App","Identify an app on a connected player",()=>{
        const open=k=>this.identifyApp(k,{name:"",value:""});
        if(v.preferred.length===1)return open(v.preferred[0]);
        let selected;
        this.picker("Choose a device",v.preferred.map(id=>({id,title:this.avName(v[id])})),v.preferred[0],id=>selected=id,()=>selected?open(selected):this.appMenu());
      },"tv"));
  }
  identifyApp(k,draft){
    const v=this.av,player=v[k],apple=k==="apple",back=()=>this.appMenu();
    const again=()=>this.identifyApp(k,draft);
    const read=()=>{
      const state=this.card.h.states[player];
      if(!state||offline(state.state)||state.attributes?.restored)return {};
      return state.attributes||{};
    };
    const app=()=>read()[apple?"source":"app_id"];
    const validate=()=>{
      draft.value=draft.value.trim();
      if(!draft.value||!draft.name.trim()||(!apple&&!/^([a-zA-Z][\w]*(\.\w+)+|https:\/\/[^\s]+)$/.test(draft.value)))throw Error("Check the name and source, package ID or supported HTTPS link.");
    };
    this.page("Streaming Apps","Add Your App","Open the app on your streaming device, and Ensemble will try to recognize it.",back);
    const identify=()=>{
      const current=app();
      if(!current)throw Error("No app reported yet. Try again or use Advanced.");
      draft.value=String(current);draft.name=String(read().app_name||current);draft.result="Check the name and icon before adding.";again();
    };
    this.mount(this.heading(this.avName(player))+this.btn("Identify app",identify,"soft")+this.input("App name",draft.name,value=>{draft.name=value})+
      '<details '+(draft.value?"open":"")+'><summary>Advanced</summary>'+this.input(apple?"Apple TV source":"Application ID or HTTPS launch link",draft.value,value=>draft.value=value,160)+"</details>"+
      "<p>"+renderIcon("clapper",20)+" "+escapeHtml(draft.result||"Test Launch opens the app and may interrupt playback.")+"</p>"+
      this.btn("Test Launch",async()=>{
        validate();
        if(!this.current()||!this.e[player]||this.e[player].reason)throw Error("Check the player and retry.");
        if(apple)await this.card.h.callService("media_player","select_source",{entity_id:player,source:draft.value});
        else await this.card.h.callService("remote","turn_on",{entity_id:v.googleRemote,activity:draft.value});
        if(!this.current())return;
        draft.result=app()===draft.value?"Active app confirmed.":"Check the screen. Did the intended app open?";
        draft.sent=true;again();
      },"soft")+(draft.sent?this.btn("Yes, it opened",()=>{draft.result="Confirmed by you.";draft.sent=false;again()},"link"):"")+
      "<small>This opens the app on the selected player and may interrupt playback. Testing does not save or install the app.</small>",
      this.primary("Add to Scene",()=>{
        validate();
        const existing=Object.keys(this.apps).find(id=>this.apps[id][apple?1:2]===draft.value);
        const id=existing||"app_"+Date.now();
        if(!existing)this.apps[id]=[draft.name.trim(),apple?draft.value:"",apple?"":draft.value];
        if(!v.sceneApps.includes(id))v.sceneApps.push(id);
        if(!apple&&!v.googleApps.includes(id))v.googleApps.push(id);
        (v.appPlayer??={})[id]=k;
        this.chooseApps();
      }));
  }

  buildScene(){
    const d=this.d,scene=structuredClone(d.base);
    if(!d.title.trim())throw Error("Name your scene.");
    if(this.s.order.some(id=>id!==this.key&&this.s.scenes[id].title.trim().toLowerCase()===d.title.trim().toLowerCase()))throw Error("Choose a different scene title.");
    Object.assign(scene,{title:d.title.trim(),areas:[...d.areas],background:d.background,icon:d.icon,sensors:d.sensors,composition:{...d.spec,moods:d.spec.moods.map(({name,levels})=>({name,levels}))}});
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
  async apply(payload,token,management=false){
    if(!this.current()||this.applying || this.card.d.revision!==payload.revision)return;
    this.applying=true;
    this.el.querySelector("footer").innerHTML="<p>Saving your dashboard…</p>";
    try{
      await this.card.studioRequest("-apply",payload,token);
      if(!this.current())return;
      const c=this.card;
      c.hide();c.studio=null;c.composeDraft=null;this.d=null;
      if(!management){this.entry="saved";this.undo=null}
      await c.sync();
      if(!this.current())return;
      await this.load();
      if(this.current())this.s.order.length?this.library():this.create();
    }catch(err){
      if(this.current()){
        this.page("Compose","Check your dashboard","Reopen Scene Management to verify the saved version before retrying.",()=>this.close());
        this.mount("");
        throw err;
      }
    }finally{this.applying=false}
  }
}
