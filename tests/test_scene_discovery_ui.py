"""End-to-end discovery in the public bundle with synthetic HA projections."""

import json
import os
import subprocess
from pathlib import Path

from browser_helpers import launch, sync_playwright
from test_rehearsal_ui import prepare_editor, seed_editor

HERE = Path(__file__).parent
PROVIDER = (HERE / "discovery_provider.js").read_text()
FIRST = "media_player.item_0"


def inputs():
    return json.loads(
        subprocess.check_output(
            [os.environ["HA"], "-B", str(HERE / "test_discovery_cases.py"), "--dump"]
        )
    )


def start(browser, data, case="theater", w=1440, h=980):
    page, errors = prepare_editor(browser, w, h)
    page.set_default_timeout(9000)
    page.evaluate(PROVIDER, {"cases": data, "active": case})
    panel = page.locator("#composer")
    panel.locator("button").filter(has_text="Gallery").first.click()
    panel.get_by_role("button", name="Compose Your Scene", exact=True).click()
    page.evaluate("()=>{ui.composer.d.title='Example';activate(activeCase)}")
    panel.get_by_role("button", name="Add Entertainment", exact=True).click()
    ready(page)
    return page, errors


def ready(page):
    page.wait_for_function(
        "()=>ui.composer?.discovery?.verified && !ui.composer.discovery.busy && !ui.composer.busy"
    )


def press(page, action, key=None):
    selector = f'[data-sd="{action}"]'
    if key:
        selector += f'[data-id="{key}"]'
    page.locator("#composer").locator(selector).first.click()


def verify_cases(browser, data):
    page, errors = start(browser, data)
    js = page.evaluate
    try:
        for name, case in data.items():
            if name != "theater":
                js(
                    """name=>{
                  const d=ui.composer.discovery;
                  activate(name);
                  d.rooms=ui.composer.d.areas;
                  d.purge();
                  browsed.length=0;
                  return d.scan("full");
                }""",
                    name,
                )
                ready(page)
            model = js("ui.composer.discovery.model()")
            rows = model["entries"]
            expected = [
                key
                for key in case["steps"][0]["scan"]["entities"]
                if key.startswith("media_player.")
            ]
            assert sorted(r["id"] for r in rows) == sorted(expected), name
            first = next(r for r in rows if r["id"] == FIRST)
            if name == "theater":
                assert len(rows) == 6 and model["found"] == 4
                assert len(model["choices"]) == 5
                assert [
                    r["name"] for r in model["choices"] if r["role"] == "receiver"
                ] == ["Main", "Zone 2"]
            elif name in ("mixed", "matrix"):
                assert len(model["choices"]) == 2 and model["found"] == 1
            elif name == "zones":
                assert (
                    len([r for r in model["choices"] if r["role"] == "receiver"]) == 3
                )
            elif name == "hidden":
                assert not first["remoteCount"]
            elif name == "denied2":
                js(
                    """async()=>{activate('denied2',1);await ui.composer.discovery.scan("full")}"""
                )
                assert not js("ui.composer.discovery.model().entries.length")
                assert not js(
                    "Object.keys(ui.composer.book.records.get(ui.composer.discovery.key).entries).length"
                )
            elif name in ("rokutv", "xbox", "roku"):
                assert sorted(app["name"] for app in first["apps"]) == [
                    "Cinema Lab",
                    "News Lab",
                ], first
                if name == "rokutv":
                    assert [v["number"] for v in first["channels"]] == ["2.1", "2.10"]
                    assert js(
                        "browsed.length===3 && browsed.slice(1).every(r=>r.media_content_id==='')"
                    )
                if name == "xbox":
                    assert js(
                        "browsed.length===2 && browsed[1].media_content_id==='App'"
                    )
            elif name in ("psn", "project", "sat"):
                assert (
                    first["role"]
                    == {"psn": "console", "project": "projector", "sat": "player"}[name]
                )
            elif name == "group":
                assert js(
                    "ui.composer.discovery.data.entries['media_player.item_0'].members.length===2"
                )
            elif name == "onkyo":
                assert js(
                    "ui.composer.discovery.data.entries['media_player.item_0'].signals.length"
                )
            print(
                "PASS",
                name,
                "entries",
                len(rows),
                "hardware",
                model["found"],
                "choices",
                len(model["choices"]),
            )
            assert not errors and js("!attempts.length&&!writes&&!posts.length"), (
                errors,
                js("({attempts,writes,posts})"),
            )
        assert len(data) == 14
    except Exception:
        print(errors, page.locator("#composer").inner_text()[-650:])
        raise
    finally:
        page.close()


def walkthrough(browser, data):
    """Start with an approved two-room pattern, with no household identifiers."""
    from copy import deepcopy

    case = deepcopy(data["theater"])
    step = case["steps"][0]
    case["areas"] = ["a", "b"]
    player = "media_player.item_3"
    cast = "media_player.item_2"
    zone = "media_player.item_5"
    for action in ("scan", "check"):
        entries = step[action]["entities"]
        for eid, row in entries.items():
            row["area"] = "b" if eid == zone else "a"
        extra = deepcopy(entries[cast])
        extra.update(
            physical=5,
            endpoint=6,
            device="extra",
            identity="additional",
            remotes=[],
            name="Additional speaker",
            role="audio",
            state="unavailable",
            reason="Offline",
        )
        entries["media_player.extra"] = extra
    entries = step["scan"]["entities"]
    tv = entries[FIRST]
    tv.update(
        name="Sensitive device",
        model="Sensitive serial",
        manufacturer="Sensitive household",
        catalogApps=[{"name": f"Sensitive app {i}", "id": str(i)} for i in range(20)],
        catalogChannels=[
            {"name": f"Sensitive station {i}", "number": f"2.{i}"} for i in range(1, 44)
        ],
    )
    tv["controls"].append("Sensitive code")
    entries[player]["catalogApps"] = [
        {"name": f"Private platform {i}", "value": f"label {i}"} for i in range(29)
    ]
    page, errors = start(browser, {"walk": case}, "walk", 390, 844)
    js = page.evaluate
    panel = page.locator("#composer")

    def action(key, eid=None):
        return press(page, key, eid)

    def selected():
        return js("ui.composer.discovery.model().selected")

    def state():
        return js("ui.composer.discovery.model()")

    try:
        assert (
            state()["found"] == 5
            and len(state()["entries"]) == 7
            and len(state()["choices"]) == 6
        )
        assert js(
            "ui.composer.discovery.data.entries['media_player.item_3'].appsFound.length===29"
        )
        action("info", player)
        assert "29 Apps Discovered" in panel.locator("dialog[open]").inner_text()
        action("apps")
        panel.locator('dialog[open] input[type="search"]').fill("Private platform 28")
        assert "Private platform 28" in panel.locator("dialog[open]").inner_text()
        action("dismiss")
        action("dismiss")
        action("info", FIRST)
        details = panel.locator("dialog[open]").inner_text()
        assert (
            "Home Assistant Integration" in details
            and "43 Channels Discovered" in details
            and "20 Apps Discovered" in details
        )
        assert "Current input" not in details and "Setup" not in details
        action("dismiss")
        action("diagnostics")
        text = panel.locator(".previewJson").text_content()
        report = json.loads(text)
        assert (
            report["rooms"],
            report["devices"],
            report["entries"],
            report["outputs"],
        ) == (2, 5, 7, 6)
        for sensitive in [
            "Sensitive",
            "Private platform",
            "item_",
            "media_player",
            "Gallery",
            "Library",
            "identity",
            "label 12",
        ]:
            assert sensitive not in text, sensitive
        with page.expect_download() as event:
            action("download")
        download = event.value
        assert download.suggested_filename == "ensemble-discovery-diagnostics.json"
        assert download.path().read_text() == text
        action("diagnostics")
        action("dismiss")
        assert js(
            "!attempts.length && !posts.length && !writes && !ui.composer.discovery.preview"
        )
        print(
            "PASS diagnostic preview matches JSON, no private fields, reviewed download and cancel"
        )
        action("choose")
        assert not selected() and js("!ui.composer.discovery.setup.hasLocal")
        action("info", FIRST)
        assert "43 Channels Discovered" in panel.locator("dialog[open]").inner_text()
        action("dismiss")
        action("editType", player)
        panel.locator("dialog[open] select").select_option("console")
        action("applyType")
        assert not selected()
        action("editType", player)
        panel.locator("dialog[open] select").select_option("")
        action("applyType")
        action("all")
        assert len(selected()) == 6 and cast not in selected()
        action("all")
        action("toggle", FIRST)
        action("toggle", zone)
        assert selected() == [FIRST, zone]
        action("discover")
        action("ignore", FIRST)
        action("dismiss")
        action("ignore", cast)
        assert len(state()["entries"]) == 6 and selected() == [FIRST, zone]
        action("scan")
        ready(page)
        assert len(state()["ignored"]) == 1 and len(state()["choices"]) == 6
        action("ignored")
        action("restore", cast)
        ready(page)
        assert len(state()["entries"]) == 7 and selected() == [FIRST, zone]
        js("""()=>{const row=step.scan.entities["media_player.item_0"];
          row.state="off";row.catalogApps=[];row.catalogChannels=[];row.sources=[];row.source=""}""")
        action("scan")
        ready(page)
        tv = next(x for x in state()["entries"] if x["id"] == FIRST)
        assert (
            tv["earlier"]
            and not tv["activeInput"]
            and len(tv["apps"]) == 20
            and len(tv["channels"]) == 43
        )
        print(
            "PASS separate outputs, Apply Type, select all, ignore/cancel/restore and power-cycle retention"
        )
        # Resume in a new document with the same origin and owner, without rereading catalogs.
        action("choose")
        action("later")
        assert js("async()=>await ui.composer.book.settled()")
        page.reload()
        page.wait_for_function("()=>!!ui.d")
        seed_editor(page)
        page.evaluate(PROVIDER, {"cases": {"walk": case}, "active": "walk"})
        panel.get_by_role("button", name="Continue editing Example").click()
        panel.get_by_role("button", name="Edit Entertainment", exact=True).click()
        ready(page)
        assert selected() == [FIRST, zone] and js(
            "!browsed.length&&visits.every(r=>r.check)"
        )
        assert (
            len(next(x for x in state()["entries"] if x["id"] == FIRST)["channels"])
            == 43
        )
        action("connections")
        panel.get_by_text("Built-in TV Apps", exact=True).first.wait_for()
        assert js(
            "ui.composer.d.equipmentChoices.length===2 && !ui.composer.d.entertainment.systems[0].sources.length && !browsed.length"
        )
        panel.locator("header button").first.click()
        ready(page)
        assert selected() == [FIRST, zone]
        action("discover")
        action("clear")
        action("clearConfirmed")
        assert not state()["entries"] and selected() == [FIRST, zone]
        action("scan")
        ready(page)
        assert selected() == [FIRST, zone]
        print(
            "PASS reload, catalog reuse, b5 handoff, Back and clear while retaining two selections"
        )
        js(
            "ui.d.version='0.14.0';ui.composer.discovery.changed(ui.h,ui.h);ui.composer.discovery.paint()"
        )
        assert panel.locator('[data-sd="diagnostics"]').count() == 0
        assert js(
            "async()=>ui.composer.discovery.diagnostics(false).then(()=>false,()=>true)"
        )
        assert not errors and js("!writes && !posts.length && !attempts.length"), errors
        print("PASS stable channel blocks button and direct export in stale beta UI")
    except Exception:
        print("Unexpected page state", errors, panel.inner_text()[-890:])
        raise
    finally:
        page.close()


def exceptions(browser, cases):
    """Verify canceled reads, loss of access, and a complete lack of results."""
    page, errors = start(browser, cases, "rokutv")
    panel = page.locator("#composer")
    js = page.evaluate
    try:
        js("window.slow='media_player.item_0'")
        press(page, "scan")
        page.wait_for_function("()=>!!window.releaseRead")
        assert js("ui.composer.discovery.busy")
        press(page, "choose")
        press(page, "toggle", FIRST)
        press(page, "later")
        js("window.slow='';window.releaseRead()")
        assert js("async()=>await ui.composer.book.settled()")
        panel.get_by_role("button", name="Edit Entertainment", exact=True).click()
        ready(page)
        assert js(
            "ui.composer.discovery.model().selected.length===1 && browsed.length===4"
        )
        press(page, "discover")
        press(page, "diagnostics")
        assert panel.locator(".previewJson").count() == 1
        js("""()=>{const session=ui.composer.discovery;
                const states={...ui.h.states};delete states["media_player.item_0"];
                session.changed(ui.h,{states})}""")
        assert not panel.locator("dialog[open]").count()
        assert js("""()=>{const scan=ui.composer.discovery;
          return !scan.preview && !scan.model().entries.length &&
            !ui.composer.book.records.get(scan.key).entries['media_player.item_0']}""")
        js(
            """async()=>{activate('denied2',1);await ui.composer.discovery.scan("full")}"""
        )
        ready(page)
        press(page, "diagnostics")
        assert json.loads(panel.locator(".previewJson").text_content())["entries"] == 0
        press(page, "dismiss")
        press(page, "choose")
        assert panel.locator('[data-sd="connections"]').is_disabled()
        press(page, "addManual")
        panel.locator("dialog[open] input").fill("Local console")
        press(page, "saveManual")
        press(page, "connections")
        panel.get_by_text("Needs Setup", exact=True).wait_for()
        assert "Local console" in panel.inner_text()
        panel.get_by_role("button", name="Finish Later", exact=True).click()
        panel.get_by_role("button", name="Edit Entertainment", exact=True).click()
        panel.get_by_text("Needs Setup", exact=True).wait_for()
        assert "Local console" in panel.inner_text()
        assert not errors and js("!writes && !posts.length && !attempts.length"), errors
        print(
            "PASS early exit and late reply, revoked open preview, empty scan, manual choice and recovery"
        )
    except Exception:
        print(errors, panel.inner_text()[-800:])
        raise
    finally:
        page.close()


def handoff(browser, cases):
    """Returning from the b5 editor must not commit an untouched first choice."""
    page, errors = start(browser, cases)
    panel = page.locator("#composer")
    js = page.evaluate
    player = "media_player.item_3"
    try:
        press(page, "choose")
        for key, expected in [
            (FIRST, "Built-in TV Apps"),
            (player, "TV or Projector"),
            (FIRST, "Built-in TV Apps"),
        ]:
            press(page, "toggle", key)
            press(page, "connections")
            panel.get_by_text(expected, exact=True).first.wait_for()
            panel.locator("header button").first.click()
            ready(page)
            press(page, "toggle", key)
            assert js("""()=>{const c=ui.composer;
             return !c.d.entertainment?.systems?.length && !c.d.equipmentChoices?.length &&
              !Object.keys(c._avDraft.changed).length && !c.discovery.model().selected.length}""")
        js("""()=>{ui.composer.s.common.equipment={
          'media_player.item_0':{kind:'display',output:'media_player.item_0'},
          'media_player.item_3':{kind:'player',to:'media_player.item_0',input:'HDMI 1',apps:[]}}}""")
        press(page, "toggle", player)
        press(page, "connections")
        panel.get_by_text("Connected Devices", exact=True).first.wait_for()
        assert js("""()=>{const c=ui.composer, s=c.d.entertainment.systems;
            return s.length===1 && s[0].id==='media_player.item_0' &&
             s[0].sources.join()==='media_player.item_3' && !Object.keys(c._avDraft.changed).length}""")
        assert not errors and js("!writes && !posts.length && !attempts.length"), errors
        print(
            "PASS untouched TV and player rollback on Back, re-entry and confirmed shared player reuse"
        )
    except Exception:
        print(errors, panel.inner_text()[-800:])
        raise
    finally:
        page.close()


def read_limits(browser, cases):
    """Three workers, one incomplete browse at six seconds, then recovery."""
    from copy import deepcopy

    case = deepcopy(cases["rokutv"])
    step = case["steps"][0]
    for key in ["check", "scan"]:
        values = step[key]["entities"]
        for index in range(1, 7):
            item = deepcopy(values[FIRST])
            item.update(
                identity=f"id{index}",
                device=f"d{index}",
                physical=index + 1,
                endpoint=index + 1,
                remotes=[],
            )
            item.pop("remote", None)
            values[f"media_player.item_{index}"] = item
    page, errors = start(browser, {"bounds": case}, "bounds")
    js = page.evaluate
    panel = page.locator("#composer")
    try:
        response = js("""async()=>{
          const s=ui.composer.discovery, h=ui.h;
          const base=h.callWS;
          let active=0,high=0,calls=0;
          const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
          h.callWS=async request=>{
             active++;
             calls++;
             high=Math.max(high,active);
             if (request.entity_id==='media_player.item_0')
               await new Promise(resolve=>{window.finishLate=resolve});
             else await wait(30);
             active--;
             return {children:[]};
          };
          const begin=performance.now();
          await Promise.all([s.scan("full"),s.scan("full")]);
          const elapsed=performance.now()-begin;
          window.finishLate();
          h.callWS=base;
          return {high,calls,elapsed};
        }""")
        assert response["high"] == 3 and response["calls"] == 7, response
        assert 5900 <= response["elapsed"] < 12000, response
        press(page, "diagnostics")
        text = panel.locator(".previewJson").text_content()
        report = json.loads(text)
        assert report["outcome"] == "timeout" and report["entries"] == 7
        assert report["equipment"][0]["channels"]["retained"] == 2
        with page.expect_download() as download:
            press(page, "download")
        assert download.value.path().read_text() == text
        press(page, "scan")
        ready(page)
        assert not js("ui.composer.discovery.model().partial")
        assert not errors and js("!writes && !posts.length && !attempts.length"), errors
        print(
            "PASS bounded reads, duplicate suppression, timed-out report, late reply and retry",
            response,
        )
    finally:
        page.close()


if __name__ == "__main__":
    cases = inputs()
    with sync_playwright() as driver:
        browser = launch(driver)
        try:
            verify_cases(browser, cases)
            walkthrough(browser, cases)
            handoff(browser, cases)
            exceptions(browser, cases)
            read_limits(browser, cases)
        finally:
            browser.close()
