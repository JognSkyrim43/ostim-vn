#!/usr/bin/env node
// Test the shared portrait picker without the game or a browser. Run with node tools/test-portraits.js.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../view/js/portraits.js"), "utf8"), { window });
const { pick } = window.Portraits;
const images = { default: "/default.png" };
const female = { pack: "mc-female", name: "A", images, sex: "F" };
const male = { pack: "mc-male", name: "B", images, sex: "M" };
const placeholders = { pack: "ostimvn-placeholders", name: "A placeholder", images };
const user = { pack: "user", name: "My portraits", images };
const packs = [placeholders, male, female];

test("automatic selection matches known sex for both the player and other actors", () => {
  assert.equal(pick(packs, {}, "player", false), male);
  assert.equal(pick(packs, {}, "player", true), female);
  assert.equal(pick(packs, {}, "Skyrim.esm|0A2C8E", true), female);
  assert.equal(pick([female], {}, "player", false), null);
});

test("unknown sex, user uploads, and pack order keep the usual priority", () => {
  assert.equal(pick(packs, {}, "player"), female);
  assert.equal(pick([...packs, user], {}, "player", false), user);
  assert.equal(pick(packs, { packOrder: [male.pack] }, "player"), male);
  assert.equal(pick(packs, { packOrder: [male.pack] }, "player", true), female);
  assert.equal(pick(packs, { disabled: [male.pack] }, "player", false), placeholders);
});

test("an explicit pack choice can override sex", () => {
  const characters = { player: { pack: female.pack } };
  assert.equal(pick(packs, { characters }, "player", false), female);
  assert.equal(pick(packs, { characters, disabled: [female.pack] }, "player", false), male);
});

test("automatic selection prefers a default image among eligible packs", () => {
  const emotions = { ...male, images: { happy: "/happy.png" } };
  assert.equal(pick([female, emotions, placeholders], {}, "player", false), placeholders);
  assert.equal(pick([female, emotions], {}, "player", false), emotions);
});
