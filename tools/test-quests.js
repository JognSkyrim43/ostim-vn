#!/usr/bin/env node
// Tests the quest model and the plugin writer (docs/quests.md): view/dev/studio/js/quest-core.js and esp.js.
//   - the known-good plugins (examples/jenassa-showcase and tests/fixtures, made with houseCARL, tested in game) parse, pass the lint and serialize back
//     to the same bytes, so the reader and the lint are right about real files;
//   - a quest model's plugin passes the lint (record and group sizes, the record count, masters, the light range, the
//     next object id, subrecord order, the dialogue wiring, aliases) and round-trips byte for byte;
//   - its records have the layout of the known-good ones (DIAL, INFO, DLBR, DLVW, QUST subrecords in the same order);
//   - its conditions, texts, stages and aliases read back as written; form ids stay the same on a second export;
//   - the checks catch broken models; the simulation (start -> story -> stage -> journal) does what the plugin does;
//   - creature actors and Interact starts: the pairings that fit a creature, the version the DLL would pick (type and
//     sex per slot), the prompt's conditions, and the perk / spell / effect records, compared with
//     the hand-made "Pet" perk of tests/fixtures/OSVEx_DogPetting.esp (layout and bytes);
//   - every examples/*/OStimVN/scripts/*/quests.json checks clean and its committed plugin matches a fresh build.
//   node tools/test-quests.js        exit 0 when every step passes
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const QC = require(path.join(ROOT, "view/dev/studio/js/quest-core.js"));
const Esp = require(path.join(ROOT, "view/dev/studio/js/esp.js"));

let passed = 0, failed = 0;
function ok(cond, what, extra) {
  if (cond) { passed++; console.log("  ok   " + what); }
  else { failed++; console.log("  FAIL " + what + (extra ? "\n       " + String(extra).slice(0, 2000).replace(/\n/g, "\n       ") : "")); }
}
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const errs = (l) => l.filter((x) => x.level === "error");
const show = (l) => l.map((x) => `${x.level} ${x.where}: ${x.msg}`).join("\n");

console.log("known-good plugins");
for (const f of ["examples/jenassa-showcase/OSVEx_JenassaShowcase.esp", "tests/fixtures/OSVEx_DogPetting.esp", "mcm/OStimVN.esp"]) {
  const bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, f)));
  const p = Esp.parse(bytes);
  ok(!p.errors.length, `${f}: parses`, p.errors.join("\n"));
  const l = errs(Esp.lint(p, { light: true }));
  ok(!l.length, `${f}: passes the lint`, show(l));
  ok(same(Esp.serialize(p), bytes), `${f}: serializes back to the same bytes`);
}
const good = Esp.parse(new Uint8Array(fs.readFileSync(path.join(ROOT, "examples/jenassa-showcase/OSVEx_JenassaShowcase.esp"))));
const goodLayout = {};
for (const r of good.records) if (!goodLayout[r.type]) goodLayout[r.type] = Esp.layout(r).filter((t) => t !== "VMAD");

console.log("a quest model");
const scripts = {
  "demo-evening": { title: "An evening", pairing: "MF", cast: { lydia: { id: "Skyrim.esm|0A2C8E" } }, start: "a", beats: { a: { say: [{ who: "lydia", text: "Hi." }], end: true } } },
  "demo-evening-ff": { versionOf: "demo-evening", pairing: "FF", start: "a", beats: { a: { say: [{ who: "lydia", text: "Hi." }], end: true } } },
};
const model = {
  plugin: "OSVQ_Test.esp",
  npcs: { lydia: { id: "Skyrim.esm|0A2C8E", ref: "Skyrim.esm|0A2C94", name: "Lydia", female: true, unique: true },
    serana: { id: "Dawnguard.esm|002B6C", name: "Serana", female: true, unique: true } },
  quests: {
    evening: {
      title: "An Evening with Lydia",
      stages: [
        { stage: 10, journal: "Lydia wants a word. “Later,” she said.", objectives: [{ text: "Talk to Lydia", target: "lydia" }] },
        { stage: 20, journal: "Lydia asked me to meet her after dark.", objectives: [{ text: "Meet Lydia after dark", target: "lydia" }] },
        { stage: 30, journal: "I spent the evening with Lydia.", complete: true },
      ],
      starts: [
        { id: "ask", npc: "lydia", say: "You wanted a word?", reply: "Later. After dark.", when: { stage: "10" }, onEnd: { stage: 20 } },
        { id: "evening", npc: "lydia", say: "It's dark now.", reply: "Then come.", story: "demo-evening",
          when: { stage: [">=20", "<30"], hour: [18, 4], follower: true, flags: { "demo.met": ">=1" }, pairing: "MF" }, onEnd: { stage: 30, flags: { "demo.done": 1 } } },
        { id: "serana", npc: "serana", say: "Have you seen Lydia?", reply: "She waits in Whiterun.", when: { stage: 20, pairing: "FF" }, onEnd: { flags: { "demo.met": "+1" } } },
      ],
    },
  },
};
let r = QC.check(model, { scripts });
ok(r.errors === 0, "the model checks without errors", show(r.items));

const b = Esp.build(model, { description: "test" });
const p = Esp.parse(b.bytes);
ok(!p.errors.length, "its plugin parses", p.errors.join("\n"));
const lint = Esp.lint(p, { light: true });
ok(!errs(lint).length, "its plugin passes the lint", show(lint));
ok(!lint.length, "and has no lint warnings", show(lint));
ok(same(Esp.serialize(p), b.bytes), "its plugin serializes back to the same bytes");
ok(p.tes4.header.light && same(p.tes4.header.masters, ["Skyrim.esm", "Dawnguard.esm"]), "ESL flag and masters (Skyrim.esm, Dawnguard.esm)", JSON.stringify(p.tes4.header));
ok(Math.abs(p.tes4.header.version - 1.71) < 1e-6, "HEDR 1.71");
const own = p.tes4.header.masters.length;
ok(p.records.slice(1).every((x) => x.fid >>> 24 === own && (x.fid & 0xffffff) >= 0x800 && (x.fid & 0xffffff) <= 0xfff), "every form id in this file's light range");
ok(p.tes4.header.nextObjectId === parseInt(b.model.nextFormId, 16) && p.tes4.header.nextObjectId > Math.max(...p.records.slice(1).map((x) => x.fid & 0xffffff)), "next object id above the last record, = nextFormId");
ok(b.seq.length === 4 && new DataView(b.seq.buffer).getUint32(0, true) === ((own << 24) | parseInt(b.model.quests.evening.fids.quest, 16)) >>> 0, "SEQ lists the quest");
for (const t of ["DIAL", "INFO", "DLBR", "DLVW"]) {
  const mine = p.records.find((x) => x.type === t);
  ok(mine && JSON.stringify(Esp.layout(mine)) === JSON.stringify(goodLayout[t]), `${t} has the layout of the known-good plugin`, mine && `${Esp.layout(mine)} vs ${goodLayout[t]}`);
}
{
  // QUST: the known-good one plus QSDT before each journal entry (the Creation Kit's own layout) and ALUA for an alias
  // without a placed reference
  const q = p.records.find((x) => x.type === "QUST");
  const lay = Esp.layout(q).filter((t) => t !== "QSDT").join(" ");
  ok(/^EDID FULL DNAM NEXT (INDX CNAM )+(QOBJ FNAM NNAM QSTA )+ANAM (ALST ALID FNAM (ALFR|ALUA) VTCK ALED ?)+$/.test(lay), "QUST: header, stages, objectives, aliases in order (each alias with a null VTCK, as the Creation Kit writes)", lay);
}
const words = Esp.describe(p);
const info = (id) => words.find((x) => x.type === "INFO" && x.formId.endsWith(b.model.quests.evening.starts.find((s) => s.id === id).fids.info));
const ev = info("evening");
ok(ev && ev.goodbye && ev.reply === "Then come.", "the story's reply ends the dialogue (Goodbye)");
ok(info("ask") && !info("ask").goodbye, "a talk without a story does not");
ok(ev && JSON.stringify(ev.conditions.map((c) => c.replace(/\(.*?\)/, "()"))) === JSON.stringify([
  "GetIsID() == 1", "GetPCIsSex() == 1 OR", "GetIsSex() == 1", "GetPCIsSex() == 1 OR", "GetIsSex() == 1", "GetStage() >= 20", "GetStage() < 30",
  "GetCurrentTime() >= 18 OR", "GetCurrentTime() < 4", "GetPlayerTeammate() == 1 OR", "GetFactionRank() >= 0", "GetGlobalValue() == 1"]), "the evening's conditions", ev && ev.conditions.join("\n"));
{
  const c = p.records.find((x) => x.type === "INFO" && x.fid === ((own << 24) | parseInt(b.model.quests.evening.starts[1].fids.info, 16)) >>> 0).subs.filter((s) => s.type === "CTDA").map((s) => Esp.ctda(s.data));
  ok(c[0].p1 === 0x000a2c8e && c[1].p1 === 0 && c[3].p1 === 1, "GetIsID names Lydia (Skyrim.esm 0A2C8E); MF reads male, then female");
  ok(c[10].p1 === 0x0005c84e, "GetFactionRank names CurrentFollowerFaction");
  ok((c[11].p1 >>> 24) === own && p.records.find((x) => x.fid === c[11].p1).type === "GLOB", "GetGlobalValue names the start's gate");
  ok((c[5].p1 >>> 24) === own && p.records.find((x) => x.fid === c[5].p1).type === "QUST", "GetStage names the quest");
}
const qw = words.find((x) => x.type === "QUST");
ok(qw && same(qw.stages, [10, 20, 30]) && qw.journal[0] === "Lydia wants a word. “Later,” she said." && same(qw.objectives, ["Talk to Lydia", "Meet Lydia after dark"]) && same(qw.aliases, ["Lydia"]), "the quest's stages, journal (Windows-1252 quotes), objectives and alias", JSON.stringify(qw));
{
  const q = p.records.find((x) => x.type === "QUST");
  const ix = q.subs.filter((s) => s.type === "INDX").map((s) => s.data[2]);
  ok(same(ix, [2, 0, 0]), "the first stage runs on start");
  const qs = q.subs.filter((s) => s.type === "QSDT").map((s) => s.data[0]);
  ok(same(qs, [0, 0, 1]), "the last stage completes the quest");
  const alfr = q.subs.find((s) => s.type === "ALFR");
  ok(alfr && new DataView(alfr.data.buffer, alfr.data.byteOffset).getUint32(0, true) === 0x000a2c94, "Lydia's alias is forced to her placed reference (Skyrim.esm 0A2C94)");
  const dn = q.subs.find((s) => s.type === "DNAM").data;
  ok(dn[0] === 1 && dn[2] === 50 && dn[8] === 8, "start game enabled, priority 50, side quest");
}
ok(Esp.decode(Esp.encode("“Later,” – é")) === "“Later,” – é", "Windows-1252 round trip");

console.log("form ids are kept");
{
  const again = Esp.build(b.model, { description: "test" });
  ok(same(again.bytes, b.bytes), "a second export of the saved model gives the same plugin");
  const grown = JSON.parse(JSON.stringify(b.model));
  grown.quests.evening.starts.splice(0, 0, { id: "hello", npc: "lydia", say: "Hello.", reply: "Hello." });
  const g = Esp.build(grown);
  const fidsBefore = b.model.quests.evening.starts.map((s) => s.fids.info);
  ok(same(g.model.quests.evening.starts.slice(1).map((s) => s.fids.info), fidsBefore) && g.model.quests.evening.fids.quest === b.model.quests.evening.fids.quest, "a new start gets new ids; the old ones stay");
  ok(parseInt(g.model.nextFormId, 16) > parseInt(b.model.nextFormId, 16), "nextFormId grows");
  ok(!errs(Esp.lint(Esp.parse(g.bytes))).length, "the grown plugin passes the lint");
}

console.log("the lint catches broken files");
{
  const bad = Esp.parse(b.bytes);
  bad.tes4.subs.find((s) => s.type === "HEDR").data[4] ^= 1;
  bad.tes4.header.numRecords ^= 1;
  ok(Esp.lint(bad).some((x) => /HEDR says/.test(x.msg)), "a wrong record count");
  const b2 = Esp.parse(b.bytes);
  const d = b2.records.find((x) => x.type === "DIAL");
  d.subs.reverse();
  ok(Esp.lint(b2).some((x) => /subrecord order/.test(x.msg)), "subrecords out of order");
  const b3 = Esp.parse(b.bytes);
  b3.records.find((x) => x.type === "QUST").fid = (b3.records.find((x) => x.type === "QUST").fid & 0xff000000) | 0x700;
  ok(Esp.lint(b3).some((x) => /light plugin range/.test(x.msg)), "a form id below 000800");
  const b4 = Esp.parse(b.bytes);
  const qn = b4.records.find((x) => x.type === "DLBR").subs.find((s) => s.type === "QNAM").data;
  qn[3] = 9;
  ok(Esp.lint(b4).some((x) => /points at master 9/.test(x.msg)), "a form id into a master the file doesn't have");
  const cut = b.bytes.slice(0, b.bytes.length - 3);
  ok(Esp.parse(cut).errors.length > 0, "a cut file");
}

console.log("the checks");
{
  const m2 = JSON.parse(JSON.stringify(model));
  m2.plugin = "skyrim.esp";
  m2.quests.evening.starts[1].onEnd.stage = 99;
  m2.quests.evening.starts[1].story = "nope";
  m2.quests.evening.starts[0].npc = "bob";
  m2.quests.evening.stages[0].objectives[0].target = "bob";
  const c = QC.check(m2, { scripts });
  const has = (re) => c.items.some((i) => i.level === "error" && re.test(i.msg));
  ok(has(/another plugin/) && has(/onEnd.stage 99/) && has(/story 'nope'/) && has(/actor 'bob'/) && has(/target 'bob'/), "a bad plugin name, stage, story and actor", show(c.items));
  const m3 = JSON.parse(JSON.stringify(model));
  m3.quests.evening.starts[1].when.pairing = "MM";
  const c3 = QC.check(m3, { scripts });
  ok(c3.items.some((i) => /is a woman, so "Two men" never happens/.test(i.msg)), "a pairing that can't happen with this actor", show(c3.items));
  const m4 = JSON.parse(JSON.stringify(model));
  m4.npcs.aela = { id: "Skyrim.esm|01A696", name: "Aela", female: true };
  m4.quests.evening.starts[1].npc = "aela";
  ok(QC.check(m4, { scripts }).items.some((i) => i.level === "error" && /written for skyrim.esm\|0a2c8e/i.test(i.msg)), "a story whose cast names someone else");
  const m5 = JSON.parse(JSON.stringify(model));
  delete m5.quests.evening.starts[0].onEnd;
  ok(QC.check(m5, { scripts }).items.some((i) => /nothing moves the quest to this stage/.test(i.msg) && /stage 20/.test(i.where)), "a stage nothing reaches");
}

console.log("the simulation");
{
  let s = QC.initial(model, { playerSex: "F" });
  ok(s.quests.evening.stage === 10, "the quest starts at stage 10");
  let a = QC.available(model, s, { scripts });
  const shown = (id) => a.find((x) => x.start === id).shown;
  ok(shown("ask") && !shown("evening") && !shown("serana"), "at stage 10 only 'ask' shows", JSON.stringify(a.map((x) => [x.start, x.shown, x.why])));
  s = QC.talk(model, s, "evening", "ask", "end");
  ok(s.quests.evening.stage === 20, "'ask' moves it to 20");
  let j = QC.journal(model, s)[0];
  ok(j.objectives.length === 2 && j.objectives[0].state === "done" && j.objectives[1].state === "shown", "objective 10 done, 20 shown", JSON.stringify(j));
  s.hour = 20; s.followers = { lydia: true };
  a = QC.available(model, s, { scripts });
  ok(!shown("evening") && a.find((x) => x.start === "evening").why.some((w) => /flags/.test(w)), "the evening waits for the flag", JSON.stringify(a.find((x) => x.start === "evening")));
  ok(shown("serana"), "Serana's line shows for a woman at stage 20");
  s = QC.talk(model, s, "evening", "serana", "end");
  ok(s.flags["demo.met"] === 1, "Serana's start sets the flag");
  a = QC.available(model, s, { scripts });
  ok(!shown("evening"), "the evening is for a man and a woman: not for a female player");
  s.playerSex = "M";
  a = QC.available(model, s, { scripts });
  const e = a.find((x) => x.start === "evening");
  ok(e.shown && e.version && e.version.id === "demo-evening", "a male player at 20:00 with Lydia following: the evening shows, version demo-evening", JSON.stringify(e));
  s.hour = 12;
  ok(!QC.available(model, s, { scripts }).find((x) => x.start === "evening").shown, "not at noon");
  s.hour = 2;
  ok(QC.available(model, s, { scripts }).find((x) => x.start === "evening").shown, "at 02:00 (the hours wrap past midnight)");
  const stopped = QC.talk(model, s, "evening", "evening", "stopped");
  ok(stopped.quests.evening.stage === 20, "a story that stops early changes nothing");
  s = QC.talk(model, s, "evening", "evening", "end");
  j = QC.journal(model, s)[0];
  ok(s.quests.evening.stage === 30 && j.completed && s.flags["demo.done"] === 1, "the story's end: stage 30, completed, flag set");
  ok(j.entries.length === 3 && j.objectives.every((o) => o.state === "done"), "the journal has three entries, every objective done", JSON.stringify(j));
  // the plugin's conditions and the simulation's agree: the same list drives both
  ok(QC.conditionsOf(QC.normalize(model), "evening", model.quests.evening.starts[1]).length === 12, "one list of conditions for the plugin and the simulation");
}

console.log("creature actors and Interact starts");
const cScripts = {
  "meeko-pet": { title: "A good dog", pairing: [{ sex: "F" }, { type: "canine", sex: "M" }], cast: { meeko: { id: "Skyrim.esm|0D95E9" } }, start: "a", beats: { a: { say: [{ who: "meeko", text: "Woof." }], end: true } } },
  "farkas-beast": { title: "The beast", pairing: [{ sex: "F" }, { type: "werewolf", sex: "M" }], cast: { farkas: { id: "Skyrim.esm|01A692" } }, start: "a", beats: { a: { say: [{ who: "farkas", text: "..." }], end: true } } },
  "farkas-beast-m": { versionOf: "farkas-beast", pairing: [{ type: "werewolf" }, { sex: "M" }], start: "a", beats: { a: { say: [{ who: "farkas", text: "..." }], end: true } } },
  "lydia-walk": { title: "A walk", pairing: "MF", cast: { lydia: { id: "Skyrim.esm|0A2C8E" } }, start: "a", beats: { a: { say: [{ who: "lydia", text: "Hi." }], end: true } } },
};
const cModel = {
  plugin: "OSVQ_Creatures.esp",
  npcs: { meeko: { id: "Skyrim.esm|0D95E9", name: "Meeko", female: false, unique: true, type: "canine" },
    farkas: { id: "Skyrim.esm|01A692", name: "Farkas", female: false, unique: true, type: "werewolf" },
    lydia: { id: "Skyrim.esm|0A2C8E", ref: "Skyrim.esm|0A2C94", name: "Lydia", female: true, unique: true } },
  quests: {
    friends: {
      title: "Old Friends",
      stages: [
        { stage: 10, journal: "A dog waits by the shack.", objectives: [{ text: "Pet Meeko", target: "meeko" }] },
        { stage: 20, journal: "Farkas has a secret.", objectives: [{ text: "Find Farkas after dark", target: "farkas" }] },
        { stage: 30, journal: "I know his secret now.", complete: true },
      ],
      starts: [
        { id: "pet", npc: "meeko", interact: "Pet", story: "meeko-pet", refuse: "Meeko backs away.", when: { stage: 10, pairing: "F" }, onEnd: { stage: 20, flags: { "cr.pets": "+1" } } },
        { id: "beast", npc: "farkas", interact: "Approach", story: "farkas-beast", when: { stage: 20, hour: [20, 4], flags: { "cr.pets": ">=1" } }, onEnd: { stage: 30 } },
        { id: "walk", npc: "lydia", say: "Walk with me?", reply: "Lead on.", story: "lydia-walk", when: { stage: 30, pairing: "MF" } },
      ],
    },
  },
};
{
  const c = QC.check(cModel, { scripts: cScripts });
  ok(c.errors === 0 && !c.items.some((i) => /friends start '(pet|beast)'/.test(i.where)), "a dog and a werewolf with Interact starts check clean", show(c.items));
  const bad = (f) => { const m = JSON.parse(JSON.stringify(cModel)); f(m); return QC.check(m, { scripts: cScripts }).items; };
  const talkDog = bad((m) => { const st = m.quests.friends.starts[0]; delete st.interact; st.say = "Good boy?"; st.reply = "Woof."; });
  ok(talkDog.some((i) => i.level === "error" && /Meeko \(canine\) is a creature: creatures have no dialogue menu/.test(i.msg)), "Talk to a creature is an error", show(talkDog));
  ok(bad((m) => { m.quests.friends.starts[0].when.pairing = "MF"; }).some((i) => i.level === "error" && /is a creature, so Who is the player's sex/.test(i.msg)), "a human pairing with a creature is an error");
  ok(bad((m) => { m.quests.friends.starts[2].when.pairing = "F"; }).some((i) => i.level === "error" && /is a human, so Who is one of/.test(i.msg)), "a creature pairing with a human is an error");
  ok(bad((m) => { m.quests.friends.starts[0].when.pairing = "M"; }).some((i) => i.level === "warn" && /no version for a male player with Meeko/.test(i.msg)), "a dog story with no version for a male player: a warning");
  ok(bad((m) => { m.quests.friends.starts[0].when.pairing = "M"; }).every((i) => i.level !== "error"), "and no error: it is the story's versions, not the start");
  ok(bad((m) => { delete m.npcs.farkas.type; }).some((i) => i.level === "warn" && /as a human: it would not play/.test(i.msg)), "Farkas as a human with a werewolf story: a warning to set his kind");
  ok(bad((m) => { m.quests.friends.starts[0].interact = ""; }).some((i) => i.level === "error" && /no word for the prompt/.test(i.msg)), "an Interact start needs its word");
  ok(bad((m) => { m.npcs.meeko.type = 3; }).some((i) => i.level === "error" && /not an OStim actor type name/.test(i.msg)), "a bad actor type");
  ok(bad((m) => { m.quests.friends.starts[0].say = "x"; }).some((i) => i.level === "warn" && /line and reply are not used/.test(i.msg)), "an Interact start with a line: a note");

  // the versions the DLL would pick (docs/versions.md: type and sex per slot, any order)
  ok(QC.versionFor(cScripts, "meeko-pet", "F", "M", "canine").id === "meeko-pet", "versionFor: a woman with a male dog plays meeko-pet");
  ok(QC.versionFor(cScripts, "meeko-pet", "M", "M", "canine").id === "", "versionFor: a man with a male dog: none");
  ok(QC.versionFor(cScripts, "meeko-pet", "F", "M", "npc").id === "", "versionFor: a dog story with a human: none (the slot is canine)");
  ok(QC.versionFor(cScripts, "farkas-beast", "M", "M", "werewolf").id === "farkas-beast-m", "versionFor: a man with the werewolf plays the version (slots in any order)");
  ok(QC.versionFor(cScripts, "farkas-beast", "F", "M", "werewolf").id === "farkas-beast", "versionFor: a woman with the werewolf plays the main story");
  ok(QC.versionFor(cScripts, "lydia-walk", "M", "F", "canine").id === "", "versionFor: a human story with a creature: none");

  const n = QC.normalize(cModel);
  const conds = (id) => QC.conditionsOf(n, "friends", n.quests.friends.starts.find((s) => s.id === id)).map((c) => `${c.fn}${c.or ? " OR" : ""} ${c.op} ${c.value}`);
  ok(JSON.stringify(conds("pet")) === JSON.stringify(["GetQuestRunning == 1", "GetIsID == 1", "GetDead == 0", "IsInCombat == 0", "GetPCIsSex == 1", "GetStage == 10"]), "the dog's prompt: quest running, Meeko, alive, not fighting, a female player, stage 10", conds("pet").join("\n"));
  ok(!QC.conditionsOf(n, "friends", n.quests.friends.starts[1]).some((c) => c.fn === "GetIsSex" || c.fn === "GetPCIsSex"), "Who anyone with a creature: no sex condition");
  ok(/^Interact with Meeko \(canine\): Pet \(stage 10, a female player\): story meeko-pet, then stage 20/.test(QC.describe(cModel, "friends", cModel.quests.friends.starts[0])), "describe an Interact start", QC.describe(cModel, "friends", cModel.quests.friends.starts[0]));

  // the simulation: the prompt, the version, the end
  let s = QC.initial(cModel, { playerSex: "F", hour: 22 });
  let a = QC.available(cModel, s, { scripts: cScripts });
  const pet = a.find((x) => x.start === "pet");
  ok(pet.shown && pet.how === "interact" && pet.say === "Pet" && pet.npcType === "canine" && pet.version.id === "meeko-pet", "a woman sees the Pet prompt on Meeko; it plays meeko-pet", JSON.stringify(pet));
  ok(!QC.available(cModel, Object.assign({}, s, { playerSex: "M" }), { scripts: cScripts }).find((x) => x.start === "pet").shown, "a man doesn't (Who: a woman)");
  s = QC.talk(cModel, s, "friends", "pet", "end");
  ok(s.quests.friends.stage === 20 && s.flags["cr.pets"] === 1 && s.log.includes("player: Pet (Meeko)"), "pressing it: the story ends, stage 20, the flag", JSON.stringify(s.log));
  a = QC.available(cModel, s, { scripts: cScripts });
  ok(a.find((x) => x.start === "beast").shown && a.find((x) => x.start === "beast").version.id === "farkas-beast", "at 22:00 the Approach prompt shows on Farkas (werewolf) and plays farkas-beast");
  s.playerSex = "M";
  ok(QC.available(cModel, s, { scripts: cScripts }).find((x) => x.start === "beast").version.id === "farkas-beast-m", "for a male player it plays farkas-beast-m");
  const refused = QC.talk(cModel, s, "friends", "pet", "refused");
  ok(refused.log.some((l) => /Meeko backs away/.test(l)), "a refusal says the start's line");

  // the plugin: a perk with an Activate entry per prompt, a spell and an effect each (the layout of tests/fixtures/OSVEx_DogPetting.esp)
  const cb = Esp.build(cModel, { description: "creatures" });
  const cp = Esp.parse(cb.bytes);
  const cl = Esp.lint(cp, { light: true });
  ok(!cp.errors.length && !cl.length, "the creature plugin parses and lints clean, no warnings", show(cl));
  ok(same(Esp.serialize(cp), cb.bytes), "and serializes back to the same bytes");
  ok(JSON.stringify(cp.top.map((g) => g.label)) === JSON.stringify(["GLOB", "MGEF", "SPEL", "DIAL", "QUST", "PERK", "DLBR", "DLVW"]), "top groups in the game's order", cp.top.map((g) => g.label).join(" "));
  const dog = Esp.parse(new Uint8Array(fs.readFileSync(path.join(ROOT, "tests/fixtures/OSVEx_DogPetting.esp"))));
  const dogOf = (t) => dog.records.find((x) => x.type === t), mineOf = (t) => cp.records.find((x) => x.type === t);
  for (const t of ["PERK", "SPEL", "MGEF"]) {
    const want = Esp.layout(dogOf(t)).filter((x) => x !== "VMAD").join(" "), have = Esp.layout(mineOf(t)).join(" ");
    // the creature plugin's perk has two entries: its layout is the dog's entry twice
    const want2 = t === "PERK" ? want.replace(/(PRKE.*PRKF)/, "$1 $1") : want;
    ok(have === want2, `${t} has the layout of tests/fixtures/OSVEx_DogPetting.esp (without its script)`, `${have}\nvs ${want2}`);
  }
  const subOf = (r, t) => r.subs.find((x) => x.type === t).data;
  ok(same(subOf(mineOf("MGEF"), "DATA"), subOf(dogOf("MGEF"), "DATA")), "the effect's DATA is the dog's byte for byte (script archetype, fire and forget, target actor, hidden)");
  ok(same(subOf(mineOf("SPEL"), "SPIT"), subOf(dogOf("SPEL"), "SPIT")) && same(subOf(mineOf("SPEL"), "EFIT"), subOf(dogOf("SPEL"), "EFIT")), "the spell's SPIT and EFIT are the dog's");
  ok(same(subOf(mineOf("PERK"), "DATA"), subOf(dogOf("PERK"), "DATA")), "the perk's header DATA is the dog's (hidden, one rank)");
  const entry = (r) => { const i = r.subs.findIndex((x) => x.type === "PRKE"); return r.subs.slice(i, i + 3).map((x) => [...x.data]); };
  ok(JSON.stringify(entry(mineOf("PERK"))) === JSON.stringify(entry(dogOf("PERK"))), "the entry: PRKE, DATA (Activate, Add Activate Choice, 2 condition tabs), PRKC 1 as the dog's", JSON.stringify(entry(mineOf("PERK"))));
  for (const t of ["EPFT", "EPF3"]) ok(same(subOf(mineOf("PERK"), t), subOf(dogOf("PERK"), t)), `the entry's ${t} is the dog's (a spell; Run Immediately + Replace Default)`);
  const pw = Esp.describe(cp).find((x) => x.type === "PERK");
  const spells = cp.records.filter((x) => x.type === "SPEL"), effects = cp.records.filter((x) => x.type === "MGEF");
  ok(pw.entries.length === 2 && pw.entries[0].word === "Pet" && pw.entries[1].word === "Approach", "one entry per prompt, with its word", JSON.stringify(pw));
  ok(pw.entries.every((e, i) => parseInt(e.spell, 16) === spells[i].fid && Esp.describe(cp).find((x) => x.formId === e.spell).effects[0] === effects[i].fid.toString(16).toUpperCase().padStart(8, "0")), "each entry casts its own spell, each spell carries its own effect");
  ok(pw.entries[0].conditions.every((c) => /^tab 1: /.test(c)) && pw.entries[0].conditions.length === 6, "the conditions are on the target (tab 1)", pw.entries[0].conditions.join("\n"));
  const ctdas = mineOf("PERK").subs.filter((x) => x.type === "CTDA").map((x) => Esp.ctda(x.data));
  const own2 = cp.tes4.header.masters.length, questFid = ((own2 << 24) | parseInt(cb.model.quests.friends.fids.quest, 16)) >>> 0;
  ok(ctdas[0].fn === "GetQuestRunning" && ctdas[0].p1 === questFid && ctdas[1].fn === "GetIsID" && ctdas[1].p1 === 0x0d95e9 && ctdas[2].fn === "GetDead" && ctdas[2].value === 0 && ctdas[3].fn === "IsInCombat", "GetQuestRunning names the quest, GetIsID Meeko (Skyrim.esm 0D95E9)");
  ok(ctdas.some((c) => c.fn === "GetGlobalValue" && cp.records.find((x) => x.fid === c.p1).type === "GLOB"), "the werewolf's flag gate is a global");
  ok(cb.model.quests.friends.fids.perk && cb.model.quests.friends.starts[0].fids.effect && cb.model.quests.friends.starts[0].fids.spell && !cb.model.quests.friends.starts[0].fids.info, "an Interact start gets effect and spell ids (no dialogue ids), the quest a perk id");
  ok(Esp.describe(cp).filter((x) => x.type === "DIAL").length === 1, "only the Talk to start has a dialogue topic");
  ok(same(Esp.build(cb.model, { description: "creatures" }).bytes, cb.bytes), "a second export gives the same bytes");
  // a start that changes kind keeps its old ids (unused) and gets the new ones
  const flip = JSON.parse(JSON.stringify(cb.model));
  const w = flip.quests.friends.starts[2];
  delete w.say; delete w.reply; w.interact = "Wave";
  const fb = Esp.build(flip);
  ok(fb.model.quests.friends.starts[2].fids.info === cb.model.quests.friends.starts[2].fids.info && fb.model.quests.friends.starts[2].fids.effect, "a Talk to start made Interact keeps its dialogue ids and gets an effect and spell");
  ok(!errs(Esp.lint(Esp.parse(fb.bytes))).length && Esp.describe(Esp.parse(fb.bytes)).find((x) => x.type === "PERK").entries.length === 3, "and the plugin has three entries, linted clean");
  // the lint knows the rule of AGENTS.md: an Activate entry takes 2 condition tabs
  const three = Esp.parse(cb.bytes);
  three.records.find((x) => x.type === "PERK").subs.filter((x) => x.type === "DATA")[1].data[2] = 3;
  ok(Esp.lint(three).some((x) => /Activate entry has 3 condition tabs/.test(x.msg)), "the lint catches an Activate entry with 3 condition tabs");
  const noSpell = Esp.parse(cb.bytes);
  new DataView(noSpell.records.find((x) => x.type === "PERK").subs.find((x) => x.type === "EPFD").data.buffer).setUint32(noSpell.records.find((x) => x.type === "PERK").subs.find((x) => x.type === "EPFD").data.byteOffset, questFid, true);
  ok(Esp.lint(noSpell).some((x) => /EPFD .* is a QUST, not a SPEL/.test(x.msg)), "and an entry whose spell is not a spell");
}

console.log("cooldowns and affection");
{
  const base = () => ({ plugin: "CdTest.esp", npcs: { lydia: { id: "Skyrim.esm|0A2C8E", name: "Lydia", female: true, affection: { ranks: { friend: 2, lover: 5 } } },
      dog: { name: "Any dog", type: "canine", match: { races: ["Skyrim.esm|0131EE"] } } },
    quests: { q: { title: "Q", stages: [{ stage: 10, journal: "x", objectives: [] }], starts: [
      { id: "daily", npc: "lydia", say: "Again?", reply: "Yes.", cooldown: 24, onEnd: { affection: { lydia: "+1" } } },
      { id: "once", npc: "lydia", say: "Once?", reply: "Once.", cooldown: "once", when: { affection: ">=2" }, onEnd: { affection: { lydia: 0 } } },
      { id: "low", npc: "lydia", say: "Low?", reply: "Low.", when: { affection: "<2" }, onEnd: { flags: { "t.x": 1 } } },
      { id: "pet", npc: "dog", spell: "Pet", cooldown: 6, when: { affection: ">=1" }, onEnd: { affection: { dog: "+1" } } }] } } });
  const m = base();
  ok(QC.check(m, {}).errors === 0, "a model with cooldowns and affection checks clean", show(QC.check(m, {}).items));
  // conditions: the cooldown compares its global with GameDaysPassed; affection reads the faction rank, 0 counts
  const cd = QC.conditionsOf(m, "q", m.quests.q.starts[0]).find((c) => isObjC(c.param) && c.param.cooldown);
  ok(cd && cd.op === "<=" && cd.valueGlobal === QC.GAME_DAYS, "a cooldown: GetGlobalValue(its global) <= GameDaysPassed");
  const low = QC.conditionsOf(m, "q", m.quests.q.starts[2]).filter((c) => c.fn === "GetFactionRank");
  ok(low.length === 2 && low[0].or && low[1].op === "<" && low[1].value === 0, "\"below 2\" passes an actor not yet in the faction (rank -1): OR rank < 0");
  const b = Esp.build(m), p = Esp.parse(b.bytes), d = Esp.describe(p);
  ok(!errs(Esp.lint(p)).length, "the plugin lints clean", show(errs(Esp.lint(p))));
  ok(same(Esp.serialize(p), b.bytes), "and round-trips");
  const facts = d.filter((x) => x.type === "FACT"), globs = p.records.filter((r) => r.type === "GLOB");
  ok(facts.length === 2 && facts.every((x) => /Affection$/.test(x.edid)), "a faction per actor with affection (Lydia, any dog)", JSON.stringify(facts));
  ok(globs.length === 3 && globs.every((r) => r.subs.find((s) => s.type === "FNAM").data[0] === 0x66), "a float global per start with a cooldown");
  const fact = p.records.find((r) => r.type === "FACT");
  ok(same(Esp.layout(fact), ["EDID", "FULL", "DATA", "CRVA"]) && fact.subs.find((s) => s.type === "DATA").data[0] === 1, "the faction: EDID FULL DATA (hidden) CRVA");
  const daily = d.find((x) => x.type === "INFO" && /DailyTopic/.test(x.edid));
  ok(daily && daily.conditions.some((c) => /^GetGlobalValue\(\w+\) <= global 00000039$/.test(c)), "the INFO's condition uses the global GameDaysPassed as its value", daily && daily.conditions.join("; "));
  const raw = p.records.find((r) => r.type === "INFO" && r.subs.some((s) => s.type === "CTDA" && Esp.ctda(s.data).useGlobal)).subs.find((s) => s.type === "CTDA" && Esp.ctda(s.data).useGlobal).data;
  ok((raw[0] & 0x04) && new DataView(raw.buffer, raw.byteOffset).getUint32(4, true) === 0x39 && (raw[0] & 0xe0) === Esp.OPS["<="], "CTDA bytes: flag 0x04 (use global), value = 00000039, <=");
  const spel = Esp.describe(p).find((x) => x.type === "SPEL");
  ok(p.records.find((r) => r.type === "SPEL").subs.filter((s) => s.type === "CTDA").length >= 4 && spel, "a spell start carries the cooldown and affection conditions on its effect");
  const b2 = Esp.build(b.model);
  ok(same(b2.bytes, b.bytes) && b2.model.npcs.lydia.fids.affection === b.model.npcs.lydia.fids.affection, "form ids (cooldown globals, factions) stay on a second export");
  // the lint catches a use-global condition whose value is not a global
  const bad = Esp.parse(b.bytes);
  const info = bad.records.find((r) => r.type === "INFO" && r.subs.some((s) => s.type === "CTDA" && Esp.ctda(s.data).useGlobal));
  const ct = info.subs.find((s) => s.type === "CTDA" && Esp.ctda(s.data).useGlobal);
  new DataView(ct.data.buffer, ct.data.byteOffset).setUint32(4, p.records.find((r) => r.type === "QUST").fid, true);
  ok(Esp.lint(bad).some((x) => /comparison value .* is a QUST, not a GLOB/.test(x.msg)), "the lint catches a use-global value that is not a global");
  // checks
  const c1 = base(); c1.quests.q.starts[0].cooldown = 0; c1.quests.q.starts[1].cooldown = "twice";
  ok(QC.check(c1, {}).items.filter((i) => /cooldown .* is not "once"/.test(i.msg)).length === 2, "a cooldown of 0 or a word other than once is an error");
  const c2 = base(); c2.quests.q.starts[0].onEnd = {}; c2.quests.q.starts[1].onEnd = {};
  ok(QC.check(c2, {}).items.some((i) => /nothing in this mod changes Lydia's affection/.test(i.msg)), "\"affection at least 2\" with nothing raising it: a warning");
  const c3 = base(); c3.quests.q.starts[0].onEnd.affection = { dog: "+1", nobody: 2, lydia: 300 };
  const i3 = QC.check(c3, {}).items.map((i) => i.msg).join("\n");
  ok(/'dog' is anyone of a kind/.test(i3) && /'nobody' is not one of the actors/.test(i3) && /300 is outside 0 to 100/.test(i3), "onEnd.affection: a group other than the start's actor, an unknown actor, out of range", i3);
  const c4 = base(); c4.npcs.lydia.affection = { ranks: { friend: 5, lover: 3, bestie: 2 }, lower: "yes" };
  const i4 = QC.check(c4, {}).items.map((i) => i.msg).join("\n");
  ok(/'bestie' is not friend/.test(i4) && /lover \(3\) is not above friend \(5\)/.test(i4) && /affection.lower is not true or false/.test(i4), "npcs.affection: unknown rank, out of order, a bad flag", i4);
  // the simulation: rests, comes back, affection and ranks
  let s = QC.initial(m, { hour: 20 });
  const shown = (st, id) => QC.available(m, st).find((x) => x.start === id).shown;
  s = QC.talk(m, s, "q", "daily", "end");
  ok(!shown(s, "daily") && s.affection.lydia === 1, "after its story the daily start rests; affection 1");
  s = QC.wait(s, 23);
  ok(!shown(s, "daily"), "still resting after 23 hours");
  s = QC.wait(s, 1);
  ok(shown(s, "daily") && s.day === 1 && s.hour === 20, "back after 24 hours (the next day, same hour)");
  s = QC.talk(m, s, "q", "daily", "end");
  ok(s.affection.lydia === 2 && s.ranks.lydia === 1 && shown(s, "once") && !shown(s, "low"), "affection 2: a friend; \"at least 2\" shows, \"below 2\" doesn't");
  s = QC.talk(m, s, "q", "once", "end");
  ok(s.affection.lydia === 0 && s.ranks.lydia === 1 && !shown(s, "once") && shown(s, "low"), "set to 0: the rank is not lowered (lower is off); the once start is gone");
  const ml = base(); ml.npcs.lydia.affection.lower = true;
  let sl = QC.talk(ml, QC.talk(ml, QC.initial(ml, {}), "q", "daily", "end"), "q", "daily", "end");
  sl = QC.talk(ml, sl, "q", "once", "end");
  ok(sl.ranks.lydia === 0, "with lower: true the rank falls back to acquaintance");
  const ms = base(); ms.quests.q.starts[0].story = "some-story";
  const stopped = QC.talk(ms, QC.initial(ms, {}), "q", "daily", "stopped");
  ok(stopped.affection.lydia == null && !Object.keys(stopped.cooldowns).length, "a story that stops early changes no affection and starts no cooldown");
  ok(/once a day/.test(QC.describe(m, "q", m.quests.q.starts[0])) && /affection at least 2, only once/.test(QC.describe(m, "q", m.quests.q.starts[1])), "in plain words: once a day, affection at least 2, only once", QC.describe(m, "q", m.quests.q.starts[1]));
}
function isObjC(v) { return v != null && typeof v === "object" && !Array.isArray(v); }

console.log("example packs");

for (const m of fs.readdirSync(path.join(ROOT, "examples")).sort()) {
  const sd = path.join(ROOT, "examples", m, "OStimVN", "scripts");
  if (!fs.existsSync(sd)) continue;
  for (const pk of fs.readdirSync(sd)) {
    const qf = path.join(sd, pk, "quests.json");
    if (!fs.existsSync(qf)) continue;
    const qm = JSON.parse(fs.readFileSync(qf, "utf8"));
    const sc = {};
    for (const f of fs.readdirSync(path.join(sd, pk)).filter((n) => n.endsWith(".json") && n !== "pack.json" && n !== "quests.json")) Object.assign(sc, JSON.parse(fs.readFileSync(path.join(sd, pk, f), "utf8")));
    const c = QC.check(qm, { scripts: sc });
    ok(c.errors === 0, `examples/${m}: quests.json checks`, show(c.items));
    const meta = JSON.parse(fs.readFileSync(path.join(sd, pk, "pack.json"), "utf8"));
    const built = Esp.build(qm, Esp.packOptions(meta));
    ok(JSON.stringify(built.model) === JSON.stringify(QC.normalize(qm)), `examples/${m}: quests.json has its form ids (exported)`);
    const espFile = path.join(ROOT, "examples", m, qm.plugin);
    ok(fs.existsSync(espFile) && same(new Uint8Array(fs.readFileSync(espFile)), built.bytes), `examples/${m}: ${qm.plugin} is the plugin quests.json makes`);
    const seqFile = path.join(ROOT, "examples", m, "SEQ", qm.plugin.replace(/\.[^.]+$/, ".seq"));
    ok(!built.seq.length || (fs.existsSync(seqFile) && same(new Uint8Array(fs.readFileSync(seqFile)), built.seq)), `examples/${m}: the SEQ file`);
    ok(meta.api >= 2, `examples/${m}: pack.json "api" is 2 or more (quests need OStim VN API 2)`);
  }
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
