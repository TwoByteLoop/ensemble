/*
 * The household projection contains only action keys and authorized entity IDs.
 * Only the administrator's private Studio session can read or edit command values.
 */
const AUDIO_COMMANDS = {
  up: "Volume Up", down: "Volume Down", mute: "Mute",
  power_on: "Power On", power_off: "Power Off",
  tv_input: "Television Input", music_input: "Music Input",
  normal: "Normal", night: "Night", bass: "Bass+",
};
const AUDIO_TYPES = {ha: "Home Assistant", ir: "Infrared", external: "External Audio"};
const AUDIO_SOURCES = {
  media_player: "Media player", remote: "Configured remote",
  script: "Home Assistant script", button: "Button",
};

function audioReady(card, id, command) {
  if (!id) return false;
  const state = card.state(id);
  if (!state || state === "unavailable" || (state === "unknown" && !id.startsWith("button.")))
    return false;
  if (!id.startsWith("media_player.")) return true;
  const a = card.attr(id), flags = a.supported_features;
  if (command === "power_on") return !!(flags & 128);
  if (command === "power_off") return !!(flags & 256);
  if (!awake(state)) return false;
  if (command === "mute") return !!(flags & VOLUME_MUTE) && typeof a.is_volume_muted === "boolean";
  if (command === "up" || command === "down")
    return !!(flags & VOLUME_STEP) || !!(flags & VOLUME_SET) && hasAudioLevel(a);
  return command.endsWith("_input") ? !!(flags & 2048) : !!(flags & 65536);
}

function hasAudioLevel(attrs) {
  return Number.isFinite(attrs.volume_level) && attrs.volume_level >= 0 && attrs.volume_level <= 1;
}

/** Use the existing spring-centered slider and release handler for relative commands. */
function sharedVolume(card, sceneId, endpoint) {
  const routes = endpoint.routes;
  const paused = card.media(sceneId).pending;
  const usable = key => !paused && audioReady(card, routes[key], key);
  const up = usable("up"), down = usable("down"), mute = usable("mute");
  const feedback = up && down && routes.up === routes.down && routes.up.startsWith("media_player.")
    ? card.attr(routes.up) : null;
  const level = feedback && hasAudioLevel(feedback) ? Math.round(feedback.volume_level * 100) : null;
  const muted = mute && routes.mute.startsWith("media_player.") && card.attr(routes.mute).is_volume_muted;
  const idle = muted ? "Muted" : level === null ? volumeStepText(0) : level + "%";
  const toggle = mute ? renderButton(
    "audio:" + sceneId + ":mute",
    renderIcon(muted ? "mute" : "volume", 22) + (up || down ? "" : muted ? "Unmute" : "Mute"),
    muted ? "muted" : "", muted ? "Unmute" : "Toggle mute",
  ) : "";
  let adjust = "";
  if (level !== null && feedback.supported_features & VOLUME_SET)
    adjust = range("volume:" + sceneId, level, "Volume") + '<output aria-hidden="true">' + idle + "</output>";
  else if (up || down)
    adjust = volumeStepRange(sceneId, "Volume", idle).replace("<input ",
      '<input data-direction="' + (up && down ? "both" : up ? "up" : "down") + '" ');
  if (!toggle && !adjust)
    return '<div class="audio-status" role="status">' + renderIcon("volume", 20) +
      "<span>" + (paused ? "Volume paused while switching" : "Volume controls unavailable") + "</span></div>";
  return '<div class="volume' + (muted ? " is-muted" : "") + '">' + toggle + adjust + "</div>";
}

function sharedAudioExtras(card, sceneId) {
  const audio = card.d.pages[sceneId]?.av?.audio;
  if (!audio?.routes || !card.d.controls) return "";
  const actions = Object.keys(AUDIO_COMMANDS).slice(3).filter(key => audio.routes[key]);
  if (!actions.length) return "";
  const pending = card.media(sceneId).pending;
  return '<details class="audioMore"><summary>' + renderIcon("volume", 18) +
    escapeHtml(audio.name) + "</summary><div>" + actions.map(key => renderButton(
      "audio:" + sceneId + ":" + key, AUDIO_COMMANDS[key], "", AUDIO_COMMANDS[key],
      !!pending || !audioReady(card, audio.routes[key], key),
    )).join("") + "</div></details>";
}

/** Shared by Backstage and Compose. The scene itself remains a private draft during saves. */
class AudioSystemsEditor {
  get audioSystems() {
    return this.s.common.audio_systems || {};
  }

  audioHome() {
    this.page("Backstage", "Audio Systems", "Set up a system once and use it across your scenes.",
      () => this.close(), "Backstage");
    const items = Object.entries(this.audioSystems).sort((a,b) => a[1].name.localeCompare(b[1].name));
    const back = () => this.audioHome();
    this.mount(items.map(([id,s]) => this.row(s.name,
      [this.s.areas[s.room], AUDIO_TYPES[s.type]].filter(Boolean).join(" · "),
      () => this.editAudio(id, structuredClone(s), back), "volume", "Edit",
    )).join("") || "<p>Choose a media player, configure infrared controls or name an external output.</p>",
    this.primary("+ Add Audio System", () => this.addAudio(back)));
  }

  audioSources(domain) {
    return Object.entries(this.e)
      .filter(([id,e]) => id.startsWith(domain + ".") && (!e.reason || e.reason === "Offline"))
      .map(([id,e]) => ({
        id, title: e.name, icon: domain === "remote" ? "remote" : "volume",
        hint: [this.s.areas[e.area], e.sender || e.platform, e.reason].filter(Boolean).join(" · "),
      }))
      .sort((a,b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  }

  addAudio(done) {
    this.page("Audio Systems", "Add Audio System", "How does your sound system connect?", () => done());
    const descriptions = {
      ha: "Choose a media player and its supported controls.",
      ir: "Use scripts, buttons or a configured remote.",
      external: "Name an output without setting up controls.",
    };
    this.mount(Object.entries(AUDIO_TYPES).map(([type, title]) =>
      this.row(title, descriptions[type], () => {
        const id = "audio_" + crypto.getRandomValues(new Uint32Array(2)).join("_");
        const room = this.d?.areas[0];
        const system = {type, name: "", maps: {}};
        if (room) system.room = room;
        if (type === "ir") system.sender = "Managed by Home Assistant";
        this.editAudio(id, system, done);
      }, type === "ir" ? "remote" : "volume"),
    ).join(""), this.btn("Cancel", () => done(), "soft"));
  }

  audioDescription(route) {
    if (!route) return "Not mapped";
    const id = route.target;
    return [
      AUDIO_SOURCES[id.split(".")[0]], this.e[id]?.name || id,
      route.device, route.value, this.e[id]?.reason,
    ].filter(Boolean).join(" · ");
  }

  suggestAudio(system, id) {
    const attrs = this.card.attr(id), features = attrs.supported_features || 0;
    if (!system.name) system.name = this.e[id].name;
    if (this.e[id].area) system.room = this.e[id].area;
    const supported = {
      up: features & (VOLUME_SET | VOLUME_STEP), down: features & (VOLUME_SET | VOLUME_STEP),
      mute: features & VOLUME_MUTE,
    };
    for (const [key, available] of Object.entries(supported)) {
      const existing = system.maps[key]?.target;
      if (existing && !existing.startsWith("media_player.")) continue;
      if (available) system.maps[key] = {target: id};
      else delete system.maps[key];
    }
  }

  editAudio(id, system, done, view = {}) {
    const back = () => done();
    const refresh = () => this.editAudio(id, system, done, view);
    const affected = Object.values(this.s.original).filter(scene =>
      scene.av?.systemOut === id || scene.av?.systemVol === id,
    ).map(scene => scene.title);
    this.page("Audio Systems · " + AUDIO_TYPES[system.type], system.name || "Add Audio System",
      "Connect your sound system and fine-tune the controls you’ll use every day.", back, "Cancel");
    this.top = "<span></span><small>ENSEMBLE</small><span></span>";
    let html = this.input("System name", system.name, value => system.name = value, 64);
    const rooms = Object.entries(this.s.areas).map(([id,title]) => ({id,title}))
      .sort((a,b) => a.title.localeCompare(b.title));
    html += this.row("Room", this.s.areas[system.room] || "Any room", () =>
      this.picker("Choose a room", [{id:"", title:"Any room"}, ...rooms], system.room || "",
        selected => { if (selected) system.room = selected; else delete system.room; }, refresh), "rooms");
    if (system.type === "ha") {
      const player = Object.values(system.maps).find(route => route.target.startsWith("media_player."))?.target;
      html += this.row("Media player", this.e[player]?.name || "Select a player", () =>
        this.picker("Choose a player", this.audioSources("media_player"), player,
          selection => this.suggestAudio(system, selection), refresh), "volume") +
        "<p>Choosing a player suggests its supported volume controls. Change any source below.</p>";
    }
    if (system.type === "ir") {
      const senders = [...new Set(Object.values(this.e).map(e => e.sender).filter(Boolean))]
        .sort((a,b) => a.localeCompare(b));
      senders.unshift("Managed by Home Assistant");
      html += this.row("Transmitter", system.sender || senders[0], () =>
        this.picker("Transmitter", senders.map(id => ({id,title:id,icon:"remote"})),
          system.sender, sender => system.sender = sender, refresh), "remote") +
        "<p>Choose the ESPHome device or remote you use for infrared. Each button or remote command must be configured in Home Assistant. Scripts select their own transmitter.</p>";
    }
    if (system.type !== "external") {
      const row = key => {
        const route = system.maps[key];
        const available = route && this.e[route.target] && !this.e[route.target].reason &&
          audioReady(this.card, route.target, key);
        return '<div class="audioMap">' + this.row(AUDIO_COMMANDS[key], this.audioDescription(route),
          () => this.mapAudio(system, key, refresh), "volume") + (route ?
          this.btn("Test", () => this.testAudio(key, route, refresh), "link", !available, "Test " + AUDIO_COMMANDS[key]) : "") +
          "</div>";
      };
      html += this.heading("Volume Controls") + ["up", "down", "mute"].map(row).join("") +
        '<details class="audioExpand" ' + (view.expanded ? "open" : "") +
        "><summary>Additional Controls</summary>" + ["power_on", "power_off", "tv_input", "music_input"].map(row).join("") +
        this.heading("Sound Modes") + ["normal", "night", "bass"].map(row).join("") +
        "<p>Leave automatic switching to Home Assistant.</p></details>";
    }
    html += '<p class="audioSave">' + (affected.length ? "<b>Changes apply to " + escapeHtml(affected.join(" · ")) + ".</b>" : "") +
      "Saving updates this shared system immediately, even if you discard a scene draft. Only Save Scene changes the system a scene uses.</p>";
    this.mount(html, this.btn("Cancel", back, "soft") +
      this.primary("Save Audio System", () => this.saveAudio(id, system, done)));
    const body = this.el.querySelector(".cs-body"), extra = body.querySelector(".audioExpand");
    body.scrollTop = view.scroll || 0;
    body.onscroll = () => view.scroll = body.scrollTop;
    if (extra) extra.ontoggle = () => view.expanded = extra.open;
  }

  mapAudio(system, key, done, draft) {
    const current = system.maps[key];
    const route = draft || structuredClone(current || {target: ""});
    const paired = id => system.sender && this.e[id]?.sender === system.sender;
    const preferred = ["remote", "button"].find(domain =>
      this.audioSources(domain).some(choice => paired(choice.id)));
    const source = route.target.split(".")[0] || (system.type === "ir" ? preferred || "script" : "media_player");
    const refresh = () => this.mapAudio(system, key, done, route);
    this.page("Audio Systems", AUDIO_COMMANDS[key], "Choose the Home Assistant action for this control.", done);
    const types = Object.entries(AUDIO_SOURCES).map(([id,title]) => ({id,title}));
    let html = this.row("Command source", AUDIO_SOURCES[source], () =>
      this.picker("Command source", types, source, domain => {
        if (domain !== source) {
          route.target = domain + ".";
          delete route.device;
          delete route.value;
        }
      }, refresh), "layers");
    const choices = this.audioSources(source);
    if (system.sender) choices.sort((a,b) => Number(paired(b.id)) - Number(paired(a.id)));
    html += this.row(AUDIO_SOURCES[source], this.e[route.target]?.name || "Choose a source", () =>
      this.picker(AUDIO_SOURCES[source], choices, route.target, target => {
        if (target !== route.target) {
          route.target = target;
          delete route.value;
          delete route.device;
        }
      }, refresh), "volume");
    if (!choices.length) html += "<p>No compatible sources found. Configure the command in Home Assistant first.</p>";
    if (source === "remote")
      html += this.input("Device name (optional)", route.device, value => route.device = value, 100) +
        this.input("Saved remote command", route.value, value => route.value = value, 100);
    if (source === "script")
      html += this.input("Command value (optional)", route.value, value => route.value = value, 100) +
        "<p>A shared script can accept a different value for each action in its command variable.</p>";
    if (source === "media_player" && !["up", "down", "mute", "power_on", "power_off"].includes(key)) {
      const input = key.endsWith("_input"), title = input ? "Input" : "Sound mode";
      const list = this.card.attr(route.target)[input ? "source_list" : "sound_mode_list"];
      if (Array.isArray(list) && list.length) {
        html += this.row(title, route.value || "Select", () =>
          this.picker(title, list.map(id => ({id,title:id})), route.value, id => route.value = id, refresh), "layers");
      } else html += this.input(title + " name", route.value, value => route.value = value, 100);
    }
    html += "<p>Only this action runs. Infrared codes stay in Home Assistant.</p>";
    if (current) html += this.btn("Remove mapping", () => {delete system.maps[key]; done();}, "link");
    this.mount(html, this.btn("Cancel", done, "soft") + this.primary("Apply", () => {
      if (!choices.some(choice => choice.id === route.target)) throw Error("Select a source.");
      for (const field of ["value", "device"]) {
        if (!route[field]?.trim()) delete route[field];
        else route[field] = route[field].trim();
      }
      if (!route.value && (source === "remote" || source === "media_player" &&
          ["tv_input","music_input","normal","night","bass"].includes(key)))
        throw Error("Choose a command, input or sound mode.");
      system.maps[key] = route;
      done();
    }));
  }

  testAudio(key, route, done) {
    const title = AUDIO_COMMANDS[key];
    const detail = "<p>" + escapeHtml(this.audioDescription(route)) + "</p>";
    this.page("Audio Systems", "Test " + title + "?", "This sends one command to your equipment now.", done);
    this.mount(detail, this.btn("Cancel", done, "soft") + this.primary("Test", async () => {
      await this.card.studioRequest("-audio-test", {revision: this.s.revision, command: key, route});
      if (!this.current()) return;
      this.page("Audio Systems", "Did the system respond?", "Check the selected device before continuing.", done);
      this.mount(detail, this.btn("Review mapping", done, "soft") + this.primary("Yes", done));
    }));
  }

  async saveAudio(id, system, done) {
    system.name = system.name.trim();
    if (!system.name) throw Error("Enter an audio system name.");
    const {digest, revision} = this.s;
    const payload = {audio_only: id, system, digest, revision};
    const review = await this.card.studioRequest("-review", payload);
    if (!this.current() || !review.token || this.card.d.revision !== revision)
      throw Error("The profile changed. Reopen Audio Systems.");
    // Keep the draft across our own profile activation, never across another editor's change.
    this.applying = true;
    try {
      const saved = await this.card.studioRequest("-apply", payload, review.token);
      if (!this.current()) return;
      await this.card.sync();
      const raw = await this.card.studioRequest("");
      if (!this.current()) return;
      if (raw.revision !== saved.revision || raw.revision !== this.card.d.revision)
        throw Error("The profile changed after saving. Reopen Compose.");
      Object.assign(this.s, {common: raw.common, revision: raw.revision, digest: raw.digest});
      done(id);
    } finally {
      this.applying = false;
    }
  }

  audioSettings(options, back) {
    const av = this.av, systems = this.audioSystems;
    const near = system => this.d.areas.includes(system.room);
    const available = Object.entries(systems).sort(([,a],[,b]) =>
      Number(near(b)) - Number(near(a)) || a.name.localeCompare(b.name));
    const output = av.systemOut || (av.audioOutput === "none" ? "" :
      av.audioOutput?.name ? "named" : av.audioOutput?.player || av.soundbar?.player || av.tv || "");
    const volume = av.systemVol || (av.volumeVia === "none" ? "" :
      av.soundbar?.remote ? "remote" : av.soundbar?.player || av[av.volumeVia || "tv"] || "");
    const assign = (id, physical) => {
      if (physical) {
        if (id === output) return;
        delete av.systemOut;
        delete av.audioOutput;
        if (this.audioSystems[id]) av.systemOut = id;
        else av.audioOutput = id ? {player: id} : "none";
        return;
      }
      if (id === volume) return;
      if (!av.audioOutput && !av.systemOut && output) av.audioOutput = {player: output};
      delete av.systemVol;
      delete av.soundbar;
      delete av.volumeVia;
      if (this.audioSystems[id]) av.systemVol = id;
      else if (!id) av.volumeVia = "none";
      else if (id === av.apple || id === av.google) av.volumeVia = id === av.apple ? "apple" : "google";
      else if (id !== av.tv) av.soundbar = {player: id};
    };
    const resume = () => {
      back();
      this.el.querySelector(".audioConfig")?.scrollIntoView({block:"nearest"});
    };
    const add = physical => this.addAudio(id => {
      if (id && physical !== false) assign(id, true);
      if (id && physical !== true && this.audioSystems[id].type !== "external") assign(id, false);
      resume();
    });
    const choose = physical => {
      const choices = available.filter(([,sys]) => physical || sys.type !== "external")
        .map(([id,sys]) => ({id, title:sys.name, icon:"volume",
          hint:[this.s.areas[sys.room], AUDIO_TYPES[sys.type], near(sys) ? "In this scene" : ""].filter(Boolean).join(" · ")}));
      choices.push(...options);
      if (physical && output === "named") choices.push({id:"named", title:av.audioOutput.name});
      if (!physical && volume === "remote") choices.push({id:"remote", title:"Existing IR remote"});
      choices.push({id:"", title:physical ? "None" : "No volume control"},
        {id:"@add", title:"Add Audio System", icon:"plus"});
      let adding = false;
      this.picker(physical ? "Audio Output" : "Volume Controls", choices, physical ? output : volume,
        id => {if (id === "@add") adding = true; else assign(id, physical);},
        () => adding ? add(physical) : resume());
    };
    const name = id => systems[id]?.name || this.e[id]?.name;
    const active = [...new Set([av.systemOut,av.systemVol].filter(id => systems[id]))];
    return '<div class="audioConfig">' + this.heading("Audio & Volume") +
      this.row("Audio Output", name(output) || av.audioOutput?.name || "None", () => choose(true), "volume") +
      this.row("Volume Controls", name(volume) || (volume === "remote" ? "Existing IR remote" : "No volume control"),
        () => choose(false), "volume") +
      "<p>Choose where sound plays and which device adjusts the volume.</p>" +
      active.map(id => this.btn(renderIcon("edit",16) + "Edit " + escapeHtml(systems[id].name),
        () => this.editAudio(id, structuredClone(systems[id]), resume), "link")).join("") +
      this.btn("+ Add Audio System", () => add(), "link") + "</div>";
  }
}
