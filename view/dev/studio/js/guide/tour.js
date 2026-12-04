/* The tutorial: coach marks over the real Studio ("Step 3 of 9", Skip step, Resume later, Exit tutorial). A step
   finishes when you do the thing it asks, not with a Next button. The steps are data, one file per path
   (js/guide/steps-hand.js, js/guide/steps-ai.js: window.OsvTourSteps[path]); this file only runs them.
   A step: { id, title, text (string | (ctx) -> string), body?(ctx) -> Node, wide?, target? (css | () -> Element),
             go?(ctx) (takes you to the place), start?(ctx), done(ctx) -> bool, action?: { label, run(ctx) }, final? }
   ctx: { Store, data (kept with the progress), base (set at the step's start), events: { name: count since start } }.
   Progress is kept in Prefs "tour": { path, step, data }, so Resume later and the next launch continue there.
   window.Tour: start(path), resume(), exit(), later(), active(), onChange(fn). */
(function () {
  "use strict";
  const U = () => window.BuildUtil;
  const h = (...a) => U().h(...a);
  const EVENTS = ["pack", "change", "quests", "mode", "play", "script", "beat", "saved", "exported", "installed", "ai-call", "quest-preview", "mod-created", "follow-ai", "packs"];
  let Store, cur = null, ring = null, card = null, timer = 0, doneTimer = 0;
  const listeners = [];

  const steps = (path) => (window.OsvTourSteps && OsvTourSteps[path]) || [];
  const save = () => Prefs.set({ tour: cur ? { path: cur.path, step: cur.i, data: cur.ctx.data } : null });
  const changed = () => listeners.forEach((fn) => { try { fn(cur); } catch (e) { console.error(e); } });

  function target(step) {
    const t = typeof step.target === "function" ? step.target(cur.ctx) : step.target ? document.querySelector(step.target) : null;
    if (!t || !t.isConnected) return null;
    const r = t.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    for (let el = t; el; el = el.parentElement) if (el.hidden) return null;
    return t;
  }

  function enter(i) {
    clearTimeout(doneTimer);
    const list = steps(cur.path);
    if (i >= list.length) { finish(); return; }
    cur.i = i;
    const step = list[i];
    cur.ctx.base = {}; cur.ctx.events = {}; cur.ctx.justDone = false;
    try { if (step.start) step.start(cur.ctx); } catch (e) { console.error(e); }
    cur.already = !step.final && safeDone(step);
    save(); render(); changed();
    if (cur.already) doneTimer = setTimeout(() => { if (cur && cur.i === i) enter(i + 1); }, 1600);
    else if (step.go && !target(step)) { try { step.go(cur.ctx); } catch (e) { console.error(e); } }
  }
  function safeDone(step) { try { return !!step.done(cur.ctx); } catch (e) { return false; } }

  function check() {
    if (!cur || cur.hidden || cur.already || cur.ctx.justDone) { place(); return; }
    const step = steps(cur.path)[cur.i];
    if (step && !step.final && safeDone(step)) {
      cur.ctx.justDone = true;
      render();
      const at = cur.i;
      doneTimer = setTimeout(() => { if (cur && cur.i === at) enter(at + 1); }, 900);
      return;
    }
    // a step's words and its "Show me" depend on where you are: redraw the card when they change
    if (sig(step) !== cur.sig) render(); else place();
  }
  function sig(step) {
    try { return (typeof step.text === "function" ? step.text(cur.ctx) : "") + "|" + !!target(step) + "|" + !!step.action; } catch (e) { return ""; }
  }

  function finish() {
    const path = cur.path;
    cur = null; save(); hide(); changed();
    Prefs.set({ tourDone: Object.assign({}, Prefs.get("tourDone", {}), { [path]: true }) });
  }

  // ---------------------------------------------------------------- the coach mark and its card
  function hide() { if (ring) ring.hidden = true; if (card) card.hidden = true; }
  function render() {
    if (!cur || cur.hidden) { hide(); return; }
    const list = steps(cur.path), step = list[cur.i], ctx = cur.ctx;
    cur.sig = sig(step);
    if (!ring) { ring = h("div", { class: "tour-ring", "aria-hidden": "true" }); document.body.append(ring); }
    if (!card) { card = h("section", { class: "tour-card", role: "dialog", "aria-live": "polite", "aria-label": "Guide" }); document.body.append(card); }
    card.hidden = false;
    U().clear(card);
    const text = typeof step.text === "function" ? step.text(ctx) : step.text;
    const state = ctx.justDone ? h("p", { class: "tour-ok", text: "✓ Done" }) : cur.already ? h("p", { class: "tour-ok", text: "✓ Already done" }) : null;
    const foot = h("div", { class: "tour-foot" });
    if (!step.final) {
      if (step.action && !ctx.justDone) foot.append(h("button", { class: "primary", text: step.action.label, onclick: () => { step.action.run(ctx); check(); } }));
      if (step.go && !target(step)) foot.append(h("button", { text: step.goLabel || "Show me", title: "Take me to the place", onclick: () => { step.go(ctx); setTimeout(place, 60); } }));
      foot.append(h("span", { class: "tour-break" }),
        h("button", { class: "quiet", text: "Skip step", onclick: () => enter(cur.i + 1) }),
        h("button", { class: "quiet", text: "Resume later", title: "Hide the guide; Guide in the top bar or the home page brings it back here", onclick: later }),
        h("button", { class: "quiet", text: "Exit tutorial", onclick: exit }));
    } else foot.append(h("span", { class: "grow" }), h("button", { class: "primary", text: "Finish", onclick: () => finish() }));
    const total = list.filter((s) => !s.final).length;
    card.append(...[
      h("div", { class: "tour-head" }, h("span", { class: "tour-n", text: step.final ? "All done" : `Step ${cur.i + 1} of ${total}` }),
        h("span", { class: "tour-path", text: cur.path === "ai" ? "With an AI assistant" : "By hand" })),
      h("h3", { text: step.title }),
      text ? h("p", { class: "tour-text", text }) : null,
      step.body ? step.body(ctx) : null,
      state, foot].filter(Boolean));
    place();
    // again once the page has laid out what the step's action just drew
    requestAnimationFrame(place);
  }
  function place() {
    if (!cur || cur.hidden || !card) return;
    const step = steps(cur.path)[cur.i];
    const t = step && target(step);
    const cw = Math.min(step && step.wide ? 560 : 400, innerWidth - 24);
    card.style.width = cw + "px";
    const ch = card.offsetHeight;
    // the AI panel takes the right side when it is open: the card stays left of it
    const panel = document.getElementById("aiPanel"), right = panel && !panel.hidden ? panel.getBoundingClientRect().left : innerWidth;
    if (!t) {
      ring.hidden = true;
      card.style.left = Math.max(12, right - cw - 20) + "px"; card.style.top = Math.max(56, innerHeight - ch - 20) + "px";
      card.classList.remove("tour-near");
      return;
    }
    // a new target off screen (far down a long page) is brought into view once; after that the user scrolls freely
    if (t !== cur.shown) {
      cur.shown = t;
      const b = t.getBoundingClientRect();
      if (b.top < 50 || b.bottom > innerHeight - 10) { t.scrollIntoView({ block: "center" }); requestAnimationFrame(place); return; }
    }
    const r = t.getBoundingClientRect(), pad = 6;
    ring.hidden = false;
    Object.assign(ring.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + pad * 2 + "px", height: r.height + pad * 2 + "px" });
    // the card next to the target: below it, else above, else at the side; always on screen
    const edge = r.left < right ? right : innerWidth;
    let top = r.bottom + 14, left = Math.min(Math.max(12, r.left), edge - cw - 12);
    if (top + ch > innerHeight - 12) top = r.top - ch - 14;
    if (top < 56) { top = Math.min(Math.max(56, r.top), innerHeight - ch - 12); left = r.right + 14 + cw < edge ? r.right + 14 : Math.max(12, r.left - cw - 14); }
    card.style.left = left + "px"; card.style.top = Math.max(56, top) + "px";
    card.classList.add("tour-near");
  }

  // ---------------------------------------------------------------- start, stop
  function start(path, at, data) {
    if (!steps(path).length) return;
    cur = { path, i: 0, hidden: false, ctx: { Store, data: data || {}, base: {}, events: {} } };
    enter(at || 0);
  }
  function later() { if (!cur) return; cur.hidden = true; save(); hide(); changed(); }
  function exit() { cur = null; save(); hide(); changed(); }
  function resume() {
    if (cur) { cur.hidden = false; render(); changed(); return true; }
    const t = Prefs.get("tour");
    if (!t || !steps(t.path).length) return false;
    start(t.path, Math.min(t.step || 0, steps(t.path).length - 1), t.data || {});
    return true;
  }

  window.Tour = {
    init(store) {
      Store = store;
      for (const ev of EVENTS) Store.on(ev, (d) => {
        if (!cur) return;
        cur.ctx.events[ev] = (cur.ctx.events[ev] || 0) + 1;
        if (ev === "mod-created" && d && d.dir) { cur.ctx.data.pack = d.dir; save(); }
        setTimeout(check, 0);
      });
      addEventListener("resize", place);
      document.addEventListener("scroll", place, true);
      timer = setInterval(check, 700);
    },
    start, resume, later, exit,
    active: () => cur,
    /** the saved place, when the tutorial was left with Resume later or the app was closed: { path, step, total } */
    saved() { const t = Prefs.get("tour"); return t && steps(t.path).length ? { path: t.path, step: t.step || 0, total: steps(t.path).filter((s) => !s.final).length } : null; },
    onChange(fn) { listeners.push(fn); },
    refresh: () => { if (cur) render(); },
  };
})();
