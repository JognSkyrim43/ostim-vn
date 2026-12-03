# Script text: script packs as plain text

A script pack can be turned into plain text with markers and back. Use it to rewrite a story with an AI chat, or to
translate it: export, paste the text into the chat with an instruction, paste the answer back, import. The importer
checks the text and refuses it with a list of errors when the structure is broken.

- In the Studio: **Export text** / **Import text** in the top bar (a window with the text to copy or paste).
- On the command line: `node tools/script-text.js export <pack dir> [--lang ru] [--source en] [--script id,id] [--out f.txt]`
  and `node tools/script-text.js import <pack dir> f.txt [--lang ru] [--file new.json] [--dry]` (writes each script back
  into the file that holds it; new scripts go to `--file`, default the pack's first file).
- Code: `view/dev/studio/js/script-text.js` (`ScriptText.toText` / `ScriptText.fromText`), shared by both.

## The format

```
# OStim VN script text v1 | language: en
== script oare-evening-walk
@title An evening walk
@trigger ["manual","quest"]
@start hands
@cast {"companion":{}}

-- beat hands
@scene OARE_StandingHandHolding
@fallback OStim2PStandingHandHoldingLowMF
companion: The road can wait a little, can't it?
player (happy): It has waited this long.
@next both

-- beat both
@prompt What now?
* Lean in -> kiss {"sets":{"oare.walk.kiss":"+1"}}
* Stay like this -> stay
```

| Marker | Means |
|---|---|
| `== script <id>` | a script starts |
| `-- beat <id>` | a beat starts (in the script's order) |
| `speaker (emotion): text` | a line. The speaker is a cast role, `player`, `partner`, `partner2`…, or `narrator`; `(emotion)` is optional |
| `* text -> beat {json}` | a choice and the beat it goes to; the JSON (sets, ...) is optional |
| `@prompt text` | the question over the choices |
| `@next beat` / `@end` | where the beat goes after its lines (a beat has exactly one of `@next`, choices or `@end`) |
| `@title text` | the script's title |
| `@<field> value` | any other field, as JSON or a bare word: `@scene`, `@fallback`, `@speed`, `@cast`, `@setup`, ... |
| `@line {json}` | extra fields of the line above it (rare) |
| `# ...` | a comment, ignored. In a translation export `# en: ...` shows the text to translate from |

Inside a text, a newline is written `\n` and a backslash `\\`; import turns them back. `@scene`, `@fallback`, `@start`,
`@pairing`, `@versionOf` and `@trigger` are words (a scene id stays a string even when it looks like a number or
`true`); write them as JSON (`["a", "b"]`, `"..."`) only for a list. The other `@fields` are JSON. A version
(`docs/versions.md`) exports as its own `== script` with `@versionOf` and `@pairing`.

## Languages

The text holds one language (the header names it). Export English to rewrite; export another language to translate:
each text then shows its English source as a `# en:` comment, and an empty text stays as it was on import.

**English** (the story): the text is the whole structure. A removed beat or `@field` is removed (removing `@scene`,
`@cast`, `@requires`, `@setup` and the like is a warning in the report). Lines are matched to the other languages by
position; when a beat's number of lines changes, the other languages of that beat's lines can't be matched and are
dropped (the report says so); translate them again afterwards.

**Another language** (a translation): only that language's words change; English and every other language are kept.
The structure must match the scripts exactly: the same scripts, beats, `@fields` and values, number of lines, speakers,
emotions, choices and targets. Any difference is an error and nothing is applied: import English to change the story.
An empty text keeps what was there.

## Prompt for an AI

> Rewrite the dialogue in this OStim VN script text. Keep every line that starts with `==`, `--`, `@` or `*` in
> the same shape, keep the beat ids and the `-> beat` targets, keep `speaker:` at the start of each line. You may
> change the words, add or remove dialogue lines, and change the choice texts.
