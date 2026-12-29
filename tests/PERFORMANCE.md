# Measuring Ensemble

The benchmark suite runs the released dashboard against an offline demo and temporary Home Assistant instances. Every probe lives under `tests/`. Nothing in this suite loads on an installed dashboard.

## Where to run it

| GitHub event | Work |
|---|---|
| Feature pushes and PRs into beta | Quick package, privacy, source, CI contract, Hassfest and HACS checks. The comparison branch has extra coverage. |
| Push to `feature/ci-optimization` or manual **Validate Ensemble** on this revision | Compare the original scheduling groups with the coordinated groups on this exact commit. |
| Push to `beta` or PR into `main` | Compare by default. With repository variable `ENSEMBLE_CI_MODE=optimized`, run the coordinated groups alone. PRs test the proposed merge. |
| Push to `release/**` or `release-*` | Quick checks and standalone short comparison. A short comparison alone cannot qualify a release. |
| Main, version tag and release | Retain validation. Verify tag identity on version tags. On publication, check the public archive contents and channel. |
| Manual **Run full dashboard simulation** | Full functional simulation including the short benchmark, recorded comparison and both independent demo retests. |
| Manual **Run performance benchmarks** | Same-runner comparison. Extended workloads are enabled by default. |

### First comparison

Push the complete candidate on `feature/ci-optimization`. In **Actions → Validate Ensemble**, select the run on that SHA. The plan selects `compare`. The simulation, short and extended jobs reproduce the original groupings using the same updated harness. In parallel, functional runs 48 stages and both demo retests, pair runs the pinned reference followed by the fresh candidate and a separate catalog comparison, and sustained keeps all five long workloads together. Do not shorten durations or run timing probes on the same runner as functional browser work.

**Ensemble readiness** checks all results, the exact regression inventory, file digests, environment, commit, scenario counts and both account roles. Review the consolidated summary and timings. A clean comparison requires six successful producers. Differences in timing are advisory and require review. Mismatches in coverage or hard assertions block release.

After review, a maintainer can set the Actions repository variable `ENSEMBLE_CI_MODE` to `optimized`. The next beta push requires functional, pair and sustained. The three classic jobs are intentionally skipped. Delete the variable or set `compare` to restore both paths. Manually run **Validate Ensemble** on the chosen branch to force comparison. Use the initial branch push if a manual entry has not reached the default branch.

A failed check never authorizes publication. Inspect the failed job. Re-run failed jobs only for an identified transient problem on the same commit. The report accepts prior successful producers only via this run's job outputs and the same source and environment. Re-run all jobs for any stale evidence, runner mismatch or changed mode. A new commit needs its own run.

Promotion eligibility is informational. The first PR into main still runs all coordinated checks. Confirm the actual merge matches the tested tree and qualify any change in full before tagging. Publication remains manual. Preserve the stable channel during a beta and check both HACS visibility settings after the release.

## Running locally

Follow the [pinned setup](../CONTRIBUTING.md#regression-procedure). Use a fresh indexed public checkout, with the browser environment active and `HA` and `BROWSER_PYTHON` set to absolute paths. Unset `TEST_PROFILE`, `ENSEMBLE_DEMO_AUDIO` and `ENSEMBLE_DEMO_ENVIRONMENT`. Leave loopback ports 18261 through 18266 available. The ordinary HA simulation retains its own port. Run commands from the repository root.

```sh
python tests/validate_release.py
python tests/test_ci.py
python tests/performance/test_contracts.py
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

Run `python tests/performance/catalog.py` for a separate comparison with the published b1 commit using the same browser, test code and machine. In an archive-only environment use `--tag-zip PATH` with the original full b1 source ZIP. This workload repeats both halves of the changed app list three times, checks both accounts, permissions and reconnects, and totals UTF-8 request and reply bytes. It leaves the pinned v0.12.1 comparison and protocol unchanged.

For preflight iteration, `python tests/performance/browser.py smoke` exercises 16 touch swipes and the lighting and volume interactions. It does not replace the short suite. A complete `python tests/run_regression.py` runs the short suite as its own stage. Existing private-profile simulations omit that public stage.

## Interpreting results

- The short suite runs 20 alternating room swipes in each combination of portrait or landscape and quiet or busy playback. Busy runs update position every 120 ms. The first transformed browser animation callback after pointerdown is a feedback proxy. Actual display scanout, Android scheduling and physical equipment are outside the measurement. Intervals include settling. Estimated missed frame slots use a 60 Hz assumption.
- The volume test moves the thumb to a new level each time. Vertical and horizontal dimming allow preview commands and require exactly one final command. Delayed replies, pending brightness steps, first-read retry, gestures and artwork priority remain covered by the main simulation.
- Separate schema 2 and schema 3 workers each sign in as an administrator and a household user. They measure 30 position changes on the scene and with the picker open, unrelated changes, unsupported source churn, genuine title and catalog changes, a light action, permission changes, background updates, resumption and dropped sockets. Schema 3 also loads and removes generated local artwork. The two schema fixtures differ in size and device support.
- The sustained suite runs parallel workers with distinct loopback homes. It exercises five minutes idle, ten minutes of one-second playback updates with Remote on the second client for the last five minutes, ten minutes hidden, two minutes of source changes at 120 ms intervals and five minutes of visible title changes. It also cycles 20 resumes, 20 socket closures alternating users and two minutes each of navigation and lighting/volume. Windows include settling. Long tests are candidate-only. Allow for contention between workers.
- The hidden case simulates a visibility change. The pinned HA frontend normally detaches its panel and suspends the connection after five minutes. The test keeps counters through detachment, checks for zero active subscriptions after ten minutes, then requires the latest title and one subscription per user on return. It does not reproduce Android Doze, actual Companion suspension or battery drain. The ordinary four-minute freshness rule may trigger a snapshot during a five-minute idle window.
- A scene count records actual node replacement. Equal means the previous and new nodes pass DOM equality. The browser also counts queue requests, combined requests, adjacent preparation, sheet replacements and nested paint time. Never add times for nested calls. Reduced rendering only helps if correct information and interactions survive.
- Traffic is grouped by request ID within each socket. Up goes to HA. State is the normal HA stream. Push includes subscription acknowledgements and refresh events. Sizes count UTF-8 logical payloads, using compact JSON for split batches. Framing, compression and authentication are excluded. A reply counts as identical when its result matches the preceding successful one on that connection. Small acknowledgments still count in that metric. The separate full-reply counter compares only complete payloads. Reply time is measured from the browser request to the reply frame, including scheduling. It does not measure physical equipment. Divide counts or bytes by elapsed seconds and multiply by 60 for normalized rates. Short action windows are best read as counts.
- Snapshot timing covers the Python snapshot builder. It excludes network time, repair lookups and serialization. RSS is the whole HA process on Linux. Collected browser heap, DOM nodes and listeners are measured separately. Memory checks compare 24 open/close cycles with neutral graphics, local graphics or inline charts. Node growth depends on the Chromium version. Investigate retaining paths before drawing conclusions about a phone.

## Checks and evidence

The report checks both users in the unlisted Apple TV source tests, including the artwork, hidden and extended burst cases. Each must receive ordinary HA state updates with zero Ensemble refresh events, snapshot requests, snapshot replies, queued redraws, scene replacements and panel replacements during the measured window. These checks apply to the candidate only. The artwork reloads and access changes occur outside those windows. The separate choices and continued tests still require snapshot replies and the correct available apps during an active stream. Normal freshness polling stays enabled.

The frontend check covers the current scene's playing Apple TV with the scene, picker, remote or playback information open. Changing source order, duplicates or unlisted entries can leave the viewer's available apps unchanged. The card must store the new HA state even when it skips drawing. The maintenance tests also exercise a list change without a moving playhead, real app changes, mixed updates and invalid input. Revisit this check if a view starts showing the raw source list.

Wrong destinations, extra or missing final commands, stale title or app choices, failed role updates, unrelated redraws, duplicate subscriptions, missing recovery and resources surviving teardown fail the relevant check. The short position-only tests require zero extra snapshot requests. The report also checks each candidate session for zero queued redraws and zero scene or panel replacements during isolated playback ticks on the scene, in the picker and, on extended runs, with Remote open. The pinned v0.12.1 reference keeps its original bounds. Both builds must receive the latest position. If a future view displays progress, revisit the rendering rule for that view.

Timing values show the median, 95th percentile and IQR (75th minus 25th percentile) in milliseconds. Flags are advisory. A timing flag requires an increase greater than both 20% and 5 ms. Other increases over both 20% and two units are marked for review. Positive DOM growth is always flagged. Repeat suspicious results on the same runner and confirm on a physical device.

Closed chart content is tracked with weak references after forced collection. Growing listener totals include the entire browser session. The test separately counts callbacks owned by the card, window focus and keydown handlers, active subscriptions and teardown. Check an HA-only page and a physical Android device before assigning cause.

Reports live under ignored `tests/evidence/benchmarks/`. The named readiness artifact includes the stage verdicts, aggregate benchmark measurements, environment fingerprints, timing summaries, paired catalog results and historical comparison. Coordinated jobs keep allowlisted intermediate evidence for seven days. Standalone reports and the consolidated report last 30 days. No browser profile, sessions, frames, state payloads, photos, raw logs or screenshots belong in an artifact. A failed run must be investigated before using its results. Recreate both input files for the same revision before combining reports locally.

The historical baseline in `performance/baselines/v0.12.1.txt` contains numeric summary data in JSON text. The text extension keeps the existing public asset policy intact. It is independent of visual and privacy fingerprints. Keep each approved baseline immutable. A new reference requires review of the release commit, card digest, browser and measurement protocol. Add a separate versioned file, pair it with the matching source reference, and update the comparison and contract checks deliberately. Never regenerate references to clear a failure.
