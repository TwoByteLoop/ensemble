/** Favorites are ordered per system, while launch methods belong to the shared player. */
function avCandidateSources(s, db) {
  const ids = (s.sources || []).filter((k) => avConnection(db, k, s.id));
  if (s.native || avAudio(db[s.id]) || db[s.id]?.kind === "player") ids.push(s.id);
  return avUnique(ids);
}
function avAppPlayers(s, db, app) {
  return avCandidateSources(s, db).filter((k) => db[k]?.apps?.some((a) => a.id === app));
}
// Mirror equipment.resolve. A missing connection needs confirmation, even when
// another player happens to offer the same app. Never use availability as a tiebreaker.
function avAppPlayer(s, ids, app, db) {
  const choice = Object.hasOwn(s.overrides || {}, app) && s.overrides[app];
  if (choice) return ids.includes(choice) ? choice : "";
  if (s.preferred && !avCandidateSources(s, db).includes(s.preferred)) return "";
  if (ids.includes(s.preferred)) return s.preferred;
  return ids.length === 1 ? ids[0] : "";
}
function avAppId(name) {
  const id = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    {
      __proto__: null,
      youtubecom: "youtube",
      primevideo: "prime",
      amazonprimevideo: "prime",
      hbo: "max",
      hbomax: "max",
      disneyplus: "disney",
      paramountplus: "paramount",
    }[id] || id.slice(0, 80)
  );
}
function avCategory(name) {
  if (/espn|sport|fubo|dazn|mlb|nba|nfl|nhl|tennis/i.test(name)) return "Sports";
  if (/music|spotify|pandora|tidal|deezer|tunein|radio|sounds|soundcloud/i.test(name)) return "Music";
  if (/live|sling|pluto|philo|youtube tv/i.test(name)) return "Live Television";
  if (/kids|disney/i.test(name)) return "Kids & Family";
  if (/news|cnn|haystack/i.test(name)) return "News";
  if (/plex|kodi|vlc|emby|jellyfin/i.test(name)) return "Personal Media";
  return "Movies & Television";
}
function avMergeInventory(previous, incoming, field) {
  const conflicts = [],
    result = avCopy(previous || []);
  for (const item of incoming || []) {
    const found = result.find((x) => x[field] === item[field] || (item.id && x.id === item.id));
    if (!found) result.push(avCopy(item));
    else if (found[field] !== item[field] || (item.id && found.id && item.id !== found.id))
      conflicts.push(item.name);
  }
  return { result, conflicts };
}
class EquipmentFavorites extends EquipmentControls {
  playerChoices(id) {
    const g = this.db[id],
      s = this.system(id);
    const players = (s?.sources || this.routePlayers(id)).filter(
      (k) => this.allowed(k) && this.db[k]?.kind === "player" && avConnection(this.db, k, id),
    );
    if (
      (avAudio(g) && g.apps?.length) ||
      g?.kind === "player" ||
      (g?.kind === "display" && (this.backstage ? this.entry(id).native : s?.native))
    )
      players.push(id);
    return avUnique(players);
  }
  hasFavorites(id) {
    const s = this.system(id);
    return (
      this.playerChoices(id).length ||
      s?.live ||
      s?.apps?.length ||
      (avAudio(this.db[id]) && (this.ports(id).length || s?.music?.length))
    );
  }
  favoritesOrDone(id) {
    if (this.backstage) return this.hub(id);
    if (this.hasFavorites(id)) return this.beginFavorites(id);
    this.finish();
  }
  choices(id) {
    return {
      sources: [],
      apps: [],
      channels: [],
      music: [],
      pins: [],
      overrides: {},
      ...(this.system(id) || { id }),
    };
  }
  beginFavorites(id) {
    this.task("favorites", { id }, this.choices(id));
  }
  beginApps(id, nested = false) {
    this.task("apps", { id, nested }, nested ? this.top.work : this.choices(id));
  }
  beginChannels(id, nested = false) {
    this.task("channels", { id, nested }, nested ? this.top.work : this.choices(id));
  }
  applyChoices(f) {
    for (const app of f.work.apps) {
      const players = avAppPlayers(f.work, this.db, app);
      if (!avAppPlayer(f.work, players, app, this.db) && players.length)
        return this.go("appPlayer", { id: f.id, app });
    }
    if (f.nested) {
      this.frames.at(-2).work = avCopy(f.work);
      return this.pop();
    }
    if (!this.backstage) this.link(f.id, f.work);
    this.finish();
  }
  appChoices(s) {
    const rows = new Map();
    for (const id of this.playerChoices(s.id))
      for (const app of this.db[id]?.apps || []) rows.set(app.id, app.name);
    return rows;
  }
  favoriteRows(f, key, options, extra) {
    const c = this.c,
      selected = f.work[key],
      list = avUnique([...selected, ...options.keys()]);
    if (!list.length) return "<p>No choices yet.</p>";
    const reorder = (from, to) => {
      if (from < 0 || to < 0 || to >= selected.length || from === to) return;
      this.capture();
      slot(selected, from, to);
      this.render();
    };
    (this.moves ||= {})[key] = reorder;
    return (
      '<div class="eq-items" data-order="' +
      key +
      '">' +
      list
        .map((item, i) => {
          const chosen = selected.includes(item),
            title = options.get(item) || item;
          const toggle = () => {
            if (chosen) {
              selected.splice(selected.indexOf(item), 1);
              if (key === "channels") f.work.pins = f.work.pins.filter((k) => k !== item);
            } else selected.push(item);
            this.capture();
            this.render();
          };
          const drag = chosen
            ? c.btn(
                "⠿",
                () => {
                  const a = actions(c);
                  sheet(
                    c,
                    "Move " + title,
                    "",
                    a("Move Up", () => reorder(i, i - 1), "soft", i ? "" : "disabled") +
                      a(
                        "Move Down",
                        () => reorder(i, i + 1),
                        "soft",
                        i + 1 < selected.length ? "" : "disabled",
                      ),
                  );
                },
                "cs-mini eq-handle",
                false,
                "Move " + title,
              )
            : "";
          const star = c
            .btn(
              renderIcon("star", 19),
              toggle,
              "cs-mini eq-star" + (chosen ? " selected" : ""),
              false,
              (chosen ? "Remove " : "Add ") + title + (chosen ? " from" : " to") + " favorites",
            )
            .replace("<button ", '<button aria-pressed="' + chosen + '" ');
          let subtitle = "",
            open = toggle;
          if (key === "apps") {
            const ids = avAppPlayers(f.work, this.db, item),
              resolved = avAppPlayer(f.work, ids, item, this.db);
            subtitle = resolved
              ? avJoin(this.name(resolved), !this.available(resolved) && "Unavailable")
              : "Needs Setup";
            open = () => this.go("appPlayer", { id: f.id, app: item, title });
          } else if (key === "channels") {
            subtitle = "Channel " + item;
            open = () =>
              this.editChannel(
                f.id,
                this.db[f.id].channels?.find((x) => x.number === item) || { number: item, name: title },
              );
          }
          const row = c.btn(
            "<span><b>" + avText(title) + "</b><small>" + avText(subtitle) + "</small></span>",
            open,
            "eq-name",
          );
          const add = extra ? extra(item, chosen) : "";
          return (
            '<div class="eq-favorite" data-find="' +
            avText(title + " " + item) +
            '" data-position="' +
            i +
            '">' +
            drag +
            row +
            add +
            star +
            "</div>"
          );
        })
        .join("") +
      "</div>"
    );
  }
  bindDrag(area) {
    for (const handle of area.querySelectorAll(".eq-handle")) {
      const row = handle.parentElement,
        group = row.parentElement;
      const reorder = this.moves[group.dataset.order],
        from = +row.dataset.position;
      handle.onkeydown = (ev) => {
        if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
        ev.preventDefault();
        reorder(from, from + (ev.key === "ArrowUp" ? -1 : 1));
      };
      handle.onpointerdown = (ev) => {
        if (ev.button || this.c.busy) return;
        const start = ev.clientY,
          scroll = area.scrollTop;
        let dest = from,
          y = start,
          dragging = false,
          frame;
        const rows = [...group.children].filter((x) => !x.hidden && x.querySelector(".eq-handle"));
        const move = () => {
          const bounds = area.getBoundingClientRect();
          if (y < bounds.top + 28) area.scrollTop -= 6;
          if (y > bounds.bottom - 28) area.scrollTop += 6;
          row.style.transform = "translateY(" + (y - start + area.scrollTop - scroll) + "px)";
          dest = from;
          for (const other of rows) {
            if (other === row) continue;
            const n = +other.dataset.position,
              r = other.getBoundingClientRect(),
              mid = r.top + r.height / 2;
            if (n < from && y < mid) dest = Math.min(dest, n);
            if (n > from && y > mid) dest = Math.max(dest, n);
          }
          frame = requestAnimationFrame(move);
        };
        handle.setPointerCapture(ev.pointerId);
        handle.onpointermove = (e) => {
          y = e.clientY;
          if (!dragging && Math.abs(y - start) > 6) {
            dragging = true;
            row.classList.add("lift");
            move();
          }
        };
        const stop = (commit) => {
          cancelAnimationFrame(frame);
          handle.onpointermove =
            handle.onpointerup =
            handle.onpointercancel =
            handle.onlostpointercapture =
              null;
          row.classList.remove("lift");
          row.style.transform = "";
          this.c.cancelMove = null;
          if (dragging) {
            const consume = (e) => e.stopPropagation();
            handle.addEventListener("click", consume, { once: true });
            setTimeout(() => handle.removeEventListener("click", consume), 400);
            if (commit) reorder(from, dest);
          }
        };
        handle.onpointerup = () => stop(true);
        this.c.cancelMove = handle.onlostpointercapture = handle.onpointercancel = () => stop(false);
      };
    }
  }
  channelChoices(id) {
    return new Map((this.db[id]?.channels || []).map((x) => [x.number, x.name]));
  }
  favorites(f) {
    const { id, work: w } = f,
      c = this.c;
    this.page(
      "Favorites",
      this.system(id)?.name || this.name(id),
      "Star the apps and channels you want at your fingertips. Drag favorites into order.",
      id,
    );
    let html = "";
    if (this.playerChoices(id).length || w.apps.length)
      html +=
        c.heading("Streaming Apps") +
        this.favoriteRows(f, "apps", this.appChoices(w)) +
        this.linkButton("Streaming Apps", () => this.beginApps(id, true));
    if (w.live)
      html +=
        c.heading("Live TV") +
        this.favoriteRows(f, "channels", this.channelChoices(id)) +
        this.linkButton("Live TV", () => this.beginChannels(id, true));
    if (avAudio(this.db[id]) && (this.ports(id).length || w.music.length))
      html +=
        c.heading("Music Sources") +
        this.favoriteRows(f, "music", new Map(this.ports(id).map((k) => [k, k])));
    this.mount(
      html,
      this.linkButton("Set Up Later", () => this.finish()) +
        this.acceptButton("Apply Favorites", () => this.applyChoices(f)),
    );
  }
  apps(f) {
    const { id, work: w } = f,
      players = this.playerChoices(id);
    this.page(
      "Streaming Apps",
      this.name(id),
      "Star an app to add it. Drag to reorder, or select its name to choose where it opens.",
      id,
    );
    let html = "";
    if (players.length > 1 || w.preferred)
      html += this.row(
        "Preferred Streaming Device",
        w.preferred
          ? avJoin(this.name(w.preferred), !players.includes(w.preferred) && "Needs Setup")
          : "Automatic",
        () => this.go("preferred", { id }),
        "remote",
      );
    html +=
      this.c.heading("Your Apps") +
      this.c.search("Find an app") +
      this.favoriteRows(f, "apps", this.appChoices(w)) +
      (players.length
        ? this.linkButton("+ Add Apps", () => this.go("appsFor", { id }))
        : "<p>Connect a player or enable Built-in TV Apps to add apps.</p>");
    this.mount(
      html,
      this.acceptButton("Apply Apps", () => this.applyChoices(f)),
    );
  }
  preferred({ id }) {
    const w = this.frames.at(-2).work;
    this.page(
      "Streaming Apps",
      "Preferred Streaming Device",
      "Apps with an individual preference keep their own player.",
      id,
    );
    const select = (k) => {
      w.preferred = k;
      this.pop();
    };
    this.mount(
      this.row(
        "Automatic",
        "Ask when several players qualify.",
        () => select(""),
        "apps",
        "",
        !w.preferred,
      ) +
        this.playerChoices(id)
          .map((k) => this.deviceRow(k, () => select(k), "", "", k === w.preferred))
          .join(""),
    );
  }
  appPlayer({ id, app, title }) {
    const w = this.frames.at(-2).work,
      ids = avAppPlayers(w, this.db, app);
    const automatic = avAppPlayer({ ...w, overrides: {} }, ids, app, this.db);
    this.page(
      "Streaming Apps",
      "Open " + (title || this.appChoices(w).get(app) || app) + " With",
      "This choice applies to this scene.",
      id,
    );
    const choose = (k) => {
      if (k) w.overrides[app] = k;
      else delete w.overrides[app];
      this.pop();
    };
    this.mount(
      this.row(
        "Automatic",
        automatic ? this.name(automatic) : "Choose a player to resolve this shortcut.",
        () => choose(""),
        "apps",
        "",
        !w.overrides[app],
      ) +
        ids
          .map((k) =>
            this.deviceRow(
              k,
              () => choose(k),
              k === id ? "Built-in TV Apps" : "",
              "",
              w.overrides[app] === k,
            ),
          )
          .join(""),
    );
  }
  appsFor({ id }) {
    const choices = this.playerChoices(id);
    if (choices.length === 1) return this.go("catalog", { id, target: choices[0] }, true);
    this.page("Streaming Apps", "Add Apps", "Choose the player that opens the app.", id);
    this.mount(
      choices.map((k) => this.deviceRow(k, () => this.go("catalog", { id, target: k }, true))).join(""),
    );
  }
  async refreshList(id, field) {
    await this.refresh();
    if (!this.c.current()) return;
    const item = this.db[id],
      incoming = this.entry(id)[field];
    if (!incoming?.length)
      throw Error("No new information was reported. Your existing choices are safe.");
    const { result, conflicts } = avMergeInventory(
      item[field],
      incoming,
      field === "apps" ? "id" : "number",
    );
    if (!avSame(result, item[field])) this.change(id, { ...item, [field]: result });
    this.render();
    if (conflicts.length)
      throw Error("Review these changed entries before replacing them: " + conflicts.join(", "));
  }
  catalog({ id, target }) {
    const c = this.c,
      e = this.entry(target),
      installed = this.db[target].apps || [];
    this.page(
      "Add Apps",
      this.name(target),
      "Only add apps installed on this device. A catalog suggestion does not confirm installation.",
      target,
    );
    let html =
      this.linkButton("Refresh Apps", () => this.refreshList(target, "apps")) + c.search("Search apps");
    const row = (name, hint, init) =>
      '<div data-find="' +
      avText(name) +
      '">' +
      this.row(name, hint, () => this.task("manualApp", { id, target }, init), "apps") +
      "</div>";
    if (installed.length)
      html +=
        c.heading("On this device") +
        installed.map((a) => row(a.name, "Review launch method", a)).join("");
    const found = this.state(target)?.attributes;
    if (
      found?.app_id &&
      found?.app_name &&
      typeof found.app_id === "string" &&
      typeof found.app_name === "string"
    )
      html +=
        c.heading("Currently playing") +
        row(found.app_name, "Observed on this device", {
          name: found.app_name,
          value: found.app_id,
          method: e.platform === "androidtv_remote" ? "activity" : "play_media",
        });
    const groups = new Map();
    for (const [name, android, apple] of streamingSuggestions) {
      if (installed.some((a) => a.id === avAppId(name))) continue;
      const key = avCategory(name);
      if (!groups.has(key)) groups.set(key, []);
      const google = /androidtv/.test(e.platform),
        source = e.platform === "apple_tv";
      const value = google ? android || "" : source ? apple || name : "";
      groups.get(key).push(
        row(name, "Catalog suggestion", {
          name,
          value,
          method: google ? "activity" : source ? "source" : "play_media",
        }),
      );
    }
    html +=
      c.heading("Curated Catalog") +
      [...groups]
        .map(
          ([k, rows]) =>
            '<details class="eq-other" data-section><summary>' +
            k +
            "</summary>" +
            rows.join("") +
            "</details>",
        )
        .join("") +
      this.linkButton("+ Add Manually", () =>
        this.task("manualApp", { id, target }, { name: "", method: "play_media", value: "" }),
      );
    this.mount(
      html,
      this.primary("Done", () => this.pop()),
    );
  }
  methods(w, methods) {
    const c = this.c;
    let html = '<details class="eq-other" open><summary>Advanced</summary>';
    for (const [key, label] of Object.entries(methods))
      html += this.row(
        label,
        "",
        () => {
          w.method = key;
          w.value = "";
          this.render();
        },
        "layers",
        "",
        key === w.method,
      );
    if (w.method === "script") {
      html += this.groups(this.ids("script"), (k) =>
        this.deviceRow(
          k,
          () => {
            w.value = k;
            this.render();
          },
          "",
          "",
          k === w.value,
        ),
      );
    } else if (!["channel", "keys"].includes(w.method)) {
      html += c.input(
        methods[w.method] || "Launch identifier",
        w.value,
        (v) => {
          w.value = v.trim();
          this.remember();
        },
        512,
      );
    }
    return html + "</details>";
  }
  manualApp({ id, target, work: w }) {
    const c = this.c;
    this.page(
      "Add Apps",
      this.name(target),
      "Confirm that the app is installed and check how it opens.",
      target,
    );
    const save = (test) => {
      if (!w.value || !w.name?.trim()) throw Error("Enter an app name and choose a launch method.");
      const app = { ...w, id: w.id || avAppId(w.name) };
      if (!app.id) throw Error("Choose a name with a letter or number.");
      return this.addShortcut(id, target, "apps", app, test);
    };
    this.mount(
      c.input(
        "App name",
        w.name,
        (v) => {
          w.name = v.trim();
          this.remember();
        },
        120,
      ) +
        this.methods(w, {
          source: "Reported app name",
          play_media: "Application ID",
          activity: "Android activity",
          deep_link: "Deep link",
          script: "Home Assistant script",
        }) +
        (!this.backstage ? this.linkButton("Test Launch", () => save(true)) : ""),
      this.acceptButton("Confirm App", () => save(false)),
    );
  }
  addShortcut(id, target, field, item, test) {
    const key = field === "apps" ? "id" : "number",
      value = item[key],
      isApp = field === "apps";
    const current = this.db[target];
    const row = {
      ...current,
      [field]: [...(current[field] || []).filter((x) => x[key] !== value), item],
    };
    const parent = [...this.frames]
      .reverse()
      .find((f) => ["favorites", "apps", "channels"].includes(f.view));
    if (test) {
      const local = avCopy(this.sceneSetup),
        s = local.systems.find((x) => x.id === id);
      s[field] = avUnique([...(s[field] || []), value]);
      if (isApp) (s.overrides ||= {})[value] = target;
      return this.trial(id, isApp ? "app" : "channel", value, target, {
        db: { ...this.db, [target]: row },
        sceneSetup: local,
      });
    }
    this.change(target, row);
    if (parent && !this.backstage) {
      parent.work[field] = avUnique([...parent.work[field], value]);
      if (isApp) parent.work.overrides[value] = target;
    }
    this.frames.pop();
    if (this.top?.view === "catalog") this.frames.pop();
    this.render();
  }
  editChannel(id, item) {
    this.task("manualChannel", { id }, { method: "channel", number: "", name: "", ...item });
  }
  channels(f) {
    const c = this.c,
      { id, work: w } = f,
      g = this.db[id],
      e = this.entry(id);
    this.page(
      "Live TV",
      this.name(id),
      "Use the built-in tuner. Choose channels and pin favorites beside your apps.",
      id,
    );
    const extra = (number, chosen) => {
      if (!chosen || this.backstage) return "";
      const pinned = w.pins.includes(number);
      return c.btn(
        renderIcon("mdi:pin", 17),
        () => {
          if (pinned) w.pins.splice(w.pins.indexOf(number), 1);
          else w.pins.push(number);
          this.capture();
          this.render();
        },
        "cs-mini" + (pinned ? " chosen" : ""),
        false,
        (pinned ? "Unpin " : "Pin ") + number,
      );
    };
    let html = c.heading("Add Channels") + c.search("Find a channel or station");
    if (this.backstage)
      html += (g.channels || [])
        .map(
          (ch) =>
            '<div data-find="' +
            avText(ch.name + " " + ch.number) +
            '">' +
            this.row(ch.name, ch.number, () => this.editChannel(id, ch), "tv") +
            "</div>",
        )
        .join("");
    else html += this.favoriteRows(f, "channels", this.channelChoices(id), extra);
    html += this.linkButton("Refresh Channels", () => this.refreshList(id, "channels"));
    if (e.channel)
      html += this.linkButton("Add Current Channel", () => this.editChannel(id, { number: e.channel }));
    html += this.linkButton("+ Add Manually", () => this.editChannel(id));
    if (!this.backstage) {
      html +=
        '<details class="eq-other"><summary>Channel Settings</summary>' +
        this.row(
          "Last Watched",
          "Start where you left off.",
          () => {
            delete w.startChannel;
            this.render();
          },
          "tv",
          "",
          !w.startChannel,
        ) +
        [...this.channelChoices(id)]
          .map(([k, name]) =>
            this.row(
              name,
              "Start on " + k,
              () => {
                w.startChannel = k;
                this.render();
              },
              "tv",
              "",
              w.startChannel === k,
            ),
          )
          .join("") +
        this.toggle(
          "Favorites only",
          "Use your chosen order for Channel Up and Down.",
          w.favoritesOnly,
          () => {
            w.favoritesOnly = !w.favoritesOnly;
            this.render();
          },
        ) +
        "</details>";
    }
    this.mount(
      html,
      this.acceptButton(this.backstage ? "Done" : "Apply Channels", () => this.applyChoices(f)),
    );
  }
  manualChannel({ id, work: w }) {
    const c = this.c;
    this.page(
      "Live TV",
      this.name(id),
      "Keep digital subchannels separate. Enter the complete number as shown on your television.",
      id,
    );
    const submit = (test) => {
      if (!/^\d{1,4}([.-]\d{1,3})?$/.test(w.number)) throw Error("Enter the complete channel number.");
      const item = { ...w, name: w.name || w.number };
      if (["channel", "keys"].includes(w.method)) {
        if (/[.-]/.test(w.number) && (this.entry(id).platform === "samsungtv" || w.method === "keys"))
          throw Error("Use a confirmed tuner source or a script for a digital subchannel.");
        item.value = w.number;
      }
      if (!item.value) throw Error("Choose a supported tuning method.");
      if (!item.logo) delete item.logo;
      return this.addShortcut(id, id, "channels", item, test);
    };
    this.mount(
      c.input(
        "Channel number",
        w.number,
        (v) => {
          w.number = v.trim();
          this.remember();
        },
        8,
      ) +
        c.input(
          "Station name",
          w.name,
          (v) => {
            w.name = v.trim();
            this.remember();
          },
          120,
        ) +
        c.input(
          "Private logo filename (optional)",
          w.logo,
          (v) => {
            w.logo = v.trim();
            this.remember();
          },
          80,
        ) +
        this.methods(w, {
          channel: "Direct tuning",
          keys: "Remote digits",
          source: "Reported source",
          script: "Home Assistant script",
        }) +
        (!this.backstage ? this.linkButton("Test Channel", () => submit(true)) : ""),
      this.acceptButton("Save to Lineup", () => submit(false)),
    );
  }
}
