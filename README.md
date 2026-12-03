# OStim VN

An SKSE plugin plus a Magelight UI page that plays an OStim scene like a visual novel.

## Requirements

- Skyrim SE or AE, SKSE, Address Library
- [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) 7.4a+ (thread and scene mod API; tested against 7.5.2a)
- Magelight UI 1.9.2+
- [Cinematic OStim Camera (COC)](https://www.nexusmods.com/skyrimspecialedition/mods/198336) by AuctorLucan. The layout is
  built around its cinematic bars: the top band and the text box sit in the bars, and the camera frames the scene
  between them. Without it, OStim's own camera puts the actors behind the text box and the overlay covers the scene.
  COC needs SKSE Menu Framework.

- **Players:** `docs/player-guide.md` covers install, controls, settings, portraits and troubleshooting.
- **Modders and AI models:** `docs/modding.md` explains how to write scripts, dialogue, translations and portraits.
  `docs/resources.md` lists ids, paths, the API and a glossary. `docs/api.md` is the API for story mods: script
  packs, starting scenes from quests and dialogue, characters, gating, chapters, saves. `examples/` holds example
  mods to copy (`docs/api.md` section 8: which are complete, and which still wait for their plugin).
- **Developers of OStim VN itself:** everything below.

## How it works

- **Director (default).** A script is a DAG of beats (an OStim scene, its lines, then the next beat, a choice, or the end), written by a person or with AI help, in script packs (`Data/OStimVN/scripts/<pack>/`; built in: `scripts/ostimvn/`). OStim VN acts only on scenes started through its API (a mod's `OStimVN.StartScript` / `Start`, or the dev console commands); other scenes get no overlay unless `Show = all` is set in `OStimVN.ini`. In such a scene a script plays when a mod starts it from Papyrus (`docs/api.md`), when the player picks it from the **Play** buttons (`trigger: "manual"`, the default), or, for `trigger: "scene"`, when the scene starts in its first beat. A story may come in pairing versions (`pairing`, `versionOf`; `docs/versions.md`): the one that fits the actors plays. The Director plays it: **Next** reads on, and past a beat's last line moves to the next beat; **Back** reads back, and before the first line returns to the beat played before, and the OStim scene goes back with it. A choice beat shows its choices after the last line. To reach a beat's scene the Director takes OStim's own move when one lands there (transitions play), otherwise it jumps there, so a script may skip scenes. Without a script, Next past the last line moves the scene one step and generic lines answer.
- To pick OStim's moves yourself, switch to OStim's own interface (the OStim UI key) and use Prism.
- **Top band** (inside the cinematic camera's top bar): a thin excitement meter per actor (any count) with climax counts, the scene, speed, Look around, OStim UI (switches to OStim's own interface; "OStim VN" switches back), End.
- **Cursor key** (`CursorKey`, default Left Alt, like OStim Prism's focus key): gives the cursor to the overlay or the mouse back to the camera; Esc and Look around also give it back.
- **Settings:** the overlay's Settings panel (the gear) and the MCM (Mod Configuration > OStim VN: Overlay, Stories, Developer) show the same values; OStimVN.dll keeps them.
- OStim's auto mode has no button: players turn it on with OStim's key, and the Director waits while it runs.

### Characters and portraits

- Portraits are cut-out images per character and emotion, in **packs**: `Data/OStimVN/portraits/<pack>/` with a `pack.json` and a folder per character. A pack can be one character or a whole town, and comes from an MO2 mod or from the player. Several packs can cover the same character; the player picks one per character. Characters are the game's own NPCs (any plugin, modded ones too), identified by plugin and form ID. Layout and schema: `docs/packs.md`, `docs/pack.schema.json`.
- **The Characters page** manages them: open `http://127.0.0.1:8790/characters.html` in a browser while the game runs, or in game: Settings > Characters and emotions. It is served by OStimVN.dll's local web server (127.0.0.1 only; `WebPort` in OStimVN.ini). Format and API: `docs/schema.md`.

## For developers

### Test scene

A managed test for development, using base OStim scenes only (no animation packs):

```
intro → closer → hug → embrace → hug end → release → apart ─┬─ "Pat her head" → pat → pat end ─┐
                                                            └─ "Take her hand" ─────────────────┴→ hands → raise → kiss → kiss end → part (end)
```
(base OStim has no cheek kiss in these poses; the head pat stands in for it. The dev test takes the first choice.)

1. Load a save with a **male** player (the base scenes are MF, and with OStim's "intended sex only" on they need one), with OStim's free camera off so the cinematic camera runs.
2. Open the console and run `OSVTest` (it needs a dev install from `tools/stage.ps1`, which turns on `[Dev] Commands = 1` in `OStimVN.ini`; the release files leave out the test script and the page's test runner). It starts the test with the actor selected in the console, or with Lydia (moved to you, and enabled if the save still has her disabled).
3. The scene starts with no furniture, no undressing and no auto mode. The top band shows `Test A quiet moment: <beat> (<n> back)`, the controls are locked, and the dialogue box plays each step's lines. The last step ends the scene.
4. Result: `OStimVN.log` has one line per step and `test: osvdev-basic: PASS (…)`, or `FAIL at '<step>': <why>` (the test then ends the scene).

The beats, their scene ids and their lines are in `scripts/ostimvn/osvdev-basic.json`. `OSVTest` takes over the unused vanilla dev command `TestSeenData`. In a browser, `view/index.html?test=osvdev-basic` plays the test against the mock.

### UI work without the game

- `tools\ui-serve.ps1`, then http://127.0.0.1:8777/dev/harness.html (served, because a file viewer can break its relative links): the page at a game resolution (2560×1440, 1920×1080, ultrawide, 720p) over a stand-in backdrop, in a frozen scenario (player / partner / narrator line, dev test running, director, long text, folded, locked). Dashed outlines show where other game UI sits during an OStim scene (OStim Prism, OStim's HUD meters, subtitles, cinematic bars, the SkyrimNet popup). Edit `view/` and press Reload.
- `tools\ui-shot.ps1` renders every scenario to `out\shots\*.png` with headless Edge, served by `ui-serve.py` so portraits show. It first runs `tools/check-scripts.js` when Node.js is installed. Options: `-Scenario`, `-Size 1920x1080`, `-Bg snow|dark|scenery|none`, `-Guides all|none|<list>`.
- Scenarios live in `view/dev/scenarios.js`; `index.html?scenario=<name>` opens one directly. `view/dev` is not staged into the mod.

### Requirements

- The game requirements above.
- Tools: Node.js (`tools/check-scripts.js`), Python 3 (`tools/ui-serve.py`), Microsoft Edge (`tools/ui-shot.ps1`).
- Agent tools (MCP servers for Claude Code):
  - [houseCARL](https://github.com/Avick3110/houseCARL) (2.2.0+): compiles the Papyrus API (`compile_script` on
    `dll/papyrus/OStimVN.psc` with `import_dirs` = `dll/papyrus/stubs`, `auto_imports=false`, output to `out/papyrus`,
    which `stage.ps1` picks up), reads the load order and plugin records (scene mods, NPC ids for casts), and writes
    new plugins (dialogue, quests, script fragments) into new mod folders, for example an `.esp` for an example mod.
    Install: `houseCARL-Setup.exe --claude --yes`, then point it at the MO2 instance. Use `dry_run` first.
  - [skyrim-devtools](https://github.com/Mudcrab-Team/skyrim-devtools) ("skyrim-use"): in-game playtests (below).

### Automatic playtesting with agents

[skyrim-devtools](https://github.com/Mudcrab-Team/skyrim-devtools) ("skyrim-use") is an SKSE plugin, a Python client
and an MCP server that let an AI agent run the game: start it headless or windowed, load saves, run console commands,
press keys, take screenshots of the rendered frame, read the Papyrus log, and stop it again. It runs on an isolated
copy of the game with disposable saves, for offline single-player testing (Skyrim SE 1.7.104; setup in its README,
then `claude mcp add skyrim-use -- skyrim-use --config <devtools.json>`).

With it, an agent tests OStim VN in game by itself:
1. Build, stage and install (below), then `game_start` with a test save (a male player, see the dev test above).
2. Run the console command `OSVTest`. The page plays `osvdev-basic` with timed reading and ends the scene; the agent
   waits for `test: osvdev-basic: PASS` (or `FAIL at '<step>'`) in `OStimVN.log`.
3. Check the Papyrus API with `OSVCall` (`docs/api.md` section 9): `OSVCall check osvdev-api`, `OSVCall start osvdev-api`
   (with `tests/packs/ostimvn-dev` copied into the installed mod), `OSVCall flag <key> <value>`; save, change the
   flag, load, and read it back to test the co-save. Step a playing script by hand with `OSVCall next` and
   `OSVCall choose <i>` (the player's Next / choice click); the page logs each step as `page: debug: ...` in
   `OStimVN.log` (`docs/api.md` section 9).
4. `screenshot` shows the overlay over the scene; compare it with the browser shots.
5. Close other mods' windows that pop up on a scene start (OStimNet's "Configure Scene": Cancel; SkyrimNet's "older
   save": Keep History) before going on; they are not ours.
6. `game_stop` and delete the test saves.

houseCARL and skyrim-devtools together cover a mod end to end: houseCARL writes the plugin and compiles its scripts,
skyrim-devtools plays it (talk to the NPC, pick the topic, check the log for the script start).

The test scene ids are in `docs/resources.md`.

### Build and install

Machine paths live in one git-ignored file: copy `local.config.example.json` to `local.config.json` and fill in
your MO2 instance and profile (and, for the DLL, where CommonLib / vcpkg live if not in `extern/`). Each key has an
environment variable that wins over the file (listed in the example). `powershell -File tools\config.ps1` prints
what the tools will use.

```
git submodule update --init --recursive   # extern/commonlibsse-ng (or set "commonlib" in local.config.json)
dll\build.cmd                       # -> <buildOut>\OStimVN.dll (default out\build)
powershell -File tools\build.ps1    # the same; output in out\build.log, ends with BUILD OK / BUILD FAILED (exit 0 / 1)
powershell -File tools\stage.ps1    # -> stage\ (mod folder layout)
powershell -File tools\install.ps1  # -> <MO2 instance>\mods\<installMod> (default "OStim VN")
powershell -File tools\release.ps1  # -> release\ (the player archive, the Studio zip, the Jenassa example archive)
```

The DLL needs Visual Studio 2022 (C++ tools), CMake 3.21+, Ninja and vcpkg (`dll/vcpkg.json`, manifest mode; the
"Developer Command Prompt" sets `VCPKG_ROOT`). Set `"offline": true` in `local.config.json` to build only from what
is already installed (vcpkg packages in `vcpkgInstalled`, MinHook for CommonLib's hde64 in `hde64Src`).

Then enable the mod in your MO2 profile, and for the MCM `OStimVN.esp` (after `MCMHelper.esp` and `SkyUI_SE.esp`).
The MCM needs MCM Helper and SkyUI.

### Files

To add scripts, dialogue, translations or portraits, see `docs/modding.md`; for ids, paths and endpoints, see `docs/resources.md`.

- `dll/src/Scene.cpp`: OStim API (events, state, navigate / speed / auto / stop), which script a thread plays.
- `dll/src/Scripts.cpp`: script packs, cast binding, `requires`, `setup`, flags in the SKSE co-save, ModEvents.
- `dll/src/Papyrus.cpp` and `dll/papyrus/OStimVN.psc`: the Papyrus API for story mods.
- `dll/src/View.cpp`: the Magelight view, the cursor and the cursor key (default Left Alt; taken out of the game's input while the overlay owns the scene).
- `dll/src/Settings.cpp`: the settings: `OStimVN.ini`, then the MCM's files on top; the overlay's own settings (op `settings`, `GET/POST /api/settings`), saved where the MCM reads them.
- `dll/src/Mcm.cpp` and `mcm/`: the MCM (MCM Helper): `mcm/OStimVN.esp` (ESL, start-game quest `OSV_MCMQuest`, made with houseCARL), `mcm/MCM/Config/OStimVN/{config.json,settings.ini}`, `mcm/Source/Scripts/OStimVN_MCM.psc` and its compiled `mcm/Scripts/OStimVN_MCM.pex` (houseCARL `compile_script`, `import_dirs` = `dll/papyrus;dll/papyrus/stubs`, `auto_imports=false`, `out_path` = `mcm`). `stage.ps1` puts them into the mod.
- `dll/src/Dispatcher.cpp`: page calls.
- `dll/src/Test.cpp`: the `OSVTest` console command (starts a dev test through OStim's `OThreadBuilder`) and `OSVCall` (calls the Papyrus API; `next` / `choose <i>` step the page in headless tests).
- `dll/src/Scenes.cpp`: `GET /api/scenes`, OStim's scene list from the scene files (`docs/studio-plan.md`).
- `dll/include/OStimVN_OStimAPI.h`: OStim NG's mod API vtables, with the order as in OStim NG's `ModAPI` headers.
- `view/`: `index.html`, `css/osv.css`, `js/bridge.js` (in a plain browser it runs a mock scene), `js/i18n.js` (dialogue languages), `js/vn.js`, `js/panel.js`, `js/director.js` (plays scripts), `js/test.js` (dev tests), `js/app.js`, `data/lines.js`.
- `scripts/ostimvn/`: the built-in script pack. `examples/`: example story mods. `tests/packs/`: test-only packs.
- `tools/osv-anim/` (GPL-3.0-or-later, Havok decoder from [mudcrab](https://github.com/Mudcrab-Team/mudcrab)): decodes OStim scene clips for the scene preview `view/dev/anim.html` (`tools/anim-export.ps1`, format in `tools/osv-anim/FORMAT.md`).
- `packs/ostimvn-placeholders/`: the built-in portrait pack: neutral silhouettes drawn by `tools/make-placeholders.ps1`. Dev installs only; the release ships no portraits.
