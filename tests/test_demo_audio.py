"""Touch and sizing checks against audio-equipped offline design fixtures."""

import sys
from pathlib import Path

from browser_helpers import launch, wait_for_view
from playwright.sync_api import sync_playwright


def verify(browser, file):
    """Check volume commands and feedback in the offline media example."""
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
        """Open the chosen audio control and inspect its initial state."""
        js(
            "async ([k,a])=>{ui.hide();ui.go(k);ui.size();if(a)await ui.act(a+':'+k)}",
            [k, a],
        )
        wait_for_view(page)

    testpanel("mainstay", "pick")
    assert js("ui.$('.volume output').textContent==='34%' && !ui.$('#scene .volume')")
    slider = page.locator("#sheet .volume input")
    client = page.context.new_cdp_session(page)

    def drag(points):
        """Move the pointer through the specified part of the slider."""
        box = slider.bounding_box()
        for i, fraction in enumerate(points):
            where = {
                "x": round(box["x"] + box["width"] * fraction),
                "y": round(box["y"] + box["height"] / 2),
            }
            client.send(
                "Input.dispatchTouchEvent",
                {
                    "type": "touchStart" if i == 0 else "touchMove",
                    "touchPoints": [where],
                },
            )
            page.wait_for_timeout(25)

    def release():
        """Lift the simulated finger to commit a pending adjustment."""
        client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

    drag([0.34 + i * 0.026 for i in range(11)])
    assert js(
        "traceAV.length===0 && ui.$('.volume output').textContent===ui.$('.volume input').value+'%' && +ui.$('.volume input').value>54"
    )
    release()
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
    testpanel("mainstay", "remote")
    assert js("ui.watch.includes(ui.d.pages.mainstay.av.audio.entity)")
    # A physical remote changes HA state without a user action in Ensemble.
    js("""()=>{
        const id=ui.d.pages.mainstay.av.audio.entity;
        const player=ui.h.states[id];
        ui.hass={...mock,states:{...mock.states,[id]:{...player,
          attributes:{...player.attributes,volume_level:.71}}}};
    }""")
    page.wait_for_function("()=>ui.$('.volume output')?.value==='71%'")
    testpanel("mainstay", "pick")
    assert js("ui.$('.volume input')?.value==='71' && traceAV.length===3")
    js("ui.hass=mock")
    page.wait_for_function(
        "()=>ui.$('.volume input')?.value===String(traceAV[0].level)"
    )
    # The same control presents step counts when there is no absolute level.
    # Make the TV step-only, then select a configured IR remote.
    js("""async () => {
        const av=d.pages.mainstay.av;
        window.originalAudio=av.audio;
        window.originalTV=states[av.tv];
        states[av.tv]={state:'on',attributes:{source:originalTV.attributes.source,
            supported_features:1032,is_volume_muted:false}};
        av.audio={entity:av.tv,ir:false,fallback:true};
        await ui.sync();
    }""")

    def relative_drag(points, expected):
        """Check a signed volume change and the return to the center position."""
        assert js("""() => {
            const input=ui.$('.volume input'), out=ui.$('.volume output');
            return input?.type==='range' && input.dataset.range==='volumeSteps:mainstay' &&
                input.min==='-5' && input.max==='5' && input.value==='0' &&
                out?.value.includes('0') && !out.value.includes('%') &&
                !ui.$('.volume .step, .volume [data-a$=":up"], .volume [data-a$=":down"]');
        }""")
        count = js("traceAV.length")
        drag([0.5, *points])
        assert js("traceAV.length") == count
        assert int(slider.input_value()) == expected
        text = page.locator(".volume output").inner_text()
        assert text == slider.get_attribute("aria-valuetext")
        assert text.replace("−", "-") == (
            f"{expected:+d} steps" if expected else "0 steps"
        )
        release()
        page.wait_for_function(
            "()=>ui.$('.volume input')?.value==='0' && !ui.update && !ui.busy"
        )
        commands = js("count=>traceAV.slice(count)", count)
        if expected:
            assert commands == [
                {
                    "room": "mainstay",
                    "command": "up" if expected > 0 else "down",
                    "steps": abs(expected),
                }
            ]
        else:
            assert not commands

    testpanel("mainstay", "remote")
    assert page.locator('.volume [aria-label="Mute"]').count() == 1
    relative_drag([0.6, 0.72, 0.78], 3)
    relative_drag([0.62, 0.75, 0.61, 0.5], 0)
    # At short landscape sizes the Remote shares a row with Off. The
    # numerical adjustment must stay clear of that adjacent touch target.
    for width, height in [(320, 568), (844, 390)]:
        page.set_viewport_size({"width": width, "height": height})
        testpanel("mainstay", "remote")
        assert js("""() => {
            const row=ui.$('.volume'), input=row.querySelector('input');
            input.value='-5';
            input.dispatchEvent(new Event('input',{bubbles:true}));
            const out=row.querySelector('output');
            const box=out.getBoundingClientRect(), actions=ui.$('.av-actions').getBoundingClientRect();
            return row.scrollWidth<=row.clientWidth+1 && out.scrollWidth<=out.clientWidth+1 &&
                input.clientWidth>=44 && Math.max(actions.left-box.right,actions.top-box.bottom)>=7.95;
        }"""), (width, height)
    page.set_viewport_size({"width": 390, "height": 844})
    js("""async () => {
        const av=d.pages.mainstay.av;
        av.audio={entity:'remote.test_speaker',ir:true,mute:false};
        states[av.audio.entity]={state:'on',attributes:{}};
        await ui.sync();
    }""")
    testpanel("mainstay", "pick")
    assert not page.locator(".volume button").count()
    relative_drag([0.4, 0.23, 0.02], -5)
    js("""async () => {
        const av=d.pages.mainstay.av;
        delete states[av.audio.entity];
        av.audio=originalAudio;
        states[av.tv]=originalTV;
        await ui.sync();
    }""")
    assert js("""()=>{
        const av=ui.d.pages.mainstay.av;
        const {audio,tv}=av, original=ui.h.states[tv];
        const view=(supported_features,attributes={},state='on')=>{
            ui.h.states[tv]={state,attributes:{...original.attributes,supported_features,...attributes}};
            const t=document.createElement('template');
            t.innerHTML=ui.volume('mainstay');
            return t.content;
        };
        try{
            if(ui.practiceHome().scenes.mainstay.av.soundbar?.player!==audio.entity)return false;
            av.audio={entity:tv,fallback:true,ir:false};
            if(ui.practiceHome().scenes.mainstay.av.soundbar)return false;
            const step=view(1032,{is_volume_muted:false});
            if(!step.querySelector('[data-range="volumeSteps:mainstay"]')||
               step.querySelectorAll('button').length!==1||
               !step.querySelector('[aria-label="Mute"]'))return false;
            const readback=view(1024,{volume_level:.42});
            if(readback.querySelector('input')?.value!=='0'||
               readback.querySelector('output')?.value!=='42%')return false;
            const set=view(1028,{volume_level:.42});
            if(set.querySelector('input')?.value!=='42'||set.querySelector('button'))return false;
            if(view(0).children.length||!view(4).querySelector('.audio-status'))return false;
            if(!view(4,{volume_level:.42},'off').querySelector('.audio-status[aria-disabled="true"]'))return false;
            av.audio={entity:tv,ir:true,mute:false};
            const ir=view(12,{volume_level:.42});
            if(ir.querySelector('button') || !ir.querySelector('[data-range="volumeSteps:mainstay"]'))return false;
            delete av.audio;
            return !ui.volume('mainstay');
        } finally {
            av.audio=audio;
            ui.h.states[tv]=original;
        }
    }""")
    print(
        file,
        "PASS absolute and relative drags, zero cancellation, mute, external feedback, TV and IR",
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
        wait_for_view(page)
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
