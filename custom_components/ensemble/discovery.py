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


def rebuild(hass, cfg, omit, excluded):
    """Compute membership on registry changes. No helper entities or automations."""
    areas = ar.async_get(hass)
    floors = fr.async_get(hass)
    devices = dr.async_get(hass)
    directory = cfg["directory"] = {}
    rooms = cfg["rooms"]
    rooms["floor_order"] = [f.name for f in floors.async_list_floors()]
    rooms["floor_order"].append("Other")
    readings = {}
    for a in areas.async_list_areas():
        floor = floors.async_get_floor(a.floor_id) if a.floor_id else None
        directory[a.id] = {
            "name": a.name,
            "floor": floor.name if floor else "Other",
            "icon": a.icon or "",
        }
        readings[a.id] = {"area": a.id, "readings": {}}
    scene_readings.resolve(hass, readings, rooms["exclude"])
    groups = {key: [] for key in GROUPS}
    labels = {}
    locations = {}
    classes = {}
    native_icons = {}
    presence = {}
    air = defaultdict(dict)
    for e in er.async_get(hass).entities.values():
        if e.domain not in ("sensor", "binary_sensor"):
            continue
        parent = devices.async_get(e.device_id) if e.device_id else None
        if (
            excluded(e, parent, omit)
            or e.entity_category
            or e.entity_id in rooms["exclude"]
        ):
            continue
        area = er.async_get_effective_area_id(hass, e)
        if area not in directory:
            continue
        state = hass.states.get(e.entity_id)
        attrs = state.attributes if state else {}
        kind = e.device_class or e.original_device_class or attrs.get("device_class")
        if e.domain == "sensor":
            metric = AIR.get(kind)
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
                continue
            if (
                not kind
                and mass
                and e.entity_id.endswith("_air_pm_2_5mm_weight_concentration")
            ):
                metric = "PM2.5"
            # Some air monitors report unitless indices with no HA class.
            if not metric and scene_readings.is_air_monitor(parent):
                key = (e.translation_key or e.original_name or e.entity_id).lower()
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
            if metric:
                air[area].setdefault(metric, e.entity_id)
            continue
        group = CONTACTS.get(kind)
        if group == "occupancy":
            presence.setdefault(area, {"name": directory[area]["name"], "sensors": []})[
                "sensors"
            ].append(e.entity_id)
        elif group:
            locations[e.entity_id] = area
            groups[group].append(e.entity_id)
            classes[e.entity_id] = kind
            if icon := e.icon or attrs.get("icon") or e.original_icon:
                native_icons[e.entity_id] = icon
            labels[e.entity_id] = (
                attrs.get("friendly_name")
                or e.name
                or e.original_name
                or directory[area]["name"] + " " + group
            )
    cfg["security"].update(
        groups=groups,
        labels=labels,
        locations=locations,
        classes=classes,
        native_icons=native_icons,
        types=GROUPS,
        occupancy_sources=presence,
    )
    apps = cfg["apps"]
    apps["air"] = {directory[k]["name"]: v for k, v in air.items()}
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
        {"name": f, "rows": climate[f]}
        for f in dict.fromkeys(rooms["floor_order"])
        if f in climate
    ]
