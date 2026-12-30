"""User-initiated, permission-filtered launches using reviewed physical connections.

A live test takes the same path as a saved shortcut. Only the administrator may
submit a draft, and it cannot replace any part of the active profile.
"""

import hashlib
import json
import secrets
from time import monotonic

import probatio as v
from homeassistant.components import websocket_api
from homeassistant.components.media_player.const import (
    MediaPlayerEntityFeature as Feature,
)
from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError

from . import audio_systems, entertainment, equipment, studio
from . import equipment_view as view
from . import profile_files as files
from .const import DATA, DOMAIN
from .execution_history import Run
from .registry import Access, require

ACTIONS = (
    "list",
    "app",
    "source",
    "music",
    "channel",
    "key",
    "volume",
    "mute",
    "play",
    "pause",
    "stop",
)
PLAYBACK = {"play": Feature.PLAY, "pause": Feature.PAUSE, "stop": Feature.STOP}
CHANGED = "The active source changed. Check what is playing and try again."
MISSING = "This connection is unavailable. Review the equipment in Home Studio."
UNSUPPORTED = "The device does not support this control. Review Customize Controls."


def fingerprint(data):
    return hashlib.sha256(
        json.dumps(data, sort_keys=True, allow_nan=False, default=str).encode()
    ).hexdigest()


def authorize(runtime, user, msg, observed, message):
    """A single-use prompt belongs to one user, request, profile and observed activity."""
    now = monotonic()
    task = fingerprint(
        [
            runtime.revision,
            {k: v for k, v in msg.items() if k not in ("id", "type", "approved")},
            observed,
        ]
    )
    tokens = runtime.equipment_approvals
    if "approved" in msg:
        prior = tokens.pop(user.id, None)
        require(
            prior
            and prior[0] >= now
            and prior[1] == msg["approved"]
            and prior[2] == task,
            CHANGED,
        )
    elif message:
        token = secrets.token_urlsafe(24)
        tokens[user.id] = (now + 45, token, task)
        return {"status": "confirm", "approved": token, "message": message}
    return None


def digest():
    return files.digest(files.snapshot(DATA))


async def configuration(runtime, user, msg):
    """Check profile identity and the administrator's registry snapshot for tests."""
    access = Access(runtime, user)
    page = msg["page"]
    table = runtime.config.get("equipment", {})
    if "test" not in msg:
        require(page in access.pages and page in runtime.config["scenes"])
        record = runtime.config["scenes"][page].get("entertainment", {})
        return access, table, record
    require(access.admin and user.is_active and msg["action"] != "list")
    proposal = msg["test"]
    require(set(proposal) == {"revision", "digest", "equipment", "entertainment"})
    async with runtime.file_lock:
        current = await runtime.hass.async_add_executor_job(digest)
        require(
            proposal["revision"] == runtime.revision
            and current == proposal["digest"]
            and user.is_admin
            and user.is_active
            and not runtime.closed,
            "The profile changed. Reopen Home Studio.",
        )
        scan = studio.inventory(runtime, user)
        table = equipment.updated(
            proposal["equipment"], table, scan, runtime.config.get("audio_systems", {})
        )
        record = equipment.scene(proposal["entertainment"])
        return Access(runtime, user), table, record


class Session(Run):
    """Recheck live access and guard against a changed source between commands."""

    def __init__(self, runtime, access, msg, table, ref, system):
        super().__init__(
            runtime,
            access,
            Context(user_id=access.user.id),
            msg["page"],
            "equipment",
            msg["action"],
        )
        self.msg = msg
        self.table = table
        self.ref = ref
        self.system = system
        self.root = ref["id"]
        self.source = self.root
        self.row = table[self.root]
        self.guard = {}
        self.held = set()
        self.revision = runtime.revision

    def device(self, eid):
        require(view.allowed(self.access, self.table, eid), MISSING)
        state = self.hass.states.get(eid)
        require(view.online(state, eid), MISSING)
        return state

    def observe(self, eid):
        state = self.device(eid)
        return (
            state.state,
            *(
                state.attributes.get(k)
                for k in (
                    "source",
                    "app_id",
                    "app_name",
                    "media_content_id",
                    "media_title",
                    "media_channel",
                )
            ),
            getattr(self.rt, "equipment_activity", {}).get(eid, 0),
        )

    def check(self):
        super().check()
        require(
            self.revision == self.rt.revision
            and self.access.user.is_active
            and (
                not {"test", "preview"}.intersection(self.msg)
                or self.access.user.is_admin
            ),
            CHANGED,
        )
        for eid, value in self.guard.items():
            require(value == self.observe(eid), CHANGED)

    async def send(self, entity_id, action, **args):
        self.device(entity_id)
        await super().send(entity_id, action, **args)

    def reserve(self, devices):
        require(
            not (devices & (self.rt.equipment_busy | self.rt.audio_busy)),
            "This equipment is busy. Try again in a moment.",
        )
        self.rt.equipment_busy.update(devices)
        self.held.update(devices)

    def __exit__(self, *args):
        self.rt.equipment_busy.difference_update(self.held)
        super().__exit__(*args)

    def result(self):
        keys = view.available_keys(
            self.access,
            self.table,
            self.source,
            self.source == self.root and self.system["live"],
        )
        return {
            "status": "ok",
            "source": self.source,
            "keys": keys,
            "volume": self.system["volume"],
        }

    async def volume(self, action, value):
        _, target, maps = view.audio(self.ref, self.table, self.access)
        step = "mute" if action == "mute" else "set" if type(value) is int else value
        require(
            step in ("mute", "up", "down", "set")
            and (step != "mute" or action == "mute"),
            UNSUPPORTED,
        )
        if step == "set":
            require(type(value) is int and 0 <= value <= 100, UNSUPPORTED)
        route = maps.get(step)
        target = route["target"] if route else target
        require(target, UNSUPPORTED)
        state = self.device(target)
        self.reserve({target, self.root})
        consent = authorize(
            self.rt,
            self.access.user,
            self.msg,
            [
                self.observe(self.root),
                self.observe(target),
                state.attributes.get("volume_level"),
                state.attributes.get("is_volume_muted"),
            ],
            "This will adjust the volume or mute setting on your equipment."
            if "test" in self.msg
            else "",
        )
        if consent:
            return consent
        await audio_systems.send(self, step, route or {"target": target}, value)
        return self.result()

    async def control(self, action, value):
        current = self.system["current"]
        self.source = self.msg.get("source") or current or self.root
        require(
            self.source == self.root
            or any(s["id"] == self.source for s in self.system["sources"]),
            MISSING,
        )
        require(
            self.source == current or ("test" in self.msg and self.source == self.root),
            CHANGED,
        )
        require(self.device(self.source).state in entertainment.AWAKE, MISSING)
        if action in PLAYBACK:
            value = action
        require(
            value in equipment.KEYS and value != "wake" or value == "stop", UNSUPPORTED
        )
        channels = value in ("channel_up", "channel_down")
        if channels:
            require(self.source == self.root and self.system["live"], UNSUPPORTED)
            if self.system["favoritesOnly"]:
                lineup = [
                    c["number"] for c in self.system["channels"] if c["available"]
                ]
                require(lineup, "Select at least one available favorite.")
                station = str(self.read(self.root, "media_channel"))
                offset = 1 if value == "channel_up" else -1
                index = (
                    (lineup.index(station) + offset) % len(lineup)
                    if station in lineup
                    else 0
                )
                return await self.launch("channel", lineup[index])
        route = view.remote_keys(self.access, self.table, self.source).get(value)
        self.reserve({self.source, self.root, *([route["target"]] if route else [])})
        if route and "button" in route:
            await self.send(self.source, "webostv.button", button=route["button"])
        elif route:
            await audio_systems.send(self, value, route)
        else:
            if channels:
                value = "next_track" if value == "channel_up" else "previous_track"
            flag = {
                **PLAYBACK,
                "next_track": Feature.NEXT_TRACK,
                "previous_track": Feature.PREVIOUS_TRACK,
            }.get(value)
            require(
                flag and view.supported(self.device(self.source), flag), UNSUPPORTED
            )
            await self.send(self.source, "media_player.media_" + value)
        return self.result()

    def plan(self, action, value):
        """Resolve a shortcut only through the authorized scene, never a client route."""
        system = self.system
        ports = []
        item = None
        if action == "app":
            require(
                any(app["id"] == value and app["available"] for app in system["apps"]),
                MISSING,
            )
            self.source, item = equipment.resolve(self.ref, self.table, value)
            require(item and self.source, MISSING)
        elif action == "channel":
            require(system["live"], UNSUPPORTED)
            # A fixed starting station can be outside the starred list.
            # Only the empty Watch TV action may resolve it this way.
            if value:
                require(
                    any(
                        c["number"] == value and c["available"]
                        for c in system["channels"]
                    ),
                    MISSING,
                )
            else:
                value = system["startChannel"]
            if value:
                item = next(
                    (c for c in self.row.get("channels", []) if c["number"] == value),
                    None,
                )
                require(
                    item
                    and (
                        item["method"] != "script"
                        or view.allowed(self.access, self.table, item["value"])
                    ),
                    MISSING,
                )
            if self.row.get("tuner"):
                ports.append((self.root, self.row["tuner"]))
            require(ports or item, "Choose a tuner input or channel first.")
        elif action == "music":
            require(
                value in system["music"] and self.access.allowed("activities", "audio"),
                MISSING,
            )
            if value.startswith("media_player."):
                self.source = value
            else:
                ports.append((self.root, value))
        else:
            require(action == "source", UNSUPPORTED)
            self.source = value
        if self.source != self.root:
            require(
                any(
                    s["id"] == self.source and s["available"] for s in system["sources"]
                ),
                MISSING,
            )
            ports.extend(reversed(equipment.path(self.table, self.source, self.root)))
        elif action == "source":
            require(self.row["kind"] in equipment.AUDIO, UNSUPPORTED)
        output = system["output"]
        require(
            not self.row.get("output") or self.row["output"] == "none" or output,
            MISSING,
        )
        if (
            output
            and output != self.root
            and output not in dict(ports)
            and self.row.get("returnInput")
        ):
            ports.append((output, self.row["returnInput"]))
        return ports, item

    def validate_input(self, eid, label):
        state = self.device(eid)
        return view.supported(state, Feature.SELECT_SOURCE) and label in (
            state.attributes.get("source_list") or []
        )

    def validate_shortcut(self, item):
        target = self.source
        method = item["method"]
        value = item.get("value") or item.get("number")
        if method == "script":
            self.device(value)
        elif method == "source":
            require(
                self.validate_input(target, value),
                "This source is no longer offered by the device.",
            )
        elif method == "activity" or (
            method == "deep_link"
            and view.platform(self.access, target) == "androidtv_remote"
        ):
            self.device(self.table[target].get("remote"))
        elif method == "keys":
            remote = self.table[target].get("remote")
            self.device(remote)
            require(
                view.platform(self.access, remote) == "samsungtv" and value.isdigit(),
                UNSUPPORTED,
            )
        else:
            if (
                method == "channel"
                and view.platform(self.access, target) == "samsungtv"
            ):
                require(value.isdigit(), UNSUPPORTED)
            require(
                view.supported(self.device(target), Feature.PLAY_MEDIA), UNSUPPORTED
            )

    async def shortcut(self, item):
        self.validate_shortcut(item)
        target = self.source
        remote = self.table[target].get("remote")
        method = item["method"]
        value = item.get("value") or item.get("number")
        self.guard.pop(target, None)
        if method == "script":
            await self.send(value, "script.turn_on")
        elif method == "source":
            await self.send(target, "media_player.select_source", source=value)
        elif method == "activity" or (
            method == "deep_link"
            and view.platform(self.access, target) == "androidtv_remote"
        ):
            await self.send(remote, "remote.turn_on", activity=value)
        elif method == "keys":
            await self.send(
                remote,
                "remote.send_command",
                command=["KEY_" + v for v in value] + ["KEY_ENTER"],
            )
        else:
            await self.send(
                target,
                "media_player.play_media",
                media_content_type="channel" if method == "channel" else "app",
                media_content_id=value,
            )

    async def wake(self, eid, expected):
        self.check()
        self.guard.pop(eid)
        wake = view.remote_keys(self.access, self.table, eid).get("wake")
        if wake:
            await audio_systems.send(self, "wake", wake)
        else:
            await self.send(eid, "media_player.turn_on")
        await self.wait(
            "Power",
            lambda: self.device(eid).state in entertainment.AWAKE,
            "awake",
            lambda: (
                "awake" if self.device(eid).state in entertainment.AWAKE else "waiting"
            ),
            12,
        )
        state = self.device(eid)
        require(
            state.state not in entertainment.STREAM
            and (
                not state.attributes.get("source")
                or state.attributes.get("source") == expected
            ),
            CHANGED,
        )
        self.guard[eid] = self.observe(eid)

    async def select(self, eid, label):
        self.check()
        if self.read(eid, "source") == label:
            return
        require(self.validate_input(eid, label), "The configured input is unavailable.")
        self.guard.pop(eid)
        await self.send(eid, "media_player.select_source", source=label)
        await self.wait(
            "Input",
            lambda: self.read(eid, "source") == label,
            "selected",
            lambda: "selected" if self.read(eid, "source") == label else "waiting",
            7,
        )
        self.guard[eid] = self.observe(eid)

    async def launch(self, action, value):
        ports, item = self.plan(action, value)
        if action == "channel" and not value:
            value = self.system["startChannel"]
        output = self.system["output"]
        devices = list(
            dict.fromkeys(
                [
                    self.root,
                    *(eid for eid, _ in ports),
                    self.source,
                    *([output] if output else []),
                ]
            )
        )
        self.reserve(set(devices))
        awake = []
        for eid in devices:
            state = self.device(eid)
            self.guard[eid] = self.observe(eid)
            if state.state not in entertainment.AWAKE:
                require(
                    state.state in entertainment.SLEEP
                    and (
                        view.remote_keys(self.access, self.table, eid).get("wake")
                        or (
                            self.table.get(eid, {}).get("wake") == "direct"
                            and view.supported(state, Feature.TURN_ON)
                        )
                    ),
                    "Turn on your equipment first or review power controls.",
                )
                awake.append(eid)
        switches = [
            (eid, label)
            for eid, label in ports
            if eid in awake or self.read(eid, "source") != label
        ]
        for eid, label in switches:
            require(
                eid in awake or self.validate_input(eid, label),
                "The configured input is unavailable.",
            )
        if item:
            reported = self.device(self.source).attributes
            if self.source not in awake and (
                (
                    action == "channel"
                    and str(reported.get("media_channel")) == value
                    and not switches
                )
                or (
                    action == "app"
                    and item["method"] != "script"
                    and item["value"]
                    in (
                        reported.get("source"),
                        reported.get("app_id"),
                        reported.get("app_name"),
                    )
                )
            ):
                item = None
            elif self.source not in awake:
                self.validate_shortcut(item)
        if not (awake or switches or item):
            return self.result()
        prompt = ""
        if "test" in self.msg:
            prompt = "This test may wake devices, change inputs or interrupt playback."
        elif not (
            action == "channel"
            and not switches
            and self.system["current"] == self.root
            and self.read(self.root, "media_channel") is not None
        ) and any(
            eid not in awake
            and (
                obs[0] in entertainment.STREAM
                or (eid in dict(switches) and (obs[1] or obs[0] == "on"))
                or (
                    eid == self.root
                    and not self.system["current"]
                    and (obs[0] == "on" or obs[1])
                )
            )
            for eid, obs in self.guard.items()
        ):
            prompt = "This could interrupt an active input or playback. Continue with this system?"
        consent = authorize(self.rt, self.access.user, self.msg, self.guard, prompt)
        if consent:
            return consent
        for eid in awake:
            await self.wake(eid, dict(ports).get(eid))
        for eid, label in switches:
            await self.select(eid, label)
        self.check()
        if item:
            await self.shortcut(item)
        self.check()
        return self.result()

    async def perform(self):
        action = self.msg["action"]
        value = self.msg.get("value", "")
        if action in ("volume", "mute"):
            return await self.volume(action, value)
        require(isinstance(value, str) and len(value) <= 512, UNSUPPORTED)
        if action in PLAYBACK or action == "key":
            return await self.control(action, value)
        return await self.launch(action, value)


async def execute(runtime, user, msg):
    require(runtime and not runtime.closed and user and user.is_active)
    if "preview" in msg:
        preview = runtime.previews.get(msg["preview"])
        require(
            "test" not in msg
            and user.is_admin
            and preview
            and preview.owner == user.id
            and not preview.view.closed
            and runtime.revision == preview.view.revision,
            "Preview expired. Reopen Preview from your scene.",
        )
        require(
            preview.live or msg["action"] == "list",
            "Enable Live Controls to operate a device.",
        )
        runtime = preview.view
    access, table, record = await configuration(runtime, user, msg)
    if msg["action"] == "list":
        return view.listing(access, record, table)
    require(
        access.controls and not runtime.profile_lock.locked(),
        "Profile is busy or access has changed.",
    )
    ref = next(
        (r for r in record.get("systems", []) if r["id"] == msg.get("system")), None
    )
    require(ref, MISSING)
    system = view.projected(access, ref, table)
    require(system, MISSING)
    with Session(runtime, access, msg, table, ref, system) as session:
        return await session.perform()


@websocket_api.websocket_command(
    {
        v.Required("type"): "ensemble/equipment",
        v.Required("page"): v.Match(r"^[a-z][a-z0-9_]{0,62}$"),
        v.Required("action"): v.In(ACTIONS),
        v.Optional("system"): str,
        v.Optional("value"): v.Any(str, int),
        v.Optional("source"): str,
        v.Optional("approved"): str,
        v.Optional("test"): dict,
        v.Optional("preview"): str,
    }
)
@websocket_api.async_response
async def ws_equipment(hass, connection, msg):
    """Never echo malformed profiles or HA service arguments to the client."""
    try:
        result = await execute(hass.data.get(DOMAIN), connection.user, msg)
    except (HomeAssistantError, TimeoutError) as exc:
        connection.send_error(msg["id"], "equipment_error", str(exc))
    except (KeyError, ValueError, TypeError, RecursionError, OSError):
        connection.send_error(msg["id"], "invalid_equipment", MISSING)
    else:
        connection.send_result(msg["id"], result)
