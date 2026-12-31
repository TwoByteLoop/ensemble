/**
 * One coordinator for all Ensemble cards in this document. An accepted
 * snapshot is the only version signal. Never fetch or execute a second card
 * script in this document since its custom element is already registered.
 */
const dashboardRefresh = (() => {
  const cards = new Set();
  const guard = "ensemble:dashboard-reload";
  let pending = false;
  let queued = false;
  let leaving = false;

  function different(snapshot) {
    const version = snapshot?.version;
    return typeof version === "string" && /^\d+\.\d+\.\d+(?:(?:b|rc)\d+)?$/.test(version) &&
      version !== DASHBOARD_VERSION;
  }

  function editing(card) {
    return !!(card.composer || card.composeDraft || card.draftWrite || card.studio?.busy ||
      card.studio?.edit || card.studio?.drafts?.size || card.profileDraft || card.profileBusy ||
      card.stack.some(([kind]) => ["studio", "profiles", "profileReview", "station", "keyboard"].includes(kind)) ||
      card.shadowRoot.activeElement?.matches("input:not([type=range]),textarea,select,[contenteditable=true]"));
  }

  function occupied(card) {
    return !!(editing(card) || card.g || card.touch || card.lightTap || card.settling ||
      card.homeKey || card.adjustments?.size || card.offBusy ||
      card.stack.some(([kind]) => ["approve", "review", "confirm"].includes(kind)));
  }

  function visible(card) {
    if (!card.isConnected || !card.d || !card.scope || card.leftAt || !card.conn ||
        card.h?.connected === false || location.pathname !== card.dashboardPath ||
        card.options?.preview || card.options?.draftPreview || card.closest("[hidden],[inert]"))
      return false;
    const box = card.getBoundingClientRect();
    return box.width && box.height && box.bottom > 0 && box.top < innerHeight &&
      box.right > 0 && box.left < innerWidth && getComputedStyle(card).visibility === "visible";
  }

  // The sidebar panel and a single-card Lovelace panel (including kiosk
  // mode) own the page. Never auto-reload an embedded card or editor preview.
  function ownsPage(card) {
    if (window.top !== window || card.editMode || card.preview) return false;
    if (card.parentElement?.localName === "ensemble-home")
      return location.pathname.split("/")[1] === "ensemble";
    return card.parentElement?.localName === "hui-card" &&
      (card.isPanel || card.layout === "panel") && !card.parentElement.preview;
  }

  function observe(on) {
    if (pending === on) return;
    pending = on;
    const listen = on ? "addEventListener" : "removeEventListener";
    window[listen]("dirty-state-changed", check);
    // Recheck after the original gesture handlers or form have released work.
    for (const name of ["pointerup", "pointercancel", "touchend", "touchcancel", "focusout", "change"])
      window[listen](name, check, true);
  }

  function check() {
    if (!pending || queued || leaving) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (pending) attempt();
    });
  }

  function attempt(manual = null) {
    if (leaving || document.hidden) return;
    const active = [...cards].filter(visible);
    const card = manual || active.find((c) => ownsPage(c) && different(c.d));
    if (!card || !active.includes(card) || !different(card.d)) return;
    const target = card.d.version;
    if (window.isDirtyState || [...cards].some(occupied) ||
        active.some((c) => c.busy || c.d.version !== target)) {
      manual?.say("Finish your edits or current action before refreshing.");
      return;
    }
    try {
      // Never risk a loop when a browser denies persistent tab storage.
      if (!manual && sessionStorage.getItem(guard) === target) return;
      sessionStorage.setItem(guard, target);
      sessionStorage.setItem(guard + ":scene", JSON.stringify({
        scope: card.scope, path: location.pathname, page: card.page, last: card.last,
      }));
    } catch {
      if (!manual) return;
    }
    leaving = true;
    observe(false);
    location.reload();
  }

  function accepted(card) {
    if (card.options?.preview || card.options?.draftPreview || !card.d) return;
    if (card.d.version === DASHBOARD_VERSION && !pending && card.checkedVersion === card.d.version)
      return;
    if (card.d.version === DASHBOARD_VERSION && card.checkedVersion !== card.d.version) {
      try {
        sessionStorage.removeItem(guard);
      } catch { /* Manual refresh remains available. */ }
    }
    card.checkedVersion = card.d.version;
    observe([...cards].some((c) => !c.options?.preview && !c.options?.draftPreview && different(c.d)));
    check();
  }

  function restore(card, snapshot) {
    if (!card.scope || card.options?.preview || card.options?.draftPreview) return;
    try {
      const key = guard + ":scene";
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (!saved || saved.path !== location.pathname) return;
      sessionStorage.removeItem(key);
      if (saved.scope !== card.scope) return;
      const allowed = (id) => snapshot.order.includes(id) && snapshot.pages[id];
      if (allowed(saved.page)) card.page = saved.page;
      if (allowed(saved.last)?.area) card.last = saved.last;
    } catch { /* Normal authorized startup has already chosen a scene. */ }
  }

  return {
    different, editing, occupied, accepted, restore, check,
    add(card) { cards.add(card); },
    remove(card) {
      cards.delete(card);
      if (![...cards].some((c) => different(c.d))) observe(false);
      else check();
    },
    manual(card) { attempt(card); },
  };
})();
