# Watch scenes: stories between NPCs, the player watching (design, 2026-12-06)

Status: implemented in v1 and exercised in [playtest 14](../build/playtest-14-watch.md). Section 6 lists in-game checks.

The ask, in the user's words: "play a visual novel without the player, between say Lydia and Aela; the player may
just be watching them... a scene between 2 or more characters without the player being on the scene, that provides
so much life", plus "the player is gone somewhere and their love interest gets with someone else and we see a scene
for that" and "explaining the story between two characters".

A **watch story** is an ordinary OStim VN story whose OStim thread holds only NPCs (two or more, creatures
included). The player is the **watcher**: they read the lines, may have inner-voice lines, and make the choices
(watch on, slip away, step in, ask to join).

## 1. Feasibility

### 1.1 What OStim NG does with an NPC-only thread (read from `tools/ostim-src/OStimNG/skse/src`)

| Topic | What OStim does | Source | Consequence for us |
|---|---|---|---|
| Start | `ThreadStarter` sends a thread with no player to `startNPCThread`, which returns the thread id at once (no "who do you want to be" / "add actors" prompts). With no starting node it picks a random one; with furniture search on it grabs a nearby bed | `Core/ThreadStarter/ThreadStarter.cpp`, `NPCThreadStarter.cpp` | Always give a start scene (the story's start beat) and furniture or `noFurniture` explicitly, as `StartScript` does today |
| Thread id | NPC threads get ids ≥ 1; the player's is always 0 | `ThreadManager` | We must track an id that is not 0 (the climax guard and a few places assume 0) |
| ModAPI events | `ThreadStarted`, `NodeChanged`, `ThreadEnded` callbacks fire **only for player threads** | `Core/ThreadManager.cpp` lines 15-35 | OStim VN's `OnThreadEvent` never hears about a watch thread. We track it ourselves (1.3) |
| Mod events | `ostim_thread_start`, `ostim_thread_scenechanged`, `ostim_thread_speedchanged`, `ostim_thread_end`, `ostim_actor_orgasm` fire for **every** thread, with the thread id as the number | `GameAPI/GameEvents.cpp` | The DLL already sinks `SKSE::ModCallbackEvent` (`Camera.cpp`); a second sink filters on our watch thread id |
| Queries / moves | `IsThreadValid`, `GetCurrentSceneID`, `GetActors`, `NavigateToScene`, `NavigateToSearchResult`, `SetSpeed` take any thread id | `ModAPI/OstimNG-API-Thread.cpp` | The Director's moves and jumps work unchanged on the watch thread |
| Navigation list | `GetNavigationCount/Options` read `UIState::currentNode`, the **player UI's** node, not the thread's | same file, ~line 115 | For a watch thread the list is wrong or empty. The DLL builds the moves from its own scene index (`Scenes.cpp` already has `navigations` per scene); else the Director only jumps |
| Auto mode | `evaluateAutoMode`: an NPC thread **always** starts in auto mode | `Core/Thread/ThreadAutoControl.cpp` | The DLL turns it off after start (`SceneAPI::SetAutoMode(false)`) while the story plays, back on if the story lets them carry on |
| Duration | An NPC thread without a duration gets OStim's "NPC scene duration" (default 300 000 ms = 5 min) as a stop timer | `Core/Thread.cpp` ctor | Reading a story takes longer. The builder sets a long duration (`OThreadBuilder.SetDuration`, e.g. 2 h) so the story, not the timer, ends it |
| Climax | With "end NPC scene on orgasm" on (default 1), any climax sets a 4 s stop timer. OStim VN's climax guard patches only the two player-thread stores and compares the thread id with 0 | `ThreadActorClimax.cpp` line 132; `dll/src/Climax.cpp` | v1: `StallClimax` on every actor for the whole watch story; a climax only on an end beat (section 3.4). v2: extend the guard to the NPC store for our thread id |
| Undress, faces, excitement, equip, mute | `OActor.*` calls are per actor, thread-agnostic | `OActor` Papyrus | Beat effects work unchanged |
| Player leaves | Every loop: if actor 0 is not in the player's cell, the thread stops | `Core/Thread.cpp` `loop()` ~line 413 | Interiors: fine. Exteriors: walking a cell away (4096 units, or less near a border) ends it. Fast travel or a load door ends it |
| Combat / death | Any actor in combat or dead: the thread stops | same | A dragon over Whiterun ends the scene. Treated as an interrupt |
| Save / load | Threads are written as "old threads"; on load they are closed (actors freed, clothes back) and never resumed | `Serial/Manager.cpp` | Same as player scenes today: a load drops the story (`OSV_ScriptRunEnd` status -2), nothing to resume |
| Actor limits | 1-N actors, same as player threads; creatures by actor type | graph | The pairing rules (1-8 slots) carry over |
| Camera | `startSceneMode` (OStim's scene camera, free camera, FOV, time scale) runs only for player threads | `Core/Thread.cpp` ctor | The player's camera is untouched. Our own choices: section 2.2 |
| Fades | Furniture/navigation fades run only for player threads | `ThreadFurniture.cpp`, `ThreadNavigation.cpp` | Watch moves are not faded; a jump shows a snap. Acceptable (we fade ourselves only on join) |
| Sounds | Sounds with `playerThreadOnly` stay off | `Thread.cpp` ~line 307 | Some moan/slap sound packs are quieter in watch scenes. No action |
| Join | `MigrateThread(thread, actors)` (the ModAPI in our header) ends a thread and starts a new one with another actor set, **keeping its metadata and furniture**, with a fade; adding the player makes it a player thread (camera, UI, events) | `ThreadManager::migrateThread`, `OstimNG-API-Thread.cpp` ~line 594 | The smooth hand-off into a player scene exists. It picks a random start node, so the next story's start beat moves there right after |

### 1.2 What OStim VN assumes about the player today

| Place | Assumption | Watch change |
|---|---|---|
| `OStimVN.psc` `StartScript(..., includePlayer=false)` | refused (-1): "scenes without the player get no events" | New `StartWatch` / `StartWatchNearby` (section 6). `StartScript`'s refusal stays for non-watch stories |
| `docs/api.md` §3 / §4 | "Only the player's own scene ever gets the overlay"; "Not supported: a one-actor scene of an NPC with the player watching" | Rewritten for watch stories |
| `Scene.cpp` `OnThreadEvent` / `OnStart` / `OnEnd` | one thread, `g_threadId`, driven by ModAPI callbacks (player-only) | A watch path: start is known from the builder's return value; scene changes and end come from the mod-event sink plus the existing poll |
| `Scene.cpp` `State()` | `GetNavigationOptions` (UIState-based), `IsPlayerControlDisabled` | Moves from `Scenes.cpp`'s index for a watch thread |
| `Climax.cpp` | guard compares the thread id with 0 | v1: stall instead; v2: the id compared with ours, plus the NPC store |
| `Scripts.cpp` `Choose` / `Roles` / cast binding | the player is added to the actors; `player` role / id; cast "count = player + roles" | A watch story binds roles to NPCs only; the player is never in the actor list |
| `Scripts.cpp` pairing seat | the pairing counts the player | A watch pairing counts only the NPCs |
| `view/js/director.js`, `vn.js`, `actions.js`, `clothes.js` | slot keys: `player` = the actor with `player: true`; `partner` = first non-player | Already works with no player actor: `partner` is OStim's first actor. `who: "player"` resolves to the watcher (no actor; portrait only) |
| `vn.js` portraits | the player's portrait on the left, others right | Watch: NPCs on both sides (first left, rest right), the watcher's portrait shown only on their own lines, small |
| `panel.js` | the meters; "You" marker | Watch: no "You" meter; End reads "Leave" |
| Quest starts (`Quests.cpp`) | Talk / spell / interact start a story **with** the actor and the player; `PlayerThreadRunning()` gates starts | A start whose story is a watch story starts it with the cast found nearby, without the player; gated also on "no watch running" |
| `would_play` / `check-core.js` | the player is slot 0 of every pairing | Watch rules (section 3) |
| Refusals (`busy`, `cast`, `nearby`) | the player must be free | Watch: the player must not be in a thread either (so the join works), and every cast actor must be in the player's cell (not just within radius) |

### 1.3 How the DLL follows a watch thread

1. `StartWatch` builds the thread with `OThreadBuilder` (actors without the player, the start scene, furniture,
   a long `SetDuration` and an `osv:run=<id>` tag) and calls `OThreadBuilder.Start`, which returns the id.
   The NPC thread then gets `OThread.SetMetaString(id, "osv:watch", "true")`, which OStim leaves behind on migration.
2. It hands the id to a new native `OStimVN.BindWatch(threadId, runId)`; the DLL runs the same `Decide` as for a
   player start (cast binding, version pick, `View::Show`, page `start`), with `watch: true` in the state.
3. Scene changes: the `ModCallbackEvent` sink for `ostim_thread_scenechanged` with our id sends `node` to the page
   (as `NodeChanged` does now). End: `ostim_thread_end` with our id runs `OnEnd`. The existing poll also checks
   `IsThreadValid(id)` once per tick as a backstop (a missed event, a load).
4. One OStim VN thread at a time, as today: a watch is refused while a player thread runs, and a player scene
   started by another mod during a watch ends the watch story (the NPC thread goes back to auto mode and finishes on
   its own; the overlay follows the player's scene by the usual Show rules).

### 1.4 Verdict

**Yes, with limits.** OStim NG runs NPC-only threads fully (start in a given scene, moves, jumps, undress, faces,
speed, climax, end) and its thread API takes any thread id. The two gaps are both on our side and small: its ModAPI
callbacks skip NPC threads (we use its mod events and the poll instead) and its navigation list reads the player UI
(we use our own scene index). The hard limits come from OStim's NPC-thread rules: the scene stops when the player
leaves the cell, when anyone fights, on a load, and 4 s after a climax; there is no OStim scene camera. Joining is
smooth because `MigrateThread` already exists.

## 2. Player experience

### 2.1 How a watch scene starts (v1: three ways, all existing start kinds)

| Way | How | Example |
|---|---|---|
| **Walk-in** (main one) | A quest start **On its own: arrive** (`docs/quests.md`) at a place (+ hour, flags, stage). The story's cast must be in the cell; the DLL starts the NPC thread as the player comes in | Coming home to Breezehome at night: Lydia and Aela on the bed |
| **Talk-start** | A Talk start on one NPC whose story is a watch story: the NPC replies ("Sit. Watch.") and the scene starts with the others | Aela: "Lydia's been asking about the Circle. Stay by the fire and listen." |
| **Papyrus / console** | `OStimVN.StartWatch("id", actors)` from a mod; `OSVCall watch <id>` for tests | A guild quest stage fires it |

"While you were away" needs no new trigger: OStim can't run a scene the player isn't near, so the player
**arrives** to find it (walk-in after an absence: a quest start on arrive with `requires.flags` such as "away for 3
days", which a mod sets; v2 adds a built-in "days since last here" condition). Letters and rumours are ordinary
quest stages that point the player at the place (the Studio's quest step already writes notes/journal objectives).

The overlay opens like any OStim VN scene and takes the cursor. A walk-in should begin with a narrator beat and a
first choice (Watch / Leave quietly) so the player is never stuck in a scene they did not ask for; the checker warns
when a watch story's start beat has no route to an end within one choice (section 3.4).

### 2.2 Camera (v1: the same camera as a player scene)

The player's own view is **not** acceptable for v1 (user requirement): OStim VN stories rely on the camera mode, so a watch scene
gets the camera experience of a player scene. OStim attaches its scene camera, and Cinematic OStim Camera (COC) films, only for
the player's thread, so OStim VN's `Camera.cpp` does it for the watch thread (`Camera::WatchBegin / WatchEnd / AfterJoin`).

- **Modes** (setting `WatchCamera`, MCM Stories > Watch camera): `auto` (COC when `CinematicOStimCamera.dll` is loaded, else OStim's
  scene camera; also OStim's camera when COC fails to start after 6 tries), `cinematic` (COC only; the player's own view with a log
  warning when COC is missing), `ostim` (OStim's scene camera: the free camera, FOV and speed from OStim.esp's MCM globals 0xDDE / 0xDDF / 0xDE0 /
  0xDE6), `off` (the player's own view, aimed at the cast at startup). The MCM defaults to “Use INI setting.”
- **COC path:** COC registers NPC threads from OStim's `ostim_thread_start` event and has a Watch path. OStim VN calls its Papyrus natives
  (`CinematicOStimCamera.WatchToggle()`, `WatchedScene("OStim")` to see whether it films; `-1` = no) 1.5 s after the start and retries every
  0.8 s up to 6 times; `IsActive()` / `Start(actor)` hand over after a join. Limits (COC's own): it ends when the player moves, opens a menu
  or talks and films within `iWatchRange` (1500). It can show a Watch-key hint when it hears about the thread.
  `[OStim] bWatchNotice=0` in `COC.ini` disables that notification globally. NPC Sex Lives "Stop When Found" can end an NPC thread.
- **Restore:** `WatchEnd` runs on leave, interrupt/caught (the thread ends), join, the watch distance, the thread's end (a mod event or the
  poll), combat, a cell change and a load (`OnPreLoad`). The native camera restores the saved POV, framing, FOV and free-camera input.
  COC is stopped if it was started by us (`WatchToggle` again, checked with `WatchedScene`).
- **Join:** `WatchEnd("join", true)` keeps the cinematic mode armed; when the player's thread starts, `AfterJoin(partner)` waits 1.5 s, asks COC
  `IsActive()` and, if it does not film yet, `Start(partner)`. OStim's own mode needs nothing: the player's thread starts its scene camera as usual.
- **Observable:** `state.camera` is `cinematic`, `ostim` or `none`; the dev command `OSVCall camera` prints it and logs
  `camera: watch ...` lines (also in `OStimVN.log`).
- **Distance:** while the story plays the DLL measures the player to the scene each poll. Beyond `WatchDistance` (default 3000 units) a
  notification says "You've lost sight of them." and the watch ends as a leave; OStim's own cell rule may end it sooner.
- OStim and Off aim toward the cast's centre at startup. VR keeps the player's headset view.

### 2.3 The VN panel and the watcher's choices

- Text box as now. NPC lines show the speaker's name and portrait. Narration is the watcher's view ("Through the
  half-open door you see..."). `who: "player"` lines are the watcher's **thoughts or whispers**: shown in italics
  with "You" and, if the player has one, their portrait small on the left.
- Top panel: the NPCs' meters only, speed −/+, Look around, Settings, **Leave** (instead of End; asks once).
- Choices are the watcher's. v1 has four outcomes, all built from existing beat endings plus one flag:

| Watcher choice | Beat shape | What happens in game |
|---|---|---|
| **Stay hidden / watch on** | `next` / `choices` | the story goes on |
| **Leave quietly** | `end` with `"leave": true` | The story ends (its `sets` apply), the overlay closes, **the NPCs carry on**: the DLL turns auto mode back on and permits climax, so they finish by themselves |
| **Interrupt / get caught** | `end` | The story ends with `sets` (e.g. `osvg.aela.caught: 1`), the OStim scene stops (they dress, AI resumes) |
| **Ask to join** | `end` with `then: { "story": "<player story>", "join": true }` | `MigrateThread` adds the player to the same thread (fade, OStim camera, Prism events), then the next story plays with the same people (a normal player story: its pairing includes the player) |

"Caught" in v1 is the author's choice and a flag (consequences are later stories gated on it). Automatic detection
(sneak skill, line of sight) is v2.

## 3. Story format

### 3.1 Schema additions

```json
{
  "title": "Shield-Sisters",
  "watch": true,
  "pairing": "FF",
  "cast": { "lydia": { "id": "Skyrim.esm|0A2C8E" }, "aela": { "id": "Skyrim.esm|01A696" } },
  "setup": { "positions": ["aela", "lydia"], "furniture": "bed" },
  "requires": { "nearby": 1500, "flags": { "mymod.lydia-aela": ">=1" } },
  "start": "door",
  "beats": {
    "door": { "scene": "OStim2PStandingKissFF",
      "say": [ { "who": "narrator", "text": "The bedroom door isn't quite shut." },
               { "who": "aela", "text": "You've wanted this since the Bannered Mare." },
               { "who": "player", "text": "Lydia? And Aela?" } ],
      "prompt": "What do you do?",
      "choices": [ { "text": "Stay and watch", "next": "bed" },
                   { "text": "Close the door", "next": "away" },
                   { "text": "Knock", "next": "caught" } ] },
    "away":   { "say": [ { "who": "narrator", "text": "You pull the door to. Their laughter follows you down the stairs." } ],
                "end": true, "leave": true },
    "caught": { "say": [ { "who": "lydia", "text": "My Thane! I... we..." } ], "end": true,
                "sets": { "mymod.caught": 1 } },
    "bed":    { "scene": "...", "undress": "all", "say": [ ... ],
                "choices": [ { "text": "Slip away", "next": "away" }, { "text": "Step inside", "next": "join" } ] },
    "join":   { "say": [ { "who": "aela", "text": "Took you long enough. Come here." } ], "end": true,
                "then": { "story": "mymod-shield-sisters-three", "join": true } }
  }
}
```

| Field | Where | Meaning |
|---|---|---|
| `watch` | script | `true`: the thread holds the cast only; the player watches. Inherited by versions like `trigger` (a version may not change it) |
| `pairing` | script | In a watch story it counts the NPCs only (`"FF"`, `"MF"`, `[{sex:"F"},{type:"atronachflame"}]`, `"MFF"`). 2-8 slots; 1 slot = one NPC alone (a solo scene watched: allowed, the old "not supported" case) |
| `cast` | script | Every slot is a role; no `player` role (error). Roles without `id` take any nearby NPC as today |
| `who: "player"` | line | The watcher (thought/whisper). `{player}` is the player's name as today |
| `partner`, `partner2` | line, effects | OStim's first, second... actor (no player in the list) |
| `leave` | end beat | The NPCs carry on after the story (auto mode back on) |
| `then.join` | end beat | Add the player (`MigrateThread`) and play `then.story`, which must be a non-watch story whose pairing is the watch pairing plus the player's slot and whose cast holds the same roles |
| `setup.duration` | setup | Optional, minutes; default 120 for watch stories (OStim's NPC timer otherwise ends them at 5 min) |

No new role name: the user's "watcher" is the existing `player` key, so the Studio, `{player}` and portraits keep
working. Choices, flags, routes, versions, `then` chains (a watch story may chain into another watch story),
`onClimax`, `sequence` all keep their meaning.

### 3.2 Backward compatibility

- `watch` is new and optional; every existing story is unchanged (`watch` absent = today).
- An older OStim VN that sees `watch` warns `unknown field` and would play it as a player story; bump the pack API
  (`GetApiVersion` 1 → 2 for packs using `watch`) so the DLL turns such a story off with reason `api` on old builds.
- `StartScript(..., includePlayer=false)` keeps refusing non-watch stories; with a watch story it starts it as a
  watch (the parameter finally means something).

### 3.3 Studio and MCP tools

| Tool | Change |
|---|---|
| `new_story` | `"watch": true`; `partner`/`role` become `cast` (two or more names: `"cast": ["Lydia", "Aela"]`); `pairing` defaults from the start scene's slots (all NPCs); the skeleton's first beat gets a narrator line and Watch / Leave choices |
| `add_actor` (quests) | unchanged; a watch start names its cast actors (all must be placed NPCs or "anyone of a kind") |
| `add_start` | a start whose story is a watch story: `when.where` and `when.hour` as now; the reply line optional (walk-ins have none); `actor` is the anchor NPC (the one found by the arrive start) |
| `find_scenes` / `next_scenes` / `scene_info` | `pairing` without the player: already a slots filter. Add `"watch": true` only to mark results in the reply; no filter change |
| `would_play` | the actors are the cast only; reasons gain `cell` (an actor not in the player's cell), `busy` (the player in a thread), `join` (the `then.join` story can't play with cast + player) |
| `check` | the watch rules below |
| `critic` | rubric note: narration is the watcher's view; consent between the NPCs must be on the page (section 4) |
| Studio Build mode | a "Watch (the player is not in the scene)" switch on the story; the cast list without "You" |
| Studio Play mode | plays it with the preview's NPCs only; the camera starts from a spot 2 m off the scene |

### 3.4 Checker rules for watch stories

- Error: a `player` role or `"id": "player"` in the cast; a pairing slot left for the player (cast count ≠ slots).
- Error: `climax: "now"` on a beat that is not an `end` beat (OStim stops NPC threads 4 s after a climax, v1).
  Warning: `climax: "allow"` anywhere (a natural climax would end the scene mid-story); the DLL stalls every actor
  for the whole story and allows it only on end beats.
- Error: `then.join` story is a watch story, or its pairing ≠ watch pairing + one slot, or it lacks a cast role.
- Error: `undress`/`expression`/... naming `player` (the player is not in the thread).
- Warning: the start beat has no choice that reaches an `end` within one step (the player must be able to leave).
- Warning: no `who: "narrator"` line in the start beat (a walk-in needs the watcher's view first).

## 4. Content uses

- **Companion scenes (Lydia + Aela).** The user's own example: two followers who have travelled together. A Talk
  start on Aela or a walk-in at the player's house; FF scenes on a bed; choices watch / leave / join, the join chain
  into an MFF (or FFF) player story with the same two.
- **"While you were away" (the love interest with someone else).** The player's love interest (a flag set by their
  romance stories) and another NPC, found when the player comes home after a quest flag says they were gone. The
  scene is the two NPCs' choice: the text shows them choosing each other (an opening line that asks, an answer that
  agrees), never "taken while the player was gone". The watcher's choices decide the after: leave and say nothing
  (`sets` jealousy/secret flags), interrupt (a confrontation story next), join (only if the love interest's flags
  allow it). Consent between NPCs is explicit in the lines; the critic checks it.
- **A story between two characters (exposition).** A watch story with no sex at all: two NPCs talk in a hug or
  sitting scene while the player overhears their history (how Lydia met her old shield-brother, why Aela and Skjor
  fell out). OStim VN beats need a scene, so this uses OStim's non-sexual standing/sitting scenes; the story ends
  with `leave` so they go on with their evening.
- **Creatures with NPCs.** A mage and her atronach: a pairing like `[{ "sex": "F" }, { "type": "atronachflame" }]`
  with the atronach placed or summoned by the mod (the College pack already plans flame-atronach scenes and ships a
  summon helper). Same scene rules as player creature scenes; the watcher sees the conjuration go "wrong".

### Guild pack pitches (for `projects/guild-overhaul-repo`; follow that repo's scope rules when planning them)

1. **Companions: "Aela didn't come" (`osvg-cmp-aela-skjor`).** The plan already has a non-sexual beat «Айла не
   пришла» in the Prey line. Make it a walk-in: the player goes to Jorrvaskr's underforge at night (arrive start +
   hour + Prey stage), Aela and Skjor are there; a watch story in two acts (their argument about the blood, then
   the scene). Choices: leave (sets `osvg.cmp.saw-skjor`, later a jealous or knowing line from Aela), interrupt
   (Skjor's anger, a spar story next), join is offered only on the Long Rut path. One new mechanic (watch) on an
   existing story slot. Not checked against `tools/dashboard.py` yet: run it and name the flag this moves before
   pitching.
2. **College: "The conjuring lesson" (`osvg-col-brelyna-atronach`).** Brelyna practises the flame-atronach binding
   in her quarters; the player hears it from the Hall of Attainment's corridor (arrive start, College stage). A
   watch story with the creature pairing, the watcher's thoughts in the College's dry voice; leave or step in
   (join chain into the existing atronach player story, which already has its solo fallback for players without
   OCreatures).

## 5. Risks and limits

| Risk | Effect | v1 answer |
|---|---|---|
| Player leaves the cell / fast travels / loading door | OStim stops the thread | the story ends as interrupted (no `sets`); `OSV_ScriptEnd` 0. `WatchDistance` ends it a bit earlier with a narrator "You've lost sight of them" line from `lines.js` |
| Exterior cells | the cell rule is strict outdoors | the guide recommends interiors; `would_play` reports `cell` |
| Combat nearby (guards, a dragon, a vampire attack) | OStim stops the thread | interrupted; start conditions should include "not in combat" (quest starts already add `IsInCombat == 0`) |
| AI packages | OStim locks the actors for the thread; after the end (and after `leave`) their packages resume (they may walk off half-dressed until OStim redresses them) | OStim redresses on end; nothing more |
| Performance | an NPC thread costs what a player thread costs; the overlay is the same page | one watch at a time; no extra cost |
| Save/load mid-scene | OStim closes the thread on load | run status -2. Saves made during a watch store pre-watch actor positions and restore actors still at the scene location. |
| Climax ends the scene | 4 s after any climax (OStim default) | Stall natural climaxes. The OStim 7.5.2a guard holds the watched thread through the finale. On other builds the overlay holds the last beat if the NPC thread ends after a scripted climax. |
| Auto mode | NPC threads start in auto | turned off at start, back on for `leave` |
| OStimNet / SkyrimNet | OStimNet may react to `ostim_thread_start` for NPC threads (its own NPC-scene features, possibly a dialog); SkyrimNet may narrate or comment on the NPCs' scene, and its LLM lines can contradict the story | test with the full profile once (OStimNet's dialog: Cancel); document "SkyrimNet may comment" for players; mark the thread with metadata `osv:watch` so mods that read metadata can skip it. Never change their settings |
| Other mods start an NPC scene with our cast | `busy` | refused at start with the usual reason |
| Navigation list | OStim's list is the player UI's | moves from our scene index; jumps otherwise (no fade) |
| The player is followed by a follower who is in the cast | the follower AI is suspended in the thread; fine | none |
| Story text | watching can read as non-consensual voyeurism of the NPCs | text rule: the NPCs' consent to each other is explicit; the player's watching is a story choice with consequences, nothing more |

**Left out of v1:** automatic detection ("caught" by sneak/line of sight), free/peek cameras, scenes the player
can't reach (true off-screen "while you were away" while the player is elsewhere: impossible with OStim, it stops
the thread; v2 can tell it as a told flashback watch story instead), several watch scenes at once, a watch scene
running beside the player's own scene, NPC barks/radiant ambient sex (OStimNet does that already), and a "days away"
built-in condition.

## 6. Phased plan

### v1: the smallest useful slice

Goal: Lydia + Aela walk-in and talk-start, with watch / leave / interrupt / join, on base OStim scenes.

| Part | Files | Work (est.) |
|---|---|---|
| DLL: start + follow | `Scene.cpp` (a `BindWatch` path into `Decide`, `g_watch` flag, a `ModCallbackEvent` sink for `ostim_thread_scenechanged/end` filtered on our id, the poll's `IsThreadValid` backstop, auto mode off on start, `WatchDistance` check, facing the player), `Papyrus.cpp` (`BindWatch`), `OSV.h` | ~6 functions, ~250 lines |
| DLL: moves | `Scene.cpp` `State()` builds `nav` from `Scenes.cpp`'s `navigations` when watching; `Scenes.cpp` a small lookup | ~2 functions, ~60 lines |
| DLL: story rules | `Scripts.cpp` (`watch` field; `Choose`/`Roles`/`Order` without the player; pairing seat without the player slot; reasons `cell`, `join`), `kInherited` gains `watch` | ~5 functions touched, ~150 lines |
| DLL: endings | `Scene.cpp`: `leave` (auto mode back on and climax permitted; the long duration stays, so OStim's auto mode and its end-on-climax finish the scene), `then.join` (`MigrateThread` with cast + player, keep `osv:run`, the next story bound on the new thread when its ModAPI start arrives), stall on start / permit on end beats | ~4 functions, ~150 lines |
| DLL: quests | `Quests.cpp`: a start whose story is `watch` starts it with the cast nearby (no player), gated on no watch/player thread | ~2 functions, ~60 lines |
| Papyrus | `OStimVN.psc`: `StartWatch(scriptId, Actor[] actors)`, `StartWatchNearby(scriptId, radius)` (builder, `SetDuration`, metadata `osv:watch`, `BindWatch`); `StartScript` routes watch stories there; recompile + `pex-scrub` | ~2 functions, ~70 lines |
| Page | `vn.js` (watcher portrait/italic thoughts, NPC placement), `panel.js` (no "You" meter, "Leave"), `director.js` (`leave`/`join` endings, end on thread end during an end beat counts as completed), `test.js`; `view/dev/scenarios.js` new scenario `watch-ff` | ~6 functions, ~150 lines |
| Studio / MCP / checker | `check-core.js` (section 3.4), `wouldplay.js` (cast-only actors, new reasons), `tools/studio-mcp` `new_story` (`watch`, `cast` list), Studio Build switch, `script.schema.json` (`watch`, `leave`, `then.join`, `setup.duration`) | ~10 functions, ~300 lines |
| Docs | `reference.md` (fields), `api.md` (§3, §4 rewrite, `StartWatch`), `writing-stories.md` (a watch section: walk-in shape, consent rule), `mcp.md`, `quests.md` (watch starts), `errors.md` (new messages) | text |
| Example / dev test | `tests/packs/ostimvn-dev/osvdev-watch.json` (MF NPC pair, choices for each outcome, `test` indices), `OSVTest watch` (two nearby NPCs), an example walk-in in `examples/` later | 1 pack + a Test.cpp branch (~40 lines) |

Total v1: about 1200 lines across ~15 files (DLL ~700, page ~150, Studio ~300, Papyrus ~70), plus docs. DLL and
Papyrus are code for a Sol delegate; the checker/MCP part can run in parallel; the example story is prose for a
Claude writer.

### v2

- Consider allowing scripted climaxes on non-final beats once the watch guard covers more OStim builds.
- Watch camera setting: free camera, author peek spot (`setup.watchFrom`).
- Detection: a `requires`/route condition `hidden` (the cast's detection level of the player) so "caught" can
  happen by itself when the player is careless; sneak skill matters.
- "Days since you were last here" condition for "while you were away" walk-ins; a told-flashback story shape.
- A watch running beside the player's own scene (two tracked threads; the overlay switches).
- Studio Play: a watcher camera in the 3D preview.

### Test plan (one batched playtest, minimal profile, male player save `nspdev_min_*`)

1. `OSVTest watch` with two NPCs (Lydia + a female/male NPC near Breezehome or Riverwood interior): the story starts,
   the overlay shows, auto mode is off, Next moves scenes (a move and a jump), undress/expression beats work.
2. Each ending: leave (NPCs carry on, overlay gone, auto on, the thread ends by itself later), interrupt (scene stops,
   flags set), join (fade, the player in the thread, the next story's title and its start beat scene; log shows
   `MigrateThread` id and the bound run).
3. Interrupts: walk out of the cell (story ends interrupted, no flags), start combat nearby (`startcombat` on a
   guard), save mid-scene and load (story dropped, run status -2, no stuck overlay), a story past 5 minutes (no
   OStim timer stop).
4. Climax: an end beat with `climax: now` completes and its lines stay readable; nothing else climaxes mid-story.
5. Quest starts: an arrive walk-in and a Talk start, both from a Studio-exported `quests.json`.
6. One run on the full profile: OStimNet's reaction to an NPC thread (Cancel any dialog), SkyrimNet stays off
   (playtest mode), camera facing in a real interior; a screenshot of the panel in watch mode.
7. UI shots: `tools\ui-shot.ps1` with the `watch-ff` scenario at 2560×1440 and 1920×1080.

8. **Camera** (watch camera `auto`, with and without Cinematic OStim Camera; `OSVCall camera` after each step prints watching/camera):
   a. watch: the camera frames the two NPCs (COC film or OStim's scene camera), not the player's own view; the HUD/Prism is unchanged.
   b. leave (end beat with `leave`): the camera returns to the normal player camera at once, no stuck black screen, NPCs carry on.
   c. interrupt and caught (a plain end): the scene stops, camera restored, no camera left on the NPCs.
   d. join: the fade, then the player's scene on the same camera mode (COC films it, or OStim's mode), no snap, no camera left on the old thread.
   e. reload mid-scene (quick-save, load): player camera back, no overlay, run status -2.
   f. 3 actors (an MFF-less FFF/FF + creature cast): all framed.
   g. cell change, combat (`startcombat` on a guard), walking far away: camera restored in each.
   h. each `WatchCamera` value (Auto, Cinematic, OStim's, Off) from the MCM.
9. **Dialogue parity** (every item must work as in a player scene; a difference is a bug or a listed gap):
   a. NPC lines with the right speaker names, portraits and emotions (`emotion`, `emotions`), the narrator, the watcher's thoughts (italic, "You").
   b. watcher choices and the prompt; choice sets and flags; a disabled choice; Back and the back-log; `noBack`.
   c. typing speed / voice (SkyrimNet and OStimNet off in playtest mode), Next on the last line, Auto, Skip.
   d. hotkeys and cursor: the cursor key toggles, Esc closes the settings, mouse reaches the panel, cursor off on leave/end.
   e. the settings gear, language, portraits on/off, the Characters page, `OSVCall next / choose` and the `vn-state / vn-next / vn-choose` tools.
   f. quest events: `OSV_ScriptRunStart / Beat / Choice / ScriptRunEnd` for a watch run, `sets` applied on an end beat, status -1 on a leave before an end beat.

Known gaps to settle in the first playtest: the Play menu / offers are empty in a watch scene (offers are for player stories); the settings'
"Look around" button has nothing to turn for the NPC camera; COC's film ends when the player moves.

Track untested items in the PR, as for every change.

## 7. Open questions (decided for now; change if the user disagrees)

1. **The join's next story is a separate player story** (pairing + the player), not the same story continuing.
   Decided so a watch story stays checkable on its own; the Studio could offer "make the join story" as one step.
2. **The watcher has inner-voice lines via `who: "player"`** rather than a new `watcher` key. Decided for reuse; a
   `watcher` alias can be added if authors find `player` confusing in watch stories.
3. **Walk-ins take the cursor at once** (as every OStim VN scene does). Alternative: a small "Watch? / Leave" toast
   first with the cursor free. Decided to keep one behaviour and put the choice in the start beat.
4. **The 3000-unit `WatchDistance`** is a guess; the playtest picks the number.
5. Does OStimNet start its own NPC-scene features or a dialog on an NPC thread we start? Unknown until the full
   profile run.
6. Does Cinematic OStim Camera (or another camera mod) film NPC threads? If yes, it is a free v2 camera option.
