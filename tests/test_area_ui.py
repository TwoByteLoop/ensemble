"""Inspect the v3 card inside a disposable signed-in HA frontend for two accounts."""

import json
import sys

from browser_helpers import launch, sync_playwright

with sync_playwright() as p:
    browser = launch(p)
    for admin, token in zip((True, False), json.load(sys.stdin), strict=True):
        # A new page gives this account its own copy of the dashboard and a fresh set of event
        # listeners.
        tab = browser.new_page(
            viewport={"width": 390, "height": 844},
            has_touch=True,
            is_mobile=True,
            reduced_motion="reduce",
        )
        errors = []
        tab.on("pageerror", lambda exc, errors=errors: errors.append(str(exc)))
        tab.add_init_script(
            "localStorage.setItem('hassTokens'," + json.dumps(json.dumps(token)) + ");"
        )
        tab.goto("http://127.0.0.1:18223/dashboard-ensemble/home")
        card = tab.locator("ensemble-card").first
        first = card.locator('[data-a="lights:mainstay"]').first
        confirm = tab.get_by_role("button", name="Confirm", exact=True).last
        first.or_(confirm).first.wait_for(timeout=30000)
        if confirm.is_visible():
            confirm.click()
        first.wait_for()
        card.locator("#head").first.click(trial=True)

        def inspect(expression, card=card):
            """Evaluate an assertion on the card inside the signed-in dashboard."""
            return card.evaluate("ui=>" + expression)

        assert inspect("ui.d.admin") is admin
        assert inspect("ui.d.discovery")
        activity = inspect("ui.h.callWS({type:'ensemble/activity'})")
        contact = inspect("ui.d.pages.security.groups.windows[0]")
        history = [e["state"] for e in activity["rows"] if e["id"] == contact]
        assert history[:3] == ["off", "off", "on"], history
        assert inspect("Object.values(ui.d.devices).some(x=>x.original_name)") is admin
        print(
            "PASS authenticated Recorder history, gaps and original label permissions"
        )
        for key in inspect("ui.d.order"):
            inspect("ui.go(" + json.dumps(key) + ")")
            assert inspect("ui.$('h1').textContent===ui.d.pages[ui.page].title")
        inspect("ui.go('mainstay')")
        card.locator(".playing").first.tap()
        card.locator(".pad").wait_for()
        assert card.locator(".remoteBtns button").count() == 4
        inspect("ui.act('pick:mainstay')")
        assert card.locator(".stream button").count() == 11
        inspect("ui.go('apps')")
        assert (card.locator(".backstage").count() == 1) is admin
        assert inspect("ui.d.pages.apps.items.some(i=>i.sheet==='setup')") is admin
        assert inspect("ui.d.pages.apps.items.some(i=>i.path==='/lovelace')") is admin
        inspect("ui.act('atmosphere')")
        card.locator("[data-a='climateRoom:kitchen']").first.tap()
        assert inspect("ui.stack.at(-1)[0]") == "climateRoom"
        inspect("ui.hide()")
        inspect("ui.act('calendar')")
        if inspect("ui.d.pages.apps.calendar.entities.length"):
            # The calendar is a separate HA element. Wait for the browser to attach it before
            # checking its contents.
            card.locator("hui-calendar-card").wait_for(state="attached", timeout=10000)
        else:
            assert "calendar" in inspect("ui.$('.body').textContent.toLowerCase()")
        inspect("ui.hide()")
        inspect("ui.act('weather')")
        assert inspect("ui.$('.wx-location').textContent==='Home'")
        card.locator("button.wx-location").press("Shift+F10")
        assert inspect("""!!ui.$('[data-a="place:source"]')""") is admin
        if admin:
            card.locator('[data-a="place:source"]').click()
            card.locator('input[maxlength="80"]').fill("Lakeshore")
            inspect("ui.act('studio:review')")
            assert inspect(
                "!!ui.studio.review?.token && ui.studio.payload.weather_only"
            ), inspect("ui.studio.error")
            assert inspect("ui.d.weatherLocation===''")
            print("PASS authenticated weather-only review leaves profile unchanged")
        inspect("ui.hide()")
        if admin:
            inspect("ui.act('setup')")
            assert "Reload configuration" in inspect("ui.$('.body').textContent")
            inspect("ui.act('studio:open')")
            assert inspect(
                "ui.stack.at(-1)[0]==='studio' && ui.studio.order.length===4"
            )
            assert inspect("""!!ui.$('[data-a="rehearsal:open"]')""")
            inspect("ui.act('rehearsal:open')")
            inspect("ui.act('rehearsal:current')")
            assert inspect("ui.stack.at(-1).pilot.data?.saved.length") == 4
            inspect("ui.act('rehearsal:exit')")
            inspect("ui.act('rehearsal:open')")
            inspect("ui.act('rehearsal:fresh')")
            assert inspect(
                "ui.stack.at(-1).pilot.data?.rooms.some(r=>r.controls.length)"
            )
            assert inspect("ui.stack.at(-1).pilot.data.saved.length===0")
            inspect("ui.act('rehearsal:exit')")
            assert inspect(
                "ui.studio.order.length===4 && ui.stack.at(-1)[0]==='studio'"
            )
            print(
                "PASS authenticated fresh and current Rehearsal, preserved Studio draft"
            )
            inspect("ui.act('studio:check')")
            assert inspect("ui.studio.step===6 && !!ui.$('.studio-form')")
            inspect("ui.act('studio:home')")
            inspect("ui.act('studio:review')")
            assert inspect("!!ui.studio.review?.token"), inspect("ui.studio.error")
            print("PASS authenticated Home Studio scan and dry-run review")
        else:
            inspect("ui.act('rehearsal:open')")
            assert inspect("!ui.stack.length")
            assert (
                inspect(
                    "ui.h.fetchWithAuth('/api/ensemble/profile/rehearsal?mode=fresh').then(r=>r.status)"
                )
                == 403
            )
            assert (
                inspect(
                    "ui.h.fetchWithAuth('/api/ensemble/profile/studio').then(r=>r.status)"
                )
                == 403
            )
        assert not errors, errors
        print(
            "PASS signed-in HA seven pages, remote, apps, calendar and access",
            "administrator" if admin else "standard",
        )
        tab.close()
    browser.close()
