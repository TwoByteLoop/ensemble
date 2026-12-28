"""Independently measure the Phase 9 visuals. Supply the two offline previews."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright


def show(page, key="mainstay", action=""):
    """Show one of the views selected for visual comparison."""
    page.evaluate(
        """async ([k,a])=>{ui.hide();ui.go(k);ui.size();if(a) await ui.act(a)}""",
        [key, action],
    )
    page.wait_for_timeout(250)


def measure_guide(page, selector, factor):
    """Measure the alignment of the vertical guide next to an expanded list."""
    values = page.evaluate(
        """([selector,factor])=>{
          const group=ui.$(selector), parent=group.previousElementSibling;
          const panel=group.closest('#sheet');
          for (const el of panel.querySelectorAll('button,span,strong,small,b,h2,h3,div,p,output,summary')) {
            if (factor===1 || ![...el.childNodes].some(c=>c.nodeType===3 && c.textContent.trim())) continue;
            if (!el.dataset.retestSize) el.dataset.retestSize=parseFloat(getComputedStyle(el).fontSize);
          }
          for (const el of panel.querySelectorAll('[data-retest-size]'))
            el.style.setProperty('font-size',factor*el.dataset.retestSize+'px','important');
          const r=group.getBoundingClientRect(),p=parent.getBoundingClientRect();
          const s=getComputedStyle(group,'::before');
          const buttons=[...group.querySelectorAll('button')].filter(b=>b.offsetWidth&&b.offsetHeight);
          return [r.left-p.left,r.right-p.right,s.width,s.left,s.backgroundColor,s.pointerEvents,
              group.scrollWidth-group.clientWidth,buttons.length,
              buttons.filter(b=>Math.min(b.offsetWidth,b.offsetHeight)<44).map(b=>[b.className,b.offsetWidth,b.offsetHeight])];
        }""",
        [selector, factor],
    )
    assert (
        values[:6] == [18, 0, "1px", "-9px", "rgba(255, 250, 243, 0.2)", "none"]
        and values[6] <= 1
        and not values[8]
    ), (selector, factor, values)
    return values[7]


def inspect(page):
    """Check the supplied preview at the selected screen size."""

    def tap(selector):
        """Activate the matching control before measuring the result."""
        page.locator(selector).first.tap()
        page.wait_for_timeout(300)

    show(page, "security")
    icons = page.evaluate("""()=>[...ui.shadowRoot.querySelectorAll('.layout-status .entry .disc svg')].map(svg=>{
        const r=svg.getBoundingClientRect(),btn=svg.closest('button');
        return [r.width,r.height,parseFloat(getComputedStyle(svg).strokeWidth),Math.min(btn.offsetWidth,btn.offsetHeight)]
    })""")
    assert len(icons) == 6 and all(
        row[:3] == [24, 24, 1.8] and row[3] >= 44 for row in icons
    ), icons
    head = []
    for action in (
        "lights:mainstay",
        "pick:mainstay",
        "remote:mainstay",
        "sources:mainstay",
    ):
        show(page, action=action)
        head.append(
            page.locator("#sheet h2").first.evaluate("""h=>{
            const css=getComputedStyle(h);
            return [css.fontSize,css.fontWeight,css.lineHeight];
        }""")
        )
    assert len(set(map(tuple, head))) == 1 and head[0][1] == "700", head

    for factor in (1, 1.2):
        show(page, action="pick:mainstay")
        tap(".watch-options")
        assert not page.locator("#sheet .body > .sources").count()
        tap(".watch-options")
        n = measure_guide(page, ".body > .sources", factor)
        tap(".change-player")
        n += measure_guide(page, ".body > .app-options", factor)
        show(page, action="climateRoom:kitchen")
        tap('[data-a="inspect:0"]')
        n += measure_guide(page, ".inline-reading", factor)
        print(
            "PASS",
            page.viewport_size["width"],
            head[0],
            factor,
            "3 guides,",
            n,
            "child buttons, 6 security icons",
        )

    show(page, "apps")
    names = page.evaluate("""()=>{
      const rows=[];
      for (const e of ui.shadowRoot.querySelectorAll('.app-group .entry strong')){
        if(!e.offsetWidth || !['Atmosphere','Calendar'].includes(e.innerText.trim()))continue;
        const normal=parseFloat(getComputedStyle(e).fontSize);
        for (const factor of [1,1.2]){
          e.style.setProperty('font-size',normal*factor+'px','important');
          const range=document.createRange();range.selectNodeContents(e);
          const box=e.closest('button').getBoundingClientRect(), r=range.getBoundingClientRect();
          rows.push([e.innerText,factor,range.getClientRects().length,
                Math.min(r.left-box.left,box.right-r.right)]);
        }
      }
      return rows;
    }""")
    assert len(names) == 4 and all(
        line == 1 and margin >= 0 for _, _, line, margin in names
    ), names
    print("PASS Apps names", page.viewport_size["width"], "ordinary and enlarged")


def fold_scroll(page):
    """Force a reflow in the same JS task, before a pending scroll event."""
    for previous, current in ((None, 37), (12, 37), (37, 0)):
        show(page, "apps", "floorPlot:Main:humidity")
        if previous is not None:
            page.evaluate("y=>ui.$('.companion').scrollTop=y", previous)
            page.wait_for_function(
                "y=>ui.scrollAnchors.get(ui.$('.companion'))?.y===y", arg=previous
            )
        values = page.evaluate(
            """y=>{
          const pane=ui.$('.companion');
          pane.scrollTop=y;
          const prior=pane.scrollTop;
          ui.style.width='759px';
          const reflow=pane.scrollTop;
          ui.size();
          const saved=ui.stack.at(-1).sideY;
          const inline=!ui.$('.companion') && !!ui.$('#sheet .chartArea');
          ui.style.removeProperty('width');
          ui.size();
          return [prior,reflow,saved,ui.$('.companion').scrollTop,inline];
        }""",
            current,
        )
        assert values == [current] * 4 + [True], (previous, current, values)
        print("PASS fold before scroll event", previous, current, values)
    for w in [1280, 1120]:
        page.set_viewport_size({"width": w, "height": 610})
        page.wait_for_timeout(170)
        page.evaluate("ui.size()")
        width = page.evaluate("ui.$('.companion').getBoundingClientRect().width")
        if w == 1280:
            wide = width
        else:
            assert wide > width and width == 568, (wide, width)
    print("PASS wide panel resizes", wide, width)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    with sync_playwright() as pw:
        browser = launch(pw)
        for path in sys.argv[1:]:
            print(Path(path).name)
            for w, h in ((320, 568), (390, 844), (448, 860), (844, 390)):
                tab = make(browser, Path(path).resolve(), w, h)
                inspect(tab)
                tab.close()
            # Leave at least 37px of scroll range even with compact chart labels.
            tab = make(browser, Path(path).resolve(), 1120, 595)
            fold_scroll(tab)
            tab.close()
        browser.close()
