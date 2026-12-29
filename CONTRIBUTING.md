# Development and review

## Before contributing

Bug reports, redacted reproduction steps and suggestions are welcome. Please discuss changes before submitting a patch or artwork. The project reserves commercial rights. The publisher requires a separate written agreement covering the rights to modify, distribute and license accepted work commercially before receiving contributions. Keep personal information, agreements and live configuration out of public issues and pull requests.

## Writing code someone else can learn from

Start with [Reading Ensemble for the first time](READING_THE_CODE.md). Explain each module’s job and where its inputs come from. Give each named function a short description of what it returns or changes. Add inline comments before a choice that needs context, such as why zero differs from missing data, why a second tap uses a pending level or why an old reply must be ignored. Use a small example when a unit, lookup key or calculation is easy to misread.

Keep explanatory comments beside the original logic. Rebuild generated files from those sources. JSON does not allow comments, so explain configuration values in the adjacent guide. Use fictional examples.

## Working locally

Edit the modules in `src/`. Use `python build.py` to produce the ready-to-load card, then `python build.py --check` to check byte equality. The component manifest owns the release number. Only the build writes `_version.py`. No compilation is involved in editing a profile. The repository does not require a JavaScript package manager.

## How the component works

| Module | Responsibility and invariant |
| --- | --- |
| `config_flow.py` and `__init__.py` | One HA entry. Register the resource once, configure the runtime, replace listeners together and remove them on unload. |
| `migrations.py` | Validate staged upgrades and back up the original bytes. Add one explicit step per schema change. Update the commit strategy if a migration affects more than the index. |
| `profile_api.py` and `profile_files.py` | Restrict ZIP actions to administrators, keep I/O off the HA event loop, verify backups and reject stale confirmations. |
| `schema.py` | Perform local file I/O in the executor. Reject unknown routes, duplicate keys and ambiguous inputs before swapping a working configuration. |
| `discovery.py` and `scene_readings.py` | Resolve floor membership, effective areas, security classes and environmental sources on registry changes. |
| `registry.py` and `websocket.py` | Check the caller, effective area and HA policy before returning data. The card receives a list of authorized dependencies. Recheck policy during every service call. |
| `services.py` and `execution_history.py` | Resolve the HA user, preserve context, bound waits and record the outcome without keyboard text. |
| `activity.py` | Load a permission-filtered history on the Recorder executor. Seed each group at the cutoff, fold simultaneous updates and recheck access before replying. A second batched read can recover earlier interval starts for unresolved occupancy readings without adding older events to the feed. |
| `lighting.py` and `occupancy.py` | Scope changes to the approved circuit set. Protect manual overrides and preserve unknown values. |
| `entertainment.py`, `receivers.py` and `soundbar.py` | Compute eligible destinations, serialize actions per scene and confirm wake and input before launch. Check incoming signals after each wait. |
| `rehearsal.py` and `src/rehearsal.js` | Build a read-only administrator report from permitted data. Keep comparisons in memory and downloads local and user-initiated. Use fictional data in tests. |
| `src/composer.js` and `studio.py` | Keep scene membership separate from button assignments. Require administrator access and a reviewed save. Make live testing opt-in. Verify permissions and revision on the server. |
| `setup_tools.py`, `repairs.py` and `diagnostics.py` | Recheck approvals, display active issues and export a small diagnostic summary. |

The card starts with `connection.js`. Methods in the other modules run on the same custom element. `register_card.js` combines them once and rejects duplicate method names. `build_order.json` lists each JavaScript source. [The style guide](src/styles/README.md) maps the CSS files to the screens they affect. `STYLE_PARTS` in `build.py` defines their order. `translations.json` contains localized security state vocabulary. Most other card text is English. Keep profile values escaped before inserting them into markup.

## Trace a change through the application

1. **Startup and reload.** `async_setup_entry` restores HA stores. `profile_api.initialize` recovers unfinished swaps and seeds missing initial files. The executor runs `migrations.load`, `schema.load` and image verification. `Runtime.prepare_activation` creates an inert subscription. Publishing replaces its revision and retires the old listener on the HA event loop.
2. **Rendering.** `Access` intersects roles with HA permissions. `navigation_snapshot` limits navigation, `populate_pages` projects each visible scene, and `finalize_snapshot` filters history and media. The HA setter performs a cheap repaint for local state changes. Push notifications call `sync` for server-derived choices. A background refresh can send the last `snapshotTag` as `if_current`. The server builds and authorizes a fresh reply including administrator issues before comparing it. An exact match returns a small acknowledgment. No snapshot history is stored. Explicit refreshes and reconnects request complete data. `reconcilePanels` handles disappearing sources or groups before paint.
3. **Interaction.** `ui_helpers.js` assembles escaped markup. A `data-a` value contains an action and optional target, argument and destination separated by colons. `gestures.js` distinguishes scrolling from an intentional command. `Actions.act` dispatches to a feature handler. The service layer resolves the caller and the device module asks `Run.send` to check the target again. A read-only TV can show its status while the Live TV keypad stays disabled.
4. **Profile replacement.** Read-only ZIP review serializes file access. Device actions check the writer lock only. Apply rechecks both digests and the revision, verifies a backup and stages the candidate. An existing `.ensemble-previous` directory signals an unfinished swap. Retiring that marker commits the replacement. Failures before retirement restore the old tree. Failure to delete retired files is a cleanup warning. Unload waits for the file transaction before saving HA stores. A recovery directory is private and outside the normal persistent folder. Recover a failed swap before replacing integration code.

### Client state and timing

| State | Owner and invalidation |
|---|---|
| `epoch`, `waiters` | A reconnect invalidates old responses and resolves waiting callers. A request made during a poll waits for the following snapshot. |
| `revision`, `rev` | The runtime publishes a new revision after activation. The client resets profile-dependent transient state on a different revision or visible page order. |
| `request`, `starting` | Source selection belongs to the initiating client. A newer action or navigation prevents an old request opening the remote. |
| `adjustments` | `light_gestures.js` keeps the last request for each light or group through the service response and a short confirmation window. Only the most recent request can clear the fill. |
| `activity` | `security_status.js` merges confirmed changes with Recorder data. The browser discards cached rows when the profile or access changes. Room and sensor intervals are invalidated independently. |
| `scope` and `leftAt` | `preferences.js` tracks a departure independently for each account and dashboard. Page IDs and departure time may persist locally. Commands and popups stay transient. |
| `photoGeneration` | Dropping a profile revokes image blobs. Late replies cannot populate a new account’s card. |
| `plotRequest` and panel identity | A different query, removed panel or connection discards obsolete chart results. Visible series follow entity identity if a list is reordered. |
| `stack` and pointer state | Opening and dismissing panels owns focus and scroll. Eligible swipes work from an edge or center. Inner scrolling, sliders and the remote touchpad take precedence. |
| Update timers | The runtime coalesces state changes. Browser cleanup cancels polling, pending interactions and display timers. |

For area profiles, `inspector.js` renders hourly samples, rounds only labels and breaks traces across gaps. A tap, drag or arrow key selects a recorded hour. The chart owns its pointer until release.

Legacy daily comparisons group thermostat readings by local midnight in HA’s configured timezone. Each sample contributes for the time until the next event or query end. A missing value stops the contribution. Recorder statistics remain the source for sensor series.

## Regression procedure

Name executable checks `test_<feature>.py` and browser scenarios `test_<feature>.js`. Keep utilities, generators and benchmark entry points named for their jobs. Run the scripts through `tests/run_regression.py` or the documented commands below. Some load a browser at startup, and the Home Assistant and browser scripts use different interpreters. Generic test discovery cannot replace that setup.

Keep the displayed stage names stable when renaming files. Both the 49-stage run and its 48-stage functional subset use these names in the readiness report. Update the launchers, imports, workflow commands and documentation together. [Test routing checks](tests/test_ci.py) trace both plans without starting a browser.

### Timing and interaction checks

- Wait for the requested state using a bounded, read-only check. Confirm a visible control, a completed event or a specific service result. Send the tap or service request once.
- For a layout measurement, use `wait_for_view` in [browser_helpers.py](tests/browser_helpers.py). For a native swipe, arm a `scrollend` listener before the input and verify the distance as well. Resolve double-tap coordinates before the first tap.
- Preserve input intervals, intentional service delays, repeated-key and no-extra-command observation windows, sample spacing, performance budgets and benchmark durations. A check that verifies no second command must still observe enough time for that command to arrive.
- Keep diagnostics local. Use the fictional demo and disposable accounts. Never bundle reports, traces, screenshots or profile exports.

Use an isolated Python environment with Home Assistant Core 2026.12.3 and its normal frontend, recorder, HTTP and onboarding dependencies installed. A second Python environment needs Playwright, Chromium, Pillow and NumPy. The build and migration tools use Python 3.12 or later with PyYAML. Set `HA` and `BROWSER_PYTHON` to absolute Python executable paths. Optionally set `CHROMIUM_PATH` to the installed Chromium executable. Install the pinned packages from `tests/requirements-ha.txt` in the HA environment and `tests/requirements-browser.txt` in the browser environment. Run `python -m playwright install --with-deps --only-shell chromium` in the browser environment or point `CHROMIUM_PATH` at an installed Chromium. The camera dependency can use system libturbojpeg. No camera or live device is needed. Install the native TurboJPEG library for your distribution. The Ubuntu 24.04 runners use `libturbojpeg`. A POSIX shell setup from the repository root follows.

```sh
python3.14 -m venv .venv/ha
python3.12 -m venv .venv/browser
export HA="$PWD/.venv/ha/bin/python"
export BROWSER_PYTHON="$PWD/.venv/browser/bin/python"
"$HA" -m pip install -r tests/requirements-ha.txt
"$BROWSER_PYTHON" -m pip install -r tests/requirements-browser.txt
"$BROWSER_PYTHON" -m playwright install --with-deps --only-shell chromium
. .venv/browser/bin/activate
```

For a quick profile-only check run `"$HA" -B tests/test_profile_updates.py`. Run the full checks from the repository root in the browser environment.

```sh
python build.py --check
python tests/run_regression.py
python tests/test_ci.py
python tests/performance/test_contracts.py
python tests/performance/report.py
ruff check .
ruff format --check .
```

The harness uses temporary HA storage and loopback with simulated entities. Leave the local test port free. All service doubles are registered only inside the temporary HA instance. The installed dashboard test starts a separate browser using short-lived lab accounts. No live credentials are needed. The runner writes the offline preview, snapshot and browser evidence under `tests/`. Independent checks continue after a failure. Check the log or GitHub job summary for every result. A failed prerequisite blocks its dependent checks, and any failure or blocked check gives a nonzero exit code. Run it on a clean distribution copy. Do not copy your real HA data into the test directory.

| Check | Evidence |
| --- | --- |
| `test_dock_accessibility.py` | Exercise four destinations at five text scales through 200%, including inset and sheet clearance. |
| `test_privacy.py` | Reject unreviewed files, changes to drawings, unexpected demo data and accidental private exports. |
| `test_playback_artwork.py` | Check all public service tiles and the private logo order using generated color swatches. |
| `test_area_profiles.py` | Validate schema 3 filenames, options, bounds, imported artwork and legacy access. |
| `test_rehearsal.py` and `test_rehearsal_ui.py` | Verify read-only checks, authorization, local downloads and the onboarding interface on fictional data. |
| `test_compose.py` and `test_compose_ui.py` | Exercise scene creation, button assignments, live command limits, saved moods, profile reload and rollback in a disposable Home Assistant instance. |
| `test_area_scenes.py` and `test_area_ui.py` | Review and import a profile, resolve registries and use signed-in HA as an administrator and a household member. |
| `test_studio_transactions.py` | Batch setup, fan-only scenes, stale changes, offline devices and rollback |
| `test_adaptive_ui.py` | Responsive boundaries, administration, inline and detailed charts, date shifts and event grouping |
| `test_entertainment.py`, `test_media_identity.py` | Playback icon, paused state, device warnings and recovery, transitions with out-of-order reports and failed launches. |
| `test_keyboard_discovery.py`, `test_keyboard.py` | Registry matching, access checks, source changes, manual fallback, dismissal, retry and clearing text. |
| `test_weather.py` | Forecast layout, paging, long press, source and location review, automatic fallback, and stale responses. |
| `test_atmosphere.py` | Adaptive charts, keyboard inspection, gaps, the shared legend, range selection and daylight saving boundaries. |
| `test_security.py` | Filtered counts, expandable contact groups, table alignment, handoffs, unknown times and access changes. |
| `test_occupancy.py` and `test_recorder.py` | Replay from retained history, restarts, availability gaps, permission boundaries and authenticated SQLite recovery. |
| `test_area_controls.py` | Touch dimming, delayed reports, history filters, aligned cells, tab position, chart inspection, resume isolation, long titles and visual feedback. |
| `test_household_ui.py` | Test climate overlays, calendar, app groups, every room and the six security categories. |
| `test_profile_updates.py` | Schema upgrades, repeat startup, backup failure, malformed files, restore, interrupted imports and retention |
| `test_profiles.py` | Empty, edited, single-scene and eighth-page profiles, input conflicts, receiver order and standby. |
| `test_ha_integration.py` | Normal and restricted payloads, action rejection, labeled controls, Repairs, playback, state changes and a new HA process using the saved stores. |
| `test_authenticated_ui.py` | Real HA UI and two users. Compare installed geometry, computed styles and remote behavior to the generated preview. |
| `test_behavior.py` and `test_interaction_cases.js` | Offline state machine, active sources and complete ordered picker. Reject browser errors or network requests. |
| `test_visual.py` | Nine viewports. Compare head and dock to the approved design, preserve responsive remote dimensions and reject the discarded control pattern. |
| `test_gestures.py` | Single taps after fast swipes, holds, dismissal, direction, horizontal navigation, slider and keyboard conflicts. |
| `test_demo_smoke.py` | Phone and desktop checks of the committed offline demo. Run separately with `python tests/test_demo_smoke.py`. |
| `test_stability.js` | Partial panel removal, chart identity, stale bulk confirmations, tuner eligibility, local day boundaries and gesture origins. |
| `test_configurable_ui.py` | Alternative labels and dock, zero crop, mixed charts, refresh bursts, starter and readings-only pages. |

The frozen JSON measurements are from the approved prototype, the previous responsive build and the rejected control arrangement. The array file contains only the visible touch surface, track, top controls and key row measured over a neutral backdrop. Allow 2.5 CSS pixels for remote geometry. The selected control comparisons allow under 2.7% of pixels to differ by more than 12 channel values. Do not regenerate these expectations from a candidate release. Inspect changed screens before approving a new baseline.

The public simulation includes the short [performance benchmarks](tests/PERFORMANCE.md).
The benchmark harness accepts only public fixtures. Keep the two environments separate.
A clean archive without a Git index scans every file when validating. Check an untouched
archive separately because running the tests creates local evidence that must be rejected
from public packages. Use a clean indexed checkout for the full sequence above.

When comparing a fresh demo with the committed HTML, check the embedded card bytes
and the public fixture separately. The order of keys in `d.names` and
`d.pages.security.areaInfo` can vary across processes. Confirm any difference is
limited to those key orders. Preserve display order, visual references and approved
hashes. Investigate any change in values or other content before proceeding.

## Reviewing public artwork and data

Keep personal files outside the checkout. For a local simulation with `TEST_PROFILE`, write the preview outside this repository or under the ignored `tests/evidence/` folder. The public demo must come from the fictional example.

`tests/public_assets.json` stores SHA-256 checksums of reviewed pictures, fonts, test assets, example configuration and starter files. A checksum is a short fingerprint of the file's contents. The same image with added metadata needs review too. The drawing checks cover lines that create SVG shapes and images in the frontend. The fixture check covers the complete public snapshot, including events and labels. Only the version number is checked separately.

If a check fails, review the changed paths and diff locally. Inspect images, metadata and data sources before approving a change. Never copy a checksum from a household profile into the public inventory. To calculate a new value for a deliberately changed public file, run these commands from the repository root. Change the path to the file under review.

```sh
python -c "import hashlib, pathlib; print(hashlib.sha256(pathlib.Path('assets/preview.webp').read_bytes()).hexdigest())"
python -c "import sys; sys.path.insert(0, 'tests'); from public_assets import drawing_digest; from pathlib import Path; print(drawing_digest(Path('src/ui_helpers.js').read_text(encoding='utf-8')))"
```

For a deliberate change to the fictional household, generate the proposed HTML in `tests/evidence/` first. Read the `fixture` object in the new page. Review the data, then use `fixture_digest` in `tests/public_assets.py` to calculate its fingerprint. Update only the approved entries, rebuild the public page and run both the package checks and full regression suite. Never bulk-approve changes to make a failing check pass.

## Reviewing a release

The generated bundle and version module belong in the repository. For a new release, update the manifest version, run `python build.py` and run the regression procedure. Use a clean public checkout with no custom test profile and both optional demo flags unset. This exercises the area profile without adding demonstration devices.

The public demo includes optional simulated audio and environmental readings. To reproduce it, use only the fresh `area-snapshot.json` from the successful public run with `examples/demo`. Never use an installed household, private simulation or indexed fixture. Render an independent file first.

```sh
(
  cd tests
  unset TEST_PROFILE
  ENSEMBLE_DEMO_AUDIO=1 ENSEMBLE_DEMO_ENVIRONMENT=1 \
    SNAPSHOT=evidence/area-snapshot.json DEMO_OUTPUT=evidence/public-demo.html \
    python render_demo.py
)
```

Inspect the result before replacing `docs/index.html`. Keep the demo, README illustration, [changelog](CHANGELOG.md) and [test record](tests/RESULTS.md) in sync. Publish version-specific notes in GitHub Releases. Keep installation, configuration and rollback steps in the maintained guides. For historical instructions, link to the original tag and section. Rerun the full procedure on the final tree. These focused checks on the exact demo are additional to the main regression suite.

```sh
python tests/test_lighting_boundaries.py docs/index.html
python tests/test_presentation.py docs/index.html
```

For each authorized distribution, use a unique matching tag and GitHub Release. Mark beta and release-candidate builds as pre-releases. Never reuse an earlier tag. Confirm opt-in discovery and stable-channel isolation separately after publication.

**Validate Ensemble** owns candidate testing on beta pushes and pull requests into main. Its stable **Ensemble readiness** job checks the expected result of every prerequisite. A quick validation does not qualify a candidate. **Run full dashboard simulation** and **Run performance benchmarks** remain independently runnable. See the [comparison procedure, artifacts and limits](tests/PERFORMANCE.md) before a release. The workflows have read-only repository permissions and publish no releases.

The HACS action skips the catalog license check for this custom repository. The local package check verifies the personal-use terms, the commercial reservation and the shipped notices. Never submit this edition for default catalog listing. GitHub supplies the public metadata for the HACS action, so local tests are only a preflight for a custom repository. This license excludes default catalog listing.

Before publishing, inspect every tracked path, staged diff and release attachment. Review [privacy guidance](SECURITY.md) and the license. Test HACS install, upgrade and rollback on a disposable instance. Verify that a saved `userdata/` tree survives byte-for-byte. Check that the starter is administrator-only, the sidebar remains available after an ordinary first import and an existing dashboard does not gain a duplicate route. Test both accounts after a cold restart. Roll back by version with the matching profile, keeping the integration entry installed.

## Checking delayed replies

The full simulation includes the server and browser entertainment checks and the maintenance cases. To isolate a timing failure, run `python tests/test_delayed_replies.py` in the browser environment. Each case in `tests/test_delayed_replies.js` opens against a fresh copy of the bundled demo. Finish requests in the order needed to expose the problem. For the separate server timer case, run `python tests/test_occupancy.py Core.test_scene_names_cannot_cancel_runtime_timers` with the HA interpreter.

## Reading the source

`src/build_order.json` lists the card modules in dependency order. The generated bundle includes their filenames. The host-facing fields `this.h`, `this.d` and `this.g` hold the live HA object, authorized snapshot and current gesture. Use descriptive local names such as `sceneId`, `equipment` and `gesture`. Shared helpers in `ui_helpers.js` escape plain text and build buttons and icons. `data-a` stores an action name and arguments that `actions.js` decodes. Pointer events are resolved separately to avoid accidental commands while scrolling. The browser cannot grant permission.

In Python, `runtime` represents one loaded integration, `entity_id` identifies an entity and `context` records the origin of an action. A command's `run.rt` and `run.ctx` refer to that runtime and context. Profile validation, policy checks, service calls and feedback run at separate boundaries. A service call goes from `services.call` through the relevant device module to `Run.send`. A status refresh takes the reverse path through the filtered snapshot. The card renders current HA state and only requests additional data when needed.

Run `python tests/test_demo_smoke.py` to exercise the delivered HTML on both a mobile viewport and desktop. The browser serves the file in memory and blocks outgoing requests. The optional GitHub Pages setup uses the default branch’s `/docs` folder.

### Where to make a change

| Task | Start here | Preserve |
| --- | --- | --- |
| Adjust a form question | `studioSceneQuestion` and the selected field builder in `src/studio.js` | Render only visible fields. Each one adds a position to the binding list. Editing invalidates the prior review. |
| Check setup validation | `stage` and its helpers in `custom_components/ensemble/studio.py` | Build the replacement in memory. Keep review and apply separate. |
| Trace a user command | `act` in `src/actions.js`, followed by the handler for that action | Preserve existing action strings, access checks, confirmation steps and error handling. |
| Check gesture timing | `movePointer`, `repeatPadKey`, `releasePointer` in `src/gestures.js` | A canceled gesture must leave no delayed command. A tap and a swipe can use different thresholds. |
| Fix a chart | `historyAxes`, `historyPaths` in `src/inspector.js` and `trendDrawing` in `src/charts.js` | Keep missing data visible as gaps. Use the same coordinates for drawing and touch inspection. |
| Trace a refresh | `sync`, `reconcileAccess` and `resetPages` in `src/connection.js` | Check connection identity after waiting. Discard unauthorized state before drawing. |
| Change a layout rule | [CSS reading order](src/styles/README.md) | Look for later rules on the same selector, then check both orientations and large text. |

Describe what a function receives, what it gives back and any state or device it changes. Use an inline comment when timing, a fallback, a permission boundary or a special case would surprise a reader. Prefer a concrete example with a fictional device. Update the walkthrough when you rename a method it uses.

### Configuration reference

A new scene in schema 3 needs a unique filename in config/scenes and an entry in navigation.swipe_order. Indexed profiles under tests/fixtures cover compatibility only. Refer to [CONFIGURATION.md](CONFIGURATION.md) before editing an example. Keep CI free of real household profiles. See [the regression report](tests/RESULTS.md) for the tested versions, fixture tolerances and coverage limits.
