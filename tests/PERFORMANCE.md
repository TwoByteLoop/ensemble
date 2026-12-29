# Measuring Ensemble

The benchmark suite runs the released dashboard against an offline demo and temporary Home Assistant instances. Every probe lives under `tests/`. Nothing in this suite loads on an installed dashboard.

## Where to run it

| GitHub Actions workflow | Event | Coverage |
|---|---|---|
| Validate Ensemble | Existing pushes, pull requests, manual checks and published releases | Package, Hassfest and HACS. The package job also checks benchmark contracts and browser script syntax. |
| Run full dashboard simulation | Manual | Runs the [regression suite](run_regression.py), including Rehearsal isolation, onboarding, Compose activation and rollback, and the short performance benchmarks. Runs the two shipped-demo retests independently and compares the short results with the recorded reference. |
| Run performance benchmarks | Push to `beta`, `release/**` or `release-*` | Short comparison against a fresh pinned reference on the same runner. |
| Run performance benchmarks | Pull request into `main` | Same comparison plus sustained scenarios. |
| Run performance benchmarks | Manual on a chosen branch | Sustained scenarios are selected by default. Clear the checkbox for a short comparison. |

Each push to `beta` runs the short comparison automatically. If the branch has an open pull request into `main`, the pull request also runs the sustained scenarios. For sustained tests outside the pull request path, run the dedicated workflow manually against the exact commit you plan to release. Check the commit ID, the summary and the downloadable artifact. GitHub must have a manual workflow on the default branch before it can be selected there. A failing job reports a failed check. A maintainer still controls branch rules and publication. No workflow writes a tag, edits a baseline, comments on a PR or deploys anything.

## Running locally

Follow the [pinned setup](../CONTRIBUTING.md#regression-procedure). Use a fresh indexed public checkout, with the browser environment active and `HA` and `BROWSER_PYTHON` set to absolute paths. Unset `TEST_PROFILE`, `ENSEMBLE_DEMO_AUDIO` and `ENSEMBLE_DEMO_ENVIRONMENT`. Leave loopback ports 18261 through 18266 available. The ordinary HA simulation retains its own port. Run commands from the repository root.

```sh
python build.py --check
python tests/validate_release.py
python tests/performance/contracts.py
python tests/performance/benchmarks.py
python tests/performance/report.py
```

The last two commands run the short suite and compare it to a recorded baseline. For a release comparison, run the following sequence instead of those two commands. It runs the fixed reference first, then the candidate under the same Python environments, browser and fonts.

```sh
python tests/performance/reference.py
python tests/performance/benchmarks.py
python tests/performance/benchmarks.py --extended
python tests/performance/report.py --extended --reference tests/evidence/benchmarks/reference.json
```

The reference command uses an existing Git object for commit `05e7ba59a50bac732d57bfaede136c60042e1a18`. The workflow checks out full history. For an archive-only environment, use `reference.py --tag-zip PATH` with the original full GitHub v0.12.1 archive. The archive digest, embedded revision and card digest must match. It extracts into a temporary location and overlays only the measurement scripts and test lab hooks. The original production files, demo, fixture and review inventory stay together. A changed-files ZIP cannot serve as the reference.

For preflight iteration, `python tests/performance/browser.py smoke` exercises 16 touch swipes and the lighting and volume interactions. It does not replace the short suite. A complete `python tests/run_regression.py` runs the short suite as its own stage. Existing private-profile simulations omit that public stage.

## Interpreting results

- The short suite runs 20 alternating room swipes in each combination of portrait or landscape and quiet or busy playback. Busy runs update position every 120 ms. The first transformed browser animation callback after pointerdown is a feedback proxy. Actual display scanout, Android scheduling and physical equipment are outside the measurement. Intervals include settling. Estimated missed frame slots use a 60 Hz assumption.
- The volume test moves the thumb to a new level each time. Vertical and horizontal dimming allow preview commands and require exactly one final command. Delayed replies, pending brightness steps, first-read retry, gestures and artwork priority remain covered by the main simulation.
- Separate schema 2 and schema 3 workers each sign in as an administrator and a household user. They measure 30 position changes on the scene and with the picker open, unrelated changes, unsupported source churn, genuine title and catalog changes, a light action, permission changes, background updates, resumption and dropped sockets. Schema 3 also loads and removes generated local artwork. The two schema fixtures differ in size and device support.
- The sustained suite runs parallel workers with distinct loopback homes. It exercises five minutes idle, ten minutes of one-second playback updates with Remote on the second client for the last five minutes, ten minutes hidden, two minutes of source changes at 120 ms intervals and five minutes of visible title changes. It also cycles 20 resumes, 20 socket closures alternating users and two minutes each of navigation and lighting/volume. Windows include settling. Long tests are candidate-only. Allow for contention between workers.
- The hidden case simulates a visibility change. The pinned HA frontend normally detaches its panel and suspends the connection after five minutes. The test keeps counters through detachment, checks for zero active subscriptions after ten minutes, then requires the latest title and one subscription per user on return. It does not reproduce Android Doze, actual Companion suspension or battery drain. The ordinary four-minute freshness rule may trigger a snapshot during a five-minute idle window.
- A scene count records actual node replacement. Equal means the previous and new nodes pass DOM equality. The browser also counts queue requests, combined requests, adjacent preparation, sheet replacements and nested paint time. Never add times for nested calls. Reduced rendering only helps if correct information and interactions survive.
- Traffic is grouped by request ID within each socket. Up goes to HA. State is the normal HA stream. Push includes subscription acknowledgements and refresh events. Sizes count UTF-8 logical payloads, using compact JSON for split batches. Framing, compression and authentication are excluded. A reply counts as identical when its result matches the preceding successful one on that connection. Divide counts or bytes by elapsed seconds and multiply by 60 for normalized rates. Short action windows are best read as counts.
- Snapshot timing covers the Python snapshot builder. It excludes network time, repair lookups and serialization. RSS is the whole HA process on Linux. Collected browser heap, DOM nodes and listeners are measured separately. Memory checks compare 24 open/close cycles with neutral graphics, local graphics or inline charts. Node growth depends on the Chromium version. Investigate retaining paths before drawing conclusions about a phone.

## Checks and evidence

The report checks both users in the unlisted Apple TV source tests, including the artwork, hidden and extended burst cases. Each must receive ordinary HA state updates with zero Ensemble refresh events, snapshot requests, snapshot replies, queued redraws, scene replacements and panel replacements during the measured window. These checks apply to the candidate only. The artwork reloads and access changes occur outside those windows. The separate choices and continued tests still require snapshot replies and the correct available apps during an active stream. Normal freshness polling stays enabled.

The frontend check covers the current scene's playing Apple TV with the scene, picker, remote or playback information open. Changing source order, duplicates or unlisted entries can leave the viewer's available apps unchanged. The card must store the new HA state even when it skips drawing. The maintenance tests also exercise a list change without a moving playhead, real app changes, mixed updates and invalid input. Revisit this check if a view starts showing the raw source list.

Wrong destinations, extra or missing final commands, stale title or app choices, failed role updates, unrelated redraws, duplicate subscriptions, missing recovery and resources surviving teardown fail the relevant check. The short position-only tests require zero extra snapshot requests. The report also checks each candidate session for zero queued redraws and zero scene or panel replacements during isolated playback ticks on the scene, in the picker and, on extended runs, with Remote open. The pinned v0.12.1 reference keeps its original bounds. Both builds must receive the latest position. If a future view displays progress, revisit the rendering rule for that view.

Timing values show the median, 95th percentile and IQR (75th minus 25th percentile) in milliseconds. Flags are advisory. A timing flag requires an increase greater than both 20% and 5 ms. Other increases over both 20% and two units are marked for review. Positive DOM growth is always flagged. Repeat suspicious results on the same runner and confirm on a physical device.

Reports live under ignored `tests/evidence/benchmarks/`. The upload allowlist includes only the Markdown summary, comparison JSON, short aggregate and, when produced, reference and extended aggregate. Workflow retention is 30 days. No browser profile, sessions, frames, state payloads, photos, raw logs or screenshots belong in an artifact. A failed run must be investigated before using its results. Recreate both input files for the same revision before combining reports locally.

The historical baseline in `performance/baselines/v0.12.1.txt` contains numeric summary data in JSON text. The text extension keeps the existing public asset policy intact. It is independent of visual and privacy fingerprints. Keep each approved baseline immutable. A new reference requires review of the release commit, card digest, browser and measurement protocol. Add a separate versioned file, pair it with the matching source reference, and update the comparison and contract checks deliberately. Never regenerate references to clear a failure.
