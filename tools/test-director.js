#!/usr/bin/env node
// The overlay's Director (view/js/director.js) with what a beat does to the actors (view/js/actions.js,
// docs/reference.md section 9d), run in a Node sandbox with a stub bridge: no browser, no game.
//   - the ops a beat sends (faces, excitement, climax, objects, moans) and their order; a line's face;
//   - Back restores excitement and flags until a noBack beat or an onClimax jump cuts the history;
//   - a climax follows the beat's onClimax, else the story's; not while a scene move is under way;
//   - a beat's sequence: Next waits while it runs, the story goes on when it ends, and Next unlocks when it never starts;
//   - a story without the new fields sends none of the new ops (old stories play the same).
// Usage: node tools/test-director.js
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..");
const A = require(path.join(ROOT, "view/js/actions.js"));
const StandIns = require(path.join(ROOT, "view/js/stand-ins.js"));

let passed = 0, failed = 0;
function ok(cond, what, detail) {
  if (cond) { passed++; console.log("  ok   " + what); }
  else { failed++; console.log("  FAIL " + what + (detail ? "\n       " + String(detail) : "")); }
}

// ---------------------------------------------------------------- actions.js
{
  const actors = [{ formId: 20, player: true }, { formId: 0x1234 }];
  const slotOf = (w) => (w === "lydia" ? "partner" : w);
  const ops = A.ops({ climax: { lydia: "now", player: "hold" }, expression: "kiss", excitement: { lydia: 60 }, equip: { lydia: "strapon" }, unequip: { player: ["light"] }, mute: { lydia: true } }, actors, slotOf);
  ok(ops.map((o) => o.act).join(",") === "mute,unequip,equip,excitement,stall,expression,expression,climax", "ops run in order: mute, objects, excitement, hold, faces, climax now", JSON.stringify(ops));
  ok(ops[0].formId === 0x1234 && ops[3].value === 60 && ops[2].value === "strapon" && ops[7].formId === 0x1234, "per person: a cast role finds its actor", JSON.stringify(ops));
  ok(A.lineOps({ who: "lydia", text: "x", expression: "Moan" }, actors, slotOf)[0].value === "moan" && !A.lineOps({ who: "narrator", text: "x", expression: "moan" }, actors, slotOf).length,
    "a line's face plays on its speaker (lower case); not on a narrator line");
  ok(A.climaxTarget({ lydia: "a", everyone: "b" }, 0x1234, actors, slotOf) === "a" && A.climaxTarget({ lydia: "a", everyone: "b" }, 20, actors, slotOf) === "b" && A.climaxTarget({ lydia: "a" }, 20, actors, slotOf) === "",
    "onClimax: the person's own entry first, then everyone");
  ok(A.parse("excitement", 120).errors.length === 1 && A.parse("climax", { x: "later" }).errors.length === 1 && A.parse("mute", {}).errors.length === 1 && A.parse("equip", []).errors.length === 1,
    "bad values are errors: excitement out of range, an unknown climax word, nobody, an empty list");
  ok(A.describe("climax", { lydia: "hold" }, (w) => w[0].toUpperCase() + w.slice(1)) === "Lydia: climax held off" && A.describe("mute", true) === "everyone: muted", "describe in words");
}

// ---------------------------------------------------------------- the Director in a sandbox
function sandbox({ refusal } = {}) {
  const calls = [], timers = [], flags = {}, toasts = [];
  let lines = [], stage = 0;
  let now = 1000, stopSequenceDone;
  const st = { active: true, sceneId: "S1", speed: 0, auto: false, transition: false, sequence: false,
    actors: [{ formId: 20, player: true, excitement: 10, climaxes: 0 }, { formId: 0x1234, excitement: 25, climaxes: 0 }], options: [] };
  const ctx = {
    console: { log() {} },
    URLSearchParams, location: { search: "" },
    Date: { now: () => now },
    setTimeout: (fn, ms) => { timers.push({ at: now + (ms || 0), fn }); return timers.length; },
    clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    I18n: { text: (t) => t, uiWord: (k) => k },
    VN: { load(say) { lines = say; }, setRoles() {}, setAuto() {}, refresh() {}, portraitState: () => ({}), caughtUp: () => true },
    Panel: { settings: { offerReplay: true }, canStep: () => false, progress() {}, render() {}, toast: (msg) => toasts.push(msg) },
    Bridge: {
      call(op, args) {
        calls.push({ op, args: JSON.parse(JSON.stringify(args || {})) });
        if (op === "actors") (args.list || []).forEach((e) => { const a = st.actors.find((x) => x.formId === e.formId); if (a && e.act === "excitement") a.excitement = e.value; if (a && e.act === "climax") a.climaxes++; });
        if (op === "jump" || op === "navigate") st.sceneId = args.sceneId;
        if (op === "stopSequence") return new Promise((resolve) => { stopSequenceDone = resolve; });
        if (op === "requirements") return Promise.resolve(args.list.map((rq) => Object.entries(rq.flags || {}).every(([key, want]) =>
          want === ">=2" ? flags[key] >= 2 : (flags[key] || 0) === want)));
        if (op === "event" && args.kind === "end" && args.completed) stage++;
        if (op === "replay") return refusal ? Promise.reject(new Error(refusal)) : Promise.resolve({ ...st, script: args.script, replaying: true });
        if (op === "sets") {
          const before = {};
          for (const [k, v] of Object.entries(args.sets)) {
            before[k] = flags[k] || 0;
            flags[k] = typeof v === "string" ? before[k] + Number(v) : v;
          }
          return Promise.resolve({ before });
        }
        return Promise.resolve({});
      },
      log() {},
    },
  };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "view/js/actions.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "view/js/director.js"), "utf8"), ctx);
  const D = ctx.Director;
  const push = () => D.onState(JSON.parse(JSON.stringify(st)));
  const tick = (ms) => { now += ms; timers.filter((t) => t.at <= now).forEach((t) => { timers.splice(timers.indexOf(t), 1); t.fn(); }); };
  const ops = (op) => calls.filter((c) => c.op === op);
  const finishStop = () => { st.sequence = false; push(); stopSequenceDone({}); };
  return { ctx, D, st, flags, calls, toasts, get stage() { return stage; }, push, tick, ops, finishStop, lines: () => lines.map((l) => l.text).join(", "), clear: () => { calls.length = 0; } };
}

const STORY = {
  title: "T", start: "a", cast: { lydia: {} }, mute: { lydia: true }, onClimax: { everyone: "after" },
  beats: {
    a: { scene: "S1", say: [{ who: "lydia", text: "Hi.", expression: "kiss" }], excitement: { lydia: 40 }, next: "b" },
    b: { say: [{ who: "player", text: "More." }], excitement: { lydia: 80, player: 50 }, climax: { player: "hold" }, onClimax: { lydia: "c" }, next: "c" },
    c: { say: [{ who: "narrator", text: "After." }], climax: { player: "allow" }, next: "seq" },
    seq: { say: [{ who: "narrator", text: "They move." }], sequence: "OCR_FM_CaressHug", next: "after" },
    after: { say: [{ who: "narrator", text: "The end." }], end: true },
  },
};

(async () => {
  {
    const T = sandbox();
    const s = { title: "Evening walk", start: "a", beats: {
      a: { scene: "OARE_Missing", fallback: ["S-missing", "S1", "S2"], next: "b", say: [{ text: "First line." }] },
      b: { scene: "custom_missing", fallback: "S-missing", next: "c", say: [{ text: "Still here." }] },
      c: { scene: "OARE_AlsoMissing", say: [{ text: "Last line." }], end: true },
    } };
    const pack = { requires: [{ name: "Custom Pack", detect: { scene: ["custom_"] } }] };
    StandIns.resolve(s, pack, (id) => ["S1", "S2", "OARE_Installed"].includes(id));
    ok(s.beats.a.scene === "S1" && s.beats.a.sceneMissing === "OARE_Missing", "the first installed fallback wins, even in a partial pack install");
    ok(!s.beats.b.scene && !s.beats.c.scene, "a missing or uninstalled fallback leaves the beat without a scene move");
    T.ctx.OSV_SCRIPTS = { t: s };
    T.D.begin(JSON.parse(JSON.stringify(T.st)), { name: "t" });
    ok(T.lines() === "First line.", "the substituted scene keeps the original dialogue");
    T.D.forward(); T.push();
    ok(T.lines() === "Still here." && T.st.sceneId === "S1" && !T.ops("jump").length && !T.ops("navigate").length,
      "the next beat keeps the scene and reads its original dialogue");
    T.D.forward();
    ok(T.D.beatId === "c" && T.lines() === "Last line.", "the story advances through both missing beats");
    ok(T.toasts.length === 1 && /Custom Pack, Open Animations RE/.test(T.toasts[0]) && /keeps the current scene/.test(T.toasts[0]),
      "the story shows one toast naming both missing sources", T.toasts);
    const unknown = StandIns.missing({ beats: { a: { scene: "UncataloguedScene" } } }, {}, () => false);
    ok(unknown[0].source === "scene UncataloguedScene", "an unknown pack reports the actual scene ID");
  }
  {
    const T = sandbox();
    T.ctx.OSV_SCRIPTS = { t: JSON.parse(JSON.stringify(STORY)) };
    T.D.begin(JSON.parse(JSON.stringify(T.st)), { name: "t" });
    await null;
    const first = T.ops("actors");
    ok(first.length === 2 && first[0].args.list[0].act === "mute" && first[0].args.list[0].formId === 0x1234, "the story's mute applies when it starts (Lydia)", JSON.stringify(first));
    ok(first[1].args.list[0].act === "excitement" && first[1].args.list[0].value === 40, "the start beat sets Lydia's excitement to 40", JSON.stringify(first));
    T.D.lineShown(STORY.beats.a.say[0]);
    ok(T.ops("actors").length === 3 && T.ops("actors")[2].args.list[0].value === "kiss", "a line's expression plays on Lydia when it shows");
    T.push();
    T.st.actors[1].excitement = 55; T.push();   // it rose while she read
    T.clear();
    T.D.forward();   // -> b
    ok(T.D.beatId === "b" && T.ops("actors")[0].args.list.map((o) => o.act + ":" + (o.value == null ? "" : o.value)).join(",") === "excitement:80,excitement:50,stall:",
      "b: excitement 80 / 50 and the player's climax held", JSON.stringify(T.ops("actors")));
    T.push();
    T.clear();
    T.D.back();      // -> a: excitement back to what it was on entering a (Lydia 40, the player 10)
    const back = T.ops("actors")[0];
    ok(T.D.beatId === "a" && back && back.args.list.some((o) => o.formId === 0x1234 && o.value === 40) && back.args.list.some((o) => o.formId === 20 && o.value === 10),
      "Back restores each actor's excitement as it was when the earlier beat was entered", JSON.stringify(T.ops("actors")));
    T.push();
    T.D.forward();   // -> b again
    T.push();
    T.clear();
    T.st.actors[1].climaxes = 1; T.push();   // Lydia climaxes: b's onClimax -> c
    ok(T.D.beatId === "c" && !T.D.canBack() && !T.D.path.length, "Lydia's climax on b goes to b's onClimax (c) and cuts history", T.D.beatId + " " + T.D.path);
    T.D.back();
    ok(T.D.beatId === "c" && !T.ops("event").some((c) => c.args.kind === "back") && !T.ops("actors").some((c) => c.args.why === "back"), "Back cannot undo the climax jump");
    T.push();
    T.D.forward(); T.st.sequence = true; T.push();
    T.st.sequence = false; T.push();   // c -> seq -> after, without another climax
    T.D.back(); T.D.back(); T.D.back();
    ok(T.D.beatId === "c" && !T.D.canBack(), "later steps can return to the climax destination");
    T.D.goTo("b");
    T.st.actors[0].climaxes = 1; T.push();   // b's onClimax names only Lydia; the story's everyone -> after
    ok(T.D.beatId === "after" && !T.D.canBack(), "a climax b's onClimax doesn't name follows the story's onClimax and cuts history", T.D.beatId);
  }
  {
    const T = sandbox();
    T.ctx.OSV_SCRIPTS = { t: { start: "a", beats: {
      a: { next: "b" }, b: { next: "c" }, c: { noBack: true, next: "d" }, d: { end: true },
    } } };
    T.D.begin(JSON.parse(JSON.stringify(T.st)), { name: "t" });
    T.D.forward(); T.D.forward(); T.D.forward(); T.D.back(); T.D.back();
    ok(T.D.beatId === "c" && !T.D.canBack() && !T.D.path.length, "a noBack beat reached by next cuts the earlier history");
  }
  {
    const T = sandbox();
    const say = [{ who: "player", text: "One." }, { who: "player", text: "Two." }];
    T.ctx.OSV_SCRIPTS = { t: { start: "a", beats: {
      a: { scene: "S1", next: "b", sets: { result: 1 } },
      b: { noBack: false, choices: [{ next: "fail", sets: { result: "+2" } }] },
      fail: { noBack: true, scene: "S2", say, sets: { result: "+4" }, excitement: 70, next: "after" },
      after: { scene: "S3", sets: { result: "+8" }, excitement: 20, end: true },
    } } };
    T.D.begin(JSON.parse(JSON.stringify(T.st)), { name: "t" });
    T.D.forward();
    ok(T.D.canBack(), "noBack false preserves history");
    T.D.choose(0);
    ok(T.D.moving && T.D.path.join(",") === "a,b", "history is cut once the noBack beat shows");
    T.push();
    await null;
    ok(T.D.beatId === "fail" && !T.D.canBack() && !T.D.path.length && T.flags.result === 7, "a noBack beat cuts all earlier history and keeps the choice and beat flags");
    T.D.forward(); T.push();
    await null;
    T.D.back(); T.push();
    ok(T.D.beatId === "fail" && !T.D.canBack() && T.st.sceneId === "S2" && T.flags.result === 7 && T.st.actors.every((a) => a.excitement === 70),
      "Back from a later beat restores scene, flags and excitement at the noBack beat");
    T.clear(); T.D.back();
    ok(!T.calls.length && T.flags.result === 7, "trying to cross the history boundary takes no action");
  }
  {
    const T = sandbox();
    T.ctx.OSV_SCRIPTS = { t: JSON.parse(JSON.stringify(STORY)) };
    T.D.begin(JSON.parse(JSON.stringify(T.st)), { name: "t" });
    T.D.goTo("c");
    T.push();
    T.D.forward();   // -> seq
    await null;
    ok(T.D.beatId === "seq" && T.ops("sequence").length === 1 && T.ops("sequence")[0].args.id === "OCR_FM_CaressHug", "a sequence beat asks OStim to play it");
    ok(!T.D.canForward() && !T.D.canBack(), "Next and Back wait while the sequence runs");
    T.st.sequence = true; T.push(); T.tick(1000); T.push();
    ok(T.D.beatId === "seq", "still on the beat while it runs");
    T.st.sequence = false; T.push();
    ok(T.D.beatId === "after", "when the sequence ends the story goes on by itself", T.D.beatId);
  }
  {
    const T = sandbox(), { D } = T;
    T.ctx.OSV_SCRIPTS = { t: { start: "end", sets: { finished: "+1" }, beats: {
      end: { end: true, sequence: "goodbye", say: [{ text: "Goodbye." }] },
    } } };
    D.begin(T.st, { name: "t" });
    T.st.sequence = true;
    T.push();
    ok(!D.canForward(), "a terminal sequence keeps Finish and Replay disabled while playing");
    T.st.sequence = false;
    T.push();
    await new Promise(setImmediate);
    ok(D.ending() && D.canForward() && D.canReplay() && T.stage === 0 && !T.ops("stop").length,
      "a terminal sequence ends on the final line and waits for the player's decision");
    T.st.finaleReading = true;
    T.push();
    ok(!D.canReplay() && D.canForward(), "a watch finale with a finished thread keeps Finish and hides Replay");
    D.forward();
    await new Promise(setImmediate);
    ok(T.stage === 1 && T.ops("stop").length === 1, "Finish completes and closes the terminal sequence once");
  }
  for (const [ended, scene] of [[false, undefined], [false, "S1"], [false, "S2"], [true, undefined]]) {
    const T = sandbox();
    const s = JSON.parse(JSON.stringify(STORY));
    s.beats.seq.onClimax = { lydia: "fail" };
    s.beats.fail = { noBack: true, scene, sets: { result: 1 }, next: "after" };
    T.ctx.OSV_SCRIPTS = { t: s };
    T.D.begin(JSON.parse(JSON.stringify(T.st)), { name: "t" });
    T.D.forward(); T.D.forward(); T.D.forward();
    T.st.sequence = true; T.push();
    T.st.sequence = !ended; T.st.actors[1].climaxes++; T.push();
    if (!ended) {
      ok(T.ops("stopSequence").length === 1 && T.D.beatId === "seq" && T.D.busy() && !T.ops("jump").length && !T.D.canForward() && !T.D.canBack(),
        `climax waits for OStim to stop the sequence before going to ${scene || "a beat without a scene"}`);
      T.finishStop();
      await null;
      if (scene === "S2") {
        ok(T.ops("jump").length === 1 && T.D.moving, "the scene jump is sent only after the sequence stop is acknowledged");
        T.push();
      }
    } else {
      ok(!T.ops("stopSequence").length, "a sequence that already ended needs no stop call");
    }
    ok(T.D.beatId === "fail" && !T.D.canBack() && T.flags.result === 1, ended
      ? "onClimax takes priority when the same update reports the sequence ending"
      : "onClimax enters a noBack beat after stopping the sequence");
    T.st.sequence = false; T.push();
    ok(T.D.beatId === "fail" && T.D.canForward(), "the abandoned sequence cannot advance the climax destination");
    T.D.forward(); T.D.back();
    ok(T.D.beatId === "fail" && !T.D.canBack(), "Back from later beats reaches the noBack climax target");
  }
  {
    const T = sandbox();
    T.ctx.OSV_SCRIPTS = { t: JSON.parse(JSON.stringify(STORY)) };
    T.D.begin(JSON.parse(JSON.stringify(T.st)), { name: "t" });
    T.D.goTo("c");
    T.push();
    T.D.forward();   // -> seq; it never starts
    T.tick(6000);
    ok(T.D.beatId === "seq" && T.D.canForward(), "a sequence that never starts unlocks Next after 5 s");
  }
  {
    // an old story: none of the new ops; Back sends no excitement
    const T = sandbox();
    T.ctx.OSV_SCRIPTS = { old: { title: "Old", start: "a", beats: { a: { scene: "S1", say: [{ who: "player", text: "x" }], next: "b" }, b: { say: [{ who: "player", text: "y" }], end: true } } } };
    T.D.begin(JSON.parse(JSON.stringify(T.st)), { name: "old" });
    T.push(); T.D.forward(); T.push(); T.D.back();
    T.st.actors[1].climaxes = 3; T.push();
    ok(!T.ops("actors").length && !T.ops("sequence").length && T.D.beatId === "a", "an old story sends no new ops and a climax changes nothing", JSON.stringify(T.calls.map((c) => c.op)));
  }
  {
    // a climax while the scene moves to a beat: handled on arrival
    const T = sandbox();
    const s = JSON.parse(JSON.stringify(STORY));
    s.beats.b.scene = "S2";
    T.ctx.OSV_SCRIPTS = { t: s };
    T.D.begin(JSON.parse(JSON.stringify(T.st)), { name: "t" });
    T.push();
    T.D.forward();   // -> b, moving to S2
    const moving = T.D.moving;
    T.st.sceneId = "S1"; T.st.actors[1].climaxes = 1; T.push();   // the climax arrives before the move does
    ok(moving && T.D.beatId === "b" && T.D.moving, "a climax while moving waits");
    T.st.sceneId = "S2"; T.push();
    ok(T.D.beatId === "c", "... and on arrival goes to onClimax's beat", T.D.beatId);
  }
  for (const climax of ["now", "allow"]) {
    const T = sandbox();
    T.st.sceneEpoch = 42;
    T.st.script = "t-version";
    T.ctx.OSV_SCRIPTS = { "t-version": { versionOf: "t", start: "release", sets: { result: 1 }, onClimax: { player: "after" }, beats: {
      release: { climax: { player: climax }, next: "after" },
      after: { say: [{ text: "After." }], end: true },
    } } };
    T.D.begin(T.st);
    const start = T.ops("event").find((c) => c.args.kind === "start");
    const firstBeat = T.ops("event").find((c) => c.args.kind === "beat");
    ok(start?.args.sceneEpoch === 42 && T.calls.indexOf(start) < T.calls.indexOf(T.ops("actors")[0]),
      `story lifetime starts before climax "${climax}" reaches the DLL`);
    ok(start?.args.script === "t-version" && firstBeat?.args.script === "t-version" && T.calls.indexOf(start) < T.calls.indexOf(firstBeat),
      "the playing version is sent to the DLL before its first beat");
    if (climax === "allow") T.st.actors[0].climaxes++;
    T.push();
    T.tick(5000);
    ok(T.D.active && T.D.beatId === "after" && !T.ops("stop").length && !T.flags.result,
      `climax "${climax}" reaches the afterglow before ending`);
    T.D.forward();
    ok(T.ops("event").filter((c) => c.args.kind === "start").length === 1,
      "subsequent beats do not send another start");
    await new Promise(setImmediate);
    const end = T.ops("event").find((c) => c.args.kind === "end");
    ok(end?.args.completed === true && end.args.sceneEpoch === 42 && T.flags.result === 1 &&
      T.calls.indexOf(T.ops("sets")[0]) < T.calls.indexOf(end) && T.calls.indexOf(end) < T.calls.indexOf(T.ops("stop")[0]),
      `climax "${climax}" still applies the ending flags, reports completion and stops the scene in order`);
  }
  {
    const T = sandbox();
    T.st.sceneEpoch = 42;
    T.ctx.OSV_SCRIPTS = { t: STORY };
    T.D.begin(T.st, { name: "t" });
    T.st.sceneEpoch = 43;
    T.push();
    T.D.stop();
    const end = T.ops("event").find((c) => c.args.kind === "end");
    ok(end?.args.sceneEpoch === 42 && end.args.completed === false, "an interrupted story ends its original thread's lifetime");
  }
  {
    const T = sandbox(), settle = () => new Promise(setImmediate);
    const memory = { flags: { visits: ">=2" } };
    T.ctx.OSV_SCRIPTS = { t: { title: "Memory", start: "a", beats: {
      a: { sets: { visits: 2 }, say: [
        { text: "First meeting", requires: { flags: { visits: 0 } } },
        { text: "Welcome back", requires: memory },
      ], choices: [
        { text: "Introduce yourself", next: "fallback", requires: { flags: { visits: 0 } } },
        { text: "Ask about last time", next: "b", sets: { visits: "-1" }, requires: memory },
      ] },
      b: { say: [{ text: "Tell me", requires: memory }], next: [{ beat: "remember", requires: memory }, { beat: "fallback" }] },
      remember: { say: [], end: true },
      fallback: { say: [], end: true },
    } } };
    T.D.begin(T.st, { name: "t" });
    await settle();
    ok(T.lines() === "Welcome back" && T.D.choices()[0].text === "Ask about last time" && T.D.choices().length === 1,
      "beat sets are visible to both line and choice requirements");
    T.D.choose(0);
    await settle();
    ok(T.lines() === "" && T.D.canForward() && T.flags.visits === 1 && T.ops("event").some((c) => c.args.kind === "choice" && c.args.choice === 1),
      "choice sets are immediate and a hidden earlier choice does not renumber OSV_Choice");
    T.D.forward();
    await settle();
    ok(T.D.beatId === "fallback", "conditional next takes the fallback when the condition fails");
    T.D.back();
    await settle();
    T.D.back();
    await settle();
    ok(T.D.beatId === "a" && T.flags.visits === 2 && T.lines() === "Welcome back", "Back restores flags before reevaluating the earlier beat");
    T.D.choose(0);
    await settle();
    T.flags.visits = 2;
    T.D.forward();
    await settle();
    ok(T.D.beatId === "remember", "conditional next evaluates live flags and takes the first passing route");
  }
  {
    const T = sandbox(), { D } = T;
    T.st.sceneEpoch = 17;
    T.ctx.OSV_SCRIPTS = { t: { start: "start", sets: { finished: "+1" }, beats: {
      start: { sets: { visits: "+1" }, choices: [
        { text: "Original choice", next: "end", sets: { picked: "+1" }, requires: { flags: { finished: 0 } } },
        { text: "Replay choice", next: "end", sets: { picked: "+10" }, requires: { flags: { finished: 1 } } },
      ] },
      end: { end: true, then: { story: "next-story" }, sets: { endings: "+1" } },
    } } };
    D.begin(T.st, { name: "t" });
    await new Promise(setImmediate);
    ok(!D.ending() && D.choices()[0]?.text === "Original choice", "the original choice sees the original flag");
    D.choose(0);
    ok(D.ending() && D.continues() && D.canReplay(), "a chained ending offers Continue and Replay");
    T.ctx.Panel.settings.offerReplay = false;
    ok(!D.canReplay() && D.canForward(), "turning off the replay offer keeps Continue available");
    T.ctx.Panel.settings.offerReplay = true;
    await D.replay();
    await new Promise(setImmediate);
    ok(D.beatId === "start" && D.choices()[0]?.text === "Replay choice" && T.ops("replay")[0]?.args.sceneEpoch === 17,
      "replay returns to the opening beat and checks the original ending's live flags");
    const events = T.ops("event").length, sets = T.ops("sets").length;
    D.choose(0);
    ok(D.ending() && !D.continues() && !D.canReplay(), "a replay's chained ending offers only Finish");
    D.forward();
    ok(T.flags.visits === 1 && T.flags.picked === 1 && T.flags.endings === 1 && T.flags.finished === 1 &&
      T.stage === 1 && T.ops("sets").length === sets && T.ops("event").length === events &&
      T.ops("stop").length === 1 && T.ops("chain").length === 0,
      "replay writes no beat, choice, or ending flags, sends no stage-triggering events, and closes without chaining");
  }
  {
    const T = sandbox({ refusal: "furniture" }), { D } = T;
    T.ctx.OSV_SCRIPTS = { t: { start: "end", sets: { finished: "+1" }, beats: { end: { end: true } } } };
    D.begin(T.st, { name: "t" });
    await D.replay();
    await D.replay();
    ok(T.toasts.every((s) => s === "replayRefusedPlace") && T.toasts.length === 2 &&
      D.ending() && T.flags.finished === 1 && T.stage === 1 && T.ops("stop").length === 0,
      "a placement refusal leaves Finish available and repeated attempts apply the original ending once");
    D.forward();
    await new Promise(setImmediate);
    ok(T.stage === 1 && T.ops("stop").length === 1, "Finish closes the story after refusal without repeating completion");
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log("FAIL " + (e && e.stack)); process.exit(1); });
