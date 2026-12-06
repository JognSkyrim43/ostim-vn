// Static checks on how OStim VN starts its threads (dll/papyrus/OStimVN.psc, dll/src/*.cpp): every start gives OStim a
// starting scene (else OStim asks "add actors?" and may bring a third actor into a two-person story), turns furniture on
// or off (no "use bed?"), and no start touches another mod's settings (no GlobalVariable writes, no OStimNet claim).
// usage: node tools/test-starts.js   (exit code 1 on a failure)
"use strict";
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");

let failed = 0, passed = 0;
function ok(name, cond) {
  if (cond) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}`);
}

// the body of one Papyrus function, comments dropped
function papyrusFn(src, name) {
  const m = src.match(new RegExp(`^[^\\n;]*Function ${name}\\([^\\n]*\\n([\\s\\S]*?)^EndFunction`, "mi"));
  return m ? m[1].split("\n").map((l) => l.replace(/;.*$/, "")).join("\n") : null;
}

const psc = read("dll/papyrus/OStimVN.psc");
const code = psc.split("\n").map((l) => l.replace(/;.*$/, "")).join("\n");
const startScript = papyrusFn(psc, "StartQuestScript");
ok("StartScript delegates with its public signature intact", /return StartQuestScript\(scriptId, actors, ""\)/.test(papyrusFn(psc, "StartScript") || ""));
if (startScript) {
  ok("StartScript sets a starting animation", /OThreadBuilder\.SetStartingAnimation\(b, startScene\)/.test(startScript));
  ok("StartScript falls back to OStim's own pick when the story names no start scene",
    /if startScene == "" \|\| !StartSceneFitsFurniture\(startScene, actualType\)\s+startScene = FallbackStartScene\(ordered, furnitureRef\)/.test(startScript));
  ok("StartScript sets furniture or turns it off", /SetFurniture\(/.test(startScript) && /NoFurniture\(/.test(startScript));
  ok("StartScript starts through Start and returns its thread ID",
    /return StartManaged\(b, version, "", questRun\)/.test(startScript));
  const noOpening = startScript.match(/if startScene == "" \|\| \(useType != "" && RequiredFurniture\(version\) != "" && !furnitureRef\)([\s\S]*?)return -1\s+endif/);
  ok("StartScript cancels before starting if the ordered cast has no opening or its required furniture was lost",
    !!noOpening && /OThreadBuilder\.Cancel\(b\)/.test(noOpening[1]) &&
    noOpening.index < startScript.indexOf("OThreadBuilder.SetStartingAnimation") &&
    noOpening.index < startScript.indexOf("return StartManaged(b, version"));
  ok("StartScript names unavailable animations when the opening lookup is empty",
    !!noOpening && /string missing = MissingAnimations\(version\)/.test(noOpening[1]) &&
    /Debug\.Notification\("No starting animation\. Check " \+ missing/.test(noOpening[1]));
}
const fallback = papyrusFn(psc, "FallbackStartScene");
ok("FallbackStartScene asks OStim's library for an intro, then an idle scene",
  !!fallback && /"intro"/.test(fallback) && /"idle"/.test(fallback) && /OLibrary\.GetRandomFurnitureSceneWithSceneTag/.test(fallback));
for (const fn of ["StartScriptWith", "StartScriptNearby"]) {
  const body = papyrusFn(psc, fn);
  ok(`${fn} goes through StartScript`, !!body && /return StartScript\(/.test(body) && !/OThreadBuilder\.Start\(/.test(body));
}
const managed = papyrusFn(psc, "StartManaged") || "";
ok("only StartManaged calls OThreadBuilder.Start", (code.match(/OThreadBuilder\.Start\(/g) || []).length === 1 &&
  /OThreadBuilder\.Start\(/.test(managed) && /return StartManaged\(builderID, scriptId, extraMetadata, ""\)/.test(papyrusFn(psc, "Start") || ""));
ok("StartManaged tags every thread ostimnet:ignore and uses the registered request ID for metadata and cancellation",
  /meta \+= ",ostimnet:ignore"/.test(managed) && /string runId = SetPendingScript\(scriptId, questRun\)/.test(managed) &&
  /SetMetadataCSV\(builderID, meta \+ ",osv:run=" \+ runId\)/.test(managed) && /ClearPendingScript\(runId\)/.test(managed));
const test = read("dll/src/Test.cpp");
ok("OSVTest registers a pending run and tags its own builder with that ID",
  /Scene::SetPendingScript\(name, \{\}\)/.test(test) && /"[^"\n]*osv:test,ostimnet:ignore,osv:run=" \+ run/.test(test));
ok("OStimVN.psc changes no GlobalVariable", !/\.(SetValue|SetValueInt|Mod)\(/i.test(code) && !/GlobalVariable/i.test(code));
ok("OStimVN.psc does not claim threads for OStimNet", !/OStimNet\./.test(code));

// C++: the quest/menu/spell starts call StartScript; the dev test sets a starting animation and checks it is fulfilled
const quests = read("dll/src/Quests.cpp");
const freeForEvent = quests.match(/bool FreeForEvent\(\)\s*\{([\s\S]*?)\n\s*\}/)?.[1] || "";
const playerThread = read("dll/src/Scene.cpp").match(/bool PlayerThreadRunning\(\)[^\n]*/)?.[0] || "";
ok("quest events check OStim's player thread even when its overlay is inactive",
  /Scene::PlayerThreadRunning\(\)/.test(freeForEvent) && /IsThreadValid\(g_thread->GetPlayerThreadID\(\)\)/.test(playerThread));
ok("Quests.cpp starts stories through the shared OStimVN builder with its quest token", /CallStatic\("OStimVN", "StartQuestScript"/.test(quests));
ok("Quests.cpp builds no thread of its own", !/OThreadBuilder|"Create"|createThreadBuilder/.test(quests));
const scene = read("dll/src/Scene.cpp");
ok("direct starts allocate a fresh ID and end the replaced run by its own ID",
  /const auto run = a_questRun.empty\(\) \? Scripts::NewRunId\(\) : a_questRun/.test(scene) &&
  /SendRunEnd\(g_pendingScript, g_pendingRun, -1.0f,[^\n]*\);[\s\S]*?g_pendingRun = run/.test(scene));
ok("a stale builder failure cannot clear a newer request for the same script",
  /if \(a_run.empty\(\) \|\| a_run != g_pendingRun\) return/.test(scene));
const startThread = scene.slice(scene.indexOf("void OnStart("), scene.indexOf("void Decide(", scene.indexOf("void OnStart(")));
const decide = scene.slice(scene.indexOf("void Decide(", scene.indexOf("void OnStart(")), scene.indexOf("void FinishStory("));
const endThread = scene.slice(scene.indexOf("void OnEnd("), scene.indexOf("void OnThreadEvent("));
ok("failed metadata from an older builder cannot claim the replacement pending run",
  !/g_pending/.test(startThread) &&
  /if \(a_metaOk\) \{[\s\S]*?request = key.substr\(std::strlen\(kMetaRun\)\);\s*\}\s*\}\s*const bool apiStart = !request.empty\(\) && request == g_pendingRun;/.test(decide) &&
  /g_owned = apiStart;/.test(decide));
ok("empty metadata from an unrelated thread cannot cancel a request registered during lookup",
  /if \(apiStart\) ClearPendingScript\(request\);/.test(decide) &&
  (decide.match(/ClearPendingScript\(/g) || []).length === 1 &&
  !/(?:SendRunEnd|FailRun)\([^;]*g_pending/.test(decide));
ok("a stale thread ending before its metadata arrives cannot retire a pending quest",
  /g_startSeq != seq/.test(startThread) && /\+\+g_startSeq/.test(endThread) &&
  /g_threadId.load\(\) != a_id/.test(endThread) &&
  !/(?:g_pending|FailRun|ClearPendingScript|g_startQuestRun)/.test(endThread));
const scripts = read("dll/src/Scripts.cpp");
ok("load drops notify only listeners of the run-aware event",
  /if \(a_legacy\) SendEvent\("OSV_ScriptEnd"/.test(scripts) &&
  /SendRunEnd\(script, run, -2.0f, false\)/.test(scripts));
ok("a refused quest scene reports its metadata version, preserving the run token",
  /FailRun\(questRun, g_script\)/.test(scene) && /CanStartRun\(a_questRun, script\)/.test(scene));
const selected = startScript?.indexOf("FurnishedVersion(scriptId, actors)") ?? -1;
const remembered = startScript?.indexOf("RememberQuestVersion(questRun, version)") ?? -1;
ok("a quest records a selected version before cast, builder or opening preparation can fail",
  selected >= 0 && selected < remembered && remembered < startScript.indexOf("OrderActors(") &&
  remembered < startScript.indexOf("OThreadBuilder.Create(") && remembered < startScript.indexOf("StartSceneOf(") &&
  /SelectRunScript\(a_run\.c_str\(\), Scripts::CanonicalId\(a_version\.c_str\(\)\)\)/.test(read("dll/src/Papyrus.cpp")));
const checks = quests.slice(quests.indexOf("*step = [t, step, launch, a_generation]"), quests.indexOf("const auto story = st.stories[t->next++]"));
ok("queued dialogue and effect starts carry their original save generation",
  /Guard\(\*generation, \[start, h, generation = \*generation\]/.test(quests) &&
  /Guard\(\*generation, \[start, h, player, generation = \*generation\]/.test(quests));
const topic = quests.slice(quests.indexOf("ProcessEvent(const RE::TESTopicInfoEvent*"), quests.indexOf("ProcessEvent(const RE::TESMagicEffectApplyEvent*"));
ok("storyless dialogue applies flags and refreshes gates at INFO begin in the captured save",
  /flagsAtTopicBegin = def\.stories\.empty\(\)/.test(topic) &&
  /kTopicBegin && flagsAtTopicBegin[\s\S]*Guard\(\*generation,[\s\S]*ApplySets\(sets, false\)\.empty\(\)\) RefreshGates\(\)/.test(topic) &&
  /threadID == GetCurrentThreadId\(\)\) apply\(\);\s*else .*AddTask\(std::move\(apply\)\)/.test(topic));
ok("INFO end queues the remaining effects without applying relative flags twice",
  /kTopicEnd[\s\S]*if \(flagsAtTopicBegin\) start\.onEnd\.erase\("flags"\)[\s\S]*AddTask\(g_events\.Guard\(\*generation,[\s\S]*OnStart\(start, h\.get\(\)\.get\(\), generation\)/.test(topic));
ok("preflight validates that generation before opening a menu or allocating a run",
  /g_events\.Accept\(a_generation\)[\s\S]*ShowMenu\([^;]*a_generation\)[\s\S]*PlayOrOfferFollow\([^;]*a_generation, launch\)/.test(checks) &&
  /g_events\.Accept\(g_menu->generation\)/.test(quests) && /PlayOrOfferFollow\([^;]*m\.generation, launch\)/.test(quests));
ok("a failed talk preflight queues a persistent message, and only a passing preflight can show the deferred reply",
  /if \(t->fit\.empty\(\)\) \{[\s\S]*RefuseStart\(st, t->who, t->firstWhy, a_generation\);\s*\} else \{[\s\S]*QueueReply/.test(checks) &&
  /else QueueRefusalMessage\(RefusalLine\(a_start, a_name, a_reason\), a_generation\)/.test(quests) &&
  /RE::DebugMessageBox\(text\.c_str\(\)\)/.test(quests) && !/AddSubtitle/.test(quests));
ok("quest messages wait for idle gameplay and cannot carry replies across loads",
  /CanOpenGameplayMessage\(\)[\s\S]*?RE::DialogueMenu::MENU_NAME[\s\S]*?RE::MessageBoxMenu::GetQueueSize/.test(quests) &&
  /auto continueWhenClosed = g_events\.Guard\(a_generation/.test(quests) &&
  /void OnPreLoad\(\)[\s\S]*?g_events\.SetLoading\(true\);\s*g_startMessages\.clear\(\);/.test(quests));
const meetingCast = quests.slice(quests.indexOf(" MeetingActors(const Meeting&"), quests.indexOf("void BeginFollowing("));
const locationChoice = quests.slice(quests.indexOf("void ShowWhere()"), quests.indexOf("void PlayOrOfferFollow("));
const placeChoice = quests.slice(quests.indexOf("void TryPlace()"), quests.indexOf("void CheckFollowing()"));
ok("an existing escort blocks a new location choice before the accepting reply and is checked again after acknowledgement",
  /if \(RefuseFollowConflict\(a_s, a_generation\)\) return;[\s\S]*?\*step =/.test(quests) &&
  /QueueReply\([\s\S]*?if \(RefuseFollowConflict\(t->start, a_generation\)\) return false/.test(checks) &&
  /if \(!validate\(\)\) return;[\s\S]*?g_startMessages\.push_front\(\[validate, next\]\(\) \{ if \(validate\(\)\) next\(\);/.test(quests));
ok("a failed launch queues its own talk refusal once after clearing the run, only in the captured save",
  /void FailRun[\s\S]*?WaitingFor\(a_run\)[\s\S]*?g_pending\.reset\(\);[\s\S]*?g_events\.Accept\(failed\.generation\)[\s\S]*?QueueRefusalMessage\(std::move\(failed\.refusal\), failed\.generation\)/.test(quests));
ok("Here, Follow me and Start the scene here use normal quest cast resolution to recheck the remembered actors",
  /CastWith\(a_meeting\.story, speaker\.get\(\)\)/.test(meetingCast) &&
  /find\(available, actor\.get\(\)\)/.test(meetingCast) &&
  /const auto actors = MeetingActors\(meeting\)/.test(locationChoice) &&
  /BeginFollowing\(meeting, \*actors\)/.test(locationChoice) &&
  (placeChoice.match(/MeetingActors\(meeting\)/g) || []).length === 2);
const questPreflight = papyrusFn(read("dll/papyrus/OStimVNQuestPreflight.psc"), "CheckStart") || "";
ok("quest preflight and launch use the same placement search and fall back to OStim for an incompatible opening",
  [questPreflight, startScript].every((body) => /FindFurnitureNear\(useType, ordered, FurnitureRadius\(version\)\)/.test(body.replaceAll("OStimVN.", "")) &&
    /if startScene == "" \|\| !StartSceneFitsFurniture\(startScene, actualType\)\s+startScene = FallbackStartScene\(ordered, furnitureRef\)/.test(body.replaceAll("OStimVN.", ""))) &&
  /if startScene == ""\s+return "opening"/.test(questPreflight) &&
  (quests.match(/CallStatic\("OStimVNQuestPreflight", "CheckStart"/g) || []).length === 2);
const preflightPex = require("../view/dev/studio/js/pex-read.js").parse(fs.readFileSync(path.join(root, "dll/papyrus/OStimVNQuestPreflight.pex")));
const compiledCheck = preflightPex.functions.checkstart?.calls.map((call) => call.name) || [];
ok("the shipped quest PEX checks the selected version's actual opening before offering the story",
  ["FurnishedVersion", "OrderActors", "FindFurnitureNear", "StartSceneFitsFurniture", "FallbackStartScene"].every((name) => compiledCheck.includes(name)) &&
  !compiledCheck.includes("Create"));
const followMenu = quests.slice(quests.indexOf("bool NpcActivate::Thunk("), quests.indexOf("void CheckFollowing()"));
ok("only player activation of the active VN speaker can open the follow menu outside combat and dialogue scenes",
  /a_activator == player/.test(followMenu) && /g_escort->meeting.speaker == actor->GetHandle\(\)/.test(followMenu) &&
  /Running\(FollowForm<RE::TESQuest>\(kFollowQuest\)\)/.test(followMenu) && /!actor->IsInCombat\(\)/.test(followMenu) &&
  /!InDialogueScene\(player\) && !InDialogueScene\(actor\)/.test(followMenu) && /!MeetingBusy\(\)/.test(followMenu) &&
  /kForceGreetingPlayer/.test(quests) && /return original\(a_npc, a_target, a_activator, a_activation, a_object, a_count\)/.test(followMenu));
ok("native and fallback follow actions use the same location checks and Talk resumes the original activation",
  /FollowAction\(reply.token, reply.action\)/.test(placeChoice) &&
  /FollowAction\(token, Follow::Topic\(i\)\)/.test(topic) &&
  /placeRequested = true;\s*TryPlace\(\)/.test(placeChoice) &&
  /IsMenuOpen\(RE::MessageBoxMenu::MENU_NAME\)[\s\S]*NpcActivate::original\(npc, actor.get\(\), player/.test(placeChoice) &&
  /"OStimVNQuestPreflight", "CheckStart"[\s\S]*?RefusePlace\(meeting, reason, picked\);\s*return;\s*\}\s*StopFollowing\(\)/.test(placeChoice));
const refusePlace = quests.slice(quests.indexOf("void RefusePlace("), quests.indexOf("bool Within("));
ok("placement refusals use the localized hint and the queued start message",
  /OverlayLanguage::FollowHint\(text, a_reason\)/.test(refusePlace) &&
  /QueueRefusalMessage\(std::move\(message\), a_meeting.generation\)/.test(refusePlace));
const compiled = require("../view/dev/studio/js/pex-read.js").parse(fs.readFileSync(path.join(root, "dll/papyrus/OStimVN.pex")));
const compiledManaged = compiled.functions.startmanaged?.calls.map((call) => call.name) || [];
ok("the shipped PEX records the pending request before setting metadata and starting",
  compiledManaged.indexOf("SetPendingScript") >= 0 &&
  compiledManaged.indexOf("SetPendingScript") < compiledManaged.indexOf("SetMetadataCSV") &&
  compiledManaged.indexOf("SetMetadataCSV") < compiledManaged.indexOf("Start") &&
  compiledManaged.indexOf("ClearPendingScript") > compiledManaged.indexOf("Start"));
const compiledStart = compiled.functions.startquestscript?.calls.map((call) => call.name) || [];
const recordVersion = compiledStart.indexOf("RememberQuestVersion");
ok("the shipped PEX records the chosen version before builder creation and opening-scene lookup",
  compiledStart.indexOf("FurnishedVersion") >= 0 && compiledStart.indexOf("FurnishedVersion") < recordVersion &&
  compiledStart.indexOf("Create") > recordVersion && compiledStart.indexOf("StartSceneOf") > recordVersion);
for (const [name, returns, types] of [
  ["firequestevent", "Bool", ["String", "String"]],
  ["getrunresultflag", "Int", ["String", "String", "Int"]],
  ["getrunresultinfo", "String", ["String", "String"]],
  ["rememberquestversion", "Bool", ["String", "String"]],
  ["setpendingscript", "String", ["String", "String"]],
]) {
  const f = compiled.functions[name];
  ok(`the shipped PEX declares native ${name} with the expected signature`,
    f?.native && f.returns === returns && JSON.stringify(Object.values(f.types)) === JSON.stringify(types));
}
ok("OSVTest sets a starting animation", /Builder\("SetStartingAnimation"/.test(test));
ok("OSVTest refuses actors that don't fulfil the start scene", /FulfilsStart\(actors, start\)/.test(test));
ok("OSVCall start goes through StartScriptNearby / StartScriptWith",
  /CallPapyrus\("StartScriptWith"/.test(test) && /CallPapyrus\("StartScriptNearby"/.test(test));
for (const f of fs.readdirSync(path.join(root, "dll/src")).filter((f) => /\.(cpp|h)$/.test(f))) {
  const src = read(`dll/src/${f}`);
  // OStim's settings are globals in OStim.esp (OStimAddActorsAtStart is 0xE45): read them, never write them
  ok(`${f} writes no OStim setting`, !/"OStim\.esp"\)[\s\S]{0,400}?->value\s*=[^=]/.test(src) && !/0x0*E45/i.test(src));
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
