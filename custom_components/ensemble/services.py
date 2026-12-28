"""HA actions. Resolve the caller on the server for each request."""

import probatio as v
from homeassistant.exceptions import HomeAssistantError

from . import entertainment, lighting, setup_tools, soundbar
from .const import DOMAIN
from .execution_history import Run
from .registry import Access, require
from .schema import entity, integer, slug

R, O = v.Required, v.Optional
SOURCE = v.Any(slug, "@idle", "@unmapped")
SCHEMAS = {
    "start_activity": {
        R("room"): slug,
        R("activity"): slug,
        O("launch_id"): v.Match(r"^[a-f0-9]{24}$"),
        O("expected_source"): SOURCE,
        O("confirm_game"): bool,
        O("via", default="auto"): v.In(["auto", "apple", "google"]),
    },
    "equipment": {
        R("room"): slug,
        R("player"): v.In(["tv", "apple", "google"]),
        R("command"): v.In(["wake", "sleep"]),
    },
    "power_off": {
        R("room"): slug,
        O("confirm_game"): bool,
        O("expected_source"): SOURCE,
    },
    "set_lighting": {
        O("room"): slug,
        R("operation"): v.In(
            [
                "toggle",
                "off",
                "default",
                "dim",
                "device",
                "toggle_device",
                "calm",
                "movie",
                "max",
                "focus",
                "restore",
            ]
        ),
        O("level"): v.All(integer, v.Range(min=0, max=100)),
        O("device"): entity(),
        O("zone"): v.All(str, v.Length(min=1, max=100)),
        O("dim_session"): v.Match(r"^[a-f0-9]{24}$"),
        O("dim_step"): v.All(integer, v.Range(min=0)),
        O("final"): bool,
    },
    "remote": {
        R("room"): slug,
        R("player"): v.In(["apple", "google", "live"]),
        R("command"): v.In(
            [
                "up",
                "down",
                "left",
                "right",
                "ok",
                "back",
                "home",
                "play",
                "channel",
                "channel_up",
                "channel_down",
                "keyboard",
                "switcher",
            ]
        ),
        O("number"): str,
        O("text"): v.All(str, v.Length(min=1, max=70)),
    },
    "audio": {
        R("room"): slug,
        R("command"): v.In(["set", "mute", "down", "up"]),
        O("level"): v.All(integer, v.Range(min=0, max=100)),
        O("steps"): v.All(integer, v.Range(min=1, max=5)),
    },
    "favorite": {
        R("room"): slug,
        R("command"): v.In(["save", "remove"]),
        R("number"): str,
        O("name"): v.All(str, v.Length(max=32)),
    },
    "assign_labels": {R("room"): slug, R("revision"): str, R("entities"): [entity()]},
    "reload": {},
}


async def call(
    rt, action: str, data: dict, ctx, incoming: bool = False, signal=None
) -> None:
    # Never replace an unknown user with the internal system principal.
    """Resolve the user and route a validated action through one traceable run."""
    user = None
    if ctx.user_id:
        user = await rt.hass.auth.async_get_user(ctx.user_id)
        require(user and user.is_active)
    access = Access(rt, user)
    require(not rt.closed, "Ensemble unavailable")
    require(not rt.profile_lock.locked(), "Profile busy. Retry after it finishes.")
    require(access.admin if action == "reload" else access.controls)
    room = data.get("room", "home")
    if data.get("device") and data["device"] in rt.devices:
        room = rt.devices[data["device"]]["area"]
    item = (
        data.get("activity")
        or data.get("operation")
        or data.get("command")
        or ("off" if action == "power_off" else "settings")
    )
    try:
        preview = action == "set_lighting" and data.get("final") is False
        with Run(rt, access, ctx, room, action, item, transient=preview) as run:
            run.signal = signal
            run.launch_id = data.get("launch_id")
            if action == "assign_labels":
                setup_tools.assign(run, data)
            elif action == "favorite":
                await setup_tools.edit_favorite(run, data)
            elif action == "audio":
                await soundbar.audio(run, data)
            elif action == "reload":
                await rt.reload(run)
            elif action == "set_lighting":
                await lighting.execute(run, data)
            elif action == "remote":
                await entertainment.remote(run, data)
            elif action == "equipment":
                await entertainment.equipment(run, data)
            elif action == "power_off":
                await entertainment.execute(
                    run,
                    "off",
                    confirm_game=data.get("confirm_game", False),
                    expected_source=data.get("expected_source"),
                )
            else:
                await entertainment.execute(
                    run,
                    item,
                    data.get("via", "auto"),
                    incoming,
                    data.get("confirm_game", False),
                    expected_source=data.get("expected_source"),
                )
    except (HomeAssistantError, TimeoutError) as ex:
        # The run context has already recorded the cancellation. A normal
        # supersession must not trigger a HA error banner in the initiating UI.
        if action == "start_activity" and run.stale and not rt.closed:
            return
        if isinstance(ex, TimeoutError):
            raise HomeAssistantError(str(ex)) from ex
        raise
    except ValueError as ex:
        raise HomeAssistantError(str(ex)) from ex


def register(hass) -> None:
    """Register HA actions once. Look up the current runtime on every invocation."""

    async def handler(request) -> None:
        """Recover the active entry for each call, including after a reload."""
        rt = hass.data.get(DOMAIN)
        require(rt, "Set up Ensemble first")
        await call(rt, request.service, request.data, request.context)

    for name, schema in SCHEMAS.items():
        hass.services.async_register(DOMAIN, name, handler, schema=v.Schema(schema))
