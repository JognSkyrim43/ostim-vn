#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { key, select } = require("../view/js/review-key");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "osv-review-"));
const pack = path.join(tmp, "sample"), notes = path.join(tmp, "notes");
const coverage = path.join(notes, "coverage"), file = path.join(notes, "sample.jsonl");
const report = path.join(__dirname, "notes-report.js");
const run = (...args) => execFileSync(process.execPath, [report, "--notes", notes, "--packs", pack, ...args], {
  encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
});
const say = [{ who: "partner", text: { en: "Wait here.", ru: "Подожди здесь." } }];
const choices = [{ text: "Stay", next: "stay" }, { text: "Leave", next: "leave" }];
const record = {
  id: "note-1", revision: "first", timestamp: "2026-01-01T00:00:00.000Z", pack: "sample", story: "walk",
  version: "walk", beat: "meet", run: "one", status: "open", kind: "change-to", targetType: "line", lineIndex: 0,
  lineKey: key("line", say, 0, "en"), speaker: "Lydia", sourceText: say[0].text.en, sourceLanguage: "en",
  shownLine: say[0].text.ru, language: "ru", text: "Останься, пожалуйста.",
};
const encode = (...rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

try {
  fs.mkdirSync(pack);
  fs.mkdirSync(coverage, { recursive: true });
  fs.writeFileSync(path.join(pack, "pack.json"), "{}");
  fs.writeFileSync(path.join(pack, "walk.json"), JSON.stringify({
    walk: { start: "meet", beats: { meet: { say, choices }, stay: { end: true }, leave: { end: true } } },
  }));
  fs.writeFileSync(file, encode(record, { ...record, id: "note-2", text: "hidden old text" },
    { ...record, id: "note-2", status: "deleted" },
    { ...record, status: "resolved", previousRevision: "stale" }) + '{"id":');
  const visit = { pack: "sample", story: "walk", version: "walk", run: "one" };
  fs.writeFileSync(path.join(coverage, "sample.jsonl"), encode(
    { ...visit, beat: "meet", choiceIndex: 0, choiceKey: key("choice", choices, 0, "en"), nextBeat: "stay" },
    { ...visit, beat: "stay", choiceIndex: -1 },
  ));

  const markdown = run();
  assert.match(markdown, /Подожди здесь/);
  assert.match(markdown, /Wait here/);
  assert.match(markdown, /Останься, пожалуйста/);
  assert.match(markdown, /Choice 2 in meet.*Leave/);
  assert.match(markdown, /Beat leave/);
  assert.doesNotMatch(markdown, /Choice 1 in meet|Beat stay|hidden old text/);
  assert.match(run("--resolve", "note-1"), /Resolved note-1/);
  const persisted = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.deepEqual(JSON.parse(persisted[0]), record);
  const last = JSON.parse(persisted.at(-1));
  assert.equal(last.status, "resolved");
  assert.equal(last.previousRevision, "first");
  assert.match(last.timestamp, /Z$/);
  assert.doesNotMatch(run(), /Останься, пожалуйста/);
  assert.throws(() => run("--resolve", "note-1"), /expected one open note/);

  const shifted = [{ who: "narrator", text: "A new line." }, { ...say[0], text: { ...say[0].text, ru: "Жди здесь." } }];
  assert.equal(key("line", shifted, 1, "en"), record.lineKey);
  assert.notEqual(key("line", [say[0], say[0]], 1, "en"), record.lineKey);
  assert.deepEqual(select({ en: "Stay" }, "ru", "en"), { text: "Stay", language: "en" });
  console.log("Review notes JSONL, tombstones, resolution, source keys and route coverage passed.");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
