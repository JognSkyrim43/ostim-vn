# OStim VN: the guide for agents and contributors

This is the one home for the project's rules and working notes. `CLAUDE.md` adds only what is specific to one
machine and to Claude Code (paths, saves, MCP servers) and points here.

A standalone SKSE mod for Skyrim SE / AE / VR. When the player is in an OStim scene, it draws a visual-novel dialogue
box and a scene panel over the game (a Magelight UI page). It shares no code or save data with other mods.

What the overlay does in a scene (`view/js/panel.js`, `view/js/director.js`):

- The VN director plays script packs: it moves the OStim scene to each beat's scene as the player reads. Without a
  script, Next past the last line steps the scene on (faster, then to another scene).
- The top panel shows each actor with their excitement, the speed (− / +), Look around (the mouse turns the camera),
  OStim (switch to OStim's own interface, Prism, to pick moves by hand), Settings and End (asks once).
- Choices and Play buttons (stories for the running scene) sit above the text box.
- OStim's auto mode has no control in the panel. It runs with OStim's own key, and the director waits while it runs.

## Machine paths

Nothing in the repo names a folder on your machine. Copy `local.config.example.json` to `local.config.json`
(git-ignored) and fill in your MO2 instance, profile and, for the DLL, where CommonLib and vcpkg live if not in
`extern/`. Every key has an environment variable that wins over the file. `powershell -File tools\config.ps1` prints
what the tools will use. Read by `tools/lib/config.js`, `tools/config.ps1`, `tools/ui-serve.py` and
`dll/CMakeLists.txt`. The keys also hold the build folder, the skeleton for the scene preview and the install folder
name. `"offline": true` builds only from what is installed. No machine path goes into tracked files.

## Mod manager rules

- Never edit files inside other mods' folders. New content goes into new mod folders.
- Back up your MO2 profile before you change it, and close MO2 while editing `modlist.txt` / `plugins.txt`.

## Adding content

- Read `docs/modding.md` (how) and `docs/resources.md` (scene ids, character ids, actor and furniture types, paths,
  API) first. The docs map is `docs/README.md`.
- To write or edit stories, use the Studio tools: the MCP server `osv-studio` (`tools/studio-mcp`, registered in
  `.mcp.json`) or, from a shell, `node tools/osv-studio.js <tool> ...` (same tools; `node tools/osv-studio.js guide`
  first). For any call with text in it, write the arguments to a JSON file and pass `--file args.json` (no quoting
  problems). A story is done after `check`, `would_play` and `critic` (the user decides what the critic's findings
  change). Details: `docs/mcp.md`; which model: `docs/mcp-models.md`.
- Run `node tools/check-scripts.js` after editing scripts (every message and its fix: `docs/errors.md`). It reads the
  same installed scenes as the Studio MCP.
- Story ids get your mod's own prefix. Ids that start with `osvdev-` are reserved for OStim VN's dev tests; the
  checker reports them as errors in any other pack.
- The story-mod API (script packs, cast, gating, saves, Papyrus, OStim builder integration) is `docs/api.md`, with
  example mods in `examples/` and recipes in `docs/recipes.md`. The player-facing guide is `docs/player-guide.md`.
- Quests without code (`quests.json`, the Studio exports the plugin): `docs/quests.md`; hooks into another mod's
  quests and people: `docs/extend-a-mod.md`. Quests in hand-made plugins (houseCARL): every objective the player should follow needs a target, or the compass and map show
  no marker. Add a reference alias for the person or place (a forced reference to the placed ref, not the base
  NPC), raise `NextAliasID`, and add a `QuestObjectiveTarget` with that alias's id to each objective's `Targets`. An
  alias added to a quest that is already running in a save fills only after the quest restarts (`stopquest` then
  `startquest`; `resetquest` left it empty; then `setstage` back to where the save was). houseCARL can't
  write a plugin while the game has it loaded: stop the game first.
- A story a player should find needs a way in that isn't the console: a quest and dialogue (`examples/jenassa-showcase`)
  or a perk's Activate entry (`tests/fixtures/OSVEx_DogPetting.esp`, the hand-made "Pet" on dogs). Activate entries take `PerkConditionTabCount` 2
  (perk owner, target); with 3 the choice never shows.
- In game, `OSVCall` calls the Papyrus API from the console (`docs/api.md` section 9).
- The test scene ids (base OStim, Open Animations RE, furniture, solo, other pairings) live in `docs/resources.md`.
- Portrait packs: `docs/packs.md`. The built-in one lives in `packs/` and is staged to `OStimVN/portraits/` (dev installs
  only). Keep `docs/pack.schema.json`, the DLL (`dll/src/Characters.cpp`) and the mock in step. New portraits with an
  image model: `docs/portraits.md` (`tools/portraits/portraits.js`; the OpenRouter key from the env or
  `~/.config/ostimvn/openrouter.key`, never in chat or the repo).

## Dev tests

- The dev test scripts are ordinary script packs with `trigger: "test"`: `osvdev-basic` in `scripts/ostimvn/`, and
  `osvdev-api`, `osvdev-dom`, `osvdev-fallback`, `osvdev-no-fallback`, `osvdev-furniture`, `osvdev-solo` in
  `tests/packs/ostimvn-dev/` (not shipped; copy into the installed mod's `OStimVN/scripts/` for a session).
- `OSVTest` (console; only with `[Dev] Commands = 1` in `OStimVN.ini`: `tools/stage.ps1` sets it for dev installs, the
  player file ships 0; it also needs a dev install: the release files leave out `osvdev-basic` and `js/test.js`, so
  on a release install the scene starts but never advances) starts the managed test `osvdev-basic` with the
  console-selected actor, or Lydia (enabled if the save has her disabled). The DLL starts it through OStim's
  `OThreadBuilder` with no furniture, no undressing, no auto mode and no post-scene dialogue (`dll/src/Test.cpp`).
  The page plays the script with timed reading and ends the scene (`view/js/director.js`, `view/js/test.js`). Timed
  reading is a dev-test feature only, not a player setting.
- The base scenes are MF. With OStim's "intended sex only" on, use a save with a male player. With a female player
  the test fails early with a clear message.
- Progress and the result go to `OStimVN.log` (`test: osvdev-basic: … PASS` / `FAIL at '<step>'`). In a browser,
  `view/index.html?test=osvdev-basic` plays it against the mock.
- Other mods react to OStim scene starts (for example a "Configure Scene" dialog). Close them right away with their
  Cancel / Keep option, never Confirm, and check a screenshot that they are gone. Never leave one open.

## UI iteration

- Work on the page without the game: `view/dev/harness.html` (interactive; serve it with `tools\ui-serve.ps1` and
  open http://127.0.0.1:8777/dev/harness.html) and `tools\ui-shot.ps1` (a PNG per scenario in `out\shots`; run with
  `powershell -ExecutionPolicy Bypass -File`). Look at the shots after every UI change, at 2560×1440 and 1920×1080,
  and check the dashed game-UI zones for overlaps.
- Add a scenario to `view/dev/scenarios.js` for every new UI state.
- `tools/ui-serve.py` also mocks OStimVN.dll's web API (`/api/characters`, `/api/nearby`, `/api/portraits`, ...) with
  a small fixture list, so `characters.html` works without the game; mock uploads go to `out/mock/`. Keep the mock in
  step with `dll/src/Web.cpp`.
- Scene preview without the game: `tools\anim-export.ps1` decodes the scenes in a list (default
  `tools/osv-anim/test-scenes.txt`; `-Scenes <ids.txt>` for any other list) with their .hkx clips, navigations and
  transitions to `out/anim/`. All installed scenes: `-Scenes out/all-scene-ids.txt -Out out/anim-all` (the ids from
  `/api/scenes`; about 1.2 GB, clips in the compact OSVA v2 format of `tools/osv-anim/FORMAT.md`). Each actor plays
  the clip of its `animationIndex`. Creature clips come through the FNIS lists and play on their own skeletons; the
  vanilla ones are extracted from the BSAs to `out/skeletons` (houseCARL `bsa_extract`,
  `meshes/actors/**/skeleton*.hkx`). The server serves `out/anim-all` at `/anim/` when it exists (`OSV_ANIM`
  overrides); open http://127.0.0.1:8777/dev/anim.html. It reads your own MO2 instance: never commit or ship its
  output. `tools/osv-anim` is GPL-3.0-or-later (decoder vendored from mudcrab).
- Studio desktop app: `studio-app/` (Tauri 2; `cargo test` and `cargo build --release` in `studio-app/src-tauri`,
  smoke test `tools\studio-app-smoke.ps1`). The same API as `tools/ui-serve.py` in Rust: change both together. Run
  inside the repo it uses the repo's roots (dev mode); the release exe is portable and keeps its state in
  `%LOCALAPPDATA%\OStimVN Studio`, never next to itself (`docs/studio-plan.md`, "The desktop app").
- Studio (`docs/studio-plan.md`): http://127.0.0.1:8777/dev/studio/ (served by `tools\ui-serve.ps1`). It opens on
  the home page; the top bar has the open mod and the steps 1 Quests, 2 Stories, 3 Play (`?dev=1` lists the built-in
  pack and the dev tests on the home page). The "1 Quests" step edits a pack's `quests.json` and exports its plugin.
  Build mode (the "2 Stories" step) edits script packs (it saves to the repo's pack files; test saves go to a pack made under
  `out/studio/`). Play mode plays a script in the real overlay page (iframe, `?studio=1`) over the 3D preview, with
  the Studio acting as the DLL (`view/dev/studio/js/play/host.js`). `view/dev/studio/js/check-core.js` is the checker
  shared with `tools/check-scripts.js`. Script packs as plain text with markers (for AI rewrites and translations):
  `docs/script-text.md`, Export text / Import text in the Studio, `node tools/script-text.js` on the command line.
- Studio onboarding (`docs/studio-onboarding-plan.md`): the home page, the tutorial (`view/dev/studio/js/guide/`, steps
  as data) and the live MCP link (`/mcp` in `studio-app/src-tauri/src/mcp.rs` and `tools/ui-serve.py`, the page side
  in `view/dev/studio/js/mcp/`; the tool code is shared with `tools/studio-mcp`). On a Mac or with no game:
  `node tools/studio-mock.js` (fake Data folder and MO2 instance in `out/mock-game/`, then the browser version on
  port 8781; `--app` for the app's server) and `node tools/studio-e2e.js` (headless Chrome through home, both
  tutorials, a careless user on them and the MCP link; `--app`, `--opencode`; screenshots in `out/studio-e2e/`).
- `docs/reviews/` holds audits (OStim features, quest techniques): historical working notes.

## Build

| Command | What it does |
|---|---|
| `powershell -ExecutionPolicy Bypass -File tools\build.ps1` | runs `dll\build.cmd`, writes the whole output to `out\build.log`, shows the errors (or the last lines), ends with `BUILD OK` or `BUILD FAILED`; exit code 0 or 1 to match. `-Clean` wipes the build folder first |
| `dll\build.cmd` | the build itself (MSVC + Ninja, RelWithDebInfo), output to the console; `build.cmd clean` wipes first |

If the CMake cache points to another checkout's `dll/`, the build reports why, clears the build folder, and configures it again.

The DLL lands in the configured build folder (`buildOut`, default `out\build`). Third-party code is
`extern/commonlibsse-ng` (pinned submodule, fetched only by `tools\get-commonlib.ps1`: it is `update = none`, so clones
and worktrees skip it; never `git submodule update --recursive`, which pulls all of OpenVR), `extern/magelight` (vendored header) and vcpkg (`dll/vcpkg.json`), unless
`local.config.json` points elsewhere.

## Layout

- `dll/`: OStimVN.dll (CommonLibSSE-NG, SE + AE + VR).
- `dll/include/OStimVN_OStimAPI.h`: our own declaration of OStim NG's mod API vtables (`RequestPluginAPI_Thread` /
  `RequestPluginAPI_Scene`). The order must match OStim NG (GPL-3, source `skse/src/ModAPI` of VersuchDrei/OStimNG).
- `view/`: the Magelight page (`index.html`, `characters.html`, `css/`, `js/`, `data/`). Plain JS, no build step.
  `data/lines.js` holds the trigger lines. Scripts (DAGs of beats the Director plays; the dev tests are the same
  scripts) are JSON script packs in `scripts/<pack>/`, which the DLL loads from `Data/OStimVN/scripts/` and hands to
  the page.
- `view/dev/`: the UI harness, the scene preview and the Studio's page (`view/dev/studio/`); never staged into the
  mod. `studio-app/`: the Studio desktop app. `tools/studio-mcp/`: the Studio MCP server.
- `examples/`: example story mods, each with a `TEST.md` (what was tested in game). `tests/`: dev-test packs and
  fixtures.
- `dll/papyrus/OStimVN.psc`: the Papyrus API, and its committed `OStimVN.pex`. Compile it with houseCARL
  `compile_script` against `dll/papyrus/stubs` (`auto_imports=false`) to `out/papyrus`; `stage.ps1` ships the .pex.
  Story mods' scripts that use SKSE functions compile with `auto_imports=true` (`docs/api.md` section 4).
- `mcm/`: the MCM (MCM Helper): `OStimVN.esp` (ESL, quest `OSV_MCMQuest`, made with houseCARL),
  `MCM/Config/OStimVN/` (config.json, settings.ini), `Source/Scripts/OStimVN_MCM.psc` and `Scripts/OStimVN_MCM.pex`
  (compile with houseCARL against `dll/papyrus;dll/papyrus/stubs`, `auto_imports=false`, `out_path` = `mcm`).
- Settings: the DLL is the one source of truth: `OStimVN.ini`, then the MCM's files on top (`dll/src/Settings.cpp`).
  The page's own settings come from the DLL (op `settings`), not localStorage (that is only the browser mock's).
- Compiled `.pex` files are committed after `node tools/pex-scrub.js` (CI can't compile Papyrus), for example
  `node tools/pex-scrub.js out/papyrus/Scripts/OStimVN.pex --out dll/papyrus/OStimVN.pex`.
- `tools/stage.ps1` puts the DLL, the ini, the page and the MCM into a mod folder layout; `tools/install.ps1` copies
  that into your MO2 instance (`installMod`).
- Release: `VERSION` is the one version, nowhere else. `tools\release.ps1` → `release\` (player archive, the Studio app archive, the
  optional Jenassa example archive, `SHA256SUMS.txt`; privacy-checked). Changes go to this repo through PRs; there is no export step.
  `tools/privacy-check.js`: no personal or machine data in tracked files, new commits (default: what is not yet on
  `origin/main`; `--history all` for every commit) or a release folder. Intentional matches go in `.privacy-allow`.
  Merge PRs with `gh pr merge --author-email 26386465+JognSkyrim43@users.noreply.github.com`: a squash merge on
  GitHub otherwise takes the account's own e-mail as its author.

## Runtime

- Magelight UI (1.9.2+) hosts the page. The view shows only while a player OStim thread started through OStim VN's API
  runs (`StartScript` / `Start` / `OSVTest` / `OSVCall`); other threads are ignored unless `OStimVN.ini` has
  `Show = all` (`docs/versions.md`).
- While it shows, it holds UI mode without pause, so the cursor is up and the page takes clicks while the scene keeps
  running. Esc drops the cursor; the next scene start takes it again. The cursor key (`CursorKey`, default Left Alt =
  56, like OStim Prism's ToggleFocus) toggles it while the overlay owns the scene, and is then taken out of the game's
  input (`View.cpp` hooks the input dispatch).
- Page ↔ DLL: `window.osv_call(json)` (Magelight JS listener) and `osv_event(json)` (InteropCall). See
  `view/js/bridge.js`.
- Log: `Documents\My Games\Skyrim Special Edition\SKSE\OStimVN.log`.

## Commits

Never commit keys. Run `node tools/privacy-check.js` before anything goes public.
