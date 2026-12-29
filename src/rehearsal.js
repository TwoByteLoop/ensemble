/** An administrator's read-only, in-memory home report. No profile or state mutations. */
class Rehearsal {
  rehearsalWelcome() {
    return '<div class="rh-welcome"><strong>Where would you like to start?</strong>' +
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
    const groups=[[],[],[]], add=(i,title,body)=>groups[i].push([title,body]);
    for(const scene of data.saved)
      for(const issue of scene.issues) add(0,scene.name,issue);
    for(const r of data.rooms) {
      for(const c of r.controls) {
        if(c.group) add(0,c.name+" · "+r.name,"Some members of this light group are hidden. If the group controls the intended lights, leave it as it is. Otherwise review its members in Home Assistant.");
        if(c.duplicate) add(2,c.name+" · "+r.name,"Several controls share this name. Give each a distinctive display name.");
      }
      if(r.controls.length && !r.floor && data.hasFloors) add(2,r.name,"Assign a floor to group this room with nearby rooms.");
      for(const c of r.choices) add(2,r.name+" · "+c.metric,"Choose a preferred reading from "+c.count+" sensors if you want a value on the scene.");
    }
    for(const name of data.unassigned) add(2,name,"Assign an area in Home Assistant to make this control available in a room.");
    for(const c of data.offline) add(1,c.name+" · "+(data.rooms.find(r=>r.area===c.area)?.name || "Home"),"Unavailable at this check. Recheck when in use.");
    return groups.map(items=>[...new Map(items.map(x=>[JSON.stringify(x),x])).values()]);
  }

  async rehearsalAction(action) {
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
    if(p.data && action==="compose")return openComposer(this,"report");
    if(p.data && action==="return"){
      window.open("/lovelace","_blank","noopener,noreferrer");
      return;
    }
    if(p.data && ["download","summary"].includes(action)){
      const privateCopy=action==="download";
      const text=["Ensemble · Conductor’s Notes",privateCopy?"Private home report":"Summary without names",p.time,
        ...p.groups.flatMap((rows,i)=>["",this.noteHeaders()[i]+" · "+rows.length,
          ...(privateCopy?rows.map(([title,body])=>"• "+title+"\n  "+body):[])])].join("\n");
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
      const res=await this.h.fetchWithAuth("/api/ensemble/profile/rehearsal?mode="+p.mode,{method:"GET",cache:"no-store"});
      if(!current())return;
      if([401,403].includes(res.status))return this.hide();
      if(!res.ok)throw Error();
      const data=await res.json();
      if(!current())return;
      if(data.mode!==p.mode||data.revision!==this.d.revision)throw Error();
      const groups=this.rehearsalNotes(data);
      const keys=lists=>new Set(lists.flat().map(x=>JSON.stringify(x)));
      const old=keys(p.groups||[]), now=keys(groups);
      p.diff=p.groups?[...old].filter(x=>!now.has(x)).length+" no longer flagged · "+[...now].filter(x=>!old.has(x)).length+" new · "+now.size+" remaining":"";
      p.data=data; p.groups=groups; p.time=new Date().toLocaleString();
    }catch{p.failed=true;p.data=null;}
    finally{p.busy=false;if(current())this.draw()}
  }

  noteHeaders() { return ["Needs a check","Monitor","Optional improvements"]; }

  rehearsalView(panel){
    const p=panel.pilot, button=(a,t,cls="")=>renderButton("rehearsal:"+a,t,"wide "+cls);
    let html="";
    if(p.failed)html=helpText("Couldn’t read your home. Check your connection.")+button("recheck","Try again");
    else if(!p.data||p.busy)html='<p role="status">Checking your rooms and devices…</p>';
    else {
      html="<h2>Conductor’s Notes</h2>"+helpText("Review these suggestions, then make any changes in Home Assistant. You can continue without fixing them.")+
        (p.diff?'<p role="status">'+escapeHtml(p.diff)+"</p>":"")+
        joinMarkup(p.groups,(items,i)=>{
          const label=this.noteHeaders()[i]+" · "+items.length;
          const inner=joinMarkup(items,([name,advice])=>'<article><strong>'+escapeHtml(name)+"</strong><p>"+escapeHtml(advice)+"</p></article>");
          return i===2 && items.length?"<details><summary>"+label+"</summary>"+inner+"</details>":section(label)+inner;
        })+
        (Object.keys(p.data.withheld).length?"<details><summary>Excluded from this check</summary>"+joinMarkup(Object.entries(p.data.withheld),([name,n])=>"<p>"+escapeHtml(name)+" · "+n+"</p>")+"</details>":"")+
        button("compose","Continue to Compose","studio-primary")+
        button("return","Return to Home Assistant ↗")+button("recheck","Rerun Rehearsal")+
        "<details><summary>Download notes</summary>"+button("download","Private report with names")+button("summary","Summary without names")+"</details>";
    }
    return ["Rehearsal",'<div class="studio-form rh-form rh-notes">'+html+button("exit","Back")+"</div>","Read only · Checked locally"];
  }
}
