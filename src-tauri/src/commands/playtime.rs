use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::app_state::AppState;
use crate::commands::accounts::read_steam_root_dir;
use crate::commands::configs::load_configs_from;
use crate::commands::media::{read_playtime_last_played, read_playtime_totals, value_as_pos_u64};
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;

static PLAYTIME_IO_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SteamLocalPlaytime {
    pub minutes: u64,
    pub last_played_secs: u64,
}

fn tokenize_vdf_quoted_and_braces(text: &str) -> Vec<String> {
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

pub fn parse_steam_localconfig_playtime(vdf_text: &str) -> HashMap<String, SteamLocalPlaytime> {
    let tokens = tokenize_vdf_quoted_and_braces(vdf_text);
    let mut result = HashMap::new();
    let mut stack: Vec<String> = Vec::new();
    let mut cur_key: Option<String> = None;
    let mut cur_appid: Option<String> = None;
    let mut cur_entry = SteamLocalPlaytime::default();
    let mut i = 0usize;

    while i < tokens.len() {
        let tok = &tokens[i];
        if tok == "{" {
            let section = cur_key.take().unwrap_or_default();
            let in_apps = stack.last().is_some_and(|s| s.eq_ignore_ascii_case("apps"));
            if in_apps && !section.is_empty() && section.chars().all(|c| c.is_ascii_digit()) {
                cur_appid = Some(section.clone());
                cur_entry = SteamLocalPlaytime::default();
            }
            stack.push(section);
            i += 1;
            continue;
        }
        if tok == "}" {
            if let Some(appid) = cur_appid.take() {
                if cur_entry.minutes > 0 {
                    result.insert(appid, cur_entry);
                }
            }
            stack.pop();
            cur_key = None;
            i += 1;
            continue;
        }
        if i + 1 < tokens.len() && tokens[i + 1] == "{" {
            cur_key = Some(tok.clone());
            i += 1;
            continue;
        }
        if i + 1 < tokens.len() && tokens[i + 1] != "}" {
            if cur_appid.is_some() {
                if tok.eq_ignore_ascii_case("Playtime") {
                    if let Ok(mins) = tokens[i + 1].trim().parse::<u64>() {
                        cur_entry.minutes = cur_entry.minutes.max(mins);
                    }
                } else if tok.eq_ignore_ascii_case("LastPlayed") {
                    if let Ok(ts) = tokens[i + 1].trim().parse::<u64>() {
                        cur_entry.last_played_secs = cur_entry.last_played_secs.max(ts);
                    }
                }
            }
            cur_key = None;
            i += 2;
            continue;
        }
        cur_key = Some(tok.clone());
        i += 1;
    }

    result
}

fn collect_steam_localconfig_files(steam_root: &Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    let userdata = steam_root.join("userdata");
    let Ok(entries) = fs::read_dir(userdata) else {
        return out;
    };
    for entry in entries.flatten() {
        let p = entry.path().join("config").join("localconfig.vdf");
        if p.is_file() {
            out.push(p);
        }
    }
    out
}

/// Atomically merges external playtime totals `(config_name, total_ms, last_played_ms)` when higher.
pub fn upsert_external_playtime_batch(
    paths: &AppPaths,
    updates: &[(String, u64, u64)],
    source: &str,
) -> Vec<(String, u64)> {
    if updates.is_empty() {
        return Vec::new();
    }

    let _guard = PLAYTIME_IO_LOCK.lock().ok();
    let totals_path = paths.write_user_data_dir.join("playtime-totals.json");
    let mut totals_map = read_json_safe(&totals_path)
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_else(|| read_playtime_totals(paths).as_object().cloned().unwrap_or_default());

    let lp_path = paths.write_user_data_dir.join("playtime-last-played.json");
    let mut lp_map = read_json_safe(&lp_path)
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_else(|| read_playtime_last_played(paths).as_object().cloned().unwrap_or_default());

    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let mut updated = Vec::new();
    let mut lp_changed = false;
    for (name, ext_ms, ext_lp_ms) in updates {
        if name.trim().is_empty() || *ext_ms == 0 {
            continue;
        }
        let existing_ms = totals_map.get(name).map(extract_total_ms).unwrap_or(0);
        if *ext_ms > existing_ms {
            let entry_ts = if *ext_lp_ms > 0 { *ext_lp_ms } else { now_ms };
            totals_map.insert(
                name.clone(),
                json!({
                    "totalMs": *ext_ms,
                    "updatedAt": entry_ts,
                    "source": source,
                }),
            );
            updated.push((name.clone(), *ext_ms));
        }
        if *ext_lp_ms > 0 {
            let existing_lp = lp_map.get(name).and_then(Value::as_u64).unwrap_or(0);
            if *ext_lp_ms > existing_lp {
                lp_map.insert(name.clone(), json!(*ext_lp_ms));
                lp_changed = true;
            }
        } else if *ext_ms > existing_ms && !lp_map.contains_key(name) && now_ms > 0 {
            lp_map.insert(name.clone(), json!(now_ms));
            lp_changed = true;
        }
    }

    if !updated.is_empty() {
        let _ = atomic_write_json(&totals_path, &Value::Object(totals_map));
    }
    if !updated.is_empty() || lp_changed {
        let _ = atomic_write_json(&lp_path, &Value::Object(lp_map));
    }
    updated
}

/// Imports Steam playtime/lastPlayed from `localconfig.vdf` when higher than tracked values.
pub fn sync_steam_localconfig_playtime(paths: &AppPaths, prefs: &Value) -> usize {
    let Some(steam_root) = read_steam_root_dir() else {
        return 0;
    };
    let mut by_appid: HashMap<String, SteamLocalPlaytime> = HashMap::new();
    for vdf_path in collect_steam_localconfig_files(&steam_root) {
        let Ok(txt) = fs::read_to_string(&vdf_path) else {
            continue;
        };
        for (appid, stats) in parse_steam_localconfig_playtime(&txt) {
            let entry = by_appid.entry(appid).or_default();
            entry.minutes = entry.minutes.max(stats.minutes);
            entry.last_played_secs = entry.last_played_secs.max(stats.last_played_secs);
        }
    }
    if by_appid.is_empty() {
        return 0;
    }

    let configs = load_configs_from(paths, prefs).unwrap_or_default();
    if configs.is_empty() {
        return 0;
    }

    let mut updates = Vec::new();
    for cfg in configs {
        let plat = cfg.get("platform").and_then(Value::as_str).unwrap_or("").trim().to_ascii_lowercase();
        if !plat.is_empty() && !matches!(plat.as_str(), "steam" | "steam-official") {
            continue;
        }
        let Some(name) = cfg.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let appid = cfg.get("appid").and_then(Value::as_str).or_else(|| cfg.get("appId").and_then(Value::as_str)).unwrap_or("").trim();
        let Some(stats) = by_appid.get(appid) else {
            continue;
        };
        let steam_ms = stats.minutes.saturating_mul(60_000);
        if steam_ms == 0 {
            continue;
        }
        let steam_lp_ms = stats.last_played_secs.saturating_mul(1000);
        updates.push((name.to_string(), steam_ms, steam_lp_ms));
    }

    upsert_external_playtime_batch(paths, &updates, "steam-localconfig").len()
}

fn extract_total_ms(entry: &Value) -> u64 {
    match entry {
        Value::Number(n) => n.as_u64().unwrap_or(0),
        Value::Object(obj) => obj
            .get("totalMs")
            .or_else(|| obj.get("total"))
            .and_then(Value::as_u64)
            .unwrap_or(0),
        _ => 0,
    }
}

pub fn write_playtime_total(paths: &AppPaths, config_name: &str, total_ms: u64, now_ms: u64) -> Result<(), String> {
    let _guard = PLAYTIME_IO_LOCK.lock().ok();
    write_playtime_total_inner(paths, config_name, total_ms, now_ms)
}

fn write_playtime_total_inner(paths: &AppPaths, config_name: &str, total_ms: u64, now_ms: u64) -> Result<(), String> {
    let totals_path = paths.write_user_data_dir.join("playtime-totals.json");
    let mut totals_map = read_json_safe(&totals_path)
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_else(|| {
            read_playtime_totals(paths)
                .as_object()
                .cloned()
                .unwrap_or_default()
        });
    totals_map.insert(
        config_name.to_string(),
        json!({
            "totalMs": total_ms,
            "updatedAt": now_ms,
        }),
    );
    atomic_write_json(&totals_path, &Value::Object(totals_map)).map_err(|e| e.to_string())?;

    let lp_path = paths.write_user_data_dir.join("playtime-last-played.json");
    let mut lp_map = read_json_safe(&lp_path)
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_else(|| {
            read_playtime_last_played(paths)
                .as_object()
                .cloned()
                .unwrap_or_default()
        });
    lp_map.insert(config_name.to_string(), json!(now_ms));
    let _ = atomic_write_json(&lp_path, &Value::Object(lp_map));
    Ok(())
}

pub fn accumulate_playtime_ms(paths: &AppPaths, config_name: &str, delta_ms: u64) -> Result<(u64, u64), String> {
    let _guard = PLAYTIME_IO_LOCK.lock().ok();
    let cur = read_playtime_totals(paths);
    let prev_ms = cur
        .get(config_name)
        .map(extract_total_ms)
        .unwrap_or(0);
    let next_ms = prev_ms.saturating_add(delta_ms);
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    write_playtime_total_inner(paths, config_name, next_ms, now_ms)?;
    Ok((next_ms, now_ms))
}

pub fn read_playtime_entry(paths: &AppPaths, config_name: &str) -> Value {
    let key = config_name.trim();
    if key.is_empty() {
        return json!({ "totalMs": 0, "updatedAt": 0 });
    }
    let totals = read_playtime_totals(paths);
    let lp = read_playtime_last_played(paths);

    let total_entry = totals.get(key);
    let total_ms = total_entry.map(extract_total_ms).unwrap_or(0);
    let entry_updated_at = total_entry
        .and_then(|v| v.as_object())
        .and_then(|obj| {
            ["updatedAt", "lastPlayed", "last_played", "lastPlayedAt"]
                .iter()
                .find_map(|k| obj.get(*k).and_then(value_as_pos_u64))
        })
        .unwrap_or(0);
    let lp_ts = lp.get(key).and_then(value_as_pos_u64).unwrap_or(0);
    let updated_at = entry_updated_at.max(lp_ts);

    json!({
        "totalMs": total_ms,
        "updatedAt": updated_at,
    })
}

#[tauri::command]
pub fn playtime_get_total(config_name: String, state: State<'_, AppState>) -> Value {
    read_playtime_entry(&state.paths, &config_name)
}

#[tauri::command]
pub fn playtime_set_total(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let config_name = payload
        .get("configName")
        .or_else(|| payload.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if config_name.is_empty() {
        return json!({ "success": false, "error": "configName is required" });
    }
    let total_ms = payload
        .get("totalMs")
        .and_then(Value::as_u64)
        .or_else(|| payload.get("totalMinutes").and_then(Value::as_u64).map(|m| m * 60_000))
        .unwrap_or(0);
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    match write_playtime_total(&state.paths, &config_name, total_ms, now_ms) {
        Ok(()) => {
            let totals = read_playtime_totals(&state.paths);
            let lp = read_playtime_last_played(&state.paths);
            let _ = app.emit(
                "playtime:update",
                json!({
                    "configName": config_name,
                    "totalMs": total_ms,
                    "updatedAt": now_ms,
                    "totals": totals,
                }),
            );
            let _ = app.emit(
                "playtime:last-played-updated",
                json!({
                    "configName": config_name,
                    "lastPlayedAt": now_ms,
                    "updatedAt": now_ms,
                    "lastPlayed": lp,
                }),
            );
            json!({ "success": true, "ok": true, "totalMs": total_ms, "updatedAt": now_ms })
        }
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[cfg(test)]
mod tests {
    use super::parse_steam_localconfig_playtime;

    #[test]
    fn parses_steam_localconfig_apps_playtime_and_last_played() {
        let sample = r#"
"UserLocalConfigStore"
{
	"Software"
	{
		"Valve"
		{
			"Steam"
			{
				"apps"
				{
					"243470"
					{
						"LastPlayed"		"1765000000"
						"Playtime"		"2297"
					}
					"1237970"
					{
						"Playtime"		"636"
					}
					"999999"
					{
						"Playtime"		"0"
					}
				}
			}
		}
	}
}
"#;
        let parsed = parse_steam_localconfig_playtime(sample);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed["243470"].minutes, 2297);
        assert_eq!(parsed["243470"].last_played_secs, 1765000000);
        assert_eq!(parsed["1237970"].minutes, 636);
        assert!(!parsed.contains_key("999999"));
    }

    #[test]
    fn returns_total_ms_and_updated_at_for_playtime_entry() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let fake_target = root.join("src-tauri/target/debug");
        std::fs::create_dir_all(&fake_target).unwrap();
        let paths = crate::paths::resolve_app_paths(fake_target, root.join("roaming"), false);
        std::fs::create_dir_all(&paths.write_user_data_dir).unwrap();

        let (next_ms, updated_at) =
            super::accumulate_playtime_ms(&paths, "Phantom Blade Zero", 5_000).unwrap();
        assert_eq!(next_ms, 5_000);
        assert!(updated_at > 0);

        let entry = super::read_playtime_entry(&paths, "Phantom Blade Zero");
        assert_eq!(entry["totalMs"], 5_000);
        assert_eq!(entry["updatedAt"], updated_at);
    }
}
