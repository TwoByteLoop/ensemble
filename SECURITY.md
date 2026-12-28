# Privacy and support

Keep all real household settings in Home Assistant under `custom_components/ensemble/userdata/`. The repository contains only a neutral starter, simulated data and fictional images. Never commit live profiles, generated checklists, registry exports, logs, snapshots, browser traces, credentials, photos or backups. Git ignore rules cannot protect files already tracked in the repository.

Administrators can see device assignments, Repairs and temporary execution history. Home Assistant permissions apply to household actions. Older indexed profiles retain their additional role limits. Kiosk mode and hiding a dashboard affect presentation only. The integration serves backgrounds through an authenticated page request. The static asset directory contains the card.

Use the redacted integration diagnostics when reporting bugs. Check all diagnostic output before sharing. Report possible security problems privately through GitHub’s private vulnerability reporting feature if it is enabled. Avoid attaching details of a real home to a public issue.

## Before sharing code

Run `python build.py --check` and `python tests/validate_release.py` from the repository root before pushing. The release checks reject unreviewed pictures, unexpected configuration files, changes to the public demo data and common signs of private credentials. The checks report the type of problem without printing a matching value. A local scan cannot reliably recognize every name, secret or recognizable floor plan. Review the diff and the pictures yourself. If private information has already been published, treat it as exposed even after removing it from the current release.

## Profile transfers

Only administrators can access the ZIP endpoints. Use a trusted connection. Exported ZIP files and local backups contain household device IDs, access rules and images. They are unencrypted. Keep backups private, including after uninstall. An imported profile can change which accounts may control devices and which actions automation signals trigger. Review files from a trusted source before applying them.
