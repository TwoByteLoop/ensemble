// Shared layout and one-tap control assignments. Opening any editor
// remains read-only until the administrator chooses to save.
const composeEditor = (() => {
  const categories = [
    ['light','Lights','bulb'], ['fan','Fans','fan'],
    ['switch','Switches & Outlets','plug'], ['entertainment','Entertainment','tv']
  ];
  const fields=['temperature','humidity'];
  const plural = (n, noun, suffix='s') => n+' '+noun+(n===1?'':suffix);
  const hasAV = c => !!sceneEntertainmentSummary(c);
  const avSummary = c => sceneEntertainmentSummary(c);
  function readButton(c){
    const btn=c.el.querySelector('.read-edit'), labels=[];
    const readings=fields.map(metric=>{
      const id=c.sensor(metric);
      if(!id)return '';
      const value=c.reading(id).replace(/°[FC]$/i,'°');
      labels.push((metric==='temperature'?'Temperature ':'Humidity ')+value);
      return '<span>'+renderIcon(metric==='temperature'?'temp':'drop',20)+esc(value)+'</span>';
    }).join('');
    btn.innerHTML=readings ? readings+renderIcon('edit',18) :
      renderIcon('temp',20)+'Add Temperature &amp; Humidity'+renderIcon('plus',18);
    btn.setAttribute('aria-label', readings ? 'Edit Temperature & Humidity · '+labels.join(' · ') : 'Add Temperature & Humidity');
  }
  const hasControls=c=>hasAV(c)||categories.slice(0,3).some(([key])=>c.ids(key).length);
  function setGuide(c){
    const p=c.el.querySelector('.edit-guide');
    if(!p)return;
    p.textContent=!c.d.title.trim() ? 'Give your scene a name, then bring your favorite controls together.' :
      hasControls(c) ? 'Preview your scene to see how everything comes together.' :
      'Add the controls you’d like at your fingertips.';
  }
  function setTitle(c){
    const button=c.el.querySelector('.cs-title'), title=c.d.title || 'Name Your Scene';
    const split=title.lastIndexOf(' ')+1;
    button.innerHTML=esc(title.slice(0,split))+'<span class="edit-last">'+esc(title.slice(split))+renderIcon('edit',24)+'</span>';
    button.setAttribute('aria-label',c.d.title ? 'Edit scene name · '+title : title);
    setGuide(c);
  }
  function quickAdd(c,k){
    const choices=[...new Set(c.candidates(k))].filter(id=>{
      const x=c.e[id];
      return eligible(id,x) && !x.reason && !x.hidden && !x.disabled;
    });
    const manual=()=>c.configure(k);
    if(!choices.length || k==='fan' && choices.length!==1)return manual();
    const selected=new Set(choices), covered=new Set();
    for(const id of choices){
      if(c.rRecovered?.has(id))return manual();
      if(!c.e[id].group)continue;
      // Studio omits every member of a validated light group and supplies
      // only the usable helper. If an inventory includes member links as
      // well, never count or issue a command to the same lamp twice.
      const members=c.e[id].members;
      if(!members){
        if(c.e[id].reason!=="" || !("bounds" in c.e[id]))return manual();
        continue;
      }
      if(!Array.isArray(members) || !members.length)return manual();
      for(const m of members){
        const record=c.e[m];
        if(!record || !c.d.areas.includes(record.area) || record.group || record.reason || covered.has(m))return manual();
        covered.add(m);
        selected.delete(m);
      }
    }
    const main=[...selected].filter(id=>k==='fan' || c.e[id].area===c.d.areas[0]);
    if(!main.length)return manual();
    const spec=c.d.spec;
    c.work={k,choices,all:selected,main:new Set(main),moods:structuredClone(spec.moods),
      controlNames:{...spec.controlNames},lightZones:structuredClone(spec.lightZones||[])};
    const top=c.el.querySelector('.cs-body').scrollTop, outer=c.el.scrollTop;
    c.done();
    c.el.querySelector('.cs-body').scrollTop=top;c.el.scrollTop=outer;
    c.el.querySelector('.tile.'+k)?.focus({preventScroll:true});
  }
  function renderControl(c,k,name,icon) {
    const entertainment=k==='entertainment';
    const selected=entertainment?[]:c.ids(k);
    const ready=entertainment?hasAV(c):!!selected.length;
    if(!ready && !entertainment && !c.candidates(k).length)return '';
    const desc=!ready ? 'Set up' : entertainment ? avSummary(c) :
      plural(selected.length,k,k==='switch'?'es':'s');
    const assigned=entertainment?[]:c.d.spec[c.mainKey(k)];
    const symbol=assigned?.length ? c.card.summaryIcon(assigned,k) : icon;
    const config=()=>entertainment ? c.entertainment() : c.configure(k);
    const bulk=!ready && k==='light';
    const add=()=>!ready && (bulk || k==='fan') ? quickAdd(c,k) : config();
    const label=ready?'Edit '+name:bulk?'Add All Lights':'Add '+name;
    return '<div class="cs-control edit-control'+(ready?'':' empty')+'">'+
      c.btn(renderIcon(symbol,25)+'<span><b>'+esc(name)+'</b><small>'+esc(desc)+'</small></span>',config,'tile '+k)+
      c.btn(renderIcon(ready?'edit':'plus',18)+(bulk?'Add All Lights':''),add,'cs-mini'+(bulk?' edit-all':''),false,label)+'</div>';
  }
  return { setGuide, setTitle, readButton, hasControls, tiles:c=>categories.map(row=>renderControl(c,...row)).join('') };
})();
/** Explicitly opened, admin-only editor. Only a reviewed proposal may be committed. */
function openComposer(card,entry) {
  if (!card.d?.admin || card.options?.preview || card.composer) return;
  const editor=card.composer=new SceneRoomEditor(card,entry);
  return editor.start();
}
class SceneComposer extends ComposeSession {
  constructor(card,entry){
    super();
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
    this.el.oncancel=e=>{e.preventDefault();if(this.cancelMove)this.cancelMove();else if(!this.busy&&this.back)this.run(this.back)};
    this.el.onclick=e=>{
      const btn=e.target.closest("[data-c]");
      if(!btn || btn.disabled || this.busy || !this.current())return;
      const cb=this.handlers[btn.dataset.c];
      if(cb)this.run(cb);
    };
    this.el.oninput=e=>{
      const cb=this.handlers[e.target.dataset.input];
      if(cb && !this.busy && this.current()){
        cb(e.target);
        if(this.task!=="av" && this.task!=="gallery")this.remember();
      }
    };
    this.el.onchange=e=>{
      const cb=this.handlers[e.target.dataset.change];
      if(cb && !this.busy && this.current())this.run(()=>cb(e.target));
    };
    this.book = new SceneDraftBook(this);
    this.el.addEventListener("scroll", event => {
      if (event.target !== this.el && !event.target.matches(".cs-body")) return;
      const id=this.draftId, draft=this.book.records.get(id);
      if (!this.entered || !draft || this.task!==draft.task || this.restoring || !this.current()) return;
      const top=this.el.querySelector(".cs-body")?.scrollTop || 0;
      if (draft.scroll===top && draft.outer===this.el.scrollTop) return;
      draft.scroll=top;
      draft.outer=this.el.scrollTop;
      clearTimeout(this.positionTimer);
      this.positionTimer=setTimeout(()=>{
        if (this.current() && draft===this.book.records.get(id)) this.book.put(id, draft);
      },180);
    }, true);
    this.el.showModal();
    this.manageHistory();
  }
  // One history marker for the whole editor. Dialogs take precedence so
  // a device Back gesture unwinds exactly the same task as the visible Back.
  manageHistory(){
    const token = crypto.getRandomValues(new Uint32Array(2)).join("-");
    const mark = () => {
      try { history.pushState({...history.state, ensembleCompose: token}, ""); } catch {}
    };
    const back = () => {
      if(!this.current() || this.endPreview || history.state?.ensembleCompose === token)return;
      mark();
      if(this.busy)return;
      const dialog=[...this.el.querySelectorAll("dialog[open]")].at(-1);
      if(dialog){
        if(dialog.oncancel)dialog.dispatchEvent(new Event("cancel",{cancelable:true}));
        else dialog.querySelector("button")?.focus();
        return;
      }
      if(this.cancelMove)this.cancelMove();
      else if(this.back)this.run(this.back);
    };
    mark();
    window.addEventListener("popstate", back);
    this.releaseHistory = () => {
      window.removeEventListener("popstate", back);
      if(history.state?.ensembleCompose===token)history.back();
    };
  }
  current(){
    return this.card.composer===this && this.epoch===this.card.epoch &&
      this.card.d?.admin && this.el.open && this.book?.user===this.card.h?.user?.id;
  }
  async close(force=false){
    // A close can trigger a pending dashboard reload. Keep failed edits
    // reachable until they commit, even if another key already succeeded.
    // A permission or account change always tears the editor down now.
    if(!force && this.current() && this.book.pending.size){
      const saved=await this.book.settled();
      if(!this.current())return false;
      if(!saved){
        const conflict=[...this.book.pending].some(key=>this.book.blocked.has(key));
        const explain=conflict
          ? "Another tab has a newer draft. Your changes in this tab are still in memory."
          : "Your latest changes are only in this tab. Keep Compose open or retry before leaving.";
        const choices=[["Keep Editing",()=>{}]];
        if(!conflict)choices.push(["Retry Draft Save",async()=>{
          await this.book.retry();
          if(this.current())return this.close();
        },"primary"]);
        choices.push(["Leave Without Saving",()=>this.prompt("Discard unsaved changes?",
          "<p>This will lose unsaved changes in this tab. Previously saved drafts will remain.</p>",
          [["Keep Editing",()=>{}],["Discard and Leave",()=>this.close(true),"soft cs-caution"]]),"link"]);
        this.prompt("Draft not saved","<p>"+explain+"</p>",choices);
        return false;
      }
    }
    this.discovery?.destroy();
    this.releaseHistory?.();
    this.endPreview?.();
    clearTimeout(this.positionTimer);
    // Wait for the last IndexedDB transaction before a pending upgrade.
    const tail = this.card.draftWrite = this.book.tail;
    tail.then(() => {
      if (this.card.draftWrite === tail) this.card.draftWrite = null;
      dashboardRefresh.check();
    });
    this.book.close();
    this.el.close();this.el.remove();this.handlers=[];
    clearTimeout(this.tapTimer);clearTimeout(this.undoTimer);this.cancelMove?.();
    if(this.card.composer===this)this.card.composer=null;
    if(this.origin?.isConnected)this.origin.focus({preventScroll:true});
    return true;
  }
  async run(cb){
    if(!this.current()||this.busy)return;
    this.busy=true;this.el.setAttribute("aria-busy","true");
    try {
      await cb();
      if(this.current() && !this.el.querySelector("dialog[open]") && this.task!=="av" && this.task!=="gallery")this.remember();
    }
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
      await Promise.all([this.load(),this.book.open()]);
      if(!this.current())return;
      if(this.entry==="audio")return this.audioHome();
      if(this.entry==="glass")return openSceneGlass(this);
      if(this.entry==="equipment")return openEquipmentLibrary(this);
      if(this.s.order.length||this.hasDrafts())this.library();else this.create();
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
    delete this.el.dataset.roomStart;
    if(this.el.querySelector(".cs-title"))this.editorPosition={outer:this.el.scrollTop,top:this.el.querySelector(".cs-body")?.scrollTop||0};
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
  openingTip(house,k) {
    const c=this;
    const text='Set as Opening Scene';
    house.setAttribute('aria-label',text+' · '+c.s.scenes[k].title);
    let timer,hideTimer,x,y,held=false,tip;
    const hide=()=>{clearTimeout(timer);clearTimeout(hideTimer);tip?.remove();tip=null};
    const show=()=>{
      if(!house.isConnected)return;
      hide();tip=document.createElement('span');
      tip.className='arr-tooltip';tip.setAttribute('role','tooltip');tip.textContent=text;
      c.el.append(tip);
      const b=house.getBoundingClientRect();
      tip.style.left=Math.max(10,Math.min(innerWidth-tip.offsetWidth-10,b.left+(b.width-tip.offsetWidth)/2))+'px';
      tip.style.top=(b.top<tip.offsetHeight+15?b.bottom+6:b.top-tip.offsetHeight-6)+'px';
      hideTimer=setTimeout(hide,2300);
    };
    house.onpointerenter=e=>{if(e.pointerType==='mouse')timer=setTimeout(show,350)};
    house.onpointerleave=house.onblur=house.onpointercancel=hide;
    house.onfocus=()=>{if(house.matches(':focus-visible'))show()};
    house.onpointerdown=e=>{
      hide();held=false;x=e.clientX;y=e.clientY;
      timer=setTimeout(()=>{held=true;show()},500)
    };
    house.onpointermove=e=>{if(e.buttons&&Math.hypot(x-e.clientX,y-e.clientY)>9)hide()};
    house.onpointerup=()=>clearTimeout(timer);
    house.oncontextmenu=e=>e.preventDefault();
    house.addEventListener('click',e=>{
      if(held&&e.detail){held=false;e.preventDefault();e.stopImmediatePropagation();return}
      hide();c.arrRestore={key:k,kind:'home',outer:c.el.scrollTop};
    },true);
    c.handlers[house.dataset.c]=()=>c.commitList(c.s.order,c.s.scenes,k);
  }
  library(){
    this.discovery?.destroy();
    this.entered=false;
    this.d=this.s.edit=this.draftId=this.initial=this.task=this.taskState=null;
    this.work=this.originalWork=this.readingStart=this.resume=this.editorPosition=null;
    this.pendingEquipment=this.conflict=false;
    this.live=false;
    const s=this.s;
    const back=async()=>{
      const card=this.card;
      if(!await this.close())return;
      if(this.entry==="manage" && card.d?.admin && card.stack.at(-1)?.[0]!=="setup")return card.open(["setup"]);
    };
    this.page("Home Studio",this.entry==="manage"?"Scene Management":"Your Scenes",
      "Arrange your scenes to reflect the rhythm of your home. Keep the spaces you move between most often just a swipe apart.",
      back,this.entry==="report"?"Rehearsal":this.entry==="saved"?"Dashboard":"Backstage");
    if(this.entry==="manage"){
      this.top=this.btn(I("back",17)+"Backstage",this.back,"soft")+"<small>ENSEMBLE</small>";
    }
    const html=this.draftRows()+(s.order.length?
      this.heading("Swipe Order")+(s.order.length>1?'<p class="arr-hint">Drag scenes to change the order they appear as you swipe through Ensemble.</p>':''):
      '<p>Choose a room to compose your first scene.</p>')+s.order.map((k,i)=>{
      const scene=s.scenes[k],name=scene.title;
      const {photo,background}=this.card.studioBackground(s,scene);
      let room=scene.areas.map(a=>s.areas[a]||a).join(" · ");
      const floor=scene.composition?.floor||this.meta[scene.areas[0]]?.floor||this.card.d.pages[k]?.floor;
      if(room===floor)room="";
      const button=(icon,label,fn,cls="",off=false)=>this.btn(renderIcon(icon,19),fn,"cs-mini "+cls,off,label+" "+name);
      return `<div class="cs-managed" data-index="${i}">
        ${this.btn('<span aria-hidden="true">⠿</span><span class="arr-position">'+(i+1)+'</span>',()=>this.moveMenu(i),'cs-mini grip',s.order.length===1,'Move '+name+', position '+(i+1)+' of '+s.order.length)}
        ${this.btn(`<span class="thumb"${background}>${photo}</span><span><b>${escapeHtml(name)}</b>${s.home===k?'<small class="arr-label">Opening Scene</small>':""}<small>${escapeHtml([floor,room].filter(Boolean).join(" · "))}</small></span>`,async()=>{if(!await this.close())return;this.card.hide();this.card.go(k)},"view",false,"Open "+name+(s.home===k?", Opening Scene":""))}
        <div>${button("house",s.home===k?"Opening Scene ·":"Set as Opening Scene ·",()=>this.commitList(s.order,s.scenes,k),s.home===k?"chosen":"muted",s.home===k)}
        ${button("edit","Edit",()=>this.create(k))}${button("mdi:trash-can-outline","Delete",()=>this.deleteScene(k),"delete")}</div></div>`;
    }).join("");
    this.mount(html,this.btn("+ Add Scene",()=>this.create(),"soft")+(s.order.length?this.primary("Open Ensemble",async()=>{
      const card=this.card;if(!await this.close())return;card.hide();
      if(card.d.pages[s.home])card.go(s.home);
    }):""));
    this.offerUndo();
    this.el.querySelector(".cs-panel").classList.add("arrange");
    if(this.entry==="manage")this.el.querySelector("header").classList.add("arr-header");
    const body=this.el.querySelector(".cs-body");
    const rows=[...body.querySelectorAll(".cs-managed:not(.arr-draft)")];
    rows.forEach((row,i)=>{
      const handle=row.querySelector(".grip"), house=row.querySelector(".muted");
      row.dataset.scene=s.order[i];
      if(house)this.openingTip(house,s.order[i]);
      handle.title="Drag to reorder or choose Move up or Move down";
      this.drag(handle,i);
    });
    this.arrShowOrder=keys=>rows.forEach((r,i)=>r.querySelector(".arr-position").textContent=keys.indexOf(s.order[i])+1);
    body.scrollTop=this.managementScroll||0;
    body.onscroll=()=>{this.managementScroll=body.scrollTop};
    if(this.arrRestore){
      const {key,kind,outer}=this.arrRestore;
      this.arrRestore=null;
      const row=rows[s.order.indexOf(key)];
      const target=row?.querySelector(kind==="grip"?".grip":".view");
      this.el.scrollTop=outer;
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:"nearest"});
    }
  }
  moveMenu(i){
    const s=this.s,k=s.order[i],back=()=>this.library();
    this.arrRestore={key:k,kind:"grip",outer:this.el.scrollTop};
    this.page("Swipe Order","Move "+s.scenes[k].title,"Choose a new position.",back);
    this.mount(this.btn("↑ Move up",()=>this.move(i,i-1),"soft",!i)+this.btn("↓ Move down",()=>this.move(i,i+1),"soft",i===s.order.length-1),this.btn("Cancel",back,"soft"));
  }
  move(i,j) {
    const keys = [...this.s.order], k = keys[i];
    if (!k || i===j || !keys[j]) return;
    keys.splice(j,0,...keys.splice(i,1));
    this.arrRestore={key:k,kind:"grip",outer:this.arrRestore?.outer ?? this.el.scrollTop};
    return this.commitList(keys,this.s.scenes,this.s.home);
  }
  drag(handle,i) {
    const body = handle.closest(".cs-body"), row = handle.parentElement;
    handle.onkeydown = e => {
      if (!["ArrowUp","ArrowDown"].includes(e.key) || this.cancelMove) return;
      e.preventDefault();
      this.run(()=>this.move(i,i+(e.key==="ArrowUp"?-1:1)));
    }
    handle.onpointerdown = e => {
      if (this.busy || this.cancelMove || !e.isPrimary || e.button!==0) return;
      const rows = [...body.querySelectorAll(".cs-managed:not(.arr-draft)")], keys = [...this.s.order];
      const top = body.scrollTop, outer = this.el.scrollTop, start = e.clientY, height = row.offsetHeight;
      const mids = rows.map(r=>r.getBoundingClientRect().top+r.offsetHeight/2);
      const scroller = getComputedStyle(body).overflowY==="visible" ? this.el : body;
      let y=start,dest=i,frame,moving=false;
      handle.setPointerCapture(e.pointerId);
      const place = () => {
        const shift = body.scrollTop-top+this.el.scrollTop-outer;
        row.style.transform="translateY("+(y-start+shift)+"px)";
        const next = mids.reduce((n,mid,j)=>n+Number(j!==i && y+shift>mid),0);
        if (next===dest) return;
        dest=next;
        rows.forEach((r,j)=>{
          if (j!==i) r.style.transform="translateY("+(j>i&&j<=dest?-height:j<i&&j>=dest?height:0)+"px)";
        });
        const ordered=[...keys];
        ordered.splice(dest,0,...ordered.splice(i,1));
        this.arrShowOrder?.(ordered);
      }
      const tick = () => {
        const box=scroller.getBoundingClientRect();
        if(y>Math.min(innerHeight,box.bottom)-35) scroller.scrollTop+=7;
        if(y<Math.max(0,box.top)+35) scroller.scrollTop-=7;
        place(); frame=requestAnimationFrame(tick);
      }
      handle.onpointermove = ev => {
        y=ev.clientY;
        if(!moving && Math.abs(y-start)>5){moving=true;row.classList.add("lift");tick()}
      }
      const stop = commit => {
        cancelAnimationFrame(frame);
        handle.onpointerup=handle.onpointercancel=handle.onpointermove=handle.onlostpointercapture=null;
        this.cancelMove=null;
        row.classList.remove("lift");
        rows.forEach(r=>r.style.transform="");
        if(!moving)return;
        const block=ev=>{ev.stopPropagation();ev.preventDefault()};
        handle.addEventListener("click",block,{once:true,capture:true});
        setTimeout(()=>handle.removeEventListener("click",block,true),360);
        if(commit && i!==dest) {
          this.managementScroll=body.scrollTop;
          this.run(()=>this.move(i,dest));
        } else {
          this.arrShowOrder?.(keys);
          if(!commit){body.scrollTop=top;this.el.scrollTop=outer}
        }
      }
      handle.onpointerup = ev => {if(moving){y=ev.clientY;place()}stop(true)};
      this.cancelMove=handle.onlostpointercapture=handle.onpointercancel=()=>stop(false);
    }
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
    await this.apply(payload,review.token,true,remove?{...old,message,until:Date.now()+12000}:null);
  }
  offerUndo(){
    const saved=this.undo;
    if(!saved||Date.now()>=saved.until)return;
    const el=document.createElement("div");
    el.className="cs-undo";el.setAttribute("role","status");el.innerHTML=escapeHtml(saved.message)+this.btn("Undo",()=>this.commitList(saved.order,saved.scenes,saved.home),"link");
    this.el.querySelector(".cs-panel").prepend(el);
    clearTimeout(this.undoTimer);
    this.undoTimer=setTimeout(()=>{el.remove();this.undo=null},saved.until-Date.now());
  }

  create(key=""){
    const s=this.s;
    this.entered=this.conflict=this.pendingEquipment=false;
    this.taskState=this.work=this.originalWork=this.readingStart=this.editorPosition=null;
    this.task="editor";
    this.draftId=key?"scene:"+key:"scene:new:"+crypto.getRandomValues(new Uint32Array(3)).join("-");
    if(key&&this.book.records.has(this.draftId))return this.resumeDraft(this.draftId);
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
    if(e.base.entertainment!==undefined)e.entertainment=structuredClone(e.base.entertainment);
    this.initial=structuredClone(e);
    if(key){this.entered=true;this.editor()}
    else this.rooms();
  }
  ids(k){return k==="light"?Object.keys(this.d.lights):this.d.spec[k==="fan"?"fans":"switches"]}
  mainKey(k){return k==="light"?"lights":k+"_button"}
  candidates(kind,areas=this.d.areas){
    return areas.flatMap(area=>this.options
      .filter(id=>id.startsWith(kind+".") && this.e[id].area===area)
      .sort((a,b)=>sceneLights.cmp(this.e[a].name,this.e[b].name)));
  }
  acceptRooms(){
    this.roomChanges.apply(this.pending);
    if(!this.entered){
      this.entered=true;
      this.d.background=suggestedScenePhoto(this)||this.d.background;
      for(const metric of ["temperature","humidity"]){
        const id=this.sensor(metric);
        if(id)this.d.sensors[metric]=id;
      }
    }
    this.editor();
  }
  floor(){
    const a=this.d.areas,floors=new Set(a.map(id=>this.meta[id]?.floor).filter(Boolean));
    return this.d.spec.floor||this.meta[a[0]]?.floor||(floors.size===1?[...floors][0]:"");
  }
  sensor(metric){
    const d=this.d;
    if(d.spec.hide.includes(metric))return "";
    const room=d.areas[0];
    const list=this.sensorIds(metric).filter(id=>{
      const item=this.e[id], value=this.card.h.states[id];
      return eligible(id,item)&&item.area===room&&!item.reason&&!item.hidden&&!item.disabled&&
        value?.state!=null&&String(value.state).trim()!==""&&!offline(value.state)&&
        !value.attributes?.restored&&Number.isFinite(Number(value.state));
    });
    return d.sensors[metric]||(list.length===1?list[0]:"");
  }
  sensorIds(metric){return this.options.filter(id=>id.startsWith("sensor.")&&this.e[id].kind===metric)}
  reading(id){
    const state=this.card.h.states[id];
    if(!state||offline(state.state))return "—";
    return state.state+(state.attributes.unit_of_measurement||"");
  }
  readings(tab="temperature"){
    const d=this.d,selected=this.sensor(tab),list=this.sensorIds(tab);
    this.task="readings";this.readingTab=tab;
    const values=()=>({sensors:{...d.sensors},hide:[...d.spec.hide]});
    this.readingStart??=values();
    const leave=()=>{this.readingStart=null;this.editor();this.el.querySelector(".read-edit")?.focus()};
    const discard=()=>{d.sensors=this.readingStart.sensors;d.spec.hide=this.readingStart.hide;leave()};
    const back=()=>this.guardTask("room readings",!sameSceneChoice(this.readingStart,values()),"Apply Readings",discard);
    this.page("Compose","Room Readings","Choose a source for each reading. Only the values appear on your scene.",back);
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
    html+=this.row("Automatic","Use the primary room’s only suitable sensor",()=>choose(null),"house",selected&&!d.sensors[tab]?this.reading(selected):"",!d.spec.hide.includes(tab)&&!d.sensors[tab]);
    const current=d.areas.flatMap(k=>list.filter(id=>area(id)===k)),other=list.filter(id=>!d.areas.includes(area(id)));
    if(current.length)html+=entries(current,"In this scene");
    if(other.length)html+='<details data-section '+(other.includes(selected)?"open":"")+'><summary>Other rooms</summary>'+entries(other,"")+"</details>";
    html+=this.row("Don’t show","",()=>choose(""),"close","",d.spec.hide.includes(tab));
    this.mount(html,this.primary("Apply Readings",leave));
    this.el.querySelector(".cs-row.chosen")?.scrollIntoView({block:"nearest"});
  }
  editor(){
    this.discovery?.destroy();
    const d=this.d,back=()=>this.editor();
    this.task="editor";
    this.taskState=this.originalWork=null;
    this.live=false;
    this.resume=back;
    const destination=this.s.order.length||this.hasDrafts()&&this.key ? 'Your Scenes' :
      this.entry==='report'?'Rehearsal':this.entry==='manage'?'Backstage':'Welcome';
    this.page("Compose",d.title||"Name Your Scene","",()=>this.exit(),destination);
    this.top=this.btn(I('back',17)+'<span>'+esc(destination)+'</span>',this.back,'soft edit-return',false,destination)+
      '<small>ENSEMBLE</small><div class="edit-actions">'+this.btn(I('close',18)+'<span>Close</span>',()=>this.exit(),'soft edit-close',false,'Close')+'</div>';
    this.intro=this.btn(escapeHtml(this.floor()||"Select Floor")+renderIcon("edit",16),()=>this.picker("Scene Floor",
      [{id:"",title:"Automatic"},...(this.s.floors||[]).map(id=>({id,title:id}))],d.spec.floor||"",id=>{if(id)d.spec.floor=id;else delete d.spec.floor},back),"cs-tag")+
      '<h1 tabindex="-1">'+this.btn(escapeHtml(d.title||"Name Your Scene")+renderIcon("edit",24),()=>this.rename(),"cs-title")+"</h1><p>"+
      this.btn(escapeHtml(d.areas.map(id=>this.s.areas[id]).join(" · "))+renderIcon("edit",18),()=>this.rooms(true),"cs-rooms",false,"Edit Rooms")+"</p>";
    this.intro+=this.btn("",()=>this.readings(),"read-edit")+this.btn("Select Background",()=>this.backgrounds(),"soft");
    const intro=this.key?"":'<p class="edit-guide" aria-live="polite"></p>';
    const notices=this.roomChanges.messages.map(x=>"<p>"+esc(x)+"</p>").join("");
    const content=this.heading("Compose Your Scene")+intro+notices+composeEditor.tiles(this);
    const footer=this.btn("Discard Scene Draft",()=>this.discardDraft(),"soft cs-caution")+
      this.primary("Save Scene",()=>d.title.trim()?this.review():this.rename(),!composeEditor.hasControls(this));
    this.mount(content,footer);
    composeEditor.setTitle(this);
    composeEditor.readButton(this);
    if(this.d.nameInput!=null)this.rename();
  }
  rename(){
    const button=this.el.querySelector('.cs-title');
    if(!button || button.hidden)return;
    const input=document.createElement('input'), heading=button.closest('h1');
    const previous=this.d.title;
    input.type='text';input.className='edit-name';input.maxLength=48;
    input.value=this.d.nameInput??previous;input.placeholder='Name Your Scene';
    input.setAttribute('aria-label','Scene name');input.setAttribute('enterkeyhint','done');
    heading.style.minHeight=heading.offsetHeight+'px';
    button.hidden=true;heading.append(input);
    const info=this.el.querySelector('[role=alert]');
    info.textContent='';
    const leave=(cancel,refocus)=>{
      if(!input.isConnected)return;
      const value=input.value.trim().replace(/\s+/g,' ');
      let error='';
      if(!cancel){
        if(!value || /^name your scene$/i.test(value))error='Enter a name for your scene.';
        else if(this.s.order.some(k=>k!==this.key && this.s.scenes[k].title.trim().toLowerCase()===value.toLowerCase()))
          error='That name is already in use. Choose a different scene name.';
      }
      info.textContent=error;
      if(error && refocus){input.select();return}
      input.onblur=null;
      delete this.d.nameInput;
      this.d.title=cancel||error ? previous : value;
      input.remove();button.hidden=false;heading.style.minHeight='';
      composeEditor.setTitle(this);
      if(refocus)button.focus({preventScroll:true});
      this.remember('editor');
    };
    input.dataset.input=String(this.on(()=>{
      if(input.value===previous)delete this.d.nameInput;
      else this.d.nameInput=input.value;
      info.textContent='';
    }));
    input.onkeydown=ev=>{
      if(ev.isComposing || !['Enter','Escape'].includes(ev.key))return;
      ev.preventDefault();ev.stopPropagation();leave(ev.key==='Escape',true);
    };
    input.onblur=()=>leave(false,false);
    input.focus();
    if(this.d.nameInput)input.setSelectionRange(input.value.length,input.value.length);
    else input.select();
  };
  backgrounds(){
    this.task="gallery";
    this.taskState=null;
    return openSceneGallery(this);
  }
  trimMoods(moods,ids){
    for(const m of moods)for(const id of Object.keys(m.levels))if(!ids.includes(id))delete m.levels[id];
    for(let i=moods.length-1;i>=0;i--)if(!Object.keys(moods[i].levels).length)moods.splice(i,1);
  }
  configure(k){
    this.task="controls";
    const d=this.d,ids=this.ids(k);
    const choices=[...new Set([...this.candidates(k),...ids])];
    const all=d.ready.has(k)?ids:choices.filter(id=>k!=="switch" && !this.e[id]?.group);
    const main=d.ready.has(k)?d.spec[this.mainKey(k)]:all.filter(id=>this.e[id]?.area===d.areas[0]);
    this.work={
      k, choices, all:new Set(all), main:new Set(main), moods:structuredClone(d.spec.moods),
      controlNames:{...d.spec.controlNames},lightZones:structuredClone(d.spec.lightZones||[])
    };
    this.matrix();
    this.originalWork=structuredClone(this.work);
  }
  matrix(keep=false){
    this.task="controls";
    this.work.choices=sceneLights.order(this,this.work.choices,this.work);
    const {k,choices,all,main,controlNames,lightZones}=this.work;
    const display=id=>sceneLights.label(this,id,controlNames);
    const name=k==="light"?"Lights":k==="fan"?"Fans":"Switches";
    const noun=k==="switch"?"switches and outlets":name.toLowerCase();
    this.page("Compose · "+name,k==="light"?"Light the Stage":k==="fan"?"Set Up Fans":"Switches & Outlets",
      "Include the "+noun+" you want to see when you swipe up. Choose which ones switch together when you tap "+name+".",()=>this.guardTask(noun,this.workChanged(),"Apply Changes",()=>this.editor()),"Scene",keep);
    const bulk=(which,on)=>{
      if(which===all){all.clear();if(on)choices.forEach(id=>all.add(id));else main.clear()}
      else {main.clear();if(on)all.forEach(id=>main.add(id))}
      this.matrix(true)
    };
    const col=(title,set)=>'<div><b>'+title+"</b><em>"+set.size+" selected</em><div>"+this.btn("All",()=>bulk(set,true),"cs-mini",false,title+" · All")+this.btn("Clear",()=>bulk(set,false),"cs-mini",false,title+" · Clear")+"</div></div>";
    let html='<div class="cs-grid labels"><b>'+name+'</b>'+col("In Scene",all)+col(name+" Button",main)+'</div>';
    const check=(id,set,disabled=false)=>`<label><input type="checkbox" aria-label="${escapeHtml(display(id))} · ${set===all?"Include in scene":"Control with "+name+" button"}" ${disabled?"disabled":""} ${set.has(id)?"checked":""} data-change="${this.on(t=>{
      if(t.checked)set.add(id);else {set.delete(id);if(set===all)main.delete(id)}
      this.matrix(true)
    })}"></label>`;
    let group,previous;
    for(const id of choices){
      const item=this.e[id]||{},room=item.area||"missing";
      if(room!==group){group=room;html+=sceneLights.roomTitle(this,room,true)}
      const zone=lightZones.find(z=>z.ids.includes(id));
      if(zone&&zone!==previous)html+=sceneLights.groupTitle(zone);
      previous=zone;
      const details=item.reason||(item.group?"Light group":item.dim?"Dimmable":"On and off");
      html+='<div class="cs-grid" data-id="'+escapeHtml(id)+'"'+sceneLights.member(zone)+'><span>'+
        escapeHtml(display(id))+'<small>'+escapeHtml(details)+'</small></span>'+
        check(id,all)+check(id,main,!all.has(id))+"</div>";
    }
    this.mount((k==="light"?this.lightTabs(false):"")+html,this.primary("Done",()=>this.done()));
    sceneLights.sticky(this.el.querySelector(".cs-body"));
  }
  lightTabs(mood){
    return '<div class="cs-tabs">'+this.btn("Lighting Controls",()=>this.matrix(),mood?"":"chosen")+
      this.btn("Mood Lighting",()=>this.moods(),mood?"chosen":"",!this.work.all.size)+"</div>";
  }
  done(){
    const w=this.work,d=this.d,ids=w.choices.filter(id=>w.all.has(id));
    sceneLights.commit(this,w);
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
    this.task="moods";
    const w=this.work;
    this.trimMoods(w.moods,[...w.all]);
    this.page("Compose · Lighting","Set the Mood","Choose a suggestion or create a mood. Set up to five, plus Max.",()=>this.matrix(),"Lights");
    let html=this.lightTabs(true)+this.heading("Scene moods · "+w.moods.length+" of 5 custom");
    w.moods.forEach((m,i)=>{
      const levels=Object.values(m.levels);
      const shift=n=>{w.moods.splice(i+n,0,...w.moods.splice(i,1));this.moods()};
      html+='<div class="cs-chosen">'+this.btn(renderIcon(sceneLights.glyph(m),20)+escapeHtml(m.name)+renderIcon("edit",16),()=>this.tune(i),"link")+
        this.btn("↑",()=>shift(-1),"cs-mini",!i,"Earlier")+this.btn("↓",()=>shift(1),"cs-mini",i===w.moods.length-1,"Later")+
        this.btn("×",()=>{w.moods.splice(i,1);this.moods()},"cs-mini",false,"Remove "+m.name)+"</div><small>"+
        levels.filter(v=>v>0).length+" on · "+levels.filter(v=>v===0).length+" off · "+(w.all.size-levels.length)+" unchanged</small>";
    });
    html+='<p><b>'+renderIcon('sun',19)+' Max</b> · Every light in this scene at its highest allowed brightness.</p>';
    if(w.moods.length<5){
      html+=this.heading("Suggestions");
      for(const [name,desc] of [["Calm","Soft light for unwinding"],["Movie","Low light for watching a movie"],["Focus","Bright in your primary room, soft in the background"]]){
        if(!w.moods.some(m=>m.name===name))html+=this.row(name,desc,()=>this.tune(-1,name),sceneLights.glyph({name}));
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
    this.originalMood=structuredClone(this.mood);
    this.tuning(index);
  }
  tuning(i,preserve=false){
    this.task="tuning";this.moodIndex=i;
    const w=this.work,m=this.mood,levels=m.levels,again=()=>this.tuning(i,true),preview=this.preview;
    const cancel=()=>this.guardTask("this mood", !sameSceneChoice(m,this.originalMood), "Set Mood", async()=>{await preview.end();this.moods()});
    this.page("Compose · Mood Lighting","Tune the Lights","Set the tone for the moments that matter.",cancel,"Moods",preserve);
    let html=sceneLights.moodTitle(this)+
      this.btn('<span>Live Preview<small>See your lighting change as you compose.</small></span><i></i>',async()=>{
        if(preview.enabled)await preview.end();else preview.enabled=true;
        again();
      },"cs-row cs-preview"+(preview.enabled?" chosen":""));
    let area,previous;
    for(const id of w.choices){
      if(!w.all.has(id))continue;
      const x=this.e[id]||{},v=levels[id];
      const set=(n,update=true)=>{
        if(n==null)delete levels[id];else levels[id]=n;
        preview.adjust(id,n);
        if(update)again();
      };
      if(area!==x.area){area=x.area;html+=sceneLights.roomTitle(this,area)}
      const zone=w.lightZones.find(z=>z.ids.includes(id));
      if(zone&&zone!==previous)html+=sceneLights.groupTitle(zone);
      previous=zone;
      const name=sceneLights.label(this,id,w.controlNames);
      html+='<div class="cs-lamp"'+sceneLights.member(zone)+'><div class="cs-tools">'+
        this.btn(renderIcon("bulb",20)+escapeHtml(name),()=>set(v>0?0:100),v>0?"link":"")+
        "<small>"+(v==null?"Unchanged":v===0?"Off":"On")+"</small>"+
        this.btn("↺",()=>set(null),"cs-mini",v==null,"Leave "+name+" unchanged")+"</div>"+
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
    sceneLights.sticky(this.el.querySelector(".cs-body"));
    const button=this.el.querySelector(".cs-preview");
    button.setAttribute("role","switch");button.setAttribute("aria-checked",String(preview.enabled));
  }
  range(id,v,input,change){
    const [lo,hi]=this.e[id].bounds||[0,100];
    return `<label class="cs-range"><input type="range" min="${Math.max(1,lo)}" max="${hi}" value="${v}" aria-label="${escapeHtml(this.e[id].name)} brightness" data-input="${this.on(t=>{t.nextElementSibling.textContent=t.value+"%";input(+t.value)})}" data-change="${this.on(t=>change?.(+t.value))}"><output>${Math.max(lo,Math.min(v,hi))}%</output></label>`;
  }
  entertainment(state){
    this.task="av";
    this.taskState=state;
    return openSceneEntertainment(this,state);
  }
  legacyEntertainment(){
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
    Object.assign(scene,{title:d.title.trim(),areas:[...d.areas],background:d.background,icon:d.icon,sensors:d.sensors,composition:{...d.spec,moods:d.spec.moods.map(({name,levels,icon})=>icon?{name,levels,icon}:{name,levels})}});
    sceneLights.serialize(this,scene.composition);
    delete scene.fan;delete scene.controls;delete scene.lights;delete scene.zones;
    if(d.entertainment!==undefined){
      delete scene.av;
      if(d.entertainment?.systems?.length)scene.entertainment=structuredClone(d.entertainment);
      else delete scene.entertainment;
    }else if(d.av)scene.av=d.av;else delete scene.av;
    if(equipmentPending(this))equipmentReady(this,scene);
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
    const pending=!only&&equipmentPending(this);
    if (pending && typeof equipmentNeedsReview==="function" && equipmentNeedsReview(this)) {
      if (!this.readyOnly) {
        return this.prompt("Review Equipment",
          "<p>Some shortcuts depend on unsaved equipment. Save those connections separately or leave them under Needs Setup.</p>", [
          ["Keep Editing",()=>{}],
          ["Save Ready Changes",async()=>{this.readyOnly=true;try{await this.review()}finally{this.readyOnly=false}}],
          ["Review Equipment",()=>equipmentReview(this),"primary"],
        ]);
      }
    }
    if (this.key && !this.s.scenes[this.key]) throw Error("This scene was deleted. Restore the scene before saving.");
    const payload=structuredClone({digest:s.digest,revision:s.revision,scenes,order,home,pictures,catalog:only?s.catalog:this.catalog,resume:s.resume});
    let review;
    try{
      review=await this.card.studioRequest("-review",payload);
    }catch(error){
      if(!this.current())return;
      this.remember();
      this.prompt("Couldn’t review this scene",
        "<p>"+esc(error.message||"Check your connection.")+"</p><p>Your draft has been kept.</p>",[
        ["Keep Editing",()=>{}],
        ["Retry",()=>this.review(opening,only),"primary"],
      ]);
      return;
    }
    if(!this.current())return;
    if(!review.token)throw Error("Review expired. Please try again.");
    if(!only && s.order.length && !pending && !this.conflict && !review.warnings?.length)
      return this.apply(payload,review.token);
    if(this.conflict)body="<p>The saved scene changed since this draft began. Saving replaces that version with your reviewed choices.</p>"+body;
    if(pending){
      const scene=scenes[this.key||order.at(-1)];
      if(scene.entertainment?.systems?.length)body+="<p>Entertainment · "+scene.entertainment.systems.length+" ready</p>";
      body=this.heading("Ready to Save")+body+this.heading("Needs Setup")+
        "<p>Incomplete entertainment changes will stay in your draft. Existing working connections will be kept.</p>";
    }
    const back=only?()=>this.library():()=>this.editor();
    this.resume=back;
    this.page("Home Studio · Review",title,only?"Make this the first scene when you open Ensemble.":"Saving updates the installed dashboard and creates a private backup.",back,only?"Your Scenes":"Scene");
    if(!s.order.length)body+="<p>First setup enables the dashboard and room directory for household users, subject to their Home Assistant permissions.</p>";
    body+="<p>Opening scene · "+escapeHtml(scenes[home]?.title)+"</p>"+
      '<details><summary>Profile changes</summary>'+Object.entries(review.files||{}).map(([verb,files])=>files.length?"<p>"+escapeHtml(verb+" · "+files.join(", "))+"</p>":"").join("")+"</details>";
    this.mount(body,this.btn("Back",back,"soft")+this.primary(only?"Set opening scene":pending?"Save Ready Changes":"Save Scene",()=>this.apply(payload,review.token)));
  }
  async apply(payload,token,management=false,undo=null){
    if(!this.current()||this.applying)return;
    if(this.card.d.revision!==payload.revision)throw Error("This profile changed. Reopen Compose to review the latest version.");
    if(!management)await this.book.tail;
    if(!this.current())return;
    if(!management&&this.book.blocked.has(this.draftId))throw Error("This draft changed in another tab. Reopen Compose before saving.");
    this.applying=true;
    const partial=!management&&equipmentPending(this);
    const key=this.key||Object.keys(payload.scenes).find(k=>!this.s.scenes[k]);
    const oldId=this.draftId;
    let committed=false;
    try{
      await this.card.studioRequest("-apply",payload,token);
      committed=true;
      if(!this.current())return;
      const c=this.card;
      if(!management){
        if(partial){
          // Only unresolved tasks follow the newly committed scene. Keep
          // previous working routes in service until equipment is saved.
          this.draftId="scene:"+key;
          this.key=this.d.key=key;
          this.d.base=structuredClone(payload.scenes[key]);
          this.initial=structuredClone(this.d);
          this.initial.entertainment=structuredClone(this.d.base.entertainment);
          this.pendingEquipment=true;
          this.remember("editor");
        }
        const scan = this.book.records.get("scan:" + oldId);
        if(scan && oldId!==this.draftId && partial) await this.book.put("scan:" + this.draftId, scan);
        if(!partial||oldId!==this.draftId){
          if(scan)await this.book.drop("scan:" + oldId);
          await this.book.drop(oldId);
        }
        if(!this.current())return;
      }
      this.undo=undo;
      this.entered=false;
      c.hide();c.studio=null;c.composeDraft=null;this.d=null;
      if(this.entry!=="manage")this.entry="saved";
      await c.sync();
      if(!this.current())return;
      await this.load();
      if(this.current())this.library();
    }catch(err){
      if(!this.current())return;
      if(committed){
        this.page("Compose","Check your dashboard","Your changes were saved. Reopen Scene Management to refresh.",()=>this.close());
        this.mount("",this.btn("Close",()=>this.close(),"soft"));
      }else{
        this.remember();
        this.prompt("Couldn’t save this change","<p>"+esc(err.message||"Check your connection.")+"</p>"+
          (management?"":"<p>Your draft has been kept.</p>"),[
          ["Keep Editing",()=>management?this.library():this.editor()],
          ["Retry",()=>management?this.commitList(payload.order,payload.scenes,payload.home,undo?.message,payload.remove):this.review(),"primary"],
        ]);
      }
    }finally{this.applying=false}
  }
}
