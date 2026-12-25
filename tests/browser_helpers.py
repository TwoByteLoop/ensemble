"""Use the packaged HTML and isolated browser only. No household access."""

"""Playwright helpers shared by the disposable dashboard and standalone preview."""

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
PREVIEW = (
    Path(sys.argv[1]).resolve()
    if len(sys.argv) > 1
    else ROOT / f"Ensemble-v{VERSION}-preview.html"
)
OUT = ROOT / "evidence"
OUT.mkdir(exist_ok=True)


def launch(p):
    opts = {}
    if os.getenv("CHROMIUM_PATH"):
        opts["executable_path"] = os.environ["CHROMIUM_PATH"]
    return p.chromium.launch(**opts)


def make(b, file=PREVIEW, w=448, h=891, unit="", observe=None):
    page = b.new_page(
        viewport={"width": w, "height": h},
        is_mobile=True,
        has_touch=True,
        reduced_motion="reduce",
        timezone_id="UTC",
    )
    page.set_default_timeout(5000)
    if observe is not None:
        observe(page)
    page.goto(Path(file).as_uri() + unit)
    page.wait_for_function(
        '()=>typeof ui==="undefined"?!!document.querySelector(".slide"):!!ui.d&&!!ui.$(".slide")'
    )
    page.evaluate("()=>document.fonts.ready")
    return page


def save(name, report):
    (OUT / name).write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
