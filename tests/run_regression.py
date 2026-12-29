"""Run independent regressions even if another suite fails. Use loopback HA only."""

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BROWSER = os.getenv("BROWSER_PYTHON", sys.executable)
HA = os.getenv("HA", sys.executable)


def main() -> int:
    """Report every result, including checks blocked by a missing prerequisite."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--functional-only",
        action="store_true",
        help="Coordinated CI only. The release gate requires separate benchmark evidence.",
    )
    args = parser.parse_args()
    (HERE / "evidence").mkdir(exist_ok=True)
    output = HERE / "evidence" / "stages.json"
    output.unlink(missing_ok=True)
    results = {}

    def run(name, python, script, *args, requires=None, **settings):
        """Run one independent script and record success, failure or a missing prerequisite."""
        # Never reuse an old snapshot or HTML file after its producer failed.
        if requires and results[requires] != "PASS":
            results[name] = f"BLOCKED by {requires}"
            return
        print(f"Checking {name} ({script})", flush=True)
        env = {
            **os.environ,
            "ENSEMBLE_STARTER": "0",
            "ENSEMBLE_BROWSER": "0",
            **settings,
        }
        try:
            subprocess.run(
                [python, "-Bu", script, *args], cwd=HERE, env=env, check=True
            )
        except subprocess.CalledProcessError as exc:
            results[name] = f"FAIL (exit {exc.returncode})"
        except OSError as exc:
            print(f"Could not start {name}: {exc}", flush=True)
            results[name] = "FAIL (launch)"
        else:
            results[name] = "PASS"

    run("Build", sys.executable, "../build.py", "--check")
    run("Public release files", sys.executable, "validate_release.py")
    run("Privacy and artwork safeguards", sys.executable, "privacy.py")
    run("Profiles", HA, "profiles.py")
    run("Entertainment safeguards", HA, "av_protections.py")
    run("Profile updates", HA, "profile_updates.py")
    run("Schema 3 profiles", HA, "area_profiles.py")
    run("Studio transactions", HA, "studio_transactions.py")
    run("Occupancy replay", HA, "core_data.py")
    run("Recorder history", HA, "core_recorder.py")
    run("Starter", HA, "ha_integration_lab.py", ENSEMBLE_STARTER="1")
    run("Rehearsal isolation", HA, "rehearsal_lab.py")
    run("Onboarding and report", BROWSER, "rehearsal_ui.py")
    run("Compose activation and rollback", HA, "compose_lab.py", ENSEMBLE_BROWSER="1")
    run("HA integration", HA, "ha_integration_lab.py")
    run("Generate preview", BROWSER, "generate_preview.py", requires="HA integration")
    run(
        "Signed-in dashboard",
        HA,
        "ha_integration_lab.py",
        requires="Generate preview",
        ENSEMBLE_BROWSER="1",
    )
    for suite in ("behavior", "visual", "gestures", "configurable_ui"):
        run(suite, BROWSER, f"{suite}.py", requires="Generate preview")

    # This check uses the committed Pages demo, independent of the lab snapshot.
    run("Standalone demo", BROWSER, "preview_smoke.py")
    standalone = str(HERE.parent / "docs/index.html")
    run("Maintenance and delayed replies", BROWSER, "maintenance.py")
    run("Entertainment confirmations", BROWSER, "av_protections_ui.py", standalone)
    run("Playback artwork", BROWSER, "playback_artwork.py")
    run("Demo audio", BROWSER, "demo_audio.py", standalone)
    run("Balanced typography", BROWSER, "typography_phase1.py", standalone)
    run("Enlarged dock", BROWSER, "dock_accessibility.py", standalone)
    run("Scene fit", BROWSER, "scene_fit_phase1.py", standalone)
    run("Scene lighting and live dimming", BROWSER, "lighting_phase2.py", standalone)
    run("Backstage diagnostics", BROWSER, "backstage_phase2.py", standalone)
    run(
        "Playback icons and device status",
        BROWSER,
        "entertainment_phase3.py",
        standalone,
    )
    run("Media identity", BROWSER, "media_identity_phase3.py", standalone)
    run("Keyboard focus", BROWSER, "keyboard_phase3.py", standalone)
    run("Weather and source selection", BROWSER, "weather_phase4.py", standalone)
    run("Atmosphere and history", BROWSER, "atmosphere_phase4.py", standalone)
    run("Security and occupancy", BROWSER, "security_phase4.py", standalone)
    run("Scene swipe continuity", BROWSER, "carousel_retest.py", standalone)
    run("Layout, spacing and target sizes", BROWSER, "layout_rules.py", standalone)
    # A private profile stays outside the repository. Never write its data to docs.
    snapshot = HERE / "evidence/area-snapshot.json"
    demo = HERE / "evidence/area-preview.html"
    run(
        "Area profile and signed-in UI",
        HA,
        "area_scenes.py",
        ENSEMBLE_BROWSER="1",
        SNAPSHOT=str(snapshot),
    )
    run(
        "Render area preview",
        BROWSER,
        "render_demo.py",
        SNAPSHOT=str(snapshot),
        DEMO_OUTPUT=str(demo),
        requires="Area profile and signed-in UI",
    )
    for suite in (
        "behavior",
        "visual",
        "gestures",
        "configurable_ui",
        "household_ui",
        "beta_ui",
        "release_ui",
    ):
        run(
            "Area " + suite,
            BROWSER,
            suite + ".py",
            str(demo),
            requires="Render area preview",
        )
    # Independent public benchmarks have their own temporary test installations.
    # Run them after the other browsers close to avoid distorting timing samples.
    if args.functional_only:
        print("Performance runs separately. This job alone cannot qualify a release.")
    elif "TEST_PROFILE" not in os.environ:
        run("Performance and stability", BROWSER, "performance/benchmarks.py", HA=HA)
    else:
        print("Public benchmarks excluded from private-profile simulations.")
    if "TEST_PROFILE" not in os.environ:
        output.write_text(json.dumps(results, indent=2), encoding="utf-8")
    rows = ["## Ensemble simulation", "", "| Check | Result |", "| --- | --- |"]
    rows.extend(f"| {name} | {result} |" for name, result in results.items())
    summary = "\n".join(rows)
    print(summary, flush=True)
    if path := os.getenv("GITHUB_STEP_SUMMARY"):
        with Path(path).open("a", encoding="utf-8") as output:
            print(summary, file=output)

    return int(any(result != "PASS" for result in results.values()))


if __name__ == "__main__":
    raise SystemExit(main())
