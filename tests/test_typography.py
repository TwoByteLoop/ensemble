"""Check rendered V1 typography in one or more isolated profile previews."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright

# Viewport, then scene title, menu title, weather, primary, support, dock and section.
# These are independent of the implementation's CSS properties.
SCALES = {
    (320, 568): [32, 27, 23, 16, 13, 12, 12],
    (360, 800): [36, 31, 26, 17, 14, 13, 12.5],
    (390, 844): [39, 31, 26, 17, 14, 13, 12.5],
    (430, 932): [43, 31, 26, 17, 14, 13, 12.5],
    (448, 891): [43, 31, 26, 17, 14, 13, 12.5],
    (844, 390): [28, 25, 22, 16, 13, 12, 12],
    (1067, 800): [51, 34, 28, 18, 15, 14, 13],
    (1280, 800): [60, 34, 28, 18, 15, 14, 13],
}

CHECK = """async ([scale, zoom]) => {
  const [title, menu, weather, primary, support, dock, section] = scale;
  document.documentElement.style.fontSize = (16 * zoom) + 'px';
  await document.fonts.ready;
  ui.size();
  const issues = [];
  let count = 0;
  function check(parent, selector, size, weight, uppercase = false) {
    const nodes = parent.querySelectorAll(selector);
    const path = (ui.stack.at(-1)?.[0] || ui.page) + ' ' + selector;
    if (!nodes.length) issues.push([path, 'missing']);
    for (const node of nodes) {
      count++;
      const s = getComputedStyle(node);
      if (Math.abs(parseFloat(s.fontSize) - size * zoom) > .02 ||
          Number(s.fontWeight) !== weight ||
          !s.fontFamily.startsWith('"Ensemble Inter"') ||
          (uppercase && s.textTransform !== 'uppercase')) {
        issues.push([path, s.fontSize, s.fontWeight, s.fontFamily, s.textTransform]);
      }
    }
  }

  const root = ui.shadowRoot;
  const home = ui.d.order.find(k => ui.d.pages[k].av && ui.media(k).title);
  if (!home) throw Error('Expected an active player in this offline fixture');
  ui.hide();
  for (const key of ui.d.order) {
    ui.go(key);
    const slide = root.querySelector('#scene .slide:not([inert])');
    if (!slide || slide.querySelector('h1')?.textContent !== ui.d.pages[key].title) {
      throw Error('Expected the active title on ' + key);
    }
    check(slide, 'h1', title, 700);
    if (ui.d.pages[key].area) {
      check(slide, '.roomline', primary, 400);
      check(slide, '.readings', primary, 400);
      check(slide, '.quick strong', primary, 700);
      check(slide, '.quick small', support, 400);
      if (slide.querySelector('.nearby')) {
        check(slide, '.nearby h3', section, 700, true);
        check(slide, '.near span:last-child', support, 400);
      }
      if (key === home) check(slide, '.playing strong', primary, 700);
    }
    if (key === 'rooms') check(slide, '.room-card strong', primary, 700);
    if (key === 'apps') check(slide, '.app-group .entry strong', primary, 700);
    if (key === 'security') check(slide, '.security-grid .entry strong', primary, 700);
  }
  ui.go(home);
  check(root, '#head .weather', weather, 700);
  check(root, '#dock button.chosen span', dock, 700);
  check(root, '#dock button:not(.chosen) span', dock, 400);
  for (const [action, selector, size, weight] of [
    ['lights:' + home, '.group-label', primary, 700],
    ['pick:' + home, '.sources button', primary, 700],
    ['remote:' + home, '.track span', primary, 700],
    ['sources:' + home, '.device-head strong', primary, 700],
    ['setup', '.line strong', primary, 700],
    ['studio:open', '.studio-form .task', primary, 400],
    ['weather', '.section h3', section, 700],
    ['nav', '.jump-utility strong', primary, 700]
  ]) {
    ui.hide();
    await ui.act(action);
    const sheet = ui.$('#sheet');
    if (sheet.dataset.panel !== action.split(':')[0]) {
      throw Error('Missing sheet ' + action);
    }
    check(sheet, 'h2', menu, 700);
    check(sheet, selector, size, weight);
    if (action === 'remote:' + home) {
      // Both Back and Close occupy space in a nested Entertainment heading.
      await ui.act('pick:' + home);
      check(sheet, '.sheetTop [data-a="back"] + .av-heading h2', menu, 700);
      const heading = sheet.querySelector('h2');
      const range = document.createRange();
      range.selectNodeContents(heading);
      const text = range.getBoundingClientRect();
      const box = heading.getBoundingClientRect();
      if (text.left < box.left - 1 || text.right > box.right + 1) {
        issues.push(['nested menu heading overflow', text.width, box.width]);
      }
    }
  }
  ui.hide();
  return {count, issues};
}"""


def inspect(browser, path):
    """Measure regular and enlarged type against the same screen roles."""
    for (width, height), scale in SCALES.items():
        page = make(browser, path, width, height)
        try:
            for zoom in (1, 1.2):
                result = page.evaluate(CHECK, [scale, zoom])
                assert not result["issues"], (width, height, zoom, result["issues"][:8])
                print(
                    "PASS", path.name, width, height, zoom, result["count"], "elements"
                )
        finally:
            page.close()


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    with sync_playwright() as pw:
        browser = launch(pw)
        for source in sys.argv[1:]:
            inspect(browser, Path(source).resolve())
        browser.close()
