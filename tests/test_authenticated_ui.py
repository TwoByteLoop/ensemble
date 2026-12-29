"""Check two authenticated loopback clients and compare the real card with the demo."""

import json
import sys

from browser_helpers import OUT, PREVIEW, VERSION, launch, wait_for_view
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    b = launch(p)
    context = b.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    token, guest = map(json.dumps, json.load(sys.stdin))
    page = context.new_page()
    exceptions = []
    page.on("pageerror", lambda error: exceptions.append(str(error)))
    page.on(
        "console",
        lambda msg: (
            print("App", msg.text[:140])
            if msg.type == "error" and "token" not in msg.text.lower()
            else None
        ),
    )
    page.add_init_script(
        "localStorage.setItem('hassTokens'," + json.dumps(token) + ");"
    )

    def listen(ws):
        """Match outgoing WebSocket requests with the responses from local HA."""
        requests = {}

        def send(raw):
            """Remember the ID and contents of an outgoing test request."""
            x = json.loads(raw)
            if "id" in x:
                requests[x["id"]] = x["type"]

        def receive(raw):
            """Look up the matching request when a response arrives."""
            x = json.loads(raw)
            for y in x if isinstance(x, list) else [x]:
                if y.get("error"):
                    print(
                        "WS ERROR",
                        requests.get(y.get("id")),
                        str(y["error"])[:120],
                        flush=True,
                    )

        ws.on("framesent", send)
        ws.on("framereceived", receive)

    page.on("websocket", listen)
    page.add_init_script(
        "window.addEventListener('unhandledrejection',e=>console.error(e.reason?.message||e.reason?.code||'unknown'))"
    )
    page.goto("http://127.0.0.1:18223/dashboard-ensemble/home")
    # On a cold start HA can keep a splash screen above the mounted card.
    # Wait for an actual touch target so the first swipe cannot hit that overlay.
    page.set_default_timeout(15000)
    card = page.locator("ensemble-card").first
    first_control = card.locator(".quick.light .big").first
    confirm = page.get_by_role("button", name="Confirm", exact=True).last
    first_control.or_(confirm).first.wait_for(timeout=30000)
    if confirm.is_visible():
        confirm.click()
    first_control.wait_for()
    card.locator("#head").first.click(trial=True)

    def wait_for_card(condition, target=card):
        """A service may finish before HA delivers the resulting state to a client."""
        target.page.wait_for_function(
            condition, arg=target.element_handle(), timeout=6000, polling=75
        )

    wait_for_card("c => Object.keys(c.urls).length === 7")
    print("View opened", page.url.split("?")[0])
    print("Custom card", page.evaluate('!!customElements.get("ensemble-card")'))
    page.screenshot(path=str(OUT / "installed-room.png"))
    print(
        "HA WebView",
        card.evaluate(
            "c=>[c.d.pages.atrium.complete,c.d.admin,Object.keys(c.urls).length,c.getBoundingClientRect().top,c.getBoundingClientRect().bottom]"
        ),
    )
    assert card.evaluate(
        "c=>c.d.pages.atrium.complete&&c.d.admin&&Object.keys(c.urls).length===7"
    )
    client = page.context.new_cdp_session(page)

    def swipe(sel, dy, want):
        """Drag across the selected part of the installed card."""
        box = card.locator(sel).last.bounding_box()
        x = round(box["x"] + box["width"] * 0.43)
        y = round(box["y"] + box["height"] * 0.5)
        for j in range(8):
            client.send(
                "Input.dispatchTouchEvent",
                {
                    "type": "touchStart" if j == 0 else "touchMove",
                    "touchPoints": [{"x": x, "y": round(y + dy * j / 7)}],
                },
            )
            page.wait_for_timeout(14)
        client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        wait_for_view(page, card=card, panel=want or "")
        actual = card.evaluate("c=>[c.page,c.stack.at(-1)?.[0]||null]")
        assert actual == ["atrium", want], actual

    swipe("#head", 210, "nav")
    swipe("#sheet .grab", -200, None)
    # A touch on a menu item must work on the first try inside HA as well.
    swipe("#head", 210, "nav")
    card.locator('#sheet [data-a="go:apps"]').tap()
    wait_for_card("c => c.page === 'apps' && !c.stack.length")
    card.locator('#dock [data-a="home"]').tap()
    wait_for_card("c => c.page === 'atrium' && !c.stack.length")
    print("pass signed-in single tap after menu swipe")
    swipe("#dock", -201, "destination")
    assert card.evaluate("c=>c.d.version") == VERSION
    card.evaluate(
        "async ui=>{for(const b of ui.shadowRoot.querySelectorAll('#sheet .disclose[aria-expanded=false]'))await ui.act(b.dataset.a)}"
    )
    assert card.evaluate("""c=>c.d.pages.atrium.areas.join()==='atrium,galley'
  &&c.$('#sheet [data-a="dev:light.demo_arch"]')
  &&c.$('#sheet [data-a="dev:fan.demo_atrium"]')
  &&!c.$('#sheet [data-a="dev:light.demo_lobby"]')""")
    assert card.evaluate("""c=>[1,2].every(n=>{
       const id='light.demo_relay_'+n;
       return c.d.devices[id].on_off_only && !c.d.devices[id].dim &&
        c.$('#sheet [data-a="dev:'+id+'"]') && !c.$('#sheet [data-range="device:'+id+'"]');
    }) && c.d.occupancy['@occupancy/galley']==='off' && c.d.pages.security.groups.occupancy.length===4""")
    print(
        "pass signed-in counter switches despite brightness and live room aggregation"
    )
    page.screenshot(path=str(OUT / "installed-scene.png"))
    swipe("#sheet .grab", 174, None)
    swipe("#dock", -210, "destination")
    card.evaluate(
        """c=>c.shadowRoot.addEventListener('pointercancel',()=>c.sync(),{once:true})"""
    )
    swipe("#sheet .body", 155, None)
    print("pass signed-in HA directional gestures, room scope and mid-swipe refresh")

    def tap(a):
        """Tap a button using its action ID inside the real dashboard."""
        card.locator('[data-a="' + a + '"]:visible').last.click()
        wait_for_view(page, card=card)

    # A stationary hold previews brightness. Double-tap opens the menu.
    def history():
        """Ask the local integration for the most recent execution records."""
        return card.evaluate("c=>c.h.callWS({type:'ensemble/history'})")

    before = history()
    first_control.tap(trial=True)
    box = first_control.bounding_box()
    point = {
        k: round(box[k] + box[size] / 2)
        for k, size in (("x", "width"), ("y", "height"))
    }
    client.send(
        "Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [point]}
    )
    page.wait_for_timeout(420)
    assert card.evaluate(
        "c=>!c.stack.length && (!c.$('.quick.light input') || !!c.$('.quick.light.adjusting'))"
    )
    client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    assert history() == before
    for _ in range(2):
        page.touchscreen.tap(point["x"], point["y"])
    wait_for_card("c=>c.stack.at(-1)?.[0]==='lights'")
    assert history() == before
    print("pass signed-in Lights hold and double-tap without a command")
    tap("light:atrium:calm")
    card.locator('[data-a="light:atrium:calm"].selected').first.wait_for(timeout=6000)
    page.screenshot(path=str(OUT / "installed-lights.png"))
    assert card.evaluate("c=>c.d.moods.atrium==='calm'")
    tap("light:atrium:calm")
    tap("dismiss")
    tap("go:apps")
    tap("setup")
    card.locator("details[data-run=scenes] summary").click()
    tap("assign:den")
    assert card.evaluate(
        "c=>c.d.review.den.filter(x=>x.status==='Add label').length===1"
    )
    tap("approve:den")
    assert "light.demo_desk_lamp" in card.locator("#sheet").inner_text()
    page.screenshot(path="evidence/approval.png")
    tap("back")
    assert card.evaluate("c=>!c.d.pages.den.complete")
    tap("approve:den")
    tap("apply:den")
    wait_for_card(
        "c => c.d.pages.den.complete && c.d.review.den.every(x => x.status === 'Assigned')"
    )
    print("pass signed-in entity approval, cancel, apply, refreshed scene")
    tap("back")
    if card.locator("details[data-run=scenes]:not([open])").count():
        card.locator("details[data-run=scenes] summary").click()
    tap("assign:atrium")
    tap("stations:atrium")
    card.locator("#stationNumber").fill("7-2")
    card.locator("#stationName").fill("Local test")
    tap("saveStation:atrium")
    wait_for_card("c => c.d.pages.atrium.av.favorites[0]?.number === '7-2'")
    tap("editStation:atrium:7-2")
    tap("renameStation:atrium:7-2")
    card.locator("#stationName").fill("Local two")
    tap("saveStation:atrium")
    wait_for_card("c => c.d.pages.atrium.av.favorites[0]?.name === 'Local two'")
    print("pass signed-in favorites setup and rename")
    tap("back")
    tap("back")
    tap("history")
    wait_for_card("c => c.history?.length > 0")
    page.screenshot(path=str(OUT / "installed-history.png"))
    print("history", card.evaluate("c=>c.history?.length"))
    assert card.evaluate("c=>c.history?.[0].outcome==='success'")
    tap("dismiss")
    tap("home")
    print("pass dashboard rendering, command and history")
    context2 = b.new_context(
        viewport={"width": 412, "height": 892}, has_touch=True, is_mobile=True
    )
    p2 = context2.new_page()
    p2.on("pageerror", lambda error: exceptions.append(str(error)))
    p2.add_init_script("localStorage.setItem('hassTokens'," + json.dumps(guest) + ");")
    p2.goto(
        "http://127.0.0.1:18223/dashboard-ensemble/home",
        wait_until="domcontentloaded",
    )
    other = p2.locator("ensemble-card").first
    other.locator(".quick.light .big").first.wait_for(timeout=15000)
    assert other.evaluate("c=>!c.d.admin")
    assert other.evaluate(
        "c=>!c.d.review && c.d.pages.atrium.av.favorites[0].name==='Local two'"
    )
    print("pass secondary user sees shared station without setup access")
    tap("pick:atrium")
    tap("start:atrium:netflix")
    # Either the confirmation or the remote must render before choosing a path.
    proceed = card.locator('[data-a="proceed:atrium:google"]')
    proceed.or_(card.locator('.pad[data-player="apple"]')).first.wait_for(timeout=6000)
    if proceed.is_visible():
        tap("proceed:atrium:google")
    card.locator('.pad[data-player="apple"]').first.wait_for(timeout=6000)
    wait_for_card("c => c.media('atrium').dest === 'apple'", other)
    print(
        "Other display",
        other.evaluate('c=>[c.page,c.stack.length,c.media("atrium").dest]'),
    )
    assert not other.evaluate("c=>c.stack.length")
    assert card.evaluate(
        "c=>c.stack.at(-1)[0]==='remote' && c.media('atrium').dest==='apple'"
    )
    assert other.evaluate("c=>c.media('atrium').dest==='apple'")
    print("pass two browser clients, initiating remote only")

    def rects(loc):
        """Read rendered dimensions for comparison with the offline preview."""
        return loc.evaluate(
            """c=>['.remoteTop','.pad','.remoteBtns','.av-controls','.av-actions','#dock'].map(sel=>{let box=c.$(sel).getBoundingClientRect();return[sel,...[box.x,box.y,box.width,box.height].map(Math.round)]})"""
        )

    card.locator("#sheet .pad").wait_for()
    assert card.locator("#sheet .pad").count() == 1
    assert card.locator(".remoteBtns button").count() == 4
    assert (
        card.locator(".remoteBtns button").last.get_attribute("aria-label")
        == "Keyboard"
    )
    assert card.locator(".volume input").count() == 0
    page.screenshot(path="evidence/installed.png")
    offline = b.new_page(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    offline.goto(PREVIEW.as_uri())
    offline.wait_for_function("()=>ui.d&&ui.$('.playing')")
    # The shared type scale follows the document root. HA uses a different
    # root than standalone Chromium. Match that input before comparing styles.
    root_size = page.evaluate("getComputedStyle(document.documentElement).fontSize")
    offline.evaluate(
        "size=>{document.documentElement.style.fontSize=size;ui.size()}", root_size
    )
    offline.evaluate("ui.act('remote:atrium')")
    wait_for_view(offline, panel="remote")
    live, html = rects(card), rects(offline.locator("ensemble-card"))
    print("Layout comparison on HA", live, "offline", html)
    assert all(
        max(abs(l - r) for l, r in zip(x[1:], y[1:])) <= 2 for x, y in zip(live, html)
    ), (live, html)
    print("pass installed vs offline remote geometry, disabled audio and voice")

    def expect_remote_command(key):
        """Wait for the requested remote key to appear in the test history."""
        # An async predicate returns a Promise, which may satisfy a browser wait
        # even when the resolved value is false. Await each read and check the key.
        assert card.evaluate(
            """async (card, key) => {
                const deadline = performance.now() + 4000;
                while (performance.now() < deadline) {
                    let timer;
                    const expired = new Promise(resolve => {
                        timer = setTimeout(() => resolve(null), deadline - performance.now());
                    });
                    try {
                        const rows = await Promise.race([
                            card.h.callWS({type: "ensemble/history"}), expired
                        ]);
                        if (rows === null) return false;
                        if (rows[0]?.item === key) return true;
                    } finally {
                        clearTimeout(timer);
                    }
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                return false;
            }""",
            key,
        ), f"Remote command {key} missing from history"

    keyboard = card.locator('[data-a="keyboard:atrium:apple"]')
    assert not card.evaluate("c=>!!c.h.services.apple_tv?.set_keyboard_text")
    assert keyboard.is_disabled()
    before = history()
    card.evaluate("c=>c.act('keyboard:atrium:apple')")
    assert card.evaluate("c=>c.stack.at(-1)[0]==='remote' && !c.$('#keys')")
    assert history() == before
    print("pass missing Apple keyboard stays disabled and cannot open or dispatch")
    card.evaluate("c=>c.h.callService('ensemble','lab_enable_keyboard',{})")
    wait_for_card("c=>!!c.h.services.apple_tv?.set_keyboard_text")
    touchpad = card.locator("#sheet .pad")
    touchpad.tap()
    expect_remote_command("ok")
    tap("key:atrium:apple:back")
    expect_remote_command("back")
    assert keyboard.is_enabled()
    tap("keyboard:atrium:apple")
    assert card.locator("#keys").is_visible()
    tap("back")
    tap("pick:atrium")
    tap("start:atrium:google")
    card.locator('.pad[data-player="google"]').first.wait_for(timeout=6000)
    assert card.evaluate("c=>c.$('.pad')?.dataset.player==='google'")
    assert other.evaluate("c=>c.stack.length===0")
    page.screenshot(path="evidence/installed-google.png")
    tap("key:atrium:google:home")
    expect_remote_command("home")
    print("pass installed Apple and Google remotes, keyboard and commands")
    # Match computed interaction styles as well as layout.
    for selector in [
        ".remoteTop button",
        ".pad",
        ".remoteBtns button",
        ".track",
        ".av-actions button",
        "#dock button",
    ]:
        script = """(c,sel)=>{let s=getComputedStyle(c.$(sel));return [s.fontSize,s.fontWeight,s.lineHeight,s.borderRadius,s.letterSpacing,s.padding]}"""
        one = card.evaluate(script, selector)
        two = offline.locator("ensemble-card").evaluate(script, selector)
        assert one == two, (selector, one, two)
        print("Matched style", selector, one)
    # Exercise the same authenticated download and file picker used by an administrator.
    tap("dismiss")

    def profiles():
        """Exercise profile download, review, cancellation and replacement as an admin."""
        tap("go:apps")
        tap("setup")
        tap("profile:open")
        card.locator('[data-a="profile:choose"]').wait_for(timeout=6000)

    profiles()
    with page.expect_download(timeout=7000) as result:
        tap("profile:download")
    archive = result.value.path()
    assert archive.read_bytes().startswith(b"PK")

    def upload():
        """Select the test ZIP through the same file picker used by an administrator."""
        with page.expect_file_chooser(timeout=5000) as chooser:
            tap("profile:choose")
        chooser.value.set_files(
            {
                "name": "test.zip",
                "mimeType": "application/zip",
                "buffer": archive.read_bytes(),
            }
        )
        card.locator('[data-a="profile:apply"]').wait_for(timeout=6500)

    revision = card.evaluate("c=>c.rev")
    upload()
    tap("back")
    assert card.evaluate("c=>!c.profileDraft && c.rev") == revision
    upload()
    page.screenshot(path=str(OUT / "profile-review.png"))
    tap("profile:apply")
    page.wait_for_function(
        "(args)=>args.card.rev !== args.rev && !args.card.profileDraft",
        arg={"card": card.element_handle(), "rev": revision},
        timeout=8000,
    )
    assert card.evaluate("c=>!c.profileDraft && c.rev !== " + json.dumps(revision))
    profiles()
    card.locator('[data-a^="profile:restore:"]').first.click()
    card.locator('[data-a="profile:original"]').wait_for(timeout=6000)
    revision = card.evaluate("c=>c.rev")
    tap("profile:apply")
    page.wait_for_function(
        "(args)=>args.card.rev !== args.rev && !args.card.profileDraft",
        arg={"card": card.element_handle(), "rev": revision},
        timeout=8000,
    )
    assert card.evaluate("c=>c.rev") != revision
    print("pass authenticated export, review, cancel, import and restore")

    assert not exceptions, exceptions
    b.close()
