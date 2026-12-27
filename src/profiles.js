/** Private profile transfers use the current HA session. Nothing goes into localStorage. */
class Profiles {
  /** List administrator actions and independent original-backup downloads. */
  profilePanel() {
    const title = "Profile Management";
    if (this.options?.preview)
      return [
        title,
        help(
          "In Home Assistant, administrators can export a private ZIP, review an import or restore a backup. The offline preview has no file access.",
        ),
      ];
    if (!this.profileStatus) return [title, help("Reading backups…")];
    const backups = this.profileStatus.backups;
    return [
      title,
      help("Profiles contain private settings and backgrounds. Store downloads securely.") +
        list(
          line("layers", "Import ZIP", "Review before replacing settings", "profile:choose") +
            line("history", "Export ZIP", "Save the current profile", "profile:download"),
        ) +
        section("Automatic backups") +
        (backups.length
          ? list(
              join(backups, (id) => {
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
                  B(
                    "profile:original:" + id,
                    "Download original ZIP",
                    "wide",
                    "Download original ZIP from " + new Date(date).toLocaleString(),
                  )
                );
              }),
            )
          : help("A backup is saved before each import, restore or migration.")),
    ];
  }

  /** Render the proposed replacement before a confirmation token is submitted. */
  profileReview() {
    const { review, backup } = this.profileDraft;
    const access = review.controls ? "can control permitted devices" : "has read-only access";
    return [
      backup ? "Review restore" : "Review import",
      help(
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
        join(review.assignments || [], (x) =>
          list(
            line(
              "house",
              x.name,
              x.areas.join(" · ") +
                " · " +
                x.lights +
                " lights" +
                (x.fan ? " · Fan" : "") +
                (x.media ? " · Entertainment" : ""),
            ),
          ),
        ) +
        join(Object.entries(review.files || {}), ([action, files]) =>
          files.length
            ? '<details data-run="scope-' +
              esc(action) +
              '"><summary>' +
              esc(action) +
              " · " +
              files.length +
              "</summary>" +
              join(files, (name) => help(name)) +
              "</details>"
            : "",
        ) +
        help(
          "Check scene assignments in Backstage after applying. Your other Home Assistant dashboards are unchanged.",
        ) +
        B("profile:apply", backup ? "Restore profile" : "Replace profile", "wide") +
        (backup ? B("profile:original", "Download original ZIP", "wide") : "") +
        B("back", "Cancel", "wide"),
    ];
  }

  /** Use the current HA session for private downloads and staged ZIP review. */
  async profileRequest(action, backup = "", file = null, token = "") {
    const url =
      "/api/ensemble/profile/" + action + (backup ? "?backup=" + encodeURIComponent(backup) : "");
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
    this.profileBusy = true;
    try {
      if (action === "open") {
        const status = await this.profileRequest("status");
        if (this.stack.at(-1) === panel) {
          this.profileStatus = status;
          this.draw();
        }
      } else if (action === "download" || action === "original") {
        const backup = action === "original" ? id || this.profileDraft?.backup : "";
        const blob = await this.profileRequest("export", backup);
        if (this.stack.at(-1) !== panel || !this.d?.admin) return;
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "ensemble-" + (backup || "profile") + "-private.zip";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      } else if (action === "upload" || action === "restore") {
        if (file?.size > 48000000) throw Error("Use a ZIP under 48 MB.");
        const review = await this.profileRequest("review", id, file);
        if (this.stack.at(-1) !== panel || !this.d?.admin) return;
        this.profileDraft = { review, backup: id, file };
        await this.open(["profileReview"]);
      } else if (action === "apply" && panel[0] === "profileReview" && this.profileDraft) {
        const draft = this.profileDraft;
        await this.profileRequest("apply", draft.backup, draft.file, draft.review.token);
        this.hide();
        await this.sync();
        this.say("Profile loaded · Backup saved");
      }
    } catch (error) {
      if (action === "open" && this.stack.at(-1) === panel) this.act("back");
      this.say(error.message || "Unable to process this profile.");
    } finally {
      this.profileBusy = false;
    }
  }
}
