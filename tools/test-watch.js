// Watch stories (docs/api.md section 12, docs/design/watch-scenes.md): the checker's rules, and static checks that the
// page, the DLL and the Papyrus API are wired for them. No game needed.
// usage: node tools/test-watch.js   (exit code 1 on a failure)
"use strict";
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const CheckCore = require("../view/dev/studio/js/check-core.js");

let failed = 0, passed = 0;
function ok(name, cond) { if (cond) { passed++; return; } failed++; console.log(`FAIL ${name}`); }

const L = (who, text) => ({ who, text: { en: text } });
const base = () => ({
  title: { en: "T" }, trigger: "test", watch: true, pairing: "FF",
  cast: { a: { id: "Skyrim.esm|0A2C8E" }, b: { id: "Skyrim.esm|01A696" } },
  setup: { positions: ["a", "b"] },
  start: "s",
  beats: {
    s: { scene: "OStim2PStandingCloseFF", say: [L("narrator", "n"), L("a", "x"), L("player", "thought")], choices: [{ text: { en: "Go" }, next: "e" }, { text: { en: "Leave" }, next: "l" }] },
    e: { say: [L("a", "end")], end: true },
    l: { say: [L("player", "bye")], end: true, leave: true },
  },
});
function run(mutate) {
  const s = base();
  if (mutate) mutate(s);
  const r = CheckCore.check({ w: s }, {});
  const items = r.items || [];
  return { errors: items.filter((i) => i.level === "error" || i.type === "error").map((i) => i.msg || i.message || JSON.stringify(i)), all: items };
}
const has = (list, re) => list.some((m) => re.test(m));
const flat = (r) => (r.all || []).map((i) => (i.msg || i.message || "") + " " + (i.where || ""));

{
  const r = run();
  ok("a plain watch story has no errors", r.errors.length === 0 || console.log(r.errors) );
}
{
  const r = run((s) => { s.cast.player = {}; });
  ok("a player role in a watch cast is an error", has(flat(r), /no player in the scene/));
}
{
  const r = run((s) => { s.setup.positions = ["a", "b", "player"]; });
  ok("setup.positions naming the player is an error", has(flat(r), /names the player/));
}
{
  const r = run((s) => { s.beats.s.undress = { player: "all" }; });
  ok("undress naming the player is an error", has(flat(r), /not in a watch scene/));
}
{
  const r = run((s) => { s.beats.s.climax = "now"; });
  ok("climax now on a non-end beat is an error", has(flat(r), /belongs on an end beat/));
}
{
  const r = run((s) => { s.beats.s.leave = true; });
  ok("leave on a non-end beat is an error", has(flat(r), /leave belongs on an end beat/));
}
{
  const r = run((s) => { delete s.watch; s.beats.l.leave = true; s.pairing = "MF"; s.setup.positions = ["player", "a"]; delete s.cast.b; });
  ok("leave in a player story is an error", has(flat(r), /leave is for watch stories/));
}
{
  const r = run((s) => { s.beats.s.say = [L("a", "x")]; });
  ok("a first beat without a narrator line is a warning", has(flat(r), /no narrator line/));
}
{
  const r = run((s) => { s.watch = "yes"; });
  ok("watch must be a boolean", has(flat(r), /must be true or false/));
}
{
  const r = run((s) => { s.beats.e.then = { story: "w2", join: true }; });
  ok("join to an unknown story is an error", has(flat(r), /w2|join/));
}

// the wiring
const psc = read("dll/papyrus/OStimVN.psc");
ok("Papyrus: StartWatch and StartWatchNearby exist", /Function StartWatch\(/.test(psc) && /Function StartWatchNearby\(/.test(psc));
ok("Papyrus: includePlayer = false only for watch stories", /if !includePlayer && !IsWatchScript\(scriptId\)/.test(psc));
ok("Papyrus: a watch thread gets a long duration and is handed to the DLL", /SetDuration\(b, WatchMinutes\(version\) \* 60\.0\)/.test(psc) && /BindWatch\(threadId, runId\)/.test(psc));
ok("Papyrus: the watch cast excludes the player", /OrderActors\(version, actors, !watch\)/.test(psc));
const scene = read("dll/src/Scene.cpp");
ok("DLL: watch threads are followed by mod events", /ostim_thread_scenechanged/.test(scene) && /ostim_thread_end/.test(scene));
ok("DLL: the watch camera starts and ends with the watch", /Camera::WatchBegin\(a_id\)/.test(scene) && /Camera::WatchEnd\(a_why\)/.test(scene) && /Camera::WatchEnd\("load"\)/.test(scene));
ok("DLL: a join hands the camera over", /Camera::WatchEnd\("join", true\)/.test(scene) && /Camera::AfterJoin\(partner\)/.test(scene));
ok("DLL: a watch thread stalls the climax and turns auto mode off", /SetAutoMode\(kPlugin, a_id, false\)/.test(scene) && /"stall"/.test(scene));
ok("DLL: leaving releases the climax and turns auto mode back on", /"permit"/.test(scene) && /SetAutoMode\(kPlugin, id, true\)/.test(scene));
const disp = read("dll/src/Dispatcher.cpp");
ok("Dispatcher: leave, join and endbeat", /op == "leave"/.test(disp) && /op == "join"/.test(disp) && /kind == "endbeat"/.test(disp));
const dir = read("view/js/director.js");
ok("Director: leave / join / endbeat", /"leave"/.test(dir) && /"join"/.test(dir) && /endbeat/.test(dir));
const set = read("dll/src/Settings.cpp");
ok("Settings: WatchCamera and WatchDistance are read", /watchcamera/i.test(set) && /watchdistance/i.test(set));
ok("MCM: the watch camera menu", /iWatchCamera/.test(read("mcm/MCM/Config/OStimVN/config.json")) && /iWatchCamera/.test(read("mcm/MCM/Config/OStimVN/settings.ini")));
ok("API version is 3 (packs that use watch need it)", /kApiVersion = 3/.test(read("dll/src/OSV.h")));

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
