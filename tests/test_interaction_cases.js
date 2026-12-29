// Playwright runs this function in the offline page. Each check records a result so later
// controls can be tested even if one comparison failed.
async () => {
  const groups = [],
    errors = [],
    trace = [];
  // Record both successes and failures. The Python runner fails the suite if the error list
  // contains any labels.
  const check = (tag, ok) => {
    groups.push({ tag, pass: Boolean(ok) });
    if (!ok) errors.push(tag);
  };
  const $ = ui.$;
  // Observe the card. Never send another command while waiting for the first.
  const until = async (ready, label) => {
    const deadline = performance.now() + 5000;
    while (!ready()) {
      if (performance.now() >= deadline) throw Error("Timed out waiting for " + label);
      await new Promise(requestAnimationFrame);
    }
  };
  const painted = async () => {
    await new Promise(requestAnimationFrame);
    await until(() => !ui.update && !ui.busy && !ui.exit && !ui.settling, "dashboard redraw");
  };
  // Keep the full observation window for delayed or duplicate side effects.
  const observe = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Turn the matching elements into an array so tests can count them and compare their order.
  const all = (s) => Array.from(ui.shadowRoot.querySelectorAll(s));
  // Look for an action by its stable ID rather than the translated label.
  const has = (a) => !!$('[data-a="' + a + '"]');
  // Run the same action handler that a button would use, then let the browser repaint.
  const act = async (a) => {
    await ui.act(a);
    await painted();
  };
  // Pull a fresh copy from the mock server after changing our simulated device states.
  const sync = async () => {
    await ui.sync();
    await painted();
  };
  // Read the menu at the top of the stack and the active player for the home scene.
  const panel = () => ui.stack.at(-1)?.[0],
    destination = () => ui.media(home).dest;
  const [home, bedroom, office, lounge] = d.order;
  const primary = d.pages[home],
    av = primary.av;
  const modern = d.discovery;
  const setup = "setup";
  const studyName = modern && d.artwork.youtube ? d.pages[office].title : "The Study";
  const loungeName = modern && d.artwork.youtube ? d.pages[lounge].title : "The Lounge";
  // Stage a fresh state report while keeping any attributes that this case did not change.
  const put = (id, state, props = {}) =>
    (states[id] = {
      state,
      attributes: { ...states[id]?.attributes, ...props },
    });
  // Record each command before forwarding it to the simulator. The tests can now check what was
  // sent as well as what appeared.
  const savedService = mock.callService.bind(mock);
  mock.callService = async (domain, service, data) => {
    trace.push([domain, service, data.room, data.command, data.operation]);
    return savedService(domain, service, data);
  };
  const list = Object.keys(primary.lighting);
  // Compare all the starting light levels with the levels after a preset is restored.
  const snapshot = () => list.map((id) => ui.level(id)).join();
  // The most recent trace entry stores the remote command in its fourth slot.
  const cmd = () => trace.at(-1)?.[3],
    noChange = trace.length;
  check("entry opens The Mainstay", ui.page === home && $("h1").textContent === "The Mainstay");
  check(
    "all four public scene titles and order",
    d.order
      .slice(0, 4)
      .map((k) => d.pages[k].title)
      .join("|") === ["The Mainstay", "The Retreat", studyName, loungeName].join("|"),
  );
  check(
    "readable demo names",
    Object.entries(d.devices).every(([id, device]) => id !== device.name),
  );
  check("only one page at rest", all(".slide").length === 1);
  check("photos load for all seven pages", Object.keys(ui.urls).length === 7);
  check("no simulated volume reading", !$(".ent .volume"));
  check(
    "floating Now Playing",
    !!$(".play-slot .playing .word :is(svg,.service-name)") &&
      $(".playing").textContent.includes("The Living Ocean"),
  );
  check(
    "correct Nearby list",
    all(".near")
      .map((x) => x.textContent)
      .join("|") === "Foyer|Kitchen|Dining Room|Outside",
  );
  // The public example controls its display names, floors and ordered shortcuts in YAML.
  const scenes = [
    [home, "The Mainstay", "Main", "Living Room|Kitchen", "Foyer|Kitchen|Dining Room|Outside"],
    [bedroom, "The Retreat", "Upstairs", "Master Bedroom", "Foyer|Outside"],
    [office, studyName, "Main", "Office", "Foyer|Outside"],
    [
      lounge,
      loungeName,
      "Basement",
      modern && Object.keys(d.pages[lounge].lighting).length === 6
        ? "Theater|Billiards|Wet Bar|Entry"
        : "Theater|Billiards|Wet Bar",
      "Outside|Foyer",
    ],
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
  await act(`remote:${home}`);
  const grabHandle = $(".grab");
  await ui.sync(true);
  await painted();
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
    "supported four-action order",
    all(".remoteBtns button")
      .map((x) => x.ariaLabel)
      .join() === "Back,Home,Pause,Keyboard",
  );
  check("no placeholder for voice", !$('.remoteBtns [aria-label="Voice unavailable"]:disabled'));
  // Look for a relative step control with the correct resting readout.
  const hasStepSlider = (readout = "0 steps") => {
    const slider = $(`#sheet input[data-range="volumeSteps:${home}"]:enabled`);
    const value = $(".volume output")?.value;
    return (
      slider?.type === "range" &&
      slider.min === "-5" &&
      slider.max === "5" &&
      slider.value === "0" &&
      value === readout &&
      !$(".volume .step") &&
      !has(`audio:${home}:up`) &&
      !has(`audio:${home}:down`)
    );
  };
  // Exercise the projected endpoint without sending a volume command.
  if (av.audio) {
    const priorAudio = av.audio;
    const audio = states[priorAudio.entity]?.attributes || {};
    if (priorAudio.fallback) check("TV fallback stays in this scene", priorAudio.entity === av.tv);
    const level =
      !priorAudio.ir &&
      Number.isFinite(audio.volume_level) &&
      audio.volume_level >= 0 &&
      audio.volume_level <= 1;
    if (level && audio.supported_features & 4)
      check(
        "mapped preview audio shows its own starting level",
        $("#sheet .volume input")?.value === String(Math.round(100 * audio.volume_level)),
      );
    else if (priorAudio.ir || audio.supported_features & 1024) {
      const readout =
        !priorAudio.ir && audio.is_volume_muted
          ? "Muted"
          : level
            ? Math.round(audio.volume_level * 100) + "%"
            : "0 steps";
      check("step-only audio uses a centered slider", hasStepSlider(readout));
    } else if (!(audio.supported_features & 8))
      check("unsupported audio hidden", !$("#sheet .volume"));
    delete av.audio;
    await sync();
    check("unsupported audio hidden", !$("#sheet .volume"));
    av.audio = priorAudio;
    await sync();
  } else check("unsupported audio hidden", !$("#sheet .volume"));
  check("AV-only shutdown label", !!$(".link-off") && !$("#sheet").innerText.includes("Room Off"));
  await act(`pick:${home}`);
  check("remote Apps opens current room picker", panel() === "pick" && ui.stack.at(-1)[1] === home);
  check(
    "live is first full-width input",
    $(".sources").firstElementChild.classList.contains("full") &&
      $(".sources").firstElementChild.clientWidth > $(".sources").clientWidth * 0.95,
  );
  check(
    "complete ordered app grid",
    all(".stream button")
      .map((el) => el.ariaLabel)
      .join("|") ===
      (modern
        ? "YouTube|Paramount+|Netflix|Apple TV|Disney+|Peacock|Tablo|Prime Video|Pluto TV|HBO Max|Tubi"
        : "YouTube|Netflix|Apple TV|Disney+|Prime Video"),
  );
  // Check the same controls through the picker and the remote. A label alone cannot prove which
  // device receives the action.
  check(
    "ordered input rows",
    all(".sources button")
      .map((el) => el.dataset.a.split(":").at(-1))
      .join("|") ===
      (modern
        ? "live|apple|google|switch|nex|cast|airplay"
        : "live|apple|google|arcade|cast|airplay"),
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
  await act(`via:${home}:youtube`);
  check(
    "YouTube offers both supported players",
    all(`#sheet button[data-a^="start:${home}:youtube:"]`).length === 2,
  );
  await act("back");
  await act(`via:${home}:netflix`);
  check(
    "one-player override excludes unsupported device",
    !has(`start:${home}:netflix:google`) && has(`start:${home}:netflix:apple`),
  );
  await act("back");
  await act("back");
  check("picker Back returns one level", panel() === "remote");
  await act(`keyboard:${home}:apple`);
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
  await act(`key:${home}:apple:ok`);
  check("stale key discarded", trace.length === noChange);
  put(av.tv, "on", { source: "HDMI4" });
  await sync();
  // A running game needs an explicit decision. Check cancellation first, then test a confirmed
  // change.
  check("gaming source has no media keys", !$(".pad") && !$(".remoteBtns") && panel() === "remote");
  await act(`off:${home}`);
  check("game interruption asks first", panel() === "confirm" && trace.length === noChange);
  await act("back");
  check("cancelling keeps gaming untouched", destination() === (modern ? "nex" : "arcade"));
  await act(`start:${home}:apple`);
  await act(modern ? `proceed:${home}:nex` : `proceed:${home}:arcade`);
  check("explicit confirmation changes input", destination() === "apple");
  put(av.tv, "off");
  await sync();
  check("confirmed off closes remote", !panel());
  put(av.tv, "on", { source: "HDMI1" });
  await sync();
  check("physical start never opens closed sheet", !panel());
  await act(`start:${home}:google`);
  await act(`start:${home}:youtube`);
  check("compatible active Google player stays selected", destination() === "google");
  await act(`start:${home}:netflix`);
  check("forced switch waits for consent", panel() === "confirm" && destination() === "google");
  await act("back");
  check("switch cancellation keeps current input", destination() === "google");
  await act(`start:${home}:netflix`);
  await act(`proceed:${home}:google`);
  check("Apple-only app changes input", destination() === "apple");
  await act(`start:${home}:youtube:google`);
  check("override also checks for interruption", panel() === "confirm");
  await act(`proceed:${home}:apple`);
  check("one-off player override honored", destination() === "google");
  await act(`start:${home}:airplay`);
  check("AirPlay selects Apple Home", destination() === "apple" && !ui.media(home).title);
  await act(`start:${home}:cast`);
  check("Cast selects Google Home", destination() === "google" && !ui.media(home).title);
  const original = snapshot();
  await act(`off:${home}`);
  check(
    "entertainment off leaves lights alone",
    snapshot() === original && !panel() && !destination(),
  );
  // Start without awaiting the result so the test can observe the intermediate screen.
  const start = ui.act(`start:${home}:youtube`);
  await until(() => d.pending[home] === "youtube", "pending YouTube launch");
  check(
    "pending label and selected icon replace stale media",
    $(".ent-title").textContent.includes("Starting YouTube") &&
      !!$('.playing:disabled .media-icon[data-app="youtube"]') &&
      $(".playing").textContent.includes("Starting YouTube") &&
      !panel(),
  );
  await start;
  await painted();
  check(
    "idle prefers Apple TV and opens requester remote",
    destination() === "apple" && panel() === "remote",
  );
  await act(`start:${home}:live`);
  check("live keypad replaces touch surface", !$(".pad") && has("keypad") && !$("#channel"));
  check(
    "no invented household favorites",
    !all('#sheet [data-a^="channel:"]').some((x) => !x.disabled),
  );
  await act("keypad");
  // Keep the dash between the main channel and its subchannel. Invalid input must leave the
  // command count unchanged.
  for (const x of [2, "-", 1]) await act("digit:" + x);
  check("direct subchannel entry", $("#channel").value === "2-1");
  await act(`tune:${home}`);
  check("channel request accepted", cmd() === "channel" && $(".track").textContent.includes("2-1"));
  const before = trace.length;
  $("#channel").value = "4-";
  await act(`tune:${home}`);
  check("invalid entry does not send", trace.length === before);
  $("#channel").value = "7-3";
  await act(`tune:${home}`);
  await act(`channel:${home}:2-1`);
  check(
    "Last uses previously requested station",
    ui.tuned[home].last === "7-3" && ui.tuned[home].current === "2-1",
  );
  await act(`key:${home}:live:channel_up`);
  check("channel step request", cmd() === "channel_up");
  await act(`stations:${home}`);
  check("no guessed number after a channel step", $("#stationNumber").value === "");
  await act("back");
  await act(`channel:${home}:2-1`);
  await act(`stations:${home}`);
  check("favorites form starts on the requested subchannel", $("#stationNumber").value === "2-1");
  const savedCount = trace.length;
  $("#stationNumber").value = "3-";
  await act(`saveStation:${home}`);
  check("incomplete favorites blocked", trace.length === savedCount);
  $("#stationNumber").value = "2.1";
  $("#stationName").value = "Kitchen & <Local>";
  await act(`saveStation:${home}`);
  check(
    "safe shared name with punctuation",
    has(`editStation:${home}:2.1`) &&
      $("#sheet").textContent.includes("Kitchen & <Local>") &&
      !$("#sheet local"),
  );
  await act(`editStation:${home}:2.1`);
  check(
    "both station editing actions visible",
    has(`renameStation:${home}:2.1`) && has(`removeStation:${home}:2.1`),
  );
  await act(`renameStation:${home}:2.1`);
  $("#stationName").value = "New local";
  await act(`saveStation:${home}`);
  await act("back");
  check(
    "renamed favorite is selectable",
    has(`channel:${home}:2.1`) && $("#sheet").textContent.includes("New local"),
  );
  await act(`stations:${home}`);
  await act(`editStation:${home}:2.1`);
  await act(`removeStation:${home}:2.1`);
  await act("back");
  check(
    "edits leave the tuner alone and remove the station",
    !av.favorites.length && trace.slice(savedCount).every((t) => t[1] === "favorite"),
  );
  // Give the scene a simulated speaker with feedback so the slider can be compared with the
  // reported level.
  const speaker = "media_player.test_speaker";
  av.audio = { entity: speaker, ir: false };
  put(speaker, "on", { supported_features: 12, volume_level: 0.35, is_volume_muted: false });
  await sync();
  const levelInput = $(`#sheet [data-range="volume:${home}"]`);
  check("mapped volume reflects HA", levelInput?.value === "35");
  levelInput.value = "26";
  levelInput.dispatchEvent(new Event("change", { bubbles: true }));
  await observe(140);
  check(
    "volume adjustment sends only one speaker request",
    cmd() === "set" &&
      states[speaker].attributes.volume_level === 0.26 &&
      trace.filter((x) => x[1] === "audio").length === 1,
  );
  await act(`audio:${home}:mute`);
  check("mute shows returned status", !!$("#sheet .volume .muted"));
  av.audio = { entity: "remote.test_speaker", ir: true, mute: false };
  put(av.audio.entity, "on");
  await sync();
  check(
    "IR exposes only mapped commands and no invented volume",
    hasStepSlider() && !has(`audio:${home}:mute`),
  );
  put(av.audio.entity, "unavailable");
  await sync();
  check(
    "offline speaker explained",
    !$("#sheet .volume") && $("#sheet").textContent.includes("temporarily unavailable"),
  );
  delete av.audio;
  await sync();
  // Interrupt a slow launch by leaving its menu. The late result must respect where the user
  // went.
  const delayed = ui.act(`start:${home}:apple`);
  await until(() => d.pending[home] === "apple", "pending Apple TV launch");
  await act("active");
  await act("dismiss");
  await delayed;
  await observe(130);
  check("intervening sheet cancels automatic navigation", !panel());
  const race = ui.act(`start:${home}:google`);
  await until(() => d.pending[home] === "google", "pending Google TV launch");
  await act(`off:${home}`);
  await race;
  await observe(160);
  check("off cancels a pending start", !destination() && !panel());
  const restore = mock.callService;
  mock.callService = async () => {
    throw new Error("synthetic failure");
  };
  await act(`start:${home}:apple`);
  check(
    "failed start presents Retry and Devices",
    panel() === "recovery" && has(`again:${home}`) && has(`sources:${home}`),
  );
  mock.callService = restore;
  await act(`again:${home}`);
  check("retry returns to remote", panel() === "remote" && destination() === "apple");
  await act("dismiss");
  await act(`off:${home}`);
  await act(`lights:${home}`);
  for (const btn of all("#sheet .disclose[aria-expanded=false]")) await act(btn.dataset.a);
  for (const n of [1, 2]) {
    const e = list[n + 5];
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
  check("adjacent dimmer retains slider", !!$('#sheet [data-range="device:' + list[4] + '"]'));
  // Record the starting levels before trying several presets. Restore should return to the
  // original values.
  const snap = snapshot();
  await act(`light:${home}:calm`);
  await act(`light:${home}:movie`);
  await act(`light:${home}:movie`);
  check("preset chain restores original levels", snapshot() === snap && !d.moods[home]);
  await act(`light:${home}:calm`);
  await act("dev:" + list[4]);
  check("manual override invalidates restore", !d.moods[home]);
  await act(`light:${home}:max`);
  const atrium = ui.level(list[0]);
  await act(`zlight:${home}:off:Kitchen`);
  check(
    "Kitchen off leaves atrium lights unchanged",
    atrium > 0 && ui.level(list[0]) === atrium && ui.level(list[4]) === 0,
  );
  const prior = ui.state(primary.fan);
  await act("dev:" + primary.fan);
  await act(`light:${home}:off`);
  check("light group excludes fan motor", ui.state(primary.fan) !== prior);
  const idleDimmer = $(`#scene [data-range="mix:${home}"]`);
  const canStart = list.some((id) => {
    const x = primary.lighting[id];
    return x.dim && !d.devices[id]?.on_off_only && (x.starter === "native" || x.starter > 0);
  });
  check(
    "off dimmer only targets configured starters",
    canStart === !!idleDimmer && (!idleDimmer || +idleDimmer.value === +idleDimmer.min),
  );
  await act("dismiss");
  await act(`go:${office}`);
  await act(`destination:${office}`);
  check(
    "den has Focus and separate equipment",
    has(`light:${office}:focus`) &&
      !has(`light:${office}:movie`) &&
      has("dev:switch.demo_desk") &&
      !has(`pick:${office}`),
  );
  await act(`go:${lounge}`);
  await act(`destination:${lounge}`);
  check(
    "studio three zones exclude nearby",
    ["Theater", "Billiards", "Wet Bar"].every((s) =>
      $("#sheet").innerText.toLowerCase().includes(s.toLowerCase()),
    ) && !has("dev:light.demo_lobby"),
  );
  if (modern) {
    for (const field of ["apple", "google"]) put(d.pages[lounge].av[field], "off");
    await sync();
  }
  await act(`pick:${lounge}`);
  check(
    "sleeping manual player is disabled",
    $(`#sheet [data-a="start:${lounge}:apple"]`).disabled,
  );
  await act(`go:${bedroom}`);
  await act(`pick:${bedroom}`);
  check("Loft supports approved wake", !$(`#sheet [data-a="start:${bedroom}:apple"]`).disabled);
  await act("go:rooms");
  // Search and clear the room directory. A temporary filter should leave the underlying room
  // list intact.
  const search = $("#q");
  search.value = "Kitchen";
  search.dispatchEvent(new Event("input", { bubbles: true }));
  check(
    "room search scopes results",
    all(".results .room-card").length === 1 && has(modern ? "room:kitchen" : "room:galley"),
  );
  await act("clear");
  check("directory reset", all(".results .room-card").length > 3);
  await act("go:security");
  check(
    "security names open class",
    ui.securitySummary(ui.d.pages.security).includes("1 window open") &&
      $(".recent-entry").textContent.includes(ui.latestActivity(ui.d.pages.security)),
  );
  await act("security:windows");
  check("security read-only", !$('#sheet [data-a^="dev:"]') && !$('#sheet [data-a^="light:"]'));
  await act("go:apps");
  check("dock Apps leaves previous sheet", !panel() && ui.page === "apps" && has(setup));
  await act(setup);
  await act("history");
  check("history records operations", all("#sheet details").length > 0);
  await act("back");
  check("return to diagnostics", panel() === "setup");
  await act("home");
  check("Home returns to last scene", ui.page === bedroom && !panel());
  await act("weather");
  check(
    "hourly and daily forecasts",
    all(".wx-hour").length > 0 &&
      all(".wx-hour").length ===
        ui.forecast.hourly.filter((x) => Date.parse(x.datetime) > Date.now()).length &&
      all(".day-row").length === 7,
  );
  await act("forecastPage:1");
  check("hourly pane is navigable", $(".hourly").scrollLeft > 10);
  await act("dismiss");
  await act("go:apps");
  await act(modern ? "app:0" : "app:2");
  check(
    "climate groups and per-location chart choices",
    has("trend:compare") === !modern && has(modern ? "climateRoom:kitchen" : "trend:row:0"),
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
  // Area profiles and older indexed profiles locate their environmental readings differently.
  if (modern) {
    await act("floorPlot:Main:temp");
    check("Outside defaults to off", !!$(".outside") && !$(".chartArea path[stroke-dasharray]"));
    await act($(".outside").dataset.a);
    check(
      "Floor comparison replaces the fixed pairing",
      !!$(".chartArea") && !!$(".chartArea path[stroke-dasharray]"),
    );
  } else {
    await act("trend:compare");
    check(
      "Legacy outdoor comparison includes low, mean and high",
      all('[aria-label="Recorded trend"] path').length === 4 &&
        $("#sheet").textContent.includes("Mean"),
    );
  }
  await act("dismiss");
  await act(modern ? "app:0" : "app:3");
  await act("trend:air:0");
  check("AIR-1 chart has one series", all('.chartArea path[stroke-width="2"]').length === 1);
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
  await act(`go:${home}`);
  await act(`readings:${home}`);
  check(
    "two distinct Living Room occupancy readings",
    $("#sheet").textContent.includes("Living Room Occupancy") &&
      $("#sheet").textContent.includes("Kitchen Occupancy"),
  );
  await act("dismiss");
  await act("go:security");
  await act("security:occupancy");
  check(
    "one entry per occupancy area",
    d.pages.security.groups.occupancy.length === (modern ? Object.keys(d.occupancy).length : 4),
  );
  // Change a simulated occupancy reading to exercise the household summary.
  const kitchen = modern ? "@occupancy/kitchen" : "@occupancy/galley",
    living = modern ? "@occupancy/living_room" : "@occupancy/atrium";
  d.occupancy[kitchen] = "unknown";
  d.occupancy[living] = "on";
  await sync();
  check(
    "missing occupancy is unknown, occupied room counted once",
    $("#sheet").textContent.includes("Unknown") &&
      $("#sheet").textContent.includes("Occupied") &&
      ui.status(d.pages.security.groups.occupancy, "occupancy") === "1 occupied · 1 unknown",
  );
  d.occupancy[kitchen] = "off";
  d.occupancy[living] = "off";
  await sync();
  await act("dismiss");
  await act(`go:${home}`);
  await act(`light:${home}:default`);
  await act("active");
  check(
    "running devices and lights list",
    has("checklist") && $("#sheet").textContent.includes("Washing machine"),
  );
  const priorFan = ui.state(primary.fan);
  await act("checklist");
  // Compare how many commands were sent before and after the set of eligible lights changes.
  const count = trace.length;
  put(list[3], "on");
  await act("approvedLights");
  check("a changed list cancels without sending", trace.length === count && panel() === "active");
  await act("checklist");
  await act("approvedLights");
  check(
    "confirmed list only affects listed lights",
    !ui.listedLights().length && ui.state(primary.fan) === priorFan,
  );
  await act("dismiss");
  d.issues = [{ name: "Repair simulation", detail: "Synthetic issue" }];
  await sync();
  await act("setup");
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
  await act(`go:${home}`);
  await act(`start:${home}:apple`);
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
  // Look at the same setup controls again from a viewer account.
  check("diagnostics hidden from viewer", !has(setup));
  check(
    "only Ensemble services simulated",
    trace.every((x) => x[0] === "ensemble"),
  );
  return { groups, errors, simulatedCalls: trace.length };
};
