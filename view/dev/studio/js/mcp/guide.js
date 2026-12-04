// The short writing guide the `guide` tool and the osv://guide resource return. Shared by the Node MCP server and the
// Studio's live MCP (window.OsvMcpGuide).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OsvMcpGuide = factory();
})(typeof self !== "undefined" ? self : this, function () {
"use strict";

const RULES = `# Writing an OStim VN story (short guide)

A story is a script: beats joined by next / choices / end. Each beat plays one OStim scene and shows a few lines.
The game moves OStim to each beat's scene by itself, so beats don't need to be neighbours in OStim.

## The steps (use the tools; never hand-write the whole JSON)
1. list_packs, or pick a new pack name (new_story makes it in out/studio/<name>).
2. list_characters {"query": "lydia"} to get a character id (or leave the partner open: any partner).
3. find_scenes {"pairing": "MF", "furniture": "none", "text": "hug", "intent": "romantic"} for scenes: each comes with
   a short description of what it shows (scene_info has the whole one). scene_words lists the real action and tag names.
4. new_story {"pack", "id", "title", "pairing", "partner", "start_scene", "lines"}: a valid one-beat story.
5. add_beat {"after": "<beat>"} to add the next beat in line (it takes over that beat's ending),
   set_choice to branch, add_line to add dialogue, edit_beat / edit_story to change fields.
6. check {"pack", "story"}: fix every error (each one says how). would_play to see if it plays for given actors.

## Rules
- Story id: lower-case kebab-case, prefixed with your mod ("mymod-evening-walk"). Beat ids: short words ("meet", "talk").
- Every beat has exactly one of: next (a beat), choices (a list), end (true). Every path must reach an end.
- who: "player", "partner" (the first other actor), "partner2"..., "narrator", or a cast role ("lydia").
- Placeholders in text: {player}, {partner}, {partner2}, {partners}, {<role>}. Without a cast, never write a
  character's name: the partner might be anyone.
- Lines: one or two sentences. Choices: a few words, at most about six. emotion (optional): happy, sad, angry, shy,
  surprised, default. expression (optional, a line's face in game): kiss, moan, spank, climax.
- What a beat does to the actors, when it shows (each a bare value for everyone, or {"lydia": ..., "player": ...}):
  undress / dress (clothes), expression (face), excitement (0-100; Back restores it), climax ("hold", "allow",
  "now"), equip / unequip (strapon, light, book...), mute (true / false). onClimax {"lydia": "after"} goes to that
  beat when she climaxes (also on the story). sequence: an OStim sequence id that plays as the beat and goes on by
  itself when it ends (no scene, no choices). Use them sparingly: a face or a "not yet" where the text calls for it.
- pairing: who the story is for, one letter per actor (the player included), any order: "MF", "FF", "MM", "M"
  (the player alone), "MFF". Creatures: [{"sex": "F"}, {"type": "troll"}]. Every beat's scene must fit it:
  find_scenes {"fits_story": {...}} lists only scenes that do.
- All beats use scenes with the same actor slots and the same furniture as the first beat's scene.
- A scene from an animation pack (not base OStim) needs a "fallback" base OStim scene, or the story is off for
  players without that pack.
- trigger: "manual" (default: the Play button offers it), "quest" (a mod starts it), "scene" (starts by itself in
  its start scene), "test" (dev tests only).
- Lines are dialogue and narration.
- Language: a pack has one main language (list_packs shows "language"; "en" when unset; a new pack takes
  "language"). Write every text in it, as a plain string. Translations are a later, optional step: list_translations
  shows what has no translation (or an outdated one), set_translations fills them by key. A missing translation shows
  the main language in game and is no check problem.

## Errors
Every tool error says what is wrong, how to fix it, and gives a corrected call. Edits that would add a check error
are refused (nothing is written); pass "allow_errors": true only when a later call fixes it.`;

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

function guideText(topic) {
  const ex = "## The finished story as JSON\n```json\n" + JSON.stringify(EXAMPLE, null, 2) + "\n```";
  if (topic === "example") return ex;
  if (topic === "session") return SESSION;
  if (topic === "rules") return RULES;
  return [RULES, SESSION, ex].join("\n\n");
}

return { guideText, EXAMPLE };
});
