# Test: an evening in three stories

Automated: `node tools/test-examples.js` checks the stories and that each `then` leads to a story that plays for a
man and a woman (`node tools/check-scripts.js` too).

## In the Studio

1. Start from an example > An evening in three stories > Copy to my mods. Play `evening-chain` (Man + Woman), choose
   "Sit down with her": the log says `then: evening-chain → evening-chain-chair: moves to a chair` and the chair story
   starts. Choose "Carry her to bed": the bed story starts.
2. The end beat `sit` shows a "Then:" row: the next story, "they move to a chair", "If none is near: No chair here".

## Not tested in game yet

The chain step (OStimVN.dll `Scene::Chain`, Papyrus `OStimVN.ChainMove`) has not run in game. Use a save with a male player
in a house or inn with a chair and a bed within 1500 units.

1. Select a woman in the console, `OSVCall start evening-chain`. Choose "Sit down with her".
2. The screen fades out and in (OStim's own fades, if its "use fades" setting is on); the couple is on the nearest
   chair in `OStimChair2PSittingOnLapMF` and "By the fire" plays. `OStimVN.log`: `chain: evening-chain ->
   evening-chain-chair (to a chair within 1500)`, then `chain: thread 0 plays evening-chain-chair (on the new furniture)`.
3. Choose "Carry her to bed": they move to the nearest bed, undress, and "The night" plays to its end; the scene ends.
4. Outdoors with no chair near: "Sit down with her" plays "No chair here" standing (`chain: ... the fallback`).
5. With a chair but no bed near: "Carry her to bed" shows "No bed near: the scene ends here" and the scene ends as
   usual (the actors are freed by OStim).
6. Things to watch: the cinematic camera after the move (OStim restarts its scene camera), that clothes stay as they
   were on the chair, and that `OSV_ScriptEnd` is sent with 1 for each story that leads on.
