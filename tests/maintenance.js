/** Each test controls when a request finishes. No physical devices or network are involved. */
async (name) => {
  // Throwing an error reports which assumption failed to the Python runner.
  function check(ok, why) {
    if (!ok) throw Error(why);
  }

  // Keep the resolver so a test can finish request two before request one.
  function pending() {
    let finish;
    const promise = new Promise((resolve) => {
      finish = resolve;
    });
    return { promise, finish };
  }

  const cases = {
    async "continuous changes keep the first refresh deadline"() {
      ui.refreshSoon();
      const first = ui.refreshTimer;
      ui.refreshSoon();
      check(first === ui.refreshTimer, "A second event postponed the first refresh");
      await ui.sync();
      check(!ui.refreshTimer, "A direct refresh left a stale timer handle");
      ui.refreshSoon();
      check(ui.refreshTimer && first !== ui.refreshTimer, "The next burst was lost");
    },

    async "a failed first snapshot gets another chance on the next poll"() {
      // Capture the callback rather than making every test wait 30 seconds.
      const timer = window.setInterval;
      let tick;
      window.setInterval = (fn, ms) => {
        if (ms === 30000) tick = fn;
        else return timer(fn, ms);
      };
      const original = mock.callWS;
      mock.callWS = async () => {
        throw Error("Temporary outage");
      };
      ui.lastSync = undefined;
      ui.connect();
      window.setInterval = timer;
      await Promise.resolve();
      await Promise.resolve();
      check(!ui.d && ui.push && !ui.busy, "Expected a failed initial read with push connected");
      mock.callWS = original;
      let retried = false;
      const sync = ui.sync.bind(ui);
      ui.sync = (...args) => {
        retried = true;
        return sync(...args);
      };
      tick();
      check(retried, "The fallback poll skipped an empty dashboard");
    },

    async "a late profile import leaves the next panel alone"() {
      ui.options.preview = false;
      const upload = pending();
      ui.profileRequest = () => upload.promise;
      ui.profileDraft = { review: { token: "demo" } };
      ui.stack = [["profileReview"]];
      const applying = ui.profileAction("apply");
      ui.hide();
      await ui.open(["nav"]);
      upload.finish({});
      await applying;
      check(ui.stack.at(-1)?.[0] === "nav", "An old import closed Navigation");
    },

    async "a previous account cannot unlock a new profile operation"() {
      ui.options.preview = false;
      const old = pending();
      ui.profileRequest = () => old.promise;
      ui.stack = [["profiles"]];
      const reading = ui.profileAction("restore", "demo");
      ui.cleanup();
      ui.profileBusy = true;
      old.finish({});
      await reading;
      check(ui.profileBusy, "A late response released a different operation");
    },

    async "an old lights-off review cannot unlock the next login"() {
      const slow = pending();
      let reads = 0;
      // Pause at the required recheck. No light command should be sent.
      ui.sync = () => {
        reads++;
        return slow.promise;
      };
      ui.stack = [["review"]];
      const first = ui.confirmLights();
      check(ui.offBusy && reads === 1, "Expected a pending lights review");
      ui.cleanup();
      const cleared = !ui.offBusy;
      // Stand in for a second review that already started on another connection.
      ui.offBusy = true;
      slow.finish(true);
      await first;
      check(cleared, "Disconnect did not release the old review");
      check(ui.offBusy && reads === 1, "Old review interfered with the next login");
    },

    async "the newest History reply wins"() {
      const slow = pending();
      const panel = ["history"];
      ui.stack = [panel];
      mock.callWS = () => slow.promise;
      const first = ui.fetchHistory();
      mock.callWS = async () => [{ item: "new" }];
      await ui.fetchHistory();
      slow.finish([{ item: "old" }]);
      await first;
      check(ui.history?.[0]?.item === "new", "An older reply replaced current history");
    },

    async "reopening the same room reading discards its first response"() {
      const row = ui.d.pages.apps.climate.flatMap((g) => g.rows).find((x) => x.temp);
      // Use the same room key the card would put on the button.
      const panel = ui.roomRoute(row).split(":");
      await ui.open(panel);
      const item = ui.metrics(panel).flatMap(([, entries]) => entries)[0];
      const reply = (mean) => ({ [item.ids[0]]: [{ start: Date.now() - 3600000, mean }] });
      const slow = pending();
      mock.callWS = () => slow.promise;
      const first = ui.inspectReading(0);
      await ui.inspectReading(0);
      mock.callWS = async () => reply(25);
      await ui.inspectReading(0);
      check(panel.samples?.[0]?.y === 25, "The new reading was missing");
      slow.finish(reply(12));
      await first;
      check(panel.samples?.[0]?.y === 25, "A stale sample replaced the new reading");
    },

    async "two quick brightness steps add together"() {
      const id = Object.keys(ui.d.devices).find(
        (k) =>
          ui.dimmerDevice(k) &&
          ui.d.devices[k].control &&
          !ui.d.devices[k].hidden &&
          ui.level(k) <= 80 &&
          (ui.d.devices[k].max ?? 100) >= 90 &&
          ui.state(k) !== "unavailable",
      );
      check(id, "Expected a controllable dimmer");
      await ui.open(["lamp", id]);
      const start = ui.level(id);
      const sent = [];
      const wait = pending();
      mock.callService = (domain, service, data) => {
        sent.push(data.level);
        return wait.promise;
      };
      ui.act("level:" + id + ":5");
      ui.act("level:" + id + ":5");
      check(sent[0] === start + 5, "First step missing");
      check(ui.requestedLevel("device:" + id, -1) === start + 10, "Second step repeated the first");
      ui.cleanup();
      wait.finish();
    },

    async "disconnect discards unfinished text and dismisses the side panel"() {
      ui.channelDraft = "4-1";
      ui.nameDraft = "Local station";
      const side = document.createElement("aside");
      side.className = "companion";
      ui.$("#veil").append(side);
      ui.cleanup();
      check(!ui.channelDraft && !ui.nameDraft && !ui.$(".companion"), "Old panel data survived");
    },
  };
  if (!name) return Object.keys(cases);
  await cases[name]();
};
