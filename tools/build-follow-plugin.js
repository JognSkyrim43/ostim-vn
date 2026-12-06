// Regenerate OStim VN's shared Follow me dialogue, aliases and message inside the MCM plugin.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const ESP = require("../view/dev/studio/js/esp.js");

const TOPICS = [
  ["Place", "This is the place.", "All right."],
  ["Further", "Follow me a bit further.", "Lead the way."],
  ["Cancel", "Never mind.", "As you wish."],
];

const raw = (hex) => Buffer.from(hex, "hex");
const zstr = (s) => Buffer.from(s + "\0", "ascii");
const number = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const sub = (type, data) => ({ type, data });
const group = (label, children, gtype = 0) => ({ kind: "group", label, gtype, stamp: 0, unknown: 0, children });

function build(bytes) {
  const plugin = ESP.parse(bytes);
  if (plugin.errors.length) throw new Error(plugin.errors.join("\n"));
  const master = plugin.tes4.header.masters.indexOf("Skyrim.esm");
  if (master < 0) throw new Error("OStimVN.esp must have Skyrim.esm as a master");
  const self = plugin.tes4.header.masters.length << 24;
  const form = (id) => self + id;
  const fid = (id) => number(form(id));
  const quest = 0x801;
  const record = (type, id, name, subs) => ({
    kind: "record", type, fid: form(id), flags: 0, vc: 0, version: 44, unknown: 0,
    subs: [sub("EDID", zstr("OSV_Follow" + name)), ...subs],
  });
  // The optional aliases are filled by the DLL. DefaultFollowPlayer in Skyrim.esm targets PlayerRef.
  const aliases = Array.from({ length: 4 }, (_, index) => [
    sub("ALST", number(index)), sub("ALID", zstr(index ? "Cast" + index : "Speaker")),
    sub("FNAM", number(0x00040002)), // optional, actors only
    sub("ALPC", number((master << 24) + 0x04B037)), sub("VTCK", number(0)), sub("ALED", raw("")),
  ]).flat();
  const questRecord = record("QUST", quest, "Quest", [
    // Allow repeated stages. Priority 60, no journal, started only when needed.
    sub("DNAM", raw("08003c000000000000000000")), sub("NEXT", raw("")),
    sub("ANAM", number(4)), ...aliases,
  ]);
  const dials = [], branches = [];
  for (const [i, [key, say, reply]] of TOPICS.entries()) {
    const topic = 0x802 + i * 3, info = topic + 1, branch = topic + 2;
    const condition = Buffer.alloc(32);
    condition.writeFloatLE(1, 4);
    condition.writeUInt16LE(566, 8); // GetIsAliasRef(Speaker), run on subject
    condition.writeInt32LE(-1, 28);
    dials.push(record("DIAL", topic, key, [
      sub("FULL", zstr(say)), sub("PNAM", raw("00004842")), sub("BNAM", fid(branch)),
      sub("QNAM", fid(quest)), sub("DATA", raw("00000000")), sub("SNAM", raw("43555354")), sub("TIFC", number(1)),
    ]), group(form(topic), [record("INFO", info, key + "Reply", [
      sub("ENAM", raw("01000000")), sub("CNAM", raw("00")),
      sub("TRDT", raw("000000003200000000000000010000000000000000000000")),
      sub("NAM1", zstr(reply)), sub("NAM2", zstr("")), sub("NAM3", zstr("")),
      sub("CTDA", condition), sub("RNAM", zstr(say)),
    ])], 7));
    branches.push(record("DLBR", branch, key + "Branch", [
      sub("QNAM", fid(quest)), sub("TNAM", number(0)), sub("DNAM", number(1)), sub("SNAM", fid(topic)),
    ]));
  }
  const message = record("MESG", 0x80B, "Prompt", [
    sub("DESC", zstr("Where should the story begin?")), sub("INAM", number(0)), sub("DNAM", number(1)),
    sub("ITXT", zstr("Here")), sub("ITXT", zstr("Follow me")),
  ]);
  const add = { DIAL: dials, QUST: [questRecord], MESG: [message], DLBR: branches };
  const counts = new Map(Object.entries(add).map(([type, records]) => [type, new Set(records.map((r) => r.fid ?? r.label))]));
  for (const g of plugin.top) {
    const ids = counts.get(g.label);
    if (ids) g.children = g.children.filter((r) => {
      if (!ids.has(r.fid ?? r.label)) return true;
      if (r.kind === "record" && !ESP.decode(r.subs[0].data).startsWith("OSV_Follow"))
        throw new Error("Follow me form ID overlaps an existing MCM record");
      return false;
    });
  }
  for (const [type, records] of Object.entries(add)) {
    let g = plugin.top.find((g) => g.label === type);
    if (!g) {
      g = group(type, []);
      plugin.top.push(g);
    }
    g.children.push(...records);
  }
  const order = Object.keys(add);
  plugin.top.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
  const header = plugin.tes4.subs.find((s) => s.type === "HEDR").data;
  const count = (r) => 1 + (r.children || []).reduce((n, c) => n + count(c), 0);
  header.writeUInt32LE(plugin.top.reduce((n, g) => n + count(g), 0), 4);
  header.writeUInt32LE(Math.max(header.readUInt32LE(8), 0x80C), 8);
  return Buffer.from(ESP.serialize(plugin));
}

if (require.main === module) {
  const file = path.resolve(__dirname, "../mcm/OStimVN.esp");
  fs.writeFileSync(file, build(fs.readFileSync(file)));
}
module.exports = { build };
