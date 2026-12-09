use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use tauri::State;

use crate::app_state::AppState;
use crate::commands::configs::{find_config_by_name, has_path_traversal, sanitize_config_name};
use crate::commands::read_json_safe;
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
            let rarity_map = load_rarity_map(&found_dir.join("achievementpercentages.json"));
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

    // 1. Read ach_cache/<safe_stem>.json (with <appid>.json fallback).
    let mut cache_loaded = false;
    if !safe_stem.is_empty() {
        let stem_cache = paths.ach_cache_dir.join(format!("{safe_stem}.json"));
        if stem_cache.is_file() {
            if let Some(raw_cache) = read_json_safe(&stem_cache) {
                merge_saved_value(&mut saved_map, &raw_cache, false);
                cache_loaded = true;
            }
        }
    }
    if !cache_loaded && !safe_appid.is_empty() {
        let appid_cache = paths.ach_cache_dir.join(format!("{safe_appid}.json"));
        if appid_cache.is_file() {
            if let Some(raw_cache) = read_json_safe(&appid_cache) {
                merge_saved_value(&mut saved_map, &raw_cache, false);
            }
        }
    }

    // 2. Read <save_path>/achievements.json if present.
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
        }
    }

    // 3. Apply config["manual_achievements"] overrides last.
    if let Some(manual) = config.get("manual_achievements") {
        merge_saved_value(&mut saved_map, manual, false);
    }

    Ok(json!({
        "achievements": Value::Object(saved_map),
        "save_path": save_path_str,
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
pub fn load_saved_achievements(
    config_name: String,
    options: Option<Value>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    read_saved_achievements(&state.paths, &prefs, &config_name, options.as_ref())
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
}
