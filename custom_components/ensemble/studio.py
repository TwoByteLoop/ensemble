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
from homeassistant.helpers import label_registry as lr

from . import profile_files as files
from . import registry, schema


def inventory(rt, user):
    """Scan without changing labels, power, HA area assignments or registry names."""
    if not user.is_active or not user.is_admin or rt.closed:
        raise ValueError("Administrator access required.")
    hass = rt.hass
    # The initial admin-only setup has no published controls. Inspect the
    # same light helpers without mutating that starter profile or its grants.
    cfg, controls = rt.config, rt.devices
    if cfg.get("starter"):
        cfg = deepcopy(cfg)
        controls = registry.area_inventory(hass, cfg)
    access = registry.Access(SimpleNamespace(config=cfg, hass=hass), user)
    areas = {a.id: a.name for a in ar.async_get(hass).async_list_areas()}
    devices = dr.async_get(hass)
    labels = lr.async_get(hass)
    omit = labels.async_get_label_by_name("Ensemble Exclude")
    grant = labels.async_get_label_by_name(rt.config["label"])
    result = {}
    covered = {
        member for ids in cfg.get("_group_members", {}).values() for member in ids
    }
    for e in er.async_get(hass).entities.values():
        eid = e.entity_id
        if (
            eid in covered
            or e.domain
            not in (
                "fan",
                "light",
                "binary_sensor",
                "switch",
                "remote",
                "sensor",
                "media_player",
                "weather",
            )
            or not access.read(eid)
        ):
            continue
        state = hass.states.get(eid)
        attrs = state.attributes if state else {}
        kind = e.device_class or e.original_device_class or attrs.get("device_class")
        if e.domain == "sensor" and kind not in (
            "temperature",
            "humidity",
            "illuminance",
        ):
            continue
        if e.domain == "binary_sensor" and kind != "running":
            continue
        area = er.async_get_effective_area_id(hass, e)
        reason = ""
        device = devices.async_get(e.device_id) if e.device_id else None
        if e.disabled:
            reason = "Disabled in Home Assistant"
        elif device and device.disabled_by:
            reason = "Device disabled in Home Assistant"
        elif e.platform == "group" and e.domain != "light":
            reason = "Group · choose its individual devices"
        elif e.hidden_by:
            reason = "Hidden in Home Assistant"
        elif registry.excluded(e, device, omit, allow_light_group=True):
            reason = "Ensemble Exclude label"
        elif eid in rt.config["rooms"]["exclude"]:
            reason = "Excluded by the household profile"
        elif e.domain in ("switch", "binary_sensor") and (
            not grant or grant.label_id not in e.labels
        ):
            reason = "Needs the individual " + rt.config["label"] + " label"
        elif not area and e.domain in ("light", "fan", "switch", "binary_sensor"):
            reason = "Assign an area"
        elif e.platform == "group" and (
            eid not in controls or not access.current_target(eid, controls[eid])
        ):
            reason = cfg.get("_group_reasons", {}).get(eid, "Check group membership")
        elif e.domain in (
            "light",
            "fan",
            "switch",
            "remote",
            "media_player",
        ) and not access.control(eid):
            reason = "No control permission"
        elif (
            not state
            or state.state in ("unknown", "unavailable")
            or attrs.get("restored")
        ):
            reason = "Offline"
        result[eid] = {
            "area": area,
            "kind": kind or e.domain,
            "name": e.name
            or attrs.get("friendly_name")
            or e.original_name
            or e.domain.capitalize(),
            "reason": reason,
        }
        if e.domain == "weather":
            result[eid]["weatherArea"] = schema.weather_area(attrs)
    return {"areas": areas, "entities": result, "revision": rt.revision}


def documents(tree):
    if "config/index.yaml" in tree:
        raise ValueError(
            "Indexed profiles are read-only here. Keep using Profile Management."
        )

    def read(path, key):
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
            k: read(f"config/scenes/{k}.yaml", "scene")
            for k in order
            if k not in schema.UTILITIES
        },
        "photos": [
            p.split("/")[1] for p in sorted(tree) if p.startswith("backgrounds/")
        ],
        "apps": read("config/apps.yaml", "apps") if "apps" in order else None,
    }


def load(root):
    return documents(files.snapshot(root))


def stage(root, request, scan):
    """Only change explicitly reviewed files. Refuse stale and ambiguous edits."""
    tree = files.snapshot(root)
    original = documents(tree)
    if (
        request["digest"] != original["digest"]
        or request["revision"] != scan["revision"]
    ):
        raise ValueError("The profile changed. Reopen Home Studio before saving.")

    def write(path, value):
        tree[path] = yaml.safe_dump(
            {"ensemble": value}, sort_keys=False, allow_unicode=True
        ).encode()

    common = deepcopy(original["common"])
    old = common.get("weather")
    source = request.get("weather", old)
    if source is not None and not isinstance(source, str):
        raise ValueError("Choose a weather source.")
    if source != old:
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
    if request.get("weather_only") is True:
        # A shortcut can never submit unrelated edits, even from an old tab.
        if not source:
            raise ValueError("Choose a weather source.")
        if common != original["common"]:
            write("config/common.yaml", common)
        return files.pack(tree), ["Weather"] if common != original["common"] else []

    scenes = request["scenes"]
    if not isinstance(scenes, dict) or not scenes:
        raise ValueError("Keep at least one scene.")
    if (
        not isinstance(request["order"], list)
        or set(request["order"]) != set(scenes)
        or len(request["order"]) != len(scenes)
    ):
        raise ValueError("Check scene order.")
    nav = common["navigation"]
    starter = nav["swipe_order"] == ["apps"] and not original["scenes"]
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
        if prior == scene:
            continue
        if prior is None and path in tree:
            raise ValueError("Inactive scene already uses this name.")
        areas = list(scene.get("areas", []))
        eligible = {k for k, v in scan["areas"].items() if k in areas or v in areas}
        if not areas or len(eligible) != len(areas):
            raise ValueError("Verify the selected areas.")
        ids = [r["entity"] for r in scene.get("lights", [])]
        ids.extend(
            r["entity"] for group in scene.get("zones", {}).values() for r in group
        )
        if scene.get("fan"):
            ids.append(scene["fan"])
        if not ids and not scene.get("av"):
            raise ValueError("Select a working light, fan or entertainment system.")
        for eid in ids:
            item = scan["entities"].get(eid)
            if not item or item["reason"] or item["area"] not in eligible:
                raise ValueError("Check area, permission and availability for " + eid)
            if eid.startswith("fan.") and areas[0] not in (
                item["area"],
                scan["areas"][item["area"]],
            ):
                raise ValueError("Choose a fan in the primary area.")
        av = scene.get("av", {})
        old = (prior or {}).get("av", {})
        for field in ("apple", "google", "cast", "tv", "appleRemote", "googleRemote"):
            if (
                (eid := av.get(field))
                and eid != old.get(field)
                and scan["entities"].get(eid, {}).get("reason") != ""
            ):
                raise ValueError("Check media permissions and availability for " + eid)
        audio = av.get("soundbar") or {}
        previous_audio = old.get("soundbar") or {}
        for field in ("player", "remote"):
            eid = audio.get(field)
            if (
                eid
                and eid != previous_audio.get(field)
                and scan["entities"].get(eid, {}).get("reason") != ""
            ):
                raise ValueError("Check audio permissions and availability for " + eid)
        write(path, {"scene": scene})
        changed.append(key)
    removed = sorted(set(original["scenes"]) - set(scenes))
    for key in removed:
        # Retain the original bytes as an inactive file for recovery.
        changed.append(key + " (deactivate)")
    for name, data in request.get("pictures", {}).items():
        if (
            not re.fullmatch(r"[a-z][a-z0-9_]{0,62}\.(jpg|png|webp|jpeg)", name)
            or "backgrounds/" + name in tree
        ):
            raise ValueError("Choose a new image name.")
        tree["backgrounds/" + name] = base64.b64decode(data, validate=True)
    order = iter(request["order"])
    final = []
    for k in nav["swipe_order"]:
        if k in schema.UTILITIES:
            final.append(k)
        elif current := next(order, None):
            final.append(current)
    remaining = list(order)
    if remaining:
        at = max((i + 1 for i, x in enumerate(final) if x in scenes), default=0)
        final[at:at] = remaining
    nav["swipe_order"] = final
    if request["home"] not in scenes:
        raise ValueError("Choose an available Home scene.")
    nav["home"] = request["home"]
    if request.get("resume", 30) != nav.get("resume_minutes", 30):
        nav["resume_minutes"] = request["resume"]
    # Leave old feedback settings untouched on profile edits.
    if "catalog" in request and request["catalog"] != common.get("catalog", {}):
        common["catalog"] = request["catalog"]
    apps = deepcopy(original["apps"])
    if starter:
        nav["sidebar"] = True
        if "config/rooms.yaml" in tree or "config/security.yaml" in tree:
            raise ValueError("Review inactive utility pages before enabling them.")
        nav["swipe_order"] = [*request["order"], "rooms", "apps", "security"]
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
        mgmt = apps["groups"].setdefault("Management", [])
        if not any(i.get("path") == "/lovelace" for i in mgmt):
            mgmt.insert(
                0,
                {
                    "name": "Home Assistant",
                    "path": "/lovelace",
                    "icon": "ha",
                    "admin": True,
                },
            )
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
    if common != original["common"]:
        write("config/common.yaml", common)
    return files.pack(tree), changed


def build(root, raw, scan):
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
