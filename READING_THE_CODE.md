# Reading Ensemble for the first time

Imagine you tap **Turn on** and the lamp stays dark. Did the button hear the tap? Did Ensemble ask Home Assistant to turn on the right lamp? Did the lamp report a change? Those are three separate questions. Following them will teach you how this project works.

You can read this guide without installing anything. To try the controls, open a local copy of [the offline demo](docs/index.html) in a browser. It uses fictional devices. The demo simulates the server, so the Python part of the story below describes a real installation.

## Start with four kinds of files

| Files | What they do | Example |
| --- | --- | --- |
| YAML (`.yaml`) | Describe the household with indented lists and settings. | [The Mainstay](examples/demo/config/scenes/mainstay.yaml) includes a lamp called `light.demo_panel`. |
| JavaScript (`.js`) | Run in your browser, draw the dashboard and respond to taps. | [controls.js](src/controls.js) chooses the label for a lamp button. |
| CSS (`.css`) | Tell the browser how to arrange and color the controls. | [theme.css](src/theme.css) defines shared values. The [style guide](src/styles/README.md) explains where to find each screen. |
| Python (`.py`) | Run on the Home Assistant server, check access, select devices and ask them to do something. Python also runs the build and tests. | [lighting.py](custom_components/ensemble/lighting.py) decides which command a lamp can accept. |

Home Assistant (HA) calls one thing it tracks an **entity**. The part before the dot in `light.demo_panel` tells HA the kind of entity. The part after the dot identifies this particular light. A **state** is a report like `on`. **Attributes** are supporting details like brightness. A **service** is an action HA can carry out.

An HA **area** describes a physical place. An Ensemble **scene** describes the controls you want together on a page. The Mainstay includes two areas. An extra lamp that happens to be in one of those rooms can appear in All Rooms without joining a scene lighting command.

## Follow one tap

Use Find in your editor for the short names below. Follow one lamp's own **Turn on** button. The large **Lights** tile takes a different path because it can operate a group.

1. **Build a button.** Find `renderButton("dev:" + deviceId` in [controls.js](src/controls.js). With our example ID the browser joins two pieces of text into `dev:light.demo_panel`. [ui_helpers.js](src/ui_helpers.js) puts this instruction into the button's HTML as `data-a`. The label a person reads and the instruction the code reads are separate.
2. **Hear the tap.** Find `bindControls` in [gestures.js](src/gestures.js). One listener receives clicks from all the buttons. Even when you tap the icon inside a button, `closest` finds the containing button. `button.dataset.a` retrieves that instruction. The listener ignores disabled buttons and filters repeated toggle clicks.
3. **Choose an action.** Find `act` in [actions.js](src/actions.js). The line `const [kind, targetKey, argument, via] = instruction.split(":")` cuts the instruction wherever it sees a colon. Here `kind` is `"dev"`, `targetKey` is `"light.demo_panel"` and the two unused names hold `undefined`. Follow `this.controlAction(action)` in the same file and find `case "dev"`. The ordinary lamp button asks for `set_lighting` with the operation `toggle_device`. The explicit Off button in What's On has its own check so a stale tap cannot turn something on.
4. **Ask HA.** Find `async service` in [popup_sheets.js](src/popup_sheets.js). `this.h.callService` sends the request under the signed-in person's account. On the server, [services.py](custom_components/ensemble/services.py) checks the request, resolves who asked and dispatches it to the lighting code. The server still checks access even if a button was visible earlier.
5. **Check and send.** In [lighting.py](custom_components/ensemble/lighting.py), follow `execute` → `change_device` → `check_target` → `set_one`. The light has to be available, correctly assigned and controllable by this user. A toggle uses its current state to choose on or off. Turning on with this button leaves brightness selection to the device. A percentage adjustment uses a separate path.
6. **Show what happened.** A successful service call is followed by `sync` in [connection.js](src/connection.js). Separately, HA can report a new state through `set hass`. [state.js](src/state.js) reads the reported value. `paint` in [navigation.js](src/navigation.js) updates the page. A delayed report can arrive after the request returns.

If you are troubleshooting, identify the last step you know worked. If the button responded, look at the administrator's Execution History and the entity state in HA before tapping again. If HA already reports the new state, look at the card's connection and repaint path.

## Read three lines of JavaScript

Search for `stepBrightness` in [actions.js](src/actions.js). The first match defines a **method**, a named set of instructions that belongs to the card. The other match calls it when a button requests a brightness step. Read these lines inside the method.

```js
const currentPercent = this.requestedLevel(range.dataset.range, Number(range.value));
const device = dashboard.devices[targetKey];
const requestedPercent = currentPercent + Number(argument);
```

- `const` gives a value a name. `range` is the slider element. Its value arrives as text. `Number("35")` turns that text into the number 35. Without the conversion, joining `"35"` and `"5"` could produce `"355"`.
- `this` means this particular dashboard card. `requestedLevel` looks up a pending request for this control. If none exists it uses the slider value. The outer parentheses contain what the function needs to do its work.
- `dashboard.devices[targetKey]` looks up a device by its ID. The dot finds a known property called `devices`. Square brackets look up a property whose name is stored in `targetKey`.
- `requestedPercent` adds the step. At 35%, two quick +5 taps should request 40% and then 45%, even if the screen still reads 35%. The following lines enforce configured limits. Zero means Off. An unavailable lamp may still reject a request.

Try predicting the result for a lamp at 78% with a maximum of 80%. The next +5 request is limited to 80%. A further +5 has no effect while the requested value is already at the limit.

Follow the result to [light_gestures.js](src/light_gestures.js). `requestedLevel` reads the last requested value. `commitLevel` can send a change. This distinction matters when you are exploring. Reading a value is safe. Calling a method that sends a change can operate a real device on an installed dashboard. Try the offline example for experiments.

## When does an edit become permanent?

An administrator wants to rename a scene. There are three different copies of that name. One is being typed, one is being reviewed and one is in the saved household profile. Follow those copies in [studio.js](src/studio.js).

1. **Type.** `studioView` asks `studioSceneQuestion` which question to show. On step two, `studioIdentityFields` draws the name field. `studioFields` records which piece of the draft each field controls. When you type, `studioChange` updates the draft and clears any older review.
2. **Review.** `advanceStudio` checks the current question. At the last question it prepares the proposed scenes. `reviewStudio` takes a separate copy and, on an installed system, asks the server to check it. In Python, `stage` in [studio.py](custom_components/ensemble/studio.py) compares the proposal with the saved profile and prepares a possible replacement in memory.
3. **Save.** Look for `case "save"` in `studioAction`. The server returns a token, a temporary reference to the review. Saving uses that reference and the reviewed copy together. The offline practice example stops before the real write.

Suppose the name changes again after review. Why clear the old review? Otherwise the preview could describe one name while the Save button applies a different one.

## Read a gesture without a device

In [gestures.js](src/gestures.js), find `padDirection(horizontal, vertical)`. Its two inputs measure movement from the starting point. A finger moving 40 pixels right and 10 pixels down gives the function 40 and 10. The larger distance is horizontal. A positive horizontal value means right. The function **returns** the word `"right"` to its caller. It never sends a key by itself.

Try the same reasoning with −12 and −36. The distance is larger vertically, and a negative vertical value means up. Equal distances take the vertical branch. The separate checks in `bindControls` and `movePointer` decide whether a tap was close enough to the center for Select or a swipe traveled far enough to count.

## A pocket dictionary

| Code | Read it as |
| --- | --- |
| `//` or `/* … */` | A note for the reader. Python and YAML usually start a note with `#`. A quoted block at the beginning of a Python function describes its purpose. |
| `let`, `const` | Use `let` when the name can be assigned another value later. An object held by `const` can still have its contents updated. |
| `{ name: "Lamp" }`, `["lamp", id]` | An object has named properties. An array is an ordered list. The first item has index 0. |
| `if (!dashboard) return` | If there is no usable dashboard here, stop this function. A return can also send a result back to the caller. |
| `===`, `!==`, `&&`, `\|\|` | Equal with matching type, different, both conditions, either condition. |
| `ready ? "On" : "Off"` | Choose the first result if the condition is true and the second otherwise. |
| `device?.min ?? 0` | Read the minimum if the device exists. Use zero when that result is missing. A real value of zero survives. |
| `x => x.area` | A short function. Give it one item and it returns that item's area. `map` transforms a list, `filter` keeps matches and `find` returns the first match. |
| `Map`, `Set` | A collection of key and value pairs, and a collection that stores each distinct item once. |
| `this.stack.at(-1)` | The last open menu. Back removes that menu to reveal its parent. |
| `async`, `await` | A function can pause for a result while the browser handles other events. A promise represents the result that will arrive later. |
| `try`, `catch`, `finally` | Try the operation, handle a failure and run cleanup on the way out. |

The card holds three frequently shared values. `this.h` is the live HA connection and entity state. `this.d` is the server-approved dashboard snapshot. `this.g` tracks an active pointer gesture. Those short field names also appear in the simulator. Within methods, look for names like `dashboard`, `targetKey` and `gesture`. In the integration, `runtime` represents one loaded installation, `entity_id` identifies a device or sensor and `context` links an action to its caller.

### Reading an unfamiliar function

Start with the sentence above its name. Look between the parentheses for what goes in. Then find the early `return` lines, which tell you when work stops. A line like `return html` gives the caller a result. Keep the value on the same line as `return` or open a parenthesis there. A line break immediately after `return` can make JavaScript return nothing.

Next look for changes the function leaves behind. `session.step = 1` changes an object. `this.draw(true)` refreshes the panel. `this.service(...)` can ask Home Assistant to operate equipment. These are called **side effects**. To understand a long method, trace just one example from input through its first side effect or return.

## Why a reply can be too late

Open a temperature chart, close it and immediately reopen the same reading. A slow first request could finish after the second one. Comparing room names would accept both replies. In [household.js](src/household.js), `inspectReading` gives each request a number. After `await`, the number must still match. Closing the reading invalidates the earlier number. The same idea works at a larger scale with `epoch`, a number that changes when a connection is cleared.

See [test_delayed_replies.js](tests/test_delayed_replies.js) for a small experiment. Find `reply(25)` and `reply(12)`. The test deliberately delivers the older 12 last. The visible sample should stay at 25. Each test gets a fresh page so one failure cannot change the next experiment.

## Find your way around the rest of the card

All 23 modules share one card. [register_card.js](src/register_card.js) joins the methods so `this.paint()` can call a method from another file. [build_order.json](src/build_order.json) lists the order in which [build.py](build.py) assembles them. You can start with whichever behavior interests you.

| Question | Files to open in `src/` |
| --- | --- |
| How does the card connect, remember preferences and decide what is available? | [connection](src/connection.js), [state](src/state.js), [preferences](src/preferences.js) |
| Where do the buttons, labels, scenes and rooms come from? | [ui_helpers](src/ui_helpers.js), [scenes](src/scenes.js), [inventory](src/inventory.js) |
| What moves during a swipe, rotation or resize? | [gestures](src/gestures.js), [navigation](src/navigation.js), [adaptive](src/adaptive.js) |
| How do I open a menu, change a lamp or send a command? | [popup_sheets](src/popup_sheets.js), [controls](src/controls.js), [light_gestures](src/light_gestures.js), [actions](src/actions.js) |
| Where do the remote and forecasts get their labels? | [remote](src/remote.js), [weather](src/weather.js) |
| How do I read an event, a sensor or a graph? | [security_status](src/security_status.js), [household](src/household.js), [charts](src/charts.js), [inspector](src/inspector.js) |
| What happens during setup, profile replacement or a failed command? | [studio](src/studio.js), [profiles](src/profiles.js), [diagnostics](src/diagnostics.js) |

## Try a safe experiment

1. Open the local demo in a desktop browser. Open a lamp's own menu. Use the browser's Inspect command on its Turn on or Turn off button.
2. Find the `data-a` attribute in the highlighted HTML. Compare that string with the label on screen. Change just the visible text in the browser's inspector to “Practice”. This experiment stays in the current tab.
3. Reload. The label returns because the browser rebuilds the button from the original code. A normal repaint can also restore it.

For permanent changes, edit the small files in `src/`. Run `python build.py` at the project root to rebuild the installable card. The offline demo is a separate generated file and has its own refresh steps in [CONTRIBUTING.md](CONTRIBUTING.md). Editing the generated card or the demo directly would lose that work on the next build. Keep household exports, pictures, settings and test evidence out of the public source tree.
