/*
 * These settings belong to one browser, dashboard and signed-in user. HA remains the source of
 * truth for device state. A page can be hidden while its JavaScript still runs, so leaving and
 * returning need explicit handling.
 */
/** Store navigation and per-browser weather choices. Live coordinates are never persisted.
 * Scope to HA user, dashboard and browser. A blocked storage API is harmless.
 */
class Preferences {
  // Read a saved choice when value is omitted, erase it for null, or save a new choice as JSON
  // text.
  preference(name, value) {
    if (!this.scope || this.options?.draftPreview) return;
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

  // Save where the user left once, then dismiss temporary menus and cancel incomplete actions.
  depart() {
    if (!this.d || this.leftAt) return;
    if (dashboardRefresh.editing(this)) {
      this.cancelInteraction();
      return;
    }
    this.leftAt = Date.now();
    this.cancelInteraction();
    this.starting = {};
    this.approval = null;
    this.lastToggle = null;
    this.preference("resume", { page: this.page, last: this.last, at: this.leftAt });
    this.request++;
    this.hide();
  }

  // Choose an allowed shortcut, a recent page or the configured home. Never assume a page saved
  // yesterday is still available.
  resume(dashboard, fresh) {
    const route = location.hash.replace(/^#(?:ensemble-)?/, "");
    const shortcut = dashboard.order.includes(route) ? route : this.options?.start;
    const saved = this.preference("resume");
    const minutes = dashboard.resumeMinutes ?? 30;
    const age = Number.isFinite(saved?.at) ? Date.now() - saved.at : -1;
    // The saved time is in milliseconds. A setting of -1 has no time limit, 0 disables resume
    // and a positive value is minutes.
    const within = age >= 0 && (minutes === -1 || (minutes > 0 && age < minutes * 60000));
    const prior = fresh ? (within ? saved : {}) : this;
    const page = fresh && dashboard.order.includes(shortcut) ? shortcut : prior.page;
    this.page = [page, dashboard.home, ...dashboard.order].find(
      (id) => dashboard.order.includes(id) && dashboard.pages[id],
    );
    this.last = [this.page, prior.last, dashboard.home, ...dashboard.order].find(
      (pageId) => dashboard.order.includes(pageId) && dashboard.pages[pageId]?.area,
    );
    if (fresh) this.leftAt = 0;
  }

  // Listen for app switching, browser Back and shortcut navigation while the card is on screen.
  watchVisibility() {
    this.dashboardPath = location.pathname;
    this.visibility = () => {
      if (document.hidden) return this.depart();
      if (location.pathname !== this.dashboardPath) return;
      this.measureViewport(true);
      dashboardRefresh.check();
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
      dashboardRefresh.check();
      if (this.leftAt) return this.visibility();
      const id = location.hash.replace(/^#(?:ensemble-)?/, "");
      if (id && this.d.order.includes(id) && id !== this.page) this.go(id);
    };
    for (const name of ["hashchange", "popstate", "location-changed"])
      window.addEventListener(name, this.routeChanged);
    document.addEventListener("visibilitychange", this.visibility);
    window.addEventListener("pagehide", this.onLeave);
    window.addEventListener("pageshow", this.visibility);
    // A displayed duration can change without any device event. Repaint the detail sheet
    // periodically using the data already here.
    this.relativeTimer = setInterval(() => {
      if (["security", "active", "roomOffline", "readingInfo"].includes(this.stack.at(-1)?.[0])) this.queue();
    }, 30000);
  }

  // Remove the same callback objects used above. Reopening the dashboard must not create
  // duplicate listeners.
  unwatchVisibility() {
    document.removeEventListener("visibilitychange", this.visibility);
    window.removeEventListener("pagehide", this.onLeave);
    window.removeEventListener("pageshow", this.visibility);
    for (const name of ["hashchange", "popstate", "location-changed"])
      window.removeEventListener(name, this.routeChanged);
    clearInterval(this.relativeTimer);
  }

  /** A local pulse acknowledges a gesture before a device responds. */
  feedback(key, command, twice = false) {
    const arrow = ["up", "left", "ok", "right", "down"].indexOf(command);
    const button =
      arrow >= 0
        ? this.$(".pad")?.children[arrow]
        : Array.from(this.shadowRoot.querySelectorAll("#sheet [data-a]")).find(
            (element) => element.dataset.a === key,
          );
    if (button) {
      button.classList.remove("pulse", "twice");
      button.classList.add(twice ? "twice" : "pulse");
      clearTimeout(button.flash);
      button.flash = setTimeout(() => button.classList.remove("pulse", "twice"), twice ? 300 : 150);
    }
  }
}
