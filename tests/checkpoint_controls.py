"""Focused public/private control verification. Use --before only to inventory known failures."""

import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

failures = []


def check(label, value, passed):
    """Record the observed control value and whether it met the expectation."""
    print("PASS" if passed else "FAIL", profile, label, str(value)[:240], flush=True)
    if not passed:
        failures.append((profile, label))


def go(sheet=""):
    """Reset the active page and optionally open a specific sheet."""
    evaluate(
        "async a=>{ui.hide();ui.go('mainstay');ui.size(); if(a)await ui.act(a)}", sheet
    )
    wait(180)
    if sheet:
        # Geometry is read after opening. A dropped frame during entrance may
        # briefly leave the top of Quick Navigation outside the viewport.
        evaluate(
            """async ()=>{await Promise.allSettled(ui.$('#sheet').getAnimations().map(a=>a.finished));await new Promise(requestAnimationFrame)}"""
        )


def tap(selector):
    """Activate a visible control and wait for its effect."""
    page.locator(selector).first.click()
    wait(210)


def exercise():
    """Run the control scenarios on the selected checkpoint preview."""
    go()
    info = evaluate("""()=>[...ui.shadowRoot.querySelectorAll('.quick .big')].map(e=>{
     const rect=t=>t.getBoundingClientRect(), x=rect(e.querySelector('svg,ha-icon')),y=rect(e),
     nm=rect(e.querySelector('strong')),st=rect(e.querySelector('small,.utility-top'));
     return [x.x<nm.x,Math.round((x.y+x.height/2)-(y.y+y.height/2)),nm.bottom<=st.y,e.innerText]})""")
    check("C07.01", info, all(a and abs(b) <= 1 for a, b, _, _ in info))
    check("C07.02", info, all(c for _, _, c, _ in info))
    q = evaluate(
        """()=>{let a=ui.$('.quick.light .details');return !a || a.offsetWidth<=1}"""
    )
    check("C1.01", q, q)
    a = evaluate(
        """()=>[getComputedStyle(ui.$('.pair')).columnGap,getComputedStyle(ui.$('.locals .group')).rowGap]"""
    )
    check("V2.01-02", a, a == ["12px", "20px"])
    for sel, sh in [(".quick.light input", ""), (".volume input", "pick:mainstay")]:
        go(sh)
        page.locator(sel).focus()
        cmd = """s=>[ui.$(s)?.value,ui.shadowRoot.activeElement===ui.$(s)]"""
        vals = [evaluate(cmd, sel)]
        for _ in range(3):
            page.keyboard.press("ArrowRight")
            wait(420)
            vals.append(evaluate(cmd, sel))
        check(
            "09.16-18 " + sel,
            vals,
            all(b and int(a) == int(vals[0][0]) + i for i, (a, b) in enumerate(vals)),
        )
    go()
    wait(180)
    before = evaluate("historyRows.length")
    page.locator(".quick.light .big").focus()
    page.keyboard.press("Shift+F10")
    wait(210)
    val = evaluate("()=>[ui.stack.at(-1)?.[0],historyRows.length]")
    check("C1.07", val, val == ["lights", before])
    go()
    m = page.mouse
    x, y = evaluate(
        "()=>{let r=ui.$('.quick.light .big').getBoundingClientRect();return[r.x+35,r.y+32]}"
    )
    m.move(x, y)
    m.down()
    wait(420)
    assert evaluate("!!ui.$('.quick.light.adjusting') && !ui.stack.length")
    m.up()
    wait(180)
    val = evaluate("()=>[ui.stack.at(-1)?.[0],historyRows.length]")
    check("C1.05 hold preview", val, val == [None, before])
    m.dblclick(x, y, delay=35)
    wait(300)
    check(
        "C1.05 double tap",
        before,
        evaluate("ui.stack.at(-1)?.[0]==='lights' && historyRows.length") == before,
    )
    wait(640)
    for t in ["lights:mainstay", "room:living_room", "destination:mainstay", "nav"]:
        go(t)
        blur = evaluate(
            """()=>[getComputedStyle(ui.$('#veil')).backdropFilter,getComputedStyle(ui.$('#sheet')).backgroundColor,getComputedStyle(ui.$('#sheet')).backgroundImage,getComputedStyle(ui.$('#sheet')).backdropFilter]"""
        )
        check("C06.02 " + t, blur, "blur(" in blur[0] and blur[0] != "blur(0px)")
        if t == "nav":
            check(
                "08.08",
                blur,
                (blur[2] == "none" and "0.58" in blur[1]) or blur[2].count("0.58") == 2,
            )
        else:
            tap(".zone-row .disclose")
            a = evaluate("""()=>{let r=ui.$('.zone-row'),c=r.nextElementSibling,d=c.querySelector('.device'),e=c.querySelectorAll('.device'),s=getComputedStyle(c,'::before');return [
            Math.round(d.getBoundingClientRect().x-r.getBoundingClientRect().x),s.width,s.backgroundColor,
            Math.round(d.getBoundingClientRect().right-r.getBoundingClientRect().right),d.offsetHeight,
            Math.round(e[1].getBoundingClientRect().top-e[0].getBoundingClientRect().bottom)]}""")
            check(
                "C2.01-06 " + t,
                a,
                a[0] == 18
                and a[1] == "1px"
                and "0.2)" in a[2]
                and a[3:] == [0, 56, 10],
            )
        x, y = evaluate(
            """()=>{let r=ui.$('#sheet').getBoundingClientRect();return [3,r.top+20]}"""
        )
        assert 0 < y < page.viewport_size["height"]
        m.click(x, y)
        wait(210)
        check("C06.03 " + t, evaluate("ui.stack.length"), evaluate("!ui.stack.length"))
    go("studio:open")
    a = evaluate(
        """()=>[...ui.shadowRoot.querySelectorAll('.studio-form label')].filter(e=>/What.s On/.test(e.innerText)&&!!e.querySelector('input[type=checkbox]')).length"""
    )
    check("14.29", a, a == 0)
    for sh in ["pick:mainstay", "remote:mainstay"]:
        go(sh)
        x, y = evaluate(
            "()=>{let r=ui.$('.volume input').getBoundingClientRect();return [r.x+r.width*.34,r.y+r.height*.5]}"
        )
        n = evaluate("historyRows.length")
        m.move(x, y)
        m.down()
        m.move(x, y + 60, steps=6)
        m.up()
        wait(340)
        v = evaluate("()=>[ui.stack.at(-1)?.[0],historyRows.length]")
        check("N1.08 " + sh, v, v == [sh.split(":")[0], n])
    go()
    wait(380)
    m.move(282, 370)
    m.down()
    for pos, ms in [(215, 80), (146, 38), (99, 5), (144, 8)]:
        m.move(pos, 370)
        wait(ms)
    m.up()
    wait(380)
    check("N1.10", evaluate("ui.page"), evaluate("ui.page==='mainstay'"))
    page.set_viewport_size({"width": 448, "height": 844})
    go()
    evaluate('void ui.act("start:mainstay:youtube")')
    wait(150)
    title = evaluate(
        """()=>{let e=ui.$('.ent-title strong');let r=document.createRange();r.selectNodeContents(e);return [e.innerText,r.getClientRects().length,e.parentElement.innerText]}"""
    )
    check("13C.08", title, title[1] == 1 and "Starting" in title[2])
    gap = evaluate(
        """()=>{const btn=ui.$('.ent .tools button').getBoundingClientRect(),title=ui.$('.ent-title').getBoundingClientRect();return Math.max(btn.left-title.right,btn.top-title.bottom)}"""
    )
    check("QA.13 pending heading target", gap, gap >= 7.99)
    check("Browser exceptions", errors, not errors)


with sync_playwright() as playwright:
    import os

    b = playwright.chromium.launch(
        executable_path=os.environ.get("CHROMIUM_PATH") or None, args=["--no-sandbox"]
    )
    for path in sys.argv[1:]:
        if path.startswith("--"):
            continue
        profile = Path(path).stem
        page = b.new_page(
            viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True
        )
        page.set_default_timeout(3500)
        page.route("http://**/*", lambda r: r.abort())
        page.route("https://**/*", lambda r: r.abort())
        errors = []
        page.on("pageerror", lambda e, errors=errors: errors.append(str(e)))
        evaluate = page.evaluate
        wait = page.wait_for_timeout
        page.goto(Path(path).resolve().as_uri())
        page.wait_for_function('()=>typeof ui!=="undefined"&&ui.d?.pages')
        evaluate("document.fonts.ready")
        wait(350)
        exercise()
        page.close()
    b.close()
print(len(failures), "unmet checks")
if failures and "--before" not in sys.argv:
    sys.exit(1)
