"""Practice on synthetic projections in the real card. Block all service calls."""

from browser_helpers import ROOT, launch, make, sync_playwright


def exercise(browser, width, height):
    """Cover starter, ambiguous controls, cancellation and two small screens."""
    tab = make(browser, ROOT.parent / "docs/index.html", w=width, h=height)
    errors = []
    tab.on("pageerror", lambda e: errors.append(str(e)))
    js = tab.evaluate
    assert js("ui.options.preview && !ui.rehearsalLink()")
    js("""() => {
      window.reads = 0;
      window.writes = 0;
      window.demoRoom = (name, kinds) => ({
        area:name, name, floor:"", score:30, why:"Ready", readings:[], choices:[],
        controls:kinds.map((kind,i)=>({key:name+i, area:name, name:kind+" "+i,
          kind:kind==="group"?"light":kind, group:kind==="group"?"membership":undefined}))
      });
      window.sample = {
        revision:ui.d.revision, mode:"fresh", saved:[], hasFloors:false,
        rooms:[demoRoom("Studio",["light","fan"]),demoRoom("Den",["tv"])],
        offline:[], unassigned:[], withheld:{}
      };
      ui.d.starter = true;
      ui.options.preview = false;
      ui.h.fetchWithAuth = async(path, opts) => {
        if(path !== "/api/ensemble/profile/rehearsal?mode=fresh" ||
          opts.method !== "GET" || opts.cache !== "no-store") throw Error();
        reads++;
        return {ok:true,json:async()=>structuredClone(sample)};
      };
      ui.h.callService = () => { writes++; throw Error() };
      ui.go("apps");
      ui.paint();
    }""")
    assert js('ui.$("h1").textContent==="Welcome to Ensemble" && reads===0')
    assert js("!!ui.$('.rh-welcome [data-a=\"profile:open\"]')")

    def run(action):
        """Dispatch through the same router as the physical buttons."""
        js("action=>ui.act('rehearsal:'+action)", action)

    def body():
        """Return only the current dialog, never the underlying dashboard."""
        return js("ui.$('#sheet').textContent")

    tab.locator('[data-a="rehearsal:fresh"]').first.click()
    tab.wait_for_function("!!ui.$('.rh-tile')")
    assert js("reads===1 && ui.$('#sheet').querySelectorAll('.rh-tab').length===2")
    assert "Simulation only" in body()
    assert js("!!ui.$('.rh-welcome [data-a=setup]')")
    run("report")
    assert "Other optional improvements · 0" in body()
    run("home")
    tab.locator(".rh-tile").first.click()
    assert "Preview on" in body()
    assert js("ui.$('.body').scrollWidth <= ui.$('.body').clientWidth+1")
    run("rooms")
    run("room:1")
    run("first:1")
    assert js("ui.$('.rh-tab').textContent==='Den'")
    js("ui.paint()")
    assert js("reads===1")
    run("exit")
    assert js("!ui.stack.length && !ui.$('#sheet').textContent")
    js(
        "sample.rooms=[demoRoom('Gallery',['light','light','group','fan','fan','tv','tv'])]"
    )
    run("fresh")
    assert "Control checks" in body()
    assert js("ui.$('.rh-tiles').children.length===2")
    run("pick:0:2")
    assert js("ui.$('.rh-tiles').children.length===3")
    run("pick:0:2")
    assert js("ui.$('.rh-tiles').children.length===2")
    run("pick:0:2")
    js("sample.rooms[0].controls[2].group='new membership'")
    run("recheck")
    assert js("ui.$('.rh-tiles').children.length===2")
    run("pick:0:3")
    run("pick:0:4")
    assert js("ui.$('.rh-tiles').children.length===3")
    assert "fan 4" in js("ui.$('.rh-tiles').textContent")
    run("exit")
    for kinds in [["group"], ["fan", "fan"], ["tv", "tv"]]:
        js("kinds=>sample.rooms=[demoRoom('Atrium',kinds)]", kinds)
        run("fresh")
        assert "One control" in body()
        run("pick:0:0")
        assert js("!!ui.$('.rh-tile')")
        run("exit")
    js("sample.rooms=[]; sample.unassigned=['Pendant']; sample.firstControl='Pendant'")
    run("fresh")
    assert "Assign Pendant" in body()
    js(
        "sample.unassigned=[]; sample.firstControl=null; sample.rooms=[demoRoom('Loft',['light'])]"
    )
    run("recheck")
    assert "Assign Pendant" not in body() and "Loft" in body()
    js("sample.rooms=[]; sample.withheld={'Disabled':2}")
    run("recheck")
    assert "Disabled" in body()
    run("report")
    assert "Optional improvements" in body()
    run("exit")
    js("sample.revision='outdated'")
    run("fresh")
    assert "Couldn’t read" in body()
    js("sample.revision=ui.d.revision")
    run("recheck")
    assert "Couldn’t read" not in body()
    run("exit")
    # An access or revision change must also erase visible results and selections.
    js("""() => {
        sample.rooms = Array.from({length:7}, (_,i)=>demoRoom("Example "+i,["light"]));
        sample.rooms[0].controls[0].name="<b>Fictional label</b>";
        sample.rooms[0].controls[0].duplicate=true;
        sample.rooms[6].choices=[{metric:"humidity",count:2}];
    }""")
    run("fresh")
    assert js("ui.$('.rh-strip').children.length===4 && !ui.$('.rh-tile b')")
    assert "Optional improvements · 1" in body()
    run("report")
    assert "Optional for these scenes · 1" in body()
    assert "Other optional improvements · 1" in body()
    run("rooms")
    assert js("ui.$('.rh-form .lines').children.length===7")
    run("room:6")
    run("toggle:0")
    js("ui.act('reload')")
    js("ui.reconcileAccess({...ui.d,admin:false})")
    assert js("!ui.stack.length && !ui.$('#sheet').textContent && writes===0")
    run("fresh")
    js("ui.reconcileAccess({...ui.d,revision:'changed'})")
    assert js("!ui.stack.length && !ui.$('#sheet').textContent")
    js("""() => {
      ui.h.fetchWithAuth = () => new Promise(r=>window.complete=r);
      window.pending = ui.act('rehearsal:fresh');
    }""")
    tab.wait_for_function("typeof window.complete==='function'")
    run("exit")
    js("complete({ok:true,json:async()=>sample}); pending")
    assert js("!ui.stack.length && !ui.$('#sheet').textContent && writes===0")
    assert not errors, errors
    print(
        "PASS no startup scan, scenes, group undo, choices, recheck, exit, no commands",
        width,
    )
    tab.close()


if __name__ == "__main__":
    with sync_playwright() as driver:
        instance = launch(driver)
        for size in [(360, 740), (1280, 800)]:
            exercise(instance, *size)
        instance.close()
