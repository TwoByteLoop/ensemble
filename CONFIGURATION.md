# Configure Ensemble 0.12.0b1

**Edit your private copy in `/config/custom_components/ensemble/userdata/`.** Some editors call the same root `/homeassistant`. Changes inside `defaults/` are replaced on update. Export a backup before editing. Choose **Apps → Backstage → Reload configuration** when finished.

## Where each setting belongs

| Path under userdata | Purpose |
| --- | --- |
| `config/common.yaml` | Schema version, home, swipe order, return timeout, haptics, weather, app catalog, appearance and binary-light exceptions |
| `config/scenes/<id>.yaml` | One scene with its areas, Nearby order, artwork, light settings, optional sensors, fan and entertainment equipment |
| `config/rooms.yaml` | All Rooms artwork and optional area icons |
| `config/security.yaml` | Security artwork and contact history duration |
| `config/apps.yaml` | App groups, links, Calendar and Atmosphere |
| `backgrounds/` | Local still photos. Use a filename such as `living.webp` in YAML. |
| `logos/` | Optional user-supplied service art, keyed by catalog ID |
| `config/marks.yaml` | Optional advanced local artwork overrides. Most users can omit this file. |

[Complete fictional example](examples/demo/config/) · [Prepare Home Assistant](HOME_ASSISTANT_SETUP.md) · [Icons](ICONS.md)

## Home Studio

For a fresh home, open **Apps → Backstage → Home Studio**. Run Home Check first. Select one or several physical areas. Choose the primary area for readings and fans. Include individual lights or organize them by zone. Configure only the entertainment equipment you use. A named, protected HDMI input can represent a console without remote controls. Use the automatic adapter only when the TV can select inputs. When creating multiple scenes at once, add entertainment to each scene afterward.

Review the household effect before saving. A stale review must be reopened. Edited YAML is serialized again, so keep an export if comments or formatting matter. Untouched files retain their original bytes. Removed scenes become inactive files. Reuse a different ID when adding a replacement. The first guided save from the starter enables `navigation.sidebar`. Indexed profiles continue to use Profile Management.

All Rooms follows the actual area and user permissions. Hiding a scene shortcut does not revoke access. Assign the individual Ensemble label to an outlet or a dedicated running binary sensor before using it in the inventory. Use Ensemble Exclude to omit eligible devices. The dashboard never interprets power consumption as a running appliance.

## Sidebar access

A fresh installation starts with an administrator-only Ensemble sidebar entry. After setup, a profile with no explicit sidebar preference keeps that installation’s original route. This choice is stored in the Home Assistant integration entry. A profile import leaves the imported files unchanged. Restoring the starter restricts the panel to administrators again.

An existing dedicated dashboard keeps its route. If Ensemble first sees a configured installation without a saved starter preference, it assumes the existing dashboard is in use. To add or recover a missing sidebar entry on a schema 3 installation, set `sidebar: true` in the existing `ensemble.navigation` block of `config/common.yaml`. If another panel already owns the route, Ensemble leaves that panel alone.

Set `sidebar: false` only after verifying a separate dashboard works. After changing a sidebar setting, reload the integration entry in Home Assistant or restart Home Assistant, then refresh the client. Check the result with each account. **Reload configuration** in Backstage validates the profile, but registering a previously absent route requires integration setup. Version 0.11.0 rejects the sidebar key. Use the original profile when rolling back.

## Add a first scene to the neutral starter

1. In Home Assistant, check the area name and the entity ID of one visible light. Assign floors and areas before continuing.
2. Create `userdata/config/scenes/reading.yaml`. The filename supplies the ID. Replace the area and entity below. The supplied starter image lets you test before choosing a photo.

```yaml
ensemble:
  scene:
    title: Reading Room
    areas: [Living Room]
    background: welcome.webp
    lights:
      - entity: light.reading_lamp
        calm: 30
        movie: 'off'
```

3. In the existing `userdata/config/common.yaml`, keep `schema_version: 3`, appearance and other settings. Change the navigation block under `ensemble`.

```yaml
  navigation:
    home: reading
    swipe_order: [reading, apps]
    dock: [home, apps]
```

4. Reload as an administrator. Verify the assigned area, the discovered controls and each user's HA permissions before operating equipment. This step enables automatic discovery for the profile. Keep Apps and the setup entry available for future edits.

## Pages and ordering

Use lowercase IDs with underscores. The only page list is `navigation.swipe_order`. The utility IDs `rooms`, `apps` and `security` load their respective top-level YAML files. Other IDs load `scenes/<id>.yaml`. The selected home must be in the list. A scene file omitted from the list is inactive. To rename a heading, change its title. To change an ID, rename the file and update references together. Keep the same name for your background file if you like.

For a full profile, set `swipe_order: [mainstay, retreat, study, lounge, rooms, apps, security]`. The default dock has Home, All Rooms, Apps and Security. Nearby follows the order in each scene.

## Areas, readings and icons

List actual HA area names or IDs in `areas`. The first area supplies the floor and default readings. For each metric, Ensemble uses the assigned HA area sensor or a single eligible candidate. Ambiguous or missing readings stay blank. Select a preferred sensor in HA to resolve ambiguity. The following optional scene settings let more than one scene use the same source.

```yaml
    sensors:
      temperature: sensor.hall_temperature
      humidity: sensor.hall_humidity
      illuminance: sensor.reading_light_illuminance
```

Use temperature and humidity sensor entities for thermostat readings. Scene overrides affect that scene. Atmosphere reads area assignments. AIR-1 devices supply air quality only. A room can have climate data without air quality, or vice versa. Dew point needs both readings. Graphs require recorder history. A room chart opens at 72 hours, a floor at 7 days and an air reading at 24 hours. Change the visible range temporarily using the chart buttons. Tap or drag to inspect the nearest recorded hour. The chart uses the dates with readings, leaves gaps where history is missing and shows the outdoor series as a dashed line when available. A reused sensor appears once per plot. Air quality summaries show CO₂, VOC and PM₂.₅ mass concentration. Additional readings, including AQI, are available in the room.

## Optional settings in 0.12.0b1

Existing schema 3 profiles need no conversion. Merge individual settings into the indicated sections if you want to override the defaults. Each example shows part of an existing file. Preserve its other keys, including the page order and calendars.

In `config/common.yaml` under `ensemble`, use the existing navigation block and a sibling feedback block.

```yaml
  navigation:
    resume_minutes: 30
  feedback:
    haptics: false
```

The timer starts when you leave. A return restores the previous page and keeps the previous scene for Home. Zero always returns home and -1 always resumes. A requested starting page takes priority if accessible. Open sheets and commands are never replayed. The browser stores page identifiers, departure time and the haptic preference separately by signed-in user and dashboard. Under Entertainment → Devices choose Default, On or Off. Feedback requires a compatible host. Visual feedback works independently.

In `config/apps.yaml`, adjust the existing `ensemble.apps.atmosphere` block.

```yaml
    atmosphere:
      history_hours: 72
      chart_ranges:
        climate: 72h
        comparison: 7d
        air_quality: 24h
      outside: Outside
```

In Atmosphere, open a room and select a measurement for its 24-hour trend. Open the full chart for **24 Hours**, **3 Days**, **7 Days**, **Last Month** or **Custom**. Last Month rolls over 720 hours. Custom includes both dates in the Home Assistant time zone. Floor comparisons start indoors. Use **+ Outside** for a compatible trace. Gaps indicate absent data. Custom selections last for that open chart.

Allowed range choices are `24h`, `72h`, `7d` and `30d`. If omitted, `climate` inherits `history_hours`. The other two use their own defaults. The legacy fixed comparison is retired in area profiles.

## Lighting and fans

Hold the scene’s Lights tile or focus it and press Shift+F10 to open the lighting controls. **Unavailable** means a device is offline or has an unknown state. **View only** indicates a control restriction. **Check setup** means the group needs a configuration review. A disabled group can still have a working disclosure arrow. Open it to inspect individual devices. In the scene menu, a room heading expands its controls without sending a device command.

Use one row per light. A scene can have an ordinary `lights` list or named `zones`. Use zones when several sections share one HA area. These snippets go inside `ensemble.scene`.

```yaml
    zones:
      Theater:
        - entity: light.screen_wash
          name: Lights 1
          min: 8
          max: 85
          default: 60
          calm: 20
          movie: 'off'
      Wet Bar:
        - entity: light.bar
          name: Lights
          calm: 35
          movie: 10
```

- Omit `default` for native device memory. Ensemble sends a plain turn-on command. The dimmer decides what it remembers, including physical changes and previous moods.
- Set an explicit percentage from 1 to 100, or use `'off'`, `'on'` or `keep`. Missing Calm, Movie or Focus values leave the light alone. A mood appears when at least one row sets a value for it. Max uses full brightness subject to the light's limit.
- Tap a light to toggle it, or drag across its row to set brightness even when it starts off. Drag vertically on the scene tile. Drag horizontally on a group or zone row. Tap the group to turn all members off when any is on, or to apply defaults when all are off. Dragging an inactive group leaves it off.
- The relative slider preserves the mix of active dimmers. A positive minimum keeps a light at that floor during group dimming. Explicit off still works. Use the same bounds everywhere the light appears. Native recall is controlled by the dimmer.
- If a relay advertises brightness, list its entity ID in `ensemble.on_off_only` in common.yaml. Omit brightness limits and use only on/off, keep or full output. Fans use an on/off control. Set `fan: fan.ceiling` for a featured fan.
- A zone's short `name` stays local to the scene. All Rooms uses the HA name in the room context. Unassigned lights stay out of custom zones and their group commands. Check **Available to add** in Backstage.

## Apps, permissions and security

The household view shows populated Residence and Lifestyle sections. The existing Management configuration supplies administrator functions inside Backstage. Use one local `path` or a built-in `sheet` per entry. Only Home Assistant administrators see Backstage and its Home Assistant shortcut. Ensemble uses the signed-in Home Assistant identity. Hiding the header is cosmetic and grants no access.

Add the calendars your household is intended to see under `ensemble.apps.calendar.entities`, for example `[calendar.household]`. The default view is `listWeek`. An empty list shares no events. The live dashboard uses the native calendar card. The offline demo uses sample events.

Security is read-only. Visible, assigned binary sensors supply doors, windows, garage doors, smoke and carbon monoxide, water leaks and occupancy. Generic opening and motion are ignored. Occupancy uses the sensor's own area override first. One active sensor means occupied. All must report off for clear. Remaining cases are unknown. Set `ensemble.security.max_age_hours` in security.yaml to change the 48-hour recent-history window. The dashboard supplements existing monitoring and alerts.

Active contacts also appear above the full grouped inventory. The total counts each contact once. Recent Activity uses a background Recorder query filtered to permitted entities, and shows confirmed live changes while history loads. Filters select access, safety or occupancy without another request. Unknown intervals and initial values never count as confirmed transitions. Missing history can indicate an unavailable Recorder, entity exclusions or retention limits.

## Entertainment and local logos

- **Entertainment** is optional. For manual TV input use `adapter: player` with one or two player and remote pairs. Keys are `apple` and `appleRemote`, or `google` and `googleRemote`. For automatic LG selection use `adapter: lg` with `tv` and unique `ports` per player and input. Use `live` for tuner controls. Define other inputs with `name`, `icon` and `protect` in `inputs`. Set `preferred` to the configured player keys in order. An eligible active player wins. `wakePlayers` allows player-only wake. Specify `wakeProxy` for a cold non-player input or leave the default `manual`. The display is checked again before switching. A missing confirmation stops launch.
- **TV wake** is opt-in. In an LG scene's existing `ensemble.scene.av` block set `wakeWhenUnavailable: true` only when a configured player can wake the display over HDMI-CEC. The default is false. Starting an activity wakes its player or the configured `wakeProxy`, waits for the display, checks the input and then opens the app. An unavailable TV stays unconfirmed. Off cancels a pending launch. A slow request shows progress after three seconds. The remote opens only on the initiating display.
- **Power and signals** require explicit mappings. The optional `standbyOnDisconnect` flag defaults to false. Only use it when a confirmed awake display reliably disconnects after its off command. An already unavailable device stays unconfirmed. Set `soundbar` only for a separate HA player or configured IR remote. Incoming AirPlay and Cast need a verified signal or exact receiver IDs. A playing state alone will not trigger a switch. `catalog` rows hold display name, Apple source and Google package in that order. `googleApps` is per scene. Optional graphics live in `config/marks.yaml` under the ensemble key. Schema 3 loads the file when present. Older indexed profiles use their index. To disable it in schema 3, keep that file outside config. `tile_colors` uses six-digit hex colors. Omit `artwork` for plain labels. Only use cleared artwork.

Each common.yaml catalog key maps to three values in order, the display name, Apple source and Android package ID. Leave unavailable destinations empty. Use the actual TV source strings. The public menu uses original text treatments. To use your own art, put one still PNG, WebP or JPEG named after the service key in `userdata/logos/`, for example `youtube.png`. Use artwork you have permission to use. Reload the profile. Remove the file to restore the profile's built-in appearance.

## Profile management and updates

**Export ZIP** saves the local profile including settings and images. Treat the unencrypted ZIP as private. **Import ZIP** lets an administrator review a replacement before applying it. Review the household access change and device assignments. Cancel leaves the active setup untouched. **Automatic backups** offers review, restore and original downloads.

New profiles use schema 3. Existing indexed profiles retain schema 2, their explicit labels, access rules and identifiers. A schema 1 profile first upgrades to schema 2 with a verified backup. Installing the new code does not silently opt an existing household into discovery. To adopt schema 3, prepare a separate complete profile using the example, check its entity IDs and permissions, then import it. Simply deleting the old index breaks the old format. Never merge the two layouts in one folder.

## Storage and rollback

Backups are private ZIPs in `/config/.storage/ensemble_profiles/`. Ensemble retains five pre-migration copies and five recent import or restore copies. They survive entry removal. Keep an independent copy away from the host. Never commit a profile or a backup to a repository.

For a settings rollback, review a backup and select **Restore profile**. For an older integration release, first download the matching original backup. Version 0.11.0 cannot load a profile that contains `navigation.sidebar`. Keep the integration entry installed to retain its stores. Stop HA before manually replacing files. Restore the prior code and matching `userdata/` together, restart HA and refresh the browser. If the UI is unavailable, restore a full HA backup or use your saved files. A forward migration will run again if this release loads a schema 1 profile.

For manual staging, run `python tools/stage_upgrade.py OLD_COMPONENT NEW_STAGING_DIRECTORY` on a copy with PyYAML installed. The script creates `backup/ensemble` and `candidate/custom_components/ensemble`. It leaves indexed data intact for migration at HA startup. Review the candidate before replacing any code.

HA stores shared favorites. Area profiles use Recorder for historical transitions and keep recent live feedback in memory. Indexed profiles retain their legacy last-change store. Obsolete entries are pruned on reload, expired transitions are hidden immediately and cleanup also runs hourly when idle. Removing the integration entry clears the HA stores. It leaves the user files intact. Execution history is bounded in memory and clears on reload of the integration entry or restart. The dashboard’s configuration reload is a separate operation. Keep issue titles, screenshots, traces and generated checklists private.
