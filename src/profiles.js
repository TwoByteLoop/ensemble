/*
 * This menu handles complete profile ZIP files. Opening, exporting and reviewing are separate
 * from applying. Only Apply replaces settings. A review token lets the server check that both
 * the uploaded files and the active profile still match what the administrator reviewed.
 */
/** Private profile transfers use the current HA session. Nothing goes into localStorage. */
class Profiles {
  exportName(now = new Date()) {
    const config = this.h.config || {};
    const home = (config.location_name || "home").toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, "") || "home";
    const clock = new Intl.DateTimeFormat("en-CA", {
      timeZone: config.time_zone, hourCycle:"h23", year:"numeric", month:"2-digit",
      day:"2-digit", hour:"2-digit", minute:"2-digit", second:"2-digit",
    });
    const part = Object.fromEntries(clock.formatToParts(now).map(x=>[x.type,x.value]));
    return `ensemble_profile_${home}_${part.year}${part.month}${part.day}_${part.hour}${part.minute}${part.second}.zip`;
  }

  /** List administrator actions and independent original-backup downloads. */
  profilePanel() {
    const title = "Profile Management";
    if (this.options?.preview)
      return [
        title,
        helpText(
          "In Home Assistant, administrators can export a private ZIP, review an import or restore a backup. The offline preview has no file access.",
        ),
      ];
    if (!this.profileStatus) return [title, helpText("Reading backups…")];
    const backups = this.profileStatus.backups;
    return [
      title,
      helpText("Profiles contain private settings and backgrounds. Store downloads securely.") +
        list(
          line("layers", "Import ZIP", "Review before replacing settings", "profile:choose") +
            line("history", "Export ZIP", "Save the current profile", "profile:download"),
        ) +
        section("Automatic backups") +
        (backups.length
          ? list(
              joinMarkup(backups, (id) => {
                // Backup IDs begin with a UTC timestamp. Rearrange its digits into a date the
                // browser can display in local time.
                const date = id.replace(
                  /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})\d+Z-.+$/,
                  "$1-$2-$3T$4:$5:$6Z",
                );
                return (
                  line(
                    "history",
                    new Date(date).toLocaleString(),
                    "Before " + id.split("-").at(-1),
                    "profile:restore:" + id,
                  ) +
                  renderButton(
                    "profile:original:" + id,
                    "Download original ZIP",
                    "wide",
                    "Download original ZIP from " + new Date(date).toLocaleString(),
                  )
                );
              }),
            )
          : helpText("A backup is saved before each import, restore or migration.")),
    ];
  }

  /** Render the proposed replacement before a confirmation token is submitted. */
  profileReview() {
    const { review, backup } = this.profileDraft;
    const access = review.controls ? "can control permitted devices" : "has read-only access";
    return [
      backup ? "Review restore" : "Review import",
      helpText(
        "This replaces the entire profile for everyone. Settings, assignments, access, dashboards within Ensemble, logos and backgrounds absent from the new profile will be removed. Ensemble verifies a backup first.",
      ) +
        list(
          line(
            "check",
            "Validated files",
            "Schema " +
              review.source +
              (review.source !== review.schema ? " → " + review.schema : ""),
          ) +
            line("layers", "Scenes", review.scenes.join(" · ") || "No scenes") +
            line(
              "layers",
              review.schema === 3 ? "Home Assistant access" : "Default role",
              review.schema === 3
                ? review.controls
                  ? "All users can control permitted visible devices. Review areas and exclusions before applying."
                  : "Administrator setup only"
                : review.role + " " + access + " · " + review.accounts + " account overrides",
            ),
        ) +
        joinMarkup(review.assignments || [], (reviewData) =>
          list(
            line(
              "house",
              reviewData.name,
              reviewData.areas.join(" · ") +
                " · " +
                reviewData.lights +
                " lights" +
                (reviewData.fan ? " · Fan" : "") +
                (reviewData.media ? " · Entertainment" : ""),
            ),
          ),
        ) +
        joinMarkup(Object.entries(review.files || {}), ([action, files]) =>
          files.length
            ? '<details data-run="scope-' +
              escapeHtml(action) +
              '"><summary>' +
              escapeHtml(action) +
              " · " +
              files.length +
              "</summary>" +
              joinMarkup(files, (name) => helpText(name)) +
              "</details>"
            : "",
        ) +
        helpText(
          "Check scene assignments in Backstage after applying. Your other Home Assistant dashboards are unchanged.",
        ) +
        renderButton("profile:apply", backup ? "Restore profile" : "Replace profile", "wide") +
        (backup ? renderButton("profile:original", "Download original ZIP", "wide") : "") +
        renderButton("back", "Cancel", "wide"),
    ];
  }

  /** Use the current HA session for private downloads and staged ZIP review. */
  async profileRequest(action, backup = "", file = null, token = "") {
    const url =
      "/api/ensemble/profile/" + action + (backup ? "?backup=" + encodeURIComponent(backup) : "");
    // Review and Apply send data to the server. Status and Export just read from it.
    const options = ["apply", "review"].includes(action)
      ? {
          method: "POST",
          body: file,
          headers: { "Content-Type": "application/zip", "X-Ensemble-Review": token },
        }
      : {};
    const response = await this.h.fetchWithAuth(url, options);
    if (!response.ok) {
      const details = await response.json().catch(() => ({}));
      throw Error(details.error || "Profile request failed. Check your access and ZIP size.");
    }
    return action === "export" ? response.blob() : response.json();
  }

  /** Discard late uploads when the originating panel is gone. */
  async profileAction(action, id = "", file = null) {
    if (!this.d?.admin || this.profileBusy) return;
    if (action === "open") {
      this.profileStatus = null;
      await this.open(["profiles"]);
    }
    if (this.options?.preview) return;
    const panel = this.stack.at(-1);
    if (!["profiles", "profileReview"].includes(panel?.[0])) return;
    if (action === "choose") {
      // Use the browser's own file chooser. Only the selected file is available to this page.
      const picker = document.createElement("input");
      picker.type = "file";
      picker.accept = ".zip,application/zip";
      picker.onchange = () => {
        if (picker.files[0] && this.stack.at(-1) === panel)
          this.profileAction("upload", "", picker.files[0]);
      };
      picker.click();
      return;
    }
    // Record which login and sheet started the operation. Both can change
    // while the server verifies a ZIP or writes a backup.
    const epoch = this.epoch;
    const current = () => this.epoch === epoch && this.d?.admin && this.stack.at(-1) === panel;
    this.profileBusy = true;
    try {
      if (action === "open") {
        const status = await this.profileRequest("status");
        if (current()) {
          this.profileStatus = status;
          this.draw();
        }
      } else if (action === "download" || action === "original") {
        const backup = action === "original" ? id || this.profileDraft?.backup : "";
        const exportName = this.exportName();
        const blob = await this.profileRequest("export", backup);
        if (!current()) return;
        const link = document.createElement("a");
        // A blob holds the ZIP bytes in memory. Give the download a temporary address, then let
        // the browser release it.
        link.href = URL.createObjectURL(blob);
        link.download = backup ? "ensemble-" + backup + "-private.zip" : exportName;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      } else if (action === "upload" || action === "restore") {
        if (file?.size > 48000000) throw Error("Use a ZIP under 48 MB.");
        const review = await this.profileRequest("review", id, file);
        if (!current()) return;
        this.profileDraft = { review, backup: id, file };
        await this.open(["profileReview"]);
      } else if (action === "apply" && panel[0] === "profileReview" && this.profileDraft) {
        const draft = this.profileDraft;
        await this.profileRequest("apply", draft.backup, draft.file, draft.review.token);
        // A committed profile will also arrive via the normal update event.
        // Do not close a different menu if the user already left this one.
        if (!current()) return;
        this.hide();
        const synced = await this.sync();
        if (synced && this.epoch === epoch && this.d?.admin)
          this.say("Profile loaded · Backup saved");
      }
    } catch (error) {
      if (!current()) return;
      if (action === "open") this.act("back");
      this.say(error.message || "Unable to process this profile.");
    } finally {
      if (this.epoch === epoch) this.profileBusy = false;
      dashboardRefresh.check();
    }
  }
}
