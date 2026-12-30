"""Build the same permission-filtered AV view for dashboard and commands."""

from homeassistant.components.media_player.const import (
    MediaPlayerEntityFeature as Feature,
)
from homeassistant.helpers import entity_registry as er

from . import audio_systems, entertainment, equipment
from .equipment_discovery import TUNER

NAVIGATION = {
    "apple_tv": entertainment.KEYS["apple"],
    "androidtv_remote": entertainment.KEYS["google"],
    "samsungtv": {
        "up": "KEY_UP",
        "down": "KEY_DOWN",
        "left": "KEY_LEFT",
        "right": "KEY_RIGHT",
        "ok": "KEY_ENTER",
        "back": "KEY_RETURN",
        "home": "KEY_HOME",
        "channel_up": "KEY_CHUP",
        "channel_down": "KEY_CHDOWN",
    },
    "roku": {
        "up": "up",
        "down": "down",
        "left": "left",
        "right": "right",
        "ok": "select",
        "back": "back",
        "home": "home",
    },
}


def allowed(access, table, eid):
    """Recheck the actual registry row, exclusions, user and control permission."""
    if not eid or eid == "none" or not audio_systems.permitted(access, eid):
        return False
    stamp = table.get(eid, {}).get("identity")
    stamps = {
        row["bindings"][eid] for row in table.values() if eid in row.get("bindings", {})
    }
    if stamp:
        stamps.add(stamp)
    return not stamps or stamps == {
        equipment.identity(er.async_get(access.hass).async_get(eid))
    }


def platform(access, eid):
    entry = er.async_get(access.hass).async_get(eid)
    return entry.platform if entry else ""


def online(state, eid):
    return bool(
        state
        and not state.attributes.get("restored")
        and state.state != "unavailable"
        and (state.state != "unknown" or eid.startswith("button."))
    )


def supported(state, flag):
    value = state.attributes.get("supported_features", 0) if state else 0
    return isinstance(value, int) and bool(value & flag)


def audio(ref, table, access):
    root = ref["id"]
    row = table[root]
    output = row.get("output") or root
    out = table.get(output, {})
    audio_id = row.get("audio") or out.get("audio")
    vol = row.get("volume") or out.get("volume") or output
    if output == "none" or not access.allowed("activities", "audio"):
        return None, None, {}
    if not allowed(access, table, output):
        return None, None, {}
    if vol == "none" and not audio_id:
        return output, None, {}
    maps = access.cfg.get("audio_systems", {}).get(audio_id, {}).get("maps", {})
    if audio_id:
        return (
            output,
            None,
            {k: m for k, m in maps.items() if allowed(access, table, m["target"])},
        )
    return output, vol if allowed(access, table, vol) else None, {}


def remote_keys(access, table, source):
    row = table.get(source, {})
    choices = {}
    remote = row.get("remote")
    if allowed(access, table, remote) and online(
        access.hass.states.get(remote), remote
    ):
        choices.update(
            {
                k: {"target": remote, "value": v}
                for k, v in NAVIGATION.get(platform(access, remote), {}).items()
            }
        )
    elif (
        not remote
        and platform(access, source) == "webostv"
        and access.hass.services.has_service("webostv", "button")
    ):
        for key, button in (
            ("up", "UP"),
            ("down", "DOWN"),
            ("left", "LEFT"),
            ("right", "RIGHT"),
            ("ok", "ENTER"),
            ("home", "HOME"),
            ("back", "BACK"),
            ("channel_up", "CHANNELUP"),
            ("channel_down", "CHANNELDOWN"),
        ):
            choices[key] = {"target": source, "button": button}
    for key, route in row.get("controls", {}).items():
        choices.pop(key, None)
        target = route["target"]
        if allowed(access, table, target) and online(
            access.hass.states.get(target), target
        ):
            choices[key] = route
    return choices


def label(row, state):
    return (
        row.get("name")
        or (state.attributes.get("friendly_name") if state else "")
        or row["kind"].title()
    )


def active(access, ref, table, available):
    """Resolve only a currently reported path, including each intermediate switch."""
    root = ref["id"]
    state = access.hass.states.get(root)
    if not online(state, root) or state.state in entertainment.SLEEP:
        return ""
    active = []
    for src in available:
        route = equipment.path(table, src, root)
        if route and all(
            (s := access.hass.states.get(eid))
            and online(s, eid)
            and s.state in entertainment.AWAKE
            and s.attributes.get("source") == value
            for eid, value in route
        ):
            active.append((len(route), src))
    if active:
        return max(active)[1]
    reported = state.attributes.get("source") or ""
    if table[root]["kind"] in equipment.AUDIO:
        return root
    if ref.get("live") and (
        reported == table[root].get("tuner")
        or str(reported).casefold() in TUNER
        or state.attributes.get("media_content_type") == "channel"
    ):
        return root
    if ref.get("native") and (
        state.attributes.get("app_id")
        or any(item["value"] == reported for item in table[root].get("apps", []))
    ):
        return root
    return ""


def available_keys(access, table, current, live):
    if not current:
        return []
    keys = remote_keys(access, table, current)
    state = access.hass.states.get(current)
    for key, feature in (
        ("play", Feature.PLAY),
        ("pause", Feature.PAUSE),
        ("stop", Feature.STOP),
        ("channel_up", Feature.NEXT_TRACK),
        ("channel_down", Feature.PREVIOUS_TRACK),
    ):
        if supported(state, feature):
            keys.setdefault(key, None)
    return [k for k in keys if k != "wake" and (live or not k.startswith("channel_"))]


def projected(access, ref, table):
    """Do not expose remote IDs, physical port names, launch arguments or scripts."""
    root = ref["id"]
    if root not in table or not allowed(access, table, root):
        return None
    row = table[root]
    states = access.hass.states
    root_state = states.get(root)
    output, volume, maps = audio(ref, table, access)
    sources = []
    for source in equipment.members(ref, table):
        if not allowed(access, table, source):
            continue
        if not all(
            allowed(access, table, t) for t, _ in equipment.path(table, source, root)
        ):
            continue
        source_state = states.get(source)
        sources.append(
            {
                "id": source,
                "name": label(table[source], source_state),
                "kind": table[source]["kind"],
                "available": online(source_state, source),
            }
        )
    ids = [item["id"] for item in sources]
    current = active(access, ref, table, ids)
    state = states.get(current or root)
    attrs = state.attributes if state else {}
    live = bool(ref.get("live") and access.allowed("activities", "live"))
    visible_keys = available_keys(access, table, current, current == root and live)
    apps = []
    for app in ref.get("apps", []):
        if not access.allowed("activities", app):
            continue
        source, item = equipment.resolve(ref, table, app)
        if not source:
            apps.append({"id": app, "name": app, "available": False, "source": ""})
            continue
        if source != root and source not in ids:
            continue
        if item["method"] == "script" and not allowed(access, table, item["value"]):
            continue
        apps.append(
            {
                "id": app,
                "name": item["name"],
                "source": source,
                "available": online(states.get(source), source),
            }
        )
    lineup = {item["number"]: item for item in row.get("channels", [])}
    channels = []
    if live:
        for number in ref.get("channels", []):
            station = lineup.get(number)
            if (
                station
                and station["method"] == "script"
                and not allowed(access, table, station["value"])
            ):
                continue
            channels.append(
                {
                    "number": number,
                    "name": station["name"] if station else number,
                    "available": bool(station and online(root_state, root)),
                    "logo": access.cfg.get("_station_logos", {}).get(
                        (station or {}).get("logo"), ""
                    ),
                }
            )
    level = None
    muted = None
    if volume:
        sound = states.get(volume)
        if online(sound, volume):
            raw = sound.attributes.get("volume_level")
            if (
                supported(sound, Feature.VOLUME_SET)
                and type(raw) in (int, float)
                and 0 <= raw <= 1
            ):
                level = round(raw * 100)
            if (
                supported(sound, Feature.VOLUME_MUTE)
                and type(sound.attributes.get("is_volume_muted")) is bool
            ):
                muted = sound.attributes["is_volume_muted"]
            if (
                level is None
                and not supported(sound, Feature.VOLUME_STEP)
                and muted is None
            ):
                volume = None
    return {
        "id": root,
        "name": ref.get("name") or label(row, root_state),
        "kind": row["kind"],
        "available": online(root_state, root),
        "state": state.state if state else "unavailable",
        "title": attrs.get("media_title") or attrs.get("app_name") or "",
        "artist": attrs.get("media_artist") or "",
        "current": current,
        "remote": current,
        "keys": visible_keys,
        "sources": sources,
        "music": [
            v
            for v in ref.get("music", [])
            if not v.startswith("media_player.") or v in ids
        ],
        "native": bool(ref.get("native")),
        "live": live,
        "channels": channels,
        "pins": [
            n for n in ref.get("pins", []) if any(c["number"] == n for c in channels)
        ],
        "startChannel": ref.get("startChannel", "") if live else "",
        "favoritesOnly": bool(live and ref.get("favoritesOnly")),
        "apps": apps,
        "volume": volume or "",
        "volumeLevel": level,
        "muted": muted,
        "mute": muted is not None or "mute" in maps,
        "ir": bool({"up", "down"}.intersection(maps)),
        "output": output or "",
    }


def listing(access, record, table):
    systems = [
        item for r in record.get("systems", []) if (item := projected(access, r, table))
    ]
    ids = [s["id"] for s in systems]
    return {
        "systems": systems,
        "default": record.get("default")
        if record.get("default") in ids
        else next(iter(ids), ""),
    }


def watched(table):
    targets = set(table)
    for row in table.values():
        targets.update(equipment.targets(row))
    return targets
