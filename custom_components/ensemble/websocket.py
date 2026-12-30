"""Small household snapshot. Entity states already travel on the HA connection."""

import hashlib
import logging

import probatio as v
from aiohttp import web
from homeassistant.components import websocket_api
from homeassistant.components.http import KEY_HASS_USER, HomeAssistantView
from homeassistant.core import callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.helpers.json import json_bytes

from . import (
    audio_systems,
    entertainment,
    equipment_view,
    repairs,
    scene_options,
    setup_tools,
    soundbar,
)
from .const import DOMAIN, VERSION
from .contracts import Profile, Snapshot
from .registry import Access, running
from .schema import photo, weather_area


def watch_ids(data) -> list[str]:
    """Collect dependencies only from typed, authorized fields, never from text or paths."""
    # Only changes to entities on this list need a local repaint. A set keeps each ID once even
    # if several pages display it.
    ids = set(data["devices"]) | set(data["running"])
    if data["weather"]:
        ids.add(data["weather"])
    for page in data["pages"].values():
        ids.update(page.get("readings", {}).values())
        for system in page.get("entertainment", {}).get("systems", []):
            ids.update((system["id"], system["volume"], system["output"]))
            ids.update(row["id"] for row in system["sources"])
        av = page.get("av", {})
        ids.update(
            av[k]
            for k in (
                "tv",
                "apple",
                "google",
                "cast",
                "appleRemote",
                "googleRemote",
                "appleKeyboardFocus",
            )
            if k in av
        )
        if "audio" in av:
            ids.add(av["audio"]["entity"])
            ids.update(av["audio"].get("routes", {}).values())
        for entries in page.get("groups", {}).values():
            ids.update(entries)
        for group in page.get("climate", []):
            for row in group["rows"]:
                ids.update((row["temp"], row["humidity"]))
        for sensors in page.get("air", {}).values():
            ids.update(sensors.values())
    return sorted(e for e in ids if e and not e.startswith("@"))


def scene_page(runtime, access, key: str, data, missing) -> dict:
    """Project only permitted area readings and complete groups of controllable lights."""
    configuration = runtime.config
    devices = data["devices"]
    source = configuration["scenes"][key]
    visible_page = {
        field_id: field_value
        for field_id, field_value in source.items()
        if not field_id.startswith("_")
        and field_id
        not in ("lighting", "readings", "fan", "av", "nearby", "areas", "entertainment")
    }
    visible_page["nearby"] = [a for a in source["nearby"] if access.area(a)]
    # Scene membership must survive partial labeling. Nearby is separate.
    areas = source.get(
        "areas",
        [
            source["area"],
            *(field_value["area"] for field_value in source["lighting"].values()),
        ],
    )
    visible_page["areas"] = [area for area in dict.fromkeys(areas) if access.area(area)]
    visible_page["readings"] = {
        field_id: field_value
        for field_id, field_value in source.get(
            "_resolved_readings", source["readings"]
        ).items()
        if access.read(field_value)
    }
    if (
        source.get("fan") in devices
        and devices[source["fan"]]["area"] == source["area"]
    ):
        visible_page["fan"] = source["fan"]
    visible_page["lighting"] = {
        field_id: field_value
        for field_id, field_value in source["lighting"].items()
        if field_id in devices
        and devices[field_id]["kind"] == "light"
        and field_value["area"] == devices[field_id]["area"]
    }
    if configuration.get("discovery"):
        visible_page["lighting"] = {
            entity_id: {**item, "name": item["name"] or devices[entity_id]["name"]}
            for entity_id, item in visible_page["lighting"].items()
        }
    visible_page["complete"] = (
        bool(visible_page["lighting"])
        and len(visible_page["lighting"]) == len(source["lighting"])
        and all(devices[field_id]["control"] for field_id in visible_page["lighting"])
    )
    visible_page["presets"] = [
        p for p in source["presets"] if access.allowed("presets", p)
    ]
    if spec := source.get("_composition"):
        # Never expose an inaccessible member or silently operate a subset.
        subset = spec["lights"]
        layout = {"lights": [eid for eid in subset if eid in visible_page["lighting"]]}
        for kind, name in (("fan", "fans"), ("switch", "switches")):
            allowed = [
                eid
                for eid in spec[name]
                if eid in devices
                and devices[eid]["kind"] == kind
                and devices[eid]["area"] in visible_page["areas"]
                and not devices[eid].get("hidden")
            ]
            layout[name] = allowed
            button = kind + "_button"
            members = spec[button]
            layout[button] = (
                members
                if all(eid in allowed and devices[eid]["control"] for eid in members)
                else []
            )
        visible_page["composition"] = layout
        visible_page["moodNames"] = {
            f"mood_{i}": m["name"]
            for i, m in enumerate(spec["moods"], 1)
            if f"mood_{i}" in visible_page["presets"]
        }
        scene_options.project(spec, visible_page, devices)
        visible_page["controls"] = (["lights"] if layout["lights"] else []) + [
            k for k in ("fan", "switch") if layout[k + "_button"]
        ]
    if access.admin:
        missing.extend(
            field_id
            for field_id in source["lighting"]
            if field_id not in visible_page["lighting"]
        )
        if "fan" in source and "fan" not in visible_page:
            missing.append(source["fan"])
    if shared := source.get("entertainment"):
        systems = equipment_view.listing(
            access, shared, configuration.get("equipment", {})
        )
        if systems["systems"]:
            visible_page["entertainment"] = systems
    elif (av := source.get("av")) and entertainment.readable(access, av):
        attach_av(runtime, access, key, av, visible_page, data)
    if key in runtime.moods and runtime.moods[key]["name"] in visible_page["presets"]:
        data["moods"][key] = runtime.moods[key]["name"]
    return visible_page


def apple_keyboard_focus(runtime, access, player: str) -> str | None:
    """Match HA's Apple TV keyboard sensor even after either entity is renamed."""
    registry = er.async_get(runtime.hass)
    source = registry.async_get(player)
    if (
        not source
        or source.platform != "apple_tv"
        or not source.config_entry_id
        or not source.device_id
        or source.disabled
        or player in runtime.config["rooms"]["exclude"]
    ):
        return None
    device = dr.async_get(runtime.hass).async_get(source.device_id)
    omit = lr.async_get(runtime.hass).async_get_label_by_name("Ensemble Exclude")
    if (
        not device
        or device.disabled_by
        or (omit and (omit.label_id in device.labels or omit.label_id in source.labels))
    ):
        return None
    # HA hides some keyboard sensors in dashboards. This passive signal is
    # never a control. Enforce HA permissions and explicit exclusions below.
    fields = [
        e.entity_id
        for e in er.async_entries_for_device(registry, source.device_id)
        if e.device_id == source.device_id
        and e.domain == "binary_sensor"
        and e.platform == "apple_tv"
        and e.translation_key == "keyboard_focused"
        and e.config_entry_id == source.config_entry_id
        and not e.disabled
        and not (omit and omit.label_id in e.labels)
        and e.entity_id not in runtime.config["rooms"]["exclude"]
        and access.read(e.entity_id)
    ]
    # One match gives a known keyboard target. Ambiguous matches leave the manual keyboard
    # button available.
    return fields[0] if len(fields) == 1 else None


def attach_av(runtime, access, key: str, equipment, visible_page, data):
    """Expose AV display data, omitting receiver signals and hardware command strings."""
    configuration = runtime.config
    visible_page["av"] = {
        option_id: option_value
        for option_id, option_value in equipment.items()
        if option_id
        not in (
            "airplaySignal",
            "castSignal",
            "receiverApps",
            "soundbar",
            "audioOutput",
            "systemVol",
            "systemOut",
            "volumeVia",
        )
    }
    allowed_av = visible_page["av"]
    allowed_av["equipment"] = [
        player
        for player in ("tv", "apple", "google")
        if equipment.get(player)
        and access.allowed("activities", player)
        and access.control(equipment[player])
        and (
            (player == "tv" and equipment.get("adapter") == "lg")
            or (
                player != "tv"
                and equipment.get(player + "Remote")
                and access.control(equipment[player + "Remote"])
            )
        )
    ]
    if access.allowed("activities", "live"):
        allowed_av["favorites"] = setup_tools.favorites(runtime, key, equipment)
    else:
        allowed_av["channels"] = []
    target = soundbar.endpoint(equipment)
    if "systemVol" in equipment:
        if route := audio_systems.projection(access, equipment):
            allowed_av["audio"] = route
    elif target and access.allowed("activities", "audio") and access.control(target):
        mapping = equipment.get("soundbar", {})
        allowed_av["audio"] = {
            "entity": target,
            "fallback": "soundbar" not in equipment and "volumeVia" not in equipment,
            "ir": "remote" in mapping,
            "mute": bool(mapping.get("mute")),
        }
    if access.admin:
        # A missing, configured player can be reassigned in Studio. Do not
        # mistake an offline or sleeping player for a broken assignment.
        player = equipment.get("soundbar", {}).get("player")
        if (
            player
            and access.read(player)
            and runtime.hass.states.get(player) is None
            and er.async_get(runtime.hass).async_get(player) is None
        ):
            allowed_av["audioMappingMissing"] = True
        allowed_av["incoming"] = [
            x
            for x in ("cast", "airplay")
            if equipment.get(x + "Signal") or equipment.get("receiverApps", {}).get(x)
        ]

    def read(entity_id: str | None, attr=None):
        """Return only feedback the current viewer can read."""
        state = runtime.hass.states.get(entity_id) if entity_id else None
        if not state:
            return None if attr else "unknown"
        return state.attributes.get(attr) if attr else state.state

    allowed_av.update(
        entertainment.capabilities(equipment, configuration["catalog"], access, read)
    )
    if "apple" in allowed_av["commands"] and (
        focus := apple_keyboard_focus(runtime, access, equipment["apple"])
    ):
        allowed_av["appleKeyboardFocus"] = focus
    allowed_av["inputs"] = {
        option_id: option_value
        for option_id, option_value in equipment["inputs"].items()
        if option_id in allowed_av["sources"]
    }
    allowed_av["ports"] = {
        option_id: option_value
        for option_id, option_value in equipment["ports"].items()
        if option_id in allowed_av["sources"]
    }
    allowed_av["googleApps"] = [
        option_id
        for option_id in equipment["googleApps"]
        if access.allowed("activities", option_id)
    ]
    for field in ("sceneApps", "hidden"):
        if field in allowed_av:
            allowed_av[field] = [
                k for k in equipment[field] if access.allowed("activities", k)
            ]
    if "labels" in equipment:
        allowed_av["labels"] = {
            k: v for k, v in equipment["labels"].items() if k in allowed_av["sources"]
        }
    allowed_av.pop("appPlayer", None)
    allowed_av.pop("wakeProxy", None)
    data["catalog"] = {
        option_id: option_value
        for option_id, option_value in configuration["catalog"].items()
        if access.allowed("activities", option_id)
    }
    if key in runtime.pending and access.allowed("activities", runtime.pending[key][1]):
        data["pending"][key] = runtime.pending[key][1]
        allowed_av["stage"] = getattr(runtime.pending[key][0], "stage", "")
    if key in getattr(runtime, "launch_ids", {}):
        allowed_av["launchId"] = runtime.launch_ids[key]
    if key in runtime.selected and access.allowed("activities", runtime.selected[key]):
        data["selected"][key] = runtime.selected[key]


def utility_page(runtime, access, key: str, data) -> dict:
    """Utility pages share framing but never inherit other pages' private data."""
    configuration = runtime.config
    source_page = configuration[key]
    visible_page = {
        k: source_page[k]
        for k in [
            "title",
            "background",
            "icon",
            "short",
            "focus",
            "focus_y",
            "wide_y",
        ]
        if k in source_page
    }
    if key == "security":
        add_security(source_page, visible_page, data, access, runtime)
    elif key == "apps":
        add_apps(source_page, visible_page, data, access, runtime)
    return visible_page


def add_security(source_page, visible_page, data, access, runtime) -> None:
    """Filter IDs first, then labels and transitions keyed by that approved set."""
    visible_page["groups"] = {
        lookup_key: [sensor_id for sensor_id in ids if access.read(sensor_id)]
        for lookup_key, ids in source_page["groups"].items()
    }
    visible_page["groups"] = {
        lookup_key: item_value
        for lookup_key, item_value in visible_page["groups"].items()
        if item_value
        or (
            lookup_key == "occupancy"
            and any(
                access.area(area) and all(access.read(e) for e in g["sensors"])
                for area, g in source_page["occupancy_sources"].items()
            )
        )
    }
    visible_page["types"] = {
        lookup_key: source_page["types"].get(lookup_key, "activity")
        for lookup_key in visible_page["groups"]
    }
    visible = {e for ids in visible_page["groups"].values() for e in ids}
    visible_page["labels"] = {
        lookup_key: item_value
        for lookup_key, item_value in source_page["labels"].items()
        if lookup_key in visible
    }
    for field in ("classes", "native_icons"):
        visible_page[field] = {
            lookup_key: item_value
            for lookup_key, item_value in source_page.get(field, {}).items()
            if lookup_key in visible
        }
    visible_page["max_age_hours"] = source_page["max_age_hours"]
    visible_page["locations"] = {
        entity_id: area
        for entity_id, area in source_page.get("locations", {}).items()
        if entity_id in visible and access.area(area)
    }
    data["events"] = {
        lookup_key: item_value
        for lookup_key, item_value in runtime.contacts.items()
        if lookup_key in visible
    }


def add_apps(source_page, visible_page, data, access, runtime) -> None:
    """A hidden sheet must also withhold the rows that populate it."""
    visible_page["items"] = [
        x
        for x in source_page["items"]
        if x.get("enabled", True)
        and (access.admin or (x.get("sheet") != "setup" and not x.get("admin")))
        and access.allowed("apps", x["name"])
    ]
    sheets = {i.get("sheet") for i in visible_page["items"]}
    if "active" in sheets:
        data["running"] = running(runtime, access)
        from homeassistant.helpers import entity_registry as er

        registry = er.async_get(runtime.hass)
        data["runningAreas"] = {
            id: er.async_get_effective_area_id(runtime.hass, registry.async_get(id))
            for id in data["running"]
        }
    if "calendar" in sheets:
        calendar = source_page.get("calendar", {})
        visible_page["calendar"] = {
            **calendar,
            "entities": [
                entity_id
                for entity_id in calendar.get("entities", [])
                if access.read(entity_id)
            ],
        }
    if "atmosphere" in sheets:
        visible_page["atmosphere"] = source_page["atmosphere"]
        sheets.update(("climate", "air"))
    visible_page["comparison_days"] = source_page["comparison_days"]
    visible_page["climate"] = []
    for g in source_page["climate"] if "climate" in sheets else []:
        rows = []
        for row in g["rows"]:
            if row.get("area") and not access.area(row["area"]):
                continue
            stem = "sensor." + row.get("stem", "")
            temp = row.get("temperature") or row.get(
                "thermostat", stem + "_temperature" if "stem" in row else ""
            )
            hum = row.get("humidity", stem + "_humidity" if "stem" in row else "")
            if temp and not access.read(temp):
                temp = ""
            if hum and not access.read(hum):
                hum = ""
            if (
                temp
                or hum
                or any(
                    access.read(x)
                    for x in source_page["air"].get(row["name"], {}).values()
                )
            ):
                rows.append(
                    {
                        "name": row["name"],
                        "area": row.get("area", ""),
                        "outside": row.get("outside", False),
                        "temp": temp,
                        "zone": row.get("zone", g.get("zone", "")),
                        "humidity": hum,
                        "compare": row.get("compare", False),
                    }
                )
        if rows:
            visible_page["climate"].append({"name": g["name"], "rows": rows})
    blocked_air = {
        row["name"]
        for g in source_page["climate"]
        for row in g["rows"]
        if row.get("area") and not access.area(row["area"])
    }
    visible_page["air"] = {
        name: {k: v for k, v in vals.items() if access.read(v)}
        for name, vals in source_page["air"].items()
        if "air" in sheets
        and name not in blocked_air
        and any(access.read(v) for v in vals.values())
    }
    if "comparison_title" in source_page and sum(
        r["compare"] and bool(r["temp"])
        for g in visible_page["climate"]
        for r in g["rows"]
    ) == sum(
        r.get("compare", False) for g in source_page["climate"] for r in g["rows"]
    ):
        visible_page["comparison_title"] = source_page["comparison_title"]


def snapshot(runtime, access: Access) -> Snapshot:
    """Project identity and capabilities before filling individual page records."""
    # Start with the allowed page order, fill in those pages, then restrict the remaining
    # history and artwork to that same view.
    data = navigation_snapshot(runtime, access)
    populate_pages(runtime, access, data)
    finalize_snapshot(runtime.config, data)
    return data


def navigation_snapshot(runtime, access: Access) -> Snapshot:
    """Build the smallest payload allowed for this signed-in user."""
    configuration = runtime.config
    devices = access.devices(runtime)
    for entity_id, device in devices.items():
        if device.get("dim"):
            device["min"], device["max"] = configuration.get("limits", {}).get(
                entity_id, (0, 100)
            )
    visible_areas = {item_value["area"] for item_value in devices.values()}
    for lookup_key, scene in configuration["scenes"].items():
        if lookup_key in access.pages:
            visible_areas.update(
                area_id
                for area_id in [scene["area"], *scene["nearby"]]
                if access.area(area_id)
            )
    floors = {x["floor"] for x in devices.values()}
    navigation = configuration["navigation"]

    def visible_sheet(sheet: str) -> bool:
        """An app restriction also applies to the corresponding header shortcut."""
        if "apps" not in access.role:
            return True
        return any(
            item.get("sheet") == sheet
            and item.get("enabled", True)
            and not item.get("admin")
            and access.allowed("apps", item["name"])
            for item in configuration["apps"]["items"]
        )

    data = {
        "showActive": bool(
            configuration["scenes"]
            or "rooms" in access.pages
            or "security" in access.pages
        )
        and visible_sheet("active"),
        "version": VERSION,
        "revision": runtime.revision,
        "admin": access.admin,
        "schema": configuration.get("schema_version", 2),
        "controls": access.controls,
        "order": access.pages,
        "home": navigation["home"]
        if navigation["home"] in access.pages
        else next(iter(access.pages), None),
        "dock": [
            lookup_key
            for lookup_key in navigation["dock"]
            if lookup_key == "home" or lookup_key in access.pages
        ],
        "resumeMinutes": navigation.get("resume_minutes", 30),
        "homeLabel": navigation["home_label"],
        "homeIcon": navigation["home_icon"],
        "icons": {
            area_id: area_icon
            for area_id, area_icon in configuration["rooms"]["icons"].items()
            if area_id in visible_areas
        },
        "label": configuration["label"] if access.pages else "",
        "appearance": configuration["appearance"],
        "weather": configuration["weather"]
        if access.pages
        and visible_sheet("weather")
        and access.read(configuration.get("weather"))
        else None,
        "devices": devices,
        "running": {},
        "pages": {},
        "catalog": {},
        "pending": {},
        "selected": {},
        "moods": {},
        "events": {},
        "floor_order": [
            x
            for x in configuration["rooms"]["floor_order"]
            if x in floors or access.admin
        ],
        "names": {
            area_id: display_name
            for area_id, display_name in configuration["rooms"]["names"].items()
            if area_id in visible_areas
        },
    }
    if configuration.get("starter") and access.admin:
        data["starter"] = True
    if data["weather"]:
        weather_state = runtime.hass.states.get(data["weather"])
        data["weatherLocation"] = configuration.get("weather_location", "")
        data["weatherArea"] = (
            weather_area(weather_state.attributes) if weather_state else ""
        )
    if configuration.get("discovery"):
        from homeassistant.helpers import area_registry as ar

        areas = ar.async_get(runtime.hass)
        data["discovery"] = True
        data["names"] = {
            aid: area.name
            for aid in visible_areas
            if aid and (area := areas.async_get_area(aid))
        }
    if configuration.get("directory") and "rooms" in access.pages:
        directory = {
            lookup_key: item_value
            for lookup_key, item_value in configuration["directory"].items()
            if access.area(lookup_key)
        }
        data["directory"] = directory
        data["names"].update(
            {
                lookup_key: item_value["name"]
                for lookup_key, item_value in directory.items()
            }
        )
        data["icons"] = {
            lookup_key: item_value
            for lookup_key, item_value in configuration["rooms"]["icons"].items()
            if lookup_key in directory
        }
        data["floor_order"] = [
            f
            for f in configuration["rooms"]["floor_order"]
            if any(item_value["floor"] == f for item_value in directory.values())
        ]
    if not access.admin:
        for device in devices.values():
            device.pop("original_name", None)
    if access.admin:
        data["inactive"] = configuration.get("inactive", [])
    return data


def populate_pages(runtime, access: Access, data: Snapshot) -> None:
    """Apply access checks to each page and its optional admin-only diagnostics."""
    configuration = runtime.config
    missing = []
    for key in access.pages:
        data["pages"][key] = (
            scene_page(runtime, access, key, data, missing)
            if key in configuration["scenes"]
            else utility_page(runtime, access, key, data)
        )
    if access.admin:
        data["history_limit"] = runtime.history.maxlen
        data["review"] = {
            k: setup_tools.review(runtime, access, k) for k in configuration["scenes"]
        }
        data.update(missing=missing, label=configuration["label"], error=runtime.error)
        if configuration.get("discovery"):
            # The same eligible extras appear under Other Lights and in the
            # administrator inventory, including scenes without custom zones.
            data["unassigned"] = {
                key: [
                    entity_id
                    for entity_id, dev in data["devices"].items()
                    if dev["area"] in page["areas"]
                    and dev["kind"] in ("light", "fan")
                    and entity_id not in page["lighting"]
                    and entity_id != page.get("fan")
                ]
                for key, page in data["pages"].items()
                if key in configuration["scenes"]
            }
    if data.get("running"):
        from homeassistant.helpers import entity_registry as er

        registry = er.async_get(runtime.hass)
        appliances = {}
        icons = data["runningIcons"] = {}
        for entity_id in sorted(data["running"]):
            if entry := registry.async_get(entity_id):
                if entry.device_id:
                    appliances.setdefault(entry.device_id, []).append(entity_id)
                if icon := entry.icon or entry.original_icon:
                    icons[entity_id] = icon
        data["applianceSources"] = {
            entity_id: appliances[e.device_id]
            for entity_id, device in data["devices"].items()
            if device["kind"] == "switch"
            and (e := registry.async_get(entity_id))
            and e.device_id in appliances
        }
        # Older frontends know only an unambiguous switch-to-source mapping.
        data["applianceOutlets"] = {
            entity_id: ids[0]
            for entity_id, ids in data["applianceSources"].items()
            if len(ids) == 1
        }
    runtime.occupancy.add_to_snapshot(data, access, runtime.contacts)
    if (
        security_page := data["pages"].get("security")
    ) and "occupancy" in security_page["groups"]:
        security_page["types"]["occupancy"] = "occupancy"
        for area in runtime.occupancy.groups:
            entity_id = "@occupancy/" + area
            if entity_id in security_page["groups"]["occupancy"]:
                security_page["locations"][entity_id] = area
    if security_page:
        security_page["areaInfo"] = {
            aid: configuration.get("directory", {}).get(aid, {})
            for aid in set(security_page["locations"].values())
        }


def finalize_snapshot(configuration: Profile, data: Snapshot) -> None:
    """Project only active history and artwork for visible app destinations."""
    # Preserve older active starts independently from the recent-event feed.
    from datetime import UTC, datetime, timedelta

    cutoff = datetime.now(UTC) - timedelta(
        hours=configuration["security"]["max_age_hours"]
    )
    # Keep the current clear interval independent of Recent Activity's window.
    rooms = data["pages"].get("security", {}).get("groups", {}).get("occupancy", [])
    data["events"] = {
        resource_id: resource_value
        for resource_id, resource_value in data["events"].items()
        if resource_value["state"] == "on"
        or resource_id in rooms
        or datetime.fromisoformat(resource_value["time"]) >= cutoff
    }
    data["playerPaths"] = {
        resource_id: resource_value
        for resource_id, resource_value in configuration["player_paths"].items()
        if any(
            resource_id in page.get("av", {}).get("sources", [])
            for page in data["pages"].values()
        )
    }
    data["artwork"] = {
        resource_id: resource_value
        for resource_id, resource_value in configuration["artwork"].items()
        if resource_id in data["catalog"]
    }
    icons = {
        resource_id: resource_value
        for resource_id, resource_value in configuration.get("playback_art", {}).items()
        if resource_id in data["catalog"]
    }
    if icons:
        data["playbackArt"] = icons
    data["tileColors"] = {
        resource_id: resource_value
        for resource_id, resource_value in configuration["tile_colors"].items()
        if resource_id in data["catalog"]
    }
    data["watch"] = watch_ids(data)


def snapshot_reply(data, previous=None):
    """Compare only after all per-user filters and administrator repairs have run.

    The token describes the complete authorized reply. It grants no access and
    requires no stored server state. Older clients always get the full mapping.
    """
    token = hashlib.sha256(json_bytes(data)).hexdigest()
    if token == previous:
        return {"unchanged": True}
    return {**data, "snapshotTag": token}


@websocket_api.websocket_command(
    {
        v.Required("type"): "ensemble/snapshot",
        v.Optional("if_current"): v.Match(r"^[a-f0-9]{64}$"),
    }
)
@websocket_api.async_response
async def ws_snapshot(hass, connection, msg: dict) -> None:
    """Return one authorized snapshot. Only administrators receive HA repair details."""
    runtime = hass.data.get(DOMAIN)
    if not runtime:
        connection.send_error(
            msg["id"], "not_ready", "Ensemble is not loaded. Check Devices & services."
        )
        return
    issues = []
    if connection.user.is_admin:
        try:
            issues = await repairs.issues(runtime)
        except Exception:
            logging.getLogger(__name__).exception(
                "Reading Home Assistant repairs failed"
            )
            issues = [
                {
                    "name": "Could not load repairs",
                    "detail": "Check Home Assistant logs",
                }
            ]
    data = snapshot(runtime, Access(runtime, connection.user))
    if data["admin"]:
        data["issues"] = issues
    connection.send_result(msg["id"], snapshot_reply(data, msg.get("if_current")))


@websocket_api.websocket_command({v.Required("type"): "ensemble/history"})
@callback
def ws_history(hass, connection, msg: dict) -> None:
    """Send transient execution traces only to an administrator."""
    runtime = hass.data.get(DOMAIN)
    if not runtime or not connection.user.is_admin:
        connection.send_error(
            msg["id"], "unauthorized", "Administrator access required"
        )
        return
    connection.send_result(msg["id"], list(runtime.history))


class Background(HomeAssistantView):
    """Resolve authenticated page IDs to images, keeping private files off static paths."""

    url = "/api/ensemble/background/{page}"
    name = "api:ensemble:background"
    requires_auth = True

    def __init__(self, hass) -> None:
        """Bind the authenticated image route to this HA instance."""
        self.hass = hass

    async def get(self, request: web.Request, page) -> web.Response:
        """Authorize the requested page before loading its private image."""
        runtime = self.hass.data.get(DOMAIN)
        if runtime is None:
            raise web.HTTPNotFound()

        # Resolve the page and read its bytes from the same generation. During a
        # replacement the incoming profile may reuse a filename with a new image.
        async with runtime.file_lock:
            user = request[KEY_HASS_USER]
            if (
                runtime.closed
                or not user.is_active
                or page not in Access(runtime, user).pages
            ):
                raise web.HTTPNotFound()
            filename = (runtime.config["scenes"].get(page) or runtime.config[page])[
                "background"
            ]
            try:
                body = await self.hass.async_add_executor_job(photo, filename)
            except (ValueError, OSError) as ex:
                raise web.HTTPNotFound() from ex
        mime = {
            "webp": "image/webp",
            "jpg": "image/jpeg",
            "jpeg": "image/jpeg",
            "png": "image/png",
        }
        return web.Response(
            body=body,
            content_type=mime[filename.rsplit(".", 1)[1]],
            headers={
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )


@websocket_api.websocket_command({v.Required("type"): "ensemble/subscribe"})
@callback
def ws_subscribe(hass, connection, msg: dict) -> None:
    """Allow all signed-in users to refresh, without sending any household data."""
    from .const import UPDATED

    @callback
    def changed(event) -> None:
        """Notify this connection without sending private state through the event."""
        connection.send_event(msg["id"], {})

    connection.subscriptions[msg["id"]] = hass.bus.async_listen(UPDATED, changed)
    connection.send_result(msg["id"])
