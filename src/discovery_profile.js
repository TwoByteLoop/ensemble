/**
 * The private scan record lives in the current administrator's draft book.
 * Only the selection crosses into equipment setup. Catalog evidence is never
 * copied into a command or a scene. Entity IDs are addresses, not identities.
 */
const scanEntry = (id) => id.startsWith("media_player.");
const scanSame = (a, b) => !!a?.identity && a.identity === b?.identity && a.device === b.device;
const scanActive = (r) => !r.restored && ["on","playing","buffering","paused","idle"].includes(r.state);
const scanBrowse = (r) => scanActive(r) && !!(r.features & 131072);
const scanRole = (r) => r.role || (r.kind === "tv" ? "tv" : "unknown");
const scanGroup = (r) => {
  if (r.restored || r.state === "unknown") return "unknown";
  if (r.state === "unavailable" || r.reason === "Offline") return "unavailable";
  if (r.platform === "cast" && !["playing","paused","buffering","on"].includes(r.state)) return "cast";
  if (["off","standby"].includes(r.state)) return "off";
  if (["playing","paused","buffering","on"].includes(r.state)) return "on";
  return "unknown";
};

function freshDiscovery() {
  return {
    entries: {}, ignored: {}, read: false, passes: 0, duration: 0,
    prefs: { pick: [], ignore: [], extra: [], types: {}, pairs: [], separate: [], manual: [] },
  };
}

// Keep distinct source methods and supplied identifiers. The label is used
// only to enrich an item with no ID, never to transfer an ID across players.
function scanMergeItems(previous, incoming, time, channels = false) {
  const values = new Map(), labels = new Map();
  const key = (item) => channels && item.number ? "number:" + item.number :
    item.id != null && item.id !== "" ? "id:" + item.id : "label:" + item.name;
  const insert = (item) => {
    const label = item.name;
    if (!label) return;
    const k = key(item);
    const match = labels.get(label);
    const before = values.get(k) || (match && (k.startsWith("label:") ||
      match.startsWith("label:")) && values.get(match));
    const next = { ...before, ...item };
    if (before) {
      next.methods = avUnique([...(before.methods || []), before.origin, item.origin]);
      values.delete(key(before));
    }
    labels.set(label, key(next));
    values.set(key(next), next);
  };
  for (const item of previous || []) insert({ ...item, earlier: true });
  for (const item of incoming || []) insert({ ...item, at: time, earlier: false });
  // Prefer the latest data at the storage ceiling, even for partial results.
  const max = channels ? 1500 : 512;
  const result = [...values.values()];
  return result.length > max ? result.slice(-max) : result;
}
function scanMergeRow(raw, older, at) {
  const r = { ...raw, at };
  r.appsFound = scanMergeItems(older?.appsFound, raw.catalogApps, at);
  r.channelsFound = scanMergeItems(older?.channelsFound, raw.catalogChannels, at, true);
  delete r.catalogApps;
  delete r.catalogChannels;
  r.prior = [];
  for (const key of ["sources", "controls", "soundModes"]) {
    if (!r[key]?.length && older?.[key]?.length) {
      r[key] = older[key];
      r.prior.push(key);
    }
  }
  // Keep the last observation separate from the installed app inventory.
  if (!r.observedApp?.name && older?.observedApp?.name) {
    r.observedApp = older.observedApp;
    r.prior.push("observedApp");
  }
  for (const key of ["appCount", "channelCount"]) {
    if (!r[key] && older?.[key]) {
      r[key] = older[key];
      r.prior.push(key);
    }
  }
  if (r.restored) {
    r.appsFound.forEach((item) => item.earlier = true);
    r.channelsFound.forEach((item) => item.earlier = true);
  }
  r.outcomes = {};
  return r;
}
function scanBrowseItem(kind, title, item) {
  const ref = item.media_content_id;
  const row = { name: title, origin: "browse" };
  if (["string", "number"].includes(typeof ref) && displayLabel(String(ref))) row.id = String(ref);
  if (displayLabel(item.media_content_type)) row.type = item.media_content_type;
  if (kind === "channels") {
    // Digital subchannels such as 2.1 and 2.10 are strings throughout.
    const number = title.match(/^(\d{1,6}(?:[.-]\d{1,4})?)(?:\s|$)/)?.[1];
    if (number) {
      row.number = number;
      row.name = title.slice(number.length).trim().replace(/^·\s*/, "") || number;
    }
  }
  return row;
}
function scanListStatus(list) {
  if (list.status === "Read timed out") return "timeout";
  if (list.status === "Couldn’t read list") return "failed";
  if (list.partial) return "partial";
  if (list.values.size) return "read";
  return list.status ? "empty" : "unsupported";
}

function scanModelName(r) {
  const make = r.manufacturer || "", product = r.model || r.model_id || "";
  return (product.toLowerCase().startsWith(make.toLowerCase()) ? product : [make, product].filter(Boolean).join(" ")).trim();
}

// A common enclosure does not imply one selectable output. Endpoint numbers
// belong to this response only. Manual pairings use registry identities.
function scanGroups(entries, preferences) {
  const rows = Object.entries(entries).filter(([id]) => scanEntry(id));
  const parents = new Map(), physical = new Map();
  const identity = new Map(rows.map(([id, r]) => [r.identity, id]));
  const p = preferences;
  for (const [id, r] of rows) {
    const separate = p.separate.includes(r.identity);
    parents.set(id, separate ? id : r.endpoint ?? id);
    physical.set(id, r.physical == null ? null : separate ? id : r.physical);
  }
  for (const [a,b] of p.pairs) {
    const x = identity.get(a), y = identity.get(b);
    if (!x || !y) continue;
    for (const map of [parents, physical]) {
      const from = map.get(y), to = map.get(x);
      if (from != null && to != null)
        for (const [id, v] of map) if (v === from) map.set(id, to);
    }
  }
  const groups = new Map();
  for (const [id, r] of rows) {
    if (r.interfaceOnly && !p.separate.includes(r.identity) && !p.pairs.some((pair) => pair.includes(r.identity))) continue;
    const endpoint = parents.get(id);
    if (!groups.has(endpoint)) groups.set(endpoint, []);
    groups.get(endpoint).push(id);
  }
  // Native evidence takes priority over Cast, regardless of arrival order.
  const outputs = [...groups.values()].map((ids) => ids.sort((a,b) =>
    Number(entries[a].platform === "cast") - Number(entries[b].platform === "cast")));
  return { physical, outputs, parents, identity };
}

function scanPresentation(c, entry, id, prefs) {
  const r = entry;
  const state = r.restored ? "unknown" : r.state || "unknown";
  const sources = r.sources || [];
  const inputs = sources.filter((item) => item.kind !== "app").map((item) => item.name);
  const apps = r.appsFound || [], channels = r.channelsFound || [];
  const retained = !!r.restored || !!r.resumed || !!r.prior?.length || apps.some((x) => x.earlier) ||
    channels.some((x) => x.earlier);
  const name = r.name || "Unnamed equipment";
  const room = c.s.areas[r.area] || "Unassigned";
  const issues = [];
  for (const [kind, code] of Object.entries(r.outcomes || {})) {
    if (["failed","partial","timeout"].includes(code)) issues.push(kind);
  }
  const partial = issues.length > 0;
  const empty = Object.keys(r.outcomes || {}).filter((key) =>
    r.outcomes[key] === "empty" && !r[key + "Found"].length && !(key === "apps" && r.observedApp));
  const checked = !r.checking && empty.length ?
    "Home Assistant returned an empty " + (empty.length > 1 ? "app and channel list." :
      empty[0] === "apps" ? "app list." : "channel list.") : "";
  const missing = r.checking ? "Checking catalogs…" : partial ?
    "Couldn’t read all " + issues.join(" and ") + " for " + name + " in " + room + ". Select Scan Again to retry." : "";
  const activeInput = scanActive(r) && !r.prior?.includes("sources") &&
    inputs.filter((item) => item === r.source).length === 1 ? r.source : "";
  return {
    id, name, room, state, group: scanGroup(r), role: scanRole(r), type: prefs.types[r.identity],
    model: scanModelName(r), icon: r.icon, controls: r.controls || [],
    integrations: [r.integration || "Name unavailable"], remoteStatus: r.remoteStatus,
    remoteCount: r.remotes?.length || 0, availableCount: r.remoteStatus === "available" ? 1 : 0,
    sources, inputs, activeInput, apps, channels, appCount: Math.max(r.appCount || 0, apps.length),
    channelCount: Math.max(r.channelCount || 0, channels.length),
    observed: !apps.length && r.observedApp?.name || "", earlier: retained, partial,
    selected: prefs.pick.includes(r.identity), cast: r.platform === "cast",
    note: [missing, checked, r.role === "unknown" && "Check the device type in Choose Equipment."].filter(Boolean).join(" "),
  };
}
