# Finding a style in Ensemble

A browser reads a CSS rule in two parts. The **selector** tells it which pieces of the page to find. The **declarations** inside the braces say how those pieces should look. In `#sheet .volume.locked`, the hash identifies a particular panel. The space means “look inside that panel”. The two dots describe one element with both the `volume` and `locked` classes.

For example, to understand the volume control, search the JavaScript for `volume` to find where Ensemble assigns a class. Then search all these stylesheets for `.volume`. A rule for the player can be refined by another for a small screen, a disabled control or a particular panel. The browser's **Computed** tab shows the value that won. Equal-priority rules with equally specific selectors use the last matching declaration. An `@media` block only participates when its condition holds.

## Reading order

[build.py](../../build.py) uses the list called `STYLE_PARTS` to join these chapters into the single stylesheet shipped with the card. The order preserves the existing cascade, the rules a browser uses to resolve competing styles. A later chapter can revisit an earlier control.

| In order | Where to start |
| --- | --- |
| [theme.css](../theme.css) | Shared colors, space around screen edges and the main scene |
| [dock-and-surfaces.css](dock-and-surfaces.css) | Bottom navigation and translucent backgrounds |
| [panels.css](panels.css) | The sheet that opens over a scene |
| [small-screens.css](small-screens.css) | Layout changes when space runs out |
| [destinations.css](destinations.css) | Shared layout of destination screens |
| [destination-layout.css](destination-layout.css) | How destination controls fit at different widths |
| [scrolling.css](scrolling.css) | Which part of a panel scrolls |
| [player-and-forecast.css](player-and-forecast.css) | Player controls and early weather rules |
| [quick-navigation.css](quick-navigation.css) | The menu that opens from the top |
| [remote-and-sliders.css](remote-and-sliders.css) | Remote buttons, sliders and locked volume |
| [viewport.css](viewport.css) | Space available to the dashboard |
| [photos-and-contrast.css](photos-and-contrast.css) | Keeping labels readable over pictures |
| [touch-targets.css](touch-targets.css) | The space a finger can tap |
| [entertainment.css](entertainment.css) | Media selection and the scrolling grid |
| [room-and-sheet-controls.css](room-and-sheet-controls.css) | Spacing of room and panel controls |
| [studio-and-icons.css](studio-and-icons.css) | Home Studio forms and icons |
| [controls-and-playback.css](controls-and-playback.css) | Aligning controls, status and playback |
| [household-status.css](household-status.css) | Security and household shortcuts |
| [typography-and-fit.css](typography-and-fit.css) | Text sizes and adjustments for available space |
| [dimmers-and-media.css](dimmers-and-media.css) | Brightness controls and media details |
| [forecast.css](forecast.css) | Weather panel and forecast layout |
| [atmosphere-and-calendar.css](atmosphere-and-calendar.css) | Sensor charts, date selection and calendar |
| [rehearsal.css](rehearsal.css) | Welcome layout and Rehearsal controls |
| [composer.css](composer.css) | Scene editor, device selection and Compose dialogs |

If you add a chapter, include it once in `STYLE_PARTS`. The builder checks for missing and repeated entries. Run `python build.py` from the project root. Follow [the contributor guide](../../CONTRIBUTING.md) to refresh the preview and test both orientations. The packaged card is generated, so direct edits there would disappear on the next build.
