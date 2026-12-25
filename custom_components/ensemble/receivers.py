"""Opt-in incoming media routing. Never infer a phone session from playback alone."""

from .registry import require


def mapping(config) -> dict[str, tuple[str, str, frozenset[str]]]:
    """Index each configured incoming signal by its single owning scene."""
    result = {}
    for room, s in config["scenes"].items():
        av = s.get("av", {})
        for action, key in (("cast", "cast"), ("airplay", "apple")):
            signal = av.get(action + "Signal")
            ids = av.get("receiverApps", {}).get(action, [])
            if not (ids or signal):
                continue
            if signal and ids:
                raise ValueError(
                    "Choose a binary signal or receiver app IDs for each protocol"
                )
            eid = signal or av[key]
            if eid in result:
                raise ValueError("Duplicate incoming receiver sensor")
            result[eid] = (room, action, frozenset(ids))
    return result


def matches(state, ids: frozenset[str]) -> bool:
    """Require an explicit binary signal or a playing receiver with an exact app ID."""
    if not state or state.attributes.get("restored"):
        return False
    if not ids:
        return state.state == "on"
    return state.state == "playing" and state.attributes.get("app_id") in ids


def eligible(state) -> bool:
    """Ignore restored or uncertain startup states when arming detection."""
    return (
        state
        and state.state in ("off", "standby", "idle", "on")
        and not state.attributes.get("restored")
    )


def edge(before, after, ids: frozenset[str], buffered: bool = False) -> bool:
    """Detect a new session and account for intermediate buffering."""
    if not before or before.attributes.get("restored") or not matches(after, ids):
        return False
    if not ids:
        return before.state == "off"
    # A resumed session, a startup restore and a track change are not requests.
    return eligible(before) or (buffered and before.state == "buffering")


def check(run) -> None:
    # Recheck the originating signal after wake or an asynchronous wait.
    """Stop a delayed incoming action if its original receiver is no longer active."""
    if run.signal:
        eid, ids = run.signal
        require(
            run.access.read(eid) and matches(run.hass.states.get(eid), ids),
            "Receiver session has ended",
        )
