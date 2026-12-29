"""Exercise live adjustments with a real local HA service bus and simulated devices."""

import asyncio

from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError


async def check_live_lighting(rt, owner, viewer, sent, fake):
    """Test both profile fixtures without exposing any installation-specific IDs."""
    from custom_components.ensemble import lighting, registry, websocket

    hass = rt.hass
    room = rt.config["navigation"]["home"]
    group = rt.config["scenes"][room]["lighting"]
    a, b, inactive = [k for k in group if group[k]["dim"]][:3]
    binary = next(k for k in group if not group[k]["dim"])
    saved = {k: dict(v) for k, v in group.items()}
    limits = dict(rt.config["limits"])

    async def command(user=owner, **data):
        """Send a request through HA as the specified test user."""
        await hass.services.async_call(
            "ensemble",
            "set_lighting",
            data,
            blocking=True,
            context=Context(user_id=user.id),
        )

    def sample(n, step, value, *, final=False, device=None, user=owner, **args):
        """Describe a single position in an identified dimming gesture."""
        target = (
            {"operation": "device", "device": device}
            if device
            else {"operation": "dim", "room": room}
        )
        return command(
            user,
            **target,
            dim_session=f"{n:024x}",
            dim_step=step,
            level=value,
            final=final,
            **args,
        )

    async def denied(request):
        """Require rejection and verify that no hardware calls were recorded."""
        count = len(sent)
        try:
            await request
        except HomeAssistantError:
            assert len(sent) == count
            return
        raise AssertionError("Unexpectedly accepted a stale or unauthorized adjustment")

    def report(eid, n, ctx=None):
        """Publish a simulated brightness percentage using HA’s 255-point scale."""
        attrs = dict(hass.states.get(eid).attributes)
        attrs["brightness"] = round(n * 255 / 100)
        hass.states.async_set(eid, "on" if n else "off", attrs, context=ctx)

    def mix():
        """Read the test lights in a fixed order for an exact comparison."""
        return [lighting.level(rt, eid) for eid in (a, b, inactive, binary)]

    await command(room=room, operation="off")
    for lamp in group.values():
        lamp["starter"] = None
    group[a]["starter"] = 100
    group[b]["starter"] = "native"
    group[inactive]["starter"] = 0
    group[binary]["starter"] = 100
    head = rt.history[0]
    sent.clear()
    await sample(1, 0, 35)
    assert mix() == [35, 35, 0, 0] and rt.history[0] is head
    await sample(1, 1, 0)
    assert mix() == [0, 0, 0, 0]
    await sample(1, 2, 55)
    count = len(sent)
    await sample(1, 3, 55, final=True)
    assert len(sent) == count and mix() == [55, 55, 0, 0]
    assert rt.history[0]["outcome"] == "success" and rt.history[1] is head
    await denied(sample(1, 4, 90, final=True))
    await denied(sample(1, 0, 5))
    await denied(sample(2, 0, 70, device=binary))
    print(
        "PASS live group defaults, zero reversal, no binary writes, one confirmed history item"
    )

    group[a]["max"] = 65
    group[b]["min"] = 12
    rt.config["limits"].update({a: (0, 65), b: (12, 100)})
    snap = websocket.snapshot(rt, registry.Access(rt, owner))
    assert snap["devices"][a]["max"] == 65 and snap["devices"][b]["min"] == 12
    report(a, 40)
    report(b, 20)
    report(binary, 100)
    await sample(3, 0, 100)
    assert mix() == [65, 50, 0, 100]
    await sample(3, 1, 10)
    assert mix() == [10, 12, 0, 100]
    await sample(3, 2, 50, final=True)
    assert mix() == [50, 25, 0, 100]
    await sample(4, 0, 0, final=True)
    assert mix() == [0, 12, 0, 100]
    await sample(5, 0, 0, device=b, final=True)
    assert mix() == [0, 0, 0, 100]
    await denied(sample(6, 0, 60))
    await command(room=room, operation="off")
    zone = group[a]["zone"]
    await sample(7, 0, 40, zone=zone)
    assert all(group[e]["zone"] == zone for e in group if lighting.level(rt, e))
    await sample(7, 1, 30, zone=zone, final=True)
    print(
        "PASS live zone scope, original ratios through clamps, inactive isolation and individual off"
    )

    await sample(8, 0, 100, device=a)
    assert lighting.level(rt, a) == 65
    await denied(sample(8, 1, 55, device=b))
    await denied(sample(8, 1, 55, device=a, user=viewer))
    await sample(8, 3, 45, device=a)
    await denied(sample(8, 2, 30, device=a))
    report(a, 16)
    await denied(sample(8, 4, 35, device=a, final=True))
    await sample(9, 0, 50, device=a)
    await command(operation="device", device=a, level=20)
    await denied(sample(9, 1, 40, device=a, final=True))
    await sample(10, 0, 70, device=a)
    rt.dim_sessions[(owner.id, f"{10:024x}")].expires = 0
    await denied(sample(10, 1, 10, device=a))
    # A scope change between two samples must be noticed before any new write.
    await sample(11, 0, 40, device=a)
    rt.config["rooms"]["exclude"].append(a)
    try:
        await denied(sample(11, 1, 10, device=a))
    finally:
        rt.config["rooms"]["exclude"].remove(a)
    print(
        "PASS caller and target isolation, stale samples, manual changes, supersession, timeout and permissions"
    )

    await command(room=room, operation="off")
    pending = []
    ready = asyncio.Event()

    async def lag(call):
        """Hold a command so the test can deliver the hardware report later."""
        pending.append(call)
        ready.set()

    for action in ("turn_on", "turn_off"):
        hass.services.async_register("light", action, lag)
    try:
        async with asyncio.timeout(2):
            await sample(12, 0, 60, device=a)
            # The original off state is still reported. A reversal must still send off.
            await sample(12, 1, 0, device=a)
            assert [x.service for x in pending] == ["turn_on", "turn_off"]
            report(a, 60, pending[0].context)
            ready.clear()
            released = asyncio.create_task(sample(12, 2, 55, device=a, final=True))
            await ready.wait()
            assert not released.done() and pending[-1].data["brightness_pct"] == 55
            report(a, 55, pending[-1].context)
            await released
            assert lighting.level(rt, a) == 55
    finally:
        for action in ("turn_on", "turn_off"):
            hass.services.async_register("light", action, fake)
        group.update(saved)
        rt.config["limits"] = limits
    await command(room=room, operation="off")
    print(
        "PASS immediate preview despite delayed feedback, reverse through stale state and final confirmation"
    )
