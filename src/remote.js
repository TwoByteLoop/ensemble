/*
 * A destination is the player or input that will receive an action. An app can have several
 * eligible players. The picker displays the choices, avIntent describes a proposed change, and
 * actions.js asks for confirmation if the change could interrupt someone.
 */
/** Use destinations approved by the backend. Keep the touchpad and transport together. */
class Entertainment {
  /** Resolve exactly one destination and capture what the user is interrupting. */
  avIntent(action) {
    const [kind, sceneId, item, via] = action.split(":");
    const equipment = this.d.pages[sceneId]?.av;
    if (!equipment || !this.d.controls) return null;
    const playback = this.media(sceneId);
    const app = kind === "start" && this.d.catalog[item]?.[0];
    // For an app we can choose among compatible players. For a named TV input the destination is
    // already fixed.
    const routes = app ? this.players(sceneId, item) : [];
    const target = app
      ? via || (routes.includes(playback.dest) ? playback.dest : routes[0])
      : { cast: "google", airplay: "apple" }[item] || item;
    if (kind === "start" && (app ? !routes.includes(target) : !equipment.ready.includes(item)))
      return null;
    if (kind === "off" && !equipment.canOff) return null;
    const unknown = playback.origin === "@unmapped";
    const current = playback.name;
    const next = this.source(sceneId, target) || "TV";
    // Keep the original input along with the requested destination. Confirmation will compare
    // this record with a fresh one.
    const intent = {
      action,
      origin: playback.origin,
      target,
      app,
      current,
      next,
      input: unknown ? this.attr(equipment.tv).source : undefined,
      protected: !!equipment.inputs[playback.dest]?.protect && target !== playback.dest,
    };
    if (kind === "hardware") {
      if (
        !this.canPower(sceneId, item) ||
        (awake(this.state(equipment[item])) ? "sleep" : "wake") !== via
      )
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
    } else if (intent.protected || unknown || (app && playback.dest && target !== playback.dest)) {
      intent.label =
        kind === "off"
          ? "Turn off entertainment"
          : app
            ? "Open on " + next
            : "Switch to " + (this.source(sceneId, item) || next);
      const why = unknown
        ? "The active TV input is unknown."
        : intent.protected
          ? current + " is a protected input."
          : equipment.preferred.includes(playback.dest) && !routes.includes(playback.dest)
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
    const [kind, sceneId, item] = intent.action.split(":");
    const title =
      kind === "hardware"
        ? intent.label + "?"
        : intent.origin === "@unmapped"
          ? "Unknown TV input"
          : intent.app
            ? "Switch player?"
            : "Interrupt " + intent.current + "?";
    const source = this.media(sceneId).dest || "";
    const card = intent.app
      ? '<div class="switch-summary">' +
        (this.d.artwork?.[item]
          ? '<div class="switch-art" style="background:' +
            escapeHtml(this.serviceColor(item)) +
            '">' +
            this.mark(item) +
            "</div>"
          : "") +
        "<div><strong>" +
        escapeHtml(intent.app) +
        "</strong><small>" +
        escapeHtml(intent.current) +
        renderIcon("next", 14) +
        escapeHtml(intent.next) +
        "</small></div></div>"
      : "";
    return [
      title,
      '<div class="av-review">' +
        helpText(intent.reason) +
        card +
        renderButton(
          "proceed:" + sceneId + ":" + source,
          escapeHtml(intent.label),
          "task av-approve",
        ) +
        renderButton("back", "Cancel", "task") +
        "</div>",
    ];
  }

  /** Use only the destinations authorized for the selected app. */
  players(sceneId, id) {
    return this.d.pages[sceneId].av.destinations[id] || [];
  }

  /** Show readiness separately from configured input availability. */
  inputs(sceneId, manual = false) {
    const equipment = this.d.pages[sceneId].av,
      playback = this.media(sceneId);
    const opts = equipment.sources.filter((id) => !equipment.hidden?.includes(id) && (!manual || !["cast", "airplay"].includes(id)));
    return (
      '<div class="sources">' +
      joinMarkup(opts, (id) => {
        const icon = equipment.inputs[id]?.icon || (id === "live" ? "tv" : id);
        const name =
          this.source(sceneId, id) +
          (id === "live" && playback.dest === "live" && playback.title
            ? " · " + playback.title
            : "");
        const asleep = !equipment.ready.includes(id);
        return renderButton(
          "start:" + sceneId + ":" + id,
          renderIcon(this.deviceGlyph(icon), 21) + "<span>" + escapeHtml(name) + "</span>",
          (id === "live" ? "full " : "") + (playback.dest === id ? "selected" : ""),
          this.source(sceneId, id),
          !this.d.controls || asleep,
        );
      }) +
      "</div>"
    );
  }

  /**
   * Render the available apps for this scene and selected player. Keep an approved app visible
   * but disabled when no eligible player can launch it.
   */
  playerAppButtons(dashboard, sceneId, equipment, standard, playback, chosen) {
    const entries=equipment.sceneApps?.filter(id=>Object.hasOwn(dashboard.catalog,id)).map(id=>[id,dashboard.catalog[id]])||Object.entries(dashboard.catalog);
    return joinMarkup(entries, ([id, [name]]) => {
      const choices = this.players(sceneId, id);
      if (!choices.length && !equipment.supported.includes(id)) return "";
      const target = choices.includes(standard)
        ? standard
        : choices.includes(playback.dest)
          ? playback.dest
          : choices[0];
      const player = target ? this.source(sceneId, target) : "Unavailable";
      const alternate = choices.find((x) => x !== target);
      const description =
        player + (alternate ? " · Also on " + this.source(sceneId, alternate) : "");
      return renderButton(
        "start:" +
          sceneId +
          ":" +
          id +
          (target &&
          (chosen || target !== (choices.includes(playback.dest) ? playback.dest : choices[0]))
            ? ":" + target
            : ""),
        '<span class="app-mark"' +
          (dashboard.artwork?.[id]
            ? ' style="background:' + escapeHtml(this.serviceColor(id)) + '"'
            : "") +
          ">" +
          (dashboard.artwork?.[id] ? this.mark(id) : escapeHtml(name)) +
          "</span>" +
          (target !== standard || !target ? "<small>" + escapeHtml(player) + "</small>" : ""),
        "logo " +
          id +
          (dashboard.artwork?.[id] ? " branded" : "") +
          (playback.active === id ? " selected" : ""),
        name,
        !dashboard.controls || !choices.length,
        "via:" + sceneId + ":" + id,
      ).replace("<button", '<button aria-description="' + escapeHtml(description) + '"');
    });
  }
  // An empty destination list means no eligible player can start the app yet.
  picker(sceneId) {
    const equipment = this.d.pages[sceneId].av,
      playback = this.media(sceneId),
      dashboard = this.d;
    const panel = this.stack.at(-1);
    const targets = [...new Set(Object.values(equipment.destinations).flat())].filter((x) =>
      ["apple", "google"].includes(x),
    );
    const chosen = targets.includes(panel?.target) ? panel.target : "";
    // Prefer the explicit choice, then a compatible active player, then the scene's configured
    // preference.
    const standard =
      chosen ||
      (equipment.sceneApps && equipment.preferred.find(x=>targets.includes(x))) ||
      (targets.includes(playback.dest)
        ? playback.dest
        : equipment.preferred.find((x) => targets.includes(x)) || targets[0]);
    const watch = renderButton(
      "watchOptions:" + sceneId,
      "Watch on" + renderIcon(panel?.collapsed ? "down" : "up", 18),
      "watch-options",
    ).replace("<button", '<button aria-expanded="' + !panel?.collapsed + '"');
    const menu =
      targets.length > 1
        ? renderButton(
            "appOptions:" + sceneId,
            panel?.choosing ? "Done" : "Change",
            "change-player",
            "Change app player",
          ).replace("<button", '<button aria-expanded="' + !!panel?.choosing + '"')
        : "";
    const choice =
      panel?.choosing && targets.length > 1
        ? '<div class="app-options"><p>Choose a player for this menu. The TV input stays the same until you open an app.</p><div class="sources">' +
          joinMarkup(targets, (id) =>
            renderButton(
              "appTarget:" + sceneId + ":" + id,
              renderIcon(this.deviceGlyph(id), 21) +
                "<span>" +
                escapeHtml(this.source(sceneId, id)) +
                "</span>",
              standard === id ? "selected" : "",
            ),
          ) +
          "</div></div>"
        : "";
    let html = watch + (panel?.collapsed ? "" : this.inputs(sceneId));
    if (equipment.adapter === "player")
      html += helpText(
        "TV input stays manual." +
          (equipment.wakePlayers ? "" : " Wake the player with its remote first."),
      );
    const apps = this.playerAppButtons(dashboard, sceneId, equipment, standard, playback, chosen);
    return (
      html +
      (apps
        ? '<div class="app-caption"><h3>Streaming apps</h3>' +
          (standard ? "<span>" + escapeHtml(this.source(sceneId, standard)) + "</span>" : "") +
          menu +
          "</div>" +
          choice +
          '<div class="stream">' +
          apps +
          "</div>"
        : "") +
      sharedAudioExtras(this, sceneId) +
      this.footer(sceneId, true)
    );
  }

  /** Keep power and volume controls scoped to entertainment. */
  footer(sceneId, open = false) {
    const link = open
      ? renderButton(
          "remote:" + sceneId,
          renderIcon("remote", 22) + "Remote",
          "link-remote",
          "Open Remote",
          !this.media(sceneId).dest,
        ) + renderButton("sources:" + sceneId, renderIcon("layers", 22) + "Devices", "link-devices")
      : "";
    return (
      '<section class="av-controls">' +
      this.volume(sceneId) +
      '<div class="av-actions">' +
      link +
      renderButton(
        "off:" + sceneId,
        renderIcon("power", 22) + "Off",
        "link-off",
        "Entertainment Off",
        !this.d.controls || !this.d.pages[sceneId].av.canOff,
      ) +
      "</div></section>"
    );
  }

  /** Apply the same destination permission to the tuner, favorites and keypad. */
  live(sceneId, off) {
    const equipment = this.d.pages[sceneId].av,
      last = this.tuned?.[sceneId]?.last;
    // Combine the profile's channel list with shared favorites saved through Home Assistant.
    const fav = joinMarkup([...equipment.channels, ...(equipment.favorites || [])], (station) =>
      renderButton(
        "channel:" + sceneId + ":" + station.number,
        escapeHtml(station.name),
        "",
        station.name,
        off,
      ),
    );
    const keys = joinMarkup([1, 2, 3, 4, 5, 6, 7, 8, 9, "-", 0, "⌫"], (station) =>
      renderButton(
        "digit:" + station,
        escapeHtml(station),
        "",
        station === "⌫" ? "Delete digit" : String(station),
        off,
      ),
    );
    return (
      (fav ? '<div class="moods saved-stations">' + fav + "</div>" : "") +
      '<div class="moods channels">' +
      renderButton("key:" + sceneId + ":live:channel_down", "CH −", "", "Channel down", off) +
      renderButton("channel:" + sceneId + ":" + last, "Last", "", "Last channel", off || !last) +
      renderButton("key:" + sceneId + ":live:channel_up", "CH +", "", "Channel up", off) +
      "</div>" +
      renderButton(
        "keypad",
        renderIcon("key", 18) + (this.keypad ? "Hide keypad" : "Enter channel"),
        "wide",
        "Channel keypad",
        off,
      ) +
      (this.keypad
        ? '<div class="finder"><input type="text" id="channel" placeholder="2-1" aria-label="Channel" maxlength="8" value="' +
          escapeHtml(this.digits || "") +
          '"></div><div class="numpad">' +
          keys +
          "</div>" +
          renderButton("tune:" + sceneId, "Enter", "wide", "Tune", off)
        : "") +
      (this.d.admin ? renderButton("stations:" + sceneId, "Manage favorites", "wide") : "")
    );
  }

  /** Keep one touchpad and the approved transport row for the current source. */
  remote(sceneId) {
    const playback = this.media(sceneId),
      off = !this.canRemote(sceneId, playback.dest),
      playerId = playback.dest;
    const command = (id, iconName, label) =>
      renderButton(
        "key:" + sceneId + ":" + playerId + ":" + id,
        renderIcon(iconName, 22),
        "",
        label,
        !this.canKey(sceneId, playerId, id),
      );
    const head =
      '<div class="remoteTop">' +
      renderButton("pick:" + sceneId, renderIcon("apps", 22) + "Apps") +
      renderButton("sources:" + sceneId, renderIcon("layers", 22) + "Devices") +
      '</div><button class="track" data-a="playingInfo:' +
      escapeHtml(sceneId) +
      '" aria-label="Now Playing details' +
      (playback.paused ? " · Paused" : "") +
      '">' +
      this.mediaIcon(playback) +
      "<span>" +
      escapeHtml(
        playback.pending ? playback.status : playback.title || playback.app || playback.name,
      ) +
      "</span>" +
      renderIcon("next", 14) +
      "</button>";
    let controls = "";
    if (playback.pending || !playerId)
      controls = helpText(
        playback.pending ? playback.status : "Check the active input in Devices.",
      );
    else if (playerId === "live") controls = this.live(sceneId, off);
    else if (["apple", "google"].includes(playerId)) {
      // Keep exactly one touch surface. The arrows are landmarks, not five buttons.
      const pad =
        '<button type="button" class="pad" data-pad="' +
        sceneId +
        '" data-player="' +
        playerId +
        '" data-a="key:' +
        sceneId +
        ":" +
        playerId +
        ':ok" aria-label="Remote touchpad" ' +
        (!this.canKey(sceneId, playerId, "ok") ? "disabled" : "") +
        ">" +
        renderIcon("up", 20) +
        renderIcon("back", 20) +
        "<span>OK</span>" +
        renderIcon("next", 20) +
        renderIcon("down", 20) +
        "</button>";
      const row =
        command("back", "back", "Back") +
        command("home", "home", "Home") +
        command("play", playback.playing ? "pause" : "play", playback.playing ? "Pause" : "Play") +
        renderButton(
          "keyboard:" + sceneId + ":" + playerId,
          renderIcon("key", 22),
          "",
          "Keyboard",
          !this.canKey(sceneId, playerId, "keyboard"),
        );
      controls = pad + '<div class="remoteBtns">' + row + "</div>";
    } else controls = helpText("Use the physical remote for this input.");
    return head + controls + this.footer(sceneId);
  }
}
