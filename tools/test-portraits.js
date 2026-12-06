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

function overlay(artFor = {}) {
  const elements = Object.fromEntries(["vn", "vnBox", "vnName", "vnText", "vnBack", "vnNext", "vnEnding", "vnFinish", "vnReplay", "stage", "vnDlg"].map((id) =>
    [id, { classList: { toggle() {} }, addEventListener() {}, getBoundingClientRect: () => ({}) }]));
  const figures = new Map();
  elements.stage.querySelectorAll = () => [...figures.values()];
  Object.defineProperty(elements.stage, "innerHTML", { set(html) {
    figures.clear();
    elements.stage.flipped = {};
    for (const [, flip, who] of html.matchAll(/class="fig( flip)?" data-who="([^"]+)"/g)) elements.stage.flipped[who] = !!flip;
    for (const [, who, source] of html.matchAll(/data-who="([^"]+)"[^>]*><img class="lit" src="([^"]+)"/g)) {
      const img = { src: source, addEventListener() {}, getBoundingClientRect: () => ({}),
        getAttribute(k) { return this[k]; }, setAttribute(k, v) { this[k] = v; } };
      const fig = { dataset: { who }, style: {}, querySelector: (s) => s === "img.lit" ? img : null,
        classList: { toggle(k, value) { if (k === "speaking") fig.speaking = value; } }, remove: () => figures.delete(who) };
      figures.set(who, fig);
    }
  } });
  const art = {
    player: { src: "/player/default.png", emotions: { happy: "/player/happy.png", shy: "/player/shy.png" }, ...artFor.player },
    lydia: { src: "/lydia/default.png", emotions: { shy: "/lydia/shy.png", happy: "/lydia/happy.png" }, ...artFor.lydia },
    aela: { emotions: { happy: "/aela/happy.png" }, ...artFor.aela },
  };
  const ctx = { document: { getElementById: (id) => elements[id] }, I18n: { text: (s) => s, word: (s) => s, uiWord: (s) => s, list: (names) => names.join(", ") },
    location: { protocol: "http:", search: "" }, Portraits: { src, entry: (id) => art[id], load() {} },
    URLSearchParams, addEventListener() {}, clearTimeout() {}, clearInterval() {}, setTimeout() {},
    Panel: { progress() {}, canStep: () => false }, Bridge: { call: async () => ({}), log() {} } };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../view/js/vn.js"), "utf8"), ctx);
  const { VN } = ctx;
  const actors = [{ player: true, formId: 20 }, { id: "lydia", formId: 100 }, { id: "aela", formId: 101 }];
  VN.setCast({ actors });
  const image = (who) => figures.get(who)?.querySelector("img.lit").src;
  return { ctx, VN, actors, image, figures, elements, next: elements.vnNext.onclick, back: elements.vnBack.onclick };
}

test("console hooks inspect rendered lines, stop at choices and use their displayed indexes", async () => {
  const { ctx, actors, elements } = overlay();
  const events = {}, replies = [];
  Object.assign(ctx.Bridge, {
    on(type, handler) { events[type] = handler; },
    async call(op, args) {
      if (op === "requirements") return [false];
      if (op === "vn-test-result") replies.push(JSON.parse(JSON.stringify(args)));
      return {};
    },
  });
  Object.assign(ctx.Panel, { render() {}, started() {}, end() {} });
  const longLine = "A long final line. The choices wait until the last page of this line.";
  elements.vnText.clientWidth = 100;
  elements.vnBox.appendChild = () => {};
  ctx.getComputedStyle = () => ({ fontSize: "12", lineHeight: "12" });
  ctx.document.createElement = () => ({ setAttribute() {}, style: {},
    get offsetHeight() { return this.textContent.length > 28 ? 50 : 12; } });
  Object.assign(actors[0], { name: "Player" });
  Object.assign(actors[1], { name: "Lydia" });
  ctx.OSV_SCRIPTS = { version: { versionOf: "story", start: "first", beats: {
    first: { say: [
      { who: "partner", text: "Hello, {player}.", emotion: "happy" },
      { who: "player", text: longLine, emotions: { partner: "shy" } },
    ], choices: [
      { text: "Hidden", requires: { flags: { permit: 1 } }, next: "wrong" },
      { text: "Ask {partner}", next: "right" },
    ] },
    right: { scene: "S2", say: [{ who: "partner", text: "We made it." }], end: true },
  } } };
  for (const file of ["director.js", "app.js"]) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../view/js", file), "utf8"), ctx);
  }
  const scene = { active: true, sceneEpoch: 4, sceneId: "S1", script: "version", actors };
  events.start(scene);
  const call = (op, index = undefined, epoch = 4) => {
    events["vn-test"]({ op, index, epoch, ticket: "test-ticket" });
    const { ticket, result } = replies.pop();
    assert.equal(ticket, "test-ticket");
    return result;
  };
  assert.equal(call("vn-next").reason, "beat-busy");
  await new Promise(setImmediate);
  const state = call("vn-state").state;
  assert.deepEqual([state.storyId, state.versionId, state.beatId, state.lineIndex, state.speaker, state.text],
    ["story", "version", "first", 0, "Lydia", "Hello, Player."]);
  assert.deepEqual(state.actors.map((a) => a.emotion), ["default", "happy", "default"]);
  assert.deepEqual(call("vn-state").state, state);
  assert.equal(call("vn-choose", 0).reason, "choice-not-shown");
  const next = call("vn-next");
  assert.equal(next.advanced, true);
  assert.equal(next.state.lineIndex, 1);
  assert.equal(next.state.text, longLine);
  assert.equal(next.state.actors[1].emotion, "shy");
  assert.deepEqual(next.state.choices, []);
  const last = call("vn-next");
  assert.equal(last.advanced, false);
  assert.equal(last.pageAdvanced, true);
  assert.equal(last.state.lineIndex, 1);
  assert.deepEqual(last.state.choices, [{ index: 0, authoredIndex: 1, text: "Ask Lydia", next: "right", enabled: true }]);
  assert.equal(call("vn-next").reason, "last-line");
  assert.equal(call("vn-choose", 1).reason, "choice-not-shown");
  assert.equal(call("vn-choose", 0, 3).reason, "scene-changed");
  const choose = call("vn-choose", 0);
  assert.equal(choose.chosen, 0);
  assert.equal(choose.state.busy, true);
  assert.equal(choose.state.lineIndex, null);
  events.node({ ...scene, sceneId: "S2" });
  assert.equal(call("vn-state").state.text, "We made it.");
  assert.equal(elements.vnNext.hidden, true);
  assert.equal(elements.vnEnding.textContent, "storyEnd");
  assert.equal(elements.vnFinish.textContent, "finish");
  assert.equal(elements.vnReplay.textContent, "replay");
  events.reset();
  assert.equal(call("vn-state").reason, "scene-changed");
});

test("every portrait faces the middle: art that looks left is mirrored on the left side, art that looks right on the right side", () => {
  const flipped = (art) => { const { elements } = overlay(art); return elements.stage.flipped; };
  // all art looks left (the default): the player on the left is mirrored, the others on the right are not
  assert.deepEqual(flipped({}), { player: true, partner: false });
  // an NPC whose art looks right is mirrored; a player whose art looks right is not mirrored
  assert.deepEqual(flipped({ lydia: { facing: "right" } }), { player: true, partner: true });
  assert.deepEqual(flipped({ player: { facing: "right" }, lydia: { facing: "left" } }), { player: false, partner: false });
  assert.deepEqual(flipped({ player: { facing: "right" }, lydia: { facing: "right" } }), { player: false, partner: true });
  // two NPCs (a trio): both stand on the right, each by its own facing
  const trio = (art) => { const o = overlay(art); o.VN.setCast({ actors: [{ player: true, formId: 20 }, { id: "lydia", formId: 100 }, { id: "aela", formId: 101 }] }); return o.elements.stage.flipped; };
  assert.deepEqual(trio({ lydia: { facing: "right" }, aela: { src: "/aela/default.png" } }), { player: true, partner: true, partner2: false });
  // anything that is not "right" counts as left
  assert.deepEqual(flipped({ lydia: { facing: "sideways" } }), { player: true, partner: false });
});

test("dialogue applies portrait emotions to live actors and keeps them until another line changes them", () => {
  const { VN, image, figures, back } = overlay();
  VN.setRoles({ companion: "partner", optional: null });
  VN.load([
    { who: "narrator", text: "They smile.", emotions: { player: "happy", companion: "shy", partner2: "happy", optional: "happy" } },
    { who: "player", text: "Welcome." },
    { who: "companion", text: "Hello.", emotion: "happy", emotions: { partner: "shy", player: "missing", partner2: "default" } },
    { who: "player", text: "Let's go.", emotions: { companion: "default", partner2: "happy" } },
  ]);
  assert.equal(image("player"), "/player/happy.png");
  assert.equal(image("partner"), "/lydia/shy.png");
  assert.equal(image("partner2"), "/aela/happy.png");
  assert.equal([...figures.values()].some((fig) => fig.speaking), false);
  VN.show(1);
  assert.equal(image("partner"), "/lydia/shy.png");
  assert.equal(image("partner2"), "/aela/happy.png");
  assert.equal(figures.get("player").speaking, true);
  VN.show(2);
  assert.equal(image("partner"), "/lydia/happy.png");
  assert.equal(image("player"), "/player/default.png");
  assert.equal(image("partner2"), undefined);
  back();
  assert.equal(image("partner"), "/lydia/shy.png");
  assert.equal(image("player"), "/player/happy.png");
  assert.equal(image("partner2"), "/aela/happy.png");
  VN.show(3);
  assert.equal(image("partner"), "/lydia/default.png");
  assert.equal(image("partner2"), "/aela/happy.png");
  VN.reset();
  assert.equal(image("partner2"), undefined);
});

test("Director Back restores both portrait fields across beats and scene moves", () => {
  const { ctx, actors, image, next, back } = overlay();
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../view/js/director.js"), "utf8"), ctx);
  ctx.OSV_SCRIPTS = { story: { title: "Portraits", cast: { lydia: { id: "lydia" } }, start: "first", beats: {
    first: { scene: "S1", say: [
      { who: "narrator", text: "Lydia looks away.", emotions: { lydia: "shy" } },
      { who: "player", text: "I can wait.", emotion: "shy" },
    ], next: "second" },
    second: { scene: "S2", say: [{ who: "narrator", text: "They wait." }], next: "third" },
    third: { say: [{ who: "player", text: "Let's go.", emotion: "happy", emotions: { lydia: "happy" } }], end: true },
  } } };
  const state = { sceneId: "S1", script: "story", actors };
  const D = ctx.Director;
  const faces = () => [image("partner"), image("player")];
  const shy = ["/lydia/shy.png", "/player/shy.png"];

  assert.equal(D.begin(state), true);
  assert.deepEqual(faces(), ["/lydia/shy.png", "/player/default.png"]);
  next();
  assert.deepEqual(faces(), shy);
  next();
  D.onState({ ...state, sceneId: "S2" });
  assert.deepEqual(faces(), shy);
  next();
  assert.deepEqual(faces(), ["/lydia/happy.png", "/player/happy.png"]);

  back();
  assert.equal(D.beatId, "second");
  assert.deepEqual(faces(), shy);
  back();
  D.onState(state);
  assert.equal(D.beatId, "first");
  assert.deepEqual(faces(), shy);
  back();
  assert.deepEqual(faces(), ["/lydia/shy.png", "/player/default.png"]);
  next();
  assert.deepEqual(faces(), shy);
});

test("automatic selection resolves all tiers in order with the same reasons and order the page displays", () => {
  const expected = [
    [editable, "Your portraits"], [user, "Your portraits"], [ordered, "Your pack order"],
    [linked, "Story pack: Guild College"], [mod, "Mod pack"], [fallback, "Fallback"], [placeholder, "Placeholder"],
  ];
  let disabled = [];
  const result = pick(packs, settings, lydia, false, story);
  assert.deepEqual(Array.from(result.ordered, (row) => row.pack), expected.map(([pack]) => pack));
  for (const [pack, reason] of expected) {
    const actual = pick(packs, { ...settings, disabled }, lydia, false, story);
    assert.equal(actual.pack, pack);
    assert.equal(actual.reason, reason);
    disabled.push(pack.pack);
  }
  assert.equal(pick(packs, { disabled }, lydia).pack, null);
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
  assert.equal(pick([alt, mod, linked], {}, lydia, false, aStory).pack, linked);
  assert.equal(pick([mod, linked], {}, lydia, false, { portraitPacks: [] }).pack, mod);
  const outside = pick([linked, mod], {}, lydia, false);
  assert.equal(outside.pack, mod);
  assert.equal(outside.reason, "Mod pack");
});

test("the showcase player portrait is automatic only during linked playback", async () => {
  const showcase = require("../examples/jenassa-showcase/OStimVN/scripts/jenassa-showcase/pack.json");
  const manifest = require("../examples/jenassa-showcase/OStimVN/portraits/jenassa-showcase/pack.json");
  const jenassa = portraits("jenassa-showcase", { sex: manifest.characters.player.sex });
  const male = portraits("mc-male", { role: "fallback", sex: "M" });
  const female = portraits("mc-female", { role: "fallback", sex: "F" });
  const list = [jenassa, male, female, placeholder];
  const window = { addEventListener() {} };
  const Api = { ...api, portraits: async () => list };
  const preview = vm.createContext({ window, Api, BuildUtil: { mainLang: () => "en" } });
  const host = fs.readFileSync(path.join(__dirname, "../view/dev/studio/js/play/host.js"), "utf8");
  vm.runInContext(host, preview);
  vm.runInContext(picker, preview);
  window.PlayHost.standIns = false;
  window.PlayHost.init({ scripts: () => ({ example: {} }), state: { pack: { meta: showcase } } });
  const jenassaStory = window.PlayHost.scripts().example;
  await window.Portraits.load(["player"]);

  const playerPack = (isFemale, playingStory) => window.Portraits.entry("player", isFemale, playingStory).pack;
  assert.equal(playerPack(false), male.pack);
  assert.equal(playerPack(false, story), male.pack);
  assert.equal(playerPack(false, jenassaStory), jenassa.pack);
  assert.equal(playerPack(false), male.pack);
  assert.equal(playerPack(true), female.pack);
  assert.equal(playerPack(true, story), female.pack);
  assert.equal(pick([jenassa, placeholder], {}, "player", false).pack, placeholder);
  assert.equal(pick([jenassa], {}, "player", false).pack, null);
  assert.equal(pick(list, { packOrder: [jenassa.pack] }, "player", false).pack, jenassa);
});

test("mod and fallback tiers use descending numeric priority, then case-insensitive name and ID", () => {
  const high = portraits("high", { name: "Z", priority: 1.5 });
  const zero = portraits("zero", { name: "A", priority: "100", role: "unknown" });
  const first = portraits("a", { name: "SAME", priority: 2000 });
  const second = portraits("b", { name: "same", priority: 3000 });
  assert.equal(pick([zero, high], {}, lydia).pack, high);
  assert.equal(pick([second, first], {}, lydia).pack, first);
  assert.equal(pick([fallback, zero], {}, lydia).pack, zero);
  const other = portraits("other", { role: "fallback", priority: 90 });
  assert.equal(pick([fallback, other], {}, "player").pack, fallback);
});

test("known sex is checked in every automatic tier; unknown sex keeps all entries eligible", () => {
  for (const p of packs) {
    const female = { ...p, sex: "F" };
    assert.equal(pick([female], settings, lydia, false, story).pack, null, p.pack);
    assert.equal(pick([female], settings, lydia, true, story).pack, female, p.pack);
    assert.equal(pick([female], settings, lydia, undefined, story).pack, female, p.pack);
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
  assert.equal(pick([{ ...mod, images: { happy: "/happy.png" } }, linked], {}, lydia).pack, linked);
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
