"""Exercise lighting input, command scheduling and scene membership offline."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright, wait_for_view

INIT = """()=>{
  window.calls=[];
  window.homeKey=d.home;
  window.sceneLights=Object.keys(d.pages[d.home].lighting);
  window.fixtureId=sceneLights[0];
  const service=mock.callService.bind(mock);
  mock.callService=async (domain, action, data)=>{
    if (action==='set_lighting') {
      calls.push({...data, at:performance.now()});
      if (window.pauseNext) {
        window.pauseNext=false;
        await new Promise(resolve=>window.continueSample=resolve);
      }
    }
    return service(domain,action,data);
  };
  window.resetLevel=value=>{
    sceneLights.forEach(id=>light(id,id===fixtureId ? value : 0));
    calls.length=0;ui.hide();ui.go(homeKey);ui.paint();
  };
  resetLevel(35);
}"""


def controls(browser, path):
    """Exercise the tile and individual lamp rows through touch input."""
    tab = make(browser, path, 412, 808)
    errors = []
    tab.on("pageerror", lambda err: errors.append(str(err)))
    ev = tab.evaluate
    ev(INIT)
    wait = tab.wait_for_timeout
    until = tab.wait_for_function
    tile = tab.locator(".quick.light .big").first
    mouse = tab.mouse

    def rest():
        """Wait until the dashboard is ready to accept another gesture."""
        until(
            "()=>!ui.g && !ui.lightTap && !ui.update && !ui.busy && !ui.adjustments?.size"
        )
        wait_for_view(tab)

    def point(loc, fx=0.4, fy=0.5):
        """Choose a position relative to the real bounding box of a control."""
        box = loc.bounding_box()
        return box["x"] + fx * box["width"], box["y"] + fy * box["height"]

    def double(loc, panel):
        """Tap the same point twice inside the double-tap window."""
        x, y = point(loc)
        for _ in range(2):
            tab.touchscreen.tap(x, y)
        wait_for_view(tab, panel=panel)
        # A stray single tap can still fire after the menu appears.
        wait(370)

    def active_value():
        """Read the brightness shown by the active control."""
        return ev("Number(ui.$('.fill.adjusting input').value)")

    tile.tap()
    until("()=>calls.length===1 && !ui.groupFill(homeKey).on")
    rest()
    assert ev("calls[0].operation==='toggle' && !ui.stack.length")
    tile.tap()
    until("()=>calls.length===2 && ui.groupFill(homeKey).on")
    rest()
    assert ev("""sceneLights.every(id=>{
      const s=d.pages[homeKey].lighting[id].starter;
      return !!ui.level(id)===(s==='native'||s>0);
    })""")
    ev("resetLevel(35)")
    double(tile, "lights")
    assert ev("!calls.length&&ui.stack.at(-1)?.[0]==='lights'")
    tab.locator("#sheet .disclose").first.tap()
    # Display order is alphabetical. Target the dimmer set to 35% by the fixture.
    fixture = ev("fixtureId")
    lamp = tab.locator(f'#sheet .device.fill-row .devbtn[data-a="dev:{fixture}"]')
    lamp.wait_for()
    lamp.scroll_into_view_if_needed()
    double(lamp, "lamp")
    assert ev("!calls.length&&ui.stack.at(-1)?.[0]==='lamp'")
    tab.locator('.lamp-adjust [data-a$=":5"]').tap()
    rest()
    assert ev("calls.length===1&&calls[0].device===fixtureId&&ui.level(fixtureId)===40")
    tab.keyboard.press("Escape")
    assert ev("ui.stack.at(-1)?.[0]==='lights'")
    print(
        "PASS single tap, defaults, no toggle on either double tap, individual ±5% and return"
    )

    ev("resetLevel(35)")
    x, y = point(tile, 0.33, 0.89)
    mouse.move(x, y)
    mouse.down()
    # Duration here is the input being tested. No move may send a command.
    wait(385)
    assert ev("!!ui.$('.demo-fill.adjusting .dim-tile') && !calls.length")
    assert active_value() == 35
    mouse.up()
    wait(330)
    assert ev("!ui.$('.fill.adjusting')&&!calls.length&&!ui.stack.length")
    mouse.down()
    wait(50)
    delta = 8 + tile.bounding_box()["height"] * 0.2
    mouse.move(x, y - delta)
    until("()=>calls.length && ui.level(fixtureId)===55")
    assert active_value() == 55 and ev("calls[0].final===false")
    mouse.up()
    rest()
    assert ev(
        "calls.at(-1).final && calls.at(-1).level===55 && !ui.$('.fill.adjusting')"
    )
    x, y = point(tile, 0.42, 0.82)
    mouse.move(x, y)
    mouse.down()
    wait(340)
    assert active_value() == 55
    mouse.move(x, y + delta)
    mouse.up()
    rest()
    assert ev("ui.level(fixtureId)===35 && calls.at(-1).level===35")
    print(
        "PASS stationary hold, live 35→55 before release and 55→35 from a new touch point"
    )

    ev("resetLevel(35);window.pauseNext=true")
    x, y = point(tile, 0.25, 0.75)
    mouse.move(x, y)
    mouse.down()
    mouse.move(x, y - 18)
    until("()=>!!window.continueSample")
    mouse.move(x, y - 45, steps=12)
    mouse.move(x, y - 25, steps=4)
    final = active_value()
    mouse.up()
    # The first sample is blocked. Observe the entire interval for an early second call.
    wait(135)
    assert ev("calls.length===1 && !ui.$('.fill.adjusting')")
    ev("window.continueSample()")
    rest()
    assert ev(
        """v=>calls.length===2 && calls[1].final && calls[1].level===v &&
      calls[1].dim_session===calls[0].dim_session && calls[1].dim_step===1 && ui.level(fixtureId)===v""",
        final,
    )
    ev("resetLevel(35)")
    mouse.move(x, y)
    mouse.down()
    for dy in range(12, 44, 2):
        mouse.move(x, y - dy)
        wait(16)
    assert ev("""calls.length>=2 && calls.every((c,i)=>!c.final &&
      (!i || c.at-calls[i-1].at>=96))""")
    mouse.up()
    rest()
    assert ev("calls.filter(x=>x.final).length===1 && calls.at(-1).final")
    print(
        "PASS slow-response coalescing, rate limit, final priority and no stale snap-back"
    )

    ev("resetLevel(35);ui.act('lights:'+homeKey)")
    wait_for_view(tab, panel="lights")
    row = tab.locator(".ribbon").first
    x, y = point(row, 0.15, 0.5)
    mouse.move(x, y)
    mouse.down()
    wait(350)
    assert ev("!!ui.$('.ribbon.adjusting[data-label=right] .dim-bulb svg')")
    old = ev("ui.$('.ribbon.adjusting .dim-track').getBoundingClientRect().x")
    mouse.move(*point(row, 0.78, 0.5), steps=5)
    assert ev(
        "!!ui.$('.ribbon.adjusting[data-label=left] .dim-percent') && !!ui.$('.dim-name')"
    )
    assert old == ev("ui.$('.ribbon.adjusting .dim-track').getBoundingClientRect().x")
    mouse.up()
    rest()
    assert ev(
        "!ui.$('.dim-name')&&!ui.$('.fill.adjusting')&&ui.$('#sheetTitle').innerText==='Lights'"
    )
    ev("resetLevel(35)")
    x, y = point(tile, 0.7, 0.5)
    mouse.move(x, y)
    mouse.down()
    mouse.move(x - 154, y, steps=5)
    mouse.up()
    until("()=>ui.page===d.order[1] && !ui.settling")
    assert ev("!calls.length && ui.page===d.order[1] && !ui.stack.length")
    print(
        "PASS centered track, visible bulb, finger-aware percentage, header restoration and scene swipe"
    )

    ev("""async ()=>{
      resetLevel(35);
      const group=d.pages[homeKey].lighting;
      const starters=sceneLights.filter(id=>group[id].starter>0||group[id].starter==='native');
      for(const id of starters) light(id,35);
      const id=window.otherId='light.demo_unassigned_lamp';
      const area=d.devices[fixtureId].area;
      for (const [i,dev] of Object.entries(d.devices))
        if(dev.kind==='light'&&!group[i]) item(i,'off');
      d.devices[id]={...d.devices[fixtureId],area,name:'Extra Lamp'};
      states[id]={...states[fixtureId]};light(id,72);
      await ui.sync();ui.paint();
      return ui.act('lights:'+homeKey);
    }""")
    wait_for_view(tab, panel="lights")
    assert ev("""()=> {
      const p=d.pages[homeKey], area=d.devices[otherId].area;
      const lamps=ui.inventory().get(area).get('light');
      return ui.$('.quick.light .quick-text small').innerText==='3 on' &&
        ui.$('.other-lights h3').textContent==='Other Lights · 1 on' &&
        ui.$('.body').textContent.includes('Scene Lights · 3 on') &&
        lamps.has(otherId) && lamps.has(fixtureId) && ui.listedLights().includes(otherId) &&
        ui.listedLights().length===4 && !p.lighting[otherId];
    }""")
    ev("ui.act('light:'+homeKey+':off')")
    rest()
    assert ev("ui.level(otherId)===72 && sceneLights.every(id=>!ui.level(id))")
    tab.locator('.other-lights [data-a="dev:light.demo_unassigned_lamp"]').tap()
    rest()
    assert ev("calls.at(-1).device===otherId && !ui.level(otherId)")
    ev("""async ()=>{for(const [id, dev] of Object.entries(d.devices))
      if(dev.kind==='light' && !d.pages[homeKey].lighting[id]) dev.hidden=true;await ui.sync();ui.paint()}""")
    assert ev("!ui.$('.other-lights')")
    assert not errors, errors
    tab.close()
    print(
        "PASS 3 scene + 1 other, physical counts, What's On, targeted commands and empty section"
    )


def onoff_group(browser, path):
    """A discovered light helper keeps its switch-only UI after every preset."""
    tab = make(browser, path, 412, 808)
    errors = []
    tab.on("pageerror", lambda err: errors.append(str(err)))
    ev = tab.evaluate
    # Use the public demo's existing helper and the HA projection for on/off
    # members. The registry and permission tests exercise discovery itself.
    room, helper = ev("""async () => {
      const [key, scene] = Object.entries(d.pages).find(([, page]) =>
        Object.keys(page.lighting || {}).some(id => states[id]?.attributes.entity_id?.length));
      const ids = Object.keys(scene.lighting);
      const id = ids.find(i => states[i].attributes.entity_id?.length);
      if (d.devices[id].on_off_only) throw Error("Unexpected manual override");
      for (const i of ids) light(i, 0);
      const attrs = states[id].attributes;
      if (id.startsWith("light.demo_")) {
        attrs.supported_color_modes = ["onoff"];
        delete attrs.brightness;
        d.devices[id].dim = scene.lighting[id].dim = false;
      }
      if (attrs.supported_color_modes?.join() !== "onoff" || d.devices[id].dim || scene.lighting[id].dim)
        throw Error("Expected a discovered on/off group");
      await ui.sync();
      ui.go(key);
      await ui.act("lights:" + key);
      return [key, id];
    }""")
    button = tab.locator(f'#sheet [data-a="dev:{helper}"]')

    def check(expected):
        """Wait until the expected lighting state appears in the page."""
        tab.wait_for_function(
            "([id,state])=>states[id].state===state && !ui.lightTap && !ui.busy && !ui.update",
            arg=[helper, expected],
        )
        assert button.count() == 1
        assert button.evaluate(
            """el => !el.closest('.device').querySelector('input,.dim-scale')"""
        )
        assert ev(
            """id => !('brightness' in states[id].attributes) && !ui.dimmerDevice(id)
              && states[id].attributes.entity_id.every(member => !ui.d.devices[member])""",
            helper,
        )

    check("off")
    if ev("id => !!fixture.iconPaths?.[d.devices[id].nativeIcon]", helper):
        assert button.locator("ha-icon svg path").count() == 1
    button.tap()
    check("on")
    assert ev("key => !ui.groupFill(key).slider", room)
    button.tap()
    check("off")
    for mood, expected in (("movie", "on"), ("calm", "off"), ("max", "on")):
        tab.locator(f'#sheet [data-a="light:{room}:{mood}"]').tap()
        check(expected)
    button.dblclick()
    tab.wait_for_function("()=>ui.stack.at(-1)?.[0]==='lamp'")
    assert not tab.locator(
        '#sheet input[data-range], #sheet [data-a^="level:"]'
    ).count()
    assert not errors, errors
    tab.close()
    print(
        "PASS on/off group, single control, tap and presets without a slider or brightness steps"
    )


if __name__ == "__main__":
    with sync_playwright() as pw:
        b = launch(pw)
        for name in sys.argv[1:] or [
            Path(__file__).resolve().parents[1] / "docs/index.html"
        ]:
            print(Path(name).name)
            controls(b, Path(name).resolve())
            onoff_group(b, Path(name).resolve())
        b.close()
