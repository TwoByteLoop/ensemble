"""Test playback icon identity, Devices and the offline TV focus scenario."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright


def check(browser, path):
    """Check the visible player, app artwork and device notices on the test page."""
    errors = []
    page = make(browser, path, 412, 808)
    page.on("pageerror", lambda e: errors.append(str(e)))
    js = page.evaluate
    assert js("""() => {
      window.av = d.pages[d.home].av;
      window.sel = (s) => ui.$(s);
      window.face = (s) => sel(s + ' .media-icon');
      window.first = ui.media(d.home).appId;
      const icon = face('.playing'), rect = icon.getBoundingClientRect();
      return first && icon.dataset.app === first && icon.querySelector('svg') &&
        rect.width === 46 && rect.height === 46 &&
        rect.right < sel('.playing .label').getBoundingClientRect().left;
    }""")
    page.locator(".playing").tap()
    page.wait_for_selector("#sheet .track .media-icon")
    assert js("""() => {
      const r = face('.track'), box = r.getBoundingClientRect();
      return r.dataset.app === first && box.width === 32 && box.height === 32 &&
        box.right < sel('.track span').getBoundingClientRect().left &&
        !sel('.track').matches(':disabled');
    }""")
    # Only an example that simulates keyboard focus can open the keyboard automatically.
    if js("!!fixture.simulateKeyboard"):
        page.locator(".pad").tap()
        page.wait_for_selector("#keys")
        assert js("ui.shadowRoot.activeElement === sel('#keys')")
        page.locator("#keys").fill("offline tv search")
        page.keyboard.press("Enter")
        page.wait_for_function(
            "() => !sel('#keys') && ui.keyboardFocus(d.home)==='off'"
        )
        assert js("!JSON.stringify(historyRows).includes('offline tv search')")
    assert js("""() => {
      states[av.apple].state = 'paused';
      ui.paint();
      return face('.track').classList.contains('paused') &&
        face('.track').dataset.app === first &&
        face('.playing').dataset.app === first && sel('.playing').innerText.includes('Paused');
    }""")
    page.locator("#sheet .track").tap()
    page.wait_for_selector(".full-title")
    assert js("""() => face('.full-title').dataset.app === first &&
        sel('.full-title').innerText.includes('Paused')""")
    assert js(r"""async () => {
      await ui.act('back');
      await ui.act('sources:' + d.home);
      const sheet = sel('#sheet');
      return sheet.querySelectorAll('.equipment-item').length === 3 &&
        !/Connections|Haptic|Preferences|remote\.|media_player\./i.test(sheet.innerText) &&
        !sel('.equipment-warning') && !sel('#hapticChoice');
    }""")
    assert js("""() => {
      item(av.appleRemote, 'unavailable');
      ui.paint();
      const card = sel('.equipment-item[data-player=apple]');
      return card.querySelector('.equipment-warning')?.innerText.includes('Remote unavailable') &&
        card.querySelector('[data-a^="key:"]').disabled &&
        !sel('.equipment-item[data-player=google] .equipment-warning') &&
        !sel('#sheet').innerText.includes(av.appleRemote);
    }""")
    assert js("""() => {
      item(av.appleRemote, 'off');
      ui.paint();
      return !sel('.equipment-warning') && !sel('.device-actions [data-a^="key:"]').disabled &&
        ui.avDiagnostics(av).includes(av.appleRemote);
    }""")
    assert js("""() => {
      ui.d.admin = false;
      if (ui.avDiagnostics(av)) return false;
      ui.hide();
      Object.assign(states[av.apple].attributes, {
        source:'Other service', app_name:'Other service', media_title:'Other program'
      });
      ui.paint();
      const icon = face('.playing');
      return icon.dataset.app === '' && icon.dataset.source === 'apple' &&
        icon.querySelector('svg') !== null && !sel('.playing').innerText.includes('undefined');
    }""")
    assert not errors, errors
    page.close()
    print(
        path.name,
        "PASS playback icons, pause, sources, outage recovery and diagnostics",
    )


if __name__ == "__main__":
    with sync_playwright() as p:
        b = launch(p)
        for name in sys.argv[1:] or [
            Path(__file__).resolve().parents[1] / "docs/index.html"
        ]:
            check(b, Path(name).resolve())
        b.close()
