"""Strict local schema. No HA tags, Jinja, aliases, or silent duplicate keys."""

import re
from pathlib import Path

import probatio as v
import yaml

from . import audio_systems, receivers, scene_options
from . import equipment as shared
from .const import DATA, INDEXED_VERSION, ROOT, SCHEMA_VERSION
from .contracts import Profile

# R marks required YAML keys. O marks optional keys, many with defaults. A slug is a short
# machine-readable name such as living_room.
R, O = v.Required, v.Optional
slug = v.Match(r"^[a-z][a-z0-9_]{0,62}$")
text = v.All(str, v.Length(min=1, max=160))


def entity(domain: str = r"[a-z_]+"):
    """Build a validator for a complete HA entity ID in the requested domain."""
    return v.Match(r"^" + domain + r"\.[a-z0-9_]+$")


def weather_location(value):
    """A shared, optional display label. An empty string selects automatic naming."""
    if not isinstance(value, str) or len(value) > 80 or not value.isprintable():
        raise v.Invalid(
            "Use a single line of at most 80 characters for the forecast location."
        )
    return value.strip()


def weather_area(attrs):
    """Use explicit geography only, never a station, site name or coordinates."""

    def place(*fields):
        """Choose the first printable geographic label in provider field order."""
        for field in fields:
            value = attrs.get(field)
            if not isinstance(value, str) or not value.isprintable():
                continue
            name = value.strip()
            if (
                len(name) <= 80
                and any(c.isalpha() for c in name)
                and "://" not in name
                and name.casefold()
                not in {
                    "home",
                    "home assistant",
                    "unknown",
                    "unavailable",
                    "none",
                    "null",
                    "n/a",
                }
            ):
                return name
        return ""

    city = place("city", "locality", "town", "municipality")
    region = place("state_code", "region_code", "region", "state")
    if (
        city
        and region
        and not city.casefold().endswith((", " + region).casefold())
        and region.casefold() != city.casefold()
        and len(city) + len(region) <= 78
    ):
        return f"{city}, {region}"
    return city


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
    # Read legacy profiles without exposing or activating their preference.
    O("feedback", default={}): {O("haptics", default=False): bool},
    R("navigation"): {
        O("sidebar"): bool,
        O("resume_minutes", default=30): v.All(integer, v.Range(min=-1)),
        O("dock", default=["home", "rooms", "apps", "security"]): [
            v.In(["home", "rooms", "apps", "security"])
        ],
        O("home_label", default="Home"): text,
        O("home_icon", default="house"): slug,
        R("home"): slug,
        R("swipe_order"): [slug],
    },
    O("audio_systems"): {slug: audio_systems.check_system},
    O("weather"): entity("weather"),
    O("weather_location"): weather_location,
    O("ownership", default={}): {entity(): slug},
    R("label"): text,
    O("on_off_only", default=[]): [entity("light")],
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
# R marks a required field and O an optional one. These rules describe one light in an indexed
# profile.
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
    O("sceneApps"): [slug],
    O("labels"): {slug: text},
    O("hidden"): [slug],
    O("appPlayer"): {slug: v.In(["apple", "google"])},
    # Output describes the physical listening setup. Only the separate volume
    # mapping may authorize a command. Preserve the default for older profiles.
    O("audioOutput"): v.Any(
        "none", {R("player"): entity("media_player")}, {R("name"): text}
    ),
    O("systemOut"): slug,
    O("systemVol"): slug,
    O("volumeVia"): v.In(["none", "apple", "google"]),
    O("wakePlayers"): bool,
    O("ports", default={}): {slug: text},
    O("preferred"): [v.In(["apple", "google"])],
    O("wakeWhenUnavailable", default=False): bool,
    O("wakeProxy"): v.In(["apple", "google", "manual"]),
    O("standbyOnDisconnect", default=False): bool,
    O("inputs", default={}): {
        slug: {R("name"): text, R("icon"): slug, O("protect", default=False): bool}
    },
    # An audio endpoint can be a media player with feedback or a remote that sends individual
    # infrared commands.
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
# Shape shared by registry-driven scenes. Indexed profiles retain their original grants.
light_row = {
    R("entity"): entity("light"),
    O("name"): text,
    **{O(key): level for key in ("default", "calm", "movie", "focus")},
}
area_scene = {
    **base,
    R("areas"): v.All([text], v.Length(min=1)),
    O("layout", default="standard"): v.In(["wide", "standard", "compact", "cinema"]),
    O("controls"): [v.In(["lights", "equipment", "fan"])],
    O("nearby", default=[]): [text],
    O("av"): av,
    O("fan"): entity("fan"),
    O("readings", default={}): {str: entity()},
    O("lights"): [light_row],
    O("zones"): v.All({text: v.All([light_row], v.Length(min=1))}, v.Length(min=1)),
}


def expand_scene(page: dict, configuration: dict) -> None:
    """Translate one row per light to the existing, validated command format.

    Only listed lights join a group. Missing preset keys mean leave unchanged.
    No editable Max levels. Area IDs, display names and dimming are resolved
    from HA on activation, never guessed from an entity's spelling.
    """
    if "zones" in page and "lights" in page:
        raise ValueError("Choose zones or lights, not both")
    refs = page.pop("areas")
    if len(set(refs)) != len(refs):
        raise ValueError("Duplicate scene area")
    page["_areas"] = refs
    page["_nearby"] = page["nearby"]
    page["area"] = refs[0]
    page["floor"] = ""
    page["custom_zones"] = "zones" in page
    rows = page.pop("zones", {"": page.pop("lights", [])})
    group = page["lighting"] = {}
    presets = ("calm", "movie", "focus")
    for zone, lights in rows.items():
        if zone and not zone.strip():
            raise ValueError("A zone needs a name")
        for row in lights:
            entity_id = row["entity"]
            if entity_id in group:
                raise ValueError(f"Duplicate light {entity_id}")
            group[entity_id] = {
                "area": "",
                "zone": zone,
                "name": row.get("name", ""),
                "dim": entity_id not in configuration["on_off_only"],
                "starter": row.get("default"),
                "max": row.get("max", 100),
                "min": row.get("min", 0),
                **{key: row.get(key) for key in presets},
            }
    page["presets"] = [
        key for key in presets if any(x[key] is not None for x in group.values())
    ]
    if "composition" in page:
        # Never serialize this raw structure to clients. Project it against
        # the caller's current HA permissions in websocket.scene_page.
        spec = page["_composition"] = page.pop("composition")
        scene_options.validate(spec, group, refs)
        if "fan" in page:
            raise ValueError("Use the composed fan list only")
        for key, permitted in (
            ("lights", group),
            ("fans", spec["fans"]),
            ("fan_button", spec["fans"]),
            ("switches", spec["switches"]),
            ("switch_button", spec["switches"]),
        ):
            ids = spec[key]
            if len(ids) != len(set(ids)) or not set(ids) <= set(permitted):
                raise ValueError("Check selections for " + key)
        page["controls"] = ["lights"] if spec["lights"] else []
        page["presets"] = []
        names = {"max"}
        for index, mood in enumerate(spec["moods"], 1):
            name = mood["name"].strip().casefold()
            if (
                not name
                or name in names
                or not mood["levels"]
                or not set(mood["levels"]) <= set(group)
            ):
                raise ValueError("Check mood names and assigned lights")
            names.add(name)
            slot = f"mood_{index}"
            for eid, circuit in group.items():
                circuit[slot] = mood["levels"].get(eid)
                if not circuit["dim"] and circuit[slot] not in (None, 0, 100):
                    raise ValueError("Use on or off for binary lights")
            page["presets"].append(slot)
    if group:
        page["presets"].append("max")
    for key, value in page["readings"].items():
        if value.startswith("media_player."):
            raise ValueError("Media players do not belong in scene readings")
        if key in ("temperature", "humidity") and not value.startswith("sensor."):
            raise ValueError(f"Use a sensor for {key}")
        if key == "zone" and not value.startswith("climate."):
            raise ValueError("Use a climate entity for the thermostat")


# The utility pages share the base page settings. The two stars insert those common rules into
# each dictionary.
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
            O("sheet"): v.In(
                [
                    "active",
                    "climate",
                    "air",
                    "setup",
                    "weather",
                    "calendar",
                    "atmosphere",
                ]
            ),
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


def photo(filename: str, root: Path = DATA, folder="backgrounds") -> bytes:
    """Accept one bounded local image and verify its signature before serving it."""
    if not re.fullmatch(r"[a-zA-Z0-9_-]+\.(?:webp|png|jpg|jpeg)", filename):
        raise ValueError("Invalid image name")
    path = root / folder / filename
    if (
        path.is_symlink()
        or (root / "config").is_symlink()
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
    # An in-place update may retain obsolete distribution files. In particular,
    # copying an old index.yaml would select the legacy schema on first boot.
    for name in ("config/apps.yaml", "config/common.yaml", "backgrounds/welcome.webp"):
        file = ROOT / "defaults" / name
        dest = root / name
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
            or (root / "config").is_symlink()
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
    selected = a.get("sceneApps", [])
    if len(selected) != len(set(selected)) or set(selected) - catalog.keys():
        raise ValueError("Choose each streaming app once from the catalog.")
    if set(a.get("appPlayer", {})) - set(selected) or set(
        a.get("appPlayer", {}).values()
    ) - set(players):
        raise ValueError("Choose a connected player for each app.")
    ports = a["ports"]
    if (set(a.get("hidden", [])) | set(a.get("labels", {}))) - (
        ports.keys() | set(players)
    ):
        raise ValueError("Choose a connected device for each shortcut.")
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
    if "volumeVia" in a and (
        "soundbar" in a or a["volumeVia"] not in ["none", *players]
    ):
        raise ValueError("Choose one connected device for volume control.")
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


def normalize(page, configuration, flags: dict) -> None:
    """Resolve optional controls. All preset operations must cover their entire circuit set."""
    lamps = page["lighting"]
    if "av" in page:
        validate_av(page["av"], configuration["catalog"])
        equipment = page["av"]
        systems = configuration.get("audio_systems", {})
        for field in ("systemOut", "systemVol"):
            if field in equipment and equipment[field] not in systems:
                raise ValueError("Select an existing audio system.")
        if "systemVol" in equipment and (
            systems[equipment["systemVol"]]["type"] == "external"
            or "soundbar" in equipment
            or "volumeVia" in equipment
        ):
            raise ValueError("Choose one volume route with mapped controls.")
        if "systemOut" in equipment and "audioOutput" in equipment:
            raise ValueError("Choose one physical audio output.")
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
    for entity_id, circuit in lamps.items():
        if flags.setdefault(entity_id, circuit["dim"]) != circuit["dim"]:
            raise ValueError(f"Conflicting dimming settings for {entity_id}")
        if not set(presets) <= circuit.keys():
            raise ValueError("Each circuit needs all selected preset levels")
        if not circuit["dim"] and any(
            circuit.get(k) not in (None, 0, 100, "native")
            for k in ["starter", "calm", "movie", "focus", "max"]
        ):
            raise ValueError("A non-dimming light must use 0, 100 or null")


def load(root: Path = DATA) -> Profile:
    """Build a candidate on the executor. Only a complete candidate replaces the live profile."""
    if not (root / "config/index.yaml").exists():
        return load_flat(root)
    idx = read(root, "index", INDEX)
    if idx["schema_version"] != INDEXED_VERSION:
        raise ValueError(
            "Unsupported schema_version. Migrate a backup before updating."
        )
    files = idx["scenes"]
    utilities = idx["utilities"]
    # A utility page and a room cannot use the same identifier. The browser uses that identifier
    # for both navigation and background requests.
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
    configuration = read(root, "common", common)
    configuration.update(
        read(root, "marks", MARKS)
        if idx["include_marks"]
        else {"tile_colors": {}, "artwork": {}, "player_paths": {}}
    )
    validate_navigation(configuration, files, utilities)
    load_pages(root, configuration, files, utilities)
    validate_references(configuration)

    # This index is private runtime data. Derive it before any backup rotation,
    # including when a v1 profile is being reviewed in a temporary directory.
    configuration["receiver_map"] = receivers.mapping(configuration)
    return configuration


def validate_navigation(
    configuration: dict, files: dict[str, str], utilities: list[str]
) -> None:
    """Reject dangling routes or grants before resolving device references."""
    navigation = configuration["navigation"]
    pages = [*files, *utilities]
    access = configuration["access"]
    if (
        sorted(navigation["swipe_order"]) != sorted(pages)
        or navigation["home"] not in pages
        or len(set(navigation["dock"])) != len(navigation["dock"])
    ):
        raise ValueError("Check home, dock and swipe_order")
    if not {access["default"], *access["users"].values()} <= access[
        "roles"
    ].keys() or any(
        set(role["pages"]) - set(pages) for role in access["roles"].values()
    ):
        raise ValueError("Unknown role or page under access")


def load_pages(
    root: Path, configuration: dict, files: dict[str, str], utilities: list[str]
) -> None:
    """Read scene files by stable ID and provide neutral defaults for absent pages."""
    configuration.update(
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
        page = (
            flat_scene(root, key)
            if configuration.get("schema_version") == 3
            else read(root, fn, {R("scenes"): {R(key): v.Any(scene, area_scene)}})[
                "scenes"
            ][key]
        )
        try:
            if "areas" in page:
                expand_scene(page, configuration)
            normalize(page, configuration, flags)
            photo(page["background"], root)
        except ValueError as ex:
            raise ValueError(f"{fn}.yaml · {ex}") from ex
        configuration["scenes"][key] = page
    modes = {"_areas" in page for page in configuration["scenes"].values()}
    if len(modes) > 1:
        raise ValueError("All scenes must use the same discovery mode")
    configuration["discovery"] = True in modes
    for key in utilities:
        if configuration.get("schema_version") == 3:
            if key == "apps":
                page = grouped_apps(root)
            elif key == "rooms":
                page = {
                    **configuration[key],
                    **read(
                        root,
                        key,
                        {R(key): {**base, O("icons", default={}): {slug: slug}}},
                    )[key],
                }
            else:
                page = {
                    **configuration[key],
                    "labels": {},
                    "max_age_hours": 48,
                    **read(
                        root,
                        key,
                        {
                            R(key): {
                                **base,
                                O("max_age_hours"): v.All(
                                    integer, v.Range(min=1, max=720)
                                ),
                            }
                        },
                    )[key],
                }
        else:
            page = read(root, key, {R(key): UTILITIES[key]})[key]
        photo(page["background"], root)
        configuration[key] = page


def validate_references(configuration: Profile) -> None:
    """Check cross-page data sources that individual YAML schemas cannot see."""
    if any(("sheet" in x) == ("path" in x) for x in configuration["apps"]["items"]):
        raise ValueError("Each app needs exactly one sheet or path")
    for group in configuration["apps"]["climate"]:
        for row in group["rows"]:
            if (
                sum(k in row for k in ("stem", "temperature", "thermostat")) > 1
                or not {"stem", "temperature", "humidity", "thermostat"} & row.keys()
            ):
                raise ValueError(
                    "Choose a single temperature source or a humidity sensor"
                )
    security_cfg = configuration["security"]
    used = set(security_cfg["groups"].get("occupancy", []))
    for area, group in security_cfg["occupancy_sources"].items():
        for entity_id in group["sensors"]:
            if entity_id in used:
                raise ValueError(f"Duplicate occupancy source {entity_id}")
            used.add(entity_id)
            configuration["ownership"].setdefault(entity_id, area)


# A v3 page is identified by its file. Resolve IDs once and pass the same
# internal objects to the access layer, command engine and offline preview.
def flat_version(root):
    """Refuse arbitrary archives with no recognizable profile."""
    doc = read(root, "common", {R("schema_version"): integer, str: object})
    if doc["schema_version"] != SCHEMA_VERSION:
        raise ValueError("Unsupported schema_version in common.yaml")
    return SCHEMA_VERSION


def flat_scene(root, key):
    """Validate human-readable presets, then translate them for the command engine."""
    value = v.Any(
        v.All(integer, v.Range(min=1, max=100)), v.In(["on", "off", "keep"]), bool
    )
    row = {
        R("entity"): entity("light"),
        O("name"): text,
        O("min"): percent,
        O("max"): v.All(integer, v.Range(min=1, max=100)),
        **{O(k): value for k in ("default", "calm", "movie", "focus")},
    }
    spec = {
        k: x for k, x in area_scene.items() if k not in ("lights", "zones", "readings")
    }
    spec.update(
        {
            O("lights"): [row],
            O("zones"): v.All({text: v.All([row], v.Length(min=1))}, v.Length(min=1)),
            O("sensors", default={}): {
                v.In(("temperature", "humidity", "illuminance")): entity("sensor")
            },
        }
    )
    spec[O("entertainment")] = shared.scene
    spec[O("composition")] = {
        **scene_options.fields(entity),
        R("lights"): [entity("light")],
        R("fans"): [entity("fan")],
        R("fan_button"): [entity("fan")],
        R("switches"): [entity("switch")],
        R("switch_button"): [entity("switch")],
        O("floor"): text,
        O("hide", default=[]): [v.In(["temperature", "humidity"])],
        R("moods"): v.All(
            [
                {
                    R("name"): v.All(str, v.Length(min=1, max=32)),
                    R("levels"): {entity("light"): percent},
                    O("icon"): v.In(scene_options.MOOD_ICONS),
                }
            ],
            v.Length(max=5),
        ),
    }
    page = read(root, "scenes/" + key, {R("scene"): spec})["scene"]
    sensors = page.pop("sensors")
    if "illuminance" in sensors:
        sensors["lux"] = sensors.pop("illuminance")
    page["readings"] = sensors
    for entries in [page.get("lights", []), *page.get("zones", {}).values()]:
        for item in entries:
            if item.get("min", 0) > item.get("max", 100):
                raise ValueError(f"{key}: min exceeds max")
            item.setdefault("default", "native")
            for preset in ("default", "calm", "movie", "focus"):
                if preset in item:
                    x = item[preset]
                    item[preset] = (
                        (100 if x else 0)
                        if type(x) is bool
                        else {"keep": None, "off": 0, "on": 100}.get(x, x)
                    )
    return page


def grouped_apps(root):
    """Keep group order stable, sort visible apps alphabetically and protect management."""
    item = apps["items"][0]
    groups = ("Residence", "Lifestyle", "Management")
    spec = {
        **base,
        R("groups"): {v.In(groups): [item]},
        O("calendar", default={}): {
            O("initial_view", default="listWeek"): v.In(
                ["dayGridMonth", "timeGridDay", "timeGridWeek", "listWeek"]
            ),
            O("entities", default=[]): [entity("calendar")],
        },
        O("atmosphere", default={}): {
            O("chart_ranges", default={}): {
                O(key): v.In(["24h", "72h", "7d", "30d"])
                for key in ("climate", "comparison", "air_quality")
            },
            # comparison_days remains readable for existing schema 3 profiles.
            O("history_hours", default=72): v.All(integer, v.Range(min=1, max=720)),
            O("comparison_days", default=90): v.All(integer, v.Range(min=1, max=365)),
            O("outside", default="Outside"): text,
        },
    }
    page = read(root, "apps", {R("apps"): spec})["apps"]
    page.update(
        items=[],
        air={},
        climate=[],
        comparison_days=page["atmosphere"]["comparison_days"],
    )
    sections = page.pop("groups")
    for group in groups:
        for link in sorted(sections.get(group, []), key=lambda x: x["name"].casefold()):
            if (
                group == "Management"
                or link.get("sheet") == "setup"
                or link.get("path", "").split("/")[1:2] == ["lovelace"]
            ):
                link["admin"] = True
            page["items"].append(dict(link, group=group))
    return page


def load_flat(root: Path):
    """Resolve only swipe_order entries. Never enable files just because they exist."""
    import base64
    import io

    from PIL import Image

    spec = {
        k: x
        for k, x in common.items()
        if k not in ("access", "ownership", "catalog", "label")
    }
    spec.update(
        {
            R("schema_version"): integer,
            O("equipment"): shared.gear,
            O("label", default="Ensemble"): text,
            O("catalog", default={}): common["catalog"],
        }
    )
    configuration = read(root, "common", spec)
    flat_version(root)
    order = configuration["navigation"]["swipe_order"]
    reserved = {"home", "common", "marks", "index", "scenes"}
    if not order or set(order) & reserved or len(order) != len(set(order)):
        raise ValueError("Empty, duplicate or reserved page in swipe_order")
    utilities = [key for key in order if key in UTILITIES]
    scenes = {key: key for key in order if key not in utilities}
    for file in (root / "config").glob("*.yaml"):
        if file.stem not in {"common", "marks", *UTILITIES}:
            raise ValueError("Move scene YAML into config/scenes/")
    available = {p.stem for p in (root / "config/scenes").glob("*.yaml")}
    if available & (reserved | set(UTILITIES)):
        raise ValueError("Reserved scene filename")
    configuration["inactive"] = sorted(available - scenes.keys())
    configuration["ownership"] = {}
    configuration.update(
        read(root, "marks", MARKS)
        if (root / "config/marks.yaml").exists()
        else {"tile_colors": {}, "artwork": {}, "player_paths": {}}
    )
    # Rasterize local logos to bounded PNGs. Never send paths or remote URLs.
    if (root / "logos").is_symlink() or (root / "config/scenes").is_symlink():
        raise ValueError("Expected local directories.")
    seen = set()
    stations = {
        s["logo"]
        for row in configuration.get("equipment", {}).values()
        for s in row.get("channels", [])
        if s.get("logo")
    }
    for path in sorted((root / "logos").glob("*")):
        if path.stem in seen:
            raise ValueError(f"Duplicate logo for {path.stem}")
        seen.add(path.stem)
        # A hyphen cannot occur in a catalog ID, so the optional companion
        # file is unambiguous and never replaces the wide launcher artwork.
        app = path.stem.removesuffix("-icon")
        if app not in configuration["catalog"] and path.name not in stations:
            continue
        icon = app != path.stem
        blob = photo(path.name, root, "logos")
        with Image.open(io.BytesIO(blob), formats=("JPEG", "WEBP", "PNG")) as im:
            if im.width * im.height > 24000000 or getattr(im, "is_animated", False):
                raise ValueError("Choose a smaller still logo")
            im.thumbnail((128, 128) if icon else (192, 96))
            out = io.BytesIO()
            pixels = im.convert("RGBA")
            pixels.info.clear()
            if path.name in stations:
                station = pixels.copy()
                station.thumbnail((96, 48))
                encoded = io.BytesIO()
                station.save(encoded, "PNG")
                configuration.setdefault("_station_logos", {})[path.name] = (
                    base64.b64encode(encoded.getvalue()).decode("ascii")
                )
                if app not in configuration["catalog"]:
                    continue
            if not icon:
                # A replacement wordmark may have a different background from
                # its old tile. Extend opaque, solid padding into the margins.
                corners = [
                    pixels.getpixel((x, y))
                    for x in (0, pixels.width - 1)
                    for y in (0, pixels.height - 1)
                ]
                if all(c[3] == 255 for c in corners) and all(
                    max(channel) - min(channel) <= 4
                    for channel in zip(*corners, strict=True)
                ):
                    configuration["tile_colors"][app] = (
                        "#" + bytes(corners[0][:3]).hex()
                    )
            pixels.save(out, "PNG")
            target = (
                configuration.setdefault("playback_art", {})
                if icon
                else configuration["artwork"]
            )
            target[app] = base64.b64encode(out.getvalue()).decode("ascii")
    # The neutral installer contains only the admin setup shortcut.
    starter = order == ["apps"]
    configuration["access"] = {
        "default": "household",
        "users": {},
        "roles": {
            "household": {
                "pages": [] if starter else order,
                "areas": [] if starter else ["*"],
                "controls": not starter,
            }
        },
    }
    validate_navigation(configuration, scenes, utilities)
    load_pages(root, configuration, scenes, utilities)
    if starter and any(
        not item.get("admin") for item in configuration["apps"]["items"]
    ):
        starter = False
        configuration["access"]["roles"]["household"].update(
            pages=order, areas=["*"], controls=True
        )
    configuration["discovery"] = not starter
    configuration["starter"] = starter
    limits = {}
    for page in configuration["scenes"].values():
        for entity_id, rule in page["lighting"].items():
            bound = (rule["min"], rule["max"])
            if entity_id in configuration["on_off_only"] and bound != (0, 100):
                raise ValueError(
                    f"Remove brightness limits on binary light {entity_id}"
                )
            if limits.setdefault(entity_id, bound) != bound:
                raise ValueError(f"Conflicting minimum or maximum for {entity_id}")
    configuration["limits"] = limits
    validate_references(configuration)
    configuration["receiver_map"] = receivers.mapping(configuration)
    return configuration
