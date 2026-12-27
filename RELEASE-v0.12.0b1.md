# Ensemble v0.12.0b1

**Opt-in beta for Home Assistant Core 2026.12.3 or later.** Before upgrading, make a full Home Assistant backup and keep an independent copy of the entire `custom_components/ensemble/userdata/` folder. In Ensemble, an administrator can also use **Apps → Backstage → Profile Management → Export ZIP**.

**Keep your current profile for a routine upgrade from v0.11.0.** Importing a ZIP replaces the household’s settings, device assignments, access rules and images. Save the original profile with the original component version for rollback. Keep a separate route to the regular Home Assistant dashboard.

## Known limits

- Check the bottom dock after a cold start, rotation and resume on your own phone, particularly with enlarged text or Android navigation buttons. One additional simulated Android timing check missed the expected bottom gap. Follow-up tests passed, but the cause remains unconfirmed.
- Check the selected player, power-off timing, HDMI switching, volume and app availability with your own equipment. Volume and keyboard controls depend on the configured devices and available services.
- Compare weather values at the same observation time and check air quality units in Home Assistant. Gaps in Recorder history and restarts can leave durations unknown.
- Home Studio edits area profiles using schema 3. It may reformat edited YAML files. Export first if you want to keep comments. Use Profile Management for indexed profiles.
- The offline demo uses simulated devices, environmental readings and a soundbar. It cannot verify hardware behavior, household permissions or Marketplace delivery.

## What changed

- **Scenes and navigation.** The four dock destinations and page arrows remain. The dots show your position in the swipe order. Quick Navigation highlights the current scene or utility page. Layouts adapt to available space and keep chart and list positions separate when a wide screen folds.
- **Lighting and rooms.** Hold Lights to open controls or focus it and press Shift+F10. Expand a room to reveal its controls without toggling anything. Group dimming preserves the active mix. Disabled groups explain why they cannot act. Keyboard focus stays with the group after a toggle and returns to the opening control on dismissal.
- **Entertainment.** Open Remote from Now Playing or its shortcut during playback. Review player switches where confirmation is required. Supported volume and mute controls appear in both Entertainment and Remote. Expanded source and player choices now follow the same visual hierarchy as room controls.
- **Atmosphere and Security.** Inspect a room reading or compare traces. Last Month covers the previous 30 days. Custom includes both selected dates in the Home Assistant time zone. Security groups events by area and distinguishes confirmed changes from uncertain timing.
- **Administration.** Backstage brings Home Studio, diagnostics, profile management and version information together for administrators. A new installation remembers its sidebar route across profile imports. Existing dedicated dashboards keep their original entry points.

[Full change list](CHANGELOG.md) · [Offline example](docs/index.html) · [Configuration](CONFIGURATION.md) · [Simulation results](tests/RESULTS.md)

## Install or update

Choose one method.

- **Manual installation or local review.** Extract the source ZIP. Stage only its `custom_components/ensemble/` directory as a clean replacement. When upgrading, stop Home Assistant, copy the saved `userdata/` into the staged component and put that component under `custom_components/ensemble/` in your Home Assistant configuration directory. Keep the original backup separately.
- **HACS or Marketplace, once the beta is available.** Add `https://github.com/TwoByteLoop/ensemble` as a custom repository of type **Integration**. Opt into pre-releases for Ensemble and confirm that the offered version is **v0.12.0b1** before installing. Leave pre-releases disabled to stay on stable.

Restart Home Assistant and refresh the browser or reopen the Companion app. On a new installation, add the Ensemble integration, open the administrator sidebar entry and visit **Apps → Backstage → Home Studio → Home Check**. Add one scene, review its assignments and apply it. Check the default page, images and device permissions with both administrator and standard accounts. In Backstage, **About** shows the version and profile schema.

An explicit `navigation.sidebar` preference overrides the default for a configured home. Verify a dedicated dashboard works before disabling the sidebar. To re-enable a missing route, set `sidebar: true` under `ensemble.navigation` in the area profile’s `config/common.yaml`, then reload the integration entry or restart Home Assistant.

## Roll back

**For a settings change**, open **Apps → Backstage → Profile Management → Automatic backups**. Select the desired backup, review it and choose **Restore profile**. This replaces the entire profile and leaves the installed code in place.

**For a version rollback**, save beta work separately. Select the previous version in the custom repository or replace the component manually while Home Assistant is stopped. Restore the matching pre-beta `userdata/` and images before starting the older integration. Version 0.11.0 rejects the new `navigation.sidebar` setting. Keep the integration entry installed. Removing it clears Home Assistant stores used by Ensemble.

Restart Home Assistant, refresh the client and check the version, access and controls. Use the full Home Assistant backup if the earlier code and profile cannot be recovered separately.
