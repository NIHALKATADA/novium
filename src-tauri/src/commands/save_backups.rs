use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf, Prefix};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use rand::RngCore;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};
use zip::write::SimpleFileOptions as FileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::app_state::AppState;
use crate::commands::configs::find_config_by_name;
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;

static SAVE_BACKUP_LOCK: Mutex<()> = Mutex::new(());
static CLOUD_SYNC_LOCK: Mutex<()> = Mutex::new(());
static LUDUSAVI_EXEC_LOCK: Mutex<()> = Mutex::new(());
static LUDUSAVI_VERSION_CACHE: Mutex<Option<(PathBuf, String)>> = Mutex::new(None);
static LUDUSAVI_TITLE_CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

fn ludusavi_title_cache() -> &'static Mutex<HashMap<String, String>> {
    LUDUSAVI_TITLE_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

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
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        let inner = &trimmed[1..trimmed.len() - 1];
        let mut out = String::with_capacity(inner.len());
        let mut chars = inner.chars();
        while let Some(ch) = chars.next() {
            if ch == '\\' {
                match chars.next() {
                    Some('\\') => out.push('\\'),
                    Some('"') => out.push('"'),
                    Some('n') => out.push('\n'),
                    Some('r') => out.push('\r'),
                    Some('t') => out.push('\t'),
                    Some(other) => {
                        out.push('\\');
                        out.push(other);
                    }
                    None => out.push('\\'),
                }
            } else {
                out.push(ch);
            }
        }
        out
    } else if trimmed.len() >= 2 && trimmed.starts_with('\'') && trimmed.ends_with('\'') {
        trimmed[1..trimmed.len() - 1].replace("''", "'")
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
        let escaped_title = clean_title
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\r', " ")
            .replace('\n', " ");
        let quoted_title = format!("\"{escaped_title}\"");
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
        crate::commands::epic::atomic_write_bytes(&cfg_path, next.as_bytes())
            .map_err(|e| format!("Failed to update config.yaml: {e}"))?;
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

fn kill_process_tree(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let mut kill_cmd = Command::new("taskkill");
        kill_cmd
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x0800_0000);
        let _ = kill_cmd.status();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = pid;
    }
}

fn run_ludusavi_raw_with_timeout(
    exe: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<String, String> {
    let _exec_guard = LUDUSAVI_EXEC_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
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
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch ludusavi: {e}"))?;

    let stdout_handle = child.stdout.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });
    let stderr_handle = child.stderr.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });

    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let pid = child.id();
                    kill_process_tree(pid);
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("ludusavi timed out after {}s", timeout.as_secs()));
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Failed waiting for ludusavi: {e}"));
            }
        }
    };

    let stdout_bytes = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stderr_bytes = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stdout = String::from_utf8_lossy(&stdout_bytes).trim().to_string();
    let stderr = String::from_utf8_lossy(&stderr_bytes).trim().to_string();
    if status.success() {
        Ok(stdout)
    } else if !stdout.is_empty() && stdout.starts_with('{') {
        Ok(stdout)
    } else {
        let msg = if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            format!("ludusavi exited with status {:?}", status.code())
        };
        Err(msg)
    }
}

fn run_ludusavi_raw(exe: &Path, args: &[&str]) -> Result<String, String> {
    run_ludusavi_raw_with_timeout(exe, args, Duration::from_secs(120))
}

fn parse_ludusavi_find_first_title(stdout: &str) -> Option<String> {
    let val: Value = serde_json::from_str(stdout).ok()?;
    let games = val.get("games").and_then(Value::as_object)?;
    games.keys().next().cloned()
}

fn get_cached_ludusavi_version(exe: &Path) -> String {
    if let Ok(guard) = LUDUSAVI_VERSION_CACHE.lock() {
        if let Some((ref cached_exe, ref ver)) = *guard {
            if cached_exe == exe && !ver.is_empty() {
                return ver.clone();
            }
        }
    }
    let ver = run_ludusavi_raw_with_timeout(exe, &["--version"], Duration::from_secs(10))
        .unwrap_or_default();
    if !ver.is_empty() {
        if let Ok(mut guard) = LUDUSAVI_VERSION_CACHE.lock() {
            *guard = Some((exe.to_path_buf(), ver.clone()));
        }
    }
    ver
}

fn normalize_ludusavi_match_key(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    loop {
        let lower = s.to_ascii_lowercase();
        let Some(open_idx) = lower.rfind('(') else {
            break;
        };
        if !lower.ends_with(')') {
            break;
        }
        let tag = lower[open_idx + 1..lower.len() - 1].trim();
        let is_platform_tag = matches!(
            tag,
            "steam"
                | "steam official"
                | "epic"
                | "epic official"
                | "gog"
                | "gog official"
                | "uplay"
                | "ubisoft"
                | "ubisoft official"
                | "ea"
                | "ea official"
                | "xbox"
                | "xbox pc"
                | "microsoft"
                | "pc"
                | "windows"
                | "retroachievements"
        );
        if is_platform_tag {
            s = s[..open_idx].trim_end().to_string();
        } else {
            break;
        }
    }
    let cleaned: String = s
        .chars()
        .filter(|c| !matches!(c, '™' | '®' | '©'))
        .map(|c| {
            if c.is_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                ' '
            }
        })
        .collect();
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn parse_ludusavi_mapping_backups(yaml: &str) -> (Option<String>, Vec<Value>) {
    let mut game_name: Option<String> = None;
    let mut backups: Vec<Value> = Vec::new();
    let lines: Vec<&str> = yaml.split('\n').map(|l| l.trim_end_matches('\r')).collect();
    let mut i = 0usize;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed == "---" {
            i += 1;
            continue;
        }
        let indent = line.len() - line.trim_start_matches(' ').len();
        if indent == 0 {
            if let Some(rest) = trimmed.strip_prefix("name:") {
                let val = unquote_yaml_scalar(rest);
                if !val.is_empty() {
                    game_name = Some(val);
                }
                i += 1;
                continue;
            }
            if trimmed.starts_with("backups:") && trimmed["backups:".len()..].trim().is_empty() {
                i += 1;
                let mut cur_name: Option<String> = None;
                let mut cur_when = String::new();
                let mut cur_os = String::new();
                let mut in_nested = false;

                let flush = |out: &mut Vec<Value>,
                             name: &mut Option<String>,
                             when: &mut String,
                             os: &mut String| {
                    if let Some(n) = name.take().filter(|s| !s.is_empty()) {
                        out.push(json!({
                            "name": n,
                            "when": std::mem::take(when),
                            "os": std::mem::take(os),
                        }));
                    } else {
                        when.clear();
                        os.clear();
                    }
                };

                while i < lines.len() {
                    let bl = lines[i];
                    let bt = bl.trim();
                    if bt.is_empty() || bt.starts_with('#') {
                        i += 1;
                        continue;
                    }
                    let bi = bl.len() - bl.trim_start_matches(' ').len();
                    if bi == 0 {
                        break;
                    }
                    if bi == 2 && (bt == "-" || bt.starts_with("- ")) {
                        flush(&mut backups, &mut cur_name, &mut cur_when, &mut cur_os);
                        in_nested = false;
                        let rest = bt.strip_prefix('-').unwrap_or("").trim();
                        if let Some(v) = rest.strip_prefix("name:") {
                            cur_name = Some(unquote_yaml_scalar(v));
                        } else if let Some(v) = rest.strip_prefix("when:") {
                            cur_when = unquote_yaml_scalar(v);
                        } else if let Some(v) = rest.strip_prefix("os:") {
                            cur_os = unquote_yaml_scalar(v);
                        }
                    } else if bi == 4 && !in_nested {
                        if bt.starts_with("files:")
                            || bt.starts_with("registry:")
                            || bt.starts_with("children:")
                        {
                            in_nested = true;
                        } else if let Some(v) = bt.strip_prefix("name:") {
                            cur_name = Some(unquote_yaml_scalar(v));
                        } else if let Some(v) = bt.strip_prefix("when:") {
                            cur_when = unquote_yaml_scalar(v);
                        } else if let Some(v) = bt.strip_prefix("os:") {
                            cur_os = unquote_yaml_scalar(v);
                        }
                    }
                    i += 1;
                }
                flush(&mut backups, &mut cur_name, &mut cur_when, &mut cur_os);
                continue;
            }
        }
        i += 1;
    }

    (game_name, backups)
}

fn read_ludusavi_local_backups_from_disk(backup_root: &Path) -> serde_json::Map<String, Value> {
    let mut map = serde_json::Map::new();
    let Ok(entries) = fs::read_dir(backup_root) else {
        return map;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let mapping_path = dir.join("mapping.yaml");
        if !mapping_path.is_file() {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&mapping_path) else {
            continue;
        };
        let (parsed_name, backups) = parse_ludusavi_mapping_backups(&raw);
        if backups.is_empty() {
            continue;
        }
        let folder_name = entry.file_name().to_string_lossy().to_string();
        let title = parsed_name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(folder_name);
        map.insert(title, json!({ "backups": backups }));
    }
    map
}

fn fallback_title_from_cfg(cfg: &Value) -> String {
    cfg.get("displayName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            cfg.get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("")
        .to_string()
}

fn match_disk_backup_entry(
    disk_backups: &serde_json::Map<String, Value>,
    cached_title: Option<&str>,
    cfg: &Value,
) -> Option<(String, Vec<Value>)> {
    let mut candidates: Vec<String> = Vec::new();
    if let Some(ct) = cached_title.map(str::trim).filter(|s| !s.is_empty()) {
        candidates.push(ct.to_string());
    }
    if let Some(d) = cfg
        .get("displayName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if !candidates.iter().any(|c| c.eq_ignore_ascii_case(d)) {
            candidates.push(d.to_string());
        }
    }
    if let Some(n) = cfg
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if !candidates.iter().any(|c| c.eq_ignore_ascii_case(n)) {
            candidates.push(n.to_string());
        }
    }

    for cand in &candidates {
        if let Some((k, v)) = disk_backups
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(cand))
        {
            let arr = v
                .get("backups")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            return Some((k.clone(), arr));
        }
    }

    for cand in &candidates {
        let norm_cand = normalize_ludusavi_match_key(cand);
        if norm_cand.is_empty() {
            continue;
        }
        if let Some((k, v)) = disk_backups
            .iter()
            .find(|(k, _)| normalize_ludusavi_match_key(k) == norm_cand)
        {
            let arr = v
                .get("backups")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            return Some((k.clone(), arr));
        }
    }

    None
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

    let cache_key = format!("{platform}|{appid}|{display}|{name}|{restore_mode}");
    if let Ok(guard) = ludusavi_title_cache().lock() {
        if let Some(hit) = guard.get(&cache_key) {
            return hit.clone();
        }
    }

    let store_cached = |resolved: String| -> String {
        if !resolved.is_empty() {
            if let Ok(mut guard) = ludusavi_title_cache().lock() {
                if guard.len() >= 64 {
                    guard.clear();
                }
                guard.insert(cache_key.clone(), resolved.clone());
            }
        }
        resolved
    };

    if !appid.is_empty() && appid.chars().all(|c| c.is_ascii_digit()) {
        if matches!(platform.as_str(), "" | "steam" | "steam-official") {
            if let Ok(out) = run_ludusavi_raw(
                exe,
                &["--no-manifest-update", "find", "--api", mode_flag, "--steam-id", appid],
            ) {
                if let Some(title) = parse_ludusavi_find_first_title(&out) {
                    return store_cached(title);
                }
            }
        } else if platform == "gog" {
            if let Ok(out) = run_ludusavi_raw(
                exe,
                &["--no-manifest-update", "find", "--api", mode_flag, "--gog-id", appid],
            ) {
                if let Some(title) = parse_ludusavi_find_first_title(&out) {
                    return store_cached(title);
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
                return store_cached(found);
            }
        }
    }

    store_cached(candidates.into_iter().next().unwrap_or_default())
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
        let Some(letter) = dname
            .strip_prefix("drive-")
            .filter(|s| s.len() == 1 && s.chars().all(|c| c.is_ascii_alphabetic()))
        else {
            continue;
        };
        let target_drive = PathBuf::from(format!("{letter}:\\"));
        fn walk_copy(cur: &Path, base: &Path, target_root: &Path, count: &mut usize) -> Result<(), String> {
            for entry in fs::read_dir(cur).map_err(|e| e.to_string())?.flatten() {
                let p = entry.path();
                if fs::symlink_metadata(&p).is_ok_and(|m| m.file_type().is_symlink()) {
                    continue;
                }
                if p.is_dir() {
                    walk_copy(&p, base, target_root, count)?;
                } else if p.is_file() {
                    if let Ok(rel) = p.strip_prefix(base) {
                        if rel.components().any(|c| {
                            matches!(
                                c,
                                std::path::Component::ParentDir
                                    | std::path::Component::RootDir
                                    | std::path::Component::Prefix(_)
                            )
                        }) {
                            continue;
                        }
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

#[derive(Clone, Debug, Default)]
struct LudusaviLogSnapshot {
    len: u64,
    head: Vec<u8>,
}

fn snapshot_ludusavi_log(path: Option<&Path>) -> LudusaviLogSnapshot {
    let Some(p) = path else {
        return LudusaviLogSnapshot::default();
    };
    let Ok(file) = fs::File::open(p) else {
        return LudusaviLogSnapshot::default();
    };
    use std::io::Read;
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut head = Vec::new();
    let _ = file.take(128).read_to_end(&mut head);
    LudusaviLogSnapshot { len, head }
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
    snapshot: &LudusaviLogSnapshot,
) -> Option<String> {
    let mut tail = String::new();
    if let Some(p) = log_path {
        if let Ok(mut file) = fs::File::open(p) {
            use std::io::{Read, Seek, SeekFrom};
            let len = file.metadata().map(|m| m.len()).unwrap_or(0);
            let mut cur_head = Vec::new();
            let _ = (&file).take(128).read_to_end(&mut cur_head);
            // Ludusavi rotates ludusavi_rCURRENT.log at launch; if rotated (even to equal length), read from byte 0.
            let rotated = len < snapshot.len || (!snapshot.head.is_empty() && cur_head != snapshot.head);
            let seek_from = if rotated { 0 } else { snapshot.len };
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
    execute_single_game_backup_inner(
        exe,
        paths,
        cfg,
        cloud_sync,
        retention,
        kind,
        custom_label,
        false,
    )
}

fn spawn_background_game_cloud_upload(
    exe: PathBuf,
    app: AppHandle,
    paths: AppPaths,
    config_name: String,
    title: String,
) {
    std::thread::spawn(move || {
        let _cloud_guard = CLOUD_SYNC_LOCK.lock().ok();
        let log_path = ludusavi_log_path();
        let log_snapshot = snapshot_ludusavi_log(log_path.as_deref());
        let upload_res = run_ludusavi_raw_with_timeout(
            &exe,
            &["--no-manifest-update", "cloud", "upload", "--force", "--api", &title],
            Duration::from_secs(180),
        );
        let (cloud_synced, cloud_error) = match upload_res {
            Ok(stdout) => {
                let parsed = parse_ludusavi_operation_summary(&stdout);
                let err = detect_ludusavi_cloud_failure(&parsed, log_path.as_deref(), &log_snapshot);
                (err.is_none(), err)
            }
            Err(err) => (false, Some(err)),
        };
        if let Some(ref cerr) = cloud_error {
            crate::commands::system_data::append_app_log(
                &paths.logs_dir,
                "WARN",
                &format!("Background cloud sync warning for \"{config_name}\": {cerr}"),
            );
        } else {
            crate::commands::system_data::append_app_log(
                &paths.logs_dir,
                "INFO",
                &format!("Background cloud sync completed for \"{config_name}\" ({title})."),
            );
        }
        record_game_backup_status(
            &paths,
            &config_name,
            json!({
                "cloudSynced": cloud_synced,
                "cloudSyncing": false,
                "cloudError": cloud_error,
            }),
        );
        let _ = app.emit(
            "save-backup:updated",
            json!({
                "source": "cloud-sync",
                "configName": config_name,
                "cloudSynced": cloud_synced,
                "cloudError": cloud_error,
            }),
        );
    });
}

#[allow(clippy::too_many_arguments)]
fn execute_single_game_backup_inner(
    exe: &Path,
    paths: &AppPaths,
    cfg: &Value,
    cloud_sync: bool,
    retention: u64,
    kind: &str,
    custom_label: Option<&str>,
    defer_cloud_sync: bool,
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
    let log_snapshot = snapshot_ludusavi_log(log_path.as_deref());
    let limit_str = retention.clamp(5, 200).to_string();
    let prev_cloud_synced = read_status_cache(paths)
        .get("games")
        .and_then(|g| g.get(config_name))
        .and_then(|e| e.get("cloudSynced"))
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let run_local = |manifest_flag: &str, with_no_cloud: bool| -> Result<String, String> {
        let mut args = vec![manifest_flag, "backup", "--force"];
        if with_no_cloud {
            args.push("--no-cloud-sync");
        }
        args.extend(["--full-limit", &limit_str, "--api", &title]);
        run_ludusavi_raw_with_timeout(exe, &args, Duration::from_secs(if with_no_cloud { 60 } else { 180 }))
    };

    let mut stdout = if defer_cloud_sync {
        run_local("--no-manifest-update", true)?
    } else {
        run_local("--try-manifest-update", false)?
    };
    let mut parsed = parse_ludusavi_operation_summary(&stdout);
    let mut unknown = parsed["unknownGames"]
        .as_array()
        .is_some_and(|arr| !arr.is_empty())
        && parsed["totalGames"].as_u64().unwrap_or(0) == 0;
    if defer_cloud_sync && unknown {
        stdout = run_local("--try-manifest-update", true)?;
        parsed = parse_ludusavi_operation_summary(&stdout);
        unknown = parsed["unknownGames"]
            .as_array()
            .is_some_and(|arr| !arr.is_empty())
            && parsed["totalGames"].as_u64().unwrap_or(0) == 0;
    }

    let ok = parsed["totalGames"].as_u64().unwrap_or(0) > 0
        && !unknown
        && !has_nonempty_json_value(&parsed["cloudConflict"]);
    let created_new_slot = parsed["newGames"].as_u64().unwrap_or(0) > 0
        || parsed["differentGames"].as_u64().unwrap_or(0) > 0;
    let should_defer_upload =
        defer_cloud_sync && ok && cloud_sync && (created_new_slot || !prev_cloud_synced);
    let cloud_error = if ok && cloud_sync && !defer_cloud_sync {
        detect_ludusavi_cloud_failure(&parsed, log_path.as_deref(), &log_snapshot)
    } else {
        None
    };
    let unchanged = ok && !created_new_slot && cloud_error.is_none();
    let cloud_synced_ok = if defer_cloud_sync {
        ok && cloud_sync && !should_defer_upload && prev_cloud_synced
    } else {
        ok && cloud_sync && cloud_error.is_none()
    };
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
                "Save backup ({kind}) for \"{config_name}\" ({title}): {} (cloudSynced={cloud_synced_ok}, cloudSyncing={should_defer_upload})",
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
        "cloudSyncing": should_defer_upload,
        "cloudError": cloud_error,
        "kind": kind,
        "error": if unknown { Value::String("Game saves not found or unrecognized by Ludusavi.".to_string()) } else { Value::Null },
    });
    if (kind == "auto-save" || kind == "exit") && ok && created_new_slot {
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
                    if kind == "auto-save" || kind == "exit" { Some(ts) } else { None },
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
    drop(_guard);
    crate::commands::mobile_sync::sync_after_exit(paths, prefs, config_name);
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
            let ver = get_cached_ludusavi_version(exe_path);
            let backup_root = cfg
                .as_ref()
                .map(|c| {
                    if !c.restore_path.trim().is_empty() {
                        c.restore_path.trim()
                    } else {
                        c.backup_path.trim()
                    }
                })
                .unwrap_or("");
            let backups_json = if backup_root.is_empty() {
                json!({})
            } else {
                Value::Object(read_ludusavi_local_backups_from_disk(Path::new(backup_root)))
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

    let app_for_cloud = app.clone();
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
            let log_snapshot = snapshot_ludusavi_log(log_path.as_deref());
            let limit_str = retention.to_string();
            match run_ludusavi_raw(&exe, &["--try-manifest-update", "backup", "--force", "--full-limit", &limit_str, "--api"]) {
                Ok(stdout) => {
                    let summary = parse_ludusavi_operation_summary(&stdout);
                    let cloud_error = if cloud_sync {
                        detect_ludusavi_cloud_failure(&summary, log_path.as_deref(), &log_snapshot)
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
            match execute_single_game_backup_inner(
                &exe,
                &paths,
                &cfg,
                cloud_sync,
                retention,
                &backup_kind,
                custom_label.as_deref(),
                true,
            ) {
                Ok(entry) => {
                    if entry["cloudSyncing"].as_bool() == Some(true) {
                        if let Some(title) = entry["ludusaviTitle"].as_str().filter(|s| !s.is_empty()) {
                            spawn_background_game_cloud_upload(
                                exe.clone(),
                                app_for_cloud.clone(),
                                paths.clone(),
                                config_name.clone(),
                                title.to_string(),
                            );
                        }
                    }
                    json!({ "ok": entry["ok"].as_bool().unwrap_or(false), "mode": "single", "entry": entry })
                }
                Err(err) => json!({ "ok": false, "error": err }),
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    let _ = app.emit("save-backup:updated", json!({ "source": "manual", "result": result }));
    Ok(result)
}

fn parse_earned_unix_sec(entry: &Value) -> Option<u64> {
    let raw = entry.get("earned_time")?;
    let sec = if let Some(u) = raw.as_u64() {
        u
    } else if let Some(f) = raw.as_f64() {
        if f.is_finite() && f >= 0.0 { f as u64 } else { return None; }
    } else if let Some(s) = raw.as_str() {
        s.trim().parse::<u64>().ok()?
    } else {
        return None;
    };
    if sec > 10_000_000_000 {
        Some(sec / 1000)
    } else {
        Some(sec)
    }
}

fn reset_achievements_json_after_ts(
    save_json: &Path,
    cutoff_unix_sec: u64,
) -> Result<(Vec<String>, Option<PathBuf>), String> {
    let raw = fs::read_to_string(save_json).map_err(|e| format!("Failed to read {}: {e}", save_json.display()))?;
    let mut obj: serde_json::Map<String, Value> =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid JSON in {}: {e}", save_json.display()))?;
    let mut reset_keys = Vec::new();
    for (k, v) in obj.iter_mut() {
        let Some(entry) = v.as_object_mut() else {
            continue;
        };
        let is_earned = entry.get("earned").and_then(Value::as_bool) == Some(true);
        if !is_earned {
            continue;
        }
        let earned_sec = parse_earned_unix_sec(&Value::Object(entry.clone())).unwrap_or(0);
        if earned_sec > cutoff_unix_sec {
            entry.insert("earned".to_string(), json!(false));
            entry.insert("earned_time".to_string(), json!(0));
            reset_keys.push(k.clone());
        }
    }
    if reset_keys.is_empty() {
        return Ok((reset_keys, None));
    }
    let bak_name = format!(
        "{}.novium-pre-reset.{}.bak",
        save_json.file_name().and_then(|s| s.to_str()).unwrap_or("achievements.json"),
        now_epoch_ms()
    );
    let bak_path = save_json.with_file_name(bak_name);
    fs::copy(save_json, &bak_path).map_err(|e| format!("Failed to back up {}: {e}", save_json.display()))?;
    atomic_write_json(save_json, &Value::Object(obj))
        .map_err(|e| format!("Failed to update {}: {e}", save_json.display()))?;
    Ok((reset_keys, Some(bak_path)))
}

fn restore_earned_from_pre_reset_bak(save_json: &Path, cutoff_unix_sec: u64) -> Vec<(String, u64)> {
    let Some(dir) = save_json.parent() else {
        return Vec::new();
    };
    let prefix = format!(
        "{}.novium-pre-reset.",
        save_json
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("achievements.json")
    );
    let mut candidates: Vec<(u64, PathBuf)> = Vec::new();
    if let Ok(rd) = fs::read_dir(dir) {
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.starts_with(&prefix) || !name.ends_with(".bak") {
                continue;
            }
            let stamp_str = &name[prefix.len()..name.len() - 4];
            if let Ok(stamp) = stamp_str.parse::<u64>() {
                candidates.push((stamp, entry.path()));
            }
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    if candidates.is_empty() {
        return Vec::new();
    }
    let bak_paths_for_prune: Vec<PathBuf> = candidates.iter().map(|(_, p)| p.clone()).collect();
    let Ok(cur_raw) = fs::read_to_string(save_json) else {
        return Vec::new();
    };
    let Ok(mut cur_obj) = serde_json::from_str::<serde_json::Map<String, Value>>(&cur_raw) else {
        return Vec::new();
    };
    let mut restored = Vec::new();
    for (_, bak_path) in candidates {
        let Ok(bak_raw) = fs::read_to_string(&bak_path) else {
            continue;
        };
        let Ok(bak_obj) = serde_json::from_str::<serde_json::Map<String, Value>>(&bak_raw) else {
            continue;
        };
        for (k, bak_val) in &bak_obj {
            let Some(bak_entry) = bak_val.as_object() else { continue; };
            if bak_entry.get("earned").and_then(Value::as_bool) != Some(true) {
                continue;
            }
            let Some(earned_sec) = parse_earned_unix_sec(bak_val) else { continue; };
            if earned_sec > cutoff_unix_sec {
                continue;
            }
            let already_earned = cur_obj
                .get(k)
                .and_then(|v| v.get("earned"))
                .and_then(Value::as_bool)
                == Some(true);
            if already_earned {
                continue;
            }
            let mut next_entry = cur_obj
                .get(k)
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_else(|| bak_entry.clone());
            next_entry.insert("earned".to_string(), json!(true));
            next_entry.insert("earned_time".to_string(), json!(earned_sec));
            cur_obj.insert(k.clone(), Value::Object(next_entry));
            restored.push((k.clone(), earned_sec));
        }
    }
    if !restored.is_empty() && atomic_write_json(save_json, &Value::Object(cur_obj)).is_err() {
        return Vec::new();
    }
    for old_bak in bak_paths_for_prune.iter().skip(5) {
        let _ = fs::remove_file(old_bak);
    }
    restored
}

fn sync_restored_achievements_cache(
    paths: &AppPaths,
    prefs: &Value,
    config_name: &str,
    platform: &str,
    restored: &[(String, u64)],
) {
    if restored.is_empty() {
        return;
    }
    let acct_id = crate::commands::achievements::resolve_scoped_account_id(prefs, None, platform);
    let mut cache_patch = serde_json::Map::new();
    for (k, earned_sec) in restored {
        cache_patch.insert(k.clone(), json!({ "earned": true, "earned_time": earned_sec }));
    }
    let _ = crate::commands::achievements::write_ach_cache_snapshot(
        paths,
        config_name,
        platform,
        &acct_id,
        &cache_patch,
    );
    crate::commands::system_data::append_app_log(
        &paths.logs_dir,
        "INFO",
        &format!(
            "Restored {} previously earned achievement(s) from pre-reset backup for \"{}\"",
            restored.len(),
            config_name
        ),
    );
}

fn reset_local_achievements_after_ts(
    paths: &AppPaths,
    prefs: &Value,
    cfg: &Value,
    config_name: &str,
    cutoff_unix_sec: u64,
) -> Value {
    let platform = cfg["platform"].as_str().unwrap_or("").trim().to_ascii_lowercase();
    if matches!(platform.as_str(), "steam-official" | "epic-official" | "gog-official") {
        return json!({
            "resetCount": 0,
            "skippedReason": "Official store achievements are stored on store servers and cannot be reset locally."
        });
    }
    let save_path_str = cfg["save_path"].as_str().unwrap_or("").trim();
    if save_path_str.is_empty() {
        return json!({
            "resetCount": 0,
            "skippedReason": "No local achievement save folder is configured for this game."
        });
    }
    let sp = Path::new(save_path_str);
    let save_json = if sp.is_file() {
        sp.to_path_buf()
    } else {
        sp.join("achievements.json")
    };
    if !save_json.is_file() {
        return json!({
            "resetCount": 0,
            "skippedReason": "No local achievements.json file found for this game."
        });
    }
    // Roll forward from any earlier pre-reset snapshot BEFORE creating a new backup on reset.
    let restored = restore_earned_from_pre_reset_bak(&save_json, cutoff_unix_sec);
    sync_restored_achievements_cache(paths, prefs, config_name, &platform, &restored);
    let restored_keys: Vec<String> = restored.iter().map(|(k, _)| k.clone()).collect();
    match reset_achievements_json_after_ts(&save_json, cutoff_unix_sec) {
        Ok((reset_keys, bak_path)) => {
            if !reset_keys.is_empty() {
                let acct_id = crate::commands::achievements::resolve_scoped_account_id(prefs, None, &platform);
                let mut cache_patch = serde_json::Map::new();
                for k in &reset_keys {
                    cache_patch.insert(k.clone(), json!({ "earned": false, "earned_time": Value::Null }));
                }
                let _ = crate::commands::achievements::write_ach_cache_snapshot(
                    paths,
                    config_name,
                    &platform,
                    &acct_id,
                    &cache_patch,
                );
                crate::watchers::queue_reset_baseline_keys(config_name, &reset_keys);
                crate::commands::system_data::append_app_log(
                    &paths.logs_dir,
                    "INFO",
                    &format!(
                        "Reset {} local achievement(s) earned after {} for \"{}\" (backup: {})",
                        reset_keys.len(),
                        cutoff_unix_sec,
                        config_name,
                        bak_path.as_ref().map(|p| p.display().to_string()).unwrap_or_default()
                    ),
                );
            }
            json!({
                "resetCount": reset_keys.len(),
                "resetKeys": reset_keys,
                "restoredCount": restored_keys.len(),
                "restoredKeys": restored_keys,
                "backupFile": bak_path.map(|p| p.display().to_string()),
                "cutoffUnixSec": cutoff_unix_sec,
            })
        }
        Err(err) => json!({
            "resetCount": 0,
            "restoredCount": restored_keys.len(),
            "error": err,
        }),
    }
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
    let reset_achievements = payload
        .get("resetAchievements")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let reset_after_sec_opt = payload
        .get("resetAchievementsAfterSec")
        .and_then(Value::as_u64)
        .filter(|n| *n > 0);
    if config_name.is_empty() {
        return Ok(json!({ "ok": false, "error": "configName is required" }));
    }
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let cfg_name_for_task = config_name.clone();
    let prefs_for_emit = prefs.clone();
    let paths_for_emit = paths.clone();

    let result = tokio::task::spawn_blocking(move || -> Value {
        let Some(exe) = find_ludusavi_exe(&prefs) else {
            return json!({ "ok": false, "error": "Ludusavi is not installed." });
        };
        let Ok(cfg) = find_config_by_name(&paths, &prefs, &cfg_name_for_task) else {
            return json!({ "ok": false, "error": format!("Config not found: {cfg_name_for_task}") });
        };
        let title = resolve_ludusavi_game_title(&exe, &cfg, true);
        if title.is_empty() {
            return json!({ "ok": false, "error": "Could not determine game title." });
        }

        let _guard = match SAVE_BACKUP_LOCK.lock() {
            Ok(g) => g,
            Err(_) => return json!({ "ok": false, "error": "Backup lock poisoned." }),
        };

        let mut derived_cutoff_sec = reset_after_sec_opt;
        let mut restore_res = if let Some(ref bname) = backup_name {
            if bname.starts_with("native-save::") {
                let archives = find_game_native_save_archives(&title, &cfg);
                if let Some((_, src_file, dst_file, _, _)) = archives.into_iter().find(|(id, _, _, _, _)| id == bname) {
                    if derived_cutoff_sec.is_none() {
                        derived_cutoff_sec = fs::metadata(&src_file)
                            .and_then(|m| m.modified())
                            .ok()
                            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                            .map(|d| d.as_secs());
                    }
                    if dst_file.exists() {
                        let bak = dst_file.with_extension("sav.novium-pre-restore.bak");
                        let _ = fs::copy(&dst_file, &bak);
                    }
                    match fs::copy(&src_file, &dst_file) {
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
                    }
                } else {
                    json!({
                        "ok": false,
                        "ludusaviTitle": title,
                        "error": "Selected native game save archive no longer exists on disk.",
                    })
                }
            } else {
                Value::Null
            }
        } else {
            Value::Null
        };

        if restore_res.is_null() {
            let mut args = vec!["--no-manifest-update", "restore", "--force", "--api"];
            if let Some(ref bname) = backup_name {
                args.push("--backup");
                args.push(bname.as_str());
            }
            args.push(&title);

            restore_res = match run_ludusavi_raw(&exe, &args) {
                Ok(stdout) => {
                    let summary = parse_ludusavi_operation_summary(&stdout);
                    let total = summary["totalGames"].as_u64().unwrap_or(0);
                    if total == 0 {
                        let mut fallback_res = Value::Null;
                        if let Some(ref bname) = backup_name {
                            let archived_files = manual_checkpoints_game_dir(&paths, &cfg_name_for_task)
                                .join(bname)
                                .join("files");
                            if archived_files.is_dir() {
                                match restore_files_from_drive_tree(&archived_files) {
                                    Ok(restored_files) if restored_files > 0 => {
                                        fallback_res = json!({
                                            "ok": true,
                                            "ludusaviTitle": title,
                                            "restoredFromArchive": true,
                                            "restoredFiles": restored_files,
                                        });
                                    }
                                    Ok(_) => {}
                                    Err(err) => {
                                        fallback_res = json!({
                                            "ok": false,
                                            "ludusaviTitle": title,
                                            "error": err,
                                        });
                                    }
                                }
                            }
                        }
                        if fallback_res.is_null() {
                            json!({
                                "ok": false,
                                "ludusaviTitle": title,
                                "error": format!("No saved backup found in Ludusavi for \"{title}\"."),
                                "summary": summary,
                            })
                        } else {
                            fallback_res
                        }
                    } else {
                        json!({
                            "ok": true,
                            "ludusaviTitle": title,
                            "summary": summary,
                        })
                    }
                }
                Err(err) => json!({ "ok": false, "ludusaviTitle": title, "error": err }),
            };
        }

        if restore_res.get("ok").and_then(Value::as_bool) == Some(true) {
            if reset_achievements {
                let ach_reset = match derived_cutoff_sec {
                    Some(cutoff_sec) if cutoff_sec > 0 => {
                        reset_local_achievements_after_ts(&paths, &prefs, &cfg, &cfg_name_for_task, cutoff_sec)
                    }
                    _ => json!({
                        "resetCount": 0,
                        "skippedReason": "Could not determine backup timestamp to compare achievements against."
                    }),
                };
                if let Some(obj) = restore_res.as_object_mut() {
                    obj.insert("achievementsReset".to_string(), ach_reset);
                }
            } else if let Some(cutoff_sec) = derived_cutoff_sec.filter(|s| *s > 0) {
                let platform = cfg["platform"].as_str().unwrap_or("").trim().to_ascii_lowercase();
                let save_path_str = cfg["save_path"].as_str().unwrap_or("").trim();
                if !save_path_str.is_empty()
                    && !matches!(platform.as_str(), "steam-official" | "epic-official" | "gog-official")
                {
                    let sp = Path::new(save_path_str);
                    let save_json = if sp.is_file() { sp.to_path_buf() } else { sp.join("achievements.json") };
                    if save_json.is_file() {
                        let restored = restore_earned_from_pre_reset_bak(&save_json, cutoff_sec);
                        if !restored.is_empty() {
                            sync_restored_achievements_cache(&paths, &prefs, &cfg_name_for_task, &platform, &restored);
                            let restored_keys: Vec<String> = restored.iter().map(|(k, _)| k.clone()).collect();
                            if let Some(obj) = restore_res.as_object_mut() {
                                obj.insert(
                                    "achievementsRestored".to_string(),
                                    json!({
                                        "restoredCount": restored_keys.len(),
                                        "restoredKeys": restored_keys,
                                        "cutoffUnixSec": cutoff_sec,
                                    }),
                                );
                            }
                        }
                    }
                }
            }
        }
        restore_res
    })
    .await
    .map_err(|e| e.to_string())?;

    let ach_changed = result
        .get("achievementsReset")
        .and_then(|v| v.get("resetCount"))
        .and_then(Value::as_u64)
        .unwrap_or(0)
        > 0
        || result
            .get("achievementsReset")
            .and_then(|v| v.get("restoredCount"))
            .and_then(Value::as_u64)
            .unwrap_or(0)
            > 0
        || result
            .get("achievementsRestored")
            .and_then(|v| v.get("restoredCount"))
            .and_then(Value::as_u64)
            .unwrap_or(0)
            > 0;
    if ach_changed
    {
        if let Some(Value::Object(summary_map)) =
            crate::commands::dashboard::refresh_summary_entries_on_disk(
                &paths_for_emit,
                &prefs_for_emit,
                &[config_name.clone()],
            )
        {
            if let Some(entry) = summary_map.get(&config_name) {
                let _ = app.emit(
                    "dashboard:summary-updated",
                    json!({ "entries": { config_name.clone(): entry } }),
                );
            }
        }
        let _ = app.emit("refresh-achievements-table", json!({ "configName": config_name }));
        let _ = app.emit("configs:changed", json!({ "configName": config_name }));
    }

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
        let log_snapshot = snapshot_ludusavi_log(log_path.as_deref());
        match run_ludusavi_raw(&exe, &["--no-manifest-update", "cloud", subcmd, "--force", "--api"]) {
            Ok(stdout) => {
                let parsed: Value = serde_json::from_str(&stdout).unwrap_or_else(|_| json!({ "raw": stdout }));
                let summary = parse_ludusavi_operation_summary(&stdout);
                let cloud_error = detect_ludusavi_cloud_failure(&summary, log_path.as_deref(), &log_snapshot);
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
        let cloud_syncing = cached_entry
            .and_then(|e| e.get("cloudSyncing"))
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let Some(_exe) = find_ludusavi_exe(&prefs) else {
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
        let cfg_summary = read_ludusavi_config_summary();
        let backup_root = cfg_summary
            .as_ref()
            .map(|c| {
                if !c.restore_path.trim().is_empty() {
                    c.restore_path.trim().to_string()
                } else {
                    c.backup_path.trim().to_string()
                }
            })
            .unwrap_or_default();
        let (title, mut raw_backups) = if backup_root.is_empty() {
            (
                cached_title.unwrap_or_else(|| fallback_title_from_cfg(&cfg)),
                Vec::new(),
            )
        } else {
            let disk_backups = read_ludusavi_local_backups_from_disk(Path::new(&backup_root));
            if let Some((matched_title, backups)) =
                match_disk_backup_entry(&disk_backups, cached_title.as_deref(), &cfg)
            {
                (matched_title, backups)
            } else {
                (
                    cached_title.unwrap_or_else(|| fallback_title_from_cfg(&cfg)),
                    Vec::new(),
                )
            }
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
                    "Game Built-in Save (Hourly)"
                } else if folder_tag.eq_ignore_ascii_case("3Daily") || folder_tag.eq_ignore_ascii_case("Daily") {
                    "Game Built-in Save (Daily)"
                } else {
                    "Game Built-in Save (Archive)"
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
                            "Game Built-in Save (Hourly)"
                        } else if name_s.contains("3Daily") {
                            "Game Built-in Save (Daily)"
                        } else {
                            "Game Built-in Save (Archive)"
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
            "cloudSyncing": cloud_syncing,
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

fn is_safe_backup_segment(raw: &str) -> bool {
    if raw.is_empty() || raw == "." || raw == ".." || raw.len() > 160 {
        return false;
    }
    if raw.starts_with("native-save::") {
        return false;
    }
    !raw.chars().any(|c| matches!(c, '/' | '\\' | ':' | '\0'))
}

fn is_safe_game_dir_name(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." || trimmed.len() > 200 {
        return false;
    }
    if trimmed.contains("..") {
        return false;
    }
    !trimmed.chars().any(|c| matches!(c, '/' | '\\' | '\0'))
}

fn remove_dir_if_safe_child(parent: &Path, target: &Path) -> Result<bool, String> {
    if target.parent() != Some(parent) {
        return Err("Refusing to delete path outside expected backup directory.".to_string());
    }
    let Ok(meta) = fs::symlink_metadata(target) else {
        return Ok(false);
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Ok(false);
    }
    fs::remove_dir_all(target).map_err(|e| format!("Failed to delete backup folder: {e}"))?;
    Ok(true)
}

fn parse_mapping_entry_name(raw: &str) -> Option<String> {
    let rest = raw.strip_prefix("name:")?.trim();
    if rest.is_empty() {
        return None;
    }
    Some(unquote_yaml_scalar(rest))
}

/// Removes matching backup entries (or all entries) from a Ludusavi `mapping.yaml`.
/// Returns `(updated_yaml, removed_count, remaining_count, latest_remaining_name)`.
fn remove_ludusavi_mapping_backups(
    yaml: &str,
    remove_names: &[String],
    delete_all: bool,
) -> (String, usize, usize, Option<String>) {
    let eol = if yaml.contains("\r\n") { "\r\n" } else { "\n" };
    let trailing_newline = yaml.ends_with('\n');
    let mut lines: Vec<&str> = yaml.split('\n').map(|l| l.trim_end_matches('\r')).collect();
    if trailing_newline {
        lines.pop();
    }

    let mut out: Vec<String> = Vec::new();
    let mut removed_count = 0usize;
    let mut remaining_count = 0usize;
    let mut latest_remaining: Option<String> = None;
    let mut i = 0usize;

    while i < lines.len() {
        let line = lines[i];
        let indent = line.len() - line.trim_start_matches(' ').len();
        let trimmed = line.trim();
        if indent == 0 && trimmed.starts_with("backups:") {
            let inline_rest = trimmed["backups:".len()..].trim();
            if !inline_rest.is_empty() {
                out.push(line.to_string());
                i += 1;
                continue;
            }
            let mut end = i + 1;
            while end < lines.len() {
                let l = lines[end];
                if l.trim().is_empty() {
                    end += 1;
                    continue;
                }
                let ind = l.len() - l.trim_start_matches(' ').len();
                if ind == 0 {
                    break;
                }
                end += 1;
            }

            let mut entries: Vec<(Option<String>, Vec<String>)> = Vec::new();
            let mut preamble: Vec<String> = Vec::new();
            let mut pending_blanks: Vec<String> = Vec::new();
            for l in &lines[i + 1..end] {
                let t = l.trim();
                if t.is_empty() {
                    pending_blanks.push((*l).to_string());
                    continue;
                }
                let ind = l.len() - l.trim_start_matches(' ').len();
                if ind == 2 && (t == "-" || t.starts_with("- ")) {
                    if let Some(last) = entries.last_mut() {
                        last.1.append(&mut pending_blanks);
                    } else {
                        preamble.append(&mut pending_blanks);
                    }
                    let rest = t.strip_prefix('-').unwrap_or("").trim();
                    entries.push((parse_mapping_entry_name(rest), vec![(*l).to_string()]));
                } else if let Some(last) = entries.last_mut() {
                    last.1.append(&mut pending_blanks);
                    if last.0.is_none() {
                        if let Some(name) = parse_mapping_entry_name(t) {
                            last.0 = Some(name);
                        }
                    }
                    last.1.push((*l).to_string());
                } else {
                    preamble.append(&mut pending_blanks);
                    preamble.push((*l).to_string());
                }
            }
            let trailing_blanks = pending_blanks;

            let mut kept: Vec<Vec<String>> = Vec::new();
            for (name, entry_lines) in entries {
                let should_remove = delete_all
                    || name
                        .as_deref()
                        .is_some_and(|n| remove_names.iter().any(|r| r == n));
                if should_remove {
                    removed_count += 1;
                } else {
                    remaining_count += 1;
                    if let Some(n) = name {
                        latest_remaining = Some(n);
                    }
                    kept.push(entry_lines);
                }
            }

            if kept.is_empty() {
                out.push("backups: []".to_string());
            } else {
                out.push("backups:".to_string());
                out.extend(preamble);
                for entry_lines in kept {
                    out.extend(entry_lines);
                }
                out.extend(trailing_blanks);
            }
            i = end;
            continue;
        }
        out.push(line.to_string());
        i += 1;
    }

    let mut joined = out.join(eol);
    if trailing_newline {
        joined.push_str(eol);
    }
    (joined, removed_count, remaining_count, latest_remaining)
}

fn remove_slot_metadata_entries(
    paths: &AppPaths,
    config_name: &str,
    removed_names: &[String],
    delete_all: bool,
    latest_remaining: Option<&str>,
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
    let Some(mut entry) = games.get(config_name).and_then(Value::as_object).cloned() else {
        return;
    };

    if delete_all {
        entry.insert("labels".to_string(), json!({}));
        entry.insert("kinds".to_string(), json!({}));
        entry.remove("latestBackupName");
        entry.remove("lastBackupAt");
        entry.insert("lastAutoSaveAt".to_string(), Value::Null);
    } else {
        if let Some(labels) = entry.get_mut("labels").and_then(Value::as_object_mut) {
            for name in removed_names {
                labels.remove(name);
            }
        }
        if let Some(kinds) = entry.get_mut("kinds").and_then(Value::as_object_mut) {
            for name in removed_names {
                kinds.remove(name);
            }
        }
        let latest_matches = entry
            .get("latestBackupName")
            .and_then(Value::as_str)
            .is_some_and(|cur| removed_names.iter().any(|r| r == cur));
        if latest_matches {
            if let Some(next_latest) = latest_remaining {
                entry.insert(
                    "latestBackupName".to_string(),
                    Value::String(next_latest.to_string()),
                );
            } else {
                entry.remove("latestBackupName");
            }
        }
    }

    games.insert(config_name.to_string(), Value::Object(entry));
    cache.insert("games".to_string(), Value::Object(games));
    let _ = atomic_write_json(&p, &Value::Object(cache));
}

fn push_unique_name(names: &mut Vec<String>, name: &str) {
    if !name.is_empty() && !names.iter().any(|existing| existing == name) {
        names.push(name.to_string());
    }
}

fn is_valid_native_archive_slot_id(slot_id: &str) -> Option<(&str, &str)> {
    let rel = slot_id.strip_prefix("native-save::")?;
    let (folder, fname) = rel.split_once('/')?;
    if fname.contains('/') || fname.contains('\\') {
        return None;
    }
    let allowed_folder = matches!(
        folder.to_ascii_lowercase().as_str(),
        "2hourly" | "3daily" | "hourly" | "daily" | "backup" | "backups"
    );
    if !allowed_folder || !is_safe_backup_segment(fname) {
        return None;
    }
    Some((folder, fname))
}

fn delete_native_game_archive_file(
    archives: &[(String, PathBuf, PathBuf, String, u64)],
    slot_id: &str,
) -> Result<PathBuf, String> {
    let (expected_folder, expected_fname) = is_valid_native_archive_slot_id(slot_id)
        .ok_or_else(|| "Invalid game archive slot name.".to_string())?;
    let Some((_, src_path, _, _, _)) = archives.iter().find(|(id, _, _, _, _)| id == slot_id)
    else {
        return Err("Game archive save file was not found.".to_string());
    };
    let meta = fs::symlink_metadata(src_path)
        .map_err(|e| format!("Could not inspect game archive file: {e}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("Refusing to delete a non-file or symlink game archive.".to_string());
    }
    let actual_fname = src_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    let actual_folder = src_path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("");
    if actual_fname != expected_fname || !actual_folder.eq_ignore_ascii_case(expected_folder) {
        return Err("Game archive path verification failed.".to_string());
    }
    fs::remove_file(src_path)
        .map_err(|e| format!("Failed to delete game archive file (is the game running?): {e}"))?;
    Ok(src_path.clone())
}

fn delete_backup_slots_in_dirs(
    backup_root: Option<&Path>,
    title: &str,
    manual_game_dir: &Path,
    backup_name: Option<&str>,
    delete_all: bool,
) -> Result<(Vec<String>, usize, Option<String>), String> {
    let target_name = if delete_all {
        None
    } else {
        let raw = backup_name.unwrap_or("").trim();
        if raw.starts_with("native-save::") {
            return Err("Built-in game archive saves cannot be deleted from Novium.".to_string());
        }
        if !is_safe_backup_segment(raw) {
            return Err("Invalid backup slot name.".to_string());
        }
        Some(raw.to_string())
    };

    let mut removed_names: Vec<String> = Vec::new();
    let mut latest_remaining: Option<String> = None;
    let mut mapping_removed = 0usize;

    if let Some(root) = backup_root {
        let clean_title = title.trim();
        if is_safe_game_dir_name(clean_title) {
            let game_dir = root.join(clean_title);
            let is_symlink = fs::symlink_metadata(&game_dir).is_ok_and(|m| m.file_type().is_symlink());
            if game_dir.parent() == Some(root) && !is_symlink && game_dir.is_dir() {
                if delete_all {
                    let entries = fs::read_dir(&game_dir).map_err(|e| e.to_string())?;
                    for entry in entries.flatten() {
                        let child = entry.path();
                        let child_name = entry.file_name().to_string_lossy().to_string();
                        if child.is_dir()
                            && !fs::symlink_metadata(&child).is_ok_and(|m| m.file_type().is_symlink())
                            && remove_dir_if_safe_child(&game_dir, &child)?
                        {
                            push_unique_name(&mut removed_names, &child_name);
                        }
                    }
                    let map_path = game_dir.join("mapping.yaml");
                    if map_path.is_file() {
                        if let Ok(raw) = fs::read_to_string(&map_path) {
                            let (_, m_rem, _, _) = remove_ludusavi_mapping_backups(&raw, &[], true);
                            mapping_removed = mapping_removed.max(m_rem);
                        }
                        let _ = fs::remove_file(&map_path);
                    }
                    let _ = fs::remove_dir(&game_dir);
                } else if let Some(name) = target_name.as_deref() {
                    let slot_dir = game_dir.join(name);
                    if remove_dir_if_safe_child(&game_dir, &slot_dir)? {
                        push_unique_name(&mut removed_names, name);
                    }
                    let map_path = game_dir.join("mapping.yaml");
                    if map_path.is_file() {
                        let raw = fs::read_to_string(&map_path)
                            .map_err(|e| format!("Failed to read mapping.yaml: {e}"))?;
                        let remove_list = vec![name.to_string()];
                        let (next_yaml, m_rem, rem_count, latest) =
                            remove_ludusavi_mapping_backups(&raw, &remove_list, false);
                        mapping_removed = mapping_removed.max(m_rem);
                        latest_remaining = latest;
                        if m_rem > 0 {
                            push_unique_name(&mut removed_names, name);
                            if rem_count == 0 {
                                let has_other_dirs = fs::read_dir(&game_dir)
                                    .ok()
                                    .into_iter()
                                    .flatten()
                                    .flatten()
                                    .any(|e| e.path().is_dir());
                                if !has_other_dirs {
                                    let _ = fs::remove_file(&map_path);
                                    let _ = fs::remove_dir(&game_dir);
                                } else {
                                    fs::write(&map_path, next_yaml)
                                        .map_err(|e| format!("Failed to update mapping.yaml: {e}"))?;
                                }
                            } else {
                                fs::write(&map_path, next_yaml)
                                    .map_err(|e| format!("Failed to update mapping.yaml: {e}"))?;
                            }
                        }
                    }
                }
            }
        }
    }

    let manual_is_symlink =
        fs::symlink_metadata(manual_game_dir).is_ok_and(|m| m.file_type().is_symlink());
    if !manual_is_symlink && manual_game_dir.is_dir() {
        if delete_all {
            let entries = fs::read_dir(manual_game_dir).map_err(|e| e.to_string())?;
            for entry in entries.flatten() {
                let child = entry.path();
                let child_name = entry.file_name().to_string_lossy().to_string();
                if child.is_dir()
                    && !fs::symlink_metadata(&child).is_ok_and(|m| m.file_type().is_symlink())
                    && remove_dir_if_safe_child(manual_game_dir, &child)?
                {
                    push_unique_name(&mut removed_names, &child_name);
                }
            }
            let _ = fs::remove_dir(manual_game_dir);
        } else if let Some(name) = target_name.as_deref() {
            let cp_dir = manual_game_dir.join(name);
            if remove_dir_if_safe_child(manual_game_dir, &cp_dir)? {
                push_unique_name(&mut removed_names, name);
            }
            let _ = fs::remove_dir(manual_game_dir);
        }
    }

    let deleted_count = removed_names.len().max(mapping_removed);
    Ok((removed_names, deleted_count, latest_remaining))
}

#[tauri::command]
pub async fn save_backup_delete_slot(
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
    let delete_all = payload
        .get("deleteAll")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let backup_name = payload
        .get("backupName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let confirm_game_archive = payload
        .get("confirmGameArchive")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    if config_name.is_empty() {
        return Ok(json!({ "ok": false, "error": "configName is required" }));
    }
    if !delete_all && backup_name.is_empty() {
        return Ok(json!({ "ok": false, "error": "backupName is required" }));
    }
    let is_native_archive = !delete_all && backup_name.starts_with("native-save::");
    if is_native_archive && !confirm_game_archive {
        return Ok(json!({
            "ok": false,
            "error": "Deleting a built-in game archive requires explicit confirmation."
        }));
    }
    if is_native_archive && is_valid_native_archive_slot_id(&backup_name).is_none() {
        return Ok(json!({ "ok": false, "error": "Invalid game archive slot name." }));
    }
    if !delete_all && !is_native_archive && !is_safe_backup_segment(&backup_name) {
        return Ok(json!({ "ok": false, "error": "Invalid backup slot name." }));
    }

    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();

    let result = tokio::task::spawn_blocking(move || -> Value {
        let cache = read_status_cache(&paths);
        let cached_title = cache
            .get("games")
            .and_then(|g| g.get(&config_name))
            .and_then(|e| e.get("ludusaviTitle"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let cfg = find_config_by_name(&paths, &prefs, &config_name).unwrap_or_else(|_| json!({}));
        let title = cached_title.unwrap_or_else(|| {
            if let Some(exe) = find_ludusavi_exe(&prefs) {
                resolve_ludusavi_game_title(&exe, &cfg, true)
            } else {
                String::new()
            }
        });

        let _guard = SAVE_BACKUP_LOCK.lock().ok();
        if is_native_archive {
            let archives = find_game_native_save_archives(&title, &cfg);
            return match delete_native_game_archive_file(&archives, &backup_name) {
                Ok(_deleted_path) => {
                    let removed_names = vec![backup_name.clone()];
                    remove_slot_metadata_entries(&paths, &config_name, &removed_names, false, None);
                    let _ = app.emit(
                        "save-backup:updated",
                        json!({
                            "source": "delete",
                            "configName": config_name,
                            "backupName": backup_name,
                            "deleteAll": false,
                            "gameArchive": true,
                            "deletedCount": 1,
                        }),
                    );
                    json!({
                        "ok": true,
                        "configName": config_name,
                        "backupName": backup_name,
                        "deleteAll": false,
                        "gameArchive": true,
                        "deletedCount": 1,
                        "removedNames": removed_names,
                    })
                }
                Err(err) => json!({ "ok": false, "error": err }),
            };
        }

        let backup_root = read_ludusavi_config_summary()
            .map(|s| s.backup_path)
            .filter(|p| !p.trim().is_empty())
            .map(PathBuf::from);
        let manual_game_dir = manual_checkpoints_game_dir(&paths, &config_name);

        let target_opt = if delete_all {
            None
        } else {
            Some(backup_name.as_str())
        };
        match delete_backup_slots_in_dirs(
            backup_root.as_deref(),
            &title,
            &manual_game_dir,
            target_opt,
            delete_all,
        ) {
            Ok((removed_names, deleted_count, latest_remaining)) => {
                remove_slot_metadata_entries(
                    &paths,
                    &config_name,
                    &removed_names,
                    delete_all,
                    latest_remaining.as_deref(),
                );
                let _ = app.emit(
                    "save-backup:updated",
                    json!({
                        "source": "delete",
                        "configName": config_name,
                        "backupName": if delete_all { Value::Null } else { json!(backup_name) },
                        "deleteAll": delete_all,
                        "deletedCount": deleted_count,
                    }),
                );
                json!({
                    "ok": true,
                    "configName": config_name,
                    "backupName": if delete_all { Value::Null } else { json!(backup_name) },
                    "deleteAll": delete_all,
                    "deletedCount": deleted_count,
                    "removedNames": removed_names,
                })
            }
            Err(err) => json!({ "ok": false, "error": err }),
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(result)
}

// =========================================================================
// Portable Save Bundle Export / Import & One-Click Ludusavi Setup
// =========================================================================

const PORTABLE_SAVE_FORMAT: &str = "novium-portable-save";
const PORTABLE_SAVE_MAX_FILES: usize = 5_000;
const PORTABLE_SAVE_MAX_SINGLE_BYTES: u64 = 64 * 1024 * 1024;
const PORTABLE_SAVE_MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;
const LUDUSAVI_MAX_DOWNLOAD_BYTES: usize = 64 * 1024 * 1024;

fn is_steam_id64(s: &str) -> bool {
    let trimmed = s.trim();
    trimmed.len() == 17
        && trimmed.starts_with("7656119")
        && trimmed.bytes().all(|b| b.is_ascii_digit())
}

pub fn detect_steam_id_in_path(path: &Path) -> Option<String> {
    for comp in path.components() {
        if let Component::Normal(os) = comp {
            let s = os.to_string_lossy();
            if is_steam_id64(&s) {
                return Some(s.to_string());
            }
        }
    }
    None
}

fn parse_steam_id_from_ini_text(text: &str) -> Option<String> {
    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') || line.starts_with('[') {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let key_lc = k.trim().to_ascii_lowercase();
            if matches!(key_lc.as_str(), "account_steamid" | "steamid" | "user_steam_id") {
                let val = v.trim().trim_matches('"').trim_matches('\'');
                if is_steam_id64(val) {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

pub fn detect_local_steam_id(prefs: &Value, cfg: &Value, live_hint_dir: Option<&Path>) -> Option<String> {
    if let Some(dir) = live_hint_dir {
        if let Some(id) = detect_steam_id_in_path(dir) {
            return Some(id);
        }
    }
    if let Some(sp) = cfg.get("save_path").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        let sp_path = Path::new(sp);
        if let Some(id) = detect_steam_id_in_path(sp_path) {
            return Some(id);
        }
        if let Ok(rd) = fs::read_dir(sp_path) {
            for entry in rd.flatten() {
                let p = entry.path();
                if p.is_dir() {
                    if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                        if is_steam_id64(name) {
                            return Some(name.to_string());
                        }
                    }
                }
            }
        }
    }
    if let Some(id) = prefs.get("steamOfficialSteamId").and_then(Value::as_str) {
        if is_steam_id64(id) {
            return Some(id.trim().to_string());
        }
    }
    if let Some(appdata) = dirs::config_dir() {
        let goldberg_id = appdata
            .join("Goldberg SteamEmu Saves")
            .join("settings")
            .join("user_steam_id.txt");
        if let Ok(raw) = fs::read_to_string(&goldberg_id) {
            let trimmed = raw.trim();
            if is_steam_id64(trimmed) {
                return Some(trimmed.to_string());
            }
        }
        let gse_ini = appdata.join("GSE Saves").join("settings").join("configs.user.ini");
        if let Ok(raw) = fs::read_to_string(&gse_ini) {
            if let Some(id) = parse_steam_id_from_ini_text(&raw) {
                return Some(id);
            }
        }
    }
    if let Some(exe_str) = cfg.get("executable").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        let mut cur = Path::new(exe_str).parent();
        for _ in 0..4 {
            let Some(dir) = cur else { break };
            let candidate = dir.join("steam_settings").join("configs.user.ini");
            if let Ok(raw) = fs::read_to_string(&candidate) {
                if let Some(id) = parse_steam_id_from_ini_text(&raw) {
                    return Some(id);
                }
            }
            let alt = dir.join("steam_settings").join("settings").join("user_steam_id.txt");
            if let Ok(raw) = fs::read_to_string(&alt) {
                let trimmed = raw.trim();
                if is_steam_id64(trimmed) {
                    return Some(trimmed.to_string());
                }
            }
            cur = dir.parent();
        }
    }
    None
}

pub fn is_safe_target_save_dir(dir: &Path) -> Result<(), String> {
    let raw = dir.to_string_lossy();
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Target save folder cannot be empty.".to_string());
    }
    if trimmed.chars().any(|ch| matches!(ch, '\0' | '\r' | '\n' | '\t')) {
        return Err("Target save folder contains invalid control characters.".to_string());
    }
    if trimmed.starts_with("\\\\") || trimmed.starts_with("//") || trimmed.starts_with("/\\") || trimmed.starts_with("\\/") {
        return Err("Network/UNC paths are not allowed as save targets.".to_string());
    }
    for c in dir.components() {
        match c {
            Component::ParentDir => return Err("Parent directory traversal (..) is not allowed in target save folder.".to_string()),
            Component::Prefix(prefix) => {
                if !matches!(prefix.kind(), Prefix::Disk(_)) {
                    return Err("Only local drive paths are allowed as save targets.".to_string());
                }
            }
            _ => {}
        }
    }
    if !dir.is_absolute() {
        return Err("Target save folder must be an absolute path.".to_string());
    }
    // Reject bare drive roots like C:\ or D:\
    if dir.parent().is_none() {
        return Err("Cannot restore saves directly to a drive root.".to_string());
    }
    let norm = trimmed.replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase();
    let blocked_exact = [
        "c:\\windows",
        "c:\\program files",
        "c:\\program files (x86)",
        "c:\\users",
        "c:\\programdata",
    ];
    for blocked in blocked_exact {
        if norm == blocked || (blocked == "c:\\windows" && norm.starts_with("c:\\windows\\")) {
            return Err(format!("Protected system folder cannot be used as save target: {}", dir.display()));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let unix_norm = trimmed.trim_end_matches('/');
        let blocked_unix = [
            "",
            "/bin",
            "/sbin",
            "/usr",
            "/etc",
            "/var",
            "/lib",
            "/lib64",
            "/boot",
            "/dev",
            "/proc",
            "/sys",
            "/root",
            "/home",
            "/Users",
            "/System",
            "/Library",
            "/Applications",
            "/private",
        ];
        if blocked_unix.iter().any(|b| unix_norm.eq_ignore_ascii_case(b))
            || unix_norm.starts_with("/System/")
            || unix_norm.starts_with("/usr/")
            || unix_norm.starts_with("/etc/")
        {
            return Err(format!(
                "Protected system folder cannot be used as save target: {}",
                dir.display()
            ));
        }
    }
    Ok(())
}

pub fn remap_relative_path_steam_id(rel: &Path, from_id: Option<&str>, to_id: Option<&str>) -> (PathBuf, bool) {
    let (Some(from), Some(to)) = (from_id.map(str::trim), to_id.map(str::trim)) else {
        return (rel.to_path_buf(), false);
    };
    if from.is_empty() || to.is_empty() || from == to || !is_steam_id64(from) || !is_steam_id64(to) {
        return (rel.to_path_buf(), false);
    }
    let mut out = PathBuf::new();
    let mut changed = false;
    for comp in rel.components() {
        if let Component::Normal(os) = comp {
            if os.to_string_lossy() == from {
                out.push(to);
                changed = true;
                continue;
            }
        }
        out.push(comp.as_os_str());
    }
    (out, changed)
}

fn find_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    haystack.windows(needle.len()).any(|w| w == needle)
}

pub fn detect_account_bound_save_hint(
    files: &[PathBuf],
    source_steam_id: Option<&str>,
    game_title: &str,
) -> (bool, Option<String>) {
    let title_lc = game_title.to_ascii_lowercase();
    let known_bound_titles = [
        ("elden ring", "Elden Ring binds saves to your SteamID64 inside the .sl2 header."),
        ("dark souls iii", "Dark Souls III binds saves to your SteamID64 inside the .sl2 file."),
        ("dark souls ii", "Dark Souls II binds saves to your SteamID64."),
        ("sekiro", "Sekiro binds saves to your SteamID64 inside S0000.sl2."),
        ("armored core vi", "Armored Core VI binds saves to your SteamID64."),
        ("resident evil", "Capcom RE Engine games often sign saves with your SteamID."),
        ("monster hunter", "Monster Hunter titles commonly bind saves to your SteamID."),
        ("hogwarts legacy", "Hogwarts Legacy may require a save editor or matching account ID."),
    ];
    for (needle, reason) in known_bound_titles {
        if title_lc.contains(needle) {
            return (true, Some(reason.to_string()));
        }
    }

    for f in files.iter().take(20) {
        let fname = f.file_name().and_then(|n| n.to_str()).unwrap_or("").to_ascii_lowercase();
        if matches!(fname.as_str(), "er0000.sl2" | "ds30000.sl2" | "s0000.sl2" | "ac60000.sl2" | "data001.bin" | "data00-1.bin") {
            return (
                true,
                Some(format!("Save file '{fname}' uses a format commonly bound to a SteamID/account.")),
            );
        }
        if fname.ends_with(".save") && title_lc.contains("assassin") {
            return (
                true,
                Some("Ubisoft .save files are typically encrypted with the owner's account ID.".to_string()),
            );
        }
    }

    if let Some(sid_str) = source_steam_id.map(str::trim).filter(|s| is_steam_id64(s)) {
        let ascii_bytes = sid_str.as_bytes();
        let le_bytes = sid_str.parse::<u64>().ok().map(u64::to_le_bytes);
        let max_scan = 4 * 1024 * 1024usize;
        for f in files.iter().take(20) {
            let Ok(meta) = fs::metadata(f) else { continue };
            if !meta.is_file() || meta.len() == 0 || meta.len() > 32 * 1024 * 1024 {
                continue;
            }
            let Ok(file) = fs::File::open(f) else { continue };
            let mut buf = Vec::new();
            if file.take(max_scan as u64).read_to_end(&mut buf).is_err() {
                continue;
            }
            if find_bytes(&buf, ascii_bytes) {
                return (
                    true,
                    Some("The donor's SteamID64 appears inside the save file contents. The target PC may need matching account_steamid.txt or a save resigner.".to_string()),
                );
            }
            if let Some(ref le) = le_bytes {
                if find_bytes(&buf, le) {
                    return (
                        true,
                        Some("The donor's SteamID64 (binary u64) appears inside the save file contents. The target PC may need matching account_steamid.txt or a save resigner.".to_string()),
                    );
                }
            }
        }
    }

    (false, None)
}

fn collect_files_excluding_bak(root: &Path, out: &mut Vec<PathBuf>) {
    if !root.is_dir() || out.len() >= PORTABLE_SAVE_MAX_FILES {
        return;
    }
    let Ok(rd) = fs::read_dir(root) else { return };
    for entry in rd.flatten() {
        if out.len() >= PORTABLE_SAVE_MAX_FILES {
            break;
        }
        let p = entry.path();
        if fs::symlink_metadata(&p).is_ok_and(|m| m.file_type().is_symlink()) {
            continue;
        }
        if p.is_dir() {
            collect_files_excluding_bak(&p, out);
        } else if p.is_file() {
            let fname_lc = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_ascii_lowercase();
            if fname_lc.ends_with(".novium-pre-restore.bak") {
                continue;
            }
            out.push(p);
        }
    }
}

fn compute_common_root_dir(files: &[PathBuf]) -> Option<PathBuf> {
    let first = files.first()?;
    let mut prefix: Vec<Component<'_>> = first.parent()?.components().collect();
    for f in files.iter().skip(1) {
        let Some(par) = f.parent() else { return None };
        let comps: Vec<Component<'_>> = par.components().collect();
        let mut shared = 0usize;
        while shared < prefix.len() && shared < comps.len() && prefix[shared] == comps[shared] {
            shared += 1;
        }
        prefix.truncate(shared);
    }
    if prefix.is_empty() {
        return None;
    }
    let mut root: PathBuf = prefix.iter().map(|c| c.as_os_str()).collect();
    // If root itself is a 17-digit SteamID folder, step up one level so the SteamID component
    // stays inside relative archive paths and can be automatically remapped on import.
    if root
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(is_steam_id64)
    {
        if let Some(parent) = root.parent() {
            if parent.parent().is_some() {
                root = parent.to_path_buf();
            }
        }
    }
    Some(root)
}

fn parse_ludusavi_preview_files(stdout: &str, title: &str) -> Vec<PathBuf> {
    let Ok(parsed) = serde_json::from_str::<Value>(stdout) else {
        return Vec::new();
    };
    let Some(games) = parsed.get("games").and_then(Value::as_object) else {
        return Vec::new();
    };
    let game_obj = games
        .get(title)
        .or_else(|| {
            games
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(title))
                .map(|(_, v)| v)
        })
        .or_else(|| if games.len() == 1 { games.values().next() } else { None });
    let Some(files_map) = game_obj.and_then(|g| g.get("files")).and_then(Value::as_object) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for raw_path in files_map.keys() {
        if out.len() >= PORTABLE_SAVE_MAX_FILES {
            break;
        }
        let p = PathBuf::from(raw_path.replace('/', "\\"));
        if p.is_file() && !fs::symlink_metadata(&p).is_ok_and(|m| m.file_type().is_symlink()) {
            out.push(p);
        }
    }
    out
}

fn parse_ludusavi_mapping_files(title: &str) -> Vec<PathBuf> {
    let Some(summary) = read_ludusavi_config_summary() else {
        return Vec::new();
    };
    if summary.backup_path.is_empty() || title.is_empty() {
        return Vec::new();
    }
    let map_path = PathBuf::from(&summary.backup_path).join(title).join("mapping.yaml");
    let Ok(raw) = fs::read_to_string(&map_path) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for line in raw.lines() {
        if out.len() >= PORTABLE_SAVE_MAX_FILES {
            break;
        }
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix('"') {
            if let Some(end_q) = rest.find("\":") {
                let p = PathBuf::from(rest[..end_q].replace('/', "\\"));
                if p.is_file() && !fs::symlink_metadata(&p).is_ok_and(|m| m.file_type().is_symlink()) {
                    out.push(p);
                }
            }
        }
    }
    out
}

pub fn resolve_game_live_save_dirs(
    exe: Option<&Path>,
    title: &str,
    cfg: &Value,
    custom_dir: Option<&Path>,
) -> (Option<PathBuf>, Vec<PathBuf>) {
    if let Some(dir) = custom_dir {
        if dir.is_dir() {
            let mut files = Vec::new();
            collect_files_excluding_bak(dir, &mut files);
            return (Some(dir.to_path_buf()), files);
        }
    }

    if let (Some(ludusavi), false) = (exe, title.trim().is_empty()) {
        if let Ok(stdout) = run_ludusavi_raw_with_timeout(
            ludusavi,
            &["--no-manifest-update", "backup", "--preview", "--api", title],
            Duration::from_secs(30),
        ) {
            let files = parse_ludusavi_preview_files(&stdout, title);
            if !files.is_empty() {
                let root = compute_common_root_dir(&files);
                return (root, files);
            }
        }
    }

    let mapped = parse_ludusavi_mapping_files(title);
    if !mapped.is_empty() {
        let root = compute_common_root_dir(&mapped);
        return (root, mapped);
    }

    if let Some(sp) = cfg.get("save_path").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(sp);
        if p.is_dir() {
            let mut files = Vec::new();
            collect_files_excluding_bak(&p, &mut files);
            if !files.is_empty() {
                let root = compute_common_root_dir(&files).unwrap_or(p);
                return (Some(root), files);
            }
            return (Some(p), Vec::new());
        }
    }

    (None, Vec::new())
}

fn copy_bounded_stream<R: Read, W: Write>(
    reader: R,
    writer: &mut W,
    max_single: u64,
    total_written: &mut u64,
    max_total: u64,
) -> Result<u64, String> {
    let mut limited = reader.take(max_single.saturating_add(1));
    let mut buf = [0u8; 64 * 1024];
    let mut file_bytes = 0u64;
    loop {
        let n = limited.read(&mut buf).map_err(|e| format!("Read failed: {e}"))?;
        if n == 0 {
            break;
        }
        file_bytes = file_bytes.saturating_add(n as u64);
        if file_bytes > max_single {
            return Err("Archive entry exceeds 64 MB per-file safety limit.".to_string());
        }
        *total_written = total_written.saturating_add(n as u64);
        if *total_written > max_total {
            return Err("Archive exceeds 512 MB total safety limit.".to_string());
        }
        writer.write_all(&buf[..n]).map_err(|e| format!("Write failed: {e}"))?;
    }
    Ok(file_bytes)
}

pub fn create_pre_import_safety_zip(target_dir: &Path, out_zip: &Path) -> Result<usize, String> {
    if !target_dir.is_dir() {
        return Ok(0);
    }
    let mut files = Vec::new();
    collect_files_excluding_bak(target_dir, &mut files);
    if files.is_empty() {
        return Ok(0);
    }
    if let Some(parent) = out_zip.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let f = fs::File::create(out_zip).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(f);
    let opts = FileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut count = 0usize;
    let mut total_bytes = 0u64;
    for path in files.into_iter().take(PORTABLE_SAVE_MAX_FILES) {
        let Ok(rel) = path.strip_prefix(target_dir) else { continue };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if rel_str.is_empty() {
            continue;
        }
        let Ok(src) = fs::File::open(&path) else { continue };
        zip.start_file(&rel_str, opts).map_err(|e| e.to_string())?;
        let mut sink = Vec::new();
        copy_bounded_stream(src, &mut sink, PORTABLE_SAVE_MAX_SINGLE_BYTES, &mut total_bytes, PORTABLE_SAVE_MAX_TOTAL_BYTES)?;
        zip.write_all(&sink).map_err(|e| e.to_string())?;
        count += 1;
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(count)
}

pub fn export_portable_save_zip_to_path(
    root_dir: &Path,
    files: &[PathBuf],
    out_zip: &Path,
    game_name: &str,
    ludusavi_title: &str,
    app_id: &str,
    platform: &str,
    source_steam_id: Option<&str>,
) -> Result<Value, String> {
    if files.is_empty() {
        return Err("No save files found to export.".to_string());
    }
    if files.len() > PORTABLE_SAVE_MAX_FILES {
        return Err(format!("Save folder exceeds {PORTABLE_SAVE_MAX_FILES} file safety limit."));
    }
    if let Some(parent) = out_zip.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let (account_bound_hint, account_bound_reason) =
        detect_account_bound_save_hint(files, source_steam_id, if ludusavi_title.is_empty() { game_name } else { ludusavi_title });

    let file = fs::File::create(out_zip).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(file);
    let opts = FileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut rel_files: Vec<String> = Vec::new();
    let mut total_bytes = 0u64;
    for path in files {
        if fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
            continue;
        }
        let Ok(rel) = path.strip_prefix(root_dir) else {
            continue;
        };
        if rel.components().any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_))) {
            continue;
        }
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if rel_str.is_empty() {
            continue;
        }
        let src = fs::File::open(path).map_err(|e| format!("Failed opening {}: {e}", path.display()))?;
        let zip_entry_name = format!("files/{rel_str}");
        zip.start_file(&zip_entry_name, opts).map_err(|e| e.to_string())?;
        let mut buf = Vec::new();
        copy_bounded_stream(src, &mut buf, PORTABLE_SAVE_MAX_SINGLE_BYTES, &mut total_bytes, PORTABLE_SAVE_MAX_TOTAL_BYTES)?;
        zip.write_all(&buf).map_err(|e| e.to_string())?;
        rel_files.push(rel_str);
    }
    if rel_files.is_empty() {
        return Err("No valid save files could be added to the archive.".to_string());
    }

    let root_folder_name = root_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let manifest = json!({
        "version": 1,
        "format": PORTABLE_SAVE_FORMAT,
        "gameName": game_name,
        "ludusaviTitle": ludusavi_title,
        "appId": app_id,
        "platform": platform,
        "createdAt": chrono::Utc::now().to_rfc3339(),
        "sourceSteamId": source_steam_id.unwrap_or(""),
        "rootFolderName": root_folder_name,
        "fileCount": rel_files.len(),
        "totalBytes": total_bytes,
        "accountBoundHint": account_bound_hint,
        "accountBoundReason": account_bound_reason,
        "relativeFiles": rel_files,
    });
    zip.start_file("manifest.json", opts).map_err(|e| e.to_string())?;
    let manifest_bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    zip.write_all(&manifest_bytes).map_err(|e| e.to_string())?;
    zip.finish().map_err(|e| e.to_string())?;
    Ok(manifest)
}

#[derive(Debug, Clone)]
struct InspectedPortableSave {
    manifest: Option<Value>,
    entries: Vec<(String, PathBuf)>, // (zip entry name, clean relative path inside target dir)
    total_bytes: u64,
    detected_steam_id: Option<String>,
}

fn sanitize_zip_rel_path(raw: &Path) -> Option<PathBuf> {
    if raw.as_os_str().is_empty() {
        return None;
    }
    let mut clean = PathBuf::new();
    for c in raw.components() {
        match c {
            Component::Normal(s) => clean.push(s),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        None
    } else {
        Some(clean)
    }
}

fn inspect_portable_save_zip(archive_path: &Path) -> Result<InspectedPortableSave, String> {
    let f = fs::File::open(archive_path).map_err(|e| format!("Failed opening archive: {e}"))?;
    let mut archive = ZipArchive::new(f).map_err(|e| format!("Invalid zip archive: {e}"))?;
    if archive.len() > PORTABLE_SAVE_MAX_FILES + 4 {
        return Err(format!("Archive has too many entries (max {PORTABLE_SAVE_MAX_FILES})."));
    }

    let mut manifest: Option<Value> = None;
    if let Ok(mf) = archive.by_name("manifest.json") {
        let mut buf = Vec::new();
        let mut total = 0u64;
        if copy_bounded_stream(mf, &mut buf, 2 * 1024 * 1024, &mut total, 2 * 1024 * 1024).is_ok() {
            if let Ok(v) = serde_json::from_slice::<Value>(&buf) {
                if v.get("format").and_then(Value::as_str) == Some(PORTABLE_SAVE_FORMAT) {
                    manifest = Some(v);
                }
            }
        }
    }

    let has_manifest_files_prefix = manifest.is_some();
    let mut raw_entries: Vec<(String, PathBuf, u64)> = Vec::new();
    let mut total_bytes = 0u64;
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|e| format!("Zip read error: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let zip_name = entry
            .name()
            .map_err(|e| format!("Invalid archive entry name: {e}"))?
            .to_string();
        if has_manifest_files_prefix && zip_name == "manifest.json" {
            continue;
        }
        let Some(enclosed) = entry.enclosed_name() else {
            return Err(format!("Unsafe path inside archive: {zip_name}"));
        };
        let Some(clean_enclosed) = sanitize_zip_rel_path(&enclosed) else {
            return Err(format!("Unsafe path inside archive: {zip_name}"));
        };
        let rel = if has_manifest_files_prefix {
            let Ok(stripped) = clean_enclosed.strip_prefix("files") else {
                continue;
            };
            let Some(clean_rel) = sanitize_zip_rel_path(stripped) else {
                continue;
            };
            clean_rel
        } else {
            clean_enclosed
        };
        let size = entry.size();
        if size > PORTABLE_SAVE_MAX_SINGLE_BYTES {
            return Err("Archive entry exceeds 64 MB per-file safety limit.".to_string());
        }
        total_bytes = total_bytes.saturating_add(size);
        if total_bytes > PORTABLE_SAVE_MAX_TOTAL_BYTES {
            return Err("Archive exceeds 512 MB total safety limit.".to_string());
        }
        raw_entries.push((zip_name, rel, size));
    }

    if raw_entries.is_empty() {
        return Err("Archive contains no save files.".to_string());
    }
    if raw_entries.len() > PORTABLE_SAVE_MAX_FILES {
        return Err(format!("Archive exceeds {PORTABLE_SAVE_MAX_FILES} file safety limit."));
    }

    // For plain raw zip archives without manifest.json, strip a single shared wrapper folder
    // UNLESS that wrapper folder is a 17-digit SteamID64 (keep SteamID so remapping works!).
    let mut entries: Vec<(String, PathBuf)> = if !has_manifest_files_prefix {
        let top_dirs: BTreeSet<String> = raw_entries
            .iter()
            .filter_map(|(_, rel, _)| {
                let mut comps = rel.components();
                let first = comps.next()?;
                if comps.next().is_some() {
                    Some(first.as_os_str().to_string_lossy().to_string())
                } else {
                    None
                }
            })
            .collect();
        let all_have_wrapper = raw_entries.iter().all(|(_, rel, _)| rel.components().count() > 1);
        if all_have_wrapper && top_dirs.len() == 1 {
            let sole = top_dirs.iter().next().unwrap();
            if is_steam_id64(sole) {
                raw_entries.into_iter().map(|(zn, rel, _)| (zn, rel)).collect()
            } else {
                raw_entries
                    .into_iter()
                    .filter_map(|(zn, rel, _)| {
                        let stripped = rel.strip_prefix(sole).ok()?.to_path_buf();
                        sanitize_zip_rel_path(&stripped).map(|clean| (zn, clean))
                    })
                    .collect()
            }
        } else {
            raw_entries.into_iter().map(|(zn, rel, _)| (zn, rel)).collect()
        }
    } else {
        raw_entries.into_iter().map(|(zn, rel, _)| (zn, rel)).collect()
    };

    entries.sort_by(|a, b| a.1.cmp(&b.1));

    let detected_steam_id = manifest
        .as_ref()
        .and_then(|m| m.get("sourceSteamId").and_then(Value::as_str))
        .filter(|s| is_steam_id64(s))
        .map(str::to_string)
        .or_else(|| {
            entries
                .iter()
                .find_map(|(_, rel)| detect_steam_id_in_path(rel))
        });

    Ok(InspectedPortableSave {
        manifest,
        entries,
        total_bytes,
        detected_steam_id,
    })
}

pub fn extract_portable_save_zip_to_dir(
    archive_path: &Path,
    target_dir: &Path,
    remap_from_steam_id: Option<&str>,
    remap_to_steam_id: Option<&str>,
) -> Result<(usize, bool), String> {
    is_safe_target_save_dir(target_dir)?;
    let inspected = inspect_portable_save_zip(archive_path)?;
    fs::create_dir_all(target_dir).map_err(|e| format!("Failed creating target save dir: {e}"))?;

    let f = fs::File::open(archive_path).map_err(|e| format!("Failed opening archive: {e}"))?;
    let mut archive = ZipArchive::new(f).map_err(|e| format!("Invalid zip archive: {e}"))?;

    let mut extracted = 0usize;
    let mut remapped_any = false;
    let mut total_written = 0u64;

    for (zip_name, rel) in inspected.entries {
        let (final_rel, was_remapped) =
            remap_relative_path_steam_id(&rel, remap_from_steam_id, remap_to_steam_id);
        let Some(clean_rel) = sanitize_zip_rel_path(&final_rel) else {
            return Err(format!("Invalid destination path after remapping: {}", final_rel.display()));
        };
        let dst = target_dir.join(&clean_rel);
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Failed creating folder: {e}"))?;
        }
        let entry = archive.by_name(&zip_name).map_err(|e| format!("Zip read error: {e}"))?;
        let mut out_file = fs::File::create(&dst).map_err(|e| format!("Failed writing {}: {e}", dst.display()))?;
        copy_bounded_stream(
            entry,
            &mut out_file,
            PORTABLE_SAVE_MAX_SINGLE_BYTES,
            &mut total_written,
            PORTABLE_SAVE_MAX_TOTAL_BYTES,
        )?;
        extracted += 1;
        if was_remapped {
            remapped_any = true;
        }
    }
    Ok((extracted, remapped_any))
}

#[tauri::command]
pub async fn save_bundle_export(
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
        return Ok(json!({ "ok": false, "error": "configName is required" }));
    }
    let source_dir_override = payload
        .get("sourceDir")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);

    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let cfg_name_lookup = config_name.clone();

    let discovered = tokio::task::spawn_blocking(move || -> Result<(Value, String, PathBuf, Vec<PathBuf>, Option<String>), String> {
        let cfg = find_config_by_name(&paths, &prefs, &cfg_name_lookup)
            .map_err(|e| format!("Config not found: {e}"))?;
        let exe = find_ludusavi_exe(&prefs);
        let title = exe
            .as_deref()
            .map(|e| resolve_ludusavi_game_title(e, &cfg, false))
            .unwrap_or_else(|| cfg_name_lookup.clone());
        let (root_opt, files) =
            resolve_game_live_save_dirs(exe.as_deref(), &title, &cfg, source_dir_override.as_deref());
        let (Some(root_dir), false) = (root_opt, files.is_empty()) else {
            return Err("__NEEDS_MANUAL_FOLDER__".to_string());
        };
        let source_steam_id = files
            .iter()
            .find_map(|f| detect_steam_id_in_path(f))
            .or_else(|| detect_local_steam_id(&prefs, &cfg, Some(&root_dir)));
        Ok((cfg, title, root_dir, files, source_steam_id))
    })
    .await
    .map_err(|e| e.to_string())?;

    let (cfg, title, root_dir, files, source_steam_id) = match discovered {
        Ok(tuple) => tuple,
        Err(msg) if msg == "__NEEDS_MANUAL_FOLDER__" => {
            return Ok(json!({
                "ok": false,
                "needsManualFolder": true,
                "error": "Could not locate live save files automatically. Choose the game's save folder to export.",
            }));
        }
        Err(err) => return Ok(json!({ "ok": false, "error": err })),
    };

    let slug = safe_checkpoint_slug(&config_name).replace(' ', "-").to_ascii_lowercase();
    let date_tag = chrono::Local::now().format("%Y-%m-%d_%H-%M");
    let default_name = format!("{slug}-save-{date_tag}.novium-save.zip");
    let default_dir = dirs::document_dir().unwrap_or_else(|| PathBuf::from("."));

    let target_opt = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("Export Portable Save Bundle")
            .set_directory(default_dir)
            .set_file_name(default_name)
            .add_filter("Novium Portable Save", &["zip"])
            .save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(out_zip) = target_opt else {
        return Ok(json!({ "ok": false, "canceled": true }));
    };

    let app_id = cfg
        .get("appid")
        .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))
        .unwrap_or_default();
    let platform = cfg.get("platform").and_then(Value::as_str).unwrap_or("steam").to_string();
    let out_zip_for_task = out_zip.clone();
    let cfg_name_for_task = config_name.clone();
    let logs_dir = state.paths.logs_dir.clone();

    let manifest_res = tokio::task::spawn_blocking(move || {
        export_portable_save_zip_to_path(
            &root_dir,
            &files,
            &out_zip_for_task,
            &cfg_name_for_task,
            &title,
            &app_id,
            &platform,
            source_steam_id.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?;

    match manifest_res {
        Ok(manifest) => {
            crate::commands::system_data::append_app_log(
                &logs_dir,
                "INFO",
                &format!(
                    "Exported portable save bundle for \"{config_name}\" ({} files) -> {}",
                    manifest["fileCount"].as_u64().unwrap_or(0),
                    out_zip.display()
                ),
            );
            Ok(json!({
                "ok": true,
                "filePath": out_zip.to_string_lossy().to_string(),
                "fileCount": manifest["fileCount"],
                "totalBytes": manifest["totalBytes"],
                "sourceSteamId": manifest["sourceSteamId"],
                "accountBoundHint": manifest["accountBoundHint"],
                "accountBoundReason": manifest["accountBoundReason"],
            }))
        }
        Err(err) => Ok(json!({ "ok": false, "error": err })),
    }
}

#[tauri::command]
pub async fn save_bundle_import_inspect(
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
        return Ok(json!({ "ok": false, "error": "configName is required" }));
    }

    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title("Import Portable Save Bundle")
            .add_filter("Portable Save Archive", &["zip"])
            .pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(archive_path) = picked else {
        return Ok(json!({ "ok": false, "canceled": true }));
    };

    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let cfg_name_lookup = config_name.clone();
    let archive_for_task = archive_path.clone();

    let inspected_res = tokio::task::spawn_blocking(move || -> Result<Value, String> {
        let inspected = inspect_portable_save_zip(&archive_for_task)?;
        let cfg = find_config_by_name(&paths, &prefs, &cfg_name_lookup)
            .map_err(|e| format!("Config not found: {e}"))?;
        let exe = find_ludusavi_exe(&prefs);
        let title = exe
            .as_deref()
            .map(|e| resolve_ludusavi_game_title(e, &cfg, true))
            .unwrap_or_else(|| cfg_name_lookup.clone());
        let (target_dir_opt, _) = resolve_game_live_save_dirs(exe.as_deref(), &title, &cfg, None);
        let target_steam_id = detect_local_steam_id(&prefs, &cfg, target_dir_opt.as_deref());

        let target_app_id = cfg
            .get("appid")
            .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))
            .unwrap_or_default();
        let bundle_app_id = inspected
            .manifest
            .as_ref()
            .and_then(|m| m.get("appId").and_then(Value::as_str))
            .unwrap_or("")
            .to_string();
        let bundle_game_name = inspected
            .manifest
            .as_ref()
            .and_then(|m| m.get("gameName").and_then(Value::as_str))
            .unwrap_or("")
            .to_string();
        let app_id_mismatch = !bundle_app_id.is_empty()
            && !target_app_id.is_empty()
            && !bundle_app_id.eq_ignore_ascii_case(&target_app_id);

        let account_bound_warning = inspected
            .manifest
            .as_ref()
            .and_then(|m| {
                if m.get("accountBoundHint").and_then(Value::as_bool) == Some(true) {
                    m.get("accountBoundReason").and_then(Value::as_str).map(str::to_string)
                } else {
                    None
                }
            })
            .or_else(|| {
                if inspected.detected_steam_id.is_some()
                    && target_steam_id.is_some()
                    && inspected.detected_steam_id != target_steam_id
                {
                    Some("This save contains a different SteamID folder. Remapping is enabled automatically; if the game rejects the save, try matching account_steamid.txt (Goldberg/GSE) or a save resigner.".to_string())
                } else {
                    None
                }
            });

        let sample_files: Vec<String> = inspected
            .entries
            .iter()
            .take(8)
            .map(|(_, rel)| rel.to_string_lossy().replace('\\', "/"))
            .collect();

        Ok(json!({
            "hasManifest": inspected.manifest.is_some(),
            "gameName": if bundle_game_name.is_empty() { cfg_name_lookup.clone() } else { bundle_game_name },
            "appId": bundle_app_id,
            "targetAppId": target_app_id,
            "appIdMismatch": app_id_mismatch,
            "fileCount": inspected.entries.len(),
            "totalBytes": inspected.total_bytes,
            "sampleFiles": sample_files,
            "targetDir": target_dir_opt.map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
            "remapSteamIdFrom": inspected.detected_steam_id.unwrap_or_default(),
            "remapSteamIdTo": target_steam_id.unwrap_or_default(),
            "accountBoundWarning": account_bound_warning,
        }))
    })
    .await
    .map_err(|e| e.to_string())?;

    let mut summary = match inspected_res {
        Ok(v) => v,
        Err(err) => return Ok(json!({ "ok": false, "error": err })),
    };

    let mut raw = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut raw);
    let token = raw.iter().map(|b| format!("{b:02x}")).collect::<String>();
    if let Ok(mut guard) = state.pending_save_import_tokens.lock() {
        if guard.len() >= 8 {
            guard.clear();
        }
        guard.insert(token.clone(), archive_path.clone());
    }
    if let Some(obj) = summary.as_object_mut() {
        obj.insert("ok".to_string(), json!(true));
        obj.insert("token".to_string(), json!(token));
        obj.insert("filePath".to_string(), json!(archive_path.to_string_lossy().to_string()));
    }
    Ok(summary)
}

#[tauri::command]
pub async fn save_bundle_import_apply(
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
    let token = payload
        .get("token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let target_dir_override = payload
        .get("targetDirOverride")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    let remap_steam_id = payload
        .get("remapSteamId")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let create_safety_backup = payload
        .get("createSafetyBackup")
        .and_then(Value::as_bool)
        .unwrap_or(true);

    if config_name.is_empty() {
        return Ok(json!({ "ok": false, "error": "configName is required" }));
    }
    let archive_path = state
        .pending_save_import_tokens
        .lock()
        .ok()
        .and_then(|mut m| m.remove(&token))
        .ok_or_else(|| "Invalid or expired save import token. Please pick the save bundle again.".to_string())?;

    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let cfg_name_task = config_name.clone();

    let result = tokio::task::spawn_blocking(move || -> Value {
        let Ok(cfg) = find_config_by_name(&paths, &prefs, &cfg_name_task) else {
            return json!({ "ok": false, "error": format!("Config not found: {cfg_name_task}") });
        };
        let exe = find_ludusavi_exe(&prefs);
        let title = exe
            .as_deref()
            .map(|e| resolve_ludusavi_game_title(e, &cfg, true))
            .unwrap_or_else(|| cfg_name_task.clone());
        let (auto_dir, _) = resolve_game_live_save_dirs(exe.as_deref(), &title, &cfg, None);
        let Some(target_dir) = target_dir_override.or(auto_dir) else {
            return json!({
                "ok": false,
                "error": "No destination save folder detected. Click Change Folder to pick where to extract the save.",
            });
        };
        if let Err(err) = is_safe_target_save_dir(&target_dir) {
            return json!({ "ok": false, "error": err });
        }

        let _guard = match SAVE_BACKUP_LOCK.lock() {
            Ok(g) => g,
            Err(_) => return json!({ "ok": false, "error": "Backup lock poisoned." }),
        };

        let mut safety_zip_path: Option<String> = None;
        if create_safety_backup && target_dir.is_dir() {
            let slug = safe_checkpoint_slug(&cfg_name_task).replace(' ', "-").to_ascii_lowercase();
            let ts = chrono::Local::now().format("%Y%m%d-%H%M%S");
            let safety_path = paths
                .write_user_data_dir
                .join("pre-import-backups")
                .join(format!("{slug}-{ts}.zip"));
            match create_pre_import_safety_zip(&target_dir, &safety_path) {
                Ok(n) if n > 0 => {
                    safety_zip_path = Some(safety_path.to_string_lossy().to_string());
                }
                Ok(_) => {}
                Err(err) => {
                    crate::commands::system_data::append_app_log(
                        &paths.logs_dir,
                        "WARN",
                        &format!("Pre-import safety zip skipped for \"{cfg_name_task}\": {err}"),
                    );
                }
            }
            if let Some(ref ludusavi_exe) = exe {
                let retention = save_backup_retention(&prefs);
                let _ = execute_single_game_backup_inner(
                    ludusavi_exe,
                    &paths,
                    &cfg,
                    false,
                    retention,
                    "manual",
                    Some("Pre-import safety backup"),
                    false,
                );
            }
        }

        let inspected = match inspect_portable_save_zip(&archive_path) {
            Ok(v) => v,
            Err(err) => return json!({ "ok": false, "error": err }),
        };
        let target_steam_id = detect_local_steam_id(&prefs, &cfg, Some(&target_dir));
        let (from_id, to_id) = if remap_steam_id {
            (inspected.detected_steam_id.as_deref(), target_steam_id.as_deref())
        } else {
            (None, None)
        };

        match extract_portable_save_zip_to_dir(&archive_path, &target_dir, from_id, to_id) {
            Ok((restored_files, remapped)) => {
                crate::commands::system_data::append_app_log(
                    &paths.logs_dir,
                    "INFO",
                    &format!(
                        "Imported portable save for \"{cfg_name_task}\" ({restored_files} files) -> {} (remapped={remapped})",
                        target_dir.display()
                    ),
                );
                json!({
                    "ok": true,
                    "restoredFiles": restored_files,
                    "targetDir": target_dir.to_string_lossy().to_string(),
                    "remappedSteamId": remapped,
                    "safetyBackupPath": safety_zip_path,
                })
            }
            Err(err) => json!({ "ok": false, "error": err }),
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    if result["ok"].as_bool() == Some(true) {
        let _ = app.emit(
            "save-backup:updated",
            json!({ "source": "portable-import", "configName": config_name }),
        );
    }
    Ok(result)
}

fn ensure_default_ludusavi_config() -> Result<(), String> {
    let Some(cfg_dir) = ludusavi_config_dir() else {
        return Ok(());
    };
    let cfg_path = cfg_dir.join("config.yaml");
    if cfg_path.is_file() {
        return Ok(());
    }
    fs::create_dir_all(&cfg_dir).map_err(|e| e.to_string())?;
    let backup_dir = dirs::document_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Novium Save Backups");
    let _ = fs::create_dir_all(&backup_dir);
    let norm = backup_dir.to_string_lossy().replace('\\', "/");
    let yaml = format!(
        "---\nmanifest:\n  enable: true\nroots: []\nbackup:\n  path: \"{norm}\"\n  ignoredGames: []\n  filter:\n    excludeStoreScreenshots: false\n    cloud:\n      exclude: false\nrestore:\n  path: \"{norm}\"\ncustomGames: []\n"
    );
    fs::write(&cfg_path, yaml).map_err(|e| e.to_string())?;
    Ok(())
}

fn is_allowed_github_download_url(raw: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    matches!(
        parsed.host_str().map(|h| h.to_ascii_lowercase()).as_deref(),
        Some("github.com")
            | Some("objects.githubusercontent.com")
            | Some("release-assets.githubusercontent.com")
    )
}

#[tauri::command]
pub async fn save_backup_install_ludusavi(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs_now = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    if let Some(existing) = find_ludusavi_exe(&prefs_now) {
        let _ = ensure_default_ludusavi_config();
        let path_str = existing.to_string_lossy().to_string();
        let ver = run_ludusavi_raw_with_timeout(&existing, &["--version"], Duration::from_secs(10))
            .unwrap_or_default()
            .trim()
            .to_string();
        let _ = app.emit("save-backup:updated", json!({ "source": "ludusavi-ready", "path": path_str }));
        return Ok(json!({
            "ok": true,
            "alreadyInstalled": true,
            "installed": true,
            "path": path_str,
            "version": ver,
        }));
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent("Novium")
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {e}"))?;

    let release: Value = client
        .get("https://api.github.com/repos/mtkennerly/ludusavi/releases/latest")
        .send()
        .await
        .map_err(|e| format!("Failed checking latest Ludusavi release: {e}"))?
        .error_for_status()
        .map_err(|e| format!("GitHub API error: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Invalid GitHub release payload: {e}"))?;

    let download_url = release
        .get("assets")
        .and_then(Value::as_array)
        .and_then(|assets| {
            assets.iter().find_map(|asset| {
                let name = asset.get("name").and_then(Value::as_str)?.to_ascii_lowercase();
                if name.contains("win64") && name.ends_with(".zip") && !name.contains("arm") {
                    asset.get("browser_download_url").and_then(Value::as_str).map(str::to_string)
                } else {
                    None
                }
            })
        })
        .ok_or_else(|| "Could not find a Windows 64-bit Ludusavi zip asset.".to_string())?;

    if !is_allowed_github_download_url(&download_url) {
        return Err("Refused download URL outside GitHub release hosts.".to_string());
    }

    let resp = client
        .get(&download_url)
        .send()
        .await
        .map_err(|e| format!("Failed downloading Ludusavi: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Ludusavi download failed: {e}"))?;

    if resp.content_length().is_some_and(|len| len > LUDUSAVI_MAX_DOWNLOAD_BYTES as u64) {
        return Err("Ludusavi archive exceeded 64 MB safety limit.".to_string());
    }
    let zip_bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading Ludusavi download: {e}"))?;
    if zip_bytes.len() > LUDUSAVI_MAX_DOWNLOAD_BYTES {
        return Err("Ludusavi archive exceeded 64 MB safety limit.".to_string());
    }

    let dest_dir = dirs::data_local_dir()
        .ok_or_else(|| "LocalAppData directory unavailable.".to_string())?
        .join("Programs")
        .join("ludusavi");
    let dest_exe = dest_dir.join("ludusavi.exe");
    let dest_exe_task = dest_exe.clone();
    let dest_dir_task = dest_dir.clone();

    let version = tokio::task::spawn_blocking(move || -> Result<String, String> {
        fs::create_dir_all(&dest_dir_task).map_err(|e| e.to_string())?;
        let cursor = std::io::Cursor::new(zip_bytes);
        let mut archive = ZipArchive::new(cursor).map_err(|e| format!("Invalid Ludusavi zip: {e}"))?;
        let mut found = false;
        for i in 0..archive.len() {
            let entry = archive.by_index(i).map_err(|e| e.to_string())?;
            let is_ludusavi_exe = entry
                .enclosed_name()
                .and_then(|p| p.file_name().map(|n| n.to_string_lossy().eq_ignore_ascii_case("ludusavi.exe")))
                .unwrap_or(false);
            if is_ludusavi_exe && !entry.is_dir() {
                let mut total = 0u64;
                let mut tmp_file = fs::File::create(&dest_exe_task).map_err(|e| e.to_string())?;
                copy_bounded_stream(
                    entry,
                    &mut tmp_file,
                    PORTABLE_SAVE_MAX_SINGLE_BYTES,
                    &mut total,
                    PORTABLE_SAVE_MAX_SINGLE_BYTES,
                )?;
                found = true;
                break;
            }
        }
        if !found {
            return Err("ludusavi.exe not found inside downloaded release archive.".to_string());
        }
        let ver_out = run_ludusavi_raw_with_timeout(&dest_exe_task, &["--version"], Duration::from_secs(15))
            .map_err(|e| format!("Installed ludusavi.exe failed verification: {e}"))?;
        ensure_default_ludusavi_config()?;
        Ok(ver_out.trim().to_string())
    })
    .await
    .map_err(|e| e.to_string())??;

    let path_str = dest_exe.to_string_lossy().to_string();
    if let Ok(_wlock) = state.prefs_write_lock.lock() {
        if let Ok(mut prefs_guard) = state.prefs.lock() {
            let _ = crate::commands::prefs::apply_preferences_update(
                &mut prefs_guard,
                json!({
                    "ludusaviPath": path_str,
                    "autoSaveBackupOnExit": true,
                }),
                &state.paths.preferences_write_path,
            );
        }
    }
    let _ = app.emit("save-backup:updated", json!({ "source": "ludusavi-installed", "path": path_str }));

    Ok(json!({
        "ok": true,
        "alreadyInstalled": false,
        "installed": true,
        "path": path_str,
        "version": version,
    }))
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

    #[test]
    fn detects_ludusavi_cloud_failure_after_equal_length_log_rotation() {
        let dir = tempfile::tempdir().expect("tempdir");
        let log_path = dir.path().join("ludusavi_rCURRENT.log");
        let old_log = "[2026-12-18T17:44:38.100Z] ERROR [ludusavi::cloud] Rclone failed: old";
        fs::write(&log_path, old_log).expect("write old log");
        let snap = snapshot_ludusavi_log(Some(&log_path));

        // Rotate to a new log with identical byte length
        let new_log = "[2026-12-18T17:44:50.200Z] ERROR [ludusavi::cloud] Rclone failed: new";
        assert_eq!(old_log.len(), new_log.len());
        fs::write(&log_path, new_log).expect("write rotated log");

        let err = detect_ludusavi_cloud_failure(&json!({}), Some(&log_path), &snap);
        assert!(err.is_some(), "must detect rotated log error even when lengths match");
    }

    #[test]
    fn resets_only_achievements_earned_after_cutoff_with_backup() {
        let dir = tempfile::tempdir().expect("tempdir");
        let ach_path = dir.path().join("achievements.json");
        let initial = json!({
            "ACH_OLD": { "earned": true, "earned_time": 1700000100 },
            "ACH_NEW": { "earned": true, "earned_time": 1700005000 },
            "ACH_LOCKED": { "earned": false, "earned_time": 0 }
        });
        fs::write(&ach_path, serde_json::to_string_pretty(&initial).unwrap()).unwrap();

        let (reset_keys, bak_path) =
            reset_achievements_json_after_ts(&ach_path, 1700001000).expect("reset ok");
        assert_eq!(reset_keys, vec!["ACH_NEW".to_string()]);
        assert!(bak_path.expect("backup created").is_file());

        let updated: Value = serde_json::from_str(&fs::read_to_string(&ach_path).unwrap()).unwrap();
        assert_eq!(updated["ACH_OLD"]["earned"], true);
        assert_eq!(updated["ACH_OLD"]["earned_time"], 1700000100);
        assert_eq!(updated["ACH_NEW"]["earned"], false);
        assert_eq!(updated["ACH_NEW"]["earned_time"], 0);
        assert_eq!(updated["ACH_LOCKED"]["earned"], false);
    }

    #[test]
    fn rolls_forward_earned_achievements_from_pre_reset_backup() {
        let dir = tempfile::tempdir().expect("tempdir");
        let ach_path = dir.path().join("achievements.json");
        let initial = json!({
            "ACH_OLD": { "earned": true, "earned_time": 1700000100 },
            "ACH_MID": { "earned": true, "earned_time": 1700002000 },
            "ACH_NEW": { "earned": true, "earned_time": 1700005000 }
        });
        fs::write(&ach_path, serde_json::to_string_pretty(&initial).unwrap()).unwrap();

        let (reset_keys, bak_path) =
            reset_achievements_json_after_ts(&ach_path, 1700001000).expect("reset ok");
        assert_eq!(reset_keys.len(), 2);
        assert!(bak_path.expect("backup created").is_file());

        // Roll forward to a cutoff between ACH_MID and ACH_NEW
        let restored = restore_earned_from_pre_reset_bak(&ach_path, 1700003000);
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].0, "ACH_MID");
        assert_eq!(restored[0].1, 1700002000);

        let after: Value = serde_json::from_str(&fs::read_to_string(&ach_path).unwrap()).unwrap();
        assert_eq!(after["ACH_OLD"]["earned"], true);
        assert_eq!(after["ACH_MID"]["earned"], true);
        assert_eq!(after["ACH_NEW"]["earned"], false);
    }

    #[test]
    fn validates_safe_backup_segment_and_blocks_traversal() {
        assert!(is_safe_backup_segment("backup-20261218T112822Z"));
        assert!(is_safe_backup_segment("full"));
        assert!(!is_safe_backup_segment(""));
        assert!(!is_safe_backup_segment("."));
        assert!(!is_safe_backup_segment(".."));
        assert!(!is_safe_backup_segment("../evil"));
        assert!(!is_safe_backup_segment(r"foo\bar"));
        assert!(!is_safe_backup_segment("C:evil"));
        assert!(!is_safe_backup_segment("native-save::2Hourly/slot.sav"));
    }

    #[test]
    fn removes_single_and_all_entries_from_ludusavi_mapping_yaml() {
        let sample = concat!(
            "---\n",
            "name: Test Game\n",
            "drives:\n",
            "  drive-C: \"C:\"\n",
            "backups:\n",
            "  - name: backup-20261218T010000Z\n",
            "    when: \"2026-12-18T01:00:00Z\"\n",
            "    os: windows\n",
            "    files:\n",
            "      \"C:/save1.sav\":\n",
            "        hash: aaa\n",
            "        size: 10\n",
            "    registry:\n",
            "      hash: ~\n",
            "    children: []\n",
            "  - name: backup-20261219T020000Z\n",
            "    when: \"2026-12-19T02:00:00Z\"\n",
            "    os: windows\n",
            "    files:\n",
            "      \"C:/save2.sav\":\n",
            "        hash: bbb\n",
            "        size: 20\n",
            "    registry:\n",
            "      hash: ~\n",
            "    children: []\n",
        );

        let (one_left, removed, remaining, latest) = remove_ludusavi_mapping_backups(
            sample,
            &["backup-20261218T010000Z".to_string()],
            false,
        );
        assert_eq!(removed, 1);
        assert_eq!(remaining, 1);
        assert_eq!(latest.as_deref(), Some("backup-20261219T020000Z"));
        assert!(!one_left.contains("backup-20261218T010000Z"));
        assert!(one_left.contains("backup-20261219T020000Z"));
        assert!(one_left.contains("drives:"));
        assert!(one_left.contains("children: []"));

        let (all_gone, removed_all, remaining_all, latest_all) =
            remove_ludusavi_mapping_backups(sample, &[], true);
        assert_eq!(removed_all, 2);
        assert_eq!(remaining_all, 0);
        assert_eq!(latest_all, None);
        assert!(all_gone.contains("backups: []"));
        assert!(!all_gone.contains("backup-20261218T010000Z"));
        assert!(!all_gone.contains("backup-20261219T020000Z"));
    }

    #[test]
    fn deletes_single_slot_and_all_slots_safely_in_tempdir() {
        let dir = tempfile::tempdir().expect("tempdir");
        let backup_root = dir.path().join("ludusavi-backup");
        let game_dir = backup_root.join("Test Game");
        let slot1 = game_dir.join("backup-1");
        let slot2 = game_dir.join("backup-2");
        fs::create_dir_all(&slot1).unwrap();
        fs::create_dir_all(&slot2).unwrap();
        fs::write(slot1.join("a.sav"), b"1").unwrap();
        fs::write(slot2.join("b.sav"), b"2").unwrap();
        fs::write(
            game_dir.join("mapping.yaml"),
            "---\nname: Test Game\nbackups:\n  - name: backup-1\n    when: \"2026-12-18T01:00:00Z\"\n    os: windows\n    files: {}\n  - name: backup-2\n    when: \"2026-12-19T02:00:00Z\"\n    os: windows\n    files: {}\n",
        )
        .unwrap();

        let manual_dir = dir.path().join("manual-checkpoints").join("Test Game");
        fs::create_dir_all(manual_dir.join("backup-1")).unwrap();
        fs::create_dir_all(manual_dir.join("backup-3")).unwrap();

        assert!(delete_backup_slots_in_dirs(
            Some(&backup_root),
            "Test Game",
            &manual_dir,
            Some("native-save::2Hourly/old.sav"),
            false
        )
        .is_err());
        assert!(delete_backup_slots_in_dirs(
            Some(&backup_root),
            "Test Game",
            &manual_dir,
            Some("../evil"),
            false
        )
        .is_err());

        let (removed, count, latest) = delete_backup_slots_in_dirs(
            Some(&backup_root),
            "Test Game",
            &manual_dir,
            Some("backup-1"),
            false,
        )
        .expect("single delete ok");
        assert_eq!(removed, vec!["backup-1".to_string()]);
        assert_eq!(count, 1);
        assert_eq!(latest.as_deref(), Some("backup-2"));
        assert!(!slot1.exists());
        assert!(!manual_dir.join("backup-1").exists());
        assert!(slot2.exists());
        assert!(manual_dir.join("backup-3").exists());

        let (removed_all, count_all, latest_all) = delete_backup_slots_in_dirs(
            Some(&backup_root),
            "Test Game",
            &manual_dir,
            None,
            true,
        )
        .expect("delete all ok");
        assert_eq!(count_all, 2);
        assert!(removed_all.contains(&"backup-2".to_string()));
        assert!(removed_all.contains(&"backup-3".to_string()));
        assert_eq!(latest_all, None);
        assert!(!game_dir.exists());
        assert!(!manual_dir.exists());
    }

    #[test]
    fn deletes_native_game_archive_only_with_strict_validation() {
        let dir = tempfile::tempdir().expect("tempdir");
        let active = dir.path().join("PBZ_Save.sav");
        let hourly_dir = dir.path().join("2Hourly");
        let daily_dir = dir.path().join("3Daily");
        fs::create_dir_all(&hourly_dir).unwrap();
        fs::create_dir_all(&daily_dir).unwrap();
        let target_archive = hourly_dir.join("PBZ_Save_1.sav");
        let keep_archive = daily_dir.join("PBZ_Save_2.sav");
        fs::write(&active, vec![1u8; 2048]).unwrap();
        fs::write(&target_archive, vec![2u8; 2048]).unwrap();
        fs::write(&keep_archive, vec![3u8; 2048]).unwrap();

        let archives = vec![
            (
                "native-save::2Hourly/PBZ_Save_1.sav".to_string(),
                target_archive.clone(),
                active.clone(),
                "2026-12-20T10:00:00Z".to_string(),
                2048,
            ),
            (
                "native-save::3Daily/PBZ_Save_2.sav".to_string(),
                keep_archive.clone(),
                active.clone(),
                "2026-12-19T10:00:00Z".to_string(),
                2048,
            ),
        ];

        assert!(is_valid_native_archive_slot_id("native-save::2Hourly/../PBZ_Save.sav").is_none());
        assert!(is_valid_native_archive_slot_id("native-save::1Realtime/PBZ_Save.sav").is_none());
        assert!(is_valid_native_archive_slot_id("native-save::2Hourly/a/b.sav").is_none());
        assert!(delete_native_game_archive_file(&archives, "native-save::2Hourly/missing.sav").is_err());

        let deleted = delete_native_game_archive_file(
            &archives,
            "native-save::2Hourly/PBZ_Save_1.sav",
        )
        .expect("should delete valid archive file");
        assert_eq!(deleted, target_archive);
        assert!(!target_archive.exists());
        assert!(keep_archive.exists());
        assert!(active.exists());
    }

    #[test]
    fn test_detect_and_remap_steam_id_in_path() {
        let p = Path::new(r"E:\Games\SaveGames\Steam\76561198000000001\slot1.sav");
        assert_eq!(detect_steam_id_in_path(p).as_deref(), Some("76561198000000001"));
        assert_eq!(detect_steam_id_in_path(Path::new(r"C:\Games\NoId\save.dat")), None);

        let (remapped, changed) = remap_relative_path_steam_id(
            Path::new("76561198000000001/1RealTime/save.sav"),
            Some("76561198000000001"),
            Some("76561199999999999"),
        );
        assert!(changed);
        assert_eq!(
            remapped.to_string_lossy().replace('\\', "/"),
            "76561199999999999/1RealTime/save.sav"
        );

        let (same, changed_same) = remap_relative_path_steam_id(
            Path::new("76561198000000001/save.sav"),
            Some("76561198000000001"),
            Some("76561198000000001"),
        );
        assert!(!changed_same);
        assert_eq!(same.to_string_lossy().replace('\\', "/"), "76561198000000001/save.sav");
    }

    #[test]
    fn test_detect_account_bound_steam_id_ascii_and_le64() {
        let dir = tempfile::tempdir().unwrap();
        let sid = "76561198123456789";
        let sid_u64: u64 = sid.parse().unwrap();

        let ascii_file = dir.path().join("ascii.sav");
        fs::write(&ascii_file, format!("HDR-{sid}-END")).unwrap();
        let (bound_a, reason_a) = detect_account_bound_save_hint(&[ascii_file], Some(sid), "Generic Game");
        assert!(bound_a);
        assert!(reason_a.is_some());

        let bin_file = dir.path().join("bin.sav");
        let mut payload = vec![0xAAu8; 32];
        payload.extend_from_slice(&sid_u64.to_le_bytes());
        payload.extend_from_slice(&[0xBBu8; 16]);
        fs::write(&bin_file, payload).unwrap();
        let (bound_b, reason_b) = detect_account_bound_save_hint(&[bin_file], Some(sid), "Generic Game");
        assert!(bound_b);
        assert!(reason_b.is_some());

        let clean_file = dir.path().join("clean.sav");
        fs::write(&clean_file, b"just harmless save bytes").unwrap();
        let (bound_c, _) = detect_account_bound_save_hint(&[clean_file], Some(sid), "Indie Game");
        assert!(!bound_c);
    }

    #[test]
    fn test_portable_save_bundle_roundtrip_and_safety_backup() {
        let dir = tempfile::tempdir().unwrap();
        let donor_root = dir.path().join("donor");
        let donor_save = donor_root.join("76561198000000001").join("slot0.sav");
        fs::create_dir_all(donor_save.parent().unwrap()).unwrap();
        fs::write(&donor_save, b"DONOR_SAVE_DATA").unwrap();

        let bundle_zip = dir.path().join("test.novium-save.zip");
        let manifest = export_portable_save_zip_to_path(
            &donor_root,
            &[donor_save],
            &bundle_zip,
            "Test Game",
            "Test Game",
            "123456",
            "steam",
            Some("76561198000000001"),
        )
        .expect("export should succeed");
        assert_eq!(manifest["fileCount"], 1);
        assert_eq!(manifest["sourceSteamId"], "76561198000000001");

        let target_root = dir.path().join("target");
        let existing_target = target_root.join("76561199999999999").join("slot0.sav");
        fs::create_dir_all(existing_target.parent().unwrap()).unwrap();
        fs::write(&existing_target, b"OLD_TARGET_SAVE").unwrap();

        let safety_zip = dir.path().join("safety.zip");
        let saved_count = create_pre_import_safety_zip(&target_root, &safety_zip).unwrap();
        assert_eq!(saved_count, 1);
        assert!(safety_zip.is_file());

        let (extracted, remapped) = extract_portable_save_zip_to_dir(
            &bundle_zip,
            &target_root,
            Some("76561198000000001"),
            Some("76561199999999999"),
        )
        .expect("import should succeed");
        assert_eq!(extracted, 1);
        assert!(remapped);
        assert_eq!(fs::read(&existing_target).unwrap(), b"DONOR_SAVE_DATA");
        assert!(!target_root.join("76561198000000001").exists());

        // Traversal zip must be rejected cleanly
        let evil_zip = dir.path().join("evil.zip");
        {
            let f = fs::File::create(&evil_zip).unwrap();
            let mut z = ZipWriter::new(f);
            z.start_file("../escape.txt", FileOptions::default()).unwrap();
            z.write_all(b"evil").unwrap();
            z.finish().unwrap();
        }
        assert!(extract_portable_save_zip_to_dir(&evil_zip, &target_root, None, None).is_err());
    }

    #[test]
    fn test_is_safe_target_save_dir_rejects_system_roots_and_traversal() {
        assert!(is_safe_target_save_dir(Path::new("")).is_err());
        assert!(is_safe_target_save_dir(Path::new(r"C:\")).is_err());
        assert!(is_safe_target_save_dir(Path::new(r"C:\Windows")).is_err());
        assert!(is_safe_target_save_dir(Path::new(r"C:\Windows\System32")).is_err());
        assert!(is_safe_target_save_dir(Path::new(r"C:\Program Files")).is_err());
        assert!(is_safe_target_save_dir(Path::new(r"C:\Games\Foo\..\Bar")).is_err());
        assert!(is_safe_target_save_dir(Path::new(r"\\server\share\saves")).is_err());
        assert!(is_safe_target_save_dir(Path::new(r"relative\path")).is_err());
        #[cfg(windows)]
        assert!(is_safe_target_save_dir(Path::new(r"C:\Users\Alice\AppData\Roaming\MyGame")).is_ok());
        #[cfg(not(windows))]
        {
            assert!(is_safe_target_save_dir(Path::new("/")).is_err());
            assert!(is_safe_target_save_dir(Path::new("/etc")).is_err());
            assert!(is_safe_target_save_dir(Path::new("/System/Library")).is_err());
            assert!(is_safe_target_save_dir(Path::new("/home/alice/.local/share/MyGame")).is_ok());
        }
    }

    #[test]
    fn test_parse_ludusavi_mapping_backups_extracts_title_and_entries() {
        let yaml = r#"---
name: Phantom Blade Zero
drives:
  drive-C: "C:"
backups:
  - name: backup-20261221T055334Z
    when: "2026-12-21T05:53:34.552945400Z"
    os: windows
    files:
      "C:/Users/Test/AppData/Local/PBZ/save.sav":
        hash: abcdef
        size: 1234
  - name: backup-20261222T100000Z
    when: "2026-12-22T10:00:00Z"
    os: windows
    registry:
      hash: 9999
"#;
        let (title, backups) = parse_ludusavi_mapping_backups(yaml);
        assert_eq!(title.as_deref(), Some("Phantom Blade Zero"));
        assert_eq!(backups.len(), 2);
        assert_eq!(backups[0]["name"], "backup-20261221T055334Z");
        assert_eq!(backups[0]["when"], "2026-12-21T05:53:34.552945400Z");
        assert_eq!(backups[0]["os"], "windows");
        assert_eq!(backups[1]["name"], "backup-20261222T100000Z");
        assert_eq!(backups[1]["when"], "2026-12-22T10:00:00Z");
    }

    #[test]
    fn test_match_disk_backup_entry_normalizes_platform_suffix_and_symbols() {
        let mut disk = serde_json::Map::new();
        disk.insert(
            "Watch Dogs".to_string(),
            json!({ "backups": [{ "name": "b1", "when": "2026-12-01T00:00:00Z", "os": "windows" }] }),
        );
        disk.insert(
            "Wuchang: Fallen Feathers".to_string(),
            json!({ "backups": [{ "name": "b2", "when": "2026-12-02T00:00:00Z", "os": "windows" }] }),
        );

        let cfg_wd = json!({ "displayName": "Watch_Dogs™ (Steam)", "name": "wd" });
        let matched_wd = match_disk_backup_entry(&disk, None, &cfg_wd).expect("should match Watch Dogs");
        assert_eq!(matched_wd.0, "Watch Dogs");
        assert_eq!(matched_wd.1.len(), 1);

        let cfg_wc = json!({ "displayName": "WUCHANG Fallen Feathers", "name": "wc" });
        let matched_wc =
            match_disk_backup_entry(&disk, None, &cfg_wc).expect("should match Wuchang");
        assert_eq!(matched_wc.0, "Wuchang: Fallen Feathers");
        assert_eq!(matched_wc.1.len(), 1);
    }

    #[test]
    fn test_upsert_ludusavi_custom_game_yaml_matches_escaped_titles() {
        let first = upsert_ludusavi_custom_game_yaml(
            "customGames: []\n",
            r#"Game\Name"#,
            Path::new(r"C:\Saves\Slot1"),
        );
        let second = upsert_ludusavi_custom_game_yaml(
            &first,
            r#"Game\Name"#,
            Path::new(r"C:\Saves\Slot2"),
        );
        assert_eq!(second.matches(r#"- name: "Game\\Name""#).count(), 1);
        assert!(second.contains(r#""C:/Saves/Slot1""#));
        assert!(second.contains(r#""C:/Saves/Slot2""#));
    }
}
