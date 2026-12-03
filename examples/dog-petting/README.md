# Example: petting a dog

A short, warm story: the player meets a dog on the road and pets it. Choices (ears, a treat, a belly rub), emotions
on the player's lines, a second meeting that remembers the first, and Meeko's own story. Look at a dog and press
**Pet** (the activate key): the story that fits starts.

```
dog-petting/
  OStimVN/scripts/dog-petting/
    pack.json
    dog.json
  OSVEx_DogPetting.esp                 "Pet" on dogs (ESL; masters: Skyrim, Update, Dawnguard, OCreaturesReforged)
  SEQ/OSVEx_DogPetting.seq             starts the quest that gives the player the perk
  Scripts/*.pex, Scripts/Source/*.psc  the effect script (picks and starts the story) and the quest script
```

The stories also work without the plugin, from the console (below). The plugin is what lets a player find them.

## The plugin: "Pet" on dogs

Built with houseCARL (`create`, the ESL flag, `write_seq`), the same way as the Jenassa showcase. Records:

| FormID | Editor id | What |
|---|---|---|
| `000800` | `OSVEx_DogPetEffect` | Magic effect (script archetype, fire and forget, target actor, hidden), script `OSVEx_DogPetEffect` |
| `000801` | `OSVEx_DogPetSpell` | Spell "Pet" with that effect, no cost |
| `000802` | `OSVEx_DogPetPerk` | Hidden perk: an Activate entry, label "Pet", Run Immediately + Replace Default, casts `OSVEx_DogPetSpell` on the dog |
| `000803` | `OSVEx_DogPetQuest` | Start Game Enabled, Run Once; script `OSVEx_DogPetQuest` gives the player the perk (it stays in the save) |

The Activate entry's conditions (tab 1, the activated actor): any of OCreatures Reforged's dog races (the keyword
`OCrCanineRace` or the vanilla and Dawnguard dog and husky races from its `OCrCanineRaceCondition`; wolves left out),
not dead, not in combat, not the player's teammate. A hired dog (a follower Meeko) keeps its Talk; "Pet" shows on
every other dog.

`OSVEx_DogPetEffect` tries `dogpet-meeko`, `dogpet-again` and `dogpet-meet` in that order with `OStimVN.CheckScript`
and starts the first that can play (`StartScriptWith`). When none fits the pair (`sexes`), it plays the solo story
`dogpet-alone`; otherwise it shows the reason as a notification and logs it.

Activate entries take two condition tabs (`PerkConditionTabCount` 2: the perk owner, the target); with 3 the entry
never shows.

**Needs** OStim Standalone, OStim VN and OCreatures Reforged (its canine scenes and the `canine` actor type). The solo story `dogpet-alone` needs only base OStim.

## The stories

| Story id | Title | Who | Scene |
|---|---|---|---|
| `dogpet-meet` | A good dog | a woman and a male dog; version `dogpet-meet-m`: a man and a female dog | `OCrCanineIdleFM` / `OCrCanineIdleFwM` |
| `dogpet-again` | An old friend | the same pairs (version `dogpet-again-m`), after the first meeting | the same |
| `dogpet-meeko` | Meeko | a woman and Meeko | `OCrCanineIdleFM` |
| `dogpet-alone` | A dog on the road | the player alone (`"M"`, version `dogpet-alone-f`: `"F"`); the dog is only in the lines | `OStim1PStandingM` / `OStim1PStandingF` |

What it shows:

- **A creature pairing.** `[ { "sex": "F" }, { "type": "canine", "sex": "M" } ]`. OCreatures Reforged gives every
  dog and wolf race the actor type `canine` (its `actor properties/OCR_CanineRace.json`). The pairing is written
  player first; the scene puts the dog in slot 1, and the DLL seats the pairing in that order.
- **A version per player sex.** OCreatures Reforged has one idle scene per pair: `OCrCanineIdleFM` (a male dog and a
  woman) and `OCrCanineIdleFwM` (a female dog and a man). Both play the same calm idle: the person stands, the dog
  stands in front of them. The scene's slot sexes count for the dog too, so `dogpet-meet` is for a woman with a male
  dog and `dogpet-meet-m` for a man with a female dog. The narrator says "he" or "she" to match.
- **Any dog.** The role `dog` has no `id`, so whichever dog is in the scene plays it, and `{dog}` shows its name.
- **One character.** `dogpet-meeko` has `"cast": { "meeko": { "id": "Skyrim.esm|0D95E9" } }` (Meeko's base NPC
  record, `dunPOITundraMarshDog`, race `DogCompanionRace`). It plays only with Meeko, and Meeko has lines of his own
  ("Woof!"). `priority: 10` puts it above the others in the Play list. Meeko is male, so it needs a female player.
- **A second meeting.** `dogpet-meet` needs the flag `dogpet.met` to be 0 and sets it to 1 at its end;
  `dogpet-again` needs `dogpet.met >= 1` and adds 1. The Play list shows the right one by itself.
- **Choices with flags.** The treat sets `dogpet.treat`, "One more pat" adds to `dogpet.pats`, and Meeko's story adds
  to `dogpet.meeko`. Read them with `OSVCall flag dogpet.treat` or `OStimVN.GetFlag("dogpet.treat")`.
- **A solo stand-in.** No OCreatures scene has a man and a male dog (Meeko, most of Skyrim's dogs). `dogpet-alone`
  is a story for the player alone in a base OStim idle: the dog stays where it is and appears only in the lines.
- `setup` keeps clothes on and turns auto mode and OStim's post-scene dialogue off. Only the first beat names a scene;
  the others keep it.

## Install

Copy this folder into MO2 as a new mod (or zip it and install it) and enable it with `OSVEx_DogPetting.esp`. The
stories load when the game starts, or after **Reload stories** in the MCM. On an existing save the perk is given when
the plugin is first loaded.

## Try it in game

With the plugin: look at any dog that isn't your follower and press **Pet**. Tested in game: Meeko and a female
player, the Meeko story in `OCrCanineIdleFM`.

From the console:

1. Find a dog: Meeko waits at the shack south of Riverwood (`help "Meeko" 4` in the console lists him), or any dog in
   a town.
2. Open the console and click the dog to select it.
3. `OSVCall check dogpet-meet`: an empty result means it can play; anything else is the reason (`docs/api.md`
   section 4; `sexes` means this pair has no scene).
4. `OSVCall start dogpet-meet` (or `dogpet-meeko` with Meeko, `dogpet-again` after the first meeting).
5. With a male player and a male dog: `OSVCall start dogpet-alone` (it ignores the selected actor).

Start the first meeting again: `OSVCall flag dogpet.met 0`.

Preview in a browser: `tools\ui-serve.ps1`, then http://127.0.0.1:8777/dev/studio/ and open the pack.

## Checker

```
node tools/check-scripts.js examples/dog-petting/OStimVN/scripts/dog-petting
```

`OK (0 warning(s))`. The OCreatures scenes have no base OStim fallback: no base scene has a dog, and a person scene
is never a creature story's fallback.
