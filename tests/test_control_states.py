"""Render state transitions, invalid/stale target cases and effective keyboard targets."""

import os
import sys
from pathlib import Path

from browser_helpers import wait_for_view
from playwright.sync_api import sync_playwright

errors = []


def check(key, test):
    """Report a state transition and track any unmet expectation."""
    print("PASS" if test else "FAIL", f.name, key, flush=True)
    if not test:
        errors.append((f.name, key))


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    for f in map(Path, sys.argv[1:]):
        p = b.new_page(
            viewport={"width": 390, "height": 844},
            is_mobile=True,
            has_touch=True,
            reduced_motion="reduce",
        )
        p.set_default_timeout(3000)
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.goto(f.resolve().as_uri())
        p.wait_for_function('()=>typeof ui!=="undefined"&&ui.d?.pages')
        ev = p.evaluate
        ev("document.fonts.ready")
        wait_for_view(p)
        checks = ev("""()=>{
            const $=s=>ui.$(s), all=s=>[...ui.shadowRoot.querySelectorAll(s)];
            const rg=$('.quick.light input'), color=x=>getComputedStyle(x).color;
            return {
             'C1.07 named action':!!$('.lighting-access[aria-label="Lighting controls"]'),
             '09.14 range value':rg.getAttribute('aria-valuetext')===rg.value+'%',
             'V2.09 navigation':all('#dock button').length===4&&all('#dock button').every(r=>Math.min(r.offsetHeight,r.offsetWidth)>=48),
             'E3 active':color($('#head .brand svg'))!==color($('#head .brand span')),
             'C07.01 text order':all('.quick-text').length===2&&all('.quick-text').every(e=>e.firstElementChild.tagName==='STRONG'&&e.lastElementChild.tagName==='SMALL'),
             'C1.01 no overflow glyph':!$('.quick.light .details'),
             '08.02 tile':getComputedStyle($('.quick.lit')).backgroundImage.includes('0.28'),
             '08.03 tile blur':getComputedStyle($('.quick.lit')).backdropFilter==='blur(18px)',
             '08.05 dock':getComputedStyle($('#dock')).backdropFilter==='blur(24px)'&&getComputedStyle($('#dock')).backgroundImage.includes('0.38')
            }
        }""")
        for k, v in checks.items():
            check(k, v)
        if checks["C1.07 named action"]:
            p.locator(".quick.light .big").focus()
            p.keyboard.press("Tab")
            check(
                "C1.07 keyboard focus entry",
                ev(
                    """()=>{const q=ui.$('.lighting-access');return q===ui.shadowRoot.activeElement&&q.offsetHeight>=44&&getComputedStyle(q,'::before').content.includes('Lighting controls')}"""
                ),
            )
            p.keyboard.press("Enter")
            wait_for_view(p)
            check("C1.07 Enter opens Lights", ev("""ui.stack.at(-1)?.[0]==='lights'"""))
        ev('()=>{ui.hide();ui.act("lights:mainstay")}')
        wait_for_view(p)
        check(
            "C1.02 preset idle",
            ev(
                """()=>[...ui.shadowRoot.querySelectorAll('.moods button')].every(b=>b.matches('[aria-pressed=false]')&&getComputedStyle(b).borderWidth==='0px'&&getComputedStyle(b).boxShadow==='none')"""
            ),
        )
        p.locator(".moods button").first.tap()
        p.locator(".moods button.selected[aria-pressed=true]").first.wait_for()
        wait_for_view(p)
        check(
            "09.12 preset active",
            ev(
                """()=>{const b=ui.$('.moods button.selected');return !!b&&b.getAttribute('aria-pressed')==='true'&&getComputedStyle(b).color===getComputedStyle(b.querySelector('svg')).color&&getComputedStyle(b).color!==getComputedStyle(ui.$('.moods button:not(.selected)')).color}"""
            ),
        )
        # Isolate synthetic stale snapshots from the actual interaction path.
        for state in ("restored", "unavailable", "readonly"):
            result = ev(
                """mode=>{
                const mock=Object.create(ui);
                const d=structuredClone(ui.d), key='mainstay', g=d.pages[key], id=Object.keys(g.lighting)[0];
                const h={states:structuredClone(ui.h.states)};
                if(mode==='readonly')d.devices[id].control=false;
                if(mode==='unavailable')h.states[id].state='unavailable';
                if(mode==='restored')h.states[id].attributes.restored=true;
                Object.defineProperties(mock,{d:{value:d},h:{value:h}});
                const el=document.createElement('div');el.innerHTML=mock.controls(key)+mock.lightingGroups(key);
                return {details:el.querySelector('.quick.light .big').dataset.a==='lights:mainstay',
                  rail:!el.querySelector('.quick.light input'),preset:!el.querySelector('.moods button:enabled'),
                  device:!el.querySelector('[data-a="dev:'+id+'"]:enabled')};
            }""",
                state,
            )
            for k, v in result.items():
                check(state + " " + k, v)
        p.close()
    b.close()
print(len(errors), "unmet state checks")
if errors:
    sys.exit(1)
