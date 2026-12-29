"""Beta acceptance at exact layout boundaries and across data transitions."""

from browser_helpers import OUT, launch, make, sync_playwright, wait_for_view

with sync_playwright() as pw:
    browser = launch(pw)
    page = make(browser, w=390, h=844)
    js = page.evaluate
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    js("ui.go(d.home)")

    def resize(width, height=844):
        """Change the viewport and let the responsive layout catch up."""
        # Resizing the same page also exercises the layout code that runs when a phone rotates.
        page.set_viewport_size({"width": width, "height": height})
        wait_for_view(page)
        js("ui.size()")

    for w in [320, 359, 360, 361, 519, 520, 521, 759, 760, 761, 1119, 1120, 1121, 1280]:
        resize(w)
        result = js("""()=>{const root=ui.shadowRoot,$=ui.$,dot=$('.position'),r=el=>el.getBoundingClientRect(),dock=$('#dock');
        return {size:$('#app').dataset.size, count:dot.children.length, active:dot.querySelectorAll('.current').length,
        passive:!dot.querySelector('button,a,[tabindex]')&&!dot.closest('button'), dock:[...dock.querySelectorAll('button')].every(x=>r(x).height>=48&&r(x).width>=48),
        safe:r(dock).bottom<=innerHeight-11, fit:$('#app').scrollWidth<innerWidth+2,
        inert:!$('.ent-title[data-a]')&&!$('.ent .volume'), pad:r(dot).left>=r(dot.previousElementSibling).right-1&&r(dot).right<=r(dot.nextElementSibling).left+1}}""")
        assert result.pop("size") == (
            "compact"
            if w < 360
            else "phone"
            if w < 520
            else "medium"
            if w < 760
            else "wide"
            if w < 1120
            else "desktop"
        ), (w, result)
        assert (
            result["count"] == 7 and result["active"] == 1 and all(result.values())
        ), (w, result)
    print(
        "PASS 14 boundary widths, passive indicators, slim dock, safe gap and scene actions"
    )
    resize(390)
    for k in ["rooms", "apps", "security"]:
        js("async k=>{ui.go(k);await ui.act('nav')}", k)
        assert js(
            """k=>ui.$('#sheetTitle').textContent==='Quick Navigation'&&ui.shadowRoot.querySelectorAll('.jump-utility').length===3&&ui.shadowRoot.querySelectorAll('#sheet .selected').length===1&&ui.$('#sheet .selected').dataset.a==='go:'+k""",
            k,
        )
        js("ui.hide()")
    js("ui.go('apps');ui.act('setup')")
    js("ui.act('studio:open')")
    assert js("ui.studio?.step===0"), js("ui.stack")
    js("ui.act('studio:check')")
    assert js("ui.studio?.step===6")
    js("ui.act('studio:home')")
    js("ui.act('studio:edit:mainstay')")
    for i in range(1, 6):
        assert js(
            """i=>ui.studio.step===i && ['In Ensemble','In Home Assistant','Ready when'].every(x=>ui.$('.body').textContent.includes(x))""",
            i,
        ), (i, js("ui.studio.error"))
        if i == 3:
            page.screenshot(path=str(OUT / "studio-controls.png"))
        js("ui.act('studio:next')")
    assert js("ui.studio.step===7 && !historyRows.length"), js("ui.studio.error")
    js("ui.act('studio:save')")
    assert js("!historyRows.length")
    print(
        "PASS three utility selections, Home Check, five guided steps and zero equipment commands"
    )
    js("ui.hide();ui.act('climateRoom:kitchen')")
    js("ui.act('inspect:0')")
    assert js(
        "ui.$('.inline-reading .chartArea')!==null&&ui.$('.inline-reading').textContent.includes('Average')"
    ), js("ui.$('.body').textContent.slice(0,190)")
    js("ui.act('inspect:1')")
    assert js("ui.shadowRoot.querySelectorAll('.inline-reading').length===1")
    js("ui.act(ui.$('.inline-reading .wide').dataset.a)")
    assert js("ui.stack.at(-1).data[0].length===72")
    js("ui.act('period:720')")
    assert js("ui.stack.at(-1).hours===720")
    js("ui.h.config={...ui.h.config,time_zone:'America/New_York'}")
    for day, length in [("2025-03-09", 23), ("2025-11-02", 25)]:
        js("ui.act('dates:choose')")
        # Select the year separately so this check also works near a calendar year boundary.
        page.locator("#chart-year").select_option(day[:4])
        page.locator("#chart-month").select_option(day[5:7])
        target = page.locator(f'[data-a="dates:day-{day}"]')
        target.tap()
        assert page.locator('[data-a="dates:apply"]').is_disabled()
        target.tap()
        assert js("ui.$('.date-apply span').textContent==='1 day'")
        js("ui.act('dates:apply')")
        assert js("ui.stack.at(-1).hours") == length
    js("ui.act('period:24')")
    resize(1280, 1040)
    assert js("!!ui.$('.companion .chartArea') && ui.stack.at(-1).hours===24"), js(
        "[ui.geometry,ui.$('.pager').getBoundingClientRect(),ui.stack.at(-1).data[0].length]"
    )
    page.screenshot(path=str(OUT / "comparison-wide.png"))
    resize(759, 540)
    assert js(
        "!ui.$('.companion')&&!!ui.$('#sheet .chartArea')&&ui.stack.at(-1).hours===24"
    )
    js("ui.act('back')")
    assert js("!!ui.$('.inline-reading')")
    print(
        "PASS inline metrics, full graph, rolling month, both DST boundaries, wide comparison and folded return"
    )
    js("ui.hide();ui.go('security');ui.act('security:windows')")
    assert js(
        """()=>{const s=ui.d.pages.security,id=s.groups.windows[0];ui.d.events={};ui.activity.latest={};states[id].last_changed=new Date().toISOString();ui.draw();return ui.$('.body').textContent.includes("Time unknown")}"""
    )
    assert js("""()=>{const sec=ui.d.pages.security,a=ui.activity; a.events.clear();
    for(const group of ['smoke','doors']){
     const id=sec.groups[group][0];ui.mergeEvents(a,[0,1].map(m=>({id,state:'on',time:new Date(Date.now()-m*1000).toISOString()})));
    }
    // H4 combines distinct adjacent sensors only. Never merge two reports
    // from one contact, and never merge smoke or other safety events.
    const access=ui.recentView('access'), safety=ui.recentView('safety');
    if([access,safety].some(html=>html.includes('data-run="event-')||html.split('data-sensor=').length!==3))return false;
    a.events.clear();
    const first=sec.groups.windows[0],second='binary_sensor.test_kitchen_window';
    sec.locations[second]=sec.locations[first]='kitchen';
    a.categories.set(second,'windows');
    const now=new Date();now.setHours(11,10,0,0);
    if(+now>Date.now())now.setDate(now.getDate()-1);
    ui.mergeEvents(a,[first,second].map((id,i)=>({id,state:'on',time:new Date(+now-i*60000).toISOString()})));
    const merged=ui.recentView('access');
    return merged.split('data-sensor=').length===2&&merged.includes('data-run="event-')&&merged.includes(' – ')}""")
    print(
        "PASS unknown duration after gaps, access grouping and independent safety alerts"
    )
    assert not errors, errors
    browser.close()
