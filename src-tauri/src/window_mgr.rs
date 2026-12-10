use std::sync::atomic::Ordering;

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::app_state::AppState;

pub const MAIN_WINDOW_LABEL: &str = "main";
const MAIN_WINDOW_TITLE: &str = "Achievements";
const MAIN_WINDOW_WIDTH: f64 = 1200.0;
const MAIN_WINDOW_HEIGHT: f64 = 760.0;
const MAIN_WINDOW_MIN_WIDTH: f64 = 900.0;
const MAIN_WINDOW_MIN_HEIGHT: f64 = 620.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayAction {
    Open,
    Hide,
    Exit,
}

pub fn parse_tray_action(action: &str) -> Option<TrayAction> {
    match action.trim().to_ascii_lowercase().as_str() {
        "open" => Some(TrayAction::Open),
        "hide" => Some(TrayAction::Hide),
        "exit" => Some(TrayAction::Exit),
        _ => None,
    }
}

pub fn ensure_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(window);
    }

    let window = WebviewWindowBuilder::new(
        app,
        MAIN_WINDOW_LABEL,
        WebviewUrl::App("index.html".into()),
    )
    .title(MAIN_WINDOW_TITLE)
    .inner_size(MAIN_WINDOW_WIDTH, MAIN_WINDOW_HEIGHT)
    .min_inner_size(MAIN_WINDOW_MIN_WIDTH, MAIN_WINDOW_MIN_HEIGHT)
    .decorations(false)
    .transparent(false)
    .build()?;

    let _ = window.set_focus();
    Ok(window)
}

pub fn destroy_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = window.destroy();
    }
}

pub fn schedule_destroy_main_window(app: &AppHandle) {
    let app_handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        destroy_main_window(&app_handle);
    });
}

#[tauri::command]
pub fn minimize_window(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn maximize_window(window: WebviewWindow) -> Result<bool, String> {
    let currently_maximized = window.is_maximized().map_err(|e| e.to_string())?;
    if currently_maximized {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

pub fn should_close_to_tray(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .and_then(|state| {
            state
                .prefs
                .lock()
                .ok()
                .and_then(|prefs| prefs.get("closeToTray").and_then(serde_json::Value::as_bool))
        })
        .unwrap_or(false)
}

#[tauri::command]
pub fn close_window(app: AppHandle) {
    if should_close_to_tray(&app) {
        schedule_destroy_main_window(&app);
        return;
    }
    if let Some(state) = app.try_state::<AppState>() {
        state.allow_exit.store(true, Ordering::SeqCst);
    }
    app.exit(0);
}

#[tauri::command]
pub fn tray_action(action: String, app: AppHandle) -> Result<(), String> {
    match parse_tray_action(&action) {
        Some(TrayAction::Open) => {
            ensure_main_window(&app).map_err(|e| e.to_string())?;
            Ok(())
        }
        Some(TrayAction::Hide) => {
            schedule_destroy_main_window(&app);
            Ok(())
        }
        Some(TrayAction::Exit) => {
            if let Some(state) = app.try_state::<AppState>() {
                state.allow_exit.store(true, Ordering::SeqCst);
            }
            app.exit(0);
            Ok(())
        }
        None => Err(format!("unknown tray action: {action}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_tray_action() {
        assert_eq!(parse_tray_action("open"), Some(TrayAction::Open));
        assert_eq!(parse_tray_action("HIDE"), Some(TrayAction::Hide));
        assert_eq!(parse_tray_action(" exit "), Some(TrayAction::Exit));
        assert_eq!(parse_tray_action("unknown"), None);
    }
}
