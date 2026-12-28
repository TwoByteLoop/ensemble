# Ensemble 0.12.1 regression results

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

The maintenance checks control completion order without arbitrary network delays. Run `python tests/maintenance.py` in the browser environment and `python tests/core_data.py` in the HA environment. The two further demo commands are in [CONTRIBUTING.md](../CONTRIBUTING.md).

## Still requires live verification

Local tests cannot establish physical swipe smoothness, actual command timing, availability of Apple TV focus signals, volume feedback, provider-specific weather or real household history. Check cold start, rotation and resume with the actual phone’s text size, operating system navigation and safe insets. The local tests do not certify GitHub workflows, published release discovery or delivery via HACS.
