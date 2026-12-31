"""Use real navigations with intercepted documents, fictional states and no device access."""

import base64
import json

from browser_helpers import ROOT, VERSION, launch, sync_playwright
from test_rehearsal_ui import seed_editor

DEMO = (ROOT.parent / "docs/index.html").read_text(encoding="utf-8")
NEXT, PRIOR = "90.2.0b2", "0.1.0"
URL = "http://localhost/ensemble"


class Panel:
    def __init__(self, browser, *, embedded=False, phone=False):
        self.version = self.bundle = VERSION
        self.loads = 0
        self.errors = []
        self.embedded = embedded
        self.page = browser.new_page(
            viewport={"width": 390, "height": 844}
            if phone
            else {"width": 1320, "height": 900},
            is_mobile=phone,
            has_touch=phone,
            reduced_motion="reduce",
        )
        self.page.set_default_timeout(5000)
        self.js = self.page.evaluate
        self.page.on("pageerror", lambda exc: self.errors.append(str(exc)))
        self.page.route("**/*", self.respond)
        self.page.goto(URL)
        self.ready()

    def respond(self, route):
        if route.request.url != URL or self.loads > 5:
            self.errors.append("Unexpected navigation or request")
            return route.abort()
        self.loads += 1
        body = DEMO.replace(
            f'const DASHBOARD_VERSION = "{VERSION}"',
            f'const DASHBOARD_VERSION = "{self.bundle}"',
        )
        if not self.embedded:
            body = body.replace(
                "<ensemble-card></ensemble-card>",
                "<ensemble-home><ensemble-card></ensemble-card></ensemble-home>",
            )
        setup = """
        ui.setConfig({type:"custom:ensemble-card"});
        window.calls = [];
        const read = mock.callWS.bind(mock);
        mock.callWS = msg => { calls.push(msg.type); return read(msg) };
        mock.callService = () => {throw Error("Unexpected service call")};
        """
        body = body.replace(
            "ui.setConfig({ preview: true });",
            setup + "d.version=" + json.dumps(self.version) + ";",
        )
        route.fulfill(content_type="text/html", body=body)

    def ready(self):
        self.page.wait_for_function("()=>!!ui.d && !ui.busy && !!ui.$('.slide')")
        assert not self.errors, self.errors

    def reload(self, trigger):
        count = self.loads
        with self.page.expect_navigation(wait_until="load"):
            self.js(trigger)
        self.ready()
        assert self.loads == count + 1 and self.js("!historyRows.length")

    def close(self):
        self.page.close()
        assert not self.errors, self.errors


def test_reload(browser):
    test = Panel(browser)
    js = test.js
    js("""async()=>{
      ui.go("retreat");
      d.revision="restart";
      await ui.ready(); await ui.ready();
      window.isDirtyState=true;
      window.other=document.createElement('ensemble-card');
      ui.parentElement.append(other);
      other.hass=mock;
    }""")
    test.page.wait_for_function("()=>!!other.d")
    assert test.loads == 1 and js("ui.page==='retreat'")
    test.bundle = test.version = NEXT
    js(
        """async v=>{
      d.version=v; d.revision="upgrade";
      await Promise.all([ui.ready(), other.ready()]);
      other.profileBusy=true;
      window.isDirtyState=false;
      window.dispatchEvent(new Event("dirty-state-changed"));
    }""",
        NEXT,
    )
    assert test.loads == 1 and js("calls.filter(x=>x==='ensemble/snapshot').length===6")
    test.reload(
        "other.profileBusy=false; window.dispatchEvent(new Event('dirty-state-changed'))"
    )
    assert js("ui.page==='retreat' && ui.d.version===d.version")
    test.bundle = test.version = PRIOR
    test.reload(f'd.version="{PRIOR}"; d.revision="rollback"; ui.ready()')
    assert js("ui.page==='retreat'") and test.loads == 3
    test.close()
    print(
        "PASS same-version reconnect, dirty host, two cards, pending upload, upgrade and rollback"
    )


def test_deferral(browser):
    test = Panel(browser, phone=True)
    js = test.js
    test.bundle = test.version = NEXT
    js(
        """async v=>{
      ui.go("study");
      Object.defineProperty(document,"hidden",{value:true, configurable:true});
      document.dispatchEvent(new Event("visibilitychange"));
      d.version=v; d.revision="updated"; await ui.ready();
      history.replaceState(null,"","/elsewhere");
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    }""",
        NEXT,
    )
    assert test.loads == 1
    js("""()=>{
      ui.g={id:7};
      history.replaceState(null,"","/ensemble");
      window.dispatchEvent(new Event("location-changed"));
    }""")
    assert test.loads == 1
    test.reload("ui.g=null; window.dispatchEvent(new Event('pointerup'))")
    assert js("ui.page==='study'")
    test.close()
    for embedded in (True, False):
        test = Panel(browser, embedded=embedded)
        js = test.js
        if not embedded:
            js(
                "Object.defineProperty(window,'sessionStorage',{get(){throw Error('Unavailable')}})"
            )
        js("async v=>{d.version=v;await ui.ready();await ui.ready()}", NEXT)
        assert test.loads == 1 and js("ui.backstage().includes('refreshDashboard')")
        test.close()
    print("PASS hidden app, inactive route, gesture, embedded card and blocked storage")


def test_kiosk(browser):
    test = Panel(browser, embedded=True)
    test.js("""()=>{
        const host=document.createElement("hui-card");
        document.body.append(host);
        host.append(ui);
        ui.isPanel=true;ui.editMode=true;
    }""")
    test.ready()
    test.bundle = test.version = NEXT
    test.js("async v=>{d.version=v;await ui.ready()}", NEXT)
    assert test.loads == 1
    test.reload("ui.editMode=false;window.dispatchEvent(new Event('location-changed'))")
    test.close()
    print("PASS dedicated panel reload and edit mode deferral")


def test_loop(browser):
    test = Panel(browser)
    test.version = NEXT
    test.reload(f'd.version="{NEXT}";ui.ready()')
    test.js(
        "async()=>{await ui.ready();await ui.ready();ui.go('apps');await ui.act('setup')}"
    )
    button = test.page.locator('[data-a="refreshDashboard"]')
    button.wait_for()
    assert test.loads == 2 and all(
        v in test.page.locator("#sheet").inner_text() for v in (VERSION, NEXT)
    )
    test.bundle = NEXT
    with test.page.expect_navigation(wait_until="load"):
        button.click()
    test.ready()
    assert test.loads == 3 and not test.js(
        "ui.backstage().includes('refreshDashboard')"
    )
    test.close()
    print(
        "PASS persistent mismatch stops, both versions visible and manual retry succeeds"
    )


def test_draft(browser):
    test = Panel(browser, phone=True)
    js = test.js
    page = test.page
    screen = page.locator("#composer")

    def editor():
        js("ui.options.preview=true")
        seed_editor(page)
        js("""()=>{
          delete ui.sync;
          ui.h.fetchWithAuth=async (path,opts)=>{
            const response=await provider(path,opts);
            const value=await response.json();
            value.photos=['welcome.webp'];
            return {...response,json:async()=>value};
          };
          ui.act("compose:manage");
        }""")
        screen.locator(".cs-panel button").first.wait_for()

    editor()
    screen.locator("button").filter(has_text="Gallery").first.click()
    screen.get_by_role("button", name="Compose Your Scene").click()
    screen.get_by_role("button", name="Name Your Scene").click()
    field = screen.get_by_label("Scene name", exact=True)
    field.fill("Evening")
    field.press("Enter")
    screen.get_by_role("button", name="Select Background").wait_for()
    test.bundle = test.version = NEXT
    js(
        """async v=>{
        d.revision="after-restart";d.version=v;await ui.ready();
    }""",
        NEXT,
    )
    assert test.loads == 1 and js("ui.composer?.d?.title==='Evening' && !writes")
    test.reload("ui.composer.close()")
    editor()
    screen.get_by_role("button", name="Edit draft Evening").click()
    files = ROOT.parent / "custom_components/ensemble/collection"
    js(
        """images=>{
      const previous=ui.h.fetchWithAuth;
      ui.h.fetchWithAuth=async (path,opts)=>{
        if (!path.startsWith("/api/ensemble/gallery/")) return previous(path,opts);
        const bytes=Uint8Array.from(atob(images[path.split('/').pop()]),c=>c.charCodeAt(0));
        return new Response(new Blob([bytes],{type:'image/webp'}));
      };
    }""",
        {
            p.name: base64.b64encode(p.read_bytes()).decode()
            for p in files.glob("*.webp")
        },
    )
    screen.get_by_role("button", name="Select Background").click()
    page.wait_for_function("""()=>[...ui.composer.el.querySelectorAll(".g5-thumb img")]
                           .filter(img=>img.naturalWidth>0).length===7""")
    assert js("!writes && !posts.length")
    js("""async()=>{
      window.isDirtyState=true; d.version="0.5.0";d.admin=false;
      await ui.ready();
    }""")
    assert js("!ui.composer && !ui.d.admin && !ui.backstage()")
    test.close()
    print(
        "PASS unsaved scene, recovery after reload, seven decoded images and immediate revocation"
    )


def test_failed_write(browser):
    """A later successful key must not hide a failed scene draft."""
    test = Panel(browser)
    page = test.page
    screen = page.locator("#composer")

    def open_editor():
        test.js("ui.options.preview=true")
        seed_editor(page)
        test.js("delete ui.sync;ui.act('compose:manage')")
        screen.locator(".cs-panel button").first.wait_for()

    def click(name):
        screen.get_by_role("button", name=name, exact=True).click()

    open_editor()
    screen.locator("button").filter(has_text="Gallery").first.click()
    click("Compose Your Scene")
    test.js("async()=>{const book=ui.composer.book;await book.tail;book.db.close()}")
    click("Name Your Scene")
    field = screen.get_by_label("Scene name", exact=True)
    field.fill("Recheck")
    field.press("Enter")
    screen.get_by_role("button", name="Select Background").wait_for()
    assert not test.js("ui.composer.book.tail")
    test.bundle = test.version = NEXT
    test.js("async v=>{d.revision='restart';d.version=v;await ui.ready()}", NEXT)
    click("Close")
    click("Resume Later")
    screen.get_by_role("button", name="Edit draft Recheck").wait_for()
    assert test.js("""async()=>{
        const book=ui.composer.book;
        await book.connect();
        return await book.put("av:hardware",{changed:{},base:{}}) && book.pending.size===1;
    }""")
    click("Backstage")
    screen.get_by_role("button", name="Retry Draft Save").wait_for()
    assert test.loads == 1 and test.js("ui.composer.current()&&!writes")
    with page.expect_navigation(wait_until="load"):
        click("Retry Draft Save")
    test.ready()
    assert test.loads == 2
    open_editor()
    click("Edit draft Recheck")
    assert test.js("ui.composer.d.title==='Recheck' && !writes && !posts.length")
    test.close()
    print(
        "PASS failed draft save, independent AV write, owner retry and recovery after reload"
    )


def run_checks(browser):
    test_reload(browser)
    test_deferral(browser)
    test_kiosk(browser)
    test_loop(browser)
    test_draft(browser)
    test_failed_write(browser)


if __name__ == "__main__":
    with sync_playwright() as pw:
        instance = launch(pw)
        try:
            run_checks(instance)
        finally:
            instance.close()
