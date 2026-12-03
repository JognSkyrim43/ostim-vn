# Example 4: a follower of her own

> **TODO:** the plugin is not built yet, so this example can't be played. See `TODO.md`.


A new NPC, Ingrid, from the mod's own plugin. She has a portrait pack, scripts bound to her character id, and a quest
that starts her first scene.

## Layout (the MO2 mod)

```
Ingrid (OStim VN example)/
  OSVEx_Ingrid.esp                                   the NPC (000801) and her quest (000802), made in the CK
  OStimVN/scripts/custom-follower/                   her scripts
    pack.json
    ingrid.json
  OStimVN/portraits/custom-follower/                 her portraits (docs/packs.md)
    pack.json
    OSVEx_Ingrid.esp/000801/default.png, happy.png, shy.png
  Scripts/Source/OSVEx_IngridQuest.psc
```

## Character ids

A character id is `<plugin>|<local form id, 6 hex>` of the NPC's base record: here `OSVEx_Ingrid.esp|000801`. It
stays the same when the load order changes, and for an ESL-flagged plugin it is the id inside the plugin. The
Characters page shows the id of any NPC.

## The two scripts

- `ingrid-meeting` (`trigger: "quest"`): her quest starts it at stage 10 with `OStimVN.StartScriptWith`. At its end,
  the quest sets the flag `ingrid.met` (below).
- `ingrid-chat` (`trigger: "manual"`): when the player starts any OStim scene with Ingrid by hand, and `ingrid.met` is
  set, the overlay offers **Play: Ingrid: small talk**. Its `sets` counts the chats in `ingrid.chats`.
- Lines carry an `emotion`, which picks `happy.png` or `shy.png` from her pack.

## The quest

```papyrus
Scriptname OSVEx_IngridQuest extends Quest

Event OnInit()
	RegisterForModEvent("OSV_ScriptEnd", "OnScriptEnd")
EndEvent

Event OnScriptEnd(string eventName, string scriptId, float finished, Form sender)
	if scriptId == "ingrid-meeting" && finished >= 1.0
		OStimVN.SetFlag("ingrid.met", 1)
		SetStage(20)
	endif
EndEvent
```
