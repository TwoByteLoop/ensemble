# Ensemble v0.12.2b2

**Opt-in performance beta for Home Assistant Core 2026.12.3 or later.** Keep your current profile, images and routes when upgrading from v0.12.1 or v0.12.2b1.

## Atmosphere charts

- The panel keeps its height while Home Assistant retrieves history. The heading, metric tabs and time controls stay in place.
- A small status message inside the graph shows when history is loading. The chart and its readout update together when the requested data arrives. An older reply cannot replace a newer selection.
- Select a room on a floor chart and switch between Temperature, Humidity and Dew point. Ensemble follows that room across measurements, including shared sensors. When readings are missing, it can show another available line and return to your preferred room when possible.

This release includes the [playback and dashboard request improvements from beta 1](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.2b1). There are no changes to device commands or TV volume handling in beta 2.

## Install or update

1. Keep access to the regular Home Assistant dashboard. Back up Home Assistant and save the component with its matching `userdata/` directory. Administrators can export a private profile under **Apps → Backstage → Profile Management → Export ZIP**.
2. After publication, open [Ensemble](https://github.com/TwoByteLoop/ensemble) in HACS, enable pre-releases and select **v0.12.2b2**. Leave pre-releases disabled for stable updates.
3. For a manual update, stop Home Assistant, replace `custom_components/ensemble/` with a clean copy of the new component and restore its saved `userdata/` directory. Keep a separate backup.
4. Restart Home Assistant and reopen the dashboard. For a new installation, add the integration in **Settings → Devices & services**. Verify **0.12.2b2** in **Apps → Backstage → About**. Check your scenes, images and household access.

## Android checklist

- Open **Apps → Atmosphere** and tap the chart beside a floor with at least four separate temperature traces. Select a room other than the first, then toggle Outside, change the time range and switch metrics. Look for a stationary panel and the same highlighted room when it has readings.
- Change metrics rapidly. Verify that the final chart, units and readings match the last selection. Inspect a point, rotate the phone, and close the chart while loading. It should stay closed.
- Open, inspect and close the chart 24 times. Compare the first and last few cycles. Check the dashboard after a minute at rest.
- Repeat the [playback, background recovery and battery checks](https://github.com/TwoByteLoop/ensemble/blob/v0.12.2b1/RELEASE-v0.12.2b1.md#android-checklist) on the same phone and network. Keep household data private when reporting a problem.

## Roll back

Save new work separately. Restore [v0.12.2b1](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.2b1) or [stable v0.12.1](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.1) and the matching profile. Keep the integration entry installed. For a manual restore, stop Home Assistant before replacing the component and its saved data. Restart, refresh the client, and verify the version and household access. Disable pre-releases to remain on stable updates.
