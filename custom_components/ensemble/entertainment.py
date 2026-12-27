"""Allow-listed AV sequences. Each room serializes its own hardware commands."""

import asyncio
import re

from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er

from . import receivers
from .registry import require

AWAKE = {"on", "playing", "paused", "idle", "buffering"}
STREAM = {"playing", "paused", "buffering"}
SLEEP = {"off", "standby"}
KEYS = {
    "apple": {
        "up": "up",
        "down": "down",
        "left": "left",
        "right": "right",
        "ok": "select",
        "back": "menu",
        "home": "top_menu",
    },
    "google": {
        "up": "DPAD_UP",
        "down": "DPAD_DOWN",
        "left": "DPAD_LEFT",
        "right": "DPAD_RIGHT",
        "ok": "DPAD_CENTER",
        "back": "BACK",
        "home": "HOME",
    },
}


def readable(access, a) -> bool:
    """Treat a configured AV group as a unit to avoid disclosing hidden endpoints."""
    return all(
        access.read(a[k])
        for k in ("apple", "google", "cast", "tv", "appleRemote", "googleRemote")
        if k in a
    )


def active(run, a) -> str | None:
    """Prefer confirmed display input, then live playback on manual displays."""
    if a["adapter"] == "lg":
        if run.read(a["tv"]) not in AWAKE:
            return None
        return next(
            (k for k, v in a["ports"].items() if v == run.read(a["tv"], "source")), None
        )
    current = run.rt.selected.get(run.room)
    order = sorted(a["preferred"], key=lambda k: k != current)
    for k in order:
        if run.read(a[k]) == "playing" or (
            k == "google" and run.read(a.get("cast")) == "playing"
        ):
            return k
    return next((k for k in order if run.read(a[k]) in AWAKE), None)


def available(read, endpoint) -> bool:
    """An off remote may still wake a player. Missing or restored data cannot."""
    return (
        bool(endpoint)
        and read(endpoint) in AWAKE | SLEEP
        and read(endpoint, "restored") is not True
    )


def source_key(run, a) -> str:
    """Compare the UI's projected source without exposing raw HDMI labels."""
    current = active(run, a)
    if current:
        return current
    if a["adapter"] == "lg" and run.read(a["tv"]) in AWAKE:
        return "@unmapped"
    return "@idle"


def capabilities(a, catalog: dict, access, read) -> dict:
    """Project allowed destinations once for both the websocket and service commands."""
    lg = a["adapter"] == "lg"

    def usable(k) -> bool:
        """Count a sleeping player only when this route supports waking it."""
        state = read(a[k])
        return state in AWAKE or (
            state in SLEEP and (lg or a.get("wakePlayers", False))
        )

    def allowed(k) -> bool:
        """Intersect the role with the scene’s configured destinations."""
        return access.allowed("activities", k)

    players = [
        k
        for k in a["preferred"]
        if allowed(k)
        and usable(k)
        and access.control(a[k + "Remote"])
        and available(read, a[k + "Remote"])
        and available(read, a[k])
    ]
    choices = {}
    advertised = []
    for item, (_, apple, google) in catalog.items():
        if not allowed(item):
            continue
        supported = {
            "apple": apple
            and apple in (read(a.get("apple"), "source_list") or ())
            and access.control(a.get("apple")),
            "google": google and item in a["googleApps"],
        }
        if (
            apple
            and allowed("apple")
            and apple in (read(a.get("apple"), "source_list") or ())
        ) or (google and allowed("google") and item in a["googleApps"]):
            advertised.append(item)
        choices[item] = [k for k in players if supported[k]]
    receiver = {"cast": "google", "airplay": "apple"}
    order = [
        k
        for k in ("live", *a["preferred"], *a["inputs"], *receiver)
        if allowed(k)
        and (
            k in a["ports"] or k in a["preferred"] or receiver.get(k) in a["preferred"]
        )
    ]
    ready = [
        k
        for k in order
        if (
            receiver.get(k, k) in players
            if k in receiver or k in KEYS
            else read(a.get("tv")) in AWAKE or a.get("wakeProxy", "manual") in players
        )
    ]
    recoverable = (
        lg and a.get("wakeWhenUnavailable", False) and read(a["tv"]) == "unavailable"
    )
    display_ok = not lg or (
        access.control(a["tv"]) and (read(a["tv"]) in AWAKE | SLEEP or recoverable)
    )
    return {
        "sources": order,
        "supported": advertised,
        "commands": [
            k
            for k in a["preferred"]
            if allowed(k)
            and access.control(a[k + "Remote"])
            and access.control(a[k])
            and available(read, a[k + "Remote"])
            and available(read, a[k])
        ]
        + (["live"] if "live" in order and access.control(a["tv"]) else []),
        "ready": ready if display_ok else [],
        "destinations": choices if display_ok else {},
        "canOff": allowed("off")
        and display_ok
        and all(access.control(a[k + "Remote"]) for k in a["preferred"]),
    }


def route(run, a, item, via: str) -> str:
    """Resolve an activity to a ready player, honoring an explicit player choice."""
    allowed = capabilities(a, run.rt.config["catalog"], run.access, run.read)
    if item in run.rt.config["catalog"]:
        choices = allowed["destinations"].get(item, [])
        require(choices, "No awake or wakeable player supports this app")
        current = active(run, a)
        dest = via if via != "auto" else current if current in choices else choices[0]
        require(dest in choices, "App unavailable on this player")
        return dest
    require(
        item in allowed["ready"],
        "Input unavailable. Wake the display or player manually first.",
    )
    return {"cast": "google", "airplay": "apple"}.get(item, item)


async def shutdown(run, a: dict) -> bool:
    """A disconnect is ambiguous unless explicitly declared as a standby transition."""
    lg = a["adapter"] == "lg"
    sent = lg and run.read(a["tv"]) in AWAKE
    if sent:
        await run.send(a["tv"], "media_player.turn_off")
    if "apple" in a and run.read(a["apple"]) in AWAKE:
        require(available(run.read, a["appleRemote"]), "Apple TV remote unavailable")
        await run.send(a["appleRemote"], "remote.send_command", command="suspend")
    if "google" in a and (
        run.read(a["google"]) in AWAKE or run.read(a.get("cast")) in STREAM
    ):
        require(available(run.read, a["googleRemote"]), "Google TV remote unavailable")
        await run.send(a["googleRemote"], "remote.turn_off")

    def done() -> bool:
        """Wait for all power targets to confirm standby or off."""
        state = run.read(a.get("tv"))
        display = (
            not lg
            or state in SLEEP
            or (sent and a.get("standbyOnDisconnect", False) and state == "unavailable")
        )
        return (
            display
            and all(run.read(a[k]) in SLEEP for k in a["preferred"])
            and run.read(a.get("cast")) not in STREAM
        )

    await run.wait(
        "Shutdown",
        done,
        "Players asleep" + (" and LG off" if lg else ""),
        lambda: ", ".join(
            k + " " + run.read(a[k])
            for k in ("tv", "apple", "google", "cast")
            if k in a
        ),
        12,
    )
    if lg and run.read(a["tv"]) == "unavailable":
        run.log("Standby inferred from configured disconnect policy")
        return False
    return True


async def start(run, a, item, dest: str, incoming: bool, check_game):
    """Wake the target if allowed and confirm the input before launching an app."""
    lg = a["adapter"] == "lg"
    tv = a.get("tv")
    player = dest if dest in ("apple", "google") else None
    cold = lg and run.read(tv) not in AWAKE
    require(not lg or run.read(tv) != "unknown", "TV unavailable")
    if lg and run.read(tv) == "unavailable":
        require(not incoming and a.get("wakeWhenUnavailable"), "TV unavailable")
    run.stage = "Waking player and TV…" if lg else "Waking player…"
    run.rt.changed()
    if not incoming and (cold or (player and run.read(a[player]) not in AWAKE)):
        require(lg or a.get("wakePlayers"), "Wake the player manually first")
        wake = player or a.get("wakeProxy", "manual")
        require(wake != "manual", "Wake the display manually")
        require(available(run.read, a[wake + "Remote"]), "Wake remote unavailable")
        run.waking = wake
        if wake == "google":
            await run.send(a["googleRemote"], "remote.turn_on")
        else:
            await run.send(a["appleRemote"], "remote.send_command", command="wakeup")

    def ready() -> bool:
        """Wait for display feedback before selecting an input."""
        if incoming:
            receivers.check(run)
        return (not lg or run.read(tv) in AWAKE) and (
            not player or run.read(a[player]) in AWAKE
        )

    await run.wait(
        "Wake",
        ready,
        "Awake",
        lambda: " · ".join(
            run.read(a[k])
            for k in (["tv"] if lg else []) + ([player] if player else [])
        ),
        22,
    )
    run.waking = None
    if lg:
        run.stage = "Switching input…"
        run.rt.changed()
        if incoming:
            receivers.check(run)
        check_game()
        port = a["ports"][dest]
        if run.read(tv, "source") != port:
            await run.send(tv, "media_player.select_source", source=port)
        await run.wait(
            "Input confirmation",
            lambda: ready() and run.read(tv, "source") == port,
            port,
            lambda: str(run.read(tv, "source") or "unknown")[:55],
            12,
        )
    else:
        run.log("Display and input are manual")
    if incoming:
        run.log("Preserved incoming session")
        return
    check_game()
    cat = run.rt.config["catalog"]
    if player:
        require(available(run.read, a[player + "Remote"]), "Player remote unavailable")
    if item in cat:
        require(
            dest
            in capabilities(a, cat, run.access, run.read)["destinations"].get(item, ()),
            "The app route changed. Choose a player again.",
        )
        run.stage = "Opening app…"
        run.rt.changed()
        name, apple, google = cat[item]
        if dest == "apple":
            await run.send(a["apple"], "media_player.select_source", source=apple)
        else:
            await run.send(a["googleRemote"], "remote.turn_on", activity=google)
        run.log("App request accepted", name, "Playback not verified")
    elif item in ("cast", "airplay"):
        await run.send(
            a[dest + "Remote"], "remote.send_command", command=KEYS[dest]["home"]
        )


async def execute(
    run,
    item,
    via: str = "auto",
    incoming: bool = False,
    confirm_game: bool = False,
    expected_source: str | None = None,
) -> None:
    """Serialize work per scene and let a newer command supersede a pending start."""
    rt, key = run.rt, run.room
    a = run.access.scene(key).get("av")
    require(a and run.access.allowed("activities", item), "Activity unavailable")
    require(readable(run.access, a), "Player access required")
    dest = "off" if item == "off" else route(run, a, item, via)
    original = active(run, a)

    def check_origin() -> None:
        """Reject stale UI consent before queuing or touching equipment."""
        if expected_source is not None:
            require(
                source_key(run, a) == expected_source,
                "The active input changed. Review the action again.",
            )

    def check_game() -> None:
        """Require confirmation if a protected source appears while waking."""
        current = active(run, a)
        require(
            not a["inputs"].get(current, {}).get("protect")
            or dest == current
            or (confirm_game and current == original and not incoming),
            "Confirm before interrupting a game",
        )

    check_origin()
    check_game()
    writable = []
    if a["adapter"] == "lg":
        writable.append(a["tv"])
    if item == "off":
        writable.extend(a[k + "Remote"] for k in a["preferred"])
    elif not incoming:
        if dest in KEYS:
            writable.append(a[dest + "Remote"])
        if dest == "apple" and item in rt.config["catalog"]:
            writable.append(a["apple"])
    require(all(run.access.control(e) for e in writable), "Device permission missing")
    run.log("Route", item, dest)
    prior = rt.pending.get(key)
    if prior:
        require(not incoming, "Manual command in progress")
        require((prior[1], prior[2]) != (item, dest), "Already in progress")
        require(prior[1] != "off", "Power off in progress")
        prior[0].stale = True
    if hasattr(rt, "launch_ids"):
        rt.launch_ids.pop(key, None)
    rt.requests.pop(key, None)
    rt.pending[key] = (run, item, dest)
    rt.changed()
    try:
        async with rt.locks[key]:
            run.check()
            check_origin()
            check_game()
            if item == "off":
                # A wake command may already be on the wire. Allow its targets
                # to come online before shutdown, without touching a new game.
                waking = getattr(prior[0], "waking", None) if prior else None
                if waking:
                    try:
                        await run.wait(
                            "Cancelled wake",
                            lambda: (
                                run.read(a[waking]) in AWAKE
                                and (a["adapter"] != "lg" or run.read(a["tv"]) in AWAKE)
                            ),
                            "Ready for shutdown",
                            lambda: run.read(a[waking]),
                            22,
                        )
                    except TimeoutError:
                        run.log("Wake did not fully confirm")
                    check_game()
                verified = await shutdown(run, a)
                rt.selected.pop(key, None)
                require(verified, "Power off unconfirmed. Check Devices.")
            else:
                try:
                    await start(run, a, item, dest, incoming, check_game)
                except (TimeoutError, HomeAssistantError) as ex:
                    if item in rt.config["catalog"]:
                        run.log(
                            "Skipped app launch"
                            if str(ex).startswith(("Input confirmation", "Wake"))
                            else "Launch not confirmed · no further commands"
                        )
                    raise
                run.check()
                rt.selected[key] = dest
                if getattr(run, "launch_id", None):
                    rt.launch_ids[key] = run.launch_id
    finally:
        if rt.pending.get(key, (None,))[0] is run:
            rt.pending.pop(key)
            rt.changed()


async def keyboard(run, av: dict, player: str, text: str) -> None:
    """Only the configured player can receive text. Do not trace the content."""
    require(
        text.strip() and len(text) <= 70 and text.isprintable(), "Enter a short search"
    )
    require(
        run.access.control(av[player]) and run.access.control(av[player + "Remote"])
    )
    if player == "google":
        await run.send(
            av["googleRemote"], "remote.send_command", command="text:" + text
        )
        return
    entity = er.async_get(run.hass).async_get(av["apple"])
    require(
        entity
        and entity.platform == "apple_tv"
        and entity.config_entry_id
        and run.hass.services.has_service("apple_tv", "set_keyboard_text"),
        "Apple TV keyboard unavailable",
    )
    run.check()
    run.log("Send search to focused Apple TV field")
    try:
        async with asyncio.timeout(10):
            await run.hass.services.async_call(
                "apple_tv",
                "set_keyboard_text",
                {"config_entry_id": entity.config_entry_id, "text": text},
                blocking=True,
                context=run.ctx,
            )
    except (HomeAssistantError, TimeoutError, ValueError):
        raise HomeAssistantError(
            "Focus a search field on Apple TV and try again"
        ) from None
    run.check()


async def remote(run, data: dict) -> None:
    """Reject keys for an inactive source before translating to native commands."""
    key, cmd = run.room, data["command"]
    a = run.access.scene(key).get("av")
    require(a and key not in run.rt.pending, "Wait for the source to finish switching")
    dest = data["player"]
    require(readable(run.access, a) and run.access.allowed("activities", dest))
    require(active(run, a) == dest, "Input changed. Check the source first.")
    if dest == "live":
        require(run.access.control(a["tv"]) and available(run.read, a["tv"]))
        if cmd in ("channel_up", "channel_down"):
            await run.send(
                a["tv"],
                "media_player.media_next_track"
                if cmd == "channel_up"
                else "media_player.media_previous_track",
            )
            return
        number = data.get("number", "")
        require(
            cmd == "channel" and re.fullmatch(r"\d{1,4}([-.]\d{1,3})?", number),
            "Use a channel such as 2-1",
        )
        await run.send(
            a["tv"],
            "media_player.play_media",
            media_content_type="channel",
            media_content_id=number,
        )
    elif dest in KEYS:
        require(
            run.access.control(a[dest]) and run.access.control(a[dest + "Remote"]),
            "Remote control unavailable",
        )
        require(run.read(a[dest]) in AWAKE, "Player is asleep")
        require(
            available(run.read, a[dest]) and available(run.read, a[dest + "Remote"]),
            "Remote control unavailable",
        )
        if cmd == "keyboard":
            await keyboard(run, a, dest, data.get("text", ""))
        elif cmd == "switcher":
            require(dest == "apple", "Apple TV required")
            await run.send(
                a["appleRemote"],
                "remote.send_command",
                command="home",
                num_repeats=2,
                delay_secs=0.1,
            )
        elif cmd == "play":
            await run.send(a[dest], "media_player.media_play_pause")
        else:
            require(cmd in KEYS[dest], "Unknown key")
            await run.send(
                a[dest + "Remote"], "remote.send_command", command=KEYS[dest][cmd]
            )
    else:
        require(False, "Use the device remote")


async def equipment(run, data):
    """Power only the explicitly selected endpoint. No automatic source changes."""
    room = run.room
    av = run.access.scene(room).get("av")
    player = data["player"]
    require(
        av and player in av and readable(run.access, av) and room not in run.rt.pending
    )
    require(run.access.allowed("activities", player))
    wake = data["command"] == "wake"
    async with run.rt.locks[room]:
        run.check()
        require(room not in run.rt.pending)
        require(available(run.read, av[player]), "Equipment unavailable")
        if player == "tv":
            require(av["adapter"] == "lg" and run.access.control(av["tv"]))
            await run.send(
                av["tv"], "media_player.turn_on" if wake else "media_player.turn_off"
            )
        else:
            target = av[player + "Remote"]
            require(run.access.control(target) and run.access.control(av[player]))
            require(available(run.read, target), "Player remote unavailable")
            if player == "apple":
                await run.send(
                    target,
                    "remote.send_command",
                    command="wakeup" if wake else "suspend",
                )
            else:
                await run.send(target, "remote.turn_on" if wake else "remote.turn_off")
