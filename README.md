# Ensemble

**v0.12.2b2 · Opt-in performance beta for Home Assistant Core 2026.12.3 or later**

Atmosphere keeps the chart controls in place while history loads and follows your selected room across measurements. This beta also includes the playback and dashboard request improvements from beta 1. Back up Home Assistant and keep your current profile in place. [Review the results, update steps and Android checklist](RELEASE-v0.12.2b2.md) before installing. The [bundled demo](docs/index.html) previews this beta. The hosted demo follows the default branch.

An in-room dashboard and local Home Assistant integration. Use one screen for lighting, fans, entertainment and household status. Each scene can cover multiple areas. A dotted touchpad, playback controls and an optional Live TV keypad share the same remote.

**Free for personal household use** under the [Ensemble Personal Use License 1.0](LICENSE). Commercial rights are reserved. Private modifications and unpaid help are allowed. Paid setup or support, bundled systems, business use and commercial distribution need prior written permission from the [original publisher](https://github.com/TwoByteLoop). Use the contact information on the publisher’s profile. Please share the official link and keep negotiations private.

**[Try the interactive demo](https://twobyteloop.github.io/ensemble/)** · [Configuration guide](CONFIGURATION.md) · [Design and regression tests](tests/RESULTS.md) · [Release notes](CHANGELOG.md)

**New to JavaScript?** [Follow one lamp button from the screen to Home Assistant and back](READING_THE_CODE.md). The walkthrough uses the same fictional devices as the demo.

The self-contained demo uses fictional devices and simulated actions. App names appear as text. A neutral waveform represents playback unless you supply [your own artwork](CONFIGURATION.md#entertainment-and-local-logos). It needs no Home Assistant login. Save [the HTML file](docs/index.html) and open it in a browser for offline use. No telemetry or external assets are required.

[![Main screen, Entertainment and the Apple TV touchpad in the interactive demo](assets/preview.webp)](https://twobyteloop.github.io/ensemble/)

## Updating an existing installation

Back up your Home Assistant installation and export your profile before updating. This release retains schema 3, custom images and indexed profiles. A normal code upgrade uses the existing `userdata/` directory. Importing a profile replaces settings and images for the entire household.

With enlarged text, the dock can use two rows and short scenes can scroll to keep every action reachable. After updating, check the dock above your phone’s navigation bar, including after rotation and resume. Confirm permissions with both administrator and household accounts. A new installation remembers the starter sidebar after importing a profile. Existing dedicated dashboards keep their routes. See [sidebar access](CONFIGURATION.md#sidebar-access) to override the default.

[Quick start](QUICK_START.md) · [Prerequisites](PREREQUISITES.md) · [Prepare Home Assistant](HOME_ASSISTANT_SETUP.md) · [Icon reference](ICONS.md)

## Try the controls

| Gesture | Result |
| --- | --- |
| Swipe down from the top | Quick Navigation shows All Rooms, Apps and Security above the scene list. The current destination is marked. Swipe up to close. |
| Swipe up on a scene | Expand a room to see its lights and other devices. Tap the blurred background or swipe down to close. |
| Swipe left or right | Move between pages. The dots show your position. Use the arrows to step through the same order. |
| Tap Lights | A single tap applies scene defaults when all scene lights are off or turns them off when any are on. Double-tap to open the menu. Tap **Check lights** to inspect a problem. |
| Adjust a dimmer | Hold to see the current level. Slide vertically on the Lights tile or horizontally on a dimmer or group row. Brightness changes as you move. Release to return to the normal view. |
| Tap Weather | See current conditions, the next hours and the daily forecast together. Tap the conditions to expand them. In an area profile, administrators can hold the location to edit the shared label or source. |
| Open Atmosphere | Tap a room for readings or the chart beside a floor to compare rooms. Drag the chart to inspect an hour. Reset returns to the latest reading. |
| Explore Recent Activity | Choose a category to filter the timeline. Tap a grouped entry to see each contact and time. |
| Swipe up on All Rooms or Security | Open What’s On or Recent Activity, respectively. |
| Tap Now Playing or Remote | Open the active remote. Swipe on the pad for directions and tap the center to select. Entertainment and Remote share a volume slider and supported mute controls. The slider shows a percentage or, for step-only equipment, the number of steps to send on release. |
| Switch apps | The selected icon appears immediately. Program details appear when the player reports them. Tap the title in Remote for full details. |
| Search on the TV | Select a search field on Apple TV with Remote open. When focus is available, the text panel opens automatically. For Google TV or manual entry, select the TV field first and tap the keyboard button. |
| Check Devices | Review player and TV controls. A warning appears on the affected device when it loses its connection. |
| Use a keyboard | Focus Lights and press Shift+F10 for lighting controls. Escape steps back. On the main scene, Down opens navigation and Up opens controls. |

## Install

**[Add to Marketplace](https://my.home-assistant.io/redirect/marketplace_repository/?owner=TwoByteLoop&repository=ensemble&category=integration)** or follow the manual steps below. This source-available edition uses a custom repository. It is ineligible for the default HACS catalog under its current terms. Read the [license](LICENSE) before installing.

A real installation controls real devices. For stable updates, leave pre-releases disabled. To test this beta after publication, enable pre-releases for Ensemble and confirm **v0.12.2b2** before installing. See the [installation and rollback guide](RELEASE-v0.12.2b2.md#install-or-update).

1. Open **Settings → Marketplace → Add from link**. Connect GitHub if prompted. Enter `https://github.com/TwoByteLoop/ensemble`, choose **Integration** and add the repository. Open Ensemble and install it. For a new manual installation, copy only [custom_components/ensemble](custom_components/ensemble/) into the Home Assistant configuration directory under `custom_components/ensemble/`.
2. Restart Home Assistant. Open [Add Ensemble](https://my.home-assistant.io/redirect/config_flow_start/?domain=ensemble) or **Settings → Devices & services → Add integration → Ensemble** and confirm. Refresh the browser or reopen the Companion app.
3. On a fresh installation, open **Ensemble** from the administrator sidebar. Visit **Apps → Backstage → Home Studio → Home Check**. Verify area assignments, add a scene and review the changes before applying them. To replace the entire setup with a trusted profile, use **Backstage → Profile Management → Import ZIP**. Restart and refresh before checking household access.
4. Existing dashboard routes stay in place. For a dedicated dashboard, create a dashboard under **Settings → Dashboards** and paste the [example](examples/dashboards/dashboard.yaml) in the raw configuration editor. Keep the normal dashboard accessible. The optional [kiosk example](examples/dashboards/dashboard-kiosk.yaml) requires Kiosk Mode.

## Your configuration

Edit **`/config/custom_components/ensemble/userdata/config/`** in File editor or Studio Code Server. Place private photos in **`/config/custom_components/ensemble/userdata/backgrounds/`**. Some editors show the configuration root as `/homeassistant`. The [demo files](examples/demo/config/) illustrate the format. The starter files in `defaults/` ship with the code and can change during an update.

Choose **Apps → Backstage → Reload configuration** after changing YAML or photos. No rebuild, extra dashboard resource, public image folder or edit to `configuration.yaml` is needed.

## Updates and support

Marketplace and HACS use `persistent_directory` to preserve `userdata/` during upgrades. Keep an independent backup of that whole folder before switching from a manual install, updating, rolling back or removing files. After code changes, restart Home Assistant and refresh the dashboard. Schema 1 profiles upgrade automatically at startup with a verified backup. Administrators can save an independent copy under **Apps → Backstage → Profile Management → Export ZIP**. Find the installed version and profile schema under **Backstage → About**. See [storage and rollback](CONFIGURATION.md#storage-and-rollback).

For a problem, check native Repairs and Ensemble’s administrator-only Execution History. [Report an issue](https://github.com/TwoByteLoop/ensemble/issues) using a fictional example, version numbers and a redacted error. Keep real household files, pictures, logs and dashboard exports private.

## Development and licensing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the build, local HA lab and validation workflows. The [personal-use terms](LICENSE) travel with the component and the HTML demo. Third-party materials have their own [credits](credits/NOTICE.txt). This project is independent of Home Assistant and the products it can control.
