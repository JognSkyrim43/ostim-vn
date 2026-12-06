/* Languages for the dialogue (docs/schema.md, "Languages").
   Any text in a script pack and data/lines.js (a line's `text`, a choice's `text`, a script's `title`) is either a
   plain string or a map of language code -> text: { en: "Come here.", ru: "Иди сюда." }. A pack has one main language
   (pack.json "language", default English; the DLL puts it on each of the pack's scripts as `language`): a plain string
   is in it, and every text has it. data/lines.js is English.
   Which language shows: the player's pick in Settings, or "auto": the game's language (the DLL reports Skyrim's
   sLanguage), else the browser's, else English. A text without that language falls back to its pack's main language,
   then English, then the first language it has; each miss is logged once, so a translator can find the gaps in
   OStimVN.log.
   The few words the page itself puts into lines ({partners} joins names with "and"; a missing name reads "you",
   "them") and the story ending controls come from WORDS below. */
(function () {
  "use strict";
  /** a language's own name, for the picker (unknown codes show as the code) */
  const NAMES = { en: "English", ru: "Русский", uk: "Українська", de: "Deutsch", fr: "Français", es: "Español",
    it: "Italiano", pl: "Polski", pt: "Português", cs: "Čeština", tr: "Türkçe", ja: "日本語", zh: "中文", ko: "한국어" };
  /** Skyrim's sLanguage:General -> code */
  const GAME = { ENGLISH: "en", RUSSIAN: "ru", GERMAN: "de", FRENCH: "fr", SPANISH: "es", ITALIAN: "it", POLISH: "pl",
    JAPANESE: "ja", CHINESE: "zh", CZECH: "cs", PORTUGUESE: "pt", TURKISH: "tr", KOREAN: "ko", UKRAINIAN: "uk" };
  const WORDS = {
    en: { and: "and", you: "you", You: "You", them: "them",
      storyEnd: "The End", finish: "Finish", continueStory: "Continue", replay: "Replay", replayTag: "Replay",
      offerReplay: "Offer replay at story end",
      replayRefused: "The opening no longer fits the current scene.",
      replayRefusedCast: "The original cast is no longer available.",
      replayUnavailable: "Replay is unavailable in this scene right now.",
      replayRefusedPlace: "This story can't replay from the current position or furniture." },
    ru: { and: "и", you: "ты", You: "Ты", them: "они",
      storyEnd: "Конец", finish: "Завершить", continueStory: "Продолжить", replay: "Повторить", replayTag: "Повтор",
      offerReplay: "Предлагать повтор в конце истории",
      replayRefused: "Начало истории не подходит для текущей сцены.",
      replayRefusedCast: "Прежний состав участников больше недоступен.",
      replayUnavailable: "Сейчас повтор сцены недоступен.",
      replayRefusedPlace: "Историю нельзя повторить из текущей позиции или на этой мебели." },
    de: { and: "und", you: "du", You: "Du", them: "sie" },
    fr: { and: "et", you: "toi", You: "Toi", them: "eux" },
    es: { and: "y", you: "tú", You: "Tú", them: "ellos" },
    pl: { and: "i", you: "ty", You: "Ty", them: "oni" },
    zh: { and: "和", you: "你", You: "你", them: "他们", sep: "、", space: "" },
  };

  let picked = "auto", game = "", available = null;
  // dev: index.html?lang=<code> forces a language (the Settings pick is not changed)
  // (the studio's Play mode changes it with I18n.force)
  let forced = (() => { try { return new URLSearchParams(location.search).get("lang") || ""; } catch (e) { return ""; } })();
  const missed = new Set();

  const hasText = (v) => typeof v === "string" && !!v.trim();
  const isCode = (v) => typeof v === "string" && /^[a-z]{2}$/.test(v);

  /** Languages with at least one authored text in the loaded stories. */
  function storyLanguages() {
    if (available) return available;
    const codes = new Set();
    const add = (v, main) => {
      if (hasText(v)) codes.add(main);
      if (v && typeof v === "object" && !Array.isArray(v))
        for (const [code, value] of Object.entries(v))
          if (isCode(code) && hasText(value)) codes.add(code);
    };
    for (const script of Object.values(window.OSV_SCRIPTS || {})) {
      if (!script || typeof script !== "object") continue;
      const main = isCode(script.language) ? script.language : "en";
      add(script.title, main);
      for (const beat of Object.values(script.beats || {})) {
        if (!beat || typeof beat !== "object") continue;
        add(beat.prompt, main);
        for (const field of ["say", "choices"])
          if (Array.isArray(beat[field]))
            for (const line of beat[field]) add(line?.text, main);
      }
    }
    available = codes;
    return available;
  }

  /** Keep the menu's language order within each group. Include codes supplied by stories. */
  function languages() {
    const storyCodes = storyLanguages();
    const codes = new Set([...Object.keys(NAMES), ...storyCodes]);
    if (picked !== "auto" && isCode(picked)) codes.add(picked);
    const options = Array.from(codes, (code) => ({ code, name: NAMES[code] || code, available: storyCodes.has(code) }));
    return options.filter((l) => l.available).concat(options.filter((l) => !l.available));
  }
  // The built-in trigger lines are English even when no installed story is.
  const has = (c) => c === "en" || storyLanguages().has(c);

  /** the language in use */
  function lang() {
    if (forced) return forced;
    if (picked !== "auto" && picked) return picked;
    if (game && has(game)) return game;
    const nav = String((navigator && navigator.language) || "").slice(0, 2).toLowerCase();
    return has(nav) ? nav : "en";
  }

  /** the main language of the script that plays (its pack's), else English */
  function playing() {
    const D = window.Director, s = D && D.active && D.script;
    return (s && typeof s.language === "string" && s.language) || "en";
  }
  /** a text in the language in use (see the top of this file). main: the main language of the text's pack (default:
      the playing script's) */
  function text(t, main) {
    if (t == null) return "";
    if (typeof t !== "object") return String(t);
    const L = lang(), M = main || playing();
    if (hasText(t[L])) return t[L];
    const fallback = hasText(t[M]) ? t[M] : hasText(t.en) ? t.en : Object.values(t).find(hasText);
    const key = L + ":" + fallback;
    if (!missed.has(key) && window.Bridge) { missed.add(key); Bridge.log("i18n: no '" + L + "' text for: " + String(fallback).slice(0, 80)); }
    return fallback == null ? "" : String(fallback);
  }
  function word(k) { const w = WORDS[lang()] || WORDS.en; return w[k] != null ? w[k] : WORDS.en[k]; }
  /** Overlay labels follow the UI language even when a story has no dialogue in it. */
  function uiWord(k) {
    const code = forced || (picked === "auto" ? game || String(navigator.language || "").slice(0, 2).toLowerCase() : picked);
    return WORDS[code]?.[k] || WORDS.en[k];
  }
  /** "A, B and C" in the language in use */
  function list(names) {
    const n = names.filter(Boolean), sp = word("space") == null ? " " : word("space");
    return n.length <= 1 ? (n[0] || "") : n.slice(0, -1).join(word("sep") || ", ") + sp + word("and") + sp + n[n.length - 1];
  }

  /** "auto" or a code (Settings) */
  function set(code) { picked = code || "auto"; }
  /** the game's sLanguage (state.lang from the DLL) */
  function setGame(s) { game = GAME[String(s || "").toUpperCase()] || ""; }

  /** the scripts changed (loaded from the DLL): list the languages again */
  function reset() { available = null; }

  /** dev: force a language over the Settings pick ("" lets the pick apply again) */
  function force(code) { forced = code || ""; }

  window.I18n = { text, word, uiWord, list, lang, reset, languages, set, setGame, force, get picked() { return picked; } };
})();
