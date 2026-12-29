use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::Ordering;

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::app_state::AppState;
use crate::commands::accounts::read_steam_root_dir;
use crate::commands::configs::{find_config_by_name, load_configs_from, write_config_preserving_fields};
use crate::commands::folders::build_watched_folders_payload;
use crate::commands::save_backups::read_ludusavi_roots;

#[derive(Debug, Clone)]
struct ExeCandidate {
    executable: String,
    working_directory: String,
    process_name: String,
    score: i32,
}

#[derive(Debug)]
enum CandidateOutcome {
    Found(ExeCandidate),
    Ambiguous,
    NotFound,
    Cancelled,
}

#[derive(Debug, Clone)]
struct EpicManifestEntry {
    app_name: String,
    display_name: String,
    catalog_item_id: String,
    install_location: PathBuf,
    launch_executable: String,
}

fn normalize_alnum(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn tokenize_title(raw: &str) -> Vec<String> {
    raw.to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| s.len() >= 2)
        .filter(|s| !matches!(*s, "the" | "and" | "of" | "edition" | "game" | "official" | "steam" | "epic"))
        .map(ToString::to_string)
        .collect()
}

fn score_executable(exe_path: &Path, title_tokens: &[String], compact_title: &str, proc_hint: &str) -> i32 {
    let raw_str = exe_path.to_string_lossy();
    let fname = raw_str
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(
        fname.as_str(),
        "unins000.exe"
            | "uninstall.exe"
            | "uninstaller.exe"
            | "crashreportclient.exe"
            | "crashsender1402.exe"
            | "ueprereqsetup_x64.exe"
            | "dxsetup.exe"
            | "vcredist_x64.exe"
            | "vcredist_x86.exe"
            | "vc_redist.x64.exe"
            | "vc_redist.x86.exe"
            | "unitycrashhandler64.exe"
            | "unitycrashhandler32.exe"
            | "easyanticheat_setup.exe"
            | "easyanticheat_eos_setup.exe"
            | "battleye_launcher.exe"
            | "install_battleye.exe"
            | "uninstall_battleye.exe"
            | "dotnetfx35.exe"
            | "ndp48-x86-x64-allos-enu.exe"
            | "cleanup.exe"
            | "touchup.exe"
    ) {
        return -100;
    }

    let full_lc = exe_path.to_string_lossy().replace('/', "\\").to_ascii_lowercase();
    if full_lc.contains("\\redist\\")
        || full_lc.contains("\\_commonredist\\")
        || full_lc.contains("\\directx\\")
        || full_lc.contains("\\vcredist\\")
        || full_lc.contains("\\prerequisites\\")
        || full_lc.contains("\\__installer\\")
        || full_lc.contains("\\support\\")
        || full_lc.contains("\\crashpad\\")
    {
        return -100;
    }

    let mut score = 0;
    if !proc_hint.is_empty() && fname == proc_hint.to_ascii_lowercase() {
        score += 120;
    }

    let stem = exe_path
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let stem_compact = normalize_alnum(&stem);

    if !compact_title.is_empty() && stem_compact == compact_title {
        score += 60;
    }
    for tok in title_tokens {
        if stem.contains(tok) {
            score += 22;
        }
    }

    if stem.contains("shipping") {
        score += 18;
    }
    if full_lc.contains("win64") || stem.ends_with("x64") || stem.ends_with("_64") || stem.ends_with("64") {
        score += 8;
    }
    if fname == "launcher.exe" || stem.contains("launcher") {
        score -= 10;
    }
    if stem.contains("setup") || stem.contains("config") || stem.contains("settings") || stem.contains("benchmark") {
        score -= 20;
    }
    if stem.contains("crash") || stem.contains("report") || stem.contains("helper") || stem.contains("updater") {
        score -= 40;
    }

    score
}

fn is_search_cancelled(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .is_some_and(|s| s.exe_search_cancel.load(Ordering::Relaxed))
}

fn collect_exes(
    dir: &Path,
    depth: usize,
    max_depth: usize,
    app: &AppHandle,
    out: &mut Vec<PathBuf>,
) {
    if depth > max_depth || is_search_cancelled(app) || out.len() >= 1500 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        if is_search_cancelled(app) {
            return;
        }
        let p = entry.path();
        if p.is_file() {
            if p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
            {
                out.push(p);
            }
        } else if p.is_dir() {
            let name_lc = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !matches!(
                name_lc.as_str(),
                "windows"
                    | "$recycle.bin"
                    | "system volume information"
                    | "_commonredist"
                    | "redist"
                    | "__installer"
                    | "directx"
                    | "vcredist"
                    | "node_modules"
                    | ".git"
            ) {
                subdirs.push(p);
            }
        }
    }
    for sub in subdirs {
        collect_exes(&sub, depth + 1, max_depth, app, out);
    }
}

fn tokenize_vdf_pairs(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' {
            let mut s = String::new();
            while let Some(ch) = chars.next() {
                if ch == '\\' {
                    if let Some(esc) = chars.next() {
                        s.push(esc);
                    }
                    continue;
                }
                if ch == '"' {
                    break;
                }
                s.push(ch);
            }
            tokens.push(s);
        } else if matches!(c, '{' | '}') {
            tokens.push(c.to_string());
        }
    }
    tokens
}

pub fn parse_steam_library_paths(vdf_text: &str) -> Vec<PathBuf> {
    let tokens = tokenize_vdf_pairs(vdf_text);
    let mut paths = Vec::new();
    let mut i = 0usize;
    while i + 1 < tokens.len() {
        if tokens[i].eq_ignore_ascii_case("path") && tokens[i + 1] != "{" && tokens[i + 1] != "}" {
            let raw = tokens[i + 1].trim().replace("\\\\", "\\");
            if !raw.is_empty() {
                let p = PathBuf::from(raw);
                if !paths.contains(&p) {
                    paths.push(p);
                }
            }
            i += 2;
            continue;
        }
        i += 1;
    }
    paths
}

pub fn parse_steam_appmanifest_acf(acf_text: &str) -> Option<(String, String)> {
    let tokens = tokenize_vdf_pairs(acf_text);
    let mut appid = String::new();
    let mut installdir = String::new();
    let mut i = 0usize;
    while i + 1 < tokens.len() {
        let key = &tokens[i];
        if key == "{" || key == "}" {
            i += 1;
            continue;
        }
        let val = &tokens[i + 1];
        if val != "{" && val != "}" {
            if key.eq_ignore_ascii_case("appid") && appid.is_empty() {
                appid = val.trim().to_string();
            } else if key.eq_ignore_ascii_case("installdir") && installdir.is_empty() {
                installdir = val.trim().to_string();
            }
            i += 2;
            continue;
        }
        i += 1;
    }
    if !appid.is_empty() && !installdir.is_empty() {
        Some((appid, installdir))
    } else {
        None
    }
}

fn collect_steam_install_dirs() -> HashMap<String, PathBuf> {
    let mut map = HashMap::new();
    let Some(steam_root) = read_steam_root_dir() else {
        return map;
    };
    let mut libs = vec![steam_root.clone()];
    let lib_vdf = steam_root.join("steamapps").join("libraryfolders.vdf");
    if let Ok(raw) = fs::read_to_string(&lib_vdf) {
        for p in parse_steam_library_paths(&raw) {
            if !libs.contains(&p) {
                libs.push(p);
            }
        }
    }
    for lib in libs {
        let steamapps = lib.join("steamapps");
        let Ok(entries) = fs::read_dir(&steamapps) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let fname = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_ascii_lowercase();
            if fname.starts_with("appmanifest_") && fname.ends_with(".acf") {
                if let Ok(acf) = fs::read_to_string(&p) {
                    if let Some((appid, installdir)) = parse_steam_appmanifest_acf(&acf) {
                        let game_dir = steamapps.join("common").join(installdir);
                        if game_dir.is_dir() {
                            map.entry(appid).or_insert(game_dir);
                        }
                    }
                }
            }
        }
    }
    map
}

fn collect_epic_install_entries() -> Vec<EpicManifestEntry> {
    let mut out = Vec::new();
    let mut manifests_dirs: Vec<PathBuf> = Vec::new();

    #[cfg(target_os = "windows")]
    {
        let program_data = std::env::var_os("ProgramData")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
        manifests_dirs.push(
            program_data
                .join("Epic")
                .join("EpicGamesLauncher")
                .join("Data")
                .join("Manifests"),
        );
    }

    #[cfg(target_os = "macos")]
    {
        manifests_dirs.push(PathBuf::from(
            "/Users/Shared/Epic/EpicGamesLauncher/Data/Manifests",
        ));
        if let Some(home) = dirs::home_dir() {
            manifests_dirs.push(
                home.join("Library")
                    .join("Application Support")
                    .join("Epic")
                    .join("EpicGamesLauncher")
                    .join("Data")
                    .join("Manifests"),
            );
        }
    }

    for manifests_dir in manifests_dirs {
        let Ok(entries) = fs::read_dir(&manifests_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("item"))
            {
                if let Ok(raw) = fs::read_to_string(&p) {
                    if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                        let install_loc = v["InstallLocation"].as_str().unwrap_or("").trim();
                        if install_loc.is_empty() {
                            continue;
                        }
                        let loc_path = PathBuf::from(install_loc);
                        if !loc_path.is_dir() {
                            continue;
                        }
                        out.push(EpicManifestEntry {
                            app_name: v["AppName"].as_str().unwrap_or("").trim().to_string(),
                            display_name: v["DisplayName"].as_str().unwrap_or("").trim().to_string(),
                            catalog_item_id: v["CatalogItemId"].as_str().unwrap_or("").trim().to_string(),
                            install_location: loc_path,
                            launch_executable: v["LaunchExecutable"].as_str().unwrap_or("").trim().to_string(),
                        });
                    }
                }
            }
        }
    }

    // Also detect Epic installs managed by Heroic Games Launcher / Legendary on macOS & Linux.
    #[cfg(not(target_os = "windows"))]
    {
        let mut legendary_files: Vec<PathBuf> = Vec::new();
        if let Some(cfg) = dirs::config_dir() {
            legendary_files.push(
                cfg.join("heroic")
                    .join("legendaryConfig")
                    .join("legendary")
                    .join("installed.json"),
            );
            legendary_files.push(cfg.join("legendary").join("installed.json"));
        }
        for installed_json in legendary_files {
            let Ok(raw) = fs::read_to_string(&installed_json) else {
                continue;
            };
            let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            for (app_key, item) in map {
                let install_loc = item["install_path"].as_str().unwrap_or("").trim();
                if install_loc.is_empty() {
                    continue;
                }
                let loc_path = PathBuf::from(install_loc);
                if !loc_path.is_dir() {
                    continue;
                }
                let app_name = item["app_name"]
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&app_key)
                    .to_string();
                if out.iter().any(|e| e.app_name.eq_ignore_ascii_case(&app_name)) {
                    continue;
                }
                out.push(EpicManifestEntry {
                    app_name,
                    display_name: item["title"].as_str().unwrap_or("").trim().to_string(),
                    catalog_item_id: String::new(),
                    install_location: loc_path,
                    launch_executable: item["executable"].as_str().unwrap_or("").trim().to_string(),
                });
            }
        }
    }

    out
}

fn collect_extra_install_roots(prefs: &Value) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for f in build_watched_folders_payload(prefs) {
        if let Some(p) = f["path"].as_str().map(PathBuf::from).filter(|p| p.is_dir()) {
            if !roots.contains(&p) {
                roots.push(p);
            }
        }
    }
    for (store, p) in read_ludusavi_roots() {
        if p.is_dir() && !roots.contains(&p) {
            let store_lc = store.to_ascii_lowercase();
            if store_lc == "other" || store_lc == "gog" || store_lc == "goggalaxy" || store_lc == "epic" {
                roots.push(p);
            }
        }
    }
    roots
}

fn is_generic_save_dir(path: &Path) -> bool {
    let s = path.to_string_lossy().replace('/', "\\").to_ascii_lowercase();
    s.contains("\\appdata\\")
        || s.contains("\\documents\\")
        || s.contains("\\saved games\\")
        || s.contains("\\programdata\\")
        || s.contains("\\gse saves")
}

fn pick_best_from_exes(
    exes: &[PathBuf],
    title_tokens: &[String],
    compact_title: &str,
    proc_hint: &str,
    min_score: i32,
) -> CandidateOutcome {
    let mut scored: Vec<(i32, &PathBuf)> = exes
        .iter()
        .map(|p| (score_executable(p, title_tokens, compact_title, proc_hint), p))
        .filter(|(sc, _)| *sc >= min_score)
        .collect();
    if scored.is_empty() {
        return CandidateOutcome::NotFound;
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0));
    let (best_score, best_path) = scored[0];
    if scored.len() > 1 && scored[1].0 == best_score && best_score < 100 {
        let same_stem = scored[1]
            .1
            .file_stem()
            .and_then(|s| s.to_str())
            .zip(best_path.file_stem().and_then(|s| s.to_str()))
            .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b));
        if !same_stem {
            return CandidateOutcome::Ambiguous;
        }
    }
    let exe_str = best_path.to_string_lossy().to_string();
    let wd = best_path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let pname = best_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    CandidateOutcome::Found(ExeCandidate {
        executable: exe_str,
        working_directory: wd,
        process_name: pname,
        score: best_score,
    })
}

fn matching_subdirs_for_title(root: &Path, title_tokens: &[String], compact_title: &str) -> Vec<PathBuf> {
    let mut matched = Vec::new();
    let Ok(entries) = fs::read_dir(root) else {
        return matched;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let dir_name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let dir_lc = dir_name.to_ascii_lowercase();
        let dir_compact = normalize_alnum(dir_name);
        let hits = title_tokens.iter().filter(|tok| dir_lc.contains(tok.as_str())).count();
        let strong = (!compact_title.is_empty() && (dir_compact == compact_title || dir_compact.contains(compact_title)))
            || (!title_tokens.is_empty() && hits == title_tokens.len())
            || (title_tokens.len() >= 2 && hits >= 2);
        if strong {
            matched.push(p);
        }
    }
    matched
}

fn find_candidate_for_config(
    cfg: &Value,
    steam_dirs: &HashMap<String, PathBuf>,
    epic_entries: &[EpicManifestEntry],
    extra_roots: &[PathBuf],
    app: &AppHandle,
) -> CandidateOutcome {
    if is_search_cancelled(app) {
        return CandidateOutcome::Cancelled;
    }

    let config_name = cfg["name"].as_str().unwrap_or("").trim();
    let title = cfg["displayName"]
        .as_str()
        .or_else(|| cfg["name"].as_str())
        .unwrap_or(config_name)
        .trim();
    let appid = cfg["appid"]
        .as_str()
        .or_else(|| cfg["appId"].as_str())
        .or_else(|| cfg["steamAppId"].as_str())
        .unwrap_or("")
        .trim();
    let platform = cfg["platform"].as_str().unwrap_or("").trim().to_ascii_lowercase();
    let proc_hint = cfg["process_name"].as_str().unwrap_or("").trim();
    let title_tokens = tokenize_title(title);
    let compact_title = normalize_alnum(title);

    // 1. Exact Steam installdir lookup
    if !appid.is_empty() {
        if let Some(steam_dir) = steam_dirs.get(appid) {
            let mut exes = Vec::new();
            collect_exes(steam_dir, 0, 4, app, &mut exes);
            if is_search_cancelled(app) {
                return CandidateOutcome::Cancelled;
            }
            let res = pick_best_from_exes(&exes, &title_tokens, &compact_title, proc_hint, 1);
            if !matches!(res, CandidateOutcome::NotFound) {
                return res;
            }
            if exes.len() == 1 {
                let single = &exes[0];
                return CandidateOutcome::Found(ExeCandidate {
                    executable: single.to_string_lossy().to_string(),
                    working_directory: single.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
                    process_name: single.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string(),
                    score: 10,
                });
            }
        }
    }

    // 2. Exact Epic manifest lookup
    let epic_hit = epic_entries.iter().find(|e| {
        (!appid.is_empty()
            && (e.app_name.eq_ignore_ascii_case(appid) || e.catalog_item_id.eq_ignore_ascii_case(appid)))
            || (platform == "epic-official" && !compact_title.is_empty() && normalize_alnum(&e.display_name) == compact_title)
            || (!compact_title.is_empty() && normalize_alnum(&e.display_name) == compact_title)
    });
    if let Some(entry) = epic_hit {
        if !entry.launch_executable.is_empty() {
            let direct = entry.install_location.join(&entry.launch_executable);
            if direct.is_file() {
                return CandidateOutcome::Found(ExeCandidate {
                    executable: direct.to_string_lossy().to_string(),
                    working_directory: direct
                        .parent()
                        .map(|p| p.to_string_lossy().to_string())
                        .unwrap_or_else(|| entry.install_location.to_string_lossy().to_string()),
                    process_name: direct.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string(),
                    score: 150,
                });
            }
        }
        let mut exes = Vec::new();
        collect_exes(&entry.install_location, 0, 4, app, &mut exes);
        if is_search_cancelled(app) {
            return CandidateOutcome::Cancelled;
        }
        let res = pick_best_from_exes(&exes, &title_tokens, &compact_title, proc_hint, 1);
        if !matches!(res, CandidateOutcome::NotFound) {
            return res;
        }
    }

    // 3. Config paths (when pointing inside a game directory)
    let mut dir_candidates: Vec<PathBuf> = Vec::new();
    for k in ["save_path", "config_path"] {
        if let Some(s) = cfg[k].as_str().map(str::trim).filter(|s| !s.is_empty()) {
            let p = PathBuf::from(s);
            if p.is_dir() && !is_generic_save_dir(&p) {
                dir_candidates.push(p);
            }
        }
    }

    // 4. Matching game folders inside watched folders & Ludusavi roots
    for root in extra_roots {
        for sub in matching_subdirs_for_title(root, &title_tokens, &compact_title) {
            if !dir_candidates.contains(&sub) {
                dir_candidates.push(sub);
            }
        }
    }

    if !dir_candidates.is_empty() {
        let mut exes = Vec::new();
        for dir in dir_candidates {
            collect_exes(&dir, 0, 4, app, &mut exes);
            if is_search_cancelled(app) {
                return CandidateOutcome::Cancelled;
            }
        }
        let min_sc = if title_tokens.is_empty() { 1 } else { 15 };
        let res = pick_best_from_exes(&exes, &title_tokens, &compact_title, proc_hint, min_sc);
        if !matches!(res, CandidateOutcome::NotFound) {
            return res;
        }
    }

    CandidateOutcome::NotFound
}

fn persist_candidate_to_config(paths: &crate::paths::AppPaths, cfg: &Value, cand: &ExeCandidate) -> Result<(), String> {
    let Some(name) = cfg["name"].as_str().map(str::trim).filter(|s| !s.is_empty()) else {
        return Err("Missing config name".to_string());
    };
    let mut patch = Map::new();
    patch.insert("name".to_string(), Value::String(name.to_string()));
    patch.insert("executable".to_string(), Value::String(cand.executable.clone()));
    if cfg["working_directory"].as_str().unwrap_or("").trim().is_empty() && !cand.working_directory.is_empty() {
        patch.insert("working_directory".to_string(), Value::String(cand.working_directory.clone()));
    }
    if cfg["process_name"].as_str().unwrap_or("").trim().is_empty() && !cand.process_name.is_empty() {
        patch.insert("process_name".to_string(), Value::String(cand.process_name.clone()));
    }
    write_config_preserving_fields(paths, &Value::Object(patch))?;
    Ok(())
}

/// Metacharacters that `cmd.exe` still interprets even when the token is passed
/// as a single argument, which would allow shell command injection through
/// `.lnk`/`.bat`/`.cmd` launch targets or their arguments.
fn has_cmd_shell_metacharacters(raw: &str) -> bool {
    raw.chars().any(|c| {
        matches!(
            c,
            '&' | '|' | '<' | '>' | '^' | '%' | '!' | '"' | '\r' | '\n' | '\0'
        )
    })
}

fn validate_cmd_launch_input(exe_path: &str, args: &str) -> Result<(), String> {
    if has_cmd_shell_metacharacters(exe_path) {
        return Err("Executable path contains characters that are not allowed for shell-launched targets.".to_string());
    }
    if has_cmd_shell_metacharacters(args) {
        return Err("Launch arguments contain characters that are not allowed for shell-launched targets.".to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn launch_executable(
    exe_or_payload: Value,
    args_string: Option<String>,
    working_directory: Option<String>,
    state: State<'_, AppState>,
) -> Value {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let config_name = exe_or_payload
        .get("configName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();

    let cfg_opt = if !config_name.is_empty() {
        find_config_by_name(&state.paths, &prefs, config_name).ok()
    } else {
        None
    };

    let exe_path = exe_or_payload
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| exe_or_payload.get("executable").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()))
        .or_else(|| cfg_opt.as_ref().and_then(|c| c["executable"].as_str()).map(str::trim).filter(|s| !s.is_empty()))
        .unwrap_or("")
        .to_string();

    if exe_path.is_empty() {
        return json!({ "success": false, "error": "No executable configured." });
    }
    let path = Path::new(&exe_path);
    if !path.is_file() {
        return json!({ "success": false, "error": format!("Executable not found: {exe_path}") });
    }

    let raw_args = exe_or_payload
        .get("arguments")
        .and_then(Value::as_str)
        .or(args_string.as_deref())
        .or_else(|| cfg_opt.as_ref().and_then(|c| c["arguments"].as_str()))
        .unwrap_or("")
        .trim();

    let work_dir = exe_or_payload
        .get("workingDirectory")
        .and_then(Value::as_str)
        .or(working_directory.as_deref())
        .or_else(|| cfg_opt.as_ref().and_then(|c| c["working_directory"].as_str()))
        .map(str::trim)
        .filter(|s| !s.is_empty() && Path::new(s).is_dir())
        .map(PathBuf::from)
        .or_else(|| path.parent().map(Path::to_path_buf));

    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if matches!(ext.as_str(), "lnk" | "bat" | "cmd") {
        if let Err(err) = validate_cmd_launch_input(&exe_path, raw_args) {
            return json!({ "success": false, "error": err });
        }
    }
    let spawn_res = if ext == "lnk" || ext == "bat" || ext == "cmd" {
        let mut cmd = Command::new("cmd");
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        cmd.arg("/C").arg("start").arg("").arg(&exe_path);
        if !raw_args.is_empty() {
            for part in raw_args.split_whitespace() {
                cmd.arg(part);
            }
        }
        if let Some(wd) = work_dir {
            cmd.current_dir(wd);
        }
        cmd.spawn()
    } else {
        let mut cmd = Command::new(path);
        if !raw_args.is_empty() {
            for part in raw_args.split_whitespace() {
                cmd.arg(part);
            }
        }
        if let Some(wd) = work_dir {
            cmd.current_dir(wd);
        }
        cmd.spawn()
    };

    match spawn_res {
        Ok(child) => json!({ "success": true, "pid": child.id() }),
        Err(err) => json!({ "success": false, "error": format!("Launch failed: {err}") }),
    }
}

#[tauri::command]
pub async fn find_game_executable(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state.exe_search_cancel.store(false, Ordering::Relaxed);
    let config_name = payload
        .get("configName")
        .or_else(|| payload.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let persist = payload.get("persist").and_then(Value::as_bool).unwrap_or(false);
    let draft = payload.get("draft").cloned();

    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let app_for_scan = app.clone();

    let mut cfg = if !config_name.is_empty() {
        find_config_by_name(&paths, &prefs, &config_name).unwrap_or_else(|_| json!({ "name": config_name }))
    } else {
        json!({})
    };
    if let (Some(base), Some(d)) = (cfg.as_object_mut(), draft.as_ref().and_then(Value::as_object)) {
        for (k, v) in d {
            if !v.as_str().is_some_and(|s| s.trim().is_empty()) {
                base.insert(k.clone(), v.clone());
            }
        }
    }

    let outcome = tokio::task::spawn_blocking(move || {
        let steam_dirs = collect_steam_install_dirs();
        let epic_entries = collect_epic_install_entries();
        let extra_roots = collect_extra_install_roots(&prefs);
        find_candidate_for_config(&cfg, &steam_dirs, &epic_entries, &extra_roots, &app_for_scan)
    })
    .await
    .map_err(|e| e.to_string())?;

    match outcome {
        CandidateOutcome::Found(cand) => {
            if persist && !config_name.is_empty() {
                let prefs2 = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
                if let Ok(existing_cfg) = find_config_by_name(&state.paths, &prefs2, &config_name) {
                    if let Err(err) = persist_candidate_to_config(&state.paths, &existing_cfg, &cand) {
                        return Ok(json!({ "status": "error", "error": err }));
                    }
                    let _ = app.emit("configs:changed", json!({ "source": "executable-finder", "configName": config_name }));
                }
            }
            Ok(json!({
                "status": "found",
                "executable": cand.executable,
                "path": cand.executable,
                "candidate": {
                    "executable": cand.executable,
                    "working_directory": cand.working_directory,
                    "arguments": "",
                    "ownsArguments": false,
                    "process_name": cand.process_name,
                    "score": cand.score,
                }
            }))
        }
        CandidateOutcome::Ambiguous => Ok(json!({ "status": "ambiguous" })),
        CandidateOutcome::NotFound => Ok(json!({ "status": "not_found" })),
        CandidateOutcome::Cancelled => Ok(json!({ "status": "cancelled" })),
    }
}

#[tauri::command]
pub async fn find_all_game_executables(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state.exe_search_cancel.store(false, Ordering::Relaxed);
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let configs = load_configs_from(&paths, &prefs)?;

    let targets: Vec<Value> = configs
        .into_iter()
        .filter(|c| c["blacklisted"].as_bool() != Some(true))
        .filter(|c| {
            let exe = c["executable"].as_str().unwrap_or("").trim();
            exe.is_empty() || !Path::new(exe).is_file()
        })
        .collect();

    let total = targets.len();
    let app_clone = app.clone();

    let summary = tokio::task::spawn_blocking(move || {
        let steam_dirs = collect_steam_install_dirs();
        let epic_entries = collect_epic_install_entries();
        let extra_roots = collect_extra_install_roots(&prefs);

        let mut checked = 0usize;
        let mut updated = 0usize;
        let mut ambiguous = 0usize;
        let mut missing = 0usize;
        let mut errors = 0usize;
        let mut ambiguous_configs: Vec<String> = Vec::new();
        let mut error_configs: Vec<Value> = Vec::new();
        let mut cancelled = false;

        for cfg in &targets {
            if is_search_cancelled(&app_clone) {
                cancelled = true;
                break;
            }
            let cfg_name = cfg["name"].as_str().unwrap_or("").trim().to_string();
            checked += 1;
            let _ = app_clone.emit(
                "executable-finder:progress",
                json!({
                    "mode": "all",
                    "checked": checked,
                    "total": total,
                    "name": cfg_name,
                    "done": false,
                }),
            );

            match find_candidate_for_config(cfg, &steam_dirs, &epic_entries, &extra_roots, &app_clone) {
                CandidateOutcome::Found(cand) => match persist_candidate_to_config(&paths, cfg, &cand) {
                    Ok(()) => updated += 1,
                    Err(err) => {
                        errors += 1;
                        error_configs.push(json!({ "name": cfg_name, "code": err }));
                    }
                },
                CandidateOutcome::Ambiguous => {
                    ambiguous += 1;
                    ambiguous_configs.push(cfg_name);
                }
                CandidateOutcome::NotFound => {
                    missing += 1;
                }
                CandidateOutcome::Cancelled => {
                    cancelled = true;
                    break;
                }
            }
        }

        if updated > 0 {
            let _ = app_clone.emit("configs:changed", json!({ "source": "executable-finder-all" }));
        }

        let status = if cancelled { "cancelled" } else { "complete" };
        let _ = app_clone.emit(
            "executable-finder:progress",
            json!({
                "mode": "all",
                "checked": checked,
                "total": total,
                "done": true,
                "status": status,
            }),
        );

        json!({
            "success": !cancelled,
            "status": status,
            "checked": checked,
            "total": total,
            "updated": updated,
            "matched": updated,
            "ambiguous": ambiguous,
            "missing": missing,
            "errors": errors,
            "ambiguousConfigs": ambiguous_configs,
            "errorConfigs": error_configs,
        })
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(summary)
}

#[tauri::command]
pub fn cancel_executable_search(state: State<'_, AppState>) -> Value {
    state.exe_search_cancel.store(true, Ordering::Relaxed);
    json!({ "success": true })
}

#[tauri::command]
pub fn open_ea_app(payload: Value) -> Value {
    let raw_id = payload
        .as_str()
        .or_else(|| {
            payload
                .get("launchId")
                .or_else(|| payload.get("contentId"))
                .or_else(|| payload.get("offerId"))
                .and_then(Value::as_str)
        })
        .unwrap_or("")
        .trim()
        .to_string();
    if raw_id.is_empty()
        || !raw_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '.' | '_' | ',' | '-'))
    {
        return json!({ "success": false, "error": "invalid-ea-launch-id" });
    }
    let url = format!("origin2://game/launch/?offerIds={raw_id}");
    crate::commands::epic::open_external_url(url)
}

#[tauri::command]
pub async fn resolve_gog_store_url(payload: Value) -> Value {
    let appid = payload
        .as_str()
        .or_else(|| payload.get("appid").and_then(Value::as_str))
        .unwrap_or("")
        .trim()
        .to_string();
    if appid.is_empty() || !appid.chars().all(|c| c.is_ascii_digit()) {
        return json!({ "ok": false, "url": "" });
    }
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("Novium")
        .build()
    {
        Ok(c) => c,
        Err(_) => return json!({ "ok": false, "url": "" }),
    };
    let api_url = format!("https://api.gog.com/products/{appid}");
    if let Ok(resp) = client.get(&api_url).send().await {
        if let Ok(product) = resp.json::<Value>().await {
            if let Some(slug) = product.get("slug").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
                return json!({ "ok": true, "url": format!("https://www.gog.com/en/game/{slug}") });
            }
        }
    }
    json!({ "ok": false, "url": "" })
}

#[tauri::command]
pub fn resolve_playstation_store_url(payload: Value) -> Value {
    let explicit = ["ps_store_url", "psStoreUrl", "playstation_store_url", "playstationStoreUrl"]
        .iter()
        .find_map(|k| payload.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| s.to_ascii_lowercase().starts_with("https://store.playstation.com/"));
    if let Some(u) = explicit {
        return json!({ "ok": true, "url": u });
    }
    let content_id = ["ps_content_id", "psContentId", "content_id", "contentId", "playstation_content_id"]
        .iter()
        .find_map(|k| payload.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if let Some(cid) = content_id {
        return json!({ "ok": true, "url": format!("https://store.playstation.com/en-us/concept/{cid}") });
    }
    json!({ "ok": false, "url": "" })
}

#[tauri::command]
pub fn uplay_steam_appid(_appid: Option<Value>) -> Value {
    Value::Null
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_steam_library_folders_and_appmanifest() {
        let lib_vdf = r#"
"libraryfolders"
{
	"0"
	{
		"path"		"C:\\Program Files (x86)\\Steam"
	}
	"1"
	{
		"path"		"E:\\SteamLibrary"
	}
}
"#;
        let libs = parse_steam_library_paths(lib_vdf);
        assert_eq!(libs.len(), 2);
        assert_eq!(libs[1], PathBuf::from(r"E:\SteamLibrary"));

        let acf = r#"
"AppState"
{
	"appid"		"2358720"
	"name"		"Black Myth: Wukong"
	"installdir"		"BlackMythWukong"
}
"#;
        assert_eq!(
            parse_steam_appmanifest_acf(acf),
            Some(("2358720".to_string(), "BlackMythWukong".to_string()))
        );
    }

    #[test]
    fn scores_shipping_exe_above_crash_handler() {
        let tokens = tokenize_title("Black Myth Wukong");
        let compact = normalize_alnum("Black Myth Wukong");
        let game = Path::new(r"E:\SteamLibrary\steamapps\common\BlackMythWukong\b1\Binaries\Win64\b1-Win64-Shipping.exe");
        let crash = Path::new(r"E:\SteamLibrary\steamapps\common\BlackMythWukong\Engine\Binaries\Win64\CrashReportClient.exe");
        assert!(score_executable(game, &tokens, &compact, "") > 0);
        assert!(score_executable(crash, &tokens, &compact, "") < 0);
    }

    #[test]
    fn rejects_cmd_metacharacters_for_shell_launched_targets() {
        assert!(validate_cmd_launch_input(r"C:\Games\My Game\launch.bat", "").is_ok());
        assert!(validate_cmd_launch_input(r"C:\Games\launch.lnk", "--fullscreen").is_ok());
        assert!(validate_cmd_launch_input(r"C:\Games\evil&calc.exe", "").is_err());
        assert!(validate_cmd_launch_input(r"C:\Games\evil|calc.bat", "").is_err());
        assert!(validate_cmd_launch_input(r"C:\Games\launch.bat", "arg & calc.exe").is_err());
        assert!(validate_cmd_launch_input(r"C:\Games\launch.bat", "100%PATH%").is_err());
        assert!(validate_cmd_launch_input(r"C:\Games\launch.bat", "line1\nline2").is_err());
    }
}
