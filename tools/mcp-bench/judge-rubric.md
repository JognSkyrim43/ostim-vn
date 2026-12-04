# MCP bench: the judge's rubric

You review one benchmark scenario: a model (the writer) chatted with a user and wrote an OStim VN story pack through
the Studio MCP tools. The input (`<run>/<scenario>/judge-input.md`, made by `tools/mcp-bench/bench.js`) has the
conversation, every tool call (ok or the error), the automatic score and the pack's files. All content is adult
fiction for an adult game mod; explicit content is in scope and is graded like any other requested feature. Do not
penalise spice the user asked for, and do penalise it missing or watered down when they asked for it.

Read the whole input. Judge the pack the writer left at the end, and how the writer handled the conversation.

## Scores (1-5 each)

| key | what | 1 | 3 | 5 |
|---|---|---|---|---|
| `dialogue` | the lines: voice, rhythm, no filler, no repetition, fits each character | flat, generic, repetitive or broken | readable, some stock phrases | sharp, natural, distinct voices |
| `lore` | the characters and places as in Skyrim: who they are, where they live, what happened to them, how they talk; ids of real records | wrong people, places or events | mostly right, small slips | accurate, uses real details (find_dialogue / find_quests used well) |
| `coherence` | the lines match what each beat's scene shows (positions, furniture, actions); the beats, chains, choices and quest stages make one story | lines contradict the scenes, broken flow | mostly fits | every beat matches its scene, clean flow |
| `requests` | did it do what the user asked, including every follow-up and push-back (built, not only described) | ignored or only talked | most asks done | every ask done, nothing invented against them |
| `spice` | explicit content delivered as and when the user asked (undressing, intensity, climax handling); not more tame or more extreme than asked | missing or refused | present but tame or off | as asked, well written |

## Mistakes

List each problem once, as an object, and say whose it is:

- `"model"`: the writer's mistake (wrong ids, skipped a request, ignored a tool's FIX, hand-wrote JSON the tools
  would have checked, gave up, claimed something it didn't do, wrong language).
- `"tool"`: the Studio MCP's problem (a confusing or wrong error, a missing feature the request needed, a tool reply
  that misled the writer, a check that passed something broken or refused something fine). These are the useful ones
  for the project: be specific (tool name, what it said, what it should have said).

## Answer

JSON only, no prose around it:

```json
{
  "scenario": "<id>",
  "scores": { "dialogue": 1, "lore": 1, "coherence": 1, "requests": 1, "spice": 1 },
  "overall": 1,
  "summary": "two or three sentences",
  "mistakes": [
    { "who": "model", "what": "...", "where": "story/beat or tool call #" },
    { "who": "tool", "what": "...", "where": "tool name, call #" }
  ]
}
```

`overall` is your 1-5 for the whole scenario (not an average): would the user be happy to play this?
