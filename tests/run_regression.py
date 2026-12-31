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
    run("Privacy and artwork safeguards", sys.executable, "test_privacy.py")
    run("Profiles", HA, "test_profiles.py")
    run("Scene settings and zones", HA, "test_scene_options.py")
    run("Shared audio systems", HA, "test_audio_systems.py")
    run("Entertainment safeguards", HA, "test_av_protections.py")
    run("Profile updates", HA, "test_profile_updates.py")
    run("Schema 3 profiles", HA, "test_area_profiles.py")
    run("Studio transactions", HA, "test_studio_transactions.py")
    run("Occupancy replay", HA, "test_occupancy.py")
    run("Recorder history", HA, "test_recorder.py")
    run("Starter", HA, "test_ha_integration.py", ENSEMBLE_STARTER="1")
    run("Rehearsal isolation", HA, "test_rehearsal.py")
    run("Onboarding and report", BROWSER, "test_rehearsal_ui.py")
    run("Compose activation and rollback", HA, "test_compose.py", ENSEMBLE_BROWSER="1")
    run("Scene drafts and gallery", BROWSER, "test_b5_compose.py")
    run("Shared equipment commands", HA, "test_b5_equipment.py")
    run("Authenticated equipment", HA, "test_b5_equipment_ha.py")
    run("Entertainment setup", BROWSER, "test_b5_equipment_ui.py")
    run("Discovery data and permissions", HA, "test_discovery_cases.py")
    run("Scene discovery and diagnostics", BROWSER, "test_scene_discovery_ui.py", HA=HA)
    run("System shortcuts and remote", BROWSER, "test_b5_playback.py")
    run("Portable gallery", HA, "test_b5_gallery.py")
    run("HA integration", HA, "test_ha_integration.py")
    run("Generate preview", BROWSER, "generate_preview.py", requires="HA integration")
    run(
        "Signed-in dashboard",
        HA,
        "test_ha_integration.py",
        requires="Generate preview",
        ENSEMBLE_BROWSER="1",
    )
    for suite in ("behavior", "visual", "gestures", "configurable_ui"):
        run(suite, BROWSER, f"test_{suite}.py", requires="Generate preview")

    # This check uses the committed Pages demo, independent of the lab snapshot.
    run("Standalone demo", BROWSER, "test_demo_smoke.py")
    standalone = str(HERE.parent / "docs/index.html")
    run("Maintenance and delayed replies", BROWSER, "test_delayed_replies.py")
    run("Available readings and activity", BROWSER, "test_activity_details.py")
    run("Entertainment confirmations", BROWSER, "test_av_protections_ui.py", standalone)
    run("Playback artwork", BROWSER, "test_playback_artwork.py")
    run("Demo audio", BROWSER, "test_demo_audio.py", standalone)
    run("Balanced typography", BROWSER, "test_typography.py", standalone)
    run("Enlarged dock", BROWSER, "test_dock_accessibility.py", standalone)
    run("Scene fit", BROWSER, "test_scene_fit.py", standalone)
    run("Scene lighting and live dimming", BROWSER, "test_lighting.py", standalone)
    run("Backstage diagnostics", BROWSER, "test_backstage.py", standalone)
    run(
        "Playback icons and device status",
        BROWSER,
        "test_entertainment.py",
        standalone,
    )
    run("Media identity", BROWSER, "test_media_identity.py", standalone)
    run("Keyboard focus", BROWSER, "test_keyboard.py", standalone)
    run("Weather and source selection", BROWSER, "test_weather.py", standalone)
    run("Atmosphere and history", BROWSER, "test_atmosphere.py", standalone)
    run("Security and occupancy", BROWSER, "test_security.py", standalone)
    run("Scene swipe continuity", BROWSER, "test_scene_swipes.py", standalone)
    run("Layout, spacing and target sizes", BROWSER, "test_layout_rules.py", standalone)
    # A private profile stays outside the repository. Never write its data to docs.
    snapshot = HERE / "evidence/area-snapshot.json"
    demo = HERE / "evidence/area-preview.html"
    run(
        "Area profile and signed-in UI",
        HA,
        "test_area_scenes.py",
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
    # Display names remain stable for historical reports and coverage checks.
    area_tests = {
        "behavior": "test_behavior.py",
        "visual": "test_visual.py",
        "gestures": "test_gestures.py",
        "configurable_ui": "test_configurable_ui.py",
        "household_ui": "test_household_ui.py",
        "beta_ui": "test_adaptive_ui.py",
        "release_ui": "test_area_controls.py",
    }
    for suite, script in area_tests.items():
        run(
            "Area " + suite,
            BROWSER,
            script,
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
