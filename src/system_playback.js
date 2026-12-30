/**
 * The dashboard receives only the systems, shortcuts and keys available to this
 * account. HA resolves the physical route again for every command. Opening a
 * sheet, selecting a system and browsing channels never send device commands.
 */
class SystemPlayback {
  sceneSystem(page, id) {
    const config = this.d?.pages[page]?.entertainment;
    if (!config?.systems?.length) return;
    const find = (key) => config.systems.find((s) => s.id === key);
    if (id) return find(id);
    return find(this.preference("system." + page)) || find(config.default) || config.systems[0];
  }

  systemCaption(page) {
    const s = this.sceneSystem(page);
    if (!s?.available || !s.current || !s.title) return "";
    const context = [s.state === "paused" && "Paused", s.artist || s.name].filter(Boolean).join(" · ");
    return renderButton(
      "system:" + page + ":remote",
      this.mediaIcon({ dest: s.kind === "display" ? "tv" : "music", paused: s.state === "paused" }) +
        renderLabel(s.title, context) +
        renderIcon("next", 15),
      "playing",
      "Now playing · " + s.title + " · Open remote",
    );
  }

  systemTile(page) {
    const s = this.sceneSystem(page);
    if (!s) return "";
    const active = s.sources.find((x) => x.id === s.current);
    const summary = s.available ? s.title || active?.name || s.name : s.name + " · Unavailable";
    const open = renderButton(
      "system:" + page + ":open",
      disc(s.kind === "display" ? "tv" : "volume", "gold", 22) +
        renderLabel("Entertainment", summary) +
        renderIcon("next", 17),
      "ent-title",
      "Entertainment · " + summary,
    );
    const remote =
      s.available && (s.current || s.volume || s.ir || s.mute)
        ? '<div class="tools">' +
          renderButton(
            "system:" + page + ":remote",
            renderIcon("remote", 22) + "Remote",
            "",
            "Open remote",
          ) +
          "</div>"
        : "";
    return (
      '<div class="ent glass ' +
      (remote ? "on" : "idle") +
      '"><div class="ent-row">' +
      open +
      remote +
      "</div></div>"
    );
  }

  systemView(panel) {
    const [kind, page, id] = panel,
      s = this.sceneSystem(page, id);
    if (!s) return this.unavailable();
    const prefix = "system:" + page + ":";
    const controls = s.available && this.d.controls && !panel.waiting;
    const action = (key, value = "") => prefix + key + ":" + encodeURIComponent(value);
    const sourceName = (key) => (key === id ? s.name : s.sources.find((v) => v.id === key)?.name);
    const button = (command, value, title, subtitle, available = true, artwork = "") =>
      renderButton(
        action(command, value),
        (logoType(artwork) ? playbackImage(artwork, logoType(artwork)) : "") +
          renderLabel(title, available ? subtitle : "Needs setup or unavailable"),
        "system-choice",
        title,
        !controls || !available,
      );
    const group = (title, rows) =>
      rows.length ? section(title) + '<div class="system-options">' + rows.join("") + "</div>" : "";
    const station = (item) =>
      button("channel", item.number, item.name, "Channel " + item.number, item.available, item.logo);
    const disabled = !s.available
      ? "This system is unavailable."
      : !this.d.controls
        ? "Controls are off."
        : "";
    let html = disabled ? helpText(disabled) : "";
    if (panel.confirm) {
      return [
        "Continue playback?",
        helpText(panel.confirm.message) +
          '<div class="system-options">' +
          renderButton(prefix + "cancel", "Cancel", "system-choice") +
          renderButton(prefix + "approve", "Continue", "system-choice", "", !controls) +
          "</div>",
        s.name,
      ];
    }
    if (panel.waiting) html += helpText("Waiting for " + s.name + "…");
    if (kind === "systemRemote") {
      const keys = new Set(s.current ? s.keys : []);
      const keyButton = (key, name, icon) =>
        keys.has(key)
          ? renderButton(
              "key:" + page + ":" + s.current + ":" + key,
              (icon ? renderIcon(icon, 21) : "") + escapeHtml(name),
              "",
              name,
              !controls,
            )
          : "";
      const nav = ["up", "down", "left", "right", "ok"];
      if (s.title) html += list(line("play", s.title, s.artist));
      if (nav.every((key) => keys.has(key))) {
        html +=
          '<button type="button" class="pad" data-pad="' +
          escapeHtml(page) +
          '" data-player="' +
          escapeHtml(s.current) +
          '" data-a="key:' +
          escapeHtml(page) +
          ":" +
          escapeHtml(s.current) +
          ':ok" aria-label="Remote touchpad" ' +
          (controls ? "" : "disabled") +
          ">" +
          renderIcon("up", 20) +
          renderIcon("back", 20) +
          "<span>OK</span>" +
          renderIcon("next", 20) +
          renderIcon("down", 20) +
          "</button>";
      } else {
        html += group(
          "Navigation",
          nav
            .filter((k) => keys.has(k))
            .map((k) => keyButton(k, k === "ok" ? "OK" : k[0].toUpperCase() + k.slice(1))),
        );
      }
      const commands =
        keyButton("back", "Back", "back") +
        keyButton("home", "Home", "home") +
        (s.state === "playing" && keys.has("pause")
          ? keyButton("pause", "Pause", "pause")
          : keys.has("play")
            ? keyButton("play", "Play", "play")
            : keyButton("pause", "Pause", "pause")) +
        keyButton("stop", "Stop") +
        keyButton("channel_down", "Channel −") +
        keyButton("channel_up", "Channel +");
      if (commands) html += '<div class="remoteBtns system-transport">' + commands + "</div>";
      if (s.live && s.channels.length && s.current === id) {
        html +=
          section("Favorite Channels") +
          '<div class="system-options system-stations" role="group" aria-label="Favorite Channels">' +
          s.channels.map(station).join("") +
          "</div>";
      }
      if (!s.current)
        html += helpText("Waiting for the active input. Choose a favorite or check your equipment.");
      else if (!keys.size) html += helpText("Use the device remote for this input.");
      if (controls && Number.isFinite(s.volumeLevel)) {
        html +=
          '<div class="volume"><span>Volume</span>' +
          range("systemVolume:" + page, s.volumeLevel, "Volume") +
          "<output>" +
          s.volumeLevel +
          "%</output></div>";
      } else if (s.volume || s.ir) {
        html += group("Volume", [button("volume", "down", "Quieter"), button("volume", "up", "Louder")]);
      }
      if (s.mute)
        html += list(line("volume", s.muted ? "Unmute" : "Mute", "", controls ? prefix + "mute" : ""));
      return [
        sourceName(s.current) || s.name,
        html,
        s.current && s.current !== id ? s.name : this.d.pages[page].title,
      ];
    }
    if (kind === "systemChannels")
      return ["Live TV", html + group("Favorite Channels", s.channels.map(station)), s.name];
    const systems = this.d.pages[page].entertainment.systems;
    if (systems.length > 1)
      html += group(
        "Play on",
        systems.map((item) =>
          renderButton(
            action("select", item.id),
            renderLabel(item.name, item.id === id ? "Selected" : ""),
            "system-choice" + (item.id === id ? " selected" : ""),
            item.name,
            panel.waiting,
          ),
        ),
      );
    html += group(
      "Streaming Apps",
      s.apps.map((app) => button("app", app.id, app.name, sourceName(app.source), app.available)),
    );
    html += group(
      "Music",
      s.music.map((item) => button("music", item, sourceName(item) || item)),
    );
    if (s.live) {
      html += group("Live TV", [
        button("channel", "", "Watch TV", s.startChannel ? "Channel " + s.startChannel : "TV tuner"),
        ...s.channels.filter((item) => s.pins.includes(item.number)).map(station),
      ]);
      if (s.channels.length) html += list(line("tv", "Favorite Channels", "", prefix + "channels"));
    }
    html += group(
      "Inputs",
      s.sources
        .filter((item) => !s.music.includes(item.id))
        .map((item) =>
          button("source", item.id, item.name, item.id === s.current ? "Active" : "", item.available),
        ),
    );
    if (!html) html = helpText("Use the remote for playback and volume.");
    html += list(
      line("remote", "Remote", s.title || sourceName(s.current) || s.name, prefix + "remote"),
    );
    return ["Entertainment", html, s.name];
  }

  async systemAction(page, action, value = "") {
    const panel = this.stack.at(-1);
    const inside = ["systemPick", "systemRemote", "systemChannels"].includes(panel?.[0]);
    if (inside && (panel[1] !== page || panel.waiting)) return;
    const s = this.sceneSystem(page, inside ? panel[2] : undefined);
    if (!s) return;
    if (typeof value === "string") value = decodeURIComponent(value);
    if (action === "open") return this.open(["systemPick", page, s.id]);
    if (action === "remote") return this.open(["systemRemote", page, s.id]);
    if (!inside) return;
    if (action === "channels") return this.open(["systemChannels", page, s.id]);
    if (action === "select" && value && this.sceneSystem(page, value)) {
      this.preference("system." + page, value);
      panel[2] = value;
      panel.confirm = null;
      this.draw(true);
      return;
    }
    if (action === "cancel") {
      panel.confirm = null;
      this.draw(true);
      return;
    }
    if (!this.d.controls || !s.available) return;
    let message = { type: "ensemble/equipment", page, system: s.id, action, value };
    if (action === "approve") {
      if (!panel.confirm) return;
      message = panel.confirm.request;
      panel.confirm = null;
    } else if (panel.confirm) return;
    else if (action === "key") {
      if (!s.current || !s.keys.includes(value) || panel[0] !== "systemRemote") return;
      message.source = s.current;
      if (["play", "pause", "stop"].includes(value)) message.action = value;
    }
    const epoch = this.epoch;
    const current = () =>
      this.epoch === epoch &&
      this.stack.at(-1) === panel &&
      panel[2] === s.id &&
      this.d?.controls &&
      this.sceneSystem(page, s.id);
    const launch = ["app", "music", "channel", "source"].includes(message.action);
    panel.waiting = true;
    if (launch) this.draw(true);
    try {
      const result = await this.h.callWS(message);
      if (!current()) return;
      if (result.status === "confirm") {
        panel.confirm = { message: result.message, request: { ...message, approved: result.approved } };
        return;
      }
      if (result.status !== "ok") throw Error("Check the connection in Backstage.");
      if (launch) {
        await this.sync();
        if (!current()) return;
        if (panel[0] === "systemChannels") this.stack.pop();
        const refreshed = this.sceneSystem(page, s.id);
        if (result.source && refreshed?.current && result.source !== refreshed.current) {
          this.say("A different input is active. Check the display.");
          this.draw(true);
          return;
        }
        if (this.stack.at(-1)?.[0] !== "systemRemote") await this.open(["systemRemote", page, s.id]);
      } else this.refreshSoon();
    } catch (error) {
      if (current()) this.say(error.message || "Check your equipment and try again.");
    } finally {
      panel.waiting = false;
      if (current() && (launch || panel.confirm || action === "approve")) this.draw(true);
    }
  }
}
