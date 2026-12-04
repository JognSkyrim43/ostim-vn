# Test: Lydia: a night at the inn

Automated: `node tools/test-examples.js` (section "Lydia: a night at the inn") and `node tools/test-quests.js`
(section "event starts and places").

## In game

A male player with Lydia as a follower (the stories are for a man and a woman). Enable `OSVEx_InnNight.esp`.

1. Journal: "A Room for the Night", stage 10, objective "Take Lydia to an inn" with a marker on Lydia.
2. Walk into the Bannered Mare with Lydia. About 3 seconds after the load, "A room for the night" plays with no
   click. `OStimVN.log`: `quests: event 'arrive': start 'arrive' (osvex-inn / inn) fires`. The journal moves to
   stage 20.
3. Walk into a house or a shop instead: nothing happens. Walk in sneaking: nothing happens.
4. Stage 20, inside the inn: Lydia's dialogue has "Join me for a drink?"; outside the inn it doesn't.
5. Rent a room, sleep. On waking, "Morning at the inn" plays and the quest completes.
6. Close OStimNet's Configure Scene dialog with Cancel if it opens.

## Not tested in game yet

Everything here is new and was written without the game:

- The DLL's event sinks: `TESActorLocationChangeEvent` (arriving), `TESSleepStopEvent` (waking) and the 5-second
  clock for "hour" events; the 3-second delay after a load screen; skipping while a menu, a dialogue, a fight or a
  scene is on.
- `TESCondition::IsTrue` on the hidden MGEF's conditions (subject Lydia, target the player).
- The new CTDAs in game: `LocationHasKeyword` (on PlayerRef) in an inn's interior, `IsInInterior`, `IsSneaking`,
  `GetDistance` to PlayerRef, and the weather ones (`IsRaining`, `IsSnowing`, `IsPleasant`, `IsCloudy`, used only in
  the unit tests).
- That the inn's interior location keeps `LocTypeInn` (the Bannered Mare: `BanneredMareLocation`), so "at an inn"
  passes inside.
- An "hour" event (unit tests only).
- The DLL compiles (MSVC, RelWithDebInfo) but has not run in game.
