"""Ensemble local integration. No dependency on a running dashboard."""

import asyncio
import logging
from collections import deque
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from time import monotonic, time_ns
from types import SimpleNamespace

from homeassistant.auth import EVENT_USER_REMOVED, EVENT_USER_UPDATED
from homeassistant.components import frontend, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import Context, callback
from homeassistant.exceptions import ConfigEntryNotReady, HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_call_later, async_track_state_change_event
from homeassistant.helpers.storage import Store

from . import (
    activity,
    equipment_commands,
    equipment_observation,
    equipment_view,
    gallery,
    lighting,
    migrations,
    occupancy,
    profile_api,
    receivers,
    registry,
    repairs,
    services,
    websocket,
)
from .const import DATA, DOMAIN, HISTORY_LIMIT, JS_URL, ROOT, UPDATED
from .contracts import Profile
from .execution_history import Run

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
_LOGGER = logging.getLogger(__name__)


async def async_setup(hass, config) -> bool:
    """Register the card asset and API handlers once for the lifetime of HA."""
    await hass.http.async_register_static_paths(
        [StaticPathConfig("/ensemble-assets", str(ROOT / "frontend"), False)]
    )
    hass.http.register_view(websocket.Background(hass))
    hass.http.register_view(gallery.Gallery(hass))
    hass.http.register_view(profile_api.ProfileView(hass))
    websocket_api.async_register_command(hass, activity.ws_activity)
    websocket_api.async_register_command(hass, equipment_commands.ws_equipment)
    websocket_api.async_register_command(hass, websocket.ws_snapshot)
    websocket_api.async_register_command(hass, websocket.ws_history)
    websocket_api.async_register_command(hass, websocket.ws_subscribe)
    websocket_api.async_register_command(hass, equipment_observation.ws_observation)
    services.register(hass)
    return True


def av_changed(before, after, config: Profile | None = None) -> bool:
    """Request a fresh snapshot when AV state can affect the available controls."""
    if (
        before is None
        or after is None
        or before.state != after.state
        or any(
            before.attributes.get(field) != after.attributes.get(field)
            for field in ("source", "app_id", "supported_features", "restored")
        )
    ):
        return True

    if (
        config
        and getattr(after, "entity_id", None) in config.get("equipment", {})
        and any(
            before.attributes.get(k) != after.attributes.get(k)
            for k in (
                "is_volume_muted",
                "volume_level",
                "media_title",
                "media_artist",
                "app_name",
                "media_channel",
            )
        )
    ):
        return True
    old = before.attributes.get("source_list")
    new = after.attributes.get("source_list")
    if old == new:
        return False

    # Stay conservative for other devices and unexpected source formats.
    if config is None or not any(
        scene.get("av", {}).get("apple") == after.entity_id
        for scene in config["scenes"].values()
    ):
        return True
    for sources in (old, new):
        if not isinstance(sources, (list, tuple)) or not all(
            isinstance(name, str) for name in sources
        ):
            return True

    # entertainment.capabilities uses exact membership of the Apple source
    # label. Order, duplicates and unlisted apps cannot change those choices.
    # Check the full active catalog so every user's allowed apps are covered.
    changed = set(old).symmetric_difference(new)
    return any(apple and apple in changed for _, apple, _ in config["catalog"].values())


class Runtime:
    """Hold resources for one loaded entry. Each successful reload starts a new revision."""

    def __init__(self, hass, entry) -> None:
        """Own all locks, timers and saved stores for this entry."""
        self.hass, self.entry = hass, entry
        # Each installed integration entry gets one Runtime. A deque with a maximum length drops
        # the oldest action when a new one arrives.
        self.history = deque(maxlen=HISTORY_LIMIT)
        self.running = set()
        self.started = monotonic()
        self.closed = False
        self.error = ""
        self.pending = {}
        self.previews = {}
        self.audio_busy: set[str] = set()
        self.launch_ids = {}
        self.requests = {}
        self.receiver_ready = set()
        self.selected = {}
        self.moods = {}
        self.contacts = {}
        self.devices = {}
        # Files serialize readers with swaps. Device commands only check the
        # writer lock, so an administrator inspecting a ZIP never stops playback.
        self.file_lock = asyncio.Lock()
        self.profile_lock = asyncio.Lock()
        self.backups = Path(hass.config.path(".storage", "ensemble_profiles"))
        self.lights = asyncio.Lock()
        self.dim_sessions = {}
        self.favorites_store = Store(hass, 1, "ensemble.favorites")
        self.favorites_lock = asyncio.Lock()
        self.equipment_busy = set()
        self.equipment_approvals = {}
        self.observations = {}
        self.equipment_activity = {}
        self.favorites = {}
        self.store = Store(hass, 1, "ensemble.contacts")
        self.cancel_track = None
        # Each value is a function that cancels scheduled work. Calling it stops that future
        # callback.
        self.timers = {}
        self.revision = ""
        self.panel = None

    @callback
    def remove_panel(self) -> None:
        """Only retire the sidebar panel this entry registered."""
        if (
            self.panel
            and self.hass.data[frontend.DATA_PANELS].get(DOMAIN) is self.panel
        ):
            frontend.async_remove_panel(self.hass, DOMAIN)
        self.panel = None

    @callback
    def refresh_panel(self) -> None:
        """Keep a running starter panel's audience in sync with imports and restores."""
        panel = self.panel
        if not panel or self.hass.data[frontend.DATA_PANELS].get(DOMAIN) is not panel:
            return
        starter = bool(self.config.get("starter"))
        if not starter and not self.config["navigation"].get(
            "sidebar", self.entry.data.get("starter_sidebar", False)
        ):
            self.remove_panel()
        elif panel.require_admin != starter:
            frontend.async_register_built_in_panel(
                self.hass,
                component_name=panel.component_name,
                frontend_url_path=DOMAIN,
                sidebar_title=panel.sidebar_title,
                sidebar_icon=panel.sidebar_icon,
                config=panel.config,
                require_admin=starter,
                update=True,
            )
            self.panel = self.hass.data[frontend.DATA_PANELS][DOMAIN]

    @callback
    def changed(self) -> None:
        """Combine bursts of device events into a single browser refresh signal."""
        if self.closed or "update" in self.timers:
            return

        @callback
        def emit(now) -> None:
            """Dispatch a single refresh for the current burst of events."""
            self.timers.pop("update", None)
            if not self.closed:
                self.hass.bus.async_fire(UPDATED)

        self.timers["update"] = async_call_later(self.hass, 0.12, emit)

    @callback
    def registry_changed(self, event) -> None:
        """Rebuild the inventory after area, label or device edits have settled."""
        equipment_observation.prune(self)
        if "registry" in self.timers:
            self.timers.pop("registry")()

        @callback
        def refresh(now) -> None:
            """Forget active moods when their targets move or lose their label."""
            self.timers.pop("registry", None)
            if self.closed:
                return
            previous = self.config.get("_group_members", {})
            if self.config.get("schema_version") == 3:
                # Rebind the watcher as well as the visible devices. Preserve
                # running commands, AV selection and unrelated mood snapshots.
                old = self.occupancy
                self.devices = registry.inventory(self.hass, self.config)
                self.occupancy = occupancy.Rooms(self.hass, self.config)
                self.occupancy.inherit(old)
                for area, group in old.groups.items():
                    if self.occupancy.groups.get(area) != group:
                        self.contacts.pop("@occupancy/" + area, None)
                self.contact_keys = {
                    i for ids in self.config["security"]["groups"].values() for i in ids
                }
                lights = {
                    i
                    for page in self.config["scenes"].values()
                    for i in page["lighting"]
                }
                watched = (
                    self.contact_keys
                    | self.signals.keys()
                    | lights
                    | self.config.get("_light_helpers", set())
                    | self.occupancy.owner.keys()
                    | self.av_keys
                )
                cancel = async_track_state_change_event(self.hass, watched, self.handle)
                self.cancel_track()
                self.cancel_track = cancel
                self.prune(self.config, self.contact_keys)
            else:
                self.devices = registry.inventory(self.hass, self.config)
            for key, scene in self.config["scenes"].items():
                if any(
                    e not in self.devices
                    or self.devices[e]["area"] != x["area"]
                    or previous.get(e) != self.config.get("_group_members", {}).get(e)
                    for e, x in scene["lighting"].items()
                ):
                    self.moods.pop(key, None)
            self.changed()

        self.timers["registry"] = async_call_later(self.hass, 0.4, refresh)

    def settle(self, key: str, context, delay: float) -> None:
        """Delay checking a preset until dimmers have finished their transitions."""
        # A scene ID can literally be "update" or "registry". A tuple keeps
        # its timer separate from those two string keys in the same dictionary.
        timer = ("mood", key)
        if timer in self.timers:
            self.timers.pop(timer)()

        @callback
        def check(now) -> None:
            """Wait until dimmers settle before interpreting a change as a manual edit."""
            self.timers.pop(timer, None)
            if not self.closed:
                lighting.reconcile(self, key, context)

        self.timers[timer] = async_call_later(self.hass, delay, check)

    @callback
    def handle(self, event) -> None:
        """Process contact, occupancy, lighting and receiver events on the HA event loop."""
        if self.closed:
            return
        event_data = event.data
        entity_id = event_data["entity_id"]
        old_state, new_state = event_data["old_state"], event_data["new_state"]
        if entity_id in self.av_keys and av_changed(old_state, new_state, self.config):
            if entity_id in self.config.get("equipment", {}):
                self.equipment_activity[entity_id] = (
                    self.equipment_activity.get(entity_id, 0) + 1
                )
            self.changed()
        if entity_id in self.signals and self.hass.is_running:
            room, action, ids = self.signals[entity_id]
            # Remember an observed start through a brief buffering phase only.
            buffered = entity_id in self.receiver_ready
            if ids and new_state and new_state.state == "buffering":
                if receivers.eligible(old_state):
                    self.receiver_ready.add(entity_id)
            else:
                self.receiver_ready.discard(entity_id)
            if room not in self.pending and receivers.edge(
                old_state, new_state, ids, buffered
            ):
                token = self.requests[room] = object()
                self.entry.async_create_background_task(
                    self.hass,
                    self.incoming(room, action, event.context, (entity_id, ids), token),
                    "Ensemble incoming session",
                )
        if entity_id in self.occupancy.owner:
            self.occupancy.update(self, entity_id, new_state)
        if entity_id.startswith("light."):
            # Helper members may change without a registry event.
            if entity_id in self.config.get("_light_helpers", ()) and (
                not old_state
                or not new_state
                or old_state.attributes.get("entity_id")
                != new_state.attributes.get("entity_id")
                or bool(old_state.attributes.get("restored"))
                != bool(new_state.attributes.get("restored"))
            ):
                self.registry_changed(event)
            for room, mood in self.moods.items():
                if entity_id in mood["expected"]:
                    self.settle(
                        room,
                        event.context,
                        max(0.4, mood["settle"] - monotonic() + 0.1),
                    )
            return
        if entity_id in self.contact_keys and (
            not old_state
            or not new_state
            or any(
                state.state not in ("on", "off") or state.attributes.get("restored")
                for state in (old_state, new_state)
            )
        ):
            if (
                entity_id in self.occupancy.direct
                and occupancy.reading(old_state) != "unknown"
            ):
                self.occupancy.uncertain.add(entity_id)
            if last := self.contacts.get(entity_id):
                last["uncertain"] = True
            if last or entity_id in self.occupancy.direct:
                self.changed()
            return
        if (
            not old_state
            or not new_state
            or {old_state.state, new_state.state} != {"on", "off"}
            or old_state.attributes.get("restored")
            or new_state.attributes.get("restored")
        ):
            return
        if entity_id in self.contact_keys:
            self.occupancy.uncertain.discard(entity_id)
            self.contacts[entity_id] = {
                "state": new_state.state,
                "time": new_state.last_changed.isoformat(),
            }
            if self.config.get("schema_version") != 3:
                self.store.async_delay_save(lambda: dict(self.contacts), 3)
            self.changed()

    async def incoming(
        self, room: str, activity: str, context, signal=None, token=None
    ) -> None:
        """Recheck the receiver signal after a delay before switching a display."""
        if signal:
            await asyncio.sleep(0.65)
            if (
                self.closed
                or self.requests.get(room) is not token
                or room in self.pending
                or not receivers.matches(self.hass.states.get(signal[0]), signal[1])
            ):
                return
        try:
            await services.call(
                self,
                "start_activity",
                {"room": room, "activity": activity},
                context,
                True,
                signal,
            )
        except HomeAssistantError as ex:
            _LOGGER.warning("Incoming session failed in %s · %s", room, ex)

    async def reload(self, run=None) -> None:
        """Validate off the event loop, then swap listeners and configuration together."""
        try:
            # Take the file lock first, just as profile imports do. Everyone acquires locks in
            # the same order so two operations can finish without waiting on each other forever.
            async with self.file_lock, self.profile_lock:
                registry.require(
                    not self.closed and not (self.running - ({run} if run else set())),
                    "Another action is still running. Retry after it finishes.",
                )
                config, backup = await self.hass.async_add_executor_job(
                    migrations.load, DATA, self.backups
                )
                publish, _ = self.prepare_activation(config, run)
                publish()
                if backup:
                    with Run(
                        self, None, Context(), "home", "profile", "migration"
                    ) as trace:
                        trace.log("Verified backup and upgraded YAML")
        except ValueError as ex:
            self.error = str(ex)
            repairs.invalid(self.hass, self.error)
            self.changed()
            raise

    def prepare_activation(
        self, config: Profile, run: Run | None
    ) -> tuple[Callable, Callable]:
        """Stage a revision without invalidating the current runtime.

        The new subscription is inert until publish. No IO, permission lookup
        or listener registration remains to do after the disk commit.
        """
        registry.require(
            not self.closed and not (self.running - ({run} if run else set())),
            "Another action is still running. Retry after it finishes.",
        )
        devices = registry.inventory(self.hass, config)
        contacts = {
            entity_id
            for group in config["security"]["groups"].values()
            for entity_id in group
        }
        lights = {
            entity_id
            for page in config["scenes"].values()
            for entity_id in page["lighting"]
        }
        signals = config["receiver_map"]
        av_keys = {
            value
            for page in config["scenes"].values()
            for value in page.get("av", {}).values()
            if isinstance(value, str) and value.startswith(("media_player.", "remote."))
        }
        av_keys.update(equipment_view.watched(config.get("equipment", {})))
        presence = occupancy.Rooms(self.hass, config)
        system = registry.Access(SimpleNamespace(config=config, hass=self.hass), None)
        locks = {key: asyncio.Lock() for key in config["scenes"]}
        revision = str(time_ns())
        watched = (
            contacts
            | signals.keys()
            | lights
            | config.get("_light_helpers", set())
            | presence.owner.keys()
            | av_keys
        )
        # An occupancy sensor can change while a profile is being saved. Remember the newest
        # report per sensor until the prepared listener takes over.
        buffered = {}

        @callback
        def route(event) -> None:
            # Old listeners continue servicing the current revision during IO.
            """Record occupancy changes until the prepared revision becomes active."""
            if self.revision == revision:
                self.handle(event)
            elif (entity_id := event.data["entity_id"]) in presence.owner:
                buffered[entity_id] = occupancy.reading(event.data["new_state"])

        cancel = async_track_state_change_event(self.hass, watched, route)

        @callback
        def publish() -> None:
            """Swap prepared references together in one event-loop turn."""
            for preview in list(self.previews.values()):
                preview.close(self.previews)
            old_cancel = self.cancel_track
            old_presence = getattr(self, "occupancy", None)
            presence.values.update(buffered)
            self.cancel_track = cancel
            self.contact_keys, self.signals, self.av_keys = contacts, signals, av_keys
            self.devices, self.config, self.system = devices, config, system
            self.occupancy, self.locks = presence, locks
            self.requests.clear()
            self.receiver_ready.clear()
            self.selected.clear()
            self.launch_ids.clear()
            self.moods.clear()
            self.dim_sessions.clear()
            self.error = ""
            self.revision = revision
            self.equipment_activity.clear()
            self.equipment_approvals.clear()

            # A failed cleanup must never turn a completed swap into a rollback.
            try:
                if old_cancel:
                    old_cancel()
                if old_presence:
                    presence.inherit(old_presence)
                    for area, old in old_presence.groups.items():
                        if presence.groups.get(area) != old:
                            self.contacts.pop("@occupancy/" + area, None)
                equipment_observation.prune(self)
                self.prune(config, contacts)
                repairs.invalid(self.hass)
                self.refresh_panel()
            except Exception:
                _LOGGER.exception("Profile activated but cleanup needs attention")
            self.changed()
            if run:
                run.log(
                    "Verified profile and backgrounds",
                    "Scenes",
                    str(len(config["scenes"])),
                )

        return publish, cancel

    def prune(self, config, keys) -> None:
        """Retain one active start per authorized source, never an unbounded event log."""
        cutoff = datetime.now(UTC) - timedelta(
            hours=config["security"]["max_age_hours"]
        )
        rooms = {"@occupancy/" + k for k in self.occupancy.groups}
        active = keys | rooms
        rooms.update(config["security"].get("groups", {}).get("occupancy", []))
        before = (len(self.contacts), len(self.favorites))
        self.contacts = {
            k: v
            for k, v in self.contacts.items()
            if k in active
            and (
                v["state"] == "on"
                or k in rooms
                or datetime.fromisoformat(v["time"]) >= cutoff
            )
        }
        if before[0] != len(self.contacts) and config.get("schema_version") != 3:
            self.store.async_delay_save(lambda: dict(self.contacts), 3)
        self.favorites = {
            k: v
            for k, v in self.favorites.items()
            if "live" in config["scenes"].get(k, {}).get("av", {}).get("ports", {})
            or "entertainment" in config["scenes"].get(k, {})
        }
        if before[1] != len(self.favorites):
            self.favorites_store.async_delay_save(lambda: dict(self.favorites), 3)

    @callback
    def expire(self, now) -> None:
        """Keep persistence bounded even if no one reopens a dashboard."""
        if not self.closed and not self.running:
            self.prune(self.config, self.contact_keys)

    async def stop(self) -> None:
        """Cancel subscriptions and persist only transitions and shared favorites."""
        # A shielded HTTP transaction may outlive the client. Join its commit
        # before closing subscriptions or persisting the final generation.
        async with self.file_lock, self.profile_lock:
            for preview in list(self.previews.values()):
                preview.close(self.previews)
            self.closed = True
            equipment_observation.prune(self, close=True)
        self.dim_sessions.clear()
        for run in self.running:
            run.stale = True
        if self.cancel_track:
            self.cancel_track()
        for callback_fn in self.timers.values():
            callback_fn()
        self.prune(self.config, self.contact_keys)
        if self.config.get("schema_version") != 3:
            await self.store.async_save(self.contacts)
        await self.favorites_store.async_save(self.favorites)


async def async_setup_entry(hass, entry) -> bool:
    """Seed a new profile once, restore saved state and attach the frontend."""
    runtime = Runtime(hass, entry)
    runtime.favorites = await runtime.favorites_store.async_load() or {}

    try:
        await hass.async_add_executor_job(profile_api.initialize, DATA)
        await runtime.reload()
        # Only indexed installations still need the legacy last-change store.
        if runtime.config.get("schema_version") != 3:
            runtime.contacts = {
                **(await runtime.store.async_load() or {}),
                **runtime.contacts,
            }
            runtime.prune(runtime.config, runtime.contact_keys)
    except (OSError, ValueError) as ex:
        repairs.invalid(hass, str(ex))
        raise ConfigEntryNotReady(str(ex)) from ex
    hass.data[DOMAIN] = runtime
    entry.runtime_data = runtime
    for kind in ("entity", "device", "area", "label", "floor"):
        entry.async_on_unload(
            hass.bus.async_listen(kind + "_registry_updated", runtime.registry_changed)
        )

    @callback
    def issues_changed(event) -> None:
        """Refresh subscribed clients when repairs or access change."""
        equipment_observation.prune(runtime)
        runtime.changed()

    for event_name in (
        "repairs_issue_registry_updated",
        EVENT_USER_UPDATED,
        EVENT_USER_REMOVED,
    ):
        entry.async_on_unload(hass.bus.async_listen(event_name, issues_changed))
    from homeassistant.helpers.event import async_track_time_interval

    entry.async_on_unload(
        async_track_time_interval(hass, runtime.expire, timedelta(hours=1))
    )
    # Keep the installation's initial entry point across profile replacements.
    # This is local HA state. Never rewrite a profile or add a second route to
    # an existing dashboard by default. Explicit profile settings take priority.
    starter = bool(runtime.config.get("starter"))
    if "starter_sidebar" not in entry.data:
        hass.config_entries.async_update_entry(
            entry, data={**entry.data, "starter_sidebar": starter}
        )
    enabled = runtime.config["navigation"].get("sidebar", entry.data["starter_sidebar"])
    if (starter or enabled) and not frontend.async_panel_exists(hass, DOMAIN):
        from homeassistant.components.panel_custom import async_register_panel

        await async_register_panel(
            hass,
            "ensemble",
            "ensemble-home",
            sidebar_title="Ensemble",
            sidebar_icon="mdi:hexagon-multiple",
            module_url=JS_URL,
            require_admin=starter,
        )
        runtime.panel = hass.data[frontend.DATA_PANELS][DOMAIN]
        entry.async_on_unload(runtime.remove_panel)
    frontend.add_extra_js_url(hass, JS_URL)
    return True


async def async_unload_entry(hass, entry) -> bool:
    """Detach the browser resource and stop pending work for this entry."""
    runtime = hass.data.pop(DOMAIN)
    frontend.remove_extra_js_url(hass, JS_URL)
    await runtime.stop()
    hass.bus.async_fire(UPDATED)
    return True


async def async_remove_entry(hass, entry) -> None:
    """An intentional removal resets HA storage. Leave all user files untouched."""
    for key in ("contacts", "favorites"):
        await Store(hass, 1, "ensemble." + key).async_remove()
    repairs.invalid(hass)
