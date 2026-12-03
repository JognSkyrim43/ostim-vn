# Changelog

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
