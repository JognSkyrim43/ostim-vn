<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo.webp">
    <img alt="OStim VN: visual novel dialogue for OStim" src="docs/images/logo-light.webp" width="700">
  </picture>
</p>

**Play OStim scenes like a visual novel.** A dialogue box with names and character portraits sits over the scene. You
read at your own pace, and in a story your choices move the scene along.

[![Latest release](https://img.shields.io/github/v/release/JognSkyrim43/ostim-vn?label=download&sort=semver&color=8a5cf5)](https://github.com/JognSkyrim43/ostim-vn/releases/latest)

- A dialogue box with names and portraits whose expressions change with the scene
- Branching stories: click to read on, pick choices, and the scene follows the story (furniture scenes too)
- Story mods can add quests: a line to pick when you talk to someone, journal entries and map markers
- A small control bar showing each character's excitement, the speed, a free camera button and End scene
- The mouse stays free during the scene. **Left Alt** hands it to the camera and back.
- Settings in the overlay and in the MCM
- Dialogue in several languages

> **Beta (0.10).** Please report bugs on the [issue tracker](https://github.com/JognSkyrim43/ostim-vn/issues) and attach
> `OStimVN.log`.

## Download

**[⬇ Download the latest release](https://github.com/JognSkyrim43/ostim-vn/releases/latest)**. Under **Assets**, pick
the file you need:

| File | What it is | Who needs it |
|---|---|---|
| `OStimVN-<version>.7z` | The mod | Everyone |
| `OStimVN-Jenassa-<version>.7z` | *Jenassa: Coin and Company*, a short example story (optional) | Players who want a story to try right away |
| `OStimVN-Studio-<version>.7z` | OStim VN Studio, the app: write stories and play them over 3D previews of your own scenes, without the game. One portable program you install like a mod and start from MO2 (like BodySlide) | Story writers |

Older versions are on the [releases page](https://github.com/JognSkyrim43/ostim-vn/releases).

New to the Studio? **[Get started with OStim VN Studio](docs/studio-getting-started.md)**: download, install in MO2,
and the guide inside the app, step by step.

## Requirements

- Skyrim SE or AE with [SKSE](https://skse.silverlock.org/) and
  [Address Library](https://www.nexusmods.com/skyrimspecialedition/mods/32444)
- [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) 7.4a or newer (tested with 7.5.2a)
- Magelight UI 1.9.2 or newer
- [Cinematic OStim Camera (COC)](https://www.nexusmods.com/skyrimspecialedition/mods/198336), which needs SKSE Menu
  Framework. The overlay is built around its cinematic bars. Without it, the text box covers the actors.
- Optional, for the in-game settings menu: SkyUI and MCM Helper
- Optional: [OCreatures](https://www.loverslab.com/files/file/49059-ocreatures/) 2.1.12 or later, for creature support:
  without it creature animations aren't available and creature stories don't play.
  OStim VN itself doesn't need it; only stories with creatures do (the examples Farkas and Meeko require it, Farkas
  also its FlufyFox Animation Pack). The older OCreatures Reforged (`OCreaturesReforged.esp`) is not supported: its
  scene names differ.

If OStim or Magelight UI is missing or too old, a message in the top-left corner says so when you load a game.

## Install

1. Download `OStimVN-<version>.7z` (above).
2. In Mod Organizer 2: **Install a new mod from archive**, pick the file, then tick the mod in the left pane.
3. For the MCM, enable `OStimVN.esp` and place it after `MCMHelper.esp` and `SkyUI_SE.esp`.
4. Optional: install the Jenassa story the same way and enable `OSVEx_JenassaShowcase.esp`. With a female
   character, talk to Jenassa in the Drunken Huntsman in Whiterun.

### OStim VN Studio (for story writers)

Every click, with pictures: [Get started with OStim VN Studio](docs/studio-getting-started.md).

1. Install `OStimVN-Studio-<version>.7z` in MO2 like any mod and tick it (it has no plugin).
2. In MO2, open the executables menu (the gears next to **Run**) > **Edit Executables** > **+** > **Add from file**,
   pick `mods\<the Studio mod>\Tools\OStim VN Studio\OStimVNStudio.exe`, then **Apply**.
3. Pick **OStimVNStudio** in MO2's Run list and press **Run**. The first start scans your scenes and makes the 3D
   previews (a few minutes for big animation packs). Settings > Rescan after you install new animations.
4. **Open the Studio and follow the guide.** It asks once how you want to work, with an AI assistant or by hand, and
   walks you through your first mod: a quest, a story, a play-test, an export into MO2. **Guide** in the top bar
   starts it again.

It needs the WebView2 runtime that Windows 10 and 11 have, writes nothing next to itself, and keeps its files in
`%LOCALAPPDATA%\OStimVN Studio`. More in [The Studio](docs/modding.md#the-studio).

## Using it

By default the overlay appears in scenes that **story mods** start. To get it in **every** OStim scene you are in, go
to Mod Configuration > OStim VN > Overlay and set **Show the overlay** to **Every OStim scene**.

- **Click the text** (or **›**) to read on, and **‹** to go back.
- **Left Alt**, **Esc** or the eye button hands the mouse to the camera. Press **Left Alt** again to bring the cursor
  back.
- If stories fit the scene, **Play** buttons appear above the text box.

The **[player guide](docs/player-guide.md)** covers every control, the settings, portraits and troubleshooting.

## Make your own stories and portraits

Stories are plain files (no coding needed), and you can write them with or without an AI assistant. Portraits are
image packs per character and emotion.

- [Docs map: start here](docs/README.md)
- [Make a story mod with an AI agent](docs/make-a-mod-with-an-agent.md)
- [Write your first story, step by step](docs/writing-stories.md)
- [Quests without code](docs/quests.md) and [stories for another mod's quests](docs/extend-a-mod.md)
- [Portrait packs](docs/packs.md)
- [Start stories from quests and dialogue (Papyrus API)](docs/api.md)
- [Example mods](examples/)

Publish your story or portrait pack as your own mod that requires OStim VN.

## For developers

Build, test and source layout: [docs/development.md](docs/development.md). Contributing:
[CONTRIBUTING.md](CONTRIBUTING.md). Changes: [CHANGELOG.md](CHANGELOG.md).

## Credits

- tetherball88: the scene descriptions, moods (intents) and positions of [OStimNet](https://github.com/tetherball88/OStimNet)
  and the scene description builder of [OStim Navigator](https://github.com/tetherball88/OStimNavigator), used in the
  Studio with the author's permission.

## Licence

GPL-3.0-or-later ([LICENSE](LICENSE)). Third-party notices: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
