#!/usr/bin/env node
// Drives the osv-studio MCP server over stdio: initialize, tools/list, a story in a temp pack under out/ (new_story,
// add_beat, set_choice, add_line), check, refusals, find_scenes, scene_info, next_scenes, would_play, export/import
// text, write_story, read_story, list_packs, resources, prompts; then tools/check-scripts.js on the pack (the same
// verdict). The temp pack is removed at the end. Test scenes are base OStim ones from docs/resources.md.
//   node tools/studio-mcp/test.js        exit 0 when every step passes
"use strict";
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const PACK = `out/mcp-test-${process.pid}`;
const PACK_ABS = path.join(ROOT, PACK);
const TEST_ACTIONS = ["hug", "holdinghand", "kissing", "cuddling", "holdinghead", "pattinghead", "holdingbody"];
const STORY = "osvtest-walk";
// the quest steps' pack (a story written as a file: they need no installed scenes) and the mod folder export_esp makes
const QPACK_ID = `mcp-quest-${process.pid}`, QPACK = `out/${QPACK_ID}`;
const QPACK_ABS = path.join(ROOT, QPACK), QMOD_ABS = path.join(ROOT, "out", "studio-mods", QPACK_ID);
// the translation steps' pack: written in German (pack.json "language": "de"), translated into English and French
const TPACK = `out/mcp-lang-${process.pid}`, TPACK_ABS = path.join(ROOT, TPACK);

// characters always from the mock's fixture list: a running game (or a mod adding a second "Lydia") must not change the result
const env = Object.assign({}, process.env, { OSV_GAME_URL: "http://127.0.0.1:9", OSV_SERVE_URL: "http://127.0.0.1:9" });
const srv = spawn(process.execPath, [path.join(__dirname, "server.js")], { cwd: ROOT, env, stdio: ["pipe", "pipe", "pipe"] });
let buf = "", nextId = 1, stderr = "";
const waiting = new Map();
srv.stdout.setEncoding("utf8");
srv.stdout.on("data", (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    const w = waiting.get(m.id);
    if (w) { waiting.delete(m.id); w(m); }
  }
});
srv.stderr.on("data", (c) => (stderr += c));
function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout: ${method}`)), 60000);
    waiting.set(id, (m) => { clearTimeout(t); resolve(m); });
    srv.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}
const notify = (method, params) => srv.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
async function call(name, args) {
  const m = await rpc("tools/call", { name, arguments: args });
  if (m.error) throw new Error(`${name}: rpc error ${m.error.message}`);
  const text = m.result.content[0].text;
  let json = null; try { json = JSON.parse(text); } catch (e) { /* text reply */ }
  return { isError: !!m.result.isError, text, json };
}

let passed = 0, failed = 0;
function ok(cond, what, extra) {
  if (cond) { passed++; console.log("  ok   " + what); }
  else { failed++; console.log("  FAIL " + what + (extra ? "\n       " + String(extra).slice(0, 1500).replace(/\n/g, "\n       ") : "")); }
}
const good = (r) => !r.isError;

async function main() {
  console.log("osv-studio MCP test, temp pack " + PACK);
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "osv-test", version: "1" } });
  ok(init.result && init.result.serverInfo.name === "osv-studio" && init.result.protocolVersion === "2025-06-18", "initialize");
  notify("notifications/initialized");
  const list = await rpc("tools/list", {});
  const names = list.result.tools.map((t) => t.name);
  const want = ["guide", "list_packs", "read_story", "new_story", "edit_story", "add_beat", "edit_beat", "add_line", "set_choice", "write_story", "check", "find_scenes", "scene_info", "next_scenes", "scene_words", "list_characters", "list_actor_types", "would_play", "export_text", "import_text",
    "list_quests", "new_quest", "edit_quest", "add_start", "preview_quest", "export_esp", "list_translations", "set_translations"];
  ok(want.every((n) => names.includes(n)), `tools/list has ${want.length} tools`, names.join(", "));
  ok(list.result.tools.every((t) => /Example:/.test(t.description) && t.inputSchema.type === "object"), "every tool has an example and a schema");
  ok((await rpc("ping", {})).result !== undefined, "ping");
  ok((await rpc("no/such", {})).error.code === -32601, "unknown method -> -32601");

  const g = await call("guide", { topic: "rules" });
  ok(good(g) && /exactly one of: next/.test(g.text), "guide");

  await quests();
  await translations();

  // the story and scene steps need base OStim's scenes (local.config.json "mo2" / "ostimScenes", or OSTIM_SCENES);
  // without them (CI, a fresh clone) those steps are skipped, and the server-only steps still run
  const probe = await call("find_scenes", { include_transitions: true, limit: 1 });
  if (!(good(probe) && probe.json && probe.json.installed > 0)) {
    console.log("  skip the story, scene, would_play and text steps: no installed OStim scenes (set \"mo2\" and \"profile\" in local.config.json)");
    const res0 = await rpc("resources/read", { uri: "osv://guide" });
    ok(res0.result && /Writing an OStim VN story/.test(res0.result.contents[0].text), "resources/read osv://guide");
    const pr0 = await rpc("prompts/get", { name: "write-story", arguments: { idea: "a walk" } });
    ok(pr0.result && pr0.result.messages.length === 1, "prompts/get");
    return;
  }

  // ---- a story, step by step
  let r = await call("new_story", { pack: PACK, pack_name: "MCP test", id: STORY, title: "A walk (test)", pairing: "MF", partner: "Lydia", start_scene: "OStim2PStandingApartMF", start_beat: "meet",
    lines: [{ who: "narrator", text: "The road is quiet." }, "lydia: Shall we walk a while, {player}?"] });
  ok(good(r) && r.json.ok && fs.existsSync(path.join(PACK_ABS, "pack.json")) && fs.existsSync(path.join(PACK_ABS, STORY + ".json")), "new_story makes the pack and the story", r.text);
  ok(good(r) && r.json.check.errors === 0, "new_story: no check errors", r.text);
  r = await call("add_beat", { pack: PACK, story: STORY, id: "talk", after: "meet", scene: "OStim2PStandingHoldingMF", lines: [{ who: "player", text: "Gladly." }] });
  ok(good(r) && r.json.check.errors === 0 && r.json.story.some((l) => /-> talk/.test(l)), "add_beat after meet", r.text);
  r = await call("set_choice", { pack: PACK, story: STORY, beat: "talk", text: "Hug her", next: "hug", new_beat: { scene: "OStim2PStandingHugMF", lines: [{ who: "lydia", text: "Oh. Hello to you too." }] } });
  ok(good(r) && r.json.check.errors === 0, "set_choice makes 'hug'", r.text);
  r = await call("set_choice", { pack: PACK, story: STORY, beat: "talk", text: "Take her hand", next: "hands", sets: { "osvtest.hands": "+1" }, prompt: "What now?",
    new_beat: { scene: "OStim2PStandingHandHoldingLowMF", lines: [{ who: "lydia", emotion: "happy", text: "Lead the way." }] } });
  ok(good(r) && r.json.check.errors === 0, "set_choice makes 'hands'", r.text);
  r = await call("add_line", { pack: PACK, story: STORY, beat: "talk", who: "Lydia", text: "The sun is low already." });
  ok(good(r) && r.json.story.some((l) => /lydia: The sun is low/.test(l)), "add_line (who in any case)", r.text);
  r = await call("edit_beat", { pack: PACK, story: STORY, beat: "talk", set: { speed: 0 } });
  ok(good(r), "edit_beat set speed", r.text);
  // faces, excitement, climax, objects, moans, onClimax, sequence (docs/reference.md section 9d)
  r = await call("edit_beat", { pack: PACK, story: STORY, beat: "talk", set: { excitement: { lydia: 40 }, climax: { player: "hold" }, expression: { lydia: "kiss" }, mute: false, onClimax: { everyone: "hug" } } });
  ok(good(r) && r.json.story.some((l) => /\[talk\].*excitement \{"lydia":40\}.*onClimax/.test(l)), "edit_beat sets excitement, climax, expression, mute, onClimax", r.text);
  r = await call("edit_beat", { pack: PACK, story: STORY, beat: "talk", set: { climax: { player: "later" } } });
  ok(r.isError && /"hold"/.test(r.text) && /EXAMPLE:/.test(r.text), "a wrong climax value is refused with the values", r.text);
  r = await call("edit_beat", { pack: PACK, story: STORY, beat: "talk", set: { onClimax: { lydia: "nowhere" } } });
  ok(r.isError && /'nowhere' does not exist/.test(r.text), "onClimax to a beat that doesn't exist is refused", r.text);
  r = await call("edit_beat", { pack: PACK, story: STORY, beat: "hug", rename: "embrace" });
  ok(good(r) && r.json.story.some((l) => /onClimax \{"everyone":"embrace"\}/.test(l)), "a rename follows onClimax", r.text);
  r = await call("edit_beat", { pack: PACK, story: STORY, beat: "embrace", rename: "hug" });
  r = await call("add_line", { pack: PACK, story: STORY, beat: "talk", who: "lydia", text: "Mm.", expression: "moan" });
  ok(good(r) && r.json.story.some((l) => /\[face moan\]: Mm\./.test(l)), "add_line with an expression", r.text);
  r = await call("edit_story", { pack: PACK, story: STORY, set: { mute: { lydia: true }, onClimax: { lydia: "hands" } } });
  ok(good(r) && r.json.check.errors === 0, "edit_story sets the story's mute and onClimax", r.text);
  r = await call("edit_beat", { pack: PACK, story: STORY, beat: "talk", remove: ["excitement", "climax", "expression", "mute", "onClimax"] });
  r = await call("edit_story", { pack: PACK, story: STORY, remove: ["mute", "onClimax"] });

  r = await call("check", { pack: PACK, story: STORY });
  ok(good(r) && r.json.ok === true && r.json.errors === 0, `check: ok (${r.json && r.json.warnings} warnings)`, r.text);

  // ---- errors say what and how
  r = await call("add_line", { pack: PACK, story: STORY, beat: "talk", who: "bob", text: "Hi." });
  ok(r.isError && /FIX:/.test(r.text) && /lydia/.test(r.text), "add_line with an unknown speaker is refused with a fix", r.text);
  r = await call("add_beat", { pack: PACK, story: STORY, id: "x", scene: "OStim2PStandingHugM" });
  ok(r.isError && /OStim2PStandingHugMF/.test(r.text), "an unknown scene id suggests the closest", r.text);
  r = await call("edit_beat", { pack: PACK, story: STORY, beat: "hug", set: { scene: "OStim1PStandingM" } });
  ok(r.isError && /refused/.test(r.text) && /FIX:/.test(r.text), "an edit that adds a check error is refused", r.text);
  r = await call("add_beat", { pack: PACK, story: STORY });
  ok(r.isError && /'id' is missing/.test(r.text) && /EXAMPLE:/.test(r.text), "a missing argument names it and gives an example", r.text);
  r = await call("edit_beat", { pack: PACK, story: STORY, beat: "talk", delete: true });
  ok(r.isError && /meet/.test(r.text), "deleting a linked beat is refused", r.text);
  r = await call("new_story", { pack: PACK, version_of: STORY, pairing: "FF" });
  ok(r.isError && /refused/.test(r.text), "a version that copies MF scenes for FF is refused", r.text);

  // ---- scenes
  r = await call("find_scenes", { pairing: "MF", furniture: "none", actions_within: TEST_ACTIONS, limit: 5 });
  ok(good(r) && r.json.total > 0 && r.json.scenes.length <= 5 && r.json.scenes.every((s) => s.slots && s.furniture === "none" && Array.isArray(s.actions)), `find_scenes (MF, no furniture, actions_within): ${r.json && r.json.total} of ${r.json && r.json.installed}`, r.text);
  const all = await call("find_scenes", { include_transitions: true, limit: 1 });
  ok(good(all) && all.json.total === all.json.installed && all.json.total > 1000, `find_scenes with no filter lists every installed scene (${all.json && all.json.total})`);
  r = await call("find_scenes", { pairing: "MF", furniture: "none", text: "osvtest-no-such-words", limit: 5 });
  ok(good(r) && r.json.total === 0 && r.json.without && r.json.without.text > 0 && !r.json.without.furniture, "find_scenes with no result: \"without\" names the filter to drop", r.text);
  r = await call("find_scenes", { fits_story: { pack: PACK, story: STORY }, actions_any: ["hug"], limit: 50 });
  ok(good(r) && r.json.scenes.some((s) => s.id === "OStim2PStandingHugMF"), "find_scenes fits_story", r.text);
  r = await call("find_scenes", { connects_from: "OStim2PStandingHugMF", actions_within: TEST_ACTIONS });
  ok(good(r) && r.json.scenes.some((s) => s.id === "OStim2PStandingHoldingMF"), "find_scenes connects_from", r.text);
  r = await call("scene_info", { scene: "OStim2PStandingHugMF" });
  ok(good(r) && r.json.base && r.json.actions.some((a) => a.type === "hug") && r.json.slots.length === 2, "scene_info", r.text);
  r = await call("next_scenes", { scene: "OStim2PStandingHugMF", fits_story: { pack: PACK, story: STORY } });
  ok(good(r) && r.json.moves_to.some((m) => m.id === "OStim2PStandingHoldingMF"), "next_scenes", r.text);
  // what scenes show (OStimNet's descriptions and intents, bundled or installed; Navigator's auto-description)
  ok(good(r) && r.json.moves_to.every((m) => typeof m.desc === "string" && m.desc.length > 10 && m.desc.length <= 90), "next_scenes: a short description per move", r.text);
  r = await call("scene_info", { scene: "OStim2PStandingHugMF", names: ["Ralof", "Lydia"] });
  ok(good(r) && /^Ralof /.test(r.json.description) && /Lydia/.test(r.json.description) && !/scenedata/.test(r.json.description) && r.json.description_from === "ostimnet" && r.json.intent === "platonic",
    "scene_info: the description with the actors' names, its source and the intent", r.text);
  r = await call("find_scenes", { pairing: "MF", intent: "romantic", text: "kiss", limit: 5 });
  ok(good(r) && r.json.total > 0 && r.json.scenes.every((s) => /romantic/.test(s.intent) && /kiss/i.test(s.desc + s.id)), `find_scenes: intent and text over the descriptions (${r.json && r.json.total})`, r.text);
  r = await call("find_scenes", { positions: ["doggy style"], pairing: "MF", limit: 3, desc: "none" });
  ok(good(r) && r.json.total > 0 && r.json.scenes.every((s) => s.positions.includes("doggystyle") && s.desc === undefined), "find_scenes: positions by alias, desc none", r.text);
  r = await call("find_scenes", { intent: "spicy" });
  ok(r.isError && /platonic/.test(r.text), "find_scenes: an unknown intent is refused with the list", r.text);
  r = await call("find_scenes", { pairing: "MF", furniture: "bed", limit: 50 });
  ok(good(r) && r.json.scenes.every((s) => typeof s.desc === "string" && s.desc.length > 10 && !/scenedata/.test(s.desc)), "find_scenes: every scene has a description (written or built)", r.text);
  r = await call("scene_words", { kind: "all", pairing: "MF", min: 2 });
  ok(good(r) && r.json.actions.vaginalsex > 0 && r.json.actions.hug > 0 && Object.keys(r.json.tags).length > 0 && r.json.intents_known.length === 6 && r.text.length < 20000, `scene_words: real action and tag names with counts (${r.text.length} chars)`, r.text.slice(0, 300));
  r = await call("list_characters", { query: "lydia" });
  ok(good(r) && r.json.characters.some((c) => c.id === "Skyrim.esm|0A2C8E"), `list_characters (${r.json && r.json.source})`, r.text);
  r = await call("list_actor_types", {});
  ok(good(r) && r.json.some((t) => t.type === "npc"), "list_actor_types");

  // ---- would it play?
  r = await call("would_play", { pack: PACK, story: STORY, player_sex: "M", actors: [{ name: "Lydia", sex: "F" }] });
  ok(good(r) && r.json.plays === true, "would_play: plays for a man and Lydia", r.text);
  r = await call("would_play", { pack: PACK, story: STORY, player_sex: "F", actors: [{ name: "Lydia" }] });
  ok(good(r) && r.json.plays === false && r.json.reason === "sexes" && r.json.fix, "would_play: not for two women, with a fix", r.text);
  r = await call("would_play", { pack: PACK, story: STORY, player_sex: "M", actors: [{ id: "Skyrim.esm|01A696", sex: "F" }] });
  ok(good(r) && r.json.plays === false && r.json.reason === "cast", "would_play: the cast needs Lydia", r.text);
  // a flag unmet: the reason is "flags" (not "sexes" from another version), and "route" names the route it is from
  r = await call("write_story", { pack: PACK, scripts: {
    "osvtest-flags": { title: "Flags", pairing: "MF", trigger: ["manual", "quest"], cast: { lydia: { id: "Skyrim.esm|0A2C8E" } }, requires: { flags: { "osvtest.met": 1 } },
      start: "a", beats: { a: { scene: "OStim2PStandingApartMF", say: [{ who: "lydia", text: "Again?" }], end: true } } } } });
  ok(good(r) && r.json.ok, "write_story: a story that needs a flag", r.text);
  r = await call("would_play", { pack: PACK, story: "osvtest-flags", player_sex: "M", actors: [{ name: "Lydia", sex: "F" }] });
  ok(good(r) && r.json.plays === false && r.json.reason === "flags" && r.json.routes.some((x) => x.how === r.json.route) && r.json.routes.every((x) => x.reason === "flags"), "would_play: flags unmet -> flags, with its route", r.text);
  r = await call("would_play", { pack: PACK, story: "osvtest-flags", player_sex: "M", actors: [{ name: "Lydia", sex: "F" }], flags: { "osvtest.met": 1 } });
  ok(good(r) && r.json.plays === true, "would_play: flags met -> plays", r.text);

  // ---- text round trip
  r = await call("export_text", { pack: PACK, stories: [STORY] });
  ok(good(r) && /== script osvtest-walk/.test(r.text) && /-- beat talk/.test(r.text), "export_text");
  const txt2 = r.text.replace("Gladly.", "Gladly, yes.");
  r = await call("import_text", { pack: PACK, text: txt2, dry_run: true });
  ok(good(r) && r.json.dry_run, "import_text dry run", r.text);
  r = await call("import_text", { pack: PACK, text: txt2 });
  ok(good(r) && r.json.story.some((l) => /Gladly, yes\./.test(l)), "import_text", r.text);
  r = await call("import_text", { pack: PACK, text: txt2.replace("-> hug", "-> nowhere") });
  ok(r.isError, "import_text with a broken target is refused", r.text);

  // ---- whole-story writes
  r = await call("write_story", { pack: PACK, scripts: { "osvtest-short": { title: "Short", start: "a", beats: { a: { scene: "OStim2PStandingApartMF", say: [{ who: "partner", text: "Hello." }], next: "missing" } } } } });
  ok(r.isError && /next 'missing' does not exist/.test(r.text) && !fs.existsSync(path.join(PACK_ABS, "osvtest-short.json")), "write_story refuses an invalid story and writes nothing", r.text);
  r = await call("write_story", { pack: PACK, scripts: { "osvtest-short": { title: "Short", pairing: "MF", start: "a", beats: { a: { scene: "OStim2PStandingApartMF", say: [{ who: "partner", text: "Hello, {player}." }], end: true } } } } });
  ok(good(r) && r.json.ok, "write_story writes a valid story", r.text);
  r = await call("edit_story", { pack: PACK, story: "osvtest-short", set: { trigger: ["manual", "quest"] } });
  ok(good(r), "edit_story", r.text);
  const before = fs.readFileSync(path.join(PACK_ABS, STORY + ".json"), "utf8");
  r = await call("edit_story", { pack: PACK, story: "osvtest-short", delete: true });
  ok(good(r) && !JSON.parse(fs.readFileSync(path.join(PACK_ABS, "osvtest-short.json"), "utf8"))["osvtest-short"], "edit_story delete", r.text);
  ok(fs.readFileSync(path.join(PACK_ABS, STORY + ".json"), "utf8") === before, "other files are left as they are");

  r = await call("read_story", { pack: PACK, story: STORY });
  ok(good(r) && r.json.script.cast.lydia.id === "Skyrim.esm|0A2C8E" && r.json.check.errors === 0, "read_story", r.text);
  r = await call("list_packs", { pack: PACK });
  ok(good(r) && r.json[0].stories.some((s) => s.id === STORY && s.for === "Man + Woman"), "list_packs", r.text);

  // ---- resources, prompts
  const res = await rpc("resources/read", { uri: "osv://guide" });
  ok(res.result && /Writing an OStim VN story/.test(res.result.contents[0].text), "resources/read osv://guide");
  const pr = await rpc("prompts/get", { name: "write-story", arguments: { idea: "a walk" } });
  ok(pr.result && pr.result.messages.length === 1, "prompts/get");

  // ---- the same verdict as tools/check-scripts.js
  const cs = spawnSync(process.execPath, [path.join(ROOT, "tools", "check-scripts.js"), PACK_ABS], { encoding: "utf8" });
  ok(cs.status === 0, "tools/check-scripts.js passes the pack", cs.stdout + cs.stderr);
  JSON.parse(fs.readFileSync(path.join(PACK_ABS, STORY + ".json"), "utf8"));
}

// ---- quests (docs/quests.md): need no installed scenes, so they run everywhere. The story is written as a file
async function quests() {
  fs.mkdirSync(QPACK_ABS, { recursive: true });
  fs.writeFileSync(path.join(QPACK_ABS, "pack.json"), JSON.stringify({ id: QPACK_ID, name: "MCP quest test", author: "test" }, null, 2) + "\n");
  fs.writeFileSync(path.join(QPACK_ABS, "talks.json"), JSON.stringify({ "osvtest-talk": { title: "A talk", trigger: ["manual", "quest"], pairing: "MF", start: "a",
    beats: { a: { scene: "OStim2PStandingApartMF", say: [{ who: "partner", text: "Hello, {player}." }], end: true } } },
    "osvtest-pet": { title: "A good dog", trigger: ["manual", "quest"], pairing: [{ sex: "F" }, { type: "canine", sex: "M" }], cast: { dog: {} }, start: "a",
      beats: { a: { scene: "OCrCanineIdleFC", say: [{ who: "narrator", text: "{dog} wags his tail." }], end: true } } } }, null, 2) + "\n");
  let r = await call("new_quest", { pack: QPACK, quest: "favor", title: "A Favor", stages: [
    { stage: 10, journal: "Lydia wants a word.", objectives: [{ text: "Talk to Lydia", target: "Lydia" }] },
    { stage: 20, journal: "We talked.", complete: true }] });
  ok(good(r) && r.json.ok && r.json.actors[0].key === "lydia" && r.json.actors[0].ref === "Skyrim.esm|0A2C94" && r.json.actors[0].kind === "human", "new_quest: quests.json with Lydia (id and placed ref)", r.text);
  ok(JSON.parse(fs.readFileSync(path.join(QPACK_ABS, "pack.json"), "utf8")).api === 2, "new_quest sets pack.json \"api\": 2");
  r = await call("add_start", { pack: QPACK, quest: "favor", id: "evening", npc: "lydia", say: "A word?", reply: "Of course.", story: "osvtest-talk",
    when: { stage: 10, hour: "18-4", pairing: "mf", flags: { "osvtest.ok": ">=1" } }, on_end: { stage: 20, flags: { "osvtest.done": 1 } } });
  ok(good(r) && r.json.check.errors === 0 && r.json.conditions.includes("the player is male") && /18:00/.test(r.json.in_words), "add_start with time, pairing and flags", r.text);
  r = await call("add_start", { pack: QPACK, quest: "favor", id: "evening", npc: "lydia", say: "x", reply: "y" });
  ok(r.isError && /already/.test(r.text) && /FIX:/.test(r.text), "add_start refuses a second 'evening'", r.text);
  r = await call("add_start", { pack: QPACK, quest: "favor", id: "other", npc: "lydia", say: "x", reply: "y", story: "no-such-story" });
  ok(r.isError && /no story 'no-such-story'/.test(r.text), "add_start refuses a story the pack doesn't have", r.text);
  r = await call("add_start", { pack: QPACK, quest: "favor", id: "other", npc: "lydia", say: "x", reply: "y", when: { pairing: "MM" }, on_end: { complete: true } });
  ok(r.isError && /never happens/.test(r.text), "add_start refuses two men with Lydia (a check error)", r.text);
  r = await call("preview_quest", { pack: QPACK, player_sex: "M", hour: 20, flags: { "osvtest.ok": 1 }, talk: [{ quest: "favor", start: "evening" }] });
  const last = good(r) && r.json.steps[r.json.steps.length - 1];
  ok(good(r) && r.json.steps[0].lines[0].shown && last.journal[0].completed && r.json.flags["osvtest.done"] === 1, "preview_quest: the line shows, the story ends, the quest completes", r.text);
  r = await call("preview_quest", { pack: QPACK, player_sex: "F", hour: 12, talk: [{ quest: "favor", start: "evening" }] });
  ok(good(r) && r.json.steps[1].shown === false && r.json.steps[1].why_not.length >= 2, "preview_quest: a woman at noon without the flag gets no line", r.text);
  r = await call("edit_quest", { pack: QPACK, quest: "favor", set: { title: "A Small Favor" }, add_stage: { stage: 15, journal: "Lydia will think about it." } });
  ok(good(r) && r.json.quests[0].title === "A Small Favor" && r.json.quests[0].stages.length === 3, "edit_quest: title and a stage", r.text);
  // a creature actor: Meeko is a dog (OStim type "canine"); a creature can't be talked to, its start is a prompt
  r = await call("add_start", { pack: QPACK, quest: "favor", id: "pet", npc: "Meeko", actor_type: "canine", how: "talk", say: "Good boy?", reply: "Woof." });
  ok(r.isError && /creature/.test(r.text) && /interact/.test(r.text), "add_start refuses Talk to with a creature", r.text);
  r = await call("add_start", { pack: QPACK, quest: "favor", id: "pet", npc: "Meeko", actor_type: "canine", prompt: "Pet", story: "osvtest-pet", when: { stage: 10, pairing: "MF" } });
  ok(r.isError && /player's sex/.test(r.text), "add_start refuses a human pairing with a creature", r.text);
  r = await call("add_start", { pack: QPACK, quest: "favor", id: "pet", npc: "Meeko", actor_type: "canine", prompt: "Pet", story: "osvtest-pet", when: { stage: 10, pairing: "woman" }, on_end: { flags: { "osvtest.pets": "+1" } } });
  ok(good(r) && r.json.how === "interact" && r.json.actor.type === "canine" && r.json.check.errors === 0 && r.json.conditions.includes("the player is female")
    && r.json.conditions.includes("the quest is running") && /Interact with Meeko \(canine\): Pet/.test(r.json.in_words), "add_start: an Interact start on a dog, for a female player", r.text);
  r = await call("preview_quest", { pack: QPACK, player_sex: "F", talk: [{ quest: "favor", start: "pet" }] });
  const pet = good(r) && r.json.steps[0].lines.find((x) => x.start === "pet");
  ok(pet && pet.shown && pet.how === "interact" && pet.prompt === "Pet" && pet.plays === "osvtest-pet" && r.json.flags["osvtest.pets"] === 1, "preview_quest: the prompt shows for a woman and plays the creature version", r.text);
  r = await call("preview_quest", { pack: QPACK, player_sex: "M" });
  ok(good(r) && r.json.steps[0].lines.find((x) => x.start === "pet").shown === false, "preview_quest: not for a man", r.text);
  r = await call("list_quests", { pack: QPACK });
  ok(good(r) && r.json[0].quests[0].starts[0].id === "evening" && r.json[0].check.errors === 0, "list_quests", r.text);
  r = await call("check", { pack: QPACK });
  ok(good(r) && r.json.errors === 0 && r.json.items.some((i) => /quests\.json/.test(i.where) && /stage 15/.test(i.where)), "check includes the quests (stage 15 is never set: a warning)", r.text);
  r = await call("export_esp", { pack: QPACK });
  const espFile = path.join(QMOD_ABS, "OSVQ_" + QPACK_ID.split("-").map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join("") + ".esp");
  ok(good(r) && r.json.lint === "clean" && fs.existsSync(espFile) && r.json.files.length === 2, "export_esp writes the plugin and the SEQ file", r.text);
  const saved = JSON.parse(fs.readFileSync(path.join(QPACK_ABS, "quests.json"), "utf8"));
  ok(saved.quests.favor.fids && saved.quests.favor.starts[0].fids.gate && saved.nextFormId, "export_esp saves the form ids back to quests.json", JSON.stringify(saved));
  const Esp = require(path.join(ROOT, "view/dev/studio/js/esp.js"));
  const first = fs.existsSync(espFile) ? fs.readFileSync(espFile) : Buffer.alloc(0);
  const parsed = Esp.parse(new Uint8Array(first));
  ok(!parsed.errors.length && parsed.tes4.header.light && Esp.lint(parsed, { light: true }).length === 0, "the plugin parses, is light and lints clean");
  const perk = Esp.describe(parsed).find((x) => x.type === "PERK");
  ok(perk && perk.entries.length === 1 && perk.entries[0].word === "Pet" && perk.entries[0].tabs === 2 && saved.quests.favor.fids.perk && saved.quests.favor.starts.find((s) => s.id === "pet").fids.effect,
    "export_esp: the Interact start is a perk entry (Activate, 2 condition tabs) with its spell and effect", JSON.stringify(perk));
  r = await call("export_esp", { pack: QPACK });
  ok(good(r) && fs.existsSync(espFile) && Buffer.compare(first, fs.readFileSync(espFile)) === 0, "a second export gives the same bytes (stable ids)");
  const cs = spawnSync(process.execPath, [path.join(ROOT, "tools", "check-scripts.js"), QPACK_ABS], { encoding: "utf8" });
  ok(cs.status === 0, "tools/check-scripts.js passes the quest pack", cs.stdout + cs.stderr);
  r = await call("edit_quest", { pack: QPACK, quest: "favor", delete: true });
  ok(good(r) && !JSON.parse(fs.readFileSync(path.join(QPACK_ABS, "quests.json"), "utf8")).quests.favor, "edit_quest delete", r.text);
}

// a pack whose main language is German: the texts are plain German strings; English and French are translations
async function translations() {
  fs.mkdirSync(TPACK_ABS, { recursive: true });
  fs.writeFileSync(path.join(TPACK_ABS, "pack.json"), JSON.stringify({ id: path.basename(TPACK), name: "MCP language test", language: "de" }, null, 2) + "\n");
  const story = { "osvtest-lang": { title: "Ein Spaziergang", pairing: "MF", start: "a", beats: {
    a: { scene: "OStim2PStandingApartMF", say: [{ who: "partner", text: "Hallo, {player}." }, { who: "player", text: "Hallo." }], prompt: "Was nun?",
      choices: [{ text: "Gehen", next: "b" }, { text: "Bleiben", next: "b" }] },
    b: { say: [{ who: "partner", text: "Gut." }], end: true } } } };
  const file = path.join(TPACK_ABS, "walk.json");
  fs.writeFileSync(file, JSON.stringify(story, null, 2) + "\n");
  let r = await call("list_packs", { pack: TPACK });
  ok(good(r) && r.json[0].language === "de" && r.json[0].stories[0].title === "Ein Spaziergang", "list_packs: the main language and the title in it", r.text);
  r = await call("list_translations", { pack: TPACK, lang: "en" });
  ok(good(r) && r.json.main_language === "de" && r.json.total === 7 && r.json.missing === 7 && r.json.texts[0].key === "osvtest-lang/title" && r.json.texts[0].source === "Ein Spaziergang",
    "list_translations: every text is missing in English, with its German source", r.text);
  r = await call("list_translations", { pack: TPACK, lang: "de" });
  ok(r.isError && /main language/.test(r.text), "list_translations refuses the main language", r.text);
  r = await call("set_translations", { pack: TPACK, lang: "en", texts: { "osvtest-lang/a/line/0": "Hello." } });
  ok(r.isError && /placeholders differ/.test(r.text), "set_translations refuses a translation that drops a {placeholder}", r.text);
  r = await call("set_translations", { pack: TPACK, lang: "en", texts: { "osvtest-lang/title": "A walk", "osvtest-lang/a/line/0": "Hello, {player}.", "osvtest-lang/a/prompt": "What now?" } });
  const s1 = JSON.parse(fs.readFileSync(file, "utf8"))["osvtest-lang"], m1 = JSON.parse(fs.readFileSync(path.join(TPACK_ABS, "pack.json"), "utf8"));
  ok(good(r) && r.json.done === 3 && r.json.missing === 4 && s1.title.de === "Ein Spaziergang" && s1.title.en === "A walk" && s1.beats.a.say[1].text === "Hallo." &&
    Array.isArray(m1.translatedFrom.en) && m1.translatedFrom.en.length === 3 && m1.language === "de", "set_translations fills English next to the German and records it in pack.json", r.text + JSON.stringify(m1));
  // the German line changes: its English translation is outdated
  s1.beats.a.say[0].text.de = "Guten Abend, {player}.";
  fs.writeFileSync(file, JSON.stringify({ "osvtest-lang": s1 }, null, 2) + "\n");
  r = await call("list_translations", { pack: TPACK, lang: "en" });
  const out = r.json && r.json.texts.find((t) => t.key === "osvtest-lang/a/line/0");
  ok(good(r) && out && out.status === "outdated" && out.text === "Hello, {player}." && r.json.outdated === 1, "list_translations: a changed German line makes its translation outdated", r.text);
  r = await call("export_text", { pack: TPACK, lang: "en" });
  ok(good(r) && /^# de: Guten Abend, \{player\}\.$/m.test(r.text) && /# changed:/.test(r.text) && /^@title A walk$/m.test(r.text), "export_text for English: German sources as # de:, the changed one marked", r.text);
  r = await call("set_translations", { pack: TPACK, lang: "en", confirm: ["osvtest-lang/a/line/0"] });
  ok(good(r) && r.json.outdated === 0 && r.json.done === 3, "set_translations confirm: an outdated translation that still fits", r.text);
  // the AI route: export French, fill one text, import it back
  r = await call("export_text", { pack: TPACK, lang: "fr" });
  const fr = r.text.replace(/^@title $/m, "@title Une promenade");
  r = await call("import_text", { pack: TPACK, text: fr });
  const s2 = JSON.parse(fs.readFileSync(file, "utf8"))["osvtest-lang"], m2 = JSON.parse(fs.readFileSync(path.join(TPACK_ABS, "pack.json"), "utf8"));
  ok(good(r) && s2.title.fr === "Une promenade" && s2.title.de === "Ein Spaziergang" && s2.beats.b.say[0].text === "Gut." && Array.isArray(m2.translatedFrom.fr) && m2.translatedFrom.fr.length === 1,
    "import_text of a French text: only French changes, and it is recorded", r.text + JSON.stringify(m2));
  let cs = spawnSync(process.execPath, [path.join(ROOT, "tools", "check-scripts.js"), TPACK_ABS], { encoding: "utf8" });
  ok(cs.status === 0 && /translated: en 3\/7, fr 1\/30/.test(cs.stdout), "check-scripts: missing translations are no problem", cs.stdout + cs.stderr);
  // a text with no German (the main language) is an error
  s2.beats.b.say[0].text = { en: "Good." };
  fs.writeFileSync(file, JSON.stringify({ "osvtest-lang": s2 }, null, 2) + "\n");
  cs = spawnSync(process.execPath, [path.join(ROOT, "tools", "check-scripts.js"), TPACK_ABS], { encoding: "utf8" });
  ok(cs.status === 1 && /no text in the main language \(de\)/.test(cs.stdout), "check-scripts: a text without the main language is an error", cs.stdout);
  // a new pack in another main language
  const NPACK = `out/mcp-lang-new-${process.pid}`;
  r = await call("write_story", { pack: NPACK, language: "fr", scripts: { "osvtest-fr": { title: "Bonjour", start: "a", beats: { a: { say: [{ who: "narrator", text: "Bonjour." }], end: true } } } }, file: "fr.json" });
  const nm = fs.existsSync(path.join(ROOT, NPACK, "pack.json")) ? JSON.parse(fs.readFileSync(path.join(ROOT, NPACK, "pack.json"), "utf8")) : {};
  ok(good(r) && nm.language === "fr", "write_story: a new pack takes \"language\"", r.text + JSON.stringify(nm));
  try { fs.rmSync(path.join(ROOT, NPACK), { recursive: true, force: true }); } catch (e) { /* removed at the end */ }
}

main().catch((e) => { failed++; console.log("  FAIL " + e.stack); }).finally(() => {
  srv.stdin.end();
  srv.kill();
  for (const d of [QPACK_ABS, QMOD_ABS, TPACK_ABS]) try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { console.log("could not remove " + d + ": " + e.message); }
  try { fs.rmSync(PACK_ABS, { recursive: true, force: true }); } catch (e) { console.log("could not remove " + PACK_ABS + ": " + e.message); }
  console.log(`${passed} passed, ${failed} failed${fs.existsSync(PACK_ABS) ? "" : " (temp pack removed)"}`);
  if (failed && stderr.trim()) console.log("server stderr:\n" + stderr.slice(-3000));
  process.exit(failed ? 1 : 0);
});
