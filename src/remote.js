/** Use destinations approved by the backend. Keep the touchpad and transport together. */
class Entertainment {
  /** Resolve exactly one destination and capture what the user is interrupting. */
  avIntent(action) {
    const [kind, k, item, via] = action.split(":");
    const a = this.d.pages[k]?.av;
    if (!a || !this.d.controls) return null;
    const m = this.media(k);
    const app = kind === "start" && this.d.catalog[item]?.[0];
    const routes = app ? this.players(k, item) : [];
    const target = app
      ? via || (routes.includes(m.dest) ? m.dest : routes[0])
      : { cast: "google", airplay: "apple" }[item] || item;
    if (kind === "start" && (app ? !routes.includes(target) : !a.ready.includes(item))) return null;
    if (kind === "off" && !a.canOff) return null;
    const unknown = m.origin === "@unmapped";
    const current = m.name;
    const next = this.source(k, target) || "TV";
    const intent = {
      action,
      origin: m.origin,
      target,
      app,
      current,
      next,
      input: unknown ? this.attr(a.tv).source : undefined,
      protected: !!a.inputs[m.dest]?.protect && target !== m.dest,
    };
    if (kind === "hardware") {
      if (!this.canPower(k, item) || (awake(this.state(a[item])) ? "sleep" : "wake") !== via)
        return null;
      const verb =
        item === "tv"
          ? via === "wake"
            ? "Turn on"
            : "Turn off"
          : via === "wake"
            ? "Wake"
            : "Sleep";
      intent.label = verb + " " + next;
      intent.reason =
        "HDMI-CEC may interrupt playback, wake equipment, change the input or turn off the TV.";
    } else if (intent.protected || unknown || (app && m.dest && target !== m.dest)) {
      intent.label =
        kind === "off"
          ? "Turn off entertainment"
          : app
            ? "Open on " + next
            : "Switch to " + (this.source(k, item) || next);
      const why = unknown
        ? "The active TV input is unknown."
        : intent.protected
          ? current + " is a protected input."
          : a.preferred.includes(m.dest) && !routes.includes(m.dest)
            ? app + " has no available shortcut on " + current + "."
            : current + " is active.";
      intent.reason =
        why +
        " " +
        (kind === "off"
          ? "Turning off entertainment"
          : app
            ? "Opening " + app + " on " + next
            : "Switching to " + next) +
        " will interrupt the current activity.";
    }
    return intent;
  }

  /** Consent belongs to this open sheet, never to the previous action. */
  confirmAV(intent) {
    const [kind, k, item] = intent.action.split(":");
    const title =
      kind === "hardware"
        ? intent.label + "?"
        : intent.origin === "@unmapped"
          ? "Unknown TV input"
          : intent.app
            ? "Switch player?"
            : "Interrupt " + intent.current + "?";
    const source = this.media(k).dest || "";
    const card = intent.app
      ? '<div class="switch-summary">' +
        (this.d.artwork?.[item]
          ? '<div class="switch-art" style="background:' +
            esc(this.serviceColor(item)) +
            '">' +
            this.mark(item) +
            "</div>"
          : "") +
        "<div><strong>" +
        esc(intent.app) +
        "</strong><small>" +
        esc(intent.current) +
        I("next", 14) +
        esc(intent.next) +
        "</small></div></div>"
      : "";
    return [
      title,
      '<div class="av-review">' +
        help(intent.reason) +
        card +
        B("proceed:" + k + ":" + source, esc(intent.label), "task av-approve") +
        B("back", "Cancel", "task") +
        "</div>",
    ];
  }

  /** Use only the destinations authorized for the selected app. */
  players(k, id) {
    return this.d.pages[k].av.destinations[id] || [];
  }

  /** Show readiness separately from configured input availability. */
  inputs(k, manual = false) {
    const a = this.d.pages[k].av,
      m = this.media(k);
    const opts = a.sources.filter((id) => !manual || !["cast", "airplay"].includes(id));
    return (
      '<div class="sources">' +
      join(opts, (id) => {
        const icon = a.inputs[id]?.icon || (id === "live" ? "tv" : id);
        const name =
          this.source(k, id) +
          (id === "live" && m.dest === "live" && m.title ? " · " + m.title : "");
        const asleep = !a.ready.includes(id);
        return B(
          "start:" + k + ":" + id,
          I(this.deviceGlyph(icon), 21) + "<span>" + esc(name) + "</span>",
          (id === "live" ? "full " : "") + (m.dest === id ? "selected" : ""),
          this.source(k, id),
          !this.d.controls || asleep,
        );
      }) +
      "</div>"
    );
  }

  // An empty destination list means no eligible player can start the app yet.
  picker(k) {
    const a = this.d.pages[k].av,
      m = this.media(k),
      d = this.d;
    const panel = this.stack.at(-1);
    const targets = [...new Set(Object.values(a.destinations).flat())].filter((x) =>
      ["apple", "google"].includes(x),
    );
    const chosen = targets.includes(panel?.target) ? panel.target : "";
    const standard =
      chosen ||
      (targets.includes(m.dest)
        ? m.dest
        : a.preferred.find((x) => targets.includes(x)) || targets[0]);
    const watch = B(
      "watchOptions:" + k,
      "Watch on" + I(panel?.collapsed ? "down" : "up", 18),
      "watch-options",
    ).replace("<button", '<button aria-expanded="' + !panel?.collapsed + '"');
    const menu =
      targets.length > 1
        ? B(
            "appOptions:" + k,
            panel?.choosing ? "Done" : "Change",
            "change-player",
            "Change app player",
          ).replace("<button", '<button aria-expanded="' + !!panel?.choosing + '"')
        : "";
    const choice =
      panel?.choosing && targets.length > 1
        ? '<div class="app-options"><p>Choose a player for this menu. The TV input stays the same until you open an app.</p><div class="sources">' +
          join(targets, (id) =>
            B(
              "appTarget:" + k + ":" + id,
              I(this.deviceGlyph(id), 21) + "<span>" + esc(this.source(k, id)) + "</span>",
              standard === id ? "selected" : "",
            ),
          ) +
          "</div></div>"
        : "";
    let html = watch + (panel?.collapsed ? "" : this.inputs(k));
    if (a.adapter === "player")
      html += help(
        "TV input stays manual." + (a.wakePlayers ? "" : " Wake the player with its remote first."),
      );
    const apps = join(Object.entries(d.catalog), ([id, [name]]) => {
      const choices = this.players(k, id);
      if (!choices.length && !a.supported.includes(id)) return "";
      const target = choices.includes(standard)
        ? standard
        : choices.includes(m.dest)
          ? m.dest
          : choices[0];
      const player = target ? this.source(k, target) : "Unavailable";
      const alternate = choices.find((x) => x !== target);
      const description = player + (alternate ? " · Also on " + this.source(k, alternate) : "");
      return B(
        "start:" +
          k +
          ":" +
          id +
          (target && (chosen || target !== (choices.includes(m.dest) ? m.dest : choices[0]))
            ? ":" + target
            : ""),
        '<span class="app-mark"' +
          (d.artwork?.[id] ? ' style="background:' + esc(this.serviceColor(id)) + '"' : "") +
          ">" +
          (d.artwork?.[id] ? this.mark(id) : esc(name)) +
          "</span>" +
          (target !== standard || !target ? "<small>" + esc(player) + "</small>" : ""),
        "logo " + id + (d.artwork?.[id] ? " branded" : "") + (m.active === id ? " selected" : ""),
        name,
        !d.controls || !choices.length,
        "via:" + k + ":" + id,
      ).replace("<button", '<button aria-description="' + esc(description) + '"');
    });
    return (
      html +
      (apps
        ? '<div class="app-caption"><h3>Streaming apps</h3>' +
          (standard ? "<span>" + esc(this.source(k, standard)) + "</span>" : "") +
          menu +
          "</div>" +
          choice +
          '<div class="stream">' +
          apps +
          "</div>"
        : "") +
      this.footer(k, true)
    );
  }

  /** Keep power and volume controls scoped to entertainment. */
  footer(k, open = false) {
    const link = open
      ? B(
          "remote:" + k,
          I("remote", 22) + "Remote",
          "link-remote",
          "Open Remote",
          !this.media(k).dest,
        ) + B("sources:" + k, I("layers", 22) + "Devices", "link-devices")
      : "";
    return (
      '<section class="av-controls">' +
      this.volume(k) +
      '<div class="av-actions">' +
      link +
      B(
        "off:" + k,
        I("power", 22) + "Off",
        "link-off",
        "Entertainment Off",
        !this.d.controls || !this.d.pages[k].av.canOff,
      ) +
      "</div></section>"
    );
  }

  /** Apply the same destination permission to the tuner, favorites and keypad. */
  live(k, off) {
    const a = this.d.pages[k].av,
      last = this.tuned?.[k]?.last;
    const fav = join([...a.channels, ...(a.favorites || [])], (x) =>
      B("channel:" + k + ":" + x.number, esc(x.name), "", x.name, off),
    );
    const keys = join([1, 2, 3, 4, 5, 6, 7, 8, 9, "-", 0, "⌫"], (x) =>
      B("digit:" + x, esc(x), "", x === "⌫" ? "Delete digit" : String(x), off),
    );
    return (
      (fav ? '<div class="moods saved-stations">' + fav + "</div>" : "") +
      '<div class="moods channels">' +
      B("key:" + k + ":live:channel_down", "CH −", "", "Channel down", off) +
      B("channel:" + k + ":" + last, "Last", "", "Last channel", off || !last) +
      B("key:" + k + ":live:channel_up", "CH +", "", "Channel up", off) +
      "</div>" +
      B(
        "keypad",
        I("key", 18) + (this.keypad ? "Hide keypad" : "Enter channel"),
        "wide",
        "Channel keypad",
        off,
      ) +
      (this.keypad
        ? '<div class="finder"><input type="text" id="channel" placeholder="2-1" aria-label="Channel" maxlength="8" value="' +
          esc(this.digits || "") +
          '"></div><div class="numpad">' +
          keys +
          "</div>" +
          B("tune:" + k, "Enter", "wide", "Tune", off)
        : "") +
      (this.d.admin ? B("stations:" + k, "Manage favorites", "wide") : "")
    );
  }

  /** Keep one touchpad and the approved transport row for the current source. */
  remote(k) {
    const m = this.media(k),
      off = !this.canRemote(k, m.dest),
      p = m.dest;
    const command = (id, g, l) =>
      B("key:" + k + ":" + p + ":" + id, I(g, 22), "", l, !this.canKey(k, p, id));
    const head =
      '<div class="remoteTop">' +
      B("pick:" + k, I("apps", 22) + "Apps") +
      B("sources:" + k, I("layers", 22) + "Devices") +
      '</div><button class="track" data-a="playingInfo:' +
      esc(k) +
      '" aria-label="Now Playing details' +
      (m.paused ? " · Paused" : "") +
      '">' +
      this.mediaIcon(m) +
      "<span>" +
      esc(m.pending ? m.status : m.title || m.app || m.name) +
      "</span>" +
      I("next", 14) +
      "</button>";
    let controls = "";
    if (m.pending || !p)
      controls = help(m.pending ? m.status : "Check the active input in Devices.");
    else if (p === "live") controls = this.live(k, off);
    else if (["apple", "google"].includes(p)) {
      // Keep exactly one touch surface. The arrows are landmarks, not five buttons.
      const pad =
        '<button type="button" class="pad" data-pad="' +
        k +
        '" data-player="' +
        p +
        '" data-a="key:' +
        k +
        ":" +
        p +
        ':ok" aria-label="Remote touchpad" ' +
        (!this.canKey(k, p, "ok") ? "disabled" : "") +
        ">" +
        I("up", 20) +
        I("back", 20) +
        "<span>OK</span>" +
        I("next", 20) +
        I("down", 20) +
        "</button>";
      const row =
        command("back", "back", "Back") +
        command("home", "home", "Home") +
        command("play", m.playing ? "pause" : "play", m.playing ? "Pause" : "Play") +
        B("keyboard:" + k + ":" + p, I("key", 22), "", "Keyboard", !this.canKey(k, p, "keyboard"));
      controls = pad + '<div class="remoteBtns">' + row + "</div>";
    } else controls = help("Use the physical remote for this input.");
    return head + controls + this.footer(k);
  }
}
