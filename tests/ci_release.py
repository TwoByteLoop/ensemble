"""Read-only verification of release identity and promotion scope. No remote writes."""

import io
import json
import os
import re
import subprocess
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "custom_components/ensemble/manifest.json"
VERSION_FILES = {
    MANIFEST,
    "custom_components/ensemble/_version.py",
    "docs/index.html",
    "tools/read_only_audit.jinja",
}
GUIDES = {
    "CHANGELOG.md",
    "README.md",
    "CONFIGURATION.md",
    "QUICK_START.md",
    "tools/AUDIT_PROMPT.md",
    "tests/RESULTS.md",
}


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def verify_tag(version, ref, revision, head):
    if ref != "refs/tags/v" + version or revision != head:
        raise ValueError("Tag, commit and manifest must match")


def check_channel(version, published, latest):
    beta = bool(re.search(r"(?:b|rc)[0-9]+$", version))
    if (
        published["tag_name"] != "v" + version
        or published["draft"]
        or published["prerelease"] != beta
        or latest["draft"]
        or latest["prerelease"]
        or (latest["tag_name"] == published["tag_name"]) == beta
    ):
        raise ValueError("Release channel mismatch")


def verify_archive(raw, revision, files):
    """Compare extracted paths and bytes, independent of archive name or compression."""
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        if z.comment.decode() != revision:
            raise ValueError("Archive commit differs from tag")
        seen = set()
        for member in z.infolist():
            if member.is_dir():
                continue
            path = member.filename.partition("/")[2]
            if (
                path in seen
                or path not in files
                or member.file_size != len(files[path])
                or (member.external_attr >> 16) & 0o170000 == 0o120000
                or z.read(member) != files[path]
            ):
                raise ValueError("Unexpected archive contents")
            seen.add(path)
        if seen != set(files):
            raise ValueError("Missing archive content")


def verify_publication(version, head):
    # Use the read-only workflow token solely through the GitHub CLI environment.
    def api(path):
        return subprocess.check_output(
            ["gh", "api", "repos/{owner}/{repo}/" + path], cwd=ROOT
        )

    files = {
        p: (ROOT / p).read_bytes()
        for p in git("ls-files", "-z").decode().split("\0")
        if p
    }
    for delay in (0, 5, 15, 30):
        time.sleep(delay)
        try:
            release = json.loads(api("releases/tags/v" + version))
            latest = json.loads(api("releases/latest"))
            check_channel(version, release, latest)
            verify_archive(api("zipball/v" + version), head, files)
            print(
                "Published source and channel verified. Current stable",
                latest["tag_name"],
            )
            return
        except (ValueError, subprocess.CalledProcessError, zipfile.BadZipFile):
            if delay == 30:
                raise


def exact_change(path, before, after, old, new):
    if path in GUIDES:
        return True
    return (
        path in VERSION_FILES
        and before.count(old) == 1
        and before.replace(old, new) == after
    )


def metadata_only(tag, version):
    """Informational only. No classification can remove a required job."""

    def tree(ref):
        entries = git("ls-tree", "-r", "-z", ref).decode().split("\0")
        return {
            entry.split("\t", 1)[1]: entry.split("\t", 1)[0].split()
            for entry in entries
            if entry
        }

    old, new = tree(tag), tree("HEAD")
    if set(old) != set(new):
        return False
    for path, info in old.items():
        if info == new[path]:
            continue
        if info[:2] != new[path][:2] or info[0] != "100644":
            return False
        if not exact_change(
            path,
            git("show", tag + ":" + path),
            git("show", "HEAD:" + path),
            tag[1:].encode(),
            version.encode(),
        ):
            return False
    return True


def promotion(version):
    tags = (
        git("tag", "--merged", "HEAD", "--sort=-version:refname").decode().splitlines()
    )
    tag = next(
        (
            t
            for t in tags
            if re.fullmatch("v" + re.escape(version) + r"(?:b|rc)[1-9][0-9]*", t)
        ),
        None,
    )
    decision = "Full testing required"
    if tag and metadata_only(tag, version):
        decision = f"Only approved documentation and exact version edits since {tag}"
    text = f"\n### Promotion review\n\n{decision}. All release checks remain mandatory in this pilot.\n"
    for file in (
        Path(os.environ["GITHUB_STEP_SUMMARY"]),
        ROOT / "tests/evidence/readiness/summary.md",
    ):
        with file.open("a", encoding="utf-8") as output:
            output.write(text)


if __name__ == "__main__":
    version = json.loads((ROOT / MANIFEST).read_text())["version"]
    if sys.argv[1] == "promotion":
        promotion(version)
    else:
        head = git("rev-parse", "HEAD").decode().strip()
        verify_tag(version, os.environ["GITHUB_REF"], os.environ["GITHUB_SHA"], head)
        if sys.argv[1] == "published":
            verify_publication(version, head)
