#!/usr/bin/env node
/* End-to-end checks of the Studio's home page, both guide paths and the live MCP link, in headless Chrome (driven
   over the DevTools protocol: no npm packages) against the dev server on the fake game of tools/studio-mock.js.
     1. /mcp with no page open: initialize and tools/list answer from the manifest, a tool call says to open the Studio
     2. home page and the first-launch choice; the "By hand" guide, step by step, to its end
     3. the "With an AI assistant" guide: this script plays the AI app, calling the tools over POST /mcp, and checks
        that each change shows in the page (the activity list, one undo step named "AI: ...", the open mod)
     3b. Play's states and the layout: a mod with no story (an empty state, no scene), a quest's Talk (the start's
        actor plays the partner, the dialogue box beside the panel, the quest moves on by itself), a choice that leads
        to a scene step with no lines (a note with a way on), the toolbar's More menu, and the top bar, the steps and
        the editors at 1280x720 and 390x844
   Screenshots go to out/studio-e2e/. The mods it makes (out/studio/e2e-*) are deleted at the end.
     4. (--opencode) a real OpenCode session: `opencode run` with the Studio's link in opencode.json makes one tool
        call, and the page shows it
   usage: node tools/studio-e2e.js [--app] [--opencode [provider/model]] [--port N] [--keep] [--chrome <path>]
     --app   against the desktop app's server (studio-app build, --serve, its state in out/mock-game/e2e-state)
             instead of the dev server, so the Rust side of the link is tested too
   Needs Google Chrome (or Chromium / Edge) and python3. Exit code 1 when a check fails. */
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const cp = require("child_process");
const mock = require("./studio-mock.js");

const ROOT = path.join(__dirname, "..");
const SHOTS = path.join(ROOT, "out", "studio-e2e");
const argv = process.argv.slice(2);
const opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const PORT = Number(opt("--port", "8783"));
const BASE = process.env.OSV_E2E_BASE || `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
function ok(cond, what, detail) {
  if (cond) { passed++; console.log("  ok   " + what); }
  else { failed++; console.log("  FAIL " + what + (detail !== undefined ? ": " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : "")); }
  return !!cond;
}

// ---------------------------------------------------------------- the server and the MCP client
async function mcp(method, params, id) {
  const body = { jsonrpc: "2.0", method, params: params || {} };
  if (id !== null) body.id = id || Math.floor(Math.random() * 1e9);
  const r = await fetch(BASE + "/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify(body) });
  if (r.status === 202) return null;
  return r.json();
}
async function tool(name, args) {
  const r = await mcp("tools/call", { name, arguments: args || {} });
  const c = r && r.result && r.result.content && r.result.content[0];
  return { error: !!(r && r.result && r.result.isError) || !!(r && r.error), text: c ? c.text : JSON.stringify(r) };
}
async function waitFor(fn, ms, what) {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch (e) { v = null; }
    if (v) return v;
    if (Date.now() - t0 > (ms || 8000)) throw new Error("timed out waiting for " + (what || "a condition"));
    await sleep(150);
  }
}

// ---------------------------------------------------------------- Chrome over the DevTools protocol
function chromePath() {
  const c = [opt("--chrome"), process.env.CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
  return c.find((p) => fs.existsSync(p));
}
async function launchChrome() {
  const bin = chromePath();
  if (!bin) throw new Error("no Chrome found (pass --chrome <path>)");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "osv-e2e-"));
  const proc = cp.spawn(bin, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    // software WebGL, so the scene preview draws in a headless browser too
    "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1440,900", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
  const portFile = path.join(profile, "DevToolsActivePort");
  await waitFor(() => fs.existsSync(portFile) && fs.readFileSync(portFile, "utf8").includes("\n"), 15000, "Chrome to start");
  const port = fs.readFileSync(portFile, "utf8").split("\n")[0];
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find((p) => p.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let n = 0; const waiting = new Map(); const errors = [];
  ws.onmessage = (m) => {
    const j = JSON.parse(m.data);
    if (j.id && waiting.has(j.id)) { const w = waiting.get(j.id); waiting.delete(j.id); if (j.error) w.rej(new Error(j.error.message)); else w.res(j.result); }
    if (j.method === "Runtime.exceptionThrown") errors.push(j.params.exceptionDetails.exception ? j.params.exceptionDetails.exception.description : j.params.exceptionDetails.text);
    if (j.method === "Runtime.consoleAPICalled" && j.params.type === "error") errors.push(j.params.args.map((a) => a.value || a.description).join(" "));
  };
  const send = (method, params) => new Promise((res, rej) => { const id = ++n; waiting.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params: params || {} })); });
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const B = {
    errors,
    async go(url) { await send("Page.navigate", { url }); await sleep(400); await waitFor(() => B.eval("document.readyState === 'complete' && !!window.StudioReady"), 15000, "the Studio to load"); await sleep(500); },
    async eval(expr) {
      const r = await send("Runtime.evaluate", { expression: `(async () => (${expr}))()`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
      return r.result.value;
    },
    async shot(name) {
      fs.mkdirSync(SHOTS, { recursive: true });
      await sleep(450);   // the coach mark's ring slides to its target
      const r = await send("Page.captureScreenshot", { format: "png" });
      const f = path.join(SHOTS, name + ".png");
      fs.writeFileSync(f, Buffer.from(r.data, "base64"));
      return f;
    },
    /** clicks the first element matching the CSS selector whose text starts with `text` (when given) */
    async click(sel, text) {
      const done = await B.eval(`(() => { const els = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.getClientRects().length && (${JSON.stringify(text || "")} === "" || e.textContent.trim().startsWith(${JSON.stringify(text || "")})));
        if (!els.length) return false; els[0].scrollIntoView({ block: "center" }); els[0].click(); return true; })()`);
      if (!done) throw new Error(`nothing to click: ${sel} ${text || ""}`);
      await sleep(250);
    },
    async type(sel, value) {
      await B.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
    },
    /** the viewport size (CSS px) */
    async size(w, h) { await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(300); },
    step: () => B.eval(`(() => { const c = document.querySelector(".tour-card:not([hidden])"); return c ? { n: c.querySelector(".tour-n").textContent, title: c.querySelector("h3").textContent } : null; })()`),
    close() { try { ws.close(); } catch (e) { /* closed */ } proc.kill(); setTimeout(() => fs.rmSync(profile, { recursive: true, force: true }), 800); },
  };
  return B;
}
/** waits until the guide shows the step with this title */
async function atStep(B, title, ms) {
  return waitFor(async () => { const s = await B.step(); return s && s.title === title ? s : null; }, ms || 8000, `the step "${title}"`).catch(async (e) => { ok(false, `reach the step "${title}"`, (await B.step()) || "no guide card"); throw e; });
}

// ---------------------------------------------------------------- the checks
async function noPage() {
  console.log("MCP with no Studio page open");
  const init = await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "studio-e2e", version: "1" } });
  ok(init && init.result && init.result.serverInfo, "initialize answers", init);
  await mcp("notifications/initialized", {}, null);
  const list = await mcp("tools/list", {});
  ok(list && list.result && list.result.tools.some((t) => t.name === "new_story") && list.result.tools.some((t) => t.name === "add_start"), "tools/list has the story and quest tools");
  const r = await tool("list_packs");
  ok(r.error && /not open/i.test(r.text), "a tool call says to open the Studio first", r.text.slice(0, 120));
}

async function handPath(B, stamp) {
  console.log("Home page and the By hand guide");
  await B.go(BASE + "/dev/studio/");
  ok(await B.eval(`!document.getElementById("home").hidden`), "the home page shows on launch");
  ok(await B.eval(`!Store.state.pack && document.getElementById("steps").hidden`), "no mod is opened by default, so no steps bar");
  ok(await B.eval(`!document.querySelector("#packSel")`), "no pack dropdown");
  ok(await B.eval(`!!document.querySelector(".md-guide")`), "the first-launch choice is asked");
  console.log("  shot " + path.relative(ROOT, await B.shot("01-first-launch")));
  await B.click('.md-guide [data-guide="hand"]');
  ok(await B.eval(`Prefs.get("guide") === "hand"`), "the choice is kept");
  let s = await atStep(B, "Create your mod");
  ok(s.n === "Step 1 of 9", "the hand path has 9 steps", s.n);
  console.log("  shot " + path.relative(ROOT, await B.shot("02-hand-step1-home")));
  await B.click("#homeCreate");
  await B.type('.md-create input[aria-label="Mod name"]', `E2E Hand ${stamp}`);
  await B.click('.md-create [data-start="empty"]');
  console.log("  shot " + path.relative(ROOT, await B.shot("03-create-mod")));
  await B.click(".md-create .md-foot .primary");
  await atStep(B, "Quests: a line that starts it");
  const dir = await B.eval("Store.state.pack.dir");
  ok(/^out\/studio\/e2e-hand-/.test(dir), "the mod is made from the name alone", dir);
  ok(await B.eval(`Store.state.pack.meta.name`) === `E2E Hand ${stamp}`, "its name");
  ok(await B.eval(`Store.state.mode === "quest" && !document.getElementById("steps").hidden && document.getElementById("modName").textContent === ${JSON.stringify(`E2E Hand ${stamp}`)}`), "an empty mod opens at step 1, Quests, with its name in the top bar");
  ok(await B.eval(`[...document.querySelectorAll("#steps [data-mode]")].map((b) => b.textContent.replace(/\\s+/g, "")).join("|")`) === "1Quests|2Stories|3Play", "the steps bar reads 1 Quests, 2 Stories, 3 Play");
  console.log("  shot " + path.relative(ROOT, await B.shot("04-hand-quests-empty")));

  await B.click(".qm-empty .primary");
  await B.type('.md input[aria-label="Quest title"]', "An evening by the fire");
  await B.click(".md-foot .primary", "Make quest");
  ok(await B.eval(`!document.querySelector(".qm-start input[aria-label='Key']") && !/Talk to .*\\(stage/.test(document.querySelector(".qm-starts") ? document.querySelector(".qm-starts").textContent : "")`), "no raw key field and no duplicate Talk to line");
  await B.eval(`(() => { const m = Store.quests(false), k = Object.keys(m.quests)[0];
    m.npcs.lydia = { id: "Skyrim.esm|0A2C8E", name: "Lydia", female: true };
    m.quests[k].starts.push({ id: "talk", npc: "lydia", say: "Sit with me?", reply: "Gladly.", when: { stage: 10 }, onEnd: {} });
    Store.questsChanged({ structural: true }); QuestMode.render(); return true; })()`);
  await atStep(B, "Stories: who is in it");
  console.log("  shot " + path.relative(ROOT, await B.shot("05-hand-quest-start")));
  await B.click('#steps [data-mode="build"]');
  await B.click(".bl-sidehead .add");
  console.log("  shot " + path.relative(ROOT, await B.shot("06-hand-story")));
  await B.click(".tour-foot .primary", "Any pair is fine");
  await atStep(B, "Pick the first scene");
  // the scene, lines and choice are set the way the editor sets them (the same Store calls), the rest is clicked
  await B.eval(`(() => { const s = Store.script(); s.beats.start.scene = "fx_stand"; Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  await atStep(B, "Write two lines");
  await B.eval(`(() => { const s = Store.script(); s.beats.start.say = [{ who: "partner", text: "The fire is warm tonight." }, { who: "player", text: "Stay a while." }]; Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  await atStep(B, "Add a choice that branches");
  console.log("  shot " + path.relative(ROOT, await B.shot("07-hand-choice")));
  await B.eval(`(() => { const s = Store.script(); delete s.beats.start.end;
    s.beats.talk = { scene: "fx_sit", say: [{ who: "partner", text: "Tell me a story." }], end: true };
    s.beats.close = { scene: "mk_embrace", say: [{ who: "partner", text: "Come here." }], end: true };
    s.beats.start.choices = [{ text: "Sit and talk", next: "talk" }, { text: "Hold her close", next: "close" }];
    Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  await atStep(B, "Back to Quests: play the story, then move on");
  await B.click('#steps [data-mode="quest"]');
  await B.eval(`(() => { const m = Store.quests(false), q = Object.values(m.quests)[0], st = Object.keys(Store.scripts())[0];
    q.starts[0].story = st; if (!q.stages.some((x) => x.stage === 20)) q.stages.push({ stage: 20, journal: "", objectives: [], complete: true });
    q.starts[0].onEnd = { stage: 20 }; Store.questsChanged({ structural: true }); QuestMode.render(); return true; })()`);
  await atStep(B, "Play: try it as in game");
  console.log("  shot " + path.relative(ROOT, await B.shot("08-hand-quest-linked")));
  ok(await B.eval(`/: "Sit with me\\?"/.test(document.querySelector("#quest svg") ? document.querySelector("#quest svg").textContent : "")`), "the flow shows the start's line");
  await B.click(".qm-start button", "Try it in Play");
  await B.click(".pl-qline button", "Talk");
  await atStep(B, "Export it as a mod");
  console.log("  shot " + path.relative(ROOT, await B.shot("09-hand-play")));
  await B.click("#packMenu summary");
  console.log("  shot " + path.relative(ROOT, await B.shot("10-mod-menu")));
  await B.click("#exportMod");
  await B.click(".md .md-foot .primary");   // "Export", or "Save and export" while an autosave is still on its way
  await atStep(B, "Your mod is made", 15000);
  console.log("  shot " + path.relative(ROOT, await B.shot("11-hand-done")));
  ok(await B.eval("!Store.state.dirty"), "export saved the mod");
  ok(await B.eval(`!/\bnull\b/.test(document.querySelector(".md-mod").textContent)`), "the export report has no stray \"null\" line");
  await B.click(".tour-foot .primary", "Finish");
  ok(!(await B.step()), "Finish closes the guide");

  // a creature actor: its starts are Interact (a prompt on the actor), Talk to is off with the reason shown
  await B.click(".md .md-foot button", "Close");
  await B.click('#steps [data-mode="quest"]');
  await B.eval(`(() => { const m = Store.quests(false), q = Object.values(m.quests)[0];
    m.npcs.farkas = { id: "Skyrim.esm|01A692", name: "Farkas", female: false, type: "mockwolf" };
    q.starts.push({ id: "beast", npc: "farkas", interact: "Approach", refuse: "Farkas growls.", when: { stage: 10, pairing: "F" }, onEnd: {} });
    Store.questsChanged({ structural: true }); QuestMode.render(); return true; })()`);
  await B.eval(`(() => { const c = [...document.querySelectorAll(".qm-start")].pop(); c.scrollIntoView({ block: "center" }); return true; })()`);
  console.log("  shot " + path.relative(ROOT, await B.shot("11b-quest-creature")));
  ok(await B.eval(`(() => { const c = [...document.querySelectorAll(".qm-start")].pop(), t = [...c.querySelectorAll(".qm-how button")].find((b) => b.textContent === "Talk to");
    return !!t && t.disabled && !!c.querySelector(".qm-why") && /Approach/.test(document.querySelector("#quest svg").textContent); })()`), "a creature's start is Interact, Talk to is off and says why, the flow shows the prompt");
  return dir;
}

async function aiPath(B, stamp) {
  console.log("The With an AI assistant guide and the live MCP link");
  await B.go(BASE + "/dev/studio/?guide=ai");
  await atStep(B, "Pick an AI that will write it");
  console.log("  shot " + path.relative(ROOT, await B.shot("12-ai-note")));
  await B.click(".tour-foot .primary", "Got it");
  await atStep(B, "Create your mod");
  await B.click("#homeCreate");
  await B.type('.md-create input[aria-label="Mod name"]', `E2E AI ${stamp}`);
  await B.click('.md-create [data-start="empty"]');
  await B.click(".md-create .md-foot .primary");
  await atStep(B, "Connect your AI");
  const dir = await B.eval("Store.state.pack.dir");
  console.log("  shot " + path.relative(ROOT, await B.shot("13-ai-connect")));
  ok(await B.eval(`document.querySelector(".tour-card .cn-code pre").textContent.includes('"type": "remote"')`), "the OpenCode config is offered");

  // this script is the AI app from here on
  await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "studio-e2e", version: "1" } });
  const packs = await tool("list_packs");
  ok(!packs.error && packs.text.includes(dir.split("/").pop()), "list_packs runs in the page and sees the new mod", packs.text.slice(0, 160));
  await atStep(B, "Your first request: a quest with a story");
  ok(await B.eval(`document.getElementById("aiBtn").classList.contains("on")`), "the AI button turns green");
  const pack = dir.split("/").pop();
  const q = await tool("new_quest", { pack, quest: "evening", title: "An evening with Lydia" });
  ok(!q.error, "new_quest", q.text.slice(0, 200));
  await atStep(B, "Watch it work");
  let st = await B.eval(`({ open: Store.state.pack.dir, has: !!(Store.quests(false) || { quests: {} }).quests.evening, mode: Store.state.mode, dirty: Store.state.dirty, undo: BuildHistory.labels().undoLabel, feed: OsvMcpBridge.feed()[0] })`);
  ok(st.open === dir && st.has, "the quest is in the open mod at once");
  ok(st.mode === "quest", "Follow AI shows Quests", st.mode);
  ok(await waitFor(() => B.eval("!Store.state.dirty && document.getElementById(\"save\").dataset.state === \"saved\""), 8000, "the autosave").catch(() => false), "and saved on its own (autosave)");
  ok(/^AI: /.test(st.undo || ""), "one undo step named after the AI's change", st.undo);
  ok(st.feed && st.feed.undo && st.feed.ok, "an entry in the activity list", st.feed);
  console.log("  shot " + path.relative(ROOT, await B.shot("14-ai-first-change")));
  const made = await tool("new_story", { pack, id: "campfire", title: "By the campfire", pairing: "MF", start_scene: "fx_stand",
    lines: [{ who: "partner", text: "You came." }, { who: "player", text: "I said I would." }] });
  ok(!made.error, "new_story", made.text.slice(0, 200));
  const b1 = await tool("add_beat", { pack, story: "campfire", id: "talk", after: "start", scene: "fx_sit", lines: [{ who: "partner", text: "Sit with me." }], end: true });
  const b2 = await tool("set_choice", { pack, story: "campfire", beat: "start", text: "Sit down", next: "talk" });
  ok(!b1.error && !b2.error, "add_beat and set_choice", (b1.text + " " + b2.text).slice(0, 200));
  ok(await B.eval(`Store.state.mode === "build" && !!Store.scripts().campfire`), "Follow AI moves to Stories for the story");
  // Undo takes back the AI's last change, and Redo puts it back
  await B.click("#undo");
  ok(await B.eval(`!Store.scripts().campfire.beats.start.choices`), "Undo takes back the AI's last change");
  await B.click("#redo");
  ok(await B.eval(`!!Store.scripts().campfire.beats.start.choices`), "Redo puts it back");
  const a = await tool("add_start", { pack, quest: "evening", id: "talk", npc: "Lydia", say: "Sit by the fire?", reply: "Gladly.", story: "campfire", on_end: { complete: true } });
  ok(!a.error, "add_start", a.text.slice(0, 300));
  await atStep(B, "Review it and play it");
  ok(await B.eval(`document.querySelectorAll("#aiPanel .ai-row").length >= 5`), "each change is listed");
  ok(await B.eval(`Store.state.mode === "quest" && !!document.getElementById("qm-start-talk")`), "Follow AI shows the start it made");
  console.log("  shot " + path.relative(ROOT, await B.shot("15-ai-feed")));
  await B.click(".qm-start button", "Try it in Play");
  await B.click(".pl-qline button", "Talk");
  await atStep(B, "Export it as a mod");
  console.log("  shot " + path.relative(ROOT, await B.shot("16-ai-play")));
  await B.click("#packMenu summary");
  await B.click("#exportMod");
  await B.click(".md .md-foot .primary");   // "Export", or "Save and export" while an autosave is still on its way
  await atStep(B, "Your mod is made", 15000);
  console.log("  shot " + path.relative(ROOT, await B.shot("17-ai-done")));
  await B.click(".tour-foot .primary", "Finish");

  // a file changed on disk while the Studio is open is taken over (nothing unsaved in it)
  const f = path.join(ROOT, ...dir.split("/"), await B.eval(`Store.fileOf("campfire")`));
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  j.campfire.title = "By the campfire (edited on disk)";
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
  await waitFor(() => B.eval(`Store.scripts().campfire.title === "By the campfire (edited on disk)"`), 8000, "the disk change to load").then(() => ok(true, "a change on disk is reloaded"), () => ok(false, "a change on disk is reloaded"));
  await B.go(BASE + "/dev/studio/");
  ok(await B.eval(`!document.querySelector(".md-guide")`), "the choice is asked once");
  ok(await B.eval(`Store.state.mode === "home"`), "the home page shows again on the next launch");
  console.log("  shot " + path.relative(ROOT, await B.shot("18-home-mods")));
  await B.click("#homeExample");
  const ex = await B.eval(`({ cats: [...document.querySelectorAll(".md-examples .hm-excat h3")].map((x) => x.firstChild.textContent), names: [...document.querySelectorAll(".md-examples .hm-exwhat b")].map((x) => x.textContent) })`);
  ok(ex.cats.slice(0, 4).join(",") === "Showcase,Tutorials,Recipes,Examples", "the examples are grouped", ex.cats);
  ok(!ex.names.some((n) => /^OStim VN( dev tests)?$/.test(n)), "the built-in pack and the dev tests are not offered", ex.names);
  console.log("  shot " + path.relative(ROOT, await B.shot("19-home-examples")));
  await B.click(".md-examples .md-foot button", "Close");
  return dir;
}

/** Play's states and the layout at small sizes, on two mods written to disk here: one with no story, one with a
    quest whose start (Serana) plays a story with a choice that leads to a scene step with no lines */
async function playAndLayout(B, stamp) {
  console.log("Play: empty state, Talk, a scene step with no lines, More; the layout at 1280x720 and 390x844");
  const mk = (name, meta, files) => {
    const d = path.join(ROOT, "out", "studio", name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "pack.json"), JSON.stringify(Object.assign({ id: name, author: "e2e", version: "1.0.0" }, meta), null, 2));
    for (const [f, j] of Object.entries(files)) fs.writeFileSync(path.join(d, f), JSON.stringify(j, null, 2));
    return "out/studio/" + name;
  };
  const empty = mk(`e2e-play-empty-${stamp}`, { name: "E2E no stories" }, { "scripts.json": {} });
  const full = mk(`e2e-play-${stamp}`, { name: "E2E Serana by the fire, a mod with a name too long for the top bar" }, {
    "scripts.json": { "e2e-fire": { title: "By the fire", pairing: "MF", start: "start", beats: {
      start: { scene: "fx_stand", say: [{ who: "partner", text: "You came back. I was starting to think the cold had taken you." }, { who: "player", text: "Not yet." }],
        prompt: "What now?", choices: [{ text: "Sit with her", next: "sit" }, { text: "Kiss her", next: "beat1" }] },
      sit: { scene: "fx_sit", say: [{ who: "partner", text: "Sit. The fire is warm." }], end: true },
      beat1: { say: [], end: true } } } },
    "quests.json": { plugin: "OSVQ_E2EFire.esp", npcs: { serana: { id: "Dawnguard.esm|002B6C", name: "Serana", female: true } },
      quests: { fire: { title: "By the fire", type: "side", startsWithGame: true,
        stages: [{ stage: 10, journal: "Serana waits by the fire.", objectives: [{ text: "Talk to Serana", target: "serana", index: 10 }] }, { stage: 20, journal: "We sat by the fire.", complete: true, objectives: [] }],
        starts: [{ id: "talk", npc: "serana", say: "Sit with me?", reply: "Gladly.", story: "e2e-fire", when: { stage: 10 }, onEnd: { stage: 20 } }] } } },
  });
  await B.size(1280, 720);
  await B.go(BASE + "/dev/studio/");
  const open = async (dir, mode) => { await B.eval(`Store.loadPacks().then(() => Store.loadPack(${JSON.stringify(dir)})).then(() => { Store.setMode(${JSON.stringify(mode)}); return true; })`); await sleep(600); };

  // a mod with no story: an empty state, no scene and no stray lines behind it
  await open(empty, "play");
  await waitFor(() => B.eval(`!document.querySelector(".pl-empty").hidden`), 8000, "the empty state");
  ok(await B.eval(`!PlayMode.frame() && !PlayMode.host.st && /no stories yet/.test(document.querySelector(".pl-empty").textContent)`), "Play on a mod with no story shows an empty state, with no overlay page or scene");
  console.log("  shot " + path.relative(ROOT, await B.shot("21-play-empty")));

  // the toolbar: Story, Restart and Talk in sight; the rest under More
  await open(full, "play");
  await waitFor(() => B.eval(`!!PlayMode.frame() && !!PlayMode.frame().contentWindow.Director && PlayMode.frame().contentWindow.Director.active`), 15000, "the story to play");
  const bar = await B.eval(`(() => { const vis = (e) => !!e && e.getClientRects().length > 0 && !e.closest("details:not([open])");
    const k = (n) => document.querySelector('#play [data-k="' + n + '"]');
    return { main: ["script", "restart", "questbtn"].every((n) => vis(k(n))), more: ["flagsbtn", "cam", "logbtn", "check", "standins"].every((n) => !vis(k(n)) && k(n).closest(".pl-more")) }; })()`);
  ok(bar.main && bar.more, "the Play toolbar shows Story, Restart and Talk; Flags, Camera, Log, Would it play? and stand-ins are under More", bar);
  await B.eval(`(() => { document.querySelector(".pl-more").open = true; return true; })()`);
  console.log("  shot " + path.relative(ROOT, await B.shot("22-play-more")));
  await B.eval(`(() => { document.querySelector(".pl-more").open = false; return true; })()`);

  // a quest's start: the actor of the start is the partner, the dialogue box is beside the panel, nothing to grade
  await B.eval(`(() => { PlayQuest.open(); return true; })()`);
  await B.click(".pl-qline button", "Talk");
  await waitFor(() => B.eval(`(() => { const D = PlayMode.frame() && PlayMode.frame().contentWindow.Director; return !!D && D.active && D.name === "e2e-fire"; })()`), 15000, "the start's story to play");
  await sleep(800);
  const lay = await B.eval(`(() => { const panel = document.querySelector(".pl-quest").getBoundingClientRect(), f = PlayMode.frame(), fr = f.getBoundingClientRect();
    const box = f.contentDocument.getElementById("vnDlg").getBoundingClientRect(), say = f.contentDocument.querySelector("#vnDlg .say, #vnDlg [class*=say]");
    const partner = document.querySelector('.pl-cast input[data-role="partner"]');
    return { frameLeft: fr.left, panelRight: panel.right, boxLeft: fr.left + box.left, boxRight: fr.left + box.right, boxBottom: fr.top + box.bottom, frameRight: fr.right, frameBottom: fr.bottom,
      font: say ? parseFloat(getComputedStyle(say).fontSize) : 0, partner: partner ? partner.value : null,
      grade: [...document.querySelectorAll(".pl-quest button")].some((b) => /reached its end|stopped early/i.test(b.textContent)), who: f.contentDocument.querySelector("#vnDlg").textContent }; })()`);
  ok(lay.frameLeft >= lay.panelRight - 1 && lay.boxLeft >= lay.panelRight && lay.boxRight <= lay.frameRight + 1 && lay.boxBottom <= lay.frameBottom + 1, "the dialogue box is beside the Talk panel, fully in view", lay);
  ok(lay.font >= 16, "the dialogue text reads at 1280x720 (16 px or more)", lay.font);
  ok(lay.partner === "Serana" && /Serana/.test(lay.who), "the start's actor (Serana) plays the partner, in the toolbar and the dialogue", { partner: lay.partner, who: lay.who });
  ok(!lay.grade, "Play doesn't ask whether the story reached its end");
  console.log("  shot " + path.relative(ROOT, await B.shot("23-play-talk")));

  // a choice to a scene step with no lines: a note says so and goes on; the quest moves on by itself
  await B.eval(`(() => { const D = PlayMode.frame().contentWindow.Director; D.choose(1); return true; })()`);
  await waitFor(() => B.eval(`!document.querySelector(".pl-note").hidden`), 10000, "the no-lines note");
  ok(await B.eval(`/has no lines yet/.test(document.querySelector(".pl-note").textContent) && !document.querySelector('.pl-note [data-k="noteGo"]').hidden`), "a scene step with no lines shows a note with Go on");
  console.log("  shot " + path.relative(ROOT, await B.shot("24-play-no-lines")));
  await B.click('.pl-note [data-k="noteGo"]');
  await waitFor(() => B.eval(`/stage 20, completed/.test(document.querySelector(".pl-quest-body").textContent)`), 8000, "the quest to move on").then(() => ok(true, "Go on ends the story and the quest moves on by itself"), () => ok(false, "Go on ends the story and the quest moves on by itself"));
  ok(await B.eval(`document.querySelector(".pl-note").hidden`), "the note goes when the story ends");

  // the layout at 390x844: the top bar's buttons and the steps in view, the editors stacked, no sideways scroll
  for (const [w, hgt] of [[1280, 720], [390, 844]]) {
    await B.size(w, hgt);
    for (const mode of ["quest", "build", "play"]) {
      await B.eval(`(() => { Store.setMode(${JSON.stringify(mode)}); return true; })()`);
      await sleep(700);
      const r = await B.eval(`(() => { const W = innerWidth, H = innerHeight, inView = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= -1 && r.right <= W + 1 && r.top >= -1 && r.bottom <= H + 1; };
        const top = ["homeBtn", "save", "aiBtn", "guideBtn"].map((id) => document.getElementById(id)).concat([...document.querySelectorAll("#steps button")]);
        const pane = document.getElementById(${JSON.stringify(mode)}), side = pane.querySelector(".bl-side, .qm-side"), main = pane.querySelector(".bl-main, .qm-main");
        return { top: top.filter((e) => !inView(e)).map((e) => e.id || e.textContent.trim()), scroll: document.scrollingElement.scrollWidth > W + 1 || document.scrollingElement.scrollTop !== 0,
          paneTop: pane.getBoundingClientRect().top, barBottom: document.getElementById("top").getBoundingClientRect().bottom,
          mainW: main ? main.getBoundingClientRect().width : W, sideW: side ? side.getBoundingClientRect().width : 0 }; })()`);
      ok(!r.top.length && !r.scroll && r.paneTop >= r.barBottom - 1, `${w}x${hgt} ${mode}: Home, the steps, Save, AI and Guide are in view, under them the pane, no sideways scroll`, r);
      if (w < 600 && mode !== "play") ok(r.mainW >= w - 2 && r.sideW >= w - 2, `${w}x${hgt} ${mode}: the side column stacks above the editor at full width`, r);
      console.log("  shot " + path.relative(ROOT, await B.shot(`25-layout-${w}-${mode}`)));
    }
  }
  await B.size(390, 844);
  await B.eval(`(() => { Store.setMode("play"); PlayMode.restart(); PlayQuest.open(); return true; })()`);
  await waitFor(() => B.eval(`!!PlayMode.frame() && !PlayMode.frame().hidden && !!PlayMode.frame().contentWindow.Director && PlayMode.frame().contentWindow.Director.active`), 15000, "the story to play again");
  await sleep(800);
  const narrow = await B.eval(`(() => { const p = document.querySelector(".pl-quest").getBoundingClientRect(), f = PlayMode.frame(); if (!f) return { frame: false };
    const fr = f.getBoundingClientRect(); return { panelBottom: p.bottom, frameTop: fr.top, frameH: fr.height }; })()`);
  ok(narrow.frameTop >= narrow.panelBottom - 1 && narrow.frameH > 200, "390 px: the Talk panel is above the overlay page, not over it", narrow);
  console.log("  shot " + path.relative(ROOT, await B.shot("26-play-390-talk")));
  await B.size(1440, 900);
  return [empty, full];
}

/** a real AI app: OpenCode, configured as the Connect window says, asked for one read-only tool call */
async function openCode(B) {
  console.log("A real OpenCode session");
  const i = argv.indexOf("--opencode"), m = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : "opencode/deepseek-v4.1-flash-free";
  // outside the checkout, so OpenCode has only the MCP link to work with (in here it finds the CLI tools too)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "osv-opencode-"));
  // the same settings the Connect your AI window gives for OpenCode
  const cfg = await B.eval(`(() => { const pre = [...OsvConnect.render({ client: "opencode" }).querySelectorAll(".cn-code pre")][0]; return pre.textContent; })()`);
  fs.writeFileSync(path.join(dir, "opencode.json"), cfg);
  const before = await B.eval("OsvMcpBridge.feed().length");
  const r = cp.spawnSync("opencode", ["run", "-m", m, "--auto", "Call the MCP tool ostimvn_list_packs once (no shell commands, no files), then answer with the number of mods it lists. Do nothing else."],
    { cwd: dir, env: Object.assign({}, process.env, { PWD: dir }), encoding: "utf8", timeout: 240000 });
  if (r.error) { ok(false, "opencode runs", r.error.message); return; }
  const said = ((r.stdout || "") + (r.stderr || "")).replace(/\x1b\[[0-9;]*m/g, "").trim();
  console.log("  OpenCode said: " + said.slice(-1500).replace(/\n/g, "\n    "));
  const feed = await B.eval("OsvMcpBridge.feed()");
  ok(feed.length > before && feed.some((e) => e.tool === "list_packs"), "its tool call ran in the page", feed.slice(0, 2));
  const st = await B.eval("OsvMcpBridge.status()");
  ok(st.client && /opencode/i.test(String(st.client.name)), "the page names the client", st.client);
  console.log("  shot " + path.relative(ROOT, await B.shot("20-opencode")));
  fs.rmSync(dir, { recursive: true, force: true });
}

async function main() {
  const cfg = mock.build();
  let server;
  if (argv.includes("--app")) {
    const bin = mock.appBinary();
    if (!bin) { console.log("No app build: cd studio-app/src-tauri && cargo build"); process.exit(1); }
    const state = path.join(mock.OUT, "e2e-state");
    fs.rmSync(state, { recursive: true, force: true });
    console.log("Server: " + path.relative(ROOT, bin));
    server = cp.spawn(bin, ["--serve", "--repo", ROOT, "--state", state, "--port", String(PORT)], { env: Object.assign({}, process.env, mock.env(cfg)), stdio: ["ignore", "ignore", "pipe"] });
  } else {
    server = cp.spawn(process.platform === "win32" ? "python" : "python3", [path.join(ROOT, "tools", "ui-serve.py"), String(PORT)],
      { env: Object.assign({}, process.env, mock.env(cfg)), stdio: ["ignore", "ignore", "pipe"] });
  }
  let serr = ""; server.stderr.on("data", (d) => { serr += d; });
  const made = [];
  let B = null;
  try {
    await waitFor(async () => (await fetch(BASE + "/dev/studio/")).ok, 15000, "the dev server");
    await noPage();
    B = await launchChrome();
    const stamp = Date.now().toString(36);
    made.push(await handPath(B, stamp));
    made.push(await aiPath(B, stamp));
    made.push(...await playAndLayout(B, stamp));
    if (argv.includes("--opencode")) { await B.eval("OsvMcpBridge.panel(true)"); await openCode(B); }
    const errs = B.errors.filter((e) => !/favicon|anim\/index\.json|Failed to load resource|WebGL context could not be created/i.test(String(e)));
    ok(!errs.length, "no errors in the page", errs.slice(0, 5));
  } catch (e) {
    failed++; console.log("  FAIL " + e.message);
    if (B) { try { console.log("  shot " + path.relative(ROOT, await B.shot("zz-failure"))); } catch (e2) { /* page gone */ } }
    if (serr.trim()) console.log(serr.trim().split("\n").slice(-12).join("\n"));
  } finally {
    if (B) B.close();
    server.kill();
    if (!argv.includes("--keep")) {
      for (const d of made) if (/^out\/studio\/e2e-/.test(d)) fs.rmSync(path.join(ROOT, ...d.split("/")), { recursive: true, force: true });
      for (const d of fs.existsSync(path.join(ROOT, "out", "studio")) ? fs.readdirSync(path.join(ROOT, "out", "studio")) : []) if (/^e2e-/.test(d)) fs.rmSync(path.join(ROOT, "out", "studio", d), { recursive: true, force: true });
      for (const d of fs.existsSync(path.join(ROOT, "out", "studio-mods")) ? fs.readdirSync(path.join(ROOT, "out", "studio-mods")) : []) if (/^E2E /i.test(d)) fs.rmSync(path.join(ROOT, "out", "studio-mods", d), { recursive: true, force: true });
    }
  }
  console.log(`\n${passed} passed, ${failed} failed. Screenshots: ${path.relative(ROOT, SHOTS)}/`);
  process.exit(failed ? 1 : 0);
}
if (require.main === module) main();
module.exports = { launchChrome, mcp, tool };
