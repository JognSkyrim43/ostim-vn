#!/usr/bin/env node
// The Studio preview for the Nexus page's Studio section: a Studio screenshot without its black bars, under a flat
// black band with "OStim VN Studio" (the same caption style as the captioned screenshots). Built with photocraft-cli:
// a layered PSD at full size (the caption stays editable) and a small JPEG.
//   node tools/nexus-studio-preview.js --shot <1920x1080 Studio screenshot> [--out out/art/studio-preview] [--width 640]
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const root = path.resolve(__dirname, "..");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const cli = process.env.PHOTOCRAFT_CLI || path.join(process.env.ProgramFiles || "", "ArtCraft", "PhotoCraft", "photocraft-cli.exe");
const shot = arg("--shot");
if (!shot) { console.error("usage: node tools/nexus-studio-preview.js --shot <screenshot> [--out <path without extension>] [--width 640]"); process.exit(1); }
const out = path.resolve(arg("--out") || path.join(root, "out", "art", "studio-preview"));
const small = Number(arg("--width") || 640);
fs.mkdirSync(path.dirname(out), { recursive: true });

// the screenshot's Studio area (a 1920x1080 recording: black bars above and below), then a band on top
const TOP = 92, H = 952, BAND = 160, W = 1920;
const steps = [
  ["image.crop", { x: 0, y: TOP, width: W, height: H }],
  ["image.canvasSize", { width: W, height: H + BAND, anchor: "bottom", extensionColor: "black" }],
  ["type.create", { x: W / 2, y: 108, text: "OStim VN Studio", name: "Caption", align: "center", font: "Sitka",
    variations: { opsz: 27, wght: 600 }, size: 80, color: "#f8e4ef" }],
];
const args = ["run", path.resolve(shot)];
for (const [id, p] of steps) args.push("--cmd", id, "--params", JSON.stringify(p));
args.push("--out", out + ".psd");
const r = cp.spawnSync(cli, args, { encoding: "utf8" });
if (r.status) { process.stdout.write(r.stdout || ""); process.stderr.write(r.stderr || ""); process.exit(r.status); }
const s = cp.spawnSync(cli, ["run", out + ".psd", "--cmd", "layer.flattenImage",
  "--cmd", "image.imageSize", "--params", JSON.stringify({ width: small, height: Math.round(small * (H + BAND) / W) }),
  "--out", out + ".jpg"], { encoding: "utf8" });
if (s.status) { process.stdout.write(s.stdout || ""); process.stderr.write(s.stderr || ""); process.exit(s.status); }
// --margin <px>: also a PNG with that much transparent space around it (to sit between paragraphs)
const margin = Number(arg("--margin") || 0);
if (margin) {
  const sh = Math.round(small * (H + BAND) / W);
  const m = cp.spawnSync(cli, ["run", out + ".jpg", "--cmd", "layer.new.layerFromBackground",
    "--cmd", "image.canvasSize", "--params", JSON.stringify({ width: small + 2 * margin, height: sh + 2 * margin, extensionColor: "transparent" }),
    "--out", out + ".png"], { encoding: "utf8" });
  if (m.status) { process.stdout.write(m.stdout || ""); process.stderr.write(m.stderr || ""); process.exit(m.status); }
}
console.log("wrote " + out + ".psd and " + out + ".jpg" + (margin ? " and " + out + ".png" : ""));
