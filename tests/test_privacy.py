"""Exercise the release guards with synthetic mistakes. Never load a household profile."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import render_demo
import validate_release
from public_assets import REVIEW, ROOT, check_file, check_fixture, check_text

APPROVED = json.loads(REVIEW.read_bytes())


class PublicRelease(unittest.TestCase):
    def setUp(self):
        """Each test starts with its own copy of the approved fictional home."""
        self.html = (ROOT / "docs/index.html").read_text(encoding="utf-8")
        self.fixture, _ = json.JSONDecoder().raw_decode(
            self.html.split(",fixture=", 1)[1]
        )

    def test_reviewed_files(self):
        """A correct filename alone cannot approve a replacement picture or profile."""
        for name in (
            "assets/preview.webp",
            "examples/demo/backgrounds/apps.webp",
            "examples/demo/config/common.yaml",
            "tests/fixtures/controls.npz",
        ):
            with self.subTest(name=name):
                content = (ROOT / name).read_bytes()
                check_file(name, content, APPROVED)
                with self.assertRaises(SystemExit):
                    check_file(name, content + b"extra", APPROVED)

    def test_extra_files(self):
        """The same rules apply to archives without a Git index."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in (
                "docs/extra.html",
                "examples/demo/config/marks.yaml",
                "assets/new.png",
                "notes-PRIVATE.md",
                "LOGOS/example.txt",
                "data/archive.zip",
                "backup/database.db",
                "UserData/settings.md",
            ):
                path = root / name
                path.parent.mkdir(exist_ok=True, parents=True)
                path.touch()
                self.assertIn(name, validate_release.public_files(root))
                with self.subTest(name=name), self.assertRaises(SystemExit):
                    check_file(name, b"", APPROVED)

    def test_inline_drawing(self):
        """A service drawing pasted straight into JavaScript must trigger review."""
        name = "src/ui_helpers.js"
        source = (ROOT / name).read_bytes()
        check_file(name, source, APPROVED)
        extra = b"\nconst sample = '<svg><circle r=\"4\"/></svg>';"
        with self.assertRaisesRegex(SystemExit, "Inline artwork"):
            check_file(name, source + extra, APPROVED)
        with self.assertRaises(SystemExit):
            check_file("src/new.js", extra, APPROVED)

    def test_unexpected_fields(self):
        """Check data outside the states map, including labels and historical events."""
        check_fixture(self.fixture, APPROVED["fixture"])
        for key, value in (
            ("weatherLocation", "Other town"),
            ("watch", ["light.unlisted"]),
            ("events", {"extra": {}}),
            ("directory", {}),
            ("artwork", {"sample": "art"}),
            ("playerPaths", {"apple": "path"}),
            ("playbackArt", {"sample": "image"}),
        ):
            changed = {**self.fixture, "d": {**self.fixture["d"], key: value}}
            with self.subTest(key=key), self.assertRaises(SystemExit):
                check_fixture(changed, APPROVED["fixture"])
        with self.assertRaises(SystemExit):
            check_fixture(
                {**self.fixture, "iconPaths": {"extra": "path"}}, APPROVED["fixture"]
            )

    def test_extra_html(self):
        """Even an invisible addition after the original page is a publication error."""
        version = self.fixture["d"]["version"]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "docs").mkdir()
            (root / "docs/index.html").write_text(
                self.html + "<!-- extra -->", encoding="utf-8"
            )
            with (
                patch.object(validate_release, "ROOT", root),
                patch.object(validate_release, "render", return_value=self.html),
                self.assertRaisesRegex(SystemExit, "Rebuild"),
            ):
                validate_release.check_preview(APPROVED, version)

    def test_sensitive_text_is_redacted(self):
        """Build examples in pieces so the scanner can also inspect this test source."""
        for example in (
            "Bearer " + "X" * 24,
            "data:image/" + "png;base64," + "A" * 32,
            "192." + "168.1.100",
            "person." + "example",
            "host." + "local",
            "password: " + '"placeholder"',
            "A" * 200,
        ):
            with self.assertRaises(SystemExit) as error:
                check_text(example)
            self.assertNotIn(example, str(error.exception))

    def test_rehearsal_boundaries(self):
        """Keep example captures and side effects out of the public pilot."""
        examples = ["Example"]
        for payload in (
            {"captured": "2000-01-" + "01", "rows": examples},
            {"rooms": examples, "hasFloors": False},
            {"unassigned": examples, "withheld": {}},
            {"entity_id": "light." + "demo_example", "area_id": "fictional"},
        ):
            with self.assertRaises(SystemExit):
                check_text(json.dumps(payload))
        for name, code in (
            ("src/rehearsal.js", b"console.log(data)"),
            ("src/rehearsal.js", b"localStorage.setItem(key, data)"),
            ("src/rehearsal.js", b"this.h.callService()"),
            ("custom_components/ensemble/rehearsal.py", b"hass.services.async_call()"),
        ):
            with self.assertRaises(SystemExit):
                check_file(name, code, APPROVED)

    def test_private_preview_guard(self):
        """Stop before opening the input file if an export would overwrite the public page."""
        settings = {
            "TEST_PROFILE": "dummy",
            "DEMO_OUTPUT": str(ROOT / "docs/index.html"),
        }
        with (
            patch.dict(os.environ, settings),
            self.assertRaisesRegex(SystemExit, "private previews"),
        ):
            render_demo.main()


if __name__ == "__main__":
    unittest.main(verbosity=2)
