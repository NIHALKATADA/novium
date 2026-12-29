use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use reqwest::Client;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Semaphore;

use crate::app_state::AppState;
use crate::commands::configs::{is_app_blacklisted, load_configs_from, sanitize_config_name};
use crate::commands::prefs::preferences_update;
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;

fn normalize_path_key(raw: &str) -> String {
    raw.trim()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

fn read_string_list(prefs: &Value, key: &str) -> Vec<String> {
    let Some(arr) = prefs.get(key).and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        match item {
            Value::String(s) => {
                let t = s.trim();
                if !t.is_empty() {
                    out.push(t.to_string());
                }
            }
            Value::Object(obj) => {
                if let Some(p) = obj.get("path").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
                    out.push(p.to_string());
                }
            }
            _ => {}
        }
    }
    out
}

pub fn build_watched_folders_payload(prefs: &Value) -> Vec<Value> {
    let blocked: HashSet<String> = read_string_list(prefs, "blockedWatchedFolders")
        .into_iter()
        .map(|s| normalize_path_key(&s))
        .collect();

    let mut out = Vec::new();
    let mut seen = HashSet::new();

    if let Some(items) = prefs.get("watchedFolders").and_then(Value::as_array) {
        for item in items {
            let (raw_path, enabled) = match item {
                Value::String(s) => (s.trim().to_string(), true),
                Value::Object(obj) => (
                    obj.get("path").and_then(Value::as_str).unwrap_or("").trim().to_string(),
                    obj.get("enabled").and_then(Value::as_bool).unwrap_or(true),
                ),
                _ => continue,
            };
            if raw_path.is_empty() {
                continue;
            }
            let key = normalize_path_key(&raw_path);
            if !seen.insert(key.clone()) {
                continue;
            }
            let is_blocked = blocked.contains(&key);
            let exists = Path::new(&raw_path).is_dir();
            out.push(json!({
                "path": raw_path,
                "enabled": enabled && !is_blocked,
                "blocked": is_blocked,
                "exists": exists,
                "missing": !exists,
                "source": "user",
            }));
        }
    }

    for blocked_path in read_string_list(prefs, "blockedWatchedFolders") {
        let key = normalize_path_key(&blocked_path);
        if seen.insert(key) {
            let exists = Path::new(&blocked_path).is_dir();
            out.push(json!({
                "path": blocked_path,
                "enabled": false,
                "blocked": true,
                "exists": exists,
                "missing": !exists,
                "source": "blocked",
            }));
        }
    }

    out
}

#[derive(Debug, Clone)]
struct DiscoveredGame {
    game_dir: PathBuf,
    save_dir: PathBuf,
    schema_dir: Option<PathBuf>,
    appid: String,
    executable: Option<PathBuf>,
}

fn should_skip_scan_dir(name_lc: &str) -> bool {
    matches!(
        name_lc,
        "$recycle.bin"
            | "system volume information"
            | "windows"
            | "windowsapps"
            | "wpsystem"
            | "program files"
            | "program files (x86)"
            | "programdata"
            | "node_modules"
            | "__pycache__"
            | "content"
            | "paks"
            | "shaders"
            | "intermediate"
            | "saved"
            | "assets"
            | "movies"
            | "audio"
            | "sounds"
            | "textures"
            | "datasets"
            | "models"
            | "archives"
            | "academic_ebooks"
            | "game recordings"
            | "steamlibrary"
            | "xboxgames"
            | "launcher"
            | "_commonredist"
            | "msocache"
            | "recovery"
            | "shadercache"
            | "crashdumps"
    ) || name_lc.starts_with('.')
}

fn is_numeric_appid(raw: &str) -> bool {
    let trimmed = raw.trim();
    !trimmed.is_empty() && trimmed.len() <= 12 && trimmed.chars().all(|c| c.is_ascii_digit())
}

fn read_steam_appid_txt(path: &Path) -> Option<String> {
    let txt = fs::read_to_string(path).ok()?;
    let trimmed = txt.trim();
    is_numeric_appid(trimmed).then(|| trimmed.to_string())
}

fn infer_appid_from_save_dir(dir: &Path) -> String {
    for cur in [Some(dir), dir.parent()] {
        let Some(p) = cur else { continue };
        for candidate in [p.join("steam_appid.txt"), p.join("steam_settings").join("steam_appid.txt")] {
            if let Some(id) = read_steam_appid_txt(&candidate) {
                return id;
            }
        }
        if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
            if is_numeric_appid(name) {
                return name.trim().to_string();
            }
        }
    }
    String::new()
}

fn infer_appid_from_ini(ini_path: &Path) -> Option<String> {
    let txt = fs::read_to_string(ini_path).ok()?;
    for line in txt.lines() {
        let trimmed = line.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            let kl = k.trim().to_ascii_lowercase();
            if matches!(kl.as_str(), "appid" | "app_id" | "gameid" | "steamappid") {
                let val = v.trim().trim_matches('"');
                if is_numeric_appid(val) {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

fn resolve_game_root_from_steam_settings(steam_settings_dir: &Path) -> PathBuf {
    let mut cur = steam_settings_dir.parent().unwrap_or(steam_settings_dir);
    for _ in 0..8 {
        let Some(name_lc) = cur
            .file_name()
            .and_then(|n| n.to_str())
            .map(str::to_ascii_lowercase)
        else {
            break;
        };
        let is_wrapper = matches!(
            name_lc.as_str(),
            "win64"
                | "win32"
                | "x64"
                | "x86"
                | "bin"
                | "binaries"
                | "thirdparty"
                | "steamworks"
                | "engine"
                | "platform"
                | "steam"
                | "plugins"
                | "redist"
                | "stats"
        ) || name_lc.starts_with("steamv");
        if !is_wrapper {
            return cur.to_path_buf();
        }
        match cur.parent() {
            Some(parent) if parent.parent().is_some() => cur = parent,
            _ => break,
        }
    }
    steam_settings_dir
        .parent()
        .unwrap_or(steam_settings_dir)
        .to_path_buf()
}

fn find_primary_game_exe(game_dir: &Path, depth: usize) -> Option<PathBuf> {
    if depth > 2 || !game_dir.is_dir() {
        return None;
    }
    let Ok(entries) = fs::read_dir(game_dir) else {
        return None;
    };
    let mut candidates = Vec::new();
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            let nl = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !should_skip_scan_dir(&nl) && nl != "steam_settings" {
                subdirs.push(p);
            }
            continue;
        }
        if p.extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
        {
            let stem_lc = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if matches!(
                stem_lc.as_str(),
                "unins000" | "uninstall" | "crashreportclient" | "unitycrashhandler64" | "unitycrashhandler32"
            ) || stem_lc.contains("prereq")
                || stem_lc.contains("crash")
                || stem_lc.contains("cefsubprocess")
                || stem_lc.contains("dxsetup")
                || stem_lc.contains("vcredist")
                || stem_lc.contains("launcher")
            {
                continue;
            }
            let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            candidates.push((size, p));
        }
    }
    if let Some((_, best)) = candidates.into_iter().max_by_key(|(sz, _)| *sz) {
        return Some(best);
    }
    for sub in subdirs {
        if let Some(found) = find_primary_game_exe(&sub, depth + 1) {
            return Some(found);
        }
    }
    None
}

fn resolve_gse_save_dir(appid: &str, fallback_dir: &Path) -> PathBuf {
    if is_numeric_appid(appid) {
        if let Some(appdata) = dirs::config_dir() {
            let gse_root = appdata.join("GSE Saves");
            let gse_app = gse_root.join(appid);
            if gse_app.is_dir() || gse_root.join("settings").is_dir() {
                return gse_app;
            }
            let goldberg_root = appdata.join("Goldberg SteamEmu Saves");
            let goldberg_app = goldberg_root.join(appid);
            if goldberg_app.is_dir() {
                return goldberg_app;
            }
        }
    }
    fallback_dir.to_path_buf()
}

fn is_official_steam_tree(dir: &Path) -> bool {
    let lc = normalize_path_key(&dir.to_string_lossy());
    lc.contains("\\steamlibrary\\steamapps\\") || lc.contains("\\steam\\steamapps\\")
}

fn discover_unofficial_games_in_folder(
    dir: &Path,
    depth: usize,
    explicit_root: bool,
    out: &mut Vec<DiscoveredGame>,
) {
    discover_unofficial_games_with_max_depth(dir, depth, 9, explicit_root, out);
}

fn discover_unofficial_games_with_max_depth(
    dir: &Path,
    depth: usize,
    max_depth: usize,
    explicit_root: bool,
    out: &mut Vec<DiscoveredGame>,
) {
    if depth > max_depth {
        return;
    }
    let dir_name_lc = dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if depth > 0 && should_skip_scan_dir(&dir_name_lc) {
        return;
    }
    if !explicit_root && is_official_steam_tree(dir) {
        return;
    }

    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    let mut subdirs = Vec::new();
    let mut has_ach_json = false;
    let mut ach_ini_path: Option<PathBuf> = None;

    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            let name_lc = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if name_lc == "steam_settings" {
                let ach_json = p.join("achievements.json");
                let appid_file = p.join("steam_appid.txt");
                let has_emu_marker = p.join("configs.user.ini").is_file()
                    || p.join("configs.app.ini").is_file()
                    || p.join("settings").is_dir()
                    || ach_json.is_file();
                if ach_json.is_file() || (has_emu_marker && appid_file.is_file()) {
                    let appid = read_steam_appid_txt(&appid_file)
                        .or_else(|| read_steam_appid_txt(&dir.join("steam_appid.txt")))
                        .unwrap_or_default();
                    let game_root = resolve_game_root_from_steam_settings(&p);
                    let save_dir = if ach_json.is_file() {
                        p.clone()
                    } else {
                        resolve_gse_save_dir(&appid, &p)
                    };
                    let schema_dir = ach_json.is_file().then(|| p.clone());
                    let executable = find_primary_game_exe(&game_root, 0);
                    out.push(DiscoveredGame {
                        game_dir: game_root,
                        save_dir,
                        schema_dir,
                        appid,
                        executable,
                    });
                    return;
                }
            } else if !should_skip_scan_dir(&name_lc) {
                subdirs.push(p);
            }
        } else if p.is_file() {
            let fname_lc = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if fname_lc == "achievements.json" {
                has_ach_json = true;
            } else if matches!(fname_lc.as_str(), "achievements.ini" | "user_stats.ini") {
                ach_ini_path = Some(p);
            }
        }
    }

    if has_ach_json {
        let appid = infer_appid_from_save_dir(dir);
        let save_dir = dir.to_path_buf();
        let game_dir = resolve_game_root_from_steam_settings(dir);
        out.push(DiscoveredGame {
            game_dir,
            save_dir: save_dir.clone(),
            schema_dir: Some(save_dir),
            appid,
            executable: None,
        });
        return;
    }

    if let Some(ini_path) = ach_ini_path {
        let mut appid = infer_appid_from_save_dir(dir);
        if appid.is_empty() {
            appid = infer_appid_from_ini(&ini_path).unwrap_or_default();
        }
        if is_numeric_appid(&appid) {
            let save_dir = if dir
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.eq_ignore_ascii_case("stats"))
            {
                dir.parent().unwrap_or(dir).to_path_buf()
            } else {
                dir.to_path_buf()
            };
            out.push(DiscoveredGame {
                game_dir: save_dir.clone(),
                save_dir,
                schema_dir: None,
                appid,
                executable: None,
            });
            return;
        }
    }

    for sub in subdirs {
        discover_unofficial_games_with_max_depth(&sub, depth + 1, max_depth, explicit_root, out);
    }
}

pub fn collect_auto_discovery_roots(prefs: &Value) -> Vec<(PathBuf, bool)> {
    let blocked: HashSet<String> = read_string_list(prefs, "blockedWatchedFolders")
        .into_iter()
        .map(|s| normalize_path_key(&s))
        .collect();

    let mut roots: Vec<(PathBuf, bool)> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for item in build_watched_folders_payload(prefs) {
        if item["enabled"].as_bool() == Some(true) && item["blocked"].as_bool() != Some(true) {
            if let Some(p) = item["path"].as_str() {
                let k = normalize_path_key(p);
                if !k.is_empty() && seen.insert(k) {
                    roots.push((PathBuf::from(p), true));
                }
            }
        }
    }

    let mut default_paths: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "windows")]
    {
        default_paths.extend([
            PathBuf::from(r"C:\Users\Public\Documents\Steam\RUNE"),
            PathBuf::from(r"C:\Users\Public\Documents\Steam\CODEX"),
            PathBuf::from(r"C:\Users\Public\Documents\EMPRESS"),
            PathBuf::from(r"C:\Users\Public\Documents\OnlineFix"),
            PathBuf::from(r"C:\Users\Public\Documents\Goldberg SteamEmu Saves"),
            PathBuf::from(r"C:\Games"),
        ]);
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = dirs::home_dir() {
            default_paths.push(home.join("Games"));
            default_paths.push(home.join("Library").join("Application Support").join("GSE Saves"));
            default_paths.push(
                home.join("Library")
                    .join("Application Support")
                    .join("Goldberg SteamEmu Saves"),
            );
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(home) = dirs::home_dir() {
            default_paths.push(home.join("Games"));
            default_paths.push(home.join(".local").join("share").join("GSE Saves"));
            default_paths.push(home.join(".local").join("share").join("Goldberg SteamEmu Saves"));
            default_paths.push(home.join(".local").join("share").join("Steam").join("steamapps").join("compatdata"));
        }
    }
    if let Some(appdata) = dirs::config_dir() {
        default_paths.push(appdata.join("GSE Saves"));
        default_paths.push(appdata.join("Goldberg SteamEmu Saves"));
    }
    if let Some(local_appdata) = dirs::data_local_dir() {
        default_paths.push(local_appdata.join("SKIDROW"));
    }
    #[cfg(target_os = "windows")]
    {
        for letter in b'D'..=b'Z' {
            let drive = format!("{}:\\", letter as char);
            let dp = PathBuf::from(&drive);
            if dp.is_dir() {
                default_paths.push(dp);
            }
        }
    }

    for p in default_paths {
        if !p.is_dir() {
            continue;
        }
        let k = normalize_path_key(&p.to_string_lossy());
        if !k.is_empty() && !blocked.contains(&k) && seen.insert(k) {
            roots.push((p, false));
        }
    }

    roots
}

fn lookup_steamdb_names(paths: &AppPaths, needed_appids: &HashSet<String>) -> HashMap<String, String> {
    let mut out = HashMap::new();
    if needed_appids.is_empty() {
        return out;
    }
    for dir in [&paths.write_user_data_dir, &paths.read_user_data_dir] {
        let db_path = dir.join("steamdb.json");
        if !db_path.is_file() {
            continue;
        }
        let Some(Value::Array(items)) = read_json_safe(&db_path) else {
            continue;
        };
        for item in items {
            let aid = item
                .get("appid")
                .and_then(|v| {
                    v.as_u64()
                        .map(|n| n.to_string())
                        .or_else(|| v.as_str().map(str::to_string))
                })
                .unwrap_or_default();
            if !aid.is_empty() && needed_appids.contains(&aid) {
                if let Some(name) = item
                    .get("name")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    out.entry(aid).or_insert_with(|| name.to_string());
                }
            }
        }
        if out.len() >= needed_appids.len() {
            break;
        }
    }
    out
}

fn scan_and_seed_folder_configs(
    paths: &AppPaths,
    prefs: &Value,
    roots: &[(PathBuf, bool)],
) -> (usize, usize, Vec<String>) {
    let existing = load_configs_from(paths, prefs).unwrap_or_default();
    let mut existing_paths: HashSet<String> = HashSet::new();
    let mut existing_names: HashSet<String> = HashSet::new();
    let mut existing_appids_unofficial: HashSet<String> = HashSet::new();

    for cfg in &existing {
        for key in ["config_path", "save_path"] {
            if let Some(p) = cfg[key].as_str().filter(|s| !s.trim().is_empty()) {
                existing_paths.insert(normalize_path_key(p));
            }
        }
        if let Some(name) = cfg["name"].as_str().filter(|s| !s.trim().is_empty()) {
            existing_names.insert(name.trim().to_ascii_lowercase());
            let sanitized = sanitize_config_name(name);
            if !sanitized.is_empty() {
                existing_names.insert(sanitized.to_ascii_lowercase());
            }
        }
        let aid = cfg["appid"].as_str().unwrap_or("").trim();
        let plat = cfg["platform"].as_str().unwrap_or("").trim().to_ascii_lowercase();
        if !aid.is_empty() && (plat.is_empty() || plat == "steam") {
            existing_appids_unofficial.insert(aid.to_string());
        }
    }

    let tombstones: HashSet<String> = read_json_safe(&paths.write_configs_dir.join(".deleted_configs.json"))
        .and_then(|v| v.as_array().cloned())
        .map(|arr| {
            arr.into_iter()
                .filter_map(|v| v.as_str().map(|s| s.trim().to_ascii_lowercase()))
                .collect()
        })
        .unwrap_or_default();

    let mut discovered = Vec::new();
    for (root, explicit) in roots {
        if root.is_dir() {
            discover_unofficial_games_in_folder(root, 0, *explicit, &mut discovered);
        }
    }

    let needed_appids: HashSet<String> = discovered
        .iter()
        .filter(|d| is_numeric_appid(&d.appid))
        .map(|d| d.appid.clone())
        .collect();
    let steamdb_names = lookup_steamdb_names(paths, &needed_appids);

    let mut created = 0usize;
    let mut skipped = 0usize;
    let mut seeded_names = Vec::new();

    for item in discovered {
        let save_key = normalize_path_key(&item.save_dir.to_string_lossy());
        let game_key = normalize_path_key(&item.game_dir.to_string_lossy());
        if (!save_key.is_empty() && existing_paths.contains(&save_key))
            || (!game_key.is_empty() && existing_paths.contains(&game_key))
        {
            skipped += 1;
            continue;
        }
        if !item.appid.is_empty()
            && (existing_appids_unofficial.contains(&item.appid)
                || is_app_blacklisted(prefs, &item.appid, "steam"))
        {
            skipped += 1;
            continue;
        }

        let display_name = steamdb_names
            .get(&item.appid)
            .cloned()
            .unwrap_or_else(|| {
                item.game_dir
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Game")
                    .to_string()
            });

        let safe_name = sanitize_config_name(&display_name);
        if safe_name.is_empty() {
            continue;
        }
        let stem_lc = safe_name.to_ascii_lowercase();
        if existing_names.contains(&stem_lc) || tombstones.contains(&stem_lc) {
            skipped += 1;
            continue;
        }

        let target_file = paths.write_configs_dir.join(format!("{safe_name}.json"));
        if target_file.exists() || paths.configs_dir.join(format!("{safe_name}.json")).exists() {
            skipped += 1;
            continue;
        }

        let schema_path = item.schema_dir.clone().unwrap_or_else(|| {
            if is_numeric_appid(&item.appid) {
                paths.write_schema_dir.join("steam").join(&item.appid)
            } else {
                item.save_dir.clone()
            }
        });
        let exe_str = item
            .executable
            .as_ref()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let proc_str = item
            .executable
            .as_ref()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();

        let mut obj = Map::new();
        obj.insert("name".to_string(), json!(safe_name));
        obj.insert("displayName".to_string(), json!(display_name));
        obj.insert("appid".to_string(), json!(item.appid));
        obj.insert("platform".to_string(), json!("steam"));
        obj.insert("blacklisted".to_string(), json!(false));
        obj.insert("platinum".to_string(), json!(false));
        obj.insert("native_platinum".to_string(), json!(false));
        obj.insert("config_path".to_string(), json!(schema_path.to_string_lossy().to_string()));
        obj.insert("save_path".to_string(), json!(item.save_dir.to_string_lossy().to_string()));
        obj.insert("executable".to_string(), json!(exe_str));
        obj.insert("arguments".to_string(), json!(""));
        obj.insert("process_name".to_string(), json!(proc_str));
        obj.insert("custom_cover_path".to_string(), json!(""));
        obj.insert("custom_header_path".to_string(), json!(""));
        obj.insert("addedAt".to_string(), json!(chrono::Utc::now().to_rfc3339()));

        if atomic_write_json(&target_file, &Value::Object(obj)).is_ok() {
            existing_names.insert(stem_lc);
            if !save_key.is_empty() {
                existing_paths.insert(save_key);
            }
            if !item.appid.is_empty() {
                existing_appids_unofficial.insert(item.appid);
            }
            seeded_names.push(safe_name);
            created += 1;
        } else {
            skipped += 1;
        }
    }

    (created, skipped, seeded_names)
}

fn steam_icon_candidate_urls(url: &str) -> Vec<String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let mut out = vec![trimmed.to_string()];
    let suffix = trimmed
        .split("/community_assets/images/apps/")
        .nth(1)
        .or_else(|| trimmed.split("/steamcommunity/public/images/apps/").nth(1));
    if let Some(rest) = suffix {
        for base in [
            "https://shared.fastly.steamstatic.com/community_assets/images/apps/",
            "https://shared.akamai.steamstatic.com/community_assets/images/apps/",
            "https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps/",
        ] {
            let candidate = format!("{base}{rest}");
            if !out.iter().any(|existing| existing == &candidate) {
                out.push(candidate);
            }
        }
    }
    out
}

async fn download_steam_icon_if_missing(client: &Client, url: &str, dest: &Path) -> bool {
    if dest.is_file() && fs::metadata(dest).is_ok_and(|m| m.len() > 0) {
        return true;
    }
    for candidate in steam_icon_candidate_urls(url) {
        let Ok(res) = client.get(&candidate).send().await else {
            continue;
        };
        if !res.status().is_success() {
            continue;
        }
        let Ok(bytes) = res.bytes().await else {
            continue;
        };
        if bytes.is_empty() {
            continue;
        }
        if let Some(parent) = dest.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::write(dest, &bytes).is_ok() {
            return true;
        }
    }
    false
}

fn is_emulator_steam_settings_dir(dir: &Path, expected_appid: &str) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let has_marker = dir.join("configs.user.ini").is_file()
        || dir.join("configs.app.ini").is_file()
        || dir.join("steam_appid.txt").is_file()
        || dir.join("settings").is_dir()
        || dir.join("achievements.json").is_file()
        || dir.parent().is_some_and(|p| {
            p.join("steam_api64.dll").is_file()
                || p.join("steam_api.dll").is_file()
                || p.join("steam_api64.rne").is_file()
        });
    if !has_marker {
        return false;
    }
    if !expected_appid.is_empty() {
        let local_appid = read_steam_appid_txt(&dir.join("steam_appid.txt"))
            .or_else(|| dir.parent().and_then(|p| read_steam_appid_txt(&p.join("steam_appid.txt"))));
        if let Some(found) = local_appid {
            return found == expected_appid;
        }
    }
    true
}

fn collect_steam_settings_recursive(
    dir: &Path,
    depth: usize,
    expected_appid: &str,
    out: &mut Vec<PathBuf>,
) {
    if depth > 6 || !dir.is_dir() {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let nl = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if nl == "steam_settings" {
            if is_emulator_steam_settings_dir(&p, expected_appid) && !out.contains(&p) {
                out.push(p);
            }
            continue;
        }
        if should_skip_scan_dir(&nl) || matches!(nl.as_str(), "directx" | "redist" | "vcredist") {
            continue;
        }
        collect_steam_settings_recursive(&p, depth + 1, expected_appid, out);
    }
}

fn is_external_appdata_or_official_root(p: &Path) -> bool {
    let lc = normalize_path_key(&p.to_string_lossy());
    is_official_steam_tree(p)
        || lc.contains("\\appdata\\roaming\\achievements")
        || lc.contains("\\gse saves")
        || lc.contains("\\goldberg steamemu saves")
}

fn walk_to_game_install_root(start_dir: &Path) -> PathBuf {
    let mut cur = start_dir;
    for _ in 0..3 {
        let Some(nl) = cur
            .file_name()
            .and_then(|n| n.to_str())
            .map(str::to_ascii_lowercase)
        else {
            break;
        };
        let is_wrapper = matches!(
            nl.as_str(),
            "win64" | "win32" | "x64" | "x86" | "bin" | "binaries" | "thirdparty" | "steamworks" | "engine" | "platform" | "steam"
        ) || nl.starts_with("steamv");
        if !is_wrapper {
            return cur.to_path_buf();
        }
        match cur.parent() {
            Some(parent) if parent.parent().is_some() => cur = parent,
            _ => break,
        }
    }
    start_dir.to_path_buf()
}

fn find_game_steam_settings_dirs(cfg: &Value, expected_appid: &str) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(exe) = cfg
        .get("executable")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Some(parent) = Path::new(exe).parent() {
            if parent.is_dir() && !is_external_appdata_or_official_root(parent) {
                let root = walk_to_game_install_root(parent);
                if root.is_dir() && !is_external_appdata_or_official_root(&root) && !roots.contains(&root) {
                    roots.push(root);
                }
                if !roots.contains(&parent.to_path_buf()) {
                    roots.push(parent.to_path_buf());
                }
            }
        }
    }
    for key in ["save_path", "config_path"] {
        if let Some(raw) = cfg.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
            let p = PathBuf::from(raw);
            if p.is_dir() && !is_external_appdata_or_official_root(&p) {
                let candidate = if p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.eq_ignore_ascii_case("steam_settings"))
                {
                    p
                } else {
                    p.join("steam_settings")
                };
                if is_emulator_steam_settings_dir(&candidate, expected_appid) && !roots.contains(&candidate) {
                    roots.push(candidate);
                }
            }
        }
    }

    let mut found = Vec::new();
    for root in roots {
        if root
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.eq_ignore_ascii_case("steam_settings"))
        {
            if is_emulator_steam_settings_dir(&root, expected_appid) && !found.contains(&root) {
                found.push(root);
            }
        } else {
            collect_steam_settings_recursive(&root, 0, expected_appid, &mut found);
        }
    }
    found
}

/// Seeds `<game>/.../steam_settings/achievements.json` from the cached schema when missing or empty so GSE/Goldberg records unlocks.
pub fn seed_steam_settings_achievements_if_missing(cfg: &Value, appid: &str, schema_dir: &Path) -> usize {
    let schema_file = schema_dir.join("achievements.json");
    let Some(schema_val) = read_json_safe(&schema_file) else {
        return 0;
    };
    if !schema_val.as_array().is_some_and(|arr| !arr.is_empty()) {
        return 0;
    }

    let mut seeded = 0usize;
    for settings_dir in find_game_steam_settings_dirs(cfg, appid) {
        let dest = settings_dir.join("achievements.json");
        let already_valid = read_json_safe(&dest)
            .and_then(|v| v.as_array().map(|a| !a.is_empty()))
            .unwrap_or(false);
        if already_valid {
            continue;
        }
        if atomic_write_json(&dest, &schema_val).is_ok() {
            seeded += 1;
        }
    }
    seeded
}

pub fn extract_schema_languages(prefs: &Value) -> Vec<String> {
    let mut langs = vec!["english".to_string()];
    if let Some(arr) = prefs.get("schemaLanguages").and_then(Value::as_array) {
        for item in arr {
            if let Some(code) = item.as_str().map(|s| s.trim().to_ascii_lowercase()) {
                if !code.is_empty() && code != "english" && !langs.contains(&code) {
                    langs.push(code);
                }
            }
        }
    }
    langs
}

pub async fn fetch_and_write_steam_schema(
    client: &Client,
    appid: &str,
    dest_dir: &Path,
) -> Result<(usize, Vec<(String, PathBuf)>), String> {
    fetch_and_write_steam_schema_with_langs(client, appid, dest_dir, &["english".to_string()]).await
}

pub async fn fetch_and_write_steam_schema_with_langs(
    client: &Client,
    appid: &str,
    dest_dir: &Path,
    languages: &[String],
) -> Result<(usize, Vec<(String, PathBuf)>), String> {
    let id = appid.trim();
    if !is_numeric_appid(id) {
        return Err("invalid Steam appid".to_string());
    }
    let url = format!(
        "https://api.steampowered.com/IPlayerService/GetGameAchievements/v1/?appid={id}&language=english"
    );
    let res = client.get(&url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("Steam API status {}", res.status().as_u16()));
    }
    let body: Value = res.json().await.map_err(|e| e.to_string())?;
    let rows = body
        .get("response")
        .and_then(|r| r.get("achievements"))
        .and_then(Value::as_array)
        .ok_or_else(|| "missing achievements array".to_string())?;
    if rows.is_empty() {
        return Ok((0, Vec::new()));
    }

    let img_dir = dest_dir.join("img");
    let _ = fs::create_dir_all(&img_dir);
    let mut schema_out = Vec::with_capacity(rows.len());
    let mut pct_out = Vec::with_capacity(rows.len());
    let mut deferred_icons = Vec::new();
    let mut index_by_api = std::collections::HashMap::new();

    for row in rows {
        let api_name = row
            .get("internal_name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if api_name.is_empty() {
            continue;
        }
        let display_name = row
            .get("localized_name")
            .and_then(Value::as_str)
            .unwrap_or(&api_name)
            .to_string();
        let desc = row
            .get("localized_desc")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let hidden = row.get("hidden").and_then(Value::as_bool).unwrap_or(false);
        let icon_file = row
            .get("icon")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let icon_gray_file = row
            .get("icon_gray")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string();

        if let Some(pct) = row
            .get("player_percent_unlocked")
            .and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok())))
        {
            pct_out.push(json!({ "name": api_name, "percent": pct }));
        }

        let mut icon_rel = String::new();
        if !icon_file.is_empty() && !icon_file.contains('/') && !icon_file.contains('\\') {
            icon_rel = format!("img/{icon_file}");
            let dest = img_dir.join(&icon_file);
            let u = format!("https://shared.fastly.steamstatic.com/community_assets/images/apps/{id}/{icon_file}");
            deferred_icons.push((u, dest));
        }

        let mut gray_rel = String::new();
        if !icon_gray_file.is_empty() && !icon_gray_file.contains('/') && !icon_gray_file.contains('\\') {
            gray_rel = format!("img/{icon_gray_file}");
            let dest = img_dir.join(&icon_gray_file);
            let u = format!("https://shared.fastly.steamstatic.com/community_assets/images/apps/{id}/{icon_gray_file}");
            deferred_icons.push((u, dest));
        }

        index_by_api.insert(api_name.clone(), schema_out.len());
        schema_out.push(json!({
            "name": api_name,
            "displayName": { "english": display_name },
            "description": { "english": desc },
            "hidden": if hidden { 1 } else { 0 },
            "icon": icon_rel,
            "icon_gray": if gray_rel.is_empty() { icon_rel } else { gray_rel },
        }));
    }

    for lang in languages {
        let code = lang.trim().to_ascii_lowercase();
        if code.is_empty() || code == "english" {
            continue;
        }
        let lurl = format!(
            "https://api.steampowered.com/IPlayerService/GetGameAchievements/v1/?appid={id}&language={code}"
        );
        let Ok(lres) = client.get(&lurl).send().await else { continue; };
        if !lres.status().is_success() { continue; }
        let Ok(lbody) = lres.json::<Value>().await else { continue; };
        let Some(lrows) = lbody.get("response").and_then(|r| r.get("achievements")).and_then(Value::as_array) else {
            continue;
        };
        for lrow in lrows {
            let api = lrow.get("internal_name").and_then(Value::as_str).unwrap_or("").trim();
            let Some(&idx) = index_by_api.get(api) else { continue; };
            let loc_name = lrow.get("localized_name").and_then(Value::as_str).unwrap_or("").trim();
            let loc_desc = lrow.get("localized_desc").and_then(Value::as_str).unwrap_or("").trim();
            if let Some(obj) = schema_out[idx].as_object_mut() {
                if !loc_name.is_empty() {
                    if let Some(dn) = obj.get_mut("displayName").and_then(Value::as_object_mut) {
                        dn.insert(code.clone(), json!(loc_name));
                    }
                }
                if !loc_desc.is_empty() {
                    if let Some(dc) = obj.get_mut("description").and_then(Value::as_object_mut) {
                        dc.insert(code.clone(), json!(loc_desc));
                    }
                }
            }
        }
    }

    let count = schema_out.len();
    if count == 0 {
        return Ok((0, Vec::new()));
    }
    atomic_write_json(&dest_dir.join("achievements.json"), &Value::Array(schema_out))
        .map_err(|e| e.to_string())?;
    let _ = atomic_write_json(
        &dest_dir.join("achievementpercentages.json"),
        &json!({ "achievementpercentages": { "achievements": pct_out } }),
    );
    Ok((count, deferred_icons))
}

pub fn spawn_steam_icon_downloads(client: Client, deferred_icons: Vec<(String, PathBuf)>) {
    if deferred_icons.is_empty() {
        return;
    }
    let sem = Arc::new(Semaphore::new(16));
    tauri::async_runtime::spawn(async move {
        let mut img_tasks = Vec::with_capacity(deferred_icons.len());
        for (u, dest) in deferred_icons {
            if dest.is_file() && fs::metadata(&dest).is_ok_and(|m| m.len() > 0) {
                continue;
            }
            let c = client.clone();
            let s = Arc::clone(&sem);
            img_tasks.push(tokio::spawn(async move {
                let _permit = s.acquire().await.ok();
                download_steam_icon_if_missing(&c, &u, &dest).await;
            }));
        }
        for t in img_tasks {
            let _ = t.await;
        }
    });
}

/// Fetches missing Steam achievement schemas and percentages for unofficial Steam configs.
pub async fn ensure_steam_schemas_for_configs(
    paths: &AppPaths,
    prefs: &Value,
    target_names: Option<&[String]>,
) -> Vec<String> {
    let configs = load_configs_from(paths, prefs).unwrap_or_default();
    let filter_set: Option<HashSet<String>> = target_names
        .map(|names| names.iter().map(|n| n.to_ascii_lowercase()).collect());

    let mut todo: Vec<(Value, String, PathBuf)> = Vec::new();
    let mut deferred_icons: Vec<(String, PathBuf)> = Vec::new();
    let mut updated_names = Vec::new();
    for cfg in configs {
        let name = cfg.get("name").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if name.is_empty() || cfg.get("blacklisted").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        if let Some(ref set) = filter_set {
            if !set.contains(&name.to_ascii_lowercase()) {
                continue;
            }
        }
        let plat = cfg.get("platform").and_then(Value::as_str).unwrap_or("").trim().to_ascii_lowercase();
        if !plat.is_empty() && plat != "steam" {
            continue;
        }
        let appid = cfg.get("appid").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if !is_numeric_appid(&appid) {
            continue;
        }
        let cfg_path_raw = cfg.get("config_path").and_then(Value::as_str).unwrap_or("").trim();
        let schema_dir = if cfg_path_raw.is_empty() {
            paths.write_schema_dir.join("steam").join(&appid)
        } else {
            PathBuf::from(cfg_path_raw)
        };
        let direct_schema = read_json_safe(&schema_dir.join("achievements.json"))
            .and_then(|v| v.as_array().filter(|a| !a.is_empty()).cloned());
        let nested_schema = if direct_schema.is_none() {
            read_json_safe(&schema_dir.join("steam_settings").join("achievements.json"))
                .and_then(|v| v.as_array().filter(|a| !a.is_empty()).cloned())
        } else {
            None
        };
        if let Some(rows) = direct_schema.as_ref().or(nested_schema.as_ref()) {
            let effective_dir = if direct_schema.is_some() {
                schema_dir.clone()
            } else {
                schema_dir.join("steam_settings")
            };
            for row in rows {
                for key in ["icon", "icon_gray", "icongray"] {
                    let Some(rel) = row.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
                        continue;
                    };
                    let norm_rel = rel.replace('\\', "/");
                    let file_name = norm_rel.rsplit('/').next().unwrap_or("").trim();
                    if file_name.is_empty() || norm_rel.contains("..") || norm_rel.starts_with("http") {
                        continue;
                    }
                    let dest = effective_dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
                    if !dest.is_file() || fs::metadata(&dest).is_ok_and(|m| m.len() == 0) {
                        let url = format!("https://shared.fastly.steamstatic.com/community_assets/images/apps/{appid}/{file_name}");
                        deferred_icons.push((url, dest));
                    }
                }
            }
            if seed_steam_settings_achievements_if_missing(&cfg, &appid, &effective_dir) > 0 {
                updated_names.push(name);
            }
            continue;
        }
        let dest_dir = paths.write_schema_dir.join("steam").join(&appid);
        todo.push((cfg, appid, dest_dir));
    }

    if todo.is_empty() && deferred_icons.is_empty() {
        return updated_names;
    }

    let Ok(client) = Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("Achievements/1.3")
        .build()
    else {
        return updated_names;
    };

    let schema_langs = extract_schema_languages(prefs);
    for (cfg, appid, dest_dir) in todo {
        let name = cfg.get("name").and_then(Value::as_str).unwrap_or("").to_string();
        let Ok((count, icons)) = fetch_and_write_steam_schema_with_langs(&client, &appid, &dest_dir, &schema_langs).await else {
            continue;
        };
        if count == 0 {
            continue;
        }
        deferred_icons.extend(icons);
        let _ = seed_steam_settings_achievements_if_missing(&cfg, &appid, &dest_dir);
        let mut next_cfg = cfg.clone();
        if let Some(obj) = next_cfg.as_object_mut() {
            obj.insert("config_path".to_string(), json!(dest_dir.to_string_lossy()));
        }
        let safe_stem = sanitize_config_name(&name);
        let _ = atomic_write_json(&paths.write_configs_dir.join(format!("{safe_stem}.json")), &next_cfg);
        updated_names.push(name);
    }

    spawn_steam_icon_downloads(client, deferred_icons);

    updated_names
}

/// Discovers newly added unofficial Steam/emulator games and populates missing Steam schemas.
pub async fn sync_unofficial_games_background(app: AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let paths = state.paths.clone();
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let roots = collect_auto_discovery_roots(&prefs);
    let paths_scan = paths.clone();
    let prefs_scan = prefs.clone();
    let (created, _skipped, seeded_names) = tokio::task::spawn_blocking(move || {
        scan_and_seed_folder_configs(&paths_scan, &prefs_scan, &roots)
    })
    .await
    .unwrap_or((0, 0, Vec::new()));

    let schema_updated = ensure_steam_schemas_for_configs(&paths, &prefs, None).await;
    let mut touched = seeded_names;
    for s in schema_updated {
        if !touched.iter().any(|existing| existing.eq_ignore_ascii_case(&s)) {
            touched.push(s);
        }
    }

    // Ensure Steam covers (including hashed store assets) are cached for unofficial Steam games.
    let mut cover_updated = false;
    if let Ok(all_cfgs) = load_configs_from(&paths, &prefs) {
        for cfg in all_cfgs {
            let plat = cfg.get("platform").and_then(Value::as_str).unwrap_or("").trim().to_ascii_lowercase();
            if !plat.is_empty() && plat != "steam" {
                continue;
            }
            let appid = cfg.get("appid").and_then(Value::as_str).unwrap_or("").trim();
            if is_numeric_appid(appid) {
                if crate::commands::artwork::ensure_steam_cover_if_missing(&paths, "steam", appid).await {
                    cover_updated = true;
                }
                if crate::commands::artwork::ensure_steam_hero_if_missing(&paths, "steam", appid).await {
                    cover_updated = true;
                }
            }
        }
    }

    if !touched.is_empty() {
        let _ = crate::commands::dashboard::refresh_summary_entries_on_disk(&paths, &prefs, &touched);
    }
    if created > 0 || !touched.is_empty() || cover_updated {
        let _ = app.emit(
            "configs:changed",
            json!({ "source": "unofficial-auto-sync", "created": created, "updated": touched.len() }),
        );
    }
}

#[tauri::command]
pub fn folders_list(state: State<'_, AppState>) -> Value {
    let prefs = state
        .prefs
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| json!({}));
    json!({
        "ok": true,
        "folders": build_watched_folders_payload(&prefs),
    })
}

#[tauri::command]
pub fn folders_add(dir_path: String, state: State<'_, AppState>) -> Value {
    let trimmed = dir_path.trim().to_string();
    if trimmed.is_empty() || !Path::new(&trimmed).is_dir() {
        return json!({ "ok": false, "errorCode": "folderNotFound", "error": "Folder does not exist." });
    }
    let canonical = fs::canonicalize(&trimmed)
        .ok()
        .map(|p| p.to_string_lossy().trim_start_matches(r"\\?\").to_string())
        .unwrap_or(trimmed);
    let key = normalize_path_key(&canonical);

    let prefs_now = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let blocked: HashSet<String> = read_string_list(&prefs_now, "blockedWatchedFolders")
        .into_iter()
        .map(|s| normalize_path_key(&s))
        .collect();
    if blocked.contains(&key) {
        return json!({
            "ok": false,
            "errorCode": "folderBlocked",
            "folders": build_watched_folders_payload(&prefs_now),
        });
    }

    let mut cur = read_string_list(&prefs_now, "watchedFolders");
    if !cur.iter().any(|p| normalize_path_key(p) == key) {
        cur.push(canonical);
    }
    let updated = preferences_update(json!({ "watchedFolders": cur }), state).unwrap_or(prefs_now);
    json!({
        "ok": true,
        "folders": build_watched_folders_payload(&updated),
    })
}

#[tauri::command]
pub fn folders_remove(dir_path: String, state: State<'_, AppState>) -> Value {
    let key = normalize_path_key(&dir_path);
    if key.is_empty() {
        return json!({ "ok": false, "errorCode": "folderPathInvalid" });
    }
    let prefs_now = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let cur: Vec<String> = read_string_list(&prefs_now, "watchedFolders")
        .into_iter()
        .filter(|p| normalize_path_key(p) != key)
        .collect();
    let updated = preferences_update(json!({ "watchedFolders": cur }), state).unwrap_or(prefs_now);
    json!({
        "ok": true,
        "folders": build_watched_folders_payload(&updated),
    })
}

#[tauri::command]
pub fn folders_block(dir_path: String, state: State<'_, AppState>) -> Value {
    let trimmed = dir_path.trim().to_string();
    let key = normalize_path_key(&trimmed);
    if key.is_empty() {
        return json!({ "ok": false, "errorCode": "folderPathInvalid" });
    }
    let prefs_now = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let mut blocked = read_string_list(&prefs_now, "blockedWatchedFolders");
    if !blocked.iter().any(|p| normalize_path_key(p) == key) {
        blocked.push(trimmed);
    }
    let cur: Vec<String> = read_string_list(&prefs_now, "watchedFolders")
        .into_iter()
        .filter(|p| normalize_path_key(p) != key)
        .collect();
    let updated = preferences_update(
        json!({ "blockedWatchedFolders": blocked, "watchedFolders": cur }),
        state,
    )
    .unwrap_or(prefs_now);
    json!({
        "ok": true,
        "folders": build_watched_folders_payload(&updated),
    })
}

#[tauri::command]
pub fn folders_unblock(dir_path: String, state: State<'_, AppState>) -> Value {
    let trimmed = dir_path.trim().to_string();
    let key = normalize_path_key(&trimmed);
    if key.is_empty() {
        return json!({ "ok": false, "errorCode": "folderPathInvalid" });
    }
    let prefs_now = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let blocked: Vec<String> = read_string_list(&prefs_now, "blockedWatchedFolders")
        .into_iter()
        .filter(|p| normalize_path_key(p) != key)
        .collect();
    let mut cur = read_string_list(&prefs_now, "watchedFolders");
    if Path::new(&trimmed).is_dir() && !cur.iter().any(|p| normalize_path_key(p) == key) {
        cur.push(trimmed);
    }
    let updated = preferences_update(
        json!({ "blockedWatchedFolders": blocked, "watchedFolders": cur }),
        state,
    )
    .unwrap_or(prefs_now);
    json!({
        "ok": true,
        "folders": build_watched_folders_payload(&updated),
    })
}

#[tauri::command]
pub async fn folders_rescan(
    payload: Option<Value>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs_now = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let folders_payload = build_watched_folders_payload(&prefs_now);
    let selected_paths: Option<HashSet<String>> = payload
        .as_ref()
        .and_then(|v| v.get("selectedPaths").and_then(Value::as_array))
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(normalize_path_key)
                .filter(|s| !s.is_empty())
                .collect()
        });

    let roots: Vec<PathBuf> = folders_payload
        .iter()
        .filter(|f| f["enabled"].as_bool() == Some(true) && f["blocked"].as_bool() != Some(true))
        .filter_map(|f| f["path"].as_str())
        .filter(|p| {
            selected_paths
                .as_ref()
                .is_none_or(|set| set.contains(&normalize_path_key(p)))
        })
        .map(PathBuf::from)
        .collect();

    let paths = state.paths.clone();
    let prefs_for_scan = prefs_now.clone();
    let roots_tagged: Vec<(PathBuf, bool)> = if selected_paths.is_some() {
        roots.into_iter().map(|p| (p, true)).collect()
    } else {
        collect_auto_discovery_roots(&prefs_now)
    };
    let (created, skipped, seeded_names) = tokio::task::spawn_blocking(move || {
        scan_and_seed_folder_configs(&paths, &prefs_for_scan, &roots_tagged)
    })
    .await
    .map_err(|e| e.to_string())?;

    let schema_updated = ensure_steam_schemas_for_configs(
        &state.paths,
        &prefs_now,
        if seeded_names.is_empty() { None } else { Some(&seeded_names) },
    )
    .await;
    if !seeded_names.is_empty() || !schema_updated.is_empty() {
        let mut all_touched = seeded_names;
        for s in schema_updated {
            if !all_touched.iter().any(|x| x.eq_ignore_ascii_case(&s)) {
                all_touched.push(s);
            }
        }
        let _ = crate::commands::dashboard::refresh_summary_entries_on_disk(&state.paths, &prefs_now, &all_touched);
    }

    if created > 0 {
        let _ = app.emit("configs:changed", json!({ "source": "folders-rescan", "created": created }));
    }

    Ok(json!({
        "ok": true,
        "created": created,
        "skipped": skipped,
        "folders": folders_payload,
    }))
}

#[tauri::command]
pub async fn generate_auto_configs(
    folder_path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let trimmed = folder_path.trim().to_string();
    let root = PathBuf::from(&trimmed);
    if trimmed.is_empty() || !root.is_dir() {
        return Ok(json!({ "success": false, "message": "Selected folder does not exist." }));
    }

    if let Ok(mut g) = state.generation_progress.lock() {
        *g = Some(json!({
            "active": true,
            "title": "Scanning folder for games",
            "item": trimmed,
            "percent": 20,
        }));
    }
    let _ = app.emit(
        "show-progress",
        json!({ "title": "Scanning folder for games", "item": trimmed, "percent": 20 }),
    );

    let paths = state.paths.clone();
    let prefs_now = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let prefs_for_scan = prefs_now.clone();
    let (created, skipped, seeded_names) = tokio::task::spawn_blocking(move || {
        scan_and_seed_folder_configs(&paths, &prefs_for_scan, &[(root, true)])
    })
    .await
    .map_err(|e| e.to_string())?;

    if !seeded_names.is_empty() {
        let _ = ensure_steam_schemas_for_configs(&state.paths, &prefs_now, Some(&seeded_names)).await;
        let _ = crate::commands::dashboard::refresh_summary_entries_on_disk(&state.paths, &prefs_now, &seeded_names);
    }

    if let Ok(mut g) = state.generation_progress.lock() {
        *g = None;
    }
    let _ = app.emit(
        "show-progress",
        json!({ "title": "Auto-config scan finished", "item": "", "percent": 100, "done": true }),
    );
    if created > 0 {
        let _ = app.emit("configs:changed", json!({ "source": "auto-config", "created": created }));
    }

    Ok(json!({
        "success": true,
        "created": created,
        "skipped": skipped,
        "message": format!("Scan complete: {created} config(s) added, {skipped} already tracked."),
    }))
}

pub fn parse_steam_library_vdf_paths(vdf_text: &str) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for raw_line in vdf_text.lines() {
        let trimmed = raw_line.trim();
        let Some(rest) = trimmed.strip_prefix("\"path\"") else {
            continue;
        };
        let rest = rest.trim();
        let Some(inner) = rest.strip_prefix('"').and_then(|s| s.strip_suffix('"')) else {
            continue;
        };
        let unescaped = inner.replace("\\\\", "\\").trim().to_string();
        if unescaped.is_empty() {
            continue;
        }
        let key = normalize_path_key(&unescaped);
        if seen.insert(key) {
            out.push(PathBuf::from(unescaped));
        }
    }
    out
}

pub fn collect_fast_discovery_roots(prefs: &Value) -> Vec<(PathBuf, bool)> {
    let blocked: HashSet<String> = read_string_list(prefs, "blockedWatchedFolders")
        .into_iter()
        .map(|s| normalize_path_key(&s))
        .collect();

    let mut roots: Vec<(PathBuf, bool)> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for item in build_watched_folders_payload(prefs) {
        if item["enabled"].as_bool() == Some(true) && item["blocked"].as_bool() != Some(true) {
            if let Some(p) = item["path"].as_str() {
                let k = normalize_path_key(p);
                if !k.is_empty() && seen.insert(k) {
                    roots.push((PathBuf::from(p), true));
                }
            }
        }
    }

    let mut default_paths: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "windows")]
    {
        default_paths.extend([
            PathBuf::from(r"C:\Users\Public\Documents\Steam\RUNE"),
            PathBuf::from(r"C:\Users\Public\Documents\Steam\CODEX"),
            PathBuf::from(r"C:\Users\Public\Documents\EMPRESS"),
            PathBuf::from(r"C:\Users\Public\Documents\OnlineFix"),
            PathBuf::from(r"C:\Users\Public\Documents\Goldberg SteamEmu Saves"),
            PathBuf::from(r"C:\Games"),
        ]);
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = dirs::home_dir() {
            default_paths.push(home.join("Games"));
            default_paths.push(home.join("Library").join("Application Support").join("GSE Saves"));
            default_paths.push(
                home.join("Library")
                    .join("Application Support")
                    .join("Goldberg SteamEmu Saves"),
            );
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(home) = dirs::home_dir() {
            default_paths.push(home.join("Games"));
            default_paths.push(home.join(".local").join("share").join("GSE Saves"));
            default_paths.push(home.join(".local").join("share").join("Goldberg SteamEmu Saves"));
        }
    }
    if let Some(appdata) = dirs::config_dir() {
        default_paths.push(appdata.join("GSE Saves"));
        default_paths.push(appdata.join("Goldberg SteamEmu Saves"));
    }
    if let Some(local_appdata) = dirs::data_local_dir() {
        default_paths.push(local_appdata.join("SKIDROW"));
    }

    // Parse Steam libraryfolders.vdf across Windows, macOS, and Linux instead of crawling drives.
    let mut vdf_candidates: Vec<PathBuf> = Vec::new();
    if let Some(steam_root) = crate::commands::accounts::read_steam_root_dir() {
        vdf_candidates.push(steam_root.join("steamapps").join("libraryfolders.vdf"));
    }
    #[cfg(target_os = "windows")]
    {
        vdf_candidates.push(PathBuf::from(r"C:\Program Files (x86)\Steam\steamapps\libraryfolders.vdf"));
        vdf_candidates.push(PathBuf::from(r"C:\Program Files\Steam\steamapps\libraryfolders.vdf"));
    }
    for vdf in vdf_candidates {
        if let Ok(text) = fs::read_to_string(&vdf) {
            for lib_path in parse_steam_library_vdf_paths(&text) {
                default_paths.push(lib_path);
            }
        }
    }

    // Check only well-known top-level game folders on D:\-Z:\ on Windows.
    #[cfg(target_os = "windows")]
    {
        let well_known_subfolders = ["Games", "SteamLibrary", "Epic Games", "GOG Games"];
        for letter in b'D'..=b'Z' {
            let drive = PathBuf::from(format!("{}:\\", letter as char));
            if !drive.is_dir() {
                continue;
            }
            for sub in well_known_subfolders {
                let cand = drive.join(sub);
                if cand.is_dir() {
                    default_paths.push(cand);
                }
            }
        }
    }

    for p in default_paths {
        if !p.is_dir() {
            continue;
        }
        let k = normalize_path_key(&p.to_string_lossy());
        if !k.is_empty() && !blocked.contains(&k) && seen.insert(k) {
            roots.push((p, false));
        }
    }

    roots
}

fn count_existing_configs(paths: &AppPaths) -> usize {
    let mut names = HashSet::new();
    for dir in [&paths.write_configs_dir, &paths.configs_dir] {
        let Ok(rd) = fs::read_dir(dir) else { continue };
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_file() && p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("json")) {
                if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                    names.insert(stem.to_ascii_lowercase());
                }
            }
        }
    }
    names.len()
}

fn has_local_steam_loginusers() -> bool {
    [
        r"C:\Program Files (x86)\Steam\config\loginusers.vdf",
        r"C:\Program Files\Steam\config\loginusers.vdf",
    ]
    .iter()
    .any(|p| Path::new(p).is_file())
}

#[tauri::command]
pub fn boot_onboarding_state(state: State<'_, AppState>) -> Value {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let existing_count = count_existing_configs(&state.paths);
    let completed = prefs
        .get("quickSetupCompleted")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let required = !completed && existing_count == 0;
    let ludusavi_installed = crate::commands::save_backups::find_ludusavi_exe(&prefs).is_some();
    let steam_account_detected = !prefs
        .get("steamOfficialSteamId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .is_empty()
        || has_local_steam_loginusers();
    let epic_connected = !prefs
        .get("epicOfficialAccountId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .is_empty();
    let quick_start_dismissed = prefs
        .get("quickStartDismissed")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let quick_start_completed_steps = prefs
        .get("quickStartCompletedSteps")
        .cloned()
        .unwrap_or_else(|| json!({}));
    let tutorial_completed = prefs
        .get("tutorialCompleted")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    json!({
        "ok": true,
        "required": required,
        "completed": completed,
        "existingConfigCount": existing_count,
        "ludusaviInstalled": ludusavi_installed,
        "steamAccountDetected": steam_account_detected,
        "epicConnected": epic_connected,
        "quickStartDismissed": quick_start_dismissed,
        "quickStartCompletedSteps": quick_start_completed_steps,
        "tutorialCompleted": tutorial_completed,
    })
}

fn collect_signals_for_games(games: &[DiscoveredGame]) -> Vec<String> {
    let mut signals: HashSet<&'static str> = HashSet::new();
    for g in games {
        if g.schema_dir.is_some() {
            signals.insert("achievements-json");
        } else if g.save_dir.join("achievements.ini").is_file() {
            signals.insert("achievements-ini");
        } else if g.save_dir.join("user_stats.ini").is_file() {
            signals.insert("user-stats-ini");
        } else {
            signals.insert("steam-settings");
        }
    }
    let mut out: Vec<String> = signals.into_iter().map(str::to_string).collect();
    out.sort();
    out
}

#[tauri::command]
pub async fn boot_onboarding_discover(
    payload: Option<Value>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let deep_scan = payload
        .as_ref()
        .and_then(|v| v.get("deepScan"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let prefs_now = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let blocked: HashSet<String> = read_string_list(&prefs_now, "blockedWatchedFolders")
        .into_iter()
        .map(|s| normalize_path_key(&s))
        .collect();

    let candidates = tokio::task::spawn_blocking(move || -> Vec<Value> {
        let roots = if deep_scan {
            collect_auto_discovery_roots(&prefs_now)
        } else {
            collect_fast_discovery_roots(&prefs_now)
        };
        let max_depth = if deep_scan { 9 } else { 4 };
        let mut results = Vec::new();
        for (root, explicit) in roots {
            let path_str = root.to_string_lossy().to_string();
            let path_lc = path_str.to_ascii_lowercase();
            let is_blocked = blocked.contains(&normalize_path_key(&path_str));
            let is_steam_lib = is_official_steam_tree(&root)
                || path_lc.contains("steamlibrary")
                || path_lc.ends_with("\\steam");
            if !deep_scan && !explicit && is_steam_lib {
                results.push(json!({
                    "path": path_str,
                    "recommended": true,
                    "blocked": is_blocked,
                    "signals": ["steam-library"],
                    "gameCount": 0,
                }));
                continue;
            }
            let mut found = Vec::new();
            discover_unofficial_games_with_max_depth(&root, 0, max_depth, explicit, &mut found);
            let game_count = found.len();
            if game_count == 0 && !explicit && !is_steam_lib {
                continue;
            }
            let signals = collect_signals_for_games(&found);
            let recommended = game_count > 0 || explicit;
            results.push(json!({
                "path": path_str,
                "recommended": recommended,
                "blocked": is_blocked,
                "signals": signals,
                "gameCount": game_count,
            }));
        }
        results
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(json!({
        "ok": true,
        "deepScan": deep_scan,
        "candidates": candidates,
    }))
}

#[tauri::command]
pub async fn boot_onboarding_apply(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let selected_paths: Vec<String> = payload
        .get("selectedPaths")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && Path::new(s).is_dir())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let preset_opt = payload
        .get("preset")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let auto_backup_opt = payload.get("autoSaveBackupOnExit").and_then(Value::as_bool);

    let prefs_after = {
        let _wlock = state.prefs_write_lock.lock().map_err(|_| "prefs write lock poisoned".to_string())?;
        let mut prefs_guard = state.prefs.lock().map_err(|_| "prefs lock poisoned".to_string())?;

        let mut watched = read_string_list(&prefs_guard, "watchedFolders");
        let mut seen: HashSet<String> = watched.iter().map(|s| normalize_path_key(s)).collect();
        for p in &selected_paths {
            let k = normalize_path_key(p);
            if !k.is_empty() && seen.insert(k) {
                watched.push(p.clone());
            }
        }
        let mut patch = json!({
            "watchedFolders": watched,
            "quickSetupCompleted": true,
        });
        if let Some(preset) = preset_opt {
            patch["preset"] = json!(preset);
        }
        if let Some(auto_backup) = auto_backup_opt {
            patch["autoSaveBackupOnExit"] = json!(auto_backup);
        }
        let _ = crate::commands::prefs::apply_preferences_update(
            &mut prefs_guard,
            patch,
            &state.paths.preferences_write_path,
        )?;
        prefs_guard.clone()
    };

    let paths = state.paths.clone();
    let prefs_for_scan = prefs_after.clone();
    let roots_tagged: Vec<(PathBuf, bool)> = selected_paths
        .iter()
        .map(|s| (PathBuf::from(s), true))
        .collect();

    let (created, skipped, seeded_names) = if roots_tagged.is_empty() {
        (0usize, 0usize, Vec::new())
    } else {
        tokio::task::spawn_blocking(move || {
            scan_and_seed_folder_configs(&paths, &prefs_for_scan, &roots_tagged)
        })
        .await
        .map_err(|e| e.to_string())?
    };

    if created > 0 {
        let _ = app.emit(
            "configs:changed",
            json!({ "source": "quick-setup", "created": created }),
        );
    }

    // Background enrichment: hydrate Steam schemas + dashboard summaries without stalling the UI.
    let bg_enriching = !seeded_names.is_empty();
    if bg_enriching {
        let bg_paths = state.paths.clone();
        let bg_prefs = prefs_after.clone();
        let bg_app = app.clone();
        tokio::spawn(async move {
            let updated = ensure_steam_schemas_for_configs(
                &bg_paths,
                &bg_prefs,
                Some(&seeded_names),
            )
            .await;
            let mut touched = seeded_names;
            for s in updated {
                if !touched.iter().any(|x| x.eq_ignore_ascii_case(&s)) {
                    touched.push(s);
                }
            }
            let _ = crate::commands::dashboard::refresh_summary_entries_on_disk(&bg_paths, &bg_prefs, &touched);
            let _ = bg_app.emit(
                "configs:changed",
                json!({ "source": "quick-setup-enriched", "count": touched.len() }),
            );
        });
    }

    Ok(json!({
        "ok": true,
        "created": created,
        "skipped": skipped,
        "backgroundEnriching": bg_enriching,
    }))
}

#[tauri::command]
pub fn boot_onboarding_skip(state: State<'_, AppState>) -> Result<Value, String> {
    let _wlock = state.prefs_write_lock.lock().map_err(|_| "prefs write lock poisoned".to_string())?;
    let mut prefs_guard = state.prefs.lock().map_err(|_| "prefs lock poisoned".to_string())?;
    let _ = crate::commands::prefs::apply_preferences_update(
        &mut prefs_guard,
        json!({ "quickSetupCompleted": true }),
        &state.paths.preferences_write_path,
    )?;
    Ok(json!({ "ok": true }))
}

#[tauri::command]
pub fn generation_progress_get_active(state: State<'_, AppState>) -> Value {
    state
        .generation_progress
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::resolve_app_paths;

    #[test]
    fn test_folders_list_and_auto_config_seed() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let game_dir = root.join("Games/Hollow Knight");
        fs::create_dir_all(game_dir.join("steam_settings")).unwrap();
        fs::write(game_dir.join("steam_settings/achievements.json"), "[]").unwrap();
        fs::write(game_dir.join("steam_settings/steam_appid.txt"), "367520").unwrap();

        let paths = resolve_app_paths(root.join("res"), root.join("roaming"), false);
        let prefs = json!({
            "watchedFolders": [root.join("Games").to_string_lossy()],
            "blockedWatchedFolders": ["C:\\Windows"]
        });

        let payload = build_watched_folders_payload(&prefs);
        assert_eq!(payload.len(), 2);
        assert_eq!(payload[0]["exists"], true);
        assert_eq!(payload[0]["blocked"], false);
        assert_eq!(payload[1]["blocked"], true);

        let (created, _, _) = scan_and_seed_folder_configs(&paths, &prefs, &[(root.join("Games"), true)]);
        assert_eq!(created, 1);
        assert!(paths.write_configs_dir.join("Hollow Knight.json").is_file());
    }

    #[test]
    fn test_discover_gse_steam_settings_and_ini() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let wukong_settings = root.join("Black-Myth-Wukong/Black Myth Wukong/Engine/Binaries/ThirdParty/Steamworks/Steamv151/Win64/steam_settings");
        fs::create_dir_all(&wukong_settings).unwrap();
        fs::write(wukong_settings.join("steam_appid.txt"), "2358720").unwrap();
        fs::write(wukong_settings.join("configs.user.ini"), "[user::general]\naccount_name=STEAMRIP\n").unwrap();

        let rune_dir = root.join("RUNE/2277560");
        fs::create_dir_all(&rune_dir).unwrap();
        fs::write(rune_dir.join("achievements.ini"), "[SteamAchievements]\n00001=1\n").unwrap();

        let paths = resolve_app_paths(root.join("res"), root.join("roaming"), false);
        let prefs = json!({});
        let (created, _, seeded) = scan_and_seed_folder_configs(
            &paths,
            &prefs,
            &[(root.join("Black-Myth-Wukong"), false), (root.join("RUNE"), false)],
        );
        assert_eq!(created, 2);
        assert!(seeded.iter().any(|s| s == "Black Myth Wukong"));
    }

    #[test]
    fn test_seed_steam_settings_achievements_if_missing_repairs_gse_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let exe_path = root.join("Black Myth Wukong/Black Myth Wukong.exe");
        let steam_settings = root.join("Black Myth Wukong/Engine/Binaries/ThirdParty/Steamworks/Steamv151/Win64/steam_settings");
        fs::create_dir_all(&steam_settings).unwrap();
        fs::write(&exe_path, b"exe").unwrap();
        fs::write(steam_settings.join("steam_appid.txt"), "2358720").unwrap();
        fs::write(steam_settings.join("configs.user.ini"), "[user::general]\naccount_name=Test\n").unwrap();

        let schema_dir = root.join("schema/steam/2358720");
        fs::create_dir_all(&schema_dir).unwrap();
        fs::write(schema_dir.join("achievements.json"), r#"[{"name":"ACH_1"}]"#).unwrap();

        let cfg = json!({
            "name": "Black Myth Wukong",
            "appid": "2358720",
            "executable": exe_path.to_string_lossy(),
            "save_path": root.join("GSE Saves/2358720").to_string_lossy(),
            "config_path": schema_dir.to_string_lossy(),
        });

        let seeded = super::seed_steam_settings_achievements_if_missing(&cfg, "2358720", &schema_dir);
        assert_eq!(seeded, 1);
        assert!(steam_settings.join("achievements.json").is_file());
    }

    #[test]
    fn test_steam_icon_candidate_urls_fallbacks() {
        let legacy = "https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps/4115450/abc.jpg";
        let cands = super::steam_icon_candidate_urls(legacy);
        assert_eq!(cands[0], legacy);
        assert!(cands.iter().any(|u| u == "https://shared.fastly.steamstatic.com/community_assets/images/apps/4115450/abc.jpg"));
        assert!(cands.iter().any(|u| u == "https://shared.akamai.steamstatic.com/community_assets/images/apps/4115450/abc.jpg"));

        let epic = "https://cdn1.epicgames.com/item/foo/icon.png";
        assert_eq!(super::steam_icon_candidate_urls(epic), vec![epic.to_string()]);
    }

    #[test]
    fn test_parse_steam_library_vdf_paths() {
        let sample = r#"
"libraryfolders"
{
    "0"
    {
        "path"		"C:\\Program Files (x86)\\Steam"
        "label"		""
    }
    "1"
    {
        "path"		"D:\\SteamLibrary"
    }
    "2"
    {
        "path"		"d:\\steamlibrary"
    }
}
"#;
        let parsed = parse_steam_library_vdf_paths(sample);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0], PathBuf::from(r"C:\Program Files (x86)\Steam"));
        assert_eq!(parsed[1], PathBuf::from(r"D:\SteamLibrary"));
    }

    #[test]
    fn test_collect_fast_discovery_roots_skips_bare_drive_roots() {
        let roots = collect_fast_discovery_roots(&json!({}));
        for (p, _) in roots {
            let s = p.to_string_lossy();
            let is_bare_drive = s.len() <= 3 && s.ends_with(":\\");
            assert!(!is_bare_drive, "fast discovery should never include bare drive root: {s}");
        }
    }
}
