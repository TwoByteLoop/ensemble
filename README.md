# Ensemble

An in-room dashboard and local Home Assistant integration. Use one screen for lighting, fans, entertainment and household status. Each scene can cover multiple areas. A dotted touchpad, playback controls and an optional Live TV keypad share the same remote.

**Free for personal household use** under the [Ensemble Personal Use License 1.0](LICENSE). Commercial rights are reserved. Private modifications and unpaid help are allowed. Paid setup or support, bundled systems, business use and commercial distribution need prior written permission from the [original publisher](https://github.com/TwoByteLoop). Use the contact information on the publisher’s profile. Please share the official link and keep negotiations private.

**[Try the interactive demo](https://twobyteloop.github.io/ensemble/)** · [Configuration guide](CONFIGURATION.md) · [Design and regression tests](tests/RESULTS.md) · [Release notes](CHANGELOG.md)

The self-contained demo uses fictional devices and simulated actions. It needs no Home Assistant login. Save [the HTML file](docs/index.html) and open it in a browser for offline use. No telemetry or external assets are required.

[![Main screen, Entertainment and the Apple TV touchpad in the interactive demo](assets/preview.webp)](https://twobyteloop.github.io/ensemble/)

## Updating an existing installation

Version 0.11.0 adds full-button dimming, page resume, Recorder-backed Recent Activity, interactive Atmosphere charts and remote feedback. It keeps schema 3 and your existing YAML. Existing indexed profiles retain their permissions and format. New profiles use schema 3. [Read the upgrade notes](CONFIGURATION.md#profile-management-and-updates) before moving to automatic discovery. Existing settings and backgrounds remain under `custom_components/ensemble/userdata/`. Keep an independent backup before updating. A normal update needs no profile import. Use **Replace profile** only when you intend to replace the existing files.

[Quick start](QUICK_START.md) · [Prerequisites](PREREQUISITES.md) · [Prepare Home Assistant](HOME_ASSISTANT_SETUP.md) · [Icon reference](ICONS.md)

## Try the controls

| Gesture | Result |
| --- | --- |
| Swipe down from the top | Pick The Mainstay, The Retreat, The Study or The Lounge. Swipe up to close. |
| Swipe up from the bottom | View the current scene’s lights, devices and entertainment. Swipe down to close. |
| Swipe left or right | Move between pages. |
| Tap or drag Lights | Tap to toggle. Drag vertically on a scene or horizontally across a dimmer or group row. The three dots open the lighting menu. |
| Tap a chart | Inspect a recorded hour. Drag to compare another time. |
| Swipe up on All Rooms or Security | Open What’s On or Recent Activity, respectively. |
| Tap Now Playing | Open the active remote. Swipe on the pad for directions, tap the center to select. |
| Use a mouse or keyboard | Use the page arrows, the dock and Remote. Down opens navigation, Up opens controls and Escape steps back. |

## Install

**[Add to Marketplace](https://my.home-assistant.io/redirect/marketplace_repository/?owner=TwoByteLoop&repository=ensemble&category=integration)** or follow the manual steps below. This source-available edition uses a custom repository. It is ineligible for the default HACS catalog under its current terms. Read the [license](LICENSE) before installing.

The minimum supported version for this release is Home Assistant Core 2026.12.3. Back up Home Assistant before installing. A real installation controls real devices.

1. Open **Settings → Marketplace → Add from link**. Connect GitHub if prompted. Enter `https://github.com/TwoByteLoop/ensemble`, choose **Integration** and add the repository. Open Ensemble and install it. For manual installation, copy only [custom_components/ensemble](custom_components/ensemble/) into the Home Assistant configuration directory under `custom_components/ensemble/`.
2. Restart Home Assistant. Open [Add Ensemble](https://my.home-assistant.io/redirect/config_flow_start/?domain=ensemble) or **Settings → Devices & services → Add integration → Ensemble** and confirm. Refresh the browser or reopen the Companion app.
3. Create an empty dashboard under **Settings → Dashboards**. Open **Edit → Raw configuration editor**, paste [examples/dashboards/dashboard.yaml](examples/dashboards/dashboard.yaml) and save. The integration registers the card. Keep the normal dashboard accessible while testing. [Kiosk mode](examples/dashboards/dashboard-kiosk.yaml) is optional and requires the separate Kiosk Mode frontend plugin.
4. Open **Apps → Setup & Diagnostics**. The first installation creates an administrator-only starter with no device targets. Choose **Profile Management → Import ZIP** to review a trusted profile, or follow [Add your first scene](CONFIGURATION.md#add-a-first-scene-to-the-neutral-starter) to configure a room. Review visible lights and fans and HA permissions before enabling discovery. See the [quick start](QUICK_START.md).

## Your configuration

Edit **`/config/custom_components/ensemble/userdata/config/`** in File editor or Studio Code Server. Place private photos in **`/config/custom_components/ensemble/userdata/backgrounds/`**. Some editors show the configuration root as `/homeassistant`. The [demo files](examples/demo/config/) illustrate the format. The starter files in `defaults/` ship with the code and can change during an update.

Choose **Apps → Setup & Diagnostics → Reload configuration** after changing YAML or photos. No rebuild, extra dashboard resource, public image folder or edit to `configuration.yaml` is needed.

## Updates and support

Marketplace and HACS use `persistent_directory` to preserve `userdata/` during upgrades. Keep an independent backup of that whole folder before switching from a manual install, updating, rolling back or removing files. After code changes, restart Home Assistant and refresh the dashboard. Schema 1 profiles upgrade automatically at startup with a verified backup. To save an independent copy, choose **Apps → Setup & Diagnostics → Profile Management → Export ZIP**. See [storage and rollback](CONFIGURATION.md#storage-and-rollback).

For a problem, check native Repairs and Ensemble’s administrator-only Execution History. [Report an issue](https://github.com/TwoByteLoop/ensemble/issues) using a fictional example, version numbers and a redacted error. Keep real household files, pictures, logs and dashboard exports private.

## Development and licensing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the build, local HA lab and validation workflows. The [personal-use terms](LICENSE) travel with the component and the HTML demo. Third-party materials have their own [credits](credits/NOTICE.txt). This project is independent of Home Assistant and the products it can control.
