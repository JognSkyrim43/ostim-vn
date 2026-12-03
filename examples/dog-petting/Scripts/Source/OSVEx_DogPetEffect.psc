Scriptname OSVEx_DogPetEffect extends ActiveMagicEffect
{Dog petting example (examples/dog-petting): the "Pet" activation on a dog casts the spell that carries this effect.
 It starts the first dog story that can play with this dog: Meeko's, the second meeting, the first meeting. When no
 OCreatures scene fits the pair (a man and a male dog, say), the player plays the solo story and the dog stays in the
 lines.}

Event OnEffectStart(Actor akTarget, Actor akCaster)
	Actor dog = akTarget
	Actor[] actors = OActorUtil.ToArray(dog)
	string[] stories = new string[3]
	stories[0] = "dogpet-meeko"    ; only with Meeko
	stories[1] = "dogpet-again"    ; after the first meeting (flag dogpet.met >= 1)
	stories[2] = "dogpet-meet"     ; the first meeting
	string why = ""
	int i = 0
	while i < stories.Length
		why = OStimVN.CheckScript(stories[i], actors)
		if why == ""
			OStimVN.StartScriptWith(stories[i], dog)
			return
		endif
		i += 1
	endwhile
	; why: the first meeting's reason. "sexes" or "scenes": no scene for this pair, so the solo story
	if why == "sexes" || why == "scenes" || why == "requirements"
		if OStimVN.CheckScript("dogpet-alone", None) == ""
			OStimVN.StartScript("dogpet-alone", None)
			return
		endif
	endif
	OStimVN.Log("dog petting: no dog story can play with " + dog.GetDisplayName() + ": " + why)
	if why == "busy"
		Debug.Notification("Not now.")
	else
		Debug.Notification(dog.GetDisplayName() + " wags its tail. (" + why + ")")
	endif
EndEvent
