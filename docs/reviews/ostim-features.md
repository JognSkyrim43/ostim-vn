# OStim NG features OStim VN doesn't use yet

What a story author would get from each, the OStim API to use, and the effort (S: a beat field and a Papyrus call;
M: DLL + page + Studio + checker; L: new runtime pieces). Ranked by what it gives stories for the work. Read from OStim
NG's source (`skse/src`, `data/Scripts/Source`) and its data docs (`SKSE/Plugins/OStim/*README.txt`).

Already used: scenes (navigate, jump, transitions), speed per beat, auto mode (waits), stop, starting with
`OThreadBuilder` (actors, dominant, furniture, start scene, undress / no undressing / no auto / no post dialogue),
furniture change (`then`), metadata (`osv:script`), and now clothes per beat (`undress` / `dress`, section 9c of
`docs/reference.md`).

| # | Feature | What it gives a story | OStim API | Effort |
|---|---|---|---|---|
| 1 | Facial expressions | A face that matches the line: shy, smiling, pained, surprised. Today only the portrait changes (`emotion`) | `OActor.PlayExpression(act, name)` (names: the files in `facial expressions/`, e.g. `climax1`, `default11`; mods add more), `ClearExpression`, `SetExpressionsEnabled` | S: a line's `emotion` could also play an expression mapped per emotion, or a new `expression` field per line |
| 2 | Climax control | A story decides when: "not yet" (stall), "now" (a beat makes someone climax), and a beat that waits for it | `OActor.StallClimax` / `PermitClimax` / `Climax(act, ignoreStall)`; `OThread.StallClimax` / `PermitClimax`; event `ostim_actor_orgasm` | M: beat fields `climax: [who]`, `stallClimax: true`; the DLL already gets OStim's thread events |
| 3 | Excitement per beat | A slow start or a rush; lines that depend on it ("she's close") | `OActor.SetExcitement` / `ModifyExcitement` / `SetExcitementMultiplier`; the page already shows excitement | S for setting it (`excitement: { lydia: 60 }`); M for conditions on it |
| 4 | Climax events into the story | Go to a beat when someone climaxes (an "after" beat), or count it in flags | `ostim_actor_orgasm` / the C++ thread event (the DLL registers for them) | M: a beat's `onClimax: "<beat>"` the Director follows |
| 5 | Equip objects (strap-ons, toys, books, lights) | A story hands someone a strap-on or a book for a scene; lights for dark rooms | `OActor.EquipObject(act, type)` / `UnequipObject` / `SetObjectVariant`; types in `equip objects/` (`strapon`, `book`, `facelight`...). Scenes can also equip them themselves (`OStimEquipObject`) | S: `equip: { lydia: ["strapon"] }` like clothes |
| 6 | Sequences | A ready-made chain of scenes with timings, played as one beat (e.g. an undressing routine or AA's sequences) | `OThread.PlaySequence(thread, id, navigateTo, useFades)`; `OThread.IsInSequence` (the C++ API has it) | M: a beat field `sequence`, the Director waits until it ends |
| 7 | Moans and voice | Quiet for a tender scene, voice back on later; a mute partner for a secret scene | `OActor.Mute` / `Unmute` / `IsMuted`; voice sets per actor (`voice sets/`) | S: `mute: [who]` / `unmute` per beat |
| 8 | Auto mode per beat | "Let it play" for a while inside a story, then the story resumes | `OThread.StartAutoMode` / `StopAutoMode`, `AutoTransition(thread, type)` | M: a beat's `auto: seconds`; today the Director only waits while auto runs |
| 9 | Actor alignment | Fix a scene's offset for a pair of characters (height, heels) per story | C++ `SetActorAlignment` / `GetActorAlignment` (in `OStimVN_OStimAPI.h`) | M; mostly a player tool (OStim's own alignment menu), low value per story |
| 10 | Weapons | Keep a weapon on (a guard scene) or take them away | `OActor.RemoveWeapons` / `AddWeapons` | S, with clothes (`undress: { lydia: ["weapons"] }`) |
| 11 | Thread events of OStim's own | `ostim_event` (spank, kiss... from annotations): lines that react | mod event `ostim_event`, `OThread.CallEvent` | M |
| 12 | NPC scenes (subthreads) | Two NPCs in a scene while the player watches, with the story's lines | `OThreadBuilder` without the player; OStim sends no events to the C++ API for them today (StartScript refuses) | L |
| 13 | Intended sex / roles | Already read (`IntendedSexOnly`, slot sexes). A story can't override the player's setting | none to add | – |
| 14 | Actor scaling | OStim scales actors per scene (`scale` in scene files); nothing for a story to choose | MCM only | – |

## Done here

- Clothes per beat (this change).
- Speed per beat existed already (`speed`).

## Next small ones

1 (expressions per line) and 5 (equip objects per beat) are the cheapest with the most visible result: each is a
beat or line field that maps to one Papyrus call through the DLL's `clothes`-style op (`Scene::Clothes` in
`dll/src/Scene.cpp` calls OStim's Papyrus functions with `DispatchStaticCall`; the same pattern takes `PlayExpression`
and `EquipObject`). Climax control (2 + 4) is the biggest gain for stories and needs the Director to wait on an event.
