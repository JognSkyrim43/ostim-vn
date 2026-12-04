//! Where things live. Two modes:
//! - dev: the exe (or `--repo`) is inside an OStim VN checkout. Packs are the repo's (scripts/, examples/, tests/packs/,
//!   out/studio/), exports go to out/studio-mods/, state to out/studio-app/: the same roots as tools/ui-serve.py.
//! - portable: the exe alone (in an MO2 mod's Tools folder, or any folder). The embedded files are unpacked into the
//!   state folder, `%LOCALAPPDATA%\OStimVN Studio` (never next to the exe: run from MO2, writes under Data would land in
//!   MO2's overwrite folder). The bundled packs are read-only; the writer's own packs are in `<state>/packs`, exports in
//!   `Documents\OStim VN Studio\mods`.

use std::path::{Path, PathBuf};

#[derive(Clone, Debug)]
pub struct PackRoot {
    /// The first part(s) of a pack `dir` as the client sees it (`scripts`, `examples`, `my-packs`).
    pub prefix: String,
    pub abs: PathBuf,
    pub editable: bool,
    /// `examples/<mod>/OStimVN/scripts/<pack>` instead of `<prefix>/<pack>`.
    pub examples: bool,
}

#[derive(Clone, Debug)]
pub struct Layout {
    pub dev: bool,
    /// The repo, or the unpacked bundle.
    pub root: PathBuf,
    pub view: PathBuf,
    pub ui: PathBuf,
    /// Settings, the WebView2 profile, the scene previews, the mock's files.
    pub state: PathBuf,
    /// The pack roots, in listing order.
    pub roots: Vec<PackRoot>,
    /// The root new packs go into (an index into `roots`).
    pub new_root: usize,
    pub mods_out: PathBuf,
    /// How exports are named on screen (`out/studio-mods`, `Documents/OStim VN Studio/mods`).
    pub mods_label: String,
    pub mock: PathBuf,
    /// The built-in portrait packs (read-only, like MO2 mods).
    pub portraits_ro: PathBuf,
    pub anim_fixture: PathBuf,
    /// The repo's own scene preview export, used in dev mode when the app made none.
    pub anim_dev: Option<PathBuf>,
}

/// The repo root above `start` (a folder with view/dev/studio/index.html and tools/ui-serve.py), if any.
pub fn find_repo(start: &Path) -> Option<PathBuf> {
    start.ancestors().find(|d| d.join("view/dev/studio/index.html").is_file() && d.join("tools/ui-serve.py").is_file()).map(Path::to_path_buf)
}

impl Layout {
    pub fn dev(repo: &Path) -> Layout {
        let root = repo.to_path_buf();
        let out = root.join("out");
        let state = out.join("studio-app");
        let anim_dev = std::env::var_os("OSV_ANIM").map(PathBuf::from).or_else(|| {
            let all = out.join("anim-all");
            Some(if all.join("index.json").is_file() { all } else { out.join("anim") })
        });
        Layout {
            dev: true,
            view: root.join("view"),
            ui: root.join("studio-app").join("ui"),
            roots: vec![
                PackRoot { prefix: "scripts".into(), abs: root.join("scripts"), editable: true, examples: false },
                PackRoot { prefix: "examples".into(), abs: root.join("examples"), editable: true, examples: true },
                PackRoot { prefix: "tests/packs".into(), abs: root.join("tests").join("packs"), editable: true, examples: false },
                PackRoot { prefix: "out/studio".into(), abs: out.join("studio"), editable: true, examples: false },
            ],
            new_root: 3,
            mods_out: out.join("studio-mods"),
            mods_label: "out/studio-mods".into(),
            mock: out.join("mock"),
            portraits_ro: root.join("packs"),
            anim_fixture: out.join("anim-fixture"),
            anim_dev,
            state,
            root,
        }
    }

    /// `bundle`: the unpacked embedded files; `state`: the app's own folder; `documents`: the account's Documents folder.
    pub fn portable(bundle: &Path, state: &Path, documents: &Path) -> Layout {
        let mods_out = documents.join("OStim VN Studio").join("mods");
        Layout {
            dev: false,
            root: bundle.to_path_buf(),
            view: bundle.join("view"),
            ui: bundle.join("ui"),
            roots: vec![
                PackRoot { prefix: "my-packs".into(), abs: state.join("packs"), editable: true, examples: false },
                PackRoot { prefix: "examples".into(), abs: bundle.join("examples"), editable: false, examples: true },
                PackRoot { prefix: "scripts".into(), abs: bundle.join("scripts"), editable: false, examples: false },
            ],
            new_root: 0,
            mods_label: "Documents/OStim VN Studio/mods".into(),
            mods_out,
            mock: state.join("mock"),
            portraits_ro: bundle.join("packs"),
            anim_fixture: state.join("anim-fixture"),
            anim_dev: None,
            state: state.to_path_buf(),
        }
    }

    /// The scene preview export the app made (`<state>/anim`), else in dev mode the repo's.
    pub fn anim_dir(&self) -> PathBuf {
        let own = self.state.join("anim");
        if own.join("index.json").is_file() {
            return own;
        }
        self.anim_dev.clone().unwrap_or(own)
    }

    /// The folders the overlay's script list (`/api/scripts`) reads, as the DLL reads Data/OStimVN/scripts/.
    pub fn script_dirs(&self) -> Vec<PathBuf> {
        let mut out = Vec::new();
        for r in &self.roots {
            if r.examples {
                let mut mods: Vec<PathBuf> = std::fs::read_dir(&r.abs).into_iter().flatten().flatten().map(|e| e.path()).collect();
                mods.sort();
                out.extend(mods.into_iter().map(|m| m.join("OStimVN").join("scripts")));
            } else if r.prefix != "tests/packs" && r.prefix != "out/studio" {
                out.push(r.abs.clone());
            }
        }
        out
    }
}
