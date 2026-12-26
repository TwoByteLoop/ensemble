/** Dispatch explicit UI actions and confirm interruptions. */
class Actions {
  // Dispatch internal button IDs. HA checks permissions again on every service call.
  async act(a, confirmed = false) {
    if (!a) return;
    const [kind, k, arg, via] = a.split(":"),
      d = this.d;
    if (kind === "retry") return this.sync();
    if (!d) return;
    if (kind === "period") {
      const parts = this.stack.at(-1);
      if (
        !parts ||
        !["climateRoom", "floorPlot", "trend"].includes(parts[0]) ||
        ![24, 72, 168, 720].includes(+k)
      )
        return;
      parts.hours = +k;
      return parts[0] === "trend" ? this.loadTrend(parts) : this.loadOverlay(parts);
    }
    if (kind === "trace") {
      const panel = this.stack.at(-1);
      if (!panel) return;
      panel.hidden ??= new Set();
      if (!panel.hidden.delete(+k)) panel.hidden.add(+k);
      return this.draw(true);
    }
    if (["off", "start"].includes(kind) && !confirmed && d.pages[k]?.av) {
      const current = this.media(k).dest;
      if (d.pages[k].av.inputs[current]?.protect && arg !== current) {
        this.interruption = a;
        return this.open(["confirm", k, current]);
      }
    }
    try {
      // The action string stays intact for confirmation, interruption and retry.
      const action = { kind, k, arg, via, d, a, confirmed };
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
        return this.go(
          d.order[(d.order.indexOf(this.page) + Number(k) + d.order.length) % d.order.length],
          Number(k),
        );
      case "home":
        return this.go(this.last);
      case "dismiss":
        return this.hide();
      case "back":
        if (this.stack.at(-1)?.[0] === "profileReview") this.profileDraft = null;
        this.stack.pop();
        return this.stack.length ? this.draw() : this.hide();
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
        this.floor = "";
        return this.paint();
      case "dev":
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
  async powerAction({ kind, k, arg, a, confirmed }) {
    switch (kind) {
      case "off": {
        const id = ++this.request;
        this.hide();
        this.starting[k] = { id, label: "off" };
        this.queue();
        try {
          await this.service("power_off", {
            room: k,
            ...(confirmed ? { confirm_game: true } : {}),
          });
        } catch (err) {
          if (this.request === id && !this.stack.length) {
            this.failed = a;
            this.open(["recovery", k]);
          } else this.say("Check Devices before retrying.");
        } finally {
          if (this.starting[k]?.id === id) delete this.starting[k];
          this.queue();
        }
        return;
      }
      case "proceed": {
        if (this.media(k).dest !== arg) return this.hide();
        return this.act(this.interruption, true);
      }
      case "again": {
        const failed = this.failed;
        return failed && this.act(failed);
      }
    }
  }

  /** Source selection and requester-only remote opening. */
  async launchAction({ kind, k, arg, via, d, a, confirmed }) {
    switch (kind) {
      case "start": {
        if (this.starting[k]?.action === a || this.starting[k]?.label === "off") return;
        const request = ++this.request;
        this.hide();
        const launchId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join("");
        const job = (this.starting[k] = { id: request, label: arg, action: a });
        const timer = setTimeout(() => {
          if (this.starting[k] === job) {
            job.details = true;
            this.queue();
          }
        }, 3000);
        this.queue();
        const eligible = () =>
          this.request === request &&
          this.page === k &&
          !this.stack.length &&
          this.d &&
          !this.g &&
          !this.touch;
        try {
          await this.service("start_activity", {
            room: k,
            activity: arg,
            launch_id: launchId,
            via: via || "auto",
            ...(confirmed ? { confirm_game: true } : {}),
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
              (!this.media(k).dest ||
                this.d.pending[k] ||
                this.d.pages[k].av.launchId !== launchId);
              i++
            )
              await new Promise((r) => setTimeout(r, 85));
            if (eligible() && this.media(k).dest && this.d.pages[k].av.launchId === launchId)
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
        const input = this.$("#keys"),
          value = input?.value.trim();
        if (!value) return this.say("Type a search first.");
        if (this.media(k).dest !== arg || !d.controls) return this.hide();
        const sheet = this.stack.at(-1);
        input.value = "";
        input.blur();
        try {
          await this.service("remote", {
            room: k,
            player: arg,
            command: "keyboard",
            text: value,
          });
          if (this.stack.at(-1) === sheet) this.act("back");
        } catch {
          this.say("Focus a search field on the TV first.");
        }
        return;
      }
      case "key": {
        if (!d.controls || this.media(k).dest !== arg || this.media(k).pending) return;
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
            if (this.d && job.sheet === this.stack.at(-1) && this.media(k).dest === arg)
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
        const x = d.pages.apps.items[+k];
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
