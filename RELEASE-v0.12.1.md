# Ensemble v0.12.1

**Maintenance update for Home Assistant Core 2026.12.3 or later.** Keep your existing profile. No new configuration is required.

## What changed

- Now Playing, Remote and playback details use neutral symbols when a household supplies no artwork. The public dashboard no longer bundles streaming-service or player logos. Cast and AirPlay use neutral screen-sharing symbols.
- Streaming app names, input selection, remote commands, gestures and control positions stay the same.
- Your own logos, square playback icons and existing player drawings still work. If you supplied a square icon, playback uses it first. See [local artwork settings](CONFIGURATION.md#entertainment-and-local-logos).
- The public demo and README preview show the new symbols. Release checks now verify the public images, inline drawings, example files and demo data. These checks run during development and release validation.

## Update

1. Back up Home Assistant and save the previous component with its matching `userdata/` folder. Administrators can also use **Apps → Backstage → Profile Management → Export ZIP**. Keep the backup private.
2. Select **v0.12.1** in HACS. Leave your current household profile in place. Importing a profile replaces settings and images.
3. Restart Home Assistant and reopen the dashboard. Confirm **0.12.1** under **Backstage → About**. Check Now Playing, Remote, playback details and your saved artwork.

For a manual update, stop Home Assistant, replace the component with a clean copy of `custom_components/ensemble/` from this tag and restore the saved `userdata/` directory inside it. For a new installation, follow the [quick start](QUICK_START.md).

## Rollback

Restore v0.12.0 with its matching profile and restart Home Assistant. Keep the integration entry installed. Refresh the client and check the version. A profile restore alone does not change the installed code.

See the [regression record](tests/RESULTS.md) and [privacy guidance](SECURITY.md).
