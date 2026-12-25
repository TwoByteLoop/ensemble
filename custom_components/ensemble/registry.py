"""HA remains the authority for entity visibility, areas and device permissions."""

from homeassistant.auth.permissions.const import POLICY_CONTROL, POLICY_READ
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers import label_registry as lr

from .contracts import Device, Profile


def inventory(hass, config: Profile) -> dict[str, Device]:
    """Index explicitly labeled controls with their effective HA areas and overrides."""
    rooms = config["rooms"]
    labels = lr.async_get(hass)
    label = labels.async_get_label_by_name(config["label"])
    if label is None:
        return {}
    areas = ar.async_get(hass)
    floors = fr.async_get(hass)
    # Use a profile name when a new device has no display name in HA.
    # For a light shared by multiple scenes the first indexed name is stable.
    configured_names = {}
    for scene in config["scenes"].values():
        for entity_id, details in scene["lighting"].items():
            configured_names.setdefault(entity_id, details["name"])
    on_off_only = {
        eid
        for scene in config["scenes"].values()
        for eid, details in scene["lighting"].items()
        if not details["dim"]
    }
    entries = {}
    for e in er.async_entries_for_label(er.async_get(hass), label.label_id):
        eid = e.entity_id
        kind = eid.partition(".")[0]
        if (
            e.disabled
            or label.label_id not in e.labels
            or eid in rooms["exclude"]
            or kind not in ("light", "switch", "fan")
        ):
            continue
        aid = er.async_get_effective_area_id(hass, e)
        area = areas.async_get_area(aid) if aid else None
        if not area:
            continue
        floor = floors.async_get_floor(area.floor_id) if area.floor_id else None
        state = hass.states.get(eid)
        attrs = state.attributes if state else {}
        entries[eid] = {
            "kind": kind,
            "area": aid,
            "icon": rooms["icons"].get(aid) or (area.icon or "").removeprefix("mdi:"),
            "room": rooms["names"].get(aid, area.name),
            "floor": floor.name if floor else "Other areas",
            "name": rooms["aliases"].get(eid)
            or e.name
            or attrs.get("friendly_name")
            or e.original_name
            or configured_names.get(eid)
            or eid,
            "hidden": bool(e.hidden_by or e.platform == "group"),
            "special": rooms["special"].get(eid, ""),
            "on_off_only": eid in on_off_only,
            "dim": kind == "light" and eid not in on_off_only and dimmable(attrs),
        }
    return entries


def dimmable(attrs: dict) -> bool:
    """Use HA capability hints only after applying explicit on/off overrides."""
    return (
        bool(set(attrs.get("supported_color_modes") or ()) - {"unknown", "onoff"})
        or attrs.get("brightness") is not None
    )


def require(test, reason="Access denied") -> None:
    """Reject an invalid operation with a user-facing HA validation error."""
    if not test:
        raise ServiceValidationError(reason)


class Access:
    """Intersect the profile's grants with HA permissions on every access.

    The None principal is reserved for HA's internal context. The websocket
    always supplies its authenticated connection user.
    """

    def __init__(self, rt, user) -> None:
        """Resolve the user’s effective role and retain the visible page order."""
        self.user = user
        self.hass = rt.hass
        self.cfg = c = rt.config
        self.admin = user is None or user.is_admin
        access = c["access"]
        self.role = (
            {}
            if self.admin
            else access["roles"][access["users"].get(user.id, access["default"])]
        )
        self.pages = [
            x
            for x in c["navigation"]["swipe_order"]
            if x in self.role.get("pages", c["navigation"]["swipe_order"])
            and (x not in c["scenes"] or self.area(c["scenes"][x]["area"]))
        ]
        self.controls = self.role.get("controls", True)

    def area(self, key: str | None) -> bool:
        """Use the area allow-list, including the explicit wildcard."""
        areas = self.role.get("areas", ["*"])
        return "*" in areas or key in areas

    def allowed(self, kind: str, key: str) -> bool:
        """A missing list permits all. An empty list permits none."""
        return kind not in self.role or key in self.role[kind]

    def read(self, eid: str | None) -> bool:
        """Intersect HA read access with the effective area and device list."""
        if not eid or not self.allowed("devices", eid):
            return False
        if "*" not in self.role.get("areas", ["*"]):
            record = er.async_get(self.hass).async_get(eid)
            area = er.async_get_effective_area_id(self.hass, record) if record else None
            # A real registry area always wins over a fallback for shared sensors.
            if not self.area(area or self.cfg["ownership"].get(eid)):
                return False
        return not self.user or self.user.permissions.check_entity(eid, POLICY_READ)

    def control(self, eid: str) -> bool:
        """Control requires read access, role authority and HA control permission."""
        return (
            self.controls
            and self.read(eid)
            and (
                not self.user or self.user.permissions.check_entity(eid, POLICY_CONTROL)
            )
        )

    def eligible(self, device) -> bool:
        """Limit the device list to accessible areas covered by visible pages."""
        a = device["area"]
        if not self.area(a):
            return False
        return "rooms" in self.pages or any(
            k in self.pages
            and (
                a == s["area"]
                or a in s["nearby"]
                or any(x["area"] == a for x in s["lighting"].values())
            )
            for k, s in self.cfg["scenes"].items()
        )

    def scene(self, key: str) -> dict:
        """Resolve only visible, configured scenes."""
        require(key in self.pages and key in self.cfg["scenes"], "Room unavailable")
        return self.cfg["scenes"][key]

    def devices(self, rt) -> dict[str, Device]:
        """Expose only eligible devices. Readable devices can be view-only."""
        return {
            k: {**d, "control": self.control(k)}
            for k, d in rt.devices.items()
            if self.eligible(d) and self.read(k)
        }


def running(rt, access) -> dict:
    """Only individually labeled, visible running sensors may appear as appliances."""
    hass = rt.hass
    label = lr.async_get(hass).async_get_label_by_name(rt.config["label"])
    result = {}
    if not label:
        return result
    entities = er.async_get(hass)
    for entry in er.async_entries_for_label(entities, label.label_id):
        eid = entry.entity_id
        if (
            not eid.startswith("binary_sensor.")
            or entry.disabled
            or entry.hidden_by
            or entry.platform == "group"
            or not access.read(eid)
            or eid in rt.config["rooms"]["exclude"]
        ):
            continue
        area = er.async_get_effective_area_id(hass, entry)
        state = hass.states.get(eid)
        if (
            area
            and access.eligible({"area": area})
            and state
            and state.attributes.get("device_class") == "running"
        ):
            result[eid] = state.name
    return result
