# OStim VN: distribution plan (draft)

Status: draft, 2026-12-03. Nothing here has been published. `<author>` stands for the publishing name the user picks.

Companion drafts in this folder: `nexus-page.md` (mod page),
`licensing.md` (per-component licences and notices).

## 0. Summary

| Item | Recommendation |
|---|---|
| Player download | Nexus Mods (Skyrim SE), one page "OStim VN", **adult flag on**, category User Interface, plain archive (no FOMOD), the MCM in the main file |
| Licence | **GPL-3.0-or-later** for the DLL and the repo (forced by CommonLibSSE-NG, see `licensing.md`), with a GPL section 7 additional permission so story packs and Papyrus that only *use* the API can use any licence. Examples and schemas CC0-1.0 |
| Source | Public GitHub repo with fresh history; each Nexus release links the exact tag (GPL corresponding source) |
| Dev tools | "OStim VN Studio" zip on GitHub Releases (and as a Misc file on the Nexus page): Studio + checker + osv-anim.exe + embeddable Python, no install. Never ships animation data |
| Story packs | Writers publish their own Nexus pages that require OStim VN; packs declare the API version they need (new `api` field, section 6) |
| Versioning | SemVer for the mod; a separate integer **API version** for packs and Papyrus; first public release `0.9.0` (beta) |

## 1. Where to publish

### Nexus Mods (recommended primary)

Findings (sources at the end):
- OStim Standalone (mod 98163) is flagged **ADULT** on Nexus, Animation category, manager-only downloads, and its
  only listed requirement is an off-site install guide. Every OStim add-on checked is also flagged adult: OStim Prism
  (174750, *User Interface*), OStimNet (169603, *Immersion*), Cinematic OStim Camera (198336, *Gameplay*).
- Magelight UI (193303) is **not** adult-flagged (Modders Resources) and states it is MIT open source.
- Nexus file submission guidelines: files and descriptions must be tagged to match their content; images with nudity
  only on adult-tagged pages and never in the general image share; requirements must be disclosed; files must be
  properly categorised; executables that connect to the internet are not allowed unless crucial.
- **AI disclosure is mandatory** (Nexus policy announced 2026-11-03; detailed statements enforced from
  2027-01-02): tags *AI-Generated Content* (AI produced most of the code/UI/text), *AI Assisted* (human-led, needs a
  public explanation of how AI was used) and *AI Media*. Undisclosed use can be moderated. OStim VN's code, UI and
  docs were written by an AI agent, so the page needs **AI-Generated Content** plus a short statement.

What OStim VN's page needs:
- **Adult content flag: on.** The mod has no explicit art or text of its own, but its sole purpose is a UI for an
  adult animation framework and every requirement in that chain is adult-flagged. Expect moderators to lock the flag
  if it is missing. Use the *Sexualised* content tag (framework context) and not *Pornographic* unless screenshots or
  bundled text change.
- **Category:** User Interface (same as OStim Prism).
- **Requirements tab** (Nexus mods with ids): SKSE64 (off-site), Address Library for SKSE Plugins (32444), OStim
  Standalone (98163) 7.4a+, Magelight UI (193303) 1.9.2+, Cinematic OStim Camera (198336) "strongly recommended:
  the layout is built for its bars", SkyUI and MCM Helper (the MCM ships in the main file). Optional: OStim Prism (174750; hides
  while the overlay shows, needs a one-line ini change, section 3.5).
- **Files:** MAIN `OStim VN` (core + MCM); MISCELLANEOUS `OStim VN Studio (for story writers)`;
  old versions moved to OLD VERSIONS, never deleted (Wabbajack, section 3.4).
- **Permissions panel:** source GPL-3.0-or-later on GitHub; others may modify, fork, port and re-upload under the GPL
  with credit; assets (placeholder silhouettes, examples) CC0; no paywalls on derived files (Donation Points fine).
  Tick Nexus's "open source" / fork-allowed and the new AI permission fields to match.

### LoversLab (secondary, optional)

LoversLab is the other common home for adult Skyrim frameworks and add-ons (downloads need a free account, files go
in the Skyrim SE downloads section with an adult rating by default). Its pages could not be read for this draft (no
login), so rules there are **unverified**. Recommendation: Nexus only at first; if mirrored to LoversLab later, use
the same archives (same names and hashes) and link the Nexus page and GitHub as the canonical source and bug tracker.
OStim Standalone and its main UI add-ons publish on Nexus, so players of this audience already look there.

## 2. Licensing (details in `licensing.md`)

- **CommonLibSSE-NG is GPL-3.0-or-later now** (with a Modding Exception and a Linking Exception for SKSE/Windows),
  not MIT: the alandtse `ng` branch changed licence; its README says a plugin that statically links it "must itself
  be licensed under the GPL-3.0-or-later (or a GPL-compatible license)". The local checkout in `tools/bt-build`
  (commit of 2026-11-29) carries that licence. So **OStimVN.dll must be GPL-3.0-or-later**, and each binary release
  needs its corresponding source (a GitHub tag link on the Nexus page satisfies GPL-3 section 6(d)).
- That also settles the OStim NG question: `dll/include/OStimVN_OStimAPI.h` and the Papyrus stubs are derived from
  GPL-3 OStim NG source, which is fine inside a GPL-3 project.
- Magelight UI (header and host) is MIT; the vcpkg libraries are MIT / BSD (notices required in the binary download).
- osv-anim is GPL-3.0-or-later (mudcrab code, GPL-3.0-or-later): ship its source with its binary.
- three.js is loaded from a CDN today; vendor three.js r160 (MIT) into the Studio zip with its licence.
- The `.claude/skills` (Apache-2.0, MIT) are agent tooling: keep them out of the mod; on GitHub either keep them with
  their LICENSE files intact or leave `.claude/` out of the public repo (recommended, with `CLAUDE.md`).
- **Recommended additional permission** (GPL-3 section 7), added to the repo's LICENSE preamble and `docs/api.md`:
  script packs, portrait packs, Papyrus scripts and plugins that only call OStim VN's documented API (script pack
  JSON, `OStimVN.psc` functions, ModEvents, the local web API) are not derivative works and may use any licence.
  Story writers then never have to ask.

## 3. Packaging

### 3.1 Mod folder layout (what `tools/stage.ps1` builds today)

```
SKSE/Plugins/OStimVN.dll, OStimVN.pdb, OStimVN.ini
Magelight/OStimVN/views/OStimVN/          index.html, characters.html, css/, js/, data/, assets/, build.json
OStimVN/portraits/ostimvn-placeholders/   built-in silhouettes
OStimVN/scripts/ostimvn/                  osvdev-basic.json (a trigger:"test" dev script)
Scripts/OStimVN.pex                       Papyrus API
Scripts/Source/OStimVN.psc                (note: the MCM source goes to Source/Scripts; pick one, see 3.3)
OStimVN.esp                               MCM quest (ESL)
MCM/Config/OStimVN/config.json, settings.ini
Scripts/OStimVN_MCM.pex, Source/Scripts/OStimVN_MCM.psc
```

Release layout: one player archive built from the stage (plus the Studio zip).

- **Main `OStimVN-<ver>.7z`:** `SKSE/`, `Magelight/`, `OStimVN/`, `Scripts/OStimVN.pex`,
  `Source/Scripts/OStimVN.psc`, the MCM (`OStimVN.esp` ESL, `MCM/`, `Scripts/OStimVN_MCM.pex`,
  `Source/Scripts/OStimVN_MCM.psc`), plus `OStimVN/docs/` (README.txt with links, LICENSE, THIRD-PARTY-NOTICES.txt).
  The MCM is not optional (user decision 2026-12-03): SkyUI and MCM Helper are hard requirements.

### 3.2 FOMOD: not needed (decision D3)

- One DLL serves SE, AE and VR (CommonLibSSE-NG with all three runtimes on): no runtime choice to make.
- The MCM is part of the main file, so there is nothing to choose.

### 3.3 Dev files and leaks in the player download (found in `stage.ps1` and the tree)

| Finding | Severity | Fix before release |
|---|---|---|
| `OStimVN/scripts/ostimvn/osvdev-basic.json` is the only built-in pack and it is a dev test (`trigger: "test"`). Harmless (never offered) but it is dev content in the player build | low | Keep (OSVTest needs it) or move it with OSVTest behind a dev flag (decision D4) |
| `view/js/test.js` is loaded by `index.html` in the player page | low | Fine if OSVTest stays; else drop it in stage |
| `OSVTest` / `OSVCall` console commands are compiled into the release DLL; `OSVTest` takes over the vanilla `TestSeenData` command | medium | Keep `OSVCall` (documented for modders); gate `OSVTest` behind `[Dev] Commands = 1` in the ini (decision D4) |
| `OStimVN.pdb` ships, and the DLL's debug directory names the build folder path | low | Keep the PDB (crash loggers use it) but link with `/PDBALTPATH:%_PDB%`; CI builds make the path neutral anyway |
| `CMakeLists.txt` sets the SKSE plugin `AUTHOR "Claude (<workspace>)"`; `install.ps1` writes a meta.ini comment with a local path and "(Claude)" mod name | low | Set `AUTHOR "<author>"`; the release does not use install.ps1 |
| Papyrus source folders are inconsistent: `Scripts/Source/OStimVN.psc` vs `Source/Scripts/OStimVN_MCM.psc` | low | Use `Source/Scripts/` (SE convention) for both |
| `build.json` records `git <sha>+dirty` | ok | Release builds come from a clean tag, so it reads the tag's sha |
| `view/dev/` (Studio, harness, anim preview) | ok | Already removed by stage.ps1 |
| `tools/`, `out/` (1.2 GB of scene previews), `tests/`, `examples/`, `stage/` | ok | Not staged. Never ship `out/` anywhere (other mods' animation data) |
| OStim Prism integration: `tools/prism-override.ps1` copies OStim Prism's own ini into a new mod | **blocker for shipping it** | Do not ship a copy of OStim Prism's ini (another author's file). Document the one-line change (`OStimVNMenu` in `[UIBehaviour] TrackedMenus`) on the page, and ask the Prism author to add it to their default list |

Repo-only leaks (matter for GitHub, not the mod):
- `tools/osv-anim/src/animation/{classes,mod,packfile,spline}.rs` line 1 names a local folder under a Windows user
  profile (the account name). Replace with the public mudcrab URL and commit (`github.com/Mudcrab-Team/mudcrab`,
  commit `9464e9f…`).
- `CLAUDE.md`, `docs/resources.md`, `docs/modding.md`, `README.md`, `tools/*.ps1|py|js` hard-code
  `<MO2 instance>` / workspace paths, the modlist name, profile name and save names. Fine for the private workspace; the public
  repo needs defaults that are parameters or environment variables (they mostly already are: `OSTIM_SCENES`,
  `MO2_MODS`, `MO2_MODLIST`, `OSV_ANIM`, `-Mods`, `-Modlist`) and docs without them.
- Git history: 29 commits under the local git user name, with workspace details in messages. Publish a **fresh
  history** (one initial commit) under a pseudonymous identity with a GitHub noreply email (decision D5).

### 3.4 Versioning, changelog, Wabbajack

- **Mod version:** SemVer, one source of truth: `project(OStimVN VERSION x.y.z)` in `dll/CMakeLists.txt`. stage.ps1
  should copy it into `vcpkg.json`, `build.json`, the MCM `config.json` and the archive name (today vcpkg.json and
  the CMake version are kept by hand; meta.ini says 0.1.0).
- **API version:** an integer that grows only when the script format, the Papyrus API or ModEvents gain something
  packs depend on (section 6). Never reuse or decrease it.
- **Changelog:** `CHANGELOG.md` (Keep a Changelog style: Added / Changed / Fixed / API), copied into each Nexus file's
  changelog. Story-writer-facing changes go under "API" with the API version.
- **Wabbajack-friendly rules:**
  - Archive names: `OStimVN-<x.y.z>.7z`, `OStimVN-Studio-<x.y.z>.zip`: no dates, no
    "final", no spaces, never re-used for different bytes.
  - Never replace a file's archive in place; upload a new file and move the old one to OLD VERSIONS. Don't delete
    old files (lists pin them by file id and hash).
  - The mod never writes into its own folder or other mods' folders at runtime: portraits and settings go to MO2's
    overwrite (already true: player uploads `OStimVN/portraits/user/`, MCM settings `MCM/Settings/`).
  - No in-place patches of other mods (the Prism ini stays a documented manual step or a Prism-side change).
  - Plain archives (no FOMOD) install identically everywhere.

### 3.5 OStim Prism

OStim VN hides Prism through Prism's own `TrackedMenus` setting. Best fix: ask the Prism author to include
`OStimVNMenu` by default (one word in their ini). Until then, the page explains the edit.

## 4. The dev tools (Studio, preview, checker)

Recommended: **one "OStim VN Studio" zip**, on GitHub Releases and as a Nexus MISCELLANEOUS file:

```
OStimVN-Studio-<ver>/
  Start Studio.cmd           starts the server, opens http://127.0.0.1:8777/dev/studio/
  Make scene previews.cmd    runs osv-anim against the user's own MO2 instance (asks for the paths once)
  python/                    the official Windows embeddable Python (PSF licence), stdlib only is enough for ui-serve.py
  app/view/ ...              the page, view/dev (Studio, anim preview), vendored three.js r160 + LICENSE
  app/tools/                 ui-serve.py, check-scripts.js, script-text.js, osv-anim.exe (+ its GPL source zip)
  app/docs/                  modding.md, api.md, schema.md, script-text.md, packs.md, schemas
  app/examples/              the six example mods
  LICENSE, THIRD-PARTY-NOTICES.txt, README.txt
```

- **Why embeddable Python, not PyInstaller:** no installer, no packed exe (packed Python exes trip antivirus
  heuristics and Nexus scans), and `ui-serve.py` uses only the standard library. Node.js stays optional: the Studio's
  checker (`check-core.js`) runs in the page; the CLI checker is for people who have Node.
- **Later (v2):** serve the Studio from OStimVN.dll's own web server (Web.cpp already serves `/api/scenes`), so
  writers with the game running need no Python at all. Saving packs would then write to MO2's overwrite folder.
- **No network:** vendor three.js so the Studio never reaches a CDN; ui-serve.py binds 127.0.0.1 only.
- **Scene preview:** `osv-anim` reads the user's own installed scene and `.hkx` files and the user's own skeleton,
  and writes `out/anim-all` on their machine. **Never ship any decoded clips, the 1.2 GB `out/anim-all`, extracted
  skeletons or scene lists of other mods.** `anim-export.ps1` must take the MO2 instance, profile and skeleton as
  parameters (it has defaults pointing at this workspace) and the Studio zip asks for them on first run. The
  fixture (`tools/anim-fixture.py`) is synthetic and can ship.
- **Test scene lists** (`tools/osv-anim/test-scenes.txt`, `docs/resources.md` scene ids) are scene ids only, no data;
  fine in the repo.
- **Docs entry points:** `README.txt` in the zip → "Start here: docs/modding.md"; the Studio's top bar links Help →
  modding.md and api.md. The examples are importable packs: the Studio's pack picker lists `examples/*`.

## 5. GitHub

### Repo layout (public)

```
dll/            src/, include/, papyrus/ (+ stubs), data/OStimVN.ini, CMakeLists.txt, CMakePresets.json, vcpkg.json
extern/         CommonLibVR (git submodule, ng branch, pinned commit), magelight/ (MagelightUI_API.h + its MIT LICENSE)
view/           the page; view/dev/ the Studio and preview
mcm/            esp, MCM config, MCM script source + .pex
scripts/, packs/, examples/, tests/packs/
tools/          stage.ps1, release.ps1 (new: builds the archives), ui-serve.py, check-scripts.js, script-text.js,
                anim-export.ps1, anim-fixture.py, make-placeholders.ps1, osv-anim/
docs/           player-guide, modding, api, schema, packs, script-text, studio-plan, versions, resources (sanitised)
.github/        workflows/, ISSUE_TEMPLATE/, PULL_REQUEST_TEMPLATE.md
LICENSE (GPL-3.0 text + section 7 permission), THIRD-PARTY-NOTICES.md, CHANGELOG.md, CONTRIBUTING.md, README.md
```

Exclude (`.gitignore` already has the first five): `out/`, `stage/`, `*.log`, `.vs/`, `tools/osv-anim/target/`,
plus `.claude/`, `CLAUDE.md`, `docs/reviews/`, `docs/ux/` (internal review notes; publish later if wanted),
`*.7z`, `*.zip`, `/release/`. There are no keys in the tree today; add a secret-scan step to CI anyway.

### CI (GitHub Actions)

- `build.yml` on `windows-2022`: checkout with submodules → `lukka/run-vcpkg` (manifest mode, `builtin-baseline`
  already pinned in `dll/vcpkg.json`, triplet `x64-windows-static-md`, binary cache) → CMake preset with Ninja +
  MSVC → upload `OStimVN.dll` + `.pdb`.
- `check.yml`: `node tools/check-scripts.js scripts examples tests/packs` (needs the default scene path made
  optional: without `OSTIM_SCENES` the scene checks are skipped), JSON schema validation of packs, `cargo build
  --release` for osv-anim.
- Run `release.yml` by hand to build the three archives with `tools/release.ps1` and attach them to a draft GitHub release.
  The same run can publish new Nexus file versions after the draft succeeds. See [Nexus release setup](nexus-release.md).
- **Local-only today** (must change for CI): `OSV_BUILD_DIR` default and `build.cmd`'s VS BuildTools path and
  `tools\bt-build` (shared with another project); CommonLib as an `add_subdirectory` of a local checkout; the
  Magelight header outside the repo; Papyrus compiled with houseCARL (needs the game's base script sources, which are
  Bethesda's and can't go to CI). Plan: CMakePresets with `OSV_BUILD_DIR` → `extern/`; commit the two compiled
  `.pex` files (`mcm/Scripts/OStimVN_MCM.pex` is already committed; add `dll/papyrus/OStimVN.pex`) and have CI check
  they are newer than their `.psc`.

### Issues and contributions

- Issue templates: **Bug** (OStim VN version, game runtime SE/AE/VR + version, OStim / Magelight versions, the
  relevant lines of `OStimVN.log`, steps), **Story pack / API request**, **Portrait pack question**. A note in the bug
  template: attach logs, not save files.
- `CONTRIBUTING.md`: code under GPL-3.0-or-later (inbound = outbound, DCO sign-off); story packs are *not* accepted
  into the main repo (publish them yourself, section 6) except small examples; run `node tools/check-scripts.js`
  and the UI shots for UI changes; the AI-use disclosure for PRs.

## 6. Story-pack distribution

- Writers ship a normal mod (own Nexus page, requirement: OStim VN) with the layout of `docs/api.md` section 1:
  `OStimVN/scripts/<pack-id>/pack.json + *.json`, optionally `OStimVN/portraits/<pack-id>/`, their own `.esp` and
  `.pex`. Folder names are prefixed with the mod so packs never overwrite each other.
- **Never ship `Scripts/OStimVN.pex` or `OStimVN.psc` in a story mod** (it would overwrite the API). Add this to
  `docs/api.md` and to the checker (warn when a pack's mod folder contains them).
- Adult flag on the writer's page follows *their* content; OStim VN's page can't decide that for them.

**What the API should add before 1.0 (recommended, small):**
1. `pack.json` field `"api": <int>`: the lowest OStim VN API version the pack needs. The DLL skips a pack that needs
   a newer API, logs `scripts: pack 'x' needs API 3, this OStim VN has API 2`, and the MCM Stories page counts it as
   "needs a newer OStim VN". Missing field = API 1.
2. Papyrus `int Function GetApiVersion() global native`, `/api/info` returns `"api"`, and `OStimVN.log` prints it at
   load. `GetVersion()` stays (string, the mod version).
3. A per-file `"format": 1` is optional; the pack-level `api` is enough if the script schema only grows.
4. Rule for OStim VN itself: within one API version, only additions (new optional fields, new functions,
   new ModEvents). Removing or renaming anything bumps the API version and keeps the old behaviour for packs that
   declare the old one where possible.
5. Writers state on their page: "Requires OStim VN x.y+ (API n)".

## 7. Open decisions for the user

| # | Decision | Recommended |
|---|---|---|
| D1 | Publishing name and accounts (Nexus, GitHub) | Decided: JognSkyrim43 for both; no real name anywhere |
| D2 | Studio: GitHub only, or also on Nexus | Decided: both, a GitHub Release + a MISCELLANEOUS file on the main page |
| D3 | FOMOD or plain archives | Decided: plain archive, MCM in the main file (not optional) |
| D4 | Dev commands in the player DLL | Decided: keep `OSVCall`; `OSVTest` (and its test pack) behind `[Dev] Commands = 1` (to implement) |
| D5 | Public git history | Decided: fresh history (a one-time scrubbed export; since then all work goes straight to this repo through PRs) |
| D6 | First version number | Decided: `0.9.0` public beta; `1.0.0` when the API (section 6) is frozen |
| D7 | Unfinished examples (their plugin never built) | Decided: kept in the repo with a `TODO.md`; `tools/release.ps1` leaves them out |

## 8. Risks

- **Licence:** the DLL is GPL-3. Every binary release must point to its exact source. Forgetting the tag link is a
  licence breach of CommonLibSSE-NG and osv-anim.
- **AI disclosure:** Nexus moderates undisclosed AI use; the page must carry the AI-Generated Content tag and a
  statement. Some players filter AI mods out. Copyright in largely AI-written code is unsettled in several
  jurisdictions; GPL obligations from CommonLib and OStim still apply regardless.
- **Adult flag:** a missing flag gets the page hidden or locked. With the flag on, the page is hidden from players
  who don't opt in to adult content (and age-verified in the UK/EU).
- **Dependency churn:** OStim Standalone and Magelight release often (Magelight 0.30 → 1.10 in two months). The
  OStim mod API vtable order (`OStimVN_OStimAPI.h`) is an ABI: an OStim update that reorders it would crash; keep a
  "tested with" line per release and check OStim's ModAPI headers on each OStim update.
- **Cinematic OStim Camera** is a young mod (v3.0); if it changes its bars the layout needs work.
- **Port 8790** (Characters page) may collide with other local tools; it is configurable and 127.0.0.1-only.
- **Prism coupling** depends on another author's ini.
- **Preview data:** the decoded clip files stay out of downloads (other authors' animations; users decode their own packs). Screenshots, stick-figure stills and videos made from them are fine, with the packs named.

## 9. Checklist

Before the first release
- [x] D1–D7 decided
- [x] `AUTHOR "JognSkyrim43"` in CMakeLists; version in `VERSION` only (0.9.0)
- [x] Papyrus sources both under `Source/Scripts/`
- [x] D4 implemented: `[Dev] Commands = 1` (shipped ini: 0; dev stage: 1)
- [x] `/PDBALTPATH:%_PDB%` link option
- [x] API version 1: `pack.json` `api`, `GetApiVersion()`, `/api/info` `api`, log line, docs/api.md section 1
- [x] GPL section 7 permission text in LICENSE and docs/api.md (section 10)
- [x] `THIRD-PARTY-NOTICES.txt` assembled (licensing.md section 3) and staged into `OStimVN/docs/`
- [x] `tools/release.ps1`: main + Jenassa example + Studio zip, stable names (`.zip` until 7-Zip is installed)
- [ ] Studio zip: embeddable Python (release.yml downloads it), osv-anim.exe + source, parameterised anim-export: done.
      Vendored three.js: not done (the importmaps in `view/dev/anim.html` and `view/dev/studio/index.html` point at
      the CDN, so `-ThreeDir` alone does not change what loads)
- [ ] Prism: page and player-guide instructions written; message to the Prism author not drafted yet
- [ ] Public repo prepared: fresh history, sanitised docs, `.claude/` + `CLAUDE.md` + reviews excluded, osv-anim
      header comments pointing at the public mudcrab URL, CI green
- [ ] Screenshots (2560×1440 and 1920×1080 shots from `tools/ui-shot.ps1`, plus in-game shots)
- [ ] Nexus page from `nexus-page.md`, adult flag, Sexualised + AI-Generated Content tags, requirements, permissions
- [ ] Fresh-profile install test: main only; main + MCM; with and without COC; SE 1.5.97, AE 1.6.x/1.7.x; VR if available

Each release
- [ ] CHANGELOG entry (with API section), version bumped, tag `vX.Y.Z`
- [ ] CI release artifacts match the uploaded archives (hash)
- [ ] New Nexus files uploaded; previous ones moved to OLD VERSIONS (never deleted)
- [ ] "Tested with" line updated (OStim, Magelight, COC versions)
- [ ] Source link on the page points at the new tag

## Sources

- OStim Standalone, Nexus 98163 (adult flag, category, requirements, files): https://www.nexusmods.com/skyrimspecialedition/mods/98163
- OStim Prism, Nexus 174750: https://www.nexusmods.com/skyrimspecialedition/mods/174750
- OStimNet, Nexus 169603: https://www.nexusmods.com/skyrimspecialedition/mods/169603
- Cinematic OStim Camera, Nexus 198336: https://www.nexusmods.com/skyrimspecialedition/mods/198336
- Magelight UI, Nexus 193303 ("Open source, MIT"): https://www.nexusmods.com/skyrimspecialedition/mods/193303
  (Nexus pages read through houseCARL's keyless Nexus lookup; direct fetch returned 403)
- Nexus File Submission Guidelines: https://help.nexusmods.com/article/28-file-submission-guidelines
- Nexus adult content tags announcement ("The Law and Adult Content"): https://www.nexusmods.com/news/15319
- Nexus AI disclosure policy, Nov 2026 (reporting): https://pcgamer.com/games/nexus-mods-takes-the-valve-approach-to-ai-generated-content-no-outright-bans-but-mandatory-disclosures ,
  https://www.gamingonlinux.com/2026/11/nexus-mods-gets-stricter-on-ai-for-mods-but-no-outright-ban/ ,
  https://www.shacknews.com/article/150216/nexus-mods-gen-ai-tagging-moderation
- CommonLibSSE-NG licence (GPL-3.0-or-later with exceptions): https://github.com/alandtse/CommonLibVR/blob/ng/README.md
- mudcrab (GPL-3.0-or-later): https://github.com/Mudcrab-Team/mudcrab
- OStim NG source (GPL-3, `LICENSE` in the repo): https://github.com/VersuchDrei/OStimNG
- FOMOD format: https://fomod-docs.readthedocs.io/en/latest/tutorial.html
