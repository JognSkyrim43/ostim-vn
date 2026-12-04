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

## Known issue

- With Cinematic OStim Camera: after a move the view is OStim's plain scene camera at the player's head (it looks
  black or blurred) until the scene ends. OStim's `ChangeFurniture` ends and restarts its scene camera mode, and the
  cinematic camera keeps planning shots without taking the camera back. A story started on the chair directly films
  fine. Not fixed in OStim VN (the camera belongs to the other mod).

## Not tested in game yet

- A save made during a chained story, and `OSV_ScriptEnd` for a story that leads on when the next one can't start.
