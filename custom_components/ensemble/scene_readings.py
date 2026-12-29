"""Choose environmental sources at registry refresh, never on every state update."""

import re
from collections import defaultdict

from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

_METRICS = ("temperature", "humidity")


def is_air_monitor(device) -> bool:
    """Keep AIR-1 measurements for air quality, independent of entity renames."""
    if device is None:
        return False
    for model in (device.model, getattr(device, "model_id", None)):
        if model and re.search(r"\bair[\s_-]*1\b", model, re.IGNORECASE):
            return True
    return False


def resolve(hass, scenes: dict, exclusions=()) -> None:
    """Prefer explicit YAML, then HA's selected area sensor, then a unique candidate.

    For a combined scene the first declared area owns the heading. Never average
    across the areas, substitute an arbitrary sensor, or write to HA's registry.
    An explicit thermostat can serve multiple rooms. Each user's permissions
    are still applied in the websocket snapshot before IDs leave the server.
    """
    areas = ar.async_get(hass)
    devices = dr.async_get(hass)
    candidates = defaultdict(list)
    blocked = set(exclusions)
    omit = lr.async_get(hass).async_get_label_by_name("Ensemble Exclude")
    # Only collect candidates from areas used by scenes. This also avoids repeating a complete
    # registry scan for every scene.
    requested = {s["area"] for s in scenes.values()}
    for entry in er.async_get(hass).entities.values():
        if entry.domain != "sensor":
            continue
        device = devices.async_get(entry.device_id) if entry.device_id else None
        if (
            entry.entity_id in blocked
            or entry.platform == "group"
            or is_air_monitor(device)
            or entry.hidden_by
            or entry.disabled
            or (device and device.disabled_by)
            or (
                omit
                and (
                    omit.label_id in entry.labels
                    or (device and omit.label_id in device.labels)
                )
            )
        ):
            blocked.add(entry.entity_id)
            continue
        if entry.entity_category:
            continue
        area_id = er.async_get_effective_area_id(hass, entry)
        if area_id not in requested:
            continue
        kind = entry.device_class or entry.original_device_class
        if not kind and (state := hass.states.get(entry.entity_id)):
            kind = state.attributes.get("device_class")
        if kind in _METRICS:
            candidates[area_id, kind].append(entry.entity_id)

    for scene in scenes.values():
        readings = scene["readings"]
        area = areas.async_get_area(scene["area"])
        auto = {}
        for kind in _METRICS:
            if (
                kind in readings
                or "zone" in readings
                or not area
                or kind in scene.get("_composition", {}).get("hide", ())
            ):
                continue
            preferred = getattr(area, kind + "_entity_id", None)
            matches = candidates[area.id, kind]
            if preferred:
                if preferred in blocked:
                    continue
                sensor = er.async_get(hass).async_get(preferred)
                if (
                    sensor
                    and not sensor.disabled
                    and sensor.domain == "sensor"
                    and not sensor.entity_category
                    and er.async_get_effective_area_id(hass, sensor) == area.id
                    and preferred in matches
                ):
                    auto[kind] = preferred
            elif len(matches) == 1:
                auto[kind] = matches[0]
        # Always rebuild on edits, including clearing an area sensor selection.
        scene["_resolved_readings"] = {
            **auto,
            **{
                k: v
                for k, v in readings.items()
                if k not in _METRICS or v not in blocked
            },
        }
