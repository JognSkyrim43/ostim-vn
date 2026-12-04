/* Play mode (docs/studio-plan.md): the real overlay page (/index.html?studio=1) in an iframe over the 3D stage
   (js/stage3d.js), with js/play/host.js standing in for the DLL. The toolbar picks the script and the beat to start
   from, restarts and ends the scene, and names the cast. Before a script plays, "would it play?" (js/play/wouldplay.js)
   runs the DLL's checks with the actors typed in the cast fields, the pairing switch and the game state set in the
   check panel; when the game would not play it, the reason shows with "Play anyway". Plain script; registers
   window.PlayMode for main.js. */
(function () {
  "use strict";
  const H = window.PlayHost;
  const STAGE_URL = new URL("../stage3d.js", document.currentScript.src).href;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let Store, root, $ = {}, frame = null, stageReady = null, pending = null, lastBeat = "", editedHint = false, verdict = null;
  const logs = [];

  function text(t) {
    if (t == null) return "";
    if (typeof t !== "object") return String(t);
    const l = Store.state.lang;
    return String(t[l] != null ? t[l] : t.en != null ? t.en : t[Object.keys(t)[0]] || "");
  }

  // ---------------------------------------------------------------- DOM
  function build(el) {
    el.classList.add("pl");
    el.innerHTML = `
      <div class="pl-bar">
        <label title="The story to play">Story <select data-k="script"></select></label>
        <label title="The scene step the story starts at">Start at <select data-k="beat"></select></label>
        <label title="Who the actors are, in actor order (setup.positions): men, women, or a creature a version is written for. The version of the story that fits them plays, as in game; the mannequins follow (blue for men, warm for women, grey-green with a label for creatures).">Who <select data-k="pairing"></select></label>
        <span class="pl-place" data-k="place" title="Where the story happens (Place in the story card, setup.furniture). The 3D preview draws a scene's furniture as a box."></span>
        <button type="button" data-k="restart" title="Start the script again (unsaved edits included)">Restart</button>
        <button type="button" data-k="end" title="End the scene from outside the page, as OStim would">End scene</button>
        <span class="pl-cast" data-k="cast" title="The actors in the scene, by cast role. Clear a name to leave that actor out; type another character's name to test the cast check."></span>
        <button type="button" class="pl-verdict" data-k="check" aria-pressed="false" title="Would the game play this script with these actors and this game state? (the DLL's checks)">Would it play?</button>
        <label title="A scene step whose scene is not in the scene list plays its fallback, as the DLL does when the animation pack is missing"><input type="checkbox" data-k="standins"> Use stand-in scenes</label>
        <span class="pl-status" data-k="status"></span>
        <button type="button" data-k="flagsbtn" aria-pressed="false" title="OStim VN flags written by sets in this session; they carry over to the next play">Flags</button>
        <button type="button" data-k="questbtn" aria-pressed="false" title="The mod's quests as a new game has them: pick a line, play its story, see the journal (Quests makes them)">Quests</button>
        <button type="button" data-k="cam" title="Reset the camera">Camera</button>
        <button type="button" data-k="logbtn" aria-pressed="false">Log</button>
      </div>
      <div class="pl-view" data-k="view">
        <div class="pl-stage" data-k="stage"></div>
        <div class="pl-cursor" data-k="cursorHint" hidden>The mouse turns the camera. <button type="button" data-k="cursorBack">Back to the page</button> <span>(Esc)</span></div>
        <div class="pl-ended" data-k="ended" hidden><p data-k="endedText">The scene ended.</p><p class="pl-why" data-k="endedWhy" hidden></p>
          <button type="button" data-k="restart2">Restart</button> <button type="button" data-k="anyway" hidden>Play anyway</button> <button type="button" data-k="whyBtn" hidden>Game state</button></div>
        <aside class="pl-check" data-k="checkPanel" hidden><div class="pl-log-head">Would it play? <button type="button" data-k="checkClose" aria-label="Close">×</button></div><div class="pl-check-body" data-k="checkBody"></div></aside>
        <aside class="pl-quest" data-k="quest" hidden><div class="pl-log-head">Quests (a new game) <button type="button" data-k="questClose" aria-label="Close">×</button></div><div class="pl-quest-body" data-k="questBody"></div></aside>
        <aside class="pl-flags" data-k="flags" hidden><div class="pl-log-head">Flags (this session) <button type="button" data-k="flagsreset">Reset</button></div><div class="pl-log-body" data-k="flagsbody"></div></aside>
        <aside class="pl-log" data-k="log" hidden><div class="pl-log-head">Log <button type="button" data-k="logclear">Clear</button></div><div class="pl-log-body" data-k="logbody"></div></aside>
      </div>`;
    el.querySelectorAll("[data-k]").forEach((n) => { $[n.dataset.k] = n; });
  }

  // ---------------------------------------------------------------- pickers, cast, status
  // stories: main scripts; their versions are picked by the pairing switch (docs/versions.md)
  const mainOf = (id) => { const all = Store.scripts(), s = all[id]; return s && typeof s.versionOf === "string" && all[s.versionOf] ? s.versionOf : id; };
  const versionsOf = (id) => { const all = Store.scripts(); return [id].concat(Object.keys(all).filter((k) => all[k] && all[k].versionOf === id)); };
  const effOf = (id) => { const all = Store.scripts(); return all[id] ? CheckCore.effective(all, all[id]) : null; };
  /** a script's pairing (letters or a slot list, with the main script's filled in), or null */
  const pairingOf = (id) => { const all = Store.scripts(); const p = all[id] && window.CheckCore ? CheckCore.effective(all, all[id]).pairing : null; return p == null || p === "" ? null : p; };
  const spelled = () => H.spelled();
  /** a pairing in words: "Man + Woman", "Woman + Troll" */
  const pairName = (p) => CheckCore.pairingName(p, spelled());
  function fillScripts() {
    const all = Store.scripts(), cur = mainOf(H.version && H.version.asked ? H.version.asked : H.scriptId || Store.state.scriptId);
    const mains = Object.keys(all).filter((id) => mainOf(id) === id);
    const html = mains.map((id) => {
      const ps = versionsOf(id).map(pairingOf).filter((p) => p != null).map(pairName);
      return `<option value="${esc(id)}" title="Story id: ${esc(id)}">${all[id] && all[id].title ? esc(text(all[id].title)) : esc(id)}${ps.length ? " (" + esc(ps.join(", ")) + ")" : ""}</option>`;
    }).join("") || `<option value="">(no stories: trigger lines only)</option>`;
    if ($.script.innerHTML !== html) $.script.innerHTML = html;
    $.script.value = all[cur] ? cur : mains[0] || "";
    fillPairing(); fillBeats();
  }
  // the pairing switch: for the story's actor count every Man / Woman combination, plus one option per version whose
  // pairing has a creature slot ("Woman + Troll"), plus "As the scene says". H.sexes holds the slots of the pick.
  let pairingFor = "", pairOpts = [];
  function roleWord(s, r) { return r === "player" ? "Player" : H.names[r] || (H.roles(s).length ? H.defaultName(s, r) : cap(r)); }
  const cap = (x) => String(x).charAt(0).toUpperCase() + String(x).slice(1);
  function pairingOptions(id) {
    const s = Store.scripts()[id], CC = window.CheckCore;
    if (!s || !CC) return [];
    // each actor count the story's versions have (a solo version and a pair one: both), the main story's first
    const orders = {};
    versionsOf(id).forEach((v) => { const e = effOf(v), o = e && H.order(e); if (o && !orders[o.length]) orders[o.length] = { s: e, order: o }; });
    const sp = spelled(), out = [];
    const add = (slots) => {
      const key = CC.pairingKey(slots), at = orders[slots.length];
      if (!at || out.some((o) => o.key === key)) return;
      out.push({ key, slots, label: CC.pairingName(slots, sp), title: at.order.map((r, i) => `${roleWord(at.s, r)}: ${CC.slotName(slots[i], sp)}`).join(", ") });
    };
    for (const { order } of Object.values(orders)) { const n = order.length; if (n <= 4) for (let k = 0; k < 1 << n; k++) add(order.map((_, i) => ({ type: "npc", sex: (k >> (n - 1 - i)) & 1 ? "F" : "M" }))); }
    for (const v of versionsOf(id)) {
      const sl = CC.pairingSlots(pairingOf(v));
      // a person slot with "any" sex is played as a man here; a creature keeps its sex ("*" fits both)
      if (sl && sl.some((x) => x.type !== "npc")) add(sl.map((x) => (x.type === "npc" && x.sex === "*" ? { type: "npc", sex: "M" } : x)));
    }
    return out;
  }
  function fillPairing() {
    const id = $.script.value, s = Store.scripts()[id];
    if (!s) { $.pairing.innerHTML = ""; H.sexes = null; pairOpts = []; return; }
    pairOpts = pairingOptions(id);
    const html = `<option value="">As the scene's slots say</option>` + pairOpts.map((o) => `<option value="${esc(o.key)}" title="${esc(o.title)}">${esc(o.label)}</option>`).join("");
    if ($.pairing.innerHTML !== html) $.pairing.innerHTML = html;
    if (pairingFor !== id) {
      // a new story: the first option its main script fits
      pairingFor = id;
      const p = pairingOf(id), o = p != null ? pairOpts.find((x) => CheckCore.fitsAnyOrder(p, x.slots)) : null;
      H.sexes = o ? o.slots.map((x) => Object.assign({}, x)) : null;
    }
    const cur = H.toSlots(H.sexes), key = cur ? CheckCore.pairingKey(cur) : "";
    const o = pairOpts.find((x) => x.key === key);
    $.pairing.value = o ? o.key : "";
    $.pairing.title = o ? o.title : "The actors' sexes come from the scene's slots";
  }
  /** the switch's slots that make a version play: the first option its pairing fits */
  function sexesFor(versionId) {
    const p = pairingOf(versionId), s = Store.scripts()[mainOf(versionId)];
    if (p == null || !s) return H.sexes;
    const o = pairingOptions(mainOf(versionId)).find((x) => CheckCore.fitsAnyOrder(p, x.slots));
    return o ? o.slots.map((x) => Object.assign({}, x)) : H.sexes;
  }
  function fillBeats() {
    const playing = H.version && H.version.id && mainOf(H.version.id) === $.script.value ? H.version.id : $.script.value;
    const s = Store.scripts()[playing];
    const beats = (s && s.beats) || {};
    const fur = s && window.CheckCore ? ((CheckCore.effective(Store.scripts(), s) || s).setup || {}).furniture : undefined;
    $.place.textContent = s && window.BuildUtil ? "Place: " + BuildUtil.placeName(fur) : "";
    const html = `<option value="">The start (${esc((s && s.start) || "-")})</option>` +
      Object.keys(beats).map((b) => `<option value="${esc(b)}" title="${esc(beats[b].scene || "")}">${esc(b)}</option>`).join("");
    if ($.beat.innerHTML !== html) $.beat.innerHTML = html;
    $.beat.value = playing === H.scriptId && beats[H.startBeat] ? H.startBeat : "";
  }
  // the cast fields: one per actor of the story (H.order), filled with the names typed so far
  /** the script whose actors the pairing switch stands for: of the story's versions, the first with as many actors as
      the switch has slots (a story may have a solo version and a pair one), else the script itself */
  function actorScript(id) {
    const pick = H.toSlots(H.sexes);
    if (pick && id) for (const v of versionsOf(mainOf(id))) { const e = effOf(v); if (e && H.order(e).length === pick.length) return e; }
    return effOf(id);
  }
  function nameFor(s, r) {
    if (H.names[r] != null) return H.names[r];
    const x = r !== "player" && H.slotOf(s, r);
    if (x && x.type !== "npc") return CheckCore.typeName(x.type, spelled());
    return r === "player" ? "Player" : !H.roles(s).length ? (r === "partner" ? "Lydia" : H.defaultName(s, r)) : H.defaultName(s, r);
  }
  let castFor = "";
  function renderCast(id) {
    id = id || H.scriptId || $.script.value;
    const s = actorScript(id), list = H.order(s);
    const key = id + "|" + list.join(",") + "|" + (H.toSlots(H.sexes) ? CheckCore.pairingKey(H.toSlots(H.sexes)) : "");
    if (castFor === key && $.cast.children.length) return;
    castFor = key;
    $.cast.innerHTML = list.map((r) => {
      const c = s && s.cast && s.cast[r], tip = r === "player" ? "The player" : c && c.id ? `Cast role '${r}': the character ${c.id}${c.optional ? " (optional)" : ""}` : `Cast role '${r}': any actor`;
      return `<label title="${esc(tip)}">${esc(r)} <input data-role="${esc(r)}" value="${esc(nameFor(s, r))}" size="9" ${r === "player" ? "" : 'placeholder="(not there)"'}></label>`;
    }).join("");
  }

  // ---------------------------------------------------------------- would it play? (js/play/wouldplay.js)
  /** the actors the cast fields name, as the check takes them: { role, name, id, sex, type } (the player apart; type
      "npc" for people). Sex and type come from the pairing switch, else from the start scene's slots */
  function castActors(id) {
    const s = actorScript(id); if (!s) return { actors: [], playerSex: "", playerType: "npc" };
    const order = H.order(s);
    const start = s.beats && s.beats[s.start] && s.beats[s.start].scene;
    const scene = start ? CheckCore.sceneSlots((Store.state.scenes || {})[start]) : [];
    const pick = H.toSlots(H.sexes);
    const slotAt = (i) => (pick && pick.length === order.length ? pick[i] : scene.length === order.length ? scene[i] : { type: "npc", sex: "*" });
    const sexAt = (i) => { const x = slotAt(i).sex; return x === "*" ? "" : x; };
    const typeAt = (i) => slotAt(i).type || "npc";
    const actors = [];
    order.forEach((r, i) => {
      if (r === "player") return;
      const name = String(nameFor(s, r) || "").trim();
      if (!name) return;
      const cid = s.cast && s.cast[r] && s.cast[r].id;
      let aid = "";
      if (cid && (name.toLowerCase() === String(cid).toLowerCase() || name.toLowerCase() === String(H.defaultName(s, r)).toLowerCase())) aid = cid;
      else aid = H.idOfName(name) || "typed:" + name.toLowerCase();
      actors.push({ role: r, name, id: aid, sex: sexAt(i), type: typeAt(i) });
    });
    const pi = order.indexOf("player");
    return { actors, playerSex: pi < 0 ? "" : sexAt(pi), playerType: pi < 0 ? "npc" : typeAt(pi) };
  }
  function sceneKnown(id) { return !!(Store.state.scenes || {})[id] || !!(window.__playStage && window.__playStage.has && window.__playStage.has(id)); }
  function sceneNote(id) {
    const st = window.BuildUtil && BuildUtil.sceneState ? BuildUtil.sceneState(id) : "unknown";
    const near = st === "missing" && BuildUtil.typo ? BuildUtil.typo(id) : null;
    return st === "missing" ? "is not a base OStim scene" + (near && near.length ? ` (a typo of ${near.join(" or ")}?)` : "")
      : "is not in the Studio's scene list (exported previews and base OStim; with the game running, the game's list), so in game it counts as not installed unless an animation pack has it";
  }
  function check(id) {
    id = id || $.script.value;
    if (!id || !Store.scripts()[id]) { verdict = null; renderVerdict(); return null; }
    const ids = [];
    for (const sc of Object.values(Store.scripts())) for (const b of Object.values((sc && sc.beats) || {})) if (b) ids.push(b.scene, ...[].concat(b.fallback == null ? [] : b.fallback));
    if (window.BuildUtil && BuildUtil.askScenes) BuildUtil.askScenes(ids);
    const ca = castActors(id);
    verdict = WouldPlay.check({ scripts: Store.scripts(), storyId: id, actors: ca.actors, playerSex: ca.playerSex, playerType: ca.playerType, flags: H.flags || {}, spelled: spelled(),
      scenes: Store.state.scenes || {}, known: sceneKnown, sceneNote });
    verdict.storyId = id;
    renderVerdict();
    return verdict;
  }
  const REASON_TEXT = { cast: "the cast doesn't fit the actors", actors: "wrong number of actors", sexes: "the actors don't fit any version", requirements: "OStim's actor requirements of the start scene", invalid: "the script is broken (versionOf or pairing)",
    scenes: "a scene is missing or doesn't fit", busy: "an actor is busy", quest: "a quest stage", global: "a global", "not-follower": "not a follower", rank: "relationship rank",
    item: "an item", hour: "the hour", flags: "a flag", nearby: "not near", condition: "perk conditions", test: "dev test only", trigger: "no trigger", "unknown-script": "no such script" };
  /** a version in words: "Woman + Troll" (its pairing), or its id when it has none */
  const versionWords = (vid) => { const p = pairingOf(vid); return p != null ? pairName(p) : vid; };
  const reasonText = (r) => REASON_TEXT[r] || (/^no-/.test(r) ? "no " + r.slice(3) + " near" : r);
  function renderVerdict() {
    const v = verdict;
    $.check.classList.toggle("ok", !!(v && v.ok)); $.check.classList.toggle("bad", !!(v && !v.ok));
    $.check.textContent = !v ? "Would it play?" : v.ok ? "Would play" : `Off in game: ${v.reason}`;
    $.check.title = !v ? "" : v.ok ? "The game would play it with these actors and this game state" : `In game: "${v.reason}" (${reasonText(v.reason)}): ${v.detail}`;
    if (!$.checkPanel.hidden) renderCheckPanel();
    // the "would not play" box follows the game state as it changes
    if (!$.ended.hidden && blockedId && v && v.storyId === blockedId) {
      if (v.ok) { $.endedText.textContent = `In game '${v.storyId}' would play now.`; $.endedWhy.hidden = true; $.anyway.hidden = true; $.whyBtn.hidden = true; $.restart2.hidden = false; }
      else { $.anyway.hidden = false; $.whyBtn.hidden = false; $.restart2.hidden = true; $.endedText.textContent = `In game '${v.storyId}' would not play: "${v.reason}" (${reasonText(v.reason)}).`; $.endedWhy.textContent = v.detail || ""; $.endedWhy.hidden = !v.detail; }
    }
  }
  let blockedId = "";
  function renderCheckPanel() {
    const v = verdict, b = $.checkBody;
    // redrawn on every change: keep the focused field focused
    const fk = document.activeElement && b.contains(document.activeElement) ? document.activeElement.dataset.fk : "";
    b.textContent = "";
    if (!v) { b.innerHTML = `<p class="dim">No script picked.</p>`; return; }
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const head = el("p", "pl-v " + (v.ok ? "ok" : "bad"), v.ok ? `In game it plays${v.version && v.version !== v.storyId ? " (version " + versionWords(v.version) + ")" : ""}.` : `In game it doesn't play: "${v.reason}", ${reasonText(v.reason)}.`);
    b.append(head);
    if (!v.ok && v.detail) b.append(el("p", "pl-d", v.detail + (v.routeLabel ? ` (${v.routeLabel})` : "")));
    const ul = el("ul", "pl-routes");
    v.routes.forEach((r) => {
      const li = el("li", r.on ? (r.ok ? "ok" : "bad") : "off");
      li.append(el("span", "lbl", r.label), el("span", "res", !r.on ? (r.key === "test" ? "not a test script" : "not a trigger of this script") : r.ok ? "yes" + (r.version && r.version !== v.storyId ? " (" + versionWords(r.version) + ")" : "") : `no: "${r.reason}"`));
      if (r.on && !r.ok && r.detail && r.key !== v.route) li.title = r.detail;
      ul.append(li);
    });
    b.append(ul);
    // game state
    b.append(el("h4", "", "Game state"));
    const ca = castActors(v.storyId);
    const who = (type, sex) => (type === "npc" && !sex ? "" : CheckCore.slotName({ type, sex: sex || "*" }, spelled()));
    const whoP = who(ca.playerType, ca.playerSex);
    b.append(el("p", "dim", "Actors: Player" + (whoP ? " (" + whoP + ")" : "") + ca.actors.map((a) => {
      const kind = who(a.type, a.sex);
      const w = [kind.toLowerCase() === String(a.name).toLowerCase() ? "" : kind, /^typed:|^studio:/.test(a.id) ? "" : a.id].filter(Boolean).join(", ");
      return `, ${a.name}${w ? " (" + w + ")" : ""}`;
    }).join("") +
      ". Change them in the cast fields and with Pairing; clear a name to leave that actor out."));
    const row = (label, input) => { const l = el("label", "pl-gs"); l.append(input, el("span", "", label)); return l; };
    const hour = Object.assign(el("input"), { type: "number", min: 0, max: 24, step: 0.5, value: WouldPlay.game.hour, className: "num" });
    hour.dataset.fk = "hour";
    hour.oninput = () => { WouldPlay.game.hour = Math.max(0, Math.min(24, +hour.value || 0)); check(v.storyId); };
    const hl = el("label", "pl-gs"); hl.append(el("span", "", "Hour of day"), hour); b.append(hl);
    const busy = Object.assign(el("input"), { type: "checkbox", checked: !!WouldPlay.game.busy });
    busy.dataset.fk = "busy";
    busy.onchange = () => { WouldPlay.game.busy = busy.checked; check(v.storyId); };
    b.append(row("An actor is already in an OStim scene (busy; only a mod's start checks it)", busy));
    (v.toggles || []).forEach((t) => {
      const c = Object.assign(el("input"), { type: "checkbox", checked: WouldPlay.game.pass[t.key] !== false });
      c.dataset.fk = "t:" + t.key;
      c.onchange = () => { WouldPlay.game.pass[t.key] = c.checked; check(v.storyId); };
      b.append(row(t.label, c));
    });
    // flags: the ones the script reads, and the session's
    b.append(el("h4", "", "Flags"));
    const s = effOf(v.storyId), want = (s && s.requires && s.requires.flags) || {};
    b.append(flagEditor(Object.keys(want), (k) => (want[k] != null ? "wants " + want[k] : "")));
    const foot = el("div", "pl-check-foot");
    const go = el("button", v.ok ? "" : "primary", v.ok ? "Restart" : "Play anyway");
    go.type = "button"; go.onclick = () => (v.ok ? restart() : schedule($.script.value, $.beat.value, true));
    foot.append(go);
    b.append(foot);
    if (fk) { const n = [...b.querySelectorAll("[data-fk]")].find((x) => x.dataset.fk === fk); if (n) n.focus(); }
  }
  /** an editable list of flags (H.flags): the given names first, then every flag set this session; + a new one */
  function flagEditor(names, hint) {
    const box = document.createElement("div"); box.className = "pl-flagedit";
    const keys = [...new Set(names.concat(Object.keys(H.flags || {})))];
    const changed = () => { if (verdict) check(verdict.storyId); renderFlags(); };
    keys.forEach((k) => {
      const l = document.createElement("label");
      const inp = Object.assign(document.createElement("input"), { type: "number", step: 1, value: H.flags[k] != null ? H.flags[k] : "", placeholder: "0" });
      inp.dataset.fk = "f:" + k; inp.setAttribute("aria-label", "Flag " + k);
      inp.oninput = () => { if (inp.value === "") delete H.flags[k]; else H.flags[k] = Math.trunc(+inp.value); if (verdict) check(verdict.storyId); };
      inp.onchange = changed;
      const c = document.createElement("code"); c.textContent = k;
      const h = document.createElement("span"); h.className = "dim"; h.textContent = hint ? hint(k) : "";
      l.append(c, inp, h); box.append(l);
    });
    const add = document.createElement("form");
    add.className = "pl-flagadd";
    add.innerHTML = `<input name="k" placeholder="flag name" aria-label="New flag name"><input name="v" type="number" step="1" value="1" aria-label="Value"><button type="submit">Set</button>`;
    add.onsubmit = (e) => { e.preventDefault(); const k = add.k.value.trim(); if (!k) return; H.flags[k] = Math.trunc(+add.v.value || 0); changed(); };
    box.append(add);
    if (!keys.length) { const p = document.createElement("p"); p.className = "dim"; p.textContent = "No flags yet. Choices, scene steps and story ends with \"sets\" write them; they stay for the next play until Reset."; box.prepend(p); }
    return box;
  }
  function renderStatus() {
    const st = H.st;
    if (!st) { $.status.textContent = ""; return; }
    const sc = (Store.state.scenes || {})[st.sceneId];
    const parts = [];
    parts.push((st.name || st.sceneId) + (st.transition ? " (transition)" : "") + (st.preview ? "" : " · no preview"));
    if (st.maxSpeed > 0) parts.push(`speed ${(st.speed | 0) + 1}/${st.maxSpeed + 1}`);
    if (st.auto) parts.push("OStim auto");
    if (lastBeat) parts.push("beat " + lastBeat);
    if (!st.active) parts.push("ended");
    if (H.version && H.version.id && H.version.id !== mainOf(H.version.id)) parts.push("version " + versionWords(H.version.id));
    if (editedHint) parts.push("edited: Restart to play the changes");
    $.status.textContent = parts.join(" · ");
    $.status.title = st.sceneId + (sc && sc.pack ? " (" + sc.pack + ")" : "");
    $.status.classList.toggle("edited", editedHint);
  }

  // ---------------------------------------------------------------- log
  function log(msg, level) {
    logs.push({ t: new Date().toTimeString().slice(0, 8), msg: String(msg), level: level || "info" });
    if (logs.length > 400) logs.splice(0, logs.length - 400);
    if (level === "error") console.warn("play:", msg);
    if (!$.log.hidden) renderLog();
    $.logbtn.textContent = "Log" + (logs.some((l) => l.level === "error" && !l.seen) ? " !" : "");
  }
  function renderLog() {
    $.logbody.innerHTML = logs.slice(-200).map((l) => { l.seen = true; return `<div class="${esc(l.level)}"><time>${l.t}</time> ${esc(l.msg)}</div>`; }).join("");
    $.logbody.scrollTop = $.logbody.scrollHeight;
    $.logbtn.textContent = "Log";
  }

  // ---------------------------------------------------------------- sessions
  function schedule(scriptId, beatId, force) {
    const first = !pending;
    pending = { scriptId, beatId, force: !!force };
    if (first) setTimeout(() => { const p = pending; pending = null; start(p.scriptId, p.beatId, p.force); }, 0);
  }
  function blocked(scriptId, v) {
    blockedId = scriptId;
    $.ended.hidden = false;
    $.endedText.textContent = `In game '${scriptId}' would not play: "${v.reason}" (${reasonText(v.reason)}).`;
    $.endedWhy.textContent = v.detail || ""; $.endedWhy.hidden = !v.detail;
    $.anyway.hidden = false; $.whyBtn.hidden = false; $.restart2.hidden = true;
    renderStatus();
  }
  async function start(scriptId, beatId, force) {
    await stageReady;
    $.ended.hidden = true; lastBeat = ""; editedHint = false;
    $.anyway.hidden = true; $.whyBtn.hidden = true; $.restart2.hidden = false; $.endedWhy.hidden = true;
    blockedId = "";
    H.drop();
    if (frame) { frame.remove(); frame = null; }
    await H.loadCharNames();
    if (scriptId) { renderCast(scriptId); const v = check(scriptId); if (v && !v.ok && !force) { log(`would not play in game: ${v.reason}: ${v.detail} (Play anyway plays it)`, "error"); fillScripts(); blocked(scriptId, v); return; } }
    if (force) log("play anyway: the game's checks are skipped");
    const st = await H.start(scriptId, beatId, force);
    if (!st) {
      if (H.version && H.version.reason && H.version.asked === scriptId) {
        fillScripts();
        $.ended.hidden = false;
        blocked(scriptId, { reason: H.version.reason, detail: `No version of '${mainOf(scriptId)}' fits ${H.slotsName(H.sexes) || "these actors"}. Pick another pairing, or add a version.` });
      }
      return;   // or a newer start came in
    }
    fillScripts(); renderCast(H.scriptId);
    frame = document.createElement("iframe");
    frame.className = "pl-page"; frame.title = "OStim VN overlay";
    H.attach(frame);
    frame.src = "/index.html?studio=1&lang=" + encodeURIComponent(Store.state.lang || "en");
    $.view.insertBefore(frame, $.cursorHint);
    renderStatus();
  }
  function restart() { schedule($.script.value, $.beat.value); }

  function renderFlags() {
    const ent = Object.entries(H.flags || {});
    $.flagsbtn.textContent = ent.length ? `Flags (${ent.length})` : "Flags";
    if ($.flags.hidden) return;
    $.flagsbody.textContent = "";
    $.flagsbody.append(flagEditor([]));
  }
  const hooks = {
    log: (msg, level) => { log(msg, level); if (/^sets: |^flags reset/.test(msg)) renderFlags(); },
    changed: renderStatus,
    onEvent(a) { if (a.kind === "beat") lastBeat = a.beat || ""; renderStatus(); if (window.PlayQuest) PlayQuest.onEvent(a); },
    ended() {
      if (window.PlayQuest) PlayQuest.onEnded();
      $.ended.hidden = false;
      $.endedText.textContent = lastBeat ? `The scene ended (last scene step: ${lastBeat}).` : "The scene ended.";
      if (frame) frame.hidden = true;   // in game the view hides when the thread ends
      renderStatus();
    },
    cursor(on) {
      if (frame) frame.classList.toggle("look", !on);
      $.cursorHint.hidden = on;
    },
  };

  // ---------------------------------------------------------------- init
  window.PlayMode = {
    init(store, el) {
      Store = store; root = el;
      build(el);
      H.init(Store, hooks);
      if (window.PlayQuest) PlayQuest.init(Store, H, { button: $.questbtn, panel: $.quest, body: $.questBody, close: $.questClose, log,
        flagsChanged: renderFlags, others: () => { $.flags.hidden = true; $.checkPanel.hidden = true; $.check.setAttribute("aria-pressed", "false"); $.flagsbtn.setAttribute("aria-pressed", "false"); } });
      else $.questbtn.hidden = true;
      $.standins.checked = H.standIns;
      stageReady = import(STAGE_URL)
        .then((m) => m.createStage($.stage, { base: "/anim/", onError: (msg) => log("stage: " + msg, "error") }))
        .then((s) => { H.setStage(s); s.setVisible(Store.state.mode === "play"); window.__playStage = s; return s; })
        .catch((e) => { log("3D stage unavailable: " + (e.message || e) + " (scenes show as placeholders)", "error"); return null; });

      $.script.onchange = () => { Store.select($.script.value); $.beat.value = ""; renderCast($.script.value); restart(); };
      $.beat.onchange = restart;
      $.restart.onclick = restart;
      $.restart2.onclick = restart;
      $.pairing.onchange = () => {
        const o = pairOpts.find((x) => x.key === $.pairing.value);
        H.sexes = o ? o.slots.map((x) => Object.assign({}, x)) : null;
        $.pairing.title = o ? o.title : "";
        renderCast($.script.value); check(); restart();
      };
      const hideQuest = () => { $.quest.hidden = true; $.questbtn.setAttribute("aria-pressed", "false"); };
      $.flagsbtn.onclick = () => { $.flags.hidden = !$.flags.hidden; $.flagsbtn.setAttribute("aria-pressed", String(!$.flags.hidden)); if (!$.flags.hidden) { $.checkPanel.hidden = true; hideQuest(); } renderFlags(); };
      $.flagsreset.onclick = () => { H.resetFlags(); renderFlags(); check(); };
      $.check.onclick = () => { $.checkPanel.hidden = !$.checkPanel.hidden; $.check.setAttribute("aria-pressed", String(!$.checkPanel.hidden)); if (!$.checkPanel.hidden) { $.flags.hidden = true; hideQuest(); check(); } };
      $.checkClose.onclick = () => { $.checkPanel.hidden = true; $.check.setAttribute("aria-pressed", "false"); };
      $.anyway.onclick = () => schedule($.script.value, $.beat.value, true);
      $.whyBtn.onclick = () => { $.checkPanel.hidden = false; $.check.setAttribute("aria-pressed", "true"); $.flags.hidden = true; check(); };
      if (window.BuildUtil && BuildUtil.onAsked) BuildUtil.onAsked.push(() => { if (Store.state.mode === "play") check(); });
      $.end.onclick = () => H.stop("studio: End scene");
      $.standins.onchange = () => { H.standIns = $.standins.checked; restart(); };
      $.cam.onclick = () => stageReady.then((s) => s && s.resetCamera());
      $.logbtn.onclick = () => { $.log.hidden = !$.log.hidden; $.logbtn.setAttribute("aria-pressed", String(!$.log.hidden)); if (!$.log.hidden) renderLog(); };
      $.logclear.onclick = () => { logs.length = 0; renderLog(); };
      $.cast.addEventListener("input", (e) => { const r = e.target.dataset && e.target.dataset.role; if (r) { H.rename(r, e.target.value); check(); } });
      $.cursorBack.onclick = () => H.setCursor(true);
      addEventListener("keydown", (e) => { if (e.key === "Escape" && Store.state.mode === "play" && H.st && !H.st.cursor) H.setCursor(true); });

      Store.on("mode", (m) => {
        stageReady.then((s) => s && s.setVisible(m === "play"));
        if (m === "play" && !H.st && Store.state.pack) schedule(Store.state.scriptId, "");
      });
      Store.on("play", (p) => {
        // "Play" on a version: set the pairing switch so that version is the one the game would pick
        const m = mainOf(p.scriptId);
        if (m !== p.scriptId) { pairingFor = m; H.sexes = sexesFor(p.scriptId); }
        schedule(p.scriptId, p.beatId || "");
      });
      Store.on("pack", () => {
        H.drop(); if (frame) { frame.remove(); frame = null; }
        H.scriptId = ""; H.startBeat = ""; lastBeat = "";
        fillScripts(); renderStatus();
        if (Store.state.mode === "play") schedule(Store.state.scriptId || $.script.value, "");
      });
      Store.on("script", () => { if (!H.st) fillScripts(); });
      Store.on("change", (d) => {
        fillScripts();
        if (Store.state.mode === "play") check();
        if (H.st && d && d.scriptId === H.scriptId) { editedHint = true; renderStatus(); }
        H.event("scripts");   // the page takes the scripts again (the story on screen keeps its copy until Restart)
      });
      Store.on("lang", (l) => { H.setLang(l); fillScripts(); });
      Store.on("scenes", () => { if (H.st) renderStatus(); });
    },
    // for tests and the console
    host: H,
    restart: (scriptId, beatId, force) => schedule(scriptId != null ? scriptId : $.script.value, beatId || "", force),
    check: (id) => check(id),
    verdict: () => verdict,
    frame: () => frame,
    logs: () => logs.slice(),
  };
})();
