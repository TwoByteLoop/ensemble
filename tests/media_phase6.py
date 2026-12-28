"""Visual and command probes for the two offline checkpoint profiles only."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright


def verify(browser, path):
    """Check media labels and the commands that generated them."""
    errors = []
    p = make(browser, file=path.resolve(), w=390, h=844)
    p.on("pageerror", lambda e: errors.append(str(e)))
    js = p.evaluate
    ok_count = 0

    def check(topic, passed, detail=None):
        """Count successful comparisons and retain the failures for review."""
        nonlocal ok_count
        if passed:
            ok_count += 1
        else:
            errors.append([topic, detail])
        print(path.name, "PASS" if passed else "FAIL", topic, detail or "", flush=True)

    def act(action):
        """Issue an action through the same handler used by a tap."""
        js("a=>ui.act(a)", action)
        p.wait_for_timeout(80)

    js("""()=>{const av=ui.d.pages.mainstay.av;
      window.probe={av, state:id=>states[av[id]], sends:[], panel:()=>ui.stack.at(-1)?.[0]};
      ui.service=async(type,payload)=>probe.sends.push({type,payload});
      probe.attrs=probe.state('apple').attributes;
      probe.reset=()=>{ui.hide();ui.go('mainstay');ui.paint()};
    }""")
    check(
        "13C two remote routes",
        js("""()=>{
      const $=ui.$;return !$('.ent-title').matches('button,a,[data-a]') &&
      $('.playing').dataset.a==='remote:mainstay'&&!!$('.playing [data-glyph=next]')&&
      [...ui.shadowRoot.querySelectorAll('.ent .tools button')].map(b=>b.dataset.a).join()==='pick:mainstay,remote:mainstay,off:mainstay'&&
      !$('#scene .volume')}"""),
    )
    js(
        """()=>{Object.assign(probe.attrs,{media_series_title:'On Earth',media_season:2,media_episode:4,app_name:'On Earth',media_title:'On Earth'});ui.paint()}"""
    )
    check(
        "AV1.17 episode context and deduplication",
        js(
            """()=>{const t=ui.$('.playing').innerText;return t.includes('S2 E4')&&t.includes('Apple TV')&&t.split('On Earth').length===2}"""
        ),
    )
    p.locator(".playing").tap()
    p.wait_for_timeout(110)
    check("13C tap metadata to Remote", js("probe.panel()==='remote'"))
    # Width and height are in browser pixels. Include both orientations because the controls
    # reflow in landscape.
    for w, h in [
        (320, 568),
        (360, 740),
        (390, 844),
        (448, 891),
        (640, 360),
        (844, 390),
        (768, 1024),
        (1120, 760),
        (1280, 800),
    ]:
        p.set_viewport_size({"width": w, "height": h})
        p.wait_for_timeout(100)
        problems = js("""()=>{
          const $=ui.$,rect=x=>x.getBoundingClientRect(),all=q=>Array.from(ui.shadowRoot.querySelectorAll(q));
          const errors=[], check=(tag,v)=>{if(!v) errors.push(tag)};
          probe.reset();
          for(const phase of ['youtube','paramount','off',null]) {
            ui.starting=phase?{mainstay:{label:phase}}:{};ui.paint();
            const title=$('.ent-title strong'),run=document.createRange();run.selectNodeContents(title);
            const rows=[...run.getClientRects()];
            check('title '+phase, rows.length===1&&title.textContent==='Entertainment'&&rows[0].right<=rect($('.ent')).right&&
              rows[0].left>=rect($('.ent')).left&&rows[0].right<=rect($('.ent-title')).right+1);
          }
          ui.open(['remote','mainstay']);
          const positions=[];
          for(const title of ['Short','Looking down from the highest mountain as the sun comes up','com.provider.app/.activity','']){
            Object.assign(probe.attrs,{media_series_title:'',media_season:null,media_episode:null,media_title:title,app_name:'',source:''});
            ui.draw(true);const pad=$('.pad'),track=$('.track'),keys=all('.remoteBtns button');
            positions.push([rect(pad).y,rect(pad).height,rect(keys[0]).y].join());
            check('transport',keys.length===4&&keys.every(b=>Math.min(rect(b).width,rect(b).height)>=43.9&&Math.abs(rect(b).width-rect(keys[0]).width)<.5));
            check('track label',!track.textContent.includes('com.provider'));
          }
          check('moving pad',new Set(positions).size===1);
          ui.open(['pick','mainstay']);
          const heading=$('.av-heading h2'),s=$('.sheetTop .round:last-child'),run=document.createRange();
          run.selectNodeContents(heading);
          check('launcher heading',run.getBoundingClientRect().right<rect(s).left);
          const body=$('.body'),footer=$('.av-controls'),y=rect(footer).y;
          const art=all('.logo .app-mark');
          check('marks',art.length===11&&art.every(el=>rect(el).height>=54.9&&rect(el).width>rect(el.parentElement).width-1));
          check('artwork by profile',all('.stream .wordmark').length===Object.keys(ui.d.artwork).length);
          check('source',all('.sources button').every(el=>rect(el).height>=47.9));
          check('source labels',all('.sources button span,.app-mark').every(el=>el.scrollWidth<=el.clientWidth+1));
          body.scrollTop=body.scrollHeight;
          check('pinned',rect(footer).y===y&&rect(art.at(-1)).bottom<y-7);
          return [...new Set(errors)];
        }""")
        check("AV1 AV3 13C 13D viewport " + str(w), not problems, problems)
    p.set_viewport_size({"width": 390, "height": 844})
    p.wait_for_timeout(110)
    js("probe.reset()")
    check(
        "AV1.16 metadata absent",
        js("!ui.$('.playing')&&!!ui.$('.ent [data-a^=remote]')"),
    )
    act("remote:mainstay")
    js(
        """()=>{ui.h.services={remote:{send_command:{}},media_player:{media_play_pause:{}}};ui.draw(true)}"""
    )
    act("keyboard:mainstay:apple")
    act("key:mainstay:apple:voice")
    check(
        "13D keyboard unavailable, voice ignored",
        js("""()=>probe.panel()==='remote'&&!probe.sends.length&&
       ui.$('.remoteBtns button:last-child').disabled&& !ui.$('.remoteBtns button:nth-child(3)').disabled"""),
    )
    js(
        """()=>{ui.h.services.apple_tv={set_keyboard_text:{}};ui.h.services.media_player={};ui.draw(true)}"""
    )
    act("key:mainstay:apple:play")
    check(
        "13D independent playback outage",
        js("""()=>!probe.sends.length&&
       !ui.$('.remoteBtns button:last-child').disabled&&ui.$('.remoteBtns button:nth-child(3)').disabled"""),
    )
    js(
        """()=>{delete ui.h.services;probe.reset();probe.state('tv').state='off';ui.paint()}"""
    )
    p.locator(".ent-title").tap()
    p.wait_for_timeout(120)
    check(
        "AV1.06 Idle opens expanded without waking",
        js("!probe.sends.length&&probe.panel()==='pick'&&!!ui.$('.sources')"),
    )
    act("watchOptions:mainstay")
    check("AV1.09 Collapse preserves apps", js("!ui.$('.sources')&&!!ui.$('.stream')"))
    js("""()=>{probe.state('tv').state='on';probe.state('tv').attributes.source=probe.av.ports.google;
       probe.state('google').state='playing';Object.assign(probe.state('google').attributes,{app_name:'YouTube',app_id:ui.d.catalog.youtube[2]});
       probe.reset()}""")
    act("pick:mainstay")
    check(
        "AV1.11 active source, app, one emphasis",
        js("""()=>ui.$('.sources .selected').innerText.includes('Google TV')&&ui.$('.stream .youtube.selected')&&
       getComputedStyle(ui.$('.logo.selected')).boxShadow==='none'&&getComputedStyle(ui.$('.logo.selected .app-mark')).boxShadow.includes('1.6px')"""),
    )
    act("appOptions:mainstay")
    act("appTarget:mainstay:apple")
    check(
        "AV2.04 Change does not launch",
        js(
            "!probe.sends.length&&ui.media('mainstay').dest==='google'&&!!ui.$('.youtube.selected')"
        ),
    )
    p.locator(".logo.netflix").tap()
    p.wait_for_timeout(130)
    check(
        "AV2.05–07 stacked switch confirmation",
        js("""()=>{
       const f=ui.$('.av-approve'),back=ui.$('.av-review [data-a=back]');return probe.panel()==='confirm'&&f.innerText==='Open on Apple TV'&&
       f.offsetHeight>=51&&back.offsetHeight>=51&&f.getBoundingClientRect().bottom+8<=back.getBoundingClientRect().top &&
       /Google TV/.test(ui.$('.switch-summary').innerText)&&!probe.sends.length}"""),
    )
    p.locator(".av-review [data-a=back]").tap()
    p.wait_for_timeout(100)
    check(
        "AV2.08 switch Cancel",
        js(
            "probe.panel()==='pick'&&ui.media('mainstay').dest==='google'&&!probe.sends.length"
        ),
    )
    act("sources:mainstay")
    check(
        "AV3.11–16 grouped equipment and recovery",
        js("""()=>!!ui.$('.device-actions [data-a^=remote]')&&
      [...ui.shadowRoot.querySelectorAll('.equipment-item')].length===3&&!ui.$('#sheet .volume')&&!ui.$('#sheet [data-a^=start]')"""),
    )
    act("remote:mainstay")
    check(
        "13D Google remote",
        js(
            """()=>ui.$('.pad').dataset.player==='google'&&[...ui.shadowRoot.querySelectorAll('.remoteBtns button')].map(b=>b.ariaLabel).join()==='Back,Home,Pause,Keyboard'"""
        ),
    )
    act("key:mainstay:google:ok")
    check(
        "AV3.02 local command",
        js("probe.sends.length===1&&probe.sends[0].payload.command==='ok'"),
    )
    print(path.name, ok_count, "passed", errors, flush=True)
    p.close()
    return not errors


with sync_playwright() as pw:
    browser = launch(pw)
    outcomes = [verify(browser, Path(path)) for path in sys.argv[1:]]
    browser.close()
    raise SystemExit(int(not all(outcomes)))
