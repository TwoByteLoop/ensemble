# Ensemble 0.12.0b2 regression results

**39 of 39 local simulation stages passed on December 27, 2026.** The runs used Home Assistant Core 2026.12.3, frontend 20261125.7, Python 3.14.11 for Home Assistant, Playwright 1.62.0 and Chromium 143.0.7499.0. The browser tests used CHROMIUM_PATH. The integration ran in temporary Home Assistant instances with simulated entities.

| Coverage | Local result |
| --- | --- |
| Profiles and recovery | 11 configuration tests, 16 update tests, 12 schema 3 tests. Starter setup, failed updates, rollback, administrator checks and stale changes passed. |
| Signed-in operation | Administrator and standard users reached all seven authorized pages of the area example. Restricted actions, revoked access and recovery were exercised. |
| Reference layouts | Both the indexed and area suites passed 63 views and nine reference comparisons each. |
| Portrait scenes and type | 390 scene layouts, including safe areas and 120% type. 410 layout checks covered 5,780 targets in the bundled demo. The dock passed four selections across 40 layouts through 200% text. |
| Navigation | Verified swipe reversal, promotion of adjacent pages, interrupted navigation, reduced motion, slider isolation and the first tap after a swipe. |
| Lighting | Verified scene defaults and Off, menu without toggle, hold without a write, live 35% → 55% → 35% changes from different touch positions, delayed replies, rate limiting and final delivery. On/off groups excluded from dimming. Extra room lights surfaced without joining the scene. |
| Entertainment | Checked app and title updates, connection warnings, keyboard focus and manual entry, absolute and step volume, cancellation, mute, TV fallback and external feedback. |
| Weather and Atmosphere | Checked conditions, hourly and daily forecasts, reviewed source and label changes, fallback, chart modes, inspection, gaps and calendar boundaries. |
| Security | 27 core data tests, 324 simulated occupancy combinations, retained Recorder history, permission changes, handoffs and gaps. All six detail tables kept the Duration heading aligned across ten layouts. |
| Installation | Exercised clean startup, restart, update, rollback and re-update with a local HACS installer and simulated repository responses. Area and indexed profile contents survived byte-for-byte. Checked the incompatible optional weather label on downgrade. |

## Reproduce

Follow [the contributor instructions](../CONTRIBUTING.md) to set up the Home Assistant and browser environments. Run `python tests/run_regression.py`, `python build.py --check` and `python tests/validate_release.py` from the project root. The packaged offline example contains the generated card and simulated data.

## Still requires live verification

Local tests cannot establish physical swipe smoothness, actual command timing, availability of Apple TV focus signals, volume feedback, provider-specific weather or real household history. Check cold start, rotation and resume with the actual phone’s text size, operating system navigation and safe insets. The local tests do not certify GitHub workflows, published release discovery or delivery via HACS.
