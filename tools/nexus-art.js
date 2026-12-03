#!/usr/bin/env node
// Art for the Nexus page, in OStim's colours (blue to pink on dark navy), rendered from HTML with headless Edge
// (no installs, system fonts only). The main image is tools/nexus-main-psd.js (PhotoCraft).
//   node tools/nexus-art.js --shots <folder of screenshots> [--hero <the main image's picture>] [--ostim-logo <OStim NG's logo as PNG>]
// Writes out/art/:
//   ostim-icon.png             OStim's heart icon cut from its logo (OStim NG: Interface/OStim/logo.dds, as PNG)
//   headers/<section>.png      transparent section titles for the description (900x110 at 2x)
//   captions/<shot>.png        transparent caption for each screenshot (1200x130 at 2x)
//   shots/<shot>.jpg           each screenshot with its caption in a band above it (1920x1260)
//   logo.png                   transparent "OStim VN" wordmark (1400x420 at 2x)
// A screenshot's caption is its file name: "choices-lead-to-different-sequences.jpg" -> "Choices lead to different sequences".
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process"), url = require("url");
const root = path.resolve(__dirname, "..");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const shotsDir = arg("--shots"), hero = arg("--hero");   // --hero: the main image's picture, shown round in the wordmark
const out = path.join(root, "out", "art");
const tmp = path.join(out, "html");
const ostimLogo = path.resolve(arg("--ostim-logo") || path.join(out, "ostim-logo.png"));
for (const d of [out, tmp, path.join(out, "headers"), path.join(out, "captions"), path.join(out, "shots")]) fs.mkdirSync(d, { recursive: true });

const edge = [process.env["ProgramFiles(x86)"] + "\\Microsoft\\Edge\\Application\\msedge.exe",
  process.env.ProgramFiles + "\\Microsoft\\Edge\\Application\\msedge.exe"].find((p) => fs.existsSync(p));
if (!edge) { console.error("Microsoft Edge not found"); process.exit(1); }
const profile = path.join(require("os").tmpdir(), "osv-nexus-art-edge");

// words a file name can't spell (it is all lower case)
const FIX = { ocreatures: "OCreatures", ostim: "OStim", vn: "VN", npc: "NPC", npcs: "NPCs" };
const captionOf = (file) => {
  const words = file.replace(/\.[^.]+$/, "").split(/[-_ ]+/).filter(Boolean).map((w) => FIX[w.toLowerCase()] || w.toLowerCase());
  return words.map((w, i) => (i === 0 && !FIX[w.toLowerCase()] ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
};
const HEADERS = ["Features", "Example stories", "Requirements", "Install", "OStim VN Studio", "Compatibility",
  "AI", "Permissions", "Credits", "Bugs", "Showcase"];

// OStim's logo runs blue -> violet -> pink
const BLUE = "#5c6bc4", PINK = "#ef5f86", TEXT = "#f3ecf7";
const NAVY = "#0c0a22";
const TITLE_FONT = `"Sitka Banner", "Sitka Heading", Georgia, serif`;
const HUD_FONT = `"Bahnschrift SemiCondensed", Bahnschrift, "Segoe UI", "Microsoft YaHei UI", sans-serif`;
const icon = path.join(out, "ostim-icon.png");
const base = `* { box-sizing: border-box; margin: 0; } html, body { background: transparent; overflow: hidden; }
.t { font-family: ${TITLE_FONT}; font-weight: 600; line-height: 1.05; color: ${TEXT}; text-shadow: 0 2px 4px rgba(0,0,0,.6); }
.up { text-transform: uppercase; letter-spacing: .16em; }
.s { font-family: ${HUD_FONT}; color: ${TEXT}; letter-spacing: .06em; text-shadow: 0 1px 0 #000, 0 0 10px rgba(0,0,0,.9); }
.rule { display: flex; align-items: center; gap: 16px; }
.rule i { flex: 1; height: 2px; border-radius: 1px; } .rule i:first-child { background: linear-gradient(90deg, transparent, ${BLUE}); }
.rule i:last-child { background: linear-gradient(90deg, ${PINK}, transparent); }
.rule img { display: block; }`;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const fileUrl = (p) => url.pathToFileURL(p).href;
const heart = (px) => fs.existsSync(icon) ? `<img src="${fileUrl(icon)}" style="width:${px}px;height:${px}px">` : `<span style="width:${px / 3}px"></span>`;

function render(name, html, w, h, png, scale = 1) {
  const f = path.join(tmp, name + ".html");
  fs.writeFileSync(f, `<!doctype html><html><head><meta charset="utf-8"><style>${base}</style></head><body>${html}</body></html>`);
  const r = cp.spawnSync(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", `--user-data-dir=${profile}`,
    "--default-background-color=00000000", `--force-device-scale-factor=${scale}`, `--window-size=${w},${h}`,
    "--virtual-time-budget=3000", `--screenshot=${png}`, fileUrl(f)], { stdio: "pipe" });
  if (!fs.existsSync(png)) { console.error("failed: " + png + "\n" + r.stderr); process.exitCode = 1; return; }
  console.log("wrote " + path.relative(root, png));
}
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// OStim's heart icon: the circle at the top of its 384x384 logo (the "OSTIM NG" letters below are left out)
if (fs.existsSync(ostimLogo)) {
  render("ostim-icon", `<div style="width:256px;height:256px;overflow:hidden;position:relative">
    <img src="${fileUrl(ostimLogo)}" style="position:absolute;left:-63px;top:-4px;width:384px;height:384px"></div>`, 256, 256, icon, 2);
} else console.log("no OStim logo at " + ostimLogo + ": the rules get no heart (convert OStim NG's Interface/OStim/logo.dds to PNG)");

// section headers: title between two rules, each with the heart
for (const hd of HEADERS) {
  render("h-" + slug(hd), `<div style="width:900px;height:110px;display:flex;align-items:center;padding:0 30px">
    <div class="t" style="font-size:46px">${esc(hd)}</div></div>`,
    900, 110, path.join(out, "headers", slug(hd) + ".png"), 2);
}

// the wordmark
// the meme round, with OStim's heart on its lower right edge
const round = (px) => !hero ? heart(px) : `<div style="position:relative;width:${px}px;height:${px}px">
  <img src="${fileUrl(path.resolve(hero))}" style="width:${px}px;height:${px}px;border-radius:50%;object-fit:cover;object-position:62% 32%;display:block">
  <div style="position:absolute;right:${-px * .06}px;bottom:${-px * .06}px;border-radius:50%;background:${NAVY};padding:${px * .02}px">${heart(px * .36)}</div></div>`;
const wordmark = (size) => `<div style="display:flex;align-items:center;gap:${size * .3}px">${round(size * 1.6)}<div>
  <div class="t" style="font-size:${size}px">OStim VN</div>
  <div class="s" style="font-size:${size * .24}px;margin-top:${size * .08}px">Visual novel dialogue for OStim</div></div></div>`;
render("logo", `<div style="width:1400px;height:420px;display:flex;align-items:center;justify-content:center">${wordmark(150)}</div>`,
  1400, 420, path.join(out, "logo.png"), 2);

// the "Create your own story" button (links to docs/make-a-mod-with-an-agent.md): 360x64, transparent corners
render("button-create-story", `<div style="width:360px;height:64px;display:flex;align-items:center;justify-content:center;
  background:${NAVY};border:2px solid #f3ecf7;border-radius:10px">
  <div class="t" style="font-size:28px;text-shadow:none">Create your own story</div></div>`,
  360, 64, path.join(out, "create-story-button.png"), 1);

// captions and captioned screenshots
if (shotsDir) {
  for (const f of fs.readdirSync(shotsDir).filter((f) => /\.(jpe?g|png)$/i.test(f))) {
    const key = slug(f.replace(/\.[^.]+$/, "")), title = captionOf(f);
    const cap = (w, size) => `<div style="width:${w}px;display:flex;flex-direction:column;align-items:center">
      <div class="t" style="font-size:${size}px;color:#f8e4ef">${esc(title)}</div></div>`;
    render("c-" + key, `<div style="width:1200px;height:130px;display:flex;align-items:center;justify-content:center">${cap(1200, 58)}</div>`,
      1200, 130, path.join(out, "captions", key + ".png"), 2);
    // the screenshot under a navy band that runs into its black letterbox, the caption alone; the corner FPS counter is covered
    const png = path.join(tmp, key + ".png");
    render("s-" + key, `<div style="width:1920px;height:1260px;background:#000;position:relative">
      <div style="height:180px;display:flex;align-items:center;justify-content:center">${cap(1920, 84)}</div>
      <img src="${fileUrl(path.resolve(shotsDir, f))}" style="display:block;width:1920px;height:1080px">
      <div style="position:absolute;left:0;top:180px;width:60px;height:16px;background:#000"></div></div>`, 1920, 1260, png);
    jpg(png, path.join(out, "shots", key + ".jpg"));
  }
}

// PNG -> JPEG (quality 92) with .NET's System.Drawing, so no image tools are needed
function jpg(src, dst) {
  if (!fs.existsSync(src)) return;
  const ps = `Add-Type -AssemblyName System.Drawing; $i=[Drawing.Image]::FromFile('${src}');
    $c=[Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'}; $p=New-Object Drawing.Imaging.EncoderParameters 1;
    $p.Param[0]=New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality, [long]92); $i.Save('${dst}', $c, $p); $i.Dispose()`;
  cp.spawnSync("powershell", ["-NoProfile", "-Command", ps], { stdio: "inherit" });
  console.log("wrote " + path.relative(root, dst));
}
