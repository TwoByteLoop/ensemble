"""Scene-scoped, permission-checked equipment inventory for Compose.

The API returns a projection of registry entries and existing HA state. It cannot
operate any device. The check variant only consults the registry and permissions.
"""

import hashlib
import json
import re
from collections import Counter, defaultdict

from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from . import discovery_evidence as evidence
from . import equipment, registry
from .const import VERSION

MAX_BODY = 128 * 1024
MAX_ENTRIES = 512


def parse(data):
    """Explicit requested areas and exceptions only. Empty means no areas."""
    try:
        request = json.loads(data)
        if not isinstance(request, dict) or request.keys() - {
            "areas",
            "include",
            "ignore",
            "check",
        }:
            raise ValueError
        areas, include, ignore = (
            request.get(key, []) for key in ("areas", "include", "ignore")
        )
        check = request.get("check", False)
        if not isinstance(check, bool):
            raise TypeError
        for values in (areas, include, ignore):
            if (
                not isinstance(values, list)
                or len(values) > MAX_ENTRIES
                or not all(equipment.text(v, 256) for v in values)
            ):
                raise ValueError
        return set(areas), set(include), set(ignore), check
    except (ValueError, TypeError, RecursionError):
        raise ValueError("Check the discovery request.") from None


def scope(runtime, user, areas, include, ignore):
    """Authorize before reading player state, including every companion remote."""
    hass = runtime.hass
    access = registry.Access(runtime, user)
    devices = dr.async_get(hass)
    omit = lr.async_get(hass).async_get_label_by_name("Ensemble Exclude")
    outside = runtime.config["rooms"]["exclude"]
    rows = {}
    ignored = {}
    records = {}
    provider_counts = Counter()
    parent_counts = Counter()
    for entry in er.async_get(hass).entities.values():
        if entry.domain not in {"media_player", "remote"}:
            continue
        area = er.async_get_effective_area_id(hass, entry)
        # An excluded player cannot donate its remote to a sibling. Use only
        # registry-level parent/provider counts for this negative check, without
        # exposing any hidden row, name, identifier or reading to the client.
        if entry.domain == "media_player" and entry.device_id:
            provider_counts[entry.device_id, area, entry.platform] += 1
            parent_counts[entry.device_id] += 1
        eid = entry.entity_id
        identity = equipment.identity(entry)
        if (
            (
                entry.domain == "media_player"
                and area not in areas
                and eid not in include
                and identity not in include
            )
            or not access.area(area)
            or not access.control(eid)
            or eid in outside
            or entry.hidden_by
            or entry.disabled
            or entry.entity_category
            or not identity
        ):
            continue
        device = devices.async_get(entry.device_id) if entry.device_id else None
        if (
            (entry.device_id and not device)
            or (device and device.disabled_by)
            or (
                omit
                and (
                    omit.label_id in entry.labels
                    or (device and omit.label_id in device.labels)
                )
            )
        ):
            continue
        row = {
            "area": area,
            "areaSource": "entity"
            if entry.area_id
            else "device"
            if area
            else "unassigned",
            "identity": identity,
            "device": equipment.identity(device) or identity,
            "name": entry.name
            or entry.original_name
            or (device and (device.name_by_user or device.name))
            or eid,
            "platform": entry.platform,
        }
        if identity in ignore or eid in ignore:
            if entry.domain == "media_player":
                ignored[eid] = row
            continue
        rows[eid] = row
        records[eid] = (entry, device)
    # Never return a remote on its own or one attached only to an ignored player.
    parents = defaultdict(list)
    for eid, row in rows.items():
        if eid.startswith("media_player."):
            parents[row["device"], row["area"]].append(row["platform"])
    for eid in tuple(rows):
        if not eid.startswith("remote."):
            continue
        row = rows[eid]
        entry = records[eid][0]
        related = parents.get((row["device"], row["area"]), [])
        if not related or (
            len(related) < parent_counts[entry.device_id]
            and (
                entry.platform not in related
                or provider_counts[entry.device_id, row["area"], entry.platform] != 1
            )
        ):
            del rows[eid], records[eid]
    if len(rows) > MAX_ENTRIES:
        raise ValueError("Too many equipment entries. Check fewer rooms at a time.")
    return rows, records, ignored


def compatible(left, right):
    """A Cast or Android interface can supplement a player, TV or audio endpoint."""
    a, b = left["platform"], right["platform"]
    if (
        a == b
        or left["area"] != right["area"]
        or {a, b}
        & {
            "group",
            "blackbird",
            "xbox",
            "playstation_network",
            "directv",
            *evidence.SERVICES,
        }
    ):
        return False
    if "cast" in (a, b):
        return True
    return {a, b} <= {
        "androidtv",
        "androidtv_remote",
        "braviatv",
        "webostv",
        "samsungtv",
    } and bool({a, b} & evidence.CAST_VIEWS)


def hardware(device):
    """Use only local typed comparisons. Never send connection values to the card."""
    if not device:
        return set()
    return {
        (kind, value.casefold())
        for kind, value in device.connections
        if kind in {"mac", "zigbee", "bluetooth"} and isinstance(value, str) and value
    }


def metadata_key(row, entry, device):
    """Conservative fallback when two integrations have no shared connection."""
    if not device or not row["area"] or row["platform"] not in evidence.CAST_VIEWS:
        return None
    model = device.model or getattr(device, "model_id", None)
    if not evidence.clean(device.manufacturer) or not evidence.clean(model):
        return None
    # Use the same registry-only evidence in scan and authorization-only mode.
    base = entry.name or entry.original_name or device.name_by_user or device.name or ""
    name = re.sub(r"[\W_]+", " ", base.casefold()).strip()
    name = re.sub(r"(?: google)? cast$| android tv remote$", "", name)
    if not name or name in {"default", "unknown"}:
        return None
    return (
        row["area"],
        name,
        device.manufacturer.strip().casefold(),
        model.strip().casefold(),
    )


def pairings(rows, records, by_device):
    """Resolve unique pairs only. Never transitively merge ambiguous identities."""
    keys = defaultdict(set)
    metadata = defaultdict(set)
    for device_id, ids in by_device.items():
        device = records[ids[0]][1]
        for key in hardware(device):
            keys[key].add(device_id)
        for eid in ids:
            if token := metadata_key(rows[eid], records[eid][0], device):
                metadata[token].add(device_id)
    candidates = defaultdict(set)
    blocked = set()
    for index in (keys, metadata):
        for owners in index.values():
            if len(owners) > 2:
                blocked.update(owners)
                continue
            if len(owners) != 2:
                continue
            a, b = sorted(owners)
            if len(by_device[a]) != 1 or len(by_device[b]) != 1:
                continue
            left, right = by_device[a][0], by_device[b][0]
            if not compatible(rows[left], rows[right]):
                continue
            if index is metadata and "cast" not in (
                rows[left]["platform"],
                rows[right]["platform"],
            ):
                continue
            first, second = hardware(records[left][1]), hardware(records[right][1])
            if first and second and not first.intersection(second):
                continue
            candidates[a].add(b)
            candidates[b].add(a)
    return {
        key: min(key, other)
        for key, matches in candidates.items()
        if len(matches) == 1
        for other in matches
        if len(candidates[other]) == 1 and {key, other}.isdisjoint(blocked)
    }


def relate(rows, records):
    """Count hardware once while preserving independently controlled endpoints."""
    by_device = defaultdict(list)
    remotes = defaultdict(list)
    record_ids = {}
    for eid, row in rows.items():
        device = row["device"]
        row["equipment"] = record_ids.setdefault(device, len(record_ids) + 1)
        (remotes if eid.startswith("remote.") else by_device)[device].append(eid)
    paired = pairings(rows, records, by_device)
    physical = defaultdict(list)
    for device, ids in by_device.items():
        physical[paired.get(device, device)].extend(ids)

    next_output = 0
    for n, ids in enumerate(physical.values(), 1):
        cast = {eid for eid in ids if rows[eid]["platform"] == "cast"}
        others = [eid for eid in ids if rows[eid]["platform"] != "cast"]
        platform_count = Counter((rows[p]["area"], rows[p]["platform"]) for p in ids)
        # A receiver's Cast view is an interface on the chassis. It cannot
        # identify a specific output, even when other zones leave the scan.
        receiver = any(
            rows[p]["platform"] in {"onkyo", "yamaha_musiccast", "denonavr", "yamaha"}
            or (
                (records[p][0].device_class or records[p][0].original_device_class)
                == "receiver"
                and rows[p]["platform"]
                not in {"roku", "directv", "playstation_network"}
            )
            for p in others
        )
        combine = (
            not receiver and len(ids) == 2 and compatible(rows[ids[0]], rows[ids[1]])
        )
        for i, eid in enumerate(ids):
            row = rows[eid]
            service = row["platform"] in {"group", *evidence.SERVICES}
            row["physical"] = None if service else n
            row["interfaceOnly"] = eid in cast and receiver
            if row["interfaceOnly"]:
                row["endpoint"] = None
            else:
                if not combine or not i:
                    next_output += 1
                row["endpoint"] = next_output
            # A remote on a shared bridge belongs only to its own interface.
            options = [
                rid
                for rid in remotes[row["device"]]
                if rows[rid]["area"] == row["area"]
            ]
            if len(others) > 1 or (len(ids) > 1 and not combine):
                options = [
                    rid
                    for rid in options
                    if rows[rid]["platform"] == row["platform"]
                    and platform_count[row["area"], row["platform"]] == 1
                ]
            row["remotes"] = options

    # An ambiguous or excluded player's companion cannot remain available
    # as a fallback simply because another output on the same bridge remains.
    assigned = {rid for row in rows.values() for rid in row.get("remotes", ())}
    for eid in tuple(rows):
        if eid.startswith("remote.") and eid not in assigned:
            del rows[eid]


def check_companions(rows):
    """Read availability only after filtering every inaccessible companion."""
    for eid, row in rows.items():
        if eid.startswith("remote."):
            continue
        options = row["remotes"]
        if len(options) == 1:
            remote = rows[options[0]]
            if remote["available"]:
                row["remote"] = options[0]
                row["remoteStatus"] = "available"
            elif remote["state"] == "unavailable" and not remote["restored"]:
                row["remoteStatus"] = "unavailable"
            else:
                row["remoteStatus"] = "unknown"
        else:
            row["remoteStatus"] = "multiple" if options else ""
        # Group membership is volatile. No hidden or out-of-area member IDs.
        row["members"] = [
            member
            for member in row["members"]
            if member in rows and member.startswith("media_player.")
        ]


def scan(runtime, user, data):
    """Return one coherent, non-persistent projection. No registry mutation."""
    if runtime.closed or not user.is_admin or not user.is_active:
        raise ValueError("Administrator access required.")
    areas, include, ignore, check = parse(data)
    rows, records, ignored = scope(runtime, user, areas, include, ignore)
    relate(rows, records)
    if not check:
        for eid, row in rows.items():
            entry, device = records[eid]
            evidence.populate(runtime.hass, entry, device, row)
        check_companions(rows)
    else:
        for row in rows.values():
            row.pop("name")
    context = runtime.entry.entry_id
    home = hashlib.sha256(context.encode()).hexdigest()
    owner = hashlib.sha256((context + "|" + user.id).encode()).hexdigest()
    return {
        "entities": rows,
        "ignored": ignored,
        "revision": runtime.revision,
        "version": VERSION,
        "home": home,
        "owner": owner,
        "diagnostics": bool(re.fullmatch(r"0\.14\.0b(?:[6-9]|[1-9][0-9]+)", VERSION)),
    }
