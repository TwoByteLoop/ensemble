"""Exercise both native setup flows on a disposable Home Assistant server."""

import asyncio
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path


async def verify(hass, path):
    import test_ha_integration as lab
    from homeassistant.auth.const import GROUP_ID_ADMIN
    from homeassistant.components import frontend
    from homeassistant.setup import async_setup_component

    assert await async_setup_component(hass, "config", {})
    owner = await hass.auth.async_create_user("Test owner", group_ids=[GROUP_ID_ADMIN])
    base = f"http://127.0.0.1:{lab.PORT}"
    ref = await hass.auth.async_create_refresh_token(owner, client_id=base + "/")
    auth = {
        "access_token": hass.auth.async_create_access_token(ref),
        "refresh_token": ref.token,
        "token_type": "Bearer",
        "expires_in": 1700,
        "expires": int(time.time() * 1000) + 1700000,
        "hassUrl": base,
        "clientId": base + "/",
    }
    home = Path(path) / "custom_components/ensemble/userdata"
    for fresh in (True, False):
        if not fresh:
            shutil.copytree(
                lab.ROOT / "tests/fixtures/indexed", home, dirs_exist_ok=True
            )
            saved = {p: p.read_bytes() for p in home.rglob("*.yaml")}
        process = await asyncio.create_subprocess_exec(
            os.environ["BROWSER_PYTHON"],
            "-Bu",
            __file__,
            "browser",
            stdin=asyncio.subprocess.PIPE,
        )
        await process.communicate(json.dumps([auth, fresh]).encode())
        assert process.returncode == 0
        await hass.async_block_till_done()
        (entry,) = hass.config_entries.async_entries("ensemble")
        assert entry.state.value == "loaded"
        panels = hass.data[frontend.DATA_PANELS]
        if fresh:
            panel = panels["ensemble"]
            assert panel.sidebar_icon == "mdi:hexagon-multiple"
            assert panel.require_admin and not entry.runtime_data.devices
        else:
            # The dedicated dashboard fixture intentionally has no starter route.
            assert "ensemble" not in panels
            assert all(p.read_bytes() == data for p, data in saved.items())
        await hass.config_entries.async_remove(entry.entry_id)
        await hass.async_block_till_done()


def browser():
    from browser_helpers import launch, sync_playwright

    auth, fresh = json.load(sys.stdin)
    with sync_playwright() as p:
        instance = launch(p)
        tab = instance.new_page(
            viewport={"width": 1280, "height": 800}, reduced_motion="reduce"
        )
        tab.set_default_timeout(30000)
        tab.add_init_script(
            "localStorage.setItem('hassTokens'," + json.dumps(json.dumps(auth)) + ");"
        )
        # The native discovery list may request hundreds of unrelated CDN icons.
        tab.route("**/brands/**", lambda route: route.abort())
        try:
            tab.goto(auth["hassUrl"] + "/config/integrations")
            confirm = tab.get_by_role("button", name="Confirm", exact=True).last
            add = tab.get_by_text("Add integration", exact=True).last
            add.or_(confirm).first.wait_for()
            if confirm.is_visible():
                confirm.click()
            add.click()
            # The page behind the picker has its own search field. Wait for
            # the dialog's field even when Home Assistant loads it slowly.
            picker = tab.locator("dialog-add-integration")
            picker.locator("input:visible").fill("Ensemble")
            picker.get_by_text("Ensemble", exact=True).click()
            title = "Welcome to Ensemble" if fresh else "Welcome back to Ensemble"
            submit = "Set up Ensemble" if fresh else "Use existing setup"
            tab.get_by_text(title, exact=True).first.wait_for()
            for w, h in ((1280, 800), (390, 844)):
                tab.set_viewport_size({"width": w, "height": h})
                action = tab.get_by_text(submit, exact=True).last
                action.wait_for()
                welcome = tab.get_by_text(
                    "Bring your home into harmony"
                    if fresh
                    else "The baton is yours once more"
                ).last
                next_line = tab.get_by_text(
                    "Only administrators" if fresh else "We found your saved profile"
                ).last
                assert welcome.bounding_box()["y"] < next_line.bounding_box()["y"]
                for old in (
                    "Load userdata/config",
                    "register the card",
                    "Setup & Diagnostics",
                    "Submit",
                ):
                    assert not tab.get_by_text(old).filter(visible=True).count()
            action.click()
            tab.get_by_text(
                "Ensemble is ready!" if fresh else "return to your dashboard"
            ).last.wait_for()
            print("PASS native phone and desktop setup", title, submit)
        finally:
            instance.close()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        browser()
    else:
        import test_ha_integration as lab

        lab.PORT = 18293
        lab.STARTER = lab.BROWSER = True
        lab.setup_probe = verify
        with tempfile.TemporaryDirectory() as folder:
            asyncio.run(lab.lab(folder))
