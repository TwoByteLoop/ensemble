"""Add one Ensemble instance from Devices & services."""

import probatio as v
from homeassistant import config_entries

from .const import DATA, DOMAIN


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
            if await self.hass.async_add_executor_job(
                (DATA / "config" / "common.yaml").is_file
            ):
                return await self.async_step_returning()
            return self.async_show_form(
                step_id="user", data_schema=v.Schema({}), last_step=True
            )
        return await self._finish("ready")

    async def async_step_returning(
        self, user_input: dict | None = None
    ) -> config_entries.ConfigFlowResult:
        """A saved profile needs no migration or reset at confirmation."""
        if user_input is None:
            return self.async_show_form(
                step_id="returning", data_schema=v.Schema({}), last_step=True
            )
        return await self._finish("resume")

    async def _finish(self, message: str) -> config_entries.ConfigFlowResult:
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        return self.async_create_entry(title="Ensemble", data={}, description=message)
