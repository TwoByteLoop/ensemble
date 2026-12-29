"""Exercise folding, safe area, context retention and independent panes in two previews."""

import os
import sys
from pathlib import Path

from browser_helpers import wait_for_view
from playwright.sync_api import sync_playwright


def run(browser, preview):
    """Exercise a change of viewport while a comparison is open."""
    p = browser.new_page(
        viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True
    )
    p.set_default_timeout(4500)
    errors = []
    fails = []

    def check(name, ok, detail=""):
        """Log the result with the name of the preview under test."""
        print(preview.name, "PASS" if ok else "FAIL", name, detail, flush=True)
        if not ok:
            fails.append(name)

    p.on("pageerror", lambda e: errors.append(str(e)))
    p.goto(preview.resolve().as_uri())
    p.wait_for_function('()=>typeof ui!=="undefined"&&ui.d?.pages')
    ev = p.evaluate
    wait = p.wait_for_timeout
    ev("document.fonts.ready")
    wait_for_view(p)

    def size(w, h):
        """Resize the page and wait for the new layout."""
        p.set_viewport_size({"width": w, "height": h})
        wait_for_view(p)
        ev("ui.size()")

    def go(k="mainstay", a=""):
        """Choose a starting page and optionally open an overlay."""
        ev("async ([k,a])=>{ui.hide();ui.go(k);if(a)await ui.act(a)}", [k, a])
        wait_for_view(p)

    size(760, 810)
    budget = ev(
        """()=>{const l=ui.$('.hero').getBoundingClientRect(),r=ui.$('.content').getBoundingClientRect();return [l.left,l.width,r.left-l.right,r.width,innerWidth-r.right]}"""
    )
    check("12A.05 boundary", budget == [24, 320, 32, 360, 24], budget)
    size(1280, 800)
    go()
    ev("""async()=>{ui.go('apps');await ui.act('climateRoom:kitchen:humidity')}""")
    wait_for_view(p)
    check("12C.02 immediate open", ev("!!ui.$('.companion .chartArea')"))
    go("apps", "climateRoom:kitchen:humidity")
    check("12C.02 settled open", ev("!!ui.$('.companion .chartArea')"))
    ev("ui.act('period:168')")
    wait_for_view(p)
    ev("ui.$('.chartArea').focus()")
    p.keyboard.press("ArrowLeft")
    inspection = ev("ui.stack.at(-1).chart?.time")
    size(759, 600)
    check("12C.01 inline", ev("!ui.$('.companion')&&!!ui.$('#sheet .chartArea')"))
    check(
        "12B.02 inspected point",
        bool(inspection)
        and ev("ui.stack.at(-1).chart?.time") == inspection
        and ev("ui.stack.at(-1).hours") == 168,
    )
    check("12B.03 graph focus", ev("ui.shadowRoot.activeElement===ui.$('.chartArea')"))
    size(1120, 810)
    check("12C.01 returns", ev("!!ui.$('.companion .chartArea')"))
    size(1120, 610)
    go("apps", "floorPlot:Main:humidity")
    ev("ui.$('.body').scrollTop=91")
    wait_for_view(p)
    initial = ev("ui.$('.body').scrollTop")
    ev("()=>{const pane=ui.$('.companion');if(pane)pane.scrollTop=37}")
    wait_for_view(p)
    scroll = ev("ui.$('.companion')?.scrollTop")
    check(
        "12C.03 independent scroll",
        initial > 0 and bool(scroll) and ev("ui.$('.body').scrollTop") == initial,
        [initial, scroll],
    )
    size(759, 567)
    size(1120, 610)
    check(
        "12C.03 companion position",
        bool(scroll) and ev("ui.$('.companion')?.scrollTop") == scroll,
        ev("[ui.stack.at(-1).sideY,ui.$('.companion')?.scrollTop]"),
    )
    size(1120, 810)
    go("security", "security:doors")
    security = ev(
        """()=>{const pane=ui.$('.companion');return [pane?.querySelectorAll('[data-a^="security:"]').length,pane?.querySelector('[aria-current=true]')?.dataset.a,!!ui.$('#sheet details')]}"""
    )
    check("D1.03 security companion", security == [6, "security:doors", True], security)
    if security[0] == 6:
        p.locator('.companion [data-a="security:windows"]').tap()
        wait_for_view(p)
        check(
            "D1.03 category selection",
            ev(
                "ui.stack.length===1&&ui.stack[0][1]==='windows'&&ui.$('.companion [aria-current=true]')?.dataset.a==='security:windows'"
            ),
        )
        ev("ui.$('.companion [aria-current=true]').focus()")
    size(1119, 810)
    check("D1.03 inline", ev("!ui.$('.companion')&&ui.stack.at(-1)?.[1]==='windows'"))
    check(
        "12B.03 focus heading when category removed",
        ev("ui.shadowRoot.activeElement===ui.$('#sheet h2')"),
    )
    size(1120, 810)
    ev("ui.hide()")
    check("12C.03 dismiss removes companion", ev("!ui.$('.companion')"))
    go("mainstay", "pick:mainstay")
    size(390, 844)
    check(
        "12B.01 one Entertainment",
        ev(
            "ui.stack.at(-1)?.[0]==='pick'&&ui.shadowRoot.querySelectorAll('.volume').length===1"
        ),
    )
    go("rooms")
    p.locator("#q").fill("room")
    ev("ui.$('#q').setSelectionRange(1,3)")
    size(844, 390)
    size(390, 844)
    check(
        "12B.04 query/cursor",
        ev(
            """()=>{const q=ui.$('#q'); return q.value==='room'&&q.selectionStart===1&&q.selectionEnd===3&&q===ui.shadowRoot.activeElement}"""
        ),
    )
    ev("ui.$('#q').blur()")
    go()
    first = ev("historyRows.length")
    for sel, route, dx, dy in [
        (".quick.light .big", "", 0, -45),
        (".volume input", "pick:mainstay", 48, 0),
        (".ribbon button", "lights:mainstay", 66, 0),
    ]:
        go("mainstay", route)
        b = p.locator(sel).first.bounding_box()
        x = b["x"] + b["width"] * 0.4
        y = b["y"] + b["height"] * 0.65
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x + dx, y + dy, steps=7)
        size(760, 800)
        p.mouse.up()
        wait_for_view(p)
        check(
            "12B.06 aborted " + sel,
            ev("historyRows.length") == first
            and ev("ui.stack.length") == int(bool(route)),
        )
        size(390, 844)
    go()
    p.mouse.move(110, 470)
    p.mouse.down()
    size(765, 710)
    wait(600)
    p.mouse.up()
    check(
        "12B.07 hold cancelled",
        ev("!ui.stack.length") and ev("historyRows.length") == first,
    )
    go("mainstay", "remote:mainstay")
    ev("ui.act('key:mainstay:apple:home')")
    size(390, 844)
    wait_for_view(p)
    check(
        "12B.07 no delayed Home",
        ev("historyRows.length") == first and ev("!ui.homeKey"),
    )
    go()
    # These are explicit WebView simulations, never evidence from a physical Android device.
    ev(
        """()=>{Object.defineProperty(navigator,'userAgent',{value:'Android 17'}); window.bottom=()=>Math.round(innerHeight-ui.$('#dock').getBoundingClientRect().bottom);ui.measureViewport(true)}"""
    )
    check("12D.02 conservative reserve", ev("window.bottom()>=60"))
    wait(280)
    check("12D.02 held across late browser report", ev("window.bottom()>=60"))
    ev(
        """()=>{ui.$('#app').style.setProperty('--platform-bottom','36px');Object.defineProperty(visualViewport,'height',{value:innerHeight-36,configurable:true});visualViewport.dispatchEvent(new Event('resize'))}"""
    )
    wait(760)
    check(
        "12D.01 pre-subtracted visual viewport",
        ev("window.bottom()") == 48,
        ev("window.bottom()"),
    )
    ev(
        """()=>{delete visualViewport.height; window.dispatchEvent(new Event('pageshow'))}"""
    )
    wait(770)
    check(
        "12D.03 full viewport + inset",
        ev("window.bottom()") == 48,
        ev("window.bottom()"),
    )
    check("browser exceptions", not errors, errors)
    p.close()
    return fails


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    failures = [run(b, Path(path)) for path in sys.argv[1:]]
    b.close()
assert failures and not any(failures), failures
