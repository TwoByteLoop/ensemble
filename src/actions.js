/** Dispatch explicit UI actions and confirm interruptions. */
class Actions {
  // Dispatch internal button IDs. HA checks permissions again on every service call.
  async act(a, confirmed = false) {
    if (!a) return;
    const [kind, k, arg, via] = a.split(":"),
      d = this.d;
    if (kind === "retry") return this.sync();
    if (!d) return;
    if (
      !d.admin &&
      [
        "setup",
        "openHA",
        "report",
        "assign",
        "approve",
        "apply",
        "history",
        "reload",
        "studio",
        "profile",
        "profileReview",
        "profiles",
        "stations",
        "station",
        "editStation",
        "saveStation",
        "removeStation",
      ].includes(kind)
    )
      return;
    if (kind === "keyboard" && !this.canKey(k, arg, "keyboard")) return;
    if (kind === "level") {
      const panel = this.stack.at(-1);
      if (panel?.[0] !== "lamp" || panel[1] !== k || !["-5", "5"].includes(arg)) return;
      const range = this.$("#sheet .device input[data-range]");
      if (range && range.dataset.range === "device:" + k)
        return this.commitLevel(range, Math.max(0, Math.min(100, +range.value + Number(arg))));
      return;
    }
    if (kind === "inspect") return this.inspectReading(+k);
    if (["watchOptions", "appOptions", "appTarget"].includes(kind)) {
      const panel = this.stack.at(-1);
      if (panel?.[0] !== "pick" || panel?.[1] !== k) return;
      if (kind === "watchOptions") panel.collapsed = !panel.collapsed;
      else if (kind === "appOptions") panel.choosing = !panel.choosing;
      else if (
        ["apple", "google"].includes(arg) &&
        Object.values(d.pages[k].av.destinations).some((x) => x.includes(arg))
      ) {
        panel.target = arg;
        panel.choosing = false;
      }
      this.draw(true);
      if (panel.choosing) this.$(".app-options")?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (kind === "activeRoom") {
      const panel = this.stack.at(-1);
      const button = this.$('[data-a="' + CSS.escape(a) + '"]');
      if (!button || panel?.[0] !== "active") return;
      panel.rooms.set(k, button.getAttribute("aria-expanded") !== "true");
      this.draw(true);
      return this.revealChildren(a, true);
    }
    if (kind === "openHA" && d.admin) {
      if (this.options?.preview) return this.say("Local shortcut · /lovelace");
      this.depart();
      location.assign("/lovelace");
      return;
    }
    if (kind === "report" && d.admin) {
      const data = {
        version: d.version,
        scenes: Object.keys(d.review || {}).length,
        issues: d.issues?.length,
        controls: Object.keys(d.devices).length,
        offline: Object.keys(d.devices).filter((id) => offline(this.state(id))).length,
      };
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      link.download = "ensemble-diagnostics.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 3000);
      return;
    }
    let intent;
    if (["start", "off", "hardware"].includes(kind)) {
      intent = this.avIntent(a);
      if (!intent) return this.say("That action is no longer available. Check Devices.");
      if (intent.label && !confirmed) {
        const panel = ["confirm", k, this.media(k).dest];
        panel.intent = intent;
        return this.open(panel);
      }
      if (kind === "hardware") {
        this.hide();
        return this.service("equipment", { room: k, player: arg, command: via }).catch((e) =>
          this.say(e.message),
        );
      }
    }
    if (kind === "fold") {
      const key = decodeURIComponent(k);
      this.expanded ??= new Set();
      if (!this.expanded.delete(key)) this.expanded.add(key);
      this.draw(true);
      return this.revealChildren(a, false);
    }
    if (kind === "weatherHint" && d.admin && d.discovery)
      return this.say("Hold the location to edit weather settings");
    if (kind === "studio") return this.studioAction(k, arg).catch((e) => this.say(e.message));
    if (kind === "dates") return this.changeDates(k);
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
        panel.selected = +k;
        panel.hidden?.delete(+k);
        panel.allLines = false;
      }
      return this.draw(true);
    }
    if (kind === "outside") {
      const panel = this.stack.at(-1);
      panel.outside ??= new Set();
      if (!panel.outside.delete(k)) {
        panel.outside.add(k);
        const i = this.overlayPlan(panel).series.findIndex((s) => s.outside);
        if (i >= 0) panel.hidden?.delete(i);
      }
      return this.loadOverlay(panel);
    }
    if (kind === "period") {
      const parts = this.stack.at(-1);
      if (
        !parts ||
        !["climateRoom", "floorPlot", "trend"].includes(parts[0]) ||
        ![24, 72, 168, 720].includes(+k)
      )
        return;
      parts.hours = +k;
      parts.editDate = false;
      parts.inspected = parts.dates = null;
      return parts[0] === "trend" ? this.loadTrend(parts) : this.loadOverlay(parts);
    }
    if (kind === "trace") {
      const panel = this.stack.at(-1);
      if (!panel) return;
      panel.hidden ??= new Set();
      if (!panel.hidden.delete(+k)) panel.hidden.add(+k);
      if (panel.chart?.indoor.every((s, i) => panel.hidden.has(i))) panel.hidden.clear();
      return this.draw(true);
    }
    try {
      // The action string stays intact for confirmation, interruption and retry.
      const action = { kind, k, arg, via, d, a, confirmed, intent };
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
      if (
        [
          "stations",
          "saveStation",
          "editStation",
          "renameStation",
          "removeStation",
          "profile",
          "reload",
        ].includes(kind)
      )
        return await this.settingsAction(action);
      if (["off", "proceed", "again"].includes(kind)) return await this.powerAction(action);
      if (["start"].includes(kind)) return await this.launchAction(action);
      if (["send", "key"].includes(kind)) return await this.commandAction(action);
      if (["keypad", "digit", "tune", "channel", "app"].includes(kind))
        return await this.channelAction(action);
      return await this.open([kind, k, arg, via]);
    } catch (e) {
      this.say(e.message || "Command failed. Check Execution History.");
      this.sync();
    }
  }

  /** Navigation and history. */
  async navigationAction({ kind, k, d }) {
    switch (kind) {
      case "go":
        return this.go(k);
      case "step":
        if (d.order.length < 2 || !["1", "-1"].includes(k)) return;
        return this.go(
          d.order[(d.order.indexOf(this.page) + Number(k) + d.order.length) % d.order.length],
          Number(k),
        );
      case "home":
        return this.go(this.last);
      case "dismiss":
        return this.hide(true);
      case "back":
        if (this.stack.at(-1)?.editDate) return this.changeDates("cancel");
        if (this.stack.at(-1)?.[0] === "studio") {
          if (this.studio?.weatherOnly) this.studio = this.studio.previous;
          else this.rememberStudioEdit(this.studio);
        }
        if (this.stack.at(-1)?.[0] === "profileReview") this.profileDraft = null;
        if (this.stack.length <= 1) return this.hide(true);
        this.stack.pop();
        return this.draw();
      case "zone":
        this.floor = ["", ...this.floors()][+k];
        return this.paint();
      case "forecastPage": {
        const el = this.$(".hourly");
        el.scrollBy({
          left: Number(k) * el.clientWidth,
          behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "instant" : "smooth",
        });
        return;
      }
    }
  }

  /** Scroll only enough to show children while keeping their parent visible. */
  revealChildren(a, direct) {
    const btn = this.$('[data-a="' + CSS.escape(a) + '"]');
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
  async controlAction({ kind, k, arg, via }) {
    switch (kind) {
      case "checklist":
        this.review = this.listedLights();
        if (this.review.length) this.open(["review"]);
        return;
      case "approvedLights":
        return this.confirmLights();
      case "series":
        this.chartIndex = Number(k);
        return this.loadTrend(this.stack.at(-1));
      case "clear":
        this.query = "";
        return this.paint();
      case "dev":
        // A stale tap in What’s On must never switch an already-off device on.
        if (arg === "off") {
          if (
            !this.d.controls ||
            !this.d.devices[k]?.control ||
            this.d.devices[k].hidden ||
            !this.activeSource(k)
          )
            return;
          return await this.service("set_lighting", { operation: "device", device: k, level: 0 });
        }
        return await this.service("set_lighting", { operation: "toggle_device", device: k });
      case "zlight":
        return await this.service("set_lighting", {
          room: k,
          operation: arg,
          zone: decodeURIComponent(via),
        });
      case "light":
        return await this.service("set_lighting", { room: k, operation: arg });
      case "audio":
        return await this.service("audio", { room: k, command: arg });
    }
  }

  /** Entity label approvals. */
  async assignmentAction({ kind, k, d }) {
    switch (kind) {
      case "assign":
        if (d.admin) return this.open(["assign", k]);
        return;
      case "approve": {
        if (!d.admin) return;
        const entities = d.review[k].filter((x) => x.status === "Add label").map((x) => x.id);
        if (!entities.length) return;
        this.approval = { room: k, entities, revision: d.revision };
        return this.open(["approve", k]);
      }
      case "apply": {
        if (!d.admin || this.approval?.room !== k || this.stack.at(-1)?.[0] !== "approve") return;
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
  async settingsAction({ kind, k, arg, d, a }) {
    switch (kind) {
      case "stations":
        if (!d.admin) return;
        this.channelDraft = this.digits || this.tuned?.[k]?.current || "";
        this.nameDraft = "";
        return this.open(["stations", k]);
      case "saveStation": {
        const number = this.$("#stationNumber").value.trim();
        const name = this.$("#stationName").value.trim();
        if (!/^\d{1,4}([.-]\d{1,3})?$/.test(number)) return this.say("Use a channel such as 2-1");
        await this.service("favorite", { room: k, command: "save", number, name });
        this.channelDraft = this.nameDraft = "";
        if (this.stack.at(-1)?.[0] === "stations") this.draw(true);
        this.say("Favorite saved");
        return;
      }
      case "editStation":
        return this.open(["station", k, arg]);
      case "renameStation":
        this.channelDraft = arg;
        this.nameDraft = d.pages[k].av.favorites.find((x) => x.number === arg).name;
        return this.act("back");
      case "removeStation": {
        const top = this.stack.at(-1);
        await this.service("favorite", { room: k, command: "remove", number: arg });
        if (top === this.stack.at(-1)) this.act("back");
        this.say("Favorite removed");
        return;
      }
      case "profile":
        return await this.profileAction(k, arg);
      case "reload":
        await this.service("reload", {});
        this.say("Settings reloaded");
        return;
    }
  }

  /** Shutdown and recovery. */
  async powerAction({ kind, k, arg, a, confirmed, intent }) {
    switch (kind) {
      case "off": {
        const id = ++this.request;
        const cancelling = this.media(k).pending;
        this.hide();
        this.starting[k] = { id, label: "off" };
        this.queue();
        try {
          await this.service("power_off", {
            room: k,
            ...(!cancelling ? { expected_source: intent.origin } : {}),
            ...(confirmed && intent.protected ? { confirm_game: true } : {}),
          });
          // A completed service call can land just before its state update.
          for (let i = 0; i < 10 && this.request === id && !this.shutdownConfirmed(k); i++)
            await new Promise((resolve) => setTimeout(resolve, 85));
          if (this.request === id && !this.shutdownConfirmed(k))
            throw Error("Power off unconfirmed");
        } catch (err) {
          if (
            this.request === id &&
            !this.stack.length &&
            this.page === k &&
            this.d?.pages[k]?.av
          ) {
            this.failed = a;
            this.open(["recovery", k]);
          } else if (this.request === id && this.page === k)
            this.say("Check Devices before retrying.");
        } finally {
          if (this.starting[k]?.id === id) delete this.starting[k];
          this.queue();
        }
        return;
      }
      case "proceed": {
        const panel = this.stack.at(-1);
        if (panel?.[0] !== "confirm" || panel[1] !== k || !panel.intent) return;
        const original = panel.intent;
        const now = this.avIntent(original.action);
        if (
          !now ||
          (this.media(k).dest || "") !== (arg || "") ||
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
  async launchAction({ kind, k, arg, d, a, confirmed, intent }) {
    switch (kind) {
      case "start": {
        if (this.starting[k]?.action === a || this.starting[k]?.label === "off") return;
        const request = ++this.request;
        this.hide();
        const launchId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join("");
        const job = (this.starting[k] = {
          id: request,
          label: arg,
          action: a,
          launchId,
          target: intent.target,
        });
        // Capture both programs before even a synchronous start can replace them.
        this.media(k);
        const timer = setTimeout(() => {
          if (this.starting[k] === job) {
            job.details = true;
            this.queue();
          }
        }, 3000);
        // Replace the old playback row in the same frame as the picker closes.
        this.paint();
        const eligible = () =>
          this.request === request &&
          this.page === k &&
          !this.stack.length &&
          this.d?.pages[k]?.av &&
          this.starting[k] === job &&
          !this.g &&
          !this.touch;
        try {
          await this.service("start_activity", {
            room: k,
            activity: arg,
            launch_id: launchId,
            via: intent.app ? intent.target : "auto",
            expected_source: intent.origin,
            ...(confirmed && intent.protected ? { confirm_game: true } : {}),
          });
          if (
            eligible() &&
            (["apple", "google", "cast", "airplay", "live"].includes(arg) || d.catalog[arg])
          ) {
            // HA can deliver the state packet just after the service result.
            for (
              let i = 0;
              i < 10 &&
              eligible() &&
              (this.media(k).dest !== intent.target ||
                this.d.pending[k] ||
                this.d.pages[k].av.launchId !== launchId);
              i++
            )
              await new Promise((r) => setTimeout(r, 85));
            if (
              eligible() &&
              !this.d.pending[k] &&
              this.media(k).dest === intent.target &&
              this.d.pages[k].av.launchId === launchId
            )
              this.open(["remote", k]);
          }
        } catch (err) {
          if (eligible()) {
            this.failed = a;
            this.open(["recovery", k]);
          } else if (this.request === request) this.say("Check Devices or Execution History.");
        } finally {
          clearTimeout(timer);
          if (this.starting[k]?.id === request) delete this.starting[k];
          this.queue();
        }
        return;
      }
    }
  }

  /** Text entry, transport and long presses. */
  async commandAction({ kind, k, arg, via, d, a }) {
    switch (kind) {
      case "send": {
        const sheet = this.stack.at(-1);
        if (sheet?.[0] !== "keyboard" || sheet[1] !== k || sheet[2] !== arg || sheet.sending)
          return;
        this.followSource();
        if (this.stack.at(-1) !== sheet) return this.paint();
        if (arg === "apple" && this.keyboardFocus(k) === "off") return;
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
          const data = { room: k, player: arg, command: "keyboard", text: value };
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
          sheet.error = "Select the search field on " + this.source(k, arg) + " and try again.";
          input.readOnly = false;
          this.keyboardStatus();
          input.focus({ preventScroll: true });
        }
        return;
      }
      case "key": {
        if (via === "keyboard" || !this.canKey(k, arg, via)) return;
        this.feedback(a, via, via === "home" && this.homeKey?.room === k);
        if (arg === "apple" && via === "home") {
          if (this.homeKey?.room === k && this.homeKey.sheet === this.stack.at(-1)) {
            clearTimeout(this.homeKey.timer);
            this.homeKey = null;
            return await this.service("remote", { room: k, player: arg, command: "switcher" });
          }
          const job = (this.homeKey = { room: k, sheet: this.stack.at(-1) });
          job.timer = setTimeout(() => {
            if (this.homeKey !== job) return;
            this.homeKey = null;
            if (this.d && job.sheet === this.stack.at(-1) && this.canKey(k, arg, "home"))
              this.service("remote", { room: k, player: arg, command: "home" }).catch(() =>
                this.say("Check Apple TV in Devices."),
              );
          }, 260);
          return;
        }
        if (arg === "live" && via.startsWith("channel_")) {
          const before = this.tuned[k]?.current;
          await this.service("remote", { room: k, player: arg, command: via });
          if (before) this.tuned[k] = { last: before };
          return;
        }
        return await this.service("remote", { room: k, player: arg, command: via });
      }
    }
  }

  /** Station entry and application shortcuts. */
  async channelAction({ kind, k, arg, d, a }) {
    switch (kind) {
      case "keypad":
        this.keypad = !this.keypad;
        this.draw(true);
        if (this.keypad) this.$("#channel")?.scrollIntoView({ block: "nearest" });
        return;
      case "digit":
        this.digits =
          k === "⌫" ? (this.digits || "").slice(0, -1) : ((this.digits || "") + k).slice(0, 8);
        this.$("#channel").value = this.digits;
        return;
      case "tune":
      case "channel": {
        if (!this.canRemote(k, "live")) return;
        const number = kind === "tune" ? this.$("#channel").value : arg;
        if (!/^\d{1,4}([.-]\d{1,3})?$/.test(number)) return this.say("Use a channel such as 2-1");
        this.feedback(a, "channel");
        const top = this.stack.at(-1);
        await this.service("remote", { room: k, player: "live", command: "channel", number });
        if (number !== this.tuned[k]?.current)
          this.tuned[k] = { current: number, last: this.tuned[k]?.current };
        this.digits = "";
        if (this.stack.at(-1) === top) this.draw(true);
        return;
      }
      case "app": {
        const x = d.pages.apps?.items?.[+k];
        if (
          !x ||
          (!d.admin &&
            (x.admin ||
              x.group === "Management" ||
              x.sheet === "setup" ||
              /^\/lovelace(?:\/|$)/.test(x.path)))
        )
          return;
        if (x.path) {
          if (this.options?.preview) return this.say("Local shortcut · " + x.path);
          if (/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(x.path)) {
            this.depart();
            history.pushState(null, "", x.path);
            window.dispatchEvent(
              new CustomEvent("location-changed", { detail: { replace: false } }),
            );
          }
          return;
        }
        return this.open([x.sheet]);
      }
    }
  }
}
