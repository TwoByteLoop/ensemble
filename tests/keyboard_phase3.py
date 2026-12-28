"""Exercise Remote keyboard focus and safe failures in a local phone preview."""

import sys
from pathlib import Path

from browser_helpers import PREVIEW, launch, make, sync_playwright


def check(browser, path):
    """Exercise automatic focus, manual entry and cancellation in the Remote sheet."""
    events = []
    page = make(browser, path, 412, 808)
    page.on("pageerror", lambda e: events.append(str(e)))
    js = page.evaluate
    js("""async () => {
        const av = d.pages[d.home].av;
        // This test supplies all focus events, including sustained focus after
        // Send. The separate tap-through test covers the simulated focus loss.
        fixture.simulateKeyboard = false;
        const sensor = av.appleKeyboardFocus || "binary_sensor.demo_renamed_field";
        av.appleKeyboardFocus = sensor;
        if (!d.watch.includes(sensor)) d.watch.push(sensor);
        states[sensor] = {state: "off", attributes: {}};
        await ui.sync();
        window.field = (state, restored = false) => {
            states[sensor] = {state, attributes: {restored}};
            ui.paint();
        };
        window.sheet = () => ui.stack.at(-1)?.[0] || "";
        window.input = () => ui.$("#keys");
        window.send = () => ui.$('#sheet [data-a^="send:"]');
        window.manual = () => ui.$('#sheet [data-a^="keyboard:"]').click();
        window.openRemote = () => ui.open(["remote", d.home]);
        window.attempts = [];
        // Exercise both the dashboard transport and the offline preview.
        // Only the local mock handles these requests.
        const request = mock.callWS.bind(mock);
        mock.callWS = async msg => {
            if (msg.type === "call_service" && msg.domain === "ensemble" &&
                msg.service === "remote" && msg.service_data.command === "keyboard") {
                attempts.push(msg.service_data.player);
                throw Error(msg.service_data.text);
            }
            return request(msg);
        };
        const service = mock.callService.bind(mock);
        mock.callService = async (domain, action, data) => {
            if (data.command === "keyboard") attempts.push(data.player);
            return service(domain, action, data);
        };
    }""")
    assert js("() => ui.media(d.home).dest === 'apple'")
    assert js("() => { field('on'); return !sheet() }")
    assert js("""async () => {
        await ui.open(["sources", d.home]);
        field("off");
        field("on");
        return sheet() === "sources";
    }""")
    assert js("""async () => {
        ui.hide();
        field("on", true);
        await openRemote();
        return sheet() === "remote" && !input();
    }""")
    # A real field focus opens and focuses exactly once per acquisition.
    assert js("""() => {
        field("on");
        return sheet() === "keyboard" && ui.shadowRoot.activeElement === input() &&
            input().autocomplete === "off" && !send().disabled && !attempts.length;
    }""")
    js("() => ui.act('back')")
    assert js("() => { ui.paint(); field('on'); return sheet() === 'remote' }")
    assert js("() => { field('off'); field('on'); return !!input() }")
    assert js("() => { field('off'); return sheet() === 'remote' && !input() }")
    js("() => field('on')")
    page.locator("#keys").fill("private sample query")
    assert js("""() => {
        input().blur();
        field("off");
        ui.paint();
        send().click();
        return send().disabled && !attempts.length && input().value === "private sample query";
    }""")
    js(
        "() => { field('on'); ui.options.preview = false; send().click(); send().click() }"
    )
    page.wait_for_function(
        "() => ui.$('#keyboardStatus')?.textContent.includes('try again')"
    )
    assert js("""() => {
        const text = input().value;
        return attempts.length === 1 && text === "private sample query" &&
            !send().disabled && !input().readOnly && ui.$("#toast").hidden &&
            !ui.shadowRoot.textContent.includes(text) &&
            !JSON.stringify([historyRows, localStorage, sessionStorage]).includes(text);
    }""")
    js("() => { ui.options.preview = true }")
    page.keyboard.press("Enter")
    page.wait_for_function("() => sheet() === 'remote'")
    assert js("""() => {
        field("on");
        return !input() && attempts.join() === "apple,apple" &&
            !JSON.stringify(historyRows).includes("private sample query");
    }""")
    # A service disappearing, permission revocation, and a change of source
    # all close the draft. No text should be redirected to the next player.
    assert js("""() => {
        field("off");
        field("on");
        const old = input();
        old.value = "discard";
        mock.services = {remote: {send_command: {}}};
        ui.paint();
        return !input() && !old.value && ui.$('#sheet [data-a^="keyboard:"]').disabled;
    }""")
    assert js("""async () => {
        delete mock.services;
        field("off");
        field("on");
        const av = d.pages[d.home].av;
        const old = input();
        old.value = "discard";
        d.watch = d.watch.filter(id => id !== av.appleKeyboardFocus);
        delete av.appleKeyboardFocus;
        await ui.sync();
        ui.paint();
        return !input() && !old.value && attempts.length === 2;
    }""")
    assert js("""() => {
        manual();
        const old = input();
        old.value = "discard";
        const av = d.pages[d.home].av;
        states[av.tv].attributes.source = av.ports.google;
        states[av.google].state = "playing";
        ui.paint();
        return ui.media(d.home).dest === "google" && !input() && !old.value;
    }""")
    assert js("""() => {
        field("on");
        if (sheet() !== "remote") return false;
        manual();
        return input() && !input().value && ui.shadowRoot.activeElement === input() &&
            !send().disabled && ui.$("#keyboardStatus").textContent.includes("Google TV");
    }""")
    page.locator("#keys").fill("second search")
    page.keyboard.press("Enter")
    page.wait_for_function("() => sheet() === 'remote'")
    assert js("() => attempts.join() === 'apple,apple,google'")
    assert not events, events
    page.close()
    print(
        "PASS Remote keyboard focus, dismissal, manual entry, privacy, retry and revocation"
    )


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = launch(playwright)
        for name in sys.argv[1:] or [PREVIEW]:
            check(browser, Path(name).resolve())
        browser.close()
