"""Authenticated profile review, export and rollback. No public static profile routes."""

import asyncio
import hashlib
import json
import logging
import shutil
import tempfile
from contextlib import AsyncExitStack
from pathlib import Path

from aiohttp import web
from homeassistant.components.http import KEY_HASS_USER, HomeAssistantView
from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError

from . import (
    audio_systems,
    migrations,
    rehearsal,
    scene_discovery,
    scene_preview,
    schema,
    studio,
)
from . import profile_files as files
from .const import DATA, DOMAIN, SCHEMA_VERSION
from .execution_history import Run

_LOGGER = logging.getLogger(__name__)

HEADERS = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}


def previous(root: Path) -> Path:
    """Keep the prior tree on the same filesystem for atomic directory renames."""
    return root.with_name(".ensemble-previous")


def finish(root: Path, rollback: bool) -> None:
    """An unfinished directory swap is rolled back on the next startup."""
    old = previous(root)
    if old.is_symlink() or root.is_symlink():
        raise ValueError("Use local profile directories.")
    if not old.exists():
        return
    if not old.is_dir():
        raise ValueError("Check the previous profile directory before continuing.")
    if rollback:
        if root.exists():
            # Never delete the only recoverable profile.
            files.snapshot(old)
            files.snapshot(root)
            with tempfile.TemporaryDirectory(
                dir=root.parent, prefix=".ensemble-discard-", ignore_cleanup_errors=True
            ) as temp:
                discarded = Path(temp) / "candidate"
                root.rename(discarded)
                try:
                    old.rename(root)
                except OSError:
                    # Preserve both copies when restoration itself is interrupted.
                    discarded.rename(root)
                    raise
        else:
            old.rename(root)
    else:
        # Drop the rollback marker before cleaning up, even if cleanup is interrupted.
        completed = Path(
            tempfile.mkdtemp(dir=root.parent, prefix=".ensemble-complete-")
        )
        try:
            old.rename(completed / "previous")  # The only commit point.
        finally:
            try:
                shutil.rmtree(completed)
            except OSError:
                _LOGGER.warning(
                    "Profile cleanup deferred. Check temporary directory %s",
                    completed.name,
                )


def initialize(root: Path) -> None:
    """Recover pending file operations before the normal first-install seed."""
    finish(root, True)
    schema.seed(root)


def inspect_profile(
    root: Path,
    folder: Path,
    upload: bytes | bytearray,
    backup: str,
    revision: str,
    token: str | None = None,
    source_digest: str | None = None,
) -> dict | tuple[dict, str]:
    """Review twice. Only a confirmed review of the same files may replace anything."""
    original = files.snapshot(root)
    if source_digest and files.digest(original) != source_digest:
        raise ValueError("Profile changed during Home Studio review.")
    if backup:
        if upload or backup not in files.backups(folder):
            raise ValueError("Choose an available backup.")
        upload = (folder / (backup + ".zip")).read_bytes()
    candidate = files.unpack(upload)
    with tempfile.TemporaryDirectory(
        dir=root.parent, prefix=".ensemble-review-", ignore_cleanup_errors=True
    ) as temp:
        staged = Path(temp) / "userdata"
        files.write_tree(staged, candidate)
        source = migrations.version(staged)
        config = migrations.prepare(staged)
        key = hashlib.sha256(
            (
                files.digest(original)
                + files.digest(candidate)
                + revision
                + "|"
                + backup
            ).encode()
        ).hexdigest()
        if token is None:
            # Compare the migrated tree actually installed, not the uploaded
            # ZIP. Return names only, never YAML, image data or credentials.
            proposed = files.snapshot(staged)
            role = config["access"]["default"]
            return {
                "token": key,
                "files": {
                    "Removed": sorted(original.keys() - proposed.keys()),
                    "Added": sorted(proposed.keys() - original.keys()),
                    "Replaced": sorted(
                        k
                        for k in original.keys() & proposed.keys()
                        if original[k] != proposed[k]
                    ),
                },
                "assignments": [
                    {
                        "name": p["title"],
                        "areas": p.get("areas") or [p.get("area", "")],
                        "lights": len(p.get("lighting", {})),
                        "fan": bool(p.get("fan")),
                        "media": bool(p.get("av") or p.get("entertainment")),
                    }
                    for p in config["scenes"].values()
                ],
                "source": source,
                "schema": migrations.version(staged),
                "scenes": [scene["title"] for scene in config["scenes"].values()],
                "role": role,
                "controls": config["access"]["roles"][role]["controls"],
                "accounts": len(config["access"]["users"]),
            }
        if token != key or previous(root).exists():
            raise ValueError("Profile changed. Review again before applying.")
        saved = files.save_backup(folder, original, "restore" if backup else "import")
        if files.snapshot(root) != original:
            raise ValueError("Local files changed. Review again.")
        root.rename(previous(root))
        try:
            staged.rename(root)
        except OSError:
            finish(root, True)
            raise
    return config, saved


def download(root: Path, folder: Path, backup: str) -> bytes:
    """Allow downloading the exact pre-migration bytes for a code downgrade."""
    if backup:
        if backup not in files.backups(folder):
            raise ValueError("Backup no longer available.")
        return (folder / (backup + ".zip")).read_bytes()
    return files.pack(files.snapshot(root))


def admin_runtime(hass, request: web.Request):
    """Check identity for every request, including backup listings and downloads."""
    user = request[KEY_HASS_USER]
    if not user.is_admin or not user.is_active:
        raise web.HTTPForbidden
    if not (runtime := hass.data.get(DOMAIN)) or runtime.closed:
        raise web.HTTPServiceUnavailable
    return runtime


class ProfileView(HomeAssistantView):
    """Admin-only endpoint for ZIP archives. Never place raw profile data in logs."""

    url = "/api/ensemble/profile/{action}"
    name = "api:ensemble:profile"
    requires_auth = True

    def __init__(self, hass) -> None:
        """Keep the HA instance, resolving the active entry on each request."""
        self.hass = hass

    async def get(self, request: web.Request, action: str) -> web.Response:
        """Check the caller before accessing private profile contents."""
        runtime = admin_runtime(self.hass, request)
        try:
            async with runtime.file_lock:
                if action == "rehearsal":
                    # The request may have waited behind an import or unload.
                    if admin_runtime(self.hass, request) is not runtime:
                        raise web.HTTPConflict
                    mode = request.query.get("mode")
                    if mode not in ("fresh", "current"):
                        raise web.HTTPBadRequest
                    try:
                        data = rehearsal.scan(
                            runtime,
                            request[KEY_HASS_USER],
                            mode,
                            details=request.query.get("details") == "1",
                        )
                        return web.json_response(data, headers=HEADERS)
                    except (
                        ValueError,
                        TypeError,
                        KeyError,
                        AttributeError,
                        RuntimeError,
                    ):
                        # Never serialize exception details, entity IDs or profile data.
                        return web.json_response(
                            {"error": "Rehearsal could not read this home."},
                            status=503,
                            headers=HEADERS,
                        )
                if action == "studio":
                    draft = await self.hass.async_add_executor_job(studio.load, DATA)
                    return web.json_response(
                        {**draft, **studio.inventory(runtime, request[KEY_HASS_USER])},
                        headers=HEADERS,
                    )
                if action == "status":
                    entries = await self.hass.async_add_executor_job(
                        files.backups, runtime.backups
                    )
                    return web.json_response(
                        {"backups": entries, "schema": SCHEMA_VERSION}, headers=HEADERS
                    )
                if action == "export":
                    body = await self.hass.async_add_executor_job(
                        download, DATA, runtime.backups, request.query.get("backup", "")
                    )
                    return web.Response(
                        body=body,
                        content_type="application/zip",
                        headers={
                            **HEADERS,
                            "Content-Disposition": 'attachment; filename="ensemble-profile.zip"',
                        },
                    )
                raise web.HTTPNotFound
        except (ValueError, OSError):
            return web.json_response(
                {"error": "Cannot export. Check the selected profile and storage."},
                status=400,
                headers=HEADERS,
            )

    async def post(self, request: web.Request, action: str) -> web.Response:
        """Check the caller before accessing private profile contents."""
        runtime = admin_runtime(self.hass, request)
        if action not in (
            "studio-discover",
            "studio-preview",
            "studio-audio-test",
            "review",
            "apply",
            "studio-review",
            "studio-apply",
        ):
            raise web.HTTPNotFound
        data = bytearray()
        limit = scene_discovery.MAX_BODY if action == "studio-discover" else files.LIMIT
        async for chunk in request.content.iter_chunked(65536):
            if len(data) + len(chunk) > limit:
                raise web.HTTPRequestEntityTooLarge(
                    max_size=limit, actual_size=len(data) + len(chunk)
                )
            data.extend(chunk)
        backup = request.query.get("backup", "")
        token = (
            request.headers.get("X-Ensemble-Review", "")
            if action in ("apply", "studio-apply")
            else None
        )
        user = request[KEY_HASS_USER]
        try:
            if action == "studio-discover":
                # The caller or integration may have changed while reading the body.
                if admin_runtime(self.hass, request) is not runtime:
                    raise web.HTTPConflict
                return web.json_response(
                    scene_discovery.scan(runtime, user, data), headers=HEADERS
                )
            if action == "studio-preview":
                return web.json_response(
                    await scene_preview.handle(runtime, user, data), headers=HEADERS
                )
            if action == "studio-audio-test":
                if len(data) > 4096 or admin_runtime(self.hass, request) is not runtime:
                    raise web.HTTPBadRequest
                try:
                    await audio_systems.test_action(runtime, user, json.loads(data))
                except (TypeError, RecursionError, TimeoutError, ValueError):
                    raise ValueError(
                        "Check the selected audio command and source."
                    ) from None
                return web.json_response({"ok": True}, headers=HEADERS)
            # A disconnected browser must not interrupt the swap between renames.
            task = self.hass.async_create_task(
                self.change(
                    runtime,
                    user,
                    data,
                    backup,
                    token,
                    is_studio=action.startswith("studio-"),
                )
            )
            # Closing a browser tab cancels its HTTP request. The file operation still needs to
            # finish the swap or put the original profile back.
            result = await asyncio.shield(task)
            return web.json_response(result, headers=HEADERS)
        except (ValueError, HomeAssistantError, OSError) as exc:
            message = (
                "Check disk permissions and available storage."
                if isinstance(exc, OSError)
                else str(exc)
            )
            return web.json_response(
                {"error": message[:240]}, status=400, headers=HEADERS
            )

    async def change(
        self,
        runtime,
        user,
        upload: bytes | bytearray,
        backup: str,
        token: str | None,
        *,
        is_studio=False,
    ) -> dict:
        """Serialize with reload and activate the validated candidate on the event loop."""
        async with AsyncExitStack() as locks:
            # Every profile operation needs a consistent view of the files. Only an actual
            # replacement needs the second lock that also pauses device commands.
            await locks.enter_async_context(runtime.file_lock)
            if token is not None:
                await locks.enter_async_context(runtime.profile_lock)
            if (
                runtime.closed
                or not user.is_active
                or not user.is_admin
                or (token is not None and runtime.running)
            ):
                raise ValueError(
                    "Profile busy or unavailable. Retry after other actions finish."
                )
            scan = None
            source_digest = None
            if is_studio:
                scan = studio.inventory(runtime, user)
                upload, changes, source_digest = await self.hass.async_add_executor_job(
                    studio.build, DATA, upload, scan
                )
                if studio.inventory(runtime, user) != scan:
                    raise ValueError("Devices changed. Check again.")
                backup = ""
            action = "review" if token is None else "restore" if backup else "import"
            with Run(
                runtime, None, Context(user_id=user.id), "home", "profile", action
            ) as run:
                result = await self.hass.async_add_executor_job(
                    inspect_profile,
                    DATA,
                    runtime.backups,
                    upload,
                    backup,
                    runtime.revision,
                    token,
                    source_digest,
                )
                if token is None:
                    if is_studio:
                        result["changes"] = changes
                    run.log("Validated YAML and images")
                    return result
                config, saved = result
                run.log("Verified backup")
                cancel = None
                try:
                    if not user.is_active or not user.is_admin:
                        raise ValueError("Administrator permission changed.")
                    if is_studio and studio.inventory(runtime, user) != scan:
                        raise ValueError(
                            "Device availability or access changed. Check again."
                        )
                    publish, cancel = runtime.prepare_activation(config, run)
                    await self.hass.async_add_executor_job(finish, DATA, False)
                except Exception:
                    if cancel:
                        cancel()
                    await self.hass.async_add_executor_job(finish, DATA, True)
                    run.log("Restored previous files")
                    raise

                # The previous tree is retired. No await until the new revision is live.
                publish()
                if is_studio:
                    return {"backup": saved, "revision": runtime.revision}
                return {"backup": saved}
