"""Retest keyboard access and group boundaries in offline previews. Usage: lighting_retest.py FILE [FILE ...]"""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright


def open_sheet(page, action=""):
    """Open the lighting menu in the supplied preview."""
    page.evaluate(
        """async action=>{
          ui.hide(); ui.go('mainstay'); ui.size();
          if(action) await ui.act(action);
        }""",
        action,
    )
    page.wait_for_timeout(300)


def keyboard(page):
    """Exercise keyboard-only focus and activation of the lighting controls."""
    press = page.keyboard.press
    for key, trigger in [
        ("Shift+F10", ".quick.light .big"),
        ("Enter", ".lighting-access"),
    ]:
        page.locator(".quick.light .big").focus()
        if key == "Enter":
            press("Tab")
        press(key)
        page.wait_for_function("ui.stack.at(-1)?.[0]==='lights'")
        press("Escape")
        page.wait_for_function(
            """s=>!ui.stack.length && ui.shadowRoot.activeElement===ui.$(s)
            && ui.$(s).matches(':focus-visible')""",
            arg=trigger,
        )
        assert not page.evaluate("sent.length")
        print("PASS F3 keyboard open, Escape and return to", trigger)

    # The whole physical room can only toggle a zone with exactly the same
    # membership. An extra lamp leaves disclosure and individual control.
    extra = page.evaluate("""()=>ui.visibleDevices("living_room").some(id=>
      d.devices[id].kind==="light" && !d.pages.mainstay.lighting[id])""")
    if extra:
        open_sheet(page, "room:living_room")
        assert not page.locator("#sheet .group-toggle").count()
        disclosure = page.locator("#sheet .area-lighting.disclose")
        disclosure.focus()
        press("Enter")
        page.locator("#sheet .devbtn").first.wait_for()
        assert not page.evaluate("sent.length")
        print("PASS unmatched area stays disclosure-only")
    for sheet, control, zone in [
        ("lights:mainstay", ".group-toggle", None),
        ("lights:mainstay", ".zone-row .group-toggle", "Living Room"),
        ("destination:mainstay", ".room-children .group-toggle", "Living Room"),
        (
            "room:kitchen" if extra else "room:living_room",
            ".group-toggle",
            "Kitchen" if extra else "Living Room",
        ),
    ]:
        open_sheet(page, sheet)
        if sheet.startswith("destination"):
            page.locator(".room-trigger").first.tap()
            page.wait_for_timeout(300)
        btn = page.locator(control).first
        btn.focus()
        for op, pressed in [("off", "false"), ("default", "true")]:
            count = page.evaluate("sent.length")
            press("Enter")
            # Allow the service, redraw and repeated action guard to settle.
            page.wait_for_timeout(640)
            assert page.evaluate("sent.length") == count + 1
            expected = {"room": "mainstay", "operation": op}
            if zone:
                expected["zone"] = zone
            assert page.evaluate("sent.at(-1)") == expected
            assert btn.get_attribute("aria-pressed") == pressed
            assert btn.evaluate(
                "button=>button===ui.shadowRoot.activeElement&&button.matches(':focus-visible')"
            )
        print("PASS F3 two scoped group actions, focus and state", sheet, control)


def offline(page):
    """Check how the controls behave when the lamp becomes unavailable."""
    open_sheet(page)
    page.evaluate("""async ()=>{
      const id=Object.keys(d.pages.mainstay.lighting).find(x=>d.devices[x].area==='living_room');
      item(id,'unavailable'); sent.length=0; await ui.sync();
    }""")
    page.wait_for_timeout(320)
    page.locator(".quick.light .big").tap()
    page.wait_for_function("ui.stack.at(-1)?.[0]==='lights'")
    name = "All scene lights" if page.locator(".other-lights").count() else "All lights"
    for title in (name, "Living Room"):
        button = page.get_by_role("button", name=title + " Unavailable", exact=True)
        assert button.is_disabled()
        assert button.locator(".text-action").inner_text() == "Unavailable"
        assert button.get_attribute("aria-pressed") is None
        assert button.evaluate(
            "b=>!b.closest('.group-on')&&!b.parentElement.querySelector('input')"
        )
        button.evaluate("b=>b.click()")
    assert page.get_by_role("button", name="Kitchen Turn off", exact=True).is_enabled()
    assert (
        page.locator(".moods button:disabled[aria-label*='Unavailable']").count() == 3
    )
    page.locator(".moods button").first.evaluate("b=>b.click()")
    page.get_by_role("button", name="Living Room details").tap()
    child = page.locator(".devbtn.unavailable").first
    assert child.is_disabled() and "Unavailable" in child.inner_text()
    child.evaluate("b=>b.click()")
    assert page.locator(".devbtn:enabled").count()
    page.wait_for_timeout(420)
    assert not page.evaluate("sent.length")
    print(
        "PASS F2 visible and accessible reasons, scoped disable, disclosure and zero commands"
    )


def test_file(browser, path):
    """Run the lighting checks against one supplied HTML file."""
    print(path.name, flush=True)
    errors = []
    page = make(
        browser,
        file=path,
        w=390,
        h=844,
        observe=lambda p: p.on("pageerror", lambda e: errors.append(str(e))),
    )
    try:
        page.wait_for_timeout(400)
        page.evaluate("""()=>{
          window.sent=[];
          const call=mock.callService.bind(mock);
          mock.callService=(d,m,arg)=>{sent.push(structuredClone(arg));return call(d,m,arg)};
        }""")
        keyboard(page)
        offline(page)
        assert not errors, errors
    finally:
        page.close()


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    with sync_playwright() as pw:
        browser = launch(pw)
        for f in sys.argv[1:]:
            test_file(browser, Path(f).resolve())
        browser.close()
