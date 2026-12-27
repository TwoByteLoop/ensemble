# Ensemble 0.12.0b1 regression results

Local validation on December 27, 2026 used Home Assistant Core 2026.12.3, frontend 20261125.7, Python 3.14.11 and Playwright 1.62.0 with Chromium 143.0.7499.0. The browser was provided through CHROMIUM_PATH.

**All 25 simulation stages passed** for the public release candidate. The runtime in the bundled demo is byte-identical to the generated card tested here. No connected home was needed.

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
| Interaction | 119 behavior checks for the compatibility fixture and 120 for the generated area demo. The separate standalone preview passed 121 behavior checks. No unhandled page errors or unexpected network calls |
| Layout | Seven pages at nine sizes, 63 views per fixture. All nine responsive comparisons passed for each |
| Navigation | Dismissal, one-tap navigation, touchpad, keyboard, account isolation, return timeout and long titles |
| Household features | Aligned tables, missing and zero readings, room and floor overlays, source deduplication, scrolling, touch inspection and history filters |
| Standalone demo | Phone and desktop checks with outside network traffic blocked |

## Visual criteria

The test measures seven destinations at nine sizes. It records geometry and control-pixel differences against the previous fixture. The four-key transport, two-line metadata, slimmer dock, typography and conditional audio controls intentionally alter those pixels. Acceptance checks now enforce actual containment, reachable keys, the original dotted pad and center, no horizontal clipping, safe spacing and bounded scrolling. The old rejected control layout remains a negative test. These measurements do not establish full-screen pixel identity.

The beta suite also tests 14 widths, three utility selections, a five-step practice flow, separate administrator permissions, inline history, desktop comparison, spring and autumn daylight-saving boundaries and safety-event separation. The transaction suite covers stale requests, a fan-only room, multiple scenes, backup and rollback.

## Follow-up design verification

The layout sweep exercises 41 states at ten window sizes. The public demo passed 410 cases covering 5,833 target placements, including expanded sections, device menus and scrolling content. The checks distinguish hidden content from reachable controls and check for unintended horizontal overflow, visible scrollbars, small targets and insufficient separation. The matched offline audio check covers 27 screen and size combinations and a simulated slider drag, mute and return to the same level in both menus. The ordinary fixture continues to exercise an installation without a configured audio device.

An additional 35 Home Studio cases and 172 enlarged-text cases brought the public total to 617 layouts. The separate hit test sampled 3,528 controls across 228 screen states. The reference pass checked 315 visual properties including typography, icon sizing and alignment. These counts overlap and are reported separately.

The offline checks covered lighting group focus and unavailable explanations, expansion guides, signed-in access, entertainment startup, volume and player switching. Bright-background checks used rendered text and sampled backgrounds across six viewport sizes. Short landscape screens may require vertical scrolling to reach all content at larger text sizes.

## Installation and limitations

Local install checks covered clean setup, version 0.11.0 upgrade, return to the earlier version with a compatible profile, and reinstallation of the beta. Public example files survived each simulated download. Fresh starter imports preserved sidebar access across restarts, and existing dashboard installations retained their configured route.

An earlier extra browser run missed the Android bottom-gap timing check once. The public release preview passed six controlled-clock trials and 20 ordinary trials in this run. Browser timing and simulated inset values cannot establish the behavior of a real system navigation bar. Check Android restart, resume, rotation, text scaling and keyboard transitions on the target device.

## Reproducing the checks

Follow the [regression procedure](../CONTRIBUTING.md#regression-procedure). The 25-stage runner includes the release UI checks. The deeper geometry, timing, reference and installer studies were separate local exercises. Keep all published screenshots and previews based on simulated public data.

The HA lab uses temporary storage, short-lived accounts, SQLite Recorder and simulated devices. Real dimmer confirmation time, HDMI-CEC wake, platform vibration, installed calendar content, third-party plugins and live hosting require separate checks. Local HACS validation uses simulated downloads. No remote release or live installation is part of the test.
