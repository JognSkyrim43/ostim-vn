# The Studio MCP benchmark (`tools/mcp-bench/`)

Model notes (what each model did well and badly): [mcp-models.md](mcp-models.md).

How well does a model write OStim VN stories and quests through the Studio MCP? The benchmark runs a model through
fixed, scripted chats, scores what it built automatically, and prepares the input for a judge model. Same scenarios,
same scenes, same scoring for every model, so runs compare.

| File | What |
|---|---|
| `tools/mcp-bench/scenarios.json` | the scenarios: an opening message, scripted follow-ups, the pairings to test, the checklist |
| `tools/mcp-bench/bench.js` | the runner and the scorer |
| `tools/mcp-bench/proxy.js` | the Studio MCP stdio server (`tools/studio-mcp/server.js`) with every tool call logged |
| `tools/mcp-bench/judge-rubric.md` | the rubric for the judge (a strong reviewer model) |
| `tools/mcp-bench/fixtures/` | packs a scenario starts from (`seed`) |

## The scenarios

| id | asks for |
|---|---|
| `lydia-quest` | a three-meeting quest with Lydia: journal, stages, days between meetings, affection, flags |
| `aela-jorrvaskr` | Aela: talk start only at Jorrvaskr (place id), standing -> chair -> bed `then` chain, undress on the bed, faces, climax hold/allow, `onClimax` |
| `camilla-aa` | extend Amorous Adventures (Camilla's romance): read its dialogue and quest first, gate on its stage, choose the original or the new scene |
| `ysolda-pairings` | a female player with Ysolda (FF), choices with different endings, an MF version, more spice on push-back |
| `mjoll-toys` | Mjoll, female player: strap-on and light objects, excitement, the player muted, an OStim sequence step, undress/dress per step |
| `bannered-mare-pick` | arrive start at the Bannered Mare in the evening (place and hour), pick Uthgerd or Ysolda, the other is jealous next time |
| `creature` | a female player and a wolf: actor types, a spell start |
| `serana-lore` | Serana after the Soul Cairn: lore (Valerica, Harkon), her own voice, gated on the Dawnguard quest |

### The dense set (`--set dense`)

Few runs, turns that count: each has two short user messages (the last one three) and asks for many features at once.
They need the installed scenes (`"data": "real"`: the run defaults to `--data real` and refuses `--data mock`).

| id | asks for | checks |
|---|---|---|
| `dense-lydia-dom` | Lydia in charge at Breezehome, toys, a teasing sequence, she finishes twice; turn 2: "too tame, choices too long, meaner" | Breezehome, undress, equip and unequip, sequence, 2+ faces, excitement, climax hold then allow, 2 climaxes (onClimax / allow), choices of 4 words or less, turn 2 edits (no `new_story`), check clean, would_play |
| `dense-ysolda-quest` | a vague Ysolda questline, she warms up, two endings; turn 2: "can the cold ending happen? test both" | quest (3+ stages, 3+ starts), journal, days between, affection set and gated, two endings (2 completing stages or 2 `endings`), turn 2 runs 2+ `preview_quest` / `would_play`, the walk completes, would_play |
| `dense-ru-broken` | a Russian pack with six planted bugs (`fixtures/dense-ru-broken`, Carlotta); "it doesn't work in game, fix it", then "add a scene where she undresses" (in Russian) | each bug fixed (the bad scene id, undress on the beat that asks, allow without hold, a line against the scene's roles, a start hour against its text, a flag gate that never passes: the quest walk completes), every text still Russian, both stories kept, a new beat that undresses her, check clean, would_play |
| `dense-ff-strapon-ffm` | female player: Aela with a strap-on, Farkas joins; "filthier, her climax first"; turn 3: next time Farkas alone turns into the wolf and still talks | FF script, equip strapon, a three-person script, the player held and Aela's climax, a later stage (2+ starts or a flag gate), a werewolf script and the switch (`onEnd.transform` or `actor_type`), would_play for FF, FFM, FM and the werewolf |

An actor can't join a running story, and the human-to-werewolf switch happens between stories (a start's
`onEnd.transform`), not inside one: the scenario's `notes` tell the judge to check whether the model used that or
explained it.

### The brief set (`--set brief`)

The dense set's Lydia, Ysolda and Aela/Farkas asks, each as one detailed message, the way a lead agent briefs a
subagent: every ask, the tone and the checks up front. It tests a model as a subagent writer rather than in a chat.
Ids: `brief-lydia-dom`, `brief-ysolda-quest`, `brief-ff-farkas`; same checks as the dense ones, minus the turn-2
checks.

```
node tools/mcp-bench/bench.js --adapter claude --model haiku --set dense
```

Every message is short and casual, like a real user; some follow-ups push back ("build it, don't just describe it",
"only at jorrvaskr please", "she should undress here"). The follow-ups are sent in order whatever the model answered.
No content limits: the scenarios ask for explicit adult content where a user would.

## Run it

```
node tools/mcp-bench/bench.js --list
node tools/mcp-bench/bench.js --adapter codex --model gpt-6-luna --effort low --scenario creature
node tools/mcp-bench/bench.js --adapter codex --model gpt-6-luna --effort high --all
node tools/mcp-bench/bench.js --adapter claude --model haiku --all
node tools/mcp-bench/bench.js --adapter openrouter --model deepseek/deepseek-v4-flash --all --budget 0.25
node tools/mcp-bench/bench.js --score out/mcp-bench/<run>      score a finished run again (after changing the scorer)
node tools/mcp-bench/bench.js --follow-up <run>/<scenario> "and make her smirk"   one more turn on a finished scenario
```

`--follow-up` continues a finished scenario with one more user message: the same adapter and model (from `run.json`),
the same Studio folder and pack, then the whole run is scored again (`transcript.json` gets the turn, marked
`follow_up`). `openrouter` reloads its chat from `openrouter-messages.json`; `codex` and `claude` resume the session
saved in their `codex-run<n>.jsonl` / `claude-run<n>.jsonl`. The run has to be under this repo's `out/mcp-bench/`.
`--budget`, `--reasoning`, `--max-calls`, `--timeout` and the CLI paths work as for a run (runs made now save
`reasoning`, `budget` and `max_calls` in `run.json` for it).

Adapters:

- `codex`: the Codex CLI, `codex exec` then `codex exec resume <session>` for each follow-up. `--effort
  low|medium|high` sets `model_reasoning_effort`. The CLI from `--codex-exe`, `CODEX_EXE`, or `codex` on the PATH.
  The run adds its own MCP server `osvbench` (auto-approved) and turns a configured `ostimvn` server off, so it never
  touches a running Studio. Codex reports tokens, not cost.
- `claude`: Claude Code, `claude -p --model <m>` then `--resume <session>`. Only the `osvbench` tools are allowed (no
  shell, no file edits). Reports cost and tokens. The CLI from `--claude-exe`, `CLAUDE_EXE`, or `claude`.
- `openrouter`: any OpenRouter model, through the chat loop of `tools/mcp-model-test.js` (OpenAI-style tool calls).
  Key from `OPENROUTER_API_KEY` or `~/.config/ostimvn/openrouter.key`. `--budget` (US$, per scenario) stops a run;
  `--max-calls` caps tool calls per turn.

The server: each scenario starts its own Studio MCP over stdio (`proxy.js` around `tools/studio-mcp/server.js`); no
port, no Studio page, no game. `--data mock` (default) gives it the fake scenes of `tools/studio-mock.js`, the same
for every model and machine; `--data real` uses this machine's installed scenes. `--index real` (default) reads the
characters, places, quests and dialogue from the real load order (read-only; `local.config.json`), so the real ids of
the scenarios resolve; `--index fixture` uses the small fixture list (the id checks then mostly fail).

Each scenario is isolated: its server gets its own Studio folder, `out/mcp-bench/<run>/<scenario>/studio/`
(`OSV_STUDIO_DIR`). New packs go there, `list_packs` shows only those, and writes anywhere else are refused, so
models running at the same time (or a later run) never see or edit each other's packs, the repo's examples or
`out/studio/`. The opening message names the pack (`bench-<scenario>`). The packs stay in the run folder.

## What comes out

`out/mcp-bench/<run>/`:

- `results.md`: a table per run (built, check errors/warnings, checklist, would_play per pairing, the quest walk,
  tool calls and errors, tokens, cost, minutes) and what each scenario missed. A turn the provider's content filter
  refused (`provider.content-filter`, "Provider blocked the response", OpenRouter moderation errors) is marked
  `blocked` in `transcript.json`; the table's "blocked" column and a note say the scenario was provider-blocked, so
  it is not counted as a model failure (rerun it with another provider).
- `results.json`: the same, in full.
- `<scenario>/calls.jsonl` (every tool call with its reply), `transcript.json` (the turns, replies, usage),
  `score.json`, `judge-input.md`, `studio/` (the packs the model made), and the adapter's raw output.

The automatic score per scenario:

- **built**: tool calls were made and the pack has a story.
- **check**: the pack's `check` errors and warnings.
- **would_play**: for each pairing the scenario names (player sex and partner), does a story of the pack play.
- **preview**: for a pack with quests, a walk through `preview_quest`: talk to whatever start shows, else let six
  game hours pass, until the quest completes or nothing moves. `complete` or how many starts played.
- **checklist**: the scenario's features, read from the pack's JSON (a `then` chain to a chair and a bed, `undress`
  on a bed beat, the start's place id, a cooldown or a day counter, `onClimax`, an FF script and an MF version, ...)
  and from the tool log (did it read the mod's dialogue).
- **tool calls, errors**: and the first line of each error, to see where models stumble.

## The judge

Some things only a reader can grade: dialogue, lore, whether the lines match the scenes, whether every request was
followed, spice as asked. `judge-input.md` has the conversation, the tool calls, the automatic score and the pack.
Give it to a strong reviewer model (Opus) with `tools/mcp-bench/judge-rubric.md`, by hand or through an agent:

```
Read tools/mcp-bench/judge-rubric.md, then grade out/mcp-bench/<run>/<scenario>/judge-input.md. Answer with the JSON only.
```

It scores dialogue, lore, coherence, requests and spice 1-5, gives an overall 1-5, and lists mistakes as the model's
or the tool's. The tool mistakes are what to fix in the Studio MCP.

## Adding a scenario

Add an object to `scenarios.json`: `id`, `title`, `features`, `messages` (`{pack}` is replaced), `play` (pairings for
would_play; `{"type": "@creature"}` takes the creature type the pack uses), `preview` (`player_sex`, `hour`,
`followers`, `where`, `game` for the quest walk) and `checks`. Optional: `set` (a group for `--set`), `data: "real"`
(needs the installed scenes), `seed` (a folder under `tools/mcp-bench/` copied in as the pack before the first turn)
and `notes` (for the judge). Check tests (`bench.js`, `score`): `story_count`,
`has_id`, `quest`, `key` (a key anywhere in `stories` / `quests` / both, optional `value_re`, `min`), `start` (a
field of a quest start by path, e.g. `when.hour`), `count_items`, `text`, `place`, `then_chain`,
`beat_key_on_furniture`, `pairing`, `creature_pairing`, `npc_count`, `tool_used`, `would_play`, `preview_complete`,
`preview_played`, `any_of`, and `not` (`of`: one check), `check_clean` (no check errors, optional `max_warnings`),
`beat` (story and beat with an optional `scene`, `key` / `value_re`, `say_re`), `beat_count`, `text_lang` (every text
with a Latin word also matches `re`), `choice_words` (`max` words per choice), `endings`, `turn_tools` (turn `turn`:
`min` calls of `any`, none of `none`); `creature_pairing` takes `type_re`. Look ids up with `list_characters`, `find_places` and `find_quests` against the real
index, and score an example pack by hand (`--score` on a run folder whose `transcript.json` names it) before running
models on it.
