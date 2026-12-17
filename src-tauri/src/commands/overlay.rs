use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, LogicalPosition, Manager, Position, State, WebviewUrl, WebviewWindowBuilder};

use crate::app_state::AppState;
use crate::commands::configs::sanitize_config_name;

pub const OVERLAY_WINDOW_LABEL: &str = "overlay";
static HOTKEY_RUNNING: AtomicBool = AtomicBool::new(false);

pub fn open_or_toggle_overlay(app: &AppHandle, selected_config: Option<String>, force_show: bool) {
    if let Some(cfg) = selected_config.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(st) = app.try_state::<AppState>() {
            if let Ok(mut guard) = st.active_config.lock() {
                *guard = Some(sanitize_config_name(cfg));
            }
        }
    }

    if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        let is_vis = win.is_visible().unwrap_or(false);
        if is_vis && !force_show {
            let _ = win.emit("overlay:set-visible", json!({ "visible": false, "source": "toggle" }));
            let _ = win.hide();
        } else {
            let _ = win.show();
            let _ = win.set_focus();
            let active = selected_config.or_else(|| {
                app.try_state::<AppState>()
                    .and_then(|s| s.active_config.lock().ok().and_then(|g| g.clone()))
            });
            let _ = win.emit("load-overlay-data", active);
            let _ = win.emit("overlay:set-visible", json!({ "visible": true, "source": "toggle" }));
        }
        return;
    }

    let app_handle = app.clone();
    std::thread::spawn(move || {
        let (sx, sy, sw, sh) = app_handle
            .primary_monitor()
            .ok()
            .flatten()
            .map(|m| {
                let sf = m.scale_factor().max(1.0);
                let wa = m.work_area();
                (
                    wa.position.x as f64 / sf,
                    wa.position.y as f64 / sf,
                    wa.size.width as f64 / sf,
                    wa.size.height as f64 / sf,
                )
            })
            .unwrap_or((0.0, 0.0, 1280.0, 720.0));
        let w = (sw * 0.42).clamp(440.0, 720.0);
        let h = (sh * 0.72).clamp(480.0, 860.0);
        let x = sx + (sw - w) / 2.0;
        let y = sy + (sh - h) / 2.0;

        if let Ok(win) = WebviewWindowBuilder::new(
            &app_handle,
            OVERLAY_WINDOW_LABEL,
            WebviewUrl::App("overlay.html".into()),
        )
        .title("Novium Overlay")
        .inner_size(w, h)
        .position(x, y)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .build()
        {
            let active = selected_config.or_else(|| {
                app_handle
                    .try_state::<AppState>()
                    .and_then(|s| s.active_config.lock().ok().and_then(|g| g.clone()))
            });
            let _ = win.emit("load-overlay-data", active);
            let _ = win.emit("overlay:set-visible", json!({ "visible": true, "source": "open" }));
            let _ = win.set_focus();
        }
    });
}

#[tauri::command]
pub fn toggle_overlay(selected_config: Option<String>, app: AppHandle) {
    open_or_toggle_overlay(&app, selected_config, false);
}

#[tauri::command]
pub fn overlay_preview_opacity(value: Value, app: AppHandle) {
    let _ = app.emit("overlay:preview-opacity", value);
}

#[tauri::command]
pub fn overlay_preview_background_transparency(value: Value, app: AppHandle) {
    let _ = app.emit("overlay:preview-background-transparency", value);
}

#[tauri::command]
pub fn overlay_request_focus(app: AppHandle) {
    if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        let _ = win.show();
        let _ = win.set_focus();
        let _ = win.emit("overlay:set-visible", json!({ "visible": true, "source": "focus" }));
    }
}

#[tauri::command]
pub fn overlay_drag_region(_payload: Value) {}

#[tauri::command]
pub fn set_window_position(pos: Value, window: tauri::WebviewWindow) {
    if let (Some(x), Some(y)) = (
        pos.get("x").and_then(Value::as_f64),
        pos.get("y").and_then(Value::as_f64),
    ) {
        let _ = window.set_position(Position::Logical(LogicalPosition { x, y }));
    }
}

#[tauri::command]
pub fn ach_table_view_state(payload: Value, app: AppHandle, state: State<'_, AppState>) {
    if let Ok(mut guard) = state.ach_table_view_state.lock() {
        *guard = payload.clone();
    }
    let _ = app.emit("ach-table:view-state", payload);
}

#[tauri::command]
pub fn ach_table_get_view_state(state: State<'_, AppState>) -> Value {
    state
        .ach_table_view_state
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or(Value::Null)
}

#[tauri::command]
pub fn request_current_config(app: AppHandle, state: State<'_, AppState>) -> Value {
    let active = state.active_config.lock().ok().and_then(|g| g.clone());
    let visible = app
        .get_webview_window(OVERLAY_WINDOW_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(true);
    if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        let _ = win.emit("load-overlay-data", active.clone());
        if visible {
            let _ = win.emit("overlay:set-visible", json!({ "visible": true, "source": "onload" }));
        }
    }
    json!({ "configName": active, "visible": visible })
}

#[cfg(target_os = "windows")]
fn parse_hotkey(raw: &str) -> Option<(u32, u32)> {
    const MOD_ALT: u32 = 0x0001;
    const MOD_CTRL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;
    const MOD_WIN: u32 = 0x0008;

    let mut mods = 0u32;
    let mut vk = 0u32;
    for part in raw.split('+').map(str::trim).filter(|s| !s.is_empty()) {
        match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => mods |= MOD_CTRL,
            "alt" => mods |= MOD_ALT,
            "shift" => mods |= MOD_SHIFT,
            "super" | "win" | "meta" | "command" => mods |= MOD_WIN,
            "tab" => vk = 0x09,
            "space" => vk = 0x20,
            "insert" => vk = 0x2D,
            "home" => vk = 0x24,
            "end" => vk = 0x23,
            "\\" | "backslash" => vk = 0xDC,
            k if k.starts_with('f') && k.len() <= 3 => {
                if let Ok(n) = k[1..].parse::<u32>() {
                    if (1..=24).contains(&n) {
                        vk = 0x6F + n;
                    }
                }
            }
            k if k.len() == 1 => {
                let ch = k.as_bytes()[0].to_ascii_uppercase();
                if ch.is_ascii_alphanumeric() {
                    vk = ch as u32;
                }
            }
            _ => {}
        }
    }
    if vk == 0 {
        None
    } else {
        Some((mods, vk))
    }
}

#[cfg(target_os = "windows")]
mod win32_hotkey {
    use std::ffi::c_void;

    #[repr(C)]
    pub struct MSG {
        pub hwnd: *mut c_void,
        pub message: u32,
        pub w_param: usize,
        pub l_param: isize,
        pub time: u32,
        pub pt_x: i32,
        pub pt_y: i32,
    }

    pub const WM_HOTKEY: u32 = 0x0312;

    unsafe extern "system" {
        pub fn RegisterHotKey(hwnd: *mut c_void, id: i32, fs_modifiers: u32, vk: u32) -> i32;
        pub fn UnregisterHotKey(hwnd: *mut c_void, id: i32) -> i32;
        pub fn PeekMessageW(
            lp_msg: *mut MSG,
            hwnd: *mut c_void,
            w_msg_filter_min: u32,
            w_msg_filter_max: u32,
            w_remove_msg: u32,
        ) -> i32;
    }
}

pub fn spawn_overlay_hotkey_listener(app: AppHandle, shortcut: &str) {
    #[cfg(target_os = "windows")]
    {
        let Some((mods, vk)) = parse_hotkey(shortcut) else {
            return;
        };
        if HOTKEY_RUNNING.swap(true, Ordering::SeqCst) {
            return;
        }
        std::thread::spawn(move || unsafe {
            if win32_hotkey::RegisterHotKey(std::ptr::null_mut(), 1, mods, vk) == 0 {
                HOTKEY_RUNNING.store(false, Ordering::SeqCst);
                return;
            }
            let mut msg: win32_hotkey::MSG = std::mem::zeroed();
            while HOTKEY_RUNNING.load(Ordering::Relaxed) {
                while win32_hotkey::PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, 1) != 0 {
                    if msg.message == win32_hotkey::WM_HOTKEY {
                        open_or_toggle_overlay(&app, None, false);
                        let _ = app.emit("toggle-overlay-shortcut", json!({ "source": "hotkey" }));
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(60));
            }
            let _ = win32_hotkey::UnregisterHotKey(std::ptr::null_mut(), 1);
        });
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, shortcut);
    }
}

#[tauri::command]
pub fn update_overlay_shortcut(shortcut: Option<String>, app: AppHandle) {
    HOTKEY_RUNNING.store(false, Ordering::SeqCst);
    if let Some(sc) = shortcut.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        std::thread::sleep(std::time::Duration::from_millis(80));
        spawn_overlay_hotkey_listener(app, sc);
    }
}
