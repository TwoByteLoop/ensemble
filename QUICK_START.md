# Start with one room

[Prerequisites](PREREQUISITES.md) · [Prepare your home](HOME_ASSISTANT_SETUP.md) · [Configuration](CONFIGURATION.md)

[Install or update Ensemble](CONFIGURATION.md#install-or-update) first. You can also explore the [offline example](docs/index.html) with fictional devices. The example skips the live check and scene editor.

1. Assign a light to a room in Home Assistant and confirm it is visible. Check which household accounts can control it.
2. Open **Ensemble** as an administrator. Choose [Rehearsal](CONFIGURATION.md#rehearsal) for a read-only report or go straight to **Compose**. If you make changes in Home Assistant, choose **Rehearse Again**. You can continue with recommendations remaining.
3. [Create a scene](CONFIGURATION.md#compose). Select the primary room, choose **Compose Your Scene**, then tap **Name Your Scene**. Choose a background and any readings you want to display.
4. Open **Lights**. Include the lights you want to see when you swipe up. In **Control with Lights Button**, select just the ones that should switch together. Select **Done**. Live testing is optional and operates real devices.
5. Choose **Save Scene**. Confirm the first installation, then choose **Add Scene** or **Open Ensemble**. Edit later in **Apps → Backstage → Scene Management**. Open [Entertainment](CONFIGURATION.md#shared-entertainment) to add a display, sound system or player.
6. Confirm the scene and permissions from a household account. Review [sidebar access](CONFIGURATION.md#sidebar-access) before enabling kiosk mode. A [dedicated dashboard](examples/dashboards/dashboard.yaml) is optional.

If a change fails, read Backstage, the HA Repairs list and the integration log. Follow the [rollback instructions](CONFIGURATION.md#storage-and-rollback) before downgrading. Keep backups, audit output and any local pictures outside this repository.
