"""Interpret reported equipment evidence without creating mappings or live actions."""

import re
from collections.abc import Mapping
from itertools import islice

from homeassistant import loader
from homeassistant.components.media_player.const import MediaPlayerEntityFeature

from . import equipment, equipment_discovery

# Prefer familiar names for providers whose manifest names are ambiguous in a device sheet.
TITLES = {
    "braviatv": "Sony BRAVIA TV",
    "apple_tv": "Apple TV",
    "androidtv_remote": "Android TV Remote",
    "cast": "Google Cast",
    "onkyo": "Onkyo",
    "roku": "Roku",
    "directv": "DIRECTV",
    "playstation_network": "PlayStation Network",
    "pjlink": "PJLink",
    "yamaha_musiccast": "Yamaha MusicCast",
    "xbox": "Xbox",
}
PORT = re.compile(
    r"^(?:HDMI|DVI|VIDEO|COMPONENT|COMPOSITE|AV|USB|OPTICAL|DIGITAL|RGB|"
    r"COAXIAL|AUX|LINE[- ]?IN|DISPLAYPORT|S[- ]VIDEO|INPUT)(?=$|[\s/_(-]|\d)",
    re.IGNORECASE,
)
SERVICES = {"spotify", "plex", "jellyfin", "emby"}
CAST_VIEWS = {"androidtv", "androidtv_remote", "cast"}
SLEEP = {"off", "standby", "unavailable", "unknown"}


def title(hass, platform):
    """Use only a loaded manifest title, never a configuration entry title."""
    if platform in TITLES:
        return TITLES[platform]
    try:
        return (
            clean(loader.async_get_loaded_integration(hass, platform).name)
            or "Name unavailable"
        )
    except (loader.IntegrationNotLoaded, KeyError):
        return "Name unavailable"


def clean(value):
    """Bound unexpected integration fields and ignore remote URLs in catalog data."""
    return value if equipment.text(value, 512) and "://" not in value else ""


def token(value):
    return clean(str(value)) if type(value) is int else clean(value)


def labels(values):
    if not isinstance(values, (list, tuple)):
        return []
    return list(dict.fromkeys(value for value in values[:512] if clean(value)))


def role(platform, kind, model, sources):
    """Identify the kind of endpoint separately from its power and routing ability."""
    if platform == "group":
        return "group", "Logical group"
    if platform in SERVICES:
        return "service", "Media service"
    if platform == "playstation_network":
        return "console", "Console status only"
    if platform in {"ps4", "xbox", "playstation"}:
        return "console", "Console integration"
    if platform == "directv":
        return "player", "Satellite box"
    if kind == "projector" or platform in {
        "pjlink",
        "epson",
        "benq_projector_infrared",
    }:
        return "projector", "Projector"
    if platform == "roku":
        if kind == "tv" or re.search(r"\broku tv\b", model, re.IGNORECASE):
            return "tv", "Roku TV"
        return "player", "Roku streaming player"
    if platform == "apple_tv":
        return "player", "Streaming player"
    if platform in {"androidtv", "androidtv_remote"} and not any(
        PORT.match(s) for s in sources
    ):
        return "player", "Android TV player or built-in interface"
    if platform == "lg_soundbar" or re.search(
        r"\bsound[ -]?bar\b", model, re.IGNORECASE
    ):
        return "soundbar", "Soundbar"
    if platform == "cast":
        if re.search(r"\b(?:nest hub|home hub|smart display)\b", model, re.IGNORECASE):
            return "smartDisplay", "Smart display model"
        if re.search(r"\bchromecast audio\b", model, re.IGNORECASE):
            return "audio", "Cast audio receiver"
        if kind == "speaker" or re.search(
            r"\b(?:nest audio|nest mini|home mini)\b",
            model,
            re.IGNORECASE,
        ):
            return "speaker", "Cast speaker"
        return "player", "Cast interface"
    if kind == "tv":
        return "tv", "TV device class"
    if platform == "blackbird":
        return "receiver", "Matrix output"
    if platform == "yamaha_musiccast":
        if kind == "receiver" or any(
            re.match(r"^hdmi", s, re.IGNORECASE) for s in sources
        ):
            return "receiver", "MusicCast receiver or zone"
        return ("speaker" if kind == "speaker" else "audio"), "MusicCast audio endpoint"
    if kind in {"speaker", "receiver"}:
        return kind, "Home Assistant device class"
    if platform in {"onkyo", "yamaha", "denonavr"}:
        return "receiver", "Receiver integration"
    return "unknown", "Insufficient type information"


def source_kind(name, platform, apps):
    """Treat unclassified names as evidence, never infer a cable from an input."""
    if platform in SERVICES:
        return "destination"
    key = name.strip().casefold()
    if platform == "apple_tv" and not PORT.match(name):
        return "app"
    if key in {
        "net radio",
        "spotify",
        "airplay",
        "bluetooth",
        "internet radio",
        "screen mirroring",
    }:
        return "service"
    if key in equipment_discovery.TUNER:
        return "channel"
    if PORT.match(name):
        return "input"
    if re.fullmatch(r"(?:zone|room)[ _-]*\d+", key):
        return "zone"
    if name in apps or (
        platform == "roku"
        and key
        not in {
            "home",
            "roku home",
            "av",
            "antenna tv",
            "live tv",
            "the roku channel - live tv",
        }
    ):
        return "app"
    return "unknown"


def listed(attrs, keys, app):
    """Read list and mapping forms, including labels without identifiers or numbers."""
    result = {}
    limit = 512 if app else 1500
    for key in keys:
        raw = attrs.get(key)
        if isinstance(raw, Mapping):
            values = (
                {"name": k, "id": v} if app else {"number": k, "name": v}
                for k, v in raw.items()
            )
        elif isinstance(raw, (tuple, list)):
            values = iter(raw)
        else:
            continue
        for item in islice(values, limit):
            if not isinstance(item, Mapping):
                item = {"name": item} if app else {"number": item}
            name = clean(item.get("name")) or clean(item.get("title"))
            label = "app_id" if app else "channel_id"
            identifier = token(item.get(label)) or token(item.get("id"))
            number = ""
            if not app:
                number = token(item.get("number")) or token(item.get("channel_number"))
                name = name or clean(item.get("channel_name"))
                if not equipment.matches(equipment.CHANNEL, number):
                    name = name or number
                    number = ""
            if not name and not number:
                continue
            row = {"name": name or number, "origin": "reported"}
            if identifier:
                row["id"] = identifier
            if number:
                row["number"] = number
            result.setdefault((row["name"], identifier, number), row)
            if len(result) == limit:
                return list(result.values())
    return list(result.values())


def catalogs(row, attrs):
    """Keep preview evidence separate from the existing b5 action records."""
    platform = row["platform"]
    apps = listed(attrs, ("app_list", "apps", "application_list"), True)
    if platform in {"androidtv_remote", "androidtv"}:
        for app in apps:
            app["origin"] = "configured"
    named = {item["name"]: item for item in apps}
    sources = []
    for name in row["inputs"]:
        kind = source_kind(name, platform, named)
        sources.append({"name": name, "kind": kind})
        if kind == "app":
            app = named.get(name)
            if app is None:
                app = {"name": name, "origin": "source"}
                apps.append(app)
            app["value"] = name
    channels = listed(attrs, ("channel_list", "channels"), False)
    row.update(sources=sources, catalogApps=apps, catalogChannels=channels)
    for key, keys in (
        ("appCount", ("app_count", "apps_count", "application_count", "apps")),
        ("channelCount", ("channel_count", "channels_count", "channels")),
    ):
        for attr in keys:
            n = attrs.get(attr)
            if type(n) is int and 0 <= n <= 1_000_000:
                row[key] = n
                break
    if (
        row["state"] not in SLEEP
        and not row["restored"]
        and (app_name := clean(attrs.get("app_name")))
    ):
        row["observedApp"] = {"name": app_name, "origin": "observed"}
        if app_id := token(attrs.get("app_id")):
            row["observedApp"]["id"] = app_id


def signals(eid, attrs):
    """Only explicitly reported receiver readouts, with their supplying entity."""
    result = []
    for group, keys in (
        (
            "video_information",
            (
                "video_input_port",
                "video_output_port",
                "input_resolution",
                "output_resolution",
            ),
        ),
        (
            "audio_information",
            ("audio_input_port", "audio_output_port", "input_signal_format"),
        ),
    ):
        block = attrs.get(group)
        if not isinstance(block, Mapping):
            block = {}
        for key in keys:
            if value := clean(block.get(key)) or clean(attrs.get(key)):
                result.append({"entity": eid, "kind": key, "value": value})
    return result


def populate(hass, entry, device, row):
    """Read the current HA state exactly once. No live probes or service calls."""
    state = hass.states.get(entry.entity_id)
    attrs = state.attributes if state else {}
    restored = bool(attrs.get("restored"))
    current = clean(state.state) if state else ""
    unknown = restored or current in {"", "unavailable", "unknown"}
    fresh = not unknown and current not in SLEEP
    row.update(
        kind=entry.device_class
        or entry.original_device_class
        or clean(attrs.get("device_class"))
        or entry.domain,
        name=entry.name or clean(attrs.get("friendly_name")) or row["name"],
        icon=entry.icon or clean(attrs.get("icon")) or entry.original_icon or "",
        integration=title(hass, entry.platform),
        state=current or "unknown",
        restored=restored,
        assumed=bool(attrs.get("assumed_state")),
        reason="Offline" if unknown else "",
    )
    # Retain the b5 capability vocabulary for the handoff. The additional preview
    # data is kept separate and cannot turn a reported label into a command.
    equipment_discovery.properties(entry, device, state, row)
    row["model"] = clean(row["model"]) or clean(row["model_id"])
    if entry.domain == "remote":
        return
    features = attrs.get("supported_features")
    features = features if isinstance(features, int) and 0 <= features < 2**31 else 0
    if entry.platform == "playstation_network":
        features = 0
    inputs = labels(attrs.get("source_list"))
    active = clean(attrs.get("source"))
    role_name, reason = role(entry.platform, row["kind"], row["model"], inputs)
    if (
        reason in {"TV device class", "Home Assistant device class"}
        or row["kind"] == "projector"
    ):
        origin = "device_class"
    elif role_name == "unknown":
        origin = "unknown"
    elif role_name in {"smartDisplay", "soundbar"} or (
        entry.platform == "cast" and role_name == "audio"
    ):
        origin = "model" if row["model"] else "integration"
    elif entry.platform == "yamaha_musiccast" and role_name == "receiver":
        origin = "capabilities"
    else:
        origin = "integration"
    row.update(
        role=role_name,
        evidence=origin,
        roleReason=reason,
        inputs=inputs,
        source=active if fresh and active in inputs else "",
        features=features,
        controls=[
            flag.name.lower() for flag in MediaPlayerEntityFeature if features & flag
        ],
        feedback=[
            key
            for key in (
                "volume_level",
                "is_volume_muted",
                "source",
                "sound_mode",
                "media_channel",
                "app_name",
                "media_position",
                "media_title",
                "group_members",
            )
            if attrs.get(key) is not None
        ]
        if fresh
        else [],
        soundModes=labels(attrs.get("sound_mode_list")),
        signals=signals(entry.entity_id, attrs) if fresh else [],
        members=[],
    )
    if fresh:
        members = attrs.get("group_members")
        if members is None and role_name == "group":
            members = attrs.get("entity_id")
        row["members"] = labels(members)
    catalogs(row, attrs)
    # The b5 provider helper can infer launcher records from arbitrary source labels.
    # Keep only verified app sources with the corresponding advertised method here.
    known_apps = {app["name"] for app in row["catalogApps"]}
    row["apps"] = [
        action
        for action in row["apps"]
        if action["name"] in known_apps
        and action["method"] == "source"
        and features & MediaPlayerEntityFeature.SELECT_SOURCE
    ]
    if not fresh:
        row["channel"] = ""
