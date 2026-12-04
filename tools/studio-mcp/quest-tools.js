// The Studio MCP's quest tools (docs/quests.md): list, make and change a pack's quests.json, add starts (a line to
// pick when talking to a person, the story it plays, what changes after), preview a quest as the game would run it,
// and export the quest plugin. The model, its checks and the simulation are the Studio's (view/dev/studio/js/
// quest-core.js); the plugin writer is js/esp.js. Registered by tools.js, so the CLI (tools/osv-studio.js) has them too.
"use strict";
const fs = require("fs"), path = require("path");
const D = require("./data.js");
const QC = require("../../view/dev/studio/js/quest-core.js");
const Esp = require("../../view/dev/studio/js/esp.js");
const { UserError } = D;

const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const j = (v) => JSON.stringify(v, null, 1);
const clone = (v) => JSON.parse(JSON.stringify(v));

const questFile = (dir) => path.join(dir, "quests.json");
/** a pack's quests.json as a model, or null when the pack has none. A file that doesn't load is refused */
function loadQuests(dir) {
  const f = questFile(dir);
  if (!fs.existsSync(f)) return null;
  try { return JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, "")); }
  catch (e) { throw new UserError(`${D.relOf(f)} does not load: ${e.message}`, "fix it in a text editor (the tools never overwrite a file that doesn't load)"); }
}
function mustWrite(dir) {
  if (!D.writable(dir)) throw new UserError(`the pack '${D.relOf(dir)}' is not writable by the tools`, "copy it to out/studio/<name> first, or work in a pack under scripts/, out/ or examples/");
}
/** writes quests.json and makes sure pack.json says "api": 2 (older OStim VN versions don't know quests) */
function saveQuests(dir, model) {
  mustWrite(dir);
  D.writeAtomic(questFile(dir), D.pretty(model) + "\n");
  const pf = path.join(dir, "pack.json");
  const meta = D.readJson(pf) || { id: path.basename(dir), name: path.basename(dir) };
  if (!(Number.isInteger(meta.api) && meta.api >= 2)) { meta.api = 2; D.writeAtomic(pf, JSON.stringify(meta, null, 2) + "\n"); }
}
/** the plugin name a new quests.json gets: the pack id in CamelCase */
function defaultPlugin(pack) {
  const base = QC.camel(String(pack.id).replace(/[^A-Za-z0-9_-]+/g, "-")).replace(/[^A-Za-z0-9]/g, "") || "MyQuests";
  return `OSVQ_${base}`.slice(0, 50) + ".esp";
}
const checkOf = (pack, model) => QC.check(model, { scripts: pack.scripts });
const fmt = (r) => ({ errors: r.errors, warnings: r.warnings, items: r.items.map((i) => ({ level: i.level, where: i.where, msg: i.msg })) });
/** refuses a change that adds check errors (unless allow): the new errors, said in words */
function guard(before, after, allow, example) {
  const old = new Set(before.items.filter((i) => i.level === "error").map((i) => i.where + "|" + i.msg));
  const added = after.items.filter((i) => i.level === "error" && !old.has(i.where + "|" + i.msg));
  if (added.length && !allow) throw new UserError("the change would add check errors, so nothing was written:\n" + added.map((i) => `- ${i.where}: ${i.msg}`).join("\n"),
    'fix the arguments, or pass "allow_errors": true and fix them with a later call', example);
}

const PAIR = { any: "any", anyone: "any", mf: "MF", fm: "MF", ff: "FF", mm: "MM" };
function pairing(v, example) {
  if (v == null || v === "") return undefined;
  const p = PAIR[String(v).toLowerCase().replace(/[^a-z]/g, "")];
  if (!p) throw new UserError(`pairing '${v}' is not one of any, MF, FF, MM`, '"any" (anyone), "MF" (a man and a woman), "FF" (two women), "MM" (two men)', example);
  return p;
}
function hours(v, example) {
  if (v == null || v === "") return undefined;
  if (typeof v === "string") { const m = /^\s*(\d{1,2})(?::00)?\s*-\s*(\d{1,2})(?::00)?\s*$/.exec(v); if (m) v = [+m[1], +m[2]]; }
  if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === "number" && x >= 0 && x <= 24)) throw new UserError(`hour ${JSON.stringify(v)} is not [from, to]`, 'e.g. [18, 4] (6 pm to 4 am) or "18-4"', example);
  return v;
}

/** the person a name, key or id means: one of the model's people, else a character from the game's list (added) */
async function person(model, q, character, example) {
  if (typeof q !== "string" || !q.trim()) throw new UserError("a person is missing", 'give a name ("Jenassa") or a character id ("Skyrim.esm|0B9982")', example);
  const s = q.trim(), low = s.toLowerCase();
  for (const [k, n] of Object.entries(model.npcs)) if (k === low || (n && ((n.name || "").toLowerCase() === low || (n.id || "").toLowerCase() === low))) return k;
  const c = await character(s, example);
  if (!c || !c.id || !QC.CHAR.test(c.id)) throw new UserError(`'${s}' is not a character`, "search with list_characters and give the id", example);
  let key = String(c.name || s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!/^[a-z]/.test(key)) key = "npc-" + key;
  key = key.slice(0, 28) || "npc";
  let k = key, n = 2;
  while (model.npcs[k]) k = key + "-" + n++;
  const npc = { id: c.id, name: c.name || s };
  if (c.ref) npc.ref = c.ref;
  if (typeof c.female === "boolean") npc.female = c.female;
  if (typeof c.unique === "boolean") npc.unique = c.unique;
  model.npcs[k] = npc;
  return k;
}
async function stagesArg(model, list, character, example) {
  if (!Array.isArray(list)) throw new UserError("stages must be a list", '[{"stage": 10, "journal": "...", "objectives": [{"text": "Talk to Jenassa", "target": "Jenassa"}]}]', example);
  const out = [];
  for (const [i, s] of list.entries()) {
    if (!isObj(s)) throw new UserError(`stage ${i} is not an object`, '{"stage": 10, "journal": "..."}', example);
    const st = { stage: s.stage, journal: s.journal == null ? "" : String(s.journal) };
    if (s.complete) st.complete = true;
    st.objectives = [];
    for (const o of s.objectives || []) {
      const ob = typeof o === "string" ? { text: o } : isObj(o) ? { text: o.text } : null;
      if (!ob) throw new UserError(`stage ${s.stage}: an objective is not text or { text, target }`, '{"text": "Talk to Jenassa", "target": "Jenassa"}', example);
      if (isObj(o) && o.target) ob.target = await person(model, String(o.target), character, example);
      if (isObj(o) && Number.isInteger(o.index)) ob.index = o.index;
      st.objectives.push(ob);
    }
    for (const k of Object.keys(s)) if (!["stage", "journal", "complete", "objectives"].includes(k)) throw new UserError(`stage ${s.stage}: unknown field '${k}'`, "a stage has stage, journal, objectives and complete", example);
    out.push(st);
  }
  return out;
}
/** keeps the form ids and objective indexes a stage list had (same stage number, same objective text) */
function keepIndexes(oldStages, stages) {
  for (const s of stages) {
    const o = (oldStages || []).find((x) => isObj(x) && x.stage === s.stage);
    if (!o) continue;
    for (const ob of s.objectives) {
      if (ob.index != null) continue;
      const same = (o.objectives || []).find((x) => isObj(x) && x.text === ob.text && x.index != null);
      if (same) ob.index = same.index;
    }
  }
  return stages;
}

function summary(pack, model) {
  const m = QC.normalize(model);
  return {
    pack: pack.rel, plugin: m.plugin,
    people: Object.entries(m.npcs).map(([k, n]) => ({ key: k, name: n.name, id: n.id, ref: n.ref, female: n.female })),
    quests: Object.entries(m.quests).map(([qk, q]) => ({
      quest: qk, title: q.title, type: q.type || "side", starts_with_game: q.startsWithGame !== false,
      stages: QC.stagesOf(q).map((s) => ({ stage: s.stage, journal: s.journal, complete: s.complete || undefined, objectives: s.objectives.length ? s.objectives.map((o) => o.text + (o.target ? ` (${QC.npcName(m, o.target)})` : "")) : undefined })),
      starts: q.starts.map((st) => ({ id: st.id, in_words: QC.describe(m, qk, st), say: st.say, reply: st.reply, story: st.story || undefined })),
    })),
    check: fmt(checkOf(pack, model)),
  };
}

/** the quest items for the check tool (an empty list when the pack has no quests.json) */
function questItems(dir, pack) {
  let model;
  try { model = loadQuests(dir); } catch (e) { return [{ level: "error", where: `${pack.rel}/quests.json`, msg: e.message, scriptId: "", beatId: "" }]; }
  if (!model) return [];
  const out = checkOf(pack, model).items.map((i) => ({ level: i.level, where: `quests.json: ${i.where}`, msg: i.msg, scriptId: "", beatId: "", quest: i.quest || undefined, start: i.start || undefined }));
  const meta = D.readJson(path.join(dir, "pack.json")) || {};
  if (!(Number.isInteger(meta.api) && meta.api >= 2)) out.push({ level: "error", where: `${pack.rel}/pack.json`, msg: 'the pack has quests: set "api": 2 (export_esp and the quest tools set it)', scriptId: "", beatId: "" });
  return out;
}

/** the mod folder a pack's plugin goes to: <mod>/OStimVN/scripts/<pack> -> <mod>, else out/studio-mods/<pack id> */
function modRoot(dir, pack) {
  const up = path.resolve(dir, "..", "..", "..");
  if (path.basename(path.dirname(dir)).toLowerCase() === "scripts" && path.basename(path.resolve(dir, "..", "..")).toLowerCase() === "ostimvn") return up;
  return path.join(D.ROOT, "out", "studio-mods", pack.id);
}

module.exports = function register(tool, h) {
  const { P, packDir, character } = h;
  const QUEST = { type: "string", description: 'the quest key: short, lower-case, e.g. "coin"' };
  const ALLOW = { type: "boolean", description: "keep a change that adds check errors (a later call fixes them). Default false: such changes are refused" };

  tool("list_quests", "List a pack's quests (its quests.json, docs/quests.md): the people, each quest's stages with journal text and objectives, its starts in plain words, and the check result.\n" +
    'Example: {"pack": "my-stories"}. Leave out "pack" to list every pack that has quests.',
    { pack: P }, [],
    async (a) => {
      const dirs = a.pack ? [packDir(a, { pack: "my-stories" })] : D.listPacks().filter((d) => fs.existsSync(questFile(d)));
      const out = dirs.map((d) => { const pack = D.loadPack(d), m = loadQuests(d); return m ? summary(pack, m) : { pack: pack.rel, quests: [], note: "no quests yet: new_quest makes the first" }; });
      return { text: j(out) };
    });

  tool("new_quest", "Make a quest in a pack: a title for the journal and its stages (each with journal text and objectives that point at a person). quests.json is made when the pack has none, and pack.json gets \"api\": 2.\n" +
    'Example: {"pack": "my-stories", "quest": "coin", "title": "A Coin for Jenassa", "stages": [{"stage": 10, "journal": "Jenassa wants to talk.", "objectives": [{"text": "Talk to Jenassa", "target": "Jenassa"}]}, {"stage": 20, "journal": "We talked.", "complete": true}]}\n' +
    'Optional: "type" "side" (default) or "misc", "starts_with_game" (default true: the quest runs from a new game or the next load, at its first stage), "plugin" (the .esp name, for the first quest of a pack). Then add starts with add_start.',
    { pack: P, quest: QUEST, title: { type: "string" }, type: { type: "string", enum: ["side", "misc"] }, starts_with_game: { type: "boolean" },
      stages: { type: "array", items: { type: "object" }, description: '[{"stage": 10, "journal": "...", "objectives": [{"text": "...", "target": "<person>"}], "complete": false}]' },
      plugin: { type: "string", description: 'the plugin file, e.g. "MyStories_Quests.esp"' }, allow_errors: ALLOW },
    ["pack", "quest", "title"],
    async (a) => {
      const ex = { pack: "my-stories", quest: "coin", title: "A Coin for Jenassa", stages: [{ stage: 10, journal: "Jenassa wants to talk.", objectives: [{ text: "Talk to Jenassa", target: "Jenassa" }] }] };
      const dir = packDir(a, ex, true), pack = D.loadPack(dir);
      mustWrite(dir);
      const model = QC.normalize(loadQuests(dir) || QC.empty(a.plugin || defaultPlugin(pack)));
      const before = checkOf(pack, model);
      if (a.plugin) model.plugin = a.plugin;
      const qk = String(a.quest).trim();
      if (!QC.KEY.test(qk)) throw new UserError(`'${a.quest}' is not a quest key`, 'lower-case letters, digits, - and _, starting with a letter: "coin"', ex);
      if (model.quests[qk]) throw new UserError(`the pack already has a quest '${qk}'`, "change it with edit_quest, or pick another key", ex);
      const stages = a.stages ? await stagesArg(model, a.stages, character, ex) : [{ stage: 10, journal: "", objectives: [] }];
      const q = { title: String(a.title).trim(), type: a.type || "side", startsWithGame: a.starts_with_game !== false, stages, starts: [] };
      model.quests[qk] = q;
      const after = checkOf(pack, model);
      guard(before, after, a.allow_errors, ex);
      saveQuests(dir, model);
      return { text: j(Object.assign({ ok: true, made: qk, file: D.relOf(questFile(dir)), next: `add_start {"pack": "${pack.rel}", "quest": "${qk}", "id": "...", "npc": "<person>", "say": "...", "reply": "...", "story": "<story id>"}` }, summary(pack, model))) };
    });

  tool("edit_quest", "Change a quest: its title, type, whether it starts with the game, its stages (the whole list, or add / remove one), remove a start; or delete the quest. Also renames the plugin.\n" +
    'Example: {"pack": "my-stories", "quest": "coin", "set": {"title": "Jenassa\'s Coin"}, "add_stage": {"stage": 30, "journal": "Done.", "complete": true}}\n' +
    'Other forms: {"stages": [...]} replaces every stage (objectives keep their numbers when their text stays), {"remove_stage": 20}, {"remove_start": "evening"}, {"delete": true}, {"plugin": "New.esp"}.',
    { pack: P, quest: QUEST, set: { type: "object", description: '{"title", "type": "side"|"misc", "starts_with_game": true|false}' },
      stages: { type: "array", items: { type: "object" } }, add_stage: { type: "object" }, remove_stage: { type: "integer" }, remove_start: { type: "string" },
      delete: { type: "boolean" }, plugin: { type: "string" }, allow_errors: ALLOW },
    ["pack", "quest"],
    async (a) => {
      const ex = { pack: "my-stories", quest: "coin", set: { title: "Jenassa's Coin" } };
      const dir = packDir(a, ex), pack = D.loadPack(dir);
      const raw = loadQuests(dir);
      if (!raw) throw new UserError(`the pack '${pack.rel}' has no quests`, "make one with new_quest", ex);
      const model = QC.normalize(raw), before = checkOf(pack, model);
      const qk = String(a.quest).trim(), q = model.quests[qk];
      if (!q) throw new UserError(`the pack has no quest '${qk}'`, `use one of: ${Object.keys(model.quests).join(", ") || "none (new_quest)"}`, ex);
      const did = [];
      if (a.delete) {
        delete model.quests[qk]; did.push("deleted the quest");
      } else {
        if (a.set != null) {
          if (!isObj(a.set)) throw new UserError("set must be an object", '{"title": "..."}', ex);
          for (const [k, v] of Object.entries(a.set)) {
            if (k === "title") q.title = String(v).trim();
            else if (k === "type") { if (!QC.TYPES[v]) throw new UserError(`type '${v}' is not side or misc`, '"side" or "misc"', ex); q.type = v; }
            else if (k === "starts_with_game" || k === "startsWithGame") q.startsWithGame = !!v;
            else throw new UserError(`set: unknown field '${k}'`, "title, type, starts_with_game", ex);
            did.push(`set ${k}`);
          }
        }
        if (a.stages) { q.stages = keepIndexes(q.stages, await stagesArg(model, a.stages, character, ex)); did.push("replaced the stages"); }
        if (a.add_stage) {
          const [s] = await stagesArg(model, [a.add_stage], character, ex);
          if (q.stages.some((x) => x.stage === s.stage)) throw new UserError(`the quest has a stage ${s.stage} already`, `pick another number, or replace the list with "stages"`, ex);
          q.stages.push(s); q.stages.sort((x, y) => x.stage - y.stage); did.push(`added stage ${s.stage}`);
        }
        if (a.remove_stage != null) {
          const i = q.stages.findIndex((x) => x.stage === a.remove_stage);
          if (i < 0) throw new UserError(`the quest has no stage ${a.remove_stage}`, `stages: ${q.stages.map((x) => x.stage).join(", ")}`, ex);
          q.stages.splice(i, 1); did.push(`removed stage ${a.remove_stage}`);
        }
        if (a.remove_start) {
          const i = q.starts.findIndex((x) => x.id === a.remove_start);
          if (i < 0) throw new UserError(`the quest has no start '${a.remove_start}'`, `starts: ${q.starts.map((x) => x.id).join(", ") || "none"}`, ex);
          q.starts.splice(i, 1); did.push(`removed start ${a.remove_start}`);
        }
      }
      if (a.plugin) { model.plugin = String(a.plugin).trim(); did.push("renamed the plugin"); }
      if (!did.length) throw new UserError("nothing to change", 'give "set", "stages", "add_stage", "remove_stage", "remove_start", "plugin" or "delete"', ex);
      guard(before, checkOf(pack, model), a.allow_errors, ex);
      saveQuests(dir, model);
      return { text: j(Object.assign({ ok: true, did }, summary(pack, model))) };
    });

  tool("add_start", "Add (or replace) a start: when the player talks to a person, a line to pick shows; the person replies, then the story plays. The line shows only when its conditions pass (quest stage, time of day, the person is a follower, flags, who the player and person are). When the story reaches its end, the start can set a stage, complete the quest, move another quest on, or set flags.\n" +
      'Example: {"pack": "my-stories", "quest": "coin", "id": "evening", "npc": "Jenassa", "say": "Got a moment?", "reply": "For you, always.", "story": "osvex-coin-evening", "when": {"stage": 10, "hour": [18, 4], "pairing": "MF"}, "on_end": {"stage": 20}}\n' +
      'when (all optional): "stage" (10, ">=10" or [">=10", "<30"]), "quests" {"<other quest>": ">=10"}, "hour" [from, to] (wraps past midnight), "follower" true, "flags" {"mymod.trust": ">=2"}, "pairing" any|MF|FF|MM.\n' +
      'on_end: "stage" (a stage of this quest), "complete" true, "quests" {"<other quest>": 10}, "flags" {"mymod.trust": "+1"}. "refuse": what the person says when the story can\'t play now. Without a story the end applies right after the reply.',
    { pack: P, quest: QUEST, id: { type: "string", description: 'the start\'s key, e.g. "evening"' }, npc: { type: "string", description: "the person: a name, a key from list_quests, or a character id" },
      say: { type: "string", description: "the player's line in the dialogue menu (short)" }, reply: { type: "string" }, story: { type: "string", description: "a story id of this pack (optional)" },
      refuse: { type: "string" }, when: { type: "object" }, on_end: { type: "object" }, replace: { type: "boolean", description: "replace a start with the same id" }, allow_errors: ALLOW },
    ["pack", "quest", "id", "npc", "say", "reply"],
    async (a) => {
      const ex = { pack: "my-stories", quest: "coin", id: "evening", npc: "Jenassa", say: "Got a moment?", reply: "For you, always.", story: "osvex-coin-evening", when: { stage: 10, pairing: "MF" }, on_end: { stage: 20 } };
      const dir = packDir(a, ex), pack = D.loadPack(dir);
      mustWrite(dir);
      const raw = loadQuests(dir);
      if (!raw) throw new UserError(`the pack '${pack.rel}' has no quests`, "make one with new_quest first", ex);
      const model = QC.normalize(raw), before = checkOf(pack, model);
      const qk = String(a.quest).trim(), q = model.quests[qk];
      if (!q) throw new UserError(`the pack has no quest '${qk}'`, `use one of: ${Object.keys(model.quests).join(", ") || "none (new_quest)"}`, ex);
      const id = String(a.id).trim();
      if (!QC.KEY.test(id)) throw new UserError(`'${a.id}' is not a start id`, 'lower-case letters, digits, - and _, starting with a letter: "evening"', ex);
      const at = q.starts.findIndex((s) => s.id === id);
      if (at >= 0 && !a.replace) throw new UserError(`the quest has a start '${id}' already`, 'pass "replace": true to replace it, or pick another id', ex);
      if (a.story && !pack.scripts[a.story]) throw new UserError(`the pack has no story '${a.story}'`, `use one of: ${Object.keys(pack.scripts).join(", ") || "none (new_story makes one)"}`, ex);
      const npc = await person(model, String(a.npc), character, ex);
      const w = isObj(a.when) ? clone(a.when) : {}, e = isObj(a.on_end) ? clone(a.on_end) : {};
      if (a.when != null && !isObj(a.when)) throw new UserError("when must be an object", '{"stage": 10, "pairing": "MF"}', ex);
      if (a.on_end != null && !isObj(a.on_end)) throw new UserError("on_end must be an object", '{"stage": 20}', ex);
      const when = {};
      for (const [k, v] of Object.entries(w)) {
        if (k === "pairing") { const p = pairing(v, ex); if (p && p !== "any") when.pairing = p; }
        else if (k === "hour") when.hour = hours(v, ex);
        else if (k === "follower") { if (v) when.follower = true; }
        else if (k === "stage" || k === "quests" || k === "flags") when[k] = v;
        else throw new UserError(`when: unknown field '${k}'`, "stage, quests, hour, follower, flags, pairing", ex);
      }
      const onEnd = {};
      for (const [k, v] of Object.entries(e)) {
        if (k === "complete") { if (v) onEnd.complete = true; }
        else if (["stage", "quests", "flags"].includes(k)) onEnd[k] = v;
        else throw new UserError(`on_end: unknown field '${k}'`, "stage, complete, quests, flags", ex);
      }
      const st = { id, npc, say: String(a.say).trim(), reply: String(a.reply).trim() };
      if (a.story) st.story = a.story;
      if (a.refuse) st.refuse = String(a.refuse);
      st.when = when; st.onEnd = onEnd;
      // a replaced start keeps its form ids: the save's dialogue stays the same records
      if (at >= 0) { if (q.starts[at].fids) st.fids = q.starts[at].fids; q.starts[at] = st; } else q.starts.push(st);
      const after = checkOf(pack, model);
      guard(before, after, a.allow_errors, ex);
      saveQuests(dir, model);
      const mine = after.items.filter((i) => i.quest === qk && i.start === id);
      return { text: j({ ok: true, start: id, in_words: QC.describe(model, qk, st), person: Object.assign({ key: npc }, model.npcs[npc]),
        conditions: QC.conditionsOf(model, qk, st).map((c) => c.label), check: { errors: mine.filter((i) => i.level === "error").length, items: mine.map((i) => `${i.level}: ${i.msg}`) },
        next: `preview_quest {"pack": "${pack.rel}", "talk": [{"quest": "${qk}", "start": "${id}"}]}` }) };
    });

  tool("preview_quest", "Play a pack's quests through without the game: the state of a new game (quests that start with the game at their first stage), then each talk in turn (the player picks a start's line; the story ends, stops early or can't play). After each: the lines that show and why the others don't, what changed, and the journal.\n" +
    'Example: {"pack": "my-stories", "player_sex": "M", "hour": 20, "talk": [{"quest": "coin", "start": "evening"}]}\n' +
    'talk items: {"quest", "start", "result": "end" (default) | "stopped" | "refused"}. Optional: "flags" {"mymod.trust": 2}, "followers" ["Jenassa"], "hour" 0-23, "player_sex" M/F.',
    { pack: P, player_sex: { type: "string", enum: ["M", "F"] }, hour: { type: "number" }, flags: { type: "object" }, followers: { type: "array", items: { type: "string" } },
      talk: { type: "array", items: { type: "object" } } },
    ["pack"],
    async (a) => {
      const ex = { pack: "my-stories", player_sex: "M", hour: 20, talk: [{ quest: "coin", start: "evening" }] };
      const dir = packDir(a, ex), pack = D.loadPack(dir);
      const raw = loadQuests(dir);
      if (!raw) throw new UserError(`the pack '${pack.rel}' has no quests`, "make one with new_quest", ex);
      const model = QC.normalize(raw);
      const followers = {};
      for (const f of a.followers || []) {
        const low = String(f).toLowerCase();
        const k = Object.keys(model.npcs).find((x) => x === low || (model.npcs[x].name || "").toLowerCase() === low);
        if (!k) throw new UserError(`'${f}' is not one of the quest people`, `people: ${Object.keys(model.npcs).join(", ")}`, ex);
        followers[k] = true;
      }
      let state = QC.initial(model, { playerSex: a.player_sex || "M", hour: a.hour == null ? 12 : a.hour, flags: a.flags || {}, followers });
      const lines = (s) => QC.available(model, s, { scripts: pack.scripts }).map((x) => ({ quest: x.quest, start: x.start, person: x.npcName, say: x.say, shown: x.shown,
        why_not: x.shown ? undefined : x.why, plays: x.story ? (x.version && x.version.id ? x.version.id : `no version fits (${(x.version && x.version.why) || "unknown story"})`) : undefined }));
      const steps = [{ step: "new game", log: state.log.slice(), lines: lines(state), journal: QC.journal(model, state) }];
      for (const [i, t] of (a.talk || []).entries()) {
        if (!isObj(t) || !t.quest || !t.start) throw new UserError(`talk ${i} needs "quest" and "start"`, '{"quest": "coin", "start": "evening"}', ex);
        const av = QC.available(model, state, { scripts: pack.scripts }).find((x) => x.quest === t.quest && x.start === t.start);
        if (!av) throw new UserError(`talk ${i}: no start '${t.start}' in quest '${t.quest}'`, "list_quests shows the starts", ex);
        const result = t.result || "end";
        if (!["end", "stopped", "refused"].includes(result)) throw new UserError(`talk ${i}: result '${result}' is not end, stopped or refused`, '"end"', ex);
        const n = state.log.length;
        if (!av.shown) { steps.push({ step: `talk ${i + 1}: ${t.quest}/${t.start}`, shown: false, why_not: av.why, note: "the line doesn't show now, so the player can't pick it; nothing changes" }); continue; }
        const r = av.story && !(av.version && av.version.id) && result === "end" ? "refused" : result;
        state = QC.talk(model, state, t.quest, t.start, r);
        steps.push({ step: `talk ${i + 1}: ${t.quest}/${t.start}` + (r !== result ? " (the story has no version for these people, so it can't play)" : ""), log: state.log.slice(n), lines: lines(state), journal: QC.journal(model, state) });
      }
      return { text: j({ pack: pack.rel, player_sex: state.playerSex, hour: state.hour, steps, flags: state.flags, note: "a simulation of the plugin's conditions and OStimVN.dll's quest rules; the game itself is not involved" }) };
    });

  tool("export_esp", "Export a pack's quests as a light (ESL-flagged) plugin: the quests, their journal and objectives, and the dialogue lines with their conditions, plus the SEQ file the quests need on a new game. The form ids it gives are saved back to quests.json, so a later export keeps them (saves stay valid). Refused while the quests have check errors.\n" +
    'Example: {"pack": "my-stories"}. The files go to the pack\'s mod folder (<mod>/<plugin>.esp and <mod>/SEQ/<plugin>.seq, when the pack is <mod>/OStimVN/scripts/<pack>), else to out/studio-mods/<pack id>/. "dry_run": true only builds and checks.',
    { pack: P, dry_run: { type: "boolean" } }, ["pack"],
    async (a) => {
      const ex = { pack: "my-stories" };
      const dir = packDir(a, ex), pack = D.loadPack(dir);
      const raw = loadQuests(dir);
      if (!raw) throw new UserError(`the pack '${pack.rel}' has no quests`, "make one with new_quest", ex);
      const c = checkOf(pack, raw);
      if (c.errors) throw new UserError("the quests have check errors, so no plugin was written:\n" + c.items.filter((i) => i.level === "error").map((i) => `- ${i.where}: ${i.msg}`).join("\n"), "fix them (list_quests shows the quests, check the whole pack)", ex);
      const b = Esp.build(raw, Esp.packOptions(pack.meta));
      const parsed = Esp.parse(b.bytes), lint = Esp.lint(parsed, { light: true });
      const bad = lint.filter((l) => l.level === "error");
      if (bad.length) throw new UserError("the plugin writer made a file that fails its own checks (a bug):\n" + bad.map((l) => `- ${l.where}: ${l.msg}`).join("\n"), "report it with the quests.json");
      const root = modRoot(dir, pack);
      const seqName = b.plugin.replace(/\.[^.]+$/, ".seq");
      const files = [D.relOf(path.join(root, b.plugin))].concat(b.seq.length ? [D.relOf(path.join(root, "SEQ", seqName))] : []);
      if (!a.dry_run) {
        const rel = D.relOf(root);
        if (!/^(out|examples)\//.test(rel)) throw new UserError(`the mod folder '${rel}' is outside out/ and examples/`, "export from the Studio, or copy the pack under out/studio/", ex);
        mustWrite(dir);
        fs.mkdirSync(root, { recursive: true });
        fs.writeFileSync(path.join(root, b.plugin), b.bytes);
        if (b.seq.length) { fs.mkdirSync(path.join(root, "SEQ"), { recursive: true }); fs.writeFileSync(path.join(root, "SEQ", seqName), b.seq); }
        saveQuests(dir, b.model);
      }
      return { text: j({ ok: true, dry_run: !!a.dry_run || undefined, plugin: b.plugin, files, masters: b.masters, records: b.records.length, light: true,
        lint: lint.length ? lint : "clean", contents: b.records.map((r) => `${r.type} ${r.formId} ${r.edid}: ${r.what}`),
        install: "put the .esp and SEQ next to the pack's OStimVN folder in one mod, enable the plugin in MO2's right pane (it is light: it takes no load order slot)" }) };
    });

  return { questItems };
};
module.exports.questItems = questItems;
