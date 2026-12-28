/*
 * Execution History is the administrator's short list of recent commands. The server supplies
 * the steps and their outcomes. These filters only change which rows are visible. They do not
 * rerun an action or modify its record.
 */
/** Active devices and admin-only history. */
class Diagnostics {
  /** Render bounded administrative traces without raw command data. */
  historyView() {
    const data = this.history;
    if (!data) return helpText("Loading history…");
    if (!data.length) return helpText("No actions recorded since Ensemble started.");
    // Build one drop-down for each field that can narrow the history list.
    const choices = ["room", "action", "outcome"];
    const fields = joinMarkup(
      choices,
      (key) =>
        '<select aria-label="' +
        key +
        '" data-filter="' +
        key +
        '"><option value="">All ' +
        key +
        "s</option>" +
        joinMarkup(
          [...new Set(data.map((record) => record[key]))],
          (filterValue) =>
            '<option value="' +
            escapeHtml(filterValue) +
            '" ' +
            (filterValue === this.filters[key] ? "selected" : "") +
            ">" +
            escapeHtml(displayTitle(filterValue)) +
            "</option>",
        ) +
        "</select>",
    );
    const rows = joinMarkup(
      data.filter((record) =>
        choices.every((field) => !this.filters[field] || this.filters[field] === record[field]),
      ),
      (record) =>
        '<details data-run="' +
        escapeHtml(record.start) +
        '"><summary>' +
        escapeHtml(
          displayTitle(record.item) +
            " · " +
            (this.d.pages[record.room]?.title || displayTitle(record.room)),
        ) +
        "<small>" +
        escapeHtml(formatTime(record.start)) +
        " · " +
        escapeHtml(displayTitle(record.action)) +
        '</small><span class="' +
        escapeHtml(record.outcome) +
        '">' +
        escapeHtml(displayTitle(record.outcome)) +
        " · " +
        (record.ms / 1000).toFixed(2) +
        " s</span></summary><ol>" +
        joinMarkup(
          record.steps,
          (step) =>
            "<li>" +
            escapeHtml(step.step) +
            '<br><span class="trace">+' +
            step.ms +
            " ms " +
            (step.expected !== ""
              ? " · Expected " +
                escapeHtml(step.expected) +
                " · Observed " +
                escapeHtml(step.observed)
              : "") +
            "</span></li>",
        ) +
        '</ol><div class="trace">HA context ' +
        escapeHtml(record.context) +
        "</div></details>",
    );
    return (
      '<div class="filters">' +
      fields +
      "</div>" +
      (rows || helpText("No matching runs.")) +
      helpText(
        "Last " +
          this.d.history_limit +
          " runs. History clears on an integration or Home Assistant restart.",
      )
    );
  }
}
