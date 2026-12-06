ScriptName OStimVNQuestPreflight Hidden

; Quest starts check the opening before showing their reply. Use the same version selection, actor order,
; placement search and intro/idle fallback as OStimVN.StartQuestScript. Launch checks again before starting.
string Function CheckStart(string scriptId, Actor[] actors) global
	string why = OStimVN.CheckScriptGame(scriptId, actors)
	if why != ""
		return why
	endif
	string version = OStimVN.FurnishedVersion(scriptId, actors)
	if version == ""
		return "no-" + OStimVN.RequiredFurniture(OStimVN.PickVersion(scriptId, actors, true))
	endif
	Actor[] ordered = OStimVN.OrderActors(version, actors, true)
	if ordered.Length == 0
		return "cast"
	endif
	string useType = OStimVN.FurnitureType(version)
	ObjectReference furnitureRef = None
	string actualType = ""
	if useType != ""
		furnitureRef = OStimVN.FindFurnitureNear(useType, ordered, OStimVN.FurnitureRadius(version))
		if furnitureRef
			actualType = OFurniture.GetFurnitureType(furnitureRef)
		elseif OStimVN.RequiredFurniture(version) != ""
			return "no-" + useType
		endif
	endif
	string startScene = OStimVN.StartSceneOf(version)
	if startScene == "" || !OStimVN.StartSceneFitsFurniture(startScene, actualType)
		startScene = OStimVN.FallbackStartScene(ordered, furnitureRef)
	endif
	if startScene == ""
		return "opening"
	endif
	return ""
EndFunction
