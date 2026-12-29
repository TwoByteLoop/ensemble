"""Activation, changed eligibility and household visibility, in isolated profiles."""

import os
import shutil
import sys
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory

root = Path(os.environ.get("CHECKOUT", Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(root))
from custom_components.ensemble import profile_api as api
from custom_components.ensemble import profile_files as files
from custom_components.ensemble import studio


def verify(src):
    """Check draft activation and the choices available to each role."""
    errors = []

    def must_reject(label, obj):
        """Require the test profile operation to fail before it can change the active setup."""
        try:
            studio.stage(home, obj, scan)
        except ValueError as e:
            print("PASS", label, str(e)[:41])
            return
        errors.append(label)
        print("FAIL", label)

    with TemporaryDirectory() as t:
        home = Path(t) / "userdata"
        shutil.copytree(src, home)
        old = files.snapshot(home)
        d = studio.load(home)
        nav = d["common"]["navigation"]
        scenes = d["scenes"]
        main = scenes["mainstay"]
        req = {
            "scenes": scenes,
            "revision": "1",
            "digest": d["digest"],
            "order": list(scenes),
            "home": nav["home"],
            "weather": d["common"].get("weather"),
            "resume": nav.get("resume_minutes", 30),
        }
        # Stand in for the HA registry. Each entry maps a known area ID to the label shown in
        # the editor.
        scan = {"revision": "1", "areas": {a: a for a in main["areas"]}, "entities": {}}
        for i in [
            *main.get("lights", []),
            *[e for g in main.get("zones", {}).values() for e in g],
        ]:
            scan["entities"][i["entity"]] = {"area": main["areas"][0], "reason": ""}
        if main.get("fan"):
            scan["entities"][main["fan"]] = {"area": main["areas"][0], "reason": ""}
        for k in ("tv", "apple", "google", "cast", "appleRemote", "googleRemote"):
            if k in main["av"]:
                scan["entities"][main["av"][k]] = {
                    "area": main["areas"][0],
                    "reason": "",
                }
        must_reject(
            "cannot restrict What’s On", dict(req, appAccess={"Residence/1": True})
        )
        must_reject("invalid app selection", dict(req, appAccess={"Residence/0": "no"}))
        # Rooms is a directory. A draft that tries to use it as a home scene must fail review.
        must_reject("invalid utility as Home", dict(req, home="rooms"))
        for n, reason in [
            ("missing", None),
            ("offline", "Offline"),
            ("denied", "No control permission"),
        ]:
            bad = deepcopy(req)
            bad["scenes"]["mainstay"]["av"]["soundbar"] = {
                "player": "media_player.speaker"
            }
            if reason:
                scan["entities"]["media_player.speaker"] = {
                    "area": main["areas"][0],
                    "reason": reason,
                }
            must_reject(n + " soundbar", bad)
        scan["entities"]["media_player.speaker"] = {
            "area": main["areas"][0],
            "reason": "",
        }
        package, changed = studio.stage(home, bad, scan)
        assert changed == ["mainstay"]
        check = api.inspect_profile(home, Path(t) / "backups", package, "", "1")
        assert files.snapshot(home) == old
        _, saved = api.inspect_profile(
            home, Path(t) / "backups", package, "", "1", check["token"]
        )
        assert files.unpack(api.download(home, Path(t) / "backups", saved)) == old
        assert files.snapshot(home) != old
        api.finish(home, True)
        assert files.snapshot(home) == old
        print(
            "PASS valid media endpoint, review isolation, verified backup and simulated activation rollback"
        )
    return errors


errors = []
for i, profile in enumerate([root / "examples/demo", *[Path(p) for p in sys.argv[1:]]]):
    print("Profile", i + 1)
    errors.extend(verify(profile))
assert not errors, errors
