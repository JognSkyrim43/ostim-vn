# OStim VN

A visual-novel dialogue box and scene panel for [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163)
scenes in Skyrim SE, AE and VR. An SKSE plugin plus a [Magelight UI](https://www.nexusmods.com/skyrimspecialedition/mods/193303)
page: story mods write scripts of beats, lines and choices; OStim VN plays them, with portraits, a reading pace the
player controls, and the scene moving with the story.

- **Players:** download from [Nexus Mods](<nexus url>) and read the [player guide](docs/player-guide.md).
- **Story writers:** get *OStim VN Studio* from [Releases](<github url>/releases) and start with
  [docs/modding.md](docs/modding.md). The API for story mods is [docs/api.md](docs/api.md); copy one of the
  [examples](examples/).
- **Developers:** read on.

## Requirements (to play)

| | |
|---|---|
| Game | Skyrim SE 1.5.97, AE 1.6.x / 1.7.x, or VR; SKSE; Address Library |
| OStim Standalone | 7.4a+ (the thread and scene mod API) |
| Magelight UI | 1.9.2+ |
| Cinematic OStim Camera | strongly recommended: the layout sits in its cinematic bars |
| SkyUI + MCM Helper | optional, for the in-game settings menu (the MCM is part of the mod) |

## What's in the repo

| Folder | |
|---|---|
| `dll/` | OStimVN.dll (C++23, CommonLibSSE-NG, one DLL for SE + AE + VR), the default `OStimVN.ini`, the Papyrus API `papyrus/OStimVN.psc` and compile-only stubs |
| `view/` | the Magelight page (plain JS, no build step) and the Characters page; `view/dev/` holds the Studio, the UI harness and the scene preview (not shipped in the mod) |
| `studio-app/` | the Studio desktop app (Tauri 2): `OStimVNStudio.exe` |
| `mcm/` | the MCM: `OStimVN.esp` (ESL), MCM Helper config, its script |
| `scripts/`, `packs/` | the built-in script pack and placeholder portraits |
| `examples/` | example story mods (CC0), each with a `TEST.md` |
| `tests/packs/` | packs used only by the dev tests |
| `tools/` | staging and release scripts, the dev server (`ui-serve.py`), the script checker, `script-text.js`, `osv-anim/` (scene preview decoder, Rust) |
| `docs/` | player guide, modding guide, API, script and pack schemas, Studio notes |

## Building

Needs Visual Studio 2022 (MSVC, C++ workload), CMake 3.21+, Ninja and vcpkg.

```
git clone <github url>
cd ostim-vn
powershell -File tools\get-commonlib.ps1   # CommonLibSSE-NG into extern/ (never git submodule update --recursive)
dll\build.cmd                              # vcpkg manifest mode -> out\build\OStimVN.dll
powershell -File tools\stage.ps1           # -> stage\ in the mod folder layout
powershell -File tools\release.ps1         # -> release\ (OStimVN-<ver>.7z, the Studio archives, the Jenassa example, SHA256SUMS.txt)
```

Papyrus: `dll/papyrus/OStimVN.psc` and `mcm/Source/Scripts/OStimVN_MCM.psc` are compiled with any Papyrus compiler
(Creation Kit, Caprica, or houseCARL's `compile_script`) against the stubs in `dll/papyrus/stubs` and the game's
base script sources, which are not in this repo. The compiled `.pex` files are committed after `tools/pex-scrub.js`; CI checks
they are scrubbed.

CI (GitHub Actions, run by hand or by the release workflow) builds the DLL, runs the script checker and the tests,
and builds osv-anim. The release workflow, also run by hand, puts the archives in a draft release `v<VERSION>`.

## Developing without the game

```
python tools\ui-serve.py           # or tools\ui-serve.ps1
```

- http://127.0.0.1:8777/dev/harness.html: the overlay at game resolutions in frozen scenarios, with outlines of the
  other game UI. Add a scenario in `view/dev/scenarios.js` for every new UI state.
- http://127.0.0.1:8777/dev/studio/: the Studio (write and play script packs).
- http://127.0.0.1:8777/dev/anim.html: the scene preview.
- `tools\ui-shot.ps1` renders each scenario to PNG with headless Edge.
- `node tools/check-scripts.js <pack folder>` checks a script pack.

The dev server mocks OStimVN.dll's local web API with a small fixture, so the Characters page and the Studio work
without the game. Set `OSTIM_SCENES`, `MO2_MODS` and `MO2_MODLIST` to point it at your own OStim scenes and mod list.

### Scene previews

`tools/osv-anim` decodes the OStim scenes **installed on your own machine** (their `.hkx` clips) into a compact
preview export that the Studio plays. Run `tools\anim-export.ps1 -Mods <MO2 mods> -Modlist <profile modlist.txt>
-Skeleton <skeleton.hkx>`. The output stays on your computer: never commit or upload it, since it is made from other
authors' animations.

### In-game test

With a test save, the console command `OSVCall` calls the Papyrus API (`OSVCall check <id>`, `OSVCall start <id>`,
`OSVCall next`, `OSVCall choose <i>`); results go to the console and `OStimVN.log`. The built-in dev test is
described in [docs/modding.md](docs/modding.md).

## Story packs

Story packs are separate mods. Layout (`docs/api.md` section 1):

```
My Story/
  OStimVN/scripts/my-story/pack.json      { "name": "My Story", "author": "...", "version": "1.0.0", "api": 1 }
  OStimVN/scripts/my-story/*.json         the scripts
  OStimVN/portraits/my-story/             optional portrait pack (docs/packs.md)
  Scripts/, MyStory.esp                   optional Papyrus and plugin
```

- Prefix ids and folders with your mod's name.
- `api` is the lowest OStim VN API version the pack needs. Name it on your page too: "Requires OStim VN x.y+".
- Don't ship `OStimVN.pex` / `OStimVN.psc` in your mod.
- Packs and scripts that only use OStim VN's API may use any licence (see License).

## Contributing

Bug reports: use the issue template and attach the relevant lines of `OStimVN.log`.
Code: see [CONTRIBUTING.md](CONTRIBUTING.md). Pull requests are accepted under GPL-3.0-or-later with a DCO
sign-off. New UI states need a harness scenario and screenshots at 2560×1440 and 1920×1080. Story packs are not
merged into this repo (publish them as your own mod); small examples that show an API feature are welcome.

This project is developed with an AI coding agent; contributions made with AI tools are welcome when disclosed in
the pull request.

## License

OStim VN is free software: GNU General Public License v3.0 or later ([LICENSE](LICENSE)), with an additional
permission (GPL section 7) for story packs, portrait packs, Papyrus scripts, plugins and programs that only use
OStim VN's documented interfaces: they may use any licence.

- `examples/`, `docs/*.schema.json`, `scripts/ostimvn/` and `packs/ostimvn-placeholders/`: CC0-1.0.
- `tools/osv-anim/`: GPL-3.0-or-later, with a Havok decoder from [mudcrab](https://github.com/Mudcrab-Team/mudcrab).
- `dll/include/OStimVN_OStimAPI.h` and `dll/papyrus/stubs/O*.psc` derive from [OStim NG](https://github.com/VersuchDrei/OStimNG) (GPL-3).
- Third-party libraries and their licences: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)
  (CommonLibSSE-NG, GPL-3.0-or-later with exceptions; Magelight UI API, MIT; cpp-httplib, nlohmann/json, fmt, spdlog,
  DirectXTK, DirectXMath, simpleini, toml11, MIT; rapidcsv, xbyak, BSD-3-Clause; three.js, MIT).

## Credits

OStim Standalone / OStim NG team · Magelight UI by Severause · Cinematic OStim Camera by AuctorLucan · OStim Prism
by TangyTweaks · CommonLibSSE-NG maintainers · SKSE team · Mudcrab team.
