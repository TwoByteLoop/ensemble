/** Show the actual installed card in a separate viewport. The editor stays
 * mounted behind it so an exit also preserves scroll, choices and uploads. */
function addScenePreview(editor, header) {
  const eye =
    '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3.5"/></svg>';
  header.insertAdjacentHTML(
    "afterbegin",
    editor.btn(
      eye + "<span>Preview</span>",
      () => openScenePreview(editor),
      "soft previewButton",
      false,
      "Preview scene",
    ),
  );
}

async function openScenePreview(editor) {
  const { card, s, d } = editor;
  const original = d.title;
  let scene;
  try {
    if (!original.trim()) d.title = s.areas[d.areas[0]] || "New Scene";
    scene = editor.buildScene();
  } finally {
    d.title = original;
  }
  const page = editor.key || "preview_" + crypto.getRandomValues(new Uint32Array(2)).join("_");
  const order = s.order.includes(page) ? s.order : [...s.order, page];
  const draft = await card.studioRequest("-preview", {
    action: "open",
    page,
    revision: s.revision,
    digest: s.digest,
    order,
    home: s.home && order.includes(s.home) ? s.home : page,
    scenes: { ...s.scenes, [page]: scene },
    catalog: editor.catalog,
    resume: s.resume,
    pictures: s.pictures[scene.background]
      ? { [scene.background]: s.pictures[scene.background] }
      : {},
  });
  const request = (action, details = {}) =>
    card.studioRequest("-preview", { token: draft.token, action, ...details });
  if (!editor.current()) {
    await request("close");
    return;
  }
  const box = document.createElement("dialog");
  box.className = "pv-window";
  box.setAttribute("aria-label", "Scene preview");
  box.innerHTML =
    '<iframe title="Scene preview"></iframe><nav class="pv-bar"><button class="pv-edit">‹ Edit Scene</button><b>Preview</b><button class="pv-size" aria-expanded="false">Current Device</button><button class="pv-live" aria-pressed="false">Live Controls</button><div class="pv-choices" hidden></div></nav>';
  card.shadowRoot.append(box);
  box.showModal();
  const frame = box.querySelector("iframe"),
    edit = box.querySelector(".pv-edit"),
    live = box.querySelector(".pv-live");
  let panelObserver, view,
    enabled = false,
    closed = false,
    confirm,
    initial = draft.snapshot;
  const mark = () => {
    try {
      history.pushState({ ...history.state, ensemblePreview: page }, "");
    } catch {}
  };
  // Keep the same CSS viewport and the space Home Assistant actually gives
  // the installed card. Its header and collapsible sidebar vary by device.
  const resize = () => {
    const [w, h] = sizes[size] || [box.clientWidth, box.clientHeight];
    frame.style.width = w + "px";
    frame.style.height = h + "px";
    frame.style.transform =
      "translate(-50%,-50%) scale(" + Math.min(1, box.clientWidth / w, box.clientHeight / h) + ")";
    if (!view || closed) return;
    const host = sizes[size] ? null : card.getBoundingClientRect();
    const top = Math.max(0, host?.top || 0);
    box.classList.toggle("pv-inset", top > 44);
    Object.assign(view.style, {
      position: "absolute",
      left: (host?.left || 0) + "px",
      top: top + "px",
      width: (host?.width || w) + "px",
    });
    if (view.isConnected) view.measureViewport();
  };
  const hostObserver = new ResizeObserver(resize);
  const finish = (pop = false) => {
    if (closed) return;
    closed = true;
    enabled = false;
    delete editor.previewHass;
    delete editor.endPreview;
    window.removeEventListener("popstate", back);
    window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", pause);
    if (!pop && history.state?.ensemblePreview === page) history.back();
    confirm?.close();
    hostObserver.disconnect();
    panelObserver?.disconnect();
    view?.remove();
    box.close();
    box.remove();
    request("close").catch(() => {});
  };
  const choices = box.querySelector(".pv-choices"),
    sizeButton = box.querySelector(".pv-size");
  const back = (ev) => {
    const pop = ev?.type === "popstate";
    if (confirm?.open) confirm.close();
    else if (!choices.hidden) {
      choices.hidden = true;
      sizeButton.setAttribute("aria-expanded", "false");
    } else if (view?.stack.length) view.act("back");
    else return finish(pop);
    if (pop) mark();
  };
  editor.endPreview = finish;
  edit.onclick = () => finish();
  box.oncancel = (e) => {
    e.preventDefault();
    e.stopPropagation();
    back();
  };
  const sizes = {
    "Current Device": null,
    Phone: [390, 844],
    Tablet: [1180, 820],
    Desktop: [1440, 900],
  };
  let size = "Current Device";
  for (const label of Object.keys(sizes)) {
    const b = document.createElement("button");
    b.textContent = label;
    b.onclick = () => {
      size = label;
      sizeButton.textContent = size;
      choices.hidden = true;
      sizeButton.setAttribute("aria-expanded", "false");
      resize();
    };
    choices.append(b);
  }
  sizeButton.onclick = () => {
    choices.hidden = !choices.hidden;
    sizeButton.setAttribute("aria-expanded", String(!choices.hidden));
  };
  resize();
  window.addEventListener("resize", resize);
  mark();
  window.addEventListener("popstate", back);
  const setLive = async (value) => {
    live.disabled = true;
    if (!value) {
      enabled = false;
      live.setAttribute("aria-pressed", "false");
      view?.cancelInteraction();
    }
    try {
      await request("live", { enabled: value });
      enabled = value && !closed && !document.hidden;
      live.setAttribute("aria-pressed", String(enabled));
    } catch {
      view?.say("Live Controls unavailable. Reopen Preview.");
    } finally {
      live.disabled = false;
    }
  };
  function pause() {
    if (document.hidden && enabled) setLive(false);
  }
  document.addEventListener("visibilitychange", pause);
  live.onclick = () => {
    if (enabled) return setLive(false);
    confirm = document.createElement("dialog");
    confirm.className = "pv-confirm";
    confirm.innerHTML =
      '<h2>Bring your scene to life</h2><p>Experience your scene as it will work in your home. Changes to your devices will take effect immediately.</p><div class="pv-btns"><button>Cancel</button><button class="pv-gold">Enable Live Controls</button></div>';
    confirm.onclick = (e) => {
      const b = e.target.closest("button");
      if (b) {
        confirm.close();
        if (b.classList.contains("pv-gold")) setLive(true);
      }
    };
    confirm.onclose = () => confirm.remove();
    box.append(confirm);
    confirm.showModal();
  };
  // Only the six device services are permitted by the server. Never queue
  // a blocked request or allow a management action through this transport.
  const command = async (domain, service, data) => {
    if (!enabled || closed || !editor.current() || document.hidden || domain !== "ensemble")
      throw Error("Live Controls are off.");
    return request("command", { service, data });
  };
  const connect = (h) => ({
    ...h,
    callService: command,
    callWS: async (msg) => {
      if (closed) throw Error("Preview closed");
      if (msg.type === "ensemble/snapshot") {
        if (initial) {
          const snapshot = initial;
          initial = null;
          return snapshot;
        }
        return (await request("refresh")).snapshot;
      }
      if (msg.type === "ensemble/equipment") {
        if (!enabled || !editor.current() || document.hidden || msg.page !== page)
          throw Error("Live Controls are off.");
        return h.callWS({ ...msg, preview: draft.token });
      }
      if (msg.type === "call_service" && msg.domain === "ensemble")
        return command(msg.domain, msg.service, msg.service_data);
      if (
        (msg.type === "call_service" &&
          msg.domain === "weather" &&
          msg.service === "get_forecasts") ||
        [
          "recorder/statistics_during_period",
          "history/history_during_period",
          "ensemble/activity",
          "ensemble/history",
        ].includes(msg.type)
      )
        return h.callWS(msg);
      throw Error("Unavailable in Preview");
    },
    fetchWithAuth: async (url, options) => {
      if (
        closed ||
        (options?.method && options.method !== "GET") ||
        !url.startsWith("/api/ensemble/background/")
      )
        throw Error("Unavailable in Preview");
      if (url.endsWith("/" + page)) {
        const type = scene.background.endsWith(".png")
          ? "image/png"
          : scene.background.endsWith(".webp")
            ? "image/webp"
            : "image/jpeg";
        return new Response(
          Uint8Array.from(atob(draft.image), (c) => c.charCodeAt(0)),
          { headers: { "Content-Type": type } },
        );
      }
      // Before the first save the directory and Security don't have their
      // own routes. Starter setup gives both pages the existing Apps photo.
      if (card.d.starter && ["/api/ensemble/background/rooms", "/api/ensemble/background/security"].includes(url))
        return h.fetchWithAuth("/api/ensemble/background/apps", options);
      return h.fetchWithAuth(url, options);
    },
  });
  try {
    // A real viewport makes media queries, gestures, and background cropping
    // respond exactly as they do in an installed dashboard.
    const doc = frame.contentDocument;
    doc.open();
    doc.write(
      '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body style="margin:0;background:#151211"></body></html>',
    );
    doc.close();
    // HA's root font size and the inherited card font can both differ from
    // the browser defaults. Match both rem and em sizing in the new document.
    doc.documentElement.style.fontSize = getComputedStyle(document.documentElement).fontSize;
    doc.body.style.fontSize = getComputedStyle(card).fontSize;
    doc.body.style.lineHeight = getComputedStyle(card).lineHeight;
    doc.documentElement.dir = getComputedStyle(card).direction;
    const script = doc.createElement("script");
    script.src = "/ensemble-assets/ensemble-card.js?v=" + encodeURIComponent(card.d.version);
    await new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => reject(Error("Could not load the dashboard. Refresh and try again."));
      doc.head.append(script);
    });
    if (closed) return;
    view = doc.createElement("ensemble-card");
    view.setConfig({ type: "custom:ensemble-card", start: page, draftPreview: true });
    resize();
    doc.body.append(view);
    hostObserver.observe(card);
    const sheet=view.$("#sheet");
    panelObserver=new MutationObserver(()=>box.classList.toggle("pv-panel",!!view.stack.length));
    panelObserver.observe(sheet,{attributes:true});
    editor.previewHass = (h) => {
      if (!closed) view.hass = connect(h);
    };
    editor.previewHass(card.h);
    doc.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          back();
        }
      },
      true,
    );
  } catch (error) {
    finish();
    throw error;
  }
}
