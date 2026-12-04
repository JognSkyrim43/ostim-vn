#!/usr/bin/env node
// Writes the scene notes the Studio and its MCP tools bundle (view/dev/studio/data/): the scene descriptions, intents
// and positions of OStimNet by tetherball88 (https://github.com/tetherball88/OStimNet, used with the author's
// permission) and the action aliases and tags of OStim NG's action files. Read when no OStimNet is installed; an
// installed OStimNet (and the player's own descriptions in MO2's overwrite folder) wins (view/dev/studio/js/scene-desc.js).
//   node tools/ostimnet-data.js [<OStimNet folder: SKSE/Plugins/OStimNet>] [--actions <OStim's actions folder>]
// Without arguments: the enabled mods of the MO2 profile in local.config.json.
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const CONFIG = require("./lib/config.js").load();
const OUT = path.join(ROOT, "view", "dev", "studio", "data");

const parse = (f) => JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, ""));
function childCI(d, name) {
  try { for (const c of fs.readdirSync(d)) if (c.toLowerCase() === name.toLowerCase()) return path.join(d, c); } catch (e) { /* none */ }
  return null;
}
function sub(d, parts) { for (const p of parts) d = d && childCI(d, p); return d; }
function enabledMods() {
  try { return fs.readFileSync(CONFIG.modlist, "utf8").split(/\r?\n/).filter((l) => l.startsWith("+")).map((l) => l.slice(1).trim()); } catch (e) { return []; }
}
function findInMods(parts) {
  for (const m of enabledMods()) { const d = sub(path.join(CONFIG.mods || "", m), parts); if (d) return d; }
  return null;
}

const args = process.argv.slice(2);
const ai = args.indexOf("--actions");
const actionsDir = ai >= 0 ? args.splice(ai, 2)[1] : (CONFIG.ostimScenes ? path.join(path.dirname(CONFIG.ostimScenes), "actions") : findInMods(["SKSE", "Plugins", "OStim", "actions"]));
const netDir = args[0] || findInMods(["SKSE", "Plugins", "OStimNet"]);
if (!netDir || !fs.existsSync(netDir)) { console.error("no OStimNet folder: give SKSE/Plugins/OStimNet of an OStimNet install or clone"); process.exit(1); }

// descriptions: every file of animationsDescriptions, in name order (a later file wins an id, as OStimNet reads them)
const descriptions = {};
const dd = sub(netDir, ["animationsDescriptions"]);
let files = 0;
for (const f of (dd ? fs.readdirSync(dd) : []).filter((x) => x.toLowerCase().endsWith(".json")).sort()) {
  const j = parse(path.join(dd, f));
  files++;
  for (const [id, t] of Object.entries(j)) if (typeof t === "string" && t.trim()) {
    for (const k of Object.keys(descriptions)) if (k !== id && k.toLowerCase() === id.toLowerCase()) delete descriptions[k];
    descriptions[id] = t.trim();
  }
}
// intents and positions (OStimNetMetaData.json): only entries that say something
const meta = {};
const mf = childCI(netDir, "OStimNetMetaData.json");
for (const [id, m] of Object.entries(mf ? parse(mf) : {})) {
  const intent = typeof m.intent === "string" ? m.intent.trim().toLowerCase() : "";
  const pos = Array.isArray(m.positions) ? m.positions.filter((p) => typeof p === "string" && p).map((p) => p.toLowerCase()) : [];
  if (intent || pos.length) meta[id.toLowerCase()] = [intent, pos];
}
fs.mkdirSync(OUT, { recursive: true });
const sorted = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => (a[0].toLowerCase() < b[0].toLowerCase() ? -1 : 1)));
const note = {
  about: "Scene descriptions, intents and positions from OStimNet by tetherball88 (https://github.com/tetherball88/OStimNet), used with the author's permission. Not covered by OStim VN's licence. Made by tools/ostimnet-data.js.",
  descriptions: sorted(descriptions), meta: sorted(meta),
};
fs.writeFileSync(path.join(OUT, "ostimnet-scenes.json"), JSON.stringify(note) + "\n");
console.log(`ostimnet-scenes.json: ${Object.keys(descriptions).length} descriptions from ${files} files, ${Object.keys(meta).length} intents/positions`);

// OStim NG's actions: aliases, tags, whether the actor uses a hand (the description builder's action table)
if (actionsDir && fs.existsSync(actionsDir)) {
  const actions = {};
  for (const f of fs.readdirSync(actionsDir).filter((x) => x.toLowerCase().endsWith(".json")).sort()) {
    let j; try { j = parse(path.join(actionsDir, f)); } catch (e) { continue; }
    const strs = (l) => (Array.isArray(l) ? l.filter((x) => typeof x === "string").map((x) => x.toLowerCase()) : []);
    const req = strs(j.actor && j.actor.requirements);
    actions[f.slice(0, -5).toLowerCase()] = [strs(j.aliases), strs(j.tags), req.includes("hand") ? 1 : 0];
  }
  fs.writeFileSync(path.join(OUT, "ostim-actions.json"), JSON.stringify({ about: "OStim NG's action types: [aliases, tags, actor uses a hand]. Made by tools/ostimnet-data.js from OStim's actions folder.", actions }) + "\n");
  console.log(`ostim-actions.json: ${Object.keys(actions).length} actions`);
} else console.log("no OStim actions folder: ostim-actions.json not written");
