/** Run inside a disposable preview. Each check uses a real card method. */
async () => {
  // Throwing stops this sequence and lets Playwright report exactly which condition failed.
  const assert = (ok, name) => {
    if (!ok) throw new Error(name);
  };
  const full = structuredClone(ui.d);
  const room = full.home;
  const oldCall = mock.callWS;
  // Deliver an altered snapshot through the same update path as a live connection. Leave all
  // other mock operations in place.
  const display = async (data) => {
    mock.callWS = async (request) =>
      request.type === "ensemble/snapshot" ? structuredClone(data) : oldCall(request);
    assert(await ui.sync(), "snapshot failed");
    ui.paint();
  };
  // Keep the page list and revision stable. Only one child disappears.
  for (const item of ["pick", "sources", "security", "trend"]) {
    await display(full);
    const next = structuredClone(full);
    if (item === "security") {
      const key = Object.keys(next.pages.security.groups)[0];
      await ui.open(["security", key]);
      delete next.pages.security.groups[key];
    } else if (item === "trend") {
      await ui.open(["climate"]);
      await ui.open(["trend", "row", "0"]);
      const rows = next.pages.apps.climate.flatMap((group) => group.rows);
      const name = rows[0].name;
      next.pages.apps.climate = [{ name: "Reordered", rows: rows.reverse() }];
      await display(next);
      assert(
        ui.stack.at(-1)[0] === "trend" && ui.$("#sheetTitle").textContent === name,
        "trend identity",
      );
      next.pages.apps.climate[0].rows.pop();
    } else {
      await ui.open(["destination", room]);
      await ui.open([item, room]);
      delete next.pages[room].av;
    }
    assert(ui.stack.at(-1)?.[0] === item, "fixture panel absent");
    await display(next);
    const expected = { trend: "climate", pick: "destination", sources: "destination" }[item];
    assert(ui.stack.at(-1)?.[0] === expected, "invalid branch " + item);
    ui.hide();
  }
  await display(full);

  // Start a second request behind a pending poll. Confirmation must not
  // outpace it, including when a device is removed in the second snapshot.
  const oldService = mock.callService;
  let release,
    requests = 0,
    sends = 0;
  ui.review = ui.listedLights();
  assert(ui.review.length > 0, "empty batch fixture");
  await ui.open(["review"]);
  const changed = structuredClone(full);
  delete changed.devices[ui.review[0]];
  mock.callService = async () => {
    sends++;
  };
  mock.callWS = async () =>
    ++requests === 1
      ? new Promise((resolve) => {
          release = resolve;
        })
      : changed;
  const first = ui.sync();
  const bulk = ui.confirmLights();
  await Promise.resolve();
  assert(sends === 0 && ui.offBusy, "confirmation ran before refresh");
  release(full);
  await Promise.all([first, bulk]);
  assert(sends === 0 && requests >= 2, "stale bulk request");
  mock.callService = oldService;
  await display(full);
  ui.hide();

  // Render the Live TV branch with a readable source and no commands.
  const media = ui.media;
  ui.media = () => ({ dest: "live" });
  ui.d.pages[room].av.commands = [];
  ui.d.controls = true;
  await ui.open(["remote", room]);
  const down = ui.$('[aria-label="Channel down"]');
  assert(down?.disabled, "live destination permission");
  ui.media = media;
  ui.hide();
  await display(full);

  // A clock change in this zone gives us both a 23-hour day and a 25-hour day to check.
  const zone = "America/New_York";
  for (const [start, hours] of [
    ["2026-03-08T05:00:00Z", 23],
    ["2026-11-01T04:00:00Z", 25],
  ]) {
    const t = Date.parse(start),
      end = t + hours * 3600000;
    const bins = ui.dailyTemperature(
      [
        { t, y: 10 },
        { t: t + 3600000, y: 20 },
      ],
      zone,
      t,
      end + 3600000,
    );
    assert(
      bins.length === 2 && bins[1].t === end && Math.abs(bins[0].y - (20 - 10 / hours)) < 1e-6,
      "local midnight or duration",
    );
  }
  mock.callWS = async () => {
    throw Error("recorder unavailable");
  };
  await ui.open(["trend", "row", "0"]);
  assert(ui.$("#sheet").textContent.includes("could not be loaded"), "silent history failure");
  ui.hide();
  mock.callWS = oldCall;

  // The established gesture contract accepts eligible center swipes as well
  // as top/bottom origins. Other tests exercise native touch cancellation.
  for (const [y, down, expected] of [
    [5, true, "nav"],
    [410, true, "nav"],
    [410, false, "destination"],
    [835, false, "destination"],
  ]) {
    ui.vertical(ui.gesture(180, y, ui.$("#scene")), down);
    assert(ui.stack.at(-1)?.[0] === expected, "gesture direction");
    ui.hide();
  }
  return true;
};
