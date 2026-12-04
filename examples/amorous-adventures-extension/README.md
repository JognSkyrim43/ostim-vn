# Aela: after the hunt (an Amorous Adventures extension)

**Requires Amorous Adventures for OStim** ([Nexus 48912](https://www.nexusmods.com/skyrimspecialedition/mods/48912)),
plugin `SexLab-AmorousAdventures.esp`. This example holds none of its files: the plugin only points at its forms.

It shows "Extend a mod" (`docs/extend-a-mod.md`): a story for Aela that starts once Amorous Adventures' own
romance with her is done, made in the Studio without editing that mod.

```
amorous-adventures-extension/
  OSVEx_AelaAA.esp                  exported by the Studio from quests.json (ESL); masters: Skyrim.esm,
                                    SexLab-AmorousAdventures.esp
  OStimVN/scripts/osvex-aela-aa/
    pack.json, quests.json, osvex-aela-aa-after-the-hunt.json
```

No SEQ file: the quest doesn't start with the game. OStimVN.dll starts it.

| Hook | In quests.json | What it does |
|---|---|---|
| Starts after their quest | `startsAfter: { "SexLab-AmorousAdventures.esp\|0376E9": ">=50" }` | When Hunting The Huntress (AA's Aela quest) reaches stage 50 (Silver Hand gone, Aela is your lover), "After the Hunt" starts at stage 10. Also checked on load, so an old save where AA's quest is already past 50 starts it too |
| Only their lovers | `when.factions: { "SexLab-AmorousAdventures.esp\|011AEC": ">=1" }` | The line shows only while Aela is in AA's lover faction (AmorAdvLoverFaction) |
| Sets their cooldown | `onEnd.globals: { "SexLab-AmorousAdventures.esp\|504853": "days+5" }` | After the story, AA's AmorousAdvAelaHungerTimer is days passed + 5, the same as AA sets after its own love scene, so its "hungry" lines wait too |

| Stage | Journal | Start | Story | Then |
|---|---|---|---|---|
| 10 | The Silver Hand is gone and Aela is my lover. She said to find her after dark. | Talk to Aela: "Still hungry, huntress?" (20:00-04:00, male player, Aela in AA's lover faction) | `osvex-aela-aa-after-the-hunt` (MF) | stage 20, AA's timer + 5 days |
| 20 | Aela and I spent the night together. The huntress keeps her word. | | | the quest completes |

The story: three beats (standing, an embrace, then a choice: she takes the lead, or you just hold her).
