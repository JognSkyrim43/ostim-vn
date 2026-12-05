#!/usr/bin/env node
"use strict";

const { randomUUID } = require("node:crypto");
const { appendFileSync, readdirSync, readFileSync } = require("node:fs");

const apiBase = "https://api.nexusmods.com/v3";
const files = [
  { key: "player", stem: "OStimVN", category: "main", variable: "NEXUS_PLAYER_FILE_ID" },
  { key: "studio", stem: "OStimVN-Studio", category: "miscellaneous", variable: "NEXUS_STUDIO_FILE_ID" },
  { key: "jenassa", stem: "OStimVN-Jenassa", category: "optional", variable: "NEXUS_JENASSA_FILE_ID" },
];

function releaseNotes(version) {
  const lines = readFileSync("CHANGELOG.md", "utf8").split(/\r?\n/);
  const headings = lines.map((line) => line.match(/^## (?:\[v?([^\]]+)\]|v?([^\s]+))(?=\s|$)/));
  const start = headings.findIndex((heading) => (heading?.[1] ?? heading?.[2]) === version);
  const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
  const notes = start < 0 ? "" : lines.slice(start + 1, end < 0 ? lines.length : end).join("\n").trim();
  if (!notes || Array.from(notes).length > 65535) {
    throw new Error("CHANGELOG.md needs a nonempty section for VERSION, up to 65535 characters");
  }
  return notes;
}

function plan(gamePath, archives, version, description) {
  console.log("Nexus dry run. No requests will be sent.");
  console.log("GET", apiBase + gamePath, "(resolve the v3 mod ID from data.id)");
  console.log("GET", apiBase + "/mods/{mod-id}/files", "(check file group IDs)");
  for (const file of archives) {
    const versions = apiBase + "/mod-files/" + file.id + "/versions";
    console.log("\n" + file.path, version, "(" + file.category + ")");
    console.log("  GET", versions, "(skip if this version already exists)");
    console.log("  POST", apiBase + "/uploads/multipart");
    console.log("  PUT each presigned part URL, then POST the presigned completion URL");
    console.log("  POST", apiBase + "/uploads/{upload-id}/finalise");
    console.log("  GET", apiBase + "/uploads/{upload-id}", "(wait for available)");
    console.log("  POST", versions, "(archive the previous version)");
    console.log("  Description:", JSON.stringify(description));
  }
  console.log("\nPOST", apiBase + "/mods/{mod-id}/changelogs", "(full CHANGELOG.md section after the player upload)");
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const variables = ["NEXUS_GAME_DOMAIN", "NEXUS_MOD_ID", ...files.map((file) => file.variable)];
  const config = Object.fromEntries(variables.map((name) => [name, process.env[name]?.trim()]));
  const apiKey = dryRun ? "" : process.env.NEXUS_API_KEY?.trim();
  const missing = variables.filter((name) => !config[name]);
  if (!dryRun && !apiKey) missing.push("NEXUS_API_KEY");
  if (missing.length) {
    console.log("::notice::Nexus upload skipped. Missing configuration: " + missing.join(", "));
    if (!dryRun) return;
  }

  const domain = config.NEXUS_GAME_DOMAIN || "{game-domain}";
  const modNumber = config.NEXUS_MOD_ID || "{site-mod-id}";
  if (config.NEXUS_GAME_DOMAIN && !/^[a-z0-9-]+$/.test(domain)) {
    throw new Error("NEXUS_GAME_DOMAIN must be a Nexus game domain");
  }
  for (const name of variables.slice(1)) {
    if (config[name] && !/^[1-9]\d*$/.test(config[name])) {
      throw new Error(name + " must be a positive Nexus ID");
    }
  }
  const gamePath = "/games/" + domain + "/mods/" + modNumber;

  const version = readFileSync("VERSION", "utf8").trim();
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version) || version.length > 50) {
    throw new Error("VERSION must contain a release version of up to 50 characters");
  }
  const changelog = releaseNotes(version);
  const descriptionChars = Array.from(changelog.replace(/\s+/g, " "));
  const description = descriptionChars.length > 255
    ? descriptionChars.slice(0, 252).join("").replace(/\s+\S*$/, "") + "..."
    : descriptionChars.join("");
  const filenames = readdirSync("release", { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  const archives = files.map((file) => {
    const stem = file.stem + "-" + version;
    const matches = filenames.filter((name) => name === stem + ".7z" || name === stem + ".zip");
    if (matches.length !== 1) throw new Error("Expected one .7z or .zip archive for " + stem);
    return { ...file, id: config[file.variable] || "{" + file.variable + "}", path: "release/" + matches[0] };
  });

  if (dryRun) {
    plan(gamePath, archives, version, description);
    return;
  }

  const outputFile = process.env.GITHUB_OUTPUT;
  if (!outputFile) throw new Error("Run Nexus publishing through the release workflow or use --dry-run");
  if (new Set(archives.map((file) => file.id)).size !== archives.length) {
    throw new Error("Configure a distinct Nexus file group for each archive");
  }
  // The upstream action logs request options in debug mode. Register the key with the runner before it starts.
  console.log("::add-mask::%s", apiKey.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A"));
  const get = async (endpoint) => {
    const response = await fetch(apiBase + endpoint, {
      headers: { apikey: apiKey, "User-Agent": "OStimVN release workflow" },
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error("Nexus GET " + endpoint + " returned HTTP " + response.status);
    return (await response.json()).data;
  };

  const { id: modId } = await get(gamePath);
  if (!/^[1-9]\d*$/.test(modId ?? "")) throw new Error("Nexus did not return a v3 mod ID");
  const { mod_files: groups } = await get("/mods/" + modId + "/files");
  for (const file of archives) {
    if (!groups.some((group) => group.id === file.id)) {
      throw new Error(file.variable + " does not identify a file group on the configured Nexus mod");
    }
  }

  const outputs = ["mod_id=" + modId, "description=" + description];
  for (const file of archives) {
    const { versions } = await get("/mod-files/" + file.id + "/versions");
    if (versions.some((entry) => entry.version === version)) {
      console.log("::notice::Nexus already has " + file.stem + " " + version + "; skipping this archive.");
    } else {
      outputs.push(file.key + "_archive=" + file.path);
    }
  }
  const delimiter = randomUUID();
  outputs.push("changelog<<" + delimiter, changelog, delimiter);
  appendFileSync(outputFile, outputs.join("\n") + "\n", "utf8");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
