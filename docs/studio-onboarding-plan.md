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
  **Resume later**, **Exit tutorial**. "Show me" appears only when the control is not on screen (it opens the step).
- Each step finishes when the thing is really there (a quest start with a person and a line, a story with two lines,
  a choice that branches, a quest preview and a played story, an export), however it was made: by hand, by the AI,
  or by an import.
- The tutorial builds a real mod with you, so nothing is thrown away at the end. Progress is kept; **Resume later**
  picks it up on the next launch.

**By hand, 9 steps:**

1. Create your mod.
2. Quests: make the first quest, then a start: the person and what the player says.
3. Stories: add a story and say who is in it (or keep Any pair).
4. Pick the first scene (the 3D preview shows it).
5. Write two lines.
6. Add a choice that branches into two scene steps.
7. Back to Quests: the start plays the story; say what happens when it reaches its end.
8. Play: Try it in Play, then Talk; the journal shows where the quest went.
9. Export as mod, and Install into MO2.

**With an AI assistant, 7 steps:**

1. **Content note**: adult stories are outside what Claude and some other assistants will write, so they may refuse
   or water them down. For this kind of mod we recommend **OpenCode with DeepSeek** (an OpenCode Go subscription).
   Claude still works for the tool side: checking and fixing mods.
2. Create your mod.
3. **Connect your AI**: OpenCode, Claude Desktop, Claude Code, Cursor or Other, each with a ready-made config to
   copy (`guide/connect.js`; docs/mcp.md has them too). The AI button's dot turns green on the first call.
4. **Your first request**: a prompt to copy that asks for a quest with a story, in the steps' order.
5. **Watch it work**: the activity list names each change, the change flashes, and **Follow AI** moves the view to
   what the AI is editing (Quests, then Stories).
6. **Review it and play it**: every AI change is one undo step ("Undo: AI: added the start 'talk'"); then Try it in
   Play and Talk.
7. Export as mod.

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
`node tools/studio-e2e.js` drives both tutorials, the home page and the MCP link in headless Chrome and saves
screenshots in `out/studio-e2e/`; `--app` runs it against the app's server, `--opencode` adds a real OpenCode session.

## 6. Next: every example can be made in the Studio

Partly built. Goal: each example mod can be recreated in the Studio, with no hand-written JSON, no Creation Kit and
no Papyrus. That makes the examples teaching material for the Studio, and shows what the Studio still lacks.

What the Studio can express today, per feature:

| Feature | In the Studio today |
|---|---|
| Papyrus or a Creation Kit topic starts the story | No. The Quests screen covers the common case (a line or a prompt on an actor starts a story, a quest stage after it) with a generated plugin; custom Papyrus does not exist in the Studio |
| Perk with an Activate entry (e.g. "Pet" on a dog) | Yes, on one actor: a quest start set to Interact ("Pet" on Meeko) is an Activate entry of the quest's perk (dog-petting's layout); the DLL gives the perk and starts the story (not built or tested in game yet). Not on every actor of a race or keyword ("Pet" on any dog) |
| Translations | Yes: the Language selector, Export / Import text |
| Three actors | Stories: yes (Who with three rows, Actor order in Scene setup). Quest starts: no (their Who is anyone, MF, FF or MM) |
| Creature | Yes: Who takes a creature type; a quest's actor is a human or a creature type (Meeko, Farkas in werewolf form), and its starts are Interact |
| Pairing versions | Yes: "Who is in this story", + Add a version |
| Flags | Yes: a story's flags, a choice's flags, Only if, a quest start's flags and what it sets |
| Portraits | Partly: a line's emotion, yes; the portrait images are files you add by hand |
| Furniture | Yes: Scene setup > Furniture nearby |

Per example (from the example's files; each row still needs a try in the Studio to confirm):

| Example | Papyrus / CK start | Perk entry | Translations | Three | Creature | Versions | Flags | Portraits | Furniture | Made in the Studio today |
|---|---|---|---|---|---|---|---|---|---|---|
| Jenassa: a showcase | yes | | | | | yes | yes | yes | yes | Stories yes; the plugin's start and the images no |
| Quest editor demo | (Quests screen) | | | | | yes | yes | | | Yes (it was made there) |
| Quest with creatures (Meeko and Farkas) | (Quests screen) | yes | | | yes | | | | | Yes (it was made with the quest tools) |
| My first pack (tutorial) | | | | | | yes | | | | Yes |
| Recipe: two-person story | | | | | | | | | | Yes |
| Recipe: versions | | | | | | yes | | | | Yes |
| Recipe: branching choice | | | | | | | | | | Yes |
| Recipe: flags across stories | | | | | | | yes | | | Yes |
| Recipe: translation | | | yes | | | | | | | Yes |
| Recipe: three-person story | | | | yes | | | | | | Yes |
| Recipe: creature story | | | | | yes | | | | | Yes |
| Recipe: story started from Papyrus | yes | | | | | | | | | No (Quests can stand in, but it is not the recipe) |
| Recipe: portrait pack | | | | | | | | yes | | No (images) |
| Dog petting | yes | yes | | | yes | yes | yes | | | Mostly: the stories, and "Pet" on Meeko with a quest (Interact start). Missing: "Pet" on any dog (race or keyword conditions, and not on a teammate), trying several stories in order and the solo stand-in when none fits (its effect script), a perk given without a quest |
| Lydia: more to say | | | yes | | | | | | | Yes |
| Lydia: not on the floor | yes | | yes | | | | | | yes | Stories yes; the CK topic no |
| Lydia: courtship | yes | | | | | | | | | Stories yes; the Papyrus quest no |
| Lydia and Aela by the campfire | yes | | | yes | | | | | | Stories yes; the CK topic no |
| Open Animations walk | | | yes | | | yes | | | | Yes |
| Custom follower | | | | | | | yes | yes | | Stories yes; the images no |

To close the gaps, in order of how many examples they unblock:

1. **Plugin-made starts beyond a dialogue line**: a quest start on a topic with conditions, and a story started
   from a quest stage (covers the Papyrus recipe, courtship, not on the floor, the campfire).
2. **Portrait images**: add, crop and name the images per emotion in Mod settings.
3. **Activate entries on a whole kind** ("Pet" on any dog): an Interact start that targets a race, a keyword or an
   actor type instead of one actor, and a list of stories tried in order with a fallback (dog petting's effect
   script). Interact starts on one actor are done.
4. **Three actors in quest starts**: Who with three rows, as in stories.

Redundant examples (kept; candidates to fold together):

- *Lydia: more to say*, *Lydia: not on the floor* and *Lydia: courtship* each start Lydia dialogue in a different
  way; *Lydia: more to say* (no plugin) is the one the Studio can make whole.
- *Recipe: story started from Papyrus* and *Lydia: courtship* both drive stories from a Papyrus quest.
- *Recipe: three-person story* and *Lydia and Aela by the campfire* are both three-person scenes with Lydia and Aela.
- *Recipe: creature story* and *Dog petting* are both creature stories (Dog petting adds the perk and versions).
