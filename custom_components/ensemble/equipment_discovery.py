"""Read-only hints from HA state, with no probes, input changes or wakeups."""

import re

from . import equipment

TUNER = {
    "tv",
    "live tv",
    "live_tv",
    "terrestrial",
    "antenna",
    "dtv",
    "tuner",
    "broadcast",
}
INPUT = re.compile(
    r"^(?:HDMI|AV[ _-]*\d|USB|component|composite|DVI|optical|e?ARC|antenna|screen share|live tv)",
    re.IGNORECASE,
)
PLAYERS = {"apple_tv", "roku", "androidtv_remote", "androidtv"}
NATIVE = {"webostv", "samsungtv", "roku", "androidtv_remote", "androidtv", "braviatv"}


def identifier(name):
    """Normalize common display names so shared app shortcuts resolve once."""
    key = re.sub(r"[^a-z0-9]", "", name.casefold())
    return {
        "youtubecom": "youtube",
        "primevideo": "prime",
        "amazonprimevideo": "prime",
        "hbo": "max",
        "hbomax": "max",
        "disneyplus": "disney",
        "paramountplus": "paramount",
    }.get(key, key)[:80]


def reported_apps(platform, attrs, sources):
    """Only consume values advertised as apps by this device or an app-only player."""
    apps = {}
    if platform in ("apple_tv", "roku", "samsungtv"):
        for name in sources:
            key = identifier(name)
            if key and not INPUT.match(name) and name.casefold() not in TUNER:
                apps[key] = {"id": key, "name": name, "method": "source", "value": name}
    for prop in ("app_list", "apps", "application_list"):
        raw = attrs.get(prop, [])
        if isinstance(raw, dict):
            raw = [{"name": name, "id": app_id} for name, app_id in raw.items()]
        if not isinstance(raw, (list, tuple)):
            continue
        for item in raw[:512]:
            if isinstance(item, str):
                item = {"name": item}
            if not isinstance(item, dict):
                continue
            name = item.get("name") or item.get("title")
            if not equipment.text(name) or INPUT.match(name):
                continue
            key = identifier(name)
            val = item.get("app_id") or item.get("id")
            if not key:
                continue
            if name in sources:
                apps[key] = {"id": key, "name": name, "method": "source", "value": name}
            elif (
                isinstance(val, (str, int))
                and equipment.text(str(val))
                and "://" not in str(val)
            ):
                method = "activity" if platform == "androidtv_remote" else "play_media"
                apps[key] = {
                    "id": key,
                    "name": name,
                    "method": method,
                    "value": str(val),
                }
    return list(apps.values())[:512]


def channels(attrs):
    """Keep numbers as strings. Floats cannot distinguish two digital subchannels."""
    raw = attrs.get("channel_list") or attrs.get("channels") or []
    if isinstance(raw, dict):
        raw = [{"number": k, "name": v} for k, v in raw.items()]
    if not isinstance(raw, (list, tuple)):
        return []
    result = {}
    for channel in raw[:1500]:
        if not isinstance(channel, dict):
            channel = {"number": channel}
        number = channel.get("number", channel.get("channel_number"))
        if not isinstance(number, (str, int)) or not equipment.matches(
            equipment.CHANNEL, str(number)
        ):
            continue
        number = str(number)
        name = channel.get("name") or channel.get("channel_name")
        data = {
            "number": number,
            "name": name if equipment.text(name) else number,
            "method": "channel",
            "value": number,
        }
        station = channel.get("id", channel.get("channel_id"))
        if isinstance(station, (str, int)) and equipment.text(str(station)):
            data["id"] = str(station)
        result.setdefault(number, data)
    return list(result.values())


def properties(entry, device, state, row):
    """Do not include unfiltered attributes, serial numbers or app URLs in Studio."""
    attrs = state.attributes if state and row["reason"] == "" else {}
    row.update(
        manufacturer=(device.manufacturer if device else "") or "",
        model=(device.model if device else "") or "",
        model_id=(getattr(device, "model_id", None) or "")
        if row["reason"] in ("", "Offline") and entry.domain == "media_player"
        else "",
        available=not row["reason"],
        identity=equipment.identity(entry),
    )
    if entry.domain != "media_player":
        return
    sources = attrs.get("source_list") or ()
    inputs = (
        [s for s in sources[:512] if equipment.text(s)]
        if isinstance(sources, (list, tuple))
        else []
    )
    station_list = channels(attrs)
    channel = attrs.get("media_channel")
    channel = str(channel) if isinstance(channel, (int, str)) else ""
    tuner = next((s for s in inputs if s.strip().casefold() in TUNER), "")
    source = attrs.get("source")
    apps = reported_apps(entry.platform, attrs, inputs)
    flags = attrs.get("supported_features", 0)
    row.update(
        inputs=inputs,
        channels=station_list,
        apps=apps,
        features=int(flags) if isinstance(flags, int) else 0,
        source=source if equipment.text(source) else "",
        channel=channel if equipment.matches(equipment.CHANNEL, channel) else "",
        playing=bool(state and not row["reason"] and state.state == "playing"),
        tuner=tuner,
        live=bool(tuner or station_list or channel),
        native=bool(apps or (entry.platform in NATIVE and row["kind"] == "tv")),
    )
    address = attrs.get("hdmi_cec_physical_address") or attrs.get(
        "cec_physical_address"
    )
    if isinstance(address, str) and re.fullmatch(
        r"[a-fA-F0-9](?:\.[a-fA-F0-9]){3}", address
    ):
        row["cec"] = address


def remotes(rows):
    """Group by HA device only. Never choose one of several remotes automatically."""
    by_device = {}
    for eid, row in rows.items():
        if eid.startswith("remote.") and not row["reason"] and row.get("equipment"):
            by_device.setdefault(row["equipment"], []).append(eid)
    for eid, row in rows.items():
        if eid.startswith("media_player.") and row.get("equipment"):
            found = by_device.get(row["equipment"], [])
            row["remotes"] = found
            if len(found) == 1:
                row["remote"] = found[0]
