#!/usr/bin/env node
// Privacy check: finds personal or machine-local data before anything is published.
//
//   node tools/privacy-check.js                 tracked files (text and binaries) + git history
//   node tools/privacy-check.js --dir <folder>  also a built release folder (e.g. the staged mod)
//   node tools/privacy-check.js --no-history    skip the git history
//   node tools/privacy-check.js --no-tracked --dir <folder>   only the folder (tools/release.ps1)
//   node tools/privacy-check.js --vendor <folder>  inside a --dir: third-party files shipped unchanged; only the
//                                               personal strings are looked for there
//   node tools/privacy-check.js --local <file>  read the personal strings from <file> instead of .privacy.local
//                                               (to check an export that has no .privacy.local of its own)
//
// What it looks for:
//   - the strings in `.privacy.local` (one per line, # comments; git-ignored, so the list itself is never published):
//     your names, handles, e-mail addresses, Windows account, real folders
//   - generic patterns: a Windows user folder (C:\Users\<name>), any other absolute drive path, e-mail addresses
//     (GitHub noreply and example.com addresses are fine)
// Binaries (.dll, .pdb, .pex, .esp, ...) are searched as bytes, in ASCII and UTF-16LE: compilers write the build folder
// into .pex and .pdb files. Exit code 1 when anything is found.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const dirs = [];
// --vendor <folder>: third-party files shipped unchanged (the Studio's embeddable Python): their build paths and
// maintainer addresses are not ours, so only the personal strings are looked for there
const vendor = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--dir" && args[i + 1]) dirs.push(path.resolve(args[++i]));
  else if (args[i] === "--vendor" && args[i + 1]) vendor.push(path.resolve(args[++i]));
}
const isVendor = (abs) => vendor.some((v) => abs === v || abs.startsWith(v + path.sep));
const tracked = !args.includes("--no-tracked");
const history = tracked && !args.includes("--no-history");
const li = args.indexOf("--local");

const localFile = li >= 0 && args[li + 1] ? path.resolve(args[li + 1]) : path.join(root, ".privacy.local");
const personal = fs.existsSync(localFile)
  ? fs.readFileSync(localFile, "utf8").split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith("#"))
  : [];
if (!personal.length) console.warn("note: .privacy.local is missing or empty: only the generic patterns are checked");

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rules = [
  ...personal.map((s) => ({ name: "personal string", re: new RegExp(esc(s), "gi") })),
  { name: "Windows user folder", re: /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'<>]+/gi },
  { name: "absolute drive path", re: /(?<![A-Za-z0-9])[A-Za-z]:[\\/]{1,2}(?!Users[\\/])[A-Za-z0-9_][^\s"'<>|*?]*/g },
  { name: "e-mail address", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
];
// matches that are fine: noreply / example addresses, generic placeholders
const allowed = (m) => /@users\.noreply\.github\.com$|@example\.(com|org)$|@anthropic\.com$/i.test(m) || /^[A-Za-z]:[\\/]+(path|your|<)/i.test(m);

const BIN = /\.(dll|pdb|pex|esp|esm|esl|exe|lib|obj|bsa|png|jpg|jpeg|dds|webp|hkx|7z|zip|ico|ttf|woff2?)$/i;
let hits = 0;
const report = (where, rule, text) => {
  hits++;
  console.log(`${where}  [${rule}]  ${text.length > 120 ? text.slice(0, 120) + "..." : text}`);
};

function scanText(label, text) {
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const r of rules) {
      r.re.lastIndex = 0;
      let m;
      while ((m = r.re.exec(line))) if (!allowed(m[0])) report(`${label}:${i + 1}`, r.name, m[0]);
    }
  });
}

// the personal strings anywhere in the bytes, one-byte or UTF-16LE (a .pex header holds the compiling user's name)
function scanPersonal(label, buf) {
  const low = buf.toString("latin1").toLowerCase();
  for (const s of personal) {
    const a = s.toLowerCase(), w = a.split("").join("\x00");
    if (low.includes(a) || low.includes(w)) report(`${label} (binary)`, "personal string", s);
  }
}

function scanBinary(label, buf) {
  scanPersonal(label, buf);
  // images: compressed pixels make random byte runs that look like drive paths; only their text metadata can hold real data
  if (/\.(png|jpe?g|webp|dds)$/i.test(label)) {
    if (buf.readUInt32BE(0) === 0x89504e47) {
      for (let p = 8; p + 8 <= buf.length; ) {
        const len = buf.readUInt32BE(p), type = buf.toString("latin1", p + 4, p + 8);
        if (/^(tEXt|iTXt|zTXt|eXIf)$/.test(type)) scanText(`${label} (${type})`, buf.toString("latin1", p + 8, p + 8 + len).replace(/\x00/g, " "));
        if (type === "IEND") break;
        p += 12 + len;
      }
    }
    return;
  }
  // the printable runs of the file, in one-byte and in UTF-16LE text
  const runs = [];
  const ascii = buf.toString("latin1").match(/[\x20-\x7e]{6,}/g) || [];
  runs.push(...ascii);
  const wide = buf.toString("latin1").match(/(?:[\x20-\x7e]\x00){6,}/g) || [];
  runs.push(...wide.map((s) => s.replace(/\x00/g, "")));
  for (const run of runs)
    for (const r of rules) {
      r.re.lastIndex = 0;
      let m;
      while ((m = r.re.exec(run))) if (!allowed(m[0])) report(`${label} (binary)`, r.name, m[0]);
    }
}

function scanFile(abs, label) {
  let buf;
  try { buf = fs.readFileSync(abs); } catch { return; }
  if (isVendor(abs)) return scanPersonal(label, buf);
  if (BIN.test(abs) || buf.includes(0)) scanBinary(label, buf);
  else scanText(label, buf.toString("utf8"));
}

// 1. tracked files
if (tracked) {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root }).toString("utf8").split("\0").filter(Boolean);
  for (const f of files) scanFile(path.join(root, f), f);
}

// 2. a release folder
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
for (const d of dirs) for (const f of walk(d)) scanFile(f, path.relative(process.cwd(), f));

// 3. git history: authors, committers and messages
if (history) {
  const log = execFileSync("git", ["log", "--all", "--format=%H%x09%an <%ae>%x09%cn <%ce>%x09%B%x1e"], { cwd: root, maxBuffer: 1 << 28 }).toString("utf8");
  for (const entry of log.split("\x1e")) {
    const [hash, author, committer, ...msg] = entry.trim().split("\t");
    if (!hash) continue;
    scanText(`commit ${hash.slice(0, 7)} author`, author || "");
    scanText(`commit ${hash.slice(0, 7)} committer`, committer || "");
    scanText(`commit ${hash.slice(0, 7)} message`, msg.join("\t"));
  }
}

console.log(hits ? `\n${hits} finding(s): fix them, or publish from a scrubbed export` : "privacy check: clean");
process.exit(hits ? 1 : 0);
