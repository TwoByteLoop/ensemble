"""Drive real touch events, including competing scroll, range and swipe handlers."""

from time import monotonic

from browser_helpers import OUT, PREVIEW, launch, sync_playwright

with sync_playwright() as p:
    b = launch(p)
    page = b.new_page(
        viewport={"width": 412, "height": 808}, is_mobile=True, has_touch=True
    )
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    client = page.context.new_cdp_session(page)
    page.goto(PREVIEW.as_uri())
    wait = page.wait_for_timeout
    wait(465)
    js = page.evaluate
    js(
        """()=>{window.events=[];for(let t of ['pointerdown','pointerup','pointercancel','touchstart','touchend','animationend','click'])ui.shadowRoot.addEventListener(t,e=>events.push([t,e.target.className+'',e.clientY??e.changedTouches?.[0]?.clientY,Math.round(performance.now())]));let v=ui.vertical.bind(ui);ui.vertical=(g,d)=>{events.push(['vertical',d,g.page,ui.page,g.sheet?.[0],ui.stack.at(-1)?.[0],g.up,g.down,!!ui.exit,Math.round(performance.now())]);v(g,d)}}"""
    )

    def wait_until(predicate, timeout_ms):
        """Poll externally without asking the page to evaluate a string under CSP."""
        deadline = monotonic() + timeout_ms / 1000
        while not js(predicate):
            if monotonic() >= deadline:
                diag()
                raise AssertionError(predicate)
            wait(25)

    def diag():
        print(
            js(
                """({events:events.slice(-10), sheet:ui.stack.at(-1)?.[0],
                    scrollTop:ui.$('#sheet .body')?.scrollTop,
                    exit:ui.exit?.playState, ms:Math.round(performance.now())})"""
            ),
            flush=True,
        )

    def swipe(x, y, dx, dy):
        for i in range(8):
            client.send(
                "Input.dispatchTouchEvent",
                {
                    "type": "touchStart" if i == 0 else "touchMove",
                    "touchPoints": [
                        {"x": round(x + i * dx / 7), "y": round(y + i * dy / 7)}
                    ],
                },
            )
            wait(14)
        client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        wait(355)
        if js("!!ui.exit"):
            diag()
            wait_until("!ui.exit", 1550)

    def check(k, kind=None):
        r = js("[ui.page,ui.stack.at(-1)?.[0]||null,ui.stack.length]")
        if r != [k, kind, int(bool(kind))]:
            diag()
            snap("gesture-failure")
        assert r == [k, kind, int(bool(kind))], (k, kind, r, errors)

    def snap(name):
        page.screenshot(path=str(OUT / (name + ".png")))

    def watch_sheet_scroll():
        """Arm before input so even a short native scroll is observed."""
        js("""() => {
            window.sheetScrollEnded = false;
            ui.$('#sheet .body').addEventListener('scrollend', () => {
                window.sheetScrollEnded = true;
            }, {once: true});
        }""")

    def at(sel, dy, *, verify_target=False):
        rect = page.locator(sel).last.bounding_box()
        assert rect, sel
        x = rect["x"] + rect["width"] * 0.56
        y = rect["y"] + rect["height"] * 0.5
        if verify_target:
            hit = js(
                """([sel, x, y]) => ui.shadowRoot.elementFromPoint(x, y) === ui.$(sel)""",
                [sel, round(x), round(y)],
            )
            if not hit:
                diag()
                raise AssertionError(("Swipe target obscured", sel, x, y))
        swipe(x, y, 0, dy)

    def tap(a):
        page.locator('[data-a="' + a + '"]:visible').last.tap(timeout=2500)
        wait(390)

    def list_check(k):
        assert js("ui.stack[0][1]") == k
        assert js('ui.$("#sheetTitle").innerText===ui.d.pages[ui.page].title')
        assert js("""()=>{let p=ui.d.pages[ui.page],areas=[p.area,...Object.values(p.lighting).map(x=>x.area)];
   let targets=Object.keys(ui.d.devices).filter(id=>areas.includes(ui.d.devices[id].area));
   let actual=Array.from(ui.$('#sheet').querySelectorAll('button[data-a^="dev:"]'),x=>x.dataset.a.slice(4));
   return targets.sort().join()===actual.sort().join()&&!!p.av===!!ui.$('#sheet [data-a^="pick:"],#sheet [data-a^="remote:"]')
   &&ui.$('.body').scrollWidth<=ui.$('.body').clientWidth+1
  }"""), k

    for i, k in enumerate(("atrium", "loft", "den", "studio")):
        check(k)
        swipe(216, 24, 2, 230)
        check(k, "nav")
        if i == 0:
            snap("scene-menu")
            swipe(181, 119, 5, 160)
            check(k, "nav")
            swipe(112, 340, 4, -193)
            check(k)
            swipe(177, 45, 2, 221)
            check(k, "nav")
        at("#sheet .grab", -170)
        check(k)
        if i == 0:
            swipe(244, 675, -26, -248)
        else:
            at("#dock", -175)
        check(k, "destination")
        list_check(k)
        snap("ctrl-" + k)
        if i == 0:
            swipe(33, 505, 0, -204)
            check(k, "destination")
            print("scroll", js("ui.$('.body').scrollTop"), flush=True)
            assert js("ui.$('.body').scrollTop") > 75
            snap("scrolled-controls")
            swipe(44, 390, 0, 108)
            check(k, "destination")
            js("ui.$('.body').scrollTop=0")
            wait(475)
            js(
                "ui.shadowRoot.addEventListener('pointercancel',()=>ui.sync(),{once:true})"
            )
            swipe(42, 309, 2, 190)
            check(k)
            at("#dock", -171)
            check(k, "destination")
            swipe(37, 505, 0, -212)
            check(k, "destination")
        at("#sheet .grab", 175)
        check(k)
        assert js("historyRows.length===0")
        print("pass", k, flush=True)
        swipe(323, 245, -212, 5)
    for k, kind in [("rooms", "active"), ("apps", "active"), ("security", "recent")]:
        check(k)
        at("#dock", -132)
        check(k, kind)
        at("#sheet .grab", 115)
        check(k)
        swipe(323, 245, -212, 5)
    check("atrium")
    for w, h in [(320, 568), (844, 390), (768, 1024), (390, 844)]:
        page.set_viewport_size({"width": w, "height": h})
        wait(350)
        swipe(w * 0.46, 19, 0, h * 0.36)
        check("atrium", "nav")
        at("#sheet .grab", -113)
        check("atrium")
        at("#dock", -131)
        check("atrium", "destination")
        list_check("atrium")
        snap("controls" + str(w))
        at("#sheet .sheetTop", 101)
        check("atrium")
        print("pass size", w, h, flush=True)
    assert js("historyRows.length===0")
    group = '#sheet input[data-range="mix:atrium"]'
    at("#dock", -180)
    check("atrium", "destination")
    before = js("ui.level('light.demo_arch')")
    # Momentum can move the slider offscreen again if we reset mid-scroll.
    watch_sheet_scroll()
    at(group, -152, verify_target=True)
    check("atrium", "destination")
    wait_until("window.sheetScrollEnded", 4000)
    assert js("ui.$('.body').scrollTop>50&&historyRows.length===0")
    watch_sheet_scroll()
    js("ui.$('.body').scrollTop=0")
    wait_until("window.sheetScrollEnded && ui.$('#sheet .body')?.scrollTop === 0", 2000)
    at(group, 125, verify_target=True)
    check("atrium")
    assert js("historyRows.length===0&&ui.level('light.demo_arch')") == before
    at('#scene input[data-range="mix:atrium"]', -180)
    check("atrium", "destination")
    assert js("historyRows.length===0&&ui.level('light.demo_arch')") == before
    box = page.locator(group).bounding_box()
    swipe(
        box["x"] + box["width"] * 0.63,
        box["y"] + box["height"] / 2,
        -box["width"] * 0.35,
        1,
    )
    check("atrium", "destination")
    assert js("historyRows.length===1&&ui.level('light.demo_arch')<40"), js(
        "historyRows"
    )
    at("#sheet .grab", 130)
    check("atrium")
    print(
        "pass vertical swipe on range, scroll, no unintended actions, intentional brightness adjustment"
    )
    tap("remote:atrium")
    check("atrium", "remote")

    def last(key):
        assert js("historyRows[0].item") == key, (key, js("historyRows[0].item"))

    pad = page.locator(".pad")
    pad.tap()
    wait(270)
    last("ok")
    for direction, dx, dy in [
        ("up", 0, -76),
        ("left", -90, 0),
        ("down", 0, 74),
        ("right", 92, 0),
    ]:
        rect = pad.bounding_box()
        x = rect["x"] + rect["width"] / 2
        y = rect["y"] + rect["height"] / 2
        before = js("historyRows.length")
        swipe(x, y, dx, dy)
        last(direction)
        check("atrium", "remote")
        assert js("historyRows.length") == before + 1
    print("pass touchpad select and 4 directions, no duplicate key or escaped swipe")
    for kind, xx in [("touchStart", x), ("touchMove", x + 60)]:
        client.send(
            "Input.dispatchTouchEvent",
            {"type": kind, "touchPoints": [{"x": round(xx), "y": round(y)}]},
        )
    wait(830)
    client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    wait(250)
    amount = js("historyRows.filter(x=>x.item==='right').length")
    assert 3 <= amount <= 5, amount
    wait(370)
    assert js("historyRows.filter(x=>x.item==='right').length") == amount
    tap("key:atrium:apple:back")
    last("back")
    tap("key:atrium:apple:home")
    last("home")
    home = page.locator("#sheet [aria-label=Home]")
    # Resolve the location once. A second locator actionability wait can
    # consume the 260 ms double-tap window on a busy renderer.
    bounds = home.bounding_box()
    assert bounds
    center = (bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2)
    before = js("historyRows.length")
    page.touchscreen.tap(*center)
    wait(40)
    page.touchscreen.tap(*center)
    wait_until("historyRows[0]?.item === 'switcher'", 2000)
    wait(310)
    last("switcher")
    assert js("historyRows.length") == before + 1
    assert page.locator('#sheet [aria-label="Play"]').count() == 1
    tap("key:atrium:apple:play")
    last("play")
    assert page.locator('#sheet [aria-label="Pause"]').count() == 1
    tap("key:atrium:apple:play")
    last("play")
    assert page.locator('#sheet [aria-label="Play"]').count() == 1
    tap("keyboard:atrium:apple")
    page.locator("#keys").fill("sea turtles")
    tap("send:atrium:apple")
    last("keyboard")
    assert js("!JSON.stringify(historyRows).includes('sea turtles')")
    check("atrium", "remote")
    print(
        "pass held repeat, release, back, Home, double Home, playback, keyboard and history privacy"
    )
    tap("pick:atrium")
    assert js("ui.stack.map(a=>a[0]).join()==='remote,pick'")
    tap("back")
    check("atrium", "remote")
    tap("sources:atrium")
    tap("back")
    check("atrium", "remote")
    at("#sheet .grab", 124)
    check("atrium")
    page.locator("#dock [data-a=home]").evaluate("e=>e.focus()")
    page.keyboard.press("ArrowDown")
    wait(320)
    check("atrium", "nav")
    page.keyboard.press("ArrowUp")
    wait(335)
    check("atrium")
    js('ui.go("atrium")')
    wait(450)
    tap("pick:atrium")
    page.locator('[data-a="start:atrium:youtube"]').last.tap()
    wait(115)
    page.locator('#dock [data-a="go:apps"]').tap()
    wait(910)
    check("apps")
    print(
        "pass keyboard navigation, return levels and navigation during startup", errors
    )
    assert not errors
    b.close()
