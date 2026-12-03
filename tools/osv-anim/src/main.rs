// osv-anim: decodes OStim scene animations (Skyrim SE .hkx) into the OStim VN scene preview
// export (FORMAT.md). Copyright the OStim VN authors; GPL-3.0-or-later (see LICENSE). The Havok
// decoder in src/animation is vendored from mudcrab (GPL-3.0-or-later).

#[allow(dead_code)]
mod animation;
mod clip;
mod mods;

use color_eyre::{
    Result,
    eyre::{bail, eyre},
};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

const USAGE: &str = "usage:
  osv-anim export --mods <dir> --modlist <modlist.txt> --skeleton <skeleton.hkx> --scenes <ids.txt> --out <dir> [--vanilla <dir>]
  osv-anim probe <file.hkx>...";

fn main() -> Result<()> {
    color_eyre::install()?;
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("export") => export(&args[1..]),
        Some("probe") if args.len() > 1 => probe(&args[1..]),
        _ => {
            eprintln!("{USAGE}");
            std::process::exit(2);
        }
    }
}

fn probe(files: &[String]) -> Result<()> {
    const NAMES: [&str; 6] = [
        "Polar32",
        "ThreeComp40",
        "ThreeComp48",
        "ThreeComp24",
        "Straight16",
        "Uncompressed",
    ];
    for file in files {
        let bytes = match std::fs::read(file) {
            Ok(bytes) => bytes,
            Err(e) => {
                println!("{file}: error: {e}");
                continue;
            }
        };
        animation::take_quat_stats();
        match animation::decode_clip(&bytes) {
            Ok(c) => {
                println!(
                    "{file}: clip {:.3} s, {} frames @ {:.2} fps, {} tracks (skeleton {:?})",
                    c.duration_seconds,
                    c.frame_count,
                    c.frames_per_second,
                    c.tracks.len(),
                    c.original_skeleton_name
                );
                for (name, s) in NAMES.iter().zip(animation::take_quat_stats()) {
                    if s.points > 0 {
                        println!(
                            "  rotations {name}: {} points, {} off the unit sphere, {} with a larger stored component",
                            s.points, s.off_sphere, s.not_largest
                        );
                    }
                }
            }
            Err(clip_error) => match animation::decode_skeleton(&bytes) {
                Ok(s) => println!("{file}: skeleton {:?}, {} bones", s.name, s.bone_names.len()),
                Err(_) => println!("{file}: error: {clip_error}"),
            },
        }
    }
    Ok(())
}

struct ExportArgs {
    mods: PathBuf,
    modlist: PathBuf,
    skeleton: PathBuf,
    scenes: PathBuf,
    out: PathBuf,
    /// Creature skeletons the instance has only in BSAs, extracted as loose files (`meshes/actors/...`).
    vanilla: Option<PathBuf>,
}

fn parse_export_args(args: &[String]) -> Result<ExportArgs> {
    let mut map = HashMap::new();
    let mut it = args.iter();
    while let Some(flag) = it.next() {
        let value = it.next().ok_or_else(|| eyre!("{flag} needs a value\n{USAGE}"))?;
        map.insert(flag.as_str(), PathBuf::from(value));
    }
    let mut take = |flag: &str| {
        map.remove(flag)
            .ok_or_else(|| eyre!("missing {flag}\n{USAGE}"))
    };
    let parsed = ExportArgs {
        mods: take("--mods")?,
        modlist: take("--modlist")?,
        skeleton: take("--skeleton")?,
        scenes: take("--scenes")?,
        out: take("--out")?,
        vanilla: map.remove("--vanilla"),
    };
    if let Some(flag) = map.keys().next() {
        bail!("unknown option {flag}\n{USAGE}");
    }
    Ok(parsed)
}

fn read_scene(path: &Path) -> Result<Value> {
    let text = std::fs::read_to_string(path)?;
    Ok(serde_json::from_str(text.trim_start_matches('\u{feff}'))?)
}

fn str_field<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

fn export(args: &[String]) -> Result<()> {
    let args = parse_export_args(args)?;
    let listed: Vec<String> = std::fs::read_to_string(&args.scenes)?
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(str::to_owned)
        .collect();
    if listed.is_empty() {
        bail!("{} lists no scenes", args.scenes.display());
    }

    let skeleton_bytes = std::fs::read(&args.skeleton)?;
    let skeleton = animation::decode_skeleton(&skeleton_bytes)?;
    let instance = mods::Instance::load(&args.mods, &args.modlist, args.vanilla.as_deref())?;
    let character_drawn = clip::drawn_bones(&skeleton);
    // Creature skeletons by actor folder, loaded on first use (None: not found or not decodable).
    let mut creature: HashMap<String, Option<(animation::SkeletonBones, Vec<bool>)>> = HashMap::new();
    eprintln!("{} enabled mods, skeleton {:?} with {} bones", instance.mods.len(), skeleton.name, skeleton.bone_names.len());

    // The listed scenes. Nothing is printed about any other scene file.
    let mut scenes: Vec<(String, &mods::Mod, Value)> = Vec::new();
    let mut ids: HashSet<String> = HashSet::new();
    for id in &listed {
        let Some((m, path)) = instance.scene(id) else {
            eprintln!("warning: scene {id} not found in any enabled mod; skipped");
            continue;
        };
        match read_scene(path) {
            Ok(v) => {
                ids.insert(id.to_ascii_lowercase());
                scenes.push((id.clone(), m, v));
            }
            Err(e) => eprintln!("warning: scene {id}: {e}; skipped"),
        }
    }

    // Transition scenes between listed scenes: the target of a navigation from a listed scene
    // whose own `destination` is listed. Candidates that fail the test are dropped silently.
    let mut transitions = Vec::new();
    for (_, _, v) in &scenes {
        for nav in v.get("navigations").and_then(Value::as_array).into_iter().flatten() {
            let Some(target) = str_field(nav, "destination") else { continue };
            let key = target.to_ascii_lowercase();
            if ids.contains(&key) || transitions.iter().any(|(t, _, _): &(String, _, _)| t.eq_ignore_ascii_case(target)) {
                continue;
            }
            let Some((m, path)) = instance.scene(target) else { continue };
            let Ok(tv) = read_scene(path) else { continue };
            let leads_back = str_field(&tv, "destination")
                .is_some_and(|d| ids.contains(&d.to_ascii_lowercase()));
            if leads_back {
                transitions.push((target.to_owned(), m, tv));
            }
        }
    }
    for (id, _, _) in &transitions {
        ids.insert(id.to_ascii_lowercase());
        eprintln!("transition: {id}");
    }
    scenes.extend(transitions);

    // Scene names through the translation files.
    let keys: HashSet<String> = scenes
        .iter()
        .filter_map(|(_, _, v)| str_field(v, "name"))
        .filter(|n| n.starts_with('$'))
        .map(str::to_ascii_lowercase)
        .collect();
    let translations = instance.translations(&keys);

    let clips_dir = args.out.join("clips");
    std::fs::create_dir_all(&clips_dir)?;
    for entry in std::fs::read_dir(&clips_dir)?.flatten() {
        if entry.path().extension().is_some_and(|e| e == "bin") {
            std::fs::remove_file(entry.path())?;
        }
    }

    // Each clip is decoded once: file stem -> Ok((notes, creature skeleton key)) or Err(reason).
    #[allow(clippy::type_complexity)]
    let mut done: HashMap<String, std::result::Result<(Vec<String>, Option<String>), String>> = HashMap::new();
    let mut out_scenes = Map::new();
    for (id, m, v) in &scenes {
        let mut problems: Vec<String> = Vec::new();
        let actors_in = v.get("actors").and_then(Value::as_array).cloned().unwrap_or_default();
        let mut actors: Vec<Value> = actors_in
            .iter()
            .map(|a| {
                json!({
                    "intendedSex": a.get("intendedSex").cloned().unwrap_or(Value::Null),
                    "scale": a.get("scale").and_then(Value::as_f64).unwrap_or(1.0),
                })
            })
            .collect();
        let actor_types: Vec<String> = actors_in
            .iter()
            .map(|a| str_field(a, "type").unwrap_or("npc").to_ascii_lowercase())
            .collect();
        // OStim plays `<animation>_<animationIndex>` on an actor; the index defaults to the actor's own slot. Creature
        // scenes often swap them (the human in slot 0 plays `_1`, the creature in slot 1 plays `_0`).
        let anim_index: Vec<usize> = actors_in
            .iter()
            .enumerate()
            .map(|(i, a)| a.get("animationIndex").and_then(Value::as_u64).map_or(i, |x| x as usize))
            .collect();
        let mut actor_skeleton: Vec<Option<String>> = vec![None; actors.len()];

        let mut speeds = Vec::new();
        for speed in v.get("speeds").and_then(Value::as_array).into_iter().flatten() {
            let Some(anim) = str_field(speed, "animation") else {
                problems.push("a speed has no animation".into());
                continue;
            };
            let mut clips = Vec::new();
            for actor in 0..actors.len() {
                let stem = format!("{anim}_{}", anim_index[actor]);
                let is_creature = actor_types[actor] != "npc";
                let result = done.entry(stem.to_ascii_lowercase()).or_insert_with(|| {
                    // By file name in the scene's mod (OStim's own naming), else through the FNIS lists.
                    let (path, folder, other) = if let Some((path, other)) = instance.clip(m, &format!("{stem}.hkx")) {
                        let rel = path
                            .strip_prefix(&args.mods)
                            .ok()
                            .and_then(|p| {
                                p.components()
                                    .skip(1)
                                    .map(|c| c.as_os_str().to_string_lossy().to_ascii_lowercase())
                                    .reduce(|a, b| format!("{a}/{b}"))
                            })
                            .unwrap_or_default();
                        (path, mods::actor_folder(&rel), other)
                    } else if let Some((path, folder)) = instance.clip_fnis(&stem, is_creature) {
                        (path, folder, None)
                    } else {
                        return Err("file not found in any enabled mod".into());
                    };
                    let (skel, drawn, key) = if folder == "character" {
                        (&skeleton, &character_drawn, None)
                    } else {
                        let entry = creature.entry(folder.clone()).or_insert_with(|| {
                            let path = instance.skeleton(&folder)?;
                            let bytes = std::fs::read(&path).ok()?;
                            match animation::decode_skeleton(&bytes) {
                                Ok(s) => {
                                    eprintln!("skeleton {folder}: {:?}, {} bones", s.name, s.bone_names.len());
                                    let drawn = clip::creature_bones(&s);
                                    Some((s, drawn))
                                }
                                Err(e) => {
                                    eprintln!("warning: skeleton {folder}: {e}");
                                    None
                                }
                            }
                        });
                        let Some((s, d)) = entry.as_ref() else {
                            return Err(format!("no skeleton for actor folder {folder}"));
                        };
                        (s, d, Some(folder.clone()))
                    };
                    let bound = clip::load(&path, skel, drawn).map_err(|e| format!("{e}"))?;
                    clip::write(&bound, &clips_dir.join(format!("{stem}.bin")))
                        .map_err(|e| format!("writing: {e}"))?;
                    let mut notes = bound.notes;
                    if let Some(other) = other {
                        notes.push(format!("taken from {other:?}, not the scene's mod"));
                    }
                    eprintln!("clip {stem}: {} frames @ {:.2} fps, {} tracks", bound.frame_count, bound.fps, bound.tracks.len());
                    Ok((notes, key))
                });
                match result {
                    Ok((notes, key)) => {
                        for note in notes.iter() {
                            problems.push(format!("clip {stem}: {note}"));
                        }
                        if let Some(key) = key {
                            if actor_skeleton[actor].is_none() {
                                actor_skeleton[actor] = Some(key.clone());
                            }
                        }
                        clips.push(Value::String(format!("clips/{stem}.bin")));
                    }
                    Err(reason) => {
                        problems.push(format!("clip {stem}: {reason}"));
                        clips.push(Value::Null);
                    }
                }
            }
            speeds.push(json!({
                "animation": anim,
                "playbackSpeed": speed.get("playbackSpeed").and_then(Value::as_f64).unwrap_or(1.0),
                "clips": clips,
            }));
        }

        for (a, (key, t)) in actors.iter_mut().zip(actor_skeleton.iter().zip(&actor_types)) {
            if t != "npc" {
                a["type"] = json!(t);
            }
            if let Some(key) = key {
                a["skeleton"] = json!(key);
            }
        }

        let navigations: Vec<Value> = v
            .get("navigations")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|n| str_field(n, "destination").is_some_and(|d| ids.contains(&d.to_ascii_lowercase())))
            .map(|n| {
                let dest = str_field(n, "destination").unwrap_or_default();
                // Spell the id as the export does.
                let dest = scenes
                    .iter()
                    .find(|(sid, _, _)| sid.eq_ignore_ascii_case(dest))
                    .map(|(sid, _, _)| sid.clone())
                    .unwrap_or_else(|| dest.to_owned());
                json!({
                    "destination": dest,
                    "description": n.get("description").cloned().unwrap_or(Value::Null),
                    "priority": n.get("priority").cloned().unwrap_or(json!(0)),
                })
            })
            .collect();

        let raw_name = str_field(v, "name").unwrap_or(id);
        let name = translations
            .get(&raw_name.to_ascii_lowercase())
            .cloned()
            .unwrap_or_else(|| raw_name.trim_start_matches('$').to_owned());
        let destination = str_field(v, "destination").map(|d| {
            scenes
                .iter()
                .find(|(sid, _, _)| sid.eq_ignore_ascii_case(d))
                .map(|(sid, _, _)| sid.clone())
                .unwrap_or_else(|| d.to_owned())
        });
        if let Some(d) = &destination {
            if !ids.contains(&d.to_ascii_lowercase()) {
                problems.push(format!("destination {d} is not in this export"));
            }
        }
        let furniture = match v.get("furniture") {
            Some(Value::String(s)) if !s.is_empty() => Value::String(s.clone()),
            _ => Value::Null,
        };

        out_scenes.insert(
            id.clone(),
            json!({
                "name": name,
                "pack": m.name,
                "length": v.get("length").and_then(Value::as_f64).unwrap_or(0.0),
                "destination": destination,
                "furniture": furniture,
                "actors": actors,
                "speeds": speeds,
                "navigations": navigations,
                "problems": problems,
            }),
        );
    }

    let bones: Vec<Value> = skeleton
        .bone_names
        .iter()
        .zip(&skeleton.parent_indices)
        .map(|(n, p)| json!([n, p]))
        .collect();
    let mut skeletons = Map::new();
    let mut keys: Vec<&String> = creature.keys().collect();
    keys.sort();
    for key in keys {
        if let Some((s, _)) = &creature[key] {
            let bones: Vec<Value> = s.bone_names.iter().zip(&s.parent_indices).map(|(n, p)| json!([n, p])).collect();
            skeletons.insert(key.clone(), json!({ "name": s.name, "bones": bones }));
        }
    }
    let index = json!({
        "version": 1,
        "generated": utc_now(),
        "skeleton": { "name": skeleton.name, "bones": bones },
        "skeletons": skeletons,
        "scenes": out_scenes,
    });
    std::fs::write(args.out.join("index.json"), serde_json::to_string_pretty(&index)?)?;
    eprintln!(
        "wrote {} scenes to {}",
        index["scenes"].as_object().map_or(0, Map::len),
        args.out.display()
    );
    Ok(())
}

/// `YYYY-MM-DDTHH:MM:SSZ` for now, without a date crate.
fn utc_now() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs()) as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}
