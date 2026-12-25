# Ensemble 0.9.1 • Regression results

25 December 2026. The starter and public example ran against Home Assistant Core 2026.12.3 with Python 3.14.11 and frontend 20261125.7. Browser tests used Chromium 158.0.8127.0, Playwright 1.62.0 and Python 3.12.16. The Home Assistant instance ran locally with temporary accounts and simulated hardware. No live credentials or household assets are needed.

| Test | Result |
| --- | --- |
| Profiles and receivers | 10 of 10 passed, including duplicate routes, single-player wake, protected activity, schema errors and backup staging |
| Profile upgrades | 16 of 16 passed. Covered the archived starter, repeat startup, interrupted renames, failed activation, backup retention, review concurrency, cleanup and shutdown ordering. |
| Profile Management | Signed-in export, review, cancel, replace and restore passed. Guest access and changed files were rejected. The empty starter loaded the example and restored its previous configuration. |
| Home Assistant | Passed setup, reload, native Repairs, label review, scoped permissions, authenticated photos and restart persistence |
| Lighting | 12 preset round trips passed. Binary light circuits never received brightness commands. Manual overrides invalidated restore. |
| Occupancy | 324 combinations passed, including missing, unknown and recovered sensors |
| Signed-in dashboard | Two concurrent clients passed, with shared favorites, private admin tools and requester-only automatic remote opening |
| Standalone interaction | 116 checks and 47 simulated service requests. Zero browser exceptions or external network requests recorded. |
| Responsive design | 63 page views, nine remote geometry comparisons and seven sheet layouts per viewport passed |
| Original control samples | All 12 pixel comparisons passed. No sampled pixel exceeded the configured color difference threshold. |
| Touch and keyboard | Touchpad focus through asynchronous refresh, Escape, directional sheets, scrolling, sliders, hold/release, app switching, touchpad, keyboard and interruption checks passed |
| Appearance and recovery | Custom dock and labels, mixed chart data, a readings-only scene, revoked page access, cleared snapshot data and retry passed |
| Independent HTML | The delivered page passed phone and desktop browser checks under a simulated Pages URL with the network blocked |

## Maintenance coverage

- A partial page update removes invalid child panels while keeping valid parents. A reordered chart follows its original entities.
- A lights-off confirmation waits for the pending request and the next snapshot. If a reviewed target disappears, the simulated service receives zero commands.
- The browser checks unavailable Live TV controls, interrupted history, both daylight saving boundaries, center and edge gestures, and the original touchpad layout.
- Earlier indexed YAML migrates on a copy. A same-schema release leaves the user's data alone. The install checks exercise a failed replacement and restoration of code and user files.

## Design baseline

The existing reference JSON and pixel arrays are unchanged. At each size the test compares the shipping responsive geometry, including compact layouts. The maximum measured difference from the responsive reference was 0 CSS pixels. The original tall-screen design is an additional comparison where height permits. Neutral controls are sampled separately so a photograph cannot conceal a changed touchpad. The negative control rejects the old direction-button grid.

At 390 × 844, the signed-in HA frontend and the demo matched for all six measured rectangles and all six groups of computed styles. Both showed one continuous touchpad, five actions and disabled voice control. Changes to titles and example device labels are intentional.

Tested sizes were 320 × 568, 360 × 740, 390 × 844, 412 × 808, 448 × 891, 640 × 360, 768 × 1024, 844 × 390 and 1280 × 800. The independent HTML check also included a 1440 × 900 desktop.

## Scope and limits

The Home Assistant 2026.12.3 Marketplace simulation exercised a clean install, code replacement, retained files and recovery from invalid package metadata. The local HACS 2.0.5 test exercised repository layout and manifest validation, archive extraction, persistent storage, upgrade, rollback and re-upgrade. GitHub responses and HA file I/O dispatch were simulated using local archives and temporary directories. Physical device commands, native Companion app behavior, an actual GitHub repository, its remote checks and a hosted HACS download remain separate release checks. The suite does not claim pixel identity for every possible display.
