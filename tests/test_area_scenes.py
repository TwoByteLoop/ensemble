"""Exercise an opt-in area profile against the real registry in the local HA lab."""

import asyncio
import json
import os
import sys
import tempfile
from pathlib import Path

from homeassistant import core
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_USER
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers import label_registry as lr

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


async def check_area_scenes(hass, entry, path):
    """Test a ZIP review, simulated service calls, sensor precedence and recovery."""
    from custom_components.ensemble import (
        lighting,
        profile_api,
        profile_files,
        registry,
        websocket,
    )

    rt = entry.runtime_data
    owner = await hass.auth.async_create_user("Admin", group_ids=[GROUP_ID_ADMIN])
    viewer = await hass.auth.async_create_user("Viewer", group_ids=[GROUP_ID_USER])
    source = Path(os.environ.get("TEST_PROFILE", ROOT / "examples/demo"))
    payload = profile_files.pack(profile_files.snapshot(source))
    manager = profile_api.ProfileView(hass)
    review = await manager.change(rt, owner, payload, "", None)
    assert not rt.config.get("discovery")
    imported = await manager.change(rt, owner, payload, "", review["token"])
    assert rt.config["discovery"]
    rooms = ar.async_get(hass)
    floors = fr.async_get(hass)
    entities = er.async_get(hass)
    devices = dr.async_get(hass)
    labels = lr.async_get(hass)
    main_floor = floors.async_create("Main").floor_id
    upstairs = floors.async_create("Upstairs").floor_id
    basement = floors.async_create("Basement").floor_id
    extra_fixture = (
        json.loads(Path(os.environ["AREA_FIXTURE"]).read_text())
        if "AREA_FIXTURE" in os.environ
        else {}
    )
    areas = {}
    plan = {
        main_floor: [
            "Living Room",
            "Kitchen",
            "Dining Room",
            "Office",
            "Foyer",
            "Half Bath",
            "Laundry Room",
            "Garage",
        ],
        upstairs: [
            "Master Bedroom",
            "Master Bathroom",
            "Guest Room",
            "Bonus Room",
            "Upstairs Bathroom",
            "Attic",
        ],
        basement: ["Basement", "Basement Bathroom", "Utility Room"],
        None: ["Outside"],
    }
    for floor, names in plan.items():
        for name in names + extra_fixture.get("rooms", {}).get(names[0], []):
            a = rooms.async_get_area_by_name(name) or rooms.async_create(name)
            rooms.async_update(a.id, floor_id=floor)
            areas[name] = a.id

    def add(eid, a, attrs, device=None, platform="lab"):
        """Register a fictional entity with an area and a predictable ID."""
        domain, obj = eid.split(".")
        e = entities.async_get_or_create(
            domain,
            platform,
            obj,
            suggested_object_id=obj,
            original_name="Occupancy"
            if device and attrs.get("device_class") == "occupancy"
            else attrs.get("friendly_name") or obj.replace("_", " ").title(),
            device_id=device,
        )
        assert e.entity_id == eid
        if a:
            entities.async_update_entity(eid, area_id=areas[a])
        hass.states.async_set(eid, "off" if domain != "sensor" else "57", attrs)
        return eid

    def snap(user=owner):
        """Read the pages that this test account can see."""
        return websocket.snapshot(rt, registry.Access(rt, user))

    def refresh():
        """Rebuild the inventory after changing a device in the test registry."""
        rt.devices = registry.inventory(hass, rt.config)

    home, _bed, _study, lounge = rt.config["scenes"]
    scenes = rt.config["scenes"]
    names = [
        [
            "Lights",
            "Fireplace Lights",
            "Fan Light",
            "Lamp",
            "Lights 1",
            "Lights 2",
            "Counter Lights 1",
            "Counter Lights 2",
            "Table Light",
            "Sink Light",
        ],
        ["Ceiling Lights", "Fan Light", "Bed Light 1", "Bed Light 2", "Dresser Lights"],
        ["Light", "Desk Light 1", "Closet Light"],
        ["Theater Lights 1", "Theater Lights 2", "Game Room Lights", "Wet Bar Lights"],
    ]
    # One ordinary visible member and one automatically hidden by HA. Only
    # the controlling light group should appear in the household inventory.
    members = [
        add(
            "light.demo_member_" + n,
            "Master Bedroom",
            {"supported_color_modes": ["brightness"]},
        )
        for n in ("left", "right")
    ]
    entities.async_update_entity(
        members[1], hidden_by=er.RegistryEntryHider.INTEGRATION
    )
    helper = list(scenes[_bed]["lighting"])[4]
    for index, (name, scene) in enumerate(scenes.items()):
        for n, eid in enumerate(scene["lighting"]):
            area = scene["_areas"][int(name == home and n >= 4)]
            add(
                eid,
                area,
                {
                    "supported_color_modes": ["brightness"],
                    "friendly_name": names[index][n]
                    if n < len(names[index])
                    else scene["lighting"][eid]["name"],
                    **({"entity_id": members} if eid == helper else {}),
                },
                platform="group" if eid == helper else "lab",
            )
        if fan := scene.get("fan"):
            add(fan, scene["_areas"][0], {"friendly_name": "Ceiling Fan"})
    temp = add(
        "sensor.demo_room_temp",
        "Basement",
        {"device_class": "temperature", "unit_of_measurement": "°F"},
    )
    rh = add(
        "sensor.demo_room_humidity",
        "Basement",
        {"device_class": "humidity", "unit_of_measurement": "%"},
    )
    monitor = devices.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("ensemble", "lab_monitor")},
        name="Monitor",
        model="Apollo AIR-1",
    )
    air = add(
        "sensor.another_source", "Basement", {"device_class": "temperature"}, monitor.id
    )
    add(
        "sensor.secondary_humidity",
        "Basement",
        {"device_class": "humidity"},
        monitor.id,
    )
    extra = add("light.demo_extra_control", "Basement", {"friendly_name": "Stairs"})
    unassigned = add("light.unassigned", None, {})
    hidden = add("light.indicator", "Basement", {})
    entities.async_update_entity(hidden, hidden_by=er.RegistryEntryHider.USER)
    excluded = add("fan.excluded", "Basement", {})
    label = labels.async_create("Ensemble Exclude")
    entities.async_update_entity(excluded, labels={label.label_id})
    refresh()

    def readings():
        """Look up the readings on the lounge page after discovery."""
        return snap()["pages"][lounge]["readings"]

    assert snap()["pages"][lounge]["floor"] == "Basement"
    assert all(k not in rt.devices for k in (unassigned, hidden, excluded))
    assert snap()["unassigned"][lounge] == [extra]
    # Non-zoned scenes also offer extra lights to an administrator. Moving
    # one into the area must never expand the configured scene command.
    assert not snap()["pages"][home]["custom_zones"]
    entities.async_update_entity(extra, area_id=areas["Living Room"])
    refresh()
    moved = snap()
    assert (
        extra in moved["unassigned"][home]
        and extra not in moved["pages"][home]["lighting"]
    )
    assert extra not in moved["unassigned"][lounge]
    assert "unassigned" not in snap(viewer)
    entities.async_update_entity(extra, area_id=areas["Basement"])
    refresh()
    assert extra not in snap()["unassigned"][home]
    print(
        "PASS Backstage membership in zoned and non-zoned scenes, no implicit assignment"
    )
    assert len(snap()["pages"][home]["areas"]) == 2
    assert snap()["pages"][home]["readings"]["temperature"].startswith("sensor.")
    assert readings()["temperature"] == temp and readings()["humidity"] == rh
    assert all(not x.startswith("media_player.") for x in readings().values())
    assert all(x["complete"] for x in snap()["pages"].values() if x.get("lighting"))
    print(
        "PASS area membership, visibility, hidden/group/refused controls, AIR-1 and discovery"
    )
    assert helper in rt.devices and not set(members).intersection(rt.devices)
    assert not set(members).intersection(snap()["watch"])
    assert snap()["devices"][helper]["control"] and snap()["pages"][_bed]["complete"]
    print("PASS light helper counts once, member controls omitted")
    second = add(
        "sensor.candidate",
        "Basement",
        {"device_class": "temperature", "unit_of_measurement": "°F"},
    )
    refresh()
    assert "temperature" not in readings() and readings()["humidity"] == rh
    rooms.async_update(
        areas["Basement"], temperature_entity_id=second, humidity_entity_id=rh
    )
    await lab.wait_for_inventory(rt)
    assert readings()["temperature"] == second and readings()["humidity"] == rh
    scenes[lounge]["readings"]["temperature"] = temp
    refresh()
    assert readings()["temperature"] == temp and readings()["humidity"] == rh
    scenes[lounge]["readings"].pop("temperature")
    rooms.async_update(areas["Basement"], temperature_entity_id=air)
    refresh()
    assert "temperature" not in readings()
    rooms.async_update(areas["Basement"], temperature_entity_id=temp)
    refresh()
    assert readings()["temperature"] == temp
    assert not any(k.startswith("_") for k in snap()["pages"][lounge])
    restricted = registry.Access(rt, viewer)
    restricted.role = {**restricted.role, "devices": [rh]}
    limited = websocket.snapshot(rt, restricted)
    assert (
        temp not in limited["watch"]
        and "temperature" not in limited["pages"][lounge]["readings"]
    )
    print(
        "PASS ambiguity, registry updates, area defaults, independent overrides and user permissions"
    )
    # Populate the rest of the simulated installation through real HA registries.
    if "controls" in extra_fixture:
        entities.async_remove(extra)
        for area, eid, title in extra_fixture["controls"]:
            if eid in scenes[lounge]["lighting"]:
                continue
            add(eid, area, {"friendly_name": title, "supported_color_modes": ["onoff"]})
    for i, area in enumerate(areas):
        if (
            "controls" not in extra_fixture
            and area not in ("Basement", "Foyer", "Living Room", "Attic", "Outside")
            and not any(area in scene["_areas"] for scene in scenes.values())
        ):
            add(f"light.demo_other_{i}", area, {"friendly_name": "Lights"})
        if area not in ("Living Room", "Foyer", "Basement", "Laundry Room"):
            for metric, unit in [("temperature", "°F"), ("humidity", "%")]:
                eid = add(
                    f"sensor.demo_{i}_{metric}",
                    area,
                    {"device_class": metric, "unit_of_measurement": unit},
                )
                hass.states.async_set(
                    eid,
                    str((68 if metric == "temperature" else 41) + i % 6),
                    dict(hass.states.get(eid).attributes),
                )
        if area in (
            "Attic",
            "Master Bedroom",
            "Kitchen",
            "Basement",
            "Foyer",
            "Bonus Room",
        ):
            for metric, value, unit in [
                ("carbon_dioxide", "632", " ppm"),
                ("aqi", "17", ""),
                ("pm25", "4", " µg/m³"),
                ("voc", "93", ""),
                ("nox", "3", ""),
            ]:
                eid = add(
                    f"sensor.demo_{i}_{metric}",
                    area,
                    {"device_class": metric, "unit_of_measurement": unit},
                    monitor.id,
                )
                hass.states.async_set(eid, value, dict(hass.states.get(eid).attributes))
    for metric, eid in scenes[home]["readings"].items():
        add(
            eid,
            None,
            {
                "unit_of_measurement": {
                    "temperature": "°F",
                    "humidity": "%",
                    "lux": " lx",
                }[metric]
            },
        )
        hass.states.async_set(
            eid,
            {"temperature": "71", "humidity": "34", "lux": "120"}[metric],
            dict(hass.states.get(eid).attributes),
        )
    add("binary_sensor.demo_ignored", "Kitchen", {"device_class": "opening"})
    contacts = extra_fixture.get(
        "security",
        [
            ["Foyer", "binary_sensor.demo_front_entry", "door"],
            ["Living Room", "binary_sensor.demo_entry", "door"],
            ["Kitchen", "binary_sensor.demo_window", "window"],
            ["Office", "binary_sensor.demo_window_2", "window"],
            ["Garage", "binary_sensor.demo_garage", "garage_door"],
            ["Utility Room", "binary_sensor.demo_smoke", "smoke"],
            ["Utility Room", "binary_sensor.demo_co", "carbon_monoxide"],
            ["Kitchen", "binary_sensor.demo_leak", "moisture"],
            ["Foyer", "binary_sensor.demo_pantry", "occupancy"],
            ["Foyer", "binary_sensor.demo_front", "occupancy"],
            ["Living Room", "binary_sensor.demo_living", "occupancy"],
            ["Basement", "binary_sensor.demo_theater", "occupancy"],
            ["Kitchen", "binary_sensor.demo_kitchen", "occupancy"],
        ],
    )
    parent = devices.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("ensemble", "pantry")},
        name="Pantry",
    )
    devices.async_update_device(parent.id, area_id=areas["Kitchen"])
    for room, eid, kind in contacts:
        add(
            eid,
            room,
            {
                "device_class": kind,
                "friendly_name": eid.split(".")[1]
                .removeprefix("demo_")
                .replace("_", " ")
                .title(),
            },
            parent.id if "pantry" in eid else None,
        )
    for key, scene in scenes.items():
        for field, eid in scene.get("av", {}).items():
            if field in (
                "apple",
                "google",
                "cast",
                "appleRemote",
                "googleRemote",
                "tv",
            ):
                attrs = {}
                if field == "apple":
                    attrs["source_list"] = [v[1] for v in rt.config["catalog"].values()]
                    if key == home:
                        attrs.update(
                            media_title="The Living Ocean",
                            app_name="YouTube",
                            source="YouTube",
                        )
                if field == "tv" and key == home:
                    attrs.update(
                        source="HDMI1", source_list=list(scene["av"]["ports"].values())
                    )
                add(eid, scene["_areas"][0], attrs)
                hass.states.async_set(
                    eid,
                    "playing"
                    if key == home and field == "apple"
                    else "on"
                    if key == home and field == "tv"
                    else "idle"
                    if key == lounge and field in ("apple", "google")
                    else "off",
                    attrs,
                )
    hass.states.async_set(
        rt.config["weather"],
        "cloudy",
        {"temperature": 57, "humidity": 53, "wind_speed": 6, "wind_speed_unit": "mph"},
    )
    for scene in scenes.values():
        k = next(iter(scene["lighting"]))
        hass.states.async_set(
            k, "on", {**hass.states.get(k).attributes, "brightness": 160}
        )
    run = add(
        "binary_sensor.demo_washer",
        "Laundry Room",
        {"friendly_name": "Washing machine", "device_class": "running"},
    )
    grant = labels.async_get_label_by_name("Ensemble") or labels.async_create(
        "Ensemble"
    )
    entities.async_update_entity(run, labels={grant.label_id})
    hass.states.async_set(run, "on", dict(hass.states.get(run).attributes))
    outlet = add("switch.demo_desk", "Office", {"friendly_name": "Desk Outlet"})
    entities.async_update_entity(outlet, labels={grant.label_id})
    window = next(eid for room, eid, kind in contacts if kind == "window")
    hass.states.async_set(window, "on", dict(hass.states.get(window).attributes))
    await lab.wait_for_inventory(rt)
    rt.selected[home] = "apple"
    d = snap()
    assert d["weatherLocation"] == d["weatherArea"] == ""
    forecast = rt.config["weather"]
    station = hass.states.get(forecast)
    hass.states.async_set(
        forecast,
        station.state,
        {**station.attributes, "city": "Portland", "state_code": "OR"},
    )
    rt.config["weather_location"] = "Coast"
    with_label = snap()
    assert (
        with_label["weatherArea"] == "Portland, OR"
        and with_label["weatherLocation"] == "Coast"
    )
    hass.states.async_set(forecast, station.state, dict(station.attributes))
    del rt.config["weather_location"]
    assert "switch.demo_desk" in d["devices"]
    assert snap(viewer)["pages"]["security"]["max_age_hours"] == 48
    if "controls" in extra_fixture:
        assert len(d["devices"]) == 1 + 24 + len(extra_fixture["controls"])
    assert d["running"] and not "binary_sensor.demo_ignored" in d["watch"]
    assert all(
        len(d["pages"][k]["av"]["supported"]) == 11 for k in [home, _bed, lounge]
    )
    assert [
        i["name"] for i in d["pages"]["apps"]["items"] if i["group"] == "Management"
    ] == ["Home Assistant", "Setup & Diagnostics"]
    assert all(
        i["group"] != "Management" for i in snap(viewer)["pages"]["apps"]["items"]
    )
    assert all(
        rt.occupancy.owner[eid] == areas[room]
        for room, eid, kind in contacts
        if kind == "occupancy"
    )
    security = d["pages"]["security"]
    assert list(security["groups"]) == [
        "doors",
        "windows",
        "garage",
        "smoke",
        "water",
        "occupancy",
    ]
    assert len(security["groups"]["occupancy"]) == len(
        {a for a, e, k in contacts if k == "occupancy"}
    )
    assert len(d["directory"]) == len(areas), list(d["directory"])
    print("PASS device inventory", len(d["devices"]))
    print(
        "PASS directory, groups, admin filtering, catalog, security and reassigned occupancy",
        len(areas),
        len(contacts),
        len(rt.occupancy.owner),
    )
    from homeassistant.helpers.template import Template

    from tools.generate_profile_check import template

    audit = (ROOT / "tools/read_only_audit.jinja").read_text(encoding="utf-8")
    report = Template(audit, hass).async_render(parse_result=False)
    assert "END OF ENSEMBLE AUDIT" in report and "Effective area" in report
    checklist = await hass.async_add_executor_job(template, source)
    result = Template(checklist, hass).async_render(parse_result=False)
    assert "Ready " in result
    print(
        "PASS read-only registry audit and per-scene checklist", result.splitlines()[-1]
    )
    # Entity names can be shorter than the descriptive parent device name.
    sample = next(iter(scenes[_bed]["lighting"]))
    prior_name = entities.async_get(sample).name
    old_state = hass.states.get(sample)
    entities.async_update_entity(sample, name="Ceiling Lights")
    hass.states.async_set(
        sample,
        "off",
        {**old_state.attributes, "friendly_name": "Scene Controller Ceiling Lights"},
    )
    refresh()
    assert snap()["devices"][sample]["name"] == "Ceiling Lights"
    assert (
        snap()["devices"][sample]["original_name"] == "Scene Controller Ceiling Lights"
    )
    assert "original_name" not in snap(viewer)["devices"][sample]
    entities.async_update_entity(sample, name=prior_name)
    hass.states.async_set(sample, old_state.state, dict(old_state.attributes))
    refresh()
    print("PASS short name, original admin label and stable device ID")
    if output := os.getenv("SNAPSHOT"):
        d = snap()
        states = {
            s.entity_id: {"state": s.state, "attributes": dict(s.attributes)}
            for s in hass.states.async_all()
            if s.entity_id in d["watch"]
        }
        Path(output).write_text(json.dumps({"d": d, "states": states}, default=str))
    if lab.BROWSER:
        # Use the lab's actual SQLite database, including an unavailable gap.
        # Query through both signed-in clients after Recorder commits.
        import aiohttp
        from homeassistant.components.recorder import get_instance

        contact = snap()["pages"]["security"]["groups"]["windows"][0]
        attrs = dict(hass.states.get(contact).attributes)
        for sample in ["off", "on", "off", "unavailable", "on", "off"]:
            hass.states.async_set(contact, sample, attrs)
            await asyncio.sleep(0.015)
        await get_instance(hass).async_block_till_done()

        base = f"http://127.0.0.1:{lab.PORT}"

        async def auth(user):
            """Create a short-lived login for the local test instance."""
            token = await hass.auth.async_create_refresh_token(
                user, client_id=base + "/"
            )
            return hass.auth.async_create_access_token(token)

        await lab.verify_frontend(owner, aiohttp, auth, base, hass, json, viewer, rt)
        if lab.frontend_probe is not None:
            return  # The benchmark owns this disposable fixture until teardown.
    sent = []

    async def fake(call):
        """Record a device request and simulate the resulting HA state update."""
        eid = call.data["entity_id"]
        sent.append((eid, dict(call.data)))
        attrs = dict(hass.states.get(eid).attributes)
        if "brightness_pct" in call.data:
            attrs["brightness"] = round(2.55 * call.data["brightness_pct"])
        hass.states.async_set(
            eid,
            "on" if call.service == "turn_on" else "off",
            attrs,
            context=call.context,
        )

    for command in ("turn_on", "turn_off"):
        hass.services.async_register("light", command, fake)
    for key, scene in scenes.items():
        for op in ["default", "off", *scene["presets"], "off"]:
            await hass.services.async_call(
                "ensemble",
                "set_lighting",
                {"room": key, "operation": op},
                blocking=True,
                context=core.Context(user_id=owner.id),
            )
            if op == "max":
                assert all(lighting.level(rt, e) == 100 for e in scene["lighting"])
    assert sent and not any(e == extra for e, _ in sent)
    for e in rt.config["on_off_only"]:
        assert any(e == eid for eid, d in sent)
        assert all("brightness_pct" not in d for eid, d in sent if eid == e)
    print(
        "PASS all four scenes, group commands, Max, binary overrides and unlisted light isolation"
    )
    # Native memory bypasses the preset clamp. Positive slider commands respect limits.
    lamp = next(iter(scenes[lounge]["lighting"]))
    spec = scenes[lounge]["lighting"][lamp]
    spec.update(starter="native", min=15, max=70)

    async def adjust(operation, **kwargs):
        """Send a lighting adjustment through the local HA service bus."""
        await hass.services.async_call(
            "ensemble",
            "set_lighting",
            {"room": lounge, "operation": operation, **kwargs},
            blocking=True,
            context=core.Context(user_id=owner.id),
        )

    sent.clear()
    await adjust("default")
    assert any(e == lamp and "brightness_pct" not in d for e, d in sent)
    await adjust("max")
    assert lighting.level(rt, lamp) == 70
    await adjust("dim", level=0)
    assert lighting.level(rt, lamp) == 15 and all(
        not lighting.level(rt, e) for e in list(scenes[lounge]["lighting"])[1:]
    )
    await adjust("off")
    assert not lighting.level(rt, lamp)
    print("PASS native memory, minimum, maximum, zero and explicit off")
    # A single circuit whose normal default is off must still count as on.
    key = rt.config["navigation"]["home"]
    group = scenes[key]["lighting"]
    other = next(e for e, spec in group.items() if spec["starter"] == 0)
    await adjust("device", device=other, level=100)
    await hass.services.async_call(
        "ensemble",
        "set_lighting",
        {"room": key, "operation": "toggle"},
        blocking=True,
        context=core.Context(user_id=owner.id),
    )
    assert not any(lighting.level(rt, e) for e in group)
    print("PASS a lone non-default light toggles the entire scene off")

    entry_ids = [
        e for e, x in scenes[lounge]["lighting"].items() if x["zone"] == "Entry"
    ]
    if entry_ids:
        assert len(entry_ids) == 2
        await adjust("default", zone="Entry")
        assert all(lighting.level(rt, e) for e in entry_ids)
        await adjust("dim", zone="Entry", level=47)
        levels = [lighting.level(rt, e) for e in entry_ids]
        assert max(levels) == 47
        for op in ["calm", "movie"]:
            await adjust(op)
            assert levels == [lighting.level(rt, e) for e in entry_ids]
        await adjust("max")
        assert all(lighting.level(rt, e) == 100 for e in entry_ids)
        await adjust("off", zone="Entry")
        assert all(not lighting.level(rt, e) for e in entry_ids)
        assert lighting.level(rt, lamp) == 70
        print(
            "PASS Entry native on, relative dim, Calm/Movie isolation, Max and scoped off"
        )

    from test_keyboard_discovery import check_keyboard_focus
    from test_light_groups import check_light_groups
    from test_live_lighting import check_live_lighting

    check_keyboard_focus(rt, owner, entry, label)
    await check_light_groups(rt, owner, viewer, _bed, helper, members, label, sent)
    await check_live_lighting(rt, owner, viewer, sent, fake)
    backup = imported["backup"]
    review = await manager.change(rt, owner, b"", backup, None)
    await manager.change(rt, owner, b"", backup, review["token"])
    assert not rt.config.get("discovery")
    print("PASS legacy profile restored")


if __name__ == "__main__":
    import test_ha_integration as lab

    lab.checks = check_area_scenes
    with tempfile.TemporaryDirectory() as folder:
        asyncio.run(lab.lab(folder))
