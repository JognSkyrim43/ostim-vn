# Handoff: testing on the Windows PC

The state of the work and what to do next. Everything is on `main`. The Mac side is done and tested: 110 of 110 e2e checks, and the unit tests pass. Nothing has run on Windows or in game yet.

## Start

```powershell
git clone https://github.com/JognSkyrim43/ostim-vn ; cd ostim-vn
gh auth status   # the JognSkyrim43 account; merges use --author-email 26386465+JognSkyrim43@users.noreply.github.com
```

Read `AGENTS.md` first: the privacy rules and how to merge. CI runs only with a release, so don't wait on it.

## What is new and never ran on Windows or in game

| Area | What | Where |
|---|---|---|
| DLL | Quest starts: dialogue, Interact prompt, Cast a spell, the "which story?" menu | `dll/src/Quests.cpp` |
| DLL | Transform: Farkas turns into a werewolf and back (`SwitchRace`, co-save record `TRNS`) | `dll/src/Transform.cpp`, `docs/examples-plan.md` |
| Studio exe | The Tauri app as a portable exe under MO2, with WebView2 and the scene scan | `studio-app/`, README "OStim VN Studio" |
| Studio | Quest editor ESP export (light plugin: QUST/DIAL/INFO, perks, spells) | `view/dev/studio/js/quest/esp.js` |
| Studio | Home page, first-launch choice (AI or by hand), tutorial, live MCP | `view/dev/studio/js/guide/`, `docs/studio-onboarding-plan.md` |
| Studio | Main language picked when a mod is made, Translate screen, autosave, merge | `js/autosave.js`, `js/merge.js` |
| Examples | Farkas, Meeko, Lydia chapters, campfire, evening walk, recipes; each has a `TEST.md` | `examples/` |
| Requirements | OCreatures is optional and shown as "not detected" when missing (being moved to the LoversLab fork, see below) | `js/requirements.js` |

## Run in parallel (one subagent each)

Each agent works in its own worktree, writes a short report, and fixes what it can in a PR that it merges itself.

1. **DLL build.** Build `dll/` (CommonLibSSE-NG, VS Build Tools 2022). Fix compile errors in the new Quests, Transform, spell and menu code. Package it with `tools/release.ps1` without publishing.
2. **Studio exe smoke test.**
   - Build the exe (see `.github/workflows/release.yml`), add it to MO2 as an executable and run it.
   - Check that the scene scan finds the installed packs and that the 3D previews render.
   - Check Settings > Rescan, and Export > Install into MO2.
   - Check that it writes nothing next to itself, only to `%LOCALAPPDATA%\OStimVN Studio`.
3. **Studio UI, as a newcomer.**
   - Click through the by-hand tutorial and the AI tutorial (with OpenCode, and with Claude Code) like a careless user would.
   - Use the real app, not the browser.
   - List confusing copy and bugs. The "UX wave 2" list below is the baseline.
4. **In game: the examples' `TEST.md` steps.**
   - Install the DLL build plus the examples' exported plugins.
   - Follow each `TEST.md`: journal, objective marker, which story version plays, and the end effects.
   - Farkas: the turn, the turn back, and the turn back after a save made mid-scene.
   - Meeko: the spell, and that it doesn't clash with petting mods.
   - The menu start.
   - Collect `OStimVN.log` from each run.
5. **Confirmation in xEdit.**
   - Does OStim's own `npc` perk also match `WerewolfBeastRace`, and which perk level wins? This decides whether the werewolf version is picked.
   - Check the exported ESPs load cleanly: no errors in xEdit, and they are ESL-flagged.

The in-game agent needs the game, MO2 and the DLL from agent 1, so start it last or let it wait for 1.

## Still open in the Studio (UX wave 2)

- Simplify:
  - one name for characters
  - one pairing control
  - versions that share text
  - one flag list per mod
  - "journal steps" in place of stage numbers
  - ids behind an Advanced switch
- Copy: the Copy section of the blind-test report. The report is in the old session's scratchpad. Re-run a blind tester rather than looking for it.
- Bugs: the actor search ignores Enter.
- Missing parity: making an NPC in the Studio (Ingrid), the quest features of Jenassa's hand-made plugin, portrait images, the Open Animations 3P Plus link.

Fixed in this handoff's commit, from a playtest:
- A quest with a story is now the default when making a mod; "Only a story" is marked for developers.
- The tutorial gives example lines to copy, and quotes "After this scene step" and "Player chooses".
- The choice step's highlight moves to the empty scene step that still needs a line.

## Running in the background at handoff

These were started on the Mac and merge their own PRs. Check `gh pr list --state all` for:
- **OCreatures fork.** OCreatures Reforged was deleted from LoversLab, and only the fork https://www.loverslab.com/files/file/49059-ocreatures/ is left. The agent downloads the fork and its optional animation files into `~/Downloads/ocreatures-fork/` (old files are kept as a backup), compares the ids, and moves the repo to the fork if anything differs.
- **Test speed.** It profiles `tools/studio-e2e.js` (about 2 minutes, mostly fixed sleeps) and the other tests, and replaces the sleeps with waits on the real condition.
