// Data for the OStim VN Studio MCP server: the shared modules (check-core, script-text, wouldplay), the installed
// scenes, actor types and characters (read like tools/ui-serve.py's mock does), and script packs (read, write).
// Read-only outside the repo: the MO2 instance is only read (scene files, actor-properties files, modlist.txt).
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), http = require("http");

const ROOT = path.resolve(__dirname, "..", "..");
const STUDIO_JS = path.join(ROOT, "view", "dev", "studio", "js");
// machine-local paths: env vars, then local.config.json (tools/lib/config.js); "" when not set (those parts are skipped)
const CONFIG = require(path.join(ROOT, "tools", "lib", "config.js")).load();
const MO2_MODS = CONFIG.mods || "";
const MO2_MODLIST = CONFIG.modlist || "";
const SCENES_DIR = CONFIG.ostimScenes || "";
const ANIM_DIR = process.env.OSV_ANIM || (fs.existsSync(path.join(ROOT, "out", "anim-all", "index.json")) ? path.join(ROOT, "out", "anim-all") : path.join(ROOT, "out", "anim"));
const SERVE_URL = process.env.OSV_SERVE_URL || "http://127.0.0.1:8777";
const GAME_URL = process.env.OSV_GAME_URL || "http://127.0.0.1:8790";

class UserError extends Error {
  /** an error the caller can fix: what is wrong, how to fix it, and a corrected call when there is one */
  constructor(message, fix, example) { super(message); this.fix = fix; this.example = example; }
}

// ---------------------------------------------------------------- shared modules (reloaded when the file changes)

const mods = {};
function fresh(file, load) {
  const st = fs.statSync(file);
  const m = mods[file];
  if (m && m.mtime === st.mtimeMs && m.size === st.size) return m.value;
  const value = load(file);
  mods[file] = { mtime: st.mtimeMs, size: st.size, value };
  return value;
}
function requireFresh(file) { return fresh(file, (f) => { delete require.cache[require.resolve(f)]; return require(f); }); }
/** check-core.js, the checker the Studio and tools/check-scripts.js use */
const CheckCore = () => requireFresh(path.join(STUDIO_JS, "check-core.js"));
/** script-text.js (docs/script-text.md) */
const ScriptText = () => requireFresh(path.join(STUDIO_JS, "script-text.js"));
/** wouldplay.js: a browser script (window.WouldPlay); run in a sandbox whose window has CheckCore */
function WouldPlay() {
  const cc = CheckCore();
  const file = path.join(STUDIO_JS, "play", "wouldplay.js");
  const w = fresh(file, (f) => {
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(f, "utf8"), sandbox, { filename: f });
    return sandbox.window;
  });
  w.CheckCore = cc;
  return w.WouldPlay;
}

// ---------------------------------------------------------------- JSON files

const readText = (f) => fs.readFileSync(f, "utf8");
/** parse as the game does: a UTF-8 BOM is fine */
const parseJson = (t) => JSON.parse(String(t).replace(/^\uFEFF/, ""));
function readJson(f) { try { return parseJson(readText(f)); } catch (e) { return null; } }

function childCI(d, name) {
  try {
    for (const c of fs.readdirSync(d)) if (c.toLowerCase() === name.toLowerCase() && fs.statSync(path.join(d, c)).isDirectory()) return path.join(d, c);
  } catch (e) { /* not there */ }
  return null;
}
function enabledMods() {
  try { return readText(MO2_MODLIST).split(/\r?\n/).filter((l) => l.startsWith("+")).map((l) => l.slice(1).trim()); }
  catch (e) { try { return fs.readdirSync(MO2_MODS); } catch (e2) { return []; } }
}
function modSub(m, parts) { let d = path.join(MO2_MODS, m); for (const p of parts) { d = d && childCI(d, p); } return d; }

// ---------------------------------------------------------------- scenes

let SCENES = null;   // { list, byLower: Map, base: Set(ids), source }
function slotOf(a) {
  const o = { intendedSex: a.intendedSex };
  if (typeof a.type === "string" && a.type) o.type = a.type.toLowerCase();
  if ((a.tags || []).some((t) => typeof t === "string" && t.toLowerCase() === "dominant")) o.dominant = true;
  // OStim's actor requirements of the slot (check-core's sceneSlots: req)
  if (Array.isArray(a.requirements) && a.requirements.length) o.requirements = a.requirements.filter((r) => typeof r === "string").map((r) => r.toLowerCase());
  return o;
}
function sceneRecord(id, j, pack, mod) {
  const acts = (j.actors || []).filter((a) => a && typeof a === "object");
  return {
    id, pack, mod,
    actors: acts.map(slotOf),
    navigations: (j.navigations || []).filter((n) => n && typeof n.destination === "string" && n.destination).map((n) => n.destination),
    destination: typeof j.destination === "string" && j.destination ? j.destination : null,
    furniture: typeof j.furniture === "string" && j.furniture ? j.furniture : null,
    length: j.length || 0, speeds: (j.speeds || []).length,
    actions: (j.actions || []).filter((a) => a && typeof a.type === "string").map((a) => ({ type: a.type.toLowerCase(), actor: a.actor, target: a.target })),
    tags: (j.tags || []).filter((t) => typeof t === "string").map((t) => t.toLowerCase()),
    actorTags: acts.map((a) => (a.tags || []).filter((t) => typeof t === "string").map((t) => t.toLowerCase())),
    preview: false,
  };
}
function walkJson(d, cb) {
  let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
  for (const e of ents) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) walkJson(f, cb);
    else if (e.name.toLowerCase().endsWith(".json")) cb(f, e.name.slice(0, -5));
  }
}
/** every installed scene, read once: the enabled mods' SKSE/Plugins/OStim/scenes (modlist.txt top wins, like
    tools/ui-serve.py installed_scenes), then base OStim's folder and the animation export's index for ids still missing.
    Without the MO2 instance: the preview server's /api/scenes (not with { server: false }: tools/check-scripts.js).
    All scenes, no filter. */
async function scenes(opt) {
  if (SCENES) return SCENES;
  const byLower = new Map(), base = new Set();
  const add = (rec) => { if (!byLower.has(rec.id.toLowerCase())) byLower.set(rec.id.toLowerCase(), rec); };
  for (const m of enabledMods()) {
    const d = modSub(m, ["SKSE", "Plugins", "OStim", "scenes"]);
    if (!d) continue;
    walkJson(d, (f, id) => {
      if (byLower.has(id.toLowerCase())) return;
      const j = readJson(f);
      if (!j || typeof j !== "object") return;
      const top = path.relative(d, path.dirname(f)).split(path.sep)[0];
      add(sceneRecord(id, j, top && top !== "." && top !== "" ? top : m, m));
    });
  }
  walkJson(SCENES_DIR, (f, id) => {
    base.add(id);
    if (byLower.has(id.toLowerCase())) return;
    const j = readJson(f);
    if (j && typeof j === "object") add(sceneRecord(id, j, "OStim Standalone", "OStim Standalone"));
  });
  // the animation export: a preview flag, and scenes the installed list lacks
  const idx = readJson(path.join(ANIM_DIR, "index.json"));
  for (const [id, s] of Object.entries((idx && idx.scenes) || {})) {
    const have = byLower.get(id.toLowerCase());
    const preview = (s.speeds || []).some((sp) => (sp.clips || []).some(Boolean));
    if (have) { have.preview = preview; continue; }
    const rec = sceneRecord(id, s, s.pack || "", s.pack || "");
    rec.preview = preview;
    add(rec);
  }
  let source = "files";
  if (!byLower.size && !(opt && opt.server === false)) {
    try {
      for (const s of await getJson(SERVE_URL + "/api/scenes", 5000)) {
        const rec = sceneRecord(s.id, { actors: s.actors, navigations: (s.navigations || []).map((x) => ({ destination: x })), destination: s.destination, furniture: s.furniture, length: s.length }, s.pack || "", s.pack || "");
        rec.actors = (s.actors || []).map((a) => Object.assign({}, a));
        add(rec);
        if (s.pack === "OStim Standalone") base.add(s.id);
      }
      source = SERVE_URL + "/api/scenes (no actions or tags)";
    } catch (e) { source = "none"; }
  }
  const list = [...byLower.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const incoming = new Map();
  for (const s of list) for (const n of s.navigations) { const k = n.toLowerCase(); if (!incoming.has(k)) incoming.set(k, []); incoming.get(k).push(s.id); }
  // the map check-core takes: { id: { actors, destination, furniture } }
  const checkMap = {};
  for (const s of list) checkMap[s.id] = { actors: s.actors, destination: s.destination, furniture: s.furniture };
  SCENES = { list, byLower, base, incoming, checkMap, source, ids: list.map((s) => s.id) };
  return SCENES;
}
const sceneOf = (S, id) => (typeof id === "string" ? S.byLower.get(id.toLowerCase()) || null : null);
/** check-core's scene options for these scenes, shared by the MCP's check and tools/check-scripts.js (the same answers):
    isBase (base OStim's ids in any letter case, as OStim looks them up; no base folder: the prefix "OStim"), typo (an
    "OStim..." id that no installed scene has: the closest base ids) and the scene data */
function checkOptions(S) {
  const baseLower = new Set([...S.base].map((x) => x.toLowerCase()));
  const isBase = (id) => (S.base.size ? baseLower.has(String(id).toLowerCase()) : /^OStim/i.test(id));
  return {
    isBase,
    typo: (id) => (S.base.size && /^OStim/i.test(id) && !isBase(id) && !sceneOf(S, id) ? CheckCore().nearest(id, S.base, 3) : null),
    scenes: S.checkMap,
  };
}
/** warnings only a load order can give: a beat whose scene and fallbacks are none of them installed here. [] when no
    scenes were found (nothing to compare with) */
function notInstalled(S, scripts) {
  const items = [], isObj = (x) => x && typeof x === "object" && !Array.isArray(x);
  if (!S.list.length) return items;
  for (const [id, s] of Object.entries(scripts || {})) {
    if (!isObj(s) || !isObj(s.beats)) continue;
    for (const [bid, b] of Object.entries(s.beats)) {
      if (!isObj(b)) continue;
      const ids = [b.scene].concat(b.fallback == null ? [] : [].concat(b.fallback)).filter((x) => typeof x === "string" && x);
      if (ids.length && !ids.some((x) => sceneOf(S, x)))
        items.push({ level: "warn", where: `script '${id}' beat '${bid}'`, msg: `scene '${b.scene}' is not installed in this load order` + (b.fallback ? " (nor its fallback)" : "") + `: in this game the story is off ("scenes")`, scriptId: id, beatId: bid, source: "mcp" });
    }
  }
  return items;
}

// ---------------------------------------------------------------- actor types

let TYPES = null;
/** OStim's actor types (the enabled mods' "actor properties" files, plus npc), as /api/actor-types */
function actorTypes() {
  if (TYPES) return TYPES;
  const seen = { npc: "npc" };
  for (const m of enabledMods()) {
    const d = modSub(m, ["SKSE", "Plugins", "OStim", "actor properties"]);
    if (!d) continue;
    for (const f of fs.readdirSync(d).sort()) {
      if (!f.toLowerCase().endsWith(".json")) continue;
      const j = readJson(path.join(d, f));
      const t = j && typeof j.type === "string" ? j.type : null;
      if (t && /^[A-Za-z0-9_ -]{1,64}$/.test(t) && !seen[t.toLowerCase()]) seen[t.toLowerCase()] = t;
    }
  }
  // scene slot types too (a pack may use a type its actor-properties files spell differently)
  if (SCENES) for (const s of SCENES.list) for (const a of s.actors) if (a.type && !seen[a.type]) seen[a.type] = a.type;
  TYPES = seen;
  return TYPES;
}

// ---------------------------------------------------------------- characters

function getJson(url, timeout) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeout || 800 }, (res) => {
      let b = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (b += c));
      res.on("end", () => { if (res.statusCode !== 200) return reject(new Error("HTTP " + res.statusCode)); try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}
/** the mock's fixture list in tools/ui-serve.py (FIXTURE and PLAYER), parsed from its source */
function fixtureCharacters() {
  let src = "";
  try { src = readText(path.join(ROOT, "tools", "ui-serve.py")); } catch (e) { return []; }
  const out = [];
  const re = /\{"id": "([^"]+)", "name": "([^"]+)"[^}]*?"race": "([^"]*)", "female": (True|False), "unique": (True|False)(?:, "ref": "([^"]+)")?\}/g;
  for (const m of src.matchAll(re)) out.push(Object.assign({ id: m[1], name: m[2], race: m[3], female: m[4] === "True", unique: m[5] === "True" }, m[6] ? { ref: m[6] } : {}));
  return out;
}
/** characters: the game's DLL web server when the game runs, else the preview server's mock, else the mock's fixture */
async function characters(q, limit) {
  const qs = `?q=${encodeURIComponent(q || "")}&limit=${limit || 50}`;
  for (const [url, label] of [[GAME_URL, "the game (OStimVN.dll web server)"], [SERVE_URL, "the preview server's mock (tools/ui-serve.py)"]]) {
    try { const list = await getJson(url + "/api/characters" + qs, 700); if (Array.isArray(list)) return { source: label, list }; } catch (e) { /* next */ }
  }
  const s = String(q || "").toLowerCase();
  const list = fixtureCharacters().filter((c) => (s ? c.name.toLowerCase().includes(s) || c.id.toLowerCase().includes(s) : c.unique));
  return { source: "the mock's fixture list in tools/ui-serve.py (the game is not running: start it for every character)", list: list.slice(0, limit || 50) };
}

// ---------------------------------------------------------------- packs

const PACK_ROOTS = () => {
  const out = [["scripts", true]];
  const ex = path.join(ROOT, "examples");
  if (fs.existsSync(ex)) for (const m of fs.readdirSync(ex).sort()) out.push([`examples/${m}/OStimVN/scripts`, true]);
  out.push(["tests/packs", true], ["out/studio", true]);
  return out;
};
const relOf = (abs) => path.relative(ROOT, abs).split(path.sep).join("/");
const isPackDir = (d) => { try { return fs.statSync(d).isDirectory() && fs.existsSync(path.join(d, "pack.json")); } catch (e) { return false; } };

/** every pack the Studio lists (the same folders as ui-serve.py studio_packs) */
function listPacks() {
  const out = [];
  for (const [rel] of PACK_ROOTS()) {
    const d = path.join(ROOT, rel);
    if (!fs.existsSync(d)) continue;
    for (const p of fs.readdirSync(d).sort()) {
      const pd = path.join(d, p);
      if (!fs.statSync(pd).isDirectory() || !fs.readdirSync(pd).some((f) => f.endsWith(".json"))) continue;
      out.push(pd);
    }
  }
  return out;
}

/** where writes may go: a folder inside the repo under scripts/, out/, tests/packs/ or examples/<mod>/OStimVN/scripts/ */
function writable(abs) {
  const rel = relOf(abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
  return /^(scripts|out|tests\/packs)\/[^/]/.test(rel) || /^examples\/[^/]+\/OStimVN\/scripts\/[^/]/.test(rel);
}

/** a pack by folder (repo-relative, e.g. "out/studio/my-pack") or by id / folder name. -> absolute dir or null */
function findPack(arg) {
  if (typeof arg !== "string" || !arg.trim()) return null;
  const a = arg.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (a.includes("/")) {
    const abs = path.resolve(ROOT, a);
    return isPackDir(abs) || (fs.existsSync(abs) && fs.statSync(abs).isDirectory() && fs.readdirSync(abs).some((f) => f.endsWith(".json"))) ? abs : null;
  }
  for (const d of listPacks()) {
    const meta = readJson(path.join(d, "pack.json")) || {};
    if (path.basename(d) === a || meta.id === a) return d;
  }
  return null;
}

/** a pack folder's files: { dir, rel, meta, files: { name: { text, data } }, broken: { name: error }, scripts, owner } */
function loadPack(dir) {
  const files = {}, broken = {}, scripts = {}, owner = {};
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".json") && n !== "pack.json" && n !== "quests.json").sort()) {
    const text = readText(path.join(dir, f));
    try {
      const data = parseJson(text);
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error('not a JSON object { "<script id>": script }');
      files[f] = { text, data };
      for (const [id, s] of Object.entries(data)) { scripts[id] = s; owner[id] = f; }
    } catch (e) { broken[f] = e.message; }
  }
  const meta = readJson(path.join(dir, "pack.json")) || {};
  return { dir, rel: relOf(dir), id: String(meta.id || path.basename(dir)), meta, files, broken, scripts, owner };
}

/** a new pack folder with pack.json, like the Studio's New pack (POST /api/studio/new) */
function createPack(abs, name, author) {
  if (!writable(abs)) throw new UserError(`can't make a pack at '${relOf(abs)}': packs are made under scripts/, out/ or tests/packs/ inside the repo`, `use a plain id like "my-story" (made in out/studio/my-story) or a path like "out/studio/my-story"`);
  if (fs.existsSync(abs) && fs.readdirSync(abs).length && !isPackDir(abs)) throw new UserError(`'${relOf(abs)}' exists and is not a pack (no pack.json)`, "pick another pack name");
  fs.mkdirSync(abs, { recursive: true });
  if (!fs.existsSync(path.join(abs, "pack.json"))) {
    const meta = { id: path.basename(abs), name: String(name || path.basename(abs)).slice(0, 120) };
    if (author) meta.author = String(author).slice(0, 120);
    meta.version = "1.0.0";
    writeAtomic(path.join(abs, "pack.json"), JSON.stringify(meta, null, 2) + "\n");
  }
  return abs;
}

// ---------------------------------------------------------------- writing pack files (keeps untouched scripts' text)

function writeAtomic(file, text) {
  const tmp = path.join(path.dirname(file), "." + path.basename(file) + ".tmp-" + process.pid);
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file);
}

/** the top-level entries of a JSON object's text: [{ key, value (text), indent }], or null when it can't be scanned */
function topEntries(text) {
  let i = 0;
  const s = text.replace(/^\uFEFF/, "");
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const str = () => { if (s[i] !== '"') throw 0; const b = i++; while (i < s.length && s[i] !== '"') i += s[i] === "\\" ? 2 : 1; i++; return s.slice(b, i); };
  const value = () => {
    const b = i;
    if (s[i] === '"') { str(); return s.slice(b, i); }
    if (s[i] === "{" || s[i] === "[") {
      let depth = 0;
      while (i < s.length) {
        const c = s[i];
        if (c === '"') { str(); continue; }
        if (c === "{" || c === "[") depth++;
        if (c === "}" || c === "]") { depth--; if (!depth) { i++; return s.slice(b, i); } }
        i++;
      }
      throw 0;
    }
    while (i < s.length && !/[,}\]\s]/.test(s[i])) i++;
    return s.slice(b, i);
  };
  try {
    ws(); if (s[i] !== "{") return null; i++;
    const out = [];
    ws(); if (s[i] === "}") return out;
    for (;;) {
      ws();
      const lineStart = s.lastIndexOf("\n", i) + 1, before = s.slice(lineStart, i);
      const indent = before.trim() === "" ? before : "  ";
      const key = JSON.parse(str()); ws(); if (s[i] !== ":") return null; i++; ws();
      out.push({ key, value: value(), indent });
      ws();
      if (s[i] === ",") { i++; continue; }
      if (s[i] === "}") return out;
      return null;
    }
  } catch (e) { return null; }
}

/** JSON in a readable, compact style: an object or list that fits in `width` stays on one line */
function pretty(v, ind, width) {
  ind = ind || ""; width = width || 110;
  const one = (x) => (x && typeof x === "object"
    ? Array.isArray(x) ? (x.length ? "[" + x.map(one).join(", ") + "]" : "[]")
      : (Object.keys(x).length ? "{ " + Object.entries(x).map(([k, y]) => JSON.stringify(k) + ": " + one(y)).join(", ") + " }" : "{}")
    : JSON.stringify(x));
  if (!v || typeof v !== "object") return JSON.stringify(v);
  const flat = one(v);
  if (flat.length + ind.length <= width && !/\n/.test(flat)) return flat;
  const n = ind + "  ";
  if (Array.isArray(v)) return "[\n" + v.map((x) => n + pretty(x, n, width)).join(",\n") + "\n" + ind + "]";
  return "{\n" + Object.entries(v).map(([k, x]) => n + JSON.stringify(k) + ": " + pretty(x, n, width)).join(",\n") + "\n" + ind + "}";
}

/** a pack file's new text: changed[id] = script (new value) or null (removed); untouched scripts keep their text */
function fileText(oldText, data, changed) {
  const eol = /\r\n/.test(oldText || "") ? "\r\n" : "\n", bom = /^\uFEFF/.test(oldText || "") ? "\uFEFF" : "";
  const entries = oldText != null ? topEntries(oldText) : [];
  const keepOld = entries && entries.length === Object.keys(parseJsonSafe(oldText)).length;
  const indent = (entries && entries[0] && entries[0].indent) || "  ";
  const parts = [];
  const seen = new Set();
  if (keepOld) for (const e of entries) {
    seen.add(e.key);
    if (Object.prototype.hasOwnProperty.call(changed, e.key)) { if (changed[e.key] !== null) parts.push([e.key, pretty(changed[e.key], indent)]); }
    else parts.push([e.key, e.value]);
  }
  else for (const [k, v] of Object.entries(data)) { seen.add(k); if (!Object.prototype.hasOwnProperty.call(changed, k)) parts.push([k, pretty(v, indent)]); else if (changed[k] !== null) parts.push([k, pretty(changed[k], indent)]); }
  for (const [k, v] of Object.entries(changed)) if (!seen.has(k) && v !== null) parts.push([k, pretty(v, indent)]);
  const body = parts.length ? "{\n" + parts.map(([k, v]) => indent + JSON.stringify(k) + ": " + v).join(",\n") + "\n}\n" : "{}\n";
  return bom + body.replace(/\r?\n/g, eol);
}
function parseJsonSafe(t) { try { return t == null ? {} : parseJson(t) || {}; } catch (e) { return {}; } }

/** write changed scripts into a loaded pack: each into the file that holds it, new ones into `newFile`. Refuses when a
    file changed on disk since it was loaded. -> [file names written] */
function savePack(pack, changed, newFile) {
  if (!writable(pack.dir)) throw new UserError(`the pack '${pack.rel}' is outside the folders this server writes (scripts/, out/, tests/packs/, examples/<mod>/OStimVN/scripts/)`, "copy the story into a pack under out/studio/ with write_story");
  const byFile = {};
  for (const [id, v] of Object.entries(changed)) {
    const f = pack.owner[id] || newFile;
    if (!f) throw new UserError(`no file for the new script '${id}'`, "give a file name (\"file\": \"my-story.json\")");
    if (!/^[A-Za-z0-9][A-Za-z0-9._ -]*\.json$/.test(f) || f === "pack.json") throw new UserError(`'${f}' is not a pack file name`, 'use a name like "my-story.json" (letters, digits, . _ -; not pack.json)');
    if (pack.broken[f]) throw new UserError(`${f} does not load (${pack.broken[f]}), so it is never written`, "fix the file by hand, or write the story into another file (\"file\": \"new.json\")");
    (byFile[f] = byFile[f] || {})[id] = v;
  }
  const written = [];
  for (const [f, ch] of Object.entries(byFile)) {
    const abs = path.join(pack.dir, f);
    const before = pack.files[f] ? pack.files[f].text : null;
    const now = fs.existsSync(abs) ? readText(abs) : null;
    if (now !== before) throw new UserError(`${pack.rel}/${f} changed on disk while this edit ran`, "repeat the call: it reads the file again");
    writeAtomic(abs, fileText(before, pack.files[f] ? pack.files[f].data : {}, ch));
    written.push(f);
  }
  return written;
}

module.exports = { ROOT, SCENES_DIR, UserError, CheckCore, ScriptText, WouldPlay, scenes, sceneOf, checkOptions, notInstalled, actorTypes, characters, fixtureCharacters,
  listPacks, findPack, loadPack, createPack, savePack, writable, relOf, isPackDir, readJson, pretty, fileText, topEntries, writeAtomic };
