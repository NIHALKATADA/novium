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
    pub cloud_filter_excluded: bool,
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
                        subsection = "";
                    } else if trimmed == "filter:" {
                        subsection = "filter";
                    } else {
                        subsection = "";
                    }
                } else if indent == 4 && subsection == "filter" {
                    if trimmed == "cloud:" {
                        subsection = "filter.cloud";
                    } else {
                        subsection = "filter";
                    }
                } else if indent == 6 && subsection == "filter.cloud" {
                    if let Some(rest) = trimmed.strip_prefix("exclude:") {
                        summary.cloud_filter_excluded =
                            unquote_yaml_scalar(rest).eq_ignore_ascii_case("true");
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

pub fn update_ludusavi_cloud_filter_yaml(yaml: &str, exclude: bool) -> String {
    let target_val = if exclude { "true" } else { "false" };
    let eol = if yaml.contains("\r\n") { "\r\n" } else { "\n" };
    let mut out = Vec::new();
    let mut in_backup = false;
    let mut in_filter = false;
    let mut in_cloud = false;
    let mut replaced = false;

    for raw in yaml.split('\n') {
        let line = raw.trim_end_matches('\r');
        let trimmed = line.trim();
        let indent = line.len() - line.trim_start().len();
        if !trimmed.is_empty() && !trimmed.starts_with('#') && trimmed != "---" {
            if indent == 0 {
                in_backup = trimmed == "backup:";
                in_filter = false;
                in_cloud = false;
            } else if in_backup && indent == 2 {
                in_filter = trimmed == "filter:";
                in_cloud = false;
            } else if in_filter && indent == 4 {
                in_cloud = trimmed == "cloud:";
            } else if indent < 6 {
                in_cloud = false;
            }
            if in_cloud && indent == 6 && trimmed.starts_with("exclude:") {
                out.push(format!("      exclude: {target_val}"));
                replaced = true;
                continue;
            }
        }
        out.push(line.to_string());
    }

    if replaced {
        let mut joined = out.join(eol);
        if yaml.ends_with('\n') && !joined.ends_with('\n') {
            joined.push_str(eol);
        }
        joined
    } else {
        yaml.to_string()
    }
}

pub fn set_ludusavi_cloud_filter_exclude(exclude: bool) -> Result<bool, String> {
    let dir = ludusavi_config_dir().ok_or_else(|| "Ludusavi config dir unavailable".to_string())?;
    let cfg_path = dir.join("config.yaml");
    let raw = fs::read_to_string(&cfg_path).map_err(|e| format!("Failed to read config.yaml: {e}"))?;
    let next = update_ludusavi_cloud_filter_yaml(&raw, exclude);
    if next != raw {
        fs::write(&cfg_path, next).map_err(|e| format!("Failed to write config.yaml: {e}"))?;
    }
    Ok(exclude)
}

pub fn upsert_ludusavi_custom_game_yaml(yaml: &str, title: &str, save_dir: &Path) -> String {
    let norm_dir = save_dir.to_string_lossy().replace('\\', "/");
    let clean_title = title.trim();
    if clean_title.is_empty() || norm_dir.is_empty() {
        return yaml.to_string();
    }
    let eol = if yaml.contains("\r\n") { "\r\n" } else { "\n" };
    let quoted_dir = format!("\"{}\"", norm_dir.replace('"', "\\\""));
    let lines: Vec<String> = yaml.split('\n').map(|l| l.trim_end_matches('\r').to_string()).collect();

    if lines.iter().any(|l| l.trim() == format!("- {quoted_dir}") || l.trim() == format!("- {norm_dir}")) {
        return yaml.to_string();
    }

    let mut out = Vec::with_capacity(lines.len() + 6);
    let mut in_custom_games = false;
    let mut matched_game = false;
    let mut inserted_into_game = false;
    let mut has_custom_games = false;

    for line in &lines {
        let trimmed = line.trim();
        let indent = line.len() - line.trim_start().len();
        if indent == 0 && !trimmed.is_empty() && !trimmed.starts_with('#') && trimmed != "---" {
            if in_custom_games && matched_game && !inserted_into_game {
                out.push(format!("      - {quoted_dir}"));
                inserted_into_game = true;
            }
            in_custom_games = trimmed == "customGames:";
            if in_custom_games {
                has_custom_games = true;
            }
            matched_game = false;
        } else if in_custom_games && indent == 2 {
            if matched_game && !inserted_into_game {
                out.push(format!("      - {quoted_dir}"));
                inserted_into_game = true;
            }
            if let Some(rest) = trimmed.strip_prefix("- name:") {
                matched_game = unquote_yaml_scalar(rest).eq_ignore_ascii_case(clean_title);
            }
        } else if in_custom_games && matched_game && indent == 4 && trimmed == "files: []" {
            out.push("    files:".to_string());
            out.push(format!("      - {quoted_dir}"));
            inserted_into_game = true;
            continue;
        } else if in_custom_games && matched_game && indent == 4 && trimmed == "files:" {
            out.push(line.clone());
            out.push(format!("      - {quoted_dir}"));
            inserted_into_game = true;
            continue;
        }
        out.push(line.clone());
    }

    if matched_game && !inserted_into_game {
        out.push(format!("      - {quoted_dir}"));
        inserted_into_game = true;
    }

    if !inserted_into_game {
        while out.last().is_some_and(|l| l.trim().is_empty()) {
            out.pop();
        }
        if !has_custom_games {
            out.push("customGames:".to_string());
        }
        let quoted_title = format!("\"{}\"", clean_title.replace('"', "\\\""));
        out.push(format!("  - name: {quoted_title}"));
        out.push("    integration: extend".to_string());
        out.push("    files:".to_string());
        out.push(format!("      - {quoted_dir}"));
        out.push("    registry: []".to_string());
    }

    let mut joined = out.join(eol);
    joined.push_str(eol);
    joined
}

pub fn register_ludusavi_custom_save_dir(title: &str, save_dir: &Path) -> Result<(), String> {
    let dir = ludusavi_config_dir().ok_or_else(|| "Ludusavi config dir unavailable".to_string())?;
    let cfg_path = dir.join("config.yaml");
    let raw = fs::read_to_string(&cfg_path).unwrap_or_else(|_| "---\n".to_string());
    let next = upsert_ludusavi_custom_game_yaml(&raw, title, save_dir);
    if next != raw {
        fs::write(&cfg_path, next).map_err(|e| format!("Failed to update config.yaml: {e}"))?;
    }
    Ok(())
}

pub fn sanitize_cloud_relative_path(raw: &str) -> Option<PathBuf> {
    let normalized = raw.trim().replace('\\', "/");
    let trimmed = normalized.trim_start_matches('/');
    if trimmed.is_empty() || trimmed.len() > 260 {
        return None;
    }
    let mut out = PathBuf::new();
    for seg in trimmed.split('/') {
        let s = seg.trim();
        if s.is_empty() || s == "." || s == ".." || s.contains(':') {
            return None;
        }
        if s.chars().any(|c| matches!(c, '<' | '>' | '"' | '|' | '?' | '*') || c.is_control()) {
            return None;
        }
        out.push(s);
    }
    if out.as_os_str().is_empty() { None } else { Some(out) }
}

pub fn detect_cloud_save_provider(cfg: &Value) -> Option<&'static str> {
    let epic_app = cfg
        .get("epic_app_name")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if !epic_app.is_empty() {
        return Some("epic");
    }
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
        .map(str::trim)
        .unwrap_or("");
    if !appid.is_empty()
        && appid.chars().all(|c| c.is_ascii_digit())
        && matches!(platform.as_str(), "" | "steam" | "steam-official")
    {
        return Some("steam");
    }
    None
}

pub fn backup_cloud_pull_and_sync(
    app: &AppHandle,
    paths: &AppPaths,
    prefs: &Value,
    cfg: &Value,
    staging_dir: &Path,
    kind: &str,
    label: &str,
) -> Result<Value, String> {
    let exe = find_ludusavi_exe(prefs).ok_or_else(|| "Ludusavi is not installed.".to_string())?;
    let title = resolve_ludusavi_game_title(&exe, cfg, false);
    if title.is_empty() {
        return Err("Could not determine game title for Ludusavi.".to_string());
    }
    let _guard = SAVE_BACKUP_LOCK
        .lock()
        .map_err(|_| "Backup lock poisoned.".to_string())?;
    register_ludusavi_custom_save_dir(&title, staging_dir)?;
    let cloud_sync = read_ludusavi_config_summary()
        .is_some_and(|s| s.cloud_synchronize && !s.cloud_remote.is_empty());
    let retention = save_backup_retention(prefs);
    let entry = execute_single_game_backup(
        &exe,
        paths,
        cfg,
        cloud_sync,
        retention,
        kind,
        Some(label),
    )?;
    let _ = app.emit("save-backup:updated", json!({ "source": kind, "entry": entry }));
    Ok(entry)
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

pub fn save_backup_retention(prefs: &Value) -> u64 {
    prefs
        .get("saveBackupMaxSlots")
        .and_then(Value::as_u64)
        .unwrap_or(50)
        .clamp(5, 200)
}

fn safe_checkpoint_slug(name: &str) -> String {
    let clean: String = name
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = clean.trim().trim_matches('.').to_string();
    if trimmed.is_empty() {
        "game".to_string()
    } else {
        trimmed
    }
}

fn manual_checkpoints_game_dir(paths: &AppPaths, config_name: &str) -> PathBuf {
    paths
        .write_user_data_dir
        .join("manual-checkpoints")
        .join(safe_checkpoint_slug(config_name))
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<usize, String> {
    if !src.is_dir() {
        return Ok(0);
    }
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    let mut count = 0usize;
    let entries = fs::read_dir(src).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            count += copy_dir_recursive(&p, &target)?;
        } else if p.is_file() {
            fs::copy(&p, &target).map_err(|e| e.to_string())?;
            count += 1;
        }
    }
    Ok(count)
}

fn archive_manual_checkpoint(
    paths: &AppPaths,
    config_name: &str,
    title: &str,
    slot_name: &str,
    when: &str,
    label: Option<&str>,
) {
    let Some(cfg_summary) = read_ludusavi_config_summary() else {
        return;
    };
    if cfg_summary.backup_path.trim().is_empty() {
        return;
    }
    let src_slot = PathBuf::from(&cfg_summary.backup_path)
        .join(title)
        .join(slot_name);
    if !src_slot.is_dir() {
        return;
    }
    let dst_slot = manual_checkpoints_game_dir(paths, config_name).join(slot_name);
    let dst_files = dst_slot.join("files");
    if copy_dir_recursive(&src_slot, &dst_files).is_err() {
        return;
    }
    let meta = json!({
        "name": slot_name,
        "when": when,
        "label": label.unwrap_or("").trim(),
        "kind": "manual",
        "protected": true,
        "ludusaviTitle": title,
    });
    let _ = atomic_write_json(&dst_slot.join("checkpoint.json"), &meta);
}

fn read_protected_manual_checkpoints(paths: &AppPaths, config_name: &str) -> Vec<Value> {
    let dir = manual_checkpoints_game_dir(paths, config_name);
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let meta_path = p.join("checkpoint.json");
        if let Some(meta) = read_json_safe(&meta_path) {
            if meta.get("name").and_then(Value::as_str).is_some() {
                out.push(meta);
            }
        }
    }
    out
}

fn restore_files_from_drive_tree(files_root: &Path) -> Result<usize, String> {
    let mut restored = 0usize;
    let Ok(drives) = fs::read_dir(files_root) else {
        return Ok(0);
    };
    for drive_entry in drives.flatten() {
        let drive_dir = drive_entry.path();
        if !drive_dir.is_dir() {
            continue;
        }
        let dname = drive_entry.file_name().to_string_lossy().to_string();
        let Some(letter) = dname.strip_prefix("drive-").filter(|s| s.len() == 1) else {
            continue;
        };
        let target_drive = PathBuf::from(format!("{letter}:\\"));
        fn walk_copy(cur: &Path, base: &Path, target_root: &Path, count: &mut usize) -> Result<(), String> {
            for entry in fs::read_dir(cur).map_err(|e| e.to_string())?.flatten() {
                let p = entry.path();
                if p.is_dir() {
                    walk_copy(&p, base, target_root, count)?;
                } else if p.is_file() {
                    if let Ok(rel) = p.strip_prefix(base) {
                        let dst = target_root.join(rel);
                        if let Some(parent) = dst.parent() {
                            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                        }
                        fs::copy(&p, &dst).map_err(|e| e.to_string())?;
                        *count += 1;
                    }
                }
            }
            Ok(())
        }
        walk_copy(&drive_dir, &drive_dir, &target_drive, &mut restored)?;
    }
    Ok(restored)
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
    let mut merged = games
        .get(config_name)
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(new_map) = entry.as_object() {
        for (k, v) in new_map {
            merged.insert(k.clone(), v.clone());
        }
    }
    games.insert(config_name.to_string(), Value::Object(merged));
    cache.insert("games".to_string(), Value::Object(games));
    let _ = atomic_write_json(&p, &Value::Object(cache));
}

fn record_slot_metadata(
    paths: &AppPaths,
    config_name: &str,
    backup_name: &str,
    label: Option<&str>,
    kind: Option<&str>,
    auto_save_ts: Option<u64>,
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
    let mut entry = games
        .get(config_name)
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();

    if let Some(clean_label) = label.map(str::trim) {
        let mut labels = entry
            .get("labels")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        if clean_label.is_empty() {
            labels.remove(backup_name);
        } else {
            labels.insert(backup_name.to_string(), Value::String(clean_label.to_string()));
        }
        entry.insert("labels".to_string(), Value::Object(labels));
    }

    if let Some(clean_kind) = kind.map(str::trim).filter(|s| !s.is_empty()) {
        let mut kinds = entry
            .get("kinds")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        kinds.insert(backup_name.to_string(), Value::String(clean_kind.to_string()));
        entry.insert("kinds".to_string(), Value::Object(kinds));
    }

    if let Some(ts) = auto_save_ts {
        entry.insert("lastAutoSaveAt".to_string(), json!(ts));
    }

    games.insert(config_name.to_string(), Value::Object(entry));
    cache.insert("games".to_string(), Value::Object(games));
    let _ = atomic_write_json(&p, &Value::Object(cache));
}

fn fetch_ludusavi_game_backups_raw(exe: &Path, title: &str) -> Vec<Value> {
    let Ok(stdout) = run_ludusavi_raw(exe, &["--no-manifest-update", "backups", "--api", title]) else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<Value>(&stdout) else {
        return Vec::new();
    };
    val.get("games")
        .and_then(|g| g.get(title))
        .and_then(|t| t.get("backups"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

fn enrich_slots(backups: Vec<Value>, cached_entry: Option<&Value>) -> Vec<Value> {
    let labels = cached_entry
        .and_then(|e| e.get("labels"))
        .and_then(Value::as_object);
    let kinds = cached_entry
        .and_then(|e| e.get("kinds"))
        .and_then(Value::as_object);
    let mut slots: Vec<Value> = backups
        .into_iter()
        .filter_map(|item| {
            let name = item.get("name").and_then(Value::as_str)?.trim().to_string();
            let when = item.get("when").and_then(Value::as_str).unwrap_or("").to_string();
            let os = item.get("os").and_then(Value::as_str).unwrap_or("").to_string();
            let label = labels
                .and_then(|m| m.get(&name))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let kind = kinds
                .and_then(|m| m.get(&name))
                .and_then(Value::as_str)
                .unwrap_or("backup")
                .to_string();
            let protected = item.get("protected").and_then(Value::as_bool).unwrap_or(false)
                || kind == "manual";
            Some(json!({
                "name": name,
                "when": when,
                "os": os,
                "label": label,
                "kind": kind,
                "protected": protected,
            }))
        })
        .collect();
    slots.sort_by(|a, b| {
        let wa = a["when"].as_str().unwrap_or("");
        let wb = b["when"].as_str().unwrap_or("");
        wb.cmp(wa)
    });
    slots
}

fn ludusavi_log_path() -> Option<PathBuf> {
    ludusavi_config_dir().map(|d| d.join("ludusavi_rCURRENT.log"))
}

fn file_len_or_zero(path: &Path) -> u64 {
    fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

fn has_nonempty_json_value(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Array(arr) => !arr.is_empty(),
        Value::Object(map) => !map.is_empty(),
        Value::String(s) => !s.trim().is_empty(),
        _ => true,
    }
}

fn detect_ludusavi_cloud_failure_from_text(parsed: &Value, appended_log: &str) -> Option<String> {
    if has_nonempty_json_value(&parsed["cloudConflict"]) {
        return Some("Ludusavi reported a cloud conflict.".to_string());
    }
    for line in appended_log.lines().rev() {
        if line.contains("ERROR [ludusavi::cloud]") || line.contains("Rclone failed") {
            return Some(
                "Cloud sync failed (rclone error). Run `rclone config reconnect` or check ludusavi_rCURRENT.log."
                    .to_string(),
            );
        }
    }
    None
}

fn detect_ludusavi_cloud_failure(
    parsed: &Value,
    log_path: Option<&Path>,
    log_offset: u64,
) -> Option<String> {
    let mut tail = String::new();
    if let Some(p) = log_path {
        if let Ok(mut file) = fs::File::open(p) {
            use std::io::{Read, Seek, SeekFrom};
            let len = file.metadata().map(|m| m.len()).unwrap_or(0);
            let seek_from = if len >= log_offset { log_offset } else { 0 };
            if len > 0 && file.seek(SeekFrom::Start(seek_from)).is_ok() {
                let mut buf = Vec::new();
                if file.take(64 * 1024).read_to_end(&mut buf).is_ok() {
                    tail = String::from_utf8_lossy(&buf).to_string();
                }
            }
        }
    }
    detect_ludusavi_cloud_failure_from_text(parsed, &tail)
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
    retention: u64,
    kind: &str,
    custom_label: Option<&str>,
) -> Result<Value, String> {
    let config_name = cfg["name"].as_str().unwrap_or("").trim();
    if config_name.is_empty() {
        return Err("Missing config name".to_string());
    }
    let title = resolve_ludusavi_game_title(exe, cfg, false);
    if title.is_empty() {
        return Err("Could not determine game title for Ludusavi".to_string());
    }
    let log_path = ludusavi_log_path();
    let log_offset = log_path.as_deref().map(file_len_or_zero).unwrap_or(0);
    let limit_str = retention.clamp(5, 200).to_string();
    let stdout = run_ludusavi_raw(
        exe,
        &[
            "--try-manifest-update",
            "backup",
            "--force",
            "--full-limit",
            &limit_str,
            "--api",
            &title,
        ],
    )?;
    let parsed = parse_ludusavi_operation_summary(&stdout);
    let unknown = parsed["unknownGames"]
        .as_array()
        .is_some_and(|arr| !arr.is_empty())
        && parsed["totalGames"].as_u64().unwrap_or(0) == 0;
    let ok = !unknown;
    let created_new_slot = parsed["newGames"].as_u64().unwrap_or(0) > 0
        || parsed["differentGames"].as_u64().unwrap_or(0) > 0;
    let unchanged = ok && !created_new_slot;
    let cloud_error = if ok && cloud_sync {
        detect_ludusavi_cloud_failure(&parsed, log_path.as_deref(), log_offset)
    } else {
        None
    };
    let cloud_synced_ok = ok && cloud_sync && cloud_error.is_none();
    if let Some(ref cerr) = cloud_error {
        crate::commands::system_data::append_app_log(
            &paths.logs_dir,
            "WARN",
            &format!("Save backup cloud sync warning for \"{config_name}\": {cerr}"),
        );
    } else if ok {
        crate::commands::system_data::append_app_log(
            &paths.logs_dir,
            "INFO",
            &format!(
                "Save backup ({kind}) for \"{config_name}\" ({title}): {} (cloudSynced={cloud_synced_ok})",
                if unchanged { "unchanged" } else { "saved new slot" }
            ),
        );
    } else {
        crate::commands::system_data::append_app_log(
            &paths.logs_dir,
            "WARN",
            &format!("Save backup ({kind}) for \"{config_name}\" found no matching game in Ludusavi ({title})."),
        );
    }
    let ts = now_epoch_ms();
    let mut entry = json!({
        "configName": config_name,
        "ludusaviTitle": title,
        "lastBackupAt": ts,
        "ok": ok,
        "unchanged": unchanged,
        "totalGames": parsed["totalGames"],
        "totalBytes": parsed["totalBytes"],
        "newGames": parsed["newGames"],
        "differentGames": parsed["differentGames"],
        "sameGames": parsed["sameGames"],
        "cloudSynced": cloud_synced_ok,
        "cloudError": cloud_error,
        "kind": kind,
        "error": if unknown { Value::String("Game saves not found or unrecognized by Ludusavi.".to_string()) } else { Value::Null },
    });
    if kind == "auto-save" && ok && created_new_slot {
        entry["lastAutoSaveAt"] = json!(ts);
    }
    record_game_backup_status(paths, config_name, entry.clone());
    if ok && (created_new_slot || kind == "manual") {
        let mut raw_backups = fetch_ludusavi_game_backups_raw(exe, &title);
        raw_backups.sort_by(|a, b| {
            b["when"].as_str().unwrap_or("").cmp(a["when"].as_str().unwrap_or(""))
        });
        if let Some(latest_obj) = raw_backups.first() {
            if let Some(latest_id) = latest_obj.get("name").and_then(Value::as_str) {
                let when_str = latest_obj.get("when").and_then(Value::as_str).unwrap_or("");
                record_slot_metadata(
                    paths,
                    config_name,
                    latest_id,
                    custom_label,
                    Some(kind),
                    if kind == "auto-save" { Some(ts) } else { None },
                );
                if kind == "manual" {
                    archive_manual_checkpoint(paths, config_name, &title, latest_id, when_str, custom_label);
                }
                entry["latestBackupName"] = Value::String(latest_id.to_string());
            }
        }
    }
    Ok(entry)
}

fn find_game_native_save_archives(title: &str, cfg: &Value) -> Vec<(String, PathBuf, PathBuf, String, u64)> {
    let mut dirs_to_check: Vec<(PathBuf, Option<PathBuf>)> = Vec::new();
    let mut active_files_hint: Vec<PathBuf> = Vec::new();

    if let Some(summary) = read_ludusavi_config_summary() {
        let map_path = PathBuf::from(&summary.backup_path).join(title).join("mapping.yaml");
        if let Ok(raw) = fs::read_to_string(&map_path) {
            for line in raw.lines() {
                let trimmed = line.trim();
                if let Some(rest) = trimmed.strip_prefix('"') {
                    if let Some(end_q) = rest.find("\":") {
                        let p = PathBuf::from(rest[..end_q].replace('/', "\\"));
                        if p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("sav")) {
                            let is_root_save = p
                                .parent()
                                .and_then(|par| par.file_name())
                                .and_then(|n| n.to_str())
                                .is_none_or(|par_name| {
                                    !matches!(
                                        par_name.to_ascii_lowercase().as_str(),
                                        "1realtime" | "2hourly" | "3daily" | "hourly" | "daily" | "backup" | "backups"
                                    )
                                });
                            if is_root_save && p.exists() {
                                active_files_hint.push(p.clone());
                            }
                            if let Some(parent) = p.parent() {
                                let base_dir = parent
                                    .file_name()
                                    .and_then(|n| n.to_str())
                                    .filter(|n| {
                                        matches!(
                                            n.to_ascii_lowercase().as_str(),
                                            "1realtime" | "2hourly" | "3daily" | "hourly" | "daily" | "backup" | "backups"
                                        )
                                    })
                                    .and_then(|_| parent.parent())
                                    .unwrap_or(parent)
                                    .to_path_buf();
                                if !dirs_to_check.iter().any(|(d, _)| d == &base_dir) {
                                    dirs_to_check.push((base_dir, None));
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if let Some(sp) = cfg.get("save_path").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(sp);
        if p.is_dir() && !dirs_to_check.iter().any(|(d, _)| d == &p) {
            dirs_to_check.push((p, None));
        }
    }

    let mut results = Vec::new();
    let archive_folders = ["2Hourly", "3Daily", "Hourly", "Daily", "Backup", "Backups"];
    for (base_dir, _) in dirs_to_check {
        let target_save = active_files_hint
            .iter()
            .find(|p| p.parent() == Some(base_dir.as_path()))
            .cloned()
            .or_else(|| {
                fs::read_dir(&base_dir).ok().and_then(|rd| {
                    rd.flatten()
                        .map(|e| e.path())
                        .find(|p| p.is_file() && p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("sav")))
                })
            });
        let Some(target_sav_path) = target_save else {
            continue;
        };
        for sub in archive_folders {
            let sub_dir = base_dir.join(sub);
            if !sub_dir.is_dir() {
                continue;
            }
            if let Ok(rd) = fs::read_dir(&sub_dir) {
                for entry in rd.flatten() {
                    let fp = entry.path();
                    if !fp.is_file() {
                        continue;
                    }
                    let Ok(meta) = entry.metadata() else { continue; };
                    if meta.len() < 1024 {
                        continue;
                    }
                    let fname = fp.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
                    if fname.is_empty() {
                        continue;
                    }
                    let iso = meta
                        .modified()
                        .ok()
                        .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339())
                        .unwrap_or_default();
                    let slot_id = format!("native-save::{sub}/{fname}");
                    results.push((slot_id, fp, target_sav_path.clone(), iso, meta.len()));
                }
            }
        }
    }
    results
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
    let retention = save_backup_retention(prefs);

    let _guard = match SAVE_BACKUP_LOCK.lock() {
        Ok(g) => g,
        Err(_) => return,
    };

    match execute_single_game_backup(&exe, paths, &cfg, cloud_sync, retention, "exit", None) {
        Ok(entry) => {
            let _ = app.emit("save-backup:updated", json!({ "source": "auto-exit", "entry": entry }));
        }
        Err(err) => {
            crate::commands::system_data::append_app_log(
                &paths.logs_dir,
                "ERROR",
                &format!("Exit save backup failed for \"{config_name}\": {err}"),
            );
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
            "cloudFilterExcluded": cfg.as_ref().is_some_and(|c| c.cloud_filter_excluded),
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
    let custom_label = body
        .get("label")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let backup_kind = body
        .get("kind")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("manual")
        .to_string();
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let retention = save_backup_retention(&prefs);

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
            let log_path = ludusavi_log_path();
            let log_offset = log_path.as_deref().map(file_len_or_zero).unwrap_or(0);
            let limit_str = retention.to_string();
            match run_ludusavi_raw(&exe, &["--try-manifest-update", "backup", "--force", "--full-limit", &limit_str, "--api"]) {
                Ok(stdout) => {
                    let summary = parse_ludusavi_operation_summary(&stdout);
                    let cloud_error = if cloud_sync {
                        detect_ludusavi_cloud_failure(&summary, log_path.as_deref(), log_offset)
                    } else {
                        None
                    };
                    let cloud_synced_ok = cloud_sync && cloud_error.is_none();
                    let ts = now_epoch_ms();
                    let cache_path = status_cache_path(&paths);
                    let mut cache = read_json_safe(&cache_path)
                        .and_then(|v| v.as_object().cloned())
                        .unwrap_or_default();
                    cache.insert("lastGlobalBackupAt".to_string(), json!(ts));
                    if cloud_synced_ok {
                        cache.insert("lastCloudSyncAt".to_string(), json!(ts));
                    }
                    let _ = atomic_write_json(&cache_path, &Value::Object(cache));
                    json!({
                        "ok": true,
                        "mode": "all",
                        "cloudSynced": cloud_synced_ok,
                        "cloudError": cloud_error,
                        "summary": summary,
                    })
                }
                Err(err) => json!({ "ok": false, "error": err }),
            }
        } else {
            let Ok(cfg) = find_config_by_name(&paths, &prefs, &config_name) else {
                return json!({ "ok": false, "error": format!("Config not found: {config_name}") });
            };
            match execute_single_game_backup(
                &exe,
                &paths,
                &cfg,
                cloud_sync,
                retention,
                &backup_kind,
                custom_label.as_deref(),
            ) {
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

        if let Some(ref bname) = backup_name {
            if bname.starts_with("native-save::") {
                let archives = find_game_native_save_archives(&title, &cfg);
                if let Some((_, src_file, dst_file, _, _)) = archives.into_iter().find(|(id, _, _, _, _)| id == bname) {
                    if dst_file.exists() {
                        let bak = dst_file.with_extension("sav.novium-pre-restore.bak");
                        let _ = fs::copy(&dst_file, &bak);
                    }
                    return match fs::copy(&src_file, &dst_file) {
                        Ok(bytes) => {
                            crate::commands::system_data::append_app_log(
                                &paths.logs_dir,
                                "INFO",
                                &format!("Restored native game archive {bname} ({bytes} bytes) -> {}", dst_file.display()),
                            );
                            json!({
                                "ok": true,
                                "ludusaviTitle": title,
                                "restoredFromNativeArchive": true,
                                "restoredBytes": bytes,
                            })
                        }
                        Err(err) => json!({
                            "ok": false,
                            "ludusaviTitle": title,
                            "error": format!("Failed to restore archive: {err}"),
                        }),
                    };
                }
                return json!({
                    "ok": false,
                    "ludusaviTitle": title,
                    "error": "Selected native game save archive no longer exists on disk.",
                });
            }
        }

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
                    if let Some(ref bname) = backup_name {
                        let archived_files = manual_checkpoints_game_dir(&paths, &config_name)
                            .join(bname)
                            .join("files");
                        if archived_files.is_dir() {
                            match restore_files_from_drive_tree(&archived_files) {
                                Ok(restored_files) if restored_files > 0 => {
                                    return json!({
                                        "ok": true,
                                        "ludusaviTitle": title,
                                        "restoredFromArchive": true,
                                        "restoredFiles": restored_files,
                                    });
                                }
                                Ok(_) => {}
                                Err(err) => {
                                    return json!({
                                        "ok": false,
                                        "ludusaviTitle": title,
                                        "error": err,
                                    });
                                }
                            }
                        }
                    }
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

        let log_path = ludusavi_log_path();
        let log_offset = log_path.as_deref().map(file_len_or_zero).unwrap_or(0);
        match run_ludusavi_raw(&exe, &["--no-manifest-update", "cloud", subcmd, "--force", "--api"]) {
            Ok(stdout) => {
                let parsed: Value = serde_json::from_str(&stdout).unwrap_or_else(|_| json!({ "raw": stdout }));
                let summary = parse_ludusavi_operation_summary(&stdout);
                let cloud_error = detect_ludusavi_cloud_failure(&summary, log_path.as_deref(), log_offset);
                if let Some(err_msg) = cloud_error {
                    json!({ "ok": false, "direction": subcmd, "error": err_msg, "data": parsed })
                } else {
                    let ts = now_epoch_ms();
                    let cache_path = status_cache_path(&paths);
                    let mut cache = read_json_safe(&cache_path)
                        .and_then(|v| v.as_object().cloned())
                        .unwrap_or_default();
                    cache.insert("lastCloudSyncAt".to_string(), json!(ts));
                    let _ = atomic_write_json(&cache_path, &Value::Object(cache));
                    json!({ "ok": true, "direction": subcmd, "data": parsed })
                }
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

#[tauri::command]
pub async fn save_backup_game_slots(
    payload: Value,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let config_name = payload
        .get("configName")
        .or_else(|| payload.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if config_name.is_empty() {
        return Ok(json!({ "ok": false, "error": "configName is required", "slots": [] }));
    }
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let max_slots = save_backup_retention(&prefs);

    tokio::task::spawn_blocking(move || -> Value {
        let cache = read_status_cache(&paths);
        let cached_entry = cache
            .get("games")
            .and_then(|g| g.get(&config_name));
        let last_backup_at = cached_entry.and_then(|e| e.get("lastBackupAt")).cloned().unwrap_or(Value::Null);
        let last_auto_save_at = cached_entry.and_then(|e| e.get("lastAutoSaveAt")).cloned().unwrap_or(Value::Null);

        let Some(exe) = find_ludusavi_exe(&prefs) else {
            return json!({
                "ok": false,
                "installed": false,
                "slots": [],
                "maxSlots": max_slots,
                "lastBackupAt": last_backup_at,
                "lastAutoSaveAt": last_auto_save_at,
            });
        };
        let Ok(cfg) = find_config_by_name(&paths, &prefs, &config_name) else {
            return json!({
                "ok": false,
                "installed": true,
                "slots": [],
                "cloudProvider": Value::Null,
                "maxSlots": max_slots,
                "lastBackupAt": last_backup_at,
                "lastAutoSaveAt": last_auto_save_at,
            });
        };
        let cloud_provider = detect_cloud_save_provider(&cfg);
        let cached_title = cached_entry
            .and_then(|e| e.get("ludusaviTitle"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let title = cached_title.unwrap_or_else(|| resolve_ludusavi_game_title(&exe, &cfg, true));
        let _guard = SAVE_BACKUP_LOCK.lock().ok();
        let mut raw_backups = if title.is_empty() {
            Vec::new()
        } else {
            fetch_ludusavi_game_backups_raw(&exe, &title)
        };
        for archived in read_protected_manual_checkpoints(&paths, &config_name) {
            let arch_name = archived.get("name").and_then(Value::as_str).unwrap_or("");
            if !arch_name.is_empty()
                && !raw_backups
                    .iter()
                    .any(|b| b.get("name").and_then(Value::as_str) == Some(arch_name))
            {
                raw_backups.push(archived);
            }
        }
        for (slot_id, _src, _dst, iso, bytes) in find_game_native_save_archives(&title, &cfg) {
            if !iso.is_empty()
                && !raw_backups
                    .iter()
                    .any(|b| b.get("name").and_then(Value::as_str) == Some(slot_id.as_str()))
            {
                let nice_name = slot_id.trim_start_matches("native-save::");
                let folder_tag = nice_name.split('/').next().unwrap_or("Archive");
                let label = if folder_tag.eq_ignore_ascii_case("2Hourly") || folder_tag.eq_ignore_ascii_case("Hourly") {
                    "Game Hourly Archive"
                } else if folder_tag.eq_ignore_ascii_case("3Daily") || folder_tag.eq_ignore_ascii_case("Daily") {
                    "Game Daily Archive"
                } else {
                    "Game Archive"
                };
                raw_backups.push(json!({
                    "name": slot_id,
                    "when": iso,
                    "os": "windows",
                    "protected": true,
                    "readOnly": true,
                    "defaultLabel": label,
                    "kind": "game-archive",
                    "sizeBytes": bytes,
                }));
            }
        }
        let mut slots = enrich_slots(raw_backups, cached_entry);
        for slot in &mut slots {
            if slot.get("name").and_then(Value::as_str).is_some_and(|n| n.starts_with("native-save::")) {
                if let Some(obj) = slot.as_object_mut() {
                    obj.insert("kind".to_string(), json!("game-archive"));
                    obj.insert("readOnly".to_string(), json!(true));
                    if obj.get("label").and_then(Value::as_str).is_none_or(|s| s.is_empty()) {
                        let name_s = obj.get("name").and_then(Value::as_str).unwrap_or("");
                        let tag = if name_s.contains("2Hourly") {
                            "Game Hourly Save"
                        } else if name_s.contains("3Daily") {
                            "Game Daily Save"
                        } else {
                            "Game Archive Save"
                        };
                        obj.insert("label".to_string(), json!(tag));
                    }
                }
            }
        }
        json!({
            "ok": true,
            "installed": true,
            "ludusaviTitle": title,
            "cloudProvider": cloud_provider,
            "maxSlots": max_slots,
            "lastBackupAt": last_backup_at,
            "lastAutoSaveAt": last_auto_save_at,
            "slots": slots,
        })
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_backup_set_cloud_filter(payload: Value) -> Value {
    let exclude = payload
        .get("exclude")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let _guard = SAVE_BACKUP_LOCK.lock().ok();
    match set_ludusavi_cloud_filter_exclude(exclude) {
        Ok(val) => json!({ "ok": true, "cloudFilterExcluded": val }),
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

#[tauri::command]
pub fn save_backup_rename_slot(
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
    let backup_name = payload
        .get("backupName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let label = payload
        .get("label")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if config_name.is_empty() || backup_name.is_empty() {
        return json!({ "ok": false, "error": "configName and backupName are required" });
    }
    record_slot_metadata(&state.paths, &config_name, &backup_name, Some(&label), None, None);
    let _ = app.emit(
        "save-backup:updated",
        json!({ "source": "rename", "configName": config_name, "backupName": backup_name, "label": label }),
    );
    json!({ "ok": true, "configName": config_name, "backupName": backup_name, "label": label })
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

    #[test]
    fn detects_ludusavi_cloud_failure_from_conflict_or_rclone_log() {
        let clean = json!({ "cloudConflict": {} });
        assert_eq!(detect_ludusavi_cloud_failure_from_text(&clean, ""), None);

        let conflict = json!({ "cloudConflict": { "Phantom Blade Zero": {} } });
        assert!(detect_ludusavi_cloud_failure_from_text(&conflict, "").is_some());

        let rclone_log = "[2026-12-17T09:26:19.529Z] ERROR [ludusavi::cloud] Rclone failed: Exited { code: 1 }";
        let err = detect_ludusavi_cloud_failure_from_text(&clean, rclone_log)
            .expect("should flag rclone failure line");
        assert!(err.contains("rclone"));
    }

    #[test]
    fn clamps_retention_and_enriches_slots_with_labels() {
        assert_eq!(save_backup_retention(&json!({})), 50);
        assert_eq!(save_backup_retention(&json!({ "saveBackupMaxSlots": 2 })), 5);
        assert_eq!(save_backup_retention(&json!({ "saveBackupMaxSlots": 8 })), 8);
        assert_eq!(save_backup_retention(&json!({ "saveBackupMaxSlots": 40 })), 40);
        assert_eq!(save_backup_retention(&json!({ "saveBackupMaxSlots": 250 })), 200);

        let raw = vec![
            json!({ "name": "backup-20261217T010000Z", "when": "2026-12-17T01:00:00Z", "os": "windows" }),
            json!({ "name": "backup-20261217T020000Z", "when": "2026-12-17T02:00:00Z", "os": "windows" }),
        ];
        let cached = json!({
            "labels": { "backup-20261217T020000Z": "Before Boss" },
            "kinds": { "backup-20261217T020000Z": "manual", "backup-20261217T010000Z": "auto-save" }
        });
        let slots = enrich_slots(raw, Some(&cached));
        assert_eq!(slots.len(), 2);
        assert_eq!(slots[0]["name"], "backup-20261217T020000Z");
        assert_eq!(slots[0]["label"], "Before Boss");
        assert_eq!(slots[0]["kind"], "manual");
        assert_eq!(slots[1]["kind"], "auto-save");
    }

    #[test]
    fn toggles_cloud_filter_and_registers_custom_game_yaml() {
        let sample = "---\nbackup:\n  path: \"C:/backup\"\n  filter:\n    cloud:\n      exclude: true\n      steam: true\ncloud:\n  remote:\n    GoogleDrive:\n      id: abc\n  synchronize: true\n";
        assert!(parse_ludusavi_config_yaml(sample, PathBuf::from(".")).cloud_filter_excluded);
        let included = update_ludusavi_cloud_filter_yaml(sample, false);
        assert!(!parse_ludusavi_config_yaml(&included, PathBuf::from(".")).cloud_filter_excluded);

        let with_game = upsert_ludusavi_custom_game_yaml(
            &included,
            "DEATHLOOP",
            Path::new(r"C:\Users\player\cloud-saves\epic\deathloop"),
        );
        assert!(with_game.contains("customGames:"));
        assert!(with_game.contains("- name: \"DEATHLOOP\""));
        assert!(with_game.contains("\"C:/Users/player/cloud-saves/epic/deathloop\""));
        let idempotent = upsert_ludusavi_custom_game_yaml(
            &with_game,
            "DEATHLOOP",
            Path::new(r"C:\Users\player\cloud-saves\epic\deathloop"),
        );
        assert_eq!(idempotent, with_game);
    }

    #[test]
    fn sanitizes_cloud_relative_paths_against_traversal() {
        assert_eq!(
            sanitize_cloud_relative_path(r"\Saved\SaveGames\slot0.sav"),
            Some(PathBuf::from("Saved").join("SaveGames").join("slot0.sav"))
        );
        assert!(sanitize_cloud_relative_path("../secret.sav").is_none());
        assert!(sanitize_cloud_relative_path(r"C:\Windows\System32\evil").is_none());
        assert!(sanitize_cloud_relative_path("").is_none());
    }
}
