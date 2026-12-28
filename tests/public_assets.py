"""Review public art and demo data before distribution. Uses only Python's standard library."""

import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REVIEW = Path(__file__).with_name("public_assets.json")

# Paths not in the reviewed inventory may only contain ordinary source or documentation.
TEXT = {".css", ".jinja", ".js", ".md", ".py", ".txt"}
SPECIAL = {
    ".gitattributes",
    ".gitignore",
    "LICENSE",
    "custom_components/ensemble/LICENSE",
    "docs/.nojekyll",
    "docs/index.html",
    "tests/public_assets.json",
    "src/build_order.json",
    "src/translations.json",
    "hacs.json",
    "custom_components/ensemble/manifest.json",
    "custom_components/ensemble/translations/en.json",
}

# Look for drawings in the source as well as files on disk. An SVG can be a JavaScript
# string. Keeping only the drawing lines lets unrelated behavior change independently.
DRAWING = re.compile(
    r"<(?:svg|path|rect|circle|ellipse|line|polygon|polyline|image|use|symbol|img)\b"
    r"|data:image/|createElementNS\(|\bM-?\d[\d. ,]*[a-zA-Z]-?\d",
    re.IGNORECASE,
)
ENTITY = re.compile(
    r"\b(?:alarm_control_panel|binary_sensor|button|calendar|camera|climate|cover|"
    r"device_tracker|fan|input_boolean|input_number|light|lock|media_player|number|"
    r"person|remote|select|sensor|switch|weather)\.([a-z0-9_]+)\b",
    re.IGNORECASE,
)
# These are warnings about the *form* of data. The checks contain no real household values.
PRIVATE_TEXT = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[\w.-]{12,}"
    r"|\b(?:gh[pousr]_|github_pat_|eyJ)[\w.-]{24,}"
    r'|\b(?:password|api_key|access_token|refresh_token|client_secret)["\']?\s*[:=]\s*["\'][^"\'\n]{5,}["\']'
    r"|\b(?:person|device_tracker)\.[a-z0-9_]+"
    r"|\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2}\b"
    r"|\b(?:[\da-f]{2}:){5}[\da-f]{2}\b"
    r"|\b[\w-]+\.(?:local|lan|home\.arpa|ui\.nabu\.casa|duckdns\.org)\b"
    r'|\b(?:latitude|longitude)["\']?\s*[:=]\s*["\']?-?\d+\.\d{3,}',
    re.IGNORECASE,
)


def require(condition, reason):
    """Stop without logging a potentially private value, filename or image."""
    if not condition:
        raise SystemExit(reason)


def digest(content):
    """A checksum changes even if only the metadata inside a file changes."""
    return hashlib.sha256(content).hexdigest()


def fixture_digest(fixture):
    """Ignore only the release number, verified independently against the manifest."""
    data = {**fixture["d"], "version": ""}
    public = {**fixture, "d": data}
    return digest(json.dumps(public, sort_keys=True, separators=(",", ":")).encode())


def drawing_digest(text):
    """Fingerprint SVG and image instructions, including their colors and paths."""
    lines = [line.strip() for line in text.splitlines() if DRAWING.search(line)]
    return digest("\n".join(lines).encode()) if lines else None


def check_fixture(fixture, approved):
    """Check the whole snapshot, not just the dictionary of currently available devices."""
    data = fixture["d"]
    require(
        not any(data.get(k) for k in ("artwork", "playerPaths", "playbackArt"))
        and not fixture.get("iconPaths"),
        "Local artwork is not allowed in the public demo.",
    )
    require(
        all(name.startswith("demo_") for name in ENTITY.findall(json.dumps(fixture)))
        and all(key.partition(".")[2].startswith("demo_") for key in fixture["states"]),
        "Unexpected entity in public demo.",
    )
    # Also catches renamed areas, locations, real events, a hidden extra key or a new device.
    require(
        fixture_digest(fixture) == approved,
        "Public demo data changed. Review the fictional snapshot.",
    )


def check_text(text):
    """Reject likely local addresses, credentials and embedded image files."""
    require(
        not re.search(
            r"[A-Za-z0-9+/]{128,}|data:image/\w[^,\s]*,", text, re.IGNORECASE
        ),
        "Unexpected embedded asset. Use a reviewed public file.",
    )
    # Block pasted JSON projections even inside a source comment or Markdown file.
    require(
        not re.search(
            r'"(?:unassigned|offline|rooms)"\s*:\s*\[[\s\S]{0,4096}?'
            r'"(?:withheld|hasFloors|unassigned)"\s*:\s*(?:\{|\[|true|false)'
            r'|"captured"\s*:\s*"\d{4}-\d{2}-\d{2}[^"]{0,48}"[\s\S]{0,500}?'
            r'"(?:loaded|masked|floors|areas|rows)"\s*:'
            r'|"entity_id"\s*:\s*"[a-z_]+\.[a-z0-9_]+"\s*,\s*'
            r'"(?:device_id|area_id|unique_id)"\s*:',
            text,
        ),
        "Possible registry export or Rehearsal response. Keep local data out of source.",
    )
    require(
        not PRIVATE_TEXT.search(text),
        "Possible private data. Review the changed text locally.",
    )


def check_file(name, content, approved):
    """Validate one repository-relative path. New files must be reviewed before shipping."""
    path = Path(name)
    # A private export might be renamed or put in a subdirectory of the examples.
    parts = {part.casefold() for part in path.parts}
    forbidden = {
        "userdata",
        ".storage",
        "evidence",
        "backup",
        "backups",
        "staging",
        "candidate",
        "logos",
        "marks.yaml",
        "secrets.yaml",
        "migration.yaml",
        "sample.json",
        "private",
    }
    require(
        not parts.intersection(forbidden)
        and not any(part.startswith((".ensemble-", ".env")) for part in parts)
        and not re.search(r"(?:^|[-_./])private(?:[-_./]|$)", name, re.IGNORECASE),
        "Private or recovery path in public files.",
    )
    reviewed = approved["files"].get(name)
    if reviewed is not None:
        require(
            digest(content) == reviewed, "Reviewed public asset or example changed."
        )
        return
    require(
        name in SPECIAL
        or path.suffix in TEXT
        or (path.parent.as_posix() == ".github/workflows" and path.suffix == ".yml"),
        "Unreviewed file type or configuration.",
    )
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError:
        raise SystemExit("Unexpected binary file.") from None
    require("\0" not in text, "Binary content in source file.")
    check_text(text)
    if name in {"src/rehearsal.js", "custom_components/ensemble/rehearsal.py"}:
        require(
            not re.search(
                r"\b(?:callService|callWS|async_call|async_update_entity|async_set|"
                r"localStorage|sessionStorage|indexedDB|sendBeacon|console|logging|"
                r"write_text|write_bytes|POST|PATCH|PUT|DELETE|fetch)\b",
                text,
            ),
            "Review a possible command, export, log or persistent write in Rehearsal.",
        )
    if path.parts[0] == "src":
        require(
            drawing_digest(text) == approved["drawings"].get(name),
            "Inline artwork changed. Review the affected drawing instructions.",
        )


def check_assets(root, names):
    """Bind all reviewed assets to their exact paths, including README and test images."""
    approved = json.loads(REVIEW.read_text(encoding="utf-8"))
    require(approved["files"].keys() <= names, "Missing reviewed public asset.")
    require(approved["drawings"].keys() <= names, "Missing reviewed drawing source.")
    for name in sorted(names):
        # The production build checks the bundle against source, including the two fonts.
        # The preview is checked separately by reconstructing it from that bundle.
        if name in {
            "custom_components/ensemble/frontend/ensemble-card.js",
            "docs/index.html",
        }:
            continue
        check_file(name, (root / name).read_bytes(), approved)
    return approved
