# Example 1: Lydia, "not on the floor"

> **TODO:** the plugin is not built yet, so this example can't be played. See `TODO.md`.


Requirements and refusing. Lydia has a dialogue topic, "Stay with me a while." If a bed is near, an OStim scene starts
on it with the script `lydia-rest`. If not, she refuses in a normal dialogue line, and nothing starts.

## Files

| File | What |
|---|---|
| `OStimVN/scripts/lydia-not-on-the-floor/lydia-rest.json` | the script: cast `lydia`, `setup` (positions, a required bed), `requires.follower`, a choice that sets `lydia.trust` |
| `Scripts/Source/TIF_OSVEx_LydiaRest.psc` | the topic's end fragment: `CheckScript`, then `StartScriptWith` or a refusal line |
| `OSVEx_LydiaRest.esp` | **you make it in the Creation Kit** (below); this repo ships no plugins |

## The plugin (Creation Kit)

1. A quest `OSVEx_LydiaRestQuest`: Start Game Enabled, priority 50.
2. In its Dialogue Views, a topic in a branch, player text "Stay with me a while."
   - Condition: `GetIsID Lydia == 1` (Subject).
   - Response: "Of course." End fragment: the code in `TIF_OSVEx_LydiaRest.psc`. Set its properties:
     - `NoBedTopic`: a topic with Lydia's line "Here? On the cold floor? Find us a proper bed first, my Thane."
     - `NotNowTopic`: a topic with "Not now, my Thane."
3. Compile the fragment. It needs `OStimVN.psc` (OStim VN) and `OActorUtil.psc` (OStim) on the import path.

## How it works

- `CheckScript("lydia-rest", [Lydia])` checks the script's `requires` (Lydia must be a follower) and its required
  furniture (a bed within 1500 units). It returns `""`, or a reason key: `"no-bed"`, `"not-follower"`, ...
- `StartScriptWith` builds the thread from `setup`: the player in position 0, Lydia in 1, the nearest bed, no
  undressing, no auto mode. The beats name no OStim scene, so OStim picks its own start scene for the bed and the script
  only adds the dialogue.
- The choice "Say nothing and sit with her" adds 1 to the flag `lydia.trust`, saved with the game.
  `OStimVN.GetFlag("lydia.trust")` reads it.

## Try it without a plugin

With ConsoleUtil (`cgf` calls a global Papyrus function) and Lydia near you as a follower:

```
cgf "OStimVN.CheckScriptNearby" "lydia-rest"    ; "" near a bed, else "no-bed", "not-follower", "nearby"
cgf "OStimVN.StartScriptNearby" "lydia-rest"    ; the thread id, or -1
```

The `*Nearby` functions find the cast by character id within 2000 units of the player.
