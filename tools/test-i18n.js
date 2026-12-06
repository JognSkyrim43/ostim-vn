// The overlay's installed story languages and dialogue fallbacks, without the game.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../view/js/i18n.js"), "utf8");
function load(scripts = {}, language = "en-US") {
  const ctx = { OSV_SCRIPTS: scripts, navigator: { language } };
  ctx.window = ctx;
  vm.runInNewContext(source, ctx);
  return ctx;
}

const available = (i18n) => Array.from(i18n.languages().filter((l) => l.available), (l) => l.code);

test("main languages and nonblank translations sort ahead of the other languages", () => {
  const { I18n } = load({
    story: {
      language: "de",
      title: { de: "Der Rabe", fr: "Le corbeau" },
      beats: {
        start: {
          say: [{ text: "Komm mit." }, { text: { de: "Hier.", ru: "Здесь.", pt: "  ", ja: null } }],
          prompt: { de: "Und jetzt?", it: "E ora?" },
          choices: [{ text: { de: "Warten.", pl: "Czekać.", nl: "Wachten." }, next: "end" }],
        },
      },
      cast: { partner: { title: { zh: "Metadata" } } },
    },
    another: { title: "English by default" },
  });
  assert.deepEqual(available(I18n), ["en", "ru", "de", "fr", "it", "pl", "nl"]);
  const langs = I18n.languages();
  assert.equal(langs.findIndex((l) => !l.available), 7);
  assert.ok(langs.slice(7).every((l) => !l.available));
  assert.equal(langs.length, 15);
});

test("reloading stories clears availability, even when English trigger lines remain", () => {
  const ctx = load({ story: { language: "ru", title: "Ворон" } });
  assert.deepEqual(available(ctx.I18n), ["ru"]);
  ctx.OSV_SCRIPTS = {};
  ctx.I18n.reset();
  assert.deepEqual(available(ctx.I18n), []);
  assert.equal(ctx.I18n.languages().length, 14);
  assert.equal(ctx.I18n.lang(), "en");
});

test("Auto uses an available game language and explicit choices still fall back", () => {
  const { I18n } = load({ story: { title: { en: "The raven", de: "Der Rabe" } } }, "ja-JP");
  I18n.setGame("GERMAN");
  assert.equal(I18n.lang(), "de");
  I18n.setGame("JAPANESE");
  assert.equal(I18n.lang(), "en");
  I18n.set("ja");
  assert.equal(I18n.lang(), "ja");
  assert.equal(I18n.text({ en: "Here.", ru: "Здесь.", ja: " " }, "ru"), "Здесь.");
});

test("a saved story-supplied language stays selectable if its pack is removed", () => {
  const { I18n } = load();
  I18n.set("nl");
  const picked = I18n.languages().find((l) => l.code === "nl");
  assert.equal(picked?.available, false);
  assert.equal(I18n.lang(), "nl");
  I18n.set("auto");
  assert.equal(I18n.languages().some((l) => l.code === "nl"), false);
});

test("story ending controls use the UI language without translated dialogue", () => {
  const { I18n } = load();
  I18n.setGame("RUSSIAN");
  assert.equal(I18n.lang(), "en");
  assert.equal(I18n.uiWord("storyEnd"), "Конец");
  assert.equal(I18n.uiWord("finish"), "Завершить");
  assert.equal(I18n.uiWord("replay"), "Повторить");
  assert.equal(I18n.uiWord("replayTag"), "Повтор");
  I18n.set("fr");
  assert.equal(I18n.uiWord("offerReplay"), "Offer replay at story end");
});
