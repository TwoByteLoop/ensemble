"""Measure scene fit with normal, enlarged and long playback labels offline."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright

# Width, height, additional bottom safe area in CSS pixels.
SIZES = [
    (320, 568, 0),
    (360, 640, 0),
    (360, 740, 0),
    (390, 844, 0),
    (412, 760, 36),
    (448, 860, 36),
    (448, 891, 0),
    (520, 660, 0),
    (760, 720, 0),
    (760, 810, 0),
    (844, 390, 0),
    (800, 360, 0),
    (667, 375, 0),
    (568, 320, 0),
    (1280, 800, 0),
]

MEASURE = """async ([scale, inset]) => {
  document.documentElement.style.fontSize = (16 * scale) + 'px';
  ui.$('#app').style.setProperty('--platform-bottom', inset + 'px');
  await document.fonts.ready;
  ui.size();
  const errors = [];
  const media = ui.media;
  let count = 0;
  try {
    for (const key of ui.d.order) {
      const av = ui.d.pages[key].av;
      const titles = av ? ['', 'News', 'Championship game highlights and interviews with the teams before the finals at the stadium'] : [''];
      for (const title of titles) {
        const fail = info => errors.push([key, title.length, info]);
        ui.media = k => k !== key || !av ? media.call(ui, k) :
          (title ? {status:'Apple TV', dest:'apple', playing:true, title, context:'Video · Apple TV'} :
          {status:'Off', title:'', dest:''});
        ui.go(key);
        const slide = ui.$('#scene .slide:not([inert])');
        const dock = ui.$('#dock').getBoundingClientRect();
        const head = ui.$('#head').getBoundingClientRect();
        const $ = sel => slide.querySelector(sel);
        if (!$('h1') || $('h1').textContent !== ui.d.pages[key].title) fail('wrong page');
        if (dock.bottom > innerHeight - inset + .5) fail('bottom inset');
        if (!!$('.playing') !== !!title) fail('playback state');
        if (title) {
          const caption = $('.playing strong');
          const lines = caption.clientHeight / parseFloat(getComputedStyle(caption).lineHeight);
          if (lines > 2.1 || (title.length > 20 && lines < 1.9)) fail('title lines ' + lines);
          if ($('.playing').getBoundingClientRect().top < $('.readings').getBoundingClientRect().bottom)
            fail('playback above climate');
        }
        // All Rooms results scroll independently. No top-level pane should scroll.
        for (const el of [ui.$('#dock'), ...slide.querySelectorAll('main,.hero,.content,.pager,.position')]) {
          if (!el.clientHeight) continue;
          if (el.scrollHeight > el.clientHeight + 1) fail(el.className + ' height +' + (el.scrollHeight-el.clientHeight));
          if (el.scrollWidth > el.clientWidth + 1) fail(el.className + ' width +' + (el.scrollWidth-el.clientWidth));
        }
        for (const label of slide.querySelectorAll('.security-grid strong')) {
          if (!/\\s/.test(label.textContent) &&
              label.clientHeight > 1.5 * parseFloat(getComputedStyle(label).lineHeight))
            fail('split word ' + label.textContent);
        }
        for (const el of slide.querySelectorAll('button')) {
          if (el.closest('.results,.chips,.lighting-access') || !el.getClientRects().length) continue;
          const r = el.getBoundingClientRect();
          if (getComputedStyle(el).pointerEvents === 'none') continue;
          if (r.bottom > dock.top - 7.9 || r.left < -.5 || r.right > innerWidth + .5 ||
              Math.min(r.width, r.height) < 43.95) fail(el.className + ' target');
          if (r.top < head.bottom && !el.matches('.readings,.pager button')) fail(el.className + ' header');
          if (r.top < head.bottom && !el.contains(ui.shadowRoot.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))
            fail(el.className + ' behind header');
        }
        count++;
      }
    }
  } finally { ui.media = media; }
  return {errors, count};
}"""


def exercise(browser, file):
    """Measure how scenes fit at different heights and text settings."""
    page = make(browser, file)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    count = 0
    for width, height, inset in SIZES:
        page.set_viewport_size({"width": width, "height": height})
        for scale in (1, 1.2):
            result = page.evaluate(MEASURE, [scale, inset])
            if result["errors"]:
                errors.append((width, height, scale, result["errors"]))
            count += result["count"]
    page.close()
    assert not errors, errors
    print(
        f"PASS {file.name} · {count} scene layouts including 120% text and safe areas"
    )


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = launch(pw)
        for path in sys.argv[1:] or [
            Path(__file__).resolve().parents[1] / "docs/index.html"
        ]:
            exercise(browser, Path(path).resolve())
        browser.close()
