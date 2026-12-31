"""Replay slow and out-of-order replies on isolated copies of the bundled demo."""

from browser_helpers import ROOT, launch, make, sync_playwright
from playwright.sync_api import Error as BrowserError
from test_dashboard_refresh import run_checks


def main():
    """Give each scenario a clean card so its simulated delays cannot affect the next."""
    source = (ROOT / "test_delayed_replies.js").read_text(encoding="utf-8")
    failures = []
    with sync_playwright() as playwright:
        browser = launch(playwright)
        try:
            # Ask the scenario table for its keys instead of maintaining a second list.
            names = browser.new_page()
            cases = names.evaluate(source)
            names.close()
            for case in cases:
                page = make(browser, ROOT.parent / "docs/index.html")
                errors = []
                page.on("pageerror", lambda error, log=errors: log.append(str(error)))
                try:
                    page.evaluate(source, case)
                    assert not errors, errors
                    print("PASS", case)
                except (AssertionError, BrowserError) as exc:
                    failures.append(case)
                    print("FAIL", case, str(exc))
                finally:
                    page.close()
            run_checks(browser)
        finally:
            browser.close()
    if failures:
        raise AssertionError(", ".join(failures))


if __name__ == "__main__":
    main()
