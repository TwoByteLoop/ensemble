# Ensemble v0.12.0

**Stable release for Home Assistant Core 2026.12.3 or later.** This release brings Home Studio, updated lighting controls and improved dashboard recovery to the stable channel.

**Already using v0.12.0b3?** The controls, layout and profile format are unchanged. Update to v0.12.0 to follow the stable release. Keep your existing profile.

## Highlights since v0.11.0

- **Home Studio.** Administrators can check assignments, create and preview scenes, then review changes before saving. Home Check is read-only. Home Studio edits schema 3 area profiles. Indexed profiles continue to use Profile Management.
- **Lighting.** Tap Lights once to apply scene defaults or turn the scene lights off. Double-tap to open controls. Slide vertically on the tile or horizontally on a dimmer row. Hold still to check the level. Two quick brightness steps build on each other even before the first response arrives.
- **Navigation.** Swipe down for Quick Navigation. Adjacent scenes are prepared before a swipe. The dock and scene layout adapt to larger text and shorter screens.
- **Entertainment.** Now Playing pairs the app with the current title. Remote and Entertainment offer supported volume controls. Search can follow Apple TV keyboard focus when available. Devices shows connection warnings.
- **Weather and history.** View current conditions and hourly and daily forecasts together. Compare room readings in Atmosphere and inspect grouped contact events in Recent Activity. Recorder gaps can leave durations unknown.
- **Recovery.** The dashboard retries a failed first read, keeps refreshing during sustained activity and ignores outdated replies when a view or account changes. A refresh never repeats a failed device command.

## Upgrade an existing installation

1. Make a full Home Assistant backup. Keep the previous component and a separate copy of its matching `userdata/` folder. An administrator can export an additional private backup through **Apps → Backstage → Profile Management → Export ZIP**.
2. In HACS, open Ensemble and select **v0.12.0**. For stable updates, leave pre-releases disabled. Keep your existing configuration. Importing a ZIP replaces settings and images for the household.
3. Restart Home Assistant and reload the dashboard or reopen the app. Confirm **0.12.0** in **Backstage → About**. Check photos, scene controls, navigation and access for both an administrator and an ordinary household account.

For first-time setup, see the [quick start](QUICK_START.md). For a manual upgrade, stop Home Assistant before replacing the component. Use a clean copy of `custom_components/ensemble/` from this release and retain the saved `userdata/` folder inside it.

## Rollback

Restore the previous integration version and its matching profile together. Version 0.11.0 cannot load profiles containing `navigation.sidebar`, and Beta 1 rejects the optional `weather_location` field. Keep the integration entry installed. Restart Home Assistant and refresh the client. Restore the full backup if needed.

See the [configuration guide](CONFIGURATION.md), [reading guide](READING_THE_CODE.md) and [regression record](tests/RESULTS.md).
