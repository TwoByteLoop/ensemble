# Start with one room

[Prerequisites](PREREQUISITES.md) · [Prepare your home](HOME_ASSISTANT_SETUP.md) · [Configuration](CONFIGURATION.md)

1. Open [the offline example](docs/index.html). Swipe down for scenes, up for controls, and horizontally between pages. A tap on an app or device in this demo changes only simulated data.
2. Check the assigned area and visibility of a light in Home Assistant. Hide unwanted controls or apply the optional **Ensemble Exclude** label. Review other household members' HA permissions.
3. [Install Ensemble](README.md#install), restart HA, add the integration and paste the [dashboard example](examples/dashboards/dashboard.yaml) into a new dashboard. Keep your existing dashboard available.
4. In Apps, open **Setup & Diagnostics → Profile Management**. Export your current profile. If you have a trusted complete ZIP, use **Import ZIP**, review it, then apply it. Otherwise [add one scene](CONFIGURATION.md#add-a-first-scene-to-the-neutral-starter).
5. Select **Reload configuration** after local edits. Check the scene, gesture directions and available controls. Verify with a standard HA account before adding more rooms. A code update needs a restart and frontend refresh.

If a change fails, read Setup & Diagnostics, the HA Repairs list and the integration log. Use the last working profile or restore a saved backup. Keep backups, audit output and any local pictures outside this repository.
