/* Shared by the Studio and browser harness. The DLL resolves scenes against OStim in game. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OsvStandIns = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // Keep these prefix names in step with AnimationPack in Scripts.cpp. A manifest can supply a more specific name.
  const packs = [
    ["oare_", "Open Animations RE"], ["mlc", "Lovemaking Compendium"], ["bdg_", "Bloo's BDG"],
    ["billyychair", "Billyy Chair and Bench Pack"], ["billyytable", "Billyy Table Pack"],
    ["billyywall", "Billyy Wall Pack"], ["billyy", "Billyy's animations"],
    ["oa3pp_", "Open Animations 3P Plus"], ["mnbv", "Night-blooming Violets"],
    ["ocr_", "OStim Community Resource"], ["ocr", "OCreatures"], ["anubs", "Anub's animations"],
    ["leito", "Leito's animations"], ["nibbles", "Nibbles' animations"], ["ostim", "OStim Standalone"],
  ];

  function source(scene, pack) {
    const id = scene.toLowerCase();
    let name = "", longest = 0;
    for (const req of (Array.isArray(pack?.requires) ? pack.requires : [])) {
      if (typeof req?.name !== "string" || !req.name) continue;
      for (const p of [].concat(req.detect?.scene || [])) {
        if (typeof p !== "string" || p.length <= longest || !id.startsWith(p.toLowerCase())) continue;
        name = req.name;
        longest = p.length;
      }
    }
    return name || packs.find(([prefix]) => id.startsWith(prefix))?.[1] || "scene " + scene;
  }

  function missing(script, pack, known) {
    const beats = [];
    for (const [id, beat] of Object.entries(script.beats || {})) {
      const scene = beat?.scene;
      if (typeof scene !== "string" || !scene || known(scene)) continue;
      const fallback = [].concat(beat.fallback || []).find((s) => typeof s === "string" && s && known(s));
      beats.push({ id, scene, source: source(scene, pack), fallback });
    }
    return beats;
  }

  function resolve(script, pack, known) {
    const beats = missing(script, pack, known);
    if (!beats.length) return;
    script.missingAnimationPacks = [...new Set(beats.map((b) => b.source))].sort();
    for (const { id, scene, fallback } of beats) {
      const beat = script.beats[id];
      beat.sceneMissing = scene;
      if (fallback) beat.scene = fallback;
      else delete beat.scene;
    }
  }

  return { missing, resolve };
});
