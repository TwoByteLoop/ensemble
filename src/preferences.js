/** Store only page IDs, a departure timestamp and the local feedback choice.
 * Scope to HA user, dashboard and browser. A blocked storage API is harmless.
 */
class Preferences {
  preference(name, value) {
    if (!this.scope) return;
    const key = this.scope + name;
    try {
      if (value === undefined) {
        if (this.localOnly?.has(key)) return this.localOnly.get(key);
        return JSON.parse(localStorage.getItem(key));
      }
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
      this.localOnly?.delete(key);
    } catch {
      // A blocked write may still leave an older, readable browser value.
      // Retain only this card's latest choice until the session ends.
      if (value === undefined) return;
      this.localOnly ??= new Map();
      this.localOnly.set(key, value);
    }
  }

  depart() {
    if (!this.d || this.leftAt) return;
    this.leftAt = Date.now();
    this.cancelInteraction();
    this.starting = {};
    this.approval = null;
    this.lastToggle = null;
    this.preference("resume", { page: this.page, last: this.last, at: this.leftAt });
    this.request++;
    this.hide();
  }

  resume(d, fresh) {
    const route = location.hash.replace(/^#(?:ensemble-)?/, "");
    const shortcut = d.order.includes(route) ? route : this.options?.start;
    const saved = this.preference("resume");
    const minutes = d.resumeMinutes ?? 30;
    const age = Number.isFinite(saved?.at) ? Date.now() - saved.at : -1;
    const within = age >= 0 && (minutes === -1 || (minutes > 0 && age < minutes * 60000));
    const prior = fresh ? (within ? saved : {}) : this;
    const page = fresh && d.order.includes(shortcut) ? shortcut : prior.page;
    this.page = [page, d.home, ...d.order].find((id) => d.order.includes(id) && d.pages[id]);
    this.last = [this.page, prior.last, d.home, ...d.order].find(
      (k) => d.order.includes(k) && d.pages[k]?.area,
    );
    if (fresh) this.leftAt = 0;
    const choice = this.preference("haptic");
    this.hapticChoice = ["on", "off"].includes(choice) ? choice : "default";
  }

  watchVisibility() {
    this.dashboardPath = location.pathname;
    this.visibility = () => {
      if (document.hidden) return this.depart();
      if (location.pathname !== this.dashboardPath) return;
      this.measureViewport(true);
      if (this.d && this.leftAt) {
        this.resume(this.d, true);
        this.queue();
      }
    };
    this.onLeave = () => this.depart();
    // HA can leave the same card mounted behind an internal app shortcut.
    // Browser Back must restore the authorized page without repeating the action.
    this.routeChanged = () => {
      if (document.hidden || !this.d || location.pathname !== this.dashboardPath) return;
      if (this.leftAt) return this.visibility();
      const id = location.hash.replace(/^#(?:ensemble-)?/, "");
      if (id && this.d.order.includes(id) && id !== this.page) this.go(id);
    };
    for (const name of ["hashchange", "popstate", "location-changed"])
      window.addEventListener(name, this.routeChanged);
    document.addEventListener("visibilitychange", this.visibility);
    window.addEventListener("pagehide", this.onLeave);
    window.addEventListener("pageshow", this.visibility);
    this.relativeTimer = setInterval(() => {
      if (this.stack.at(-1)?.[0] === "security") this.queue();
    }, 30000);
  }

  unwatchVisibility() {
    document.removeEventListener("visibilitychange", this.visibility);
    window.removeEventListener("pagehide", this.onLeave);
    window.removeEventListener("pageshow", this.visibility);
    for (const name of ["hashchange", "popstate", "location-changed"])
      window.removeEventListener(name, this.routeChanged);
    clearInterval(this.relativeTimer);
  }

  preferencesView() {
    return (
      section("Remote preferences") +
      '<label class="line preference">Haptic feedback<select aria-label="Haptic feedback" id="hapticChoice">' +
      join(
        ["default", "on", "off"],
        (v) =>
          '<option value="' +
          v +
          '" ' +
          (this.hapticChoice === v ? "selected" : "") +
          ">" +
          cap(v) +
          (v === "default" ? (this.d.haptics ? " (On)" : " (Off)") : "") +
          "</option>",
      ) +
      "</select></label>"
    );
  }

  /** Acknowledge a local gesture, independently of eventual device success.
   * Delegate haptics to HA so platform vibration preferences take priority.
   */
  feedback(key, command, twice = false) {
    const arrow = ["up", "left", "ok", "right", "down"].indexOf(command);
    const button =
      arrow >= 0
        ? this.$(".pad")?.children[arrow]
        : Array.from(this.shadowRoot.querySelectorAll("#sheet [data-a]")).find(
            (el) => el.dataset.a === key,
          );
    if (button) {
      button.classList.remove("pulse", "twice");
      button.classList.add(twice ? "twice" : "pulse");
      clearTimeout(button.flash);
      button.flash = setTimeout(() => button.classList.remove("pulse", "twice"), twice ? 300 : 150);
    }
    const enabled =
      this.hapticChoice === "on" || (this.hapticChoice === "default" && this.d.haptics);
    if (!enabled || this.options?.preview) return;
    // The first tap has already produced a pulse. A double Home adds only one.
    this.dispatchEvent(
      new CustomEvent("haptic", {
        detail: (arrow >= 0 && command !== "ok") || command === "channel" ? "selection" : "light",
        bubbles: true,
        composed: true,
      }),
    );
  }
}
