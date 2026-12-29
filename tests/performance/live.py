"""Measure two independent HA client sessions. Standard output is a private control pipe."""

import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

from common import HERE, ROLES, distribution, public_only, request, save
from playwright.sync_api import sync_playwright
from traffic import Traffic


class Client:
    def __init__(self, browser, session):
        self.page = browser.new_page(
            viewport={"width": 390, "height": 844},
            is_mobile=True,
            has_touch=True,
            timezone_id="UTC",
        )
        self.page.set_default_timeout(15000)
        self.traffic = Traffic(self.page)
        self.base = session["hassUrl"]
        assert urlsplit(self.base).hostname == "127.0.0.1"
        self.page.add_init_script(
            "localStorage.setItem('hassTokens',"
            + json.dumps(json.dumps(session))
            + ");"
        )
        self.page.goto(
            self.base + "/dashboard-ensemble/home", wait_until="domcontentloaded"
        )
        self.card = self.page.locator("ensemble-card").first
        first = self.card.locator(".quick.light .big").first
        confirm = self.page.get_by_role("button", name="Confirm", exact=True).last
        first.or_(confirm).first.wait_for(timeout=45000)
        if confirm.is_visible():
            confirm.click()
        first.wait_for()
        self.attach()
        self.cdp = self.page.context.new_cdp_session(self.page)

    def attach(self):
        self.card.evaluate((HERE / "observe.js").read_text(encoding="utf-8"))
        self.until("card.d && card.unsub && !card.busy")

    def until(self, condition):
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            if self.card.evaluate("card=>!!(" + condition + ")"):
                return
            self.page.wait_for_timeout(100)
        raise AssertionError("Card did not settle: " + condition)

    def visible(self, shown):
        self.page.evaluate(
            """shown=>{
          if (shown) delete document.hidden;
          else Object.defineProperty(document,'hidden',{configurable:true,value:true});
          document.dispatchEvent(new Event("visibilitychange"));
        }""",
            shown,
        )

    def memory(self):
        self.cdp.send("HeapProfiler.collectGarbage")
        focus = self.cdp.send(
            "Runtime.evaluate",
            {
                "includeCommandLineAPI": True,
                "returnByValue": True,
                "expression": """(() => {
                    const listeners = getEventListeners(window);
                    return {focus: (listeners.focus || []).length,
                            keydown: (listeners.keydown || []).length};
                })()""",
            },
        )["result"]["value"]
        return {
            "window": focus,
            **self.cdp.send("Memory.getDOMCounters"),
            "heap_bytes": self.cdp.send("Runtime.getHeapUsage")["usedSize"],
        }

    def read(self):
        counts = self.card.evaluate("card=>card.benchmark.read()")
        return self.summarize(counts)

    @staticmethod
    def summarize(counts):
        for field in ("paintMs", "sheetMs", "prepareMs"):
            counts[field] = distribution(counts[field])
        return counts


class Lab:
    def __init__(self, browser):
        self.clients = [Client(browser, session) for session in json.loads(input())]
        self.admin, self.viewer = self.clients
        self.wait = self.admin.page.wait_for_timeout
        self.results = {}
        self.wait(1300)
        self.admin.until("card.d.admin")
        self.viewer.until("!card.d.admin")
        assert request("collect")["subscriptions"] == 2

    def measure(self, name, action, *, settle=1200, closed=False):
        print("Measuring", name, file=sys.stderr, flush=True)
        self.wait(250)
        request("collect")
        for client in self.clients:
            if not closed:
                client.card.evaluate("card=>card.benchmark.start()")
            client.traffic.totals = {}
        start = time.monotonic()
        events = action()
        self.wait(settle)
        elapsed = time.monotonic() - start
        clients = {}
        for role, client in zip(ROLES, self.clients):
            clients[role] = {
                "traffic": client.traffic.snapshot(),
                "render": {} if closed else client.read(),
            }
        server = request("collect")
        assert server["subscriptions"] == (0 if closed else 2), name
        self.results[name] = {
            "elapsed_s": round(elapsed, 3),
            "events": events,
            "clients": clients,
            "server": server,
        }
        return list(clients.values())

    def stream(self, name, op, count, period, offset=0, **settings):
        def inject():
            # Pump Playwright while HA emits data. Waiting on stdin on this same
            # thread would defer WebSocket events for up to ten minutes.
            with ThreadPoolExecutor(max_workers=1) as pipe:
                response = pipe.submit(request, op, count, period, offset)
                while not response.done():
                    self.wait(50)
                return response.result()

        items = self.measure(name, inject, **settings)
        for client, item in zip(self.clients, items):
            if settings.get("closed"):
                assert not item["traffic"].get("down_push")
                assert not item["traffic"].get("up_snapshot")
            elif op == "unrelated":
                assert item["render"]["queued"] == 0
                assert "up_snapshot" not in item["traffic"]
            elif op != "idle":
                client.until(
                    f"card.h.states[card.d.pages[card.d.home].av.apple].attributes.media_position==={offset + count - 1}"
                )
                assert item["render"]["assignments"] > 0
                if op == "position":
                    assert item["render"]["scenes"] <= count
                if op == "churn":
                    assert (
                        item["traffic"].get("up_snapshot", {}).get("count", 0) <= count
                    )
            if op != "idle":
                assert item["traffic"].get("down_state", {}).get("count", 0) > 0
            assert not item["traffic"].get("up_service")
            assert not item["traffic"].get("down_snapshot", {}).get("failed")
        return items

    def sustained(self, worker):
        if worker == "watch":
            self.stream("playback", "position", 300, 1)
            self.viewer.card.evaluate(
                "async card=>{await card.act('remote:'+card.page)}"
            )
            self.viewer.until("card.$('.pad')")
            self.stream("remote", "position", 300, 1, 300)
            self.viewer.until("card.$('.pad')")
        elif worker == "hidden":
            self.background()
        elif worker == "stress":
            idle = self.stream("idle", "idle", 300, 0)
            for item in idle:
                # Allow the periodic freshness read after four minutes.
                assert item["traffic"].get("up_snapshot", {}).get("count", 0) <= 1
            self.stream("burst", "churn", 1000, 0.12)
            self.stream("two_clients", "title", 300, 1)
            for client in self.clients:
                client.until("card.$('.playing')?.textContent.includes('Episode 299')")
        else:
            raise ValueError(worker)

    def background(self):
        # The pinned HA frontend detaches the panel and suspends its socket after
        # five minutes. Keep just the counter objects, never a handle to the card.
        print("Measuring background", file=sys.stderr, flush=True)
        request("collect")
        handles = []
        for client in self.clients:
            handles.append(
                client.card.evaluate_handle(
                    "card=>{card.benchmark.start(); return card.benchmark.read()}"
                )
            )
            client.traffic.totals = {}
            client.visible(False)
        start = time.monotonic()
        with ThreadPoolExecutor(max_workers=1) as pipe:
            response = pipe.submit(request, "position", 600, 1, 0)
            while not response.done():
                self.wait(100)
            events = response.result()
        elapsed = time.monotonic() - start
        server = request("collect")
        assert server["subscriptions"] == 0, "Suspended HA still subscribed"
        clients = {}
        for role, client, handle in zip(ROLES, self.clients, handles):
            assert client.card.count() == 0
            traffic = client.traffic.snapshot()
            assert traffic.get("down_state", {}).get("count", 0) > 0
            assert "up_service" not in traffic
            assert not traffic.get("down_snapshot", {}).get("failed")
            clients[role] = {
                "traffic": traffic,
                "render": client.summarize(handle.json_value()),
            }
            handle.dispose()
        self.results["background"] = {
            "events": events,
            "elapsed_s": round(elapsed, 3),
            "server": server,
            "clients": clients,
        }
        request("title", 1, 0, 601)
        for client in self.clients:
            client.traffic.totals = {}
            client.visible(True)
        for client in self.clients:
            client.until(
                "card.d && card.unsub && card.$('.playing')?.textContent.includes('Episode 601')"
            )
            client.attach()
        self.wait(1200)
        assert request("subscriptions") == 2
        for role, client in zip(ROLES, self.clients):
            assert "up_service" not in client.traffic.totals
            clients[role]["resume_traffic"] = client.traffic.snapshot()

    def finish(self):
        for client in self.clients:
            client.page.goto(
                client.base + "/profile/general", wait_until="domcontentloaded"
            )
        self.wait(2500)
        self.stream("closed", "churn", 8, 0.12, closed=True)


def main():
    public_only()
    worker = sys.argv[1]
    with sync_playwright() as pw:
        options = (
            {"executable_path": os.environ["CHROMIUM_PATH"]}
            if os.getenv("CHROMIUM_PATH")
            else {}
        )
        browser = pw.chromium.launch(**options)
        try:
            lab = Lab(browser)
            if worker == "catalog":
                from catalog import exercise

                exercise(lab)
            elif worker in ("indexed", "area", "recovery"):
                from checks import scenarios

                scenarios(lab, worker)
            else:
                lab.sustained(worker)
            lab.finish()
            save(worker + ".json", lab.results)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
