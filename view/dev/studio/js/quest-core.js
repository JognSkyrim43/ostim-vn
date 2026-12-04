/* Quests without code (docs/quests.md): the model of a pack's quests.json, its checks, the dialogue conditions a start
   gets in the plugin, and a simulation of the quest for the previews. Shared by the Studio (browser: window.QuestCore),
   tools/check-scripts.js, the Studio MCP and js/esp.js (node: require), like check-core.js.

   quests.json (docs/quests.schema.json):
   { plugin: "MyStory.esp", nextFormId: "000808",
     npcs: { jenassa: { id: "Skyrim.esm|0B9982", ref: "Skyrim.esm|0E1BA9", name: "Jenassa", female: true, unique: true },
             meeko: { id: "Skyrim.esm|0D95E9", name: "Meeko", female: false, type: "canine" } },
     quests: { coin: { title, type: "side"|"misc", startsWithGame: true,
       stages: [{ stage: 10, journal: "...", objectives: [{ text, target: "jenassa", index }], complete: false }],
       starts: [{ id, npc, say, reply, story, refuse,
                  when: { stage: ">=20" | [">=20", "<40"], quests: { other: ">=10" }, hour: [18, 4], follower: true,
                          flags: { "x.y": ">=1" }, pairing: "any"|"MF"|"FF"|"MM" (a human actor) | "M"|"F" (a creature) },
                  onEnd: { stage: 20, complete: true, quests: { other: 10 }, flags: { "x.y": "+1" } },
                  fids: { topic, info, branch, gate } },
                { id, npc: "meeko", interact: "Pet", story, ..., fids: { effect, spell, gate } }],
       fids: { quest, view, perk }, aliases: { jenassa: 0 } } } }

   The npcs are the quests' actors (the key stays "npcs"). An actor is a human unless it has `type`: OStim's actor type
   in lower case ("canine", "werewolf"), the type it has in the scene (Farkas is a human with "werewolf" when the
   quest is about his beast form). A start is "Talk to" (say + reply: a dialogue line) or "Interact" (`interact`: the
   word of an activate prompt on the actor, like "Pet"; a perk entry in the plugin). Creatures have no dialogue menu,
   so a creature's starts are Interact.

   The `fids` (local form ids in the plugin, 6 hex digits), the objectives' `index` and the quests' `aliases` are given
   once by assignIds (the plugin export) and kept, so a save keeps pointing at the same records after a re-export.

   QuestCore.check(model, { scripts, CheckCore }) -> { items: [{ level, where, msg, quest, start }], errors, warnings }
   QuestCore.conditionsOf(model, questKey, start) -> [{ fn, param, op, value, or, run, label }] (js/esp.js writes them)
   QuestCore.initial / available / talk / journal: the simulation (Play mode's quest panel, the MCP's preview_quest). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(() => require("./check-core.js"));
  else root.QuestCore = factory(() => root.CheckCore);
})(typeof self !== "undefined" ? self : this, function (checkCore) {
  "use strict";
  // who a start is for: with a human actor the pair's sexes, with a creature the player's sex (the creature is itself)
  const PAIRINGS = ["any", "MF", "FF", "MM"];
  const CREATURE_PAIRINGS = ["any", "M", "F"];
  const PAIRING_WORDS = { any: "Anyone", MF: "A man and a woman", FF: "Two women", MM: "Two men", M: "A man", F: "A woman" };
  const TYPES = { side: 8, misc: 6 };
  const KEY = /^[a-z][a-z0-9_-]{0,31}$/;
  const CHAR = /^[^|]+\.(esm|esp|esl)\|[0-9A-Fa-f]{6}$/i;
  const CMP = /^\s*(>=|<=|==|!=|>|<)?\s*-?\d+\s*$/;
  const SETS = /^[+-]\d+$/;
  const FID = /^[0-9A-Fa-f]{6}$/;
  const PLUGIN = /^[A-Za-z0-9][A-Za-z0-9 _.'()&+-]{0,58}\.(esp|esl)$/i;
  // Skyrim.esm's CurrentFollowerFaction (as dll/src/Scripts.cpp IsFollower)
  const FOLLOWER_FACTION = "Skyrim.esm|05C84E";
  // the ESL range of local form ids: 0x800 to 0xFFF
  const FIRST_ID = 0x800, LAST_ID = 0xfff;

  const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const hex6 = (n) => n.toString(16).toUpperCase().padStart(6, "0");
  const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const txt = (t) => (typeof t === "string" ? t : isObj(t) ? t.en || Object.values(t)[0] || "" : "");

  function empty(plugin) { return { plugin: plugin || "MyQuests.esp", npcs: {}, quests: {} }; }
  /** a model with every list and map in place (missing ones made empty); the input is not changed */
  function normalize(m) {
    const out = isObj(m) ? clone(m) : empty();
    if (!isObj(out.npcs)) out.npcs = {};
    if (!isObj(out.quests)) out.quests = {};
    for (const q of Object.values(out.quests)) {
      if (!isObj(q)) continue;
      if (!Array.isArray(q.stages)) q.stages = [];
      if (!Array.isArray(q.starts)) q.starts = [];
      for (const s of q.stages) if (isObj(s) && !Array.isArray(s.objectives)) s.objectives = [];
      for (const st of q.starts) if (isObj(st)) { if (!isObj(st.when)) st.when = {}; if (!isObj(st.onEnd)) st.onEnd = {}; }
    }
    return out;
  }
  const stagesOf = (q) => (q && Array.isArray(q.stages) ? q.stages.filter(isObj).slice().sort((a, b) => a.stage - b.stage) : []);
  const firstStage = (q) => { const s = stagesOf(q); return s.length ? s[0].stage : null; };
  const stageOf = (q, n) => stagesOf(q).find((s) => s.stage === n) || null;
  const npcName = (m, k) => (m.npcs[k] && (m.npcs[k].name || m.npcs[k].id)) || k;
  /** an actor's OStim type: "npc" for a human, else the creature type in lower case */
  const actorType = (n) => (isObj(n) && typeof n.type === "string" && n.type.trim() ? n.type.trim().toLowerCase() : "npc");
  const isCreature = (n) => actorType(n) !== "npc";
  /** an Interact start (an activate prompt on the actor) rather than a Talk to start (a dialogue line) */
  const isInteract = (st) => isObj(st) && st.interact != null;
  /** the pairings a start with this actor can have */
  const pairingsFor = (n) => (isCreature(n) ? CREATURE_PAIRINGS : PAIRINGS);
  // in the Studio, the installed spelling ("MockWolf" -> "Mock wolf") when the page knows it
  const spelled = () => (typeof Store !== "undefined" && Store.state && Store.state.typeSpelling) || undefined;
  const typeWords = (t) => { try { return checkCore().typeName(t, spelled()); } catch (e) { return t; } };
  /** the OStim type a found character likely has, from its race name and the installed types (lower case): a type
      the race names ("Werewolf" -> "werewolf"), or "canine" for a dog; "" when nothing matches */
  function guessType(race, types) {
    const r = String(race || "").toLowerCase(), squash = (s) => String(s).toLowerCase().replace(/[^a-z]/g, "");
    const list = (types || []).map((t) => String(t).toLowerCase()).filter((t) => t !== "npc");
    if (!r) return "";
    const named = list.find((t) => squash(t).length > 2 && squash(r).includes(squash(t)));
    if (named) return named;
    if (/\b(dog|husky|hound|wolf)\b/.test(r) && list.includes("canine")) return "canine";
    return "";
  }
  /** "Meeko" or "Farkas (werewolf)": a creature form says its type when the name doesn't */
  function actorLabel(m, k) {
    const n = m.npcs[k], name = npcName(m, k);
    if (!isCreature(n)) return name;
    const t = typeWords(actorType(n));
    return name.toLowerCase().includes(t.toLowerCase()) ? name : `${name} (${t.toLowerCase()})`;
  }
  /** the comparisons of a `when.stage` / `when.quests` value: a string, a number or a list of them */
  const cmpList = (v) => list(v).map((x) => String(x).replace(/\s+/g, ""));
  function parseCmp(c) {
    let s = String(c).replace(/\s+/g, ""), op = "==";
    for (const o of [">=", "<=", "==", "!=", ">", "<"]) if (s.startsWith(o)) { op = o; s = s.slice(o.length); break; }
    return { op, value: parseInt(s, 10) };
  }
  function compare(v, op, n) {
    return op === ">=" ? v >= n : op === "<=" ? v <= n : op === ">" ? v > n : op === "<" ? v < n : op === "!=" ? v !== n : v === n;
  }
  const OP_WORDS = { ">=": "at least", "<=": "at most", "==": "", "!=": "not", ">": "past", "<": "before" };
  function stageWords(c) { const { op, value } = parseCmp(c); return (OP_WORDS[op] ? OP_WORDS[op] + " " : "") + value; }
  const hourWords = (h) => `${String(h).padStart(2, "0")}:00`;

  // ---------------------------------------------------------------- dialogue conditions
  /** the conditions a start's dialogue line gets in the plugin (INFO CTDA), in order. `or`: OR with the next one
      (Skyrim joins OR-ed neighbours first, then ANDs the groups). param: a form ("Plugin.esp|0A2C8E"), { quest: key },
      { gate: true } (this start's global), or a number. run: "subject" (the speaker). label: in plain words. */
  function conditionsOf(m, qk, st) {
    const out = [], w = (st && st.when) || {};
    const add = (c) => out.push(Object.assign({ op: "==", value: 1, or: false, run: "subject" }, c));
    const npc = m.npcs[st.npc];
    const interact = isInteract(st);
    // a perk entry shows whatever its quest does; a dialogue line only while its quest runs
    if (interact) add({ fn: "GetQuestRunning", param: { quest: qk }, label: "the quest is running" });
    if (npc && npc.id) add({ fn: "GetIsID", param: npc.id, label: `${interact ? "the actor" : "the speaker"} is ${npcName(m, st.npc)}` });
    if (interact) {
      add({ fn: "GetDead", value: 0, label: `${npcName(m, st.npc)} is alive` });
      add({ fn: "IsInCombat", value: 0, label: `${npcName(m, st.npc)} is not fighting` });
    }
    const p = w.pairing || "any";
    if (isCreature(npc)) {
      // the creature is itself: only the player's sex is a condition (the story's version checks the creature's)
      if (p === "M" || p === "F") add({ fn: "GetPCIsSex", param: p === "F" ? 1 : 0, label: `the player is ${p === "F" ? "female" : "male"}` });
    } else if (p === "FF" || p === "MM") {
      const sex = p === "FF" ? 1 : 0, word = p === "FF" ? "female" : "male";
      add({ fn: "GetPCIsSex", param: sex, label: `the player is ${word}` });
      add({ fn: "GetIsSex", param: sex, label: `${npcName(m, st.npc)} is ${word}` });
    } else if (p === "MF") {
      // one man and one woman: (player male OR npc male) AND (player female OR npc female)
      add({ fn: "GetPCIsSex", param: 0, or: true, label: "the player is male" });
      add({ fn: "GetIsSex", param: 0, label: `or ${npcName(m, st.npc)} is male` });
      add({ fn: "GetPCIsSex", param: 1, or: true, label: "the player is female" });
      add({ fn: "GetIsSex", param: 1, label: `or ${npcName(m, st.npc)} is female` });
    }
    for (const c of cmpList(w.stage)) { const x = parseCmp(c); add({ fn: "GetStage", param: { quest: qk }, op: x.op, value: x.value, label: `this quest's stage is ${stageWords(c)}` }); }
    for (const [k, v] of Object.entries(isObj(w.quests) ? w.quests : {}))
      for (const c of cmpList(v)) { const x = parseCmp(c); add({ fn: "GetStage", param: m.quests[k] ? { quest: k } : k, op: x.op, value: x.value, label: `quest ${m.quests[k] ? txt(m.quests[k].title) || k : k} is at stage ${stageWords(c)}` }); }
    if (Array.isArray(w.hour) && w.hour.length === 2) {
      const [a, b] = w.hour.map(Number);
      if (a < b) {
        add({ fn: "GetCurrentTime", op: ">=", value: a, label: `it is ${hourWords(a)} or later` });
        add({ fn: "GetCurrentTime", op: "<", value: b, label: `it is before ${hourWords(b)}` });
      } else if (a > b) {
        add({ fn: "GetCurrentTime", op: ">=", value: a, or: true, label: `it is ${hourWords(a)} or later` });
        add({ fn: "GetCurrentTime", op: "<", value: b, label: `or before ${hourWords(b)}` });
      }
    }
    if (w.follower === true) {
      add({ fn: "GetPlayerTeammate", or: true, label: `${npcName(m, st.npc)} follows the player` });
      add({ fn: "GetFactionRank", param: FOLLOWER_FACTION, op: ">=", value: 0, label: "or is in the follower faction" });
    }
    if (isObj(w.flags) && Object.keys(w.flags).length)
      add({ fn: "GetGlobalValue", param: { gate: true }, label: "the flags pass: " + Object.entries(w.flags).map(([k, v]) => `${k} ${String(v).match(/^[<>=!]/) ? v : "== " + v}`).join(", ") });
    return out;
  }
  /** Skyrim's order of evaluation: OR-ed neighbours form a group, the groups are ANDed. -> { ok, failed: [labels] } */
  function evalConditions(conds, value) {
    let ok = true, group = [], groupOk = false;
    const failed = [];
    for (const c of conds) {
      const pass = compare(value(c), c.op, c.value);
      group.push(c); groupOk = groupOk || pass;
      if (c.or) continue;
      if (!groupOk) { ok = false; failed.push(group.map((x) => x.label).join(" ")); }
      group = []; groupOk = false;
    }
    if (group.length && !groupOk) { ok = false; failed.push(group.map((x) => x.label).join(" ")); }
    return { ok, failed };
  }
  /** the gate of a start with flag conditions: 1 when every flag compares true (the DLL keeps the global in step) */
  function gateValue(st, flags) {
    const f = (st.when && st.when.flags) || {};
    return Object.entries(f).every(([k, c]) => { const x = parseCmp(c); return compare(+(flags || {})[k] || 0, x.op, x.value); }) ? 1 : 0;
  }

  // ---------------------------------------------------------------- versions of a story for the pairing
  /** the sexes a human pairing names: [player, actor] in either order for "MF" / "FF" / "MM", or null for "any" */
  const pairSexes = (p) => (p === "MF" ? ["M", "F"] : p === "FF" ? ["F", "F"] : p === "MM" ? ["M", "M"] : null);
  /** the version of a story that fits the player and the actor (type and sex per slot, any order), as the DLL picks
      it: main script first, then its versions in file order. npcType: the actor's OStim type ("npc", "canine", ...).
      -> { id, why } (id "" when none fits) */
  function versionFor(scripts, storyId, playerSex, npcSex, npcType) {
    const cc = checkCore();
    const s = scripts && scripts[storyId];
    if (!isObj(s)) return { id: "", why: "unknown-script" };
    const main = typeof s.versionOf === "string" && scripts[s.versionOf] ? s.versionOf : storyId;
    const ids = main !== storyId ? [storyId] : [main].concat(Object.keys(scripts).filter((k) => isObj(scripts[k]) && scripts[k].versionOf === main));
    const have = [{ type: "npc", sex: playerSex || "*" }, { type: String(npcType || "npc").toLowerCase(), sex: npcSex || "*" }];
    for (const id of ids) {
      const e = cc.effective(scripts, scripts[id]);
      if (e.pairing == null || e.pairing === "") return { id, why: "" };
      const sl = cc.pairingSlots(e.pairing);
      if (!sl || sl.length !== 2) continue;
      // a slot takes an actor of its type; "*" fits either sex (docs/versions.md, sections 2 and 3)
      const fit = (a, b) => a.type === b.type && (a.sex === "*" || b.sex === "*" || a.sex === b.sex);
      if ((fit(sl[0], have[0]) && fit(sl[1], have[1])) || (fit(sl[0], have[1]) && fit(sl[1], have[0]))) return { id, why: "" };
    }
    return { id: "", why: "sexes" };
  }

  // ---------------------------------------------------------------- checks
  function check(model, ctx) {
    ctx = ctx || {};
    const items = [], m = normalize(model), scripts = ctx.scripts || {};
    const cc = (() => { try { return checkCore(); } catch (e) { return null; } })();
    const add = (level, where, msg, quest, start) => items.push({ level, where, msg, quest: quest || "", start: start || "" });
    if (!isObj(model)) { add("error", "quests.json", "is not a JSON object"); return done(items); }
    for (const k of Object.keys(model)) if (!["plugin", "nextFormId", "npcs", "quests", "description", "$schema"].includes(k)) add("warn", "quests.json", `unknown field '${k}'`);
    if (typeof m.plugin !== "string" || !PLUGIN.test(m.plugin)) add("error", "quests.json", `plugin '${m.plugin == null ? "" : m.plugin}' is not a plugin file name: letters, digits, spaces and . _ ' ( ) & + -, ending in .esp`);
    else if (/^(skyrim|update|dawnguard|hearthfires|dragonborn|ostimvn)\.es[pml]$/i.test(m.plugin)) add("error", "quests.json", `plugin '${m.plugin}' is the name of another plugin: pick your own`);
    if (m.nextFormId != null && !(typeof m.nextFormId === "string" && FID.test(m.nextFormId))) add("error", "quests.json", "nextFormId is not 6 hex digits (the export writes it: delete it to start again)");

    for (const [k, n] of Object.entries(m.npcs)) {
      const w = `actor '${k}'`;
      if (!KEY.test(k)) add("error", w, "the name is not a short key: lower-case letters, digits, - and _, starting with a letter");
      if (!isObj(n)) { add("error", w, "is not an object { id, name }"); continue; }
      if (typeof n.id !== "string" || !CHAR.test(n.id)) add("error", w, `id '${n.id == null ? "" : n.id}' is not a character id "<plugin>|<6 hex digits>" (pick the actor from the list)`);
      if (n.ref != null && !(typeof n.ref === "string" && CHAR.test(n.ref))) add("error", w, `ref '${n.ref}' is not a placed reference "<plugin>|<6 hex digits>"`);
      if (n.ref == null && n.unique === false) add("warn", w, "is not a unique character and has no placed reference: the map marker can't find them. Pick a named, unique character");
      if (n.type != null && !(typeof n.type === "string" && /^[a-z0-9_ -]{1,64}$/i.test(n.type))) add("error", w, `type ${JSON.stringify(n.type)} is not an OStim actor type name (leave it out for a human, or e.g. "canine", "werewolf")`);
    }
    const usedNpcs = new Set();
    const qkeys = Object.keys(m.quests);
    let formCount = 0;
    for (const [qk, q] of Object.entries(m.quests)) {
      const wq = `quest '${qk}'`;
      if (!KEY.test(qk)) add("error", wq, "the quest key is not a short key: lower-case letters, digits, - and _, starting with a letter", qk);
      if (!isObj(q)) { add("error", wq, "is not an object", qk); continue; }
      formCount += 2;
      if (!txt(q.title).trim()) add("error", wq, "has no title (the journal shows it)", qk);
      if (q.type != null && !TYPES[q.type]) add("error", wq, `type '${q.type}' is not "side" or "misc"`, qk);
      if (q.startsWithGame != null && typeof q.startsWithGame !== "boolean") add("error", wq, "startsWithGame is not true or false", qk);
      const stages = q.stages;
      if (!stages.length) add("error", wq, "has no stages: add one (its journal text is what the player reads first)", qk);
      const seen = new Set(), idx = new Set();
      for (const [i, s] of stages.entries()) {
        const ws = `${wq} stage ${isObj(s) && s.stage != null ? s.stage : "#" + i}`;
        if (!isObj(s)) { add("error", ws, "is not an object { stage, journal }", qk); continue; }
        if (!Number.isInteger(s.stage) || s.stage < 0 || s.stage > 65535) add("error", ws, "the stage number is not a whole number from 0 to 65535", qk);
        else if (s.stage === 0) add("error", ws, "stage 0 is the quest before it starts: use 10, 20, ...", qk);
        else if (seen.has(s.stage)) add("error", ws, "is there twice", qk);
        seen.add(s.stage);
        if (s.journal != null && typeof s.journal !== "string") add("error", ws, "journal is not text", qk);
        if (typeof s.journal === "string" && s.journal.length > 2000) add("error", ws, "the journal text is longer than 2000 characters", qk);
        if (!(typeof s.journal === "string" && s.journal.trim()) && !s.complete && i === 0) add("warn", ws, "has no journal text: the journal shows the quest with no entry", qk);
        if (s.complete != null && typeof s.complete !== "boolean") add("error", ws, "complete is not true or false", qk);
        for (const [j, o] of s.objectives.entries()) {
          const wo = `${ws} objective ${j + 1}`;
          if (!isObj(o)) { add("error", wo, "is not an object { text, target }", qk); continue; }
          formCount += 0;
          if (!(typeof o.text === "string" && o.text.trim())) add("error", wo, "has no text (what the player should do)", qk);
          if (o.target != null && !m.npcs[o.target]) add("error", wo, `target '${o.target}' is not one of the actors (${Object.keys(m.npcs).join(", ") || "none yet"})`, qk);
          if (o.target == null) add("warn", wo, "has no target: the compass and map show no marker for it", qk);
          if (o.target) usedNpcs.add(o.target);
          if (o.index != null) {
            if (!Number.isInteger(o.index) || o.index < 0 || o.index > 65535) add("error", wo, "index is not a whole number from 0 to 65535", qk);
            else if (idx.has(o.index)) add("error", wo, `index ${o.index} is used twice in this quest`, qk);
            idx.add(o.index);
          }
        }
      }
      if (stages.length > 1 && stages.some((s, i) => i && isObj(s) && isObj(stages[i - 1]) && s.stage < stages[i - 1].stage)) add("warn", wq, "the stages are not in order (the journal sorts them by number)", qk);
      const setBy = new Set([firstStage(q)]);
      const sids = new Set();
      for (const [i, st] of q.starts.entries()) {
        const wst = `${wq} start '${isObj(st) && st.id ? st.id : "#" + i}'`;
        if (!isObj(st)) { add("error", wst, "is not an object", qk); continue; }
        formCount += (isInteract(st) ? 2 : 3) + (isObj(st.when) && isObj(st.when.flags) && Object.keys(st.when.flags).length ? 1 : 0);
        if (typeof st.id !== "string" || !KEY.test(st.id)) add("error", wst, "has no id (a short key: lower-case letters, digits, - and _)", qk, st.id);
        else if (sids.has(st.id)) add("error", wst, "the id is used twice in this quest", qk, st.id);
        sids.add(st.id);
        const interact = isInteract(st), actor = isObj(m.npcs[st.npc]) ? m.npcs[st.npc] : null;
        if (!st.npc) add("error", wst, interact ? "has no actor to interact with" : "has no actor to talk to", qk, st.id);
        else if (!m.npcs[st.npc]) add("error", wst, `actor '${st.npc}' is not one of the actors (${Object.keys(m.npcs).join(", ") || "none yet"})`, qk, st.id);
        else usedNpcs.add(st.npc);
        if (interact) {
          if (!(typeof st.interact === "string" && st.interact.trim())) add("error", wst, 'has no word for the prompt (what the player presses, e.g. "Pet")', qk, st.id);
          else if (st.interact.length > 40) add("warn", wst, "the prompt's word is long: the activate prompt shows a word or two", qk, st.id);
          if (st.say != null || st.reply != null) add("warn", wst, "an Interact start has no dialogue: its line and reply are not used", qk, st.id);
        } else {
          if (actor && isCreature(actor)) add("error", wst, `${actorLabel(m, st.npc)} is a creature: creatures have no dialogue menu in Skyrim, so the line never shows. Make it an Interact start`, qk, st.id);
          if (!(typeof st.say === "string" && st.say.trim())) add("error", wst, "has no line for the player to pick", qk, st.id);
          else if (st.say.length > 80) add("warn", wst, "the player's line is long: the dialogue menu shows about 80 characters", qk, st.id);
          if (!(typeof st.reply === "string" && st.reply.trim())) add("error", wst, "has no reply (what the actor answers)", qk, st.id);
          else if (st.reply.length > 1000) add("error", wst, "the reply is longer than 1000 characters", qk, st.id);
        }
        const w = st.when || {};
        for (const k of Object.keys(w)) if (!["stage", "quests", "hour", "follower", "flags", "pairing"].includes(k)) add("error", wst, `when: unknown field '${k}'`, qk, st.id);
        for (const c of list(w.stage)) {
          if (!CMP.test(String(c))) add("error", wst, `when.stage '${c}' is not a comparison like ">=20", "<40" or 10`, qk, st.id);
          else { const x = parseCmp(c); if (x.op === "==" && !seen.has(x.value)) add("warn", wst, `when.stage ${x.value}: the quest has no stage ${x.value}, so the line never shows`, qk, st.id); }
        }
        if (w.quests != null) {
          if (!isObj(w.quests)) add("error", wst, 'when.quests is not { "<quest>": ">=10" }', qk, st.id);
          else for (const [k, v] of Object.entries(w.quests)) {
            if (!m.quests[k] && !CHAR.test(k)) add("error", wst, `when.quests: '${k}' is not a quest of this pack (${qkeys.join(", ")}) or a form id "<plugin>|<6 hex>"`, qk, st.id);
            for (const c of list(v)) if (!CMP.test(String(c))) add("error", wst, `when.quests '${k}': '${c}' is not a comparison`, qk, st.id);
          }
        }
        if (w.hour != null) {
          const h = w.hour;
          if (!Array.isArray(h) || h.length !== 2 || !h.every((x) => typeof x === "number" && x >= 0 && x <= 24)) add("error", wst, "when.hour is not [from, to] with hours from 0 to 24", qk, st.id);
          else if (h[0] === h[1]) add("error", wst, "when.hour: from and to are the same hour, so the line never shows", qk, st.id);
        }
        if (w.follower != null && typeof w.follower !== "boolean") add("error", wst, "when.follower is not true or false", qk, st.id);
        if (w.flags != null) {
          if (!isObj(w.flags)) add("error", wst, 'when.flags is not { "<flag>": ">=1" }', qk, st.id);
          else for (const [k, v] of Object.entries(w.flags)) if (!CMP.test(String(v))) add("error", wst, `when.flags '${k}': '${v}' is not a comparison like ">=1" or 1`, qk, st.id);
        }
        const pairs = pairingsFor(actor);
        if (w.pairing != null && !pairs.includes(w.pairing))
          add("error", wst, actor && isCreature(actor) ? `when.pairing '${w.pairing}': ${actorLabel(m, st.npc)} is a creature, so Who is the player's sex: any, M or F`
            : CREATURE_PAIRINGS.includes(w.pairing) ? `when.pairing '${w.pairing}': ${actor ? npcName(m, st.npc) : "the actor"} is a human, so Who is one of ${PAIRINGS.join(", ")}`
            : `when.pairing '${w.pairing}' is not one of ${pairs.join(", ")}`, qk, st.id);
        else if (w.pairing && w.pairing !== "any" && !isCreature(actor) && isObj(m.npcs[st.npc]) && typeof m.npcs[st.npc].female === "boolean" && !pairSexes(w.pairing).includes(m.npcs[st.npc].female ? "F" : "M"))
          add("error", wst, `${npcName(m, st.npc)} is ${m.npcs[st.npc].female ? "a woman" : "a man"}, so "${PAIRING_WORDS[w.pairing]}" never happens with them: the line never shows`, qk, st.id);
        // the story, its versions and the pairing
        if (st.story != null && st.story !== "") {
          const s = scripts[st.story];
          if (!isObj(s)) add("error", wst, `story '${st.story}' is not in this pack` + (Object.keys(scripts).length ? ` (${Object.keys(scripts).slice(0, 12).join(", ")})` : ""), qk, st.id);
          else if (cc) {
            const e = cc.effective(scripts, s);
            const trig = e.trigger == null ? ["manual"] : list(e.trigger);
            if (trig.length && trig.every((t) => t === "test")) add("error", wst, `story '${st.story}' is a dev test (trigger "test"): a quest can't start it`, qk, st.id);
            const npc = m.npcs[st.npc];
            const sexes = pairSexes(w.pairing || "any");
            const npcSex = npc && npc.female === true ? "F" : npc && npc.female === false ? "M" : "";
            const sexWord = (x) => (x === "M" ? "male" : "female");
            if (npc && isCreature(npc)) {
              // the player (of the sex Who says, or either) with this creature, as the DLL seats them
              const type = actorType(npc), tw = typeWords(type).toLowerCase();
              const ps = w.pairing === "M" || w.pairing === "F" ? [w.pairing] : ["M", "F"];
              const miss = ps.filter((x) => !versionFor(scripts, st.story, x, npcSex || "*", type).id);
              if (miss.length === ps.length) add("warn", wst, `story '${st.story}' has no version for ${ps.length === 1 ? `a ${sexWord(ps[0])} player` : "a player"} with ${actorLabel(m, st.npc)} (a ${npcSex ? sexWord(npcSex) + " " : ""}${tw}): it would not play. Add a version (Stories, Who: Human + ${typeWords(type)}) or change Who`, qk, st.id);
              else if (miss.length === 1) add("warn", wst, `story '${st.story}' has no version for a ${sexWord(miss[0])} player with ${actorLabel(m, st.npc)}: the prompt shows for them, but the story would not play. Set Who, or add a version`, qk, st.id);
            } else if (sexes) {
              const player = sexes.length === 2 && npcSex ? (sexes[0] === npcSex ? sexes[1] : sexes[1] === npcSex ? sexes[0] : null) : sexes[0];
              // a pairing the actor can't be in is reported above
              if (!(npcSex && player == null)) {
                const tries = player ? [[player, npcSex]] : [[sexes[0], sexes[1]], [sexes[1], sexes[0]]];
                if (!tries.some(([a, b]) => versionFor(scripts, st.story, a, b).id)) add("warn", wst, `story '${st.story}' has no version for ${PAIRING_WORDS[w.pairing].toLowerCase()}: it would not play. Add a version (Stories, Who) or change Who`, qk, st.id);
              }
            } else {
              // anyone: each player sex should find a version with this NPC
              const miss = ["M", "F"].filter((ps) => !versionFor(scripts, st.story, ps, npcSex || "*").id);
              if (miss.length === 1) add("warn", wst, `story '${st.story}' has no version for a ${sexWord(miss[0])} player with ${npcName(m, st.npc)}: the ${interact ? "prompt" : "line"} shows for them, but the story would not play. Set Who, or add a version`, qk, st.id);
              else if (miss.length === 2 && npc) add("warn", wst, `story '${st.story}' has no version for a player with ${npcName(m, st.npc)} as a human: it would not play. If ${npcName(m, st.npc)} is a creature or in a creature form here, set the actor's kind (Actors)`, qk, st.id);
            }
            // a cast role that names another character can't bind to this NPC
            const cast = isObj(e.cast) ? e.cast : {};
            const ids = Object.values(cast).filter((r) => isObj(r) && typeof r.id === "string" && r.id !== "player" && !r.optional).map((r) => r.id.toLowerCase());
            if (npc && npc.id && ids.length && !ids.includes(npc.id.toLowerCase())) add("error", wst, `story '${st.story}' is written for ${ids.join(", ")} (its cast), not ${npcName(m, st.npc)} (${npc.id})`, qk, st.id);
            if (ids.length > 1) add("warn", wst, `story '${st.story}' has ${ids.length} named actors in its cast: a start brings only ${npcName(m, st.npc)}`, qk, st.id);
          }
        }
        const e = st.onEnd || {};
        for (const k of Object.keys(e)) if (!["stage", "complete", "quests", "flags"].includes(k)) add("error", wst, `onEnd: unknown field '${k}'`, qk, st.id);
        if (e.stage != null) {
          if (!Number.isInteger(e.stage) || !seen.has(e.stage)) add("error", wst, `onEnd.stage ${e.stage} is not a stage of this quest (${[...seen].join(", ")})`, qk, st.id);
          else setBy.add(e.stage);
        }
        if (e.complete != null && typeof e.complete !== "boolean") add("error", wst, "onEnd.complete is not true or false", qk, st.id);
        if (e.quests != null) {
          if (!isObj(e.quests)) add("error", wst, 'onEnd.quests is not { "<quest>": <stage> }', qk, st.id);
          else for (const [k, v] of Object.entries(e.quests)) {
            if (!m.quests[k]) add("error", wst, `onEnd.quests: '${k}' is not a quest of this pack`, qk, st.id);
            else if (!Number.isInteger(v) || !stageOf(m.quests[k], v)) add("error", wst, `onEnd.quests: quest '${k}' has no stage ${v}`, qk, st.id);
          }
        }
        if (e.flags != null) {
          if (!isObj(e.flags)) add("error", wst, 'onEnd.flags is not { "<flag>": 1 | "+1" | "-1" }', qk, st.id);
          else for (const [k, v] of Object.entries(e.flags)) if (!(Number.isInteger(v) || SETS.test(String(v)))) add("error", wst, `onEnd.flags '${k}': ${JSON.stringify(v)} is not a whole number or "+1" / "-1"`, qk, st.id);
        }
        if (!st.story && e.stage == null && !e.complete && !e.quests && !e.flags) add("warn", wst, interact ? "has no story and changes nothing: the prompt does nothing" : "has no story and changes nothing: the actor only answers", qk, st.id);
        if (st.refuse != null && typeof st.refuse !== "string") add("error", wst, "refuse is not text", qk, st.id);
        for (const k of Object.keys(st)) if (!["id", "npc", "say", "reply", "interact", "story", "refuse", "when", "onEnd", "fids"].includes(k)) add("warn", wst, `unknown field '${k}'`, qk, st.id);
      }
      // other quests' starts may move this one on too
      for (const q2 of Object.values(m.quests)) for (const st of (isObj(q2) && q2.starts) || []) if (isObj(st) && isObj(st.onEnd) && isObj(st.onEnd.quests) && st.onEnd.quests[qk] != null) setBy.add(st.onEnd.quests[qk]);
      for (const s of stagesOf(q)) if (!setBy.has(s.stage)) add("warn", `${wq} stage ${s.stage}`, "nothing moves the quest to this stage: give a start's \"After the story\" this stage", qk);
      if (q.startsWithGame === false && ![...Object.values(m.quests)].some((q2) => isObj(q2) && (q2.starts || []).some((st) => isObj(st) && isObj(st.onEnd) && isObj(st.onEnd.quests) && st.onEnd.quests[qk] != null)))
        add("warn", wq, "doesn't start with the game and no start of another quest sets its stage: it never starts", qk);
      if (q.starts.some(isInteract)) formCount += 1;
      if (!q.starts.length) add("warn", wq, "has no starts: nothing in game leads the player to it", qk);
    }
    for (const k of Object.keys(m.npcs)) if (!usedNpcs.has(k)) add("warn", `actor '${k}'`, "is not used by any start or objective", "", "");
    if (formCount > LAST_ID - FIRST_ID + 1) add("error", "quests.json", `needs ${formCount} records; a light plugin holds ${LAST_ID - FIRST_ID + 1}`);
    return done(items);
  }
  function done(items) {
    const errors = items.filter((i) => i.level === "error").length;
    return { items, errors, warnings: items.length - errors };
  }

  // ---------------------------------------------------------------- form ids
  /** gives every record a local form id (kept once given), every objective an index and every target an alias id.
      -> { model, changed } (a new model; the input is not changed). Throws when the light plugin's range is full. */
  function assignIds(model) {
    const m = normalize(model);
    const used = new Set();
    const take = (v) => { if (typeof v === "string" && FID.test(v)) used.add(parseInt(v, 16)); };
    for (const q of Object.values(m.quests)) {
      if (!isObj(q)) continue;
      if (isObj(q.fids)) Object.values(q.fids).forEach(take);
      for (const st of q.starts) if (isObj(st) && isObj(st.fids)) Object.values(st.fids).forEach(take);
    }
    let next = typeof m.nextFormId === "string" && FID.test(m.nextFormId) ? parseInt(m.nextFormId, 16) : FIRST_ID;
    if (next < FIRST_ID) next = FIRST_ID;
    let changed = false;
    const alloc = () => {
      while (used.has(next)) next++;
      if (next > LAST_ID) throw new Error("the light plugin's form ids (000800 to 000FFF) are all used");
      used.add(next); changed = true;
      return hex6(next++);
    };
    for (const q of Object.values(m.quests)) {
      if (!isObj(q)) continue;
      q.fids = isObj(q.fids) ? q.fids : {};
      for (const k of ["quest", "view"]) if (!(typeof q.fids[k] === "string" && FID.test(q.fids[k]))) q.fids[k] = alloc();
      // one perk per quest holds the entries of its Interact starts
      if (q.starts.some(isInteract) && !(typeof q.fids.perk === "string" && FID.test(q.fids.perk))) q.fids.perk = alloc();
      for (const st of q.starts) {
        if (!isObj(st)) continue;
        st.fids = isObj(st.fids) ? st.fids : {};
        // a start that changed kind keeps the ids it had (unused), so a save never sees them on other records
        for (const k of isInteract(st) ? ["effect", "spell"] : ["topic", "info", "branch"]) if (!(typeof st.fids[k] === "string" && FID.test(st.fids[k]))) st.fids[k] = alloc();
        const gated = isObj(st.when.flags) && Object.keys(st.when.flags).length;
        if (gated && !(typeof st.fids.gate === "string" && FID.test(st.fids.gate))) st.fids.gate = alloc();
      }
      // objectives: the index is kept; a new one takes the first free number from its stage on
      const idx = new Set();
      for (const s of q.stages) for (const o of (isObj(s) && s.objectives) || []) if (isObj(o) && Number.isInteger(o.index)) idx.add(o.index);
      for (const s of stagesOf(q)) for (const o of s.objectives) if (isObj(o) && !Number.isInteger(o.index)) {
        let n = s.stage; while (idx.has(n)) n++;
        o.index = n; idx.add(n); changed = true;
      }
      // aliases: one per actor an objective points at
      q.aliases = isObj(q.aliases) ? q.aliases : {};
      const ids = new Set(Object.values(q.aliases).filter(Number.isInteger));
      let na = 0;
      for (const s of stagesOf(q)) for (const o of s.objectives) if (isObj(o) && o.target && m.npcs[o.target] && !Number.isInteger(q.aliases[o.target])) {
        while (ids.has(na)) na++;
        q.aliases[o.target] = na; ids.add(na); changed = true;
      }
    }
    const nf = hex6(Math.max(next, ...[...used].map((x) => x + 1), FIRST_ID));
    if (m.nextFormId !== nf) { m.nextFormId = nf; changed = true; }
    return { model: m, changed };
  }

  // ---------------------------------------------------------------- the simulation
  /** a fresh game: quests that start with the game are at their first stage (the plugin's start-up stage) */
  function initial(model, opts) {
    const m = normalize(model);
    opts = opts || {};
    const state = { quests: {}, flags: clone(opts.flags || {}), hour: opts.hour == null ? 12 : opts.hour, playerSex: opts.playerSex || "M", followers: clone(opts.followers || {}), log: [] };
    for (const [qk, q] of Object.entries(m.quests)) {
      state.quests[qk] = { running: false, stage: 0, done: [], completed: false };
      if (q.startsWithGame !== false && firstStage(q) != null) setStage(m, state, qk, firstStage(q), "the quest starts with the game");
    }
    return state;
  }
  function setStage(m, state, qk, n, why) {
    const q = m.quests[qk], qs = state.quests[qk] || (state.quests[qk] = { running: false, stage: 0, done: [], completed: false });
    qs.running = true; qs.stage = n;
    if (!qs.done.includes(n)) qs.done.push(n);
    const s = stageOf(q, n);
    state.log.push(`${txt(q.title) || qk}: stage ${n}` + (why ? ` (${why})` : "") + (s && s.journal ? `: journal "${s.journal}"` : ""));
    if (s && s.complete && !qs.completed) { qs.completed = true; state.log.push(`${txt(q.title) || qk}: completed`); }
  }
  /** the value a condition reads in the simulation */
  function condValue(m, state, qk, st, c) {
    const npc = m.npcs[st.npc] || {};
    const npcSex = state.npcSex && state.npcSex[st.npc] ? state.npcSex[st.npc] : npc.female === true ? "F" : npc.female === false ? "M" : "F";
    switch (c.fn) {
      case "GetIsID": return 1;
      case "GetQuestRunning": { const k = isObj(c.param) ? c.param.quest : c.param; return state.quests[k] && state.quests[k].running ? 1 : 0; }
      case "GetDead": case "IsInCombat": return 0;
      case "GetPCIsSex": return (state.playerSex === "F" ? 1 : 0) === c.param ? 1 : 0;
      case "GetIsSex": return (npcSex === "F" ? 1 : 0) === c.param ? 1 : 0;
      case "GetStage": { const k = isObj(c.param) ? c.param.quest : c.param; const qs = state.quests[k]; return qs ? qs.stage : isObj(state.external) && state.external[k] != null ? +state.external[k] : 0; }
      case "GetCurrentTime": return +state.hour || 0;
      case "GetPlayerTeammate": return state.followers && state.followers[st.npc] ? 1 : 0;
      case "GetFactionRank": return state.followers && state.followers[st.npc] ? 0 : -1;
      case "GetGlobalValue": return gateValue(st, state.flags);
      default: return 0;
    }
  }
  /** every start of every quest: shown (its line is in the dialogue menu, or its prompt on the actor) or why not, and
      the version it would play. A quest that is not running shows neither. how: "talk" | "interact"; say: the line or
      the prompt's word */
  function available(model, state, ctx) {
    const m = normalize(model), out = [];
    ctx = ctx || {};
    for (const [qk, q] of Object.entries(m.quests)) {
      for (const st of q.starts) {
        if (!isObj(st)) continue;
        const qs = state.quests[qk];
        const r = qs && qs.running ? evalConditions(conditionsOf(m, qk, st), (c) => condValue(m, state, qk, st, c)) : { ok: false, failed: ["the quest is not running"] };
        const npc = m.npcs[st.npc] || {};
        const type = actorType(npc);
        const npcSex = npc.female === true ? "F" : npc.female === false ? "M" : type === "npc" ? "F" : "*";
        let version = null;
        if (st.story && ctx.scripts) { const v = versionFor(ctx.scripts, st.story, state.playerSex, npcSex, type); version = v.id ? { id: v.id } : { id: "", why: v.why }; }
        const interact = isInteract(st);
        out.push({ quest: qk, start: st.id, how: interact ? "interact" : "talk", npc: st.npc, npcName: npcName(m, st.npc), npcType: type, npcSex,
          say: interact ? st.interact : st.say, reply: interact ? "" : st.reply, story: st.story || "", shown: r.ok, why: r.failed, version });
      }
    }
    return out;
  }
  /** the player picks a start's line (or its prompt). result: "end" (the story reached its end), "stopped" (the scene
      ended first), "refused" (the story can't play: the actor says `refuse`). A start without a story applies its end
      at once.
      -> the new state (a copy); state.log gets what happened */
  function talk(model, state0, qk, startId, result) {
    const m = normalize(model), state = clone(state0);
    const q = m.quests[qk];
    const st = q && q.starts.find((x) => isObj(x) && x.id === startId);
    if (!st) throw new Error(`no start '${startId}' in quest '${qk}'`);
    if (isInteract(st)) state.log.push(`player: ${st.interact} (${npcName(m, st.npc)})`);
    else state.log.push(`player: "${st.say}"`, `${npcName(m, st.npc)}: "${st.reply}"`);
    if (st.story) {
      if (result === "refused") { state.log.push(`${npcName(m, st.npc)}: "${st.refuse || "Not now."}" (the story can't play now; nothing changes)`); return state; }
      if (result === "stopped") { state.log.push(`the story '${st.story}' stopped before its end: nothing changes, the line shows again`); return state; }
      state.log.push(`the story '${st.story}' plays to its end`);
    }
    applyEnd(m, state, qk, st);
    return state;
  }
  function applyEnd(m, state, qk, st) {
    const e = st.onEnd || {};
    if (isObj(e.flags)) for (const [k, v] of Object.entries(e.flags)) {
      const mm = typeof v === "string" && /^([+-])(\d+)$/.exec(v);
      state.flags[k] = mm ? (+state.flags[k] || 0) + (mm[1] === "-" ? -1 : 1) * +mm[2] : v;
      state.log.push(`flag ${k} = ${state.flags[k]}`);
    }
    if (e.stage != null) setStage(m, state, qk, e.stage, `after '${st.id}'`);
    if (isObj(e.quests)) for (const [k, n] of Object.entries(e.quests)) if (m.quests[k]) setStage(m, state, k, n, `after '${st.id}'`);
    if (e.complete) { const qs = state.quests[qk]; if (!qs.completed) { qs.completed = true; state.log.push(`${txt(m.quests[qk].title) || qk}: completed`); } }
  }
  /** an objective's state at a quest stage, the rule the DLL follows: shown from its stage on, done once the quest
      moves to any later stage (or completes). -> "hidden" | "shown" | "done" */
  function objectiveState(q, stageNo, objStage, completed) {
    const later = stagesOf(q).map((s) => s.stage).filter((n) => n > objStage);
    if (stageNo < objStage) return "hidden";
    if (completed || (later.length && stageNo >= later[0])) return "done";
    return "shown";
  }
  /** the journal: each quest the player has, its entries (newest last), its objectives */
  function journal(model, state) {
    const m = normalize(model), out = [];
    for (const [qk, q] of Object.entries(m.quests)) {
      const qs = state.quests[qk];
      if (!qs || !qs.running) continue;
      const entries = stagesOf(q).filter((s) => qs.done.includes(s.stage) && s.journal).map((s) => ({ stage: s.stage, text: s.journal }));
      const objectives = [];
      for (const s of stagesOf(q)) for (const o of s.objectives) {
        if (!isObj(o)) continue;
        const was = qs.done.includes(s.stage);
        const now = objectiveState(q, qs.stage, s.stage, qs.completed);
        if (!was || now === "hidden") continue;
        objectives.push({ text: o.text, target: o.target ? npcName(m, o.target) : "", state: now });
      }
      out.push({ quest: qk, title: txt(q.title), stage: qs.stage, completed: qs.completed, entries, objectives });
    }
    return out;
  }
  /** a start in plain words: "Talk to Jenassa (stage 10, 18:00-04:00, two women): story x, then stage 20",
      "Interact with Meeko: Pet (stage 10, a female player): story y" */
  function describe(model, qk, st) {
    const m = normalize(model), w = st.when || {}, e = st.onEnd || {}, bits = [];
    if (w.stage != null) bits.push("stage " + cmpList(w.stage).map(stageWords).join(" and "));
    if (Array.isArray(w.hour)) bits.push(`${hourWords(w.hour[0])}-${hourWords(w.hour[1])}`);
    if (w.follower) bits.push("as a follower");
    if (w.pairing === "M" || w.pairing === "F") bits.push(`a ${w.pairing === "F" ? "female" : "male"} player`);
    else if (w.pairing && w.pairing !== "any") bits.push(String(PAIRING_WORDS[w.pairing] || w.pairing).toLowerCase());
    if (isObj(w.flags) && Object.keys(w.flags).length) bits.push("flags " + Object.entries(w.flags).map(([k, v]) => `${k} ${v}`).join(", "));
    const then = [];
    if (e.stage != null) then.push("stage " + e.stage);
    if (e.complete) then.push("the quest completes");
    if (isObj(e.quests)) for (const [k, n] of Object.entries(e.quests)) then.push(`${k} stage ${n}`);
    if (isObj(e.flags)) then.push("flags " + Object.entries(e.flags).map(([k, v]) => `${k} ${v}`).join(", "));
    const head = isInteract(st) ? `Interact with ${actorLabel(m, st.npc)}: ${st.interact || "(no word yet)"}` : `Talk to ${npcName(m, st.npc)}`;
    return head + (bits.length ? ` (${bits.join(", ")})` : "") + (st.story ? `: story ${st.story}` : "") + (then.length ? `, then ${then.join(", ")}` : "");
  }
  /** the editor ids a plugin gets: a prefix from the plugin's name (letters and digits) */
  function edidPrefix(plugin) {
    const base = String(plugin || "MyQuests.esp").replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9]+/g, "");
    return (/^[A-Za-z]/.test(base) ? base : "Q" + base).slice(0, 40) || "OSVQuests";
  }
  const camel = (k) => String(k).split(/[-_]+/).map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join("");

  return { PAIRINGS, CREATURE_PAIRINGS, PAIRING_WORDS, TYPES, actorType, isCreature, isInteract, pairingsFor, actorLabel, guessType,
 KEY, CHAR, CMP, FID, PLUGIN, FOLLOWER_FACTION, FIRST_ID, LAST_ID,
    empty, normalize, stagesOf, firstStage, stageOf, parseCmp, compare, conditionsOf, evalConditions, gateValue, versionFor, pairSexes,
    check, assignIds, initial, available, talk, setStage, applyEnd, objectiveState, journal, describe, edidPrefix, camel, npcName, hex6 };
});
