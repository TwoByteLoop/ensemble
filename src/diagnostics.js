/** Active devices and admin-only history. */
class Diagnostics {
  /** Combine current activity with outstanding Home Assistant issues. */
  active() {
    let h = this.issues();
    const d = this.d,
      sec = d.pages.security;
    if (sec) {
      const open = Object.entries(sec.groups).flatMap(([g, ids]) =>
        ids.filter((id) => this.state(id) === "on").map((id) => [g, id]),
      );
      if (open.length)
        h +=
          section("Around the house") +
          list(
            join(open, ([g, id]) =>
              line(
                groups[g]?.[1],
                sec.labels[id] || this.attr(id).friendly_name || cap(id.split(".")[1]),
                groups[g]?.[0] || cap(g),
                "security:" + g,
              ),
            ),
          );
    }
    const running = Object.keys(d.running || {}).filter((e) => this.state(e) === "on");
    if (running.length)
      h +=
        section("Running") + list(join(running, (id) => line("laundry", d.running[id], "Running")));
    const media = Object.keys(d.pages).filter(
      (k) => d.pages[k].av && (this.media(k).dest || this.media(k).pending),
    );
    if (media.length)
      h +=
        section("Entertainment") +
        list(
          join(media, (k) =>
            line(
              "tv",
              d.pages[k].title,
              this.media(k).status,
              (this.media(k).pending ? "sources:" : "remote:") + k,
              "gold",
            ),
          ),
        );
    if (this.listedLights().length)
      h += section(
        "Lights on · " + this.listedLights().length,
        B("checklist", "Turn off listed lights", "text-action"),
      );
    for (const a of this.areas()) {
      const ids = this.ids(a).filter((id) => !d.devices[id].hidden && this.state(id) === "on");
      if (ids.length) h += section(this.label(a)) + this.devices(ids);
    }
    const unknown =
      Object.keys(d.devices).filter((id) => offline(this.state(id))).length +
      (sec
        ? Object.values(sec.groups)
            .flat()
            .filter((id) => offline(this.state(id))).length
        : 0);
    if (unknown) h += help(unknown + " controls or sensors have no current reading.");
    return h || help("No activity reported.");
  }

  /** Render bounded administrative traces without raw command data. */
  historyView() {
    const data = this.history;
    if (!data) return help("Loading history…");
    if (!data.length) return help("No actions recorded since Ensemble started.");
    const choices = ["room", "action", "outcome"];
    const fields = join(
      choices,
      (key) =>
        '<select aria-label="' +
        key +
        '" data-filter="' +
        key +
        '"><option value="">All ' +
        key +
        "s</option>" +
        join(
          [...new Set(data.map((r) => r[key]))],
          (v) =>
            '<option value="' +
            esc(v) +
            '" ' +
            (v === this.filters[key] ? "selected" : "") +
            ">" +
            esc(cap(v)) +
            "</option>",
        ) +
        "</select>",
    );
    const rows = join(
      data.filter((r) => choices.every((k) => !this.filters[k] || this.filters[k] === r[k])),
      (r) =>
        '<details data-run="' +
        esc(r.start) +
        '"><summary>' +
        esc(cap(r.item) + " · " + (this.d.pages[r.room]?.title || cap(r.room))) +
        "<small>" +
        esc(formatTime(r.start)) +
        " · " +
        esc(cap(r.action)) +
        '</small><span class="' +
        esc(r.outcome) +
        '">' +
        esc(cap(r.outcome)) +
        " · " +
        (r.ms / 1000).toFixed(2) +
        " s</span></summary><ol>" +
        join(
          r.steps,
          (s) =>
            "<li>" +
            esc(s.step) +
            '<br><span class="trace">+' +
            s.ms +
            " ms " +
            (s.expected !== ""
              ? " · Expected " + esc(s.expected) + " · Observed " + esc(s.observed)
              : "") +
            "</span></li>",
        ) +
        '</ol><div class="trace">HA context ' +
        esc(r.context) +
        "</div></details>",
    );
    return (
      '<div class="filters">' +
      fields +
      "</div>" +
      (rows || help("No matching runs.")) +
      help(
        "Last " +
          this.d.history_limit +
          " runs. History clears on an integration or Home Assistant restart.",
      )
    );
  }
}
