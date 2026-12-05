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
const startScript = papyrusFn(psc, "StartScript");
ok("OStimVN.psc has StartScript", !!startScript);
if (startScript) {
  ok("StartScript sets a starting animation", /OThreadBuilder\.SetStartingAnimation\(b, startScene\)/.test(startScript));
  ok("StartScript falls back to OStim's own pick when the story names no start scene",
    /if startScene == "" \|\| !StartSceneFitsFurniture\(startScene, actualType\)\s+startScene = FallbackStartScene\(ordered, furnitureRef\)/.test(startScript));
  ok("StartScript sets furniture or turns it off", /SetFurniture\(/.test(startScript) && /NoFurniture\(/.test(startScript));
  ok("StartScript starts through Start and returns its thread ID",
    /return Start\(b, version\)/.test(startScript));
  const noOpening = startScript.match(/if startScene == "" \|\| \(useType != "" && RequiredFurniture\(version\) != "" && !furnitureRef\)([\s\S]*?)return -1\s+endif/);
  ok("StartScript cancels before starting if the ordered cast has no opening or its required furniture was lost",
    !!noOpening && /OThreadBuilder\.Cancel\(b\)/.test(noOpening[1]) &&
    noOpening.index < startScript.indexOf("OThreadBuilder.SetStartingAnimation") &&
    noOpening.index < startScript.indexOf("return Start(b, version)"));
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
ok("only Start calls OThreadBuilder.Start", (code.match(/OThreadBuilder\.Start\(/g) || []).length === 1 &&
  /OThreadBuilder\.Start\(/.test(papyrusFn(psc, "Start") || ""));
ok("Start tags every thread ostimnet:ignore", /meta \+= ",ostimnet:ignore"/.test(papyrusFn(psc, "Start") || ""));
ok("OSVTest tags its thread ostimnet:ignore", /osv:test,ostimnet:ignore/.test(read("dll/src/Test.cpp")));
ok("OStimVN.psc changes no GlobalVariable", !/\.(SetValue|SetValueInt|Mod)\(/i.test(code) && !/GlobalVariable/i.test(code));
ok("OStimVN.psc does not claim threads for OStimNet", !/OStimNet\./.test(code));

// C++: the quest/menu/spell starts call StartScript; the dev test sets a starting animation and checks it is fulfilled
const quests = read("dll/src/Quests.cpp");
const freeForEvent = quests.match(/bool FreeForEvent\(\)\s*\{([\s\S]*?)\n\s*\}/)?.[1] || "";
const playerThread = read("dll/src/Scene.cpp").match(/bool PlayerThreadRunning\(\)[^\n]*/)?.[0] || "";
ok("quest events check OStim's player thread even when its overlay is inactive",
  /Scene::PlayerThreadRunning\(\)/.test(freeForEvent) && /IsThreadValid\(g_thread->GetPlayerThreadID\(\)\)/.test(playerThread));
ok("Quests.cpp starts stories through OStimVN.StartScript", /CallStatic\("OStimVN", "StartScript"/.test(quests));
ok("Quests.cpp builds no thread of its own", !/OThreadBuilder|"Create"|createThreadBuilder/.test(quests));
const test = read("dll/src/Test.cpp");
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
