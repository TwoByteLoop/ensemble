"""Check authorized activity, read-only retry, live recovery and summary symbols."""

from browser_helpers import ROOT, launch, make, sync_playwright


def main():
    """Exercise the shipped UI with fictional readings from the offline demo."""
    with sync_playwright() as playwright:
        browser = launch(playwright)
        try:
            page = make(browser, ROOT.parent / "docs/index.html", w=350, h=740)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.evaluate(PROBES)
            assert not errors, errors
            print(
                "PASS activity visibility, ordering, symbols, timestamps, retries and access"
            )
        finally:
            browser.close()


PROBES = r"""async () => {
  const check=(ok,what)=>{if(!ok)throw Error(what)};
  const sec=ui.d.pages.security, [leak]=sec.groups.water, [door]=sec.groups.doors;
  const [windowId]=sec.groups.windows, tv=ui.d.pages.mainstay.av.tv;
  const when=(n)=>{const t=new Date();t.setDate(t.getDate()-n);t.setHours(0,0,0,0);return t.toISOString()};
  const set=(id,value,stamp)=>{states[id]={...states[id],state:value,last_changed:stamp,attributes:{}}};
  const lamps=Object.keys(ui.d.devices).filter(id=>id.startsWith('light.'));
  const [a,b,c]=lamps;
  const [f,g]=Object.keys(ui.d.devices).filter(id=>id.startsWith('fan.'));
  const devices=ui.d.devices;
  const current=()=>ui.$('.body').innerText;
  const report=()=>ui.activityReadings();
  let writes=0;
  ui.h.callService=()=>{writes++;throw Error("Unexpected command")};
  for(const id of [...Object.values(sec.groups).flat(),...Object.keys(devices),...Object.keys(ui.d.running)])set(id,'off');
  for(const scene of Object.values(ui.d.pages))if(scene.av?.tv)set(scene.av.tv,'off');
  await ui.open(['active']);
  check(current().includes('All is quiet.'),'all clear');
  delete states[door];
  check(report().rows.get(door)?.gap && !report().rows.get(door).time,'absent state has no invented timestamp');
  set(door,'off');
  ui.h.connected=false;ui.draw(true);check(!current().includes('All is quiet.'),'disconnected');
  ui.h.connected=true;
  const area=Object.keys(ui.d.directory).find(id=>id!==ui.d.pages.mainstay.area&&!ui.d.directory[id].hidden);
  for(const [id,name] of [[a,'Lamp 10'],[b,'lamp 2'],[c,'Accent']]){
    Object.assign(devices[id],{area,control:true,hidden:false,name});
    set(id,'on');
  }
  ui.draw(true);
  const heading=ui.$('.active-heading');
  if(heading.ariaExpanded==='false')await ui.act(heading.dataset.a);
  const names=[...ui.shadowRoot.querySelectorAll('.devbtn strong')].map(e=>e.textContent);
  check(names.join('|')==='Accent|lamp 2|Lamp 10','natural order '+names.join());
  check(f&&g,'two separate fan fixtures');
  devices[f].nativeIcon=devices[g].nativeIcon='mdi:fan';
  check(ui.summaryIcon([f,g],'fan')==='mdi:fan','two matching fans');
  devices[g].nativeIcon='mdi:ceiling-fan';
  check(ui.summaryIcon([f,g],'fan')==='fanBlades','mixed fans');
  devices[g].hidden=true;
  check(ui.summaryIcon([f,g],'fan')==='mdi:fan','hidden excluded');
  devices[f].nativeIcon='not-a-real-icon';
  check(ui.summaryIcon([f],'fan')==='fanBlades','unsupported icon');
  set(leak,'on',when(0));set(door,'on',when(0));set(windowId,'unknown',when(1));
  set(tv,'unavailable',when(3));set(b,'unavailable');set(g,'unavailable');
  ui.trackReading(b,{state:'on',last_changed:when(3)},states[b]);
  ui.draw(true);
  const html=current();
  check(html.includes('Leak detected')&&html.includes('Open')&&html.includes('Awaiting reading'),'inline states');
  check(report().total===3 && html.includes('Unavailable · 3'),'deduplicate and filter');
  check(!html.includes('May be powered off'),'collapsed');
  const stamp=ui.$('.reading-alert .reading-status small').textContent;
  await ui.act('unavailableItems');
  check(current().includes('Since yesterday,')&&current().includes('May be powered off'),'date and TV');
  check(!report().rows.get(b).time,'no invention from historical reading');
  await ui.act('readingInfo:'+b);
  check(current().includes('Historical reading')&&ui.$('.reading-tech'),'history, admin details');
  await ui.act('back');
  let checks=0;
  ui.h.callApi=async(method,path)=>{
    check(method==='GET'&&path==='states/'+windowId,'single read');
    if(!checks++)throw Error('Transient failure');
    return {...states[windowId],entity_id:windowId,state:'on',last_changed:when(0)};
  };
  await ui.act('readingInfo:'+windowId);
  await ui.act('recheckReading');
  check(current().includes('Retry')&&current().includes('Since yesterday,'),'retry with time');
  await ui.act('recheckReading');
  check(checks===2&&report().total===2&&ui.stack.at(-1).unavailableOpen,'recovery preserves expansion');
  check(report().rows.get(windowId).time===when(0)&&ui.$('.reading-alert small:last-child')&&
    ui.$('.reading-alert .reading-status small').textContent===stamp,'new alert with independent time');
  check(states[windowId].state==='unknown','recheck never writes to HA state');
  set(windowId,'on',when(0));
  set(leak,'off');ui.draw(true);
  check(!ui.$('.reading-alert')&&ui.$('.reading-open'),'independent sections');
  ui.d.admin=false;
  await ui.act('readingInfo:'+windowId);
  check(!ui.$('.reading-tech'),'restricted technical details');
  ui.hide();ui.go('rooms');
  const count=ui.$('[data-a="roomOffline:'+area+'"]');
  check(!!count&&!count.closest('.room-card'),'independent offline action');
  await ui.act(count.dataset.a);
  check(current().includes('lamp 2')&&!current().includes('May be powered off'),'scoped offline list');
  check(!writes,'read only');
}"""


if __name__ == "__main__":
    main()
