# Ensemble v0.12.0b2

**Opt-in beta for Home Assistant Core 2026.12.3 or later.** The main change is how you use Lights. Tap once to toggle the scene, double-tap for the menu, or slide to dim. Hold still to check brightness without changing it.

**Keep your current profile for a routine upgrade from v0.12.0b1.** Make a full Home Assistant backup and save a separate copy of `custom_components/ensemble/userdata/` with the old code. Administrators can export the profile from **Apps → Backstage → Profile Management → Export ZIP**. Treat that ZIP as private. Importing a profile replaces household settings, assignments, access rules and images.

## What changed

- **Scenes and navigation.** Spacing adjusts to the available height. Neighboring pages are prepared before a swipe. Adaptive gestures still respect sliders and menus. Larger type can move the four navigation choices onto two rows so labels and touch targets fit.
- **Lighting.** A single tap applies the scene defaults when all its lights are off. If any are on, it turns the scene lights off. Double-tap or use Shift+F10 to open the menu. Vertical and horizontal drags start at the current level, show a percentage and send updates during movement. The tile fills while adjusting, and the horizontal slider keeps the bulb visible.
- **Rooms and Backstage.** Other Lights stay separate from scene commands. Backstage identifies available lights and explains assignment problems. On/off light groups remain switchable and stay out of dimming commands.
- **Entertainment.** Now Playing shows the app or source beside the title on both screens. Switching sources clears stale titles. Devices shows warnings beside the affected equipment. The duplicate Connections section and inactive haptic setting are gone.
- **Volume and search.** Both Entertainment and Remote use a slider for supported audio targets. Absolute volume shows a percentage. A step-only slider shows a signed count, sends on release and returns to center. Apple TV search can open automatically with a verified keyboard focus sensor. For manual entry, select a text field on the TV first, then open the Remote keyboard.
- **Weather and Atmosphere.** Review current, hourly and daily conditions together. The location uses a saved label, available geography or **Home forecast**. In an area profile, administrators can hold the location to review the source and label. Atmosphere adapts the chart to the number of rooms and keeps comparisons aligned during inspection.
- **Security.** Recent Activity puts confirmed changes on a filterable timeline. Expand related contact changes for the individual events. Detail tables keep the Duration heading readable. Occupancy looks beyond the recent feed for the last supported transition in Recorder.

## Known limits

- Verify weather against the configured forecast source at the same observation time. A display label does not relocate the forecast. A revised location picker and a Live TV remote redesign are deferred. Feedback remains visual.
- Check swipe feel, the dock after resume or rotation, dimming latency, TV focus and volume with actual equipment. Very short viewports or enlarged text may need scrolling to keep controls reachable.
- Missing history, restarts or availability gaps can leave an unknown duration. A sensor that is currently unavailable is identified separately. Check Recorder retention and permissions before relying on recovered times.
- The offline example uses fictional devices and readings. Local simulations cannot verify physical devices, live forecast delivery or the published update channel.

## Install or update

1. Keep an independent route to the regular Home Assistant dashboard. Save the backup described above.
2. Once the beta is available, add `https://github.com/TwoByteLoop/ensemble` to HACS as a custom **Integration** repository if needed. Enable pre-releases for Ensemble and verify **v0.12.0b2** before updating. Leave pre-releases disabled to stay on stable.
3. For manual installation, stage only `custom_components/ensemble/` from this version. Stop Home Assistant before replacing the component. On upgrades, copy your saved `userdata/` into that clean component, keeping the separate backup.
4. Restart Home Assistant and refresh the client. On a fresh installation, add Ensemble, open its administrator sidebar and use **Apps → Backstage → Home Studio → Home Check**. On an upgrade, verify **Backstage → About**, existing scenes, images, sidebar access and both administrator and household permissions.

## Roll back

A profile restore changes settings and images only. Use **Apps → Backstage → Profile Management → Automatic backups** to review and restore a saved profile.

For a version rollback, save any new work separately. **v0.12.0b1 rejects the optional `weather_location` field.** Restore the matching b1 profile before starting b1. Restore it through b2 first or stop Home Assistant and restore both the old component and its original `userdata/` together. Keep the integration entry installed. Restart, refresh the client and check version, access and controls. Use your full Home Assistant backup if the matching code and profile are unavailable.
