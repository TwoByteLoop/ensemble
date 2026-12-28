"""Exercise the Adaptive Atmosphere view against an isolated offline preview."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright


def inspect(browser, path):
    """Check climate readings and chart navigation on one offline example."""
    errors = []
    tab = make(
        browser,
        file=path,
        w=412,
        h=808,
        observe=lambda p: p.on("pageerror", lambda error: errors.append(str(error))),
    )
    js = tab.evaluate
    js("ui.go('apps')")

    def act(action):
        """Run a named card action and allow its display to settle."""
        js("a=>ui.act(a)", action)
        tab.wait_for_timeout(50)

    def tap(selector):
        """Use a real touchscreen tap on the first matching control."""
        tab.locator(selector).first.tap()
        tab.wait_for_timeout(90)

    def fits():
        """Check that visible elements stay inside the available space."""
        assert js("""()=>{
          const sheet=ui.$('#sheet'), r=sheet.getBoundingClientRect();
          const targets=sheet.querySelectorAll('button,select,summary,.chartArea');
          return [...targets].every(el=>{
            if(!el.checkVisibility() || !el.offsetWidth && !(el instanceof SVGElement))return true;
            const box=el.getBoundingClientRect();
            return box.left>=r.left-1 && box.right<=r.right+1 &&
              (el instanceof SVGElement || el.scrollWidth<=el.clientWidth+2);
          }) && ui.$('.body').scrollWidth<=ui.$('.body').clientWidth+1
        }""")

    act("atmosphere")
    fits()
    assert js("""()=>{
      const floors=[...ui.shadowRoot.querySelectorAll('.metric-floor details')];
      const rooms=[...ui.shadowRoot.querySelectorAll('.metric-floor details .metric-list button')];
      const count=ui.$('.av-heading small').textContent;
      return floors[0].open && floors.slice(1).every(f=>!f.open)
        && parseInt(count)===rooms.length
        && rooms.every(b=>b.querySelector('strong svg,strong ha-icon') && b.children.length===4)
        && floors.every(f=>parseInt(f.querySelector('summary small').textContent)
          ===f.querySelectorAll('.metric-list button').length)
        && !!ui.$('.outdoors .metric-grid');
    }""")
    tap('[data-a="atmosphere:air"]')
    assert js("""()=>[...ui.shadowRoot.querySelectorAll('.metric-floor details')].every(f=>f.open)
        && ui.$('.metrics-head').textContent==='RoomCO₂VOCPM2.5'""")
    tap('[data-a="atmosphere:climate"]')
    tap("button.metric-grid")
    tap(".room-reading")
    assert js("""!!ui.$('.inline-reading .chartArea polyline') &&
      ui.$('.inline-reading').textContent.includes('Average') && !!ui.$('.av-heading small')""")
    tap(".inline-reading .wide")
    act("period:24")
    assert js("""ui.$('.av-heading small').textContent==='Climate'
      && !ui.$('.chart-rooms') && !ui.$('.envelope') &&
      !!ui.$('.chartArea path[fill^=url]') && ui.$('.atmo-metrics').textContent.includes('High')
      && ui.shadowRoot.querySelectorAll('.chart-period button').length===4""")
    fits()
    stats = js("ui.$('.atmo-metrics').textContent")
    tap(".outside")
    assert (
        js("""!!ui.$('.chartArea path[stroke-dasharray]') &&
      !!ui.$('.outside [data-sample]') && ui.$('.atmo-metrics').textContent""")
        == stats
    )
    print(
        path.name,
        "PASS floor counts, room icons, inline history and indoor-only statistics",
    )

    # Two and three traces use stable colors. Toggling the final visible
    # trace restores all lines. There is only one set of interactive rows.
    for n in (2, 3):
        js("ui.hide()")
        route = js(
            """n=>{
          const groups=ui.d.pages.apps.climate;
          const group=groups.find(g=>g.rows.filter(x=>!x.outside && x.temp).length>=4);
          window.originalRows=group.rows;
          window.testGroup=group;
          group.rows=group.rows.filter(x=>!x.outside && x.temp).slice(0,n);
          return 'floorPlot:'+encodeURIComponent(group.name)+':temp';
        }""",
            n,
        )
        act(route)
        assert js(
            """n=>!ui.$('.envelope') && ui.shadowRoot.querySelectorAll('.atmo-row').length===n
          && new Set(ui.stack.at(-1).chart.colors).size===n && !ui.$('[data-a=band]')""",
            n,
        )
        colors = js("ui.stack.at(-1).chart.colors")
        for i in range(n):
            tap(f'[data-a="trace:{i}"]')
            if i < n - 1:
                assert js("ui.$('.atmo-row [data-sample]').textContent==='—'")
        assert js("ui.stack.at(-1).hidden.size===0")
        assert js("ui.stack.at(-1).chart.colors") == colors
        js("ui.hide();testGroup.rows=originalRows")
    act(route)
    assert js("""ui.$('.av-heading small').textContent.includes('rooms') &&
      !!ui.$('.chartArea .envelope') && ui.shadowRoot.querySelectorAll('.chart-rooms').length===1
      && ui.shadowRoot.querySelectorAll('.atmo-row[aria-pressed=true]').length===1""")
    tap('[data-a="highlight:1"]')
    assert js("ui.stack.at(-1).chart.selected===1")
    tap(".outside")
    graph = tab.locator(".studyGraph .chartArea")
    graph.scroll_into_view_if_needed()
    box = graph.bounding_box()
    y = box["y"] + box["height"] * 0.5
    tab.mouse.move(box["x"] + box["width"] * 0.8, y)
    tab.mouse.down()
    tab.mouse.move(box["x"] + box["width"] * 0.32, y, steps=8)
    tab.mouse.up()
    when = js("ui.stack.at(-1).chart.time")
    assert js("""()=>{
      const panel=ui.stack.at(-1), {time,last}=panel.chart, values=panel.data.map(
        line=>line.find(p=>p.t===time)?.y);
      const labels=[...ui.shadowRoot.querySelectorAll('[data-sample]')];
      const room=values.slice(0,-1),range=Math.min(...room).toFixed(0)+'–'+Math.max(...room).toFixed(0)+'°';
      return time<last && labels.length===values.length && ui.$('.band-bar b').textContent===range
        && labels.every(el=>el.textContent===values[+el.dataset.sample].toFixed(0)+'°')
        && Date.parse(ui.$('.history-readout time').dateTime)===time
        && ui.shadowRoot.querySelectorAll('.cursor circle').length===2;
    }""")
    js("ui.draw(true)")
    tap("[data-a=band]")
    assert js("ui.stack.at(-1).chart.time") == when
    assert js(
        "!ui.$('.envelope') && ui.$('.band-bar').textContent.includes('Visible rooms')"
    )
    graph.press("ArrowLeft")
    assert js("ui.stack.at(-1).chart.time") < when
    tap("[data-a=chartReset]")
    assert js("ui.stack.at(-1).chart.time===ui.stack.at(-1).chart.last")
    print(
        path.name, "PASS selectable lines, range, persistent cursor, outside and reset"
    )

    for w, h in [(320, 568), (390, 844), (1280, 800)]:
        tab.set_viewport_size({"width": w, "height": h})
        tab.wait_for_timeout(130)
        js("ui.size()")
        fits()
        tap(".chart-date button")
        fits()
        assert js("!!ui.$('.chart-calendar') && !ui.$('.studyGraph')")
        tap('[data-a="back"]')
        assert js("!!ui.$('.chartArea') && !ui.$('.chart-calendar')")
    tap(".chart-date button")
    assert js("""()=>[...ui.shadowRoot.querySelectorAll('.month-grid button')].every(
      b=>b.disabled===(b.dataset.a.slice(-10)>ui.dateKey(Date.now())))""")
    tab.locator("#chart-year").select_option("2025")
    tab.locator("#chart-month").select_option("03")
    tap('[data-a="dates:day-2025-03-12"]')
    assert js("ui.$('.date-apply button').disabled")
    tap('[data-a="dates:day-2025-03-08"]')
    assert js("""ui.$('.date-apply span').textContent==='5 days' &&
      ui.shadowRoot.querySelectorAll('.month-grid .inside').length===5 &&
      ui.shadowRoot.querySelectorAll('.month-grid .selected').length===2""")
    js("ui.h.config={...ui.h.config,time_zone:'America/New_York'}")
    tap(".date-apply button")
    assert js("""ui.stack.at(-1).hours===119 && ui.$('.chart-date').textContent.includes('2025')
      && ui.$('.chart-period .selected').textContent==='Custom'""")
    print(
        path.name,
        "PASS responsive sizing, range highlighting and civil dates across DST",
    )
    assert not errors, errors
    tab.close()


def check_chart_refresh(browser, path):
    """Hold the Recorder reply to inspect the intermediate frame deterministically."""
    errors = []
    tab = make(
        browser,
        file=path,
        w=412,
        h=850,
        observe=lambda p: p.on("pageerror", lambda error: errors.append(str(error))),
    )
    js = tab.evaluate
    js("""async()=>{
      ui.go("apps");
      await ui.act("atmosphere");
      await ui.act("floorPlot:Main:temp");
      const call = ui.h.callWS.bind(ui.h);
      window.pendingHistory = [];
      ui.h.callWS = (message) => {
        if (message.type !== "recorder/statistics_during_period") return call(message);
        return new Promise((resolve,reject)=>pendingHistory.push({
          finish:()=>resolve(call(message)), empty:()=>resolve({}), fail:()=>reject(Error("Offline"))
        }));
      };
      window.geometryOfChart = () => [
        "#sheet", ".sheetTop", ".chart-fields", ".chart-period", ".chart-date",
        ".studyGraph", "[data-a=chartReset]", ".outside", "[data-a=band]"
      ].map(selector=>{
        const box=ui.$(selector).getBoundingClientRect();
        return [box.x,box.y,box.width,box.height].map(Math.round);
      });
      window.refresh = action => {window.response=ui.act(action)};
      window.complete = async (how="finish") => {
        if (pendingHistory.length!==1) throw Error("Expected one Recorder request");
        pendingHistory.shift()[how]();
        await response;
      };
    }""")
    for width, height in [(412, 850), (320, 568), (844, 390), (1280, 900)]:
        tab.set_viewport_size({"width": width, "height": height})
        tab.wait_for_timeout(160)
        js("""async()=>{
          const rooms=ui.stack.at(-1).chart.indoor;
          const index=rooms.findIndex(s=>s.names.includes("Garage"));
          if (index<1) throw Error("Select a non-default room");
          await ui.act("highlight:"+index);
          window.controls = [...ui.shadowRoot.querySelectorAll(
            ".sheetTop button,.chart-fields button,.chart-period button,.chart-date button"
          )];
        }""")
        for action in [
            "outside:temp",
            "floorPlot:Main:humidity",
            "period:24",
            "floorPlot:Main:dew",
            "floorPlot:Main:temp",
            "period:168",
        ]:
            before = js("geometryOfChart()")
            js("a=>refresh(a)", action)
            assert js("""pendingHistory.length===1 &&
              !!ui.$('.studyGraph [role="status"]') && !ui.$('.studyGraph .chartArea') &&
              !ui.$('.cursor') && ui.stack.at(-1)[0]==='floorPlot'""")
            assert js("geometryOfChart()") == before, (width, action, "loading")
            js("complete()")
            assert js("geometryOfChart()") == before, (width, action, "loaded")
            assert js("""controls.every(button=>button.isConnected) &&
              !ui.$('.history-status') && !!ui.$('.cursor') &&
              ui.$('.chart-rooms .selected strong').textContent==='Garage'""")
    print(path.name, "PASS 24 delayed chart changes, stable layout, controls and room")

    # One sensor may cover several rooms. A numeric position cannot identify
    # the selection once a metric is missing, shared or ordered differently.
    js("""()=>{
      const rows=ui.d.pages.apps.climate.find(g=>g.name==='Main').rows;
      const garage=rows.find(r=>r.name==='Garage');
      const first=rows.find(r=>r.temp && r.humidity && r!==garage);
      window.restoreRows=()=>{first.humidity=window.originalHumidity};
      window.originalHumidity=first.humidity;
      first.humidity=garage.humidity;
      refresh("floorPlot:Main:humidity");
    }""")
    js("complete()")
    assert js("""()=>{
      const chart=ui.stack.at(-1).chart;
      return chart.indoor[chart.selected].names.length>1 &&
        chart.indoor[chart.selected].names.includes("Garage")
    }""")
    js("restoreRows();refresh('floorPlot:Main:dew')")
    js("complete()")
    assert js("ui.$('.chart-rooms .selected strong').textContent==='Garage'")
    js("""async()=>{
      refresh("floorPlot:Main:temp");
      const older=response;
      refresh("floorPlot:Main:humidity");
      pendingHistory.pop().finish();
      await response;
      pendingHistory.pop().fail();
      await older;
    }""")
    assert js("""ui.$('.chart-date > span').textContent==='%' &&
      !ui.$('.history-status') && ui.$('.chart-rooms .selected strong').textContent==='Garage'""")
    for status, message in [
        ("fail", "History unavailable"),
        ("empty", "No recorded history"),
    ]:
        js("refresh('period:24')")
        js("how=>complete(how)", status)
        assert message in js("ui.$('.history-status').textContent")
        assert js("!ui.$('.studyGraph .chartArea')")
    js("refresh('period:168')")
    js("complete()")
    assert js("!!ui.$('.cursor') && !ui.$('.history-status')")
    js("refresh('period:24');ui.hide()")
    js("complete()")
    assert js(
        "!ui.stack.length && !ui.$('.studyGraph') && !ui.$('#sheet').style.height"
    )
    print(
        path.name,
        "PASS shared sensors, stale replies, empty history, failure and dismissal",
    )
    assert not errors, errors
    tab.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = launch(pw)
        for name in sys.argv[1:]:
            inspect(browser, Path(name).resolve())
            check_chart_refresh(browser, Path(name).resolve())
        browser.close()
