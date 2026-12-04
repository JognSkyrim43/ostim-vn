# Test: an evening in three stories

Automated: `node tools/test-examples.js` checks the stories and that each `then` leads to a story that plays for a
man and a woman (`node tools/check-scripts.js` too).

## In the Studio

1. Start from an example > An evening in three stories > Copy to my mods. Play `evening-chain` (Man + Woman), choose
   "Sit down with her": the log says `then: evening-chain → evening-chain-chair: moves to a chair` and the chair story
   starts. Choose "Carry her to bed": the bed story starts.
2. The scene step `gloves` shows "Scene: ... undressing, plays once"; `talk` (chair story) shows "Clothes: take off:
   partner: feet"; in Play mode the log shows `undress Someone: feet (in game OStim does it ...)`.
3. The end beat `sit` shows a "Then:" row: the next story, "they move to a chair", "If none is near: No chair here".
4. `evening-chain-bed`: `sit` shows "Actors: Partner: wears light" and her line's Face "kiss"; `lie` shows
   "Actors: Partner: excitement 40; Player: excitement 30 · Player: climax held off"; the story card's "During the
   story" has "Anyone climaxes → go to after". In Play mode the log shows each (`Partner: equip light (in game OStim
   does it ...)`), and when the preview's excitement reaches 100 for her, the story goes to `after` (the player's
   stays at 100 while held).

## In game

Tested on 2026-12-04 (male player, Lydia, OStim fades on, Cinematic OStim Camera installed): steps 1 to 5 below pass.
In the Sleeping Giant Inn the talk moved to a chair ("By the fire", on his lap, clothes kept), then to a bed
("The night", undressed: body armor off, helmet and shield kept by OStim's undress settings), with a fade to black for
each move; the log lines are as written. Outdoors "Sit down with her" played "No chair here" standing. With the
shop's beds disabled, "Carry her to bed" showed "No bed near: the scene ends here" and the scene ended.

1. Select a woman in the console, `OSVCall start evening-chain`. Choose "Sit down with her".
2. The screen fades out and in (OStim's own fades, if its "use fades" setting is on); the couple is on the nearest
   chair in `OStimChair2PSittingOnLapMF` and "By the fire" plays. `OStimVN.log`: `chain: evening-chain ->
   evening-chain-chair (to a chair within 1500)`, then `chain: thread 0 plays evening-chain-chair (on the new furniture)`.
3. Choose "Carry her to bed": they move to the nearest bed, undress, and "The night" plays to its end; the scene ends.
4. Outdoors with no chair near: "Sit down with her" plays "No chair here" standing (`chain: ... the fallback`).
5. With a chair but no bed near: "Carry her to bed" shows "No bed near: the scene ends here" and the scene ends as
   usual (the actors are freed by OStim).

## Camera after a move

- Fixed (tested 2026-12-05 with Cinematic OStim Camera): after a move OStim restarted its scene camera and the view
  stayed at the player's head (black or blurred). OStim VN now puts the camera back. `OStimVN.log` for each move:
  `camera: thread 0 changed furniture; before: third person, zoom -0.02, now: third person (zoom -0.20)`, then
  `... put back`; the cinematic camera films the chair and the bed.

## Not tested in game yet

- A save made during a chained story, and `OSV_ScriptEnd` for a story that leads on when the next one can't start.
- The bed story's OStim features (`docs/reference.md` section 9d), each with its `OStimVN.log` line:
  1. `sit`: a face light appears on her (`actors: equip <name> light`); her line "No more roads tonight." plays a
     kiss face (`actors: expression <name> kiss`).
  2. `lie`: OStim's excitement bars show her at 40 and the player at 30 (`actors: excitement ...`); the player doesn't
     climax while the step shows, also at full excitement (`actors: stall`).
  3. Back from `slow` to `lie`, and from `lie` to `sit`: the excitement bars return to the values they had when that
     step was entered.
  4. `slow`: her face moans; the player can climax again (`actors: permit`).
  5. When someone climaxes (on `sit` or `slow`): the story goes to `after` (`director: evening-chain-bed: climax ->
     after`); her moans stop (`actors: mute`), the light goes off (`actors: unequip ... light`).
  6. After the scene ends: the light is gone and she moans again in the next scene (OStim resets both).
- Not in this example: `sequence` (needs an animation pack with OStim sequences, e.g. OStim Community Resource),
  `climax: "now"`, `equip: "strapon"`.
