# Example: a quest with creature actors (Meeko and Farkas)

A small quest made with the quest tools (`docs/quests.md`). It has no Creation Kit work and no Papyrus. Meeko the
dog wants attention: look at him and a **Pet** prompt shows in place of Talk. After his story, Farkas asks you to
find him at night in his werewolf form, and an **Approach** prompt on him plays the second story.

Creatures can't talk in Skyrim, and neither can someone in beast form, so both starts are Interact starts: a prompt
on the actor (an Activate entry of the quest's perk), not a dialogue line.

```
quest-creatures/
  OStimVN/scripts/osvex-quest-creatures/
    pack.json                  "api": 2 (quests need OStim VN API 2)
    stories.json               qcr-meeko (a woman + a male canine), qcr-farkas (a woman + a male werewolf)
    quests.json                the quest, its two actors (each with its creature type) and the two starts
  OSVEx_QuestCreatures.esp     exported from quests.json (light, ESL-flagged; master: Skyrim.esm)
  SEQ/OSVEx_QuestCreatures.seq
```

## The quest

| Stage | Journal | Objective (marker on) |
|---|---|---|
| 10 (first) | A dog called Meeko has been following me. He seems to want attention. | Pet Meeko (Meeko) |
| 20 | Farkas asked me to find him under the moon, in his other form, and not to be afraid. | Approach Farkas in his beast form (Farkas) |
| 30 (completes) | Meeko and Farkas both trust me now, each in their own way. | |

| Start | Actor | The prompt shows when | Story | When the story reaches its end |
|---|---|---|---|---|
| `pet`: **Pet** | Meeko (canine) | stage 10, a female player | `qcr-meeko` | stage 20 |
| `beast`: **Approach** | Farkas (werewolf) | stage 20, 20:00 to 04:00, a female player | `qcr-farkas` | stage 30 (completes the quest) |

With a creature, Who is the player's sex: both stories have only a woman's version, so both starts are for a female
player. The prompt on Farkas also shows when he is in his human form (the conditions can't see a beast form): the
story then has no version for him, and his refuse text shows instead ("Farkas shakes his head...").

## How it was made

With the Studio MCP's command line (`docs/mcp.md`, "Quests"), from the repo root:

```
node tools/osv-studio.js write_story --file stories.json     # the two stories, pack name and author
node tools/osv-studio.js new_quest --file quest.json         # quest "friends", plugin, three stages, objectives on Meeko and Farkas
node tools/osv-studio.js add_start --json '{"pack":"osvex-quest-creatures","quest":"friends","id":"pet","npc":"Meeko","actor_type":"canine","how":"interact","prompt":"Pet","story":"qcr-meeko","refuse":"Meeko wags his tail, but he wants to run around first.","when":{"stage":10,"pairing":"F"},"on_end":{"stage":20}}'
node tools/osv-studio.js add_start --json '{"pack":"osvex-quest-creatures","quest":"friends","id":"beast","npc":"Farkas","actor_type":"werewolf","how":"interact","prompt":"Approach","story":"qcr-farkas","refuse":"Farkas shakes his head. Not like this: find him when he has turned.","when":{"stage":20,"hour":"20-4","pairing":"F"},"on_end":{"stage":30}}'
node tools/osv-studio.js preview_quest --json '{"pack":"osvex-quest-creatures","player_sex":"F","hour":22,"talk":[{"quest":"friends","start":"pet"},{"quest":"friends","start":"beast"}]}'
node tools/osv-studio.js export_esp pack=osvex-quest-creatures
```

In the Studio: open the pack, click **Quests**. An actor's kind (Human, or a creature type) is the menu next to its
name; a creature's start is set to Interact and says why Talk to is off. `node tools/test-quests.js` checks that the
committed plugin is the one `quests.json` makes.

## Install and play

Copy the folder into MO2's mods folder, enable it, and tick `OSVEx_QuestCreatures.esp` in the right pane. It needs
OStim VN with API 2, OStim Standalone and the creature animations the stories use (`OCrCanineIdleFM` for Meeko, the
`WVLF...` werewolf scenes for Farkas). The DLL gives the player the quest's perk on load; look at Meeko for the Pet
prompt. `OStimVN.log` has a `quests:` line for each step.

Not built or tested in game yet: the DLL side of Interact starts (the perk and the magic effect event) is new and
unbuilt. The plugin is checked by the repo's tests against `examples/dog-petting`'s hand-made perk.
