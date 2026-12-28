"""Exercise the v3 interface using a fresh browser with no upstream connections."""

from browser_helpers import OUT, launch, make, sync_playwright

with sync_playwright() as pw:
    browser = launch(pw)
    failures = []

    def observe(tab):
        """Attach listeners before loading the preview so early errors are included."""
        tab.on("pageerror", lambda e: failures.append(str(e)))
        tab.on("websocket", lambda ws: failures.append(ws.url))

        def blocked(route):
            """Record an unexpected network request and stop it."""
            failures.append(route.request.url)
            route.abort()

        tab.route("https://**", blocked)
        tab.route("http://**", blocked)

    tab = make(browser, w=390, h=844, observe=observe)
    js = tab.evaluate

    def panel(action):
        """Dismiss the previous sheet before opening the requested panel."""
        js("async a=>{ui.hide();await ui.act(a)}", action)
        assert js("ui.stack.at(-1)?.[0]") == action.split(":")[0], action
        assert js("ui.$('.body').scrollWidth-ui.$('.body').clientWidth") <= 1, action

    def shot(label):
        """Save a view for local review."""
        tab.screenshot(path=str(OUT / ("app-" + label + ".png")))

    def tap(action):
        """Activate an action through its rendered button."""
        tab.locator(f'[data-a="{action}"]').last.tap()

    js("ui.go('apps')")
    shot("apps")
    assert js(
        "Array.from(ui.shadowRoot.querySelectorAll('.app-group h3'),x=>x.textContent)"
    ) == ["Residence", "Lifestyle"]
    assert js("!!ui.$('.backstage')")
    panel("atmosphere")
    shot("climate")
    panel("atmosphere:air")
    shot("air")
    panel("climateRoom:kitchen:humidity")
    assert not js("!!ui.$('.atmo-chart path[stroke-dasharray]')")
    js("ui.act(ui.$('.outside').dataset.a)")
    assert js("!!ui.$('.atmo-chart path[stroke-dasharray]')")
    shot("humidity")
    panel("floorPlot:Main:dew")
    assert js(
        "ui.stack.at(-1).data.length>=5 && ui.stack.at(-1).data.every(a=>a.length===168)"
    )
    shot("floor")
    tap("highlight:1")
    assert js("ui.stack.at(-1).selected===1")
    tap("band")
    assert js("ui.stack.at(-1).allLines")
    tap("trace:1")
    assert js("ui.stack.at(-1).hidden.has(1)")
    panel("airRoom:kitchen")
    assert not js("ui.resolveTrend(['trend','compare'])")
    panel("trend:air:0:0")
    assert js("ui.plot[0].length===24")
    panel("calendar")
    shot("calendar")
    assert js("ui.$('.body').innerText.includes('Family dinner')")
    panel("setup")
    # The lab intentionally assigns one extra physical light in either profile.
    assert js("""()=>{const extra=d.unassigned.lounge;
      return extra.length===1 && extra[0]==='light.demo_extra_control' &&
      !d.pages.lounge.lighting[extra[0]] && ui.$('.body').textContent.includes('Available to add') &&
      ui.$('.body').textContent.includes(extra[0])}""")
    panel("active")
    shot("active")
    for n in js("Object.keys(d.pages.security.groups)"):
        panel("security:" + n)
    for area in js("Object.keys(d.directory)"):
        panel("room:" + area)
    for key in js("d.order.slice(0,4)"):
        js("k=>{ui.hide();ui.go(k)}", key)
        shot(key)
        for kind in ("destination", "lights", "readings"):
            panel(kind + ":" + key)
        shot("read-" + key)
        if js("k=>!!d.pages[k].av", key):
            panel("pick:" + key)
            assert js("ui.shadowRoot.querySelectorAll('.stream button').length===11")
            if key == "mainstay":
                shot("services")
                assert js(
                    "ui.shadowRoot.querySelectorAll('.sources button').length===7"
                )
        if key == "lounge":
            panel("lights:lounge")
            js(
                "(async ui=>{for(const b of ui.shadowRoot.querySelectorAll('#sheet .disclose[aria-expanded=false]'))await ui.act(b.dataset.a)})(ui)"
            )
            shot("zones")
            assert js("""ui.$('.body').textContent.includes('Stair Lights')===
              (Object.keys(d.pages.lounge.lighting).length===6)""")
        for preset in js("k=>d.pages[k].presets", key):
            js("async ([k,p])=>{await ui.act('light:'+k+':'+p)}", [key, preset])
            assert js("([k,p])=>d.moods[k]===p", [key, preset])
            js("async ([k,p])=>{await ui.act('light:'+k+':'+p)}", [key, preset])
            assert not js("k=>d.moods[k]", key)
    js("ui.hide();ui.go('mainstay')")
    panel("remote:mainstay")
    shot("remote")
    js("ui.hide();ui.go('rooms')")
    shot("rooms")
    js("ui.go('security')")
    shot("security")
    # An alternate room may reuse a sensor. Only one curve per source.
    assert js("""()=>{const app=ui.d.pages.apps,g=app.climate[0],args=['floorPlot','Main','dew'];
    const initial=ui.overlayPlan(args).series.length;
    g.rows.push({...g.rows[0],name:'Shared'});
    const plan=ui.overlayPlan(args);
    return plan.series.length===initial&&plan.series[0].names.length===2}""")
    js("ui.go('apps');ui.d.pages.apps.air={};ui.paint()")
    panel("atmosphere")
    assert not js('ui.$(".body").textContent.includes("Air Quality")')
    js(
        "ui.hide(); ui.d.admin=false; ui.d.pages.apps.items=ui.d.pages.apps.items.filter(i=>!i.admin);ui.paint()"
    )
    assert not js('ui.$("#scene").textContent.includes("Management")')
    assert not failures, failures
    print(
        "PASS directory, security, mood round trips, app and source counts, calendar, history, air/no-air, overlay deduplication and offline isolation"
    )
    browser.close()
