"""Light helper discovery, access and assignment diagnostics on the local HA registry."""

from pathlib import Path
from types import SimpleNamespace

from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er


async def check_light_groups(rt, owner, viewer, room, helper, members, omit, sent):
    """Check group membership, permissions and supported commands in local HA."""
    from custom_components.ensemble import registry, schema, studio, websocket

    hass = rt.hass
    entities = er.async_get(hass)
    user = registry.Access(rt, owner)
    scene = rt.config["scenes"][room]
    base = hass.states.get(helper)
    attrs = dict(base.attributes)
    first, second = members

    def refresh():
        """Refresh the discovered devices after a change to the group."""
        rt.devices = registry.inventory(hass, rt.config)
        data = websocket.snapshot(rt, user)
        row = next(x for x in data["review"][room] if x["id"] == helper)
        assert data["pages"][room]["complete"] == (row["status"] == "Assigned")
        return row["status"]

    async def send(target=helper, denied=False):
        """Clear earlier calls before testing a new light command."""
        sent.clear()
        try:
            await hass.services.async_call(
                "ensemble",
                "set_lighting",
                {"device": target, "operation": "toggle_device"},
                blocking=True,
                context=Context(user_id=owner.id),
            )
        except HomeAssistantError:
            assert denied and not sent
            return
        assert not denied and [e for e, _ in sent] == [target]

    assert refresh() == "Assigned"
    scan = studio.inventory(rt, owner)["entities"]
    assert not scan[helper]["reason"] and not set(members).intersection(scan)
    # The initial Studio scan must also permit an eligible helper, without
    # publishing the candidate inventory into the admin-only starter.
    defaults = Path(registry.__file__).parent / "defaults"
    starter = await hass.async_add_executor_job(schema.load, defaults)
    stub = SimpleNamespace(
        hass=hass, config=starter, closed=False, revision="test", devices={}
    )
    scan = studio.inventory(stub, owner)["entities"]
    assert not scan[helper]["reason"] and not set(members).intersection(scan)
    assert not stub.devices and "_group_members" not in starter
    assert "review" not in websocket.snapshot(rt, registry.Access(rt, viewer))
    await send()
    await send()
    await send(first, denied=True)
    # Visible and hidden constituents cannot leak through a projection or be
    # controlled transitively when their own permissions are missing.
    restricted = registry.Access(rt, viewer)
    restricted.role = {**restricted.role, "devices": [helper, first]}
    assert helper not in restricted.devices(rt) and not restricted.control(helper)
    view_only = registry.Access(
        rt,
        SimpleNamespace(
            id=viewer.id,
            is_active=True,
            is_admin=False,
            permissions=SimpleNamespace(
                check_entity=lambda eid, policy: (
                    eid != second or policy != POLICY_CONTROL
                )
            ),
        ),
    )
    assert not view_only.devices(rt)[helper]["control"] and not view_only.control(
        helper
    )
    assert not websocket.snapshot(rt, view_only)["pages"][room]["complete"]

    # Change the member list without updating the registry. The next command
    # must fail even before the debounced rebuild processes a membership edit.
    for ids, reason in (
        ([], "Group membership unavailable"),
        ([first, helper], "Repeated group member"),
        ([first, first], "Repeated group member"),
        ([first, "light.missing_lab_member"], "Missing group member"),
        ([first, "switch.some_switch"], "Invalid light group"),
    ):
        hass.states.async_set(helper, "off", {**attrs, "entity_id": ids})
        await send(denied=True)
        assert refresh() == reason
        assert helper not in rt.devices and first in rt.devices
        hass.states.async_set(helper, "off", attrs)
        assert refresh() == "Assigned"

    # A change to another valid member list must still invalidate an in-progress drag.
    async def drag(step):
        """Send a sample from an active brightness gesture."""
        await hass.services.async_call(
            "ensemble",
            "set_lighting",
            {
                "device": helper,
                "operation": "device",
                "level": 35 + step,
                "dim_step": step,
                "dim_session": "ab" * 12,
                "final": bool(step),
            },
            blocking=True,
            context=Context(user_id=owner.id),
        )

    await drag(0)
    hass.states.async_set(
        helper, "on", {**attrs, "entity_id": [first], "brightness": 89}
    )
    assert refresh() == "Assigned"
    sent.clear()
    try:
        await drag(1)
    except HomeAssistantError:
        assert not sent
    else:
        raise AssertionError("Stale drag after a group rebind")
    hass.states.async_set(helper, "off", attrs)
    assert refresh() == "Assigned"

    # User-hidden and excluded bulbs must not become controllable by helper.
    for blocked, restore, reason in [
        (
            {"hidden_by": er.RegistryEntryHider.USER},
            {"hidden_by": None},
            "Group member hidden, disabled or excluded",
        ),
        (
            {"labels": {omit.label_id}},
            {"labels": set()},
            "Group member hidden, disabled or excluded",
        ),
        (
            {"area_id": rt.config["scenes"][rt.config["navigation"]["home"]]["area"]},
            {"area_id": scene["area"]},
            "Group spans multiple areas",
        ),
    ]:
        entities.async_update_entity(first, **blocked)
        await send(denied=True)
        assert refresh() == reason
        entities.async_update_entity(first, **restore)
        assert refresh() == "Assigned"

    # Overlapping configuration cannot trigger duplicate operations. Removing
    # the conflicting assignment restores the original group without a restart.
    scene["lighting"][first] = dict(scene["lighting"][helper])
    try:
        assert refresh() == "Overlapping light assignments"
        assert helper not in rt.devices and first in rt.devices
        await send(denied=True)
    finally:
        del scene["lighting"][first]
        assert refresh() == "Assigned"
    entities.async_update_entity(helper, area_id=None)
    assert refresh() == "No area assigned"
    entities.async_update_entity(helper, area_id=scene["area"])
    assert refresh() == "Assigned"
    assert not set(members).intersection(rt.devices)
    print(
        "PASS light groups, hidden members, grants, membership changes, overlap, single HA command and recovery"
    )
    await check_onoff_group(rt, owner, room, helper, members, sent)


async def check_onoff_group(rt, owner, room, helper, members, sent):
    """Discover a switch-backed light group from HA modes alone, with no overrides."""
    from custom_components.ensemble import lighting, registry, websocket

    hass = rt.hass
    entities = er.async_get(hass)
    group = rt.config["scenes"][room]["lighting"]
    ids = {helper, *members}
    assert ids.isdisjoint(rt.config["on_off_only"])
    saved = {eid: hass.states.get(eid) for eid in (*group, *members)}
    hidden = {eid: entities.async_get(eid).hidden_by for eid in members}
    sessions = dict(rt.dim_sessions)
    dimmer = next(e for e, spec in group.items() if e != helper and spec["dim"])

    async def command(operation, **data):
        """Record the calls from a single requested operation."""
        sent.clear()
        await hass.services.async_call(
            "ensemble",
            "set_lighting",
            {"operation": operation, **data},
            blocking=True,
            context=Context(user_id=owner.id),
        )

    def check_power(expected):
        """Compare the recorded power requests with the expected group targets."""
        assert [d for eid, d in sent if eid in ids] == [{"entity_id": helper}]
        assert hass.states.get(helper).state == expected

    try:
        for eid in members:
            entities.async_update_entity(
                eid, hidden_by=er.RegistryEntryHider.INTEGRATION
            )
        for eid in ids:
            attrs = dict(saved[eid].attributes)
            attrs.pop("brightness", None)
            attrs["supported_color_modes"] = ["onoff"]
            hass.states.async_set(eid, "off", attrs)
        rt.devices = registry.inventory(hass, rt.config)
        data = websocket.snapshot(rt, registry.Access(rt, owner))
        page = data["pages"][room]
        assert page["complete"] and data["devices"][helper]["control"]
        assert (
            ids.intersection(data["devices"])
            == ids.intersection(data["watch"])
            == {helper}
        )
        assert (
            not data["devices"][helper]["dim"] and not page["lighting"][helper]["dim"]
        )

        # Exercise both service paths. A rejected adjustment must send nothing.
        for options in ({}, {"dim_session": "cd" * 12, "dim_step": 0, "final": True}):
            try:
                await command("device", device=helper, level=45, **options)
            except HomeAssistantError:
                assert not sent
            else:
                raise AssertionError("Accepted brightness for an on/off light group")

        await command("off", room=room)
        await command("device", device=dimmer, level=30)
        for state, level in (("on", 55), ("off", 35)):
            await command("toggle_device", device=helper)
            check_power(state)
            for step in (0, 1):
                await command(
                    "dim",
                    room=room,
                    level=level + step,
                    dim_session=f"{level:024x}",
                    dim_step=step,
                    final=bool(step),
                )
                assert [eid for eid, _ in sent] == [dimmer]
                assert lighting.level(rt, dimmer) == level + step
                assert hass.states.get(helper).state == state

        for preset, state in (("movie", "on"), ("calm", "off")):
            await command(preset, room=room)
            check_power(state)
        await command("off", room=room)
    finally:
        for eid, previous in hidden.items():
            entities.async_update_entity(eid, hidden_by=previous)
        for eid, state in saved.items():
            hass.states.async_set(eid, state.state, dict(state.attributes))
        rt.dim_sessions.clear()
        rt.dim_sessions.update(sessions)
        rt.devices = registry.inventory(hass, rt.config)
    print(
        "PASS on/off group discovery, single toggles and presets, dimming isolation and rejection"
    )
