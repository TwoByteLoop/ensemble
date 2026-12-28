"""HA remains the authority for entity visibility, areas and device permissions."""

from homeassistant.auth.permissions.const import POLICY_CONTROL, POLICY_READ
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers import label_registry as lr

from . import discovery, scene_readings
from .contracts import Device, Profile


def inventory(hass, config: Profile) -> dict[str, Device]:
    """Never broaden a legacy profile's explicitly approved inventory."""
    if config.get("starter"):
        return {}
    if config.get("discovery"):
        return area_inventory(hass, config)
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
    devices = dr.async_get(hass)
    omit = labels.async_get_label_by_name("Ensemble Exclude")
    for e in er.async_entries_for_label(er.async_get(hass), label.label_id):
        eid = e.entity_id
        kind = eid.partition(".")[0]
        if (
            excluded(e, devices.async_get(e.device_id) if e.device_id else None, omit)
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
            "nativeIcon": e.icon or attrs.get("icon") or e.original_icon or "",
            "area": aid,
            "icon": rooms["icons"].get(aid) or (area.icon or "").removeprefix("mdi:"),
            "room": rooms["names"].get(aid, area.name),
            "floor": floor.name
            if floor
            else ("Other" if config.get("schema_version") == 3 else "Other areas"),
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


def excluded(entry, device, label, *, allow_light_group=False, member=False) -> bool:
    """HA visibility and optional exclusions apply before creating a control."""
    return bool(
        entry.disabled
        or (
            entry.platform == "group"
            and not (allow_light_group and entry.domain == "light")
        )
        or (
            entry.hidden_by
            and not (member and entry.hidden_by == er.RegistryEntryHider.INTEGRATION)
        )
        or (device and device.disabled_by)
        or (
            label
            and (
                label.label_id in entry.labels
                or (device and label.label_id in device.labels)
            )
        )
    )


def light_members(hass, cfg, root, area, omit):
    """Resolve the full group without ever exposing its member list to the card.

    HA can hide a light automatically when it joins a group. That member is
    allowed only indirectly. An explicit hide, exclusion, duplicate path or
    inaccessible area must never be bypassed through a helper.
    """
    entities, devices = er.async_get(hass), dr.async_get(hass)
    seen = {root}
    pending = [root]
    while pending:
        state = hass.states.get(pending.pop())
        ids = state.attributes.get("entity_id") if state else None
        if (
            not isinstance(ids, (list, tuple))
            or not ids
            or state.attributes.get("restored")
        ):
            return (), "Group membership unavailable"
        for eid in ids:
            if not isinstance(eid, str) or not eid.startswith("light."):
                return (), "Invalid light group"
            if eid in seen:
                return (), "Repeated group member"
            seen.add(eid)
            e = entities.async_get(eid)
            if not e or e.domain != "light":
                return (), "Missing group member"
            parent = devices.async_get(e.device_id) if e.device_id else None
            if (
                excluded(e, parent, omit, allow_light_group=True, member=True)
                or e.entity_category
                or eid in cfg["rooms"]["exclude"]
            ):
                return (), "Group member hidden, disabled or excluded"
            if (aid := er.async_get_effective_area_id(hass, e)) and aid != area:
                return (), "Group spans multiple areas"
            if e.platform == "group":
                pending.append(eid)
    return tuple(sorted(seen - {root})), ""


def resolve_light_groups(hass, cfg, found, omit):
    """Expose a helper once, never alongside its members in counts or commands."""
    assigned = {eid for page in cfg["scenes"].values() for eid in page["lighting"]}
    members = cfg["_group_members"] = {}
    reasons = cfg["_group_reasons"] = {}
    candidates = {}
    for eid in cfg["_light_helpers"]:
        if eid not in found:
            continue
        ids, reason = light_members(hass, cfg, eid, found[eid]["area"], omit)
        if reason:
            reasons[eid] = reason
            del found[eid]
        else:
            candidates[eid] = ids
    # Explicit assignments beat automatic discovery. A configured individual
    # circuit remains controllable when HA adds a new group containing it.
    covered = set()
    binary = set(cfg.get("on_off_only", ()))
    for eid in sorted(
        candidates, key=lambda key: (key not in assigned, -len(candidates[key]), key)
    ):
        ids = candidates[eid]
        if (
            eid in covered
            or not covered.isdisjoint(ids)
            or not assigned.isdisjoint(ids)
        ):
            reasons[eid] = "Overlapping light assignments"
            found.pop(eid, None)
            continue
        members[eid] = ids
        covered.update(ids)
        if not binary.isdisjoint(ids):
            found[eid].update(on_off_only=True, dim=False)
    for eid in covered:
        found.pop(eid, None)


def area_inventory(hass, config: Profile) -> dict[str, Device]:
    """Discover lights and fans by effective area. Switches still require opt-in."""
    areas, floors = ar.async_get(hass), fr.async_get(hass)
    devices = dr.async_get(hass)
    labels = lr.async_get(hass)
    omit = labels.async_get_label_by_name("Ensemble Exclude")
    grant = labels.async_get_label_by_name(config["label"])
    binary = set(config.get("on_off_only", []))
    rooms = config["rooms"]
    found = {}
    helpers = config["_light_helpers"] = set()
    for entry in er.async_get(hass).entities.values():
        eid = entry.entity_id
        if entry.domain not in ("light", "fan") and (
            entry.domain != "switch" or not grant or grant.label_id not in entry.labels
        ):
            continue
        parent = devices.async_get(entry.device_id) if entry.device_id else None
        if entry.domain == "light" and entry.platform == "group":
            helpers.add(eid)
        if (
            excluded(entry, parent, omit, allow_light_group=True)
            or eid in rooms["exclude"]
            or entry.entity_category
        ):
            continue
        aid = er.async_get_effective_area_id(hass, entry)
        if not aid or not (area := areas.async_get_area(aid)):
            continue
        floor = floors.async_get_floor(area.floor_id) if area.floor_id else None
        state = hass.states.get(eid)
        attrs = state.attributes if state else {}
        # Scene display names never leak into All Rooms. Preserve HA's spelling.
        friendly = attrs.get("friendly_name") or eid
        device_name = (parent.name_by_user or parent.name) if parent else None
        name = (
            entry.name
            or entry.original_name
            or device_name
            or (friendly if friendly != eid else entry.domain.capitalize())
        )
        found[eid] = {
            "kind": entry.domain,
            "nativeIcon": entry.icon or attrs.get("icon") or entry.original_icon or "",
            "area": aid,
            "room": area.name,
            "name": name,
            "original_name": friendly,
            "icon": rooms["icons"].get(aid) or (area.icon or "").removeprefix("mdi:"),
            "floor": floor.name
            if floor
            else ("Other" if config.get("schema_version") == 3 else "Other areas"),
            "hidden": False,
            "special": rooms["special"].get(eid, ""),
            "on_off_only": eid in binary,
            "dim": entry.domain == "light" and eid not in binary and dimmable(attrs),
        }

    resolve_light_groups(hass, config, found, omit)

    # Prefer a longer label only where two sibling controls would look identical.
    from collections import Counter

    for field in ("original_name", "id"):
        counts = Counter((d["area"], d["name"].casefold()) for d in found.values())
        for eid, item in found.items():
            if counts[item["area"], item["name"].casefold()] > 1:
                item["name"] = item.get(field, eid)
    for pos, (eid, item) in enumerate(found.items(), 1):
        if item["name"] == eid:
            item["name"] = f"{item['kind'].capitalize()} {pos}"
    for page in config["scenes"].values():
        bind_scene(page, areas, floors, found)
    if config.get("schema_version") == 3:
        discovery.rebuild(hass, config, omit, excluded)
    scene_readings.resolve(hass, config["scenes"], config["rooms"]["exclude"])
    return found


def bind_scene(page, areas, floors, devices) -> None:
    """Map names or stable IDs without creating areas or moving devices.

    Unresolved targets stay in the declared group with a missing area. Group
    commands therefore fail as a unit instead of silently operating a subset.
    """

    def resolve(ref):
        return areas.async_get_area(ref) or areas.async_get_area_by_name(ref)

    primary = resolve(page["_areas"][0])
    page["area"] = primary.id if primary else "unassigned"
    page.pop("unresolved", None)
    if not primary:
        page["unresolved"] = page["_areas"][0] + " · Check area"
    page["areas"] = list(
        dict.fromkeys(a.id for ref in page["_areas"] if (a := resolve(ref)))
    )
    page["nearby"] = list(
        dict.fromkeys(a.id for ref in page["_nearby"] if (a := resolve(ref)))
    )
    floor = (
        floors.async_get_floor(primary.floor_id)
        if primary and primary.floor_id
        else None
    )
    page["floor"] = floor.name if floor else ""
    for eid, light in page["lighting"].items():
        device = devices.get(eid)
        valid = bool(primary and device and device["area"] in page["areas"])
        light["area"] = device["area"] if valid else ""
        if not page["custom_zones"]:
            light["zone"] = device["room"] if valid else ""
        light["dim"] = bool(valid and device["dim"])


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
        if user is not None and not user.is_active:
            self.pages = []
            self.controls = self.admin = False
            self.role = {"devices": [], "areas": []}

    def area(self, key: str | None) -> bool:
        """Use the area allow-list, including the explicit wildcard."""
        areas = self.role.get("areas", ["*"])
        return "*" in areas or key in areas

    def allowed(self, kind: str, key: str) -> bool:
        """A missing list permits all. An empty list permits none."""
        return kind not in self.role or key in self.role[kind]

    def read(self, eid: str | None) -> bool:
        """A group must not reveal the state of a restricted member."""
        return self._read(eid) and all(
            self._read(member)
            for member in self.cfg.get("_group_members", {}).get(eid, ())
        )

    def _read(self, eid: str | None) -> bool:
        """Intersect HA read access with the effective area and device list."""
        if self.user and not self.user.is_active:
            return False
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
                not self.user
                or all(
                    self.user.permissions.check_entity(target, POLICY_CONTROL)
                    for target in (
                        eid,
                        *self.cfg.get("_group_members", {}).get(eid, ()),
                    )
                )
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
                or a in s.get("areas", ())
                or a in s["nearby"]
                or any(x["area"] == a for x in s["lighting"].values())
            )
            for k, s in self.cfg["scenes"].items()
        )

    def current_target(self, eid: str, device: dict) -> bool:
        """Check the real registry during the debounce gap before a command."""
        entry = er.async_get(self.hass).async_get(eid)
        if not entry or entry.domain != device["kind"] or entry.entity_category:
            return False
        labels = lr.async_get(self.hass)
        parent = (
            dr.async_get(self.hass).async_get(entry.device_id)
            if entry.device_id
            else None
        )
        omit = labels.async_get_label_by_name("Ensemble Exclude")
        members = self.cfg.get("_group_members", {}).get(eid)
        if (
            excluded(entry, parent, omit, allow_light_group=bool(members))
            or eid in self.cfg["rooms"]["exclude"]
            or er.async_get_effective_area_id(self.hass, entry) != device["area"]
        ):
            return False
        if members:
            current, _ = light_members(self.hass, self.cfg, eid, device["area"], omit)
            return entry.platform == "group" and current == members
        if not self.cfg.get("discovery") or entry.domain == "switch":
            grant = labels.async_get_label_by_name(self.cfg["label"])
            return bool(grant and grant.label_id in entry.labels)
        return True

    def scene(self, key: str) -> dict:
        """Resolve only visible, configured scenes."""
        require(key in self.pages and key in self.cfg["scenes"], "Room unavailable")
        return self.cfg["scenes"][key]

    def devices(self, rt) -> dict[str, Device]:
        """Expose only eligible devices. Readable devices can be view-only."""
        return {
            k: {**d, "control": self.control(k)}
            for k, d in rt.devices.items()
            if self.eligible(d)
            and self.read(k)
            and (
                k not in self.cfg.get("_group_members", {}) or self.current_target(k, d)
            )
        }


def running(rt, access) -> dict:
    """Only individually labeled, visible running sensors may appear as appliances."""
    hass = rt.hass
    label = lr.async_get(hass).async_get_label_by_name(rt.config["label"])
    result = {}
    if not label:
        return result
    entities = er.async_get(hass)
    omit = lr.async_get(hass).async_get_label_by_name("Ensemble Exclude")
    for entry in er.async_entries_for_label(entities, label.label_id):
        eid = entry.entity_id
        parent = (
            dr.async_get(hass).async_get(entry.device_id) if entry.device_id else None
        )
        if (
            excluded(entry, parent, omit)
            or not eid.startswith("binary_sensor.")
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
            and (
                entry.device_class
                or entry.original_device_class
                or state.attributes.get("device_class")
            )
            == "running"
            and label.label_id in entry.labels
            and not entry.entity_category
        ):
            result[eid] = state.name
    return result
