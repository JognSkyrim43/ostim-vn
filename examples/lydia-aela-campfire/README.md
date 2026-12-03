# Example 3: Lydia and Aela by the campfire

> **TODO:** the plugin is not built yet, so this example can't be played. See `TODO.md`.


Several characters, positions chosen by the modder. Lydia's topic "Let's sit by the fire." finds Aela nearby and
starts a three-character scene with the script `lydia-aela-campfire`.

## Files

| File | What |
|---|---|
| `OStimVN/scripts/lydia-aela-campfire/campfire.json` | cast `lydia` and `aela`, `setup.positions` / `dominant`, `requires.nearby` |
| `Scripts/Source/TIF_OSVEx_Campfire.psc` | the topic fragment, with both ways to start: `StartScriptWith`, or OStim's `OThreadBuilder` plus `OStimVN.Start` |
| `OSVEx_Campfire.esp` | **made in the Creation Kit**: the topic on Lydia and the `NoAelaTopic` line |

## Points

- **Positions:** OStim takes the actors in the order given. `setup.positions` lists cast roles in that order, and
  `dominant` names the dominant ones. With a start scene, OStim never asks the player "Who do you want to be?".
- **Start scene:** the beats here name no scene, so OStim picks its own start for three actors and the script only adds
  the dialogue. Give the first beat a three-actor `scene` (and every beat after it) to drive the scene as well.
- **Roles, not slots:** the lines go to `lydia` and `aela` by character id, wherever OStim put them.
- **Missing cast:** `CheckScript` returns `"nearby"` when Aela is farther than 2000 units, and `"cast"` when an actor
  given doesn't fit the cast.
- **Your own builder:** `OStimVN.Start(builderID, scriptId)` replaces `OThreadBuilder.Start` and leaves every other
  OStim option to you (furniture, undressing, sequences, metadata).
