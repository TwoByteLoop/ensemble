"""Validate scene-local labels, light zones and mood icons without modifying HA."""

import hashlib
import json

import probatio as v

# Only built-in symbols. Automatic mode omits the key, so renaming remains dynamic.
MOOD_ICONS = frozenset(
    {
        "moon",
        "bulb",
        "fire",
        "lotus",
        "clapper",
        "popcorn",
        "music",
        "game",
        "focus",
        "book",
        "dining",
        "heart",
        "party",
        "tree",
        "sparkles",
        "sunrise",
        "sunset",
        "night",
    }
)


def fields(entity):
    """Optional additions to a schema-3 scene's composition block."""
    return {
        v.Optional("controlNames"): {
            entity(r"(?:light|fan|switch)"): v.All(str, v.Length(min=1, max=64))
        },
        v.Optional("lightZones"): [
            {
                v.Required("name"): v.All(str, v.Length(min=1, max=48)),
                v.Required("area"): v.All(str, v.Length(min=1, max=160)),
                v.Required("ids"): v.All([entity("light")], v.Length(min=1)),
            }
        ],
    }


def _normalized(name):
    """Match a label independently of case and extra spacing."""
    return " ".join(name.casefold().split())


def _distinct(members, aliases, entities):
    """Known labels must be unambiguous inside a zone, even after an import."""
    seen = set()
    for eid in members:
        name = aliases.get(eid) or entities.get(eid, {}).get("name")
        if name:
            key = _normalized(name)
            if key in seen:
                raise ValueError(
                    "Use a distinct display name for each light in a zone."
                )
            seen.add(key)


def validate(spec, lights, areas):
    """Accept only references to controls already included in this scene."""
    aliases = spec.get("controlNames", {})
    if not aliases.keys() <= (
        lights.keys() | set(spec["fans"]) | set(spec["switches"])
    ):
        raise ValueError("Only controls in this scene can have a display name.")
    if any(not n.strip() or not n.isprintable() for n in aliases.values()):
        raise ValueError("Use a single line for each display name.")
    seen = set()
    assigned = set()
    for zone in spec.get("lightZones", []):
        name, area, members = zone["name"], zone["area"], zone["ids"]
        key = area, _normalized(name)
        if not key[1] or not name.isprintable() or key in seen:
            raise ValueError("Choose a distinct zone name in each room.")
        seen.add(key)
        if area not in areas or not members or not set(members) <= lights.keys():
            raise ValueError("Use only rooms and lights in this scene.")
        if assigned.intersection(members) or len(set(members)) != len(members):
            raise ValueError("A light can belong to only one lighting zone.")
        assigned.update(members)
        _distinct(members, aliases, lights)


def check_inventory(spec, entities):
    """At save time verify the selected area and the current HA labels."""
    for zone in spec.get("lightZones", []):
        if any(
            entities.get(eid, {}).get("area") != zone["area"] for eid in zone["ids"]
        ):
            raise ValueError("Choose lights assigned to the same room as the zone.")
        _distinct(zone["ids"], spec.get("controlNames", {}), entities)


def zone_key(zone):
    """An old client cannot switch a different group after reordering or editing."""
    identity = [zone["area"], zone["name"], sorted(zone["ids"])]
    return "zone-" + hashlib.sha256(json.dumps(identity).encode()).hexdigest()[:24]


def find_zone(spec, key):
    """Look up a configured group, never a client-supplied list of entities."""
    return next((z for z in spec.get("lightZones", []) if zone_key(z) == key), None)


def project(spec, page, devices):
    """Send only readable names, complete zones and permitted icon overrides."""
    layout, visible = page["composition"], page["lighting"]
    allowed = (
        {k for k in visible if k in devices and not devices[k].get("hidden")}
        | set(layout["fans"])
        | set(layout["switches"])
    )
    names = {k: v for k, v in spec.get("controlNames", {}).items() if k in allowed}
    if names:
        layout["controlNames"] = names
    zones = [
        {**zone, "key": zone_key(zone)}
        for zone in spec.get("lightZones", [])
        if zone["area"] in page["areas"]
        and set(zone["ids"]) <= allowed
        and all(visible.get(k, {}).get("area") == zone["area"] for k in zone["ids"])
    ]
    if zones:
        layout["lightZones"] = zones
    icons = {
        f"mood_{i}": mood["icon"]
        for i, mood in enumerate(spec["moods"], 1)
        if "icon" in mood and f"mood_{i}" in page["moodNames"]
    }
    if icons:
        page["moodIcons"] = icons
