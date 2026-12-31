/*
 * Start here to see how the dashboard gets its data. Home Assistant (HA) sets this.hass when
 * something changes. We keep that live connection and entity data in this.h. The separate object
 * this.d is the last list of pages and controls Ensemble approved for this user. A missing
 * this.d means there is no dashboard to draw yet. See READING_THE_CODE.md for a walk through a
 * complete tap.
 */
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
    // The shadow root is this card's own part of the page. Its buttons and styles stay separate
    // from other cards, even when two cards use the same names.
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = "<style>" + STYLE + "</style>" + panel;
    // A short way to find one element in this card. For example, this.$("#scene") finds the area
    // where we draw the current room.
    this.$ = (selector) => this.shadowRoot.querySelector(selector);
    this.plotRequest = 0;
    this.starting = {};
    this.tuned = {};
    this.urls = {};
    // A stack works like a pile of menus. The last entry is visible. Back removes it to expose
    // the menu underneath.
    this.stack = [];
    this.waiters = [];
    this.historyRequest = 0;
    this.filters = {};
    this.query = "";
    this.floor = "";
    this.watch = [];
    this.epoch = 0;
    this.request = 0;
    this.$("#scene").innerHTML = helpText("Connecting to Ensemble…");
    // The card may disconnect and come back. Attach its own button listeners only once, then add
    // and remove window listeners as it connects and disconnects.
    this.bind();
  }

  /** Accept dashboard options. The server owns room configuration. */
  setConfig(options) {
    this.options = options;
  }

  /** Report the nominal Lovelace height in grid units. */
  getCardSize() {
    return 12;
  }

  /** Reattach on an account or connection change. Ordinary state changes only queue a paint. */
  set hass(homeAssistant) {
    const previous = this.h;
    this.h = homeAssistant;
    if (!this.isConnected) return;
    if (
      !this.conn ||
      previous?.connection !== homeAssistant.connection ||
      previous?.user?.id !== homeAssistant.user?.id ||
      previous?.user?.is_admin !== homeAssistant.user?.is_admin
    ) {
      this.connect();
      return;
    }
    // HA replaces a changed entity with a new object. Comparing these references
    // lets us skip a repaint when an unrelated device reports a change.
    this.composer?.previewHass?.(homeAssistant);
    this.composer?.displayChanged?.();
    this.composer?.discovery?.changed(previous, homeAssistant);
    let changed = previous.connected !== homeAssistant.connected;
    if (this.d) for (const id of this.watch) {
      const before = previous.states[id], after = homeAssistant.states[id];
      if (before === after) continue;
      if (before?.state !== after?.state || before?.attributes?.restored !== after?.attributes?.restored)
        this.trackReading(id, before, after);
      changed ||= !this.canSkipPlaybackRedraw(id, before, after, previous);
    }
    if (
      this.d &&
      (changed ||
        previous.services?.apple_tv?.set_keyboard_text !==
          homeAssistant.services?.apple_tv?.set_keyboard_text ||
        previous.services?.remote?.send_command !== homeAssistant.services?.remote?.send_command)
    )
      this.queue();
    if (previous.connected !== homeAssistant.connected) dashboardRefresh.check();
  }

  /** Apple TV choices depend on exact catalog labels, not list order or duplicates.
   * Use this viewer's current catalog and fall back to drawing on unfamiliar data. */
  sameAppleApps(id, before, after) {
    if (id !== this.d.pages[this.page].av.apple || !this.d.catalog) return false;
    for (const list of [before, after]) {
      if (!Array.isArray(list) || !list.every((name) => typeof name === "string")) return false;
    }
    const oldApps = new Set(before);
    const newApps = new Set(after);
    return Object.values(this.d.catalog).every((row) => {
      if (!Array.isArray(row) || typeof row[1] !== "string") return false;
      return !row[1] || oldApps.has(row[1]) === newApps.has(row[1]);
    });
  }

  /** These views show neither the playhead nor a raw Apple TV app list. Keep
   * the live state and check other watched entities in the same HA update. */
  canSkipPlaybackRedraw(id, before, after, previous) {
    if (
      !id.startsWith("media_player.") ||
      before?.state !== "playing" ||
      after?.state !== "playing" ||
      before.entity_id !== after.entity_id ||
      before.last_changed !== after.last_changed ||
      previous.services !== this.h.services ||
      previous.config !== this.h.config ||
      previous.language !== this.h.language ||
      !this.d.pages[this.page]?.av ||
      (this.stack.length && !["pick", "remote", "playingInfo"].includes(this.stack.at(-1)[0]))
    )
      return false;

    const old = before.attributes;
    const next = after.attributes;
    if (!old || !next) return false;
    const moved = old.media_position !== next.media_position;
    const listChanged = old.source_list !== next.source_list;
    if (!moved && !listChanged) return false;
    if (
      (moved || Object.hasOwn(next, "media_position")) &&
      (!Number.isFinite(next.media_position) || next.media_position < 0)
    )
      return false;

    // Check both directions for added and removed attributes. A simultaneous
    // title, artwork, input or other change must still reach the renderer.
    for (const key of Object.keys(next)) {
      if (key === "media_position" || key === "media_position_updated_at") continue;
      if (key === "source_list" && listChanged && this.sameAppleApps(id, old[key], next[key]))
        continue;
      if (!Object.hasOwn(old, key) || !Object.is(old[key], next[key])) return false;
    }
    for (const key of Object.keys(old)) {
      if (key !== "media_position_updated_at" && !Object.hasOwn(next, key)) return false;
    }
    return true;
  }

  /** Track the height available below the host toolbar. */
  connectedCallback() {
    dashboardRefresh.add(this);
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
    // The HA sidebar can finish collapsing after the window resize event.
    // Measure the card's own width even when its wrapper doesn't resize.
    this.ro.observe(this);
    if (this.parentElement) this.ro.observe(this.parentElement);
    if (this.h) this.connect();
  }

  /** Release external observers even when Lovelace keeps the card instance. */
  disconnectedCallback() {
    window.removeEventListener("blur", this.cancelLightInput);
    this.depart();
    dashboardRefresh.remove(this);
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
    this.composer?.close(true); this.composeDraft=null;
    if (this.d) this.cancelInteraction();
    this.neighbors = null;
    this.localOnly?.clear();
    this.lastToggle = null;
    // Increase the connection number before clearing the old page. A reply sent to login 2 must
    // be ignored if login 3 is now using the card.
    this.epoch++;
    this.readingGaps?.clear();
    this.checkedReadings?.clear();
    this.observedApps?.clear();
    this.mediaRecords?.clear();
    this.adjustments?.clear();
    this.activity = null;
    this.scope = null;
    this.leftAt = 0;
    this.studio = this.profileDraft = this.profileStatus = null;
    this.profileBusy = false;
    this.offBusy = false;
    this.nameDraft = this.channelDraft = "";
    this.lastSync = 0;
    // Also remove the wide-screen chart beside the sheet and any open keypad.
    this.hide();
    this.request++;
    clearInterval(this.poll);
    clearTimeout(this.hold);
    clearTimeout(this.update);
    this.update = 0;
    clearTimeout(this.message);
    this.$("#toast").hidden = true;
    clearTimeout(this.refreshTimer);
    this.refreshTimer = 0;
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
    this.snapshotTag = null;
    this.d = null;
    this.g = null;
    this.starting = {};
    this.tuned = {};
    this.touch = null;
    clearTimeout(this.homeKey?.timer);
    this.homeKey = null;
    this.canceledRange = null;
    this.busy = false;
    for (const done of this.waiters.splice(0)) done(false);
    this.history = null;
    this.forecast = null;
    for (const selector of ["#head", "#dock", "#scene"]) this.$(selector).textContent = "";
  }

  // Never keep the previous account's image blobs after an access change.
  releasePhotos() {
    this.photoGeneration = (this.photoGeneration || 0) + 1;
    for (const [key, url] of Object.entries(this.urls)) {
      // Release the browser's temporary address for each private photo. Deleting the address
      // from a JavaScript object alone leaves the image in memory.
      URL.revokeObjectURL(url);
      this.style.removeProperty("--" + key + "-photo");
    }
    this.urls = {};
    this.rev = null;
  }

  // Coalesce bursty HA notifications with the refresh following a service call.
  refreshSoon() {
    // Keep the first deadline. A busy house can send another change every
    // 120 ms, so restarting a 160 ms timer on every change could starve it.
    if (this.refreshTimer) return;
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
    const connectionId = this.epoch;
    this.conn = this.h.connection;
    this.ready = () => this.sync();
    this.conn.addEventListener?.("ready", this.ready);
    this.$("#scene").innerHTML = helpText("Connecting to Ensemble…");
    this.conn
      .subscribeMessage?.(
        () => {
          // A previous subscription can still have an event in transit.
          if (connectionId === this.epoch) this.refreshSoon();
        },
        { type: "ensemble/subscribe" },
      )
      .then((unsubscribe) => {
        if (connectionId === this.epoch) {
          this.unsub = unsubscribe;
          this.push = true;
        } else unsubscribe();
      })
      .catch(() => {
        if (connectionId === this.epoch)
          console.warn("Ensemble subscription unavailable. Refreshing by timer.");
      });
    this.poll = setInterval(() => {
      // Push may be working even when the initial snapshot failed. Until
      // we have a page to show, retry on each visible 30-second tick.
      if (!document.hidden && (!this.d || !this.push || Date.now() - this.lastSync > 240000))
        this.sync(true);
    }, 30000);
    this.sync();
  }

  /**
   * Compare a new dashboard with the last accepted one. Discard actions and drafts that lost
   * permission. Return true when the page order or configuration revision also changed.
   */
  reconcileAccess(snapshot) {
    // Registry updates may change visible pages without a configuration reload.
    const fresh = this.rev !== snapshot.revision || this.d?.order.join() !== snapshot.order.join();
    // Rights may change without changing the page order. Clear outstanding
    // intents and private drafts while keeping the read-only remote in place.
    // A Set answers “is this ID still present?” without scanning the full list for each
    // device.
    const watch = new Set(snapshot.watch);
    const rightsChanged =
      this.d && (this.d.admin !== snapshot.admin || this.d.controls !== snapshot.controls);
    // If a registry change retracts a control, a preview built from the old
    // projection must never be promoted. Ordinary state updates can wait.
    const lostAccess = this.d && (rightsChanged ||
      this.d.order.some((id) => !snapshot.order.includes(id) || !snapshot.pages[id]) ||
      this.watch.some((id) => !watch.has(id)) ||
      Object.entries(this.d.devices).some(
        ([id, old]) => !snapshot.devices[id] || (old.control && !snapshot.devices[id].control),
      ));
    // HA assigns a new revision on every restart, even for an identical
    // profile. Do not tear down an active editor or gesture just to refresh.
    // Keep its original revision for the existing stale-save checks.
    const defer = this.d && !lostAccess && dashboardRefresh.different(snapshot) &&
      dashboardRefresh.occupied(this);
    const invalidate = this.d && (lostAccess || (fresh && !defer));
    if ((fresh && !defer) || rightsChanged || !snapshot.admin ||
        (lostAccess && dashboardRefresh.different(snapshot))) {
      this.composeDraft = null;
      if (!snapshot.admin || lostAccess || !this.composer?.applying) this.composer?.close(!snapshot.admin || lostAccess);
    }
    if (invalidate) {
      this.readingGaps?.clear();
      this.checkedReadings?.clear();
      if (this.stack.some(([kind]) => kind === "rehearsal")) this.hide();
      this.observedApps?.clear();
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
    if (!snapshot.admin) {
      this.studio = null;
      this.profileDraft = this.profileStatus = null;
      this.history = null;
      this.approval = null;
    }
    return fresh && !defer;
  }

  /**
   * Prepare for a new set of pages. Drop old photos, apply appearance settings and choose the
   * starting scene before the new snapshot replaces the previous one.
   */
  resetPages(snapshot) {
    this.hide();
    this.releasePhotos();
    this.rev = snapshot.revision;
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
    this.style.setProperty("--gold", snapshot.appearance.accent_color);
    this.style.setProperty("--gap", "12px");
    if (snapshot.appearance.font !== "system")
      this.style.setProperty(
        "--font",
        snapshot.appearance.font === "serif" ? "Georgia,serif" : "Arial,sans-serif",
      );
    else this.style.removeProperty("--font");
    sceneAppearance.apply(this);
    this.resume(snapshot, !this.d);
    if (!this.d) dashboardRefresh.restore(this, snapshot);
    this.activity = null;
    this.adjustments?.clear();
    for (const pageId of snapshot.order) this.photo(pageId, this.photoGeneration);
  }
  /**
   * Read the current user's dashboard. An epoch is the number of the connection.
   * A revision identifies the approved profile. Either can change while we wait.
   * @param {boolean} [poll] A background check may skip a redraw if nothing changed.
   * @returns {Promise<boolean>} Whether this connection accepted the response.
   * A failed read clears the displayed private data and offers a retry.
   */
  async sync(poll = false) {
    if (!this.conn) return false;
    clearTimeout(this.refreshTimer);
    this.refreshTimer = 0;
    if (this.busy) {
      // Every caller waiting on the next snapshot must observe that response,
      // including a bulk confirmation arriving while an older poll is in flight.
      return new Promise((resolve) => this.waiters.push(resolve));
    }
    const connectionId = this.epoch;
    this.busy = true;
    try {
      // This sends one message over HA's existing WebSocket. While we wait, the browser can
      // still process taps, navigation and even a change of login.
      // Only background refreshes may reuse the accepted view. A new connection,
      // a manual refresh and an open history sheet always ask for a complete reply.
      const request = { type: "ensemble/snapshot" };
      if (poll && this.d && this.snapshotTag && this.stack.at(-1)?.[0] !== "history")
        request.if_current = this.snapshotTag;
      const snapshot = await this.h.callWS(request);
      if (connectionId !== this.epoch) return false;
      if (snapshot.unchanged === true) {
        if (!request.if_current || request.if_current !== this.snapshotTag || !this.d)
          throw Error("No matching dashboard. Refresh to try again.");
        this.lastSync = Date.now();
        return true;
      }
      // A previous server or the offline demo can still send an untagged reply.
      this.snapshotTag = snapshot.snapshotTag || null;
      if (this.snapshotTag) delete snapshot.snapshotTag;
      this.lastSync = Date.now();
      // Background polling must not replace a stationary sheet on an unchanged snapshot.
      // Direct HA state changes are tracked separately in the hass setter.
      if (
        poll &&
        this.d &&
        this.stack.at(-1)?.[0] !== "history" &&
        JSON.stringify(snapshot) === JSON.stringify(this.d)
      )
        return true;
      const fresh = this.reconcileAccess(snapshot);
      if (!snapshot.order.length)
        throw Error(
          "No Ensemble pages are assigned to this account. Ask an administrator to finish setup or review your access.",
        );
      if (fresh) this.resetPages(snapshot);
      this.d = snapshot;
      this.composer?.discovery?.changed(this.h, this.h);
      // At this point the new list of pages is authoritative. Refresh history and remove any
      // menu that points to a device the user can no longer see.
      this.collectActivity(snapshot);
      this.reconcilePanels();
      this.watch = snapshot.watch;
      if (this.stack.at(-1)?.[0] === "history" && snapshot.admin) await this.fetchHistory();
      this.queue();
      return true;
    } catch (err) {
      if (connectionId !== this.epoch) return false;
      this.cancelInteraction();
      this.neighbors = null;
      this.$("#scene").innerHTML =
        helpText(err.message || "Ensemble is unavailable. Check Devices & services.") +
        renderButton("retry", "Retry", "wide");
      this.$("#head").textContent = "";
      this.$("#dock").textContent = "";
      this.hide();
      this.history = null;
      this.approval = null;
      this.plot = null;
      this.plotRequest++;
      this.watch = [];
      this.readingGaps?.clear();
      this.checkedReadings?.clear();
      this.activity = null;
      this.snapshotTag = null;
      this.d = null;
      this.observedApps?.clear();
      this.mediaRecords?.clear();
      this.releasePhotos();
      return false;
    } finally {
      if (connectionId === this.epoch) {
        this.busy = false;
        dashboardRefresh.accepted(this);
        // Take the waiting callbacks out of the list before starting the next read. New arrivals
        // must wait for their own later snapshot.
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
  async photo(pageId, generation) {
    try {
      const res = await this.h.fetchWithAuth("/api/ensemble/background/" + pageId);
      if (!res.ok) throw Error();
      const blob = await res.blob();
      if (generation !== this.photoGeneration || !this.conn) return;
      const url = URL.createObjectURL(blob);
      this.urls[pageId] = url;
      for (const slide of this.neighbors || []) if (slide.key === pageId) this.warmPhoto(slide);
      this.style.setProperty("--" + pageId + "-photo", "url(" + url + ")");
    } catch {
      if (generation === this.photoGeneration)
        this.say("Image unavailable · " + displayTitle(pageId));
    }
  }

  /** Defer repaint until the current gesture or text interaction can safely finish. */
  queue() {
    if (!this.update)
      this.update = setTimeout(() => {
        this.update = 0;
        if (this.d) this.paint();
        dashboardRefresh.check();
      }, 70);
  }

  /** Use one transient message at a time and cancel the previous timeout. */
  say(msg) {
    const toast = this.$("#toast");
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(this.message);
    this.message = setTimeout(() => (toast.hidden = true), 3900);
  }
}
