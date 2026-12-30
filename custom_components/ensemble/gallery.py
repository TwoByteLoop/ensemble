"""Read reviewed backgrounds on demand and stage only the user's selections."""

from aiohttp import web
from homeassistant.components.http import KEY_HASS_USER, HomeAssistantView

from .const import DOMAIN, ROOT
from .schema import photo

# These names include a prefix of the reviewed content digest. A previously
# saved photo is never replaced, even if an administrator reuses a name.
COLLECTION = frozenset(
    (
        "ensemble_apps_f06eb28559.webp",
        "ensemble_lounge_a8b445886e.webp",
        "ensemble_mainstay_a95ed6dad9.webp",
        "ensemble_retreat_b2ade8d451.webp",
        "ensemble_rooms_99116141fe.webp",
        "ensemble_security_dc7faae532.webp",
        "ensemble_study_94e9968c82.webp",
    )
)


def include_collection(tree, request):
    """Make the saved scene fully portable without modifying a live profile."""
    for scene in request.get("scenes", {}).values():
        filename = scene.get("background")
        if filename in COLLECTION and "backgrounds/" + filename not in tree:
            tree["backgrounds/" + filename] = photo(filename, ROOT, "collection")


class Gallery(HomeAssistantView):
    """Serve individual images only to the active Home Studio administrator."""

    url = "/api/ensemble/gallery/{filename}"
    name = "api:ensemble:gallery"
    requires_auth = True

    def __init__(self, hass):
        self.hass = hass

    async def get(self, request, filename):
        runtime = self.hass.data.get(DOMAIN)
        user = request[KEY_HASS_USER]
        if not runtime or not user.is_active or not user.is_admin:
            raise web.HTTPNotFound()
        async with runtime.file_lock:
            if runtime.closed or self.hass.data.get(DOMAIN) is not runtime:
                raise web.HTTPNotFound()

            def read():
                if filename in COLLECTION:
                    return photo(filename, ROOT, "collection")
                return photo(filename)

            try:
                body = await self.hass.async_add_executor_job(read)
            except (ValueError, OSError) as exc:
                raise web.HTTPNotFound() from exc
            if runtime.closed or not user.is_active or not user.is_admin:
                raise web.HTTPNotFound()
        extension = filename.rsplit(".", 1)[-1]
        mime = "image/" + ("jpeg" if extension == "jpg" else extension)
        return web.Response(
            body=body,
            content_type=mime,
            headers={
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )
