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
        self.direct = frozenset(
            config["security"].get("groups", {}).get("occupancy", [])
        )
        # Build a reverse lookup once. A new reading arrives with a sensor ID and we need to
        # find its room quickly.
        self.owner = {e: area for area, g in self.groups.items() for e in g["sensors"]}
        self.values = {e: reading(hass.states.get(e)) for e in self.owner}
        self.confirmed = {}
        self.uncertain = set()
        self.uncertain_rooms = set()

    def inherit(self, previous) -> None:
        """Only carry evidence for unchanged observations in the same area."""
        self.confirmed = {
            entity_id: when
            for entity_id, when in previous.confirmed.items()
            if self.owner.get(entity_id) == previous.owner[entity_id]
            and self.values.get(entity_id) == previous.values[entity_id]
        }

        self.uncertain = previous.uncertain.intersection(
            self.direct | self.owner.keys()
        )
        self.uncertain_rooms = {
            area
            for area in previous.uncertain_rooms
            if self.groups.get(area) == previous.groups[area]
        }

    def state(self, area) -> str:
        """Combine fresh sensor readings for the requested area."""
        return combine([self.values[e] for e in self.groups[area]["sensors"]])

    def update(self, runtime, entity_id: str, state) -> None:
        """Record transitions only between two confirmed states."""
        area = self.owner[entity_id]
        before = self.state(area)
        old = self.values[entity_id]
        fresh = self.values[entity_id] = reading(state)
        if {old, fresh} == {"on", "off"}:
            self.confirmed[entity_id] = state.last_changed.isoformat()
            self.uncertain.discard(entity_id)
        elif fresh == "unknown" and old != fresh:
            self.confirmed.pop(entity_id, None)
            self.uncertain.add(entity_id)
        # A second sensor can turn on while the first is already on. In that case only the
        # individual sensor clock should change.
        after = self.state(area)
        if before == after:
            # Refresh the device list on a handoff without touching the room clock.
            if old != fresh or fresh == "unknown":
                runtime.changed()
            return
        if {before, after} == {"on", "off"} and state:
            self.uncertain_rooms.discard(area)
            runtime.contacts["@occupancy/" + area] = {
                "state": after,
                "time": state.last_changed.isoformat(),
            }
            if runtime.config.get("schema_version") != 3:
                runtime.store.async_delay_save(lambda: dict(runtime.contacts), 3)
        else:
            if after == "unknown":
                # Recorder may still be behind even if the sensor is back
                # before this client has seen its unavailable state.
                self.uncertain_rooms.add(area)
            if last := runtime.contacts.get("@occupancy/" + area):
                last["uncertain"] = True
        runtime.changed()

    def add_to_snapshot(self, data, access, contacts: dict) -> None:
        """Expose derived occupancy only if every contributing sensor is visible."""
        pages = data["pages"]
        security = pages.get("security")
        data["occupancy"] = {}
        if security:
            for entity_id in security["groups"].get("occupancy", []):
                if entity_id in self.uncertain:
                    security.setdefault("uncertain", {})[entity_id] = True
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
                if area in self.uncertain_rooms:
                    security.setdefault("uncertain", {})[key] = True
                security.setdefault("contributors", {})[key] = [
                    {
                        "name": s.name if s.name != sensor else "Occupancy sensor",
                        "state": "unavailable"
                        if s.state == "unavailable"
                        else reading(s),
                        "time": self.confirmed.get(sensor),
                        "uncertain": sensor in self.uncertain,
                    }
                    if (s := access.hass.states.get(sensor))
                    else {"name": "Occupancy sensor", "state": "unknown"}
                    for sensor in group["sensors"]
                ]
                if key in contacts:
                    data["events"][key] = contacts[key]
