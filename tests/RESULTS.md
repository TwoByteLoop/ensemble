# Ensemble regression results

## Version 0.14.0b6

The [server tests](test_discovery_cases.py) and [browser walkthroughs](test_scene_discovery_ui.py) bring the functional suite to 59 stages. They cover scene scope, separate receiver outputs, typed catalogs, power changes, ignored entries, draft recovery, handoff to the existing setup screens and the temporary diagnostics download. The existing setup and maintenance stages also exercise the [display summary](test_display_setup.py) and [dashboard refresh](test_dashboard_refresh.py).

Use the [qualification procedure](PERFORMANCE.md) for the candidate revision. Simulated equipment and viewport checks cannot confirm physical wiring, actual device reporting or a Companion app upgrade.

## Version 0.14.0b5

Six additional functional stages cover [resumable drafts](test_b5_compose.py), [background portability](test_b5_gallery.py), [guided setup](test_b5_equipment_ui.py), [shared equipment](test_b5_equipment.py), [authenticated equipment commands](test_b5_equipment_ha.py) and [dashboard shortcuts](test_b5_playback.py). These use disposable profiles, synthetic devices and local browsers. Verify the [complete 57-stage run and performance evidence](PERFORMANCE.md) on the exact commit before publishing. Physical input reporting, app launches, audio return, remote control and tuner behavior still need a pilot installation.

## Version 0.14.0b4

The [Compose lab](test_compose.py) checks draft access, live control gating, projection equality, command scope and rollback. The [editor tests](test_rehearsal_ui.py) cover names, zones, icons and audio on phone and desktop. The [activity checks](test_activity_details.py) cover unavailable readings and safety visibility. The [weather checks](test_weather.py) use test data. Verify physical equipment, location permissions and the Companion app on your own devices after backing up.

## Version 0.14.0b3

The [native setup test](test_setup.py) uses disposable Home Assistant data for both installation paths. The [browser checks](test_rehearsal_ui.py) cover review state, selectors, mood preview, room restoration and entertainment discovery using simulated devices. The [transaction tests](test_studio_transactions.py) exercise scene removal and restoration separately from backup rotation. The [signed-in test](test_compose_ui.py) follows the proposed changes through confirmation.

Run [the complete suite](PERFORMANCE.md) against the commit under review. Physical lighting, TV source reporting and supported app launches require a separate check on the target equipment.

## Version 0.14.0b2

The [weather regression](test_weather.py) checks native scrolling before one tap opens the humidity details, then verifies closing and editing the source. The [touch walkthrough](test_touch_walkthrough.py) resolves a single target before sending both taps. The [lab](test_ha_integration.py) observes queued registry events and stalled TV requests. The scripted checks keep the original input and benchmark windows. See the [timing guidance](../CONTRIBUTING.md#timing-and-interaction-checks).

Use the [CI and performance guide](PERFORMANCE.md) to verify the tested commit. The beta preserves the 49-stage local run, both independent demo retests and the five sustained workers. CI also checks the release decision, invalid evidence and public archive identity.

The installed lab tests both account types against matching, outdated and malformed snapshot tokens. The chart test checks whether closed contents remain reachable after garbage collection. Listener measurements include external callbacks owned by the card and separate browser-wide counts. Simulated visibility, device doubles and desktop browsers cannot certify actual mobile background behavior. Check [the saved scene and hardware](../CONFIGURATION.md#check-a-saved-scene) before broad deployment.

## Version 0.14.0b1

Beta coverage uses isolated Home Assistant Core 2026.12.3 installations and Chromium with fictional entities.

- [Report and Compose](test_rehearsal_ui.py) exercises private and summary downloads, the mobile and desktop picker, room order, navigation, two-column selection, TV input assignment, explicit review and stale replies.
- [Compose lab](test_compose.py) checks authorization, device scope, custom moods, Max, profile reload and rollback. With `ENSEMBLE_BROWSER=1` the [signed-in walkthrough](test_compose_ui.py) starts at Welcome, creates a two-room scene, removes the main Lights assignment and checks that Max remains available. The lab rejects unexpected equipment commands.
- The approved public demonstration retains its fictional fixture. No private audit or production device is needed for these tests.

Review the [hardware checks](../CONFIGURATION.md#check-a-saved-scene) and [rollback instructions](../CONFIGURATION.md#storage-and-rollback) before testing on real devices. The local regression runner includes the short benchmark. Hosted validation and extended benchmarks are separate.

## Version 0.13.0

The stable package preserves the application code from [v0.13.0b1](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.13.0b1). The only component files that change are the manifest and the generated version constant. The offline demo uses the same fixture with the stable version number.

The [full dashboard simulation](https://github.com/TwoByteLoop/ensemble/actions/runs/52398630738) and [extended performance benchmarks](https://github.com/TwoByteLoop/ensemble/actions/runs/52400743052) passed on [the beta commit](https://github.com/TwoByteLoop/ensemble/commit/4367941b8573bd9a7032085f2b7d62cce026b949). Those runs cover the shared implementation. Validation of the stable commit is tracked separately in [GitHub Actions](https://github.com/TwoByteLoop/ensemble/actions).

## Version 0.13.0b1

The v0.12.2 source passed the original 46 stages. The beta passed all 48 local stages, including the short performance suite. Both independent offline-demo checks passed. These results use disposable Home Assistant Core 2026.12.3 installations and Chromium with fictional devices.

- [Rehearsal isolation](test_rehearsal.py) checks administrator access, rejected writes, group permissions, missing areas, a recheck and unchanged profile data. It includes 10,000 additional configuration entities.
- [Onboarding and simulation](test_rehearsal_ui.py) checks the first scan, temporary controls, primary choices, cancellation, access loss and late responses on phone and desktop layouts.
- [Signed-in area checks](test_area_ui.py) cover both modes, returning to Home Studio and a standard account receiving HTTP 403.
- [Privacy checks](test_privacy.py) reject unreviewed captures and common side effects in the pilot modules. The public demo fixture is unchanged apart from the release number.

The [beta guide](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.13.0b1) covers installation, manual checks and rollback. Physical devices require separate testing.

## Version 0.12.2

The dashboard bundle and integration logic match [v0.12.2b2](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.2b2). This release updates version metadata, the offline demo version and documentation. The [dashboard simulation](https://github.com/TwoByteLoop/ensemble/actions/runs/52378218803) and [extended benchmarks](https://github.com/TwoByteLoop/ensemble/actions/runs/52377784834) cover that beta build. The [benchmark guide](PERFORMANCE.md) explains the browser measurements and their limits. Phone battery life and network usage require separate device measurements.

## Version 0.12.2b2

The [Atmosphere test](test_atmosphere.py) holds Recorder replies while checking the panel, heading, tabs, time selection, graph area and selected room. All 24 changes passed across four viewport sizes in local Chromium. Shared sensors, late replies, empty history, a failed request and closing during a request also passed. The [Android checklist](https://github.com/TwoByteLoop/ensemble/blob/v0.12.2b2/RELEASE-v0.12.2b2.md#android-checklist) covers physical-device testing.

## Version 0.12.2b1

### Release preparation

The local build regenerated the version module and produced the same dashboard bundle as [Phase 4](https://github.com/TwoByteLoop/ensemble/commit/3a66ba36c4c74b50d256bb9ea27eb4eda8d268f4). Only the version field changed in the offline demo. The checks below used the versioned beta.

| Check | Result |
| --- | --- |
| Package | Build, public files, seven privacy checks and three benchmark contract tests passed. |
| Home Assistant lab | The area example passed with the administrator and standard user signed in. Both reached all seven pages. |
| Offline demo | Both phone and desktop layouts showed 0.12.2b1 in Backstage. Offline navigation, lighting, presentation and Backstage checks passed. |
| Interactions | All 11 maintenance cases passed. The browser completed 16 swipes with no unintended commands, plus dimming and volume checks. |
| Upgrade staging | The staging tool preserved all 15 area and 16 indexed example files byte for byte through upgrade from v0.12.1 and rollback. The backups matched the source directories. Live HACS delivery requires a separate check. |

### Performance evidence before the version update

The [full dashboard simulation](https://github.com/TwoByteLoop/ensemble/actions/runs/52355316984) passed 46 stages and both independent demo checks on Phase 4. The table compares the candidate from each [short benchmark](PERFORMANCE.md) run. In each run, the playback tests covered 240 state messages across the two profiles and both users. The source-list tests covered 300 messages, including simulated hidden views and an artwork case. In those tests, the available apps stayed the same.

| GitHub run | Playback scene replacements | Picker replacements | Duplicate snapshot replies for source lists | Scene replacements for source lists |
| --- | ---: | ---: | ---: | ---: |
| [Phase 1](https://github.com/TwoByteLoop/ensemble/actions/runs/52324988167) | 240 | 120 | 128 | 300 |
| [Phase 2](https://github.com/TwoByteLoop/ensemble/actions/runs/52337488527) | 0 | 0 | 134 | 300 |
| [Phase 3](https://github.com/TwoByteLoop/ensemble/actions/runs/52343501076) | 0 | 0 | 0 | 300 |
| [Phase 4](https://github.com/TwoByteLoop/ensemble/actions/runs/52353316152) | 0 | 0 | 0 | 0 |

The [release notes](https://github.com/TwoByteLoop/ensemble/blob/v0.12.2b1/RELEASE-v0.12.2b1.md#measured-improvements) use the v0.12.1 reference measured alongside Phase 4 on the same runner. That reference returned 142 duplicate snapshots. Counts vary with the timing of rapid changes. In separate tests where available apps actually changed, both users received fresh snapshots and saw the expected choices and titles.

After 24 chart cycles, hosted Chromium 151 showed no net growth in DOM nodes. Local Chromium 143 retained extra nodes on both Phase 3 and Phase 4. Check repeated chart use, resume behavior and battery consumption on a phone using the [Android checklist](https://github.com/TwoByteLoop/ensemble/blob/v0.12.2b1/RELEASE-v0.12.2b1.md#android-checklist).

## Version 0.12.1 baseline

The public playback artwork update passed the original 42 stages. The final local run passed 45 stages, including the package check, negative privacy tests and playback artwork tests. The latter use generated in-memory pictures and exercise all 11 example apps, the two player paths, square and wide images, legacy artwork and the return to neutral symbols.

The preview and README image use the public example. The static checks cover file contents, drawing instructions and the complete public preview. These checks supplement manual review. They cannot determine whether someone has permission to publish an image.

## Version 0.12.0 baseline

Version 0.12.0 passed the 42-stage local regression suite. Its dashboard bundle matched v0.12.0b3 byte for byte.

## Beta 3 baseline

**42 of 42 local simulation stages passed.** The tagged Beta 2 baseline passed its original 39 stages. The expanded runner adds the delayed-reply browser suite and two existing entertainment suites. The timer regression runs inside the core data stage.

The runs used Home Assistant Core 2026.12.3, frontend 20261125.7, Python 3.14.11 for Home Assistant, Playwright 1.62.0 and Chromium 143.0.7499.0. The browser tests used CHROMIUM_PATH. The integration ran in temporary Home Assistant instances with simulated entities.

| Coverage | Local result |
| --- | --- |
| Timing and session changes | Nine offline browser cases and one integration timer case failed on the tagged Beta 2 code and passed with the fixes. Covered pending updates, startup retry, profile and lights-off reviews, stale history and chart replies, brightness steps and disconnect cleanup. |
| Profiles and recovery | 11 configuration tests, 16 update tests, 12 schema 3 tests. Starter setup, failed updates, rollback, administrator checks and stale changes passed. |
| Signed-in operation | Administrator and standard users reached all seven authorized pages of the area example. Restricted actions, revoked access and recovery were exercised. |
| Reference layouts | Both the indexed and area suites passed 63 views and nine reference comparisons each. |
| Portrait scenes and type | 390 scene layouts, including safe areas and 120% type. 410 layout checks covered 5,780 targets in the bundled demo. The dock passed four selections across 40 layouts through 200% text. |
| Navigation | Verified swipe reversal, promotion of adjacent pages, interrupted navigation, reduced motion, slider isolation and the first tap after a swipe. |
| Lighting | Verified scene defaults and Off, menu without toggle, hold without a write, live 35% → 55% → 35% changes from different touch positions, delayed replies, rate limiting and final delivery. On/off groups excluded from dimming. Extra room lights surfaced without joining the scene. |
| Entertainment | 11 server safeguard tests and 21 browser confirmation checks. Checked app and title updates, connection warnings, keyboard focus and manual entry, absolute and step volume, cancellation, mute, TV fallback and external feedback. |
| Weather and Atmosphere | Checked conditions, hourly and daily forecasts, reviewed source and label changes, fallback, chart modes, inspection, gaps and calendar boundaries. |
| Security | 28 core data tests, 324 simulated occupancy combinations, retained Recorder history, permission changes, handoffs and gaps. All six detail tables kept the Duration heading aligned across ten layouts. |
| Upgrade staging | Used the staging utility on two copies of the tagged Beta 2 component. All 15 files in the area demo and 16 files in the indexed example matched byte-for-byte in the Beta 3 candidates. Both backups matched the entire original trees. |
| Extra checks outside the 42 stages | Keyboard access, group boundaries, layout and text sizing passed in the separate lighting and presentation retests on the bundled demo. |

## Readability regression procedure

Use the full regression suite on a clean copy after each set of changes. First check the Python and stylesheet organization against the original generated card. Next check JavaScript naming and the regenerated card. Finally exercise the extracted handlers and screen builders together. The fixed layout references remain independent of the candidate. Compare the bundled preview to the starting Beta 3 preview with the same simulated data, time, fonts, device scale and viewport.

## Reproduce

Follow [the contributor instructions](../CONTRIBUTING.md) to set up the Home Assistant and browser environments. Run `python tests/run_regression.py`, `python build.py --check` and `python tests/validate_release.py` from the project root. The packaged offline example contains the generated card and simulated data.

The maintenance checks control completion order without arbitrary network delays. Run `python tests/test_delayed_replies.py` in the browser environment and `python tests/test_occupancy.py` in the HA environment. The two further demo commands are in [CONTRIBUTING.md](../CONTRIBUTING.md).

## Still requires live verification

Local tests cannot establish physical swipe smoothness, actual command timing, availability of Apple TV focus signals, volume feedback, provider-specific weather or real household history. Check cold start, rotation and resume with the actual phone’s text size, operating system navigation and safe insets. The local tests do not certify GitHub workflows, published release discovery or delivery via HACS.
