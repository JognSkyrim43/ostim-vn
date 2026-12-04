/* The tutorial's "By hand" path, as data for js/guide/tour.js (the step format is described there). Each step's
   done() looks at the real mod, so a step finishes when the thing is really there, however it was made.
   OsvTourSteps.lib: the checks both paths share (js/guide/steps-ai.js uses them too). */
(function () {
  "use strict";
  const T = (window.OsvTourSteps = window.OsvTourSteps || {});
  const h = (...a) => BuildUtil.h(...a);
  const S = () => window.Store;

  const lib = (T.lib = {
    /** the open mod, when it is one you can change */
    pack() { const p = S().state.pack; if (!p) return null; const e = (S().state.packs || []).find((x) => x.dir === p.dir); return e && e.editable === false ? null : p; },
    /** the tutorial's mod is open (the one made in its first step, or the one you picked to use) */
    onMod(ctx) { const p = lib.pack(); return !!p && (!ctx.data.pack || ctx.data.pack === p.dir); },
    modName() { const p = S().state.pack; return (p && p.meta && p.meta.name) || (p ? String(p.dir).split("/").pop() : "my mod"); },
    /** the mod's stories: { id: script } without the versions of a story */
    stories() { const all = S().scripts(), out = {}; for (const [k, s] of Object.entries(all)) if (s && typeof s === "object" && !s.versionOf) out[k] = s; return out; },
    story() { const s = S().script(); return s || Object.values(lib.stories())[0] || null; },
    beats(s) { return Object.values((s && s.beats) || {}).filter(Boolean); },
    /** beats with a scene the scene list knows */
    sceneBeats(s) { return lib.beats(s).filter((b) => typeof b.scene === "string" && b.scene && (S().state.scenes[b.scene] || BuildUtil.isBase(b.scene))); },
    lines(s) { return lib.beats(s).reduce((n, b) => n + (Array.isArray(b.say) ? b.say.filter((l) => l && String(l.text || "").trim()).length : 0), 0); },
    /** a beat with two or more choices that go to two different beats of the story */
    branches(s) {
      return lib.beats(s).some((b) => Array.isArray(b.choices) && new Set(b.choices.filter((c) => c && c.next && s.beats[c.next] && String(c.text || "").trim()).map((c) => c.next)).size >= 2);
    },
    quests() { const m = S().quests(false); return m ? Object.entries(m.quests || {}) : []; },
    /** the first start of the first quest (or {}) */
    anyStart() { for (const [, q] of lib.quests()) for (const st of q.starts || []) return st; return {}; },
    /** starts with an actor and the words the player picks (a line to say, or the prompt of an Interact start) */
    lineStarts() { const out = []; for (const [k, q] of lib.quests()) for (const st of q.starts || []) if (st.npc && String(st.say || st.interact || "").trim()) out.push([k, st]); return out; },
    /** quest starts that play one of the mod's stories: [[questKey, start]] */
    storyStarts() { const out = [], all = S().scripts(); for (const [k, q] of lib.quests()) for (const st of q.starts || []) if (st.story && all[st.story]) out.push([k, st]); return out; },
    endChanges(st) { const e = st.onEnd || {}; return e.stage != null || !!e.complete || (e.flags && Object.keys(e.flags).length > 0) || (e.quests && Object.keys(e.quests).length > 0); },
    toBuild() { if (S().state.mode !== "build") S().setMode("build"); },
    toQuest() { if (S().state.mode !== "quest") S().setMode("quest"); },
    /** the first of these that is on screen */
    pick(...sels) { for (const s of sels) { const el = typeof s === "function" ? s() : document.querySelector(s); if (el && el.getClientRects().length) return el; } return null; },
    byText(sel, text) { return [...document.querySelectorAll(sel)].find((el) => el.textContent.trim().startsWith(text) && el.getClientRects().length) || null; },
    /** "Use this mod": a mod you can change is already open, the tutorial can build in it */
    useOpen: { label: "Use the open mod", run: (ctx) => { const p = lib.pack(); if (p) ctx.data.pack = p.dir; } },
    modStep(ai) {
      return {
        id: "mod", title: "Create your mod",
        text: (ctx) => "A mod holds your quests and stories, and ships as one Mod Organizer 2 mod. Click Create a mod on the home page and give it a name: that is all it needs." +
          (lib.pack() && !ctx.data.pack ? ` Or keep working in "${lib.modName()}".` : "") + (ai ? " Your AI will write into it." : ""),
        go: () => window.Home && Home.show(),
        goLabel: "Go to the home page",
        target: () => lib.pick("#homeCreate"),
        get action() { return lib.pack() ? lib.useOpen : null; },
        done: (ctx) => !!ctx.data.pack && lib.onMod(ctx),
      };
    },
    exportStep() {
      return {
        id: "export", title: "Export it as a mod",
        text: "Save, then open Mod menu > Export as mod…. In the window, Install into MO2 puts it straight into Mod Organizer 2" +
          " (or copy the folder in by hand). In game, wait for the OStim scene the story's trigger names, or go to the quest's actor: the line you wrote shows in the dialogue (or the prompt, for an Interact start).",
        go: () => { const m = document.getElementById("packMenu"); if (m) m.open = true; },
        goLabel: "Open the Mod menu",
        // a closed <details> still gives its items client rects in Chrome, so the menu's state decides
        target: () => { const m = document.getElementById("packMenu"); return m && m.open ? lib.pick("#exportMod") : lib.pick("#packMenu summary"); },
        done: (ctx) => (ctx.events.exported || 0) + (ctx.events.installed || 0) > 0,
      };
    },
  });

  // the order of the top bar's steps: 1 Quests (which actor, and the line), 2 Stories (what plays), 3 Play
  T.hand = [
    lib.modStep(false),
    {
      id: "quest", title: "Quests: a line that starts it",
      text: () => !lib.quests().length
        ? "A quest gives the player a line to pick when talking to an actor (or a prompt on them, like Pet), and that starts your story. In Quests, make the first quest and give it a title."
        : "Click + Start, pick the actor (e.g. Lydia), and write what the player says and what they reply.",
      go: () => lib.toQuest(),
      goLabel: "Open Quests",
      target: () => S().state.mode !== "quest" ? lib.pick('#steps [data-mode="quest"]')
        : !lib.quests().length ? lib.pick(".qm-empty .primary", ".qm-sidehead .add")
        : lib.lineStarts().length ? null
        : lib.pick(() => { const c = document.querySelector(".qm-start"); return c && (c.querySelector('select[aria-label="Actor"]') && !lib.anyStart().npc ? c.querySelector('select[aria-label="Actor"]') : c.querySelector(".qm-grid")); }, () => lib.byText(".qm-starts > .add", "+ Start")),
      done: (ctx) => lib.onMod(ctx) && lib.lineStarts().length > 0,
    },
    {
      id: "story", title: "Stories: who is in it",
      text: () => !Object.keys(lib.stories()).length
        ? "Open Stories and click + New story. A story is what plays during an OStim scene: the lines, the choices and the scenes they move to."
        : "Say who the story is for: click the pairing under the title (it says Any pair) and pick the actors, e.g. Man + Woman. Any pair is fine too.",
      go: () => lib.toBuild(),
      goLabel: "Open Stories",
      target: () => S().state.mode !== "build" ? lib.pick('#steps [data-mode="build"]')
        : !Object.keys(lib.stories()).length ? lib.pick(".bl-sidehead .add") : lib.pick(".bl-who button", ".for-btn", ".bl-who"),
      get action() { return Object.keys(lib.stories()).length ? { label: "Any pair is fine", run: (ctx) => { ctx.data.anyPair = true; } } : null; },
      done: (ctx) => lib.onMod(ctx) && Object.values(lib.stories()).some((s) => s.pairing != null || ctx.data.anyPair),
    },
    {
      id: "scene", title: "Pick the first scene",
      text: "Each scene step plays an OStim animation. Click Pick a scene on the first step and choose one from your scanned list; when its files were found, the 3D preview shows it.",
      go: () => lib.toBuild(),
      target: () => lib.pick("section.beat .chip"),
      done: (ctx) => lib.onMod(ctx) && lib.sceneBeats(lib.story()).length > 0,
    },
    {
      id: "lines", title: "Write two lines",
      text: "Type what is said in the first line, press Enter, and type the second. The name at the start of a line says who speaks.",
      go: () => lib.toBuild(),
      target: () => lib.pick("section.beat .lines", "section.beat .add-line"),
      done: (ctx) => lib.onMod(ctx) && lib.lines(lib.story()) >= 2,
    },
    {
      id: "choice", title: "Add a choice that branches",
      text: "Under the lines, set After this scene step to Player chooses. Type two choices, click Add choice for the second, and send each one to its own scene step (New scene step… in its list makes one).",
      go: () => lib.toBuild(),
      target: () => lib.pick("section.beat .ending", "section.beat:last-of-type .ending", ".doc-end"),
      done: (ctx) => lib.onMod(ctx) && lib.branches(lib.story()),
    },
    {
      id: "link", title: "Back to Quests: play the story, then move on",
      text: "On your start, under Then the story, pick the story. Under When the story reaches its end, move the quest to a stage or complete it.",
      go: () => lib.toQuest(),
      goLabel: "Open Quests",
      target: () => S().state.mode !== "quest" ? lib.pick('#steps [data-mode="quest"]')
        : lib.pick(() => { const c = document.querySelector(".qm-start"); if (!c) return null; return !lib.storyStarts().length ? c.querySelector('select[aria-label="Story"]') : c.querySelector('select[aria-label="After the story: stage"]') || c.querySelector(".qm-col:last-child"); }),
      done: (ctx) => lib.onMod(ctx) && lib.storyStarts().some(([, st]) => lib.endChanges(st)),
    },
    {
      id: "play", title: "Play: try it as in game",
      text: "Click Try it in Play on the start (or Quests in Play), then Talk: the line plays your story over the scene preview. Pick your choices; at the end, the journal shows where the quest went.",
      go: () => lib.toQuest(),
      target: () => S().state.mode === "quest" ? lib.byText(".qm-start button", "Try it in Play") : S().state.mode === "play" ? lib.byText(".pl-qline button", "Talk") : lib.pick('#steps [data-mode="play"]'),
      done: (ctx) => (ctx.events["quest-preview"] || 0) > 0 && (ctx.events.play || 0) > 0,
    },
    lib.exportStep(),
    {
      id: "end", final: true, title: "Your mod is made",
      text: "That is the whole loop: a quest, a story, a play-test, an export. Everything you made is kept. The home page lists your mods; Guide in the top bar starts this tour again, or the AI one.",
      done: () => false,
    },
  ];
})();
