"""Exercise composed zone boundaries, naming, visibility and schema round trips."""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import yaml
from homeassistant.exceptions import HomeAssistantError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from custom_components.ensemble import lighting, scene_options, schema, studio


class SceneOptions(unittest.TestCase):
    """Use only fictional entities and the production schema and lighting planner."""

    def setUp(self):
        """A two-room scene with a zone, a loose light and a separate shortcut."""
        self.one, self.two, self.three, self.four, self.loose = [
            f"light.sample_{n}" for n in range(5)
        ]
        self.members = [self.one, self.two, self.three, self.four]
        self.ids = [*self.members, self.loose]
        self.zone = {"area": "gallery", "name": "Window", "ids": self.members.copy()}
        self.spec = {
            "lights": [self.one],
            "fans": [],
            "fan_button": [],
            "switches": [],
            "switch_button": [],
            "lightZones": [self.zone],
            "controlNames": {
                self.one: "Lamp 1",
                self.two: "Lamp 2",
                self.loose: "Lamp 1",
            },
            "moods": [
                {"name": "Film", "icon": "popcorn", "levels": {self.one: 15}},
                {"name": "Morning", "levels": {self.three: 90}},
            ],
        }
        self.scene = {
            "title": "Gallery",
            "background": "art.webp",
            "areas": ["gallery", "hall"],
            "lights": [{"entity": x} for x in self.ids],
            "composition": self.spec,
        }
        self.entities = {
            k: {
                "name": k,
                "area": "gallery" if k != self.loose else "hall",
                "kind": "light",
                "reason": "",
                "dim": k != self.four,
                "on_off_only": k == self.four,
            }
            for k in self.ids
        }

    def load(self):
        """Round trip the scene through the same YAML reader as an imported profile."""
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "config" / "scenes"
            path.mkdir(parents=True)
            (path / "demo.yaml").write_text(
                yaml.safe_dump({"ensemble": {"scene": self.scene}}), encoding="utf8"
            )
            page = schema.flat_scene(Path(root), "demo")
        schema.expand_scene(page, {"on_off_only": [self.four]})
        for k, light in page["lighting"].items():
            light["area"] = self.entities[k]["area"]
            light["zone"] = light["area"]
        return page

    def test_optional_and_legacy(self):
        """No new fields are required to activate an existing composition."""
        page = self.load()
        saved = page["_composition"]
        self.assertEqual(saved["lightZones"], self.spec["lightZones"])
        self.assertEqual(saved["controlNames"], self.spec["controlNames"])
        self.assertEqual(saved["moods"], self.spec["moods"])
        del (
            self.spec["lightZones"],
            self.spec["controlNames"],
            self.spec["moods"][0]["icon"],
        )
        self.assertEqual(self.load()["presets"], ["mood_1", "mood_2", "max"])

    def test_hidden_members(self):
        """No private labels, partial groups or denied mood overrides reach a viewer."""
        page = self.load()
        page["areas"] = ["gallery", "hall"]
        page["composition"] = {"fans": [], "switches": []}
        page["moodNames"] = {"mood_1": "Film"}
        scene_options.project(self.spec, page, self.entities)
        self.assertEqual(page["moodIcons"], {"mood_1": "popcorn"})
        self.assertEqual(page["composition"]["lightZones"][0]["ids"], self.members)
        self.assertNotIn("key", self.zone)
        limited = {
            "composition": {"fans": [], "switches": []},
            "areas": ["gallery"],
            "lighting": {self.one: page["lighting"][self.one]},
            "moodNames": {},
        }
        scene_options.project(self.spec, limited, self.entities)
        self.assertEqual(limited["composition"]["controlNames"], {self.one: "Lamp 1"})
        self.assertNotIn("lightZones", limited["composition"])
        self.assertNotIn("moodIcons", limited)
        self.assertNotIn(self.two, json.dumps(limited))
        self.entities[self.one]["hidden"] = True
        limited["composition"] = {"fans": [], "switches": []}
        scene_options.project(self.spec, limited, self.entities)
        self.assertNotIn("controlNames", limited["composition"])

    def test_invalid_members_and_labels(self):
        """Reject cross-scene devices, repeated names, invalid icons and duplicate members."""
        for kind, key, value in [
            (self.zone, "ids", [self.one, self.one]),
            (self.zone, "ids", []),
            (self.zone, "ids", ["light.unlisted"]),
            (self.zone, "area", "missing"),
            (self.zone, "name", "  "),
            (self.spec, "lightZones", [self.zone, self.zone.copy()]),
            (self.spec, "controlNames", {self.one: "Lamp", self.two: " LAMP "}),
            (self.spec, "controlNames", {"switch.unlisted": "Relay"}),
            (self.spec["moods"][0], "icon", "unrecognized"),
        ]:
            old = kind[key]
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                kind[key] = value
                self.load()
            kind[key] = old

    def test_room_and_label_conflicts(self):
        """A stale snapshot cannot move a different room's light into the zone."""
        inventory = {
            "areas": {"gallery": "Gallery", "hall": "Hall"},
            "entities": self.entities,
        }
        studio._validate_room_controls(self.scene, inventory)
        self.entities[self.three]["name"] = "Lamp 1"
        with self.assertRaises(ValueError):
            studio._validate_room_controls(self.scene, inventory)
        self.entities[self.three]["name"] = "Pendant"
        self.entities[self.three]["area"] = "hall"
        with self.assertRaises(ValueError):
            studio._validate_room_controls(self.scene, inventory)

    def test_control_scope(self):
        """Only a complete authorized zone can switch, dimmers alone accept levels."""
        page = self.load()
        states = {
            k: SimpleNamespace(
                state="on" if k in self.members[:2] else "off",
                attributes={"brightness": 255},
            )
            for k in self.ids
        }
        hass = SimpleNamespace(states=states)
        rt = SimpleNamespace(
            hass=hass, devices=self.entities, moods={}, config={"schema_version": 3}
        )
        denied = set()
        access = SimpleNamespace(
            scene=lambda room: page,
            eligible=lambda device: True,
            current_target=lambda eid, device: True,
            control=lambda eid: eid not in denied,
            allowed=lambda kind, name: True,
        )
        run = SimpleNamespace(rt=rt, hass=hass, room="demo", access=access)
        key = scene_options.zone_key(self.zone)

        def command(op, zone=key):
            data = {"zone": zone, "level": 40} if zone else {}
            group = lighting.checked_group(run, data, op)
            return lighting.plan_levels(run, data, op, group)[1]

        self.assertEqual(command("dim"), {self.one: 40, self.two: 40})
        self.assertEqual(command("off"), dict.fromkeys(self.members, 0))
        for eid in self.members:
            states[eid].state = "off"
        page["lighting"][self.three]["starter"] = 0
        self.assertEqual(command("default"), dict.fromkeys(self.members, "native"))
        self.assertEqual(page["lighting"][self.three]["starter"], 0)
        self.assertEqual(set(command("toggle", None)), {self.one})
        self.assertEqual(set(command("max", None)), set(self.ids))
        self.assertEqual(set(command("off", None)), set(self.ids))
        self.assertEqual(command("mood_1", None), {self.one: 15})
        denied.add(self.three)
        with self.assertRaises(HomeAssistantError):
            command("off")
        denied.clear()
        with self.assertRaises(HomeAssistantError):
            command("max")
        page["lighting"][self.two]["area"] = "hall"
        with self.assertRaises(HomeAssistantError):
            command("off")
        page["_composition"]["lightZones"][0]["ids"].remove(self.two)
        with self.assertRaises(HomeAssistantError):
            command("off")


if __name__ == "__main__":
    unittest.main()
