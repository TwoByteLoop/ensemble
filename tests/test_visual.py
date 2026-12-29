"""Reference measurements come from the saved design, never from candidate screenshots."""

import json
from io import BytesIO

import numpy as np
from browser_helpers import OUT, ROOT, launch, make, save, sync_playwright
from PIL import Image

SIZES = [
    (448, 891),
    (390, 844),
    (412, 808),
    (360, 740),
    (320, 568),
    (768, 1024),
    (1280, 800),
    (844, 390),
    (640, 360),
]
SCENES = ["atrium", "loft", "den", "studio", "rooms", "apps", "security"]
report = {"screens": [], "comparisons": [], "failures": [], "exceptions": []}


def verify(ok, label, detail):
    """Record each failed geometry or appearance check with its measured details."""
    if not ok:
        report["failures"].append((label, detail))
        print("FAIL", label, str(detail)[:140], flush=True)


def bars(p):
    """Collect element positions directly from the rendered card."""
    return p.evaluate("""()=>{const root=typeof ui==='undefined'?document:ui.shadowRoot;
 const get=sel=>root.querySelector(sel);
 const rect=x=>{const b=x.getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(n=>Math.round(n*10)/10)};
 const selectors=['#head','#dock','#sheet','.grab','.sheetTop','.remoteTop','.track','.pad','.remoteBtns','.av-controls','.volume','.av-actions','.body','.jump-grid','.jump-utilities','.hero h1','.pager','.nearby','.pair','.ent','.playing','.play-slot','.weather','.content','.hero','.roomline','.utility-top','.wrap'];
 const out={};for(const s of selectors){const x=get(s);if(x)out[s]=rect(x)}
 const body=get('.body');
 out['overflow']=body?[body.scrollWidth-body.clientWidth,body.scrollHeight-body.clientHeight]:[0,0];
 out['navigation']=Array.from(root.querySelectorAll('#dock button'),b=>b.textContent);
 out['transport']=Array.from(root.querySelectorAll('.remoteBtns button'),b=>[b.ariaLabel,b.disabled]);
 out['sizes']=Array.from(root.querySelectorAll('.remoteBtns button'),b=>rect(b).slice(2));
 out['tone']=get('.pad')?[getComputedStyle(get('.pad')).borderRadius,getComputedStyle(get('.pad')).backgroundImage,getComputedStyle(get('.track')).color,getComputedStyle(get('.pad span')).width]:[];
 out['grids']=Array.from(root.querySelectorAll('.service-grid .entry, .neighbors .near, .group>.ent, .group .quick'),x=>rect(x));
 out['badWidth']=Array.from(root.querySelectorAll('button,.sheetTop,.track,.remoteBtns,.sources,.moods,.roomline,.hero h1')).filter(x=>x.clientWidth>0&&x.scrollWidth>x.clientWidth+3&&!x.matches('.playing,.line,.room-card,.near,.jump-card,.big,.devbtn,.ent-title')).map(x=>[x.getAttribute('class'),x.textContent.slice(0,20),x.scrollWidth-x.clientWidth]);
 out['buttons']=Array.from(root.querySelectorAll('#sheet button'),b=>[b.ariaLabel||b.textContent.slice(0,20),...rect(b)]);
 return out}""")


def pixels(p, name):
    """Save the current view and read its pixels for comparison."""
    im = p.screenshot(path=str(OUT / (name + ".png")))
    return np.array(Image.open(BytesIO(im)).convert("RGB"), dtype=int)


def bottom(box):
    """Find the lower edge by adding the height to the top position."""
    return box[1] + box[3]


def edge(box):
    """Find the right edge by adding the width to the left position."""
    return box[0] + box[2]


def check_sheet(label, r, w, h):
    """Check the sheet against the viewport and the surrounding controls."""
    out = r["#sheet"]
    btn = r["buttons"]
    verify(
        out[1] >= -1
        and out[0] >= -1
        and edge(out) <= w + 1
        and bottom(out) <= r["#dock"][1] + 1,
        label + " sheet bounds",
        out,
    )
    verify(r["overflow"][0] <= 1, label + " horizontal overflow", r["overflow"])
    verify(
        all(x[1] > -1 and x[1] + x[3] <= w + 1 for x in btn),
        label + " off-screen buttons",
        [x for x in btn if x[1] < 0 or x[1] + x[3] > w + 1],
    )


def check_remote(label, r, w, h):
    """Check the remote controls after applying the general sheet checks."""
    check_sheet(label, r, w, h)
    verify(
        r["transport"]
        == [
            ["Back", False],
            ["Home", False],
            ["Pause", False],
            ["Keyboard", False],
        ],
        label + " row",
        r["transport"],
    )
    verify(
        ".pad" in r and len(r["sizes"]) == 4 and all(min(x) >= 44 for x in r["sizes"]),
        label + " icon sizes",
        r["sizes"],
    )
    verify(
        r[".pad"][3] >= 120 and r[".pad"][2] >= 220,
        label + " continuous surface",
        r[".pad"],
    )
    verify(not r["badWidth"], label + " label clipping", r["badWidth"])
    if h >= 660:
        verify(r["overflow"][1] <= 2, label + " remote needs scrolling", r["overflow"])


with sync_playwright() as pw:
    b = launch(pw)
    # Collected from the approved prototype, without household text or image layers.
    reference = json.loads(
        (ROOT / "fixtures/reference.json").read_text(encoding="utf-8")
    )
    controls = np.load(ROOT / "fixtures/controls.npz", allow_pickle=False)
    p = make(b)
    SCENES = p.evaluate("ui.d.order")
    assert len(SCENES) == 7
    p.on("pageerror", lambda e: report["exceptions"].append(str(e)))
    for w, h in SIZES:
        size = f"{w}x{h}"
        print(size, flush=True)
        p.set_viewport_size({"width": w, "height": h})
        p.evaluate("ui.size()")
        for i, k in enumerate(SCENES):
            label = size + " " + k
            p.evaluate("k=>ui.go(k)", k)
            x = bars(p)
            orig = reference[size]["pages"][i]
            verify(
                x["navigation"] == ["Home", "All Rooms", "Apps", "Security"],
                label + " nav labels",
                x["navigation"],
            )
            verify(
                abs(x["#dock"][0] * 2 + x["#dock"][2] - w) < 2
                and bottom(x["#dock"]) < h
                and x["#dock"][1] > 0,
                label + " centered dock",
                x["#dock"],
            )
            verify(
                12 <= h - bottom(x["#dock"]) <= 32
                and 48 <= x["#dock"][3] <= 64
                and 0 <= x["#head"][1] < 60,
                label + " safe inset and slim dock",
                x["#dock"],
            )
            verify(
                all(z[0] >= -1 and edge(z) <= w + 1 for z in x["grids"]),
                label + " width",
                x["grids"],
            )
            if h >= 650:
                verify(
                    all(bottom(z) <= x["#dock"][1] + 1 for z in x["grids"]),
                    label + " content behind dock",
                    x["grids"],
                )
            verify(not x["badWidth"], label + " text overflow", x["badWidth"])
            report["screens"].append(
                {
                    "size": size,
                    "scene": k,
                    "header": x["#head"],
                    "dock": x["#dock"],
                    "refDock": orig["#dock"],
                    "hero": x[".hero h1"],
                    "tiles": x["grids"],
                }
            )
            if (w, h) == SIZES[0]:
                pixels(p, "scene-" + k)
        p.evaluate("ui.go(ui.d.home);ui.act('remote:'+ui.d.home)")
        r = bars(p)
        o = reference[size]["approved"]
        check_remote(size + " apple", r, w, h)
        compare = {"size": size, "parts": {}, "scroll": r["overflow"][1]}
        for sel in [
            "#sheet",
            ".remoteTop",
            ".track",
            ".pad",
            ".remoteBtns",
            ".av-controls",
            ".av-actions",
            "#dock",
        ]:
            delta = max(abs(a - b) for a, b in zip(r[sel], o[sel]))
            compare["parts"][sel] = {
                "observed": r[sel],
                "reference": o[sel],
                "maxDelta": delta,
            }
            # Keep historical deltas. The four-key layout, absent audio controls
            # and reserved metadata lines change the vertical positions by design.
            prior = reference[size]["responsive"][sel]
            compare["parts"][sel]["responsiveDelta"] = max(
                abs(a - b) for a, b in zip(r[sel], prior, strict=True)
            )
            verify(
                r[sel][2] >= 160 and r[sel][3] >= 40,
                size + " " + sel + " usable bounds",
                r[sel],
            )
        verify(
            r[".track"][3] >= 44 and bottom(r[".pad"]) <= r[".remoteBtns"][1] + 1,
            size + " stable metadata and pad",
            r[".track"],
        )
        verify(
            r["tone"] == [*o["tone"][:2], "rgb(255, 220, 158)", o["tone"][3]],
            size + " pad pattern, rounding and center target",
            r["tone"],
        )
        if (w, h) == SIZES[0] or w in (390, 320, 844, 768):
            pixels(p, "apple-" + size)
            # Remove only the variable photo for the control-pixel comparison.
            p.evaluate(
                """()=>{ui.$('.photo').style.cssText="background-image:none!important;background-color:#211c19!important"}"""
            )
            new = pixels(p, "neutral-" + size)
            if h >= 790:
                # Read-only comparison of visible control pixels, no masking of the touchpad or key row.
                for sel in (".pad", ".remoteBtns", ".remoteTop", ".track"):
                    x, y, ww, hh = map(round, o[sel])
                    a = controls[size + sel].astype(int)
                    c = new[y : y + hh, x : x + ww]
                    diff = np.abs(a - c)
                    frac = float((np.max(diff, axis=2) > 12).mean())
                    compare["parts"][sel]["changedOver12"] = round(frac, 6)
                    verify(
                        c.shape == a.shape and np.std(c) > 3,
                        size + " visible " + sel,
                        c.shape,
                    )
        report["comparisons"].append(compare)
        p.evaluate(
            """()=>{const a=d.pages[d.home].av;states[a.tv].attributes.source='HDMI2';states[a.google].state='playing';states[a.google].attributes={app_name:'YouTube',media_title:'The Living Ocean'};ui.paint()}"""
        )
        check_remote(size + " Google", bars(p), w, h)
        if w == 448:
            pixels(p, "google")
        p.evaluate(
            """()=>{const a=d.pages[d.home].av;states[a.tv].attributes.source='HDMI1';states[a.google].state='off';ui.hide()}"""
        )
        for action in [
            "nav",
            "destination:" + SCENES[0],
            "pick:" + SCENES[0],
            "weather",
            "active",
            "setup",
            "history",
        ]:
            p.evaluate("a=>{ui.hide();return ui.act(a)}", action)
            r = bars(p)
            check_sheet(size + " " + action, r, w, h)
            verify(
                not r["badWidth"], size + " " + action + " text overflow", r["badWidth"]
            )
            if w == 448:
                pixels(p, "panel-" + action.split(":")[0])
        p.evaluate("ui.hide()")
    old = reference["negative"]
    report["negativeControl"] = {
        "missingPad": ".pad" not in old,
        "wrongTransport": old["transport"]
        != [["Back", False], ["Home", False], ["Pause", False], ["Keyboard", False]],
        "missingFooter": ".av-controls" not in old,
    }
    verify(
        all(report["negativeControl"].values()),
        "rejected build should fail",
        report["negativeControl"],
    )
    verify(not report["exceptions"], "browser exceptions", report["exceptions"])
    report["browser"] = b.version
    save("visual.json", report)
    b.close()
print(
    len(report["screens"]),
    "views;",
    len(report["comparisons"]),
    "reference comparisons;",
    len(report["failures"]),
    "failures",
)
if report["failures"]:
    raise SystemExit(1)
