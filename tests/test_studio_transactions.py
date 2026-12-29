"""Exercise first-run Home Studio in a disposable profile, without any devices."""

import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from custom_components.ensemble import profile_api as api
from custom_components.ensemble import profile_files as files
from custom_components.ensemble import schema, studio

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
        """Review or apply the temporary Studio archive through the profile API."""
        return api.inspect_profile(root, folder, data, backup, "1", token)

    review = run(package)
    assert files.snapshot(root) == before

    def reject(call):
        """Verify that an invalid or stale edit cannot be applied."""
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

    # Only explicit place metadata can supply the automatic label.
    assert not schema.weather_area(
        {"friendly_name": "Server", "location_name": "Server", "latitude": 33}
    )
    assert not schema.weather_area({"city": "Home", "state": "OR"})
    assert (
        schema.weather_area({"locality": "Portland", "state_code": "OR"})
        == "Portland, OR"
    )
    assert (
        schema.weather_area({"city": "Portland, OR", "region": "OR"}) == "Portland, OR"
    )
    scan["entities"].update(
        {
            "weather.one": {"reason": ""},
            "weather.two": {"reason": ""},
            "weather.disabled": {"reason": "Offline"},
        }
    )
    edit = {
        "weather_only": True,
        "digest": raw["digest"],
        "revision": "1",
        "weather": "weather.one",
        "weather_location": "  The bay  ",
        "pictures": {"unrelated.png": ""},
    }
    for value in ("weather.disabled", "weather.absent", "light.hall", "", True):
        reject(lambda value=value: studio.stage(root, {**edit, "weather": value}, scan))
    for value in ("abc\nxyz", 7, "a" * 81):
        reject(
            lambda value=value: studio.stage(
                root, {**edit, "weather_location": value}, scan
            )
        )
    data, changes = studio.stage(root, edit, scan)
    reviewed = run(data)
    assert changes == ["Weather"] and files.snapshot(root) == before
    changed = files.unpack(data)
    assert [k for k in changed if changed[k] != before.get(k)] == ["config/common.yaml"]
    config, backup = run(data, token=reviewed["token"])
    api.finish(root, False)
    assert (
        config["weather_location"] == "The bay" and config["weather"] == "weather.one"
    )
    edit["digest"] = studio.load(root)["digest"]
    edit.pop("weather_location")
    for override, expected in (
        ({}, "The bay"),
        ({"weather_location": ""}, None),
        ({"weather": "weather.two"}, None),
    ):
        output, _ = studio.stage(root, {**edit, **override}, scan)
        result = studio.documents(files.unpack(output))["common"]
        assert result.get("weather_location") == expected
        assert result["weather"] == override.get("weather", "weather.one")
    print(
        "PASS weather shortcut review, source access, isolated apply, override and reset"
    )

    # Use a separate home so backup rotation cannot affect rollback tests.
    root = Path(td) / "scenes"
    api.initialize(root)
    folder = Path(td) / "scene_backups"
    scan["revision"] = "1"
    scan["entities"]["light.hall"]["reason"] = ""

    def publish(keys, first, remove=None):
        changeset = dict(
            req,
            scenes={k: scenes[k] for k in keys},
            order=keys,
            home=first,
            remove=remove,
            digest=studio.load(root)["digest"],
        )
        data, _ = studio.stage(root, changeset, scan)
        token = run(data)["token"]
        run(data, token=token)
        api.finish(root, False)
        result = studio.load(root)
        assert result["common"]["navigation"]["home"] == first
        assert list(result["scenes"]) == keys
        if remove:
            assert f"config/scenes/{remove}.yaml" not in files.unpack(data)

    publish(["office", "hall"], "hall")
    publish(["office"], "office", "hall")
    publish([], "apps", "office")
    publish(["office"], "office")
    publish(["hall", "office"], "hall")
    assert studio.load(root)["scenes"] == scenes
