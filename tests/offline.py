"""Render offline HTML from the same production bundle. No live credentials."""

import base64
import json
from pathlib import Path


def render(p, data, backgrounds):
    """Combine the production card, simulated states, images and notices in one HTML page."""
    d = data["d"]
    pictures = {
        k: base64.b64encode((backgrounds / x["background"]).read_bytes()).decode()
        for k, x in d["pages"].items()
    }
    pre = """<!doctype html>
    <html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1,viewport-fit=cover">
    <meta name="theme-color" content="#191716">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
    <title>Ensemble · Offline preview</title>
    <style>
    body{margin:0;background:#191716}
    aside{position:fixed;z-index:10;top:2px;left:50%;transform:translateX(-50%);font:600 9px/1.2 Arial;letter-spacing:.16em;color:#fff9dc;text-shadow:0 1px 3px #222;pointer-events:none}
    </style></head>
    <body><aside>OFFLINE PREVIEW</aside><ensemble-card></ensemble-card>
    <script>
    """
    preview = (
        pre
        + (p / "frontend/ensemble-card.js").read_text(encoding="utf-8")
        + "\nconst pictures="
        + json.dumps(pictures)
        + ",fixture="
        + json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
        + ";\n"
        + Path(__file__).with_name("mock_home_assistant.js").read_text(encoding="utf-8")
        + "</script></body></html>"
    )
    # Keep the standalone offline page self-contained without changing the UI.
    notices = "\n".join(
        (p / name).read_text(encoding="utf-8")
        for name in ("LICENSE", "credits/NOTICE.txt", "credits/Apache-2.0.txt")
    )
    if "</script" in notices.lower():
        raise ValueError("Unsafe HTML end tag in a notice")
    preview = preview.replace(
        "</head>",
        '<script id="ensemble-license" type="text/plain">'
        + notices
        + "</script>\n</head>",
        1,
    )
    return preview
