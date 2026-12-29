"""Exercise 0.12 controls with real browser input against the local example."""

from browser_helpers import OUT, launch, make, sync_playwright, wait_for_view


def exercise(browser):
    """Run gesture, history and formatting checks on the supplied area profile."""
    tab = make(browser, w=390, h=844)
    js = tab.evaluate
    errors = []
    tab.on("pageerror", lambda ex: errors.append(str(ex)))
    client = tab.context.new_cdp_session(tab)

    def shot(name):
        """Save a local screenshot of the current dashboard state."""
        tab.screenshot(path=str(OUT / ("review-" + name + ".png")))

    def drag(selector, axis, start, end):
        """Wait for any earlier gesture to finish before beginning this drag."""
        wait_for_view(tab)
        control = tab.locator(selector).first
        control.scroll_into_view_if_needed()
        box = control.bounding_box()
        for i in range(8):
            f = start + (end - start) * i / 7
            x = box["x"] + box["width"] * (f if axis == "x" else 0.4)
            y = box["y"] + box["height"] * (f if axis == "y" else 0.5)
            client.send(
                "Input.dispatchTouchEvent",
                {
                    "type": "touchStart" if not i else "touchMove",
                    "touchPoints": [{"x": x, "y": y}],
                },
            )
            tab.wait_for_timeout(18)
        client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        tab.wait_for_function(
            "()=>!ui.g && !ui.adjustments?.size && !ui.busy && !ui.update"
        )

    # Log one completed adjustment even when several live samples are sent.
    js("ui.go(d.home)")
    start = js("ui.groupFill(d.home).level")
    drag("#scene .demo-fill", "y", 0.25, 0.61)
    assert js(
        "start=>historyRows.length===1 && ui.groupFill(d.home).level<start && !ui.stack.length",
        start,
    ), js("historyRows")
    js("ui.act('light:'+d.home+':off')")
    js("ui.paint()")
    drag("#scene .demo-fill", "y", 0.85, 0.15)
    assert js("""()=>ui.groupFill(d.home).on && historyRows.length===3 &&
        Object.entries(d.pages[d.home].lighting).every(([id,l])=>
         !!ui.level(id)===!!(l.dim&&(l.starter==='native'||l.starter>0)))""")
    js("ui.act('lights:'+d.home)")
    assert js("!!ui.$('.ribbon input')")
    js("ui.act('light:'+d.home+':default')")
    js("ui.paint()")
    start = js("ui.groupFill(d.home).level")
    drag("#sheet .ribbon", "x", 0.8, 0.6)
    assert js(
        "start=>ui.groupFill(d.home).level<start && historyRows.length===5", start
    )
    assert js(
        """!d.pages[d.home].fan || !ui.$('#sheet input[data-range="device:'+d.pages[d.home].fan+'"]')"""
    )
    shot("lights")
    assert js("""async ()=>{
        const input=ui.$('#sheet .ribbon input'),key=input.dataset.range;
        const original=mock.callService;
        let finish;
        mock.callService=()=>new Promise(resolve=>finish=resolve);
        const job=ui.commitLevel(input,42);
        ui.paint();
        const held=ui.requestedLevel(key,90)===42 && ui.$('#sheet .ribbon input').value==='42';
        mock.callService=original;
        finish();
        await job;
        return held && !ui.adjustments.size;
    }""")
    print(
        "PASS vertical scene dim, off to defaults, horizontal group drag after recall, delayed feedback"
    )

    js("ui.go('security')")
    js("ui.act('recent')")
    tab.wait_for_function("() => ui.activity.loaded>0")
    js("ui.draw(true)")
    assert js("ui.$('.body').querySelectorAll('[data-sensor]').length>=12")
    shot("recent")
    for category in ("access", "safety", "occupancy"):
        js("key=>ui.act('recent:'+key)", category)
        assert js("ui.stack.length===1 && !!ui.$('[data-sensor]')")
    js("""()=>{const s=d.pages.security, ids=s.groups.windows;
        for(const id of ids){item(id,'off');s.labels[id]='Window 1'}
        item(ids[0],'on');ui.d.pages.security=s;ui.hide();return ui.act('security:windows')}""")
    assert js("""()=>{const s=ui.d.pages.security;
      const ids=s.groups.windows;
      return ui.$('.body').querySelectorAll('[data-sensor]').length===ids.length+1 &&
        ui.$('[data-sensor]').textContent.includes(s.areaInfo[s.locations[ids[0]]].name) &&
        ui.securitySummary(s).includes("1 window")}""")
    shot("window-groups")
    js("ui.go('rooms')")
    assert js(
        "ui.physicalFloors()===3 && ui.areas().some(a=>d.directory[a].floor==='Other')"
    )
    print(
        "PASS contact summary, grouped inventory, three floors and history categories"
    )

    js("ui.go('apps')")
    js("ui.act('atmosphere')")
    y = tab.locator(".atmo-tabs").first.bounding_box()["y"]
    offset = js(
        """()=>{const body=ui.$('.body');body.scrollTop=122;return body.scrollTop}"""
    )
    assert offset > 0
    js("ui.act('atmosphere:air')")
    assert abs(tab.locator(".atmo-tabs").first.bounding_box()["y"] - y) < 1
    assert js("""()=>{const air=ui.d.pages.apps.air.Kitchen;item(air['CO₂'],'0');
      delete air.VOC;item(air['PM2.5'],'3.57');ui.draw();
      return Array.from(ui.$('[data-a="airRoom:kitchen"]').querySelectorAll("span"),el=>el.textContent).join('|')==='0|—|3.6'
          &&!ui.$('.metric-list').textContent.includes('AQI')}""")
    shot("missing-values")
    js("ui.act('atmosphere:climate')")
    assert js("ui.$('.body').scrollTop") == offset
    js("ui.act('climateRoom:kitchen:humidity')")
    assert js("ui.stack.at(-1).data[0].length===72")
    js("ui.act('period:24')")
    assert js("ui.stack.at(-1).data[0].length===24")
    drag(".chartArea", "x", 0.33, 0.71)
    assert js("!!ui.$('.cursor circle') && ui.stack.length===2")
    shot("inspection")
    js("ui.act('back')")
    assert js("ui.$('.body').scrollTop") == offset
    assert js("""()=>{const p=ui.d.pages.apps.atmosphere;
        p.chart_ranges={climate:'30d'};return ui.rangeHours([],'climate')===720 &&
        ui.rangeHours([],'comparison')===168 && ui.rangeHours([],'air_quality')===24}""")
    print(
        "PASS stationary tabs, scroll restoration, absent and zero cells, ranges and interactive cursor"
    )

    assert js("""()=>{ui.go('retreat');ui.go('apps');ui.depart();ui.resume(ui.d,true);
        if(ui.page!=='apps'||ui.last!=='retreat'||ui.stack.length)return false;
        const saved=ui.preference('resume'),scope=ui.scope;
        ui.scope+='second:';ui.resume(ui.d,true);
        if(ui.page!==d.home)return false;
        ui.scope=scope;ui.preference('resume',{...saved,at:Date.now()-31*60000});
        ui.resume(ui.d,true);
        if(ui.page!==d.home)return false;
        ui.resume({...ui.d,resumeMinutes:-1},true);
        return ui.page==='apps'&&ui.last==='retreat'}""")
    js("ui.go(d.home)")
    js("""()=>{states[d.pages[d.home].av.apple].attributes.media_title='Long title '.repeat(18);
        return ui.act('remote:'+d.home)}""")
    js("ui.act('playingInfo:'+d.home)")
    assert js(
        "ui.$('.full-title').textContent.includes('Long title '.repeat(18).trim())"
    )
    shot("full-title")
    js("ui.act('back')")
    assert js("!!ui.$('.pad')")
    assert js("""()=>{let haptic=0; ui.addEventListener('haptic',()=>haptic++);
      ui.options.preview=false;ui.d.haptics=true;ui.feedback('','up');
      if(!ui.$('.pad .pulse')||haptic)return false;
      ui.feedback('','ok');ui.options.preview=true;return haptic===0}""")
    assert not errors, errors
    print(
        "PASS user scope, return timeout, always resume, Now Playing, back, visual feedback only"
    )
    tab.close()


with sync_playwright() as pw:
    browser = launch(pw)
    exercise(browser)
    browser.close()
