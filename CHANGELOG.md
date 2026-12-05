# Changelog

## Unreleased

Added
- Lines and choices can use story requirements, and Next can follow the first passing route in a beat.
  Studio Play, the checker, and the Studio MCP tools support the same fields.
- A beat can set `"noBack": true` to cut Back history when it shows. An `onClimax` jump also cuts Back history,
  including when it happens during a sequence. Studio Play follows the same rules and restores flags on ordinary Back.
- Checker hint: a strap-on put on over a scene where nothing goes in (grinding, licking): the toy is only in the
  lines.
- Studio MCP guide: no safewords or consent check-ins in "meaner/filthier" stories unless the user asks; what "a
  choice that matters" is; the strap-on goes on a scene where the wearer uses it.
- mcp-bench: the brief set (`--set brief`): three scenarios, each one detailed message like a subagent brief.
  would_play checks a story at its own `requires.hour`; the quest walk stands where the next start wants the player
  and lets an hour pass at a time, so starts with short windows (21-0) show.
- Studio Play mode shows what each scene step does in game in an "In game" row under the scene (clothes, undressing
  scenes, faces, excitement, climax, equip objects, moans, sequences, onClimax, then), a line's face when it shows,
  and the excitement Back puts back. "Climax: <actor>" buttons test onClimax branches (a held climax does nothing); a
  sequence plays until "Sequence ends", then the story goes on.
- Studio MCP: `would_play` and `preview_quest` take `"choices"` (index, text, the beat it goes to, or
  `{"climax": who}`) and walk the story: each beat's effects in words, the choice taken, the flags it sets.
  `preview_quest` applies those flags before the quest's onEnd, so a story's ending flags no longer need faking.
- Studio MCP: scene roles in plain words from the scene data (`roles` in scene_info, find_scenes, next_scenes and
  add_beat's `scene_shows`): who sits, lies or kneels, who is on whose lap or on top, who sets the pace.
- Checker: a warning (a hint) for climax "now" on a beat whose scene has no sex, or "allow" there with no sex after
  it, with the fix (release on the sex beat, or onClimax to the afterglow).
- mcp-bench: `--follow-up <run>/<scenario> "message"` sends one more turn to a finished scenario and scores it again.
- Checker hints (warnings with a fix): a speed above the scene's top speed; a story for three or more with two slots
  of the player's sex and no `setup.positions` for the player; an ending on the climax or an afterglow with no talk;
  in quests, affection that no start reads, three talk meetings that can play back to back, and an opening (narrator
  lines, a greeting) that names a time of day or a place the start doesn't check.
- Studio MCP: add_beat / edit_beat note a scene OStim can't move to from the beat before (with next_scenes "to");
  check says "no edits since the last check" when nothing changed; add_start takes `endings` (end effects per end
  beat).
- mcp-bench: a turn the provider's content filter refused is marked "blocked", and results.md says the scenario was
  provider-blocked instead of scoring it as a model failure.

Changed
- Studio MCP guide: list each ask of the latest message and the call that built it before replying; what "meaner" /
  "filthier" means per beat; the strap-on is the only toy; pin the player's slot in a three-person story; gate a start
  that leads to a transform, or give it a fallback; a slow-romance recipe (affection per ending, gated meetings, a day
  between them, a journal stage per ending).
- Studio Play: the "Who" switch takes the first pairing a newly picked story fits (two women, a creature), also when
  the story is picked while another one plays.
- Studio MCP guide: read a scene's roles before writing who does what; release the climax on a sex beat (or
  onClimax), the afterglow after; every expression and emotion name, and the closest one when there is no exact match
  (a smirk: "smug").
- Studio MCP guide and docs: check the lore before writing for a named character, and read an extended mod's own lines
  first (find_dialogue, find_quests, find_places); one furniture per story with a standing -> bench -> bed chain
  example; a story a quest starts uses trigger "quest"; on_end runs at a `then` handoff; affection keys in
  quests.json; flags with the pack's own prefix; patterns for N days between two starts, picking one of two
  characters, and "the other one is jealous next time" (`quests.md`, "Patterns").
- Studio MCP guidance: shorter add_beat, edit_beat and add_start descriptions (the optional extras one line each, the
  details in the guide); a "first story" path at the top of the guide and a "quests" topic; the extras marked
  optional; the "then" chain in the workflow and features with an example; a passing check lists a short checklist;
  better fixes for a missing base fallback (when base OStim has none for that furniture) and for a quest start with no
  version for the player (add a version).

Fixed
- In OStim Standalone 7.5.2a, a forced or natural climax during a story no longer triggers OStim's end-on-orgasm
  timer. The story can reach its ending and apply its end effects with the player's OStim settings preserved.
- Quest conditions: an hour window that ends at midnight (`[21, 0]`) is one condition, "between 21:00 and midnight",
  not an "or" pair that read as always true.
- Studio MCP: `add_start` dropped the `cooldown` of an event start.
- Studio MCP: a Studio page left open on older code reloads itself and takes no calls (the AI gets a clear error).
  A story that mixes furniture (standing, bench, bed) is an error with the `then` fix, and so is a bed or bench scene
  in a story without `setup.furniture`; a new story on furniture sets it. `add_actor` with only a form id fills the
  name or refuses, and works before any quest; a story a quest starts gets trigger "quest"; no "happens again every
  time" warning when the start's own flag stops it; `add_start` `replace` names a missing start (or takes the old
  id); building warnings are only counted in write replies; a missing base fallback is mentioned when a beat is added.
- Camera: when a story moves the scene to other furniture (a chain's `then`, or furniture picked in OStim's menu),
  OStim restarts its scene camera and the view dropped to the player's head (black or blurred with Cinematic OStim
  Camera). OStim VN now puts the camera back as it was before the move (third person and its zoom). Nothing changes
  when the camera wasn't moved. Tested in game with Cinematic OStim Camera (chair and bed moves).
- Studio MCP: several edits sent at once (an AI app's parallel calls) could lose changes, and the tools could then
  disagree about a story (two choices in one, one in another). With the Studio open in two tabs, each call went to
  either tab's own copy of the mod. Now only the first tab takes the calls (the other says so), and the tools run
  one call at a time, in order. `set_choice`'s `new_beat` refuses a field it doesn't take instead of ignoring it.
- Quests: a quest with **startsAfter** (another mod's quest stage) never started: CommonLib's `TESQuest::IsRunning()`
  is true for a quest that never ran. The DLL now reads the quest's enabled flag.
- Quests: a Talk to start of a quest that isn't running at load (startsAfter) was dropped ("is not in the plugin"):
  the game loads a quest's dialogue only while it runs. Its line's id now comes from the plugin's load index.
- Tested in game: the campfire's Again and affection, the inn's arrive and wake starts and Where conditions, the
  Amorous Adventures extension (each TEST.md says what is left).

Added
- Studio MCP: an offline index of the load order's plugins (characters, places, quests with their stages and journal
  text, dialogue), cached. `list_characters` finds any named character without the game; new `find_places`,
  `find_quests` and `find_dialogue` (a character's or a quest's existing lines, the extended mod's first).
- **Their scene or yours** (Extend a mod): where the extended mod plays its own sex scene, the player can choose
  "Play the original scene (<mod>)" or "Play the new scene (OStim VN)". A quest start's `endings` add end effects for
  the end beat the story reached, and `onEnd.quests` can set another mod's quest stage (once the scene is over, so the
  scene that stage starts can play). The Studio's Browse → Quests reads the mod's stage scripts (.pex) and marks a
  stage that starts an OStim or SexLab scene, with the suggestion and a button for the hand-over. The Amorous
  Adventures example offers both (AA's own love scene with Aela, or ours) next to "Just hold her tonight".
  `docs/extend-a-mod.md`, "Their scene or yours" (not tested in game yet).
- **Clothes per scene step**: a beat can take clothes off (`undress`: everything, or the head, top, bottom, hands or
  feet, for everyone or one person) or put them back on (`dress`). OStim does it, so it still puts everything back on
  when the scene ends. A scene step's scene can now also be one of OStim's undressing animations (it plays once, then
  the lines show). The Studio has a "Clothes" row on each scene step and "Clothes at the start" in the story card;
  the MCP's `add_beat` / `edit_beat` take `undress` / `dress`. `docs/reference.md` section 9c. Example:
  `examples/evening-chain` (not tested in game yet).
- `docs/reviews/ostim-features.md`: other OStim NG features stories could use, ranked.
- **Faces, climax, excitement, objects, moans and sequences per scene step** (OStim does each): a beat can play a
  face (`expression`, also on one line), set `excitement` (Back restores it), hold climax off, allow it or make it
  happen (`climax`), put on or take off equip objects such as a strap-on or a book (`equip` / `unequip`), and mute or
  unmute the moans (`mute`, also for the whole story). `onClimax` goes to a scene step when someone climaxes.
  `sequence` plays an OStim sequence as a scene step and goes on when it ends. The MCP's `add_beat` / `edit_beat` /
  `edit_story` take them. In the Studio: an "Actors" row on each scene step, a "Face" field on each line, and "During
  the story" (moans, where a climax leads) in the story card. `docs/reference.md` section 9d. Example:
  `examples/evening-chain` (the bed story). Not tested in game yet.
- Studio: the scene picker shows what each scene shows in one line, searches by it and has a Mood filter. The
  descriptions, moods and positions are OStimNet's (the installed one, else a bundled copy); scenes without one get
  a description built from their actions, as OStim Navigator does. Both by tetherball88, used with permission.
- MCP: `find_scenes` searches descriptions (`text`) and filters by `intent` and `positions`; `scene_info` gives the
  description, intent and positions; `next_scenes` a short description per move; new `scene_words` lists the real
  action, tag and position names with counts.
- Stories in a row across furniture: an end beat's **Then** plays another story with the same people, on a chair, a
  bed or other OStim furniture near them (`then`, `docs/api.md` section 5). The scene keeps running: OStim moves it to
  the furniture with a short fade, and the next story starts there. A fallback story plays where they are when none is
  near, else the scene ends. The Studio has a "Then:" row on a story's end; the checker and the MCP's `would_play`
  check that the next story fits. Example: `examples/evening-chain` (not tested in game yet).
- Quests: **Again** on a start: only once, once a day, or after some hours or days (`cooldown`). After its story
  reaches its end the start doesn't show until then (a float global in the plugin, compared with GameDaysPassed).
- Quests: **affection**, a per-actor value (0 to 100) that a story's end raises or lowers (`onEnd.affection`, a notice
  "Lydia liked that.") and a start can need ("affection at least 3"). It is the actor's rank in a hidden faction of
  the plugin, so conditions need no script. Optionally the vanilla relationship rank follows (friend, confidant, ally,
  lover at the values you pick; only raised unless you allow lowering), so other mods see it. The Play preview has a
  Wait button and shows the values. Example: `examples/lydia-aela-campfire` (not tested in game yet).
- Fixed: `examples/lydia-aela-campfire/TEST.md` named 20:00 for a line that shows from 18:00.
- Studio: **Extend a mod** (`docs/extend-a-mod.md`). Pick an installed mod's plugin, browse its quests (stages with
  journal text), people, globals, factions and dialogue, and use them as hooks: start my quest when theirs reaches a
  stage, show a line only at their stage / with their global / in their faction, a new line for their character, set
  their global after a story. The export has that mod's plugin as a master and copies none of its records; its
  README says to install that mod first. Quest fields `startsAfter`, `when.factions`, `onEnd.globals`, `extends`;
  OStimVN.dll starts `startsAfter` quests and sets the globals. Example: `examples/amorous-adventures-extension`
  (a story for Aela after Amorous Adventures' romance).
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
- Studio: a Quests mode next to Stories (then called Write) and Play (quests, people, stages, start cards, a flow view, checks in plain
  words). Play mode has a quest preview: pick a line, play its story, see the journal. Export as mod also writes the
  quest plugin (a light, ESL-flagged `.esp`) and its SEQ file.
- Studio MCP and `tools/osv-studio.js`: `list_quests`, `new_quest`, `edit_quest`, `add_start`, `preview_quest`,
  `export_esp`; `check` includes the quests.
- `tools/test-quests.js`: the plugin writer's tests (round trip, layout against the hand-made plugins, lint).
- Example `examples/quest-editor-demo/`: a quest made with the quest tools.
- Quests: the people of a quest are now **actors**, and an actor is a human or a creature (an OStim actor type:
  a dog, or Farkas in his werewolf form). A start is **Talk to** (a dialogue line) or **Interact** (a prompt such as
  "Pet" on the actor, an Activate entry of the quest's perk); creatures can't talk, so their starts are Interact. With
  a creature, Who is the player's sex. The DLL gives each quest's perk to the player and starts the story when the
  prompt's effect lands (not built or tested in game yet). Example `examples/quest-creatures/`.
- Studio: the versions panel's switch reads **Human / Creature**.
- Studio: a home page on every launch (Create a mod with a name only, then a story, a quest with a story or nothing;
  Start from an example, grouped with a line each; your mods; the scene scan and the AI link). The built-in pack
  and the dev tests are no longer opened or offered (`?dev=1` shows them).
- Studio: the top bar shows the open mod with a Mod menu, and the steps **1 Quests › 2 Stories › 3 Play** instead
  of the Write / Play / Quests tabs and the pack dropdown. On screen a pack is a "mod" and a beat a "scene step".
- Studio: a first-launch choice (with an AI assistant, by hand, or skip), kept in the app's settings, and a guided
  tutorial for each (coach marks, "Step n of N", skip, resume later; each step finishes when you really do it).
- Studio: AI apps connect to the Studio itself over MCP (`/mcp`, or `OStimVNStudio.exe --mcp` for apps that start a
  command). Their changes show up live in the open mod, each one an undo step named "AI: …", listed in the AI panel,
  with Follow AI. Connect your AI gives the configs for OpenCode, Claude Desktop, Claude Code and Cursor
  (`docs/mcp.md`). Files changed on disk while the Studio is open are reloaded.
- Studio Quests: the flow shows "(no line yet)" for a start without words, the keys hide behind "Show keys
  (advanced)", and the checks name quests, lines and people and jump to the field when clicked.
- `pack.json`: `category`, `summary` and `order` for how the Studio lists a mod among the examples.
- `tools/studio-mock.js` (a fake game and MO2 instance for testing the Studio on any OS) and `tools/studio-e2e.js`
  (headless tests of the home page, both tutorials and the MCP link).

- A mod's **main language** (`pack.json` `"language"`, default English): the Studio asks for it in Create a mod and
  changes it in Mod settings (with a choice: relabel, or make the old texts a translation). Every editor writes in it.
- Studio: a **Translate** screen (Mod menu > Translate…): each text next to its translation in a chosen language,
  marked Not translated / Original changed / Translated, with Export for an AI / Import from an AI. No structure
  edits there. `pack.json` `translatedFrom` records what each translation was made from.
- Studio: Play mode's **Preview language** (when the mod has a translation).
- Studio MCP: `list_translations` and `set_translations`; `language` for a new pack; `list_packs` shows `language`
  and `translations`.

Changed
- Studio tutorial (By hand): the choice step asks for one thing at a time and rings that control (Player chooses,
  each choice, Add choice, New scene step…, Add line in each branch), with example choices and lines to copy. The
  quest step rings Complete the quest, the lines step the empty line, and the Mod menu step asks for one click at a
  time.
- Creatures: OCreatures 2.1.12 or later (the LoversLab fork; OCreatures Reforged is gone). It is detected by
  `OCreatures.esp`; Meeko's dog scene is `OCrCanineIdleFC`, Farkas' werewolf scenes are `FlufyWerewolfGoodBoy-1` and
  `FlufyWerewolfVanhelsingHowl-1` (FlufyFox Animation Pack). OCreatures has no scene for a man and a dog, so Meeko's
  `dog-meet-m` is gone and a man gets the solo story.
- Quest plugins: each quest alias carries an empty voice-types subrecord (VTCK), as the Creation Kit writes it;
  the example plugins are exported again.
- Studio: no language switch in the top bar; stories are always edited in the main language.
- The overlay falls back to a text's pack main language (then English) when the player's language has no translation.
  `OStimVN.dll`, the Studio app and `tools/ui-serve.py` pass the main language with each script (`language`).
- Checker: a text without the main language is an error (was a warning about a missing English text); missing
  translations are counted, never problems. An invalid `pack.json` `"language"` is an error.
- `tools/script-text.js` and `export_text` / `import_text` default to the main language and mark outdated
  translations with `# changed`.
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
