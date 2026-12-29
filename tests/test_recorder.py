"""Exercise the Recorder path in a disposable HA process with SQLite and local contacts."""

import asyncio
import tempfile
from datetime import UTC, datetime, timedelta

import aiohttp
import test_ha_integration as lab
from homeassistant.components.recorder import get_instance


async def reload_history(hass):
    """Read the same authenticated wire payload as a newly opened panel."""
    user = await hass.auth.async_create_user("History", group_ids=[lab.GROUP_ID_USER])
    base = f"http://127.0.0.1:{hass.config.api.port}"
    token = await hass.auth.async_create_refresh_token(user, client_id=base + "/")
    async with (
        aiohttp.ClientSession() as session,
        session.ws_connect(base + "/api/websocket") as conn,
    ):
        await conn.receive_json()
        await conn.send_json(
            {"type": "auth", "access_token": hass.auth.async_create_access_token(token)}
        )
        assert (await conn.receive_json())["type"] == "auth_ok"
        await conn.send_json({"id": 1, "type": "ensemble/activity"})
        response = await asyncio.wait_for(conn.receive_json(), 10)
        assert response["success"], response
        return response["result"]


async def check(hass, entry, path):
    """Exercise retained occupancy readings in local HA with its real Recorder."""
    from custom_components.ensemble.activity import collect

    recorder = get_instance(hass)
    rt = entry.runtime_data
    room = "@occupancy/galley"
    ids = rt.occupancy.groups["galley"]["sensors"]
    groups = {room: ids, "single": [ids[0]]}
    first = datetime.now(UTC) - timedelta(seconds=1)

    async def put(i, state):
        """Post a reading for the indexed sensor in the simulated room."""
        hass.states.async_set(ids[i], state)
        # Space the synthetic history samples. Recorder completion is checked separately.
        await asyncio.sleep(0.08)
        return hass.states.get(ids[i]).last_changed

    async def inspect(start):
        """Wait for Recorder to catch up before checking the current history response."""
        await recorder.async_block_till_done()
        return await recorder.async_add_executor_job(
            collect, hass, groups, start, datetime.now(UTC)
        )

    # Clear all three sensors, then hand off occupancy between two of them. The room remains
    # occupied while either sensor is active.
    await put(0, "off")
    await put(1, "off")
    await put(2, "off")
    start = await put(0, "on")
    cutoff = datetime.now(UTC)
    second = await put(1, "on")
    left = await put(0, "off")
    response = await inspect(cutoff)
    assert [v["id"] for v in response["rows"]] == ["single"], response
    when = datetime.fromisoformat(response["latest"][room]["time"])
    assert abs((when - start).total_seconds()) < 0.001, (response, start)
    members = response["contributors"][room]
    assert members[2] is None
    for record, stamp in zip(members[:2], [left, second], strict=True):
        assert (
            abs((datetime.fromisoformat(record["time"]) - stamp).total_seconds())
            < 0.001
        )
    assert not any(eid in str(response) for eid in ids)
    print(
        "PASS pre-feed timing across live handoff, separate single contact and no seed event"
    )
    await put(1, "unavailable")
    await put(1, "on")
    response = await inspect(first)
    assert room not in response["latest"], response
    assert response["contributors"][room][1] is None
    assert [v["state"] for v in response["rows"] if v["id"] == room] == ["on"], response
    print(
        "PASS Recorder retains last event while suppressing duration and false availability transitions"
    )
    clear = await put(1, "off")
    response = await inspect(datetime.now(UTC))
    assert response["rows"] == []
    assert response["latest"][room]["state"] == "off"
    assert (
        abs(
            (
                datetime.fromisoformat(response["latest"][room]["time"]) - clear
            ).total_seconds()
        )
        < 0.001
    )
    assert response["contributors"][room][0] == members[0]
    assert response["contributors"][room][1]["time"] == response["latest"][room]["time"]
    print("PASS pre-feed clearance and ordered sensor timestamps, no synthetic clock")

    rt.contacts.clear()
    rt.occupancy.confirmed.clear()
    refreshed = await reload_history(hass)
    assert refreshed["revision"] == rt.revision
    assert refreshed["latest"][room] == response["latest"][room]
    assert refreshed["contributors"][room] == response["contributors"][room]
    assert not any(eid in str(refreshed) for eid in ids)
    print("PASS authenticated recovery with empty live clocks and no raw member IDs")


if __name__ == "__main__":
    lab.BROWSER = True
    lab.STARTER = False
    lab.checks = check
    with tempfile.TemporaryDirectory() as path:
        asyncio.run(lab.lab(path))
