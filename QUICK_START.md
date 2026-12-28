# Start with one room

[Prerequisites](PREREQUISITES.md) · [Prepare your home](HOME_ASSISTANT_SETUP.md) · [Configuration](CONFIGURATION.md)

If you already use Ensemble, [back up your home and follow the beta guide](RELEASE-v0.13.0b1.md) before changing code. Keep your existing profile during the update.

1. Open [the offline example](docs/index.html). Swipe down for scenes, up for controls, and horizontally between pages. Tap **Lights** once to toggle the scene lights, double-tap to open the menu or slide up and down on the tile to dim. A tap on an app or device in this demo changes only simulated data.
2. Check the assigned area and visibility of a light in Home Assistant. Hide unwanted controls or apply the optional **Ensemble Exclude** label. Review other household members' HA permissions.
3. [Install Ensemble](README.md#install), restart Home Assistant, add the integration and refresh the frontend. Existing users can keep their current dashboard. Fresh installations have an Ensemble sidebar entry for administrators.
4. Try **Welcome to Ensemble → Get started** or **Apps → Backstage → Rehearsal → Preview a fresh setup**. Try the simulated tiles, browse **All Rooms** and review the checklist. **Recheck** reads the latest information. **Exit preview** discards the exercise. You can stop here to test the pilot.
5. To configure the live home separately, open **Backstage → Profile Management** to export a backup. Use **Home Studio → Home Check**, then **Add scene** to choose areas, design the page, select devices and preview the result. Apply only the changes you reviewed. Use **Import ZIP** only to replace the entire profile.
6. Restart and refresh. Verify the version in **Backstage → About** as an administrator, then test the scene and its permissions using a standard account. Verify [sidebar access](CONFIGURATION.md#sidebar-access) before enabling kiosk mode. A [dedicated dashboard](examples/dashboards/dashboard.yaml) is optional. For manual edits, see the [configuration guide](CONFIGURATION.md) and choose **Reload configuration**.

If a change fails, read Backstage, the HA Repairs list and the integration log. Use the last working profile or restore a saved backup. Keep backups, audit output and any local pictures outside this repository.
