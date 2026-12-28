/** HA lifecycle, push subscription and authenticated photo blobs. */
/**
 * @typedef {object} AuthorizedSnapshot
 * @property {string} revision Accepted profile generation.
 * @property {string[]} order Visible pages in swipe order.
 * @property {Object<string,object>} pages Per-user controls and readings.
 * @property {string[]} watch Entity dependencies for cheap, local redraws.
 */
class Transport extends HTMLElement {
  /** Initialize the shadow root and state owned by this card instance. */
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = "<style>" + STYLE + "</style>" + panel;
    this.$ = (s) => this.shadowRoot.querySelector(s);
    this.plotRequest = 0;
    this.starting = {};
    this.tuned = {};
    this.urls = {};
    this.stack = [];
    this.waiters = [];
    this.filters = {};
    this.query = "";
    this.floor = "";
    this.watch = [];
    this.epoch = 0;
    this.request = 0;
    this.$("#scene").innerHTML = help("Connecting to Ensemble…");
    this.bind();
  }

  /** Accept dashboard options. The server owns room configuration. */
  setConfig(c) {
    this.options = c;
  }

  /** Report the nominal Lovelace height in grid units. */
  getCardSize() {
    return 12;
  }

  /** Reattach on an account or connection change. Ordinary state changes only queue a paint. */
  set hass(h) {
    const prev = this.h;
    this.h = h;
    if (!this.isConnected) return;
    if (
      !this.conn ||
      prev?.connection !== h.connection ||
      prev?.user?.id !== h.user?.id ||
      prev?.user?.is_admin !== h.user?.is_admin
    ) {
      this.connect();
      return;
    }
    if (
      this.d &&
      (this.watch.some((k) => prev.states[k] !== h.states[k]) ||
        prev.services?.apple_tv?.set_keyboard_text !== h.services?.apple_tv?.set_keyboard_text ||
        prev.services?.remote?.send_command !== h.services?.remote?.send_command)
    )
      this.queue();
  }

  /** Track the height available below the host toolbar. */
  connectedCallback() {
    this.watchVisibility();
    this.cancelLightInput = () => {
      if (this.g?.fill || this.lightTap) this.cancelInteraction();
    };
    window.addEventListener("blur", this.cancelLightInput);
    this.size = () => this.measureViewport();
    this.measureViewport(true);
    window.visualViewport?.addEventListener("resize", this.size);
    window.visualViewport?.addEventListener("scroll", this.size);
    window.addEventListener("resize", this.size);
    window.addEventListener("orientationchange", this.size);
    this.ro = new ResizeObserver(() => this.size());
    this.ro.observe(this.parentElement || this);
    if (this.h) this.connect();
  }

  /** Release external observers even when Lovelace keeps the card instance. */
  disconnectedCallback() {
    window.removeEventListener("blur", this.cancelLightInput);
    this.depart();
    this.unwatchVisibility();
    this.cleanup();
    this.ro?.disconnect();
    this.releaseFit();
    window.visualViewport?.removeEventListener("resize", this.size);
    window.visualViewport?.removeEventListener("scroll", this.size);
    window.removeEventListener("resize", this.size);
    window.removeEventListener("orientationchange", this.size);
  }

  /** Invalidate asynchronous replies, resolve pending callers and forget the previous user. */
  cleanup() {
    if (this.d) this.cancelInteraction();
    this.neighbors = null;
    this.localOnly?.clear();
    this.lastToggle = null;
    this.epoch++;
    this.mediaRecords?.clear();
    this.adjustments?.clear();
    this.activity = null;
    this.scope = null;
    this.leftAt = 0;
    this.studio = this.profileDraft = this.profileStatus = null;
    this.profileBusy = false;
    this.request++;
    clearInterval(this.poll);
    clearTimeout(this.hold);
    clearTimeout(this.update);
    this.update = 0;
    clearTimeout(this.message);
    this.$("#toast").hidden = true;
    clearTimeout(this.refreshTimer);
    this.push = false;
    this.conn?.removeEventListener?.("ready", this.ready);
    this.unsub?.();
    this.unsub = null;
    this.conn = null;
    this.releasePhotos();
    this.watch = [];
    this.approval = null;
    this.review = null;
    this.plot = null;
    this.plotRequest++;
    this.d = null;
    this.g = null;
    this.starting = {};
    this.tuned = {};
    this.touch = null;
    clearTimeout(this.homeKey?.timer);
    this.homeKey = null;
    this.canceledRange = null;
    this.exit?.cancel();
    this.exit = null;
    this.busy = false;
    for (const done of this.waiters.splice(0)) done(false);
    this.history = null;
    this.forecast = null;
    this.stack = [];
    this.$("#veil").hidden = true;
    this.$("#sheet").textContent = "";
    this.$("#scene").inert = false;
    for (const k of ["#head", "#dock", "#scene"]) this.$(k).textContent = "";
  }

  // Never keep the previous account's image blobs after an access change.
  releasePhotos() {
    this.photoGeneration = (this.photoGeneration || 0) + 1;
    for (const [key, url] of Object.entries(this.urls)) {
      URL.revokeObjectURL(url);
      this.style.removeProperty("--" + key + "-photo");
    }
    this.urls = {};
    this.rev = null;
  }

  // Coalesce bursty HA notifications with the refresh following a service call.
  refreshSoon() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.sync(true), 160);
  }

  /** Subscribe first and retain polling as a recovery path. */
  connect() {
    this.cleanup();
    if (this.h.user?.id) {
      const dashboard = this.options?.preview
        ? encodeURIComponent(location.pathname)
        : location.pathname.split("/")[1];
      this.scope = "ensemble:" + this.h.user.id + ":" + dashboard + ":";
    }
    const e = this.epoch;
    this.conn = this.h.connection;
    this.ready = () => this.sync();
    this.conn.addEventListener?.("ready", this.ready);
    this.$("#scene").innerHTML = help("Connecting to Ensemble…");
    this.conn
      .subscribeMessage?.(() => this.refreshSoon(), { type: "ensemble/subscribe" })
      .then((fn) => {
        if (e === this.epoch) {
          this.unsub = fn;
          this.push = true;
        } else fn();
      })
      .catch(() => {
        if (e === this.epoch)
          console.warn("Ensemble subscription unavailable. Refreshing by timer.");
      });
    this.poll = setInterval(() => {
      if (!document.hidden && (!this.push || Date.now() - this.lastSync > 240000)) this.sync(true);
    }, 30000);
    this.sync();
  }

  // Epoch identifies a connection. Revision identifies a validated profile.
  /** @returns {Promise<boolean>} Whether this connection accepted a fresh response. */
  async sync(poll = false) {
    if (!this.conn) return false;
    clearTimeout(this.refreshTimer);
    if (this.busy) {
      // Every caller waiting on the next snapshot must observe that response,
      // including a bulk confirmation arriving while an older poll is in flight.
      return new Promise((resolve) => this.waiters.push(resolve));
    }
    const e = this.epoch;
    this.busy = true;
    try {
      const d = await this.h.callWS({ type: "ensemble/snapshot" });
      if (e !== this.epoch) return false;
      this.lastSync = Date.now();
      // Background polling must not replace a stationary sheet on an unchanged snapshot.
      // Direct HA state changes are tracked separately in the hass setter.
      if (
        poll &&
        this.d &&
        this.stack.at(-1)?.[0] !== "history" &&
        JSON.stringify(d) === JSON.stringify(this.d)
      )
        return true;
      // Registry updates may change visible pages without a configuration reload.
      const fresh = this.rev !== d.revision || this.d?.order.join() !== d.order.join();
      // Rights may change without changing the page order. Clear outstanding
      // intents and private drafts while keeping the read-only remote in place.
      const watch = new Set(d.watch);
      const rightsChanged = this.d && (this.d.admin !== d.admin || this.d.controls !== d.controls);
      // If a registry change retracts a control, a preview built from the old
      // projection must never be promoted. Ordinary state updates can wait.
      const invalidate =
        this.d &&
        (fresh ||
          rightsChanged ||
          this.watch.some((id) => !watch.has(id)) ||
          Object.entries(this.d.devices).some(
            ([id, old]) => !d.devices[id] || (old.control && !d.devices[id].control),
          ));
      if (invalidate) {
        this.mediaRecords?.clear();
        this.cancelInteraction();
        this.adjustments?.clear();
        this.neighbors = null;
      }
      if (rightsChanged) {
        this.request++;
        this.review = this.approval = null;
        this.starting = {};
        if (this.stack.some(([kind]) => ["confirm", "keyboard", "review"].includes(kind)))
          this.hide();
      }
      if (!d.admin) {
        this.studio = null;
        this.profileDraft = this.profileStatus = null;
        this.history = null;
        this.approval = null;
      }
      if (!d.order.length) throw Error("No Ensemble pages are assigned to this account.");
      if (fresh) {
        this.hide();
        this.releasePhotos();
        this.rev = d.revision;
        this.approval = null;
        this.plot = null;
        this.plotRequest++;
        this.starting = {};
        this.tuned = {};
        this.touch = null;
        this.history = null;
        this.forecast = null;
        this.filters = {};
        this.request++;
        this.query = "";
        this.floor = "";
        this.style.setProperty("--gold", d.appearance.accent_color);
        this.style.setProperty("--gap", "12px");
        if (d.appearance.font !== "system")
          this.style.setProperty(
            "--font",
            d.appearance.font === "serif" ? "Georgia,serif" : "Arial,sans-serif",
          );
        else this.style.removeProperty("--font");
        this.resume(d, !this.d);
        this.activity = null;
        this.adjustments?.clear();
        for (const k of d.order) this.photo(k, this.photoGeneration);
      }
      this.d = d;
      this.collectActivity(d);
      this.reconcilePanels();
      this.watch = d.watch;
      if (this.stack.at(-1)?.[0] === "history" && d.admin) await this.fetchHistory();
      this.queue();
      return true;
    } catch (err) {
      if (e !== this.epoch) return false;
      this.cancelInteraction();
      this.neighbors = null;
      this.$("#scene").innerHTML =
        help(err.message || "Ensemble is unavailable. Check Devices & services.") +
        B("retry", "Retry", "wide");
      this.$("#head").textContent = "";
      this.$("#dock").textContent = "";
      this.hide();
      this.history = null;
      this.approval = null;
      this.plot = null;
      this.plotRequest++;
      this.watch = [];
      this.activity = null;
      this.d = null;
      this.mediaRecords?.clear();
      this.releasePhotos();
      return false;
    } finally {
      if (e === this.epoch) {
        this.busy = false;
        const waiting = this.waiters.splice(0);
        if (waiting.length) {
          this.sync().then(
            (ok) => waiting.forEach((done) => done(Boolean(ok))),
            () => waiting.forEach((done) => done(false)),
          );
        }
      }
    }
  }

  // Discard responses from older connections and profile revisions.
  async photo(k, generation) {
    try {
      const res = await this.h.fetchWithAuth("/api/ensemble/background/" + k);
      if (!res.ok) throw Error();
      const blob = await res.blob();
      if (generation !== this.photoGeneration || !this.conn) return;
      const url = URL.createObjectURL(blob);
      this.urls[k] = url;
      for (const slide of this.neighbors || []) if (slide.key === k) this.warmPhoto(slide);
      this.style.setProperty("--" + k + "-photo", "url(" + url + ")");
    } catch {
      if (generation === this.photoGeneration) this.say("Image unavailable · " + cap(k));
    }
  }

  /** Defer repaint until the current gesture or text interaction can safely finish. */
  queue() {
    if (!this.update)
      this.update = setTimeout(() => {
        this.update = 0;
        if (this.d) this.paint();
      }, 70);
  }

  /** Use one transient message at a time and cancel the previous timeout. */
  say(msg) {
    const t = this.$("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(this.message);
    this.message = setTimeout(() => (t.hidden = true), 3900);
  }
}
