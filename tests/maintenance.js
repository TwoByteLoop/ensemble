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
    async "playback ticks keep the latest state without hiding other changes"() {
      const id = ui.d.pages[ui.page].av.apple;
      const light = ui.watch.find((key) => key.startsWith("light.") && ui.h.states[key]);
      check(light && ui.watch.includes(id), "Expected a watched player and light");
      // Put the player first to catch a premature return before the light is checked.
      ui.watch = [id, light];
      let queued = 0;
      let position = 0;
      ui.queue = () => queued++;
      function update(label, expected, attributes = {}, changes = {}) {
        const { state = "playing", others = {}, host = {} } = changes;
        const player = ui.h.states[id];
        const tick = {
          ...player,
          state,
          attributes: { ...player.attributes, media_position: position++, ...attributes },
        };
        const next = { ...ui.h, states: { ...ui.h.states, [id]: tick, ...others }, ...host };
        queued = 0;
        ui.hass = next;
        check(ui.h === next && ui.h.states[id] === tick, label + " lost the latest state");
        check(queued === expected, label + " queued " + queued + " redraws");
      }
      update("First position", 0);
      update("Position and timestamp", 0, { media_position_updated_at: "2026-01-01T00:00:01Z" });
      update("Title", 1, { media_title: "Next episode" });
      update("Volume", 1, { volume_level: 0.3 });
      update("Source", 1, { source: "Netflix" });
      update("Available apps", 1, { source_list: ["Netflix"] });
      update("Unknown attribute", 1, { extra: true });
      const player = ui.h.states[id];
      const attributes = { ...player.attributes, media_position: position++ };
      delete attributes.extra;
      queued = 0;
      ui.hass = { ...ui.h, states: { ...ui.h.states, [id]: { ...player, attributes } } };
      check(queued === 1, "Removed attribute was ignored");
      update("Pause", 1, {}, { state: "paused" });
      update("Resume", 1);
      update("Unavailable", 1, {}, { state: "unavailable" });
      update("Available again", 1);
      update("Invalid position", 1, { media_position: null });
      const lamp = ui.h.states[light];
      const changed = { ...lamp, state: lamp.state === "on" ? "off" : "on" };
      update("Another device", 1, {}, { others: { [light]: changed } });
      update("Services", 1, {}, { host: { services: { ...ui.h.services, remote: {} } } });
      update("Position after mixed changes", 0);
      ui.stack = [["weather"]];
      update("Unrelated panel", 1);
    },

    async "Apple TV list updates preserve live state and redraw real changes"() {
      const av = ui.d.pages[ui.page].av;
      const id = av.apple;
      const light = ui.watch.find((key) => key.startsWith("light.") && ui.h.states[key]);
      check(light && ui.watch.includes(id), "Expected a watched Apple TV and light");
      const [first, second] = Object.values(ui.d.catalog)
        .map((row) => row[1])
        .filter(Boolean);
      check(first && second && first !== second, "Expected two configured Apple apps");
      ui.watch = [id, light];
      let queued = 0;
      ui.queue = () => queued++;
      function send(label, expected, list, attrs = {}, others = {}) {
        const player = ui.h.states[id];
        const attributes = { ...player.attributes, source_list: list, ...attrs };
        if (list === undefined) delete attributes.source_list;
        const next = { ...player, state: "playing", attributes };
        queued = 0;
        ui.hass = { ...ui.h, states: { ...ui.h.states, [id]: next, ...others } };
        check(ui.h.states[id] === next, label + " discarded a live update");
        check(queued === expected, label + " queued " + queued + " redraws");
      }
      send("Start", 1, [first], { media_position: 1, media_title: "First episode" });
      send("Unlisted only", 0, [first, "Unlisted"]);
      send("Reorder and duplicate", 0, ["Other", first, first], { media_position: 2 });
      for (const panel of ["pick", "remote", "playingInfo"]) {
        ui.stack = [[panel]];
        send(panel, 0, [first, "Unlisted " + panel]);
      }
      ui.stack = [];
      send("App added", 1, [first, second]);
      send("App removed", 1, [second]);
      send("Equal count swap", 1, [first]);
      send("Title", 1, [first, "Other"], { media_title: "Next episode" });
      send("Artwork", 1, [first], { entity_picture: "/new-picture" });
      send("Active source", 1, [first, "Other"], { source: second });
      send("Another device", 1, [first], {}, { [light]: { ...ui.h.states[light], state: "off" } });
      send("Missing list", 1, undefined);
      send("List returned", 1, [first]);
      send("Invalid entry", 1, [first, null]);
      send("Invalid previous list", 1, [first]);
      send("Invalid list", 1, first);
      send("List restored", 1, [first]);
      const dashboard = ui.d;
      ui.d = { ...dashboard, catalog: { ...dashboard.catalog, extra: ["New", "Other", ""] } };
      send("Updated catalog", 1, [first, "Other"]);
      ui.d = dashboard;
      send("Previous catalog restored", 0, [first]);
      const page = dashboard.pages[ui.page];
      ui.d = {
        ...dashboard,
        pages: { ...dashboard.pages, [ui.page]: { ...page, av: { ...av, apple: av.tv } } },
      };
      send("Other player", 1, [first, "Other"]);
      ui.d = dashboard;
      ui.stack = [["weather"]];
      send("Other panel", 1, [first]);
    },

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
