// Embeds the Studio's web files and the bundled script packs into the exe (one portable file): view/, studio-app/ui/,
// scripts/, packs/ and each finished example's OStimVN/ folder (scripts and portraits; an example with a TODO.md is
// not finished and stays out, as in tools/release.ps1). At run time they are unpacked once per build into the app's
// own folder (src/assets.rs), so the server reads plain files in dev and portable mode alike.
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

fn walk(dir: &Path, base: &Path, prefix: &str, out: &mut Vec<(String, PathBuf)>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = rd.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let p = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        if p.is_dir() {
            walk(&p, base, prefix, out);
        } else {
            let rel = p.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
            out.push((format!("{prefix}{rel}"), p));
        }
    }
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let repo = manifest.join("..").join("..");
    let mut files = Vec::new();
    for (dir, prefix) in [("view", "view/"), ("studio-app/ui", "ui/"), ("scripts", "scripts/"), ("packs", "packs/")] {
        let d = repo.join(dir);
        println!("cargo:rerun-if-changed={}", d.display());
        walk(&d, &d, prefix, &mut files);
    }
    let ex = repo.join("examples");
    println!("cargo:rerun-if-changed={}", ex.display());
    if let Ok(rd) = fs::read_dir(&ex) {
        let mut mods: Vec<_> = rd.flatten().filter(|e| e.path().is_dir()).collect();
        mods.sort_by_key(|e| e.file_name());
        for m in mods {
            let name = m.file_name().to_string_lossy().into_owned();
            if m.path().join("TODO.md").exists() {
                continue;
            }
            let osv = m.path().join("OStimVN");
            walk(&osv, &osv, &format!("examples/{name}/OStimVN/"), &mut files);
        }
    }
    // FNV-1a over names and bytes: a new build with other files unpacks again
    let mut hash: u64 = 0xcbf29ce484222325;
    let mut eat = |b: &[u8]| {
        for x in b {
            hash ^= *x as u64;
            hash = hash.wrapping_mul(0x100000001b3);
        }
    };
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("assets.rs");
    let mut f = fs::File::create(&out).unwrap();
    writeln!(f, "pub static FILES: &[(&str, &[u8])] = &[").unwrap();
    for (rel, path) in &files {
        eat(rel.as_bytes());
        eat(&fs::read(path).unwrap());
        let abs = fs::canonicalize(path).unwrap();
        writeln!(f, "    ({rel:?}, include_bytes!({:?})),", abs.to_string_lossy()).unwrap();
    }
    writeln!(f, "];").unwrap();
    writeln!(f, "pub const HASH: &str = \"{hash:016x}\";").unwrap();
    // VERSION is the project's one version: the app reports it and the exe's file version carries it
    let version_file = repo.join("VERSION");
    println!("cargo:rerun-if-changed={}", version_file.display());
    let version = fs::read_to_string(&version_file).unwrap_or_default().trim().to_owned();
    println!("cargo:rustc-env=OSV_VERSION={version}");
    let numeric = version.split(['-', '+']).next().unwrap_or("0.0.0").to_owned();
    std::env::set_var("TAURI_CONFIG", format!("{{\"version\": \"{numeric}\"}}"));
    tauri_build::build();
}
