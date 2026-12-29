# Privacy and support

Keep all real household settings in Home Assistant under `custom_components/ensemble/userdata/`. The repository contains only a neutral starter, simulated data and fictional images. Never commit live profiles, generated checklists, registry exports, logs, snapshots, browser traces, credentials, photos or backups. Git ignore rules cannot protect files already tracked in the repository.

Administrators can see device assignments, Repairs and temporary execution history. Home Assistant permissions apply to household actions. Older indexed profiles retain their additional role limits. Kiosk mode and hiding a dashboard affect presentation only. The integration serves backgrounds through an authenticated page request. The static asset directory contains the card.

Use the redacted integration diagnostics when reporting bugs. Check all diagnostic output before sharing. Report possible security problems privately through GitHub’s private vulnerability reporting feature if it is enabled. Avoid attaching details of a real home to a public issue.

## Rehearsal

An active administrator must explicitly start or repeat a check. The authenticated GET reads a copy of the running configuration and the permitted registry data. Its response has private, no-store cache instructions. The detailed view includes local names and permitted entity IDs so an administrator can locate controls in Home Assistant. Raw state attributes and the complete registry stay on the server.

Checks run on demand and leave devices and profiles unchanged. Rehearsal keeps the current results and comparison in the open panel. Closing it, disconnecting or losing administrator access discards that view. There is no persistent report history or telemetry.

**Download** creates a local text file only when an administrator requests it. The private report includes names and recommendations. The summary contains the check time and category counts without names. Closing Rehearsal leaves downloaded files on your device. Keep downloads, screenshots and network responses private and out of Git.

## Compose

Only administrators can edit scenes. **Enable live controls**, **Live Preview** and **Test Launch** can operate real devices before a save. Cancel a mood or turn off its preview to request restoration of affected lights. Connectivity, permissions and the lights’ limits can affect restoration. **Set Mood** leaves previewed lights as they are. Discarding a scene or restoring a profile cannot reverse device commands. **Save Scene** opens a review. Confirming applies the changes and creates a private backup. Reordering scenes saves on drop. Deletion requires confirmation. Follow the [rollback procedure](CONFIGURATION.md#storage-and-rollback) before downgrading.

## Before sharing code

Run `python build.py --check`, `python tests/validate_release.py` and `python tests/test_privacy.py` from the repository root before pushing. The release checks reject unreviewed pictures, unexpected configuration files, changes to the public demo data and common signs of private credentials. The checks report the type of problem without printing a matching value. A local scan cannot reliably recognize every name, secret or recognizable floor plan. Review the diff and the pictures yourself. If private information has already been published, treat it as exposed even after removing it from the current release.

## Profile transfers

Only administrators can access the ZIP endpoints. Use a trusted connection. Exported ZIP files and local backups contain household device IDs, access rules and images. They are unencrypted. Keep backups private, including after uninstall. An imported profile can change which accounts may control devices and which actions automation signals trigger. Review files from a trusted source before applying them.
