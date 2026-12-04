#!/usr/bin/env node
// Script packs <-> plain text with markers (docs/script-text.md), for rewriting or translating with AI.
//   node tools/script-text.js export <pack dir> [--lang ru] [--source en] [--script id,id] [--out file.txt]
//   node tools/script-text.js import <pack dir> <file.txt> [--lang ru] [--file new-scripts.json] [--dry]
// The pack's main language (pack.json "language", default "en") is the story; any other --lang is a translation.
// import merges the text into the pack's JSON files (each script back into the file that holds it; new scripts into
// --file, default the pack's first file), prints a report, and writes nothing with --dry or when there are errors.
"use strict";
const fs = require("fs"), path = require("path");
const ST = require("../view/dev/studio/js/script-text.js");
const TC = require("../view/dev/studio/js/translate-core.js");

const args = process.argv.slice(2);
const opt = {}; const pos = [];
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith("--")) { const k = args[i].slice(2); opt[k] = k === "dry" ? true : args[++i]; } else pos.push(args[i]);
}
const [cmd, dir, file] = pos;
if (!cmd || !dir || !fs.existsSync(dir)) {
  console.error("usage: script-text.js export <pack dir> [--lang xx] [--source en] [--script a,b] [--out f.txt]\n       script-text.js import <pack dir> <f.txt> [--lang xx] [--file x.json] [--dry]");
  process.exit(2);
}
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "pack.json" && f !== "quests.json").sort();
const data = {}, owner = {}, broken = {};
for (const f of files) {
  // a BOM is fine (the game skips it); a file that doesn't parse is reported and never written
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8").replace(/^\uFEFF/, ""));
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("not a JSON object { \"<script id>\": script }");
    data[f] = j;
  } catch (e) { broken[f] = e.message; console.error(`ERROR ${f}: does not load: ${e.message} (left as it is)`); continue; }
  for (const id of Object.keys(data[f])) { if (owner[id]) console.error(`warn  script '${id}' is in ${owner[id]} and ${f}: the later file wins`); owner[id] = f; }
}
const all = Object.assign({}, ...files.map((f) => data[f]));
let meta = {};
try { meta = JSON.parse(fs.readFileSync(path.join(dir, "pack.json"), "utf8").replace(/^\uFEFF/, "")) || {}; } catch (e) { /* no pack.json: English */ }
const main = TC.mainOf(meta);

if (cmd === "export") {
  const lang = opt.lang || main;
  const outdated = lang !== main ? new Set(TC.entries(all, { main, lang, meta }).filter((e) => e.status === "outdated").map((e) => e.key)) : null;
  const txt = ST.toText(all, { lang, main, outdated, source: opt.source, ids: opt.script ? opt.script.split(",") : undefined });
  if (opt.out) { fs.writeFileSync(opt.out, txt); console.error(`wrote ${opt.out}`); } else process.stdout.write(txt);
} else if (cmd === "import") {
  const r = ST.fromText(fs.readFileSync(file, "utf8"), all, { lang: opt.lang, main });
  for (const it of r.report) console.log(`${it.level.padEnd(5)} ${it.where}: ${it.msg}`);
  const errors = r.report.filter((x) => x.level === "error").length;
  const target = opt.file || files.find((f) => !broken[f]) || (broken["scripts.json"] ? "scripts-new.json" : "scripts.json");
  if (broken[target]) { console.log(`ERROR ${target} does not load: fix it first; nothing written`); process.exit(1); }
  const touched = new Set();
  for (const [id, sc] of Object.entries(r.scripts)) {
    const f = owner[id] || target;
    data[f] = data[f] || {};
    data[f][id] = sc; touched.add(f);
  }
  if (errors || opt.dry) { console.log(errors ? `${errors} error(s): nothing written` : `dry run: would write ${[...touched].join(", ")}`); process.exit(errors ? 1 : 0); }
  for (const f of touched) fs.writeFileSync(path.join(dir, f), JSON.stringify(data[f], null, 2) + "\n");
  // a translation: the texts it filled count as translated from today's main text (pack.json "translatedFrom")
  if (r.lang !== main && fs.existsSync(path.join(dir, "pack.json"))) {
    const merged = Object.assign({}, ...files.map((f) => data[f]), ...[...touched].map((f) => data[f]));
    const tf = TC.record(meta, merged, { main, lang: r.lang, confirm: r.translated });
    if (JSON.stringify(tf) !== JSON.stringify(meta.translatedFrom)) { meta.translatedFrom = tf; fs.writeFileSync(path.join(dir, "pack.json"), JSON.stringify(meta, null, 2) + "\n"); touched.add("pack.json"); }
  }
  console.log(`wrote ${[...touched].join(", ")} (language ${r.lang}${r.lang !== main ? ", a translation" : ""})`);
} else { console.error("unknown command " + cmd); process.exit(2); }
