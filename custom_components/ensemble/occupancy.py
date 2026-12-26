"""Room occupancy computed entirely within Ensemble."""


def reading(state) -> str:
    """Treat restored and unavailable sensors as unknown until fresh data arrives."""
    if state and not state.attributes.get("restored") and state.state in ("on", "off"):
        return state.state
    return "unknown"


def combine(values) -> str:
    """Any active input wins. Clear requires every input to report off."""
    if "on" in values:
        return "on"
    if values and all(x == "off" for x in values):
        return "off"
    return "unknown"


class Rooms:
    """Track one effective reading per area, without creating HA helper entities."""

    def __init__(self, hass, config) -> None:
        """Build the reverse sensor index and initialize readings from HA."""
        self.groups = config["security"]["occupancy_sources"]
        self.owner = {e: area for area, g in self.groups.items() for e in g["sensors"]}
        self.values = {e: reading(hass.states.get(e)) for e in self.owner}

    def state(self, area) -> str:
        """Combine fresh sensor readings for the requested area."""
        return combine([self.values[e] for e in self.groups[area]["sensors"]])

    def update(self, rt, eid: str, state) -> None:
        """Record transitions only between two confirmed states."""
        area = self.owner[eid]
        before = self.state(area)
        self.values[eid] = reading(state)
        after = self.state(area)
        if before == after:
            return
        if {before, after} == {"on", "off"} and state:
            rt.contacts["@occupancy/" + area] = {
                "state": after,
                "time": state.last_changed.isoformat(),
            }
            if rt.config.get("schema_version") != 3:
                rt.store.async_delay_save(lambda: dict(rt.contacts), 3)
        rt.changed()

    def add_to_snapshot(self, data, access, contacts: dict) -> None:
        """Expose derived occupancy only if every contributing sensor is visible."""
        pages = data["pages"]
        security = pages.get("security")
        data["occupancy"] = {}
        for area, group in self.groups.items():
            if not access.area(area) or not all(
                access.read(e) for e in group["sensors"]
            ):
                continue
            scenes = [p for p in pages.values() if area in p.get("areas", [])]
            if not security and not scenes:
                continue
            key = "@occupancy/" + area
            data["occupancy"][key] = self.state(area)
            for p in scenes:
                p["readings"][group["name"] + " occupancy"] = key
            if security:
                security["groups"].setdefault("occupancy", []).append(key)
                security["labels"][key] = group["name"]
                if key in contacts:
                    data["events"][key] = contacts[key]
