"""Drive real touch events, including competing scroll, range and swipe handlers."""

from time import monotonic

from browser_helpers import OUT, PREVIEW, launch, sync_playwright, wait_for_view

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
    page.locator("#scene .slide").first.wait_for()
    page.evaluate("() => document.fonts.ready")
    js = page.evaluate
    first, second, third, fourth = js("ui.d.order.slice(0,4)")
    # Observe input at the card boundary. A touch can reach the intended control
    # without producing a click, or a click can be delivered twice.
    js("""() => {
        window.events = [];
        window.actions = [];
        const act = ui.act.bind(ui);
        ui.act = (action, ...args) => {
            actions.push(action);
            return act(action, ...args);
        };
        for (const type of ["pointerdown", "pointerup", "pointercancel",
                            "touchstart", "touchend", "animationend", "click"]) {
            ui.shadowRoot.addEventListener(type, event => events.push([
                type, event.target.closest("button")?.dataset.a || event.target.className + "",
                event.clientY ?? event.changedTouches?.[0]?.clientY,
                Math.round(performance.now())
            ]));
        }
    }""")

    def wait_until(predicate, timeout_ms):
        """Poll externally without asking the page to evaluate a string under CSP."""
        deadline = monotonic() + timeout_ms / 1000
        while not js(predicate):
            if monotonic() >= deadline:
                diag()
                raise AssertionError(predicate)
            wait(25)

    def diag():
        """Print the relevant gesture state when a browser expectation fails."""
        print(
            js(
                """({events:events.slice(-10), actions:actions.slice(-4),
                    page:ui.page, sheet:ui.stack.at(-1)?.[0],
                    scrollTop:ui.$('#sheet .body')?.scrollTop,
                    exit:ui.exit?.playState, ms:Math.round(performance.now())})"""
            ),
            flush=True,
        )

    def swipe(x, y, dx, dy, *, fast=False):
        """Send a sequence of pointer positions between two points."""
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
            wait(5 if fast else 14)
        client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        # Test rapid follow-up input while also allowing slower renderers to
        # complete dismissal. Never retry a missed tap or issue a second action.
        wait(230 if fast else 355)
        wait_until("!ui.exit", 2000)

    def check(k, kind=None):
        """Compare the current page and top sheet with the expected destination."""
        r = js("[ui.page,ui.stack.at(-1)?.[0]||null,ui.stack.length]")
        if r != [k, kind, int(bool(kind))]:
            diag()
            snap("gesture-failure")
        assert r == [k, kind, int(bool(kind))], (k, kind, r, errors)

    def snap(name):
        """Capture the browser view in the local evidence directory."""
        page.screenshot(path=str(OUT / (name + ".png")))

    def watch_sheet_scroll():
        """Arm before input so even a short native scroll is observed."""
        js("""() => {
            window.sheetScrollEnded = false;
            ui.$('#sheet .body').addEventListener('scrollend', () => {
                window.sheetScrollEnded = true;
            }, {once: true});
        }""")

    def at(sel, dy, *, verify_target=False, fast=False):
        """Convert a location within a control into viewport coordinates."""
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
        swipe(x, y, 0, dy, fast=fast)

    def tap(a):
        """Tap the control identified by the card action."""
        page.locator('[data-a="' + a + '"]:visible').last.tap(timeout=2500)
        wait(390)

    def single_tap(scope, action, target, panel=None):
        """One actual touch must deliver exactly one intended action."""
        start, commands = js("[actions.length, historyRows.length]")
        page.locator(f'{scope} button[data-a="{action}"]:visible').last.tap(
            timeout=3000
        )
        wait(350)
        check(target, panel)
        sent = js("start => actions.slice(start)", start)
        assert sent == [action], (action, sent)
        assert js("historyRows.length") == commands

    def list_check(k):
        """Verify that scrolling preserved the expected list."""
        assert js("ui.stack[0][1]") == k
        assert js('ui.$("#sheetTitle").innerText===ui.d.pages[ui.page].title')
        js(
            "(async ui=>{for(const b of ui.shadowRoot.querySelectorAll('#sheet .disclose[aria-expanded=false]'))await ui.act(b.dataset.a)})(ui)"
        )
        assert js("""()=>{let p=ui.d.pages[ui.page],areas=[p.area,...Object.values(p.lighting).map(x=>x.area)];
   let targets=Object.keys(ui.d.devices).filter(id=>areas.includes(ui.d.devices[id].area)&&(!p.custom_zones||ui.d.devices[id].kind==="light"||p.fan===id));
   let actual=Array.from(ui.$('#sheet').querySelectorAll('button[data-a^="dev:"]'),x=>x.dataset.a.slice(4));
   return targets.sort().join()===actual.sort().join()&&!!p.av===!!ui.$('#sheet [data-a^="pick:"],#sheet [data-a^="remote:"]')
   &&ui.$('.body').scrollWidth<=ui.$('.body').clientWidth+1
  }"""), k

    for i, k in enumerate((first, second, third, fourth)):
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
            watch_sheet_scroll()
            swipe(33, 505, 0, -204)
            wait_until("window.sheetScrollEnded", 4000)
            check(k, "destination")
            print("scroll", js("ui.$('.body').scrollTop"), flush=True)
            assert js("ui.$('.body').scrollTop") > 75
            snap("scrolled-controls")
            watch_sheet_scroll()
            swipe(44, 390, 0, 108)
            check(k, "destination")
            wait_until("window.sheetScrollEnded", 4000)
            if js("ui.$('#sheet .body').scrollTop !== 0"):
                watch_sheet_scroll()
                js("ui.$('#sheet .body').scrollTop=0")
                wait_until("window.sheetScrollEnded", 2000)
            assert js("ui.$('#sheet .body').scrollTop === 0")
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
        swipe(323, 112, -212, 5)
    check(first)
    for w, h in [(320, 568), (844, 390), (768, 1024), (390, 844)]:
        page.set_viewport_size({"width": w, "height": h})
        wait_for_view(page)
        swipe(w * 0.46, 19, 0, h * 0.36)
        check(first, "nav")
        at("#sheet .grab", -113)
        check(first)
        at("#dock", -131)
        check(first, "destination")
        list_check(first)
        snap("controls" + str(w))
        at("#sheet .sheetTop", 101)
        check(first)
        print("pass size", w, h, flush=True)
    assert js("historyRows.length===0")
    # Scope to the menu so the duplicate dock and pager buttons cannot
    # accidentally satisfy this test. Use a fast swipe on a real touch surface.
    for target in ("rooms", "apps", "security", second):
        swipe(216, 24, 2, 230, fast=True)
        check(first, "nav")
        single_tap("#sheet", "go:" + target, target)
        js("ui.go(ui.d.home)")
        check(first)
    print("pass first tap after quick navigation, no duplicate actions")
    group = f'#sheet .ribbon:has(input[data-range="mix:{first}"]) .group-toggle'
    at("#dock", -180)
    check(first, "destination")
    before = js("ui.level(Object.keys(ui.d.pages[ui.d.home].lighting)[0])")
    # Expanded zones provide real content below the fold even on short lists.
    js("""async()=>{for(const b of ui.shadowRoot.querySelectorAll('#sheet .disclose[aria-expanded=false]'))await ui.act(b.dataset.a);
        ui.$('.body').scrollTop=0}""")
    wait_for_view(page)
    # Momentum can move the slider offscreen again if we reset mid-scroll.
    watch_sheet_scroll()
    at(group, -152, verify_target=True)
    check(first, "destination")
    wait_until("window.sheetScrollEnded", 4000)
    assert js("ui.$('.body').scrollTop>50&&historyRows.length===0")
    watch_sheet_scroll()
    js("ui.$('.body').scrollTop=0")
    wait_until("window.sheetScrollEnded && ui.$('#sheet .body')?.scrollTop === 0", 2000)
    at(group, 125, verify_target=True)
    check(first)
    assert (
        js(
            "historyRows.length===0&&ui.level(Object.keys(ui.d.pages[ui.d.home].lighting)[0])"
        )
        == before
    )
    at("#dock", -180)
    check(first, "destination")
    assert (
        js(
            "historyRows.length===0&&ui.level(Object.keys(ui.d.pages[ui.d.home].lighting)[0])"
        )
        == before
    )
    box = page.locator(group).bounding_box()
    swipe(
        box["x"] + box["width"] * 0.63,
        box["y"] + box["height"] / 2,
        -box["width"] * 0.35,
        1,
    )
    check(first, "destination")
    assert js(
        "historyRows.length===1&&ui.level(Object.keys(ui.d.pages[ui.d.home].lighting)[0])<40"
    ), js("historyRows")
    at("#sheet .grab", 130, fast=True)
    check(first)
    print(
        "pass vertical swipe on range, scroll, no unintended actions, intentional brightness adjustment"
    )
    single_tap("#scene .ent", f"remote:{first}", first, "remote")

    def last(key):
        """Compare the newest simulated command with the expected button."""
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
        check(first, "remote")
        assert js("historyRows.length") == before + 1
    print("pass touchpad select and 4 directions, no duplicate key or escaped swipe")
    # The previous right swipe must not count as a repeat. Measure only the
    # commands generated during this hold and check that release stops them.
    previous = js("historyRows.filter(x=>x.item==='right').length")
    for kind, xx in [("touchStart", x), ("touchMove", x + 60)]:
        client.send(
            "Input.dispatchTouchEvent",
            {"type": kind, "touchPoints": [{"x": round(xx), "y": round(y)}]},
        )
    wait_until(
        f"historyRows.filter(x=>x.item==='right').length >= {previous + 2}", 2000
    )
    client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    wait(250)
    amount = js("historyRows.filter(x=>x.item==='right').length")
    assert 2 <= amount - previous <= 4, (amount, previous)
    wait(370)
    assert js("historyRows.filter(x=>x.item==='right').length") == amount
    tap(f"key:{first}:apple:back")
    last("back")
    tap(f"key:{first}:apple:home")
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
    tap(f"key:{first}:apple:play")
    last("play")
    assert page.locator('#sheet [aria-label="Pause"]').count() == 1
    tap(f"key:{first}:apple:play")
    last("play")
    assert page.locator('#sheet [aria-label="Play"]').count() == 1
    tap(f"keyboard:{first}:apple")
    page.locator("#keys").fill("sea turtles")
    tap(f"send:{first}:apple")
    last("keyboard")
    assert js("!JSON.stringify(historyRows).includes('sea turtles')")
    check(first, "remote")
    print(
        "pass held repeat, release, back, Home, double Home, playback, keyboard and history privacy"
    )
    tap(f"pick:{first}")
    assert js("ui.stack.map(a=>a[0]).join()==='remote,pick'")
    tap("back")
    check(first, "remote")
    tap(f"sources:{first}")
    tap("back")
    check(first, "remote")
    at("#sheet .grab", 124)
    check(first)
    page.locator("#dock [data-a=home]").evaluate("e=>e.focus()")
    page.keyboard.press("ArrowDown")
    wait_for_view(page, panel="nav")
    check(first, "nav")
    page.keyboard.press("ArrowUp")
    wait_for_view(page, panel="")
    check(first)
    js("ui.go(ui.d.home)")
    wait_for_view(page, panel="")
    tap(f"pick:{first}")
    page.locator(f'[data-a="start:{first}:youtube"]').last.tap()
    wait_until("!!ui.starting[ui.d.home]", 1500)
    page.locator('#dock [data-a="go:apps"]').tap()
    wait_until(
        "!ui.starting[ui.d.home] && !ui.d.pending[ui.d.home] && !ui.busy && !ui.update",
        4000,
    )
    check("apps")
    print(
        "pass keyboard navigation, return levels and navigation during startup", errors
    )
    assert not errors
    b.close()
