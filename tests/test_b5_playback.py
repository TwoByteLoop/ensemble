"""Open a favorite in two taps with the right remote and a separate sound endpoint."""

from browser_helpers import ROOT, launch, make, sync_playwright


def exercise(browser):
    tab = make(browser, ROOT.parent / "docs/index.html", 390, 844)
    errors = []
    tab.on("pageerror", lambda e: errors.append(str(e)))
    js = tab.evaluate
    try:
        js("""()=>{
          const scene=ui.d.pages[ui.page];
          window.src="media_player.demo_source";
          window.tv="media_player.demo_display";
          window.sent=[];
          window.shared={id:tv,name:"Screen",kind:"display",state:"idle",available:true,current:"",
            apps:[{id:"app:1",name:"Video",available:true,source:src}],
            keys:["up","down","left","right","ok","back","home","play","pause"],
            music:[],sources:[{id:src,name:"Media Box",available:true}],volumeLevel:35,mute:true,
            volume:"media_player.demo_sound",live:true,pins:["5.1"],channels:[{number:"5.1",name:"Local",available:true}]};
          ui.options.preview=false;
          ui.d.controls=true;
          delete scene.av;
          scene.entertainment={default:tv,systems:[shared,{...shared,id:"media_player.demo_second",name:"Second Screen"}]};
          ui.preference("system."+ui.page,null);
          ui.sync=async()=>{};
          ui.refreshSoon=()=>{};
          ui.h.callWS=async(msg)=>{
            sent.push(msg);
            if(window.slow) return new Promise(r=>{window.answer=r});
            if(msg.action==="channel" && !msg.approved)return {status:"confirm",message:"Change channel?",approved:"one"};
            if(msg.action==="app")shared.current=src;
            return {status:"ok",source:src};
          };
          ui.paint();
        }""")

        def tap(label):
            tab.get_by_role("button", name=label, exact=True).first.tap()

        tab.locator(
            ".slide.current .ent-title, .slide.active .ent-title, #scene .ent-title"
        ).filter(has_text="Screen").first.tap()
        tap("Second Screen")
        tap("Screen")
        assert js("sent.length===0")
        tap("Video")
        tab.locator(".pad").wait_for()
        assert js("sent.length===1 && sent[0].system===tv && sent[0].value==='app:1'")
        assert js("""async ()=>{
            const old=ui.$('#sheet button[aria-label="Home"]').dataset.a;
            shared.current=tv;
            await ui.act(old);
            shared.current=src;
            return sent.length===1;
        }""")
        tab.locator(".pad").tap()
        tab.wait_for_function("sent.some(m=>m.action==='key' && m.source===src)")
        js(
            """()=>{let r=ui.$('input[data-range^="systemVolume:"]'); r.value='42'; r.dispatchEvent(new Event("change",{bubbles:true}))}"""
        )
        tab.wait_for_function(
            "sent.some(m=>m.action==='volume' && m.value===42 && m.system===tv)"
        )
        tap("Mute")
        assert js("sent.filter(m=>m.action==='mute').length===1")
        js("ui.act('back')")
        tap("Local")
        tap("Cancel")
        assert js(
            "sent.filter(m=>m.action==='channel').length===1 && !sent.some(m=>m.approved)"
        )
        tap("Local")
        tap("Continue")
        assert js("sent.at(-1).approved==='one' && sent.at(-1).value==='5.1'")
        js("""async()=>{await ui.act("back");window.slow=true;}""")
        tap("Video")
        js("""async()=>{ui.hide();answer({status:"ok"});await Promise.resolve()}""")
        assert js("!ui.stack.length")
        assert not errors, errors
        print(
            "PASS direct launch, target choice, touchpad, sound, pins, consent and late replies"
        )
    finally:
        tab.close()


if __name__ == "__main__":
    with sync_playwright() as p:
        b = launch(p)
        try:
            exercise(b)
        finally:
            b.close()
