"""Room-scoped light levels, coordinated dimming and manual override handling."""

from time import monotonic

from homeassistant.exceptions import HomeAssistantError

from .execution_history import Run
from .registry import dimmable, require


def level(rt, eid: str) -> int | None:
    """Return a percentage or None for unknown feedback. Binary lights ignore brightness."""
    s = rt.hass.states.get(eid)
    if not s or s.attributes.get("restored") or s.state not in ("on", "off"):
        return None
    if s.state == "off":
        return 0
    if rt.devices.get(eid, {}).get("on_off_only"):
        return 100
    b = s.attributes.get("brightness")
    return max(1, round(b * 100 / 255)) if isinstance(b, int) else 100


def matches(rt, expected) -> bool:
    """Allow two percentage points for hardware rounding and state conversion."""
    for eid, target in expected.items():
        actual = level(rt, eid)
        if target == "native":
            if not actual:
                return False
            continue
        if actual is None or bool(actual) != bool(target) or abs(actual - target) > 2:
            return False
    return True


def invalidate(rt, eid: str) -> None:
    """Discard every stored preset that includes a manually changed light."""
    for room, m in list(rt.moods.items()):
        if eid in m["expected"]:
            rt.moods.pop(room)
            rt.changed()


def reconcile(rt, room: str, ctx) -> None:
    """Forget a restore snapshot when feedback diverges after the settling interval."""
    m = rt.moods.get(room)
    if not m or monotonic() < m["settle"] or matches(rt, m["expected"]):
        return
    rt.moods.pop(room)
    with Run(rt, rt.system, ctx, room, "manual_override", m["name"]) as run:
        run.log("Levels changed · discarded restore snapshot")


def check_target(run, eid: str) -> dict:
    """Verify a labeled target is in scope, controllable and available."""
    d = run.rt.devices.get(eid)
    require(
        d
        and not d.get("hidden")
        and run.access.eligible(d)
        and run.access.control(eid)
        and run.access.current_target(eid, d),
        "Label, area or permission missing",
    )
    require(level(run.rt, eid) is not None, f"{eid} is unavailable")
    return d


async def set_one(run, eid: str, target, dim: bool = True) -> None:
    """Translate a validated percentage into an on, off or brightness command."""
    d = check_target(run, eid)
    kind = d["kind"]
    # No brightness parameter is permitted for an on/off-only circuit,
    # including Max, explicit level 100 and automatic restore.
    dim = dim and not d["on_off_only"]
    if target == "native":
        await run.send(eid, kind + ".turn_on")
        return
    if target not in (0, 100):
        require(
            dim and kind == "light" and dimmable(run.hass.states.get(eid).attributes),
            f"{eid} does not support dimming",
        )
    value = (
        {"brightness_pct": target}
        if target
        and dim
        and kind == "light"
        and dimmable(run.hass.states.get(eid).attributes)
        else {}
    )
    await run.send(eid, kind + (".turn_on" if target else ".turn_off"), **value)


async def execute(run, data: dict) -> None:
    """Serialize edits across scenes because several scenes can share one circuit."""
    async with run.rt.lights:
        run.check()
        op = data["operation"]
        if op in ("device", "toggle_device"):
            await change_device(run, data, op)
            return

        group = {eid: dict(item) for eid, item in checked_group(run, data, op).items()}
        original, targets, source = plan_levels(run, data, op, group)
        await apply_levels(run, op, group, original, targets, source)


async def change_device(run, data: dict, op: str) -> None:
    """An individual adjustment invalidates any preset that owns this circuit."""
    rt = run.rt
    eid = data.get("device", "")
    device = check_target(run, eid)
    value = data.get("level")
    if op == "device":
        require(value is not None, "Specify a level")
        require(
            not device["on_off_only"] or value in (0, 100),
            "This device is on/off only",
        )
    else:
        value = 0 if level(rt, eid) else 100
    if op == "device" and value and device["dim"]:
        lower, upper = rt.config.get("limits", {}).get(eid, (0, 100))
        value = max(lower, min(value, upper))
    invalidate(rt, eid)
    await set_one(run, eid, value, op == "device")
    if op == "device" and 0 < value < 100:
        await run.wait(
            "Brightness feedback",
            lambda: matches(rt, {eid: value}),
            value,
            lambda: level(rt, eid),
            5,
        )
    else:
        await run.wait(
            "Power feedback",
            lambda: bool(level(rt, eid)) == bool(value) and level(rt, eid) is not None,
            "on" if value else "off",
            lambda: run.read(eid),
            5,
        )


def checked_group(run, data: dict, op: str) -> dict:
    """Resolve all permissions and target areas before sending any command."""
    rt, room = run.rt, run.room
    scene = run.access.scene(room)
    group = scene["lighting"]
    if "zone" in data:
        require(op in {"off", "default", "dim"}, "Unsupported zone action")
        group = {k: v for k, v in group.items() if v["zone"] == data["zone"]}
        require(group, "Unknown lighting zone")
    require(group, "This scene has no lighting")
    if op in {"calm", "movie", "focus", "max"}:
        require(
            op in scene["presets"] and run.access.allowed("presets", op),
            "Preset unavailable",
        )
    if op == "restore":
        require(run.access.allowed("presets", rt.moods.get(room, {}).get("name")))
    for eid, x in group.items():
        device = check_target(run, eid)
        require(
            device["kind"] == "light" and device["area"] == x["area"],
            f"Check the assigned area for {eid}",
        )
    return group


def plan_levels(
    run, data: dict, op: str, group: dict
) -> tuple[dict, dict, dict | None]:
    """Compute the requested levels and preserve the original state for restore."""
    rt, room, h = run.rt, run.room, run.hass
    original = {eid: level(rt, eid) for eid in group}
    old = rt.moods.get(room) if "zone" not in data else None
    if old and not matches(rt, old["expected"]):
        rt.moods.pop(room)
        run.log("Conflicting state · cleared previous preset")
        if op == old["name"] or op == "restore":
            raise HomeAssistantError("Levels changed. Restore cancelled.")
        old = None
    targets = {}
    source = None
    if op == "restore" or (old and old["name"] == op):
        require(old, "No active preset")
        targets = old["original"].copy()
        run.log("Restore original levels")
    elif op == "dim":
        require(
            data.get("level", -1) >= 0
            and (data["level"] or rt.config.get("schema_version") == 3),
            "Choose a level",
        )
        active = {
            eid: current
            for eid, current in original.items()
            if current and group[eid]["dim"]
        }
        require(active, "No active dimmers")
        targets = {
            eid: max(
                0 if rt.config.get("schema_version") == 3 else 1,
                round(n * data["level"] / max(active.values())),
            )
            for eid, n in active.items()
        }
    elif op == "off" or (op == "toggle" and any(original.values())):
        targets = dict.fromkeys(group, 0)
    else:
        pattern = "starter" if op in ("toggle", "default") else op
        require(all(pattern in x for x in group.values()), "Preset unavailable")
        if pattern != "starter":
            source = old["original"] if old else original
        for eid, x in group.items():
            n = x[pattern]
            if n == "native":
                targets[eid] = n
            elif n is not None and (n >= 0 or original[eid]):
                targets[eid] = n if n >= 0 else min(-n, original[eid])
    for eid, n in targets.items():
        if n == "native":
            continue
        # Restore exact prior levels, even if a physical control set them
        # beyond a scene limit. Explicit Off always takes priority over min.
        adjust = source is not None or op in ("dim", "default", "toggle")
        if rt.config.get("schema_version") == 3 and adjust and (n or op == "dim"):
            n = targets[eid] = max(group[eid]["min"], min(n, group[eid]["max"]))
        if 0 < n < 100:
            require(
                group[eid]["dim"] and dimmable(h.states.get(eid).attributes),
                f"{eid} is not dimmable",
            )
    return original, targets, source


async def apply_levels(
    run, op: str, group: dict, original: dict, targets: dict, source: dict | None
) -> None:
    """Stop at a manual override. Already completed changes remain in place.

    Publish a restorable mood only after the entire group confirms its levels.
    """
    rt, room = run.rt, run.room
    for eid in group:
        invalidate(rt, eid)
    expected = {**original, **targets}
    for eid, n in targets.items():
        # Do not reuse an earlier scene membership after a registry refresh.
        device = check_target(run, eid)
        require(device["kind"] == "light" and device["area"] == group[eid]["area"])
        if level(rt, eid) != original[eid]:
            raise HomeAssistantError("Manual change interrupted the group")
        if original[eid] == n:
            continue
        run.log(group[eid]["name"] + " · before change", n, original[eid])
        await set_one(run, eid, n, group[eid]["dim"])
    await run.wait(
        "Lighting feedback",
        lambda: matches(rt, expected),
        "Configured levels",
        lambda: (
            "Confirmed"
            if matches(rt, expected)
            else ", ".join(
                f"{group[k]['name']} {level(rt, k)}"
                for k, v in expected.items()
                if not matches(rt, {k: v})
            )
        ),
        6,
    )
    if source is not None:
        rt.moods[room] = {
            "original": source,
            "expected": expected,
            "name": op,
            "settle": monotonic() + 3,
        }
        rt.settle(room, run.ctx, 3.1)
