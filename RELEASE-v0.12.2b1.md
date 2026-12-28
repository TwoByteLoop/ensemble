# Ensemble v0.12.2b1

**Opt-in performance beta for Home Assistant Core 2026.12.3 or later.** Keep your current profile, images and dashboard routes. No configuration changes are required when upgrading from v0.12.1.

## What changed

- When only the playback position advances, Ensemble keeps the current scene and open controls in place.
- When Apple TV reports a reordered list, duplicate entries or changes to unlisted sources, Ensemble checks whether your available apps changed. If the choices stay the same, it keeps the latest Home Assistant state and skips the extra dashboard request and redraw.
- Changes to the active app, title and available choices still appear. The regular connection and freshness checks remain active.
- GitHub Actions now checks these behaviors against a fixed release using fictional devices. The benchmark tools run outside the installed integration.

## Measured improvements

The [Phase 4 benchmark](https://github.com/TwoByteLoop/ensemble/actions/runs/52353316152) compared the code in this beta with v0.12.1 on the same runner before the version update. It covered two profiles and two signed-in users.

| Test | v0.12.1 | Phase 4 |
| --- | ---: | ---: |
| Scene redraws during 240 playback position updates | 240 | 0 |
| Redraws of the open Entertainment picker during those updates | 120 | 0 |
| Redundant dashboard requests during 300 source-list updates | 142 | 0 |
| Scene redraws during those source-list updates | 300 | 0 |
| WebSocket payload during those source-list updates | 4,180,784 bytes | 83,818 bytes |

Both builds received all 300 Home Assistant state messages. The **98% reduction** applies only to the measured WebSocket payload before compression in five tests where available apps stayed the same. Actual household traffic, touch latency and phone battery use depend on the device and workload.

## Install or update

1. Keep access to the regular Home Assistant dashboard. Back up Home Assistant and save your current component with its matching `userdata/` folder. An administrator can also export a private copy under **Apps → Backstage → Profile Management → Export ZIP**.
2. Once published, select the [Ensemble custom integration](https://github.com/TwoByteLoop/ensemble) in HACS, enable pre-releases and confirm **v0.12.2b1**. For stable updates, leave pre-releases disabled.
3. For a manual update, stop Home Assistant, replace `custom_components/ensemble/` with a clean copy from this version and restore the saved `userdata/` directory inside it. Keep the separate backup. A routine upgrade needs no profile import.
4. Restart Home Assistant and reopen the dashboard. For a new installation, add the integration in **Settings → Devices & services**. As an administrator, confirm **0.12.2b1** under **Apps → Backstage → About**. Check your scenes, artwork and household account access.

## Android checklist

If possible, record a v0.12.1 baseline before upgrading. Repeat the same tasks on the same phone and Wi-Fi network with the same profile. Record the Android, System WebView and Companion app versions.

- [ ] **Responsiveness.** During playback, swipe between scenes in both orientations. Open Entertainment and Remote. Check for flicker, missed taps or duplicate commands. Switch apps and confirm the new title and controls appear.
- [ ] **Network and recovery.** Compare Wi-Fi data use over equal playback intervals if your phone or router provides counters. Background the app for five minutes, change the title or source, then return. Confirm the current state appears without a manual reload. Whole-device counters include other traffic.
- [ ] **Chart memory.** Open, inspect and close an Atmosphere chart 24 times. Compare the first and last few cycles for slowdowns or unexpected reloads. If memory readings are available, record them before the test and again after a minute at rest.
- [ ] **Battery.** Compare repeated, unplugged sessions with fixed brightness and equal screen time. Test foreground playback and screen-off time separately. Record duration, starting and ending charge, and Companion app battery use. A single short run can be inconclusive.

Report repeatable issues with versions and steps to reproduce. Keep household exports, screenshots with private details and raw network captures private.

## Roll back

Save any new work separately. Restore [v0.12.1](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.1) and its matching profile, keeping the integration entry installed. For a manual restore, stop Home Assistant before replacing the component and its `userdata/`. Restart, refresh the client and verify the version and access for both accounts. Disable pre-releases to stay on stable updates. Restoring only a profile leaves the installed code unchanged.
