;BEGIN FRAGMENT CODE - Do not edit anything between this and the end comment
;NEXT FRAGMENT INDEX 1
Scriptname TIF_OSVEx_LydiaRest Extends TopicInfo Hidden
{End fragment of Lydia's topic "Stay with me a while." (example 1, docs/api.md section 8).}

;BEGIN FRAGMENT Fragment_0
Function Fragment_0(ObjectReference akSpeakerRef)
Actor akSpeaker = akSpeakerRef as Actor
;BEGIN CODE
string why = OStimVN.CheckScript("lydia-rest", OActorUtil.ToArray(akSpeaker))
if why == ""
	OStimVN.StartScriptWith("lydia-rest", akSpeaker)
elseif why == "no-bed"
	akSpeaker.Say(NoBedTopic)            ; "Here? On the cold floor? Find us a proper bed first, my Thane."
else
	akSpeaker.Say(NotNowTopic)           ; any other reason (not a follower, ...): "Not now, my Thane."
endif
;END CODE
EndFunction
;END FRAGMENT

;END FRAGMENT CODE - Do not edit anything between this and the begin comment

Topic Property NoBedTopic Auto
Topic Property NotNowTopic Auto
