# Nexus page draft: OStim VN

Paste the block between the lines into the Nexus description editor (BBCode). Fill the `<...>` placeholders.
Preview it with `node tools/nexus-preview.js` (writes `out/nexus-preview.html`), or with the editor's Preview button.

Style: short and plain, in the author's voice. Say the problem, what the mod does, then lists. No intros that set a
mood, no "framework" pitch, no paragraph that repeats a list.

Page settings (not part of the text):

- Name: `OStim VN - Visual Novel Dialogue for OStim`
- Summary (max 350 chars): `Adds VN elements and dialogue to your OStim scenes. You scroll through the dialogue and get to new scenes, no keypad or hotkey layer needed. Choices change the story, portraits show emotion, and stories can be in several languages. Write your own stories in OStim VN Studio.`
- Category: User Interface. Adult content: **on**. Content tags: Sexualised. AI tags: AI-Generated Content, AI Media. Generative AI usage: AI Assisted; "Describe how AI assisted you": `The code was written with an AI coding agent (Claude), directed and tested by me. The example stories' dialogue was drafted with it too, and the example character portraits were made with an image model. I chose the features, reviewed the code and playtested everything in game.`
- Requirements tab: SKSE64 (off-site), Address Library for SKSE Plugins, OStim Standalone (7.4a+),
  Magelight UI (1.9.2+), Cinematic OStim Camera (note: "strongly recommended"), SkyUI, MCM Helper.
- Files: MAIN `OStim VN` (`OStimVN-<x.y.z>.7z`, includes the MCM);
  OPTIONAL `Jenassa: Coin and Company` (`OStimVN-Jenassa-<x.y.z>.7z`, the example story mod);
  MISCELLANEOUS `OStim VN Studio` (`OStimVN-Studio-<x.y.z>.7z`, the desktop app).
- Images: the overlay in a scene, a choice, the portraits changing emotion, the Studio. Video: the Jenassa story.

---

```
[center][size=6][b]OStim VN[/b][/size][/center]

I like reading and VNs. OStim scenes are tricky to operate: they need a keypad or a hotkey layer.

OStim VN adds VN elements and dialogue to your OStim scenes. You scroll through the dialogue and get to new scenes.

[url=<youtube url>][img]<showcase-link.jpg url>[/img][/url]

[size=5][b]Features[/b][/size]
[list]
[*]Dialogue box with names and portraits. Click to read on, click back to reread.
[*]Choices that change the story.
[*]Story mods can add quests: a line to pick when you talk to someone, journal entries, map markers.
[*]Portraits change with emotion: happy, sad, shy, angry and more.
[*]The scene changes with the story, including furniture scenes.
[*]Mouse stays free during the scene. Left Alt gives it to the camera.
[*]Multi-language dialogue. It follows your game's language, or pick one in the overlay settings. Untranslated lines show in English.
[*]Settings in the overlay, the MCM or the ini.
[/list]

[size=5][b]Example story[/b][/size]
[b]Jenassa: Coin and Company[/b] (Files tab). A short quest in the Drunken Huntsman, female player. Talk to Jenassa, come back after dark.

[size=5][b]Requirements[/b][/size]
[list]
[*]Skyrim SE 1.5.97 or AE
[*]SKSE, Address Library
[*]OStim Standalone 7.4a+
[*]Magelight UI 1.9.2+
[*]Cinematic OStim Camera (strongly recommended: the text sits in its black bars)
[*]SkyUI, MCM Helper
[*]Optional: OCreatures 2.1.12+ for creature stories
[/list]

[size=5][b]Install[/b][/size]
Install with MO2 or Vortex. [i]OStimVN.esp[/i] is ESL-flagged and only holds the MCM.

By default the dialogue shows only in scenes that a story starts. To get it in every scene: MCM > OStim VN > Show the overlay > Every OStim scene.

[size=5][b]OStim VN Studio[/b][/size]
[img]<studio-preview.jpg url>[/img]
[url=https://github.com/JognSkyrim43/ostim-vn/blob/main/docs/make-a-mod-with-an-agent.md][img]<create-story-button.png url>[/img][/url]
Dev tools for writing your own stories. Get it from the Files tab; the [url=<github url>/blob/main/docs/modding.md]guide[/url] explains the rest.
[list]
[*]A desktop app you start from MO2. Write quests and stories: lines, choices, emotions, scenes.
[*]Play it right there, no game needed. Switch the pairing, see the flags.
[*]Characters page for portraits and emotions.
[*]Export the text to translate it, import it back.
[*]In game: [i]OSVCall[/i] console commands to start, check and step a story.
[*]Works with AI agents: an MCP server for the Studio, and [url=https://github.com/Mudcrab-Team/skyrim-devtools]skyrim-devtools[/url] to playtest in game.
[/list]

[size=5][b]Compatibility[/b][/size]
[list]
[*]OStim Prism: works. To hide Prism during the dialogue, add [i]OStimVNMenu[/i] to [i]TrackedMenus[/i] in Prism's ini.
[*]Changes no records and no other mod's files.
[/list]

[size=5][b]AI[/b][/size]
Made with an AI coding agent (Claude). The example stories' dialogue was drafted with it too, and the example portraits were made with an image model.

[size=5][b]Permissions[/b][/size]
GPL-3.0. Source: [url=<github url>/tree/v<x.y.z>]GitHub[/url]. Story mods and portrait packs may use any licence.

[size=5][b]Credits[/b][/size]
OStim Standalone team, Severause (Magelight UI), AuctorLucan (Cinematic OStim Camera), TangyTweaks (OStim Prism), tetherball88 (OStimNet and OStim Navigator scene descriptions in the Studio, used with permission), CommonLibSSE-NG and SKSE teams.

[size=5][b]Bugs[/b][/size]
Bugs tab or [url=<github url>/issues]GitHub[/url]. Include [i]Documents\My Games\Skyrim Special Edition\SKSE\OStimVN.log[/i].
```
