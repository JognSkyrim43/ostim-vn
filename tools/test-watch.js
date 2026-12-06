// Watch stories (docs/api.md section 12, docs/design/watch-scenes.md): the checker's rules, and static checks that the
// page, the DLL and the Papyrus API are wired for them. No game needed.
// usage: node tools/test-watch.js   (exit code 1 on a failure)
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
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
ok("Papyrus: watch marker uses thread-local string metadata, outside the migrated CSV tags",
  /OThread\.SetMetaString\(threadId, "osv:watch", "true"\)/.test(psc) && !/meta \+= ",osv:watch"/.test(psc));
ok("Papyrus: the watch cast excludes the player", /OrderActors\(version, actors, !watch\)/.test(psc));
const scene = read("dll/src/Scene.cpp");
ok("DLL: watch threads are followed by mod events", /ostim_thread_scenechanged/.test(scene) && /ostim_thread_end/.test(scene));
ok("DLL: the watch camera starts and ends with the watch", /Camera::WatchBegin\(a_id\)/.test(scene) && /Camera::WatchEnd\(a_why,/.test(scene) && /Camera::WatchEnd\("load"\)/.test(scene));
ok("DLL: a join hands the camera over", /Camera::WatchEnd\("join", Camera::WatchExit::Join\)/.test(scene) && /Camera::AfterJoin\(partner\)/.test(scene));
const camera = read("dll/src/Camera.cpp");
const watchEnd = camera.slice(camera.indexOf("void WatchEnd("), camera.indexOf("void AfterJoin("));
ok("DLL: a player scene abandons the watch before metadata lookup and keeps its camera",
  /if \(g_watch\) AbandonWatch[^;]+;\s*const auto seq = \+\+g_startSeq/.test(scene) &&
  /playerScene \? Camera::WatchExit::PlayerScene : Camera::WatchExit::Restore/.test(scene) &&
  /if \(a_exit == WatchExit::PlayerScene\) \{[\s\S]*?g_watchChanges = \{\};[\s\S]*?return;\s*\}\s*RestoreWatchView\(\)/.test(watchEnd));
const handedOffSettings = watchEnd.slice(watchEnd.indexOf("if (a_exit == WatchExit::PlayerScene)"), watchEnd.indexOf("RestoreWatchView();"));
ok("DLL: watch handoff retains the pre-watch FOV and free-camera speed without applying them",
  /g_handedOffSettings.fovBefore = g_watchChanges.settings.fovBefore/.test(handedOffSettings) &&
  /g_handedOffSettings.freeSpeedBefore = g_watchChanges.settings.freeSpeedBefore/.test(handedOffSettings) &&
  !/RestoreSettings\(/.test(handedOffSettings));
ok("DLL: an unowned player thread can restore the saved camera settings after its end",
  /case TA::ThreadEvent::ThreadEnded:[\s\S]*?Camera::RestoreAfterPlayerScene\(\[a_id, climaxThread\]\(\) \{\s*return Climax::CurrentThread\(climaxThread\) && !g_thread->IsThreadValid\(a_id\);[\s\S]*?OnEnd/.test(scene) &&
  /void RestoreHandedOffSettings\(\)\s*\{\s*const auto settings = std::exchange\(g_handedOffSettings, \{\}\);[\s\S]*?RestoreSettings\(settings\)/.test(camera));
ok("DLL: a player-thread replacement leaves pre-watch settings pending",
  /void RestoreAfterPlayerScene\([\s\S]*?After\(migrationGraceMs,[\s\S]*?if \(isStillIdle\(\)\) RestoreHandedOffSettings\(\)/.test(camera));
const capture = scene.slice(scene.indexOf("void CaptureWatchPoses("), scene.indexOf("void ReportFailedStart("));
ok("DLL: a builder watch captures local poses regardless of earlier picks and keeps only the live cast",
  /cell->ForEachReference/.test(capture) && /Is3DLoaded\(\)/.test(capture) && !/g_pendingActors|Scripts::LastPick/.test(capture) &&
  /erase_if\(g_watchPoses,[\s\S]*?none_of\(actors,[\s\S]*?actor->GetFormID\(\) == pose.actor/.test(scene));
ok("DLL: a watch with a disabled or unavailable overlay reports a failed run before binding the quest",
  /if \(watch && !g_script.empty\(\) && \(!GetSettings\(\)\.enabled \|\| !View::Ready\(\)\)\) \{[\s\S]*?ReportFailedStart\(g_script, g_scriptRun, questRun\);\s*SelectStory\(\{\}\);\s*\}\s*if \(!g_script.empty\(\) && Quests::BindRun/.test(scene) &&
  /a_questRun.empty\(\)\) Scripts::SendRunEnd\(a_script, a_run, -1.0f\)/.test(scene));
ok("DLL: every attempted join version is arranged and sorted before it can migrate",
  /ArrangeJoin\(a_check->story, cast, a_check->watchRoles, a_check->tried\)/.test(scene) &&
  /tried\.insert\(arrangement\.id\)/.test(scene) &&
  /transform\(arrangement\.actors, std::back_inserter\(ids\)/.test(scene) &&
  /MakeFunctionArguments\(std::move\(arrangement\.actors\)/.test(scene) &&
  /if \(!pick\.why\.empty\(\)\) \{\s*check->refusal = pick\.why;\s*TryJoinVersion\(check\);/.test(scene) &&
  /MigrateWatch\(check->beat, ids, pick\)/.test(scene));
const scripts = read("dll/src/Scripts.cpp");
ok("DLL: the same version and role bindings are checked before and after migration",
  /CheckJoinVersion\(id, sorted, &roles\)/.test(scene) && /g_pendingScript = a_pick\.id/.test(scene) &&
  /CheckJoinVersion\(g_script, actors, roles\)/.test(scene) &&
  /ChooseFor\(a_version, a_actors, CastUse::Joined, a_roles, nullptr, true\)/.test(scripts) &&
  /!a_exactVersion && !sc->contains\("versionOf"\)/.test(scripts));
ok("DLL: a watch thread stalls the climax and turns auto mode off", /SetAutoMode\(kPlugin, a_id, false\)/.test(scene) && /"stall"/.test(scene));
ok("DLL: the watch enables and clears the thread-specific climax guard", /Climax::SetWatchThread\(a_id\)/.test(scene) &&
  /void ClearWatch\(\)\s*\{\s*Climax::SetWatchThread\(0\)/.test(scene));
ok("DLL: a cell exit is handled before a disappeared thread in the watch poll",
  /void WatchTick\(\)\s*\{\s*if \(WatchCellChanged\(\)\) return WatchLostSight/.test(scene));
ok("DLL: leaving releases the climax and turns auto mode back on", /"permit"/.test(scene) && /SetAutoMode\(kPlugin, id, true\)/.test(scene));
const disp = read("dll/src/Dispatcher.cpp");
ok("Dispatcher: leave, join and endbeat", /op == "leave"/.test(disp) && /op == "join"/.test(disp) && /kind == "endbeat"/.test(disp));
const joinDispatch = disp.slice(disp.indexOf('op == "join"'), disp.indexOf('op == "cursor"'));
ok("Dispatcher captures whether a join succeeded before transferring the error text",
  /const bool (\w+) = a_err\.empty\(\);\s*View::Reply\(id, \1, \1 \? json::object\(\) : json\(std::move\(a_err\)\)\)/.test(joinDispatch));
const dir = read("view/js/director.js");
ok("Director: leave / join / endbeat", /"leave"/.test(dir) && /"join"/.test(dir) && /endbeat/.test(dir));
const set = read("dll/src/Settings.cpp");
ok("Settings: WatchCamera and WatchDistance are read", /watchcamera/i.test(set) && /watchdistance/i.test(set));
ok("Settings: a shipped MCM camera default defers to the INI and the live MCM supports switching back",
  /i == 1 && Lower\(k\) == "iwatchcamera"\) continue/.test(set) && /kWatchUseIni\) return set\(s.watchCamera, g_iniWatchCamera\)/.test(set) &&
  /iWatchCamera = 4/.test(read("mcm/MCM/Config/OStimVN/settings.ini")));
ok("MCM: the watch camera menu", /iWatchCamera/.test(read("mcm/MCM/Config/OStimVN/config.json")) && /iWatchCamera/.test(read("mcm/MCM/Config/OStimVN/settings.ini")));
ok("API version is 3 (packs that use watch need it)", /kApiVersion = 3/.test(read("dll/src/OSV.h")));

// Use the same three packs in the command-line checker and mock loader.
{
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "osv-watch-api-"));
  const apis = [2, 3, 4];
  const packDir = (api) => path.join(fixture, "api-" + api);
  try {
    for (const api of apis) {
      const dir = packDir(api);
      fs.mkdirSync(dir);
      const id = "fixture-api-" + api;
      const story = api === 3 ? base() : {
        title: "Fixture", start: "end", beats: { end: { say: [L("narrator", "Done.")], end: true } },
      };
      fs.writeFileSync(path.join(dir, "pack.json"), JSON.stringify({ id, name: id, api }));
      fs.writeFileSync(path.join(dir, "story.json"), JSON.stringify({ [id]: story }));
    }
    const check = spawnSync(process.execPath, [path.join(root, "tools/check-scripts.js"), fixture], { encoding: "utf8" });
    ok("checker loads API 2 and 3 and skips API 4",
      check.status === 0 && /^2 scripts,/m.test(check.stdout) && /needs API 4; this OStim VN has API 3/.test(check.stdout));
    const mock = spawnSync("python", ["-c", [
      "import json, runpy, sys",
      "scripts = runpy.run_path(sys.argv[1])['all_scripts']",
      "scripts.__globals__['SCRIPT_DIRS'] = [sys.argv[2]]",
      "print(json.dumps(sorted(scripts())))",
    ].join("\n"), path.join(root, "tools/ui-serve.py"), fixture], { encoding: "utf8" });
    ok("mock loads API 2 and 3 and skips API 4",
      mock.status === 0 && mock.stdout.trim() === '["fixture-api-2", "fixture-api-3"]');
  } finally {
    for (const api of apis) {
      const dir = packDir(api);
      fs.rmSync(path.join(dir, "story.json"), { force: true });
      fs.rmSync(path.join(dir, "pack.json"), { force: true });
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
    }
    fs.rmdirSync(fixture);
  }
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
