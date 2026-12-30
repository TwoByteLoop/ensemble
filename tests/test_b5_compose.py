"""Exercise recovery and one-tap scene editing in the actual card with local fixtures."""

from browser_helpers import ROOT, launch, sync_playwright
from test_rehearsal_ui import prepare_editor, seed_editor


def exercise(browser):
    """Interrupt a task, resume twice and confirm unrelated work stays intact."""
    tab, errors = prepare_editor(browser, 390, 844)
    js = tab.evaluate
    screen = tab.locator("#composer")

    def button(name):
        return screen.get_by_role("button", name=name, exact=True)

    def reopen():
        js("ui.act('compose:manage')")
        screen.locator(".cs-panel button").first.wait_for()

    def interrupt():
        js("""async () => {
          const c = ui.composer;
          await c.book.tail;
          c.close();
        }""")
        js(
            "()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())))"
        )

    try:
        reopen()
        # One permitted thermometer and one inaccessible candidate.
        js("""()=>{
          const c=ui.composer;
          c.e['sensor.demo_second'].allowed=false;
          Object.assign(c.e['light.demo_fill'],{group:true,bounds:[0,100]});
        }""")
        screen.locator("button").filter(has_text="Gallery").first.click()
        assert js("!ui.composer.hasDrafts()")
        button("Compose Your Scene").click()
        assert js("ui.composer.hasDrafts() && ui.composer.d.title === ''")
        assert js(
            "ui.composer.d.sensors.temperature==='sensor.demo_t' && !ui.composer.d.sensors.humidity"
        )
        assert js(
            "ui.composer.el.querySelector('.edit-guide').textContent.startsWith('Give')"
        )
        for width, height in [
            (320, 568),
            (844, 390),
            (1024, 768),
            (1440, 900),
            (390, 844),
        ]:
            tab.set_viewport_size({"width": width, "height": height})
            assert js("""()=>{
              const h=ui.composer.el.querySelector("header"),r=[...h.children].map(n=>n.getBoundingClientRect());
              return r.every(x=>x.left>=-1&&x.right<=innerWidth+1)&&
                r.every((x,i)=>r.slice(i+1).every(y=>x.right<=y.left+1||x.bottom<=y.top+1||y.bottom<=x.top+1));
            }"""), width
        interrupt()
        js("ui.h.user.id='another'")
        reopen()
        assert js("!ui.composer.hasDrafts()")
        interrupt()
        js("ui.h.user.id='preview'")
        reopen()
        button("Edit draft New Scene").click()
        button("Name Your Scene").click()
        field = screen.get_by_label("Scene name", exact=True)
        field.fill("Quiet Evening")
        field.press("Enter")
        js(
            "Object.assign(ui.composer.e['light.demo_fill'],{group:true,bounds:[0,100]})"
        )
        button("Add All Lights").click()
        button("Add Fans").click()
        assert js("""()=>{
          const c=ui.composer;
          return c.d.spec.lights.length===2 && c.d.spec.fans.length===1 &&
            c.el.querySelector(".edit-guide").textContent.startsWith("Preview") &&
            !writes&&!posts.length;
        }""")
        button("Select Background").click()
        assert screen.locator(".g5-thumb").count() >= 6
        screen.locator(".g5-thumb").first.click()
        button("My Photos").click()
        screen.locator(".g5-upload").set_input_files(
            ROOT.parent / "examples/demo/backgrounds/study.webp"
        )
        screen.locator(".g5-thumb[data-key^=scene_][aria-pressed=true]").wait_for()
        assert js("Object.keys(ui.composer.s.pictures).length===1")
        interrupt()
        tab.reload()
        tab.wait_for_function("()=>!!ui.d&&!!ui.$('.slide')")
        seed_editor(tab)
        reopen()
        button("Edit draft Quiet Evening").click()
        button("Apply Background").click()
        assert js("""()=>{
          const c=ui.composer;
          return c.d.background.startsWith('scene_') && c.s.pictures[c.d.background].length>0;
        }""")
        button("Edit Lights").click()
        screen.locator(".cs-grid input").nth(1).click()
        assert js("ui.composer.workChanged()")
        button("Close").click()
        button("Review Scene Before Discarding").click()
        screen.locator(".cs-decision").get_by_role("button", name="Cancel").click()
        assert js("ui.composer.workChanged() && ui.composer.task==='controls'")
        button("Close").click()
        button("Resume Later").click()
        button("Edit draft Quiet Evening").click()
        assert js("ui.composer.workChanged() && ui.composer.work.main.size===1")
        tab.keyboard.press("Escape")
        button("Discard Changes").click()
        assert js(
            "ui.composer.d.spec.lights.length===2 && ui.composer.d.spec.fans.length===1"
        )
        button("Close").click()
        button("Resume Later").click()
        button("Discard draft Quiet Evening").click()
        screen.locator(".cs-decision").get_by_role(
            "button", name="Discard Scene Draft"
        ).click()
        button("Edit draft Quiet Evening").wait_for(state="detached")
        interrupt()
        reopen()
        assert js("!ui.composer.hasDrafts() && !writes && !posts.length")
        screen.locator("button").filter(has_text="Gallery").first.click()
        button("Compose Your Scene").click()
        button("Name Your Scene").click()
        field.fill("Gallery Lights")
        field.press("Enter")
        button("Add All Lights").click()
        js("""() => {
          ui.h.fetchWithAuth=async (path, options) => {
            if(path.endsWith("-review")){
              ui.h.fetchWithAuth=provider;
              throw Error("Temporary interruption");
            }
            return provider(path, options);
          };
        }""")
        button("Save Scene").click()
        button("Retry").click()
        screen.get_by_text("Profile changes").wait_for()
        button("Save Scene").click()
        button("Edit Gallery Lights").click()
        assert js("!ui.composer.hasDrafts()")
        button("Select Background").click()
        button("Cancel").click()
        assert js("!ui.composer.hasDrafts()")
        button("Close").click()
        button("Edit Gallery Lights").click()
        button("Edit scene name · Gallery Lights").click()
        field.fill("Gallery Lights II")
        field.press("Enter")
        assert js("ui.composer.hasDrafts()")
        interrupt()
        reopen()
        button("Edit draft Gallery Lights II").click()
        assert js("ui.composer.d.title==='Gallery Lights II'")
        button("Save Scene").click()
        button("Edit Gallery Lights II").wait_for()
        assert js("!ui.composer.hasDrafts() && posts.length===4 && !writes")
        button("Edit Gallery Lights II").click()
        js("""()=>{
          const c=ui.composer;
          c.d.title="Ready now";
          c.d.entertainment={systems:[{id:"offline_input",sources:[],apps:[],channels:[]}],default:"offline_input"};
          c.editor();
        }""")
        button("Save Scene").click()
        button("Save Ready Changes").click()
        button("Edit draft Ready now").wait_for()
        assert js("""()=>{
          const c=ui.composer, saved=c.s.scenes[c.s.home];
          return !saved.entertainment && saved.title==="Ready now" && saved.composition.lights.length===2
            && c.hasDrafts() && posts.length===6;
        }""")
        interrupt()
        js("""()=>{
          ui.h.fetchWithAuth=async(path,options)=>{
            const result=await provider(path,options);
            if(!path.endsWith("profile/studio"))return result;
            const d=await result.json();
            Object.values(d.scenes)[0].title="Edited elsewhere";
            return {...result,json:async()=>d};
          };
        }""")
        reopen()
        button("Edit draft Ready now").click()
        assert js(
            "ui.composer.conflict && ui.composer.d.entertainment.systems[0].id==='offline_input'"
        )
        js("ui.composer.d.entertainment=undefined;ui.composer.editor()")
        button("Save Scene").click()
        screen.get_by_text("The saved scene changed", exact=False).first.wait_for()
        assert js("posts.length===7 && !writes && ui.composer.hasDrafts()")
        interrupt()
        js("ui.act('compose:glass')")
        screen.locator(".g5-presets").first.get_by_text("Deep").click()
        link = screen.get_by_role("switch")
        link.click()
        assert link.get_attribute("aria-checked") == "true"
        assert js(
            "ui.style.getPropertyValue('--blur')===ui.style.getPropertyValue('--menu-blur')"
        )
        button("Done").click()
        assert js("!writes && posts.length===7")
        assert not errors, errors
        print(
            "PASS scene draft isolation, gallery recovery, quick add, task cancellation and glass"
        )
    finally:
        tab.close()


if __name__ == "__main__":
    with sync_playwright() as driver:
        instance = launch(driver)
        try:
            exercise(instance)
        finally:
            instance.close()
