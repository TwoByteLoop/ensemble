"""Short-lived, opt-in observation of one source and destination. No history writes."""

import asyncio
from time import monotonic

import probatio as v
from homeassistant.components import websocket_api
from homeassistant.core import callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event

from . import equipment, equipment_discovery, equipment_view
from .const import DOMAIN
from .registry import Access, require

TTL = 1800
MAX_WATCHES = 24
EMPTY = {"active": False, "suggestion": "", "ttl": 0}


def pair(runtime, user, source, target):
    """Guard callback and read paths too. A replacement cannot inherit a suggestion."""
    if not user.is_active or not user.is_admin or runtime.closed:
        return None
    access = Access(runtime, user)
    gear = runtime.config.get("equipment", {})
    if not all(equipment_view.allowed(access, gear, k) for k in (source, target)):
        return None
    registry = er.async_get(runtime.hass)
    return tuple(equipment.identity(registry.async_get(k)) for k in (source, target))


def input_label(state):
    """Never match a generic HDMI selector, app, tuner or inactive display."""
    if not state or state.state in ("off", "standby", "unknown", "unavailable"):
        return ""
    label = state.attributes.get("source")
    if (
        not equipment.text(label)
        or label.casefold() in equipment_discovery.TUNER
        or label.strip().casefold() in {"hdmi", "usb", "unknown", "av", "tv"}
        or label not in (state.attributes.get("source_list") or [])
        or state.attributes.get("media_content_type") == "channel"
    ):
        return ""
    return label


class Observation:
    """Retain transition times and one candidate port, never titles or playback history."""

    def __init__(self, runtime, user, source, target, identity):
        self.runtime = runtime
        self.user = user
        self.source = source
        self.target = target
        self.identity = identity
        self.key = (user.id, source, target)
        self.expire = monotonic() + TTL
        self.started = self.changed = 0
        self.suggestion = ""
        self.cancel = async_track_state_change_event(
            runtime.hass, [source, target], self.event
        )
        self.timer = asyncio.get_running_loop().call_later(TTL, self.stop)
        runtime.observations[self.key] = self

    def stop(self):
        self.timer.cancel()
        self.runtime.observations.pop(self.key, None)
        if self.cancel:
            self.cancel()
            self.cancel = None

    def valid(self):
        gear = self.runtime.config.get("equipment", {})
        saved = gear.get(self.source, {})
        return (
            self.expire > monotonic()
            and not (saved.get("to") == self.target and saved.get("input"))
            and self.identity == pair(self.runtime, self.user, self.source, self.target)
        )

    @callback
    def event(self, event):
        if not self.cancel:
            return
        if not self.valid():
            self.stop()
            return
        state = self.runtime.hass.states.get
        player = state(self.source)
        dest = state(self.target)
        before = event.data.get("old_state")
        now = monotonic()
        label = input_label(dest)
        if event.data["entity_id"] == self.source:
            if not player or player.state != "playing":
                self.started = 0
            elif before and before.state in {"off", "standby", "paused", "idle", "on"}:
                self.started = now
        elif label != input_label(before):
            self.changed = now if label and before else 0
        if (
            not label
            or not player
            or player.state != "playing"
            or not self.started
            or not self.changed
        ):
            return
        if max(now - self.started, now - self.changed) > 45:
            return
        if dest.attributes.get("app_id") and not equipment_discovery.INPUT.match(label):
            return
        if any(
            k != self.source
            and row.get("to") == self.target
            and equipment.port_key(row.get("input", "")) == equipment.port_key(label)
            for k, row in self.runtime.config.get("equipment", {}).items()
        ):
            return
        self.suggestion = label
        self.cancel()
        self.cancel = None

    def result(self):
        if not self.valid():
            self.stop()
            return EMPTY
        return {
            "active": bool(self.cancel),
            "suggestion": self.suggestion,
            "ttl": max(0, int(self.expire - monotonic())),
        }


def prune(runtime, *, close=False):
    for watch in list(getattr(runtime, "observations", {}).values()):
        if close or not watch.valid():
            watch.stop()


def operation(runtime, user, msg):
    require(
        runtime and not runtime.closed and user and user.is_active and user.is_admin
    )
    source, target = msg["source"], msg["target"]
    require(
        source != target
        and all(equipment.matches(equipment.MEDIA, k) for k in (source, target))
    )
    existing = runtime.observations.get((user.id, source, target))
    if existing and msg["action"] == "read":
        return existing.result()
    if existing:
        existing.stop()
    if msg["action"] == "start":
        identity = pair(runtime, user, source, target)
        require(
            identity and len(runtime.observations) < MAX_WATCHES,
            "Check device access or finish an existing observation first.",
        )
        return Observation(runtime, user, source, target, identity).result()
    return EMPTY


@websocket_api.websocket_command(
    {
        v.Required("type"): "ensemble/observation",
        v.Required("action"): v.In(("start", "stop", "read")),
        v.Required("source"): str,
        v.Required("target"): str,
    }
)
@callback
def ws_observation(hass, connection, msg):
    """Only its owner can start, stop or inspect a pair."""
    try:
        result = operation(hass.data.get(DOMAIN), connection.user, msg)
    except HomeAssistantError as exc:
        connection.send_error(msg["id"], "observation_error", str(exc))
    else:
        connection.send_result(msg["id"], result)
