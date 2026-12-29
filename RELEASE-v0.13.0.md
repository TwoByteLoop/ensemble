# Ensemble v0.13.0 — Rehearsal and onboarding

**Stable release for Home Assistant Core 2026.12.3 or later.** Administrators can try a dashboard with their own rooms and devices before configuring it. Existing installations keep their profile, artwork and opening page.

## Try Rehearsal

- **New installation** — Open Ensemble in the administrator sidebar and choose **Get started**. This starts a local check. If a scene is ready, try its simulated controls and browse **All Rooms**. Otherwise, follow the first suggestion and choose **Recheck**.
- **Existing installation** — Open **Apps → Backstage → Rehearsal**. Choose **Review current dashboard** to check saved assignments or **Preview a fresh setup** to try up to four suggested scenes without replacing your dashboard.
- **After changes** — Run **Recheck** after adding devices or adjusting areas. The checklist separates control choices, offline devices and optional improvements. You can continue without resolving every suggestion.

**Rehearsal is read-only.** Preview controls are simulated. **Exit preview** discards the results and temporary choices. To keep a change, configure it separately in Home Studio or Home Assistant. Changes made in those live tools persist.

## Install or update

1. Back up Home Assistant. For an existing installation, export a private copy of your profile under **Apps → Backstage → Profile Management**.
2. Select **v0.13.0** for Ensemble in Marketplace or HACS. Turn off **Include pre-releases** to follow stable updates. For a new installation, follow the [installation guide](https://github.com/TwoByteLoop/ensemble/blob/v0.13.0/README.md#install).
3. Restart Home Assistant and refresh the frontend. Add the integration only on a new installation. Check **Backstage → About** for **0.13.0**.

Upgrading from [v0.13.0b1](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.13.0b1) keeps the same features and behavior. No profile import is needed.

## Roll back

Select [v0.12.2](https://github.com/TwoByteLoop/ensemble/releases/tag/v0.12.2), keep the integration entry, restart Home Assistant and refresh the frontend. Verify the dashboard and household access. If you also changed the live configuration, use the matching backup if needed.
