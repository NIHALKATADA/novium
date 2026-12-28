use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::app_state::AppState;
use crate::commands::configs::sanitize_config_name;
use crate::commands::dashboard::path_to_achmedia_url;
use crate::paths::AppPaths;

fn resolve_screenshots_root(prefs: &Value) -> PathBuf {
    prefs
        .get("screenshotFolder")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            dirs::picture_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join("Achievements Screenshots")
        })
}

fn resolve_records_root(prefs: &Value) -> PathBuf {
    prefs
        .get("recordsFolder")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            dirs::video_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join("Achievements Records")
        })
}

fn collect_media_in_game_dir(root: &Path, config_name: &str, exts: &[&str]) -> Vec<Value> {
    let safe_name = sanitize_config_name(config_name);
    if safe_name.is_empty() || !root.is_dir() {
        return Vec::new();
    }
    let game_dir = root.join(&safe_name);
    if !game_dir.is_dir() {
        return Vec::new();
    }
    let mut files = Vec::new();
    if let Ok(entries) = fs::read_dir(&game_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let ok_ext = p
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|ext| exts.iter().any(|x| x.eq_ignore_ascii_case(ext)));
            if !ok_ext {
                continue;
            }
            let filename = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            let url = path_to_achmedia_url(&p);
            if !url.is_empty() {
                files.push(json!({
                    "filename": filename,
                    "path": p.to_string_lossy().to_string(),
                    "url": url,
                }));
            }
        }
    }
    files
}

#[tauri::command]
pub fn achievement_media_list(payload: Value, state: State<'_, AppState>) -> Value {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let config_name = payload
        .get("configName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let ss_root = resolve_screenshots_root(&prefs);
    let rec_root = resolve_records_root(&prefs);
    let screenshots = collect_media_in_game_dir(&ss_root, config_name, &["png", "jpg", "jpeg", "webp"]);
    let records = collect_media_in_game_dir(&rec_root, config_name, &["mp4", "mkv", "webm", "mov"]);
    json!({
        "screenshot": screenshots,
        "record": records,
    })
}

#[tauri::command]
pub fn achievement_media_gallery(payload: Value, state: State<'_, AppState>) -> Value {
    achievement_media_list(payload, state)
}

#[tauri::command]
pub fn open_achievement_media(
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
    let kind = payload
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("screenshot")
        .to_string();
    let ach_id = payload
        .get("achievementId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let media = achievement_media_list(json!({ "configName": config_name }), state);
    let files = if kind == "record" {
        media["record"].clone()
    } else {
        media["screenshot"].clone()
    };
    let show_payload = json!({
        "configName": config_name,
        "achievementId": ach_id,
        "kind": kind,
        "title": payload.get("title").and_then(Value::as_str).unwrap_or(&config_name),
        "files": files,
    });
    let _ = app.emit("achievement-media:show", show_payload.clone());
    json!({ "ok": true, "success": true, "payload": show_payload })
}

fn sanitize_media_token(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.chars().take(80).collect()
    }
}

pub fn build_unique_media_path(root: &Path, game_name: &str, ach_name: &str, ext: &str) -> PathBuf {
    let safe_game = {
        let s = sanitize_config_name(game_name);
        if s.is_empty() {
            "Game".to_string()
        } else {
            s
        }
    };
    let safe_ach = sanitize_media_token(ach_name, "Achievement");
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let game_dir = root.join(safe_game);
    let _ = fs::create_dir_all(&game_dir);
    let base = format!("{safe_ach}_{ts}");
    let mut candidate = game_dir.join(format!("{base}{ext}"));
    let mut n = 1u32;
    while candidate.exists() && n < 500 {
        candidate = game_dir.join(format!("{base}_{n}{ext}"));
        n += 1;
    }
    candidate
}

pub fn resolve_native_helper(paths: &AppPaths, rel_under_utils: &str) -> Option<PathBuf> {
    let ui_root = paths
        .themes_default_dir
        .parent()
        .and_then(Path::parent)
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    let mut candidates = vec![
        ui_root.join("utils").join(rel_under_utils),
        paths.presets_default_dir.join("..").join("utils").join(rel_under_utils),
    ];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("resources/utils").join(rel_under_utils));
            candidates.push(dir.join("ui/utils").join(rel_under_utils));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

struct RecorderProcess {
    child: Child,
    stdin: ChildStdin,
    fps: u64,
    pre_ms: u64,
    post_ms: u64,
    hdr: bool,
    pending: Arc<Mutex<HashMap<String, (PathBuf, PathBuf)>>>,
}

static RECORDER_STATE: OnceLock<Mutex<Option<RecorderProcess>>> = OnceLock::new();
static RECORDER_GAME_ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn set_recorder_game_active(active: bool) {
    RECORDER_GAME_ACTIVE.store(active, Ordering::Relaxed);
}

fn recorder_slot() -> &'static Mutex<Option<RecorderProcess>> {
    RECORDER_STATE.get_or_init(|| Mutex::new(None))
}

fn recorder_timings(prefs: &Value) -> (u64, u64, u64, bool) {
    let fps = prefs
        .get("recordFps")
        .and_then(Value::as_u64)
        .filter(|v| matches!(v, 24 | 30 | 60))
        .unwrap_or(30);
    let dur_s = prefs
        .get("recordDurationSeconds")
        .and_then(Value::as_u64)
        .unwrap_or(20)
        .clamp(4, 120);
    let pre_s = prefs
        .get("recordReplayBeforeSeconds")
        .and_then(Value::as_u64)
        .unwrap_or(dur_s / 2)
        .clamp(1, 120);
    let post_s = prefs
        .get("recordReplayAfterSeconds")
        .and_then(Value::as_u64)
        .unwrap_or(dur_s - dur_s / 2)
        .clamp(1, 120);
    let hdr = prefs
        .get("enableHdrRecords")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    (fps, pre_s * 1000, post_s * 1000, hdr)
}

fn recorder_should_run(prefs: &Value) -> bool {
    let disabled = prefs
        .get("disableAchievementRecords")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let backend = prefs
        .get("recordBackend")
        .and_then(Value::as_str)
        .unwrap_or("native");
    !disabled && backend.eq_ignore_ascii_case("native") && RECORDER_GAME_ACTIVE.load(Ordering::Relaxed)
}

pub fn shutdown_recorder() {
    if let Ok(mut guard) = recorder_slot().lock() {
        if let Some(mut rec) = guard.take() {
            let _ = rec.stdin.write_all(b"{\"type\":\"shutdown\"}\n");
            let _ = rec.stdin.flush();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
            loop {
                match rec.child.try_wait() {
                    Ok(Some(_)) | Err(_) => break,
                    Ok(None) if std::time::Instant::now() >= deadline => {
                        let _ = rec.child.kill();
                        let _ = rec.child.wait();
                        break;
                    }
                    Ok(None) => std::thread::sleep(std::time::Duration::from_millis(25)),
                }
            }
        }
    }
}

pub fn sync_recorder_state(paths: &AppPaths, prefs: &Value) {
    let want_run = recorder_should_run(prefs);
    let (fps, pre_ms, post_ms, hdr) = recorder_timings(prefs);
    let Ok(mut guard) = recorder_slot().lock() else { return };

    if let Some(existing) = guard.as_mut() {
        let exited = matches!(existing.child.try_wait(), Ok(Some(_)) | Err(_));
        let same_cfg = existing.fps == fps
            && existing.pre_ms == pre_ms
            && existing.post_ms == post_ms
            && existing.hdr == hdr;
        if want_run && !exited && same_cfg {
            return;
        }
        if let Some(mut old) = guard.take() {
            let _ = old.stdin.write_all(b"{\"type\":\"shutdown\"}\n");
            let _ = old.stdin.flush();
            let _ = old.child.kill();
            let _ = old.child.wait();
        }
    }

    if !want_run {
        return;
    }
    let Some(helper) = resolve_native_helper(paths, "native/achievements-recorder.exe") else {
        return;
    };
    let buffer_dir = paths.write_user_data_dir.join("cache").join("recorder-buffer");
    let _ = fs::create_dir_all(&buffer_dir);

    #[cfg(target_os = "windows")]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut c = Command::new(&helper);
        c.creation_flags(0x08000000);
        c
    };
    #[cfg(not(target_os = "windows"))]
    let mut cmd = Command::new(&helper);

    cmd.args([
        "--buffer-dir",
        &buffer_dir.to_string_lossy(),
        "--pre-ms",
        &pre_ms.to_string(),
        "--post-ms",
        &post_ms.to_string(),
        "--segment-ms",
        "5000",
        "--fps",
        &fps.to_string(),
        "--hdr-tone-map",
        if hdr { "true" } else { "false" },
    ])
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());

    if let Ok(mut child) = cmd.spawn() {
        let Some(stdin) = child.stdin.take() else {
            let _ = child.kill();
            return;
        };
        let stdout = child.stdout.take();
        let pending = Arc::new(Mutex::new(HashMap::<String, (PathBuf, PathBuf)>::new()));
        if let Some(out) = stdout {
            let pend_clone = Arc::clone(&pending);
            std::thread::spawn(move || {
                let reader = BufReader::new(out);
                for line in reader.lines().map_while(Result::ok) {
                    let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                    let kind = msg.get("type").and_then(Value::as_str).unwrap_or("");
                    let id = msg.get("id").and_then(Value::as_str).unwrap_or("");
                    if (kind == "saved" || kind == "failed") && !id.is_empty() {
                        if let Some((final_path, staging_path)) =
                            pend_clone.lock().ok().and_then(|mut m| m.remove(id))
                        {
                            if kind == "saved" && staging_path.is_file() {
                                if let Some(parent) = final_path.parent() {
                                    let _ = fs::create_dir_all(parent);
                                }
                                let _ = fs::rename(&staging_path, &final_path);
                            } else {
                                let _ = fs::remove_file(&staging_path);
                            }
                        }
                    }
                }
            });
        }
        *guard = Some(RecorderProcess {
            child,
            stdin,
            fps,
            pre_ms,
            post_ms,
            hdr,
            pending,
        });
    }
}

pub fn trigger_unlock_screenshot(app: &AppHandle, paths: &AppPaths, prefs: &Value, game_name: &str, ach_name: &str) {
    if prefs.get("disableAchievementScreenshot").and_then(Value::as_bool) == Some(true) {
        return;
    }
    let Some(helper) = resolve_native_helper(paths, "native/achievements-hdr-screenshot.exe") else {
        return;
    };
    let root = resolve_screenshots_root(prefs);
    let output_path = build_unique_media_path(&root, game_name, ach_name, ".png");
    let hdr = prefs.get("enableHdrScreenshots").and_then(Value::as_bool).unwrap_or(false);
    let mon_pref = prefs.get("notificationMonitorId").and_then(Value::as_str).unwrap_or("");
    let monitor_bounds = crate::commands::notifications::resolve_target_monitor_bounds(app, mon_pref);

    std::thread::spawn(move || {
        #[cfg(target_os = "windows")]
        let mut cmd = {
            use std::os::windows::process::CommandExt;
            let mut c = Command::new(&helper);
            c.creation_flags(0x08000000);
            c
        };
        #[cfg(not(target_os = "windows"))]
        let mut cmd = Command::new(&helper);

        if !hdr {
            cmd.arg("--sdr");
        }
        if let Some((x, y, w, h)) = monitor_bounds {
            cmd.args(["--monitor-id", &format!("bounds:{x},{y},{w},{h}")]);
        }
        cmd.arg(&output_path);
        cmd.stdout(Stdio::null()).stderr(Stdio::null());
        if let Ok(mut child) = cmd.spawn() {
            let _ = child.wait();
        }
        let tmp_sidecar = PathBuf::from(format!("{}.tmp", output_path.to_string_lossy()));
        let _ = fs::remove_file(tmp_sidecar);
    });
}

pub fn trigger_unlock_recording(paths: &AppPaths, prefs: &Value, game_name: &str, ach_name: &str) {
    if !recorder_should_run(prefs) {
        return;
    }
    sync_recorder_state(paths, prefs);
    let root = resolve_records_root(prefs);
    let output_path = build_unique_media_path(&root, game_name, ach_name, ".mp4");
    let event_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let id = format!("rec-{event_ms}");
    let staging = output_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(format!(".{id}.partial.mp4"));

    if let Ok(mut guard) = recorder_slot().lock() {
        if let Some(rec) = guard.as_mut() {
            if let Ok(mut map) = rec.pending.lock() {
                map.insert(id.clone(), (output_path, staging.clone()));
            }
            let cmd = json!({
                "type": "trigger",
                "id": id,
                "outputPath": staging.to_string_lossy(),
                "eventAtUnixMs": event_ms,
            });
            let line = format!("{cmd}\n");
            if rec.stdin.write_all(line.as_bytes()).is_err() || rec.stdin.flush().is_err() {
                if let Ok(mut map) = rec.pending.lock() {
                    map.remove(&id);
                }
            }
        }
    }
}

#[tauri::command]
pub fn notification_screenshot_ready(payload: Option<Value>, app: AppHandle, state: State<'_, AppState>) {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let info = payload.unwrap_or_else(|| json!({}));
    if info.get("testPreset").and_then(Value::as_bool) == Some(true) {
        return;
    }
    let game = info
        .get("configName")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
        .or_else(|| state.active_config.lock().ok().and_then(|g| g.clone()))
        .unwrap_or_else(|| "Game".to_string());
    let ach = info
        .get("displayName")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Achievement");
    trigger_unlock_screenshot(&app, &state.paths, &prefs, &game, ach);
}

#[tauri::command]
pub fn notification_record_visible(payload: Option<Value>, state: State<'_, AppState>) {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let info = payload.unwrap_or_else(|| json!({}));
    if info.get("testPreset").and_then(Value::as_bool) == Some(true) {
        return;
    }
    let game = info
        .get("configName")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
        .or_else(|| state.active_config.lock().ok().and_then(|g| g.clone()))
        .unwrap_or_else(|| "Game".to_string());
    let ach = info
        .get("displayName")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Achievement");
    trigger_unlock_recording(&state.paths, &prefs, &game, ach);
}

#[tauri::command]
pub fn record_replay_status(state: State<'_, AppState>) -> Value {
    let ss_exe = resolve_native_helper(&state.paths, "native/achievements-hdr-screenshot.exe");
    let rec_exe = resolve_native_helper(&state.paths, "native/achievements-recorder.exe");
    let ffmpeg_exe = resolve_native_helper(&state.paths, "vendor/replay-media/ffmpeg.exe");
    let recording = recorder_slot()
        .lock()
        .ok()
        .is_some_and(|mut g| g.as_mut().is_some_and(|r| matches!(r.child.try_wait(), Ok(None))));
    let available = rec_exe.is_some() || ffmpeg_exe.is_some();
    json!({
        "ok": true,
        "available": available,
        "recording": recording,
        "screenshotHelperAvailable": ss_exe.is_some(),
        "recorderHelperAvailable": rec_exe.is_some(),
        "ffmpegAvailable": ffmpeg_exe.is_some(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::resolve_app_paths;

    #[test]
    fn test_build_unique_media_path_and_recorder_config() {
        let tmp = tempfile::tempdir().unwrap();
        let p1 = build_unique_media_path(tmp.path(), "Sifu (Epic)", "The Assault: Part 1", ".png");
        assert!(p1.to_string_lossy().contains("Sifu (Epic)"));
        assert!(p1.to_string_lossy().ends_with(".png"));
        fs::write(&p1, b"png").unwrap();
        let p2 = build_unique_media_path(tmp.path(), "Sifu (Epic)", "The Assault: Part 1", ".png");
        assert_ne!(p1, p2);

        let paths = resolve_app_paths(tmp.path().to_path_buf(), tmp.path().join("roam"), false);
        assert!(resolve_native_helper(&paths, "native/missing-helper.exe").is_none());
        let (fps, pre, post, hdr) = recorder_timings(&json!({
            "recordFps": 60,
            "recordReplayBeforeSeconds": 8,
            "recordReplayAfterSeconds": 12,
            "enableHdrRecords": true
        }));
        assert_eq!((fps, pre, post, hdr), (60, 8000, 12000, true));

        set_recorder_game_active(false);
        assert!(!recorder_should_run(&json!({ "disableAchievementRecords": false, "recordBackend": "native" })));
        set_recorder_game_active(true);
        assert!(recorder_should_run(&json!({ "disableAchievementRecords": false, "recordBackend": "native" })));
        assert!(!recorder_should_run(&json!({ "disableAchievementRecords": true, "recordBackend": "native" })));
        set_recorder_game_active(false);
    }
}
