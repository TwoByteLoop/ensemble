/** Read-only, per-editor TV list previews. No browse IDs, playback data or
 * thumbnail URLs are stored with shared equipment or converted to commands.
 */
function displayIntegration(entry) {
  const names = {
    apple_tv: "Apple TV", braviatv: "Sony BRAVIA TV", cast: "Google Cast",
    androidtv_remote: "Android TV Remote", androidtv: "Android Debug Bridge",
    webostv: "LG webOS TV", samsungtv: "Samsung Smart TV", roku: "Roku",
    philips_js: "Philips TV", denonavr: "Denon AVR", onkyo: "Onkyo",
    yamaha_musiccast: "Yamaha MusicCast", xbox: "Xbox",
  };
  const key = displayLabel(entry.platform);
  return displayLabel(entry.integrationName) || (Object.hasOwn(names, key) ? names[key] :
    key.replace(/_/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase()));
}

function displayListKind(value) {
  const key = searchText(value).replace(/[ _-]/g, "");
  if (/^(installed)?(app|application)s?$/.test(key)) return "apps";
  if (/^(tv|livetv|broadcast)?channels?$/.test(key)) return "channels";
  return "";
}

function displayLabel(value) {
  if (typeof value !== "string" || value.length > 160 ||
      /:\/\/|[\u0000-\u001f]|(?:\d{1,3}\.){3}\d{1,3}|(?:[a-f0-9]{2}[:-]){5}[a-f0-9]{2}/i.test(value))
    return "";
  return value.trim();
}

function displayChannel(item) {
  const ref = String(item.media_content_id || "");
  const query = new URLSearchParams(ref.slice(ref.indexOf("?") + 1));
  const title = displayLabel(item.title || item.name);
  const number = [item.number, item.channel_number, item.display_number,
    query.get("dispNum"), query.get("channelNumber"), ref]
    .map((value) => String(value ?? "").trim())
    .find((value) => /^\d{1,6}([.-]\d{1,4})?$/.test(value));
  return number && title !== number && !title.startsWith(number + " ") ? avJoin(number, title) : title || number;
}

// Distinguish TV state lists from mixed source labels and foreground apps.
// A display name by itself is useful in a preview even without a launch ID.
function displayLists(entry, attrs) {
  const list = (values = []) => ({
    values: new Set(values.filter(Boolean)), status: "", partial: false,
  });
  const apps = list(), channels = list((entry.channels || []).map(displayChannel));
  for (const key of ["apps", "app_list", "application_list", "installed_apps", "applications"]) {
    const raw = attrs[key];
    if (!raw || typeof raw !== "object") continue;
    const rows = Array.isArray(raw) ? raw : Object.keys(raw);
    for (const row of rows.slice(0, 512)) {
      const title = displayLabel(typeof row === "string" ? row : row?.name || row?.title);
      if (title) apps.values.add(title);
    }
    if (!rows.length) apps.status = "Empty list";
    if (rows.length > 512) apps.partial = true;
  }
  for (const row of entry.apps || []) {
    const title = displayLabel(row.name);
    if (title && !(row.method === "source" && ["samsungtv", "roku", "apple_tv"].includes(entry.platform)))
      apps.values.add(title);
  }
  if ((attrs.channel_list || attrs.channels)?.length === 0) channels.status = "Empty list";
  return { apps, channels };
}

// onItem receives the original record only during the read so the caller
// can keep its safe per-device identifier separately from these labels.
// A false result means all earlier results for this device must be purged.
async function readDisplayLists(hass, id, lists, current, onItem) {
  const queue = [{ args: {}, kind: "", depth: 0 }];
  const visited = new Set();
  const end = Date.now() + 16000;
  let remaining = 2500;
  function mark(kind, status) {
    const affected = kind ? [lists[kind]] : Object.values(lists);
    for (const list of affected) {
      list.partial = true;
      list.status = status;
    }
  }
  // Read one directory at a time. A timeout ends the walk, so an older
  // unresolved request can never lead to an unbounded chain of reads.
  for (const { args, kind, depth } of queue) {
    if (!current()) return;
    const budget = Math.min(6000, end - Date.now());
    if (budget <= 0) return mark("", "Read timed out");
    let timer, page, timedOut = false;
    try {
      page = await Promise.race([
        hass.callWS({ type: "media_player/browse_media", entity_id: id, ...args }),
        new Promise((_, reject) => {
          timer = setTimeout(() => { timedOut = true; reject(Error()); }, budget);
        }),
      ]);
      if (!Array.isArray(page?.children)) throw Error();
    } catch (error) {
      if (timedOut) return mark("", "Read timed out");
      if (["unauthorized", "forbidden", "not_authorized", "401", "403"].includes(
          String(error?.code ?? error?.status ?? "").toLowerCase())) {
        for (const list of [lists.apps, lists.channels]) {
          list.values.clear();
          list.status = "Access denied";
          list.partial = false;
        }
        return false;
      }
      mark(kind, "Couldn’t read list");
      continue;
    } finally {
      clearTimeout(timer);
    }
    if (!current()) return;
    if (page.not_shown > 0) mark(kind, "Partial list");
    if (kind && !page.children.length && !lists[kind].partial) lists[kind].status = "Empty list";
    if (!kind && !page.children.length) {
      for (const list of Object.values(lists)) list.status ||= "Empty browser";
    }
    for (const item of page.children) {
      if (--remaining < 0) return mark("", "Partial list");
      if (!item || typeof item !== "object") continue;
      const type = item.media_content_type;
      const ref = item.media_content_id;
      const category = displayListKind(type);
      // Xbox advertises App and Game as sibling folders. The Home action
      // is a launcher shortcut, and a game must never become an app.
      if ([type, item.media_class, item.children_media_class].some(
          (value) => /^games?$/i.test(value)) || (!kind && type === "app" && ref === "Home")) continue;
      if (/^(media-source|provider|library|video|music|image|camera|playlist)/i.test(type) ||
          /^(media-source:|https?:|file:|data:|javascript:|\/\/)/i.test(String(ref).trim())) continue;
      if (item.can_expand || item.media_class === "directory") {
        const child = displayListKind(item.children_media_class);
        const folder = category || child || displayListKind(ref);
        if (!folder || (kind && folder !== kind) || (child && child !== folder) ||
            item.can_expand === false || typeof ref !== "string" || typeof type !== "string" ||
            !(/^[\w.-]{1,128}$/.test(ref) || (ref === "" && category)) || !/^[\w.-]{1,80}$/.test(type)) continue;
        const key = JSON.stringify([type, ref]);
        if (visited.has(key)) continue;
        if (depth >= 3 || queue.length >= 10) {
          mark(folder, "Partial list");
          continue;
        }
        visited.add(key);
        queue.push({ kind: folder, depth: depth + 1,
          args: { media_content_type: type, media_content_id: ref } });
        continue;
      }
      const leaf = category || (kind && displayListKind(item.media_class));
      if (!leaf || (kind && kind !== leaf)) continue;
      const name = leaf === "apps" ? displayLabel(item.title || item.name) : displayChannel(item);
      if (!name) continue;
      if (lists[leaf].values.size >= (leaf === "apps" ? 512 : 1500)) mark(leaf, "Partial list");
      else {
        lists[leaf].values.add(name);
        onItem?.(leaf, name, item);
      }
    }
  }
}
