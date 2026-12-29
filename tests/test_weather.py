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
      return ui.$('.wx-location').textContent === (ui.d.weatherArea || 'Home forecast') &&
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
    assert ev("!ui.studio")
    box = pin.bounding_box()
    finger("Start", box["x"] + 16, box["y"] + 16)
    # Release as soon as the weather editor opens. Check it stays open after release.
    page.wait_for_function("()=>ui.studio?.weatherOnly && !!ui.$('.studio-form')")
    finger("End")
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
    assert pin.text_content() == ev("ui.d.weatherArea || 'Home forecast'")
    # A source change clears the draft override. Back cancels without saving.
    pin.press("Shift+F10")
    label.fill("Local label")
    find(".studio-form select").select_option(second)
    assert label.input_value() == ""
    action("back")
    assert ev("ui.d.weather") == first and not ev("ui.studio")
    old = ev("ui.forecast.daily[0].temperature")
    pin.press("Shift+F10")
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
    # No site name, stale location, or edit affordance for a non-administrator.
    ev("""async()=>{
      ui.d.admin=false;ui.d.weatherArea='';ui.h.config.location_name='Installation name';
      ui.draw(); await ui.act('studio:weather');
    }""")
    assert pin.text_content() == "Home forecast"
    assert ev(
        "!ui.studio && !ui.$('button.wx-location') && !ui.$('#sheet').innerText.includes('Installation name')"
    )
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
    print(
        file.name, "PASS compact weather, touch paging, reviewed settings and fallback"
    )


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = launch(pw)
        for path in sys.argv[1:]:
            run(browser, Path(path))
        browser.close()
