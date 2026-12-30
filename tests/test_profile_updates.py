"""Exercise real profile I/O without writing to a running Home Assistant instance."""

import asyncio
import io
import shutil
import sys
import tempfile
import unittest
import zipfile
from collections import deque
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from validate_release import COMPONENT, check_install_path

from custom_components.ensemble import (
    Runtime,
    av_changed,
    migrations,
    profile_api,
    profile_files,
    schema,
)

CODE = ROOT / "custom_components/ensemble"
PROFILE = (
    ROOT / "tests/fixtures/indexed"
    if (ROOT / "tests/fixtures/indexed").exists()
    else CODE / "userdata"
)


class ProfileUpdates(unittest.TestCase):
    """The starter, household upload and previous release all use the same validator."""

    def setUp(self):
        """Copy the indexed example and remember its original file contents."""
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.root = base / "userdata"
        self.folder = base / "copies"
        self.index = self.root / "config/index.yaml"
        shutil.copytree(PROFILE, self.root)
        self.original = profile_files.snapshot(self.root)

    def v1(self):
        """Create an older index with comments and Windows line endings for migration."""
        # Versions 0.7 and 0.8 both use schema 1. Include comments and CRLF line endings.
        text = self.index.read_text(encoding="utf-8").replace(
            "schema_version: 2", "schema_version: 1  # personal edit"
        )
        if "include_marks:" not in text:
            text += "  include_marks: false\n"
        text = text.replace("include_marks:", '"marks":')
        self.index.write_bytes(text.replace("\n", "\r\n").encode())
        return profile_files.snapshot(self.root)

    def inspect(self, data, token=None, key=""):
        """Review or apply the selected archive using the same file logic as the server."""
        return profile_api.inspect_profile(
            self.root, self.folder, data, key, "revision", token
        )

    def test_upgrade_skipping_a_release_and_second_boot(self):
        """Upgrade a legacy index once and verify a second startup is read-only."""
        old = self.v1()
        config, key = migrations.load(self.root, self.folder)
        self.assertEqual(config, schema.load(PROFILE))
        self.assertEqual(
            profile_files.unpack(profile_api.download(self.root, self.folder, key)), old
        )
        after = profile_files.snapshot(self.root)
        expected = (
            old["config/index.yaml"]
            .replace(b"schema_version: 1", b"schema_version: 2")
            .replace(b'"marks"', b'"include_marks"')
        )
        self.assertEqual(after, {**old, "config/index.yaml": expected})
        self.assertIsNone(migrations.load(self.root, self.folder)[1])
        self.assertEqual(profile_files.snapshot(self.root), after)
        self.assertEqual(profile_files.backups(self.folder), [key])

    def test_invalid_settings_do_not_commit(self):
        """Keep the old settings when validation fails."""
        old = self.v1()
        for data in [
            b"ensemble: {schema_version: 777}",
            b"ensemble: [",
            old["config/index.yaml"] + b"  include_marks: false\n",
            old["config/index.yaml"].replace(
                b"schema_version: 1", b"schema_version: 999"
            ),
        ]:
            self.index.write_bytes(data)
            with self.assertRaises(ValueError):
                migrations.load(self.root, self.folder)
            self.assertEqual(self.index.read_bytes(), data)
        self.index.unlink()
        with self.assertRaises(ValueError):
            migrations.load(self.root, self.folder)
        self.assertFalse(self.index.exists())

    def test_backup_failure_leaves_all_original_files(self):
        """Abort the upgrade if the original profile cannot be backed up."""
        old = self.v1()
        with (
            patch.object(
                profile_files, "save_backup", side_effect=OSError("storage unavailable")
            ),
            self.assertRaises(ValueError),
        ):
            migrations.load(self.root, self.folder)
        self.assertEqual(profile_files.snapshot(self.root), old)

    def test_zip_review_apply_restore_and_recover_interrupt(self):
        """Check the complete review, replacement, restore and interrupted swap sequence."""
        previous = self.v1()
        archive = profile_files.pack(previous)
        self.index.write_bytes(self.original["config/index.yaml"])
        review = self.inspect(archive)
        self.assertEqual(review["source"], 1)
        self.assertEqual(profile_files.snapshot(self.root), self.original)
        with self.assertRaises(ValueError):
            self.inspect(profile_files.pack(self.original), review["token"])
        _, key = self.inspect(archive, review["token"])
        profile_api.finish(self.root, False)
        self.assertNotEqual(profile_files.snapshot(self.root), self.original)
        restore = self.inspect(b"", key=key)
        self.inspect(b"", restore["token"], key)
        profile_api.finish(self.root, False)
        self.assertEqual(profile_files.snapshot(self.root), self.original)
        self.inspect(archive, review["token"])
        profile_api.initialize(self.root)
        self.assertEqual(profile_files.snapshot(self.root), self.original)
        self.root.rename(profile_api.previous(self.root))
        profile_api.initialize(self.root)
        self.assertEqual(profile_files.snapshot(self.root), self.original)

    def test_reject_unsafe_archives_and_unrecognized_content(self):
        """Refuse archives with unknown files or unsupported paths."""
        for name in [
            "../bad",
            "userdata/config/../file",
            "/config/index.yaml",
            "userdata/config/file.py",
            "userdata/config\\extra.yaml",
            "userdata/config/extra.yaml",
            "userdata/backgrounds/bad.png",
        ]:
            with self.subTest(name=name):
                buf = io.BytesIO()
                with zipfile.ZipFile(buf, "w") as archive:
                    for path, data in self.original.items():
                        archive.writestr("userdata/" + path, data)
                    archive.writestr(name, b"\x89PNG\r\n\x1a\ninvalid")
                with self.assertRaises(ValueError):
                    self.inspect(buf.getvalue())
        self.assertEqual(profile_files.snapshot(self.root), self.original)
        (self.root / "personal.txt").write_text("unrelated", encoding="utf-8")
        with self.assertRaises(ValueError):
            profile_files.snapshot(self.root)

    def test_backup_retention_keeps_migration(self):
        """Keep migration copies separate from the rolling set of routine backups."""
        first = profile_files.save_backup(self.folder, self.original, "migration")
        for _ in range(6):
            profile_files.save_backup(self.folder, self.original, "import")
        keys = profile_files.backups(self.folder)
        self.assertIn(first, keys)
        self.assertEqual(len(keys), 6)

    def test_frozen_080(self):
        """A real schema-one starter must migrate independently of today's defaults."""
        old = self.root.parent / "historical"
        shutil.copytree(ROOT / "tests/fixtures/starter_v080", old)
        original = profile_files.snapshot(old)
        _, key = migrations.load(old, self.folder)
        self.assertEqual(
            profile_files.unpack(profile_api.download(old, self.folder, key)), original
        )
        self.assertEqual(migrations.version(old), 2)
        self.assertIsNone(migrations.load(old, self.folder)[1])

    def test_invalid_receiver_never_commits(self):
        """R1. Both indexed versions use the same pre-commit receiver checks."""
        index = yaml.safe_load(self.index.read_bytes())["ensemble"]
        count = 0
        for key, name in index["scenes"].items():
            file = self.root / "config" / (name + ".yaml")
            data = yaml.safe_load(file.read_bytes())
            scene = data["ensemble"]["scenes"][key]
            if "av" in scene and scene["av"].get("apple"):
                scene["av"]["airplaySignal"] = "binary_sensor.demo_shared"
                scene["av"].pop("receiverApps", None)
                file.write_bytes(yaml.safe_dump(data, allow_unicode=True).encode())
                count += 1
        self.assertGreaterEqual(count, 2)
        for old in (False, True):
            before = self.v1() if old else profile_files.snapshot(self.root)
            with self.assertRaisesRegex(ValueError, "Duplicate incoming"):
                migrations.load(self.root, self.folder)
            with self.assertRaisesRegex(ValueError, "Duplicate incoming"):
                self.inspect(profile_files.pack(before))
            self.assertEqual(profile_files.snapshot(self.root), before)
            self.assertFalse(profile_files.backups(self.folder))

    def test_disk_failures(self):
        """R2. Interrupt either installation rename and then the commit rename."""
        archive = profile_files.pack(self.original)
        token = self.inspect(archive)["token"]
        rename = Path.rename
        for point in (1, 2, 3):
            calls = []

            def fail_once(path, destination, calls=calls, point=point):
                """Simulate a failure at one filesystem step and allow later recovery calls."""
                calls.append(path)
                if len(calls) == point:
                    raise OSError("Simulated interrupted rename")
                return rename(path, destination)

            with patch.object(Path, "rename", fail_once), self.assertRaises(OSError):
                self.inspect(archive, token)
                profile_api.finish(self.root, False)
            profile_api.initialize(self.root)
            self.assertEqual(profile_files.snapshot(self.root), self.original)
            self.assertFalse(profile_api.previous(self.root).exists())

    def test_cleanup_does_not_reverse_commit(self):
        """A failure deleting retired files cannot resurrect the rollback marker."""
        before = self.v1()
        archive = profile_files.pack(self.original)
        review = self.inspect(archive)
        self.inspect(archive, review["token"])
        with (
            patch.object(shutil, "rmtree", side_effect=OSError("busy")),
            self.assertLogs(profile_api.__name__, level="WARNING"),
        ):
            profile_api.finish(self.root, False)
        self.assertFalse(profile_api.previous(self.root).exists())
        profile_api.initialize(self.root)
        self.assertNotEqual(before, profile_files.snapshot(self.root))
        self.assertEqual(self.original, profile_files.snapshot(self.root))

    def test_unvalidated_backup_is_downloadable(self):
        """R9. Keep exact bytes available for manual repair after failed review."""
        broken = {**self.original, "config/index.yaml": b"ensemble: ["}
        key = profile_files.save_backup(self.folder, broken, "import")
        with self.assertRaises(ValueError):
            self.inspect(b"", key=key)
        self.assertEqual(
            profile_files.unpack(profile_api.download(self.root, self.folder, key)),
            broken,
        )

    def test_disallowed_install_files(self):
        """R7. A staged checkout must exclude abandoned profile operations."""
        for name in (
            ".ensemble-previous/config/index.yaml",
            ".ensemble-review-abc/backgrounds/image.webp",
            "tmp123/discard/config/common.yaml",
            "userdata/config/apps.yaml",
        ):
            with self.assertRaises(SystemExit):
                check_install_path(COMPONENT / name)

    def test_av_refresh_filter(self):
        """R6. Player position must not trigger an inventory refresh."""
        old = SimpleNamespace(state="on", attributes={"source_list": ["TV"]})
        self.assertFalse(
            av_changed(
                old,
                SimpleNamespace(
                    state="on", attributes={**old.attributes, "media_position": 5}
                ),
            )
        )
        self.assertTrue(
            av_changed(
                old,
                SimpleNamespace(state="on", attributes={"source_list": ["TV", "Live"]}),
            )
        )
        self.assertTrue(
            av_changed(old, SimpleNamespace(state="off", attributes=old.attributes))
        )

    def test_apple_source_refresh(self):
        """Refresh when a configured app appears or disappears, including a swap."""
        player = "media_player.demo"
        profile = {
            "scenes": {"one": {}, "two": {"av": {"apple": player}}},
            "catalog": {
                "movies": ["Movies", "Movie App", ""],
                "sports": ["Sports", "Sports App", ""],
                "other": ["Other", "", "example.google"],
            },
        }
        calls = []
        runtime = SimpleNamespace(
            config=profile,
            closed=False,
            av_keys={player},
            signals={},
            occupancy=SimpleNamespace(owner={}),
            contact_keys=set(),
            changed=lambda: calls.append(True),
        )

        def send(sources, state="playing", **attrs):
            calls.clear()
            old = SimpleNamespace(
                entity_id=player,
                state="playing",
                attributes={"source_list": ["Movie App", "Old"]},
            )
            new = SimpleNamespace(
                entity_id=player,
                state=state,
                attributes={"source_list": sources, **attrs},
            )
            data = {"entity_id": player, "old_state": old, "new_state": new}
            Runtime.handle(runtime, SimpleNamespace(data=data))
            return len(calls)

        same = ["New", "Movie App"]
        self.assertEqual(send(same, media_position=5), 0)
        self.assertEqual(send(["Old", "Movie App", "Movie App"]), 0)
        self.assertEqual(send(["Movie App", "example.google"]), 0)
        self.assertEqual(send(["Movie App", "Sports App"]), 1)
        self.assertEqual(send(["Sports App", "Old"]), 1)
        self.assertEqual(send(["movie app", "Old"]), 1)
        self.assertEqual(send([]), 1)
        self.assertEqual(send(None), 1)
        self.assertEqual(send("Movie App"), 1)
        self.assertEqual(send(["Movie App", {}]), 1)
        self.assertEqual(send(same, state="unavailable"), 1)
        for field in ("source", "app_id", "supported_features", "restored"):
            with self.subTest(field=field):
                self.assertEqual(send(same, **{field: 1}), 1)

        # Reloading a profile can make a previously irrelevant label significant.
        runtime.config = {**profile, "catalog": {"new": ["New app", "New", ""]}}
        self.assertEqual(send(same), 1)
        runtime.config = {**profile, "scenes": {"two": {"av": {"tv": player}}}}
        self.assertEqual(send(same), 1)


class TransactionTests(unittest.IsolatedAsyncioTestCase):
    """Hold an executor boundary open to test readers, write rollback and unload."""

    async def asyncSetUp(self):
        """Create a disposable runtime with a controllable file operation."""
        self.view = profile_api.ProfileView(
            SimpleNamespace(async_add_executor_job=self.job)
        )
        self.user = SimpleNamespace(id="test", is_active=True, is_admin=True)
        self.rt = SimpleNamespace(
            hass=self.view.hass,
            profile_lock=asyncio.Lock(),
            file_lock=asyncio.Lock(),
            closed=False,
            running=set(),
            dim_sessions={"pending": object()},
            history=deque(),
            changed=lambda: None,
            backups=None,
            revision="old",
            prepare_activation=self.stage,
            cancel_track=None,
            previews={},
            timers={},
            contacts={},
            favorites={},
            contact_keys=set(),
            config={},
            prune=lambda *_: None,
            store=SimpleNamespace(async_save=self.save),
            favorites_store=SimpleNamespace(async_save=self.save),
        )
        self.start = asyncio.Event()
        self.release = asyncio.Event()
        self.operations = []
        self.fail = None

    async def save(self, *_):
        """Record when persistence occurs relative to publication and rollback."""
        self.operations.append("save")

    async def job(self, fn, *args):
        """Pause the simulated file job until the test releases it."""
        if fn is profile_api.inspect_profile:
            self.start.set()
            await self.release.wait()
            return ({}, "backup") if args[5] else {"token": "test"}
        self.operations.append("rollback" if args[-1] else "commit")
        if self.fail == "commit" and not args[-1]:
            raise OSError("commit")

    def stage(self, *_):
        """Return callbacks that record whether a prepared configuration went live."""
        if self.fail == "activation":
            raise ValueError("activation")
        return lambda: self.operations.append(
            "publish"
        ), lambda: self.operations.append("cancel")

    async def test_review_allows_commands(self):
        """R8. The file read lock must not trip the device service gate."""
        task = asyncio.create_task(self.view.change(self.rt, self.user, b"", "", None))
        await asyncio.wait_for(self.start.wait(), 3)
        self.assertFalse(self.rt.profile_lock.locked())
        self.release.set()
        await task

    async def test_rollback_and_retry(self):
        """R2. No stale listener or failed activation is published after a swap."""
        self.release.set()
        for failure in ("activation", "commit"):
            self.fail = failure
            with self.assertRaises((ValueError, OSError)):
                await self.view.change(self.rt, self.user, b"", "", "apply")
        self.fail = None
        await self.view.change(self.rt, self.user, b"", "", "apply")
        self.assertEqual(
            self.operations,
            ["rollback", "commit", "cancel", "rollback", "commit", "publish"],
        )

    async def test_unload_joins_swap(self):
        """Shutdown waits for the swap before persisting favorites and contacts."""
        change = asyncio.create_task(
            self.view.change(self.rt, self.user, b"", "", "apply")
        )
        await asyncio.wait_for(self.start.wait(), 3)
        stop = asyncio.create_task(Runtime.stop(self.rt))
        await asyncio.sleep(0)
        self.assertFalse(self.rt.closed)
        self.release.set()
        await asyncio.gather(change, stop)
        self.assertFalse(self.rt.dim_sessions)
        self.assertEqual(self.operations, ["commit", "publish", "save", "save"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
