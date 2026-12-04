/* Play mode's quest preview (docs/quests.md, "Try it"): the pack's quests as a new game would have them. The panel
   lists the lines the player could pick now and the prompts on actors (Interact starts), and why the others don't
   show; plays a start's story in the play host when its line or prompt is picked, with the version that fits the
   player and the actor (a creature in its type's slot), and when the story reaches its end applies the start's
   "after the story" (stage, completion, flags) and shows the journal. The rules are js/quest-core.js's, which the plugin's conditions and
   OStimVN.dll follow. Flags are the play session's (the Flags panel), so a story's `sets` count too. */
(function () {
  "use strict";
  const QC = window.QuestCore;
  let Store, H, ui, state = null, pending = null, opts = { playerSex: "M", hour: 20, followers: {} };
  const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
  const h = (...a) => BuildUtil.h(...a);
  const model = () => Store.quests(false);

  function fresh() {
    const m = model();
    state = m ? QC.initial(m, { playerSex: opts.playerSex, hour: opts.hour, flags: Object.assign({}, H.flags), followers: opts.followers }) : null;
    pending = null;
  }
  /** the session's flags are the quest state's flags */
  function syncIn() { if (state) { state.flags = Object.assign({}, H.flags); state.playerSex = opts.playerSex; state.hour = opts.hour; state.followers = Object.assign({}, opts.followers); } }
  function syncOut() { if (state) { H.flags = Object.assign({}, state.flags); if (ui.flagsChanged) ui.flagsChanged(); } }

  function talk(a) {
    const m = model(), q = m.quests[a.quest], st = q && q.starts.find((x) => x.id === a.start);
    if (!st) return;
    syncIn();
    if (!st.story) { state = QC.talk(m, state, a.quest, a.start, "end"); syncOut(); render(); return; }
    if (!a.version || !a.version.id) { state = QC.talk(m, state, a.quest, a.start, "refused"); render(); return; }
    // the story plays for the player and this actor, the version that fits them
    const npc = m.npcs[st.npc] || {};
    pending = { quest: a.quest, start: a.start, story: a.version.id };
    H.sexes = slotsFor(a, npc);
    if (H.names) { const s = Store.scripts()[a.version.id] || {}, cast = isObj(s.cast) ? Object.keys(s.cast) : []; for (const r of cast) if (r !== "player") H.names[r] = npc.name || H.names[r]; }
    render();
    Store.play(a.version.id, "");
  }
  /** the play host's pairing switch for the player and the actor: a human pair is [player, actor]; with a creature,
      the slots of the version that plays, the creature in its type's slot (the DLL seats it there) */
  function slotsFor(a, npc) {
    const type = QC.actorType(npc), sex = npc.female === false ? "M" : npc.female === true ? "F" : type === "npc" ? "F" : "*";
    const player = { type: "npc", sex: opts.playerSex }, actor = { type, sex };
    if (type === "npc") return [player, actor];
    const s = Store.scripts()[a.version.id];
    const sl = s && window.CheckCore ? CheckCore.pairingSlots(CheckCore.effective(Store.scripts(), s).pairing) : null;
    if (!sl || sl.length !== 2) return [player, actor];
    return sl[0].type === type && sl[1].type !== type ? [actor, player] : [player, actor];
  }
  /** the story on screen ended: completed (its end beat) or not (the scene ended first) */
  function ended(completed) {
    if (!pending || !state) return;
    const m = model(), p = pending;
    pending = null;
    syncIn();
    state = QC.talk(m, state, p.quest, p.start, completed ? "end" : "stopped");
    syncOut();
    ui.log(`quest preview: '${p.start}' ${completed ? "reached its end: " + (QC.describe(m, p.quest, m.quests[p.quest].starts.find((x) => x.id === p.start)) || "") : "stopped early: nothing changes"}`, "event");
    open();
  }

  function render() {
    const body = ui.body;
    BuildUtil.clear(body);
    const m = model();
    if (!m || !Object.keys(m.quests).length) {
      body.append(h("p", { text: "This mod has no quests yet. Make one in Quests." }), h("button", { text: "Open Quests", onclick: () => Store.setMode("quest") }));
      return;
    }
    if (!state) fresh();
    const sexSel = h("select", { "aria-label": "Player" }, new Option("Man", "M"), new Option("Woman", "F"));
    sexSel.value = opts.playerSex;
    sexSel.onchange = () => { opts.playerSex = sexSel.value; render(); };
    const hour = h("input", { type: "number", class: "num", min: 0, max: 23, value: opts.hour, "aria-label": "Hour" });
    hour.onchange = () => { const v = Math.max(0, Math.min(23, parseInt(hour.value, 10) || 0)); opts.hour = v; render(); };
    const fol = Object.entries(m.npcs).map(([k, n]) => {
      const cb = h("input", { type: "checkbox", checked: !!opts.followers[k] });
      cb.onchange = () => { if (cb.checked) opts.followers[k] = true; else delete opts.followers[k]; render(); };
      return h("label", { class: "row" }, cb, ` ${n.name || k} follows the player`);
    });
    const restart = h("button", { text: "New game", title: "Every quest back to how a new game starts it (flags stay: reset them in the Flags panel)" });
    restart.onclick = () => { fresh(); render(); };
    body.append(h("div", { class: "row" }, "Player ", sexSel, " Hour ", hour, h("span", { class: "dim", text: "(0-23)" }), restart), ...fol);
    syncIn();
    if (pending) {
      const done = h("button", { class: "primary", text: "It reached its end" }), stop = h("button", { text: "It stopped early" });
      done.onclick = () => ended(true); stop.onclick = () => ended(false);
      body.append(h("div", { class: "pl-qwait" }, h("p", { text: `Playing '${pending.story}'. When it reaches its end the start's "after the story" applies. If the page can't get there, say what happened:` }), h("div", { class: "row" }, done, stop)));
    }
    body.append(h("h4", { text: "Lines to pick, and prompts on actors" }));
    const av = QC.available(m, state, { scripts: Store.scripts() });
    for (const a of av) {
      const interact = a.how === "interact";
      const box = h("div", { class: "pl-qline " + (a.shown ? "on" : "off") + (ui.focus && ui.focus.quest === a.quest && ui.focus.start === a.start ? " sel" : "") },
        h("div", {}, h("b", { text: a.npcName + ": " }), h("span", { class: "say", text: interact ? `[${a.say || "…"}] (a prompt on ${a.npcName})` : `"${a.say || "…"}"` })),
        h("div", { class: "why", text: a.shown ? (a.story ? (a.version && a.version.id ? `plays ${a.version.id}` : `the story has no version for them: ${interact ? "a notice says no" : "they refuse"}`) : interact ? "no story: only the end applies" : "no story: the reply is all") : "doesn't show: " + a.why.join("; ") }));
      if (a.shown) {
        const b = h("button", { class: "primary", text: interact ? a.say || "Interact" : "Talk", disabled: !!pending, title: interact ? `Look at ${a.npcName} and press the prompt` : `Talk to ${a.npcName} and pick the line` });

        b.onclick = () => talk(a);
        box.append(b);
      }
      body.append(box);
    }
    body.append(h("h4", { text: "Journal" }));
    const j = QC.journal(m, state);
    if (!j.length) body.append(h("p", { class: "dim", text: "No quest has started." }));
    for (const q of j) {
      body.append(h("div", { class: "pl-qj" },
        h("div", { class: "t" + (q.completed ? " done" : ""), text: `${q.title} (stage ${q.stage}${q.completed ? ", completed" : ""})` }),
        ...q.entries.map((e) => h("div", { class: "e", text: e.text })),
        ...q.objectives.map((o) => h("div", { class: "o " + o.state, text: (o.state === "done" ? "✓ " : "• ") + o.text + (o.target ? ` (marker: ${o.target})` : "") }))));
    }
    const fl = Object.entries(state.flags);
    if (fl.length) body.append(h("h4", { text: "Flags" }), h("p", { class: "dim", text: fl.map(([k, v]) => `${k} = ${v}`).join(", ") }));
    body.append(h("h4", { text: "What happened" }), h("div", { class: "pl-qlog" }, ...state.log.slice(-40).map((l) => h("div", { text: l }))));
  }

  function open(quest, start) {
    if (quest) ui.focus = { quest, start };
    ui.panel.hidden = false; ui.button.setAttribute("aria-pressed", "true");
    if (ui.others) ui.others();
    render();
    Store.emit("quest-preview", { quest: quest || "", start: start || "" });
  }

  window.PlayQuest = {
    /** u: { button, panel, body, close, log, flagsChanged, others } from play.js */
    init(store, host, u) {
      Store = store; H = host; ui = u;
      ui.button.onclick = () => { if (ui.panel.hidden) open(); else { ui.panel.hidden = true; ui.button.setAttribute("aria-pressed", "false"); } };
      ui.close.onclick = () => { ui.panel.hidden = true; ui.button.setAttribute("aria-pressed", "false"); };
      Store.on("pack", () => { state = null; pending = null; opts.followers = {}; if (!ui.panel.hidden) render(); });
      Store.on("quests", () => { state = null; pending = null; });
    },
    open,
    /** the play host's events (play.js hooks.onEvent): the story's end */
    onEvent(a) { if (pending && a && a.kind === "end") ended(!!a.completed); },
    /** the scene ended from outside before the story's end */
    onEnded() { if (pending) ended(false); },
    state: () => state,
  };
})();
