"""Shared physical equipment and scene-local AV preferences for area profiles.

Validation is independent of the registry. Loading an export, even in the
absence of the original devices, must never infer a new route or lose a pin.
Changing hardware or executing a command adds live registry checks.
"""

import hashlib
import re
from copy import deepcopy
from urllib.parse import urlsplit

MEDIA = re.compile(r"media_player\.[a-z0-9_]{1,240}")
REMOTE = re.compile(r"remote\.[a-z0-9_]{1,240}")
SCRIPT = re.compile(r"script\.[a-z0-9_]{1,240}")
CHANNEL = re.compile(r"\d{1,4}(?:[.-]\d{1,3})?", re.ASCII)
APP = re.compile(r"[a-z0-9_-]{1,80}")
AUDIO = ("receiver", "soundbar", "speaker")
KINDS = ("display", "player", "console", *AUDIO)
KEYS = (
    "up",
    "down",
    "left",
    "right",
    "ok",
    "home",
    "back",
    "play",
    "pause",
    "channel_up",
    "channel_down",
    "wake",
)


def check(valid, message="Check the entertainment settings."):
    """Show only reviewed messages. Never include submitted command arguments."""
    if not valid:
        raise ValueError(message)


def text(value, limit=120):
    return (
        isinstance(value, str)
        and 0 < len(value) <= limit
        and value.strip()
        and value.isprintable()
    )


def matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def items(values, limit=512):
    check(isinstance(values, list) and len(values) <= limit)
    return values


def unique(values, validate, limit=512):
    check(
        all(validate(v) for v in items(values, limit))
        and len(set(values)) == len(values),
        "Select each item only once.",
    )


def identity(entry):
    """Bind new links to HA registry rows without exporting device identifiers."""
    token = getattr(entry, "id", None)
    return (
        hashlib.sha256(token.encode()).hexdigest()
        if isinstance(token, str) and token
        else ""
    )


def validate_shortcut(item, channel):
    """Accept a small set of typed actions. No service templates or arbitrary payloads."""
    allowed = {"name", "method", "value", "id"}
    if channel:
        allowed |= {"number", "logo"}
    check(isinstance(item, dict) and not set(item) - allowed and text(item.get("name")))
    if channel:
        check(matches(CHANNEL, item.get("number")), "Check the channel number.")
        if item.get("logo"):
            check(
                matches(re.compile(r"[A-Za-z0-9_-]+\.(?:webp|png|jpe?g)"), item["logo"])
            )
        check(not item.get("id") or text(item["id"]))
        methods = ("channel", "source", "script", "keys")
    else:
        check(matches(APP, item.get("id")), "Check the application ID.")
        methods = ("source", "play_media", "deep_link", "activity", "script")
    method = item.get("method")
    check(method in methods, "Choose a supported shortcut method.")
    value = item.get("value") or (
        item.get("number") if channel and method in ("channel", "keys") else ""
    )
    check(text(value, 512))
    if method == "script":
        check(matches(SCRIPT, value))
    if method in ("channel", "keys"):
        check(
            matches(CHANNEL, value) and value == item["number"],
            "Use the exact channel number for direct tuning.",
        )
    if method == "deep_link":
        url = urlsplit(value)
        check(
            url.scheme
            and url.scheme.lower()
            not in ("file", "javascript", "data", "intent", "http")
            and not url.username
            and not url.password,
            "Use a supported application link.",
        )
    if method in ("source", "play_media", "activity"):
        check("://" not in value, "Choose the deep link method for application links.")


def mapping(value):
    check(isinstance(value, dict) and not set(value) - {"target", "device", "value"})
    target = value.get("target")
    check(
        matches(SCRIPT, target)
        or matches(REMOTE, target)
        or matches(re.compile(r"button\.[a-z0-9_]+"), target)
    )
    if "device" in value:
        check(matches(REMOTE, target) and text(value["device"]))
    if matches(REMOTE, target) or "value" in value:
        check(not target.startswith("button.") and text(value.get("value")))


def port_key(label):
    """HDMI1 and HDMI 01 occupy the same port. Preserve station numbers separately."""
    token = "".join(label.casefold().split())
    hdmi = re.fullmatch(r"hdmi[-_]?0*(\d+)(?:\((?:e?arc)\))?", token)
    return "hdmi" + str(int(hdmi[1])) if hdmi else token


def gear(value):
    """Check the equipment graph before any profile transaction or live test."""
    check(isinstance(value, dict) and len(value) <= 256)
    claimed = set()
    allowed = {
        "kind",
        "name",
        "to",
        "input",
        "output",
        "volume",
        "zone",
        "cable",
        "returnInput",
        "receiverOutput",
        "remote",
        "apps",
        "channels",
        "purpose",
        "switching",
        "wake",
        "audio",
        "tuner",
        "controls",
        "remoteMode",
        "identity",
        "bindings",
    }
    for eid, row in value.items():
        check(
            matches(MEDIA, eid) and isinstance(row, dict) and not set(row) - allowed,
            "Check the shared equipment fields.",
        )
        for optional in ("to", "remote", "audio", "identity"):
            if optional in row:
                check(isinstance(row[optional], str))
        bindings = row.get("bindings", {})
        check(
            isinstance(bindings, dict)
            and all(
                isinstance(target, str)
                and re.fullmatch(
                    r"(media_player|button|script|remote)\.[a-z0-9_]+", target
                )
                and isinstance(stamp, str)
                and re.fullmatch(r"[a-f0-9]{64}", stamp)
                for target, stamp in bindings.items()
            )
        )
        kind = row.get("kind")
        check(kind in KINDS, "Choose the device type.")
        for key in (
            "name",
            "zone",
            "cable",
            "returnInput",
            "receiverOutput",
            "input",
            "tuner",
        ):
            if key in row and row[key] != "":
                check(text(row[key]), "Check the name or input.")
        check(row.get("purpose", "") in ("", "watch", "music", "both", "later"))
        check(row.get("wake", "") in ("", "manual", "direct"))
        check(row.get("remoteMode", "") in ("", "manual", "auto"))
        check(type(row.get("switching", False)) is bool)
        if row.get("identity"):
            check(matches(re.compile(r"[0-9a-f]{64}"), row["identity"]))
        for key in ("volume", "output"):
            if row.get(key) not in (None, "", "none"):
                check(matches(MEDIA, row[key]))
        if row.get("remote"):
            check(matches(REMOTE, row["remote"]))
        if row.get("audio"):
            check(matches(re.compile(r"[a-z][a-z0-9_]{0,62}"), row["audio"]))
        controls = row.get("controls", {})
        check(isinstance(controls, dict) and set(controls) <= set(KEYS))
        for route in controls.values():
            mapping(route)
        dest = row.get("to")
        if dest:
            check(
                matches(MEDIA, dest)
                and eid != dest
                and kind != "display"
                and dest in value,
                "Select the receiving equipment.",
            )
            target = value[dest]
            check(
                isinstance(target, dict) and target.get("kind") in ("display", *AUDIO)
            )
            if row.get("input"):
                claim = (dest, port_key(row["input"]))
                check(claim not in claimed, "Two devices claim the same input.")
                claimed.add(claim)
        elif row.get("input"):
            raise ValueError("Select the equipment this input belongs to.")
        for key, field in (("apps", "id"), ("channels", "number")):
            seen = set()
            for item in items(row.get(key, []), 1500):
                validate_shortcut(item, key == "channels")
                val = item[field]
                if field == "number":
                    val = tuple(map(int, re.split("[.-]", val)))
                    check(kind == "display", "Use a display for tuner channels.")
                check(val not in seen, "Remove duplicate apps or channels.")
                seen.add(val)
    for eid, row in value.items():
        seen = {eid}
        nxt = row.get("to")
        while nxt:
            check(
                nxt not in seen and len(seen) < 3,
                "Check the player, receiver and display order.",
            )
            seen.add(nxt)
            nxt = value[nxt].get("to")
    return value


def scene(value):
    """Stored shortcuts reference equipment, never copies of routes or commands."""
    check(isinstance(value, dict) and not set(value) - {"systems", "default"})
    roots = set()
    allowed = {
        "id",
        "name",
        "live",
        "native",
        "apps",
        "channels",
        "pins",
        "startChannel",
        "favoritesOnly",
        "preferred",
        "overrides",
        "sources",
        "music",
    }
    for ref in items(value.get("systems"), 32):
        check(
            isinstance(ref, dict) and not set(ref) - allowed,
            "Check the scene's entertainment fields.",
        )
        root = ref.get("id")
        check(matches(MEDIA, root) and root not in roots, "Choose each system once.")
        roots.add(root)
        for key in ("name", "preferred", "startChannel"):
            if key in ref:
                check(isinstance(ref[key], str))
        if ref.get("name"):
            check(text(ref["name"]))
        for key in ("live", "native", "favoritesOnly"):
            check(type(ref.get(key, False)) is bool)
        for field, pattern in (
            ("sources", MEDIA),
            ("apps", APP),
            ("channels", CHANNEL),
            ("pins", CHANNEL),
        ):
            unique(
                ref.get(field, []),
                lambda entry, pattern=pattern: matches(pattern, entry),
                1500,
            )
        unique(ref.get("music", []), text)
        check(not ref.get("startChannel") or matches(CHANNEL, ref["startChannel"]))
        check(not ref.get("preferred") or matches(MEDIA, ref["preferred"]))
        overrides = ref.get("overrides", {})
        check(
            isinstance(overrides, dict)
            and len(overrides) <= 512
            and all(
                matches(APP, app) and matches(MEDIA, eid)
                for app, eid in overrides.items()
            )
        )
    check(
        isinstance(value.get("default", ""), str)
        and (not value.get("default") or value["default"] in roots),
        "Select an available default system.",
    )
    return value


def path(table, eid, root):
    """A partial connection remains editable but is never used to switch inputs."""
    route = []
    while eid and eid != root:
        row = table.get(eid, {})
        if not row.get("to") or not row.get("input") or len(route) >= 2:
            return None
        route.append((row["to"], row["input"]))
        eid = row["to"]
    return route if eid == root and root in table else None


def members(ref, table):
    """An explicit, possibly empty list prevents adding a player to unrelated scenes."""
    root = ref["id"]
    sources = ref.get("sources", table.keys())
    return [s for s in sources if s != root and path(table, s, root)]


def dependencies(ref, table):
    root = ref["id"]
    selected = {
        root,
        *ref.get("sources", members(ref, table)),
        *ref.get("overrides", {}).values(),
    }
    if ref.get("preferred"):
        selected.add(ref["preferred"])
    for eid in selected.copy():
        row = table.get(eid, {})
        selected.update(t for t, _ in path(table, eid, root) or [])
        selected.update(row.get(k) for k in ("volume", "output") if row.get(k))
    return selected


def resolve(ref, table, app):
    """Resolve before checking availability. An offline preference must never fail over."""
    root = ref["id"]
    candidates = members(ref, table)
    if ref.get("native") or table.get(root, {}).get("kind") in (*AUDIO, "player"):
        candidates.append(root)
    found = {
        eid: item
        for eid in candidates
        for item in table[eid].get("apps", [])
        if item["id"] == app
    }
    chosen = ref.get("overrides", {}).get(app)
    if not chosen:
        pref = ref.get("preferred")
        # A disconnection must never redirect an existing shortcut to the
        # last player left in a scene without a new choice by its owner.
        if pref and pref not in candidates:
            return None, None
        chosen = (
            pref if pref in found else next(iter(found)) if len(found) == 1 else None
        )
    return (chosen, found[chosen]) if chosen in found else (None, None)


def targets(row):
    """Endpoints referenced by an equipment edit, including button and script actions."""
    ids = {row.get(k) for k in ("to", "output", "volume", "remote")}
    ids.update(d["target"] for d in row.get("controls", {}).values())
    for key in ("apps", "channels"):
        ids.update(i["value"] for i in row.get(key, []) if i["method"] == "script")
    return ids - {None, "", "none"}


def eligible(scan, eid):
    info = scan["entities"].get(eid)
    check(
        info is not None and info.get("reason") in ("", "Offline"),
        "Equipment is unavailable or access has changed. Recheck Devices.",
    )
    return info


def bind_targets(row, scan, audio):
    """Derive auxiliary identities only from the reviewed HA registry snapshot."""
    endpoints = targets(row)
    endpoints.update(
        m["target"] for m in audio.get(row.get("audio"), {}).get("maps", {}).values()
    )
    previous = row.pop("bindings", {})
    bindings = {}
    for target in sorted(endpoints):
        stamp = eligible(scan, target).get("identity")
        if target in previous:
            check(
                stamp == previous[target],
                "An assigned control has changed. Remove it before assigning a replacement.",
            )
        if stamp:
            bindings[target] = stamp
    if bindings:
        row["bindings"] = bindings


def updated(table, previous, scan, audio):
    """Reject stale identities. Explicitly reviewed physical links may be saved offline."""
    proposed = deepcopy(gear(table))
    for eid, row in proposed.items():
        old = previous.get(eid, {})
        if old.get("identity"):
            row["identity"] = old["identity"]
        row.pop("bindings", None)
        if "bindings" in old:
            row["bindings"] = old["bindings"]
        if row == old:
            continue
        # A pure disconnect only removes a connection. Never trust a
        # replacement, and never require the retired device to be online.
        if old.get("to") and row == {
            k: v for k, v in old.items() if k not in ("to", "input", "receiverOutput")
        }:
            if "bindings" in row and old["to"] not in targets(row):
                row["bindings"] = {
                    k: v for k, v in row["bindings"].items() if k != old["to"]
                }
            continue
        info = eligible(scan, eid)
        if old.get("identity") and old["identity"] != info.get("identity"):
            raise ValueError(
                "This device has been replaced. Disconnect it and review the replacement."
            )
        row.pop("identity", None)
        if info.get("identity"):
            row["identity"] = info["identity"]
        bind_targets(row, scan, audio)
        if row.get("audio"):
            check(row["audio"] in audio, "Choose an existing audio system.")
    return proposed


def update(common, request, original, scan):
    """Return affected scene IDs in swipe order for the existing review-token transaction."""
    previous = common.get("equipment", {})
    new = updated(request["equipment"], previous, scan, common.get("audio_systems", {}))
    changed = {
        eid for eid in set(previous) | set(new) if previous.get(eid) != new.get(eid)
    }
    affected = []
    for page, record in original["scenes"].items():
        refs = record.get("entertainment", {}).get("systems", [])
        if any(
            changed & (dependencies(ref, previous) | dependencies(ref, new))
            for ref in refs
        ):
            affected.append(page)
    if changed:
        common["equipment"] = new
    return affected


def validate_scene(value, prior, table, scan):
    """New memberships can only link saved hardware. Preserve disconnected favorites."""
    if prior == value:
        return
    old = {r["id"]: r for r in (prior or {}).get("systems", [])}
    for ref in scene(value)["systems"]:
        root = ref["id"]
        before = old.get(root, {})
        if ref == before:
            continue
        check(root in table, "Review or save your equipment before adding this system.")
        for eid in dependencies(ref, table) - {"none"}:
            if eid in table or eid in ref.get("sources", []):
                eligible(scan, eid)
        for source in set(ref.get("sources", [])) - set(before.get("sources", [])):
            check(
                source in table, "Save new equipment before linking it to your scene."
            )
        for app in ref.get("apps", []):
            if app not in before.get("apps", []) or ref.get("overrides", {}).get(
                app
            ) != before.get("overrides", {}).get(app):
                check(
                    resolve(ref, table, app)[0],
                    "Choose a connected player for each favorite.",
                )


def legacy(common, scenes):
    """Offer old confirmed mappings for explicit review, never a startup rewrite.

    Old receiver hints, unbound consoles and infrared maps cannot safely be
    synthesized from a display label. Keep those scenes on the existing engine.
    If two scenes disagree, neither proposal may overwrite the other.
    """
    catalog = common.get("catalog", {})
    existing = common.get("equipment", {})
    proposals = {}
    seen = {}
    conflicts = set()
    for key, page in scenes.items():
        av = page.get("av") or {}
        tv = av.get("tv")
        if not tv or av.get("adapter") != "lg" or page.get("entertainment"):
            continue
        ports = av.get("ports", {})
        screen = {
            "kind": "display",
            "channels": [
                dict(c, method="channel", value=c["number"])
                for c in av.get("channels", [])
            ],
        }
        if ports.get("live"):
            screen["tuner"] = ports["live"]
        if av.get("audioOutput") == "none":
            screen["output"] = "none"
        elif isinstance(av.get("audioOutput"), dict) and av["audioOutput"].get(
            "player"
        ):
            screen["output"] = av["audioOutput"]["player"]
        if av.get("systemVol"):
            screen["audio"] = av["systemVol"]
        if (av.get("soundbar") or {}).get("player"):
            screen["volume"] = av["soundbar"]["player"]
        if via := av.get("volumeVia"):
            screen["volume"] = av.get(via, "none")
        rows = {tv: screen}
        for kind in ("apple", "google"):
            eid = av.get(kind)
            if eid and ports.get(kind) and av.get(kind + "Remote"):
                apps = []
                for app, (name, apple, google) in catalog.items():
                    if not matches(APP, app):
                        continue
                    if kind == "apple" and apple and app in av.get("sceneApps", []):
                        apps.append(
                            {
                                "id": app,
                                "name": name,
                                "method": "source",
                                "value": apple,
                            }
                        )
                    if kind == "google" and google and app in av.get("googleApps", []):
                        apps.append(
                            {
                                "id": app,
                                "name": name,
                                "method": "activity",
                                "value": google,
                            }
                        )
                rows[eid] = {
                    "kind": "player",
                    "to": tv,
                    "input": ports[kind],
                    "remote": av[kind + "Remote"],
                    "apps": apps,
                }
        try:
            gear(rows)
        except ValueError:
            continue
        for eid, row in rows.items():
            if eid in seen and seen[eid] != row:
                conflicts.add(eid)
            seen[eid] = row
        sources = [s for s in rows if s != tv]
        app_ids = {app["id"] for row in rows.values() for app in row.get("apps", [])}
        ref = {
            "id": tv,
            "sources": sources,
            "channels": [c["number"] for c in screen["channels"]],
            "live": bool(screen.get("tuner")),
            "native": False,
            "preferred": next(
                (av[p] for p in av.get("preferred", []) if av.get(p) in sources), ""
            ),
            "apps": [app for app in av.get("sceneApps", []) if app in app_ids],
            "overrides": {
                app: av[k]
                for app, k in av.get("appPlayer", {}).items()
                if app in app_ids and av.get(k) in sources
            },
        }
        proposals[key] = (rows, {"systems": [ref], "default": tv})
    hardware = {}
    systems = {}
    for key, (rows, spec) in proposals.items():
        if conflicts.intersection(rows) or set(rows).intersection(existing):
            continue
        try:
            gear({**hardware, **rows})
        except ValueError:
            continue
        hardware.update(rows)
        systems[key] = spec
    return {"legacyEquipment": hardware, "legacySystems": systems}
