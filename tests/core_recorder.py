"""Exercise the Recorder path in a disposable HA process with SQLite and local contacts."""

import asyncio
import tempfile
from datetime import UTC, datetime, timedelta

import ha_integration_lab as lab
from homeassistant.components.recorder import get_instance


async def check(hass, entry, path):
    from custom_components.ensemble.activity import collect

    recorder = get_instance(hass)
    ids = ["binary_sensor.first_probe", "binary_sensor.second_probe"]
    groups = {"room": ids, "single": [ids[0]]}
    first = datetime.now(UTC) - timedelta(seconds=1)

    async def put(i, state):
        hass.states.async_set(ids[i], state)
        await asyncio.sleep(0.08)
        return hass.states.get(ids[i]).last_changed

    async def inspect(start):
        await recorder.async_block_till_done()
        return await recorder.async_add_executor_job(
            collect, hass, groups, start, datetime.now(UTC)
        )

    await put(0, "off")
    await put(1, "off")
    start = await put(0, "on")
    cutoff = datetime.now(UTC)
    await put(1, "on")
    await put(0, "off")
    response = await inspect(cutoff)
    assert [v["id"] for v in response["rows"]] == ["single"], response
    when = datetime.fromisoformat(response["latest"]["room"]["time"])
    assert abs((when - start).total_seconds()) < 0.001, (response, start)
    print(
        "PASS pre-feed timing across live handoff, separate single contact and no seed event"
    )
    await put(1, "unavailable")
    await put(1, "on")
    response = await inspect(first)
    assert "room" not in response["latest"], response
    assert [v["state"] for v in response["rows"] if v["id"] == "room"] == ["on"], (
        response
    )
    print(
        "PASS Recorder retains last event while suppressing duration and false availability transitions"
    )
    await put(1, "off")
    response = await inspect(first)
    assert response["latest"]["room"]["state"] == "off"
    print("PASS confirmed vacancy clears the aggregate after recovery")


if __name__ == "__main__":
    lab.BROWSER = True
    lab.STARTER = False
    lab.checks = check
    with tempfile.TemporaryDirectory() as path:
        asyncio.run(lab.lab(path))
