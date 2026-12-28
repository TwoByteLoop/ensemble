"""Share Playwright helpers across isolated browser tests with fictional devices."""

import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

__all__ = ["sync_playwright"]

ROOT = Path(__file__).resolve().parent
VERSION = json.loads(
    (ROOT.parent / "custom_components/ensemble/manifest.json").read_text(
        encoding="utf-8"
    )
)["version"]
# A supplied filename lets the same test run against an archived demo. Otherwise use the preview
# for the version in the manifest.
PREVIEW = (
    Path(sys.argv[1]).resolve()
    if len(sys.argv) > 1
    else ROOT / f"Ensemble-v{VERSION}-preview.html"
)
OUT = ROOT / "evidence"
OUT.mkdir(exist_ok=True)


def launch(p):
    """Start the default Playwright browser or the local Chromium selected by the caller."""
    opts = {}
    if os.getenv("CHROMIUM_PATH"):
        opts["executable_path"] = os.environ["CHROMIUM_PATH"]
    return p.chromium.launch(**opts)


def make(b, file=PREVIEW, w=448, h=891, unit="", observe=None):
    """Open an isolated touch-enabled page and wait for both the dashboard and its fonts."""
    page = b.new_page(
        viewport={"width": w, "height": h},
        is_mobile=True,
        has_touch=True,
        reduced_motion="reduce",
        timezone_id="UTC",
    )
    page.set_default_timeout(5000)
    if observe is not None:
        # Install any request filters and error listeners before the browser opens the file.
        observe(page)
    page.goto(Path(file).as_uri() + unit)
    page.wait_for_function(
        '()=>typeof ui==="undefined"?!!document.querySelector(".slide"):!!ui.d&&!!ui.$(".slide")'
    )
    page.evaluate("()=>document.fonts.ready")
    return page


def save(name, report):
    """Write a test report under the local evidence directory."""
    (OUT / name).write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
