/* The tutorial's "With an AI assistant" path, as data for js/guide/tour.js. The AI app (OpenCode, Claude, Cursor…)
   works through the Studio's MCP link (js/mcp/bridge.js): its changes land in the open mod as you watch, each one an
   undo step. Uses OsvTourSteps.lib from js/guide/steps-hand.js. */
(function () {
  "use strict";
  const T = (window.OsvTourSteps = window.OsvTourSteps || {});
  const lib = T.lib;
  const h = (...a) => BuildUtil.h(...a);
  const S = () => window.Store;
  const B = () => window.OsvMcpBridge;
  const calls = () => (B() ? B().status().calls || 0 : 0);
  /** the AI's changes to the open mod since the step started */
  const aiEdits = () => (B() ? B().feed().filter((e) => e.undo).length : 0);

  function copyable(text) {
    const b = h("button", { text: "Copy" });
    b.onclick = async () => {
      try { await navigator.clipboard.writeText(text); } catch (e) { const ta = h("textarea", { value: text }); document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
      b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 1400);
    };
    return h("div", { class: "cn-code tour-prompt" }, h("pre", { text }), b);
  }
  const showPanel = () => B() && B().panel(true);

  T.ai = [
    {
      id: "note", title: "Pick an AI that will write it",
      text: "",
      body: () => h("div", { class: "tour-note" },
        h("p", { text: "Adult stories are outside what Claude and some other assistants will write: they may refuse, or water the story down." }),
        h("p", {}, "For this kind of mod we recommend ", h("b", { text: "OpenCode with DeepSeek" }), " (an OpenCode Go subscription). Claude still works for the tool side: checking and fixing mods.")),
      action: { label: "Got it", run: (ctx) => { ctx.data.noted = true; } },
      done: (ctx) => !!ctx.data.noted,
    },
    lib.modStep(true),
    {
      id: "connect", title: "Connect your AI", wide: true,
      text: "Pick your AI app, copy its settings, and start it. The dot on the AI button turns green when it makes its first call (ask it e.g. \"list my mods\").",
      body: () => window.OsvConnect ? OsvConnect.render() : null,
      target: () => lib.pick("#aiBtn"),
      done: () => calls() > 0,
    },
    {
      id: "ask", title: "Your first request: a quest with a story",
      text: "Copy this into your AI app and send it. Change it as you like: the AI reads the Studio's guide first, then writes into your mod, in the same order as the steps in the top bar (the quest, then the story).",
      body: () => copyable(`In my mod "${lib.modName()}", make a quest: talking to Lydia gives the line "Sit with me by the fire?", which plays a new story. ` +
        "The story: three scene steps with two lines each, then a choice: stay and talk, or go to bed together. Pick fitting OStim scenes from my scene list. " +
        "When the story reaches its end, the quest completes. Check the quest and the story when you are done."),
      start: (ctx) => { ctx.base.edits = aiEdits(); showPanel(); },
      target: () => lib.pick("#aiBtn"),
      done: (ctx) => lib.onMod(ctx) && aiEdits() > ctx.base.edits && (lib.quests().length > 0 || Object.keys(lib.stories()).length > 0),
    },
    {
      id: "watch", title: "Watch it work",
      text: "Each change shows in the Activity list and flashes where it lands. With Follow AI on, the view moves to what it is editing: Quests, then Stories. Let it finish.",
      start: (ctx) => { ctx.base.edits = aiEdits(); showPanel(); },
      target: () => lib.pick("#aiPanel .ai-list", "#aiBtn"),
      action: { label: "It is done already", run: (ctx) => { ctx.data.watched = true; } },
      done: (ctx) => (aiEdits() >= ctx.base.edits + 2 && lib.storyStarts().length > 0) || !!ctx.data.watched,
    },
    {
      id: "review", title: "Review it and play it",
      text: "Read the quest and the story; fix anything by hand. Every AI change is one step in Undo (its name is on the Undo button). Then, in Quests, click Try it in Play on the start, and Talk.",
      go: () => lib.toQuest(),
      goLabel: "Open Quests",
      target: () => S().state.mode === "quest" ? lib.byText(".qm-start button", "Try it in Play") : S().state.mode === "play" ? lib.byText(".pl-qline button", "Talk") : lib.pick('#steps [data-mode="quest"]'),
      done: (ctx) => (ctx.events["quest-preview"] || 0) > 0 && (ctx.events.play || 0) > 0,
    },
    lib.exportStep(),
    {
      id: "end", final: true, title: "Your mod is made",
      text: "Keep asking for changes, and keep play-testing here. Nothing is saved until you press Save, and Undo takes back any AI change. Guide in the top bar starts this tour again.",
      done: () => false,
    },
  ];
})();
