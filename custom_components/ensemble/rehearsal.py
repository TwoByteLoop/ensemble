"""Build an administrator's temporary preview using only local registry metadata.

No persistence, activation, service calls or subscriptions. The only output is
a compact projection for the requesting administrator. Never log this object.
"""

import hashlib
import re
import secrets
from collections import defaultdict
from copy import deepcopy
from types import SimpleNamespace

from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr

from . import registry, scene_readings, studio

# A streaming box can identify itself as a TV. Treat uncertain endpoints as
# sources and leave the display slot empty. Do not probe the hardware.
_SOURCES = re.compile(
    r"(?i)\b(?:apple|android|google|fire)\s*tv\b|\b(?:cast|chromecast|roku|streamer)\b"
)
_KINDS = {"light", "fan", "switch", "media_player"}
_SALT = secrets.token_bytes(32)


def _key(value):
    """Use temporary join keys. Real registry IDs never become button arguments."""
    return hashlib.blake2s(str(value).encode(), key=_SALT, digest_size=12).hexdigest()


def _project(rooms, offline, saved):
    """Strip raw control, member and area keys after matching assignments."""
    for room in rooms:
        room["area"] = _key(room["area"])
        for row in room["controls"]:
            row["area"] = room["area"]
            row["key"] = _key(row["key"])
    for row in offline:
        row["area"] = _key(row["area"])
    for scene in saved:
        scene["area"] = _key(scene["area"])
        scene["areas"] = [_key(area) for area in scene["areas"]]
        scene["controls"] = [_key(eid) for eid in scene["controls"]]


def display(entry, name, kind):
    """A device class is required. A name alone never establishes a TV."""
    return (
        kind == "tv"
        and entry.platform not in {"apple_tv", "cast", "androidtv", "roku"}
        and not _SOURCES.search((entry.entity_id + " " + name).replace("_", " "))
    )


def rank(name, lights, fans, screens):
    """Favor useful combinations. Names are hints, never requirements."""
    score = min(7, lights) + 2 * bool(fans) + 6 * bool(screens)
    if re.search(
        r"bath|closet|garage|laundry|utility|entry|foyer|hall|stairs|attic|porch|outside|yard|pantry|corridor",
        name,
        re.IGNORECASE,
    ):
        return score, "Available in All Rooms"
    if re.search(
        r"^(living room|family room|living area|great room|lounge|den|sitting room)$",
        name,
        re.IGNORECASE,
    ):
        return score + 55, "Shared room with ready controls"
    if lights and screens:
        return score + 36, "Lighting and a display together"
    if (
        lights >= 2
        and re.search(r"bedroom|primary suite|main suite", name, re.IGNORECASE)
        and not re.search(r"guest|spare", name, re.IGNORECASE)
    ):
        return score + 28, "Several bedroom lights"
    if (
        lights >= 2
        and fans
        and re.search(r"office|workspace|study|studio|workroom", name, re.IGNORECASE)
    ):
        return score + 22, "Workspace lighting and a fan"
    return score, "Available room controls"


def _saved(config, access, by_id):
    """Describe real assignments, including moved and unavailable targets.

    Never turn a missing assignment into a new choice or guess a replacement.
    A saved page may span multiple physical areas.
    """
    result = []
    for key in access.pages:
        scene = config["scenes"].get(key)
        if not scene:
            continue
        area = scene["area"]
        areas = scene.get("areas") or [area]
        links = [
            *scene["lighting"],
            scene.get("fan"),
            *scene.get("_composition", {}).get("fans", []),
            *scene.get("_composition", {}).get("switches", []),
            (scene.get("av") or {}).get("tv"),
        ]
        controls, issues = [], []
        if scene.get("unresolved"):
            issues.append("The primary area could not be resolved.")
        for eid in filter(None, links):
            if not access.control(eid):
                continue
            row = by_id.get(eid)
            if not row:
                issues.append("A saved control needs review in Home Studio.")
            elif row["area"] not in (
                areas if row["kind"] == "light" or "_composition" in scene else [area]
            ):
                issues.append(row["name"] + " is outside its assigned area.")
            elif row["reason"] == "Offline":
                # Availability is a watch item, not a configuration task.
                continue
            elif row["reason"]:
                issues.append(row["name"] + " · " + row["reason"])
            else:
                controls.append(eid)
        result.append(
            {
                "name": scene["title"],
                "area": area,
                "areas": areas,
                "controls": controls,
                "issues": issues,
            }
        )
    return result


def scan(runtime, user, mode, *, details=False):
    """Run on the HA loop under the profile lock. Return no raw HA attributes."""
    if (
        mode not in ("fresh", "current")
        or not user.is_admin
        or not user.is_active
        or runtime.closed
    ):
        raise ValueError("Rehearsal is unavailable.")
    hass = runtime.hass
    # Inventory rebuilds modify the supplied config. Never lend the live one
    # to a preview, even on a fresh install with no published controls.
    config = deepcopy(runtime.config)
    if mode == "fresh":
        config["scenes"] = {}
        config["discovery"] = True
    config["starter"] = False
    controls = registry.inventory(hass, config)
    candidate = SimpleNamespace(
        hass=hass,
        config=config,
        devices=controls,
        closed=False,
        revision=runtime.revision,
    )
    access = registry.Access(candidate, user)
    source = studio.inventory(candidate, user)
    areas = ar.async_get(hass)
    floors = fr.async_get(hass)
    entities = er.async_get(hass)
    devices = dr.async_get(hass)
    rooms = {}
    for a in areas.async_list_areas():
        if not access.area(a.id):
            continue
        floor = floors.async_get_floor(a.floor_id) if a.floor_id else None
        rooms[a.id] = {
            "area": a.id,
            "name": a.name,
            "floor": floor.name if floor else "",
            "controls": [],
            "readings": [],
            "choices": [],
        }
    readings = {k: {"area": k, "readings": {}} for k in rooms}
    scene_readings.resolve(hass, readings, config["rooms"]["exclude"])
    sensors = defaultdict(list)
    valid_readings = set()
    unassigned = {}
    offline = []

    # Only the interactive admin view requests copyable IDs. Keep the
    # ordinary report anonymous, and never unmask a denied group member.
    def links(ids):
        if not details:
            return {}
        return {
            "refs": [
                eid
                for eid in ids
                if access.read(eid)
                and (eid.startswith("sensor.") or access.control(eid))
            ]
        }

    area_links = defaultdict(list)
    first_control = first_offline = ""
    by_id = {}
    withheld = defaultdict(int)
    names = defaultdict(list)
    groups = config.get("_group_members", {})
    for eid, item in source["entities"].items():
        entry = entities.async_get(eid)
        if not entry or entry.entity_category:
            continue
        area = item["area"]
        reason = item["reason"]
        name = str(item["name"])
        kind = entry.domain
        if (
            kind == "sensor"
            and area in rooms
            and not reason
            and item["kind"] in ("temperature", "humidity")
        ):
            parent = devices.async_get(entry.device_id) if entry.device_id else None
            if not scene_readings.is_air_monitor(parent) and not re.search(
                r"(?i)\b(?:dew point|setpoint|target|cpu|processor|battery|chip|internal|outdoor)\b",
                (eid + " " + name).replace("_", " "),
            ):
                sensors[area, item["kind"]].append((eid, name))
                valid_readings.add(eid)
        if kind not in _KINDS:
            continue
        if kind == "media_player":
            if not display(entry, name, item["kind"]):
                continue
            kind = "tv"
            if not area and not reason:
                reason = "Assign an area"
        if not access.control(eid):
            continue
        if reason == "Assign an area":
            if entry.platform == "group":
                # Membership cannot be validated without an effective area.
                continue
            if kind != "switch" or config.get("discovery"):
                # A single parent can expose many controllable endpoints.
                state = hass.states.get(eid)
                if (
                    state
                    and state.state not in ("unavailable", "unknown")
                    and not state.attributes.get("restored")
                ):
                    if kind != "switch" and not first_control:
                        first_control = name
                    unassigned.setdefault(entry.device_id or eid, name)
                    area_links[entry.device_id or eid].append(eid)
            continue
        if area not in rooms:
            continue
        device = controls.get(eid)
        if kind != "tv" and not device and not reason:
            reason = "Outside this profile"
        if entry.platform == "group" and eid not in groups:
            # Do not expose membership errors or counts for inaccessible groups.
            continue
        if reason and reason != "Offline":
            withheld[reason] += 1
            continue
        if device:
            name = str(device["name"])
        if eid in groups and any(
            entities.async_get(m).platform == "group" for m in groups[eid]
        ):
            withheld["Nested light groups need manual review"] += 1
            continue
        row = {"key": eid, "area": area, "kind": kind, "name": name, "reason": reason}
        by_id[eid] = row
        if reason:
            if kind != "switch" and not first_offline:
                first_offline = name
            if kind != "tv" or details:
                offline.append(
                    {
                        "name": name,
                        "area": area,
                        **({"kind": kind} if details else {}),
                        **links([eid]),
                    }
                )
            continue
        if eid in groups and any(entities.async_get(m).hidden_by for m in groups[eid]):
            # Membership stays server-side. A changed group must be reconsidered
            # after recheck, even if the visible name has stayed the same.
            row["group"] = _key((area, groups[eid]))
        if details and (eid in groups or len(names[area, kind, name.casefold()])):
            row.update(links([eid, *groups.get(eid, ())]))
        rooms[area]["controls"].append(row)
        # Prefer distinct display names. Flag only unresolved sibling labels.
        names[area, kind, name.casefold()].append(row)
    for matches in names.values():
        if len(matches) > 1:
            for row in matches:
                row["duplicate"] = True
                row.update(links([row["key"]]))
    for area, room in rooms.items():
        for metric in ("temperature", "humidity"):
            selected = readings[area]["_resolved_readings"].get(metric)
            options = sensors[area, metric]
            if (
                selected in valid_readings
                and access.read(selected)
                and selected in source["entities"]
                and not source["entities"][selected]["reason"]
            ):
                room["readings"].append(
                    {"metric": metric, "name": source["entities"][selected]["name"]}
                )
            elif len(options) == 1 and not getattr(
                areas.async_get_area(area), metric + "_entity_id", None
            ):
                room["readings"].append({"metric": metric, "name": options[0][1]})
            elif len(options) > 1:
                room["choices"].append(
                    {
                        "metric": metric,
                        "count": len(options),
                        **links(e for e, _ in options),
                    }
                )
        ready = [row["kind"] for row in room["controls"] if not row.get("group")]
        score, why = rank(
            room["name"], ready.count("light"), ready.count("fan"), ready.count("tv")
        )
        room.update(score=score, why=why, utility=why == "Available in All Rooms")
    ordered = sorted(rooms.values(), key=lambda r: (-r["score"], r["name"].casefold()))
    saved = _saved(config, access, by_id) if mode == "current" else []
    _project(ordered, offline, saved)
    return {
        "mode": mode,
        "revision": runtime.revision,
        "rooms": ordered,
        "hasFloors": bool(list(floors.async_list_floors())),
        "offline": offline,
        "unassigned": list(unassigned.values()),
        **(
            {
                "scope": [
                    len(
                        {
                            a.floor_id
                            for a in areas.async_list_areas()
                            if a.id in rooms and a.floor_id
                        }
                    ),
                    len(rooms),
                    sum(
                        1
                        for entry in entities.entities.values()
                        if not entry.disabled and access.read(entry.entity_id)
                    ),
                ],
                "unassignedRefs": [
                    links(area_links[k]).get("refs", []) for k in unassigned
                ],
            }
            if details
            else {}
        ),
        "firstControl": first_control,
        "firstOffline": first_offline,
        "withheld": dict(withheld),
        "saved": saved,
    }
