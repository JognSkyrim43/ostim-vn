# Examples: plan

Status: built. The quest examples were made with the Studio's quest tools (the MCP tools, `tools/osv-studio.js`) and
their plugins exported by it; `node tools/test-examples.js` checks the whole set. OStimVN.dll's new parts (spells, the
story menu, Transform) are built and released in 0.10.0. In-game runs: each `TEST.md` says what passed in game; the
ones that record no run are not tested in game yet.

Every example is a playable mod, teaches something the others don't, and doubles as a test case. All of them are made
entirely in the Studio, except the ones in "For modders" that show hand-written Papyrus. An example the Studio can't
recreate lists what is missing; that list is the Studio's to-do (parity table in `studio-onboarding-plan.md`).

## The set

Keep each one small: a few stages, short stories, one idea more than the last.

| Example | Teaches and tests | Requires | Replaces (removed) |
|---|---|---|---|
| Tutorial: first story | the writing tutorial's result | (Open Animations RE, optional) | |
| Jenassa: Coin and Company (showcase) | hiring a follower, hours, chapters, bench with a fallback, pairing versions, emotions; keeps its hand-made plugin (its README says what the Studio lacks) | (Open Animations RE, optional) | |
| Farkas: Blood of the Wolf (new) | a Transform effect, "Only in human form", a Cast a spell start whose version follows the form, a solo fallback, hours, gates on the base game | **OCreatures** | recipe-creature, quest-creatures' Farkas part |
| Meeko: a good dog (rebuilt in the Studio) | Cast a spell "Pet" with no Papyrus, a menu start, "Pet a dog" on any dog (races, not Meeko, not followers), flags, a version per player sex, a solo fallback | **OCreatures** | dog-petting, quest-creatures' Meeko part |
| Lydia: chapters (merged) | quest stages with gameplay in between, a story that needs a bed, Play-button stories with no plugin | | lydia-courtship, lydia-not-on-the-floor, lydia-dialogue-expansion, quest-editor-demo |
| Lydia and Aela: campfire | three actors, "Aela must be near" (the start brings the rest of the cast), a start once a day, affection and the relationship rank | (Open Animations 3P Plus, optional) | recipe-three-person |
| Lydia: a night at the inn | event starts (arriving at an inn, waking up), Where on a start (an inn, indoors, not sneaking, the actor near) | | |
| Ingrid: a follower of her own | an NPC from the mod's own plugin, a portrait pack (not playable: `TODO.md`) | | recipe-portrait-pack |
| An evening in three stories | stories chained across furniture (`then`): standing, a chair, a bed; a fallback with no chair near | | |
| An evening walk | another mod's animations, and what happens without them | Open Animations RE | |
| Aela: after the hunt (Amorous Adventures extension) | extending another mod (`extend-a-mod.md`): its plugin as a master, a quest that starts at their stage, a faction condition, setting their global; no files of theirs | **Amorous Adventures for OStim** | |
| Recipes (tiny, one feature each) | two-person, versions, branching, flags, translation | | |
| For modders | starting a story from your own Papyrus | | recipe-quest-start (kept, re-filed) |

Every example lists what it needs in `pack.json` (`requires`: name, link, how the Studio detects it) and in its
README, scene by scene. OCreatures is an optional requirement of OStim VN, for creature support: without it creature
animations aren't available and creature stories don't play. Farkas and Meeko require it; OStim VN itself doesn't.

## Farkas: Blood of the Wolf

1. Stage 10, meet: talk to Farkas in Jorrvaskr. A short story plays (MF, and MM for a man: Farkas is a man).
2. Stage 20, at night (20:00 to 04:00): "You said you'd show me something." He leads the player down to the
   Underforge. At the end of that story he turns ("Then Farkas turns into a werewolf", turn back after the story).
3. Stage 30: "The quiet wolf" starts with a spell, **Call the wolf**, not Talk: a werewolf can't hold a
   conversation. Its werewolf version plays while he is one; its human versions play if he didn't turn (cured). A
   man has no werewolf scene, so the start's second story, `farkas-watch` (the player alone), plays. Then the quest
   completes and he turns back.

How the turn works in game (researched from the vanilla Papyrus sources, CommonLibSSE-NG and OStim Standalone):

- Vanilla makes Farkas turn with a race change on the same actor, not a new actor. In Proving Honor (`C01QuestScript`),
  `ObserverDoTransform` saves his race, makes him invulnerable and casts `WerewolfChangeFX`; its effect script
  (`WerewolfTransformVisual`) equips `WolfSkinFXArmor`, plays `IdleWerewolfTransformation` (with the
  `NPCWerewolfTransformation` sound) and on the animation event `SetRace` calls `SetRace(WerewolfBeastRace)`
  (Skyrim.esm `0x000CDD84`). Same reference, same id, flags and portraits; his name stays.
- Turning back is scripted, not timed: `ObserverTurnBack` sets the saved race back, removes the skin armor, gives back
  stored items, re-applies his outfit and weapon. In vanilla his dropped weapon stays on the floor.
- The DLL does the same natively: cast the transformation effect (or play the idle) and `RE::Actor::SwitchRace(race,
  false)` on the main thread (`SKSE::GetTaskInterface()->AddTask`), listen for `TESSwitchRaceCompleteEvent`, keep
  `DoReset3D` as a fallback for a model that doesn't update. `SwitchRace` changes the base NPC (fine: Farkas is unique),
  and the change is saved, so turning back must also run after a load if the save was made mid-scene.
- OStim picks the actor type at scene start from the "actor properties" perk conditions, evaluated live, not cached.
  OCreatures keys its werewolf type on the race, so a turned Farkas should count as `werewolf` and the werewolf
  version plays. To check in xEdit: whether OStim's own `npc` perk also matches WerewolfBeastRace, and which perk level
  wins.
- Gating: Farkas has beast blood from the start until Purity cures him (`CompanionsHousekeepingScript.FarkasHasBeastBlood`
  goes false); never turn him then. Don't turn him while Proving Honor runs (it saves and restores his race itself),
  in The Silver Hand's Underforge scene, during Glory of the Dead, or while he is in another quest's scene alias. The
  quest gates on Proving Honor being done and his beast blood.

As built (`dll/src/Transform.cpp`, `docs/api.md` section 7, "Transform"):

- The model: `onEnd.transform: { npc, into: "werewolf", back: true, requires: { quests, globals, property } }` and
  `onEnd.turnBack: "<npc>"`; `when.form: "human" | "werewolf"` on a start (`GetIsRace WerewolfBeastRace == 0 / 1`).
  The Studio says it in plain words: "Then Farkas turns into a werewolf", "Turn back after the story", "Then Farkas
  turns back", "Only in human form". The quest preview changes the actor's type, so the next start's werewolf version
  is picked; the checker warns about a form condition nothing can meet (no transform of that actor).
- The generic **requires**: a quest's stage (`"Skyrim.esm|06E803": ">=200"`, Proving Honor done), a global, and a
  script property read through the Papyrus VM (`{ quest: "Skyrim.esm|04B2D9", script:
  "CompanionsHousekeepingScript", name: "FarkasHasBeastBlood", value: true }`). The property is a script default on
  `C00` (not in its VMAD), so only the running VM knows it: plugin conditions can't read it, the DLL can. In the
  preview it is a value under "The game"; unset, it fails.
- The DLL refuses (a notice, "Farkas doesn't turn now.") when he is dead, in combat, in another quest's scene
  (`GetCurrentScene`) or a requirement fails; waits until he is out of the story's OStim scene; stores his race and
  unequips his armor and weapons (kept); casts `WerewolfChangeFX` (else plays `IdleWerewolfTransformation`), then
  `SwitchRace(WerewolfBeastRace, false)` on the main thread, waiting for `TESSwitchRaceCompleteEvent` with `DoReset3D`
  after 3 seconds as a fallback. Turning back: the stored race, the transition skin removed, his default outfit and
  his gear back on. The record `TRNS` in the co-save keeps the original race and whether he turns back after the
  story; a load with him mid-story turns him back. No plugin record is needed: forms are found with
  `LookupByEditorID` (Skyrim.esm ids as the fallback).
- Known vanilla bugs to watch for in testing: a freeze at the transform with appearance mods, getting stuck crouched,
  a werewolf body with a human voice until a cell change (a 3D reload fixes it).

## Every example is a test

- `TEST.md` in each example (done): how to reach it in game and what to check (journal, objective marker, which
  version plays, what it reveals).
- `node tools/test-examples.js` (done) walks each example's quests through the Studio's quest preview (`preview_quest`) and asserts the
  version that plays and the end effects. It runs on any machine.
- In-game runs later: the skyrim-devtools playtest agent follows the same `TEST.md` steps.
