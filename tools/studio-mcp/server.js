#!/usr/bin/env node
// osv-studio: an MCP server (stdio, JSON-RPC 2.0, one message per line) for writing OStim VN stories.
// No npm dependencies. docs/mcp.md: how to register it, the tools, a worked session.
//   node tools/studio-mcp/server.js
// Env (optional): MO2_MODS, MO2_MODLIST, OSTIM_SCENES, OSV_ANIM (as tools/ui-serve.py), OSV_SERVE_URL (default
// http://127.0.0.1:8777), OSV_GAME_URL (default http://127.0.0.1:8790). Logs go to stderr; stdout is the protocol only.
"use strict";
const fs = require("fs"), path = require("path");
const D = require("./data.js");
const { TOOLS } = require("./tools.js");
const { guideText } = require("./guide.js");

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INFO = { name: "osv-studio", title: "OStim VN Studio", version: "1.0.0" };
const INSTRUCTIONS = "Write OStim VN stories (visual-novel dialogue over OStim scenes). Start with the guide tool. " +
  "Build a story with new_story, add_beat, set_choice and add_line (never hand-write the whole JSON), find scenes with find_scenes, and finish with check. " +
  "Every error says how to fix it.";

const log = (...a) => process.stderr.write("[osv-studio] " + a.join(" ") + "\n");
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");

const RESOURCES = [
  { uri: "osv://guide", name: "guide", title: "Writing guide", description: "the steps, the rules, a worked session and an example story", mimeType: "text/markdown" },
  { uri: "osv://schema", name: "script-schema", title: "Script pack JSON schema", description: "docs/script.schema.json", mimeType: "application/schema+json" },
  { uri: "osv://example", name: "example", title: "Example story", description: "a finished story as JSON", mimeType: "text/markdown" },
];
function readResource(uri) {
  if (uri === "osv://guide") return guideText("all");
  if (uri === "osv://example") return guideText("example");
  if (uri === "osv://schema") return fs.readFileSync(path.join(D.ROOT, "docs", "script.schema.json"), "utf8");
  return null;
}
const PROMPTS = [{ name: "write-story", title: "Write a story", description: "Write a new OStim VN story with the tools, step by step",
  arguments: [{ name: "idea", description: "what happens, in a sentence or two", required: true }, { name: "characters", description: 'who is in it, e.g. "the player and Lydia"', required: false }, { name: "pack", description: "the pack to write into", required: false }] }];
function getPrompt(name, args) {
  if (name !== "write-story") return null;
  const t = `Write an OStim VN story: ${args.idea || "(no idea given)"}. Characters: ${args.characters || "the player and any partner"}. Pack: ${args.pack || "my-stories"}.\n` +
    "1. Call guide. 2. list_characters for named characters. 3. find_scenes for scenes that fit the pairing. 4. new_story, then add_beat / set_choice / add_line. 5. check, and fix every error. 6. would_play for the actors.\n" +
    "Keep lines short.";
  return { description: "Write a story", messages: [{ role: "user", content: { type: "text", text: t } }] };
}

function errorText(e) {
  if (e instanceof D.UserError) return `ERROR: ${e.message}` + (e.fix ? `\nFIX: ${e.fix}` : "") + (e.example ? `\nEXAMPLE: ${JSON.stringify(e.example)}` : "");
  return `ERROR: the server hit a bug: ${e && e.message}\n(${String(e && e.stack || "").split("\n").slice(1, 3).join(" ").trim()})\nFIX: try the call again with simpler arguments, or tell the user.`;
}

/** a quick check of the arguments against a tool's schema: unknown names, wrong basic types */
function argErrors(t, args) {
  const props = t.inputSchema.properties, out = [];
  for (const k of Object.keys(args)) if (!props[k]) out.push(`unknown argument '${k}' (arguments: ${Object.keys(props).join(", ") || "none"})`);
  for (const k of t.inputSchema.required) if (args[k] === undefined || args[k] === null || args[k] === "") out.push(`'${k}' is missing`);
  for (const [k, v] of Object.entries(args)) {
    const p = props[k]; if (!p || !p.type || v == null) continue;
    const ok = p.type === "integer" ? Number.isInteger(v) : p.type === "number" ? typeof v === "number" : p.type === "array" ? Array.isArray(v) : p.type === "object" ? typeof v === "object" && !Array.isArray(v) : typeof v === p.type;
    if (!ok) out.push(`'${k}' must be ${p.type === "array" ? "a list" : p.type === "object" ? "an object" : "a " + p.type}, not ${JSON.stringify(v).slice(0, 40)}`);
  }
  return out;
}

async function callTool(name, args) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) return { content: [{ type: "text", text: `ERROR: no tool '${name}'.\nFIX: use one of: ${TOOLS.map((x) => x.name).join(", ")}` }], isError: true };
  args = args && typeof args === "object" ? args : {};
  // a JSON object sent as a string (weak models do this): take it
  for (const [k, v] of Object.entries(args)) {
    const p = t.inputSchema.properties[k];
    if (p && (p.type === "object" || p.type === "array") && typeof v === "string" && /^\s*[[{]/.test(v)) { try { args[k] = JSON.parse(v); } catch (e) { /* reported below */ } }
  }
  const bad = argErrors(t, args);
  if (bad.length) {
    const m = /Example: (\{.*\})/.exec(t.description);
    return { content: [{ type: "text", text: `ERROR: ${bad.join("; ")}\nFIX: call ${name} with the arguments its schema lists.` + (m ? `\nEXAMPLE: ${m[1]}` : "") }], isError: true };
  }
  try {
    const r = await t.handler(args);
    return { content: [{ type: "text", text: r.text }] };
  } catch (e) {
    if (!(e instanceof D.UserError)) log("tool", name, "failed:", e && e.stack);
    return { content: [{ type: "text", text: errorText(e) }], isError: true };
  }
}

async function handle(msg) {
  const { id, method, params } = msg;
  const reply = (result) => id !== undefined && send({ jsonrpc: "2.0", id, result });
  const fail = (code, message) => id !== undefined && send({ jsonrpc: "2.0", id, error: { code, message } });
  if (msg.jsonrpc !== "2.0" || typeof method !== "string") { if (id !== undefined && method === undefined) return; return fail(-32600, "invalid request"); }
  switch (method) {
    case "initialize": {
      const want = params && params.protocolVersion;
      return reply({ protocolVersion: VERSIONS.includes(want) ? want : VERSIONS[0], capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } }, serverInfo: INFO, instructions: INSTRUCTIONS });
    }
    case "notifications/initialized": case "notifications/cancelled": return;
    case "ping": return reply({});
    case "tools/list": return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": return reply(await callTool(params && params.name, params && params.arguments));
    case "resources/list": return reply({ resources: RESOURCES });
    case "resources/templates/list": return reply({ resourceTemplates: [] });
    case "resources/read": {
      const text = readResource(params && params.uri);
      if (text == null) return fail(-32002, `no resource ${params && params.uri}; resources: ${RESOURCES.map((r) => r.uri).join(", ")}`);
      return reply({ contents: [{ uri: params.uri, mimeType: RESOURCES.find((r) => r.uri === params.uri).mimeType, text }] });
    }
    case "prompts/list": return reply({ prompts: PROMPTS });
    case "prompts/get": { const p = getPrompt(params && params.name, (params && params.arguments) || {}); return p ? reply(p) : fail(-32602, "no prompt " + (params && params.name)); }
    default: if (method.startsWith("notifications/")) return; return fail(-32601, `method not found: ${method}`);
  }
}

module.exports = { callTool, readResource, TOOLS, INSTRUCTIONS };

// run as the MCP server only when started directly (tools/osv-studio.js requires this file for callTool)
if (require.main === module) {
  let buf = "", queue = Promise.resolve();
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const raw = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!raw) continue;
      let msg;
      try { msg = JSON.parse(raw); } catch (e) { send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error: " + e.message } }); continue; }
      // one at a time, in order (edits read and write pack files)
      queue = queue.then(() => (Array.isArray(msg) ? Promise.all(msg.map(handle)) : handle(msg))).catch((e) => log("failed:", e && e.stack));
    }
  });
  process.stdin.on("end", () => queue.then(() => process.exit(0)));
  log(`ready (repo ${D.ROOT})`);
}
