"""Drive fictional devices on the existing isolated HA fixtures. Run with the HA Python."""

import asyncio
import gc
import json
import os
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

from common import HERE, ROLES, distribution, public_only

# Workers may run concurrently. Leave the ordinary simulation's port free.
PORTS = {
    "indexed": 18261,
    "area": 18262,
    "watch": 18263,
    "hidden": 18264,
    "stress": 18265,
    "recovery": 18266,
    "catalog": 18267,
}


async def probe(hass, admin, normal, runtime, sessions):
    from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_USER
    from PIL import Image

    from custom_components.ensemble import const, websocket
    from custom_components.ensemble.registry import Access

    assert const.DATA.resolve().is_relative_to(Path(hass.config.config_dir).resolve())
    snapshot = websocket.snapshot
    view = snapshot(runtime, Access(runtime, admin))
    scene = view["pages"][view["home"]]
    av = scene["av"]
    player, tv = av["apple"], av["tv"]
    assert player in runtime.av_keys
    old = hass.states.get(player)
    initial = {
        **old.attributes,
        "media_title": "Episode start",
        "source": "YouTube",
        "app_name": "YouTube",
    }
    screen = hass.states.get(tv)
    hass.states.async_set(
        tv, "on", {**screen.attributes, "source": av["ports"]["apple"]}
    )
    hass.states.async_set(player, "playing", initial)
    timings = {role: [] for role in ROLES}
    targets = []

    def measure(*args, **kwargs):
        start = time.perf_counter()
        data = snapshot(*args, **kwargs)
        timings[ROLES[0 if data["admin"] else 1]].append(
            1000 * (time.perf_counter() - start)
        )
        return data

    async def light(call):
        entity = call.data["entity_id"]
        targets.append(entity)
        attrs = dict(hass.states.get(entity).attributes)
        if "brightness_pct" in call.data:
            attrs["brightness"] = round(call.data["brightness_pct"] * 2.55)
        hass.states.async_set(
            entity,
            "on" if call.service == "turn_on" else "off",
            attrs,
            context=call.context,
        )

    if runtime.config.get("discovery"):
        for name in ("turn_on", "turn_off"):
            hass.services.async_register("light", name, light)

    def collect():
        gc.collect()
        result = {
            "subscriptions": hass.bus.async_listeners().get(const.UPDATED, 0),
            "snapshot_ms": {
                role: distribution(times) for role, times in timings.items()
            },
            "targets": len(targets),
            "unique_targets": len(set(targets)),
        }
        if Path("/proc/self/statm").is_file():
            result["rss_bytes"] = int(
                Path("/proc/self/statm").read_text().split()[1]
            ) * os.sysconf("SC_PAGE_SIZE")
        for times in timings.values():
            times.clear()
        targets.clear()
        return result

    async def perform(request):
        op = request[0]
        if op == "subscriptions":
            return hass.bus.async_listeners().get(const.UPDATED, 0)
        if op == "collect":
            return collect()
        if op == "role":
            await hass.auth.async_update_user(
                normal, group_ids=[GROUP_ID_ADMIN if request[1] else GROUP_ID_USER]
            )
            return normal.is_admin
        if op == "art":
            logos = const.DATA / "logos"
            logos.mkdir(exist_ok=True)
            for key in view["catalog"]:
                for suffix, size in ((".png", (192, 96)), ("-icon.png", (128, 128))):
                    path = logos / (key + suffix)
                    if request[1]:
                        Image.new("RGB", size, "teal").save(path)
                    else:
                        path.unlink(missing_ok=True)
            await runtime.reload()
            return len(view["catalog"])
        if op == "reset":
            hass.states.async_set(player, "playing", initial)
            return True
        if op == "idle":
            await asyncio.sleep(request[1])
            return 0

        _, count, interval, offset = request
        assert op in {"position", "churn", "choices", "unrelated", "title"}
        start = time.monotonic()
        for step in range(count):
            await asyncio.sleep(max(0, start + step * interval - time.monotonic()))
            number = offset + step
            if op == "unrelated":
                hass.states.async_set("sensor.demo_performance", str(number))
                continue
            attrs = {**initial, "media_position": number}
            if op == "churn":
                attrs["source_list"] = [
                    *initial.get("source_list", []),
                    f"Unlisted {number}",
                ]
            if op == "choices":
                attrs["source_list"] = (
                    list(initial.get("source_list", []))
                    if number % 2 == 0
                    else ["Empty"]
                )
            if op in {"title", "choices"}:
                attrs["media_title"] = f"Episode {number}"
            hass.states.async_set(player, "playing", attrs)
        await asyncio.sleep(max(0, start + count * interval - time.monotonic()))
        return count

    with patch.object(websocket, "snapshot", measure):
        child = await asyncio.create_subprocess_exec(
            os.environ["BROWSER_PYTHON"],
            "-Bu",
            str(HERE / "live.py"),
            worker,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
        )
        try:
            # Only the local browser receives the short-lived sessions via a private pipe.
            child.stdin.write(json.dumps(sessions).encode() + b"\n")
            await child.stdin.drain()
            while line := await child.stdout.readline():
                reply = await perform(json.loads(line))
                child.stdin.write(json.dumps(reply).encode() + b"\n")
                await child.stdin.drain()
            if await child.wait():
                raise RuntimeError("Browser measurements failed")
        finally:
            child.stdin.close()
            if child.returncode is None:
                child.kill()
                await child.wait()


if __name__ == "__main__":
    public_only()
    worker = sys.argv.pop()
    sys.path.insert(0, str(HERE.parent))
    os.environ.update(ENSEMBLE_BROWSER="1", ENSEMBLE_STARTER="0")
    os.environ.pop("SNAPSHOT", None)
    import test_ha_integration as lab

    lab.PORT = PORTS[worker]
    lab.frontend_probe = probe
    if worker != "indexed":
        import test_area_scenes as area_scenes

        area_scenes.lab = lab
        lab.checks = area_scenes.check_area_scenes
    with tempfile.TemporaryDirectory() as temp:
        asyncio.run(lab.lab(temp))
