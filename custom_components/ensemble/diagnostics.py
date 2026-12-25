"""Allow-list output fields, including for failed runs."""

from .const import DOMAIN, VERSION


async def async_get_config_entry_diagnostics(hass, entry) -> dict:
    """Export counts and outcomes without entity IDs, input text or usernames."""
    rt = hass.data.get(DOMAIN)
    if not rt:
        return {"version": VERSION, "loaded": False}
    return {
        "version": VERSION,
        "loaded": True,
        "devices": len(rt.devices),
        "active": len(rt.running),
        "runs": [
            {
                "action": r["action"],
                "outcome": r["outcome"],
                "duration_ms": r["ms"],
                "step_count": len(r["steps"]),
            }
            for r in rt.history
        ],
    }
