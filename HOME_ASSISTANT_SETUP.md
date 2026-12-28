# Prepare your Home Assistant areas

1. Open **Settings → Areas, labels & zones**. Review your floors and areas. Unassigned floors appear under Other. Assign each entity to the area where it belongs. Its explicit area overrides its parent device's area.
2. Check **Settings → Devices & services → Entities**. Hide unwanted indicators. An eligible visible light or fan needs an area. It need not be the main entity of a device. Use **Ensemble Exclude** on a device or entity to leave it out of discovery.
3. Add the **Ensemble** label to individual switches you want to control and individual running binary sensors for appliance status. These are opt-in. Never enable an appliance control you have not checked.
4. Choose preferred temperature and humidity sensors for areas with multiple readings. Review security sensor classes and assign the correct areas. Do not rename devices to satisfy a pattern.
5. Check household access in HA. The schema 3 dashboard includes eligible controls across areas where HA grants access, even when they are not in a scene. Use a restricted account to verify the result. Keep the first-run starter until you are ready.
6. For TV control, check exact source names and remote entities. For Calendar, decide which calendar entities should be shown. Keep these features unconfigured until you have verified the target devices.

## Light groups

Give the Home Assistant light group its own area and leave the group visible. Ensemble shows it as one control and sends each command to the group. Members hidden automatically by the integration stay inside that control. A user-hidden, disabled, excluded or unauthorized member can prevent access to the group. Check that member areas agree with the group area and that the scene does not also assign a member independently. Use **Backstage → Needs attention** to identify an assignment that needs review.

## Optional read-only checks

Copy [the audit template](tools/read_only_audit.jinja) into Developer Tools → Template. Review the output a page at a time. It works on loaded states and flags candidate sensors for inspection. Registry settings, sensor ambiguity and per-user permissions can further limit the actual dashboard. Disabled entities may have no state to inspect. Check the report for private information before sharing it. The [optional review prompt](tools/AUDIT_PROMPT.md) describes the format.

To check a prepared local profile with Python and PyYAML, run `python tools/generate_profile_check.py /path/to/userdata`. Paste the result into the same editor. The generated template contains your actual entity IDs. Keep it private. Both checks only read data.
