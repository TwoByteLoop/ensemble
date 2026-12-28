"""Assert observable outcomes, including cases where doing less work could hide a bug."""

import time

from common import ROLES, distribution, request


def count(item, category):
    return item["traffic"].get(category, {}).get("count", 0)


def checkpoint(lab, name):
    for role, client in zip(ROLES, lab.clients):
        lab.results[name]["clients"][role]["memory"] = client.memory()


def resume(lab, cycles):
    for i in range(cycles):
        for client in lab.clients:
            client.visible(False)
        request("title", 1, 0, 700 + i)
        for client in lab.clients:
            client.visible(True)
            client.until(
                f"card.$('.playing')?.textContent.includes('Episode {700 + i}')"
            )
    return cycles


def reconnect(lab, cycles):
    # A replacement HA card loses the temporary measurement wrappers. Reattach only
    # after a fresh socket appears and verify a new state on both clients each time.
    delays = []
    for i in range(cycles):
        client = lab.clients[i % 2]
        before = client.traffic.connections
        start = time.monotonic()
        client.card.evaluate("card=>card.h.connection.socket.close()")
        request("title", 1, 0, 900 + i)
        while client.traffic.connections == before:
            if time.monotonic() - start > 35:
                raise AssertionError("Missing replacement socket")
            lab.wait(200)
        for session in lab.clients:
            session.until(
                f"card.d && card.unsub && card.$('.playing')?.textContent.includes('Episode {900 + i}')"
            )
        lab.wait(500)
        client.attach()
        delays.append((time.monotonic() - start) * 1000)
        assert request("subscriptions") == 2
    return delays


def scenarios(lab, worker):
    admin, viewer = lab.clients
    cycles = 20 if worker == "recovery" else 2
    lab.measure("initial", lambda: 0)
    checkpoint(lab, "initial")
    if worker != "recovery":
        lab.stream("unrelated", "unrelated", 10, 0.12)
        for item in lab.stream("position", "position", 30, 0.12):
            assert count(item, "up_snapshot") == 0
            assert item["render"]["scenes"] <= 30
        for client in lab.clients:
            client.card.evaluate("async card=>{await card.act('pick:'+card.page)}")
        for item in lab.stream("picker", "position", 30, 0.12, 30):
            assert count(item, "up_snapshot") == 0
            assert item["render"]["sheets"] <= 30
        for client in lab.clients:
            client.card.evaluate("card=>card.hide()")
        lab.wait(550)
        for item in lab.stream("churn", "churn", 30, 0.12):
            assert count(item, "up_snapshot") <= 30
        if worker == "area":
            assets = request("art", True)
            for client in lab.clients:
                client.until(
                    f"Object.keys(card.d.playbackArt || {{}}).length==={assets} && card.$('.playing .media-icon image')"
                )
            lab.stream("art", "churn", 30, 0.12, 30)
            request("art", False)
            for client in lab.clients:
                client.until(
                    "!Object.keys(card.d.playbackArt || {}).length && !card.$('.playing .media-icon image')"
                )
        # The last odd event changes the catalog. Waiting for silence alone would
        # leave the first half of this stream stale, so check progress halfway too.
        for name, start in [("choices", 0), ("continued", 15)]:
            replies = lab.stream(name, "choices", 15, 0.12, start, settle=1000)
            for client, item in zip(lab.clients, replies):
                client.until(
                    f"card.$('.playing')?.textContent.includes('Episode {start + 14}')"
                )
                assert count(item, "down_snapshot") > 0
                client.until(
                    "card.d.pages[card.d.home].av.supported.length"
                    + ("===1" if start else ">1")
                )
        request("reset")
        for client in lab.clients:
            client.until("card.$('.playing')?.textContent.includes('Episode start')")
        lab.wait(900)

        def toggle():
            admin.card.evaluate(
                "async card=>{await card.act('light:'+card.page+':toggle')}"
            )
            return 1

        first, second = lab.measure("single_action", toggle, settle=1600)
        assert count(first, "up_service") == count(first, "down_service") == 1
        assert not first["traffic"]["down_service"].get("failed") and not count(
            second, "up_service"
        )
        if worker == "area":
            assert lab.results["single_action"]["server"]["targets"] == 1
        for grant in [True, False]:
            assert request("role", grant) is grant
            viewer.until("card.d.admin" if grant else "!card.d.admin && !card.d.issues")
            admin.until("card.d.admin")
        for client in lab.clients:
            client.visible(False)
        lab.stream("hidden", "churn", 30, 0.12)
        for client in lab.clients:
            client.visible(True)
        lab.wait(900)
    lab.measure("resume", lambda: resume(lab, cycles))
    checkpoint(lab, "resume")
    delays = []

    def drop():
        delays.extend(reconnect(lab, cycles))
        return cycles

    items = lab.measure("reconnect", drop)
    lab.results["reconnect"]["recovery_ms"] = distribution(delays)
    for item in items:
        # Render counters belong to the old card. The page-level socket counters survive.
        item.pop("render")
        assert count(item, "up_service") == 0
        assert count(item, "down_snapshot") >= cycles // 2
    checkpoint(lab, "reconnect")
