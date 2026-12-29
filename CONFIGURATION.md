# Configure Ensemble 0.13.0

**Edit your private copy in `/config/custom_components/ensemble/userdata/`.** Some editors call the same root `/homeassistant`. Changes inside `defaults/` are replaced on update. Export a backup before editing. Choose **Apps → Backstage → Reload configuration** when finished.

## Where each setting belongs

| Path under userdata | Purpose |
| --- | --- |
| `config/common.yaml` | Schema version, home, swipe order, return timeout, weather, app catalog, appearance and binary-light exceptions |
| `config/scenes/<id>.yaml` | One scene with its areas, Nearby order, artwork, light settings, optional sensors, fan and entertainment equipment |
| `config/rooms.yaml` | All Rooms artwork and optional area icons |
| `config/security.yaml` | Security artwork and contact history duration |
| `config/apps.yaml` | App groups, links, Calendar and Atmosphere |
| `backgrounds/` | Local still photos. Use a filename such as `living.webp` in YAML. |
| `logos/` | Optional user-supplied service art, keyed by catalog ID |
| `config/marks.yaml` | Optional advanced local artwork overrides. Most users can omit this file. |

[Complete fictional example](examples/demo/config/) · [Prepare Home Assistant](HOME_ASSISTANT_SETUP.md) · [Icons](ICONS.md)

## Rehearsal

No configuration file is required. On a starter installation, **Get started** requests one local check. With a configured dashboard, choose **Apps → Backstage → Rehearsal**. The same link appears in Home Studio. For an indexed profile, open Rehearsal directly from Backstage.

- **Review current dashboard** compares saved assignments with the current inventory. Check affected scenes first. Available devices are suggestions and stay outside their saved scenes.
- **Preview a fresh setup** builds a temporary list of up to four scenes. Try the tiles, choose a primary fan or display, or confirm a light group for this preview. **All Rooms** follows physical areas. Opening a room leaves the first scene unchanged. **Open this scene first** changes the temporary order.
- **Whole-home checklist** separates unresolved choices, offline controls and optional improvements. An entity’s own area takes precedence over its device’s area. Choose a relevant area in Home Assistant and recheck. Floors are optional. Keep existing entity IDs.
- **Exit preview** drops temporary choices. Rehearsal only runs on request. To use a suggestion, exit the preview and configure it separately in Home Studio or Home Assistant.

## Home Studio

For a fresh home, choose **Set up manually** on Welcome. On an existing dashboard, open **Apps → Backstage → Home Studio**. Run Home Check first. Select one or several physical areas. Choose the primary area for readings and fans. Include individual lights or organize them by zone. Configure only the entertainment equipment you use. A named, protected HDMI input can represent a console without remote controls. Use the automatic adapter only when the TV can select inputs. When creating multiple scenes at once, add entertainment to each scene afterward.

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

Use temperature and humidity sensor entities for thermostat readings. Scene overrides affect that scene. Atmosphere reads area assignments. AIR-1 devices supply air quality only. A room can have climate data without air quality, or vice versa. Dew point needs both readings. Graphs require recorder history. A room chart opens at 72 hours, a floor at 7 days and an air reading at 24 hours. Change the visible range temporarily using the chart buttons. Tap or drag to inspect the nearest recorded hour. The chart uses the dates with readings, leaves gaps where history is missing and shows the outdoor series as a dotted line when available. A reused sensor appears once per plot. Air quality summaries show CO₂, VOC and PM₂.₅ mass concentration. Additional readings, including AQI, are available in the room.

## Weather

Tap Weather to see current conditions, hourly readings and up to seven daily forecasts. Tap the current conditions for more information. Swipe the hourly strip or use the arrows. Each provider determines which observations and forecasts are available.

In an area profile, an administrator can hold the location under **Weather** or focus it and press Shift+F10. Select a forecast source, enter a shared display label or choose **Use automatic location**. Review and save to apply the change for everyone. These options also appear in Home Studio. A label change keeps the same forecast. Choosing a new source clears the previous label.

The optional `weather_location` field belongs beside `weather` under `ensemble` in `config/common.yaml`. It accepts a single line of up to 80 characters. An empty or omitted label uses the provider’s city or locality with its region when available. Without geographic information the heading reads **Home forecast**. Ensemble does not use the Home Assistant instance name or look up coordinates.

## Optional settings in 0.12.0b1

Existing schema 3 profiles need no conversion. Merge individual settings into the indicated sections if you want to override the defaults. Each example shows part of an existing file. Preserve its other keys, including the page order and calendars.

In `config/common.yaml` under `ensemble`, use the existing navigation block.

```yaml
  navigation:
    resume_minutes: 30
```

The timer starts when you leave. A return restores the previous page and keeps the previous scene for Home. Zero always returns home and -1 always resumes. A requested starting page takes priority if accessible. Open sheets and commands are never replayed. The browser stores page identifiers and departure time separately by signed-in user and dashboard. Remote gestures give visual feedback. The legacy `feedback.haptics` setting is accepted and ignored.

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

In Atmosphere, tap a room to see its measurements and select one for a 24-hour preview. Open its full chart or tap the chart icon next to a floor. Select **24 Hours**, **7 Days**, **Last Month** or **Custom**. Last Month covers the last 720 hours. A configured 72-hour range opens as Custom. Tap the date range to select a start and end on the calendar. Both dates are included in Home Assistant’s time zone. Selections last for that open chart.

One room shows its low, average and high. Two or three rooms have separate colored lines. For four or more rooms, the shaded band spans the room readings at each hour. Tap a room to highlight its line in gold. **All lines** lets you hide and show individual traces. **Room range** restores the band. **+ Outside** adds a compatible outdoor reading as a dotted line, excluded from indoor statistics. Tap, drag or use the arrow keys to compare readings for one hour. Reset returns to the latest sample. Missing readings leave gaps.

Allowed range choices are `24h`, `72h`, `7d` and `30d`. If omitted, `climate` inherits `history_hours`. The other two use their own defaults. The legacy fixed comparison is retired in area profiles.

## Lighting and fans

Double-tap the scene’s **Lights** tile or focus it and press Shift+F10 to open the lighting controls. **Scene Lights** counts only the lights assigned to this scene. **Other Lights** appears when additional lights are visible in the same areas. You can control them individually. All Rooms and What’s On include eligible lights from both sections.

**Unavailable** means a device is offline or has an unknown state. **View only** indicates a control restriction. **Check setup** means the group needs a configuration review. A disabled group can still have a working disclosure arrow. Open it to inspect individual devices. In the scene menu, a room heading expands its controls without sending a device command.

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
- Tap a light to toggle it. Tap a group to apply its defaults when all members are off, or to turn them all off when any are on. Double-tap a light or group for its controls.
- Hold to see the current percentage. Slide vertically on the scene tile or horizontally along a light, zone or group row. Each drag starts at the current level wherever you touch. Changes go to Home Assistant as you drag. Release to confirm the last level.
- Dimming affects active dimmers only. When the entire group is off, sliding up from zero brings up the dimmers with an enabled default. Lights set to `keep` or `'off'` stay off. A stationary hold sends no command.
- The relative slider preserves the mix of active dimmers. A positive minimum keeps a light at that floor during group dimming. Explicit off still works. Use the same bounds everywhere the light appears. Native recall is controlled by the dimmer.
- If a relay advertises brightness, list its entity ID in `ensemble.on_off_only` in common.yaml. Omit brightness limits and use only on/off, keep or full output. Fans use an on/off control. Set `fan: fan.ceiling` for a featured fan.
- A zone's short `name` stays local to the scene. All Rooms uses the HA name in the room context. Scene commands and moods leave **Other Lights** alone. Check **Available to add** in Backstage.
- A [Home Assistant light group](HOME_ASSISTANT_SETUP.md#light-groups) can supply one control for several bulbs. Review **Backstage → Needs attention** for unresolved assignments. A corrected assignment clears on refresh.

## Apps, permissions and security

The household view shows populated Residence and Lifestyle sections. The existing Management configuration supplies administrator functions inside Backstage. Use one local `path` or a built-in `sheet` per entry. Only Home Assistant administrators see Backstage and its Home Assistant shortcut. Ensemble uses the signed-in Home Assistant identity. Hiding the header is cosmetic and grants no access.

Add the calendars your household is intended to see under `ensemble.apps.calendar.entities`, for example `[calendar.household]`. The default view is `listWeek`. An empty list shares no events. The live dashboard uses the native calendar card. The offline demo uses sample events.

Security is read-only. Visible, assigned binary sensors supply doors, windows, garage doors, smoke and carbon monoxide, water leaks and occupancy. Generic opening and motion are ignored. Occupancy uses the sensor's own area override first. One active sensor means occupied. All must report off for clear. Remaining cases are unknown. Set `ensemble.security.max_age_hours` in security.yaml to change the 48-hour recent-history window. The dashboard supplements existing monitoring and alerts.

Active contacts also appear above the full grouped inventory. The total counts each contact once. Recent Activity uses a background Recorder query filtered to permitted entities, and shows confirmed live changes while history loads. Filters select access, safety or occupancy without another request. The count includes every matching change. Consecutive openings or closings of different contacts of the same type in the same room can share an entry within five minutes. Tap that entry to see each time. Occupancy and safety changes always appear separately.

**Duration** and **Since** use a confirmed state transition. For Occupancy, Ensemble checks retained Recorder history beyond the timeline window for both occupied and clear intervals, including individual sensors. The room clock continues when sensors overlap and one remains active. A sensor coming back online does not by itself establish a start time. **Time unknown** means the available evidence cannot establish a transition. Check Recorder retention and exclusions if a time is missing. An offline sensor shows **Unavailable**.

## Entertainment and local logos

- **Entertainment** is optional. For manual TV input use `adapter: player` with one or two player and remote pairs. Keys are `apple` and `appleRemote`, or `google` and `googleRemote`. For automatic LG selection use `adapter: lg` with `tv` and unique `ports` per player and input. Use `live` for tuner controls. Define other inputs with `name`, `icon` and `protect` in `inputs`. Set `preferred` to the configured player keys in order. An eligible active player wins. `wakePlayers` allows player-only wake. Specify `wakeProxy` for a cold non-player input or leave the default `manual`. The display is checked again before switching. A missing confirmation stops launch.
- **TV wake** is opt-in. In an LG scene's existing `ensemble.scene.av` block set `wakeWhenUnavailable: true` only when a configured player can wake the display over HDMI-CEC. The default is false. Starting an activity wakes its player or the configured `wakeProxy`, waits for the display, checks the input and then opens the app. An unavailable TV stays unconfirmed. Off cancels a pending launch. A slow request shows progress after three seconds. The remote opens only on the initiating display.
- **Power and signals** require explicit mappings. The optional `standbyOnDisconnect` flag defaults to false. Only use it when a confirmed awake display reliably disconnects after its off command. An already unavailable device stays unconfirmed. Set `soundbar` only for a separate HA player or configured IR remote. Incoming AirPlay and Cast need a verified signal or exact receiver IDs. A playing state alone will not trigger a switch. `catalog` rows hold display name, Apple source and Google package in that order. `googleApps` is per scene. Optional graphics live in `config/marks.yaml` under the ensemble key. Schema 3 loads the file when present. Older indexed profiles use their index. To disable it in schema 3, keep that file outside config. `tile_colors` uses six-digit hex colors. Omit `artwork` for plain labels. Only use cleared artwork.

### Remote and playback

**Volume.** Set **Audio player** in the scene’s Entertainment settings in Home Studio. Choose a separate player or leave **TV when supported** selected. The corresponding optional YAML key is `ensemble.scene.av.soundbar.player`. A configured player or infrared remote takes priority, even during an outage. Only scenes without an audio mapping use their own mapped TV. After turning the TV on, check the volume row in Entertainment and Remote.

- A device with absolute volume control and a reported level gets a synchronized slider. The level follows Home Assistant, including physical remote changes.
- A device that supports volume steps only gets a centered slider. Drag left to lower the volume or right to raise it. The number shows how many steps will be sent on release, up to five in either direction. Return to center to cancel. The slider centers again after each gesture. If the device reports a level, the idle readout shows it. Otherwise, “0 steps” means no adjustment is pending. It says nothing about the loudness.
- A speaker button appears for supported mute commands. An infrared remote uses only its configured keys.
- Unavailable feedback temporarily disables the affected controls. Devices without volume support have no volume row.

**Search.** With Remote open on the active Apple TV, select a search field on the TV. Ensemble looks for a single readable, enabled Apple TV keyboard focus sensor on the same device and integration entry. A renamed sensor still works. An excluded sensor stays excluded. If the phone keyboard stays closed, tap the text field. Dismissing the panel keeps it closed until focus returns or you reopen it. An explicit focus-off signal pauses Send.

For Google TV or a player without focus feedback, select the search field on the TV first and tap the Remote keyboard button. A failed send keeps your draft for retry on the same player. Changing players clears it. Use this feature only for searches. Keep passwords and sensitive text out of TV search.

**Now Playing.** Scene, Remote and details use the current app or a source icon. During a switch, the new selection replaces the previous program until fresh details arrive. Administrators can inspect technical connections in Backstage under the scene’s inventory. Devices keeps controls and reports connection problems on the affected card.

Each catalog key in `common.yaml` has three values in order, the display name, Apple source and Android package ID. Leave unavailable destinations empty. Use the actual TV source strings.

**Optional household artwork.** Public streaming tiles show the app name. The small playback tile uses a waveform, a TV or a broadcast symbol. An existing private profile can still supply its own images. You can add one service at a time.

The steps below apply to schema 3 area profiles. If your profile has a `config/index.yaml` file, it uses the older indexed format. That format reads `config/marks.yaml` when `include_marks` is enabled in the index. It does not scan the logos folder.

1. Find the service key in the catalog. For example, the key for YouTube in the demo is `youtube`.
2. Save one still PNG, WebP or JPEG in `userdata/logos/` using that key, such as `youtube.png`. Use artwork you have permission to use. The launcher extends a solid background into the margins. Transparent artwork keeps the configured tile color.
3. Optionally add a square companion such as `youtube-icon.webp`. Now Playing, Remote and expanded details prefer the square file, then the ordinary logo. A square file by itself leaves the launcher text intact.
4. Reload the profile after adding or removing files. To restore neutral icons, remove the corresponding local artwork, including any overrides in `config/marks.yaml`, then reload.

Existing `marks.yaml` wordmarks and player paths still work. Without an app logo, a configured player path takes priority over the generic player symbol. Keep artwork in the private profile and its backups. Do not commit it to the public repository.

## Profile management and updates

**Export ZIP** saves the local profile including settings and images. Treat the unencrypted ZIP as private. **Import ZIP** lets an administrator review a replacement before applying it. Review the household access change and device assignments. Cancel leaves the active setup untouched. **Automatic backups** offers review, restore and original downloads.

New profiles use schema 3. Existing indexed profiles retain schema 2, their explicit labels, access rules and identifiers. A schema 1 profile first upgrades to schema 2 with a verified backup. Installing the new code does not silently opt an existing household into discovery. To adopt schema 3, prepare a separate complete profile using the example, check its entity IDs and permissions, then import it. Simply deleting the old index breaks the old format. Never merge the two layouts in one folder.

## Storage and rollback

Backups are private ZIPs in `/config/.storage/ensemble_profiles/`. Ensemble retains five pre-migration copies and five recent import or restore copies. They survive entry removal. Keep an independent copy away from the host. Never commit a profile or a backup to a repository.

For a settings rollback, review a backup and select **Restore profile**. For an older integration release, first download the matching original backup. Version 0.12.0b1 rejects the optional `weather_location` field. Restore its matching profile before restarting that version. Version 0.11.0 cannot load a profile that contains `navigation.sidebar`. Keep the integration entry installed to retain its stores. Stop HA before manually replacing files. Restore the prior code and matching `userdata/` together, restart HA and refresh the browser. If the UI is unavailable, restore a full HA backup or use your saved files. A forward migration will run again if this release loads a schema 1 profile.

For manual staging, run `python tools/stage_upgrade.py OLD_COMPONENT NEW_STAGING_DIRECTORY` on a copy with PyYAML installed. The script creates `backup/ensemble` and `candidate/custom_components/ensemble`. It leaves indexed data intact for migration at HA startup. Review the candidate before replacing any code.

HA stores shared favorites. Area profiles use Recorder for historical transitions and keep recent live feedback in memory. Indexed profiles retain their legacy last-change store. Obsolete entries are pruned on reload, expired transitions are hidden immediately and cleanup also runs hourly when idle. Removing the integration entry clears the HA stores. It leaves the user files intact. Execution history is bounded in memory and clears on reload of the integration entry or restart. The dashboard’s configuration reload is a separate operation. Keep issue titles, screenshots, traces and generated checklists private.
