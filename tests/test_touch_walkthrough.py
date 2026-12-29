"""Walk through all six approved views using touch with no application-state injection."""

import os
import sys
from pathlib import Path

from browser_helpers import double_tap, wait_for_view
from playwright.sync_api import sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        executable_path=os.environ.get("CHROMIUM_PATH")
    )
    for path in map(Path, sys.argv[1:]):
        p = browser.new_page(
            viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True
        )
        p.set_default_timeout(4600)
        client = p.context.new_cdp_session(p)
        network = []
        errors = []
        p.on("pageerror", lambda e, errors=errors: errors.append(str(e)))
        p.on(
            "request",
            lambda req, network=network: (
                network.append(req.url)
                if req.url.startswith(("http:", "https:"))
                else None
            ),
        )
        p.on("websocket", lambda socket, network=network: network.append(socket.url))
        p.route("http://**/*", lambda r: r.abort())
        p.route("https://**/*", lambda r: r.abort())
        p.goto(path.resolve().as_uri())
        p.wait_for_function('()=>typeof ui!=="undefined"&&ui.d?.pages')
        p.evaluate("document.fonts.ready")
        wait_for_view(p)

        def tap(q, p=p):
            """Activate the matching control with a touch event."""
            p.locator(q).first.tap()
            wait_for_view(p)

        def hold(q, p=p, client=client):
            """Keep the pointer down long enough to reach the alternate action."""
            btn = p.locator(q).first
            btn.scroll_into_view_if_needed()
            r = btn.bounding_box()
            # Browser rectangles start at their upper left corner. Add half the width and height
            # to tap the middle of the button.
            # Schedule press and release in the browser. A round trip through
            # the runner between them can turn a 680 ms hold into a second action.
            client.send(
                "Input.synthesizeTapGesture",
                {
                    "x": r["x"] + r["width"] / 2,
                    "y": r["y"] + r["height"] / 2,
                    "gestureSourceType": "touch",
                    "duration": 680,
                    "tapCount": 1,
                },
            )
            wait_for_view(p, panel="nav")

        def capture(name, q, p=p, path=path):
            """Wait for the target view before saving its local screenshot."""
            p.locator(q).first.wait_for()
            wait_for_view(p)
            if out := os.environ.get("CAPTURE_DIR"):
                tag = path.stem.removesuffix("-PRIVATE").split("-")[-1]
                p.screenshot(path=Path(out) / f"{tag}-390x844-{name}.png")
            print("PASS", path.name, name, flush=True)

        capture("playing", ".ent.on .power")
        tap(".ent .power")
        p.wait_for_function(
            "()=>ui.$('.ent-title')?.innerText.includes('Choose an app')"
        )
        capture("idle", ".ent.idle .ent-title")
        tap(".ent.idle .ent-title")
        tap('[data-a="start:mainstay:youtube"]')
        p.wait_for_function("()=>!!ui.$('.ent.on')")
        wait_for_view(p, panel="remote")
        tap("#sheet [data-a=dismiss]")
        wait_for_view(p, panel="")
        assert p.evaluate("()=>ui.page==='mainstay'&&!ui.stack.length")
        before = p.evaluate("historyRows.length")
        double_tap(p, p.locator(".quick.light .big").first)
        capture("lights", "#sheet[data-panel=lights] .disclose[aria-expanded=false]")
        tap("#sheet .zone-row .disclose")
        capture("lights-open", "#sheet .zone-row + .list .device")
        p.touchscreen.tap(3, 120)
        wait_for_view(p, panel="")
        assert p.evaluate("ui.stack.length") == 0
        assert before == p.evaluate("historyRows.length")
        hold("#dock [data-a=home]")
        capture("nav", "#sheet[data-panel=nav] .jump-utility")
        assert p.evaluate("ui.$('#sheet').getBoundingClientRect().bottom < 650")
        p.touchscreen.tap(195, 650)
        wait_for_view(p, panel="")
        assert p.evaluate("ui.stack.length") == 0
        hold("#dock [data-a=home]")
        tap('#sheet [data-a="go:rooms"]')
        tap('[data-a="room:living_room"]')
        capture("room", "#sheet[data-panel=room] .zone-row")
        tap("#sheet .zone-row .disclose")
        capture("room-open", "#sheet .zone-row + .list")
        assert not network and not errors, (network, errors)
        assert before == p.evaluate("historyRows.length")
        print("PASS no accidental device request or network traffic", flush=True)
        p.close()
    browser.close()
