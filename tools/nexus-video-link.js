#!/usr/bin/env node
// A "Showcase" image for the Nexus page that links to the YouTube video: a screenshot, darkened, with a big
// "Showcase" and a play sign on it. Built with photocraft-cli as a layered PSD (the text stays editable) plus a JPEG.
//   node tools/nexus-video-link.js --shot <screenshot> [--out out/art/showcase-link]   -> .psd and .jpg
//   [--title <big text>] [--sub <line under it>]: the same image for another link (the agent guide button)
// On the Nexus page: [url=<youtube url>][img]<uploaded jpg url>[/img][/url]
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const root = path.resolve(__dirname, "..");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const cli = process.env.PHOTOCRAFT_CLI || path.join(process.env.ProgramFiles || "", "ArtCraft", "PhotoCraft", "photocraft-cli.exe");
const shot = arg("--shot");
const title = arg("--title") || "Showcase", sub = arg("--sub") || "\u25B6  Watch on YouTube";   // the big line and the line under it
if (!shot) { console.error("usage: node tools/nexus-video-link.js --shot <screenshot> [--out <path without extension>]"); process.exit(1); }
const out = path.resolve(arg("--out") || path.join(root, "out", "art", "showcase-link"));
fs.mkdirSync(path.dirname(out), { recursive: true });

const W = 1920, H = 1080, TEXT = "#ffffff";
const steps = [
  ["layer.newFillLayer.solidColor", { color: "#000000" }],
  ["layer.setProps", { name: "Darken", opacity: 0.55 }],
  ["type.create", { x: W / 2, y: 560, text: title, name: "Title", align: "center", font: "Sitka",
    variations: { opsz: 27, wght: 600 }, size: title.length > 12 ? 150 : 230, color: TEXT }],
  ["layer.layerStyle.dropShadow", { color: "#000000", opacity: 70, distance: 4, size: 12, angle: 90 }],
  ["type.create", { x: W / 2, y: 720, text: sub, name: "Play", align: "center", font: "Bahnschrift",
    variations: { wdth: 87.5, wght: 500 }, size: 64, color: TEXT }],
  ["layer.layerStyle.dropShadow", { color: "#000000", opacity: 70, distance: 2, size: 8, angle: 90 }],
];
const args = ["run", path.resolve(shot)];
for (const [id, p] of steps) args.push("--cmd", id, "--params", JSON.stringify(p));
args.push("--out", out + ".psd");
const r = cp.spawnSync(cli, args, { encoding: "utf8" });
process.stderr.write(r.stderr || "");
if (r.status) { process.stdout.write(r.stdout || ""); process.exit(r.status); }
const c = cp.spawnSync(cli, ["convert", out + ".psd", out + ".jpg", "--quality", "92"], { encoding: "utf8" });
if (c.status) { process.stderr.write(c.stderr || ""); process.exit(c.status); }
// a small copy for READMEs: 640x360 with a 24 px transparent margin
const s = cp.spawnSync(cli, ["run", out + ".psd", "--cmd", "layer.flattenImage", "--cmd", "layer.new.layerFromBackground",
  "--cmd", "image.imageSize", "--params", JSON.stringify({ width: 640, height: 360 }),
  "--cmd", "image.canvasSize", "--params", JSON.stringify({ width: 688, height: 408, extensionColor: "transparent" }),
  "--out", out + "-small.png"], { encoding: "utf8" });
if (s.status) { process.stdout.write(s.stdout || ""); process.stderr.write(s.stderr || ""); process.exit(s.status); }
console.log("wrote " + out + ".psd, " + out + ".jpg and " + out + "-small.png");
