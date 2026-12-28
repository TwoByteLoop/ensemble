"""Profile variants and deterministic receiver tests. No HA process or network needed."""

import asyncio
import copy
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import yaml
from homeassistant.exceptions import HomeAssistantError

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from custom_components.ensemble import entertainment as av
from custom_components.ensemble import schema
from tools.stage_upgrade import stage

CODE = ROOT / "custom_components/ensemble"
PROFILE = (
    ROOT / "tests/fixtures/indexed"
    if (ROOT / "tests/fixtures/indexed").exists()
    else CODE / "userdata"
)


class Profiles(unittest.TestCase):
    """The starter must not rely on the demonstration profile."""

    def setUp(self):
        """Create a temporary copy of the indexed profile."""
        # Each test owns a separate folder. Editing a room or breaking a configuration here
        # leaves the other tests alone.
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.data = Path(self.temp.name) / "test"
        schema.seed(self.data)

    def write(self, name, values):
        """Write one edited file inside the isolated profile."""
        (self.data / "config" / (name + ".yaml")).write_text(
            yaml.safe_dump({"ensemble": values}, allow_unicode=True), encoding="utf-8"
        )

    def read(self, name):
        """Read a configuration section from the test copy."""
        return yaml.safe_load(
            (self.data / "config" / (name + ".yaml")).read_text(encoding="utf-8")
        )["ensemble"]

    def test_clean_boot_and_edited_label(self):
        """Load both the original profile and an edited label."""
        common = self.read("common")
        common["label"] = "Éclairage"
        self.write("common", common)
        schema.seed(self.data)
        cfg = schema.load(self.data)
        self.assertEqual(cfg["label"], "Éclairage")
        role = cfg["access"]["roles"][cfg["access"]["default"]]
        self.assertEqual(role["pages"], [])
        self.assertFalse(role["controls"])

    def test_minimal_home(self):
        """Check that the smallest supported page list can load."""
        import shutil

        shutil.copytree(ROOT / "tests/fixtures/starter2", self.data, dirs_exist_ok=True)
        self.write(
            "index",
            {"schema_version": 2, "scenes": {"reading": "quiet"}, "utilities": []},
        )
        (self.data / "config/apps.yaml").unlink()
        common = self.read("common")
        common["navigation"] = {"home": "reading", "swipe_order": ["reading"]}
        self.write("common", common)
        self.write(
            "quiet",
            {
                "scenes": {
                    "reading": {
                        "title": "Reading",
                        "area": "nook",
                        "floor": "East",
                        "background": "welcome.webp",
                        "focus": 0,
                        "readings": {"temperature": "sensor.nook"},
                    }
                }
            },
        )
        scene = schema.load(self.data)["scenes"]["reading"]
        self.assertEqual(
            (scene["focus"], scene["controls"], scene["lighting"]), (0, [], {})
        )

    def test_eighth_page_and_portable_profile(self):
        """Add an eighth page and verify it survives a portable copy."""
        work = Path(self.temp.name)
        source = work / "source"
        import shutil

        source.mkdir()
        shutil.copy2(CODE / "manifest.json", source / "manifest.json")
        shutil.copytree(PROFILE, source / "userdata")
        stage(source, work / "staging")
        before = source / "userdata"
        self.data = work / "staging/candidate/custom_components/ensemble/userdata"
        for path in before.rglob("*"):
            if path.is_file():
                self.assertEqual(
                    path.read_bytes(),
                    (self.data / path.relative_to(before)).read_bytes(),
                )
        idx = self.read("index")
        idx["scenes"]["annex"] = "new_room"
        self.write("index", idx)
        common = self.read("common")
        common["navigation"]["swipe_order"].insert(1, "annex")
        self.write("common", common)
        self.write(
            "new_room",
            {
                "scenes": {
                    "annex": {
                        "area": "annex",
                        "title": "Screen",
                        "floor": "East",
                        "background": "apps.webp",
                        "av": {
                            "adapter": "player",
                            "apple": "media_player.demo_one",
                            "appleRemote": "remote.demo_one",
                        },
                    }
                }
            },
        )
        cfg = schema.load(self.data)
        self.assertEqual(len(cfg["navigation"]["swipe_order"]), 8)
        self.assertEqual(cfg["scenes"]["annex"]["av"]["preferred"], ["apple"])
        self.assertFalse(cfg["scenes"]["annex"]["lighting"])
        with self.assertRaises(ValueError):
            stage(source, work / "staging")

    def test_typo_and_duplicate_routes(self):
        """Reject misspelled options and ambiguous source routing."""
        import shutil

        shutil.copytree(ROOT / "tests/fixtures/starter2", self.data, dirs_exist_ok=True)
        i = self.read("index")
        for field, value in [
            ("utilities", ["apps", "apps"]),
            ("schema_version", 999),
            ("scenes", {"new": "../path"}),
        ]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.write("index", {**i, field: value})
                schema.load(self.data)
        self.write("index", i)
        self.write("orphan", {})
        with self.assertRaisesRegex(ValueError, "Unlisted"):
            schema.load(self.data)

    def test_mixed_comparison(self):
        """Exercise a comparison using different kinds of temperature sources."""
        import shutil

        shutil.copytree(ROOT / "tests/fixtures/starter2", self.data, dirs_exist_ok=True)
        data = self.read("apps")
        data["apps"].update(
            comparison_days=17,
            climate=[
                {
                    "name": "Two rooms",
                    "rows": [
                        {
                            "name": "East",
                            "temperature": "sensor.test_temp",
                            "compare": True,
                        },
                        {
                            "name": "West",
                            "thermostat": "climate.test_room",
                            "compare": True,
                        },
                    ],
                }
            ],
        )
        self.write("apps", data)
        self.assertEqual(schema.load(self.data)["apps"]["comparison_days"], 17)


class Receiver(unittest.IsolatedAsyncioTestCase):
    """Simulate state transitions between each await in an AV sequence."""

    def setUp(self):
        """Set up simulated media equipment and a list of outgoing commands."""
        self.profile = schema.load(PROFILE)
        self.endpoint = copy.deepcopy(
            self.profile["scenes"][self.profile["navigation"]["home"]]["av"]
        )
        # The simulated receiver starts powered off so the test can tell whether a wake request
        # was sent.
        self.state = "off"
        self.source = None
        self.commands = []
        self.access = SimpleNamespace(
            allowed=lambda *_: True,
            control=bool,
            read=bool,
            scene=lambda _: {"av": self.endpoint},
        )
        self.rt = SimpleNamespace(
            config=self.profile,
            selected={},
            pending={},
            requests={},
            locks={"test": asyncio.Lock()},
            changed=lambda: None,
        )
        self.room = "test"

    def read(self, eid, attr=None):
        """Return the requested TV attribute or the simulated power state."""
        if eid == self.endpoint["tv"]:
            return self.state if not attr else self.source
        return ["YouTube"] if attr == "source_list" else "off"

    def log(self, *_):
        """Ignore trace output while this test examines device commands."""

    def check(self):
        """Model a run that has not been cancelled."""

    async def send(self, eid, service, **kwargs):
        """Record the destination and service instead of contacting hardware."""
        self.commands.append((eid, service))
        if service == "media_player.turn_off":
            self.state = "unavailable"
        if service == "media_player.select_source":
            self.source = kwargs["source"]

    async def wait(self, label, test, *_):
        """Simulate the state change during wake and evaluate the feedback condition."""
        if label == "Wake":
            self.state = "on"
        if not test():
            raise TimeoutError(label)

    def test_duplicate_port(self):
        """Treat spelling and spacing variants of one HDMI input as duplicates."""
        self.endpoint["ports"]["google"] = " hdmi1 "
        with self.assertRaisesRegex(ValueError, "port"):
            schema.validate_av(self.endpoint, self.profile["catalog"])

    async def test_manual_and_explicit_wake(self):
        """Compare manual wake with an explicitly configured wake device."""
        self.endpoint["wakeProxy"] = "manual"
        with self.assertRaises(HomeAssistantError):
            await av.execute(self, "live")
        self.assertFalse(self.commands)
        self.endpoint["wakeProxy"] = "apple"
        await av.execute(self, "live")
        self.assertEqual(self.commands[0][0], self.endpoint["appleRemote"])
        self.assertEqual(self.source, self.endpoint["ports"]["live"])

    async def test_protected_input_appears_during_wake(self):
        """Stop a launch if a protected source appears while the TV wakes."""
        self.source = next(
            self.endpoint["ports"][k]
            for k, input_cfg in self.endpoint["inputs"].items()
            if input_cfg["protect"]
        )
        with self.assertRaises(HomeAssistantError):
            await av.execute(self, "live", confirm_game=True)
        self.assertEqual(len(self.commands), 1)
        self.assertNotIn("select_source", self.commands[0][1])

    async def test_explicit_standby_wake(self):
        """Allow a configured CEC proxy on request only. Never guess unknown."""
        self.endpoint["wakeProxy"] = "apple"
        self.state = "unavailable"
        self.endpoint["wakeWhenUnavailable"] = False
        with self.assertRaises(HomeAssistantError):
            await av.execute(self, "live")
        self.endpoint["wakeWhenUnavailable"] = True
        with self.assertRaises(HomeAssistantError):
            await av.execute(self, "live", incoming=True)
        self.state = "unknown"
        with self.assertRaises(HomeAssistantError):
            await av.execute(self, "live")
        self.assertFalse(self.commands)
        self.state = "unavailable"
        await av.execute(self, "live")
        self.assertEqual(self.commands[0][0], self.endpoint["appleRemote"])
        self.assertEqual(self.source, self.endpoint["ports"]["live"])

    async def test_unreachable_is_not_off(self):
        """A disconnected television by itself cannot confirm power off."""
        for old, policy in [
            ("unavailable", False),
            ("unavailable", True),
            ("on", False),
        ]:
            self.state = old
            self.endpoint["standbyOnDisconnect"] = policy
            with self.subTest(old=old, policy=policy), self.assertRaises(TimeoutError):
                await av.shutdown(self, self.endpoint)
        self.state = "on"
        self.endpoint["standbyOnDisconnect"] = True
        await av.shutdown(self, self.endpoint)

    def test_sleeping_player_excluded(self):
        """Exclude a sleeping player unless the configuration permits a wake request."""
        self.endpoint.update(
            adapter="player", wakePlayers=False, preferred=["apple", "google"]
        )
        result = av.capabilities(
            self.endpoint, self.profile["catalog"], self.access, self.read
        )
        self.assertEqual(result["destinations"]["youtube"], [])
        with self.assertRaises(HomeAssistantError):
            av.route(self, self.endpoint, "youtube", "auto")


if __name__ == "__main__":
    unittest.main(verbosity=2)
