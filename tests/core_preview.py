"""Replay isolated household-state fixtures against supplied offline review pages."""

import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright

# The Python runner passes this string to the browser. JavaScript makes a separate card-like
# object and gives it a small set of fictional sensors.
PROBES = r"""() => {
 const fixture=Object.create(ui), sec=structuredClone(ui.d.pages.security);
 const d={...ui.d,pages:{...ui.d.pages,security:sec},devices:{},running:{},names:{x:"Kitchen"}};
 const own=(name,value)=>Object.defineProperty(fixture,name,{value,configurable:true,writable:true});
 const h={states:{},language:"en",config:{time_zone:"America/New_York"}};
 own('d',d);own('h',h);
 const xml=html=>new DOMParser().parseFromString(html,"text/html");
 let results={};
 const check=(name,ok)=>results[name]=!!ok;
 const t=new Date();t.setHours(12,0,0,0);t.setDate(t.getDate()-1);
 sec.max_age_hours=72;
 sec.groups={windows:["x1","x2","x3"],doors:["d1"],smoke:["s1","s2"]};
 sec.labels={x1:"Window One",x2:"Window Two",x3:"Window Three",d1:"Door",s1:"Smoke",s2:"CO"};
 sec.locations={x1:"x",x2:"x",x3:"y",d1:"x",s1:"x",s2:"x"};sec.areaInfo={x:{name:"Kitchen"},y:{name:"Other"}};
 const simulate=(specs)=>{
   const events=new Map(specs.map(([id,delta,state="on"],i)=>[i,{id,t:+t-delta,state}]));
   own("activity",{events,categories:new Map(Object.entries(sec.groups).flatMap(([k,ids])=>ids.map(id=>[id,k]))),loaded:1});
   const doc=xml(fixture.recentView("all"));
   return [doc.querySelectorAll("[data-sensor]").length,doc.body.textContent,doc.querySelector("details")?.textContent||""];
 };
 let [count,text,inner]=simulate([["x2",0],["x1",300000]]);
 check("H4 distinct at 5 minutes",count===1&&inner.includes("Window One")&&inner.includes("Window Two")&&text.includes("–"));
 check("H4 same ID separate",simulate([["x2",0],["x2",60000]])[0]===2);
 check("H4 beyond five",simulate([["x2",0],["x1",300001]])[0]===2);
 check("H4 different room",simulate([["x2",0],["x3",1]])[0]===2);
 check("H4 different action",simulate([["x1",0],["x2",1,"off"]])[0]===2);
 check("H4 different type",simulate([["x2",0],["d1",1]])[0]===2);
 check("H4 never safety",simulate([["s1",0],["s2",1]])[0]===2);
 check("H4 adjacency",simulate([["x2",0],["s1",500],["x1",1000]])[0]===3);
 d.weather='weather.demo';
 h.states[d.weather]={state:"sunny",attributes:{temperature:0,temperature_unit:"°C",friendly_name:"Example Station"}};
 const tomorrow=new Date(Date.now()+86400000).toISOString();
 own("forecast",{daily:[{datetime:tomorrow,temperature:40,templow:12,precipitation_probability:0}],hourly:[]});
 let doc=xml(fixture.forecastView());
 check("WX zero current",fixture.weather().temp==="0°"&&doc.body.textContent.includes("0%"));
 check("WX no tomorrow as today",!doc.querySelector(".wx-now").innerText.includes("40°"));
 h.states[d.weather].attributes.temperature="bad";
 check("WX invalid observation",fixture.weather().temp==="—");
 h.states[d.weather].attributes.temperature=66;h.states[d.weather].state="unavailable";
 check("WX absent observations",fixture.weather().temp==="—");
 h.states[d.weather].attributes.friendly_name=d.weather;
 check("WX private id fallback",!xml(fixture.forecastView()).body.textContent.includes(d.weather));
 d.devices={a:{area:"x",kind:"light",control:true},b:{area:"x",kind:"light",control:false},fan:{area:"x",kind:"fan",control:true},s:{area:"x",kind:"switch",control:true}};
 for(const id of ["a","b","fan","s","r1","r2"])h.states[id]={state:id==="r2"?"off":"on",attributes:{}};
 d.running={r1:"Washer",r2:"Washer"};d.runningAreas={r1:"x",r2:"x"};d.applianceSources={s:["r1","r2"]};d.applianceOutlets={s:"r2"};
 check("16D active source suppression",!fixture.inventory().get("x").has("switch"));
 check("W1 permitted lights only",fixture.listedLights().join()==="a");
 check("W1 count corresponds to control list",Array.from(fixture.inventory(true).get("x").get("light")).join()===fixture.listedLights().join() && fixture.inventory().get("x").get("light").size===2);
 h.states.a.attributes.restored=true;
 check("W1 no restored target",fixture.listedLights().length===0);
 h.states.t={state:"21oops",attributes:{unit_of_measurement:"°C"}};h.states.r={state:"52",attributes:{unit_of_measurement:"%"}};
 check("A1 numeric input required",fixture.currentMetric(["t","r"])==="—");
 const app=d.pages.apps={air:{A:{VOC:"va"},B:{VOC:"vb"}},climate:[{name:"Main",rows:[{area:"a",name:"A"},{area:"b",name:"B"}]}]};
 h.states.va={state:"75",attributes:{unit_of_measurement:"ppb"}};h.states.vb={state:"99",attributes:{unit_of_measurement:"µg/m³"}};
 const air=xml(fixture.atmosphere("air")).body.textContent;
 check("A1 mixed VOC units qualified",air.includes("ppb")&&air.includes("µg/m³"));
 const plan=fixture.overlayPlan(["floorPlot","Main","voc"]);
 check("A1 mixed VOC chart isolated",plan.mixedUnits&&plan.series.length===1);
 return results;
}"""


def run(browser, path, card=None):
    """Replay household state changes in a fresh offline browser page."""
    page = browser.new_page(
        viewport={"width": 390, "height": 844}, reduced_motion="reduce"
    )
    page.route(
        "**/*",
        lambda r: (
            r.continue_()
            if r.request.url.startswith(("file:", "data:", "blob:"))
            else r.abort()
        ),
    )
    if card:
        html = path.read_text()
        start = html.index("// Generated by build.py.")
        end = html.index("\n})();", start) + len("\n})();")
        page.set_content(html[:start] + card.read_text() + html[end:])
    else:
        page.goto(path.resolve().as_uri())
    # Opening a file completes before its dashboard is ready. Wait for the first snapshot before
    # asking the card for readings.
    page.wait_for_function('()=>typeof ui!=="undefined"&&ui?.d?.version', timeout=5000)
    result = page.evaluate(PROBES)
    page.close()
    for label, ok in result.items():
        print(path.name, "PASS" if ok else "FAIL", label)
    return sum(not ok for ok in result.values())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--card", type=Path)
    parser.add_argument("--chromium")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chromium)
        failures = sum(run(browser, p, args.card) for p in args.files)
        browser.close()
    raise SystemExit(int(bool(failures)))
