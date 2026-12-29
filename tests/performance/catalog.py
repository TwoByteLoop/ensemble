"""Measure the b1 and candidate area catalog on one runner, outside the fixed baseline."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

from common import HERE, ROOT, public_only, request, save

B1 = "37c2c6588a99d618c068da307b4a568be688ac17"
ARCHIVE = "e601e4b92b0755073fd6d09d1861bf40628e1a870bab06b1b7bc5df3a1a1263b"


def exercise(lab):
    """Repeat both halves to catch a stale picker even when the last list matches."""
    from checks import reconnect

    for batch in range(3):
        for start in (0, 15):
            clients = lab.stream(
                f"{batch}-{start}", "choices", 15, 0.12, start, settle=1000
            )
            for client, item in zip(lab.clients, clients, strict=True):
                client.until(
                    f"card.$('.playing')?.textContent.includes('Episode {start + 14}')"
                )
                client.until(
                    "card.d.pages[card.d.home].av.supported.length"
                    + ("===1" if start else ">1")
                )
                replies = item["traffic"]["down_snapshot"]
                assert replies["count"] and not replies.get("failed")
                assert (
                    replies.get("full", 0) + replies.get("ack", 0) == replies["count"]
                )
        request("reset")
        for client in lab.clients:
            client.until("card.$('.playing')?.textContent.includes('Episode start')")
        lab.wait(900)
    for state in (True, False):
        assert request("role", state) is state
        lab.viewer.until("card.d.admin" if state else "!card.d.admin && !card.d.issues")
        lab.admin.until("card.d.admin")
    reconnect(lab, 2)
    lab.viewer.until("!card.d.admin && !card.d.issues")
    lab.admin.until("card.d.admin")


def measure(root):
    result = root / "tests/evidence/benchmarks/catalog.json"
    result.unlink(missing_ok=True)
    subprocess.run(
        [os.environ["HA"], "-Bu", "tests/performance/lab.py", "catalog"],
        cwd=root,
        check=True,
        timeout=420,
    )
    trials = json.loads(result.read_text())
    assert trials["closed"]["server"]["subscriptions"] == 0
    totals = []
    for batch in range(3):
        row = dict.fromkeys(
            (
                "count",
                "same",
                "full",
                "same_full",
                "ack",
                "bytes",
                "reply_ms",
                "sent_bytes",
            ),
            0,
        )
        for start in (0, 15):
            for item in trials[f"{batch}-{start}"]["clients"].values():
                traffic = item["traffic"]
                for key in row:
                    row[key] += (
                        traffic["up_snapshot"]["bytes"]
                        if key == "sent_bytes"
                        else traffic["down_snapshot"].get(key, 0)
                    )
        totals.append(row)
    return totals


def main():
    public_only()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag-zip", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        if args.tag_zip:
            archive = args.tag_zip
            if hashlib.sha256(archive.read_bytes()).hexdigest() != ARCHIVE:
                raise ValueError("Unexpected b1 source archive")
            old = root / "ensemble-0.14.0b1"
        else:
            archive = root / "source.zip"
            old = root / "old"
            subprocess.run(
                ["git", "archive", "-o", str(archive), B1], cwd=ROOT, check=True
            )
        with zipfile.ZipFile(archive) as source:
            if source.comment.decode() != B1:
                raise ValueError("Wrong b1 release")
            source.extractall(root if args.tag_zip else old)
        for pattern in ("*.py", "*.js"):
            for src in HERE.glob(pattern):
                shutil.copyfile(src, old / "tests/performance" / src.name)
        comparison = {"revision": B1, "before": measure(old), "after": measure(ROOT)}
        save("catalog-comparison.json", comparison)
        print(json.dumps(comparison, indent=2))


if __name__ == "__main__":
    main()
