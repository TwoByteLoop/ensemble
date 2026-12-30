"""Exercise Weather E in isolated HTML previews, without a Home Assistant connection."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright


def run(browser, file):
    """Test current conditions, forecasts and changes of weather source."""
    page = make(browser, file.resolve(), 412, 808)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    ev = page.evaluate
    find = page.locator

    def action(key):
        """Activate the requested action from the weather sheet."""
        find(f'button[data-a="{key}"]').tap()

    ev("""()=>{
      window.calls=[];
      ui.h.callService=(...args)=>calls.push(args);
      ui.studioRequest=(...args)=>calls.push(args);
    }""")
    ev("ui.act('weather')")
    first, second = ev(
        "[ui.d.weather, Object.keys(ui.d.weatherChoices).find(k=>k!==ui.d.weather)]"
    )
    assert first and second
    assert ev("""()=>{
      const now = ui.$('.wx-now'), hourly = ui.$('.hourly'), body = ui.$('.body');
      return ui.$('.wx-location').textContent === (ui.d.weatherArea || 'Home') &&
        !!ui.$('.wx-location [data-glyph=wxPin]') &&
        parseFloat(getComputedStyle(ui.$('.wx-temp')).fontSize) === 39 &&
        !!now.querySelector('[data-glyph=wxRise]') && !!now.querySelector('[data-glyph=wxFall]') &&
        now.innerText.includes('Feels like') && !!now.querySelector('.wx-symbol') &&
        Math.round(hourly.clientWidth / ui.$('.wx-hour').getBoundingClientRect().width) === 5 &&
        ui.shadowRoot.querySelectorAll('.day-row i').length === 7 &&
        ui.shadowRoot.querySelectorAll('.day-row em').length === 1 &&
        ui.$('.list').innerText.includes('0%') && body.scrollHeight <= body.clientHeight+1;
    }""")
    action("forecastPage:1")
    page.wait_for_function("()=>ui.$('.hourly').scrollLeft>50")
    action("forecastPage:-1")
    page.wait_for_function("()=>ui.$('.hourly').scrollLeft<1")
    # Real touch input, including scrolling inside the sheet.
    touch = page.context.new_cdp_session(page)

    def finger(kind, x=0, y=0):
        """Send one simulated touchscreen event."""
        touch.send(
            "Input.dispatchTouchEvent",
            {"type": "touch" + kind, "touchPoints": [{"x": x, "y": y}] if x else []},
        )

    y = find(".hourly").bounding_box()["y"] + 30
    # The first tap during a fling can stop scrolling instead of opening conditions.
    # Arm before swiping so a short scroll cannot finish before we start listening.
    ev("""() => {
      const hours = ui.$('.hourly');
      window.hourlySettled = false;
      hours.addEventListener('scrollend', function settled() {
        // Ignore any pending event from the earlier return to the first hour.
        if (hours.scrollLeft <= 50) return;
        hours.removeEventListener('scrollend', settled);
        window.hourlySettled = true;
      });
    }""")
    finger("Start", 330, y)
    for x in range(300, 95, -30):
        finger("Move", x, y)
        page.wait_for_timeout(25)
    finger("End")
    page.wait_for_function("()=>window.hourlySettled")
    assert ev("ui.$('.hourly').scrollLeft>50")
    facts = find("details[data-run=conditions][open] .wx-facts")
    find(".wx-now").tap()
    facts.wait_for(state="visible")
    assert "Humidity" in facts.inner_text()
    find(".wx-now").tap()
    page.wait_for_function("()=>!ui.$('[data-run=conditions]').open")
    pin = find(".wx-location")
    pin.tap()
    assert ev("!ui.studio && ui.stack.at(-1)[0]==='weatherPlace'")
    action("place:current")
    assert "offline" in find("#sheet .body").inner_text()
    action("back")
    for key in ("Enter", "Space"):
        pin.press(key)
        find('[data-a="place:source"]').wait_for()
        action("back")
    box = pin.bounding_box()
    finger("Start", box["x"] + 16, box["y"] + 16)
    # Long press opens the same location menu as a tap.
    page.wait_for_function("()=>ui.stack.at(-1)?.[0]==='weatherPlace'")
    finger("End")
    action("place:source")
    find(".studio-form").wait_for(state="visible")
    assert ev("ui.studio.weatherOnly")
    # Saving a label must not change the weather station.
    label = find('.studio-form input[maxlength="80"]')
    label.fill("Valley <West> & Lake")
    action("studio:review")
    assert ev("""ui.studio.payload.weather_only && !('scenes' in ui.studio.payload) &&
        ui.studio.payload.weather_location==='Valley <West> & Lake' && !ui.$('west')""")
    assert ev("!ui.d.weatherLocation")
    action("studio:save")
    assert pin.text_content() == "Valley <West> & Lake"
    assert ev("ui.d.weather") == first
    # Home Studio shows the same override. Reset keeps the source.
    ev("ui.hide()")
    ev("ui.act('studio:open')")
    assert label.input_value() == "Valley <West> & Lake"
    action("studio:autoWeather")
    assert label.input_value() == ""
    action("studio:review")
    assert ev("""'scenes' in ui.studio.payload && !ui.studio.payload.weather_only &&
        ui.studio.payload.weather_location===''""")
    action("studio:save")
    ev("ui.hide()")
    ev("ui.act('weather')")
    assert pin.text_content() == ev("ui.d.weatherArea || 'Home'")
    # A source change clears the draft override. Back cancels without saving.
    pin.press("Shift+F10")
    action("place:source")
    label.fill("Local label")
    find(".studio-form select").select_option(second)
    assert label.input_value() == ""
    action("back")
    assert ev("ui.d.weather") == first and not ev("ui.studio")
    old = ev("ui.forecast.daily[0].temperature")
    pin.press("Shift+F10")
    action("place:source")
    find(".studio-form select").select_option(second)
    action("studio:review")
    action("studio:save")
    assert pin.text_content() == ev("ui.d.weatherChoices[ui.d.weather]")
    assert (
        ev("ui.d.weather") == second and ev("ui.forecast.daily[0].temperature") != old
    )
    assert ev("([a,b])=>!ui.watch.includes(a)&&ui.watch.includes(b)", [first, second])
    assert ev("!calls.length && !historyRows.length")
    # A late response from the original source cannot replace the new forecast.
    assert ev("""async()=>{
      let ready=[];
      const send=ui.h.callWS.bind(ui.h);
      ui.h.callWS=msg=>msg.type==='call_service' ?
        new Promise(resolve=>ready.push(()=>resolve(send(msg)))) : send(msg);
      const pending=ui.act('weather');
      await ui.act('studio:weather');
      ui.studio.weather=Object.keys(ui.d.weatherChoices).find(id=>id!==ui.d.weather);
      await ui.act('studio:review');
      ui.h.callWS=send;
      await ui.act('studio:save');
      const saved=ui.forecast;
      ready.forEach(send=>send());
      await pending;
      return ready.length===2 && saved===ui.forecast && saved.daily.length===7;
    }""")
    # The device picker stays available to household members. Shared edits are admin-only.
    ev("""async()=>{
      ui.d.admin=false;ui.d.weatherArea='';ui.h.config.location_name='Installation name';
      delete ui.attr(ui.d.weather).city;delete ui.attr(ui.d.weather).region;
      ui.draw(); await ui.act('studio:weather');
    }""")
    assert pin.text_content() == "Home"
    pin.tap()
    assert ev(
        """!ui.studio && !ui.$('[data-a="place:source"]') && !ui.$('#sheet').innerText.includes('Installation name')"""
    )
    action("back")
    # Missing data never becomes a zero or a high/low for the wrong day.
    ev("""()=>{
      const a=ui.h.states[ui.d.weather].attributes;
      delete a.apparent_temperature;delete a.wind_speed;delete a.uv_index;
      ui.forecast.daily=ui.forecast.daily.slice(1,3);
      ui.forecast.daily[0].precipitation_probability=null;
      ui.forecast.hourly=[];ui.draw();
    }""")
    assert ev("""!ui.$('.wx-quality small, .wx-range, .hourly, .day-row em') &&
        ui.$('.day-row small').textContent==='' && !ui.$('.wx-facts').textContent.includes('Wind')""")
    ev("ui.forecast.daily=[];ui.draw()")
    assert ev(
        "!ui.$('.day-row') && ui.$('.body').innerText.includes('Forecast unavailable')"
    )
    ev("ui.h.states[ui.d.weather].state='unavailable';ui.draw()")
    assert ev("ui.$('.wx-temp').textContent==='—' && !ui.$('.wx-facts')")
    assert not errors, errors
    page.close()
    page = make(browser, file.resolve(), 360, 790)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.evaluate(DEVICE_LOCATION)
    assert not errors, errors
    page.close()
    print(
        file.name, "PASS compact weather, touch paging, reviewed settings and fallback"
    )


# All provider and geolocation calls stay in this isolated browser page.
DEVICE_LOCATION = r"""async()=>{
  const check=(v,desc)=>{if(!v)throw Error(desc)};
  const wait=async()=>{for(let i=0;i<4;i++)await new Promise(r=>setTimeout(r,0))};
  const act=key=>ui.act(key), body=()=>ui.$('.body').textContent;
  const label=()=>ui.$('.wx-location').textContent;
  const readings=[],requests=[],stopped=[];
  const permission={state:"granted"};
  Object.defineProperty(navigator,"permissions",{value:{query:async()=>permission}});
  Object.defineProperty(navigator,"geolocation",{value:{
    watchPosition(success,error){readings.push({success,error});return readings.length},
    clearWatch(id){stopped.push(id)}
  }});
  let fail=false;
  window.fetch=async (url,opts)=>{
    const u=new URL(url);
    check(opts.credentials==="omit"&&opts.referrerPolicy==="no-referrer","No credentials");
    requests.push(u);
    const reply=value=>({ok:true,json:async()=>value});
    if(u.pathname==="/v1/search")return reply({results:[
      {id:1,name:"London",country_code:"CA",admin1:"Ontario",country:"Canada"},
      {id:2,name:"London",country_code:"GB",admin1:"England",country:"United Kingdom"}]});
    if(u.pathname==="/v1/get")return reply({id:2,latitude:51,longitude:0});
    if(fail)return {ok:false};
    const now=Math.floor(Date.now()/1000),day=now-now%86400;
    const series=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
    return reply({timezone:"UTC",current:{time:now,temperature_2m:17,weather_code:2},
      hourly:{time:series(24,i=>now+(i+1)*3600),temperature_2m:series(24,()=>16),weather_code:series(24,()=>0)},
      daily:{time:series(7,i=>day+i*86400),temperature_2m_max:series(7,()=>19),
        temperature_2m_min:series(7,()=>10),weather_code:series(7,()=>2)}});
  };
  ui.options={...ui.options,preview:false};
  ui.preference('weather-location',null);
  await act("weather");const home=label();
  await act("weatherHint");await act("place:city");
  check(!requests.length&&!readings.length&&body().includes("Open-Meteo"),"Disclose first");
  ui.stack.at(-1).text="London";await act("place:search");
  check(body().includes("London, ON")&&body().includes("London, UK"),"Differentiate cities");
  await act("place:choose:1");await wait();
  check(label()==="London, UK"&&ui.$(".wx-temp").textContent==="17°"&&
    ui.shadowRoot.querySelectorAll('.day-row').length===6&&body().includes("16°"),"Complete forecast");
  check(!readings.length&&requests.length===3,"No location permission for city");
  await act("weatherHint");await act("place:label");
  ui.stack.at(-1).text="Away";await act("place:save");await wait();
  check(label()==="Away","Local display name");
  const first=ui.scope;
  ui.hide();ui.scope=first+"second:";await act("weather");await wait();
  check(label()===home&&ui.weatherPreference().mode==="home","Independent device");
  ui.hide();ui.scope=first;await act("weather");await wait();check(label()==="Away","City persists locally");
  await act("weatherHint");await act("place:current");
  check(!readings.length&&body().includes("approximate"),"No tracking before consent");
  await act("place:allow");await wait();
  check(readings.length===1,"Single watcher");
  const move=(n)=>readings.at(-1).success({coords:{latitude:n,longitude:0}});
  await move(40);check(label()==="Current Location","Live forecast");
  const n=requests.length;await move(40.001);check(requests.length===n,"Ignore jitter");
  await move(41);check(requests.length===n+1,"Refresh after movement");
  check(!JSON.stringify(ui.preference("weather-location")).match(/latitude|longitude|point|permission/i),"No location log");
  permission.state="denied";permission.onchange();await wait();
  check(label()===home&&body().includes("Location access")&&stopped.length===1,"Revoked");
  permission.state="granted";ui.hide();await act("weather");await wait();
  check(readings.length===2,"Reopen with preference");ui.hide();
  await move(42);check(stopped.length===2&&requests.length===n+1,"Never track in background");
  await act("weather");await wait();fail=true;await move(43);
  check(label()===home&&body().includes("Showing Home"),"No misleading city label");
  await act("weatherHint");await act("place:home");ui.hide();
  check(ui.weatherPreference().mode==="home","Home restored");
}"""


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = launch(pw)
        for path in sys.argv[1:]:
            run(browser, Path(path))
        browser.close()
