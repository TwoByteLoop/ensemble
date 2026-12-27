"""Generate a network-disabled demo from a known disposable HA snapshot."""

import json
import os
from pathlib import Path

from offline import render


def with_demo_audio(sample):
    for key, page in sample["d"]["pages"].items():
        av = page.get("av")
        if not av or av.get("audio"):
            continue
        entity = f"media_player.demo_{key}_soundbar"
        assert entity not in sample["states"]
        av["audio"] = {"entity": entity, "ir": False}
        sample["states"][entity] = {
            "state": "on",
            "attributes": {
                "friendly_name": "Simulated soundbar",
                "supported_features": 12,  # Volume set and mute
                "volume_level": 0.34,
                "is_volume_muted": False,
            },
        }
    return sample


def with_demo_environment(sample):
    """Optional, non-persistent observations for offline visual review."""
    data, states = sample["d"], sample["states"]
    weather = states[data["weather"]]["attributes"]
    weather.update(
        friendly_name="Demo weather station", apparent_temperature=55, uv_index=0
    )
    sample["demo_environment"] = True
    # Use the existing Outside area. Never infer a geographic location.
    apps = data["pages"]["apps"]
    outside = next(
        (
            row
            for floor in apps["climate"]
            for row in floor["rows"]
            if row.get("outside")
        ),
        None,
    )
    if not outside:
        return
    measurements = apps["air"].setdefault(outside["name"], {})
    for label, kind, unit, value in (
        ("CO₂", "carbon_dioxide", "ppm", "421"),
        ("PM2.5", "pm25", "µg/m³", "8.4"),
    ):
        if label not in measurements:
            key = f"sensor.demo_outdoor_{kind}"
            assert key not in states
            measurements[label] = key
            states[key] = {
                "state": value,
                "attributes": {
                    "friendly_name": "Demo outdoor " + label,
                    "device_class": kind,
                    "unit_of_measurement": unit,
                },
            }


def main():
    sample = json.loads(Path(os.environ["SNAPSHOT"]).read_bytes())
    # Optional, offline-only examples. Run the normal scenario without a
    # player to keep coverage for installations without audio support.
    if os.environ.get("ENSEMBLE_DEMO_AUDIO") == "1":
        with_demo_audio(sample)
    if os.environ.get("ENSEMBLE_DEMO_ENVIRONMENT") == "1":
        with_demo_environment(sample)
    d = sample["d"]
    d["issues"] = []
    d["revision"] = "demo"
    d["directory"] = {k: v for k, v in d["directory"].items()}
    source = Path(os.environ.get("TEST_PROFILE", "../examples/demo"))
    if "TEST_PROFILE" not in os.environ:
        assert not d["artwork"] and len(d["directory"]) == 18
        assert list(d["order"][:4]) == ["mainstay", "retreat", "study", "lounge"]
    page = render(Path("../custom_components/ensemble"), sample, source / "backgrounds")
    Path(os.environ["DEMO_OUTPUT"]).write_text(page, encoding="utf-8")


if __name__ == "__main__":
    main()
