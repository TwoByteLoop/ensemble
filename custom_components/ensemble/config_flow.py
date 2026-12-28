"""Add one Ensemble instance from Devices & services."""

import probatio as v
from homeassistant import config_entries

from .const import DOMAIN


class EnsembleConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Ask for confirmation once. All household mappings stay in local files."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict | None = None
    ) -> config_entries.ConfigFlowResult:
        """Protect against two setup dialogs creating duplicate entries."""
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")
        # HA calls this step first to ask for the form, then again with an empty dictionary when
        # the user confirms.
        if user_input is None:
            return self.async_show_form(step_id="user", data_schema=v.Schema({}))
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        return self.async_create_entry(title="Ensemble", data={})
