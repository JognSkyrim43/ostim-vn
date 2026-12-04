# Changelog

## Unreleased

Added
- OStim VN Studio as a desktop app (`OStimVN-Studio-<version>.7z`): one portable `OStimVNStudio.exe` you install like
  a mod and start from MO2, like BodySlide. Run from MO2 it reads your game's Data folder with every enabled mod; on
  its own it finds your MO2 instance and profile. A first-run setup scans your scenes and makes the 3D previews (no
  Python, no scripts, no config file to edit); Settings > Rescan later.
- Studio: **Install into MO2** after Export as mod (a new mod folder, never over another mod), **Copy to my packs**
  for the bundled examples.
- Studio API: `POST /api/studio/mod-file` writes a file the page makes (a plugin, a SEQ file) into an exported mod.
- Quests without code (`docs/quests.md`): a pack's `quests.json` holds quests with stages, journal text, objectives
  with map markers, and starts: a line to pick when talking to someone, the reply, the story it plays, and what
  changes when the story reaches its end (stage, completion, flags). Starts show by quest stage, time of day, the
  person following the player, flags, and who the player and the person are (anyone, man and woman, two women, two
  men).
- Studio: a Quests mode next to Write and Play (quests, people, stages, start cards, a flow view, checks in plain
  words). Play mode has a quest preview: pick a line, play its story, see the journal. Export as mod also writes the
  quest plugin (a light, ESL-flagged `.esp`) and its SEQ file.
- Studio MCP and `tools/osv-studio.js`: `list_quests`, `new_quest`, `edit_quest`, `add_start`, `preview_quest`,
  `export_esp`; `check` includes the quests.
- `tools/test-quests.js`: the plugin writer's tests (round trip, layout against the hand-made plugins, lint).
- Example `examples/quest-editor-demo/`: a quest made with the quest tools.

Changed
- The Python version of the Studio, the checker and the MCP server for AI agents are now
  `OStimVN-Studio-Tools-<version>.zip`.

API (version 2)
- `OStimVN.dll` runs the quests of a pack's `quests.json` when its plugin is enabled: picking a start's line starts
  the story (`CheckScript`, `StartScriptWith`), its end applies the start's end effects, objectives follow the quest
  stage, flag conditions reach the dialogue through globals. No Papyrus per mod (`docs/api.md` section 7, "Quests").
- `GetApiVersion()` and `/api/info` return 2. A pack with quests sets `"api": 2`.
- `/api/characters`: a unique NPC with one placed reference has `ref`.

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
