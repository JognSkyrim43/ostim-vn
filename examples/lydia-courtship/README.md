# Example 2: Lydia, a courtship in chapters

> **TODO:** the plugin is not built yet, so this example can't be played. See `TODO.md`.


State, gating and gameplay between chapters. Three chapter scripts, each gated on the stage of the mod's own quest.
When a chapter ends, OStim VN sends `OSV_ScriptEnd`, and the quest moves to its next stage. Between chapters the player
plays: the quest decides what must happen before the next one (a dungeon, days passing).

## Files

| File | What |
|---|---|
| `OStimVN/scripts/lydia-courtship/chapters.json` | `lydia-ch1`, `lydia-ch2`, `lydia-ch3`, each `trigger: "quest"` with `requires.quest` on the stage |
| `Scripts/Source/OSVEx_CourtshipQuest.psc` | the quest script: listens to `OSV_ScriptEnd`, sets stages, picks the chapter to play |
| `OSVEx_Courtship.esp` | **made in the Creation Kit**: the quest (its form id is `000D62` in the scripts; use yours), Lydia's topic "Walk with me?" calling `PlayChapter()`, and the stages that open the next chapter (30 after a dungeon, 50 after some days) |

## What each piece shows

- **Gating:** `requires.quest` (`>=30`), `follower`, and `hour: [18, 4]` (chapter 3 only in the evening; the range
  wraps past midnight).
- **Talking back:** `OSV_ScriptEnd` with `numArg` 1 when the chapter reached its end, 0 when the player ended the scene
  early, so an unfinished chapter can be played again.
- **Choices with consequences:** chapter 2's choice sets the flag `lydia.honest` (`sets`). The quest reads it with
  `OStimVN.GetFlag`, and a later script can gate on it with `requires.flags`.
- **Reasons:** `CheckScript` says why a chapter can't play (`"hour"`, `"not-follower"`), so Lydia can answer in
  character.

## Saves

All progress is in the save: the quest's stages (the game's own) and OStim VN's flags (SKSE co-save). Loading an
earlier save rolls the story back with it. A save made during a chapter comes back without the script; the OStim
scene continues and the stage does not change.

Mod events are not kept across loads: register again on every load (from a player alias's `OnPlayerLoadGame`, which
calls `OnGameLoad()`).
