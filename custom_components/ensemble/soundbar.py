"""Use only the explicitly mapped audio endpoint. Never derive volume from a player."""

from homeassistant.components.media_player.const import (
    MediaPlayerEntityFeature as Feature,
)

from .registry import require


def endpoint(av: dict) -> str | None:
    """Only use a separately mapped player or IR remote for soundbar commands."""
    target = av.get("soundbar", {})
    return target.get("player") or target.get("remote")


async def audio(run, data: dict) -> None:
    """Validate live capabilities and reject level commands on IR-only hardware."""
    av = run.access.scene(run.room).get("av", {})
    target = endpoint(av)
    require(
        run.access.allowed("activities", "audio")
        and target
        and run.access.control(target),
        "Soundbar control unavailable",
    )
    require(run.room not in run.rt.pending, "Wait for the source to finish switching")
    state = run.hass.states.get(target)
    require(
        state
        and state.state not in {"unknown", "unavailable", "off", "standby"}
        and not state.attributes.get("restored"),
        "Soundbar unavailable",
    )
    cfg = av["soundbar"]
    cmd = data["command"]
    if "remote" in cfg:
        require(cmd in ("up", "down", "mute") and cfg.get(cmd), "Unsupported IR key")
        await run.send(
            target, "remote.send_command", device=cfg["device"], command=cfg[cmd]
        )
        run.log("Sent IR command", cmd, "No level feedback")
        return
    flags = state.attributes.get("supported_features", 0) or 0
    if cmd == "set":
        level = state.attributes.get("volume_level")
        require(
            flags & Feature.VOLUME_SET
            and type(level) in (int, float)
            and 0 <= level <= 1
            and "level" in data,
            "No verified soundbar level",
        )
        await run.send(
            target, "media_player.volume_set", volume_level=data["level"] / 100
        )
    elif cmd == "mute":
        muted = state.attributes.get("is_volume_muted")
        require(flags & Feature.VOLUME_MUTE and type(muted) is bool, "No mute feedback")
        await run.send(target, "media_player.volume_mute", is_volume_muted=not muted)
    else:
        require(flags & Feature.VOLUME_STEP, "Volume steps unsupported")
        await run.send(target, "media_player.volume_" + cmd)
