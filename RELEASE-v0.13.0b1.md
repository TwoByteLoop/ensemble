# Ensemble v0.13.0b1

**Administrator pilot for Home Assistant Core 2026.12.3 or later.** This beta builds on v0.12.2. It keeps the installed profile and opening page in place.

## Install or update

1. Back up Home Assistant. For an existing installation, also export a private profile from **Apps → Backstage → Profile Management**. Keep these files outside the repository.
2. Once the pre-release is available, enable pre-releases for Ensemble in HACS or Marketplace and select **v0.13.0b1**. A first installation also needs the [custom repository](README.md#install). Keep existing profile files in place.
3. Restart Home Assistant. Add the Ensemble integration only on a new installation. Refresh the frontend and check **Backstage → About** for **0.13.0b1**.

## Try the pilot

| Starting point | What to do |
| --- | --- |
| Fresh installation | Open **Ensemble → Get started** in the administrator sidebar. This starts the first check. |
| Existing profile | Open **Apps → Backstage → Rehearsal** or choose **Rehearsal** in Home Studio. **Review current dashboard** compares saved scenes with available controls. **Preview a fresh setup** tries suggested scenes in isolation. |
| A scene is available | Tap a simulated control. Open **All Rooms** to browse other areas. Try choosing a different opening scene. |
| No scene is ready | Follow the first relevant suggestion. A single available light, fan or display with an area can be enough. A group or multiple possible primary controls may need a choice first. |
| After a change in Home Assistant | Choose **Recheck**. An offline device can wait. Naming and floor suggestions are optional. |
| Finished | Choose **Exit preview**. Reopen the dashboard and verify the original opening scene, access and control states. |

Preview taps never operate equipment. This pilot offers no activation, saving, automatic fixes, background checks or stored history. Any correction you make separately in Home Assistant is real and survives exiting the preview. **Set up manually**, **Import existing profile** and normal dashboard controls remain live tools. Changes made in those tools are outside Rehearsal.

## What to report

Confirm that a household account cannot run a check. Test opening, rotating, closing and reopening the preview. Report the version, device type, steps and expected result using fictional names. Keep screenshots, household names, entity IDs, profile files, reports and logs private. The bundled demo stays offline and omits the live scan.

## Roll back

Exit Rehearsal. Select **v0.12.2**, disable pre-releases, restart Home Assistant and refresh the frontend. Keep the existing integration entry. If you changed the live setup separately, verify the matching profile and restore a backup only if needed. See the [stable release guide](RELEASE-v0.12.2.md).
