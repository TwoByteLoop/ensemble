"""Read-only report, native Compose pickers and reviewed activation with fictional devices."""

from browser_helpers import ROOT, launch, make, sync_playwright


def prepare_editor(browser, w, h):
    """Use the same isolated dashboard for draft, picker and setup tests."""
    tab = make(browser, ROOT.parent / "docs/index.html", w=w, h=h)
    tab.set_default_timeout(4000)
    errors = []
    tab.on("pageerror", lambda e: errors.append(str(e)))
    seed_editor(tab)
    return tab, errors


def seed_editor(tab):
    """Initialize a fictional provider, including after a real browser reload."""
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
        posts.push(JSON.parse(opts.body));const applied=posts.at(-1);
        if(applied.audio_only){
          data.common.audio_systems??={};
          data.common.audio_systems[applied.audio_only]=applied.system;
          data.revision=ui.d.revision="audio-revision";data.digest="audio-digest";
          v={revision:data.revision};
        }else{
          data.scenes=applied.scenes;
          data.common.navigation={home:applied.home,swipe_order:applied.order};v={};
        }
      }else throw Error("Unexpected request");
      return {ok:true,json:async()=>structuredClone(v)}
    };
    window.provider=ui.h.fetchWithAuth;
    ui.h.callService=()=>{writes++;throw Error("Unrequested command")};
    ui.sync=async()=>true;
    ui.go("apps");ui.paint();
    }""")


def exercise(browser, w, h):
    tab, errors = prepare_editor(browser, w, h)
    js = tab.evaluate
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
    tab.locator('#composer input[type="search"]').first.wait_for()
    assert js("!ui.composer.hasDrafts() && !ui.composer.pending.length")
    click("Gallery")
    click("Library")
    click("Compose Your Scene")
    click("Name Your Scene")
    tab.locator("#composer input").first.fill("Evening")
    tab.locator('#composer input[aria-label="Scene name"]').press("Enter")
    tab.locator("#composer .read-edit").click()
    assert not tab.locator("#composer select").count()
    assert js("ui.composer.el.innerText.includes('71°F')")
    tab.locator("#composer input[type=search]").fill("Porch")
    click("Porch")
    click("Apply Readings")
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
    # Legacy profiles still use the original input, tuner and audio settings.
    js("ui.composer.legacyEntertainment()")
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
    tab.locator("#composer h1").get_by_text("Create a Scene", exact=True).wait_for()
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
    handle = screen.get_by_role("button", name="Move Evening, position")
    handle.press("ArrowDown")
    tab.wait_for_function("ui.composer.s.order[0]==='second' && !ui.composer.applying")
    assert not button("Undo").count()
    assert js("posts.at(-1).order[0]==='second'&&posts.at(-1).home===first")
    handle.press("ArrowUp")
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
    assert js("""()=>{
      const el=ui.composer.el;
      const spacing=el.querySelector(".arrange .cs-body h3").getBoundingClientRect().top -
        el.querySelector(".cs-undo").getBoundingClientRect().bottom;
      return spacing>=16 && spacing<=20;
    }""")
    button("Undo").click()
    handle.wait_for()
    assert js("ui.composer.s.home===first&&ui.composer.s.order[0]===first")
    button("Delete Another").click()
    button("Delete Scene").click()
    button("Delete Another").wait_for(state="detached")
    button("Delete Evening").click()
    button("Delete Scene").click()
    button("Undo").wait_for()
    button("Undo").click()
    handle.wait_for()
    assert js(
        "ui.composer.s.home===first&&ui.composer.s.scenes[first].composition.moods.length===1&&writes===0"
    )


def verify_lighting_options(tab):
    """Exercise native zone choices, ordering and icon overrides before live control."""
    editor = tab.locator("#composer")
    js = tab.evaluate

    def click(text):
        editor.locator("button").filter(has_text=text).first.click()
        tab.wait_for_function("()=>!ui.composer.busy")

    def order():
        return editor.locator(".cs-grid[data-id]").evaluate_all(
            "rows=>rows.map(r=>r.dataset.id)"
        )

    assert order() == ["light.demo_fill", "light.demo_key", "light.demo_second"]
    editor.locator('[aria-label="Options for Gallery"]').click()
    click("Organize into Zones")
    editor.get_by_label("Fill light", exact=True).check()
    click("Create Zone")
    editor.locator(".cs-input input").fill("Wash")
    editor.locator('[aria-label="Rename Fill light"]').click()
    editor.locator(".cs-options-dialog .cs-input input").fill("Accent")
    click("Apply")
    click("Save Zone")
    click("Add Zone")
    editor.get_by_label("Key light", exact=True).check()
    editor.locator(".cs-input input").fill("Stage")
    click("Save Zone")
    editor.locator('[aria-label="Move Stage"]').press("ArrowUp")
    click("Done")
    assert order() == ["light.demo_key", "light.demo_fill", "light.demo_second"]
    assert editor.locator("[data-zone-heading]").all_text_contents() == [
        "Stage",
        "Wash",
    ]
    assert (
        editor.locator('[data-id="light.demo_fill"]').inner_text().startswith("Accent")
    )
    click("Mood Lighting")
    click("Focus")
    title = editor.locator(".cs-mood-name input")
    icon = editor.locator(".cs-mood-icon")
    title.fill("Movie Night")
    assert icon.locator('[data-glyph="clapper"]').count() == 1
    icon.click()
    editor.get_by_label("Find an icon").fill("popcorn")
    editor.locator('[aria-label="Popcorn"]').click()
    title.fill("Family Night")
    assert icon.locator('[data-glyph="popcorn"]').count() == 1
    icon.click()
    click("Use Suggested Icon")
    assert icon.locator('[data-glyph="night"]').count() == 1
    title.fill("Focus")
    icon.click()
    editor.locator('[aria-label="Popcorn"]').click()
    assert js("!sent.length && ui.composer.mood.icon==='popcorn' && !writes")


def verify_zone_controls(browser):
    """Exercise the dashboard drawer with a long list and intercept every action."""
    tab = make(browser, ROOT.parent / "docs/index.html", w=360, h=740)
    errors = []
    tab.on("pageerror", lambda error: errors.append(str(error)))
    tab.evaluate("""()=>{
      const scene=ui.d.pages[ui.d.home], area=scene.area;
      const [id]=Object.keys(scene.lighting), sample=ui.d.devices[id], row=scene.lighting[id];
      const ids=Array.from({length:30},(_,n)=>"light.sample_"+n);
      window.sent=[];
      ui.h.callService=async(domain,method,data)=>sent.push(data);
      scene.areas=[area];scene.presets=['mood_1','mood_2','max'];scene.complete=true;
      scene.moodNames={mood_1:'Movie Night',mood_2:'Evening'};scene.moodIcons={mood_2:'popcorn'};
      scene.composition={lights:ids.slice(0,2),fans:[],switches:[],fan_button:[],switch_button:[],
        controlNames:{[ids[2]]:'Accent'},lightZones:[
          {key:'group_one',area,name:'Window',ids:ids.slice(0,13)},
          {key:'group_two',area,name:'Reading nook',ids:ids.slice(13,25)},
          {key:'group_three',area,name:'Solo',ids:[ids[25]]}
        ]};
      scene.lighting={};
      ids.forEach((key,i)=>{
        scene.lighting[key]={...row,area,name:'Light '+i,dim:true,starter:'native'};
        ui.d.devices[key]={...sample,kind:'light',name:'Light '+i,area,control:true,hidden:false};
        ui.h.states[key]={state:i<2?'on':'off',attributes:{brightness:255,supported_color_modes:['brightness']}};
      });
      ui.open(['lights',ui.d.home]);
    }""")
    panel = tab.locator("#sheet .body")
    row = panel.locator('[data-zone-heading="Window"]')
    assert row.get_by_text("2 of 13 on").count() == 1
    assert panel.get_by_text("Solo", exact=True).count() == 1
    assert panel.locator(".moods [data-glyph]").evaluate_all(
        "icons=>icons.map(i=>i.dataset.glyph)"
    ) == ["clapper", "popcorn", "sun"]
    row.locator("button[aria-expanded]").click()
    group = panel.locator('[data-zone-member="Window"]')
    group.wait_for()
    assert group.inner_text().startswith("Accent")
    tab.evaluate("""()=>{
      const body=ui.$('#sheet .body');
      body.scrollTop+=ui.$('[data-zone-member]').getBoundingClientRect().top-body.getBoundingClientRect().top+130;
    }""")
    context = panel.locator(".room-context")
    context.locator("b").wait_for()
    assert context.locator("b").text_content() == "Window"
    context.locator("div").click()
    panel.evaluate("body=>body.scrollTop=0")
    context.locator("div").wait_for(state="detached")
    assert tab.evaluate("sent.length===0")
    row.locator(".group-toggle").click()
    tab.wait_for_function("()=>sent.length>0")
    assert tab.evaluate(
        "sent.length===1 && sent[0].zone==='group_one' && sent[0].operation==='off'"
    )
    assert not errors, errors
    tab.close()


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
      window.sent=[];
      window.realCall=ui.h.callService;
      ui.h.callService=async(domain,service,data)=>{sent.push([domain,service,data])};
      ui.h.states['light.demo_key']={state:'on',attributes:{brightness:51}};
    }""")
    verify_lighting_options(tab)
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
    click("Discard Changes")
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
    assert js("""()=>{
      const spec=ui.composer.d.spec;
      return spec.lightZones.map(z=>z.name).join()==="Stage,Wash" &&
        spec.controlNames["light.demo_fill"]==="Accent" && spec.moods[0].icon==="popcorn";
    }""")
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
      c.legacyEntertainment();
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
    click("Audio Output")
    click("Add Audio System")
    click("External Audio")
    tab.locator("#composer .cs-input input").fill("Receiver")
    click("Save Audio System")
    assert js("""()=>{
      const c=ui.composer, key=c.av.systemOut, system=c.s.common.audio_systems[key];
      return system.type==="external" && system.name==="Receiver" &&
        posts.at(-1).audio_only===key && !posts.at(-1).scenes &&
        JSON.stringify(posts.at(-2))===JSON.stringify(posts.at(-1)) &&
        c.s.digest==="audio-digest" && sent.length===5 && !writes;
    }""")
    click("Volume Controls")
    click("No volume control")
    assert js(
        "ui.composer.av.volumeVia==='none' && ui.composer.av.systemOut===posts.at(-1).audio_only"
    )
    click("Volume Controls")
    click("Apple TV")
    assert js(
        "ui.composer.av.volumeVia==='apple' && ui.composer.av.systemOut===posts.at(-1).audio_only"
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
        verify_zone_controls(instance)
        instance.close()
