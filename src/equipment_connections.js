/** Equipment selection and wiring. Nothing in discovery calls a device service. */
function avPort(value) {
  const key = String(value || "")
    .replace(/\s/g, "")
    .toLowerCase();
  return key.replace(/^hdmi[-_]?0*(\d+)(?:\(e?arc\))?$/, "hdmi$1");
}
function avSuggestion(player, destination, inputs, players) {
  const current = destination?.attributes?.source;
  const playing = player?.state === "playing" && !player.attributes?.restored;
  const active =
    destination && !["off", "standby", "unavailable", "unknown"].includes(destination.state);
  if (
    !playing ||
    !active ||
    destination.attributes?.restored ||
    !inputs.includes(current) ||
    /^(hdmi|unknown|tv|none|unavailable)$/i.test(current.trim())
  )
    return "";
  if (players.some((p) => p !== player && p?.state === "playing")) return "";
  return current;
}
class EquipmentConnections extends EquipmentSetup {
  library() {
    const c = this.c;
    this.page(
      "Backstage",
      "Entertainment Systems",
      "Set up your equipment once and use it across scenes.",
      "",
      () => c.close(),
    );
    const resume = this.hardware.resume;
    const rows = Object.entries(this.db)
      .filter(([k]) => this.allowed(k))
      .map(([id, g]) =>
        this.deviceRow(
          id,
          () => this.hub(id),
          "Edit",
          g.to ? avJoin(this.name(g.to), g.input || "Needs Setup") : "",
        ),
      )
      .join("");
    let html = this.notice();
    if (resume?.length && resume.at(-1).view !== "library" && resume.every((f) => this.canResume(f))) {
      html += this.row(
        "Resume Equipment Setup",
        "Continue your unfinished task",
        () => {
          this.frames = avCopy(resume);
          this.render();
        },
        "edit",
      );
    }
    html += rows
      ? c.heading("Shared equipment") + rows
      : "<p>Your saved displays, speakers and players will appear here.</p>";
    html += this.linkButton("Audio Systems", () => c.audioHome());
    this.mount(
      html,
      this.primary("+ Add Equipment", () => this.go("start")),
    );
  }
  legacy() {
    const c = this.c;
    const setup = c.s.legacySystems?.[c.key];
    this.page(
      this.heading,
      "Entertainment",
      "Keep your current setup or review it for use with shared equipment.",
    );
    let html = this.row(
      "Edit Existing Setup",
      "Keep this scene’s current connections.",
      () => c.legacyEntertainment(),
      "tv",
    );
    if (setup) {
      const table = c.s.legacyEquipment || {};
      const ids = avUnique(setup.systems.flatMap((s) => avUsed(s, table))).filter((k) => table[k]);
      html +=
        c.heading("Review connections") +
        ids
          .map((id) =>
            this.deviceRow(
              id,
              () => this.go("signal", { id }),
              "",
              avJoin(table[id].to && this.name(table[id].to), table[id].input),
            ),
          )
          .join("");
      html +=
        "<p>Confirm these connections before sharing them. Save Equipment separately. Your current setup remains active until you save this scene.</p>";
      html += this.linkButton("Use Confirmed Connections", () => {
        for (const id of ids) if (!this.baseline[id]) this.change(id, table[id]);
        this.sceneSetup = avCopy(setup);
        this.remember();
        this.hub(this.sceneSetup.default || this.sceneSetup.systems[0].id);
      });
    }
    const replace = () => {
      const a = actions(c);
      sheet(
        c,
        "Replace this setup?",
        "<p>Keep the existing settings until you save their replacement.</p>",
        a("Cancel", () => {}) + a("Start New Setup", () => this.addSystem(), "primary"),
      );
    };
    this.mount(html, this.linkButton("Set Up Other Equipment", replace));
  }
  signal({ id }) {
    this.page("Device details", this.name(id), "", id);
    this.mount(
      this.details(id),
      this.primary("Done", () => this.pop()),
    );
    this.c.el.querySelector(".eq-body details").open = true;
  }
  systems() {
    this.page(this.heading, "Entertainment", "Choose the system you’d like to fine-tune.");
    this.mount(
      this.notice() +
        this.c.heading("In this scene") +
        this.sceneSetup.systems
          .map((s) =>
            this.deviceRow(
              s.id,
              () => this.hub(s.id),
              "",
              avJoin(s.id === this.sceneSetup.default && "Default", avProblem(s, this.db)),
            ),
          )
          .join(""),
      this.linkButton("+ Add Another System", () => this.addSystem()) +
        this.primary("Done", () => this.finish()),
    );
  }
  candidates() {
    return Object.entries(this.db)
      .filter(
        ([id, g]) =>
          this.allowed(id) &&
          !this.system(id) &&
          (g.kind === "display" || (avAudio(g) && (!g.to || ["music", "both"].includes(g.purpose)))),
      )
      .map(([k]) => k);
  }
  addSystem() {
    const local = this.candidates().some((k) => this.onScene(k));
    return this.go(local ? "reuse" : "start");
  }
  savedRows(othersOnly = false) {
    const ids = this.candidates().filter((k) => !othersOnly || !this.onScene(k));
    return this.groups(
      ids,
      (id) => {
        const g = this.db[id],
          sources = this.routePlayers(id);
        const count = avUnique(sources.flatMap((k) => this.db[k].apps?.map((a) => a.id) || [])).length;
        const hint = avJoin(
          ...sources.map((k) => this.name(k)),
          g.output === id ? "TV Speakers" : g.output && g.output !== "none" ? this.name(g.output) : "",
          avCount(count, "available app"),
        );
        return this.deviceRow(
          id,
          () => {
            this.link(id);
            if (g.kind === "display" && !g.output && !g.audio)
              return this.go("sound", { id, guided: true });
            this.favoritesOrDone(id);
          },
          "+ Add to Scene",
          hint,
        );
      },
      "Available in This Scene",
      !othersOnly,
    );
  }
  reuse() {
    this.page(
      this.heading,
      "Entertainment",
      "Bring an existing system into this scene, or set up something new.",
    );
    this.mount(
      this.notice() +
        this.savedRows() +
        this.linkButton("Set Up Other Equipment", () => this.go("start")),
      this.linkButton("Set Up Later", () => this.finish()),
    );
  }
  start(f) {
    const c = this.c;
    this.page(
      this.heading,
      "Entertainment",
      "We’ll guide you through connecting your devices, choosing where sound plays and bringing your favorite apps and channels together.",
    );
    c.intro +=
      "<p>With a single tap, Ensemble selects the right inputs, brings your picture and sound together and puts the right remote at your fingertips.</p>" +
      '<p class="eq-gold">Choose what you want to watch or listen to. Let Ensemble orchestrate the rest.</p>';
    const choose = (role) => this.go("choose", { role, guided: true });
    const recommend = !(this.sceneSetup.systems.length || c._equipmentStarted);
    c._equipmentStarted = true;
    this.mount(
      c.heading("Where would you like to begin?") +
        this.row(
          "Display",
          "Start with your TV or projector. Ensemble will guide you through sound, media and favorites.",
          () => choose("display"),
          "tv",
          recommend ? "Recommended" : "",
        ) +
        this.row(
          "Sound",
          "Set up speakers, a soundbar or a receiver for music, television or both.",
          () => choose("audio"),
          "volume",
        ) +
        this.row(
          "Media",
          "Add a streaming player or game console and choose where it connects.",
          () => choose("player"),
          "remote",
        ) +
        "<p>You can start anywhere. Ensemble remembers each connection as you go.</p>" +
        (!this.backstage && !this.frames.some((x) => x.view === "reuse") ? this.savedRows(true) : "") +
        this.notice(),
      this.linkButton("Set Up Later", () => this.finish()),
    );
  }
  compatible(id, role) {
    const g = this.db[id],
      e = this.entry(id);
    if (g) return role === "audio" ? avAudio(g) : role === "player" ? avPlayer(g) : role === g.kind;
    if (role === "display")
      return (
        e.kind === "tv" && !["apple_tv", "cast", "androidtv", "androidtv_remote"].includes(e.platform)
      );
    if (role === "audio")
      return (
        ["speaker", "receiver", "soundbar"].includes(e.kind) ||
        ["denonavr", "onkyo", "sonos", "yamaha"].includes(e.platform)
      );
    if (role === "receiver")
      return e.kind === "receiver" || ["denonavr", "onkyo", "yamaha"].includes(e.platform);
    return (
      e.kind !== "speaker" &&
      (e.kind !== "tv" ||
        ["apple_tv", "cast", "androidtv", "androidtv_remote", "roku"].includes(e.platform))
    );
  }
  choose(f) {
    const { role, target, source } = f;
    const title = {
      display: "Choose a Display",
      audio: "Choose an Audio System",
      receiver: "Choose a Receiver",
      player: "Choose a Media Device",
    };
    this.page(
      this.heading,
      title[role],
      target
        ? "Connect equipment to " + this.name(target) + "."
        : source
          ? "Where does " + this.name(source) + " connect?"
          : role === "display"
            ? "Which TV or projector are you setting up?"
            : "Choose the device you use in this space.",
    );
    const all = this.ids().filter(
      (id) => id !== target && id !== source && (!this.db[id] || this.compatible(id, role)),
    );
    const row = (id) => this.deviceRow(id, () => this.select(f, id));
    const ranked = all.filter((id) => this.compatible(id, role)),
      others = all.filter((id) => !ranked.includes(id));
    let html = this.groups(ranked, row);
    if (others.length)
      html +=
        '<details class="eq-other"><summary>More media players</summary>' +
        this.groups(others, row) +
        "</details>";
    if (!all.length)
      html =
        "<p>No matching equipment was found. Check the integration and device permissions in Home Assistant.</p>";
    html += this.linkButton("Recheck Devices", () => this.refresh());
    this.mount(
      html,
      this.linkButton("Set Up Later", () => this.finish()),
    );
  }
  select(f, id) {
    const { role, target, source, guided } = f;
    if (role === "audio" || role === "receiver") {
      const e = this.entry(id);
      const kind =
        this.db[id]?.kind ||
        (role === "receiver" || this.compatible(id, "receiver")
          ? "receiver"
          : e.kind === "soundbar"
            ? "soundbar"
            : "speaker");
      const g = this.device(id, kind);
      if (this.db[id] && source) return this.connect(source, id, { ...f, role: "player" });
      if (this.db[id] && !target && !source) {
        this.link(id);
        return this.hub(id);
      }
      if (!this.db[id] && e.kind === "speaker" && !source && !target && kind === "speaker") {
        this.change(id, { ...g, purpose: "music" });
        this.link(id);
        return this.favoritesOrDone(id);
      }
      return this.task("purpose", { id, target, source, guided, receiver: role === "receiver" }, g);
    }
    if (role === "display") {
      if (!this.db[id]) this.change(id, this.device(id, "display"));
      this.link(id);
      if (source) return this.connect(source, id, { root: id, guided });
      return this.features(id, guided);
    }
    if (!this.db[id]) this.change(id, this.device(id, "player"));
    if (target) return this.connect(id, target, f);
    const owner = this.db[id].to;
    if (owner) return this.connect(id, owner, f);
    this.go("destination", { id, guided });
  }
  destination(f) {
    const { id, guided } = f;
    this.page("Media", this.name(id), "Where does this device connect?", id);
    const choose = (role) => this.go("choose", { role, source: id, guided });
    this.mount(
      this.row("TV or Projector", "Connect directly to a display.", () => choose("display"), "tv") +
        this.row(
          "AV Receiver",
          "Choose the receiver that switches your inputs.",
          () => choose("receiver"),
          "volume",
        ) +
        this.linkButton("Set Up Later", () => {
          this.link(id);
          this.hub(id);
        }),
      this.later(),
    );
  }
  toggle(title, hint, on, change) {
    return this.c
      .btn(
        "<span><b>" +
          avText(title) +
          "</b>" + (hint ? "<small>" + avText(hint) + "</small>" : "") + "</span>" +
          '<i class="eq-switch" aria-hidden="true"></i>',
        () => {
          const outer = this.c.el.scrollTop;
          change();
          const next = [...this.c.el.querySelectorAll(".eq-toggle")].find(
            (button) => button.querySelector("b")?.textContent === title,
          );
          if (!next) return;
          const group = next.closest("details");
          if (group) group.open = true;
          this.c.el.scrollTop = outer;
          next.focus({ preventScroll: true });
        },
        "cs-row eq-toggle",
      )
      .replace("<button ", '<button role="switch" aria-checked="' + !!on + '" ');
  }
  features(id, guided) {
    const s = this.system(id);
    if (this.backstage) return this.afterDisplay(id, guided);
    this.task("display", { id, guided }, { native: !!s?.native, live: !!s?.live });
  }

  // Preview only the names reported by the device. Do not build commands
  // from labels or treat a browser feature flag as a verified catalog.
  previewList(title, values) {
    const { box, close } = sheet(
      this.c,
      title,
      '<input type="search" placeholder="Search" aria-label="Search list">' +
        '<small role="status"></small><ul class="eq-list"></ul>',
      actions(this.c)("Done", () => {}, "primary"),
    );
    const input = box.querySelector("input");
    const draw = () => {
      const hits = values.filter((value) => match(value, input?.value || ""));
      box.querySelector("[role=status]").textContent = hits.length
        ? hits.length + " of " + values.length
        : "No matches";
      box.querySelector("ul").innerHTML = hits.map((value) => "<li>" + avText(value) + "</li>").join("");
    };
    draw();
    if (input) {
      input.oninput = draw;
      input.onkeydown = (event) => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      };
      input.focus();
    }
  }

  displayStatus(id) {
    const state = this.state(id);
    if (!this.available(id) || state?.state === "unavailable") return "Unavailable";
    if (!state || state.attributes?.restored || state.state === "unknown") return "Status unknown";
    if (state.state === "off" || state.state === "standby") return "Available · Off";
    return state.state === "on" ? "Available · On" : "Available";
  }

  displaySources(id) {
    const state = this.state(id);
    const fresh = this.available(id) && !state?.attributes?.restored &&
      ["on", "idle", "paused", "playing", "buffering"].includes(state?.state);
    const current = fresh && state.attributes?.source;
    return this.ports(id).map(displayLabel).filter(Boolean)
      .map((value) => value === current ? value + " (Active)" : value);
  }

  displayReport(id) {
    const e = this.entry(id);
    if (!this.allowed(id)) return "";
    const remotes = this.choice(id) ? (e.remotes || []).filter((key) => this.allowed(key)) :
      e.equipment ? this.ids("remote").filter((key) => this.entry(key).equipment === e.equipment) : [];
    const remote = remotes.length === 1
      ? avJoin(this.name(remotes[0]), this.available(remotes[0]) &&
          this.state(remotes[0])?.state !== "unavailable" ? "Available" : "Unavailable")
      : remotes.length ? avCount(remotes.length, "remote") + " on this device" : "Not reported";
    const inputs = this.displaySources(id);
    const model = avUnique([e.model, e.model_id]).join(" · ");
    this.c.intro +=
      '<div class="eq-summary"><b>' + avText(avJoin(e.manufacturer, this.place(id))) +
      "</b><div>" + avText(model) + '</div><div class="eq-status">' +
      avText(this.displayStatus(id)) + "</div></div>";
    const fact = (label, value) => "<dt>" + label + "</dt><dd>" + avText(value) + "</dd>";
    const info = this.c.btn("Technical details", () => {
      const { box } = sheet(this.c, "Technical details", this.detailTable(id),
        actions(this.c)("Done", () => {}, "primary"));
      box.classList.add("eq-technical");
    }, "link");
    return (
      '<div class="eq-report">' + this.c.heading("Reported by Home Assistant") +
      '<dl class="eq-facts">' +
      fact("Home Assistant Integration", displayIntegration(e) || "Not reported") +
      fact("Remote", remote) +
      fact("Controls", this.reportedControls(e).join(" · ") || "Not reported") +
      '<dt>Sources</dt><dd class="eq-sources">' + avText(inputs.join(" · ") || "Not reported") + "</dd>" +
      (e.tuner ? fact("Tuner", e.tuner) : "") +
      '</dl><div class="eq-links">' +
      (inputs.length ? this.linkButton("View sources", () => this.previewList("Source labels", this.displaySources(id))) : "") +
      info + "</div></div>"
    );
  }

  display({ id, guided, work, initial }) {
    const c = this.c, e = this.entry(id);
    const cache = c.displayCatalogs ??= new WeakMap();
    const state = this.state(id);
    let catalog = cache.get(e);
    if (!this.allowed(id) || catalog?.denied || (catalog?.seen && !state)) {
      if (catalog) {
        catalog.denied = true;
        for (const list of Object.values(catalog.lists)) list.values.clear();
      }
      c.displayChanged = null;
      this.page("Display", "Check device access", "Recheck the device and permissions in Home Assistant.");
      return this.mount("<p>Details are no longer available.</p>", this.primary("Back to setup", () => this.pop()));
    }
    this.page("Display", this.name(id));
    const report = this.displayReport(id);
    const visible = () => c.current() && this.top?.view === "display" && this.top.id === id;
    const accessible = () => this.entry(id) === e && this.allowed(id) && !catalog.denied &&
      (!catalog.seen || !!this.state(id));
    const canRead = () => visible() && accessible() && this.available(id) &&
      e.kind === "tv" && e.platform !== "cast" && (e.features & 131072) &&
      !this.state(id)?.attributes?.restored &&
      ["on", "idle", "paused", "playing", "buffering"].includes(this.state(id)?.state);
    // A completed Discovery read can supply these sets directly. Keep the
    // per-editor key tied to the exact authorized Studio object.
    if (!catalog) {
      catalog = { lists: displayLists(e, state?.attributes || {}) };
      cache.set(e, catalog);
    }
    catalog.seen ||= !!state;
    const notes = [];
    const feature = (key, title, label, list, offered) => {
      const toggle = this.toggle(title, "", work[key], () => {
        if (!accessible()) return this.display(this.top);
        work[key] = !work[key];
        this.render();
      });
      const preview = c.btn("", () => {
        if (!accessible()) return this.display(this.top);
        this.previewList(title, [...list.values]);
      }, "link eq-preview");
      notes.push(() => {
        const row = c.el.querySelector('[data-feature="' + key + '"]');
        if (!row) return;
        const count = list.values.size;
        const button = row.querySelector(".eq-preview");
        button.hidden = !count;
        button.textContent = avCount(count, label) + " Discovered";
        const stale = catalog.retained || list.retained || !["Available", "Available · On"].includes(this.displayStatus(id));
        const observed = key === "native" && !stale && displayLabel(this.state(id)?.attributes?.app_name);
        const reported = key === "native" ? e.appCount : e.channelCount;
        row.querySelector("small[role=status]").textContent = count ?
          avJoin(list.partial && "Partial list", stale && "Earlier reading") :
          catalog.loading ? "Checking list…" : reported ? avCount(reported, label) + " · Names unavailable" :
          observed ? "1 App Observed · " + observed : list.status || "No list reported";
        row.querySelector(".eq-toggle").disabled = !(offered || initial?.[key] || work[key] || count);
      });
      return '<div class="eq-feature" data-feature="' + key + '">' + toggle +
        '<small role="status"></small>' + preview + "</div>";
    };
    const choices =
      feature("native", "Built-in TV Apps", "App", catalog.lists.apps, e.native) +
      feature("live", "Live TV", "Channel", catalog.lists.channels, e.live);
    this.mount(
      report + c.heading("Use in this scene") + choices,
      this.acceptButton(guided && !this.db[id].output ? "Continue to Sound" : "Apply Features", () => {
        if (!accessible()) return this.display(this.top);
        this.link(id, work);
        this.frames.pop();
        this.afterDisplay(id, guided);
      }),
    );
    // Only patch live facts. A power transition must not overwrite the
    // user's toggles or re-render the whole panel during a keyboard edit.
    const panel = c.el.querySelector(".eq-body");
    const update = () => {
      if (!visible() || !panel.isConnected) return;
      if (!accessible()) return this.display(this.top);
      catalog.seen ||= !!this.state(id);
      c.el.querySelector(".eq-status").textContent = this.displayStatus(id);
      panel.querySelector(".eq-sources").textContent = this.displaySources(id).join(" · ") || "Not reported";
      notes.forEach((note) => note());
    };
    let lastState = state;
    c.displayChanged = () => {
      if (!panel.isConnected) {
        c.displayChanged = null;
        return;
      }
      if (lastState === this.state(id) && accessible()) return;
      lastState = this.state(id);
      update();
    };
    if (!catalog.read && canRead()) {
      catalog.loading = true;
      catalog.read = readDisplayLists(c.card.h, id, catalog.lists, canRead).then((result) => {
        catalog.loading = false;
        if (result === false) catalog.denied = true;
        else if (!canRead()) {
          catalog.retained = true;
          catalog.read = null;
        }
      });
    }
    update();
    if (catalog.loading) catalog.read.then(update);
  }
  afterDisplay(id, guided) {
    if (!guided) return this.hub(id);
    if (!this.db[id].output && !this.db[id].audio) return this.go("sound", { id, guided });
    if (this.routePlayers(id).length) return this.favoritesOrDone(id);
    this.go("media", { id, guided });
  }
  sound({ id, guided }) {
    this.page("Sound", this.name(id), "Where should sound play?", id);
    const g = this.db[id],
      simple = (output) => {
        const next = { ...g, output, volume: output };
        for (const k of ["cable", "returnInput", "audio"]) delete next[k];
        this.change(id, next);
        this.afterSound(id, guided);
      };
    const audio = this.ids().filter((k) => k !== id && this.compatible(k, "audio"));
    let html = this.row(
      "TV Speakers",
      "Use this display for volume and mute.",
      () => simple(id),
      "tv",
      "",
      g.output === id,
    );
    html += this.groups(audio, (k) =>
      this.deviceRow(k, () => this.select({ role: "audio", target: id, guided }, k)),
    );
    const mapped = Object.entries(this.c.audioSystems || {}).filter(
      ([, row]) => this.backstage || this.c.d.areas.includes(row.room),
    );
    const chooseAudio = (key) => {
      const updated = { ...g, audio: key, output: id, volume: id };
      delete updated.returnInput;
      delete updated.cable;
      this.change(id, updated);
      this.afterSound(id, guided);
    };
    for (const [key, row] of mapped)
      html += this.row(
        row.name,
        this.c.s.areas[row.room],
        () => chooseAudio(key),
        "volume",
        "",
        g.audio === key,
      );
    html +=
      this.linkButton("+ Add Audio System", () =>
        this.go("choose", { role: "audio", target: id, guided }),
      ) +
      this.linkButton("Infrared or External Audio", () =>
        this.c.addAudio((key) => {
          this.c.renewDraft?.();
          key ? chooseAudio(key) : this.render();
        }),
      ) +
      this.row(
        "No Audio",
        "Hide volume and mute.",
        () => simple("none"),
        "volume",
        "",
        g.output === "none",
      );
    this.mount(html, this.later());
  }
  afterSound(id, guided) {
    if (!guided) return this.hub(id);
    return this.go("media", { id, guided });
  }
  purpose(f) {
    const { id, work: w, target, source, guided } = f,
      c = this.c;
    this.page("Sound", this.name(id), "How will you use this system?", id);
    let html = "";
    const choose = (key, value) => {
      w[key] = value;
      this.render();
    };
    if (!this.db[id] && !f.receiver) {
      html += c.heading("Audio system");
      for (const [k, name] of Object.entries({
        speaker: "Speakers",
        soundbar: "Soundbar",
        receiver: "AV Receiver",
      }))
        html += this.row(name, "", () => choose("kind", k), "volume", "", w.kind === k);
    }
    if (w.kind === "receiver") {
      html += c.heading("Use this receiver for");
      for (const [k, name] of Object.entries({
        watch: "Watch TV & Movies",
        music: "Listen to Music",
        both: "Both",
        later: "Set Up Later",
      }))
        html += this.row(name, "", () => choose("purpose", k), "volume", "", w.purpose === k);
      html += c.input("Listening zone (optional)", w.zone, (v) => {
        w.zone = v.trim();
        this.remember();
      });
      if (w.purpose !== "music" && w.purpose !== "later")
        html += this.toggle(
          "Switch video inputs",
          "Media players connect through this receiver.",
          w.switching,
          () => choose("switching", !w.switching),
        );
    }
    html += this.toggle(
      "Separate music player",
      "Choose a player and input for music.",
      !!w.separate,
      () => choose("separate", !w.separate),
    );
    const use = () => {
      const { separate, ...g } = w;
      if (source) g.switching = true;
      if (!g.purpose) g.purpose = target || source ? "watch" : "music";
      this.change(id, g);
      this.frames.pop();
      if (source) return this.connect(source, id, { guided });
      if (target) return this.audioLink(target, id, guided);
      this.link(id);
      if (separate)
        return this.go("choose", { role: "player", target: id, root: id, music: true, guided });
      if (g.purpose === "later") return this.hub(id);
      if (g.purpose === "watch" || g.purpose === "both") return this.go("media", { id, guided });
      this.favoritesOrDone(id);
    };
    this.mount(
      html,
      this.acceptButton(w.kind === "receiver" ? "Use Receiver" : "Use Audio System", use),
    );
  }
  audioLink(id, output, guided) {
    const tv = this.db[id];
    const { audio, ...next } = tv;
    next.output = next.volume = output;
    this.task("speaker", { id, output, guided }, next);
  }
  speaker({ id, output, guided, work: w }) {
    const c = this.c,
      receiver = this.db[output];
    this.page("Sound", this.name(output), "How does sound return from " + this.name(id) + "?", output);
    let html = c.heading("TV audio connection");
    for (const cable of ["HDMI ARC", "HDMI eARC", "Optical", "Analog", "No return connection"])
      html += this.row(
        cable,
        "",
        () => {
          w.cable = cable;
          this.render();
        },
        "plug",
        "",
        w.cable === cable,
      );
    if (w.cable && w.cable !== "No return connection") {
      html += c.heading("Input on " + this.name(output));
      html += this.ports(output)
        .map((input) =>
          this.row(
            input,
            "",
            () => {
              w.returnInput = input;
              this.render();
            },
            "plug",
            "",
            w.returnInput === input,
          ),
        )
        .join("");
      html += c.input(
        "Audio input label",
        w.returnInput,
        (v) => {
          w.returnInput = v.trim();
          this.remember();
        },
        120,
      );
    }
    this.mount(
      html,
      this.later() +
        this.acceptButton("Apply Audio", () => {
          if (!w.cable) throw Error("Choose how this system receives TV sound.");
          if (w.cable === "No return connection") delete w.returnInput;
          else if (!w.returnInput && this.ports(output).length)
            throw Error("Choose or enter the TV audio input.");
          this.change(id, w);
          this.frames.pop();
          if (receiver.switching && !(receiver.to === id && receiver.input))
            return this.connect(output, id, { root: id, guided, receiver: true });
          this.afterSound(id, guided);
        }),
    );
  }
  media({ id, guided }) {
    const c = this.c,
      g = this.db[id],
      s = this.system(id);
    this.page(
      "Connected Devices",
      this.name(id),
      "Which devices do you use with " + this.name(id) + "?",
      id,
    );
    const visible = (k) => this.backstage || !s?.sources || s.sources.includes(k);
    const targets = [
      id,
      ...Object.keys(this.db).filter(
        (k) => this.db[k].to === id && avAudio(this.db[k]) && this.allowed(k),
      ),
    ];
    let html = "";
    const players = this.routePlayers(id);
    const stale = (s?.sources || []).filter((k) => !players.includes(k));
    if (stale.length) {
      html += c.heading("Needs Setup");
      for (const k of stale) {
        if (this.allowed(k) && this.db[k])
          html += this.deviceRow(
            k,
            () => this.go("connection", { id: k, root: id }),
            "Review",
            "Connection unavailable",
          );
        html += this.linkButton(
          "Remove " + this.name(k) + " from Scene",
          () => this.remove(id, k),
          "av-danger",
        );
      }
    }
    for (const target of targets) {
      const rows = players.filter((k) => this.db[k].to === target && visible(k));
      html += c.heading("Connected to " + this.name(target));
      if (target !== id)
        html += this.deviceRow(
          target,
          () => this.go("connection", { id: target, root: id }),
          "Edit",
          avJoin(this.db[target].receiverOutput, this.name(id), this.db[target].input),
        );
      html += rows
        .map((k) =>
          this.deviceRow(
            k,
            () => this.go("connection", { id: k, root: id }),
            "Edit",
            this.db[k].input || "Needs Setup",
          ),
        )
        .join("");
      html += this.selectedPlayers(target, id, guided);
      html += this.linkButton("+ Add a Device to " + this.name(target), () =>
        this.go("choose", { role: "player", target, root: id, guided }),
      );
    }
    for (const k of players.filter((k) => !visible(k)))
      html += this.deviceRow(
        k,
        () => {
          this.link(id, { sources: avUnique([...s.sources, k]) });
          this.render();
        },
        "+ Add",
        avJoin(this.name(this.db[k].to), this.db[k].input),
      );
    if (avAudio(g)) {
      if (!g.to)
        html += this.linkButton("Connect a Display", () =>
          this.go("choose", { role: "display", source: id, guided }),
        );
      else html += this.deviceRow(g.to, () => this.go("connection", { id, root: id }), "Edit", g.input);
    }
    if (this.playerChoices(id).length)
      html += this.linkButton("Streaming Apps", () =>
        this.backstage ? this.go("appsFor", { id }) : this.beginApps(id),
      );
    if (!this.backstage && !players.length && g.kind === "display")
      html += this.linkButton("Use only TV features", () => this.favoritesOrDone(id));
    const hasFavorites = !this.backstage && (this.playerChoices(id).length || s?.live);
    this.mount(
      html,
      this.later() +
        this.primary(guided && hasFavorites ? "Continue to Favorites" : "Done", () =>
          guided ? this.favoritesOrDone(id) : this.hub(id),
        ),
    );
  }
  connect(id, target, options = {}) {
    const g = this.db[id],
      root = options.root || this.db[target]?.to || target;
    const fields = {
      id,
      target,
      root,
      guided: options.guided,
      receiver: avAudio(g),
      music: options.music,
    };
    if (g.to === target && g.input) return this.linkPlayer(fields);
    this.task("inputs", fields, { input: "", receiverOutput: g.receiverOutput || "" });
  }
  linkPlayer(f) {
    const { id, target, root, guided } = f;
    const g = this.db[id];
    const s = this.link(root);
    if (s && avPlayer(g)) this.link(root, { sources: avUnique([...(s.sources || []), id]) });
    if (s && avAudio(g) && root !== id)
      this.link(root, { sources: avUnique([...(s.sources || []), ...this.routePlayers(id)]) });
    if (avAudio(g) && !this.db[target].output) return this.audioLink(target, id, guided);
    if (this.db[root]?.kind === "display" && !this.db[root].output)
      return this.go("sound", { id: root, guided });
    if (f.music) return this.favoritesOrDone(root);
    this.go("media", { id: root, guided });
  }
  connection({ id, root }) {
    const g = this.db[id],
      target = g?.to;
    if (!g) return this.hub(root);
    this.page(
      "Device connection",
      this.name(id),
      target ? "Connected to " + this.name(target) : "Choose where this device connects.",
      id,
    );
    let html =
      this.c.heading("Shared equipment") + this.deviceRow(id, () => this.customize(id), "Controls");
    if (target) {
      html +=
        this.c.heading("Connected to") +
        this.deviceRow(
          target,
          () => this.go("destination", { id }),
          "Change",
          avJoin(g.receiverOutput, g.input),
        ) +
        this.row(
          "Input on " + this.name(target),
          g.input || "Choose an input",
          () =>
            this.task(
              "inputs",
              { id, target, root, receiver: avAudio(g) },
              { input: g.input || "", receiverOutput: g.receiverOutput || "" },
            ),
          "plug",
        );
    } else html += this.linkButton("Connect Device", () => this.go("destination", { id }));
    html += this.linkButton("Customize Controls", () => this.customize(id));
    if (this.backstage && target)
      html += this.linkButton("Disconnect Device", () => this.disconnect(id), "av-danger");
    if (!this.backstage)
      html += this.linkButton("Remove from Scene", () => this.remove(root, id), "av-danger");
    this.mount(
      html,
      this.primary("Done", () => this.pop()),
    );
  }
  occupied(target, value, id) {
    return Object.entries(this.db).some(
      ([k, g]) => k !== id && g.to === target && g.input && avPort(g.input) === avPort(value),
    );
  }
  inputs(f) {
    const { id, target, work: w } = f,
      c = this.c;
    const device = this.db[id];
    this.page(
      "Device connection",
      "Connect " + this.name(id) + " to " + this.name(target),
      "Which input on " + this.name(target) + " receives this signal?",
      id,
    );
    const values = this.ports(target);
    let html = this.deviceRow(target, () => this.go("destination", { id }), "Change");
    if (f.receiver)
      html += c.input(
        "Output on " + this.name(id),
        w.receiverOutput,
        (v) => {
          w.receiverOutput = v.trim();
          this.remember();
        },
        120,
      );
    const proposed = values.filter((x) => x.trim().toLowerCase() === this.name(id).trim().toLowerCase());
    if (!f.receiver && !this.baseline[id])
      html += this.toggle(
        "Game console",
        "Offer this input without a streaming app menu.",
        w.console ?? device.kind === "console",
        () => {
          w.console = !(w.console ?? device.kind === "console");
          this.render();
        },
      );
    const observation = this.hardware.observations[id];
    const observed = observation?.target === target && observation.suggestion;
    const cec = this.cecInput(id, target);
    const hints = avUnique([f.suggested, cec, proposed.length === 1 && proposed[0], observed]);
    const suggestion = hints.length === 1 && values.includes(hints[0]) ? hints[0] : "";
    if (suggestion && !f.manual && !device.input && !this.occupied(target, suggestion, id)) {
      html +=
        c.heading("Suggested") +
        this.row(
          avJoin(this.name(target), suggestion),
          f.suggested || observed
            ? "Reported while watching"
            : cec
              ? "Reported by HDMI-CEC"
              : "Matches the input label.",
          () => this.assign(f, suggestion),
          "plug",
          "Confirm Input",
        ) +
        this.linkButton("Choose Another", () => {
          f.manual = true;
          this.render();
        });
    } else {
      html += c.heading("Input on " + this.name(target));
      for (const value of values) {
        const busy = this.occupied(target, value, id);
        html += busy
          ? "<p>" + avText(value) + " · In use</p>"
          : this.row(value, "", () => this.assign(f, value), "plug", "", device.input === value);
      }
      html += c.input(
        "Enter an input label",
        w.input,
        (v) => {
          w.input = v.trim();
          this.remember();
        },
        120,
      );
    }
    if (observation?.target === target)
      html += this.linkButton("Stop Identifying", async () => {
        await this.stopObservation(id);
        this.render();
      });
    if (!suggestion || f.manual)
      html += this.linkButton("Help Me Identify an Input", () => this.go("identify", { id, target }));
    this.mount(
      html,
      this.later() +
        (!suggestion || f.manual || device.input
          ? this.acceptButton("Use Input", () => this.assign(f, w.input))
          : ""),
    );
  }
  assign(f, input) {
    const { id, target, work: w } = f;
    if (!input || this.occupied(target, input, id)) throw Error("Choose an unused input.");
    if (f.receiver && !w.receiverOutput) throw Error("Enter the receiver output first.");
    const apply = async () => {
      if (this.hardware.observations[id]) await this.stopObservation(id);
      if (!this.c.current()) return;
      const g = { ...this.db[id], to: target, input };
      if (w.console !== undefined) g.kind = w.console ? "console" : "player";
      if (f.receiver) g.receiverOutput = w.receiverOutput;
      delete this.hardware.observations[id];
      this.change(id, g);
      this.frames.pop();
      this.linkPlayer(f);
    };
    if (this.db[id].input && (this.db[id].to !== target || this.db[id].input !== input)) {
      const c = this.c,
        a = actions(c);
      return sheet(
        c,
        "Change this connection?",
        "<p>" +
          avText(this.name(id) + " → " + this.name(target) + " · " + input) +
          "</p><p>Review the affected scenes before saving equipment.</p>",
        a("Cancel", () => {}) + a("Apply Connection", apply, "primary"),
      );
    }
    return apply();
  }
  cecInput(id, target) {
    if (!this.available(id) || !this.available(target)) return "";
    const child = this.entry(id).cec?.split("."),
      owner = this.entry(target).cec?.split(".");
    if (!child || !owner || !owner.includes("0")) return "";
    const index = owner.indexOf("0");
    if (child[index] === "0" || !child.every((v, i) => i === index || v === owner[i])) return "";
    const key = "hdmi" + parseInt(child[index], 16);
    const values = this.ports(target).filter((input) => avPort(input) === key);
    return values.length === 1 ? values[0] : "";
  }
  observe(action, source, target) {
    const c = this.c;
    if (
      !c.current() ||
      !c.book.permitted() ||
      c.card.options?.preview ||
      !c.card.h.callWS ||
      !this.allowed(source) ||
      !this.allowed(target)
    )
      throw Error("Observation is unavailable.");
    return c.card.h.callWS({ type: "ensemble/observation", action, source, target });
  }
  async stopObservation(source) {
    const row = this.hardware.observations[source];
    if (!row) return;
    await this.observe("stop", source, row.target);
    delete this.hardware.observations[source];
    await this.persist();
  }
  suggest(id, target) {
    const other = this.ids().filter(
      (k) => k !== id && k !== target && this.entry(k).area === this.entry(id).area,
    );
    return avSuggestion(
      this.state(id),
      this.state(target),
      this.ports(target),
      other.map((k) => this.state(k)),
    );
  }
  identify({ id, target }) {
    const parent = this.frames.at(-2);
    this.page(
      "Help Me Identify an Input",
      this.name(id),
      "Ensemble can compare playback and the input reported by " +
        this.name(target) +
        " without interrupting what’s playing.",
      id,
    );
    this.mount(
      this.row(
        "Identify While Watching",
        "Continue watching and check the current input.",
        () => {
          const value = this.suggest(id, target);
          if (!value)
            throw Error(
              "The input is off, ambiguous or unavailable. Try again during playback or choose manually.",
            );
          parent.suggested = value;
          parent.manual = false;
          this.pop();
        },
        "tv",
      ) +
        this.row(
          "Identify Later",
          "Observe playback for 30 minutes. Return to confirm any suggestion.",
          async () => {
            await this.stopObservation(id);
            const job = await this.observe("start", id, target);
            if (!this.c.current()) return;
            if (!job.active && !job.suggestion)
              throw Error("Unable to observe this input. Select it manually or try again later.");
            delete parent.suggested;
            parent.manual = false;
            this.hardware.observations[id] = {
              target,
              suggestion: job.suggestion || "",
              draftId: this.backstage ? "" : this.c.draftId,
            };
            await this.persist();
            this.frames.pop();
            this.finish(true);
          },
          "clock",
        ) +
        this.row(
          "Choose Manually",
          "Enter or select an input on " + this.name(target) + ".",
          () => {
            parent.manual = true;
            this.pop();
          },
          "edit",
        ),
      this.primary("Back", () => this.pop()),
    );
  }
  disconnect(id) {
    const original = this.db[id],
      g = { ...original };
    delete g.to;
    delete g.input;
    delete g.receiverOutput;
    if (!this.baseline[id]?.to) {
      this.change(id, g);
      return this.render();
    }
    if (this.hardware.changed[id])
      throw Error("Save or discard edits to this device before disconnecting it.");
    return this.review({ [id]: g });
  }
  remove(root, id) {
    const c = this.c,
      a = actions(c),
      s = this.system(root),
      db = this.db;
    const removed = new Set((s.sources || []).filter((k) => k === id || db[k]?.to === id));
    const affected = new Map();
    for (const app of s.apps || []) {
      const chosen =
        avAppPlayer(s, avAppPlayers(s, db, app), app, db) || s.overrides?.[app] || s.preferred;
      if (chosen && (root === id || removed.has(chosen))) affected.set(app, chosen);
    }
    const names = [...affected].map(
      ([app, source]) => db[source]?.apps?.find((x) => x.id === app)?.name || app,
    );
    const message =
      root === id
        ? "Only this scene will lose access to this system."
        : removed.size
          ? "The shared connection will remain available to your other scenes."
          : "This connection is shared. No players from this connection are assigned to the scene.";
    const apply = (repair) => {
      if (id === root) this.dropSystem(id);
      else {
        s.sources = (s.sources || []).filter((k) => !removed.has(k));
        s.music = (s.music || []).filter((k) => !removed.has(k));
        // Keep the selected routes visible as Needs Setup until they are repaired.
        for (const [app, chosen] of affected) {
          if (!s.overrides?.[app] && s.preferred !== chosen) (s.overrides ||= {})[app] = chosen;
        }
      }
      this.remember();
      if (repair) return this.beginApps(root);
      this.finish();
    };
    const repair = names.length && root !== id;
    sheet(
      c,
      "Remove " + this.name(id) + " from " + this.sceneName + "?",
      "<p>" +
        avText(message) +
        "</p>" +
        (names.length ? "<p>Affected shortcuts · " + avText(names.join(", ")) + "</p>" : "") +
        (repair
          ? "<p>Choose a replacement or keep these shortcuts in your draft under Needs Setup.</p>"
          : ""),
      a("Cancel", () => {}) +
        (repair ? a("Remove and Choose Player", () => apply(true)) : "") +
        a("Remove from Scene", () => apply(false), "primary"),
    );
  }
}
