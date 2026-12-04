//! The app's settings (`<state>/settings.json`): where the game data comes from, and what the last scan found.
//! In dev mode, without a source chosen in the app, the repo's machine config is used the way tools/ui-serve.py
//! reads it (environment variables, then local.config.json).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Source {
    /// One folder laid out like the game's Data: the Data folder as a program run from MO2 sees it (the VFS), or a
    /// game folder a mod manager deploys into.
    Data { data: PathBuf },
    /// An MO2 instance read from outside MO2: its mods folder and a profile's modlist.txt.
    #[serde(rename_all = "camelCase")]
    Mo2 {
        mods: PathBuf,
        modlist: PathBuf,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        instance: Option<PathBuf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        profile: Option<String>,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub setup_done: bool,
    pub source: Option<Source>,
    /// The character skeleton for the previews, when not found in the data.
    pub skeleton: Option<PathBuf>,
    /// The MO2 mods folder "Install into MO2" copies to (from the instance found or chosen).
    pub mo2_mods: Option<PathBuf>,
    /// "all", "base" or "none": which scenes the scan decodes for the 3D preview.
    pub previews: Option<String>,
    pub last_scan: Option<serde_json::Value>,
    /// The Studio's own choices, kept as the page sends them (`POST /api/app/prefs`): `guide` (how you work: "ai",
    /// "hand" or "skip", asked once), `tour` (where the tutorial was left).
    pub prefs: serde_json::Map<String, serde_json::Value>,
}

impl Settings {
    pub fn load(state: &Path) -> Settings {
        std::fs::read(state.join("settings.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, state: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(state)?;
        let tmp = state.join("settings.json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self).unwrap())?;
        std::fs::rename(tmp, state.join("settings.json"))
    }
}

/// The repo's machine config (tools/lib/config.js rules): mods, modlist and the base OStim scenes folder.
#[derive(Clone, Debug, Default)]
pub struct DevConfig {
    pub mods: Option<PathBuf>,
    pub modlist: Option<PathBuf>,
    pub ostim_scenes: Option<PathBuf>,
    pub skeleton: Option<PathBuf>,
}

impl DevConfig {
    pub fn read(repo: &Path) -> DevConfig {
        let file = std::env::var_os("OSV_CONFIG").map(PathBuf::from).unwrap_or_else(|| repo.join("local.config.json"));
        let f = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(b.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&b)).ok())
            .unwrap_or_default();
        let pick = |env: &str, key: &str| -> Option<PathBuf> {
            std::env::var(env)
                .ok()
                .filter(|v| !v.is_empty())
                .or_else(|| f.get(key).and_then(|v| v.as_str()).filter(|v| !v.is_empty()).map(str::to_owned))
                .map(PathBuf::from)
        };
        let mo2 = pick("OSV_MO2", "mo2");
        let profile = pick("OSV_PROFILE", "profile");
        let mods = pick("MO2_MODS", "mods").or_else(|| mo2.as_ref().map(|m| m.join("mods")));
        let modlist = pick("MO2_MODLIST", "modlist").or_else(|| match (&mo2, &profile) {
            (Some(m), Some(p)) => Some(m.join("profiles").join(p).join("modlist.txt")),
            _ => None,
        });
        let ostim_scenes = pick("OSTIM_SCENES", "ostimScenes")
            .or_else(|| mods.as_ref().map(|m| m.join("OStim Standalone").join("SKSE").join("Plugins").join("OStim").join("scenes")));
        let skeleton = pick("OSV_SKELETON", "skeleton");
        DevConfig { mods, modlist, ostim_scenes, skeleton }
    }

    pub fn source(&self) -> Option<Source> {
        Some(Source::Mo2 { mods: self.mods.clone()?, modlist: self.modlist.clone().unwrap_or_default(), instance: None, profile: None })
    }
}
