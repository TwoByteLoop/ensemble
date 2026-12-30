"""Authenticated HA WebSocket tests with local service doubles and an isolated registry."""

import asyncio
import logging
import sys
import tempfile
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import aiohttp
import ifaddr
from homeassistant import bootstrap, config_entries, core, loader
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_USER
from homeassistant.components.media_player.const import (
    MediaPlayerEntityFeature as Feature,
)
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from custom_components.ensemble import equipment_observation
from custom_components.ensemble.const import DOMAIN

PORT = 19637
BASE = f"http://127.0.0.1:{PORT}"


@asynccontextmanager
async def connect(hass, user):
    """Generate a credential only for this local HA instance and this test user."""
    token = await hass.auth.async_create_refresh_token(user, client_id=BASE + "/")
    async with (
        aiohttp.ClientSession() as session,
        session.ws_connect(BASE + "/api/websocket") as socket,
    ):
        assert (await socket.receive_json())["type"] == "auth_required"
        await socket.send_json(
            {"type": "auth", "access_token": hass.auth.async_create_access_token(token)}
        )
        assert (await socket.receive_json())["type"] == "auth_ok"
        counter = 0

        async def request(action, *, success=True, **fields):
            nonlocal counter
            counter += 1
            await socket.send_json({"id": counter, "action": action, **fields})
            response = await socket.receive_json(timeout=10)
            assert response["id"] == counter and response["success"] is success, (
                response
            )
            return response.get("result")

        yield request


def fixture(hass):
    """Register real media and remote entities, with no external integration setup."""
    registry = er.async_get(hass)

    def device(domain, platform, name, state, **attrs):
        eid = registry.async_get_or_create(
            domain, platform, name, suggested_object_id=name
        ).entity_id
        hass.states.async_set(eid, state, attrs)
        return eid

    tv = device(
        "media_player",
        "samsungtv",
        "demo_screen",
        "idle",
        source="HDMI 1",
        source_list=["HDMI 1", "HDMI 2"],
    )
    player = device(
        "media_player",
        "apple_tv",
        "demo_player",
        "idle",
        source_list=["Demo"],
        supported_features=int(Feature.SELECT_SOURCE | Feature.PLAY),
    )
    remote = device("remote", "apple_tv", "demo_remote", "on")
    other = device(
        "media_player",
        "samsungtv",
        "demo_second",
        "on",
        source="TV",
        source_list=["HDMI 1", "TV"],
    )
    table = {
        tv: {"kind": "display", "output": tv},
        player: {
            "kind": "player",
            "to": tv,
            "input": "HDMI 1",
            "remote": remote,
            "apps": [
                {"id": "demo", "name": "Demo", "method": "source", "value": "Demo"}
            ],
        },
    }
    page = {
        "area": "demo",
        "entertainment": {
            "systems": [{"id": tv, "sources": [player], "apps": ["demo"]}]
        },
    }
    cfg = {
        "equipment": table,
        "scenes": {"one": page},
        "navigation": {"swipe_order": ["one"]},
        "rooms": {"exclude": []},
        "access": {"users": {}, "default": "household", "roles": {"household": {}}},
    }
    runtime = SimpleNamespace(
        config=cfg,
        hass=hass,
        revision="1",
        closed=False,
        running=set(),
        history=deque(),
        observations={},
        profile_lock=asyncio.Lock(),
        audio_busy=set(),
        equipment_busy=set(),
        equipment_approvals={},
        changed=lambda: None,
    )
    hass.data[DOMAIN] = runtime
    return runtime, tv, player, remote, other


async def verify(hass):
    """Exercise the installed websocket handlers, normal HA permissions and event bus."""
    # HA grants ownership to the first account, regardless of its group.
    owner = await hass.auth.async_create_user("Admin", group_ids=[GROUP_ID_ADMIN])
    user = await hass.auth.async_create_user("Standard", group_ids=[GROUP_ID_USER])
    assert owner.is_admin and not user.is_admin
    runtime, tv, player, remote, other = fixture(hass)
    calls = []

    async def record(call):
        calls.append(call)

    hass.services.async_register("media_player", "select_source", record)
    hass.services.async_register("remote", "send_command", record)
    target = {"type": "ensemble/equipment", "page": "one", "system": tv}
    watch = {"type": "ensemble/observation", "source": player, "target": other}
    try:
        async with connect(hass, user) as standard, connect(hass, owner) as admin:
            row = (await standard("list", **target))["systems"][0]
            assert row["current"] == player and {"up", "play"} <= set(row["keys"])
            assert (await standard("app", value="demo", **target))["source"] == player
            await standard("key", source=player, value="ok", **target)
            assert [call.data["entity_id"] for call in calls] == [player, remote]
            assert all(call.context.user_id == user.id for call in calls)
            print(
                "PASS standard HA account, active source, launch, keys and caller context"
            )
            runtime.config["rooms"]["exclude"] = [remote]
            await standard("key", source=player, value="ok", success=False, **target)
            await standard("start", success=False, **watch)
            await standard("app", value="demo", test={}, success=False, **target)
            assert not runtime.observations and len(calls) == 2
            assert (await admin("start", **watch))["active"]
            hass.states.async_set(player, "playing")
            hass.states.async_set(
                other, "on", {"source": "HDMI 1", "source_list": ["HDMI 1", "TV"]}
            )
            await hass.async_block_till_done()
            observed = await admin("read", **watch)
            assert observed["suggestion"] == "HDMI 1" and not observed["active"]
            await admin("stop", **watch)
            assert not runtime.observations and len(calls) == 2
            print(
                "PASS revoked device access, admin boundaries and passive input discovery without dispatch"
            )
    finally:
        equipment_observation.prune(runtime, close=True)


async def run(folder):
    """Boot a fresh, loopback-only HA instance. Never use the installed household profile."""
    hass = core.HomeAssistant(folder)
    loader.async_setup(hass)
    hass.config.skip_pip = True
    config = {
        "homeassistant": {
            "name": "Local Lab",
            "latitude": 0,
            "longitude": 0,
            "elevation": 0,
            "time_zone": "UTC",
            "unit_system": "metric",
            "country": "US",
        },
        "http": {"server_host": "127.0.0.1", "server_port": PORT},
        "frontend": {},
        "config": {},
    }
    try:
        hass.config_entries = config_entries.ConfigEntries(hass, config)
        assert await bootstrap.async_load_base_functionality(hass)
        for dep in bootstrap.CORE_INTEGRATIONS:
            assert await async_setup_component(hass, dep, config)
        await bootstrap.async_process_ha_core_config(hass, config["homeassistant"])
        for dep in ("network", "frontend"):
            assert await async_setup_component(hass, dep, config)
        from custom_components import ensemble

        assert await ensemble.async_setup(hass, config)
        await hass.async_start()
        await verify(hass)
    finally:
        await hass.async_stop(force=True)


if __name__ == "__main__":
    logging.basicConfig(level=logging.ERROR)
    adapters = [ifaddr.Adapter("lo", "lo", [ifaddr.IP("127.0.0.1", 8, "lo")], 1)]
    with (
        tempfile.TemporaryDirectory() as temp,
        patch.object(ifaddr, "get_adapters", return_value=adapters),
    ):
        asyncio.run(run(temp))
