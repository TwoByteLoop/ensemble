"""Read a permission-scoped timeline from Recorder without a second event database."""

import logging
from bisect import bisect_right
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


def timeline(groups, states, start, *, history_start=None, restarts=()):
    """Fold concurrent changes together. The seed at the cutoff is never an event."""
    boundary = history_start or start
    rows = []
    latest = {}
    partial = False
    for key, ids in groups.items():
        last = dict.fromkeys(ids, "unknown")
        changes = []
        epochs = {}
        for eid in ids:
            samples = states.get(eid, [])
            if not samples or samples[0].last_updated > start:
                partial = True
            changes.extend((s.last_updated, eid, reading(s)) for s in samples)
        previous = "unknown"
        for when, batch in groupby(
            sorted(changes, key=itemgetter(0)), key=itemgetter(0)
        ):
            epoch = bisect_right(restarts, when)
            # State changes during a Recorder restart have no observed start.
            # Compare each source with its own previous reading, even for rooms.
            unobserved = False
            for _, eid, value in batch:
                if eid in epochs and epochs[eid] != epoch and value != last[eid]:
                    unobserved = True
                epochs[eid] = epoch
                last[eid] = value
            current = combine(last.values())
            if unobserved and current != previous:
                latest.pop(key, None)
            elif when > boundary and {previous, current} == {"off", "on"}:
                record = {"id": key, "state": current, "time": when.isoformat()}
                latest[key] = record
                if when > start:
                    rows.append(record)
            if current == "unknown":
                latest.pop(key, None)
            previous = current
    return {
        "rows": sorted(rows, key=itemgetter("time"), reverse=True),
        "partial": partial,
        "latest": latest,
    }


def collect(hass, groups, start, end):
    """Run both SQL and aggregation on Recorder's executor, away from the event loop."""
    from homeassistant.components.recorder.history import get_significant_states

    ids = sorted({i for group in groups.values() for i in group})
    if not ids:
        return {"rows": [], "partial": False}
    from homeassistant.components.recorder import get_instance

    recorder = get_instance(hass)
    # Keep the feed bounded. A second query is needed only for active groups
    # whose start is older than the feed. Never turn a cutoff seed into an event.
    oldest = min(start, end - timedelta(days=recorder.keep_days))
    restarts = []
    if getattr(recorder, "recorder_runs_manager", None) is not None:
        from homeassistant.components.recorder.db_schema import RecorderRuns
        from homeassistant.helpers.recorder import session_scope

        with session_scope(hass=hass, read_only=True) as session:
            starts = session.query(RecorderRuns.start).filter(
                RecorderRuns.start >= oldest, RecorderRuns.start <= end
            )
            restarts = sorted(
                stamp if stamp.tzinfo else stamp.replace(tzinfo=UTC)
                for (stamp,) in starts
            )
    states = get_significant_states(
        hass,
        start,
        end,
        ids,
        include_start_time_state=True,
        significant_changes_only=False,
    )
    result = timeline(groups, states, start, restarts=restarts)
    unresolved = {
        key: members
        for key, members in groups.items()
        if key not in result["latest"]
        and any(states.get(eid) and reading(states[eid][-1]) == "on" for eid in members)
    }
    if unresolved and oldest < start:
        needed = sorted({eid for members in unresolved.values() for eid in members})
        retained = get_significant_states(
            hass,
            oldest,
            end,
            needed,
            include_start_time_state=True,
            significant_changes_only=False,
        )
        recovered = timeline(
            unresolved, retained, start, history_start=oldest, restarts=restarts
        )
        result["latest"].update(recovered["latest"])
    return result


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
