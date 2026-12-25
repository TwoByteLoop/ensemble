"""Strict local schema. No HA tags, Jinja, aliases, or silent duplicate keys."""

import re
from pathlib import Path

import probatio as v
import yaml

from . import receivers
from .const import DATA, ROOT, SCHEMA_VERSION
from .contracts import Profile

R, O = v.Required, v.Optional
slug = v.Match(r"^[a-z][a-z0-9_]{0,62}$")
text = v.All(str, v.Length(min=1, max=160))


def entity(domain: str = r"[a-z_]+"):
    """Build a validator for a complete HA entity ID in the requested domain."""
    return v.Match(r"^" + domain + r"\.[a-z0-9_]+$")


def integer(val) -> int:
    """Reject booleans even though Python treats them as integers."""
    if type(val) is not int:
        raise v.Invalid("expected an integer")
    return val


# Negative levels cap lights that are already on. Null leaves a light untouched.
level = v.Any(None, v.All(integer, v.Range(min=-100, max=100)))
image = v.Match(r"^[a-zA-Z0-9_-]+\.(?:webp|png|jpg|jpeg)$")
MARKS = {
    O("player_paths", default={}): {
        v.In(["apple", "google"]): v.Match(
            r"^[MmZzLlHhVvCcSsQqTtAaEe0-9., +\-]{1,4096}$"
        )
    },
    O("tile_colors", default={}): {slug: v.Match(r"^#[0-9a-fA-F]{6}$")},
    O("artwork", default={}): {slug: v.Match(r"^[A-Za-z0-9+/]{1,32000}={0,2}$")},
}
# File schemas mirror the directories described in CONFIGURATION.md.
# Validate cross-file references in load() once all relevant IDs are known.
common = {
    R("appearance"): {
        R("accent_color"): v.Match(r"^#[A-Fa-f0-9]{6}$"),
        R("font"): v.In(("system", "serif", "sans")),
        R("title_size_px"): v.Any(0, v.All(integer, v.Range(min=18, max=68))),
        R("gap_px"): v.All(integer, v.Range(min=4, max=22)),
    },
    R("navigation"): {
        O("dock", default=["home", "rooms", "apps", "security"]): [
            v.In(["home", "rooms", "apps", "security"])
        ],
        O("home_label", default="Home"): text,
        O("home_icon", default="house"): slug,
        R("home"): slug,
        R("swipe_order"): [slug],
    },
    O("weather"): entity("weather"),
    O("ownership", default={}): {entity(): slug},
    R("label"): text,
    R("catalog"): {slug: v.All([str], v.Length(min=3, max=3))},
    R("access"): {
        R("default"): slug,
        R("users"): {str: slug},
        R("roles"): {
            slug: {
                R("pages"): [slug],
                R("areas"): [v.Any("*", slug)],
                R("controls"): bool,
                O("devices"): [entity()],
                O("presets"): [slug],
                O("activities"): [slug],
                O("apps"): [text],
            }
        },
    },
}
lighting = {
    R("area"): slug,
    R("zone"): text,
    R("name"): text,
    R("dim"): bool,
    R("starter"): level,
    O("calm"): level,
    O("max"): level,
    O("movie"): level,
    O("focus"): level,
}
av = {
    R("adapter"): v.In(["lg", "player"]),
    O("tv"): entity("media_player"),
    O("apple"): entity("media_player"),
    O("google"): entity("media_player"),
    O("cast"): entity("media_player"),
    O("appleRemote"): entity("remote"),
    O("googleRemote"): entity("remote"),
    O("googleApps", default=[]): [slug],
    O("wakePlayers"): bool,
    O("ports", default={}): {slug: text},
    O("preferred"): [v.In(["apple", "google"])],
    O("wakeProxy"): v.In(["apple", "google", "manual"]),
    O("standbyOnDisconnect", default=False): bool,
    O("inputs", default={}): {
        slug: {R("name"): text, R("icon"): slug, O("protect", default=False): bool}
    },
    O("soundbar"): v.Any(
        {R("player"): entity("media_player")},
        {
            R("remote"): entity("remote"),
            R("device"): text,
            R("up"): text,
            R("down"): text,
            O("mute"): text,
        },
    ),
    O("receiverApps"): {v.In(("cast", "airplay")): [text]},
    O("castSignal"): v.Any("", entity("binary_sensor")),
    O("airplaySignal"): v.Any("", entity("binary_sensor")),
    O("channels", default=[]): [
        {R("name"): text, R("number"): v.Match(r"^\d{1,4}([-\.]\d{1,3})?$")}
    ],
}
percent = v.All(integer, v.Range(min=0, max=100))
base = {
    O("focus", default=50): percent,
    O("focus_y", default=50): percent,
    O("wide_y"): percent,
    O("short"): text,
    O("icon"): slug,
    R("title"): text,
    R("background"): image,
}
scene = {
    **base,
    R("area"): slug,
    O("layout", default="standard"): v.In(["wide", "standard", "compact", "cinema"]),
    O("controls"): [v.In(["lights", "equipment", "fan"])],
    O("presets"): [v.In(["calm", "movie", "focus", "max"])],
    R("floor"): text,
    O("nearby", default=[]): [slug],
    O("av"): av,
    O("fan"): entity("fan"),
    O("readings", default={}): {str: entity()},
    O("lighting", default={}): {entity("light"): lighting},
}
rooms = {
    O("icons", default={}): {slug: slug},
    **base,
    O("floor_order", default=[]): [text],
    O("names", default={}): {slug: text},
    O("exclude", default=[]): [entity()],
    O("aliases", default={}): {entity(): text},
    O("special", default={}): {entity(): text},
}
apps = {
    O("comparison_days", default=90): v.All(integer, v.Range(min=1, max=365)),
    O("comparison_title"): text,
    **base,
    R("items"): [
        {
            R("name"): text,
            R("icon"): slug,
            O("path"): v.Match(r"^/[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*/?$"),
            O("sheet"): v.In(["active", "climate", "air", "setup", "weather"]),
            O("admin"): bool,
            O("enabled"): bool,
        }
    ],
    O("air", default={}): {text: {text: entity()}},
    O("climate", default=[]): [
        {
            R("name"): text,
            O("zone"): text,
            R("rows"): [
                {
                    R("name"): text,
                    O("stem"): slug,
                    O("temperature"): entity("sensor"),
                    O("thermostat"): entity("climate"),
                    O("humidity"): entity("sensor"),
                    O("zone"): text,
                    O("compare"): bool,
                }
            ],
        }
    ],
}
security = {
    O("types", default={}): {
        slug: v.In(
            ["door", "garage", "window", "occupancy", "water", "smoke", "activity"]
        )
    },
    **base,
    R("max_age_hours"): v.All(integer, v.Range(min=1, max=720)),
    O("occupancy_sources", default={}): {
        slug: {
            R("name"): text,
            R("sensors"): v.All([entity("binary_sensor")], v.Length(min=1)),
        }
    },
    O("labels", default={}): {entity(): text},
    O("groups", default={}): {slug: [entity("binary_sensor")]},
}


class StrictLoader(yaml.SafeLoader):
    """Reject aliases and duplicate keys before validating the profile structure."""

    def compose_node(self, parent, index) -> yaml.nodes.Node:
        """Reject aliases before the loader can expand nested settings."""
        if self.check_event(yaml.AliasEvent):
            raise ValueError("YAML aliases are not supported")
        return super().compose_node(parent, index)

    def construct_mapping(self, node, deep: bool = False) -> dict:
        """Prevent a later duplicate YAML key from masking an earlier setting."""
        result = super().construct_mapping(node, deep)
        if len(result) != len(node.value):
            raise ValueError(f"duplicate key near line {node.start_mark.line + 1}")
        return result


def photo(filename: str, root: Path = DATA) -> bytes:
    """Accept one bounded local image and verify its signature before serving it."""
    if not re.fullmatch(r"[a-zA-Z0-9_-]+\.(?:webp|png|jpg|jpeg)", filename):
        raise ValueError("Invalid image name")
    path = root / "backgrounds" / filename
    if (
        path.is_symlink()
        or path.parent.is_symlink()
        or not path.is_file()
        or path.stat().st_size > 12_000_000
    ):
        raise ValueError(f"{filename} is missing or exceeds 12 MB")
    data = path.read_bytes()
    if not (
        (filename.endswith(".webp") and data[:4] == b"RIFF" and data[8:12] == b"WEBP")
        or (filename.endswith(".png") and data[:8] == b"\x89PNG\r\n\x1a\n")
        or (filename.endswith((".jpg", ".jpeg")) and data.startswith(b"\xff\xd8\xff"))
    ):
        raise ValueError(f"Invalid image format for {filename}")
    return data


UTILITIES = {"rooms": rooms, "apps": apps, "security": security}
INDEX = {
    R("schema_version"): integer,
    O("include_marks", default=False): bool,
    R("scenes"): {slug: slug},
    R("utilities"): [v.In(list(UTILITIES))],
}


def seed(root: Path = DATA) -> None:
    """Create a fresh profile only on explicit setup. Never repair over an edited file."""
    import shutil

    if root.is_symlink():
        raise ValueError("Use a local userdata directory")
    marker = root / ".initializing"
    if root.exists() and any(root.iterdir()) and not marker.is_file():
        return
    root.mkdir(exist_ok=True, parents=True)
    marker.touch(exist_ok=True)
    for file in sorted((ROOT / "defaults").glob("*/*")):
        dest = root / file.relative_to(ROOT / "defaults")
        if dest.parent.is_symlink() or dest.is_symlink():
            raise ValueError("Use local profile files")
        if dest.exists():
            continue
        dest.parent.mkdir(exist_ok=True, parents=True)
        with file.open("rb") as source, dest.open("xb") as target:
            shutil.copyfileobj(source, target)
    marker.unlink()


def read(root: Path, name: str, spec) -> dict:
    """Report a useful filename without echoing the contents of invalid YAML."""
    try:
        path = root / "config" / (name + ".yaml")
        if (
            root.is_symlink()
            or path.parent.is_symlink()
            or path.is_symlink()
            or path.stat().st_size > 512000
        ):
            raise ValueError("Use a local YAML file below 512 KB")
        blob = yaml.load(path.read_text(encoding="utf-8"), Loader=StrictLoader)
        return v.Schema({R("ensemble"): spec})(blob)["ensemble"]
    except (
        OSError,
        UnicodeError,
        yaml.YAMLError,
        v.Invalid,
        ValueError,
        TypeError,
        RecursionError,
    ) as ex:
        reason = str(ex)[:240]
        if isinstance(ex, OSError):
            reason = "File missing or unreadable"
        if isinstance(ex, yaml.YAMLError):
            reason = f"Invalid YAML near line {getattr(getattr(ex, 'problem_mark', None), 'line', 0) + 1}"
        raise ValueError(f"{name}.yaml · {reason}") from ex


def validate_av(a, catalog: dict) -> None:
    """Validate the adapter's actual endpoints before any activity can start."""
    players = [k for k in ("apple", "google") if k in a]
    if any((k in a) != (k + "Remote" in a) for k in ("apple", "google")):
        raise ValueError("Pair each player with its remote")
    if "cast" in a and "google" not in a:
        raise ValueError("Cast needs a Google player")
    order = a.setdefault("preferred", players)
    if sorted(order) != sorted(players):
        raise ValueError("List each configured player once in preferred")
    ports = a["ports"]
    if a["adapter"] == "lg":
        if (
            not ports
            or "tv" not in a
            or set(ports) != set(players) | set(a["inputs"]) | ({"live"} & ports.keys())
        ):
            raise ValueError(
                "Map every LG input once, including each configured player"
            )
    elif not players or ports or a["inputs"]:
        raise ValueError("A manual display needs players and no automatic ports")
    if len({v.strip().casefold() for v in ports.values() if v.strip()}) != len(ports):
        raise ValueError("Ambiguous or empty port")
    if a.get("wakeProxy", "manual") not in ["manual", *players]:
        raise ValueError("Unknown wake proxy")
    reserved = {"apple", "google", "airplay", "cast", "live", "off", "auto"}
    if set(a["inputs"]) & (reserved | catalog.keys()) or reserved & catalog.keys():
        raise ValueError("Ambiguous activity ID")
    endpoints = [
        a[k]
        for k in ("tv", "apple", "google", "cast", "appleRemote", "googleRemote")
        if k in a
    ]
    bar = a.get("soundbar", {})
    if (
        len(set(endpoints)) != len(endpoints)
        or (bar.get("player") or bar.get("remote")) in endpoints
    ):
        raise ValueError("Map separate AV endpoints")
    numbers = [tuple(map(int, re.split(r"[.-]", x["number"]))) for x in a["channels"]]
    if len(set(numbers)) != len(numbers) or (numbers and "live" not in ports):
        raise ValueError("Check Live TV and duplicate channel numbers")
    if set(a["googleApps"]) - catalog.keys() or (
        a["googleApps"] and "google" not in players
    ):
        raise ValueError("Unknown app or missing player in googleApps")
    for mode, player, receiver in [
        ("cast", "google", "cast"),
        ("airplay", "apple", "apple"),
    ]:
        apps = a.get("receiverApps", {}).get(mode)
        if (apps and receiver not in a) or (a.get(mode + "Signal") and player not in a):
            raise ValueError("Missing receiver for " + mode)


def normalize(page, cfg, flags: dict) -> None:
    """Resolve optional controls. All preset operations must cover their entire circuit set."""
    lamps = page["lighting"]
    if "av" in page:
        validate_av(page["av"], cfg["catalog"])
    controls = page.setdefault(
        "controls", (["lights"] if lamps else []) + (["fan"] if page.get("fan") else [])
    )
    presets = page.setdefault(
        "presets",
        [
            p
            for p in ("calm", "movie", "focus", "max")
            if lamps and all(p in c for c in lamps.values())
        ],
    )
    if (
        len(set(controls)) != len(controls)
        or len(set(presets)) != len(presets)
        or ("fan" in controls and not page.get("fan"))
        or (not lamps and (presets or "lights" in controls))
    ):
        raise ValueError("Controls or presets do not match this scene")
    for eid, circuit in lamps.items():
        if flags.setdefault(eid, circuit["dim"]) != circuit["dim"]:
            raise ValueError(f"Conflicting dimming settings for {eid}")
        if not set(presets) <= circuit.keys():
            raise ValueError("Each circuit needs all selected preset levels")
        if not circuit["dim"] and any(
            circuit.get(k) not in (None, 0, 100)
            for k in ["starter", "calm", "movie", "focus", "max"]
        ):
            raise ValueError("A non-dimming light must use 0, 100 or null")


def load(root: Path = DATA) -> Profile:
    """Build a candidate on the executor. Only a complete candidate replaces the live profile."""
    idx = read(root, "index", INDEX)
    if idx["schema_version"] != SCHEMA_VERSION:
        raise ValueError(
            "Unsupported schema_version. Migrate a backup before updating."
        )
    files = idx["scenes"]
    utilities = idx["utilities"]
    reserved = set(UTILITIES) | {"marks", "index", "common", "home"}
    if (
        (files.keys() | set(files.values())) & reserved
        or len(files) != len(set(files.values()))
        or len(utilities) != len(set(utilities))
    ):
        raise ValueError("Duplicate or reserved page name")
    extras = {p.stem for p in (root / "config").glob("*.yaml")} - {
        "index",
        "common",
        *files.values(),
        *utilities,
    }
    if idx["include_marks"]:
        extras.discard("marks")
    if extras:
        raise ValueError("Unlisted YAML file. Check index.yaml for " + min(extras))
    cfg = read(root, "common", common)
    cfg.update(
        read(root, "marks", MARKS)
        if idx["include_marks"]
        else {"tile_colors": {}, "artwork": {}, "player_paths": {}}
    )
    validate_navigation(cfg, files, utilities)
    load_pages(root, cfg, files, utilities)
    validate_references(cfg)

    # This index is private runtime data. Derive it before any backup rotation,
    # including when a v1 profile is being reviewed in a temporary directory.
    cfg["receiver_map"] = receivers.mapping(cfg)
    return cfg


def validate_navigation(cfg: dict, files: dict[str, str], utilities: list[str]) -> None:
    """Reject dangling routes or grants before resolving device references."""
    nav = cfg["navigation"]
    pages = [*files, *utilities]
    access = cfg["access"]
    if (
        sorted(nav["swipe_order"]) != sorted(pages)
        or nav["home"] not in pages
        or len(set(nav["dock"])) != len(nav["dock"])
    ):
        raise ValueError("Check home, dock and swipe_order against index.yaml")
    if not {access["default"], *access["users"].values()} <= access[
        "roles"
    ].keys() or any(
        set(role["pages"]) - set(pages) for role in access["roles"].values()
    ):
        raise ValueError("Unknown role or page under access")


def load_pages(
    root: Path, cfg: dict, files: dict[str, str], utilities: list[str]
) -> None:
    """Read scene files by stable ID and provide neutral defaults for absent pages."""
    cfg.update(
        scenes={},
        rooms={
            "names": {},
            "icons": {},
            "floor_order": [],
            "aliases": {},
            "special": {},
            "exclude": [],
        },
        security={
            "occupancy_sources": {},
            "groups": {},
            "max_age_hours": 72,
            "types": {},
        },
        apps={"items": [], "air": {}, "climate": []},
    )
    flags = {}
    for key, fn in files.items():
        page = read(root, fn, {R("scenes"): {R(key): scene}})["scenes"][key]
        try:
            normalize(page, cfg, flags)
            photo(page["background"], root)
        except ValueError as ex:
            raise ValueError(f"{fn}.yaml · {ex}") from ex
        cfg["scenes"][key] = page
    for key in utilities:
        page = read(root, key, {R(key): UTILITIES[key]})[key]
        photo(page["background"], root)
        cfg[key] = page


def validate_references(cfg: Profile) -> None:
    """Check cross-page data sources that individual YAML schemas cannot see."""
    if any(("sheet" in x) == ("path" in x) for x in cfg["apps"]["items"]):
        raise ValueError("Each app needs exactly one sheet or path")
    for group in cfg["apps"]["climate"]:
        for row in group["rows"]:
            if (
                sum(k in row for k in ("stem", "temperature", "thermostat")) > 1
                or not {"stem", "temperature", "humidity", "thermostat"} & row.keys()
            ):
                raise ValueError(
                    "Choose a single temperature source or a humidity sensor"
                )
    security_cfg = cfg["security"]
    used = set(security_cfg["groups"].get("occupancy", []))
    for area, group in security_cfg["occupancy_sources"].items():
        for eid in group["sensors"]:
            if eid in used:
                raise ValueError(f"Duplicate occupancy source {eid}")
            used.add(eid)
            cfg["ownership"].setdefault(eid, area)
