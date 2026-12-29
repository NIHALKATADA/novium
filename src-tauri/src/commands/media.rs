use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, Prefix};

use serde_json::{json, Map, Value};
use tauri::State;

use crate::app_state::AppState;
use crate::commands::configs::has_path_traversal;
use crate::commands::dashboard::path_to_achmedia_url;
use crate::commands::read_json_safe;
use crate::paths::AppPaths;
use crate::protocol::is_allowed_media_extension;

const SOUND_EXTENSIONS: &[&str] = &["wav", "mp3", "ogg"];

fn has_disallowed_media_components(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    if raw.starts_with("//")
        || raw.starts_with("\\\\")
        || raw.starts_with("/\\")
        || raw.starts_with("\\/")
    {
        return true;
    }

    path.components().any(|component| match component {
        Component::ParentDir => true,
        Component::Prefix(prefix) => !matches!(prefix.kind(), Prefix::Disk(_)),
        _ => false,
    })
}

fn contains_unsafe_control_or_unc(raw: &str) -> bool {
    raw.chars().any(|ch| matches!(ch, '\0' | '\r' | '\n' | '\t'))
        || raw.starts_with("//")
        || raw.starts_with("\\\\")
        || raw.starts_with("/\\")
        || raw.starts_with("\\/")
}

pub fn resolve_icon_url_from(config_path: Option<&str>, rel: Option<&str>) -> String {
    let Some(rel_raw) = rel.map(str::trim).filter(|s| !s.is_empty()) else {
        return String::new();
    };
    if contains_unsafe_control_or_unc(rel_raw)
        || (has_path_traversal(rel_raw) && Path::new(rel_raw).is_relative())
    {
        return String::new();
    }
    if rel_raw.split(['/', '\\']).any(|seg| seg == "..") {
        return String::new();
    }

    let rel_path = Path::new(rel_raw);
    if has_disallowed_media_components(rel_path) {
        return String::new();
    }

    if rel_path.is_absolute() {
        if is_allowed_media_extension(rel_path) && rel_path.is_file() {
            return path_to_achmedia_url(rel_path);
        }
        return String::new();
    }

    let Some(cfg_raw) = config_path.map(str::trim).filter(|s| !s.is_empty()) else {
        return String::new();
    };
    if contains_unsafe_control_or_unc(cfg_raw) || cfg_raw.split(['/', '\\']).any(|seg| seg == "..") {
        return String::new();
    }

    let cfg_path = Path::new(cfg_raw);
    if has_disallowed_media_components(cfg_path) {
        return String::new();
    }
    let base_dir = if cfg_path.is_file() {
        cfg_path.parent().unwrap_or(cfg_path)
    } else {
        cfg_path
    };

    let primary = base_dir.join(rel_path);
    if !has_disallowed_media_components(&primary)
        && is_allowed_media_extension(&primary)
        && primary.is_file()
    {
        return path_to_achmedia_url(&primary);
    }

    let is_steam_settings = base_dir
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.eq_ignore_ascii_case("steam_settings"));
    if !is_steam_settings {
        let steam_settings_fallback = base_dir.join("steam_settings").join(rel_path);
        if !has_disallowed_media_components(&steam_settings_fallback)
            && is_allowed_media_extension(&steam_settings_fallback)
            && steam_settings_fallback.is_file()
        {
            return path_to_achmedia_url(&steam_settings_fallback);
        }
    }

    String::new()
}

fn is_sound_file(path: &Path) -> bool {
    path.is_file()
        && path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|ext| SOUND_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
}

fn collect_sound_dir(dir: &Path, seen_ci: &mut HashSet<String>, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !is_sound_file(&path) {
            continue;
        }
        let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let trimmed = file_name.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen_ci.insert(trimmed.to_ascii_lowercase()) {
            out.push(trimmed.to_string());
        }
    }
}

pub fn list_sound_files(paths: &AppPaths) -> Vec<String> {
    let mut seen_ci = HashSet::new();
    let mut files = Vec::new();

    collect_sound_dir(
        &paths.read_user_data_dir.join("sounds"),
        &mut seen_ci,
        &mut files,
    );
    collect_sound_dir(&paths.sounds_default_dir, &mut seen_ci, &mut files);

    files.sort_by(|a, b| {
        a.to_ascii_lowercase()
            .cmp(&b.to_ascii_lowercase())
            .then_with(|| a.cmp(b))
    });
    files
}

pub fn resolve_sound_path(paths: &AppPaths, file_name: &str) -> String {
    let trimmed = file_name.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("mute")
        || contains_unsafe_control_or_unc(trimmed)
        || has_path_traversal(trimmed)
        || trimmed.contains(['/', '\\', ':'])
    {
        return String::new();
    }

    let user_candidate = paths.read_user_data_dir.join("sounds").join(trimmed);
    if is_sound_file(&user_candidate) {
        return path_to_achmedia_url(&user_candidate);
    }

    let default_candidate = paths.sounds_default_dir.join(trimmed);
    if is_sound_file(&default_candidate) {
        return path_to_achmedia_url(&default_candidate);
    }

    // Backward-compatible extension fallback: if a saved preference still points
    // to a legacy `.wav` filename after bundled sounds were transcoded to `.mp3`/`.ogg`,
    // resolve the matching stem transparently.
    if let Some(stem) = Path::new(trimmed).file_stem().and_then(|s| s.to_str()) {
        for ext in SOUND_EXTENSIONS {
            let alt_name = format!("{stem}.{ext}");
            if alt_name.eq_ignore_ascii_case(trimmed) {
                continue;
            }
            let alt_user = paths.read_user_data_dir.join("sounds").join(&alt_name);
            if is_sound_file(&alt_user) {
                return path_to_achmedia_url(&alt_user);
            }
            let alt_default = paths.sounds_default_dir.join(&alt_name);
            if is_sound_file(&alt_default) {
                return path_to_achmedia_url(&alt_default);
            }
        }
    }

    String::new()
}

fn collect_preset_subdirs(dir: &Path, skip_names: &[&str], seen_ci: &mut HashSet<String>, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::trim) else {
            continue;
        };
        if name.is_empty() || name.starts_with('.') {
            continue;
        }
        if skip_names
            .iter()
            .any(|skip| skip.eq_ignore_ascii_case(name))
        {
            continue;
        }
        if seen_ci.insert(name.to_ascii_lowercase()) {
            out.push(name.to_string());
        }
    }
}

fn sort_names_ci(items: &mut [String]) {
    items.sort_by(|a, b| {
        a.to_ascii_lowercase()
            .cmp(&b.to_ascii_lowercase())
            .then_with(|| a.cmp(b))
    });
}

pub fn scan_presets(paths: &AppPaths) -> Value {
    let mut default_seen = HashSet::new();
    let mut default_presets = Vec::new();
    collect_preset_subdirs(
        &paths.presets_default_dir.join("Default Presets"),
        &[],
        &mut default_seen,
        &mut default_presets,
    );
    collect_preset_subdirs(
        &paths
            .read_user_data_dir
            .join("presets")
            .join("Default Presets"),
        &[],
        &mut default_seen,
        &mut default_presets,
    );

    let mut non_scalable: Vec<String> = Vec::new();
    if cfg!(windows) {
        for native_name in ["Native Windows", "Game Bar Notifications"] {
            if default_seen.insert(native_name.to_ascii_lowercase()) {
                default_presets.push(native_name.to_string());
            }
            non_scalable.push(native_name.to_string());
        }
    }
    sort_names_ci(&mut default_presets);

    let mut user_seen = HashSet::new();
    let mut user_presets = Vec::new();
    collect_preset_subdirs(
        &paths.write_user_data_dir.join("presets").join("Users Presets"),
        &[],
        &mut user_seen,
        &mut user_presets,
    );
    collect_preset_subdirs(
        &paths.presets_default_dir.join("Users Presets"),
        &[],
        &mut user_seen,
        &mut user_presets,
    );
    collect_preset_subdirs(
        &paths.read_user_data_dir.join("presets").join("Users Presets"),
        &[],
        &mut user_seen,
        &mut user_presets,
    );
    collect_preset_subdirs(
        &paths.read_user_data_dir.join("presets"),
        &["Default Presets", "Users Presets", "san"],
        &mut user_seen,
        &mut user_presets,
    );
    sort_names_ci(&mut user_presets);

    let mut scalable_seen = HashSet::new();
    let mut scalable = Vec::new();
    for name in default_presets.iter().chain(user_presets.iter()) {
        if non_scalable
            .iter()
            .any(|ns| ns.eq_ignore_ascii_case(name))
        {
            continue;
        }
        if scalable_seen.insert(name.to_ascii_lowercase()) {
            scalable.push(name.clone());
        }
    }
    sort_names_ci(&mut scalable);

    json!({
        "defaultPresets": default_presets,
        "userPresets": user_presets,
        "scalable": scalable,
        "nonScalable": non_scalable,
        "isStructured": true,
    })
}

pub fn scan_san_presets(paths: &AppPaths) -> Value {
    let primary = paths.read_user_data_dir.join("san-presets");
    let alt = paths.read_user_data_dir.join("presets").join("san");
    let folder = if primary.is_dir() || !alt.is_dir() {
        primary
    } else {
        alt
    };

    let mut seen_ci = HashSet::new();
    let mut presets = Vec::new();
    let write_primary = paths.write_user_data_dir.join("san-presets");
    for scan_dir in [&write_primary, &folder] {
        let Ok(entries) = fs::read_dir(scan_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let candidate_name = if path.is_dir() {
                path.file_name()
                    .and_then(|n| n.to_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && !s.starts_with('.'))
                    .map(str::to_string)
            } else if path.is_file()
                && path
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("san") || e.eq_ignore_ascii_case("json"))
            {
                path.file_stem()
                    .and_then(|n| n.to_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && !s.starts_with('.'))
                    .map(str::to_string)
            } else {
                None
            };

            if let Some(name) = candidate_name {
                if seen_ci.insert(name.to_ascii_lowercase()) {
                    presets.push(name);
                }
            }
        }
    }
    sort_names_ci(&mut presets);

    json!({
        "folder": folder.to_string_lossy(),
        "presets": presets,
    })
}

pub fn read_collections(paths: &AppPaths) -> Result<Value, String> {
    let source = if paths.write_collections_path.is_file() {
        &paths.write_collections_path
    } else {
        &paths.collections_path
    };
    let Some(raw) = read_json_safe(source) else {
        return Ok(json!({ "collections": [] }));
    };

    let list = match raw {
        Value::Object(obj) => obj
            .get("collections")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default(),
        Value::Array(arr) => arr,
        _ => Vec::new(),
    };

    Ok(json!({ "collections": list }))
}

pub fn read_watched_folders(prefs: &Value) -> Vec<Value> {
    let Some(items) = prefs.get("watchedFolders").and_then(Value::as_array) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in items {
        match item {
            Value::String(s) => {
                let trimmed = s.trim();
                if !trimmed.is_empty() {
                    out.push(json!({
                        "path": trimmed,
                        "enabled": true,
                    }));
                }
            }
            Value::Object(obj) => {
                let Some(path) = obj
                    .get("path")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                else {
                    continue;
                };
                let mut normalized = obj.clone();
                normalized.insert("path".to_string(), Value::String(path.to_string()));
                if !normalized.contains_key("enabled") {
                    normalized.insert("enabled".to_string(), Value::Bool(true));
                }
                out.push(Value::Object(normalized));
            }
            _ => {}
        }
    }
    out
}

pub fn read_playtime_totals(paths: &AppPaths) -> Value {
    for candidate in [
        paths.write_user_data_dir.join("playtime-totals.json"),
        paths.write_user_data_dir.join("playtime.json"),
        paths.read_user_data_dir.join("playtime.json"),
        paths.read_user_data_dir.join("playtime-totals.json"),
    ] {
        if let Some(Value::Object(obj)) = read_json_safe(&candidate) {
            if let Some(totals) = obj.get("totals").and_then(Value::as_object) {
                return Value::Object(totals.clone());
            }
            return Value::Object(obj);
        }
    }
    json!({})
}

pub(crate) fn value_as_pos_u64(val: &Value) -> Option<u64> {
    match val {
        Value::Number(n) => n
            .as_u64()
            .or_else(|| n.as_i64().filter(|&i| i > 0).map(|i| i as u64))
            .or_else(|| {
                n.as_f64()
                    .filter(|&f| f.is_finite() && f > 0.0)
                    .map(|f| f.round() as u64)
            })
            .filter(|&v| v > 0),
        Value::String(s) => s
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|&f| f.is_finite() && f > 0.0)
            .map(|f| f.round() as u64)
            .filter(|&v| v > 0),
        _ => None,
    }
}

fn insert_max_ts(merged: &mut Map<String, Value>, name: &str, ts: u64) {
    if ts == 0 {
        return;
    }
    let cur = merged.get(name).and_then(value_as_pos_u64).unwrap_or(0);
    if ts > cur {
        merged.insert(name.to_string(), Value::from(ts));
    }
}

fn extract_entry_last_played(val: &Value) -> Option<u64> {
    if let Some(ts) = value_as_pos_u64(val) {
        return Some(ts);
    }
    val.as_object().and_then(|entry_obj| {
        ["lastPlayed", "last_played", "lastPlayedAt", "updatedAt"]
            .iter()
            .find_map(|k| entry_obj.get(*k).and_then(value_as_pos_u64))
    })
}

pub fn read_playtime_last_played(paths: &AppPaths) -> Value {
    let mut merged = Map::new();

    for candidate in [
        paths.write_user_data_dir.join("playtime-last-played.json"),
        paths.write_user_data_dir.join("playtime.json"),
        paths.write_user_data_dir.join("playtime-totals.json"),
        paths.read_user_data_dir.join("last-played.json"),
        paths.read_user_data_dir.join("playtime-last-played.json"),
        paths.read_user_data_dir.join("playtime.json"),
        paths.read_user_data_dir.join("playtime-totals.json"),
    ] {
        if let Some(Value::Object(obj)) = read_json_safe(&candidate) {
            if let Some(lp) = obj.get("lastPlayed").and_then(Value::as_object) {
                for (name, val) in lp {
                    if let Some(ts) = extract_entry_last_played(val) {
                        insert_max_ts(&mut merged, name, ts);
                    }
                }
            }
            let source = obj
                .get("totals")
                .and_then(Value::as_object)
                .unwrap_or(&obj);
            for (name, val) in source {
                if let Some(ts) = extract_entry_last_played(val) {
                    insert_max_ts(&mut merged, name, ts);
                }
            }
        }
    }

    Value::Object(merged)
}

#[tauri::command]
pub fn resolve_icon_url(
    config_path: Option<String>,
    rel: Option<String>,
    _state: State<'_, AppState>,
) -> String {
    resolve_icon_url_from(config_path.as_deref(), rel.as_deref())
}

#[tauri::command]
pub async fn get_sound_files(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let paths = state.paths.clone();
    tokio::task::spawn_blocking(move || list_sound_files(&paths))
        .await
        .map_err(|e| format!("get_sound_files join failed: {e}"))
}

#[tauri::command]
pub fn get_sound_path(file_name: String, state: State<'_, AppState>) -> String {
    resolve_sound_path(&state.paths, &file_name)
}

#[tauri::command]
pub async fn load_presets(state: State<'_, AppState>) -> Result<Value, String> {
    let paths = state.paths.clone();
    tokio::task::spawn_blocking(move || scan_presets(&paths))
        .await
        .map_err(|e| format!("load_presets join failed: {e}"))
}

#[tauri::command]
pub async fn load_san_presets(state: State<'_, AppState>) -> Result<Value, String> {
    let paths = state.paths.clone();
    tokio::task::spawn_blocking(move || scan_san_presets(&paths))
        .await
        .map_err(|e| format!("load_san_presets join failed: {e}"))
}

#[tauri::command]
pub fn collections_list(state: State<'_, AppState>) -> Result<Value, String> {
    read_collections(&state.paths)
}

#[tauri::command]
pub fn playtime_get_totals(state: State<'_, AppState>) -> Value {
    read_playtime_totals(&state.paths)
}

#[tauri::command]
pub fn playtime_last_played(state: State<'_, AppState>) -> Value {
    read_playtime_last_played(&state.paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::dashboard::path_to_achmedia_url;
    use crate::paths::resolve_app_paths;
    use std::fs;

    #[test]
    fn test_resolve_icon_url_resolves_relative_and_filters_missing_or_traversal() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let cfg_dir = tmp.path().join("game_cfg");
        let img_dir = cfg_dir.join("img");
        fs::create_dir_all(&img_dir).unwrap();

        let icon = img_dir.join("ach1.png");
        fs::write(&icon, b"png").unwrap();

        let secret = tmp.path().join("secret.png");
        fs::write(&secret, b"secret").unwrap();

        let bad_ext = img_dir.join("malware.exe");
        fs::write(&bad_ext, b"mz").unwrap();

        let cfg_str = cfg_dir.to_string_lossy().to_string();
        let resolved = resolve_icon_url_from(Some(&cfg_str), Some("img/ach1.png"));
        assert!(resolved.starts_with("http://achmedia.localhost/"));
        assert_eq!(resolved, path_to_achmedia_url(&icon));

        assert_eq!(
            resolve_icon_url_from(Some(&cfg_str), Some("../../secret.png")),
            ""
        );
        assert_eq!(
            resolve_icon_url_from(Some(&cfg_str), Some("img/malware.exe")),
            ""
        );
        assert_eq!(
            resolve_icon_url_from(Some(&cfg_str), Some(r"\\server\share\a.png")),
            ""
        );
        assert_eq!(
            resolve_icon_url_from(Some(&cfg_str), Some("img/does_not_exist.png")),
            ""
        );
    }

    #[test]
    fn test_load_presets_and_collections_and_sounds() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path().to_path_buf();
        let roaming = root.join("roaming");

        let default_presets_dir = root.join("ui/presets/Default Presets/Modern");
        let user_presets_dir = root.join("ui/presets/Users Presets/CustomGlass");
        let default_sounds_dir = root.join("ui/sounds");
        fs::create_dir_all(&default_presets_dir).unwrap();
        fs::create_dir_all(&user_presets_dir).unwrap();
        fs::create_dir_all(&default_sounds_dir).unwrap();

        let fake_target = root.join("src-tauri/target/debug");
        fs::create_dir_all(&fake_target).unwrap();
        let paths = resolve_app_paths(fake_target, roaming, false);

        fs::create_dir_all(paths.read_user_data_dir.join("sounds")).unwrap();
        let unlock_wav = paths.read_user_data_dir.join("sounds").join("unlock.wav");
        fs::write(&unlock_wav, b"RIFF").unwrap();
        fs::write(default_sounds_dir.join("Steam.wav"), b"RIFF").unwrap();
        fs::write(default_sounds_dir.join("ignore.txt"), b"nope").unwrap();

        fs::write(
            &paths.collections_path,
            r#"{"collections":[{"id":"fav","name":"Favorites","games":["Halo"]}]}"#,
        )
        .unwrap();

        let presets = scan_presets(&paths);
        assert_eq!(presets["isStructured"], true);
        let default_list = presets["defaultPresets"].as_array().unwrap();
        assert!(default_list.iter().any(|v| v == "Modern"));
        let user_list = presets["userPresets"].as_array().unwrap();
        assert!(user_list.iter().any(|v| v == "CustomGlass"));
        assert!(presets["scalable"].as_array().unwrap().iter().any(|v| v == "Modern"));

        let collections = read_collections(&paths).expect("collections_list should succeed");
        let col_arr = collections["collections"].as_array().unwrap();
        assert_eq!(col_arr.len(), 1);
        assert_eq!(col_arr[0]["id"], "fav");

        let sounds = list_sound_files(&paths);
        assert_eq!(sounds, vec!["Steam.wav".to_string(), "unlock.wav".to_string()]);
        assert_eq!(
            resolve_sound_path(&paths, "unlock.wav"),
            path_to_achmedia_url(&unlock_wav)
        );
        // Stem fallback resolves legacy `.wav` preferences to transcoded `.mp3` sounds.
        let ps5_mp3 = default_sounds_dir.join("Playstation5.mp3");
        fs::write(&ps5_mp3, b"ID3").unwrap();
        assert_eq!(
            resolve_sound_path(&paths, "Playstation5.wav"),
            path_to_achmedia_url(&ps5_mp3)
        );
        assert_eq!(resolve_sound_path(&paths, "../secret.wav"), "");
    }

    #[test]
    fn test_san_presets_folders_and_playtime_readers() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path().to_path_buf();
        let fake_target = root.join("src-tauri/target/debug");
        fs::create_dir_all(&fake_target).unwrap();
        let paths = resolve_app_paths(fake_target, root.join("roaming"), false);

        let san_dir = paths.read_user_data_dir.join("san-presets");
        fs::create_dir_all(&san_dir).unwrap();
        fs::write(san_dir.join("Neon.san"), b"zip").unwrap();

        let san = scan_san_presets(&paths);
        assert_eq!(san["folder"], san_dir.to_string_lossy().as_ref());
        assert_eq!(san["presets"], json!(["Neon"]));

        let prefs = json!({
            "watchedFolders": ["C:\\Games\\Steam", { "path": "D:\\Emulators", "enabled": false }, ""]
        });
        let folders = read_watched_folders(&prefs);
        assert_eq!(folders.len(), 2);
        assert_eq!(folders[0]["path"], "C:\\Games\\Steam");
        assert_eq!(folders[0]["enabled"], true);
        assert_eq!(folders[1]["path"], "D:\\Emulators");
        assert_eq!(folders[1]["enabled"], false);

        fs::write(
            paths.read_user_data_dir.join("playtime.json"),
            r#"{"Halo":{"totalMs":12000,"lastPlayed":1700000500}}"#,
        )
        .unwrap();
        let totals = read_playtime_totals(&paths);
        assert_eq!(totals["Halo"]["totalMs"], 12000);
        let lp = read_playtime_last_played(&paths);
        assert_eq!(lp["Halo"], 1700000500);

        fs::remove_file(paths.read_user_data_dir.join("playtime.json")).unwrap();
        fs::write(
            paths.read_user_data_dir.join("playtime-totals.json"),
            r#"{"WUCHANG Fallen Feathers":{"totalMs":39821081,"updatedAt":1796483614048}}"#,
        )
        .unwrap();
        let lp_totals = read_playtime_last_played(&paths);
        assert_eq!(lp_totals["WUCHANG Fallen Feathers"], 1796483614048_u64);
    }
}
