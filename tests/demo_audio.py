"""Touch and sizing checks against audio-equipped offline design fixtures."""

import sys
from pathlib import Path

from browser_helpers import launch
from playwright.sync_api import sync_playwright


def verify(browser, file):
    page = browser.new_page(
        viewport={"width": 390, "height": 844},
        has_touch=True,
        is_mobile=True,
        reduced_motion="reduce",
    )
    page.set_default_timeout(5000)
    failures = []
    page.on("pageerror", lambda e: failures.append(str(e)))
    page.goto(Path(file).resolve().as_uri())
    page.wait_for_function('()=>typeof ui!=="undefined" && ui?.d?.version')
    js = page.evaluate
    js("document.fonts.ready")
    js(
        """()=>{window.traceAV=[];const f=ui.service.bind(ui);ui.service=(cmd,args)=>{if(cmd==='audio')traceAV.push(args);return f(cmd,args)}}"""
    )

    def testpanel(k, a):
        js(
            "async ([k,a])=>{ui.hide();ui.go(k);ui.size();if(a)await ui.act(a+':'+k)}",
            [k, a],
        )
        page.wait_for_timeout(80)

    testpanel("mainstay", "pick")
    assert js("ui.$('.volume output').textContent==='34%' && !ui.$('#scene .volume')")
    slider = page.locator("#sheet .volume input")
    rect = slider.bounding_box()
    client = page.context.new_cdp_session(page)
    for i in range(11):
        where = {
            "x": round(rect["x"] + rect["width"] * (0.34 + i * 0.026)),
            "y": round(rect["y"] + rect["height"] / 2),
        }
        client.send(
            "Input.dispatchTouchEvent",
            {"type": "touchStart" if i == 0 else "touchMove", "touchPoints": [where]},
        )
        page.wait_for_timeout(20)
    assert js(
        "traceAV.length===0 && ui.$('.volume output').textContent===ui.$('.volume input').value+'%' && +ui.$('.volume input').value>54"
    )
    client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_function("()=>traceAV.length===1 && !ui.update && !ui.busy")
    level = js("traceAV[0].level")
    assert 54 < level < 67
    page.locator("#sheet .link-remote").tap()
    assert js(
        "ui.$('#sheet').dataset.panel==='remote' && +ui.$('.volume input').value===traceAV[0].level"
    )
    page.locator(".volume button").tap()
    page.wait_for_function(
        "()=>ui.$('.volume .muted') && ui.$('.volume output').value==='Muted'"
    )
    page.locator(".remoteTop button").first.tap()
    assert js(
        "ui.$('#sheet').dataset.panel==='pick' && ui.$('.volume output').value==='Muted'"
    )
    page.locator(".volume button").tap()
    page.wait_for_function("()=>ui.$('.volume output').value===traceAV[0].level+'%'")
    assert js("traceAV.map(a=>a.command).join(',')==='set,mute,mute'")
    page.locator("#sheet .link-devices").tap()
    assert js("!ui.$('#sheet .volume')&&!ui.$('#scene .volume')")
    for k in ["mainstay", "lounge", "retreat"]:
        testpanel(k, "pick")
        assert js("!!ui.$('#sheet .volume input') && !!ui.$('#sheet .volume button')")
    print(
        file,
        "PASS drag, one adjustment, mute, panel synchronization, placement and three scene mappings",
        flush=True,
    )
    for W, H in [
        (320, 568),
        (360, 740),
        (390, 844),
        (412, 808),
        (448, 891),
        (640, 360),
        (844, 390),
        (768, 1024),
        (1280, 800),
    ]:
        page.set_viewport_size({"width": W, "height": H})
        page.wait_for_timeout(65)
        for kind in ["pick", "remote", "sources"]:
            testpanel("mainstay", kind)
            metrics = js("""()=>{
                const $=ui.$,root=$('#sheet'),all=sel=>[...root.querySelectorAll(sel)];
                const errors=[],body=$('.body'),r=el=>el.getBoundingClientRect();
                if(body.scrollWidth>body.clientWidth+1)errors.push(['overflow',body.scrollWidth,body.clientWidth]);
                const controls=all('button, input').filter(x=>!x.hidden && x.clientWidth>0);
                const overlaps=[];
                for(const x of controls){
                   const q=r(x),id=x.dataset.a||x.dataset.range;
                   if(q.width<43.95||q.height<43.95) errors.push(['small',id,q.width,q.height]);
                   if(x.scrollWidth>x.clientWidth+2 || x.scrollHeight>x.clientHeight+2) errors.push(['clips',id,x.scrollWidth-x.clientWidth,x.scrollHeight-x.clientHeight]);
                   for(const y of controls){
                      if(x===y||x.compareDocumentPosition(y)&2)continue;
                      if(body.contains(x)!==body.contains(y) && body.scrollHeight>body.clientHeight+1)continue;
                      const z=r(y),dx=Math.max(q.left-z.right,z.left-q.right,0),dy=Math.max(q.top-z.bottom,z.top-q.bottom,0);
                      if(Math.hypot(dx,dy)<7.98)overlaps.push([id,y.dataset.a||y.dataset.range,dx,dy]);
                   }
                }
                if(overlaps.length)errors.push(['target gap',...overlaps.slice(0,4)]);
                if(root.dataset.panel==='pick'){
                   if(all('.stream button').length!==11)errors.push(['missing apps']);
                   for (const a of all('.branded .wordmark'))if(r(a).height<44||r(a).width<r(a.closest('button')).width-5)errors.push(['art size',r(a).height,r(a).width]);
                   if(all('.sources button svg').some(x=>r(x).width<23.98))errors.push(['source icon']);
                   body.scrollTop=body.scrollHeight;
                   const last=$('.stream button:last-child');
                   if(r(last).bottom>r($('.av-controls')).top-7.9)errors.push(['last item blocked']);
                }
                if(root.dataset.panel==='remote'&&innerHeight>=562&&body.scrollHeight>body.clientHeight+1) errors.push(['remote scroll',body.scrollHeight-body.clientHeight]);
                return errors;
            }""")
            if metrics:
                failures.append([W, H, kind, metrics])
    print(file, "errors", failures, flush=True)
    page.close()
    return not failures


if __name__ == "__main__":
    with sync_playwright() as w:
        b = launch(w)
        passed = [verify(b, fn) for fn in sys.argv[1:]]
        b.close()
        if not passed or not all(passed):
            raise SystemExit(1)
