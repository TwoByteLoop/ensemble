/**
 * Only this module constructs diagnostic file content. Build a new object
 * exclusively from finite categories, bounded numbers and file-local refs.
 * Never serialize a copy of the draft and try to redact fields afterwards.
 */
function discoveryBeta(card, response) {
  return !!card.d?.admin && !card.options?.preview && !card.options?.draftPreview &&
    /^0\.14\.0b[1-9]\d*$/.test(DASHBOARD_VERSION) && card.d.version === DASHBOARD_VERSION &&
    response?.version === DASHBOARD_VERSION && response.diagnostics === true;
}

function discoverySummary(card, result, profile) {
  if (!discoveryBeta(card, result) || !profile.read) throw Error("Diagnostic export is unavailable.");
  const code = (allowed, x) => typeof x === "string" && allowed.split(" ").includes(x) ? x : "unknown";
  const count = (x) => Number.isSafeInteger(x) && x >= 0 && x <= 99999 ? x : 0;
  const roles = "tv projector player receiver speaker soundbar audio smartDisplay console group service";
  const providers = "apple_tv braviatv cast androidtv androidtv_remote webostv samsungtv roku xbox kodi plex " +
    "sonos onkyo denonavr yamaha yamaha_musiccast pjlink philips_js directv psn playstation_network " +
    "squeezebox spotify heos bluesound dlna_dmr snapcast music_assistant universal emby jellyfin";
  const operations = "turn_on turn_off select_source play_media browse_media media_play media_pause media_stop " +
    "media_position media_title seek previous_track next_track clear_playlist grouping media_announce media_enqueue search_media media_previous_track media_next_track media_seek volume_set volume_mute volume_step volume_up volume_down " +
    "mute_volume select_sound_mode join unjoin group_members shuffle_set repeat_set play pause stop next previous " +
    "volume_level is_volume_muted source sound_mode app_id app_name media_channel source_list sound_mode_list";
  // Product families only. A model or manufacturer field can be free text.
  const models = ["Chromecast Audio", "Chromecast", "Apple TV 4K", "Apple TV HD", "Chromecast with Google TV",
    "Roku Ultra", "Roku Express", "Nest Audio", "Nest Hub", "HomePod mini", "HomePod", "Fire TV Stick"];
  const catalog = (r, field) => {
    const list = field === "apps" ? r.appsFound : r.channelsFound;
    const total = count(field === "apps" ? r.appCount : r.channelCount);
    const observed = field === "apps" && !!r.observedApp?.name;
    return {
      count: Math.max(total, count(list?.length)), named: count(list?.length),
      withId: count(list?.filter((item) => !!item.id).length),
      retained: count(list?.filter((item) => item.earlier).length),
      observedOnly: !!(observed && !list?.length && !total),
      outcome: code("failed timeout partial read unsupported empty count_only observed deferred",
        r.outcomes?.[field] || (list?.length ? "read" : total ? "count_only" : observed ? "observed" :
          r.features & 131072 ? "deferred" : "unsupported")),
    };
  };
  const {entries, prefs} = profile;
  const groups = scanGroups(entries, prefs);
  const refs = new Map();
  function ref(kind, key) {
    if (key == null || key === "") return null;
    if (!refs.has(kind)) refs.set(kind, new Map());
    const table = refs.get(kind);
    if (!table.has(key)) table.set(key, kind + " " + (table.size + 1));
    return table.get(key);
  }
  const rows = [];
  for (const [id, r] of Object.entries(entries)) {
    if (!scanEntry(id) || prefs.ignore.includes(r.identity)) continue;
    const inputs = {};
    for (const item of r.sources || []) {
      const kind = code("input app channel zone service destination", item.kind);
      inputs[kind] = count((inputs[kind] || 0) + 1);
    }
    const safeCodes = (values) => avUnique((values || []).map((v) => code(operations, v)));
    rows.push({
      room: ref("Room", r.area), assignedBy: code("entity device unassigned", r.areaSource),
      device: ref("Device", groups.physical.get(id)), output: groups.outputs.some((ids) => ids.includes(id)) ? ref("Output", groups.parents.get(id)) : null,
      integration: code(providers, r.platform), model: models.includes(r.model) ? r.model : "unknown",
      deviceClass: code("tv speaker receiver", r.kind), role: code(roles, r.role),
      evidence: code("class platform integration model capabilities device_class state standard", r.evidence),
      correction: prefs.types[r.identity] ? code(roles, prefs.types[r.identity]) : null,
      grouping: prefs.separate.includes(r.identity) ? "separate" :
        prefs.pairs.some((pair) => pair.includes(r.identity)) ? "manual" :
        groups.outputs.some((ids) => ids.length > 1 && ids.includes(id)) ? "matched" : "individual",
      available: !!r.available, power: scanGroup(r), retained: !!r.prior?.length || !!r.restored || !!r.resumed,
      controls: safeCodes(r.controls), feedback: safeCodes(r.feedback),
      remotes: count(r.remotes?.length), remoteState: code("available unavailable multiple", r.remoteStatus),
      sources: inputs, signalCount: count(r.signals?.length), soundModes: count(r.soundModes?.length),
      groupSize: count(r.members?.length), apps: catalog(r, "apps"), channels: catalog(r, "channels"),
    });
  }
  const hv = card.h.config?.version;
  const report = {
    schema: 1, ensemble: DASHBOARD_VERSION,
    homeAssistant: typeof hv === "string" && /^20\d\d\.\d{1,2}\.\d{1,2}(?:b\d{1,2})?$/.test(hv) ? hv : null,
    outcome: rows.some((r) => [r.apps, r.channels].some((x) => x.outcome === "timeout")) ? "timeout" :
      rows.some((r) => [r.apps, r.channels].some((x) => ["partial","failed"].includes(x.outcome))) ?
        "partial" : rows.length ? "complete" : "empty",
    scans: count(profile.passes), elapsedSeconds: count(Math.ceil(profile.duration / 1000)),
    rooms: refs.get("Room")?.size || 0, devices: refs.get("Device")?.size || 0,
    entries: rows.length, outputs: refs.get("Output")?.size || 0, equipment: rows,
  };
  // Reject values outside the file schema, including malformed nested overrides.
  const allowed = new Set(("unknown separate manual matched individual on cast off unavailable " +
    "entity device unassigned multiple available class platform integration model capabilities device_class " +
    "state standard failed timeout partial read unsupported empty count_only observed deferred complete " +
    "tv input app channel zone service destination " + roles + " " + providers + " " + operations).split(" "));
  const json = JSON.stringify(report, (key, value) => {
    if (typeof value === "string" && !allowed.has(value) && !models.includes(value) &&
        value !== DASHBOARD_VERSION && value !== report.homeAssistant && !/^(Room|Output|Device) [1-9]\d*$/.test(value))
      throw Error("Check the diagnostic format and try again.");
    if (typeof value === "number" && count(value) !== value) throw Error("Invalid summary count.");
    return value;
  }, 2);
  return json + "\n";
}
