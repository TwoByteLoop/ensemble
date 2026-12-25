# Editing a profile

All paths here are relative to `/config/custom_components/ensemble/userdata/`. Edit through File editor or Studio Code Server. Save all related changes together, then use **Apps → Setup & Diagnostics → Reload configuration** or **Developer Tools → Actions → Ensemble → Reload configuration**. A reload validates the candidate before replacing the running configuration. On an invalid reload, correct the file named in Repairs and retry. A bad first boot requires a correction on disk and a retry of the integration entry. Changes to Python or the shipped browser module require a Core restart and browser refresh.

## Where every change goes

The full configuration path is `/config/custom_components/ensemble/userdata/config/`. Make edits in this directory on your Home Assistant instance. The first confirmed setup creates an administrator-only Apps page. Other pages appear when you add them to the index and navigation. Avoid editing `defaults/`, the bundled JavaScript or the Python code to configure a home.

| Relative to `userdata/` | What belongs here |
| --- | --- |
| `config/index.yaml` | Schema version, stable scene IDs mapped to file stems, enabled utilities and optional `include_marks: true` for marks.yaml |
| `config/common.yaml` | Home, swipe order, dock, access roles, label name, weather, display preferences and app catalog |
| `config/<scene>.yaml` | One scene’s title, floor, control areas, lighting circuits and levels, fan, readings, devices and AV routes |
| `config/rooms.yaml` | Optional All Rooms aliases, exclusions, floor order and icons |
| `config/apps.yaml` | Shortcuts, Setup & Diagnostics, climate and air sources |
| `config/security.yaml` | Optional read-only contact, water, safety and occupancy groups |
| `config/marks.yaml` | Optional approved artwork when enabled in the index |
| `backgrounds/` | Private local WebP, JPEG or PNG images. Use the filename in YAML. |

See [the fictional examples](examples/demo/config/) for complete scenes. For example, [The Mainstay](examples/demo/config/mainstay.yaml) has two lighting zones, [The Retreat](examples/demo/config/retreat.yaml) uses a player with manual input switching, [The Study](examples/demo/config/study.yaml) has no AV, and [The Lounge](examples/demo/config/lounge.yaml) uses multiple players. An area is a location in Home Assistant. A scene is a view that can combine multiple areas. Change only `title` to rename a scene without changing its ID or shortcuts.

### Example filenames and live configuration

| Public scene | ID kept across updates | Example YAML | Example image |
|---|---|---|---|
| The Mainstay | `atrium` | `mainstay.yaml` | `mainstay.webp` |
| The Retreat | `loft` | `retreat.yaml` | `retreat.webp` |
| The Study | `den` | `study.yaml` | `study.webp` |
| The Lounge | `studio` | `lounge.yaml` | `lounge.webp` |

An ID is the permanent key used by navigation and access rules. An entry such as `atrium: mainstay` in `config/index.yaml` loads `config/mainstay.yaml`. Change the title to rename a scene in the UI. When moving an existing file, change the right side of its index entry and update any affected background paths. None of these changes are required to upgrade.

### Local preflight and backup recovery

From a source checkout, run `python tools/generate_profile_check.py examples/demo` to see how the read-only checklist works. To check a private copy, pass its own profile directory instead. It must contain `config/index.yaml`. This optional utility requires PyYAML. Keep generated device lists private. Paste the output into Home Assistant’s Developer Tools → Template. It checks areas, labels and availability. No action calls are issued.

Administrators can download an original backup beside its entry in **Profile Management** even if its YAML or pictures fail review. A verified ZIP preserves the original bytes. Review validates whether the profile can be loaded now. Repair an invalid copy offline, then review it again before applying. Do not share the original ZIP in a support request.

## Add a first scene to the neutral starter

Keep the existing `config/apps.yaml` and `backgrounds/welcome.webp`. Use this as `config/index.yaml`.

```yaml
ensemble:
  schema_version: 2
  scenes:
    nook: reading
  utilities: [apps]
```

Replace only the `navigation` section under `ensemble` in `config/common.yaml`.

```yaml
navigation:
  home: nook
  swipe_order: [nook, apps]
  dock: [home, apps]
```

Create `config/reading.yaml`. This example has no device actions.

```yaml
ensemble:
  scenes:
    nook:
      title: Reading nook
      floor: East
      area: nook
      icon: sofa
      background: welcome.webp
      focus: 0
      focus_y: 50
      wide_y: 45
      layout: standard
      nearby: []
      readings: {}
```

Use a real HA area ID. Add, for example, `temperature: sensor.example_temperature` under `readings` only if that entity exists. Replace the empty mapping when adding children. A one-room home can omit the utility pages if reload remains available in HA. For ordinary accounts add allowed page IDs to a role before assigning it. Never copy an example role into a production profile without reviewing its controls.

### Add a light after verifying the first scene

Inside the same scene mapping as `title`, add the following keys. Replace both the area and entity ID with your own values. The scene area and the light’s effective HA area must agree for this single-area example.

```yaml
      controls: [lights]
      presets: [calm, max]
      lighting:
        light.example_lamp:
          name: Reading lamp
          area: nook
          zone: Reading
          dim: true
          starter: 70
          calm: 25
          max: 100
```

For an on/off switch exposed as a light, set `dim: false` and use only `0`, `100` or `null` for each level. Reload, then open **Apps → Setup & Diagnostics → Reading nook**. Confirm the ID and area before approving the label. Test one control and restore a preset before using a group action. Labeling affects visible targets, so review label membership and user permissions separately.

## Reference

- **Index** maps stable scene IDs to filenames without extensions. Use lowercase letters, digits and underscores. Start with a letter. Include each page once in `swipe_order`. Keep backup YAML outside `config/`. Optional utilities are `rooms`, `apps` and `security` with matching filenames and keys. Use `#ensemble-nook` for a direct scene link. A configured card `start` takes precedence on a new session.
- **Common** holds the entity label, optional `weather`, `appearance`, navigation, `access`, `ownership`, `catalog`. The Home label and icon are `home_label` and `home_icon` in navigation. Utilities use `title`, optional `short` and `icon`. Layout options are `wide`, `standard`, `compact` and `cinema`. Framing coordinates are percentages. Use local WebP, PNG or JPEG filenames under 12 MB. The endpoint checks the authenticated account and page.
- **Scene controls** use `controls: [lights, fan]`, `[lights, equipment]` or a subset, in order. Omit the list to infer lights and fan. `presets` is an ordered subset of `calm`, `focus`, `movie` and `max`. Each circuit needs `area`, `zone`, `name`, `dim`, `starter` and each selected preset. Use `0` for off, `100` for on and `null` to leave it unchanged. A negative level caps a dimmer that is already on. Set `dim: false` for binary switches even if HA advertises brightness. An active preset restores on a second tap unless a manual change has invalidated it.
- **All Rooms** lists directly labeled HA lights, fans and switches assigned to areas. Area IDs in `icons` and `names` override the defaults. `aliases`, `special` and `exclude` are optional. No service calls are inferred from an icon. Check the label review before approving any changes.
- **Apps** entries need a name, icon and exactly one local `path` or built-in `sheet`. Sheets are `active`, `climate`, `air`, `weather` and `setup`. Entries may be disabled or admin-only. In a climate row choose `temperature`, `thermostat` or `stem`. A stem expands to temperature and humidity sensor IDs. Explicit `humidity` overrides the derived value. Row `zone` overrides the optional group metadata. Mark at least two temperature rows `compare: true`. The comparison title derives from accessible rows unless `comparison_title` is set. `comparison_days` controls the data window and caption. Recorder retention determines available history.
- **Security** maps group IDs to binary sensors. Use `types` to choose `door`, `window`, `garage`, `occupancy`, `water`, `smoke` or `activity`. Unrecognized group IDs without an assigned type use active and inactive. Set `max_age_hours` for recent transitions. In `occupancy_sources` each area has a name and a list of nonoverlapping sensors. One active member means occupied, all confirmed off means clear and all other combinations mean unknown. Security is read-only.
- **Entertainment** is optional. For manual TV input use `adapter: player` with one or two player and remote pairs. Keys are `apple` and `appleRemote`, or `google` and `googleRemote`. For automatic LG selection use `adapter: lg` with `tv` and unique `ports` per player and input. Use `live` for tuner controls. Define other inputs with `name`, `icon` and `protect` in `inputs`. Set `preferred` to the configured player keys in order. An eligible active player wins. `wakePlayers` allows player-only wake. Specify `wakeProxy` for a cold non-player input or leave the default `manual`. The display is checked again before switching. A missing confirmation stops launch.
- **Power and signals** require explicit mappings. The optional `standbyOnDisconnect` flag defaults to false. Only use it when a confirmed awake display reliably disconnects after its off command. An already unavailable device stays unconfirmed. Set `soundbar` only for a separate HA player or configured IR remote. Incoming AirPlay and Cast need a verified signal or exact receiver IDs. A playing state alone will not trigger a switch. `catalog` rows hold display name, Apple source and Google package in that order. `googleApps` is per scene. Optional graphics live in `config/marks.yaml` under the ensemble key. Enable them with `marks: true` in the index. With marks disabled keep that file outside config. `tile_colors` uses six-digit hex colors. Omit `artwork` for plain labels. Only use cleared artwork.
- **Access** intersects HA permissions with role constraints. Administrators have setup access. User IDs map to roles through `access.users`. Roles list `pages`, `areas` and `controls`. Optional allowlists are `devices`, `apps` by menu title, `presets` and `activities` by ID, including the player, app, input, `audio` and quoted `'off'`. A missing allowlist means unrestricted within HA permissions. Empty lists allow nothing in that category. Restricted areas deny unassigned entities. `ownership` maps an unassigned entity to its intended area when needed. A registry area takes precedence. Household roles apply inside Ensemble and do not change HA-wide entity access.

## Profile Management

Sign in as a Home Assistant administrator and open **Apps → Setup & Diagnostics → Profile Management**. Keep the Apps utility and its `setup` item in your profile if you want access to this menu.

- **Export ZIP** saves the YAML and backgrounds on disk, including local edits. Validate your edits with **Reload configuration** before relying on an export. Treat every copy as private. The ZIP is unencrypted.
- **Import ZIP** accepts a trusted profile. Review the scene names, default role, controls and number of account overrides. Inspect the ZIP separately if you need to check individual entities. Cancel leaves the current settings alone. **Replace profile** replaces all YAML, access rules and images together and reloads the card. Review settings and device labels before controlling equipment.
- **Automatic backups** lists local copies by time. Tap a backup to review it. **Restore profile** saves the current files first, then loads the selected copy using the current schema. **Download original ZIP** saves the exact files in the earlier format. Use that option when preparing to downgrade.
- Validation checks files, image decoding, page references and configuration structure. It cannot establish that an appliance is wired as configured. Labels, users, integration entries, device registries, dashboards, favorites and history are outside the ZIP. Removing a scene may prune its stored favorites or transitions. Use a full HA backup for a complete reversal.

A ZIP must have `userdata/config/index.yaml` at its root, alongside the other YAML files under `userdata/config/` and pictures under `userdata/backgrounds/`. Avoid another enclosing folder, hidden operating-system files, links and encrypted archives. Profiles permit at most 192 files, 48 MB both in transit and unpacked, 512 KB per YAML file, and 12 MB per still image up to 24 megapixels. Keep unrelated files elsewhere. A lower server or proxy upload limit may apply.

## Automatic updates

The Marketplace and HACS use `hacs.json` to preserve `userdata` while replacing integration code. Back up both the whole installation and a separate copy of `userdata/` before switching installers. Restart HA after updating code. Refresh the dashboard once.

- New optional features use defaults in memory. Explicit values, including false, zero and empty lists, retain their meaning. The bundled starter and examples never overwrite an existing profile.
- On the first load of a schema 1 profile from 0.7 or 0.8, Ensemble validates a staged copy, writes and verifies a private backup, then atomically updates `config/index.yaml`. It changes `schema_version` to 2 and renames the optional `marks` key to `include_marks`. The artwork filename stays `marks.yaml`. Other files, local comments, scene IDs and display names stay intact. Subsequent loads leave current files unchanged.
- A failed validation preserves the previous files and the running profile on reload. After a cold start the entry may be unavailable until you resolve the error. Check **Settings → System → Repairs** and **Setup & Diagnostics → Execution History**. Correct the indicated settings, then reload or restart. A future schema is rejected. Unindexed installations require their matching earlier migration on a copy first.

## Storage and rollback

Backups are private ZIPs in `/config/.storage/ensemble_profiles/`. Ensemble retains five pre-migration copies and five recent import or restore copies. They survive entry removal. Keep an independent copy away from the host. Never commit a profile or a backup to a repository.

For a settings rollback, review a backup and select **Restore profile**. For an older integration release, first download the matching original backup. Stop HA before manually replacing files. Restore the prior code and matching `userdata/` together, restart HA and refresh the browser. If the UI is unavailable, restore a full HA backup or use your saved files. A forward migration will run again if 0.9 loads a schema 1 profile.

For manual staging, run `python tools/stage_upgrade.py OLD_COMPONENT NEW_STAGING_DIRECTORY` on a copy with PyYAML installed. The script creates `backup/ensemble` and `candidate/custom_components/ensemble`. It leaves indexed data intact for migration at HA startup. Review the candidate before replacing any code.

HA stores shared favorites and confirmed transitions separately. Obsolete entries are pruned on reload, expired transitions are hidden immediately and cleanup also runs hourly when idle. Removing the integration entry clears the HA stores. It leaves the user files intact. Execution history is bounded in memory and clears on reload of the integration entry or restart. The dashboard’s configuration reload is a separate operation. Keep issue titles, screenshots, traces and generated checklists private.
