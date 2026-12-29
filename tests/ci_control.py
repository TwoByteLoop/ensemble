"""Choose a CI path and check its exact results. This module uses no credentials."""

import argparse
import json
import os
from pathlib import Path

FAST = ("package", "hassfest", "hacs")
NEW = ("functional", "pair", "sustained")
CLASSIC = ("simulation", "short", "extended")
TRIAL = "refs/heads/feature/ci-optimization"


def route(event, ref, base, setting):
    """Require a comparison by default, even if a repository variable is mistyped."""
    if event == "workflow_dispatch" or (event == "push" and ref == TRIAL):
        return "compare"
    candidate = (event == "push" and ref == "refs/heads/beta") or (
        event == "pull_request" and base == "main"
    )
    if not candidate:
        return "quick"
    if setting not in ("", "compare", "optimized"):
        raise ValueError("ENSEMBLE_CI_MODE must be compare or optimized")
    return setting or "compare"


def current():
    return route(
        os.environ["GITHUB_EVENT_NAME"],
        os.environ["GITHUB_REF"],
        os.getenv("GITHUB_BASE_REF", ""),
        os.getenv("CI_MODE", ""),
    )


def check_jobs(mode, jobs):
    """Never count a blocked, skipped or cancelled prerequisite as a pass."""
    if mode not in ("quick", "compare", "optimized"):
        raise ValueError("Missing CI plan")
    required = {"plan", *FAST}
    if mode != "quick":
        required.update(NEW)
    if mode == "compare":
        required.update(CLASSIC)
    if jobs["plan"]["outputs"].get("mode") != mode:
        raise ValueError("Plan changed. Re-run all jobs.")
    for name in ("plan", *FAST, *NEW, *CLASSIC):
        expected = "success" if name in required else "skipped"
        if jobs[name]["result"] != expected:
            raise ValueError(f"{name} must be {expected}. Check its job log.")
    names = []
    for name in (*NEW, *CLASSIC):
        if name in required:
            artifact = jobs[name]["outputs"]["artifact"]
            if not artifact.isdigit() or artifact in names:
                raise ValueError("Missing or duplicate producer artifact")
            names.append(artifact)
    return ",".join(names)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["plan", "check"])
    args = parser.parse_args()
    mode = current()
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        if args.operation == "check":
            ids = check_jobs(mode, json.loads(os.environ["JOBS"]))
            print(f"ids={ids}", file=output)
        print(f"mode={mode}", file=output)
    print("Ensemble CI path", mode)


if __name__ == "__main__":
    main()
