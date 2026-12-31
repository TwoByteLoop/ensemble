/*
 * A button carries a short instruction in its data-a attribute. The click handler in gestures.js
 * passes it to act. For example, "dev:light.demo_panel" selects the device branch, which asks HA
 * to toggle that light. Selecting a menu can end here without sending any device command.
 */
/** Dispatch explicit UI actions and confirm interruptions. */
class Actions {
  /**
   * These button instructions require administrator access. This check keeps them out of the
   * normal interaction flow. Home Assistant enforces access again when a request arrives.
   */
  requiresAdmin(kind) {
    return [
      "setup",
      "refreshDashboard",
      "openHA",
      "report",
      "assign",
      "approve",
      "apply",
      "history",
      "reload",
      "rehearsal",
      "studio",
      "profile",
      "profileReview",
      "profiles",
      "stations",
      "station",
      "editStation",
      "saveStation",
      "removeStation",
    ].includes(kind);
  }

  /**
   * Apply a five-point change only to the lamp that is still open. Zero turns it off. Positive
   * requests stay inside the configured range, even if the lamp has a higher minimum.
   */
  stepBrightness(dashboard, targetKey, argument) {
    const panel = this.stack.at(-1);
    if (panel?.[0] !== "lamp" || panel[1] !== targetKey || !["-5", "5"].includes(argument)) return;
    const range = this.$("#sheet .device input[data-range]");
    if (range && range.dataset.range === "device:" + targetKey) {
      // A second tap may arrive before the first repaint or device report.
      // Start at the pending percentage so two +5 taps actually add ten.
      const currentPercent = this.requestedLevel(range.dataset.range, Number(range.value));
      const device = dashboard.devices[targetKey];
      const requestedPercent = currentPercent + Number(argument);
      // Keep Off reachable even when the dimmer has a minimum. For example, a request
      // of 3% on a 10–80% lamp becomes 10%, but a request of 0% still means Off.
      const limitedPercent =
        requestedPercent <= 0
          ? 0
          : Math.max(device.min ?? 0, Math.min(device.max ?? 100, requestedPercent));
      if (limitedPercent !== currentPercent) return this.commitLevel(range, limitedPercent);
    }
  }

  /**
   * Change the app chooser for the current scene and redraw it in place. A stale tap from an
   * earlier scene must leave the new chooser alone.
   */
  adjustAppPicker(dashboard, kind, targetKey, argument) {
    const panel = this.stack.at(-1);
    if (panel?.[0] !== "pick" || panel?.[1] !== targetKey) return;
    if (kind === "watchOptions") panel.collapsed = !panel.collapsed;
    else if (kind === "appOptions") panel.choosing = !panel.choosing;
    else if (
      ["apple", "google"].includes(argument) &&
      Object.values(dashboard.pages[targetKey].av.destinations).some((players) =>
        players.includes(argument),
      )
    ) {
      panel.target = argument;
      panel.choosing = false;
    }
    this.draw(true);
    if (panel.choosing) this.$(".app-options")?.scrollIntoView({ block: "nearest" });
  }

  /**
   * Download a count-only diagnostic summary. The browser creates a temporary address for the
   * JSON file. Release that address after the download begins.
   */
  downloadDiagnostics(dashboard) {
    const data = {
      version: dashboard.version,
      scenes: Object.keys(dashboard.review || {}).length,
      issues: dashboard.issues?.length,
      controls: Object.keys(dashboard.devices).length,
      offline: Object.keys(dashboard.devices).filter((id) => offline(this.state(id))).length,
    };
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    link.download = "ensemble-diagnostics.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 3000);
  }

  /**
   * Update the open chart in response to a toolbar button. The target is an index, a sensor
   * identifier or a duration in hours, depending on the button.
   */
  adjustChart(kind, targetKey) {
    if (kind === "dates") return this.changeDates(targetKey);
    if (kind === "chartReset") {
      const panel = this.stack.at(-1);
      if (!panel?.chart) return;
      panel.inspected = null;
      return this.syncInspector(panel);
    }
    if (kind === "band" || kind === "highlight") {
      const panel = this.stack.at(-1);
      if (kind === "band") panel.allLines = !panel.allLines;
      else {
        panel.selected = +targetKey;
        panel.selectedArea = panel.chart?.indoor[panel.selected]?.areas?.[0];
        panel.hidden?.delete(+targetKey);
        panel.allLines = false;
      }
      return this.draw(true);
    }
    if (kind === "outside") {
      const panel = this.stack.at(-1);
      panel.outside ??= new Set();
      if (!panel.outside.delete(targetKey)) {
        panel.outside.add(targetKey);
        const seriesIndex = this.overlayPlan(panel).series.findIndex((series) => series.outside);
        if (seriesIndex >= 0) panel.hidden?.delete(seriesIndex);
      }
      return this.loadOverlay(panel);
    }
    // Changing the time span also clears the selected point. Its time might fall outside the
    // new chart.
    if (kind === "period") {
      const parts = this.stack.at(-1);
      if (
        !parts ||
        !["climateRoom", "floorPlot", "trend"].includes(parts[0]) ||
        ![24, 72, 168, 720].includes(+targetKey)
      )
        return;
      parts.hours = +targetKey;
      parts.editDate = false;
      parts.inspected = parts.dates = null;
      return parts[0] === "trend" ? this.loadTrend(parts) : this.loadOverlay(parts);
    }
    if (kind === "trace") {
      const panel = this.stack.at(-1);
      if (!panel) return;
      panel.hidden ??= new Set();
      if (!panel.hidden.delete(+targetKey)) panel.hidden.add(+targetKey);
      if (panel.chart?.indoor.every((series, seriesIndex) => panel.hidden.has(seriesIndex)))
        panel.hidden.clear();
      return this.draw(true);
    }
  }

  /**
   * Identify instructions handled by the settings panel. Keeping the list separate makes it
   * easier to follow the order of the dispatch checks.
   */
  isSettingsAction(kind) {
    return [
      "stations",
      "saveStation",
      "editStation",
      "renameStation",
      "removeStation",
      "profile",
      "reload",
    ].includes(kind);
  }

  /**
   * Toggle one room in What's On. Remember its new state before drawing the replacement
   * buttons. The old button is removed during that redraw, so find the new one by instruction.
   */
  toggleActiveRoom(instruction, targetKey) {
    const panel = this.stack.at(-1);
    const button = this.$('[data-a="' + CSS.escape(instruction) + '"]');
    if (!button || panel?.[0] !== "active") return;
    panel.rooms.set(targetKey, button.getAttribute("aria-expanded") !== "true");
    this.draw(true);
    return this.revealChildren(instruction, true);
  }

  /**
   * Route one button press to a menu or an HA command. The server rechecks access.
   * @param {string} instruction Button data, such as "level:light.demo_panel:5".
   * @param {boolean} [confirmed] True after the user accepts an interruption prompt.
   * @returns {Promise<*>} Completes when the selected action's handler finishes.
   */
  async act(instruction, confirmed = false) {
    if (!instruction) return;
    // Split the instruction into up to four fields. The second field usually names a page or a
    // device. Missing fields get the value undefined.
    const [kind, targetKey, argument, via] = instruction.split(":"),
      dashboard = this.d;
    if (kind === "retry") return this.sync();
    if (!dashboard) return;
    if (this.options?.draftPreview && (this.requiresAdmin(kind) || ["compose","openHA","rehearsal","report","weatherHint"].includes(kind))) return;
    if (!dashboard.admin && this.requiresAdmin(kind)) return;
    if (kind === "refreshDashboard" && this.stack.at(-1)?.[0] === "setup")
      return dashboardRefresh.manual(this);
    if(kind==="compose" && this.d.admin && !this.options?.preview && this.stack.at(-1)?.[0]!=="rehearsal")
      return openComposer(this,targetKey);
    if (kind === "rehearsal") return this.rehearsalAction(targetKey, argument, via);
    // Only the report router may leave the read-only report for Compose.
    if (this.stack.at(-1)?.[0] === "rehearsal") {
      if (!["back", "dismiss"].includes(kind)) return;
      if (this.stack.at(-1).pilot.note) return this.rehearsalAction("list");
    }
    if (kind === "system") return this.systemAction(targetKey, argument, via);
    if (kind === "key" && this.stack.at(-1)?.[0] === "systemRemote") {
      if (this.canKey(targetKey, argument, via)) return this.systemAction(targetKey, "key", via);
      return;
    }
    if (kind === "keyboard" && !this.canKey(targetKey, argument, "keyboard")) return;
    if (kind === "level") return this.stepBrightness(dashboard, targetKey, argument);
    if (kind === "inspect") return this.inspectReading(+targetKey);
    if (["watchOptions", "appOptions", "appTarget"].includes(kind)) {
      return this.adjustAppPicker(dashboard, kind, targetKey, argument);
    }
    if (kind === "roomOffline" || kind === "readingInfo") return this.open([kind, targetKey]);
    if (kind === "recheckReading") return this.recheckReading();
    if (kind === "unavailableItems") {
      const panel = this.stack.at(-1);
      if (panel?.[0] !== "active") return;
      panel.unavailableOpen = !panel.unavailableOpen;
      this.draw(true);
      if (panel.unavailableOpen) {
        const body = this.$("#sheet .body"), button = this.$('[data-a="unavailableItems"]');
        if (button && button.getBoundingClientRect().bottom + 90 > body.getBoundingClientRect().bottom)
          body.scrollTop += button.getBoundingClientRect().top - body.getBoundingClientRect().top;
      }
      return;
    }
    if (kind === "activeRoom") return this.toggleActiveRoom(instruction, targetKey);
    if (kind === "openHA" && dashboard.admin) {
      if (this.options?.preview) return this.say("Local shortcut · /lovelace");
      this.depart();
      location.assign("/lovelace");
      return;
    }
    if (kind === "report" && dashboard.admin) return this.downloadDiagnostics(dashboard);
    let intent;
    if (["start", "off", "hardware"].includes(kind)) {
      intent = this.avIntent(instruction);
      if (!intent) return this.say("That action is no longer available. Check Devices.");
      if (intent.label && !confirmed) {
        const panel = ["confirm", targetKey, this.media(targetKey).dest];
        panel.intent = intent;
        return this.open(panel);
      }
      if (kind === "hardware") {
        this.hide();
        return this.service("equipment", { room: targetKey, player: argument, command: via }).catch(
          (error) => this.say(error.message),
        );
      }
    }
    if (kind === "fold") {
      const key = decodeURIComponent(targetKey);
      this.expanded ??= new Set();
      if (!this.expanded.delete(key)) this.expanded.add(key);
      this.draw(true);
      return this.revealChildren(instruction, false);
    }
    if (kind === "weatherHint") return this.placeAction();
    if (kind === "place" || (kind === "back" && this.stack.at(-1)?.[0] === "weatherPlace"))
      return this.placeAction(kind === "back" ? "back" : targetKey, argument);
    if (kind === "studio")
      return this.studioAction(targetKey, argument).catch((error) => this.say(error.message));
    if (["dates", "chartReset", "band", "highlight", "outside", "period", "trace"].includes(kind))
      return this.adjustChart(kind, targetKey);
    try {
      // The action string stays intact for confirmation, interruption and retry.
      // Group the parsed fields into one object. Each handler below names just the fields it
      // needs between braces in its parameter list.
      const action = {
        kind,
        k: targetKey,
        arg: argument,
        via,
        d: dashboard,
        a: instruction,
        confirmed,
        intent,
      };
      if (["go", "step", "home", "dismiss", "back", "zone", "forecastPage"].includes(kind))
        return await this.navigationAction(action);
      if (
        [
          "checklist",
          "approvedLights",
          "series",
          "clear",
          "dev",
          "zlight",
          "light",
          "audio",
        ].includes(kind)
      )
        return await this.controlAction(action);
      if (["assign", "approve", "apply"].includes(kind)) return await this.assignmentAction(action);
      if (this.isSettingsAction(kind)) return await this.settingsAction(action);
      if (["off", "proceed", "again"].includes(kind)) return await this.powerAction(action);
      if (kind === "start") return await this.launchAction(action);
      if (["send", "key"].includes(kind)) return await this.commandAction(action);
      if (["keypad", "digit", "tune", "channel", "app"].includes(kind))
        return await this.channelAction(action);
      return await this.open([kind, targetKey, argument, via]);
    } catch (error) {
      this.say(error.message || "Command failed. Check Execution History.");
      this.sync();
    }
  }

  /** Navigation and history. */
  async navigationAction({ kind, k: pageOrStep, d: dashboard }) {
    switch (kind) {
      case "go":
        return this.go(pageOrStep);
      case "step":
        if (dashboard.order.length < 2 || !["1", "-1"].includes(pageOrStep)) return;
        return this.go(
          dashboard.order[
            (dashboard.order.indexOf(this.page) + Number(pageOrStep) + dashboard.order.length) %
              dashboard.order.length
          ],
          Number(pageOrStep),
        );
      case "home":
        return this.go(this.last);
      case "dismiss":
        return this.hide(true);
      case "back":
        if (this.stack.at(-1)?.[0] === "weather") this.stopWeatherUpdates();
        if (this.stack.at(-1)?.editDate) return this.changeDates("cancel");
        if (this.stack.at(-1)?.[0] === "studio") {
          if (this.studio?.weatherOnly) this.studio = this.studio.previous;
          else this.rememberStudioEdit(this.studio);
        }
        if (this.stack.at(-1)?.[0] === "profileReview") this.profileDraft = null;
        if (this.stack.length <= 1) return this.hide(true);
        // Remove only the current sheet. The previous one still remembers its scroll position
        // and which lists were expanded.
        this.stack.pop();
        dashboardRefresh.check();
        return this.draw();
      case "zone":
        this.floor = ["", ...this.floors()][+pageOrStep];
        return this.paint();
      case "forecastPage": {
        const element = this.$(".hourly");
        element.scrollBy({
          left: Number(pageOrStep) * element.clientWidth,
          behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "instant" : "smooth",
        });
        return;
      }
    }
  }

  /** Scroll only enough to show children while keeping their parent visible. */
  revealChildren(instruction, direct) {
    const btn = this.$('[data-a="' + CSS.escape(instruction) + '"]');
    const list = (direct ? btn : btn?.parentElement)?.nextElementSibling;
    if (list?.matches(".list")) {
      const body = this.$(".body");
      body.scrollTop += Math.max(
        0,
        Math.min(
          list.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom,
          btn.getBoundingClientRect().top - body.getBoundingClientRect().top,
        ),
      );
    }
  }

  /** Lighting review, volume and changes to a single device. */
  async controlAction({ kind, k: targetId, arg: argument, via }) {
    switch (kind) {
      case "checklist":
        this.review = this.listedLights();
        if (this.review.length) this.open(["review"]);
        return;
      case "approvedLights":
        return this.confirmLights();
      case "series":
        this.chartIndex = Number(targetId);
        return this.loadTrend(this.stack.at(-1));
      case "clear":
        this.query = "";
        return this.paint();
      case "dev":
        // A stale tap in What’s On must never switch an already-off device on.
        if (argument === "off") {
          if (
            !this.d.controls ||
            !this.d.devices[targetId]?.control ||
            this.d.devices[targetId].hidden ||
            !this.activeSource(targetId)
          )
            return;
          return await this.service("set_lighting", {
            operation: "device",
            device: targetId,
            level: 0,
          });
        }
        return await this.service("set_lighting", { operation: "toggle_device", device: targetId });
      case "zlight":
        return await this.service("set_lighting", {
          room: targetId,
          operation: argument,
          zone: decodeURIComponent(via),
        });
      case "light":
        return await this.service("set_lighting", { room: targetId, operation: argument });
      case "audio":
        return await this.service("audio", { room: targetId, command: argument });
    }
  }

  /** Entity label approvals. */
  async assignmentAction({ kind, k: sceneId, d: dashboard }) {
    switch (kind) {
      case "assign":
        if (dashboard.admin) return this.open(["assign", sceneId]);
        return;
      case "approve": {
        if (!dashboard.admin) return;
        // Keep the exact list shown at approval time. The server compares this list and its
        // revision with the live assignments before changing labels.
        const entities = dashboard.review[sceneId]
          .filter((x) => x.status === "Add label")
          .map((x) => x.id);
        if (!entities.length) return;
        this.approval = { room: sceneId, entities, revision: dashboard.revision };
        return this.open(["approve", sceneId]);
      }
      case "apply": {
        if (
          !dashboard.admin ||
          this.approval?.room !== sceneId ||
          this.stack.at(-1)?.[0] !== "approve"
        )
          return;
        const top = this.stack.at(-1);
        await this.service("assign_labels", this.approval);
        this.approval = null;
        if (top === this.stack.at(-1)) this.act("back");
        this.say("Labels applied");
        return;
      }
    }
  }

  /** Live TV favorites, profiles and reload. */
  async settingsAction({ kind, k: sceneId, arg: argument, d: dashboard, a: instruction }) {
    switch (kind) {
      case "stations":
        if (!dashboard.admin) return;
        this.channelDraft = this.digits || this.tuned?.[sceneId]?.current || "";
        this.nameDraft = "";
        return this.open(["stations", sceneId]);
      case "saveStation": {
        const number = this.$("#stationNumber").value.trim();
        const name = this.$("#stationName").value.trim();
        if (!/^\d{1,4}([.-]\d{1,3})?$/.test(number)) return this.say("Use a channel such as 2-1");
        await this.service("favorite", { room: sceneId, command: "save", number, name });
        this.channelDraft = this.nameDraft = "";
        if (this.stack.at(-1)?.[0] === "stations") this.draw(true);
        this.say("Favorite saved");
        return;
      }
      case "editStation":
        return this.open(["station", sceneId, argument]);
      case "renameStation":
        this.channelDraft = argument;
        this.nameDraft = dashboard.pages[sceneId].av.favorites.find(
          (x) => x.number === argument,
        ).name;
        return this.act("back");
      case "removeStation": {
        const top = this.stack.at(-1);
        await this.service("favorite", { room: sceneId, command: "remove", number: argument });
        if (top === this.stack.at(-1)) this.act("back");
        this.say("Favorite removed");
        return;
      }
      case "profile":
        return await this.profileAction(sceneId, argument);
      case "reload":
        await this.service("reload", {});
        this.say("Settings reloaded");
        return;
    }
  }

  /** Shutdown and recovery. */
  async powerAction({ kind, k: sceneId, arg: argument, a: instruction, confirmed, intent }) {
    switch (kind) {
      case "off": {
        const requestId = ++this.request;
        const cancelling = this.media(sceneId).pending;
        this.hide();
        this.starting[sceneId] = { id: requestId, label: "off" };
        this.queue();
        try {
          await this.service("power_off", {
            room: sceneId,
            ...(!cancelling ? { expected_source: intent.origin } : {}),
            ...(confirmed && intent.protected ? { confirm_game: true } : {}),
          });
          // A completed service call can land just before its state update.
          for (
            let attempt = 0;
            attempt < 10 && this.request === requestId && !this.shutdownConfirmed(sceneId);
            attempt++
          )
            await new Promise((resolve) => setTimeout(resolve, 85));
          if (this.request === requestId && !this.shutdownConfirmed(sceneId))
            throw Error("Power off unconfirmed");
        } catch {
          if (
            this.request === requestId &&
            !this.stack.length &&
            this.page === sceneId &&
            this.d?.pages[sceneId]?.av
          ) {
            this.failed = instruction;
            this.open(["recovery", sceneId]);
          } else if (this.request === requestId && this.page === sceneId)
            this.say("Check Devices before retrying.");
        } finally {
          if (this.starting[sceneId]?.id === requestId) delete this.starting[sceneId];
          this.queue();
        }
        return;
      }
      case "proceed": {
        const panel = this.stack.at(-1);
        if (panel?.[0] !== "confirm" || panel[1] !== sceneId || !panel.intent) return;
        // Check what is playing again. A physical remote may have switched inputs while the
        // confirmation question was on screen.
        const original = panel.intent;
        const now = this.avIntent(original.action);
        if (
          !now ||
          (this.media(sceneId).dest || "") !== (argument || "") ||
          JSON.stringify(now) !== JSON.stringify(original)
        ) {
          this.hide();
          return this.say("Input or device changed. Review the action again.");
        }
        delete panel.intent;
        return this.act(original.action, true);
      }
      case "again": {
        const failed = this.failed;
        return failed && this.act(failed);
      }
    }
  }

  /** Source selection and requester-only remote opening. */
  async launchAction({
    kind,
    k: sceneId,
    arg: argument,
    d: dashboard,
    a: instruction,
    confirmed,
    intent,
  }) {
    switch (kind) {
      case "start": {
        if (
          this.starting[sceneId]?.action === instruction ||
          this.starting[sceneId]?.label === "off"
        )
          return;
        const request = ++this.request;
        this.hide();
        // Give this launch a unique label. A TV reaching the requested input does not tell us
        // which person's request caused that change.
        const launchId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join("");
        const job = (this.starting[sceneId] = {
          id: request,
          label: argument,
          action: instruction,
          launchId,
          target: intent.target,
        });
        // Capture both programs before even a synchronous start can replace them.
        this.media(sceneId);
        const timer = setTimeout(() => {
          if (this.starting[sceneId] === job) {
            job.details = true;
            this.queue();
          }
        }, 3000);
        // Replace the old playback row in the same frame as the picker closes.
        this.paint();
        // Re-evaluate these conditions after each wait. A user who moved to another room should
        // stay there even if the TV just woke up.
        const eligible = () =>
          this.request === request &&
          this.page === sceneId &&
          !this.stack.length &&
          this.d?.pages[sceneId]?.av &&
          this.starting[sceneId] === job &&
          !this.g &&
          !this.touch;
        try {
          await this.service("start_activity", {
            room: sceneId,
            activity: argument,
            launch_id: launchId,
            via: intent.app ? intent.target : "auto",
            expected_source: intent.origin,
            ...(confirmed && intent.protected ? { confirm_game: true } : {}),
          });
          if (
            eligible() &&
            (["apple", "google", "cast", "airplay", "live"].includes(argument) ||
              dashboard.catalog[argument])
          ) {
            // HA can deliver the state packet just after the service result.
            for (
              let attempt = 0;
              attempt < 10 &&
              eligible() &&
              (this.media(sceneId).dest !== intent.target ||
                this.d.pending[sceneId] ||
                this.d.pages[sceneId].av.launchId !== launchId);
              attempt++
            )
              await new Promise((r) => setTimeout(r, 85));
            if (
              eligible() &&
              !this.d.pending[sceneId] &&
              this.media(sceneId).dest === intent.target &&
              this.d.pages[sceneId].av.launchId === launchId
            )
              this.open(["remote", sceneId]);
          }
        } catch {
          if (eligible()) {
            this.failed = instruction;
            this.open(["recovery", sceneId]);
          } else if (this.request === request) this.say("Check Devices or Execution History.");
        } finally {
          clearTimeout(timer);
          if (this.starting[sceneId]?.id === request) delete this.starting[sceneId];
          this.queue();
        }
        return;
      }
    }
  }

  /** Text entry, transport and long presses. */
  async commandAction({ kind, k: sceneId, arg: argument, via, d: dashboard, a: instruction }) {
    switch (kind) {
      case "send": {
        const sheet = this.stack.at(-1);
        if (
          sheet?.[0] !== "keyboard" ||
          sheet[1] !== sceneId ||
          sheet[2] !== argument ||
          sheet.sending
        )
          return;
        this.followSource();
        if (this.stack.at(-1) !== sheet) return this.paint();
        if (argument === "apple" && this.keyboardFocus(sceneId) === "off") return;
        const input = this.$("#keys"),
          value = input?.value.trim();
        if (!value) {
          sheet.error = "Type a search first.";
          this.keyboardStatus();
          input?.focus({ preventScroll: true });
          return;
        }
        input.readOnly = true;
        sheet.sending = true;
        this.keyboardStatus();
        try {
          // Use the raw HA request for text only. Handle failures here so the
          // host does not also display an error containing the request body.
          const data = { room: sceneId, player: argument, command: "keyboard", text: value };
          if (this.options?.preview) await this.h.callService("ensemble", "remote", data);
          else
            await this.h.callWS({
              type: "call_service",
              domain: "ensemble",
              service: "remote",
              service_data: data,
            });
          input.value = "";
          if (this.stack.at(-1) === sheet) this.act("back");
        } catch {
          if (this.stack.at(-1) !== sheet) return;
          sheet.sending = false;
          sheet.error =
            "Select the search field on " + this.source(sceneId, argument) + " and try again.";
          input.readOnly = false;
          this.keyboardStatus();
          input.focus({ preventScroll: true });
        }
        return;
      }
      case "key": {
        if (via === "keyboard" || !this.canKey(sceneId, argument, via)) return;
        this.feedback(instruction, via, via === "home" && this.homeKey?.room === sceneId);
        if (argument === "apple" && via === "home") {
          if (this.homeKey?.room === sceneId && this.homeKey.sheet === this.stack.at(-1)) {
            clearTimeout(this.homeKey.timer);
            this.homeKey = null;
            return await this.service("remote", {
              room: sceneId,
              player: argument,
              command: "switcher",
            });
          }
          // The first Home press waits briefly. A second press on this same remote cancels the
          // timer above and opens the app switcher instead.
          const job = (this.homeKey = { room: sceneId, sheet: this.stack.at(-1) });
          job.timer = setTimeout(() => {
            if (this.homeKey !== job) return;
            this.homeKey = null;
            if (this.d && job.sheet === this.stack.at(-1) && this.canKey(sceneId, argument, "home"))
              this.service("remote", { room: sceneId, player: argument, command: "home" }).catch(
                () => this.say("Check Apple TV in Devices."),
              );
          }, 260);
          return;
        }
        if (argument === "live" && via.startsWith("channel_")) {
          const before = this.tuned[sceneId]?.current;
          await this.service("remote", { room: sceneId, player: argument, command: via });
          if (before) this.tuned[sceneId] = { last: before };
          return;
        }
        return await this.service("remote", { room: sceneId, player: argument, command: via });
      }
    }
  }

  /** Station entry and application shortcuts. */
  async channelAction({ kind, k: targetKey, arg: argument, d: dashboard, a: instruction }) {
    switch (kind) {
      case "keypad":
        this.keypad = !this.keypad;
        this.draw(true);
        if (this.keypad) this.$("#channel")?.scrollIntoView({ block: "nearest" });
        return;
      case "digit":
        this.digits =
          targetKey === "⌫"
            ? (this.digits || "").slice(0, -1)
            : ((this.digits || "") + targetKey).slice(0, 8);
        this.$("#channel").value = this.digits;
        return;
      case "tune":
      case "channel": {
        if (!this.canRemote(targetKey, "live")) return;
        const number = kind === "tune" ? this.$("#channel").value : argument;
        if (!/^\d{1,4}([.-]\d{1,3})?$/.test(number)) return this.say("Use a channel such as 2-1");
        this.feedback(instruction, "channel");
        const top = this.stack.at(-1);
        await this.service("remote", {
          room: targetKey,
          player: "live",
          command: "channel",
          number,
        });
        if (number !== this.tuned[targetKey]?.current)
          this.tuned[targetKey] = { current: number, last: this.tuned[targetKey]?.current };
        this.digits = "";
        if (this.stack.at(-1) === top) this.draw(true);
        return;
      }
      case "app": {
        const appEntry = dashboard.pages.apps?.items?.[+targetKey];
        if (
          !appEntry ||
          (!dashboard.admin &&
            (appEntry.admin ||
              appEntry.group === "Management" ||
              appEntry.sheet === "setup" ||
              /^\/lovelace(?:\/|$)/.test(appEntry.path)))
        )
          return;
        if (appEntry.path) {
          if (this.options?.preview) return this.say("Local shortcut · " + appEntry.path);
          if (/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(appEntry.path)) {
            this.depart();
            // Record the local dashboard in browser history so Back can return to Ensemble.
            // Notify HA so it draws the destination immediately.
            history.pushState(null, "", appEntry.path);
            window.dispatchEvent(
              new CustomEvent("location-changed", { detail: { replace: false } }),
            );
          }
          return;
        }
        return this.open([appEntry.sheet]);
      }
    }
  }
}
