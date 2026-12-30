"""Read-only package checks. Run from a clean checkout with Python 3.12+."""

from __future__ import annotations

import json
import re
import struct
import subprocess
import sys
from pathlib import Path

from offline import render
from public_assets import check_assets, check_fixture, require

ROOT = Path(__file__).resolve().parents[1]
COMPONENT = ROOT / "custom_components/ensemble"
TITLES = ["The Mainstay", "The Retreat", "The Study", "The Lounge"]


RELEASE = re.compile(r"[0-9]+[.][0-9]+[.][0-9]+(?:(?:b|rc)[1-9][0-9]*)?")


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
        "collection/ensemble_apps_f06eb28559.webp",
        "collection/ensemble_lounge_a8b445886e.webp",
        "collection/ensemble_mainstay_a95ed6dad9.webp",
        "collection/ensemble_retreat_b2ade8d451.webp",
        "collection/ensemble_rooms_99116141fe.webp",
        "collection/ensemble_security_dc7faae532.webp",
        "collection/ensemble_study_94e9968c82.webp",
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


def public_files(root):
    """Check what can ship, including new files and archives without Git metadata."""
    if (root / ".git").exists():
        listed = subprocess.check_output(
            ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
            cwd=root,
            text=True,
        )
        names = set(filter(None, listed.split("\0")))
        # Git can ignore a stray photo in the actual installation directory or on Pages.
        folders = [root / name for name in ("custom_components", "docs", "examples")]
    else:
        names = set()
        folders = [root]
    for folder in folders:
        for path in folder.rglob("*"):
            require(not path.is_symlink(), "Unexpected symbolic link.")
            relative = path.relative_to(root)
            if path.is_file() and not {"__pycache__", ".ruff_cache"}.intersection(
                relative.parts
            ):
                names.add(relative.as_posix())
    return names


def check_tree():
    """Inspect files before parsing any public data or following image references."""
    require(not (COMPONENT / "userdata").exists(), "Build from a clean public copy.")
    names = public_files(ROOT)
    for name in names:
        path = ROOT / name
        require(
            path.is_file() and not path.is_symlink() and path.resolve() == path,
            "Missing or linked public file.",
        )
        check_install_path(path)
    return check_assets(ROOT, names)


def check_preview(approved, version):
    """Rebuild the whole offline page in memory to catch extra HTML, art or data."""
    html = (ROOT / "docs/index.html").read_text(encoding="utf-8")
    try:
        fixture, _ = json.JSONDecoder().raw_decode(html.split(",fixture=", 1)[1])
        check_fixture(fixture, approved["fixture"])
    except (IndexError, KeyError, TypeError, ValueError, AttributeError):
        raise SystemExit("Malformed public demo data.") from None
    data = fixture["d"]
    require(data["version"] == version, "Rebuild the preview for this release.")
    order = data["order"]
    require(
        [data["pages"][key]["title"] for key in order[:4]] == TITLES,
        "Scene titles changed.",
    )
    require(
        order == ["mainstay", "retreat", "study", "lounge", "rooms", "apps", "security"]
        and set(data["pages"]) == set(order)
        and all(data["pages"][key]["background"] == key + ".webp" for key in order),
        "Unexpected demo page or image.",
    )
    # render() reads only the approved backgrounds and the local mock service script.
    expected = render(COMPONENT, fixture, ROOT / "examples/demo/backgrounds")
    require(
        html == expected and "connect-src 'none'" in html,
        "Rebuild the public demo. The bundle, pictures or offline shell differ.",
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
    approved = check_tree()
    # Verify that the generated card contains exactly the reviewed sources and fonts.
    # Do this here too so running this file alone checks the shipped code.
    subprocess.run([sys.executable, str(ROOT / "build.py"), "--check"], check=True)
    manifest = json.loads((COMPONENT / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    check_metadata()
    check_preview(approved, version)
    print(f"Ensemble {version} package checks passed.")
