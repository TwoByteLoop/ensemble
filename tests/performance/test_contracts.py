"""Fast standard-library checks for the measurement code and the fixed public baseline."""

import json
import math
import unittest

from common import distribution, public_only
from report import CARD, HISTORY, REVISION, compare, load
from traffic import Traffic


class Socket:
    """Emit synthetic protocol events without launching a browser."""

    def __init__(self):
        self.handlers = {}

    def on(self, name, handler):
        self.handlers[name] = handler

    def send(self, *frames):
        self.handlers["framesent"](json.dumps(list(frames)))

    def receive(self, *frames):
        self.handlers["framereceived"](json.dumps(list(frames)))


class Contracts(unittest.TestCase):
    def test_baseline(self):
        baseline = load(HISTORY)
        self.assertEqual(baseline["card_sha256"], CARD)
        self.assertEqual(baseline["revision"], REVISION)
        self.assertEqual(baseline["version"], "0.12.1")
        self.assertEqual(baseline["protocol"], 1)
        values = baseline["metrics"]
        self.assertEqual(len(values), 17)
        self.assertTrue(
            all(type(v) in (float, int) and math.isfinite(v) for v in values.values())
        )
        self.assertEqual(values["area light commands"], 1)
        self.assertEqual(
            set(baseline),
            {"version", "revision", "card_sha256", "protocol", "metrics", "chromium"},
        )

    def test_timing_is_advisory(self):
        self.assertEqual(distribution([]), {"n": 0})
        data = distribution([4, 3, 1, 2])
        self.assertEqual((data["median"], data["p95"], data["iqr"]), (2.5, 3.85, 1.5))
        self.assertIn("Review timing", compare({"tap ms": 80}, {"tap ms": 25})[0])
        self.assertNotIn("Review", compare({"tap ms": 27}, {"tap ms": 25})[0])
        with self.assertRaises(ValueError):
            compare({"tap ms": 80}, {"frame ms": 25})

    def test_count_acknowledgements_and_full_transfers(self):
        page, socket = Socket(), Socket()
        traffic = Traffic(page)
        page.handlers["websocket"](socket)
        a, b = {"apps": 1}, {"apps": 2}
        ack = {"unchanged": True}
        for number, payload in enumerate([a, ack, ack, b, b], 1):
            socket.send({"type": "ensemble/snapshot", "id": number})
            socket.receive(
                {"id": number, "type": "result", "success": True, "result": payload}
            )
        totals = traffic.snapshot()["down_snapshot"]
        self.assertEqual((totals["count"], totals["same"]), (5, 2))
        self.assertEqual(
            (totals["full"], totals["same_full"], totals["ack"]), (3, 1, 2)
        )
        self.assertGreater(totals["bytes"], 0)
        self.assertGreaterEqual(totals["reply_ms"], 0)

    def test_batch_order_and_sample_isolation(self):
        page = Socket()
        traffic = Traffic(page)
        socket = Socket()
        page.handlers["websocket"](socket)
        socket.send(
            {"type": "auth", "value": "discard"},
            {"type": "ensemble/snapshot", "id": 1},
            {"type": "call_service", "id": 2},
        )
        reply = {"type": "result", "success": True, "result": {"v": 1}, "id": 1}
        socket.receive({**reply, "id": 2}, reply)
        first = traffic.snapshot()
        socket.send({"type": "ensemble/snapshot", "id": 3})
        socket.receive({**reply, "id": 3})
        self.assertEqual(first["down_snapshot"]["count"], 1)
        self.assertEqual(traffic.totals["down_snapshot"]["same"], 1)
        self.assertEqual(first["down_service"]["count"], 1)
        self.assertNotIn("up_other", first)
        self.assertNotIn("discard", json.dumps(first))

        # The first result on a replacement connection has no previous response.
        replacement = Socket()
        page.handlers["websocket"](replacement)
        replacement.send({"type": "ensemble/snapshot", "id": 1})
        replacement.receive(reply)
        self.assertEqual(traffic.totals["down_snapshot"]["same"], 1)
        replacement.send({"type": "ensemble/snapshot", "id": 4})
        replacement.receive({"type": "result", "id": 4, "success": False})
        self.assertEqual(traffic.totals["down_snapshot"]["failed"], 1)


if __name__ == "__main__":
    public_only()
    unittest.main()
