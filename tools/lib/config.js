// Machine-local paths for the OStim VN tools: environment variables first, then the git-ignored `local.config.json` at
// the repo root (copy `local.config.example.json`), then defaults derived from those. The same rules are implemented
// in tools/config.ps1 (PowerShell, dll/build.cmd), tools/ui-serve.py and dll/CMakeLists.txt; keep them in step.
//
//   key               env var               default
//   mo2               OSV_MO2               (none) the MO2 instance folder
//   profile           OSV_PROFILE           (none) the MO2 profile name
//   gameRoot          OSV_GAME_ROOT         (none)
//   mods              MO2_MODS              <mo2>/mods
//   modlist           MO2_MODLIST           <mo2>/profiles/<profile>/modlist.txt
//   ostimScenes       OSTIM_SCENES          <mods>/OStim Standalone/SKSE/Plugins/OStim/scenes
//   skeleton          OSV_SKELETON          <mods>/XP32 Maximum Skeleton Special Extended - XPMSSE/meshes/actors/character/character assets/skeleton.hkx
//   logDir            OSV_LOG_DIR           <Documents>/My Games/Skyrim Special Edition/SKSE
//   installMod        OSV_INSTALL_MOD       "OStim VN" (the mod folder name tools/install.ps1 writes)
//   (build keys: buildDir, commonlib, vcpkgRoot, vcpkgInstalled, magelightInclude, hde64Src, buildOut, vsDevCmd,
//    offline; read by tools/config.ps1 and dll/CMakeLists.txt)
// A missing value is null: the tool skips what needs it.
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");

const ROOT = path.resolve(__dirname, "..", "..");

function readFile() {
  const file = process.env.OSV_CONFIG || path.join(ROOT, "local.config.json");
  if (!fs.existsSync(file)) return {};
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, "")); }
  catch (e) { throw new Error(`${file}: not valid JSON (${e.message})`); }
}

function load() {
  const f = readFile();
  const pick = (env, key) => process.env[env] || (typeof f[key] === "string" && f[key]) || null;
  const c = {
    mo2: pick("OSV_MO2", "mo2"),
    profile: pick("OSV_PROFILE", "profile"),
    gameRoot: pick("OSV_GAME_ROOT", "gameRoot"),
  };
  c.mods = pick("MO2_MODS", "mods") || (c.mo2 && path.join(c.mo2, "mods"));
  c.modlist = pick("MO2_MODLIST", "modlist") || (c.mo2 && c.profile && path.join(c.mo2, "profiles", c.profile, "modlist.txt"));
  c.ostimScenes = pick("OSTIM_SCENES", "ostimScenes") || (c.mods && path.join(c.mods, "OStim Standalone", "SKSE", "Plugins", "OStim", "scenes"));
  c.skeleton = pick("OSV_SKELETON", "skeleton") || (c.mods && path.join(c.mods, "XP32 Maximum Skeleton Special Extended - XPMSSE", "meshes", "actors", "character", "character assets", "skeleton.hkx"));
  c.logDir = pick("OSV_LOG_DIR", "logDir") || path.join(os.homedir(), "Documents", "My Games", "Skyrim Special Edition", "SKSE");
  c.installMod = pick("OSV_INSTALL_MOD", "installMod") || "OStim VN";
  return c;
}

module.exports = { ROOT, load };

if (require.main === module) console.log(JSON.stringify(load(), null, 2));
