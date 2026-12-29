"""Verify navigation labels, targets and safe insets when text grows to 200%."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright

# Each row gives width, height and the bottom space reserved for phone navigation, in pixels.
SIZES = [
    (320, 568, 0),
    (360, 740, 0),
    (390, 844, 0),
    (412, 808, 36),
    (448, 891, 36),
    (520, 660, 0),
    (844, 390, 0),
    (1280, 800, 0),
]

# The browser applies the selected text scale and inset before measuring the labels and touch
# targets.
CHECK = """async ([scale,inset]) => {
  ui.hide();
  document.documentElement.style.fontSize=16*scale+'px';
  ui.$('#app').style.setProperty('--platform-bottom',inset+'px');
  ui.size();
  await document.fonts.ready;
  const errors=[];
  const dock=ui.$('#dock');
  const rect=x=>x.getBoundingClientRect();
  const labels=['Home','All Rooms','Apps','Security'];
  const ids=['home','go:rooms','go:apps','go:security'];
  for(const [i, key] of [ui.d.home,'rooms','apps','security'].entries()) {
    ui.go(key);
    const bounds=rect(dock);
    const buttons=[...dock.querySelectorAll('button')];
    const fail=why=>errors.push([key,why]);
    if (buttons.length!==4 || !buttons[i].matches('.chosen')) fail('active button');
    if(dock.scrollWidth>dock.clientWidth+1 || dock.scrollHeight>dock.clientHeight+1 ||
      bounds.left<11.9 || bounds.right>innerWidth-11.9 || bounds.bottom>innerHeight-inset-11.9)
      fail('dock bounds');
    const rows=new Set(buttons.map(x=>rect(x).top)).size;
    if(scale<=1.2 && (rows!==1 || bounds.height!==60)) fail('ordinary dock size');
    if(scale===2 && innerWidth<=412 && rows!==2) fail('large text reflow');
    const main=ui.$('#scene .slide:not([inert]) main');
    if(main && rect(main).bottom>bounds.top-7.9) fail('scene clearance');
    for(const [j,button] of buttons.entries()) {
      const label=button.querySelector('span'), target=rect(button), box=rect(label);
      if(button.dataset.a!==ids[j] || label.textContent!==labels[j]) fail('order or name');
      if(Math.min(target.width,target.height)<47.99) fail('touch size');
      if(box.left<target.left-.5 || box.right>target.right+.5 ||
         box.top<target.top-.5 || box.bottom>target.bottom+.5 ||
         label.scrollWidth>label.clientWidth+1 || label.scrollHeight>label.clientHeight+1 ||
         parseFloat(getComputedStyle(label).fontSize)<12*scale-.1) fail('label '+j);
      if(j>0) {
        const previous=rect(buttons[j-1]);
        if(target.top===previous.top ? target.left<previous.right+7.9 : target.top<previous.bottom+7.9)
          fail('reading order or gap');
      }
    }
  }
  await ui.act('security:occupancy');
  if(rect(ui.$('#sheet')).bottom>rect(dock).top-7.9) errors.push('sheet clearance');
  ui.hide();
  return errors;
}"""


def inspect(browser, path):
    """Test each dock choice at the requested text scales and viewport sizes."""
    page = make(browser, path)
    errors = []
    page.on("pageerror", lambda fault: errors.append(str(fault)))
    for w, h, inset in SIZES:
        page.set_viewport_size({"width": w, "height": h})
        for scale in (1, 1.2, 1.5, 1.75, 2):
            issues = page.evaluate(CHECK, [scale, inset])
            if issues:
                errors.append((w, h, scale, issues))
    page.close()
    assert not errors, errors[:6]
    print("PASS", path.name, "40 dock layouts, four selections and sheet clearance")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = launch(pw)
        for source in sys.argv[1:] or ["docs/index.html"]:
            inspect(browser, Path(source).resolve())
        browser.close()
