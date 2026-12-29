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


def readable(access, equipment) -> bool:
    """Treat a configured AV group as a unit to avoid disclosing hidden endpoints."""
    return all(
        access.read(equipment[source_id])
        for source_id in (
            "apple",
            "google",
            "cast",
            "tv",
            "appleRemote",
            "googleRemote",
        )
        if source_id in equipment
    )


def active(run, equipment) -> str | None:
    """Prefer confirmed display input, then live playback on manual displays."""
    if equipment["adapter"] == "lg":
        if run.read(equipment["tv"]) not in AWAKE:
            return None
        return next(
            (
                source_id
                for source_id, input_label in equipment["ports"].items()
                if input_label == run.read(equipment["tv"], "source")
            ),
            None,
        )
    current = run.rt.selected.get(run.room)
    order = sorted(equipment["preferred"], key=lambda source_id: source_id != current)
    for source_id in order:
        if run.read(equipment[source_id]) == "playing" or (
            source_id == "google" and run.read(equipment.get("cast")) == "playing"
        ):
            return source_id
    return next(
        (source_id for source_id in order if run.read(equipment[source_id]) in AWAKE),
        None,
    )


def available(read, endpoint) -> bool:
    """An off remote may still wake a player. Missing or restored data cannot."""
    return (
        bool(endpoint)
        and read(endpoint) in AWAKE | SLEEP
        and read(endpoint, "restored") is not True
    )


def source_key(run, equipment) -> str:
    """Compare the UI's projected source without exposing raw HDMI labels."""
    current = active(run, equipment)
    if current:
        return current
    if equipment["adapter"] == "lg" and run.read(equipment["tv"]) in AWAKE:
        return "@unmapped"
    return "@idle"


def capabilities(equipment, catalog: dict, access, read) -> dict:
    """Project allowed destinations once for both the websocket and service commands."""
    has_lg_tv = equipment["adapter"] == "lg"

    def usable(source_id) -> bool:
        """Count a sleeping player only when this route supports waking it."""
        state = read(equipment[source_id])
        return state in AWAKE or (
            state in SLEEP and (has_lg_tv or equipment.get("wakePlayers", False))
        )

    def allowed(source_id) -> bool:
        """Intersect the role with the scene’s configured destinations."""
        return access.allowed("activities", source_id)

    players = [
        source_id
        for source_id in equipment["preferred"]
        if allowed(source_id)
        and usable(source_id)
        and access.control(equipment[source_id + "Remote"])
        and available(read, equipment[source_id + "Remote"])
        and available(read, equipment[source_id])
    ]
    choices = {}
    advertised = []
    for item in equipment.get("sceneApps", catalog):
        _, apple, google = catalog[item]
        assigned = equipment.get("appPlayer", {}).get(item)
        if not allowed(item):
            continue
        supported = {
            "apple": apple
            and apple in (read(equipment.get("apple"), "source_list") or ())
            and access.control(equipment.get("apple")),
            "google": google and item in equipment["googleApps"],
        }
        if (
            apple
            and allowed("apple")
            and apple in (read(equipment.get("apple"), "source_list") or ())
        ) or (google and allowed("google") and item in equipment["googleApps"]):
            advertised.append(item)
        choices[item] = [
            source_id
            for source_id in players
            if supported[source_id] and (not assigned or source_id == assigned)
        ]
    receiver = {"cast": "google", "airplay": "apple"}
    order = [
        source_id
        for source_id in (
            "live",
            *equipment["preferred"],
            *equipment["inputs"],
            *receiver,
        )
        if allowed(source_id)
        and (
            source_id in equipment["ports"]
            or source_id in equipment["preferred"]
            or receiver.get(source_id) in equipment["preferred"]
        )
    ]
    ready = [
        source_id
        for source_id in order
        if (
            receiver.get(source_id, source_id) in players
            if source_id in receiver or source_id in KEYS
            else read(equipment.get("tv")) in AWAKE
            or equipment.get("wakeProxy", "manual") in players
        )
    ]
    recoverable = (
        has_lg_tv
        and equipment.get("wakeWhenUnavailable", False)
        and read(equipment["tv"]) == "unavailable"
    )
    display_ok = not has_lg_tv or (
        access.control(equipment["tv"])
        and (read(equipment["tv"]) in AWAKE | SLEEP or recoverable)
    )
    return {
        "sources": order,
        "supported": advertised,
        "commands": [
            source_id
            for source_id in equipment["preferred"]
            if allowed(source_id)
            and access.control(equipment[source_id + "Remote"])
            and access.control(equipment[source_id])
            and available(read, equipment[source_id + "Remote"])
            and available(read, equipment[source_id])
        ]
        + (["live"] if "live" in order and access.control(equipment["tv"]) else []),
        "ready": ready if display_ok else [],
        "destinations": choices if display_ok else {},
        "canOff": allowed("off")
        and display_ok
        and all(
            access.control(equipment[source_id + "Remote"])
            for source_id in equipment["preferred"]
        ),
    }


def route(run, equipment, item, via: str) -> str:
    """Resolve an activity to a ready player, honoring an explicit player choice."""
    allowed = capabilities(equipment, run.rt.config["catalog"], run.access, run.read)
    if item in run.rt.config["catalog"]:
        choices = allowed["destinations"].get(item, [])
        require(choices, "No awake or wakeable player supports this app")
        current = active(run, equipment)
        destination = (
            via
            if via != "auto"
            else current
            if "sceneApps" not in equipment and current in choices
            else choices[0]
        )
        require(destination in choices, "App unavailable on this player")
        return destination
    require(
        item in allowed["ready"],
        "Input unavailable. Wake the display or player manually first.",
    )
    return {"cast": "google", "airplay": "apple"}.get(item, item)


async def shutdown(run, equipment: dict) -> bool:
    """A disconnect is ambiguous unless explicitly declared as a standby transition."""
    has_lg_tv = equipment["adapter"] == "lg"
    sent = has_lg_tv and run.read(equipment["tv"]) in AWAKE
    if sent:
        await run.send(equipment["tv"], "media_player.turn_off")
    if "apple" in equipment and run.read(equipment["apple"]) in AWAKE:
        require(
            available(run.read, equipment["appleRemote"]), "Apple TV remote unavailable"
        )
        await run.send(
            equipment["appleRemote"], "remote.send_command", command="suspend"
        )
    if "google" in equipment and (
        run.read(equipment["google"]) in AWAKE
        or run.read(equipment.get("cast")) in STREAM
    ):
        require(
            available(run.read, equipment["googleRemote"]),
            "Google TV remote unavailable",
        )
        await run.send(equipment["googleRemote"], "remote.turn_off")

    def done() -> bool:
        """Wait for all power targets to confirm standby or off."""
        state = run.read(equipment.get("tv"))
        display = (
            not has_lg_tv
            or state in SLEEP
            or (
                sent
                and equipment.get("standbyOnDisconnect", False)
                and state == "unavailable"
            )
        )
        return (
            display
            and all(
                run.read(equipment[source_id]) in SLEEP
                for source_id in equipment["preferred"]
            )
            and run.read(equipment.get("cast")) not in STREAM
        )

    await run.wait(
        "Shutdown",
        done,
        "Players asleep" + (" and LG off" if has_lg_tv else ""),
        lambda: ", ".join(
            source_id + " " + run.read(equipment[source_id])
            for source_id in ("tv", "apple", "google", "cast")
            if source_id in equipment
        ),
        12,
    )
    if has_lg_tv and run.read(equipment["tv"]) == "unavailable":
        run.log("Standby inferred from configured disconnect policy")
        return False
    return True


async def start(run, equipment, item, destination: str, incoming: bool, check_game):
    """Wake the target if allowed and confirm the input before launching an app."""
    has_lg_tv = equipment["adapter"] == "lg"
    tv = equipment.get("tv")
    player = destination if destination in ("apple", "google") else None
    # Turning on a sleeping display can change its input. Check the reported input again after
    # wake-up before launching an app.
    cold = has_lg_tv and run.read(tv) not in AWAKE
    require(not has_lg_tv or run.read(tv) != "unknown", "TV unavailable")
    if has_lg_tv and run.read(tv) == "unavailable":
        require(not incoming and equipment.get("wakeWhenUnavailable"), "TV unavailable")
    run.stage = "Waking player and TV…" if has_lg_tv else "Waking player…"
    run.rt.changed()
    if not incoming and (cold or (player and run.read(equipment[player]) not in AWAKE)):
        require(
            has_lg_tv or equipment.get("wakePlayers"), "Wake the player manually first"
        )
        wake = player or equipment.get("wakeProxy", "manual")
        require(wake != "manual", "Wake the display manually")
        require(
            available(run.read, equipment[wake + "Remote"]), "Wake remote unavailable"
        )
        run.waking = wake
        if wake == "google":
            await run.send(equipment["googleRemote"], "remote.turn_on")
        else:
            await run.send(
                equipment["appleRemote"], "remote.send_command", command="wakeup"
            )

    def ready() -> bool:
        """Wait for display feedback before selecting an input."""
        if incoming:
            receivers.check(run)
        return (not has_lg_tv or run.read(tv) in AWAKE) and (
            not player or run.read(equipment[player]) in AWAKE
        )

    await run.wait(
        "Wake",
        ready,
        "Awake",
        lambda: " · ".join(
            run.read(equipment[source_id])
            for source_id in (["tv"] if has_lg_tv else [])
            + ([player] if player else [])
        ),
        22,
    )
    run.waking = None
    if has_lg_tv:
        run.stage = "Switching input…"
        run.rt.changed()
        if incoming:
            receivers.check(run)
        check_game()
        port = equipment["ports"][destination]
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
        require(
            available(run.read, equipment[player + "Remote"]),
            "Player remote unavailable",
        )
    if item in cat:
        require(
            destination
            in capabilities(equipment, cat, run.access, run.read)["destinations"].get(
                item, ()
            ),
            "The app route changed. Choose a player again.",
        )
        run.stage = "Opening app…"
        run.rt.changed()
        name, apple, google = cat[item]
        if destination == "apple":
            await run.send(
                equipment["apple"], "media_player.select_source", source=apple
            )
        else:
            await run.send(equipment["googleRemote"], "remote.turn_on", activity=google)
        run.log("App request accepted", name, "Playback not verified")
    elif item in ("cast", "airplay"):
        await run.send(
            equipment[destination + "Remote"],
            "remote.send_command",
            command=KEYS[destination]["home"],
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
    runtime, key = run.rt, run.room
    equipment = run.access.scene(key).get("av")
    require(
        equipment and run.access.allowed("activities", item), "Activity unavailable"
    )
    require(readable(run.access, equipment), "Player access required")
    destination = "off" if item == "off" else route(run, equipment, item, via)
    original = active(run, equipment)

    def check_origin() -> None:
        """Reject stale UI consent before queuing or touching equipment."""
        if expected_source is not None:
            require(
                source_key(run, equipment) == expected_source,
                "The active input changed. Review the action again.",
            )

    def check_game() -> None:
        """Require confirmation if a protected source appears while waking."""
        current = active(run, equipment)
        require(
            not equipment["inputs"].get(current, {}).get("protect")
            or destination == current
            or (confirm_game and current == original and not incoming),
            "Confirm before interrupting a game",
        )

    check_origin()
    check_game()
    writable = []
    if equipment["adapter"] == "lg":
        writable.append(equipment["tv"])
    if item == "off":
        writable.extend(
            equipment[source_id + "Remote"] for source_id in equipment["preferred"]
        )
    elif not incoming:
        if destination in KEYS:
            writable.append(equipment[destination + "Remote"])
        if destination == "apple" and item in runtime.config["catalog"]:
            writable.append(equipment["apple"])
    require(all(run.access.control(e) for e in writable), "Device permission missing")
    run.log("Route", item, destination)
    # Each room has a single current request. An older request may be waiting on hardware while
    # a newer choice arrives.
    prior = runtime.pending.get(key)
    if prior:
        require(not incoming, "Manual command in progress")
        require((prior[1], prior[2]) != (item, destination), "Already in progress")
        require(prior[1] != "off", "Power off in progress")
        prior[0].stale = True
    if hasattr(runtime, "launch_ids"):
        runtime.launch_ids.pop(key, None)
    runtime.requests.pop(key, None)
    runtime.pending[key] = (run, item, destination)
    runtime.changed()
    try:
        # Wait for this room’s previous hardware operation to leave the lock. Another room can
        # still operate its own equipment.
        async with runtime.locks[key]:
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
                                run.read(equipment[waking]) in AWAKE
                                and (
                                    equipment["adapter"] != "lg"
                                    or run.read(equipment["tv"]) in AWAKE
                                )
                            ),
                            "Ready for shutdown",
                            lambda: run.read(equipment[waking]),
                            22,
                        )
                    except TimeoutError:
                        run.log("Wake did not fully confirm")
                    check_game()
                verified = await shutdown(run, equipment)
                runtime.selected.pop(key, None)
                require(verified, "Power off unconfirmed. Check Devices.")
            else:
                try:
                    await start(run, equipment, item, destination, incoming, check_game)
                except (TimeoutError, HomeAssistantError) as ex:
                    if item in runtime.config["catalog"]:
                        run.log(
                            "Skipped app launch"
                            if str(ex).startswith(("Input confirmation", "Wake"))
                            else "Launch not confirmed · no further commands"
                        )
                    raise
                run.check()
                runtime.selected[key] = destination
                if getattr(run, "launch_id", None):
                    runtime.launch_ids[key] = run.launch_id
    finally:
        if runtime.pending.get(key, (None,))[0] is run:
            runtime.pending.pop(key)
            runtime.changed()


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
    key, command = run.room, data["command"]
    equipment = run.access.scene(key).get("av")
    require(
        equipment and key not in run.rt.pending,
        "Wait for the source to finish switching",
    )
    destination = data["player"]
    require(
        readable(run.access, equipment)
        and run.access.allowed("activities", destination)
    )
    require(
        active(run, equipment) == destination, "Input changed. Check the source first."
    )
    if destination == "live":
        require(
            run.access.control(equipment["tv"]) and available(run.read, equipment["tv"])
        )
        if command in ("channel_up", "channel_down"):
            await run.send(
                equipment["tv"],
                "media_player.media_next_track"
                if command == "channel_up"
                else "media_player.media_previous_track",
            )
            return
        number = data.get("number", "")
        require(
            command == "channel" and re.fullmatch(r"\d{1,4}([-.]\d{1,3})?", number),
            "Use a channel such as 2-1",
        )
        await run.send(
            equipment["tv"],
            "media_player.play_media",
            media_content_type="channel",
            media_content_id=number,
        )
    elif destination in KEYS:
        require(
            run.access.control(equipment[destination])
            and run.access.control(equipment[destination + "Remote"]),
            "Remote control unavailable",
        )
        require(run.read(equipment[destination]) in AWAKE, "Player is asleep")
        require(
            available(run.read, equipment[destination])
            and available(run.read, equipment[destination + "Remote"]),
            "Remote control unavailable",
        )
        if command == "keyboard":
            await keyboard(run, equipment, destination, data.get("text", ""))
        elif command == "switcher":
            require(destination == "apple", "Apple TV required")
            await run.send(
                equipment["appleRemote"],
                "remote.send_command",
                command="home",
                num_repeats=2,
                delay_secs=0.1,
            )
        elif command == "play":
            await run.send(equipment[destination], "media_player.media_play_pause")
        else:
            require(command in KEYS[destination], "Unknown key")
            await run.send(
                equipment[destination + "Remote"],
                "remote.send_command",
                command=KEYS[destination][command],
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
