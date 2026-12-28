# Ensemble v0.12.2

**Stable release for Home Assistant Core 2026.12.3 or later.** Keep your existing profile, artwork and dashboard routes when upgrading from v0.12.1 or either v0.12.2 beta. No configuration changes are required.

## What changed

- **Atmosphere** keeps the panel, heading and controls in place while Home Assistant loads history. The graph shows a loading message until the current request returns. Switching measurements keeps the selected room highlighted when it has readings.
- **Playback** keeps the current scene and open controls in place when only the playback position changes. Title and app changes still appear.
- **Apple TV** skips an extra dashboard request and redraw when the source list changes without affecting the available apps.
- **Regression checks** cover playback, traffic and chart updates. The benchmark tools run outside the installed integration.

The dashboard code matches [v0.12.2b2](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.2b2). TV volume handling is unchanged.

## Install or update

1. Back up Home Assistant and keep a copy of the previous component with its matching `userdata/` folder. Administrators can export a separate private profile under **Apps → Backstage → Profile Management → Export ZIP**.
2. In Marketplace or HACS, select **v0.12.2**. Turn off pre-releases for Ensemble to follow stable updates. Leave the current profile in place. Importing a profile replaces household settings and artwork.
3. Restart Home Assistant and reopen the dashboard. Confirm **0.12.2** under **Apps → Backstage → About**. Check the dashboard, artwork and account access.

For a new installation, follow the [quick start](https://github.com/TwoByteLoop/ensemble/blob/v0.12.2/QUICK_START.md). For a manual update, stop Home Assistant, replace `custom_components/ensemble/` with a clean copy from this release and restore its saved `userdata/` directory before restarting.

## Roll back

Save any new work separately. Restore the previous version and its matching profile, keeping the integration entry installed. For the previous stable release, select [v0.12.1](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.1). Stop Home Assistant before a manual replacement. Restart, refresh the dashboard and confirm the version and household access.
