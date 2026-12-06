(function (root) {
  "use strict";

  // Match i18n.js's fallback order. A plain string is always in the pack's source language.
  function select(text, lang, main) {
    if (typeof text === "string") return { text, language: main };
    const found = [lang, main, "en", ...Object.keys(text || {})]
      .find((code) => typeof text?.[code] === "string" && text[code].trim());
    return found ? { text: text[found], language: found } : { text: "", language: main };
  }

  function key(kind, entries, index, main) {
    const signature = (entry) => JSON.stringify([entry?.who || "", select(entry?.text, main, main).text]);
    const value = signature(entries[index]);
    const occurrence = entries.slice(0, index).filter((entry) => signature(entry) === value).length;
    return JSON.stringify([kind, value, occurrence]);
  }

  const api = { select, key };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ReviewKey = api;
})(typeof window === "object" ? window : null);
