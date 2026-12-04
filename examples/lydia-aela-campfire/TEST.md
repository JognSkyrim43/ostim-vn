# Test: Lydia and Aela: campfire

Automated: `node tools/test-examples.js` (section "campfire").

## In game

1. Journal: "Around the Fire", marker on Lydia.
2. A male player, at 20:00, with Aela within 2000 units (Jorrvaskr, or Aela as a follower): talk to Lydia, "Let's sit
   by the fire." The three-person scene starts and the lines go to Lydia and Aela.
3. Without Aela near: "Aela isn't here. Another night." Nothing changes.
4. Without Open Animations 3P Plus: the second beat plays `OStim3PStandingMFF` and `OStimVN.log` says so.
5. When the story ends the quest completes.
