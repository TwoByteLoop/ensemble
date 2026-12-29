"""Touch, memory and pre-release endurance checks on the shipped offline example."""

import os
import sys
import time

from common import HERE, ROOT, distribution, public_only, save
from playwright.sync_api import sync_playwright


def page_for(browser, width=390, *, track=False):
    height = 844 if width == 390 else 390
    page = browser.new_page(
        viewport={"width": width, "height": height},
        is_mobile=True,
        has_touch=True,
        timezone_id="UTC",
    )
    page.set_default_timeout(12000)
    if track:
        page.add_init_script(path=HERE / "resources.js")
    page.goto((ROOT / "docs/index.html").as_uri())
    page.wait_for_function("()=>ui.d && ui.neighbors?.length===2")
    page.evaluate("document.fonts.ready")
    if not track:
        page.evaluate((HERE / "input.js").read_text(encoding="utf-8"))
    page.wait_for_timeout(450)
    return page


def drag(page, cdp, start, end, steps=6):
    for i in range(steps):
        x, y = [a + (b - a) * i / (steps - 1) for a, b in zip(start, end)]
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": "touchStart" if i == 0 else "touchMove",
                "touchPoints": [{"x": x, "y": y}],
            },
        )
        page.wait_for_timeout(12)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})


def swipes(page, cdp, count, busy):
    width, height = page.viewport_size.values()
    page.evaluate(
        """busy=>{
        Object.assign(inputProbe,{running:true,moves:[],commands:[],intervals:[],longTasks:[]});
        if (!busy) return;
        const id = d.pages[d.home].av.apple;
        let tick = 0;
        inputProbe.stream=setInterval(()=>{
          const ha=ui.h, player=ha.states[id];
          ui.hass={...ha,states:{...ha.states,[id]:{...player,
            attributes:{...player.attributes,media_position:++tick}}}};
        },120);
    }""",
        busy,
    )
    for i in range(count):
        x1, x2 = (0.16, 0.82) if i % 2 else (0.82, 0.16)
        drag(page, cdp, (width * x1, height * 0.326), (width * x2, height * 0.326))
        page.wait_for_function(
            "target=>ui.page===d.order[target] && !ui.settling", arg=1 - i % 2
        )
        page.wait_for_timeout(80)
    page.wait_for_timeout(220)
    result = page.evaluate("""()=>{
        clearInterval(inputProbe.stream);
        inputProbe.running=false;
        return inputProbe;
    }""")
    assert not result["commands"], "A room swipe dispatched a service"
    assert len(result["moves"]) == count and all(m["moved"] for m in result["moves"])
    intervals = result["intervals"]
    return {
        "swipes": count,
        "commands": len(result["commands"]),
        "feedback_ms": distribution([m["ms"] for m in result["moves"]]),
        "frame_ms": distribution(intervals),
        "over_25ms": sum(t > 25 for t in intervals),
        "estimated_missed": sum(max(0, round(t / 16.667) - 1) for t in intervals),
        "long_task_ms": distribution(result["longTasks"]),
    }


def controls(page, cdp):
    result = {}
    for name, selector, panel in (
        ("vertical", "#scene .demo-fill", ""),
        ("horizontal", "#sheet .ribbon", "lights"),
        ("volume", "#sheet .volume input", "pick"),
    ):
        page.evaluate(
            """async panel=>{
          ui.hide();
          if (panel) await ui.act(panel+':'+ui.page);
          inputProbe.commands=[];
        }""",
            panel,
        )
        page.wait_for_timeout(420)
        control = page.locator(selector).first
        control.scroll_into_view_if_needed()
        box = control.bounding_box()

        def point(x, y, box=box):
            return (box["x"] + x * box["width"], box["y"] + y * box["height"])

        points = (
            (point(0.39, 0.2), point(0.39, 0.63))
            if name == "vertical"
            else (point(0.33, 0.45), point(0.64, 0.45))
        )
        # Releasing at the current volume deliberately sends nothing. Start at
        # the current thumb and alternate targets to request a genuine change.
        if name == "volume":
            before = int(control.input_value())
            points = (
                point(before / 100, 0.5),
                point(0.32 if before >= 50 else 0.66, 0.5),
            )
        drag(page, cdp, *points, 8)
        page.wait_for_function(
            "()=>inputProbe.commands.length && !ui.g && !ui.busy && !ui.update"
        )
        page.wait_for_timeout(450)
        commands = page.evaluate("inputProbe.commands")
        if name == "volume":
            assert [c["action"] for c in commands] == ["audio"], name
            assert int(control.input_value()) != before
        else:
            assert all(c["action"] == "set_lighting" for c in commands)
            assert sum(c["final"] for c in commands) == 1 and commands[-1]["final"], (
                name
            )
        result[name] = len(commands)
    page.evaluate("ui.hide()")
    return result


def memory(browser, with_chart, art):
    page = page_for(browser, track=True)
    cdp = page.context.new_cdp_session(page)
    if art:
        page.evaluate("""async ()=>{
          for (const key of ['artwork','playbackArt']) {
            d[key]={};
            for (const [n,id] of Object.keys(d.catalog).entries()) {
              const canvas=document.createElement('canvas');
              canvas.width=key==='artwork'?192:128;
              canvas.height=key==='artwork'?96:128;
              const context=canvas.getContext('2d');
              context.fillStyle='hsl('+(n*23)+',70%,62%)';
              context.fillRect(0,0,canvas.width,canvas.height);
              d[key][id]=canvas.toDataURL().split(',')[1];
            }
          }
          // Fetch a fresh clone just as a later card remount will.
          await ui.sync();
          ui.paint();
        }""")

    def sample():
        for delay in (750, 150):
            page.wait_for_timeout(delay)
            cdp.send("HeapProfiler.collectGarbage")
        # Count only callbacks bound by this card on external DOM targets.
        # Do not retain those callbacks, and leave the browser's event API intact.
        listeners = cdp.send(
            "Runtime.evaluate",
            {
                "includeCommandLineAPI": True,
                "expression": """(() => {
              const owned = [ui.visibility,ui.onLeave,ui.routeChanged,ui.size,ui.cancelLightInput];
              return [window,document,visualViewport].filter(Boolean)
                .flatMap(t=>Object.values(getEventListeners(t)).flat())
                .filter(event=>owned.includes(event.listener)).length;
            })()""",
                "returnByValue": True,
            },
        )["result"]["value"]
        return {
            "outside_listeners": listeners,
            **page.evaluate("resources()"),
            "retained_chart": page.evaluate(
                "()=>(window.chartRefs||[]).filter(ref=>ref.deref()).length"
            ),
            **cdp.send("Memory.getDOMCounters"),
            "heap_bytes": cdp.send("Runtime.getHeapUsage")["usedSize"],
        }

    snapshots = {"start": sample()}
    for n in range(1, 25):
        page.evaluate(
            """async ([chart,iteration,art])=>{
          if (chart) {
            const row=d.pages.apps.climate.flatMap(group=>group.rows).find(item=>item.temp);
            const panel=ui.roomRoute(row).split(':');
            await ui.open(panel);
            await ui.inspectReading(0);
            if (!panel.samples?.length) throw Error('No chart samples');
            const body=ui.$('#sheet .body');
            if (!body?.querySelector('.chartArea')) throw Error('No chart rendered');
            (window.chartRefs??=[]).push(new WeakRef(body.firstElementChild));
          } else {
            await ui.act('remote:'+ui.page);
            await ui.act('playingInfo:'+ui.page);
            const image=ui.$('.full-title .media-icon image');
            if (!!image!==art) throw Error('Wrong artwork');
            if (image) await image.decode();
          }
          ui.hide();
          if (!chart && iteration%3===0) {
            window.dispatchEvent(new Event('pagehide'));
            ui.remove();
            document.body.append(ui);
            window.dispatchEvent(new Event('pageshow'));
          }
        }""",
            [with_chart, n, art],
        )
        page.wait_for_function(
            "()=>ui.d && !ui.busy && !ui.update && ui.neighbors?.length===2"
        )
        if n in (12, 24):
            snapshots[str(n)] = sample()
    last = snapshots["24"]
    assert snapshots["start"]["outside_listeners"] > 0
    for step in ("12", "24"):
        assert (
            snapshots[step]["outside_listeners"]
            == snapshots["start"]["outside_listeners"]
        )
    assert not last["samples"] and not last["panels"] and not last["plot"]
    for name in (
        "intervals",
        "timers",
        "observers",
        "urls",
        "subscription",
        "neighbors",
    ):
        assert last[name] == snapshots["start"][name], name
    # Two final, settled samples guard against accumulating JS handlers. DOM
    # retention itself is reported separately because it varies by Chromium.
    assert last["jsEventListeners"] <= snapshots["12"]["jsEventListeners"], (
        "Growing listener count"
    )
    cdp.send("DOM.enable")
    cdp.send("DOM.getDocument", {"depth": 0})
    last["detached_trees"] = len(cdp.send("DOM.getDetachedDomNodes")["detachedNodes"])
    page.evaluate("ui.remove()")
    gone = snapshots["removed"] = sample()
    assert gone["outside_listeners"] == 0
    assert not any(
        gone[k]
        for k in (
            "intervals",
            "timers",
            "observers",
            "urls",
            "subscription",
            "neighbors",
        )
    )
    page.close()
    return snapshots


def endurance(browser):
    page = page_for(browser)
    cdp = page.context.new_cdp_session(page)
    result = {}
    for exercise in ("navigation", "controls"):
        start = time.monotonic()
        samples = []
        while time.monotonic() - start < 120:
            before = time.monotonic()
            if exercise == "navigation":
                swipes(page, cdp, 2, True)
                page.evaluate("async ()=>{await ui.act('remote:'+ui.page)}")
                page.locator(".pad").first.wait_for()
                page.evaluate("ui.hide()")
            else:
                controls(page, cdp)
            samples.append((time.monotonic() - before) * 1000)
            page.wait_for_timeout(450)
        result[exercise] = {
            "elapsed_s": round(time.monotonic() - start, 3),
            "cycle_ms": distribution(samples),
        }
        print(exercise, len(samples), "cycles", flush=True)
    page.close()
    return result


def main():
    public_only()
    mode = sys.argv[1]
    with sync_playwright() as pw:
        options = (
            {"executable_path": os.environ["CHROMIUM_PATH"]}
            if os.getenv("CHROMIUM_PATH")
            else {}
        )
        browser = pw.chromium.launch(**options)
        try:
            result = {"chromium": browser.version}
            if mode == "endurance":
                result.update(endurance(browser))
            else:
                for width in (390, 844):
                    page = page_for(browser, width)
                    cdp = page.context.new_cdp_session(page)
                    for busy in (False, True):
                        name = str(width) + ("_busy" if busy else "_idle")
                        result[name] = swipes(
                            page, cdp, 4 if mode == "smoke" else 20, busy
                        )
                        print(name, result[name]["swipes"], flush=True)
                    result[str(width) + "_controls"] = controls(page, cdp)
                    page.close()
                if mode != "smoke":
                    for label in ("neutral", "art", "chart"):
                        result[label] = memory(
                            browser, label == "chart", label == "art"
                        )
                        print(label, result[label]["24"]["nodes"], flush=True)
            save(mode + ".json", result)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
