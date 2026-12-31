"""Exercise CI decisions and release safeguards using synthetic inputs only."""

import ast
import io
import json
import os
import re
import sys
import tempfile
import unittest
import zipfile
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch
from urllib.parse import unquote

import run_regression as runner
from ci_control import CLASSIC, FAST, NEW, TRIAL, check_jobs, route
from ci_release import MANIFEST, check_channel, exact_change, verify_archive, verify_tag

sys.path.insert(0, str(Path(__file__).parent / "performance"))
import qualification as q
import report


def jobs(mode):
    result = {"plan": {"result": "success", "outputs": {"mode": mode}}}
    for index, name in enumerate((*FAST, *NEW, *CLASSIC)):
        active = (
            name in FAST or mode == "compare" or (mode == "optimized" and name in NEW)
        )
        result[name] = {
            "result": "success" if active else "skipped",
            "outputs": {"artifact": str(index + 1)},
        }
    return result


class Decisions(unittest.TestCase):
    def test_routes(self):
        for setting in ("", "optimized"):
            self.assertEqual(route("push", TRIAL, "", setting), "compare")
            self.assertEqual(
                route("workflow_dispatch", "refs/heads/beta", "", setting), "compare"
            )
            self.assertEqual(
                route("push", "refs/heads/beta", "", setting), setting or "compare"
            )
            self.assertEqual(
                route("pull_request", "refs/pull/23/merge", "main", setting),
                setting or "compare",
            )
            for event, ref, base in [
                ("pull_request", "refs/pull/23/merge", "beta"),
                ("push", "refs/heads/main", ""),
                ("release", "refs/tags/v1", ""),
                ("push", "refs/heads/feature/lists", ""),
            ]:
                self.assertEqual(route(event, ref, base, setting), "quick")
        with self.assertRaises(ValueError):
            route("push", "refs/heads/beta", "", "off")

    def test_paths(self):
        for mode, count in (("compare", 6), ("optimized", 3), ("quick", 0)):
            self.assertEqual(
                len([x for x in check_jobs(mode, jobs(mode)).split(",") if x]), count
            )

    def test_closed_on_incomplete(self):
        for name in ("plan", *FAST, *NEW, *CLASSIC):
            for outcome in ("skipped", "failure", "cancelled", "blocked", ""):
                sample = jobs("compare")
                sample[name]["result"] = outcome
                with self.assertRaises(ValueError):
                    check_jobs("compare", sample)
        for value in ("", "4", "unknown"):
            sample = jobs("compare")
            sample["pair"]["outputs"]["artifact"] = value
            with self.assertRaises(ValueError):
                check_jobs("compare", sample)
        with self.assertRaises(ValueError):
            check_jobs("optimized", jobs("compare"))

    def test_stage_inventory(self):
        self.assertEqual(len(set(q.STAGES)), 59)
        records = dict.fromkeys(q.STAGES, "PASS")
        q.validate("stages", records, "functional")
        for key in q.STAGES:
            with self.assertRaises(ValueError):
                q.validate("stages", {**records, key: "BLOCKED"}, "functional")
        with self.assertRaises(ValueError):
            q.validate("stages", records, "simulation")

    def test_regression_launchers(self):
        """Trace both plans without importing browser or Home Assistant dependencies."""
        tests = Path(__file__).resolve().parent
        for functional in (False, True):
            args = ["run_regression.py"] + (["--functional-only"] if functional else [])
            with (
                self.subTest(functional=functional),
                tempfile.TemporaryDirectory() as tmp,
                patch.object(runner, "HERE", Path(tmp)),
                patch.object(sys, "argv", args),
                patch.dict(os.environ, {}, clear=True),
                patch.object(runner.subprocess, "run") as invoke,
                redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(runner.main(), 0)
                result = json.loads((Path(tmp) / "evidence/stages.json").read_bytes())
                expected = q.STAGES + (
                    [] if functional else ["Performance and stability"]
                )
                self.assertEqual(list(result), expected)
                self.assertEqual(invoke.call_count, len(expected))
                for stage, call in zip(expected, invoke.call_args_list, strict=True):
                    path = tests / call.args[0][2]
                    self.assertTrue(path.is_file(), f"{stage} cannot find {path.name}")
                    self.assertTrue(call.kwargs["check"])
                self.assertEqual(
                    sum(
                        c.args[0][2] == "test_weather.py" for c in invoke.call_args_list
                    ),
                    1,
                )

    def test_browser_wait_predicates(self):
        """A Playwright polling condition must return a value, not an unresolved Promise."""
        root = Path(__file__).resolve().parent
        for path in [*root.glob("*.py"), *(root / "performance").glob("*.py")]:
            code = ast.parse(path.read_text(encoding="utf-8"))
            for call in ast.walk(code):
                if (
                    isinstance(call, ast.Call)
                    and getattr(call.func, "attr", None) == "wait_for_function"
                    and call.args
                    and isinstance(call.args[0], ast.Constant)
                ):
                    self.assertNotRegex(
                        call.args[0].value, r"^\s*async\b", f"{path.name}:{call.lineno}"
                    )

    def test_script_references(self):
        """Check auxiliary runners, browser fixtures and workflow commands on quick PRs."""
        tests = Path(__file__).resolve().parent
        for path in (tests.parent / ".github/workflows").glob("*.yml"):
            for name in re.findall(
                r"\btests/([a-zA-Z0-9_/]+\.py)\b", path.read_text(encoding="utf-8")
            ):
                self.assertTrue(
                    (tests / name).is_file(), f"{path.name} cannot find {name}"
                )
        for path in tests.glob("test_*.py"):
            for name in re.findall(
                r'"(test_[a-z0-9_]+\.(?:js|py))"', path.read_text(encoding="utf-8")
            ):
                self.assertTrue(
                    (tests / name).is_file(), f"{path.name} cannot find {name}"
                )
        self.assertFalse(
            list(tests.glob("*_phase[0-9]*.py")), "Remove superseded phase scripts"
        )

    def test_mixed_evidence(self):
        source = {"revision": "a" * 40, "run": "9"}
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / ("ensemble-part-functional-" + "a" * 40 + "-9-2")
            folder.mkdir()
            data = dict.fromkeys(q.STAGES, "PASS")
            q.write(folder, "stages", data)
            manifest = {
                "source": source,
                "attempt": 2,
                "environment": {},
                "role": "functional",
                "timing": {"start": 1, "end": 2},
                "files": {"stages": q.digest((folder / "stages.json").read_bytes())},
            }
            q.write(folder, "manifest", manifest)
            for expected, attempt in (
                (source, 1),
                ({"run": "2"}, 2),
                ({**source, "revision": "b" * 40}, 2),
            ):
                with self.assertRaisesRegex(ValueError, "Stale"):
                    q.verify(Path(tmp), "optimized", expected, attempt)
            with self.assertRaisesRegex(ValueError, "Incomplete coverage"):
                q.verify(Path(tmp), "optimized", source, 2)
            q.write(folder, "stages", {})
            with self.assertRaisesRegex(ValueError, "Corrupt"):
                q.verify(Path(tmp), "optimized", source, 2)

    def test_measurements(self):
        q.numeric({"n": 10, "chromium": "143.0.0.0"})
        for bad in ("payload", float("inf"), None, ["session"]):
            with self.assertRaises(ValueError):
                q.numeric({"value": bad})
        with self.assertRaises(ValueError):
            q.validate("extended", {}, "sustained")
        for row in (
            {"events": 19, "clients": {"admin": {}, "household": {}}},
            {"events": 20, "clients": {"household": {}}},
        ):
            with self.assertRaises(ValueError):
                q.phases({"resume": row}, {"resume": 20})

    def test_conditional_coverage(self):
        baseline = {
            "count": 3,
            "full": 3,
            "same": 1,
            "ack": 0,
            "same_full": 1,
            "bytes": 9000,
            "sent_bytes": 110,
            "reply_ms": 16,
        }
        current = dict(baseline, full=2, ack=1, same_full=0, same=0, bytes=6100)
        data = {"revision": q.B1, "before": [baseline] * 3, "after": [current] * 3}
        q.validate("catalog-comparison", data, "pair")
        for invalid in (baseline, dict(current, full=3), dict(current, reply_ms=0)):
            with self.assertRaises(ValueError):
                q.validate(
                    "catalog-comparison", {**data, "after": [invalid] * 3}, "pair"
                )

    def test_chart_lifetime(self):
        chart = {name: {"retained_chart": 0} for name in ("12", "24", "removed")}
        data = {"browser": {"chart": chart}}
        report.check_chart(data)
        chart["24"]["retained_chart"] = 1
        with self.assertRaises(AssertionError):
            report.check_chart(data)


class Releases(unittest.TestCase):
    def test_document_links(self):
        """Fail even quick PRs if a guide points at a missing repository path."""
        root = Path(__file__).resolve().parents[1]
        for path in root.rglob("*.md"):
            if any(part.startswith(".") for part in path.relative_to(root).parts):
                continue
            for url in re.findall(
                r"\]\(([^) \n]+)\)", path.read_text(encoding="utf-8")
            ):
                if url.startswith(("http:", "https:", "mailto:", "#", "<", "/")):
                    continue
                target = (path.parent / unquote(url.partition("#")[0])).resolve()
                self.assertTrue(
                    target.is_relative_to(root) and target.exists(), (path, url)
                )

    def test_metadata(self):
        a, b = b"1.0.0b1", b"1.0.0"
        self.assertTrue(exact_change(MANIFEST, a, b, a, b))
        for path in (
            ".github/workflows/validate.yml",
            "src/demo.js",
            "tests/lab.py",
            "new.md",
        ):
            self.assertFalse(exact_change(path, a, b, a, b))
        for path in (MANIFEST, "docs/index.html", "tools/read_only_audit.jinja"):
            self.assertFalse(exact_change(path, a, b + b" changed", a, b))
            self.assertFalse(exact_change(path, a + a, b + b, a, b))

    def test_archive(self):
        files = {"file.txt": b"public"}
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as archive:
            archive.comment = b"abc"
            archive.writestr("source/file.txt", b"public")
        verify_archive(data.getvalue(), "abc", files)
        for rev, expected in (
            ("other", files),
            ("abc", {}),
            ("abc", {"file.txt": b"broken"}),
            ("abc", {**files, "new": b"x"}),
        ):
            with self.assertRaises(ValueError):
                verify_archive(data.getvalue(), rev, expected)

    def test_channel_and_tag(self):
        beta = {"tag_name": "v1.0.0b1", "draft": False, "prerelease": True}
        stable = {"tag_name": "v1.0.0", "draft": False, "prerelease": False}
        check_channel("1.0.0b1", beta, stable)
        check_channel("1.0.0", stable, stable)
        for published, latest in (
            (beta, beta),
            ({**beta, "draft": True}, stable),
            (stable, stable),
        ):
            with self.assertRaises(ValueError):
                check_channel("1.0.0b1", published, latest)
        verify_tag("1.0.0", "refs/tags/v1.0.0", "a", "a")
        with self.assertRaises(ValueError):
            verify_tag("1.0.0", "refs/tags/v1.0.0", "a", "b")
        with self.assertRaises(ValueError):
            verify_tag("1.0.0", "refs/tags/v1.0.1", "a", "a")


if __name__ == "__main__":
    unittest.main()
