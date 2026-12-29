"""Read-only report, native Compose pickers and reviewed activation with fictional devices."""

from browser_helpers import ROOT, launch, make, sync_playwright


def exercise(browser, w, h):
    tab = make(browser, ROOT.parent / "docs/index.html", w=w, h=h)
    tab.set_default_timeout(4000)
    errors = []
    tab.on("pageerror", lambda e: errors.append(str(e)))
    js = tab.evaluate
    assert js("ui.options.preview && !ui.rehearsalLink()")
    js("""()=>{
    window.reads=0;window.writes=0;window.posts=[];
    ui.options.preview=false;
    ui.d.starter=true;
    window.sample={mode:"fresh",revision:ui.d.revision,saved:[],hasFloors:true,withheld:{},offline:[],unassigned:["Sample light"],
     rooms:[{area:"a",name:"Gallery",controls:[{name:"<b>group</b>",group:"a"}],choices:[],floor:"Main"}]};
    const data={areas:{a:"Gallery",b:"Library",c:"Porch"},areaInfo:{a:{floor:"Main"},b:{floor:"Upper"}},floors:["Main","Upper"],
      entities:{},photos:["apps.webp"],scenes:{},digest:"demo",revision:ui.d.revision,
      common:{navigation:{swipe_order:["apps"],home:"apps"},label:"Ensemble",catalog:{}}};
    function add(id,name,area,kind,dim=false){
      data.entities[id]={name,area,kind,dim,reason:""};
      ui.h.states[id]={state:kind==="temperature"?"71":"off",attributes:{unit_of_measurement:"°F"}};
    }
    add("light.demo_key","Key light","a","light",true);
    add("light.demo_fill","Fill light","a","light");
    add("light.demo_second","Other room light","b","light");
    add("fan.demo_ceiling","Fan","a","fan");
    add("switch.demo_socket","Socket","a","outlet");
    add("sensor.demo_t","Air","a","temperature");
    add("sensor.demo_second","Thermostat","a","temperature");
    add("sensor.demo_other","Outside","c","temperature");
    add("media_player.demo_tv","Gallery TV","a","tv");
    ui.h.states["media_player.demo_tv"].attributes.source_list=["Port 1","Port 2"];
    ui.h.fetchWithAuth=async(path,opts)=>{
      let v;
      if(path.endsWith("rehearsal?mode=fresh")&&opts.method==="GET"&&opts.cache==="no-store"){
        reads++;v=sample;
      }else if(path.endsWith("profile/studio")&&!opts.method)v=data;
      else if(path.endsWith("-review")){
        posts.push(JSON.parse(opts.body));v={token:"reviewed",files:{Added:[]}};
      }else if(path.endsWith("-apply")&&opts.headers["X-Ensemble-Review"]==="reviewed"){
        posts.push(JSON.parse(opts.body));data.scenes=posts[1].scenes;data.common.navigation={home:posts[1].home,swipe_order:posts[1].order};v={};
      }else throw Error("Unexpected request");
      return {ok:true,json:async()=>structuredClone(v)}
    };
    ui.h.callService=()=>{writes++;throw Error("Unrequested command")};
    ui.sync=async()=>true;
    ui.go("apps");ui.paint();
    }""")
    assert js("ui.$('h1').textContent==='Welcome to Ensemble' && reads===0")
    assert js("""!!ui.$('.rh-welcome [data-a="profile:open"]')""")

    def act(a):
        js("a=>ui.act('rehearsal:'+a)", a)

    def click(name):
        tab.locator("#composer button").filter(has_text=name).first.click()

    tab.locator('[data-a="rehearsal:fresh"]').first.click()
    tab.locator(".rh-notes h2").first.wait_for()
    assert js("reads===1&&!ui.$('.rh-notes article b')&&!ui.$('.rh-tile')")
    js("sample.unassigned=[]")
    act("recheck")
    assert js(
        "reads===2 && ui.$('.rh-notes').textContent.includes('1 no longer flagged')"
    )
    with tab.expect_download() as got:
        act("summary")
    assert "Gallery" not in got.value.path().read_text()
    with tab.expect_download() as got:
        act("download")
    assert "Gallery" in got.value.path().read_text()
    act("compose")
    click("Gallery")
    click("Library")
    assert js("ui.composer.pending.join()==='a,b'")
    click("Rehearsal")
    assert js("!ui.composer && ui.stack.at(-1)[0]==='rehearsal'")
    act("compose")
    click("Compose Your Scene")
    click("Name Your Scene")
    tab.locator("#composer input").first.fill("Evening")
    click("Set Title")
    click("Select Readings")
    assert not tab.locator("#composer select").count()
    assert js("ui.composer.el.innerText.includes('71°F')")
    tab.locator("#composer input[type=search]").fill("Porch")
    click("Porch")
    click("Done")
    assert js('ui.composer.d.sensors.temperature==="sensor.demo_other"')
    assert js("""Array.from(ui.composer.el.querySelectorAll(".cs-control .tile span"))
      .every(label=>label.clientWidth>110 && label.clientHeight<75)""")
    click("Lights")
    assert js("ui.composer.work.all.size===3&&ui.composer.work.main.size===2")
    tab.locator("#composer .cs-grid input").nth(1).click()
    click("Mood Lighting")
    click("Calm")
    click("Set Mood")
    click("Done")
    click("Fans")
    click("Done")
    click("Switches")
    assert js("!ui.composer.work.main.size && !ui.composer.work.all.size")
    tab.locator("#composer .cs-grid input").first.click()
    click("Done")
    click("Entertainment")
    click("TV or display")
    click("Gallery TV")
    click("Port 1")
    click("Live TV")
    click("Done")
    assert js("ui.composer.d.av.ports.live==='Port 1'")
    click("Review Scene")
    assert js("!writes && posts.length===1")
    click("Save Scene")
    tab.locator("#composer").get_by_text("Your Scenes", exact=True).first.wait_for()
    assert js("""()=>{
      const c=Object.values(posts[0].scenes)[0].composition;
      return c.lights.length===1&&c.moods.length===1&&c.fans.length===1&&c.switches.length===1&&!c.switch_button.length&&JSON.stringify(posts[0])===JSON.stringify(posts[1])
    }""")
    click("Add Scene")
    click("Your Scenes")
    click("Close")
    js("sample.revision='stale'")
    act("fresh")
    assert js("ui.$('.rh-notes').textContent.includes('Couldn’t read')")
    js("sample.revision=ui.d.revision")
    act("recheck")
    js("ui.reconcileAccess({...ui.d,admin:false})")
    assert js("!ui.stack.length && !ui.$('#sheet').textContent && writes===0")
    act("fresh")
    js("ui.reconcileAccess({...ui.d,revision:'changed'})")
    assert js("!ui.stack.length && !ui.$('#sheet').textContent")
    js(
        """()=>{ui.h.fetchWithAuth=()=>new Promise(r=>window.complete=r);window.pending=ui.act('rehearsal:fresh')}"""
    )
    tab.wait_for_function("typeof window.complete==='function'")
    act("exit")
    js("complete({ok:true,json:async()=>sample}); pending")
    assert js("!ui.stack.length && !ui.$('#sheet').textContent && writes===0")
    assert not errors, errors
    print(
        "PASS gated report, pickers, groups, readings, AV, commit, late replies and no device calls",
        w,
        h,
    )
    tab.close()


if __name__ == "__main__":
    with sync_playwright() as driver:
        instance = launch(driver)
        for size in [(360, 740), (1280, 800)]:
            exercise(instance, *size)
        instance.close()
