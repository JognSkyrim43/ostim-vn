# Playtest 14: watch stories (PR #105, head db4d5d4)

Date 2026-12-06, 15:41 to 16:05. Windowed, minimal profile `Minimal-devtools`, save `nspdev_min_riverwood`, installed
build = the worktree (DLL SHA-256 F2FF4FAC...5275F, verified; dev pack `osvdev-watch.json` and the recompiled .pex
installed). Evidence: `D:\NSP-claude-archive\playtests\20261206-1545-pt14-watch\` (screenshots 01-18, `logs-run1-auto`,
`logs-run2-fff`). No crash, no hang, no blocker. Two game sessions: the first for most items, the second for the
three-NPC story (Lydia, Aela, Njada).

The shipped dev pack has no join story and no three-NPC story. I added a temporary pack (`ostimvn-dev-join`: a join
story, a three-NPC story and an FFF story) to the "(Claude)" mod folder and deleted it afterwards.

## Results (docs/design/watch-scenes.md section 6)

| # | Item | Result | Notes |
|---|------|--------|-------|
| 1 | Watch to the end (`OSVCall watch osvdev-watch`) | pass | thread 1 runs, panel shows, scene ends, overlay and cursor released. See defect 1 for the `climax: now` finale. |
| 2 | Leave (end + leave) | pass | auto mode back on, no climax forced; `OSV_ScriptEnd` fires. |
| 3 | Interrupt / caught | pass | "Knock" and the caught beat end the script and stop the scene (FFF run too). |
| 4 | Join (`then.join`) | pass (temp pack) | thread 1 migrated to thread 0 with the player (3 actors). Defect 8. No shipped join dev story. |
| 5 | Reload mid-scene | pass with a defect | watch ends cleanly ("watch ended (load)"). Defect 9 after the reload. |
| 6 | Walk away past WatchDistance | pass | status 0, "the watcher walked away". Needs a start and an end point inside one cell. |
| 7 | Cell change | partial | a start across a cell border is refused ("cell"); a cell change right after start gives a silent wait and a drop. Defect 4. |
| 8 | Combat | partial | a start is refused while an NPC is hostile (needed `stopcombat`). Combat during a running watch was not separately confirmed. |
| 9 | A player scene starting during a watch | not tested | no cheap way to start a second mod's scene. |
| 10 | WatchCamera `auto` | pass | Cinematic OStim Camera films thread 1, then stops on the end. |
| 11 | WatchCamera `cinematic` (MCM `iWatchCamera = 1`) | pass | `OSVCall camera` = "watching: yes, camera: cinematic". |
| 12 | WatchCamera `ostim` | pass with a defect | OStim's own free camera; nothing frames the NPCs (defect 5). |
| 13 | WatchCamera `off` | pass with a defect | player's own view (defect 5). |
| 14 | Dialogue parity: names, portraits | pass | tabs with all three names; first NPC left; the watcher's small figure only while "You" speaks. |
| 15 | Emotions | pass | line `emotion` shows in `vn_state` (Aela angry, Lydia happy). A beat-level `emotions` key is not a beat field (my test file used it; ignored). |
| 16 | Thought lines, choices, hidden (`requires`) choice | pass | hidden choice is not listed; `authoredIndex` vs `index` correct. |
| 17 | `OSVCall next` / `choose`, `vn_next`, `vn_choose` | pass | `vn_next` refuses on the last line of an end beat ("last-line"); `OSVCall next` ends it. |
| 18 | Back / back-log, panel Leave button, gear | not tested | the mouse tool does not move the Magelight cursor (screenshots 13 and 14: the arrow is in the same place). No keyboard hotkey exists for them. |
| 19 | `noBack` | partly | the back arrow is dimmed; not clicked. |
| 20 | `undress: all` on a beat | open | logged and sent to `OActor.Undress` for all three, no Papyrus error, but the actors stayed dressed on screen for 8 s. Not compared with a player story. |
| 21 | Quest walk-in / Talk start | not tested | the dev pack has no quest. |
| 22 | Full profile (pretty mods) | not tested | minimal has Cinematic OStim Camera, so camera checks ran there. |

## Defects, ranked by how much ordinary play hits them

1. **A `climax: now` finale cuts the reading.** OStim stops an NPC thread 4 s after a climax and the overlay hides
   about 4 s later (~8 s). The player cannot read the last beat. Repro: watch `osvdev-watch` to the finale. Logs:
   `watch end (thread 1): the NPC scene ended`, then `hide (watch end)` 4 s later. Guess: `WatchTick` / the sink ends the
   watch on OStim's thread stop; the end beat should hold the panel until it is read, or the climax should be delayed to
   the end of the last line.
2. **`WatchCamera` in `SKSE\Plugins\OStimVN.ini` is dead.** The MCM default `settings.ini` and the user MCM file win, so
   the ini key and its comment mislead (I changed it to `ostim`, nothing happened). Repro: change the ini, start a
   watch. Guess: `Settings.cpp` reads MCM keys after the ini and the MCM always has a value.
3. **A false warning on every watch start:** "OStim did not start in OStim2PStandingCloseFF but in tt_ff / OARE_Standing
   / ...: the actors in that order don't fulfil it". OStim starts in the right scene; auto mode hops first and OVN reads the
   current scene before turning auto mode off (Scene.cpp ~286-288). Seen in all about 12 starts, also the FFF one. Cosmetic
   but it hides real warnings.
4. **Cell change right after the start:** a 10 s silent wait, then the watch drops with status -1 and no message. Repro:
   start a watch and take the door at once. Guess: the actors unload and the poll waits for them; a message or a faster
   drop would help.
5. **`ostim` and `off` camera modes frame nothing.** The NPCs may be out of view; the OStim free camera leaves the
   third-person yaw changed after the end.
6. COC's "Set a Watch key in COC's menu to watch." hint shows at every start, over the panel (screenshots 13, 15).
7. docs/api.md says status -1 for walked-away or lost sight; the actual status is 0.
8. The migrated join thread (thread 0) keeps `osv:watch` metadata.
9. After a reload during a watch the NPCs stay stacked at one position.
10. Delphine was reported `busy` for a three-NPC cast with no thread running (cause unknown; swapping her for Njada
    worked). Worth a look in the `busy` check.
11. The world's activation prompt (for example "Talk to Farkas", "Take Lydia to an inn") shows over the panel during a
    watch (screenshots 15, 16, 17).

## Bottlenecks (tool struggles and slow steps, for the skyrim-devtools fork)

- The skyrim-use plugin is stale (5 methods missing) and `game_start` says so every time.
- `mouse` and the host-side cursor move do not reach the Magelight cursor: Back, back-log, the Leave button and the gear
  cannot be tested. A tool to click a Magelight element (or hotkeys for them) is the biggest gap.
- `game_save` produced no file: I used the console `save nspdev_...`; the host wipes saves on launch (keep=false).
- `ostim_wait` cursor was invalid; I read the log files.
- `osv_call` accepts only flag, check, start, choice, playing, version, so `OSVCall camera`, `watch` and `next` go
  through `console`. `osv_setup` `cast_refs` keys must be character ids like `Skyrim.esm|01A696`, not the cast names in
  the story (the error text does not say so). A call with no `story` fails on a missing field.
- `press_key` rejects scan codes like `56`; `LAlt` works.
- Cloned NPCs: `placeatme` clones were "missing" or "ambiguous" until I placed a fresh one before each run; stray clones
  needed `disable`; hostile NPCs after the combat test needed `stopcombat`. A `cow Tamriel 5 -20` console call printed
  thousands of trace lines.
- A watch of two NPCs needs a start corner and an end corner inside one cell for the distance test; `setpos` into the next
  cell ended the scene through OStim. A "teleport within the cell" helper would save time.
- `vn_next` refuses on the last line of an end beat; `OSVCall next` is the only way to end it.
- The windowed run needs `game_focus` and a host-side screenshot for the Magelight overlay (`shot.ps1` in my scratchpad);
  the in-game `screenshot` does not show it.
- Cold start about 35 s on the minimal profile; the second session cost about 1.5 min with the pack edit and the cast
  setup.

## What stayed installed

The watch build (DLL F2FF4FAC...5275F) stays in `OStim VN (Claude)`: no crash and no blocker. The temp pack, the ini
edit and the MCM user file edit are undone. Playtest mode OFF; `plugins.txt` and `loadorder.txt` of
`Nordic Souls 3 PBR-devtools` are byte-identical to the backup `backups\20261206-1538-pt14-watch`.
