# Ensemble releases

## 0.11.0

- Dim directly on a light tile or row. Group dimming preserves the active mix and leaves binary controls alone. A single active light now makes the whole group eligible for Off.
- Resume the previous page when returning from another dashboard. The default timeout is 30 minutes per user and browser.
- Locate open sensors by area and review confirmed changes over the last 48 hours using Home Assistant Recorder. Filter the timeline by category. Occupancy remains aggregated by area.
- Compare climate readings on aligned tables and inspect hourly traces over 24 hours, 72 hours, 7 days or 30 days. The fixed Attic and Outside comparison has been removed from area profiles.
- Read longer titles, inspect Now Playing from the remote and enable optional haptic feedback. Off cancels a pending launch. Compatible displays can opt in to player-assisted wake.
- Retain Home Assistant names and identifiers while using concise control labels. Unassigned rooms remain available without increasing the floor count.

**Upgrade** — Keep your existing profile. The integration reads optional settings without rewriting schema 3 YAML. See [Configuration](CONFIGURATION.md#optional-settings-in-0110) for defaults and overrides.

## 0.10.0

Initial public release with scene navigation, area discovery, lighting presets, entertainment, Atmosphere, security, app groups and profile management.
