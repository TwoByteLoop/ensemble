/** Active devices and admin-only history. */
class Diagnostics {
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
