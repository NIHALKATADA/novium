use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::app_state::AppState;
use crate::commands::prefs::preferences_update;
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;

fn is_invalid_filename_char(ch: char) -> bool {
    ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
}

pub fn has_path_traversal(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed == "."
        || trimmed.starts_with("./")
        || trimmed.starts_with(".\\")
        || trimmed.contains("..")
        || trimmed.starts_with('/')
        || trimmed.starts_with('\\')
        || trimmed.starts_with("//")
        || trimmed.starts_with("\\\\")
    {
        return true;
    }
    let bytes = trimmed.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
}

pub fn sanitize_config_name(raw: &str) -> String {
    let mut cleaned: String = raw
        .chars()
        .filter(|&ch| !is_invalid_filename_char(ch))
        .collect();

    loop {
        let next = cleaned.replace("..", "");
        let trimmed = next.trim().trim_end_matches('.').trim().to_string();
        if trimmed == cleaned {
            cleaned = trimmed;
            break;
        }
        cleaned = trimmed;
    }

    if cleaned == "." || cleaned == ".." {
        String::new()
    } else {
        cleaned
    }
}

fn strip_json_suffix(raw: &str) -> &str {
    let trimmed = raw.trim();
    if trimmed.len() > 5 && trimmed[trimmed.len() - 5..].eq_ignore_ascii_case(".json") {
        &trimmed[..trimmed.len() - 5]
    } else {
        trimmed
    }
}

pub fn resolve_config_json_path(configs_dir: &Path, config_name: &str) -> Option<PathBuf> {
    let trimmed = config_name.trim();
    if trimmed.is_empty() || has_path_traversal(trimmed) {
        return None;
    }

    let safe_stem = sanitize_config_name(strip_json_suffix(trimmed));
    if safe_stem.is_empty() {
        return None;
    }

    let candidate = configs_dir.join(format!("{safe_stem}.json"));
    if candidate.parent() == Some(configs_dir) && candidate.is_file() {
        Some(candidate)
    } else {
        None
    }
}

fn non_empty_string(map: &Map<String, Value>, key: &str) -> Option<String> {
    map.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn value_as_id_string(val: &Value) -> Option<String> {
    match val {
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Value::Number(n) => {
            if let Some(u) = n.as_u64() {
                Some(u.to_string())
            } else {
                n.as_i64().map(|i| i.to_string())
            }
        }
        _ => None,
    }
}

fn extract_appid(map: &Map<String, Value>) -> String {
    ["appid", "appId", "steamAppId"]
        .iter()
        .find_map(|key| map.get(*key).and_then(value_as_id_string))
        .unwrap_or_default()
}

fn parse_config_key_token(token: &str) -> Option<(String, String)> {
    let trimmed = token.trim();
    let (id, plat) = trimmed.split_once("::")?;
    let i = id.trim().to_ascii_lowercase();
    let p = plat.trim().to_ascii_lowercase();
    if i.is_empty() {
        None
    } else {
        Some((p, i))
    }
}

fn parse_blacklist_token(token: &str) -> (String, String) {
    let trimmed = token.trim();
    if let Some((plat, id)) = parse_config_key_token(trimmed) {
        return (plat, id);
    }
    if let Some((plat, id)) = trimmed.split_once(':') {
        let p = plat.trim().to_ascii_lowercase();
        let i = id.trim().to_ascii_lowercase();
        if !p.is_empty() && !i.is_empty() {
            return (p, i);
        }
    }
    (String::new(), trimmed.to_ascii_lowercase())
}

pub fn is_app_blacklisted(prefs: &Value, appid: &str, platform: &str) -> bool {
    let appid_lc = appid.trim().to_ascii_lowercase();
    if appid_lc.is_empty() {
        return false;
    }
    let plat_lc = platform.trim().to_ascii_lowercase();

    if let Some(items) = prefs.get("blacklistedConfigKeys").and_then(Value::as_array) {
        for item in items {
            if let Some(s) = item.as_str() {
                if let Some((item_plat, item_id)) = parse_config_key_token(s) {
                    if item_id == appid_lc && (item_plat.is_empty() || item_plat == plat_lc) {
                        return true;
                    }
                }
            }
        }
    }

    let Some(items) = prefs.get("blacklistedAppIds").and_then(Value::as_array) else {
        return false;
    };

    for item in items {
        match item {
            Value::String(s) => {
                let (item_plat, item_id) = parse_blacklist_token(s);
                if item_id == appid_lc && (item_plat.is_empty() || item_plat == plat_lc) {
                    return true;
                }
            }
            Value::Number(_) => {
                if let Some(item_id) = value_as_id_string(item) {
                    if item_id.to_ascii_lowercase() == appid_lc {
                        return true;
                    }
                }
            }
            Value::Object(obj) => {
                let item_id = ["appid", "appId", "steamAppId", "id"]
                    .iter()
                    .find_map(|k| obj.get(*k).and_then(value_as_id_string))
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                let item_plat = non_empty_string(obj, "platform")
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                if !item_id.is_empty()
                    && item_id == appid_lc
                    && (item_plat.is_empty() || item_plat == plat_lc)
                {
                    return true;
                }
            }
            _ => {}
        }
    }

    false
}

fn ensure_string_field(map: &mut Map<String, Value>, key: &str, default_val: &str) {
    let value = non_empty_string(map, key).unwrap_or_else(|| default_val.to_string());
    map.insert(key.to_string(), Value::String(value));
}

fn ensure_default_field(map: &mut Map<String, Value>, key: &str, default_val: Value) {
    if !map.contains_key(key) || map.get(key).is_some_and(Value::is_null) {
        map.insert(key.to_string(), default_val);
    }
}

fn normalize_config_entry(stem: &str, raw: Option<Value>, prefs: &Value) -> Value {
    let (mut map, corrupt) = match raw {
        Some(Value::Object(m)) => (m, false),
        _ => (Map::new(), true),
    };

    let name = non_empty_string(&map, "name").unwrap_or_else(|| stem.to_string());
    let display_name = non_empty_string(&map, "displayName").unwrap_or_else(|| name.clone());
    let appid = extract_appid(&map);
    let platform = non_empty_string(&map, "platform").unwrap_or_default();
    let config_blacklisted = map
        .get("blacklisted")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let blacklisted = config_blacklisted || is_app_blacklisted(prefs, &appid, &platform);

    map.insert("name".to_string(), Value::String(name));
    map.insert("displayName".to_string(), Value::String(display_name));
    map.insert("appid".to_string(), Value::String(appid));
    map.insert("platform".to_string(), Value::String(platform));
    map.insert("blacklisted".to_string(), Value::Bool(blacklisted));

    ensure_default_field(&mut map, "platinum", Value::Bool(false));
    ensure_default_field(&mut map, "native_platinum", Value::Bool(false));
    ensure_string_field(&mut map, "config_path", "");
    ensure_string_field(&mut map, "save_path", "");
    ensure_string_field(&mut map, "executable", "");
    ensure_default_field(&mut map, "arguments", Value::String(String::new()));
    ensure_string_field(&mut map, "process_name", "");
    ensure_string_field(&mut map, "custom_cover_path", "");
    ensure_string_field(&mut map, "custom_header_path", "");
    if !map.contains_key("addedAt") {
        map.insert("addedAt".to_string(), Value::Null);
    }
    if corrupt {
        map.insert("corrupt".to_string(), Value::Bool(true));
    }

    Value::Object(map)
}

fn sorted_config_files(configs_dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(configs_dir) else {
        return Vec::new();
    };

    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_file()
                && path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        })
        .collect();
    files.sort();
    files
}

fn config_dirs_for_read(paths: &AppPaths) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if paths.write_configs_dir != paths.configs_dir {
        dirs.push(paths.write_configs_dir.clone());
    }
    dirs.push(paths.configs_dir.clone());
    dirs
}

fn deleted_tombstones_path(paths: &AppPaths) -> PathBuf {
    paths.write_configs_dir.join(".deleted_configs.json")
}

fn read_deleted_tombstones(paths: &AppPaths) -> HashSet<String> {
    if paths.write_configs_dir == paths.configs_dir {
        return HashSet::new();
    }
    let Some(Value::Array(items)) = read_json_safe(&deleted_tombstones_path(paths)) else {
        return HashSet::new();
    };
    items
        .into_iter()
        .filter_map(|v| v.as_str().map(|s| s.trim().to_ascii_lowercase()))
        .filter(|s| !s.is_empty())
        .collect()
}

fn write_deleted_tombstones(paths: &AppPaths, tombstones: &HashSet<String>) {
    if paths.write_configs_dir == paths.configs_dir {
        return;
    }
    let mut sorted: Vec<String> = tombstones.iter().cloned().collect();
    sorted.sort();
    let _ = atomic_write_json(&deleted_tombstones_path(paths), &json!(sorted));
}

pub fn load_configs_from(paths: &AppPaths, prefs: &Value) -> Result<Vec<Value>, String> {
    let mut configs = Vec::new();
    let mut seen_stems: HashSet<String> = HashSet::new();
    let tombstones = read_deleted_tombstones(paths);

    for dir in config_dirs_for_read(paths) {
        for path in sorted_config_files(&dir) {
            let Some(stem) = path
                .file_stem()
                .and_then(|s| s.to_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let stem_lc = stem.to_ascii_lowercase();
            if tombstones.contains(&stem_lc) || !seen_stems.insert(stem_lc) {
                continue;
            }

            let raw = read_json_safe(&path);
            configs.push(normalize_config_entry(stem, raw, prefs));
        }
    }

    configs.sort_by(|a, b| {
        let a_disp = a["displayName"].as_str().unwrap_or("").to_ascii_lowercase();
        let b_disp = b["displayName"].as_str().unwrap_or("").to_ascii_lowercase();
        let a_name = a["name"].as_str().unwrap_or("").to_ascii_lowercase();
        let b_name = b["name"].as_str().unwrap_or("").to_ascii_lowercase();
        a_disp.cmp(&b_disp).then_with(|| a_name.cmp(&b_name))
    });

    Ok(configs)
}

fn matches_needle(candidate: &str, needle_raw: &str, needle_sanitized: &str) -> bool {
    let cand_lc = candidate.trim().to_ascii_lowercase();
    if cand_lc.is_empty() {
        return false;
    }
    if cand_lc == needle_raw {
        return true;
    }
    if !needle_sanitized.is_empty() {
        let cand_sanitized = sanitize_config_name(candidate).to_ascii_lowercase();
        if !cand_sanitized.is_empty() && cand_sanitized == needle_sanitized {
            return true;
        }
    }
    false
}

pub fn find_config_by_name(paths: &AppPaths, prefs: &Value, name: &str) -> Result<Value, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Config name cannot be empty".to_string());
    }
    if has_path_traversal(trimmed) {
        return Err("Invalid config name".to_string());
    }
    let tombstones = read_deleted_tombstones(paths);

    for dir in config_dirs_for_read(paths) {
        if let Some(exact_path) = resolve_config_json_path(&dir, trimmed) {
            let stem = exact_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(trimmed);
            if tombstones.contains(&stem.to_ascii_lowercase()) {
                continue;
            }
            let raw = read_json_safe(&exact_path)
                .filter(Value::is_object)
                .ok_or_else(|| format!("Failed to parse config JSON: {stem}"))?;
            return Ok(normalize_config_entry(stem, Some(raw), prefs));
        }
    }

    let needle_raw = trimmed.to_ascii_lowercase();
    let needle_sanitized = sanitize_config_name(strip_json_suffix(trimmed)).to_ascii_lowercase();

    for dir in config_dirs_for_read(paths) {
        for path in sorted_config_files(&dir) {
            let Some(stem) = path
                .file_stem()
                .and_then(|s| s.to_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            if tombstones.contains(&stem.to_ascii_lowercase()) {
                continue;
            }
            let file_name = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or_default();

            let Some(Value::Object(obj)) = read_json_safe(&path) else {
                continue;
            };

            let obj_name = non_empty_string(&obj, "name").unwrap_or_default();
            let obj_display = non_empty_string(&obj, "displayName").unwrap_or_default();
            let obj_appid = extract_appid(&obj);

            let matched = matches_needle(stem, &needle_raw, &needle_sanitized)
                || matches_needle(file_name, &needle_raw, &needle_sanitized)
                || matches_needle(&obj_name, &needle_raw, &needle_sanitized)
                || matches_needle(&obj_display, &needle_raw, &needle_sanitized)
                || (!obj_appid.is_empty() && obj_appid.to_ascii_lowercase() == needle_raw);

            if matched {
                return Ok(normalize_config_entry(stem, Some(Value::Object(obj)), prefs));
            }
        }
    }

    Err(format!("Config not found: {trimmed}"))
}

pub fn collect_blacklist(paths: &AppPaths, prefs: &Value) -> Result<Vec<Value>, String> {
    let configs = load_configs_from(paths, prefs)?;
    let mut entries: Vec<Value> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    if let Some(items) = prefs.get("blacklistedConfigKeys").and_then(Value::as_array) {
        for item in items {
            let Some((platform, appid)) = item.as_str().and_then(parse_config_key_token) else {
                continue;
            };
            let matching_cfg = configs.iter().find(|cfg| {
                let cfg_id = cfg["appid"].as_str().unwrap_or("").to_ascii_lowercase();
                let cfg_plat = cfg["platform"].as_str().unwrap_or("").to_ascii_lowercase();
                cfg_id == appid && (platform.is_empty() || cfg_plat == platform)
            });
            let resolved_plat = if !platform.is_empty() {
                platform
            } else {
                matching_cfg
                    .and_then(|c| c["platform"].as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase()
            };
            let resolved_name = matching_cfg
                .and_then(|c| c["displayName"].as_str().or_else(|| c["name"].as_str()))
                .unwrap_or("")
                .to_string();
            let id_key = if resolved_plat.is_empty() {
                appid.clone()
            } else {
                format!("{resolved_plat}:{appid}")
            };
            if seen.insert(id_key.clone()) {
                entries.push(json!({
                    "id": id_key,
                    "appid": appid,
                    "platform": resolved_plat,
                    "name": resolved_name,
                }));
            }
        }
    }

    if let Some(items) = prefs.get("blacklistedAppIds").and_then(Value::as_array) {
        for item in items {
            let (platform, appid, explicit_name) = match item {
                Value::String(s) => {
                    let (p, i) = parse_blacklist_token(s);
                    (p, i, String::new())
                }
                Value::Number(_) => (
                    String::new(),
                    value_as_id_string(item).unwrap_or_default().to_ascii_lowercase(),
                    String::new(),
                ),
                Value::Object(obj) => {
                    let i = ["appid", "appId", "steamAppId", "id"]
                        .iter()
                        .find_map(|k| obj.get(*k).and_then(value_as_id_string))
                        .unwrap_or_default()
                        .to_ascii_lowercase();
                    let p = non_empty_string(obj, "platform")
                        .unwrap_or_default()
                        .to_ascii_lowercase();
                    let n = non_empty_string(obj, "name")
                        .or_else(|| non_empty_string(obj, "displayName"))
                        .unwrap_or_default();
                    (p, i, n)
                }
                _ => continue,
            };

            if appid.is_empty() {
                continue;
            }

            let matching_cfg = configs.iter().find(|cfg| {
                let cfg_id = cfg["appid"].as_str().unwrap_or("").to_ascii_lowercase();
                let cfg_plat = cfg["platform"].as_str().unwrap_or("").to_ascii_lowercase();
                cfg_id == appid && (platform.is_empty() || cfg_plat == platform)
            });

            let resolved_plat = if !platform.is_empty() {
                platform
            } else {
                matching_cfg
                    .and_then(|c| c["platform"].as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase()
            };
            let resolved_name = if !explicit_name.is_empty() {
                explicit_name
            } else {
                matching_cfg
                    .and_then(|c| c["displayName"].as_str().or_else(|| c["name"].as_str()))
                    .unwrap_or("")
                    .to_string()
            };
            let id_key = if resolved_plat.is_empty() {
                appid.clone()
            } else {
                format!("{resolved_plat}:{appid}")
            };

            if seen.insert(id_key.clone()) {
                entries.push(json!({
                    "id": id_key,
                    "appid": appid,
                    "platform": resolved_plat,
                    "name": resolved_name,
                }));
            }
        }
    }

    for cfg in configs {
        if cfg["blacklisted"].as_bool() != Some(true) {
            continue;
        }
        let appid = cfg["appid"].as_str().unwrap_or("").trim().to_ascii_lowercase();
        let platform = cfg["platform"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let display_name = cfg["displayName"]
            .as_str()
            .or_else(|| cfg["name"].as_str())
            .unwrap_or("")
            .to_string();

        let id_key = if !appid.is_empty() && !platform.is_empty() {
            format!("{platform}:{appid}")
        } else if !appid.is_empty() {
            appid.clone()
        } else {
            format!("name:{}", display_name.to_ascii_lowercase())
        };

        if seen.insert(id_key.clone()) {
            entries.push(json!({
                "id": id_key,
                "appid": appid,
                "platform": platform,
                "name": display_name,
            }));
        }
    }

    Ok(entries)
}

pub fn select_active_config_in_state(state: &AppState, payload: &Value) -> Result<Value, String> {
    let raw_name = match payload {
        Value::String(s) => Some(s.trim()),
        Value::Object(map) => map
            .get("configName")
            .or_else(|| map.get("name"))
            .and_then(Value::as_str)
            .map(str::trim),
        _ => None,
    }
    .filter(|s| !s.is_empty())
    .ok_or_else(|| "Missing config name".to_string())?;

    if has_path_traversal(raw_name) {
        return Err("Invalid config name".to_string());
    }

    let mut guard = state
        .active_config
        .lock()
        .map_err(|_| "failed to lock active config state".to_string())?;
    *guard = Some(raw_name.to_string());

    Ok(json!({
        "success": true,
        "configName": raw_name,
    }))
}

pub fn clear_active_config_in_state(state: &AppState) -> Result<(), String> {
    let mut guard = state
        .active_config
        .lock()
        .map_err(|_| "failed to lock active config state".to_string())?;
    *guard = None;
    Ok(())
}

pub fn get_active_config_in_state(state: &AppState) -> Option<String> {
    state.active_config.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
pub async fn load_configs(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    let paths = state.paths.clone();
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    tokio::task::spawn_blocking(move || load_configs_from(&paths, &prefs))
        .await
        .map_err(|e| format!("load_configs join failed: {e}"))?
}

#[tauri::command]
pub fn get_config_by_name(name: String, state: State<'_, AppState>) -> Result<Value, String> {
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    find_config_by_name(&state.paths, &prefs, &name)
}

#[tauri::command]
pub fn blacklist_list(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    collect_blacklist(&state.paths, &prefs)
}

#[tauri::command]
pub fn check_executable_exists(exe_path: String) -> bool {
    let trimmed = exe_path.trim();
    if trimmed.is_empty() {
        return false;
    }
    Path::new(trimmed).is_file()
}

#[tauri::command]
pub fn config_select_active(payload: Value, state: State<'_, AppState>) -> Result<Value, String> {
    select_active_config_in_state(&state, &payload)
}

#[tauri::command]
pub fn config_clear_active(state: State<'_, AppState>) -> Result<(), String> {
    clear_active_config_in_state(&state)
}

#[tauri::command]
pub fn config_get_active_selection(state: State<'_, AppState>) -> Option<String> {
    get_active_config_in_state(&state)
}

pub fn write_config_preserving_fields(paths: &AppPaths, incoming: &Value) -> Result<Value, String> {
    let obj = incoming
        .as_object()
        .ok_or_else(|| "Config payload must be an object".to_string())?;
    let raw_name = obj
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Config name is required".to_string())?;
    if has_path_traversal(raw_name) {
        return Err("Invalid config name".to_string());
    }
    let safe_name = sanitize_config_name(strip_json_suffix(raw_name));
    if safe_name.is_empty() {
        return Err("Invalid config name".to_string());
    }

    let mut base = Map::new();
    for dir in config_dirs_for_read(paths) {
        if let Some(existing_path) = resolve_config_json_path(&dir, &safe_name) {
            if let Some(Value::Object(prev)) = read_json_safe(&existing_path) {
                base = prev;
            }
            break;
        }
    }

    for (k, v) in obj {
        base.insert(k.clone(), v.clone());
    }
    base.insert("name".to_string(), Value::String(safe_name.clone()));
    if base
        .get("displayName")
        .and_then(Value::as_str)
        .is_none_or(|s| s.trim().is_empty())
    {
        base.insert("displayName".to_string(), Value::String(safe_name.clone()));
    }
    if !base.contains_key("addedAt") || base.get("addedAt").is_some_and(Value::is_null) {
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        base.insert("addedAt".to_string(), json!(now_ms));
    }

    let mut tombstones = read_deleted_tombstones(paths);
    if tombstones.remove(&safe_name.to_ascii_lowercase()) {
        write_deleted_tombstones(paths, &tombstones);
    }

    let target = paths.write_configs_dir.join(format!("{safe_name}.json"));
    let value = Value::Object(base);
    atomic_write_json(&target, &value).map_err(|e| e.to_string())?;
    Ok(value)
}

#[tauri::command]
pub fn save_config(
    config: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    match write_config_preserving_fields(&state.paths, &config) {
        Ok(saved) => {
            let name = saved["name"].as_str().unwrap_or("").to_string();
            let _ = app.emit("configs:changed", json!({ "configName": name, "action": "save" }));
            json!({
                "success": true,
                "config": saved,
                "message": "Config saved successfully.",
            })
        }
        Err(err) => json!({ "success": false, "message": err, "error": err }),
    }
}

#[tauri::command]
pub fn rename_and_save_config(
    old_name: String,
    new_config: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let safe_old = sanitize_config_name(strip_json_suffix(&old_name));
    if safe_old.is_empty() || has_path_traversal(&old_name) {
        return json!({ "success": false, "message": "Invalid previous config name." });
    }
    let saved = match write_config_preserving_fields(&state.paths, &new_config) {
        Ok(s) => s,
        Err(err) => return json!({ "success": false, "message": err }),
    };
    let safe_new = saved["name"].as_str().unwrap_or("").to_string();
    if !safe_old.eq_ignore_ascii_case(&safe_new) {
        let old_write = state.paths.write_configs_dir.join(format!("{safe_old}.json"));
        if old_write.is_file() {
            let _ = fs::remove_file(&old_write);
        }
        if state.paths.write_configs_dir != state.paths.configs_dir
            && state.paths.configs_dir.join(format!("{safe_old}.json")).is_file()
        {
            let mut tombstones = read_deleted_tombstones(&state.paths);
            tombstones.insert(safe_old.to_ascii_lowercase());
            write_deleted_tombstones(&state.paths, &tombstones);
        }
        if let Ok(mut guard) = state.active_config.lock() {
            if guard.as_deref().is_some_and(|s| s.eq_ignore_ascii_case(&safe_old)) {
                *guard = Some(safe_new.clone());
            }
        }
    }
    let _ = app.emit("configs:changed", json!({ "configName": safe_new, "oldName": safe_old, "action": "rename" }));
    json!({
        "success": true,
        "config": saved,
        "message": "Config saved successfully.",
    })
}

#[tauri::command]
pub fn delete_config(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let raw_name = payload
        .as_str()
        .map(str::to_string)
        .or_else(|| payload.get("configName").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_default();
    let safe_name = sanitize_config_name(strip_json_suffix(&raw_name));
    if safe_name.is_empty() || has_path_traversal(&raw_name) {
        return json!({ "success": false, "error": "Invalid config name." });
    }

    let delete_extras = payload.get("deleteExtras").and_then(Value::as_bool).unwrap_or(false);
    let write_cfg = state.paths.write_configs_dir.join(format!("{safe_name}.json"));
    if write_cfg.is_file() {
        let _ = fs::remove_file(&write_cfg);
    }
    if state.paths.write_configs_dir != state.paths.configs_dir
        && state.paths.configs_dir.join(format!("{safe_name}.json")).is_file()
    {
        let mut tombstones = read_deleted_tombstones(&state.paths);
        tombstones.insert(safe_name.to_ascii_lowercase());
        write_deleted_tombstones(&state.paths, &tombstones);
    }

    if delete_extras {
        if let Ok(entries) = fs::read_dir(&state.paths.write_ach_cache_dir) {
            let prefix_lc = format!("{}_", safe_name.to_ascii_lowercase());
            let exact_lc = format!("{}.json", safe_name.to_ascii_lowercase());
            for entry in entries.flatten() {
                let fname = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if fname == exact_lc || fname.starts_with(&prefix_lc) {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }

    if let Ok(mut guard) = state.active_config.lock() {
        if guard.as_deref().is_some_and(|s| s.eq_ignore_ascii_case(&safe_name)) {
            *guard = None;
        }
    }
    let _ = app.emit("configs:changed", json!({ "configName": safe_name, "action": "delete" }));
    json!({ "success": true, "warnings": [] })
}

#[tauri::command]
pub fn config_blacklist(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs_now = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let remove_flag = payload.get("remove").and_then(Value::as_bool) == Some(true)
        || payload.get("action").and_then(Value::as_str) == Some("remove");
    let raw_name = payload
        .get("configName")
        .or_else(|| payload.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();

    let cfg_opt = if !raw_name.is_empty() {
        find_config_by_name(&state.paths, &prefs_now, raw_name).ok()
    } else {
        None
    };

    let appid = payload
        .get("appid")
        .and_then(value_as_id_string)
        .or_else(|| cfg_opt.as_ref().and_then(|c| c["appid"].as_str()).map(str::to_string))
        .unwrap_or_default()
        .trim()
        .to_string();
    let platform = payload
        .get("platform")
        .and_then(Value::as_str)
        .or_else(|| cfg_opt.as_ref().and_then(|c| c["platform"].as_str()))
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();

    let mut app_ids: Vec<String> = prefs_now
        .get("blacklistedAppIds")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(value_as_id_string).collect())
        .unwrap_or_default();
    let mut config_keys: Vec<String> = prefs_now
        .get("blacklistedConfigKeys")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();

    let scope = payload
        .get("scope")
        .and_then(Value::as_str)
        .unwrap_or(if !platform.is_empty() { "platform" } else { "global" })
        .trim()
        .to_ascii_lowercase();

    if !appid.is_empty() {
        let cfg_key = if !platform.is_empty() {
            format!("{appid}::{platform}")
        } else {
            String::new()
        };
        if remove_flag {
            app_ids.retain(|id| !id.eq_ignore_ascii_case(&appid));
            if !cfg_key.is_empty() {
                config_keys.retain(|k| !k.eq_ignore_ascii_case(&cfg_key));
            } else {
                let prefix = format!("{}::", appid.to_ascii_lowercase());
                config_keys.retain(|k| !k.to_ascii_lowercase().starts_with(&prefix));
            }
        } else if scope == "platform" && !cfg_key.is_empty() {
            if !config_keys.iter().any(|k| k.eq_ignore_ascii_case(&cfg_key)) {
                config_keys.push(cfg_key);
            }
        } else if !app_ids.iter().any(|id| id.eq_ignore_ascii_case(&appid)) {
            app_ids.push(appid.clone());
        }
    }

    if let Some(mut cfg) = cfg_opt {
        if let Some(obj) = cfg.as_object_mut() {
            obj.insert("blacklisted".to_string(), Value::Bool(!remove_flag));
        }
        let _ = write_config_preserving_fields(&state.paths, &cfg);
    }

    let paths = state.paths.clone();
    let updated_prefs = preferences_update(
        json!({
            "blacklistedAppIds": app_ids,
            "blacklistedConfigKeys": config_keys,
        }),
        state,
    )?;
    let list = collect_blacklist(&paths, &updated_prefs)?;
    let _ = app.emit("configs:changed", json!({ "action": "blacklist" }));
    Ok(json!({
        "success": true,
        "blacklist": list,
        "blacklistPayload": {
            "appids": updated_prefs["blacklistedAppIds"],
            "configKeys": updated_prefs["blacklistedConfigKeys"],
            "entries": list,
        }
    }))
}

#[tauri::command]
pub fn blacklist_add_manual(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let raw_list: Vec<String> = match payload.get("appids") {
        Some(Value::Array(arr)) => arr.iter().filter_map(value_as_id_string).collect(),
        Some(Value::String(s)) => s
            .split(|c: char| c.is_whitespace() || c == ',' || c == ';')
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string)
            .collect(),
        _ => Vec::new(),
    };
    if raw_list.len() > 500 {
        return Ok(json!({
            "success": false,
            "errorCode": "tooManyAppIds",
            "error": "A maximum of 500 AppIDs can be added at once.",
            "limit": 500,
        }));
    }

    let prefs_now = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let mut existing: Vec<String> = prefs_now
        .get("blacklistedAppIds")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(value_as_id_string).collect())
        .unwrap_or_default();
    let mut added = Vec::new();
    let mut duplicates = Vec::new();
    for id in raw_list {
        if existing.iter().any(|e| e.eq_ignore_ascii_case(&id)) {
            duplicates.push(id);
        } else {
            existing.push(id.clone());
            added.push(id);
        }
    }
    let paths = state.paths.clone();
    let updated = preferences_update(json!({ "blacklistedAppIds": existing }), state)?;
    let list = collect_blacklist(&paths, &updated)?;
    let _ = app.emit("configs:changed", json!({ "action": "blacklist-add" }));
    Ok(json!({
        "success": true,
        "added": added,
        "duplicates": duplicates,
        "blacklistPayload": {
            "appids": updated["blacklistedAppIds"],
            "configKeys": updated["blacklistedConfigKeys"],
            "entries": list,
        }
    }))
}

#[tauri::command]
pub fn blacklist_reset(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    let paths = state.paths.clone();
    let updated = preferences_update(
        json!({
            "blacklistedAppIds": [],
            "blacklistedConfigKeys": [],
        }),
        state,
    )?;
    let _ = app.emit("configs:changed", json!({ "action": "blacklist-reset" }));
    Ok(json!({
        "success": true,
        "blacklistPayload": {
            "appids": updated["blacklistedAppIds"],
            "configKeys": updated["blacklistedConfigKeys"],
            "entries": [],
        },
        "count": collect_blacklist(&paths, &updated)?.len(),
    }))
}

#[tauri::command]
pub fn blacklist_check(appid: String, platform: Option<String>, state: State<'_, AppState>) -> bool {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    is_app_blacklisted(&prefs, &appid, platform.as_deref().unwrap_or(""))
}

#[tauri::command]
pub fn config_get_by_appid(
    appid: String,
    platform: Option<String>,
    state: State<'_, AppState>,
) -> Value {
    let target_id = appid.trim();
    if target_id.is_empty() {
        return Value::Null;
    }
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let plat_filter = platform.as_deref().map(str::trim).unwrap_or("");
    let Ok(configs) = load_configs_from(&state.paths, &prefs) else {
        return Value::Null;
    };
    configs
        .into_iter()
        .find(|cfg| {
            let cid = cfg["appid"].as_str().unwrap_or("").trim();
            let cplat = cfg["platform"].as_str().unwrap_or("").trim();
            cid.eq_ignore_ascii_case(target_id)
                && (plat_filter.is_empty() || cplat.eq_ignore_ascii_case(plat_filter))
        })
        .unwrap_or(Value::Null)
}

pub fn update_x360recomp_profile_for(
    paths: &AppPaths,
    prefs: &Value,
    config_name: &str,
    profile: &str,
) -> Result<Value, String> {
    let safe_name = sanitize_config_name(config_name);
    let clean_profile = profile.trim();
    if safe_name.is_empty() || clean_profile.is_empty() {
        return Err("Invalid recomp profile".to_string());
    }
    let mut cfg = find_config_by_name(paths, prefs, &safe_name)?;
    let platform = cfg["platform"].as_str().unwrap_or("").trim().to_ascii_lowercase();
    if platform != "x360recomp" {
        return Err("Configuration is not an x360recomp config".to_string());
    }
    let has_profile = cfg
        .get("x360_recomp_profiles")
        .and_then(Value::as_object)
        .is_some_and(|m| m.contains_key(clean_profile));
    if !has_profile {
        return Err("Unknown recomp profile".to_string());
    }
    let fmt = cfg
        .get("x360_recomp_progress")
        .and_then(|p| p.get(clean_profile))
        .and_then(|e| e.get("format"))
        .and_then(Value::as_str)
        .unwrap_or("");
    if matches!(fmt, "pending" | "tsv-directory") {
        return Err("Unknown recomp profile".to_string());
    }

    let prev_profile = cfg
        .get("x360_recomp_profile")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if prev_profile == clean_profile {
        return Ok(json!({ "success": true }));
    }

    let next_save_path = cfg
        .get("x360_recomp_progress")
        .and_then(|p| p.get(clean_profile))
        .and_then(|e| e.get("path").and_then(Value::as_str))
        .or_else(|| {
            cfg.get("x360_recomp_profiles")
                .and_then(|p| p.get(clean_profile))
                .and_then(|entry| {
                    entry.as_str().or_else(|| {
                        entry
                            .get("save_path")
                            .or_else(|| entry.get("path"))
                            .and_then(Value::as_str)
                    })
                })
        })
        .map(str::to_string);

    if let Some(obj) = cfg.as_object_mut() {
        obj.insert("x360_recomp_profile".to_string(), json!(clean_profile));
        if let Some(sp) = next_save_path.filter(|s| !s.trim().is_empty()) {
            obj.insert("save_path".to_string(), json!(sp));
        }
    }

    write_config_preserving_fields(paths, &cfg)?;
    Ok(json!({ "success": true, "profile": clean_profile }))
}

#[tauri::command]
pub fn x360recomp_set_profile(
    config_name: String,
    profile: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    match update_x360recomp_profile_for(&state.paths, &prefs, &config_name, &profile) {
        Ok(res) => {
            let safe_name = sanitize_config_name(&config_name);
            let _ = app.emit("configs:changed", json!({ "configName": safe_name, "profile": profile }));
            let active = state.active_config.lock().ok().and_then(|g| g.clone());
            if active.as_deref() == Some(safe_name.as_str()) {
                let _ = app.emit("refresh-achievements-table", json!({ "configName": safe_name }));
                if let Some(ov) = app.get_webview_window("overlay") {
                    let _ = ov.emit("load-overlay-data", safe_name);
                }
            }
            res
        }
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn config_set_achievement_language(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let cfg_name = payload
        .get("configName")
        .or_else(|| payload.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if cfg_name.is_empty() {
        return json!({ "success": false, "error": "configName required" });
    }
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let Ok(mut cfg) = find_config_by_name(&state.paths, &prefs, cfg_name) else {
        return json!({ "success": false, "error": "Config not found." });
    };
    let req_lang = payload
        .get("language")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if let Some(obj) = cfg.as_object_mut() {
        if req_lang.is_empty() {
            obj.remove("language");
        } else {
            obj.insert("language".to_string(), Value::String(req_lang.clone()));
        }
    }
    match write_config_preserving_fields(&state.paths, &cfg) {
        Ok(_) => {
            let _ = app.emit("configs:changed", json!({ "configName": cfg_name, "language": req_lang }));
            json!({ "success": true, "language": req_lang })
        }
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::resolve_app_paths;
    use serde_json::json;
    use std::fs;

    #[test]
    fn test_load_configs_handles_valid_and_corrupt_json() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        fs::create_dir_all(&paths.configs_dir).unwrap();

        fs::write(
            paths.configs_dir.join("Halo.json"),
            r#"{
                "name": "Halo",
                "displayName": "Halo: The Master Chief Collection",
                "appid": "976730",
                "platform": "steam",
                "config_path": "C:\\Games\\Halo\\steam_settings",
                "save_path": "C:\\Saves\\Halo",
                "executable": "C:\\Games\\Halo\\MCC.exe",
                "arguments": "-eac",
                "process_name": "MCC-Win64-Shipping.exe"
            }"#,
        )
        .unwrap();
        fs::write(paths.configs_dir.join("Broken.json"), "{not valid json").unwrap();
        fs::write(paths.configs_dir.join("notes.txt"), "ignore me").unwrap();
        fs::create_dir_all(paths.configs_dir.join("Subdir.json")).unwrap();

        let prefs = json!({
            "blacklistedAppIds": ["steam:976730"]
        });

        let configs = load_configs_from(&paths, &prefs).expect("load_configs_from should succeed");
        assert_eq!(configs.len(), 2);

        let halo = configs
            .iter()
            .find(|c| c["name"] == "Halo")
            .expect("Halo entry present");
        assert_eq!(halo["displayName"], "Halo: The Master Chief Collection");
        assert_eq!(halo["appid"], "976730");
        assert_eq!(halo["platform"], "steam");
        assert_eq!(halo["blacklisted"], true);
        assert_eq!(halo["process_name"], "MCC-Win64-Shipping.exe");

        let broken = configs
            .iter()
            .find(|c| c["name"] == "Broken")
            .expect("Broken fallback entry present");
        assert_eq!(broken["displayName"], "Broken");
        assert_eq!(broken["blacklisted"], false);
    }

    #[test]
    fn test_get_config_by_name_matches_filename_display_name_and_appid() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        fs::create_dir_all(&paths.configs_dir).unwrap();

        // Plant an external secret.json outside configs_dir to verify traversal cannot read it.
        fs::write(
            paths.read_user_data_dir.join("secret.json"),
            r#"{"name":"secret","displayName":"Secret"}"#,
        )
        .unwrap();

        fs::write(
            paths.configs_dir.join("Halo Reach.json"),
            r#"{
                "name": "Halo Reach",
                "displayName": "Halo: Reach",
                "steamAppId": "1064220",
                "platform": "steam"
            }"#,
        )
        .unwrap();

        let prefs = json!({ "blacklistedAppIds": ["1064220"] });

        let by_stem = find_config_by_name(&paths, &prefs, "Halo Reach").expect("match by stem");
        assert_eq!(by_stem["displayName"], "Halo: Reach");
        assert_eq!(by_stem["blacklisted"], true);

        let by_display =
            find_config_by_name(&paths, &prefs, "halo: reach").expect("match by displayName");
        assert_eq!(by_display["name"], "Halo Reach");

        let by_appid = find_config_by_name(&paths, &prefs, "1064220").expect("match by appid");
        assert_eq!(by_appid["name"], "Halo Reach");

        assert!(resolve_config_json_path(&paths.configs_dir, "../secret").is_none());
        assert!(find_config_by_name(&paths, &prefs, "../secret").is_err());
        assert!(find_config_by_name(&paths, &prefs, "").is_err());
        assert!(find_config_by_name(&paths, &prefs, "DoesNotExist").is_err());
    }

    #[test]
    fn test_sanitize_blacklist_and_active_selection() {
        assert_eq!(sanitize_config_name("  Halo: Infinite*? . "), "Halo Infinite");
        assert_eq!(sanitize_config_name(".."), "");
        assert_eq!(sanitize_config_name("../secret"), "secret");

        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        fs::create_dir_all(&paths.configs_dir).unwrap();
        let exe_file = tmp.path().join("game.exe");
        fs::write(&exe_file, "bin").unwrap();

        assert!(check_executable_exists(exe_file.to_string_lossy().to_string()));
        assert!(!check_executable_exists(
            tmp.path().join("missing.exe").to_string_lossy().to_string()
        ));

        fs::write(
            paths.configs_dir.join("Portal.json"),
            r#"{"name":"Portal","displayName":"Portal","appid":"400","platform":"steam","blacklisted":true}"#,
        )
        .unwrap();
        let prefs = json!({
            "blacklistedAppIds": ["steam:400", "999"],
            "blacklistedConfigKeys": ["4704690::steam"]
        });
        let bl = collect_blacklist(&paths, &prefs).expect("blacklist should succeed");
        assert_eq!(bl.len(), 3);
        assert!(bl.iter().any(|e| e["id"] == "steam:4704690" && e["platform"] == "steam"));
        assert!(bl.iter().any(|e| e["id"] == "steam:400" && e["name"] == "Portal"));
        assert!(bl.iter().any(|e| e["id"] == "999"));
        assert!(is_app_blacklisted(&prefs, "4704690", "steam"));
        assert!(!is_app_blacklisted(&prefs, "4704690", "epic-official"));

        let state = AppState::new(paths);
        assert!(get_active_config_in_state(&state).is_none());
        let selected = select_active_config_in_state(&state, &json!({ "configName": "Portal" }))
            .expect("select should succeed");
        assert_eq!(selected["success"], true);
        assert_eq!(selected["configName"], "Portal");
        assert_eq!(get_active_config_in_state(&state).as_deref(), Some("Portal"));
        clear_active_config_in_state(&state).unwrap();
        assert!(get_active_config_in_state(&state).is_none());
    }

    #[test]
    fn test_x360recomp_set_profile_updates_and_validates() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        fs::create_dir_all(&paths.configs_dir).unwrap();
        fs::write(
            paths.configs_dir.join("Sonic.json"),
            r#"{
                "name": "Sonic",
                "displayName": "Sonic Unleashed",
                "platform": "x360recomp",
                "config_path": "C:\\Games\\Sonic",
                "save_path": "C:\\Saves\\slot1.bin",
                "x360_recomp_profile": "slot1",
                "x360_recomp_profiles": {
                    "slot1": { "path": "C:\\Saves\\slot1.bin" },
                    "slot2": { "path": "C:\\Saves\\slot2.bin" },
                    "pend": { "path": "C:\\Saves\\pend" }
                },
                "x360_recomp_progress": {
                    "pend": { "format": "pending" }
                }
            }"#,
        )
        .unwrap();
        let prefs = json!({});
        let res = update_x360recomp_profile_for(&paths, &prefs, "Sonic", "slot2")
            .expect("slot2 switch should succeed");
        assert_eq!(res["success"], true);
        let updated = find_config_by_name(&paths, &prefs, "Sonic").unwrap();
        assert_eq!(updated["x360_recomp_profile"], "slot2");
        assert_eq!(updated["save_path"], "C:\\Saves\\slot2.bin");
        assert!(update_x360recomp_profile_for(&paths, &prefs, "Sonic", "pend").is_err());
        assert!(update_x360recomp_profile_for(&paths, &prefs, "Sonic", "unknown").is_err());
    }
}
