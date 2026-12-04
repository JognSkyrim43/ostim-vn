/* Studio shell: the top bar (Home, the open mod and its menu, the steps 1 Quests > 2 Stories > 3 Play, language, undo,
   AI, Guide, Save). The modes register themselves as window.Home, window.BuildMode, window.PlayMode and
   window.QuestMode with init(Store, element); mode "build" is the Stories step. On screen a "pack" is a "mod" (the
   folders and the JSON keep the word). Other mods are opened from the home page. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const LANGS = BuildUtil.LANGS;

  function showMode(m) {
    document.querySelectorAll("[data-mode]").forEach((b) => { b.classList.toggle("on", b.dataset.mode === m); if (b.getAttribute("role") === "tab") b.setAttribute("aria-selected", String(b.dataset.mode === m)); });
    document.querySelectorAll("[data-only]").forEach((x) => { x.hidden = !x.dataset.only.split(" ").includes(m); });
    $("home").hidden = m !== "home"; $("build").hidden = m !== "build"; $("play").hidden = m !== "play"; $("quest").hidden = m !== "quest";
  }
  /** the top bar for the open mod (or none): its name, and the steps only when a mod is open */
  function showMod(p) {
    const name = p ? (p.meta && p.meta.name) || String(p.dir).split("/").pop() : "";
    const ro = p && (Store.state.packs || []).some((x) => x.dir === p.dir && x.editable === false);
    $("modName").textContent = p ? name + (ro ? " (read-only)" : "") : "No mod open";
    $("packMenu").querySelector("summary").title = p ? `${name}: ${p.dir}` : "Open or create a mod on the home page";
    // with no mod open there is nothing to step through or save: Home has the rest
    $("steps").hidden = $("packMenu").hidden = $("save").hidden = !p;
    for (const id of ["modSettings", "importText", "exportText", "exportMod"]) $(id).disabled = !p;
    $("copyPack").hidden = !ro;
  }

  // where new mods go: out/studio/ (dev), my-packs/ (the desktop app)
  const packsRoot = () => (Store.app && Store.app.packs) || "out/studio";
  // Copy to my mods: an editable copy of a read-only mod (an example bundled with the app) (POST /api/studio/copy)
  async function copyPack() {
    const p = Store.state.pack; if (!p) return;
    const { h } = BuildUtil;
    const base = String((p.meta && p.meta.id) || p.dir.split("/").pop()).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 56) || "my-mod";
    const id = h("input", { value: base + "-copy", "aria-label": "Folder name" });
    const err = h("p", { class: "bad", role: "alert" });
    const go = h("button", { class: "primary", text: "Copy" });
    const d = BuildUtil.dialog("Copy to my mods", h("div", { class: "md-col" },
      h("p", { text: `An editable copy of "${(p.meta && p.meta.name) || p.dir}" in your mods (${packsRoot()}/). The original stays as it is.` }),
      h("label", { class: "md-field" }, h("span", { text: "Folder" }), id), err),
      [h("span", { class: "grow" }), go, h("button", { text: "Cancel", onclick: () => d.close() })]);
    go.onclick = async () => {
      err.textContent = ""; go.disabled = true;
      try {
        const r = await Store.api("/api/studio/copy", { dir: p.dir, to: id.value.trim() });
        d.close();
        await Store.loadPacks();
        await Store.loadPack(r.dir);
        Store.emit("mod-created", { dir: r.dir, example: p.dir });
        $("status").textContent = `Copied to ${r.dir}.`;
      } catch (e) { go.disabled = false; err.textContent = e.status === 409 ? "That folder exists. Pick another name." : e.message; }
    };
    id.focus(); id.select();
  }

  // the Save button: "Save" (accent) with unsaved changes, "Saved" with a tick when there are none
  function saveState(clean) { $("save").disabled = clean; $("save").textContent = clean ? "Saved" : "Save"; $("save").title = clean ? "Everything is saved" : "Save the mod (Ctrl+S)"; }

  async function start() {
    Object.entries(LANGS).forEach(([l, name]) => $("lang").add(new Option(`${name} (${l})`, l)));
    $("lang").onchange = () => Store.setLang($("lang").value);
    document.querySelectorAll("[data-mode]").forEach((b) => { b.onclick = () => Store.setMode(b.dataset.mode); });
    $("save").onclick = async () => {
      try {
        const r = await Store.save(), done = r.filter((x) => !x.skipped), kept = r.filter((x) => x.skipped);
        $("status").textContent = !r.length ? "Nothing to save." : (done.length ? `Saved ${done.map((x) => x.file).join(", ")}.` : "") +
          (kept.length ? ` Not saved (changed on disk): ${kept.map((x) => x.file).join(", ")}.` : "");
        if (kept.length) saveState(false);
      }
      catch (e) { $("status").textContent = "Save failed: " + e.message; }
    };
    $("exportText").onclick = () => window.BuildText && BuildText.openExport();
    $("importText").onclick = () => window.BuildText && BuildText.openImport();
    // the Mod menu closes after a pick, on Esc and on a click elsewhere
    const menu = $("packMenu");
    menu.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { menu.open = false; }));
    addEventListener("pointerdown", (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
    menu.addEventListener("keydown", (e) => { if (e.key === "Escape" && menu.open) { menu.open = false; menu.querySelector("summary").focus(); } });
    $("newPack").onclick = () => Home.createMod();
    $("modSettings").onclick = () => Home.modSettings();
    $("otherMod").onclick = () => Home.show();
    $("copyPack").onclick = copyPack;
    await Store.loadApp();
    Prefs.init();
    if (Store.app) {
      // the desktop app: its settings page, its own folders in the labels
      $("newPack").title = `A new, empty mod in ${packsRoot()}/`;
      $("exportMod").title = `The saved mod as a Mod Organizer 2 mod folder in ${Store.app.mods}/`;
      const st = BuildUtil.h("a", { class: "button", href: "/app/setup.html?settings=1", title: "Game data, scan, folders, how you work", text: "Settings" });
      $("save").before(st);
    }
    $("exportMod").onclick = () => window.BuildText && BuildText.openExportMod();
    // undo / redo (js/build/history.js)
    const say = (t) => { $("status").textContent = t + (Store.state.dirty ? " Unsaved changes." : ""); };
    $("undo").onclick = () => { const r = BuildHistory.undo(); if (r) say(r.label ? `Undone: ${r.label}.` : "Undone."); };
    $("redo").onclick = () => { const r = BuildHistory.redo(); if (r) say(r.label ? `Redone: ${r.label}.` : "Redone."); };
    $("undo").disabled = $("redo").disabled = true;
    Store.on("mode", showMode);
    Store.on("change", () => { saveState(!Store.state.dirty); $("status").textContent = Store.state.dirty ? "Unsaved changes." : ""; });
    Store.on("quests", () => { saveState(!Store.state.dirty); $("status").textContent = Store.state.dirty ? "Unsaved changes." : ""; });
    Store.on("saved", () => { saveState(!Store.state.dirty); showMod(Store.state.pack); });
    Store.on("pack", (p) => { saveState(!Store.state.dirty); showMod(p); });
    Store.on("packs", () => showMod(Store.state.pack));
    // files of the open mod changed on disk (a text editor, tools/studio-mcp): the ones without unsaved changes here
    // are taken over (Store.watch); the others are named, with a way to take the disk's version
    let shownConflicts = "";
    Store.on("disk", (d) => {
      if (d.taken.length) $("status").textContent = `Reloaded from disk: ${d.taken.join(", ")}.` + (Store.state.dirty ? " Unsaved changes." : "");
      const key = d.conflicts.join("|");
      if (key === shownConflicts) return;
      shownConflicts = key;
      const note = $("diskNote");
      if (note) note.remove();
      if (!d.conflicts.length) return;
      const take = BuildUtil.h("button", { text: "Use the disk version", onclick: async () => {
        if (!(await BuildUtil.confirmBox("Changed on disk", `${d.conflicts.join(", ")} changed on disk, and you have unsaved changes in it here. Take the disk's version and drop your changes in it?`, "Take the disk version", "Keep mine"))) return;
        for (const f of d.conflicts) await Store.takeDisk(f);
      } });
      $("status").after(BuildUtil.h("span", { id: "diskNote", class: "disk-note", title: "Saving overwrites the disk's version (it asks first)" }, `Changed on disk too: ${d.conflicts.join(", ")} `, take));
    });
    setInterval(() => { if (!document.hidden) Store.watch(); }, 2500);
    Store.on("lang", (l) => { $("lang").value = l; });
    addEventListener("beforeunload", (e) => { if (Store.state.dirty) { e.preventDefault(); e.returnValue = ""; } });
    addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); $("save").click(); } });

    if (window.BuildMode) BuildMode.init(Store, $("build"));
    if (window.BuildHistory) BuildHistory.onState((st) => {
      $("undo").disabled = !st.undo; $("redo").disabled = !st.redo;
      $("undo").title = st.undo && st.undoLabel ? `Undo: ${st.undoLabel} (Ctrl+Z)` : "Undo (Ctrl+Z)";
      $("redo").title = st.redo && st.redoLabel ? `Redo: ${st.redoLabel} (Ctrl+Shift+Z)` : "Redo (Ctrl+Shift+Z)";
    });
    if (window.PlayMode) PlayMode.init(Store, $("play"));
    if (window.QuestMode) QuestMode.init(Store, $("quest"));
    Home.init(Store, $("home"));
    Tour.init(Store);
    OsvMcpBridge.init(Store);
    $("aiBtn").onclick = () => OsvMcpBridge.panel();
    $("guideBtn").onclick = () => Home.openGuide();
    showMode(Store.state.mode);
    showMod(null);
    saveState(true);

    await Store.loadScenes();
    await Store.loadActorTypes();
    const packs = await Store.loadPacks();
    const q = new URLSearchParams(location.search);
    // a link may open any pack (?pack=); otherwise only one of your own mods (the last one open) is opened. The
    // built-in pack, the dev tests and the examples are never opened for editing by default: Home offers the rest
    const known = (d) => (d && packs.some((p) => p.dir === d) ? d : "");
    const mine = (d) => (d && packs.some((p) => p.dir === d && p.editable !== false && p.dir.startsWith(packsRoot() + "/")) ? d : "");
    const dir = known(q.get("pack")) || mine(Prefs.get("lastMod"));
    if (dir) await Store.loadPack(dir);
    Store.on("pack", (p) => { if (p && mine(p.dir) && p.dir !== Prefs.get("lastMod")) Prefs.set({ lastMod: p.dir }); });
    if (q.get("script")) Store.select(q.get("script"), q.get("beat") || undefined);
    // the home page on every launch, unless a link asks for a mode
    Store.setMode(Store.state.pack && q.get("mode") || "home");
    if (Store.state.mode === "home") Home.render();
    if (q.get("guide") === "ai" || q.get("guide") === "hand") { Prefs.set({ guide: q.get("guide") }); Tour.start(q.get("guide")); }
    else if (Prefs.get("guide") == null && !q.get("mode")) Home.chooseGuide();
    else if (Tour.saved() && !q.get("mode")) Tour.resume();
    window.StudioReady = true;   // for tools/studio-e2e.js
  }
  addEventListener("load", () => start().catch((e) => { $("status").textContent = "Start failed: " + e.message; console.error(e); }));
})();
