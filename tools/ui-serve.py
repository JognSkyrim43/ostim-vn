# Serve view/ for the UI harness with caching off, plus a MOCK of OStimVN.dll's web API (dll/src/Web.cpp), so the
# overlay and the Characters page work without the game. The NPC list below is a small fixture, not game data.
# Portrait packs (docs/packs.md): packs/ (the built-in ones, read-only like MO2 mods), out/mock/portraits/ (editable
# packs made through the mock) and MOCK_PACKS (fixtures standing in for mod packs). Settings: out/mock/portraits.json.
# usage: python tools/ui-serve.py [port]      then open http://127.0.0.1:8777/dev/harness.html
#                                                     or http://127.0.0.1:8777/characters.html
#                                                     or http://127.0.0.1:8777/dev/anim.html   (?data=/anim-fixture/ for the fixture)
import base64
import functools
import hashlib
import http.server
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")

def _local_config():
    """machine-local paths, read like tools/lib/config.js: environment variables first, then the git-ignored
    local.config.json at the repo root (local.config.example.json lists the keys), then defaults derived from those.
    A missing value is None and the mock skips what needs it."""
    f = {}
    path = os.environ.get("OSV_CONFIG") or os.path.join(ROOT, "local.config.json")
    if os.path.isfile(path):
        try:
            with open(path, encoding="utf-8-sig") as fh:
                f = json.load(fh)
        except (OSError, ValueError) as e:
            print("local.config.json: not read:", e)

    def pick(env, key):
        v = os.environ.get(env) or f.get(key)
        return v if isinstance(v, str) and v else None
    c = {"mo2": pick("OSV_MO2", "mo2"), "profile": pick("OSV_PROFILE", "profile")}
    c["mods"] = pick("MO2_MODS", "mods") or (c["mo2"] and os.path.join(c["mo2"], "mods"))
    c["modlist"] = pick("MO2_MODLIST", "modlist") or (
        c["mo2"] and c["profile"] and os.path.join(c["mo2"], "profiles", c["profile"], "modlist.txt"))
    c["ostimScenes"] = pick("OSTIM_SCENES", "ostimScenes") or (
        c["mods"] and os.path.join(c["mods"], "OStim Standalone", "SKSE", "Plugins", "OStim", "scenes"))
    return c


CONFIG = _local_config()
VIEW = os.path.join(ROOT, "view")
MOCK = os.path.join(ROOT, "out", "mock")
PORTRAITS = os.path.join(MOCK, "portraits")
SETTINGS = os.path.join(MOCK, "portraits.json")
# scene preview data (view/dev/anim.html): /anim/ is the exporter's out/anim/, /anim-fixture/ is tools/anim-fixture.py's output
# /anim/: the preview export. OSV_ANIM names a folder; else out/anim-all (every installed scene, made with
# tools/anim-export.ps1 -Scenes out/all-scene-ids.txt -Out out/anim-all) when it has an index, else out/anim.
def _anim_dir():
    env = os.environ.get("OSV_ANIM")
    if env:
        return os.path.normpath(env)
    full = os.path.join(ROOT, "out", "anim-all")
    return os.path.normpath(full if os.path.isfile(os.path.join(full, "index.json")) else os.path.join(ROOT, "out", "anim"))


ANIM_DIR = _anim_dir()
ANIM_ROUTES = [("/anim-fixture/", os.path.normpath(os.path.join(ROOT, "out", "anim-fixture"))),
               ("/anim/", ANIM_DIR)]
ANIM_TYPES = {".json": "application/json; charset=utf-8", ".bin": "application/octet-stream"}
# script packs (docs/schema.md): the built-in ones in scripts/<pack>/, and the example mods' packs in
# examples/<mod>/OStimVN/scripts/<pack>/ (the real DLL reads Data/OStimVN/scripts/<pack>/)
# the .json files of a pack that hold no scripts: its manifest and its quests (docs/quests.md)
NOT_SCRIPTS = ("pack.json", "quests.json")
SCRIPT_DIRS = [os.path.join(ROOT, "scripts")] + sorted(
    os.path.join(ROOT, "examples", m, "OStimVN", "scripts") for m in (os.listdir(os.path.join(ROOT, "examples")) if os.path.isdir(os.path.join(ROOT, "examples")) else []))


def script_packs():
    """Story pack metadata, in folder order like the DLL."""
    for base in SCRIPT_DIRS:
        if not os.path.isdir(base):
            continue
        for pack in sorted(os.listdir(base)):
            d = os.path.join(base, pack)
            manifest = os.path.join(d, "pack.json")
            if not os.path.isfile(manifest):
                continue
            yield pack, d, read_json(manifest, encoding="utf-8-sig")


def portrait_links(meta):
    ids = meta.get("portraits")
    return [pid for pid in ids if isinstance(pid, str) and SAFE.fullmatch(pid)] if isinstance(ids, list) else []


def all_scripts():
    """Every script by id, with its pack's metadata. A later pack wins."""
    out = {}
    for pack, d, meta in script_packs():
        lang = meta.get("language")
        language = lang if isinstance(lang, str) and re.fullmatch(r"[a-z]{2}", lang) else "en"
        for f in sorted(os.listdir(d)):
            if not f.endswith(".json") or f in NOT_SCRIPTS:
                continue
            try:
                with open(os.path.join(d, f), encoding="utf-8-sig") as fh:
                    for sid, sc in json.load(fh).items():
                        out[sid] = dict(sc, pack=pack, language=language, portraitPacks=portrait_links(meta),
                                        portraitStory=story_name(pack, meta))
            except Exception as e:
                print("script pack", pack, f, "does not load:", e)
    return out


def story_name(pack, meta):
    name = meta.get("name")
    return name if isinstance(name, str) and name else pack


def portrait_stories():
    # An installed story fixture for testing the Characters page outside a story.
    stories = {"mock-lydia-alt": "A Walk with Lydia"}
    for pack, _, meta in sorted(script_packs(), key=lambda p: p[0]):
        for pid in portrait_links(meta):
            stories.setdefault(pid, story_name(pack, meta))
    return stories

# MOCK fixture: what /api/characters and /api/nearby return in the real game, for a few characters
FIXTURE = [
    {"id": "Skyrim.esm|0A2C8E", "name": "Lydia", "plugin": "Skyrim.esm", "formId": "0A2C8E", "race": "Nord", "female": True, "unique": True, "ref": "Skyrim.esm|0A2C94"},
    {"id": "Skyrim.esm|01A696", "name": "Aela the Huntress", "plugin": "Skyrim.esm", "formId": "01A696", "race": "Nord", "female": True, "unique": True},
    {"id": "Dawnguard.esm|002B6C", "name": "Serana", "plugin": "Dawnguard.esm", "formId": "002B6C", "race": "Nord", "female": True, "unique": True},
    {"id": "Skyrim.esm|013480", "name": "Faendal", "plugin": "Skyrim.esm", "formId": "013480", "race": "Wood Elf", "female": False, "unique": True},
    {"id": "Skyrim.esm|035533", "name": "Hilde", "plugin": "Skyrim.esm", "formId": "035533", "race": "Nord", "female": True, "unique": True},
    {"id": "Skyrim.esm|013BAB", "name": "Ysolda", "plugin": "Skyrim.esm", "formId": "013BAB", "race": "Nord", "female": True, "unique": True},
    {"id": "Skyrim.esm|0B9982", "name": "Jenassa", "plugin": "Skyrim.esm", "formId": "0B9982", "race": "Dark Elf", "female": True, "unique": True, "ref": "Skyrim.esm|0E1BA9"},
    {"id": "MockFollower.esp|000D62", "name": "Janessa", "plugin": "MockFollower.esp", "formId": "000D62", "race": "Breton", "female": True, "unique": True},
    {"id": "Skyrim.esm|03DF08", "name": "Bandit", "plugin": "Skyrim.esm", "formId": "03DF08", "race": "Nord", "female": False, "unique": False},
    {"id": "Skyrim.esm|01A692", "name": "Farkas", "plugin": "Skyrim.esm", "formId": "01A692", "race": "Nord", "female": False, "unique": True},
    {"id": "Skyrim.esm|0D95E9", "name": "Meeko", "plugin": "Skyrim.esm", "formId": "0D95E9", "race": "Dog", "female": False, "unique": True, "creature": True},
]
NEARBY = ["Skyrim.esm|0A2C8E", "Skyrim.esm|013480", "Skyrim.esm|035533"]
PLAYER = {"id": "player", "name": "Prisoner", "plugin": "Skyrim.esm", "formId": "000007", "race": "Nord", "female": False, "unique": True}
# MOCK of GET/POST /api/settings (the overlay's settings the DLL keeps; the page itself uses op "settings")
MOCK_SETTINGS = {"portraits": True, "psize": 72, "size": "m", "textBg": True, "labels": None, "lang": "auto", "starts": 0,
                 "cursorKey": 56, "cursorKeyName": "Left Alt"}


PACK_ROOTS = [os.path.join(ROOT, "packs"), PORTRAITS]   # read-only built-ins (like MO2 mods), then editable packs
PLACEHOLDER = "packs/ostimvn-placeholders"
# MOCK fixture packs standing in for MO2 mods; their images reuse the placeholder files (dev only)
MOCK_PACKS = {
    "mock-player-female": {
        "manifest": {"name": "Player portrait A (mock mod)",
                     "characters": {"player": {"folder": "main-character", "sex": "F"}}},
        "files": {"main-character/default.png": PLACEHOLDER + "/lydia/default.png"},
    },
    "mock-player-male": {
        "manifest": {"name": "Player portrait B (mock mod)",
                     "characters": {"player": {"folder": "main-character", "sex": "M"}}},
        "files": {"main-character/default.png": PLACEHOLDER + "/main-character/default.png"},
    },
    "mock-lydia-alt": {
        "manifest": {"name": "Lydia, another look (mock mod)", "author": "mock", "facing": "left",
                     "characters": {"Skyrim.esm|0A2C8E": {"folder": "lydia", "name": "Lydia", "sex": "F"}}},
        "files": {"lydia/default.png": PLACEHOLDER + "/main-character/default.png"},
    },
    "mock-whiterun": {
        "manifest": {"name": "Whiterun portraits (mock mod)", "author": "mock", "facing": "left", "priority": 10,
                     "characters": {"Skyrim.esm|0A2C8E": {"folder": "lydia", "name": "Lydia"},
                                    "Skyrim.esm|013BAB": {"folder": "ysolda", "name": "Ysolda"},
                                    "Skyrim.esm|035533": {"folder": "hilde", "name": "Hilde"}}},
        "files": {"lydia/default.png": PLACEHOLDER + "/lydia/default.png", "ysolda/default.png": PLACEHOLDER + "/lydia/default.png",
                  "hilde/default.png": PLACEHOLDER + "/main-character/default.png"},
    },
    "mock-fallback": {
        "manifest": {"name": "Generic portraits (mock mod)", "role": "fallback", "priority": 100,
                     "characters": {"Skyrim.esm|0A2C8E": {"folder": "lydia"}}},
        "files": {"lydia/default.png": PLACEHOLDER + "/lydia/default.png"},
    },
}
SAFE = re.compile(r"[a-z0-9_-]{1,64}")


def rel_of(cid):
    if cid == "player":
        return "player"
    m = re.fullmatch(r"([^\\/:*?\"<>|]+)\|([0-9A-Fa-f]{1,8})", cid or "")
    return m.group(1) + "/" + m.group(2) if m and ".." not in m.group(1) else None


def read_json(path, encoding="utf-8"):
    try:
        with open(path, encoding=encoding) as f:
            j = json.load(f)
        return j if isinstance(j, dict) else {}
    except Exception:
        return {}


def packs():
    """[(id, manifest, dir or None, virtual files or None)] like the DLL's view of Data/OStimVN/portraits"""
    out = []
    for root in PACK_ROOTS:
        if os.path.isdir(root):
            for d in sorted(os.listdir(root)):
                if os.path.isdir(os.path.join(root, d)):
                    out.append((d, read_json(os.path.join(root, d, "pack.json")), os.path.join(root, d), None))
    for pid, p in MOCK_PACKS.items():
        out.append((pid, p["manifest"], None, p["files"]))
    return out


def info(pid, m, stories):
    priority = m.get("priority")
    if type(priority) not in (int, float) or (type(priority) is float and not math.isfinite(priority)):
        priority = 0
    out = {"id": pid, "name": m.get("name", pid), "author": m.get("author", ""), "version": m.get("version", ""),
           "description": m.get("description", ""), "facing": "right" if m.get("facing") == "right" else "left",
           "scale": m.get("scale", 1.0), "editable": m.get("editable") is True,
           "priority": max(-1000, min(1000, priority))}
    if m.get("role") == "fallback":
        out["role"] = "fallback"
    if pid in stories:
        out["story"] = stories[pid]
    return out


def char_folder(m, cid):
    c = (m.get("characters") or {}).get(cid)
    if isinstance(c, dict) and c.get("folder"):
        return c["folder"] if ".." not in c["folder"] else None
    return rel_of(cid)


def images_of(pid, m, d, files, folder_):
    out = {}
    if files is not None:
        for rel, src in files.items():
            if os.path.dirname(rel) == folder_:
                stem = os.path.splitext(os.path.basename(rel))[0].lower()
                out[stem] = "/portraits/" + pid + "/" + rel
    elif d and os.path.isdir(os.path.join(d, folder_)):
        for f in os.listdir(os.path.join(d, folder_)):
            stem, ext = os.path.splitext(f)
            if ext.lower() in (".png", ".webp"):
                out[stem.lower()] = "/portraits/" + urllib.parse.quote(pid + "/" + folder_ + "/" + f)
    return out


def read_settings():
    j = read_json(SETTINGS)
    j.setdefault("characters", {})
    j.setdefault("packOrder", [])
    j.setdefault("disabled", [])
    return j


def write_settings(j):
    os.makedirs(MOCK, exist_ok=True)
    with open(SETTINGS, "w", encoding="utf-8") as f:
        json.dump(j, f, indent=2)


def writable(pack, cid):
    """the folder to write a character's images in (editable packs; "user" is created on first use)"""
    rel = rel_of(cid)
    pack = pack or "user"
    if not rel or not SAFE.fullmatch(pack):
        return None, "bad character id or pack"
    d = os.path.join(PORTRAITS, pack)
    if not os.path.exists(os.path.join(d, "pack.json")):
        if pack != "user":
            return None, "no such pack (or it comes from a mod and is read-only)"
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "pack.json"), "w", encoding="utf-8") as f:
            json.dump({"name": "My portraits", "editable": True, "facing": "left"}, f, indent=2)
    if not read_json(os.path.join(d, "pack.json")).get("editable"):
        return None, "this pack comes from a mod and is read-only"
    return os.path.join(d, rel), None


# Studio (docs/studio-plan.md): script packs it may read and write. dir is repo-relative with "/" separators.
STUDIO_ROOTS = ["scripts", "examples", "tests/packs", "out/studio"]


def studio_dir(rel):
    """absolute folder of a pack dir under one of STUDIO_ROOTS, or None"""
    if not isinstance(rel, str) or "\\" in rel or ".." in rel.split("/") or rel.startswith("/"):
        return None
    path = os.path.normpath(os.path.join(ROOT, *rel.split("/")))
    for r in STUDIO_ROOTS:
        base = os.path.normpath(os.path.join(ROOT, *r.split("/")))
        if path.startswith(base + os.sep):
            return path
    return None


def studio_packs():
    bases = [("scripts", True), ("tests/packs", True), ("out/studio", True)]
    ex = os.path.join(ROOT, "examples")
    if os.path.isdir(ex):
        bases[1:1] = [(f"examples/{m}/OStimVN/scripts", True) for m in sorted(os.listdir(ex))]
    out = []
    for rel, editable in bases:
        d = os.path.join(ROOT, *rel.split("/"))
        if not os.path.isdir(d):
            continue
        for pack in sorted(os.listdir(d)):
            pd = os.path.join(d, pack)
            if not os.path.isdir(pd) or not any(f.endswith(".json") for f in os.listdir(pd)):
                continue
            meta = read_json(os.path.join(pd, "pack.json")) or {}
            e = {"dir": f"{rel}/{pack}", "id": meta.get("id", pack), "name": meta.get("name", pack), "editable": editable}
            # the home page groups and orders the examples by these (docs/reference.md section 2)
            e.update({k: meta[k] for k in ("category", "summary", "order", "description") if isinstance(meta.get(k), (str, int, float))})
            if isinstance(meta.get("requires"), list):
                e["requires"] = [r for r in meta["requires"] if isinstance(r, dict)]
            out.append(e)
    return out


def file_stamp(path):
    """the hash the Studio sends back on save to detect changes made on disk since it loaded the file"""
    try:
        with open(path, "rb") as fh:
            data = fh.read()
    except OSError:
        return None
    return {"hash": hashlib.sha1(data).hexdigest(), "mtime": os.path.getmtime(path)}


def load_pack_file(path):
    """(json object, None) or (None, error message). A UTF-8 BOM is fine (the game's parser skips it)."""
    try:
        with open(path, encoding="utf-8-sig") as fh:
            j = json.load(fh)
    except Exception as e:
        return None, str(e)
    if not isinstance(j, dict):
        return None, "the file is not a JSON object { \"script id\": script }"
    return j, None


def studio_pack(rel):
    """{ dir, meta, files, errors, stamps, quests }: a file that does not load is left out of files and named in errors
    (the Studio shows it read-only and never writes it). quests: the pack's quests.json (docs/quests.md), or None; it
    saves through /api/studio/save like a script file (its stamp is in stamps)."""
    d = studio_dir(rel)
    if not d or not os.path.isdir(d):
        return None
    files, errors, stamps, quests = {}, {}, {}, None
    qf = os.path.join(d, "quests.json")
    if os.path.exists(qf):
        stamps["quests.json"] = file_stamp(qf)
        quests, err = load_pack_file(qf)
        if err:
            errors["quests.json"] = err
    for f in sorted(os.listdir(d)):
        if f.endswith(".json") and f not in NOT_SCRIPTS:
            j, err = load_pack_file(os.path.join(d, f))
            stamps[f] = file_stamp(os.path.join(d, f))
            if err:
                errors[f] = err
                print("studio: does not load", rel, f, err)
            else:
                files[f] = j
    meta = {}
    if os.path.exists(os.path.join(d, "pack.json")):
        stamps["pack.json"] = file_stamp(os.path.join(d, "pack.json"))
        meta, err = load_pack_file(os.path.join(d, "pack.json"))
        if err:
            errors["pack.json"] = err
            meta = {}
    return {"dir": rel, "meta": meta, "files": files, "errors": errors, "stamps": stamps, "quests": quests}


SCENES_DIR = CONFIG["ostimScenes"] or ""   # OSTIM_SCENES / local.config.json; "" = no installed scenes


def referenced_scene_ids():
    """scene ids the Studio's packs name in a beat (scene or fallback): ids that are already in the repo"""
    ids = set()
    for p in studio_packs():
        pk = studio_pack(p["dir"]) or {}
        for data in (pk.get("files") or {}).values():
            for sc in data.values():
                for b in ((sc or {}).get("beats") or {}).values() if isinstance(sc, dict) else []:
                    if not isinstance(b, dict):
                        continue
                    for x in [b.get("scene")] + ([b["fallback"]] if isinstance(b.get("fallback"), str) else list(b.get("fallback") or [])):
                        if isinstance(x, str) and x:
                            ids.add(x)
    return ids


def slot_of(a):
    """a scene actor slot as /api/scenes gives it: intendedSex, the actor type when the scene sets one (lower case), dominant when tagged"""
    o = {"intendedSex": a.get("intendedSex")}
    if isinstance(a.get("type"), str) and a["type"]:
        o["type"] = a["type"].lower()
    # OStim's "dominant" actor tag (the dom / sub roles of a pairing use it; as dll/src/Scenes.cpp)
    if any(isinstance(t, str) and t.lower() == "dominant" for t in (a.get("tags") or [])):
        o["dominant"] = True
    # the slot's actor requirements, lower case (OStim reads them so; as dll/src/Scenes.cpp)
    req = [r.lower() for r in (a.get("requirements") or []) if isinstance(r, str)]
    if req:
        o["requirements"] = req
    return o


def base_scene_meta(ids):
    """the slots (intendedSex), destination and furniture of base OStim scenes named in ids, read from OSTIM_SCENES.
    Only those ids are read; navigations are kept only between them (no other scene id leaves the server)."""
    found = {}
    if not ids or not os.path.isdir(SCENES_DIR):
        return found
    for dp, _, fs in os.walk(SCENES_DIR):
        for f in fs:
            sid = f[:-5] if f.endswith(".json") else None
            if sid in ids and sid not in found:
                j, err = load_pack_file(os.path.join(dp, f))
                if err:
                    continue
                found[sid] = j
    out = []
    for sid, j in found.items():
        out.append({"id": sid, "name": sid, "pack": "OStim Standalone",
                    "actors": [slot_of(a) for a in j.get("actors") or [] if isinstance(a, dict)],
                    "navigations": [n.get("destination") for n in j.get("navigations") or [] if isinstance(n, dict) and n.get("destination") in found],
                    "destination": j.get("destination") if j.get("destination") in found else (j.get("destination") and "(another scene)") or None,
                    "furniture": j.get("furniture"), "length": j.get("length") or 0, "speeds": len(j.get("speeds") or [])})
    return out


_BASE_INDEX = None


def base_scene_index():
    """{ scene id: file path } of base OStim's scenes (OSTIM_SCENES), read once. Never sent whole to the client."""
    global _BASE_INDEX
    if _BASE_INDEX is None:
        idx = {}
        if os.path.isdir(SCENES_DIR):
            for dp, _, fs in os.walk(SCENES_DIR):
                for f in fs:
                    if f.endswith(".json"):
                        idx.setdefault(f[:-5], os.path.join(dp, f))
        _BASE_INDEX = idx
    return _BASE_INDEX


def levenshtein(a, b, cap):
    a, b = a.lower(), b.lower()
    if abs(len(a) - len(b)) > cap:
        return cap + 1
    prev = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        row = [i] + [0] * len(b)
        for j in range(1, len(b) + 1):
            row[j] = min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] != b[j - 1]))
        if min(row) > cap:
            return cap + 1
        prev = row
    return prev[len(b)]


def nearest_base(sid, n=3):
    """the base ids closest to sid (same rule as CheckCore.nearest): the best and one edit worse, at most n"""
    cap = max(3, len(sid) // 5)
    hits = sorted((d, k) for k in base_scene_index() for d in [levenshtein(sid, k, cap)] if d <= cap)
    return [k for d, k in hits if d <= hits[0][0] + 1][:n] if hits else []


def scene_ids(ids):
    """what the Studio asks about scene ids it doesn't know: { id: { base, near, scene } }. base: a base OStim scene
    (then `scene` has its slots, like /api/scenes); near: for an "OStim..." id that is not one, the closest base ids
    (a likely typo). Only those ids leave the server."""
    idx = base_scene_index()
    out = {}
    base = [i for i in ids if i in idx]
    meta = {m["id"]: m for m in base_scene_meta(set(base))}
    for i in ids:
        if i in idx:
            out[i] = {"base": True, "near": [], "scene": meta.get(i)}
        elif idx and re.match(r"(?i)^ostim", i):
            out[i] = {"base": False, "near": nearest_base(i)}
        else:
            out[i] = {"base": False, "near": None}
    return out


def safe_name(n):
    return isinstance(n, str) and bool(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 ._()&'+-]{0,79}", n)) and not n.endswith((".", " "))


def export_mod(rel, name):
    """POST /api/studio/export: the pack's saved files as an MO2 mod in out/studio-mods/<name>/ with the layout the DLL
    reads (OStimVN/scripts/<pack id>/), a README.txt and a meta.ini. Refuses a pack with a file that doesn't load.
    Never writes outside out/studio-mods/."""
    d = studio_dir(rel)
    if not d or not os.path.isdir(d):
        return {"error": "no such pack"}, 404
    if not safe_name(name):
        return {"error": "name: letters, digits, spaces and . _ ( ) & ' + - (no slashes), up to 80"}, 400
    meta, err = load_pack_file(os.path.join(d, "pack.json")) if os.path.exists(os.path.join(d, "pack.json")) else ({}, None)
    broken = {}
    if err:
        broken["pack.json"] = err
    files = {}
    for f in sorted(os.listdir(d)):
        if f.endswith(".json") and f not in NOT_SCRIPTS:
            j, e = load_pack_file(os.path.join(d, f))
            if e:
                broken[f] = e
            else:
                files[f] = j
    quests = {}
    if os.path.exists(os.path.join(d, "quests.json")):
        quests, e = load_pack_file(os.path.join(d, "quests.json"))
        if e:
            broken["quests.json"] = e
    if broken:
        return {"error": "broken", "detail": "files that don't load: " + ", ".join(f"{k} ({v})" for k, v in broken.items()), "files": broken}, 409
    if not files:
        return {"error": "empty", "detail": "the pack has no script files"}, 409
    pid = str((meta or {}).get("id") or os.path.basename(d))
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", pid):
        pid = os.path.basename(d)
    mods = os.path.normpath(os.path.join(ROOT, "out", "studio-mods"))
    mod = os.path.normpath(os.path.join(mods, name))
    if not mod.startswith(mods + os.sep):
        return {"error": "bad name"}, 400
    dst = os.path.join(mod, "OStimVN", "scripts", pid)
    if os.path.isdir(dst):
        shutil.rmtree(dst)   # our own output: the pack folder is replaced whole
    os.makedirs(dst)
    written = []
    # quests.json goes too; the Studio's quest export (POST /api/studio/mod-file) then adds the plugin and the SEQ file
    for f in ["pack.json"] + list(files) + ["quests.json"]:
        src = os.path.join(d, f)
        if os.path.exists(src):
            shutil.copyfile(src, os.path.join(dst, f))
            written.append(f"OStimVN/scripts/{pid}/{f}")
    scripts = []
    for data in files.values():
        for sid, sc in data.items():
            t = sc.get("title") if isinstance(sc, dict) else None
            t = t.get("en") or next(iter(t.values()), "") if isinstance(t, dict) else t
            ver = isinstance(sc, dict) and sc.get("versionOf")
            scripts.append(f"  {sid}" + (f" - {t}" if t else "") + (f" (version of {ver}, {sc.get('pairing') or 'any'})" if ver else ""))
    pname = str((meta or {}).get("name") or pid)
    version = str((meta or {}).get("version") or "1.0.0")
    author = str((meta or {}).get("author") or "")
    plugin, ext = extension_of(quests)
    readme = "\r\n".join([
        f"{pname}" + (f" by {author}" if author else "") + f" (version {version})",
        "",
        "A story pack for OStim VN (Skyrim SE). Needs OStim Standalone and OStim VN.",
        *extension_lines(plugin, ext),
        "",
        f"Scripts (OStimVN/scripts/{pid}/):",
        *scripts,
        "",
        "Install with Mod Organizer 2:",
        f"  1. Copy the folder \"{name}\" into MO2's mods folder (in MO2: Open > Open Mods folder).",
        *install_step(plugin, ext),
        "  3. Start the game. OStimVN.log (Documents/My Games/Skyrim Special Edition/SKSE) lists the scripts it loaded.",
        "",
        "Made with the OStim VN Studio.",
        ""])
    with open(os.path.join(mod, "README.txt"), "w", encoding="utf-8", newline="") as fh:
        fh.write(readme)
    with open(os.path.join(mod, "meta.ini"), "w", encoding="utf-8", newline="") as fh:
        comments = f"{pname}: an OStim VN story pack ({pid}). Made with the OStim VN Studio.".replace("\n", " ")
        fh.write(f"[General]\r\ngameName=SkyrimSE\r\nmodid=0\r\nversion={version}\r\ninstalled=true\r\ncomments={comments}\r\n")
    written += ["README.txt", "meta.ini"]
    return {"ok": True, "path": os.path.abspath(mod), "rel": "out/studio-mods/" + name, "pack": pid, "files": written}, 200


def extension_of(quests):
    """(the pack's plugin or "", (the extended mod's plugin, its name) or None) from a quests.json (docs/extend-a-mod.md)"""
    q = quests if isinstance(quests, dict) else {}
    plugin = q.get("plugin") if isinstance(q.get("plugin"), str) else ""
    x = q.get("extends")
    if isinstance(x, dict) and isinstance(x.get("plugin"), str) and x.get("plugin"):
        name = x.get("name") if isinstance(x.get("name"), str) and x.get("name") else x["plugin"]
        return plugin, (x["plugin"], name)
    return plugin, None


def extension_lines(plugin, ext):
    """the README's lines for a pack that extends another mod (studio.rs extension_lines says the same)"""
    if not ext:
        return []
    return [f"It extends {ext[1]} ({ext[0]}): install and enable that mod first. This mod holds none of its files;",
            f"{ext[0]} is a master of {plugin or 'the plugin'}, so the game won't load it without that mod."]


def install_step(plugin, ext):
    if not plugin:
        return ["  2. Press F5 in MO2 (or restart it), then tick the mod in the left pane. It has no plugin, so its place in",
                "     the load order doesn't matter."]
    return [f"  2. Press F5 in MO2 (or restart it), then tick the mod in the left pane and its plugin {plugin} in the",
            "     right pane (a light plugin: it takes no load order slot)" + (f"; it loads after {ext[0]}." if ext else ".")]


# "Extend a mod" (docs/extend-a-mod.md): the plugin files of the enabled mods, read only
OFFICIAL_PLUGINS = {"skyrim.esm", "update.esm", "dawnguard.esm", "hearthfires.esm", "dragonborn.esm"}
PLUGIN_MAX = 64 * 1024 * 1024


def installed_plugins():
    """GET /api/studio/plugins: [{ name, mod, size }] the .esp / .esm / .esl files at the top of each enabled MO2 mod
    (modlist.txt order: the highest priority first wins a name), not the base game's. Sorted by name."""
    mods = []
    try:
        with open(MO2_MODLIST, encoding="utf-8-sig") as fh:
            mods = [ln[1:].strip() for ln in fh if ln.startswith("+")]
    except OSError:
        mods = sorted(os.listdir(MO2_MODS)) if os.path.isdir(MO2_MODS) else []
    seen = {}
    for m in mods:
        d = os.path.join(MO2_MODS, m)
        try:
            names = sorted(os.listdir(d))
        except OSError:
            continue
        for f in names:
            low = f.lower()
            if not low.endswith((".esp", ".esm", ".esl")) or low in OFFICIAL_PLUGINS or low in seen:
                continue
            path = os.path.join(d, f)
            if os.path.isfile(path):
                seen[low] = {"name": f, "mod": m, "size": os.path.getsize(path), "path": path}
    return sorted(seen.values(), key=lambda x: x["name"].lower())


def plugin_file(name):
    """GET /api/studio/plugin?name=: (one installed plugin's bytes, 200, "") or (None, status, error)"""
    for p in installed_plugins():
        if p["name"].lower() == str(name).lower():
            if p["size"] > PLUGIN_MAX:
                return None, 413, "the plugin is larger than 64 MB"
            with open(p["path"], "rb") as fh:
                return fh.read(), 200, ""
    return None, 404, "no such plugin in the enabled mods"


def script_file(name):
    """GET /api/studio/script?name=: the loose compiled script Scripts/<name>.pex as the game loads it (MO2's overwrite
    folder first, then the enabled mods, the highest wins), or None. As studio-app gamedata.rs script_file."""
    if not re.fullmatch(r"[A-Za-z0-9_]{1,128}", str(name or "")):
        return None
    try:
        with open(MO2_MODLIST, encoding="utf-8-sig") as fh:
            mods = [ln[1:].strip() for ln in fh if ln.startswith("+")]
    except OSError:
        mods = []
    roots = []
    ow = _child_ci(os.path.dirname(os.path.abspath(MO2_MODS)), "overwrite") if MO2_MODS else None
    if ow:
        roots.append(ow)
    roots += [os.path.join(MO2_MODS, m) for m in mods]
    for r in roots:
        d = _child_ci(r, "Scripts") if os.path.isdir(r) else None
        try:
            hits = [c for c in os.listdir(d) if c.lower() == name.lower() + ".pex"] if d else []
        except OSError:
            hits = []
        f = os.path.join(d, hits[0]) if hits else None
        if f and os.path.isfile(f) and os.path.getsize(f) <= 8 * 1024 * 1024:
            return f
    return None


MOD_FILE_MAX = 64 * 1024 * 1024
_RESERVED = re.compile(r"(?i)(con|prn|aux|nul|com[0-9]|lpt[0-9])")


def safe_rel_parts(p):
    """a path inside a mod folder as the client sends it ("Scripts/x.pex"): relative, / or \\ separated, no empty, "."
    or ".." part, no drive letter or ":", none of <>"|?* or control characters, no part ending in a dot or space, at
    most 16 parts (the same rules as studio-app/src-tauri/src/util.rs safe_rel_path). The parts, or None."""
    if not isinstance(p, str) or not p or len(p) > 400 or p[0] in "/\\":
        return None
    parts = re.split(r"[/\\]", p)
    if len(parts) > 16:
        return None
    for part in parts:
        if (part in ("", ".", "..") or part.endswith((".", " ")) or any(c in ':<>"|?*' or ord(c) < 32 for c in part)
                or _RESERVED.fullmatch(part.split(".")[0])):
            return None
    return parts


def mod_file(j):
    """POST /api/studio/mod-file { name, path, base64 }: one binary file into the exported mod folder
    out/studio-mods/<name>/<path> (folders made as needed; a file there is replaced). Never writes outside it."""
    name = j.get("name")
    if not safe_name(name):
        return {"error": "name: letters, digits, spaces and . _ ( ) & ' + - (no slashes), up to 80"}, 400
    parts = safe_rel_parts(j.get("path"))
    if not parts:
        return {"error": "path: relative, / separated, no '..', '.', drive letters, ':' or <>\"|?*"}, 400
    if not isinstance(j.get("base64"), str):
        return {"error": "base64: the file's bytes as base64"}, 400
    try:
        data = base64.b64decode(j["base64"].strip(), validate=True)
    except ValueError:
        return {"error": "base64 does not decode"}, 400
    if len(data) > MOD_FILE_MAX:
        return {"error": "too large", "detail": "at most 64 MB"}, 413
    mods = os.path.normpath(os.path.join(ROOT, "out", "studio-mods"))
    path = os.path.normpath(os.path.join(mods, name, *parts))
    if not path.startswith(os.path.join(mods, name) + os.sep):
        return {"error": "bad path"}, 400
    if os.path.isdir(path):
        return {"error": "is a folder"}, 409
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(data)
    return {"ok": True, "path": os.path.abspath(path), "rel": "out/studio-mods/" + name + "/" + "/".join(parts), "bytes": len(data)}, 200


MO2_MODS = CONFIG["mods"] or ""         # MO2_MODS / local.config.json "mo2"; "" = none
MO2_MODLIST = CONFIG["modlist"] or ""   # MO2_MODLIST / local.config.json "mo2" + "profile"
_ACTOR_TYPES = None


def _child_ci(d, name):
    """the child of d named `name`, ignoring case (MO2 mods mix SKSE/skse, OStim/Ostim), or None"""
    try:
        for c in os.listdir(d):
            if c.lower() == name.lower() and os.path.isdir(os.path.join(d, c)):
                return os.path.join(d, c)
    except OSError:
        pass
    return None


def actor_types():
    """GET /api/actor-types: the OStim actor types the enabled MO2 mods define, read from the "type" of every JSON file in
    <mod>/SKSE/Plugins/OStim/actor properties/ (any case), plus "npc". Names only (the file's spelling; OStim compares
    them in lower case), sorted, read once. Mods are the enabled ones of MO2_MODLIST, or every mod when it is missing."""
    global _ACTOR_TYPES
    if _ACTOR_TYPES is not None:
        return _ACTOR_TYPES
    mods = []
    try:
        with open(MO2_MODLIST, encoding="utf-8-sig") as fh:
            mods = [ln[1:].strip() for ln in fh if ln.startswith("+")]
    except OSError:
        mods = os.listdir(MO2_MODS) if os.path.isdir(MO2_MODS) else []
    seen = {"npc": "npc"}
    for m in mods:
        d = os.path.join(MO2_MODS, m)
        for part in ("SKSE", "Plugins", "OStim", "actor properties"):
            d = _child_ci(d, part) if d else None
        if not d:
            continue
        for f in sorted(os.listdir(d)):
            if not f.lower().endswith(".json"):
                continue
            j, err = load_pack_file(os.path.join(d, f))
            t = j.get("type") if not err and isinstance(j, dict) else None
            if isinstance(t, str) and re.fullmatch(r"[A-Za-z0-9_ -]{1,64}", t) and t.lower() not in seen:
                seen[t.lower()] = t
    _ACTOR_TYPES = ["npc"] + sorted((v for k, v in seen.items() if k != "npc"), key=str.lower)
    return _ACTOR_TYPES


_INSTALLED_SCENES = None


def _lower_strings(v):
    return [t.lower() for t in v or [] if isinstance(t, str)] if isinstance(v, list) else []


def installed_scenes():
    """every installed scene (each enabled mod's SKSE/Plugins/OStim/scenes, MO2 priority: modlist.txt is top = wins), in
    the /api/scenes shape, like the DLL's list in game (dll/src/Scenes.cpp; pack = the top folder under scenes/).
    Metadata only (slots, furniture, moves, length), no actions or tags. Read once."""
    global _INSTALLED_SCENES
    if _INSTALLED_SCENES is not None:
        return _INSTALLED_SCENES
    try:
        with open(MO2_MODLIST, encoding="utf-8-sig") as fh:
            mods = [ln[1:].strip() for ln in fh if ln.startswith("+")]
    except OSError:
        mods = []
    found = {}
    for m in mods:
        d = os.path.join(MO2_MODS, m)
        for part in ("SKSE", "Plugins", "OStim", "scenes"):
            d = _child_ci(d, part) if d else None
        if not d:
            continue
        for dp, _, fs in os.walk(d):
            for f in fs:
                if not f.lower().endswith(".json") or f[:-5].lower() in found:
                    continue
                j, err = load_pack_file(os.path.join(dp, f))
                if err or not isinstance(j, dict):
                    continue
                rel = os.path.relpath(dp, d).split(os.sep)[0]
                found[f[:-5].lower()] = (f[:-5], j, m if rel == "." else rel)
    out = []
    for sid, j, pack in found.values():
        out.append({"id": sid, "name": j.get("name") or sid, "pack": pack,
                    "actors": [slot_of(a) for a in j.get("actors") or [] if isinstance(a, dict)],
                    "navigations": [n.get("destination") for n in j.get("navigations") or [] if isinstance(n, dict) and n.get("destination")],
                    "destination": j.get("destination"), "furniture": j.get("furniture"),
                    "length": j.get("length") or 0, "speeds": len(j.get("speeds") or []),
                    # not in the DLL's list: the Studio's live MCP searches scenes by them (find_scenes)
                    "actions": [{"type": a["type"].lower(), "actor": a.get("actor"), "target": a.get("target")}
                                for a in j.get("actions") or [] if isinstance(a, dict) and isinstance(a.get("type"), str)],
                    "tags": _lower_strings(j.get("tags")),
                    "actorTags": [_lower_strings(a.get("tags")) for a in j.get("actors") or [] if isinstance(a, dict)],
                    # the first speed's animation: a scene without an OStimNet description takes the one of a scene
                    # that plays the same (view/dev/studio/js/scene-desc.js)
                    "anim0": _anim0(j)})
    _INSTALLED_SCENES = out
    return out


def _anim0(j):
    sp = j.get("speeds")
    a = sp[0].get("animation") if isinstance(sp, list) and sp and isinstance(sp[0], dict) else None
    return a.lower() if isinstance(a, str) else ""


_OSTIMNET = None


def _json_sig(path):
    try:
        with open(path, encoding="utf-8-sig") as fh:
            return json.load(fh)
    except Exception:
        return None


def installed_ostimnet():
    """GET /api/ostimnet: an installed OStimNet's scene data as the game sees it (SKSE/Plugins/OStimNet:
    animationsDescriptions/*.json and OStimNetMetaData.json; MO2's overwrite folder first, where OStim Navigator saves
    the player's own descriptions, then the enabled mods, top wins a file): { descriptions: { id: text }, meta:
    { lower id: [intent, positions] }, files }, or null. As tools/studio-mcp/data.js installedOStimNet. Read once."""
    global _OSTIMNET
    if _OSTIMNET is not None:
        return _OSTIMNET or None
    try:
        with open(MO2_MODLIST, encoding="utf-8-sig") as fh:
            mods = [ln[1:].strip() for ln in fh if ln.startswith("+")]
    except OSError:
        mods = []
    roots = []
    ow = _child_ci(os.path.dirname(os.path.abspath(MO2_MODS)), "overwrite") if MO2_MODS else None
    if ow:
        roots.append(ow)
    roots += [os.path.join(MO2_MODS, m) for m in mods]
    files, meta_file = {}, None
    for r in roots:
        d = r
        for part in ("SKSE", "Plugins", "OStimNet"):
            d = _child_ci(d, part) if d else None
        if not d:
            continue
        if not meta_file:
            meta_file = next((os.path.join(d, f) for f in os.listdir(d) if f.lower() == "ostimnetmetadata.json"), None)
        dd = _child_ci(d, "animationsDescriptions")
        for f in (os.listdir(dd) if dd else []):
            if f.lower().endswith(".json") and f.lower() not in files:
                files[f.lower()] = os.path.join(dd, f)
    if not files and not meta_file:
        _OSTIMNET = {}
        return None
    desc, meta = {}, {}
    for k in sorted(files):
        j = _json_sig(files[k])
        if isinstance(j, dict):
            desc.update({i: t for i, t in j.items() if isinstance(t, str)})
    mj = _json_sig(meta_file) if meta_file else None
    for i, m in (mj.items() if isinstance(mj, dict) else []):
        if isinstance(m, dict):
            meta[i.lower()] = [m.get("intent") if isinstance(m.get("intent"), str) else "",
                               [p for p in m.get("positions") or [] if isinstance(p, str)]]
    _OSTIMNET = {"descriptions": desc, "meta": meta, "files": len(files)}
    return _OSTIMNET


def mock_scenes():
    """/api/scenes like the DLL returns it (dll/src/Scenes.cpp): every installed scene (installed_scenes, with slot
    types), then the animation export's and the base scenes the packs name for ids the installed ones lack"""
    out = list(installed_scenes())
    have = {x["id"].lower() for x in out}
    idx = read_json(os.path.join(ANIM_DIR, "index.json")) or {}
    for sid, s in (idx.get("scenes") or {}).items():
        if sid.lower() in have:
            continue
        out.append({"id": sid, "name": s.get("name") or sid, "pack": s.get("pack"),
                    "actors": [slot_of(a) for a in s.get("actors") or [] if isinstance(a, dict)],
                    "navigations": [n["destination"] for n in s.get("navigations") or []],
                    "destination": s.get("destination"), "furniture": s.get("furniture"),
                    "length": s.get("length") or 0, "speeds": len(s.get("speeds") or [])})
    have = {x["id"] for x in out}
    out += base_scene_meta(referenced_scene_ids() - have)
    return out

# ---------------------------------------------------------------- the offline game index
def game_index(q):
    """GET /api/studio/gamedata?kind=npc|place|quest|dialogue&q=&npc=&quest=&first=&limit=: the load order's characters,
    places, quests or dialogue, read offline from the plugins by tools/lib/game-index.js (the fixture list when no load
    order is set). As studio-app/src-tauri/src/gameindex.rs. -> (answer, status)"""
    kind = q.get("kind", "")
    if kind not in ("npc", "place", "quest", "dialogue"):
        return {"error": "kind must be npc, place, quest or dialogue"}, 400
    args = ["node", os.path.join(ROOT, "tools", "lib", "game-index.js"), "query", kind]
    text = q.get("q", "").strip().lstrip("-")
    if text:
        args.append(text[:120])
    for k in ("npc", "quest", "first"):
        if q.get(k):
            args += ["--" + k, q[k][:200]]
    args += ["--limit", str(max(1, min(200, int(q.get("limit") or 30) if str(q.get("limit") or "30").isdigit() else 30)))]
    try:
        r = subprocess.run(args, capture_output=True, timeout=600, cwd=ROOT)
        out = json.loads(r.stdout.decode("utf-8").strip().splitlines()[-1])
    except Exception as e:
        return {"error": "the game index failed: " + str(e)}, 500
    return out, (500 if "error" in out else 200)


# ---------------------------------------------------------------- the live MCP endpoint (as studio-app/src-tauri/src/mcp.rs)
# POST /mcp is a standard MCP server (streamable HTTP, a JSON answer to each POST). The open Studio page carries out the
# calls against the packs it has loaded: it long-polls /api/mcp/poll and answers with /api/mcp/reply
# (view/dev/studio/js/mcp/bridge.js). Without a page, initialize and the lists come from the tools' manifest and a tool
# call says to open the Studio first.
MCP_MANIFEST = os.path.join(VIEW, "dev", "studio", "js", "mcp", "manifest.json")
MCP_NOT_OPEN = ("ERROR: the OStim VN Studio is not open, so nothing was done.\nFIX: ask the user to open the OStim VN Studio and keep it "
                "open while you work (every change shows up there live), then call the tool again.")
MCP_STALE = ("ERROR: the only open Studio tab runs older code than the Studio has now, so it can't take the call (it would "
             "answer with outdated tools).\nFIX: ask the user to save their work in that Studio tab and reload it (F5), then call the tool again.")
MCP_STALE_GRACE = 60
MCP_CODE_DIR = os.path.join(VIEW, "dev", "studio", "js")


def mcp_code_version():
    """the version of the Studio code the server serves: a hash of view/dev/studio/js's file names, sizes and times (as
    studio-app/src-tauri/src/mcp.rs code_version). A page loaded before the files changed sends an older one."""
    h = hashlib.sha1()
    for dp, dns, fns in os.walk(MCP_CODE_DIR):
        dns.sort()
        for fn in sorted(fns):
            if not fn.endswith(".js"):
                continue
            p = os.path.join(dp, fn)
            try:
                st = os.stat(p)
            except OSError:
                continue
            rel = os.path.relpath(p, MCP_CODE_DIR).replace(os.sep, "/")
            h.update(f"{rel}|{st.st_size}|{int(st.st_mtime)}\n".encode("utf-8"))
    return h.hexdigest()[:12]


MCP_CALL_TIMEOUT = 180
MCP_PAGE_GRACE = 8


class McpBridge:
    def __init__(self):
        self.cv = threading.Condition()
        self.queue, self.taken, self.replies, self.next = [], {}, {}, 0
        self.polling, self.pages = 0, {}   # pages: the id each page sends -> when it was last heard from
        self.polling_pages = {}   # the pages in a long poll now -> how many polls
        # the one page that carries out the calls (the first open; the next when it goes away): each page has its own
        # copy of the open mod in memory, so calls spread over two tabs would edit two copies and lose changes
        self.owner = None
        self.client, self.first_call, self.last_call, self.calls = None, None, None, 0
        self.stale = {}   # pages running older code (told to reload): the page id -> when last heard from

    def stale_seen(self, page):
        """a page with older code polled: it takes no calls (and is no longer an open page)"""
        with self.cv:
            self.stale[page] = time.time()
            self.pages.pop(page, None)
            if self.owner == page:
                self.owner = None
            self.cv.notify_all()

    def stale_open(self):
        return any(time.time() - t < MCP_STALE_GRACE for t in self.stale.values())

    def page_open(self):
        return self.polling > 0 or any(time.time() - t < MCP_PAGE_GRACE for t in self.pages.values())

    def alive(self, page):
        return page in self.polling_pages or time.time() - self.pages.get(page, 0) < MCP_PAGE_GRACE

    def take_owner(self, page):
        """whether this page carries out the calls: it is the owner, or the owner is gone (then it becomes it)"""
        if self.owner is None or self.owner == page or not self.alive(self.owner):
            self.owner = page
            return True
        return False

    def bye(self, page):
        """the page is closing (pagehide): another page takes the calls at once, and its unanswered calls go back"""
        with self.cv:
            self.pages.pop(page, None)
            if self.owner == page:
                self.owner = None
            self.cv.notify_all()

    def seen(self, page):
        with self.cv:
            self.pages[page] = time.time()
            self.pages = {k: t for k, t in self.pages.items() if time.time() - t < 600}

    def forward(self, msg):
        """passes one message to the page: ("reply", response) | ("nopage", None) | ("timeout", None)"""
        with self.cv:
            if not self.page_open():
                return ("stale" if self.stale_open() else "nopage"), None
            self.next += 1
            cid = self.next
            self.queue.append((cid, msg))
            self.replies[cid] = None
            self.cv.notify_all()
            until = time.time() + MCP_CALL_TIMEOUT
            while True:
                if self.replies.get(cid) is not None:
                    self.taken.pop(cid, None)
                    return "reply", self.replies.pop(cid)
                # a page that took the call and went away (closed, reloaded) without answering: back in the queue
                t = self.taken.get(cid)
                if t and not self.alive(t[0]):
                    del self.taken[cid]
                    self.queue.insert(0, (cid, t[1]))
                    self.cv.notify_all()
                queued = any(i == cid for i, _ in self.queue)
                if time.time() >= until or (queued and not self.page_open()):
                    self.queue = [x for x in self.queue if x[0] != cid]
                    self.taken.pop(cid, None)
                    self.replies.pop(cid, None)
                    return ("nopage" if queued else "timeout"), None
                self.cv.wait(min(1, max(0.05, until - time.time())))

    def poll(self, page, wait):
        with self.cv:
            self.polling += 1
            self.polling_pages[page] = self.polling_pages.get(page, 0) + 1
            self.pages[page] = time.time()
            until = time.time() + wait
            # only the owner takes calls; another page waits (and takes over when the owner goes away)
            mine = self.take_owner(page)
            while (not self.queue or not mine) and time.time() < until:
                self.cv.wait(min(1, until - time.time()))
                mine = self.take_owner(page)
            calls = []
            if mine:
                calls = [{"id": i, "msg": m} for i, m in self.queue]
                for i, m in self.queue:
                    self.taken[i] = (page, m)
                self.queue = []
            self.polling -= 1
            self.polling_pages[page] -= 1
            if not self.polling_pages[page]:
                del self.polling_pages[page]
            self.pages[page] = time.time()
            return calls

    def reply(self, cid, response):
        with self.cv:
            if cid not in self.replies:
                return False
            self.replies[cid] = response if response is not None else {}
            # answered: a copy put back in the queue (its page looked gone) must not run again
            self.queue = [x for x in self.queue if x[0] != cid]
            self.taken.pop(cid, None)
            self.cv.notify_all()
            return True

    def status(self, page=None):
        """page: the asking page; "here" says whether it carries out the calls (false: another Studio tab does)"""
        with self.cv:
            ago = lambda t: None if t is None else int((time.time() - t) * 1000)
            here = page is None or self.owner is None or self.owner == page or not self.alive(self.owner)
            return {"client": self.client, "calls": self.calls, "firstCallAgo": ago(self.first_call), "lastCallAgo": ago(self.last_call),
                    "page": self.page_open(), "here": here}

    def answer(self, msg):
        """one JSON-RPC message -> its response, or None for a notification"""
        if not isinstance(msg, dict) or "id" not in msg:
            return None
        mid, method = msg.get("id"), msg.get("method")
        if msg.get("jsonrpc") != "2.0" or not isinstance(method, str):
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32600, "message": "invalid request"}}
        try:
            with open(MCP_MANIFEST, encoding="utf-8") as fh:
                m = json.load(fh)
        except (OSError, ValueError):
            m = {}
        ok = lambda r: {"jsonrpc": "2.0", "id": mid, "result": r}
        err = lambda c, t: {"jsonrpc": "2.0", "id": mid, "error": {"code": c, "message": t}}
        if method == "initialize":
            versions = m.get("versions") or ["2025-06-18"]
            want = (msg.get("params") or {}).get("protocolVersion")
            return ok({"protocolVersion": want if want in versions else versions[0],
                       "capabilities": {"tools": {"listChanged": False}, "resources": {"listChanged": False}, "prompts": {"listChanged": False}},
                       "serverInfo": m.get("serverInfo") or {"name": "osv-studio", "version": "1.0.0"}, "instructions": m.get("instructions")})
        if method == "ping":
            return ok({})
        kind, r = self.forward(msg)
        if kind == "reply":
            return r
        if kind == "stale" and method == "tools/call":
            return ok({"content": [{"type": "text", "text": MCP_STALE}], "isError": True})
        if kind == "timeout":
            if method == "tools/call":
                return ok({"content": [{"type": "text", "text": "ERROR: the Studio did not answer in time (it may be waiting for the user in a dialog).\nFIX: ask the user to look at the Studio, then call the tool again."}], "isError": True})
            return err(-32603, "the Studio did not answer in time")
        if method == "tools/list":
            return ok({"tools": m.get("tools") or []})
        if method == "resources/list":
            return ok({"resources": m.get("resources") or []})
        if method == "resources/templates/list":
            return ok({"resourceTemplates": []})
        if method == "prompts/list":
            return ok({"prompts": m.get("prompts") or []})
        if method == "tools/call":
            return ok({"content": [{"type": "text", "text": MCP_NOT_OPEN}], "isError": True})
        if method in ("resources/read", "prompts/get"):
            return err(-32002, "open the OStim VN Studio first")
        return err(-32601, "method not found: " + method)

    def handle(self, msg):
        if isinstance(msg, dict):
            if msg.get("method") == "initialize":
                with self.cv:
                    self.client = (msg.get("params") or {}).get("clientInfo") or {"name": "an MCP client"}
            elif msg.get("method") == "tools/call":
                with self.cv:
                    now = time.time()
                    self.first_call = self.first_call or now
                    self.last_call, self.calls = now, self.calls + 1
        return self.answer(msg)


MCP = McpBridge()


def copy_pack(j):
    """POST /api/studio/copy { dir, to, name }: an editable copy of a pack (an example) as out/studio/<to>. name
    (optional) is the copy's display name in its pack.json, so it can't be mistaken for the original."""
    src = studio_dir(j.get("dir"))
    to = j.get("to") or ""
    if not src or not os.path.isdir(src):
        return {"error": "no such pack"}, 404
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,63}", to):
        return {"error": "to: lower-case letters, digits, . _ -"}, 400
    d = os.path.join(ROOT, "out", "studio", to)
    if os.path.exists(d):
        return {"error": "exists"}, 409
    os.makedirs(d)
    for f in sorted(os.listdir(src)):
        if f.lower().endswith(".json") and os.path.isfile(os.path.join(src, f)):
            shutil.copyfile(os.path.join(src, f), os.path.join(d, f))
    name = j.get("name")
    if isinstance(name, str) and name.strip():
        meta = {}
        if os.path.exists(os.path.join(d, "pack.json")):
            meta, _ = load_pack_file(os.path.join(d, "pack.json"))
            meta = meta or {}
        meta.setdefault("id", to)
        meta["name"] = name.strip()[:120]
        with open(os.path.join(d, "pack.json"), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
    return {"ok": True, "dir": "out/studio/" + to}, 200



class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        super().end_headers()

    def log_message(self, *a):
        pass

    def send_json(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_anim(self, method, rel, root):
        """read-only static files from an anim data folder; no '..', no backslashes"""
        parts = rel.split("/")
        ext = os.path.splitext(rel)[1].lower()
        if method != "GET" or "\\" in rel or ".." in parts or ext not in ANIM_TYPES:
            return self.send_json({"error": "not found"}, 404)
        path = os.path.normpath(os.path.join(root, *parts))
        if not path.startswith(root + os.sep) or not os.path.isfile(path):
            return self.send_json({"error": "not found"}, 404)
        with open(path, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ANIM_TYPES[ext])
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    def route(self, method):
        u = urllib.parse.urlparse(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        p = u.path
        if p == "/api/scenes" and method == "GET":
            return self.send_json(mock_scenes())
        if p == "/api/ostimnet" and method == "GET":
            return self.send_json(installed_ostimnet())
        if p == "/api/actor-types" and method == "GET":
            return self.send_json(actor_types())
        if p == "/api/studio/gamedata" and method == "GET":
            res, status = game_index(q)
            return self.send_json(res, status)
        if p == "/api/studio/plugins" and method == "GET":
            return self.send_json([{k: v for k, v in x.items() if k != "path"} for x in installed_plugins()])
        if p == "/api/studio/script" and method == "GET":
            f = script_file(q.get("name", ""))
            if not f:
                return self.send_json({"error": "no loose script of that name in the enabled mods"}, 404)
            with open(f, "rb") as fh:
                data = fh.read()
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return None
        if p == "/api/studio/plugin" and method == "GET":
            data, status, err = plugin_file(q.get("name", ""))
            if data is None:
                return self.send_json({"error": err}, status)
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return None
        if p == "/api/studio/packs" and method == "GET":
            return self.send_json(studio_packs())
        if p == "/api/studio/pack" and method == "GET":
            pk = studio_pack(q.get("dir", ""))
            return self.send_json(pk) if pk else self.send_json({"error": "no such pack"}, 404)
        if p == "/api/studio/save" and method == "POST":
            try:
                j = json.loads(self.body() or b"{}")
            except Exception:
                return self.send_json({"error": "bad json"}, 400)
            d, f = studio_dir(j.get("dir")), j.get("file")
            if not d or not os.path.isdir(d) or not isinstance(f, str) or not re.fullmatch(r"[A-Za-z0-9._ -]+\.json", f):
                return self.send_json({"error": "not a pack file"}, 400)
            if not isinstance(j.get("content"), dict):
                return self.send_json({"error": "content must be an object"}, 400)
            path = os.path.join(d, f)
            if os.path.exists(path):
                _, broken = load_pack_file(path)
                if broken:
                    return self.send_json({"error": "broken", "detail": f + " on disk does not load (" + broken + "): fix it in a text editor, then reload"}, 409)
                cur = file_stamp(path)
                if not j.get("force") and cur and j.get("base") != cur["hash"]:
                    return self.send_json({"error": "changed", "detail": f + " changed on disk since the Studio loaded it", "stamp": cur}, 409)
            elif j.get("base") and not j.get("force"):
                return self.send_json({"error": "changed", "detail": f + " was deleted on disk since the Studio loaded it", "stamp": None}, 409)
            with open(path, "w", encoding="utf-8", newline="\n") as fh:
                fh.write(json.dumps(j["content"], indent=2, ensure_ascii=False) + "\n")
            return self.send_json({"ok": True, "dir": j["dir"], "file": f, "stamp": file_stamp(path)})
        if p == "/api/studio/new" and method == "POST":
            try:
                j = json.loads(self.body() or b"{}")
            except Exception:
                return self.send_json({"error": "bad json"}, 400)
            name = j.get("dir") or ""
            if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,63}", name):
                return self.send_json({"error": "dir: lower-case letters, digits, . _ -"}, 400)
            d = os.path.join(ROOT, "out", "studio", name)
            if os.path.exists(d):
                return self.send_json({"error": "exists"}, 409)
            os.makedirs(d)
            with open(os.path.join(d, "pack.json"), "w", encoding="utf-8", newline="\n") as fh:
                meta = {"id": name, "name": (j.get("name") or name)[:120]}
                if j.get("author"):
                    meta["author"] = str(j["author"])[:120]
                meta["version"] = "1.0.0"
                fh.write(json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
            with open(os.path.join(d, "scripts.json"), "w", encoding="utf-8", newline="\n") as fh:
                fh.write("{}\n")
            return self.send_json({"ok": True, "dir": "out/studio/" + name})
        if p == "/api/studio/scene-ids" and method == "GET":
            ids = [i for i in q.get("ids", "").split(",") if i and len(i) <= 120][:200]
            return self.send_json(scene_ids(ids))
        if p == "/api/studio/export" and method == "POST":
            try:
                j = json.loads(self.body() or b"{}")
            except Exception:
                return self.send_json({"error": "bad json"}, 400)
            res, status = export_mod(j.get("dir"), j.get("name"))
            return self.send_json(res, status)
        if p == "/api/studio/mod-file" and method == "POST":
            try:
                j = json.loads(self.body() or b"{}")
            except Exception:
                return self.send_json({"error": "bad json"}, 400)
            res, status = mod_file(j if isinstance(j, dict) else {})
            return self.send_json(res, status)
        if p == "/api/studio/copy" and method == "POST":
            try:
                j = json.loads(self.body() or b"{}")
            except Exception:
                return self.send_json({"error": "bad json"}, 400)
            res, status = copy_pack(j if isinstance(j, dict) else {})
            return self.send_json(res, status)
        if p in ("/mcp", "/api/mcp/poll", "/api/mcp/reply", "/api/mcp/status", "/api/mcp/bye", "/api/mcp/code"):
            # only this machine's own clients and this server's pages: a web page elsewhere must not drive the tools
            host = (self.headers.get("Host") or "").lower()
            origin = self.headers.get("Origin")
            port_ = self.server.server_port
            local = (f"127.0.0.1:{port_}", f"localhost:{port_}")
            if host not in local or (origin and origin.lower() not in ("http://" + h for h in local)):
                return self.send_json({"error": "forbidden"}, 403)
        if p == "/mcp":
            if method != "POST":
                return self.send_json({"error": "POST only"}, 405)
            try:
                msg = json.loads(self.body() or b"null")
            except Exception as e:
                return self.send_json({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error: " + str(e)}}, 400)
            out = [r for r in (MCP.handle(x) for x in msg) if r is not None] if isinstance(msg, list) else MCP.handle(msg)
            if not out:
                self.send_response(202)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return True
            return self.send_json(out)
        if p == "/api/mcp/code" and method == "GET":
            return self.send_json({"code": mcp_code_version()})
        if p in ("/api/mcp/poll", "/api/mcp/status") and method == "GET" and q.get("page") and q.get("v", "") != mcp_code_version():
            # a page running older code (or code from before versions): no calls; it reloads
            MCP.stale_seen(q["page"][:64])
            return self.send_json({"calls": [], "reload": True, "code": mcp_code_version()})
        if p == "/api/mcp/poll" and method == "GET":
            return self.send_json({"calls": MCP.poll(q.get("page", "")[:64], 20), "status": MCP.status(q.get("page", "")[:64])})
        if p == "/api/mcp/reply" and method == "POST":
            try:
                j = json.loads(self.body() or b"{}")
            except Exception:
                return self.send_json({"error": "bad json"}, 400)
            ok_ = isinstance(j.get("id"), int) and MCP.reply(j["id"], j.get("response"))
            return self.send_json({"ok": bool(ok_)}, 200 if ok_ else 404)
        if p == "/api/mcp/status" and method == "GET":
            if q.get("page"):
                MCP.seen(q["page"][:64])   # the page's heartbeat, also while it works on a call
            return self.send_json(MCP.status(q["page"][:64] if q.get("page") else None))
        if p == "/api/mcp/bye" and method == "POST":   # the page is closing: another open page takes the calls at once
            MCP.bye(q.get("page", "")[:64])
            return self.send_json({"ok": True})
        if p == "/api/scripts":
            return self.send_json(all_scripts())
        if p == "/api/info":
            return self.send_json({"version": "mock", "api": 2, "port": self.server.server_port})
        if p == "/api/settings":   # the overlay's own settings (dll/src/Web.cpp, Settings.cpp PageSettings); kept in memory
            if method == "POST":
                try:
                    j = json.loads(self.body() or b"{}")
                except Exception:
                    return self.send_json({"error": "the body is not JSON"}, 400)
                if not isinstance(j, dict):
                    return self.send_json({"error": "an object is needed"}, 400)
                MOCK_SETTINGS.update({k: v for k, v in j.items() if k in MOCK_SETTINGS and k not in ("cursorKey", "cursorKeyName")})
                return self.send_json({"ok": True}, 202)
            return self.send_json(MOCK_SETTINGS)
        if p == "/api/characters":
            s = q.get("q", "").lower()
            out = [c for c in FIXTURE if (s in c["name"].lower()) if s or c["unique"]]
            return self.send_json(sorted(out, key=lambda c: (not c["unique"], c["name"]))[: int(q.get("limit", 300))])
        if p == "/api/nearby":
            return self.send_json([PLAYER] + [dict(c, distance=300 + 150 * i) for i, c in enumerate(c for c in FIXTURE if c["id"] in NEARBY)])
        if p == "/api/apply" and method == "POST":
            return self.send_json({"ok": True})   # the real DLL tells the overlay to reload portraits
        if p == "/api/packs" and method == "GET":
            out = []
            stories = portrait_stories()
            for pid, m, d, files in packs():
                ids = set((m.get("characters") or {}).keys())
                if d:
                    for a in os.listdir(d):
                        if a == "player" and os.path.isdir(os.path.join(d, a)):
                            ids.add("player")
                        elif os.path.splitext(a)[1].lower() in (".esm", ".esp", ".esl") and os.path.isdir(os.path.join(d, a)):
                            ids.update(a + "|" + b for b in os.listdir(os.path.join(d, a)))
                out.append(dict(info(pid, m, stories), characters=sorted(ids)))
            return self.send_json(out)
        if p == "/api/packs" and method == "POST":
            name = (json.loads(self.body() or b"{}").get("name") or "My portraits")[:80]
            base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:48] or "my-portraits"
            pid, n = base, 2
            while os.path.exists(os.path.join(PORTRAITS, pid)) or pid in MOCK_PACKS:
                pid, n = base + "-" + str(n), n + 1
            os.makedirs(os.path.join(PORTRAITS, pid), exist_ok=True)
            with open(os.path.join(PORTRAITS, pid, "pack.json"), "w", encoding="utf-8") as f:
                json.dump({"name": name, "editable": True, "facing": "left"}, f, indent=2)
            return self.send_json({"id": pid})
        if p == "/api/portraits":
            cid = q.get("id", "")
            out = []
            stories = portrait_stories()
            for pid, m, d, files in packs():
                folder_ = char_folder(m, cid)
                if not folder_:
                    continue
                imgs = images_of(pid, m, d, files, folder_)
                if not imgs:
                    continue
                i_ = info(pid, m, stories)
                c = (m.get("characters") or {}).get(cid) or {}
                portrait = {"pack": pid, "name": i_["name"], "editable": i_["editable"], "facing": c.get("facing", i_["facing"]),
                            "scale": c.get("scale", i_["scale"]), "priority": i_["priority"], "images": imgs}
                for key in ("role", "story"):
                    if key in i_:
                        portrait[key] = i_[key]
                if c.get("sex") in ("F", "M"):
                    portrait["sex"] = c["sex"]
                out.append(portrait)
            return self.send_json(out)
        if p == "/api/portrait-settings" and method == "GET":
            s = read_settings()
            if q.get("playing") == "1":
                s["playingStory"] = None
            return self.send_json(s)
        if p == "/api/portrait-settings" and method == "POST":
            cid = q.get("id", "")
            if not rel_of(cid):
                return self.send_json({"error": "bad character id"}, 400)
            all_ = read_settings()
            s_ = json.loads(self.body() or b"{}")
            clean = {}
            if s_.get("hidden"):
                clean["hidden"] = True
            if "facing" in s_:
                clean["facing"] = "right" if s_["facing"] == "right" else "left"
            if "scale" in s_:
                clean["scale"] = max(0.3, min(2.0, float(s_["scale"])))
            if s_.get("pack") and SAFE.fullmatch(s_["pack"]):
                clean["pack"] = s_["pack"]
            if clean:
                all_["characters"][cid] = clean
            else:
                all_["characters"].pop(cid, None)
            write_settings(all_)
            return self.send_json({"ok": True})
        if p == "/api/pack-settings" and method == "POST":
            all_ = read_settings()
            s_ = json.loads(self.body() or b"{}")
            for k in ("packOrder", "disabled"):
                if k in s_:
                    all_[k] = [v for v in s_[k] if isinstance(v, str) and SAFE.fullmatch(v)]
            write_settings(all_)
            return self.send_json({"ok": True})
        if p == "/api/portrait" and method in ("PUT", "DELETE"):
            emo = q.get("emotion", "")
            d, err = writable(q.get("pack", ""), q.get("id", ""))
            if err or not re.fullmatch(r"[a-z0-9_-]{1,32}", emo):
                return self.send_json({"error": err or "bad emotion"}, 400)
            for ext in (".png", ".webp"):
                if os.path.exists(os.path.join(d, emo + ext)):
                    os.remove(os.path.join(d, emo + ext))
            if method == "DELETE":
                return self.send_json({"ok": True})
            data = self.body()
            ext = ".png" if data[:8] == b"\x89PNG\r\n\x1a\n" else ".webp" if data[:4] == b"RIFF" and data[8:12] == b"WEBP" else None
            if not ext:
                return self.send_json({"error": "the image must be a PNG or WebP"}, 400)
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, emo + ext), "wb") as f:
                f.write(data)
            return self.send_json({"ok": True})
        for prefix, root in ANIM_ROUTES:
            if p.startswith(prefix):
                return self.send_anim(method, urllib.parse.unquote(p[len(prefix):]), root)
        if p.startswith("/portraits/"):
            rel = urllib.parse.unquote(p[len("/portraits/"):])
            pid, _, inner = rel.partition("/")
            path = None
            if pid in MOCK_PACKS and inner in MOCK_PACKS[pid]["files"]:
                path = os.path.join(ROOT, MOCK_PACKS[pid]["files"][inner])
            else:
                for root in PACK_ROOTS:
                    cand = os.path.normpath(os.path.join(root, rel))
                    if cand.startswith(os.path.normpath(root)) and os.path.isfile(cand):
                        path = cand
                        break
            if path and os.path.isfile(path):
                with open(path, "rb") as f:
                    data = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "image/png" if path.endswith(".png") else "image/webp")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            return self.send_json({"error": "not found"}, 404)
        return None

    def do_GET(self):
        if self.route("GET") is None:
            super().do_GET()

    def do_POST(self):
        if self.route("POST") is None:
            self.send_json({"error": "not found"}, 404)

    def do_PUT(self):
        if self.route("PUT") is None:
            self.send_json({"error": "not found"}, 404)

    def do_DELETE(self):
        if self.route("DELETE") is None:
            self.send_json({"error": "not found"}, 404)

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8777
handler = functools.partial(Handler, directory=VIEW)
print(f"UI harness: http://127.0.0.1:{port}/dev/harness.html   Characters page: http://127.0.0.1:{port}/characters.html", flush=True)
print("Scene previews (/anim/): " + ANIM_DIR, flush=True)


class Server(http.server.ThreadingHTTPServer):
    # the Studio loads ~50 scripts at once; the default backlog (5) drops some on Windows, and the page then fails
    request_queue_size = 128
    daemon_threads = True


Server(("127.0.0.1", port), handler).serve_forever()
