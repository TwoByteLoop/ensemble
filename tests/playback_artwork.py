"""Check public symbols and private logo precedence using generated, in-memory swatches."""

import base64
from io import BytesIO
from pathlib import Path

from browser_helpers import launch, make, sync_playwright
from PIL import Image


def swatch(size, color, format_name):
    """Give each test picture a distinct shape and color without reading a private profile."""
    image = BytesIO()
    Image.new("RGB", size, color).save(image, format=format_name)
    return base64.b64encode(image.getvalue()).decode("ascii")


# The DOM is the page the browser actually drew. Check its images as well as the app labels.
CHECK = """async ({square, wide, legacy}) => {
  const check = (ok, why) => { if (!ok) throw new Error(why); };
  const scene = ui.d.home;
  const current = ui.media(scene).appId;
  const face = row => ui.$(row + " .media-icon");
  const href = node => node.querySelector("image")?.getAttribute("href");
  const image = (node, type, bytes) => href(node) === "data:image/" + type + ";base64," + bytes;
  const icon = (appId, dest) => {
    const box = document.createElement("div");
    box.innerHTML = ui.mediaIcon({appId, dest});
    return box.firstElementChild;
  };
  const plain = face(".playing").innerHTML;
  check(current && face(".playing").querySelector('[data-glyph="wave"]'), "initial neutral icon");
  check(!face(".playing").querySelector("image"), "no bundled playback image");
  for (const app of Object.keys(ui.d.catalog)) {
    for (const player of ["apple", "google"]) {
      const tile = icon(app, player);
      check(tile.dataset.app === app && tile.innerHTML === plain, "service-specific artwork");
    }
    check(ui.mark(app).includes("service-name"), "unbranded launcher");
  }
  for (const player of ["apple", "google"]) {
    check(icon("", player).querySelector('[data-glyph="tv"]'), "generic player");
  }
  check(icon("", "live").querySelector('[data-glyph="broadcast"]'), "live broadcast");
  await ui.act("pick:" + scene);
  check(!ui.$(".stream image, .stream img, .stream .branded"), "public launcher uses labels");
  ui.hide();

  // Only this isolated browser tab receives these images. The square image wins in playback.
  ui.d.artwork = {[current]: wide};
  ui.d.playbackArt = {[current]: square};
  ui.paint();
  check(image(face(".playing"), "png", square), "square override on scene");
  await ui.act("pick:" + scene);
  check(image(ui.$(".stream .selected"), "webp", wide), "launcher retains the wide logo");
  ui.hide();
  await ui.act("remote:" + scene);
  check(image(face(".track"), "png", square), "square override on Remote");
  await ui.act("playingInfo:" + scene);
  check(image(face(".full-title"), "png", square), "square override on details");
  ui.hide();

  delete ui.d.playbackArt[current];
  ui.paint();
  check(image(face(".playing"), "webp", wide), "wide logo alone");
  ui.d.artwork = {};
  ui.d.playbackArt[current] = square;
  check(image(icon(current, "apple"), "png", square), "standalone square logo");
  check(ui.mark(current).includes("service-name"), "square logo stays out of launcher");
  ui.d.playbackArt = {};
  for (const app of Object.keys(ui.d.catalog)) {
    ui.d.artwork = {[app]: legacy};
    const tile = icon(app, "apple");
    check(image(tile, "svg+xml", legacy) && !tile.querySelector("script"), "local wordmark");
  }
  ui.d.artwork = {};
  const path = "M6 8h12v8H6Z";
  for (const player of ["apple", "google"]) {
    ui.d.playerPaths = {[player]: path};
    check(icon("", player).querySelector("path")?.getAttribute("d") === path, "player path");
    ui.d.playbackArt = {[current]: square};
    check(image(icon(current, player), "png", square), "app icon before player path");
    ui.d.playbackArt = {};
  }
  ui.d.playerPaths = {};
  ui.paint();
  check(face(".playing").innerHTML === plain, "removing artwork restores neutral icon");
  return Object.keys(ui.d.catalog).length;
}"""


def main():
    """Use the self-contained public example. No real device or network is needed."""
    examples = {
        "square": swatch((24, 24), "orange", "PNG"),
        "wide": swatch((80, 24), "blue", "WEBP"),
        "legacy": base64.b64encode(
            b'<svg xmlns="http://www.w3.org/2000/svg"><circle r="2"/></svg>'
        ).decode("ascii"),
    }
    with sync_playwright() as pw:
        browser = launch(pw)
        page = make(browser, Path(__file__).resolve().parents[1] / "docs/index.html")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        count = page.evaluate(CHECK, examples)
        assert not errors, errors
        browser.close()
    print(f"PASS {count} app labels, neutral symbols and private artwork priority")


if __name__ == "__main__":
    main()
