"""Exercise scene continuity and privacy with simulated HA changes and real motion."""

import sys
from pathlib import Path

from browser_helpers import launch, sync_playwright


def verify(browser, file):
    """Check page changes with real animation and with reduced motion."""
    page = browser.new_page(
        viewport={"width": 390, "height": 844},
        has_touch=True,
        is_mobile=True,
        reduced_motion="no-preference",
        offline=True,
    )
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(4500)
    page.goto(file.resolve().as_uri())
    page.wait_for_function("()=>ui.d && ui.neighbors?.length===2")
    ev = page.evaluate
    ev("document.fonts.ready")
    first, second, third = ev("ui.d.order.slice(0,3)")
    mouse = page.mouse

    def rest():
        """Wait for any pending swipe or transition to finish."""
        page.wait_for_function(
            """()=>!ui.g&&!ui.touch&&!ui.settling&&!ui.update&&
            ui.$('#scene').children.length===1&&!ui.$('.slide').inert"""
        )

    def start():
        """Begin a reproducible drag from the same horizontal position."""
        mouse.move(305, 360)
        mouse.down()
        mouse.move(100, 360)

    ev("""()=>{
        const stage = ui.stage.bind(ui);
        window.check = { renders: 0, active: ui.$('.slide'), next: ui.neighbors[1].el,
          prev: ui.neighbors[0].el, dock: ui.$('#dock').getBoundingClientRect().toJSON() };
        ui.stage = key => { check.renders++; return stage(key) };
        // Capture the release synchronously, before the next animation frame
        // is free to prepare the following neighbor on fast or busy CI hosts.
        ui.shadowRoot.addEventListener('pointerup',()=>{
          check.promoted=ui.page===ui.d.order[1] && !!ui.settling &&
            ui.$('.slide')===check.next && !check.next.inert && !check.next.hasAttribute('aria-hidden') &&
            check.renders===0 && !ui.$('h1').textContent.includes('Refreshed')
        }, {once:true})
    }""")
    assert ev("!check.prev.isConnected&&!check.next.isConnected")
    # Cross the origin twice. Both directions must use the original preview DOM.
    mouse.move(195, 360)
    mouse.down()
    for x in [105, 290, 34]:
        mouse.move(x, 360)
        assert ev("""()=>{
          const cards=ui.$('#scene').children;
          return cards.length===3 && cards[0]===check.active && !cards[0].inert &&
            [check.prev,check.next].every(el=>el.isConnected&&el.inert&&el.ariaHidden==="true") &&
            JSON.stringify(ui.$('#dock').getBoundingClientRect().toJSON())===JSON.stringify(check.dock)
        }""")
    # Request an HA update while the pointer is down. It must stay queued until
    # after the transition, then render the latest snapshot.
    ev("""()=>{ui.d.pages[ui.d.order[1]].title="Refreshed scene";ui.queue()}""")
    page.wait_for_function("()=>ui.needsPaint")
    mouse.up()
    assert ev("check.promoted")
    rest()
    assert ev("ui.$('h1').textContent") == "Refreshed scene"
    print(file.name, "PASS prebuilt slides, reversal, promotion, deferred refresh")

    ev("ui.go(ui.d.home)")
    rest()
    # A second swipe can start before the first animations end.
    start()
    mouse.up()
    assert ev("ui.page") == second
    start()
    mouse.up()
    rest()
    assert ev("ui.page") == third
    assert ev("ui.$('h1').textContent === ui.d.pages[ui.page].title")
    assert ev("!historyRows.length && !ui.stack.length")
    print(file.name, "PASS consecutive commits without an unintended command")

    # A new order or rights projection invalidates previews before release.
    ev("ui.go(ui.d.home)")
    rest()
    start()
    ev("""async()=>{
        window.removed=ui.neighbors[1].el;
        const order=d.order;d.order=[order[0],order[2]];
        await ui.sync();
    }""")
    assert ev("!ui.g&&!ui.touch&&!removed.isConnected")
    mouse.up()
    rest()
    assert ev("ui.page") == first
    assert ev("ui.neighbors.every(n=>n.key===ui.d.order[1] && n.el!==removed)")
    start()
    mouse.up()
    rest()
    assert ev("ui.page") == third
    ev("async()=>{d.order=[ui.page];await ui.sync()}")
    rest()
    start()
    mouse.up()
    assert ev("!ui.neighbors&&!ui.settling&&ui.page===ui.d.order[0]")
    print(file.name, "PASS revoked destination, two pages and single-page order")

    page.reload()
    page.wait_for_function("()=>ui.neighbors?.length===2")
    page.emulate_media(reduced_motion="reduce")
    ev("ui.go(ui.d.home);ui.paint()")
    start()
    mouse.up()
    assert ev("ui.page===ui.d.order[1]&&!ui.settling&&!ui.neighbors")
    assert not errors, errors
    page.close()
    print(file.name, "PASS reduced motion and no browser errors")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        chromium = launch(playwright)
        for arg in sys.argv[1:] or [Path(__file__).parents[1] / "docs/index.html"]:
            verify(chromium, Path(arg))
        chromium.close()
