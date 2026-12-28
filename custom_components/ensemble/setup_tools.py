"""Review in HA, then approve a fixed set of entity labels per scene."""

import re

from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from .registry import excluded, inventory, require


def review(runtime, access, key: str) -> list[dict]:
    """Compare requested assignments with the current registry without writing labels."""
    scene = access.scene(key)
    label = lr.async_get(runtime.hass).async_get_label_by_name(runtime.config["label"])
    entities = er.async_get(runtime.hass)
    devices = dr.async_get(runtime.hass)
    omit = lr.async_get(runtime.hass).async_get_label_by_name("Ensemble Exclude")
    targets = {k: x["area"] for k, x in scene["lighting"].items()}
    if scene.get("fan"):
        targets[scene["fan"]] = scene["area"]
    rows = []
    for entity_id, expected in targets.items():
        registry_entry = entities.async_get(entity_id)
        actual = (
            er.async_get_effective_area_id(runtime.hass, registry_entry)
            if registry_entry
            else None
        )
        parent = (
            devices.async_get(registry_entry.device_id)
            if registry_entry and registry_entry.device_id
            else None
        )
        if not access.control(entity_id):
            status = "Permission needed"
        elif not registry_entry:
            status = "Missing entity"
        elif registry_entry.disabled:
            status = "Disabled in Home Assistant"
        elif entity_id in runtime.config["rooms"]["exclude"]:
            status = "Excluded in rooms.yaml"
        elif runtime.config.get("discovery"):
            if parent and parent.disabled_by:
                status = "Device disabled in Home Assistant"
            elif registry_entry.hidden_by:
                status = "Hidden in Home Assistant"
            elif excluded(registry_entry, parent, omit, allow_light_group=True):
                status = "Ensemble Exclude label"
            elif not actual:
                status = "No area assigned"
            elif not scene.get("areas") or scene.get("unresolved"):
                status = "Missing scene area"
            elif actual not in scene["areas"] or (
                registry_entry.domain == "fan" and actual != scene["area"]
            ):
                status = "Outside scene areas"
            elif reason := runtime.config.get("_group_reasons", {}).get(entity_id):
                status = reason
            elif entity_id not in runtime.devices or not expected:
                status = "Ineligible control"
            elif not access.current_target(entity_id, runtime.devices[entity_id]):
                status = "Check group membership"
            else:
                status = "Assigned"
        elif actual != expected:
            status = f"Area is {actual or 'unset'} · expected {expected}"
        elif not label or label.label_id not in registry_entry.labels:
            status = "Add label"
        else:
            status = "Assigned"
        row = {"id": entity_id, "area": expected, "status": status}
        if (
            runtime.config.get("discovery")
            and status != "Assigned"
            and access.read(entity_id)
        ):
            # Restricted or broken assignments may be absent from the device
            # projection. Keep their friendly names in admin diagnostics only.
            state = runtime.hass.states.get(entity_id)
            attrs = state.attributes if state else {}
            row["name"] = (
                scene["lighting"].get(entity_id, {}).get("name")
                or (registry_entry and registry_entry.name)
                or attrs.get("friendly_name")
                or (registry_entry and registry_entry.original_name)
            )
            if registry_entry:
                row["nativeIcon"] = (
                    registry_entry.icon
                    or attrs.get("icon")
                    or registry_entry.original_icon
                )
        rows.append(row)
    return rows


def assign(run, data: dict) -> None:
    """Require the reviewed revision and exact target list before adding labels."""
    runtime = run.rt
    require(run.access.admin and run.ctx.user_id, "Sign in as an administrator")
    require(
        data["revision"] == runtime.revision,
        "Settings changed. Review this scene again.",
    )
    require(not runtime.config.get("discovery"), "These scenes use area discovery")
    # Run the check again at confirmation. A newly available device should never be silently
    # added to the list the administrator approved.
    rows = review(runtime, run.access, run.room)
    eligible = [x["id"] for x in rows if x["status"] == "Add label"]
    require(
        eligible and data["entities"] == eligible,
        "Assignments changed. Review this scene again.",
    )
    labels = lr.async_get(runtime.hass)
    entities = er.async_get(runtime.hass)
    name = runtime.config["label"]
    label = labels.async_get_label_by_name(name) or labels.async_create(name)
    # All checks and writes run on the HA loop with no intervening await.
    for entity_id in eligible:
        entry = entities.async_get(entity_id)
        entities.async_update_entity(
            entity_id, labels=set(entry.labels) | {label.label_id}
        )
        run.log("Added label", name, entity_id)
    runtime.devices = inventory(runtime.hass, runtime.config)
    runtime.changed()


def canonical(value) -> str:
    """Normalize equivalent channel spellings for comparisons only."""
    require(
        re.fullmatch(r"[0-9]{1,4}([.-][0-9]{1,3})?", value), "Use a channel such as 2-1"
    )
    return "-".join(str(int(p)) for p in value.replace(".", "-").split("-"))


def favorites(runtime, key: str, av: dict) -> list[dict]:
    """Hide stored favorites shadowed by a channel in the scene configuration."""
    fixed = {canonical(x["number"]) for x in av["channels"]}
    return [
        x for x in runtime.favorites.get(key, []) if canonical(x["number"]) not in fixed
    ]


async def edit_favorite(run, data: dict) -> None:
    """Persist one shared channel edit without changing the tuner."""
    runtime, key = run.rt, run.room
    av = run.access.scene(key).get("av", {})
    require(run.access.admin and run.ctx.user_id, "Sign in as an administrator")
    require("live" in av.get("ports", {}), "A Live TV input is required")
    n = canonical(data["number"])
    require(
        all(canonical(x["number"]) != n for x in av["channels"]),
        "Edit this channel in the scene file",
    )
    async with runtime.favorites_lock:
        run.check()
        old = runtime.favorites.get(key, [])
        new = [x for x in old if canonical(x["number"]) != n]
        if data["command"] == "save":
            name = data.get("name", "").strip() or data["number"]
            require(name.isprintable() and len(name) <= 32, "Use a short channel name")
            require(len(new) < 48, "Remove a channel first")
            new.append({"name": name, "number": data["number"]})
        else:
            require(len(old) > len(new), "This favorite was already removed")
        pending = {**runtime.favorites, key: new}
        await runtime.favorites_store.async_save(pending)
        runtime.favorites = pending
        run.log("Saved channel list", "Favorites", str(len(new)))
        runtime.changed()
