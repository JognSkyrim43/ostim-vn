/* Portraits for the stage (js/vn.js), from portrait packs (docs/packs.md) served by the DLL's local web server.
   A character (id "player" or "<plugin>|<local form id>") may be in several packs. One pack is used at a time:
     the pack the player picked for the character (Characters page), else the first enabled pack in the pack order.
   Then the image: the emotion's, else "default", else no portrait. Facing and size: the player's setting for the
   character, else the pack's. Portraits.pick() is shared with the Characters page (js/characters.js). */
(function () {
  "use strict";
  const cache = {};                                          // id -> [{ pack, name, editable, facing, scale, images }]
  let settings = { characters: {}, packOrder: [], disabled: [] };

  /** the packs in the player's order: listed ones first, then "user", then the rest by name, the built-in placeholders last */
  function rank(list, s) {
    const order = (s && s.packOrder) || [];
    const at = (p) => {
      const id = p.pack || p.id, i = order.indexOf(id);
      return i >= 0 ? i : id === "user" ? order.length : id === "ostimvn-placeholders" ? order.length + 2 : order.length + 1;
    };
    return list.slice().sort((a, b) => at(a) - at(b) || String(a.name).localeCompare(String(b.name)));
  }
  /** the pack used for a character: its picked pack if available and enabled, else the first enabled one */
  function pick(list, s, id) {
    const off = new Set((s && s.disabled) || []);
    const on = rank((list || []).filter((p) => !off.has(p.pack)), s);
    const want = s && s.characters && s.characters[id] && s.characters[id].pack;
    // automatic: the first pack with a default image (a pack with only some emotions is used when picked)
    return on.find((p) => p.pack === want) || on.find((p) => p.images && p.images.default) || on[0] || null;
  }

  /** the character's portrait: { src, emotions, facing, scale, hidden, pack }, or null when there is nothing to show */
  function entry(id) {
    const p = pick(cache[id], settings, id);
    if (!p) return null;
    const c = (settings.characters || {})[id] || {};
    const emotions = {};
    Object.keys(p.images).forEach((k) => { if (k !== "default") emotions[k] = Api.url(p.images[k]); });
    return { src: p.images.default ? Api.url(p.images.default) : "", emotions, facing: c.facing || p.facing || "left",
      scale: c.scale || p.scale || 1, hidden: !!c.hidden, pack: p.pack };
  }
  /** the image for an emotion: the emotion's, else the default, else "" (no portrait) */
  function src(e, emotion) {
    if (!e || e.hidden) return "";
    return (emotion && e.emotions && e.emotions[emotion]) || e.src || "";
  }

  /** fetch the packs' images and the settings for these characters, then redraw the stage */
  async function load(ids) {
    const todo = (ids || []).filter((id) => id && !(id in cache));
    try {
      const [s, ...lists] = await Promise.all([Api.settings()].concat(todo.map((id) => Api.portraits(id))));
      settings = { characters: {}, packOrder: [], disabled: [], ...(s || {}) };
      todo.forEach((id, i) => { cache[id] = Array.isArray(lists[i]) ? lists[i] : []; });
    } catch (e) {
      todo.forEach((id) => { cache[id] = cache[id] || []; });   // no server: no portraits
    }
    if (window.VN) VN.refreshStage();
  }
  function reload(ids) { Object.keys(cache).forEach((k) => delete cache[k]); return load(ids).then(() => Bridge.log("portraits: reloaded; hidden " + Object.keys(settings.characters || {}).filter((k) => settings.characters[k].hidden).join(", "))); }

  window.Portraits = { entry, src, load, reload, pick, rank };
})();
