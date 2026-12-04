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

### Clothes (beat `undress` / `dress`, OStimVN.dll op `clothes`)

Not run in game yet. OStim's MCM: leave "undress at start" off (the default) and "fully undress mid scene" / "partial
undressing" on (the defaults).

7. Start as in step 1, pick "Sit down with her". The beat `gloves` jumps to `OStim2PUndressGloves1MF`: she pulls her
   gloves off in the animation (OStim's own annotation does it), OStim moves on to `OStim2PUndressingHub1MF`, and only
   then the line shows. `OStimVN.log`: `jump -> OStim2PUndressGloves1MF`, then the beat. Then `sit` moves on to the kiss.
   Watch: the line must not show before the animation ends, and no "The scene could not move on" after 20 s.
8. On the chair, "talk": her boots come off. `OStimVN.log`: `clothes: undress <her name> slots 00000080`.
9. "Stay by the fire": her boots go back on (`clothes: dress ... slots 00000080`).
10. "Carry her to bed": on the bed, `sit` takes off both actors' tops, gloves and boots, `lie` the rest
    (`clothes: undress ... all`). When the scene ends, OStim puts everything back on (animated for her with OStim's
    "animate redress" on).
11. Back from `lie` to `sit`: the clothes stay off (Back doesn't undo clothes).
12. With OStim's "undress at start" on, they start undressed: the beats change nothing visible, and that is fine.
