/** The collection uses content-addressed names shared with gallery.py.
 * Saved photos are fetched on demand through the admin-only image route.
 * The editor owns the object URLs. They expire on close or account change.
 */
const sceneCollection = {
  mainstay: "ensemble_mainstay_a95ed6dad9.webp",
  retreat: "ensemble_retreat_b2ade8d451.webp",
  study: "ensemble_study_94e9968c82.webp",
  lounge: "ensemble_lounge_a8b445886e.webp",
  apps: "ensemble_apps_f06eb28559.webp",
  rooms: "ensemble_rooms_99116141fe.webp",
  security: "ensemble_security_dc7faae532.webp",
};
function suggestedScenePhoto(c) {
  const primary = c.d.areas[0];
  const hint = [c.s.areas[primary], c.meta?.[primary]?.icon]
    .join(" ")
    .toLowerCase()
    .replace(/[_-]/g, " ");
  for (const [key, pattern] of [
    ["retreat", /bedroom|bed room|nursery|\bbed\b/],
    ["study", /office|study|library|desk/],
    ["lounge", /theat(er|re)|lounge|cinema|movie|game room|basement/],
    ["mainstay", /living|family|kitchen|dining|sofa|great room/],
    ["rooms", /stair|foyer/],
    ["security", /entry|door|entrance/],
    ["apps", /hall|corridor/],
  ])
    if (pattern.test(hint)) return sceneCollection[key];
  return sceneCollection.rooms;
}
function galleryImage(card, session, key) {
  const editor = card.composer;
  if (
    !key ||
    !editor?.current() ||
    !card.h?.fetchWithAuth ||
    !/^[a-zA-Z0-9_-]{1,180}\.(?:jpg|jpeg|png|webp)$/.test(key)
  )
    return "";
  const cache = (editor.galleryCache ??= new Map());
  if (!editor.releaseGallery) {
    const controller = new AbortController();
    editor.gallerySignal = controller.signal;
    editor.releaseGallery = () => {
      controller.abort();
      for (const value of cache.values()) if (value) URL.revokeObjectURL(value);
      cache.clear();
    };
    editor.el.addEventListener("close", editor.releaseGallery, { once: true });
  }
  if (!cache.has(key)) {
    cache.set(key, null);
    card.h
      .fetchWithAuth("/api/ensemble/gallery/" + encodeURIComponent(key), {
        signal: editor.gallerySignal,
      })
      .then((response) => {
        if (!response.ok) throw Error();
        return response.blob();
      })
      .then((blob) => {
        if (!editor.current() || editor.gallerySignal.aborted) return;
        const url = URL.createObjectURL(blob);
        cache.set(key, url);
        for (const image of editor.el.querySelectorAll("[data-gallery-photo]"))
          if (image.dataset.galleryPhoto === key) image.src = url;
      })
      .catch(() => {
        cache.delete(key);
        if (!editor.current()) return;
        for (const image of editor.el.querySelectorAll("[data-gallery-photo]"))
          if (image.dataset.galleryPhoto === key) image.alt = "Photo unavailable";
      });
  }
  return (
    '<img alt="" data-gallery-photo="' +
    escapeHtml(key) +
    '"' +
    (cache.get(key) ? ' src="' + escapeHtml(cache.get(key)) + '"' : "") +
    ">"
  );
}
const sceneAppearance = (() => {
  const E = escapeHtml,
    icon = renderIcon;
  const labels = {
    mainstay: "The Mainstay",
    retreat: "The Retreat",
    study: "The Study",
    lounge: "The Lounge",
    rooms: "The Staircase",
    apps: "The Hallway",
    security: "The Entrance",
  };
  const art = () => Object.values(sceneCollection);
  const title = (k) =>
    k === "welcome.webp"
      ? "Welcome"
      : labels[Object.keys(sceneCollection).find((key) => sceneCollection[key] === k)] ||
        k.replace(/\.[^.]+$/, "").replace(/[_-]/g, " ");
  function img(c, key) {
    const asset = c.card.studioBackground(c.s, { background: key });
    return asset.photo || "<i" + asset.background + "></i>";
  }
  function setPhoto(c, key) {
    const el = c.el.querySelector(".cs-photo");
    if (!el || !key) return;
    el.removeAttribute("style");
    el.innerHTML = img(c, key);
    const scene = c.card.d?.pages?.[c.key] || (c.d ? { focus: 50, ...c.d } : {});
    el.style.setProperty("--g5x", (scene.focus ?? 50) + "%");
    el.style.setProperty("--g5y", (scene.focus_y ?? 50) + "%");
    el.style.setProperty("--g5wide", (scene.wide_y ?? scene.focus_y ?? 50) + "%");
    el.classList.add("g5-cover");
  }
  function gallery(c, chosen, personal = false, notice = "", test = null) {
    function remember() {
      if (!test && (chosen !== c.d.background || c.task === "gallery"))
        c.remember("gallery", { chosen, personal });
    }
    const back = () =>
      test
        ? test.done(test.original)
        : c.guardTask("the background", chosen !== c.d.background, "Apply Background", () => c.editor());
    const apply = () => {
      if (test) return test.done(chosen);
      c.d.background = chosen;
      c.editor();
    };
    c.page(
      test ? "Appearance · Glass" : "Compose",
      test ? "Change Background" : "Select Background",
      test
        ? "Try a photograph with your glass settings. Your scene will stay as it is."
        : "Choose a photograph to set the tone for your scene.",
      back,
    );
    const select = (key) => {
      chosen = key;
      remember();
      for (const b of c.el.querySelectorAll(".g5-thumb"))
        b.setAttribute("aria-pressed", String(b.dataset.key === key));
      setPhoto(c, key);
      c.el.querySelector(".g5-name").textContent = title(key);
      c.el.querySelector("footer .primary").disabled = false;
    };
    const read = async (input) => {
      const file = input.files[0];
      if (!file) return;
      input.value = "";
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 4 * 1024 ** 2)
        throw Error("Choose a JPG, PNG or WebP up to 4 MB.");
      const src = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(Error("Couldn’t open this photo. Try another one."));
        r.readAsDataURL(file);
      });
      const pic = new Image();
      pic.src = src;
      try {
        await pic.decode();
      } catch {
        throw Error("Couldn’t open this photo. Try another one.");
      }
      if (!c.current() || !input.isConnected || !c.el.contains(input)) return;
      const key =
        "scene_" +
        crypto.getRandomValues(new Uint32Array(2)).join("_") +
        "." +
        file.type.slice(6).replace("jpeg", "jpg");
      c.s.pictures[key] = src.split(",")[1];
      gallery(c, key, true);
    };
    const list = art();
    // A profile can replace its welcome photo. Never use a user file for a collection tile.
    const mine = [...new Set([...Object.keys(c.s.pictures).reverse(), ...c.s.photos, chosen])].filter(
      (key) => key && !list.includes(key),
    );
    const buttons = (personal ? mine : list)
      .map((k) =>
        c
          .btn(
            '<span class="g5-picture">' +
              img(c, k) +
              "<span>" +
              icon("check", 19) +
              "</span></span><b>" +
              E(title(k)) +
              "</b>",
            () => select(k),
            "g5-thumb",
            false,
            title(k),
          )
          .replace("<button ", '<button aria-pressed="' + (k === chosen) + '" data-key="' + E(k) + '" '),
      )
      .join("");
    const tabs = test
      ? c.heading("Ensemble Collection")
      : '<div class="g5-tabs">' +
        ["Ensemble Collection", "My Photos"]
          .map((name, i) =>
            c
              .btn(name, () => gallery(c, chosen, !!i), personal === !!i ? "chosen" : "link")
              .replace("<button ", '<button aria-pressed="' + (personal === !!i) + '" '),
          )
          .join("") +
        "</div>";
    const upload = personal
      ? c.btn(
          icon("plus", 18) + "Add a Photo",
          () => c.el.querySelector(".g5-upload").click(),
          "soft g5-upload-btn",
        ) +
        '<input type="file" accept="image/jpeg,image/png,image/webp" hidden class="g5-upload" data-change="' +
        c.on(read) +
        '"><small class="g5-note">JPG, PNG or WebP · Up to 4 MB</small>'
      : "";
    c.intro += '<span class="g5-name" aria-live="polite">' + E(chosen ? title(chosen) : "") + "</span>";
    c.mount(
      tabs +
        upload +
        (notice ? '<p role="status">' + E(notice) + "</p>" : "") +
        '<div class="g5-grid">' +
        buttons +
        "</div>",
      c.btn("Cancel", back, "soft") +
        c.primary(test ? "Preview Background" : "Apply Background", apply, !chosen),
    );
    setPhoto(c, chosen);
    remember();
  }
  const presets = { Light: [28, 18], Balanced: [38, 24], Deep: [58, 30] };
  const preset = (key) => ({ key, opacity: presets[key][0], blur: presets[key][1] });
  const defaults = (group) => preset(group === "scene" ? "Light" : "Balanced");
  const custom = (x) =>
    x?.key === "Custom" &&
    Number.isInteger(x.opacity) &&
    x.opacity >= 0 &&
    x.opacity <= 100 &&
    Number.isInteger(x.blur) &&
    x.blur >= 0 &&
    x.blur <= 40;
  const configurations = new WeakMap();
  function settings(card) {
    const known = configurations.get(card);
    if (known && known.scope === card.scope) return known;
    const pref = { scope: card.scope, scene: defaults("scene"), menu: defaults("menu"), link: false };
    const stored = card.preference("glass");
    for (const key of ["scene", "menu"]) {
      const x = stored?.[key];
      if (custom(x)) pref[key] = x;
      else if (Object.hasOwn(presets, x?.key)) pref[key] = preset(x.key);
    }
    pref.link = stored?.link === true;
    configurations.set(card, pref);
    return pref;
  }
  const value = (p, g) => (p.link && g === "menu" ? p.scene : p[g]);
  const tint = (x, active = false) => {
    const a = x.opacity / 100;
    return active
      ? "linear-gradient(130deg,rgba(123,85,43," + a + "),rgba(61,45,34," + a + "))"
      : "linear-gradient(135deg,rgba(52,50,52," + a + "),rgba(30,29,33," + a + "))";
  };
  const blur = (x) => (x.blur ? "blur(" + x.blur + "px)" : "none");
  function apply(card) {
    if (!card) return;
    const pref = settings(card);
    const scene = pref.scene,
      menu = value(pref, "menu");
    const supports =
      CSS.supports("backdrop-filter", "blur(1px)") ||
      CSS.supports("-webkit-backdrop-filter", "blur(1px)");
    const vars = {
      "tile-tone": supports ? tint(scene) : "#302e30",
      "active-tone": supports ? tint(scene, true) : "#503d29",
      "menu-tone": supports ? tint(menu) : "#28272b",
      "dock-tone": supports ? tint(menu) : "#28272b",
      blur: blur(scene),
      "menu-blur": blur(menu),
      "dock-blur": blur(menu),
    };
    for (const el of [card, card.shadowRoot?.querySelector("#app")]) {
      if (el?.style) for (const [k, v] of Object.entries(vars)) el.style.setProperty("--" + k, v);
    }
  }
  const summary = (x) => x.opacity + "% · " + x.blur + " px";
  function preview(c) {
    const card = c.card;
    const scene =
      card.d.order.find((k) => card.d.pages[k].controls?.length > 1 && card.d.pages[k].nearby?.length) ||
      card.d.order.find((k) => card.d.pages[k].controls?.length);
    const root = document.createElement("div");
    try {
      root.innerHTML = card.controls(scene);
    } catch {}
    const quick = [...root.querySelectorAll(".quick .big")]
      .slice(0, 2)
      .map(
        (n) => '<div class="g5-tile' + (n.closest(".lit") ? " lit" : "") + '">' + n.innerHTML + "</div>",
      );
    if (!quick.length) quick.push('<div class="g5-tile lit">' + icon("bulb", 22) + "Lights</div>");
    if (quick.length === 1) quick.push('<div class="g5-tile">' + icon("fan", 22) + "Fans</div>");
    const nearby = [...root.querySelectorAll(".near")]
      .slice(0, 4)
      .map((n) => "<div>" + n.innerHTML + "</div>");
    if (!nearby.length)
      for (const [symbol, name] of [
        ["house", "Living Room"],
        ["bulb", "Foyer"],
        ["tv", "Theater"],
        ["plug", "Office"],
      ])
        nearby.push(
          '<div><span class="near-icon">' + icon(symbol, 22) + "</span><span>" + name + "</span></div>",
        );
    const dock = [...card.shadowRoot.querySelectorAll("#dock button")].map(
      (n) =>
        '<div class="' +
        (n.classList.contains("chosen") ? "g5-current" : "") +
        '">' +
        n.innerHTML +
        "</div>",
    );
    if (!dock.length)
      for (const [symbol, name] of [
        ["house", "Home"],
        ["layers", "Rooms"],
        ["tv", "Remote"],
        ["more", "More"],
      ])
        dock.push("<div>" + icon(symbol, 22) + "<span>" + name + "</span></div>");
    let lamp = "Living Room",
      level = "65%";
    try {
      const page = card.d.pages[scene],
        id = (page.composition?.lights || card.visibleLights(page))[0];
      if (id && card.d.devices[id]) {
        lamp = card.d.devices[id].name || card.label(page.area);
        level = offline(card.state(id))
          ? "Unavailable"
          : card.level(id)
            ? card.dimmerDevice(id)
              ? Math.round(card.level(id)) + "%"
              : "On"
            : "Off";
      }
    } catch {}
    return (
      '<div class="g5-film" role="img" aria-label="Live preview of scene controls, nearby areas, an open lighting menu and the navigation dock"><div inert class="g5-frame"><div class="g5-pair">' +
      quick.join("") +
      '</div><div class="g5-near">' +
      nearby.join("") +
      '</div><div class="g5-sheet"><i></i><b>Lights</b><span>' +
      icon("bulb", 20) +
      " " +
      E(lamp) +
      " <strong>" +
      E(level) +
      '</strong></span></div><div class="g5-dock">' +
      dock.join("") +
      "</div></div></div>"
    );
  }
  const readability = (x) => x.opacity < 18 || (x.opacity < 35 && x.blur < 8);
  function open(c, backFn, bg = art()[0], preserve = false) {
    const pref = settings(c.card);
    apply(c.card);
    c.page("Backstage · Appearance", "Glass", "", backFn, "Appearance", preserve);
    c.intro +=
      '<div class="g5-heading"><span class="cs-tag">Live Preview</span>' +
      c.btn(
        icon("camera", 16) + "Change Background",
        () => gallery(c, bg, false, "", { original: bg, done: (k) => open(c, backFn, k, true) }),
        "soft g5-change",
      ) +
      "</div>" +
      preview(c);
    const redraw = () => open(c, backFn, bg, true);
    const save = (render = true) => {
      c.card.preference("glass", { scene: pref.scene, menu: pref.menu, link: pref.link });
      apply(c.card);
      if (render) return redraw();
      c.el.querySelector(".g5-persist").textContent = storageHint();
      for (const g of ["scene", "menu"]) {
        const box = c.el.querySelector(".g5-" + g);
        box.querySelector(".g5-values").textContent = summary(value(pref, g));
        box.querySelector(".g5-warn").hidden = !readability(value(pref, g));
      }
    };
    const section = (g) => {
      const scene = g === "scene",
        linked = !scene && pref.link,
        x = value(pref, g);
      const label = scene ? "Scene Glass" : "Menu Glass";
      const toggle = !scene
        ? c
            .btn(
              "<span>Match Scene Glass</span><i></i>",
              () => {
                pref.link = !pref.link;
                save();
              },
              "g5-link",
            )
            .replace("<button ", '<button role="switch" aria-checked="' + pref.link + '" ')
        : "";
      const presetsBar =
        '<div class="g5-presets">' +
        [...Object.keys(presets), "Custom"]
          .map((key) =>
            c
              .btn(
                key,
                () => {
                  pref[g] = key === "Custom" ? { ...pref[g], key } : preset(key);
                  save();
                },
                x.key === key ? "chosen" : "",
                false,
                label + " · " + key,
              )
              .replace("<button ", '<button aria-pressed="' + (key === x.key) + '" '),
          )
          .join("") +
        "</div>";
      const slider = (k, name, unit, max) =>
        '<label class="g5-slider"><span>' +
        name +
        "</span><output>" +
        x[k] +
        unit +
        "</output>" +
        '<input type="range" min="0" max="' +
        max +
        '" value="' +
        x[k] +
        '" style="--pct:' +
        (100 * x[k]) / max +
        '%" step="1" aria-label="' +
        label +
        " " +
        name +
        '" aria-valuetext="' +
        x[k] +
        unit +
        '" data-input="' +
        c.on((t) => {
          pref[g][k] = +t.value;
          t.style.setProperty("--pct", (100 * t.value) / max + "%");
          t.previousElementSibling.textContent = t.value + unit;
          t.setAttribute("aria-valuetext", t.value + unit);
          save(false);
        }) +
        '"></label>';
      const sliders =
        x.key === "Custom"
          ? slider("opacity", "Opacity", "%", 100) + slider("blur", "Background Blur", " px", 40)
          : "";
      const reset = c.btn(
        "Restore Defaults",
        () => {
          if (pref.link && scene) pref.menu = { ...pref.scene };
          pref.link = false;
          pref[g] = defaults(g);
          save();
        },
        "link g5-default",
        false,
        "Restore Defaults for " + label,
      );
      return (
        '<section class="g5-block g5-' +
        g +
        '" aria-label="' +
        label +
        '"><div class="g5-heading">' +
        c.heading(label) +
        '<b class="g5-values">' +
        summary(x) +
        "</b></div>" +
        "<p>" +
        (scene ? "Let your surroundings shine through." : "Bring your controls into focus.") +
        '</p><small class="g5-note">' +
        (scene
          ? "Scene buttons and Nearby Areas"
          : "Floating dock, swipe menus, Compose and Backstage") +
        "</small>" +
        toggle +
        (linked ? "" : presetsBar + sliders) +
        '<small role="status" class="g5-warn" ' +
        (readability(x) ? "" : "hidden") +
        ">Text may be hard to read against a bright photo. Try more opacity or blur.</small>" +
        '<div class="g5-reset">' +
        reset +
        "<small>" +
        (pref.link
          ? "Unlinks both and keeps " + (scene ? "Menu Glass" : "Scene Glass") + " as it is."
          : defaults(g).key + " · " + summary(defaults(g))) +
        "</small></div></section>"
      );
    };
    const storageHint = () =>
      c.card.localOnly?.has(c.card.scope + "glass")
        ? "This browser can only keep changes for this visit."
        : "Saved on this device only.";
    c.mount(
      section("scene") +
        section("menu") +
        '<small class="g5-note g5-persist">' +
        storageHint() +
        "</small>",
      c.btn("Done", backFn, "primary"),
    );
    setPhoto(c, bg);
  }
  return { open, apply, gallery };
})();

function openSceneGallery(c, state) {
  const chosen = state?.chosen || c.d.background || sceneCollection.rooms;
  const personal = state?.personal ?? !Object.values(sceneCollection).includes(chosen);
  return sceneAppearance.gallery(c, chosen, personal);
}
function openSceneGlass(c) {
  return sceneAppearance.open(c, () => c.close());
}
