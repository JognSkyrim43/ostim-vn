Scriptname OSVEx_CourtshipQuest extends Quest
{Example 2: the courtship quest. It owns the story's progress (its stages, saved with the game) and moves on when a
 chapter script ends. Stages: 10 chapter 1 ready, 20 done; 30 chapter 2 ready, 40 done; 50 chapter 3 ready, 60 done.
 Between chapters the player plays the game: a dungeon, days passing, Lydia following.}

Actor Property Lydia Auto

Event OnInit()
	RegisterForModEvent("OSV_ScriptEnd", "OnScriptEnd")
EndEvent

; mod events are dropped on load: register again (call from a player alias's OnPlayerLoadGame)
Function OnGameLoad()
	RegisterForModEvent("OSV_ScriptEnd", "OnScriptEnd")
EndFunction

; strArg: the script id; numArg: 1 = finished, 0 = left before its end
Event OnScriptEnd(string eventName, string scriptId, float finished, Form sender)
	if finished < 1.0
		return   ; the player ended the scene early: the chapter can be played again
	endif
	if scriptId == "lydia-ch1" && GetStage() < 20
		SetStage(20)
	elseif scriptId == "lydia-ch2" && GetStage() < 40
		SetStage(40)
		; the choice in chapter 2 set the flag; the story can branch on it now or later
		if OStimVN.GetFlag("lydia.honest") == 1
			Debug.Notification("Lydia seems closer to you.")
		endif
	elseif scriptId == "lydia-ch3" && GetStage() < 60
		SetStage(60)
	endif
EndEvent

; called from Lydia's dialogue fragment "Walk with me?" (any stage with a chapter ready)
Function PlayChapter()
	string chapter = "lydia-ch1"
	if GetStage() >= 50
		chapter = "lydia-ch3"
	elseif GetStage() >= 30
		chapter = "lydia-ch2"
	endif
	string why = OStimVN.CheckScript(chapter, OActorUtil.ToArray(Lydia))
	if why == ""
		OStimVN.StartScriptWith(chapter, Lydia)
	elseif why == "hour"
		Debug.Notification("Lydia: Later, my Thane. When the day's work is done.")
	elseif why == "not-follower"
		Debug.Notification("Lydia: Take me with you first.")
	endif
EndFunction
