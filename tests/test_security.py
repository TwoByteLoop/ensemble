"""Verify the day timeline and the six detail tables in each offline review fixture."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright, wait_for_view


def run(browser, path):
    """Check recent changes, occupancy clocks and the sensor detail tables."""
    page = make(browser, path, 412, 808)
    ev = page.evaluate
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    ev("ui.go('security');ui.act('recent')")
    page.wait_for_function("ui.activity?.loaded>0")
    ev("ui.draw(true)")

    def press(key):
        """Tap the requested security action."""
        page.locator(f'button[data-a="recent:{key}"]').tap()

    def check_count(n):
        """Compare the count in the heading with the underlying events."""
        assert ev("ui.$('#sheetTitle').textContent === 'Recent Activity'")
        assert (
            ev("ui.$('.sheetTop small').textContent") == f"{n} events · Last 48 hours"
        )
        assert (
            ev("""()=>[...ui.shadowRoot.querySelectorAll('.day-timeline [data-sensor]')].reduce((n,row)=>
           n+(row.parentElement.querySelector(':scope > .trail-detail')?.children.length || 1),0)""")
            == n
        )

    check_count(18)
    assert ev("""()=>{
      const row=ui.$('.day-timeline summary');
      const disc=row.querySelector('.disc'), trail=disc.closest('.day-timeline');
      return row.innerText.includes('2 windows opened') && row.querySelector('strong').textContent==='Kitchen'
        && Math.abs(disc.getBoundingClientRect().x+15.5-trail.getBoundingClientRect().x-parseFloat(getComputedStyle(trail,'::before').left))<=1
        && ui.shadowRoot.querySelectorAll('.day-timeline .line').length===17;
    }""")
    page.locator(".day-timeline summary").tap()
    ev("ui.draw(true)")
    assert ev(
        "ui.$('.day-timeline details').open && ui.shadowRoot.querySelectorAll('.trail-detail time').length===2"
    )
    colors = {}
    for key, count in (("safety", 4), ("access", 8), ("occupancy", 6), ("all", 18)):
        press(key)
        check_count(count)
        colors[key] = ev(
            """()=>getComputedStyle(ui.$('.recent-tabs [aria-pressed="true"]'),'::before').backgroundColor"""
        )
        assert (
            ev("ui.stack.length===1 && ui.$('.recent-tabs .selected').dataset.a")
            == "recent:" + key
        )
    assert ev("ui.$('.day-timeline details').open")
    assert len(set(colors.values())) == 3 and colors["all"] == colors["occupancy"]
    print(
        "PASS", path.name, "18 changes, expanded group, scoped counts and filter colors"
    )
    for width, height, root in [
        (320, 568, 16),
        (360, 740, 20),
        (390, 844, 16),
        (390, 844, 32),
        (320, 640, 26),
        (412, 808, 16),
        (412, 815, 20),
        (448, 880, 16),
        (844, 390, 16),
        (1024, 768, 20),
    ]:
        # Hold the sensor data constant while changing the available screen space. The Duration
        # column should stay aligned with its values.
        page.set_viewport_size({"width": width, "height": height})
        ev(
            "size=>{ui.hide();document.documentElement.style.fontSize=size+'px';ui.size()}",
            root,
        )
        wait_for_view(page)
        bad = ev("""async()=>{
          const bad=[],sec=ui.d.pages.security;
          for(const key of Object.keys(sec.groups)){
            ui.hide();await ui.act("security:"+key);
            ui.shadowRoot.querySelectorAll("details").forEach(d=>d.open=true);
            const tables=[...ui.shadowRoot.querySelectorAll(".sensor-table")];
            if(!tables.length)bad.push(key+" empty");
            for(const table of tables){
              const head=table.querySelector(".sensor-head"),[name,duration,since]=head.children;
              const rect=node=>node.getBoundingClientRect();
              if(duration.textContent!=='Duration'||duration.scrollWidth>duration.clientWidth+1||
                rect(duration).height>parseFloat(getComputedStyle(duration).lineHeight)+1||
                rect(duration).right>rect(since).left||table.scrollWidth>table.clientWidth+1)
                  bad.push(key+" clipped heading");
              for(const time of table.querySelectorAll("time")){
                if(Math.abs(rect(time).right-rect(since).right)>1 ||
                    Math.abs(rect(time.previousElementSibling).right-rect(duration).right)>1)bad.push(key+" misaligned")
              }
            }
          }
          ui.hide();await ui.act("recent");
          if(ui.$('.recent-tabs').scrollWidth>ui.$('.recent-tabs').clientWidth+1)bad.push("tabs");
          return bad;
        }""")
        assert not bad, (width, height, root, bad)
    print(
        "PASS all six groups, full Duration and aligned time values across ten layouts"
    )
    assert ev("""async()=>{
      ui.hide();await ui.act("security:occupancy");
      const sec=ui.d.pages.security,a=ui.activity,room=sec.groups.occupancy.find(id=>sec.contributors[id].length>1);
      const quiet=sec.groups.occupancy.find(id=>Date.parse(a.latest[id]?.time)<Date.now()-48*3600000);
      const clocks=id=>[...ui.shadowRoot.querySelectorAll('.body [data-sensor="local/'+id+'"] time')];
      if(!quiet||!clocks(quiet).length||[...a.events.values()].some(x=>x.id===quiet))return false;
      const members=sec.contributors[room], recovered=a.contributors[room][1].time;
      ui.d.occupancy[room]="on";members[0].state="on";ui.collectActivity(ui.d);
      a.latest[room]={state:"on",time:recovered};
      members[1].state="on";ui.collectActivity(ui.d);members[0].state="off";ui.collectActivity(ui.d);
      ui.draw(true);
      if(clocks(room)[0]?.dateTime!==recovered||a.contributors[room][1])return false;
      const live=new Date(Date.now()-60000).toISOString();
      ui.d.events[room]={state:"on",time:live};ui.draw(true);
      if(clocks(room)[0]?.dateTime!==live)return false;
      delete ui.d.events[room]; sec.uncertain={[room]:true};
      ui.collectActivity(ui.d);ui.draw(true);
      if(clocks(room).length || a.latest[room])return false;
      sec.uncertain={};ui.collectActivity(ui.d);
      for(const row of [{state:"off",time:recovered},{state:"on",time:"invalid"},
        {state:"on",time:new Date(Date.now()+60000).toISOString()}]){
        a.latest[room]=row; ui.draw(true); if(clocks(room).length)return false;
      }
      members[0].state="unavailable"; members[1].time=null;members[1].uncertain=true;
      a.contributors[room]=[{state:"off",time:recovered},{state:"on",time:recovered}];ui.draw(true);
      const labels=[...ui.shadowRoot.querySelectorAll('[data-sensor^="contributor/'+sec.locations[room]+'/"]')];
      return !labels.some(row=>row.querySelector("time")) && labels[0].textContent.includes("Unavailable") &&
        labels[1].textContent.includes("Time unknown");
    }""")
    print(
        "PASS retained start, handoff, live precedence, gaps and missing or invalid evidence"
    )
    assert ev("""async()=>{
      ui.hide();ui.go(ui.d.home);
      const a=ui.activity; a.loaded=0;
      let reply; ui.h.callWS=()=>new Promise(resolve=>{reply=resolve});
      const pending=ui.loadActivity(); const id=ui.d.pages.security.groups.windows[0];
      ui.d.pages.security.groups.windows.shift();ui.collectActivity(ui.d);
      reply({rows:[{id,state:"on",time:new Date().toISOString()}],latest:{[id]:{state:"on",time:new Date().toISOString()}}});
      await pending;
      return ui.activity!==a&&!ui.activity.latest?.[id]&&!ui.activity.categories.has(id);
    }""")
    assert not errors, errors
    print("PASS stale history cannot cross a changed permission scope")
    page.close()


with sync_playwright() as pw:
    browser = launch(pw)
    for src in sys.argv[1:] or ["docs/index.html"]:
        run(browser, Path(src).resolve())
    browser.close()
