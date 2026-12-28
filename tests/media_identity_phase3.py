"""Simulate out-of-order app, source and program reports in an isolated card."""

import sys
from pathlib import Path

from browser_helpers import launch, make, sync_playwright

# This string runs in the page. Vary the simulated TV and player reports independently to check
# which title and icon the card chooses.
CHECK = """async () => {
  const key = ui.d.home, av = ui.d.pages[key].av;
  const apple = states[av.apple], google = states[av.google], tv = states[av.tv];
  const act = item => ui.act('start:' + key + ':' + item);
  const media = () => ui.media(key);
  const check = (ok, label) => {
    if (!ok) throw new Error(label + ': ' + JSON.stringify(media()));
  };
  const stage = () => ui.$('.play-slot')?.innerText || '';
  const track = () => ui.$('#sheet .track')?.innerText || '';
  const icon = row => ui.$(row + ' .media-icon')?.dataset.app;
  const old = 'Game of the Week';
  apple.state = 'playing';
  Object.assign(apple.attributes, {
    app_name: 'Paramount+', source: 'Paramount+', media_title: old,
    media_series_title: 'Championship', media_season: 1, media_episode: 2,
  });
  ui.paint();
  check(icon('.play-slot') === 'paramount' && stage().includes(old), 'initial app');
  // Acknowledge the selected app before the old HA report changes.
  let acknowledge;
  ui.service = (name, data) => new Promise(resolve => {
    check(name === 'start_activity', 'unexpected command');
    acknowledge = () => { av.launchId = data.launch_id; resolve() };
  });
  const opening = act('youtube');
  check(!stage().includes(old) && icon('.play-slot') === 'youtube' &&
    stage().includes('Starting YouTube…') &&
    media().status === 'Starting YouTube…' && !media().context && !media().title,
    'old title and icon cleared immediately');
  acknowledge();
  await opening;
  ui.paint();
  check(media().appId === 'youtube' && media().title === 'YouTube' &&
    !media().playing && !media().paused && track().includes('YouTube') &&
    icon('.track') === 'youtube' &&
    !stage().includes(old), 'confirmed selection with delayed feedback');
  apple.attributes.source = 'YouTube';
  ui.paint();
  check(media().title === 'YouTube' && !stage().includes('Championship') &&
    !stage().includes('S1') && !track().includes(old), 'source before app name');
  apple.attributes.app_name = 'YouTube';
  ui.paint();
  check(media().title === 'YouTube' && !media().context.includes('Championship'),
    'stale title survives multiple HA updates');
  apple.attributes.media_title = 'Spring Highlights';
  ui.paint();
  check(stage().includes('Spring Highlights') && track().includes('Spring Highlights') &&
    !stage().includes('S1') && !stage().includes('Championship'), 'fresh program only');
  await ui.act('playingInfo:' + key);
  check(icon('.full-title') === 'youtube' && ui.$('.full-title').innerText.includes('Spring Highlights') &&
    !ui.$('.full-title').innerText.includes(old), 'details use the same program');
  await ui.act('back');
  // External app change while paused, then program and episode arrive together.
  apple.state = 'paused';
  apple.attributes.app_name = 'Netflix';
  ui.paint();
  check(icon('.track') === 'netflix' && media().title === 'Netflix' && media().paused &&
    !track().includes('Spring Highlights'), 'external app change while paused');
  Object.assign(apple.attributes, {
    source:'Netflix', media_title:'Lake Life', media_series_title:'Wildlife',
    media_season: 2, media_episode: 8,
  });
  ui.paint();
  check(media().context === 'Wildlife · S2 E8 · Netflix · Apple TV' &&
    media().title === 'Lake Life', 'verified episode');
  apple.state = 'idle';
  check(media().title === 'Netflix' && !media().context.includes('Wildlife'), 'idle app only');
  apple.attributes.app_name = apple.attributes.source = 'Home';
  ui.paint();
  check(!media().title && !media().appId && !track().includes('Netflix'), 'Home');
  // A title can also change before the app name. Verify it only once confirmed.
  ui.hide();
  apple.state = 'playing';
  apple.attributes.app_name = apple.attributes.source = 'Netflix';
  const second = act('youtube');
  acknowledge();
  await second;
  apple.attributes.media_title = 'Next Journey';
  check(media().title === 'YouTube', 'no unverified program');
  apple.attributes.app_name = apple.attributes.source = 'YouTube';
  check(media().title === 'Next Journey', 'title delivered before app identity');
  // An unsuccessful switch must restore the current player, not a speculative app.
  ui.hide();
  ui.service = async () => { throw Error('Player rejected launch') };
  await act('netflix');
  ui.paint();
  check(media().title === 'Next Journey' && icon('.play-slot') === 'youtube' &&
    ui.stack.at(-1)?.[0] === 'recovery', 'failed launch');
  ui.hide();
  await ui.act('remote:' + key);
  // A physical input change must replace artwork, title and context as a unit.
  tv.attributes.source = av.ports.google;
  google.state = 'playing';
  Object.assign(google.attributes, {
    app_id: ui.d.catalog.youtube[2], app_name:'com.google.android.youtube.tv',
    media_title:'Next Journey',
  });
  ui.paint();
  check(media().appId === 'youtube' && media().title === 'YouTube' &&
    !track().includes('Next Journey') && media().context === 'Google TV', 'new endpoint');
  google.attributes.media_title = 'Garden Birds';
  check(media().title === 'Garden Birds', 'Google content');
  google.attributes.app_name = 'YouTube';
  ui.paint();
  google.attributes.app_id = 'com.example.other';
  ui.paint();
  check(!media().appId && !media().title && !icon('.track') &&
    track().includes('Google TV'), 'unrecognized Google package with delayed app name');
  if (av.cast) {
    states[av.cast] = {state:'playing', attributes:{
      app_name:'Disney+', media_title:'Sky', app_id:'FANTASY123',
    }};
    check(media().appId === 'disney' && media().title === 'Sky', 'Cast');
    states[av.cast].state = 'off';
  }
  tv.attributes.source = av.ports.live;
  Object.assign(tv.attributes, {media_channel:'Channel 2', media_title:'News'});
  check(media().title === 'News' && !media().appId, 'Live TV');
  tv.attributes.media_channel = 'Channel 3';
  check(media().title === 'Channel 3', 'old station title');
  tv.attributes.source = 'Unmapped HDMI';
  check(!media().appId && !media().title && !media().context, 'unknown input');
  tv.state = 'off';
  check(!media().dest && !media().appId && !media().title && !media().playing, 'off');
}"""


def check_media(browser, path):
    """Replay app, title and episode changes arriving in different orders."""
    page = make(browser, path, 412, 808)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    # Run the entire sequence on one page. Starting fresh between reports would hide a stale
    # title.
    page.evaluate(CHECK)
    assert not errors, errors
    page.close()
    print(
        path.name, "PASS app launches, delayed reports, episodes, Cast, HDMI and tuner"
    )


if __name__ == "__main__":
    with sync_playwright() as pw:
        b = launch(pw)
        for name in sys.argv[1:] or [
            Path(__file__).resolve().parents[1] / "docs/index.html"
        ]:
            check_media(b, Path(name).resolve())
        b.close()
