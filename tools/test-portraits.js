#!/usr/bin/env node
// Test the shared portrait picker without the game or a browser. Run with node tools/test-portraits.js.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const mock = require("../tests/fixtures/portrait-mock.json");

const window = {};
const portraits = (pack, fields = {}) => ({ pack, name: pack, images: { default: "/" + pack + "/default.png" }, ...fields });
const user = portraits("user");
const editable = portraits("my-gallery", { editable: true });
const ordered = portraits("ordered");
const linked = portraits("guild", { story: "Guild College" });
const mod = portraits("mod", { priority: 20 });
const fallback = portraits("fallback", { role: "fallback", priority: 100 });
const placeholder = portraits("ostimvn-placeholders");
const packs = [placeholder, fallback, mod, linked, ordered, user, editable];
const story = { portraitStory: "Guild College", portraitPacks: [linked.pack] };
const settings = { packOrder: [placeholder.pack, ordered.pack] };
const lydia = "Skyrim.esm|0A2C8E";
const api = {
  settings: async () => settings,
  portraits: async (id) => id === lydia ? [linked, mod] : [editable, { ...user, images: { ...user.images, happy: "/user/happy.png" } }],
  url: (p) => p,
};
const picker = fs.readFileSync(path.join(__dirname, "../view/js/portraits.js"), "utf8");
vm.runInNewContext(picker, { window, Api: api });
const { pick, entry, src, load } = window.Portraits;

test("automatic selection resolves all tiers in order with the same reasons and order the page displays", () => {
  const expected = [
    [editable, "Your portraits"], [user, "Your portraits"], [ordered, "Your pack order"],
    [linked, "Story pack: Guild College"], [mod, "Mod pack"], [fallback, "Fallback"], [placeholder, "Placeholder"],
  ];
  let disabled = [];
  const result = pick(packs, settings, "player", false, story);
  assert.deepEqual(Array.from(result.ordered, (row) => row.pack), expected.map(([pack]) => pack));
  for (const [pack, reason] of expected) {
    const actual = pick(packs, { ...settings, disabled }, "player", false, story);
    assert.equal(actual.pack, pack);
    assert.equal(actual.reason, reason);
    disabled.push(pack.pack);
  }
  assert.equal(pick(packs, { disabled }, "player").pack, null);
});

test("explicit choice overrides tiers, sex, and missing default for just that character", () => {
  const emotionOnly = portraits("choice", { sex: "F", images: { happy: "/happy.png" } });
  const choices = { ...settings, characters: { player: { pack: emotionOnly.pack } } };
  const list = [emotionOnly, user, placeholder];
  const result = pick(list, choices, "player", false);
  assert.equal(result.pack, emotionOnly);
  assert.equal(result.reason, "Your pick");
  assert.equal(result.ordered[0].pack, emotionOnly);
  assert.equal(pick(list, choices, lydia, true).pack, user);
  assert.equal(pick(list, { ...choices, disabled: [emotionOnly.pack] }, "player", false).pack, user);
  assert.equal(pick([user, placeholder], choices, "player", false).pack, user);
  assert.equal(pick(list, { characters: { player: { pack: placeholder.pack } } }, "player").pack, placeholder);

  choices.characters.player.hidden = true;
  const hidden = pick(list, choices, "player", false);
  assert.equal(hidden.pack, null);
  assert.equal(hidden.reason, "Hidden by you");
});

test("pack order applies only to listed mod packs and uses their list order", () => {
  const packOrder = [mod.pack, fallback.pack, ordered.pack, editable.pack, placeholder.pack];
  assert.equal(pick(packs, { packOrder }, "player", true, story).pack, editable);
  assert.equal(pick([ordered, fallback, mod], { packOrder }, "player").pack, mod);
  assert.equal(pick([ordered, fallback, placeholder], { packOrder }, "player").pack, fallback);
});

test("only the playing story's links are promoted, in manifest order", () => {
  const alt = portraits("guild-alt", { story: "Other Guild", priority: 80 });
  const aStory = { ...story, portraitPacks: ["missing", linked.pack, alt.pack] };
  assert.equal(pick([alt, mod, linked], {}, "player", false, aStory).pack, linked);
  assert.equal(pick([mod, linked], {}, "player", false, { portraitPacks: [] }).pack, mod);
  const outside = pick([linked, mod], {}, "player", false);
  assert.equal(outside.pack, mod);
  assert.equal(outside.reason, "Mod pack");
});

test("mod and fallback tiers use descending numeric priority, then case-insensitive name and ID", () => {
  const high = portraits("high", { name: "Z", priority: 1.5 });
  const zero = portraits("zero", { name: "A", priority: "100", role: "unknown" });
  const first = portraits("a", { name: "SAME", priority: 2000 });
  const second = portraits("b", { name: "same", priority: 3000 });
  assert.equal(pick([zero, high], {}, "player").pack, high);
  assert.equal(pick([second, first], {}, "player").pack, first);
  assert.equal(pick([fallback, zero], {}, "player").pack, zero);
  const other = portraits("other", { role: "fallback", priority: 90 });
  assert.equal(pick([fallback, other], {}, "player").pack, fallback);
});

test("known sex is checked in every automatic tier; unknown sex keeps all entries eligible", () => {
  for (const p of packs) {
    const female = { ...p, sex: "F" };
    assert.equal(pick([female], settings, "player", false, story).pack, null, p.pack);
    assert.equal(pick([female], settings, "player", true, story).pack, female, p.pack);
    assert.equal(pick([female], settings, "player", undefined, story).pack, female, p.pack);
  }
  const male = { ...mod, sex: "M" };
  const female = { ...linked, sex: "F" };
  assert.equal(pick([male, female], {}, lydia, false, story).pack, male);
  assert.equal(pick([male, female], {}, lydia, true, story).pack, female);
});

test("the winning tier comes first, then the default preference within that tier", () => {
  const onlyEmotions = { ...user, images: { happy: "/happy.png" } };
  const wrongSex = { ...mod, sex: "F" };
  const list = [onlyEmotions, wrongSex, placeholder, linked];
  const result = pick(list, { disabled: [linked.pack] }, "player", false, story);
  assert.equal(result.pack, onlyEmotions);
  assert.equal(result.ordered[0].pack, onlyEmotions);
  assert.equal(pick([onlyEmotions, editable, placeholder], {}, "player").pack, editable);
  assert.equal(pick([{ ...mod, images: { happy: "/happy.png" } }, linked], {}, "player").pack, linked);
  assert.equal(pick([{ ...user, images: {} }, fallback], {}, "player").pack, fallback);
});

test("stage uses the current story on the same cast and keeps all emotions in the winning pack", async () => {
  await load(["player", lydia]);
  const player = entry("player", false, story);
  assert.equal(player.pack, editable.pack);
  assert.equal(src(player, "happy"), editable.images.default);
  assert.equal(entry(lydia, true).pack, mod.pack);
  assert.equal(entry(lydia, true, story).pack, linked.pack);
  assert.equal(entry(lydia, true, { portraitPacks: [] }).pack, mod.pack);
  assert.equal(entry(lydia, true).pack, mod.pack);
});

test("an emotion-only winner supplies its own image or leaves the portrait absent", async () => {
  const window = {};
  const images = { happy: "/happy.png" };
  const Api = { ...api, portraits: async () => [placeholder, { ...user, images }] };
  vm.runInNewContext(picker, { window, Api });
  await window.Portraits.load(["player"]);
  const player = window.Portraits.entry("player", false);
  assert.equal(player.pack, user.pack);
  assert.equal(src(player, "happy"), images.happy);
  assert.equal(src(player, "sad"), "");
});

test("the shared mock fixture picks the regular pack before and after play, including a fresh read after load", () => {
  const read = (playingStory) => {
    const list = mock.lydiaPortraits.map((fields) => {
      const id = fields.pack;
      const { manifest, files } = mock.packs[id];
      const c = manifest.characters[lydia];
      const image = c.folder + "/default.png";
      assert.ok(files[image]);
      return portraits(id, { name: manifest.name, ...fields });
    });
    const s = { characters: {}, packOrder: [], disabled: [], playingStory };
    return pick(list, s, lydia, true, s.playingStory);
  };
  assert.equal(read(null).pack.pack, "mock-whiterun");
  assert.equal(read(mock.story).pack.pack, "mock-lydia-alt");
  assert.equal(read(null).pack.pack, "mock-whiterun");
  const fresh = read(null);
  assert.equal(fresh.pack.pack, "mock-whiterun");
  assert.equal(fresh.pack.editable, false);
  assert.equal(fresh.ordered.find((row) => row.packId === "mock-lydia-alt").pack.story, "A Walk with Lydia");
});
