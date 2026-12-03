;BEGIN FRAGMENT CODE - Do not edit anything between this and the end comment
;NEXT FRAGMENT INDEX 1
Scriptname TIF_OSVEx_Campfire Extends TopicInfo Hidden
{End fragment of Lydia's topic "Let's sit by the fire." (example 3). Two ways to start the same scene.}

;BEGIN FRAGMENT Fragment_0
Function Fragment_0(ObjectReference akSpeakerRef)
Actor akSpeaker = akSpeakerRef as Actor
;BEGIN CODE
; find Aela by her character id (as shown on OStim VN's Characters page)
string[] ids = new string[1]
ids[0] = "Skyrim.esm|01A696"
Actor[] found = OStimVN.NearbyCharacters(ids, 2000.0)
if found.Length == 0
	akSpeaker.Say(NoAelaTopic)   ; "Aela isn't here. Another night."
	return
endif
Actor aela = found[0]

if !UseOwnBuilder
	; the shortcut: positions, dominant and no furniture come from the script's `setup`
	OStimVN.StartScriptWith("lydia-aela-campfire", akSpeaker, aela)
else
	; full control with OStim's own builder: the order of the array is OStim's positions, 0 first
	Actor[] actors = OActorUtil.ToArray(Game.GetPlayer(), akSpeaker, aela)
	int b = OThreadBuilder.Create(actors)
	if b < 0
		return
	endif
	OThreadBuilder.SetDominantActors(b, OActorUtil.ToArray(Game.GetPlayer()))
	OThreadBuilder.NoFurniture(b)
	OThreadBuilder.NoUndressing(b)
	OThreadBuilder.NoAutoMode(b)
	; OThreadBuilder.SetStartingAnimation(b, "<a three-actor scene id>")  ; with a start scene OStim asks no role question
	OStimVN.Start(b, "lydia-aela-campfire")   ; in place of OThreadBuilder.Start: tags the thread with the script
endif
;END CODE
EndFunction
;END FRAGMENT

;END FRAGMENT CODE - Do not edit anything between this and the begin comment

Topic Property NoAelaTopic Auto
bool Property UseOwnBuilder = false Auto
