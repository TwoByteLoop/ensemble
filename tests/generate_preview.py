"""Build a network-disabled preview from the disposable HA lab snapshot."""

import base64
import json
from pathlib import Path

import yaml

p = Path("../custom_components/ensemble")
data = json.loads(Path("sample.json").read_text(encoding="utf-8"))
d = data["d"]
d["issues"] = []
# A serialized demo must never accept a live profile or an arbitrary image path.
assert [d["pages"][key]["title"] for key in d["order"][:4]] == [
    "The Mainstay",
    "The Retreat",
    "The Study",
    "The Lounge",
]
assert set(d["pages"]) == {
    "atrium",
    "loft",
    "den",
    "studio",
    "rooms",
    "apps",
    "security",
}
# Public file names follow titles. The stable scene IDs remain independent.
demo = Path("../examples/demo/config")
index = yaml.safe_load((demo / "index.yaml").read_bytes())["ensemble"]
for key, page in d["pages"].items():
    stem = index["scenes"].get(key, key)
    assert page["background"] == stem + ".webp"
    config = yaml.safe_load((demo / (stem + ".yaml")).read_bytes())["ensemble"]
    expected = config.get("scenes", config)[key]
    assert page["title"] == expected["title"]
    if key in index["scenes"]:
        assert (
            page["floor"] == expected["floor"] and page["nearby"] == expected["nearby"]
        )

assert all(
    key.partition(".")[2].startswith(("test_", "mock_", "demo_"))
    or key == "light.extra"
    for key in data["states"]
)
d["occupancy"] = {k: "off" for k in d["occupancy"]}
version = json.loads((p / "manifest.json").read_text(encoding="utf-8"))["version"]
assert d["version"] == version
s = data["states"]
for page in d["pages"].values():
    for entity_id, light in page.get("lighting", {}).items():
        if d["devices"][entity_id]["name"] == entity_id:
            d["devices"][entity_id]["name"] = light["name"]
for k, dev in d["devices"].items():
    if k.startswith("fan."):
        dev["name"] = "Ceiling Fan"
    if k == "light.extra":
        dev["name"] = "Reading Light"
d["devices"]["switch.demo_desk"] = {
    **d["devices"]["light.demo_desk_lamp"],
    "kind": "switch",
    "name": "Desk Outlet",
    "dim": False,
}
s["switch.demo_desk"] = {"state": "off", "attributes": {}}
d["revision"] = "demo"
d["running"] = {"binary_sensor.demo_washer": "Washing machine"}
s["binary_sensor.demo_washer"] = {
    "state": "on",
    "attributes": {"device_class": "running"},
}
# Keep chart membership from the authorized YAML snapshot, including renamed rooms.
for key, page in d["pages"].items():
    for item in page.get("groups", {}).values():
        for x in item:
            if not x.startswith("@"):
                s[x] = {"state": "off", "attributes": {}}
    if "av" in page:
        a = page["av"]
        for field in ["apple", "google", "cast", "tv", "appleRemote", "googleRemote"]:
            if field in a:
                s[a[field]]["state"] = "off"
        s[a["apple"]]["attributes"]["source_list"] = [
            r[1] for r in d["catalog"].values()
        ]
    for x in page.get("climate", []):
        for row in x["rows"]:
            if row["temp"]:
                s[row["temp"]] = {
                    "state": "71",
                    "attributes": {
                        "current_temperature": 71,
                        "unit_of_measurement": "°F",
                    },
                }
            if row["humidity"]:
                s[row["humidity"]] = {
                    "state": "38",
                    "attributes": {"unit_of_measurement": "%"},
                }
for eid, val in {
    "climate.demo_hall": "heat",
    "sensor.demo_lux": "120",
    "sensor.demo_co2": "594",
    "sensor.demo_index": "10",
    "sensor.demo_dust": "3",
    "sensor.demo_voc": "72",
}.items():
    s[eid] = {
        "state": val,
        "attributes": {"current_temperature": 71, "current_humidity": 34},
    }
# Areas without a scene inherit the main floor in the example HA registry.
floors = {
    page["area"]: page["floor"] for page in d["pages"].values() if page.get("area")
}
for device in d["devices"].values():
    default_floor = (
        "Other areas" if device["area"] == "garden" else d["pages"][d["home"]]["floor"]
    )
    device["floor"] = floors.get(device["area"], default_floor)
s[d["weather"]] = {
    "state": "cloudy",
    "attributes": {
        "temperature": 57,
        "apparent_temperature": 54,
        "humidity": 53,
        "wind_speed": 6,
        "wind_speed_unit": "mph",
    },
}
s["light.demo_arch"].update(state="on", attributes={"brightness": 160})
s["binary_sensor.mock_skylight"]["state"] = "on"
d["events"] = {
    "binary_sensor.mock_skylight": {"state": "on", "time": "2026-01-01T12:00:00Z"}
}
# Mirror the initial activity from the design reference. The installed card always reads HA.
a = d["pages"]["atrium"]["av"]
s[a["apple"]].update(state="playing")
s[a["apple"]]["attributes"].update(
    app_name="YouTube", media_title="The Living Ocean", source="YouTube"
)
s[a["tv"]] = {"state": "on", "attributes": {"source": a["ports"]["apple"]}}
d["selected"]["atrium"] = "apple"
for key, level in [
    ("light.demo_panel", 58),
    ("light.demo_accent", 32),
    ("light.demo_wall", 63),
    ("light.demo_pendant", 44),
    ("light.demo_screen", 29),
    ("light.demo_lobby", 40),
    ("light.demo_porch", 75),
]:
    s[key].update(state="on", attributes={"brightness": round(2.55 * level)})
for key, page in d["pages"].items():
    if "readings" in page:
        for field, val in [("temperature", "71"), ("humidity", "34")]:
            if field in page["readings"]:
                s[page["readings"][field]] = {
                    "state": val,
                    "attributes": {
                        "unit_of_measurement": "°F" if field == "temperature" else "%"
                    },
                }
for key, unit in [("sensor.demo_co2", " ppm"), ("sensor.demo_dust", " µg/m³")]:
    s[key]["attributes"]["unit_of_measurement"] = unit
pictures = {
    k: base64.b64encode(
        (Path("../examples/demo/backgrounds") / x["background"]).read_bytes()
    ).decode()
    for k, x in d["pages"].items()
}
pre = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#191716">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>Ensemble · Offline preview</title>
<style>
body{margin:0;background:#191716}
aside{position:fixed;z-index:10;top:2px;left:50%;transform:translateX(-50%);font:600 9px/1.2 Arial;letter-spacing:.16em;color:#fff9dc;text-shadow:0 1px 3px #222;pointer-events:none}
</style></head>
<body><aside>OFFLINE PREVIEW</aside><ensemble-card></ensemble-card>
<script>
"""
preview = (
    pre
    + (p / "frontend/ensemble-card.js").read_text(encoding="utf-8")
    + "\nconst pictures="
    + json.dumps(pictures)
    + ",fixture="
    + json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    + ";\n"
    + Path("mock_home_assistant.js").read_text(encoding="utf-8")
    + "</script></body></html>"
)
# Keep the standalone offline page self-contained without changing the UI.
notices = "\n".join(
    (p / name).read_text(encoding="utf-8")
    for name in ("LICENSE", "credits/NOTICE.txt", "credits/Apache-2.0.txt")
)
if "</script" in notices.lower():
    raise ValueError("Unsafe HTML end tag in a notice")
preview = preview.replace(
    "</head>",
    '<script id="ensemble-license" type="text/plain">' + notices + "</script>\n</head>",
    1,
)
Path(f"Ensemble-v{version}-preview.html").write_text(preview, encoding="utf-8")
