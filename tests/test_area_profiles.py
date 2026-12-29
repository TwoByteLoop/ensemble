"""Validate v3 profile contracts and ZIP safety without a running household."""

import base64
import io
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from custom_components.ensemble import migrations, profile_files, schema, websocket


class AreaProfiles(unittest.TestCase):
    """Use a new disposable profile per test so failures cannot contaminate other cases."""

    def setUp(self):
        """Create a fresh copy of the example home for this case."""
        # A test can now change the copied files without changing the demo that the next test
        # will read.
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "userdata"
        shutil.copytree(ROOT / "examples/demo", self.root)
        self.config = self.root / "config"

    def edit(self, stem, change):
        """Change one YAML document in that temporary profile."""
        path = self.config / (stem + ".yaml")
        doc = yaml.safe_load(path.read_bytes())
        change(doc["ensemble"])
        path.write_text(yaml.safe_dump(doc, sort_keys=False))

    def test_optional_controls(self):
        """Old profiles inherit local defaults with no writeback."""
        self.edit(
            "common",
            lambda c: c["navigation"].pop("resume_minutes"),
        )
        self.edit("apps", lambda c: c["apps"]["atmosphere"].pop("chart_ranges"))
        before = profile_files.snapshot(self.root)
        data = migrations.prepare(self.root)
        self.assertFalse(data["feedback"]["haptics"])
        self.assertEqual(data["navigation"]["resume_minutes"], 30)
        self.assertEqual(data["apps"]["atmosphere"]["chart_ranges"], {})
        self.assertEqual(before, profile_files.snapshot(self.root))

    def test_retired_feedback(self):
        """Accept an old preference without rewriting a household's profile."""
        self.edit("common", lambda c: c.update(feedback={"haptics": True}))
        before = profile_files.snapshot(self.root)
        self.assertTrue(migrations.prepare(self.root)["feedback"]["haptics"])
        self.assertEqual(before, profile_files.snapshot(self.root))

    def test_first_run_after_overlay_update(self):
        """A stale installer index must never select an old permission model."""
        package = self.root.parent / "install"
        shutil.copytree(schema.ROOT / "defaults", package / "defaults")
        (package / "defaults/config/index.yaml").write_text("legacy: true")
        user = package / "userdata"
        with patch.object(schema, "ROOT", package):
            schema.seed(user)
            self.assertFalse((user / "config/index.yaml").exists())
            self.assertTrue(migrations.prepare(user)["starter"])

    def test_enabled_pages(self):
        """Check that navigation determines which pages become active."""
        self.edit(
            "common",
            lambda c: c["navigation"].update(swipe_order=["mainstay", "rooms"]),
        )
        data = migrations.prepare(self.root)
        self.assertEqual(list(data["scenes"]), ["mainstay"])
        self.assertEqual(data["inactive"], ["lounge", "retreat", "study"])
        self.assertEqual(data["apps"]["items"], [])

    def test_invalid_pages(self):
        """Reject empty, repeated or unrecognized page selections."""
        for names in (
            ["mainstay", "mainstay"],
            ["mainstay", "missing"],
            ["../escape"],
            ["home"],
            [],
        ):
            self.edit(
                "common",
                lambda c, names=names: c["navigation"].update(swipe_order=names),
            )
            with self.assertRaises(ValueError):
                migrations.prepare(self.root)

    def test_reserved_filename(self):
        """Keep the Apps utility filename out of the scene directory."""
        (self.config / "scenes/apps.yaml").touch()
        with self.assertRaises(ValueError):
            schema.load(self.root)

    def test_native_and_bounds(self):
        """Check native recall and the minimum and maximum values for a dimmer."""

        def change(c):
            """Adjust a single example lamp before parsing the edited scene."""
            row = c["scene"]["lights"][0]
            row.pop("default")
            row.update(min=10, max=80)

        self.edit("scenes/mainstay", change)
        data = migrations.prepare(self.root)
        lamp = next(iter(data["scenes"]["mainstay"]["lighting"].values()))
        self.assertEqual(
            (lamp["starter"], lamp["min"], lamp["max"]), ("native", 10, 80)
        )
        for edit in [
            {"min": 81},
            {"default": 0},
            {"movie": -1},
            {"max": 101},
            {"default": None},
        ]:
            self.edit(
                "scenes/mainstay",
                lambda c, edit=edit: c["scene"]["lights"][0].update(edit),
            )
            with self.assertRaises(ValueError):
                schema.load(self.root)
            shutil.copyfile(
                ROOT / "examples/demo/config/scenes/mainstay.yaml",
                self.config / "scenes/mainstay.yaml",
            )
            self.edit("scenes/mainstay", change)

    def test_optional_icons_and_protected_apps(self):
        """Load rooms without custom icons and retain the administrator restrictions."""
        self.edit("rooms", lambda c: c["rooms"].pop("icons"))
        self.edit(
            "apps",
            lambda c: [i.pop("admin") for i in c["apps"]["groups"]["Management"]],
        )
        data = schema.load(self.root)
        self.assertFalse(data["rooms"]["icons"])
        self.assertTrue(
            all(i["admin"] for i in data["apps"]["items"] if i["group"] == "Management")
        )

    def test_backup_logos_and_nested_settings(self):
        """Round-trip the allowed logo files and scene subdirectory through a ZIP."""
        logos = self.root / "logos"
        logos.mkdir()
        shutil.copy(
            ROOT / "custom_components/ensemble/brand/icon.png", logos / "youtube.png"
        )
        files = profile_files.snapshot(self.root)
        data = profile_files.unpack(profile_files.pack(files))
        copy = self.root.parent / "copy"
        profile_files.write_tree(copy, data)
        config, key = migrations.load(copy, self.root.parent / "backups")
        self.assertIsNone(key)
        self.assertEqual(files, profile_files.snapshot(copy))
        self.assertTrue(
            base64.b64decode(config["artwork"]["youtube"]).startswith(b"\x89PNG")
        )
        self.assertNotIn("playback_art", config)
        (logos / "youtube.webp").write_bytes(b"bad")
        with self.assertRaises(ValueError):
            migrations.prepare(self.root)

    def test_playback_icons(self):
        """Keep scene and Remote icons separate from launcher art and respect grants."""
        logos = self.root / "logos"
        logos.mkdir()
        wide = self.root / "backgrounds/mainstay.webp"
        square = ROOT / "custom_components/ensemble/brand/icon.png"
        shutil.copy(wide, logos / "youtube.webp")
        shutil.copy(square, logos / "youtube-icon.png")
        shutil.copy(wide, logos / "netflix-icon.webp")
        shutil.copy(square, logos / "unlisted-icon.png")
        files = profile_files.snapshot(self.root)
        self.assertEqual(files, profile_files.unpack(profile_files.pack(files)))
        config = migrations.prepare(self.root)
        self.assertEqual(set(config["artwork"]), {"youtube"})
        icons = config["playback_art"]
        self.assertEqual(set(icons), {"youtube", "netflix"})
        with Image.open(io.BytesIO(base64.b64decode(icons["youtube"]))) as image:
            self.assertEqual(image.format, "PNG")
            self.assertEqual(image.size, (128, 128))
        # A wide image must keep its proportions when scaled down to the playback icon size.
        with Image.open(io.BytesIO(base64.b64decode(icons["netflix"]))) as image:
            self.assertLess(image.height, image.width)
            self.assertLessEqual(image.width, 128)
        for key in ("youtube", "netflix", "other"):
            data = {
                "events": {},
                "pages": {},
                "devices": {},
                "running": [],
                "weather": None,
                "catalog": {key: []},
            }
            websocket.finalize_snapshot(config, data)
            if key in icons:
                self.assertEqual(data["playbackArt"], {key: icons[key]})
            else:
                self.assertNotIn("playbackArt", data)
        shutil.copy(wide, logos / "youtube-icon.webp")
        with self.assertRaisesRegex(ValueError, "Duplicate logo"):
            migrations.prepare(self.root)

    def test_nested_path_safety(self):
        """Reject unsupported nested archive paths before writing any files."""
        for path in [
            "config/scenes/../a.yaml",
            "config/scenes/test/a.yaml",
            "logos/a.svg",
            "logos/../x.png",
        ]:
            with self.assertRaises(ValueError):
                profile_files.unpack(
                    profile_files.pack({"config/common.yaml": b"x", path: b"x"})
                )

    def test_old_permissions_are_unchanged(self):
        """Keep the indexed profile on its existing access model."""
        legacy = ROOT / "tests/fixtures/indexed"
        original = profile_files.snapshot(legacy)
        data = migrations.prepare(legacy)
        self.assertFalse(data["discovery"])
        self.assertEqual(original, profile_files.snapshot(legacy))


if __name__ == "__main__":
    unittest.main(verbosity=2)
