"""Check the selected display using fictional, read-only TV catalogs."""

from browser_helpers import launch, sync_playwright
from test_rehearsal_ui import prepare_editor


def exercise_display(browser):
    page, errors = prepare_editor(browser, 390, 844)
    page.set_default_timeout(7000)
    js = page.evaluate
    panel = page.locator("#composer")

    def button(name):
        return panel.get_by_role("button", name=name, exact=True)

    def visit(label):
        panel.locator("button").filter(has_text=label).first.click()

    try:
        js("""async()=>{
          const data=await (await provider("profile/studio",{})).json();
          const id="media_player.demo_tv";
          Object.assign(data.entities[id],{
            native:true,live:false,equipment:5,platform:"braviatv",manufacturer:"Example",
            model_id:"Panel 7",features:128|256|4|8|1024|2048|16384|131072,
            inputs:["TV","HDMI 1","HDMI 2","HDMI 3","HDMI 4","Video","Screen share"],
            source:"HDMI 2",available:true
          });
          data.areaInfo.a.floor="Gallery";
          data.entities["remote.demo"]={name:"Controller",equipment:5,area:"a",reason:""};
          data.entities["remote.denied"]={name:"Withheld",equipment:5,area:"a",reason:"Hidden"};
          data.entities["media_player.demo_other"]={name:"Second TV",area:"b",kind:"tv"};
          ui.h.fetchWithAuth=async(path,options)=>{
            if(!path.endsWith("profile/studio")||options.method)throw Error("Unexpected request");
            return {ok:true,json:async()=>structuredClone(data)};
          };
          ui.h.states[id]={state:"on",attributes:{source:"HDMI 2",media_title:"Private title"}};
          window.browse=[];
          const folder=(type,key)=>({media_class:"directory",can_expand:true,media_content_type:type,
            media_content_id:key,can_play:false});
          const leaf=(type,title,ref)=>({media_class:type,media_content_type:type,
            title,media_content_id:ref,can_play:false});
          ui.h.callWS=async msg=>{
            browse.push(msg);
            if(msg.type!=="media_player/browse_media"||msg.entity_id!==id)throw Error("Unexpected request");
            switch(msg.media_content_id) {
              case undefined:return {children:[folder("apps","demo-apps"),folder("channels","demo-channels"),
                folder("music","albums"),folder("apps","https://example.invalid/skip"),
                {media_class:"app",title:"Provider",media_content_id:"media-source://other"}]};
              case "demo-apps":return {children:[folder("apps","nested"),leaf("app","<b>News</b>","1")]};
              case "nested":return {children:[folder("apps","demo-apps"),...Array.from({length:9},
                (_,i)=>leaf("app","Video "+(i+1),"app"+i))]};
              case "demo-channels":return {not_shown:2,children:[leaf("channel","First","tv?dispNum=5.1"),
                leaf("channel","Second","tv?dispNum=5.10")]};
              default:throw Error("Unrelated library");
            }
          };
          ui.act("compose:manage");
        }""")
        visit("Gallery")
        button("Compose Your Scene").click()
        # Resume a saved display task. Fresh scenes enter Discovery instead.
        js("""ui.composer.entertainment({frames:[
            {view:"start"},{view:"choose",role:"display",guided:true}
        ]})""")
        assert "Gallery · Gallery" not in panel.text_content()
        assert "Library · Upper" in panel.text_content()
        visit("Gallery TV")
        button("10 Apps Discovered").wait_for()
        summary = panel.inner_text()
        for item in (
            "Example · Gallery",
            "Panel 7",
            "Home Assistant Integration",
            "Sony BRAVIA TV",
            "Available · On",
            "Controller",
            "Power",
            "Volume",
            "Mute",
            "Input selection",
            "Playback",
            "Media browsing",
            "HDMI 2 (Active)",
            "Screen share",
        ):
            assert item in summary, item
        assert not any(
            x in summary for x in ["Withheld", "Private title", "Gallery · Gallery"]
        )
        assert js(
            "browse.map(m=>m.media_content_id).join()===',demo-apps,demo-channels,nested'"
        )
        assert js("browse[2].media_content_type==='channels'")

        for width, height, scale in [
            (320, 640, 120),
            (390, 844, 100),
            (768, 1024, 120),
            (1320, 900, 100),
        ]:
            page.set_viewport_size({"width": width, "height": height})
            js(
                """scale=>{
              document.documentElement.style.fontSize=scale+"%";
              ui.composer.el.style.fontSize=scale+"%";
            }""",
                scale,
            )
            for key in ["native", "live"]:
                toggle = panel.locator(f'[data-feature="{key}"] [role=switch]')
                for checked in (False, True, False):
                    if checked != (toggle.get_attribute("aria-checked") == "true"):
                        toggle.press("Space")
                        assert toggle.evaluate("el=>el.matches(':focus')")
                    assert toggle.get_attribute("aria-checked") == str(checked).lower()
                    dims = toggle.evaluate("""el=>{
                      const knob=el.querySelector(".eq-switch");
                      const css=getComputedStyle(knob,"::before"), track=knob.getBoundingClientRect();
                      const b=el.closest(".cs-body");
                      return [css.position, parseFloat(css.left),parseFloat(css.top),parseFloat(css.width),
                        track.width,track.height, b.scrollWidth-b.clientWidth];
                    }""")
                    assert dims == [
                        "absolute",
                        22 if checked else 3,
                        3,
                        21,
                        46,
                        27,
                        0,
                    ], (width, key, dims)
        toggle = panel.locator('[data-feature="live"] [role=switch]')
        toggle.click()
        preview = button("10 Apps Discovered")
        preview.click()
        dialog = panel.locator("dialog[open]")
        assert dialog.locator("li").count() == 10 and not dialog.locator("li b").count()
        dialog.get_by_role("searchbox").fill("Video 7")
        assert dialog.locator("li").count() == 1
        page.keyboard.press("Escape")
        assert preview.evaluate("el=>el.matches(':focus')")
        assert "Partial list" in panel.inner_text()
        button("2 Channels Discovered").click()
        assert dialog.locator("li").all_inner_texts() == [
            "5.1 · First",
            "5.10 · Second",
        ]
        dialog.get_by_role("button", name="Done").click()
        assert toggle.get_attribute("aria-checked") == "true"
        button("Technical details").click()
        assert "Panel 7" in dialog.inner_text()
        page.keyboard.press("Escape")
        button("View sources").click()
        assert dialog.locator("li").count() == 7
        page.keyboard.press("Escape")
        assert js("browse.length===4&&!writes&&!posts.length")
        js("""()=>{
            const id="media_player.demo_tv";
            ui.hass={...ui.h, states:{...ui.h.states,[id]:{state:"unavailable",attributes:{}}}};
        }""")
        assert (
            "Unavailable" in panel.inner_text()
            and "Earlier reading" in panel.inner_text()
        )
        assert "(Active)" not in panel.inner_text()
        assert toggle.get_attribute("aria-checked") == "true"
        js("""()=>{
            const id="media_player.demo_tv";
            ui.hass={...ui.h, states:{...ui.h.states,[id]:{state:"on",attributes:{source:"Custom"}}}};
        }""")
        assert (
            "(Active)" not in panel.inner_text()
            and "Available · On" in panel.inner_text()
        )
        js("""()=>{
            const c=ui.composer;
            const old=c.e["media_player.demo_tv"];
            c.e["media_player.demo_tv"]={...old,model:"Series A",reason:"Offline",available:false};
            c.e["remote.extra"]={area:"a",name:"Another controller",equipment:5};
            c.resume();
        }""")
        text = panel.inner_text()
        assert (
            "2 remotes" in text
            and "Unavailable" in text
            and "Series A · Panel 7" in text
        )
        assert "Current" not in text and "No list reported" in text
        js("""()=>{
          const c=ui.composer;
          c.e["media_player.demo_tv"]={name:"Screen",area:"c",kind:"tv",features:131072};
          ui.h.callWS=async()=>({children:[]});c.resume();
        }""")
        panel.get_by_text("Empty browser", exact=True).first.wait_for()
        assert "Porch" in panel.inner_text() and "Not reported" in panel.inner_text()
        js("""()=>{
          const c=ui.composer;
          c.e["media_player.demo_tv"]={...c.e["media_player.demo_tv"]};
          ui.h.callWS=async()=>{throw Error("Unavailable")};c.resume();
        }""")
        panel.get_by_text("Couldn’t read list", exact=True).first.wait_for()
        # A state update can arrive while a search dialog is open. Confirm
        # that removing the entity revokes all cached lists immediately.
        js("""()=>{
          const c=ui.composer, id="media_player.demo_tv";
          c.e[id]={...c.e[id],platform:"roku",kind:"tv"};
          window.typed=[];
          ui.h.callWS=async msg=>{
            const kind=msg.media_content_type;
            typed.push([kind, msg.media_content_id]);
            if(kind===undefined)return {children:[
              {media_class:"app",media_content_type:"apps",media_content_id:"",can_expand:true},
              {media_class:"channel",media_content_type:"channels",media_content_id:"",can_expand:true},
              {media_class:"app",media_content_type:"apps",can_expand:true},
              {media_class:"app",media_content_type:"apps",media_content_id:"",can_expand:true},
              {media_class:"directory",media_content_type:"video",media_content_id:"private",can_expand:true}
            ]};
            return {children:kind==="apps"?
              [{media_class:"app",media_content_type:"app",title:"Example News",media_content_id:"7"}]:
              [{media_class:"channel",media_content_type:"channel",title:"Music",media_content_id:"9.10"}]};
          };
          c.resume();
        }""")
        button("1 App Discovered").wait_for()
        button("1 Channel Discovered").wait_for()
        assert js("typed") == [[None, None], ["apps", ""], ["channels", ""]]
        button("1 App Discovered").click()
        assert dialog.locator("li").all_inner_texts() == ["Example News"]
        js("""()=>{
          const states={...ui.h.states};
          delete states["media_player.demo_tv"];
          ui.hass={...ui.h,states};
        }""")
        assert "Check device access" in panel.inner_text()
        assert not dialog.count() and not button("1 App Discovered").count()
        assert "Example News" not in panel.text_content()
        js("""()=>{
          const c=ui.composer, id="media_player.demo_tv";
          c.e[id]={...c.e[id],platform:"xbox"};
          ui.h.states[id]={state:"on",attributes:{}};
          window.typed=[];
          ui.h.callWS=async msg=>{
            typed.push([msg.media_content_type,msg.media_content_id]);
            if(msg.media_content_type===undefined) return {children:[
              {title:"Home",media_content_id:"Home",media_content_type:"app",media_class:"app"},
              {title:"Apps",media_content_id:"App",media_content_type:"app",media_class:"directory",can_expand:true},
              {title:"Games",media_content_id:"Game",media_content_type:"game",media_class:"directory",can_expand:true}
            ]};
            return {children:[
              {title:"Cinema Lab",media_class:"app",media_content_type:"app",media_content_id:"cinema"},
              {title:"News Lab",media_class:"app",media_content_type:"app",media_content_id:"news"},
              {title:"Game",media_class:"game",media_content_type:"app",media_content_id:"skip"}
            ]};
          };
          c.resume();
        }""")
        button("2 Apps Discovered").click()
        assert dialog.locator("li").all_inner_texts() == ["Cinema Lab", "News Lab"]
        assert js("typed") == [[None, None], ["app", "App"]]
        page.keyboard.press("Escape")
        js("""()=>{
          const c=ui.composer,id="media_player.demo_tv";
          c.e[id]={...c.e[id],platform:"roku"};
          ui.h.callWS=async msg=>{
            if(!msg.media_content_type)return {children:["apps","channels"].map(type=>({
              media_content_type:type,media_class:"directory",media_content_id:"",can_expand:true
            }))};
            if(msg.media_content_type==="apps")return {children:[
              {title:"Earlier result",media_content_type:"app",media_content_id:"abcdef"}
            ]};
            throw {code:"forbidden"};
          };
          c.resume();
        }""")
        panel.get_by_text("Check device access", exact=True).wait_for()
        assert not panel.locator(".eq-preview").count()
        assert js("""()=>{
            const c=ui.composer, record=c.displayCatalogs.get(c.e["media_player.demo_tv"]);
            return record.denied && !record.lists.apps.values.size && !record.lists.channels.values.size;
        }""")
        assert not errors and js("!writes&&!posts.length"), errors
        print(
            "PASS display details, location, switch geometry, catalog previews and read limits"
        )
    finally:
        page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = launch(pw)
        try:
            exercise_display(browser)
        finally:
            browser.close()
