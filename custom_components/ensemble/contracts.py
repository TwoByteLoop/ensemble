"""Internal payload contracts. Only the explicit websocket projection leaves HA."""

from typing import Any, NotRequired, TypedDict


# TypedDict describes the keys readers can expect in a Python dictionary. The actual checks on
# the files run in schema.py. A total=False declaration allows missing keys.
class Scene(TypedDict, total=False):
    """A normalized page. Utility pages may omit all device-specific attributes."""

    title: str
    area: str
    background: str
    lighting: dict[str, dict[str, Any]]
    av: dict[str, Any]
    nearby: list[str]


class Profile(TypedDict):
    """Required cross-module keys created by schema.load, never a raw upload."""

    access: dict[str, Any]
    navigation: dict[str, Any]
    scenes: dict[str, Scene]
    rooms: dict[str, Any]
    apps: dict[str, Any]
    security: dict[str, Any]
    receiver_map: dict[str, tuple[str, str, frozenset[str]]]
    appearance: dict[str, Any]
    catalog: dict[str, Any]
    label: str
    weather: str | None
    weather_location: NotRequired[str]
    ownership: dict[str, str]
    artwork: dict[str, str]
    playback_art: NotRequired[dict[str, str]]
    tile_colors: dict[str, str]
    player_paths: dict[str, str]


class Device(TypedDict, total=False):
    """Registry attributes. Control permission is evaluated for each caller."""

    kind: str
    area: str
    name: str
    original_name: str
    floor: str
    control: bool
    on_off_only: bool


class Snapshot(TypedDict, total=False):
    """Common client fields. Optional administrative fields depend on the caller."""

    weather: str | None
    weatherLocation: str
    weatherArea: str
    version: str
    revision: str
    resumeMinutes: int
    pages: dict[str, dict[str, Any]]
    order: list[str]
    devices: dict[str, Device]
    controls: bool
    admin: bool
    watch: list[str]
    events: dict[str, dict[str, Any]]
    catalog: dict[str, Any]
    playerPaths: dict[str, str]
    artwork: dict[str, str]
    playbackArt: dict[str, str]
    tileColors: dict[str, str]
    history_limit: int
