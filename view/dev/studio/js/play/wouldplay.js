/* Play mode: "would it play?" (docs/reviews/authoring-gaps.md B1). The checks the DLL runs before a script plays
   (dll/src/Scripts.cpp: the load-time "off" marks, Evaluate and Choose; dll/papyrus/OStimVN.psc CheckScript), run
   where the Studio can: the cast bound to the actors typed in the play toolbar, the version picked for the pairing
   switch's sexes, the scenes the Studio's scene list has, and `requires` against the session's flags and a few game
   state toggles (WouldPlay.game). Requirements the Studio can't see (quest stages, globals, ranks, items, distance,
   perk conditions, furniture) are toggles that pass by default.
   WouldPlay.check({ scripts, storyId, actors: [{ role, name, id, sex, type }], playerSex, playerType, flags, known(sceneId) -> bool,
                     sceneNote(id), scenes, spelled })
     An actor's `type` is OStim's actor type in lower case (default "npc"); `sex` is "M", "F" or "" (unknown, fits both).
     Pairings (docs/versions.md sections 2 and 3) are compared slot by slot on type and sex (CheckCore.slotFits); details
     name them in words ("Woman + Troll"). `spelled` (optional): lower-case type -> file spelling, for those words.
     -> { ok, reason, detail, version, route, routeLabel, routes: [{ key, label, on, ok, reason, detail, version, stage,
          versions: [{ id, why, detail }] }], toggles: [...] }
     The top-level verdict is one route's (`route`, `routeLabel`): the first that plays, else the one that got furthest.
   `reason` is the key the game gives (CheckScript, OStimVN.log): cast, actors, sexes, invalid, scenes, busy, quest,
   global, not-follower, rank, item, hour, flags, nearby, where, condition, no-<furniture>, test. Plain script. */
(function () {
  "use strict";
  const W = window.WouldPlay = {
    // the Studio's stand-in for the game: hour of day, busy actors, and requirements it can't evaluate (key -> passes)
    game: { hour: 12, busy: false, pass: {} },
  };
  const CC = () => window.CheckCore;
  const INHERITED = ["title", "trigger", "priority", "cast", "requires", "setup", "sets"];
  // slots in words: "Man + Woman", "Woman + Troll" (a scene's or the actors' slots: "Anyone" for an unknown sex)
  let spelledNow;
  const words = (slots) => slots.map((x) => CC().slotName({ type: (x && x.type) || "npc", sex: (x && x.sex) || "*" }, spelledNow)).join(" + ");
  const pairWords = (p) => CC().pairingName(p, spelledNow);

  /** the DLL's Compare: "[op]number", a bare number is == */
  function compare(v, cond) {
    let s = typeof cond === "string" ? cond : JSON.stringify(cond);
    s = String(s).replace(/\s+/g, "");
    let op = "==";
    for (const o of [">=", "<=", "==", "!=", ">", "<"]) if (s.startsWith(o)) { op = o; s = s.slice(o.length); break; }
    const n = parseFloat(s);
    if (!isFinite(n)) return false;
    return op === ">=" ? v >= n : op === "<=" ? v <= n : op === ">" ? v > n : op === "<" ? v < n : op === "!=" ? v !== n : v === n;
  }
  W.compare = compare;
  const triggersOf = (s) => (s.trigger == null ? ["manual"] : [].concat(s.trigger).filter((t) => typeof t === "string"));
  W.triggersOf = triggersOf;

  W.requirementsOf = function (s) {
    const out = s && s.requires ? [s.requires] : [];
    for (const b of Object.values((s && s.beats) || {})) {
      if (!b) continue;
      for (const list of [b.say, b.choices, b.next]) {
        if (Array.isArray(list)) for (const x of list) if (x && x.requires) out.push(x.requires);
      }
    }
    return out;
  };
  /** every requirement of a script the Studio can't evaluate, as toggles: [{ key, label }] (WouldPlay.game.pass[key]) */
  W.toggles = function (s) {
    const rq = (s && s.requires) || {}, out = [];
    for (const [f, c] of Object.entries(rq.quest || {})) out.push({ key: "quest|" + f, label: `quest ${f} stage ${c}` });
    for (const [f, c] of Object.entries(rq.global || {})) out.push({ key: "global|" + f, label: `global ${f} ${c}` });
    if (rq.follower != null) [].concat(rq.follower).forEach((r) => out.push({ key: "follower|" + r, label: `${r} is a follower` }));
    for (const [r, c] of Object.entries(rq.rank || {})) out.push({ key: "rank|" + r, label: `${r}'s relationship rank ${c}` });
    for (const [f, n] of Object.entries(rq.item || {})) out.push({ key: "item|" + f, label: `the player carries ${n} × ${f}` });
    for (const [r, d] of Object.entries(rq.nearby || {})) out.push({ key: "nearby|" + r, label: `${r} is within ${d} units` });
    if (rq.where != null && typeof rq.where === "object") out.push({ key: "where", label: `the player is ${whereLabel(rq.where)}` });
    if (rq.condition != null) out.push({ key: "condition|" + rq.condition, label: `the conditions of perk ${rq.condition} pass` });
    const fur = furnitureOf(s);
    if (fur) out.push({ key: "furniture|" + fur, label: `a ${fur} is near (OStim's furniture search)` });
    return out;
  };
  /** requires.where in words: "at an inn or a city, indoors, not sneaking" */
  function whereLabel(w) {
    const out = [];
    if (Array.isArray(w.places) && w.places.length) out.push("at " + w.places.join(" or "));
    if (w.indoors != null) out.push(w.indoors ? "indoors" : "outdoors");
    for (const k of ["sneaking", "riding", "fighting"]) if (w[k] != null) out.push((w[k] ? "" : "not ") + k);
    if (w.weather) out.push("in " + w.weather + " weather");
    return out.join(", ") || "anywhere";
  }
  function furnitureOf(s) {
    const rq = (s && s.requires) || {}, f = s && s.setup && s.setup.furniture;
    if (typeof rq.furniture === "string" && rq.furniture) return rq.furniture;
    return f && typeof f === "object" && f.required && typeof f.type === "string" ? f.type : "";
  }
  const passes = (key) => W.game.pass[key] !== false;

  function effective(scripts, id) {
    const s = scripts[id];
    if (!s || typeof s !== "object") return null;
    const main = typeof s.versionOf === "string" ? scripts[s.versionOf] : null;
    const out = Object.assign({}, s);
    if (main && typeof main === "object") for (const k of INHERITED) if (out[k] === undefined && main[k] !== undefined) out[k] = main[k];
    return out;
  }

  /** the load-time "off" mark of a script, as the DLL sets it: invalid (pairing, versionOf) or scenes (a beat's scene
      not installed with no installed fallback, or a scene that doesn't fit the pairing) */
  function offOf(scripts, id, o) {
    const s = scripts[id];
    const perr = CC().pairingError(s.pairing);
    if (perr) return { why: "invalid", detail: `pairing ${JSON.stringify(s.pairing)}: ${perr}` };
    if (s.versionOf != null) {
      const m = scripts[s.versionOf];
      const bad = typeof s.versionOf !== "string" || !m ? "names no script" : s.versionOf === id ? "names itself" : m.versionOf != null ? "names a version, not a main script" : "";
      if (bad) return { why: "invalid", detail: `versionOf '${s.versionOf}' ${bad}` };
    }
    // the pairing seated in the first scene's slot order (any order fits that one), as the DLL does at load
    const e = effective(scripts, id), p = e.pairing == null ? null : CC().seatedSlots(scripts, scripts[id], o.scenes);
    for (const [bid, b] of Object.entries(e.beats || {})) {
      if (!b || typeof b !== "object" || !b.scene) continue;
      const alts = b.fallback == null ? [] : [].concat(b.fallback).filter((x) => typeof x === "string");
      let scene = b.scene;
      if (!o.known(scene)) {
        const fb = alts.find(o.known);
        if (!fb) return { why: "scenes", detail: `beat '${bid}': scene '${b.scene}' ${o.sceneNote(b.scene)}` + (alts.length ? `, and no stand-in (${alts.join(", ")}) is` : ", and it has no stand-in") };
        scene = fb;
      }
      if (!p) continue;
      for (const x of [b.scene].concat(alts)) {
        const sl = CC().sceneSlots(o.scenes[x]);
        if (!sl.length) continue;
        if (sl.length !== p.length) return { why: "scenes", detail: `beat '${bid}': scene '${x}' has ${sl.length} actors; this version is for ${pairWords(p)}` };
        if (!p.every((w, i) => CC().slotFits(w, sl[i]))) return { why: "scenes", detail: `beat '${bid}': scene '${x}' takes ${words(sl)}; this version is for ${pairWords(p)}` };
      }
    }
    return null;
  }

  function requiresWhy(s, roles, o) {
    const rq = s.requires;
    if (rq === undefined) return null;
    if (!rq || typeof rq !== "object" || Array.isArray(rq)) return { why: "invalid", detail: "requires must be an object" };
    const game = o.game || W.game;
    const passes = (key) => game.pass[key] !== false;
    for (const [f, c] of Object.entries(rq.quest || {})) if (!passes("quest|" + f)) return { why: "quest", detail: `quest ${f}: its stage is not ${c} (game state)` };
    for (const [f, c] of Object.entries(rq.global || {})) if (!passes("global|" + f)) return { why: "global", detail: `global ${f} is not ${c} (game state)` };
    if (rq.follower != null) for (const r of [].concat(rq.follower)) if (!roles[r] || !passes("follower|" + r)) return { why: "not-follower", detail: roles[r] ? `${r} is not a follower (game state)` : `'${r}' is not in the scene` };
    for (const [r, c] of Object.entries(rq.rank || {})) if (!roles[r] || !passes("rank|" + r)) return { why: "rank", detail: roles[r] ? `${r}'s relationship rank is not ${c} (game state)` : `'${r}' is not in the scene` };
    for (const [f, n] of Object.entries(rq.item || {})) if (!passes("item|" + f)) return { why: "item", detail: `the player doesn't carry ${n} × ${f} (game state)` };
    if (Array.isArray(rq.hour) && rq.hour.length === 2 && rq.hour.every((x) => typeof x === "number")) {
      const [from, to] = rq.hour, h = +game.hour;
      const inside = from <= to ? h >= from && h < to : h >= from || h < to;
      if (!inside) return { why: "hour", detail: `the hour is ${h}; the script wants [${from}, ${to})` };
    }
    for (const [k, c] of Object.entries(rq.flags || {})) {
      const v = +(o.flags[k] || 0);
      if (!compare(v, c)) return { why: "flags", detail: `flag '${k}' is ${v}; the script wants ${typeof c === "string" ? c : "== " + c}` };
    }
    for (const [r] of Object.entries(rq.nearby || {})) if (!passes("nearby|" + r)) return { why: "nearby", detail: `${r} is not near (game state)` };
    if (rq.where != null && typeof rq.where === "object" && !(o.whereFits ? o.whereFits(rq.where) : passes("where"))) return { why: "where", detail: `the player is not ${whereLabel(rq.where)} (game state)` };
    if (rq.condition != null && !passes("condition|" + rq.condition)) return { why: "condition", detail: `the conditions of perk ${rq.condition} fail (game state)` };
    return null;
  }

  W.requirementsPass = (requires, roles, flags, context) =>
    (!requires || !Object.hasOwn(requires, "furniture")) &&
    !requiresWhy({ requires }, roles, Object.assign({}, context, { flags }));

  /** one version against the actors (the DLL's Evaluate): { why, stage, detail, order, roles }. The actors are the player
      and o.actors, in that order (as a mod passes them); for a new thread CheckCore.seatOrder seats them as the DLL does
      (pairing, start scene slots, setup.dominant, setup.positions, the given order), and the cast is bound once on that
      given order (the roles keep their actors in any slot) */
  function evaluate(scripts, id, o, newThread) {
    if (!scripts[id]) return { why: "unknown-script", stage: 0, detail: `no script '${id}'` };
    const s = effective(scripts, id), off = offOf(scripts, id, o);
    if (off && off.why === "invalid") return Object.assign({ stage: 3 }, off);
    const all = [{ player: true, role: "player", id: "player", sex: o.playerSex, type: o.playerType }].concat(o.actors);
    const p = s.pairing == null ? null : CC().seatedSlots(scripts, scripts[id], o.scenes);
    const st = CC().startScene(s, o.scenes), sd = st ? CC().findScene(o.scenes, st) : null, sl = sd ? CC().sceneSlots(sd[1]) : [];
    const r = CC().seatOrder(s, all, { pairing: p, start: sl.length ? sl : null, newThread });
    if (r.why === "cast") return { why: "cast", stage: 0, detail: r.detail };
    if (r.why === "actors") return { why: "actors", stage: 1, detail: p ? `${pairWords(p)} needs ${p.length} actors; the scene has ${all.length}` : `the start scene '${st}' is for ${sl.length} actor${sl.length > 1 ? "s" : ""}; there are ${all.length}` };
    if (r.why) {
      const them = `the actors (${words(all)})`, it = `this version (${p ? pairWords(p) : "its start scene '" + st + "', " + words(sl)})`;
      // a running scene (the Play list) keeps its slots: the Studio takes the player first, then the actors as listed.
      // When another order fits, the game's answer depends on the running scene's slots: rank it above a plain mismatch
      if (!newThread && !CC().seatOrder(s, all, { pairing: p, start: sl.length ? sl : null, newThread: true }).why)
        return { why: "sexes", stage: 2.5, detail: `${them} fit ${it} only in another slot order; the Play list keeps the running scene's slots (checked here: the player first, then the actors as listed)` };
      return { why: "sexes", stage: 2, detail: `${them} don't fit ${it} in any order` };
    }
    const roles = {};
    for (const [k, i] of Object.entries(r.roles)) roles[k] = i >= 0 ? all[i] : { player: true };
    if (off) return Object.assign({ stage: 3 }, off);
    if (newThread && W.game.busy) return { why: "busy", stage: 3, detail: "an actor is already in an OStim scene (game state)" };
    const rq = requiresWhy(s, roles, o);
    if (rq) return Object.assign({ stage: 3 }, rq);
    return { why: "", stage: 4, detail: "", order: r.order.map((i) => all[i]), roles };
  }
  /** a story or one version (the DLL's Choose): the first version, in file order, that passes (each tried in full before
      the next), leaving out `except` (versions whose furniture is missing); else the reason of the one that got furthest
      (the first of those in file order): a version that fits the actors but fails a requirement (flags, hour...) beats
      one whose actors don't fit. `versions`: each version tried, with its first failing check ({ id, why, detail }) */
  function choose(scripts, id, o, newThread, except) {
    if (!scripts[id]) return { id: "", why: "unknown-script", detail: `no script '${id}'`, stage: 0, versions: [] };
    const cands = (scripts[id].versionOf != null ? [id] : [id].concat(Object.keys(scripts).filter((k) => scripts[k] && scripts[k].versionOf === id))).filter((c) => !(except && except.has(c)));
    let best = { stage: -1 };
    const versions = [];
    for (const c of cands) {
      const e = evaluate(scripts, c, o, newThread);
      versions.push({ id: c, why: e.why, detail: e.detail });
      if (!e.why) return { id: c, why: "", detail: "", stage: 4, order: e.order, roles: e.roles, versions };
      if (e.stage > best.stage) best = Object.assign({ id: c }, e);
    }
    return { id: "", why: best.why || "unknown-script", detail: best.detail || "", stage: Math.max(0, best.stage), version: best.id, versions };
  }
  /** the toggles of a story and its versions' own required furniture, once each */
  function togglesOf(scripts, id) {
    const out = [], keys = new Set();
    for (const v of [id].concat(Object.keys(scripts).filter((k) => scripts[k] && scripts[k].versionOf === id))) {
      const s = effective(scripts, v);
      const toggles = W.toggles(s);
      for (const requires of W.requirementsOf(s)) toggles.push(...W.toggles({ requires }));
      for (const t of toggles) if (!keys.has(t.key)) { keys.add(t.key); out.push(t); }
    }
    return out;
  }
  W.evaluate = evaluate;
  W.choose = choose;

  W.check = function (o) {
    o = Object.assign({ flags: {}, actors: [], scenes: {}, playerType: "npc", known: () => true, sceneNote: () => "is not installed" }, o);
    spelledNow = o.spelled;
    const scripts = o.scripts, id = o.storyId;
    const main = id;   // a story id tries its versions; a version id only that version (as in game)
    const s = effective(scripts, main);
    if (!s) return { ok: false, reason: "unknown-script", detail: `no script '${id}'`, routes: [], version: "" };
    const tr = triggersOf(s), testOnly = tr.length > 0 && tr.every((t) => t === "test");
    const route = (key, label, on, newThread, extra, furniture) => {
      // a version whose required furniture is not near: the next one that plays is tried (OStimVN.psc FurnishedVersion)
      const except = new Set();
      let c = choose(scripts, main, o, newThread, except), miss = null;
      while (furniture && !c.why && (miss = furnitureCheck(c.id))) { except.add(c.id); const n = choose(scripts, main, o, newThread, except); if (n.why) break; c = n; miss = null; }
      // version: the one that plays, else the one the reason is about; versions: each version's first failing check
      let r = { key, label, on, roles: c.roles, ok: !c.why, reason: c.why, detail: c.detail, version: c.id || c.version || "", stage: c.stage, versions: c.versions || [] };
      if (r.ok && extra) { const x = extra(); if (x) r = Object.assign(r, { ok: false, reason: x.why, detail: x.detail, stage: 3 }); }
      if (r.ok && miss) r = Object.assign(r, { ok: false, reason: miss.why, detail: miss.detail, stage: 3 });
      return r;
    };
    // the version's own required furniture (requires.furniture, or setup.furniture with required)
    const furnitureCheck = (vid) => { const f = furnitureOf(effective(scripts, vid)); return f && !passes("furniture|" + f) ? { why: "no-" + f, detail: `no ${f} near (game state)` } : null; };
    const start = s.beats && s.start && s.beats[s.start] && s.beats[s.start].scene;   // trigger "scene" matches the start beat's own
    const routes = [
      route("manual", "Play list (the overlay's Play button)", tr.includes("manual"), false),
      route("scene", start ? `Starts by itself in ${start}` : "Starts by itself (needs a start scene)", tr.includes("scene"), false, () => (start ? null : { why: "scenes", detail: "trigger \"scene\" needs a scene on the start beat" })),
      route("quest", "A mod starts it (StartScript / CheckScript)", true, true,
        () => (testOnly ? { why: "test", detail: "a dev test script: only OSVTest / OSVCall start it" } : null), true),
      route("test", "Dev test (OSVTest / OSVCall)", tr.includes("test"), true, null, true),
    ];
    // the verdict: the first route the script has that plays, else the route that got furthest (the first of those):
    // "flags" on one route says more than "sexes" on another. `route` / `routeLabel` name the route the verdict is from
    const mine = routes.filter((r) => r.on);
    const pick = mine.find((r) => r.ok) || mine.reduce((a, r) => (!a || r.stage > a.stage ? r : a), null) ||
      { key: "", label: "", ok: false, reason: "trigger", detail: `trigger ${JSON.stringify(s.trigger)}: no known trigger`, version: "" };
    return { ok: pick.ok, reason: pick.reason, detail: pick.detail, route: pick.key, routeLabel: pick.label, version: pick.version, roles: pick.roles, routes, triggers: tr, toggles: togglesOf(scripts, main) };
  };
})();
