"""Generate a read-only Developer Tools template from local files. Output is private."""

import argparse
import json
import re
from pathlib import Path

import yaml


def area_template(read, common: dict) -> str:
    """Check only configured scene controls. HA resolves the effective area."""
    expected = {}
    # Only scene pages assign controls. The three utility pages use different file layouts.
    for key in common["navigation"]["swipe_order"]:
        if key in {"rooms", "security", "apps"}:
            continue
        if not re.fullmatch(r"[a-z][a-z0-9_]{0,62}", key):
            raise ValueError("Invalid scene filename")
        page = read("scenes/" + key)["scene"]
        ids = [
            row["entity"]
            for zone in page.get("zones", {"": page.get("lights", [])}).values()
            for row in zone
        ]
        if page.get("fan"):
            ids.append(page["fan"])
        for eid in ids:
            expected[key + " / " + eid] = [eid, page["areas"]]
    return (
        "{# Read-only list. Review mappings in Home Assistant. #}\n{% set expected = "
        + json.dumps(expected, ensure_ascii=False)
        + """ %}
{% set skip = label_id('Ensemble Exclude') %}
{% set ns = namespace(ready=0) %}
{% for title, entry in expected.items() -%}
{% set id, areas = entry -%}
{% set device = device_id(id) -%}
{% set reason = 'no reading' if not has_value(id)
  else 'hidden' if is_hidden_entity(id)
  else 'excluded' if skip and (skip in labels(id) or (device and skip in labels(device)))
  else 'check area' if area_id(id) not in areas and area_name(id) not in areas
  else '' -%}
{% if reason -%}
{{ title }} · {{ reason }}
{% else -%}
{% set ns.ready = ns.ready + 1 -%}
{% endif -%}
{% endfor %}
Ready {{ ns.ready }} / {{ expected | count }}"""
    )


def template(root: Path) -> str:
    """Check individual controls against the configured case-sensitive label and HA areas."""

    def read(name):
        """Extract the Ensemble section from a file in the selected local profile."""
        return yaml.safe_load(
            (root / "config" / (name + ".yaml")).read_text(encoding="utf-8")
        )["ensemble"]

    common = read("common")
    if common.get("schema_version") == 3:
        return area_template(read, common)
    index = read("index")
    label = read("common")["label"]
    targets = {}
    for key, filename in index["scenes"].items():
        page = read(filename)["scenes"][key]
        targets.update(
            {eid: row["area"] for eid, row in page.get("lighting", {}).items()}
        )
        if "fan" in page:
            targets[page["fan"]] = page["area"]
    return (
        (
            "{# Local profile check. No commands are sent. #}\n{% set expected = "
            + json.dumps(targets, indent=2)
            + " %}\n{% set labeled = label_entities("
            + json.dumps(label)
            + ") | list %}\n"
        )
        + """{% set ns = namespace(ready=0) %}
ENSEMBLE · STARTER CONTROLS
{% for id, target in expected.items() -%}
{% set issues = (['needs label'] if id not in labeled else []) + (['expected area ' ~ target ~ ', found ' ~ (area_id(id) or 'none')] if area_id(id) != target else []) + (['state ' ~ states(id)] if not has_value(id) else []) -%}
{% if issues | length -%}
{{ id }} · {{ issues | join(' · ') }}
{% else -%}
{% set ns.ready = ns.ready + 1 -%}
{% endif -%}
{% endfor %}
Ready {{ ns.ready }} / {{ expected | count }}"""
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "profile", type=Path, help="Directory containing config and backgrounds"
    )
    root = parser.parse_args().profile
    if not (root / "config/common.yaml").is_file():
        parser.error("Choose a profile directory containing config/common.yaml")
    print(template(root))
