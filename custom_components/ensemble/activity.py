"""Read a permission-scoped timeline from Recorder without a second event database."""

import logging
from datetime import UTC, datetime, timedelta
from itertools import groupby
from operator import itemgetter

import probatio as v
from homeassistant.components import websocket_api

from .const import DOMAIN
from .occupancy import combine, reading
from .registry import Access


def sources(rt, user):
    """Never allow callers to submit arbitrary entity IDs or partial presence groups."""
    access = Access(rt, user)
    if "security" not in access.pages:
        return {}
    result = {
        eid: [eid]
        for ids in rt.config["security"]["groups"].values()
        for eid in ids
        if access.read(eid)
    }
    for area, group in rt.occupancy.groups.items():
        if access.area(area) and all(access.read(i) for i in group["sensors"]):
            result["@occupancy/" + area] = list(group["sensors"])
    return result


def timeline(groups, states, start):
    """Fold concurrent changes together. The seed at the cutoff is never an event."""
    rows = []
    partial = False
    for key, ids in groups.items():
        last = dict.fromkeys(ids, "unknown")
        changes = []
        for eid in ids:
            samples = states.get(eid, [])
            if not samples or samples[0].last_updated > start:
                partial = True
            changes.extend((s.last_updated, eid, reading(s)) for s in samples)
        previous = "unknown"
        for when, batch in groupby(
            sorted(changes, key=itemgetter(0)), key=itemgetter(0)
        ):
            for _, eid, value in batch:
                last[eid] = value
            current = combine(last.values())
            if when > start and {previous, current} == {"off", "on"}:
                rows.append({"id": key, "state": current, "time": when.isoformat()})
            previous = current
    return {
        "rows": sorted(rows, key=itemgetter("time"), reverse=True),
        "partial": partial,
    }


def collect(hass, groups, start, end):
    """Run both SQL and aggregation on Recorder's executor, away from the event loop."""
    from homeassistant.components.recorder.history import get_significant_states

    ids = sorted({i for group in groups.values() for i in group})
    if not ids:
        return {"rows": [], "partial": False}
    states = get_significant_states(
        hass, start, end, ids, include_start_time_state=True
    )
    return timeline(groups, states, start)


@websocket_api.websocket_command({v.Required("type"): "ensemble/activity"})
@websocket_api.async_response
async def ws_activity(hass, connection, msg):
    """Read the configured window on demand. Recheck access after the asynchronous read."""
    rt = hass.data.get(DOMAIN)
    if not rt or "security" not in Access(rt, connection.user).pages:
        connection.send_error(msg["id"], "unauthorized", "Security is unavailable")
        return
    groups = sources(rt, connection.user)
    revision = rt.revision
    end = datetime.now(UTC)
    start = end - timedelta(hours=rt.config["security"]["max_age_hours"])
    result = {"rows": [], "unavailable": True}
    if "recorder" in hass.config.components:
        try:
            from homeassistant.components.recorder import get_instance

            result = await get_instance(hass).async_add_executor_job(
                collect, hass, groups, start, end
            )
        except Exception:
            logging.getLogger(__name__).exception("Could not load Recorder activity")
    if (
        hass.data.get(DOMAIN) is not rt
        or rt.revision != revision
        or not connection.user.is_active
        or sources(rt, connection.user) != groups
    ):
        connection.send_error(
            msg["id"], "stale", "Access changed during history retrieval"
        )
        return
    connection.send_result(msg["id"], result)
