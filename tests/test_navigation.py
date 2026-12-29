"""Exercise navigation in in-memory dashboard origins, with no external host."""

import os
import sys
from pathlib import Path

from browser_helpers import wait_for_view
from playwright.sync_api import sync_playwright


def exercise(browser, path):
    """Test browser history in isolated copies of a simulated dashboard."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True,
        reduced_motion="reduce",
    )
    errors = []
    misses = []
    content = path.read_bytes()

    def serve(route):
        """Serve the local preview for a document request without contacting a server."""
        if route.request.resource_type == "document":
            route.fulfill(status=200, body=content, content_type="text/html")
        else:
            route.abort()

    # Intercept every URL so the browser can exercise navigation and local storage with no
    # request leaving the test.
    context.route("**/*", serve)

    def page_for(dash="sample", isolated=None):
        """Open a simulated dashboard in the selected browser context."""
        p = (isolated or context).new_page()
        p.on("pageerror", lambda exc: errors.append(str(exc)))
        p.set_default_timeout(3500)
        p.goto("https://example.invalid/" + dash + "/main")
        p.wait_for_function(
            "()=>typeof ui!=='undefined'&&ui.d?.pages && ui.$('.slide')"
        )
        p.evaluate("document.fonts.ready")
        return p

    def check(name, ok):
        """Save a diagnostic when a navigation expectation fails."""
        if not ok:
            misses.append(name)
        print(path.name, "PASS" if ok else "FAIL", name, flush=True)

    p = page_for()
    ev = p.evaluate
    wait = p.wait_for_timeout

    def tap(q):
        """Tap the requested navigation control."""
        p.locator(q).first.tap()
        wait_for_view(p)

    def go(key):
        """Select a dashboard page using its stable key."""
        ev("k=>ui.go(k)", key)
        wait_for_view(p)

    def nav():
        """Open Quick Navigation through the card action handler."""
        ev("ui.act('nav')")
        wait_for_view(p)

    def valid():
        """Check that the displayed navigation state is consistent."""
        return ev("""()=>{
          const $=ui.$,all=q=>[...ui.shadowRoot.querySelectorAll(q)], d=ui.d,key=ui.page;
          const active=$('#sheet .selected'), track=$('.position');
          const utils=all('.jump-utility'), cards=all('.jump-card');
          return all('.jump-utility,.jump-card').length===d.order.length &&
           utils.map(x=>x.dataset.a).join()==='go:rooms,go:apps,go:security' &&
           utils.at(-1).compareDocumentPosition(cards[0])&4 &&
           cards.every((b,i)=>b.dataset.a==='go:'+d.order.filter(k=>d.pages[k].area)[i] &&
           b.querySelector('.jump-thumb')&&b.querySelector('small').innerText) &&
           all('#sheet .selected').length===1 && active.dataset.a==='go:'+key &&
           all('#sheet [data-glyph="check"]').length===1 && active.getAttribute('aria-current')==='true' &&
           all('#dock .chosen').length===1&&$('#dock .chosen').dataset.a===(d.pages[key].area?'home':'go:'+key) &&
           all('.position i').length===d.order.length &&
           track.children[d.order.indexOf(key)].classList.contains('current') &&
           getComputedStyle(track).pointerEvents==='none'&&
           !track.closest('button,a,[tabindex]')&&!track.querySelector('button,a,[tabindex]')&&
           !all('button').some(b=>b.innerText.trim()==='Scenes')
        }""")

    # Use the page order in this particular profile. The next destination depends on that order.
    for i, key in enumerate(ev("ui.d.order")):
        nav()
        check("13A/B · " + key, valid() and ev("ui.page") == key)
        nxt = ev("i=>ui.d.order[(i+1)%ui.d.order.length]", i)
        tap('#sheet [data-a="go:' + nxt + '"]')
        check("13B · choose " + nxt, ev("ui.page") == nxt and ev("!ui.stack.length"))
    p.locator('.pager [data-a="step:1"]').focus()
    p.keyboard.press("ArrowRight")
    wait_for_view(p)
    p.keyboard.press("Enter")
    wait_for_view(p)
    check(
        "13A · pager retains keyboard focus",
        ev(
            "ui.page===ui.d.order[2]&&ui.shadowRoot.activeElement?.dataset.a==='step:1'"
        ),
    )
    go("retreat")
    nav()
    tap('#sheet [data-a="go:apps"]')
    nav()
    tap("#dock [data-a=home]")
    check(
        "N2 · dock live, remembered scene", ev("ui.page==='retreat'&&!ui.stack.length")
    )
    for w, h in [
        (320, 568),
        (390, 844),
        (448, 891),
        (844, 390),
        (1120, 780),
        (1280, 800),
    ]:
        p.set_viewport_size({"width": w, "height": h})
        wait_for_view(p)
        val = ev("""()=>{const $=ui.$,rect=q=>$(q).getBoundingClientRect(),dock=rect('#dock');
          const btn=[...ui.shadowRoot.querySelectorAll('#dock button')],pill=rect('.position i.current');
          return dock.height===60&&Math.abs(dock.x+dock.width/2-innerWidth/2)<1&&
            btn.length===4&&btn.every(b=>Math.min(b.offsetWidth,b.offsetHeight)>=48&&
            b.getBoundingClientRect().top>=dock.y&&b.innerText)&&
            Math.round(pill.width)===24&&Math.round(pill.height)===7&&
            rect('.pager').bottom<=dock.top&&Math.max(
              rect('.pager').top-rect('.readings').bottom,
              rect('.pager').left-rect('.readings').right)>=7.95}""")
        check("N2 · dock and marker at " + str(w), val)
    p.set_viewport_size({"width": 320, "height": 650})
    wait_for_view(p)
    check(
        "13A · synthetic long order wraps no controls",
        ev("""()=>{
        const saved=ui.d;const test=Object.fromEntries(Array.from({length:22},(_,n)=>['room'+n,ui.d.pages.mainstay]));
        ui.d={...ui.d,order:[...ui.d.order,...Object.keys(test)],pages:{...ui.d.pages,...test}};
        ui.paint();const bar=ui.$('.position'),buttons=[...ui.shadowRoot.querySelectorAll('.pager button')],end=bar.lastElementChild;
        const ok=bar.children.length===29&&bar.scrollWidth<=bar.clientWidth+1&&end.getBoundingClientRect().right<=buttons[1].getBoundingClientRect().left;
        ui.d=saved;ui.paint();return ok}"""),
    )
    check(
        "13B · only authorized utilities and dock",
        ev("""()=>{
        const old=ui.d;
        ui.d={...old,order:['mainstay','rooms','apps'],pages:{...old.pages}};
        ui.go('rooms');ui.paint();const denied=!ui.$('#dock [data-a="go:security"]');
        ui.go('security');const ok=ui.page==='rooms'&&denied;
        ui.d=old;ui.go('mainstay');return ok}"""),
    )
    ev("ui.go('retreat');ui.go('apps');ui.depart();ui.resume(ui.d,true);ui.paint()")
    check("BASE · restore page and scene", ev("ui.page==='apps'&&ui.last==='retreat'"))
    q = page_for("second")
    check("BASE · distinct dashboard isolation", q.evaluate("ui.page===ui.d.home"))
    q.close()
    isolated = browser.new_context()
    isolated.route("**/*", serve)
    r = page_for(isolated=isolated)
    check("BASE · distinct browser isolation", r.evaluate("ui.page===ui.d.home"))
    isolated.close()
    scope = ev("ui.scope")
    ev("""()=>{ui.hass={...mock,user:{...mock.user,id:'viewer'}}}""")
    p.wait_for_function("()=>ui.d&&ui.$('.slide')")
    check(
        "BASE · changed account isolation",
        ev("ui.scope") != scope and ev("ui.page===ui.d.home"),
    )
    ev("ui.hass=mock")
    p.wait_for_function("()=>ui.d&&ui.$('.slide')")
    check(
        "BASE · permitted account can return",
        ev("ui.page==='apps'&&ui.last==='retreat'"),
    )
    for minutes, away, expect in [
        (30, 29, "apps"),
        (30, 30, "mainstay"),
        (0, 0, "mainstay"),
        (-1, 800, "apps"),
        (30, -10, "mainstay"),
    ]:
        ok = ev(
            """([minutes,away,expect])=>{ui.preference('resume',{page:'apps',last:'retreat',at:Date.now()-away*60000});
           ui.resume({...ui.d,resumeMinutes:minutes},true);return ui.page===expect}""",
            [minutes, away, expect],
        )
        check("BASE · " + str(minutes) + " window at " + str(away), ok)
    ev(
        "ui.go('retreat');ui.go('apps');ui.depart();ui.resume(ui.d,true);location.hash='#ensemble-security'"
    )
    wait_for_view(p)
    check(
        "BASE · explicit link while mounted",
        ev("ui.page==='security'&&ui.last==='retreat'"),
    )
    ev(
        "history.replaceState({},'',location.pathname);ui.go('retreat');ui.go('apps');ui.depart();ui.resume(ui.d,true)"
    )
    check(
        "BASE · hidden page or invalid target rejected",
        ev("""()=>{
        const d={...ui.d,order:['rooms','security'],pages:{rooms:ui.d.pages.rooms,security:ui.d.pages.security}};
        ui.resume(d,true);return ui.page==='rooms'&&!ui.last}"""),
    )
    ev("ui.go('mainstay'); ui.paint()")
    check(
        "BASE · blocked storage can resume in this card",
        ev("""()=>{
        const oldGet=Storage.prototype.getItem,oldSet=Storage.prototype.setItem;
        try{
         Storage.prototype.getItem=Storage.prototype.setItem=()=>{throw new Error('blocked')};
         ui.go('retreat');ui.go('apps');ui.depart();ui.resume(ui.d,true);
         return ui.page==='apps'&&ui.last==='retreat';
        }finally{Storage.prototype.getItem=oldGet;Storage.prototype.setItem=oldSet}
    }"""),
    )
    ev("""async ()=>{ui.go('retreat');ui.go('apps');ui.options.preview=false;
      window.cmd=[];ui.service=async(...args)=>window.cmd.push(args);
      ui.d.pages.apps.items.push({name:'Return test',path:'/external/panel'});
      window.slot=ui.d.pages.apps.items.length-1;
      await ui.act('app:'+slot);history.back()}""")
    p.wait_for_function("location.pathname==='/sample/main'")
    wait_for_view(p)
    check(
        "BASE · external app return without replay",
        ev(
            "!ui.leftAt&&ui.page==='apps'&&ui.last==='retreat'&&!window.cmd.length&&!ui.stack.length"
        ),
    )
    ev("ui.go('mainstay');ui.options.preview=true;ui.act('remote:mainstay')")
    wait_for_view(p)
    check(
        "N3 · visual feedback with a legacy preference",
        ev("""()=>{
       const signals=[];ui.addEventListener('haptic',e=>signals.push(e.detail));ui.options.preview=false;
       ui.d.haptics=true;ui.feedback('','up');
       if(!ui.$('.pad .pulse')||signals.length)return false;
       ui.feedback('','ok');ui.options.preview=true;ui.feedback('','up');
       return signals.length===0 && !!ui.$('.pad .pulse')}"""),
    )
    ev("ui.act('key:mainstay:apple:home');ui.depart();ui.resume(ui.d,true)")
    wait(400)
    check(
        "BASE · no delayed Home or retained intent",
        ev("!window.cmd.length&&!ui.homeKey&&!ui.g&&!ui.touch&&!ui.stack.length"),
    )
    ev("""async()=>{ui.hide();ui.go('apps');await ui.open(['setup']);
     ui.studio={dirty:true};ui.profileDraft={review:{}};ui.profileStatus={backups:[]};ui.history=[{}];
     const next={...ui.d,admin:false};ui.hass={...mock,user:{...mock.user,is_admin:false},callWS: async msg=>
     msg.type==='ensemble/snapshot'?next:mock.callWS(msg)}}""")
    wait_for_view(p)
    check(
        "BASE · demotion clears administrative drafts and panels",
        ev(
            "!ui.d.admin&&!ui.studio&&!ui.profileStatus&&!ui.profileDraft&&!ui.history&&!ui.stack.length&&!ui.$('.backstage')"
        ),
    )
    check("Browser · no errors", not errors)
    if errors:
        print(errors)
    context.close()
    return len(misses)


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    misses = sum(exercise(b, Path(s)) for s in sys.argv[1:])
    b.close()
    print(misses, "unmet checks")
    raise SystemExit(int(bool(misses)))
