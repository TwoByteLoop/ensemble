"""Replay the fourteen Discovery 3.9 review cases through the installed implementation.

test_discovery_cases.txt contains synthetic inputs from the source lab (profiles,
room assignments and typed catalog fixtures), never a household export. Run with
--dump to supply this exact backend's output and browse pages to the browser tests.
"""

import asyncio
import json
import logging
import sys
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch

import aiohttp
import ifaddr
import test_b5_equipment_ha as lab
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_USER

from custom_components.ensemble import scene_discovery as discover

CASES = json.loads(Path(__file__).with_suffix(".txt").read_bytes())
FIRST = "media_player.item_0"


def run(
    rows,
    *,
    areas=("room",),
    include=(),
    ignore=(),
    check=False,
    home="demo",
    user="admin",
):
    """Use HA's effective area lookup and Ensemble's real permission evaluator."""
    devices, entities, states, denied = {}, {}, {}, set()
    for eid, row in rows.items():
        attrs = row["attrs"]
        if dev := row.get("device"):
            devices[dev] = NS(
                id=dev,
                name=dev,
                name_by_user=None,
                disabled_by=None,
                manufacturer=row.get("manufacturer"),
                model=row.get("model"),
                model_id=row.get("model_id"),
                area_id=row.get("room"),
                connections=row.get("connections", []),
                labels=set(),
            )
        entities[eid] = NS(
            id=row.get("identity", eid),
            entity_id=eid,
            domain=eid.partition(".")[0],
            platform=row["platform"],
            device_class=None,
            original_device_class=attrs.get("device_class"),
            area_id=row.get("area"),
            device_id=row.get("device"),
            name=None,
            original_name=attrs["friendly_name"],
            icon=None,
            original_icon=None,
            disabled=row.get("disabled", False),
            hidden_by=row.get("hidden"),
            labels=set(),
            entity_category=None,
        )
        if row.get("denied"):
            denied.add(eid)
        if "state" in row:
            states[eid] = NS(state=row["state"], attributes=attrs)
    reads = []

    def read(eid):
        # Fail even if a restricted state was consulted and then filtered out.
        item = rows[eid]
        assert (
            not check
            and eid not in denied
            and not item.get("hidden")
            and not item.get("disabled")
        )
        assert eid not in reads and eid not in ignore
        reads.append(eid)
        return states.get(eid)

    hass = NS(data={}, states=NS(get=read))
    cfg = {"rooms": {"exclude": []}, "access": {}, "navigation": {"swipe_order": []}}
    runtime = NS(
        hass=hass, config=cfg, entry=NS(entry_id=home), revision="demo", closed=False
    )
    caller = NS(
        id=user,
        is_active=True,
        is_admin=True,
        permissions=NS(check_entity=lambda eid, _policy: eid not in denied),
    )
    data = json.dumps(
        {"areas": areas, "include": include, "ignore": ignore, "check": check}
    )
    with (
        patch.object(discover.er, "async_get", return_value=NS(entities=entities)),
        patch.object(discover.dr, "async_get", return_value=NS(async_get=devices.get)),
        patch.object(
            discover.lr,
            "async_get",
            return_value=NS(async_get_label_by_name=lambda _name: None),
        ),
    ):
        result = discover.scan(runtime, caller, data)
    assert set(reads) == (set() if check else set(result["entities"]))
    return result


def replay():
    """Feed the original stimulus through the current implementation on every run."""
    output = {}
    for name, case in CASES.items():
        areas = case["areas"]
        steps = [
            {
                "scan": run(step["rows"], areas=areas),
                "check": run(step["rows"], areas=areas, check=True),
                "pages": step["pages"],
            }
            for step in case["steps"]
        ]
        output[name] = {"steps": steps, "areas": areas}
    return output


if __name__ == "__main__" and sys.argv[1:] == ["--dump"]:
    print(json.dumps(replay()))
    sys.exit(0)


class DiscoveryCases(unittest.TestCase):
    """Assertions on identity, origin and forbidden alternatives for each original case."""

    @classmethod
    def setUpClass(cls):
        cls.data = replay()

    def step(self, name, step=0):
        return self.data[name]["steps"][step]["scan"]["entities"]

    def test_theater(self):
        rows = self.step("theater")
        players = [row for eid, row in rows.items() if eid.startswith("media_player.")]
        self.assertEqual(
            [r["role"] for r in players],
            ["tv", "player", "player", "player", "receiver", "receiver"],
        )
        self.assertEqual([r["physical"] for r in players], [1, 2, 2, 3, 4, 4])
        self.assertEqual([r["endpoint"] for r in players], [1, 2, 2, 3, 4, 5])
        self.assertEqual([r["state"] for r in players[1:3]], ["playing", "off"])
        self.assertEqual(players[1]["remote"], "remote.item_1")

    def test_zones(self):
        rows = self.step("zones")
        main, second, third = [rows[f"media_player.item_{n}"] for n in [2, 3, 4]]
        self.assertEqual(
            [r["area"] for r in (main, second, third)], ["room", "patio", "den"]
        )
        self.assertEqual([r["endpoint"] for r in (main, second, third)], [3, 4, 5])
        self.assertEqual([r["physical"] for r in (main, second, third)], [3, 3, 3])
        self.assertEqual(
            (main["areaSource"], second["areaSource"]), ("device", "entity")
        )
        self.assertEqual(second["inputs"], ["FM", "NET"])
        self.assertEqual(third["state"], "unavailable")
        self.assertNotIn("remote", second)
        self.assertNotIn("video", third)

    def test_mixed(self):
        rows = self.step("mixed")
        tv, receiver = rows[FIRST], rows["media_player.item_1"]
        self.assertEqual((tv["role"], receiver["role"]), ("tv", "receiver"))
        self.assertEqual(tv["physical"], receiver["physical"])
        self.assertNotEqual(tv["endpoint"], receiver["endpoint"])
        self.assertEqual(tv["remote"], "remote.item_0")
        self.assertNotIn("remote", receiver)

    def test_matrix(self):
        rows = self.step("matrix")
        left, right = rows.values()
        self.assertEqual((left["name"], right["name"]), ("North", "South"))
        self.assertEqual(left["physical"], right["physical"])
        self.assertNotEqual(left["endpoint"], right["endpoint"])
        self.assertNotEqual(left["identity"], right["identity"])
        self.assertEqual(left["source"], "Input 1")
        self.assertIn("select_source", right["controls"])
        change = deepcopy(CASES["matrix"]["steps"][0]["rows"])
        change["media_player.item_1"]["attrs"].update(
            source="Input 2", supported_features=0
        )
        left, right = run(change)["entities"].values()
        self.assertEqual((left["source"], right["source"]), ("Input 1", "Input 2"))
        self.assertIn("select_source", left["controls"])
        self.assertEqual(right["controls"], [])

    def test_roku(self):
        row = self.step("roku")[FIRST]
        self.assertEqual(row["role"], "player")
        self.assertEqual(
            [i["name"] for i in row["catalogApps"]], ["Cinema Lab", "News Lab"]
        )
        self.assertIn("browse_media", row["controls"])

    def test_psn(self):
        row = self.step("psn")[FIRST]
        self.assertEqual(row["role"], "console")
        self.assertEqual(row["controls"], [])
        self.assertNotIn("remote", row)

    def test_sat(self):
        row = self.step("sat")[FIRST]
        self.assertEqual(row["role"], "player")
        self.assertEqual(row["channel"], "2.1")
        self.assertEqual(row["inputs"], [])

    def test_project(self):
        row = self.step("project")[FIRST]
        self.assertEqual(row["role"], "projector")
        self.assertEqual(
            row["sources"],
            [{"kind": "input", "name": s} for s in ("RGB 1", "DIGITAL 1")],
        )

    def test_rokutv(self):
        row = self.step("rokutv")[FIRST]
        self.assertEqual(row["role"], "tv")
        self.assertIn("browse_media", row["controls"])
        self.assertEqual(
            [r["name"] for r in row["catalogApps"]], ["Cinema Lab", "News Lab"]
        )
        self.assertEqual(
            [r["name"] for r in row["sources"] if r["kind"] == "input"], ["HDMI 1"]
        )
        self.assertFalse(row["catalogChannels"])
        # Browser checks use this step's returned fixture pages for traversal.
        folders = self.data["rokutv"]["steps"][0]["pages"][FIRST]["root"]["children"]
        self.assertEqual(
            [(r["media_content_type"], r["media_content_id"]) for r in folders[:2]],
            [("apps", ""), ("channels", "")],
        )

    def test_xbox(self):
        row = self.step("xbox")[FIRST]
        self.assertEqual(row["role"], "console")
        self.assertIn("browse_media", row["controls"])
        self.assertEqual(row["catalogApps"], [])
        pages = self.data["xbox"]["steps"][0]["pages"][FIRST]
        self.assertEqual(
            [
                a["media_content_id"]
                for a in pages["root"]["children"]
                if a["can_expand"]
            ],
            ["App", "Game"],
        )

    def test_hidden(self):
        rows = self.step("hidden")
        self.assertEqual(list(rows), [FIRST])
        self.assertEqual(rows[FIRST]["remotes"], [])
        self.assertNotIn("remote", rows[FIRST])

    def test_denied2(self):
        self.assertIn("remote.item_0", self.step("denied2"))
        self.assertEqual(self.step("denied2", 1), {})
        self.assertEqual(self.data["denied2"]["steps"][1]["check"]["entities"], {})

    def test_group(self):
        rows = self.step("group")
        self.assertEqual(rows[FIRST]["members"], [FIRST, "media_player.item_1"])
        self.assertIsNone(rows["media_player.item_2"]["physical"])
        self.assertEqual(rows["media_player.item_2"]["role"], "group")
        change = deepcopy(CASES["group"]["steps"][0]["rows"])
        change[FIRST]["attrs"]["group_members"] = [FIRST]
        self.assertEqual(run(change)["entities"][FIRST]["members"], [FIRST])
        change[FIRST]["attrs"]["group_members"].append("media_player.item_1")
        change["media_player.item_1"]["hidden"] = True
        self.assertEqual(run(change)["entities"][FIRST]["members"], [FIRST])

    def test_onkyo(self):
        row = self.step("onkyo")[FIRST]
        self.assertEqual(
            row["signals"],
            [
                {"kind": key, "value": value, "entity": FIRST}
                for key, value in (
                    ("video_input_port", "HDMI 2"),
                    ("video_output_port", "MAIN"),
                    ("input_resolution", "2160p"),
                    ("input_signal_format", "PCM"),
                )
            ],
        )
        self.assertNotIn("to", row)
        self.assertNotIn("wiring", row)
        self.assertEqual(row["source"], "BD/DVD")


def sample(platform="demo", state="on", name="Player", **attrs):
    return {
        "platform": platform,
        "device": name,
        "room": "room",
        "state": state,
        "attrs": {"friendly_name": name, **attrs},
    }


class Supplemental(unittest.TestCase):
    def test_musiccast_and_generic(self):
        main = sample(
            "yamaha_musiccast", source_list=["HDMI1", "HDMI2", "AirPlay", "NET RADIO"]
        )
        other = dict(
            sample("yamaha_musiccast", name="Zone", source_list=["CD", "AirPlay"]),
            device="Player",
        )
        left, right = run({FIRST: main, "media_player.secondary": other})[
            "entities"
        ].values()
        self.assertEqual((left["role"], right["role"]), ("receiver", "audio"))
        self.assertEqual(left["physical"], right["physical"])
        self.assertNotEqual(left["endpoint"], right["endpoint"])
        self.assertEqual(
            [s["kind"] for s in left["sources"]],
            ["input", "input", "service", "service"],
        )
        generic = sample(
            device_class="tv",
            source_list=["Port", "HDMI 5"],
            source="Port",
            supported_features=2048,
            volume_level=0,
        )
        row = run({FIRST: generic})["entities"][FIRST]
        self.assertEqual(row["integration"], "Name unavailable")
        self.assertEqual(row["role"], "tv")
        self.assertEqual(row["controls"], ["select_source"])
        self.assertEqual(row["feedback"], ["volume_level", "source"])
        self.assertEqual([s["kind"] for s in row["sources"]], ["unknown", "input"])

    def test_roles_and_feedback(self):
        data = {
            FIRST: dict(sample("cast", state="idle"), model_id="Nest Hub"),
            "media_player.other": dict(
                sample("cast", state="off", name="Other"), model="Nest Audio"
            ),
            "media_player.spotify": sample(
                "spotify", name="Library", source_list=["HDMI 1", "Studio"]
            ),
            "media_player.unknown": sample(name="Unknown"),
        }
        smart, speaker, service, unknown = run(data)["entities"].values()
        self.assertEqual(
            [r["role"] for r in (smart, speaker, service, unknown)],
            ["smartDisplay", "speaker", "service", "unknown"],
        )
        self.assertIsNone(service["physical"])
        self.assertEqual(
            [s["kind"] for s in service["sources"]], ["destination", "destination"]
        )
        self.assertIsNone(unknown.get("remote"))

    def test_catalog_evidence(self):
        shows = [f"Demo {n}" for n in range(29)]
        data = {
            FIRST: sample("apple_tv", state="off", source_list=shows),
            "media_player.screen": sample(
                "braviatv",
                name="Screen",
                source_list=["HDMI 1"],
                app_list=[{"name": "Demo", "id": "A1"}, "Another"],
                channel_list=[
                    {"number": "2.1", "channel_name": "One", "id": "c1"},
                    {"number": "2.10", "name": "Ten"},
                ],
            ),
            "media_player.box": sample(
                "androidtv_remote",
                name="Box",
                app_name="Demo",
                app_id="other",
                app_count=12,
                channel_count=4,
            ),
        }
        apple, tv, box = run(data)["entities"].values()
        self.assertEqual([a["value"] for a in apple["catalogApps"]], shows)
        self.assertTrue(
            all("id" not in a and "method" not in a for a in apple["catalogApps"])
        )
        self.assertEqual(apple["apps"], [])
        self.assertEqual([c["number"] for c in tv["catalogChannels"]], ["2.1", "2.10"])
        self.assertEqual([a["name"] for a in tv["catalogApps"]], ["Demo", "Another"])
        self.assertEqual(tv["catalogApps"][0]["id"], "A1")
        self.assertEqual(box["observedApp"]["id"], "other")
        self.assertEqual((box["appCount"], box["channelCount"]), (12, 4))

    def test_power_and_stale_sources(self):
        for state in ["off", "unknown", "unavailable", "standby", "on"]:
            row = run(
                {
                    FIRST: sample(
                        "apple_tv",
                        state=state,
                        source_list=["News"],
                        source="News",
                        app_name="News",
                        restored=state == "on",
                    )
                }
            )["entities"][FIRST]
            self.assertEqual(row["source"], "")
            self.assertNotIn("observedApp", row)
            self.assertEqual(row["catalogApps"][0]["name"], "News")
        no_signal = sample("braviatv", source_list=["HDMI 1"], source="Other")
        self.assertEqual(run({FIRST: no_signal})["entities"][FIRST]["source"], "")

    def test_ignore_rename_and_scope(self):
        data = deepcopy(CASES["theater"]["steps"][0]["rows"])
        row = run(data)["entities"][FIRST]
        removed = run(data, ignore=[row["identity"]])
        self.assertNotIn(FIRST, removed["entities"])
        self.assertNotIn("remote.item_0", removed["entities"])
        self.assertEqual(removed["ignored"][FIRST]["name"], "BRAVIA TV")
        self.assertNotIn("state", removed["ignored"][FIRST])
        self.assertEqual(run(data, areas=[])["entities"], {})
        new_id = "media_player.updated"
        renamed = {new_id: dict(data[FIRST], identity=FIRST, area="outside")}
        after = run(renamed, include=[row["identity"]])["entities"][new_id]
        self.assertEqual(
            (after["identity"], after["device"]), (row["identity"], row["device"])
        )
        replaced = run({FIRST: dict(data[FIRST], device="replacement")})["entities"][
            FIRST
        ]
        self.assertNotEqual(row["device"], replaced["device"])

    def test_remote_and_scope_changes(self):
        data = deepcopy(CASES["mixed"]["steps"][0]["rows"])
        data["remote.item_0"]["state"] = "unavailable"
        row = run(data)["entities"][FIRST]
        self.assertNotIn("remote", row)
        self.assertEqual(row["remoteStatus"], "unavailable")
        data["remote.item_0"]["state"] = "on"
        data["remote.extra"] = dict(data["remote.item_0"])
        self.assertEqual(run(data)["entities"][FIRST]["remoteStatus"], "multiple")
        data["remote.item_0"]["disabled"] = True
        self.assertEqual(run(data)["entities"][FIRST]["remote"], "remote.extra")
        data["remote.extra"]["area"] = "elsewhere"
        self.assertEqual(run(data)["entities"][FIRST]["remotes"], [])

    def test_hidden_player_cannot_donate_a_remote_to_its_sibling(self):
        data = deepcopy(CASES["mixed"]["steps"][0]["rows"])
        for field in ("hidden", "disabled", "denied"):
            with self.subTest(field=field):
                modified = deepcopy(data)
                modified[FIRST][field] = True
                rows = run(modified)["entities"]
                self.assertEqual(list(rows), ["media_player.item_1"])
                self.assertEqual(rows["media_player.item_1"]["remotes"], [])
        filtered = run(data, ignore=[FIRST])
        self.assertNotIn("remote.item_0", filtered["entities"])
        changed = run(data, ignore=["media_player.item_1"])
        self.assertEqual(changed["entities"][FIRST]["remote"], "remote.item_0")

    def test_cast_and_remotes_after_ignoring_one_zone(self):
        secondary = "media_player.second"
        cast = "media_player.interface"
        records = {
            FIRST: dict(
                sample("onkyo", name="Main", device_class="receiver"), device="shared"
            ),
            secondary: dict(
                sample("onkyo", name="Other", device_class="receiver"),
                device="shared",
                area="next",
            ),
            cast: dict(
                sample("cast", name="Cast", state="unavailable"), device="shared"
            ),
            "remote.main": dict(sample("onkyo", name="First"), device="shared"),
            "remote.second": dict(
                sample("onkyo", name="Second"), device="shared", area="next"
            ),
        }
        for ignore in ([], [FIRST], [secondary], [cast]):
            for check in (False, True):
                result = run(
                    records, areas=["room", "next"], ignore=ignore, check=check
                )["entities"]
                self.assertEqual(
                    len(
                        {
                            r["physical"]
                            for e, r in result.items()
                            if e.startswith("media_player.")
                        }
                    ),
                    1,
                )
                if cast not in ignore:
                    self.assertTrue(result[cast]["interfaceOnly"])
                    self.assertIsNone(result[cast]["endpoint"])
                    self.assertFalse(result[cast]["remotes"])
                for eid, remote in (
                    (FIRST, "remote.main"),
                    (secondary, "remote.second"),
                ):
                    if eid in ignore:
                        self.assertNotIn(remote, result)
                    else:
                        self.assertEqual(result[eid]["remotes"], [remote])
                        self.assertIsNotNone(result[eid]["endpoint"])
        standalone = run(
            {FIRST: dict(sample("cast", state="idle"), model="Chromecast Audio")}
        )["entities"][FIRST]
        self.assertEqual(standalone["role"], "audio")
        self.assertFalse(standalone["interfaceOnly"])

    def test_conservative_matching(self):
        ids = [FIRST, "media_player.other", "media_player.third"]

        def count(*items):
            rows = run(dict(zip(ids[: len(items)], items, strict=True)))["entities"]
            return len({r["physical"] for r in rows.values()})

        first = sample("androidtv_remote", name="Office")
        second = sample("cast", name="Office Cast")
        self.assertEqual(count(first, second), 2)
        for item in (first, second):
            item.update(model="Demo model", manufacturer="Example")
        self.assertEqual(count(first, second), 1)
        third = dict(second, device="third")
        self.assertEqual(count(first, second, third), 3)
        first["connections"] = [("mac", "a")]
        second["connections"] = [("mac", "b")]
        self.assertEqual(count(first, second), 2)
        second["connections"] = [("mac", "a")]
        self.assertEqual(count(first, second), 1)
        third["connections"] = [("mac", "a")]
        self.assertEqual(count(first, second, third), 3)

    def test_check_visibility_and_stable_configuration(self):
        data = CASES["theater"]["steps"][0]["rows"]
        full = run(data)
        auth = run(data, check=True)
        for eid, row in auth["entities"].items():
            self.assertNotIn("name", row)
            self.assertNotIn("state", row)
            self.assertEqual(row, {k: full["entities"][eid][k] for k in row})
        self.assertEqual(full["home"], auth["home"])
        self.assertNotEqual(
            auth["owner"], run(data, check=True, user="second")["owner"]
        )
        self.assertNotEqual(auth["home"], run(data, check=True, home="second")["home"])
        for version, expected in (
            ("0.14.0b6", True),
            ("0.14.0b10", True),
            ("0.14.0", False),
            ("0.14.0rc1", False),
            ("unknown", False),
            ("0.15.0b1", False),
        ):
            with patch.object(discover, "VERSION", version):
                self.assertIs(run({}, check=True)["diagnostics"], expected)
        for invalid in (
            "[]",
            "{",
            "null",
            '{"include":1}',
            '{"areas":[null]}',
            '{"areas":[""]}',
            '{"check":1}',
            '{"extra":true}',
        ):
            with self.assertRaisesRegex(ValueError, "Check the discovery"):
                discover.parse(invalid)


async def authenticated(hass):
    """Real registration, auth and HTTP requests in a disposable HA instance."""
    owner = await hass.auth.async_create_user("Admin", group_ids=[GROUP_ID_ADMIN])
    user = await hass.auth.async_create_user("Household", group_ids=[GROUP_ID_USER])
    runtime, tv, player, _, _ = lab.fixture(hass)
    runtime.entry = NS(entry_id="test")
    operations = []

    async def monitor(call):
        operations.append(call.service)

    for name in (
        "turn_on",
        "turn_off",
        "select_source",
        "play_media",
        "volume_set",
        "browse_media",
    ):
        hass.services.async_register("media_player", name, monitor)
    url = lab.BASE + "/api/ensemble/profile/studio-discover"
    async with aiohttp.ClientSession() as session:
        for who in (user, owner):
            token = await hass.auth.async_create_refresh_token(
                who, client_id=lab.BASE + "/"
            )
            headers = {
                "Authorization": "Bearer " + hass.auth.async_create_access_token(token)
            }
            data = {"areas": [], "include": [tv, player]}
            async with session.post(url, headers=headers, json=data) as response:
                if not who.is_admin:
                    assert response.status == 403
                    continue
                assert response.status == 200, response.status
                assert response.headers["Cache-Control"] == "private, no-store"
                result = await response.json()
                assert set(result["entities"]) == {tv, player}
                assert result["entities"][player]["catalogApps"][0]["name"] == "Demo"
                assert result["entities"][tv]["source"] == "HDMI 1"
            runtime.config["rooms"]["exclude"] = [tv]
            async with session.post(
                url, headers=headers, json={**data, "check": True}
            ) as response:
                checked = await response.json()
                assert list(checked["entities"]) == [player]
                assert "catalogApps" not in checked["entities"][player]
            async with session.post(
                url, headers=headers, json={"areas": "all"}
            ) as response:
                assert response.status == 400
    assert not operations


class Authenticated(unittest.TestCase):
    def test_http(self):
        adapters = [ifaddr.Adapter("lo", "lo", [ifaddr.IP("127.0.0.1", 8, "lo")], 1)]
        with (
            tempfile.TemporaryDirectory() as temp,
            patch.object(ifaddr, "get_adapters", return_value=adapters),
            patch.object(lab, "verify", authenticated),
            patch.object(lab, "PORT", 19638),
            patch.object(lab, "BASE", "http://127.0.0.1:19638"),
        ):
            asyncio.run(lab.run(temp))


if __name__ == "__main__":
    logging.basicConfig(level=logging.ERROR)
    unittest.main(verbosity=2)
