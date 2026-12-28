"""Allow-list output fields, including for failed runs."""

from .const import DOMAIN, VERSION


async def async_get_config_entry_diagnostics(hass, entry) -> dict:
    """Export counts and outcomes without entity IDs, input text or usernames."""
    runtime = hass.data.get(DOMAIN)
    # Diagnostics may be requested even when startup failed. In that case only the installed
    # code version is known.
    if not runtime:
        return {"version": VERSION, "loaded": False}
    return {
        "version": VERSION,
        "loaded": True,
        "devices": len(runtime.devices),
        "active": len(runtime.running),
        "runs": [
            {
                "action": r["action"],
                "outcome": r["outcome"],
                "duration_ms": r["ms"],
                "step_count": len(r["steps"]),
            }
            for r in runtime.history
        ],
    }
