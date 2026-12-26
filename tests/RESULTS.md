# Ensemble 0.10.0 regression results

Local validation on December 25, 2026 used Home Assistant Core 2026.12.3, frontend 20261125.7, Python 3.14.11 and Playwright 1.62.0 with Chromium 143.0.7499.0. The browser executable was provided through CHROMIUM_PATH. The workflow can install its own browser.

## Public example and compatibility fixtures

| Coverage | Local result |
| --- | --- |
| Profiles and receivers | 10 tests passed |
| Upgrade and recovery | 16 tests passed, including failed swaps and rollback |
| New profile format | 9 tests passed, including an obsolete installer index, logo backup, permissions and validation |
| Starter | No initial device targets. Setup protected by HA administrator access |
| Integration | Authenticated photos, live registry changes, native Repairs, import and restore, service restrictions and persistence passed |
| Occupancy | 324 combinations in the service lab plus area assignment and aggregate tests |
| Signed-in dashboard | Two account types. Home Assistant and Setup & Diagnostics remained admin-only. Native calendar card mounted. |
| Area example | 18 areas, 4 scenes and 6 security categories. Unique sensors, missing readings, power-only overrides, dimmer recall and bounds passed |
| Interaction | 116 checks and 47 simulated service calls on the area preview. No page exceptions or unexpected network calls |
| Layout | 7 pages at 9 sizes, 63 views. All 9 responsive comparisons passed |
| Gestures | First tap after navigation, directional sheets, scroll, slider, keyboard and touchpad passed |
| Household features | App groups, Calendar, Atmosphere, room and floor overlays, shared sensor deduplication and offline isolation passed |
| Standalone page | Phone and desktop with outside network traffic blocked |

## Visual criteria

The responsive geometry in the local run matched the frozen reference at all nine sizes. The maximum difference was 0 CSS pixels. The original tall-screen comparison is additionally enforced where the viewport is at least 790 pixels high. The 12 pixel samples cover the remote top buttons, dotted pad, transport row and track. The largest fraction with a channel difference over 12 was 0.0647%, below the existing 2.7% threshold. The rejected alternative lacks required elements and is checked as a negative control. These checks cover specific controls and layout properties. They do not establish pixel equality for entire pages or different display engines.

The HA lab uses temporary storage, short-lived accounts and simulated entities. It does not measure physical hardware, wireless latency, real calendar content, every browser, live GitHub services or interactions with third-party dashboard plugins. Follow [the regression procedure](../CONTRIBUTING.md#regression-procedure) to reproduce it.
