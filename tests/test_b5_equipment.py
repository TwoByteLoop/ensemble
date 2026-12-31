"""Real profile transactions and synthetic HA states for shared entertainment."""

import asyncio
import sys
import unittest
from collections import deque
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from homeassistant.components.media_player.const import (
    MediaPlayerEntityFeature as Feature,
)
from homeassistant.exceptions import HomeAssistantError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from custom_components.ensemble import (
    audio_systems,
    equipment,
    profile_files,
    studio,
)
from custom_components.ensemble import equipment_commands as commands
from custom_components.ensemble import equipment_discovery as discovery
from custom_components.ensemble import equipment_view as view
from custom_components.ensemble import profile_api as api

TV = "media_player.demo_tv"
RECEIVER = "media_player.demo_receiver"
PLAYER = "media_player.demo_player"
REMOTE = "remote.demo_player"
TABLE = {
    TV: {
        "kind": "display",
        "output": RECEIVER,
        "returnInput": "TV",
        "tuner": "Live TV",
        "channels": [
            {"number": n, "name": "Demo channel", "method": "channel", "value": n}
            for n in ("5.1", "5.10")
        ],
    },
    RECEIVER: {
        "kind": "receiver",
        "to": TV,
        "input": "HDMI 2",
        "switching": True,
        "purpose": "both",
    },
    PLAYER: {
        "kind": "player",
        "to": RECEIVER,
        "input": "Stream",
        "remote": REMOTE,
        "apps": [
            {"name": "Example", "id": "example", "method": "source", "value": "Example"}
        ],
    },
}
REF = {
    "id": TV,
    "sources": [PLAYER],
    "apps": ["example"],
    "channels": ["5.10", "5.1"],
    "pins": ["5.10"],
    "live": True,
    "startChannel": "5.1",
}
RECORD = {"systems": [REF], "default": TV}


class Profiles(unittest.TestCase):
    def test_removed_player_never_redirects_a_favorite(self):
        alternate = "media_player.demo_alternate"
        table = deepcopy(TABLE)
        table[alternate] = {**table[PLAYER], "input": "Spare"}
        ref = dict(REF, preferred=PLAYER, sources=[PLAYER, alternate])
        self.assertEqual(equipment.resolve(ref, table, "example")[0], PLAYER)
        del table[PLAYER]
        self.assertEqual(equipment.resolve(ref, table, "example"), (None, None))
        ref["overrides"] = {"example": alternate}
        self.assertEqual(equipment.resolve(ref, table, "example")[0], alternate)

    def test_two_scenes_share_inputs_but_keep_preferences(self):
        with TemporaryDirectory() as temp:
            root = Path(temp) / "profile"
            backup = Path(temp) / "backups"
            api.initialize(root)
            scan = {
                "areas": {"a": "A", "b": "B"},
                "revision": "1",
                "entities": {k: {"reason": ""} for k in (*TABLE, REMOTE)},
            }

            def apply(payload, expected):
                prior = studio.load(root)
                payload.update(digest=prior["digest"], revision="1")
                archive, changes = studio.stage(root, payload, scan)
                self.assertEqual(changes, expected)
                args = (root, backup, archive, "", "1")
                review = api.inspect_profile(*args)
                self.assertEqual(studio.load(root), prior)
                api.inspect_profile(*args, token=review["token"])
                api.finish(root, False)
                return studio.load(root)

            raw = apply(
                {"equipment_only": True, "equipment": TABLE, "scenes": {"ignored": {}}},
                [],
            )
            self.assertFalse(raw["scenes"])
            scenes = {
                k: {
                    "title": k.upper(),
                    "areas": [k],
                    "background": raw["photos"][0],
                    "icon": "house",
                    "controls": [],
                    "sensors": {},
                    "entertainment": deepcopy(RECORD),
                }
                for k in ("a", "b")
            }
            scenes["b"]["entertainment"]["systems"][0]["apps"] = []
            apply({"scenes": scenes, "order": ["a", "b"], "home": "a"}, ["a", "b"])
            prior = profile_files.snapshot(root)
            new = deepcopy(TABLE)
            new[PLAYER]["input"] = "Game"
            raw = apply({"equipment_only": True, "equipment": new}, ["a", "b"])
            self.assertEqual(raw["scenes"], scenes)
            self.assertEqual(raw["common"]["equipment"], new)
            after = profile_files.snapshot(root)
            self.assertEqual(
                [k for k, v in after.items() if v != prior[k]], ["config/common.yaml"]
            )
            with self.assertRaises(ValueError):
                studio.stage(
                    root,
                    {
                        "digest": "old",
                        "revision": "1",
                        "equipment_only": True,
                        "equipment": TABLE,
                    },
                    scan,
                )
            self.assertEqual(profile_files.snapshot(root), after)

    def test_conflicts_cycles_and_disconnected_routes(self):
        equipment.gear(TABLE)
        self.assertEqual(
            equipment.path(TABLE, PLAYER, TV), [(RECEIVER, "Stream"), (TV, "HDMI 2")]
        )
        base = deepcopy(TABLE)
        base[PLAYER].update(to=TV, input="hdmi02")
        with self.assertRaises(ValueError):
            equipment.gear(base)
        base[PLAYER].update(to=RECEIVER, input="")
        self.assertIsNone(equipment.path(base, PLAYER, TV))
        self.assertIsNone(equipment.resolve(REF, base, "example")[0])
        base[RECEIVER].update(to=PLAYER)
        base[PLAYER].update(kind="receiver")
        with self.assertRaises(ValueError):
            equipment.gear(base)

    def test_no_fallback_when_an_explicit_choice_is_missing(self):
        with_native = deepcopy(TABLE)
        with_native[TV]["apps"] = TABLE[PLAYER]["apps"]
        ref = {**REF, "native": True}
        self.assertIsNone(equipment.resolve(ref, with_native, "example")[0])
        ref.update(preferred=TV)
        self.assertEqual(equipment.resolve(ref, with_native, "example")[0], TV)
        ref["overrides"] = {"example": PLAYER}
        self.assertEqual(equipment.resolve(ref, with_native, "example")[0], PLAYER)
        del with_native[PLAYER]
        self.assertIsNone(equipment.resolve(ref, with_native, "example")[0])

    def test_discovery_is_read_only_and_never_guesses_by_room(self):
        channels = discovery.channels(
            {"channel_list": ["5.1", "5.10", 5.1, "wrong", None]}
        )
        self.assertEqual([s["number"] for s in channels], ["5.1", "5.10"])
        self.assertFalse(discovery.reported_apps("apple_tv", {}, ["HDMI 1", "Live TV"]))
        rows = {
            k: {"equipment": "same", "reason": ""}
            for k in (PLAYER, REMOTE, "remote.demo_second")
        }
        discovery.remotes(rows)
        self.assertNotIn("remote", rows[PLAYER])
        rows["remote.demo_second"]["reason"] = "Offline"
        discovery.remotes(rows)
        self.assertEqual(rows[PLAYER]["remote"], REMOTE)

    def test_model_number_is_available_without_device_identifiers(self):
        entity = SimpleNamespace(domain="media_player", platform="braviatv")
        device = SimpleNamespace(
            manufacturer="Example",
            model=None,
            model_id="Model 7",
            serial_number="private",
        )
        for reason in ("", "Offline", "Hidden", "No control permission"):
            row = {"kind": "tv", "reason": reason}
            discovery.properties(entity, device, None, row)
            self.assertEqual(
                row["model_id"], "Model 7" if reason in ("", "Offline") else ""
            )
            self.assertNotIn("private", str(row))
        device.model = "Series A"
        row = {"kind": "tv", "reason": ""}
        discovery.properties(entity, device, None, row)
        self.assertEqual((row["model"], row["model_id"]), ("Series A", "Model 7"))
        discovery.properties(entity, None, None, row)
        self.assertEqual((row["model"], row["model_id"]), ("", ""))

    def test_identity_and_privilege_checks(self):
        with self.assertRaises(ValueError):
            equipment.updated(TABLE, {}, {"entities": {}}, {})
        old = deepcopy(TABLE)
        old[TV]["identity"] = "a" * 64
        new = deepcopy(old)
        new[TV]["name"] = "New name"
        with self.assertRaises(ValueError):
            equipment.updated(
                new, old, {"entities": {TV: {"reason": "", "identity": "b" * 64}}}, {}
            )
        new[TV]["services"] = {"action": "arbitrary"}
        with self.assertRaises(ValueError):
            equipment.gear(new)

    def test_auxiliary_bindings_survive_replacement_and_allow_removal(self):
        entries = {
            k: SimpleNamespace(id=k)
            for k in (
                *TABLE,
                REMOTE,
                "script.demo_app",
                "button.demo_select",
                "media_player.demo_sound",
            )
        }
        scan = {
            "entities": {
                k: {"reason": "", "identity": equipment.identity(v)}
                for k, v in entries.items()
            }
        }
        new = deepcopy(TABLE)
        new[PLAYER]["controls"] = {"ok": {"target": "button.demo_select"}}
        new[PLAYER]["apps"][0].update(method="script", value="script.demo_app")
        new[TV]["volume"] = "media_player.demo_sound"
        table = equipment.updated(new, {}, scan, {})
        equipment.gear(table)
        with (
            patch.object(audio_systems, "permitted", return_value=True),
            patch.object(view.er, "async_get") as registry,
        ):
            registry.return_value.async_get.side_effect = entries.get
            for key in (
                REMOTE,
                "button.demo_select",
                "script.demo_app",
                "media_player.demo_sound",
            ):
                self.assertTrue(view.allowed(Mock(), table, key))
                entries[key].id = "replacement"
                self.assertFalse(view.allowed(Mock(), table, key))
        scan["entities"][REMOTE]["identity"] = equipment.identity(entries[REMOTE])
        changed = deepcopy(table)
        changed[PLAYER]["name"] = "Changed"
        changed[PLAYER].pop("bindings")
        with self.assertRaises(ValueError):
            equipment.updated(changed, table, scan, {})
        del scan["entities"][PLAYER]
        detached = deepcopy(table)
        del detached[PLAYER]["to"], detached[PLAYER]["input"]
        result = equipment.updated(detached, table, scan, {})
        self.assertIsNone(equipment.path(result, PLAYER, TV))
        self.assertEqual(result[PLAYER]["identity"], table[PLAYER]["identity"])


class Commands(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        def state(source, sources):
            return SimpleNamespace(
                state="idle",
                attributes={
                    "source": source,
                    "source_list": sources,
                    "supported_features": int(
                        Feature.SELECT_SOURCE
                        | Feature.VOLUME_SET
                        | Feature.TURN_ON
                        | Feature.PLAY_MEDIA
                        | Feature.PLAY
                    ),
                    "volume_level": 0.25,
                },
            )

        self.states = {
            TV: state("HDMI 2", ["HDMI 2", "Live TV"]),
            RECEIVER: state("Stream", ["Stream", "TV", "Radio"]),
            PLAYER: state("", ["Example"]),
            REMOTE: state("", []),
        }
        self.calls = []

        async def record(domain, service, data, *, blocking, context):
            self.calls.append((domain, service, data))
            self.assertEqual(context.user_id, "demo")
            if service == "select_source":
                self.states[data["entity_id"]].attributes["source"] = data["source"]

        hass = SimpleNamespace(
            states=self.states,
            services=SimpleNamespace(async_call=AsyncMock(side_effect=record)),
        )
        config = {
            "scenes": {"a": {"area": "a", "entertainment": deepcopy(RECORD)}},
            "access": {},
            "navigation": {"swipe_order": ["a"]},
            "equipment": deepcopy(TABLE),
        }
        self.rt = SimpleNamespace(
            hass=hass,
            config=config,
            history=deque(),
            running=set(),
            closed=False,
            revision="1",
            profile_lock=asyncio.Lock(),
            changed=Mock(),
            equipment_approvals={},
            equipment_busy=set(),
            audio_busy=set(),
            previews={},
        )
        self.user = SimpleNamespace(
            id="demo", is_active=True, is_admin=True, permissions=Mock()
        )
        self.user.permissions.check_entity.return_value = True
        self.denied = set()
        self.enterContext(
            patch.object(
                audio_systems,
                "permitted",
                side_effect=lambda access, target: target not in self.denied,
            )
        )
        self.enterContext(patch.object(view, "platform", return_value="apple_tv"))

    async def command(self, action="app", value="example", **kwargs):
        return await commands.execute(
            self.rt,
            self.user,
            {"page": "a", "system": TV, "action": action, "value": value, **kwargs},
        )

    async def test_launch_once_return_remote_and_control_receiver(self):
        result = await self.command()
        self.assertEqual(result["source"], PLAYER)
        self.assertIn("play", result["keys"])
        self.assertEqual(len(self.calls), 1)
        await self.command()
        self.assertEqual(len(self.calls), 1)
        await self.command("key", "ok", source=PLAYER)
        self.assertEqual(self.calls[-1][-1], {"entity_id": REMOTE, "command": "select"})
        await self.command("volume", "down")
        self.assertEqual(
            self.calls[-1][-1], {"entity_id": RECEIVER, "volume_level": 0.23}
        )
        self.assertFalse(self.rt.running or self.rt.equipment_busy)

    async def test_stale_consent_never_interrupts_a_new_game(self):
        self.states[RECEIVER].attributes["source"] = "Game"
        reply = await self.command()
        self.assertEqual(reply["status"], "confirm")
        self.states[RECEIVER].attributes["source"] = "New game"
        with self.assertRaises(HomeAssistantError):
            await self.command(approved=reply["approved"])
        self.states[RECEIVER].attributes["source"] = "Game"
        with self.assertRaises(HomeAssistantError):
            await self.command(approved=reply["approved"])
        self.assertFalse(self.calls)
        await self.command(approved=(await self.command())["approved"])
        self.assertEqual(
            [data["entity_id"] for _, _, data in self.calls], [RECEIVER, PLAYER]
        )

    async def test_unavailable_and_denied_targets(self):
        self.states[RECEIVER].state = "unavailable"
        with self.assertRaises(HomeAssistantError):
            await self.command()
        self.states[RECEIVER].state = "idle"
        self.denied.add(RECEIVER)
        self.assertEqual((await self.command("list"))["systems"][0]["sources"], [])
        with self.assertRaises(HomeAssistantError):
            await self.command()
        self.denied.add(TV)
        self.assertEqual((await self.command("list"))["systems"], [])
        self.assertFalse(self.calls)

    async def test_live_tv_switches_audio_return_and_preserves_digits(self):
        response = await self.command("channel", "5.10")
        self.assertFalse(self.calls)
        await self.command("channel", "5.10", approved=response["approved"])
        self.assertEqual(
            [data.get("source") for _, _, data in self.calls], ["Live TV", "TV", None]
        )
        self.assertEqual(self.calls[-1][-1]["media_content_id"], "5.10")
        with self.assertRaises(HomeAssistantError):
            await self.command("channel", "9.5")

    async def test_starting_channel_is_independent_of_pins(self):
        ref = self.rt.config["scenes"]["a"]["entertainment"]["systems"][0]
        ref["channels"] = ["5.10"]
        with self.assertRaises(HomeAssistantError):
            await self.command("channel", "5.1")
        response = await self.command("channel", "")
        self.assertFalse(self.calls)
        await self.command("channel", "", approved=response["approved"])
        self.assertEqual(self.calls[-1][-1]["media_content_id"], "5.1")

    async def test_preview_requires_matching_owner_and_live_consent(self):
        draft = SimpleNamespace(live=False, owner=self.user.id, view=self.rt)
        self.rt.previews["ticket"] = draft
        with self.assertRaises(HomeAssistantError):
            await self.command(preview="ticket")
        draft.live = True
        draft.owner = "another"
        with self.assertRaises(HomeAssistantError):
            await self.command(preview="ticket")
        self.assertFalse(self.calls)
        draft.owner = self.user.id
        await self.command(preview="ticket")
        self.assertEqual(len(self.calls), 1)

    async def test_audio_only_favorite_does_not_touch_tv(self):
        record = self.rt.config["scenes"]["a"]["entertainment"]
        record.update(systems=[{"id": RECEIVER, "music": ["Radio"]}], default=RECEIVER)
        token = (await self.command("music", "Radio", system=RECEIVER))["approved"]
        await self.command("music", "Radio", system=RECEIVER, approved=token)
        self.assertEqual([arg["entity_id"] for _, _, arg in self.calls], [RECEIVER])


if __name__ == "__main__":
    unittest.main()
