"""Shared measurement conventions. No Home Assistant or browser imports here."""

import json
import math
import os
import shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = ROOT / "tests/evidence/benchmarks"
ROLES = ("admin", "household")


def public_only():
    if (
        "TEST_PROFILE" in os.environ
        or (ROOT / "custom_components/ensemble/userdata").exists()
    ):
        raise SystemExit(
            "Benchmarks require a clean public checkout and default fixtures."
        )
    if not __debug__:
        raise SystemExit("Run performance checks with Python assertions enabled.")


def distribution(samples):
    """Use linearly interpolated quantiles. A missing observation is never a zero ms sample."""
    values = sorted(samples)
    if not values:
        return {"n": 0}

    def percentile(fraction):
        index = fraction * (len(values) - 1)
        low = math.floor(index)
        return values[low] + (index - low) * (values[math.ceil(index)] - values[low])

    return {
        "n": len(values),
        "median": round(percentile(0.50), 3),
        "p95": round(percentile(0.95), 3),
        "iqr": round(percentile(0.75) - percentile(0.25), 3),
        "total": round(sum(values), 3),
    }


def save(name, result):
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / name).write_text(
        json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )


def request(*args):
    """Use the process pipe for local lab control. Never print sessions or responses."""
    print(json.dumps(args), flush=True)
    return json.loads(input())


def install_harness(checkout):
    """Use the same lab and benchmark sources with each archived runtime."""
    tests = checkout / "tests"
    for name in ("test_ha_integration.py", "test_area_scenes.py"):
        shutil.copyfile(HERE.parent / name, tests / name)
    bench = tests / "performance"
    bench.mkdir(exist_ok=True)
    for pattern in ("*.py", "*.js"):
        for source in HERE.glob(pattern):
            shutil.copyfile(source, bench / source.name)
