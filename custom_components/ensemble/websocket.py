"""Small household snapshot. Entity states already travel on the HA connection."""

import logging

import probatio as v
from aiohttp import web
from homeassistant.components import websocket_api
from homeassistant.components.http import KEY_HASS_USER, HomeAssistantView
from homeassistant.core import callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from . import entertainment, repairs, setup_tools, soundbar
from .const import DOMAIN, VERSION
from .contracts import Profile, Snapshot
from .registry import Access, running
from .schema import photo, weather_area


def watch_ids(data) -> list[str]:
    """Collect dependencies only from typed, authorized fields, never from text or paths."""
    ids = set(data["devices"]) | set(data["running"])
    if data["weather"]:
        ids.add(data["weather"])
    for page in data["pages"].values():
        ids.update(page.get("readings", {}).values())
        av = page.get("av", {})
        ids.update(
            av[k]
            for k in (
                "tv",
                "apple",
                "google",
                "cast",
                "appleRemote",
                "googleRemote",
                "appleKeyboardFocus",
            )
            if k in av
        )
        if "audio" in av:
            ids.add(av["audio"]["entity"])
        for entries in page.get("groups", {}).values():
            ids.update(entries)
        for group in page.get("climate", []):
            for row in group["rows"]:
                ids.update((row["temp"], row["humidity"]))
        for sensors in page.get("air", {}).values():
            ids.update(sensors.values())
    return sorted(e for e in ids if e and not e.startswith("@"))


def scene_page(rt, access, key: str, data, missing) -> dict:
    """Project only permitted area readings and complete groups of controllable lights."""
    cfg = rt.config
    devices = data["devices"]
    source = cfg["scenes"][key]
    s = {
        k: v
        for k, v in source.items()
        if not k.startswith("_")
        and k not in ("lighting", "readings", "fan", "av", "nearby", "areas")
    }
    s["nearby"] = [a for a in source["nearby"] if access.area(a)]
    # Scene membership must survive partial labeling. Nearby is separate.
    areas = source.get(
        "areas", [source["area"], *(v["area"] for v in source["lighting"].values())]
    )
    s["areas"] = [area for area in dict.fromkeys(areas) if access.area(area)]
    s["readings"] = {
        k: v
        for k, v in source.get("_resolved_readings", source["readings"]).items()
        if access.read(v)
    }
    if (
        source.get("fan") in devices
        and devices[source["fan"]]["area"] == source["area"]
    ):
        s["fan"] = source["fan"]
    s["lighting"] = {
        k: v
        for k, v in source["lighting"].items()
        if k in devices
        and devices[k]["kind"] == "light"
        and v["area"] == devices[k]["area"]
    }
    if cfg.get("discovery"):
        s["lighting"] = {
            eid: {**item, "name": item["name"] or devices[eid]["name"]}
            for eid, item in s["lighting"].items()
        }
    s["complete"] = (
        bool(s["lighting"])
        and len(s["lighting"]) == len(source["lighting"])
        and all(devices[k]["control"] for k in s["lighting"])
    )
    s["presets"] = [p for p in source["presets"] if access.allowed("presets", p)]
    if access.admin:
        missing.extend(k for k in source["lighting"] if k not in s["lighting"])
        if "fan" in source and "fan" not in s:
            missing.append(source["fan"])
    if (av := source.get("av")) and entertainment.readable(access, av):
        attach_av(rt, access, key, av, s, data)
    if key in rt.moods and rt.moods[key]["name"] in s["presets"]:
        data["moods"][key] = rt.moods[key]["name"]
    return s


def apple_keyboard_focus(rt, access, player: str) -> str | None:
    """Match HA's Apple TV keyboard sensor even after either entity is renamed."""
    registry = er.async_get(rt.hass)
    source = registry.async_get(player)
    if (
        not source
        or source.platform != "apple_tv"
        or not source.config_entry_id
        or not source.device_id
        or source.disabled
        or player in rt.config["rooms"]["exclude"]
    ):
        return None
    device = dr.async_get(rt.hass).async_get(source.device_id)
    omit = lr.async_get(rt.hass).async_get_label_by_name("Ensemble Exclude")
    if (
        not device
        or device.disabled_by
        or (omit and (omit.label_id in device.labels or omit.label_id in source.labels))
    ):
        return None
    # HA hides some keyboard sensors in dashboards. This passive signal is
    # never a control. Enforce HA permissions and explicit exclusions below.
    fields = [
        e.entity_id
        for e in er.async_entries_for_device(registry, source.device_id)
        if e.device_id == source.device_id
        and e.domain == "binary_sensor"
        and e.platform == "apple_tv"
        and e.translation_key == "keyboard_focused"
        and e.config_entry_id == source.config_entry_id
        and not e.disabled
        and not (omit and omit.label_id in e.labels)
        and e.entity_id not in rt.config["rooms"]["exclude"]
        and access.read(e.entity_id)
    ]
    return fields[0] if len(fields) == 1 else None


def attach_av(rt, access, key: str, a, s, data):
    """Expose AV display data, omitting receiver signals and hardware command strings."""
    cfg = rt.config
    s["av"] = {
        k: v
        for k, v in a.items()
        if k not in ("airplaySignal", "castSignal", "receiverApps", "soundbar")
    }
    av = s["av"]
    av["equipment"] = [
        player
        for player in ("tv", "apple", "google")
        if a.get(player)
        and access.allowed("activities", player)
        and access.control(a[player])
        and (
            (player == "tv" and a.get("adapter") == "lg")
            or (
                player != "tv"
                and a.get(player + "Remote")
                and access.control(a[player + "Remote"])
            )
        )
    ]
    if access.allowed("activities", "live"):
        av["favorites"] = setup_tools.favorites(rt, key, a)
    else:
        av["channels"] = []
    target = soundbar.endpoint(a)
    if target and access.allowed("activities", "audio") and access.control(target):
        mapping = a.get("soundbar", {})
        av["audio"] = {
            "entity": target,
            "fallback": "soundbar" not in a,
            "ir": "remote" in mapping,
            "mute": bool(mapping.get("mute")),
        }
    if access.admin:
        # A missing, configured player can be reassigned in Studio. Do not
        # mistake an offline or sleeping player for a broken assignment.
        player = a.get("soundbar", {}).get("player")
        if (
            player
            and access.read(player)
            and rt.hass.states.get(player) is None
            and er.async_get(rt.hass).async_get(player) is None
        ):
            av["audioMappingMissing"] = True
        av["incoming"] = [
            x
            for x in ("cast", "airplay")
            if a.get(x + "Signal") or a.get("receiverApps", {}).get(x)
        ]

    def read(eid: str | None, attr=None):
        """Return only feedback the current viewer can read."""
        state = rt.hass.states.get(eid) if eid else None
        if not state:
            return None if attr else "unknown"
        return state.attributes.get(attr) if attr else state.state

    av.update(entertainment.capabilities(a, cfg["catalog"], access, read))
    if "apple" in av["commands"] and (
        focus := apple_keyboard_focus(rt, access, a["apple"])
    ):
        av["appleKeyboardFocus"] = focus
    av["inputs"] = {k: v for k, v in a["inputs"].items() if k in av["sources"]}
    av["ports"] = {k: v for k, v in a["ports"].items() if k in av["sources"]}
    av["googleApps"] = [k for k in a["googleApps"] if access.allowed("activities", k)]
    av.pop("wakeProxy", None)
    data["catalog"] = {
        k: v for k, v in cfg["catalog"].items() if access.allowed("activities", k)
    }
    if key in rt.pending and access.allowed("activities", rt.pending[key][1]):
        data["pending"][key] = rt.pending[key][1]
        av["stage"] = getattr(rt.pending[key][0], "stage", "")
    if key in getattr(rt, "launch_ids", {}):
        av["launchId"] = rt.launch_ids[key]
    if key in rt.selected and access.allowed("activities", rt.selected[key]):
        data["selected"][key] = rt.selected[key]


def utility_page(rt, access, key: str, data) -> dict:
    """Utility pages share framing but never inherit other pages' private data."""
    cfg = rt.config
    src = cfg[key]
    s = {
        k: src[k]
        for k in [
            "title",
            "background",
            "icon",
            "short",
            "focus",
            "focus_y",
            "wide_y",
        ]
        if k in src
    }
    if key == "security":
        add_security(src, s, data, access, rt)
    elif key == "apps":
        add_apps(src, s, data, access, rt)
    return s


def add_security(src, s, data, access, rt) -> None:
    """Filter IDs first, then labels and transitions keyed by that approved set."""
    s["groups"] = {
        k: [i for i in ids if access.read(i)] for k, ids in src["groups"].items()
    }
    s["groups"] = {
        k: v
        for k, v in s["groups"].items()
        if v
        or (
            k == "occupancy"
            and any(
                access.area(area) and all(access.read(e) for e in g["sensors"])
                for area, g in src["occupancy_sources"].items()
            )
        )
    }
    s["types"] = {k: src["types"].get(k, "activity") for k in s["groups"]}
    visible = {e for ids in s["groups"].values() for e in ids}
    s["labels"] = {k: v for k, v in src["labels"].items() if k in visible}
    for field in ("classes", "native_icons"):
        s[field] = {k: v for k, v in src.get(field, {}).items() if k in visible}
    s["max_age_hours"] = src["max_age_hours"]
    s["locations"] = {
        eid: area
        for eid, area in src.get("locations", {}).items()
        if eid in visible and access.area(area)
    }
    data["events"] = {k: v for k, v in rt.contacts.items() if k in visible}


def add_apps(src, s, data, access, rt) -> None:
    """A hidden sheet must also withhold the rows that populate it."""
    s["items"] = [
        x
        for x in src["items"]
        if x.get("enabled", True)
        and (access.admin or (x.get("sheet") != "setup" and not x.get("admin")))
        and access.allowed("apps", x["name"])
    ]
    sheets = {i.get("sheet") for i in s["items"]}
    if "active" in sheets:
        data["running"] = running(rt, access)
        from homeassistant.helpers import entity_registry as er

        registry = er.async_get(rt.hass)
        data["runningAreas"] = {
            id: er.async_get_effective_area_id(rt.hass, registry.async_get(id))
            for id in data["running"]
        }
    if "calendar" in sheets:
        calendar = src.get("calendar", {})
        s["calendar"] = {
            **calendar,
            "entities": [
                eid for eid in calendar.get("entities", []) if access.read(eid)
            ],
        }
    if "atmosphere" in sheets:
        s["atmosphere"] = src["atmosphere"]
        sheets.update(("climate", "air"))
    s["comparison_days"] = src["comparison_days"]
    s["climate"] = []
    for g in src["climate"] if "climate" in sheets else []:
        rows = []
        for row in g["rows"]:
            if row.get("area") and not access.area(row["area"]):
                continue
            stem = "sensor." + row.get("stem", "")
            temp = row.get("temperature") or row.get(
                "thermostat", stem + "_temperature" if "stem" in row else ""
            )
            hum = row.get("humidity", stem + "_humidity" if "stem" in row else "")
            if temp and not access.read(temp):
                temp = ""
            if hum and not access.read(hum):
                hum = ""
            if (
                temp
                or hum
                or any(access.read(x) for x in src["air"].get(row["name"], {}).values())
            ):
                rows.append(
                    {
                        "name": row["name"],
                        "area": row.get("area", ""),
                        "outside": row.get("outside", False),
                        "temp": temp,
                        "zone": row.get("zone", g.get("zone", "")),
                        "humidity": hum,
                        "compare": row.get("compare", False),
                    }
                )
        if rows:
            s["climate"].append({"name": g["name"], "rows": rows})
    blocked_air = {
        row["name"]
        for g in src["climate"]
        for row in g["rows"]
        if row.get("area") and not access.area(row["area"])
    }
    s["air"] = {
        name: {k: v for k, v in vals.items() if access.read(v)}
        for name, vals in src["air"].items()
        if "air" in sheets
        and name not in blocked_air
        and any(access.read(v) for v in vals.values())
    }
    if "comparison_title" in src and sum(
        r["compare"] and bool(r["temp"]) for g in s["climate"] for r in g["rows"]
    ) == sum(r.get("compare", False) for g in src["climate"] for r in g["rows"]):
        s["comparison_title"] = src["comparison_title"]


def snapshot(rt, access: Access) -> Snapshot:
    """Project identity and capabilities before filling individual page records."""
    data = navigation_snapshot(rt, access)
    populate_pages(rt, access, data)
    finalize_snapshot(rt.config, data)
    return data


def navigation_snapshot(rt, access: Access) -> Snapshot:
    """Build the smallest payload allowed for this signed-in user."""
    cfg = rt.config
    devices = access.devices(rt)
    for eid, device in devices.items():
        if device.get("dim"):
            device["min"], device["max"] = cfg.get("limits", {}).get(eid, (0, 100))
    visible_areas = {v["area"] for v in devices.values()}
    for k, scene in cfg["scenes"].items():
        if k in access.pages:
            visible_areas.update(
                a for a in [scene["area"], *scene["nearby"]] if access.area(a)
            )
    floors = {x["floor"] for x in devices.values()}
    nav = cfg["navigation"]

    def visible_sheet(sheet: str) -> bool:
        """An app restriction also applies to the corresponding header shortcut."""
        if "apps" not in access.role:
            return True
        return any(
            item.get("sheet") == sheet
            and item.get("enabled", True)
            and not item.get("admin")
            and access.allowed("apps", item["name"])
            for item in cfg["apps"]["items"]
        )

    data = {
        "showActive": bool(
            cfg["scenes"] or "rooms" in access.pages or "security" in access.pages
        )
        and visible_sheet("active"),
        "version": VERSION,
        "revision": rt.revision,
        "admin": access.admin,
        "schema": cfg.get("schema_version", 2),
        "controls": access.controls,
        "order": access.pages,
        "home": nav["home"]
        if nav["home"] in access.pages
        else next(iter(access.pages), None),
        "dock": [k for k in nav["dock"] if k == "home" or k in access.pages],
        "resumeMinutes": nav.get("resume_minutes", 30),
        "homeLabel": nav["home_label"],
        "homeIcon": nav["home_icon"],
        "icons": {a: i for a, i in cfg["rooms"]["icons"].items() if a in visible_areas},
        "label": cfg["label"] if access.pages else "",
        "appearance": cfg["appearance"],
        "weather": cfg["weather"]
        if access.pages and visible_sheet("weather") and access.read(cfg.get("weather"))
        else None,
        "devices": devices,
        "running": {},
        "pages": {},
        "catalog": {},
        "pending": {},
        "selected": {},
        "moods": {},
        "events": {},
        "floor_order": [
            x for x in cfg["rooms"]["floor_order"] if x in floors or access.admin
        ],
        "names": {a: n for a, n in cfg["rooms"]["names"].items() if a in visible_areas},
    }
    if data["weather"]:
        weather_state = rt.hass.states.get(data["weather"])
        data["weatherLocation"] = cfg.get("weather_location", "")
        data["weatherArea"] = (
            weather_area(weather_state.attributes) if weather_state else ""
        )
    if cfg.get("discovery"):
        from homeassistant.helpers import area_registry as ar

        areas = ar.async_get(rt.hass)
        data["discovery"] = True
        data["names"] = {
            aid: area.name
            for aid in visible_areas
            if aid and (area := areas.async_get_area(aid))
        }
    if cfg.get("directory") and "rooms" in access.pages:
        directory = {k: v for k, v in cfg["directory"].items() if access.area(k)}
        data["directory"] = directory
        data["names"].update({k: v["name"] for k, v in directory.items()})
        data["icons"] = {
            k: v for k, v in cfg["rooms"]["icons"].items() if k in directory
        }
        data["floor_order"] = [
            f
            for f in cfg["rooms"]["floor_order"]
            if any(v["floor"] == f for v in directory.values())
        ]
    if not access.admin:
        for device in devices.values():
            device.pop("original_name", None)
    if access.admin:
        data["inactive"] = cfg.get("inactive", [])
    return data


def populate_pages(rt, access: Access, data: Snapshot) -> None:
    """Apply access checks to each page and its optional admin-only diagnostics."""
    cfg = rt.config
    missing = []
    for key in access.pages:
        data["pages"][key] = (
            scene_page(rt, access, key, data, missing)
            if key in cfg["scenes"]
            else utility_page(rt, access, key, data)
        )
    if access.admin:
        data["history_limit"] = rt.history.maxlen
        data["review"] = {k: setup_tools.review(rt, access, k) for k in cfg["scenes"]}
        data.update(missing=missing, label=cfg["label"], error=rt.error)
        if cfg.get("discovery"):
            # The same eligible extras appear under Other Lights and in the
            # administrator inventory, including scenes without custom zones.
            data["unassigned"] = {
                key: [
                    eid
                    for eid, dev in data["devices"].items()
                    if dev["area"] in page["areas"]
                    and dev["kind"] in ("light", "fan")
                    and eid not in page["lighting"]
                    and eid != page.get("fan")
                ]
                for key, page in data["pages"].items()
                if key in cfg["scenes"]
            }
    if data.get("running"):
        from homeassistant.helpers import entity_registry as er

        registry = er.async_get(rt.hass)
        appliances = {}
        icons = data["runningIcons"] = {}
        for eid in sorted(data["running"]):
            if entry := registry.async_get(eid):
                if entry.device_id:
                    appliances.setdefault(entry.device_id, []).append(eid)
                if icon := entry.icon or entry.original_icon:
                    icons[eid] = icon
        data["applianceSources"] = {
            eid: appliances[e.device_id]
            for eid, device in data["devices"].items()
            if device["kind"] == "switch"
            and (e := registry.async_get(eid))
            and e.device_id in appliances
        }
        # Older frontends know only an unambiguous switch-to-source mapping.
        data["applianceOutlets"] = {
            eid: ids[0]
            for eid, ids in data["applianceSources"].items()
            if len(ids) == 1
        }
    rt.occupancy.add_to_snapshot(data, access, rt.contacts)
    if (
        security_page := data["pages"].get("security")
    ) and "occupancy" in security_page["groups"]:
        security_page["types"]["occupancy"] = "occupancy"
        for area in rt.occupancy.groups:
            eid = "@occupancy/" + area
            if eid in security_page["groups"]["occupancy"]:
                security_page["locations"][eid] = area
    if security_page:
        security_page["areaInfo"] = {
            aid: cfg.get("directory", {}).get(aid, {})
            for aid in set(security_page["locations"].values())
        }


def finalize_snapshot(cfg: Profile, data: Snapshot) -> None:
    """Project only active history and artwork for visible app destinations."""
    # Preserve older active starts independently from the recent-event feed.
    from datetime import UTC, datetime, timedelta

    cutoff = datetime.now(UTC) - timedelta(hours=cfg["security"]["max_age_hours"])
    # Keep the current clear interval independent of Recent Activity's window.
    rooms = data["pages"].get("security", {}).get("groups", {}).get("occupancy", [])
    data["events"] = {
        k: v
        for k, v in data["events"].items()
        if v["state"] == "on"
        or k in rooms
        or datetime.fromisoformat(v["time"]) >= cutoff
    }
    data["playerPaths"] = {
        k: v
        for k, v in cfg["player_paths"].items()
        if any(
            k in page.get("av", {}).get("sources", [])
            for page in data["pages"].values()
        )
    }
    data["artwork"] = {k: v for k, v in cfg["artwork"].items() if k in data["catalog"]}
    icons = {
        k: v for k, v in cfg.get("playback_art", {}).items() if k in data["catalog"]
    }
    if icons:
        data["playbackArt"] = icons
    data["tileColors"] = {
        k: v for k, v in cfg["tile_colors"].items() if k in data["catalog"]
    }
    data["watch"] = watch_ids(data)


@websocket_api.websocket_command({v.Required("type"): "ensemble/snapshot"})
@websocket_api.async_response
async def ws_snapshot(hass, connection, msg: dict) -> None:
    """Return one authorized snapshot. Only administrators receive HA repair details."""
    rt = hass.data.get(DOMAIN)
    if not rt:
        connection.send_error(
            msg["id"], "not_ready", "Ensemble is not loaded. Check Devices & services."
        )
        return
    issues = []
    if connection.user.is_admin:
        try:
            issues = await repairs.issues(rt)
        except Exception:
            logging.getLogger(__name__).exception(
                "Reading Home Assistant repairs failed"
            )
            issues = [
                {
                    "name": "Could not load repairs",
                    "detail": "Check Home Assistant logs",
                }
            ]
    data = snapshot(rt, Access(rt, connection.user))
    if data["admin"]:
        data["issues"] = issues
    connection.send_result(msg["id"], data)


@websocket_api.websocket_command({v.Required("type"): "ensemble/history"})
@callback
def ws_history(hass, connection, msg: dict) -> None:
    """Send transient execution traces only to an administrator."""
    rt = hass.data.get(DOMAIN)
    if not rt or not connection.user.is_admin:
        connection.send_error(
            msg["id"], "unauthorized", "Administrator access required"
        )
        return
    connection.send_result(msg["id"], list(rt.history))


class Background(HomeAssistantView):
    """Resolve authenticated page IDs to images, keeping private files off static paths."""

    url = "/api/ensemble/background/{page}"
    name = "api:ensemble:background"
    requires_auth = True

    def __init__(self, hass) -> None:
        """Bind the authenticated image route to this HA instance."""
        self.hass = hass

    async def get(self, request: web.Request, page) -> web.Response:
        """Authorize the requested page before loading its private image."""
        rt = self.hass.data.get(DOMAIN)
        if rt is None:
            raise web.HTTPNotFound()

        # Resolve the page and read its bytes from the same generation. During a
        # replacement the incoming profile may reuse a filename with a new image.
        async with rt.file_lock:
            user = request[KEY_HASS_USER]
            if rt.closed or not user.is_active or page not in Access(rt, user).pages:
                raise web.HTTPNotFound()
            filename = (rt.config["scenes"].get(page) or rt.config[page])["background"]
            try:
                body = await self.hass.async_add_executor_job(photo, filename)
            except (ValueError, OSError) as ex:
                raise web.HTTPNotFound() from ex
        mime = {
            "webp": "image/webp",
            "jpg": "image/jpeg",
            "jpeg": "image/jpeg",
            "png": "image/png",
        }
        return web.Response(
            body=body,
            content_type=mime[filename.rsplit(".", 1)[1]],
            headers={
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )


@websocket_api.websocket_command({v.Required("type"): "ensemble/subscribe"})
@callback
def ws_subscribe(hass, connection, msg: dict) -> None:
    """Allow all signed-in users to refresh, without sending any household data."""
    from .const import UPDATED

    @callback
    def changed(event) -> None:
        """Notify this connection without sending private state through the event."""
        connection.send_event(msg["id"], {})

    connection.subscriptions[msg["id"]] = hass.bus.async_listen(UPDATED, changed)
    connection.send_result(msg["id"])
