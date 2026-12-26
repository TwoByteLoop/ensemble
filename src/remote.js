/** Use destinations approved by the backend. Keep the touchpad and transport together. */
class Entertainment {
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
          I(this.deviceGlyph(icon), 19) + esc(name),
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
    let html = section("Watch on", B("sources:" + k, "Devices", "text-action")) + this.inputs(k);
    if (a.adapter === "player")
      html += help(
        "TV input stays manual." + (a.wakePlayers ? "" : " Wake the player with its remote first."),
      );
    const apps = join(Object.entries(d.catalog), ([id, [name]]) => {
      const choices = this.players(k, id);
      if (!choices.length && !a.supported.includes(id)) return "";
      return B(
        "start:" + k + ":" + id,
        this.mark(id) || esc(name),
        "logo " + id + (m.active === id ? " selected" : ""),
        name,
        !d.controls || !choices.length,
        "via:" + k + ":" + id,
        this.serviceColor(id),
      );
    });
    return (
      html +
      (apps ? section("Streaming apps") + '<div class="stream">' + apps + "</div>" : "") +
      (m.dest ? this.footer(k, true) : "")
    );
  }

  /** Keep power and volume controls scoped to entertainment. */
  footer(k, open = false) {
    const link = open ? B("remote:" + k, I("remote", 21) + "Open Remote", "link-remote") : "";
    return (
      '<section class="av-controls">' +
      section("Controls") +
      this.volume(k) +
      '<div class="av-actions">' +
      link +
      B(
        "off:" + k,
        I("power", 20) + "Entertainment Off",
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
      off = !this.d.controls || !this.d.pages[k].av.commands.includes(m.dest),
      p = m.dest;
    const command = (id, g, l) => B("key:" + k + ":" + p + ":" + id, I(g, 21), "", l, off);
    const head =
      '<div class="remoteTop">' +
      B("pick:" + k, I("rooms", 17) + "Apps") +
      B("sources:" + k, I("layers", 18) + "Devices") +
      '</div><button class="track" data-a="playingInfo:' +
      esc(k) +
      '" aria-label="Now Playing details">' +
      I(m.playing ? "wave" : "tv", 18) +
      "<span>" +
      esc(m.pending ? m.status : m.title || m.app || "Home") +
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
        (off ? "disabled" : "") +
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
        B("keyboard:" + k + ":" + p, I("key", 21), "", "Keyboard", off) +
        B("", I("mic", 21), "", "Voice unavailable", true);
      controls = pad + '<div class="remoteBtns">' + row + "</div>";
    } else controls = help("Use the physical remote for this input.");
    return head + controls + this.footer(k);
  }
}
