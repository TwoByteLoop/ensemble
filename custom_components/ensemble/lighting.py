"""Room-scoped light levels, coordinated dimming and manual override handling."""

import asyncio
from collections import deque
from dataclasses import dataclass, field
from time import monotonic

from homeassistant.exceptions import HomeAssistantError

from . import scene_options
from .execution_history import Run
from .registry import dimmable, require


def level(runtime, entity_id: str) -> int | None:
    """Return a percentage or None for unknown feedback. Binary lights ignore brightness."""
    light_state = runtime.hass.states.get(entity_id)
    if (
        not light_state
        or light_state.attributes.get("restored")
        or light_state.state not in ("on", "off")
    ):
        return None
    if light_state.state == "off":
        return 0
    if runtime.devices.get(entity_id, {}).get("on_off_only"):
        return 100
    raw_brightness = light_state.attributes.get("brightness")
    return (
        max(1, round(raw_brightness * 100 / 255))
        if isinstance(raw_brightness, int)
        else 100
    )


def matches(runtime, expected) -> bool:
    """Allow two percentage points for hardware rounding and state conversion."""
    for entity_id, target in expected.items():
        actual = level(runtime, entity_id)
        if target == "native":
            if not actual:
                return False
            continue
        if actual is None or bool(actual) != bool(target) or abs(actual - target) > 2:
            return False
    return True


def invalidate(runtime, entity_id: str) -> None:
    """Discard every stored preset that includes a manually changed light."""
    for room, m in list(runtime.moods.items()):
        if entity_id in m["expected"]:
            runtime.moods.pop(room)
            runtime.changed()


def reconcile(runtime, room: str, context) -> None:
    """Forget a restore snapshot when feedback diverges after the settling interval."""
    m = runtime.moods.get(room)
    if not m or monotonic() < m["settle"] or matches(runtime, m["expected"]):
        return
    runtime.moods.pop(room)
    with Run(
        runtime, runtime.system, context, room, "manual_override", m["name"]
    ) as run:
        run.log("Levels changed · discarded restore snapshot")


def check_target(run, entity_id: str) -> dict:
    """Verify a labeled target is in scope, controllable and available."""
    device = run.rt.devices.get(entity_id)
    require(
        device
        and not device.get("hidden")
        and run.access.eligible(device)
        and run.access.control(entity_id)
        and run.access.current_target(entity_id, device),
        "Label, area or permission missing",
    )
    require(level(run.rt, entity_id) is not None, f"{entity_id} is unavailable")
    return device


async def set_one(run, entity_id: str, target, dim: bool = True) -> None:
    """Translate a validated percentage into an on, off or brightness command."""
    device = check_target(run, entity_id)
    kind = device["kind"]
    # No brightness parameter is permitted for an on/off-only circuit,
    # including Max, explicit level 100 and automatic restore.
    dim = dim and not device["on_off_only"]
    if target == "native":
        await run.send(entity_id, kind + ".turn_on")
        return
    if target not in (0, 100):
        require(
            dim
            and kind == "light"
            and dimmable(run.hass.states.get(entity_id).attributes),
            f"{entity_id} does not support dimming",
        )
    value = (
        {"brightness_pct": target}
        if target
        and dim
        and kind == "light"
        and dimmable(run.hass.states.get(entity_id).attributes)
        else {}
    )
    await run.send(entity_id, kind + (".turn_on" if target else ".turn_off"), **value)


@dataclass
class DimSession:
    """A short-lived, caller-scoped starting mix. No client-supplied device list."""

    scope: tuple
    original: dict
    seen: dict
    last: dict
    expires: float
    step: int = -1
    closed: bool = False
    pending: deque = field(default_factory=lambda: deque(maxlen=32))

    def observe(self, run, current: dict) -> None:
        """Accept delayed reports of our own levels. Stop on a manual edit."""
        for entity_id, value in current.items():
            if value == self.seen[entity_id]:
                continue
            context = run.hass.states.get(entity_id).context
            if not any(
                entity_id in targets
                and (
                    token in (context.id, context.parent_id)
                    or (
                        not context.user_id
                        and bool(value) == bool(targets[entity_id])
                        and abs(value - targets[entity_id]) <= 2
                    )
                )
                for token, targets in self.pending
            ):
                self.closed = True
                raise HomeAssistantError("Manual change interrupted dimming")
        self.seen = current


def supersede(runtime, ids) -> None:
    """Do not let a previous drag override a later command on a shared circuit."""
    for stroke in runtime.dim_sessions.values():
        if not stroke.original.keys().isdisjoint(ids):
            stroke.closed = True


def relative_levels(runtime, group, original, value, *, from_off=False):
    """Derive every sample from the starting levels, before per-light clamps."""
    current_schema = runtime.config.get("schema_version") == 3
    require(value >= 0 and (value or current_schema), "Choose a level")
    active = {
        entity_id: percentage
        for entity_id, percentage in original.items()
        if percentage
        and group[entity_id]["dim"]
        and not runtime.devices[entity_id]["on_off_only"]
    }
    if from_off and not any(original.values()):
        active = {
            entity_id: 100
            for entity_id, item in group.items()
            if item["dim"]
            and not runtime.devices[entity_id]["on_off_only"]
            and (item["starter"] == "native" or (item["starter"] or 0) > 0)
        }
    require(active, "No active dimmers")
    # Use the brightest active dimmer as the reference. With 80 and 40 percent at the start, a
    # request for 60 produces 60 and 30 before limits.
    peak = max(active.values())
    result = {}
    for entity_id, percentage in active.items():
        lower, upper = (
            (group[entity_id]["min"], group[entity_id]["max"])
            if current_schema
            else (1, 100)
        )
        # A stationary press at zero cannot turn on a light with a positive minimum.
        result[entity_id] = (
            0
            if not value and not original[entity_id]
            else max(lower, min(upper, round(percentage * value / peak)))
        )
    return result


async def live_dim(run, data) -> None:
    """Send the newest preview without awaiting state reports until release."""
    runtime, operation = run.rt, data["operation"]
    require(
        {"dim_session", "dim_step", "final", "level"} <= data.keys()
        and (
            (operation == "dim" and "room" in data and "device" not in data)
            or (operation == "device" and "device" in data and "zone" not in data)
        ),
        "Incomplete brightness adjustment",
    )
    value, step = data["level"], data["dim_step"]
    if operation == "device":
        entity_id = data["device"]
        device = check_target(run, entity_id)
        require(device["kind"] == "light" and not device["on_off_only"], "Not a dimmer")
        group = {entity_id: device}
    else:
        group = checked_group(run, data, operation)
    current = {entity_id: level(runtime, entity_id) for entity_id in group}
    key = (run.ctx.user_id, data["dim_session"])
    # Rebinding a helper can leave its own ID unchanged. A drag must never
    # acquire new lamps, an area or a new dimmer after its first sample.
    members = runtime.config.get("_group_members", {})
    scope = (
        operation,
        run.room,
        data.get("zone"),
        tuple(
            (entity_id, item["area"], item["dim"], members.get(entity_id, ()))
            for entity_id, item in group.items()
        ),
    )
    now = monotonic()
    sessions = runtime.dim_sessions
    for expired in [k for k, item in sessions.items() if item.expires <= now]:
        del sessions[expired]
    stroke = sessions.get(key)
    if step == 0:
        require(stroke is None, "Duplicate brightness adjustment")
        stroke = DimSession(scope, current, current, current, now + 30)
    require(
        stroke and not stroke.closed and step > stroke.step and stroke.scope == scope,
        "Brightness adjustment expired or superseded",
    )
    stroke.observe(run, current)
    if operation == "device":
        lower, upper = runtime.config.get("limits", {}).get(entity_id, (0, 100))
        targets = {entity_id: max(lower, min(value, upper)) if value else 0}
    else:
        targets = relative_levels(runtime, group, stroke.original, value, from_off=True)
    for entity_id in targets:
        require(dimmable(run.hass.states.get(entity_id).attributes), "Not a dimmer")
    if step == 0:
        supersede(runtime, group)
        if len(sessions) >= 32:
            del sessions[next(iter(sessions))]
        sessions[key] = stroke
    stroke.step = step
    # Close before IO. A failure must not allow later queued samples to resume.
    stroke.closed = True
    # Compare against the previous command. A slow lamp may still report its original level when
    # the finger reverses direction.
    changed = {
        entity_id: percentage
        for entity_id, percentage in targets.items()
        if percentage != stroke.last[entity_id]
    }
    for entity_id in changed:
        invalidate(runtime, entity_id)
    if changed:
        # Wait for HA to accept all commands before the next sample can dispatch.
        # A slow light should not multiply the latency of other lights in the mix.
        results = await asyncio.gather(
            *(
                set_one(run, entity_id, percentage)
                for entity_id, percentage in changed.items()
            ),
            return_exceptions=True,
        )
        for result in results:
            if isinstance(result, BaseException):
                raise result
        stroke.pending.append((run.ctx.id, changed))
    stroke.last = targets
    if data["final"]:
        await run.wait(
            "Brightness feedback",
            lambda: matches(runtime, targets),
            value,
            lambda: max(
                (level(runtime, entity_id) or 0 for entity_id in targets), default=0
            ),
            6,
        )
    else:
        stroke.expires = monotonic() + 30
        stroke.closed = False


async def execute(run, data: dict) -> None:
    """Serialize edits across scenes because several scenes can share one circuit."""
    # One lock covers all scenes because the same lamp can belong to two scenes. Check for
    # cancellation again once it is our turn.
    async with run.rt.lights:
        run.check()
        operation = data["operation"]
        if {"dim_session", "dim_step", "final"} & data.keys():
            await live_dim(run, data)
            return
        if operation == "studio_test":
            # The starter has no published controls. Rebuild the authorized
            # inventory on every explicit test. Never trust the editor snapshot.
            from . import studio

            require(
                run.access.admin
                and run.access.user
                and data.get("studio_revision") == run.rt.revision
            )
            eid = data.get("device", "")
            item = studio.inventory(run.rt, run.access.user)["entities"].get(eid)
            kind = eid.partition(".")[0]
            require(
                item
                and not item["reason"]
                and item["area"]
                and item["area"] == data.get("studio_area")
                and kind in {"light", "fan", "switch"}
                and not item["group"]
                and run.access.control(eid),
                "Check device, permission and area before testing.",
            )
            value = data.get("level")
            require(value is not None and (item["dim"] or value in (0, 100)))
            args = {}
            if value and item["dim"]:
                lo, hi = item["bounds"]
                args["brightness_pct"] = min(hi, max(lo, value))
            invalidate(run.rt, eid)
            supersede(run.rt, [eid])
            await run.send(eid, kind + (".turn_on" if value else ".turn_off"), **args)
            return
        if operation in ("fans", "switches"):
            scene = run.access.scene(run.room)
            kind = "fan" if operation == "fans" else "switch"
            ids = scene.get("_composition", {}).get(kind + "_button", [])
            require(ids, "No group assigned")

            def checked(eid):
                item = check_target(run, eid)
                require(
                    item["area"] in scene["areas"] and item["kind"] == kind,
                    "Check the assigned area",
                )
                return level(run.rt, eid)

            before = {eid: checked(eid) for eid in ids}
            target = 0 if any(before.values()) else 100
            for eid in ids:
                require(
                    checked(eid) == before[eid], "Device changed during group command"
                )
                if bool(target) != bool(before[eid]):
                    await set_one(run, eid, target, False)
            return
        if operation in ("device", "toggle_device"):
            await change_device(run, data, operation)
            return

        group = {
            entity_id: dict(item)
            for entity_id, item in checked_group(run, data, operation).items()
        }
        original, targets, source = plan_levels(run, data, operation, group)
        supersede(run.rt, group)
        await apply_levels(run, operation, group, original, targets, source)


async def change_device(run, data: dict, operation: str) -> None:
    """An individual adjustment invalidates any preset that owns this circuit."""
    runtime = run.rt
    entity_id = data.get("device", "")
    device = check_target(run, entity_id)
    value = data.get("level")
    if operation == "device":
        require(value is not None, "Specify a level")
        require(
            not device["on_off_only"] or value in (0, 100),
            "This device is on/off only",
        )
    else:
        value = 0 if level(runtime, entity_id) else 100
    if operation == "device" and value and device["dim"]:
        lower, upper = runtime.config.get("limits", {}).get(entity_id, (0, 100))
        value = max(lower, min(value, upper))
    supersede(runtime, [entity_id])
    invalidate(runtime, entity_id)
    await set_one(run, entity_id, value, operation == "device")
    if operation == "device" and 0 < value < 100:
        await run.wait(
            "Brightness feedback",
            lambda: matches(runtime, {entity_id: value}),
            value,
            lambda: level(runtime, entity_id),
            5,
        )
    else:
        await run.wait(
            "Power feedback",
            lambda: (
                bool(level(runtime, entity_id)) == bool(value)
                and level(runtime, entity_id) is not None
            ),
            "on" if value else "off",
            lambda: run.read(entity_id),
            5,
        )


def checked_group(run, data: dict, operation: str) -> dict:
    """Resolve all permissions and target areas before sending any command."""
    runtime, room = run.rt, run.room
    scene = run.access.scene(room)
    group = scene["lighting"]
    if "zone" in data:
        require(operation in {"off", "default", "dim"}, "Unsupported zone action")
        # Keep physical-room and legacy zone commands intact. An optional
        # composition zone is a strict subset with its own area boundary.
        zone = scene_options.find_zone(scene.get("_composition", {}), data["zone"])
        if zone:
            require(
                all(
                    group.get(eid, {}).get("area") == zone["area"]
                    for eid in zone["ids"]
                ),
                "Check the assigned room for this lighting zone",
            )
            # A zone toggle starts every member, including a light that the
            # primary button normally leaves off. Keep the profile immutable.
            group = {
                eid: {**group[eid], "starter": group[eid]["starter"] or "native"}
                for eid in zone["ids"]
            }
        else:
            group = {k: v for k, v in group.items() if v["zone"] == data["zone"]}
        require(group, "Unknown lighting zone")
    elif operation in ("toggle", "dim") and (spec := scene.get("_composition")):
        group = {eid: group[eid] for eid in spec["lights"]}
    require(group, "This scene has no lighting")
    if operation in {"calm", "movie", "focus", "max"} or operation.startswith("mood_"):
        require(
            operation in scene["presets"] and run.access.allowed("presets", operation),
            "Preset unavailable",
        )
    if operation == "restore":
        require(run.access.allowed("presets", runtime.moods.get(room, {}).get("name")))
    for entity_id, x in group.items():
        device = check_target(run, entity_id)
        require(
            device["kind"] == "light" and device["area"] == x["area"],
            f"Check the assigned area for {entity_id}",
        )
    return group


def plan_levels(
    run, data: dict, operation: str, group: dict
) -> tuple[dict, dict, dict | None]:
    """Compute the requested levels and preserve the original state for restore."""
    runtime, room, h = run.rt, run.room, run.hass
    original = {entity_id: level(runtime, entity_id) for entity_id in group}
    old = runtime.moods.get(room) if "zone" not in data else None
    if old and not matches(runtime, old["expected"]):
        runtime.moods.pop(room)
        run.log("Conflicting state · cleared previous preset")
        if operation == old["name"] or operation == "restore":
            raise HomeAssistantError("Levels changed. Restore cancelled.")
        old = None
    targets = {}
    source = None
    if operation == "restore" or (
        old
        and old["name"] == operation
        and not (operation == "max" and run.access.scene(room).get("_composition"))
    ):
        require(old, "No active preset")
        targets = old["original"].copy()
        run.log("Restore original levels")
    elif operation == "dim":
        targets = relative_levels(runtime, group, original, data.get("level", -1))
    elif operation == "off" or (operation == "toggle" and any(original.values())):
        targets = dict.fromkeys(group, 0)
    else:
        pattern = "starter" if operation in ("toggle", "default") else operation
        require(all(pattern in x for x in group.values()), "Preset unavailable")
        if pattern != "starter":
            source = old["original"] if old else original
        for entity_id, x in group.items():
            percentage = x[pattern]
            if percentage == "native":
                targets[entity_id] = percentage
            elif percentage is not None and (percentage >= 0 or original[entity_id]):
                targets[entity_id] = (
                    percentage
                    if percentage >= 0
                    else min(-percentage, original[entity_id])
                )
    for entity_id, percentage in targets.items():
        if percentage == "native":
            continue
        # Restore exact prior levels, even if a physical control set them
        # beyond a scene limit. Explicit Off always takes priority over min.
        adjust = source is not None or operation in ("default", "toggle")
        if runtime.config.get("schema_version") == 3 and adjust and percentage:
            percentage = targets[entity_id] = max(
                group[entity_id]["min"], min(percentage, group[entity_id]["max"])
            )
        if 0 < percentage < 100:
            require(
                group[entity_id]["dim"]
                and dimmable(h.states.get(entity_id).attributes),
                f"{entity_id} is not dimmable",
            )
    return original, targets, source


async def apply_levels(
    run, operation: str, group: dict, original: dict, targets: dict, source: dict | None
) -> None:
    """Stop at a manual override. Already completed changes remain in place.

    Publish a restorable mood only after the entire group confirms its levels.
    """
    runtime, room = run.rt, run.room
    for entity_id in group:
        invalidate(runtime, entity_id)
    expected = {**original, **targets}
    for entity_id, percentage in targets.items():
        # Do not reuse an earlier scene membership after a registry refresh.
        device = check_target(run, entity_id)
        require(
            device["kind"] == "light" and device["area"] == group[entity_id]["area"]
        )
        if level(runtime, entity_id) != original[entity_id]:
            raise HomeAssistantError("Manual change interrupted the group")
        if original[entity_id] == percentage:
            continue
        run.log(
            group[entity_id]["name"] + " · before change",
            percentage,
            original[entity_id],
        )
        await set_one(run, entity_id, percentage, group[entity_id]["dim"])
    await run.wait(
        "Lighting feedback",
        lambda: matches(runtime, expected),
        "Configured levels",
        lambda: (
            "Confirmed"
            if matches(runtime, expected)
            else ", ".join(
                f"{group[k]['name']} {level(runtime, k)}"
                for k, v in expected.items()
                if not matches(runtime, {k: v})
            )
        ),
        6,
    )
    if source is not None:
        runtime.moods[room] = {
            "original": source,
            "expected": expected,
            "name": operation,
            "settle": monotonic() + 3,
        }
        runtime.settle(room, run.ctx, 3.1)
