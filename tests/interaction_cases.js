async () => {
  const groups = [],
    errors = [],
    trace = [];
  const check = (tag, ok) => {
    groups.push({ tag, pass: Boolean(ok) });
    if (!ok) errors.push(tag);
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)),
    $ = ui.$;
  const all = (s) => Array.from(ui.shadowRoot.querySelectorAll(s));
  const has = (a) => !!$('[data-a="' + a + '"]');
  const act = async (a) => {
    await ui.act(a);
    await wait(106);
  };
  const sync = async () => {
    await ui.sync();
    await wait(117);
  };
  const panel = () => ui.stack.at(-1)?.[0],
    destination = () => ui.media("atrium").dest;
  const av = d.pages.atrium.av;
  const put = (id, state, props = {}) =>
    (states[id] = {
      state,
      attributes: { ...states[id]?.attributes, ...props },
    });
  const savedService = mock.callService.bind(mock);
  mock.callService = async (domain, service, data) => {
    trace.push([domain, service, data.room, data.command, data.operation]);
    return savedService(domain, service, data);
  };
  const list = Object.keys(d.pages.atrium.lighting);
  const snapshot = () => list.map((id) => ui.level(id)).join();
  const cmd = () => trace.at(-1)?.[3],
    noChange = trace.length;
  check("entry opens The Mainstay", ui.page === "atrium" && $("h1").textContent === "The Mainstay");
  check(
    "all four public scene titles and order",
    d.order
      .slice(0, 4)
      .map((k) => d.pages[k].title)
      .join("|") === "The Mainstay|The Retreat|The Study|The Lounge",
  );
  check(
    "readable demo names",
    Object.entries(d.devices).every(([id, device]) => id !== device.name),
  );
  check("only one page at rest", all(".slide").length === 1);
  check("photos load for all seven pages", Object.keys(ui.urls).length === 7);
  check(
    "no simulated volume reading",
    !!$(".ent .volume.locked input:disabled") && !$(".ent .volume input").hasAttribute("value"),
  );
  check(
    "floating Now Playing",
    !!$(".play-slot .playing .word svg") && $(".playing").textContent.includes("The Living Ocean"),
  );
  check(
    "correct Nearby list",
    all(".near")
      .map((x) => x.textContent)
      .join("|") === "Foyer|Kitchen|Dining Room|Outside",
  );
  // The public example controls its display names, floors and ordered shortcuts in YAML.
  const scenes = [
    ["atrium", "The Mainstay", "Main", "Living Room|Kitchen", "Foyer|Kitchen|Dining Room|Outside"],
    ["loft", "The Retreat", "Upstairs", "Master Bedroom", "Foyer|Outside"],
    ["den", "The Study", "Main", "Office", "Foyer|Outside"],
    ["studio", "The Lounge", "Basement", "Theater|Billiards|Wet Bar", "Outside|Foyer"],
  ];
  for (const [key, title, floor, rooms, nearby] of scenes) {
    const scene = d.pages[key];
    check(
      title + " profile",
      scene.title === title &&
        scene.floor === floor &&
        ui.sceneNames(scene).join("|") === rooms &&
        scene.nearby.map((a) => ui.label(a)).join("|") === nearby,
    );
  }
  const padY = $(".play-slot").getBoundingClientRect(),
    near = $(".nearby"),
    dock = $("#dock");
  check(
    "Nearby leaves a gap above the dock",
    near.getBoundingClientRect().bottom < dock.getBoundingClientRect().top,
  );
  check(
    "pager and caption never overlap",
    $(".pager").getBoundingClientRect().top >= padY.bottom - 1,
  );
  await act("remote:atrium");
  const grabHandle = $(".grab");
  await ui.sync(true);
  await wait(125);
  check(
    "unchanged poll preserves the current sheet",
    grabHandle.isConnected && grabHandle === $(".grab"),
  );

  check(
    "remote has one touchpad and no D-pad",
    all(".pad").length === 1 && !$("#sheet .digits") && !$(".pad button"),
  );
  check(
    "no skip keys or redundant app strip",
    !$("#sheet .stream") && !$('#sheet [data-a*="skip"]'),
  );
  check(
    "fixed five-action order",
    all(".remoteBtns button")
      .map((x) => x.ariaLabel)
      .join() === "Back,Home,Pause,Keyboard,Voice unavailable",
  );
  check("voice is inert", !!$('.remoteBtns [aria-label="Voice unavailable"]:disabled'));
  check("soundbar mute and volume locked", all("#sheet .volume :disabled").length === 3);
  check("AV-only shutdown label", !!$(".link-off") && !$("#sheet").innerText.includes("Room Off"));
  await act("pick:atrium");
  check(
    "remote Apps opens current room picker",
    panel() === "pick" && ui.stack.at(-1)[1] === "atrium",
  );
  check(
    "live is first full-width input",
    $(".sources").firstElementChild.classList.contains("full") &&
      $(".sources").firstElementChild.clientWidth > $(".sources").clientWidth * 0.95,
  );
  check(
    "complete ordered app grid",
    all(".stream button")
      .map((el) => el.ariaLabel)
      .join("|") === "YouTube|Netflix|Apple TV|Disney+|Prime Video",
  );
  check(
    "ordered input rows",
    all(".sources button")
      .map((el) => el.dataset.a.split(":").at(-1))
      .join("|") === "live|apple|google|arcade|cast|airplay",
  );
  check(
    "one app per service",
    new Set(all(".stream button").map((x) => x.ariaLabel)).size === all(".stream button").length,
  );
  check(
    "two distinct active highlights",
    !!$(".sources .selected") &&
      !!$(".stream .youtube.selected") &&
      all(".logo.selected").length === 1,
  );
  check(
    "input row precedes apps",
    $(".sources").getBoundingClientRect().bottom < $(".stream").getBoundingClientRect().top,
  );
  await act("via:atrium:youtube");
  check(
    "YouTube offers both supported players",
    all('#sheet button[data-a^="start:atrium:youtube:"]').length === 2,
  );
  await act("back");
  await act("via:atrium:netflix");
  check(
    "one-player override excludes unsupported device",
    !has("start:atrium:netflix:google") && has("start:atrium:netflix:apple"),
  );
  await act("back");
  await act("back");
  check("picker Back returns one level", panel() === "remote");
  await act("keyboard:atrium:apple");
  check("keyboard input available", !!$("#keys"));
  put(av.tv, "on", { source: "HDMI2" });
  put(av.google, "playing", {
    app_name: "YouTube",
    app_id: "com.google.android.youtube.tv",
    media_title: "Google content",
  });
  await sync();
  check(
    "physical source closes stale keyboard and follows confirmed source",
    panel() === "remote" && $(".pad")?.dataset.player === "google" && !$("#keys"),
  );
  check(
    "Google metadata follows active HDMI input",
    $(".track").innerText.includes("Google content"),
  );
  await act("key:atrium:apple:ok");
  check("stale key discarded", trace.length === noChange);
  put(av.tv, "on", { source: "HDMI4" });
  await sync();
  check("gaming source has no media keys", !$(".pad") && !$(".remoteBtns") && panel() === "remote");
  await act("off:atrium");
  check("game interruption asks first", panel() === "confirm" && trace.length === noChange);
  await act("back");
  check("cancelling keeps gaming untouched", destination() === "arcade");
  await act("start:atrium:apple");
  await act("proceed:atrium:arcade");
  check("explicit confirmation changes input", destination() === "apple");
  put(av.tv, "off");
  await sync();
  check("confirmed off closes remote", !panel());
  put(av.tv, "on", { source: "HDMI1" });
  await sync();
  check("physical start never opens closed sheet", !panel());
  await act("start:atrium:google");
  await act("start:atrium:youtube");
  check("compatible active Google player stays selected", destination() === "google");
  await act("start:atrium:netflix");
  check("Apple-only app changes input", destination() === "apple");
  await act("start:atrium:youtube:google");
  check("one-off player override honored", destination() === "google");
  await act("start:atrium:airplay");
  check("AirPlay selects Apple Home", destination() === "apple" && !ui.media("atrium").title);
  await act("start:atrium:cast");
  check("Cast selects Google Home", destination() === "google" && !ui.media("atrium").title);
  const original = snapshot();
  await act("off:atrium");
  check(
    "entertainment off leaves lights alone",
    snapshot() === original && !panel() && !destination(),
  );
  const start = ui.act("start:atrium:youtube");
  await wait(160);
  check(
    "pending label on tile with stale media hidden",
    $(".ent-title").textContent.includes("Starting YouTube") && !$(".playing") && !panel(),
  );
  await start;
  await wait(182);
  check(
    "idle prefers Apple TV and opens requester remote",
    destination() === "apple" && panel() === "remote",
  );
  await act("start:atrium:live");
  check("live keypad replaces touch surface", !$(".pad") && has("keypad") && !$("#channel"));
  check(
    "no invented household favorites",
    !all('#sheet [data-a^="channel:"]').some((x) => !x.disabled),
  );
  await act("keypad");
  for (const x of [2, "-", 1]) await act("digit:" + x);
  check("direct subchannel entry", $("#channel").value === "2-1");
  await act("tune:atrium");
  check("channel request accepted", cmd() === "channel" && $(".track").textContent.includes("2-1"));
  const before = trace.length;
  $("#channel").value = "4-";
  await act("tune:atrium");
  check("invalid entry does not send", trace.length === before);
  $("#channel").value = "7-3";
  await act("tune:atrium");
  await act("channel:atrium:2-1");
  check(
    "Last uses previously requested station",
    ui.tuned.atrium.last === "7-3" && ui.tuned.atrium.current === "2-1",
  );
  await act("key:atrium:live:channel_up");
  check("channel step request", cmd() === "channel_up");
  await act("stations:atrium");
  check("no guessed number after a channel step", $("#stationNumber").value === "");
  await act("back");
  await act("channel:atrium:2-1");
  await act("stations:atrium");
  check("favorites form starts on the requested subchannel", $("#stationNumber").value === "2-1");
  const savedCount = trace.length;
  $("#stationNumber").value = "3-";
  await act("saveStation:atrium");
  check("incomplete favorites blocked", trace.length === savedCount);
  $("#stationNumber").value = "2.1";
  $("#stationName").value = "Kitchen & <Local>";
  await act("saveStation:atrium");
  check(
    "safe shared name with punctuation",
    has("editStation:atrium:2.1") &&
      $("#sheet").textContent.includes("Kitchen & <Local>") &&
      !$("#sheet local"),
  );
  await act("editStation:atrium:2.1");
  check(
    "both station editing actions visible",
    has("renameStation:atrium:2.1") && has("removeStation:atrium:2.1"),
  );
  await act("renameStation:atrium:2.1");
  $("#stationName").value = "New local";
  await act("saveStation:atrium");
  await act("back");
  check(
    "renamed favorite is selectable",
    has("channel:atrium:2.1") && $("#sheet").textContent.includes("New local"),
  );
  await act("stations:atrium");
  await act("editStation:atrium:2.1");
  await act("removeStation:atrium:2.1");
  await act("back");
  check(
    "edits leave the tuner alone and remove the station",
    !av.favorites.length && trace.slice(savedCount).every((t) => t[1] === "favorite"),
  );
  const speaker = "media_player.test_speaker";
  av.audio = { entity: speaker, ir: false };
  put(speaker, "on", { supported_features: 12, volume_level: 0.35, is_volume_muted: false });
  await sync();
  const levelInput = $('#sheet [data-range="volume:atrium"]');
  check("mapped volume reflects HA", levelInput?.value === "35");
  levelInput.value = "26";
  levelInput.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(140);
  check(
    "volume adjustment sends only one speaker request",
    cmd() === "set" &&
      states[speaker].attributes.volume_level === 0.26 &&
      trace.filter((x) => x[1] === "audio").length === 1,
  );
  await act("audio:atrium:mute");
  check("mute shows returned status", !!$("#sheet .volume .muted"));
  av.audio = { entity: "remote.test_speaker", ir: true, mute: false };
  put(av.audio.entity, "on");
  await sync();
  check(
    "IR exposes only mapped commands and no invented volume",
    !$("#sheet .volume input") &&
      !!$('#sheet [data-a="audio:atrium:mute"]:disabled') &&
      !!$('#sheet [data-a="audio:atrium:up"]:enabled'),
  );
  put(av.audio.entity, "unavailable");
  await sync();
  check("offline speaker disabled", !!$("#sheet .volume.locked input:disabled"));
  delete av.audio;
  await sync();
  const delayed = ui.act("start:atrium:apple");
  await wait(100);
  await act("active");
  await act("dismiss");
  await delayed;
  await wait(130);
  check("intervening sheet cancels automatic navigation", !panel());
  const race = ui.act("start:atrium:google");
  await wait(90);
  await act("off:atrium");
  await race;
  await wait(160);
  check("off cancels a pending start", !destination() && !panel());
  const restore = mock.callService;
  mock.callService = async () => {
    throw new Error("synthetic failure");
  };
  await act("start:atrium:apple");
  check(
    "failed start presents Retry and Devices",
    panel() === "recovery" && has("again:atrium") && has("sources:atrium"),
  );
  mock.callService = restore;
  await act("again:atrium");
  check("retry returns to remote", panel() === "remote" && destination() === "apple");
  await act("dismiss");
  await act("off:atrium");
  await act("lights:atrium");
  for (const n of [1, 2]) {
    const e = "light.demo_relay_" + n;
    check(
      "counter " + n + " has switch only",
      has("dev:" + e) && !$('#sheet [data-range="device:' + e + '"]'),
    );
    await act("dev:" + e);
    check(
      "counter " + n + " ignores stale brightness after turn-on",
      ui.level(e) === 100 && !$('#sheet [data-range="device:' + e + '"]'),
    );
    await act("dev:" + e);
    check("counter " + n + " switches off", ui.level(e) === 0);
  }
  check("adjacent dimmer retains slider", !!$('#sheet [data-range="device:light.demo_arch"]'));
  const snap = snapshot();
  await act("light:atrium:calm");
  await act("light:atrium:movie");
  await act("light:atrium:movie");
  check("preset chain restores original levels", snapshot() === snap && !d.moods.atrium);
  await act("light:atrium:calm");
  await act("dev:light.demo_arch");
  check("manual override invalidates restore", !d.moods.atrium);
  await act("light:atrium:max");
  const atrium = ui.level("light.demo_panel");
  await act("zlight:atrium:off:Kitchen");
  check(
    "Kitchen off leaves atrium lights unchanged",
    atrium > 0 && ui.level("light.demo_panel") === atrium && ui.level("light.demo_arch") === 0,
  );
  const prior = ui.state("fan.demo_atrium");
  await act("dev:fan.demo_atrium");
  await act("light:atrium:off");
  check("light group excludes fan motor", ui.state("fan.demo_atrium") !== prior);
  check("off hides inactive dimmer", $('#scene [data-range="mix:atrium"]') === null);
  await act("dismiss");
  await act("go:den");
  await act("destination:den");
  check(
    "den has Focus and separate equipment",
    has("light:den:focus") &&
      !has("light:den:movie") &&
      has("dev:switch.demo_desk") &&
      !has("pick:den"),
  );
  await act("go:studio");
  await act("destination:studio");
  check(
    "studio three zones exclude nearby",
    ["Theater", "Billiards", "Wet Bar"].every((s) =>
      $("#sheet").innerText.toLowerCase().includes(s.toLowerCase()),
    ) && !has("dev:light.demo_lobby"),
  );
  await act("pick:studio");
  check("sleeping manual player is disabled", $('#sheet [data-a="start:studio:apple"]').disabled);
  await act("go:loft");
  await act("pick:loft");
  check("Loft supports approved wake", !$('#sheet [data-a="start:loft:apple"]').disabled);
  await act("go:rooms");
  const search = $("#q");
  search.value = "Kitchen";
  search.dispatchEvent(new Event("input", { bubbles: true }));
  check(
    "room search scopes results",
    all(".results .room-card").length === 1 && has("room:galley"),
  );
  await act("clear");
  check("directory reset", all(".results .room-card").length > 3);
  await act("go:security");
  check("security names open class", $(".note").textContent.includes("1 window open"));
  await act("security:windows");
  check("security read-only", !$('#sheet [data-a^="dev:"]') && !$('#sheet [data-a^="light:"]'));
  await act("go:apps");
  check("dock Apps leaves previous sheet", !panel() && ui.page === "apps" && has("app:5"));
  await act("app:5");
  await act("history");
  check("history records operations", all("#sheet details").length > 0);
  await act("back");
  check("return to diagnostics", panel() === "setup");
  await act("home");
  check("Home returns to last scene", ui.page === "loft" && !panel());
  await act("weather");
  check(
    "hourly and daily forecasts",
    all(".wx-hour").length === 24 && all(".day-row").length === 7,
  );
  await act("forecastPage:1");
  check("hourly pane is navigable", $(".hourly").scrollLeft > 10);
  await act("dismiss");
  await act("go:apps");
  await act("app:2");
  check(
    "climate groups and per-location chart choices",
    has("trend:compare") && has("trend:row:0"),
  );
  await act("trend:row:0");
  check(
    "climate trend loads on demand",
    !!$('[aria-label="Recorded trend"]') && $("#sheet").textContent.includes("72"),
  );
  await act("series:1");
  check(
    "humidity can be selected without a second graph",
    all('[aria-label="Recorded trend"]').length === 1,
  );
  await act("back");
  await act("trend:compare");
  check(
    "90 day outdoor comparison includes low, mean and high",
    all('[aria-label="Recorded trend"] path').length === 4 &&
      $("#sheet").textContent.includes("Mean"),
  );
  await act("dismiss");
  await act("app:3");
  await act("trend:air:0");
  check("AIR-1 chart has one series", all('[aria-label="Recorded trend"] path').length === 1);
  await act("back");
  await act("trend:air:0:1");
  check("selecting a different metric charts that value", ui.chartIndex === 1);
  await act("dismiss");
  const oldWS = mock.callWS;
  mock.callWS = async (msg) => (msg.type.startsWith("recorder/") ? {} : oldWS(msg));
  await act("trend:air:0");
  check(
    "recorder missing degrades to empty history",
    $("#sheet").textContent.includes("No recorded history"),
  );
  mock.callWS = oldWS;
  await act("dismiss");
  await act("go:atrium");
  await act("readings:atrium");
  check(
    "two distinct Living Room occupancy readings",
    $("#sheet").textContent.includes("Living Room Occupancy") &&
      $("#sheet").textContent.includes("Kitchen Occupancy"),
  );
  await act("dismiss");
  await act("go:security");
  await act("security:occupancy");
  check("four occupancy rooms", d.pages.security.groups.occupancy.length === 4);
  d.occupancy["@occupancy/galley"] = "unknown";
  d.occupancy["@occupancy/atrium"] = "on";
  await sync();
  check(
    "missing occupancy is unknown, occupied room counted once",
    $("#sheet").textContent.includes("Unknown") &&
      $("#sheet").textContent.includes("Occupied") &&
      ui.status(d.pages.security.groups.occupancy, "occupancy") === "1 occupied · 1 unknown",
  );
  d.occupancy["@occupancy/galley"] = "off";
  d.occupancy["@occupancy/atrium"] = "off";
  await sync();
  await act("dismiss");
  await act("go:atrium");
  await act("light:atrium:default");
  await act("active");
  check(
    "running devices and lights list",
    has("checklist") && $("#sheet").textContent.includes("Washing machine"),
  );
  const priorFan = ui.state("fan.demo_atrium");
  await act("checklist");
  const count = trace.length;
  put("light.demo_fixture_04", "on");
  await act("approvedLights");
  check("a changed list cancels without sending", trace.length === count && panel() === "active");
  await act("checklist");
  await act("approvedLights");
  check(
    "confirmed list only affects listed lights",
    !ui.listedLights().length && ui.state("fan.demo_atrium") === priorFan,
  );
  await act("dismiss");
  d.issues = [{ name: "Repair simulation", detail: "Synthetic issue" }];
  await sync();
  await act("active");
  check(
    "active repair visible without external links",
    !!$(".alert") && $("#sheet").textContent.includes("Repair simulation") && !$("#sheet a"),
  );
  d.issues = [];
  await sync();
  check(
    "resolved repair clears automatically",
    !$(".alert") && !$("#sheet").textContent.includes("Repair simulation"),
  );
  await act("dismiss");
  await act("go:atrium");
  await act("start:atrium:apple");
  d.admin = false;
  d.controls = false;
  d.pages.apps.items = d.pages.apps.items.filter((x) => x.sheet !== "setup");
  Object.values(d.devices).forEach((x) => (x.control = false));
  await sync();
  check(
    "viewer cannot use remote or AV off",
    $(".pad").disabled &&
      $(".link-off").disabled &&
      all(".remoteBtns button").every((x) => x.disabled),
  );
  await act("go:apps");
  check("diagnostics hidden from viewer", !has("app:5"));
  check(
    "only Ensemble services simulated",
    trace.every((x) => x[0] === "ensemble"),
  );
  return { groups, errors, simulatedCalls: trace.length };
};
