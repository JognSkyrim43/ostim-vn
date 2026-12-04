# Examples: plan

Status: agreed, not built yet. It starts once the quest editor has actors, creature pairings and Interact starts.

Every example is a playable mod, teaches something the others don't, and doubles as a test case. All of them are made
entirely in the Studio, except the ones in "For modders" that show hand-written Papyrus. An example the Studio can't
recreate lists what is missing; that list is the Studio's to-do (parity table in `studio-onboarding-plan.md`).

## The set

| Example | Teaches and tests | Replaces (removed) |
|---|---|---|
| Tutorial: first story | the writing tutorial's result | |
| Jenassa: Coin and Company (showcase) | hiring a follower, hours, chapters, bench with a fallback, pairing versions, emotions | |
| Farkas: Blood of the Wolf (new) | creature actor, transformation, Interact start, hours | recipe-creature |
| Meeko: a good dog (rebuilt in the Studio) | Interact "Pet" with no Papyrus, flags, a version per player sex | dog-petting |
| Lydia: chapters (merged) | quest stages with gameplay in between, a story that needs a bed, Play-button stories with no plugin | lydia-courtship, lydia-not-on-the-floor, lydia-dialogue-expansion, quest-editor-demo |
| Lydia and Aela: campfire | three actors, "Aela must be near" | recipe-three-person |
| Ingrid: a follower of her own | an NPC from the mod's own plugin, a portrait pack | recipe-portrait-pack |
| An evening walk | another mod's animations, and what happens without them | |
| Recipes (tiny, one feature each) | two-person, versions, branching, flags, translation | |
| For modders | starting a story from your own Papyrus | recipe-quest-start (kept, re-filed) |

## Farkas: Blood of the Wolf

1. Stage 10, meet: talk to Farkas in Jorrvaskr. A short story plays (MF and FF versions).
2. Stage 20, at night (20:00 to 04:00): "You said you'd show me something." He leads the player down to the
   Underforge. At the end of that story he turns.
3. Stage 30: the werewolf story ("The quiet wolf", from recipe-creature) starts with an Interact ("Approach"), not
   Talk: a werewolf can't hold a conversation. Then the quest completes.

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
- Known vanilla bugs to watch for in testing: a freeze at the transform with appearance mods, getting stuck crouched,
  a werewolf body with a human voice until a cell change (a 3D reload fixes it).

## Every example is a test

- `TEST.md` in each example: how to reach it in game and what to check (journal, objective marker, which version
  plays, what it reveals).
- An automated check walks each example's quests through the Studio's quest preview (`preview_quest`) and asserts the
  version that plays and the end effects. It runs on any machine.
- In-game runs later: the skyrim-devtools playtest agent follows the same `TEST.md` steps.
