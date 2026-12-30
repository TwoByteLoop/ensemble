"""Short-lived administrator previews, isolated from the installed dashboard."""

import asyncio
import base64
import json
import secrets
import tempfile
from collections import deque
from copy import copy
from pathlib import Path

import probatio as v
from homeassistant.core import Context

from . import migrations, registry, services, studio, websocket
from . import profile_files as files
from .const import DATA, DOMAIN

COMMANDS = {
    "set_lighting",
    "start_activity",
    "equipment",
    "remote",
    "power_off",
    "audio",
}


def prepare(payload, scan, page):
    """Compile through the normal review path without activating or keeping a profile."""
    archive, _, _ = studio.build(DATA, payload, scan)
    tree = files.unpack(archive)
    with tempfile.TemporaryDirectory(prefix="ensemble-preview-") as temp:
        folder = Path(temp) / "userdata"
        files.write_tree(folder, tree)
        config = migrations.prepare(folder)
    if page not in config["scenes"]:
        raise ValueError("Select a scene to preview.")
    filename = config["scenes"][page]["background"]
    image = base64.b64encode(tree["backgrounds/" + filename]).decode()
    return config, image


class Preview:
    """Borrow the HA connection and command locks. Never publish a draft or start listeners."""

    def __init__(self, runtime, user, config):
        self.owner = user.id
        self.live = False
        self.token = secrets.token_urlsafe(24)
        draft = self.view = copy(runtime)
        draft.config = config
        draft.system = registry.Access(draft, None)
        draft.devices = registry.inventory(runtime.hass, config)
        draft.locks = {
            key: runtime.locks.get(key, asyncio.Lock()) for key in config["scenes"]
        }
        draft.selected = dict(runtime.selected)
        draft.moods = dict(runtime.moods)
        draft.timers = {}
        draft.requests = {}
        draft.launch_ids = {}
        draft.pending = {}
        draft.dim_sessions = {}
        draft.receiver_ready = set()
        draft.equipment_approvals = {}
        draft.history = deque(maxlen=runtime.history.maxlen)
        draft.changed = lambda: None
        self.timer = None

    def set_live(self, enabled):
        """Revoke the current command context, including sends waiting for a lock."""
        if self.live and not enabled:
            # Every delayed send checks its own runtime. Keep the old one closed
            # even if the administrator immediately enables controls again.
            self.view.closed = True
            self.view = copy(self.view)
            self.view.closed = False
            self.view.equipment_approvals = {}
        self.live = enabled

    def renew(self, sessions):
        """Remove abandoned tabs even when the browser never sent a close request."""
        if self.timer:
            self.timer.cancel()
        self.timer = asyncio.get_running_loop().call_later(900, self.close, sessions)

    def close(self, sessions):
        self.live = False
        self.view.closed = True
        if self.timer:
            self.timer.cancel()
        for cancel in self.view.timers.values():
            cancel()
        sessions.pop(self.token, None)

    def snapshot(self, user):
        return websocket.snapshot(self.view, registry.Access(self.view, user))


async def handle(runtime, user, payload):
    """Authorize every refresh and command again, including after an account change."""
    try:
        args = json.loads(payload)
        if not isinstance(args, dict):
            raise TypeError
        op = args["action"]
    except (TypeError, KeyError, ValueError, RecursionError) as err:
        raise ValueError("Invalid preview request.") from err
    sessions = runtime.previews
    hass = runtime.hass

    def check():
        registry.require(
            user.is_active
            and user.is_admin
            and not runtime.closed
            and hass.data.get(DOMAIN) is runtime
            and not runtime.profile_lock.locked(),
            "Administrator access required.",
        )

    check()
    if op == "open":
        page = args.get("page")
        if not isinstance(page, str) or not isinstance(args.get("scenes"), dict):
            raise ValueError("Choose a draft scene first.")
        async with runtime.file_lock:
            check()
            scan = studio.inventory(runtime, user)
            config, image = await hass.async_add_executor_job(
                prepare, payload, scan, page
            )
            check()
            if runtime.revision != scan["revision"]:
                raise ValueError("Your profile changed. Reopen Compose.")
            view = Preview(runtime, user, config)
            result = view.snapshot(user)
            if page not in result["pages"]:
                raise ValueError("Scene unavailable.")
            own = [s for s in sessions.values() if s.owner == user.id]
            if len(own) >= 4:
                own[0].close(sessions)
            sessions[view.token] = view
            view.renew(sessions)
            return {"token": view.token, "snapshot": result, "image": image}
    token = args.get("token")
    view = sessions.get(token) if isinstance(token, str) else None
    if not view or view.owner != user.id or view.view.revision != runtime.revision:
        raise ValueError("Preview expired. Reopen Preview from your scene.")
    view.renew(sessions)
    if op == "close":
        view.close(sessions)
    elif op == "live" and isinstance(args.get("enabled"), bool):
        view.set_live(args["enabled"])
    elif op == "refresh":
        view.view.devices = registry.inventory(hass, view.view.config)
        return {"snapshot": view.snapshot(user)}
    elif op == "command":
        action = args.get("service")
        if not view.live or not isinstance(action, str) or action not in COMMANDS:
            raise ValueError("Enable Live Controls to operate a device.")
        try:
            data = v.Schema(services.SCHEMAS[action])(args.get("data"))
        except (TypeError, ValueError, v.Invalid) as exc:
            raise ValueError("Invalid scene control.") from exc
        if data.get("operation") == "studio_test":
            raise ValueError("Choose a preview control.")
        await services.call(view.view, action, data, Context(user_id=user.id))
    else:
        raise ValueError("Unknown preview action.")
    return {"ok": True}
