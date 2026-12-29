"""Exercise configuration-driven UI with synthetic, disposable values."""

from browser_helpers import ROOT, launch, make, sync_playwright


def test_access_change(page):
    """A registry change can revoke a page without changing the profile revision."""
    assert page.evaluate("""async () => {
        const originalCall = mock.callWS;
        const oldPage = ui.page;
        const reduced = structuredClone(ui.d);
        delete reduced.pages[oldPage];
        reduced.order = reduced.order.filter(key => key !== oldPage);
        reduced.home = reduced.order[0];
        reduced.dock = reduced.dock.filter(key => key !== oldPage);
        await ui.act("destination:" + oldPage);
        mock.callWS = async () => reduced;
        await ui.sync();
        ui.paint();
        if (ui.page !== reduced.home || ui.stack.length || ui.urls[oldPage]) return false;
        await ui.act("nav");
        mock.callWS = async () => {throw Error("Service unavailable")};
        await ui.sync();
        const cleared = !ui.d && !ui.history && !ui.watch.length &&
            !Object.keys(ui.urls).length && !ui.$("#sheet").textContent &&
            !!ui.$('[data-a="retry"]');
        mock.callWS = originalCall;
        await ui.act("retry");
        ui.paint();
        return cleared && !!ui.d && !!ui.$(".slide");
    }""")
    print(
        "pass page revocation, cleared private content after failure and successful retry"
    )


def test_card(page):
    """Mutate a fresh simulated snapshot, never the user's saved settings."""
    page.evaluate("""async () => {
        const k=d.home,first=d.pages[k];
        first.focus=0;first.focus_y=59;
        d.pages.rooms.title="Directory";d.pages.apps.short="Tools";d.pages.security.title="Status";
        d.dock=["apps","home","security","rooms"];
        d.label="Éclairage";
        d.pages.apps.comparison_title=null;
        d.pages.apps.comparison_days=17;
        d.pages.apps.climate=[{name:"Test",rows:[
          {name:"East",temp:"sensor.test_temp",compare:true},
          {name:"West",temp:"climate.test_room",compare:true}
        ]}];
        d.revision="layout";
        await ui.sync();
        ui.paint();
    }""")
    assert (
        page.evaluate("""()=>getComputedStyle(ui.$(".photo")).backgroundPosition""")
        == "0% 59%"
    )
    assert page.evaluate(
        """()=>Array.from(ui.shadowRoot.querySelectorAll("#dock button"),x=>x.textContent)"""
    ) == ["Tools", "Home", "Status", "Directory"]
    assert page.evaluate(
        """()=>ui.chartSource("compare").title==="East and West" && ui.chartSource("compare").days===17"""
    )
    print("pass zero focus, custom dock, labels and comparison sources")
    metrics = page.evaluate("""async () => {
        const original=mock.callWS, seen=[], day=86400000;
        let snapshots=0;
        mock.callWS=async q=>{
            if(q.type==="ensemble/snapshot")snapshots++;
            if(q.type.startsWith("history/")||q.type.startsWith("recorder/")){
                seen.push([q.type,Math.round((Date.now()-Date.parse(q.start_time))/day)]);
                const key=(q.entity_ids||q.statistic_ids)[0];
                // Both sources cover the same two completed UTC dates. An
                // unavailable thermostat at midnight ends the last sample.
                const end=Math.floor(Date.now()/day)*day;
                const points=[2,1].map(i=>({
                    start:end-i*day,mean:20+i,lu:(end-i*day)/1000,
                    a:{current_temperature:24+i}
                }));
                if(q.type.startsWith("history/")) points.push({lu:end/1000,a:{}});
                return {[key]:points};
            }
            return original(q);
        };
        await ui.act("trend:compare");
        // Wait for both series, including a late Recorder response.
        const deadline=performance.now()+5000;
        while(!ui.plot?.[0]?.length || !ui.plot?.[1]?.length) {
            if(performance.now()>=deadline) throw Error("Missing comparison series");
            await new Promise(requestAnimationFrame);
        }
        const counts=ui.plot.map(row=>row.length);
        ui.hide();
        const prior=snapshots;
        for(let i=0;i<100;i++)ui.refreshSoon();
        // Observe the whole window so a second unwanted refresh still fails.
        await new Promise(resolve=>setTimeout(resolve,600));
        mock.callWS=original;
        return [seen,counts,snapshots-prior];
    }""")
    assert sorted(metrics[0]) == [
        ["history/history_during_period", 17],
        ["recorder/statistics_during_period", 17],
    ], metrics
    assert metrics[1:] == [[2, 2], 1], metrics
    print(
        "pass mixed thermostat and statistics queries, 100 notifications coalesced to one refresh"
    )
    assert page.evaluate("""async ()=>{
        const entry=d.pages.apps.items.find(i=>i.sheet==="setup");
        d.order=["apps"];d.pages={apps:{title:"Apps",items:[entry],climate:[],air:{}}};
        d.home="apps";d.review={};d.devices={};d.weather=null;d.dock=["apps"];d.revision="starter";
        await ui.sync();ui.paint();await ui.act("app:0");
        return !!ui.$('[data-a="profile:open"]') && ui.$("#sheet").textContent.includes("Welcome.")&&!ui.$(".weather")&&!ui.$(".ent");
    }""")
    print("pass admin-only starter page")
    assert page.evaluate("""async ()=>{
        const scene={area:"nook",title:"Sunrise",floor:"East",icon:"house",layout:"standard",areas:["nook"],controls:[],presets:[],lighting:{},readings:{temperature:"sensor.demo_temp"},nearby:[]};
        d.home="nook";d.pages={nook:scene};d.order=["nook"];d.revision="single";d.dock=["home"];
        ui.hide();await ui.sync();ui.paint();await ui.act("destination:nook");
        return ui.$("h1").textContent==="Sunrise" && !ui.$(".quick")&&!ui.$(".ent")&&!ui.$(".moods");
    }""")
    print("pass readings-only page without lighting or AV controls")


if __name__ == "__main__":
    with sync_playwright() as driver:
        browser = launch(driver)
        # An HA update used to detach the focused button and swallow the next Escape.
        remote = make(browser, w=1440, h=900)
        remote.locator(".playing").first.click()
        remote.locator(".pad").focus()
        remote.evaluate("ui.paint()")
        assert remote.evaluate("ui.shadowRoot.activeElement?.matches('.pad')")
        remote.keyboard.press("Escape")
        assert remote.evaluate("!ui.stack.length")
        remote.close()
        print("pass touchpad focus and Escape after live refresh")
        stability = make(browser, w=390, h=844)
        assert stability.evaluate(
            (ROOT / "test_stability.js").read_text(encoding="utf-8")
        )
        stability.close()
        print(
            "pass panel revocation, chart identity, concurrent refresh, live permission, DST, history failure and gesture origins"
        )
        test_access_change(make(browser))
        tab = make(browser, w=390, h=844)
        test_card(tab)
        browser.close()
