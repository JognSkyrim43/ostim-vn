# Quests without code

Give your stories a quest: a journal entry, objectives with map markers, and a line the player can pick when talking
to someone. The player picks the line, the person replies, your story plays, and when it ends the quest moves on.
You make all of it in the Studio. No Creation Kit, no Papyrus, nothing to compile.

What you need: an OStim VN with API 2 (the release after 0.9.0; `GetApiVersion()` returns 2), the Studio, and a pack with at least one story
(`writing-stories.md`). The finished example is `examples/quest-editor-demo/`.

## The idea in one picture

```
Stage 10  ──>  Talk to Lydia: "You seem quiet today."  ──>  story "A word on the road"  ──>  stage 20
Stage 20  ──>  Talk to Lydia: "The sun is down..."      ──>  story "An evening with Lydia" ──>  stage 30 (quest done)
```

- A **quest** has a title (what the journal shows) and **stages**: 10, 20, 30... Each stage adds a journal entry and
  can show **objectives** ("Talk to Lydia"). An objective points at a person, so the compass and the map show where
  they are.
- A **start** is one line in the dialogue menu of one person. It shows only when its conditions pass (the stage, the
  time of day, the person follows you, flags, who the player and the person are). Picking it: the person replies,
  then the story plays.
- **After the story** (only when it reaches its end): the quest moves to another stage, completes, and/or flags
  change. A story that stops early (the scene ends first) changes nothing, so the line shows again.

## Step by step in the Studio

1. Open the Studio (`tools\ui-serve.ps1`, then http://127.0.0.1:8777/dev/studio/) and pick your pack.
2. Click **Quests** in the top bar, then **Make the first quest**. Give it a title, for example *Lydia's Trust*.
3. **Stages.** The quest starts with stage 10. Write its journal text ("Lydia has been quiet on the road...").
   Add an objective ("Talk to Lydia") and pick the person for its marker. Add stage 20 and stage 30 the same way.
   Tick **Completes the quest** on the last one.
4. **People.** The first time you pick a person, a search window opens: type a name and pick them. Named characters
   (unique NPCs) work best; the map marker finds them.
5. **Starts.** Click **+ Start**. Pick who you talk to, write what the player says (short: the dialogue menu shows
   about 80 characters) and what they reply. Pick the story that plays.
6. **The line shows when.** Pick the stage ("Stage is 10"). Optional: only at certain hours (18:00 to 04:00 wraps
   past midnight), only while the person follows the player, who it is for (Anyone, A man and a woman, Two women,
   Two men), flags ("mymod.trust at least 2").
7. **When the story reaches its end.** Pick the next stage ("Moves to stage 20"), or tick Complete the quest. Flags can
   be set too ("qdemo.talks add 1"): a later start can check them.
8. The **Flow** at the top shows it all: which stages show each line, the story it plays, and where the quest goes
   next. The **Checks** list on the left says what is missing, in plain words. Click a check to go to it.
9. **Try it.** Click **Try it in Play** on a start (or **Play**, then **Quests**). The panel is a new game: pick the
   player, the hour and who follows you. **Talk** plays the story in the preview; when it reaches its end, the quest
   moves on and the journal updates.
10. **Save**, then **Pack menu → Export as mod**. The mod folder gets your stories, `quests.json`, the plugin
    (`OSVQ_<Pack>.esp`, a light plugin) and `SEQ/<plugin>.seq`. Install it with Mod Organizer 2 and tick the plugin
    in the right pane. Light plugins take no load order slot.

## Good to know

- **Keep the plugin name** once people play your mod. Saves remember the quest by plugin and form id. The Studio
  keeps the form ids in `quests.json` (`fids`), so a new export points at the same records: change the text,
  add stages or starts freely.
- **Starts with the game.** On by default: the quest is at its first stage on a new game, and on the next load of an
  existing save (the quest's first objectives show then). Turn it off for a quest that another quest's start begins
  ("After the story: move another quest").
- **Who.** "A man and a woman" with Lydia shows the line only to a male player; "Two women" only to a female one. The
  story plays the version that fits the player and the person (Write mode, Who). If none fits, the person says the
  refusal line ("If the story can't play now, they say") and nothing changes.
- **The story's cast.** A story written for Lydia (its cast names her id) can't be started by talking to Jenassa; the
  checks say so.
- **Flags** are OStim VN's flags (`api.md` section 7): stories set them with `sets`, Papyrus reads them with
  `GetFlag`. Prefix them with your mod (`mymod.trust`).
- Quests need **OStim VN API 2**. Saving a pack with quests sets `"api": 2` in `pack.json`; an older OStim VN leaves
  the pack out (and says so in `OStimVN.log`).

## With an AI assistant or the command line

The Studio MCP server has the same quest tools (`mcp.md`, "Quests"): `list_quests`, `new_quest`, `edit_quest`,
`add_start`, `preview_quest`, `export_esp`, and `check` checks the quests too. Without MCP:

```
node tools/osv-studio.js new_quest --file new-quest.json
node tools/osv-studio.js add_start --file start.json
node tools/osv-studio.js preview_quest pack=my-stories player_sex=M hour=20
node tools/osv-studio.js export_esp pack=my-stories
```

`examples/quest-editor-demo/` was made exactly this way.

## If something doesn't work in game

`OStimVN.log` (Documents/My Games/Skyrim Special Edition/SKSE) has a `quests:` line for each step:

| Log line | Meaning | Fix |
|---|---|---|
| `quests: pack x: the plugin 'X.esp' is not enabled` | the plugin is not ticked | enable it in MO2's right pane |
| `quests: pack x: quest 'q' is not in X.esp` | `quests.json` is newer than the plugin | export again |
| `quests: story s can't play now: <reason>` | `CheckScript` said no (reason keys: `api.md` section 4) | the person said the refusal line; try when the reason is gone |
| `quests: pack x needs API 2 ...` (as `scripts:`) | OStim VN is older than the pack | update OStim VN |

The line doesn't show at all: check the conditions in the Play preview first (it lists why each line is hidden).

## How it works (for modders)

### `quests.json`

The pack's quests, next to its story files in `OStimVN/scripts/<pack>/`. Schema: `docs/quests.schema.json`; the
checks: `view/dev/studio/js/quest-core.js` (the Studio, the MCP and `tools/check-scripts.js` share it).

```json
{
  "plugin": "OSVEx_QuestDemo.esp",
  "npcs": { "lydia": { "id": "Skyrim.esm|0A2C8E", "ref": "Skyrim.esm|0A2C94", "name": "Lydia", "female": true, "unique": true } },
  "quests": {
    "trust": {
      "title": "Lydia's Trust", "type": "side", "startsWithGame": true,
      "stages": [
        { "stage": 10, "journal": "...", "objectives": [{ "text": "Talk to Lydia", "target": "lydia", "index": 10 }] },
        { "stage": 30, "journal": "...", "complete": true, "objectives": [] }
      ],
      "starts": [{
        "id": "evening", "npc": "lydia", "say": "...", "reply": "...", "story": "qdemo-evening", "refuse": "Not now.",
        "when": { "stage": 20, "hour": [18, 4], "follower": true, "flags": { "qdemo.talks": ">=1" }, "pairing": "MF",
                  "quests": { "other": ">=10" } },
        "onEnd": { "stage": 30, "complete": true, "quests": { "other": 20 }, "flags": { "qdemo.talks": "+1" } },
        "fids": { "topic": "000805", "info": "000806", "branch": "000807", "gate": "000808" }
      }],
      "fids": { "quest": "000800", "view": "000801" }, "aliases": { "lydia": 0 }
    }
  },
  "nextFormId": "000809"
}
```

`id` is the base NPC (`resources.md`, "Finding a character id"); `ref` is the placed reference (the DLL's
`/api/characters` gives it for unique NPCs with one placed reference). `fids`, `index` and `aliases` are written by
the export and kept.

### The plugin (`js/esp.js`)

A light (ESL-flagged, form ids 0x800-0xFFF) `.esp`, form version 44, masters: `Skyrim.esm` plus any plugin a person's
id points into. Per quest:

| Record | What |
|---|---|
| `QUST` | title, `Start Game Enabled` (when `startsWithGame`), priority 50, type side / misc; one `INDX` per stage with its journal entry (`CNAM`), the first stage flagged as the start-up stage, a `complete` stage with "complete quest"; objectives (`QOBJ`/`NNAM`) with targets (`QSTA`) on reference aliases; one alias per person an objective points at: `Optional` + `Allow Reserved`, forced to the placed reference (`ALFR`) when known, else the unique actor (`ALUA`) |
| `DIAL` + `INFO` | per start: a top-level player topic (`say`) in its own branch (`DLBR`), and its reply (`INFO`, Goodbye when a story follows) with the conditions below |
| `GLOB` | per start with flag conditions: a gate the INFO checks (`GetGlobalValue == 1`) |
| `DLVW` | a dialogue view per quest (only for the Creation Kit) |

Plus `SEQ/<plugin>.seq`: the form ids of the start-game-enabled quests, which Skyrim needs to run their dialogue from a
new game.

The INFO's conditions (`QuestCore.conditionsOf`, run on the speaker): `GetIsID` (the person), `GetStage` on the quest
(and on other quests), `GetCurrentTime` (an hour range that wraps midnight is `>= from OR < to`), `GetPlayerTeammate
== 1 OR GetFactionRank CurrentFollowerFaction >= 0` (follower), `GetPCIsSex` / `GetIsSex` for the pairing (MF is
`(player male OR person male) AND (player female OR person female)`), `GetGlobalValue` of the gate.

The writer is tested by `node tools/test-quests.js`: the hand-made plugins in `examples/` parse, pass an xEdit-like
lint and write back byte for byte; an exported plugin lints clean, has the same subrecord layout as the hand-made
ones, keeps its form ids across exports, and the example's committed plugin is what its `quests.json` makes.

### What `OStimVN.dll` does (no Papyrus per mod)

The plugin has no scripts; the DLL does their work (`dll/src/Quests.cpp`, `api.md` section 7, "Quests"):

- The player picks a start's line: the DLL sees the topic end (`TESTopicInfoEvent`) for an INFO that a `quests.json`
  names, and calls `OStimVN.CheckScript(story, [speaker])`, then `OStimVN.StartScriptWith(story, speaker)`: the same
  calls a dialogue fragment would make. When `CheckScript` says no, the person's refusal line shows as a notification.
  A start without a story applies its end at once.
- The story sends `OSV_ScriptEnd` with 1 (it reached its end): the DLL applies the start's `onEnd`: `Quest.SetStage`
  (the journal entry shows), `CompleteQuest`, other quests' stages, then the flags.
- A quest's stage changes, it starts, or a game loads: its objectives follow the stage (shown from their stage on,
  completed once a later stage is reached or the quest completes).
- Flags change: each gate global is set to 1 while its start's flag conditions pass.
