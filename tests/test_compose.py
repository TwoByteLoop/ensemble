"""Run a fresh Compose transaction and control only fictional HA devices."""

import asyncio
import json
import os
import shutil
import tempfile
from pathlib import Path

import test_ha_integration as lab
from homeassistant import core
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_USER
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr


async def exercise(hass, entry, path):
    """Authorization, exact button membership, Max, a real backup and recovery."""
    from custom_components.ensemble import (
        execution_history,
        lighting,
        profile_api,
        registry,
        scene_preview,
        studio,
        websocket,
    )

    rt = entry.runtime_data
    owner = await hass.auth.async_create_user("Admin", group_ids=[GROUP_ID_ADMIN])
    guest = await hass.auth.async_create_user("Viewer", group_ids=[GROUP_ID_USER])
    api = profile_api.ProfileView(hass)
    areas = ar.async_get(hass)
    a = areas.async_create("Gallery").id
    b = areas.async_create("Terrace").id
    labels = lr.async_get(hass)
    label = labels.async_get_label_by_name("Ensemble") or labels.async_create(
        "Ensemble"
    )
    ents = er.async_get(hass)

    def add(kind, name, area, approved=False):
        eid = ents.async_get_or_create(
            kind, "lab", name, original_name=name, suggested_object_id="demo_" + name
        ).entity_id
        ents.async_update_entity(
            eid, area_id=area, labels={label.label_id} if approved else set()
        )
        hass.states.async_set(
            eid,
            "off",
            {"supported_color_modes": ["brightness"]} if kind == "light" else {},
        )
        return eid

    l1, l2, l3 = (
        add("light", "frame", a),
        add("light", "porch", b),
        add("light", "unused", a),
    )
    f1, f2 = add("fan", "high", a), add("fan", "low", b)
    s1, s2 = add("switch", "plug", b, True), add("switch", "other", a)
    sent = []

    async def fake(call):
        eid = call.data["entity_id"]
        sent.append(eid)
        attrs = dict(hass.states.get(eid).attributes)
        attrs["brightness"] = round(2.55 * call.data.get("brightness_pct", 100))
        hass.states.async_set(
            eid,
            "on" if call.service == "turn_on" else "off",
            attrs,
            context=call.context,
        )

    for domain in ("light", "fan", "switch"):
        for service in ("turn_on", "turn_off"):
            hass.services.async_register(domain, service, fake)

    async def command(op, actor=owner, **kwargs):
        await hass.services.async_call(
            "ensemble",
            "set_lighting",
            {"room": "gallery", "operation": op, **kwargs},
            blocking=True,
            context=core.Context(user_id=actor.id),
        )

    async def denied(task):
        try:
            await task
        except (HomeAssistantError, ValueError):
            return
        raise AssertionError("Unexpected authorization")

    await lab.wait_for_inventory(rt)
    scan = studio.inventory(rt, owner)
    assert scan["entities"][s2]["reason"] and not scan["entities"][s1]["reason"]
    kwargs = {"studio_area": a, "studio_revision": rt.revision, "level": 100}
    await denied(command("studio_test", guest, device=l1, **kwargs))
    await denied(command("studio_test", device=s2, **kwargs))
    await denied(command("studio_test", device=l2, **kwargs))
    assert not sent
    await command("studio_test", device=l1, **kwargs)
    await command("studio_test", device=l1, **{**kwargs, "level": 0})
    assert sent == [l1, l1]
    sent.clear()
    raw = await hass.async_add_executor_job(studio.load, profile_api.DATA)
    comp = {
        "lights": [l1],
        "fans": [f1, f2],
        "fan_button": [f2],
        "switches": [s1],
        "switch_button": [s1],
        "moods": [
            {"name": "Cue " + str(i), "levels": {l1: 10 * i}} for i in range(1, 6)
        ],
    }
    scene = {
        "title": "Gallery",
        "areas": [a, b],
        "background": raw["photos"][0],
        "composition": comp,
        "lights": [{"entity": l1}, {"entity": l2, "max": 70}],
    }

    def payload():
        return json.dumps(
            {
                "revision": rt.revision,
                "digest": raw["digest"],
                "order": ["gallery"],
                "home": "gallery",
                "scenes": {"gallery": scene},
            }
        ).encode()

    def change(token=None, user=owner):
        return api.change(rt, user, payload(), "", token, is_studio=True)

    await denied(change(user=guest))
    comp["lights"].append(l3)
    await denied(change())
    comp["lights"].remove(l3)

    # A draft uses the same projection as a saved scene. A preview token
    # cannot substitute for administrator access or explicit enablement.
    async def preview(action, actor=owner, **fields):
        request = dict(action=action, **fields)
        return await scene_preview.handle(rt, actor, json.dumps(request).encode())

    draft = dict(page="gallery", **json.loads(payload()))
    await denied(preview("open", guest, **draft))
    opened = await preview("open", **draft)
    assert opened["image"] and rt.config["starter"] and not sent
    token = opened["token"]
    toggle = {
        "token": token,
        "service": "set_lighting",
        "data": {"room": "gallery", "operation": "toggle"},
    }
    await denied(preview("command", **toggle))
    await denied(preview("live", guest, token=token, enabled=True))
    assert not sent
    await preview("live", token=token, enabled=True)
    await preview("command", **toggle)
    assert sent == [l1]
    await preview("command", **toggle)
    assert sent == [l1, l1]
    current = rt.previews[token].view
    with execution_history.Run(
        current,
        registry.Access(current, owner),
        core.Context(user_id=owner.id),
        "gallery",
        "audio",
        "volume",
        transient=True,
    ) as pending:
        await preview("live", token=token, enabled=False)
        await denied(preview("command", **toggle))
        await preview("live", token=token, enabled=True)
        await denied(pending.send(l1, "light.turn_off"))
        assert sent == [l1, l1] and not rt.closed and not rt.previews[token].view.closed
        await preview("live", token=token, enabled=False)
    await preview("close", token=token)
    await denied(preview("refresh", token=token))
    assert not rt.previews and rt.config["starter"]
    sent.clear()
    review = await change()
    assert rt.config["starter"] and not sent
    await denied(change("invalid"))
    saved = await change(review["token"])
    assert not sent

    def projected():
        return websocket.snapshot(rt, registry.Access(rt, owner))["pages"]["gallery"]

    assert projected() == opened["snapshot"]["pages"]["gallery"]
    assert projected()["presets"] == [f"mood_{i}" for i in range(1, 6)] + ["max"]
    assert projected()["composition"]["fan_button"] == [f2]
    await command("toggle")
    assert sent == [l1]
    await command("dim", level=55)
    assert lighting.level(rt, l1) == 55 and not lighting.level(rt, l2)
    await command("fans")
    await command("switches")
    await command("mood_5")
    assert lighting.level(rt, l1) == 50
    await command("max")
    assert lighting.level(rt, l1) == 100 and lighting.level(rt, l2) == 70
    await command("off")
    assert (
        lighting.level(rt, s1) and lighting.level(rt, f2) and not lighting.level(rt, f1)
    )
    assert not set(sent) & {s2, l3, f1}
    await denied(command("studio_test", device=l1, **kwargs))
    await denied(
        command(
            "studio_test",
            guest,
            device=l1,
            **{**kwargs, "studio_revision": rt.revision},
        )
    )
    assert await hass.config_entries.async_reload(entry.entry_id)
    rt = entry.runtime_data
    assert projected()["moodNames"]["mood_5"] == "Cue 5"
    rollback = await api.change(rt, owner, b"", saved["backup"], None)
    await api.change(rt, owner, b"", saved["backup"], rollback["token"])
    assert rt.config["starter"]
    if lab.BROWSER:
        import aiohttp

        base = f"http://127.0.0.1:{lab.PORT}"

        async def auth(user):
            ref = await hass.auth.async_create_refresh_token(user, client_id=base + "/")
            return hass.auth.async_create_access_token(ref)

        async def probe(_hass, _admin, _normal, _rt, users):
            browser = await asyncio.create_subprocess_exec(
                os.getenv("BROWSER_PYTHON", "python3"),
                "-Bu",
                str(lab.ROOT / "tests" / "test_compose_ui.py"),
                stdin=asyncio.subprocess.PIPE,
            )
            await browser.communicate(json.dumps(users[0]).encode())
            assert browser.returncode == 0

        sent.clear()
        lab.frontend_probe = probe
        await lab.verify_frontend(owner, aiohttp, auth, base, hass, json, guest, rt)
        assert not sent, "Editing or saving sent an equipment command"
    print(
        "PASS Compose activation, exact device sets, live dimming, fans, switches, five moods, Max, permissions, reload and rollback"
    )


if __name__ == "__main__":
    if lab.BROWSER:
        import subprocess
        import sys

        subprocess.run(
            [sys.executable, "-Bu", str(Path(__file__).with_name("test_setup.py"))],
            check=True,
        )
    lab.PORT = 18227
    lab.checks = exercise
    with tempfile.TemporaryDirectory() as folder:
        shutil.copytree(
            lab.ROOT / "custom_components",
            Path(folder) / "custom_components",
            ignore=shutil.ignore_patterns("userdata"),
        )
        asyncio.run(lab.lab(folder))
