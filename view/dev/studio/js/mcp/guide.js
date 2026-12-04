// The short writing guide the `guide` tool and the osv://guide resource return. Shared by the Node MCP server and the
// Studio's live MCP (window.OsvMcpGuide).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OsvMcpGuide = factory();
})(typeof self !== "undefined" ? self : this, function () {
"use strict";

const INTRO = `# Writing an OStim VN story (short guide)

A story is a script: beats (steps) joined by next / choices / end. Each beat plays one OStim scene and shows a few
lines. The game moves OStim to each beat's scene by itself, so beats don't need to be neighbours in OStim.

Topics: guide {"topic": "workflow"} (the steps), "features" (everything you can use, with examples), "checklist"
(ideas to go over before you finish), "rules" (the format), "session" (a worked session), "example" (a finished story).`;

const WORKFLOW = `## Workflow (use the tools; never hand-write the whole JSON)
1. Plan. Who is in it (pairing; a named partner or anyone), where (standing, a chair, a bed), the mood, about how
   many beats and choices. A short beat list helps: per beat, what the bodies do and who says what.
2. People. list_characters {"query": "lydia"} gives a named character's id. Leave the partner out for "anyone".
3. Scenes. For each beat, find a scene that shows what the beat describes:
   find_scenes {"pairing": "MF", "furniture": "none", "text": "kiss", "intent": "romantic"}
   scene_words {"kind": "all", "pairing": "MF"} lists the real action, tag and position names to filter by.
   scene_info {"scene": "<id>"} has the full description. next_scenes {"scene": "<id>"} lists where OStim moves
   smoothly from a scene: a good place to look for the next beat's scene.
4. Build. new_story makes a valid one-beat story. add_beat {"after": "<beat>"} adds the next beat. add_line adds
   dialogue. Every reply shows the outline and the check result, and often a next_step.
5. Choices. set_choice turns a beat into a branch; "new_beat" makes the beat a choice leads to.
6. Extras. Go over guide {"topic": "features"} and use what fits the story: clothes, emotions and faces,
   excitement and climax, objects, sequences, furniture, chains, versions, quests.
7. Check. check {"pack", "story"}; every item has a FIX. Then would_play for the actors you have in mind.
8. Fix and check again until check reports no errors. guide {"topic": "checklist"} has ideas for a last pass.
9. Tell the user how the story starts in game (would_play names the route, e.g. the overlay's Play button). The
   replies already showed the outline, so there is no need to read the story back.`;

const FEATURES = `## Features you can use (pick what fits; none is required)

Scenes
- Search: find_scenes filters by pairing, furniture, actions (all of them), actions_any, actions_within, tags,
  positions, intent (mood), text (words in the description), pack ("base" = base OStim) and fits_story.
  {"pairing": "MF", "furniture": "bed", "positions": ["missionary"], "limit": 10}
  {"fits_story": {"pack": "my-stories", "story": "mymod-walk"}, "text": "hug"}  (only scenes that fit the story)
- Descriptions: each find_scenes result has a short "desc"; scene_info {"scene": "<id>"} has the whole one. Lines
  that match what the bodies do read best.
- Natural order: next_scenes {"scene": "<id>"} lists OStim's own moves from a scene. Following them gives smooth
  transitions; a story may also jump to any scene with the same actors and furniture. A story often builds step by
  step (apart, holding, kissing, ...), but any order works.
- Fallback: a scene from an animation pack (not base OStim) needs "fallback", a base OStim scene, so the story still
  plays for players without that pack. find_scenes {"pack": "base", ...} finds one.
- Speed: "speed": 1 on a beat sets OStim's speed when the beat shows.

Furniture and chains
- One story plays on one kind of furniture: edit_story {"set": {"setup": {"furniture": {"type": "bed"}}}}. Every beat
  then uses scenes for it (standing scenes also play on a bed). find_scenes {"furniture": "chair"} finds them.
- Chain stories across furniture with the same people, e.g. talk standing, then a chair, then a bed: end beat of the
  first story -> edit_beat {"beat": "last", "set": {"end": true, "then": {"story": "mymod-on-the-chair",
  "furniture": "chair", "fallback": "mymod-standing-end"}}}. "fallback" plays when no chair is near.
  would_play shows under "then" whether the next story plays.

Clothes
- "undress" / "dress" on a beat (add_beat, or edit_beat "set"): "all", parts ["top", "bottom"] (head, top, bottom,
  hands, feet), or per person {"lydia": "all", "player": ["top"]} (player, partner, a cast role, everyone).
  add_beat {..., "id": "closer", "undress": {"lydia": ["top"]}}
- Undressing animations: find_scenes {"tags": ["undressing"], "include_transitions": true}. Use one as a later
  beat's scene; it plays once and the lines show where it leads.
- Start undressed: edit_story {"set": {"setup": {"undress": true}}}. Leave it out to start dressed. OStim puts the
  clothes back on when the scene ends.

Choices and branches
- set_choice {"beat": "talk", "text": "Hug her", "next": "hug", "new_beat": {"scene": "...", "lines": [...]}};
  "prompt" sets the question over the choices. Two or three choices is common; at most about six.
- Branches can join again (both choices' beats go on to the same beat) or end in different ways.
- Remember what happened: "sets": {"mymod.trust": "+1"} on a choice or a beat. Another story can then use it:
  edit_story {"set": {"requires": {"flags": {"mymod.trust": ">=1"}}}}.

Emotions and faces
- "emotion" on a line changes the speaker's portrait from that line on: happy, sad, angry, shy, surprised, default.
  {"who": "lydia", "text": "Oh. I didn't expect that.", "emotion": "surprised"}
- "expression" on a line plays a face on the speaker in game when the line shows: kiss, moan, spank, climax (mods
  add more). {"who": "lydia", "text": "Come here.", "expression": "kiss"}

What a beat does to the actors (each optional; a bare value for everyone, or per person {"lydia": ..., "player": ...})
- expression: a face when the beat shows. edit_beat {"beat": "kiss", "set": {"expression": {"lydia": "kiss"}}}
- excitement: OStim's excitement, 0-100; Back puts it back as it was. {"excitement": {"lydia": 60, "player": 20}}
- climax: "hold" (not yet), "allow" (again), "now". {"climax": {"player": "hold"}} on one beat, "allow" on a later one.
- onClimax: go to a beat when someone climaxes: {"onClimax": {"lydia": "after"}} (on a beat, or on the story with
  edit_story for every beat; "everyone" = anyone). A beat like "after" can hold the lines for that moment; it may
  be reached only through onClimax, but the story still needs a normal way to an end (a climax may never come).
- equip / unequip: OStim's objects: strapon, light, tongue, tail, book (mods add more). {"equip": {"lydia": ["strapon"]}}
- mute: true stops moans and talk, false brings them back. {"mute": {"lydia": true}} (also a story field).
- sequence: an OStim sequence id plays as the beat and the story goes on by itself when it ends (the beat then has
  no scene and no choices). edit_beat {"beat": "dance", "set": {"sequence": "OCR_FM_CaressHug", "next": "after"}}

People
- A named partner: new_story {"partner": "Lydia"} makes the cast role "lydia" ("who": "lydia", "{lydia}"). Without
  it the story plays with any partner ("who": "partner", "{partner}").
- Other pairings: new_story {"version_of": "mymod-walk", "pairing": "FF"} adds a version of the story for two women.
- Creatures: a pairing like [{"sex": "F"}, {"type": "troll"}]; list_actor_types lists the types;
  find_scenes {"types": ["troll"]} finds their scenes.

How it starts
- trigger "manual" (default): the Play button in a running OStim scene offers it. "scene": it starts by itself in
  its start scene. "quest": a quest start begins it.
- requires (edit_story "set"): the story is offered only when they pass, e.g. {"hour": [18, 4]},
  {"follower": "lydia"}, {"where": {"places": ["inn"]}}, {"flags": {"mymod.trust": ">=2"}}.
- Quests: new_quest (journal and stages), add_actor, add_start, preview_quest (plays it without the game), export_esp.
  - how: "talk" (a line to pick in dialogue), "spell" (a lesser power; good for creatures), "interact" (a prompt
    instead of Talk), "event" (no click: "on": "arrive" at a place, "wake", or "hour").
  - when: stage, hour, follower, flags, affection, "where" {"places": ["inn"], "indoors": true, "weather": "rain"}.
  - on_end: the next stage, complete, flags, affection {"Lydia": "+1"}; "cooldown": "once" or game hours (24).
  add_start {"pack": "my-stories", "quest": "coin", "id": "inn", "how": "event", "on": "arrive", "npc": "Jenassa",
             "story": "mymod-inn", "when": {"where": {"places": ["inn"]}}, "cooldown": "24"}
- Extend another mod: an add_start "when" can read that mod's state: {"quests": {"OtherMod.esp|000D62": ">=20"},
  "globals": {"OtherMod.esp|000D63": ">=1"}}. docs/extend-a-mod.md has the rest.
  When that mod already plays its own scene at that point, let the player pick, and say whose scene each option
  plays, with the real mod names: "Play the original scene (Amorous Adventures)" and "Play the new scene (OStim VN)".

Language
- A pack has one main language (list_packs shows "language"; "en" when unset). Write every text in it. Translating
  is a later, optional step: list_translations, then set_translations.`;

const CHECKLIST = `## Before you finish, consider
Suggestions only; skip what doesn't fit the story.
- Scenes: did each beat's scene come from find_scenes or next_scenes, and does its description match the lines?
- Order: would next_scenes give a smoother way between two beats?
- Choices: is there a moment where the player would like to decide?
- Clothes: does a beat want undress or dress, or an undressing animation?
- Emotions: do the lines that carry a feeling have an emotion, or a face ("expression")?
- Excitement and climax: would a beat want excitement set, a climax held ("hold") or let go, or an onClimax beat?
- Objects and sound: an equip object (a light, a book, a strap-on), or mute for a quiet moment?
- Sequences: would an OStim sequence play a stretch of the story better than single scenes?
- Furniture: would the story fit a chair or a bed, or a chain ("then") into another story?
- Fallbacks: does each animation-pack scene have a base OStim fallback?
- People: would a version for another pairing, or a creature, be worth it?
- Start: the Play button, a "scene" trigger, or a quest start (talk, event, Where, cooldown, affection)?
- Extending a mod that has its own scene there: do the options say whose scene plays ("Play the original scene
  (Amorous Adventures)" / "Play the new scene (OStim VN)")?
- check: no errors, and the warnings read.
- would_play with the actors you have in mind; preview_quest when the pack has quest starts.`;

const RULES = `## Format rules (check refuses or warns about these)
- Story id: lower-case kebab-case, prefixed with your mod ("mymod-evening-walk"). Beat ids: short words ("meet", "talk").
- Every beat has exactly one of: next (a beat), choices (a list), end (true). Every path must reach an end.
- who: "player", "partner" (the first other actor), "partner2"..., "narrator", or a cast role ("lydia").
- Placeholders in text: {player}, {partner}, {partner2}, {partners}, {<role>}. Without a cast, don't write a
  character's name: the partner might be anyone.
- Lines: one or two sentences read best. Choices: a few words, at most about six.
- pairing: who the story is for, one letter per actor (the player included), any order: "MF", "FF", "MM", "M"
  (the player alone), "MFF". Creatures: [{"sex": "F"}, {"type": "troll"}]. Every beat's scene must fit it:
  find_scenes {"fits_story": {...}} lists only scenes that do.
- All beats of one story use scenes with the same actor slots and the same furniture (a chain with "then" moves to
  other furniture).
- A scene from an animation pack (not base OStim) needs a "fallback" base OStim scene, or the story is off for
  players without that pack.
- The first beat's scene can't be a transition (an undressing scene); a later beat's can.
- A beat with "sequence" has no "scene" and no "choices".
- trigger: "manual" (default), "quest", "scene", "test" (dev tests only).

## Errors
Every tool error says what is wrong (ERROR), how to fix it (FIX), and often gives a corrected call (EXAMPLE). Edits
that would add a check error are refused (nothing is written); pass "allow_errors": true only when a later call
fixes it.`;


const EXAMPLE = {
  "mymod-evening-walk": {
    title: "An evening walk",
    pairing: "MF",
    cast: { lydia: { id: "Skyrim.esm|0A2C8E" } },
    start: "meet",
    beats: {
      meet: { scene: "OStim2PStandingApartMF", next: "talk", say: [
        { who: "narrator", text: "The lamps of the town come on one by one." },
        { who: "lydia", text: "You're quiet tonight, {player}." }] },
      talk: { scene: "OStim2PStandingHoldingMF", prompt: "What do you say?", say: [
        { who: "player", text: "Just thinking." },
        { who: "lydia", text: "About what?", emotion: "shy" }], choices: [
        { text: "Hug her", next: "hug" },
        { text: "Take her hand", next: "hands" }] },
      hug: { scene: "OStim2PStandingHugMF", end: true, say: [{ who: "player", text: "About this." }] },
      hands: { scene: "OStim2PStandingHandHoldingLowMF", end: true, say: [{ who: "player", text: "About you." }] },
    },
  },
};

const SESSION = `## A worked session (the calls, in order)
new_story {"pack": "my-stories", "id": "mymod-evening-walk", "title": "An evening walk", "pairing": "MF",
           "partner": "Lydia", "start_scene": "OStim2PStandingApartMF", "start_beat": "meet",
           "lines": [{"who": "narrator", "text": "The lamps of the town come on one by one."},
                     {"who": "lydia", "text": "You're quiet tonight, {player}."}]}
add_beat  {"pack": "my-stories", "story": "mymod-evening-walk", "id": "talk", "after": "meet",
           "scene": "OStim2PStandingHoldingMF", "lines": [{"who": "player", "text": "Just thinking."}]}
set_choice {"pack": "my-stories", "story": "mymod-evening-walk", "beat": "talk", "text": "Hug her", "next": "hug",
            "new_beat": {"scene": "OStim2PStandingHugMF", "lines": [{"who": "player", "text": "About this."}]}}
set_choice {"pack": "my-stories", "story": "mymod-evening-walk", "beat": "talk", "text": "Take her hand", "next": "hands",
            "new_beat": {"scene": "OStim2PStandingHandHoldingLowMF", "lines": [{"who": "player", "text": "About you."}]}}
check     {"pack": "my-stories", "story": "mymod-evening-walk"}
would_play {"pack": "my-stories", "story": "mymod-evening-walk", "player_sex": "M", "actors": [{"name": "Lydia", "sex": "F"}]}`;

const TOPICS = ["all", "workflow", "features", "checklist", "rules", "session", "example"];
function guideText(topic) {
  const ex = "## The finished story as JSON\n```json\n" + JSON.stringify(EXAMPLE, null, 2) + "\n```";
  if (topic === "example") return ex;
  if (topic === "session") return SESSION;
  if (topic === "workflow") return WORKFLOW;
  if (topic === "features") return FEATURES;
  if (topic === "checklist") return CHECKLIST;
  if (topic === "rules") return RULES;
  return [INTRO, WORKFLOW, FEATURES, CHECKLIST, RULES, SESSION, ex].join("\n\n");
}

return { guideText, EXAMPLE, TOPICS };
});
