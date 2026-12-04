# Studio onboarding: plan

The design record for the Studio's start page, its first-launch choice, the guided tutorial, and AI (MCP) actions
that show up live in the Studio. Status: agreed, not built yet. It is built after the no-code quest editor is merged,
because the tutorial teaches the quest editor too.

## Where the UX goes wrong today

When the Studio opens, you land in the Build view with a pack dropdown. Nothing says what a "pack" is, how a mod is
made up, or where to start. The terms are developer words: pack, script, beat, version, trigger.

The fix is one simple picture used everywhere:

**Mod** → holds **Quests** and **Stories** → a story is made of **Scenes** (an animation, the lines spoken in it, and
any choices)

"Pack" becomes "mod" in the interface. "Beat" stays as an advanced term but appears as "scene step". The files keep
their current names.

## 1. Home page (every launch)

```
┌──────────────────────────────────────────────────────────────┐
│  OStim VN Studio                                 ⚙  ?  Guide │
│                                                              │
│   [ + Create a mod ]      Start from an example ▾            │
│                                                              │
│   Your mods                                                  │
│   ▸ Lydia's Evening      2 stories · 1 quest   edited 2h ago │
│   ▸ Campfire Tales       1 story               edited 3d ago │
│                                                              │
│   How a mod works:  Mod → Quests → Stories → Scenes          │
│                                                              │
│   ✓ 1,204 scenes found · 3D previews ready    Rescan         │
│   ● AI assistant connected (OpenCode)                        │
└──────────────────────────────────────────────────────────────┘
```

- **Create a mod** asks for a name only. The author and the ID prefix are filled in automatically and can be changed
  later. Then it asks what to start with: *a story*, *a quest with a story*, or *empty*.
- **Start from an example** copies one of the example mods (Jenassa, the tutorial story and others) into your own
  mods. You change the copy, never the original (in the app, the bundled packs are read-only: `editable: false`).
- The scene-scan status and the AI connection status are always visible.

## 2. First launch: choose how you'll work

This appears once, after the scene scan (the app's setup page, `studio-app/ui/setup.html`):

> **How do you want to make your mod?**
> **🤖 With an AI assistant**: your AI writes the stories and quests, you watch them appear here, play-test and fix
> by hand.
> **✍ By hand**: you build everything in the editor, step by step.
> *Skip, just open the Studio*

You can change the choice later in Settings, and **Guide** in the top bar restarts the tutorial at any time.

## 3. The tutorial

Both paths share the same mechanics:

- Highlighted coach marks over the real interface, with a "Step 3 of 9" counter.
- **Skip step**, **Exit tutorial** and **Resume later**.
- Each step finishes when you actually do the thing, not by clicking Next.
- The tutorial builds a real mod with you, so nothing is thrown away at the end.
- The steps are data (one file per path), so they can change without touching the tutorial engine.

**By-hand path, about 9 steps:**

1. Create your mod.
2. Add a story: pick who is in it (you and an NPC) and the pairing (Any, MF, FF, MM).
3. First scene: choose an animation from your scanned list and see it in the 3D preview.
4. Write two lines.
5. Add a choice that branches into two scenes.
6. ▶ Play it in the Studio.
7. Add a quest: a dialogue line on the NPC that starts this story.
8. Choose what happens when the story ends, then preview the whole quest.
9. Export, install into MO2, and where to find it in game.

**AI path, about 6 steps:**

0. **Content note** (before connecting): adult stories are outside what Claude and some other assistants will write,
   so they may refuse or water them down. For this kind of mod we recommend **OpenCode with DeepSeek** (OpenCode Go
   subscription). Claude still works for the tool side: checking and fixing mods.
1. **Connect your AI.** Pick OpenCode, Claude Desktop, Claude Code, Cursor or Other. Copy the ready-made config:
   for OpenCode an `mcp` entry in `opencode.json` (the Studio's local MCP URL, or the command
   `OStimVNStudio.exe --mcp`); for Other, the plain MCP URL or command for any client. The status dot turns green when
   the AI makes its first call. Nothing is Claude-specific: the bridge is standard MCP, and it is tested with OpenCode.
2. **Your first request.** A suggested prompt you can copy, for example "Make a short story for my mod
   *Lydia's Evening*: …".
3. **Watch it work.** An activity feed shows entries like "AI added scene *campfire talk*". Each change is
   highlighted, and **Follow AI** moves the view to whatever it's editing.
4. **Review.** The checker panel, ▶ Play, and editing anything by hand. Every AI action is one undo step
   ("Undo: AI added 3 scenes").
5. **Ask for a quest.** Then preview it.
6. Export and install.

## 4. Making AI actions show up live

The Studio UI itself carries out the AI's MCP tool calls. The app hosts an MCP endpoint on localhost, which passes
each tool call to the open Studio. The Studio runs it against what's loaded in memory, using the same code that
already powers the checker and Play. The result goes back to the AI.

- **Every AI action appears immediately**, with no reloading or polling.
- **No conflicts with your unsaved edits**, because the AI and you edit the same live copy.
- **AI actions land in undo history**, so you can step back through them.
- **Node isn't needed.** The packaged app has no Node.js. For AI apps that only speak stdio,
  `OStimVNStudio.exe --mcp` passes their calls on to the running Studio.
- **The Node MCP server stays** (`tools/studio-mcp`) for headless and CLI use. In addition, the Studio watches the mod
  folders and reloads any file changed outside the app, whether by the Node server or a text editor.
- **The Studio must be open in AI mode.** If it isn't, the MCP replies "open the Studio first". That fits the AI
  path, since you're meant to review there anyway.

## Order of work

1. Done: the Studio desktop app (portable exe run from MO2). Pending: the no-code quest editor. If the MO2 test of
   the app goes badly, swap Tauri for Electron (the web UI and the HTTP API stay the same).
2. One agent then builds the home page, the first-launch choice, the create-a-mod flow, the "pack → mod" wording,
   the tutorial (both paths, steps as data), and the live MCP connection.
3. Docs: the README Studio section and `docs/modding.md` both point to "open the Studio and follow the guide".
