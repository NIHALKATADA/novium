use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};
use zip::ZipArchive;

use crate::app_state::AppState;
use crate::commands::{atomic_write_json, read_json_safe};

const RELEASES_URL: &str = "https://github.com/Roschach96/Achievement-Enabler/releases";
const ISSUES_URL: &str = "https://github.com/Roschach96/Achievement-Enabler/issues";
const RELEASE_API: &str = "https://api.github.com/repos/Roschach96/Achievement-Enabler/releases/latest";
const ENTRY_BAT: &str = "_Achievement_Enabler.bat";

#[derive(Clone, Default)]
struct RunState {
    status: String,
    run_id: String,
    exit_code: Option<i32>,
    active_processes: usize,
    error: String,
    completion_reason: String,
    result_reason: String,
    has_warnings: bool,
    has_errors: bool,
    cleanup_pending: bool,
}

impl RunState {
    fn idle() -> Self {
        Self {
            status: "idle".to_string(),
            ..Default::default()
        }
    }

    fn to_value(&self) -> Value {
        json!({
            "status": if self.status.is_empty() { "idle" } else { &self.status },
            "runId": self.run_id,
            "exitCode": self.exit_code,
            "activeProcesses": self.active_processes,
            "error": self.error,
            "completionReason": self.completion_reason,
            "resultReason": self.result_reason,
            "hasWarnings": self.has_warnings,
            "hasErrors": self.has_errors,
            "cleanupPending": self.cleanup_pending,
        })
    }
}

struct ActiveProcess {
    run_id: String,
    child: Child,
    stdin: Option<ChildStdin>,
}

struct EnablerRuntime {
    game_folder: String,
    latest_tag: String,
    latest_url: String,
    latest_download_url: String,
    last_check: Option<Instant>,
    downloading: bool,
    download_cancel: Arc<AtomicBool>,
    operation: bool,
    transcript: String,
    output_seq: u64,
    run: RunState,
    active_proc: Option<ActiveProcess>,
}

impl Default for EnablerRuntime {
    fn default() -> Self {
        Self {
            game_folder: String::new(),
            latest_tag: String::new(),
            latest_url: RELEASES_URL.to_string(),
            latest_download_url: String::new(),
            last_check: None,
            downloading: false,
            download_cancel: Arc::new(AtomicBool::new(false)),
            operation: false,
            transcript: String::new(),
            output_seq: 0,
            run: RunState::idle(),
            active_proc: None,
        }
    }
}

static ENABLER_RUNTIME: OnceLock<Arc<Mutex<EnablerRuntime>>> = OnceLock::new();

fn runtime() -> &'static Arc<Mutex<EnablerRuntime>> {
    ENABLER_RUNTIME.get_or_init(|| Arc::new(Mutex::new(EnablerRuntime::default())))
}

fn enabler_root(state: &AppState) -> PathBuf {
    state.paths.write_user_data_dir.join("AchievementEnabler")
}

fn state_file_path(root: &Path) -> PathBuf {
    root.join("state.json")
}

fn active_folder_from_state(root: &Path, saved: &Value) -> String {
    let releases = root.join("releases");
    let rel = saved
        .get("active")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if rel.is_empty() {
        return String::new();
    }
    let candidate = root.join(rel);
    if candidate.starts_with(&releases) && candidate != releases && candidate.join(ENTRY_BAT).is_file() {
        candidate.to_string_lossy().to_string()
    } else {
        String::new()
    }
}

fn build_snapshot(root: &Path, rt: &EnablerRuntime) -> Value {
    let saved = read_json_safe(&state_file_path(root)).unwrap_or_else(|| json!({}));
    let folder = active_folder_from_state(root, &saved);
    let installed = !folder.is_empty();
    let version = saved.get("version").and_then(Value::as_str).unwrap_or("").to_string();
    let ack = saved.get("adaptersAcknowledged").and_then(Value::as_bool).unwrap_or(false);
    let supported = cfg!(all(target_os = "windows", target_arch = "x86_64"));
    json!({
        "installed": installed,
        "folder": folder,
        "version": version,
        "latest": rt.latest_tag,
        "releaseUrl": if rt.latest_url.is_empty() { RELEASES_URL } else { &rt.latest_url },
        "adaptersAcknowledged": ack,
        "downloading": rt.downloading,
        "root": root.to_string_lossy(),
        "run": rt.run.to_value(),
        "gameFolder": rt.game_folder,
        "operation": rt.operation,
        "supported": supported,
    })
}

fn emit_event(app: &AppHandle, event_type: &str, payload: Value) {
    let _ = app.emit(
        "achievement-enabler:event",
        json!({ "type": event_type, "payload": payload }),
    );
}

fn emit_state(app: &AppHandle, root: &Path) {
    if let Ok(rt) = runtime().lock() {
        let snap = build_snapshot(root, &rt);
        drop(rt);
        emit_event(app, "state", snap);
    }
}

fn is_safe_archive_rel(name: &str) -> bool {
    if name.starts_with('/') || name.contains('\\') || name.contains(':') {
        return false;
    }
    let parts: Vec<&str> = name.split('/').filter(|p| !p.is_empty()).collect();
    if parts.is_empty() {
        return false;
    }
    for part in parts {
        if part == ".." || part == "." || part.ends_with(' ') || part.ends_with('.') {
            return false;
        }
        let stem = part.split('.').next().unwrap_or("").to_ascii_lowercase();
        if matches!(
            stem.as_str(),
            "con" | "prn" | "aux" | "nul"
                | "com1" | "com2" | "com3" | "com4" | "com5" | "com6" | "com7" | "com8" | "com9"
                | "lpt1" | "lpt2" | "lpt3" | "lpt4" | "lpt5" | "lpt6" | "lpt7" | "lpt8" | "lpt9"
        ) {
            return false;
        }
    }
    !name.bytes().any(|b| b < 0x20)
}

pub fn validate_and_extract_enabler_zip(zip_path: &Path, stage_dir: &Path) -> Result<Vec<String>, String> {
    let file = File::open(zip_path).map_err(|e| format!("Could not open release archive: {e}"))?;
    let mut archive =
        ZipArchive::new(BufReader::new(file)).map_err(|e| format!("Invalid release archive: {e}"))?;
    if archive.len() > 20_000 {
        return Err("Archive contains too many files.".to_string());
    }

    let mut total_uncompressed: u64 = 0;
    let mut seen_ci = HashSet::new();
    let mut entry_roots = Vec::new();
    let mut file_indices = Vec::new();

    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed reading archive entry: {e}"))?;
        let name = entry
            .name()
            .map_err(|e| format!("Invalid archive entry name: {e}"))?
            .replace('\\', "/");
        if !entry.is_dir() && !is_safe_archive_rel(&name) {
            return Err("Unsafe archive path.".to_string());
        }
        total_uncompressed = total_uncompressed.saturating_add(entry.size());
        if total_uncompressed > 512 * 1024 * 1024 {
            return Err("Expanded archive is too large.".to_string());
        }
        if !entry.is_dir() {
            let key = name.to_ascii_lowercase();
            if !seen_ci.insert(key) {
                return Err("Duplicate archive path.".to_string());
            }
            if Path::new(&name).file_name().and_then(|s| s.to_str()) == Some(ENTRY_BAT) {
                entry_roots.push(name.clone());
            }
            file_indices.push((i, name));
        }
    }

    if entry_roots.len() != 1 {
        return Err("The release must contain one Achievement Enabler entry point.".to_string());
    }
    let root_entry = &entry_roots[0];
    let prefix = &root_entry[..root_entry.len() - ENTRY_BAT.len()];

    let mut rel_files = Vec::new();
    let mut has_select_adapter = false;
    let mut has_adapter = false;
    for (idx, full_name) in &file_indices {
        if !full_name.starts_with(prefix) {
            continue;
        }
        let rel = &full_name[prefix.len()..];
        if rel == "core/common/select_adapter.ps1" {
            has_select_adapter = true;
        }
        if rel.starts_with("adapters/") && rel.ends_with("/adapter.json") && rel.matches('/').count() == 2 {
            has_adapter = true;
        }
        rel_files.push((*idx, rel.to_string()));
    }
    if !has_select_adapter || !has_adapter {
        return Err("The downloaded release is incomplete.".to_string());
    }

    fs::create_dir_all(stage_dir).map_err(|e| format!("Failed creating staging dir: {e}"))?;
    let mut extracted = Vec::new();
    for (idx, rel) in rel_files {
        let dest = stage_dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        if !dest.starts_with(stage_dir) {
            return Err("Unsafe staging path.".to_string());
        }
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut entry = archive.by_index(idx).map_err(|e| e.to_string())?;
        let mut out = File::create(&dest).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        extracted.push(rel);
    }
    Ok(extracted)
}

fn copy_enabler_runtime_to_game(master: &Path, game: &Path) -> Result<(), String> {
    let items = [ENTRY_BAT, "core", "adapters"];
    for top in items {
        let src = master.join(top);
        if !src.exists() {
            return Err(format!("Missing enabler component: {top}"));
        }
        copy_tree_no_links(&src, &game.join(top), game)?;
    }
    Ok(())
}

fn copy_tree_no_links(src: &Path, dst: &Path, root_guard: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(src).map_err(|e| e.to_string())?;
    if meta.file_type().is_symlink() {
        return Err("Links inside the distribution are not supported.".to_string());
    }
    if !dst.starts_with(root_guard) {
        return Err("Destination leaves game directory.".to_string());
    }
    if meta.is_dir() {
        fs::create_dir_all(dst).map_err(|e| e.to_string())?;
        for entry in fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
            let name = entry.file_name();
            let name_lc = name.to_string_lossy().to_ascii_lowercase();
            if name_lc == ".git" || name_lc == ".github" {
                continue;
            }
            copy_tree_no_links(&entry.path(), &dst.join(name), root_guard)?;
        }
    } else if meta.is_file() {
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::copy(src, dst).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn is_valid_game_folder(root: &Path, candidate: &Path) -> Result<PathBuf, String> {
    let real_game = fs::canonicalize(candidate).map_err(|e| format!("Invalid game folder: {e}"))?;
    if !real_game.is_dir() {
        return Err("Selected path is not a folder.".to_string());
    }
    if let Ok(real_root) = fs::canonicalize(root) {
        if real_game.starts_with(&real_root) || real_root.starts_with(&real_game) {
            return Err("Select a separate game installation folder.".to_string());
        }
    }
    let non_root = real_game
        .components()
        .filter(|c| !matches!(c, Component::Prefix(_) | Component::RootDir))
        .count();
    if non_root == 0 {
        return Err("Cannot run Achievement Enabler in a drive root.".to_string());
    }
    Ok(real_game)
}

async fn check_latest_release(root: &Path, force: bool) -> Result<(), String> {
    let should_skip = {
        let rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
        !force
            && !rt.latest_tag.is_empty()
            && rt.last_check.is_some_and(|t| t.elapsed() < Duration::from_secs(900))
    };
    if should_skip {
        return Ok(());
    }

    let client = Client::builder()
        .user_agent("Achievements-Achievement-Enabler")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(RELEASE_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("GitHub HTTP {}", resp.status().as_u16()));
    }
    let release: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tag = release.get("tag_name").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let draft = release.get("draft").and_then(Value::as_bool).unwrap_or(false);
    let prerelease = release.get("prerelease").and_then(Value::as_bool).unwrap_or(false);
    if tag.is_empty() || draft || prerelease {
        return Err("No stable release is available.".to_string());
    }
    let html_url = release
        .get("html_url")
        .and_then(Value::as_str)
        .unwrap_or(RELEASES_URL)
        .to_string();
    let assets = release.get("assets").and_then(Value::as_array).cloned().unwrap_or_default();
    let dl_url = assets
        .iter()
        .find(|a| {
            a.get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| n.starts_with("Achievement-Enabler") && n.to_ascii_lowercase().ends_with(".zip"))
        })
        .or_else(|| {
            assets.iter().find(|a| {
                a.get("name")
                    .and_then(Value::as_str)
                    .is_some_and(|n| n.to_ascii_lowercase().ends_with(".zip"))
            })
        })
        .and_then(|a| a.get("browser_download_url").and_then(Value::as_str))
        .or_else(|| release.get("zipball_url").and_then(Value::as_str))
        .unwrap_or("")
        .to_string();

    if let Ok(mut rt) = runtime().lock() {
        rt.latest_tag = tag;
        rt.latest_url = html_url;
        rt.latest_download_url = dl_url;
        rt.last_check = Some(Instant::now());
    }
    let _ = root;
    Ok(())
}

async fn download_and_install(root: &Path, app: &AppHandle) -> Result<(), String> {
    let cancel_flag = {
        let mut rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
        if rt.downloading {
            return Err("A download is already running.".to_string());
        }
        rt.downloading = true;
        rt.download_cancel = Arc::new(AtomicBool::new(false));
        rt.download_cancel.clone()
    };
    emit_state(app, root);

    let res: Result<(), String> = async {
        check_latest_release(root, false).await?;
        let (dl_url, tag) = {
            let rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
            (rt.latest_download_url.clone(), rt.latest_tag.clone())
        };
        if !dl_url.starts_with("https://github.com/") && !dl_url.starts_with("https://api.github.com/") {
            return Err("Unexpected release URL.".to_string());
        }

        let client = Client::builder()
            .user_agent("Achievements-Achievement-Enabler")
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|e| e.to_string())?;
        let mut resp = client.get(&dl_url).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Download HTTP {}", resp.status().as_u16()));
        }
        let total = resp.content_length().unwrap_or(0);
        let releases_dir = root.join("releases");
        fs::create_dir_all(&releases_dir).map_err(|e| e.to_string())?;
        let tmp_zip = tempfile::NamedTempFile::new_in(&releases_dir).map_err(|e| e.to_string())?;
        let mut received: u64 = 0;
        let mut last_emit = Instant::now();
        {
            let mut out = File::create(tmp_zip.path()).map_err(|e| e.to_string())?;
            while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
                if cancel_flag.load(Ordering::Relaxed) {
                    return Err("Download cancelled.".to_string());
                }
                received += chunk.len() as u64;
                if received > 128 * 1024 * 1024 {
                    return Err("Release archive is too large.".to_string());
                }
                out.write_all(&chunk).map_err(|e| e.to_string())?;
                if last_emit.elapsed() >= Duration::from_millis(100) {
                    emit_event(app, "download", json!({ "received": received, "total": total }));
                    last_emit = Instant::now();
                }
            }
            out.flush().map_err(|e| e.to_string())?;
        }
        emit_event(
            app,
            "download",
            json!({ "received": received, "total": if total > 0 { total } else { received } }),
        );

        let stage = releases_dir.join(".update-stage");
        let _ = fs::remove_dir_all(&stage);
        let zip_path = tmp_zip.path().to_path_buf();
        let stage_clone = stage.clone();
        let files = tokio::task::spawn_blocking(move || validate_and_extract_enabler_zip(&zip_path, &stage_clone))
            .await
            .map_err(|e| e.to_string())??;

        let dest = releases_dir.join("current");
        let backup = releases_dir.join(".prev-backup");
        let _ = fs::remove_dir_all(&backup);
        if dest.exists() {
            let _ = fs::rename(&dest, &backup);
        }
        if let Err(err) = fs::rename(&stage, &dest) {
            if backup.exists() && !dest.exists() {
                let _ = fs::rename(&backup, &dest);
            }
            return Err(format!("Could not install release: {err}"));
        }
        let _ = fs::remove_dir_all(&backup);

        let prev_saved = read_json_safe(&state_file_path(root)).unwrap_or_else(|| json!({}));
        let keep_ack = prev_saved.get("adaptersAcknowledged").and_then(Value::as_bool).unwrap_or(false);
        let next_state = json!({
            "version": tag,
            "active": "releases/current",
            "adaptersAcknowledged": keep_ack,
            "files": files,
        });
        atomic_write_json(&state_file_path(root), &next_state).map_err(|e| e.to_string())?;
        Ok(())
    }
    .await;

    if let Ok(mut rt) = runtime().lock() {
        rt.downloading = false;
    }
    emit_state(app, root);
    res
}

fn spawn_enabler_session(app: &AppHandle, root: &Path) -> Result<Value, String> {
    let (game_raw, master_dir, ack) = {
        let saved = read_json_safe(&state_file_path(root)).unwrap_or_else(|| json!({}));
        let folder = active_folder_from_state(root, &saved);
        let ack = saved.get("adaptersAcknowledged").and_then(Value::as_bool).unwrap_or(false);
        let rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
        if rt.run.status == "running" || rt.run.status == "preparing" {
            return Err("An operation is already running.".to_string());
        }
        if rt.game_folder.is_empty() {
            return Err("Select a game folder first.".to_string());
        }
        (rt.game_folder.clone(), folder, ack)
    };

    if master_dir.is_empty() || !ack {
        return Err("Complete the setup steps first.".to_string());
    }
    let game_dir = is_valid_game_folder(root, Path::new(&game_raw))?;
    let run_id = format!(
        "ae-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );

    {
        let mut rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
        rt.transcript.clear();
        rt.output_seq = 0;
        rt.run = RunState {
            status: "preparing".to_string(),
            run_id: run_id.clone(),
            ..Default::default()
        };
    }
    emit_state(app, root);

    if let Err(err) = copy_enabler_runtime_to_game(Path::new(&master_dir), &game_dir) {
        if let Ok(mut rt) = runtime().lock() {
            rt.run.status = "failed".to_string();
            rt.run.error = err.clone();
        }
        emit_state(app, root);
        return Err(err);
    }

    #[cfg(target_os = "windows")]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut c = Command::new("cmd.exe");
        c.args(["/d", "/c", "call", ENTRY_BAT]);
        c.creation_flags(0x08000000);
        c
    };
    #[cfg(not(target_os = "windows"))]
    let mut cmd = Command::new(ENTRY_BAT);

    cmd.current_dir(&game_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => {
            let msg = format!("Failed starting Achievement Enabler: {err}");
            if let Ok(mut rt) = runtime().lock() {
                rt.run.status = "failed".to_string();
                rt.run.error = msg.clone();
            }
            emit_state(app, root);
            return Err(msg);
        }
    };

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let stdin = child.stdin.take();
    let snap = {
        let mut rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
        rt.run.status = "running".to_string();
        rt.run.active_processes = 1;
        rt.active_proc = Some(ActiveProcess {
            run_id: run_id.clone(),
            child,
            stdin,
        });
        build_snapshot(root, &rt)
    };
    emit_event(app, "state", snap.clone());

    let spawn_pipe_reader = |reader_opt: Option<Box<dyn Read + Send>>, app_h: AppHandle, rid: String| {
        let Some(mut reader) = reader_opt else { return; };
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let chunk = String::from_utf8_lossy(&buf[..n]).to_string();
                        if chunk.is_empty() {
                            continue;
                        }
                        let seq = if let Ok(mut rt) = runtime().lock() {
                            if rt.run.run_id != rid {
                                break;
                            }
                            rt.transcript.push_str(&chunk);
                            if rt.transcript.len() > 250_000 {
                                let keep_from = rt.transcript.len().saturating_sub(250_000);
                                rt.transcript = rt.transcript[keep_from..].to_string();
                            }
                            rt.output_seq += 1;
                            rt.output_seq
                        } else {
                            break;
                        };
                        emit_event(
                            &app_h,
                            "output",
                            json!({ "runId": rid, "data": chunk, "sequence": seq }),
                        );
                    }
                }
            }
        });
    };

    if let Some(out) = stdout {
        spawn_pipe_reader(Some(Box::new(out)), app.clone(), run_id.clone());
    }
    if let Some(err) = stderr {
        spawn_pipe_reader(Some(Box::new(err)), app.clone(), run_id.clone());
    }

    let app_wait = app.clone();
    let root_wait = root.to_path_buf();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_millis(120));
            let done_code: Option<Option<i32>> = {
                let Ok(mut rt) = runtime().lock() else { break };
                let Some(proc_ref) = rt.active_proc.as_mut() else { break };
                if proc_ref.run_id != run_id {
                    break;
                }
                match proc_ref.child.try_wait() {
                    Ok(Some(status)) => Some(status.code()),
                    Ok(None) => None,
                    Err(_) => Some(Some(-1)),
                }
            };
            if let Some(code_opt) = done_code {
                if let Ok(mut rt) = runtime().lock() {
                    if rt.run.run_id == run_id {
                        rt.active_proc = None;
                        rt.run.active_processes = 0;
                        rt.run.exit_code = code_opt;
                        if rt.run.status != "stopped" {
                            rt.run.status = if code_opt == Some(0) {
                                "finished".to_string()
                            } else {
                                "failed".to_string()
                            };
                        }
                    }
                }
                emit_state(&app_wait, &root_wait);
                break;
            }
        }
    });

    Ok(snap)
}

#[tauri::command]
pub fn achievement_enabler_open(app: AppHandle, state: State<'_, AppState>) -> Value {
    let root = enabler_root(&state);
    emit_state(&app, &root);
    let rt = runtime().lock().map(|g| build_snapshot(&root, &g)).unwrap_or(Value::Null);
    json!({
        "success": true,
        "ready": true,
        "snapshot": rt,
    })
}

#[tauri::command]
pub async fn achievement_enabler_command(
    action: Option<String>,
    payload: Option<Value>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let root = enabler_root(&state);
    let act = action
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| payload.as_ref().and_then(|v| v.get("action").or_else(|| v.get("command")).and_then(Value::as_str)))
        .unwrap_or("state")
        .to_string();
    let payload_val = payload.unwrap_or_else(|| json!({}));

    let result: Result<Value, String> = async {
        match act.as_str() {
            "bootstrap" => {
                let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
                let rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
                Ok(json!({
                    "state": build_snapshot(&root, &rt),
                    "transcript": rt.transcript,
                    "outputSequence": rt.output_seq,
                    "preferences": {
                        "uiLanguage": prefs.get("uiLanguage").and_then(Value::as_str).unwrap_or("english"),
                        "appTheme": prefs.get("appTheme").and_then(Value::as_str).unwrap_or("dracula"),
                    },
                    "themes": [],
                }))
            }
            "state" => {
                let rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
                Ok(build_snapshot(&root, &rt))
            }
            "check" => {
                check_latest_release(&root, true).await?;
                emit_state(&app, &root);
                let rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
                Ok(build_snapshot(&root, &rt))
            }
            "download" => {
                download_and_install(&root, &app).await?;
                let rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
                Ok(build_snapshot(&root, &rt))
            }
            "acknowledge" => {
                let checked = payload_val.get("checked").and_then(Value::as_bool).unwrap_or(true);
                let mut saved = read_json_safe(&state_file_path(&root)).unwrap_or_else(|| json!({}));
                let active = active_folder_from_state(&root, &saved);
                if active.is_empty() {
                    return Err("Download Achievement Enabler first.".to_string());
                }
                if let Some(obj) = saved.as_object_mut() {
                    obj.insert("adaptersAcknowledged".to_string(), json!(checked));
                }
                atomic_write_json(&state_file_path(&root), &saved).map_err(|e| e.to_string())?;
                emit_state(&app, &root);
                let rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
                Ok(build_snapshot(&root, &rt))
            }
            "choose-game" => {
                let current = runtime().lock().ok().map(|g| g.game_folder.clone()).unwrap_or_default();
                let picked = tokio::task::spawn_blocking(move || {
                    let mut d = rfd::FileDialog::new();
                    if !current.is_empty() {
                        let p = PathBuf::from(&current);
                        if p.exists() {
                            d = d.set_directory(p);
                        }
                    }
                    d.pick_folder()
                })
                .await
                .map_err(|e| e.to_string())?;
                if let Some(dir) = picked {
                    if let Ok(mut rt) = runtime().lock() {
                        rt.game_folder = dir.to_string_lossy().to_string();
                    }
                    emit_state(&app, &root);
                }
                let rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
                Ok(build_snapshot(&root, &rt))
            }
            "open-folder" => {
                let saved = read_json_safe(&state_file_path(&root)).unwrap_or_else(|| json!({}));
                let folder = active_folder_from_state(&root, &saved);
                if folder.is_empty() {
                    Err("Download Achievement Enabler first.".to_string())
                } else {
                    let _ = crate::commands::epic::open_external_url(folder);
                    Ok(json!(true))
                }
            }
            "instructions" => {
                let _ = crate::commands::epic::open_external_url(RELEASES_URL.to_string());
                Ok(json!(true))
            }
            "report-issue" => {
                let _ = crate::commands::epic::open_external_url(ISSUES_URL.to_string());
                Ok(json!(true))
            }
            "start" => spawn_enabler_session(&app, &root),
            "input" => {
                let text = payload_val.get("text").and_then(Value::as_str).unwrap_or("");
                let run_id = payload_val.get("runId").and_then(Value::as_str).unwrap_or("");
                let mut rt = runtime().lock().map_err(|_| "lock failed".to_string())?;
                if rt.run.status != "running" || rt.run.run_id != run_id || text.len() > 4096 {
                    Err("The script is not accepting input.".to_string())
                } else if let Some(stdin) = rt.active_proc.as_mut().and_then(|p| p.stdin.as_mut()) {
                    stdin.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
                    stdin.flush().map_err(|e| e.to_string())?;
                    Ok(json!(true))
                } else {
                    Err("Process stdin unavailable.".to_string())
                }
            }
            "resize" => Ok(json!(true)),
            "stop" => {
                if let Ok(mut rt) = runtime().lock() {
                    rt.download_cancel.store(true, Ordering::Relaxed);
                    if let Some(mut ap) = rt.active_proc.take() {
                        let pid = ap.child.id();
                        #[cfg(target_os = "windows")]
                        {
                            use std::os::windows::process::CommandExt;
                            let _ = Command::new("taskkill")
                                .args(["/PID", &pid.to_string(), "/T", "/F"])
                                .creation_flags(0x08000000)
                                .output();
                        }
                        let _ = ap.child.kill();
                        rt.run.status = "stopped".to_string();
                        rt.run.active_processes = 0;
                    }
                }
                emit_state(&app, &root);
                Ok(json!(true))
            }
            _ => Err(format!("Unknown Achievement Enabler operation: {act}")),
        }
    }
    .await;

    Ok(match result {
        Ok(value) => json!({ "ok": true, "value": value }),
        Err(error) => json!({ "ok": false, "error": error }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions as FileOptions;

    #[test]
    fn test_validate_and_extract_enabler_zip_rejects_traversal_and_extracts_valid() {
        let tmp = tempfile::tempdir().unwrap();
        let bad_zip = tmp.path().join("bad.zip");
        {
            let f = File::create(&bad_zip).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            zw.start_file("../evil.bat", FileOptions::default()).unwrap();
            zw.write_all(b"echo bad").unwrap();
            zw.finish().unwrap();
        }
        assert!(validate_and_extract_enabler_zip(&bad_zip, &tmp.path().join("out_bad")).is_err());

        let good_zip = tmp.path().join("good.zip");
        {
            let f = File::create(&good_zip).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            zw.start_file("pkg/_Achievement_Enabler.bat", FileOptions::default()).unwrap();
            zw.write_all(b"@echo off\r\n").unwrap();
            zw.start_file("pkg/core/common/select_adapter.ps1", FileOptions::default()).unwrap();
            zw.write_all(b"# ps\r\n").unwrap();
            zw.start_file("pkg/adapters/gse/adapter.json", FileOptions::default()).unwrap();
            zw.write_all(b"{}").unwrap();
            zw.finish().unwrap();
        }
        let stage = tmp.path().join("out_good");
        let files = validate_and_extract_enabler_zip(&good_zip, &stage).expect("valid zip");
        assert!(stage.join("_Achievement_Enabler.bat").is_file());
        assert_eq!(files.len(), 3);
    }
}
