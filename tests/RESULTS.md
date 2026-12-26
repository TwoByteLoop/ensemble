# Ensemble 0.11.0 regression results

Local validation on December 26, 2026 used Home Assistant Core 2026.12.3, frontend 20261125.7, Python 3.14.11 and Playwright 1.62.0 with Chromium 143.0.7499.0. The browser was provided through CHROMIUM_PATH.

## Public demo and compatibility fixtures

| Coverage | Local result |
| --- | --- |
| Profiles and receivers | 11 tests, including opt-in wake and protecting active inputs |
| Upgrade and recovery | 16 tests, including failed swaps, backup failure and rollback |
| Schema 3 | 10 tests, including optional settings, invalid options and profile round trips |
| Starter | No initial device targets. Setup protected by HA administrator access |
| Integration | Authenticated images, registry changes, Repairs, import, restore, service restrictions, permission checks and persistence |
| Occupancy | 324 combinations in the service lab plus effective area and aggregate tests |
| Signed-in dashboard | Administrator and standard users. Recorder preserved repeated changes while skipping gaps. Native calendar mounted. |
| Public example | 18 areas, four scenes, 24 configured controls ready and six security categories |
| Lighting | Full-surface touch dimming, group isolation, native recall, min/max, lone active lamp, switch-only exceptions and delayed reports |
| Interaction | 116 behavior checks each for the compatibility fixture and the area demo. No unhandled page errors or unexpected network calls |
| Layout | Seven pages at nine sizes, 63 views per fixture. All nine responsive comparisons passed for each |
| Navigation | Dismissal, one-tap navigation, touchpad, keyboard, account isolation, return timeout and long titles |
| Household features | Aligned tables, missing and zero readings, room and floor overlays, source deduplication, scrolling, touch inspection and history filters |
| Standalone demo | Phone and desktop checks with outside network traffic blocked |

## Visual criteria

The responsive geometry checks use the frozen nine-size reference. Screens at least 790 CSS pixels high also use the original tall-screen baseline. The 12 pixel samples cover remote top buttons, the dotted touchpad, transport row and track. The existing tolerance is 2.5 CSS pixels for responsive geometry and less than 2.7% of sampled pixels with a channel difference over 12. The suite rejects the discarded control pattern as a negative control. These checks cover specific controls and layout properties. They do not establish pixel equality for entire pages or different display engines.

## Reproducing the checks

Follow the [regression procedure](../CONTRIBUTING.md#regression-procedure). The 21-stage runner includes the new release UI checks. Keep all published screenshots and previews based on simulated public data.

The HA lab uses temporary storage, short-lived accounts, SQLite Recorder and simulated devices. Real dimmer confirmation time, HDMI-CEC wake, platform vibration, installed calendar content, third-party plugins and live hosting require separate checks. Local HACS validation uses simulated downloads. No remote release or live installation is part of the test.
