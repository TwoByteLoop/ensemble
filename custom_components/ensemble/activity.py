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
    contributors = {}
    partial = False
    for key, ids in groups.items():
        last = dict.fromkeys(ids, "unknown")
        changes = []
        initial = {}
        for eid in ids:
            samples = states.get(eid, [])
            if not samples or samples[0].last_updated > start:
                partial = True
            for sample in samples:
                when, value = sample.last_updated, reading(sample)
                changes.append((when, eid, value))
                if restarts:
                    epoch = bisect_right(restarts, when)
                    initial.setdefault(epoch, {}).setdefault(eid, value)
        since = {}
        previous = "unknown"
        last_epoch = None
        for when, batch in groupby(
            sorted(changes, key=itemgetter(0)), key=itemgetter(0)
        ):
            epoch = bisect_right(restarts, when)
            if last_epoch is not None and epoch != last_epoch:
                # Devices can reconnect in any order. A new active member
                # cannot silently bridge a different sensor's downtime.
                # Only unchanged readings can preserve a pre-restart start.
                for eid, value in last.items():
                    if initial[epoch].get(eid) != value:
                        last[eid] = "unknown"
                        since.pop(eid, None)
                previous = combine(last.values())
                if previous == "unknown":
                    latest.pop(key, None)
            last_epoch = epoch
            for _, eid, value in batch:
                old = last[eid]
                if old != value:
                    since.pop(eid, None)
                    if when > boundary and {old, value} == {"off", "on"}:
                        since[eid] = {"state": value, "time": when.isoformat()}
                last[eid] = value
            current = combine(last.values())
            if when > boundary and {previous, current} == {"off", "on"}:
                record = {"id": key, "state": current, "time": when.isoformat()}
                latest[key] = record
                if when > start:
                    rows.append(record)
            if current == "unknown":
                latest.pop(key, None)
            previous = current
        if key.startswith("@occupancy/"):
            # Keep the authorized snapshot order. Do not disclose physical
            # entity IDs or add member events to the room-level activity feed.
            contributors[key] = [since.get(eid) for eid in ids]
    return {
        "contributors": contributors,
        "rows": sorted(rows, key=itemgetter("time"), reverse=True),
        "partial": partial,
        "latest": latest,
    }


def collect(hass, groups, start, end, occupancy_ids=()):
    """Run both SQL and aggregation on Recorder's executor, away from the event loop."""
    from homeassistant.components.recorder.history import get_significant_states

    ids = sorted({i for group in groups.values() for i in group})
    if not ids:
        return {"rows": [], "partial": False}
    from homeassistant.components.recorder import get_instance

    recorder = get_instance(hass)
    # The display window limits events. A current interval can be older.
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
    if oldest >= start:
        return result

    # A known start for the room says nothing about a quiet member's clock.
    # Recover the complete group only when its aggregate is unresolved.
    unresolved = {}
    for key, ids in groups.items():
        members = result["contributors"].get(key)
        if key not in result["latest"] and (
            members is not None
            or key in occupancy_ids
            or any(states.get(e) and reading(states[e][-1]) == "on" for e in ids)
        ):
            unresolved[key] = ids
        elif members and (
            missing := [
                eid
                for eid, record in zip(ids, members, strict=True)
                if record is None
                and states.get(eid)
                and reading(states[eid][-1]) != "unknown"
            ]
        ):
            unresolved[key] = missing
    if not unresolved:
        return result

    # At most one additional batched read, stopping at the display cutoff.
    # Recorder uses an exclusive end. Include a real change exactly at the
    # cutoff and discard the synthetic state at that time from the first read.
    needed = sorted({eid for members in unresolved.values() for eid in members})
    try:
        retained = get_significant_states(
            hass,
            oldest,
            start + timedelta(microseconds=1),
            needed,
            include_start_time_state=True,
            significant_changes_only=False,
        )
    except Exception:
        # An interrupted backfill must not discard the verified recent feed.
        logging.getLogger(__name__).exception("Could not load older Recorder history")
        result["partial"] = True
        return result
    for eid in needed:
        retained.setdefault(eid, []).extend(
            sample for sample in states.get(eid, ()) if sample.last_updated > start
        )
    recovered = timeline(
        unresolved, retained, start, history_start=oldest, restarts=restarts
    )
    for key, ids in unresolved.items():
        if key not in result["latest"] and key in recovered["latest"]:
            result["latest"][key] = recovered["latest"][key]
        if key in recovered["contributors"]:
            found = dict(zip(ids, recovered["contributors"][key], strict=True))
            result["contributors"][key] = [
                record or found.get(eid)
                for eid, record in zip(
                    groups[key], result["contributors"][key], strict=True
                )
            ]
    return result


def match_live(rt, result):
    """A delayed Recorder commit must not resurrect stale or unavailable readings."""
    for eid in rt.occupancy.direct:
        event = result.get("latest", {}).get(eid)
        if event and (
            eid in rt.occupancy.uncertain
            or event["state"] != reading(rt.hass.states.get(eid))
            or rt.contacts.get(eid, {}).get("uncertain")
        ):
            result["latest"].pop(eid)
    for key, rows in result.get("contributors", {}).items():
        area = key.removeprefix("@occupancy/")
        current = rt.occupancy.state(area)
        event = result["latest"].get(key)
        if event and (
            current != event["state"]
            or area in rt.occupancy.uncertain_rooms
            or rt.contacts.get(key, {}).get("uncertain")
        ):
            result["latest"].pop(key)
        for i, eid in enumerate(rt.occupancy.groups[area]["sensors"]):
            if rows[i] and (
                rows[i]["state"] != rt.occupancy.values[eid]
                or eid in rt.occupancy.uncertain
            ):
                rows[i] = None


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
    direct = rt.occupancy.direct.intersection(groups)
    end = datetime.now(UTC)
    start = end - timedelta(hours=rt.config["security"]["max_age_hours"])
    result = {"rows": [], "unavailable": True}
    if "recorder" in hass.config.components:
        try:
            from homeassistant.components.recorder import get_instance

            result = await get_instance(hass).async_add_executor_job(
                collect, hass, groups, start, end, direct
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
    match_live(rt, result)
    result["revision"] = revision
    connection.send_result(msg["id"], result)
