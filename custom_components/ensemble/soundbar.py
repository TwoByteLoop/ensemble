"""Route scene audio to its configured endpoint, defaulting to the mapped TV."""

import asyncio
from time import monotonic

from homeassistant.components.media_player.const import (
    MediaPlayerEntityFeature as Feature,
)

from . import entertainment
from .registry import Access, require


def endpoint(av: dict) -> str | None:
    """Resolve before checking availability. Never switch targets during an outage."""
    if "volumeVia" in av:
        via = av["volumeVia"]
        return av.get(via) if via in ("apple", "google") else None
    if "soundbar" not in av:
        return av.get("tv")
    target = av.get("soundbar", {})
    return target.get("player") or target.get("remote")


async def audio(run, data: dict) -> None:
    """One release owns a bounded adjustment on one endpoint, including shared TVs."""
    command = data["command"]
    steps = data.get("steps", 1)
    require(
        type(steps) is int
        and 1 <= steps <= 5
        and ("steps" not in data or command in ("up", "down"))
        and ("level" in data) == (command == "set"),
        "Check volume command and amount",
    )
    av = run.access.scene(run.room).get("av", {})
    target = endpoint(av)
    require(target, "Audio control unavailable")
    mapping = dict(av.get("soundbar", {}))
    busy = run.rt.audio_busy
    require(target not in busy, "Volume adjustment in progress")
    # Reserve the actual endpoint. Two scenes may share it, so using the room name here would
    # allow overlapping bursts.
    busy.add(target)
    try:
        for index in range(steps):
            if index:
                await asyncio.sleep(0.12)
                # Do not replay the tail of a drag after a slow device recovers.
                require(monotonic() - run.t0 < 2, "Volume adjustment expired")
            await _press(run, data, target, mapping)
    finally:
        busy.discard(target)


async def _press(run, data: dict, target: str, configuration: dict) -> None:
    """Check current grants, mapping and feedback before every device operation."""
    run.check()
    access = Access(run.rt, run.access.user)
    av = access.scene(run.room).get("av", {})
    require(
        endpoint(av) == target
        and av.get("soundbar", {}) == configuration
        and access.allowed("activities", "audio")
        and access.control(target)
        and entertainment.readable(access, av),
        "Audio control unavailable",
    )
    require(run.room not in run.rt.pending, "Wait for the source to finish switching")
    state = run.hass.states.get(target)
    require(
        state
        and state.state in entertainment.AWAKE
        and not state.attributes.get("restored"),
        "Audio device unavailable",
    )
    command = data["command"]
    if "remote" in configuration:
        require(
            command in ("up", "down", "mute") and configuration.get(command),
            "Unsupported IR key",
        )
        await run.send(
            target,
            "remote.send_command",
            device=configuration["device"],
            command=configuration[command],
        )
        run.log("Sent IR command", command, "No level feedback")
        return
    # HA packs several capabilities into one integer. A bitwise AND checks one feature while
    # leaving the other flags alone.
    flags = state.attributes.get("supported_features", 0)
    require(isinstance(flags, int) and flags >= 0, "Audio capabilities unavailable")
    if command == "set":
        level = state.attributes.get("volume_level")
        require(
            flags & Feature.VOLUME_SET
            and type(level) in (int, float)
            and 0 <= level <= 1
            and type(data["level"]) is int
            and 0 <= data["level"] <= 100,
            "No verified volume level",
        )
        await run.send(
            target, "media_player.volume_set", volume_level=data["level"] / 100
        )
    elif command == "mute":
        muted = state.attributes.get("is_volume_muted")
        require(flags & Feature.VOLUME_MUTE and type(muted) is bool, "No mute feedback")
        await run.send(target, "media_player.volume_mute", is_volume_muted=not muted)
    else:
        require(
            command in ("up", "down") and flags & Feature.VOLUME_STEP,
            "Volume steps unsupported",
        )
        await run.send(target, "media_player.volume_" + command)
