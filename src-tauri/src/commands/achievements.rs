use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, State};

use crate::app_state::AppState;
use crate::commands::configs::{
    find_config_by_name, has_path_traversal, sanitize_config_name, write_config_preserving_fields,
};
use crate::commands::{atomic_write_json, epic, read_json_safe, save_parsers};
use crate::paths::AppPaths;

fn parse_percent_value(val: &Value) -> Option<f64> {
    match val {
        Value::Number(n) => n.as_f64().filter(|v| v.is_finite()),
        Value::String(s) => s
            .trim()
            .trim_end_matches('%')
            .trim()
            .replace(',', ".")
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite()),
        _ => None,
    }
}

fn load_rarity_map(percentages_path: &Path) -> HashMap<String, f64> {
    let mut map = HashMap::new();
    let Some(raw) = read_json_safe(percentages_path) else {
        return map;
    };

    let array_opt = raw
        .get("achievementpercentages")
        .and_then(|ap| ap.get("achievements"))
        .and_then(Value::as_array)
        .or_else(|| raw.get("achievements").and_then(Value::as_array))
        .or_else(|| raw.as_array());

    if let Some(items) = array_opt {
        for item in items {
            let Some(obj) = item.as_object() else {
                continue;
            };
            let Some(name) = ["name", "apiname", "apiName", "id"]
                .iter()
                .find_map(|k| obj.get(*k).and_then(Value::as_str))
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let Some(pct) = ["percent", "percentage", "rarity", "value"]
                .iter()
                .find_map(|k| obj.get(*k).and_then(parse_percent_value))
            else {
                continue;
            };
            map.insert(name.to_string(), pct);
        }
        return map;
    }

    if let Some(obj) = raw.as_object() {
        for (k, v) in obj {
            let key = k.trim();
            if key.is_empty() {
                continue;
            }
            let pct = parse_percent_value(v).or_else(|| {
                v.as_object().and_then(|inner| {
                    ["percent", "percentage", "rarity", "value"]
                        .iter()
                        .find_map(|fld| inner.get(*fld).and_then(parse_percent_value))
                })
            });
            if let Some(val) = pct {
                map.insert(key.to_string(), val);
            }
        }
    }

    map
}

fn attach_rarity_to_array(items: &mut [Value], rarity_map: &HashMap<String, f64>) {
    if rarity_map.is_empty() {
        return;
    }
    let ci_map: HashMap<String, f64> = rarity_map
        .iter()
        .map(|(k, v)| (k.to_ascii_lowercase(), *v))
        .collect();

    for item in items {
        let Some(obj) = item.as_object_mut() else {
            continue;
        };
        let Some(name) = ["name", "apiname", "apiName", "id"]
            .iter()
            .find_map(|k| obj.get(*k).and_then(Value::as_str))
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let pct = rarity_map
            .get(name)
            .copied()
            .or_else(|| ci_map.get(&name.to_ascii_lowercase()).copied());
        if let Some(rarity) = pct {
            obj.insert("rarity".to_string(), Value::from(rarity));
        }
    }
}

fn attach_rarity(parsed: &mut Value, rarity_map: &HashMap<String, f64>) {
    if rarity_map.is_empty() {
        return;
    }
    match parsed {
        Value::Array(items) => attach_rarity_to_array(items, rarity_map),
        Value::Object(obj) => {
            if let Some(Value::Array(items)) = obj.get_mut("achievements") {
                attach_rarity_to_array(items, rarity_map);
            } else {
                let ci_map: HashMap<String, f64> = rarity_map
                    .iter()
                    .map(|(k, v)| (k.to_ascii_lowercase(), *v))
                    .collect();
                for (key, val) in obj.iter_mut() {
                    if let Some(inner) = val.as_object_mut() {
                        let pct = rarity_map
                            .get(key.as_str())
                            .copied()
                            .or_else(|| ci_map.get(&key.to_ascii_lowercase()).copied());
                        if let Some(rarity) = pct {
                            inner.insert("rarity".to_string(), Value::from(rarity));
                        }
                    }
                }
            }
        }
        _ => {}
    }
}

pub fn read_achievement_data(
    paths: &AppPaths,
    prefs: &Value,
    config_name: &str,
    options: Option<&Value>,
) -> Result<Value, String> {
    let config = find_config_by_name(paths, prefs, config_name)?;
    let cfg_dir = config["config_path"].as_str().unwrap_or("").trim().to_string();
    if cfg_dir.is_empty() {
        return Ok(json!({
            "achievements": Value::Null,
            "config_path": "",
        }));
    }

    let cfg_path = PathBuf::from(&cfg_dir);
    let mut candidates = vec![
        cfg_path.join("steam_settings").join("achievements.json"),
        cfg_path.join("achievements.json"),
    ];
    let appid = config["appid"].as_str().unwrap_or("").trim();
    if !appid.is_empty() && !has_path_traversal(appid) {
        let safe_appid = sanitize_config_name(appid);
        if !safe_appid.is_empty() {
            candidates.push(cfg_path.join(safe_appid).join("achievements.json"));
        }
    }

    let include_rarity = options
        .and_then(|o| o.get("includeRarity"))
        .and_then(Value::as_bool)
        .unwrap_or(true);

    for candidate in candidates {
        if !candidate.is_file() {
            continue;
        }
        let Some(mut parsed) = read_json_safe(&candidate) else {
            continue;
        };
        let found_dir = candidate.parent().unwrap_or(&cfg_path);
        if include_rarity {
            let write_pct = paths
                .write_schema_dir
                .join(sanitize_config_name(
                    config["name"].as_str().unwrap_or(config_name),
                ))
                .join("achievementpercentages.json");
            let pct_path = if write_pct.is_file() {
                write_pct
            } else {
                found_dir.join("achievementpercentages.json")
            };
            let rarity_map = load_rarity_map(&pct_path);
            attach_rarity(&mut parsed, &rarity_map);
        }
        return Ok(json!({
            "achievements": parsed,
            "config_path": found_dir.to_string_lossy(),
        }));
    }

    Ok(json!({
        "achievements": Value::Null,
        "config_path": cfg_dir,
    }))
}

fn value_as_earned_bool(val: &Value) -> bool {
    match val {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_i64().is_some_and(|i| i != 0) || n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => matches!(s.trim().to_ascii_lowercase().as_str(), "true" | "1" | "yes"),
        _ => false,
    }
}

fn normalize_saved_entry(val: &Value) -> Option<Value> {
    match val {
        Value::Bool(b) => Some(json!({
            "earned": *b,
            "earned_time": Value::Null,
        })),
        Value::Object(obj) => {
            let earned = obj
                .get("earned")
                .or_else(|| obj.get("unlocked"))
                .or_else(|| obj.get("achieved"))
                .is_some_and(value_as_earned_bool);
            let earned_time = obj
                .get("earned_time")
                .or_else(|| obj.get("unlock_time"))
                .or_else(|| obj.get("unlockTime"))
                .or_else(|| obj.get("timestamp"))
                .cloned()
                .unwrap_or(Value::Null);

            let mut out = obj.clone();
            out.insert("earned".to_string(), Value::Bool(earned));
            out.insert("earned_time".to_string(), earned_time);
            Some(Value::Object(out))
        }
        _ => None,
    }
}

fn insert_saved_entry(
    target: &mut Map<String, Value>,
    key: String,
    mut norm: Value,
    preserve_existing_time: bool,
) {
    if preserve_existing_time {
        if let (Some(Value::Object(existing)), Some(norm_obj)) =
            (target.get(&key), norm.as_object_mut())
        {
            let norm_earned = norm_obj.get("earned").and_then(Value::as_bool) == Some(true);
            let norm_time_missing = norm_obj.get("earned_time").is_none_or(Value::is_null);
            if norm_earned && norm_time_missing {
                if let Some(existing_time) = existing.get("earned_time").filter(|v| !v.is_null()) {
                    norm_obj.insert("earned_time".to_string(), existing_time.clone());
                }
            }
        }
    }
    target.insert(key, norm);
}

fn merge_saved_value(
    target: &mut Map<String, Value>,
    source: &Value,
    preserve_existing_time: bool,
) {
    match source {
        Value::Array(items) => {
            for item in items {
                let Some(obj) = item.as_object() else {
                    continue;
                };
                let Some(key) = ["name", "apiname", "apiName", "id"]
                    .iter()
                    .find_map(|k| obj.get(*k).and_then(Value::as_str))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                else {
                    continue;
                };
                if let Some(norm) = normalize_saved_entry(item) {
                    insert_saved_entry(target, key.to_string(), norm, preserve_existing_time);
                }
            }
        }
        Value::Object(map) => {
            if let Some(nested) = map.get("achievements") {
                if nested.is_object() || nested.is_array() {
                    merge_saved_value(target, nested, preserve_existing_time);
                    return;
                }
            }
            for (k, v) in map {
                let key = k.trim();
                if key.is_empty() {
                    continue;
                }
                if let Some(norm) = normalize_saved_entry(v) {
                    insert_saved_entry(target, key.to_string(), norm, preserve_existing_time);
                }
            }
        }
        _ => {}
    }
}

pub fn normalize_platform_token(raw: &str) -> String {
    let lc = raw.trim().to_ascii_lowercase();
    if lc.is_empty() {
        "steam".to_string()
    } else {
        lc
    }
}

pub fn resolve_scoped_account_id(
    prefs: &Value,
    options: Option<&Value>,
    platform: &str,
) -> String {
    let key = match platform {
        "steam-official" => "steamOfficialSteamId",
        "epic-official" => "epicOfficialAccountId",
        _ => "accountId",
    };

    options
        .and_then(|o| o.get(key))
        .or_else(|| prefs.get(key))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(sanitize_config_name)
        .unwrap_or_default()
}

fn cache_entry_modified_ms(path: &Path) -> u128 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn find_matching_ach_cache_files(
    ach_cache_dir: &Path,
    safe_stem: &str,
    safe_appid: &str,
    platform: &str,
    acct_id: &str,
) -> Vec<PathBuf> {
    let mut matches = Vec::new();
    let safe_platform = sanitize_config_name(platform);

    if !safe_stem.is_empty() {
        if !safe_platform.is_empty() && !acct_id.is_empty() {
            let scoped = ach_cache_dir.join(format!(
                "{safe_stem}_{safe_platform}_acct_{acct_id}_achievements_cache.json"
            ));
            if scoped.is_file() {
                matches.push(scoped);
            }
        }

        if !safe_platform.is_empty() {
            let plat_cache = ach_cache_dir.join(format!(
                "{safe_stem}_{safe_platform}_achievements_cache.json"
            ));
            if plat_cache.is_file() && !matches.contains(&plat_cache) {
                matches.push(plat_cache);
            }
        }

        let generic_cache = ach_cache_dir.join(format!("{safe_stem}_achievements_cache.json"));
        if generic_cache.is_file() && !matches.contains(&generic_cache) {
            matches.push(generic_cache);
        }

        // Scan ach_cache for scoped suffixes such as _steam-official_acct_<id>_achievements_cache.json,
        // _ps4recomp_profile_<id>_achievements_cache.json, _kytyps5_user_<id>_runtime_<hash>_achievements_cache.json, etc.
        if matches.is_empty() {
            if let Ok(entries) = std::fs::read_dir(ach_cache_dir) {
                let stem_lc = safe_stem.to_ascii_lowercase();
                let plat_prefix = if !safe_platform.is_empty() {
                    format!("{stem_lc}_{}_", safe_platform.to_ascii_lowercase())
                } else {
                    String::new()
                };
                let generic_prefix = format!("{stem_lc}_");
                let mut scanned: Vec<(u8, u128, PathBuf)> = Vec::new();

                for entry in entries.flatten() {
                    let path = entry.path();
                    if !path.is_file() {
                        continue;
                    }
                    let Some(fname) = path.file_name().and_then(|n| n.to_str()) else {
                        continue;
                    };
                    let fname_lc = fname.to_ascii_lowercase();
                    if !fname_lc.ends_with("_achievements_cache.json") {
                        continue;
                    }
                    let tier = if !plat_prefix.is_empty() && fname_lc.starts_with(&plat_prefix) {
                        if !acct_id.is_empty()
                            && fname_lc.contains(&format!("acct_{}_", acct_id.to_ascii_lowercase()))
                        {
                            0
                        } else {
                            1
                        }
                    } else if fname_lc.starts_with(&generic_prefix) {
                        2
                    } else {
                        continue;
                    };
                    let mtime = cache_entry_modified_ms(&path);
                    scanned.push((tier, mtime, path));
                }

                // Prefer exact platform/account tier first, then newest cache file.
                scanned.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.cmp(&a.1)));
                for (_, _, p) in scanned {
                    if !matches.contains(&p) {
                        matches.push(p);
                    }
                }
            }
        }

        let legacy_stem = ach_cache_dir.join(format!("{safe_stem}.json"));
        if legacy_stem.is_file() && !matches.contains(&legacy_stem) {
            matches.push(legacy_stem);
        }
    }

    if matches.is_empty() && !safe_appid.is_empty() {
        let legacy_appid = ach_cache_dir.join(format!("{safe_appid}.json"));
        if legacy_appid.is_file() {
            matches.push(legacy_appid);
        }
    }

    matches
}

pub fn write_ach_cache_snapshot(
    paths: &AppPaths,
    config_name: &str,
    platform: &str,
    account_id: &str,
    snapshot: &Map<String, Value>,
) -> Result<(), String> {
    let safe_stem = sanitize_config_name(config_name);
    let safe_plat = sanitize_config_name(&normalize_platform_token(platform));
    let safe_acct = sanitize_config_name(account_id);
    if safe_stem.is_empty() {
        return Err("empty config name for cache".to_string());
    }
    let file_name = if !safe_plat.is_empty() && !safe_acct.is_empty() {
        format!("{safe_stem}_{safe_plat}_acct_{safe_acct}_achievements_cache.json")
    } else if !safe_plat.is_empty() {
        format!("{safe_stem}_{safe_plat}_achievements_cache.json")
    } else {
        format!("{safe_stem}_achievements_cache.json")
    };
    let target = paths.write_ach_cache_dir.join(file_name);
    let existing = read_json_safe(&target);
    let mut merged = Map::new();
    if let Some(ref existing_val) = existing {
        merge_saved_value(&mut merged, existing_val, false);
    }
    merge_saved_value(&mut merged, &Value::Object(snapshot.clone()), true);
    let next_val = Value::Object(merged);
    if existing.as_ref() == Some(&next_val) {
        return Ok(());
    }
    atomic_write_json(&target, &next_val).map_err(|e| e.to_string())
}

pub fn read_saved_achievements(
    paths: &AppPaths,
    prefs: &Value,
    config_name: &str,
    options: Option<&Value>,
) -> Result<Value, String> {
    let config = find_config_by_name(paths, prefs, config_name)?;
    let safe_stem = sanitize_config_name(
        config["name"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(config_name),
    );
    let safe_appid = sanitize_config_name(config["appid"].as_str().unwrap_or(""));
    let platform = normalize_platform_token(config["platform"].as_str().unwrap_or(""));
    let acct_id = resolve_scoped_account_id(prefs, options, &platform);

    let save_path_str = options
        .and_then(|o| o.get("savePath").or_else(|| o.get("save_path")))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            config["save_path"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("")
        .to_string();

    let mut saved_map = Map::new();

    // 1. Read ach_cache from write dir first (isolated writes), then legacy read dir.
    let mut cache_candidates = if paths.write_ach_cache_dir != paths.ach_cache_dir {
        find_matching_ach_cache_files(
            &paths.write_ach_cache_dir,
            &safe_stem,
            &safe_appid,
            &platform,
            &acct_id,
        )
    } else {
        Vec::new()
    };
    for p in find_matching_ach_cache_files(&paths.ach_cache_dir, &safe_stem, &safe_appid, &platform, &acct_id) {
        if !cache_candidates.contains(&p) {
            cache_candidates.push(p);
        }
    }
    if let Some(primary_cache) = cache_candidates.first() {
        if let Some(raw_cache) = read_json_safe(primary_cache) {
            merge_saved_value(&mut saved_map, &raw_cache, false);
        }
    }

    let schema_rows = read_achievement_data(paths, prefs, config_name, Some(&json!({ "includeRarity": false })))
        .ok()
        .and_then(|v| v.get("achievements").and_then(Value::as_array).cloned())
        .unwrap_or_default();

    // 2. Read <save_path>/achievements.json or binary/INI emulator save formats.
    if !save_path_str.is_empty() {
        let sp = Path::new(&save_path_str);
        let save_json = if sp.is_file() {
            sp.to_path_buf()
        } else {
            sp.join("achievements.json")
        };
        if save_json.is_file() {
            if let Some(raw_save) = read_json_safe(&save_json) {
                merge_saved_value(&mut saved_map, &raw_save, true);
            }
        } else if let Some(parsed_map) = save_parsers::read_platform_save_snapshot(sp, &schema_rows) {
            merge_saved_value(&mut saved_map, &Value::Object(parsed_map), true);
        }
    }

    // 2b. Modular per-game & engine save-file parsers (merge only un-earned entries).
    let parser_eval = save_parsers::evaluate_game_save_parsers_for_rules(paths, &config, &schema_rows);
    if let Some(inferred_map) = parser_eval.get("inferred").and_then(Value::as_object) {
        if !inferred_map.is_empty() {
            let mut filtered = Map::new();
            for (k, v) in inferred_map {
                let already_earned = saved_map
                    .get(k)
                    .and_then(|cur| cur.get("earned"))
                    .and_then(Value::as_bool)
                    == Some(true);
                if !already_earned {
                    filtered.insert(k.clone(), v.clone());
                }
            }
            if !filtered.is_empty() {
                merge_saved_value(&mut saved_map, &Value::Object(filtered), true);
            }
        }
    }

    // 3. Apply config["manual_achievements"] overrides last.
    if let Some(manual) = config.get("manual_achievements") {
        merge_saved_value(&mut saved_map, manual, false);
    }

    let pins_path = pins_file_path(paths, &safe_stem);
    let achievement_pins = read_json_safe(&pins_path).unwrap_or_else(|| {
        json!({
            "configName": safe_stem,
            "ids": [],
            "revision": 0,
            "scope": "local",
        })
    });

    Ok(json!({
        "achievements": Value::Object(saved_map),
        "save_path": save_path_str,
        "achievementPins": achievement_pins,
    }))
}

#[tauri::command]
pub fn load_achievement_data(
    config_name: String,
    options: Option<Value>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    read_achievement_data(&state.paths, &prefs, &config_name, options.as_ref())
}

#[tauri::command]
pub async fn load_saved_achievements(
    config_name: String,
    options: Option<Value>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let paths = state.paths.clone();
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    let cache_only = options
        .as_ref()
        .and_then(|o| o.get("cacheOnly"))
        .and_then(Value::as_bool)
        .unwrap_or(false);

    if !cache_only {
        if let Ok(config) = find_config_by_name(&paths, &prefs, &config_name) {
            let platform = normalize_platform_token(config["platform"].as_str().unwrap_or(""));
            if platform == "epic-official" {
                let schema_rows = read_achievement_data(&paths, &prefs, &config_name, None)
                    .ok()
                    .and_then(|v| v.get("achievements").and_then(Value::as_array).cloned())
                    .unwrap_or_default();
                let _ = epic::sync_epic_achievements_for_config(&paths, &prefs, &config, &schema_rows)
                    .await;
            }
        }
    }

    read_saved_achievements(&paths, &prefs, &config_name, options.as_ref())
}

fn pins_file_path(paths: &AppPaths, config_name: &str) -> PathBuf {
    let safe = sanitize_config_name(config_name);
    paths
        .write_schema_dir
        .join("_pins")
        .join(format!("{safe}.json"))
}

#[tauri::command]
pub fn achievement_manual_state(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let action = payload.get("action").and_then(Value::as_str).unwrap_or("").trim();
    if matches!(
        action,
        "lock-capabilities" | "prepare-lock" | "mark-locked" | "prepare-restore" | "restore-locked"
    ) {
        if action == "lock-capabilities" {
            return json!({ "success": true, "supported": true, "restorable": true, "format": "ach_cache" });
        }
        let cfg_name = payload.get("configName").and_then(Value::as_str).unwrap_or("").trim();
        let names: Vec<String> = payload
            .get("achievementNames")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
            .unwrap_or_default();
        if action == "prepare-lock" || action == "prepare-restore" {
            return json!({
                "success": true,
                "supported": true,
                "restorable": true,
                "count": names.len(),
                "configName": cfg_name,
            });
        }
        let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
        let Ok(mut cfg) = find_config_by_name(&state.paths, &prefs, cfg_name) else {
            return json!({ "success": false, "error": "config not found" });
        };
        let lock_mode = action == "mark-locked";
        let mut manual_map = cfg
            .get("manual_achievements")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        for name in &names {
            if lock_mode {
                manual_map.insert(name.clone(), json!({ "earned": false, "earned_time": Value::Null, "locked": true }));
            } else {
                manual_map.remove(name);
            }
        }
        if let Some(obj) = cfg.as_object_mut() {
            obj.insert("manual_achievements".to_string(), Value::Object(manual_map));
        }
        let _ = write_config_preserving_fields(&state.paths, &cfg);
        let _ = app.emit("refresh-achievements-table", json!({ "configName": cfg_name }));
        let _ = app.emit("configs:changed", json!({ "configName": cfg_name }));
        return json!({ "success": true, "supported": true, "updatedCount": names.len() });
    }

    let config_name = payload
        .get("configName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let mut names: Vec<String> = payload
        .get("achievementNames")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string).collect())
        .unwrap_or_default();
    if let Some(single) = payload.get("achievementName").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        if !names.iter().any(|n| n == single) {
            names.push(single.to_string());
        }
    }
    if config_name.is_empty() || names.is_empty() {
        return json!({ "success": false, "error": "configName and achievementName are required" });
    }
    if action != "mark-unlocked" && action != "clear-manual" {
        return json!({ "success": false, "error": "unsupported manual achievement action" });
    }

    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let Ok(mut cfg) = find_config_by_name(&state.paths, &prefs, &config_name) else {
        return json!({ "success": false, "error": "config not found" });
    };
    let platform = normalize_platform_token(cfg["platform"].as_str().unwrap_or(""));
    let acct_id = resolve_scoped_account_id(&prefs, None, &platform);
    let now_sec = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let mut manual_map = cfg
        .get("manual_achievements")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let mut cache_patch = Map::new();

    for name in &names {
        if action == "mark-unlocked" {
            let entry = json!({ "earned": true, "earned_time": now_sec, "manual": true });
            manual_map.insert(name.clone(), entry.clone());
            cache_patch.insert(name.clone(), entry);
        } else {
            manual_map.remove(name);
            cache_patch.insert(name.clone(), json!({ "earned": false, "earned_time": Value::Null }));
        }
    }
    if let Some(obj) = cfg.as_object_mut() {
        obj.insert("manual_achievements".to_string(), Value::Object(manual_map));
    }
    if let Err(err) = write_config_preserving_fields(&state.paths, &cfg) {
        return json!({ "success": false, "error": err });
    }
    let _ = write_ach_cache_snapshot(
        &state.paths,
        cfg["name"].as_str().unwrap_or(&config_name),
        &platform,
        &acct_id,
        &cache_patch,
    );
    let summary_write_path = state.paths.write_user_data_dir.join("dashboard-summary.json");
    if summary_write_path.is_file() {
        let _ = std::fs::remove_file(&summary_write_path);
    }

    let _ = app.emit("refresh-achievements-table", json!({ "configName": config_name }));
    let _ = app.emit("configs:changed", json!({ "configName": config_name }));
    let saved = read_saved_achievements(&state.paths, &prefs, &config_name, None)
        .unwrap_or_else(|_| json!({ "achievements": {} }));
    json!({
        "success": true,
        "updatedCount": names.len(),
        "achievements": saved["achievements"],
    })
}

#[tauri::command]
pub fn achievement_pins_set(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let config_name = payload
        .get("configName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if config_name.is_empty() {
        return json!({ "success": false, "error": "configName is required" });
    }
    let pinned = payload.get("pinned").and_then(Value::as_bool).unwrap_or(true);
    let incoming: Vec<String> = payload
        .get("achievementNames")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string).collect())
        .unwrap_or_default();

    let path = pins_file_path(&state.paths, &config_name);
    let mut existing = read_json_safe(&path).unwrap_or_else(|| json!({ "ids": [], "revision": 0, "scope": "local" }));
    let mut ids: Vec<String> = existing
        .get("ids")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();
    let rev = existing.get("revision").and_then(Value::as_u64).unwrap_or(0) + 1;

    if pinned {
        for name in incoming {
            if !ids.contains(&name) && ids.len() < 12 {
                ids.push(name);
            }
        }
    } else {
        ids.retain(|id| !incoming.contains(id));
    }

    existing = json!({
        "configName": config_name,
        "ids": ids,
        "revision": rev,
        "scope": "local",
    });
    if let Err(err) = atomic_write_json(&path, &existing) {
        return json!({ "success": false, "error": err.to_string() });
    }
    let _ = app.emit("achievement-pins:changed", existing.clone());
    json!({
        "success": true,
        "configName": config_name,
        "ids": existing["ids"],
        "revision": rev,
        "scope": "local",
    })
}

#[tauri::command]
pub fn platinum_manual(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let config_name = payload
        .get("configName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let suppress_notify = payload.get("suppressNotify").and_then(Value::as_bool).unwrap_or(false);
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let Ok(mut cfg) = find_config_by_name(&state.paths, &prefs, &config_name) else {
        return json!({ "flagged": false });
    };
    let already_flagged = cfg["platinum"].as_bool() == Some(true);
    let uses_native = cfg["native_platinum"].as_bool() == Some(true);
    if !already_flagged {
        if let Some(obj) = cfg.as_object_mut() {
            obj.insert("platinum".to_string(), Value::Bool(true));
        }
        let _ = write_config_preserving_fields(&state.paths, &cfg);
        let _ = app.emit("configs:changed", json!({ "configName": config_name }));
    }
    let disable_plat = prefs.get("disablePlatinum").and_then(Value::as_bool).unwrap_or(false);
    if !suppress_notify && !uses_native && !disable_plat && !already_flagged {
        let display = cfg["displayName"].as_str().unwrap_or(&config_name);
        let _ = crate::commands::notifications::show_notification_popup(
            "platinum".to_string(),
            json!({
                "displayName": format!("{display} — 100% Completed"),
                "description": "You've unlocked all achievements!",
                "isPlatinum": true,
                "configName": config_name,
            }),
            app,
            state,
        );
    }
    json!({ "flagged": true })
}

#[tauri::command]
pub async fn rarity_refresh_selected_config(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let config_name = payload
        .as_str()
        .or_else(|| payload.get("configName").and_then(Value::as_str))
        .unwrap_or("")
        .trim()
        .to_string();
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let cfg = find_config_by_name(&state.paths, &prefs, &config_name)?;
    let appid = cfg["appid"].as_str().unwrap_or("").trim().to_string();
    if appid.is_empty() || !appid.chars().all(|c| c.is_ascii_digit()) {
        return Ok(json!({ "success": false, "error": "Steam AppID required to refresh global rarity." }));
    }

    let url = format!(
        "https://api.steampowered.com/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v0002/?gameid={appid}"
    );
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("Achievements")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let safe_stem = sanitize_config_name(cfg["name"].as_str().unwrap_or(&config_name));
    let target = state
        .paths
        .write_schema_dir
        .join(&safe_stem)
        .join("achievementpercentages.json");
    atomic_write_json(&target, &body).map_err(|e| e.to_string())?;
    let _ = app.emit("refresh-achievements-table", json!({ "configName": config_name }));
    Ok(json!({ "success": true }))
}

#[tauri::command]
pub async fn platinum_find_selected_config(
    config_name: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let data = read_achievement_data(&state.paths, &prefs, &config_name, None)?;
    let arr = data.get("achievements").and_then(Value::as_array).cloned().unwrap_or_default();
    let found = arr.iter().find(|a| {
        let name = a.get("displayName").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
        let tier = a.get("trophyType").or_else(|| a.get("trophy_type")).and_then(Value::as_str).unwrap_or("");
        tier.eq_ignore_ascii_case("platinum") || name.contains("platinum") || name.contains("100%")
    });
    Ok(json!({
        "success": true,
        "found": found.is_some(),
        "achievement": found.cloned().unwrap_or(Value::Null),
    }))
}

#[tauri::command]
pub async fn schema_regenerate(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let config_name = payload
        .get("name")
        .or_else(|| payload.get("configName"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if config_name.is_empty() {
        return Ok(json!({ "success": false, "message": "Config name is required." }));
    }
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let cfg = find_config_by_name(&state.paths, &prefs, &config_name)?;
    let platform = normalize_platform_token(cfg["platform"].as_str().unwrap_or(""));

    if platform == "epic-official" {
        let schema_rows = read_achievement_data(&state.paths, &prefs, &config_name, None)
            .ok()
            .and_then(|v| v.get("achievements").and_then(Value::as_array).cloned())
            .unwrap_or_default();
        let synced = epic::sync_epic_achievements_for_config(&state.paths, &prefs, &cfg, &schema_rows)
            .await
            .unwrap_or_default();
        let unlocked_count = synced
            .values()
            .filter(|v| v.get("earned").and_then(Value::as_bool) == Some(true))
            .count();
        let _ = app.emit("config:schema-ready", json!({ "configName": config_name }));
        return Ok(json!({
            "success": true,
            "message": format!("Synced Epic schema ({unlocked_count} unlocked entries)."),
        }));
    }

    let _ = rarity_refresh_selected_config(json!({ "configName": config_name }), app.clone(), state).await;
    let _ = app.emit("config:schema-ready", json!({ "configName": config_name }));
    Ok(json!({
        "success": true,
        "message": "Schema and percentages refreshed.",
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::resolve_app_paths;
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn test_load_achievement_data_and_saved_cache() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        fs::create_dir_all(&paths.configs_dir).unwrap();
        fs::create_dir_all(&paths.ach_cache_dir).unwrap();

        let game_cfg_dir = tmp.path().join("game_cfg");
        let save_dir = tmp.path().join("game_save");
        fs::create_dir_all(&game_cfg_dir).unwrap();
        fs::create_dir_all(&save_dir).unwrap();

        fs::write(
            game_cfg_dir.join("achievements.json"),
            r#"[
                {"name":"ACH_FIRST","displayName":"First Blood","description":"Win once"},
                {"name":"ACH_SECOND","displayName":"Veteran","description":"Win ten times"},
                {"name":"ACH_THIRD","displayName":"Manual","description":"Manual override"}
            ]"#,
        )
        .unwrap();

        fs::write(
            game_cfg_dir.join("achievementpercentages.json"),
            r#"{
                "achievementpercentages": {
                    "achievements": [
                        {"name": "ACH_FIRST", "percent": 55.5},
                        {"name": "ACH_SECOND", "percent": 12.25}
                    ]
                }
            }"#,
        )
        .unwrap();

        fs::write(
            paths.configs_dir.join("Halo.json"),
            serde_json::to_string_pretty(&json!({
                "name": "Halo",
                "displayName": "Halo",
                "appid": "976730",
                "config_path": game_cfg_dir.to_string_lossy(),
                "save_path": save_dir.to_string_lossy(),
                "manual_achievements": {
                    "ACH_THIRD": { "earned": true, "earned_time": 1700000300 }
                }
            }))
            .unwrap(),
        )
        .unwrap();

        fs::write(
            paths.ach_cache_dir.join("Halo.json"),
            r#"{
                "ACH_FIRST": { "unlocked": true, "unlock_time": 1700000100 },
                "ACH_SECOND": { "earned": false }
            }"#,
        )
        .unwrap();

        fs::write(
            save_dir.join("achievements.json"),
            r#"{
                "ACH_SECOND": { "earned": true, "earned_time": 1700000200 }
            }"#,
        )
        .unwrap();

        let prefs = json!({});
        let data = read_achievement_data(&paths, &prefs, "Halo", None)
            .expect("load_achievement_data should succeed");
        assert_eq!(data["config_path"], game_cfg_dir.to_string_lossy().as_ref());
        let list = data["achievements"].as_array().expect("achievements array");
        assert_eq!(list.len(), 3);
        assert_eq!(list[0]["rarity"], 55.5);
        assert_eq!(list[1]["rarity"], 12.25);

        let no_rarity = read_achievement_data(
            &paths,
            &prefs,
            "Halo",
            Some(&json!({ "includeRarity": false })),
        )
        .expect("includeRarity false should succeed");
        assert!(no_rarity["achievements"][0].get("rarity").is_none());

        let saved = read_saved_achievements(&paths, &prefs, "Halo", None)
            .expect("load_saved_achievements should succeed");
        assert_eq!(saved["save_path"], save_dir.to_string_lossy().as_ref());
        assert_eq!(saved["achievements"]["ACH_FIRST"]["earned"], true);
        assert_eq!(saved["achievements"]["ACH_FIRST"]["earned_time"], 1700000100);
        assert_eq!(saved["achievements"]["ACH_SECOND"]["earned"], true);
        assert_eq!(saved["achievements"]["ACH_SECOND"]["earned_time"], 1700000200);
        assert_eq!(saved["achievements"]["ACH_THIRD"]["earned"], true);
        assert_eq!(saved["achievements"]["ACH_THIRD"]["earned_time"], 1700000300);

        // Corrupt ach_cache must not panic
        fs::write(paths.ach_cache_dir.join("Halo.json"), "{corrupt").unwrap();
        let saved_corrupt = read_saved_achievements(&paths, &prefs, "Halo", None)
            .expect("corrupt ach_cache should still succeed cleanly");
        assert_eq!(saved_corrupt["achievements"]["ACH_THIRD"]["earned"], true);

        // Corrupt achievementpercentages.json must not fail load_achievement_data
        fs::write(game_cfg_dir.join("achievementpercentages.json"), "{bad").unwrap();
        let data_bad_pct = read_achievement_data(&paths, &prefs, "Halo", None)
            .expect("corrupt percentages file should not fail");
        assert_eq!(data_bad_pct["achievements"].as_array().unwrap().len(), 3);

        // Fallback to <ach_cache_dir>/<appid>.json and steam_settings/achievements.json priority
        fs::remove_file(paths.ach_cache_dir.join("Halo.json")).unwrap();
        fs::write(
            paths.ach_cache_dir.join("976730.json"),
            r#"{"ACH_FIRST":{"earned":true,"earned_time":42}}"#,
        )
        .unwrap();
        let saved_appid_cache = read_saved_achievements(&paths, &prefs, "Halo", None).unwrap();
        assert_eq!(saved_appid_cache["achievements"]["ACH_FIRST"]["earned"], true);
        assert_eq!(saved_appid_cache["achievements"]["ACH_FIRST"]["earned_time"], 42);

        let steam_settings_dir = game_cfg_dir.join("steam_settings");
        fs::create_dir_all(&steam_settings_dir).unwrap();
        fs::write(
            steam_settings_dir.join("achievements.json"),
            r#"[{"name":"ACH_STEAM","displayName":"Steam Settings Priority"}]"#,
        )
        .unwrap();
        let steam_data = read_achievement_data(&paths, &prefs, "Halo", None).unwrap();
        assert_eq!(
            steam_data["config_path"],
            steam_settings_dir.to_string_lossy().as_ref()
        );
        assert_eq!(steam_data["achievements"][0]["name"], "ACH_STEAM");
    }

    #[test]
    fn test_read_saved_achievements_matches_platform_and_scoped_ach_cache_filenames() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        fs::create_dir_all(&paths.configs_dir).unwrap();
        fs::create_dir_all(&paths.ach_cache_dir).unwrap();

        fs::write(
            paths.configs_dir.join("Borderlands 3 (Steam).json"),
            serde_json::to_string_pretty(&json!({
                "name": "Borderlands 3 (Steam)",
                "appid": "397540",
                "platform": "steam-official"
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(
            paths
                .ach_cache_dir
                .join("Borderlands 3 (Steam)_steam-official_acct_1259755900_achievements_cache.json"),
            r#"{"Achievement_1":{"earned":true,"earned_time":1760107352}}"#,
        )
        .unwrap();

        fs::write(
            paths.configs_dir.join("TEKKEN 8.json"),
            serde_json::to_string_pretty(&json!({
                "name": "TEKKEN 8",
                "appid": "1778820",
                "platform": "steam"
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(
            paths
                .ach_cache_dir
                .join("TEKKEN 8_steam_achievements_cache.json"),
            r#"{"ACH_WIN":{"earned":true,"earned_time":1780469768}}"#,
        )
        .unwrap();

        let prefs = json!({ "steamOfficialSteamId": "" });
        let bl3 = read_saved_achievements(&paths, &prefs, "Borderlands 3 (Steam)", None)
            .expect("scoped steam-official cache should load");
        assert_eq!(bl3["achievements"]["Achievement_1"]["earned"], true);
        assert_eq!(bl3["achievements"]["Achievement_1"]["earned_time"], 1760107352);

        let t8 = read_saved_achievements(&paths, &prefs, "TEKKEN 8", None)
            .expect("steam cache should load");
        assert_eq!(t8["achievements"]["ACH_WIN"]["earned"], true);
    }
}
