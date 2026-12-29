"""Exercise the public HTML under a simulated Pages URL with zero network access."""

from pathlib import Path

import yaml
from browser_helpers import launch, sync_playwright, wait_for_view
from playwright.sync_api import TimeoutError as BrowserTimeout

HTML = Path(__file__).resolve().parents[1] / "docs/index.html"
DEMO_URL = "https://example.invalid/ensemble/"


def verify_configuration(snapshot: dict) -> None:
    """Compare delivered data with the YAML independently of preview generation."""
    directory = HTML.parents[1] / "examples/demo/config"

    def read(stem):
        """Read the example YAML independently of the embedded demo data."""
        return yaml.safe_load((directory / (stem + ".yaml")).read_bytes())["ensemble"]

    navigation = read("common")["navigation"]
    assert snapshot["order"] == navigation["swipe_order"]
    assert snapshot["home"] == navigation["home"]
    assert snapshot["icons"] == read("rooms")["rooms"]["icons"]
    for key in snapshot["order"][:4]:
        page = snapshot["pages"][key]
        scene = read("scenes/" + key)["scene"]
        assert (
            page["title"] == scene["title"]
            and page["background"] == scene["background"]
        )
        assert [snapshot["names"][a] for a in page["areas"]] == scene["areas"]
        assert [snapshot["names"][a] for a in page["nearby"]] == scene["nearby"]
        assert page["controls"] == scene["controls"]
        rows = scene.get("lights") or [r for z in scene["zones"].values() for r in z]
        assert list(page["lighting"]) == [r["entity"] for r in rows]
    assert [i["name"] for i in snapshot["pages"]["apps"]["items"]] == [
        i["name"] for g in read("apps")["apps"]["groups"].values() for i in g
    ]


def exercise(browser, width, height, touch):
    """Check navigation and the remote from the delivered document alone."""
    failures = []
    tab = browser.new_page(
        viewport={"width": width, "height": height}, is_mobile=touch, has_touch=touch
    )
    tab.set_default_timeout(6000)

    def serve(route):
        """Serve only the packaged HTML under a synthetic site address."""
        if route.request.url == DEMO_URL:
            route.fulfill(path=HTML, content_type="text/html; charset=utf-8")
        else:
            failures.append(route.request.url)
            route.abort()

    tab.route("**/*", serve)
    tab.on("websocket", lambda ws: failures.append(ws.url))
    tab.on("pageerror", lambda error: failures.append(str(error)))
    tab.goto(DEMO_URL)
    card = tab.locator("ensemble-card")
    card.get_by_text("The Mainstay", exact=True).first.wait_for()
    tab.wait_for_function("() => Object.keys(ui.urls).length === 7")
    verify_configuration(tab.evaluate("ui.d"))
    # Prove a missing panel cannot pass the shared wait before checking a real one.
    wait_for_view(tab, panel="")
    try:
        wait_for_view(tab, panel="remote", timeout=200)
    except BrowserTimeout:
        pass
    else:
        raise AssertionError("An unopened remote satisfied the readiness check")
    card.locator(".playing").first.click()
    card.locator(".pad").wait_for()
    wait_for_view(tab, panel="remote")
    assert card.locator(".remoteBtns button").count() == 4
    card.locator(".pad").click()
    tab.wait_for_function("() => historyRows[0]?.item === 'ok'")
    tab.keyboard.press("Escape")
    card.locator(".pad").wait_for(state="detached")
    for title in ("The Retreat", "The Study", "The Lounge"):
        card.locator('button[aria-label="Next screen"]').last.click()
        tab.wait_for_function("title => ui.$('h1')?.textContent === title", arg=title)
    card.locator('#dock [data-a="go:apps"]').click()
    card.locator(".backstage").click()
    card.get_by_text("Home Assistant", exact=True).first.click()
    tab.wait_for_function("() => ui.$('#toast').textContent.includes('Local shortcut')")
    assert tab.url == DEMO_URL
    tab.reload()
    # Reload is an immediate return. Resume Apps and retain the last scene
    # without replaying the shortcut, a command or a previously open sheet.
    card.locator('#dock [data-a="go:apps"].chosen').wait_for()
    assert tab.evaluate("() => ui.last==='lounge' && !ui.stack.length")
    card.locator('#dock [data-a="home"]').click()
    tab.wait_for_function("() => ui.page==='lounge'")
    assert tab.evaluate("() => historyRows.length") == 0
    assert not failures, failures
    tab.close()
    print(
        f"PASS standalone demo {width}x{height}, simulated navigation, reload and offline boundary"
    )


if __name__ == "__main__":
    with sync_playwright() as driver:
        browser = launch(driver)
        for viewport in [(390, 844, True), (1440, 900, False)]:
            exercise(browser, *viewport)
        browser.close()
