"""Round-trip a starter scene through a signed-in, disposable HA dashboard."""

import json
import sys
from io import BytesIO

import numpy as np
from browser_helpers import OUT, launch, sync_playwright
from PIL import Image

user = json.load(sys.stdin)
with sync_playwright() as p:
    browser = launch(p)
    tab = browser.new_page(
        viewport={"width": 390, "height": 844},
        has_touch=True,
        is_mobile=True,
        reduced_motion="reduce",
    )
    tab.set_default_timeout(12000)
    tab.add_init_script(
        "localStorage.setItem('hassTokens'," + json.dumps(json.dumps(user)) + ");"
    )
    errors = []
    tab.on("pageerror", lambda e: errors.append(str(e)))
    tab.goto(user["hassUrl"] + "/dashboard-ensemble/home")
    card = tab.locator("ensemble-card").first
    first = card.locator('[data-a="rehearsal:fresh"]').first
    confirm = tab.get_by_role("button", name="Confirm", exact=True).last
    first.or_(confirm).first.wait_for(timeout=27000)
    if confirm.is_visible():
        confirm.click()
    first.wait_for(timeout=14000)

    def js(body):
        return card.evaluate("ui=>" + body)

    def click(name):
        card.locator("#composer button").filter(has_text=name).first.click()

    def captures(root, label):
        """Measure the same scene in three actual viewports, excluding the preview toolbar."""
        shots = {}
        for width, height in [(1440, 900), (1180, 820), (390, 844)]:
            tab.set_viewport_size({"width": width, "height": height})
            root.locator("#scene h1").filter(has_text="Evening").first.wait_for()
            root.locator("#scene .near").first.wait_for()
            root.locator("#scene").evaluate(
                "e => e.ownerDocument.fonts.ready.then(()=>true)"
            )
            tab.wait_for_timeout(800)
            assert (
                not root.locator("#toast")
                .filter(has_text="Image unavailable")
                .is_visible()
            )
            bounds = root.locator("#app").first.bounding_box()
            assert bounds and bounds["height"] > height / 2
            raw = tab.screenshot(
                clip=bounds,
                animations="disabled",
                style=".pv-bar {visibility:hidden!important}",
            )
            (OUT / f"compose-{label}-{width}.png").write_bytes(raw)
            shots[width] = (
                bounds,
                np.array(Image.open(BytesIO(raw)).convert("RGB"), dtype=np.int16),
            )
        return shots

    def compare(preview, saved):
        for width in saved:
            rect, a = preview[width]
            target, b = saved[width]
            assert rect == target, (width, rect, target)
            diff = np.abs(a - b)
            fraction = (diff.max(axis=2) > 15).mean()
            print(f"Compose {width}px · {fraction:.3%} changed pixels")
            # Allow subpixel font rendering and a changing minute on the clock.
            assert fraction < 0.01, (width, fraction)

    try:
        first.click()
        card.locator('[data-a="rehearsal:compose"]').click()
        click("Gallery")
        click("Terrace")
        click("Compose Your Scene")
        click("Select Background")
        photos = card.locator("#composer .g5-thumb")
        assert photos.count() == 7
        # An authenticated image must decode before it can be a usable choice.
        images = card.locator("#composer .g5-thumb img[src]")
        images.nth(6).wait_for(state="attached")
        assert (
            images.evaluate_all(
                "images => Promise.all(images.map(async img => {await img.decode(); return img.naturalWidth>0}))"
            )
            == [True] * 7
        )
        photos.first.click()
        assert photos.first.get_attribute("aria-pressed") == "true"
        click("Apply Background")
        assert js("ui.composer.d.background.startsWith('ensemble_')")
        click("Name Your Scene")
        card.locator("#composer input").first.fill("Evening")
        card.locator('#composer input[aria-label="Scene name"]').press("Enter")
        click("Lights")
        click("Mood Lighting")
        click("Calm")
        click("Set Mood")
        click("Done")
        click("Fans")
        click("Done")
        click("Switches")
        card.locator("#composer .cs-grid input").first.click()
        card.locator("#composer .cs-grid input").nth(1).click()
        click("Done")
        # Same dashboard, same state, with no write until explicit activation.
        card.locator('[aria-label="Add Nearby Areas"]').click()
        click("Select All")
        click("Apply Nearby")
        card.locator('[aria-label="Preview scene"]').click()
        frame = card.frame_locator(".pv-window iframe")
        frame.locator("h1").filter(has_text="Evening").first.wait_for()
        assert js("ui.d.starter && ui.composer.d.title==='Evening'")
        assert card.locator(".pv-live").get_attribute("aria-pressed") == "false"
        assert frame.locator("#scene .neighbors .near").count() >= 2
        draft_shots = captures(frame, "preview")
        card.locator(".pv-live").click()
        card.locator(".pv-confirm button").first.click()
        assert card.locator(".pv-live").get_attribute("aria-pressed") == "false"
        card.locator(".pv-live").click()
        card.locator(".pv-gold").click()
        card.locator('.pv-live[aria-pressed="true"]').wait_for()
        card.locator(".pv-edit").click()
        assert js("ui.composer.d.title==='Evening'")
        click("Save Scene")
        card.locator("#composer").get_by_text("Profile changes", exact=True).wait_for()
        click("Save Scene")
        card.locator("#composer").get_by_text("Your Scenes", exact=True).first.wait_for(
            timeout=9000
        )
        click("Open Ensemble")
        card.locator("h1").filter(has_text="Evening").first.wait_for()
        assert js("ui.d.pages[ui.page].title==='Evening'")
        compare(draft_shots, captures(card, "saved"))
        js("ui.act('destination:'+ui.page)")
        card.locator("#sheet .moods").first.wait_for()
        assert js(
            "ui.$('#sheet').innerText.includes('Calm')&&ui.$('#sheet').innerText.includes('Max')"
        )
        js("ui.hide()")
        js("ui.act('compose:manage')")
        card.locator('#composer [aria-label="Edit Evening"]').click()
        card.locator('#composer [aria-label="Edit Lights"]').click()
        card.locator("#composer .cs-grid.labels button").last.click()
        click("Done")
        click("Save Scene")
        # Straightforward edits still go through server-side review.
        click("Open Ensemble")
        card.locator("h1").filter(has_text="Evening").first.wait_for()
        assert js("ui.d.pages[ui.page].composition.lights.length===0")
        js("ui.act('destination:'+ui.page)")
        card.locator("#sheet .moods").first.wait_for()
        assert js("ui.$('#sheet').innerText.includes('Max')")
        assert not errors, errors
        print(
            "PASS actual signed-in fresh setup, report, scene activation, controls, edit and Max without a main light button"
        )
    except Exception:
        print("Compose state", js("ui.composer?.el?.innerText"), errors)
        raise
    finally:
        browser.close()
