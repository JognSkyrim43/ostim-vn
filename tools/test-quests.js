#!/usr/bin/env node
// Tests the quest model and the plugin writer (docs/quests.md): view/dev/studio/js/quest-core.js and esp.js.
//   - the known-good plugins in examples/ (made with houseCARL, tested in game) parse, pass the lint and serialize back
//     to the same bytes, so the reader and the lint are right about real files;
//   - a quest model's plugin passes the lint (record and group sizes, the record count, masters, the light range, the
//     next object id, subrecord order, the dialogue wiring, aliases) and round-trips byte for byte;
//   - its records have the layout of the known-good ones (DIAL, INFO, DLBR, DLVW, QUST subrecords in the same order);
//   - its conditions, texts, stages and aliases read back as written; form ids stay the same on a second export;
//   - the checks catch broken models; the simulation (start -> story -> stage -> journal) does what the plugin does;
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
for (const f of ["examples/jenassa-showcase/OSVEx_JenassaShowcase.esp", "examples/dog-petting/OSVEx_DogPetting.esp", "mcm/OStimVN.esp"]) {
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
  ok(/^EDID FULL DNAM NEXT (INDX CNAM )+(QOBJ FNAM NNAM QSTA )+ANAM (ALST ALID FNAM (ALFR|ALUA) ALED ?)+$/.test(lay), "QUST: header, stages, objectives, aliases in order", lay);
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
  ok(has(/another plugin/) && has(/onEnd.stage 99/) && has(/story 'nope'/) && has(/person 'bob'/) && has(/target 'bob'/), "a bad plugin name, stage, story and person", show(c.items));
  const m3 = JSON.parse(JSON.stringify(model));
  m3.quests.evening.starts[1].when.pairing = "MM";
  const c3 = QC.check(m3, { scripts });
  ok(c3.items.some((i) => /is a woman, so "Two men" never happens/.test(i.msg)), "a pairing that can't happen with this person", show(c3.items));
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
