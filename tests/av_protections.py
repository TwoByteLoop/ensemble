"""Isolated AV safeguards against lost commands and superseded UI consent."""

import unittest

import profiles
from homeassistant.exceptions import HomeAssistantError

from custom_components.ensemble import services

av = profiles.av


class Safeguards(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.run_av = profiles.Receiver()
        r = self.run_av
        r.setUp()
        self.a = a = r.endpoint
        r.state = "on"
        r.source = a["ports"]["apple"]
        self.states = {
            a["apple"]: "playing",
            a["google"]: "off",
            a["appleRemote"]: "on",
            a["googleRemote"]: "off",
        }
        read = r.read

        def feedback(eid, attr=None):
            if eid == a["tv"] or attr:
                return read(eid, attr)
            return self.states.get(eid, "off")

        r.read = feedback

    async def test_offline_keys_rejected_before_dispatch(self):
        r, a = self.run_av, self.a
        self.states[a["appleRemote"]] = "unavailable"
        with self.assertRaises(HomeAssistantError):
            await av.remote(r, {"player": "apple", "command": "ok"})
        self.assertFalse(r.commands)

    async def test_offline_equipment_rejected(self):
        r, a = self.run_av, self.a
        self.states[a["appleRemote"]] = "unknown"
        with self.assertRaises(HomeAssistantError):
            await av.equipment(r, {"player": "apple", "command": "sleep"})
        self.assertFalse(r.commands)

    def test_unavailable_route_is_not_eligible(self):
        r, a = self.run_av, self.a
        self.states[a["appleRemote"]] = "unavailable"
        result = av.capabilities(a, r.profile["catalog"], r.access, r.read)
        self.assertNotIn("apple", result["destinations"]["youtube"])
        self.assertNotIn("apple", result["commands"])

    async def test_stale_ui_consent_does_not_interrupt(self):
        r = self.run_av
        with self.assertRaises(HomeAssistantError):
            await av.execute(r, "apple", confirm_game=True, expected_source="google")
        self.assertFalse(r.commands)

    async def test_unknown_source_rejects_stale_idle_click(self):
        r = self.run_av
        r.source = "Unmapped"
        with self.assertRaises(HomeAssistantError):
            await av.execute(r, "apple", expected_source="@idle")
        self.assertFalse(r.commands)

    async def test_automations_without_origin_are_compatible(self):
        r = self.run_av
        await av.execute(r, "apple")
        self.assertEqual(r.rt.selected["test"], "apple")

    def test_optional_service_precondition_accepts_source_keys(self):
        for action in ("start_activity", "power_off"):
            schema = services.v.Schema(services.SCHEMAS[action])
            payload = {"room": "test"}
            if action == "start_activity":
                payload["activity"] = "apple"
            self.assertNotIn("expected_source", schema(payload))
            for key in ("apple", "@idle", "@unmapped"):
                self.assertEqual(
                    schema(dict(payload, expected_source=key))["expected_source"], key
                )

    async def test_reviewed_unmapped_input_switches_to_named_target(self):
        r = self.run_av
        r.source = "Unmapped"
        await av.execute(r, "apple", expected_source="@unmapped")
        self.assertEqual(r.source, self.a["ports"]["apple"])
        self.assertEqual(r.rt.selected["test"], "apple")

    async def test_inferred_standby_is_not_observed_shutdown(self):
        r = self.run_av
        r.endpoint["standbyOnDisconnect"] = True
        self.states[self.a["apple"]] = "off"
        with self.assertRaisesRegex(HomeAssistantError, "Power off unconfirmed"):
            await av.execute(r, "off", expected_source="apple")

    async def test_stale_off_is_rejected_before_any_commands(self):
        r = self.run_av
        with self.assertRaises(HomeAssistantError):
            await av.execute(r, "off", expected_source="google")
        self.assertFalse(r.commands)

    async def test_game_confirmation_cannot_follow_new_game(self):
        r = self.run_av
        r.source = r.endpoint["ports"]["arcade"]
        with self.assertRaises(HomeAssistantError):
            await av.execute(r, "apple", confirm_game=True, expected_source="apple")
        self.assertFalse(r.commands)


if __name__ == "__main__":
    unittest.main(verbosity=2)
