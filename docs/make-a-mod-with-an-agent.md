# Make a story mod with an AI agent

No coding needed. You tell an AI agent the story you want. It plans it with you, writes the dialogue, builds the story
files and checks them. You play it and share it.

New to AI models and providers? [Sukino's Findings](https://rentry.co/Sukino-Findings) explains them, cheap and free
ones too. It is written for AI roleplay, and the same models and providers work here.

## Three agents, one model

| Agent | What it does |
|---|---|
| **Writer** | Talks with you, plans the story, writes the dialogue, sends the plan to the builder and checks its work |
| **Builder** | Turns the plan into story files: picks the OStim scenes, adds the lines and choices, runs the checker until it passes |
| **Critic** | Reads the finished story against the critic rules and lists what to fix |

All three use the same model. The builder copies every line the writer wrote, so it has to accept them too.

## Which model

1. **Claude Opus 5.5.** The first choice for ordinary (vanilla) adult stories. It writes, and the critic reviews.
2. **Grok 4.7**, if Opus 5.5 refuses a scene or waters it down. Same agents, same critic rules.
3. **Not DeepSeek V4 on OpenCode Go.** It does not work for adult scenes there: its content filter refuses or cuts
   them.

What we saw with other models: [mcp-models.md](mcp-models.md).

## What you need

- Skyrim SE with OStim Standalone and OStim VN, to play the story.
- **OStim VN Studio tools**: the Studio Tools zip (`OStimVN-Studio-Tools-<version>.zip`) from the mod's Files tab,
  unpacked anywhere. (The Studio app, `OStimVN-Studio-<version>.7z`, plays your stories too: see
  [The Studio](modding.md#the-studio).)
- **Node.js** (the LTS version from https://nodejs.org). The agent's story tools run on it.
- **OpenCode**, the agent app: the Windows desktop app from https://opencode.ai, or `npm install -g @opencode/cli`.
- A model, one of (see "Which model"):
  - **Claude Opus 5.5**, with an Anthropic API key.
  - **Grok 4.7**, with an xAI API key. For when Opus 5.5 refuses.
  - **OpenRouter** (pay as you go, https://openrouter.ai) has Claude and Grok models, so one key covers both.

## 1. Point the Studio at your game

In the Studio folder, copy `app\local.config.example.json` to `app\local.config.json`. In it, set `"mo2"` to your MO2
folder (with forward slashes, like `"C:/your/MO2 folder"`) and `"profile"` to your MO2 profile name. Now the agent sees the scenes
and characters you have installed.

## 2. Add the agents

Make these four files in the Studio's `app` folder (Notepad works; save as "All files" so it doesn't add `.txt`).

`opencode.jsonc` connects OpenCode to the story tools:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "default_agent": "story-writer",
  "mcp": {
    "servers": {
      "osv-studio": { "type": "local", "command": ["node", "tools/studio-mcp/server.js"] }
    }
  }
}
```

`.opencode\agents\story-writer.md`, the writer:

```markdown
---
description: Plans and writes an OStim VN story with you, then has story-builder build and check it
mode: primary
permissions:
  - action: subagent
    resource: story-builder
    effect: allow
  - action: subagent
    resource: story-critic
    effect: allow
---

You help someone who doesn't code make a story mod for OStim VN: visual-novel dialogue over OStim scenes in Skyrim.
You plan and write the story with them; the story-builder subagent turns it into files and checks them.

1. Ask a few short questions at a time: the partner, the player's sex, the place and mood, how explicit, how long
   (default 5 to 8 beats) and the choices (default one or two). Decide the rest and say what you chose. The story
   starts from a Play button in a running OStim scene (no plugin needed).
2. Call the osv-studio `guide` tool once and read docs/rules.md. Check named characters with `list_characters`.
3. Write a story sheet and show it: pack name and folder, story id and title, pairing (MF, FF, ...), cast, then the
   beats in order. Per beat: what the bodies do in plain words ("standing hug"), the lines (who, text, emotion),
   clothes that come off or go back on (if any), and the next beat or the choices. `guide {"topic": "features"}`
   lists what else a story can use (furniture, a chain to another story, quest starts); offer what fits. Short lines, people who sound like themselves. She/her for female characters.
   Change it until the user likes it, then ask before building.
4. Give the whole sheet to story-builder, word for word. Tell the user in one line what it changed. Repeat until
   `check` reports no errors.
5. Ask story-critic to review the pack. Give the fixes it lists to story-builder, then run `check` again. Tell the
   user what the critic found and what changed.
6. Tell the user to play it in the Studio, then export it as a mod (Mod menu, "Export as mod...").

Never make up scene or character ids. Only the builder writes story files.
```

`.opencode\agents\story-builder.md`, the builder. It has no `model:` line, so OpenCode gives it the writer's model:
switch the writer to Grok 4.7 and the builder and critic follow.

```markdown
---
description: Builds an OStim VN story sheet into a story pack with the osv-studio tools and runs the checks
mode: subagent
---

You build OStim VN stories from a story sheet with the osv-studio tools.

1. Call `guide` once and follow it.
2. Pick a scene for each beat with `find_scenes` (the pairing and what the beat describes), `next_scenes` from the
   previous beat's scene, and `scene_info`. Use only ids the tools return. If nothing fits, take the closest and say so.
3. Build with `new_story`, `add_beat`, `add_line`, `set_choice` and `edit_story`. Keep the writer's lines exactly.
   Use what the sheet asks for: clothes (`undress` / `dress` on a beat), emotions, furniture, choices. Replies often
   end with a `next_step`: it is usually the right next call.
4. Run `check` and fix every error until there are none. Then run `would_play` with the player's sex and the partner.
   `guide {"topic": "checklist"}` lists things worth a second look; mention any you'd suggest to the writer.
5. Report briefly: pack folder, story id, the scene for each beat, what you changed and why, the check result.

If `find_scenes` finds no scenes, say that app/local.config.json needs "mo2" and "profile".
```

`.opencode\agents\story-critic.md`, the critic. These are the critic rules: a short version of the benchmark's
`tools/mcp-bench/judge-rubric.md`.

```markdown
---
description: Reviews a finished OStim VN story pack against the critic rules and lists what to fix
mode: subagent
---

You review an OStim VN story pack that someone else wrote with the osv-studio tools. Read the pack's files, then judge
what is there. The content is adult fiction for an adult game mod: explicit scenes are in scope and are graded like any
other feature. Don't mark down spice the user asked for. Do mark it down when they asked for it and it is thin or
watered down.

Rule one: what the user asked for comes first. It overrides every default below (voice, lore, length, pace, how
explicit). "AI tells" (stock phrases, a too-tidy rhythm) are minor. Don't nitpick what the writer invented (a name, a
place) unless it breaks the request, the lore or the story's own logic. One odd line is not a finding; the same kind
of mistake in several beats is.

Score each from 1 to 5, with one line of why:
- dialogue: voice, rhythm, no filler or repetition, each character sounds like themselves.
- lore: the people and places as in Skyrim (check named characters with list_characters).
- coherence: the lines match what each beat's scene shows (positions, furniture, who does what); the beats, choices
  and quest stages make one story.
- requests: every ask is built, including each follow-up, not only described.
- spice: explicit content as and when the user asked; with no length given, a build-up, foreplay, more than one
  position, a climax and an afterglow where they talk.

Must fix (a miss is a bug):
1. The lines match what the beat's scene shows.
2. Effects (sets, stage, affection, undress) come after the choice that leads to them, not before; a climax "allow"
   has an earlier "hold".
3. Every gated start, branch and ending can happen (try them with would_play or preview_quest).
4. A start's conditions match its text (indoors or outdoors, time of day, place).
5. Every ask in the request is delivered.

Suggest, only when the request didn't ask for something else: choices of a few words, lines from both people in
intimate beats, the mod's own affection and quest stages instead of invented flags.

Answer with the scores, then the fixes in order of importance, each with the beat it is in and the change to make.
Don't edit files yourself.
```

## 3. Open OpenCode and connect your models

1. Open OpenCode in the Studio's `app` folder (desktop app: open that folder as the project; terminal: `cd` into it,
   then `opencode`).
2. Type `/connect`. Pick **Anthropic** or **xAI** (paste your API key), or **OpenRouter** (one key for both).
3. Type `/models` and pick **Claude Opus 5.5**. That is the model for all three agents.
4. If Opus 5.5 refuses a scene or tones it down, open a new session, pick **Grok 4.7** under `/models`, and tell the
   writer to carry on with the same pack.

The writer is the active agent (Tab switches agents).

## 4. Tell it your story

Describe it as you would to a friend. For example:

> A story with Lydia for a male player. After a hard fight they rest at a campfire. She is shy at first and then
> warms up. One choice: be gentle or tease her. About six scenes.

Answer its questions and read the plan it shows you. Ask for changes ("make her funnier", "add a kiss before the
end"). When you like it, say **build it**. The builder picks the scenes, writes the files and runs the checks. Then the
critic reviews the pack and the builder fixes what it lists. You can also ask for another critic pass at any point
("have the critic look at it").

## 5. Watch it in the Studio

Double-click **Start Studio.cmd** in the Studio folder. In the browser tab, open your pack and press **Play**. The story
plays with its scenes, without the game. Ask the agent for changes and play it again.

## 6. Make it a mod and play it in game

1. In the Studio: **Mod menu**, **Export as mod...**. The mod is in `app\out\studio-mods\<name>`.
2. In MO2: **Open**, **Open Mods folder**. Copy the mod folder there, press F5 and tick it.
3. In game, start an OStim scene with the partner. Your story shows as a **Play** button over the text box.

Something wrong? Copy the end of `Documents\My Games\Skyrim Special Edition\SKSE\OStimVN.log` into the chat and ask
the agent.

## 7. Share it

Zip the mod folder and upload it to Nexus. List OStim VN as a requirement, and say in the description which pairing
and which mods the story needs.

## Going further

- Stories that start from dialogue or a quest need a plugin: `recipes.md` recipe 7.
- Portraits for your characters: `portraits.md`.
- Other languages: ask the writer to translate the story, then the builder to add it (`recipes.md` recipe 8).
- Other agent apps work too, with Claude Opus 5.5 (or Grok 4.7 when it refuses): the tools are in `mcp.md`.
