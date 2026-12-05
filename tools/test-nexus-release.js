"use strict";

const assert = require("node:assert/strict");
const { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const { main } = require("./nexus-release");

test("a tagged dry run reads all file groups and only plans selected missing versions", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "osv-nexus-"));
  const cwd = process.cwd();
  const env = process.env;
  t.after(() => {
    process.chdir(cwd);
    process.env = env;
    rmSync(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  process.env = {
    NEXUS_RELEASE_TAG: "v0.10.1",
    NEXUS_DRY_RUN: "true",
    NEXUS_UPLOAD_JENASSA: "false",
    NEXUS_GAME_DOMAIN: "skyrimspecialedition",
    NEXUS_MOD_ID: "201738",
    NEXUS_PLAYER_FILE_ID: "11",
    NEXUS_STUDIO_FILE_ID: "12",
    NEXUS_JENASSA_FILE_ID: "13",
    NEXUS_API_KEY: "fixture-key",
    GITHUB_OUTPUT: join(dir, "output"),
  };
  mkdirSync("release");
  writeFileSync("VERSION", "0.11.0\n");
  writeFileSync("CHANGELOG.md", "## 0.10.1\nWorking tree notes.\n");
  writeFileSync("release/CHANGELOG.md", "## 0.11.0\nOther notes.\n\n## 0.10.1\nTagged notes.\n");
  writeFileSync("release/OStimVN-0.10.1.7z", "");
  writeFileSync("release/OStimVN-Studio-0.10.1.zip", "");

  const current = { version: "0.10.0", category: "main", uploaded_at: "2025-01-01T00:00:00Z" };
  const archived = { version: "0.10.1", category: "archived", uploaded_at: "2025-01-02T00:00:00Z" };
  const responses = new Map([
    ["/games/skyrimspecialedition/mods/201738", { id: "99" }],
    ["/mods/99/files", { mod_files: [{ id: "11" }, { id: "12" }, { id: "13" }] }],
    ["/mod-files/11/versions", { versions: [archived, current] }],
    ["/mod-files/12/versions", { versions: [current] }],
    ["/mod-files/13/versions", { versions: [] }],
  ]);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new URL(url).origin, "https://api.nexusmods.com");
    assert.equal(options.method, "GET");
    assert.equal(options.headers.apikey, "fixture-key");
    const path = new URL(url).pathname.slice("/v3".length);
    assert.ok(responses.has(path), path);
    calls.push(path);
    return Response.json({ data: responses.get(path) });
  });
  const logger = t.mock.method(console, "log", () => {});

  await main();

  assert.deepEqual(calls, Array.from(responses.keys()));
  const log = logger.mock.calls.map(({ arguments: args }) => args.join(" ")).join("\n");
  assert.match(log, /OStimVN \(group 11\) current: "0\.10\.0".*0\.10\.1: already exists/);
  assert.match(log, /OStimVN-Jenassa \(group 13\) current: "none".*0\.10\.1: missing/);
  assert.match(log, /Would upload release\/OStimVN-Studio-0\.10\.1\.zip/);
  assert.match(log, /POST https:\/\/api\.nexusmods\.com\/v3\/mod-files\/12\/versions/);
  assert.match(log, /Tagged notes/);
  assert.doesNotMatch(log, /Would upload release\/OStimVN-(0|Jenassa)|changelogs|fixture-key|Working tree notes/);
  assert.equal(existsSync(process.env.GITHUB_OUTPUT), false);

  process.env.NEXUS_JENASSA_FILE_ID = "14";
  calls.length = 0;
  await assert.rejects(main, /NEXUS_JENASSA_FILE_ID does not identify a file group/);
  assert.deepEqual(calls, ["/games/skyrimspecialedition/mods/201738", "/mods/99/files"]);
});
