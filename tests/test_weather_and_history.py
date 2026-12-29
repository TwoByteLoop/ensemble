"""Offline weather and history checks. Pass one or more demo HTMLs, with or without environment fixtures."""

import os
import sys
from pathlib import Path

from browser_helpers import wait_for_view
from playwright.sync_api import sync_playwright


def inspect(browser, path):
    """Exercise information panels and collect any failed expectations."""
    page = browser.new_page(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True,
        reduced_motion="reduce",
        timezone_id="America/New_York",
        locale="en-US",
    )
    errors = []
    failures = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(3500)
    page.goto(path.resolve().as_uri())
    page.wait_for_function('()=>typeof ui!=="undefined"&&ui.d?.pages')
    ev = page.evaluate
    wait_for_view(page)
    ev("document.fonts.ready")

    def go(action):
        """Open a fresh panel from the current page."""
        ev("async action=>{ui.hide();await ui.act(action)}", action)
        wait_for_view(page)

    def act(action):
        """Run a follow-up action inside the same panel."""
        ev("action=>ui.act(action)", action)
        wait_for_view(page)

    def check(label, ok, detail=None):
        """Evaluate a browser condition or use a value already measured."""
        if isinstance(ok, str):
            ok = ev(ok)
        if not ok:
            failures.append(label)
        print(path.name, "PASS" if ok else "FAIL", label, detail or "", flush=True)

    demo = ev("!!fixture.demo_environment")
    ev("ui.go('security')")
    page.wait_for_function("()=>ui.activity?.loaded>0")
    wait_for_view(page)
    check(
        "H2 category order",
        """()=>[...ui.shadowRoot.querySelectorAll('.security-grid button')].map(x=>x.dataset.a.slice(9)).join()==='smoke,water,occupancy,garage,doors,windows'""",
    )
    check(
        "H2 B3 3 × 2 + strip",
        """()=>{const cards=[...ui.shadowRoot.querySelectorAll('.security-grid button')].map(b=>b.getBoundingClientRect()),strip=ui.$('.recent-entry').getBoundingClientRect();return new Set(cards.map(r=>r.x)).size===3 && new Set(cards.map(r=>r.y)).size===2&&Math.min(...cards.map(r=>r.height))>=111&&strip.y-cards[5].bottom>=8&&strip.bottom<=ui.$('#dock').getBoundingClientRect().top-8}""",
    )
    check(
        "H2 one latest event",
        """ui.shadowRoot.querySelectorAll('[data-a=recent]').length===1 && !!ui.$('.recent-entry small')""",
    )
    if demo or ev("!!fixture.demo_activity"):
        check(
            "H2 demo confirmed Window",
            "ui.$('.recent-entry small').textContent.includes('Kitchen')",
        )
    page.locator('.security-grid [data-a="security:windows"]').tap()
    wait_for_view(page)
    check(
        "H3 summary + inventory default expansion",
        """ui.$('.sensor-head').textContent.includes("DurationSince")&&!!ui.$('details[open] .sensor-table')&&!!ui.$('details:not([open]) .sensor-table')""",
    )
    # The public demo supplies a known timeline. Only make checks about specific events when the
    # example includes that data.
    if demo or ev("!!fixture.demo_activity"):
        check(
            "H3 aligned known times",
            """()=>{const h=ui.$(".sensor-head"),a=ui.$(".sensor-record");return a.querySelector(".duration")?.innerText.includes("min")&&Math.abs(h.lastElementChild.getBoundingClientRect().right-a.querySelector('time').getBoundingClientRect().right)<1&&Math.abs(h.children[1].getBoundingClientRect().right-a.querySelector('.duration').getBoundingClientRect().right)<1}""",
        )
    else:
        check(
            "H3 unconfirmed time",
            "ui.$('.sensor-record').textContent.includes('Time unknown')",
        )
    check(
        "H3 old dates and invalid evidence",
        """()=>{
      const id=ui.d.pages.security.groups.windows[0], before=ui.d.events;
      ui.d.events={[id]:{state:'on',time:new Date(Date.now()-86400000*3).toISOString()}};ui.draw(true);
      const old=ui.$('.sensor-record time')?.textContent.includes(String(new Date(Date.now()-86400000*3).getFullYear()));
      ui.d.events[id].uncertain=true;ui.draw(true);
      const unknown=!!ui.$('.sensor-record .unknown-time');
      ui.d.events=before; ui.draw(true);return old&&unknown
    }""",
    )
    go("recent")
    check(
        "H4 day guide and no competing dividers",
        """()=>{const row=ui.$('.day-timeline .line');return row&&getComputedStyle(row.closest('.day-timeline'),'::before').width==='1px'&&getComputedStyle(row).borderBottomWidth==='0px'&&row.previousElementSibling.matches('time')&&row.getBoundingClientRect().height<=65}""",
    )
    ev("ui.$('.body').scrollTop=90")
    y = ev("ui.$('.body').scrollTop")
    act("recent:occupancy")
    act("recent:all")
    check("H4 filter scroll", y > 0 and abs(ev("ui.$('.body').scrollTop") - y) < 2)
    go("weather")
    check(
        "A4 forecast location comes from label or geography",
        """!!ui.$('.wx-location [data-glyph=wxPin]') &&
        ui.$('.wx-location').textContent === (ui.d.weatherLocation || ui.d.weatherArea || 'Home forecast')""",
    )
    check(
        "A4 single current observation",
        "ui.weather().temp===ui.$('.wx-temp').textContent && !!ui.$('summary .wx-now') && !ui.$('.hourly').innerText.includes('Now')",
    )
    check(
        "A4 daily length and zero precipitation",
        "ui.shadowRoot.querySelectorAll('.day-row').length===7&&ui.$('.list').textContent.includes('0%')",
    )
    page.locator(".wx-now").tap()
    page.locator("details[data-run=conditions][open] .wx-facts").wait_for()
    check(
        "A4 current card opens",
        """ui.$('details[data-run=conditions]').open && ui.$('details[data-run=conditions]').innerText.includes("Humidity")&&ui.$('details[data-run=conditions]').innerText.includes("Wind")""",
    )
    if demo:
        check(
            "A4 simulated source and observation",
            """()=>{const x=ui.$('details[data-run=conditions]').innerText;return x.includes("Demo weather station")&&x.includes("Observed")&&x.includes('UV index')}""",
        )
    else:
        check(
            "A4 unknowns omitted",
            """!ui.$('details[data-run=conditions]').innerText.includes('Observed') && !ui.$('details[data-run=conditions]').innerText.includes("Demo weather station")""",
        )
    check(
        "A4 update never reported as observation",
        """()=>{
     const state=ui.h.states[ui.d.weather],original=state.attributes.observation_time,updated=state.last_updated;
     state.attributes.observation_time=null;state.last_updated=new Date(Date.now()-120000).toISOString();
     const content=ui.forecastView();state.attributes.observation_time=original;state.last_updated=updated;
     return !content.includes("Observed")&&content.includes("Home Assistant updated");
    }""",
    )
    check(
        "A4 value before label",
        "ui.$('[data-run=conditions] .line .label strong').textContent.endsWith('%') && ui.$('[data-run=conditions] .line .label small').textContent==='Humidity'",
    )
    page.locator(".wx-now").tap()
    page.wait_for_function("()=>!ui.$('[data-run=conditions]').open")
    check("A4 current card closes", "!ui.$('details[data-run=conditions]').open")
    go("atmosphere")
    check(
        "A1 first floor and repeated headers",
        "ui.$('.metric-floor details').open && ui.shadowRoot.querySelectorAll('.metric-floor').length===ui.shadowRoot.querySelectorAll('.metrics-head').length",
    )
    check(
        "A1 continuous aligned targets",
        """()=>{const list=ui.$('.metric-list'),h=list.querySelector('.metrics-head'),buttons=[...list.querySelectorAll('button')];return buttons.every((b,i)=>b.getBoundingClientRect().height>=44&&(!i||b.getBoundingClientRect().top-buttons[i-1].getBoundingClientRect().bottom>=7.99)&&getComputedStyle(b).boxShadow==='none'&&[...b.children].every((c,j)=>Math.abs(c.getBoundingClientRect().right-h.children[j].getBoundingClientRect().right)<1))}""",
    )
    act("atmosphere:air")
    act("airRoom:kitchen")
    act("inspect:0")
    check(
        "A3 one inline chart",
        "ui.shadowRoot.querySelectorAll('.inline-reading .chartArea').length===1 && ui.$('.inline-reading').textContent.includes('Average')",
    )
    # Read the instruction on the visible button so the test follows the same selected reading
    # as a tap.
    act(ev("ui.$('.inline-reading .wide').dataset.a"))
    check(
        "A2 room CO₂ chart and periods",
        """ui.stack.at(-1)[2]==='co2' && [...ui.shadowRoot.querySelectorAll('.chart-period button')].map(x=>x.textContent).join()==='24 Hours,7 Days,Last Month,Custom' && ui.shadowRoot.querySelectorAll('.chart-date button').length===1""",
    )
    check(
        "A2 configured three-day range remains available",
        """()=>{const settings=ui.d.pages.apps.atmosphere, original=settings.chart_ranges;
        settings.chart_ranges={climate:'72h'};
        const hours=ui.rangeHours([], 'climate');
        settings.chart_ranges=original;
        return hours===72}""",
    )
    check(
        "A2 outside conditional",
        ev("!!ui.$('.outside')") == demo
        and ev("!ui.$('.chartArea [stroke-dasharray]')"),
    )
    act("period:720")
    check(
        "15 rolling 30 days",
        "ui.stack.at(-1).hours===720 && ui.stack.at(-1).data[0].length===720",
    )
    if demo:
        stats = ev("ui.$('.atmo-metrics').innerText")
        bounds = ev("ui.$('.chartArea').textContent")
        act("outside:co2")
        check(
            "A2 ice blue dotted comparison",
            """()=>{const line=ui.$('.chartArea [stroke-dasharray]');return line&&line.getAttribute('stroke')==='#88caff'&&line.getAttribute('stroke-linecap')==='round'&&parseFloat(line.getAttribute('stroke-dasharray'))<1}""",
        )
        check(
            "A2 rescale and indoor-only stats",
            stats == ev("ui.$('.atmo-metrics').innerText")
            and bounds != ev("ui.$('.chartArea').textContent"),
        )
        act("trace:1")
        act("outside:co2")
        act("outside:co2")
        check(
            "A2 explicit re-enable after hiding",
            "!!ui.$('.chartArea [stroke-dasharray]') && !ui.stack.at(-1).hidden.has(1)",
        )
        act("climateRoom:kitchen:pm25")
        check(
            "A2 scope and period retained",
            "ui.stack.at(-1).hours===720&&!!ui.$('.outside')&&!ui.$('.chartArea [stroke-dasharray]')",
        )
        act("climateRoom:kitchen:co2")
        check("A2 prior selection restored", "!!ui.$('.chartArea [stroke-dasharray]')")
        act("outside:co2")
        check(
            "A2 restored indoor scale", bounds == ev("ui.$('.chartArea').textContent")
        )
        check(
            "A2 blocked mismatched units",
            """()=>{const a=ui.attr(ui.d.pages.apps.air.Outside['CO₂']);const orig=a.unit_of_measurement;a.unit_of_measurement='ppb';const r=ui.overlayPlan(['climateRoom','kitchen','co2']);a.unit_of_measurement=orig;return !r.available}""",
        )
        go("floorPlot:Main:co2")
        check(
            "A2 separate floor scope",
            "!!ui.$('.outside')&&!ui.$('.chartArea [stroke-dasharray]')",
        )
    for floor, n in [("Main", 2), ("Upstairs", 3)]:
        go("floorPlot:" + floor + ":co2")
        colors = ev("ui.stack.at(-1).chart.colors")
        act("highlight:1")
        check(
            f"A3 {n} rooms preserve colors",
            len(colors) == n
            and ev("ui.stack.at(-1).chart.colors") == colors
            and ev("ui.shadowRoot.querySelectorAll('.chart-rooms button').length") == n
            and ev("""!!ui.$('.chartArea path[stroke-width="3"]')"""),
        )
        act("trace:1")
        check(
            f"A3 {n} rooms hide selected",
            ev(
                "ui.stack.at(-1).hidden.has(1)&&ui.stack.at(-1).chart.points[1].length===0"
            ),
        )
    go("floorPlot:Main:humidity")
    check(
        "A3 floor band and selection",
        "!!ui.$('[data-a=band]')&&ui.shadowRoot.querySelectorAll('.chart-rooms button').length>=4",
    )
    act("highlight:1")
    act("band")
    check("A3 All lines", "ui.stack.at(-1).allLines&&ui.stack.at(-1).selected===1")
    act("trace:0")
    check(
        "A3 hide trace",
        "ui.stack.at(-1).hidden.has(0)&&ui.$('[data-a=\"trace:0\"]').getAttribute('aria-pressed')==='false'",
    )
    check("A3 Room range label", "ui.$('[data-a=band]').textContent==='Room range'")
    act("band")
    check(
        "A3 band restores prior selection",
        "!ui.stack.at(-1).allLines&&ui.stack.at(-1).selected===1&&ui.stack.at(-1).hidden.has(0)",
    )
    check("Browser exceptions", not errors, errors)
    page.close()
    return failures


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    failures = [inspect(browser, Path(file)) for file in sys.argv[1:]]
    browser.close()
assert failures and not any(failures), failures
