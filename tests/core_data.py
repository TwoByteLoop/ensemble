"""Offline regression cases for evidence, registry and permission boundaries."""

import os
import sys
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch

ROOT = Path(os.environ.get("ENSEMBLE_SOURCE", Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(ROOT))
from custom_components.ensemble import (
    Runtime,
    activity,
    discovery,
    lighting,
    occupancy,
    registry,
    scene_readings,
    websocket,
)

NOW = datetime(2026, 12, 26, tzinfo=UTC)
CUTOFF = NOW - timedelta(hours=48)


def sample(age, value, **attrs):
    """Create a sensor report a chosen number of hours before the fixed test clock."""
    return NS(last_updated=NOW - timedelta(hours=age), state=value, attributes=attrs)


def db(rows):
    """Build a substitute for Recorder using the supplied rows."""

    def query(hass, start, end, ids, **kwargs):
        """Include the value at the left boundary and the subsequent state changes."""
        result = {}
        for source in ids:
            series = rows.get(source, [])
            earlier = [q for q in series if q.last_updated <= start]
            seed = (
                [
                    NS(
                        last_updated=start,
                        state=earlier[-1].state,
                        attributes=earlier[-1].attributes,
                    )
                ]
                if earlier
                else []
            )
            result[source] = seed + [q for q in series if start < q.last_updated < end]
        return result

    return query


class Core(unittest.TestCase):
    """Check that combined readings respect gaps, membership and source selection."""

    def test_scene_names_cannot_cancel_runtime_timers(self):
        """A mood can share its scene name with either background task."""
        rt = NS(closed=False, hass=NS(), timers={})
        with patch("custom_components.ensemble.async_call_later") as schedule:
            # Save each callback separately. Calling its return value cancels it.
            Runtime.changed(rt)
            Runtime.registry_changed(rt, None)
            for scene in ("update", "registry"):
                Runtime.settle(rt, scene, None, 3.1)
            self.assertEqual(len(rt.timers), 4)
            schedule.return_value.assert_not_called()

            # A second change in one room should replace only that room's timer.
            Runtime.settle(rt, "update", None, 3.1)
            schedule.return_value.assert_called_once_with()
            with patch("custom_components.ensemble.lighting.reconcile") as reconcile:
                schedule.call_args.args[2](None)
                reconcile.assert_called_once_with(rt, "update", None)
            self.assertIn("update", rt.timers)
            self.assertIn("registry", rt.timers)
            self.assertEqual(len(rt.timers), 3)

    def query(self, rows, groups=None, direct=()):
        """Run the real history reader with the simulated database and record its requests."""
        with (
            patch(
                "homeassistant.components.recorder.history.get_significant_states",
                side_effect=db(rows),
            ) as read,
            patch(
                "homeassistant.components.recorder.get_instance",
                return_value=NS(keep_days=10),
            ),
        ):
            result = activity.collect(
                NS(), groups or {"target": list(rows)}, CUTOFF, NOW, direct
            )
            self.queries = [call.args[3] for call in read.call_args_list]
            return result

    def test_occupancy_retained_clear_and_member_order(self):
        """Recover a clear time and preserve the configured order of individual sensors."""
        room = "@occupancy/x"
        result = self.query(
            {
                "a": [sample(250, "off"), sample(80, "on"), sample(58, "off")],
                "b": [sample(250, "off"), sample(65, "on"), sample(60, "off")],
                "single": [sample(250, "on"), sample(72, "off")],
            },
            {room: ["b", "a"], "single": ["single"]},
            ["single"],
        )
        self.assertEqual(result["rows"], [])
        self.assertEqual(
            result["latest"][room]["time"], sample(58, "off").last_updated.isoformat()
        )
        self.assertEqual(
            result["latest"]["single"]["time"],
            sample(72, "off").last_updated.isoformat(),
        )
        self.assertEqual(
            result["contributors"][room],
            [
                {"state": "off", "time": sample(age, "off").last_updated.isoformat()}
                for age in (60, 58)
            ],
        )
        self.assertEqual(self.queries, [["a", "b", "single"]] * 2)

    def test_occupancy_coalesces_only_unresolved_members(self):
        """Combine the extra lookups for sensors that still lack a confirmed start."""
        room = "@occupancy/y"
        result = self.query(
            {
                "a": [sample(250, "off"), sample(2, "on")],
                "b": [sample(250, "on"), sample(98, "off")],
                "c": [sample(250, "on"), sample(48, "off")],
            },
            {room: ["a", "b", "c"]},
        )
        self.assertEqual(self.queries, [["a", "b", "c"], ["b", "c"]])
        self.assertEqual(result["rows"], [result["latest"][room]])
        self.assertEqual(result["latest"][room]["state"], "on")
        self.assertEqual(
            [m["time"] for m in result["contributors"][room]],
            [sample(age, "").last_updated.isoformat() for age in (2, 98, 48)],
        )

    def test_occupancy_no_seed_or_gap_times(self):
        """Keep an unknown duration when only a starting value or a gap is available."""
        room = "@occupancy/x"
        for gap in (
            sample(49, "unavailable"),
            sample(49, "off", restored=True),
            sample(49, "unknown"),
        ):
            result = self.query(
                {
                    "a": [sample(250, "off")],
                    "b": [sample(250, "on"), sample(52, "off"), gap, sample(46, "off")],
                },
                {room: ["a", "b"]},
            )
            self.assertEqual(result["latest"], {})
            self.assertEqual(result["rows"], [])
            self.assertEqual(result["contributors"], {room: [None, None]})

    def test_occupancy_retention_boundary_has_no_transition(self):
        """Do not mistake the oldest retained observation for a transition."""
        room = "@occupancy/x"
        for state in ("on", "off"):
            result = self.query(
                {"a": [sample(240, state)], "b": [sample(250, state)]},
                {room: ["a"], "b": ["b"]},
                ["b"],
            )
            self.assertEqual(result["rows"], [])
            self.assertEqual(result["latest"], {})
            self.assertEqual(result["contributors"], {room: [None]})

    def test_occupancy_older_read_failure_keeps_recent_feed(self):
        """Preserve recent events even when a second, older history query fails."""
        room = "@occupancy/x"
        states = {"a": [sample(48, "off"), sample(2, "on")], "b": [sample(48, "off")]}
        with (
            patch(
                "homeassistant.components.recorder.history.get_significant_states",
                side_effect=[states, RuntimeError("history unavailable")],
            ),
            patch(
                "homeassistant.components.recorder.get_instance",
                return_value=NS(keep_days=10),
            ),
            self.assertLogs(activity.__name__, "ERROR"),
        ):
            result = activity.collect(NS(), {room: ["a", "b"]}, CUTOFF, NOW)
        self.assertTrue(result["partial"])
        self.assertEqual(result["rows"], [result["latest"][room]])
        self.assertIsNone(result["contributors"][room][1])

    def test_occupancy_history_scope_matches_direct_snapshot(self):
        """Use the same authorized sensor set for history and the current room view."""
        src = {
            "groups": {"occupancy": ["private", "visible"]},
            "types": {"occupancy": "occupancy"},
            "max_age_hours": 48,
            "labels": {},
            "occupancy_sources": {},
        }
        rt = NS(config={"security": src}, occupancy=NS(groups={}), contacts={})
        access = NS(
            pages=["security"], area=lambda _: True, read=lambda e: e == "visible"
        )
        sec = {}
        websocket.add_security(src, sec, {}, access, rt)
        with patch.object(activity, "Access", return_value=access):
            groups = activity.sources(rt, None)
            self.assertEqual(list(groups), sec["groups"]["occupancy"])
            self.assertEqual(groups, {"visible": ["visible"]})
            self.query(
                {"visible": [sample(240, "on"), sample(70, "off")]},
                groups,
                src["groups"]["occupancy"],
            )
            self.assertEqual(self.queries, [["visible"], ["visible"]])
            access.pages = []
            self.assertEqual(activity.sources(rt, None), {})

    def test_occupancy_restart_continuity_requires_an_active_bridge(self):
        """Require evidence of continuous occupancy across a restart."""
        room = "@occupancy/x"
        for a, b, b_age, expected in [
            ("on", "off", 1, True),
            ("off", "on", 1, False),
            ("off", "on", 1.5, False),
            ("off", "on", 0.5, False),
        ]:
            result = activity.timeline(
                {room: ["a", "b"]},
                {
                    "a": [sample(48, "off"), sample(28, "on"), sample(1, a)],
                    "b": [sample(48, "off"), sample(b_age, b)],
                },
                CUTOFF,
                restarts=[NOW - timedelta(hours=2)],
            )
            self.assertEqual(room in result["latest"], expected)
            self.assertEqual(bool(result["contributors"][room][0]), expected)
            self.assertIsNone(result["contributors"][room][1])
            self.assertEqual(len(result["rows"]), 1)

    def test_occupancy_reject_partial_group_history(self):
        """Prevent a partial sensor history from standing in for a whole room."""
        rt = NS(
            config={"security": {"groups": {}}},
            occupancy=NS(groups={"x": {"sensors": ["a", "b"]}}),
        )
        access = NS(pages=["security"], area=lambda _: True, read=lambda e: e == "a")
        with patch.object(activity, "Access", return_value=access):
            self.assertEqual(activity.sources(rt, None), {})
            access.read = lambda _: True
            self.assertEqual(activity.sources(rt, None), {"@occupancy/x": ["a", "b"]})
            access.area = lambda _: False
            self.assertEqual(activity.sources(rt, None), {})

    def test_occupancy_stale_recorder_cannot_restore_a_live_gap(self):
        """A delayed history response cannot fill a known live gap."""
        room = "@occupancy/x"
        config = {"security": {"occupancy_sources": {"x": {"sensors": ["a"]}}}}
        states = {"a": sample(1, "on")}
        rooms = occupancy.Rooms(NS(states=states), config)
        rt = NS(config=config, occupancy=rooms, contacts={}, changed=lambda: None)
        rooms.update(rt, "a", sample(0, "unavailable"))
        rooms.update(rt, "a", sample(0, "on"))
        result = self.query({"a": [sample(250, "off"), sample(1, "on")]}, {room: ["a"]})
        activity.match_live(rt, result)
        self.assertEqual(result["contributors"][room], [None])
        self.assertNotIn(room, result["latest"])
        self.assertEqual(len(result["rows"]), 1)

    def test_occupancy_keep_verified_clear_after_feed_expiry(self):
        """Keep the confirmed clear time after it leaves the recent timeline."""
        room = "@occupancy/x"
        stamp = (datetime.now(UTC) - timedelta(hours=84)).isoformat()
        rt = NS(
            contacts={
                k: {"state": "off", "time": stamp}
                for k in [room, "a", "door", "removed"]
            },
            favorites={},
            occupancy=NS(groups={"x": {}}),
        )
        config = {
            "security": {"max_age_hours": 48, "groups": {"occupancy": ["a"]}},
            "schema_version": 3,
        }
        Runtime.prune(rt, config, {"a", "door"})
        self.assertEqual(set(rt.contacts), {room, "a"})

    def test_occupancy_direct_gap_suppresses_lagging_recorder(self):
        """An interruption seen live takes precedence over delayed database entries."""
        config = {
            "schema_version": 3,
            "security": {"groups": {"occupancy": ["a"]}, "occupancy_sources": {}},
        }
        hass = NS(states={"a": sample(1, "off")})
        rt = NS(
            closed=False,
            signals={},
            av_keys={},
            config=config,
            occupancy=occupancy.Rooms(hass, config),
            hass=hass,
            contact_keys={"a"},
            contacts={},
            changed=lambda: None,
        )

        def change(value):
            """Pass a simulated reading through the live update path."""
            state = sample(0, value)
            state.last_changed = NOW
            old, hass.states["a"] = hass.states["a"], state
            Runtime.handle(
                rt, NS(data={"entity_id": "a", "old_state": old, "new_state": state})
            )

        change("unavailable")
        change("off")
        result = self.query(
            {"a": [sample(250, "on"), sample(2, "off")]}, {"a": ["a"]}, ["a"]
        )
        activity.match_live(rt, result)
        self.assertEqual(result["latest"], {})
        for visible in (["a"], []):
            sec = {"groups": {"occupancy": visible}}
            rt.occupancy.add_to_snapshot({"pages": {"security": sec}}, None, {})
            self.assertEqual(sec.get("uncertain", {}), {"a": True} if visible else {})
        change("on")
        self.assertNotIn("a", rt.occupancy.uncertain)
        self.assertEqual(rt.contacts["a"]["time"], NOW.isoformat())

    def test_H1_retained_start_outside_feed(self):
        """Use an older confirmed start to measure a current interval."""
        result = self.query(
            {
                "a": [
                    sample(250, "off"),
                    sample(75, "on"),
                    sample(48, "on"),
                    sample(1, "on"),
                ]
            }
        )
        self.assertEqual(result["rows"], [])
        self.assertEqual(
            result["latest"]["target"]["time"],
            sample(75, "on").last_updated.isoformat(),
        )

    def test_H1_gap_not_duration(self):
        """Leave duration unknown when the evidence contains a gap."""
        for gap in [
            sample(52, "unavailable"),
            sample(52, "on", restored=True),
            sample(52, "unknown"),
        ]:
            result = self.query(
                {"a": [sample(250, "off"), sample(75, "on"), gap, sample(1, "on")]}
            )
            self.assertEqual(result["latest"], {})
            self.assertEqual(result["rows"], [])

    def test_H1_seed_is_not_an_event(self):
        """Do not add the initial state at the query boundary to the event feed."""
        self.assertEqual(
            self.query({"a": [sample(250, "on"), sample(4, "on")]})["latest"], {}
        )

    def test_H1_occupancy_handoff_outside_feed(self):
        """Keep the room clock running when another sensor takes over before the feed opens."""
        result = self.query(
            {
                "a": [sample(250, "off"), sample(80, "on"), sample(10, "off")],
                "b": [sample(250, "off"), sample(11, "on")],
            }
        )
        self.assertEqual(result["rows"], [])
        self.assertEqual(
            result["latest"]["target"]["time"],
            sample(80, "on").last_updated.isoformat(),
        )

    def test_H1_resolved_old_transition_not_in_feed(self):
        """Keep the older start time separate from events inside the display window."""
        result = self.query(
            {"a": [sample(250, "off"), sample(75, "on"), sample(3, "off")]}
        )
        self.assertEqual([r["state"] for r in result["rows"]], ["off"])

    def test_H1_keep_last_confirmed_during_active_interval(self):
        """Retain the last confirmed start during a continuing active interval."""
        rt = NS(
            contacts={
                "a": {
                    "state": "on",
                    "time": (datetime.now(UTC) - timedelta(hours=84)).isoformat(),
                }
            },
            favorites={},
            occupancy=NS(groups={}),
        )
        Runtime.prune(
            rt, {"security": {"max_age_hours": 48}, "schema_version": 3}, {"a"}
        )
        self.assertIn("a", rt.contacts)

    def test_H1_restart_changed_state_never_gets_boot_time(self):
        """A changed state during a restart gives no exact transition time."""
        for final in ("on", "off"):
            before = "off" if final == "on" else "on"
            rows = {"a": [sample(53, before), sample(1, final)]}
            response = activity.timeline(
                {"window": ["a"]}, rows, CUTOFF, restarts=[NOW - timedelta(hours=2)]
            )
            self.assertEqual(response["rows"], [])
            self.assertNotIn("window", response["latest"])

    def test_H1_restart_same_observation_keeps_confirmed_start(self):
        """Preserve the earlier start if the observation remains continuous through restart."""
        states = {"a": [sample(53, "off"), sample(30, "on"), sample(1, "on")]}
        result = activity.timeline(
            {"window": ["a"]}, states, CUTOFF, restarts=[NOW - timedelta(hours=2)]
        )
        self.assertEqual(
            result["latest"]["window"]["time"],
            sample(30, "on").last_updated.isoformat(),
        )

    def test_H3_room_handoff_preserves_activity_only(self):
        """Separate the combined room activity from the individual sensor durations."""
        data = {
            "security": {"occupancy_sources": {"x": {"sensors": ["a", "b"]}}},
            "schema_version": 3,
        }
        states = {"a": sample(1, "off"), "b": sample(1, "off")}
        rooms = occupancy.Rooms(NS(states=states), data)
        runtime = NS(contacts={}, config=data, changed=lambda: None)
        for i, (eid, status) in enumerate([("a", "on"), ("b", "on"), ("a", "off")]):
            record = sample(0, status)
            record.last_changed = NOW + timedelta(seconds=i)
            states[eid] = record
            rooms.update(runtime, eid, record)
        self.assertEqual(runtime.contacts["@occupancy/x"]["time"], NOW.isoformat())
        self.assertEqual(rooms.confirmed["b"], (NOW + timedelta(seconds=1)).isoformat())
        self.assertEqual(rooms.state("x"), "on")
        rooms.update(runtime, "b", sample(0, "unavailable"))
        self.assertEqual(rooms.state("x"), "unknown")
        self.assertNotIn("b", rooms.confirmed)

    def test_L1_revoked_during_registry_debounce(self):
        """Respect a changed assignment before the delayed inventory refresh runs."""
        entry = NS(
            domain="light",
            device_id=None,
            entity_category=None,
            disabled=False,
            platform="demo",
            hidden_by=None,
            labels=set(),
        )
        labels = NS(async_get_label_by_name=lambda s: None)
        access = NS(hass=NS(), cfg={"discovery": True, "rooms": {"exclude": []}})
        with (
            patch.object(
                registry.er, "async_get", return_value=NS(async_get=lambda e: entry)
            ),
            patch.object(registry.lr, "async_get", return_value=labels),
            patch.object(registry.er, "async_get_effective_area_id", return_value="x"),
        ):
            target = {"kind": "light", "area": "x"}
            self.assertTrue(registry.Access.current_target(access, "light.a", target))
            entry.hidden_by = "user"
            self.assertFalse(registry.Access.current_target(access, "light.a", target))
            entry.hidden_by = None
            self.assertFalse(
                registry.Access.current_target(
                    access, "light.a", {**target, "area": "y"}
                )
            )

    def test_H3_aggregate_truth(self):
        """Check combinations of occupied, clear and unavailable inputs."""
        for values, expected in [
            (["on", "unknown"], "on"),
            (["unknown", "off"], "unknown"),
            (["off", "off"], "off"),
            ([], "unknown"),
        ]:
            self.assertEqual(occupancy.combine(values), expected)

    def test_H3_contact_subtypes_behind_read_check(self):
        """Expose sensor subtype metadata only for readable contacts."""
        data = {"events": {}}
        sec = {}
        src = {
            "groups": {"smoke": ["a", "b"]},
            "types": {"smoke": "smoke"},
            "labels": {"a": "Smoke", "b": "CO"},
            "locations": {"a": "x", "b": "x"},
            "classes": {"a": "smoke", "b": "carbon_monoxide"},
            "max_age_hours": 48,
        }
        websocket.add_security(
            src,
            sec,
            data,
            NS(read=lambda e: e == "b", area=lambda a: True),
            NS(contacts={}),
        )
        self.assertEqual(sec.get("classes"), {"b": "carbon_monoxide"})

    def test_L1_restored_feedback_is_not_switchable(self):
        """Treat a restored power state as insufficient for control."""
        rt = NS(
            hass=NS(states={"lamp": sample(0, "on", restored=True)}),
            devices={"lamp": {"kind": "light"}},
        )
        self.assertIsNone(lighting.level(rt, "lamp"))

    def test_L1_reject_nonlight_in_group(self):
        """Reject a fan placed in a lighting group before any command."""
        scene = {"lighting": {"fan.a": {"area": "x"}}}
        run = NS(rt=NS(), room="home", access=NS(scene=lambda _: scene))
        with (
            patch.object(
                lighting, "check_target", return_value={"area": "x", "kind": "fan"}
            ),
            self.assertRaises(registry.ServiceValidationError),
        ):
            lighting.checked_group(run, {}, "off")

    def test_A1_room_and_mass_rules(self):
        """Check area selection and the units of airborne particle readings."""
        entities = {}
        states = {}
        for eid, kind, unit in [
            ("sensor.bad", "pm25", "particles/m3"),
            ("sensor.missing", "pm25", ""),
            ("sensor.verified_air_pm_2_5mm_weight_concentration", None, "µg/m³"),
        ]:
            entities[eid] = NS(
                domain="sensor",
                entity_id=eid,
                device_id=None,
                entity_category=None,
                device_class=kind,
                original_device_class=None,
            )
            states[eid] = sample(0, "7.4", unit_of_measurement=unit)
        hass = NS(states=states)
        cfg = {"rooms": {"exclude": []}, "apps": {}, "security": {}}
        area = NS(id="x", name="Room", icon=None, floor_id=None)

        def resolve(hass, rooms, *args, **kwargs):
            """Supply a predictable room reading while isolating discovery logic."""
            rooms["x"]["_resolved_readings"] = {}

        with (
            patch.object(
                discovery.ar,
                "async_get",
                return_value=NS(async_list_areas=lambda: [area]),
            ),
            patch.object(
                discovery.fr, "async_get", return_value=NS(async_list_floors=list)
            ),
            patch.object(discovery.er, "async_get", return_value=NS(entities=entities)),
            patch.object(discovery.dr, "async_get"),
            patch.object(discovery.er, "async_get_effective_area_id", return_value="x"),
            patch.object(scene_readings, "resolve", resolve),
        ):
            discovery.rebuild(hass, cfg, None, lambda *args: False)
        self.assertEqual(
            cfg["apps"]["air"]["Room"]["PM2.5"],
            "sensor.verified_air_pm_2_5mm_weight_concentration",
        )

    def test_A1_wrong_area_preferred_sensor(self):
        """Ignore a preferred source that belongs to another physical area."""
        scene = {"area": "kitchen", "readings": {}}
        entry = NS(
            entity_id="sensor.wrong",
            domain="sensor",
            device_id=None,
            hidden_by=None,
            disabled=False,
            entity_category=None,
            platform="demo",
            device_class="temperature",
        )
        ar = NS(
            async_get_area=lambda _: NS(
                id="kitchen", temperature_entity_id=entry.entity_id
            )
        )
        er = NS(entities={entry.entity_id: entry}, async_get=lambda _: entry)
        with (
            patch.object(scene_readings.ar, "async_get", return_value=ar),
            patch.object(scene_readings.dr, "async_get"),
            patch.object(scene_readings.er, "async_get", return_value=er),
            patch.object(
                scene_readings.lr,
                "async_get",
                return_value=NS(async_get_label_by_name=lambda _: None),
            ),
            patch.object(
                scene_readings.er, "async_get_effective_area_id", return_value="other"
            ),
        ):
            scene_readings.resolve(NS(), {"x": scene})
        self.assertNotIn("temperature", scene["_resolved_readings"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
