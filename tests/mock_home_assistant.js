/** Offline simulator only. It cannot make calls to Home Assistant. */
const ui = document.querySelector("ensemble-card"),
  { d, states } = fixture,
  historyRows = [],
  saved = {};
const item = (k, val) => {
  states[k] = { ...states[k], state: val };
};
const light = (k, n) => {
  if (n === "native") return item(k, "on");
  if (n === null || n === undefined) return;
  if (d.devices[k]?.on_off_only) {
    if (n !== 0 && n !== 100) throw Error("This device is on/off only");
    item(k, n ? "on" : "off");
    return;
  }
  if (n < 0) {
    if (states[k]?.state !== "on") return;
    n = Math.min(-n, Math.round((states[k].attributes.brightness || 255) / 2.55));
  }
  item(k, n ? "on" : "off");
  states[k].attributes = { ...states[k].attributes, brightness: Math.round(n * 2.55) };
};
const activeJobs = {},
  sampleShows = {
    youtube: "The Living Ocean",
    netflix: "Our Planet",
    disney: "Planet Earth",
    prime: "In the Wild",
    appletv: "Earth at Night",
  };
if (location.hash === "#idle") {
  const a = d.pages[d.home].av;
  item(a.tv, "off");
  item(a.apple, "off");
  for (const id of Object.keys(d.pages[d.home].lighting))
    if (id !== "light.demo_arch") light(id, 0);
}
// Relative preview times remain useful after the HTML has been downloaded.
if (fixture.demo_environment) {
  const stamp = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
  states[d.weather].attributes.observation_time = stamp(5);
  const windowId = d.pages.security.groups.windows.find((id) => states[id]?.state === "on");
  if (windowId) {
    d.events ??= {};
    d.events[windowId] = { time: stamp(8), state: "on" };
  }
}
const mock = {
  config: {
    unit_system: { temperature: "°F" },
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  },
  connection: {
    async subscribeMessage(fn) {
      return () => {};
    },
  },
  user: { is_admin: true, id: "preview" },
  states,
  async fetchWithAuth(url) {
    let bytes = Uint8Array.from(atob(pictures[url.split("/").pop()]), (s) => s.charCodeAt(0));
    return new Response(new Blob([bytes], { type: "image/webp" }));
  },
  async callWS(msg) {
    if (msg.type === "ensemble/activity") {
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
        (msg.statistic_ids || msg.entity_ids).map((id, j) => [
          id,
          Array.from({ length: count }, (_, i) => {
            const t = +new Date(msg.start_time) + i * (msg.period === "day" ? 86400000 : 3600000);
            const n = Number(states[id]?.attributes?.current_temperature ?? states[id]?.state);
            if (!Number.isFinite(n)) return {};
            const value = n + Math.sin(i * 0.24 + j * 1.5) * 3 + Math.cos(i * 0.7);
            return {
              start: t,
              mean: value,
              min: value - 2,
              max: value + 3,
              lu: t / 1000,
              a: { current_temperature: value },
            };
          }),
        ]),
      );
    }
    if (msg.type === "call_service") {
      const hourly = msg.service_data.type === "hourly";
      const rows = Array.from({ length: hourly ? 24 : 7 }, (_, i) => ({
        datetime: new Date(Date.now() + i * (hourly ? 3600000 : 86400000)).toISOString(),
        temperature: hourly
          ? [
              57, 58, 59, 61, 61, 60, 58, 57, 55, 53, 52, 51, 49, 48, 47, 46, 45, 44, 44, 45, 47,
              48, 50, 52,
            ][i]
          : [61, 54, 51, 48, 52, 56, 53][i],
        templow: [42, 44, 36, 32, 35, 39, 38][i],
        precipitation_probability: hourly
          ? [10, 15, 15, 10, 10, 15][i % 6]
          : [25, 70, 15, 0, 20, 55, 10][i],
        condition: hourly
          ? i === 0
            ? "cloudy"
            : "clear-night"
          : ["cloudy", "rainy", "partlycloudy", "sunny", "cloudy", "rainy", "partlycloudy"][i],
      }));
      return { response: { [d.weather]: { forecast: rows } } };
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
  async callService(domain, action, data) {
    const { room, operation, device, level, activity, via } = data,
      scene = d.pages[room],
      a = scene?.av;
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
      if (data.command === "set") x.volume_level = data.level / 100;
      if (data.command === "mute") x.is_volume_muted = !x.is_volume_muted;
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
          const top = Math.max(
            ...ids.filter((id) => scene.lighting[id].dim).map((id) => ui.level(id)),
          );
          for (const id of ids) {
            const x = scene.lighting[id];
            if (off) light(id, 0);
            else if (operation === "dim") {
              if (x.dim && ui.level(id))
                light(
                  id,
                  Math.max(
                    d.discovery ? x.min : 1,
                    Math.min(d.discovery ? x.max : 100, Math.round((level * ui.level(id)) / top)),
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
      d.pending[room] = activity;
      await ui.sync();
      await new Promise((r) => setTimeout(r, 520));
      if (activeJobs[room] !== job) throw Error("Superseded");
      delete d.pending[room];
      if (a.ports) {
        item(a.tv, "on");
        states[a.tv].attributes = {
          source: a.ports[dest],
          media_title: dest === "live" ? "Antenna" : "",
        };
      }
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
      item(a[data.player], data.command === "sleep" ? "off" : data.player === "tv" ? "on" : "idle");
    } else if (action === "power_off") {
      delete a.launchId;
      delete activeJobs[room];
      delete d.pending[room];
      delete d.selected[room];
      for (const k of ["tv", "apple", "google", "cast"]) item(a[k], "off");
    } else if (action === "remote") {
      const player = a[data.player];
      if (ui.media(room).dest !== data.player) throw Error("Source changed");
      if (data.command === "channel")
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
ui.setConfig({ preview: true });
ui.hass = mock;
