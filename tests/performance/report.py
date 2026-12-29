"""Build an aggregate-only comparison for a local review or a GitHub job summary."""

import argparse
import hashlib
import json
import os
import platform
import re
import subprocess
from pathlib import Path

from common import HERE, OUT, ROLES, ROOT, public_only, save

REVISION = "05e7ba59a50bac732d57bfaede136c60042e1a18"
CARD = "3b5eddc03d854b8b8f915d62df58e1e8bb7d242b64f737e423bcb0174a198f95"
HISTORY = HERE / "baselines/v0.12.1.txt"


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def total(sample, section, *fields):
    """Sum the same field across the two clients, counting absent traffic as zero."""
    result = 0
    for client in sample["clients"].values():
        value = client[section]
        for key in fields:
            value = value.get(key, {})
        result += value or 0
    return result


def check_chart(short):
    """Require discarded chart contents to be collectible, independently of DOM totals."""
    chart = short["browser"]["chart"]
    if any(chart[phase]["retained_chart"] for phase in ("12", "24", "removed")):
        raise AssertionError("Closed chart content is still reachable")


def check_playback(short, extended):
    """Apply the rendering requirement to the candidate, leaving the pinned release measurable."""
    cases = [
        (profile, short[profile], ("position", "picker"))
        for profile in ("indexed", "area")
    ]
    if extended:
        cases.append(("watch", extended["watch"], ("playback", "remote")))
    for profile, group, names in cases:
        for name in names:
            for role, client in group[name]["clients"].items():
                render = client["render"]
                for field in ("queued", "scenes", "sheets"):
                    if render[field]:
                        raise AssertionError(
                            f"{profile}/{name}/{role} position-only updates "
                            f"caused {render[field]} {field}"
                        )


def check_source_lists(short, extended):
    """Unlisted Apple TV sources should reach clients without a refresh or redraw."""
    cases = [
        ("indexed", short["indexed"], ("churn", "hidden")),
        ("area", short["area"], ("churn", "art", "hidden")),
    ]
    if extended:
        cases.append(("stress", extended["stress"], ("burst",)))
    for profile, group, names in cases:
        for name in names:
            for role in ROLES:
                client = group[name]["clients"][role]
                traffic = client["traffic"]
                label = f"{profile}/{name}/{role}"
                if not traffic.get("down_state", {}).get("count"):
                    raise AssertionError(f"{label} received no HA state updates")
                for field in ("down_push", "up_snapshot", "down_snapshot"):
                    if traffic.get(field, {}).get("count"):
                        raise AssertionError(f"{label} unlisted sources caused {field}")
                for field in ("queued", "scenes", "sheets"):
                    if client["render"][field]:
                        raise AssertionError(f"{label} unlisted sources caused {field}")


def metrics(short):
    browser = short["browser"]
    area = short["area"]
    data = {}
    for kind in ("indexed", "area"):
        group = short[kind]
        data[kind + " position redraws"] = total(group["position"], "render", "scenes")
        data[kind + " hidden redraws"] = total(group["hidden"], "render", "scenes")
        data[kind + " identical replies"] = total(
            group["churn"], "traffic", "down_snapshot", "same"
        )
        data[kind + " snapshot bytes"] = total(
            group["churn"], "traffic", "down_snapshot", "bytes"
        )
    data["area artwork bytes"] = total(area["art"], "traffic", "down_snapshot", "bytes")
    data["area light commands"] = total(
        area["single_action"], "traffic", "up_service", "count"
    )
    for name in ("390_idle", "390_busy", "844_idle", "844_busy"):
        data[name + " feedback ms"] = browser[name]["feedback_ms"]["median"]
    for name in ("neutral", "art", "chart"):
        item = browser[name]
        data[name + " node growth"] = item["24"]["nodes"] - item["start"]["nodes"]
    return data


def compare(current, baseline):
    """Give timing and engine-sensitive counts an advisory flag, never a pass/fail threshold."""
    if set(current) != set(baseline):
        raise ValueError(
            "Metrics differ. Review the benchmark protocol before comparing."
        )
    rows = []
    for name, value in current.items():
        old = baseline[name]
        delta = value - old
        flag = ""
        if name.endswith(" ms"):
            if delta > max(5, old * 0.20):
                flag = "Review timing"
        elif name.endswith("growth") and value > 0:
            flag = "Review retention"
        elif delta > max(2, abs(old) * 0.20):
            flag = "Review increase"
        rows.append(f"| {name} | {old:,} | {value:,} | {delta:+,.2f} | {flag} |")
    return rows


def reading(stats):
    if not stats["n"]:
        return "—"
    return " / ".join(f"{stats[k]:.1f}" for k in ["median", "p95", "iqr"])


def detail(group, scenario):
    case = group[scenario]
    clients = case["clients"]
    replies = [
        total(case, "traffic", "down_snapshot", key)
        for key in ("count", "same", "bytes")
    ]
    renders = [total(case, "render", key) for key in ("scenes", "same")]
    costs = [reading(c["render"]["paintMs"]) for c in clients.values()]
    return (
        f"| {scenario} | {case['events']} | {case['elapsed_s']:.1f} | "
        f"{renders[0]} / {renders[1]} | {replies[0]} / {replies[1]} | {replies[2]:,} | {costs[0]} | {costs[1]} |"
    )


def table(title):
    return [
        "",
        "### " + title,
        "",
        "| Scenario | Events | Seconds | Scenes / equal | Replies / equal | Reply bytes | Admin paint ms | Household paint ms |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]


def render(short, extended, current, baseline, source, identity):
    browser = short["browser"]
    lines = [
        "## Ensemble performance",
        "",
        f"Tested **{identity['version']}** at `{identity['revision']}` with Chromium {browser['chromium']}.",
        f"Reference is v0.12.1 ({source}). All measurements use fictional devices.",
        "",
        "### Short comparison",
        "",
        "| Measurement | Reference | Current | Change | Advisory |",
        "|---|---:|---:|---:|---|",
        *compare(current, baseline),
        "",
        "Time cells below show median / p95 / IQR. Counts and bytes total both users. Reply sizes are application payloads before compression.",
        "",
        "### Browser touch checks",
        "",
        "| View | Swipes | Feedback ms | Frame ms | Over 25 ms | Long tasks |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for name in ("390_idle", "390_busy", "844_idle", "844_busy"):
        row = browser[name]
        lines.append(
            f"| {name} | {row['swipes']} | {reading(row['feedback_ms'])} | {reading(row['frame_ms'])} | {row['over_25ms']} | {row['long_task_ms']['n']} |"
        )
    for group in ("indexed", "area"):
        lines.extend(table("Schema 2" if group == "indexed" else "Schema 3"))
        for name in (
            "unrelated",
            "position",
            "picker",
            "churn",
            "art",
            "choices",
            "continued",
            "single_action",
            "hidden",
        ):
            if name in short[group]:
                lines.append(detail(short[group], name))
    if extended:
        lines.extend(table("Sustained schema 3 workloads"))
        for job, case in (
            ("stress", "idle"),
            ("watch", "playback"),
            ("watch", "remote"),
            ("hidden", "background"),
            ("stress", "burst"),
            ("stress", "two_clients"),
        ):
            lines.append(detail(extended[job], case))
        recovery = extended["recovery"]
        cycles = extended["endurance"]
        lines.extend(
            [
                "",
                "After ten simulated minutes hidden, both panels were detached with zero subscriptions. Both clients recovered the latest title and one subscription each on return.",
                "",
                f"Completed {recovery['resume']['events']} resumes and {recovery['reconnect']['events']} socket replacements. Recovery including the settle wait took {reading(recovery['reconnect']['recovery_ms'])} ms.",
                f"Completed {cycles['navigation']['cycle_ms']['n']} navigation cycles and {cycles['controls']['cycle_ms']['n']} lighting and volume cycles.",
            ]
        )
    lines.extend(
        [
            "",
            "Browser timings are advisory. Hidden visibility is simulated. These tests do not measure phone energy, actual panel refresh or device latency.",
            "",
        ]
    )
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--reference",
        type=Path,
        help="Short benchmark result from the pinned checkout on this runner",
    )
    parser.add_argument("--extended", action="store_true")
    args = parser.parse_args()
    public_only()
    history = load(HISTORY)
    assert history["revision"] == REVISION and history["card_sha256"] == CARD
    short = load(OUT / "short.json")
    extended = load(OUT / "extended.json") if args.extended else None
    check_chart(short)
    check_playback(short, extended)
    check_source_lists(short, extended)
    component = ROOT / "custom_components/ensemble"
    card = (component / "frontend/ensemble-card.js").read_bytes()
    revision = subprocess.run(
        ["git", "rev-parse", "--verify", "HEAD"],
        cwd=ROOT,
        capture_output=True,
        check=False,
        text=True,
    ).stdout.strip()
    if not re.fullmatch("[a-f0-9]{40}", revision):
        revision = "local archive"
    identity = {
        "revision": revision,
        "version": load(component / "manifest.json")["version"],
        "card_sha256": hashlib.sha256(card).hexdigest(),
        "browser_python": platform.python_version(),
        "chromium": short["browser"]["chromium"],
    }
    current = metrics(short)
    baseline = history["metrics"]
    source = "recorded baseline, Chromium " + history["chromium"]
    if args.reference:
        reference = load(args.reference)
        assert reference["browser"]["chromium"] == identity["chromium"]
        baseline = metrics(reference)
        source = "same runner"
    report = render(short, extended, current, baseline, source, identity)
    save(
        "comparison.json",
        {
            "current": identity,
            "reference": REVISION,
            "source": source,
            "baseline": baseline,
            "measurements": current,
        },
    )
    (OUT / "summary.md").write_text(report, encoding="utf-8")
    print(report)
    if path := os.getenv("GITHUB_STEP_SUMMARY"):
        with Path(path).open("a", encoding="utf-8") as output:
            print(report, file=output)


if __name__ == "__main__":
    main()
