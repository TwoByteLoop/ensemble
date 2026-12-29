"""Count logical WebSocket messages. Discard frame content after classification."""

import hashlib
import json
import time


class Traffic:
    def __init__(self, page):
        self.totals = {}
        self.connections = 0
        page.on("websocket", self.connected)

    def snapshot(self):
        """Separate the completed window from late messages in the same category."""
        return {name: row.copy() for name, row in self.totals.items()}

    def connected(self, socket):
        self.connections += 1
        requests = {}
        previous = None
        previous_full = None
        started = {}

        def frame(message, side):
            nonlocal previous, previous_full
            if not isinstance(message, str):
                return
            data = json.loads(message)
            batch = isinstance(data, list)
            for item in data if batch else [data]:
                kind = item.get("type", "")
                if kind.startswith("auth"):
                    continue
                key = item.get("id")
                if side == "up":
                    requests[key] = kind
                    if kind == "ensemble/snapshot":
                        started[key] = time.monotonic()
                command = requests.get(key, kind)
                category = {
                    "subscribe_entities": "state",
                    "subscribe_trigger": "state",
                    "ensemble/subscribe": "push",
                    "ensemble/snapshot": "snapshot",
                    "call_service": "service",
                    "ensemble/history": "history",
                    "ensemble/activity": "activity",
                    "unsubscribe_events": "unsubscribe",
                    "history/history_during_period": "history",
                    "recorder/statistics_during_period": "history",
                }.get(command, "other")
                row = self.totals.setdefault(
                    side + "_" + category, {"count": 0, "bytes": 0}
                )
                row["count"] += 1
                text = (
                    json.dumps(item, ensure_ascii=False, separators=(",", ":"))
                    if batch
                    else message
                )
                row["bytes"] += len(text.encode())
                if side == "down" and item.get("type") == "result":
                    if not item.get("success"):
                        row["failed"] = row.get("failed", 0) + 1
                    elif category == "snapshot":
                        fingerprint = hashlib.sha256(
                            json.dumps(item["result"], separators=(",", ":")).encode()
                        ).digest()
                        row["same"] = row.get("same", 0) + int(previous == fingerprint)
                        previous = fingerprint
                        # Preserve the original all-reply count, including repeated
                        # acknowledgements. Also measure full transfers separately.
                        if item["result"] == {"unchanged": True}:
                            row["ack"] = row.get("ack", 0) + 1
                        else:
                            row["full"] = row.get("full", 0) + 1
                            row["same_full"] = row.get("same_full", 0) + int(
                                previous_full == fingerprint
                            )
                            previous_full = fingerprint
                        if key in started:
                            elapsed = (time.monotonic() - started[key]) * 1000
                            row["reply_ms"] = row.get("reply_ms", 0) + elapsed
                    started.pop(key, None)
                    if (
                        not command.startswith("subscribe")
                        and command != "ensemble/subscribe"
                    ):
                        requests.pop(key, None)

        socket.on("framesent", lambda message: frame(message, "up"))
        socket.on("framereceived", lambda message: frame(message, "down"))
