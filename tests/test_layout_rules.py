"""Check adjacent targets across views including collapsed and expanded menus."""

import sys
from pathlib import Path

from browser_helpers import launch, make, save, sync_playwright, wait_for_view

sizes = [
    (390, 844),
    (320, 568),
    (448, 860),
    (844, 390),
    (1120, 740),
    (760, 720),
    (520, 660),
    (360, 740),
    (412, 760),
    (1360, 900),
]
# Visit the same set of screens at each size so a wide layout cannot hide a problem on a narrow
# phone.
cases = [
    "mainstay",
    "retreat",
    "rooms",
    "apps",
    "security",
    "lounge",
    "~pick:mainstay",
    "~remote:mainstay",
    "~sources:mainstay",
    "~lights:lounge",
    "~lights:mainstay",
    "~destination:mainstay",
    "~active",
    "~nav",
    "rooms~room:living_room",
    "~weather",
    "security~recent",
    "~security:windows",
    "~atmosphere",
    "~atmosphere:air",
    "~climateRoom:kitchen:humidity",
    "~floorPlot:Main:dew",
    "apps~setup",
    "apps~studio:open",
    "~readings:mainstay",
    "~keyboard:mainstay:apple",
    "apps~history",
    "apps~profiles",
    "apps~setup+",
    "~weather+",
    "~nav+",
    "~active+",
    "~room:kitchen",
    "~destination:lounge",
    "~security:occupancy",
    "~security:doors",
    "~airRoom:foyer",
    "~climateRoom:kitchen",
    "~recent:access",
    "~calendar",
    "~pick:mainstay+",
]
# The browser knows the final dimensions after fonts and styles have loaded. Return those
# measurements to Python for the report.
inspect = """()=>{
 const root=ui.shadowRoot, sheet=ui.stack.length; const issues=new Set(), targets=[];
 const box=e=>{
   let {top, bottom, left, right}=e.getBoundingClientRect();
   for(let a=e.parentElement;a;a=a.parentElement){
     const s=getComputedStyle(a),r=a.getBoundingClientRect();
     if(s.overflowY!=='visible'){top=Math.max(top,r.top);bottom=Math.min(bottom,r.bottom)}
     if(s.overflowX!=='visible'){left=Math.max(left,r.left);right=Math.min(right,r.right)}
   }
   return {top,bottom,left,right}
 };
 const label=e=>[e.nodeName.toLowerCase(),e.className?.baseVal||e.className,e.dataset.a?.split(':')[0]||e.id].filter(Boolean).join('.');
 for (const e of root.querySelectorAll(sheet?'#sheet *, .companion *, #dock *':'main *,#head *,#dock *')){
   if(e.closest('details:not([open])')&&!e.closest('summary')||e.closest('[inert]')||!e.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
   const r=e.getBoundingClientRect(); if(r.width<1||r.height<1)continue;
   const s=getComputedStyle(e);
   // SVG layout uses viewBox units. CSS client and scroll widths can use different units.
   if(e instanceof SVGTextElement){
     const bounds=e.getBBox(), view=e.ownerSVGElement.viewBox.baseVal;
     if(bounds.x<view.x-1||bounds.x+bounds.width>view.x+view.width+1)issues.add('spill SVG text '+e.textContent);
   }else if(e.clientWidth&&e.scrollWidth>e.clientWidth+2&&s.overflowX!=='auto'&&s.overflowX!=='scroll'&&s.textOverflow!=='ellipsis'&&e.tagName!=='INPUT'&&e.tagName!=='svg')issues.add('spill '+label(e)+' '+(e.scrollWidth-e.clientWidth))
   if((['auto','scroll'].includes(s.overflowY)||['auto','scroll'].includes(s.overflowX))&&s.scrollbarWidth!=='none')issues.add('bar '+label(e));
   if(e.matches(".studio-choice input")||!e.matches("button,summary, [role=button],input,select,textarea,.pad,a[href],.studio-choice")||s.pointerEvents==='none')continue;
   if(Math.min(r.width,r.height)<43.95)issues.add('small '+label(e)+' '+Math.floor(Math.min(r.width,r.height)));
   const el=box(e);
   for(const [o,b,vis] of targets){
     if(e.contains(o)||o.contains(e))continue;
     let x=Math.max(b.left-r.right,r.left-b.right),y=Math.max(b.top-r.bottom,r.top-b.bottom);
     if(e.closest('main,.body,.companion,#dock,.av-controls,.sheetTop')!==o.closest('main,.body,.companion,#dock,.av-controls,.sheetTop')){
       if([el,vis].some(t=>t.bottom<=t.top||t.right<=t.left))continue;
       x=Math.max(vis.left-el.right,el.left-vis.right);y=Math.max(vis.top-el.bottom,el.top-vis.bottom);
     }
     if(Math.max(x,y)<7.95&&Math.min(x,y)<-0.01)issues.add((Math.max(x,y)<-.01?'over':'gap')+' '+label(o)+' / '+label(e)+' '+Math.round(Math.max(x,y)));
   }targets.push([e,r,el]);
 }
 return {name:ui.stack.at(-1)?.[0]||ui.page,issues:[...issues],checked:targets.length}
}"""


def run(browser, path):
    """Measure spacing and touch targets across an assortment of viewport sizes."""
    page = make(browser, file=path)
    failures = []
    records = []
    page.on("pageerror", lambda error: failures.append(str(error)))
    for w, h in sizes:
        page.set_viewport_size({"width": w, "height": h})
        for case in cases:
            k, _, a = case.partition("~")
            page.evaluate(
                'async ([k,a])=>{ui.hide();ui.go(k||"mainstay");ui.size();if(a)await ui.act(a)}',
                [k, a.rstrip("+")],
            )
            wait_for_view(page)
            if case.endswith("+"):
                if a.startswith("pick"):
                    page.evaluate('ui.act("appOptions:mainstay")')
                else:
                    page.evaluate(
                        "()=>ui.shadowRoot.querySelectorAll('#sheet details').forEach(el=>el.open=true)"
                    )
            info = page.evaluate(inspect)
            expected = a.split(":")[0].rstrip("+") if a else k
            if info["name"] != expected:
                failures.append([w, h, case, "wrong panel", info["name"]])
            if info["issues"]:
                failures.append([w, h, case, info["issues"]])
            records.append(dict(w=w, h=h, case=case, **info))
    page.close()
    save("layout-checks.json", records)
    print(len(records), "view checks", sum(r["checked"] for r in records), "targets")
    if failures:
        raise AssertionError(failures[:8])


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = launch(pw)
        for file in sys.argv[1:]:
            run(browser, Path(file).resolve())
        browser.close()
