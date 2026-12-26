"""Review in HA, then approve a fixed set of entity labels per scene."""

import re

from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from .registry import inventory, require


def review(rt, access, key: str) -> list[dict]:
    """Compare requested assignments with the current registry without writing labels."""
    scene = access.scene(key)
    label = lr.async_get(rt.hass).async_get_label_by_name(rt.config["label"])
    entities = er.async_get(rt.hass)
    targets = {k: x["area"] for k, x in scene["lighting"].items()}
    if scene.get("fan"):
        targets[scene["fan"]] = scene["area"]
    rows = []
    for eid, expected in targets.items():
        e = entities.async_get(eid)
        actual = er.async_get_effective_area_id(rt.hass, e) if e else None
        if not access.control(eid):
            status = "Permission needed"
        elif not e:
            status = "Missing entity"
        elif e.disabled:
            status = "Disabled in Home Assistant"
        elif eid in rt.config["rooms"]["exclude"]:
            status = "Excluded in rooms.yaml"
        elif rt.config.get("discovery"):
            if not expected or actual != expected:
                status = "Check area or visibility"
            elif eid not in rt.devices:
                status = "Hidden or excluded"
            else:
                status = "Assigned"
        elif actual != expected:
            status = f"Area is {actual or 'unset'} · expected {expected}"
        elif not label or label.label_id not in e.labels:
            status = "Add label"
        else:
            status = "Assigned"
        rows.append({"id": eid, "area": expected, "status": status})
    return rows


def assign(run, data: dict) -> None:
    """Require the reviewed revision and exact target list before adding labels."""
    rt = run.rt
    require(run.access.admin and run.ctx.user_id, "Sign in as an administrator")
    require(
        data["revision"] == rt.revision, "Settings changed. Review this scene again."
    )
    require(not rt.config.get("discovery"), "These scenes use area discovery")
    rows = review(rt, run.access, run.room)
    eligible = [x["id"] for x in rows if x["status"] == "Add label"]
    require(
        eligible and data["entities"] == eligible,
        "Assignments changed. Review this scene again.",
    )
    labels = lr.async_get(rt.hass)
    entities = er.async_get(rt.hass)
    name = rt.config["label"]
    label = labels.async_get_label_by_name(name) or labels.async_create(name)
    # All checks and writes run on the HA loop with no intervening await.
    for eid in eligible:
        entry = entities.async_get(eid)
        entities.async_update_entity(eid, labels=set(entry.labels) | {label.label_id})
        run.log("Added label", name, eid)
    rt.devices = inventory(rt.hass, rt.config)
    rt.changed()


def canonical(value) -> str:
    """Normalize equivalent channel spellings for comparisons only."""
    require(
        re.fullmatch(r"[0-9]{1,4}([.-][0-9]{1,3})?", value), "Use a channel such as 2-1"
    )
    return "-".join(str(int(p)) for p in value.replace(".", "-").split("-"))


def favorites(rt, key: str, av: dict) -> list[dict]:
    """Hide stored favorites shadowed by a channel in the scene configuration."""
    fixed = {canonical(x["number"]) for x in av["channels"]}
    return [x for x in rt.favorites.get(key, []) if canonical(x["number"]) not in fixed]


async def edit_favorite(run, data: dict) -> None:
    """Persist one shared channel edit without changing the tuner."""
    rt, key = run.rt, run.room
    av = run.access.scene(key).get("av", {})
    require(run.access.admin and run.ctx.user_id, "Sign in as an administrator")
    require("live" in av.get("ports", {}), "A Live TV input is required")
    n = canonical(data["number"])
    require(
        all(canonical(x["number"]) != n for x in av["channels"]),
        "Edit this channel in the scene file",
    )
    async with rt.favorites_lock:
        run.check()
        old = rt.favorites.get(key, [])
        new = [x for x in old if canonical(x["number"]) != n]
        if data["command"] == "save":
            name = data.get("name", "").strip() or data["number"]
            require(name.isprintable() and len(name) <= 32, "Use a short channel name")
            require(len(new) < 48, "Remove a channel first")
            new.append({"name": name, "number": data["number"]})
        else:
            require(len(old) > len(new), "This favorite was already removed")
        pending = {**rt.favorites, key: new}
        await rt.favorites_store.async_save(pending)
        rt.favorites = pending
        run.log("Saved channel list", "Favorites", str(len(new)))
        rt.changed()
