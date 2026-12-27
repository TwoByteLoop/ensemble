"""Exercise first-run Home Studio in a disposable profile, without any devices."""

import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from custom_components.ensemble import profile_api as api
from custom_components.ensemble import profile_files as files
from custom_components.ensemble import studio

with TemporaryDirectory() as td:
    root = Path(td) / "userdata"
    folder = Path(td) / "backups"
    api.initialize(root)
    before = files.snapshot(root)
    raw = studio.load(root)
    items = {"light.hall": "hall", "fan.office": "office"}
    scan = {
        "revision": "1",
        "areas": {"hall": "Hall", "office": "Office"},
        "entities": {id: {"area": a, "reason": ""} for id, a in items.items()},
    }
    scenes = {}
    for id, a in items.items():
        light = id.startswith("light.")
        scenes[a] = {
            "title": a.title(),
            "areas": [a],
            "background": raw["photos"][0],
            "icon": "house",
            "controls": ["lights" if light else "fan"],
            "sensors": {},
            **({"lights": [{"entity": id}]} if light else {"fan": id}),
        }
    req = {
        "order": list(scenes),
        "home": "hall",
        "scenes": scenes,
        "revision": "1",
        "digest": raw["digest"],
    }
    package, changes = studio.stage(root, req, scan)
    assert changes == list(scenes)

    def run(data, backup="", token=None):
        return api.inspect_profile(root, folder, data, backup, "1", token)

    review = run(package)
    assert files.snapshot(root) == before

    def reject(call):
        try:
            call()
        except ValueError:
            return
        raise AssertionError("Expected a rejected transaction")

    reject(lambda: studio.stage(root, dict(req, revision="0"), scan))
    reject(lambda: studio.stage(root, dict(req, digest="old"), scan))
    scan["entities"]["light.hall"]["reason"] = "Offline"
    reject(lambda: studio.stage(root, req, scan))
    scan["entities"]["light.hall"]["reason"] = ""
    reject(lambda: run(package, token="stale"))
    assert files.snapshot(root) == before
    config, backup = run(package, token=review["token"])
    assert config["navigation"]["sidebar"] and config["navigation"]["swipe_order"] == [
        "hall",
        "office",
        "rooms",
        "apps",
        "security",
    ]
    api.finish(root, False)
    assert files.unpack(api.download(root, folder, backup)) == before
    reject(lambda: studio.stage(root, req, scan))
    rollback = run(b"", backup)
    run(b"", backup, rollback["token"])
    api.finish(root, False)
    assert files.snapshot(root) == before
    print(
        "PASS Home Studio first install, light and fan-only batch, stale revision, unavailable device, invalid review, verified backup and exact rollback"
    )
