# Extend a mod

Add OStim VN stories to another mod's quests and characters without changing that mod. You share your part as its
own small mod. It needs the original mod installed and contains none of its files.

Example: `examples/amorous-adventures-extension`, a story for Aela that starts after Amorous Adventures' romance.

## How it works

Your mod is:

- a light plugin (ESL-flagged `.esp`) that has the other mod's plugin as a **master**;
- an OStim VN pack (`OStimVN/scripts/<pack id>/`) with your stories and `quests.json`.

The plugin points at the other mod's forms by id (`"SexLab-AmorousAdventures.esp|0376E9"`). It doesn't copy or
change any of their records: no overrides of their quests (QUST), topics (DIAL) or lines (INFO). Your lines are new
topics of your own quest, with conditions that read their mod's state. So nothing of theirs is replaced, and a later
update of their mod doesn't break yours unless it removes or renumbers the forms you use.

## In the Studio

Quests mode, left side, **Another mod**: **+ Extend a mod** lists the plugins of your enabled mods. Pick one, then
**Browse** it:

| Tab | What you see | What you can do |
|---|---|---|
| Quests | each quest, its stages and journal text | **Start my quest at this stage** (`startsAfter`), **Line shows from this stage** (`when.quests`) |
| People | the characters it adds | **Add as an actor** |
| Globals | each global and its value | **Line shows only if at least** (`when.globals`), **After the story, set it to** / **days passed + value** (`onEnd.globals`) |
| Factions | each faction | **Line shows only if the actor is in it** (`when.factions >=0`), **not if in it** (`<0`) |
| Dialogue | its topics, who they're said to and from which stage | **New line for <name>**: their character as your actor, a new Talk to start with the same stage condition |

The start cards and the quest header show these hooks as rows you can edit; the form names come from the plugin.
**Export as mod** writes the plugin with that mod as a master, and a README that says to install it first and to
put your plugin below it.

The same fields work in `quests.json` by hand (`quests.md`, "quests.json"):

```json
"extends": { "plugin": "SexLab-AmorousAdventures.esp", "name": "Amorous Adventures" },
"quests": { "afterhunt": {
  "startsAfter": { "SexLab-AmorousAdventures.esp|0376E9": ">=50" },
  "starts": [{ "npc": "aela", "when": { "factions": { "SexLab-AmorousAdventures.esp|011AEC": ">=1" } },
               "onEnd": { "globals": { "SexLab-AmorousAdventures.esp|504853": "days+5" } } }] } }
```

- `startsAfter`: OStimVN.dll starts your quest when theirs reaches the stage, and checks again on every load (so a
  save already past that stage starts it too). Such a quest doesn't start with the game and has no SEQ entry.
- `when.globals` / `when.factions` / `when.quests`: plain conditions on your line, read by the game.
- `onEnd.globals`: only when you ask for it. `5` sets, `"+1"` adds, `"days+5"` is days passed + 5 (the way many
  mods write a cooldown).

## What needs overrides (and isn't done)

These change the other mod's own records, so the Studio doesn't make them:

- adding a line inside one of **their** topics, or changing their lines' conditions or text;
- changing their quest's stages, journal text, objectives or scripts;
- making their quest move to a stage when your story ends (setting a stage of **their** quest is possible with
  `onEnd.quests`, but it runs their stage fragment, which may do things you don't expect; check what it does first);
- removing or hiding their lines.

If you make such an override yourself (xEdit, the Creation Kit), the last plugin that loads wins for each record: your
override and theirs (or another patch's) fight, an update of their mod can be undone by your stale copy, and two
extensions that override the same record can't both work. Keep to new records where you can.

## When their mod has its own scene there

If the mod you extend already plays its own sex scene at the point where your story starts, both can be on offer. A
good start lets the player pick and says plainly whose scene each option plays, with the real mod names:

- "Play the original scene (Amorous Adventures)"
- "Play the new scene (OStim VN)"

That works for a start's line, a menu of stories, or a choice in your story. It is a recommendation, not a rule.

## Before you share it

- Read the other mod's permissions on its Nexus page. A mod that only lists theirs as a master and ships none of
  their files is usually fine, but the author's terms decide. Link their page as a requirement.
- Test with their current version: a form id that moved shows as a missing form (houseCARL's check finds it).
- Name your plugin so it is clear what it extends.

## Amorous Adventures notes

`SexLab-AmorousAdventures.esp` (Amorous Adventures for OStim, Nexus 48912, and its Patch and Fixes, 69248). It's a
regular plugin with Skyrim.esm, Update.esm and Dawnguard.esm as masters. One quest per character (Aela: "Hunting The
Huntress", `0376E9`; stage 50 is the romance done, stage 300 declined). When a romance ends it adds the character to
`AmorAdvLoverFaction` (`011AEC`) at rank 1. Each lover has a "hunger" timer global (Aela: `504853`) that its lines
compare with the days passed; it sets it to days passed + 5 after a love scene.
