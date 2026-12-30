/** Keep control overrides opt-in. Only an explicit test action enters the device command path. */
class EquipmentControls extends EquipmentConnections {
  summary({ id }) {
    const c = this.c,
      g = this.db[id],
      s = this.system(id);
    if (!g || !this.allowed(id)) {
      this.page(this.heading, "Needs Setup", "Check access and availability in Home Assistant.");
      const remove =
        !this.backstage && s
          ? this.linkButton("Remove from Scene", () => this.remove(id, id), "av-danger")
          : "";
      return this.mount(
        this.linkButton("Recheck Devices", () => this.refresh()) + remove,
        this.primary("Back", () => this.pop()),
      );
    }
    const display = g.kind === "display",
      audio = avAudio(g),
      player = avPlayer(g);
    const output = g.audio
      ? c.audioSystems[g.audio]?.name
      : g.output === "none"
        ? "No Audio"
        : g.output === id
          ? "TV Speakers"
          : g.output
            ? this.name(g.output)
            : "";
    this.page(
      this.backstage ? "Shared equipment" : this.heading,
      s?.name || this.name(id),
      this.backstage
        ? "Review equipment shared by your scenes."
        : "Fine-tune your system and bring your favorites together.",
      id,
    );
    let html = this.notice();
    const issue = s && avProblem(s, this.db);
    if (issue) html += c.heading("Needs Setup") + "<p>" + avText(issue) + "</p>";
    const show = () => this.go("media", { id });
    if (s && display && (this.entry(id).live || this.entry(id).native || s.live || s.native))
      html += this.row(
        "Display",
        avJoin(s.native && "Built-in TV Apps", s.live && "Live TV") || "TV features",
        () => this.features(id, false),
        "tv",
      );
    if (display)
      html += this.row(
        "Sound",
        avJoin(output, g.cable, g.returnInput) || "Choose where sound plays.",
        () => this.go("sound", { id }),
        "volume",
      );
    if (audio) {
      html += this.row(
        "Sound",
        avJoin(g.zone, g.purpose === "both" ? "TV and music" : g.purpose === "watch" ? "TV" : "Music"),
        () => this.task("purpose", { id }, g),
        "volume",
      );
      if (g.kind === "receiver" || g.to)
        html += this.row(
          g.to ? "Connected Display" : "Connect a Display",
          g.to ? avJoin(this.name(g.to), g.input) : "Set up viewing when you’re ready.",
          () =>
            g.to
              ? this.go("connection", { id, root: id })
              : this.go("choose", { role: "display", source: id, guided: true }),
          "tv",
        );
    }
    if (player)
      html += this.row(
        g.to ? "Connection" : "Connect Device",
        g.to ? avJoin(this.name(g.to), g.input) : "Choose a TV or receiver.",
        () =>
          g.to ? this.go("connection", { id, root: id }) : this.go("destination", { id, guided: true }),
        "plug",
      );
    if (!player)
      html += this.row(
        audio && g.purpose === "music" ? "Music Sources" : "Connected Devices",
        avCount(s?.sources?.length ?? this.routePlayers(id).length, "device") || "Add a device",
        show,
        "remote",
      );
    if (s) {
      if (this.hasFavorites(id))
        html += this.row(
          "Favorites",
          "Choose and arrange shortcuts.",
          () => this.beginFavorites(id),
          "star",
        );
      if (this.playerChoices(id).length || s.apps?.length)
        html += this.row(
          "Streaming Apps",
          avCount(s.apps?.length, "app") || "Choose your apps.",
          () => this.beginApps(id),
          "apps",
        );
      if (s.live)
        html += this.row(
          "Live TV",
          avCount(s.channels?.length, "favorite channel") || "Choose your channels.",
          () => this.beginChannels(id),
          "tv",
        );
    } else {
      if (this.playerChoices(id).length)
        html += this.row(
          "Streaming Apps",
          "Manage the shared inventory.",
          () => this.go("appsFor", { id }),
          "apps",
        );
      if (display && this.entry(id).live)
        html += this.row("Live TV", "Manage this tuner’s lineup.", () => this.beginChannels(id), "tv");
    }
    const remote = g.remote
      ? this.name(g.remote)
      : this.remoteChoices(id).length > 1
        ? "Choose Remote"
        : "Navigation not assigned";
    const volume = g.audio
      ? c.audioSystems[g.audio]?.name
      : g.volume === "none"
        ? "No volume"
        : this.name(g.volume || g.output || id);
    html += this.row(
      "Customize Controls",
      avJoin(!audio && remote, volume && "Volume · " + volume),
      () => this.customize(id),
      "remote",
    );
    if (s) {
      html += this.row(
        "Test Your Setup",
        "Try your shortcuts and remote when you’re ready.",
        () => this.go("test", { id }),
        "play",
      );
      html += c.heading("This scene");
      html += this.linkButton("Rename", () =>
        this.task("rename", { id }, { name: s.name || this.name(id) }),
      );
      if (this.sceneSetup.systems.length > 1 && this.sceneSetup.default !== id)
        html += this.linkButton("Make Default", () => {
          this.sceneSetup.default = id;
          this.render();
        });
      html += this.linkButton("Remove from Scene", () => this.remove(id, id), "av-danger");
      html += this.linkButton("+ Add Another System", () => this.addSystem());
    } else if (g.to)
      html += this.linkButton("Disconnect Device", () => this.disconnect(id), "av-danger");
    this.mount(
      html,
      this.primary("Done", () => this.finish()),
    );
  }
  rename({ id, work }) {
    this.page("This scene", "Name Your System", "Your other scenes keep their own names.", id);
    this.mount(
      this.c.input("System name", work.name, (v) => {
        work.name = v;
        this.remember();
      }),
      this.acceptButton("Apply Name", () => {
        this.link(id, { name: work.name.trim() });
        this.pop();
      }),
    );
  }
  customize(id) {
    this.task("controls", { id }, this.db[id]);
  }
  controls({ id, work: w, returnToTest }) {
    const c = this.c;
    this.page(
      "Shared equipment",
      "Customize Controls",
      "Navigation follows the active player. Volume and mute stay with the sound system.",
      id,
    );
    const matches = this.remoteChoices(id);
    const automatic = () => {
      if (matches.length === 1) w.remote = matches[0];
      else delete w.remote;
      w.remoteMode = "auto";
      this.render();
    };
    const remote = (id) =>
      this.deviceRow(
        id,
        () => {
          w.remote = id;
          w.remoteMode = "manual";
          this.render();
        },
        "",
        "",
        id === w.remote,
      );
    let html = c.heading("Navigation");
    if (w.remote && !this.available(w.remote))
      html += "<p>The assigned remote is unavailable. Keep it for retry or choose a replacement.</p>";
    if (!w.remote && !matches.length)
      html +=
        "<p>No matching remote was found. Assign individual actions for navigation or finish later.</p>";
    html +=
      this.row(
        "Automatic",
        matches.length === 1
          ? this.name(matches[0])
          : matches.length
            ? "Choose Remote"
            : "No matching remote",
        automatic,
        "remote",
        "",
        w.remoteMode !== "manual",
      ) +
      '<details class="eq-other"><summary>Choose Remote</summary>' +
      this.groups(this.ids("remote"), remote) +
      "</details>" +
      this.linkButton("Recheck Devices", () => this.refresh());
    html += c.heading("Power");
    for (const key of this.entry(id).features & 128 || w.wake === "direct"
      ? ["manual", "direct"]
      : ["manual"])
      html += this.row(
        key === "direct" ? "Wake automatically" : "Turn on manually",
        "",
        () => {
          w.wake = key;
          if (key === "manual") delete w.controls?.wake;
          this.render();
        },
        "power",
        "",
        (w.wake || "manual") === key,
      );
    html += '<details class="eq-other"><summary>Volume and mute</summary>';
    const assign = (key) => {
      w.volume = key;
      delete w.audio;
      this.render();
    };
    const output = w.output || id;
    if (output !== "none")
      html += this.row(
        "Use " + this.name(output),
        "",
        () => assign(output),
        "volume",
        "",
        w.volume === output && !w.audio,
      );
    html +=
      this.row("No volume control", "", () => assign("none"), "volume", "", w.volume === "none") +
      this.groups(
        this.ids().filter((k) => k !== output && this.entry(k).features & (4 | 8 | 1024)),
        (k) => this.deviceRow(k, () => assign(k), "", "", w.volume === k && !w.audio),
      );
    for (const [key, system] of Object.entries(c.audioSystems || {})) {
      if (this.backstage || this.c.d.areas.includes(system.room))
        html += this.row(
          system.name,
          this.c.s.areas[system.room],
          () => {
            w.audio = key;
            this.render();
          },
          "volume",
          "",
          w.audio === key,
        );
    }
    html += "</details>";
    html += this.row(
      "Individual actions",
      "Use infrared, scripts or Home Assistant buttons.",
      () => this.go("commands", { id }),
      "edit",
    );
    this.mount(
      html,
      this.later() +
        this.acceptButton("Apply Controls", () => {
          this.change(id, w);
          if (returnToTest) {
            this.frames.pop();
            return this.remotePanel(returnToTest, id);
          }
          this.pop();
        }),
    );
  }
  commands({ id }) {
    this.page("Customize Controls", this.name(id), "Assign only the controls this device supports.", id);
    const p = this.frames.at(-2).work;
    const commands = ["up", "down", "left", "right", "ok", "back", "home", "play", "pause", "wake"];
    if (this.entry(id).live) commands.push("channel_up", "channel_down");
    this.mount(
      commands
        .map((key) => {
          const route = p.controls?.[key];
          return this.row(
            displayTitle(key.replaceAll("_", " ")),
            route ? this.name(route.target) : "Automatic",
            () => this.task("action", { id, key }, route || {}),
            "remote",
          );
        })
        .join(""),
      this.primary("Done", () => this.pop()),
    );
  }
  action({ id, key, work: w }) {
    const c = this.c,
      p = this.frames.at(-3).work;
    this.page(
      this.name(id),
      displayTitle(key.replaceAll("_", " ")),
      "Choose the action to use for this key.",
      id,
    );
    const targets = [...this.ids("remote"), ...this.ids("script"), ...this.ids("button")];
    let html = this.row(
      "Automatic",
      "Use the device’s own controls.",
      () => {
        delete p.controls?.[key];
        this.pop();
      },
      "remote",
    );
    html += this.groups(targets, (k) =>
      this.deviceRow(
        k,
        () => {
          delete w.value;
          delete w.device;
          w.target = k;
          this.render();
        },
        "",
        k.split(".")[0],
        k === w.target,
      ),
    );
    if (w.target?.startsWith("remote.")) {
      html +=
        c.input(
          "Remote command",
          w.value,
          (v) => {
            w.value = v.trim();
            this.remember();
          },
          120,
        ) +
        c.input(
          "Infrared device (optional)",
          w.device,
          (v) => {
            w.device = v.trim();
            this.remember();
          },
          120,
        );
    }
    this.mount(
      html,
      this.acceptButton(
        "Apply Action",
        () => {
          if (w.target.startsWith("remote.") && !w.value) throw Error("Enter the remote command.");
          if (!w.device) delete w.device;
          (p.controls ||= {})[key] = avCopy(w);
          this.pop();
        },
        !w.target,
      ),
    );
  }
  test({ id }) {
    const c = this.c,
      s = this.system(id),
      g = this.db[id];
    this.page(
      "Test Your Setup",
      this.name(id),
      "Ready for your first performance? Choose a favorite and see how Ensemble brings everything together.",
      id,
    );
    let html =
      "<p>Each live test asks before it starts. Discarding edits cannot undo commands already sent.</p>";
    for (const app of s.apps || []) {
      const player = avAppPlayer(s, avAppPlayers(s, this.db, app), app, this.db);
      const title = this.db[player]?.apps?.find((a) => a.id === app)?.name || app;
      html += this.row(
        title,
        player ? this.name(player) : "Needs Setup",
        () => (player ? this.trial(id, "app", app, player) : this.beginApps(id)),
        "play",
      );
    }
    for (const number of s.live ? s.channels || [] : []) {
      const name = g.channels?.find((v) => v.number === number)?.name;
      html += this.row(
        avJoin(number, name),
        "Live TV",
        () => this.trial(id, "channel", number, id),
        "tv",
      );
    }
    for (const source of s.music || [])
      html += this.row(source, "Music", () => this.trial(id, "music", source, id), "volume");
    for (const k of s.sources || [])
      html += this.row(this.name(k), this.db[k]?.input, () => this.trial(id, "source", k, k), "plug");
    html += this.row(
      "Test Controls",
      "Try navigation, playback or volume.",
      () => this.testKeys(id, id),
      "remote",
    );
    this.mount(
      html,
      this.primary("Skip", () => this.pop()),
    );
  }
  trial(id, action, value, source, temporary) {
    const c = this.c;
    if (!c.current() || c.card.options?.preview || !c.card.h.callWS)
      throw Error("Live testing is unavailable.");
    const db = temporary?.db || this.db;
    const payload = {
      type: "ensemble/equipment",
      page: c.key || "new",
      system: id,
      action,
      value,
      test: {
        digest: c.s.digest,
        revision: c.s.revision,
        equipment: avCopy(db),
        entertainment: avCopy(temporary?.sceneSetup || this.sceneSetup),
      },
    };
    if (source && ["key", "play", "pause", "stop"].includes(action)) payload.source = source;
    const send = async (approved) => {
      if (!c.current() || payload.test.revision !== c.card.d.revision) return;
      const result = await c.card.h.callWS(approved ? { ...payload, approved } : payload);
      if (!c.current()) return;
      if (result.status === "confirm") {
        if (!result.approved) throw Error("Please review the connection and try again.");
        const a = actions(c);
        return sheet(
          c,
          "Run this live test?",
          "<p>" +
            avText(result.message) +
            "</p><p>This will operate real equipment. Nothing will be saved.</p>",
          a("Cancel", () => {}) + a("Run Test", () => send(result.approved), "primary"),
        );
      }
      if (result.status !== "ok") throw Error(result.message || "Check your equipment and try again.");
      if (!["key", "volume", "mute", "pause", "play", "stop"].includes(action))
        this.testKeys(id, result.source || source || id, temporary, result.keys);
    };
    return send();
  }
  testKeys(id, source, temporary, keys) {
    const c = this.c,
      g = this.db[id],
      a = actions(c);
    sheet(
      c,
      "Test " + this.name(source) + " controls",
      "<p>Continue to send individual key presses to real equipment. Volume and mute ask separately.</p>",
      a("Cancel", () => {}) +
        a("Continue", () => this.remotePanel(id, source, temporary, keys), "primary"),
    );
  }
  remotePanel(id, source, temporary, reported) {
    const c = this.c,
      g = this.db[id],
      p = this.db[source];
    this.page(
      "Test Your Setup",
      this.name(source),
      "Try the controls and confirm that the intended device responds.",
      source,
      () => this.render(),
    );
    const press = (label, action, value) =>
      c.btn(label, () => this.trial(id, action, value, source, temporary), "soft");
    let html = "";
    const nav = ["up", "left", "ok", "right", "down", "back", "home"];
    const allowed = new Set(reported || []);
    if (!reported) {
      if (
        this.available(p.remote) &&
        ["apple_tv", "androidtv_remote", "samsungtv", "roku"].includes(this.entry(p.remote).platform)
      )
        nav.forEach((key) => allowed.add(key));
      for (const [key, route] of Object.entries(p.controls || {}))
        if (this.available(route.target)) allowed.add(key);
      if (this.entry(source).features & 16384) allowed.add("play");
      if (this.entry(source).features & 1) allowed.add("pause");
    }
    const keys = [...nav, "channel_up", "channel_down"].filter((k) => allowed.has(k));
    if (keys.length)
      html +=
        c.heading("Navigation") +
        '<div class="eq-test">' +
        keys
          .map((k) => press(k === "ok" ? "Select" : displayTitle(k.replaceAll("_", " ")), "key", k))
          .join("") +
        "</div>";
    html += this.linkButton("Customize Controls", () =>
      this.task("controls", { id: source, returnToTest: id }, p),
    );
    const playback = ["play", "pause", "stop"].filter((k) => allowed.has(k));
    if (playback.length)
      html +=
        '<div class="eq-test">' + playback.map((k) => press(displayTitle(k), k, "")).join("") + "</div>";
    const out = this.db[g.output] || {},
      target = g.volume || out.volume || g.output || id;
    const maps = c.audioSystems[g.audio || out.audio]?.maps;
    const sound = [];
    for (const [key, label] of [
      ["down", "Volume −"],
      ["up", "Volume +"],
      ["mute", "Mute"],
    ]) {
      const mute = key === "mute";
      if (
        maps
          ? this.available(maps[key]?.target)
          : this.available(target) && this.entry(target).features & (mute ? 8 : 1024)
      )
        sound.push(press(label, mute ? "mute" : "volume", mute ? "" : key));
    }
    if (g.output !== "none" && sound.length)
      html += c.heading("Sound") + '<div class="eq-test">' + sound.join("") + "</div>";
    this.mount(
      html,
      this.linkButton("Back", () => this.render()) +
        this.primary("Verified", () => {
          this.render();
          c.el.querySelector('[role="alert"]').textContent =
            "Test complete for " + this.name(source) + ".";
        }),
    );
  }
}
