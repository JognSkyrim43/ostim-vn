# Studio onboarding: plan

The design record for the Studio's home page, its first-launch choice, the guided tutorial, and AI (MCP) actions
that show up live in the Studio. Status: **built** (sections 1 to 5). Section 6, **Next**, is not built yet.

## Where the UX went wrong

When the Studio opened, you landed in the Build view with a pack dropdown that opened the built-in pack. Nothing said
what a "pack" is, how a mod is made up, or where to start. The terms were developer words: pack, script, beat,
version, trigger.

The fix is one simple picture used everywhere:

**Mod** → holds **Quests** and **Stories** → a story is made of **Scenes** (an animation, the lines spoken in it, and
any choices)

"Pack" is "mod" in the interface, and "beat" is "scene step". The files and the JSON keys keep their names.

## 1. The top bar: a mod and three steps

```
 ⌂ Home   Mod  Lydia's Evening ▾   ( 1 Quests › 2 Stories › 3 Play )   Language   status   Undo Redo   AI  Guide  Save
```

- **⌂ Home** goes back to the home page. **Mod ▾** shows the open mod's name; its menu holds the mod's actions: Mod
  settings, Import text, Export text, Export as mod, Copy to my mods (for a read-only mod), New mod, Open another mod.
  There is no pack dropdown.
- **1 Quests › 2 Stories › 3 Play** is the order a mod is made in: a quest gives the player a line to pick when
  talking to someone, that line plays a story, and Play tries it as in game. The tutorial follows the same order.
  "Write" is called **Stories**.
- With no mod open (the home page), the steps, the Mod menu and Save are hidden.
- The built-in "OStim VN" pack, the dev tests and the examples are never opened by default. A launch opens the home
  page; the last mod you worked on is reopened only when it is one of your own mods. A developer sees the other packs
  on the home page with `?dev=1`.

## 2. Home page (every launch)

```
┌──────────────────────────────────────────────────────────────┐
│  ⌂ Home                                           AI   Guide │
│                                                              │
│   Make a mod                                                 │
│   [ + Create a mod ]   [ Start from an example… ]            │
│                                                              │
│   Your mods                                                  │
│   ▸ Lydia's Evening      2 stories · 1 quest   edited 2h ago │
│   ▸ Campfire Tales       1 story               edited 3d ago │
│                                                              │
│   How a mod works:  Mod → Quests → Stories → Scenes          │
│                                                              │
│   ● 1,204 scenes found · 3D previews ready    Rescan         │
│   ● AI assistant connected (OpenCode)         AI panel       │
└──────────────────────────────────────────────────────────────┘
```

- **Create a mod** asks for a name only. The folder, the author (the last one used) and the ID prefix are filled in
  and can be changed later in Mod settings. Then it asks what to start with: *a story*, *a quest with a story* (a
  quest whose start plays a new story), or *empty* (opens at step 1, Quests).
- **Start from an example** opens a window with the examples grouped by their `pack.json` `category` (Showcase,
  Tutorials, Recipes, Examples), each with its one-line `summary`, sorted by `order`. **Copy to my mods** makes an
  editable copy (`POST /api/studio/copy`); the example stays as it is. The built-in pack and the dev tests are not
  offered.
- Opening a mod goes to Quests when it has quests or nothing yet, and to Stories when it has only stories.
- The scene-scan status and the AI connection status are always visible.

## 3. First launch: choose how you'll work

Asked once: on the app's setup page after the scan (`studio-app/ui/setup.html`), or on the home page when the
Studio has no choice stored yet:

> **How do you want to make your mod?**
> **With an AI assistant**: your AI app writes the stories and quests, you watch them appear here, play-test and fix
> by hand.
> **By hand**: you build everything in the editor, step by step.
> *Skip, just open the Studio*

The choice is kept in the app's settings (`/api/app/prefs`, "How you work" in Settings), with the browser's
`localStorage` as the fallback (`js/prefs.js`). **Guide** in the top bar starts either tutorial again.

## 4. The tutorial

`view/dev/studio/js/guide/tour.js` is the engine; the steps are data: `guide/steps-hand.js` and `guide/steps-ai.js`.

- A coach mark rings the real control, with a card: "Step 3 of 9", the title, what to do, and **Skip step**,
  **Resume later**, **Exit tutorial**. "Show me" appears only when the control is not on screen and the step lives
  somewhere else (it opens the step). A step that is done already has a real **Next**.
- The card never covers its target, the fields the step asks you to fill, what you are typing in, an open window or
  menu, or the top bar: it moves beside them, and with no room it shrinks to a small pill in a corner (click it to
  open the card again). **Escape** shrinks it too, after any open window or menu has taken its Escape.
- The page never scrolls: a target far down is brought into view by scrolling the panel it is in, so the top bar
  (Save, the steps, Guide) is always there.
- Each step finishes when the thing is really there and works, however it was made (by hand, by the AI, by an
  import): text in the mod's main language (pack.json `language`, English when unset; a string, or that entry of a
  `{ lang: text }` value), a quest start with a person, a line and a reply, two lines, a choice whose two branches
  go to their own scene steps with a line in each, and a story that can't get stuck (`guide/stuck.js`: a scene step
  the player can reach with nothing to click). The Play step finishes when the story plays to its end, not on Talk.
  Export as mod warns about a story that can get stuck too.
- It survives a careless user. After a reload or Back it reopens its mod and goes to the step's place. When what an
  earlier step made is gone (not saved, undone, deleted), it goes back to that step and says why, then forward again
  past what is still done. In another mod or another story it says so and offers the way back, and rings nothing.
  The second click of a double click on its buttons is dropped. `node tools/studio-e2e.js` checks all of this.
- The tutorial builds a real mod with you, so nothing is thrown away at the end. Progress is kept; **Resume later**
  picks it up on the next launch. The last card says how to find the mod in game, and never says "done" on a mod
  with no quest start that plays a story.

**By hand, 9 steps:**

1. Create your mod.
2. Quests: make the first quest, then a start: the person (Add an actor… when the list is empty), what the player
   says and the reply.
3. Stories: add a story and say who is in it (the pairing under the title, or keep Any pair).
4. Pick the first scene.
5. Write two lines.
6. Add a choice that branches into two scene steps, each with a line. The card asks for one control at a time and
   rings it: Player chooses, the first choice, Add choice (or Enter), the second choice, New scene step… in a choice's
   list when both go to one step, then Add line and a line in each branch. Where you type it gives an example to
   copy (Sit by the fire / Hold her close), and the ring stays on a field until you leave it.
7. Back to Quests: the start plays the story; tick Complete the quest (a new quest has one stage, so moving to a
   stage isn't offered yet).
8. Play: Try it in Play, then Talk, and play the story to its end; the journal shows where the quest went.
9. Export as mod (and, in the desktop app when it knows MO2, Install into MO2).

**With an AI assistant, 6 steps:**

1. Create your mod.
2. **Connect your AI app**: OpenCode, Claude Desktop, Claude Code, Cursor or Other, each with a link to get it and a
   ready-made config to copy (`guide/connect.js`; docs/mcp.md has them too). The **content note** is here: adult
   stories: Claude Opus 5.5 first, with the critic rules; Grok 4.7 if Opus 5.5 refuses; DeepSeek on OpenCode Go does
   not write adult scenes. **I don't have an AI app** switches to the By hand path, keeping the mod. The AI button's
   dot turns green on the first call.
3. **Your first request**: a prompt to copy that asks for a quest with a story, in the steps' order.
4. **Watch it work**: the activity list names each change, the change flashes, and **Follow AI** moves the view to
   what the AI is editing (Quests, then Stories). It is done when a quest start plays a story.
5. **Review it and play it**: every AI change is one undo step ("Undo: AI: added the start 'talk'"); then Try it in
   Play, Talk, and play it to its end.
6. Export as mod.

## 5. AI actions show up live

The Studio page itself carries out the AI's MCP tool calls:

- The app (and `tools/ui-serve.py`) serves **`/mcp`**, MCP over streamable HTTP. A tool call is passed to the open
  Studio page (`/api/mcp/poll`, `/api/mcp/reply`), which runs it against what is loaded, with the same tool code as
  `tools/studio-mcp` (`view/dev/studio/js/mcp/`). The reply goes back to the AI.
- Each call that changes the mod is **one undo step** named "AI: …", lands as an unsaved change (nothing is written
  until you press Save), flashes where it landed, and is listed in the AI panel's activity list.
- Each page polls with its own id and a heartbeat; a call taken by a page that closed or reloaded goes to the next
  page instead of timing out.
- With no Studio page open, a tool call replies "open the Studio first".
- **`OStimVNStudio.exe --mcp`** is a stdio MCP server that passes everything to the running Studio, for AI apps that
  only start a command. The packaged app needs no Node.js.
- **The Node MCP server stays** (`tools/studio-mcp`) for headless and command-line use. The Studio watches the open
  mod's files and reloads any file changed outside it (by that server or a text editor); a file with unsaved changes
  here is named instead, with a way to take the disk's version.

**Testing on a Mac** (no game, no Windows): `node tools/studio-mock.js` makes a fake Data folder and MO2 instance in
`out/mock-game/` (synthetic OStim scenes, furniture and creature types, a disabled mod) and starts the browser version
on port 8781; `--app` starts the desktop app's server instead, `--previews` makes 3D previews from fixtures.
`node tools/studio-e2e.js` drives both tutorials (and a careless user on them), the home page and the MCP link in
headless Chrome and saves screenshots in `out/studio-e2e/`; `--app` runs it against the app's server, `--opencode` adds a real OpenCode session.

## 6. Every example can be made in the Studio

Mostly built. Goal: each example mod can be recreated in the Studio, with no hand-written JSON, no Creation Kit and
no Papyrus. That makes the examples teaching material for the Studio, and shows what the Studio still lacks. The set
and what each tests: `examples-plan.md`. `node tools/test-examples.js` walks every quest example through the quest
preview, so a Studio change that breaks one fails there.

What the Studio can express today, per feature:

| Feature | In the Studio today |
|---|---|
| Papyrus or a Creation Kit topic starts the story | Covered for the common cases by the Quests screen (a talk line, a spell, a prompt; a quest stage after it), with a generated plugin. Custom Papyrus does not exist in the Studio (`recipe-quest-start` is for modders who write it) |
| A spell or a prompt on an actor ("Pet") | Yes: a start set to **Cast a spell** (a lesser power, the conditions on its effect) or **Interact** (an Activate entry of the quest's perk). On one actor, or on **anyone of a kind** (races, keywords, who it leaves out, followers or not) |
| Several stories for one start | Yes: **Then the story** takes a list: the first that can play (with a solo fallback), or **Let the player choose** (the overlay's story menu) |
| An actor's form, and turning | Yes: "Only in human form" / "Only as a werewolf" on a start (the current-type condition), and the end effect "Then Farkas turns into a werewolf" (Turn back after the story, Only if a quest's stage, a global, a script's property) and "Then Farkas turns back" |
| The base game's state | Yes: a quest's stage or a global by form id on a start; a script's property on a transform |
| Translations | Yes: the Language selector, Export / Import text |
| Three actors | Stories: yes (Who with three rows, Actor order in Scene setup). Quest starts: yes, the start brings one actor and the story's other cast joins when near (`requires.nearby`) |
| Creature | Yes: Who takes a creature type; a quest's actor is a human, a creature type or anyone of a kind; a creature's starts are spells (or prompts) |
| Pairing versions | Yes: "Who is in this story", + Add a version |
| Flags | Yes: a story's flags, a choice's flags, Only if, a quest start's flags and what it sets |
| Requirements | Yes: `pack.json` `requires`; "Needs OCreatures (not detected)" under Start from an example, "OCreatures not detected: creature stories won't play" on a creature actor or version, a checker warning for a scene of a pack that isn't detected |
| Portraits | Partly: a line's emotion, yes; the portrait images are files you add by hand |
| Furniture | Yes: Scene setup > Furniture nearby |
| A new NPC | No: an actor record is Creation Kit work |

Per example (each quest example was built with the Studio's quest tools and is walked by `tools/test-examples.js`):

| Example | Start | Spell / prompt | Menu | Transform | Translations | Three | Creature | Versions | Flags | Portraits | Furniture | Made in the Studio |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Jenassa: Coin and Company | hand-made plugin | | | | | | | yes | yes | yes | yes | Stories yes; the plugin no, kept: an end that depends on a flag (stage 40 or 45), a stage set when the story starts, a notice per refusal reason |
| Farkas: Blood of the Wolf | talk, spell | spell | | yes | | | yes | yes | | | | Yes |
| Meeko: a good dog | spell | spell (one actor, any dog) | yes | | | | yes | yes | yes | | | Yes |
| Lydia: chapters | talk | | | | yes | | | yes | yes | | yes | Yes |
| Lydia and Aela: campfire | talk | | | | | yes | | | | | | Yes |
| Ingrid: a follower of her own | Papyrus | | | | | | | | yes | yes | | Stories and the portrait pack yes; the NPC no (`TODO.md`) |
| An evening walk | Play button | | | | yes | | | yes | | | | Yes |
| Tutorial: first story | Play button | | | | | | | yes | | | | Yes |
| Recipes: two-person, versions, branching, flags, translation | console / Play | | | | yes | | | yes | yes | | | Yes |
| For modders: a story started from Papyrus | Papyrus | | | | | | | | | | | No, on purpose: it shows the Papyrus (`TODO.md`: its plugin) |

Still missing, in order of how many examples they would unblock:

1. **An end that depends on a flag, and an effect when the story starts** (Jenassa's stage 40 / 45, stage 30 at the
   start). Then Jenassa can be rebuilt without loss.
2. **Portrait images**: add, crop and name the images per emotion in Mod settings.
3. **A notice per refusal reason** ("busy", "sexes") instead of one refusal line.
4. **A new NPC** (Ingrid): out of scope for the Studio; the Creation Kit makes it.
5. **More forms for Transform** than the werewolf (a vampire lord, any race by form id with its own effect), and a
   transform at the start of a story.
6. **Quest starts with three Who rows** (the third actor's sex in the start's conditions).
