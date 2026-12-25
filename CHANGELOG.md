# Release notes

## 0.9.1

- Validate receiver assignments and backgrounds before migrating or approving a replacement. Keep the current profile active while reviewing another one.
- Prepare the next set of listeners before committing a replacement. Restore the prior files on failure. Allow downloading a backup even if its current settings cannot pass validation.
- Handle missing devices and groups while a panel is open. Wait for fresh data before bulk lighting changes, refresh available media sources and honor Live TV control permissions.
- Use the Home Assistant timezone and duration-weighted thermostat values for daily comparison. Show recorder errors separately from empty history.
- Keep the schema at version 2. New public example filenames match the scene titles. Installed profiles retain their own filenames and identifiers.
- Document execution paths, separate feature handlers, tighten package and build checks, and add regression cases for data loss, stale state, permissions and time boundaries.
- Find the two dashboard templates under `examples/dashboards/` and the optional local utilities under `tools/`. The card still loads from the integration.

## 0.9.0

- Added staged schema upgrades for indexed profiles with verified backups, native Repairs and migration history. Version 2 uses `include_marks` in the index.
- Added administrator profile export, review, import and restore. A concurrent edit invalidates a pending confirmation.
- Updated the four demo scenes, area labels, nearby shortcuts and example imagery. Chart selection follows the profile. The remote, gestures, dock, theme and original design references remain unchanged.
- Added Marketplace installation links, integration categories, license checks and tests for upgrades, invalid inputs, interrupted swaps and restored profiles.

## 0.8.0

- Adopted Ensemble Personal Use License 1.0. Personal household use is free. Commercial rights are reserved. Distribute via the HACS custom repository path. The component and standalone preview now include license and credit notices.

- Added HACS repository metadata, two icon sizes, read-only validation workflows and a browser demo suitable for GitHub Pages.
- Named the four example scenes The Mainstay, The Retreat, The Study and The Lounge. Existing profile IDs, file mappings, shortcuts and titles are preserved.
- Made the starter and example YAML easier to follow. A missing device display name now falls back to its configured circuit name.
- Removed stale sheets and cached background URLs when the current set of visible pages changes or snapshot loading fails. Retry fetches a fresh authorized view.
- Kept the touchpad remote, dock, directional sheets and frozen design references.
- Preserved configuration schema 1. Back up the complete user directory before upgrading. Profiles without an index need migration before installation.
