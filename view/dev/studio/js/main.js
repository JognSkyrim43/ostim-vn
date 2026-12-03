/* Studio shell: top bar, mode switch, pack and language pickers. Build and play modes register themselves as
   window.BuildMode / window.PlayMode with init(Store, element). */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const LANGS = BuildUtil.LANGS;

  function showMode(m) {
    document.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
    document.querySelectorAll("[data-only]").forEach((x) => { x.hidden = x.dataset.only !== m; });
    $("build").hidden = m !== "build"; $("play").hidden = m !== "play";
  }

  function fillPacks(packs) {
    $("packSel").textContent = "";
    packs.forEach((p) => $("packSel").add(Object.assign(new Option(p.name || p.id, p.dir), { title: p.dir })));
  }
  // a new pack in out/studio/ (POST /api/studio/new): a small window asks its name, folder and author
  async function newPack() {
    if (Store.state.dirty && !(await BuildUtil.confirmBox("Unsaved changes", "This pack has unsaved changes. Make a new pack and lose them?", "Lose them and continue", "Keep editing"))) return;
    const { h } = BuildUtil;
    const slug = (v) => v.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
    const name = h("input", { placeholder: "e.g. An evening walk", "aria-label": "Pack name" });
    const id = h("input", { placeholder: "an-evening-walk", "aria-label": "Folder name" });
    const author = h("input", { placeholder: "Optional", "aria-label": "Author" });
    let idTouched = false;
    name.oninput = () => { if (!idTouched) id.value = slug(name.value); };
    id.oninput = () => { idTouched = true; };
    const err = h("p", { class: "bad", role: "alert" });
    const make = h("button", { class: "primary", text: "Create pack" });
    const field = (label, input, help) => h("label", { class: "md-field" }, h("span", { text: label }), input, help ? h("span", { text: help }) : null);
    const d = BuildUtil.dialog("New pack", h("div", { class: "md-col" },
      field("Name players see", name), field("Folder", id, "Lower-case letters, digits, - _ and . The pack goes into out/studio/<folder>."), field("Author", author), err),
      [h("span", { class: "grow" }), make, h("button", { text: "Cancel", onclick: () => d.close() })]);
    const submit = async () => {
      err.textContent = "";
      const n = name.value.trim(), dir = (id.value.trim() || slug(n));
      if (!n) { err.textContent = "Give the pack a name."; name.focus(); return; }
      if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(dir)) { err.textContent = "The folder uses lower-case letters, digits, - _ and . only."; id.focus(); return; }
      make.disabled = true;
      try {
        const r = await Store.api("/api/studio/new", { dir, name: n, author: author.value.trim() });
        d.close();
        fillPacks(await Store.loadPacks());
        $("packSel").value = r.dir;
        await Store.loadPack(r.dir);
        $("status").textContent = `New pack in ${r.dir}.`;
      } catch (e) { make.disabled = false; err.textContent = e.status === 409 ? `A pack in out/studio/${dir} exists. Pick another folder.` : "Could not make the pack: " + e.message; }
    };
    make.onclick = submit;
    d.box.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); submit(); } });
    name.focus();
  }

  // the Save button: "Save" (accent) with unsaved changes, "Saved" with a tick when there are none
  function saveState(clean) { $("save").disabled = clean; $("save").textContent = clean ? "Saved" : "Save"; $("save").title = clean ? "Everything is saved" : "Save the pack (Ctrl+S)"; }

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
    $("packSel").onchange = async () => {
      const cur = Store.state.pack && Store.state.pack.dir, want = $("packSel").value;
      if (Store.state.dirty) {
        $("packSel").value = cur || "";
        if (!(await BuildUtil.confirmBox("Unsaved changes", "This pack has unsaved changes. Switch packs and lose them?", "Lose them and switch", "Keep editing"))) return;
        $("packSel").value = want;
      }
      Store.loadPack(want).catch((e) => { $("status").textContent = e.message; });
    };
    // the Pack menu closes after a pick, on Esc and on a click elsewhere
    const menu = $("packMenu");
    menu.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { menu.open = false; }));
    addEventListener("pointerdown", (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
    menu.addEventListener("keydown", (e) => { if (e.key === "Escape" && menu.open) { menu.open = false; menu.querySelector("summary").focus(); } });
    $("newPack").onclick = newPack;
    $("exportMod").onclick = () => window.BuildText && BuildText.openExportMod();
    // undo / redo (js/build/history.js)
    const say = (t) => { $("status").textContent = t + (Store.state.dirty ? " Unsaved changes." : ""); };
    $("undo").onclick = () => { if (BuildHistory.undo()) say("Undone."); };
    $("redo").onclick = () => { if (BuildHistory.redo()) say("Redone."); };
    $("undo").disabled = $("redo").disabled = true;
    Store.on("mode", showMode);
    Store.on("change", () => { saveState(!Store.state.dirty); $("status").textContent = Store.state.dirty ? "Unsaved changes." : ""; });
    Store.on("saved", () => saveState(true));
    Store.on("pack", () => saveState(!Store.state.dirty));
    Store.on("lang", (l) => { $("lang").value = l; });
    addEventListener("beforeunload", (e) => { if (Store.state.dirty) { e.preventDefault(); e.returnValue = ""; } });
    addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); $("save").click(); } });

    if (window.BuildMode) BuildMode.init(Store, $("build"));
    if (window.BuildHistory) BuildHistory.onState((st) => { $("undo").disabled = !st.undo; $("redo").disabled = !st.redo; });
    if (window.PlayMode) PlayMode.init(Store, $("play"));
    showMode(Store.state.mode);
    saveState(true);

    await Store.loadScenes();
    await Store.loadActorTypes();
    const packs = await Store.loadPacks();
    fillPacks(packs);
    const q = new URLSearchParams(location.search);
    const dir = q.get("pack") || (packs[0] && packs[0].dir);
    if (dir) { $("packSel").value = dir; await Store.loadPack(dir); }
    if (q.get("script")) Store.select(q.get("script"), q.get("beat") || undefined);
    if (q.get("mode")) Store.setMode(q.get("mode"));
  }
  addEventListener("load", () => start().catch((e) => { $("status").textContent = "Start failed: " + e.message; console.error(e); }));
})();
