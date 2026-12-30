"""Shared audio systems. Only fixed actions on individually mapped entities may run."""

import re
from copy import deepcopy

from homeassistant.components.media_player.const import (
    MediaPlayerEntityFeature as Feature,
)
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from . import registry
from .registry import require

COMMANDS = (
    "up",
    "down",
    "mute",
    "power_on",
    "power_off",
    "tv_input",
    "music_input",
    "normal",
    "night",
    "bass",
)
MODES = ("normal", "night", "bass")
INPUTS = ("tv_input", "music_input")
SOURCES = ("media_player", "remote", "script", "button")


def _text(value, limit=100):
    return (
        isinstance(value, str)
        and 0 < len(value) <= limit
        and value == value.strip()
        and value.isprintable()
    )


def check_mapping(key, route):
    """Validate the same closed payload for imported profiles, edits and explicit tests."""
    if key not in COMMANDS or not isinstance(route, dict):
        raise ValueError("Choose a supported audio control.")
    target = route.get("target")
    if not _text(target, 255) or not re.fullmatch(
        r"(?:media_player|remote|script|button)\.[a-z0-9_]+", target
    ):
        raise ValueError("Choose an audio command source.")
    domain = target.split(".")[0]
    allowed = {"target"}
    if domain == "remote":
        allowed.add("device")
        if "device" in route and not _text(route["device"]):
            raise ValueError("Check the configured remote device name.")
    if domain == "remote" or (domain == "media_player" and key in (*INPUTS, *MODES)):
        allowed.add("value")
        if not _text(route.get("value")):
            raise ValueError("Enter a configured command, source or sound mode.")
    if domain == "script" and "value" in route:
        allowed.add("value")
        if not _text(route["value"]):
            raise ValueError("Check the script command value.")
    if set(route) - allowed:
        raise ValueError("Remove unsupported audio command fields.")


def check_system(system):
    """Keep physical outputs independent of the commands assigned to a scene."""
    if (
        not isinstance(system, dict)
        or set(system) - {"name", "type", "room", "sender", "maps"}
        or not _text(system.get("name"), 64)
        or system.get("type") not in ("ha", "ir", "external")
        or not isinstance(system.get("maps"), dict)
        or ("room" in system and not _text(system["room"]))
        or ("sender" in system and not _text(system["sender"]))
        or (system["type"] == "external" and system["maps"])
    ):
        raise ValueError("Check the audio system name, room and controls.")
    for key, route in system["maps"].items():
        check_mapping(key, route)
    return system


def update(common, request, inventory):
    """Save one shared object. Never accept an unrelated draft edit in this request."""
    key = request["audio_only"]
    if not isinstance(key, str) or not re.fullmatch(r"[a-z][a-z0-9_]{0,62}", key):
        raise ValueError("Invalid audio system ID.")
    systems = common.setdefault("audio_systems", {})
    system = check_system(request["system"])
    previous = systems.get(key, {})
    if previous and previous["type"] != system["type"]:
        raise ValueError("Add a new system to change the connection type.")
    if any(
        other != key and row["name"].casefold() == system["name"].casefold()
        for other, row in systems.items()
    ):
        raise ValueError("Choose a different audio system name.")
    if (
        system.get("room") != previous.get("room")
        and system.get("room")
        and system["room"] not in inventory["areas"]
    ):
        raise ValueError("Select a room in Home Assistant.")
    for command, route in system["maps"].items():
        if previous.get("maps", {}).get(command) == route:
            continue
        info = inventory["entities"].get(route["target"])
        if not info or info.get("reason") not in ("", "Offline"):
            raise ValueError("Check access to the selected audio source.")
    systems[key] = deepcopy(system)


def permitted(access, target):
    """Check grants and current registry exclusions again on each press."""
    if not access.control(target):
        return False
    hass = access.hass
    entry = er.async_get(hass).async_get(target)
    if not entry or entry.entity_category or target in access.cfg["rooms"]["exclude"]:
        return False
    device = dr.async_get(hass).async_get(entry.device_id) if entry.device_id else None
    omit = lr.async_get(hass).async_get_label_by_name("Ensemble Exclude")
    return not registry.excluded(entry, device, omit)


def projection(access, av):
    """Send endpoint IDs for state updates, never command values or transmitter details."""
    system = access.cfg.get("audio_systems", {}).get(av.get("systemVol"))
    if not system or not access.allowed("activities", "audio"):
        return None
    targets = {
        key: route["target"]
        for key, route in system["maps"].items()
        if permitted(access, route["target"])
    }
    if not targets:
        return None
    first = next(iter(targets.values()))
    return {
        "name": system["name"],
        "routes": targets,
        "entity": first,
        "ir": system["type"] == "ir",
        "mute": "mute" in targets,
    }


async def send(run, command, route, level=None):
    """One logical press has one destination. A script chooses its own transmitter."""
    target = route["target"]
    domain = target.split(".")[0]
    state = run.hass.states.get(target)
    require(
        state
        and not state.attributes.get("restored")
        and state.state != "unavailable"
        and (state.state != "unknown" or domain == "button"),
        "Audio source unavailable",
    )
    if domain == "script":
        args = {"variables": {"command": route["value"]}} if "value" in route else {}
        await run.send(target, "script.turn_on", **args)
    elif domain == "button":
        await run.send(target, "button.press")
    elif domain == "remote":
        args = {"device": route["device"]} if "device" in route else {}
        await run.send(target, "remote.send_command", command=route["value"], **args)
    else:
        await player(run, target, state, command, route.get("value"), level)


async def player(run, target, state, command, value, level):
    """Require real player features and feedback. Never infer an absolute level."""
    attrs = state.attributes
    flags = attrs.get("supported_features", 0)
    require(isinstance(flags, int) and flags >= 0, "Player capabilities unavailable")
    if command in ("power_on", "power_off"):
        on = command == "power_on"
        require(
            flags & (Feature.TURN_ON if on else Feature.TURN_OFF), "Power unsupported"
        )
        await run.send(
            target, "media_player.turn_on" if on else "media_player.turn_off"
        )
        return
    require(
        state.state in ("on", "idle", "paused", "playing", "buffering"), "Player asleep"
    )
    if command in INPUTS:
        require(
            flags & Feature.SELECT_SOURCE and value in (attrs.get("source_list") or []),
            "Input unavailable",
        )
        await run.send(target, "media_player.select_source", source=value)
    elif command in MODES:
        require(
            flags & Feature.SELECT_SOUND_MODE
            and value in (attrs.get("sound_mode_list") or []),
            "Mode unavailable",
        )
        await run.send(target, "media_player.select_sound_mode", sound_mode=value)
    elif command == "mute":
        muted = attrs.get("is_volume_muted")
        require(flags & Feature.VOLUME_MUTE and type(muted) is bool, "No mute feedback")
        await run.send(target, "media_player.volume_mute", is_volume_muted=not muted)
    elif command in ("up", "down") and flags & Feature.VOLUME_STEP:
        await run.send(target, "media_player.volume_" + command)
    else:
        actual = attrs.get("volume_level")
        require(
            flags & Feature.VOLUME_SET
            and type(actual) in (int, float)
            and 0 <= actual <= 1,
            "No verified volume level",
        )
        if command == "set":
            require(type(level) is int and 0 <= level <= 100, "Check volume level")
            requested = level / 100
        else:
            require(command in ("up", "down"), "Unknown volume command")
            requested = max(0, min(1, actual + (0.02 if command == "up" else -0.02)))
        await run.send(target, "media_player.volume_set", volume_level=requested)


async def test_action(runtime, user, request):
    """Execute one confirmed, unsaved mapping under the requesting administrator."""
    from homeassistant.core import Context

    from .execution_history import Run

    require(user and user.is_active and user.is_admin)
    require(
        isinstance(request, dict)
        and request.get("revision") == runtime.revision
        and not runtime.closed
        and not runtime.profile_lock.locked(),
        "Profile changed or busy. Reopen Audio Systems.",
    )
    key = request.get("command")
    route = request.get("route")
    check_mapping(key, route)
    access = registry.Access(runtime, user)
    target = route["target"]
    require(permitted(access, target), "Audio source unavailable")
    require(target not in runtime.audio_busy, "Audio adjustment in progress")
    runtime.audio_busy.add(target)
    try:
        with Run(
            runtime, access, Context(user_id=user.id), "home", "audio", key
        ) as run:
            await send(run, key, route)
    finally:
        runtime.audio_busy.discard(target)
