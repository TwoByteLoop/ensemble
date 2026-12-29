"""Apple TV keyboard focus discovery on the isolated Home Assistant registry."""

from types import SimpleNamespace

from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er


def check_keyboard_focus(rt, owner, entry, label):
    """Check how the integration identifies one eligible keyboard sensor."""
    from custom_components.ensemble import registry, websocket

    hass = rt.hass
    devices = dr.async_get(hass)
    entities = er.async_get(hass)
    access = registry.Access(rt, owner)
    home = rt.config["navigation"]["home"]
    av = rt.config["scenes"][home]["av"]
    old = av["apple"]
    linked = devices.async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={("apple_tv", "screen")}
    )
    other = devices.async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={("apple_tv", "other")}
    )
    created = []

    def add(
        name,
        domain="binary_sensor",
        device=linked,
        key="keyboard_focused",
        config=entry,
    ):
        """Register a candidate sensor on a simulated player."""
        eid = entities.async_get_or_create(
            domain,
            "apple_tv",
            name,
            device_id=device.id,
            config_entry=config,
            suggested_object_id=name,
            translation_key=key,
        ).entity_id
        hass.states.async_set(eid, "on")
        created.append(eid)
        return eid

    try:
        player = av["apple"] = add("renamed_box", "media_player", key=None)
        add("renamed_box_keyboard_focus", device=other)
        add("unrelated", key="unrelated")
        add("different_entry", config=None)
        assert websocket.apple_keyboard_focus(rt, access, player) is None
        sensor = add("renamed_field")
        # Hidden is a presentation preference. Never promote this passive
        # signal to a device or allow a matching name to override its link.
        entities.async_update_entity(sensor, hidden_by=er.RegistryEntryHider.USER)
        data = websocket.snapshot(rt, access)
        assert data["pages"][home]["av"]["appleKeyboardFocus"] == sensor
        assert sensor in data["watch"] and sensor not in data["devices"]
        limited = registry.Access(rt, owner)
        limited.user = SimpleNamespace(
            is_active=True,
            permissions=SimpleNamespace(
                check_entity=lambda eid, policy: eid != sensor,
            ),
        )
        denied = websocket.snapshot(rt, limited)
        assert "appleKeyboardFocus" not in denied["pages"][home]["av"]
        assert sensor not in denied["watch"]
        limited = registry.Access(rt, owner)
        limited.controls = False
        assert sensor not in websocket.snapshot(rt, limited)["watch"]
        entities.async_update_entity(sensor, labels={label.label_id})
        assert websocket.apple_keyboard_focus(rt, access, player) is None
        entities.async_update_entity(
            sensor, labels=set(), disabled_by=er.RegistryEntryDisabler.USER
        )
        assert websocket.apple_keyboard_focus(rt, access, player) is None
        entities.async_update_entity(sensor, disabled_by=None)
        assert websocket.apple_keyboard_focus(rt, access, player) == sensor
        add("duplicate")
        assert websocket.apple_keyboard_focus(rt, access, player) is None
    finally:
        av["apple"] = old
        for eid in created:
            entities.async_remove(eid)
            hass.states.async_remove(eid)
        devices.async_remove_device(linked.id)
        devices.async_remove_device(other.id)
    print(
        "PASS Apple TV keyboard registry links, hidden signals, exclusions and access"
    )
