# Example: a quest made without code (Lydia's Trust)

A small quest made with the quest tools (`docs/quests.md`). It has no Creation Kit work and no Papyrus. Lydia has
been quiet on the road. Talk to her while she follows you and a short story plays. Afterwards she asks you to find
her in the evening, and a second story closes the quest.

```
quest-editor-demo/
  OStimVN/scripts/osvex-quest-demo/
    pack.json            "api": 2 (quests need OStim VN API 2)
    stories.json         the two stories, each with a man + woman and a two women version
    quests.json          the quest: stages, objectives, the two starts (made with the tools, never by hand)
  OSVEx_QuestDemo.esp    exported from quests.json (light, ESL-flagged; master: Skyrim.esm)
  SEQ/OSVEx_QuestDemo.seq
```

## The quest

| Stage | Journal | Objective (marker on Lydia) |
|---|---|---|
| 10 (first) | Lydia has been quiet on the road. Maybe she wants to talk. | Talk to Lydia while she follows you |
| 20 | Lydia asked me to find her when the sun is down. | Find Lydia in the evening |
| 30 (completes) | Lydia told me she trusts me. | |

| Start | The line shows when | Story | When the story reaches its end |
|---|---|---|---|
| `word`: "You seem quiet today." | stage 10, Lydia follows the player | `qdemo-word` | stage 20, flag `qdemo.talks` +1 |
| `evening`: "The sun is down. You wanted to talk?" | stage 20, 18:00 to 04:00, `qdemo.talks` at least 1 | `qdemo-evening` | stage 30 (completes the quest) |

Both starts are for anyone: a male player gets the man + woman version of the story, a female player the two women
version.

## How it was made

With the Studio MCP's command line (`docs/mcp.md`, "Quests"), from the repo root:

```
node tools/osv-studio.js new_quest --file new-quest.json      # pack, quest "trust", title, plugin, three stages
node tools/osv-studio.js add_start --file word.json           # npc "Lydia", say, reply, story, when, on_end
node tools/osv-studio.js add_start --file evening.json
node tools/osv-studio.js preview_quest --json '{"pack":"osvex-quest-demo","player_sex":"F","hour":20,"followers":["Lydia"],"talk":[{"quest":"trust","start":"word"},{"quest":"trust","start":"evening"}]}'
node tools/osv-studio.js export_esp pack=osvex-quest-demo
```

The same steps work in the Studio: open the pack, click **Quests**, and use the Play mode's **Quests** panel to try
it. `node tools/test-quests.js` checks that the committed plugin is the one `quests.json` makes.

## Install and play

Copy the folder into MO2's mods folder, enable it, and tick `OSVEx_QuestDemo.esp` in the right pane. It needs OStim
VN with API 2 and OStim Standalone. Start a new game or load a save, then make Lydia your follower and talk to her.
`OStimVN.log` has a `quests:` line for each step.

Not tested in game yet: the plugin is checked by the repo's tests (`docs/quests.md`, "The plugin").
