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
      if(path.endsWith("rehearsal?details=1&mode=fresh")&&opts.method==="GET"&&opts.cache==="no-store"){
        reads++;v=sample;
      }else if(path.endsWith("profile/studio")&&!opts.method)v=data;
      else if(path.endsWith("-review")){
        posts.push(JSON.parse(opts.body));v={token:"reviewed",files:{Added:[]}};
      }else if(path.endsWith("-apply")&&opts.headers["X-Ensemble-Review"]==="reviewed"){
        posts.push(JSON.parse(opts.body));const applied=posts.at(-1);data.scenes=applied.scenes;data.common.navigation={home:applied.home,swipe_order:applied.order};v={};
      }else throw Error("Unexpected request");
      return {ok:true,json:async()=>structuredClone(v)}
    };
    window.provider=ui.h.fetchWithAuth;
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
    click("Live TV")
    click("Select input")
    click("Port 1")
    click("Connect")
    click("Done")
    assert js("ui.composer.d.av.ports.live==='Port 1'")
    click("Save Scene")
    assert js("!writes && posts.length===1")
    click("Save Scene")
    tab.locator("#composer").get_by_text("Your Scenes", exact=True).first.wait_for()
    assert js("""()=>{
      const c=Object.values(posts[0].scenes)[0].composition;
      return c.lights.length===1&&c.moods.length===1&&c.fans.length===1&&c.switches.length===1&&!c.switch_button.length&&JSON.stringify(posts[0])===JSON.stringify(posts[1])
    }""")
    click("Add Scene")
    click("Your Scenes")
    verify_management(tab)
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
    js("ui.h.fetchWithAuth=window.provider;ui.act('rehearsal:fresh')")
    verify_refinements(tab)
    assert not errors, errors
    print(
        "PASS gated report, pickers, groups, readings, AV, commit, late replies and no device calls",
        w,
        h,
    )
    tab.close()


def verify_management(tab):
    """Exercise the same reorder and deletion UI used in Backstage."""
    js = tab.evaluate
    screen = tab.locator("#composer")

    def button(name):
        return screen.get_by_role("button", name=name, exact=True)

    js("""()=>{
      const c=ui.composer,s=c.s;
      window.first=s.home;
      s.scenes.second={...structuredClone(s.scenes[first]),title:"Another"};
      s.order.push("second");c.library();
    }""")
    handle = button("Move Evening")
    handle.press("ArrowDown")
    button("Undo").wait_for()
    assert js("posts.at(-1).order[0]==='second'&&posts.at(-1).home===first")
    button("Undo").click()
    tab.wait_for_function("ui.composer.s.order[0]===first && !ui.composer.applying")
    button("Delete Evening").click()
    assert button("Delete Scene").is_disabled()
    button("Opening scene Choose a replacement").click()
    button("Another").click()
    button("Cancel").click()
    assert js("ui.composer.s.home===first&&ui.composer.s.order.length===2")
    button("Delete Evening").click()
    button("Opening scene Choose a replacement").click()
    button("Another").click()
    button("Delete Scene").click()
    button("Undo").wait_for()
    assert js("ui.composer.s.home==='second'&&posts.at(-1).remove===first")
    button("Undo").click()
    handle.wait_for()
    assert js("ui.composer.s.home===first&&ui.composer.s.order[0]===first")
    button("Delete Another").click()
    button("Delete Scene").click()
    button("Delete Another").wait_for(state="detached")
    button("Delete Evening").click()
    button("Delete Scene").click()
    screen.get_by_text("Create a Scene", exact=True).wait_for()
    button("Undo").click()
    handle.wait_for()
    assert js(
        "ui.composer.s.home===first&&ui.composer.s.scenes[first].composition.moods.length===1&&writes===0"
    )


def verify_refinements(tab):
    """Use the built production card and a local home, never live equipment."""
    js = tab.evaluate
    js("""()=>{
      const original=ui.h.config;
      ui.h.config={location_name:"My Home",time_zone:"America/New_York"};
      window.names=[3,4].map(s=>ui.exportName(new Date(Date.UTC(2026,11,29,14,6,s))));
      ui.h.config=original;
    }""")
    assert js("window.names") == [
        "ensemble_profile_myhome_20261229_090603.zip",
        "ensemble_profile_myhome_20261229_090604.zip",
    ]
    for count in [0, 1, 3, 4, 12]:
        length = js(
            """async count=>{
          sample.saved=Array.from({length:count},(_,i)=>({name:"Area "+i,issues:["Check"]}));
          sample.offline=Array.from({length:count},(_,i)=>({name:"Panel "+i,kind:"tv",area:"a",refs:["media_player.panel_"+i]}));
          sample.rooms[0].controls=[];
          sample.unassigned=Array.from({length:27},(_,i)=>"Suggestion "+i);
          await ui.act("rehearsal:recheck");
          const p=ui.stack.at(-1).pilot;
          return [p.notes.length,ui.$(".rh-list").querySelectorAll(".rh-more").length,
            ui.$(".rh-level-0").querySelectorAll(".rh-row").length]
        }""",
            count,
        )
        assert length == [count * 2 + 27, 2 if count > 3 else 0, min(count, 3)]
    js("ui.act('rehearsal:all:0')")
    assert js("ui.$('.rh-level-0').querySelectorAll('.rh-row').length===12")
    tab.locator(".rh-search").fill("media_player.panel_7")
    tab.locator(".rh-list .rh-row").first.click()
    assert tab.locator(".rh-bottom button").count() == 1
    assert js(
        """()=>{const b=ui.$('.rh-bottom button'),r=b.getBoundingClientRect();return r.bottom<=innerHeight&&b.contains(ui.shadowRoot.elementFromPoint(r.left+20,r.top+20))}"""
    )
    tab.locator(".rh-bottom button").click()
    tab.locator(".rh-search").wait_for()
    assert tab.locator(".rh-search").input_value() == "media_player.panel_7"
    tab.locator(".rh-search").fill("")
    js("ui.act('rehearsal:topic:0')")
    js("ui.act('rehearsal:note:24')")
    tab.keyboard.press("Escape")
    tab.locator(".rh-search").wait_for()
    assert js("ui.stack.at(-1).pilot.seen.size===2")
    js("ui.act('rehearsal:recheck')")
    assert js("!ui.stack.at(-1).pilot.seen.size && !writes")
    js("ui.act('rehearsal:compose')")
    js("""()=>{
      const c=ui.composer;
      c.create();c.pending=['a','b'];c.acceptRooms();c.configure('light');
      c.e['light.demo_second'].dim=true;
      c.tune(-1,'Focus');
      window.sent=[];
      window.realCall=ui.h.callService;
      ui.h.callService=async(domain,service,data)=>{sent.push([domain,service,data])};
      ui.h.states['light.demo_key']={state:'on',attributes:{brightness:51}};
    }""")
    assert js(
        "ui.composer.mood.levels['light.demo_key']>ui.composer.mood.levels['light.demo_second']"
    )
    assert not tab.locator("#composer select").count()

    def click(text):
        tab.locator("#composer button").filter(has_text=text).first.click()
        tab.wait_for_function("()=>!ui.composer?.busy")

    click("Live Preview")
    click("Key light")
    click("Live Preview")
    assert js(
        "sent.map(c=>c[2].level).join()==='0,20' && ui.composer.mood.levels['light.demo_key']===0"
    )
    click("Set Mood")
    assert js("sent.length===2 && ui.composer.work.moods.length===1")
    click("Focus")
    click("Live Preview")
    click("Key light")
    click("Cancel")
    assert js(
        "sent.map(c=>c[2].level).join()==='0,20,100,20' && ui.composer.work.moods[0].levels['light.demo_key']===0"
    )
    click("Focus")
    click("Live Preview")
    click("Key light")
    click("Set Mood")
    assert js("sent.map(c=>c[2].level).join()==='0,20,100,20,100'")
    click("Done")
    tab.locator('#composer [aria-label="Edit Rooms"]').click()
    tab.locator('#composer [aria-label="Remove Gallery"]').click()
    click("Keep room")
    tab.locator('#composer [aria-label="Remove Gallery"]').click()
    click("Remove room")
    click("Apply Rooms")
    assert js("ui.composer.ids('light').length===1&&!ui.composer.d.spec.lights.length")
    tab.locator('#composer [aria-label="Edit Rooms"]').click()
    click("Gallery")
    click("Apply Rooms")
    assert js(
        "ui.composer.ids('light').length===3 && ui.composer.d.spec.lights.length===2"
    )
    js("""()=>{
      const c=ui.composer;
      for(const [id,name,platform,pair] of [
        ['media_player.apple','Apple TV','apple_tv',1],['remote.apple','Remote','apple_tv',1],
        ['media_player.stream','Android TV','androidtv_remote',2],['remote.stream','Controller','androidtv_remote',2],
        ['media_player.mirror','Mirror receiver','cast',2],['media_player.hdmi','HDMI stick','cast',3]
      ]){
        c.options.push(id);c.e[id]={name,area:"a",platform,equipment:pair,reason:""};
        ui.h.states[id]={state:"on",attributes:id==="media_player.apple"?{source_list:["Netflix","Local Channel"]}:{app_id:"com.netflix.ninja"}};
      }
      ui.h.states["media_player.demo_tv"].state="on";
      ui.h.states["media_player.demo_tv"].attributes.source="Port 1";
      c.entertainment();
    }""")
    click("TV or display")
    click("Gallery TV")
    assert js(
        "!ui.composer.el.innerText.includes('Mirror receiver')&&ui.composer.el.innerText.includes('HDMI stick')"
    )
    click("Apple TV")
    click("Help me identify")
    assert js("!ui.composer.av.ports.apple")
    click("Use this input")
    click("Connect")
    click("Android TV")
    click("Select input")
    click("Port 2")
    click("Connect")
    assert js(
        "ui.composer.av.googleRemote==='remote.stream' && ui.composer.av.cast==='media_player.mirror'"
    )
    click("Audio output")
    click("Other audio output")
    tab.locator("#composer .cs-input input").fill("Receiver")
    click("Done")
    click("Volume controls")
    click("No volume control")
    assert js(
        "ui.composer.av.volumeVia==='none' && ui.composer.av.audioOutput.name==='Receiver'"
    )
    click("Volume controls")
    click("Apple TV")
    assert js(
        "ui.composer.av.volumeVia==='apple' && ui.composer.av.audioOutput.name==='Receiver'"
    )
    click("Choose Your Apps")
    netflix = tab.locator('#composer input[aria-label="Include Netflix in Scene"]')
    assert netflix.count() == 1
    netflix.check()
    click("Refresh apps")
    assert netflix.is_checked()
    click("Done")
    click("Done")
    assert js("ui.composer.d.av.sceneApps.length===1&&sent.length===5&&!writes")
    assert js("""()=>{
      const c=ui.composer,d=c.d,r=c.roomChanges;
      // Put a player in a supporting room. Remove both rooms and restore
      // them in the opposite sequence, leaving a third room active.
      c.e["media_player.stream"].area=c.e["remote.stream"].area=c.e["media_player.mirror"].area="b";
      const app=d.av.sceneApps[0];
      d.av.appPlayer={[app]:"google"};
      d.spec.moods=[{name:"Together",levels:{"light.demo_key":15,"light.demo_second":45}}];
      d.title="New room test";
      r.apply(["a","c"]);
      if(d.av.google||d.av.sceneApps.length||d.av.appPlayer[app])return false;
      d.spec.moods=structuredClone(d.spec.moods);
      d.spec.moods[0].name="Renamed";
      r.apply(["c"]);
      if(d.av||d.spec.moods.length)return false;
      r.apply(["c","b"]);
      if(d.av.tv||d.av.adapter!=="player"||!d.av.google||d.av.ports.google)return false;
      r.apply(["b","a","c"]);
      const scene=c.buildScene(), mood=scene.composition.moods[0];
      return mood.name==="Renamed"&&mood.levels["light.demo_key"]===15&&mood.levels["light.demo_second"]===45&&
        !("draftKey" in mood)&&scene.av.ports.google==="Port 2"&&scene.av.appPlayer[app]==="google"&&sent.length===5;
    }""")
    js("""()=>{ui.composer.close();ui.h.callService=window.realCall;ui.hide()}""")


if __name__ == "__main__":
    with sync_playwright() as driver:
        instance = launch(driver)
        for size in [(360, 740), (1280, 800)]:
            exercise(instance, *size)
        instance.close()
