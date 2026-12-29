"""Run in an isolated Python environment with HA 2026.12.3. All actions are local test doubles."""

import asyncio
import logging
import os
import shutil
import sys
import tempfile
from pathlib import Path

import ifaddr
import yaml
from homeassistant import bootstrap, core, loader
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_USER
from homeassistant.config_entries import SOURCE_USER
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.setup import async_setup_component

# Separate benchmark workers use independent loopback ports and temporary HA homes.
PORT = 18223
frontend_probe = None
setup_probe = None
BROWSER = os.getenv("ENSEMBLE_BROWSER") == "1"
STARTER = os.getenv("ENSEMBLE_STARTER") == "1"
ROOT = Path(__file__).resolve().parents[1]
logging.basicConfig(level=logging.ERROR)
ifaddr.get_adapters = lambda: [
    ifaddr.Adapter("lo", "lo", [ifaddr.IP("127.0.0.1", 8, "lo")], 1)
]


async def wait_for_inventory(runtime):
    """Drain queued registry events and wait for the actual debounced rebuild."""
    try:
        async with asyncio.timeout(5):
            await runtime.hass.async_block_till_done()
            while "registry" in runtime.timers or "update" in runtime.timers:
                await asyncio.sleep(0.01)
    except TimeoutError as exc:
        raise AssertionError("Home Assistant inventory did not settle") from exc


async def lab(path):
    """Start HA in a temporary directory. A second process checks cold-start state."""
    p = Path(path)
    if not (p / "custom_components").exists():
        shutil.copytree(ROOT / "custom_components", p / "custom_components")
        profile = ROOT / "tests/fixtures/indexed"
        if STARTER:
            shutil.rmtree(p / "custom_components/ensemble/userdata", ignore_errors=True)
        elif profile.exists():
            shutil.copytree(profile, p / "custom_components/ensemble/userdata")
    sys.path.insert(0, path)
    hass = core.HomeAssistant(path)
    loader.async_setup(hass)
    hass.config.skip_pip = True
    try:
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
            "frontend": None,
            "config": None,
        }
        config["frontend"] = {}
        config["config"] = {}
        from homeassistant import config_entries

        hass.config_entries = config_entries.ConfigEntries(hass, config)
        await loader.async_get_custom_components(hass)
        assert await bootstrap.async_load_base_functionality(hass)
        for dep in bootstrap.CORE_INTEGRATIONS:
            assert await async_setup_component(hass, dep, config)
        await bootstrap.async_process_ha_core_config(hass, config["homeassistant"])
        if BROWSER:
            config["recorder"] = {}
            bootstrap.recorder.async_initialize_recorder(hass)
            from homeassistant.components.onboarding import (
                STEPS,
                STORAGE_KEY,
                STORAGE_VERSION,
                OnboardingStorage,
            )

            await OnboardingStorage(
                hass, STORAGE_VERSION, STORAGE_KEY, private=True
            ).async_save({"done": STEPS})
            for dep in ["network", "frontend", "labs", "brands", "recorder"]:
                assert await async_setup_component(hass, dep, config)
        else:
            for dep in ["network", "frontend"]:
                assert await async_setup_component(hass, dep, config)
        if len(sys.argv) > 1:
            assert await async_setup_component(hass, "ensemble", config)
            await hass.async_start()
            await hass.async_block_till_done()
            entry = hass.config_entries.async_entries("ensemble")[0]
            assert entry.state.value == "loaded"
            assert (
                entry.runtime_data.contacts["binary_sensor.mock_gate"]["state"] == "off"
            )
            assert not entry.runtime_data.history
            assert entry.runtime_data.favorites["atrium"] == [
                {"name": "Channel test", "number": "7-2"}
            ]
            print("pass cold start, stored favorite and contact, reset history")
            return
        await hass.async_start()
        print("HA started", "frontend" in hass.config.components, flush=True)
        assert "frontend" in hass.config.components
        if setup_probe is not None:
            return await setup_probe(hass, path)
        flow = await hass.config_entries.flow.async_init(
            "ensemble", context={"source": SOURCE_USER}
        )
        assert flow["type"] == FlowResultType.FORM, flow
        if __name__ == "__main__":
            returning = (
                p / "custom_components/ensemble/userdata/config/common.yaml"
            ).is_file()
            assert flow["step_id"] == ("returning" if returning else "user")
            import json as setup_json

            step = setup_json.loads(
                (p / "custom_components/ensemble/translations/en.json").read_bytes()
            )["config"]["step"][flow["step_id"]]
            assert step["title"] == (
                "Welcome back to Ensemble" if returning else "Welcome to Ensemble"
            )
            assert step["submit"] == (
                "Use existing setup" if returning else "Set up Ensemble"
            )
            welcome, info = step["description"].split("\n\n")
            assert ("baton" if returning else "harmony") in welcome
            assert ("preserved" if returning else "administrators") in info
            assert not any(
                t in str(step)
                for t in (
                    "Load userdata/config",
                    "register the card",
                    "Setup & Diagnostics",
                    "Submit",
                )
            )
        farm = await hass.config_entries.flow.async_configure(flow["flow_id"], {})
        print("flow", farm["type"], flush=True)
        entry = farm["result"]
        await hass.async_block_till_done()
        print("State", entry.state, flush=True)
        assert entry.state.value == "loaded"
        if STARTER:
            from custom_components.ensemble import registry, websocket

            rt = entry.runtime_data
            owner = await hass.auth.async_create_user(
                "Owner", group_ids=[GROUP_ID_ADMIN]
            )
            user = await hass.auth.async_create_user(
                "Starter", group_ids=[GROUP_ID_USER]
            )
            snap = websocket.snapshot(rt, registry.Access(rt, user))
            assert not any(
                snap[x] for x in ["pages", "devices", "watch", "order", "weather"]
            )
            assert not snap["controls"]
            assert (
                list(rt.config["scenes"]) == []
                and rt.config["navigation"]["home"] == "apps"
            )
            assert not rt.devices
            print("pass clean admin starter, no user pages, devices or actions")
            # Exercise a real starter-to-household transition and return to the safe starter.
            from homeassistant.components import frontend

            from custom_components.ensemble import profile_api, profile_files

            panels = hass.data[frontend.DATA_PANELS]
            assert panels["ensemble"].sidebar_icon == "mdi:hexagon-multiple"
            assert panels["ensemble"].require_admin
            source = ROOT / "tests/fixtures/indexed"
            if not source.exists():
                source = ROOT / "custom_components/ensemble/userdata"
            payload = profile_files.pack(profile_files.snapshot(source))
            manager = profile_api.ProfileView(hass)
            review = await manager.change(rt, owner, payload, "", None)
            assert len(review["scenes"]) == 4 and not rt.config["scenes"]
            imported = await manager.change(rt, owner, payload, "", review["token"])
            assert len(rt.config["scenes"]) == 4
            assert not panels["ensemble"].require_admin
            assert await hass.config_entries.async_reload(entry.entry_id)
            rt = entry.runtime_data
            assert not panels["ensemble"].require_admin
            old = imported["backup"]
            review = await manager.change(rt, owner, b"", old, None)
            await manager.change(rt, owner, b"", old, review["token"])
            assert not rt.config["scenes"] and not rt.devices
            assert panels["ensemble"].require_admin
            print("pass sidebar access after import, reload and starter restoration")
            # Load an earlier index, then exercise a failed migration and a successful retry.
            shutil.copytree(
                ROOT / "tests/fixtures/starter2",
                p / "custom_components/ensemble/userdata",
                dirs_exist_ok=True,
            )
            index = p / "custom_components/ensemble/userdata/config/index.yaml"
            marker = index.read_bytes().replace(
                b"schema_version: 2", b"schema_version: 1"
            )
            index.write_bytes(marker + b"  marks: true\n")
            revision = rt.revision
            try:
                await rt.reload()
            except ValueError:
                assert rt.error and revision == rt.revision
            else:
                raise AssertionError("Missing artwork settings should block migration")
            index.write_bytes(marker)
            await rt.reload()
            assert not rt.error and rt.history[0]["item"] == "migration"
            assert b"schema_version: 2" in index.read_bytes()
            print(
                "pass starter import, restore, failed schema upgrade, recovery and trace"
            )
            return
        await checks(hass, entry, p)
    finally:
        await hass.async_stop(force=True)


async def checks(hass, entry, p):
    """Exercise real services with simulated endpoints and two distinct HA accounts."""
    import json

    import aiohttp
    from homeassistant.exceptions import HomeAssistantError
    from homeassistant.helpers import issue_registry as ir

    from custom_components.ensemble import (
        diagnostics,
        registry,
        websocket,
    )

    rt = entry.runtime_data
    admin = await hass.auth.async_create_user("Test owner", group_ids=[GROUP_ID_ADMIN])
    normal = await hass.auth.async_create_user("Test viewer", group_ids=[GROUP_ID_USER])

    async def act(service_name, who=admin, **data):
        """Use the same HA service registry and caller context as a dashboard tap."""
        await hass.services.async_call(
            "ensemble",
            service_name,
            data,
            blocking=True,
            context=core.Context(user_id=who.id),
        )

    async def reject(fn):
        """Expect HA to reject a request that should never reach a device."""
        try:
            await fn
        except HomeAssistantError:
            return
        raise AssertionError("Expected failure")

    path, raw = await verify_reload(act, hass, ir, normal, p, reject, rt)
    auth, base = await verify_http(
        admin, aiohttp, entry, hass, ir, normal, path, raw, rt
    )
    (
        areas,
        calls,
        fake,
        label,
        scenes,
        sent,
        slow,
        selecting,
        snap,
    ) = await register_devices(act, admin, hass, registry, rt, websocket)
    if BROWSER:
        await verify_frontend(admin, aiohttp, auth, base, hass, json, normal, rt)
        return
    partial = await verify_inventory(
        act, calls, hass, json, normal, registry, reject, rt, scenes, snap, websocket
    )
    current, original, scene_path = await verify_approval(
        act,
        admin,
        areas,
        calls,
        hass,
        label,
        normal,
        path,
        registry,
        reject,
        rt,
        websocket,
    )
    settings = await verify_audio(
        act, calls, current, fake, hass, normal, original, reject, rt, scene_path, sent
    )
    await verify_receivers(act, calls, hass, original, rt, scene_path, settings)
    light, occupancy, product = await verify_lighting(act, hass, reject, rt, sent, snap)
    a = await verify_occupancy(
        act,
        admin,
        aiohttp,
        auth,
        base,
        calls,
        hass,
        light,
        normal,
        occupancy,
        partial,
        path,
        product,
        raw,
        registry,
        reject,
        rt,
        scenes,
        snap,
        websocket,
    )
    await verify_commands(a, act, admin, calls, hass, reject, rt, sent, slow, selecting)
    await verify_persistence(act, admin, diagnostics, entry, hass, reject, rt)


async def verify_reload(act, hass, ir, normal, p, reject, rt):
    """Reload valid and invalid profiles under both accounts."""
    path = p / "custom_components/ensemble/userdata/config/common.yaml"
    raw = path.read_text(encoding="utf-8")
    path.write_text(raw + "  navigation: {}\n", encoding="utf-8")
    prior = rt.revision
    await reject(act("reload"))
    assert (
        ir.async_get(hass).async_get_issue("ensemble", "settings")
        and rt.error
        and rt.revision == prior
    )
    path.write_text(raw, encoding="utf-8")
    await act("reload")
    assert not rt.error and not ir.async_get(hass).async_get_issue(
        "ensemble", "settings"
    )
    await reject(act("reload", normal))
    print("pass reload, repairs and admin gate")
    return path, raw


async def verify_http(admin, aiohttp, entry, hass, ir, normal, path, raw, rt):
    """Exercise authenticated files, concurrent profile edits and push subscriptions."""

    async def auth(user):
        """Create a temporary in-memory credential, valid only for this isolated HA."""
        token = await hass.auth.async_create_refresh_token(
            user, client_id=f"http://127.0.0.1:{PORT}/"
        )
        return hass.auth.async_create_access_token(token)

    base = f"http://127.0.0.1:{PORT}"
    async with aiohttp.ClientSession() as session:

        async def get(url, who=None):
            """Read an HTTP resource with the selected test identity."""
            async with session.get(
                base + url,
                headers={"Authorization": "Bearer " + await auth(who)} if who else {},
            ) as response:
                return response.status, await response.read()

        url = "/api/ensemble/background/atrium"
        assert (await get(url))[0] == 401
        code, body = await get(url, admin)
        assert code == 200 and body[:4] == b"RIFF", (code, body[:45])
        assert (await get("/api/ensemble/background/common.yaml", admin))[0] == 404
        assert (await get("/ensemble-assets/ensemble-card.js"))[0] == 200

        # Neither a signed-out browser nor an ordinary account may access a private ZIP.
        endpoint = "/api/ensemble/profile/"
        assert (await get(endpoint + "export"))[0] == 401
        assert (await get(endpoint + "export", normal))[0] == 403
        assert (await get(endpoint + "status", normal))[0] == 403
        code, archive = await get(endpoint + "export", admin)
        assert code == 200 and archive.startswith(b"PK")

        async def send(name, payload, who=admin, review=""):
            """Send a profile request with a review token when required."""
            headers = {
                "Authorization": "Bearer " + await auth(who),
                "X-Ensemble-Review": review,
            }
            async with session.post(
                base + endpoint + name, data=payload, headers=headers
            ) as response:
                return response.status, await response.read()

        import json

        assert (await send("review", archive, normal))[0] == 403
        assert (await send("review", b"broken"))[0] == 400
        version = rt.revision
        code, reply = await send("review", archive)
        assert code == 200, reply[:180]
        token = json.loads(reply)["token"]
        assert (await send("apply", archive))[0] == 400
        path.write_text(raw + "# concurrent edit\n", encoding="utf-8")
        assert (await send("apply", archive, review=token))[0] == 400
        assert rt.revision == version and path.read_text(encoding="utf-8") != raw
        path.write_text(raw, encoding="utf-8")
        print("pass admin-only ZIP transfers, invalid archives and stale import guard")

        async def ws(user):
            """Open the WebSocket for the specified temporary account."""
            async with session.ws_connect(base + "/api/websocket") as conn:
                await conn.receive_json()
                await conn.send_json({"type": "auth", "access_token": await auth(user)})
                assert (await conn.receive_json())["type"] == "auth_ok"
                for i, typ in enumerate(("ensemble/snapshot", "ensemble/history"), 1):
                    await conn.send_json({"id": i, "type": typ})
                    resp = await conn.receive_json()
                    assert resp["success"] == (user == admin or i == 1), str(resp)[:200]
                    if i == 1:
                        snap = resp["result"]
                        # Scenes should include every allowed room even before labeling.
                        assert snap["pages"]["atrium"]["areas"] == [
                            "atrium",
                            "galley",
                        ]
                        assert ("issues" in snap) == (user == admin) and len(
                            snap["pages"]
                        ) == 7
                        assert any(
                            x.get("sheet") == "setup"
                            for x in snap["pages"]["apps"]["items"]
                        ) == (user == admin)
                # The benchmark harness also exercises an older release that sends
                # only full snapshots. This check belongs to the installed b2 lab.
                if __name__ == "__main__":
                    from custom_components.ensemble import websocket

                    tag = snap["snapshotTag"]
                    assert len(tag) == 64
                    await conn.send_json(
                        {"id": 3, "type": "ensemble/snapshot", "if_current": tag}
                    )
                    same = await conn.receive_json()
                    assert same["success"] and same["result"] == {"unchanged": True}
                    await conn.send_json(
                        {"id": 4, "type": "ensemble/snapshot", "if_current": "0" * 64}
                    )
                    fresh = await conn.receive_json()
                    assert fresh["success"] and fresh["result"] == snap
                    await conn.send_json(
                        {"id": 5, "type": "ensemble/snapshot", "if_current": "invalid"}
                    )
                    assert not (await conn.receive_json())["success"]
                    for key in (
                        "admin",
                        "controls",
                        "pages",
                        "issues",
                        "watch",
                        "catalog",
                    ):
                        changed = {**snap, key: None}
                        changed.pop("snapshotTag")
                        assert (
                            websocket.snapshot_reply(changed, tag)["snapshotTag"] != tag
                        )
                    print(
                        "pass conditional snapshot, stale token and full authorization scope"
                    )
                await conn.send_json({"id": 6, "type": "ensemble/subscribe"})
                assert (await conn.receive_json())["success"]
                rt.changed()
                m = await asyncio.wait_for(conn.receive_json(), 3)
                assert m["type"] == "event" and m["id"] == 6 and m["event"] == {}

        await ws(admin)
        await ws(normal)
        diag = "/api/diagnostics/config_entry/" + entry.entry_id
        assert (await get(diag, normal))[0] in (401, 403)
        code, diag_data = await get(diag, admin)
        assert code == 200, code
        assert (
            json.loads(diag_data)["data"]["version"]
            == json.loads(
                (ROOT / "custom_components/ensemble/manifest.json").read_text(
                    encoding="utf-8"
                )
            )["version"]
        )
        print("pass non-admin update subscription and HA diagnostics")
        from custom_components.ensemble import repairs

        ir.async_create_issue(
            hass,
            "spook",
            "test_only",
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key="missing_entity",
        )
        assert any(x["detail"].startswith("spook") for x in await repairs.issues(rt))
        ir.async_delete_issue(hass, "spook", "test_only")
        assert not any(
            x["detail"].startswith("spook") for x in await repairs.issues(rt)
        )
        print("pass temporary issue lifecycle")

    print("pass authenticated images, static asset, two real WebSocket users")
    return auth, base


async def register_devices(act, admin, hass, registry, rt, websocket):
    """Create labeled registry devices, install simulated services and capture all calls."""
    labels = lr.async_get(hass)
    assert labels.async_get_label_by_name("Ensemble") is None
    areas = {"den": ar.async_get(hass).async_create("Den").id}
    initial = er.async_get(hass).async_get_or_create(
        "light", "lab", "demo_desk_lamp", suggested_object_id="demo_desk_lamp"
    )
    er.async_get(hass).async_update_entity(initial.entity_id, area_id=areas["den"])
    await act(
        "assign_labels",
        room="den",
        revision=rt.revision,
        entities=["light.demo_desk_lamp"],
    )
    label = labels.async_get_label_by_name("Ensemble")
    assert label.label_id in er.async_get(hass).async_get(initial.entity_id).labels
    print("pass fresh installation creates a label only on admin approval")

    def add(eid, area, dim=True):
        """Register a test device with its label, capabilities and room."""
        if area not in areas:
            areas[area] = (
                ar.async_get(hass).async_create(area.replace("_", " ").title()).id
            )
        domain, obj = eid.split(".")
        e = er.async_get(hass).async_get_or_create(
            domain, "lab", obj, suggested_object_id=obj
        )
        assert e.entity_id == eid, (eid, e.entity_id)
        er.async_get(hass).async_update_entity(
            eid, labels={label.label_id}, area_id=areas[area]
        )
        hass.states.async_set(
            eid, "off", {"supported_color_modes": ["brightness" if dim else "onoff"]}
        )

    sent = []
    calls = []
    slow = asyncio.Event()
    selecting = asyncio.Event()

    async def fake(call):
        """Record the service call and publish the simulated device response."""
        data = call.data
        sent.append(dict(data))
        eid = data["entity_id"]
        calls.append((eid, call.service, call.context.user_id))
        a = dict(hass.states.get(eid).attributes)
        target = "on"
        if call.domain == "light":
            if call.service == "turn_off":
                target = "off"
            elif "brightness_pct" in data:
                a["brightness"] = round(data["brightness_pct"] * 2.55)
        elif call.domain == "remote":
            eid = eid.replace("remote.", "media_player.")
            a = dict(hass.states.get(eid).attributes)
            if call.service == "turn_off" or data.get("command") == "suspend":
                target = "off"
        elif call.service == "select_source":
            if slow.is_set() and eid.endswith("_tv") and "HDMI" in data["source"]:
                selecting.set()
                return
            a["source"] = data["source"]
        elif call.service == "turn_off":
            target = "off"
        hass.states.async_set(eid, target, a, context=call.context)

    for domain, services in {
        "light": ["turn_on", "turn_off"],
        "remote": ["send_command", "turn_off", "turn_on"],
        "media_player": [
            "turn_off",
            "select_source",
            "media_play_pause",
            "play_media",
            "media_next_track",
            "media_previous_track",
        ],
    }.items():
        for service in services:
            hass.services.async_register(domain, service, fake)
    scenes = rt.config["scenes"]
    for scene in scenes.values():
        for eid, x in scene["lighting"].items():
            add(eid, x["area"], x["dim"])
        if "fan" in scene:
            add(scene["fan"], scene["area"], False)
        if a := scene.get("av"):
            for k in ("tv", "apple", "google", "cast", "appleRemote", "googleRemote"):
                if k not in a:
                    continue
                hass.states.async_set(
                    a[k],
                    "on" if k != "cast" else "off",
                    {
                        "source_list": [
                            app[1] for app in rt.config["catalog"].values() if app[1]
                        ],
                        "source": "HDMI2" if k == "tv" else "Home",
                    },
                )
    add("binary_sensor.laundry", "atrium", False)
    hass.states.async_set(
        "binary_sensor.laundry",
        "on",
        {"device_class": "running", "friendly_name": "Laundry"},
    )
    for n in (1, 2):
        hass.states.async_set(
            f"light.demo_relay_{n}",
            "off",
            {"brightness": 120, "supported_color_modes": ["brightness"]},
        )
    add("light.extra", "atrium")
    add("light.demo_lobby", "lobby")
    add("light.demo_porch", "garden")
    add("light.demo_library", "library")
    await wait_for_inventory(rt)
    snap = websocket.snapshot(rt, registry.Access(rt, admin))
    return areas, calls, fake, label, scenes, sent, slow, selecting, snap


async def verify_frontend(admin, aiohttp, auth, base, hass, json, normal, rt):
    """Sign in as two clients and compare the installed dashboard with the preview."""
    for eid in rt.occupancy.owner:
        hass.states.async_set(eid, "off")
    if not rt.config.get("discovery") and not rt.config.get("starter"):
        er.async_get(hass).async_update_entity("light.demo_desk_lamp", labels=set())
        await wait_for_inventory(rt)
        assert "light.demo_desk_lamp" not in rt.devices

        # Only the indexed browser fixture starts without keyboard support.
        # Let the test introduce that capability after checking the disabled key.
        async def unexpected_text(call):
            """Fail immediately if opening the keyboard submits text."""
            raise AssertionError("Opening the keyboard must not submit text")

        async def enable_keyboard(call):
            """Check that a keyboard call preserves the signed-in user."""
            assert call.context.user_id == admin.id
            assert not hass.services.has_service("apple_tv", "set_keyboard_text")
            hass.services.async_register(
                "apple_tv", "set_keyboard_text", unexpected_text
            )

        hass.services.async_register("ensemble", "lab_enable_keyboard", enable_keyboard)
    from homeassistant.components.lovelace import LOVELACE_DATA

    async with (
        aiohttp.ClientSession() as client,
        client.ws_connect(base + "/api/websocket") as conn,
    ):
        await conn.receive_json()
        await conn.send_json({"type": "auth", "access_token": await auth(admin)})
        await conn.receive_json()
        await conn.send_json(
            {
                "type": "lovelace/dashboards/create",
                "id": 1,
                "title": "Ensemble",
                "url_path": "dashboard-ensemble",
            }
        )
        resp = await conn.receive_json()
        assert resp["success"], resp
    await (
        hass.data[LOVELACE_DATA]
        .dashboards["dashboard-ensemble"]
        .async_save(
            yaml.safe_load(
                (ROOT / "examples/dashboards/dashboard.yaml").read_text(
                    encoding="utf-8"
                )
            )
        )
    )
    ref = await hass.auth.async_create_refresh_token(admin, client_id=base + "/")
    import time

    obj = {
        "access_token": hass.auth.async_create_access_token(ref),
        "refresh_token": ref.token,
        "token_type": "Bearer",
        "expires_in": 1700,
        "expires": int(time.time() * 1000) + 1700000,
        "hassUrl": base,
        "clientId": base + "/",
    }
    second = await hass.auth.async_create_refresh_token(normal, client_id=base + "/")
    guest = {
        **obj,
        "access_token": hass.auth.async_create_access_token(second),
        "refresh_token": second.token,
    }
    if frontend_probe is not None:
        # Pass the two disposable sessions in memory. Never log or persist them.
        return await frontend_probe(hass, admin, normal, rt, [obj, guest])
    browser = await asyncio.create_subprocess_exec(
        os.getenv("BROWSER_PYTHON", "python3"),
        "-u",
        "test_area_ui.py" if rt.config.get("discovery") else "test_authenticated_ui.py",
        stdin=asyncio.subprocess.PIPE,
    )
    await browser.communicate(json.dumps([obj, guest]).encode())
    assert browser.returncode == 0


async def verify_inventory(
    act, calls, hass, json, normal, registry, reject, rt, scenes, snap, websocket
):
    """Write the public fixture and verify area, role and entity filtering."""
    fixtures = json.loads(json.dumps(snap, default=str))
    states = {
        k: {"state": x.state, "attributes": dict(x.attributes)}
        for k in snap["devices"]
        | {e: 0 for e in snap["pages"]["atrium"]["av"].values() if isinstance(e, str)}
        if (x := hass.states.get(k))
    }
    for page in scenes.values():
        a = page.get("av")
        if not a:
            continue
        for k in ("tv", "apple", "google", "cast", "appleRemote", "googleRemote"):
            if k not in a:
                continue
            x = hass.states.get(a[k])
            states[a[k]] = {"state": x.state, "attributes": dict(x.attributes)}
    Path("sample.json").write_text(
        json.dumps({"d": fixtures, "states": states}, default=str), encoding="utf-8"
    )
    assert snap["running"] == {"binary_sensor.laundry": "Laundry"}
    assert "binary_sensor.laundry" not in snap["devices"]
    print("pass labeled running sensor discovery and read-only separation")
    assert not snap["missing"], snap["missing"]
    assert snap["pages"]["atrium"]["complete"]
    assert {k: v["areas"] for k, v in snap["pages"].items() if "areas" in v} == {
        "atrium": ["atrium", "galley"],
        "loft": ["loft"],
        "den": ["den"],
        "studio": ["studio"],
    }
    limited = registry.Access(rt, normal)
    limited.role = {**limited.role, "areas": ["atrium"]}
    limited.pages = ["atrium"]
    partial = websocket.snapshot(rt, limited)
    assert partial["pages"]["atrium"]["areas"] == ["atrium"]
    assert not partial["pages"]["atrium"]["complete"]
    assert all(x["area"] == "atrium" for x in partial["devices"].values())
    print("pass scene areas, partial labeling and access filtering")
    previous = rt.config["access"]
    rt.config["access"] = {
        "users": {},
        "default": "limited",
        "roles": {
            "limited": {
                "pages": ["atrium", "apps", "security", "rooms"],
                "controls": True,
                "areas": ["atrium"],
                "apps": ["What’s On"],
            }
        },
    }
    restricted = websocket.snapshot(rt, registry.Access(rt, normal))
    assert (
        not restricted["pages"]["apps"]["climate"]
        and not restricted["pages"]["apps"]["air"]
    )
    assert "windows" not in restricted["pages"]["security"]["groups"]
    assert (
        not restricted["floor_order"]
        and restricted["names"] == {"atrium": "Living Room"}
        and not restricted["weather"]
        and "weatherArea" not in restricted
        and "weatherLocation" not in restricted
    )
    assert not restricted["pages"]["atrium"].get("av")
    assert set(restricted["occupancy"]) == {"@occupancy/atrium"}
    assert all(
        x in restricted["devices"] or x in restricted["running"]
        for x in restricted["watch"]
    )
    await reject(
        act("set_lighting", normal, device="light.demo_arch", operation="toggle_device")
    )
    await reject(act("start_activity", normal, room="atrium", activity="youtube"))
    assert not calls
    rt.config["access"] = previous
    print(
        "pass restricted payload and blocked cross-area write with underlying HA permission"
    )
    return partial


async def verify_approval(
    act, admin, areas, calls, hass, label, normal, path, registry, reject, rt, websocket
):
    """Prune obsolete state and check explicit label and favorite operations."""
    stale = {"state": "off", "time": "2000-01-01T00:00:00+00:00"}
    removed = "binary_sensor.removed_test"
    contact = rt.config["security"]["groups"]["doors"][0]
    rt.contacts.update({removed: stale, contact: stale})
    rt.favorites["obsolete"] = []
    await act("reload")
    assert (
        removed not in rt.contacts
        and contact not in rt.contacts
        and "obsolete" not in rt.favorites
    )
    print("pass removed and expired contacts and orphan favorites")

    from homeassistant.helpers.template import Template

    rendered = Template(
        (ROOT / "tests/fixtures/demo_profile_check.jinja").read_text(encoding="utf-8"),
        hass,
    ).async_render(parse_result=False)
    assert "Ready 24 / 24" in rendered, rendered[:350]
    print("pass label discovery and starter checklist", len(rt.devices))

    # Authenticate the enrollment request, approve one scene, keep all unrelated labels.
    scene_path = path.with_name("mainstay.yaml")
    original = scene_path.read_text(encoding="utf-8")

    def current(user=admin):
        """Build a current snapshot for the account being tested."""
        return websocket.snapshot(rt, registry.Access(rt, user))

    reg = er.async_get(hass)
    other = lr.async_get(hass).async_create("Other")
    eid = "light.demo_desk_lamp"
    reg.async_update_entity(eid, labels={other.label_id}, area_id=areas["galley"])
    assert "expected den" in current()["review"]["den"][0]["status"]
    params = {"room": "den", "revision": rt.revision, "entities": [eid]}
    await reject(act("assign_labels", **params))
    reg.async_update_entity(eid, area_id=areas["den"])
    assert current()["review"]["den"][0]["status"] == "Add label"
    await reject(act("assign_labels", normal, **params))
    assert "review" not in websocket.snapshot(rt, registry.Access(rt, normal))
    await reject(act("assign_labels", **{**params, "revision": "stale"}))
    await reject(act("assign_labels", **{**params, "entities": [eid, "light.extra"]}))
    await act("assign_labels", **params)
    assert reg.async_get(eid).labels == {label.label_id, other.label_id}
    await reject(act("assign_labels", **params))
    print(
        "pass scene approval, wrong area, stale review, nonadmin, extra target and existing labels"
    )
    # Channels persist across reload. Edits must not operate the tuner.
    params = {"room": "atrium", "number": "2.1", "command": "save", "name": "East"}
    await reject(act("favorite", normal, **params))
    await reject(act("favorite", **{**params, "number": "4-"}))
    await reject(act("favorite", **{**params, "room": "loft"}))
    await act("favorite", **params)
    await act("favorite", **{**params, "number": "2-1", "name": "Local"})
    await act("reload")
    assert (await rt.favorites_store.async_load())["atrium"] == [
        {"name": "Local", "number": "2-1"}
    ]
    assert current()["pages"]["atrium"]["av"]["favorites"] == rt.favorites["atrium"]
    await act("favorite", room="atrium", number="2.1", command="remove")
    assert not rt.favorites["atrium"] and not calls
    print(
        "pass favorite permissions, subchannel aliases, persistence and removal without tuning"
    )
    return current, original, scene_path


async def verify_audio(
    act, calls, current, fake, hass, normal, original, reject, rt, scene_path, sent
):
    """Route audio to the configured endpoint and verify its feedback."""
    from probatio import Invalid

    async def settings(details):
        """Rewrite only the temporary scene before refreshing its audio mapping."""
        scene_path.write_text(
            original.replace(
                "        channels: []", details + "\n        channels: []"
            ),
            encoding="utf-8",
        )
        await act("reload")

    async def sound(command, **data):
        """Send one audio instruction to the simulated scene."""
        await act("audio", room="atrium", command=command, **data)

    await reject(sound("up"))
    bar = "media_player.lab_speaker"
    for service in ("volume_set", "volume_mute", "volume_up", "volume_down"):
        hass.services.async_register("media_player", service, fake)
    snap = current()
    av = snap["pages"]["atrium"]["av"]
    tv = av["tv"]
    assert av["audio"]["fallback"] and av["audio"]["entity"] == tv
    assert tv in snap["watch"]
    prior = hass.states.get(tv)
    hass.states.async_set(
        tv, "on", {"supported_features": 1032, "is_volume_muted": False}
    )
    for key in ("up", "down"):
        await sound(key)
        assert calls[-1][:2] == (tv, "volume_" + key)
    before = len(sent)
    for invalid in (0, 6, -1, True, 1.5, "2"):
        try:
            await sound("up", steps=invalid)
        except Invalid:
            continue
        raise AssertionError("Invalid relative volume count was accepted")
    await reject(sound("mute", steps=2))
    await reject(sound("up", level=20))
    await reject(sound("down", steps=2, level=15))
    assert len(sent) == before
    await sound("down", steps=5)
    assert len(sent) == before + 5
    assert all(row[:2] == (tv, "volume_down") for row in calls[-5:])
    assert all(payload == {"entity_id": tv} for payload in sent[-5:])
    assert rt.history[0]["item"] == "down" and len(rt.history[0]["steps"]) == 5

    # The next press must not run on a different player or after access loss.
    previous = rt.config["access"]
    room_av = rt.config["scenes"]["atrium"]["av"]
    step_attributes = dict(hass.states.get(tv).attributes)
    hass.states.async_set(bar, "on", step_attributes)

    async def interrupt(call):
        """Change the test conditions partway through a multi-step volume request."""
        await fake(call)
        if reason == "mapping":
            room_av["soundbar"] = {"player": bar}
        elif reason == "capability":
            hass.states.async_set(tv, "on", {"supported_features": 0})
        else:
            rt.config["access"] = {**previous, "default": "viewer"}

    hass.services.async_register("media_player", "volume_up", interrupt)
    for reason in ("mapping", "capability", "permission"):
        before = len(sent)
        await reject(act("audio", normal, room="atrium", command="up", steps=3))
        assert sent[before:] == [{"entity_id": tv}], reason
        assert not rt.audio_busy
        rt.config["access"] = previous
        room_av.pop("soundbar", None)
        hass.states.async_set(tv, "on", step_attributes)
    hass.services.async_register("media_player", "volume_up", fake)
    hass.states.async_remove(bar)
    print(
        "pass bounded volume steps and cancellation on mapping, capability or permission changes"
    )
    await reject(sound("set", level=45))
    attrs = {"supported_features": 12, "volume_level": 0.34, "is_volume_muted": False}
    for state in ("unavailable", "off", "standby"):
        hass.states.async_set(tv, state, attrs)
        await reject(sound("set", level=45))
    hass.states.async_set(tv, "on", {**attrs, "restored": True})
    await reject(sound("mute"))
    hass.states.async_set(tv, "on", attrs)
    await sound("set", level=45)
    assert sent[-1] == {"entity_id": tv, "volume_level": 0.45}
    await sound("mute")
    assert sent[-1] == {"entity_id": tv, "is_volume_muted": True}
    print("pass TV fallback, step-only, absolute feedback, mute and unavailable TV")
    scene_path.write_text(
        original.replace(
            "        channels: []",
            "        soundbar: {player: media_player.demo_atrium_player_b}\n        channels: []",
        ),
        encoding="utf-8",
    )
    await reject(act("reload"))
    await settings("        audioOutput: {name: Receiver}\n        volumeVia: none")
    disabled = current()["pages"]["atrium"]["av"]
    assert "audio" not in disabled and "audioOutput" not in disabled
    await reject(sound("up"))
    await settings("        audioOutput: {name: Receiver}\n        volumeVia: apple")
    selected = current()["pages"]["atrium"]["av"]
    assert (
        selected["audio"]["entity"] == selected["apple"]
        and not selected["audio"]["fallback"]
    )
    await settings(
        "        audioOutput: {player: "
        + tv
        + "}\n        soundbar: {player: "
        + bar
        + "}"
    )
    snap = current()
    target = snap["pages"]["atrium"]["av"]["audio"]
    assert target["entity"] == bar and not target["fallback"] and bar in snap["watch"]
    before = len(sent)
    await reject(sound("set", level=20))
    hass.states.async_set(bar, "unavailable", attrs)
    await reject(sound("mute"))
    hass.states.async_set(bar, "on", {"supported_features": 12})
    await reject(sound("set", level=20))
    await reject(sound("mute"))
    hass.states.async_set(
        bar,
        "on",
        {"supported_features": 12, "is_volume_muted": False, "volume_level": 0.3},
    )
    # A denied or offline explicit mapping must never redirect to the working TV.
    previous = rt.config["access"]
    rt.config["access"] = {"users": {}, "default": "viewer", "roles": {"viewer": {}}}
    for role in (
        {"activities": ["tv"]},
        {"devices": [e for e in hass.states.async_entity_ids() if e != bar]},
    ):
        rt.config["access"]["roles"]["viewer"] = role
        assert "audio" not in current(normal)["pages"]["atrium"]["av"]
        await reject(act("audio", normal, room="atrium", command="mute"))
    rt.config["access"] = previous
    assert len(sent) == before
    await sound("set", level=23)
    assert sent[-1] == {"entity_id": bar, "volume_level": 0.23}
    await sound("mute")
    assert sent[-1]["is_volume_muted"] is True
    await reject(sound("up"))
    await settings(
        "        soundbar: {remote: remote.lab_audio, device: speaker, up: louder, down: softer}"
    )
    hass.states.async_set("remote.lab_audio", "on")
    hass.states.async_set("media_player.lab_audio", "on")
    await reject(sound("set", level=30))
    await reject(sound("mute"))
    await sound("down")
    assert sent[-1] == {
        "entity_id": "remote.lab_audio",
        "device": "speaker",
        "command": "softer",
    }
    before = len(sent)
    await sound("up", steps=3)
    assert (
        sent[before:]
        == [{"entity_id": "remote.lab_audio", "device": "speaker", "command": "louder"}]
        * 3
    )
    assert "softer" not in str(current())
    hass.states.async_set(tv, prior.state, prior.attributes)
    print(
        "pass mapped soundbar only, missing state, capability checks, real level, mute and relative IR routing"
    )
    return settings


async def verify_receivers(act, calls, hass, original, rt, scene_path, settings):
    """Exercise cast and AirPlay edge detection and source interruptions."""
    calls.clear()
    await settings(
        "        receiverApps: {cast: [receiver-only], airplay: [airplay-only]}"
    )
    a = rt.config["scenes"]["atrium"]["av"]
    hass.states.async_set(a["tv"], "on", {"source": "HDMI1"})

    async def receiver(state, app="receiver-only", delay=0.04):
        """Simulate an incoming session and allow the receiver listener to run."""
        hass.states.async_set(a["cast"], state, {"app_id": app})
        # Preserve the brief and sustained input windows, including negative cases.
        await asyncio.sleep(delay)

    await receiver("unavailable")
    await receiver("playing", delay=0.8)
    await receiver("off")
    await receiver("playing", "ordinary-player", 0.8)
    await receiver("idle")
    await receiver("playing")
    await receiver("idle", delay=0.8)
    assert not calls, calls
    await receiver("buffering")
    await receiver("playing", delay=0.9)
    assert [x[:2] for x in calls] == [(a["tv"], "select_source")], (
        calls,
        rt.history[0],
        hass.is_running,
    )
    assert hass.states.get(a["tv"]).attributes["source"] == "HDMI2"
    calls.clear()
    hass.states.async_set(a["apple"], "idle", {"source_list": ["YouTube", "Netflix"]})
    await asyncio.sleep(0.04)
    hass.states.async_set(
        a["apple"],
        "playing",
        {"source_list": ["YouTube", "Netflix"], "app_id": "airplay-only"},
    )
    await asyncio.sleep(0.85)
    assert [x[:2] for x in calls] == [(a["tv"], "select_source")]
    assert hass.states.get(a["tv"]).attributes["source"] == "HDMI1"
    calls.clear()
    await receiver("idle")
    await receiver("playing")
    await act("start_activity", room="atrium", activity="apple")
    await asyncio.sleep(0.8)
    assert not calls
    await receiver("idle")
    hass.states.async_set(a["tv"], "on", {"source": "HDMI4"})
    await receiver("playing", delay=0.8)
    assert not calls
    await receiver("idle")
    hass.states.async_set(a["tv"], "on", {"source": "HDMI2"})
    scene_path.write_text(original, encoding="utf-8")
    await act("reload")
    assert not rt.signals
    print(
        "pass incoming receiver events, buffering, ordinary playback, transient disconnect, manual priority and game protection"
    )


async def verify_lighting(act, hass, reject, rt, sent, snap):
    """Exercise presets, restore, dimming and binary overrides."""

    async def light(op, **params):
        """Apply a lighting operation through the normal service handler."""
        await act("set_lighting", operation=op, room="atrium", **params)

    # Exercise incorrect dimmer metadata even on binary counters.
    from itertools import product

    from custom_components.ensemble import lighting, occupancy

    counters = ["light.demo_relay_1", "light.demo_relay_2"]
    assert all(
        snap["devices"][e]["on_off_only"] and not snap["devices"][e]["dim"]
        for e in counters
    )
    for e in counters:
        for level in (1, 48, 99):
            n = len(sent)
            await reject(light("device", device=e, level=level))
            assert len(sent) == n
        await light("device", device=e, level=100)
        assert lighting.level(rt, e) == 100
        await light("toggle_device", device=e)
        assert lighting.level(rt, e) == 0
    for power in product(("off", "on"), repeat=2):
        for e, st in zip(counters, power, strict=True):
            hass.states.async_set(
                e, st, {"brightness": 62, "supported_color_modes": ["brightness"]}
            )
        for preset in ("calm", "movie", "max"):
            await light(preset)
            assert tuple(hass.states.get(e).state for e in counters) == (
                ("on", "on") if preset == "max" else power
            )
            for e in counters:
                hass.states.async_set(
                    e,
                    hass.states.get(e).state,
                    {"brightness": 37, "supported_color_modes": ["brightness"]},
                )
            assert lighting.matches(rt, rt.moods["atrium"]["expected"])
            await light(preset)
            assert tuple(hass.states.get(e).state for e in counters) == power
    await light("default")
    for zone in ({}, {"zone": "Kitchen"}):
        n = len(sent)
        await light("dim", level=34, **zone)
        assert not any(d["entity_id"] in counters for d in sent[n:])
    await light("off")
    await light("max")
    await light("restore")
    assert all(hass.states.is_state(e, "off") for e in counters)
    assert all(set(d) == {"entity_id"} for d in sent if d.get("entity_id") in counters)
    assert any(
        "brightness_pct" in d for d in sent if d.get("entity_id") == "light.demo_wall"
    )
    print(
        "pass on/off override, no counter brightness, 12 preset round trips, group sliders and direct level rejection"
    )
    return light, occupancy, product


async def verify_occupancy(
    act,
    admin,
    aiohttp,
    auth,
    base,
    calls,
    hass,
    light,
    normal,
    occupancy,
    partial,
    path,
    product,
    raw,
    registry,
    reject,
    rt,
    scenes,
    snap,
    websocket,
):
    """Exercise every input combination and the visibility of derived room state."""
    inputs = rt.occupancy.owner
    assert len(inputs) == 8
    count = 0
    for g in rt.occupancy.groups.values():
        for combo in product(
            ("on", "off", "unknown", "unavailable"), repeat=len(g["sensors"])
        ):
            expected = (
                "on"
                if "on" in combo
                else "off"
                if all(x == "off" for x in combo)
                else "unknown"
            )
            assert occupancy.combine(combo) == expected
            count += 1
    assert count == 324

    def snapshot():
        """Read current occupancy through the same projection used by the browser."""
        return websocket.snapshot(rt, registry.Access(rt, admin))

    key = "@occupancy/galley"
    assert (
        snap["occupancy"][key] == "unknown"
        and len(snap["pages"]["security"]["groups"]["occupancy"]) == 4
    )
    assert set(partial["occupancy"]) == {"@occupancy/atrium"}
    for eid in inputs:
        hass.states.async_set(eid, "off")
    await hass.async_block_till_done()
    assert not any(k.startswith("@occupancy/") for k in rt.contacts)
    assert all(v == "off" for v in snapshot()["occupancy"].values())
    a1, a2, a3 = rt.occupancy.groups["galley"]["sensors"]

    async def occ(eid, state):
        """Update or remove a test sensor and give its listeners a chance to run."""
        if state is None:
            hass.states.async_remove(eid)
        else:
            hass.states.async_set(eid, state)
        await hass.async_block_till_done()
        return snapshot()["occupancy"][key]

    assert await occ(a1, "on") == "on"
    assert rt.contacts[key]["state"] == "on"
    event = rt.contacts[key]
    assert await occ(a2, "on") == "on"
    assert await occ(a1, "off") == "on"
    assert await occ(a3, "unavailable") == "on"
    assert await occ(a2, "off") == "unknown"
    assert await occ(a3, "off") == "off"
    assert rt.contacts[key] is event and event["uncertain"]
    assert await occ(a3, None) == "unknown" and await occ(a3, "off") == "off"
    assert await occ(a1, "on") == "on" and await occ(a1, "off") == "off"
    assert rt.contacts[key]["state"] == "off"
    limited = registry.Access(rt, normal)
    limited.role = {**limited.role, "devices": [a1, a2]}
    restricted = websocket.snapshot(rt, limited)
    assert key not in restricted["events"] and key not in restricted["occupancy"]
    assert key not in restricted["pages"]["security"]["groups"].get("occupancy", [])
    assert key not in restricted["pages"]["atrium"]["readings"].values()
    assert not hass.states.get("binary_sensor.test_presence")
    print(
        "pass 324 occupancy combinations, missing input and recovery, known transitions, room and entity permissions"
    )

    lightid = "light.demo_panel"
    await light("toggle")
    assert hass.states.is_state(lightid, "on")
    await light("calm")
    await light("movie")
    await light("movie")
    assert hass.states.is_state(lightid, "on") and not rt.moods
    assert all(
        e not in ("light.extra", "light.demo_lobby") and uid == admin.id
        for e, _, uid in calls
    )
    await light("calm")
    hass.states.async_set(lightid, "off", {"supported_color_modes": ["brightness"]})
    # Let the actual transition timer decide when a manual override has occurred.
    async with asyncio.timeout(3.4):
        while rt.moods:
            await asyncio.sleep(0.02)
    assert not rt.moods and rt.history[0]["action"] == "manual_override"
    await reject(light("device", device="light.unlisted", level=100))
    override = raw.replace("users: {}", 'users: {"' + normal.id + '": viewer}')
    path.write_text(override, encoding="utf-8")
    await act("reload")
    await reject(act("set_lighting", normal, room="atrium", operation="toggle"))
    assert not registry.Access(rt, normal).controls
    async with (
        aiohttp.ClientSession() as session,
        session.get(
            base + "/api/ensemble/background/security",
            headers={"Authorization": "Bearer " + await auth(normal)},
        ) as response,
    ):
        assert response.status == 404
    path.write_text(raw, encoding="utf-8")
    await act("reload")
    print(
        "pass viewer restrictions, preset, restore, context, manual override and room isolation"
    )
    a = scenes["atrium"]["av"]
    for zone in ["Living Room", "Kitchen"]:
        members = {
            eid for eid, x in scenes["atrium"]["lighting"].items() if x["zone"] == zone
        }
        calls.clear()
        await light("default", zone=zone)
        await light("dim", zone=zone, level=43)
        await light("off", zone=zone)
        assert calls and all(e in members for e, _, _ in calls)
    await reject(light("default", zone="Other room"))
    await reject(light("movie", zone="Kitchen"))
    print("pass per-zone brightness, group isolation and invalid request rejection")
    return a


async def verify_commands(
    a, act, admin, calls, hass, reject, rt, sent, slow, selecting
):
    """Test remote commands, delayed devices, cancellation and media routing."""

    async def press(player, command, **kw):
        """Send a remote key to the specified player in the test scene."""
        await act("remote", room="atrium", player=player, command=command, **kw)

    sample = "regression-search-42"
    await act("start_activity", room="atrium", activity="google")
    for key, expected in zip(
        ("up", "down", "left", "right", "ok", "back", "home"),
        (
            "DPAD_UP",
            "DPAD_DOWN",
            "DPAD_LEFT",
            "DPAD_RIGHT",
            "DPAD_CENTER",
            "BACK",
            "HOME",
        ),
        strict=True,
    ):
        await press("google", key)
        assert sent[-1].get("command") == expected
    await press("google", "keyboard", text=sample)
    assert sent[-1]["command"] == "text:" + sample
    await reject(press("apple", "keyboard", text=sample))
    await reject(press("google", "switcher"))
    await press("google", "play")
    assert calls[-1][:2] == (a["google"], "media_play_pause")
    await act("start_activity", room="atrium", activity="apple")
    for key, expected in zip(
        ("up", "down", "left", "right", "ok", "back", "home"),
        ("up", "down", "left", "right", "select", "menu", "top_menu"),
        strict=True,
    ):
        await press("apple", key)
        assert sent[-1]["command"] == expected
    await press("apple", "switcher")
    assert sent[-1]["command"] == "home" and sent[-1]["num_repeats"] == 2
    await press("apple", "play")
    assert calls[-1][:2] == (a["apple"], "media_play_pause")
    await reject(press("apple", "keyboard", text=sample))
    from types import SimpleNamespace
    from unittest.mock import patch

    async def fake_text(call):
        """Record a local keyboard submission for routing and redaction checks."""
        sent.append(dict(call.data))
        assert call.context.user_id == admin.id

    hass.services.async_register("apple_tv", "set_keyboard_text", fake_text)
    match = SimpleNamespace(platform="apple_tv", config_entry_id="test-entry")
    reg = SimpleNamespace(async_get=lambda key: match if key == a["apple"] else None)
    with patch(
        "custom_components.ensemble.entertainment.er",
        SimpleNamespace(async_get=lambda _: reg),
    ):
        await press("apple", "keyboard", text=sample)
        assert sent[-1] == {"config_entry_id": "test-entry", "text": sample}
    assert sample not in str(rt.history)
    await act("start_activity", room="atrium", activity="live")
    await press("live", "channel", number="2-1")
    assert sent[-1]["media_content_id"] == "2-1"
    await reject(press("live", "channel", number="-1bad"))
    await press("live", "channel_up")
    assert calls[-1][1] == "media_next_track"
    await press("live", "channel_down")
    assert calls[-1][1] == "media_previous_track"
    await reject(press("apple", "back"))
    print(
        "pass both touchpads, transport, keyboard routing and redaction, source guard, subchannels and stepping"
    )
    await act("start_activity", room="atrium", activity="google")
    calls.clear()
    await rt.incoming("atrium", "airplay", core.Context())
    assert (
        all(e == a["tv"] and service == "select_source" for e, service, _ in calls)
        and calls
    )
    calls.clear()
    await rt.incoming("atrium", "cast", core.Context())
    assert (
        all(e == a["tv"] and service == "select_source" for e, service, _ in calls)
        and calls
    )
    print("pass incoming AirPlay and Cast preserve playback")
    await act("start_activity", room="atrium", activity="arcade")
    calls.clear()
    await reject(act("start_activity", room="atrium", activity="google"))
    await reject(act("power_off", room="atrium"))
    assert not calls
    await act("start_activity", room="atrium", activity="google", confirm_game=True)
    print("pass gaming interruption confirmation and safe cancellation")
    calls.clear()
    await act("start_activity", room="atrium", activity="youtube")
    assert calls[0][:2] == (a["googleRemote"], "turn_on")
    await act("start_activity", room="atrium", activity="netflix")
    assert hass.states.get(a["tv"]).attributes["source"] == "HDMI1"
    await act("remote", room="atrium", player="apple", command="back")
    slow.set()
    t = asyncio.create_task(act("start_activity", room="atrium", activity="google"))
    # Only submit the competing request after the first one reaches the stalled TV.
    await asyncio.wait_for(selecting.wait(), timeout=5)
    assert not t.done()
    await reject(act("start_activity", room="atrium", activity="google"))
    await act("start_activity", room="loft", activity="apple")
    await act("start_activity", room="atrium", activity="apple")
    await t  # Supersession completes quietly, with a cancellation trace.
    assert any(r["outcome"] == "cancelled" for r in rt.history)
    await reject(act("start_activity", room="atrium", activity="youtube", via="google"))
    assert rt.history[0]["outcome"] == "timeout"
    assert not any(e == a["googleRemote"] for e, _, _ in calls[1:])
    await act("power_off", room="atrium")
    assert not any(e.startswith("light.") for e, _, _ in calls)
    print("pass routing, remote, concurrency, timeout, AV-only shutdown")


async def verify_persistence(act, admin, diagnostics, entry, hass, reject, rt):
    """Restart with stored favorites and check diagnostic redaction."""
    c = "binary_sensor.mock_gate"
    for value in ["off", "unavailable", "on"]:
        hass.states.async_set(c, value)
    await hass.async_block_till_done()
    assert c not in rt.contacts
    hass.states.async_set(c, "off")
    await hass.async_block_till_done()
    assert rt.contacts[c]["state"] == "off"
    for _ in range(52):
        await reject(act("start_activity", activity="bogus", room="loft"))
    assert len(rt.history) == 50
    safe = await diagnostics.async_get_config_entry_diagnostics(hass, entry)
    assert (
        "media_player." not in str(safe)
        and "context" not in str(safe)
        and "bogus" not in str(safe)
    )
    assert await hass.config_entries.async_reload(entry.entry_id)
    assert (
        entry.runtime_data.contacts[c]["state"] == "off"
        and not entry.runtime_data.history
    )
    print("pass contact persistence on reload, history limit and redaction")

    await hass.services.async_call(
        "ensemble",
        "favorite",
        {"room": "atrium", "command": "save", "name": "Channel test", "number": "7-2"},
        blocking=True,
        context=core.Context(user_id=admin.id),
    )


if __name__ == "__main__":
    if len(sys.argv) == 1:
        import subprocess

        with tempfile.TemporaryDirectory() as path:
            asyncio.run(lab(path))
            if not (BROWSER or STARTER):
                subprocess.run([sys.executable, "-Bu", __file__, path], check=True)
    else:
        asyncio.run(lab(sys.argv[1]))
