"""Offline scene, room and activity verification for both checkpoint preview files."""

import os
import sys
from pathlib import Path

from browser_helpers import wait_for_view
from playwright.sync_api import sync_playwright


def verify(page, path):
    """Verify that scene controls and room activity stay separate."""
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://**/*", lambda r: r.abort())
    page.route("http://**/*", lambda r: r.abort())
    page.goto(Path(path).resolve().as_uri())
    page.wait_for_function('()=>typeof ui!=="undefined"&&ui.d?.pages')
    ev = page.evaluate
    wait = page.wait_for_timeout
    loc = page.locator
    ev("document.fonts.ready")
    ev("""() => {window.sent=[]; const invoke=mock.callService.bind(mock);
        mock.callService=(domain,method,data)=>{sent.push({...data});return invoke(domain,method,data)}}""")

    def open_sheet(action):
        """Return to the intended scene before opening a new sheet."""
        ev("async a=>{ui.hide();ui.go('mainstay');ui.size();await ui.act(a)}", action)
        wait_for_view(page)
        assert ev("ui.stack.at(-1)[0]") == action.split(":")[0]

    def tap(selector):
        """Tap a visible control on the current page."""
        loc(selector).first.tap()
        wait_for_view(page)

    def no_overflow():
        """Check that the content fits within its available width."""
        assert ev(
            """()=>[...ui.shadowRoot.querySelectorAll('#sheet .body, #sheet .device.row, #sheet .room-trigger, #sheet .activity-category summary, #sheet .active-heading')].every(n=> n.scrollWidth<=n.clientWidth+1)"""
        )

    def check(name, v):
        """Log the preview name and measured value alongside each result."""
        print(Path(path).stem, name, v, flush=True)
        assert v, name

    ev("()=>{ui.go('rooms');ui.size()}")
    wait_for_view(page)
    check(
        "Balanced area counts, 58/70 px heights and aligned pairs",
        ev("""()=>{
      const order=['light','fan','switch','running','door','garage','window','water'];
      const grid=ui.$('.room-grid');
      const expected=['1','2','3','4','3,2','3,3','4,3','4,4'];
      for(let i=1; i<=8; i++) {
        const room=new Map(order.slice(0,i).map(k=>[k,new Set([1])]));
        grid.innerHTML=ui.roomCard('kitchen',new Map([['kitchen',room]]))+ui.roomCard('living_room',new Map());
        const tile=grid.firstElementChild, counts=[...tile.querySelectorAll('.count')];
        const ys=counts.map(e=>e.getBoundingClientRect().y);
        const rows=[...new Set(ys)].map(y=>ys.filter(v=>y===v).length);
        if(rows.join()!==expected[i-1] || tile.offsetHeight!==(i>4?70:58) ||
            tile.offsetHeight!==grid.lastElementChild.offsetHeight || tile.scrollWidth>tile.clientWidth+1) return false;
      }
      return true;
    }"""),
    )
    open_sheet("destination:mainstay")
    check(
        "Scene disclosures and separators",
        ev("""()=> {
      let list=[...ui.shadowRoot.querySelectorAll('.scene-room')];
      return list.length===2 && list.every(n=>getComputedStyle(n,'::before').height==='1px' && n.querySelector('.room-trigger').ariaExpanded==='false') &&
      !ui.$('.body .devbtn:not(.other-lights *)') && !ui.$('.body').innerText.includes('FANS');
    }"""),
    )
    tap(".room-trigger")
    check(
        "Living room exact lights, all devices, one inset guide",
        ev("""()=>{
      const list=ui.$('.room-children'),a=list.getBoundingClientRect(),b=list.previousElementSibling.getBoundingClientRect();
      return list.querySelector('.group-toggle').dataset.a.startsWith('zlight:mainstay:') &&
        list.querySelectorAll('.devbtn').length===5 && list.querySelector('[data-a^="dev:fan."]')!==null &&
        [...list.querySelectorAll('.device.row')].every(row=>{
          const id=row.querySelector('.devbtn').dataset.a.split(':')[1];
          return !!row.querySelector('input')===!!d.devices[id].dim;
        }) && Math.round(a.x-b.x)===18 && Math.round(b.right-a.right)===0 &&
        getComputedStyle(list,'::before').width==='1px' && sent.length===0;
    }"""),
    )
    tap('.room-trigger[aria-expanded="false"]')
    check(
        "Two independent room groups, all six kitchen lights",
        loc(".room-children .devbtn").count() == 11 and ev("sent.length") == 0,
    )
    no_overflow()
    open_sheet("lights:mainstay")
    tap(".disclose")
    check(
        "Lights stays light-only",
        loc(".devbtn:not(.other-lights *)").count() == 4
        and loc('.devbtn[data-a^="dev:fan."]').count() == 0,
    )
    open_sheet("lights:lounge")
    ev(
        """async ()=>{for(const el of ui.shadowRoot.querySelectorAll('.disclose[aria-expanded=false]')) await ui.act(el.dataset.a)}"""
    )
    check(
        "Curated Lounge",
        loc(".devbtn:not(.other-lights *)").count()
        == (4 if ev("d.order.includes('study')") else 6)
        and loc('.other-lights [data-a="dev:light.demo_extra_control"]').count() == 1,
    )
    for area, pair in [("kitchen", "Counter Lights"), ("master_bedroom", "Bed Light")]:
        open_sheet("room:" + area)
        tap(".disclose")
        if area == "master_bedroom" and ev(
            """Object.entries(d.devices).some(([id,dev]) =>
                dev.area==='master_bedroom' && dev.name.startsWith('Bed Light') && dev.dim)"""
        ):
            check(
                "Bed dimmers keep independent full-width tracks",
                ev("""()=>{
                const beds=[...ui.shadowRoot.querySelectorAll('.device.row')].filter(x=>x.innerText.includes('Bed Light'));
                return beds.length===2 && beds.every(x=>x.querySelector('input') && !x.closest('.device-pair') && x.offsetWidth===x.parentElement.clientWidth);
            }"""),
            )
            continue
        check(
            area + " paired controls",
            ev(
                """pair=>[...ui.shadowRoot.querySelectorAll('.device-pair')].some(p=>{
           const [l,r]=p.querySelectorAll('.devbtn');
           return l.innerText.includes(pair.split(' ')[0]) && l.offsetHeight>=56 && r.offsetHeight===l.offsetHeight &&
             l.getBoundingClientRect().right+9<=r.getBoundingClientRect().left &&
             p.querySelectorAll('input').length===0;
        })""",
                pair,
            ),
        )
    check("No commands on disclosure", ev("sent.length===0"))
    ev("""async ()=>{ 
      for(const id of Object.keys(d.devices)) item(id,'off');
      for(const id of [...Object.keys(d.running),...Object.values(d.pages.security.groups).flat()]) item(id,'off');
      const all=Object.keys(d.pages.mainstay.lighting);
      window.testLight=all[0]; window.testSecond=all[1]; window.testFan=d.pages.mainstay.fan;
      item(testLight,'on');item(testFan,'on');d.devices[testFan].name='Living Room Ceiling Fan';
      await ui.sync();
    }""")
    open_sheet("active")
    check(
        "Automatic fit, fan is separate, label uses context",
        ev("""()=>ui.$('.active-heading').ariaExpanded==='true' &&
       ui.$('.body [data-a^="dev:fan."] strong').innerText==='Ceiling Fan' &&
       ui.listedLights().join()===testLight && !ui.$('.activity-category')"""),
    )
    check(
        "Adaptive fit boundary including one CSS pixel of overflow",
        ev("""()=>{
       const source=ui.$('#sheet');
       return [0,1].every(extra=>{
         const test=source.cloneNode(true);
         const body=test.querySelector('.body');
         Object.defineProperties(body,{clientHeight:{value:220},scrollHeight:{value:220+extra}});
         ui.annotate(test, {});
         return test.querySelector('.active-heading').ariaExpanded===String(!extra);
       })
    }"""),
    )
    # A horizontal drag must never dispatch the tap or move the next device.
    rect = loc(".device.fill-row").first.bounding_box()
    x, y = rect["x"] + 32, rect["y"] + 22
    m = page.mouse
    m.move(x, y)
    m.down()
    m.move(x + 112, y, steps=4)
    check(
        "Dimmer focus and softened binary sibling",
        ev("""()=>ui.$('.fill.adjusting') &&
       ui.$('.dim-name').innerText===ui.$('.fill.adjusting strong').textContent &&
       ui.$('.fill.adjusting .dim-track').getBoundingClientRect().width>0 &&
       !!ui.$('.fill.adjusting .dim-bulb svg') &&
       Number(getComputedStyle(ui.$('.device.row:not(.fill)')).opacity)<1"""),
    )
    m.move(x + 144, y + 64, steps=4)
    m.up()
    wait(520)
    check(
        "One confirmed adjustment on the original row",
        ev(
            'sent.length>=2&&sent.every(s=>s.operation==="device"&&s.device===testLight)&&sent.filter(s=>s.final).length===1&&sent.at(-1).final&&sent.at(-1).level>0'
        ),
    )
    ev("sent.splice(0,sent.length-1)")
    tap('.devbtn[data-a^="dev:fan."]')
    check(
        "Explicit Off only",
        ev(
            'sent.length===2 && sent[1].operation==="device" && sent[1].device===testFan && sent[1].level===0'
        ),
    )
    ev("""async ()=>{await ui.act('dev:'+testFan+':off')}""")
    check(
        "A stale tap does not turn it back on",
        ev("sent.length===2 && ui.state(testFan)==='off'"),
    )
    ev("""async ()=>{
        for(const k of ['smoke','water','garage','doors','windows']) for(const id of d.pages.security.groups[k])item(id,'on');
        for(const id of Object.keys(d.running))item(id,'on');
        for(const id of Object.keys(d.devices))item(id,'on');
        d.devices[testSecond].control=false;
        await ui.sync();
    }""")
    open_sheet("active")
    check(
        "Active alerts and contacts stay visible above collapsible appliances",
        ev("""()=>{
      const body=ui.$('.body'), active=body.querySelectorAll('.reading-row');
      const labels=[...body.querySelectorAll('.section h3')].map(e=>e.textContent);
      const running=ui.$('.activity-category');
      const total=['smoke','water','garage','doors','windows'].reduce((n,k)=>n+d.pages.security.groups[k].length,0);
      return labels[0]==='Safety' && labels[1]==='Security' &&
        active.length===total && [...active].every(e=>!e.closest('details')&&e.dataset.a.startsWith('readingInfo:')) &&
        new Set([...body.querySelectorAll('.reading-alert .disc')].map(e=>e.innerHTML)).size===3 &&
        new Set([...body.querySelectorAll('.reading-open .disc')].map(e=>e.innerHTML)).size===3 &&
        running.dataset.run==='activity-running' && !running.open && !ui.$('.activity-category button') &&
        !ui.listedLights().includes(testSecond) && !ui.listedLights().includes(testFan);
    }"""),
    )
    check(
        "High activity starts compact",
        not loc(".active-heading[aria-expanded=true]").count(),
    )
    tap(".active-heading")
    tap(".active-heading[aria-expanded=false]")
    ev("""()=>{item(testSecond,'off');ui.draw(true)}""")
    check(
        "Manual multi-room choices retained",
        loc(".active-heading[aria-expanded=true]").count() == 2,
    )
    ev("""()=>{const area=ui.$('.active-heading').dataset.a.split(':')[1]; window.removedArea=area;
        for(const id of ui.ids(area))item(id,'off');ui.draw(true)}""")
    check(
        "Last-off removes the room and its choice",
        ev(
            """()=>!ui.stack.at(-1).rooms.has(removedArea)&&ui.$('.active-heading[aria-expanded=true]')!==null"""
        ),
    )
    for w, h in [(320, 568), (360, 640), (412, 915), (820, 660), (1280, 800)]:
        page.set_viewport_size({"width": w, "height": h})
        wait_for_view(page)
        open_sheet("active")
        no_overflow()
        open_sheet("destination:mainstay")
        tap(".room-trigger")
        no_overflow()
    check("No narrow or wide overflow / uncaught exceptions", not errors)


with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM_PATH") or None, args=["--no-sandbox"]
    )
    for path in sys.argv[1:]:
        page = browser.new_page(
            viewport={"width": 390, "height": 844},
            is_mobile=True,
            has_touch=True,
            reduced_motion="reduce",
        )
        page.set_default_timeout(3500)
        verify(page, path)
        page.close()
    browser.close()
