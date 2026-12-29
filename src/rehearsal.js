/** An administrator's read-only, in-memory home report. No profile or state mutations. */
class Rehearsal {
  rehearsalWelcome() {
    return '<div class="rh-welcome"><strong>The baton is yours.</strong>' +
      list(line("layers","Rehearsal","Discover recommendations for your home","rehearsal:fresh")+
        line("edit","Compose","Create your first scene","compose:start")+
        line("house","Encore","Import an existing Ensemble profile","profile:open")+
        line("backstage","Backstage","Diagnostics and settings","setup"))+"</div>";
  }

  rehearsalLink() {
    return this.options?.preview || !this.d.admin ? "" :
      line("layers","Rehearsal","Check Home Assistant and review recommendations","rehearsal:open");
  }

  rehearsalNotes(data) {
    const groups=[[],[],[]];
    const add=(type,name,room,body,topic="",refs=[])=>groups[type].push({name,room,body,topic,refs});
    for(const scene of data.saved) for(const issue of new Set(scene.issues))
      add(0,scene.name,"Saved scene",issue);
    for(const r of data.rooms) {
      for(const c of r.controls) {
        if(c.group) add(0,c.name,r.name,"Home Assistant shows one control for this group and hides some individual lights. If the intended lights work together, leave it as it is. Otherwise check group membership before changing visibility.","Light groups",c.refs);
        if(c.duplicate) add(2,c.name,r.name,"Several controls share this name. Give each a distinctive display name in Home Assistant.","Control names",c.refs);
      }
      if(r.controls.length && !r.floor && data.hasFloors) add(2,r.name,"Floor assignments","Choose a floor for this area in Home Assistant to group it with nearby rooms.","Floor assignments");
      for(const c of r.choices) {
        const topic=displayTitle(c.metric)+" sensors";
        add(2,r.name,topic,"Choose a preferred "+c.metric+" reading from the "+c.count+" available sensors. You can also select a reading when composing the scene.",topic,c.refs);
      }
    }
    data.unassigned.forEach((name,i)=>add(2,name,"Area assignments","Assign this device to the room it belongs to in Home Assistant so it can be included when you compose a scene.","Area assignments",data.unassignedRefs?.[i]));
    for(const c of data.offline) add(1,c.name,data.rooms.find(r=>r.area===c.area)?.name||"Home",c.kind==="tv"?"The TV may simply be off. Check during normal use. If it responds as expected, leave it as it is.":"Check during normal use. If the device responds, no adjustment is needed. Otherwise check its connection in Home Assistant.","Availability",c.refs);
    return groups;
  }

  bindNotes(p){
    const search=this.$(".rh-search"),list=this.$(".rh-list");
    if(!search)return;
    list.scrollTop=p.y||0;
    search.oninput=()=>{
      p.q=search.value;
      list.innerHTML=this.findings(p);
      p.y=list.scrollTop=0;
    };
    list.onscroll=()=>{p.y=list.scrollTop};
  }

  returnToNotes(p){
    if(!p.note)return;
    const n=p.note.index;
    this.noteCleanup?.();p.note=null;
    this.draw();
    this.$("#sheet .body").scrollTop=p.top;
    this.$(".rh-list").scrollTop=p.y;
    this.$('[data-a="rehearsal:note:'+n+'"]')?.focus({preventScroll:true});
  }

  async rehearsalAction(action,number) {
    if (this.options?.preview || !this.d?.admin || this.composer) return;
    let panel=this.stack.at(-1);
    if(panel?.[0]!=="rehearsal"){
      if(!["open","fresh"].includes(action))return;
      panel=["rehearsal"];
      panel.pilot={mode:action==="fresh"||this.d.starter?"fresh":"current",busy:false};
      await this.open(panel);
      if(this.stack.at(-1)!==panel||!this.d?.admin)return;
    }
    const p=panel.pilot;
    if(action==="exit")return this.act("back");
    if(p.busy)return;
    if(action==="list" && p.note){
      if(history.state?.ensembleNote===p.history)history.back();
      else this.returnToNotes(p);
      return;
    }
    if(action==="copy" && p.note?.refs[number]){
      try{await navigator.clipboard.writeText(p.note.refs[number]);this.say("Copied")}
      catch{this.say("Select the ID to copy it.")}
      return;
    }
    if(action==="note" && !p.note && p.notes?.[number]){
      p.top=this.$("#sheet .body").scrollTop;p.y=this.$(".rh-list").scrollTop;
      p.note=p.notes[number];p.seen.add(p.note.index);
      p.history=Date.now();
      const restore=()=>{if(this.stack.at(-1)===panel)this.returnToNotes(p)};
      try{
        history.pushState({...history.state,ensembleNote:p.history},"");
        window.addEventListener("popstate",restore,{once:true});
        this.noteCleanup=()=>{window.removeEventListener("popstate",restore);this.noteCleanup=null};
      }catch{/* Embedded hosts may not grant history access. */}
      this.draw();this.$("#sheet .body").scrollTop=0;return;
    }
    if(["fold","all","topic"].includes(action) && p.notes){
      const key=action+number;
      p[key]=!p[key];
      const list=this.$(".rh-list"),y=list.scrollTop;
      list.innerHTML=this.findings(p);list.scrollTop=y;
      this.$('[data-a="rehearsal:'+action+':'+number+'"]')?.focus({preventScroll:true});
      return;
    }
    if(p.data && action==="compose")return openComposer(this,"report");
    if(p.data && action==="return"){
      window.open("/lovelace","_blank","noopener,noreferrer");
      return;
    }
    if(p.data && ["download","summary"].includes(action)){
      const privateCopy=action==="download";
      const text=["Ensemble · Conductor’s Notes",privateCopy?"Private home report":"Summary without names",...(privateCopy?[this.h.config?.location_name||"",p.time]:[]),
        "Scope of Review",p.scope,p.notes.length+" recommendations",
        ...p.groups.flatMap((rows,i)=>["",this.noteHeaders()[i]+" · "+rows.length,
          ...(privateCopy?rows.map(n=>"• "+n.name+" · "+n.room+"\n  "+n.body+"\n  "+n.refs.join(", ")):[])])].join("\n");
      const link=document.createElement("a");
      link.href=URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));
      link.download="Conductors-Notes-"+(privateCopy?"PRIVATE":"Summary")+".txt";
      link.click(); setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      return;
    }
    if(!["open","fresh","current","recheck"].includes(action))return;
    if(["fresh","current"].includes(action))p.mode=action;
    const epoch=this.epoch, current=()=>this.stack.at(-1)===panel && this.epoch===epoch && this.d?.admin;
    p.busy=true; p.failed=false;
    this.draw();
    try {
      const res=await this.h.fetchWithAuth("/api/ensemble/profile/rehearsal?details=1&mode="+p.mode,{method:"GET",cache:"no-store"});
      if(!current())return;
      if([401,403].includes(res.status))return this.hide();
      if(!res.ok)throw Error();
      const data=await res.json();
      if(!current())return;
      if(data.mode!==p.mode||data.revision!==this.d.revision)throw Error();
      const groups=this.rehearsalNotes(data);
      const keys=lists=>{
        const counts=new Map();
        return new Set(lists.flat().map(({index,...n})=>{
          const key=JSON.stringify(n),i=counts.get(key)||0;
          counts.set(key,i+1);return key+i;
        }));
      };
      const old=keys(p.groups||[]), now=keys(groups);
      p.diff=p.groups?[...old].filter(x=>!now.has(x)).length+" no longer flagged · "+[...now].filter(x=>!old.has(x)).length+" new · "+[...now].filter(x=>old.has(x)).length+" remaining":"";
      p.notes=groups.flat();p.notes.forEach((n,i)=>{n.index=i});
      p.seen=new Set();p.y=0;p.q="";
      const [floors,areas,entities]=data.scope||[new Set(data.rooms.map(r=>r.floor).filter(Boolean)).size,data.rooms.length,data.rooms.reduce((n,r)=>n+r.controls.length,0)];
      p.scope=`${floors} floors · ${areas} areas · ${entities} entities`;
      p.data=data; p.groups=groups; p.time=new Date().toLocaleString();
    }catch{p.failed=true;p.data=null;}
    finally{p.busy=false;if(current())this.draw()}
  }

  noteHeaders(){return ["Needs attention","Monitor","Optional improvements"]}

  findings(p){
    const btn=(key,text,cls)=>renderButton("rehearsal:"+key,text,cls);
    const q=p.q.toLowerCase().trim();
    const row=n=>btn("note:"+n.index,`<span><b>${escapeHtml(n.name)}</b><small>${escapeHtml(n.room)}${n.topic==="Availability"?" · Check during use":""}</small></span>${p.seen.has(n.index)?'<em aria-label="Viewed"> '+renderIcon("mdi:eye-outline",17)+' Viewed</em>':""}${renderIcon("next",16)}`,"rh-row");
    let total=0;
    const markup=p.groups.map((items,i)=>{
      const title=this.noteHeaders()[i];
      const matches=items.filter(n=>[title,n.name,n.room,n.topic,...n.refs].join(" ").toLowerCase().includes(q));
      total+=matches.length;
      const label=title+" · "+matches.length;
      const closed=p["fold"+i]&&!q;
      let inner=matches.length?btn("fold:"+i,label+renderIcon(closed?"next":"down",16),"rh-head"):'<div class="rh-head">'+label+'</div>';
      if(!closed){
        if(i===2&&!q){
          const topics=["Area assignments","Floor assignments","Temperature sensors","Humidity sensors","Control names"];
          topics.forEach((topic,j)=>{
            const notes=matches.filter(n=>n.topic===topic);
            if(notes.length)inner+=btn("topic:"+j,"<span>"+topic+"</span>"+notes.length+renderIcon(p["topic"+j]?"down":"next",16),"rh-row")+(p["topic"+j]?notes.map(row).join(""):"");
          });
        }else{
          const all=p["all"+i];
          inner+=matches.slice(0,q||all?undefined:3).map(row).join("");
          if(!q&&matches.length>3)inner+=btn("all:"+i,all?"Show fewer":"View all "+matches.length,"rh-more");
        }
      }
      return `<section class="rh-level-${i}">${inner}</section>`;
    }).join("");
    return q&&!total?"<p>No matching notes.</p>":markup;
  }

  rehearsalView(panel){
    const p=panel.pilot,btn=(a,t,cls="")=>renderButton("rehearsal:"+a,t,cls);
    const ha=btn("return","Home Assistant ↗");
    const wrap=(left,right,extra="")=>["Rehearsal",`<div class="rh-notes"><div class="rh-top"><b>${renderIcon("mark",24)} ENSEMBLE</b>${p.note?"":btn("exit","‹ "+(this.stack.length>1?"Backstage":"Welcome"))}</div>
      <div class="rh-grid"><div>${left}</div><div class="rh-panel">${right}</div></div>${extra}</div>`];
    const hero=(tag,title)=>'<strong class="rh-tag">'+escapeHtml(tag)+'</strong><h1>'+escapeHtml(title)+'</h1>';
    if(p.note){
      const n=p.note;
      return wrap(hero(n.room,n.name)+"<p>"+escapeHtml(n.body)+"</p>",
        "<h2>Find in Home Assistant</h2>"+(n.refs.length?"<p>Copy an entity ID to search for it.</p>":"")+
        n.refs.map((id,i)=>btn("copy:"+i,"<code>"+escapeHtml(id)+"</code>Copy","rh-row")).join("")+ha,
        '<div class="rh-bottom">'+btn("list","‹ Back to Rehearsal","rh-gold")+"</div>");
    }
    const intro=hero("Fine tuning","Rehearsal")+'<p>Discover how a few thoughtful adjustments to Home Assistant can bring your rooms, devices, and controls into harmony. Follow the Conductor’s Notes to create a foundation where every control feels intuitive and every room is ready for its first scene.</p><em>You decide what to change.</em>';
    if(p.failed)return wrap(intro,"<p>Couldn’t read your home. Check your connection.</p>"+btn("recheck","Try again"));
    if(!p.data||p.busy)return wrap(intro,'<p role="status">Checking your rooms and devices…</p>');
    return wrap(intro+'<div class="rh-tag">Discovered</div><p>'+p.scope.replace(/\d+/g,"<b>$&</b>")+"</p>"+btn("compose","Continue to Compose →","rh-gold"),
      '<div class="rh-bar"><h2>Conductor’s Notes</h2><details><summary>Download</summary>'+btn("download","Private report with names and IDs")+btn("summary","Summary without names")+"</details></div>"+
      (p.diff?'<small role="status">'+escapeHtml(p.diff)+'</small>':"")+
      '<input class="rh-search" aria-label="Search notes" type="search" placeholder="Search by name, topic or entity ID" value="'+escapeHtml(p.q)+'"><div class="rh-list">'+this.findings(p)+'</div><div class="rh-bar">'+ha+btn("recheck","↻ Rehearse Again")+"</div>");
  }
}
