// The OStim VN Studio MCP tools: definitions (name, description, JSON schema) and handlers, shared by the Node MCP
// server (tools/studio-mcp, files on disk) and the Studio page (js/mcp/host.js, the packs it has open). Every handler
// returns { text } or throws a UserError (what is wrong, how to fix it, a corrected call).
// makeTools(D, { guideText, installQuestTools }) -> { TOOLS, outline, runCheck, questItems }. D is the host: the scene
// data, the packs and how they are read and written (tools/studio-mcp/data.js in Node, js/mcp/host.js in the Studio).
// Every pack call on D is awaited, so a host may answer it with a promise.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.OsvMcpTools = factory;
})(typeof self !== "undefined" ? self : this, function makeTools(D, deps) {
"use strict";
const { guideText, installQuestTools } = deps;
const TOPICS = ["all", "workflow", "features", "quests", "checklist", "critic", "rules", "session", "example"];
// each pack's contents at its last check (the check tool says when nothing changed since)
const lastCheck = new Map();
/** the checklist in short, for a passing check's reply */
const CHECKLIST_SHORT = [
  "Must: list each ask of the user's latest message and the call that built it; anything without one is not done (choices when asked, spicy when asked)",
  "Must: do the lines match each beat's scene (scene_info), and each start's conditions its text (indoors, time, place)?",
  "Must: undress and sex scenes come after the choice that leads to them; climax \"allow\" only after a \"hold\"",
  "Must: can every branch, gated start and ending happen? Walk them with would_play \"choices\" / preview_quest",
  "Then consider (optional): a fuller night (build-up, foreplay, 2+ positions, climax, an afterglow with talk), choices, emotions, next_scenes order, base fallbacks, other pairings, how it starts (guide {\"topic\": \"checklist\"})",
];

const { UserError } = D;

const STORY_ID = /^[a-z0-9][a-z0-9-]*$/, BEAT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/, PACK_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
// a text's words: a plain string, else (a map) the main language, English, or the first language it has
const txt = (t, main) => (typeof t === "string" ? t : isObj(t) ? (main && t[main]) || t.en || Object.values(t)[0] || "" : "");
const LANG = /^[a-z]{2}$/;
const mainOf = (pack) => D.TranslateCore().mainOf(pack && pack.meta);
const short = (s, n) => { s = String(s).replace(/\s+/g, " "); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const j = (v, r, n) => JSON.stringify(v, r, n);
const nextText = (next) => Array.isArray(next) ? j(next) : next;
/** JSON with one line per top-level key and per object in a top-level list (scene lists: compact, still readable) */
const NL = String.fromCharCode(10);
const jl = (o) => "{" + NL + Object.entries(o).filter((e) => e[1] !== undefined).map(([k, v]) => " " + JSON.stringify(k) + ": " +
  (Array.isArray(v) && v.length && isObj(v[0]) ? "[" + NL + v.map((x) => "  " + JSON.stringify(x)).join("," + NL) + NL + " ]" : JSON.stringify(v))).join("," + NL) + NL + "}";

// ---------------------------------------------------------------- arguments

function need(args, key, example, what) {
  const v = args[key];
  if (v === undefined || v === null || v === "") throw new UserError(`'${key}' is missing${what ? ": " + what : ""}`, `add "${key}" to the call`, example);
  return v;
}
function str(args, key, example, what) {
  const v = need(args, key, example, what);
  if (typeof v !== "string") throw new UserError(`'${key}' must be a string, not ${j(v)}`, `write it in quotes`, example);
  return v.trim();
}

/** a pack argument -> absolute folder. create: make it when missing (a plain name goes to out/studio/<name>) */
async function packDir(args, example, create) {
  const a = str(args, "pack", example, 'a pack folder like "out/studio/my-stories" or a pack id like "my-stories" (list_packs shows them)');
  const found = await D.findPack(a);
  if (found) return found;
  if (!create) {
    const ids = (await D.listPacks()).map((d) => D.relOf(d));
    throw new UserError(`no pack '${a}'`, `use one of: ${ids.join(", ")}. new_story makes a new pack`, example);
  }
  const p = a.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!p.includes("/") && !PACK_NAME.test(p)) throw new UserError(`'${a}' is not a pack name`, 'use lower-case letters, digits, . _ - (e.g. "my-stories")', example);
  if (args.language != null && !(typeof args.language === "string" && LANG.test(args.language))) throw new UserError(`language '${args.language}' is not a two-letter code`, '"en" (default), "de", "ru", ...', example);
  const made = await D.createPack(D.newPackDir(p), args.pack_name || p.split("/").pop(), args.author);
  // the new pack's main language: every text is written in it
  if (args.language) { const pk = await D.loadPack(made); await D.saveMeta(made, Object.assign({}, pk.meta, { language: args.language })); }
  return made;
}

function storyOf(pack, args, example) {
  const id = str(args, "story", example, "the story (script) id");
  if (!pack.scripts[id] || typeof pack.scripts[id] !== "object") {
    const ids = Object.keys(pack.scripts);
    const near = ids.length ? D.CheckCore().nearest(id, ids, 3) : [];
    throw new UserError(`the pack '${pack.rel}' has no story '${id}'`, ids.length ? `use one of: ${ids.join(", ")}${near.length ? ` (closest: ${near.join(", ")})` : ""}` : "make one with new_story", example);
  }
  return id;
}

/** a scene id -> the installed id (any case). Unknown -> UserError with the closest ids */
function sceneId(S, id, what, example) {
  if (typeof id !== "string" || !id.trim()) throw new UserError(`${what} must be a scene id string`, "find one with find_scenes", example);
  const s = D.sceneOf(S, id.trim());
  if (s) return s.id;
  const near = D.CheckCore().nearest(id.trim(), S.ids, 5);
  throw new UserError(`${what} '${id}' is not an installed OStim scene (${S.list.length} scenes are installed)`,
    near.length ? `did you mean ${near.join(", ")}? Or search with find_scenes` : "search with find_scenes (filters: pairing, furniture, actions)", example);
}

/** speakers a story knows: player, partner, partnerN, narrator, and its cast roles */
function speakers(scripts, id) {
  const s = D.CheckCore().effective(scripts, scripts[id]) || {};
  return ["player", "partner", "partner2", "narrator"].concat(Object.keys(s.cast || {}).filter((r) => r !== "player"));
}
/** a line from an object or "who (emotion): text" */
function line(scripts, id, l, i, example) {
  if (typeof l === "string") {
    const m = /^\s*([A-Za-z][\w-]*)\s*(?:\(([^)]*)\))?\s*:\s*([\s\S]+)$/.exec(l);
    if (!m) throw new UserError(`line ${i}: "${short(l, 60)}" has no speaker`, 'write it as { "who": "player", "text": "..." } or "player: ..."', example);
    l = { who: m[1], text: m[3].trim() }; if (m[2]) l.emotion = m[2].trim();
  }
  if (!isObj(l)) throw new UserError(`line ${i} must be { "who": "...", "text": "..." }`, "give each line a who and a text", example);
  const known = speakers(scripts, id);
  let who = typeof l.who === "string" ? l.who.trim() : "";
  const low = who.toLowerCase();
  if (!who) throw new UserError(`line ${i} has no 'who'`, `use one of: ${known.join(", ")}`, example);
  if (!D.CheckCore().WHO.test(who) && !known.includes(who)) {
    const hit = known.find((k) => k.toLowerCase() === low) || (D.CheckCore().WHO.test(low) ? low : null);
    if (hit) who = hit;
    else throw new UserError(`line ${i}: who '${l.who}' is not a speaker of this story`,
      `use one of: ${known.join(", ")}. To add a named character, add a cast role: edit_story {"set": {"cast": {"${low.replace(/[^a-z0-9_-]/g, "") || "role"}": {"id": "<plugin>|<6 hex>"}}}} (list_characters gives the id)`, example);
  }
  const text = l.text;
  if (!(typeof text === "string" && text.trim()) && !(isObj(text) && Object.values(text).every((x) => typeof x === "string"))) throw new UserError(`line ${i} has no text`, 'add "text": "..." (English), or { "en": "...", "de": "..." }', example);
  const out = { who, text: typeof text === "string" ? text.trim() : text };
  if (l.emotion != null && l.emotion !== "") { if (typeof l.emotion !== "string") throw new UserError(`line ${i}: emotion must be a word`, "happy, sad, angry, shy, surprised or default", example); out.emotion = l.emotion.trim(); }
  if (l.emotions !== undefined) {
    const story = D.CheckCore().effective(scripts, scripts[id]) || {};
    const errors = D.CheckCore().portraitEmotionErrors(l.emotions, new Set(Object.keys(story.cast || {})));
    if (errors.length) throw new UserError(`line ${i}: ${errors.join("; ")}`, 'use "emotions": {"partner": "happy"}', example);
    out.emotions = l.emotions;
  }
  if (l.expression != null && l.expression !== "") {
    const A = D.CheckCore().Actions;
    if (typeof l.expression !== "string" || (A && !A.NAME.test(l.expression))) throw new UserError(`line ${i}: expression must be an OStim expression event`, "kiss, moan, spank, climax (mods add more), or none", example);
    out.expression = l.expression.trim();
  }
  if (l.requires !== undefined) out.requires = l.requires;
  for (const k of Object.keys(l)) if (!["who", "text", "emotion", "emotions", "expression", "requires"].includes(k)) throw new UserError(`line ${i}: unknown field '${k}'`, "a line has who, text, emotion, emotions, expression and requires", example);
  return out;
}
function lines(scripts, id, list, example) {
  if (list == null) return [];
  if (!Array.isArray(list)) list = [list];
  return list.map((l, i) => line(scripts, id, l, i, example));
}
function sets(v, example) {
  if (v == null) return undefined;
  if (!isObj(v)) throw new UserError(`sets must be { "flag": value }`, 'e.g. { "mymod.kissed": 1 } or { "mymod.trust": "+1" }', example);
  for (const [k, x] of Object.entries(v)) if (!(Number.isInteger(x) || /^[+-]\d+$/.test(String(x)))) throw new UserError(`sets '${k}': ${j(x)} is not a whole number or "+1" / "-1"`, `write { "${k}": 1 } or { "${k}": "+1" }`, example);
  return v;
}

// ---------------------------------------------------------------- check

function checkOpts(S, pack) {
  // the same scene options as tools/check-scripts.js (data.js checkOptions)
  return Object.assign(D.checkOptions(S), { packOf: () => pack.id, mainOf: () => mainOf(pack) });
}

/** a fix for a checker message: the call or snippet that fixes it */
function fixFor(it) {
  const m = it.msg, b = it.beatId, pk = it.pack || "<pack>", ref = `"pack": "${pk}", "story": "${it.scriptId}"`;
  if (/^quests\.json/.test(it.where || "") && /version for/.test(m)) return `add a version of the story for them: new_story {"pack": "${pk}", "version_of": "<the start's story>", "pairing": "<e.g. FF>", "start_scene": "<a scene for them>"}; or narrow the start's Who: add_start {"quest": "${it.quest}", "id": "${it.start}", "when": {"pairing": "MF"}, ..., "replace": true}`;
  if (/^quests\.json/.test(it.where || "")) return it.start ? `change the start: add_start {"quest": "${it.quest}", "id": "${it.start}", ..., "replace": true}` : `change the quest: edit_quest {"quest": "${it.quest || "<quest>"}", ...} (list_quests shows it)`;
  if (/"api": 2/.test(m)) return `export_esp or any quest tool sets it; or add "api": 2 to pack.json`;
  if (/a cast role or everyone/.test(m) && !/\b(undress|dress)$/.test(it.where || "")) return `who: player, partner, partner2, a cast role (edit_story {${ref}, "set": {"cast": ...}}), or everyone`;
  const ci = (/choice (\d+)$/.exec(it.where || "") || [])[1], li = (/line (\d+)$/.exec(it.where || "") || [])[1];
  const R = [
    // how the story reads (warnings: each optional)
    [/^choice text is/, () => `set_choice {${ref}, "beat": "${b}", "index": ${ci || 0}, "text": "<a few words, e.g. Take her to the bed>"}; move the detail into a line: add_line {${ref}, "beat": "<the beat it leads to>", "at": 0, ...}`],
    [/^line is \d+ characters/, () => `split it: add_line {${ref}, "beat": "${b}", "replace": ${li || 0}, "lines": ["<who>: <first sentence>", "<who>: <the rest>"]}`],
    [/say nearly the same thing/, () => `drop the repeat: add_line {${ref}, "beat": "${b}", "remove": ${(/and (\d+) say/.exec(m) || [])[1] || 1}}, or replace it with a line that moves things on ("replace" instead of "remove")`],
    [/^only narrator lines/, () => `add a line from someone in the scene: add_line {${ref}, "beat": "${b}", "who": "<partner or a cast role>", "text": "...", "expression": "moan"}; optional extras: edit_beat {${ref}, "beat": "${b}", "set": {"excitement": {"<role>": 60}, "undress": "all"}}`],
    [/^"(now|allow)" on a beat whose scene .* has no sex/, (x) => `keep any "hold" on the earlier beats (the user may want it held till the end). Move the release to the sex beat: edit_beat {${ref}, "beat": "<the sex beat>", "set": {"climax": {"player": "${x[1]}"}}} and edit_beat {${ref}, "beat": "${b}", "remove": ["climax"]} (move the finishing line too: add_line); or go here when it happens: edit_beat {${ref}, "beat": "<the sex beat>", "set": {"onClimax": {"player": "${b}"}}}`],
    [/^a big step: scene '(.*?)' .* after '(.*?)' .*in beat '(.*?)'/, (x) => `steps between: next_scenes {"scene": "${x[2]}", "to": "${x[1]}", "fits_story": {"pack": "${pk}", "story": "${it.scriptId}"}}; add one: add_beat {${ref}, "id": "closer", "after": "${x[3]}", "scene": "<a step>", "lines": [...]} (kissing, undressing ("undress": "all", or find_scenes {"tags": ["undressing"], "include_transitions": true}), foreplay). Or keep it: the jump may be wanted`],
    [/^no build-up before the first sex step '(.*?)'/, (x) => `a step before it: next_scenes {"scene": "<a calmer scene>", "to": "<the sex scene>", "fits_story": {"pack": "${pk}", "story": "${it.scriptId}"}} or find_scenes {"fits_story": {...}, "actions_any": ["kissing", "handjob", "blowjob", "cunnilingus"]}; add it with add_beat {${ref}, "id": "foreplay", "after": "<the beat before '${x[1]}'>", "scene": "<id>", "lines": [...]} (when '${x[1]}' is the start beat: add_beat without "after" and "next": "${x[1]}", then edit_story {"set": {"start": "<the new beat>"}}). Or keep it: a sudden start may be wanted`],
    [/^the sex is a single scene step|^only one sex position \('(.*?)'\)/, (x) => `another position: next_scenes {"scene": "${x[1] || "<the sex scene>"}", "fits_story": {"pack": "${pk}", "story": "${it.scriptId}"}}, then add_beat {${ref}, "after": "${b}", "id": "more", "scene": "<id>", "lines": [...]}; then a climax ("climax": "now", or onClimax to an afterglow beat) and an afterglow where they talk. Or keep it short when the user wants that`],
    [/^same people as '(.*?)' .*"then": \{"story": "(.*?)", "furniture": "(.*?)"\}/, (x) => `join them: edit_beat {"pack": "${pk}", "story": "${x[1]}", "beat": "<its last beat>", "set": {"end": true, "then": {"story": "${x[2]}", "furniture": "${x[3]}"}}}. Or keep them apart (separate meetings)`],
    [/^this version has/, () => `read_story {"pack": "${pk}", "story": "${it.scriptId}"} shows both; copy the missing beats into the version with add_beat / set_choice {"pack": "${pk}", "story": "${it.scriptId}", ...} (scenes for its actors: find_scenes {"fits_story": {"pack": "${pk}", "story": "${it.scriptId}"}}), or keep the version shorter on purpose`],
    [/start beat '(.*)' does not exist/, (x) => `set "start" to a beat that exists: edit_story {${ref}, "set": {"start": "<beat id>"}}, or add_beat {"id": "${x[1]}"}`],
    [/has none of next \/ choices \/ end/, () => `give it an ending: edit_beat {${ref}, "beat": "${b}", "set": {"end": true}} or {"set": {"next": "<beat>"}}`],
    [/use exactly one of next \/ choices \/ end/, () => `keep one: edit_beat {${ref}, "beat": "${b}", "remove": ["end"]} (or "next" / "choices")`],
    [/conditional next needs a fallback/, () => `add {"beat":"<fallback>"} last in the next list with edit_beat on '${b}'`],
    [/never selected after an unconditional entry/, () => `put the conditional entries before the fallback with edit_beat on '${b}'`],
    [/next '(.*)' does not exist/, (x) => `add the beat: add_beat {${ref}, "id": "${x[1]}", "lines": [...]}, or point at a beat that exists`],
    [/who '(.*)' is not player/, () => `use player, partner, partner2, narrator or a cast role; or add the role: edit_story {${ref}, "set": {"cast": {...}}}`],
    [/who '(.*)':.*no name/, () => `give the line to someone in the scene (player, partner, narrator)`],
    [/unknown placeholder \{(.*)\}/, () => `use {player}, {partner}, {partner2}, {partners} or {<cast role>}`],
    [/no path reaches an end/, (x) => `end it: edit_beat {${ref}, "beat": "${(/beat '(.*)'/.exec(m) || [])[1] || b}", "set": {"end": true}}, or point its next at a beat that ends`],
    [/never reached from the start/, (x) => `link it: set_choice {"beat": "<earlier beat>", "next": "${(/beat '(.*)'/.exec(m) || [])[1]}"} or edit_beat {"set": {"next": ...}}; or delete it: edit_beat {"delete": true}`],
    [/is a transition/, () => `use the scene it leads to (scene_info shows "transition_to"); a transition (an undressing scene) may be the scene of a later beat, not the first one or a fallback`],
    [/blocks all undressing/, () => `drop "undress" from the story's setup: edit_story {${ref}, "set": {"setup": {<the setup without "undress">}}}`],
    [/OStim expression event|from 0 to 100|"hold" \(not yet\)|equip object type|true \(muted\)/, () => `edit_beat {${ref}, "beat": "${b}", "set": {"expression": {"lydia": "kiss"}, "excitement": {"lydia": 60}, "climax": {"player": "hold"}, "equip": {"lydia": "strapon"}, "mute": true}}; each field also takes a bare value for everyone`],
    [/onClimax|use \{ "<who>": "<beat>" \}/, () => `edit_beat {${ref}, "beat": "${b}", "set": {"onClimax": {"lydia": "<a beat that exists>"}}} (who: player, partner, a cast role, everyone); for the whole story edit_story {${ref}, "set": {"onClimax": {...}}}`],
    [/has a scene and a sequence/, () => `edit_beat {${ref}, "beat": "${b}", "remove": ["scene"]}`],
    [/has a sequence and choices|OStim sequence id/, () => `a sequence beat goes on by itself: edit_beat {${ref}, "beat": "${b}", "set": {"next": "<beat>"}}; the id is a file name in SKSE/Plugins/OStim/sequences without .json`],
    [/is not a part|a list of parts|names nobody|a cast role or everyone/, () => `edit_beat {${ref}, "beat": "${b}", "set": {"undress": "all"}} or {"undress": {"lydia": ["top", "bottom"]}}; parts: head, top, bottom, hands, feet, or a slot number 30-61; who: player, partner, partner2, a cast role, everyone`],
    [/puts the actors in other slots|is for .*; the pairing|has \d+ actors?; /, () => `pick a scene that fits: find_scenes {"fits_story": {"pack": "${pk}", "story": "${it.scriptId}"}}, then edit_beat {${ref}, "beat": "${b}", "set": {"scene": "<id>"}}`],
    [/from an animation pack|no fallback is a base OStim scene/, () => `add a base OStim stand-in: find_scenes {"pack": "base", "fits_story": {"pack": "${pk}", "story": "${it.scriptId}"}}, then edit_beat {${ref}, "beat": "${b}", "set": {"fallback": "<base scene id>"}}. When that finds none (base OStim has no scene for this furniture), a base scene with the same actors standing or on other furniture works too (find_scenes {"pack": "base", "fits_story": ..., "furniture": "none"}; check then warns about its furniture), or keep this warning: players without the pack don't get the story`],
    [/wants a (male|female) actor in slot/, () => `fine when the actors fit; for other players add a version: new_story {"pack": "${pk}", "version_of": "${it.scriptId}", "pairing": "<e.g. FF>", "start_scene": "<a scene for them>"}`],
    [/looks like a base OStim id/, () => `use one of the closest ids it names: edit_beat {"beat": "${b}", "set": {"scene": "<id>"}}`],
    [/^no lines$/, () => `add_line {${ref}, "beat": "${b}", "who": "player", "text": "..."}`],
    [/^mixes furniture/, () => `one story per furniture, chained with "then": keep the beats of one furniture here and end the last of them with edit_beat {${ref}, "beat": "<its last beat>", "set": {"end": true, "then": {"story": "<next story id>", "furniture": "bench"}}}; make the next story with new_story {"pack": "${pk}", "id": "<next story id>", "start_scene": "<a bench scene>", ...} and give it edit_story {"set": {"setup": {"furniture": {"type": "bench"}}}}; chain on to a bed story the same way (standing -> bench -> bed is three stories). guide {"topic": "features"}, "Furniture and chains"`],
    [/but the story has no furniture/, () => `when the whole story plays there: edit_story {${ref}, "set": {"setup": {"furniture": {"type": "<that furniture>"}}}} (standing scenes play on it too). Else move this beat into its own story on that furniture and lead to it with "then" from an end beat: edit_beat {"beat": "<the end beat before>", "set": {"end": true, "then": {"story": "<the furniture story>", "furniture": "<type>"}}}`],
    [/one story plays on one furniture$/, () => `use a scene for the story's furniture (find_scenes {"fits_story": {"pack": "${pk}", "story": "${it.scriptId}"}}), or move this beat into a story on its own furniture, led to with "then" (edit_beat {"set": {"end": true, "then": {"story": "...", "furniture": "..."}}})`],
    [/is on a|has no furniture, but/, () => `use scenes for the story's furniture (find_scenes {"fits_story": ...}), or change it: edit_story {"set": {"setup": {"furniture": {"type": "bed"}}}} / {"furniture": false}`],
    [/^no title$/, () => `edit_story {${ref}, "set": {"title": "..."}}`],
    [/the cast needs/, () => `make the cast smaller (edit_story "remove"/"set" cast), mark a role "optional": true, or use a pairing with more actors`],
    [/is not a pairing|pairing/, () => `use letters like "MF", "FF", "M", or [{"sex": "F"}, {"type": "troll"}]`],
    [/same actors/, () => `give this version another pairing (edit_story "set": {"pairing": ...}) or delete it`],
    [/never plays/, () => `give the earlier version a narrower pairing, or move this one before it`],
    [/not installed in this load order/, () => `pick an installed scene with find_scenes, or add an installed "fallback"`],
    [/placeholder text/, () => `replace it: add_line {"beat": "${b}", "replace": <index>, "who": ..., "text": "..."}`],
    [/unknown field '(.*)'/, (x) => `remove it: edit_beat / edit_story {"remove": ["${x[1]}"]}`],
  ];
  for (const [re, f] of R) { const x = re.exec(m); if (x) return f(x); }
  return "see guide {\"topic\": \"rules\"}";
}

/** the story's one sex step when it ends the story (no "then"): what could follow it, as a next_step; else null */
function afterSex(S, s, id, pack) {
  const cc = D.CheckCore(), beats = (s && s.beats) || {};
  const lv = (k) => { const sc = isObj(beats[k]) && beats[k].scene; return sc ? cc.sceneLevel(S.checkMap[sc]) : null; };
  const sex = Object.keys(beats).filter((k) => (lv(k) || 0) >= 4);
  if (sex.length !== 1 || !beats[sex[0]].end || beats[sex[0]].then) return null;
  const k = sex[0];
  return `'${k}' (sex) ends the story. What can follow (unless the user wants it short): another position (next_scenes {"scene": "${beats[k].scene}", "fits_story": {"pack": "${pack.rel}", "story": "${id}"}}, then add_beat {"after": "${k}", ...}), a climax ("climax": "now" on the last sex beat, or onClimax to the next beat), an afterglow where they talk (add_beat with a cuddling or lying scene and lines from both). When done: check {"pack": "${pack.rel}", "story": "${id}"}`;
}

/** a note when OStim has no move between the beat before and this beat's scene (the scene jumps): where to look for
    steps between. null when there is a move, a scene is unknown or a transition, or the scene stays */
function jumpNote(S, pack, id, fromBeat, from, to) {
  if (typeof from !== "string" || typeof to !== "string" || !from || !to || from.toLowerCase() === to.toLowerCase()) return null;
  const cc = D.CheckCore(), a = cc.findScene(S.checkMap, from), b = cc.findScene(S.checkMap, to);
  if (!a || !b || a[1].destination || b[1].destination || !(a[1].navigations || []).length || cc.moveBetween(S.checkMap, from, to)) return null;
  return `note: OStim has no move from '${a[0]}' (beat '${fromBeat}') to '${b[0]}', so the scene jumps. Smoother: next_scenes {"scene": "${a[0]}", "to": "${b[0]}", "fits_story": {"pack": "${pack.rel}", "story": "${id}"}} (each step can be a beat), or a scene from next_scenes {"scene": "${a[0]}"}. Keep the jump if it is wanted`;
}

/** check-core over a pack's scripts, plus two hints only this server gives (warnings: not installed here, TODO text) */
function runCheck(S, pack, scripts) {
  const cc = D.CheckCore();
  let r;
  try { r = cc.check(scripts, checkOpts(S, pack)); }
  catch (e) { return { items: [{ level: "error", where: "checker", msg: "stopped on an unexpected value: " + e.message, scriptId: "", beatId: "" }] }; }
  const items = r.items.slice();
  const tag = () => items.forEach((it) => { it.pack = pack.rel; });
  items.push(...D.notInstalled(S, scripts));   // tools/check-scripts.js gives these too
  for (const [id, s] of Object.entries(scripts)) {
    if (!isObj(s) || !isObj(s.beats)) continue;
    for (const [bid, b] of Object.entries(s.beats)) {
      if (!isObj(b)) continue;
      (b.say || []).forEach((l, i) => { if (l && /\bTODO\b/.test(txt(l.text))) items.push({ level: "warn", where: `script '${id}' beat '${bid}' line ${i}`, msg: "placeholder text (TODO): write the line", scriptId: id, beatId: bid, source: "mcp" }); });
    }
  }
  tag();
  return { items };
}
const key = (it) => it.where + "|" + it.msg;
const groupIds = (scripts, id) => { const s = scripts[id]; const main = s && typeof s.versionOf === "string" && scripts[s.versionOf] ? s.versionOf : id; return [main].concat(Object.keys(scripts).filter((k) => isObj(scripts[k]) && scripts[k].versionOf === main)); };
const mine = (items, ids) => items.filter((it) => !it.scriptId || ids.includes(it.scriptId));
const withFix = (it) => Object.assign({ level: it.level, story: it.scriptId || undefined, beat: it.beatId || undefined, where: it.where, msg: it.msg, fix: fixFor(it) }, it.source ? { source: it.source } : {});
function errText(items) { return items.map((it) => `- ${it.where}: ${it.msg}\n  FIX: ${fixFor(it)}`).join("\n"); }

// ---------------------------------------------------------------- outline

function outline(scripts, id) {
  const cc = D.CheckCore(), s0 = scripts[id], s = cc.effective(scripts, s0) || {};
  const out = [];
  const cast = Object.entries(s.cast || {}).map(([r, c]) => r + (c && c.id ? "=" + c.id : "") + (c && c.optional ? " (optional)" : "")).join(", ");
  out.push(`story '${id}'${s0.versionOf ? ` (version of '${s0.versionOf}')` : ""}: "${txt(s.title)}", for ${cc.pairingName(s.pairing)}` +
    `, trigger ${j(s.trigger == null ? "manual" : s.trigger)}${cast ? ", cast: " + cast : ""}${s.setup && s.setup.furniture ? ", furniture: " + (s.setup.furniture.type || "none") : ""}`);
  out.push(`start: ${s.start}`);
  for (const [bid, b] of Object.entries(s.beats || {})) {
    if (!isObj(b)) { out.push(`[${bid}] (not an object)`); continue; }
    out.push(`[${bid}] scene ${b.scene || "(stays as it is)"}${b.fallback ? " (fallback " + [].concat(b.fallback).join(", ") + ")" : ""}${b.speed != null ? ", speed " + b.speed : ""}` +
      (b.dress != null ? ", dress " + j(b.dress) : "") + (b.undress != null ? ", undress " + j(b.undress) : "") +
      ["expression", "excitement", "climax", "equip", "unequip", "mute", "onClimax", "sequence", "noBack"].map((k) => (b[k] != null ? `, ${k} ${j(b[k])}` : "")).join(""));
    (b.say || []).forEach((l, i) => out.push(`   ${i}. ${l && l.who}${l && l.emotion ? " (" + l.emotion + ")" : ""}${l && l.expression ? " [face " + l.expression + "]" : ""}${l && l.emotions ? " [portraits " + j(l.emotions) + "]" : ""}: ${short(txt(l && l.text), 90)}`));
    if (b.prompt) out.push(`   prompt: ${short(txt(b.prompt), 80)}`);
    if (Array.isArray(b.choices)) b.choices.forEach((c, i) => out.push(`   choice ${i}: "${short(txt(c && c.text), 60)}" -> ${c && c.next}${c && c.sets ? " sets " + j(c.sets) : ""}`));
    else if (b.next) out.push(`   -> ${nextText(b.next)}`);
    else if (b.end) out.push("   -> END" + (b.then && b.then.story ? `, then ${b.then.story}${b.then.furniture ? " on a " + b.then.furniture : ""}${b.then.fallback ? " (none near: " + b.then.fallback + ")" : ""}` : ""));
  }
  return out;
}

// ---------------------------------------------------------------- the edit pipeline

/** load a pack, run fn(scripts) on a copy, refuse when the edit adds check errors, save, reply with the outline */
async function edit(args, example, fn, opt) {
  opt = opt || {};
  const S = await D.scenes();
  const dir = await packDir(args, example, opt.create);
  const pack = await D.loadPack(dir);
  const scripts = clone(pack.scripts);
  const res = fn(scripts, pack, S) || {};
  const changed = res.changed || {};
  const ids = res.focus || Object.keys(changed).filter((k) => changed[k] !== null);
  if (!Object.keys(changed).length) throw new UserError("nothing to change", "say what to change", example);
  for (const [k, v] of Object.entries(changed)) { if (v === null) delete scripts[k]; else scripts[k] = v; }
  const before = new Set(runCheck(S, pack, pack.scripts).items.filter((x) => x.level === "error").map(key));
  const after = runCheck(S, pack, scripts).items;
  const group = ids.length ? [...new Set(ids.flatMap((i) => (scripts[i] ? groupIds(scripts, i) : [])))] : [];
  const fresh = after.filter((x) => x.level === "error" && !before.has(key(x)) && (opt.whole || !x.scriptId || group.includes(x.scriptId) || ids.includes(x.scriptId)));
  const strict = opt.whole ? mine(after, group).filter((x) => x.level === "error") : fresh;
  if (strict.length && !args.allow_errors)
    throw new UserError(`refused: this would ${opt.whole ? "leave" : "add"} ${strict.length} check error${strict.length > 1 ? "s" : ""} (nothing was written):\n${errText(strict)}`,
      opt.whole ? "fix the errors and send it again" : `fix the call; or, only if a later call fixes it, repeat it with "allow_errors": true`);
  if (args.dry_run) return { text: j({ ok: true, dry_run: true, would_write: Object.keys(changed), story: ids[0] ? outline(scripts, ids[0]) : [] }) };
  const written = await D.savePack(pack, changed, res.file);
  const its = mine(after, group);
  const errs = its.filter((x) => x.level === "error"), warns = its.filter((x) => x.level === "warn");
  const reply = {
    ok: true, did: res.did || [], pack: pack.rel, files: written.map((f) => pack.rel + "/" + f),
    story: ids[0] && scripts[ids[0]] ? outline(scripts, ids[0]) : undefined,
    check: { errors: errs.length, warnings: warns.length, items: errs.map(withFix).concat(warns.slice(0, 8).map(withFix)) },
  };
  if (warns.length > 8) reply.check.more = `${warns.length - 8} more warnings: run check`;
  // an animation-pack scene without a base stand-in: said at once, not only at check
  const touchedBeats = new Set(res.beats || []);
  const fb = warns.filter((x) => /from an animation pack|no fallback is a base OStim scene/.test(x.msg) && (!touchedBeats.size || touchedBeats.has(x.beatId)));
  if (fb.length) reply.fallback = { note: "players without the animation pack get no story unless a base OStim scene stands in", beats: fb.map((x) => `${x.story || x.scriptId}/${x.beatId}: ${x.msg}`), fix: fixFor(fb[0]) };
  // what the scenes this edit set show: write the lines to it (a kiss in the text needs a kiss in the scene)
  const shows = [...new Set((res.shows || []).filter(Boolean))].map((x) => D.sceneOf(S, x)).filter(Boolean);
  if (shows.length && S.notes && SD()) reply.scene_shows = Object.fromEntries(shows.map((x) => { const r = SD().roles(x); return [x.id, SD().short(x, S.notes, null, 200) + (r.length ? " Roles: " + r.join("; ") : "")]; }));
  if (res.next) reply.next_step = res.next;
  return { text: j(reply, null, 1) };
}

// ---------------------------------------------------------------- scenes in short

function slotStr(sc) {
  return D.CheckCore().sceneSlots(sc).map((x) => (x.type === "npc" ? x.sex : x.type + (x.sex !== "*" ? ":" + x.sex : ""))).join(" + ");
}
function sceneShort(S, s, descLen) {
  const o = { id: s.id, pack: s.pack, slots: slotStr(s), furniture: s.furniture || "none", actions: [...new Set(s.actions.map((a) => a.type))], moves: s.navigations.length };
  if (s.destination) o.transition_to = s.destination;
  if (S.base.has(s.id)) o.base = true;
  if (s.intent) o.intent = s.intent;
  if (s.positions && s.positions.length) o.positions = s.positions;
  if (descLen !== 0 && S.notes) o.desc = SD().short(s, S.notes, null, descLen || 120);
  // who sits, lies or kneels, who is on whom, who sets the pace: write the lines to it
  const r = SD() ? SD().roles(s) : [];
  if (r.length) o.roles = r.join("; ");
  return o;
}
/** js/scene-desc.js: OStimNet's descriptions, intents and positions, and OStim Navigator's auto-description */
const SD = () => D.SceneDesc || (typeof self !== "undefined" && self.OsvSceneDesc);
const lowList = (v) => [].concat(v == null ? [] : v).map((x) => String(x).toLowerCase().trim()).filter(Boolean);
/** what a story needs of a scene: its seated pairing (or start scene's count) and its furniture */
function storyFilter(S, scripts, id, beat, anyFurniture) {
  const cc = D.CheckCore(), s0 = scripts[id], s = cc.effective(scripts, s0);
  const ps = cc.seatedSlots(scripts, s0, S.checkMap, beat);
  let count = ps ? ps.length : 0;
  if (!ps) { const st = s.beats && s.beats[s.start] && D.sceneOf(S, s.beats[s.start].scene); count = st ? st.actors.length : 0; }
  // unset is no furniture, as the checker reads it (a scene on furniture there is an error)
  const fur = s.setup && s.setup.furniture != null ? s.setup.furniture : false;
  return (sc) => {
    if (sc.destination) return false;
    const sl = cc.sceneSlots(sc);
    if (ps) { if (sl.length !== ps.length || !ps.every((w, i) => cc.slotFits(w, sl[i]))) return false; }
    else if (count && sl.length !== count) return false;
    return anyFurniture || cc.furnitureMismatch(fur, sc.furniture) === "";
  };
}
/** a scene's moves, a transition followed to where it leads: [{ id, via? }] */
function movesOf(S, s) {
  const out = [], seen = new Set();
  for (const n of s.navigations) {
    const d = D.sceneOf(S, n);
    const hit = d && d.destination && D.sceneOf(S, d.destination) ? { id: D.sceneOf(S, d.destination).id, via: d.id } : { id: d ? d.id : n };
    if (!seen.has(hit.id)) { seen.add(hit.id); out.push(hit); }
  }
  return out;
}

// ---------------------------------------------------------------- tools

const P = { type: "string", description: 'the pack: a repo folder ("out/studio/my-stories", "scripts/ostimvn") or a pack id ("my-stories"); list_packs shows them' };
const STORY = { type: "string", description: 'the story (script) id, e.g. "mymod-evening-walk"' };
const REQUIRES = { type: "object", description: 'show only when these story requirements pass, e.g. {"flags":{"mymod.trust":">=2"}}' };
const NEXT = { anyOf: [{ type: "string" }, { type: "array", items: {
  type: "object", required: ["beat"], properties: { beat: { type: "string" }, requires: REQUIRES }, additionalProperties: false,
} }], description: 'a beat id or ordered routes [{requires, beat}, {beat}]; the first passing route wins' };
function checkNext(value, beats, ex, own) {
  const example = 'use a beat id or [{"requires":{"flags":{"mymod.trust":">=2"}},"beat":"remember"},{"beat":"meet"}]';
  if (typeof value !== "string" && !(Array.isArray(value) && value.length && value.every((n) => isObj(n) && typeof n.beat === "string" && n.beat)))
    throw new UserError("next needs a beat id or a non-empty list of {beat, requires?}", example, ex);
  for (const target of D.CheckCore().nextTargets(value))
    if (target !== own && !Object.hasOwn(beats, target)) throw new UserError(`next '${target}' is not a beat`, `use one of: ${Object.keys(beats).join(", ")}, or add it with add_beat`, ex);
}
const LINES = { type: "array", description: 'lines, in order: [{ "who": "player"|"partner"|"narrator"|<cast role>, "text": "...", "emotion": "shy", "emotions": {"partner": "happy"} }] or ["lydia (shy): Hello."]. One or two sentences each. emotion sets the speaker’s portrait and takes precedence over emotions, which sets portraits by actor key. Use default to reset a portrait. expression (optional, a face in game): kiss, moan, spank, climax, none; no exact match: the closest one. Each line can have requires', items: { anyOf: [{ type: "object" }, { type: "string" }] } };
const ALLOW = { type: "boolean", description: "keep an edit that adds check errors (a later call fixes them). Default false: such edits are refused" };
const TEXT = { anyOf: [{ type: "string" }, { type: "object" }], description: 'text in the pack\'s main language (list_packs shows it; English by default). Translations: list_translations / set_translations' };
const LANGUAGE = { type: "string", description: 'main language of a new pack (two-letter code, default "en"): every text is written in it' };
const PAIRING = { anyOf: [{ type: "string" }, { type: "array", items: { type: "object" } }], description: 'who the story is for, one letter per actor incl. the player, any order: "MF", "FF", "M" (alone), "MFF"; creatures: [{"sex":"F"},{"type":"troll"}]' };
const STORYREF = { type: "object", description: 'only scenes that fit this story (its actors and furniture): { "pack": "...", "story": "...", "beat": "<beat being changed, optional>" }', properties: { pack: { type: "string" }, story: { type: "string" }, beat: { type: "string" } } };

const SCENE = { type: "string", description: 'an installed OStim scene id (from find_scenes or next_scenes), e.g. "OStim2PStandingHugMF". Leave out to keep the scene as it is' };
const FALLBACK = { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "a base OStim scene (or a list) to play when the scene's animation pack is not installed. find_scenes {\"pack\": \"base\"} finds one" };
const SPEED = { type: "integer", description: "OStim's speed when the beat shows (0, 1, 2...)" };
const CHOICES = { type: "array", items: { anyOf: [{ type: "integer" }, { type: "string" }, { type: "object" }] }, description: 'the story\'s choices in order: an authored index (zero-based, as listed by read_story), the choice\'s text, or the beat it goes to; {"climax": "<who>"} makes that person climax at the beat reached (onClimax)' };
const SETS = { type: "object", description: 'flags to set, e.g. {"mymod.kissed": 1} or {"mymod.trust": "+1"}. Another story can require them (requires.flags)' };
const BEAT = { type: "string", description: 'a beat id of the story, e.g. "talk" (read_story lists them)' };
const DRY = { type: "boolean", description: "true: show the result without writing anything" };
const TOOLS = [];
function tool(name, description, properties, required, handler) {
  TOOLS.push({ name, description, inputSchema: { type: "object", properties, required: required || [], additionalProperties: false }, handler });
}

tool("guide", "The writing guide. Read it first. It has the workflow (plan, find scenes, build beats, choices, extras, check, fix), every feature with an example call (scene search, descriptions, natural scene order, furniture and chains, clothes, choices, emotions, versions, creatures, quests, extending another mod), a checklist to go over before you finish, the format rules, a worked session and a finished story.\n" +
  'Example: {"topic": "all"}. Topics: "all" (default), "workflow", "features", "quests", "checklist", "critic", "rules", "session", "example".',
  { topic: { type: "string", enum: TOPICS, description: '"all" (default) or one part: "workflow", "features", "quests", "checklist", "critic", "rules", "session", "example"' } }, [],
  async (a) => ({ text: guideText(a.topic || "all") }));

tool("list_packs", "List the story packs and the stories in each (id, title, who it is for, versions, file).\n" +
  'Example: {} (all packs) or {"pack": "out/studio/my-stories"}.',
  { pack: P }, [],
  async (a) => {
    const cc = D.CheckCore();
    const dirs = a.pack ? [await packDir(a, { pack: "out/studio/my-stories" })] : await D.listPacks();
    const out = [];
    for (const d of dirs) {
      const p = await D.loadPack(d);
      const stories = Object.entries(cc.groups(p.scripts)).map(([id, ids]) => {
        const s = p.scripts[id];
        return { id, title: txt(s.title, mainOf(p)), for: cc.pairingName(s.pairing), trigger: s.trigger == null ? "manual" : s.trigger, file: p.owner[id], versions: ids.slice(1).map((v) => ({ id: v, for: cc.pairingName(cc.effective(p.scripts, p.scripts[v]).pairing) })) };
      });
      out.push(Object.assign({ pack: p.rel, id: p.id, name: p.meta.name || p.id, language: mainOf(p), translations: D.TranslateCore().languages(p.scripts, mainOf(p)), writable: await D.writable(d), stories }, Object.keys(p.broken).length ? { broken_files: p.broken } : {}));
    }
    return { text: j(out, null, 1) };
  });

tool("read_story", "Read one story: the main script, each version for other pairings (with the fields it inherits from the main script listed under \"inherited\"), an outline, and its check result.\n" +
  'Example: {"pack": "my-stories", "story": "mymod-evening-walk"}. "format": "text" gives the script-text form (docs/script-text.md).',
  { pack: P, story: STORY, format: { type: "string", enum: ["json", "text"] } }, ["pack", "story"],
  async (a) => {
    const ex = { pack: "my-stories", story: "mymod-evening-walk" };
    const S = await D.scenes(), cc = D.CheckCore();
    const pack = await D.loadPack(await packDir(a, ex)), id = storyOf(pack, a, ex);
    const ids = groupIds(pack.scripts, id);
    if (a.format === "text") return { text: D.ScriptText().toText(pack.scripts, { main: mainOf(pack), ids }) };
    const main = pack.scripts[ids[0]];
    const versions = ids.slice(1).map((v) => {
      const s = pack.scripts[v], inherited = {};
      for (const k of cc.INHERITED) if (s[k] === undefined && main[k] !== undefined) inherited[k] = main[k];
      return { id: v, for: cc.pairingName(cc.effective(pack.scripts, s).pairing), script: s, inherited, outline: outline(pack.scripts, v) };
    });
    const its = mine(runCheck(S, pack, pack.scripts).items, ids);
    return { text: j({ pack: pack.rel, file: pack.owner[ids[0]], story: ids[0], for: cc.pairingName(main.pairing), script: main, outline: outline(pack.scripts, ids[0]), versions,
      check: { errors: its.filter((x) => x.level === "error").length, warnings: its.filter((x) => x.level === "warn").length, items: its.map(withFix) } }, null, 1) };
  });

/** the offline index's characters for a name or id (the load order's plugins; [] when the host has none) */
async function indexed(q, limit) {
  if (!D.gameIndex) return { source: "", list: [] };
  try { const r = await D.gameIndex("npc", { query: q, limit: limit || 30 }); return { source: r.source || "", list: Array.isArray(r.list) ? r.list : [] }; }
  catch (e) { return { source: "", list: [] }; }
}
/** a character name or id -> { id, name, female }: the game's (or mock's) list first, then the load order's plugins */
async function character(q, example) {
  const cc = D.CheckCore();
  if (cc.CHAR_ID.test(q)) {
    const r = await D.characters("", 2000);
    const hit = r.list.find((c) => c.id.toLowerCase() === q.toLowerCase());
    if (hit) return hit;
    const x = (await indexed(q, 1)).list.find((c) => c.id.toLowerCase() === q.toLowerCase());
    return x ? { id: x.id, name: x.name, female: x.female, unique: x.unique, race: x.race } : { id: q, name: q };
  }
  let r = await D.characters(q, 50);
  if (!r.list.length) {
    const x = await indexed(q, 50);
    if (x.list.length) r = { source: x.source, list: x.list.map((c) => ({ id: c.id, name: c.name, female: c.female, unique: c.unique, race: c.race })) };
  }
  const exact = r.list.filter((c) => c.name.toLowerCase() === q.toLowerCase());
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    const u = exact.filter((c) => c.unique); if (u.length === 1) return u[0];
    // the same name in a mod and in the game's own masters: the game's character (a mod's copy is named by its id)
    const base = (u.length ? u : exact).filter((c) => /^(skyrim|update|dawnguard|hearthfires|dragonborn)\.esm\|/i.test(c.id)); if (base.length === 1) return base[0];
  }
  const hits = exact.length ? exact : r.list;
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new UserError(`no character named '${q}' (from ${r.source})`, 'give the id instead ("<plugin>|<6 hex>", e.g. "Skyrim.esm|0A2C8E" for Lydia), or search with list_characters', example);
  throw new UserError(`'${q}' matches ${hits.length} characters: ${hits.slice(0, 8).map((c) => `${c.name} (${c.id})`).join(", ")}`, "give the id of the one you mean", example);
}
/** an installed scene to start a template with: fits the pairing, no furniture, not a transition; base OStim first, standing first, then the shortest id */
function defaultStart(S, slots) {
  const cc = D.CheckCore();
  const pref = D.sceneOf(S, "OStim2PStandingApartMF");
  if (pref && (!slots || cc.seatSlots(slots, cc.sceneSlots(pref)))) return pref.id;
  const c = S.list.filter((s) => !s.destination && !s.furniture && s.actors.length && (!slots || cc.seatSlots(slots, cc.sceneSlots(s))));
  const standing = (s) => /Standing/.test(s.id) || (s.actorTags.length > 0 && s.actorTags.every((t) => t.includes("standing")));
  c.sort((x, y) => (S.base.has(y.id) - S.base.has(x.id)) || (standing(y) - standing(x)) || (x.id.length - y.id.length) || (x.id < y.id ? -1 : 1));
  return c.length ? c[0].id : null;
}

tool("new_story", "Make a new story (or a version of one for other actors) from a template: one start beat that ends, already valid. The pack is made when it doesn't exist (a plain name goes to out/studio/<name>).\n" +
  'Example: {"pack": "my-stories", "id": "mymod-evening-walk", "title": "An evening walk", "pairing": "MF", "partner": "Lydia", "start_scene": "OStim2PStandingApartMF", "start_beat": "meet", "lines": [{"who": "lydia", "text": "You\'re quiet tonight, {player}."}]}\n' +
  'partner: a character name or id ("Lydia", "Skyrim.esm|0A2C8E"); she becomes a cast role (role: "lydia") that lines can use as "who". Leave it out for a story with any partner (lines then use "partner").\n' +
  'Version: {"pack": "my-stories", "version_of": "mymod-evening-walk", "pairing": "FF", "start_scene": "<a scene for two women>"} copies the main story\'s beats when start_scene is left out.\n' +
  "Without start_scene a scene that fits the pairing is picked (no furniture, base OStim and standing first); without pairing it is taken from the start scene's slots.",
  { pack: P, id: { type: "string", description: 'new story id, lower-case kebab-case, prefixed with your mod: "mymod-evening-walk"' }, title: TEXT, pairing: PAIRING,
    partner: { type: "string", description: 'a character name or id for the cast ("Lydia"); list_characters finds them. Leave out for any partner' }, role: { type: "string", description: "the cast role name for partner (default: the name's first word, lower case)" },
    start_scene: { type: "string", description: "the first beat's OStim scene id (find_scenes); not a transition. Left out: a standing scene that fits is picked" }, start_beat: { type: "string", description: 'the first beat\'s id, default "start"' }, lines: LINES,
    trigger: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: 'manual (default), quest, scene, test' },
    public: { type: "boolean", description: "true when nearby witnesses should stay. Versions inherit it by default." },
    version_of: { type: "string", description: "make a version of this story for another pairing" }, file: { type: "string", description: 'pack file, default "<id>.json" (a version goes into its main story\'s file)' },
    pack_name: { type: "string", description: "display name of a new pack" }, author: { type: "string", description: "the author of a new pack" }, language: LANGUAGE, allow_errors: ALLOW },
  ["pack"],
  async (a) => {
    const ex = { pack: "my-stories", id: "mymod-evening-walk", title: "An evening walk", pairing: "MF", partner: "Lydia", start_scene: "OStim2PStandingApartMF", lines: [{ who: "lydia", text: "You're quiet tonight, {player}." }] };
    const cc = D.CheckCore(), S = await D.scenes();
    if (a.public !== undefined && typeof a.public !== "boolean") throw new UserError("public must be true or false", 'use "public": true for nearby witnesses', ex);
    let slots = null;
    if (a.pairing != null) { const e = cc.pairingError(a.pairing); if (e) throw new UserError("pairing: " + e, 'use "MF", "FF", "MM", "M" (the player alone), "MFF", or [{"sex":"F"},{"type":"troll"}]', ex); slots = cc.pairingSlots(a.pairing); }
    const start = a.start_scene ? sceneId(S, a.start_scene, "start_scene", ex) : null;
    let ch = null;
    if (a.partner) ch = await character(String(a.partner).trim(), ex);
    const sb = a.start_beat ? String(a.start_beat).trim() : "start";
    if (!BEAT_ID.test(sb)) throw new UserError(`start_beat '${sb}' is not a beat id`, 'use letters, digits, _ and - (e.g. "meet")', ex);
    return edit(a, ex, (scripts, pack) => {
      const did = [];
      if (a.version_of) {
        const main = String(a.version_of).trim();
        if (!isObj(scripts[main])) throw new UserError(`no story '${main}' in ${pack.rel}`, `use one of: ${Object.keys(scripts).join(", ") || "(none)"}`, { pack: pack.rel, version_of: "mymod-evening-walk", pairing: "FF" });
        if (scripts[main].versionOf) throw new UserError(`'${main}' is itself a version of '${scripts[main].versionOf}'`, `use "version_of": "${scripts[main].versionOf}"`, ex);
        if (!slots) throw new UserError("a version needs a pairing", 'add "pairing": "FF" (the actors this version is for)', { pack: pack.rel, version_of: main, pairing: "FF" });
        const id = a.id ? String(a.id).trim() : main + "-" + cc.pairingKey(a.pairing).replace(/npc:/g, "").replace(/\*/g, "any").replace(/[^a-z0-9]+/gi, "").toLowerCase();
        if (!STORY_ID.test(id)) throw new UserError(`id '${id}' is not a story id`, "lower-case letters, digits and -", ex);
        if (scripts[id]) throw new UserError(`the pack already has '${id}'`, "pick another id", ex);
        const v = { versionOf: main, pairing: a.pairing };
        if (a.public !== undefined) v.public = a.public;
        if (start) {
          v.start = sb; v.beats = { [sb]: { scene: start, say: lines(Object.assign({}, scripts, { [id]: v }), id, a.lines, ex), end: true } };
          if (!v.beats[sb].say.length) v.beats[sb].say = [{ who: "narrator", text: "TODO: write the opening line." }];
        } else { v.start = scripts[main].start; v.beats = clone(scripts[main].beats); did.push("copied the main story's beats: change each beat's scene to one for these actors (find_scenes with fits_story)"); }
        did.push(`made the version '${id}' of '${main}' for ${cc.pairingName(a.pairing)}`);
        return { changed: { [id]: v }, file: pack.owner[main], did, focus: [id], next: `check {"pack": "${pack.rel}", "story": "${id}"}` };
      }
      const id = str(a, "id", ex, "the new story id");
      if (!STORY_ID.test(id)) throw new UserError(`id '${id}' is not a story id`, 'lower-case letters, digits and -, e.g. "mymod-evening-walk"', ex);
      if (scripts[id]) throw new UserError(`the pack already has a story '${id}'`, "pick another id, or change it with edit_story / add_beat", ex);
      const title = a.title || need(a, "title", ex);
      const scene = start || defaultStart(S, slots);
      if (!scene) throw new UserError(`no installed scene without furniture fits the pairing ${cc.pairingName(a.pairing)}`, "give start_scene (find_scenes {\"pairing\": ...})", ex);
      if (!start) did.push(`start scene: ${scene} (picked: give start_scene to choose)`);
      const s = { title };
      if (a.public !== undefined) s.public = a.public;
      let p = a.pairing;
      if (p == null) { p = cc.pairingValue(cc.sceneSlots(S.checkMap[scene]).map((x) => ({ type: x.type, sex: x.sex }))); if (p != null) did.push(`pairing ${j(p)} (${cc.pairingName(p)}), from the start scene's slots`); }
      if (p != null) s.pairing = p;
      if (a.trigger != null) s.trigger = a.trigger;
      if (ch) {
        let role = a.role ? String(a.role).trim() : String(ch.name || "partner").split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9_-]/g, "");
        if (!/^[a-z][a-z0-9_-]*$/.test(role) || cc.WHO.test(role)) role = "companion";
        s.cast = { [role]: { id: ch.id } };
        did.push(`cast: '${role}' is ${ch.name || ch.id} (${ch.id}); lines use "who": "${role}" and {${role}}`);
      }
      // a start scene on furniture: the story plays there (one story, one furniture; docs/reference.md section 10)
      const sf = S.checkMap[scene] && S.checkMap[scene].furniture;
      if (sf) { s.setup = { furniture: { type: String(sf).toLowerCase() } }; did.push(`setup.furniture: ${String(sf).toLowerCase()} (the start scene is on one; every beat plays there, standing scenes too; other furniture is another story, reached with "then")`); }
      s.start = sb;
      const tmp = Object.assign({}, scripts, { [id]: s });
      const say = lines(tmp, id, a.lines, ex);
      if (!say.length) { say.push({ who: "narrator", text: "TODO: write the opening line." }); did.push("added a TODO line: replace it with add_line {\"replace\": 0}"); }
      s.beats = { [sb]: { scene, say, end: true } };
      did.push(`made '${id}' in ${pack.rel} with the beat '${sb}' (ends the story)`);
      return { changed: { [id]: s }, file: a.file || id + ".json", did, focus: [id], next: `pick the next beat's scene with next_scenes {"scene": "${scene}", "fits_story": {"pack": "${pack.rel}", "story": "${id}"}} or find_scenes {"fits_story": {"pack": "${pack.rel}", "story": "${id}"}, "text": "..."}, then add_beat {"pack": "${pack.rel}", "story": "${id}", "id": "<next beat>", "after": "${sb}", "scene": "<id>", "lines": [...]}` };
    }, { create: true });
  });

tool("edit_story", "Change a story's own fields: title, trigger, public (true when nearby witnesses should stay), priority, cast, setup, requires, sets, start, pairing, mute (moans for the whole story: true, or {\"lydia\": true}), onClimax ({\"<who>\": \"<beat>\"}, on every beat, after the beat's own). Or delete the story.\n" +
  'Example: {"pack": "my-stories", "story": "mymod-evening-walk", "set": {"trigger": ["manual", "quest"], "cast": {"lydia": {"id": "Skyrim.esm|0A2C8E"}}, "setup": {"furniture": false}}}\n' +
  'setup: {"furniture": {"type": "bed"}} (the story plays on a bed: every beat\'s scene must fit it), {"undress": true} (start undressed; leave out to start dressed), "auto": false (OStim\'s auto mode off). ' +
  'requires (the story is offered only when all pass): {"hour": [18, 4]}, {"follower": "lydia"}, {"flags": {"mymod.trust": ">=2"}}, {"where": {"places": ["inn"], "indoors": true}}, {"nearby": {"lydia": 2000}}, {"quest": {"<plugin>|<6 hex>": ">=20"}}. ' +
  'trigger: "manual" (default: the Play button), "scene" (starts by itself in its start scene), "quest" (a quest start begins it).\n' +
  'soloFallback: on a human + creature version, the id of its solo human version for a new start when all creature scenes and stand-ins are missing.\n' +
  'Remove fields: {"remove": ["priority"]}. Delete: {"delete": true} (delete its versions first). On a version, a field it sets overrides the main story\'s; remove it to inherit again.',
  { pack: P, story: STORY, set: { type: "object", description: "fields to set (whole values): title, trigger, public, priority, cast, setup, requires, sets, start, pairing, mute, onClimax, language, versionOf, soloFallback" }, remove: { type: "array", items: { type: "string" }, description: 'field names to remove, e.g. ["priority"]' }, delete: { type: "boolean", description: "delete the story (its versions first)" }, allow_errors: ALLOW, dry_run: DRY },
  ["pack", "story"],
  async (a) => {
    const ex = { pack: "my-stories", story: "mymod-evening-walk", set: { title: "An evening walk" } };
    const cc = D.CheckCore(), S = await D.scenes();
    return edit(a, ex, (scripts, pack) => {
      const id = storyOf(pack, a, ex), s = scripts[id], did = [];
      if (a.delete) {
        const vs = Object.keys(scripts).filter((k) => isObj(scripts[k]) && scripts[k].versionOf === id);
        if (vs.length) throw new UserError(`'${id}' has versions: ${vs.join(", ")}`, "delete the versions first (edit_story {\"delete\": true} on each)", ex);
        return { changed: { [id]: null }, did: [`deleted '${id}'`], focus: [] };
      }
      const allowed = cc.SCRIPT_KEYS.filter((k) => k !== "beats" && k !== "pack");
      for (const [k, v] of Object.entries(a.set || {})) {
        if (!allowed.includes(k)) throw new UserError(`'${k}' is not a story field you set here`, k === "beats" ? "change beats with add_beat / edit_beat, or replace the whole story with write_story" : `fields: ${allowed.join(", ")}`, ex);
        if (k === "pairing" && cc.pairingError(v)) throw new UserError("pairing: " + cc.pairingError(v), 'use "MF", "FF", "M", or [{"sex":"F"},{"type":"troll"}]', ex);
        if (k === "start" && !(s.beats || {})[v]) throw new UserError(`start '${v}' is not a beat of '${id}'`, `use one of: ${Object.keys(s.beats || {}).join(", ")}`, ex);
        if (k === "public" && typeof v !== "boolean") throw new UserError("public must be true or false", 'use "public": true for nearby witnesses', ex);
        if (k === "sets") sets(v, ex);
        if (k === "mute") actions(v, k, ex);
        if (k === "onClimax") onClimax(v, s.beats || {}, ex);
        if (k === "cast" && isObj(v)) for (const [r, c] of Object.entries(v)) {
          if (!cc.ROLE.test(r) || (cc.WHO.test(r) && r !== "player")) throw new UserError(`cast role '${r}' is not a name`, 'use a name like "lydia" (not partner or narrator)', ex);
          if (c != null && !isObj(c)) throw new UserError(`cast '${r}' must be { "id": "<plugin>|<6 hex>" } or {}`, "list_characters gives ids", ex);
        }
        s[k] = v; did.push(`set ${k}`);
      }
      for (const k of a.remove || []) { if (k === "beats" || k === "start") throw new UserError(`'${k}' can't be removed`, "a story needs start and beats", ex); if (s[k] !== undefined) { delete s[k]; did.push(`removed ${k}`); } }
      if (!did.length) throw new UserError("nothing to change", 'give "set": {...}, "remove": [...] or "delete": true', ex);
      return { changed: { [id]: s }, did, focus: [id] };
    });
  });

// a beat's undress / dress (view/js/clothes.js)
const CLOTHES = { anyOf: [{ type: "string" }, { type: "array", items: { anyOf: [{ type: "string" }, { type: "integer" }] } }, { type: "object" }],
  description: '"all", a list of parts (head, top, bottom, hands, feet, or a slot number 30-61), or per person {"lydia": "all", "player": ["top"], "everyone": ["feet"]}' };
// the optional beat fields in one line each; guide {"topic": "features"} has the details and examples
const BEAT_EXTRAS = 'Optional extras, only if the story wants them (each runs when the beat shows; a bare value for everyone or per person {"lydia": ..., "player": ...}; guide {"topic": "features"} has examples):\n' +
  '- undress / dress: clothes off / back on: "all", ["top", "bottom"], or {"lydia": ["top"]}\n' +
  '- expression: a face (kiss, moan...); excitement: 0-100; climax: "hold", "allow" or "now"\n' +
  '- equip / unequip: an OStim object (strapon, light, book...); mute: true / false\n' +
  '- onClimax: {"<who>": "<beat>"} goes to that beat when they climax and cuts Back history; sequence: an OStim sequence id instead of a scene\n' +
  '- noBack: true makes this beat the earliest one Back can reach';
const NO_BACK = { type: "boolean", description: "true: this beat becomes the earliest beat Back can reach" };
// faces, excitement, climax, equip objects, moans, onClimax, sequence (view/js/actions.js, docs/reference.md 9d)
const ACT_EX = { expression: { lydia: "kiss" }, excitement: { lydia: 60 }, climax: { player: "hold" }, equip: { lydia: "strapon" }, unequip: { lydia: "strapon" }, mute: { lydia: true } };
const PERSON = (what) => ({ description: what + '; a bare value for everyone, or per person {"lydia": ..., "player": ..., "everyone": ...}' });
const ACT_SCHEMA = {
  expression: PERSON('face: an OStim expression event: kiss, moan, spank, climax (mods add more), or "none"'),
  excitement: PERSON("OStim excitement 0-100 (Back restores it)"),
  climax: PERSON('"hold" (not yet), "allow" (again) or "now"'),
  equip: PERSON('an equip object type or a list: strapon, light, tongue, tail, book (mods add more)'),
  unequip: PERSON("the same, taken off"),
  mute: PERSON("true: no moans or talk; false: back on"),
  onClimax: { type: "object", description: '{"<who>": "<beat>"}: when that person climaxes, go to that beat (who: player, partner, a cast role, everyone = anyone)' },
  sequence: { type: "string", description: "an OStim sequence id (SKSE/Plugins/OStim/sequences): plays when the beat shows; when it ends the story goes on. Not with scene or choices" },
};
function actions(v, field, ex) {
  const p = D.CheckCore().Actions.parse(field, v);
  if (p.errors.length) throw new UserError(`${field}: ${p.errors[0]}`, ACT_SCHEMA[field].description, Object.assign({}, ex, { set: { [field]: ACT_EX[field] } }));
  return v;
}
function onClimax(v, beats, ex) {
  const p = D.CheckCore().Actions.parseOnClimax(v);
  const e = p.errors[0] || (p.entries.find((x) => !beats[x.beat]) ? `beat '${p.entries.find((x) => !beats[x.beat]).beat}' does not exist` : "");
  if (e) throw new UserError(`onClimax: ${e}`, `${ACT_SCHEMA.onClimax.description}; beats: ${Object.keys(beats).join(", ")}`, Object.assign({}, ex, { set: { onClimax: { lydia: "<beat>" } } }));
  return v;
}
function sequenceId(v, ex) {
  if (typeof v !== "string" || !D.CheckCore().Actions.NAME.test(v)) throw new UserError("sequence must be an OStim sequence id", ACT_SCHEMA.sequence.description, Object.assign({}, ex, { set: { sequence: "OCR_FM_CaressHug" } }));
  return v;
}

function clothes(v, field, ex) {
  const p = D.CheckCore().Clothes.parse(v);
  if (p.errors.length) throw new UserError(`${field}: ${p.errors[0]}`, CLOTHES.description, Object.assign({}, ex, { set: { [field]: { lydia: ["top", "bottom"] } } }));
  return v;
}

// ---------------------------------------------------------------- going somewhere (a chain to other furniture)

const MOVE = { type: "object", description: 'another place (when the user names one): this beat ends the story here and the same people go on in a new story on that furniture ' +
  '(a chain, "then"; one OStim scene, OStim walks them there). {"furniture": "bed"} (or chair, bench, table, wall...). Optional: "story" (the new story\'s id, ' +
  'default "<story>-<furniture>"; a story that exists is linked, not made), "scene" (its first scene; default a calm one on that furniture), "lines" ' +
  '(its first lines), "title", "fallback" (a story that plays where they are when no such furniture is near)',
  properties: { furniture: { type: "string" }, story: { type: "string" }, scene: { type: "string" }, lines: LINES, title: TEXT, fallback: { type: "string" } } };
/** the furniture key a scene list groups by: a bed's sub-types count as "bed" */
const furnKey = (f) => { const cc = D.CheckCore(), x = String(f || "").toLowerCase(); return !x ? "none" : cc.furnitureChildOf(x, "bed") ? "bed" : x; };
/** the furniture kinds that scenes for these slots (in this order) are on: [{ furniture, scenes, first }], most first */
function furnitureFor(S, slots, except) {
  const cc = D.CheckCore(), n = {};
  for (const s of S.list) {
    if (s.destination || !s.furniture) continue;
    const sl = cc.sceneSlots(s);
    if (slots && !(sl.length === slots.length && sl.every((x, i) => cc.slotFits(slots[i], x)))) continue;
    const k = furnKey(s.furniture);
    if (k === except) continue;
    n[k] = (n[k] || 0) + 1;
  }
  return Object.entries(n).sort((x, y) => y[1] - x[1]).map(([k, c]) => ({ furniture: k, scenes: c, first: cc.furnitureScene(S.checkMap, k, slots, (id) => S.base.has(id)) || undefined }));
}
/** a beat `b` (beat id bid of story id) that moves on to other furniture: it ends the story, and its `then` leads to a
    story on that furniture (made here unless mv.story exists). -> { changed, did, next, newId } */
function moveTo(scripts, pack, S, id, bid, b, mv, ex) {
  const cc = D.CheckCore();
  const mex = Object.assign({}, ex, { move_to: { furniture: "bed" } });
  if (!isObj(mv)) throw new UserError('move_to must be {"furniture": "bed", ...}', MOVE.description, mex);
  const f = String(mv.furniture || "").trim().toLowerCase();
  const s = cc.effective(scripts, scripts[id]) || {};
  const here = s.setup && isObj(s.setup.furniture) && typeof s.setup.furniture.type === "string" ? s.setup.furniture.type.toLowerCase() : "";
  if (!f) throw new UserError("move_to needs a furniture", 'bed, chair, bench, table, wall... (find_scenes {"furniture": "<type>"} shows what there is)', mex);
  if (["none", "standing", "stand", "floor"].includes(f)) {
    throw new UserError("standing up is no move", here && cc.furnitureChildOf(here, "none")
      ? `on a ${here} standing scenes play in this same story: add_beat with a standing scene (find_scenes {"fits_story": {"pack": "${pack.rel}", "story": "${id}"}, "furniture": "none"})`
      : here ? `OStim can't leave a ${here} during a scene: end the story there, or let the next story start where they are ("then" without furniture)` : "the story plays standing already: add_beat with a standing scene", mex);
  }
  const kinds = new Set(S.list.filter((x) => x.furniture).map((x) => String(x.furniture).toLowerCase()));
  if (!kinds.has(f) && ![...kinds].some((k) => cc.furnitureChildOf(k, f))) throw new UserError(`no installed scene is on a '${f}'`, `use one of: ${[...new Set([...kinds].map(furnKey))].sort().join(", ")}`, mex);
  if (here && cc.furnitureChildOf(f, here)) throw new UserError(`the story plays on a ${here} already`, `use scenes for it in this story (find_scenes {"fits_story": {"pack": "${pack.rel}", "story": "${id}"}})`, mex);
  const main = scripts[id] && scripts[id].versionOf ? scripts[id].versionOf : id, did = [], changed = {};
  let nid = mv.story ? String(mv.story).trim() : "";
  if (nid && !STORY_ID.test(nid)) throw new UserError(`move_to.story '${nid}' is not a story id`, "lower-case letters, digits and -", mex);
  if (!nid) { nid = `${main}-${f}`; for (let n = 2; scripts[nid]; n++) nid = `${main}-${f}-${n}`; }
  if (nid === main || nid === id) throw new UserError("move_to.story is this story", "give the id of another story (or leave it out: a new one is made)", mex);
  let firstScene = scripts[nid] ? cc.startScene(cc.effective(scripts, scripts[nid]), S.checkMap) : null;
  if (scripts[nid]) did.push(`'${bid}' leads on to the story '${nid}' (it exists: not changed)`);
  else {
    const slots = cc.seatedSlots(scripts, scripts[id], S.checkMap);
    let scene = null;
    if (mv.scene) {
      scene = sceneId(S, mv.scene, "move_to.scene", mex);
      const sf = S.checkMap[scene] && S.checkMap[scene].furniture;
      if (!sf || !cc.furnitureChildOf(String(sf).toLowerCase(), f)) throw new UserError(`move_to.scene '${scene}' is ${sf ? "on a " + sf : "not on furniture"}, not on a ${f}`, `pick one with find_scenes {"furniture": "${f}", "pairing": ...}, or leave it out`, mex);
    } else {
      scene = cc.furnitureScene(S.checkMap, f, slots, (x) => S.base.has(x));
      if (!scene) throw new UserError(`no scene on a ${f} fits these actors (in their slot order)`, `find_scenes {"furniture": "${f}", "pairing": "${cc.pairingName(s.pairing)}"}; or another furniture`, mex);
      did.push(`the new story starts in ${scene} (picked: give move_to.scene to choose)`);
    }
    const tmp = Object.assign({}, scripts, { [nid]: { cast: s.cast } });
    const say = lines(tmp, nid, mv.lines, mex);
    if (!say.length) say.push({ who: "narrator", text: "TODO: write the first line there." });
    changed[nid] = cc.chainStory(scripts, id, f, { scene, say, title: mv.title });
    firstScene = scene;
    did.push(`made the story '${nid}' on a ${f} (the same people; trigger "quest": only this move starts it, never a Play button)`);
  }
  delete b.next; delete b.choices; delete b.prompt;
  b.end = true;
  b.then = { story: nid, furniture: f };
  if (mv.fallback) b.then.fallback = String(mv.fallback).trim();
  did.push(`'${bid}' ends this story and they move to a ${f}: '${nid}' goes on there` + (mv.fallback ? "" : ' (no such furniture near: the scene ends; "fallback" names a story for that)'));
  const vs = Object.keys(scripts).filter((k) => isObj(scripts[k]) && scripts[k].versionOf === main);
  const next = `go on there: add_beat {"pack": "${pack.rel}", "story": "${nid}", "id": "<next>", "after": "${(changed[nid] || cc.effective(scripts, scripts[nid]) || {}).start || "start"}", ...} (next_scenes {"scene": "${firstScene || "<its scene>"}", "fits_story": {"pack": "${pack.rel}", "story": "${nid}"}})` +
    (vs.length ? `; the versions (${vs.join(", ")}) need the same move: add_beat {"story": "<version>", ..., "move_to": {"furniture": "${f}", "story": "${nid}"}} and a version of '${nid}' for their pairing (new_story {"version_of": "${nid}", ...})` : "");
  return { changed, did, next, newId: nid };
}

tool("add_beat", "Add a beat (a step: one OStim scene and its lines) to a story. With \"after\": the new beat comes right after that beat and takes over how it went on (its next or its end), so the story stays valid. Without next/end the new beat ends the story. " +
  "Pick the scene first: next_scenes {\"scene\": \"<the previous beat's scene>\"} lists OStim's smooth moves from it, find_scenes {\"fits_story\": {...}, \"text\": \"...\"} searches by what it shows.\n" +
  'Example: {"pack": "my-stories", "story": "mymod-evening-walk", "id": "talk", "after": "meet", "scene": "OStim2PStandingHoldingMF", "lines": [{"who": "player", "text": "Just thinking."}]}\n' +
  'Optional: "fallback" (a base OStim scene for an animation pack\'s scene), "next" (a beat id or ordered routes with requires), "end": true, "speed", "prompt", "sets", "hold". Leave out "scene" to keep the scene as it is (dialogue only). After a beat with choices, use set_choice instead.\n' +
  'Another place (when the user names one): "move_to": {"furniture": "bed"} makes this beat end the story with a move to a bed, and a new story there with the same people (lines: "Take her to the bed"). Also chair, bench...\n' +
  BEAT_EXTRAS,
  { pack: P, story: STORY, id: { type: "string", description: 'new beat id, e.g. "talk"' }, after: { type: "string", description: "the beat it follows (it takes over that beat's next or end)" }, scene: SCENE,
    fallback: FALLBACK, lines: LINES, next: NEXT, end: { type: "boolean", description: "true: this beat ends the story" },
    speed: SPEED, prompt: TEXT, sets: SETS, hold: { type: "number", description: "dev tests only: seconds to wait after the last line" }, undress: CLOTHES, dress: CLOTHES, ...ACT_SCHEMA, noBack: NO_BACK, move_to: MOVE, allow_errors: ALLOW, dry_run: DRY },
  ["pack", "story", "id"],
  async (a) => {
    const ex = { pack: "my-stories", story: "mymod-evening-walk", id: "talk", after: "meet", scene: "OStim2PStandingHoldingMF", lines: [{ who: "player", text: "Just thinking." }] };
    const S = await D.scenes();
    return edit(a, ex, (scripts, pack) => {
      const id = storyOf(pack, a, ex), s = scripts[id], beats = s.beats = s.beats || {}, did = [];
      const bid = str(a, "id", ex, "the new beat id");
      if (!BEAT_ID.test(bid)) throw new UserError(`'${bid}' is not a beat id`, 'letters, digits, _ and -, e.g. "talk"', ex);
      if (beats[bid]) throw new UserError(`'${id}' already has a beat '${bid}'`, `pick another id, or change it with edit_beat {"beat": "${bid}"}`, ex);
      const b = {};
      if (a.scene) b.scene = sceneId(S, a.scene, "scene", ex);
      if (a.fallback != null) b.fallback = Array.isArray(a.fallback) ? a.fallback.map((x) => sceneId(S, x, "fallback", ex)) : sceneId(S, a.fallback, "fallback", ex);
      if (a.speed != null) b.speed = a.speed;
      b.say = lines(scripts, id, a.lines, ex);
      if (a.prompt != null) b.prompt = a.prompt;
      if (a.sets != null) b.sets = sets(a.sets, ex);
      if (a.hold != null) b.hold = a.hold;
      if (a.noBack != null) {
        if (typeof a.noBack !== "boolean") throw new UserError("noBack must be true or false", NO_BACK.description, Object.assign({}, ex, { noBack: true }));
        b.noBack = a.noBack;
      }
      if (a.undress != null) b.undress = clothes(a.undress, "undress", ex);
      if (a.dress != null) b.dress = clothes(a.dress, "dress", ex);
      for (const k of ["expression", "excitement", "climax", "equip", "unequip", "mute"]) if (a[k] != null) b[k] = actions(a[k], k, ex);
      if (a.onClimax != null) b.onClimax = onClimax(a.onClimax, Object.assign({ [bid]: b }, beats), ex);
      if (a.sequence != null) { if (a.scene != null) throw new UserError("give scene or sequence, not both", "the sequence moves the scene itself", ex); b.sequence = sequenceId(a.sequence, ex); }
      if (a.next != null && a.end) throw new UserError("give next or end, not both", 'drop one: "next": "<beat>" or "end": true', ex);
      if (a.move_to != null && a.next != null) throw new UserError("give next or move_to, not both", "a move ends this story here and goes on in the story on the new furniture", ex);
      if (a.move_to != null && a.after != null && isObj(beats[a.after]) && beats[a.after].next)
        throw new UserError(`'${a.after}' goes on to '${nextText(beats[a.after].next)}': a move after it would cut that off`, `add the move after the story's last beat, or as a choice: set_choice {"beat": "...", "text": "Take her to the bed", "next": "<new beat>", "move_to": {"furniture": "bed"}}`, ex);
      if (a.next != null) { checkNext(a.next, beats, ex, bid); b.next = a.next; }
      if (a.after != null) {
        const p = beats[a.after];
        if (!isObj(p)) throw new UserError(`after '${a.after}' is not a beat of '${id}'`, `use one of: ${Object.keys(beats).join(", ")}`, ex);
        if (p.choices) throw new UserError(`'${a.after}' ends in choices, so nothing comes "after" it`, `point a choice here: set_choice {"beat": "${a.after}", "text": "...", "next": "${bid}"} (add this beat first without "after", or let set_choice make it with "new_beat")`, ex);
        if (b.next == null && !a.end) { if (p.next) b.next = p.next; else b.end = true; }
        did.push(`'${a.after}' now goes on to '${bid}'` + (p.next ? ` (it went to '${nextText(p.next)}', which now follows '${bid}')` : p.end ? " (it ended the story; now this beat does)" : ""));
        delete p.end; delete p.choices; p.next = bid;
      } else {
        if (b.next == null) b.end = true;
        did.push(`nothing leads to '${bid}' yet: link it with set_choice {"next": "${bid}"} or edit_beat {"set": {"next": "${bid}"}}`);
      }
      if (a.end) b.end = true;
      beats[bid] = b;
      let mv = null;
      if (a.move_to != null) mv = moveTo(scripts, pack, S, id, bid, b, a.move_to, ex);
      if (!b.say.length) did.push(`'${bid}' has no lines: add_line {"beat": "${bid}"}`);
      const jn = a.after != null && b.scene ? jumpNote(S, pack, id, a.after, beats[a.after].scene, b.scene) : null;
      if (jn) did.push(jn);
      did.unshift(`added the beat '${bid}'`);
      const shows = [b.scene].concat(mv ? Object.values(mv.changed).map((x) => x.beats && x.beats[x.start] && x.beats[x.start].scene) : []);
      if (mv) return { changed: Object.assign({ [id]: s }, mv.changed), did: did.concat(mv.did), focus: [id].concat(Object.keys(mv.changed)), file: pack.owner[id], next: mv.next, beats: [bid], shows };
      const sc = b.scene || (a.after && beats[a.after] && beats[a.after].scene);
      const nx = !b.end ? null : afterSex(S, s, id, pack) || `another beat: ${sc ? `next_scenes {"scene": "${sc}", "fits_story": {"pack": "${pack.rel}", "story": "${id}"}}, then ` : ""}add_beat {"after": "${bid}", ...}; a branch: set_choice {"beat": "${bid}", ...}; when done: check {"pack": "${pack.rel}", "story": "${id}"}`;
      return { changed: { [id]: s }, did, focus: [id], next: nx, shows };
    });
  });

tool("edit_beat", "Change, rename or delete one beat.\n" +
  'Example: {"pack": "my-stories", "story": "mymod-evening-walk", "beat": "talk", "set": {"scene": "OStim2PStandingHugMF", "speed": 1}}\n' +
  'Fields for "set": scene, fallback, speed, say (all lines), next, end, then, choices, prompt, sets, test, hold, undress, dress, expression, excitement, climax, equip, unequip, mute, onClimax, sequence, noBack. Setting next, end or choices drops the other two.\n' +
  'then (on an end beat): the same people go on to another story, on other furniture: {"story": "mymod-by-the-fire", "furniture": "chair", "fallback": "mymod-standing-end"} (guide {"topic": "features"}, Furniture and chains).\n' +
  '"remove": ["fallback"]. "rename": "new-id" (links follow). "delete": true (only when no beat links to it).\n' +
  BEAT_EXTRAS,
  { pack: P, story: STORY, beat: BEAT, set: { type: "object", properties: { noBack: NO_BACK, say: LINES }, description: 'beat fields to set, e.g. {"scene": "<id>", "undress": {"lydia": ["top"]}, "speed": 1} or {"end": true, "then": {"story": "<next story>", "furniture": "bed"}}' },
    remove: { type: "array", items: { type: "string" }, description: 'beat fields to remove, e.g. ["fallback"]' }, rename: { type: "string", description: "a new id for the beat (links follow)" }, delete: { type: "boolean", description: "delete the beat (only when no beat links to it)" }, allow_errors: ALLOW, dry_run: DRY },
  ["pack", "story", "beat"],
  async (a) => {
    const ex = { pack: "my-stories", story: "mymod-evening-walk", beat: "talk", set: { scene: "OStim2PStandingHugMF" } };
    const cc = D.CheckCore(), S = await D.scenes();
    return edit(a, ex, (scripts, pack) => {
      const id = storyOf(pack, a, ex), s = scripts[id], beats = s.beats || {}, did = [];
      const bid = str(a, "beat", ex);
      const b = beats[bid];
      if (!isObj(b)) throw new UserError(`'${id}' has no beat '${bid}'`, `beats: ${Object.keys(beats).join(", ")}`, ex);
      const climaxTo = (x) => isObj(x) && isObj(x.onClimax) && Object.values(x.onClimax).includes(bid);
      const refs = Object.entries(beats).filter(([k, x]) => k !== bid && isObj(x) && (cc.nextTargets(x.next).includes(bid) || climaxTo(x) || (Array.isArray(x.choices) && x.choices.some((c) => c && c.next === bid)))).map(([k]) => k)
        .concat(climaxTo(s) ? ["the story's onClimax"] : []);
      if (a.delete) {
        if (s.start === bid) throw new UserError(`'${bid}' is the start beat`, `set another start first: edit_story {"set": {"start": "<beat>"}}`, ex);
        if (refs.length) throw new UserError(`beats link to '${bid}': ${refs.join(", ")}`, "point them elsewhere first (edit_beat set next / set_choice), then delete", ex);
        delete beats[bid];
        return { changed: { [id]: s }, did: [`deleted the beat '${bid}'`], focus: [id] };
      }
      for (const [k, v] of Object.entries(a.set || {})) {
        if (!cc.BEAT_KEYS.includes(k)) throw new UserError(`'${k}' is not a beat field`, `fields: ${cc.BEAT_KEYS.join(", ")}` + (k === "lines" ? ' (lines are "say")' : ""), ex);
        let val = v;
        if (k === "scene") val = sceneId(S, v, "scene", ex);
        if (k === "fallback") val = Array.isArray(v) ? v.map((x) => sceneId(S, x, "fallback", ex)) : sceneId(S, v, "fallback", ex);
        if (k === "say") val = lines(scripts, id, v, ex);
        if (k === "sets") sets(v, ex);
        if (k === "noBack" && typeof v !== "boolean") throw new UserError("noBack must be true or false", NO_BACK.description, Object.assign({}, ex, { set: { noBack: true } }));
        if (["expression", "excitement", "climax", "equip", "unequip", "mute"].includes(k)) actions(v, k, ex);
        if (k === "onClimax") onClimax(v, beats, ex);
        if (k === "sequence") { sequenceId(v, ex); if (b.scene != null && !(a.remove || []).includes("scene")) did.push('note: the beat has a scene too; a sequence beat has none: "remove": ["scene"]'); }
        if (k === "next") { checkNext(v, beats, ex); delete b.end; delete b.choices; delete b.prompt; }
        if (k === "end") { if (v !== true) throw new UserError('end must be true', 'to stop ending here, set "next" or "choices" instead', ex); delete b.next; delete b.choices; delete b.prompt; }
        if (k === "next" || k === "choices") delete b.then;
        if (k === "then") {
          const tex = { story: "mymod-by-the-fire", furniture: "chair", fallback: "mymod-standing-end" };
          if (!isObj(v) || typeof v.story !== "string" || !v.story) throw new UserError('then needs {"story": "<story id>"}', "furniture (an OStim type: bed, chair, table...) and fallback (a story) are optional", Object.assign({}, ex, { set: { end: true, then: tex } }));
          if (!b.end && a.set.end !== true) throw new UserError(`'${bid}' is not an end beat: only a story's end leads on`, 'set "end": true with it', Object.assign({}, ex, { set: { end: true, then: tex } }));
          if (!scripts[v.story]) did.push(`note: '${v.story}' is not in this pack; it plays only when its pack is installed`);
        }
        if (k === "choices") {
          if (!Array.isArray(v) || !v.length) throw new UserError("choices must be a non-empty list", '[{"text": "Hug her", "next": "hug"}]; or use set_choice for one choice', ex);
          v.forEach((c, i) => { if (!isObj(c) || !c.text || !c.next) throw new UserError(`choice ${i} needs text and next`, '{"text": "...", "next": "<beat>"}', ex); if (!beats[c.next]) throw new UserError(`choice ${i}: next '${c.next}' is not a beat`, "add it first, or use set_choice with new_beat", ex); sets(c.sets, ex); });
          delete b.next; delete b.end;
        }
        b[k] = val; did.push(`set ${k}`);
      }
      for (const k of a.remove || []) { if (b[k] !== undefined) { delete b[k]; did.push(`removed ${k}`); } }
      if (a.rename != null) {
        const nb = String(a.rename).trim();
        if (!BEAT_ID.test(nb) || beats[nb]) throw new UserError(`can't rename to '${nb}'`, beats[nb] ? "that beat exists" : "letters, digits, _ and -", ex);
        const nbeats = {};
        for (const [k, x] of Object.entries(beats)) {
          if (isObj(x)) { if (x.next === bid) x.next = nb; if (Array.isArray(x.next)) for (const n of x.next) if (n && n.beat === bid) n.beat = nb; (Array.isArray(x.choices) ? x.choices : []).forEach((c) => { if (c && c.next === bid) c.next = nb; }); }
          if (isObj(x) && isObj(x.onClimax)) for (const w of Object.keys(x.onClimax)) if (x.onClimax[w] === bid) x.onClimax[w] = nb;
          nbeats[k === bid ? nb : k] = x;
        }
        s.beats = nbeats;
        if (s.start === bid) s.start = nb;
        if (isObj(s.onClimax)) for (const w of Object.keys(s.onClimax)) if (s.onClimax[w] === bid) s.onClimax[w] = nb;
        did.push(`renamed '${bid}' to '${nb}'` + (refs.length ? ` (links from ${refs.join(", ")} follow)` : ""));
      }
      if (!did.length) throw new UserError("nothing to change", 'give "set", "remove", "rename" or "delete"', ex);
      // a new scene that OStim can't reach from any beat before it: a note (said once, for the first such beat)
      if (a.set && a.set.scene && b.scene) {
        const from = Object.entries(s.beats || {}).filter(([k, x]) => isObj(x) && x.scene && (cc.nextTargets(x.next).includes(a.rename || bid) || (Array.isArray(x.choices) && x.choices.some((c) => c && c.next === (a.rename || bid)))));
        const notes = from.map(([k, x]) => jumpNote(S, pack, id, k, x.scene, b.scene));
        if (from.length && notes.every(Boolean)) did.push(notes[0]);
      }
      const nx = a.set && (a.set.scene || a.set.end) ? afterSex(S, scripts[id], id, pack) : null;
      return { changed: { [id]: s }, did, focus: [id], shows: a.set && a.set.scene ? [b.scene] : [], next: nx || undefined };
    });
  });

tool("add_line", "Add dialogue to a beat, or replace / remove one line.\n" +
  'Example: {"pack": "my-stories", "story": "mymod-evening-walk", "beat": "talk", "who": "lydia", "text": "About what?", "emotion": "shy"}\n' +
  'Several at once: {"lines": [{"who": "player", "text": "..."}, "narrator: ..."]}. "at": 0 inserts at that index (default: at the end). "replace": 1 replaces line 1. "remove": 1 removes line 1.\n' +
  "who: player, partner, partner2, narrator, or a cast role. Placeholders: {player}, {partner}, {<role>}. One or two sentences per line. " +
  "emotion (optional) changes the speaker's portrait from this line on: happy, sad, angry, shy, surprised, aroused, pleasure, default (packs may add smug, laugh, flustered...). expression (optional): a face on the speaker in game when the line shows: kiss, moan, spank, climax, none (mods add more). No exact match for an ask (a smirk): the closest one (smug), and say it in the line. Lines that match what the scene shows read best (scene_info has its description).",
  { pack: P, story: STORY, beat: BEAT, who: { type: "string", description: "player, partner, partner2, narrator, or a cast role" }, text: TEXT,
    emotion: { type: "string", description: "happy, sad, angry, shy, surprised or default (optional)" },
    emotions: { type: "object", additionalProperties: { type: "string" }, description: 'Portrait emotions by actor key, e.g. {"partner":"happy"}. The speaker’s emotion takes precedence.' },
    expression: { type: "string", description: "the speaker's face in game when the line shows: kiss, moan, spank, climax (mods add more)" }, requires: REQUIRES, lines: LINES,
    at: { type: "integer", description: "insert at this index (default: at the end)" }, replace: { type: "integer", description: "replace the line with this index" }, remove: { type: "integer", description: "remove the line with this index" }, allow_errors: ALLOW, dry_run: DRY },
  ["pack", "story", "beat"],
  async (a) => {
    const ex = { pack: "my-stories", story: "mymod-evening-walk", beat: "talk", who: "lydia", text: "About what?" };
    return edit(a, ex, (scripts, pack) => {
      const id = storyOf(pack, a, ex), s = scripts[id], bid = str(a, "beat", ex), b = (s.beats || {})[bid];
      if (!isObj(b)) throw new UserError(`'${id}' has no beat '${bid}'`, `beats: ${Object.keys(s.beats || {}).join(", ")}`, ex);
      const say = b.say = Array.isArray(b.say) ? b.say : [];
      const inRange = (i, k) => { if (!Number.isInteger(i) || i < 0 || i >= say.length) throw new UserError(`${k} ${i} is not a line of '${bid}' (it has ${say.length}: 0 to ${say.length - 1})`, "read_story shows the lines with their numbers", ex); };
      if (a.remove != null) { inRange(a.remove, "remove"); say.splice(a.remove, 1); return { changed: { [id]: s }, did: [`removed line ${a.remove} of '${bid}'`], focus: [id] }; }
      const add = a.lines != null ? lines(scripts, id, a.lines, ex) : [line(scripts, id, { who: a.who, text: a.text, emotion: a.emotion, emotions: a.emotions, expression: a.expression, requires: a.requires }, 0, ex)];
      if (a.replace != null) { inRange(a.replace, "replace"); say.splice(a.replace, 1, ...add); return { changed: { [id]: s }, did: [`replaced line ${a.replace} of '${bid}'`], focus: [id] }; }
      const at = a.at == null ? say.length : Math.max(0, Math.min(say.length, a.at));
      say.splice(at, 0, ...add);
      return { changed: { [id]: s }, did: [`added ${add.length} line${add.length > 1 ? "s" : ""} to '${bid}' at ${at}`], focus: [id] };
    });
  });

tool("set_choice", "Add, change or remove a choice on a beat (the beat then ends in choices instead of next / end): a branch. When \"next\" names a beat that doesn't exist, it is made (an ending beat), from \"new_beat\" if given. Branches may join again later (both go on to the same beat) or end differently.\n" +
  'Example: {"pack": "my-stories", "story": "mymod-evening-walk", "beat": "talk", "text": "Hug her", "next": "hug", "new_beat": {"scene": "OStim2PStandingHugMF", "lines": [{"who": "player", "text": "About this."}]}}\n' +
  '"index": 1 changes choice 1; "remove": 1 removes it (the beat ends when no choice is left). "prompt" sets the question over the choices. "sets": {"mymod.hugged": 1} sets a flag when picked.\n' +
  'Keep the choice text to a few words ("Kiss her", "Take her to the bed"); the lines carry the detail. Another place (when the user names one): "move_to": {"furniture": "bed"} with a new beat makes that beat move them to a bed and go on in a new story there.',
  { pack: P, story: STORY, beat: BEAT, text: TEXT, next: { type: "string", description: "the beat the choice goes to (made when missing)" }, sets: SETS, requires: { anyOf: [REQUIRES, { type: "null" }], description: "pass null to clear an existing condition" },
    index: { type: "integer", description: "change the choice with this index" }, remove: { type: "integer", description: "remove the choice with this index" }, prompt: TEXT,
    new_beat: { type: "object", description: '{ "scene", "fallback", "lines", "next" } for a beat made for "next"' }, move_to: MOVE, allow_errors: ALLOW, dry_run: DRY },
  ["pack", "story", "beat"],
  async (a) => {
    const ex = { pack: "my-stories", story: "mymod-evening-walk", beat: "talk", text: "Hug her", next: "hug", new_beat: { scene: "OStim2PStandingHugMF", lines: [{ who: "player", text: "About this." }] } };
    const S = await D.scenes();
    return edit(a, ex, (scripts, pack) => {
      const id = storyOf(pack, a, ex), s = scripts[id], beats = s.beats || {}, bid = str(a, "beat", ex), b = beats[bid], did = [], res = {};
      if (!isObj(b)) throw new UserError(`'${id}' has no beat '${bid}'`, `beats: ${Object.keys(beats).join(", ")}`, ex);
      const ch = Array.isArray(b.choices) ? b.choices : [];
      if (a.prompt != null) { b.prompt = a.prompt; did.push("set the prompt"); }
      if (a.remove != null) {
        if (!(a.remove >= 0 && a.remove < ch.length)) throw new UserError(`'${bid}' has no choice ${a.remove} (it has ${ch.length})`, "read_story shows the choices", ex);
        ch.splice(a.remove, 1); did.push(`removed choice ${a.remove}`);
        if (!ch.length) { delete b.choices; delete b.prompt; delete b.test; b.end = true; did.push(`'${bid}' has no choices left, so it now ends the story`); }
        return { changed: { [id]: s }, did, focus: [id] };
      }
      if (a.text == null && a.next == null && a.requires === undefined && a.sets === undefined) { if (did.length) return { changed: { [id]: s }, did, focus: [id] }; need(a, "text", ex); }
      const cur = a.index != null ? ch[a.index] : null;
      if (a.index != null && !cur) throw new UserError(`'${bid}' has no choice ${a.index} (it has ${ch.length})`, "leave index out to add a choice", ex);
      const c = cur ? Object.assign({}, cur) : {};
      if (a.text != null) c.text = a.text; else if (!cur) need(a, "text", ex, "the choice text (a few words)");
      if (a.next != null) c.next = String(a.next).trim(); else if (!cur) need(a, "next", ex, "the beat the choice goes to");
      if (a.sets != null) c.sets = sets(a.sets, ex);
      if (a.requires === null) delete c.requires;
      else if (a.requires !== undefined) c.requires = a.requires;
      if (!BEAT_ID.test(c.next)) throw new UserError(`next '${c.next}' is not a beat id`, "letters, digits, _ and -", ex);
      if (!beats[c.next]) {
        const nb = a.new_beat || {};
        if (!isObj(nb)) throw new UserError("new_beat must be an object", '{"scene": "...", "lines": [...]}', ex);
        for (const k of Object.keys(nb)) if (!["scene", "fallback", "lines", "next"].includes(k))
          throw new UserError(`new_beat has no field '${k}'`, `new_beat takes scene, fallback, lines and next` + (k === "say" ? ' (lines are "lines" here)' : `; set ${k} afterwards with edit_beat {"beat": "${a.next}", "set": {"${k}": ...}}`), ex);
        const x = {};
        if (nb.scene) x.scene = sceneId(S, nb.scene, "new_beat.scene", ex);
        if (nb.fallback) x.fallback = Array.isArray(nb.fallback) ? nb.fallback.map((y) => sceneId(S, y, "new_beat.fallback", ex)) : sceneId(S, nb.fallback, "new_beat.fallback", ex);
        x.say = lines(scripts, id, nb.lines, ex);
        if (nb.next != null) { if (a.move_to != null) throw new UserError("give new_beat.next or move_to, not both", "a move ends the story in that beat", ex); checkNext(nb.next, beats, ex, c.next); x.next = nb.next; } else x.end = true;
        beats[c.next] = x;
        if (a.move_to != null) res.move = moveTo(scripts, pack, S, id, c.next, x, a.move_to, ex);
        did.push(`made the beat '${c.next}' (${x.end ? "ends the story" : "goes on to " + nextText(x.next)})` + (x.say.length ? "" : `: add its lines with add_line {"beat": "${c.next}"}`));
        if (x.end) res.next = `continue this branch: add_beat {"after": "${c.next}", ...}; or add another choice: set_choice {"beat": "${bid}", ...}`;
      } else if (a.new_beat) did.push(`'${c.next}' exists, so new_beat was not used`);
      if (a.move_to != null && !res.move) {
        const t = beats[c.next];
        if (!isObj(t) || !t.end) throw new UserError(`'${c.next}' exists and ${isObj(t) && t.next ? "goes on to '" + nextText(t.next) + "'" : "does not end the story"}: only an end beat moves on`, `give the choice a new beat ("next": "<new id>") for the move`, ex);
        res.move = moveTo(scripts, pack, S, id, c.next, t, a.move_to, ex);
      }
      if (b.next || b.end) did.push(`'${bid}' now ends in choices (it had ${b.next ? "next '" + nextText(b.next) + "'" : "end"})`);
      delete b.next; delete b.end;
      if (cur) ch[a.index] = c; else ch.push(c);
      b.choices = ch;
      did.unshift(cur ? `changed choice ${a.index} of '${bid}'` : `added choice ${ch.length - 1} to '${bid}': "${short(txt(c.text), 40)}" -> ${c.next}`);
      const long = txt(c.text, mainOf(pack)).trim().length;
      if (long > D.CheckCore().CHOICE_MAX) did.push(`note: the choice text is ${long} characters; a few words read best ("Take her to the bed"), the lines carry the detail`);
      const shows = [beats[c.next] && a.new_beat && a.new_beat.scene ? beats[c.next].scene : null].concat(res.move ? Object.values(res.move.changed).map((x) => x.beats && x.beats[x.start] && x.beats[x.start].scene) : []);
      if (res.move) return { changed: Object.assign({ [id]: s }, res.move.changed), did: did.concat(res.move.did), focus: [id].concat(Object.keys(res.move.changed)), file: pack.owner[id], next: res.move.next, shows };
      return { changed: { [id]: s }, did, focus: [id], next: res.next, shows };
    });
  });

tool("write_story", "Write whole scripts at once (a story and its versions as JSON). Checked first: refused with the errors and their fixes when any is invalid; nothing is half-written (each file is replaced in one step, other scripts in the file keep their text). Prefer the small edit tools; use this to paste a finished story.\n" +
  'Example: {"pack": "my-stories", "scripts": {"mymod-short": {"title": "A short talk", "pairing": "MF", "start": "a", "beats": {"a": {"scene": "OStim2PStandingApartMF", "say": [{"who": "partner", "text": "Hello, {player}."}], "end": true}}}}}\n' +
  "A script id that exists is replaced in its own file; a new one goes into \"file\" (default \"<first id>.json\"). guide {\"topic\": \"example\"} shows a full story.",
  { pack: P, scripts: { type: "object", description: '{ "<story id>": script, ... }' }, file: { type: "string", description: 'the file for new scripts (default "<first id>.json")' }, dry_run: DRY, pack_name: { type: "string", description: "display name of a new pack" }, author: { type: "string", description: "the author of a new pack" }, language: LANGUAGE },
  ["pack", "scripts"],
  async (a) => {
    const ex = { pack: "my-stories", scripts: { "mymod-short": { title: "A short talk", pairing: "MF", start: "a", beats: { a: { scene: "OStim2PStandingApartMF", say: [{ who: "partner", text: "Hello, {player}." }], end: true } } } } };
    let sc = a.scripts;
    if (typeof sc === "string") { try { sc = JSON.parse(sc); } catch (e) { throw new UserError("scripts is a string that is not JSON: " + e.message, "send the scripts as a JSON object", ex); } }
    if (!isObj(sc) || !Object.keys(sc).length) throw new UserError('scripts must be { "<story id>": script }', "wrap the script in an object keyed by its id", ex);
    if (isObj(sc) && ("beats" in sc || "start" in sc)) throw new UserError("scripts looks like one script, not { id: script }", 'wrap it: {"scripts": {"mymod-story": {...}}}', ex);
    for (const [id, s] of Object.entries(sc)) {
      if (!STORY_ID.test(id)) throw new UserError(`'${id}' is not a story id`, "lower-case letters, digits and -", ex);
      if (!isObj(s)) throw new UserError(`'${id}' is not an object`, "a script is { title, start, beats }", ex);
    }
    a.allow_errors = false;
    return edit(a, ex, () => ({ changed: clone(sc), file: a.file || Object.keys(sc)[0] + ".json", did: [`wrote ${Object.keys(sc).join(", ")}`], focus: Object.keys(sc) }), { create: true, whole: true });
  });

tool("check", "Check a pack (or one story) with the same checker the Studio and tools/check-scripts.js use. Each item has what is wrong and a fix. Run it before you finish; when it passes, would_play tests the story for given actors.\n" +
  'Example: {"pack": "my-stories", "story": "mymod-evening-walk"}. Leave out "story" to check the whole pack. Errors keep a story from playing; warnings are worth a look.',
  { pack: P, story: STORY }, ["pack"],
  async (a) => {
    const ex = { pack: "my-stories", story: "mymod-evening-walk" };
    const S = await D.scenes();
    const dir = await packDir(a, ex), pack = await D.loadPack(dir);
    let its = runCheck(S, pack, pack.scripts).items;
    if (a.story) { const id = storyOf(pack, a, ex); its = mine(its, groupIds(pack.scripts, id)); }
    else its = its.concat(await quest.questItems(dir, pack));
    for (const [f, e] of Object.entries(pack.broken)) its.unshift({ level: "error", where: `${pack.rel}/${f}`, msg: "does not load: " + e + " (the game skips this file)", scriptId: "", beatId: "" });
    const errors = its.filter((x) => x.level === "error").length;
    const ref = a.story ? `"pack": "${pack.rel}", "story": "${a.story}"` : `"pack": "${pack.rel}", "story": "<story>"`;
    const more = its.find((x) => /^(the sex is a single scene step|only one sex position|no build-up before the first sex step)/.test(x.msg));
    const next_step = errors ? "fix each item with its FIX, then check again"
      : (more ? `the night could have more (a hint; the user's request wins): ${withFix(more).fix}. Then ` : "") + `would_play {${ref}, "player_sex": "<M or F>", "actors": [{"name": "<partner>", "sex": "<M or F>"}]} with the people you have in mind` + (await D.hasQuests(dir) ? `; preview_quest {"pack": "${pack.rel}", "talk": [...]} for the quest starts` : "") + `. Last step: critic {${ref}, "request": "<what the user asked for, in their words>"} (the user decides what to change). Ideas for a last pass: guide {"topic": "checklist"}`;
    // a passing check: the checklist in short, in the reply (the whole one: guide {"topic": "checklist"})
    const before_you_finish = errors ? undefined : CHECKLIST_SHORT;
    // nothing written since this pack's last check: said, so a turn that built nothing doesn't pass for done
    let qm = null;
    try { qm = await D.loadQuests(dir); } catch (e) { /* the quest check says it */ }
    const fp = JSON.stringify([pack.scripts, qm]), same = lastCheck.get(pack.rel) === fp;
    lastCheck.set(pack.rel, fp);
    const since_last_check = same ? "no edits since the last check of this pack: anything the user asked for since then is not built yet. List each ask of their latest message and the call that builds it" : undefined;
    return { text: j({ ok: !errors, pack: pack.rel, since_last_check, errors, warnings: its.length - errors, scene_data: S.source, items: its.map(withFix), before_you_finish, next_step }, null, 1) };
  });

// ---------------------------------------------------------------- critic
const SCENE_FX = ["speed", "dress", "undress", "expression", "excitement", "climax", "equip", "unequip", "mute", "onClimax", "sequence", "noBack", "requires", "sets"];
/** a scene's description and roles (the scene_info reply), or null when it is not installed here */
async function sceneBits(id) {
  const t = TOOLS.find((x) => x.name === "scene_info");
  try { return JSON.parse((await t.handler({ scene: id })).text); } catch (e) { return null; }
}
/** one story as a reader sees it: every line in full, each beat's scene with its description and roles */
async function criticStory(pack, id, main) {
  const cc = D.CheckCore(), scripts = pack.scripts, s0 = scripts[id], s = cc.effective(scripts, s0) || {};
  const out = [`### Story '${id}': "${txt(s.title, main)}", for ${cc.pairingName(s.pairing)}${s.setup && s.setup.furniture ? ", furniture: " + (s.setup.furniture.type || "none") : ""}`];
  const cast = Object.entries(s.cast || {}).map(([r, c]) => r + (c && c.id ? "=" + c.id : ""));
  if (cast.length) out.push(`cast: ${cast.join(", ")}`);
  const versions = Object.keys(scripts).filter((k) => scripts[k] && scripts[k].versionOf === id);
  if (versions.length) out.push(`versions for other pairings (not shown here, read_story has them): ${versions.join(", ")}`);
  out.push(`start: ${s.start}`);
  for (const [bid, b] of Object.entries(s.beats || {})) {
    if (!isObj(b)) continue;
    const bits = b.scene ? await sceneBits(b.scene) : null;
    out.push("", `[${bid}] scene ${b.scene || "(stays as it is)"}${bits && bits.description ? ": " + bits.description : ""}`);
    if (bits && bits.roles) out.push(`  scene roles: ${[].concat(bits.roles).map((r) => (typeof r === "string" ? r : j(r))).join("; ")}`);
    const fx = SCENE_FX.filter((k) => b[k] != null).map((k) => `${k} ${j(b[k])}`);
    if (fx.length) out.push(`  effects: ${fx.join(", ")}`);
    for (const l of b.say || []) out.push(`  ${l && l.who}${l && l.emotion ? " (" + l.emotion + ")" : ""}${l && l.expression ? " [face " + l.expression + "]" : ""}${l && l.emotions ? " [portraits " + j(l.emotions) + "]" : ""}: ${txt(l && l.text, main)}`);
    if (b.prompt) out.push(`  prompt: ${txt(b.prompt, main)}`);
    if (Array.isArray(b.choices)) b.choices.forEach((c, i) => out.push(`  choice ${i}: "${txt(c && c.text, main)}" -> ${c && c.next}${c && c.sets ? " sets " + j(c.sets) : ""}${c && c.requires ? " requires " + j(c.requires) : ""}`));
    else if (b.next) out.push(`  -> ${nextText(b.next)}`);
    else if (b.end) out.push("  -> END" + (b.then && b.then.story ? `, then ${b.then.story}${b.then.furniture ? " on a " + b.then.furniture : ""}` : ""));
  }
  return out;
}

tool("critic", "The last step: a review brief for the finished story, to run when check and would_play are clean. It has the critic rules (also guide {\"topic\": \"critic\"}), the story as a reader sees it (every line in full, each scene's description and roles) and the checker's items. Adult content is in scope and judged like any other feature. Review it, preferably with a fresh agent, and tell the user what you found. The user decides: what they asked for overrides the critic.\n" +
  'Example: {"pack": "my-stories", "story": "mymod-evening-walk", "request": "a slow romantic night with Lydia, two choices, explicit at the end"}. Leave out "story" for every story of the pack (the first six). "request": what the user asked for, in their words (their latest messages too).',
  { pack: P, story: STORY, request: { type: "string", description: "what the user asked for, in their words, including follow-ups. The critic puts it first" } }, ["pack"],
  async (a) => {
    const ex = { pack: "my-stories", story: "mymod-evening-walk", request: "a slow romantic night with Lydia, two choices, explicit at the end" };
    const S = await D.scenes();
    const dir = await packDir(a, ex), pack = await D.loadPack(dir), main = mainOf(pack);
    const ids = a.story ? [groupIds(pack.scripts, storyOf(pack, a, ex))[0]] : Object.keys(pack.scripts).filter((k) => !(pack.scripts[k] && typeof pack.scripts[k].versionOf === "string"));
    if (!ids.length) throw new UserError("the pack has no stories to review", "build one with new_story first", ex);
    const shown = ids.slice(0, 6), body = [];
    for (const id of shown) body.push(...await criticStory(pack, id, main), "");
    let its = runCheck(S, pack, pack.scripts).items;
    if (a.story) its = mine(its, groupIds(pack.scripts, shown[0]));
    const checker = its.length ? its.map(withFix).map((x) => `- ${x.level}: ${x.msg}${x.fix ? " (FIX: " + x.fix + ")" : ""}`) : ["- nothing: the checker passes with no warnings"];
    const request = a.request && String(a.request).trim() ? String(a.request).trim() : "(not given: ask the user what they asked for, or use the conversation, before you judge 'requests' and 'spice')";
    return { text: [`# Critic brief: ${pack.rel}${a.story ? "/" + shown[0] : ""}`, "", guideText("critic"), "", "## What the user asked for", request, "",
      "## The story", ...body, ids.length > shown.length ? `(${ids.length - shown.length} more stories: call critic with "story")` : "", "## What the checker says", ...checker].join("\n") };
  });

tool("find_scenes", "Find installed OStim scenes for a beat (every installed scene; nothing is hidden). Returns ids with slots, furniture, action types, mood (intent), positions, a short description and the roles (who sits, lies or kneels, who is on whom, who sets the pace; actor 0 is the first slot), and the total count. " +
  "scene_words lists the real action, tag and position names; scene_info has a scene's whole description; next_scenes lists OStim's smooth moves from a scene.\n" +
  'Example: {"pairing": "MF", "furniture": "none", "intent": "romantic", "text": "kiss neck", "limit": 20}\n' +
  'text: every word must be in the description, id or pack ("embrace bed", "lifts her"). intent (mood, any of): platonic, romantic, lustful, transactional, dom, aggressive (OStimNet\'s; most scenes have none). ' +
  'positions (any of): missionary, cowgirl, doggystyle, standing, spooning, ... (scene_words lists them, with the real tag and action names). desc: "short" (default), "full" or "none".\n' +
  'Filters (all optional, combined): actors (count), pairing (fits in any order, as the game seats it; "in_order": true for exact slot order), types (["troll"]), furniture ("none", "bed", "chair", ...; subtypes count), ' +
  'actions (scene has all), actions_any, actions_within (every action of the scene is in the list; idle scenes too), tags, pack ("base" = base OStim), connects_from / connects_to (OStim moves), ' +
  'fits_story ({"pack", "story"}: fits that story\'s actors and furniture), previewed (has a 3D preview), include_transitions. Slots read "M + F"; a creature slot "troll" or "troll:F". Descriptions name the actors "the man", "the woman" in slot order.',
  { actors: { type: "integer", description: "number of actors" }, pairing: PAIRING, in_order: { type: "boolean", description: "true: the pairing in exact slot order" }, types: { type: "array", items: { type: "string" }, description: 'creature types the scene has, e.g. ["troll"] (list_actor_types)' },
    furniture: { type: "string", description: '"none", "bed", "chair", "bench", "table", ... (subtypes count)' },
    actions: { type: "array", items: { type: "string" }, description: 'the scene has all of these action types, e.g. ["kissing"] (scene_words lists them)' }, actions_any: { type: "array", items: { type: "string" }, description: "the scene has at least one of these action types" },
    actions_within: { type: "array", items: { type: "string" }, description: "every action of the scene is in this list (idle scenes too)" },
    tags: { type: "array", items: { type: "string" }, description: 'scene or actor tags it has, e.g. ["undressing"] (scene_words lists them)' }, pack: { type: "string", description: '"base" = base OStim, or part of an animation pack\'s name' },
    text: { type: "string", description: 'words that must all be in the description, id or pack: "embrace bed"' }, connects_from: { type: "string", description: "scenes OStim moves to from this scene" }, connects_to: { type: "string", description: "scenes OStim moves from to this scene" },
    fits_story: STORYREF, previewed: { type: "boolean", description: "has a 3D preview" }, include_transitions: { type: "boolean", description: "list transitions too (undressing scenes)" }, limit: { type: "integer", description: "default 50" }, offset: { type: "integer", description: "skip this many results (the next page: offset 50)" },
    intent: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "mood, any of: platonic, romantic, lustful, transactional, dom, aggressive (most scenes have none)" },
    positions: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "any of: missionary, cowgirl, doggystyle, standing, spooning, ... (scene_words lists them)" },
    desc: { type: "string", enum: ["short", "full", "none"], description: 'description length: "short" (default), "full", "none"' } }, [],
  async (a) => {
    const ex = { pairing: "MF", furniture: "none", actions_within: ["hug", "holdinghand"], limit: 20 };
    const cc = D.CheckCore(), S = await D.scenes();
    const low = (l) => (l || []).map((x) => String(x).toLowerCase());
    const fs_ = [], names = [];
    const add = (name, f) => { fs_.push(f); names.push(name); };
    if (!a.include_transitions && !a.connects_from) add("include_transitions", (s) => !s.destination);
    if (a.actors != null) add("actors", (s) => s.actors.length === a.actors);
    if (a.pairing != null) {
      const e = cc.pairingError(a.pairing); if (e) throw new UserError("pairing: " + e, 'use "MF", "FF", "M", or [{"sex":"F"},{"type":"troll"}]', ex);
      add("pairing", (s) => (a.in_order ? cc.fitsSlots(a.pairing, cc.sceneSlots(s)) : !!cc.seatSlots(a.pairing, cc.sceneSlots(s))));
    }
    if (a.types) { const t = low(a.types); add("types", (s) => t.every((x) => s.actors.some((y) => (y.type || "npc") === x))); }
    if (a.furniture) { const f = String(a.furniture).toLowerCase(); add("furniture", (s) => (f === "none" ? !s.furniture : !!s.furniture && cc.furnitureChildOf(s.furniture, f))); }
    if (a.actions) { const t = low(a.actions); add("actions", (s) => t.every((x) => s.actions.some((y) => y.type === x))); }
    if (a.actions_any) { const t = low(a.actions_any); add("actions_any", (s) => s.actions.some((y) => t.includes(y.type))); }
    if (a.actions_within) { const t = low(a.actions_within); add("actions_within", (s) => s.actions.every((y) => t.includes(y.type))); }
    if (a.tags) { const t = low(a.tags); add("tags", (s) => t.every((x) => s.tags.includes(x) || s.actorTags.some((l) => l.includes(x)))); }
    if (a.pack) { const p = String(a.pack).toLowerCase(); add("pack", (s) => (p === "base" ? S.base.has(s.id) : String(s.pack).toLowerCase().includes(p) || String(s.mod).toLowerCase().includes(p))); }
    if (a.text) add("text", (s) => SD().matches(s, S.notes, a.text));
    if (a.intent != null) {
      const want = lowList(a.intent), known = SD().INTENTS.concat("femdom");
      const bad = want.filter((x) => !known.includes(x));
      if (bad.length) throw new UserError(`intent '${bad.join(", ")}' is not one of ${known.join(", ")}`, "use one of them (most scenes have no intent: leave it out to see all)", ex);
      add("intent", (s) => !!s.intent && s.intent.split(",").some((x) => want.includes(x.trim())));
    }
    if (a.positions != null) {
      const al = SD().POSITION_ALIASES, want = lowList(a.positions).map((x) => al[x] || x.replace(/[\s-]+/g, ""));
      const bad = want.filter((x) => !SD().POSITIONS.includes(x));
      if (bad.length) throw new UserError(`position '${bad.join(", ")}' is not known`, `use one of: ${SD().POSITIONS.join(", ")}`, ex);
      add("positions", (s) => (s.positions || []).some((x) => want.includes(x)));
    }
    if (a.previewed != null) add("previewed", (s) => s.preview === !!a.previewed);
    if (a.connects_from) { const f = D.sceneOf(S, sceneId(S, a.connects_from, "connects_from", ex)); const set = new Set(movesOf(S, f).map((m) => m.id)); add("connects_from", (s) => set.has(s.id)); }
    if (a.connects_to) { const t = sceneId(S, a.connects_to, "connects_to", ex); add("connects_to", (s) => movesOf(S, s).some((m) => m.id === t)); }
    if (a.fits_story) {
      const r = a.fits_story; if (!isObj(r)) throw new UserError('fits_story must be {"pack": "...", "story": "..."}', "name the story", ex);
      const pack = await D.loadPack(await packDir(r, ex)); const id = storyOf(pack, r, ex);
      add("fits_story", storyFilter(S, pack.scripts, id, r.beat));
    }
    const hits = S.list.filter((s) => fs_.every((f) => f(s)));
    let elsewhere = null;
    if (a.fits_story) {
      // scenes that fit everything but the story's furniture: reached with a move (move_to on add_beat / set_choice)
      const r = a.fits_story, pack = await D.loadPack(await packDir(r, ex)), id = storyOf(pack, r, ex), i = names.indexOf("fits_story");
      const loose = storyFilter(S, pack.scripts, id, r.beat, true), kinds = {};
      for (const s of S.list) if (s.furniture && fs_.every((f, k) => k === i || f(s)) && loose(s) && !fs_[i](s)) { const k = furnKey(s.furniture); kinds[k] = (kinds[k] || 0) + 1; }
      const first = Object.keys(kinds).sort((x, y) => kinds[y] - kinds[x])[0];
      if (first) elsewhere = { other_furniture: kinds, move: `more scenes like these are on other furniture: a beat can take them there and go on in a new story with the same people: add_beat {"pack": "${pack.rel}", "story": "${id}", "id": "to-${first}", "after": "<beat>", "lines": [...], "move_to": {"furniture": "${first}"}} (or set_choice with "move_to")` };
    }
    hits.sort((x, y) => (S.base.has(y.id) - S.base.has(x.id)) || (x.id < y.id ? -1 : 1));
    const limit = Math.max(1, Math.min(500, a.limit || 50)), off = Math.max(0, a.offset || 0);
    const byPack = {};
    hits.forEach((s) => { byPack[s.pack] = (byPack[s.pack] || 0) + 1; });
    const top = Object.entries(byPack).sort((x, y) => y[1] - x[1]).slice(0, 12);
    const dl = a.desc === "none" ? 0 : a.desc === "full" ? 100000 : 120;
    const out = { total: hits.length, shown: Math.max(0, Math.min(limit, hits.length - off)), offset: off, installed: S.list.length, by_pack: Object.fromEntries(top), scenes: hits.slice(off, off + limit).map((s) => sceneShort(S, s, dl)) };
    if (hits.length > off + limit) out.more = `${hits.length - off - limit} more: repeat with "offset": ${off + limit}`;
    if (hits.length) out.tip = `scene_info {"scene": "<id>"} for the whole description; next_scenes {"scene": "<id>"} for OStim's smooth moves from it`;
    if (elsewhere) Object.assign(out, elsewhere);
    if (!hits.length) {
      out.hint = "nothing fits: drop a filter (furniture, actions, intent, text) or check the pairing; connects_from only lists OStim's own moves, while the story may jump to any scene with the same actors and furniture. \"without\": how many scenes fit with only that filter left out";
      // which single filter to drop: how many scenes fit without each one, and the furniture there is for the rest
      const without = {};
      names.forEach((n, i) => { if (n === "include_transitions") return; const c = S.list.filter((s) => fs_.every((f, j) => j === i || f(s))).length; if (c) without[n] = c; });
      if (Object.keys(without).length) out.without = without;
      if (a.furniture) {
        const i = names.indexOf("furniture"), kinds = {};
        S.list.filter((s) => fs_.every((f, j) => j === i || f(s))).forEach((s) => { const k = s.furniture || "none"; kinds[k] = (kinds[k] || 0) + 1; });
        if (Object.keys(kinds).length) out.furniture_here = kinds;
      }
    }
    return { text: jl(out) };
  });

tool("scene_info", "Everything about one or more scenes: what it shows (description), each actor's role in plain words (roles: who sits, lies or kneels, who is on whose lap or on top, who sets the pace; read it before you write who does what), mood (intent), positions, slots (sex, type, dominant), furniture, actions (type, actor, target), tags, OStim's moves out and in, transition target, base OStim or not, 3D preview.\n" +
  'Example: {"scenes": ["OStim2PStandingHugMF"]} (or "scene": "OStim2PStandingHugMF"). "names": ["Lydia", "the player"] names the actors in slot order in the description (default "the man", "the woman"). ' +
  'description_from: "ostimnet" (written for the scene), "inherited" (from a scene with the same animation) or "auto" (built from its actions and tags).',
  { scene: { type: "string", description: "one scene id" }, scenes: { type: "array", items: { type: "string" }, description: "several scene ids (up to 20)" }, names: { type: "array", items: { type: "string" }, description: 'the actors\' names in slot order for the description, e.g. ["the player", "Lydia"]' } }, [],
  async (a) => {
    const ex = { scenes: ["OStim2PStandingHugMF"] };
    const S = await D.scenes(), cc = D.CheckCore();
    const ids = [].concat(a.scenes || [], a.scene || []);
    if (!ids.length) throw new UserError("no scene given", 'add "scene": "<id>" (find_scenes lists ids)', ex);
    const out = ids.slice(0, 20).map((x) => {
      const s = D.sceneOf(S, sceneId(S, x, "scene", ex));
      const desc = S.notes ? SD().fill(SD().descOf(s, S.notes), Array.isArray(a.names) && a.names.length ? Object.assign(SD().namesFor(s), a.names.map(String)) : SD().namesFor(s)) : undefined;
      return { id: s.id, pack: s.pack, mod: s.mod, base: S.base.has(s.id), description: desc, description_from: S.notes ? s.descFrom : undefined, intent: s.intent || undefined,
        positions: s.positions && s.positions.length ? s.positions : undefined, slots: cc.sceneSlots(s).map((y, i) => ({ slot: i + 1, sex: y.sex, type: y.type, dominant: y.dom })), slots_in_words: cc.pairingName(cc.pairingValue(cc.sceneSlots(s))),
        furniture: s.furniture || "none", actions: s.actions, tags: s.tags, actor_tags: s.actorTags, moves_to: movesOf(S, s), moves_from: (S.incoming.get(s.id.toLowerCase()) || []).slice(0, 40),
        roles: SD() && SD().roles(s, true).length ? SD().roles(s, true) : undefined,
        transition_to: s.destination || undefined, length: s.length, speeds: s.speeds, preview: s.preview };
    });
    return { text: j(out.length === 1 ? out[0] : out, null, 1) };
  });

tool("next_scenes", "Where OStim can move from a scene by itself, each with a short description (its own moves; a transition is followed to where it leads). Use it to pick the next beat's scene: following OStim's moves gives smooth transitions. A story may also jump to any other scene with the same actors and furniture.\n" +
  '"to": a scene you want to reach: OStim\'s shortest way there, each step a possible beat between (a hug, a kiss, undressing, foreplay before sex). "other_furniture": the furniture these actors have scenes on; a beat can move them there (add_beat "move_to").\n' +
  'Example: {"scene": "OStim2PStandingHoldingMF"} or {"scene": "OStim2PStandingHoldingMF", "to": "OStim2PStandingKissMF", "fits_story": {"pack": "my-stories", "story": "mymod-evening-walk"}}',
  { scene: { type: "string", description: "the scene to move from (usually the previous beat's scene)" }, to: { type: "string", description: "a scene to reach: the steps between, by OStim's moves" }, fits_story: STORYREF }, ["scene"],
  async (a) => {
    const ex = { scene: "OStim2PStandingHoldingMF" };
    const S = await D.scenes();
    const s = D.sceneOf(S, sceneId(S, a.scene, "scene", ex));
    let ok = () => true;
    if (a.fits_story) { const pack = await D.loadPack(await packDir(a.fits_story, ex)); ok = storyFilter(S, pack.scripts, storyOf(pack, a.fits_story, ex), a.fits_story.beat); }
    const moves = movesOf(S, s).map((m) => Object.assign(D.sceneOf(S, m.id) ? sceneShort(S, D.sceneOf(S, m.id), 90) : { id: m.id, pack: "?", slots: "", furniture: "none", actions: [], moves: 0 }, m.via ? { via: m.via } : {})).filter((m) => ok(D.sceneOf(S, m.id) || { actors: [] }));
    const back = (S.incoming.get(s.id.toLowerCase()) || []).map((x) => D.sceneOf(S, x)).filter((x) => x && ok(x)).map((x) => x.id);
    const out = { scene: s.id, moves_to: moves, moves_from: back };
    const cc = D.CheckCore(), lvOf = (x) => { const l = cc.sceneLevel(S.checkMap[x]); return l == null ? undefined : cc.LEVEL_WORDS[l]; };
    if (a.to) {
      const to = sceneId(S, a.to, "to", ex), p = cc.scenePath(S.checkMap, s.id, to, 6);
      out.path_to = p ? { to, steps: p.map((x) => ({ id: x, level: lvOf(x) })), note: p.length > 1 ? "each step before the last can be a beat between" : "OStim moves there directly" }
        : { to, steps: null, note: 'OStim has no short way between them: pick a step yourself (find_scenes with fits_story and "actions_any": ["kissing"], or an undressing scene: "tags": ["undressing"], "include_transitions": true), or keep the jump' };
    }
    // other furniture for these actors (in this scene's slot order): a move there is a chain (add_beat "move_to")
    const of = furnitureFor(S, cc.sceneSlots(s), furnKey(s.furniture)).slice(0, 6);
    if (of.length) { out.other_furniture = of; out.move = 'a beat can move them to one of these and go on in a new story there: add_beat {..., "move_to": {"furniture": "<furniture>"}} (or set_choice with "move_to")'; }
    return { text: jl(out) };
  });

tool("scene_words", "The words the installed scenes use, with how many scenes use each: action types, scene tags, actor tags, positions and moods (intents). Use the real names in find_scenes filters.\n" +
  'Example: {"kind": "actions"} or {"kind": "all", "pairing": "MF", "min": 5}. kind: "actions", "tags", "actor_tags", "positions", "intents", "all" (default). pairing / furniture count only the scenes that fit.',
  { kind: { type: "string", enum: ["all", "actions", "tags", "actor_tags", "positions", "intents"] }, pairing: PAIRING, furniture: { type: "string" }, min: { type: "integer" } }, [],
  async (a) => {
    const ex = { kind: "actions", pairing: "MF" };
    const cc = D.CheckCore(), S = await D.scenes();
    let list = S.list.filter((s) => !s.destination);
    if (a.pairing != null) { const e = cc.pairingError(a.pairing); if (e) throw new UserError("pairing: " + e, 'use "MF", "FF", "M", or [{"sex":"F"},{"type":"troll"}]', ex); list = list.filter((s) => !!cc.seatSlots(a.pairing, cc.sceneSlots(s))); }
    if (a.furniture) { const f = String(a.furniture).toLowerCase(); list = list.filter((s) => (f === "none" ? !s.furniture : !!s.furniture && cc.furnitureChildOf(s.furniture, f))); }
    const min = Math.max(1, a.min || 1), kind = a.kind || "all";
    const count = (get) => {
      const c = {};
      for (const s of list) for (const w of new Set(get(s))) if (w) c[w] = (c[w] || 0) + 1;
      return Object.fromEntries(Object.entries(c).filter((e) => e[1] >= min).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)));
    };
    const getters = { actions: (s) => s.actions.map((x) => x.type), tags: (s) => s.tags, actor_tags: (s) => s.actorTags.flat(), positions: (s) => s.positions || [],
      intents: (s) => (s.intent ? s.intent.split(",").map((x) => x.trim()) : []) };
    const out = { scenes: list.length };
    for (const k of Object.keys(getters)) if (kind === "all" || kind === k) out[k] = count(getters[k]);
    if (kind === "all" || kind === "intents") out.intents_known = SD().INTENTS;
    if (!S.notes || !S.notes.installed) out.note = "OStimNet is not installed: intents and descriptions come from the copy bundled with the Studio";
    return { text: j(out) };
  });

tool("list_characters", "Find characters and their ids for a story's cast or a quest actor (\"<plugin>|<6 hex>\"): the running game's list when it is up (else the preview's mock), and every character of the load order's plugins, read offline (vanilla and mods). Names match loosely (\"camilla\" finds Camilla Valerius).\n" +
  'Example: {"query": "camilla"}. The player is "player". find_places and find_quests find locations and quests the same way; find_dialogue shows what a character already says.',
  { query: { type: "string", description: 'part of a name or editor id, e.g. "camilla"' }, limit: { type: "integer", description: "default 30" } }, [],
  async (a) => {
    const limit = Math.min(200, a.limit || 30);
    const r = await D.characters(a.query || "", limit);
    const out = r.list.map((c) => ({ id: c.id, name: c.name, female: c.female, race: c.race }));
    const seen = new Set(out.map((c) => String(c.id).toLowerCase()));
    const x = await indexed(a.query || "", limit);
    for (const c of x.list) {
      if (seen.has(c.id.toLowerCase()) || out.length >= limit) continue;
      seen.add(c.id.toLowerCase());
      out.push({ id: c.id, name: c.name, editor_id: c.edid || undefined, female: c.female, unique: c.unique, from: c.by && c.by !== c.plugin ? `${c.plugin}, changed by ${c.by}` : c.plugin });
    }
    const note = "an id names the base NPC record; the player is \"player\"" + (out.length ? "" : '. Nothing matched: try part of the name ("camilla"), or the editor id');
    return { text: j({ source: [r.source, x.source].filter(Boolean).join("; then "), characters: out, note }, null, 1) };
  });

tool("find_places", "Find locations (LCTN) of the load order by name, read offline from the plugins: their ids for a quest start's when.where.places (\"<plugin>|<6 hex>\"), or to see where a character lives. Names match loosely.\n" +
  'Example: {"query": "jorrvaskr"} -> Jorrvaskr, Skyrim.esm|01F877. Kinds of place ("inn", "home", "city"...) need no id: guide {"topic": "quests"}.',
  { query: { type: "string", description: 'part of a name or editor id, e.g. "jorrvaskr", "sleeping giant"' }, limit: { type: "integer", description: "default 30" } }, ["query"],
  async (a) => {
    const r = await D.gameIndex("place", { query: String(a.query || ""), limit: Math.min(200, a.limit || 30) });
    const list = (r.list || []).map((p) => ({ id: p.id, name: p.name, editor_id: p.edid || undefined }));
    return { text: j({ source: r.source, places: list, note: list.length ? 'a start at that place: add_start "when": {"where": {"places": ["<id>"]}}' : "nothing matched: try another part of the name" }, null, 1) };
  });

tool("find_quests", "Find quests (QUST) of the load order by name, read offline from the plugins: the id, the stages with their journal text, and the objectives. Use it to hook a start into a vanilla or mod quest (add_start \"when\": {\"quests\": {\"<id>\": \">=100\"}}) or to see what happened in it.\n" +
  'Example: {"query": "golden claw"} -> The Golden Claw, Skyrim.esm|039645. {"id": "Skyrim.esm|039645"} gives one quest with every stage.',
  { query: { type: "string", description: 'part of the name or editor id, e.g. "golden claw"' }, id: { type: "string", description: 'one quest by id ("Skyrim.esm|039645"): every stage in full' }, limit: { type: "integer", description: "default 10" } }, [],
  async (a) => {
    const ex = { query: "golden claw" };
    if (!a.query && !a.id) throw new UserError('give "query" (part of the name) or "id"', '{"query": "golden claw"}', ex);
    const r = await D.gameIndex("quest", { query: String(a.id || a.query), limit: a.id ? 1 : Math.min(50, a.limit || 10) });
    let list = r.list || [];
    if (a.id) list = list.filter((q) => q.id.toLowerCase() === String(a.id).trim().toLowerCase());
    const full = !!a.id || list.length === 1;
    const out = list.map((q) => ({ id: q.id, name: q.name, editor_id: q.edid || undefined, from: q.by && q.by !== q.plugin ? `${q.plugin}, changed by ${q.by}` : q.plugin,
      stages: q.stages.filter((s) => full || s.journal.length).map((s) => (s.journal.length ? { stage: s.stage, journal: full ? s.journal.join(" / ") : short(s.journal[0], 140) } : { stage: s.stage })),
      objectives: q.objectives.length ? q.objectives.map((o) => `${o.index}: ${o.text}`) : undefined }));
    const note = !out.length ? "nothing matched: try another part of the name, or the editor id"
      : full ? 'a start after a stage: add_start "when": {"quests": {"<id>": ">=<stage>"}}; find_dialogue {"quest": "<id>"} has its lines'
      : 'only stages with journal text are listed; "id" gives one quest with every stage';
    return { text: j({ source: r.source, quests: out, note }, null, 1) };
  });

tool("find_dialogue", "What a character (or a quest) already says in the load order, read offline from the plugins' dialogue: each line, the player's prompt, its quest and stage. Read it before writing lines for an existing character or extending a mod, so the voice, the names and the events match.\n" +
  'Example: {"npc": "Camilla Valerius"}; {"quest": "Skyrim.esm|039645"}; {"npc": "Aela", "query": "hunt", "first": "AmorousAdventures.esp"} (the lines of the mod you extend first).',
  { npc: { type: "string", description: "a character's name or id (who says it)" }, quest: { type: "string", description: 'a quest id ("<plugin>|<6 hex>", from find_quests)' },
    query: { type: "string", description: "words the lines contain" }, first: { type: "string", description: 'a plugin whose lines come first: the mod you extend ("AmorousAdventures.esp")' }, limit: { type: "integer", description: "default 40" } }, [],
  async (a) => {
    const ex = { npc: "Camilla Valerius" };
    if (!a.npc && !a.quest && !a.query) throw new UserError('give "npc", "quest" or "query"', '{"npc": "Camilla Valerius"}', ex);
    let npc = "", who = "";
    if (a.npc) { const c = await character(String(a.npc).trim(), ex); npc = c.id; who = c.name || c.id; }
    const r = await D.gameIndex("dialogue", { npc, quest: a.quest ? String(a.quest).trim() : "", query: a.query ? String(a.query) : "", first: a.first ? String(a.first).trim() : "", limit: Math.min(200, a.limit || 40) });
    const lines = (r.lines || []).map((l) => ({ text: l.text, prompt: l.prompt || undefined, quest: l.quest || undefined, stage: l.stages ? l.stages.map((x) => `${x.op} ${x.value}`).join(", ") : undefined, topic: l.topic || l.topicEdid || undefined, plugin: l.plugin }));
    const more = (r.total || 0) - lines.length;
    return { text: j({ source: r.source, speaker: who ? `${who} (${npc})` : undefined, total: r.total || 0, lines, note: more > 0 ? `${more} more: narrow it with "query" or "quest", or raise "limit"` : lines.length ? undefined : "no lines found" }, null, 1) };
  });

tool("list_actor_types", "OStim's actor types for creature pairings (from the installed \"actor properties\" files): use them as pairing slot types, e.g. [{\"sex\": \"F\"}, {\"type\": \"wolf\"}]. \"npc\" is a human.\nExample: {}",
  {}, [],
  async () => { await D.scenes(); const t = D.actorTypes(); return { text: j(Object.keys(t).sort().map((k) => ({ type: k, words: D.CheckCore().typeName(k, t) }))) }; });

const REASONS = {
  cast: 'the cast doesn\'t fit the actors: give the right character, mark the role "optional": true, or drop its id',
  actors: "wrong number of actors: add a version for this many actors (new_story with version_of), or change the actors",
  sexes: "no version fits these actors: add a version for them (new_story {\"version_of\": ..., \"pairing\": ...})",
  invalid: "the script is broken (pairing or versionOf): run check",
  scenes: "a scene is not installed or doesn't fit the pairing: run check and find_scenes with fits_story",
  test: "a dev test script (trigger \"test\"): only OSVTest / OSVCall start it; use trigger \"manual\" or \"quest\"",
  flags: "a requires.flags condition fails: pass the flags this story needs in \"flags\"",
  hour: "the hour is outside requires.hour: pass \"hour\"",
};
/** a story walked as a player plays it, with their choices (js/play/effects.js): each beat, what it does in game
    beside its lines (clothes, faces, excitement, climax, objects, moans, sequence, then), the choice taken and the
    flags set. choices: [0, "Kiss her", "beat-id", {"climax": "lydia"}]. Throws a UserError for a choice the beat lacks */
async function walkStory(pack, id, choices, flags, ex, context = {}) {
  const E = D.Effects(), s0 = pack.scripts[id];
  if (!E || !isObj(s0)) return undefined;
  if (choices != null && !Array.isArray(choices)) throw new UserError('"choices" must be a list', '"choices": [0, "Kiss her", {"climax": "lydia"}]', ex);
  for (const [i, c] of (choices || []).entries()) {
    if (!(typeof c === "number" && Number.isInteger(c) && c >= 0) && !(typeof c === "string" && c) && !(isObj(c) && typeof c.climax === "string" && c.climax))
      throw new UserError(`choices[${i}] ${JSON.stringify(c)} is not a choice`, 'a zero-based authored choice index, its text, the beat it goes to, or {"climax": "<who>"}', ex);
  }
  const s = Object.assign({}, D.CheckCore().effective(pack.scripts, s0), { beats: s0.beats });
  const S = await D.scenes(), M = mainOf(pack);
  let r;
  try {
    const W = D.WouldPlay(), roles = context.roles || Object.fromEntries(Object.keys(s.cast || {}).map((role) => [role, true]));
    r = E.walk(s, { requires: (rq, values) => W.requirementsPass(rq, roles, values, context), choices: choices || [], flags: flags || {}, text: (t) => txt(t, M), sceneOf: (x) => D.sceneOf(S, x) });
  } catch (e) {
    if (e && e.code === "choice") throw new UserError(e.message, "pass an available choice by its authored index, text or destination beat", ex);
    throw e;
  }
  return { story: id, path: r.path.join(" -> "), ended: r.ended, then: r.then || undefined,
    steps: r.steps.map((x) => ({ beat: x.beat, lines: x.lines, effects: x.effects, faces: x.faces, climax: x.climax, choice: x.choice, sets: x.sets, note: x.note })),
    flags_set: Object.keys(r.flags).length ? r.flags : undefined, notes: r.notes.length ? r.notes : undefined };
}

tool("would_play", "Would a story play for these actors? The same checks the game runs (and the Studio's Play mode): the cast, the version picked for the actors, scenes, flags, hour. Game state the tool can't see (quests, followers, items...) passes unless \"fail\" names it.\n" +
  'The reply\'s plays / version / reason / detail are one route\'s verdict, named in "route" (the first route that plays, else the one that got furthest). "routes" has every route; with versions, each route lists every version and its first failing check.\n' +
  'Example: {"pack": "my-stories", "story": "mymod-evening-walk", "player_sex": "M", "actors": [{"name": "Lydia", "sex": "F"}]}\n' +
  'actors: the others in the scene (not the player): {"name"} or {"id"}, "sex" "M"/"F" (taken from the character list when left out), "type" for creatures ("troll"). Optional: "flags" {"mymod.trust": 2}, "hour" 0-23, "busy": true, "fail": ["quest|MyMod.esp|000D62"] (keys listed in the reply\'s toggles).\n' +
  '"choices": [1, "Kiss her", {"climax": "lydia"}] plays the story through with those choices (zero-based authored index from read_story, the text, or the beat it goes to; {"climax": who} = that person climaxes at the beat reached, following onClimax unless the story holds it): the reply\'s "walk" lists each beat, what it does in game (clothes, faces, excitement, climax, objects, moans, sequence, then), the choice taken and the flags set. "walk": true walks with the first available choices.',
  { pack: P, story: STORY, actors: { type: "array", items: { type: "object" }, description: 'the others in the scene: [{"name": "Lydia", "sex": "F"}] or [{"type": "troll"}]' }, player_sex: { type: "string", enum: ["M", "F"] }, player_type: { type: "string", description: "the player's actor type (default npc, a human)" },
    flags: { type: "object", description: 'flags as they would be, e.g. {"mymod.trust": 2}' }, hour: { type: "number", description: "game hour 0-23 (default 12)" }, busy: { type: "boolean" }, fail: { type: "array", items: { type: "string" }, description: "game checks to fail (keys from the reply's toggles)" },
    choices: CHOICES, walk: { type: "boolean", description: "walk the story (with the first choices, or \"choices\") and list what each beat does in game" } },
  ["pack", "story"],
  async (a) => {
    const ex = { pack: "my-stories", story: "mymod-evening-walk", player_sex: "M", actors: [{ name: "Lydia", sex: "F" }] };
    const S = await D.scenes(), W = D.WouldPlay();
    const pack = await D.loadPack(await packDir(a, ex)), id = storyOf(pack, a, ex);
    const actors = [];
    for (const [i, x] of (a.actors || []).entries()) {
      if (!isObj(x)) throw new UserError(`actor ${i} must be an object`, '{"name": "Lydia", "sex": "F"}', ex);
      let c = { id: x.id || "", name: x.name || "" };
      if (x.name || x.id) { try { const f = await character(String(x.id || x.name), ex); c = { id: f.id, name: f.name || x.name, female: f.female }; } catch (e) { if (!x.id && !x.sex) throw e; } }
      const sex = x.sex ? String(x.sex).toUpperCase() : c.female === true ? "F" : c.female === false ? "M" : "";
      if (sex && !["M", "F"].includes(sex)) throw new UserError(`actor ${i}: sex '${x.sex}' is not M or F`, 'use "M" or "F"', ex);
      actors.push({ role: x.role || "", name: c.name, id: c.id, sex, type: x.type ? String(x.type).toLowerCase() : "npc" });
    }
    const pass = {};
    for (const k of a.fail || []) pass[k] = false;
    const game = { hour: a.hour == null ? 12 : a.hour, busy: !!a.busy, pass };
    W.game = game;
    const r = W.check({ scripts: pack.scripts, pack: pack.meta, storyId: id, actors, playerSex: a.player_sex || "M", playerType: (a.player_type || "npc").toLowerCase(), flags: a.flags || {},
      scenes: S.checkMap, spelled: D.actorTypes(), known: (x) => !!D.sceneOf(S, x), sceneNote: () => "is not installed" });
    const vlist = (x) => (x.versions && x.versions.length > 1 ? x.versions.map((v) => ({ version: v.id, plays: !v.why, reason: v.why || undefined, detail: v.detail || undefined })) : undefined);
    // the top-level verdict is one route's: "route" names it (the same text as that route's "how")
    const out = { plays: r.ok, version: r.version || undefined, route: r.routeLabel || r.route || undefined, reason: r.reason || undefined, detail: r.detail || undefined, fix: r.ok ? undefined : REASONS[r.reason] || (/^no-/.test(r.reason) ? `no ${r.reason.slice(3)} near: the story needs that furniture` : undefined),
      actors: actors.map((x) => `${x.name || x.id || "someone"} (${x.type !== "npc" ? x.type + " " : ""}${x.sex || "any sex"})`),
      routes: r.routes.filter((x) => x.on).map((x) => ({ how: x.label, plays: x.ok, reason: x.reason || undefined, detail: x.detail || undefined, version: x.version || undefined, versions: vlist(x) })),
      missing_animations: r.missingAnimations, toggles: r.toggles };
    if (r.ok) out.next_step = `it plays. Other actors: would_play again with them, or a version (new_story {"version_of": "${id}", "pairing": ...}). Ideas for a last pass: guide {"topic": "checklist"}`;
    // the story's ends that lead on (beat.then): would the next story (and its fallback) play for the same people?
    const vs = pack.scripts[r.version || id], ends = vs && isObj(vs.beats) ? Object.entries(vs.beats).filter(([, b]) => isObj(b) && b.end && isObj(b.then) && b.then.story) : [];
    if (ends.length) {
      const next = (sid) => {
        if (!pack.scripts[sid]) return { story: sid, plays: undefined, detail: "not in this pack: checked in game" };
        const x = W.check({ scripts: pack.scripts, storyId: sid, actors, playerSex: a.player_sex || "M", playerType: (a.player_type || "npc").toLowerCase(), flags: a.flags || {},
          scenes: S.checkMap, spelled: D.actorTypes(), known: (y) => !!D.sceneOf(S, y), sceneNote: () => "is not installed" });
        return { story: sid, plays: x.ok, version: x.version || undefined, reason: x.reason || undefined, detail: x.detail || undefined };
      };
      out.then = ends.map(([bid, b]) => Object.assign({ beat: bid, furniture: b.then.furniture || "the next story's own" }, next(b.then.story),
        b.then.fallback ? { fallback: next(b.then.fallback) } : {}));
    }
    if (a.choices != null || a.walk) out.walk = await walkStory(pack, r.version || id, a.choices, a.flags, ex, { game, roles: r.roles });
    return { text: j(out, null, 1) };
  });

tool("export_text", "A pack's stories as plain text with markers (docs/script-text.md), for rewriting or translating. Import it back with import_text.\n" +
  'Example: {"pack": "my-stories", "stories": ["mymod-evening-walk"]} (the main language) or {"pack": "my-stories", "lang": "de"} (a translation export: each text shows its main-language source as a # comment; "# changed" marks a translation whose source changed since).',
  { pack: P, stories: { type: "array", items: { type: "string" } }, lang: { type: "string" }, source: { type: "string" } }, ["pack"],
  async (a) => {
    const ex = { pack: "my-stories", stories: ["mymod-evening-walk"] };
    const pack = await D.loadPack(await packDir(a, ex));
    let ids;
    if (a.stories) ids = [...new Set(a.stories.flatMap((s) => { storyOf(pack, { story: s }, ex); return groupIds(pack.scripts, s); }))];
    if (a.lang && !LANG.test(a.lang)) throw new UserError(`lang '${a.lang}' is not a two-letter code`, 'e.g. "de", "ru"', ex);
    const M = mainOf(pack), L = a.lang || M;
    const outdated = L !== M ? new Set(D.TranslateCore().entries(pack.scripts, { main: M, lang: L, meta: pack.meta }).filter((e) => e.status === "outdated").map((e) => e.key)) : null;
    return { text: D.ScriptText().toText(pack.scripts, { lang: L, main: M, source: a.source, ids, outdated }) };
  });

tool("import_text", "Merge a script text (from export_text, rewritten or translated) back into a pack. Refused with a report when the text is broken or the result has new check errors. \"dry_run\": true only reports.\n" +
  'Example: {"pack": "my-stories", "text": "# OStim VN script text v1 | language: en\\n== script mymod-evening-walk\\n...", "dry_run": true}\n' +
  "In the pack's main language the text is the whole structure (beats, lines, choices). In another language it is a translation: only that language's words change and the structure must match exactly.",
  { pack: P, text: { type: "string" }, lang: { type: "string" }, file: { type: "string", description: "file for new scripts" }, dry_run: DRY, allow_errors: ALLOW }, ["pack", "text"],
  async (a) => {
    const ex = { pack: "my-stories", text: "# OStim VN script text v1 | language: en\n== script mymod-evening-walk\n...", dry_run: true };
    const text = str(a, "text", ex);
    const pack = await D.loadPack(await packDir(a, ex));
    const M = mainOf(pack);
    const r = D.ScriptText().fromText(text, pack.scripts, { lang: a.lang, main: M });
    const bad = r.report.filter((x) => x.level === "error");
    if (bad.length) throw new UserError(`the text has ${bad.length} error${bad.length > 1 ? "s" : ""} (nothing was written):\n` + bad.map((x) => `- ${x.where}: ${x.msg}`).join("\n"),
      r.lang && r.lang !== M ? "a translation must keep the structure exactly: export again and change only the words" : "keep the markers (==, --, @, *) in shape and every -> target a beat that exists");
    const changed = {};
    for (const [id, s] of Object.entries(r.scripts)) if (j(s) !== j(pack.scripts[id])) changed[id] = s;
    if (!Object.keys(changed).length) return { text: j({ ok: true, did: ["nothing changed"], report: r.report }) };
    const res = await edit(a, ex, () => ({ changed, file: a.file || Object.values(pack.owner)[0] || Object.keys(changed)[0] + ".json", did: [`imported ${Object.keys(changed).join(", ")} (language ${r.lang}${r.lang !== M ? ", a translation" : ""})`].concat(r.report.map((x) => `${x.level}: ${x.where}: ${x.msg}`)), focus: Object.keys(changed) }));
    if (r.lang !== M && !a.dry_run) await recordTranslations(pack.dir, r.lang, r.translated || []);
    return res;
  });

// ---------------------------------------------------------------- translations (docs/reference.md, "Text and translations")

/** pack.json "translatedFrom": the keys just translated (or confirmed) count as made from today's main text */
async function recordTranslations(dir, lang, keys) {
  const pack = await D.loadPack(dir), TC = D.TranslateCore();
  const meta = Object.assign({}, pack.meta, { translatedFrom: TC.record(pack.meta, pack.scripts, { main: mainOf(pack), lang, confirm: keys }) });
  if (j(meta.translatedFrom) !== j(pack.meta.translatedFrom)) await D.saveMeta(dir, meta);
}
const whereOf = (e) => `${e.scriptId}${e.beatId ? " beat " + e.beatId : ""} ${e.kind}${e.index != null ? " " + e.index : ""}${e.who ? " (" + e.who + ")" : ""}`;

tool("list_translations", "A pack's texts for translating into one language: each text's key, its main-language source, the translation and its status: \"missing\" (no translation; the game shows the main language), \"outdated\" (the source changed after it was translated), \"done\". Missing translations are not check problems.\n" +
  'Example: {"pack": "my-stories", "lang": "de"} (what needs work) or {"pack": "my-stories", "lang": "de", "status": "all", "story": "mymod-evening-walk"}. Fill them with set_translations.',
  { pack: P, lang: { type: "string", description: "the language to translate into (two-letter code)" }, status: { type: "string", enum: ["todo", "all"], description: 'todo (default): missing and outdated; all: every text' },
    story: { type: "string", description: "only this story and its versions" } }, ["pack", "lang"],
  async (a) => {
    const ex = { pack: "my-stories", lang: "de" };
    const pack = await D.loadPack(await packDir(a, ex)), M = mainOf(pack), TC = D.TranslateCore();
    const L = str(a, "lang", ex, "a two-letter language code");
    if (!LANG.test(L)) throw new UserError(`lang '${L}' is not a two-letter code`, 'e.g. "de", "ru"', ex);
    if (L === M) throw new UserError(`'${L}' is the pack's main language: its texts are the stories themselves`, "edit them with edit_beat / add_line / import_text; translate into another language", ex);
    let list = TC.entries(pack.scripts, { main: M, lang: L, meta: pack.meta });
    if (a.story) { const id = storyOf(pack, { story: a.story }, ex), ids = groupIds(pack.scripts, id); list = list.filter((e) => ids.includes(e.scriptId)); }
    const sum = TC.summary(list);
    const show = list.filter((e) => e.status !== "nomain" && (a.status === "all" || e.status !== "done"));
    const MAX = 300;
    const out = { pack: pack.rel, main_language: M, lang: L, total: sum.total, done: sum.done, missing: sum.missing, outdated: sum.outdated, other_languages: TC.languages(pack.scripts, M).filter((x) => x !== L),
      texts: show.slice(0, MAX).map((e) => ({ key: e.key, where: whereOf(e), source: e.source, text: e.text || undefined, status: e.status })) };
    if (show.length > MAX) out.more = `${show.length - MAX} more: ask per story ("story") or fill these first`;
    if (!show.length) out.note = a.status === "all" ? "no texts" : `everything is translated into ${L}`;
    return { text: j(out, null, 1) };
  });

tool("set_translations", "Fill or change translations of a pack's texts in one language, by the keys list_translations gives. Only the words of that language change (never the main language or the story's structure). An empty text removes that translation. \"confirm\": keys of outdated translations that still fit the changed source.\n" +
  'Example: {"pack": "my-stories", "lang": "de", "texts": {"mymod-walk/title": "Ein Abendspaziergang", "mymod-walk/start/line/0": "Du bist still heute, {player}."}}\n' +
  "Keep {player}, {partner} and the other {names} as they are.",
  { pack: P, lang: { type: "string" }, texts: { type: "object", description: '{ "<key>": "<translation>" }' }, confirm: { type: "array", items: { type: "string" } }, dry_run: DRY }, ["pack", "lang"],
  async (a) => {
    const ex = { pack: "my-stories", lang: "de", texts: { "mymod-walk/title": "Ein Abendspaziergang" } };
    const dir = await packDir(a, ex), pack = await D.loadPack(dir), M = mainOf(pack), TC = D.TranslateCore();
    const L = str(a, "lang", ex, "a two-letter language code");
    if (!LANG.test(L)) throw new UserError(`lang '${L}' is not a two-letter code`, 'e.g. "de", "ru"', ex);
    if (L === M) throw new UserError(`'${L}' is the pack's main language`, "the main text is the story: change it with edit_beat / add_line / set_choice / edit_story", ex);
    const texts = a.texts == null ? {} : a.texts;
    if (!isObj(texts)) throw new UserError('"texts" must be { "<key>": "<translation>" }', "list_translations gives the keys", ex);
    const confirm = a.confirm == null ? [] : a.confirm;
    if (!Array.isArray(confirm)) throw new UserError('"confirm" must be a list of keys', "list_translations gives the keys", ex);
    if (!Object.keys(texts).length && !confirm.length) throw new UserError("nothing to change", 'give "texts" (and / or "confirm")', ex);
    const known = new Map(TC.entries(pack.scripts, { main: M, lang: L, meta: pack.meta }).map((e) => [e.key, e]));
    const unknown = Object.keys(texts).concat(confirm).filter((k) => !known.has(k));
    if (unknown.length) throw new UserError(`no text with the key${unknown.length > 1 ? "s" : ""} ${unknown.slice(0, 6).join(", ")}`, `list_translations {"pack": "${pack.rel}", "lang": "${L}"} gives the keys`, ex);
    for (const [k, v] of Object.entries(texts)) {
      if (typeof v !== "string") throw new UserError(`'${k}': the translation must be a string`, "write it in quotes", ex);
      if (known.get(k).status === "nomain" && v.trim()) throw new UserError(`'${k}' has no main-language text yet`, "write the main text first (add_line / edit_beat), then translate it", ex);
      const src = known.get(k).source, ph = (s) => (String(s).match(/\{[^}]*\}/g) || []).sort().join(" ");
      if (v.trim() && ph(v) !== ph(src)) throw new UserError(`'${k}': the placeholders differ from the source (${ph(src) || "none"} there, ${ph(v) || "none"} here)`, "keep {player}, {partner} and the other {names} exactly as in the source", ex);
    }
    const scripts = clone(pack.scripts), changedIds = new Set();
    for (const [k, v] of Object.entries(texts)) { TC.put(scripts, k, L, v.trim() ? v.replace(/\r\n?/g, "\n") : "", M); changedIds.add(known.get(k).scriptId); }
    const changed = {};
    for (const id of changedIds) if (j(scripts[id]) !== j(pack.scripts[id])) changed[id] = scripts[id];
    const filled = Object.keys(texts).filter((k) => texts[k].trim()).concat(confirm);
    if (a.dry_run) return { text: j({ ok: true, dry_run: true, would_change: Object.keys(changed), texts: Object.keys(texts).length, confirmed: confirm.length }) };
    if (Object.keys(changed).length) await D.savePack(pack, changed);
    await recordTranslations(dir, L, filled);
    const now = await D.loadPack(dir), after = TC.summary(TC.entries(now.scripts, { main: M, lang: L, meta: now.meta }));
    return { text: j({ ok: true, did: [`${Object.keys(texts).length} ${L} text${Object.keys(texts).length === 1 ? "" : "s"} set` + (confirm.length ? `, ${confirm.length} confirmed` : "")],
      files: [...new Set(Object.keys(changed).map((id) => pack.owner[id]))].map((f) => pack.rel + "/" + f), lang: L, total: after.total, done: after.done, missing: after.missing, outdated: after.outdated }, null, 1) };
  });

// quests (docs/quests.md): list_quests, new_quest, edit_quest, add_start, preview_quest, export_esp
const quest = installQuestTools(tool, { P, packDir, character, walkStory, CHOICES }, D);

return { TOOLS, outline, runCheck, questItems: quest.questItems };
});
