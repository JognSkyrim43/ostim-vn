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

Changed
- The Python version of the Studio, the checker and the MCP server for AI agents are now
  `OStimVN-Studio-Tools-<version>.zip`.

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
