"""Capture failures and network activity from the very first preview request."""

from browser_helpers import ROOT, launch, make, save, sync_playwright

with sync_playwright() as t:
    b = launch(t)
    errors = []
    network = []

    def observe(page):
        """Watch the entire run for script errors and unexpected network traffic."""
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.on("websocket", lambda socket: network.append(socket.url))
        page.on(
            "request",
            lambda request: (
                network.append(request.url)
                if request.url.startswith(("http:", "https:", "ws:", "wss:"))
                else None
            ),
        )
        # Even an accidental URL in the demo may never reach the network.
        page.route("http://**/*", lambda route: route.abort())
        page.route("https://**/*", lambda route: route.abort())

    p = make(b, observe=observe)
    result = p.evaluate(
        (ROOT / "test_interaction_cases.js").read_text(encoding="utf-8")
    )
    result.update(exceptions=errors, network=network)
    save("behavior.json", result)
    print(len(result["groups"]), "checks", result["errors"], errors, network)
    assert not (result["errors"] or errors or network)
    b.close()
