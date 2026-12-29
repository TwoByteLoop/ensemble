"""Exercise the pilot on an isolated, newly installed HA with fictional devices."""

import asyncio
import copy
import json
import shutil
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import test_ha_integration as lab
from aiohttp import web
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_USER
from homeassistant.components.http import KEY_HASS_USER
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er


class Request(dict):
    """Only the two values read by the authenticated handler."""

    @property
    def query(self):
        """Request an isolated first run."""
        return {"mode": "fresh"}


async def exercise(hass, entry, path):
    """A real HA entry starts empty. Exercise the same GET used by the card."""
    from custom_components.ensemble import (
        profile_api,
        profile_files,
        registry,
        rehearsal,
        websocket,
    )

    runtime = entry.runtime_data
    admin = await hass.auth.async_create_user("Owner", group_ids=[GROUP_ID_ADMIN])
    guest = await hass.auth.async_create_user("Guest", group_ids=[GROUP_ID_USER])
    view = profile_api.ProfileView(hass)
    request = Request({KEY_HASS_USER: admin})
    assert runtime.config["starter"]
    assert websocket.snapshot(runtime, registry.Access(runtime, admin))["starter"]
    assert "starter" not in websocket.snapshot(runtime, registry.Access(runtime, guest))
    for method, error, actor in [
        (view.get, web.HTTPForbidden, guest),
        (view.post, web.HTTPForbidden, guest),
        (view.post, web.HTTPNotFound, admin),
    ]:
        try:
            await method(Request({KEY_HASS_USER: actor}), "rehearsal")
        except error:
            continue
        raise AssertionError("Unexpected access to the pilot")
    response = await view.get(request, "rehearsal")
    assert response.status == 200 and "no-store" in response.headers["Cache-Control"]
    assert all(not r["controls"] for r in json.loads(response.body)["rooms"])
    areas = ar.async_get(hass)
    entities = er.async_get(hass)
    room = areas.async_create("Demo Gallery").id

    def add(
        domain, name, *, area=room, platform="lab", attrs=None, state="off", hidden=None
    ):
        item = entities.async_get_or_create(
            domain,
            platform,
            name,
            original_name=name,
            suggested_object_id="demo_" + name,
        )
        entities.async_update_entity(item.entity_id, area_id=area, hidden_by=hidden)
        hass.states.async_set(item.entity_id, state, attrs or {})
        return item.entity_id

    lamp = add("light", "canvas", area=None)
    add("fan", "breeze")
    add("switch", "unapproved")
    add("light", "faded", state="unavailable")
    add(
        "media_player",
        "screen",
        attrs={"device_class": "tv", "source_list": ["unpublished"]},
    )
    add("media_player", "player", platform="apple_tv", attrs={"device_class": "tv"})
    add("sensor", "one", attrs={"device_class": "temperature"})
    add("sensor", "dew point", attrs={"device_class": "temperature"})
    add("sensor", "two", attrs={"device_class": "temperature"})
    member = add("light", "member", hidden=er.RegistryEntryHider.INTEGRATION)
    group = add("light", "pair", platform="group", attrs={"entity_id": [member]})
    blocked = add("light", "concealed", hidden=er.RegistryEntryHider.USER)
    add("light", "invalid", platform="group", attrs={"entity_id": [blocked]})
    first = rehearsal.scan(runtime, admin, "fresh")
    assert first["unassigned"] == ["canvas"]
    target = next(row for row in first["rooms"] if row["area"] == rehearsal._key(room))
    assert target["choices"] == [{"metric": "temperature", "count": 2}]
    assert {c["kind"] for c in target["controls"]} == {"tv", "fan", "light"}
    assert next(c for c in target["controls"] if c["key"] == rehearsal._key(group))[
        "group"
    ]
    assert first["offline"] == [{"area": target["area"], "name": "faded"}]
    text = json.dumps(first)
    for private in [
        member,
        group,
        lamp,
        blocked,
        "unpublished",
        "demo_player",
        "demo_unapproved",
        "demo_invalid",
        "source_list",
    ]:
        assert private not in text
    restricted = SimpleNamespace(
        is_active=True,
        is_admin=True,
        permissions=SimpleNamespace(check_entity=lambda eid, _policy: eid != member),
    )
    limited = rehearsal.scan(runtime, restricted, "fresh")
    assert rehearsal._key(group) not in json.dumps(limited)
    assert not any(c.get("group") for r in limited["rooms"] for c in r["controls"])
    detailed = rehearsal.scan(runtime, restricted, "fresh", details=True)
    assert member not in json.dumps(detailed)
    assert rehearsal._key(group) not in json.dumps(detailed)
    assert detailed["scope"][1] == len(detailed["rooms"])
    entities.async_update_entity(lamp, area_id=room)
    # Make large inventories cheap to generate. HA still resolves the real registry.
    for index in range(10000):
        entities.async_get_or_create("number", "lab", f"parameter_{index}")
    await lab.wait_for_inventory(runtime)
    config = copy.deepcopy(runtime.config)
    devices = copy.deepcopy(runtime.devices)
    before = profile_files.snapshot(profile_api.DATA)
    original = runtime.revision
    start = time.monotonic()
    with patch.object(
        type(hass.services),
        "async_call",
        side_effect=AssertionError("Unexpected service call"),
    ):
        response = await view.get(request, "rehearsal")
        assert response.status == 200
        result = json.loads(response.body)
        assert lamp not in response.text and not result["unassigned"]
        assert rehearsal._key(lamp) in response.text
        assert "no-store" in response.headers["Cache-Control"]
        assert rehearsal.scan(runtime, admin, "fresh") == result
    elapsed = time.monotonic() - start
    assert (
        runtime.revision == original
        and runtime.config == config
        and runtime.devices == devices
    )
    assert profile_files.snapshot(profile_api.DATA) == before
    assert len(response.body) < 10000
    print(
        "PASS fresh install, permissions, preview isolation, recheck and large registry",
        len(response.body),
        "bytes, two scans",
        round(elapsed, 3),
        "s",
    )


if __name__ == "__main__":
    lab.PORT = 18226
    lab.checks = exercise
    with tempfile.TemporaryDirectory() as folder:
        shutil.copytree(
            lab.ROOT / "custom_components",
            Path(folder) / "custom_components",
            ignore=shutil.ignore_patterns("userdata"),
        )
        asyncio.run(lab.lab(folder))
