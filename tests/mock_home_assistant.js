/** Offline simulator only. It cannot make calls to Home Assistant. */
const ui = document.querySelector("ensemble-card"),
  { d, states } = fixture,
  historyRows = [],
  lightStrokes = new Map(),
  saved = {};
// HA normally supplies this element. An offline fixture can bundle just the
// icon paths it uses, with no fetches and no changes to the installed card.
if (fixture.iconPaths && !customElements.get("ha-icon")) {
  customElements.define(
    "ha-icon",
    class extends HTMLElement {
      // Draw only the icon paths included in the public sample. The SVG namespace tells the
      // browser that these elements are vector graphics.
      connectedCallback() {
        const d = fixture.iconPaths[this.getAttribute("icon")];
        if (typeof d !== "string" || this.shadowRoot) return;
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        const path = document.createElementNS(ns, "path");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "currentColor");
        path.setAttribute("d", d);
        svg.append(path);
        this.attachShadow({ mode: "open" }).append(svg);
      }
    },
  );
}

// Update one fictional entity in memory. The surrounding object still has the other attributes
// the real card expects.
const item = (k, val) => {
  states[k] = { ...states[k], state: val };
};
// A simulated lamp accepts a percentage, a native turn-on request or a preset that can leave its
// level unchanged.
const light = (k, n) => {
  if (n === "native") {
    item(k, "on");
    if (states[k].attributes.brightness === 0) delete states[k].attributes.brightness;
    return;
  }
  if (n === null || n === undefined) return;
  // A preset's full-on command must not invent a brightness attribute on a
  // switch-backed light. Otherwise the next render will offer a slider.
  const modes = states[k]?.attributes?.supported_color_modes;
  if (d.devices[k]?.on_off_only || (modes?.length === 1 && modes[0] === "onoff")) {
    if (n !== 0 && n !== 100) throw Error("This device is on/off only");
    item(k, n ? "on" : "off");
    return;
  }
  if (n < 0) {
    if (states[k]?.state !== "on") return;
    n = Math.min(-n, Math.round((states[k].attributes.brightness || 255) / 2.55));
  }
  item(k, n ? "on" : "off");
  // Keep simulated hardware memory across a plain off/on cycle.
  if (n) states[k].attributes = { ...states[k].attributes, brightness: Math.round(n * 2.55) };
};
const activeJobs = {},
  sampleShows = {
    youtube: "The Living Ocean",
    netflix: "Our Planet",
    disney: "Planet Earth",
    prime: "In the Wild",
    appletv: "Earth at Night",
  };
// Optional offline hardware scenario. A step-only device cannot supply a percentage.
if (location.hash === "#steps") {
  const target = d.pages[d.home].av?.audio?.entity;
  if (states[target]) {
    const x = states[target].attributes;
    x.supported_features = 1032;
    delete x.volume_level;
  }
}
if (location.hash === "#idle") {
  const a = d.pages[d.home].av;
  item(a.tv, "off");
  item(a.apple, "off");
  for (const id of Object.keys(d.pages[d.home].lighting))
    if (id !== "light.demo_arch") light(id, 0);
}
// Relative preview times remain useful after the HTML has been downloaded.
if (fixture.demo_environment || fixture.demo_activity) {
  const stamp = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
  if (fixture.demo_environment) states[d.weather].attributes.observation_time = stamp(5);
  const windowId = d.pages.security.groups.windows.find((id) => states[id]?.state === "on");
  if (windowId) {
    d.events ??= {};
    d.events[windowId] = { time: stamp(8), state: "on" };
  }
}
// The sample keeps the feed and recovered start times separate. A quiet
// room can have a verified duration without an event in the past two days.
// Create example transitions relative to the time the demo opens, so the timeline still has
// recent events next week.
function demoActivity() {
  const { windows, occupancy, garage, doors, water, smoke } = d.pages.security.groups;
  const now = Date.parse(d.events[windows[0]].time) + 8 * 60000;
  const stamp = (minutes) => new Date(now - minutes * 60000).toISOString();
  const rows = [];
  const latest = {};
  const contributors = {};
  function event(id, state, minutes) {
    const row = { id, state, time: stamp(minutes) };
    if (minutes < 2880) rows.push(row);
    if (!latest[id] || row.time > latest[id].time) latest[id] = row;
  }
  // Keep the two window openings on the same local day even around midnight.
  const at = new Date(now - 8 * 60000);
  const gap = at.getHours() === 0 && at.getMinutes() < 2 ? 0 : 2;
  event(windows[2], "off", 4);
  event(windows[0], "on", 8);
  event(windows[2], "on", 8 + gap);
  event(occupancy[0], "off", 21);
  event(doors[0], "off", 26);
  event(doors[0], "on", 27);
  event(occupancy[0], "on", 29);
  event(occupancy[1], "off", 48);
  event(occupancy[1], "on", 70);
  event(garage[0], "off", 92);
  event(garage[0], "on", 96);
  event(water[0], "off", 134);
  event(water[0], "on", 142);
  event(smoke[1], "off", 314);
  event(smoke[1], "on", 318);
  event(occupancy[3], "off", 1510);
  event(occupancy[3], "on", 1538);
  event(doors[1], "off", 2220);
  event(occupancy[2], "off", 4716);
  for (const id of occupancy)
    contributors[id] = d.pages.security.contributors[id].map((_, i) => ({
      state: "off",
      time: i ? stamp(5702) : latest[id].time,
    }));
  return { rows, latest, contributors, revision: d.revision };
}
// The card expects the same methods HA normally supplies. These replacements answer from this
// file so the demo works offline.
const mock = {
  config: {
    unit_system: { temperature: "°F" },
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  },
  connection: {
    // A real subscription returns a function for stopping future notifications. The demo has no
    // connection to close.
    async subscribeMessage(fn) {
      return () => {};
    },
  },
  user: { is_admin: true, id: "preview" },
  states,
  // This practice edit only changes the sample forecast settings.
  practiceWeather(weather, weatherLocation) {
    if (weather && d.weatherChoices && !Object.hasOwn(d.weatherChoices, weather))
      throw Error("Unknown station");
    d.watch = d.watch.filter((id) => id !== d.weather && id !== weather);
    if (weather) d.watch.push(weather);
    d.weather = weather;
    d.weatherLocation = weatherLocation;
    d.weatherArea = d.weatherChoices?.[weather] || "";
  },
  // Decode a bundled image into the same kind of response the card receives from the
  // authenticated image route.
  async fetchWithAuth(url) {
    let bytes = Uint8Array.from(atob(pictures[url.split("/").pop()]), (s) => s.charCodeAt(0));
    return new Response(new Blob([bytes], { type: "image/webp" }));
  },
  // Answer snapshot, forecast and history requests with sample values selected by the message
  // type.
  async callWS(msg) {
    if (msg.type === "ensemble/activity") {
      if (fixture.demo_activity) return demoActivity();
      const sec = d.pages.security;
      const rows = Object.values(sec.groups).flatMap((ids, index) =>
        ids.length
          ? ["on", "off"].map((state, j) => ({
              id: ids[0],
              state,
              time: new Date(Date.now() - (index * 5 + 3 - j) * 600000).toISOString(),
            }))
          : [],
      );
      return { rows };
    }
    if (msg.type === "ensemble/history") return historyRows;
    if (["history/history_during_period", "recorder/statistics_during_period"].includes(msg.type)) {
      const count =
        msg.period === "day"
          ? 90
          : Math.round(
              ((msg.end_time ? Date.parse(msg.end_time) : Date.now()) -
                Date.parse(msg.start_time)) /
                3600000,
            );
      return Object.fromEntries(
        (msg.statistic_ids || msg.entity_ids).map((id) => [
          id,
          Array.from({ length: count }, (_, i) => {
            const t = +new Date(msg.start_time) + i * (msg.period === "day" ? 86400000 : 3600000);
            const n = Number(states[id]?.attributes?.current_temperature ?? states[id]?.state);
            if (!Number.isFinite(n)) return {};
            const phase =
              Array.from(id).reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 101, 0) / 16;
            const h = t / 3600000;
            const scale = Math.max(0.1, Math.abs(n) * 0.05);
            const value = Math.max(
              n >= 0 ? 0 : -Infinity,
              n +
                scale *
                  (Math.sin(h * 0.26 + phase) * 0.63 +
                    Math.cos(h * 0.059 + phase) * 0.37 +
                    Math.sin(h * 0.55 + phase) * 0.11),
            );
            return {
              start: t,
              mean: value,
              min: value - scale * 0.15,
              max: value + scale * 0.21,
              lu: t / 1000,
              a: { current_temperature: value },
            };
          }),
        ]),
      );
    }
    if (msg.type === "call_service") {
      const hourly = msg.service_data.type === "hourly";
      const station = msg.target?.entity_id || d.weather;
      const offset = Number(states[station]?.attributes.temperature ?? 57) - 57;
      const now = new Date();
      if (hourly) now.setMinutes(0, 0, 0);
      else now.setHours(12, 0, 0, 0);
      const rows = Array.from({ length: hourly ? 24 : 7 }, (_, i) => {
        const when = new Date(now);
        if (hourly) when.setTime(+now + (i + 1) * 3600000);
        else when.setDate(now.getDate() + i);
        const hour = when.getHours();
        return {
          datetime: when.toISOString(),
          temperature:
            offset +
            (hourly
              ? [
                  57, 58, 59, 61, 61, 60, 58, 57, 55, 53, 52, 51, 49, 48, 47, 46, 45, 44, 44, 45,
                  47, 48, 50, 52,
                ][i]
              : [61, 54, 51, 48, 52, 56, 53][i]),
          humidity: 50 + ((i * 7) % 24),
          wind_speed: 6 + (i % 5),
          wind_bearing: 220 + i,
          templow: offset + [42, 44, 36, 32, 35, 39, 38][i],
          precipitation_probability: hourly
            ? [10, 15, 15, 10, 10, 15][i % 6]
            : [25, 70, 15, 0, 20, 55, 10][i],
          condition: hourly
            ? hour < 7 || hour >= 18
              ? "clear-night"
              : ["cloudy", "partlycloudy", "sunny"][Math.floor(hour / 3) % 3]
            : ["cloudy", "rainy", "partlycloudy", "sunny", "cloudy", "rainy", "partlycloudy"][i],
        };
      });
      return { response: { [station]: { forecast: rows } } };
    }
    // The preview simulates the backend whenever a player goes to sleep.
    const result = structuredClone(d);
    for (const page of Object.values(result.pages)) {
      const a = page.av;
      if (!a || a.adapter !== "player" || a.wakePlayers) continue;
      const available = (key) =>
        !["off", "standby", "unknown", "unavailable"].includes(states[a[key]]?.state);
      a.ready = a.ready.filter((key) =>
        available({ cast: "google", airplay: "apple" }[key] || key),
      );
      for (const id in a.destinations) a.destinations[id] = a.destinations[id].filter(available);
    }
    return result;
  },
  // Apply a simulated action to the in-memory devices. Reloading the page restores their
  // starting values.
  async callService(domain, action, data) {
    const { room, operation, device, level, activity, via } = data,
      scene = d.pages[room],
      a = scene?.av;
    // Only opted-in offline scenarios simulate selection of a TV search field.
    const field = (on) => {
      if (fixture.simulateKeyboard && a?.appleKeyboardFocus)
        item(a.appleKeyboardFocus, on ? "on" : "off");
    };
    if (action === "favorite") {
      const channel = (n) => n.split(/[.-]/).map(Number).join("-");
      a.favorites = (a.favorites || []).filter((x) => channel(x.number) !== channel(data.number));
      if (data.command === "save")
        a.favorites.push({ name: data.name || data.number, number: data.number });
    } else if (action === "assign_labels") {
      d.review[room].forEach((x) => {
        if (data.entities.includes(x.id)) x.status = "Assigned";
      });
    } else if (action === "audio") {
      if (!a.audio) throw Error("No audio endpoint");
      const x = states[a.audio.entity].attributes;
      // A slider uses 0 to 100. Home Assistant reports its volume as a fraction from 0 to 1.
      if (data.command === "set") x.volume_level = data.level / 100;
      if (data.command === "mute") x.is_volume_muted = !x.is_volume_muted;
      if (data.command === "up" || data.command === "down") {
        const steps = (data.command === "up" ? 1 : -1) * (data.steps ?? 1);
        if (Number.isFinite(x.volume_level))
          x.volume_level = Math.min(1, Math.max(0, x.volume_level + steps * 0.02));
        else ui.say("Volume " + volumeStepText(steps) + " · Preview");
      }
    } else if (action === "set_lighting") {
      if (device) {
        if (operation === "device") {
          const x = Object.values(d.pages).find((p) => p.lighting?.[device])?.lighting[device];
          light(
            device,
            d.discovery && x && level ? Math.max(x.min, Math.min(level, x.max)) : level,
          );
        } else if (d.devices[device]?.kind === "light")
          light(device, states[device].state === "on" ? 0 : "native");
        else item(device, states[device].state === "on" ? "off" : "on");
        for (const [k, p] of Object.entries(d.pages))
          if (p.lighting?.[device]) {
            delete d.moods[k];
            delete saved[k];
          }
      } else {
        const ids = Object.keys(scene.lighting).filter(
          (x) => !data.zone || scene.lighting[x].zone === data.zone,
        );
        const off =
          operation === "off" ||
          (operation === "toggle" && ids.some((x) => states[x].state === "on"));
        const preset = scene.presets.includes(operation);
        if (preset && d.moods[room] === operation) {
          Object.assign(states, saved[room]);
          delete saved[room];
          delete d.moods[room];
        } else {
          if (preset) {
            saved[room] ??= structuredClone(Object.fromEntries(ids.map((x) => [x, states[x]])));
            d.moods[room] = operation;
          } else {
            delete d.moods[room];
            delete saved[room];
          }
          let from = Object.fromEntries(ids.map((id) => [id, ui.level(id)]));
          // Keep the starting levels for one whole drag. Calculating each move from the
          // previous move would accumulate rounding errors.
          if (operation === "dim" && data.dim_session) {
            if (data.dim_step === 0) {
              lightStrokes.clear();
              if (!Object.values(from).some(Boolean)) {
                for (const id of ids) {
                  const x = scene.lighting[id];
                  if (x.dim && (x.starter === "native" || x.starter > 0)) from[id] = 100;
                }
              }
              lightStrokes.set(data.dim_session, from);
            }
            from = lightStrokes.get(data.dim_session);
            if (!from) throw Error("Adjustment superseded");
            if (data.final) lightStrokes.delete(data.dim_session);
          }
          const top = Math.max(
            0,
            ...ids.filter((id) => scene.lighting[id].dim).map((id) => from[id]),
          );
          for (const id of ids) {
            const x = scene.lighting[id];
            if (off) light(id, 0);
            else if (operation === "dim") {
              if (x.dim && !d.devices[id]?.on_off_only && from[id])
                light(
                  id,
                  Math.max(
                    d.discovery ? x.min : 1,
                    Math.min(d.discovery ? x.max : 100, Math.round((level * from[id]) / top)),
                  ),
                );
            } else {
              const n = x[preset ? operation : "starter"];
              light(
                id,
                d.discovery && n && Number.isFinite(n) ? Math.max(x.min, Math.min(x.max, n)) : n,
              );
            }
          }
        }
      }
    } else if (action === "start_activity") {
      const job = (activeJobs[room] = Symbol()),
        current = ui.media(room).dest;
      const options = d.catalog[activity] ? ui.players(room, activity) : [];
      const dest = d.catalog[activity]
        ? via && via !== "auto"
          ? via
          : options.includes(current)
            ? current
            : options[0]
        : activity === "cast"
          ? "google"
          : activity === "airplay"
            ? "apple"
            : activity;
      if (!dest || (d.catalog[activity] && !options.includes(dest))) throw Error("App unavailable");
      field(false);
      d.pending[room] = activity;
      await ui.sync();
      await new Promise((r) => setTimeout(r, 520));
      // While the simulated player was starting, a newer command may have taken its place.
      if (activeJobs[room] !== job) throw Error("Superseded");
      delete d.pending[room];
      if (a.tv && (a.ports?.[dest] || a.audio?.fallback)) item(a.tv, "on");
      if (a.tv && a.ports?.[dest])
        Object.assign(states[a.tv].attributes, {
          source: a.ports[dest],
          media_title: dest === "live" ? "Antenna" : "",
        });
      if (["apple", "google"].includes(dest)) {
        item(a[dest === "apple" ? "google" : "apple"], "off");
        item(a[dest], d.catalog[activity] ? "playing" : "idle");
        item(a.cast, "off");
        Object.assign(states[a[dest]].attributes, {
          app_id: dest === "google" ? d.catalog[activity]?.[2] : "",
          app_name: d.catalog[activity]?.[0] || "",
          source: d.catalog[activity]?.[1] || "",
          media_title: sampleShows[activity] || d.catalog[activity]?.[0] || "",
        });
      }
      a.launchId = data.launch_id;
      d.selected[room] = dest;
    } else if (action === "equipment") {
      if (!a.equipment?.includes(data.player)) throw Error("Check the selected device");
      if (data.command === "sleep") field(false);
      item(a[data.player], data.command === "sleep" ? "off" : data.player === "tv" ? "on" : "idle");
    } else if (action === "power_off") {
      field(false);
      delete a.launchId;
      delete activeJobs[room];
      delete d.pending[room];
      delete d.selected[room];
      for (const k of ["tv", "apple", "google", "cast"]) item(a[k], "off");
    } else if (action === "remote") {
      const player = a[data.player];
      // A remote key belongs to the selected player. Discard it if the input changed in the
      // meantime.
      if (ui.media(room).dest !== data.player) throw Error("Source changed");
      if (data.player === "apple" && ["back", "keyboard", "home"].includes(data.command))
        field(false);
      if (
        data.command === "ok" &&
        data.player === "apple" &&
        fixture.simulateKeyboard &&
        a.appleKeyboardFocus
      )
        field(true);
      else if (data.command === "channel")
        states[a.tv].attributes.media_title = "Channel " + data.number;
      else if (data.command === "play")
        item(player, states[player].state === "playing" ? "paused" : "playing");
      else if (data.command === "home") {
        item(player, "idle");
        Object.assign(states[player].attributes, {
          source: "",
          app_id: "",
          app_name: "",
          media_title: "",
        });
      } else
        ui.say(
          data.command === "keyboard"
            ? "Search sent · Preview"
            : "Preview · " + data.command.replaceAll("_", " "),
        );
    } else if (action === "reload") {
      d.revision = String(Date.now());
    }
    // The simulated states change on each live sample. As in production,
    // record the completed adjustment once in the user's execution history.
    if (action === "set_lighting" && data.final === false) return;
    historyRows.unshift({
      action,
      room: room || d.devices[device]?.area || "home",
      item: operation || activity || data.command || action,
      start: new Date().toISOString(),
      context: "Offline preview",
      outcome: "success",
      ms: 35,
      steps: [{ step: "Simulated " + action, expected: "", observed: "", ms: 35 }],
    });
    historyRows.length = Math.min(50, historyRows.length);
  },
};
// Use the real dashboard with the mock connection. The preview flag also keeps file and setup
// actions local.
ui.setConfig({ preview: true });
ui.hass = mock;
