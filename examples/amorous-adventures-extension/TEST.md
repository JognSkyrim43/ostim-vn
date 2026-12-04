# Test: Aela: after the hunt (Amorous Adventures extension)

**Requires Amorous Adventures for OStim** (`SexLab-AmorousAdventures.esp`). Without it the game won't load
`OSVEx_AelaAA.esp` (a missing master).

Automated: `node tools/test-quests.js` checks quests.json, that the committed plugin is what it builds, and (section
"extending another mod") the same hooks on a made-up mod. houseCARL's error sweep of the plugin: no dangling
references, no missing masters.

## In game

Steps 2 to 6 passed in game on 2026-12-04 (`setstage SexLabAmorousAdventuresAela 50` on a test save), with the old
choices. Not tested in game yet: steps 5a to 5c (the choice between AA's scene and ours, needs the OStimVN.dll of
2026-12-05 or later), 7 and 8.

1. Enable Amorous Adventures, then this mod below it. Load a male character before Aela's romance.
2. Before Hunting The Huntress reaches stage 50: no "After the Hunt" in the journal, no new line on Aela.
3. Finish AA's Aela romance (or `setstage SexLabAmorousAdventuresAela 50` on a test save). The journal shows
   "After the Hunt", stage 10, marker on Aela. `OStimVN.log` has a "starts after" line.
4. During the day "Still hungry, huntress?" doesn't show. At 20:00 or later it does (Aela must be in
   AmorAdvLoverFaction: `getfactionrank` on her reads 1 or more).
5. Pick it: `osvex-aela-aa-after-the-hunt` plays. After the embrace three choices: "Play the new scene (OStim VN)",
   "Play the original scene (Amorous Adventures)", "Just hold her tonight". Each ends the story.
   - 5a. "Play the new scene (OStim VN)": the cowgirl scene and its lines, then the story ends. AA plays nothing.
   - 5b. Load a save from step 4 (make one before picking the line): "Play the original scene (Amorous
     Adventures)": Aela's line, the story and our OStim scene end, then within a few seconds
     AA's own scene starts with Aela (with AA's black-screen message if its setting is on). `OStimVN.log`: "the story
     ended on 'original': its ending adds" and "AmorousAdventuresLoverDialogueAela stage 50". `getstage
     AmorousAdventuresLoverDialogueAela` reads 10 afterwards (AA moves it back).
   - 5c. The same save: "Just hold her tonight": the embrace, no AA scene.
6. Stage 20, the quest completes. `getglobalvalue AmorousAdvAelaHungerTimer` reads days passed + 5.
7. A save already past AA stage 50: on load, "After the Hunt" starts.
8. Disable AA: the game reports the missing master (expected).
