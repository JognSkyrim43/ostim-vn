# Quest and dialogue techniques we don't have yet

A survey of the quest and dialogue mods in a large Skyrim SE list (about 1,350 plugins), read with houseCARL
(records only, nothing changed), next to what OStim VN's quests do today (`docs/quests.md`, `view/dev/studio/js/esp.js`,
`dll/src/Quests.cpp`). Ids are `formid:plugin`. Size: S = a few records or one DLL hook, M = a new record type or a
new Studio panel, L = both plus new runtime work.

## What OStim VN quests do now

- One light plugin per pack: `QUST` with stages, journal entries, objectives with markers on forced or unique-actor
  aliases, Start Game Enabled, `.seq`.
- Three ways in: a Talk line (`DIAL`/`INFO` in its own branch), a Cast a spell power (`SPEL`/`MGEF`), an Interact
  prompt (a hidden `PERK` Activate entry).
- Conditions: the actor, the stage, hours, follower, player/actor sex, flags (through gate `GLOB`s), form (werewolf),
  other quests' stages and globals; "anyone of a kind" by race or keyword (spells and prompts only).
- Then one story, the first that can play, or a menu; on the end: stage, complete, flags, transform.
- No Papyrus: the DLL watches topic ends and spell hits, sets stages, objectives and globals.

Missing everywhere: anything that starts on its own (no player action), NPCs that come to the player, idle chatter,
cooldowns, location conditions, radiant targets, voiced replies, and any link to AI dialogue.

## Ranked

| # | Technique | Seen in | Gives the player | Size | Studio users |
|---|---|---|---|---|---|
| 1 | Event starts (Story Manager or a DLL event) | Inigo, Redcap, Katana, Forgotten City, vanilla | a story or stage when they enter a place, sleep, kill, steal | S (DLL) / M (SM nodes) | yes |
| 2 | ForceGreet: the NPC walks up and talks | Saints and Seducers, Inigo, Remiel | stories that come to the player | M | yes |
| 3 | Location and situation conditions | Inigo | "only at an inn", "only indoors", "not while sneaking" | S | yes |
| 4 | Cooldowns via GameDaysPassed | Amorous Adventures | "again after a day", no spam | S | yes |
| 5 | SkyrimNet memory and actions | SkyrimNet, OStimNet, Relationships for SkyrimNet | AI NPCs remember and can start stories | M | yes (a line per story) |
| 6 | Hello / Idle chatter topics | Inigo, Auri, Remiel, Saints and Seducers | the actor greets and comments between stories | S | yes |
| 7 | Approval / relationship trackers | Lucien (BPUFXelzaz), Remiel, Coralyn, Amorous Adventures | a visible relationship that grows | S | yes |
| 8 | Radiant aliases (find matching ref/location) | Missives | "any innkeeper", "a dungeon in this hold" | L | partly |
| 9 | Shared infos: reuse voiced vanilla lines | More to Say | spoken replies, not silent text | M | with a picker |
| 10 | Scenes with phases (NPC to NPC banter) | Remiel, Inigo, Lucien | two actors talk before a story | L | maybe |
| 11 | Location objectives and map markers | Missives, vanilla | "Go to Dragonsreach" on the map | S | yes |

## The techniques

**1. Event starts.** Quests with a Story Manager event (`Event` on `QUST`): Inigo uses `CLOC` (change location),
`SCPT` (script event, e.g. `InigoImpressiveView 092CD2:Inigo.esp`) and `ADIA` (actor dialogue, `InigoNpcChat1
0887B4:Inigo.esp`); `FA01RedcapSoberQ 056AB0:FA01RedcapFollower.esp` is `CLOC`; Katana and Forgotten City use `KILL`,
`AIPL` (item to player), `ASSU`, `ADCR` (crime gold), `CAST`. In the list, mods use `CLOC` 122 times, `ADIA` 78, `SCPT`
74. For us the cheap way is the DLL: listen to `TESActorLocationChangeEvent`, sleep, kill, and fire a start whose
`when` passes ("When the player enters Whiterun at night"). SM nodes (`SMBN`/`SMQN` under the vanilla `SMEN`) only
matter if other mods should see it.

**2. ForceGreet.** `DIAL` subtype ForceGreet plus a ForceGreet package on the actor's alias: Saints and Seducers
`EC_SS_MQ100IntConversationA01 0BD586`, `EC_SS_DyloraPostAsylumQuest01 5BDB10`; Inigo `InigoPJGoodbyeTopic
06D109:Inigo.esp`; Remiel has two. The NPC walks to the player and opens the dialogue with a line, which then plays
the story. Export: a `PACK` (ForceGreet procedure, topic) in the alias's package list, active while the stage holds.
Studio: "Lydia comes to you" on a start.

**3. Location and situation conditions.** Inigo's lines check `LocationHasKeyword`, `GetInSameCell`, `IsSneaking`,
`IsRidingMount`, `GetDistance`, `GetEquipped`, `GetSleeping`, `HasMagicEffect` (e.g. `0E0C5E:Inigo.esp`). We could
add "where": a keyword list (inn, player home, city, dungeon: `LocTypeInn`, `LocTypePlayerHouse`...), indoors, not
sneaking, not mounted. Just more `CTDA`s in `QuestCore.conditionsOf`.

**4. Cooldowns.** Amorous Adventures keeps one float global per partner (`AmorousAdvLydiaHungerTimer
4B2BD4:SexLab-AmorousAdventures.esp`) and its lines check `GetGlobalValue(timer) < GameDaysPassed`
(`4D2EDB:SexLab-AmorousAdventures.esp`); the script sets the timer to now + N after a scene. For us: `onEnd.cooldown`
(hours or days) writes a gate global from the DLL; the INFO compares it to `GameDaysPassed` (`000039:Skyrim.esm`).
INFO "Say Once" + reset hours (Inigo uses 24) is the even simpler form for a single line.

**5. SkyrimNet.** `SkyrimNetApi.psc` (SkyrimNet 1.3.1) has `RegisterPersistentEvent`, `RegisterShortLivedEvent`,
`AddWorldKnowledge`, `DirectNarration`, `RegisterAction`, `RegisterDecorator`; OStimNet calls `RegisterEvent`. After
a story ends the DLL could call `RegisterPersistentEvent("<summary>", player, actor)` if the script exists, so AI NPCs
remember it; `RegisterAction` could let the AI start a story ("invite to …") through `CheckScript`/`StartScript`.
Studio: an optional "What they remember" line per story. Soft dependency only.

**6. Hello / Idle chatter.** Topics with subtype Hello and Idle on the quest: Inigo `0012E0` / `00184D`, Saints and
Seducers `EC_SS_Hello 487282`, `EC_SS_Idles 59F1F0`; Remiel has 19 Idle topics. Lines with conditions (stage, flags,
location) that the actor says when the player walks by, between stories. Export: two more `DIAL` per quest with
`INFO`s from a list of text. Unvoiced lines show as subtitles only.

**7. Approval / relationship.** Globals and factions as the relationship value: `BPUFXelzazRelationship
6D4AB6:BPUFXelzazFollower.esp`, `HLIOValRemiFriendshipTracker 9D3C40:HLIORemi.esp`, `CS_CoralynRomanceTracker
04D925:CS_Coralyn.esp`, `AmorAdvLoverFaction 011AEC:SexLab-AmorousAdventures.esp`. Our flags already do the math; what
is missing is a shown value (a notice "Lydia likes that", a journal line) and the vanilla `SetRelationshipRank` so
other mods and vanilla dialogue see it. DLL S.

**8. Radiant aliases.** Missives `_M_QuestEastmarchKillBandit 0111A7:Missives.esp`: a Location alias with a
specific hold, a "Dungeon" Location alias filled by conditions (find matching location), Reference aliases filled
from that location (`Location` fill, Reserves), `MatchingRefClosest` + `MatchingRefInLoadedArea` for the board,
`CreateReferenceToObject` for the note, and objectives with text replacement (`Kill the leader of <Alias=Dungeon>`).
For us: a story with "any innkeeper in this hold" and a journal that names them. Needs alias conditions export and a
quest start that refills aliases (`Quest.Start` from the DLL). L.

**9. Shared infos.** More to Say has 413 `INFO`s whose `ResponseData` points at shared lines (`00084E:MoreToSay.esp`
→ `ACFSHAREDGUARDWHATISITKHAJIITRUDE`), so one reply plays in each voice type. Pointing our reply `INFO` at a vanilla
shared or generic line ("Of course.", "What is it?") gives voiced replies with no recording. Needs a picker of
vanilla lines that exist for the actor's voice type.

**10. Scenes.** `SCEN` with phases and dialogue actions between two actors: Remiel `HLIOValBanterName
9BA557:HLIORemi.esp` (8 phases), `HLIORemiFollowerJzargo05 349A7F` (10 phases); Inigo has 821 scene topics, Lucien
3,266. OStim VN's own overlay already does this for its stories, so a `SCEN` only adds world-space banter (no overlay).
Low value for the cost.

**11. Location objectives.** Missives' objectives target aliases filled with references at a location; vanilla puts
markers on map-marker references. We only target actors. A "place" target (a location's map marker or a reference)
is one more alias kind. S.

## Not worth it now

Combat and reaction topics (Hit, Taunt, Bleedout: Inigo, Lucien), MCM patterns (we have one), FormLists (only a
data store; `quests.json` already is one). Lucien here is `BPUFXelzazFollower.esp` (96 quests); Kaidan isn't in this
list.
