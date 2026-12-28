"""Generate a network-disabled demo from a known disposable HA snapshot."""

import json
import os
from pathlib import Path

from offline import render


def with_demo_audio(sample):
    """Supply a fictional volume-capable player when an example scene needs one."""
    for key, page in sample["d"]["pages"].items():
        av = page.get("av")
        if not av or (av.get("audio") and not av["audio"].get("fallback")):
            continue
        entity = f"media_player.demo_{key}_soundbar"
        assert entity not in sample["states"]
        av["audio"] = {"entity": entity, "ir": False}
        sample["d"]["watch"].append(entity)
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


def with_demo_forecast(sample, area="Portland, OR", alternate="Seattle, WA"):
    """Two synthetic stations and an example of adjacent access events."""
    d, states = sample["d"], sample["states"]
    eid, second = d["weather"], "weather.demo_alternate"
    attrs = states[eid]["attributes"]
    if area:
        attrs["city"], attrs["region"] = area.split(", ")
    attrs.setdefault("apparent_temperature", attrs["temperature"] - 2)
    attrs.update(
        temperature_unit="°F", wind_bearing=230, pressure=1015, pressure_unit="hPa"
    )
    city, region = alternate.split(", ")
    states[second] = {
        "state": "partlycloudy",
        "attributes": {
            **attrs,
            "friendly_name": "Alternate forecast",
            "city": city,
            "region": region,
            "temperature": attrs["temperature"] + 6,
            "apparent_temperature": attrs["temperature"] + 5,
        },
    }
    d.update(
        weatherArea=area,
        weatherLocation="",
        weatherChoices={eid: area, second: alternate},
    )
    sec = d["pages"]["security"]
    if "binary_sensor.demo_window" in sec["groups"].get("windows", []):
        extra = "binary_sensor.demo_kitchen_window"
        sec["groups"]["windows"].append(extra)
        sec["locations"][extra] = sec["locations"]["binary_sensor.demo_window"]
        sec["labels"]["binary_sensor.demo_window"] = "Window 1"
        sec["labels"][extra] = "Window 2"
        states[extra] = {
            "state": "off",
            "attributes": {"device_class": "window", "friendly_name": "Window 2"},
        }
        d["watch"].append(extra)
        sample["demo_activity"] = True


def with_demo_environment(sample):
    """Optional, non-persistent observations for offline visual review."""
    data, states = sample["d"], sample["states"]
    weather = states[data["weather"]]["attributes"]
    weather.update(
        friendly_name="Demo weather station", apparent_temperature=55, uv_index=0
    )
    sample["demo_environment"] = True
    with_demo_forecast(sample)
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
    """Load the local test snapshot, verify the demo data and render the chosen output."""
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
        assert not d["artwork"] and not d.get("playbackArt")
        assert len(d["directory"]) == 18
        assert list(d["order"][:4]) == ["mainstay", "retreat", "study", "lounge"]
    page = render(Path("../custom_components/ensemble"), sample, source / "backgrounds")
    Path(os.environ["DEMO_OUTPUT"]).write_text(page, encoding="utf-8")


if __name__ == "__main__":
    main()
