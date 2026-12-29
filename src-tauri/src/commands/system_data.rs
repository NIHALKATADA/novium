use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

use rand::RngCore;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};
use zip::write::SimpleFileOptions as FileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::app_state::AppState;
use crate::commands::configs::load_configs_from;
use crate::commands::media::read_playtime_last_played;
use crate::commands::prefs::load_or_init_prefs;

#[cfg(target_os = "windows")]
const RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const RUN_REG_VALUE: &str = "Achievements";
#[cfg(target_os = "windows")]
const GAME_WATCHER_REG_VALUE: &str = "NoviumGameWatcher";

#[cfg(target_os = "macos")]
fn macos_launch_agent_path(label: &str) -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join("Library").join("LaunchAgents").join(format!("{label}.plist")))
}

#[cfg(target_os = "macos")]
fn write_macos_launch_agent(label: &str, args: &[String]) -> Result<(), String> {
    let path = macos_launch_agent_path(label)
        .ok_or_else(|| "Could not resolve ~/Library/LaunchAgents".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut args_xml = String::new();
    for a in args {
        let escaped = a
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        args_xml.push_str(&format!("        <string>{escaped}</string>\n"));
    }
    let plist = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
<plist version=\"1.0\">\n\
<dict>\n\
    <key>Label</key>\n\
    <string>{label}</string>\n\
    <key>ProgramArguments</key>\n\
    <array>\n\
{args_xml}\
    </array>\n\
    <key>RunAtLoad</key>\n\
    <true/>\n\
</dict>\n\
</plist>\n"
    );
    fs::write(&path, plist).map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
fn linux_autostart_path(name: &str) -> Option<PathBuf> {
    dirs::config_dir().map(|c| c.join("autostart").join(format!("{name}.desktop")))
}

#[cfg(target_os = "linux")]
fn write_linux_autostart(name: &str, display_name: &str, exec_line: &str) -> Result<(), String> {
    let path = linux_autostart_path(name)
        .ok_or_else(|| "Could not resolve ~/.config/autostart".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let desktop = format!(
        "[Desktop Entry]\n\
Type=Application\n\
Version=1.0\n\
Name={display_name}\n\
Exec={exec_line}\n\
Terminal=false\n\
X-GNOME-Autostart-enabled=true\n"
    );
    fs::write(&path, desktop).map_err(|e| e.to_string())
}

fn starts_with_ascii_ci(s: &str, at: usize, needle: &str) -> bool {
    let bytes = s.as_bytes();
    let end = at + needle.len();
    end <= bytes.len() && s[at..end].eq_ignore_ascii_case(needle)
}

fn is_log_value_delimiter(b: u8) -> bool {
    matches!(
        b,
        b'&' | b' ' | b'\t' | b'\r' | b'\n' | b',' | b';' | b'"' | b'\'' | b'}' | b']' | b')'
    )
}

/// Redacts credentials and tokens that may appear in URLs, JSON payloads,
/// headers, or error messages before they are written to `app.log`.
pub fn redact_log_secrets(msg: &str) -> String {
    const KEYS: &[&str] = &[
        "authorization",
        "set-cookie",
        "access_token",
        "refresh_token",
        "steamloginsecure",
        "xststoken",
        "webapikey",
        "steamapikey",
        "api_key",
        "apikey",
        "password",
        "cookie",
        "token",
        "code",
        "key",
        "y",
    ];
    let bytes = msg.as_bytes();
    let mut out = String::with_capacity(msg.len());
    let mut i = 0usize;
    while i < bytes.len() {
        // Redact "Bearer <token>" / "Basic <token>" credentials.
        if starts_with_ascii_ci(msg, i, "bearer ") || starts_with_ascii_ci(msg, i, "basic ") {
            let prefix_len = 7;
            out.push_str(&msg[i..i + prefix_len]);
            let mut j = i + prefix_len;
            while j < bytes.len() && bytes[j] == b' ' {
                out.push(' ');
                j += 1;
            }
            let start = j;
            while j < bytes.len() && !is_log_value_delimiter(bytes[j]) {
                j += 1;
            }
            if j > start {
                out.push_str("<redacted>");
            }
            i = j;
            continue;
        }

        if i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_' || bytes[i - 1] == b'-') {
            let mut matched: Option<(&str, usize)> = None;
            for key in KEYS {
                if !starts_with_ascii_ci(msg, i, key) {
                    continue;
                }
                let key_end = i + key.len();
                if key_end < bytes.len()
                    && (bytes[key_end].is_ascii_alphanumeric()
                        || bytes[key_end] == b'_'
                        || bytes[key_end] == b'-')
                {
                    continue;
                }
                if *key == "y" && (i == 0 || !matches!(bytes[i - 1], b'?' | b'&')) {
                    continue;
                }
                let mut j = key_end;
                while j < bytes.len() && matches!(bytes[j], b' ' | b'"' | b'\'') {
                    j += 1;
                }
                if j < bytes.len() && matches!(bytes[j], b'=' | b':') {
                    matched = Some((key, j));
                    break;
                }
            }
            if let Some((key, sep_idx)) = matched {
                out.push_str(&msg[i..=sep_idx]);
                let mut j = sep_idx + 1;
                while j < bytes.len() && bytes[j] == b' ' {
                    out.push(' ');
                    j += 1;
                }
                let quote = if j < bytes.len() && matches!(bytes[j], b'"' | b'\'') {
                    let q = bytes[j];
                    out.push(q as char);
                    j += 1;
                    Some(q)
                } else {
                    None
                };
                let redact_to_eol = matches!(
                    key.to_ascii_lowercase().as_str(),
                    "authorization" | "cookie" | "set-cookie"
                );
                let start = j;
                while j < bytes.len() {
                    let b = bytes[j];
                    if redact_to_eol {
                        if b == b'\r' || b == b'\n' {
                            break;
                        }
                    } else if let Some(q) = quote {
                        if b == q || b == b'\r' || b == b'\n' {
                            break;
                        }
                    } else if is_log_value_delimiter(b) {
                        break;
                    }
                    j += 1;
                }
                if j > start {
                    out.push_str("<redacted>");
                }
                i = j;
                continue;
            }
        }

        let ch = msg[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn truncate_log_tail_utf8(raw: &str, max_tail_bytes: usize) -> &str {
    let mut keep_from = raw.len().saturating_sub(max_tail_bytes);
    while keep_from < raw.len() && !raw.is_char_boundary(keep_from) {
        keep_from += 1;
    }
    let aligned = raw[keep_from..]
        .find('\n')
        .map(|idx| keep_from + idx + 1)
        .unwrap_or(keep_from);
    &raw[aligned..]
}

pub fn append_app_log(logs_dir: &Path, level: &str, msg: &str) {
    let _ = fs::create_dir_all(logs_dir);
    let path = logs_dir.join("app.log");
    if let Ok(meta) = fs::metadata(&path) {
        if meta.len() > 4 * 1024 * 1024 {
            if let Ok(raw) = fs::read_to_string(&path) {
                let _ = fs::write(&path, truncate_log_tail_utf8(&raw, 1024 * 1024));
            }
        }
    }
    let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    let clean_level = level.trim().to_ascii_uppercase();
    let clean_level = if clean_level.is_empty() { "INFO" } else { clean_level.as_str() };
    let clean_msg: String = msg
        .chars()
        .map(|c| if c == '\r' || c == '\n' { ' ' } else { c })
        .collect();
    let clean_msg = redact_log_secrets(&clean_msg);
    let line = format!("[{ts}] [{clean_level}] {clean_msg}\n");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = f.write_all(line.as_bytes());
    }
}

#[tauri::command]
pub fn log_ui_event(
    level: Option<String>,
    label: Option<String>,
    details: Option<Value>,
    state: State<'_, AppState>,
) -> Value {
    let lvl = level.as_deref().unwrap_or("info");
    let tag = label.as_deref().unwrap_or("ui").trim();
    let detail_text = match details.as_ref() {
        Some(Value::Object(map)) => {
            let msg = map
                .get("message")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let stack = map
                .get("stack")
                .and_then(Value::as_str)
                .and_then(|s| s.lines().nth(1))
                .map(str::trim)
                .unwrap_or("");
            if !msg.is_empty() && !stack.is_empty() {
                format!("{msg} ({stack})")
            } else if !msg.is_empty() {
                msg.to_string()
            } else {
                Value::Object(map.clone()).to_string()
            }
        }
        Some(Value::String(s)) => s.clone(),
        Some(other) if !other.is_null() => other.to_string(),
        _ => String::new(),
    };
    let line = if detail_text.is_empty() {
        format!("[UI] {tag}")
    } else {
        format!("[UI] {tag}: {detail_text}")
    };
    append_app_log(&state.paths.logs_dir, lvl, &line);
    json!({ "ok": true })
}

#[tauri::command]
pub fn startup_get_start_with_windows() -> bool {
    #[cfg(target_os = "windows")]
    {
        return crate::commands::win32_reg::read_reg_sz(
            crate::commands::win32_reg::RegRoot::CurrentUser,
            RUN_SUBKEY,
            RUN_REG_VALUE,
        )
        .is_some();
    }
    #[cfg(target_os = "macos")]
    {
        return macos_launch_agent_path("com.novium.desktop")
            .is_some_and(|p| p.is_file());
    }
    #[cfg(target_os = "linux")]
    {
        return linux_autostart_path("novium").is_some_and(|p| p.is_file());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    false
}

#[tauri::command]
pub fn startup_set_start_with_windows(enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use crate::commands::win32_reg::{delete_reg_value, write_reg_sz, RegRoot};
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let cmd_val = format!("\"{}\"", exe.to_string_lossy());
            write_reg_sz(RegRoot::CurrentUser, RUN_SUBKEY, RUN_REG_VALUE, &cmd_val)?;
        } else {
            delete_reg_value(RegRoot::CurrentUser, RUN_SUBKEY, RUN_REG_VALUE);
        }
        Ok(true)
    }
    #[cfg(target_os = "macos")]
    {
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            write_macos_launch_agent("com.novium.desktop", &[exe.to_string_lossy().into_owned()])?;
        } else if let Some(path) = macos_launch_agent_path("com.novium.desktop") {
            let _ = fs::remove_file(path);
        }
        Ok(true)
    }
    #[cfg(target_os = "linux")]
    {
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let exec_line = format!("\"{}\"", exe.to_string_lossy());
            write_linux_autostart("novium", "Novium", &exec_line)?;
        } else if let Some(path) = linux_autostart_path("novium") {
            let _ = fs::remove_file(path);
        }
        Ok(true)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = enabled;
        Ok(false)
    }
}

#[tauri::command]
pub fn startup_get_launch_on_game_start() -> bool {
    #[cfg(target_os = "windows")]
    {
        return crate::commands::win32_reg::read_reg_sz(
            crate::commands::win32_reg::RegRoot::CurrentUser,
            RUN_SUBKEY,
            GAME_WATCHER_REG_VALUE,
        )
        .is_some();
    }
    #[cfg(target_os = "macos")]
    {
        return macos_launch_agent_path("com.novium.gamewatcher")
            .is_some_and(|p| p.is_file());
    }
    #[cfg(target_os = "linux")]
    {
        return linux_autostart_path("novium-game-watcher").is_some_and(|p| p.is_file());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    false
}

/// Synchronizes the headless `--game-watcher` daemon and its OS login autostart entry.
pub fn sync_game_watcher_daemon(
    enabled: bool,
    paths: &crate::paths::AppPaths,
) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use crate::commands::win32_reg::{delete_reg_value, read_reg_sz, write_reg_sz, RegRoot};
        let pid_path = paths.write_user_data_dir.join("game-watcher.pid");
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let live_appdata = paths.write_user_data_dir == paths.read_user_data_dir;
            let cmd_val = if live_appdata {
                format!("\"{}\" --game-watcher --live-appdata", exe.to_string_lossy())
            } else {
                format!("\"{}\" --game-watcher", exe.to_string_lossy())
            };
            if read_reg_sz(RegRoot::CurrentUser, RUN_SUBKEY, GAME_WATCHER_REG_VALUE).as_deref()
                != Some(cmd_val.as_str())
            {
                write_reg_sz(RegRoot::CurrentUser, RUN_SUBKEY, GAME_WATCHER_REG_VALUE, &cmd_val)?;
            }
            if !crate::watchers::is_game_watcher_running() {
                let mut cmd = Command::new(&exe);
                cmd.arg("--game-watcher");
                if live_appdata {
                    cmd.arg("--live-appdata");
                }
                {
                    use std::os::windows::process::CommandExt;
                    cmd.creation_flags(0x0800_0000);
                }
                let _ = cmd.spawn();
            }
        } else {
            delete_reg_value(RegRoot::CurrentUser, RUN_SUBKEY, GAME_WATCHER_REG_VALUE);
            if let Ok(raw) = fs::read_to_string(&pid_path) {
                if let Ok(pid) = raw.trim().parse::<u32>() {
                    crate::watchers::terminate_pid_if_alive(pid);
                }
            }
            let _ = fs::remove_file(&pid_path);
        }
        Ok(true)
    }
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        let pid_path = paths.write_user_data_dir.join("game-watcher.pid");
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let live_appdata = paths.write_user_data_dir == paths.read_user_data_dir;
            let mut args = vec![exe.to_string_lossy().into_owned(), "--game-watcher".to_string()];
            if live_appdata {
                args.push("--live-appdata".to_string());
            }
            #[cfg(target_os = "macos")]
            write_macos_launch_agent("com.novium.gamewatcher", &args)?;
            #[cfg(target_os = "linux")]
            {
                let exec_line = args
                    .iter()
                    .enumerate()
                    .map(|(i, a)| if i == 0 { format!("\"{a}\"") } else { a.clone() })
                    .collect::<Vec<_>>()
                    .join(" ");
                write_linux_autostart("novium-game-watcher", "Novium Game Watcher", &exec_line)?;
            }
        } else {
            #[cfg(target_os = "macos")]
            if let Some(path) = macos_launch_agent_path("com.novium.gamewatcher") {
                let _ = fs::remove_file(path);
            }
            #[cfg(target_os = "linux")]
            if let Some(path) = linux_autostart_path("novium-game-watcher") {
                let _ = fs::remove_file(path);
            }
            if let Ok(raw) = fs::read_to_string(&pid_path) {
                if let Ok(pid) = raw.trim().parse::<u32>() {
                    crate::watchers::terminate_pid_if_alive(pid);
                }
            }
            let _ = fs::remove_file(&pid_path);
        }
        Ok(true)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = (enabled, paths);
        Ok(false)
    }
}

#[tauri::command]
pub fn startup_set_launch_on_game_start(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let ok = sync_game_watcher_daemon(enabled, &state.paths)?;
    if ok {
        let _ = crate::commands::prefs::preferences_update(
            json!({ "launchOnGameStart": enabled }),
            state,
        );
    }
    Ok(ok)
}

#[tauri::command]
pub async fn settings_changelogs_list(
    _payload: Option<Value>,
    _state: State<'_, AppState>,
) -> Result<Value, String> {
    Ok(json!({ "ok": true, "releases": [] }))
}

fn collect_log_files(state: &AppState) -> Vec<(String, PathBuf)> {
    let _ = fs::create_dir_all(&state.paths.logs_dir);
    let primary_log = state.paths.logs_dir.join("app.log");
    if !primary_log.exists() {
        append_app_log(&state.paths.logs_dir, "INFO", "Novium diagnostic log initialized.");
    }
    let mut out = Vec::new();
    let mut dirs = vec![state.paths.logs_dir.clone()];
    let legacy_logs = state.paths.read_user_data_dir.join("logs");
    if legacy_logs != state.paths.logs_dir {
        dirs.push(legacy_logs);
    }
    for dir in dirs {
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file()
                    && p.extension()
                        .and_then(|e| e.to_str())
                        .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "log" | "txt"))
                {
                    let label = p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("app.log")
                        .to_string();
                    if !out.iter().any(|(id, _)| id == &label) {
                        out.push((label, p));
                    }
                }
            }
        }
    }
    out
}

#[tauri::command]
pub fn settings_logs_list_sources(state: State<'_, AppState>) -> Value {
    let sources: Vec<Value> = collect_log_files(&state)
        .into_iter()
        .map(|(id, path)| {
            let exists = path.exists();
            json!({
                "id": id,
                "label": id,
                "path": path.to_string_lossy().to_string(),
                "exists": exists,
            })
        })
        .collect();
    json!({ "ok": true, "sources": sources })
}

#[tauri::command]
pub fn settings_logs_subscribe(
    source_id: Option<String>,
    max_lines: Option<usize>,
    state: State<'_, AppState>,
) -> Value {
    let files = collect_log_files(&state);
    let target = source_id
        .as_deref()
        .and_then(|id| files.iter().find(|(fid, _)| fid == id))
        .or_else(|| files.first());
    let Some((id, path)) = target else {
        return json!({ "ok": true, "sourceId": "", "exists": false, "lines": [] });
    };
    let exists = path.exists();
    let raw = fs::read_to_string(path).unwrap_or_default();
    let limit = max_lines.unwrap_or(1000).min(5000);
    let mut lines: Vec<&str> = raw.lines().collect();
    if lines.len() > limit {
        lines = lines.split_off(lines.len() - limit);
    }
    json!({
        "ok": true,
        "sourceId": id,
        "exists": exists,
        "lines": lines,
    })
}

#[tauri::command]
pub fn settings_logs_unsubscribe() -> Value {
    json!({ "ok": true })
}

#[tauri::command]
pub fn settings_logs_open_folder(state: State<'_, AppState>) -> Value {
    let _ = fs::create_dir_all(&state.paths.logs_dir);
    let target = state.paths.logs_dir.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("explorer.exe").arg(&target).spawn();
    }
    json!({ "ok": true, "path": target })
}

fn add_dir_to_zip_rec(zip: &mut ZipWriter<File>, base_dir: &Path, cur_dir: &Path, rel_prefix: &str) {
    let Ok(entries) = fs::read_dir(cur_dir) else {
        return;
    };
    let opts = FileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            add_dir_to_zip_rec(zip, base_dir, &p, rel_prefix);
            continue;
        }
        if !p.is_file() {
            continue;
        }
        let Ok(rel) = p.strip_prefix(base_dir) else {
            continue;
        };
        let zip_name = format!("{}/{}", rel_prefix, rel.to_string_lossy().replace('\\', "/"));
        if zip.start_file(&zip_name, opts).is_ok() {
            if let Ok(mut f) = File::open(&p) {
                let mut buf = Vec::new();
                if f.read_to_end(&mut buf).is_ok() {
                    let _ = zip.write_all(&buf);
                }
            }
        }
    }
}

fn add_dir_to_zip(zip: &mut ZipWriter<File>, base_dir: &Path, rel_prefix: &str) {
    if base_dir.is_dir() {
        add_dir_to_zip_rec(zip, base_dir, base_dir, rel_prefix);
    }
}

#[tauri::command]
pub async fn profile_backup_export(state: State<'_, AppState>) -> Result<Value, String> {
    let ts = chrono::Local::now().format("%Y-%m-%d_%H-%M");
    let default_name = format!("novium-profile-{ts}.achbackup");
    let default_dir = dirs::document_dir().unwrap_or_else(|| PathBuf::from("."));

    let target_opt = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("Export Novium Profile Backup")
            .set_directory(default_dir)
            .set_file_name(default_name)
            .add_filter("Novium Profile Backup", &["achbackup", "zip"])
            .save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(target) = target_opt else {
        return Ok(json!({ "ok": false, "canceled": true }));
    };

    let paths = state.paths.clone();
    let target_for_zip = target.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let file = File::create(&target_for_zip).map_err(|e| e.to_string())?;
        let mut zip = ZipWriter::new(file);
        let opts = FileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        let prefs_src = if paths.preferences_write_path.is_file() {
            &paths.preferences_write_path
        } else {
            &paths.preferences_read_path
        };
        if prefs_src.is_file() {
            if let Ok(bytes) = fs::read(prefs_src) {
                let _ = zip.start_file("preferences.json", opts);
                let _ = zip.write_all(&bytes);
            }
        }
        let col_src = if paths.write_collections_path.is_file() {
            &paths.write_collections_path
        } else {
            &paths.collections_path
        };
        if col_src.is_file() {
            if let Ok(bytes) = fs::read(col_src) {
                let _ = zip.start_file("collections.json", opts);
                let _ = zip.write_all(&bytes);
            }
        }

        add_dir_to_zip(&mut zip, &paths.write_configs_dir, "configs");
        add_dir_to_zip(&mut zip, &paths.write_ach_cache_dir, "ach_cache");
        add_dir_to_zip(&mut zip, &paths.write_themes_dir, "Themes");
        add_dir_to_zip(&mut zip, &paths.write_images_dir, "images");
        add_dir_to_zip(&mut zip, &paths.write_schema_dir, "schema");

        zip.finish().map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(json!({ "ok": true, "filePath": target.to_string_lossy().to_string() }))
}

#[tauri::command]
pub async fn profile_backup_choose_restore(state: State<'_, AppState>) -> Result<Value, String> {
    let picked = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("Restore Novium Profile Backup")
            .add_filter("Novium Profile Backup", &["achbackup", "zip"])
            .pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(archive_path) = picked else {
        return Ok(json!({ "ok": false, "canceled": true }));
    };

    let f = File::open(&archive_path).map_err(|e| e.to_string())?;
    let archive = ZipArchive::new(f).map_err(|e| format!("Invalid backup archive: {e}"))?;
    let file_count = archive.len();

    let mut raw = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut raw);
    let token = raw.iter().map(|b| format!("{b:02x}")).collect::<String>();
    if let Ok(mut guard) = state.pending_restore_tokens.lock() {
        if guard.len() >= 8 {
            guard.clear();
        }
        guard.insert(token.clone(), archive_path.clone());
    }

    Ok(json!({
        "ok": true,
        "canceled": false,
        "token": token,
        "filePath": archive_path.to_string_lossy().to_string(),
        "summary": { "files": file_count },
    }))
}

#[tauri::command]
pub async fn profile_backup_restore(
    token: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let archive_path = state
        .pending_restore_tokens
        .lock()
        .ok()
        .and_then(|mut m| m.remove(token.trim()))
        .ok_or_else(|| "Invalid or expired backup restore selection.".to_string())?;

    let target_root = state.paths.write_user_data_dir.clone();
    tokio::task::spawn_blocking(move || -> Result<usize, String> {
        let file = File::open(&archive_path).map_err(|e| e.to_string())?;
        let mut archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
        if archive.len() > 20_000 {
            return Err("Backup archive contains too many files.".to_string());
        }
        const MAX_RESTORE_FILE_BYTES: u64 = 64 * 1024 * 1024;
        const MAX_RESTORE_TOTAL_BYTES: u64 = 512 * 1024 * 1024;
        let mut total_written: u64 = 0;
        let mut restored = 0usize;
        for idx in 0..archive.len() {
            let mut entry = archive.by_index(idx).map_err(|e| e.to_string())?;
            let Some(enclosed) = entry.enclosed_name() else {
                continue;
            };
            if entry.is_dir() {
                let _ = fs::create_dir_all(target_root.join(enclosed));
                continue;
            }
            if entry.size() > MAX_RESTORE_FILE_BYTES {
                return Err("Backup archive contains an oversized file.".to_string());
            }
            let out_path = target_root.join(enclosed);
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out = File::create(&out_path).map_err(|e| e.to_string())?;
            let written = {
                let mut limited = (&mut entry).take(MAX_RESTORE_FILE_BYTES + 1);
                std::io::copy(&mut limited, &mut out).map_err(|e| e.to_string())?
            };
            if written > MAX_RESTORE_FILE_BYTES {
                let _ = fs::remove_file(&out_path);
                return Err("Backup archive contains an oversized file.".to_string());
            }
            total_written = total_written.saturating_add(written);
            if total_written > MAX_RESTORE_TOTAL_BYTES {
                let _ = fs::remove_file(&out_path);
                return Err("Backup archive expands to too much data.".to_string());
            }
            restored += 1;
        }
        Ok(restored)
    })
    .await
    .map_err(|e| e.to_string())??;

    let refreshed_prefs = load_or_init_prefs(&state.paths);
    if let Ok(mut guard) = state.prefs.lock() {
        *guard = refreshed_prefs;
    }
    let _ = app.emit("configs:changed", json!({ "source": "profile-restore" }));
    Ok(json!({ "ok": true, "restored": true }))
}

#[tauri::command]
pub fn tray_recent_games(state: State<'_, AppState>) -> Value {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let configs = load_configs_from(&state.paths, &prefs).unwrap_or_default();
    let lp = read_playtime_last_played(&state.paths);
    let lp_map = lp.as_object();

    let mut list: Vec<(u64, Value)> = configs
        .into_iter()
        .filter(|c| c["blacklisted"].as_bool() != Some(true))
        .map(|c| {
            let name = c["name"].as_str().unwrap_or("");
            let ts = lp_map
                .and_then(|m| m.get(name).and_then(Value::as_u64))
                .unwrap_or(0);
            (
                ts,
                json!({
                    "configName": name,
                    "displayName": c["displayName"].as_str().unwrap_or(name),
                    "lastPlayed": ts,
                    "hasExecutable": !c["executable"].as_str().unwrap_or("").trim().is_empty(),
                }),
            )
        })
        .collect();
    list.sort_by(|a, b| b.0.cmp(&a.0));
    Value::Array(list.into_iter().take(10).map(|(_, v)| v).collect())
}

#[tauri::command]
pub fn tray_recent_game(
    config_name: String,
    action: Option<String>,
    state: State<'_, AppState>,
) -> Value {
    let act = action.as_deref().unwrap_or("open");
    if act == "play" {
        return crate::commands::launch_store::launch_executable(
            json!({ "configName": config_name }),
            None,
            None,
            state,
        );
    }
    json!({ "success": true, "configName": config_name })
}

#[tauri::command]
pub async fn app_update_download() -> Value {
    json!({
        "success": false,
        "error": "Upstream auto-update is disabled in Novium.",
    })
}

#[tauri::command]
pub fn app_update_install() -> Value {
    json!({
        "success": false,
        "error": "Upstream auto-update is disabled in Novium.",
    })
}

#[cfg(test)]
mod tests {
    use super::{redact_log_secrets, truncate_log_tail_utf8};

    #[test]
    fn truncates_multibyte_utf8_logs_without_panicking() {
        let sample = "alpha 🎮 beta\n日本語タイトル\nfinal line\n";
        for max_bytes in 0..=sample.len() + 2 {
            let tail = truncate_log_tail_utf8(sample, max_bytes);
            assert!(sample.ends_with(tail));
        }
    }

    #[test]
    fn redacts_retroachievements_api_key_from_url() {
        let msg = "GET https://retroachievements.org/API/API_GetUserProfile.php?u=alice&y=SECRETKEY123";
        let out = redact_log_secrets(msg);
        assert!(!out.contains("SECRETKEY123"));
        assert!(out.contains("u=alice"));
        assert!(out.contains("y=<redacted>"));
    }

    #[test]
    fn redacts_json_and_header_secrets() {
        let out = redact_log_secrets(r#"{"access_token":"abc123","steamApiKey":"steamsecret","x":1}"#);
        assert!(!out.contains("abc123"));
        assert!(!out.contains("steamsecret"));
        assert!(out.contains(r#""x":1"#));

        let bearer = redact_log_secrets("Authorization: Bearer tok.abc.def");
        assert!(!bearer.contains("tok.abc.def"));
        assert!(bearer.contains("Authorization: <redacted>"));

        let cookie = redact_log_secrets("Cookie: steamLoginSecure=7656119%7C%7Cabc; other=1");
        assert!(!cookie.contains("steamLoginSecure"));
        assert!(!cookie.contains("abc"));
    }

    #[test]
    fn preserves_ordinary_log_text() {
        let msg = "Loaded 12 games from Steam library";
        assert_eq!(redact_log_secrets(msg), msg);
    }
}
