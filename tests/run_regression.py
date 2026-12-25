"""Reproduce the release tests using two local Python environments and loopback HA."""

import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BROWSER = os.getenv("BROWSER_PYTHON", sys.executable)
HA = os.getenv("HA", sys.executable)


def run(python, script, **settings):
    """Fail on any test failure. No account credentials are required."""
    print(f"Checking {script} {settings}", flush=True)
    env = {**os.environ, "ENSEMBLE_STARTER": "0", "ENSEMBLE_BROWSER": "0", **settings}
    subprocess.run([python, "-Bu", script], cwd=HERE, env=env, check=True)


if __name__ == "__main__":
    (HERE / "evidence").mkdir(exist_ok=True)
    subprocess.run(
        [sys.executable, "-B", "build.py", "--check"], cwd=HERE.parent, check=True
    )
    run(HA, "profiles.py")
    run(HA, "profile_updates.py")
    run(HA, "ha_integration_lab.py", ENSEMBLE_STARTER="1")
    run(HA, "ha_integration_lab.py")
    run(BROWSER, "generate_preview.py")
    run(HA, "ha_integration_lab.py", ENSEMBLE_BROWSER="1")
    for suite in ["behavior.py", "visual.py", "gestures.py", "configurable_ui.py"]:
        run(BROWSER, suite)
    print("All suites passed", flush=True)
