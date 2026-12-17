use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::app_state::AppState;
use crate::commands::configs::find_config_by_name;
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;

static SAVE_BACKUP_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Default)]
pub struct LudusaviConfigSummary {
    pub config_dir: PathBuf,
    pub backup_path: String,
    pub restore_path: String,
    pub cloud_synchronize: bool,
    pub cloud_remote: String,
    pub roots: Vec<(String, PathBuf)>,
}

fn unquote_yaml_scalar(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        trimmed[1..trimmed.len() - 1].to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn ludusavi_config_dir() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("ludusavi"))
}

pub fn parse_ludusavi_config_yaml(yaml: &str, config_dir: PathBuf) -> LudusaviConfigSummary {
    let mut summary = LudusaviConfigSummary {
        config_dir,
        ..Default::default()
    };
    let mut section = "";
    let mut subsection = "";
    let mut cur_root_store = String::new();

    for raw_line in yaml.lines() {
        let line_no_cr = raw_line.trim_end_matches('\r');
        let trimmed = line_no_cr.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed == "---" {
            continue;
        }
        let indent = line_no_cr.len() - line_no_cr.trim_start().len();
        if indent == 0 {
            cur_root_store.clear();
            subsection = "";
            if let Some(key) = trimmed.strip_suffix(':') {
                section = match key.trim() {
                    "roots" => "roots",
                    "backup" => "backup",
                    "restore" => "restore",
                    "cloud" => "cloud",
                    _ => "",
                };
            } else {
                section = "";
            }
            continue;
        }

        match section {
            "roots" => {
                if let Some(rest) = trimmed.strip_prefix("- store:") {
                    cur_root_store = unquote_yaml_scalar(rest);
                } else if let Some(rest) = trimmed.strip_prefix("store:") {
                    cur_root_store = unquote_yaml_scalar(rest);
                } else if let Some(rest) = trimmed.strip_prefix("path:") {
                    let p = unquote_yaml_scalar(rest);
                    if !p.is_empty() {
                        summary.roots.push((cur_root_store.clone(), PathBuf::from(p)));
                    }
                } else if let Some(rest) = trimmed.strip_prefix("- path:") {
                    let p = unquote_yaml_scalar(rest);
                    if !p.is_empty() {
                        summary.roots.push((cur_root_store.clone(), PathBuf::from(p)));
                    }
                }
            }
            "backup" => {
                if indent == 2 {
                    if let Some(rest) = trimmed.strip_prefix("path:") {
                        summary.backup_path = unquote_yaml_scalar(rest);
                    }
                }
            }
            "restore" => {
                if indent == 2 {
                    if let Some(rest) = trimmed.strip_prefix("path:") {
                        summary.restore_path = unquote_yaml_scalar(rest);
                    }
                }
            }
            "cloud" => {
                if indent == 2 {
                    if trimmed == "remote:" {
                        subsection = "remote";
                    } else if let Some(rest) = trimmed.strip_prefix("synchronize:") {
                        summary.cloud_synchronize = unquote_yaml_scalar(rest).eq_ignore_ascii_case("true");
                        subsection = "";
                    } else {
                        subsection = "";
                    }
                } else if indent == 4 && subsection == "remote" {
                    if let Some(name) = trimmed.strip_suffix(':') {
                        let clean = unquote_yaml_scalar(name);
                        if !clean.is_empty() && summary.cloud_remote.is_empty() {
                            summary.cloud_remote = clean;
                        }
                    }
                }
            }
            _ => {}
        }
    }

    summary
}

pub fn read_ludusavi_config_summary() -> Option<LudusaviConfigSummary> {
    let dir = ludusavi_config_dir()?;
    let cfg_path = dir.join("config.yaml");
    let raw = fs::read_to_string(&cfg_path).ok()?;
    Some(parse_ludusavi_config_yaml(&raw, dir))
}

pub fn read_ludusavi_roots() -> Vec<(String, PathBuf)> {
    read_ludusavi_config_summary()
        .map(|s| s.roots)
        .unwrap_or_default()
}

pub fn find_ludusavi_exe(prefs: &Value) -> Option<PathBuf> {
    if let Some(custom) = prefs.get("ludusaviPath").and_then(Value::as_str).map(str::trim) {
        if !custom.is_empty() {
            let p = PathBuf::from(custom);
            if p.is_file() {
                return Some(p);
            }
        }
    }

    if let Some(local_app) = dirs::data_local_dir() {
        let candidates = [
            local_app.join("Programs").join("ludusavi").join("ludusavi.exe"),
            local_app.join("ludusavi").join("ludusavi.exe"),
        ];
        for cand in candidates {
            if cand.is_file() {
                return Some(cand);
            }
        }

        let winget_pkgs = local_app.join("Microsoft").join("WinGet").join("Packages");
        if let Ok(entries) = fs::read_dir(&winget_pkgs) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if name.starts_with("mtkennerly.ludusavi") {
                    let direct = entry.path().join("ludusavi.exe");
                    if direct.is_file() {
                        return Some(direct);
                    }
                    if let Ok(sub) = fs::read_dir(entry.path()) {
                        for item in sub.flatten() {
                            let nested = item.path().join("ludusavi.exe");
                            if nested.is_file() {
                                return Some(nested);
                            }
                        }
                    }
                }
            }
        }
    }

    if let Some(path_env) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let cand = dir.join("ludusavi.exe");
            if cand.is_file() {
                return Some(cand);
            }
        }
    }

    None
}

fn run_ludusavi_raw(exe: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new(exe);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let output = cmd.output().map_err(|e| format!("Failed to launch ludusavi: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() {
        Ok(stdout)
    } else if !stdout.is_empty() && stdout.starts_with('{') {
        Ok(stdout)
    } else {
        let msg = if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            format!("ludusavi exited with status {:?}", output.status.code())
        };
        Err(msg)
    }
}

fn parse_ludusavi_find_first_title(stdout: &str) -> Option<String> {
    let val: Value = serde_json::from_str(stdout).ok()?;
    let games = val.get("games").and_then(Value::as_object)?;
    games.keys().next().cloned()
}

pub fn resolve_ludusavi_game_title(exe: &Path, cfg: &Value, restore_mode: bool) -> String {
    let mode_flag = if restore_mode { "--restore" } else { "--backup" };
    let display = cfg
        .get("displayName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("");
    let name = cfg
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("");
    let platform = cfg
        .get("platform")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let appid = cfg
        .get("appid")
        .or_else(|| cfg.get("appId"))
        .or_else(|| cfg.get("steamAppId"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();

    if !appid.is_empty() && appid.chars().all(|c| c.is_ascii_digit()) {
        if matches!(platform.as_str(), "" | "steam" | "steam-official") {
            if let Ok(out) = run_ludusavi_raw(
                exe,
                &["--no-manifest-update", "find", "--api", mode_flag, "--steam-id", appid],
            ) {
                if let Some(title) = parse_ludusavi_find_first_title(&out) {
                    return title;
                }
            }
        } else if platform == "gog" {
            if let Ok(out) = run_ludusavi_raw(
                exe,
                &["--no-manifest-update", "find", "--api", mode_flag, "--gog-id", appid],
            ) {
                if let Some(title) = parse_ludusavi_find_first_title(&out) {
                    return title;
                }
            }
        }
    }

    let mut candidates = Vec::new();
    if !display.is_empty() {
        candidates.push(display.to_string());
    }
    if !name.is_empty() && !candidates.iter().any(|c| c.eq_ignore_ascii_case(name)) {
        candidates.push(name.to_string());
    }

    for title in &candidates {
        if let Ok(out) = run_ludusavi_raw(
            exe,
            &["--no-manifest-update", "find", "--api", mode_flag, "--normalized", title],
        ) {
            if let Some(found) = parse_ludusavi_find_first_title(&out) {
                return found;
            }
        }
    }

    candidates.into_iter().next().unwrap_or_default()
}

fn status_cache_path(paths: &AppPaths) -> PathBuf {
    paths.write_user_data_dir.join("save-backups-status.json")
}

fn read_status_cache(paths: &AppPaths) -> Value {
    read_json_safe(&status_cache_path(paths)).unwrap_or_else(|| json!({ "games": {} }))
}

fn now_epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn record_game_backup_status(
    paths: &AppPaths,
    config_name: &str,
    entry: Value,
) {
    let p = status_cache_path(paths);
    let mut cache = read_json_safe(&p)
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    let mut games = cache
        .get("games")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    games.insert(config_name.to_string(), entry);
    cache.insert("games".to_string(), Value::Object(games));
    let _ = atomic_write_json(&p, &Value::Object(cache));
}

pub fn parse_ludusavi_operation_summary(stdout: &str) -> Value {
    let Ok(val) = serde_json::from_str::<Value>(stdout) else {
        return json!({});
    };
    let overall = &val["overall"];
    let changed = &overall["changedGames"];
    json!({
        "totalGames": overall["totalGames"].as_u64().unwrap_or(0),
        "processedGames": overall["processedGames"].as_u64().unwrap_or(0),
        "totalBytes": overall["totalBytes"].as_u64().unwrap_or(0),
        "processedBytes": overall["processedBytes"].as_u64().unwrap_or(0),
        "newGames": changed["new"].as_u64().unwrap_or(0),
        "differentGames": changed["different"].as_u64().unwrap_or(0),
        "sameGames": changed["same"].as_u64().unwrap_or(0),
        "unknownGames": val["errors"]["unknownGames"].clone(),
        "cloudConflict": val["errors"]["cloudConflict"].clone(),
        "games": val["games"].clone(),
    })
}

fn execute_single_game_backup(
    exe: &Path,
    paths: &AppPaths,
    cfg: &Value,
    cloud_sync: bool,
) -> Result<Value, String> {
    let config_name = cfg["name"].as_str().unwrap_or("").trim();
    if config_name.is_empty() {
        return Err("Missing config name".to_string());
    }
    let title = resolve_ludusavi_game_title(exe, cfg, false);
    if title.is_empty() {
        return Err("Could not determine game title for Ludusavi".to_string());
    }
    let stdout = run_ludusavi_raw(
        exe,
        &["--try-manifest-update", "backup", "--force", "--api", &title],
    )?;
    let parsed = parse_ludusavi_operation_summary(&stdout);
    let unknown = parsed["unknownGames"]
        .as_array()
        .is_some_and(|arr| !arr.is_empty())
        && parsed["totalGames"].as_u64().unwrap_or(0) == 0;
    let ok = !unknown;
    let entry = json!({
        "configName": config_name,
        "ludusaviTitle": title,
        "lastBackupAt": now_epoch_ms(),
        "ok": ok,
        "totalGames": parsed["totalGames"],
        "totalBytes": parsed["totalBytes"],
        "newGames": parsed["newGames"],
        "differentGames": parsed["differentGames"],
        "sameGames": parsed["sameGames"],
        "cloudSynced": ok && cloud_sync,
        "error": if unknown { Value::String("Game saves not found or unrecognized by Ludusavi.".to_string()) } else { Value::Null },
    });
    record_game_backup_status(paths, config_name, entry.clone());
    Ok(entry)
}

pub fn backup_game_on_exit(
    app: &AppHandle,
    paths: &AppPaths,
    config_name: &str,
    prefs: &Value,
) {
    if prefs.get("autoSaveBackupOnExit").and_then(Value::as_bool) == Some(false) {
        return;
    }
    let Some(exe) = find_ludusavi_exe(prefs) else {
        return;
    };
    let Ok(cfg) = find_config_by_name(paths, prefs, config_name) else {
        return;
    };
    let cloud_sync = read_ludusavi_config_summary().is_some_and(|s| s.cloud_synchronize && !s.cloud_remote.is_empty());

    let _guard = match SAVE_BACKUP_LOCK.lock() {
        Ok(g) => g,
        Err(_) => return,
    };

    match execute_single_game_backup(&exe, paths, &cfg, cloud_sync) {
        Ok(entry) => {
            let _ = app.emit("save-backup:updated", json!({ "source": "auto-exit", "entry": entry }));
        }
        Err(err) => {
            let entry = json!({
                "configName": config_name,
                "lastBackupAt": now_epoch_ms(),
                "ok": false,
                "error": err,
            });
            record_game_backup_status(paths, config_name, entry.clone());
            let _ = app.emit("save-backup:updated", json!({ "source": "auto-exit", "entry": entry }));
        }
    }
}

#[tauri::command]
pub async fn save_backup_status(state: State<'_, AppState>) -> Result<Value, String> {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    tokio::task::spawn_blocking(move || {
        let exe = find_ludusavi_exe(&prefs);
        let cfg = read_ludusavi_config_summary();
        let auto_on_exit = prefs
            .get("autoSaveBackupOnExit")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let cache = read_status_cache(&paths);

        let (version, local_backups) = if let Some(ref exe_path) = exe {
            let ver = run_ludusavi_raw(exe_path, &["--version"]).unwrap_or_default();
            let backups_json = {
                let _guard = SAVE_BACKUP_LOCK.lock().ok();
                run_ludusavi_raw(exe_path, &["--no-manifest-update", "backups", "--api"])
                    .ok()
                    .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
                    .and_then(|v| v.get("games").cloned())
                    .unwrap_or_else(|| json!({}))
            };
            (ver, backups_json)
        } else {
            (String::new(), json!({}))
        };

        Ok(json!({
            "ok": true,
            "installed": exe.is_some(),
            "exePath": exe.map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
            "version": version,
            "backupPath": cfg.as_ref().map(|c| c.backup_path.clone()).unwrap_or_default(),
            "restorePath": cfg.as_ref().map(|c| c.restore_path.clone()).unwrap_or_default(),
            "cloudSynchronize": cfg.as_ref().is_some_and(|c| c.cloud_synchronize),
            "cloudRemote": cfg.as_ref().map(|c| c.cloud_remote.clone()).unwrap_or_default(),
            "autoSaveBackupOnExit": auto_on_exit,
            "localBackups": local_backups,
            "statusCache": cache,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_backup_run(
    payload: Option<Value>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let body = payload.unwrap_or_else(|| json!({}));
    let all = body.get("all").and_then(Value::as_bool).unwrap_or(false);
    let config_name = body
        .get("configName")
        .or_else(|| body.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();

    let result = tokio::task::spawn_blocking(move || -> Value {
        let Some(exe) = find_ludusavi_exe(&prefs) else {
            return json!({ "ok": false, "error": "Ludusavi is not installed." });
        };
        let cloud_sync = read_ludusavi_config_summary()
            .is_some_and(|s| s.cloud_synchronize && !s.cloud_remote.is_empty());

        let _guard = match SAVE_BACKUP_LOCK.lock() {
            Ok(g) => g,
            Err(_) => return json!({ "ok": false, "error": "Backup lock poisoned." }),
        };

        if all || config_name.is_empty() {
            match run_ludusavi_raw(&exe, &["--try-manifest-update", "backup", "--force", "--api"]) {
                Ok(stdout) => {
                    let summary = parse_ludusavi_operation_summary(&stdout);
                    let ts = now_epoch_ms();
                    let cache_path = status_cache_path(&paths);
                    let mut cache = read_json_safe(&cache_path)
                        .and_then(|v| v.as_object().cloned())
                        .unwrap_or_default();
                    cache.insert("lastGlobalBackupAt".to_string(), json!(ts));
                    if cloud_sync {
                        cache.insert("lastCloudSyncAt".to_string(), json!(ts));
                    }
                    let _ = atomic_write_json(&cache_path, &Value::Object(cache));
                    json!({
                        "ok": true,
                        "mode": "all",
                        "cloudSynced": cloud_sync,
                        "summary": summary,
                    })
                }
                Err(err) => json!({ "ok": false, "error": err }),
            }
        } else {
            let Ok(cfg) = find_config_by_name(&paths, &prefs, &config_name) else {
                return json!({ "ok": false, "error": format!("Config not found: {config_name}") });
            };
            match execute_single_game_backup(&exe, &paths, &cfg, cloud_sync) {
                Ok(entry) => json!({ "ok": entry["ok"].as_bool().unwrap_or(false), "mode": "single", "entry": entry }),
                Err(err) => json!({ "ok": false, "error": err }),
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    let _ = app.emit("save-backup:updated", json!({ "source": "manual", "result": result }));
    Ok(result)
}

#[tauri::command]
pub async fn save_backup_restore(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let config_name = payload
        .get("configName")
        .or_else(|| payload.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let backup_name = payload
        .get("backupName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if config_name.is_empty() {
        return Ok(json!({ "ok": false, "error": "configName is required" }));
    }
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();

    let result = tokio::task::spawn_blocking(move || -> Value {
        let Some(exe) = find_ludusavi_exe(&prefs) else {
            return json!({ "ok": false, "error": "Ludusavi is not installed." });
        };
        let Ok(cfg) = find_config_by_name(&paths, &prefs, &config_name) else {
            return json!({ "ok": false, "error": format!("Config not found: {config_name}") });
        };
        let title = resolve_ludusavi_game_title(&exe, &cfg, true);
        if title.is_empty() {
            return json!({ "ok": false, "error": "Could not determine game title." });
        }

        let _guard = match SAVE_BACKUP_LOCK.lock() {
            Ok(g) => g,
            Err(_) => return json!({ "ok": false, "error": "Backup lock poisoned." }),
        };

        let mut args = vec!["--no-manifest-update", "restore", "--force", "--api"];
        if let Some(ref bname) = backup_name {
            args.push("--backup");
            args.push(bname.as_str());
        }
        args.push(&title);

        match run_ludusavi_raw(&exe, &args) {
            Ok(stdout) => {
                let summary = parse_ludusavi_operation_summary(&stdout);
                let total = summary["totalGames"].as_u64().unwrap_or(0);
                if total == 0 {
                    json!({
                        "ok": false,
                        "ludusaviTitle": title,
                        "error": format!("No saved backup found in Ludusavi for \"{title}\"."),
                        "summary": summary,
                    })
                } else {
                    json!({
                        "ok": true,
                        "ludusaviTitle": title,
                        "summary": summary,
                    })
                }
            }
            Err(err) => json!({ "ok": false, "ludusaviTitle": title, "error": err }),
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    let _ = app.emit("save-backup:updated", json!({ "source": "restore", "result": result }));
    Ok(result)
}

#[tauri::command]
pub async fn save_backup_cloud_sync(
    payload: Option<Value>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let direction = payload
        .as_ref()
        .and_then(|p| p.get("direction").and_then(Value::as_str))
        .unwrap_or("upload")
        .trim()
        .to_ascii_lowercase();
    let subcmd = match direction.as_str() {
        "download" => "download",
        _ => "upload",
    };
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();

    let result = tokio::task::spawn_blocking(move || -> Value {
        let Some(exe) = find_ludusavi_exe(&prefs) else {
            return json!({ "ok": false, "error": "Ludusavi is not installed." });
        };
        let _guard = match SAVE_BACKUP_LOCK.lock() {
            Ok(g) => g,
            Err(_) => return json!({ "ok": false, "error": "Backup lock poisoned." }),
        };

        match run_ludusavi_raw(&exe, &["--no-manifest-update", "cloud", subcmd, "--force", "--api"]) {
            Ok(stdout) => {
                let ts = now_epoch_ms();
                let cache_path = status_cache_path(&paths);
                let mut cache = read_json_safe(&cache_path)
                    .and_then(|v| v.as_object().cloned())
                    .unwrap_or_default();
                cache.insert("lastCloudSyncAt".to_string(), json!(ts));
                let _ = atomic_write_json(&cache_path, &Value::Object(cache));
                let parsed: Value = serde_json::from_str(&stdout).unwrap_or_else(|_| json!({ "raw": stdout }));
                json!({ "ok": true, "direction": subcmd, "data": parsed })
            }
            Err(err) => json!({ "ok": false, "direction": subcmd, "error": err }),
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    let _ = app.emit("save-backup:updated", json!({ "source": "cloud", "result": result }));
    Ok(result)
}

#[tauri::command]
pub fn save_backup_open_folder() -> Value {
    let Some(cfg) = read_ludusavi_config_summary() else {
        return json!({ "ok": false, "error": "Ludusavi config.yaml not found." });
    };
    let folder = PathBuf::from(&cfg.backup_path);
    if !folder.exists() {
        let _ = fs::create_dir_all(&folder);
    }
    let mut cmd = Command::new("explorer");
    cmd.arg(&folder);
    match cmd.spawn() {
        Ok(_) => json!({ "ok": true, "path": cfg.backup_path }),
        Err(err) => json!({ "ok": false, "error": err.to_string() }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ludusavi_config_yaml_summary() {
        let sample = r#"
---
roots:
  - store: steam
    path: "C:/Program Files (x86)/Steam"
  - store: other
    path: "E:/Games"
backup:
  path: "C:/Users/player/ludusavi-backup"
restore:
  path: "C:/Users/player/ludusavi-backup"
cloud:
  remote:
    GoogleDrive:
      id: ludusavi-1795985155
  path: ludusavi-backup
  synchronize: true
"#;
        let parsed = parse_ludusavi_config_yaml(sample, PathBuf::from("C:/AppData/ludusavi"));
        assert_eq!(parsed.backup_path, "C:/Users/player/ludusavi-backup");
        assert_eq!(parsed.restore_path, "C:/Users/player/ludusavi-backup");
        assert!(parsed.cloud_synchronize);
        assert_eq!(parsed.cloud_remote, "GoogleDrive");
        assert_eq!(parsed.roots.len(), 2);
        assert_eq!(parsed.roots[1].0, "other");
        assert_eq!(parsed.roots[1].1, PathBuf::from("E:/Games"));
    }

    #[test]
    fn parses_ludusavi_operation_summary_json() {
        let sample = r#"{
            "errors": {},
            "overall": {
                "totalGames": 1,
                "totalBytes": 4096,
                "processedGames": 1,
                "processedBytes": 4096,
                "changedGames": { "new": 0, "different": 1, "same": 0 }
            },
            "games": { "Wuchang: Fallen Feathers": {} }
        }"#;
        let out = parse_ludusavi_operation_summary(sample);
        assert_eq!(out["totalGames"], 1);
        assert_eq!(out["totalBytes"], 4096);
        assert_eq!(out["differentGames"], 1);
    }

    #[test]
    fn parses_find_first_title_json() {
        let sample = r#"{"games":{"Wuchang: Fallen Feathers":{"score":1.0}}}"#;
        assert_eq!(
            parse_ludusavi_find_first_title(sample).as_deref(),
            Some("Wuchang: Fallen Feathers")
        );
    }
}
