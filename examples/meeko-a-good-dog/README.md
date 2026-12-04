# Meeko: a good dog

**Requires OCreatures** (the canine actor type and its dog scenes). OStim VN itself doesn't; without OCreatures only
the solo stories play.

Petting dogs, made entirely in the Studio: no Papyrus, no hand-made perk. It replaces the old dog-petting example.

```
meeko-a-good-dog/
  OSVEx_Meeko.esp                   exported by the Studio from quests.json (ESL; masters Skyrim and Dawnguard)
  SEQ/OSVEx_Meeko.seq
  OStimVN/scripts/osvex-meeko/
    pack.json, quests.json, meeko.json, dogs.json
```

The quest "A Good Dog" (stage 10: "Pet Meeko", stage 20: done) gives the player two powers while it runs:

- **Pet** (Cast a spell, at Meeko): the start has two stories and **Let the player choose**: a menu, "Which story do
  you want to play?", lists those that can play now: **A belly rub** (`meeko-belly`, a woman and Meeko) and **A game
  of fetch** (`meeko-fetch`, the player alone; version `meeko-fetch-f`). A man gets only fetch, so it plays without a
  menu. Then stage 20 and the flag `meeko.pets` + 1.
- **Pet a dog** (Cast a spell, at **any dog**): an actor of a kind (`match`): the vanilla and Dawnguard dog and husky
  races, not Meeko (he has his own), not a follower. The first story that can play: `dog-meet` (a woman and a male
  dog; version `dog-meet-m`, a man and a female dog), else `dog-alone` (the player alone). Sets `meeko.dogs` + 1.

The spell's conditions sit on its magic effect: the quest runs, the target is one of the races (OR) and not Meeko,
not a teammate, not dead, not in combat. Cast at anything else, the spell does nothing ("... doesn't react.").
OCreatures' own `OCrCanineRace` keyword would add modded dog races, but it would make OCreatures a hard master of the
plugin, so the example lists races only.

## Requirements

Besides OStim VN and its requirements:

- [OCreatures](https://www.loverslab.com/files/file/49059-ocreatures/): the canine actor type and the scenes OCrCanineIdleFM and OCrCanineIdleFwM: without it only the solo stories play

`pack.json` lists them under `requires`; the Studio shows each under Start from an example ("Needs OCreatures (not detected)") and warns when a story uses a scene of a pack it doesn't detect.

| Scene | Pack | Used by |
|---|---|---|
| `OCrCanineIdleFM` | [OCreatures](https://www.loverslab.com/files/file/49059-ocreatures/) | dog-meet, meeko-belly |
| `OCrCanineIdleFwM` | [OCreatures](https://www.loverslab.com/files/file/49059-ocreatures/) | dog-meet-m |
| `OStim1PStandingF` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | dog-alone-f, meeko-fetch-f |
| `OStim1PStandingM` | [OStim Standalone](https://www.nexusmods.com/skyrimspecialedition/mods/98163) | dog-alone, meeko-fetch |
