"""Admin-only Home Studio. Stage schema-3 edits through the normal profile transaction."""

import base64
import binascii
import json
import re
from copy import deepcopy
from types import SimpleNamespace

import yaml
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers import label_registry as lr

from . import (
    audio_systems,
    equipment_discovery,
    registry,
    scene_options,
    scene_readings,
    schema,
)
from . import equipment as shared
from . import profile_files as files
from .gallery import include_collection


def inventory(runtime, user):
    """Scan without changing labels, power, HA area assignments or registry names."""
    if not user.is_active or not user.is_admin or runtime.closed:
        raise ValueError("Administrator access required.")
    hass = runtime.hass
    # The initial admin-only setup has no published controls. Inspect the
    # same light helpers without mutating that starter profile or its grants.
    configuration, controls = runtime.config, runtime.devices
    if configuration.get("starter"):
        configuration = deepcopy(configuration)
        controls = registry.area_inventory(hass, configuration)
    access = registry.Access(SimpleNamespace(config=configuration, hass=hass), user)
    areas = {
        area_entry.id: area_entry.name
        for area_entry in ar.async_get(hass).async_list_areas()
    }
    devices = dr.async_get(hass)
    labels = lr.async_get(hass)
    omit = labels.async_get_label_by_name("Ensemble Exclude")
    grant = labels.async_get_label_by_name(runtime.config["label"])
    result = {}
    covered = {
        member
        for ids in configuration.get("_group_members", {}).values()
        for member in ids
    }
    # Relate eligible endpoints only within this response. Do not publish
    # persistent device IDs or infer physical relationships from labels.
    pair_ids = {}
    for registry_entry in er.async_get(hass).entities.values():
        entity_id = registry_entry.entity_id
        if (
            entity_id in covered
            or registry_entry.domain
            not in (
                "fan",
                "light",
                "binary_sensor",
                "switch",
                "remote",
                "button",
                "script",
                "sensor",
                "media_player",
                "weather",
            )
            or not access.read(entity_id)
        ):
            continue
        state = hass.states.get(entity_id)
        attrs = state.attributes if state else {}
        kind = (
            registry_entry.device_class
            or registry_entry.original_device_class
            or attrs.get("device_class")
        )
        if registry_entry.domain == "sensor" and kind not in (
            "temperature",
            "humidity",
            "illuminance",
        ):
            continue
        if registry_entry.domain == "binary_sensor" and kind != "running":
            continue
        area = er.async_get_effective_area_id(hass, registry_entry)
        reason = ""
        # An entity can have its own area or inherit its device’s area. Some entities have no
        # parent device.
        device = (
            devices.async_get(registry_entry.device_id)
            if registry_entry.device_id
            else None
        )
        if registry_entry.entity_category and registry_entry.domain in (
            "switch",
            "script",
            "button",
            "light",
            "fan",
            "sensor",
        ):
            reason = "Configuration or diagnostic entity"
        elif registry_entry.domain == "sensor" and scene_readings.is_air_monitor(
            device
        ):
            reason = "Equipment reading"
        elif registry_entry.disabled:
            reason = "Disabled in Home Assistant"
        elif device and device.disabled_by:
            reason = "Device disabled in Home Assistant"
        elif registry_entry.platform == "group" and registry_entry.domain != "light":
            reason = "Group · choose its individual devices"
        elif registry_entry.hidden_by:
            reason = "Hidden in Home Assistant"
        elif registry.excluded(registry_entry, device, omit, allow_light_group=True):
            reason = "Ensemble Exclude label"
        elif entity_id in runtime.config["rooms"]["exclude"]:
            reason = "Excluded by the household profile"
        elif registry_entry.domain in ("switch", "binary_sensor") and (
            not grant or grant.label_id not in registry_entry.labels
        ):
            reason = "Needs the individual " + runtime.config["label"] + " label"
        elif not area and registry_entry.domain in (
            "light",
            "fan",
            "switch",
            "binary_sensor",
        ):
            reason = "Assign an area"
        elif registry_entry.platform == "group" and (
            entity_id not in controls
            or not access.current_target(entity_id, controls[entity_id])
        ):
            reason = configuration.get("_group_reasons", {}).get(
                entity_id, "Check group membership"
            )
        elif registry_entry.domain in (
            "light",
            "fan",
            "switch",
            "remote",
            "button",
            "script",
            "media_player",
        ) and not access.control(entity_id):
            reason = "No control permission"
        elif (
            not state
            or state.state == "unavailable"
            or (state.state == "unknown" and registry_entry.domain != "button")
            or attrs.get("restored")
        ):
            reason = "Offline"
        result[entity_id] = {
            "area": area,
            "kind": kind or registry_entry.domain,
            "name": registry_entry.name
            or attrs.get("friendly_name")
            or registry_entry.original_name
            or registry_entry.domain.capitalize(),
            "reason": reason,
        }
        if registry_entry.domain in ("light", "switch", "fan"):
            if not reason and entity_id not in controls:
                result[entity_id]["reason"] = "Outside this profile"
            result[entity_id]["dim"] = bool(controls.get(entity_id, {}).get("dim"))
            result[entity_id]["group"] = registry_entry.platform == "group"
            result[entity_id]["bounds"] = list(
                configuration.get("limits", {}).get(entity_id, (0, 100))
            )
        if registry_entry.domain in audio_systems.SOURCES:
            result[entity_id]["platform"] = registry_entry.platform
            equipment_discovery.properties(
                registry_entry, device, state, result[entity_id]
            )
            # Identify candidate IR hardware by its display name only. An
            # ESPHome button is an action, never an infrared code library.
            if (
                registry_entry.domain in ("remote", "button")
                and (
                    registry_entry.platform == "esphome"
                    or registry_entry.domain == "remote"
                )
                and reason in ("", "Offline")
            ):
                sender = (device.name_by_user or device.name) if device else None
                result[entity_id]["sender"] = (
                    "ESPHome · "
                    if registry_entry.platform == "esphome"
                    else "Remote · "
                ) + (sender or result[entity_id]["name"])[:80]
            if registry_entry.device_id:
                result[entity_id]["equipment"] = pair_ids.setdefault(
                    registry_entry.device_id, len(pair_ids) + 1
                )
        if registry_entry.domain == "weather":
            result[entity_id]["weatherArea"] = schema.weather_area(attrs)
    equipment_discovery.remotes(result)
    floors = fr.async_get(hass)
    meta = {}
    for row in ar.async_get(hass).async_list_areas():
        if not access.area(row.id):
            continue
        floor = floors.async_get_floor(row.floor_id) if row.floor_id else None
        meta[row.id] = {
            "floor": floor.name if floor else "",
            "icon": row.icon or "",
            "preferred": {
                metric: eid
                for metric in ("temperature", "humidity")
                if (eid := getattr(row, metric + "_entity_id", None)) in result
                and not result[eid]["reason"]
            },
        }
    return {
        "areas": areas,
        "entities": result,
        "areaInfo": meta,
        "floors": [f.name for f in floors.async_list_floors()],
        "revision": runtime.revision,
    }


def documents(tree):
    """Read editable pages and the original file digest from one profile snapshot."""
    if "config/index.yaml" in tree:
        raise ValueError(
            "Indexed profiles are read-only here. Keep using Profile Management."
        )

    def read(path, key):
        """Open one approved YAML section from the in-memory file list."""
        return yaml.load(tree[path], Loader=schema.StrictLoader)["ensemble"][key]

    common = yaml.load(tree["config/common.yaml"], Loader=schema.StrictLoader)[
        "ensemble"
    ]
    if common.get("schema_version") != 3:
        raise ValueError("Home Studio requires a schema 3 profile.")
    order = common["navigation"]["swipe_order"]
    return {
        "digest": files.digest(tree),
        "common": common,
        "scenes": {
            scene_id: read(f"config/scenes/{scene_id}.yaml", "scene")
            for scene_id in order
            if scene_id not in schema.UTILITIES
        },
        "photos": [
            filename.split("/")[1]
            for filename in sorted(tree)
            if filename.startswith("backgrounds/")
        ],
        "apps": read("config/apps.yaml", "apps") if "apps" in order else None,
    }


def load(root):
    """Take one copy of the files so the draft describes a single revision."""
    result = documents(files.snapshot(root))
    return {**result, **shared.legacy(result["common"], result["scenes"])}


def stage(root, request, scan):
    """Build a proposed ZIP and change list without writing to the active profile.

    The request describes the form the administrator saw. The scan describes the
    currently available devices. Both must still agree with the reviewed files.
    """
    # Build the review against a fresh copy. The digest checks the files and the revision
    # identifies the active set of listeners and devices.
    tree = files.snapshot(root)
    original = documents(tree)
    if (
        request["digest"] != original["digest"]
        or request["revision"] != scan["revision"]
    ):
        raise ValueError("The profile changed. Reopen Home Studio before saving.")

    def write(path, value):
        """Replace one file in the proposed ZIP. The running profile stays untouched."""
        tree[path] = yaml.safe_dump(
            {"ensemble": value}, sort_keys=False, allow_unicode=True
        ).encode()

    common = deepcopy(original["common"])
    if request.get("equipment_only") is True:
        affected = shared.update(common, request, original, scan)
        if common != original["common"]:
            write("config/common.yaml", common)
        return files.pack(tree), affected
    if "audio_only" in request:
        audio_systems.update(common, request, scan)
        for row in common.get("equipment", {}).values():
            if row.get("audio") == request["audio_only"]:
                shared.bind_targets(row, scan, common["audio_systems"])
        if common != original["common"]:
            write("config/common.yaml", common)
        return files.pack(tree), ["Audio Systems"]
    source = _update_weather(common, request, scan)
    if request.get("weather_only") is True:
        # A shortcut can never submit unrelated edits, even from an old tab.
        if not source:
            raise ValueError("Choose a weather source.")
        if common != original["common"]:
            write("config/common.yaml", common)
        return files.pack(tree), ["Weather"] if common != original["common"] else []

    scenes = _ordered_scenes(request)
    navigation = common["navigation"]
    starter = navigation["swipe_order"] == ["apps"] and not original["scenes"]
    changed = _stage_scenes(scenes, original, scan, tree, write)
    if target := request.get("remove"):
        if set(original["scenes"]) - set(scenes) != {target} or set(scenes) - set(
            original["scenes"]
        ):
            raise ValueError("Delete one existing scene at a time.")
        del tree[f"config/scenes/{target}.yaml"]
        changed[-1] = target + " (delete)"
    _add_pictures(tree, request)
    include_collection(tree, request)
    _update_navigation(navigation, request, scenes)

    if "catalog" in request and request["catalog"] != common.get("catalog", {}):
        common["catalog"] = request["catalog"]
    apps = deepcopy(original["apps"])
    # Only the very first setup needs to create the utility pages.
    if starter:
        _create_starter_pages(navigation, apps, request, tree, write)
    _apply_app_access(request, apps, original, write)
    if common != original["common"]:
        write("config/common.yaml", common)

    # Packing prepares review data. The separate Apply action commits it.
    return files.pack(tree), changed


def _update_weather(common, request, scan):
    """Edit the draft forecast and return the selected source, if any."""
    previous_source = common.get("weather")
    source = request.get("weather", previous_source)
    if source is not None and not isinstance(source, str):
        raise ValueError("Choose a weather source.")
    # A custom location describes the previous provider. A replacement starts fresh.
    if source != previous_source:
        common.pop("weather_location", None)
        if source:
            if (
                not re.fullmatch(r"weather\.[a-z0-9_]+", source)
                or scan["entities"].get(source, {}).get("reason") != ""
            ):
                raise ValueError("Choose an accessible, available weather source.")
            common["weather"] = source
        else:
            common.pop("weather", None)
    if "weather_location" in request:
        try:
            label = schema.weather_location(request["weather_location"])
        except schema.v.Invalid as err:
            raise ValueError(str(err)) from err
        if label and source:
            common["weather_location"] = label
        else:
            common.pop("weather_location", None)
    return source


def _ordered_scenes(request):
    """Require one position for every scene, with no omissions or repeats."""
    scenes = request["scenes"]
    if not isinstance(scenes, dict) or (not scenes and not request.get("remove")):
        raise ValueError("Keep at least one scene.")
    if (
        not isinstance(request["order"], list)
        or set(request["order"]) != set(scenes)
        or len(request["order"]) != len(scenes)
    ):
        raise ValueError("Check scene order.")
    return scenes


def _stage_scenes(scenes, original, scan, tree, write):
    """Validate changed scenes and list both edits and deactivations."""
    changed = []
    for key, scene in scenes.items():
        if (
            not re.fullmatch("[a-z][a-z0-9_]{0,62}", key)
            or key in schema.UTILITIES
            or not isinstance(scene, dict)
        ):
            raise ValueError("Invalid scene.")
        path = f"config/scenes/{key}.yaml"
        prior = original["scenes"].get(key)
        # Leave unchanged YAML alone so its comments, spacing and ordering survive the edit.
        if prior == scene:
            continue
        if prior is None and path in tree:
            raise ValueError("Inactive scene already uses this name.")
        _validate_room_controls(scene, scan)
        if "entertainment" in scene:
            shared.validate_scene(
                scene["entertainment"],
                (prior or {}).get("entertainment"),
                original["common"].get("equipment", {}),
                scan,
            )
        _validate_playback_targets(scene, prior, scan)
        write(path, {"scene": scene})
        changed.append(key)
    removed = sorted(set(original["scenes"]) - set(scenes))
    for key in removed:
        # Retain the original bytes as an inactive file for recovery.
        changed.append(key + " (deactivate)")
    return changed


def _validate_room_controls(scene, scan):
    """Check every light and fan against current area membership."""
    areas = list(scene.get("areas", []))
    # Profiles may refer to a room by its ID or the name displayed by HA.
    eligible = {
        area_id
        for area_id, area_name in scan["areas"].items()
        if area_id in areas or area_name in areas
    }
    if not areas or len(eligible) != len(areas):
        raise ValueError("Verify the selected areas.")
    ids = [light["entity"] for light in scene.get("lights", [])]
    ids.extend(
        light["entity"] for group in scene.get("zones", {}).values() for light in group
    )
    if scene.get("fan"):
        ids.append(scene["fan"])
    if (spec := scene.get("composition")) is not None:
        for name in ("fans", "switches"):
            ids.extend(spec[name])
        scene_options.check_inventory(spec, scan["entities"])
        for metric, eid in scene.get("sensors", {}).items():
            row = scan["entities"].get(eid)
            if not row or row["reason"] or row["kind"] != metric:
                raise ValueError("Select an available room reading.")
        for mood in spec["moods"]:
            if any(
                value not in (0, 100) and not scan["entities"].get(eid, {}).get("dim")
                for eid, value in mood["levels"].items()
            ):
                raise ValueError(
                    "Only dimmable lights can use a brightness percentage."
                )
    if (
        not ids
        and not scene.get("av")
        and not scene.get("entertainment", {}).get("systems")
    ):
        raise ValueError("Select a light, fan, switch or entertainment system.")
    for entity_id in ids:
        item = scan["entities"].get(entity_id)
        if not item or item["reason"] or item["area"] not in eligible:
            raise ValueError("Check area, permission and availability for " + entity_id)
        if (
            not spec
            and entity_id.startswith("fan.")
            and areas[0]
            not in (
                item["area"],
                scan["areas"][item["area"]],
            )
        ):
            raise ValueError("Choose a fan in the primary area.")


def _validate_playback_targets(scene, prior, scan):
    """Check new media assignments while preserving existing equipment."""
    equipment = scene.get("av", {})
    # Editing a lamp should not require an unchanged TV to be online.
    prior_equipment = (prior or {}).get("av", {})
    for field in ("apple", "google", "cast", "tv", "appleRemote", "googleRemote"):
        if (
            (entity_id := equipment.get(field))
            and entity_id != prior_equipment.get(field)
            and scan["entities"].get(entity_id, {}).get("reason") != ""
            and not (
                field == "tv"
                and "composition" in scene
                and scan["entities"].get(entity_id, {}).get("reason") == "Offline"
            )
        ):
            raise ValueError(
                "Check media permissions and availability for " + entity_id
            )
    output = equipment.get("audioOutput")
    if (
        isinstance(output, dict)
        and output != prior_equipment.get("audioOutput")
        and "player" in output
    ):
        target = output["player"]
        if (
            target != equipment.get("tv")
            and scan["entities"].get(target, {}).get("reason") != ""
        ):
            raise ValueError("Check the selected audio output.")
    audio = equipment.get("soundbar") or {}
    previous_audio = prior_equipment.get("soundbar") or {}
    for field in ("player", "remote"):
        entity_id = audio.get(field)
        if (
            entity_id
            and entity_id != previous_audio.get(field)
            and scan["entities"].get(entity_id, {}).get("reason") != ""
        ):
            raise ValueError(
                "Check audio permissions and availability for " + entity_id
            )


def _add_pictures(tree, request):
    """Add new image bytes without overwriting any existing background."""
    for name, data in request.get("pictures", {}).items():
        if (
            not re.fullmatch(r"[a-z][a-z0-9_]{0,62}\.(jpg|png|webp|jpeg)", name)
            or "backgrounds/" + name in tree
        ):
            raise ValueError("Choose a new image name.")
        tree["backgrounds/" + name] = base64.b64decode(data, validate=True)


def _update_navigation(navigation, request, scenes):
    """Reorder scene slots while keeping utility pages in their old positions."""
    order = iter(request["order"])
    final = []
    for page_id in navigation["swipe_order"]:
        if page_id in schema.UTILITIES:
            final.append(page_id)
        elif current := next(order, None):
            final.append(current)
    # If more scenes were added than slots existed, insert the extras after
    # the last scene, before any trailing utility pages.
    remaining = list(order)
    if remaining:
        insertion_point = max(
            (
                index + 1
                for index, candidate_id in enumerate(final)
                if candidate_id in scenes
            ),
            default=0,
        )
        final[insertion_point:insertion_point] = remaining
    navigation["swipe_order"] = final
    if (
        not scenes
        and request.get("remove")
        and "apps" in final
        and request["home"] == "apps"
    ):
        navigation["home"] = "apps"
        return
    if request["home"] not in scenes:
        raise ValueError("Choose an available Home scene.")
    navigation["home"] = request["home"]
    if request.get("resume", 30) != navigation.get("resume_minutes", 30):
        navigation["resume_minutes"] = request["resume"]


def _create_starter_pages(navigation, apps, request, tree, write):
    """Add the initial directory, security page and administration shortcuts."""
    navigation["sidebar"] = True
    if "config/rooms.yaml" in tree or "config/security.yaml" in tree:
        raise ValueError("Review inactive utility pages before enabling them.")
    navigation["swipe_order"] = [*request["order"], "rooms", "apps", "security"]
    for key, title in (("rooms", "All Rooms"), ("security", "Security")):
        write(
            "config/" + key + ".yaml",
            {key: {"title": title, "background": apps["background"]}},
        )
    apps["groups"].setdefault(
        "Residence",
        [
            {"name": "Atmosphere", "sheet": "atmosphere", "icon": "thermo"},
            {"name": "What’s On", "sheet": "active", "icon": "activity"},
        ],
    )
    management = apps["groups"].setdefault("Management", [])
    if not any(shortcut.get("path") == "/lovelace" for shortcut in management):
        management.insert(
            0,
            {
                "name": "Home Assistant",
                "path": "/lovelace",
                "icon": "ha",
                "admin": True,
            },
        )


def _apply_app_access(request, apps, original, write):
    """Validate the entire set of access choices before editing any of them."""
    access = request.get("appAccess", {})
    editable = {
        group + "/" + str(index): item
        for group, items in (apps or {}).get("groups", {}).items()
        for index, item in enumerate(items)
        if group != "Management" and item.get("sheet") not in ("setup", "active")
    }
    if not isinstance(access, dict) or any(
        ref not in editable or not isinstance(flag, bool)
        for ref, flag in access.items()
    ):
        raise ValueError("Choose a configurable app and a valid access level.")
    if apps:
        for ref, flag in access.items():
            editable[ref]["admin"] = flag
        if apps != original["apps"]:
            write("config/apps.yaml", {"apps": apps})


def build(root, raw, scan):
    """Turn the submitted form into a candidate ZIP and a list of changes."""
    try:
        request = json.loads(raw)
        archive, changes = stage(root, request, scan)
        return archive, changes, request["digest"]
    except (
        AttributeError,
        TypeError,
        KeyError,
        IndexError,
        RecursionError,
        binascii.Error,
    ) as exc:
        raise ValueError("Recheck the scene, controls and background.") from exc
