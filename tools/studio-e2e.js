#!/usr/bin/env node
/* End-to-end checks of the Studio's home page, both guide paths and the live MCP link, in headless Chrome (driven
   over the DevTools protocol: no npm packages) against the dev server on the fake game of tools/studio-mock.js.
     1. /mcp with no page open: initialize and tools/list answer from the manifest, a tool call says to open the Studio
     2. home page and the first-launch choice; the "By hand" guide, step by step, to its end
     3. the "With an AI assistant" guide: this script plays the AI app, calling the tools over POST /mcp, and checks
        that each change shows in the page (the activity list, one undo step named "AI: ...", the open mod)
     2b. Extend a mod (docs/extend-a-mod.md), at the end of the By hand group: the made-up "Mock Romance.esp" of the
        mock game is picked and browsed, and its quest stage, faction, global and topic become hooks of the quest
     3b. Play's states and the layout: a mod with no story (an empty state, no scene), a quest's Talk (the start's
        actor plays the partner, the dialogue box beside the panel, the quest moves on by itself), a choice that leads
        to a scene step with no lines (a note with a way on), the toolbar's More menu, and the top bar, the steps and
        the editors at 1280x720 and 390x844
   Screenshots go to out/studio-e2e/. The mods it makes (out/studio/e2e-*) are deleted at the end.
     4. a careless user on the guides (1280x720): wandering to other sections mid-step, menus, Escape, a double
        click, text only in another language, choices that would get stuck, a reload, Back, another mod open, a
        result deleted; the page never scrolls, the card never covers its target or the fields it asks for; the AI
        path without an AI app, and skipped to the end on an empty mod
     5. (--opencode) a real OpenCode session: `opencode run` with the Studio's link in opencode.json makes one tool
        call, and the page shows it
   Four groups (1+3+5 the AI guide, 2 By hand, 3b Play, 4 the careless user) run side by side, each with its own
   server (ports N to N+3) and its own headless browser; their lines are printed group by group. Only Play's browser
   has software WebGL (it keeps a few cores busy); the others run as on a machine without a GPU. The waits are on the
   page's real state (idle, a step reached), not fixed sleeps.
   usage: node tools/studio-e2e.js [--app] [--opencode [provider/model]] [--port N] [--only ai,hand,play,careless]
                                   [--gl] [--keep] [--chrome <path>]
     --app   against the desktop app's server (studio-app build, --serve, its state in out/mock-game/e2e-state-<port>)
             instead of the dev server, so the Rust side of the link is tested too
     --only  just these groups
     --gl    software WebGL in every group (the scene preview in every screenshot; slower)
   OSV_E2E_BASE=<url> runs the groups one after the other against that server.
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// the groups of checks run side by side, each on its own server (port) and Chrome: the group's server and its output
// lines come from here, and the lines are printed group by group at the end, in order
const { AsyncLocalStorage } = require("async_hooks");
const group = new AsyncLocalStorage();
const base = () => (group.getStore() ? group.getStore().base : process.env.OSV_E2E_BASE || `http://127.0.0.1:${PORT}`);
const log = (s) => { const g = group.getStore(); if (g) g.lines.push(s); else console.log(s); };

let passed = 0, failed = 0;
function ok(cond, what, detail) {
  if (cond) { passed++; log("  ok   " + what); }
  else { failed++; log("  FAIL " + what + (detail !== undefined ? ": " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : "")); }
  return !!cond;
}

// ---------------------------------------------------------------- the server and the MCP client
async function mcp(method, params, id) {
  const body = { jsonrpc: "2.0", method, params: params || {} };
  if (id !== null) body.id = id || Math.floor(Math.random() * 1e9);
  const r = await fetch(base() + "/mcp", { signal: AbortSignal.timeout(200000), method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify(body) });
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
    await sleep(40);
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
/** opts.gl: software WebGL (SwiftShader), so the scene preview draws in a headless browser too. It keeps a few cores
    busy for as long as a preview is on screen, so only the group that needs it (Play) has it; the others run without
    WebGL, as on a machine without a GPU (the Studio shows no preview there).
    opts.cache: a name for an HTTP cache kept between runs (three.js comes from a CDN; a fresh browser fetches it again) */
async function launchChrome(opts) {
  const bin = chromePath();
  if (!bin) throw new Error("no Chrome found (pass --chrome <path>)");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "osv-e2e-"));
  const cache = opts && opts.cache ? [`--disk-cache-dir=${path.join(os.tmpdir(), "osv-e2e-cache", opts.cache)}`] : [];
  const proc = cp.spawn(bin, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, ...cache, "--no-first-run", "--no-default-browser-check",
    ...(opts && opts.gl ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : ["--disable-gpu"]), "--window-size=1440,900", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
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
    // "Leave the page? Changes you made may not be saved": a navigation away while an autosave is still on its way
    // waits on this dialog in a headless browser; leave, as the test asked
    if (j.method === "Page.javascriptDialogOpening" && j.params.type === "beforeunload") send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
  };
  // a browser that went away (crashed, killed) fails what waits on it, instead of a run that never ends
  let gone = null;
  const fail = (why) => { gone = gone || why; for (const w of waiting.values()) w.rej(new Error(gone)); waiting.clear(); };
  ws.onclose = () => fail("the browser closed");
  proc.once("exit", () => fail("the browser exited"));
  const send = (method, params) => new Promise((res, rej) => {
    if (gone) return rej(new Error(gone));
    const id = ++n;
    const t = setTimeout(() => { if (waiting.delete(id)) rej(new Error(`no answer from the browser to ${method} in 60 s`)); }, 60000);
    waiting.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  await send("Runtime.enable"); await send("Page.enable");
  // the page's requests in flight (not the MCP bridge's long poll), so a wait can end when the page is idle
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const st = window.__e2e = { inflight: 0 }, f = window.fetch;
    window.fetch = function (u) { if (/\\/api\\/mcp\\/poll/.test(String(u && u.url || u))) return f.apply(this, arguments);
      st.inflight++; const done = () => { st.inflight--; }; const p = f.apply(this, arguments); p.then(done, done); return p; }; })()` });
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const B = {
    errors, send,
    /** waits until the page is idle: its timers for this moment have run (the guide looks again 40 ms after a click),
        two frames are drawn, no request is in flight and no animation or transition is running (the guide's ring
        slides to its target) */
    async settle(ms) {
      await B.eval(`new Promise((res) => setTimeout(() => { const t = setTimeout(res, 150); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); res(true); })); }, 60))`).catch(() => {});
      await waitFor(() => B.eval(`(!window.__e2e || __e2e.inflight <= 0) && document.getAnimations().every((a) => a.playState !== "running" || !isFinite(a.effect.getComputedTiming().endTime))`), ms || 3000).catch(() => {});
    },
    /** a click on the guide's card counts only 450 ms after the card appeared (the second click of a double click is
        dropped): wait like a reader would */
    async cardReady() {
      await waitFor(() => B.eval(`(() => { const t = window.Tour && Tour.active(); return !t || performance.now() - t.entered >= 470; })()`), 3000).catch(() => {});
    },
    /** a real key press (Escape, Enter...) through the page's input pipeline */
    async key(key) {
      const code = { Escape: 27, Enter: 13, Tab: 9 }[key] || 0;
      for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
      await B.settle();
    },
    /** a real mouse click at the middle of the first element matching sel (so whatever covers it gets the click) */
    async mouse(sel, text) {
      const find = () => B.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getClientRects().length && (${JSON.stringify(text || "")} === "" || e.textContent.trim().startsWith(${JSON.stringify(text || "")})));
        if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (/tour/.test(sel)) await B.cardReady();
      const p = await waitFor(find, 3000, `${sel} ${text || ""} to click`).catch(() => null);
      if (!p) throw new Error(`nothing to click: ${sel} ${text || ""}`);
      for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1 });
      await B.settle();
    },
    async viewport(width, height) { await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); await B.settle(); },
    async go(url) {
      // the page before is marked, so the wait is for the new one
      await B.eval("(window.__e2eOld = true)").catch(() => {});
      await send("Page.navigate", { url });
      await waitFor(() => B.eval("!window.__e2eOld && document.readyState === 'complete' && !!window.StudioReady"), 15000, "the Studio to load");
      await B.settle();
    },
    async eval(expr) {
      const r = await send("Runtime.evaluate", { expression: `(async () => (${expr}))()`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
      return r.result.value;
    },
    async shot(name) {
      fs.mkdirSync(SHOTS, { recursive: true });
      await B.settle();   // the coach mark's ring slides to its target
      const r = await send("Page.captureScreenshot", { format: "png" });
      const f = path.join(SHOTS, name + ".png");
      fs.writeFileSync(f, Buffer.from(r.data, "base64"));
      return f;
    },
    /** clicks the first element matching the CSS selector whose text starts with `text` (when given) */
    async click(sel, text) {
      if (/tour/.test(sel)) await B.cardReady();
      const done = await B.eval(`(() => { const els = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.getClientRects().length && (${JSON.stringify(text || "")} === "" || e.textContent.trim().startsWith(${JSON.stringify(text || "")})));
        if (!els.length) return false; els[0].scrollIntoView({ block: "center" }); els[0].click(); return true; })()`);
      if (!done) throw new Error(`nothing to click: ${sel} ${text || ""}`);
      await B.settle();
    },
    async type(sel, value) {
      await B.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
    },
    /** the viewport size (CSS px) */
    async size(w, h) { await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await B.settle(); },
    /** the guide's step: from its card, or from its pill when the card is shrunk */
    step: () => B.eval(`(() => { const t = window.Tour && Tour.active(); if (!t || t.hidden) return null;
      const st = OsvTourSteps[t.path][t.i], list = OsvTourSteps[t.path].filter((x) => !x.final);
      const c = document.querySelector(".tour-card:not([hidden])"), pill = document.querySelector(".tour-pill:not([hidden])");
      if (!c && !pill) return null;
      return { n: st.final ? "All done" : "Step " + (t.i + 1) + " of " + list.length, title: typeof st.title === "function" ? st.title(t.ctx) : st.title, pill: !c }; })()`),
    /** closes Chrome and deletes its profile once it has let go of the files */
    async close() {
      try { ws.close(); } catch (e) { /* closed */ }
      const exited = proc.exitCode !== null ? Promise.resolve() : new Promise((r) => proc.once("exit", r));
      proc.kill();
      await Promise.race([exited, sleep(3000)]);
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* Windows still holds a file: left in the temp folder */ }
    },
  };
  return B;
}
/** for a check that a change does NOT finish the step: the guide looks at once on a change and again every 700 ms,
    and marks a finished step at once (it moves on 1.1 s later), so after one look of its clock this says whether the
    step is still not done */
async function notDone(B) {
  await B.settle(); await sleep(750);
  return B.eval("!!Tour.active() && !Tour.active().ctx.justDone");
}
/** waits until the guide's ring is on the element sel (its style: headless Chrome may skip the slide) and its text
    matches re */
async function ringIs(B, sel, what, re) {
  const look = () => B.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}), ring = document.querySelector(".tour-ring"), c = document.querySelector(".tour-card:not([hidden]) .tour-text");
    const txt = c ? c.textContent : "";
    if (!e || ring.hidden) return { on: false, txt };
    const r = e.getBoundingClientRect(), st = ring.style;
    return { on: Math.abs(parseFloat(st.left) + 6 - r.left) < 2 && Math.abs(parseFloat(st.top) + 6 - r.top) < 2 && Math.abs(parseFloat(st.width) - 12 - r.width) < 2, txt }; })()`);
  let s;
  for (const t0 = Date.now(); ;) { s = await look(); if ((s.on && (!re || re.test(s.txt))) || Date.now() - t0 > 4000) break; await sleep(100); }
  ok(s.on && (!re || re.test(s.txt)), what, JSON.stringify(s));
}
/** waits until the guide shows the step with this title */
async function atStep(B, title, ms) {
  return waitFor(async () => { const s = await B.step(); return s && s.title === title ? s : null; }, ms || 8000, `the step "${title}"`).catch(async (e) => { ok(false, `reach the step "${title}"`, (await B.step()) || "no guide card"); throw e; });
}

/** the story the quest preview started plays to its end, as the overlay reports it (play.js passes its events on) */
async function playToEnd(B) {
  await waitFor(() => B.eval(`!!document.querySelector(".pl-qwait")`), 8000, "the story to start");
  await B.eval(`(PlayQuest.onEvent({ kind: "end", completed: true }), true)`);
}

// ---------------------------------------------------------------- the checks
async function noPage() {
  log("MCP with no Studio page open");
  const init = await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "studio-e2e", version: "1" } });
  ok(init && init.result && init.result.serverInfo, "initialize answers", init);
  await mcp("notifications/initialized", {}, null);
  const list = await mcp("tools/list", {});
  ok(list && list.result && list.result.tools.some((t) => t.name === "new_story") && list.result.tools.some((t) => t.name === "add_start"), "tools/list has the story and quest tools");
  const r = await tool("list_packs");
  ok(r.error && /not open/i.test(r.text), "a tool call says to open the Studio first", r.text.slice(0, 120));
}

/** the scene picker: OStimNet's descriptions (the mock's mod, and the player's own in MO2's overwrite folder), the
    auto-description for the rest, search by what happens, the mood filter */
async function scenePicker(B) {
  await B.eval(`(() => { const s = Store.script(); BuildScenePick.open(document.getElementById("modName"), { script: s, beatId: s.start, beat: s.beats[s.start], changed() {}, done() {} }); return true; })()`);
  const rowText = (id) => `(() => { const r = [...document.querySelectorAll(".sp-row")].find((x) => x.title === ${JSON.stringify(id)}); const d = r && r.querySelector(".ds"); return d ? d.textContent : ""; })()`;
  const stand = await B.eval(rowText("fx_stand"));
  ok(/^The man and the woman stand close and kiss under the mock lanterns/.test(stand), "a row shows the scene's OStimNet description, the actors named", stand);
  ok(/mock fire/.test(await B.eval(rowText("fx_sit"))), "the player's own description (MO2's overwrite folder) wins", await B.eval(rowText("fx_sit")));
  const auto = await B.eval(rowText("mk_embrace"));
  ok(/^The man/.test(auto) && /woman/.test(auto), "a scene without one gets a description built from its actions and tags", auto);
  const ids = `[...document.querySelectorAll(".sp-row")].map((x) => x.title).filter(Boolean).join(",")`;
  await B.eval(`(() => { const i = document.querySelector('.sp input[type=search]'); i.value = "mock fire"; i.dispatchEvent(new Event("input")); return true; })()`);
  ok(await B.eval(ids) === "fx_sit", "search finds a scene by what happens in it", await B.eval(ids));
  await B.eval(`(() => { const i = document.querySelector('.sp input[type=search]'); i.value = ""; i.dispatchEvent(new Event("input"));
    const m = document.querySelector('.sp select[aria-label="Mood"]'); m.value = "romantic"; m.dispatchEvent(new Event("change")); return true; })()`);
  ok(await B.eval(ids) === "fx_stand", "the mood filter keeps the romantic scenes", await B.eval(ids));
  log("  shot " + path.relative(ROOT, await B.shot("06b-scene-picker")));
  await B.eval(`(() => { const m = document.querySelector('.sp select[aria-label="Mood"]'); m.value = ""; m.dispatchEvent(new Event("change")); BuildScenePick.close(); return true; })()`);
}

/** a scene step's Clothes row (docs/reference.md section 9c): Take off, some of it, the top; then removed again */
async function clothesRow(B) {
  const sec = `document.querySelector("section.beat .bclothes")`;
  ok(await B.eval(`(() => { const d = ${sec}; return !!d && /Clothes: as they are/.test(d.querySelector("summary").textContent); })()`), "a scene step has a Clothes row: as they are");
  await B.eval(`(() => { const d = ${sec}; d.open = true; [...d.querySelectorAll("button.add")].find((x) => x.textContent === "+ Take off").click(); return true; })()`);
  await B.eval(`(() => { const m = ${sec}.querySelector('select[aria-label="Take off: what"]'); m.value = "some"; m.dispatchEvent(new Event("change")); return true; })()`);
  const u = await B.eval(`JSON.stringify(Store.script().beats[Store.script().start].undress)`);
  ok(u === JSON.stringify(["top"]), "Take off > some of it writes undress: [\"top\"] for everyone", u);
  ok(await B.eval(`/take off: everyone: top/.test(${sec}.querySelector("summary").textContent)`), "the row's summary says it in words", await B.eval(`${sec}.querySelector("summary").textContent`));
  await B.eval(`(() => { ${sec}.scrollIntoView({ block: "start" }); return true; })()`);
  log("  shot " + path.relative(ROOT, await B.shot("06c-clothes")));
  ok(!(await B.eval(`/null/.test(${sec}.textContent)`)), "no stray text in the row");
  await B.eval(`(() => { ${sec}.querySelector(".cl-row button.x").click(); return true; })()`);
  ok(await B.eval(`Store.script().beats[Store.script().start].undress === undefined`), "× removes it again");
}

/** a scene step's Actors row (docs/reference.md section 9d): a face, then the excitement, a climax target, removed again */
async function actorsRow(B) {
  const sec = `document.querySelector("section.beat .bactors")`;
  ok(await B.eval(`(() => { const d = ${sec}; return !!d && /Actors: as they are/.test(d.querySelector("summary").textContent); })()`), "a scene step has an Actors row: as they are");
  await B.eval(`(() => { const d = ${sec}; d.open = true; [...d.querySelectorAll("button.add")].find((x) => /Face, excitement/.test(x.textContent)).click(); return true; })()`);
  ok(await B.eval(`Store.script().beats[Store.script().start].expression === "kiss"`), "+ adds a face for everyone (kiss)", await B.eval(`JSON.stringify(Store.script().beats[Store.script().start])`));
  await B.eval(`(() => { const k = ${sec}.querySelector('select[aria-label="Actors: what"]'); k.value = "excitement"; k.dispatchEvent(new Event("change")); return true; })()`);
  await B.eval(`(() => { const n = ${sec}.querySelector('input[aria-label="Excitement (0-100)"]'); n.value = "60"; n.dispatchEvent(new Event("input")); return true; })()`);
  const st = await B.eval(`JSON.stringify(Store.script().beats[Store.script().start])`);
  ok(/"excitement":60/.test(st) && !/"expression"/.test(st), "Face → Excitement 60 writes excitement: 60 (and drops the face)", st);
  ok(await B.eval(`/everyone: excitement 60/.test(${sec}.querySelector("summary").textContent)`), "the summary says it in words", await B.eval(`${sec}.querySelector("summary").textContent`));
  await B.eval(`(() => { [...${sec}.querySelectorAll("button.add")].find((x) => /When someone climaxes/.test(x.textContent)).click(); return true; })()`);
  ok(await B.eval(`(() => { const o = Store.script().beats[Store.script().start].onClimax; return !!o && typeof o.everyone === "string"; })()`), "+ When someone climaxes adds onClimax for anyone");
  await B.eval(`(() => { ${sec}.scrollIntoView({ block: "start" }); return true; })()`);
  log("  shot " + path.relative(ROOT, await B.shot("06d-actors")));
  ok(!(await B.eval(`/\\b(null|undefined)\\b/.test(${sec}.textContent)`)), "no stray text in the row", await B.eval(`${sec}.textContent`));
  await B.eval(`(() => { [...${sec}.querySelectorAll(".pp-row button.x")].forEach((x) => x.click()); return true; })()`);
  await B.eval(`(() => { [...${sec}.querySelectorAll(".pp-row button.x")].forEach((x) => x.click()); return true; })()`);
  ok(await B.eval(`(() => { const b = Store.script().beats[Store.script().start]; return b.excitement === undefined && b.onClimax === undefined; })()`), "× removes them again");
  ok(await B.eval(`!!document.querySelector('section.beat input[aria-label="Face of line 1"]')`), "each line has a Face field");
  const options = `document.querySelector("section.beat .bopts:last-child")`;
  await B.eval(`(() => { const d = ${options}; d.open = true; d.querySelector('input[type="checkbox"]').click(); return true; })()`);
  ok(await B.eval(`Store.script().beats[Store.script().start].noBack === true && /Back stops here/.test(${options}.querySelector("summary").textContent)`), "Back stops here sets noBack and appears in the scene step summary");
  await B.eval(`(() => { ${options}.scrollIntoView({ block: "center" }); return true; })()`);
  log("  shot " + path.relative(ROOT, await B.shot("06e-back-option")));
  await B.eval(`(${options}.querySelector('input[type="checkbox"]').click(), true)`);
  ok(await B.eval(`Store.script().beats[Store.script().start].noBack === undefined`), "unchecking the Back option removes noBack");
}

async function handPath(B, stamp) {
  log("Home page and the By hand guide");
  await B.go(base() + "/dev/studio/");
  ok(await B.eval(`!document.getElementById("home").hidden`), "the home page shows on launch");
  ok(await B.eval(`!Store.state.pack && document.getElementById("steps").hidden`), "no mod is opened by default, so no steps bar");
  ok(await B.eval(`!document.querySelector("#packSel")`), "no pack dropdown");
  ok(await B.eval(`!!document.querySelector(".md-guide")`), "the first-launch choice is asked");
  log("  shot " + path.relative(ROOT, await B.shot("01-first-launch")));
  await B.click('.md-guide [data-guide="hand"]');
  ok(await B.eval(`Prefs.get("guide") === "hand"`), "the choice is kept");
  let s = await atStep(B, "Create your mod");
  ok(s.n === "Step 1 of 9", "the hand path has 9 steps", s.n);
  log("  shot " + path.relative(ROOT, await B.shot("02-hand-step1-home")));
  await B.click("#homeCreate");
  await B.type('.md-create input[aria-label="Mod name"]', `E2E Hand ${stamp}`);
  await B.click('.md-create [data-start="empty"]');
  log("  shot " + path.relative(ROOT, await B.shot("03-create-mod")));
  await B.click(".md-create .md-foot .primary");
  await atStep(B, "Quests: a line that starts it");
  const dir = await B.eval("Store.state.pack.dir");
  ok(/^out\/studio\/e2e-hand-/.test(dir), "the mod is made from the name alone", dir);
  ok(await B.eval(`Store.state.pack.meta.name`) === `E2E Hand ${stamp}`, "its name");
  ok(await B.eval(`Store.state.mode === "quest" && !document.getElementById("steps").hidden && document.getElementById("modName").textContent === ${JSON.stringify(`E2E Hand ${stamp}`)}`), "an empty mod opens at step 1, Quests, with its name in the top bar");
  ok(await B.eval(`[...document.querySelectorAll("#steps [data-mode]")].map((b) => b.textContent.replace(/\\s+/g, "")).join("|")`) === "1Quests|2Stories|3Play", "the steps bar reads 1 Quests, 2 Stories, 3 Play");
  log("  shot " + path.relative(ROOT, await B.shot("04-hand-quests-empty")));

  await B.click(".qm-empty .primary");
  await B.type('.md input[aria-label="Quest title"]', "An evening by the fire");
  await B.click(".md-foot .primary", "Make quest");
  ok(await B.eval(`!document.querySelector(".qm-start input[aria-label='Key']") && !/Talk to .*\\(stage/.test(document.querySelector(".qm-starts") ? document.querySelector(".qm-starts").textContent : "")`), "no raw key field and no duplicate Talk to line");
  await B.eval(`(() => { const m = Store.quests(false), k = Object.keys(m.quests)[0];
    m.npcs.lydia = { id: "Skyrim.esm|0A2C8E", name: "Lydia", female: true };
    m.quests[k].starts.push({ id: "talk", npc: "lydia", say: "Sit with me?", reply: "Gladly.", when: { stage: 10 }, onEnd: {} });
    Store.questsChanged({ structural: true }); QuestMode.render(); return true; })()`);
  await atStep(B, "Stories: who is in it");
  log("  shot " + path.relative(ROOT, await B.shot("05-hand-quest-start")));
  await B.click('#steps [data-mode="build"]');
  await B.click(".bl-sidehead .add");
  log("  shot " + path.relative(ROOT, await B.shot("06-hand-story")));
  await B.click(".tour-foot .primary", "Keep Any pair");
  await atStep(B, "Pick the first scene");
  await scenePicker(B);
  // the scene, lines and choice are set the way the editor sets them (the same Store calls), the rest is clicked
  await B.eval(`(() => { const s = Store.script(); s.beats.start.scene = "fx_stand"; Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  await clothesRow(B);
  await actorsRow(B);
  await atStep(B, "Write two lines");
  await ringIs(B, `[data-key="start:line:0"]`, "step 5 rings the empty first line, not the whole box", /Type the first line/);
  await B.eval(`(() => { const s = Store.script(); s.beats.start.say = [{ who: "partner", text: "The fire is warm tonight." }, { who: "player", text: "Stay a while." }]; Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  await atStep(B, "Add a choice that branches");
  await B.click('#beat-start .ln[data-i="1"] .portrait-emotions summary');
  const portraitInput = '#beat-start .ln[data-i="1"] input[aria-label="Partner portrait emotion on line 2"]';
  await B.type(portraitInput, "happy");
  ok(await B.eval('Store.script().beats.start.say[1].emotions?.partner === "happy"'), "the Studio editor sets another actor's portrait on a player line");
  const viewport = await B.eval("[innerWidth, innerHeight]");
  for (const [w, h] of [[2560, 1440], [1920, 1080]]) {
    await B.viewport(w, h);
    log("  shot " + path.relative(ROOT, await B.shot(`07a-portrait-editor-${w}x${h}`)));
  }
  await B.viewport(...viewport);
  await B.type(portraitInput, "");
  ok(await B.eval('!("emotions" in Store.script().beats.start.say[1])'), "clearing the last portrait emotion removes the field");
  await B.click('#beat-start .ln[data-i="1"] .portrait-emotions summary');
  log("  shot " + path.relative(ROOT, await B.shot("07-hand-choice")));
  // step 6, one control at a time: the ring is on the control the card names, an example to copy where you type,
  // and the ring stays on a field while you type in it
  await ringIs(B, `#beat-start .ending [role="radio"]:nth-child(2)`, "step 6 rings Player chooses", /click Player chooses/);
  await B.click(`#beat-start .ending [role="radio"]`, "Player chooses");
  await ringIs(B, `[data-key="start:choice:0"]`, "then the first choice's field, with an example", /first choice.*copy and paste: Sit by the fire/);
  await B.type(`[data-key="start:choice:0"]`, "Sit by the fire");
  await sleep(800);
  await ringIs(B, `[data-key="start:choice:0"]`, "the ring stays on the choice while you type it", /first choice/);
  await B.key("Enter");
  await ringIs(B, `[data-key="start:choice:1"]`, "Enter adds the second choice: its field, with an example", /second choice.*copy and paste: Hold her close/);
  await B.type(`[data-key="start:choice:1"]`, "Hold her close");
  await B.eval(`(document.activeElement.blur(), true)`);
  await ringIs(B, `#beat-start li.ch[data-i="1"] select`, "both choices go to one scene step: the ring is on choice 2's list", /both go to scene step/);
  await B.eval(`(() => { const sel = document.querySelector('#beat-start li.ch[data-i="1"] select'); sel.value = "\u0000new"; sel.dispatchEvent(new Event("change")); return true; })()`);
  const branch = await B.eval(`Store.script().beats.start.choices[0].next`);
  await ringIs(B, `#beat-${branch} .add-line`, "an empty branch: the ring is on its Add line", /has no lines yet\. Click Add line there/);
  await B.click(`#beat-${branch} .add-line`);
  await ringIs(B, `[data-key="${branch}:line:0"]`, "then on its new line, with an example", /copy and paste: Then sit\./);
  await B.eval(`(() => { const s = Store.script(); delete s.beats.start.end; for (const k of Object.keys(s.beats)) if (k !== "start") delete s.beats[k];
    s.beats.talk = { scene: "fx_sit", say: [{ who: "partner", text: "Tell me a story." }], end: true };
    s.beats.close = { scene: "mk_embrace", say: [{ who: "partner", text: "Come here." }], end: true };
    s.beats.start.choices = [{ text: "Sit and talk", next: "talk" }, { text: "Hold her close", next: "close" }];
    Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  await atStep(B, "Back to Quests: play the story");
  await B.click('#steps [data-mode="quest"]');
  ok(await B.eval(`OsvTourSteps.hand[0].text(Tour.active().ctx)`) === `Your mod is "E2E Hand ${stamp}".`, "step 1's text once the mod is made says so (no \"Go to the home page\")");
  await B.eval(`(() => { const q = Object.values(Store.quests(false).quests)[0]; q.starts[0].story = Object.keys(Store.scripts())[0]; Store.questsChanged({ structural: true }); QuestMode.render(); return true; })()`);
  await B.settle();
  await B.eval(`(() => { const l = [...document.querySelectorAll(".qm-start label.qm-check")].find((x) => /Complete the quest/.test(x.textContent)); if (l) l.setAttribute("data-e2e", "complete"); return !!l; })()`);
  await ringIs(B, `[data-e2e="complete"]`, "step 7 rings Complete the quest (a new quest's stage list has only its own stage)", /tick Complete the quest/);
  await B.eval(`(() => { const m = Store.quests(false), q = Object.values(m.quests)[0], st = Object.keys(Store.scripts())[0];
    q.starts[0].story = st; if (!q.stages.some((x) => x.stage === 20)) q.stages.push({ stage: 20, journal: "", objectives: [], complete: true });
    q.starts[0].onEnd = { stage: 20 }; Store.questsChanged({ structural: true }); QuestMode.render(); return true; })()`);
  await atStep(B, "Play: try it as in game");
  log("  shot " + path.relative(ROOT, await B.shot("08-hand-quest-linked")));
  ok(await B.eval(`/: "Sit with me\\?"/.test(document.querySelector("#quest .qm-flowbox") ? document.querySelector("#quest .qm-flowbox").textContent : "")`), "the flow shows the start's line");
  await B.click(".qm-start button", "Try it in Play");
  await B.click(".pl-qline button", "Talk");
  ok(await notDone(B) && (await B.step()).title === "Play: try it as in game", "Talk alone doesn't finish the Play step");
  await playToEnd(B);
  await atStep(B, "Export it as a mod");
  log("  shot " + path.relative(ROOT, await B.shot("09-hand-play")));
  await B.click("#packMenu summary");
  log("  shot " + path.relative(ROOT, await B.shot("10-mod-menu")));
  await B.click("#exportMod");
  await B.click(".md .md-foot .primary");   // "Export", or "Save and export" while an autosave is still on its way
  await atStep(B, "Done! Your mod is exported.", 15000);
  log("  shot " + path.relative(ROOT, await B.shot("11-hand-done")));
  ok(/talk to Lydia and pick "Sit with me\?"/.test(await B.eval(`document.querySelector(".tour-card .tour-text").textContent`)), "the last card says how to find it in game");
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
  log("  shot " + path.relative(ROOT, await B.shot("11b-quest-creature")));
  ok(await B.eval(`(() => { const c = [...document.querySelectorAll(".qm-start")].pop(), t = [...c.querySelectorAll(".qm-how button")].find((b) => b.textContent === "Talk to");
    return !!t && t.disabled && !!c.querySelector(".qm-why") && /Approach/.test(document.querySelector("#quest .qm-flowbox").textContent); })()`), "a creature's start is Interact, Talk to is off and says why, the flow shows the prompt");

  const priorityInput = '.qm-start label:has(input[placeholder="Automatic"]) input';
  await B.type(priorityInput, "65");
  ok(await B.eval("Object.values(Store.quests(false).quests)[0].starts[0].topicPriority === 65"),
    "the Talk to editor stores the dialogue priority");
  for (const [w, h] of [[2560, 1440], [1920, 1080]]) {
    await B.viewport(w, h);
    await B.eval(`document.querySelector(${JSON.stringify(priorityInput)}).scrollIntoView({ block: "center" })`);
    log("  shot " + path.relative(ROOT, await B.shot(`11d-dialogue-priority-${w}x${h}`)));
  }
  await B.viewport(...viewport);
  await B.type(priorityInput, "");
  ok(await B.eval('!Object.hasOwn(Object.values(Store.quests(false).quests)[0].starts[0], "topicPriority")'),
    "clearing the priority restores the automatic value");

  // Again (a cooldown) and affection on Lydia's start, through the card's own controls
  await B.eval(`(() => { const c = document.querySelector(".qm-start"), s = c.querySelector('select[aria-label="Again"]');
    s.value = "day"; s.dispatchEvent(new Event("change")); return true; })()`);
  await B.eval(`(() => { const b = [...document.querySelector(".qm-start").querySelectorAll("button.add")].find((x) => x.textContent === "+ Affection"); b.click(); return true; })()`);
  await B.eval(`(() => { const cb = [...document.querySelector(".qm-start").querySelectorAll("label.qm-check")].find((l) => /affection is/.test(l.textContent)).querySelector("input");
    cb.checked = true; cb.dispatchEvent(new Event("change")); return true; })()`);
  const st0 = await B.eval(`JSON.stringify(Object.values(Store.quests(false).quests)[0].starts[0])`);
  ok(/"cooldown":24/.test(st0) && /"affection":\{"lydia":"\+1"\}/.test(st0) && /"affection":">=3"/.test(st0), "Again: Once a day, + Affection (Lydia goes up by 1) and \"Only if Lydia's affection is at least 3\" write the start", st0);
  ok(await B.eval(`/once a day/.test(document.querySelector("#quest .qm-flowbox").textContent)`), "the flow says once a day");
  await B.click(".qm-aff", "Affection");
  await waitFor(() => B.eval(`!!document.querySelector(".md")`), 3000, "the affection dialog");
  log("  shot " + path.relative(ROOT, await B.shot("11c-quest-affection")));
  await B.eval(`(() => { const on = [...document.querySelectorAll(".md label.qm-check")].find((l) => /relationship rank/.test(l.textContent)).querySelector("input"); on.checked = true; on.dispatchEvent(new Event("change")); return true; })()`);
  await B.click(".md .md-foot .primary", "Save");
  const lyd = await B.eval(`JSON.stringify(Store.quests(false).npcs.lydia.affection || null)`);
  ok(lyd === JSON.stringify({ ranks: { friend: 3, confidant: 6, lover: 10 } }), "the actor's Affection dialog sets the relationship ranks (friend 3, confidant 6, lover 10)", lyd);
  // the start's affection condition back off, so the rest of the run plays it as before
  await B.eval(`(() => { const st = Object.values(Store.quests(false).quests)[0].starts[0]; delete st.when.affection; delete st.cooldown; Store.questsChanged({ structural: true }); QuestMode.render(); return true; })()`);
  // an event start: "On its own", When the player arrives at a place, Where: an inn, not sneaking
  await B.eval(`(() => { const q = Object.values(Store.quests(false).quests)[0]; q.starts.push({ id: "inn", npc: "farkas", spell: "Approach", when: { stage: 10 }, onEnd: { stage: 20 } });
    Store.questsChanged({ structural: true }); QuestMode.render(); return true; })()`);
  const lastStart = `[...document.querySelectorAll(".qm-start")].pop()`;
  await B.eval(`(() => { const b = [...${lastStart}.querySelectorAll(".qm-how button")].find((x) => x.textContent === "On its own"); b.click(); return true; })()`);
  const pick = (aria, value) => B.eval(`(() => { const s = ${lastStart}.querySelector('select[aria-label="${aria}"]'); if (!s) return false; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
  ok(await pick("When", "arrive"), "an On its own start has a When picker");
  ok(await pick("Place", "inn"), "and a Where with the kinds of place");
  ok(await pick("Sneaking", "false"), "and the player's situation");
  await B.eval(`(() => { ${lastStart}.scrollIntoView({ block: "center" }); return true; })()`);
  log("  shot " + path.relative(ROOT, await B.shot("11c-quest-event")));
  ok(await B.eval(`(() => { const st = Object.values(Store.quests(false).quests)[0].starts.find((s) => s.id === "inn");
    return st.on === "arrive" && st.spell == null && JSON.stringify(st.when.where) === JSON.stringify({ places: ["inn"], sneaking: false }); })()`), "the start is saved as on: arrive with where: an inn, not sneaking");
  ok(await B.eval(`/Arrives at an inn/.test(document.querySelector("#quest .qm-flowbox").textContent) && /an inn/.test(${lastStart}.querySelector(".qm-chips").textContent)`), "the flow says Arrives at an inn; the place shows as a chip");

  // the actor search: Enter picks the first one found, also when pressed before the search has answered
  await B.click(".qm-actors button.add, button.add", "+ Add actor");
  await waitFor(() => B.eval(`!!document.querySelector('.md input[aria-label="Character name"]')`), 3000, "the actor search");
  await B.type('.md input[aria-label="Character name"]', "lyd");
  await B.key("Enter");
  await waitFor(() => B.eval(`!document.querySelector('.md input[aria-label="Character name"]')`), 4000, "Enter to pick").catch(() => {});
  ok(await B.eval(`!document.querySelector('.md input[aria-label="Character name"]') && Object.values(Store.quests(false).npcs).some((n) => n.name === "Lydia")`), "in the actor search, Enter picks the first one found");
  await extendPath(B);
  // saved, so the next page load has no "unsaved changes" prompt
  await B.eval(`(document.getElementById("save").click(), true)`);
  await waitFor(() => B.eval(`!Store.state.dirty`), 8000, "the save").catch(() => ok(false, "the mod saves after the actor search"));
  return dir;
}

/** Extend a mod: the mock game's made-up romance plugin, browsed, its forms used as hooks of the open quest */
async function extendPath(B) {
  log("Extend a mod (the mock's Mock Romance.esp)");
  await B.eval(`(Store.setMode("quest"), true)`);
  await B.click("button.qm-ext-pick");
  await waitFor(() => B.eval(`[...document.querySelectorAll(".md .qm-pick")].some((b) => /Mock Romance\\.esp/.test(b.textContent))`), 5000, "the plugin list");
  ok(true, "the plugin list has the enabled mods' plugins (Mock Romance.esp)");
  await B.click(".md .qm-pick", "Mock Romance.esp");
  await waitFor(() => B.eval(`!!document.querySelector(".qm-extrow")`), 5000, "the plugin to read");
  ok(await B.eval(`Store.quests(false).extends.plugin === "Mock Romance.esp" && /1 quests, 1 people, 1 globals, 2 factions, 1 dialogue topics/.test(document.querySelector(".qm-extbody").textContent)`), "the mod's plugin reads: its quest, person, global, factions and topic");
  ok(await B.eval(`/Mira and I are lovers now\\./.test(document.querySelector(".qm-extlist").textContent)`), "its quest's stages show their journal text");
  log("  shot " + path.relative(ROOT, await B.shot("05b-extend-browse")));
  const stage50 = `[...document.querySelectorAll(".qm-extstage")].find((r) => /stage 50/.test(r.textContent))`;
  await B.eval(`(${stage50}.querySelector(".qm-extact").click(), true)`);
  // stage 50's script starts their own OStim scene (the mock's .pex files): the "their scene or yours" suggestion
  await waitFor(() => B.eval(`[...document.querySelectorAll(".qm-exttheirs")].some((x) => !x.hidden)`), 5000, "the stage's scene to be found");
  ok(await B.eval(`(() => { const t = [...document.querySelectorAll(".qm-exttheirs")].filter((x) => !x.hidden); return t.length === 1 && /Stage 50 plays Mock Romance's own sex scene/.test(t[0].textContent) && /Play the original scene \\(Mock Romance\\)/.test(t[0].textContent) && /Play the new scene \\(OStim VN\\)/.test(t[0].textContent) && /mock_mira_river_regular/.test(t[0].textContent); })()`),
    "stage 50 plays their own scene: the suggestion names both choices (and only that stage gets one)", await B.eval(`[...document.querySelectorAll(".qm-exttheirs")].filter((x) => !x.hidden).map((x) => x.textContent)`));
  await B.click(".qm-exttheirs .qm-extact", "Hand \"original\" over");
  ok(await B.eval(`(() => { const st = Object.values(Store.quests(false).quests)[0].starts[0]; return !!(st.endings && st.endings.original && st.endings.original.quests["Mock Romance.esp|000D62"] === 50); })()`), "the button hands the ending \"original\" over to their stage 50");
  await B.click(".md .qm-seg button", "Factions");
  await B.click(".qm-extact", "Line shows only if the actor is in it");
  await B.click(".md .qm-seg button", "Globals");
  await B.click(".qm-extact", "After the story, days passed");
  await B.click(".md .qm-seg button", "Dialogue");
  await B.click(".qm-extact", "New line for Mira");
  const m = await B.eval(`(() => { const m = Store.quests(false), q = Object.values(m.quests)[0]; return { m, q }; })()`);
  const id = "Mock Romance.esp|000D62";
  ok(m.q.startsAfter && m.q.startsAfter[id] === ">=50" && m.q.startsWithGame === false, "Start my quest at this stage: startsAfter, and not with the game", m.q.startsAfter);
  const st0 = m.q.starts[0];
  ok(st0.when.factions && st0.when.factions["Mock Romance.esp|000D65"] === ">=0", "a faction condition on the start", st0.when.factions);
  ok(st0.onEnd.globals && st0.onEnd.globals["Mock Romance.esp|000D64"] === "days+1", "a global set after the story (a cooldown)", st0.onEnd.globals);
  const mira = Object.entries(m.m.npcs).find(([, n]) => n.id === "Mock Romance.esp|000D63");
  const st1 = mira && m.q.starts.find((s) => s.npc === mira[0]);
  ok(!!st1 && st1.when.quests && st1.when.quests[id] === ">=30", "New line for Mira: their person as an actor, a start with their topic's stage condition", st1 && st1.when);
  await B.key("Escape");
  const built = await B.eval(`(() => { const r = Esp.build(Store.quests(false), Esp.packOptions(Store.state.pack.meta)); return { masters: r.masters, lint: Esp.lint(Esp.parse(r.bytes)).filter((x) => x.level === "error").map((x) => x.where + ": " + x.msg) }; })()`);
  ok(built.masters.includes("Mock Romance.esp") && !built.lint.length, "the plugin export has the mod as a master and lints clean", built);
  ok(await B.eval(`/Mock Lovers/.test(document.querySelector("#quest").textContent)`), "the start card names the faction it reads (from the plugin)");
  log("  shot " + path.relative(ROOT, await B.shot("05c-extend-hooks")));
}

// ---------------------------------------------------------------- a careless user
/** the guide's state on screen: where the card (or its pill) is, what it covers, whether the top bar is reachable */
const SANE = `(() => {
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0, R = (el) => el.getBoundingClientRect();
  const over = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const card = document.querySelector(".tour-card"), pill = document.querySelector(".tour-pill"), ring = document.querySelector(".tour-ring");
  const shown = vis(card) ? card : vis(pill) ? pill : null, top = document.getElementById("top");
  const t = Tour.active(), step = t && OsvTourSteps[t.path][t.i];
  let ringOn = null, ringAt = null, cover = 0, avoid = 0;
  if (vis(ring)) {
    // where the ring goes (its style), not where its slide is now: headless Chrome may not run the transition
    const st = ring.style, r = { left: parseFloat(st.left), top: parseFloat(st.top), width: parseFloat(st.width), height: parseFloat(st.height) };
    r.right = r.left + r.width; r.bottom = r.top + r.height;
    ringAt = [r.left, r.top, r.width, r.height, innerWidth, innerHeight].map(Math.round).join(",");
    // what is under the ring: something real, not the page's background
    ring.style.visibility = "hidden"; if (shown) shown.style.visibility = "hidden";
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    ring.style.visibility = ""; if (shown) shown.style.visibility = "";
    ringOn = el && el !== document.body && el !== document.documentElement ? el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : "") : null;
    if (shown) cover = over(R(shown), { left: r.left + 6, top: r.top + 6, right: r.right - 6, bottom: r.bottom - 6 });
  }
  if (shown && step && step.avoid) for (const el of step.avoid(t.ctx) || []) if (el && el.getClientRects && vis(el)) avoid += over(R(shown), R(el));
  return { title: t && !t.hidden ? (typeof step.title === "function" ? step.title(t.ctx) : step.title) : null, topY: R(top).top,
    scroll: document.documentElement.scrollTop + document.body.scrollTop, shown: shown === card ? "card" : shown === pill ? "pill" : null,
    ring: vis(ring), ringOn, ringAt, cover, avoid, overTop: shown ? over(R(shown), R(top)) : 0 };
})()`;
async function sane(B, what) {
  // the guide places its card and ring on its own clock (a check every 700 ms, a frame after a resize): the state
  // it settles in counts, so a bad one is looked at again for up to 2.5 s
  let s, bad;
  for (const t0 = Date.now(); ;) {
    s = await B.eval(SANE); bad = saneBad(s);
    if (!bad.length || Date.now() - t0 > 2500) break;
    await sleep(100);
  }
  ok(!bad.length, what, bad.join("; ") + (bad.length ? ` [${s.title}]` : ""));
  return s;
}
function saneBad(s) {
  const bad = [];
  if (s.topY < 0 || s.scroll) bad.push(`the page scrolled (top bar at ${s.topY}, scroll ${s.scroll})`);
  if (!s.shown) bad.push("no card and no pill");
  if (s.ring && !s.ringOn) bad.push(`the ring points at nothing (x,y,w,h,window: ${s.ringAt})`);
  if (s.cover) bad.push(`the card covers its target (${s.cover} px²)`);
  if (s.avoid) bad.push(`the card covers the fields the step asks for (${s.avoid} px²)`);
  if (s.overTop) bad.push("the card covers the top bar");
  return bad;
}
const text = (B) => B.eval(`(() => { const c = document.querySelector(".tour-card:not([hidden]) .tour-text"); return c ? c.textContent : ""; })()`);

async function carelessPath(B, stamp) {
  log("The By hand guide with a careless user (1280x720)");
  await B.viewport(1280, 720);
  await B.go(base() + "/dev/studio/?guide=hand");
  await atStep(B, "Create your mod");
  ok(!(await B.eval(`!!document.querySelector('.tour-card [data-tour="skip"]')`)), "the first step can't be skipped");
  await B.click("#homeCreate");
  await B.type('.md-create input[aria-label="Mod name"]', `E2E Careless ${stamp}`);
  await B.click('.md-create [data-start="quest"]');
  await B.click(".md-create .md-foot .primary");
  await atStep(B, "Quests: a line that starts it");
  const dir = await B.eval("Store.state.pack.dir");
  await B.settle();
  let t = await text(B);
  ok(!/\+ Start/.test(t) && /Add an actor/.test(t), "with a start already there it doesn't say + Start; with no actors it says how to add one", t);
  await sane(B, "step 2: the top bar is in place and the card leaves the start's fields free");
  log("  shot " + path.relative(ROOT, await B.shot("21-careless-quest")));
  await B.viewport(390, 844);
  await sane(B, "at 390 px wide: the card fits, covers nothing it must not, the page doesn't scroll");
  log("  shot " + path.relative(ROOT, await B.shot("21b-careless-narrow")));
  await B.viewport(1280, 720);

  // Resume later, then the Guide window: its Continue says which guide and which step (B.mouse waits like a reader)
  await B.mouse('.tour-foot button', "Resume later");
  await B.mouse("#guideBtn");
  const cont = await B.eval(`(() => { const b = document.querySelector('.md-guide [data-tour="continue"]'); return b ? b.textContent : ""; })()`);
  ok(cont === "Continue the By hand guide (step 2 of 9)", "the Guide window's Continue names the guide and the step", cont);
  await B.mouse('.md-guide [data-tour="continue"]');
  await atStep(B, "Quests: a line that starts it");

  // wandering off mid-step: every section, the home page, the menus
  for (const [sel, name] of [['#steps [data-mode="build"]', "Stories"], ['#steps [data-mode="play"]', "Play"], ["#homeBtn", "Home"], ['#steps [data-mode="quest"]', "Quests"]]) {
    await B.mouse(sel);
    const s = await sane(B, `on ${name} mid-step: same step, the ring on something real, nothing covered`);
    ok(s.title === "Quests: a line that starts it", `on ${name} the step stays`, s.title);
    if (name === "Home") ok(/Click Quests at the top/.test(await text(B)), "on Home it says where to go", await text(B));
  }
  await B.mouse("#packMenu summary");
  await sane(B, "with the Mod menu open the card leaves it free");
  await B.key("Escape");
  ok(await B.eval(`!document.getElementById("packMenu").open && !document.querySelector(".tour-card").hidden`), "Escape closes the open menu first, the card stays");
  await B.key("Escape");
  ok(await B.eval(`document.querySelector(".tour-card").hidden && !document.querySelector(".tour-pill").hidden`), "Escape again shrinks the card to a pill");
  log("  shot " + path.relative(ROOT, await B.shot("22-careless-pill")));
  await B.mouse(".tour-pill");
  ok(await B.eval(`!document.querySelector(".tour-card").hidden`), "the pill opens the card again");

  // the start, filled in by hand; text in another language than the mod's doesn't count
  await B.eval(`(() => { const m = Store.quests(false), q = Object.values(m.quests)[0];
    m.npcs.lydia = { id: "Skyrim.esm|0A2C8E", name: "Lydia", female: true }; q.starts[0].npc = "lydia"; q.starts[0].say = { de: "Setz dich zu mir?" }; q.starts[0].reply = "Gladly.";
    Store.questsChanged({ structural: true }); QuestMode.render(); return true; })()`);
  ok(await notDone(B) && (await B.step()).title === "Quests: a line that starts it", "a line only in German doesn't finish the step (the mod is in English)");
  await B.eval(`(() => { const q = Object.values(Store.quests(false).quests)[0]; q.starts[0].say = "Sit with me?"; Store.questsChanged({}); QuestMode.render(); return true; })()`);
  await atStep(B, "Stories: who is in it");
  await B.mouse('#steps [data-mode="build"]');
  await sane(B, "step 3: the ring is on the pairing under the title");
  const ringAt = await B.eval(`(() => { const s = document.querySelector(".tour-ring").style, r = { left: parseFloat(s.left), top: parseFloat(s.top) }, b = document.querySelector(".for-btn").getBoundingClientRect(); return [r.left + 6, r.top + 6, b.left, b.top]; })()`);
  ok(Math.abs(ringAt[0] - ringAt[2]) < 3 && Math.abs(ringAt[1] - ringAt[3]) < 3, "the ring is on the pairing button under the title", ringAt.concat(await B.eval("Store.state.mode")));
  await B.mouse(".tour-foot .primary", "Keep Any pair");
  await atStep(B, "Pick the first scene");
  // a double click on Skip step skips one step, not two
  await B.cardReady();
  await B.eval(`(() => { const b = document.querySelector('.tour-card [data-tour="skip"]'); b.click(); const b2 = document.querySelector('.tour-card [data-tour="skip"]'); if (b2) b2.click(); return true; })()`);
  await B.settle();
  ok((await B.step()).title === "Write two lines", "a double click on Skip step skips one step", (await B.step()).title);
  await B.eval(`(() => { const s = Store.script(); s.beats.start.say = [{ who: "partner", text: { de: "Das Feuer ist warm." } }, { who: "player", text: { de: "Bleib noch." } }]; Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  ok(await notDone(B) && (await B.step()).title === "Write two lines", "two lines only in German don't finish \"Write two lines\"");
  await B.eval(`(() => { const s = Store.script(); s.beats.start.scene = "fx_stand"; s.beats.start.say = [{ who: "partner", text: "The fire is warm tonight." }, { who: "player", text: "Stay a while." }]; Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  await atStep(B, "Add a choice that branches");
  await sane(B, "step 6: the card leaves the lines and the ending free");
  log("  shot " + path.relative(ROOT, await B.shot("23-careless-choice")));
  // both choices to one new, empty scene step: not a branch, and it would get stuck in game
  await B.eval(`(() => { const s = Store.script(); delete s.beats.start.end; s.beats.beat1 = { end: true };
    s.beats.start.choices = [{ text: "Kiss her", next: "beat1" }, { text: "Talk", next: "beat1" }]; Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  ok(await notDone(B) && (await B.step()).title === "Add a choice that branches" && /both go to scene step "beat1"/.test(await text(B)), "two choices into one step don't finish it, and it says why", await text(B));
  await B.eval(`(() => { const s = Store.script(); s.beats.beat2 = { end: true }; s.beats.start.choices[1].next = "beat2"; Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  ok(await notDone(B) && (await B.step()).title === "Add a choice that branches" && /scene step "beat1", which has no lines yet/.test(await text(B)), "branches with no lines don't finish it (they get stuck in game)", await text(B));
  await sane(B, "step 6 on an empty branch: the ring is on its Add line, the card leaves its lines free");
  await B.click("#packMenu summary"); await B.click("#exportMod");
  ok(await B.eval(`!!document.querySelector(".md .osv-stuck")`), "Export as mod warns about a story that can get stuck");
  await sane(B, "with the Export window open the card leaves it free");
  log("  shot " + path.relative(ROOT, await B.shot("24-careless-stuck-export")));
  await B.key("Escape");
  await B.eval(`(() => { const s = Store.script(); s.beats.beat1 = { scene: "fx_sit", say: [{ who: "partner", text: "Come here." }], end: true }; s.beats.beat2 = { say: [{ who: "partner", text: "Tell me a story." }], end: true };
    Store.changed(Store.state.scriptId); BuildMode.refresh(); return true; })()`);
  // the quest's start already plays the story and moves the quest on ("A quest with a story"): that step is passed
  await atStep(B, "Play: try it as in game");

  // a reload (saved first), and Back out of the Studio and Forward again: the guide reopens its mod at the same step
  await B.click("#save"); await waitFor(() => B.eval("!Store.state.dirty"), 8000, "the save").catch(() => {});
  await B.eval(`(Store.setMode("home"), true)`);
  await B.go(base() + "/dev/studio/");
  await atStep(B, "Play: try it as in game");
  ok(await B.eval(`Store.state.pack && Store.state.pack.dir === ${JSON.stringify(dir)} && Store.state.mode === "quest"`), "after a reload the tutorial's mod is open again, at the step's place");
  await sane(B, "after a reload");
  await B.send("Page.navigate", { url: "about:blank" }); await waitFor(() => B.eval("location.href === 'about:blank' && document.readyState === 'complete'"), 8000, "about:blank");
  await B.send("Runtime.evaluate", { expression: "history.back()" });
  await waitFor(() => B.eval("location.pathname.startsWith('/dev/studio') && document.readyState === 'complete' && !!window.StudioReady"), 15000, "the Studio after Back");
  await atStep(B, "Play: try it as in game");
  ok(await B.eval(`Store.state.pack && Store.state.pack.dir === ${JSON.stringify(dir)}`), "after Back out of the Studio and in again, the same mod and step");
  // another mod open: the guide says so and offers the way back, and points at nothing in the other mod
  await B.eval(`(async () => { const p = Store.state.packs.find((x) => x.dir.startsWith("examples/")); await Store.loadPack(p.dir); return true; })()`);
  await waitFor(async () => /another mod is open/.test(await text(B)), 3000).catch(() => {});
  await B.settle();
  ok(/another mod is open/.test(await text(B)) && !(await B.eval(`!document.querySelector(".tour-ring").hidden`)), "in another mod: it says so and rings nothing", await text(B));
  await B.mouse(".tour-foot .primary", "Open");
  await waitFor(() => B.eval(`Store.state.pack.dir === ${JSON.stringify(dir)}`), 5000, "the tutorial's mod");
  ok(true, "Open brings the tutorial's mod back");

  // what an earlier step made is gone (the story deleted): back to that step, with a note; Undo, and forward again
  await B.mouse('#steps [data-mode="build"]');
  await B.eval(`(Store.removeScript(Object.keys(Store.scripts())[0]), true)`);
  await atStep(B, "Stories: who is in it", 6000);
  ok(/isn't there any more/.test(await B.eval(`document.querySelector(".tour-card .tour-note-back") ? document.querySelector(".tour-card .tour-note-back").textContent : ""`)), "it says why it went back");
  await sane(B, "back at the Stories step");
  log("  shot " + path.relative(ROOT, await B.shot("25a-careless-back")));
  await B.mouse("#undo");
  await atStep(B, "Play: try it as in game", 6000);
  ok(true, "after Undo it returns to where it was, past the steps that are done");

  await B.mouse('#steps [data-mode="quest"]');
  await sane(B, "step 8 on Quests");
  await B.mouse(".qm-start button", "Try it in Play");
  await B.mouse(".pl-qline button", "Talk");
  await waitFor(() => B.eval(`!!document.querySelector(".pl-qwait")`), 8000).catch(() => {});
  await B.settle();
  await sane(B, "step 8 while the story plays");
  log("  shot " + path.relative(ROOT, await B.shot("25-careless-play")));
  await playToEnd(B);
  await atStep(B, "Export it as a mod");
  ok(!/Install into MO2/.test(await text(B)) || !!(await B.eval("Store.app && Store.app.mo2Mods")), "Install into MO2 is named only where it exists", await text(B));
  await B.mouse("#packMenu summary");
  await sane(B, "step 9 with the Mod menu open: the menu is free");
  log("  shot " + path.relative(ROOT, await B.shot("26-careless-modmenu")));
  await B.click("#exportMod");
  ok(await B.eval(`!document.querySelector(".md .osv-stuck")`), "no stuck warning on a story that can't get stuck");
  await B.click(".md .md-foot .primary, .md .primary", "Export");
  await atStep(B, "Done! Your mod is exported.", 15000);
  await B.click(".md .md-foot button", "Close");
  await B.mouse('.tour-foot [data-tour="finish"]');
  ok(!(await B.step()), "Finish closes the guide");
  await B.mouse("#guideBtn");
  ok(await B.eval(`!!document.querySelector(".md-guide") && !document.querySelector('.md-guide [data-guide="skip"]')`), "the Guide window doesn't offer \"Skip, just open the Studio\"");
  ok(await B.eval(`!document.querySelector('.md-guide [data-tour="continue"]')`), "after Finish the Guide window has nothing to continue");
  await B.key("Escape");

  // the AI path without an AI app: switch to By hand, keeping the mod; skipped to the end, it never says done
  log("The AI guide without an AI app");
  await B.eval(`(Tour.start("ai"), true)`);
  await atStep(B, "Create your mod");
  // a click right as a card appears is taken for the second click of a double click: B.mouse waits like a reader would
  await B.mouse(".tour-foot .primary", "Use the open mod");
  await atStep(B, "Connect your AI app");
  await sane(B, "the Connect step");
  log("  shot " + path.relative(ROOT, await B.shot("27-ai-connect")));
  await B.mouse('.tour-card [data-tour="no-ai"]');
  await waitFor(() => B.eval("Tour.active().path === 'hand'"), 3000).catch(() => {});
  await B.settle();
  const s = await B.eval(`({ path: Tour.active().path, title: document.querySelector(".tour-card:not([hidden]) h3") ? document.querySelector(".tour-card h3").textContent : "" })`);
  ok(s.path === "hand" && s.title === "Play: try it as in game", "\"I don't have an AI app\" switches to By hand, at the first thing left to do", s);
  await B.eval(`(Tour.exit(), true)`);
  // a new, empty mod and every AI step skipped
  await B.eval(`(Tour.start("ai"), true)`);
  await B.click("#homeBtn");
  await B.click("#homeCreate");
  await B.type('.md-create input[aria-label="Mod name"]', `E2E Empty ${stamp}`);
  await B.click('.md-create [data-start="empty"]');
  await B.click(".md-create .md-foot .primary");
  await atStep(B, "Connect your AI app");
  const empty = await B.eval("Store.state.pack.dir");
  // Connect is done already (this page has answered an AI's calls): Next; the rest skipped
  for (let i = 0; i < 5; i++) { await B.mouse('.tour-card [data-tour="skip"], .tour-card [data-tour="next"]'); }
  await atStep(B, "Your mod is still empty");
  log("  shot " + path.relative(ROOT, await B.shot("28-ai-empty-end")));
  ok(true, "skipped to the end on an empty mod, it says the mod is still empty");
  await B.eval(`(Tour.exit(), true)`);
  await B.viewport(1440, 900);
  return [dir, empty];
}

async function aiPath(B, stamp) {
  log("The With an AI assistant guide and the live MCP link");
  await B.go(base() + "/dev/studio/?guide=ai");
  await atStep(B, "Create your mod");
  ok((await B.step()).n === "Step 1 of 6", "the AI path has 6 steps", (await B.step()).n);
  log("  shot " + path.relative(ROOT, await B.shot("12-ai-create")));
  await B.click("#homeCreate");
  await B.type('.md-create input[aria-label="Mod name"]', `E2E AI ${stamp}`);
  await B.click('.md-create [data-start="empty"]');
  await B.click(".md-create .md-foot .primary");
  await atStep(B, "Connect your AI app");
  const dir = await B.eval("Store.state.pack.dir");
  log("  shot " + path.relative(ROOT, await B.shot("13-ai-connect")));
  ok(await B.eval(`document.querySelector(".tour-card .cn-code pre").textContent.includes('"type": "remote"')`), "the OpenCode config is offered");
  ok(await B.eval(`/Adult stories/.test(document.querySelector(".tour-card .cn-note").textContent) && !!document.querySelector(".tour-card .cn-get a[href^='https://opencode.ai']")`), "the content note and a link to get the app are on the Connect step");
  ok(await B.eval(`!!document.querySelector('.tour-card [data-tour="no-ai"]')`), "\"I don't have an AI app\" is offered");
  await B.click('.tour-card [data-client="claude-code"]');
  ok(await B.eval(`(() => { const t = document.querySelector(".tour-card .cn-code pre").textContent; return t.startsWith("claude mcp add --scope user --transport http ostimvn http") && t.endsWith("/mcp"); })()`), "Claude Code's command adds the link for every folder (--scope user)",
    await B.eval(`document.querySelector(".tour-card .cn-code pre").textContent`));
  await B.click('.tour-card [data-client="opencode"]');

  // this script is the AI app from here on
  await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "studio-e2e", version: "1" } });
  const packs = await tool("list_packs");
  ok(!packs.error && packs.text.includes(dir.split("/").pop()), "list_packs runs in the page and sees the new mod", packs.text.slice(0, 160));
  // the AI app was connected already (this page answered calls before): the step says so and has a real Next
  await waitFor(() => B.eval(`!!document.querySelector('.tour-card [data-tour="next"]') || (Tour.active() && OsvTourSteps[Tour.active().path][Tour.active().i].title === "Your first request")`), 3000).catch(() => {});
  if (await B.eval(`!!document.querySelector('.tour-card [data-tour="next"]')`)) await B.mouse('.tour-card [data-tour="next"]');
  await atStep(B, "Your first request");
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
  log("  shot " + path.relative(ROOT, await B.shot("14-ai-first-change")));
  const made = await tool("new_story", { pack, id: "campfire", title: "By the campfire", pairing: "MF", start_scene: "fx_stand",
    lines: [{ who: "partner", text: "You came." }, { who: "player", text: "I said I would." }] });
  ok(!made.error, "new_story", made.text.slice(0, 200));
  // the fire's seat is a bench: one story, one furniture (the standing start plays there too)
  const fur = await tool("edit_story", { pack, story: "campfire", set: { setup: { furniture: { type: "bench" } } } });
  ok(!fur.error, "edit_story: the story plays on a bench", fur.text.slice(0, 300));
  const b1 =await tool("add_beat", { pack, story: "campfire", id: "talk", after: "start", scene: "fx_sit", lines: [{ who: "partner", text: "Sit with me." }], end: true });
  const b2 = await tool("set_choice", { pack, story: "campfire", beat: "start", text: "Sit down", next: "talk" });
  ok(!b1.error && !b2.error, "add_beat and set_choice", (b1.text + " " + b2.text).slice(0, 200));
  ok(await B.eval(`Store.state.mode === "build" && !!Store.scripts().campfire`), "Follow AI moves to Stories for the story");
  // Undo takes back the AI's last change, and Redo puts it back
  await B.click("#undo");
  ok(await B.eval(`!Store.scripts().campfire.beats.start.choices`), "Undo takes back the AI's last change");
  await B.click("#redo");
  ok(await B.eval(`!!Store.scripts().campfire.beats.start.choices`), "Redo puts it back");
  // the Studio open in a second tab: the calls still go to this page only (each tab has its own copy of the mod in
  // memory, so calls spread over both would lose changes), also when they come at once; the other tab says so
  const B2 = await launchChrome({ cache: "ai2" });
  try {
    await B2.go(base() + "/dev/studio/");
    await sleep(1500);   // its poll is waiting on the server
    const both = await Promise.all([
      tool("set_choice", { pack, story: "campfire", beat: "start", text: "Stay standing", next: "stand", new_beat: { lines: [{ who: "partner", text: "Fine." }] } }),
      tool("set_choice", { pack, story: "campfire", beat: "start", text: "Walk away", next: "walk", new_beat: { lines: [{ who: "partner", text: "Oh." }] } }),
      tool("set_choice", { pack, story: "campfire", beat: "start", prompt: "Well?" }),
    ]);
    const st2 = await B.eval(`(() => { const b = Store.scripts().campfire.beats; return { n: b.start.choices.length, prompt: b.start.prompt, stand: !!b.stand, walk: !!b.walk }; })()`);
    ok(both.every((x) => !x.error) && st2.n === 3 && st2.prompt === "Well?" && st2.stand && st2.walk, "with a second Studio tab open, writes sent at once all land in the first", { both: both.map((x) => x.text.slice(0, 80)), st2 });
    await waitFor(() => B2.eval(`OsvMcpBridge.status().here === false`), 6000).catch(() => {});
    ok(await B2.eval(`OsvMcpBridge.status().here === false && /another Studio tab/.test(OsvMcpBridge.words().text)`), "the second tab says the AI link is in another tab", await B2.eval("OsvMcpBridge.words().text"));
  } finally { await B2.close(); }
  for (const [i, b] of [[2, "walk"], [1, "stand"]]) {
    await tool("set_choice", { pack, story: "campfire", beat: "start", remove: i });
    await tool("edit_beat", { pack, story: "campfire", beat: b, delete: true });
  }
  await tool("edit_beat", { pack, story: "campfire", beat: "start", remove: ["prompt"] });
  const a = await tool("add_start", { pack, quest: "evening", id: "talk", npc: "Lydia", say: "Sit by the fire?", reply: "Gladly.", story: "campfire", on_end: { complete: true } });
  ok(!a.error, "add_start", a.text.slice(0, 300));
  await atStep(B, "Review it and play it");
  ok(await B.eval(`document.querySelectorAll("#aiPanel .ai-row").length >= 5`), "each change is listed");
  ok(await B.eval(`Store.state.mode === "quest" && !!document.getElementById("qm-start-talk")`), "Follow AI shows the start it made");
  log("  shot " + path.relative(ROOT, await B.shot("15-ai-feed")));
  await B.click(".qm-start button", "Try it in Play");
  await B.click(".pl-qline button", "Talk");
  await playToEnd(B);
  await atStep(B, "Export it as a mod");
  log("  shot " + path.relative(ROOT, await B.shot("16-ai-play")));
  await B.click("#packMenu summary");
  await B.click("#exportMod");
  await B.click(".md .md-foot .primary");   // "Export", or "Save and export" while an autosave is still on its way
  await atStep(B, "Done! Your mod is exported.", 15000);
  log("  shot " + path.relative(ROOT, await B.shot("17-ai-done")));
  await B.click(".tour-foot .primary", "Finish");

  // a file changed on disk while the Studio is open is taken over (nothing unsaved in it)
  const f = path.join(ROOT, ...dir.split("/"), await B.eval(`Store.fileOf("campfire")`));
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  j.campfire.title = "By the campfire (edited on disk)";
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
  await waitFor(() => B.eval(`Store.scripts().campfire.title === "By the campfire (edited on disk)"`), 8000, "the disk change to load").then(() => ok(true, "a change on disk is reloaded"), () => ok(false, "a change on disk is reloaded"));
  await B.go(base() + "/dev/studio/");
  ok(await B.eval(`!document.querySelector(".md-guide")`), "the choice is asked once");
  ok(await B.eval(`Store.state.mode === "home"`), "the home page shows again on the next launch");
  log("  shot " + path.relative(ROOT, await B.shot("18-home-mods")));
  await B.click("#homeExample");
  const ex = await B.eval(`({ cats: [...document.querySelectorAll(".md-examples .hm-excat h3")].map((x) => x.firstChild.textContent), names: [...document.querySelectorAll(".md-examples .hm-exwhat b")].map((x) => x.textContent) })`);
  ok(ex.cats.slice(0, 4).join(",") === "Showcase,Tutorials,Recipes,Examples", "the examples are grouped", ex.cats);
  ok(!ex.names.some((n) => /^OStim VN( dev tests)?$/.test(n)), "the built-in pack and the dev tests are not offered", ex.names);
  log("  shot " + path.relative(ROOT, await B.shot("19-home-examples")));
  await B.click(".md-examples .md-foot button", "Close");
  return dir;
}

/** Play's states and the layout at small sizes, on two mods written to disk here: one with no story, one with a
    quest whose start (Serana) plays a story with a choice that leads to a scene step with no lines */
async function playAndLayout(B, stamp) {
  log("Play: empty state, Talk, a scene step with no lines, More; the layout at 1280x720 and 390x844");
  const mk = (name, meta, files) => {
    const d = path.join(ROOT, "out", "studio", name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "pack.json"), JSON.stringify(Object.assign({ id: name, author: "e2e", version: "1.0.0" }, meta), null, 2));
    for (const [f, j] of Object.entries(files)) fs.writeFileSync(path.join(d, f), JSON.stringify(j, null, 2));
    return "out/studio/" + name;
  };
  const empty = mk(`e2e-play-empty-${stamp}`, { name: "E2E no stories" }, { "scripts.json": {} });
  const events = mk(`e2e-play-events-${stamp}`, { name: "E2E event starts" }, {
    "scripts.json": {},
    "quests.json": { plugin: "OSVQ_E2EEvents.esp", npcs: { serana: { id: "Dawnguard.esm|002B6C", name: "Serana", female: true } },
      quests: { visit: { title: "A visit", stages: [{ stage: 10, journal: "Visit Serana." }],
        starts: [{ id: "arrival", npc: "serana", on: "arrive", parallelStages: true,
          when: { quests: { "Other.esp|001234": "<20" } }, onEnd: { quests: { "Other.esp|001234": 20 } } }] } } },
  });
  const full = mk(`e2e-play-${stamp}`, { name: "E2E Serana by the fire, a mod with a name too long for the top bar", portraits: ["mock-player-male"] }, {
    "scripts.json": { "e2e-fire": { title: "By the fire", pairing: "MF", start: "start", beats: {
      start: { scene: "fx_stand", say: [{ who: "partner", text: "You came back. I was starting to think the cold had taken you." }, { who: "player", text: "Not yet." }],
        prompt: "What now?", choices: [{ text: "Sit with her", next: "sit" }, { text: "Kiss her", next: "beat1" }] },
      sit: { scene: "fx_sit", say: [{ who: "partner", text: "Sit. The fire is warm." }], end: true },
      beat1: { say: [], end: true } } },
      // what a scene step does in game (clothes, face, excitement, climax, a sequence, onClimax): Play shows it in words
      "e2e-fx": { title: "Effects", pairing: "MF", start: "a", onClimax: { partner: "after" }, beats: {
        a: { scene: "fx_stand", undress: { partner: ["top", "hands"] }, expression: "kiss", excitement: { partner: 40, player: 30 }, climax: { player: "hold" },
          say: [{ who: "partner", text: "Closer.", expression: "moan", emotions: { player: "happy" } }], next: "b" },
        b: { noBack: true, sequence: "e2e-seq", say: [{ who: "partner", text: "Watch." }, { who: "player", text: "I see." }], next: "c", sets: { "e2e.result": 2 } },
        c: { scene: "fx_stand", say: [{ who: "partner", text: "Again?" }], end: true, sets: { "e2e.result": "+1" } },
        after: { noBack: true, say: [{ who: "partner", text: "That was something." }], end: true } } },
      "e2e-memory": { title: "She remembers", pairing: "MF", start: "meet",
        requires: { flags: { "e2e.visits": 0 } }, setup: { furniture: { type: "bed", required: false } }, beats: {
        meet: { scene: "fx_stand", sets: { "e2e.visits": 2 }, say: [
          { who: "partner", text: "Nice to meet you.", requires: { flags: { "e2e.visits": 0 } } },
          { who: "partner", text: "I saved you a seat.", requires: { flags: { "e2e.visits": ">=2" } } },
        ], choices: [
          { text: "Introduce yourself", next: "end", requires: { flags: { "e2e.visits": 0 } } },
          { text: "Sit down", next: "tell", sets: { "e2e.visits": "+1" } },
        ] },
        tell: { say: [{ who: "partner", text: "I was hoping you'd ask." }],
          next: [{ beat: "remember", requires: { flags: { "e2e.visits": ">=3" } } }, { beat: "end" }] },
        remember: { say: [{ who: "partner", text: "That was the night it snowed." }], end: true },
        end: { say: [{ who: "partner", text: "Good night." }], end: true },
      } },
      "e2e-fit": { title: "Preview requirements", pairing: "MF", start: "start",
        requires: { flags: { "e2e.route": 1 }, hour: [20, 5] },
        beats: {
          start: { scene: "fx_stand", say: [{ who: "partner", text: "Right on time." }], next: "jump" },
          jump: { sets: { "e2e.entry": "+1" }, say: [
            { who: "partner", text: "We can go through now.", requires: { flags: { "e2e.entry": 3 } } },
          ], next: [{ beat: "done", requires: { flags: { "e2e.exit": ">1" } } }] },
          done: { say: [{ who: "partner", text: "Here we are." }], end: true },
        },
      },
      "e2e-no-fit": { title: "Missing bed", trigger: "test", pairing: "MF", start: "start",
        requires: { furniture: "bed", flags: { "e2e.blocked": 1 } },
        beats: { start: { scene: "fx_stand", say: [{ who: "partner", text: "Hello." }], end: true } },
      },
      "e2e-no-opening": { title: "Missing opening", pairing: "MF", start: "start",
        setup: { furniture: { type: "table", required: true } },
        beats: { start: { scene: "OARE_MissingOpening", say: [{ who: "partner", text: "Hello." }], end: true } },
      },
      // for the Who switch: two women on a bench, a woman and a creature
      "e2e-ff": { title: "Two on a bench", pairing: "FF", setup: { furniture: { type: "bench" } }, start: "a", beats: { a: { scene: "mk_ff_sit", say: [{ who: "partner", text: "Sit." }], end: true } } },
      "e2e-wolf": { title: "The wolf", pairing: [{ sex: "F" }, { type: "mockwolf", sex: "M" }], start: "a", beats: { a: { scene: "mk_wolf_greet", say: [{ who: "narrator", text: "It sniffs the air." }], end: true } } } },
    "quests.json": { plugin: "OSVQ_E2EFire.esp", npcs: { serana: { id: "Dawnguard.esm|002B6C", name: "Serana", female: true } },
      quests: { fire: { title: "By the fire", type: "side", startsWithGame: true,
        stages: [{ stage: 10, journal: "Serana waits by the fire.", objectives: [{ text: "Talk to Serana", target: "serana", index: 10 }] }, { stage: 20, journal: "We sat by the fire.", complete: true, objectives: [] }],
        starts: [{ id: "talk", npc: "serana", say: "Sit with me?", reply: "Gladly.", story: "e2e-fire", when: { stage: 10 }, endings: { BEAT1: { stage: 20, resultFlags: { "e2e.command": 300 } } } },
          { id: "retry", on: "script", event: "retry", when: { stage: 10, flags: { "e2e.retry": 0 } }, onEnd: { flags: { "e2e.retry": 1 } } }] } } },
  });
  await B.size(1280, 720);
  await B.go(base() + "/dev/studio/");
  const open = async (dir, mode) => { await B.eval(`Store.loadPacks().then(() => Store.loadPack(${JSON.stringify(dir)})).then(() => { Store.setMode(${JSON.stringify(mode)}); return true; })`); await B.settle(); };

  // a mod with no story: an empty state, no scene and no stray lines behind it
  await open(empty, "play");
  await waitFor(() => B.eval(`!document.querySelector(".pl-empty").hidden`), 30000, "the empty state");   // the first Play waits for the 3D stage (three.js from its CDN, software WebGL)
  ok(await B.eval(`!PlayMode.frame() && !PlayMode.host.st && /no stories yet/.test(document.querySelector(".pl-empty").textContent)`), "Play on a mod with no story shows an empty state, with no overlay page or scene");
  log("  shot " + path.relative(ROOT, await B.shot("21-play-empty")));

  // the toolbar: Story, Restart and Talk in sight; the rest under More
  await open(full, "play");
  await waitFor(() => B.eval(`!!PlayMode.frame() && !!PlayMode.frame().contentWindow.Director && PlayMode.frame().contentWindow.Director.active`), 15000, "the story to play");
  const bar = await B.eval(`(() => { const vis = (e) => !!e && e.getClientRects().length > 0 && !e.closest("details:not([open])");
    const k = (n) => document.querySelector('#play [data-k="' + n + '"]');
    return { main: ["script", "restart", "questbtn"].every((n) => vis(k(n))), more: ["flagsbtn", "cam", "logbtn", "check", "standins"].every((n) => !vis(k(n)) && k(n).closest(".pl-more")) }; })()`);
  ok(bar.main && bar.more, "the Play toolbar shows Story, Restart and Talk; Flags, Camera, Log, Would it play? and stand-ins are under More", bar);
  await B.eval(`(() => { document.querySelector(".pl-more").open = true; return true; })()`);
  log("  shot " + path.relative(ROOT, await B.shot("22-play-more")));
  await B.eval(`(() => { document.querySelector(".pl-more").open = false; return true; })()`);

  await B.eval(`(PlayMode.restart("e2e-no-opening"), true)`);
  await waitFor(() => B.eval(`document.querySelector('[data-k="endedText"]').textContent === "Opening unavailable"`), 8000, "the unavailable opening");
  ok(await B.eval(`!PlayMode.frame() && !PlayMode.host.st && document.querySelector(".pl-stage").hidden && !document.querySelector(".pl-ended").hidden &&
    /Open Animations RE/.test(document.querySelector('[data-k="endedWhy"]').textContent)`),
    "Play shows the missing source when no opening fits and creates no preview thread");
  for (const [w, h] of [[2560, 1440], [1920, 1080]]) {
    await B.viewport(w, h);
    log("  shot " + path.relative(ROOT, await B.shot(`22b-opening-unavailable-${w}x${h}`)));
  }
  await B.viewport(1280, 720);

  // a quest's start: the actor of the start is the partner, the dialogue box is beside the panel, nothing to grade
  await B.eval(`(() => { PlayQuest.open(); return true; })()`);
  for (const [w, h] of [[2560, 1440], [1920, 1080]]) {
    await B.viewport(w, h);
    log("  shot " + path.relative(ROOT, await B.shot(`22c-script-event-${w}x${h}`)));
  }
  await B.viewport(1280, 720);
  await B.click(".pl-qline button", "Fire event");
  ok(await B.eval(`PlayMode.host.flags["e2e.retry"] === 1 && ![...document.querySelectorAll(".pl-qline button")].some((b) => b.textContent === "Fire event")`),
    "Play fires the named event, and its updated condition hides the start");
  await B.click(".pl-qline button", "Talk");
  await waitFor(() => B.eval(`(() => { const D = PlayMode.frame() && PlayMode.frame().contentWindow.Director; return !!D && D.active && D.name === "e2e-fire"; })()`), 15000, "the start's story to play");
  await waitFor(() => B.eval(`/Serana/.test(PlayMode.frame().contentDocument.querySelector("#vnDlg").textContent)`), 5000).catch(() => {});
  await B.settle();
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
  log("  shot " + path.relative(ROOT, await B.shot("23-play-talk")));

  // a choice to a scene step with no lines: a note says so and goes on; the quest moves on by itself
  await B.eval(`(() => { const D = PlayMode.frame().contentWindow.Director; D.choose(1); return true; })()`);
  await waitFor(() => B.eval(`!document.querySelector(".pl-note").hidden`), 10000, "the no-lines note");
  ok(await B.eval(`/has no lines yet/.test(document.querySelector(".pl-note").textContent) && !document.querySelector('.pl-note [data-k="noteGo"]').hidden`), "a scene step with no lines shows a note with Go on");
  log("  shot " + path.relative(ROOT, await B.shot("24-play-no-lines")));
  await B.click('.pl-note [data-k="noteGo"]');
  await waitFor(() => B.eval(`/stage 20, completed/.test(document.querySelector(".pl-quest-body").textContent)`), 8000, "the quest to move on").then(() => ok(true, "Go on applies the reached beat's ending"), () => ok(false, "Go on applies the reached beat's ending"));
  ok(await B.eval(`document.querySelector(".pl-note").hidden`), "the note goes when the story ends");
  ok(await B.eval(`document.querySelector(".pl-qlog").textContent.includes('OSV_ScriptResult {"e2e.command":300}') &&
    !("e2e.command" in PlayMode.host.flags)`), "the completed quest ending logs its run result without modifying the Play flags");

  // what a scene step does in game: words under the scene, Climax buttons (a held climax does nothing, onClimax jumps),
  // a sequence waits for "Sequence ends", Back puts the excitement back
  await B.eval(`(() => { document.querySelector('.pl-quest [data-k="questClose"]').click(); PlayMode.restart("e2e-fx", "", true); return true; })()`);
  const D = `PlayMode.frame().contentWindow.Director`, fxText = `[...document.querySelectorAll(".pl-fx-list span")].map((x) => x.textContent).join(" | ")`;
  await waitFor(() => B.eval(`!!PlayMode.frame() && !!${D} && ${D}.active && ${D}.name === "e2e-fx" && ${D}.beatId === "a" && !document.querySelector(".pl-fx").hidden`), 15000, "the effects story to play");
  await waitFor(() => B.eval(`/Face \\(\\w+\\): moan/.test(${fxText})`), 5000).catch(() => {});
  let fx = await B.eval(fxText);
  ok(/\w+: takes off top, hands/.test(fx) && /Face: kiss/.test(fx) && /Excitement: \w+ 40, Player 30/.test(fx) && /Climax held for Player/.test(fx) && /When \w+ climaxes: goes to after \(any scene step\)/.test(fx),
    "Play shows the step's effects under the scene (clothes, face, excitement, held climax, onClimax)", fx);
  ok(/Face \(\w+\): moan/.test(fx), "and a line's face when the line shows", fx);
  const playerPortrait = `PlayMode.frame().contentDocument.querySelector('#stage [data-who="player"] .lit')`;
  const happyPortrait = await waitFor(() => B.eval(`${playerPortrait}?.src.endsWith("/happy.png") && ${playerPortrait}.naturalWidth > 0`), 5000, "the player's happy portrait").catch(() => false);
  ok(happyPortrait, "Play applies the speaking partner's emotion map to the player's portrait");
  const flags = await B.eval(`PlayMode.frame().contentWindow.Bridge.call("sets", { sets: {
    "e2e.result": 10, "e2e.bool": 3, "e2e.string": 7, "e2e.float": 9
  } }).then(() => PlayMode.frame().contentWindow.Bridge.call("sets", { sets: {
    "e2e.result": "+2", "e2e.bool": true, "e2e.string": "invalid", "e2e.float": 4.5
  } })).then((r) => ({ before: r.before, flags: { ...PlayMode.host.flags } }))`);
  ok(Object.keys(flags.before).length === 1 && flags.before["e2e.result"] === 10 && flags.flags["e2e.result"] === 12 &&
    flags.flags["e2e.bool"] === 3 && flags.flags["e2e.string"] === 7 && flags.flags["e2e.float"] === 9,
  "Play's flag undo includes only valid integer changes", flags);
  const btns = await B.eval(`[...document.querySelectorAll('.pl-fx [data-fx="climax"]')].map((b) => b.textContent)`);
  ok(btns.length === 2 && btns.includes("Climax: Player"), "a Climax button per actor (the story has onClimax)", btns);
  log("  shot " + path.relative(ROOT, await B.shot("24b-play-effects")));
  await B.click('.pl-fx [data-fx="climax"][data-form="20"]', "Climax: Player");
  await B.settle();
  fx = await B.eval(fxText);
  ok(/Climax held for Player: nothing happens/.test(fx) && (await B.eval(`${D}.beatId`)) === "a", "the player's climax is held: nothing happens, the story stays", fx);
  await B.eval(`(${D}.forward(), true)`);
  await waitFor(() => B.eval(`${D}.beatId === "b" && !!document.querySelector('.pl-fx [data-fx="seq"]')`), 8000, "the sequence step");
  fx = await B.eval(fxText);
  ok(/Plays the sequence e2e-seq \(continues by itself\)/.test(fx) && /Back stops here/.test(fx) && !(await B.eval(`${D}.canForward()`)), "Play shows the sequence and the Back limit, and Next waits for sequence end", fx);
  await B.click('.pl-fx [data-fx="seq"]', "Sequence ends");
  await waitFor(() => B.eval(`${D}.beatId === "c"`), 8000, "the story to go on after the sequence").then(() => ok(true, "Sequence ends: the story goes on by itself"), () => ok(false, "Sequence ends: the story goes on by itself"));
  await waitFor(() => B.eval(`PlayMode.host.flags["e2e.result"] === 3 && ${D}.canBack()`), 5000, "the last beat's flags");
  await B.settle();
  await B.eval(`(${D}.back(), true)`);
  await waitFor(() => B.eval(`${D}.beatId === "b" && PlayMode.host.flags["e2e.result"] === 2 && /Back: excitement as it was/.test(${fxText})`), 5000, "Back to the boundary");
  ok(await B.eval(`(() => { const f = PlayMode.frame(), back = f.contentDocument.getElementById("vnBack");
    if (back.disabled) return false;
    back.click();
    return f.contentWindow.VN.pos === 0 && back.disabled && !${D}.canBack();
  })()`), "Back restores flags and excitement, and rereads lines up to the noBack beat's first line");

  await B.eval(`(PlayMode.restart("e2e-fx", "", true), true)`);
  await waitFor(() => B.eval(`!!PlayMode.frame() && !!${D} && ${D}.active && ${D}.beatId === "a"`), 15000, "the effects story to restart");
  await B.eval(`(${D}.forward(), true)`);
  await waitFor(() => B.eval(`${D}.beatId === "b" && PlayMode.host.st.sequence`), 8000, "the sequence to start again");
  await B.click('.pl-fx [data-fx="climax"]:not([data-form="20"])');
  await waitFor(() => B.eval(`${D}.beatId === "after"`), 8000, "onClimax during the sequence");
  fx = await B.eval(fxText);
  ok(/\w+ climaxes/.test(fx), "and says who climaxed", fx);
  ok(await B.eval(`!PlayMode.host.st.sequence && !document.querySelector('.pl-fx [data-fx="seq"]')`), "a climax stops the sequence even when its destination keeps the same scene");
  await B.eval(`(${D}.back(), true)`);
  ok(await B.eval(`${D}.beatId === "after" && !${D}.canBack()`), "the partner's Climax branches during the sequence, and Back cannot undo it");

  await B.eval(`(PlayMode.restart("e2e-memory", "", true), true)`);
  await waitFor(() => B.eval(`!!PlayMode.frame() && !!${D} && ${D}.name === "e2e-memory" && !${D}.moving && ${D}.choices().length === 1`),
    10000, "the memory story's filtered choices");
  ok(await B.eval(`PlayMode.frame().contentDocument.querySelector("#vnText").textContent === "I saved you a seat." &&
    ${D}.choices()[0].text === "Sit down"`), "Studio Play filters lines and choices using the current beat's sets");
  await B.eval(`(${D}.choose(0), ${D}.forward(), true)`);
  await waitFor(() => B.eval(`${D}.beatId === "remember" && !${D}.moving`), 10000, "the remembered route");
  ok(await B.eval(`PlayMode.host.flags["e2e.visits"] === 3`), "Studio Play resolves the conditional next after the choice has set flags");

  const replayButton = (id) => `PlayMode.frame().contentDocument.getElementById("${id}")`;
  ok(await B.eval(`${replayButton("vnEnding")}.textContent === "The End" &&
    !${replayButton("vnFinish")}.hidden && !${replayButton("vnReplay")}.hidden`), "the final line shows The End, Finish and Replay");
  await B.eval(`(${replayButton("vnReplay")}.click(), true)`);
  await waitFor(() => B.eval(`PlayMode.host.st.replaying && ${D}.beatId === "meet" && ${D}.choices().length === 1`),
    10000, "the one-shot story to replay without its optional bed");
  ok(await B.eval(`PlayMode.host.st.sceneId === "fx_stand" && PlayMode.host.flags["e2e.visits"] === 3 &&
    !${replayButton("pReplayTag")}.hidden && ${replayButton("pReplayTag")}.textContent === "Replay"`),
    "a one-shot story with an optional bed replays on the floor with a Replay tag");
  await B.eval(`(${D}.choose(0), ${D}.forward(), true)`);
  await waitFor(() => B.eval(`${D}.beatId === "remember" && !${D}.moving`), 10000, "the remembered route during replay");
  ok(await B.eval(`PlayMode.host.flags["e2e.visits"] === 3 && ${replayButton("vnReplay")}.hidden &&
    !${replayButton("vnFinish")}.hidden && ${replayButton("pReplayTag")}.hidden`),
    "Studio Replay keeps the real flags and offers Finish at the replayed ending");
  await B.eval(`(${replayButton("vnFinish")}.click(), true)`);
  await waitFor(() => B.eval("!PlayMode.host.st?.active"), 10000, "Finish to close the rehearsal");

  const playControl = (key) => `#play [data-k="${key}"]`;
  const control = (key) => `document.querySelector(${JSON.stringify(playControl(key))})`;
  const fitText = control("fitText");
  const startedAt = (beat) => waitFor(() => B.eval(`!!PlayMode.frame() && !!${D} && ${D}.name === "e2e-fit" &&
    ${D}.beatId === "${beat}" && !${D}.moving`), 15000, "the preview requirements story to play");
  await B.eval(`(PlayMode.restart("e2e-fit"), true)`);
  await waitFor(() => B.eval(`!${control("fitPlay")}.hidden`), 10000, "Set it and play");
  ok(await B.eval(`!${control("anyway")}.hidden && !${control("whyBtn")}.hidden &&
    PlayMode.host.flags["e2e.route"] === undefined`), "the block offers a fix, Play anyway and Game state without editing flags");
  for (const [w, hgt] of [[2560, 1440], [1920, 1080]]) {
    await B.size(w, hgt);
    log("  shot " + path.relative(ROOT, await B.shot(`play-fit-blocked-${w}`)));
  }
  await B.click(playControl("fitPlay"));
  await startedAt("start");
  ok(await B.eval(`PlayMode.host.flags["e2e.route"] === 1 && (WouldPlay.game.hour >= 20 || WouldPlay.game.hour < 5) &&
    ${fitText}.textContent.includes("Preview: set") && ${fitText}.textContent.includes("e2e.route = 1")`),
    "Set it and play changes the necessary preview flags and hour and shows a note");
  log("  shot " + path.relative(ROOT, await B.shot("play-fit-note-1920")));
  await B.size(2560, 1440);
  log("  shot " + path.relative(ROOT, await B.shot("play-fit-note-2560")));
  await B.size(1280, 720);
  await B.click(playControl("fitDismiss"));
  ok(await B.eval(`${control("fitNote")}.hidden && !Store.state.dirty && Store.scripts()["e2e-fit"].requires.flags["e2e.route"] === 1`),
    "the preview note dismisses and the pack stays clean");

  await B.eval(`(() => { const s = ${control("beat")}; s.value = "jump"; s.onchange(); return true; })()`);
  await waitFor(() => B.eval(`!${control("fitPlay")}.hidden && ${control("endedWhy")}.textContent.includes("Start at 'jump'")`),
    10000, "the Start at block");
  await B.click(playControl("fitPlay"));
  await startedAt("jump");
  ok(await B.eval(`PlayMode.host.flags["e2e.entry"] === 3 && PlayMode.host.flags["e2e.exit"] === 2 &&
    ${fitText}.textContent.includes("e2e.entry = 2") &&
    PlayMode.frame().contentDocument.querySelector("#vnText").textContent === "We can go through now."`),
    "Start at preserves the beat, accounts for its sets and fits both the line and route");
  await B.eval(`(${D}.forward(), true)`);
  await startedAt("done");

  await B.eval(`(() => { const input = ${control("fitState")}; input.checked = true; return input.onchange(); })()`);
  await B.go(base() + "/dev/studio/");
  await waitFor(() => B.eval(`!!${control("fitState")}`), 10000, "Play controls after reload");
  ok(await B.eval(`${control("fitState")}.checked`), "the automatic fit preference survives a reload");
  await open(full, "play");
  await B.eval(`(PlayMode.restart("e2e-fit"), true)`);
  await startedAt("start");
  ok(await B.eval(`${control("ended")}.hidden && !${control("fitNote")}.hidden && PlayMode.host.flags["e2e.route"] === 1`),
    "automatic fit plays and reports its changes without the block");
  await B.eval(`(WouldPlay.game.pass["furniture|bed"] = false, PlayMode.restart("e2e-no-fit"), true)`);
  await waitFor(() => B.eval(`!${control("ended")}.hidden && !${control("anyway")}.hidden`), 10000, "the blocked story");
  ok(await B.eval(`${control("fitPlay")}.hidden && ${control("fitNote")}.hidden && PlayMode.host.flags["e2e.blocked"] === undefined`),
    "an unavailable bed still blocks Play without applying a partial fix");

  // the Who switch follows a story picked while another plays: the first pairing the story fits, a creature's too
  for (const [id, want] of [["e2e-ff", /^Woman \+ Woman$/], ["e2e-wolf", /wolf/i], ["e2e-fire", /^Man \+ Woman$/]]) {
    await B.eval(`(() => { const s = document.querySelector('#play [data-k="script"]'); s.value = ${JSON.stringify(id)}; s.onchange(); return true; })()`);
    await B.settle();
    const who = await B.eval(`(() => { const p = document.querySelector('#play [data-k="pairing"]'), e = document.querySelector('#play [data-k="ended"]');
      return { label: p.selectedOptions[0] ? p.selectedOptions[0].textContent : "", ended: e && !e.hidden ? e.textContent : "" }; })()`);
    ok(want.test(who.label) && !/"sexes"/.test(who.ended), `Play: picking '${id}' sets Who to the pairing it is for`, who);
  }

  // the layout at 390x844: the top bar's buttons and the steps in view, the editors stacked, no sideways scroll
  for (const [w, hgt] of [[1280, 720], [390, 844]]) {
    await B.size(w, hgt);
    for (const mode of ["quest", "build", "play"]) {
      await B.eval(`(() => { Store.setMode(${JSON.stringify(mode)}); return true; })()`);
      await B.settle();
      const r = await B.eval(`(() => { const W = innerWidth, H = innerHeight, inView = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= -1 && r.right <= W + 1 && r.top >= -1 && r.bottom <= H + 1; };
        const top = ["homeBtn", "save", "aiBtn", "guideBtn"].map((id) => document.getElementById(id)).concat([...document.querySelectorAll("#steps button")]);
        const pane = document.getElementById(${JSON.stringify(mode)}), side = pane.querySelector(".bl-side, .qm-side"), main = pane.querySelector(".bl-main, .qm-main");
        return { top: top.filter((e) => !inView(e)).map((e) => e.id || e.textContent.trim()), scroll: document.scrollingElement.scrollWidth > W + 1 || document.scrollingElement.scrollTop !== 0,
          paneTop: pane.getBoundingClientRect().top, barBottom: document.getElementById("top").getBoundingClientRect().bottom,
          mainW: main ? main.getBoundingClientRect().width : W, sideW: side ? side.getBoundingClientRect().width : 0 }; })()`);
      ok(!r.top.length && !r.scroll && r.paneTop >= r.barBottom - 1, `${w}x${hgt} ${mode}: Home, the steps, Save, AI and Guide are in view, under them the pane, no sideways scroll`, r);
      if (w < 600 && mode !== "play") ok(r.mainW >= w - 2 && r.sideW >= w - 2, `${w}x${hgt} ${mode}: the side column stacks above the editor at full width`, r);
      log("  shot " + path.relative(ROOT, await B.shot(`25-layout-${w}-${mode}`)));
    }
  }
  await B.size(390, 844);
  await B.eval(`(() => { Store.setMode("play"); PlayMode.restart(); PlayQuest.open(); return true; })()`);
  await waitFor(() => B.eval(`!!PlayMode.frame() && !PlayMode.frame().hidden && !!PlayMode.frame().contentWindow.Director && PlayMode.frame().contentWindow.Director.active`), 15000, "the story to play again");
  await B.settle();
  const narrow = await B.eval(`(() => { const p = document.querySelector(".pl-quest").getBoundingClientRect(), f = PlayMode.frame(); if (!f) return { frame: false };
    const fr = f.getBoundingClientRect(); return { panelBottom: p.bottom, frameTop: fr.top, frameH: fr.height }; })()`);
  ok(narrow.frameTop >= narrow.panelBottom - 1 && narrow.frameH > 200, "390 px: the Talk panel is above the overlay page, not over it", narrow);
  log("  shot " + path.relative(ROOT, await B.shot("26-play-390-talk")));
  await B.size(1440, 900);
  await open(events, "play");
  await B.eval(`(PlayQuest.open(), true)`);
  const stageInput = '.pl-qgame input[aria-label="Other.esp|001234: stage"]';
  const stageValue = `document.querySelector(${JSON.stringify(stageInput)}).value`;
  const hasArrival = `[...document.querySelectorAll(".pl-qline button")].some((b) => b.textContent === "It happens")`;
  await B.eval(`(() => { const input = document.querySelector(${JSON.stringify(stageInput)}); input.value = "5"; input.onchange(); return true; })()`);
  await B.click(".pl-qline button", "It happens");
  ok(await B.eval(`${stageValue} === "20" && !(${hasArrival})`), "Play shows the changed external stage and gates the next arrival");
  await B.click(".pl-quest-body button", "New game");
  ok(await B.eval(`${stageValue} === "5" && (${hasArrival})`), "New game restores the authored external stage and enables the arrival again");
  for (const [w, h] of [[2560, 1440], [1920, 1080]]) {
    await B.viewport(w, h);
    log("  shot " + path.relative(ROOT, await B.shot(`27-play-new-game-${w}x${h}`)));
  }
  await B.viewport(1440, 900);
  await B.eval(`(Store.setMode("quest"), true)`);
  await B.click("#qm-start-arrival .qm-how button", "Interact");
  const converted = await B.eval(`(() => {
    const model = Store.quests(false), st = model.quests.visit.starts[0];
    const check = QuestCore.check(model, { scripts: Store.scripts() });
    if (check.errors) return { issues: check.items.filter((i) => i.level === "error") };
    const plugin = Esp.build(model);
    return { prompt: st.interact, hasBatch: Object.hasOwn(st, "parallelStages"), hasEffect: !!plugin.model.quests.visit.starts[0].fids?.effect,
      issues: Esp.lint(Esp.parse(plugin.bytes)).filter((i) => i.level === "error") };
  })()`);
  ok(converted.prompt && !converted.hasBatch && converted.hasEffect && !converted.issues.length,
    "converting an opted-in event to Interact clears the batch field and exports a valid prompt", converted);
  return [empty, full, events];
}

/** a real AI app: OpenCode, configured as the Connect window says, asked for one read-only tool call */
async function openCode(B) {
  log("A real OpenCode session");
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
  log("  OpenCode said: " + said.slice(-1500).replace(/\n/g, "\n    "));
  const feed = await B.eval("OsvMcpBridge.feed()");
  ok(feed.length > before && feed.some((e) => e.tool === "list_packs"), "its tool call ran in the page", feed.slice(0, 2));
  const st = await B.eval("OsvMcpBridge.status()");
  ok(st.client && /opencode/i.test(String(st.client.name)), "the page names the client", st.client);
  log("  shot " + path.relative(ROOT, await B.shot("20-opencode")));
  fs.rmSync(dir, { recursive: true, force: true });
}

/** a server for one group: the dev server, or the desktop app's (--app, its own state folder) */
function startServer(cfg, port) {
  if (argv.includes("--app")) {
    const state = path.join(mock.OUT, "e2e-state-" + port);
    fs.rmSync(state, { recursive: true, force: true });
    return cp.spawn(mock.appBinary(), ["--serve", "--repo", ROOT, "--state", state, "--port", String(port)], { env: Object.assign({}, process.env, mock.env(cfg)), stdio: ["ignore", "ignore", "pipe"] });
  }
  return cp.spawn(process.platform === "win32" ? "python" : "python3", [path.join(ROOT, "tools", "ui-serve.py"), String(port)],
    { env: Object.assign({}, process.env, mock.env(cfg)), stdio: ["ignore", "ignore", "pipe"] });
}

/** one group of checks: its own server, its own Chrome (so its own storage and its own MCP link), its lines kept */
async function runGroup(g, cfg, stamp, made, allErrors) {
  const port = g.port;
  const server = process.env.OSV_E2E_BASE ? null : startServer(cfg, port);
  let serr = ""; if (server) server.stderr.on("data", (d) => { serr += d; });
  let B = null;
  try {
    await waitFor(async () => (await fetch(base() + "/dev/studio/")).ok, 15000, "the dev server");
    if (g.before) await g.before();
    B = await launchChrome({ gl: g.gl || argv.includes("--gl"), cache: g.name });
    const tg = Date.now();
    await g.run(B, stamp, made);
    g.secs = (Date.now() - tg) / 1000;
  } catch (e) {
    failed++; log("  FAIL " + e.message);
    if (B) { try { log("  shot " + path.relative(ROOT, await B.shot("zz-failure-" + g.name))); } catch (e2) { /* page gone */ } }
    if (B && B.errors.length) log("  page errors: " + B.errors.slice(-5).join("\n    "));
    if (serr.trim()) log(serr.trim().split("\n").slice(-12).join("\n"));
  } finally {
    if (B) { allErrors.push(...B.errors); await B.close(); }
    if (server) server.kill();
  }
}

async function main() {
  const cfg = mock.build();
  if (argv.includes("--app")) {
    const bin = mock.appBinary();
    if (!bin) { log("No app build: cd studio-app/src-tauri && cargo build"); process.exit(1); }
    log("Server: " + path.relative(ROOT, bin));
  }
  const stamp = Date.now().toString(36);
  const made = [], allErrors = [];
  // four groups that share nothing but the mods folder (each mod has its own name), in the order of their lines.
  // Against a server given in OSV_E2E_BASE they run one after the other.
  /** on a fresh browser: the first-launch choice made, and (aiCalls) the server has answered an AI app's calls */
  const asBefore = async (B, aiCalls) => {
    await B.go(base() + "/dev/studio/"); await B.eval(`(Prefs.set({ guide: "ai" }), true)`);
    if (aiCalls) { await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "studio-e2e", version: "1" } }); await tool("list_packs"); }
  };
  const groups = [
    { name: "ai", before: noPage, run: async (B, st, m) => {
      m.push(await aiPath(B, st));
      if (argv.includes("--opencode")) { await B.eval("OsvMcpBridge.panel(true)"); await openCode(B); }
    } },
    { name: "hand", run: async (B, st, m) => { m.push(await handPath(B, st)); } },
    { name: "play", gl: true, run: async (B, st, m) => { await asBefore(B); m.push(...await playAndLayout(B, st)); } },
    // the careless user's AI path needs a server that has answered calls (Connect is done)
    { name: "careless", run: async (B, st, m) => { await asBefore(B, true); m.push(...await carelessPath(B, st)); } },
  ];
  if (opt("--only")) groups.splice(0, groups.length, ...groups.filter((g) => opt("--only").split(",").includes(g.name)));
  groups.forEach((g, i) => { g.port = PORT + i; g.lines = []; g.base = process.env.OSV_E2E_BASE || `http://127.0.0.1:${g.port}`; });
  const t0 = Date.now();
  try {
    const run = (g) => group.run(g, () => runGroup(g, cfg, stamp, made, allErrors));
    if (process.env.OSV_E2E_BASE) { for (const g of groups) await run(g); } else await Promise.all(groups.map(run));
    // the AI group's lines first, as before: MCP with no page open is its first check
    for (const g of groups) for (const l of g.lines) console.log(l);
    const errs = allErrors.filter((e) => !/favicon|anim\/index\.json|Failed to load resource|WebGL context could not be created/i.test(String(e)));
    ok(!errs.length, "no errors in the page", errs.slice(0, 5));
  } finally {
    if (!argv.includes("--keep")) {
      for (const d of made) if (/^out\/studio\/e2e-/.test(d)) fs.rmSync(path.join(ROOT, ...d.split("/")), { recursive: true, force: true });
      for (const d of fs.existsSync(path.join(ROOT, "out", "studio")) ? fs.readdirSync(path.join(ROOT, "out", "studio")) : []) if (/^e2e-/.test(d)) fs.rmSync(path.join(ROOT, "out", "studio", d), { recursive: true, force: true });
      for (const d of fs.existsSync(path.join(ROOT, "out", "studio-mods")) ? fs.readdirSync(path.join(ROOT, "out", "studio-mods")) : []) if (/^E2E /i.test(d)) fs.rmSync(path.join(ROOT, "out", "studio-mods", d), { recursive: true, force: true });
    }
  }
  console.log(`\n${passed} passed, ${failed} failed in ${((Date.now() - t0) / 1000).toFixed(1)} s (${groups.map((g) => g.name + " " + (g.secs ? g.secs.toFixed(1) + " s" : "-")).join(", ")}). Screenshots: ${path.relative(ROOT, SHOTS)}/`);
  process.exit(failed ? 1 : 0);
}
if (require.main === module) main();
module.exports = { launchChrome, mcp, tool };
