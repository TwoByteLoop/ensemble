"""Short-lived admin traces. Never record raw service arguments, text or URLs."""

import asyncio
from datetime import UTC, datetime
from time import monotonic
from typing import Self

from homeassistant.exceptions import HomeAssistantError

from .registry import require


class Run:
    """Track a single action and its HA context until success, cancellation or error."""

    def __init__(
        self, rt, access, context, room: str, action: str, item, *, transient=False
    ) -> None:
        """Start timing the operation without recording the raw action payload."""
        self.rt, self.access, self.ctx = rt, access, context
        self.room = room
        self.hass = rt.hass
        self.t0 = monotonic()
        self.data = {
            "room": room,
            "action": action,
            "item": item,
            "context": context.id,
            "start": datetime.now(UTC).isoformat(),
            "ms": 0,
            "outcome": "running",
            "steps": [],
        }
        self.transient = transient
        self.signal = None
        self.stale = False

    def log(self, step, expected="", observed="") -> None:
        """Record elapsed milliseconds with only caller-selected, non-sensitive details."""
        self.data["steps"].append(
            {
                "step": step,
                "ms": round((monotonic() - self.t0) * 1000),
                "expected": expected,
                "observed": observed,
            }
        )

    def __enter__(self) -> Self:
        """Keep previews in the profile guard without filling up the activity log."""
        self.rt.running.add(self)
        if not self.transient:
            self.rt.history.appendleft(self.data)
            self.rt.changed()
        return self

    def __exit__(self, typ, error, tb) -> None:
        """Record a bounded outcome and release this run even on cancellation."""
        result = "success"
        if error is not None:
            result = (
                "cancelled"
                if self.stale or isinstance(error, asyncio.CancelledError)
                else "timeout"
                if isinstance(error, TimeoutError)
                else "failure"
            )
            self.log(
                str(error)[:180]
                if isinstance(error, (TimeoutError, HomeAssistantError))
                and not self.stale
                else result
            )
        self.data.update(ms=round((monotonic() - self.t0) * 1000), outcome=result)
        self.rt.running.discard(self)
        if self.transient and error is not None:
            self.rt.history.appendleft(self.data)
        if not self.transient or error is not None:
            self.rt.changed()

    def check(self) -> None:
        """Abort promptly if a newer action or an unload superseded this run."""
        require(not self.stale and not self.rt.closed, "Superseded or unloaded")

    def read(self, eid: str | None, attr=None):
        """Check read permission even when a value is used only for feedback."""
        if not eid:
            return None if attr else "unknown"
        require(self.access.read(eid))
        s = self.hass.states.get(eid)
        return (
            (s.attributes.get(attr) if s else None)
            if attr
            else s.state
            if s
            else "unknown"
        )

    async def send(self, eid: str, action: str, **args) -> None:
        """Issue a bounded service call in the original user context."""
        self.check()
        require(self.access.control(eid))
        domain, name = action.split(".")
        self.log(f"{action} · {eid}")
        try:
            async with asyncio.timeout(15):
                await self.hass.services.async_call(
                    domain,
                    name,
                    {"entity_id": eid, **args},
                    blocking=True,
                    context=self.ctx,
                )
        except TimeoutError as ex:
            raise TimeoutError(f"{action} timed out") from ex
        except Exception as ex:
            raise HomeAssistantError(f"{action} failed · {type(ex).__name__}") from ex
        self.check()

    async def wait(self, title: str, check, expected, observed, seconds: float) -> None:
        """Poll for hardware feedback with a monotonic deadline and cancellation checks."""
        end = monotonic() + seconds
        while True:
            self.check()
            if check():
                self.log(title, expected, observed())
                return
            if monotonic() >= end:
                self.log(title, expected, observed())
                raise TimeoutError(title + " timed out")
            await asyncio.sleep(0.2)
