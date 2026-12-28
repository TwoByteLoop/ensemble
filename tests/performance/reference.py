"""Measure the fixed v0.12.1 tree with today's test harness on the same runner."""

import argparse
import hashlib
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from common import HERE, OUT, ROOT, public_only
from report import CARD, REVISION

ARCHIVE_SHA256 = "4e86c790293697dc7674c8aec4b21494d842830d0502db2a4f1adae9794d2b67"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--tag-zip",
        type=Path,
        help="Use the verified public v0.12.1 archive without Git history",
    )
    args = parser.parse_args()
    public_only()
    OUT.mkdir(parents=True, exist_ok=True)
    destination = OUT / "reference.json"
    destination.unlink(missing_ok=True)
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp)
        # Keep the Git-generated ZIP outside the extracted tree. Public release
        # validation scans every file in a checkout with no Git index.
        checkout = path / "checkout"
        if args.tag_zip:
            archive = args.tag_zip
            if hashlib.sha256(archive.read_bytes()).hexdigest() != ARCHIVE_SHA256:
                raise SystemExit("Unrecognized reference archive")
            reference = checkout / "ensemble-0.12.1"
        else:
            archive = path / "source.zip"
            reference = checkout
            subprocess.run(
                ["git", "archive", "--format=zip", "-o", str(archive), REVISION],
                cwd=ROOT,
                check=True,
            )
        with zipfile.ZipFile(archive) as bundle:
            if bundle.comment.decode() != REVISION:
                raise SystemExit("Unexpected reference revision")
            bundle.extractall(checkout)
        card = reference / "custom_components/ensemble/frontend/ensemble-card.js"
        assert hashlib.sha256(card.read_bytes()).hexdigest() == CARD
        # Keep the old runtime, fixtures and demo together. Only test code is overlaid.
        for file in ("ha_integration_lab.py", "area_scenes.py"):
            shutil.copyfile(HERE.parent / file, reference / "tests" / file)
        bench = reference / "tests/performance"
        bench.mkdir()
        for pattern in ("*.py", "*.js"):
            for source in HERE.glob(pattern):
                shutil.copyfile(source, bench / source.name)
        for script in (
            ["build.py", "--check"],
            ["tests/validate_release.py"],
            ["tests/performance/benchmarks.py"],
        ):
            subprocess.run([sys.executable, "-Bu", *script], cwd=reference, check=True)
        shutil.copyfile(reference / "tests/evidence/benchmarks/short.json", destination)


if __name__ == "__main__":
    main()
