use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::atomic::Ordering;
use std::time::UNIX_EPOCH;

use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, State};

use crate::app_state::AppState;
use crate::commands::achievements::{read_achievement_data, read_saved_achievements};
use crate::commands::configs::{
    find_config_by_name, has_path_traversal, load_configs_from, sanitize_config_name,
};
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;
use crate::protocol::is_allowed_media_extension;

const ACHMEDIA_ENCODE_SET: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

const ARTWORK_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp", "avif", "gif", "bmp"];

fn has_disallowed_local_components(path: &Path) -> bool {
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

fn strip_extended_disk_prefix(raw: &str) -> &str {
    for prefix in [r"\\?\", "//?/"] {
        if let Some(rest) = raw.strip_prefix(prefix) {
            let bytes = rest.as_bytes();
            if bytes.len() >= 3
                && bytes[0].is_ascii_alphabetic()
                && bytes[1] == b':'
                && (bytes[2] == b'\\' || bytes[2] == b'/')
            {
                return rest;
            }
        }
    }
    raw
}

pub fn path_to_achmedia_url(path: &Path) -> String {
    let raw_lossy = path.to_string_lossy();
    let trimmed = strip_extended_disk_prefix(raw_lossy.trim());
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.chars().any(|ch| matches!(ch, '\0' | '\r' | '\n' | '\t')) {
        return String::new();
    }
    if trimmed.starts_with("//")
        || trimmed.starts_with("\\\\")
        || trimmed.starts_with("/\\")
        || trimmed.starts_with("\\/")
    {
        return String::new();
    }
    if has_disallowed_local_components(Path::new(trimmed)) {
        return String::new();
    }

    let normalized = trimmed.replace('\\', "/");
    let clean = normalized.strip_prefix('/').unwrap_or(&normalized);
    if clean.is_empty() || clean.starts_with('/') {
        return String::new();
    }

    let encoded = utf8_percent_encode(clean, ACHMEDIA_ENCODE_SET).to_string();
    format!("http://achmedia.localhost/{encoded}")
}

fn normalize_timestamp_ms(ts: u64) -> u64 {
    if ts > 0 && ts < 10_000_000_000 {
        ts.saturating_mul(1000)
    } else {
        ts
    }
}

fn value_as_u64(val: &Value) -> Option<u64> {
    match val {
        Value::Number(n) => n
            .as_u64()
            .or_else(|| n.as_i64().filter(|&i| i >= 0).map(|i| i as u64))
            .or_else(|| n.as_f64().filter(|&f| f.is_finite() && f >= 0.0).map(|f| f.round() as u64)),
        Value::String(s) => s.trim().parse::<f64>().ok().filter(|&f| f.is_finite() && f >= 0.0).map(|f| f.round() as u64),
        _ => None,
    }
}

fn extract_schema_names(achievements: &Value) -> Vec<String> {
    let mut names = Vec::new();
    let from_array = |items: &[Value], out: &mut Vec<String>| {
        for item in items {
            let Some(obj) = item.as_object() else {
                continue;
            };
            if let Some(name) = ["name", "apiname", "apiName", "id"]
                .iter()
                .find_map(|k| obj.get(*k).and_then(Value::as_str))
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                out.push(name.to_string());
            }
        }
    };

    match achievements {
        Value::Array(items) => from_array(items, &mut names),
        Value::Object(obj) => {
            if let Some(Value::Array(items)) = obj.get("achievements") {
                from_array(items, &mut names);
            } else {
                for key in obj.keys() {
                    let trimmed = key.trim();
                    if !trimmed.is_empty() {
                        names.push(trimmed.to_string());
                    }
                }
            }
        }
        _ => {}
    }

    names
}

fn compute_summary_entry(paths: &AppPaths, prefs: &Value, config_name: &str) -> Option<Value> {
    let config = find_config_by_name(paths, prefs, config_name).ok()?;
    let canonical_name = config["name"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(config_name);
    let platform = config["platform"].as_str().unwrap_or("").trim().to_string();

    let schema_data = read_achievement_data(
        paths,
        prefs,
        canonical_name,
        Some(&json!({ "includeRarity": false })),
    )
    .ok()?;
    let saved_data = read_saved_achievements(paths, prefs, canonical_name, None).ok()?;

    let schema_names = extract_schema_names(&schema_data["achievements"]);
    let saved_map = saved_data["achievements"].as_object();

    let mut unlocked: u64 = 0;
    let mut updated: u64 = 0;

    let total: u64;
    let verified: bool;

    if !schema_names.is_empty() {
        total = schema_names.len() as u64;
        verified = true;
        if let Some(map) = saved_map {
            let ci_lookup: std::collections::HashMap<String, &Value> = map
                .iter()
                .map(|(k, v)| (k.to_ascii_lowercase(), v))
                .collect();

            for ach_name in &schema_names {
                let entry = map
                    .get(ach_name)
                    .or_else(|| ci_lookup.get(&ach_name.to_ascii_lowercase()).copied());
                if let Some(obj) = entry.and_then(Value::as_object) {
                    if obj.get("earned").and_then(Value::as_bool) == Some(true) {
                        unlocked += 1;
                        if let Some(ts) = obj.get("earned_time").and_then(value_as_u64) {
                            updated = updated.max(normalize_timestamp_ms(ts));
                        }
                    }
                }
            }
        }
    } else {
        total = 0;
        verified = false;
        if let Some(map) = saved_map {
            for v in map.values() {
                if let Some(obj) = v.as_object() {
                    if obj.get("earned").and_then(Value::as_bool) == Some(true) {
                        unlocked += 1;
                        if let Some(ts) = obj.get("earned_time").and_then(value_as_u64) {
                            updated = updated.max(normalize_timestamp_ms(ts));
                        }
                    }
                }
            }
        }
    }

    let pct = if total > 0 {
        ((unlocked as f64 / total as f64) * 100.0).round() as u64
    } else {
        0
    };

    Some(json!({
        "unlocked": unlocked,
        "total": total,
        "pct": pct,
        "verified": verified,
        "platform": platform,
        "updated": updated,
    }))
}

fn normalize_summary_entry(raw: &Value) -> Option<Value> {
    let obj = raw.as_object()?;
    let total = obj.get("total").and_then(value_as_u64).unwrap_or(0);
    let raw_unlocked = obj.get("unlocked").and_then(value_as_u64).unwrap_or(0);
    let unlocked = if total > 0 {
        raw_unlocked.min(total)
    } else {
        raw_unlocked
    };
    let pct = obj.get("pct").and_then(value_as_u64).unwrap_or_else(|| {
        if total > 0 {
            ((unlocked as f64 / total as f64) * 100.0).round() as u64
        } else {
            0
        }
    });
    let verified = obj
        .get("verified")
        .and_then(Value::as_bool)
        .unwrap_or(total > 0);
    let platform = obj
        .get("platform")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let updated = obj.get("updated").and_then(value_as_u64).unwrap_or(0);

    Some(json!({
        "unlocked": unlocked,
        "total": total,
        "pct": pct.min(100),
        "verified": verified,
        "platform": platform,
        "updated": updated,
    }))
}

fn extract_entries_object(raw: &Value) -> Option<&Map<String, Value>> {
    let obj = raw.as_object()?;
    if let Some(nested) = obj.get("entries").and_then(Value::as_object) {
        Some(nested)
    } else {
        Some(obj)
    }
}

pub fn compute_dashboard_summary_bootstrap(
    paths: &AppPaths,
    prefs: &Value,
    entries: Option<&Value>,
) -> Result<Value, String> {
    let summary_write_path = paths.write_user_data_dir.join("dashboard-summary.json");
    let summary_read_path = paths.read_user_data_dir.join("dashboard-summary.json");
    let source_path = if summary_write_path.is_file() {
        &summary_write_path
    } else {
        &summary_read_path
    };

    let mut summary_map = Map::new();
    let mut disk_keys: HashSet<String> = HashSet::new();
    if let Some(raw) = read_json_safe(source_path) {
        if let Some(raw_entries) = extract_entries_object(&raw) {
            for (k, v) in raw_entries {
                let name = k.trim();
                if name.is_empty() {
                    continue;
                }
                if let Some(norm) = normalize_summary_entry(v) {
                    disk_keys.insert(name.to_string());
                    summary_map.insert(name.to_string(), norm);
                }
            }
        }
    }

    let mut imported: u64 = 0;
    let mut removed: u64 = 0;

    if let Some(incoming) = entries.and_then(extract_entries_object) {
        for (k, v) in incoming {
            let name = k.trim();
            if name.is_empty() {
                continue;
            }
            if let Some(norm) = normalize_summary_entry(v) {
                if !summary_map.contains_key(name) {
                    imported += 1;
                }
                summary_map.insert(name.to_string(), norm);
            }
        }
    }

    let configs = load_configs_from(paths, prefs)?;
    if !configs.is_empty() {
        let valid_names: HashSet<String> = configs
            .iter()
            .filter_map(|c| c["name"].as_str().map(str::trim).filter(|s| !s.is_empty()))
            .map(str::to_string)
            .collect();

        for disk_name in &disk_keys {
            if !valid_names.contains(disk_name) && summary_map.remove(disk_name).is_some() {
                removed += 1;
            }
        }

        for cfg in &configs {
            let Some(name) = cfg["name"].as_str().map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };
            if summary_map.contains_key(name) {
                continue;
            }
            if let Some(computed) = compute_summary_entry(paths, prefs, name) {
                summary_map.insert(name.to_string(), computed);
                imported += 1;
            }
        }
    }

    if imported > 0 || removed > 0 || !summary_write_path.is_file() {
        let payload = json!({ "entries": Value::Object(summary_map.clone()) });
        let _ = atomic_write_json(&summary_write_path, &payload);
    }

    Ok(json!({
        "ok": true,
        "imported": imported,
        "removed": removed,
        "entries": Value::Object(summary_map),
    }))
}

pub fn refresh_summary_entries_on_disk(
    paths: &AppPaths,
    prefs: &Value,
    names: &[String],
) -> Option<Value> {
    if names.is_empty() {
        return None;
    }
    let summary_write_path = paths.write_user_data_dir.join("dashboard-summary.json");
    let source_path = if summary_write_path.is_file() {
        &summary_write_path
    } else {
        &paths.read_user_data_dir.join("dashboard-summary.json")
    };
    let mut map = read_json_safe(source_path)
        .and_then(|v| extract_entries_object(&v).cloned())
        .unwrap_or_default();

    let mut updated_any = false;
    for name in names {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(entry) = compute_summary_entry(paths, prefs, trimmed) {
            map.insert(trimmed.to_string(), entry);
            updated_any = true;
        }
    }
    if updated_any {
        let payload = json!({ "entries": Value::Object(map.clone()) });
        let _ = atomic_write_json(&summary_write_path, &payload);
    }
    Some(Value::Object(map))
}

pub fn compute_dashboard_summary_validate(
    paths: &AppPaths,
    prefs: &Value,
    names: &[String],
) -> Result<Value, String> {
    let target_names: Vec<String> = if names.is_empty() {
        load_configs_from(paths, prefs)?
            .into_iter()
            .filter_map(|c| {
                c["name"]
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
            })
            .collect()
    } else {
        names
            .iter()
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty())
            .collect()
    };

    let summary_write_path = paths.write_user_data_dir.join("dashboard-summary.json");
    let source_path = if summary_write_path.is_file() {
        summary_write_path.clone()
    } else {
        paths.read_user_data_dir.join("dashboard-summary.json")
    };
    let mut disk_map = read_json_safe(&source_path)
        .and_then(|v| extract_entries_object(&v).cloned())
        .unwrap_or_default();

    let mut validated = Map::new();
    let mut changed = Map::new();
    for name in target_names {
        if let Some(entry) = compute_summary_entry(paths, prefs, &name) {
            if disk_map.get(&name) != Some(&entry) {
                disk_map.insert(name.clone(), entry.clone());
                changed.insert(name.clone(), entry.clone());
            }
            validated.insert(name, entry);
        }
    }

    if !changed.is_empty() {
        let payload = json!({ "entries": Value::Object(disk_map) });
        let _ = atomic_write_json(&summary_write_path, &payload);
    }

    Ok(json!({
        "ok": true,
        "entries": Value::Object(validated),
        "changed": Value::Object(changed),
    }))
}

fn is_safe_local_media_file(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.chars().any(|ch| matches!(ch, '\0' | '\r' | '\n' | '\t'))
        || has_disallowed_local_components(path)
    {
        return false;
    }
    is_allowed_media_extension(path) && path.is_file()
}

fn is_safe_local_dir(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    let trimmed = raw.trim();
    !trimmed.is_empty()
        && !trimmed.chars().any(|ch| matches!(ch, '\0' | '\r' | '\n' | '\t'))
        && !has_disallowed_local_components(path)
        && path.is_dir()
}

fn sanitize_path_segment(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || has_path_traversal(trimmed) || trimmed.contains(['/', '\\', ':']) {
        return None;
    }
    let cleaned = sanitize_config_name(trimmed);
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

fn candidate_image_dirs(paths: &AppPaths, platform: &str, appid: &str) -> Vec<PathBuf> {
    let Some(safe_appid) = sanitize_path_segment(appid) else {
        return Vec::new();
    };
    let read_images_root = paths.read_user_data_dir.join("images");
    let mut roots = Vec::new();
    if paths.write_images_dir != read_images_root {
        roots.push(paths.write_images_dir.clone());
    }
    roots.push(read_images_root);

    let mut dirs = Vec::new();
    for images_root in roots {
        if let Some(safe_platform) = sanitize_path_segment(platform) {
            let plat_lc = safe_platform.to_ascii_lowercase();
            dirs.push(images_root.join(&plat_lc).join(&safe_appid));
            if safe_platform != plat_lc {
                dirs.push(images_root.join(&safe_platform).join(&safe_appid));
            }
            if plat_lc != "steam" {
                dirs.push(images_root.join("steam").join(&safe_appid));
            }
        } else {
            dirs.push(images_root.join("steam").join(&safe_appid));
            dirs.push(images_root.join(&safe_appid));
        }
    }

    dirs
}

fn find_image_with_stems(dir: &Path, stems: &[&str]) -> Option<PathBuf> {
    for stem in stems {
        for ext in ARTWORK_EXTENSIONS {
            let candidate = dir.join(format!("{stem}.{ext}"));
            if is_safe_local_media_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn resolve_header_in_dir(dir: &Path, safe_appid: Option<&str>) -> Option<PathBuf> {
    let pref_path = dir.join("landscape-source.txt");
    if pref_path.is_file() {
        if let Ok(raw) = fs::read_to_string(&pref_path) {
            let pref = raw.trim();
            if !pref.is_empty() {
                let lower = pref.to_ascii_lowercase();
                if lower == "hero" {
                    return find_image_with_stems(dir, &["hero", "header"]);
                }
                if lower == "header" {
                    return find_image_with_stems(dir, &["header", "hero"]);
                }
                if lower == "cover" {
                    let mut stems = vec!["cover"];
                    if let Some(id) = safe_appid {
                        stems.push(id);
                    }
                    stems.push("header");
                    return find_image_with_stems(dir, &stems);
                }
                if !has_path_traversal(pref) && !pref.contains(['/', '\\', ':']) {
                    let direct = dir.join(pref);
                    if is_safe_local_media_file(&direct) {
                        return Some(direct);
                    }
                }
            }
        }
    }
    find_image_with_stems(dir, &["header"])
}

fn resolve_cover_in_dir(dir: &Path, safe_appid: Option<&str>) -> Option<PathBuf> {
    let mut stems = Vec::new();
    if let Some(id) = safe_appid {
        stems.push(id);
    }
    stems.push("cover");
    stems.push("library_600x900");
    find_image_with_stems(dir, &stems)
}

pub(crate) struct ResolvedArtworkPaths {
    pub(crate) hero: Option<PathBuf>,
    pub(crate) header: Option<PathBuf>,
    pub(crate) cover: Option<PathBuf>,
}

pub(crate) fn resolve_artwork_paths(
    paths: &AppPaths,
    config: Option<&Value>,
    appid_override: Option<&str>,
    platform_override: Option<&str>,
) -> ResolvedArtworkPaths {
    let appid = appid_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            config
                .and_then(|c| c["appid"].as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("");
    let platform = platform_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            config
                .and_then(|c| c["platform"].as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("");

    let safe_appid = sanitize_path_segment(appid);
    let img_dirs = candidate_image_dirs(paths, platform, appid);

    let custom_hero = config
        .and_then(|c| c["custom_hero_path"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .filter(|p| is_safe_local_media_file(p));
    let custom_header = config
        .and_then(|c| c["custom_header_path"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .filter(|p| is_safe_local_media_file(p));
    let custom_cover = config
        .and_then(|c| c["custom_cover_path"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .filter(|p| is_safe_local_media_file(p));

    let cfg_dir = config
        .and_then(|c| c["config_path"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .map(|p| {
            if p.is_file() {
                p.parent().map(Path::to_path_buf).unwrap_or(p)
            } else {
                p
            }
        })
        .filter(|p| is_safe_local_dir(p));

    let hero = custom_hero
        .or_else(|| {
            img_dirs
                .iter()
                .find_map(|d| find_image_with_stems(d, &["hero"]))
        })
        .or_else(|| {
            cfg_dir
                .as_deref()
                .and_then(|d| find_image_with_stems(d, &["hero"]))
        });

    let header = custom_header
        .or_else(|| {
            img_dirs
                .iter()
                .find_map(|d| resolve_header_in_dir(d, safe_appid.as_deref()))
        })
        .or_else(|| {
            cfg_dir
                .as_deref()
                .and_then(|d| resolve_header_in_dir(d, safe_appid.as_deref()))
        });

    let cover = custom_cover
        .or_else(|| {
            img_dirs
                .iter()
                .find_map(|d| resolve_cover_in_dir(d, safe_appid.as_deref()))
        })
        .or_else(|| {
            cfg_dir
                .as_deref()
                .and_then(|d| resolve_cover_in_dir(d, safe_appid.as_deref()))
        });

    ResolvedArtworkPaths {
        hero,
        header,
        cover,
    }
}

fn path_to_url_obj(path: Option<&Path>) -> Value {
    match path {
        Some(p) => {
            let url = path_to_achmedia_url(p);
            if url.is_empty() {
                Value::Null
            } else {
                json!({ "url": url })
            }
        }
        None => Value::Null,
    }
}

pub fn resolve_dashboard_artwork(
    paths: &AppPaths,
    prefs: &Value,
    config_name: &str,
) -> Result<Value, String> {
    let config = find_config_by_name(paths, prefs, config_name)?;
    let resolved = resolve_artwork_paths(paths, Some(&config), None, None);

    Ok(json!({
        "hero": path_to_url_obj(resolved.hero.as_deref()),
        "header": path_to_url_obj(resolved.header.as_deref()),
        "cover": path_to_url_obj(resolved.cover.as_deref()),
        "logo": Value::Null,
    }))
}

fn build_image_meta_response(found: Option<PathBuf>) -> Value {
    let Some(path) = found else {
        return json!({
            "exists": false,
            "path": Value::Null,
            "url": "",
            "mtimeMs": 0,
        });
    };

    let url = path_to_achmedia_url(&path);
    if url.is_empty() {
        return json!({
            "exists": false,
            "path": Value::Null,
            "url": "",
            "mtimeMs": 0,
        });
    }

    let mtime_ms = fs::metadata(&path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    json!({
        "exists": true,
        "path": path.to_string_lossy(),
        "url": url,
        "mtimeMs": mtime_ms,
    })
}

fn resolve_local_game_slot_meta(
    paths: &AppPaths,
    prefs: &Value,
    appid: Option<&str>,
    platform: Option<&str>,
    config_name: Option<&str>,
    header: bool,
) -> Result<Value, String> {
    let config = config_name
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|name| find_config_by_name(paths, prefs, name).ok());
    let resolved = resolve_artwork_paths(paths, config.as_ref(), appid, platform);
    let selected = if header {
        resolved.header
    } else {
        resolved.cover
    };
    Ok(build_image_meta_response(selected))
}

pub fn resolve_local_game_image_meta(
    paths: &AppPaths,
    prefs: &Value,
    appid: Option<&str>,
    platform: Option<&str>,
    config_name: Option<&str>,
) -> Result<Value, String> {
    resolve_local_game_slot_meta(paths, prefs, appid, platform, config_name, false)
}

pub fn resolve_local_game_header_meta(
    paths: &AppPaths,
    prefs: &Value,
    appid: Option<&str>,
    platform: Option<&str>,
    config_name: Option<&str>,
) -> Result<Value, String> {
    resolve_local_game_slot_meta(paths, prefs, appid, platform, config_name, true)
}

#[tauri::command]
pub async fn dashboard_summary_bootstrap(
    entries: Option<Value>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let paths = state.paths.clone();
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    tokio::task::spawn_blocking(move || {
        compute_dashboard_summary_bootstrap(&paths, &prefs, entries.as_ref())
    })
    .await
    .map_err(|e| format!("dashboard_summary_bootstrap join failed: {e}"))?
}

#[tauri::command]
pub async fn dashboard_summary_validate(
    names: Vec<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let paths = state.paths.clone();
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    let res = tokio::task::spawn_blocking(move || compute_dashboard_summary_validate(&paths, &prefs, &names))
        .await
        .map_err(|e| format!("dashboard_summary_validate join failed: {e}"))??;
    if let Some(changed) = res.get("changed").and_then(Value::as_object) {
        if !changed.is_empty() {
            let _ = app.emit("dashboard:summary-updated", json!({ "entries": changed }));
        }
    }
    Ok(res)
}

#[tauri::command]
pub fn dashboard_summary_upsert_many(
    entries: Option<Value>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let summary_write_path = state.paths.write_user_data_dir.join("dashboard-summary.json");
    let source_path = if summary_write_path.is_file() {
        &summary_write_path
    } else {
        &state.paths.read_user_data_dir.join("dashboard-summary.json")
    };
    let mut map = read_json_safe(source_path)
        .and_then(|v| v.get("entries").and_then(Value::as_object).cloned().or_else(|| v.as_object().cloned()))
        .unwrap_or_default();

    if let Some(incoming) = entries.as_ref().and_then(|v| {
        v.get("entries")
            .and_then(Value::as_object)
            .or_else(|| v.as_object())
    }) {
        for (k, v) in incoming {
            if let Some(norm) = normalize_summary_entry(v) {
                map.insert(k.clone(), norm);
            }
        }
    }
    let payload = json!({ "entries": Value::Object(map.clone()) });
    atomic_write_json(&summary_write_path, &payload).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "entries": Value::Object(map) }))
}

#[tauri::command]
pub fn dashboard_summary_invalidate_platform(
    platform: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let summary_write_path = state.paths.write_user_data_dir.join("dashboard-summary.json");
    let source_path = if summary_write_path.is_file() {
        summary_write_path.clone()
    } else {
        state.paths.read_user_data_dir.join("dashboard-summary.json")
    };
    let plat_lc = platform.trim().to_ascii_lowercase();
    let mut map = read_json_safe(&source_path)
        .and_then(|v| v.get("entries").and_then(Value::as_object).cloned().or_else(|| v.as_object().cloned()))
        .unwrap_or_default();
    if !plat_lc.is_empty() {
        map.retain(|_, v| {
            !v.get("platform")
                .and_then(Value::as_str)
                .is_some_and(|p| p.trim().eq_ignore_ascii_case(&plat_lc))
        });
    }
    atomic_write_json(&summary_write_path, &json!({ "entries": Value::Object(map.clone()) }))
        .map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "entries": Value::Object(map) }))
}

#[tauri::command]
pub fn dashboard_artwork(
    config_name: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    resolve_dashboard_artwork(&state.paths, &prefs, &config_name)
}

#[tauri::command]
pub fn check_local_game_image_meta(
    appid: Option<String>,
    platform: Option<String>,
    config_name: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    resolve_local_game_image_meta(
        &state.paths,
        &prefs,
        appid.as_deref(),
        platform.as_deref(),
        config_name.as_deref(),
    )
}

#[tauri::command]
pub fn check_local_game_header_meta(
    appid: Option<String>,
    platform: Option<String>,
    config_name: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    resolve_local_game_header_meta(
        &state.paths,
        &prefs,
        appid.as_deref(),
        platform.as_deref(),
        config_name.as_deref(),
    )
}

#[tauri::command]
pub fn dashboard_set_open(open: bool, state: State<'_, AppState>) -> bool {
    state.dashboard_open.store(open, Ordering::SeqCst);
    open
}

#[tauri::command]
pub fn dashboard_is_open(state: State<'_, AppState>) -> bool {
    state.dashboard_open.load(Ordering::SeqCst)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::resolve_app_paths;
    use crate::protocol::decode_media_path;
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn test_path_to_achmedia_url_encodes_windows_paths() {
        let input = Path::new(r"C:\Games\My Game\hero.jpg");
        let url = path_to_achmedia_url(input);
        assert_eq!(
            url,
            "http://achmedia.localhost/C%3A%2FGames%2FMy%20Game%2Fhero.jpg"
        );
        #[cfg(windows)]
        assert_eq!(decode_media_path(&url), Some(PathBuf::from(input)));
        #[cfg(not(windows))]
        assert_eq!(
            decode_media_path(&url),
            Some(PathBuf::from("C:/Games/My Game/hero.jpg"))
        );
        assert_eq!(path_to_achmedia_url(Path::new("")), "");
        assert_eq!(
            path_to_achmedia_url(Path::new(r"\\server\share\hero.jpg")),
            ""
        );
        assert_eq!(
            path_to_achmedia_url(Path::new(r"\\?\C:\Games\hero.jpg")),
            "http://achmedia.localhost/C%3A%2FGames%2Fhero.jpg"
        );
    }

    #[test]
    fn test_dashboard_artwork_reads_local_cover_and_hero_paths() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        fs::create_dir_all(&paths.configs_dir).unwrap();

        let img_dir = paths.read_user_data_dir.join("images").join("steam").join("976730");
        fs::create_dir_all(&img_dir).unwrap();
        let hero_path = img_dir.join("hero.jpg");
        let header_path = img_dir.join("header.jpg");
        let cover_path = img_dir.join("976730.png");
        fs::write(&hero_path, b"hero").unwrap();
        fs::write(&header_path, b"header").unwrap();
        fs::write(&cover_path, b"cover").unwrap();

        fs::write(
            paths.configs_dir.join("Halo.json"),
            serde_json::to_string_pretty(&json!({
                "name": "Halo",
                "displayName": "Halo: MCC",
                "appid": "976730",
                "platform": "steam"
            }))
            .unwrap(),
        )
        .unwrap();

        let prefs = json!({});
        let artwork = resolve_dashboard_artwork(&paths, &prefs, "Halo")
            .expect("dashboard_artwork should succeed");
        assert_eq!(artwork["hero"]["url"], path_to_achmedia_url(&hero_path));
        assert_eq!(artwork["header"]["url"], path_to_achmedia_url(&header_path));
        assert_eq!(artwork["cover"]["url"], path_to_achmedia_url(&cover_path));
        assert!(artwork["logo"].is_null());

        let cover_meta =
            resolve_local_game_image_meta(&paths, &prefs, Some("976730"), Some("steam"), Some("Halo"))
                .expect("image meta should succeed");
        assert_eq!(cover_meta["exists"], true);
        assert_eq!(cover_meta["url"], path_to_achmedia_url(&cover_path));

        let header_meta = resolve_local_game_header_meta(
            &paths,
            &prefs,
            Some("976730"),
            Some("steam"),
            Some("Halo"),
        )
        .expect("header meta should succeed");
        assert_eq!(header_meta["exists"], true);
        assert_eq!(header_meta["url"], path_to_achmedia_url(&header_path));

        // landscape-source.txt = hero swaps header to hero.jpg cleanly
        fs::write(img_dir.join("landscape-source.txt"), "hero").unwrap();
        let hero_as_header = resolve_dashboard_artwork(&paths, &prefs, "Halo")
            .expect("landscape-source override should succeed");
        assert_eq!(
            hero_as_header["header"]["url"],
            path_to_achmedia_url(&hero_path)
        );
        fs::remove_file(img_dir.join("landscape-source.txt")).unwrap();

        // Verify custom_cover_path takes precedence over images/<platform>/<appid>/
        let custom_cover = tmp.path().join("custom_cover.webp");
        fs::write(&custom_cover, b"custom").unwrap();
        fs::write(
            paths.configs_dir.join("Halo.json"),
            serde_json::to_string_pretty(&json!({
                "name": "Halo",
                "displayName": "Halo: MCC",
                "appid": "976730",
                "platform": "steam",
                "custom_cover_path": custom_cover.to_string_lossy()
            }))
            .unwrap(),
        )
        .unwrap();

        let custom_artwork = resolve_dashboard_artwork(&paths, &prefs, "Halo")
            .expect("dashboard_artwork with custom cover should succeed");
        assert_eq!(
            custom_artwork["cover"]["url"],
            path_to_achmedia_url(&custom_cover)
        );
    }

    #[test]
    fn test_dashboard_summary_bootstrap_and_validate() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        fs::create_dir_all(&paths.configs_dir).unwrap();
        fs::create_dir_all(&paths.ach_cache_dir).unwrap();

        let game_cfg = tmp.path().join("game_cfg");
        fs::create_dir_all(&game_cfg).unwrap();
        fs::write(
            game_cfg.join("achievements.json"),
            r#"[{"name":"A1"},{"name":"A2"}]"#,
        )
        .unwrap();
        fs::write(
            paths.configs_dir.join("Portal.json"),
            serde_json::to_string_pretty(&json!({
                "name": "Portal",
                "platform": "steam",
                "config_path": game_cfg.to_string_lossy()
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(
            paths.ach_cache_dir.join("Portal.json"),
            r#"{"A1":{"earned":true,"earned_time":1700000000}}"#,
        )
        .unwrap();
        fs::write(
            paths.read_user_data_dir.join("dashboard-summary.json"),
            r#"{"entries":{"Portal":{"unlocked":1,"total":2,"pct":50,"verified":true}}}"#,
        )
        .unwrap();

        let prefs = json!({});
        let boot = compute_dashboard_summary_bootstrap(&paths, &prefs, None).unwrap();
        assert_eq!(boot["ok"], true);
        assert_eq!(boot["entries"]["Portal"]["unlocked"], 1);
        assert_eq!(boot["entries"]["Portal"]["total"], 2);
        assert_eq!(boot["entries"]["Portal"]["pct"], 50);
        assert_eq!(boot["entries"]["Portal"]["verified"], true);

        let validated =
            compute_dashboard_summary_validate(&paths, &prefs, &["Portal".to_string()]).unwrap();
        assert_eq!(validated["ok"], true);
        assert_eq!(validated["entries"]["Portal"]["unlocked"], 1);
        assert_eq!(validated["entries"]["Portal"]["total"], 2);
        assert_eq!(validated["entries"]["Portal"]["pct"], 50);
        assert_eq!(validated["entries"]["Portal"]["verified"], true);
        assert_eq!(validated["entries"]["Portal"]["updated"], 1_700_000_000_000_u64);
    }
}
