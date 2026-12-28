"""Read-only HA issues. Report a bad Ensemble reload through the native registry."""

from time import monotonic

from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.translation import async_get_translations

from .const import DOMAIN


def invalid(hass, reason=None) -> None:
    """Create or clear one native repair for the current configuration failure."""
    if not reason:
        ir.async_delete_issue(hass, DOMAIN, "settings")
        return
    ir.async_create_issue(
        hass,
        DOMAIN,
        "settings",
        is_fixable=False,
        severity=ir.IssueSeverity.ERROR,
        translation_key="invalid_config",
        translation_placeholders={"reason": reason},
    )


async def issues(runtime) -> list:
    """Read active, visible repairs and format their translated titles for admins."""
    reg = ir.async_get(runtime.hass)
    # Respect dismissals and hidden issues from HA. This page should show the same active repair
    # choices as the administrator sees there.
    current = [
        i
        for i in reg.issues.values()
        if i.active and not i.dismissed_version and not reg.async_is_hidden(i)
    ]
    lines = []
    if current:
        domains = {
            i.domain for i in current if i.domain in runtime.hass.config.components
        }
        trans = (
            await async_get_translations(
                runtime.hass, runtime.hass.config.language or "en", "issues", domains
            )
            if domains
            else {}
        )
        for i in current:
            key = i.translation_key or "issue"
            s = trans.get(
                f"component.{i.domain}.issues.{key}.title",
                key.replace("_", " ").capitalize(),
            )
            for k, v in (i.translation_placeholders or {}).items():
                if k in (
                    "name",
                    "title",
                    "entity_id",
                    "integration",
                    "device",
                    "platform",
                    "domain",
                    "config_entry_title",
                ):
                    s = s.replace("{" + k + "}", str(v)[:96])
            if "{" in s:
                s = key.replace("_", " ").capitalize()
            lines.append(
                {
                    "name": s[:200],
                    "detail": f"{i.issue_domain or i.domain} · {i.severity or 'repair'}",
                }
            )
    for entry in runtime.hass.config_entries.async_entries(
        include_ignore=False, include_disabled=False
    ):
        state = entry.state.value
        if state in ("migration_error", "setup_error", "failed_unload") or (
            state in ("not_loaded", "setup_retry")
            and monotonic() - runtime.started > 900
        ):
            lines.append(
                {
                    "name": entry.title or entry.domain,
                    "detail": entry.domain + " · " + state.replace("_", " "),
                }
            )
    return lines
