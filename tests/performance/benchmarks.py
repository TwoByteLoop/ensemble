"""Run fresh public benchmarks. The short suite also runs under run_regression.py."""

import argparse
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

from common import HERE, OUT, ROOT, public_only, save


def run_job(job):
    browser = job in {"browser", "endurance"}
    python = sys.executable if browser else os.environ["HA"]
    script = "browser.py" if browser else "lab.py"
    result = OUT / (job + ".json")
    result.unlink(missing_ok=True)
    print("Starting", job, flush=True)
    subprocess.run(
        [python, "-Bu", str(HERE / script), job],
        check=True,
        cwd=HERE.parent,
        env={**os.environ, "BROWSER_PYTHON": sys.executable},
        timeout=1200,
    )
    data = json.loads(result.read_text(encoding="utf-8"))
    print("Passed", job, flush=True)
    return data


def batch(jobs):
    # Independent fixtures use separate processes, loopback ports and HA homes.
    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        return dict(zip(jobs, pool.map(run_job, jobs), strict=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--extended",
        action="store_true",
        help="Run sustained workloads instead of the short suite",
    )
    args = parser.parse_args()
    public_only()
    if not os.getenv("HA"):
        parser.error("Set HA to the pinned Home Assistant Python executable")
    suite = "extended" if args.extended else "short"
    (OUT / (suite + ".json")).unlink(missing_ok=True)
    if args.extended:
        results = batch(["watch", "hidden", "stress", "recovery", "endurance"])
    else:
        # Avoid running other loads while measuring touch and frame distributions.
        results = {"browser": run_job("browser"), **batch(["indexed", "area"])}
    save(suite + ".json", results)
    print(
        "PASS",
        suite,
        "benchmarks for",
        json.loads((ROOT / "custom_components/ensemble/manifest.json").read_text())[
            "version"
        ],
    )


if __name__ == "__main__":
    main()
