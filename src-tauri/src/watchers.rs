use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

static MAIN_WINDOW_FOCUSED: AtomicBool = AtomicBool::new(true);
static BLUR_TRIM_GEN: AtomicU64 = AtomicU64::new(0);

static PENDING_BASELINE_RESETS: Mutex<Vec<(String, Vec<String>)>> = Mutex::new(Vec::new());

const MAX_PENDING_BASELINE_RESETS: usize = 256;

pub fn queue_reset_baseline_keys(config_name: &str, keys: &[String]) {
    if keys.is_empty() {
        return;
    }
    if let Ok(mut q) = PENDING_BASELINE_RESETS.lock() {
        if q.len() >= MAX_PENDING_BASELINE_RESETS {
            let drop_count = q.len() + 1 - MAX_PENDING_BASELINE_RESETS;
            q.drain(0..drop_count);
        }
        q.push((config_name.to_string(), keys.to_vec()));
    }
}

fn take_reset_baseline_keys() -> Vec<(String, Vec<String>)> {
    match PENDING_BASELINE_RESETS.lock() {
        Ok(mut q) => std::mem::take(&mut *q),
        Err(_) => Vec::new(),
    }
}

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::app_state::AppState;
use crate::commands::achievements::{
    read_achievement_data, read_saved_achievements, resolve_scoped_account_id, write_ach_cache_snapshot,
};
use crate::commands::configs::load_configs_from;
use crate::commands::dashboard::resolve_dashboard_artwork;
use crate::commands::media::resolve_icon_url_from;
use crate::commands::notifications::dispatch_notification_from_backend;
use crate::commands::playtime::accumulate_playtime_ms;
use crate::window_mgr;

#[cfg(target_os = "windows")]
mod win32_procs {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const PROCESS_SET_INFORMATION: u32 = 0x0200;
    const PROCESS_SET_QUOTA: u32 = 0x0100;
    const PROCESS_TERMINATE: u32 = 0x0001;
    const SYNCHRONIZE: u32 = 0x0010_0000;
    const ERROR_ALREADY_EXISTS: u32 = 183;
    const INVALID_HANDLE_VALUE: isize = -1;
    const PROCESS_POWER_THROTTLING_CLASS: i32 = 4;
    const PROCESS_POWER_THROTTLING_CURRENT_VERSION: u32 = 1;
    const PROCESS_POWER_THROTTLING_EXECUTION_SPEED: u32 = 0x1;

    #[repr(C)]
    struct PROCESS_POWER_THROTTLING_STATE {
        version: u32,
        control_mask: u32,
        state_mask: u32,
    }

    #[repr(C)]
    struct PROCESSENTRY32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    unsafe extern "system" {
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> isize;
        fn Process32FirstW(h_snapshot: isize, lppe: *mut PROCESSENTRY32W) -> i32;
        fn Process32NextW(h_snapshot: isize, lppe: *mut PROCESSENTRY32W) -> i32;
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
        fn QueryFullProcessImageNameW(
            h_process: isize,
            dw_flags: u32,
            lp_exe_name: *mut u16,
            lpdw_size: *mut u32,
        ) -> i32;
        fn K32EmptyWorkingSet(h_process: isize) -> i32;
        fn GetCurrentProcess() -> isize;
        fn SetProcessInformation(
            h_process: isize,
            process_information_class: i32,
            process_information: *const std::ffi::c_void,
            process_information_size: u32,
        ) -> i32;
        fn CloseHandle(h_object: isize) -> i32;
        fn CreateMutexW(lp_mutex_attributes: *const std::ffi::c_void, b_initial_owner: i32, lp_name: *const u16) -> isize;
        fn OpenMutexW(dw_desired_access: u32, b_inherit_handle: i32, lp_name: *const u16) -> isize;
        fn GetLastError() -> u32;
        fn TerminateProcess(h_process: isize, u_exit_code: u32) -> i32;
    }

    pub struct NamedMutex(isize);
    impl Drop for NamedMutex {
        fn drop(&mut self) {
            if self.0 != 0 {
                unsafe {
                    let _ = CloseHandle(self.0);
                }
            }
        }
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        use std::os::windows::ffi::OsStrExt;
        std::ffi::OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn acquire_named_mutex(name: &str) -> Option<NamedMutex> {
        let wide = to_wide_null(name);
        unsafe {
            let handle = CreateMutexW(std::ptr::null(), 0, wide.as_ptr());
            if handle == 0 {
                return None;
            }
            if GetLastError() == ERROR_ALREADY_EXISTS {
                let _ = CloseHandle(handle);
                return None;
            }
            Some(NamedMutex(handle))
        }
    }

    pub fn is_named_mutex_held(name: &str) -> bool {
        let wide = to_wide_null(name);
        unsafe {
            let handle = OpenMutexW(SYNCHRONIZE, 0, wide.as_ptr());
            if handle != 0 {
                let _ = CloseHandle(handle);
                true
            } else {
                false
            }
        }
    }

    pub fn terminate_pid(pid: u32) {
        if pid <= 4 {
            return;
        }
        unsafe {
            let proc_h = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if proc_h != 0 && proc_h != INVALID_HANDLE_VALUE {
                let _ = TerminateProcess(proc_h, 0);
                let _ = CloseHandle(proc_h);
            }
        }
    }

    pub struct ProcInfo {
        pub exe_name_lc: String,
        pub full_path_lc: String,
    }

    pub fn list_running_processes(target_names: &std::collections::HashSet<String>) -> Vec<ProcInfo> {
        let mut out = Vec::new();
        if target_names.is_empty() {
            return out;
        }
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == 0 || snap == INVALID_HANDLE_VALUE {
                return out;
            }
            let mut pe: PROCESSENTRY32W = std::mem::zeroed();
            pe.dw_size = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            if Process32FirstW(snap, &mut pe) != 0 {
                loop {
                    let len = pe.sz_exe_file.iter().position(|&c| c == 0).unwrap_or(260);
                    let exe_name = OsString::from_wide(&pe.sz_exe_file[..len])
                        .to_string_lossy()
                        .to_ascii_lowercase();
                    if target_names.contains(&exe_name) {
                        let mut full_path_lc = String::new();
                        if pe.th32_process_id > 4 {
                            let proc_h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pe.th32_process_id);
                            if proc_h != 0 && proc_h != INVALID_HANDLE_VALUE {
                                let mut buf = [0u16; 512];
                                let mut size = buf.len() as u32;
                                if QueryFullProcessImageNameW(proc_h, 0, buf.as_mut_ptr(), &mut size) != 0 {
                                    full_path_lc = OsString::from_wide(&buf[..size as usize])
                                        .to_string_lossy()
                                        .replace('/', "\\")
                                        .to_ascii_lowercase();
                                }
                                let _ = CloseHandle(proc_h);
                            }
                        }
                        out.push(ProcInfo {
                            exe_name_lc: exe_name,
                            full_path_lc,
                        });
                    }
                    if Process32NextW(snap, &mut pe) == 0 {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
        out
    }

    fn collect_process_tree_pids(root_pid: u32) -> Vec<u32> {
        let mut tree = vec![root_pid];
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == 0 || snap == INVALID_HANDLE_VALUE {
                return tree;
            }
            let mut edges: Vec<(u32, u32)> = Vec::new();
            let mut pe: PROCESSENTRY32W = std::mem::zeroed();
            pe.dw_size = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            if Process32FirstW(snap, &mut pe) != 0 {
                loop {
                    edges.push((pe.th32_process_id, pe.th32_parent_process_id));
                    if Process32NextW(snap, &mut pe) == 0 {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);

            let mut idx = 0usize;
            while idx < tree.len() {
                let cur = tree[idx];
                idx += 1;
                for &(pid, ppid) in &edges {
                    if ppid == cur && pid != 0 && !tree.contains(&pid) {
                        tree.push(pid);
                    }
                }
            }
        }
        tree
    }

    fn apply_eco_qos_handle(proc_h: isize, enable: bool) {
        let state = PROCESS_POWER_THROTTLING_STATE {
            version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
            control_mask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
            state_mask: if enable { PROCESS_POWER_THROTTLING_EXECUTION_SPEED } else { 0 },
        };
        unsafe {
            let _ = SetProcessInformation(
                proc_h,
                PROCESS_POWER_THROTTLING_CLASS,
                (&state as *const PROCESS_POWER_THROTTLING_STATE).cast(),
                std::mem::size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32,
            );
        }
    }

    pub fn set_current_process_eco_qos(enable: bool) {
        unsafe {
            apply_eco_qos_handle(GetCurrentProcess(), enable);
        }
    }

    /// Toggles Windows 11 Efficiency Mode (EcoQoS) across Novium and its WebView2 child tree.
    pub fn set_process_tree_eco_qos(enable: bool) {
        for pid in collect_process_tree_pids(std::process::id()) {
            unsafe {
                let proc_h = OpenProcess(PROCESS_SET_INFORMATION, 0, pid);
                if proc_h != 0 && proc_h != INVALID_HANDLE_VALUE {
                    apply_eco_qos_handle(proc_h, enable);
                    let _ = CloseHandle(proc_h);
                }
            }
        }
    }

    /// Trims unused standby pages from the app process and its WebView2 child tree on idle.
    pub fn trim_process_tree_working_set() {
        for pid in collect_process_tree_pids(std::process::id()) {
            unsafe {
                let proc_h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA, 0, pid);
                if proc_h != 0 && proc_h != INVALID_HANDLE_VALUE {
                    let _ = K32EmptyWorkingSet(proc_h);
                    let _ = CloseHandle(proc_h);
                }
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win32_procs {
    use std::collections::HashSet;
    use std::path::Path;
    use std::process::Command;

    pub struct ProcInfo {
        pub exe_name_lc: String,
        pub full_path_lc: String,
    }

    pub fn list_running_processes(target_names: &HashSet<String>) -> Vec<ProcInfo> {
        let mut out = Vec::new();

        #[cfg(target_os = "linux")]
        {
            if let Ok(entries) = std::fs::read_dir("/proc") {
                for entry in entries.flatten() {
                    let fname = entry.file_name();
                    let pid_str = fname.to_string_lossy();
                    if !pid_str.chars().all(|c| c.is_ascii_digit()) {
                        continue;
                    }
                    let proc_dir = entry.path();
                    let comm_lc = std::fs::read_to_string(proc_dir.join("comm"))
                        .map(|s| s.trim().to_ascii_lowercase())
                        .unwrap_or_default();
                    let exe_path = std::fs::read_link(proc_dir.join("exe"))
                        .map(|p| p.to_string_lossy().to_ascii_lowercase())
                        .unwrap_or_default();
                    let exe_base = Path::new(&exe_path)
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or(&comm_lc)
                        .to_ascii_lowercase();

                    // Also inspect /proc/<pid>/cmdline so Proton/Wine `.exe` games match cleanly.
                    let mut candidates: Vec<(String, String)> = Vec::new();
                    if !exe_base.is_empty() {
                        candidates.push((exe_base, exe_path.clone()));
                    } else if !comm_lc.is_empty() {
                        candidates.push((comm_lc.clone(), exe_path.clone()));
                    }
                    if let Ok(raw_cmd) = std::fs::read(proc_dir.join("cmdline")) {
                        for part in raw_cmd.split(|&b| b == 0) {
                            if part.is_empty() {
                                continue;
                            }
                            let token = String::from_utf8_lossy(part).trim().to_string();
                            let norm = token.replace('\\', "/");
                            if let Some(base) = Path::new(&norm).file_name().and_then(|n| n.to_str()) {
                                let base_lc = base.to_ascii_lowercase();
                                if base_lc.ends_with(".exe") || target_names.contains(&base_lc) {
                                    candidates.push((base_lc, norm.to_ascii_lowercase()));
                                }
                            }
                        }
                    }

                    for (name_lc, full_lc) in candidates {
                        if target_names.is_empty() || target_names.contains(&name_lc) {
                            out.push(ProcInfo {
                                exe_name_lc: name_lc,
                                full_path_lc: full_lc,
                            });
                            break;
                        }
                    }
                }
            }
        }

        #[cfg(target_os = "macos")]
        {
            if let Ok(output) = Command::new("ps").args(["-axo", "comm="]).output() {
                if output.status.success() {
                    let text = String::from_utf8_lossy(&output.stdout);
                    for line in text.lines() {
                        let full = line.trim();
                        if full.is_empty() {
                            continue;
                        }
                        let base = Path::new(full)
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or(full)
                            .to_ascii_lowercase();
                        if target_names.is_empty() || target_names.contains(&base) {
                            out.push(ProcInfo {
                                exe_name_lc: base,
                                full_path_lc: full.to_ascii_lowercase(),
                            });
                        }
                    }
                }
            }
        }

        #[cfg(not(any(target_os = "linux", target_os = "macos")))]
        let _ = target_names;

        out
    }

    pub fn set_current_process_eco_qos(_enable: bool) {}

    pub fn set_process_tree_eco_qos(_enable: bool) {}

    pub fn trim_process_tree_working_set() {}

    pub struct NamedMutex;

    pub fn acquire_named_mutex(_name: &str) -> Option<NamedMutex> {
        Some(NamedMutex)
    }

    pub fn is_named_mutex_held(_name: &str) -> bool {
        false
    }

    pub fn terminate_pid(pid: u32) {
        if pid == 0 {
            return;
        }
        let _ = Command::new("kill").args(["-TERM", &pid.to_string()]).status();
    }
}

fn match_running_config<'a>(configs: &'a [Value], procs: &[win32_procs::ProcInfo]) -> Option<&'a Value> {
    for cfg in configs {
        if cfg["blacklisted"].as_bool() == Some(true) {
            continue;
        }
        let exe_cfg = cfg["executable"]
            .as_str()
            .unwrap_or("")
            .trim()
            .replace('/', "\\")
            .to_ascii_lowercase();
        let proc_cfg = cfg["process_name"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if exe_cfg.is_empty() && proc_cfg.is_empty() {
            continue;
        }
        let exe_base = Path::new(&exe_cfg)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();

        let matched = procs.iter().any(|p| {
            (!exe_cfg.is_empty() && !p.full_path_lc.is_empty() && p.full_path_lc == exe_cfg)
                || (!proc_cfg.is_empty() && p.exe_name_lc == proc_cfg)
                || (!exe_base.is_empty() && p.exe_name_lc == exe_base)
        });
        if matched {
            return Some(cfg);
        }
    }
    None
}

fn collect_target_exe_names(configs: &[Value]) -> HashSet<String> {
    let mut names = HashSet::new();
    for cfg in configs {
        if cfg["blacklisted"].as_bool() == Some(true) {
            continue;
        }
        let exe_cfg = cfg["executable"]
            .as_str()
            .unwrap_or("")
            .trim()
            .replace('/', "\\")
            .to_ascii_lowercase();
        if let Some(base) = Path::new(&exe_cfg).file_name().and_then(|n| n.to_str()) {
            if !base.is_empty() {
                names.insert(base.to_string());
            }
        }
        let proc_cfg = cfg["process_name"].as_str().unwrap_or("").trim().to_ascii_lowercase();
        if !proc_cfg.is_empty() {
            names.insert(proc_cfg);
        }
    }
    names
}

pub fn trim_process_tree_working_set() {
    win32_procs::trim_process_tree_working_set();
}

fn is_main_window_minimized_or_hidden(app: &AppHandle) -> bool {
    match app.get_webview_window(crate::window_mgr::MAIN_WINDOW_LABEL) {
        None => true,
        Some(win) => win.is_minimized().unwrap_or(false) || !win.is_visible().unwrap_or(true),
    }
}

pub fn sync_window_power_state(app: &AppHandle) {
    let hidden_or_min = is_main_window_minimized_or_hidden(app);
    let gen = BLUR_TRIM_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    MAIN_WINDOW_FOCUSED.store(!hidden_or_min, Ordering::SeqCst);
    if !hidden_or_min {
        std::thread::spawn(move || {
            win32_procs::set_process_tree_eco_qos(false);
        });
    } else {
        std::thread::spawn(move || {
            win32_procs::set_process_tree_eco_qos(true);
            std::thread::sleep(Duration::from_secs(3));
            if !MAIN_WINDOW_FOCUSED.load(Ordering::SeqCst)
                && BLUR_TRIM_GEN.load(Ordering::SeqCst) == gen
            {
                win32_procs::trim_process_tree_working_set();
            }
        });
    }
}

pub fn on_main_window_focus_changed(app: &AppHandle, focused: bool) {
    if focused {
        MAIN_WINDOW_FOCUSED.store(true, Ordering::SeqCst);
        BLUR_TRIM_GEN.fetch_add(1, Ordering::SeqCst);
        std::thread::spawn(move || {
            win32_procs::set_process_tree_eco_qos(false);
        });
    } else {
        sync_window_power_state(app);
    }
}

fn should_trim_idle_window(app: &AppHandle) -> bool {
    match app.get_webview_window(crate::window_mgr::MAIN_WINDOW_LABEL) {
        None => true,
        Some(win) => {
            win.is_minimized().unwrap_or(false)
                || !win.is_visible().unwrap_or(true)
                || !win.is_focused().unwrap_or(true)
        }
    }
}

pub fn spawn_background_watchers(app: AppHandle) {
    std::thread::spawn(move || {
        // Give initial startup 3s before beginning background scans.
        std::thread::sleep(Duration::from_secs(3));
        win32_procs::trim_process_tree_working_set();

        let boot_started = Instant::now();
        let mut post_hydration_trimmed = false;
        let mut active_name: Option<String> = None;
        let mut session_tick = Instant::now();
        let mut epic_poll_tick = Instant::now();
        let mut configs_refresh_tick = Instant::now() - Duration::from_secs(60);
        let mut save_roots_tick = Instant::now();
        let mut last_save_roots_sig: Option<Vec<String>> = None;
        let mut trim_tick = Instant::now();
        let mut cached_configs: Vec<Value> = Vec::new();
        let mut cached_target_names: HashSet<String> = HashSet::new();
        let mut known_earned_by_cfg: HashMap<String, HashSet<String>> = HashMap::new();

        loop {
            std::thread::sleep(Duration::from_millis(3000));

            if !post_hydration_trimmed && boot_started.elapsed() >= Duration::from_secs(9) {
                post_hydration_trimmed = true;
                if is_main_window_minimized_or_hidden(&app) {
                    win32_procs::set_process_tree_eco_qos(true);
                    win32_procs::trim_process_tree_working_set();
                }
            }

            for (reset_cfg, reset_keys) in take_reset_baseline_keys() {
                if let Some(set) = known_earned_by_cfg.get_mut(&reset_cfg) {
                    for k in reset_keys {
                        set.remove(&k);
                    }
                }
            }

            let Some(state) = app.try_state::<AppState>() else {
                break;
            };
            let prefs = match state.prefs.lock() {
                Ok(g) => g.clone(),
                Err(_) => continue,
            };
            if prefs.get("disableProcessNameWatcher").and_then(Value::as_bool) == Some(true) {
                crate::commands::media_capture::set_recorder_game_active(false);
                crate::commands::media_capture::sync_recorder_state(&state.paths, &prefs);
                if trim_tick.elapsed() >= Duration::from_secs(45) {
                    trim_tick = Instant::now();
                    if should_trim_idle_window(&app) {
                        win32_procs::trim_process_tree_working_set();
                    }
                }
                continue;
            }
            if configs_refresh_tick.elapsed() >= Duration::from_secs(30) || cached_configs.is_empty() {
                if let Ok(c) = load_configs_from(&state.paths, &prefs) {
                    let active_names: HashSet<String> = c
                        .iter()
                        .filter_map(|cfg| cfg.get("name").and_then(Value::as_str).map(str::to_string))
                        .collect();
                    known_earned_by_cfg.retain(|k, _| active_names.contains(k));
                    cached_target_names = collect_target_exe_names(&c);
                    cached_configs = c;
                    configs_refresh_tick = Instant::now();
                }
            }
            let procs = win32_procs::list_running_processes(&cached_target_names);
            let matched = match_running_config(&cached_configs, &procs).cloned();

            match (&active_name, matched) {
                (None, Some(cfg)) => {
                    let name = cfg["name"].as_str().unwrap_or("").to_string();
                    if name.is_empty() {
                        continue;
                    }
                    active_name = Some(name.clone());
                    session_tick = Instant::now();
                    crate::commands::system_data::append_app_log(
                        &state.paths.logs_dir,
                        "INFO",
                        &format!(
                            "Game detected: \"{}\" (platform={})",
                            name,
                            cfg["platform"].as_str().unwrap_or("unknown")
                        ),
                    );
                    crate::commands::media_capture::set_recorder_game_active(true);
                    crate::commands::media_capture::sync_recorder_state(&state.paths, &prefs);

                    if let Ok(mut guard) = state.active_config.lock() {
                        *guard = Some(name.clone());
                    }
                    let _ = app.emit("auto-select-config", json!({ "configName": name, "config": cfg }));

                    if prefs.get("minimizeToTrayOnPlay").and_then(Value::as_bool) == Some(true) {
                        window_mgr::schedule_destroy_main_window(&app);
                    }

                    if prefs.get("disablePlaytime").and_then(Value::as_bool) != Some(true) {
                        let artwork = resolve_dashboard_artwork(&state.paths, &prefs, &name).unwrap_or_default();
                        let header_url = artwork["header"]["url"].as_str().unwrap_or("").to_string();
                        let disp = cfg["displayName"].as_str().unwrap_or(&name);
                        dispatch_notification_from_backend(
                            &app,
                            &state,
                            "playtime",
                            json!({
                                "displayName": disp,
                                "description": "Now Playing",
                                "headerUrl": header_url,
                                "configName": name,
                            }),
                        );
                    }

                    if let Ok(saved) = read_saved_achievements(&state.paths, &prefs, &name, None) {
                        let set: HashSet<String> = saved["achievements"]
                            .as_object()
                            .map(|m| {
                                m.iter()
                                    .filter(|(_, v)| v.get("earned").and_then(Value::as_bool) == Some(true))
                                    .map(|(k, _)| k.clone())
                                    .collect()
                            })
                            .unwrap_or_default();
                        known_earned_by_cfg.insert(name, set);
                    }
                }
                (Some(prev_name), None) => {
                    let elapsed = session_tick.elapsed().as_millis() as u64;
                    if elapsed >= 2000 && prefs.get("disablePlaytime").and_then(Value::as_bool) != Some(true) {
                        if let Ok((total_ms, updated_at)) = accumulate_playtime_ms(&state.paths, prev_name, elapsed) {
                            let _ = app.emit(
                                "playtime:update",
                                json!({ "configName": prev_name, "totalMs": total_ms, "updatedAt": updated_at }),
                            );
                            let _ = app.emit(
                                "playtime:last-played-updated",
                                json!({ "configName": prev_name, "lastPlayedAt": updated_at, "updatedAt": updated_at }),
                            );
                        }
                    }
                    crate::commands::system_data::append_app_log(
                        &state.paths.logs_dir,
                        "INFO",
                        &format!("Game exited: \"{prev_name}\"; running exit save backup if enabled."),
                    );
                    let app_for_backup = app.clone();
                    let paths_for_backup = state.paths.clone();
                    let prev_for_backup = prev_name.clone();
                    let prefs_for_backup = prefs.clone();
                    std::thread::spawn(move || {
                        crate::commands::save_backups::backup_game_on_exit(
                            &app_for_backup,
                            &paths_for_backup,
                            &prev_for_backup,
                            &prefs_for_backup,
                        );
                    });
                    active_name = None;
                    crate::commands::media_capture::set_recorder_game_active(false);
                    crate::commands::media_capture::sync_recorder_state(&state.paths, &prefs);
                }
                (Some(cur_name), Some(cfg)) => {
                    let same = cfg["name"].as_str() == Some(cur_name.as_str());
                    if !same {
                        active_name = None;
                        continue;
                    }
                    // Periodically flush playtime and poll Epic Official achievements (every 30s)
                    let elapsed = session_tick.elapsed().as_millis() as u64;
                    if elapsed >= 30_000 {
                        if prefs.get("disablePlaytime").and_then(Value::as_bool) != Some(true) {
                            if let Ok((total_ms, updated_at)) = accumulate_playtime_ms(&state.paths, cur_name, elapsed) {
                                session_tick = Instant::now();
                                let _ = app.emit(
                                    "playtime:update",
                                    json!({ "configName": cur_name, "totalMs": total_ms, "updatedAt": updated_at }),
                                );
                                let _ = app.emit(
                                    "playtime:last-played-updated",
                                    json!({ "configName": cur_name, "lastPlayedAt": updated_at, "updatedAt": updated_at }),
                                );
                            }
                        } else {
                            session_tick = Instant::now();
                        }
                    }

                    let platform_lc = cfg["platform"].as_str().unwrap_or("").trim().to_ascii_lowercase();
                    if platform_lc == "epic-official" && epic_poll_tick.elapsed() >= Duration::from_secs(30) {
                        epic_poll_tick = Instant::now();
                        let schema_arr = read_achievement_data(&state.paths, &prefs, cur_name, None)
                            .ok()
                            .and_then(|v| v.get("achievements").and_then(Value::as_array).cloned())
                            .unwrap_or_default();
                        let _ = tauri::async_runtime::block_on(
                            crate::commands::epic::sync_epic_achievements_for_config(
                                &state.paths,
                                &prefs,
                                &cfg,
                                &schema_arr,
                            ),
                        );
                    }

                    // Check live achievement unlocks vs known baseline
                    if let Ok(saved) = read_saved_achievements(&state.paths, &prefs, cur_name, None) {
                        if let Some(saved_obj) = saved["achievements"].as_object() {
                            let baseline = known_earned_by_cfg.entry(cur_name.clone()).or_default();
                            let mut newly_unlocked: Vec<(String, Value)> = Vec::new();
                            for (ach_key, entry) in saved_obj {
                                if entry.get("earned").and_then(Value::as_bool) == Some(true)
                                    && !baseline.contains(ach_key)
                                {
                                    baseline.insert(ach_key.clone());
                                    newly_unlocked.push((ach_key.clone(), entry.clone()));
                                }
                            }
                            if !newly_unlocked.is_empty() {
                                let platform = cfg["platform"].as_str().unwrap_or("steam");
                                let acct_id = resolve_scoped_account_id(&prefs, None, platform);
                                let mut patch = Map::new();
                                for (k, v) in &newly_unlocked {
                                    patch.insert(k.clone(), v.clone());
                                }
                                let _ = write_ach_cache_snapshot(
                                    &state.paths,
                                    cur_name,
                                    platform,
                                    &acct_id,
                                    &patch,
                                );

                                let schema_data = read_achievement_data(&state.paths, &prefs, cur_name, None)
                                    .unwrap_or_else(|_| json!({ "achievements": [], "config_path": "" }));
                                let cfg_path_str = schema_data["config_path"].as_str().unwrap_or("");
                                let schema_arr = schema_data["achievements"].as_array().cloned().unwrap_or_default();

                                if let Some(Value::Object(summary_map)) =
                                    crate::commands::dashboard::refresh_summary_entries_on_disk(
                                        &state.paths,
                                        &prefs,
                                        &[cur_name.to_string()],
                                    )
                                {
                                    if let Some(entry) = summary_map.get(cur_name) {
                                        let _ = app.emit(
                                            "dashboard:summary-updated",
                                            json!({ "entries": { cur_name: entry } }),
                                        );
                                    }
                                }

                                let _ = app.emit("refresh-achievements-table", json!({ "configName": cur_name }));
                                let _ = app.emit("configs:changed", json!({ "configName": cur_name }));

                                let pref_lang = prefs
                                    .get("language")
                                    .and_then(Value::as_str)
                                    .unwrap_or("english");
                                for (ach_key, _) in &newly_unlocked {
                                    let meta = schema_arr.iter().find(|a| {
                                        ["name", "apiname", "apiName", "id"]
                                            .iter()
                                            .any(|fld| a.get(*fld).and_then(Value::as_str) == Some(ach_key.as_str()))
                                    });
                                    let disp = meta
                                        .and_then(|m| extract_localized_schema_text(m.get("displayName"), pref_lang))
                                        .unwrap_or(ach_key.as_str());
                                    let desc = meta
                                        .and_then(|m| extract_localized_schema_text(m.get("description"), pref_lang))
                                        .unwrap_or("");
                                    let icon_rel = meta
                                        .and_then(|m| m.get("icon").or_else(|| m.get("icongray")).or_else(|| m.get("icon_gray")).and_then(Value::as_str))
                                        .unwrap_or("");
                                    let icon_url = resolve_icon_url_from(Some(cfg_path_str), Some(icon_rel));
                                    let rarity_pct = meta.and_then(|m| m.get("rarity").and_then(Value::as_f64));
                                    let is_rare = rarity_pct.is_some_and(|p| p <= 10.0);
                                    let kind = if is_rare { "rare" } else { "normal" };
                                    crate::commands::system_data::append_app_log(
                                        &state.paths.logs_dir,
                                        "INFO",
                                        &format!(
                                            "Achievement unlocked in \"{}\": {} ({}) [kind={}]",
                                            cur_name, ach_key, disp, kind
                                        ),
                                    );

                                    let _ = app.emit(
                                        "new-achievement",
                                        json!({
                                            "configName": cur_name,
                                            "name": ach_key,
                                            "displayName": disp,
                                            "description": desc,
                                        }),
                                    );
                                    let artwork = resolve_dashboard_artwork(&state.paths, &prefs, cur_name).unwrap_or_default();
                                    let header_url = artwork["header"]["url"].as_str().unwrap_or("").to_string();
                                    let cover_url = artwork["cover"]["url"].as_str().unwrap_or("").to_string();
                                    let game_icon_url = if !cover_url.is_empty() {
                                        cover_url
                                    } else {
                                        header_url.clone()
                                    };
                                    dispatch_notification_from_backend(
                                        &app,
                                        &state,
                                        kind,
                                        json!({
                                            "name": ach_key,
                                            "displayName": disp,
                                            "description": desc,
                                            "iconPath": icon_url,
                                            "headerPath": header_url,
                                            "gameIconPath": game_icon_url,
                                            "isRare": is_rare,
                                            "rarityPct": rarity_pct,
                                            "platform": platform,
                                            "configName": cur_name,
                                            "captureUnlock": true,
                                            "testPreset": false,
                                        }),
                                    );
                                }
                            }
                        }
                    }
                }
                (None, None) => {
                    crate::commands::media_capture::set_recorder_game_active(false);
                    crate::commands::media_capture::sync_recorder_state(&state.paths, &prefs);
                    if trim_tick.elapsed() >= Duration::from_secs(45) {
                        trim_tick = Instant::now();
                        if should_trim_idle_window(&app) {
                            win32_procs::trim_process_tree_working_set();
                        }
                    }
                    if save_roots_tick.elapsed() >= Duration::from_secs(45) {
                        save_roots_tick = Instant::now();
                        let save_dirs = [
                            std::path::PathBuf::from(r"C:\Users\Public\Documents\Steam\RUNE"),
                            std::path::PathBuf::from(r"C:\Users\Public\Documents\OnlineFix"),
                            dirs::config_dir().map(|d| d.join("GSE Saves")).unwrap_or_default(),
                            dirs::config_dir().map(|d| d.join("Goldberg SteamEmu Saves")).unwrap_or_default(),
                        ];
                        let mut sig: Vec<String> = Vec::new();
                        for (idx, dir) in save_dirs.iter().enumerate() {
                            if !dir.as_os_str().is_empty() && dir.is_dir() {
                                if let Ok(rd) = std::fs::read_dir(dir) {
                                    for entry in rd.flatten() {
                                        sig.push(format!("{idx}:{}", entry.file_name().to_string_lossy().to_ascii_lowercase()));
                                    }
                                }
                            }
                        }
                        sig.sort();
                        if let Some(prev) = &last_save_roots_sig {
                            if prev != &sig {
                                let app_clone = app.clone();
                                tauri::async_runtime::spawn(async move {
                                    crate::commands::folders::sync_unofficial_games_background(app_clone).await;
                                });
                            }
                        }
                        last_save_roots_sig = Some(sig);
                    }
                }
            }
        }
    });
}

fn extract_localized_schema_text<'a>(val: Option<&'a Value>, lang: &str) -> Option<&'a str> {
    let val = val?;
    if let Some(s) = val.as_str().map(str::trim).filter(|s| !s.is_empty()) {
        return Some(s);
    }
    let obj = val.as_object()?;
    let lang_lc = lang.trim().to_ascii_lowercase();
    if !lang_lc.is_empty() {
        if let Some(s) = obj
            .get(&lang_lc)
            .or_else(|| obj.iter().find(|(k, _)| k.eq_ignore_ascii_case(&lang_lc)).map(|(_, v)| v))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Some(s);
        }
    }
    if let Some(s) = obj
        .get("english")
        .or_else(|| obj.iter().find(|(k, _)| k.eq_ignore_ascii_case("english")).map(|(_, v)| v))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(s);
    }
    obj.values()
        .find_map(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()))
}

pub const MAIN_APP_MUTEX_NAME: &str = "Local\\NoviumMainAppMutex";
pub const GAME_WATCHER_MUTEX_NAME: &str = "Local\\NoviumGameWatcherMutex";

pub fn acquire_main_app_mutex() -> Option<win32_procs::NamedMutex> {
    win32_procs::acquire_named_mutex(MAIN_APP_MUTEX_NAME)
}

pub fn is_game_watcher_running() -> bool {
    win32_procs::is_named_mutex_held(GAME_WATCHER_MUTEX_NAME)
}

pub fn terminate_pid_if_alive(pid: u32) {
    win32_procs::terminate_pid(pid);
}

pub fn run_headless_game_watcher(live_appdata: bool) {
    let Some(_watcher_guard) = win32_procs::acquire_named_mutex(GAME_WATCHER_MUTEX_NAME) else {
        return;
    };
    win32_procs::set_current_process_eco_qos(true);

    let roaming_dir = dirs::config_dir()
        .or_else(|| std::env::var_os("APPDATA").map(std::path::PathBuf::from))
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    let paths = crate::paths::resolve_app_paths(std::path::PathBuf::from("."), roaming_dir, live_appdata);
    let pid_path = paths.write_user_data_dir.join("game-watcher.pid");
    let _ = std::fs::create_dir_all(&paths.write_user_data_dir);
    let _ = std::fs::write(&pid_path, std::process::id().to_string());
    crate::commands::system_data::append_app_log(
        &paths.logs_dir,
        "INFO",
        "Headless game watcher started.",
    );

    let mut cached_configs: Vec<Value> = Vec::new();
    let mut cached_target_names: HashSet<String> = HashSet::new();
    let mut refresh_tick = Instant::now() - Duration::from_secs(60);

    loop {
        if win32_procs::is_named_mutex_held(MAIN_APP_MUTEX_NAME) {
            std::thread::sleep(Duration::from_millis(3000));
            continue;
        }

        let prefs = crate::commands::read_json_safe(&paths.preferences_write_path)
            .or_else(|| crate::commands::read_json_safe(&paths.preferences_read_path))
            .unwrap_or_else(|| json!({}));

        if prefs.get("launchOnGameStart").and_then(Value::as_bool) == Some(false)
            && !crate::commands::system_data::startup_get_launch_on_game_start()
        {
            break;
        }

        if refresh_tick.elapsed() >= Duration::from_secs(30) || cached_configs.is_empty() {
            if let Ok(cfgs) = load_configs_from(&paths, &prefs) {
                cached_target_names = collect_target_exe_names(&cfgs);
                cached_configs = cfgs;
                refresh_tick = Instant::now();
            }
        }

        if !cached_target_names.is_empty() {
            let procs = win32_procs::list_running_processes(&cached_target_names);
            if match_running_config(&cached_configs, &procs).is_some() {
                if let Ok(exe) = std::env::current_exe() {
                    let mut cmd = std::process::Command::new(exe);
                    cmd.arg("--start-in-tray").arg("--launched-by-game");
                    if live_appdata {
                        cmd.arg("--live-appdata");
                    }
                    #[cfg(target_os = "windows")]
                    {
                        use std::os::windows::process::CommandExt;
                        cmd.creation_flags(0x0800_0000);
                    }
                    let _ = cmd.spawn();
                    std::thread::sleep(Duration::from_secs(8));
                    continue;
                }
            }
        }

        std::thread::sleep(Duration::from_millis(3000));
    }

    let _ = std::fs::remove_file(&pid_path);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_localized_schema_text_handles_strings_and_maps() {
        let str_val = json!("Plain Title");
        assert_eq!(
            extract_localized_schema_text(Some(&str_val), "english"),
            Some("Plain Title")
        );

        let map_val = json!({
            "english": "The Blade's Thirst",
            "french": "La Soif de la Lame"
        });
        assert_eq!(
            extract_localized_schema_text(Some(&map_val), "french"),
            Some("La Soif de la Lame")
        );
        assert_eq!(
            extract_localized_schema_text(Some(&map_val), "japanese"),
            Some("The Blade's Thirst")
        );
        assert_eq!(extract_localized_schema_text(None, "english"), None);
    }
}
