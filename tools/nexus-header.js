#!/usr/bin/env node
// The Nexus header banner (1300x372), in the main image's style: the hero picture on the left fading out, OStim's heart,
// then "OStim VN" and the subtitle as live type. Built with photocraft-cli as a layered PSD plus a JPEG.
//   node tools/nexus-header.js --hero <image> [--out out/art/header]      (the heart comes from tools/nexus-art.js)
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const root = path.resolve(__dirname, "..");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const cli = process.env.PHOTOCRAFT_CLI || path.join(process.env.ProgramFiles || "", "ArtCraft", "PhotoCraft", "photocraft-cli.exe");
const hero = arg("--hero");
if (!hero) { console.error("usage: node tools/nexus-header.js --hero <image> [--out <path without extension>]"); process.exit(1); }
const out = path.resolve(arg("--out") || path.join(root, "out", "art", "header"));
const icon = path.join(root, "out", "art", "ostim-icon.png");
fs.mkdirSync(path.dirname(out), { recursive: true });

const W = 1300, H = 372, TEXT = "#f3ecf7", CX = 990;
const HERO_SCALE = 76;   // % of the 608x1000 picture: 462 px wide; it is placed so the face and the quill show
const steps = [
  ["layer.newFillLayer.gradient", { style: "radial", from: "#3b1d55", to: "#08071a" }],
  ["gradient.fill.set", { style: "radial", from: [CX, 186], to: [CX, 700], stops: [[0, "#3b1d55"], [0.5, "#141033"], [1, "#08071a"]] }],
  ["layer.setProps", { name: "Background glow" }],
  ["file.placeEmbedded", { path: path.resolve(hero), scale: HERO_SCALE, center: [231, 300], smartObject: true }],
  ["layer.setProps", { name: "Hero" }],
  ["layer.layerMask.revealAll", {}],
  ["paint.gradient", { from: [330, 186], to: [462, 186], colors: ["#ffffff", "#000000"], target: "mask" }],
  ["file.placeEmbedded", { path: icon, scale: 26, center: [600, 186], smartObject: true }],
  ["layer.setProps", { name: "OStim heart" }],
  ["type.create", { x: CX, y: 205, text: "OStim VN", name: "Title", align: "center", font: "Sitka",
    variations: { opsz: 27, wght: 600 }, size: 120, color: TEXT }],
  ["layer.layerStyle.dropShadow", { color: "#000000", opacity: 85, distance: 3, size: 2, angle: 90 }],
  ["type.create", { x: CX, y: 268, text: "Visual novel dialogue for OStim", name: "Subtitle", align: "center",
    font: "Bahnschrift", variations: { wdth: 87.5, wght: 400 }, size: 36, color: TEXT, tracking: 20 }],
  ["layer.layerStyle.dropShadow", { color: "#000000", opacity: 90, distance: 2, size: 6, angle: 90 }],
];
const args = ["run", "--new", JSON.stringify({ width: W, height: H, background: "#08071a", name: "OStim VN header" })];
for (const [id, p] of steps) args.push("--cmd", id, "--params", JSON.stringify(p));
args.push("--out", out + ".psd");
const r = cp.spawnSync(cli, args, { encoding: "utf8" });
process.stderr.write((r.stderr || "").split("\n").filter((l) => !/flattened|lossy/.test(l)).join("\n"));
if (r.status) { process.stdout.write(r.stdout || ""); process.exit(r.status); }
const c = cp.spawnSync(cli, ["convert", out + ".psd", out + ".jpg", "--quality", "92"], { encoding: "utf8" });
if (c.status) { process.stderr.write(c.stderr || ""); process.exit(c.status); }
console.log("wrote " + out + ".psd and " + out + ".jpg");
