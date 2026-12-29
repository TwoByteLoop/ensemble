"""Input ownership and page travel on the offline card, with motion enabled."""

import sys
from pathlib import Path

from browser_helpers import launch, sync_playwright, wait_for_view


def verify(browser, path):
    """Track which control owns a drag as the dashboard moves."""
    print(Path(path).name, flush=True)
    p = browser.new_page(
        viewport={"width": 390, "height": 844},
        has_touch=True,
        is_mobile=True,
        reduced_motion="no-preference",
    )
    p.set_default_timeout(4000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.goto(Path(path).resolve().as_uri())
    p.wait_for_function('()=>typeof ui!=="undefined"&&ui.d&&ui.$(".quick.light")')
    ev, wait = p.evaluate, p.wait_for_timeout
    client = p.context.new_cdp_session(p)
    ev("document.fonts.ready")
    ev("""()=>{window.captured=[];window.motionLog=[];
    const measure=ui.sampleSlide.bind(ui);
    ui.sampleSlide=(g,dx,t)=>{const v=measure(g,dx,t);motionLog.push([dx,t,v]);return v};const send=ui.service.bind(ui);
        ui.service=(...a)=>{captured.push(a);return send(...a)};
        window.verifyTime=(w,t)=>{const el={width:390,downTime:0};let z;
          for(const [v,i] of w)z=ui.sampleSlide(el,-390*v,i);
          return z.speed;
        }}""")
    wait_for_view(p)

    def go(key="mainstay", a=None):
        """Open the requested starting page and optional sheet."""
        ev("async([k,a])=>{ui.hide();ui.go(k);if(a)await ui.act(a)}", [key, a])
        wait_for_view(p)

    def pos(selector, portion=0.5):
        """Translate a fractional control position into a point on screen."""
        box = p.locator(selector).first.bounding_box()
        assert box, selector
        return round(box["x"] + portion * box["width"]), round(
            box["y"] + 0.5 * box["height"]
        )

    def move(x, y, mode="touchMove"):
        """Send one touch event at the specified coordinates."""
        client.send(
            "Input.dispatchTouchEvent",
            {"type": mode, "touchPoints": [{"x": x, "y": y}]},
        )

    def up():
        """End the current touch sequence."""
        client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        wait_for_view(p)

    def drag(x, y, dx, dy=0, n=5):
        """Move a simulated finger along the requested path."""
        move(x, y, "touchStart")
        for i in range(1, n + 1):
            move(round(x + dx * i / n), round(y + dy * i / n))
        up()

    # Use real touch, not a history-row count, to catch a single leaked call.
    for kind in ["pick", "remote"]:
        go(a=kind + ":mainstay")
        x, y = pos(".volume input", 0.87)
        old = ev("ui.$('.volume input').value")
        drag(x, y, -3, 76)
        assert ev(
            "[ui.stack.at(-1)?.[0],ui.$('.volume input')?.value,captured.length]"
        ) == [kind, old, 0], ev(
            "[ui.stack.at(-1)?.[0],ui.$('.volume input')?.value,captured]"
        )
    print(
        "PASS off-thumb vertical slider movement restores the level, no service, no dismissal"
    )
    go()
    x, y = pos(".pager .position", 0.9)
    p.touchscreen.tap(x, y)
    wait(120)
    assert ev("ui.page===ui.d.home && !ui.stack.length")
    for selector, delta in [
        (".pager .position", -158),
        (".ent .tools button", -158),
        (".quick.light .big", 155),
    ]:
        go()
        start = ev("ui.$('#dock').getBoundingClientRect().top")
        x, y = pos(selector, 0.55)
        move(x, y, "touchStart")
        move(x + int(delta / 2), y)
        # CDP can acknowledge the move before Chromium delivers pointermove.
        # A stationary hold or the wrong axis must still fail.
        p.wait_for_function("()=>ui.g?.axis==='x' && !!ui.g.slide")
        assert ev(
            """y=>ui.g?.slide && Math.abs(ui.g.slide.getBoundingClientRect().x)>45 &&
                     ui.$('#dock').getBoundingClientRect().top===y && !ui.stack.length""",
            start,
        ), (selector, ev("[ui.g?.axis,ui.page,ui.g?.el?.className]"))
        move(x + delta, y)
        up()
        assert ev("ui.page") == ev(
            "ui.d.order.at(-1)" if delta > 0 else "ui.d.order[1]"
        ), (selector, ev("ui.page"))
        assert ev(
            "!ui.stack.length && !captured.length && ui.$('#scene').children.length===1"
        )
    print(
        "PASS dots read-only, finger tracking over indicators, Entertainment and Lights, stationary dock"
    )
    go()
    for target in [0.29, 0.31]:
        move(272, 360, "touchStart")
        move(round(272 - 390 * target), 360)
        wait(280)
        up()
        assert ev("ui.page===ui.d.home") == (target < 0.30)
    go()
    m = p.mouse
    # Sample the animation on release, before a slow round trip can miss it.
    start = ev("""() => {
      window.reversalDurations = [];
      ui.shadowRoot.addEventListener('pointerup', () => {
        reversalDurations = ui.$('#scene').lastElementChild.getAnimations()
          .map(a => a.effect.getTiming().duration);
      }, {once:true});
      return Date.now() / 1000 - 0.140;
    }""")
    # The input is a fast 61 px reversal over 95 ms. Preserve those event
    # timestamps even if CDP takes longer to deliver the stroke on a busy host.
    for kind, x, ms in [
        ("mousePressed", 309, 0),
        ("mouseMoved", 83, 16),
        ("mouseMoved", 144, 111),
        ("mouseReleased", 144, 127),
    ]:
        client.send(
            "Input.dispatchMouseEvent",
            {
                "type": kind,
                "x": x,
                "y": 357,
                "button": "left",
                "buttons": 0 if kind == "mouseReleased" else 1,
                "timestamp": start + ms / 1000,
            },
        )
    assert ev("motionLog.at(-1)[2].speed <= -0.62"), ev("motionLog.slice(-3)")
    assert ev("reversalDurations.some(ms=>ms>=135 && ms<=269)"), ev("reversalDurations")
    wait_for_view(p)
    assert ev("ui.page===ui.d.home && !captured.length"), ev(
        "[ui.page,captured,motionLog.slice(-4)]"
    )
    assert ev("verifyTime([[.11,105],[.11,112]])>=.78")
    assert ev("verifyTime([[.14,320],[.14,410]])<.78")
    print(
        "PASS 29/31 percent held release, sampled flick, fast reversal beyond threshold, bounded settle"
    )
    x, y = pos(".quick.light .big", 0.55)
    m.move(x, y)
    m.down()
    m.move(x + 30, y)
    wait(590)
    m.up()
    wait_for_view(p)
    assert ev("!ui.stack.length && !captured.length && ui.page===ui.d.home")
    for sign in [-1, 1]:
        m.move(170, 348)
        m.down()
        m.move(170, 348 + sign * 29, steps=3)
        wait(45)
        assert ev(
            """()=>ui.$('#veil').inert && !ui.$('#veil').hidden && ui.$('#sheet').style.transform.includes('translateY') && !ui.stack.length"""
        )
        m.up()
        p.wait_for_function("()=>ui.$('#veil').hidden")
        assert ev("ui.$('#veil').hidden && !ui.stack.length && !captured.length")
    print(
        "PASS interrupted hold, both partial sheet directions follow then retract without commands"
    )
    go("rooms")
    p.locator("#q").fill("k")
    x, y = pos(".finder", 0.025)
    drag(x, y, 158)
    assert ev("ui.page===ui.d.order[ui.d.order.indexOf('rooms')-1]"), ev(
        "[ui.page,ui.query]"
    )
    go("rooms")
    x, y = pos('[data-a="zone:1"]')
    drag(x, y, 158)
    assert ev("ui.page!== 'rooms' && !ui.floor && !captured.length"), ev(
        "[ui.page,ui.floor]"
    )
    print("PASS All Rooms search margin and floor filter drags consume taps")
    assert not errors, errors
    p.close()


with sync_playwright() as pw:
    b = launch(pw)
    for f in sys.argv[1:]:
        verify(b, f)
    b.close()
