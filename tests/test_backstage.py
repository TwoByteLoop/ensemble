"""Exercise Backstage diagnoses using simulated assignments in either offline fixture."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright


def exercise(browser, path):
    """Check administrator guidance for missing, hidden and unavailable lights."""
    page = make(browser, path, w=390, h=844)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    # The changes below affect a temporary review in the browser. Closing this page discards the
    # simulated assignments.
    check = page.evaluate("""async () => {
      ui.go("apps");
      await ui.act("setup");
      const key = ui.d.order[1], panel = ui.$('#sheet');
      const review = ui.d.review[key];
      const light = review.find(row => row.id.startsWith("light."));
      const fan = review.find(row => row.id.startsWith("fan."));
      const lightDevice = ui.d.devices[light.id], fanDevice=ui.d.devices[fan.id];
      const attention = () => [...panel.querySelectorAll("h3")].find(x=>x.textContent==="Needs attention");
      const redraw = () => { ui.paint(); ui.draw(true) };
      const fail=[];
      if (attention() || ui.assignmentIssues().length) fail.push("healthy alert");
      lightDevice.icon = fanDevice.icon = "suite";
      lightDevice.nativeIcon="mdi:lamp";
      fanDevice.nativeIcon="";
      redraw();
      const icons = () => [...panel.querySelectorAll('[data-run="scene-'+key+'"] .line')];
      const rowFor = name => icons().find(x=>x.querySelector("strong")?.textContent===name);
      if (!rowFor(lightDevice.name)?.querySelector('ha-icon[icon="mdi:lamp"]')) fail.push("entity artwork");
      if (!rowFor(fanDevice.name)?.querySelector('svg[data-glyph="vector"]')) fail.push("fan fallback");
      ui.d.issues=[{name:"Receiver",detail:"Integration setup retry"}];
      light.status="Group member hidden, disabled or excluded";
      redraw();
      const notice = () => attention()?.parentElement.nextElementSibling?.textContent || "";
      if (!notice().includes(lightDevice.name) || !notice().includes(ui.d.pages[key].title) ||
          !notice().includes(light.status) || !notice().includes("Review member visibility") ||
          !notice().includes("Receiver") || !ui.$("#head .alert")) fail.push("missing cause or separate HA alert");
      if (panel.querySelector('[data-a^="studio:fixLighting:"]')) fail.push("wrong repair");
      light.status="Missing entity";
      redraw();
      if (!panel.querySelector('[data-a="studio:fixLighting:'+key+'"]')) fail.push("missing repair");
      light.status="Assigned";
      redraw();
      if (!notice().includes("Receiver") || notice().includes(lightDevice.name)) fail.push("stale warning");
      ui.d.issues=[];
      redraw();
      if (attention() || ui.$('#head .alert')) fail.push("resolved alert");
      light.status="Permission needed";
      ui.d.admin=false;
      if (ui.assignmentIssues().length || ui.backstage()) fail.push("admin boundary");
      if (historyRows.length) fail.push("unintended command");
      return fail;
    }""")
    page.close()
    assert not check and not errors, (check, errors)
    print(
        path.name,
        "PASS Backstage icons, actionable notices, separate HA diagnostics, recovery and admin boundary",
    )


if __name__ == "__main__":
    with sync_playwright() as pw:
        b = launch(pw)
        for path in sys.argv[1:] or [
            Path(__file__).resolve().parents[1] / "docs/index.html"
        ]:
            exercise(b, Path(path).resolve())
        b.close()
