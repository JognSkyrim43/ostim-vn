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
  const want = ["guide", "list_packs", "read_story", "new_story", "edit_story", "add_beat", "edit_beat", "add_line", "set_choice", "write_story", "check", "find_scenes", "scene_info", "next_scenes", "list_characters", "list_actor_types", "would_play", "export_text", "import_text"];
  ok(want.every((n) => names.includes(n)), `tools/list has ${want.length} tools`, names.join(", "));
  ok(list.result.tools.every((t) => /Example:/.test(t.description) && t.inputSchema.type === "object"), "every tool has an example and a schema");
  ok((await rpc("ping", {})).result !== undefined, "ping");
  ok((await rpc("no/such", {})).error.code === -32601, "unknown method -> -32601");

  const g = await call("guide", { topic: "rules" });
  ok(good(g) && /exactly one of: next/.test(g.text), "guide");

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
  r = await call("find_scenes", { fits_story: { pack: PACK, story: STORY }, actions_any: ["hug"], limit: 50 });
  ok(good(r) && r.json.scenes.some((s) => s.id === "OStim2PStandingHugMF"), "find_scenes fits_story", r.text);
  r = await call("find_scenes", { connects_from: "OStim2PStandingHugMF", actions_within: TEST_ACTIONS });
  ok(good(r) && r.json.scenes.some((s) => s.id === "OStim2PStandingHoldingMF"), "find_scenes connects_from", r.text);
  r = await call("scene_info", { scene: "OStim2PStandingHugMF" });
  ok(good(r) && r.json.base && r.json.actions.some((a) => a.type === "hug") && r.json.slots.length === 2, "scene_info", r.text);
  r = await call("next_scenes", { scene: "OStim2PStandingHugMF", fits_story: { pack: PACK, story: STORY } });
  ok(good(r) && r.json.moves_to.some((m) => m.id === "OStim2PStandingHoldingMF"), "next_scenes", r.text);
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

main().catch((e) => { failed++; console.log("  FAIL " + e.stack); }).finally(() => {
  srv.stdin.end();
  srv.kill();
  try { fs.rmSync(PACK_ABS, { recursive: true, force: true }); } catch (e) { console.log("could not remove " + PACK_ABS + ": " + e.message); }
  console.log(`${passed} passed, ${failed} failed${fs.existsSync(PACK_ABS) ? "" : " (temp pack removed)"}`);
  if (failed && stderr.trim()) console.log("server stderr:\n" + stderr.slice(-3000));
  process.exit(failed ? 1 : 0);
});
