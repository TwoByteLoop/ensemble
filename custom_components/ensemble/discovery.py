"""Build directory, safety groups and Atmosphere from the HA registries."""

from collections import defaultdict

from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr

from . import scene_readings

# Only HA classes with an unambiguous meaning qualify. In particular,
# generic opening, presence and motion are not aliases for occupancy.
GROUPS = {
    "doors": "door",
    "windows": "window",
    "garage": "garage",
    "smoke": "smoke",
    "water": "water",
    "occupancy": "occupancy",
}
CONTACTS = {
    "door": "doors",
    "window": "windows",
    "garage_door": "garage",
    "carbon_monoxide": "smoke",
    "smoke": "smoke",
    "moisture": "water",
    "occupancy": "occupancy",
}
AIR = {
    "carbon_dioxide": "CO₂",
    "pm25": "PM2.5",
    "aqi": "AQI",
    "volatile_organic_compounds": "VOC",
    "volatile_organic_compounds_parts": "VOC",
    "nitrogen_dioxide": "NO₂",
}


def rebuild(hass, configuration, omit, excluded):
    """Compute membership on registry changes. No helper entities or automations."""
    areas = ar.async_get(hass)
    floors = fr.async_get(hass)
    devices = dr.async_get(hass)
    # Rebuild the directory from scratch. A room removed in HA must disappear even when a scene
    # still mentions its former name.
    directory = configuration["directory"] = {}
    rooms = configuration["rooms"]
    rooms["floor_order"] = [
        floor_entry.name for floor_entry in floors.async_list_floors()
    ]
    rooms["floor_order"].append("Other")
    readings = {}
    for area_entry in areas.async_list_areas():
        floor = (
            floors.async_get_floor(area_entry.floor_id) if area_entry.floor_id else None
        )
        directory[area_entry.id] = {
            "name": area_entry.name,
            "floor": floor.name if floor else "Other",
            "icon": area_entry.icon or "",
        }
        readings[area_entry.id] = {"area": area_entry.id, "readings": {}}
    scene_readings.resolve(hass, readings, rooms["exclude"])
    groups = {key: [] for key in GROUPS}
    labels = {}
    locations = {}
    classes = {}
    native_icons = {}
    presence = {}
    # Collect each area’s air measurements by type. A new area starts with an empty dictionary
    # the first time we reference it.
    air = defaultdict(dict)
    for registry_entry in er.async_get(hass).entities.values():
        if registry_entry.domain not in ("sensor", "binary_sensor"):
            continue
        parent = (
            devices.async_get(registry_entry.device_id)
            if registry_entry.device_id
            else None
        )
        if (
            excluded(registry_entry, parent, omit)
            or registry_entry.entity_category
            or registry_entry.entity_id in rooms["exclude"]
        ):
            continue
        area = er.async_get_effective_area_id(hass, registry_entry)
        if area not in directory:
            continue
        state = hass.states.get(registry_entry.entity_id)
        attrs = state.attributes if state else {}
        kind = (
            registry_entry.device_class
            or registry_entry.original_device_class
            or attrs.get("device_class")
        )
        if registry_entry.domain == "sensor":
            metric = _air_metric(registry_entry, parent, kind, attrs)
            if metric:
                air[area].setdefault(metric, registry_entry.entity_id)
            continue
        group = CONTACTS.get(kind)
        if group == "occupancy":
            presence.setdefault(area, {"name": directory[area]["name"], "sensors": []})[
                "sensors"
            ].append(registry_entry.entity_id)
        elif group:
            locations[registry_entry.entity_id] = area
            groups[group].append(registry_entry.entity_id)
            classes[registry_entry.entity_id] = kind
            if (
                icon := registry_entry.icon
                or attrs.get("icon")
                or registry_entry.original_icon
            ):
                native_icons[registry_entry.entity_id] = icon
            labels[registry_entry.entity_id] = (
                attrs.get("friendly_name")
                or registry_entry.name
                or registry_entry.original_name
                or directory[area]["name"] + " " + group
            )
    configuration["security"].update(
        groups=groups,
        labels=labels,
        locations=locations,
        classes=classes,
        native_icons=native_icons,
        types=GROUPS,
        occupancy_sources=presence,
    )
    _publish_climate(configuration, rooms, directory, readings, air)


def _air_metric(registry_entry, parent, kind, attrs):
    """Return the display label for an air reading or None to omit it."""
    metric = AIR.get(kind)
    # Providers spell micrograms and cubic meters in several different ways.
    # Compare normalized units so a particle count never becomes a mass.
    unit = (
        str(attrs.get("unit_of_measurement") or "")
        .casefold()
        .replace("µ", "μ")
        .replace("³", "3")
        .replace(" ", "")
        .replace("^", "")
    )
    mass = unit in ("μg/m3", "ug/m3", "mg/m3", "ng/m3", "g/m3")
    if kind == "pm25" and not mass:
        return None
    if (
        not kind
        and mass
        and registry_entry.entity_id.endswith("_air_pm_2_5mm_weight_concentration")
    ):
        metric = "PM2.5"
    # Some air monitors report unitless indices with no HA class.
    if not metric and scene_readings.is_air_monitor(parent):
        key = (
            registry_entry.translation_key
            or registry_entry.original_name
            or registry_entry.entity_id
        ).lower()
        metric = next(
            (
                name
                for token, name in (
                    ("nox", "NOx"),
                    ("voc", "VOC"),
                    ("aqi", "AQI"),
                )
                if token in key and "quality" not in key
            ),
            None,
        )
    return metric


def _publish_climate(configuration, rooms, directory, readings, air):
    """Group sensors by floor and keep HA’s configured display order."""
    apps = configuration["apps"]
    apps["air"] = {
        directory[area_id]["name"]: metrics for area_id, metrics in air.items()
    }
    climate = defaultdict(list)
    outside = apps.get("atmosphere", {}).get("outside", "Outside")
    for key, room in directory.items():
        sensors = readings[key]["_resolved_readings"]
        if sensors or key in air:
            climate[room["floor"]].append(
                dict(
                    name=room["name"],
                    area=key,
                    compare=False,
                    outside=outside in (room["name"], key),
                    **sensors,
                )
            )
    apps["climate"] = [
        {"name": floor_name, "rows": climate[floor_name]}
        for floor_name in dict.fromkeys(rooms["floor_order"])
        if floor_name in climate
    ]
