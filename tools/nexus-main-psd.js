#!/usr/bin/env node
// The Nexus main image (1920x1080) as a layered PhotoCraft/Photoshop document, built with photocraft-cli:
// a dark radial background, the hero image on the left fading out, then "OStim VN" and the subtitle as live type layers
// with layer styles, so it can be edited later in PhotoCraft. Also writes a JPEG of it.
//   node tools/nexus-main-psd.js --hero <image> [--out out/art/main]      -> main.psd, main-psd.jpg
// Needs PhotoCraft (ArtCraft): photocraft-cli.exe in Program Files\ArtCraft\PhotoCraft, or PHOTOCRAFT_CLI.
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const root = path.resolve(__dirname, "..");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const cli = process.env.PHOTOCRAFT_CLI || path.join(process.env.ProgramFiles || "", "ArtCraft", "PhotoCraft", "photocraft-cli.exe");
const hero = arg("--hero");
if (!hero) { console.error("usage: node tools/nexus-main-psd.js --hero <image> [--out <path without extension>]"); process.exit(1); }
const out = path.resolve(arg("--out") || path.join(root, "out", "art", "main"));
fs.mkdirSync(path.dirname(out), { recursive: true });

const TEXT = "#f3ecf7", PINK = "#ef5f86", W = 1920, H = 1080, CX = 1310;
const icon = path.join(root, "out", "art", "ostim-icon.png");   // from tools/nexus-art.js
const steps = [
  ["layer.newFillLayer.gradient", { style: "radial", from: "#3b1d55", to: "#08071a" }],
  ["gradient.fill.set", { style: "radial", from: [1310, 560], to: [1310, 1300], stops: [[0, "#3b1d55"], [0.5, "#141033"], [1, "#08071a"]] }],
  ["layer.setProps", { name: "Background glow" }],
  ["file.placeEmbedded", { path: path.resolve(hero), scale: H / 1000 * 100, center: [1000 * H / 1000 * 0.608 / 2, H / 2], smartObject: true }],
  ["layer.setProps", { name: "Hero" }],
  // the hero fades into the background: a layer mask, white to black over its right edge
  ["layer.layerMask.revealAll", {}],
  ["paint.gradient", { from: [470, 540], to: [660, 540], colors: ["#ffffff", "#000000"], target: "mask" }],
  // a vignette over everything
  ["layer.newFillLayer.gradient", { style: "radial", from: "#000000", to: "#000000" }],
  ["gradient.fill.set", { style: "radial", from: [960, 540], to: [1900, 1080], stops: [[0, "#000000"], [1, "#000000"]], transparency: [[0, 0], [0.6, 0], [1, 70]] }],
  ["layer.setProps", { name: "Vignette" }],
  ["type.create", { x: CX, y: 560, text: "OStim VN", name: "Title", align: "center", font: "Sitka", variations: { opsz: 27, wght: 600 }, size: 190, color: TEXT, tracking: 60 }],
  ["layer.layerStyle.dropShadow", { color: "#000000", opacity: 85, distance: 3, size: 2, angle: 90, add: true }],
  ["type.create", { x: CX, y: 690, text: "Visual novel dialogue for OStim", name: "Subtitle", align: "center",
    font: "Bahnschrift", variations: { wdth: 87.5, wght: 400 }, size: 50, color: TEXT, tracking: 20 }],
  ["layer.layerStyle.dropShadow", { color: "#000000", opacity: 90, distance: 2, size: 8, angle: 90 }],
  ["file.placeEmbedded", { path: icon, scale: 50, center: [CX, 285], smartObject: true }],
  ["layer.setProps", { name: "OStim heart" }],
];
const args = ["run", "--new", JSON.stringify({ width: W, height: H, background: "#08071a", name: "OStim VN main image" })];
for (const [id, p] of steps) args.push("--cmd", id, "--params", JSON.stringify(p));
args.push("--out", out + ".psd");
const r = cp.spawnSync(cli, args, { encoding: "utf8" });
process.stdout.write(r.stdout || ""); process.stderr.write(r.stderr || "");
if (r.status) process.exit(r.status);
const c = cp.spawnSync(cli, ["convert", out + ".psd", out + "-psd.jpg", "--quality", "92"], { encoding: "utf8" });
process.stdout.write(c.stdout || ""); process.stderr.write(c.stderr || "");
console.log("wrote " + out + ".psd and " + out + "-psd.jpg");
