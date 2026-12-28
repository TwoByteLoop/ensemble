"""Read-only package checks. Run from a clean checkout with Python 3.12+."""

from __future__ import annotations

import base64
import json
import re
import struct
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
COMPONENT = ROOT / "custom_components/ensemble"
TITLES = ["The Mainstay", "The Retreat", "The Study", "The Lounge"]


RELEASE = re.compile(r"[0-9]+[.][0-9]+[.][0-9]+(?:(?:b|rc)[1-9][0-9]*)?")


def require(condition, reason):
    """Fail the release without logging values from the file that failed."""
    if not condition:
        raise SystemExit(reason)


def check_install_path(path: Path) -> None:
    """Only source code, designated metadata and packaged assets belong here."""
    if not path.is_relative_to(COMPONENT):
        return
    rel = path.relative_to(COMPONENT)
    if rel.parts[0] in {"__pycache__", ".ruff_cache"}:
        return
    allowed = {
        "LICENSE",
        "manifest.json",
        "services.yaml",
        "translations/en.json",
        "brand/icon.png",
        "brand/icon@2x.png",
        "frontend/ensemble-card.js",
        "credits/NOTICE.txt",
        "credits/Apache-2.0.txt",
        "defaults/backgrounds/welcome.webp",
        "defaults/config/apps.yaml",
        "defaults/config/common.yaml",
    }
    require(
        not path.is_symlink()
        and (
            rel.as_posix() in allowed
            or len(rel.parts) == 1
            and path.suffix == ".py"
            and path.stem.isidentifier()
        ),
        "Unexpected installed file. Check for recovery data.",
    )


def check_tree():
    """Catch common accidental exports. Manual review is still required."""
    require(not (COMPONENT / "userdata").exists(), "Build from a clean public copy.")
    for path in COMPONENT.rglob("*"):
        if path.is_file() or path.is_symlink():
            check_install_path(path)
    # Check staged files and tracked files in CI. A source archive has no .git.
    if not (ROOT / ".git").exists():
        return
    paths = subprocess.check_output(
        ["git", "ls-files", "-z"], cwd=ROOT, text=True
    ).split("\0")
    forbidden = {"userdata", ".storage", "evidence", "backups", "staging", "candidate"}
    for name in filter(None, paths):
        path = ROOT / name
        check_install_path(path)
        require(
            not any(part.startswith(".ensemble-") for part in path.parts),
            "Recovery path tracked",
        )
        require(not path.is_symlink(), "Review tracked symbolic links.")
        require(
            not forbidden.intersection(Path(name).parts), "Private directory tracked."
        )
        require(
            path.name not in {"sample.json", "secrets.yaml", "migration.yaml"}
            and not path.name.startswith(".env"),
            "Local settings tracked.",
        )
        require(
            path.suffix.lower()
            not in {".log", ".zip", ".db", ".tar", ".pem", ".har", ".key", ".bak"},
            "Unexpected private artifact.",
        )
        if path.suffix.lower() == ".html":
            require(
                name == "docs/index.html", "Only the demo belongs in the repository."
            )


def check_preview():
    """Verify every embedded picture against the fictional demo and check card parity."""
    html = (ROOT / "docs/index.html").read_text(encoding="utf-8")
    card = (COMPONENT / "frontend/ensemble-card.js").read_text(encoding="utf-8")
    require(
        card in html and "connect-src 'none'" in html, "Missing card or offline policy."
    )
    decoder = json.JSONDecoder()
    pictures, _ = decoder.raw_decode(html.split("\nconst pictures=", 1)[1])
    fixture, _ = decoder.raw_decode(html.split(",fixture=", 1)[1])
    data = fixture["d"]
    require(data["version"] == version, "Rebuild the preview for this release.")
    order = data["order"]
    require(
        [data["pages"][key]["title"] for key in order[:4]] == TITLES,
        "Scene titles changed.",
    )
    require(
        order == ["mainstay", "retreat", "study", "lounge", "rooms", "apps", "security"]
        and set(pictures) == set(data["pages"]) == set(order),
        "Unexpected demo page.",
    )
    for key, encoded in pictures.items():
        stem = key
        require(
            data["pages"][key]["background"] == stem + ".webp",
            "Unexpected image assignment",
        )
        image = ROOT / f"examples/demo/backgrounds/{stem}.webp"
        require(
            base64.b64decode(encoded, validate=True) == image.read_bytes(),
            "Unexpected picture.",
        )
    require(
        not data["artwork"] and not data["playerPaths"] and not data.get("playbackArt"),
        "Unexpected private artwork.",
    )
    require(
        all(
            key.partition(".")[2].startswith(("demo_", "test_", "mock_"))
            for key in fixture["states"]
        ),
        "Unexpected demo entity.",
    )
    require(
        (ROOT / "tests/mock_home_assistant.js").read_text(encoding="utf-8") in html,
        "Rebuild the preview after editing simulated services.",
    )


def check_metadata():
    """Check local invariants before HACS verifies the public repository."""
    folders = [
        item.name
        for item in COMPONENT.parent.iterdir()
        if item.is_dir() and not item.name.startswith(".")
    ]
    require(
        folders == ["ensemble"] and manifest["domain"] == "ensemble",
        "Unexpected domain layout.",
    )
    require(
        RELEASE.fullmatch(version),
        "Invalid release version.",
    )
    for label in ("0.12.0b1", "0.12.0rc1", "0.12.0", "0.12.1"):
        require(RELEASE.fullmatch(label), "Supported version rejected")
    for label in (
        "v0.12.0b1",
        "0.12.0b0",
        "0.12.0rc",
        "0.12.0b01",
        "0.12.0-beta1",
        "0.12b1",
        "0.12.0rc1x",
    ):
        require(not RELEASE.fullmatch(label), "Malformed version accepted")
    hacs = json.loads((ROOT / "hacs.json").read_text(encoding="utf-8"))
    require(
        hacs["persistent_directory"] == "userdata" and hacs["name"] == manifest["name"],
        "Invalid HACS metadata.",
    )
    repo = manifest["documentation"]
    require(
        repo.startswith("https://github.com/") and "/OWNER/" not in repo,
        "Run the preparation tool with your repository name.",
    )
    require(
        manifest["issue_tracker"] == repo + "/issues"
        and manifest["codeowners"]
        and "@OWNER" not in manifest["codeowners"],
        "Review maintainer metadata.",
    )
    # HACS installs the component alone. The preview also travels independently.
    html = (ROOT / "docs/index.html").read_text(encoding="utf-8")
    license_text = (ROOT / "LICENSE").read_text(encoding="utf-8")
    require(
        license_text.startswith("Ensemble Personal Use License 1.0\n")
        and "Commercial rights reserved." in license_text,
        "Check the personal-use license and commercial reservation.",
    )
    for name in ("LICENSE", "credits/NOTICE.txt", "credits/Apache-2.0.txt"):
        contents = (ROOT / name).read_text(encoding="utf-8")
        require(
            contents.strip()
            and contents == (COMPONENT / name).read_text(encoding="utf-8")
            and contents in html,
            f"Missing or stale notice in component or preview: {name}",
        )
    owner, repository = repo.removeprefix("https://github.com/").split("/")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    require(
        f"owner={owner}&repository={repository}&category=integration" in readme
        and f"(https://github.com/{owner})" in readme
        and "https://github.com/OWNER" not in readme,
        "Check custom repository and commercial contact links.",
    )
    for name, width in [("icon.png", 256), ("icon@2x.png", 512)]:
        blob = (COMPONENT / "brand" / name).read_bytes()
        require(
            blob[:8] == b"\x89PNG\r\n\x1a\n"
            and struct.unpack(">II", blob[16:24]) == (width, width),
            "Check icon dimensions.",
        )


if __name__ == "__main__":
    manifest = json.loads((COMPONENT / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    check_tree()
    check_metadata()
    check_preview()
    print(f"Ensemble {version} package checks passed.")
