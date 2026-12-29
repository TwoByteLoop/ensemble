"""Isolated AV safeguards against lost commands and superseded UI consent."""

import unittest

import test_profiles as profiles
from homeassistant.exceptions import HomeAssistantError

from custom_components.ensemble import services

av = profiles.av


class Safeguards(unittest.IsolatedAsyncioTestCase):
    """Exercise source and power decisions with a simulated television."""

    def setUp(self):
        """Start with the TV on Apple TV and a second player asleep."""
        # Reuse the fake receiver so this suite can change its reported input without touching a
        # TV.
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
            """Return simulated player states and use the receiver for TV details."""
            if eid == a["tv"] or attr:
                return read(eid, attr)
            return self.states.get(eid, "off")

        r.read = feedback

    async def test_offline_keys_rejected_before_dispatch(self):
        """Reject a key press before a disconnected remote receives it."""
        r, a = self.run_av, self.a
        self.states[a["appleRemote"]] = "unavailable"
        with self.assertRaises(HomeAssistantError):
            await av.remote(r, {"player": "apple", "command": "ok"})
        self.assertFalse(r.commands)

    async def test_offline_equipment_rejected(self):
        """Prevent a hardware operation on an unavailable endpoint."""
        r, a = self.run_av, self.a
        self.states[a["appleRemote"]] = "unknown"
        with self.assertRaises(HomeAssistantError):
            await av.equipment(r, {"player": "apple", "command": "sleep"})
        self.assertFalse(r.commands)

    def test_unavailable_route_is_not_eligible(self):
        """Keep a player without a working route out of the available choices."""
        r, a = self.run_av, self.a
        self.states[a["appleRemote"]] = "unavailable"
        result = av.capabilities(a, r.profile["catalog"], r.access, r.read)
        self.assertNotIn("apple", result["destinations"]["youtube"])
        self.assertNotIn("apple", result["commands"])

    async def test_stale_ui_consent_does_not_interrupt(self):
        """Discard a confirmation if the input changed after the prompt opened."""
        r = self.run_av
        with self.assertRaises(HomeAssistantError):
            await av.execute(r, "apple", confirm_game=True, expected_source="google")
        self.assertFalse(r.commands)

    async def test_unknown_source_rejects_stale_idle_click(self):
        """A newly active unidentified input must invalidate an earlier idle choice."""
        r = self.run_av
        r.source = "Unmapped"
        with self.assertRaises(HomeAssistantError):
            await av.execute(r, "apple", expected_source="@idle")
        self.assertFalse(r.commands)

    async def test_automations_without_origin_are_compatible(self):
        """Keep existing automation calls working when they omit the source hint."""
        r = self.run_av
        await av.execute(r, "apple")
        self.assertEqual(r.rt.selected["test"], "apple")

    def test_optional_service_precondition_accepts_source_keys(self):
        """Accept the supported origin identifiers in both action schemas."""
        for action in ("start_activity", "power_off"):
            # Validate the data with the same rules that HA uses when an action is submitted.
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
        """Honor an explicit confirmation for the current unidentified input."""
        r = self.run_av
        r.source = "Unmapped"
        await av.execute(r, "apple", expected_source="@unmapped")
        self.assertEqual(r.source, self.a["ports"]["apple"])
        self.assertEqual(r.rt.selected["test"], "apple")

    async def test_inferred_standby_is_not_observed_shutdown(self):
        """Distinguish possible standby on disconnect from a confirmed power report."""
        r = self.run_av
        r.endpoint["standbyOnDisconnect"] = True
        self.states[self.a["apple"]] = "off"
        with self.assertRaisesRegex(HomeAssistantError, "Power off unconfirmed"):
            await av.execute(r, "off", expected_source="apple")

    async def test_stale_off_is_rejected_before_any_commands(self):
        """Check the active source before sending the first shutdown command."""
        r = self.run_av
        with self.assertRaises(HomeAssistantError):
            await av.execute(r, "off", expected_source="google")
        self.assertFalse(r.commands)

    async def test_game_confirmation_cannot_follow_new_game(self):
        """A confirmation about the previous game cannot authorize a new interruption."""
        r = self.run_av
        r.source = r.endpoint["ports"]["arcade"]
        with self.assertRaises(HomeAssistantError):
            await av.execute(r, "apple", confirm_game=True, expected_source="apple")
        self.assertFalse(r.commands)


if __name__ == "__main__":
    unittest.main(verbosity=2)
