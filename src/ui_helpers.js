/*
 * Start with renderButton to learn how the card creates HTML. renderIcon draws a symbol and
 * escapeHtml protects text that could otherwise be interpreted as a tag. The long strings in
 * the first section contain drawing instructions for built-in icons.
 */
/** Built-in line icons and escaped HTML helpers. */

// Each key names a picture. Within an SVG path, M moves the pen and L draws a line. Coordinates
// use a 24 by 24 grid.
const glyphs = {
  wxPin:
    '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.8"/>',
  wxClock: '<circle cx="12" cy="12" r="9"/><path d="M12 6.5V12l3.8 2.4"/>',
  wxRise: '<path d="M12 20V4M5.5 10.5 12 4l6.5 6.5"/>',
  wxFall: '<path d="M12 4v16m-6.5-6.5L12 20l6.5-6.5"/>',
  calendar:
    '<rect x="3.25" y="4.75" width="17.5" height="16.5" rx="2.6"/><path d="M7.5 2.5v4.4m9-4.4v4.4M3.4 10h17.2"/><path stroke-width="2.1" d="M7.8 13.6h.05m4.1 0H12m4.15 0h.05M7.8 17.4h.05m4.1 0H12"/>',
  attic:
    '<path d="M2 14 12 4l10 10M5 11v8.5h14V11M4.5 11V5.5H7V9"/><circle cx="12" cy="13.6" r="2.25"/>',
  shower:
    '<path d="M3 20V6.8a4 4 0 0 1 4-4 4 4 0 0 1 4 4v.7m-5 5a5 5 0 0 1 10 0M5 12.5h12M7 15.8v.7m4-.7v.7m4-.7v.7M6.9 20v.7m4.1-.7v.7m4.1-.7v.7" transform="translate(2 0)"/>',
  boiler:
    '<rect x="5.6" y="2.4" width="12.8" height="15" rx="3.5"/><path d="M10 17.5V20a1.5 1.5 0 0 1-1.5 1.5H5m9-4V20a1.5 1.5 0 0 0 1.5 1.5H19M9.5 12.7h5"/><circle cx="12" cy="7.4" r="1.9"/>',
  house:
    '<path d="M2.3 10.7 10.8 3a1.8 1.8 0 0 1 2.4 0l8.5 7.7M4.8 8.7v10.8c0 1 .65 1.5 1.5 1.5h3.5v-6a1 1 0 0 1 1-1h2.4a1 1 0 0 1 1 1v6h3.5c.9 0 1.5-.65 1.5-1.5V8.7"/>',
  home: '<path d="M3.4 10.2 11 3.4a1.5 1.5 0 0 1 2 0l7.6 6.8v9a1.6 1.6 0 0 1-1.6 1.6h-4.5v-7H9.6v7H5a1.6 1.6 0 0 1-1.6-1.6Z"/>',
  rooms:
    '<rect x="3" y="3" width="7.1" height="7.1" rx="1.7"/><rect x="13.9" y="3" width="7.1" height="7.1" rx="1.7"/><rect x="3" y="13.9" width="7.1" height="7.1" rx="1.7"/><rect x="13.9" y="13.9" width="7.1" height="7.1" rx="1.7"/>',
  suite:
    '<path d="M2 19.5v-5.7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5.7M2 17h20M4 11.5V6a1.6 1.6 0 0 1 1.6-1.6h12.8A1.6 1.6 0 0 1 20 6v5.5M6.5 11.7V9a1 1 0 0 1 1-1H11a1 1 0 0 1 1 1v2.7V9a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1v2.7"/>',
  security:
    '<path d="M12 2.2c2.3 1.6 5.3 2.5 8 3.4v5.1c0 5.9-3.6 9.2-8 11.2-4.4-2-8-5.3-8-11.2V5.6c2.7-.9 5.7-1.8 8-3.4Z"/><path d="m8.7 11.7 2.2 2.3 4.6-5"/>',
  weather:
    '<path d="M3.7 12.7A5 5 0 0 1 12 7M7.5 1v1.5M1.9 3.4 3 4.5M.9 9H2m10-4.8 1-1.1M6.2 20a3.9 3.9 0 0 1-.2-7.8A5.7 5.7 0 0 1 17 11a4.5 4.5 0 1 1 1 9Z"/>',
  bell: '<path d="M5.2 10a6.8 6.8 0 1 1 13.6 0c0 3 .8 4.2 1.7 5.7a1.2 1.2 0 0 1-1 1.9h-15a1.2 1.2 0 0 1-1-1.9C4.4 14.2 5.2 13 5.2 10ZM9.5 20a2.9 2.9 0 0 0 5 0M12 2V1"/>',
  drop: '<path d="M12 2.2C10 5.6 5 10.6 5 14.5a7 7 0 0 0 14 0C19 10.6 14 5.6 12 2.2Z"/><path d="M8.3 14.5a3.6 3.6 0 0 0 2.2 3.2"/>',
  temp: '<path d="M9 12.2V5a3 3 0 0 1 6 0v7.2a5.2 5.2 0 1 1-6 0ZM12 9v7.5"/><circle cx="12" cy="16.5" r="1.5" fill="currentColor"/>',
  layers: '<path d="m2 7 10-5 10 5-10 5Zm0 5 10 5 10-5M2 17l10 5 10-5"/>',
  down: '<path d="m5.5 9 6.5 6.5L18.5 9"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="4.5" cy="12" r="1.65"/><circle cx="12" cy="12" r="1.65"/><circle cx="19.5" cy="12" r="1.65"/></g>',
  bulb: '<path d="M9 16.3q0-1.8-1.9-3.9a6.3 6.3 0 1 1 9.8 0Q15 14.5 15 16.3ZM9.5 19h5m-3.7 2.7h2.4"/><path d="m10 9.8 2 1.9 2-1.9m-2 1.9v4.4"/>',
  pendant: '<path d="M12 1.9v4M10 8.4V6h4v2.4M3 17a9 8.7 0 0 1 18 0ZM9 19a3.4 3.4 0 0 0 6 0"/>',
  lamp: '<path d="M4 14 7 3h10l3 11Zm8 0v7m-5 0h10m0-7v4"/>',
  fan:
    '<circle cx="12" cy="12" r="2"/>' +
    [0, 90, 180, 270]
      .map(
        (action) =>
          '<path transform="rotate(' +
          action +
          ' 12 12)" d="M10.5 8.1C9 6.2 9 4 10 2.9c1.3-1.5 5.9-1.3 6.6.4.8 1.9-2.2 2.8-3.3 5.1"/>',
      )
      .join(""),
  tv: '<rect x="2" y="4" width="20" height="13.75" rx="2.2"/><path d="M8 21h8"/>',
  clapper:
    '<path d="M3 10h18v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm0 0L2.2 6.7a1.4 1.4 0 0 1 1.1-1.6l15-3.1a1.4 1.4 0 0 1 1.6 1.1l.6 3.2L3 10Zm3-5.4L9.6 8.5M12.4 3.3l3.7 3.9M9 10l-2.8 4m9.1-4-2.8 4M3 14h18"/>',
  power: '<path d="M12 2v9M6.6 5.3a9 9 0 1 0 10.8 0"/>',
  game: '<path d="M7 6h10c2.6 0 3.7 3 4.8 9 .8 4-1.6 5.1-3.6 3L15 15H9l-3.2 3c-2 2.1-4.4 1-3.6-3C3.3 9 4.4 6 7 6Z"/><path d="M6 10.5h4M8 8.5v4m7-1h.3M17.5 9h.3"/>',
  music:
    '<path d="M9 17V5l12-2v12M9 9l12-2"/><ellipse cx="5.8" cy="17.6" rx="3.2" ry="2.8"/><ellipse cx="17.8" cy="15.5" rx="3.2" ry="2.8"/>',
  camera:
    '<rect x="2.4" y="5" width="13.8" height="14" rx="2"/><path d="m16.2 10 5.4-3v10l-5.4-3"/>',
  lock: '<rect x="4.5" y="10" width="15" height="11.5" rx="2.5"/><path d="M7.5 10V6.5a4.5 4.5 0 0 1 9 0V10M12 15v2"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  play: '<path d="M6 4 20 12 6 20Z" fill="currentColor"/>',
  pause: '<path stroke-width="4" d="M8 5v14M16 5v14"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3Zm12-1c2.5 2 2.5 6 0 8m3-11a9 9 0 0 1 0 14"/>',
  mute: '<path d="M3 9h4l5-4v14l-5-4H3Zm13 0 6 6m0-6-6 6"/>',
  key: '<rect x="1.5" y="5" width="21" height="14" rx="2.5"/><path d="M5 9h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M5 12h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M8 15.5h8"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  laundry:
    '<rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="13.5" r="5"/><path d="M7.5 5.3h1m3 0h1M8 14q2-2 4 0t4 0"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  remote:
    '<rect x="6" y="1" width="12" height="22" rx="4"/><circle cx="12" cy="7" r="3"/><path d="M10 14h.1m3.9 0h.1M10 18h.1m3.9 0h.1"/>',
  cast: '<path d="M2 8V5a1 1 0 0 1 1-1h18a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6M2 11q8 0 9 9M2 15q4 0 5 5M2 19h.2"/>',
};

// Interface geometry is on a 24-unit grid. A native or supplied vector keeps its own path.
function icon(id, size = 24, active = false, path = "") {
  const filled = !path && active && Object.hasOwn(selectedGlyphs, id);
  return (
    '<svg class="icon' +
    (path ? " vector" : "") +
    '" data-glyph="' +
    (path ? "vector" : escapeHtml(id)) +
    '" aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" ' +
    (filled || path ? 'fill="currentColor" stroke="none"' : 'fill="none" stroke="currentColor"') +
    ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    (path
      ? '<path stroke="none" fill="currentColor" d="' + escapeHtml(path) + '"/>'
      : filled
        ? selectedGlyphs[id]
        : glyphs[id]) +
    "</svg>"
  );
}
glyphs.backstage =
  '<path d="M4.5 3v3.5m0 5.1V21M12 3v9.5m0 5V21m7.5-18v5m0 5v8"/><path d="M3.1 6.6h2.8l1.4 2.45-1.4 2.45H3.1l-1.4-2.45zm7.5 6h2.8l1.4 2.45-1.4 2.45h-2.8l-1.4-2.45zm7.5-4.5h2.8l1.4 2.45-1.4 2.45h-2.8l-1.4-2.45z" fill="currentColor" stroke-width=".7"/>';
glyphs.edit =
  '<path d="m15.5 4.5 4 4M3 21l5-1.3L21 6.6a1.6 1.6 0 0 0 0-2.2l-1.5-1.5a1.6 1.6 0 0 0-2.2 0L4.2 16Z"/>';
glyphs.beyond = '<path d="M6 18 18 6M6.5 6H18v11.5"/>';
glyphs.airplay =
  '<path d="M5 17H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-2"/><path d="m12 14 6 7H6z" fill="currentColor"/>';
glyphs.broadcast =
  '<circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/><path d="M8 7.8a5.8 5.8 0 0 0 0 8.4m8-8.4a5.8 5.8 0 0 1 0 8.4M5 4.8a10 10 0 0 0 0 14.4m14-14.4a10 10 0 0 1 0 14.4"/>';
glyphs.previous = '<path d="M9 4 4 9l5 5M4 9h10a6 6 0 0 1 0 12h-3"/>';
glyphs.laptop =
  '<rect x="4" y="4" width="16" height="12" rx="1.75"/><path d="M4 16 1 19a1 1 0 0 0 1 1h20a1 1 0 0 0 1-1l-3-3M10 17.9h4"/>';
glyphs.zones =
  '<rect x="3" y="3" width="9" height="18" rx="2"/><circle cx="7.5" cy="14.8" r="2.35"/><path d="M7.5 7h.1M16 8q4 4 0 8M19 5q7 7 0 14"/>';
Object.assign(glyphs, {
  carbonMonoxide:
    '<path d="M10 7a4.5 4.5 0 0 0-7 3.7v2.6a4.5 4.5 0 0 0 7 3.7"/><rect x="13" y="6" width="8.5" height="12" rx="4.25"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.4"/>',
  sofa: '<path d="M5 12V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v5M12 4v9M5 19v1.5m14-1.5v1.5M2 12a2 2 0 0 1 4 0v2h12v-2a2 2 0 0 1 4 0v4a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3Z"/>',
  sink: '<path d="M3 11h18v9H3zM1.5 11h21M12 11v9m0-9V6a3 3 0 0 1 6 0v1M5 7h3m-1.5-2v5"/>',
  dining: '<path d="M4 3v6q0 2 3 2t3-2V3M7 3v18M19 3q-5 3-5 10h5m0-10v18"/>',
  ball: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="9.5" r="2.5"/><ellipse cx="12" cy="14.8" rx="3.1" ry="2.8"/>',
  door: '<path d="M5 21V3h14v18M3 21h18m-9-8h.1M9 3l6 2v16"/>',
  bed: '<path d="M2 5v15m20-7v7M2 17h20v-4a3 3 0 0 0-3-3h-7v7M2 13h10"/><circle cx="7" cy="10" r="2.5"/>',
  window: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18M3 12h18"/>',
  flame: '<path d="M12 2c1 6-7 7-7 13a7 7 0 0 0 14 0c0-4-2-6-4-8 0 3-2 4-2 4s2-4-1-9Z"/>',
  garage: '<path d="M2 21V8l10-5 10 5v13M6 21V10h12v11M6 14h12M6 18h12"/>',
  up: '<path d="m5 15 7-7 7 7"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
});
// Draw nine dots using one reusable set of row and column positions. A larger radius marks the
// selected Apps page.
function appDots(radius) {
  const centers = [4.5, 12, 19.5];
  return (
    '<g fill="currentColor" stroke="none">' +
    centers
      .flatMap((x) => centers.map((y) => `<circle cx="${x}" cy="${y}" r="${radius}"/>`))
      .join("") +
    "</g>"
  );
}

Object.assign(glyphs, {
  apps: appDots(1.92),
  star: '<path d="m12 2 3.1 6.5 7.1.9-5.1 5 1.2 7-6.3-3.3-6.3 3.3 1.2-7-5.1-5 7.1-.9z"/>',
  thermo:
    '<path d="M2 10 12 2l10 8M4 9v11a1 1 0 0 0 1 1h3m8 0h3a1 1 0 0 0 1-1V9M10.2 15V9a1.8 1.8 0 0 1 3.6 0v6a3.2 3.2 0 1 1-3.6 0Z"/>',
  sun: '<circle cx="12" cy="12" r="4.8"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
  moon: '<path d="M20.8 14.6A9.2 9.2 0 0 1 9.4 3.2a9.2 9.2 0 1 0 11.4 11.4Z"/>',
  cloud: '<path d="M6 19a4.8 4.8 0 0 1-.4-9.5A6.3 6.3 0 0 1 18 10a4.5 4.5 0 1 1 .1 9Z"/>',
  rain: '<path d="M4.8 14a4 4 0 0 1 .9-7.8 6.4 6.4 0 0 1 12.1 0A4 4 0 0 1 19 14M9 14l-2 5m7-5-3 8m7-5-1 3"/>',
  lightning:
    '<path d="M5 15a4.2 4.2 0 0 1 .7-8.2 6.4 6.4 0 0 1 12.1 0A4.2 4.2 0 0 1 19 15m-6-5-4 6h6l-4 6"/>',
  snow: '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M4 11l4-1-1-4M20 13l-4 1 1 4M4 13l4 1-1 4M20 11l-4-1 1-4"/>',
  wind: '<path d="M3 8h10a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M4 16h9a3 3 0 1 1-3 3"/>',
  fog: '<path d="M4 6h16M2 10h13m4 0h3M4 14h16M2 18h3m4 0h13"/>',
});

Object.assign(glyphs, {
  mark: '<path d="M2 21V11a10 10 0 0 1 20 0v10M6 21V11a6 6 0 0 1 12 0v10M10 21V11a2 2 0 0 1 4 0v10" stroke-width="1.55"/>',
  office: '<path d="M3 13h18M4 13v8m16-8v8m-7-5h7M7 10h10V3H7zm5 0v3"/>',
  tree: '<path d="M7 10h2L13 2l5 8h-2l5 7H6l4-6M13 17v5m-9-9L1.5 17H4m-1-6 3-5 1 2"/>',
  kitchen: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M5 10h14M8 6v1m0 6v3"/>',
  foyer: '<path d="M3 21h18M5 21V9a7 7 0 1 1 14 0v12M9 21V9a3 3 0 1 1 6 0v12"/>',
  dine: '<path d="M3 2v6c0 2 1 3 3.7 3S10 10 10 8V2M6.5 2v20M19 22V2c-3 2-4.5 5-4.5 10H19"/>',
  bar: '<path d="M2 4h20L12 14 2 4ZM7 9h10m-5 5v7m-5 0h10"/>',
  bath: '<path d="M2 12h20l-1 4a4 4 0 0 1-4 3H7a4 4 0 0 1-4-3l-1-4ZM5 12V5a2.5 2.5 0 0 1 5 0M7 19l-1 2m11-2 1 2"/>',
  outlet:
    '<rect x="4" y="2" width="16" height="20" rx="4"/><path d="M9 7v3m6-3v3m-5 6a2 2 0 0 1 4 0"/>',
  plug: '<path d="M5 9h14v1a7 7 0 0 1-14 0ZM9 3v6m6-6v6m-3 8v5"/>',
  zap: '<path d="M13 2 4 14h7l-1 8 10-13h-8Z"/>',
  activity: '<path d="M2 12h4l3-9 5 18 3-9h5"/>',
  person: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 6 0 0 1 16 0v2"/>',
  search: '<circle cx="10" cy="10" r="7"/><path d="m15.3 15.3 6 6"/>',
  arrow: '<path d="M6 18 18 6M7 6h11v11"/>',
  ha: '<path d="M2 12 12 2l10 10v9H2Z M12 21V9m0 8-5-5m5 5 5-5"/><path stroke-width="3" d="M7 12h.01M17 12h.01M12 9h.01"/>',
  stairs: '<path d="M2 21v-5h5v-5h5V6h5V2h5M2 21h20"/>',
  server:
    '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.1M7 17.5h.1m4-11h6m-6 11h6"/>',
  wave: '<path d="M3 10v4m4-8v12m5-16v20m5-15v10m4-7v4" stroke-width="2.3"/>',
  minus: '<path d="M5 12h14"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4m-3 0h6"/>',
  bin: '<path d="M2 9h20M5 9l2 11h10l2-11M9 9V5a3 3 0 0 1 6 0v4"/>',
});

// mdi:hexagon-multiple, Material Design Icons by Pictogrammers, Apache 2.0
glyphs.mark =
  '<path fill="currentColor" stroke="none" transform="translate(0 21) scale(.046875 -.046875)" d="M219 405Q225 405 228 400L275 315L277 309L275 303L228 219Q225 213 219 213H123Q116 213 113 219L66 303L64 309L66 315L113 400Q116 405 123 405ZM219 171Q225 171 228 165L275 81L277 75L275 69L228 -16Q225 -21 219 -21H123Q116 -21 113 -16L66 69L64 75L66 81L113 165Q116 171 123 171ZM416 288Q422 288 425 282L473 198L475 192L473 186L425 102Q422 96 416 96H320Q314 96 311 102L263 186L261 192L263 198L311 282Q314 288 320 288Z"/>';

glyphs.history = '<path d="M4 10a8 8 0 1 1 1 7M1 6l2 5 5-2M12 7v5l3 2"/>';
glyphs.focus = '<circle cx="12" cy="12" r="6"/><path d="M4 4h4M4 4v4M16 20h4v-4"/>';

// Short device names appear in action strings. These longer labels are what a household member
// reads.
const sources = {
  apple: "Apple TV",
  google: "Google TV",
  cast: "Cast",
  airplay: "AirPlay",
  live: "Live TV",
};

// Each entry pairs a security category's display title with the name of its icon.
const groups = {
  doors: ["Doors", "door"],
  windows: ["Windows", "window"],
  garage: ["Garage Doors", "garage"],
  occupancy: ["Occupancy", "person"],
  smoke: ["Smoke & CO", "flame"],
  water: ["Water Leaks", "drop"],
};

// Escape dynamic text at the HTML boundary. Renderers may also compose trusted markup.
const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character],
  );

// Turn an internal name such as living_room into a readable fallback title.
const displayTitle = (text) =>
  String(text || "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

// Material Design Icons, Pictogrammers. See credits/NOTICE.txt.
const deviceFaces = {
  foyer: "M8,3C6.89,3 6,3.89 6,5V21H18V5C18,3.89 17.11,3 16,3H8M8,5H16V19H8V5M13,11V13H15V11H13Z",
  kitchen:
    "M7,2H17A2,2 0 0,1 19,4V9H5V4A2,2 0 0,1 7,2M19,19A2,2 0 0,1 17,21V22H15V21H9V22H7V21A2,2 0 0,1 5,19V10H19V19M8,5V7H10V5H8M8,12V15H10V12H8Z",
  dine: "M11,9H9V2H7V9H5V2H3V9C3,11.12 4.66,12.84 6.75,12.97V22H9.25V12.97C11.34,12.84 13,11.12 13,9V2H11V9M16,6V14H18.5V22H21V2C18.24,2 16,4.24 16,6Z",
  tree: "M10,21V18H3L8,13H5L10,8H7L12,3L17,8H14L19,13H16L21,18H14V21H10Z",
  sofa: "M12.5 7C12.5 5.89 13.39 5 14.5 5H18C19.1 5 20 5.9 20 7V9.16C18.84 9.57 18 10.67 18 11.97V14H12.5V7M6 11.96V14H11.5V7C11.5 5.89 10.61 5 9.5 5H6C4.9 5 4 5.9 4 7V9.15C5.16 9.56 6 10.67 6 11.96M20.66 10.03C19.68 10.19 19 11.12 19 12.12V15H5V12C5 10.9 4.11 10 3 10S1 10.9 1 12V17C1 18.1 1.9 19 3 19V21H5V19H19V21H21V19C22.1 19 23 18.1 23 17V12C23 10.79 21.91 9.82 20.66 10.03Z",
  fan: "M8 3V5H11V10.27C10.38 10.63 10 11.29 10 12V13H14V12C14 11.29 13.62 10.63 13 10.27V5H16V3H8M6 12C3.79 12 2 12.67 2 13.5S3.79 15 6 15 10 14.33 10 13.5 8.21 12 6 12M18 12C15.79 12 14 12.67 14 13.5S15.79 15 18 15 22 14.33 22 13.5 20.21 12 18 12M10 14V15C10 15.72 10.38 16.38 11 16.73C11.62 17.09 12.38 17.09 13 16.73C13.62 16.38 14 15.71 14 15V14H10Z",
  bulb: "M12,2A7,7 0 0,0 5,9C5,11.38 6.19,13.47 8,14.74V17A1,1 0 0,0 9,18H15A1,1 0 0,0 16,17V14.74C17.81,13.47 19,11.38 19,9A7,7 0 0,0 12,2M9,21A1,1 0 0,0 10,22H14A1,1 0 0,0 15,21V20H9V21Z",
  lamp: "M8,2H16L20,14H4L8,2M11,15H13V20H18V22H6V20H11V15Z",
  plug: "M16,7V3H14V7H10V3H8V7H8C7,7 6,8 6,9V14.5L9.5,18V21H14.5V18L18,14.5V9C18,8 17,7 16,7Z",
  garage: "M22 9V20H20V11H4V20H2V9L12 5L22 9M19 12H5V14H19V12M19 18H5V20H19V18M19 15H5V17H19V15Z",
};
// Use the bundled path for a known device picture. Pass other icon names through to renderIcon.
const localIcon = (iconName) =>
  Object.hasOwn(deviceFaces, iconName) ? { vector: deviceFaces[iconName] } : iconName;

const selectedGlyphs = {
  home: glyphs.home,
  house: glyphs.home,
  rooms: glyphs.rooms,
  apps: appDots(2.26),
  security:
    '<path fill-rule="evenodd" d="M12 1.4c2 1.5 6.4 3.1 9 3.7v5.5c0 5.9-3.9 10.2-9 12.2-5.1-2-9-6.3-9-12.2V5.1c2.6-.6 7-2.2 9-3.7ZM7.3 11.9l3.5 3.6 6.1-6.4-1.5-1.4-4.6 4.9-2-2.1Z"/>',
};

// Recognize the two-part icon names Home Assistant understands, such as mdi:fan.
const isNativeIcon = (iconName) =>
  typeof iconName === "string" && /^[a-z][a-z0-9_-]*:[a-z0-9_-]+$/.test(iconName);

// Choose the HA element, a supplied drawing path or one of Ensemble's built-in symbols.
const renderIcon = (iconName, size = 20, active = false) =>
  isNativeIcon(iconName)
    ? '<ha-icon aria-hidden="true" icon="' +
      escapeHtml(iconName) +
      '" style="--mdc-icon-size:' +
      size +
      'px"></ha-icon>'
    : iconName?.vector
      ? icon("vector", size, false, iconName.vector)
      : icon(Object.hasOwn(glyphs, iconName) ? iconName : "layers", size, active);

// Render each item with the supplied function. Joining with an empty separator prevents commas
// between the HTML fragments.
const joinMarkup = (items, renderItem) => items.map(renderItem).join("");

/**
 * Describe one button. For example, renderButton("back", "Back") returns HTML.
 * Inserting that HTML makes the button visible. The click listener in gestures.js
 * later reads its instruction. Calling this helper alone never sends a command.
 *
 * @param {string} action Instruction for Actions.act, such as "dev:light.demo_panel".
 * @param {string} html Content inside the button. Use escapeHtml on user text first.
 * @param {string} [className] Space-separated CSS classes.
 * @param {string} [title] Accessible name, especially for a button with only an icon.
 * @param {boolean} [disabled] Whether to block normal activation.
 * @param {string} [hold] Optional instruction for a long press.
 * @param {string} [background] CSS background for this button.
 * @returns {string} A complete button tag ready to insert into the page.
 */
const renderButton = (
  action,
  html,
  className = "",
  title = "",
  disabled = false,
  hold = "",
  background = "",
) =>
  '<button type="button" data-a="' +
  escapeHtml(action) +
  '" class="' +
  className +
  '" ' +
  (background ? 'style="background:' + escapeHtml(background) + '" ' : "") +
  (title ? 'aria-label="' + escapeHtml(title) + '" ' : "") +
  (disabled ? "disabled " : "") +
  (hold ? 'data-hold="' + escapeHtml(hold) + '" ' : "") +
  ">" +
  html +
  "</button>";

// Escape the heading and optional subtitle, then place them in one text block.
const renderLabel = (title, subtitle = "") =>
  '<span class="label"><strong>' +
  escapeHtml(title) +
  "</strong>" +
  (subtitle ? "<small>" + escapeHtml(subtitle) + "</small>" : "") +
  "</span>";

// Put a decorative icon on a colored disc. Its button supplies the readable label.
const disc = (iconName, tone = "", size = 21) =>
  '<span class="disc ' + tone + '">' + renderIcon(iconName, size) + "</span>";

// Keep the section heading as text. The optional second argument contains controls built by the
// card.
const section = (title, trailingHtml = "") =>
  '<div class="section"><h3>' + escapeHtml(title) + "</h3>" + trailingHtml + "</div>";

// Wrap a plain-language instruction or error in a paragraph.
const helpText = (message) => '<p class="help">' + escapeHtml(message) + "</p>";

// Add a group container only if there are rows to show.
const list = (contents) => (contents ? '<div class="lines">' + contents + "</div>" : "");

// Build one information row. With an action it becomes a button that opens the next screen.
const line = (iconName, title, value = "", action = "", tone = "") => {
  let html =
    disc(iconName, tone) + renderLabel(title, value) + (action ? renderIcon("next", 16) : "");
  return action ? renderButton(action, html, "line") : '<div class="line">' + html + "</div>";
};

// A relative slider represents a change per gesture, never a guessed level.
const volumeStepText = (steps) =>
  (steps > 0 ? "+" : steps < 0 ? "−" : "") +
  Math.abs(steps) +
  (Math.abs(steps) === 1 ? " step" : " steps");

// A step-only remote starts at zero in the middle. The ends request five quieter or louder
// steps.
const volumeStepRange = (room, label, idle) =>
  '<input type="range" class="volume-steps" aria-label="' +
  escapeHtml(label + " adjustment in steps") +
  '" data-range="volumeSteps:' +
  escapeHtml(room) +
  '" min="-5" max="5" step="1" value="0" aria-valuetext="0 steps" data-idle="' +
  escapeHtml(idle) +
  '" style="--pct:50%"><output aria-hidden="true">' +
  escapeHtml(idle) +
  "</output>";

// Make a percentage slider. The data-range attribute tells the change listener which control
// owns it.
const range = (rangeKey, level, name, min = 0) =>
  '<input type="range" aria-label="' +
  escapeHtml(name) +
  '" data-range="' +
  escapeHtml(rangeKey) +
  '" min="' +
  min +
  '" max="100" aria-valuetext="' +
  level +
  '%" value="' +
  level +
  '" style="--pct:' +
  level +
  '%">';

// Treat a missing or unknown report as unavailable. A confirmed off state is still a valid
// report.
const offline = (state) => !state || ["unavailable", "unknown"].includes(state);

// Include paused and buffering players because they can still receive controls.
const awake = (state) => ["playing", "idle", "paused", "on", "buffering"].includes(state);

// Use the browser's local date and time formatting for the event label.
const formatTime = (timestamp) =>
  new Date(timestamp).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });

// Arrange the supplied buttons as one row.
const buttonRow = (buttons) => '<div class="btnrow">' + buttons + "</div>";

// This is the permanent shell created in connection.js. Painting replaces the contents of named
// regions while the outer event listeners stay in place.
const panel =
  '<div id="app"><header id="head"></header><div id="scene"></div><aside id="veil" hidden><article id="sheet" role="dialog" aria-labelledby="sheetTitle" tabindex="-1"></article></aside><nav id="dock" aria-label="Dashboard"></nav><div id="toast" role="status" hidden></div></div>';

// Small offline emblems for the playback row. The launcher keeps its wider
// wordmarks. Match display names so a reused catalog key cannot mislabel an app.
// The installed profile loader supplies PNG data. Standalone review
// fixtures can also embed the original WebP files without transcoding them.
const logoType = (data) =>
  data?.startsWith("iVBOR") ? "png" : data?.startsWith("UklGR") ? "webp" : null;

const playbackSymbols = {
  youtube: [
    "#fff",
    '<rect x="5" y="11" width="38" height="26" rx="8" fill="#f03"/><path d="M20 17v14l12-7Z"/>',
  ],
  "paramount+": [
    "#174b9a",
    '<path d="M11 36V12h8a7 7 0 0 1 0 14h-8m17 0h13m-6.5-6.5v13" stroke="white" fill="none" stroke-width="4.3" />',
  ],
  netflix: [
    "#101013",
    '<path d="M12 41V7h7v33Zm17-1V7h7v34Z" fill="#aa0620"/><path d="M12 7h7l17 34-8-1Z" fill="#ff1631"/>',
  ],
  "disney+": [
    "#003e54",
    '<path d="M5 18Q23-3 40 15" stroke="#67f4f3" fill="none" stroke-width="2.3"/><path d="M13 38V17Q34 20 31 31Q28 39 9 35M33 16h10m-5-5v10" fill="none" stroke="white" stroke-width="3.5"/>',
  ],
  peacock: [
    "#13131b",
    ["#ffcc26", "#f38819", "#f53846", "#b769dd", "#2fa7fa", "#21d098"]
      .map(
        (color, i) =>
          '<path d="M24 32V16" transform="rotate(' +
          (i * 31 - 77.5) +
          ' 24 34)" stroke="' +
          color +
          '" stroke-width="6" stroke-linecap="round"/>',
      )
      .join(""),
  ],
  tablo: [
    "#193051",
    '<path d="M9 15h17m-8.5 0v18m8-18 7 18 7-18" stroke="white" fill="none" stroke-linejoin="round" stroke-width="4.4"/><rect x="9" y="37" width="30" height="3" rx="1.5" fill="#55b7f3"/>',
  ],
  "prime video": [
    "#0967c4",
    '<path d="M18 9v19l16-9Z"/><path d="M6 30q18 14 34 1l-1 5 4-9-10 1 5 2Q23 38 6 30Z" fill="#84ecff"/>',
  ],
  "pluto tv": [
    "#191521",
    '<circle cx="24" cy="24" r="14" fill="#ffcf1e"/><path d="M3 37 45 11" stroke="#e62894" stroke-width="5"/><path d="M6 40 44 17" stroke="#833ff7" stroke-width="4"/>',
  ],
  "hbo max": [
    "#2523b0",
    '<path d="M6 34V15l10 12 8-12v19m6-18 12 18m-12 0 12-18" stroke="white" stroke-width="4" stroke-linejoin="round" fill="none"/>',
  ],
  tubi: [
    "#482680",
    '<path d="M19 7h8v9h10v7H27v6q0 8 10 4v7q-18 5-18-10v-7h-8v-7h8Z" fill="#ffed26"/>',
  ],
};
// Build the small square playback icon from a chosen background and the drawing instructions
// above.
const playbackArt = (bg, body) =>
  '<svg aria-hidden="true" viewBox="0 0 48 48" fill="white" stroke="none"><rect width="48" height="48" fill="' +
  bg +
  '"/>' +
  body +
  "</svg>";
