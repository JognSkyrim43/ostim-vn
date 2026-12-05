# Contributing to OStim VN

- **Licence:** code is GPL-3.0-or-later (inbound = outbound). Sign off your commits (`git commit -s`, Developer
  Certificate of Origin).
- **Story packs** are not taken into this repo: publish them as your own mod that requires OStim VN (`docs/api.md`).
  Small examples for `examples/` are welcome.
- **Before a pull request:**
  - `node tools/check-scripts.js` (script packs), `node tools/studio-mcp/test.js`, `node tools/test-seating.js`,
    `node tools/test-director.js`, `node tools/test-starts.js`, `node tools/test-studio-safety.js`; for quest or
    example changes also `node tools/test-quests.js` and `node tools/test-examples.js`;
  - for UI changes, `tools\ui-shot.ps1` at 2560×1440 and 1920×1080, and a new scenario in `view/dev/scenarios.js`;
  - CI runs only with a release or by hand, not on pull requests, so run these yourself.
  - `node tools/privacy-check.js` (tracked files and your unpushed commits): no personal names, e-mail addresses,
    home folders or machine paths in the change. Put your own paths in `local.config.json` (git-ignored), never in
    code or docs;
  - recompiled `.pex` files go through `node tools/pex-scrub.js` before they are committed.
- **Logs** in issues and PRs: attach `OStimVN.log`, not save files.
- **AI use:** say in the PR whether and how AI tools wrote the change. Most of this project was written by an AI agent
  (`AGENTS.md` has the working notes).
- Setup and builds: `docs/development.md`.
