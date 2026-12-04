# OStim NG features OStim VN doesn't use yet

What a story author would get from each, the OStim API to use, and the effort (S: a beat field and a Papyrus call;
M: DLL + page + Studio + checker; L: new runtime pieces). Ranked by what it gives stories for the work. Read from OStim
NG's source (`skse/src`, `data/Scripts/Source`) and its data docs (`SKSE/Plugins/OStim/*README.txt`).

Already used: scenes (navigate, jump, transitions), speed per beat, auto mode (waits), stop, starting with
`OThreadBuilder` (actors, dominant, furniture, start scene, undress / no undressing / no auto / no post dialogue),
furniture change (`then`), metadata (`osv:script`), clothes per beat (`undress` / `dress`, section 9c of
`docs/reference.md`), and now 1 to 7 below (section 9d). Done items are marked **done** in the table.

| # | Feature | What it gives a story | OStim API | Effort |
|---|---|---|---|---|
| 1 | **done**: Facial expressions | A face that matches the line: shy, smiling, pained, surprised. Today only the portrait changes (`emotion`) | `OActor.PlayExpression(act, name)` (names: the files in `facial expressions/`, e.g. `climax1`, `default11`; mods add more), `ClearExpression`, `SetExpressionsEnabled` | S: a line's `emotion` could also play an expression mapped per emotion, or a new `expression` field per line |
| 2 | **done**: Climax control | A story decides when: "not yet" (stall), "now" (a beat makes someone climax), and a beat that waits for it | `OActor.StallClimax` / `PermitClimax` / `Climax(act, ignoreStall)`; `OThread.StallClimax` / `PermitClimax`; event `ostim_actor_orgasm` | M: beat fields `climax: [who]`, `stallClimax: true`; the DLL already gets OStim's thread events |
| 3 | **done**: Excitement per beat | A slow start or a rush; lines that depend on it ("she's close") | `OActor.SetExcitement` / `ModifyExcitement` / `SetExcitementMultiplier`; the page already shows excitement | S for setting it (`excitement: { lydia: 60 }`); M for conditions on it |
| 4 | **done**: Climax events into the story | Go to a beat when someone climaxes (an "after" beat), or count it in flags | `ostim_actor_orgasm` / the C++ thread event (the DLL registers for them) | M: a beat's `onClimax: "<beat>"` the Director follows |
| 5 | **done**: Equip objects (strap-ons, toys, books, lights) | A story hands someone a strap-on or a book for a scene; lights for dark rooms | `OActor.EquipObject(act, type)` / `UnequipObject` / `SetObjectVariant`; types in `equip objects/` (`strapon`, `book`, `facelight`...). Scenes can also equip them themselves (`OStimEquipObject`) | S: `equip: { lydia: ["strapon"] }` like clothes |
| 6 | **done**: Sequences | A ready-made chain of scenes with timings, played as one beat (e.g. an undressing routine or AA's sequences) | `OThread.PlaySequence(thread, id, navigateTo, useFades)`; `OThread.IsInSequence` (the C++ API has it) | M: a beat field `sequence`, the Director waits until it ends |
| 7 | **done**: Moans and voice | Quiet for a tender scene, voice back on later; a mute partner for a secret scene | `OActor.Mute` / `Unmute` / `IsMuted`; voice sets per actor (`voice sets/`) | S: `mute: [who]` / `unmute` per beat |
| 8 | Auto mode per beat | "Let it play" for a while inside a story, then the story resumes | `OThread.StartAutoMode` / `StopAutoMode`, `AutoTransition(thread, type)` | M: a beat's `auto: seconds`; today the Director only waits while auto runs |
| 9 | Actor alignment | Fix a scene's offset for a pair of characters (height, heels) per story | C++ `SetActorAlignment` / `GetActorAlignment` (in `OStimVN_OStimAPI.h`) | M; mostly a player tool (OStim's own alignment menu), low value per story |
| 10 | Weapons | Keep a weapon on (a guard scene) or take them away | `OActor.RemoveWeapons` / `AddWeapons` | S, with clothes (`undress: { lydia: ["weapons"] }`) |
| 11 | Thread events of OStim's own | `ostim_event` (spank, kiss... from annotations): lines that react | mod event `ostim_event`, `OThread.CallEvent` | M |
| 12 | NPC scenes (subthreads) | Two NPCs in a scene while the player watches, with the story's lines | `OThreadBuilder` without the player; OStim sends no events to the C++ API for them today (StartScript refuses) | L |
| 13 | Intended sex / roles | Already read (`IntendedSexOnly`, slot sexes). A story can't override the player's setting | none to add | – |
| 14 | Actor scaling | OStim scales actors per scene (`scale` in scene files); nothing for a story to choose | MCM only | – |

## Done here

- Clothes per beat (`undress` / `dress`, section 9c).
- Speed per beat existed already (`speed`).
- 1 to 7 (section 9d; not tested in game yet): a line's or a beat's `expression` (an OStim expression event, or
  `none`); `climax` `hold` / `allow` / `now` per person; `excitement` per person (Back restores it); `onClimax`
  on a beat or the story (the DLL's state has each actor's climax count; the Director watches it, no new event
  needed); `equip` / `unequip`; `sequence` (Next waits on `state.sequence`, the story goes on when it ends); `mute`
  per beat or for the story. DLL ops `actors` and `sequence` (`dll/src/Scene.cpp` `ActorOps` / `PlaySequence`).
  Studio: an "Actors" row per scene step, a Face field per line, "During the story" in the story card.

## Next

8 (auto mode for a while inside a beat) and 10 (weapons, with clothes) are the next small ones. 11 (OStim's own
`ostim_event`s into lines) needs a ModEvent listener in Papyrus or the DLL.
