# Changelog

## Unreleased

- Watch stories (API 3): `"watch": true` plays a story in an NPC-only scene the player watches. The player's lines are thoughts and
  their choices are the watcher's: stay, leave (`leave`), get caught (a plain `end`), or join (`then.join`). The scene camera
  frames the NPCs like a player scene (Cinematic OStim Camera or OStim's own; MCM Watch camera). Papyrus `StartWatch` and
  `StartWatchNearby`; `setup.duration`. Docs: `docs/api.md` section 12.

- Any dialogue or narrator line can set portrait emotions for multiple actors with `emotions`, including in Studio.

- A stage-only quest event start can opt in to running alongside the first other passing start with `parallelStages`.
- Editing a start in Studio clears `parallelStages` when the start no longer qualifies. Play's New game restores the starting external quest stages.
- Papyrus can trigger a named quest event within a pack using `OStimVN.FireQuestEvent`.
- Turn-back and save loading cancel pending transformations.
- Quest story endings can deliver run-scoped integer values to Papyrus through `OSV_ScriptResult`.
- Papyrus can match story starts, ends, and quest results by run ID. Loading a save reports dropped stories through `OSV_ScriptRunEnd` with status `-2`.

## 0.11.0 (beta)

Added
- The Jenassa example story is translated into every language the overlay lists: Russian, Ukrainian, German,
  French, Spanish, Italian, Polish, Portuguese, Czech, Turkish, Japanese, Chinese and Korean. Pick one under the
  gear's language setting. Quick machine translations, made as an example of a translated pack.

Changed
- `NearbyCharacters` accepts pack-qualified quest actor keys alongside plugin and form IDs.

## 0.10.1 (beta)

Removed
- The Studio Tools zip (`OStimVN-Studio-Tools-<version>.zip`) is no longer a release download. The Studio app
  (`OStimVN-Studio-<version>.7z`) has the story tools (`OStimVNStudio.exe --mcp`), the checks and the scene previews;
  the browser version still runs from a checkout of the repo.

Added
- Studio MCP: a `critic` tool, the last step after `check` and `would_play`. It returns the critic rules, what the user
  asked for, the story as a reader sees it (every line in full, each scene's description and roles) and the checker's
  items, for the AI (best a fresh agent) to review. Adult content is judged like any other feature. The user decides:
  what they asked for overrides the critic. `guide {"topic": "critic"}` has the rules; a passing `check` points to the
  tool.
- Studio, Play: **Set it and play** sets the game state a story's requirements need for the preview and lists what it
  changed (dismissible). **Always set the game state to fit** under More remembers it. **Start at** uses the same
  checks when the chosen beat has conditional lines or routes.

Fixed
- Studio MCP: `would_play` with `choices` failed with "requirementsPass is not a function" on a story with
  conditional lines or a conditional next.

Changed
- Studio, Quests: the Flow view is one block per stage with its starts as rows (start, story, then) instead of
  crossing wires. A strip of stage buttons at the top jumps to a stage, a "Stage 30" button in a row jumps to that
  stage, blocks fold, and starts from earlier stages that still show are small chips.
- Which model to use for adult stories: Claude Opus 5.5, reviewed with the critic rules; Grok 4.7 if Opus 5.5
  refuses. DeepSeek V4 on OpenCode Go does not work for adult scenes. The agent guide has a critic agent and one model
  for all three agents; the Studio's Connect window says the same.

## 0.10.0 (beta)

Added
- Quests without code: a story mod can add quests with stages, journal text, objectives and map markers. A quest
  start is a line to pick when talking to someone, or an Interact prompt such as "Pet" on a creature. Starts can
  depend on the quest stage, time of day, place, weather, who follows the player, and who the player and the other
  person are. See `docs/quests.md`.
- Quests: Again (a start once, once a day, or after some hours or days) and affection (a per-actor value a story can
  raise or lower and a start can need; the vanilla relationship rank can follow it).
- Quests: event starts (arrive, wake, hour) and start-after-another-mod's-quest.
- Extend a mod: use another mod's quests, people, globals, factions and dialogue as hooks. Where the other mod plays
  its own sex scene, the player can choose their scene or yours. See `docs/extend-a-mod.md`.
- Stories in a row across furniture: an ending can lead on to another story with the same people on a chair, a bed
  or other furniture (`then`).
- Clothes per scene step: undress everything or one part, for everyone or one person, and dress again. Animated
  undressing scenes can be a scene step.
- Faces, excitement, climax (hold, allow, make happen), equip objects such as a strap-on, moans on or off, and
  OStim sequences per scene step. `onClimax` jumps to a scene step when someone climaxes.
- Conditions inside stories: lines and choices can need story requirements, and Next can follow the first passing
  route. A beat can cut Back history (`noBack`).
- Creatures: OCreatures 2.1.12 or later (the LoversLab fork). Optional.
- OStim VN Studio is now a desktop app (`OStimVN-Studio-<version>.7z`): one portable exe you install like a mod and
  start from MO2, like BodySlide. It has a start page, guided tutorials, quests, Translate, a scene picker with
  descriptions and moods, Install into MO2, and a Play mode that shows what each scene step does in game.
- Studio: AI apps connect to the Studio over MCP and their edits show live in the open mod (`docs/mcp.md`). The MCP
  tools cover stories and quests, with an offline index of your load order (characters, places, quests, dialogue).
- A mod's main language (`pack.json` `"language"`) and a Translate screen with export and import for an AI.
- More checker hints, each with the fix.

Changed
- Creatures need OCreatures 2.1.12 or later. OCreatures Reforged is no longer supported. OCreatures has no scene for a
  man and a dog, so Meeko's story gives a man the solo version.
- Esc closes the story menu without playing anything.
- Starts always have a starting scene, so OStim does not ask which actors to add.
- Studio: the built-in test pack and the dev tests are no longer offered.

Fixed
- With OStim Standalone 7.5.2a, a climax during a story no longer starts OStim's end-on-orgasm timer. The story
  reaches its ending and applies its end effects.
- Camera: after a story moves the scene to other furniture, the view is put back (third person and its zoom). It
  dropped to the player's head, black or blurred with Cinematic OStim Camera.
- Quests: a quest that starts after another mod's quest stage never started, and its Talk to line was dropped.
- Quests: an hour window that ends at midnight (`[21, 0]`) now means "between 21:00 and midnight".
- Quest plugins: each quest alias carries the empty voice-types subrecord the Creation Kit writes.
- Studio: several edits sent at once by an AI app could lose changes; autosave, Back and two open windows keep the
  work.
- The DLL builds with MSVC (Quests.cpp).

API (version 2)
- `pack.json` `"api": 2` is needed for a pack with quests (`quests.json`) or a `then` handoff. A pack without them
  stays API 1. OStim VN 0.10.0 has API 2; 0.9.0 has API 1.
- New in scripts: `then`, `undress`, `dress`, `expression`, `excitement`, `climax`, `equip`, `unequip`, `mute`,
  `onClimax`, `sequence`, `noBack`, line and choice requirements (`docs/reference.md`, `docs/api.md`).
- New in `pack.json`: `language`, `translatedFrom`, `category`, `summary`, `order`.
- New in `quests.json`: `startsAfter`, `when.factions`, `onEnd.globals`, `onEnd.affection`, `extends`, `cooldown`,
  `endings`.
- Local web API: `POST /api/studio/mod-file` writes a file the Studio makes into an exported mod.

## 0.9.0 (first public release, beta)

Added
- Dialogue box over OStim scenes, with names and portraits. Click to read on; the back button rereads.
- Stories with choices. The scene changes with the story, including furniture scenes.
- Portraits that change with emotion.
- Scene panel: actors, excitement, speed, Look around, switch to OStim's own interface, settings, end the scene.
- The mouse stays free during the scene; Left Alt (configurable) gives it to the camera.
- Dialogue in several languages; untranslated lines show in English.
- Settings in the overlay, the MCM and `OStimVN.ini`.
- Optional file: Jenassa: Coin and Company, an example story.
- OStim VN Studio (separate download): write and play stories without the game.

API (version 1)
- Script packs in `Data/OStimVN/scripts/<pack>/`; `pack.json` can set `"api"` (the API version the pack needs).
- Papyrus script `OStimVN`, including `GetVersion()` and `GetApiVersion()`.
- `OSVCall` console command for testing stories.
