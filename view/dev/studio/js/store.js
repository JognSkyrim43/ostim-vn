/* Studio state, events and server calls (docs/studio-plan.md, "Store"). Plain script, no build step. */
(function () {
  "use strict";
  const handlers = {};
  const changedFiles = new Set();
  let savedJson = {};   // file -> its JSON as loaded or last saved: what undo compares against to know what is dirty
  // the pack's quests (quests.json, docs/quests.md) are edited in Quest mode, outside undo: their own dirty flag
  let questDirty = false;
  const normalized = new WeakSet();
  const S = window.Store = {
    state: { packs: [], pack: null, scriptId: "", beatId: "", lang: "en", mode: "build", dirty: false, scenes: {}, actorTypes: [], typeSpelling: {} },
    on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); },
    emit(ev, data) { (handlers[ev] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(ev, e); } }); },

    scripts() {
      const out = {}, p = S.state.pack;
      if (p) for (const f of Object.keys(p.files)) Object.assign(out, p.files[f]);
      return out;
    },
    script() { return S.scripts()[S.state.scriptId] || null; },
    // the file that holds a script. When two files of the pack have the same id, the later one wins (as in scripts()
    // and in game), so that is the one edits go to; duplicates() lists them for the checks.
    fileOf(id) {
      const p = S.state.pack; if (!p) return "";
      return Object.keys(p.files).filter((f) => p.files[f][id]).pop() || "";
    },
    duplicates() {
      const p = S.state.pack, out = {}; if (!p) return out;
      for (const f of Object.keys(p.files)) for (const id of Object.keys(p.files[f])) (out[id] = out[id] || []).push(f);
      for (const id of Object.keys(out)) if (out[id].length < 2) delete out[id];
      return out;
    },
    /** files of the open pack that don't load: { file: error }. They are not in pack.files and are never written. */
    broken() { return (S.state.pack && S.state.pack.errors) || {}; },
    /** a file new scripts can go into: `prefer` if it loads, else the first file that loads, else a new file name */
    writableFile(prefer) {
      const p = S.state.pack; if (!p) return "";
      if (prefer && p.files[prefer]) return prefer;
      const f = Object.keys(p.files)[0];
      if (f) return f;
      let name = "scripts.json", n = 2;
      while (S.broken()[name]) name = "scripts-" + n++ + ".json";
      p.files[name] = {};
      return name;
    },
    changed(id) {
      const f = S.fileOf(id); if (f) changedFiles.add(f);
      S.state.dirty = changedFiles.size > 0 || questDirty;
      S.emit("change", { scriptId: id });
    },
    /** the pack's files as JSON text (an undo snapshot) */
    snapshot() { return S.state.pack ? JSON.stringify(S.state.pack.files) : "{}"; },
    /** puts a snapshot back (undo / redo): the files that differ from the saved ones are dirty again */
    restoreFiles(json) {
      const p = S.state.pack; if (!p) return;
      p.files = JSON.parse(json);
      changedFiles.clear();
      for (const f of Object.keys(p.files)) if (savedJson[f] !== JSON.stringify(p.files[f])) changedFiles.add(f);
      S.state.dirty = changedFiles.size > 0 || questDirty;
      S.emit("change", { restore: true });
    },
    changedFile(f) { if (f) changedFiles.add(f); S.state.dirty = changedFiles.size > 0 || questDirty; S.emit("change", { file: f }); },
    removeScript(id) {
      const f = S.fileOf(id); if (!f) return false;
      delete S.state.pack.files[f][id]; S.changedFile(f);
      if (S.state.scriptId === id) S.select(Object.keys(S.scripts())[0] || "");
      return true;
    },
    select(scriptId, beatId) {
      if (scriptId !== S.state.scriptId) {
        S.state.scriptId = scriptId; S.state.beatId = "";
        S.emit("script", scriptId);
        const sc = S.scripts()[scriptId];
        if (beatId == null && sc && sc.start) beatId = sc.start;
      }
      if (beatId != null && beatId !== S.state.beatId) { S.state.beatId = beatId; S.emit("beat", beatId); }
    },
    /** the open pack's quests.json model, or null when it has none (quests() with make: an empty one is made) */
    quests(make) {
      const p = S.state.pack; if (!p) return null;
      if (!p.quests && make && window.QuestCore) {
        const id = String((p.meta && p.meta.id) || String(p.dir).split("/").pop());
        const base = QuestCore.camel(id.replace(/[^A-Za-z0-9_-]+/g, "-")).replace(/[^A-Za-z0-9]/g, "") || "MyQuests";
        p.quests = QuestCore.empty(`OSVQ_${base}`.slice(0, 50) + ".esp");
      }
      if (!p.quests) return null;
      // normalized once: Quest mode's editors hold on to this object, so later calls must return the same one
      if (!normalized.has(p.quests)) { p.quests = QuestCore.normalize(p.quests); normalized.add(p.quests); }
      return p.quests;
    },
    /** quests.json doesn't load: Quest mode shows it read-only and never writes it */
    questsBroken() { return S.broken()["quests.json"] || ""; },
    questsChanged(what) { questDirty = true; S.state.dirty = true; S.emit("quests", what || {}); },
    setMode(m) { if (m === S.state.mode) return; S.state.mode = m; S.emit("mode", m); },
    setLang(l) { if (l === S.state.lang) return; S.state.lang = l; S.emit("lang", l); },
    play(scriptId, beatId) { S.select(scriptId || S.state.scriptId, beatId); S.setMode("play"); S.emit("play", { scriptId: S.state.scriptId, beatId: beatId || "" }); },

    async api(path, body) {
      const r = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const text = await r.text();
      let data; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
      if (!r.ok) { const e = new Error((data && (data.detail || data.error)) || r.status + " " + r.statusText); e.status = r.status; e.data = data; throw e; }
      return data;
    },
    // asked when a file changed on disk since it was loaded: resolve true to overwrite it (an in-page window, js/build/util.js)
    confirmOverwrite: async (file, detail) => window.BuildUtil ? BuildUtil.confirmBox("File changed on disk", `${detail}. Overwrite it with the Studio's version? Keep the file on disk to reload the pack and see it.`, "Overwrite", "Keep the file on disk") : false,
    /** the OStim actor types for version slots: GET /api/actor-types (the enabled mods' "actor properties" files), plus
        the slot types in the scene list. state.actorTypes: [spelling], state.typeSpelling: { lower: spelling } */
    async loadActorTypes() {
      let list = [];
      try { list = await S.api("/api/actor-types"); } catch (e) { console.warn("no actor type list:", e.message); }
      const sp = {};
      for (const t of Array.isArray(list) ? list : []) if (typeof t === "string" && t) sp[t.toLowerCase()] = sp[t.toLowerCase()] || t;
      for (const sc of Object.values(S.state.scenes)) for (const a of (sc && sc.actors) || []) if (a && typeof a.type === "string" && a.type) sp[a.type.toLowerCase()] = sp[a.type.toLowerCase()] || a.type;
      sp.npc = "npc";
      S.state.typeSpelling = sp;
      S.state.actorTypes = Object.keys(sp).filter((k) => k !== "npc").sort();
      S.emit("actorTypes", S.state.actorTypes);
      return S.state.actorTypes;
    },
    /** the desktop app's facts (GET /api/app/info: folders, MO2), or null in a browser on tools/ui-serve.py */
    app: null,
    async loadApp() { try { S.app = await S.api("/api/app/info"); } catch (e) { S.app = null; } return S.app; },
    async loadPacks() { S.state.packs = await S.api("/api/studio/packs"); S.emit("packs", S.state.packs); return S.state.packs; },
    async loadPack(dir) {
      S.state.pack = await S.api("/api/studio/pack?dir=" + encodeURIComponent(dir));
      changedFiles.clear(); questDirty = false; S.state.dirty = false;
      savedJson = {}; for (const f of Object.keys(S.state.pack.files)) savedJson[f] = JSON.stringify(S.state.pack.files[f]);
      const first = Object.keys(S.scripts())[0] || "";
      S.state.scriptId = ""; S.state.beatId = "";
      S.emit("pack", S.state.pack);
      if (first) S.select(first);
      return S.state.pack;
    },
    async save() {
      const p = S.state.pack; if (!p) return [];
      const results = [];
      p.stamps = p.stamps || {};
      for (const f of [...changedFiles]) {
        if (S.broken()[f] || !p.files[f]) { changedFiles.delete(f); continue; }
        const sent = JSON.stringify(p.files[f]);
        const body = { dir: p.dir, file: f, content: JSON.parse(sent), base: p.stamps[f] ? p.stamps[f].hash : null };
        let r;
        try { r = await S.api("/api/studio/save", body); }
        catch (e) {
          if (!(e.status === 409 && e.data && e.data.error === "changed")) throw e;
          if (!(await S.confirmOverwrite(f, e.message))) { results.push({ file: f, skipped: true }); continue; }
          r = await S.api("/api/studio/save", Object.assign(body, { force: true }));
        }
        p.stamps[f] = r.stamp; changedFiles.delete(f); savedJson[f] = sent; results.push(r);
      }
      // quests.json, and pack.json's "api": 2 (OStim VN versions without quests leave such a pack out)
      if (questDirty && p.quests && !S.questsBroken()) {
        const r = await S.saveJson("quests.json", p.quests);
        results.push(r);
        if (!r.skipped) {
          questDirty = false;
          const meta = p.meta || {};
          if (!(Number.isInteger(meta.api) && meta.api >= 2) && !S.broken()["pack.json"]) {
            const m2 = Object.assign({}, meta, { api: 2 });
            const r2 = await S.saveJson("pack.json", m2);
            results.push(r2);
            if (!r2.skipped) p.meta = m2;
          }
        }
      }
      S.state.dirty = changedFiles.size > 0 || questDirty;
      S.emit("saved", results);
      return results;
    },
    /** one pack file written whole (quests.json, pack.json), with the changed-on-disk question. -> the save reply, or { file, skipped } */
    async saveJson(f, content) {
      const p = S.state.pack;
      p.stamps = p.stamps || {};
      const body = { dir: p.dir, file: f, content: JSON.parse(JSON.stringify(content)), base: p.stamps[f] ? p.stamps[f].hash : null };
      let r;
      try { r = await S.api("/api/studio/save", body); }
      catch (e) {
        if (!(e.status === 409 && e.data && e.data.error === "changed")) throw e;
        if (!(await S.confirmOverwrite(f, e.message))) return { file: f, skipped: true };
        r = await S.api("/api/studio/save", Object.assign(body, { force: true }));
      }
      p.stamps[f] = r.stamp;
      return r;
    },
    async loadScenes() {
      const scenes = {};
      try {
        const idx = await S.api("/anim/index.json");
        for (const [id, s] of Object.entries(idx.scenes || {}))
          scenes[id] = { name: s.name || id, pack: s.pack, actors: s.actors || [], navigations: (s.navigations || []).map((n) => n.destination),
            destination: s.destination || null, furniture: s.furniture || null, length: s.length || 0,
            // a preview needs decoded clips (scenes whose files weren't found are listed with none)
            preview: (s.speeds || []).some((sp) => (sp.clips || []).some(Boolean)) };
      } catch (e) { console.warn("no animation export (tools/anim-export.ps1):", e.message); }
      try {
        for (const s of await S.api("/api/scenes")) {
          const have = scenes[s.id];
          if (!have) { scenes[s.id] = Object.assign({ preview: false }, s, { navigations: s.navigations || [] }); continue; }
          // the export has no slot types: take them (and the sexes) from the scene list (creature slots)
          if (Array.isArray(s.actors) && s.actors.length === have.actors.length)
            have.actors = have.actors.map((a, i) => Object.assign({}, a, s.actors[i]));
        }
      } catch (e) { console.warn("no scene list:", e.message); }
      S.state.scenes = scenes; S.emit("scenes", scenes);
      return scenes;
    },
  };
})();
