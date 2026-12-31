"""Collect only public measurements and prove coverage before declaring readiness."""

import hashlib
import json
import math
import os
import platform
import re
import subprocess
import sys
import time
from pathlib import Path

import report
from catalog import B1
from common import OUT, ROLES, ROOT, public_only

EVIDENCE = OUT.parent
STAGES = """Build
Public release files
Privacy and artwork safeguards
Profiles
Scene settings and zones
Shared audio systems
Entertainment safeguards
Profile updates
Schema 3 profiles
Studio transactions
Occupancy replay
Recorder history
Starter
Rehearsal isolation
Onboarding and report
Compose activation and rollback
Scene drafts and gallery
Shared equipment commands
Authenticated equipment
Entertainment setup
Discovery data and permissions
Scene discovery and diagnostics
System shortcuts and remote
Portable gallery
HA integration
Generate preview
Signed-in dashboard
behavior
visual
gestures
configurable_ui
Standalone demo
Maintenance and delayed replies
Available readings and activity
Entertainment confirmations
Playback artwork
Demo audio
Balanced typography
Enlarged dock
Scene fit
Scene lighting and live dimming
Backstage diagnostics
Playback icons and device status
Media identity
Keyboard focus
Weather and source selection
Atmosphere and history
Security and occupancy
Scene swipe continuity
Layout, spacing and target sizes
Area profile and signed-in UI
Render area preview
Area behavior
Area visual
Area gestures
Area configurable_ui
Area household_ui
Area beta_ui
Area release_ui""".splitlines()
PARTS = {
    "functional": ("stages",),
    "pair": ("reference", "short", "catalog-comparison"),
    "sustained": ("extended",),
    "simulation": ("stages", "short"),
    "short": ("reference", "short"),
    "extended": ("reference", "short", "extended"),
}
SHORT = {
    "initial": 0,
    "unrelated": 10,
    "position": 30,
    "picker": 30,
    "churn": 30,
    "choices": 15,
    "continued": 15,
    "single_action": 1,
    "hidden": 30,
    "resume": 2,
    "reconnect": 2,
    "closed": 8,
}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(folder, key, data):
    (folder / (key + ".json")).write_text(
        json.dumps(data, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )


def output(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def identity():
    revision = output("git", "rev-parse", "HEAD")
    require(revision == os.environ["GITHUB_SHA"], "Wrong checkout")
    component = ROOT / "custom_components/ensemble"
    return {
        "repository": os.environ["GITHUB_REPOSITORY"],
        "run": os.environ["GITHUB_RUN_ID"],
        "revision": revision,
        "tree": output("git", "rev-parse", "HEAD^{tree}"),
        "version": report.load(component / "manifest.json")["version"],
        "card_sha256": digest((component / "frontend/ensemble-card.js").read_bytes()),
        "baseline": report.REVISION,
        "protocol": digest(report.HISTORY.read_bytes()),
        "fonts": {
            file.name: digest(file.read_bytes())
            for file in sorted((ROOT / "tests/fixtures/fonts").glob("*.ttf"))
        },
    }


def environment():
    def packages(executable):
        # Distribution metadata is present even in a clean environment without pip.
        values = output(
            executable,
            "-c",
            "import importlib.metadata as m, json; "
            "print(json.dumps(sorted((d.name,d.version) for d in m.distributions())))",
        )
        return digest(values.encode())

    ha = os.environ["HA"]
    return {
        "browser_python": platform.python_version(),
        "ha_python": output(ha, "-V"),
        "ha_packages": packages(ha),
        "browser_packages": packages(sys.executable),
        "image": os.environ.get("ImageOS", "local"),
        "image_revision": os.environ.get("ImageVersion", "local"),
    }


def numeric(value):
    """Prevent unreviewed strings such as response data from leaving the lab."""
    if isinstance(value, dict):
        for key, item in value.items():
            require(re.fullmatch(r"[A-Za-z0-9_-]+", key), "Unexpected metric key")
            if key == "chromium":
                require(re.fullmatch(r"[0-9.]+", item), "Invalid browser version")
            else:
                numeric(item)
    else:
        require(
            isinstance(value, (int, float)) and math.isfinite(value),
            "Non-numeric benchmark data",
        )


def phases(sample, counts):
    require(set(sample) == set(counts), "Unexpected benchmark phases")
    for name, count in counts.items():
        row = sample[name]
        require(
            row["events"] == count and set(row["clients"]) == set(ROLES),
            "Incomplete workload or role",
        )
        active = 0 if name in ("closed", "background") else 2
        require(row["server"]["subscriptions"] == active, "Unbalanced subscriptions")


def validate(key, data, role):
    if key == "stages":
        names = STAGES + (["Performance and stability"] if role == "simulation" else [])
        require(data == dict.fromkeys(names, "PASS"), "Incomplete regression stages")
        return
    if key == "catalog-comparison":
        require(
            set(data) == {"revision", "before", "after"} and data["revision"] == B1,
            "Unexpected comparison",
        )
        for side in ("before", "after"):
            require(len(data[side]) == 3, "Missing catalog batch")
            for row in data[side]:
                numeric(row)
                require(
                    set(row)
                    == {
                        "count",
                        "full",
                        "same",
                        "ack",
                        "same_full",
                        "bytes",
                        "sent_bytes",
                        "reply_ms",
                    }
                    and row["count"] == row["full"] + row["ack"]
                    and row["full"] > 0
                    and row["ack"] >= 0
                    and 0 <= row["same"] <= row["count"]
                    and 0 <= row["same_full"] <= row["full"]
                    and min(row["bytes"], row["sent_bytes"], row["reply_ms"]) > 0,
                    "Missing catalog measurements",
                )
        # Require protocol coverage without imposing a machine-dependent speed target.
        require(not any(r["ack"] for r in data["before"]), "Wrong baseline protocol")
        require(
            any(r["ack"] for r in data["after"]),
            "Conditional refresh was never observed",
        )
        return
    numeric(data)
    if key == "extended":
        require(
            set(data) == {"watch", "stress", "hidden", "recovery", "endurance"},
            "Missing worker",
        )
        phases(data["watch"], {"playback": 300, "remote": 300, "closed": 8})
        phases(
            data["stress"], {"idle": 0, "burst": 1000, "two_clients": 300, "closed": 8}
        )
        phases(data["hidden"], {"background": 600, "closed": 8})
        phases(
            data["recovery"], {"initial": 0, "resume": 20, "reconnect": 20, "closed": 8}
        )
        for job, case, seconds in (
            ("watch", "playback", 300),
            ("watch", "remote", 300),
            ("stress", "idle", 300),
            ("stress", "burst", 120),
            ("stress", "two_clients", 300),
            ("hidden", "background", 600),
            ("endurance", "navigation", 120),
            ("endurance", "controls", 120),
        ):
            require(
                data[job][case]["elapsed_s"] >= seconds, "Truncated observation window"
            )
        return
    require(set(data) == {"area", "indexed", "browser"}, "Missing profile")
    phases(data["indexed"], SHORT)
    phases(data["area"], {**SHORT, "art": 30})
    for width in (390, 844):
        for state in ("idle", "busy"):
            require(
                data["browser"][f"{width}_{state}"]["swipes"] == 20, "Missing swipes"
            )
    if key == "short":
        report.check_chart(data)
        report.check_playback(data, None)
        report.check_source_lists(data, None)


def collect(role):
    """Use an explicit allowlist. Never upload the whole evidence directory."""
    target = EVIDENCE / "part"
    target.mkdir(parents=True, exist_ok=False)
    hashes = {}
    for key in PARTS[role]:
        folder = EVIDENCE if key == "stages" else OUT
        data = report.load(folder / (key + ".json"))
        validate(key, data, role)
        write(target, key, data)
        hashes[key] = digest((target / (key + ".json")).read_bytes())
    write(
        target,
        "manifest",
        {
            "source": identity(),
            "role": role,
            "attempt": int(os.environ["GITHUB_RUN_ATTEMPT"]),
            "environment": environment(),
            "timing": {"start": int(os.environ["LANE_START"]), "end": int(time.time())},
            "files": hashes,
        },
    )


def verify(incoming, mode, expected, attempt):
    """Inputs come from the exact IDs of successful jobs, including verified partial retries."""
    require(mode in ("optimized", "compare"), "Unexpected mode")
    roles = set(PARTS) if mode == "compare" else {"functional", "pair", "sustained"}
    result = {}
    environments = []
    by_role = {}
    for folder in incoming.iterdir():
        manifest = report.load(folder / "manifest.json")
        role = manifest["role"]
        require(role in roles and role not in result, "Missing or duplicate role")
        require(
            manifest["source"] == expected and 1 <= manifest["attempt"] <= attempt,
            "Stale producer",
        )
        name = f"ensemble-part-{role}-{expected['revision']}-{expected['run']}-{manifest['attempt']}"
        require(folder.name == name, "Unexpected producer")
        require(set(manifest["files"]) == set(PARTS[role]), "Wrong evidence set")
        require(
            {p.name for p in folder.iterdir()}
            == {k + ".json" for k in (*PARTS[role], "manifest")},
            "Unexpected file",
        )
        environments.append(manifest["environment"])
        by_role[role] = manifest["attempt"]
        timing = manifest["timing"]
        require(0 < timing["start"] <= timing["end"], "Invalid producer timing")
        result[role] = {"timing": timing}
        for key, sha in manifest["files"].items():
            payload = (folder / (key + ".json")).read_bytes()
            require(digest(payload) == sha, "Corrupt report")
            data = json.loads(payload)
            validate(key, data, role)
            result[role][key] = data
    require(set(result) == roles, "Incomplete coverage")
    require(
        all(e == environments[0] for e in environments),
        "Runner versions differ. Re-run all jobs.",
    )
    browsers = {
        data["browser"]["chromium"]
        if key != "extended"
        else data["endurance"]["chromium"]
        for files in result.values()
        for key, data in files.items()
        if key in ("extended", "short", "reference")
    }
    require(len(browsers) == 1, "Browser mismatch")
    return result, dict(**environments[0], chromium=browsers.pop()), by_role


def diagnostics(result):
    """Keep application comparisons separate from workflow time."""
    lines = [
        "## Application observations",
        "",
        "Changes to the area app list across three paired batches on this runner.",
        "",
        "| Build | Equal / all replies | Full duplicates / full replies | Small acknowledgments | Request + reply bytes | Mean reply time |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for label, key in (("v0.14.0b1", "before"), ("Candidate", "after")):
        rows = result["pair"]["catalog-comparison"][key]

        def total(field, rows=rows):
            return sum(row[field] for row in rows)

        lines.append(
            f"| {label} | {total('same')} / {total('count')} | {total('same_full')} / {total('full')} | {total('ack')} | {total('bytes') + total('sent_bytes'):,} | {total('reply_ms') / total('count'):.2f} ms |"
        )
    recovery = result["sustained"]["extended"]["recovery"]
    lines.extend(
        [
            "",
            "Equal replies include repeated acknowledgments. Full duplicates compare successive full payloads on a connection. Bytes are measured before compression.",
            "",
            "Listener counts after garbage collection at start, after resume and after reconnect.",
            "",
        ]
    )
    for role in ROLES:
        samples = [
            recovery[p]["clients"][role]["memory"]
            for p in ("initial", "resume", "reconnect")
        ]
        lines.append(
            f"- {role} "
            + " → ".join(str(sample["jsEventListeners"]) for sample in samples)
        )
    chart = result["pair"]["short"]["browser"]["chart"]
    lines.extend(
        [
            "",
            f"Closed chart contents still reachable after 24 cycles — {chart['24']['retained_chart']}.",
            "Verify actual Android backgrounding, device behavior, upgrade and rollback separately.",
            "",
        ]
    )
    return lines


def review(mode):
    expected = identity()
    result, env, attempts = verify(
        EVIDENCE / "incoming", mode, expected, int(os.environ["GITHUB_RUN_ATTEMPT"])
    )
    paired = result["pair"]
    short = paired["short"]
    extended = result["sustained"]["extended"]
    report.check_playback(short, extended)
    report.check_source_lists(short, extended)
    current = report.metrics(short)
    baseline = report.metrics(paired["reference"])
    history = report.load(report.HISTORY)
    require(
        history["revision"] == report.REVISION
        and history["card_sha256"] == report.CARD,
        "Reference drift",
    )
    target = EVIDENCE / "readiness"
    target.mkdir(parents=True, exist_ok=False)
    title = "Release readiness"
    if os.environ["GITHUB_REF"] != "refs/heads/beta":
        title = "Workflow verification only"
    link = f"https://github.com/{expected['repository']}"
    source = f"{link}/blob/{expected['revision']}"
    info = [
        f"# {title}",
        "",
        f"**{mode}** · v{expected['version']} · `{expected['revision']}`",
        "",
        "Package, privacy, Hassfest and HACS passed. All 59 functional stages, both demo retests, the short benchmark and five sustained workers passed.",
        "",
        f"[Jobs and reports]({link}/actions/runs/{expected['run']}) · [Release notes]({source}/CHANGELOG.md) · [Install and rollback]({source}/CONFIGURATION.md)",
        "",
        "Before publishing, review advisories, confirm the intended tag and channel, and perform live device checks. This report never publishes a release.",
        "",
        "## CI coverage",
        "",
        "| Group | Producer attempt | Timed job steps |",
        "|---|---:|---:|",
    ]
    for name in sorted(result):
        timing = result[name]["timing"]
        info.append(
            f"| {name} | {attempts[name]} | {timing['end'] - timing['start']} s |"
        )
    info.extend(
        [
            "",
            "Elapsed times span setup through tests. They exclude queue time and the final upload.",
            "",
        ]
    )
    if mode == "compare":

        def span(roles):
            times = [result[role]["timing"] for role in roles]
            return max(t["end"] for t in times) - min(t["start"] for t in times)

        if len(set(attempts.values())) == 1:
            before = span(("simulation", "short", "extended"))
            after = span(("functional", "pair", "sustained"))
            info.extend(
                [
                    f"Observed job spans in this trial — classic {before} s, optimized {after} s.",
                    "Both groups started automatically. The classic span omits the old manual dispatch gap.",
                    "Record the complete workflow time separately, including allocation and uploads.",
                    "",
                ]
            )
        else:
            info.extend(["Mixed attempts. Measure durations on a clean rerun.", ""])
        legacy = result["extended"]
        report.check_playback(legacy["short"], legacy["extended"])
        report.check_source_lists(legacy["short"], legacy["extended"])
        # Timing and engine-sensitive counts remain advisory. Never waive assertions.
        comparisons = {
            role: report.metrics(result[role]["short"])
            for role in ("simulation", "short", "extended")
        }
        write(target, "classic-metrics", comparisons)
        info.extend(
            [
                "**Both paths passed the same coverage checks.**",
                "Inspect measurement differences before changing the repository mode.",
                "",
                "| Measurement | Optimized | Simulation | Short | Extended |",
                "|---|---:|---:|---:|---:|---:|",
            ]
        )
        for key, value in current.items():
            info.append(
                "| "
                + key
                + " | "
                + " | ".join(
                    str(x) for x in (value, *(c[key] for c in comparisons.values()))
                )
                + " |"
            )
        info.append("")
    info += diagnostics(result)
    details = report.render(short, extended, current, baseline, "same runner", expected)
    history_report = report.render(
        short,
        None,
        current,
        history["metrics"],
        "recorded Chromium " + history["chromium"],
        expected,
    )
    text = "\n".join(info) + "\n" + details
    (target / "summary.md").write_text(text, encoding="utf-8")
    (target / "historical.md").write_text(history_report, encoding="utf-8")
    for key in ("short", "reference", "catalog-comparison"):
        write(target, key, paired[key])
    write(target, "extended", extended)
    write(target, "stages", result["functional"]["stages"])
    write(
        target,
        "comparison",
        {
            "current": {**expected, **env},
            "attempts": attempts,
            "reference": report.REVISION,
            "source": "same runner",
            "baseline": baseline,
            "measurements": current,
        },
    )
    with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8") as stream:
        print(text, file=stream)
    print("Coverage and report checks passed.", mode)


if __name__ == "__main__":
    public_only()
    operation, selection = sys.argv[1:]
    {"collect": collect, "review": review}[operation](selection)
