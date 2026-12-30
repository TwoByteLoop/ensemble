"""Exercise actual profile validation and command routing without touching hardware."""

import json
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from homeassistant.exceptions import HomeAssistantError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from custom_components.ensemble import audio_systems as audio
from custom_components.ensemble import profile_api, schema, services, soundbar, studio
from custom_components.ensemble.registry import Access

SYSTEM = {
    "name": "Receiver",
    "type": "ir",
    "sender": "Managed by Home Assistant",
    "maps": {
        "up": {"target": "script.demo_audio", "value": "louder"},
        "down": {"target": "script.demo_audio", "value": "quieter"},
        "mute": {"target": "button.demo_silence"},
        "power_on": {
            "target": "remote.demo_amp",
            "device": "receiver",
            "value": "wake",
        },
    },
}


class AudioProfiles(unittest.TestCase):
    """Audio-only saves must not publish an unrelated scene or change its route."""

    def test_review_save_and_reopen(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            root = folder / "profile"
            schema.seed(root)
            raw = studio.load(root)
            scan = {
                "revision": "1",
                "areas": {},
                "entities": {
                    row["target"]: {"reason": ""} for row in SYSTEM["maps"].values()
                },
            }
            request = {
                "digest": raw["digest"],
                "revision": "1",
                "audio_only": "shared",
                "system": SYSTEM,
                "scenes": {"unexpected": {}},
                "order": ["unexpected"],
            }
            package, changes = studio.stage(root, request, scan)
            self.assertEqual(changes, ["Audio Systems"])
            args = (root, folder / "backups", package, "", "1")
            review = profile_api.inspect_profile(*args)
            self.assertEqual(studio.load(root), raw)
            profile_api.inspect_profile(*args, token=review["token"])
            profile_api.finish(root, False)
            saved = schema.load(root)
            self.assertEqual(saved["audio_systems"]["shared"], SYSTEM)
            self.assertEqual(saved["scenes"], raw["scenes"])
            with self.assertRaises(ValueError):
                studio.stage(root, request, scan)

    def test_reject_unknown_or_unauthorized_commands(self):
        for key, route in [
            ("up", {"target": "lock.demo"}),
            ("mute", {"target": "button.demo", "value": "second"}),
            ("unlisted", {"target": "remote.demo", "value": "wake"}),
            ("up", {"target": "script.demo", "service": "turn_off"}),
            ("up", {"target": "remote.demo"}),
            ("up", {"target": "script.demo", "value": {"unexpected": 1}}),
        ]:
            with self.subTest(key=key, route=route), self.assertRaises(ValueError):
                audio.check_mapping(key, route)
        with self.assertRaises(ValueError):
            audio.update({}, {"audio_only": "new", "system": SYSTEM}, {"entities": {}})
        audio.check_system({"name": "Analog", "type": "external", "maps": {}})
        with self.assertRaises(ValueError):
            audio.check_system(dict(SYSTEM, type="external"))

    def test_service_only_accepts_command_keys(self):
        validate = services.v.Schema(services.SCHEMAS["audio"])
        for key in audio.COMMANDS:
            self.assertEqual(validate({"room": "den", "command": key})["command"], key)
        with self.assertRaises(services.v.Invalid):
            validate({"room": "den", "command": "up", "target": "button.demo_silence"})


class AudioDispatch(unittest.IsolatedAsyncioTestCase):
    """Two scenes share one system. Each mapped press targets precisely one source."""

    def setUp(self):
        self.system = deepcopy(SYSTEM)
        self.av = {"tv": "media_player.demo", "systemVol": "shared"}
        self.config = {
            "access": {},
            "audio_systems": {"shared": self.system},
            "rooms": {"exclude": []},
            "navigation": {"swipe_order": ["one", "two"]},
            "scenes": {
                key: {"area": key, "av": deepcopy(self.av)} for key in ("one", "two")
            },
        }
        state = SimpleNamespace(state="off", attributes={})
        hass = SimpleNamespace(states=Mock())
        hass.states.get.return_value = state
        rt = SimpleNamespace(
            config=self.config, hass=hass, audio_busy=set(), pending={}
        )
        self.run = SimpleNamespace(
            room="one",
            check=Mock(),
            rt=rt,
            hass=hass,
            access=Access(rt, None),
            send=AsyncMock(),
            t0=0,
        )
        self.permitted = self.enterContext(
            patch.object(audio, "permitted", return_value=True)
        )
        self.enterContext(patch.object(soundbar, "monotonic", return_value=1))

    async def test_shared_script_button_and_remote(self):
        await soundbar.audio(self.run, {"command": "up", "steps": 2})
        self.assertEqual(self.run.send.await_count, 2)
        self.run.send.assert_awaited_with(
            "script.demo_audio", "script.turn_on", variables={"command": "louder"}
        )
        self.run.room = "two"
        await soundbar.audio(self.run, {"command": "down"})
        self.run.send.assert_awaited_with(
            "script.demo_audio", "script.turn_on", variables={"command": "quieter"}
        )
        self.run.hass.states.get.return_value.state = "unknown"
        await soundbar.audio(self.run, {"command": "mute"})
        self.run.send.assert_awaited_with("button.demo_silence", "button.press")
        self.run.hass.states.get.return_value.state = "on"
        await soundbar.audio(self.run, {"command": "power_on"})
        self.run.send.assert_awaited_with(
            "remote.demo_amp", "remote.send_command", device="receiver", command="wake"
        )
        self.assertEqual(self.run.send.await_count, 5)
        self.assertFalse(self.run.rt.audio_busy)

    async def test_offline_partial_and_denied_never_use_tv(self):
        for command in [
            {"command": "up", "steps": 6},
            {"command": "up", "steps": 0},
            {"command": "music_input"},
            {"command": "set", "level": 15},
        ]:
            with self.assertRaises(HomeAssistantError):
                await soundbar.audio(self.run, command)
        self.run.hass.states.get.return_value.state = "unavailable"
        with self.assertRaises(HomeAssistantError):
            await soundbar.audio(self.run, {"command": "up"})
        self.run.hass.states.get.return_value.state = "off"
        self.permitted.return_value = False
        with self.assertRaises(HomeAssistantError):
            await soundbar.audio(self.run, {"command": "mute"})
        self.run.send.assert_not_awaited()
        self.assertFalse(self.run.rt.audio_busy)

    async def test_recheck_route_during_burst(self):
        self.run.send.side_effect = lambda *args, **kwargs: self.system["maps"].pop(
            "up"
        )
        with self.assertRaises(HomeAssistantError):
            await soundbar.audio(self.run, {"command": "up", "steps": 3})
        self.run.send.assert_awaited_once()
        self.assertFalse(self.run.rt.audio_busy)

    async def test_player_volume_and_button_mute(self):
        player = "media_player.demo_speaker"
        self.system["maps"].update(up={"target": player}, down={"target": player})
        state = self.run.hass.states.get.return_value
        state.state = "on"
        state.attributes = {"supported_features": int(audio.Feature.VOLUME_SET)}
        with self.assertRaises(HomeAssistantError):
            await soundbar.audio(self.run, {"command": "set", "level": 20})
        state.attributes["volume_level"] = 0.4
        await soundbar.audio(self.run, {"command": "set", "level": 20})
        self.run.send.assert_awaited_once_with(
            player, "media_player.volume_set", volume_level=0.2
        )
        await soundbar.audio(self.run, {"command": "mute"})
        self.run.send.assert_awaited_with("button.demo_silence", "button.press")

    async def test_private_projection_and_explicit_test(self):
        published = json.dumps(audio.projection(self.run.access, self.av))
        self.assertNotIn("louder", published)
        self.assertNotIn("sender", published)
        self.permitted.return_value = False
        self.assertIsNone(audio.projection(self.run.access, self.av))
        with self.assertRaises(HomeAssistantError):
            await audio.test_action(
                self.run.rt, SimpleNamespace(is_admin=False, is_active=True), {}
            )
        self.run.send.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
