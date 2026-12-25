"""Generate a read-only Developer Tools template from local files. Output is private."""

import argparse
import json
from pathlib import Path

import yaml


def template(root: Path) -> str:
    """Check individual controls against the configured case-sensitive label and HA areas."""

    def read(name):
        return yaml.safe_load(
            (root / "config" / (name + ".yaml")).read_text(encoding="utf-8")
        )["ensemble"]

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
    if not (root / "config/index.yaml").is_file():
        parser.error("Choose a profile directory containing config/index.yaml")
    print(template(root))
