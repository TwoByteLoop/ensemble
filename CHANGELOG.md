# Ensemble releases

[GitHub Releases](https://github.com/TwoByteLoop/ensemble/releases) · [Install or update](CONFIGURATION.md#install-or-update) · [Roll back](CONFIGURATION.md#storage-and-rollback)

## 0.14.0b6

**Beta build · Entertainment discovery and equipment selection**

- Start [Discovery](CONFIGURATION.md#discover-equipment) in **Compose → Add Entertainment**. Turn on equipment and scan again to build up details across scans. Discovery sends no device commands.
- Check source labels, remote availability and searchable app and channel lists where supported. Ignore an entry for this scene or restore it later.
- Choose devices and separate audio outputs by room. Continue into the existing setup with **Connections**. Keep unresolved choices in the draft. Existing systems and everyday Entertainment controls retain the beta 5 workflow.
- Review and download a local JSON summary with **Export Diagnostics** during beta testing. Sharing is optional.
- Restore the background gallery, clarify location labels and improve switch controls and the TV setup summary. Retry failed local draft saves before closing. An open beta 5 dashboard may need one initial reload after updating.

## 0.14.0b5

**Beta · Compose and shared entertainment**

- Choose from seven scene backgrounds or use your own photos. Preview a change before applying it.
- Add controls from your rooms, resume unfinished work and discard one task without losing the scene. Reorder saved scenes separately from the opening scene.
- Adjust the opacity and blur of scene controls and menus in **Backstage → Appearance**.
- Set up a display, audio system or player first. Reuse confirmed connections in another scene, choose streaming apps and favorite channels, then try a shortcut with **Test Your Setup**.
- Export a private profile before upgrading. Keep the previous export if you need to [roll back](CONFIGURATION.md#storage-and-rollback) after saving a new equipment configuration.

## 0.14.0b4

**Beta · Scene controls and household status**

- Browse controls alphabetically within each room. Longer labels fit smaller phones. Drag rooms into priority order and arrange as many Nearby shortcuts as you need.
- Group lights into optional zones, simplify names per scene and choose mood icons. A single heading follows your room and zone when scrolling.
- Duplicate an existing scene, preview a draft on different screen sizes and recheck missing devices in place. Live Controls starts off and requires confirmation.
- Configure reusable Audio Systems in Backstage. Link compatible Home Assistant commands to the scene’s selected output and volume controls.
- See device-specific summary icons and unavailable readings in What’s On. Active or unavailable Safety and Security readings stay visible with timing when known.
- Keep the home forecast or choose a city or Current Location on this device. Optional local forecasts use [Open-Meteo](https://open-meteo.com/). See [weather privacy](CONFIGURATION.md#weather).
- Export a private profile before upgrading. See [setup and rollback](CONFIGURATION.md#storage-and-rollback) before saving new settings or operating live controls.

## 0.14.0b3

**Beta · Onboarding and scene management**

- Welcome new and returning administrators with separate setup messages and a hexagon sidebar icon.
- Explore Overture and a full-page Rehearsal with searchable notes, local review markers and a direct return to the list.
- Edit rooms and preview lighting moods, including Focus. Identify TV inputs, match remotes and arrange streaming apps.
- Change swipe order and the opening scene independently. Restore a deleted scene with Undo.
- Identify profile exports by home and local time. See [setup and live preview](CONFIGURATION.md#compose) before testing on real devices.

## 0.14.0b2

**Beta · Performance, Stability & CI Optimization**

- Name tests by feature. Wait for forecast scrolling, dashboard transitions and Home Assistant updates before checking the results. Keep gesture timing and benchmark workloads intact.
- Background refreshes can acknowledge an unchanged authorized dashboard without retransmitting the full view. Account and device access checks still run on every request.
- Release closed chart contents before replacing the sheet. Track external listeners separately from browser-wide counts.
- Run dashboard tests, paired comparisons and sustained workloads independently. Verify the exact evidence in one readiness report. Compare both paths before selecting optimized mode.
- Keep current profiles and onboarding behavior. See the [test guide](tests/PERFORMANCE.md) and [rollback instructions](CONFIGURATION.md#storage-and-rollback).

## 0.14.0b1

**Beta · [Rehearsal](CONFIGURATION.md#rehearsal) and [Compose](CONFIGURATION.md#compose)**

- Report-only Rehearsal with on-demand comparisons and two local download options.
- Compose for ordered room selection, readings, backgrounds, lighting, fans, labelled switches and entertainment. Ensemble pickers replace native dropdowns in the new flow.
- Independent button groups, up to five custom moods and a scene-wide Max. Optional live tests operate lights, fans and switches.
- Administrator review, profile backup and explicit activation. Use Scene Management to edit composed scenes. Restore a compatible profile before downgrading.

## 0.13.0

**Stable release · [Rehearsal and onboarding](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.13.0)**

- New administrators can try a simulated dashboard from Welcome before configuring a room. Existing installations keep their profile and opening page.
- Administrators can review saved scenes or preview a fresh setup. The checklist separates control choices, offline devices and optional improvements.
- Rehearsal checks the home on request. Exiting discards preview choices. Home Studio and Profile Management remain separate live tools.

The runtime behavior matches v0.13.0b1. No profile migration is required when upgrading from v0.12.2 or v0.13.0b1.

## 0.13.0b1

**Beta · [Read-only Rehearsal pilot](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.13.0b1)**

- Start from Welcome after adding the integration. Existing dashboards keep their normal opening page.
- Review saved scenes or try suggested scenes with simulated controls. Review missing areas, monitored devices and optional improvements separately.
- Restrict the local audit to administrators and discard its results on exit. Keep the offline demo and automated tests fictional.

## 0.12.2

**Stable release.** [Installation, update and rollback](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.2).

- Keep Atmosphere chart headings, measurements and time controls in place while loading history. Preserve the highlighted room when its readings are available.
- Keep the scene and open controls in place when only playback position changes.
- Skip dashboard requests and redraws for Apple TV source-list changes that leave the available apps unchanged.
- Add automated performance checks and coverage for delayed and out-of-order chart replies.

## 0.12.2b2

**Opt-in Atmosphere beta.** [Installation, test steps and rollback](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.2b2).

- Keep the panel, heading and controls in place as chart history loads. Show progress inside the graph and update the results when the matching request returns.
- Follow the highlighted room across measurements even when sensors are shared or room order changes. Use an available line if the selected room lacks data.
- Exercise delayed and out-of-order history replies in the full dashboard simulation.

## 0.12.2b1

**Opt-in performance beta.** Keep your current profile and dashboard routes. [Measurements, installation, rollback and Android checklist](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.2b1).

- Add repeatable [performance benchmarks](tests/PERFORMANCE.md) for playback, traffic, controls and recovery. GitHub Actions compares beta pushes with v0.12.1.
- Keep the current scene and open controls in place when only the playback position advances.
- Skip an extra dashboard request when changes to an Apple TV source list leave the configured app choices unchanged.
- Skip the matching scene and panel redraws while retaining the latest Home Assistant state. Refresh available apps when the choices change.

## 0.12.1

[Update and rollback instructions](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.1)

- Replace the built-in service and player emblems with neutral playback symbols. Use original screen-sharing symbols for Cast and AirPlay. Keep app names, commands, controls and existing profile formats.
- Prefer household-supplied artwork on the scene, Remote and detail view. Preserve separate wide and square logos.
- Refresh the offline demo and README image. Check published examples, artwork and the complete demo data against reviewed copies before release.

## 0.12.0

**Stable release for Home Assistant Core 2026.12.3 or later.** [Upgrade instructions and rollback](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.0).

- Set up and review scenes in Home Studio. Use Home Check to spot missing assignments before saving.
- Tap Lights for defaults or Off, double-tap for the menu, and slide to dim the active lights together.
- Navigate scenes with smoother transitions and layouts that adapt to larger text. Review current and upcoming weather, room history and grouped security events.
- Follow the current app and title in Entertainment and Remote. Use the volume control supported by the selected device.
- Recover from an unsuccessful first dashboard read and ignore stale replies after a panel or account changes.
- Keep the existing Beta 3 controls and profile formats. This release updates the version and documentation for the stable channel.

## 0.12.0b3

**Maintenance beta.** Keep the Beta 2 profile. [Changes, limits and rollback](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.0b3).

- Recover the first dashboard read and keep continuous activity from postponing a scheduled refresh.
- Keep older replies from replacing current history, room readings and profile interactions. Reset unfinished station text, side panels and pending reviews on disconnect.
- Accumulate rapid brightness steps and separate scene preset timers from dashboard and registry updates.
- Add a [beginner’s guide](READING_THE_CODE.md), inline explanations and regression cases for timing, session changes and entertainment controls.
- Clarify local names, separate profile checks and split long card methods. Organize CSS in its original order and add walkthroughs for dimming, remote gestures and profile review.

## 0.12.0b2

**Opt-in beta.** Keep your current profile when updating. Save a matching backup for rollback before using the optional weather label. [Changes, limits and rollback](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.0b2).

- Fit ordinary portrait scenes to the available height, prepare adjacent scenes for swipes and reflow navigation at large text sizes.
- Tap Lights once for the defaults or Off, double-tap for controls and slide for live relative dimming. Keep on/off groups and unassigned room lights outside brightness commands. Show assignment guidance in Backstage.
- Pair app icons with fresh titles, surface connection warnings on device cards and simplify Remote search. Use numeric volume sliders appropriate to the target. Remove the inactive haptic toggle.
- Restore the compact forecast, location fallback, adaptive Atmosphere plots and Recent Activity timeline. Fit Duration headings and recover occupancy times from retained Recorder history when available.

## 0.12.0b1

**Opt-in beta.** Back up Home Assistant and save the original profile before updating. Keep your current profile for a code upgrade. Version 0.11.0 needs a compatible pre-beta profile for rollback. [Known limits, installation and rollback](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.0b1).

- Keep the existing dock, page arrows and swipe order. Read-only position dots and Quick Navigation show where you are, including All Rooms, Apps and Security.
- Align menu titles, control icons and state labels. Improve contrast over bright photos and keep service names intact in narrow Apps panes. Use consistent insets and guides for expanded controls.
- Hold Lights or use Shift+F10 for lighting controls. Expand a physical room to see its devices. Explain disabled lighting groups and retain keyboard focus when toggling and closing controls.
- Keep the active lighting mix when dimming. Separate scene controls, physical areas and filtered activity counts.
- Preserve the latest chart scroll position across a fold, including when the viewport changes before the browser reports the scroll. Keep Last Month at a rolling 30 days and interpret Custom dates in the Home Assistant time zone.
- Group security status and occupancy by area. Distinguish uncertain timing from confirmed changes. Restore the common size for drawn category icons and retain native Home Assistant artwork.
- Open Remote from Now Playing or the Remote shortcut. Confirm required player changes. Keep volume and mute in Entertainment and Remote when supported. Keep an unavailable keyboard disabled.
- Consolidate administration in Backstage. Add Home Studio, a read-only Home Check, scene review and verified backup handling. Keep a fresh installation’s sidebar accessible after a profile import without duplicating an existing dedicated dashboard.
- Validate beta and release-candidate versions. Expand tests for signed-in controls, profile recovery, adaptive layouts, lighting and chart interaction.

## 0.11.0

- Dim directly on a light tile or row. Group dimming preserves the active mix and leaves binary controls alone. A single active light now makes the whole group eligible for Off.
- Resume the previous page when returning from another dashboard. The default timeout is 30 minutes per user and browser.
- Locate open sensors by area and review confirmed changes over the last 48 hours using Home Assistant Recorder. Filter the timeline by category. Occupancy remains aggregated by area.
- Compare climate readings on aligned tables and inspect hourly traces over 24 hours, 72 hours, 7 days or 30 days. The fixed Attic and Outside comparison has been removed from area profiles.
- Read longer titles, inspect Now Playing from the remote and enable optional haptic feedback. Off cancels a pending launch. Compatible displays can opt in to player-assisted wake.
- Retain Home Assistant names and identifiers while using concise control labels. Unassigned rooms remain available without increasing the floor count.

**Upgrade** — Keep your existing profile. The integration reads optional settings without rewriting schema 3 YAML. See [Configuration](CONFIGURATION.md#optional-navigation-and-chart-settings) for defaults and overrides.

## 0.10.0

Initial public release with scene navigation, area discovery, lighting presets, entertainment, Atmosphere, security, app groups and profile management.
