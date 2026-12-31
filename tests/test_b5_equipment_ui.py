"""Compose wiring, independent review, preview tests and reuse against a synthetic Studio."""

from browser_helpers import launch, sync_playwright
from test_display_setup import exercise_display
from test_rehearsal_ui import prepare_editor


def exercise(browser):
    """Block all services. Record requests and check the same payload reaches review and apply."""
    tab, errors = prepare_editor(browser, 390, 844)
    js = tab.evaluate
    screen = tab.locator("#composer")

    def wait_until(predicate):
        # The packaged demo disallows eval via its content security policy.
        for _ in range(100):
            if js(predicate):
                return
            tab.wait_for_timeout(50)
        raise AssertionError(predicate)

    def click(name):
        screen.locator("button").filter(has_text=name).first.click()

    def button(name):
        return screen.get_by_role("button", name=name, exact=True)

    try:
        js("""async ()=>{
          const data=await (await provider("profile/studio",{})).json();
          const tv="media_player.demo_tv",player="media_player.demo_player",remote="remote.demo";
          window.avTests=[];
          window.observations=[];
          ui.h.callWS=async request=>{
            if(request.type==="ensemble/observation") {
              observations.push(request.action);
              return {active:true,suggestion:request.action==="read"?"Port 1":""};
            }
            avTests.push(structuredClone(request));
            return request.approved==="token"?{status:"ok"}:{status:"confirm",approved:"token",message:"Run one shortcut?"};
          };
          Object.assign(data.entities[tv],{native:true,live:true,inputs:["Port 1","Port 2"],manufacturer:"Example",
            model:"Screen",channels:[{name:"Station",number:"7",method:"channel",value:"7"}]});
          data.entities[player]={name:"Player",area:"a",kind:"player",equipment:"unit-1",remote,apps:[
            {id:"youtube",name:"YouTube",method:"source",value:"YouTube"},
            {id:"news",name:"News",method:"source",value:"News"}
          ]};
          data.entities[remote]={name:"Remote",area:"a",equipment:"unit-1"};
          data.entities["media_player.demo_stereo"]={name:"Other stereo",area:"b",kind:"receiver"};
          data.entities["media_player.demo_hidden"]={name:"Do not display",area:"a",reason:"Hidden",kind:"tv"};
          ui.h.states[player]={state:"off",attributes:{}};
          ui.h.states[remote]={state:"on",attributes:{}};
          ui.h.fetchWithAuth=async(path,opts)=>{
            let v;
            if(path.endsWith("profile/studio")&&!opts.method)v=data;
            else if(path.endsWith("profile/studio-discover")){
              // The b5 workflow now starts by selecting its screen in Discovery.
              const item={...data.entities[tv],identity:"screen",device:"d",role:"tv",physical:1,
                endpoint:1,state:"on",available:true,remotes:[],integration:"Example",
                sources:["Port 1","Port 2"].map(name=>({kind:"input",name})),
                catalogChannels:data.entities[tv].channels};
              v={home:"local",owner:"admin",revision:data.revision,entities:{[tv]:item}};
            }
            else if(path.endsWith("-review")){
              posts.push(JSON.parse(opts.body));v={token:"reviewed",changes:[],files:{Added:[]}};
            }else if(path.endsWith("-apply")&&opts.headers["X-Ensemble-Review"]==="reviewed"){
              const applied=JSON.parse(opts.body);posts.push(applied);
              if(!applied.equipment_only)throw Error("Unexpected scene write");
              data.common.equipment=applied.equipment;
              data.revision=ui.d.revision="equipment-revision";data.digest="equipment-digest";
              v={revision:data.revision};
            }else throw Error("Unexpected request");
            return {ok:true,json:async()=>structuredClone(v)}
          };
        }""")
        js("ui.act('compose:manage')")
        click("Gallery")
        button("Compose Your Scene").click()
        button("Name Your Scene").click()
        field = screen.get_by_label("Scene name", exact=True)
        field.fill("Evening")
        field.press("Enter")
        button("Add Entertainment").click()
        click("Choose Equipment")
        assert "Do not display" not in screen.text_content()
        screen.get_by_role("checkbox", name="Gallery TV").click()
        click("Connections")
        click("Live TV")
        click("Continue to Sound")
        assert not screen.get_by_text("Other stereo").first.is_visible()
        click("TV Speakers")
        click("Add a Device")
        click("Player")
        click("Help Me Identify")
        click("Identify While Watching")
        assert "ambiguous" in screen.get_by_role("alert").inner_text()
        js("""()=>{
          ui.h.states["media_player.demo_tv"].state="on";
          ui.h.states["media_player.demo_tv"].attributes.source="Port 1";
          ui.h.states["media_player.demo_player"].state="playing";
        }""")
        click("Identify While Watching")
        assert js("!ui.composer._avDraft.changed['media_player.demo_player'].input")
        click("Choose Another")
        click("Help Me Identify")
        click("Identify Later")
        assert js("observations.join()==='start' && !avTests.length && !posts.length")
        button("Edit Entertainment").click()
        click("Confirm Input")
        assert js("observations.join()==='start,read,stop'")
        click("Continue to Favorites")
        for title in ["YouTube", "News", "Station"]:
            button(f"Add {title} to favorites").click()
        button("Move News").press("ArrowUp")
        click("Apply Favorites")
        assert js("""()=>{
          const c=ui.composer, row=c.d.entertainment.systems[0];
          return row.apps.join()==="news,youtube" && row.channels.join()==="7" &&
            c._avDraft.changed["media_player.demo_player"].remote==="remote.demo" &&
            !writes && !posts.length && !avTests.length;
        }""")
        button("Edit Entertainment").click()
        click("Review Equipment")
        click("Save Equipment")
        wait_until("posts.length===2 && !ui.composer.busy")
        assert js("""()=>{
          const c=ui.composer;
          return JSON.stringify(posts[0])===JSON.stringify(posts[1]) && !posts[0].scenes &&
            !c._avDraft.needsSave && !Object.keys(c.s.scenes).length &&
            c.s.common.equipment["media_player.demo_player"].input==="Port 1";
        }""")
        click("Test Your Setup")
        click("YouTube")
        assert js(
            "avTests.length===1 && avTests[0].action==='app' && !avTests[0].approved"
        )
        click("Run Test")
        assert js("avTests.length===2 && avTests[1].approved==='token' && !writes")
        click("Cancel")
        click("Skip")
        click("Streaming Apps")
        button("Remove News from favorites").click()
        tab.keyboard.press("Escape")
        for _ in range(2):
            screen.locator("dialog[open]").get_by_role(
                "button", name="Discard Changes"
            ).click()
        assert js("ui.composer.d.entertainment.systems[0].apps.join()==='news,youtube'")
        click("Connected Devices")
        click("Player")
        assert screen.get_by_text("Remove from Scene", exact=True).is_visible()
        assert not screen.get_by_text("Disconnect Device", exact=True).count()
        assert js("posts.length===2 && !writes")
        js("ui.composer.close()")
        wait_until("!history.state?.ensembleCompose")
        js("ui.act('compose:equipment')")
        click("Player")
        click("Disconnect Device")
        click("Cancel")
        assert js("""()=>{
          const c=ui.composer;
          return !c._avDraft.needsSave && c.s.common.equipment["media_player.demo_player"].input==="Port 1";
        }""")
        js("ui.composer.close()")
        wait_until("!history.state?.ensembleCompose")
        js("ui.act('compose:manage')")
        wait_until("ui.composer?.s && !ui.composer.busy")
        js("ui.composer.create()")
        click("Gallery")
        button("Compose Your Scene").click()
        button("Add Entertainment").click()
        click("Saved equipment")
        click("Add to Scene")
        assert button("Add YouTube to favorites").count() == 1
        assert js("""()=>{
          const c=ui.composer,row=c.d.entertainment.systems[0];
          return !row.apps.length && !row.channels.length && row.sources[0]==="media_player.demo_player" &&
            !c._avDraft.needsSave && posts.length===3 && !writes;
        }""")
        click("Apply Favorites")
        # Simulate another display source currently selected by preference behind
        # a receiver. The direct player offers the identical shortcut.
        js("""()=>{
          const c=ui.composer, row=c.d.entertainment.systems[0], table=c.s.common.equipment;
          const receiver="media_player.demo_stereo",box="media_player.demo_indirect";
          table[receiver]={kind:"receiver",to:row.id,input:"Port 2",receiverOutput:"Main"};
          table[box]={kind:"player",to:receiver,input:"Stream",apps:[
            {id:"youtube",name:"YouTube",method:"source",value:"YouTube"}
          ]};
          c.e[box]={name:"Second box",area:"a",kind:"player"};
          row.preferred=box;
          row.sources.push(box);
          row.apps=["youtube","news"];
        }""")
        button("Edit Entertainment").click()
        click("Connected Devices")
        click("Other stereo")
        click("Remove from Scene")
        confirm = screen.locator("dialog[open]")
        assert "YouTube" in confirm.inner_text()
        confirm.get_by_role("button", name="Remove from Scene", exact=True).click()
        assert js("""()=>{
          const c=ui.composer, row=c.d.entertainment.systems[0], table=c.s.common.equipment;
          return row.sources.join()==="media_player.demo_player" && row.apps.join()==="youtube,news" &&
            row.preferred==="media_player.demo_indirect" && table[row.preferred].input==="Stream" &&
            !c._avDraft.needsSave && !writes && posts.length===3 && avTests.length===2;
        }""")
        button("Edit Entertainment").click()
        click("Streaming Apps")
        assert "Needs Setup" in screen.locator(".eq-name").first.inner_text()
        click("Preferred Streaming Device")
        click("Automatic")
        click("Apply Apps")
        assert js(
            "!ui.composer.d.entertainment.systems[0].preferred && !writes && avTests.length===2"
        )
        assert not errors, errors
        print(
            "PASS room filtering, passive suggestion, favorites, remote, separate review and consent"
        )
    except Exception:
        print(errors, screen.inner_text()[-680:])
        raise
    finally:
        tab.close()


if __name__ == "__main__":
    with sync_playwright() as driver:
        instance = launch(driver)
        try:
            exercise(instance)
            exercise_display(instance)
        finally:
            instance.close()
