# OStim VN Studio: plan and contracts

A browser tool for writing OStim VN stories. **Build mode** (the "Write" tab) edits a script pack (beats, lines, choices, translations,
cast, requires, setup). **Play mode** plays a script end to end: the real overlay page (the same `view/index.html` the
game shows) over a 3D preview of the scene's animations, with transitions, choices, languages and portraits. No game
needed; with the game running, the DLL's scene list fills in scenes that have no preview.

Status: v1 is built (build mode, play mode, mock and DLL `/api/scenes`), in `view/dev/studio/`, not staged into the
mod. Two servers serve it with the same API: the desktop app `studio-app/` (Tauri 2, Rust; the release's
`OStimVN-Studio-<ver>.7z`, an MO2 mod with `Tools/OStim VN Studio/OStimVNStudio.exe`) and `tools/ui-serve.py` (Python,
for dev work, run from a checkout; the release no longer ships it).

## The desktop app (studio-app/)

```
studio-app/
  ui/               the app's own pages, served at /app/: setup.html (first-run setup, ?settings=1 = Settings), setup.js, app.css
  src-tauri/        the Rust crate ostimvn-studio (bin OStimVNStudio, lib osv_studio)
    build.rs        embeds view/, ui/, scripts/, packs/ and each finished example's OStimVN/ into the exe; VERSION -> the app's version
    src/main.rs     the window (Tauri, WebView2 with its profile in <state>/webview), --serve / --port / --repo / --state
    src/server.rs   the HTTP server (axum on 127.0.0.1:8777, else a free port), routing, /api/app/*, the scan
    src/studio.rs   /api/studio/* (the contract below), install into MO2
    src/gamedata.rs installed scenes, actor types, furniture types, base scenes, scene-ids (read only)
    src/mock.rs     the mock of the DLL's web API (as tools/ui-serve.py)
    src/layout.rs   dev mode (in a checkout: the repo's roots) / portable mode (bundle unpacked into <state>/bundled/<hash>)
    src/platform.rs run from MO2 (usvfs loaded or ModOrganizer.exe parent), the Data folder above the exe, WebView2
    src/mo2.rs      MO2 instances outside MO2: ModOrganizer.ini (base/mod/profiles dirs, selected profile)
    tests/api.rs    the API against fake Data / MO2 fixtures made in a temp folder
```

- **Modes.** Dev: the exe is inside an OStim VN checkout (or `--repo`): packs, exports and the preview export are the
  repo's, as with `tools/ui-serve.py`; state in `out/studio-app/`. Portable: everything the server reads comes from
  the exe (unpacked once per build into `<state>/bundled/`); `<state>` = `%LOCALAPPDATA%\OStimVN Studio` (never next to
  the exe: in MO2's VFS a write into `Data` lands in MO2's overwrite folder). Pack roots: `my-packs/` (`<state>/packs`,
  editable, new packs), `examples/<mod>/OStimVN/scripts/<pack>` and `scripts/` (bundled, read-only: save answers 403
  `read-only`). Exports: `Documents/OStim VN Studio/mods/<name>/`.
- **Game data** (read only): the `Data` folder above the exe when there is one (run from MO2 that is MO2's VFS; a game
  folder deployed into, otherwise), else the source picked in the setup (`settings.json`: `{ kind: "data", data }` or
  `{ kind: "mo2", mods, modlist, instance, profile }`), else in dev mode `local.config.json`. The scan writes the
  preview export to `<state>/anim` (through `<state>/anim.new`, swapped in when done; `/anim/` serves it).
- **Requests** must name the server in `Host` (`127.0.0.1:<port>` or `localhost:<port>`) and, with an `Origin`, come
  from it: a page in a browser can't call the API. No CORS headers.

| App call | Does |
|---|---|
| `GET /api/app/info` | `{ app, dev, version, packs, packsPath, mods, modsPath, state, underMo2, data, source, mo2Mods, setupDone, previews, lastScan, anim }` (`packs` / `mods`: the labels for new packs and exports) |
| `GET /api/app/detect` | `{ underMo2, data, gameData: [{ path, ostim }], mo2Instance, instances: [{ name, dir, game, mods, profiles, selectedProfile, portable, ostim }] }` |
| `POST /api/app/instance` `{ dir }` | an MO2 instance from a folder with ModOrganizer.ini (404 with a `detail` otherwise) |
| `POST /api/app/source` `{ kind: "data", data }` / `{ kind: "mo2", instance, profile }` | saves where the game data comes from (an MO2 source also sets the mods folder for installs) |
| `POST /api/app/mo2-mods` `{ dir }` | the MO2 mods folder for Install into MO2 (an instance folder or a mods folder) |
| `POST /api/app/scan` `{ previews: "all" \| "base" \| "none" }`, `GET /api/app/scan`, `POST /api/app/scan/stop` | the scan in the background: `{ running, step, done, total, log, error, result: { scenes, actorTypes, furnitureTypes, previews, clips, failedClips, warning? } }` |
| `POST /api/app/setup-done`, `POST /api/app/browse` (a folder picker: `{ path }`), `POST /api/app/open` `{ what: mods \| packs \| state \| export \| mo2-mods, name? }` | the setup page's and the Studio's app-only buttons |
| `POST /api/app/install-mod` `{ name, as?, update? }` | copies the export `<mods out>/<name>/` into the MO2 mods folder as the new folder `as` (default `name`). A folder that exists: 409 `exists` (another mod, never touched; `suggest`: a free "name (2)") or 409 `installed` (one the Studio installed, marked by `ostimvn-studio.json`; send `update: true` to replace the files it wrote). 409 `no-mo2` when the mods folder is not known |
| `GET /api/furniture-types` | `[{ id, supertype }]` from `SKSE/Plugins/OStim/furniture types/` (not used by the page yet) |

## Layout

```
view/dev/studio/
  index.html        shell: top bar (Home, the open mod's name and its "Mod menu": mod settings / translate / import /
                    export text / export as mod / copy to my mods / new mod / open another mod, the steps "1 Quests ›
                    2 Stories › 3 Play" (quest / build / play), status, undo / redo, AI, Guide, Save: "✓ Saved" only
                    when the disk has what is on screen, "Saving…" while a write is on its way, "Save" in the accent
                    colour with unsaved changes, "Not saved" after a failed write), #home, #quest, #build, #play and
                    #translate panes. No language switcher: every editor edits in the mod's main language. No
                    window.prompt / confirm / alert anywhere:
                    js/build/util.js has in-page dialogs (dialog, confirmBox, ask popover, fieldError)
  css/studio.css    shell styles (dark theme, tokens shared with view/dev/anim.html)
  js/store.js       shared state + events + server calls (contract below)
  js/autosave.js    keeping the work (see "Saving" below): autosave, the Save button's state, other windows
  js/merge.js       three-way merge of a pack file changed here and on disk (also a CommonJS module)
  js/names.js       folder, plugin and export names from a mod's name (also a CommonJS module)
  js/history-nav.js the browser's Back / Forward between the steps and mods (history entries, same address)
  js/main.js        loads packs/scenes, switches modes, calls Home / BuildMode / PlayMode / QuestMode .init; opens the
                    home page on launch (never the built-in pack)
  js/home.js        the home page: create a mod, start from an example, your mods, the first-launch choice
  js/prefs.js       settings kept by the app (/api/app/prefs), localStorage as the fallback
  js/guide/         the tutorial: tour.js (engine), steps-hand.js and steps-ai.js (the steps, as data), connect.js
                    ("Connect your AI": the configs per AI app); docs/studio-onboarding-plan.md
  js/mcp/           the MCP tools shared with tools/studio-mcp (tools.js, quest-tools.js, guide.js, scenes.js,
                    protocol.js), host.js (runs them on the open mod, one undo step each), bridge.js (the /mcp link,
                    the AI panel, Follow AI)
  js/build/*.js     build mode: the script as a document (doc.js), who the story is for and its versions
                    (versions.js: the "Who is in this story" strip and the inline panel), scene picker, settings, text import/export and
                    export as an MO2 mod (textio.js), undo / redo (history.js)
  js/script-text.js script packs <-> plain text (docs/script-text.md), shared with tools/script-text.js
  js/translate-core.js  the main language and the translations of a pack (texts with their status, the
                    "translatedFrom" record), shared with the MCP tools and tools/script-text.js
  js/translate/     the Translate screen (mode "translate", Mod menu > Translate…), the main language field of Create
                    a mod and Mod settings
  js/play/*.js      play mode (owner: play agent); wouldplay.js: "would it play?", the DLL's checks in the Studio
  js/stage3d.js     the 3D scene player, from view/dev/anim.js (owner: play agent)
  js/check-core.js  the script checker, shared with tools/check-scripts.js (owner: build agent)
```

## Store (`window.Store`, js/store.js)

```js
Store.state = {
  packs: [],            // [{ dir, id, name, editable }] from GET /api/studio/packs
  pack: null,           // { dir, meta (pack.json), files: { "x.json": { scriptId: script } } }
  scriptId: "", beatId: "",
  lang: "en",           // the open mod's main language (pack.json "language"): every editor edits in it
  mode: "build",        // "home" | "quest" | "build" | "play" | "translate"
  dirty: false,
  scenes: {},           // sceneId -> { name, pack, actors:[{intendedSex, type?}], navigations:[id], destination, furniture, length, preview:bool }
  actorTypes: [],       // lower-case OStim actor types for version slots (GET /api/actor-types + scene slot types), without "npc"
  typeSpelling: {},     // lower -> the files' spelling ("spidergiant" -> "SpiderGiant"), for CheckCore.typeName
};
Store.on(event, fn); Store.emit(event, data);
//   events: "packs", "pack", "script" (selected), "beat" (selected), "change" ({ scriptId }: edited, unsaved),
//           "lang", "mode", "saved", "scenes", "actorTypes"
Store.scripts()          // { scriptId: script } over all files of the open pack (live objects)
Store.script()           // the selected script (live object; edit it in place, then Store.changed(scriptId))
Store.fileOf(scriptId)   // which file of the pack holds it
Store.changed(scriptId)  // marks dirty, emits "change"
Store.select(scriptId, beatId?)   // emits "script" / "beat"
Store.play(scriptId, beatId?)     // switch to play mode and play from that beat
Store.loadPack(dir), Store.save() // GET /api/studio/pack, POST /api/studio/save (every changed file)
Store.loadActorTypes()          // GET /api/actor-types (+ scene slot types) -> state.actorTypes / typeSpelling; emits "actorTypes"
Store.broken()           // { file: error } of the open pack: shown read-only, never saved
Store.duplicates()       // { scriptId: [files] } when one id is in several files (the later file wins; fileOf returns it)
Store.writableFile(f)    // where new scripts go: f, else the first file that loads, else a new file name
Store.confirmOverwrite   // async (file, detail) -> bool, asked when Save finds the file changed on disk
Store.snapshot()         // the pack's files as JSON text (an undo snapshot)
Store.restoreFiles(json) // puts a snapshot back; files that differ from the saved ones are dirty again; emits "change" { restore: true }
Store.save({ auto })     // one save at a time; auto: a file that doesn't merge is left (reported in "disk") instead of asked
Store.conflicts()        // files changed here and on disk that don't merge
// events: "reload" { files } (files taken or merged from disk: the views draw again from the new objects),
//         "disk" { taken, conflicts }, "saved" [results], "mod-created" { dir, ... }
```

### Saving (js/autosave.js, js/merge.js, js/history-nav.js)

- Every change is written a moment after the typing stops (at most a few seconds into a long run of typing). A new
  mod is written as soon as it is made, with its first quest and story. Opening another mod, hiding or closing the
  page, and Back / Forward to another mod save first; the browser asks before leaving only if something is still not
  on disk. Read-only packs (bundled examples) are never written.
- A save sends each file with the hash it was loaded with. When the file changed on disk since (another window, a
  text editor, the MCP tools), the two versions are merged key by key against the last loaded one: edits to
  different stories, or different fields of one story, both stay. Only the same value changed on both sides is a
  conflict: autosave leaves it and a note under the top bar asks "Keep mine" or "Take theirs"; a save by hand asks
  `Store.confirmOverwrite`.
- Text typed while a save is on its way stays unsaved (the file is compared with what was sent), so it gets its own
  save; "Saved" never shows over text the disk doesn't have.
- Studio windows tell each other about a save (BroadcastChannel `osv-studio`), and a window checks the disk when it
  gets the focus, besides every 2.5 s. Loaded files are drawn again ("reload"), keeping the field being typed in.
- The status line belongs to the open mod: it is cleared when another mod opens.
- Each step (Home, Quests, Stories, Play) and each mod opened is a history entry with the same address, so Back and
  Forward move inside the Studio.
- Names: the mod's display name is kept as typed and only ever shown as text. Folder names, quest plugin names and
  the export folder come from it through `js/names.js`: accented letters become plain ones (ö -> o, ß -> ss), markup
  such as `<b>` is dropped, anything else the servers refuse becomes a separator. A copy of an example is named
  "<name> (copy)", "(copy 2)", … so it differs from every other mod.

## Build mode layout (UX review 3, docs/ux/review-3.md)

- Left: the stories of the pack, then the beats of the open story in story order.
- Toolbar over the document: Story | Map, the problems button, "Play from the start". Every text field is in the
  mod's main language; there is no language switch here (translations: the Translate screen below).
- "Who is in this story": the versions strip; "+ Add a version for other actors" opens a panel with one
  row per actor: a "Human | Creature" switch, the creature dropdown when Creature (installed types, "Other type…"),
  and the sex switch. Remove leaves at least one row; the last row is always the player (a solo version: "Man alone",
  no Dom / Sub). A version made without some cast roles gets its own `cast` without them, and its own `setup` and
  `requires` without their names; editing the main story that way first gives its versions copies of the old ones.
- The story card: title, who it is for, Duplicate / Delete, "Place:" (where the story happens, `setup.furniture`: OStim
  decides / No furniture / a furniture type from the scene list's `furniture` values (base OStim's types without any) /
  Other…, and "Only start if one is near" = `required`), the summary, Settings. The story id ("Story id": what mods
  and the console start it by) and its file are in Settings.
- A one-line explanation of beats, then the beats. Each beat: its name (labelled "Beat"), the scene button ("Pick a
  scene" with none, the scene and "Change" with one), "Play from here", More (make start, add after, delete); the
  lines (speaker dropdown, the text field, an always-visible Emotion field, × and a drag grip); "After this beat":
  Go on to [beat] / Player chooses (question and choices) / Story ends with "+ Add the next beat"; "Flags and dev-test
  options".
- "Add a beat at the end" links the new beat from the last beat (in story order) that ends the story.
- An empty line or choice is shown as a warning ("Line 1 is empty: …"), not an error, so a new story doesn't open red.
- Furniture: a beat's scene button shows "on a <furniture>" when the scene has one, in red with "doesn't fit the
  place" when it doesn't fit the story's Place (`CheckCore.furnitureMismatch`, the same rule as the checker's warning,
  docs/schema.md). The scene picker tags each scene's furniture and has a Place filter that starts at the story's Place
  (no furniture, that type, or any). Each row has a one-line description (OStimNet's, or one built from the scene's
  actions: `js/scene-desc.js`, docs/mcp.md "What a scene shows"); the search matches it word by word, and a Mood filter
  keeps OStimNet's intents (most scenes have none). The play toolbar shows the story's Place; the 3D stage draws a scene's furniture
  as a box.
- Map: top-down (start at the top, choices side by side under their beat, loops routed up the right-hand side around
  the beats), centred; rows wrap to the pane's width, so it only scrolls vertically.
- Play toolbar: Story, Start at, Who (the version switch: Man / Woman combinations for every actor count the story's
  versions have, so a story with a solo version and a pair one offers "Man alone" next to "Man + Woman"), Restart,
  Talk (the quests as a new game), the status, and More: Place, the cast, "Would it play?", "Use stand-in scenes",
  Flags, Camera, Log, End scene (a red dot on More when the game wouldn't play the story or the log has an error).
- Play's view: a side panel (Talk, Would it play?, Flags on the left, the log on the right) takes its strip and the
  overlay page fills the rest, so the dialogue box is never under a panel; under 760 px the panel is the top half and
  the page the bottom half. A mod with no story shows an empty state (no scene, no page). A scene step the page can't
  go on from (no lines and no choices, or no next / choices / end) shows a note with Go on (when it can), Write the
  lines, End the scene. The quest preview applies a start's "after the story" from the page's end event by itself.
  In the overlay page, `html.studio` (set by bridge.js in Play only) keeps a readable text size and anchors the
  dialogue box to the bottom of the iframe.
- Narrow windows (under 900 px): the top bar wraps (Home, the mod, Save; the steps; the rest); under 760 px each
  mode's side column stacks above its editor.

## Translate screen (js/translate/translate.js, js/translate-core.js)

- A mod has one main language (`pack.json` `"language"`, default `en`), picked in Create a mod and changed in Mod
  settings. Changing it asks: the stories are already in the new language (only the label changes), or the old texts
  become a translation (`TranslateCore.rebase`). `Store.state.lang` is always the main language.
- Mod menu > Translate… opens mode "translate": Written in X, Translate into (the mod's languages with "n of m", then
  the others), the progress, To do / All texts, Export for an AI… / Import from an AI… (`BuildText` with `{ lang }`),
  Back to Stories. One row per text: where, the main text, the translation, a status chip (Not translated / Original
  changed / Translated) and Still correct for a changed one. No structural edits; quests are not listed.
- Outdated: `pack.json` `translatedFrom` = per language the FNV-1a hashes of the main texts the translations were made
  from (`TranslateCore.record`, written on Save and on Still correct). A language without a record counts as done.
- Checker: a text without the main language is an error (`CheckCore` `mainOf`); a missing translation is not.

## Undo / redo (js/build/history.js)

`BuildHistory`: snapshot based. After every Store `"change"` (all the changes of one event make one entry) it keeps
`Store.snapshot()`; typing into one field merges into one entry while the keys come less than a second apart. 200
entries at most; a pack load starts a new history. Undo restores the previous snapshot and selects the script and beat
the undone change was made at (a deleted beat comes back selected); redo selects where the change left off. It covers
every edit that goes through the Store: lines, structural edits (beats, choices, endings), renames, deletes, new
scripts and versions, and Import text (one entry). Keys: Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y in build mode (not in the text
windows or the scene picker, which keep the field's own undo); the ↶ ↷ buttons in the top bar.

## Would it play? (js/play/wouldplay.js, authoring-gaps B1)

Before Play mode starts a script it runs the DLL's checks (`Scripts.cpp` load-time "off" marks, `Evaluate`, `Choose`;
`OStimVN.psc` `CheckScript` for furniture and `"test"`) where the Studio can:

| Check | In the Studio |
|---|---|
| `invalid` | `pairing` letters, `versionOf` target |
| `cast` | the cast bound to the actors typed in the play toolbar's cast fields (a role with an `id` needs an actor with that character's name or id; an empty field = that actor is not there) |
| `actors`, `sexes` | the actor count and the play toolbar's "Who" switch's sexes, versions tried main first, unpinned actors reordered for a new thread |
| `scenes` | a beat's scene not in the Studio's scene list with no stand-in that is, or a scene that doesn't fit the pairing |
| `busy` | a toggle (only for a mod's start) |
| `hour`, `flags` | the hour set in the panel; the session's flags (editable in the panel and the Flags panel) |
| `quest`, `global`, `not-follower`, `rank`, `item`, `nearby`, `condition`, `no-<furniture>` | a toggle per requirement, passing by default |
| `test` | a `trigger: "test"` script: `CheckScript` from a mod says `test`; OSVTest / OSVCall plays it |

The toolbar shows the verdict ("Would play" / "Off in game: cast"); its panel lists each way in (Play list, starts by
itself in the start scene, a mod's StartScript, dev test) with yes or the reason key, and the game state. When the game
wouldn't play it, Play shows the reason and offers **Set it and play** when preview state can satisfy the checks.
The button changes only the needed preview flags, hour, and pass/fail switches, then plays with a dismissible list
of changes. Enable **More > Always set the game state to fit** to apply those changes automatically. The option is
remembered. **Start at** also checks whether the selected beat can show a line and offer a choice or route when
those are conditional, including flags set on entry. If Play still stops, **Game state** opens the manual controls
and **Play anyway** skips the start checks.
Scene knowledge: the exported previews, `/api/scenes`, and the ids asked with `/api/studio/scene-ids`; without the
game an animation pack's scene counts as not installed (the detail says so).

Scenes: `Store.state.scenes` merges the preview export's `index.json` (`out/anim-all` with every installed scene when it exists, else `out/anim`) (served at `/anim/index.json`; `preview: true`, has clips)
with `GET /api/scenes` (the DLL's list, or the mock's; `preview: false` unless also exported).

## Server API (tools/ui-serve.py and studio-app; owner: build agent)

Both servers answer the same; the roots below are the dev ones (the app's portable roots are above).

| Call | Does |
|---|---|
| `GET /api/studio/packs` | script packs in `scripts/`, `examples/*/OStimVN/scripts/`, `tests/packs/`, `out/studio/` (repo-relative `dir`) |
| `GET /api/studio/pack?dir=` | `{ dir, meta, files: { name: json }, errors: { name: message }, stamps: { name: { hash, mtime } }, quests }` (`quests`: the pack's `quests.json` or null; it and `pack.json` have stamps too and save through `/api/studio/save`). A UTF-8 BOM is fine; a file that doesn't parse (or isn't an object) is left out of `files` and named in `errors` |
| `POST /api/studio/save` `{ dir, file, content, base, force }` | writes one `.json` file of a pack (only under the roots above), pretty-printed, 2 spaces, UTF-8, LF. `base` is the file's `stamps` hash from the load: 409 `{ error: "changed" }` when the file changed on disk since (send again with `force: true` to overwrite), 409 `{ error: "broken" }` when the file on disk doesn't parse (never overwritten). Returns the new `stamp` |
| `POST /api/studio/new` `{ dir, name, author }` | a new pack folder with `pack.json` (id, name, author, version) and an empty `scripts.json` under `out/studio/` |
| `GET /api/studio/plugins` | the enabled mods' plugins (`.esp` / `.esm` / `.esl` at a mod's root, the top mod in the modlist wins, the base game's own left out): `[{ name, mod, size }]`, sorted. For "Extend a mod" (`extend-a-mod.md`) |
| `GET /api/studio/plugin?name=` | one of those plugins' bytes (`application/octet-stream`), read by the page's `js/plugin-read.js`; 404 when no enabled mod has it, 413 over 64 MB. Read only |
| `GET /api/studio/scene-ids?ids=a,b` | for scene ids the Studio's list lacks: `{ id: { base, near, scene } }`. `base`: a base OStim scene (`scene` has its slots, as in `/api/scenes`); `near`: for an `OStim…` id base OStim doesn't have, the closest base ids (a likely typo); `null` otherwise. Only the asked ids and their near matches leave the server |
| `POST /api/studio/export` `{ dir, name }` | the pack's **saved** files as an MO2 mod: `out/studio-mods/<name>/OStimVN/scripts/<pack id>/` (pack.json, the script files and `quests.json`, copied as they are on disk), `README.txt` (scripts, install steps) and `meta.ini` (like `tools/install.ps1`'s). The pack folder is replaced whole. 409 `{ error: "broken", files }` when a file doesn't load; 400 for a name with slashes or `..`. Returns `{ path, rel, pack, files }`. Never writes outside `out/studio-mods/` |
| `POST /api/studio/mod-file` `{ name, path, base64 }` | writes one binary file (the bytes as base64, at most 64 MB) into the exported mod folder `out/studio-mods/<name>/<path>`, for files the page makes itself (the quest editor's `.esp`, `SEQ/*.seq`, ...). `name` as for export (no slashes); `path` relative, `/` (or `\`) separated, no `..` or `.` parts, no absolute path, drive letter or `:`, none of `<>"\|?*`, no part ending in a dot or space, no reserved device name. Folders are made; a file there is replaced; the mod folder need not be exported first. Returns `{ ok, path (absolute), rel, bytes }`; 400 for a bad name, path or base64 |
| `POST /api/studio/copy` `{ dir, to, name? }` | an editable copy of a pack (a bundled example) as `<new-pack root>/<to>`; 409 when it exists. `name`: the copy's display name, written into its `pack.json` (the Studio sends "<name> (copy)"). Returns `{ dir }` |
| `GET /api/actor-types` | the OStim actor types the enabled MO2 mods define: the `type` of each JSON in `<mod>/SKSE/Plugins/OStim/actor properties/` (any case), plus `"npc"`; names only, read once (docs/versions.md section 3). Env `MO2_MODS`, `MO2_MODLIST` |
| `GET /api/scenes` | mock: the scenes of `out/anim/index.json`, the base OStim scenes the Studio's packs name in a beat, and every installed scene of the enabled MO2 mods (metadata only: slots, furniture, moves, length), in the DLL's shape below. With the game, the DLL's list is used |

## DLL scene list (`GET /api/scenes` on 127.0.0.1:8790; owner: game agent)

```json
[ { "id": "OStim2PStandingApartMF", "name": "Standing Apart", "pack": "OStim", "actors": [{ "intendedSex": "male", "type": "npc" }, { "intendedSex": "female", "type": "npc" }],
    "navigations": ["OStim2PStandingApartToHoldingMF"], "destination": null, "furniture": null, "length": 2.0, "speeds": 1 } ]
```

Read from the scene JSON files under `Data/SKSE/Plugins/OStim/scenes/` (MO2's VFS shows every enabled mod's), once,
on the web thread, cached. A slot also has `dominant` (only when tagged) and `requirements` (only when it has some).
No tags or actions in the output.

## Play mode: page ↔ studio bridge

The page runs in an iframe: `/index.html?studio=1`. In studio mode `view/js/bridge.js` sends every `Bridge.call` to
the parent with `postMessage({ osv: "call", id, op, args })` and takes `{ osv: "reply", id, ok, data|error }` and
`{ osv: "event", type, data }` back. The studio is the "DLL": it owns the scene state (sceneId, speed, actors, auto),
answers `ready/state/navigate/jump/speed/auto/stop/scripts/sets/event/log/play`, drives the 3D stage (navigate = play
the route with transitions; jump = cross-fade), and posts `start/node/state/end` events like the DLL does. Scripts
come from the Store (unsaved edits play at once), each with the mod's main language as `language`. The toolbar's
Preview language (shown when the mod has a translation) sets the page's language with `{ osv: "lang", lang }`.

What a story does in game beside its lines (clothes, undressing scenes, faces, excitement, climax, equip objects, moans,
sequences, `onClimax`, `then`) shows in the **In game** row under the scene, in short words from
`js/play/effects.js` (the same words the MCP's `would_play` / `preview_quest` walk reports): the beat's when it starts,
a line's face when the line shows (the page's `actors` op with `why: "line"`), and on Back the excitement put back
(`why: "back"`). The host keeps excitement and climax counts as the DLL reports them: a held climax waits at 100,
**Climax: <actor>** (stories with `climax` or `onClimax`) makes that actor climax now, so the page's Director follows
`onClimax`; a held one does nothing. A sequence plays until **Sequence ends**, then the story goes on by itself.

Furniture: `CheckCore.furnitureChildOf` mirrors OStim's furniture type tree (`furniture types/*.json` `supertype`: bed → none, single/double bed and bedroll → bed, bench → chair, ...). The play host refuses a jump across furniture types like the DLL, and the checker warns about a beat whose scene doesn't fit the story's Place.

Checker (`js/check-core.js`): `typo(sceneId)` (optional) gives the closest base ids of an `OStim…` id base OStim
doesn't have; such a beat scene or stand-in gets "a typo?" instead of "from an animation pack" (C2). The Studio fills it
from `/api/studio/scene-ids`, `tools/check-scripts.js` from the base scene files.
It also exports `furnitureMismatch(setupFurniture, sceneFurniture)` ("" or why the scene doesn't fit the story's
Place) and `furnitureIs(sceneType, type)`; the furniture warning uses the scene data's `furniture` (the Studio's scene
list, `tools/check-scripts.js`'s base scene files).

## Later

- Story view: chapters, flags each script sets and reads, what unlocks what.
- Quest spec export for houseCARL-built `.esp` files.
- Thumbnails, skinned bodies from the player's own game files (local only).
