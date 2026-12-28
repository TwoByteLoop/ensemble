"""Role separation, inventory context, practice drafts and conditional repairs."""

import json
import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright


def exercise(page):
    """Exercise the setup editor and verify which controls each user can see."""
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    ev = page.evaluate

    def tap(route):
        """Select a Studio command through the rendered button."""
        page.locator(f'button[data-a="{route}"]').first.click()
        page.wait_for_timeout(90)

    ev("""() => {window.calls=[];const send=ui.service.bind(ui);
    ui.service=(...a)=>{calls.push(a[0]);return send(...a)};
    ui.go("apps");}""")
    page.wait_for_timeout(300)
    assert ev("""()=>{const b=ui.$(".backstage");
       return b.offsetHeight>=58 && ui.shadowRoot.querySelectorAll(".backstage").length===1 &&
         ui.$(".app-group h3").textContent==="Residence" &&
         [...ui.shadowRoot.querySelectorAll(".app-group")].every(el=>{
           const names=[...el.querySelectorAll("strong")].map(x=>x.textContent);
           return names.length && [...names].sort().join()===names.join();
         })}""")
    tap("setup")
    assert ev(
        """()=>{const s=ui.$('#sheet');return s.querySelector(".body button").dataset.a==="openHA" &&
       !s.innerText.includes('Needs attention')&& s.querySelectorAll('[data-a="studio:open"]').length===1 &&
       s.innerText.indexOf("Diagnostics")<s.innerText.indexOf("Configuration");}""".replace(
            "s.innerText.indexOf", "s.textContent.indexOf"
        )
    )
    print(
        "PASS grouped Apps, HA first, conditional attention and one Backstage / Studio route"
    )
    with page.expect_download() as dl:
        tap("report")
    report = json.loads(Path(dl.value.path()).read_text())
    assert (
        set(report) <= {"version", "scenes", "issues", "controls", "offline"}
        and report["scenes"] > 0
    )
    page.locator("details[data-run=scenes] > summary").click()
    page.locator("details[data-run=scene-mainstay] > summary").click()
    assert ev(
        r"""()=>!/(?:light|fan|media_player)\.[a-z0-9_]+/i.test(ui.$('#sheet').innerText)"""
    )
    assert ev("""()=>{const btn=ui.$('.edit-scene'); return btn.offsetWidth>=44 && btn.offsetHeight>=44 &&
    btn.ariaLabel.includes(ui.d.pages.mainstay.title) && getComputedStyle(btn).borderWidth==='0px'}""")
    page.locator("details[data-run=technical-mainstay] > summary").click()
    assert ev("""()=>ui.$('#sheet').innerText.includes('light.')""")
    ev(
        "()=>{ui.$('.body').scrollTop=120;ui.$('.edit-scene').focus({preventScroll:true})}"
    )
    # Save the scroll position before the next redraw. Editing one field should not move the
    # person back to the top.
    scroll = ev("ui.$('.body').scrollTop")
    tap("studio:scene:mainstay")
    assert ev("ui.studio.edit.key==='mainstay' && ui.studio.step===1")
    tap("studio:next")
    page.locator(".studio-form input[type=text]").first.fill("Local draft")
    tap("back")
    assert ev("""()=>ui.$('details[data-run=scenes]').open && ui.$('.scene-audit').open &&
     ui.$('.technical').open && ui.shadowRoot.activeElement.dataset.a==='studio:scene:mainstay'""")
    assert abs(ev("ui.$('.body').scrollTop") - scroll) < 2, (
        ev("ui.$('.body').scrollTop"),
        scroll,
    )
    tap("studio:scene:mainstay")
    assert ev("ui.studio.step===2 && ui.studio.edit.title==='Local draft'")
    tap("studio:refresh")
    assert ev("ui.studio.edit.title==='Local draft' && ui.studio.step===2")
    tap("back")
    print(
        "PASS redacted download, technical details on request, named pencil, Back preserves scroll, expansion, focus and draft"
    )
    ev("""()=>{ const rows=ui.d.review.mainstay;rows[0].status='Missing entity';
    ui.d.pages.mainstay.av.audioMappingMissing=true;ui.draw(true)}""")
    # Each repair shortcut should take the administrator straight to the step containing the
    # affected setting.
    for route, step in [("fixLighting", 3), ("fixAudio", 4)]:
        tap("studio:" + route + ":mainstay")
        assert ev("ui.studio.step") == step
        assert ev(
            "ui.studio.edit.title==='Local draft' && ui.studio.edit.key==='mainstay'"
        )
        tap("back")
    ev("""()=>{ui.d.review.mainstay[0].status="Permission needed";
    delete ui.d.pages.mainstay.av.audioMappingMissing;ui.draw(true)}""")
    assert ev("""()=>!ui.$('[data-a^="studio:fix"]')""")
    tap("studio:open")
    tap("studio:check")
    tap("studio:refresh")
    tap("studio:home")
    tap("studio:edit:mainstay")
    assert ev("ui.studio.edit.title==='Local draft'")
    tap("studio:next")
    tap("studio:next")
    assert ev("ui.studio.step===7 && !calls.length && !historyRows.length"), ev(
        "[ui.studio.error,calls]"
    )
    ev(
        """async()=>{ui.d.admin=false;await ui.act("studio:save");ui.hide();ui.paint();}"""
    )
    page.wait_for_timeout(250)
    ev("""async()=>{for(const a of ['setup','history','report','studio:open','profile:open',
       'studio:scene:mainstay','studio:fixAudio:mainstay','profile:apply','reload','openHA',
       'app:'+ui.d.pages.apps.items.findIndex(x=>x.path==='/lovelace')]) await ui.act(a);
       await ui.open(["setup"]);}""")
    assert ev(
        "!ui.stack.length && !ui.studio && !ui.$('.backstage') && !calls.length && !historyRows.length"
    )
    assert not errors, errors
    print(
        "PASS lighting and audio repair, ineligible link suppressed, Check again, permissions and no commands"
    )


with sync_playwright() as pw:
    browser = launch(pw)
    for path in sys.argv[1:]:
        print(Path(path).name)
        tab = make(browser, file=Path(path).resolve(), w=390, h=844)
        exercise(tab)
        tab.close()
    browser.close()
