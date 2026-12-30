"""Only chosen collection images travel in a private, rollback-safe Studio profile."""

import asyncio
import hashlib
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

from aiohttp import web
from homeassistant.components.http import KEY_HASS_USER

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from custom_components.ensemble import gallery, studio
from custom_components.ensemble import profile_api as api
from custom_components.ensemble import profile_files as files


async def check():
    """Read as administrator and standard user, then activate, export and roll back."""
    runtime = SimpleNamespace(file_lock=asyncio.Lock(), closed=False)

    async def executor(fn):
        return await asyncio.to_thread(fn)

    hass = SimpleNamespace(
        data={gallery.DOMAIN: runtime}, async_add_executor_job=executor
    )
    view = gallery.Gallery(hass)
    user = SimpleNamespace(is_active=True, is_admin=True)
    req = {KEY_HASS_USER: user}
    for name in gallery.COLLECTION:
        result = await view.get(req, name)
        assert (
            result.content_type == "image/webp"
            and "no-store" in result.headers["Cache-Control"]
        )
        assert name.endswith(hashlib.sha256(result.body).hexdigest()[:10] + ".webp")
    for admin, active, key in [
        (False, True, name),
        (True, False, name),
        (True, True, "../test.webp"),
    ]:
        user.is_admin = admin
        user.is_active = active
        try:
            await view.get(req, key)
            raise AssertionError("Unexpected photo access")
        except web.HTTPNotFound:
            pass
    with TemporaryDirectory() as td:
        root = Path(td) / "userdata"
        backup = Path(td) / "backups"
        api.initialize(root)
        original = files.snapshot(root)
        scan = {
            "revision": "1",
            "areas": {"hall": "Hall"},
            "entities": {"light.hall": {"area": "hall", "reason": ""}},
        }
        scene = {
            "title": "Hall",
            "areas": ["hall"],
            "icon": "house",
            "background": name,
            "controls": ["lights"],
            "sensors": {},
            "lights": [{"entity": "light.hall"}],
        }
        request = {
            "digest": studio.load(root)["digest"],
            "revision": "1",
            "scenes": {"hall": scene},
            "order": ["hall"],
            "home": "hall",
        }
        packed, _ = studio.stage(root, request, scan)
        assert files.snapshot(root) == original
        included = files.unpack(packed)
        assert included["backgrounds/" + name] == result.body
        assert not any(
            "backgrounds/" + v in included for v in gallery.COLLECTION - {name}
        )
        token = api.inspect_profile(root, backup, packed, "", "1", None)["token"]
        _, prior = api.inspect_profile(root, backup, packed, "", "1", token)
        api.finish(root, False)
        assert files.snapshot(root)["backgrounds/" + name] == result.body
        assert files.unpack(api.download(root, backup, prior)) == original
        print(
            "PASS seven reviewed backgrounds, authenticated access, staging, export and backup"
        )


if __name__ == "__main__":
    asyncio.run(check())
