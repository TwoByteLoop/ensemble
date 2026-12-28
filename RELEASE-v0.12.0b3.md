# Ensemble v0.12.0b3

**Maintenance beta for Home Assistant Core 2026.12.3 or later.** The update keeps the Beta 2 design, gestures, profile formats and existing dashboard routes. There are no new configuration steps for Beta 2 users.

## What changed

- **Dashboard recovery.** If the first dashboard read fails after the live connection starts, the visible card tries again on its next 30-second check. A continuous stream of changes can no longer keep moving the first scheduled refresh into the future. On Beta 2, select **Retry** if a load error persists.
- **Lighting.** Two quick brightness steps on an individual dimmer build on each other while the first request is still pending. A scene named `update` or `registry` can use a lighting preset without canceling background work.
- **Delayed responses.** Older Execution History and room-chart responses no longer overwrite a newer result. A late profile confirmation checks which panel is still open before closing it. Signing back in clears pending profile and lights-off indicators, unfinished Live TV text and the wide-screen side panel.
- **Maintenance.** [Reading the code](READING_THE_CODE.md) follows a single button press through JavaScript and Python. Source comments cover the dashboard, integration, build, utilities and tests. The [local regression suite](tests/RESULTS.md) adds repeatable timing cases and now runs both entertainment safeguard suites by default.

### Source maintenance

Home Studio, the action handlers, gesture handling, navigation and the chart and weather views now use smaller functions. The Python profile checks have named steps. [The style guide](src/styles/README.md) maps the 22 stylesheet sections in their build order. The card still ships as a single file. These source changes keep the same controls, profile formats and dashboard behavior.

## Known limits

- A connection retry requests current information. It never repeats a failed device command. A profile change accepted by the server can still finish after you leave the review screen. Verify the current profile before submitting it again.
- A physical dimmer, TV or speaker can report more slowly than the demo. Test swipe feel, two quick dimmer steps, keyboard focus, volume and resume on the actual client. Missing Recorder history can still leave durations unknown.
- Pre-release availability and delivery through HACS require separate verification after publication. The offline demo and local simulations use fictional devices.

## Install or update

1. Keep a separate way to open the regular Home Assistant dashboard. Make a full backup. Save the matching old component and its private `userdata/` directory separately. An administrator can also use **Apps → Backstage → Profile Management → Export ZIP**. Keep this ZIP private.
2. Once published, use the [Ensemble repository](https://github.com/TwoByteLoop/ensemble) as a custom **Integration** in HACS and opt into pre-releases. Confirm **v0.12.0b3** before updating. Keep your current profile. Importing an example profile would replace household settings.
3. For a manual installation, stage just `custom_components/ensemble/` from this version. Stop HA before replacing the old component. For an upgrade, put the saved `userdata/` inside the clean replacement and keep the independent backup.
4. Restart HA and reload the client. On a new installation add the integration, then open **Apps → Backstage → Home Studio → Home Check** in the administrator sidebar. On upgrade check the version under **Backstage → About**, verify images and scenes and test access with both an administrator and a household account.

## Roll back

Save any new work separately. Restore Beta 2 and its matching profile together, keeping the integration entry installed. For a manual restore, stop HA first, restore the original component and `userdata/`, restart, then refresh the client. Verify the version and access on both accounts. Use the full backup if you lack a matching pair.

Restoring a profile alone changes settings and images. It leaves the installed version in place. If going back further than Beta 2, read the [Beta 2 rollback warning](RELEASE-v0.12.0b2.md#roll-back) about the optional weather location field.
