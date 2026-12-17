use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Monitor, Position, Size, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::app_state::AppState;
use crate::commands::prefs::preferences_update;

pub const MAIN_WINDOW_LABEL: &str = "main";
pub const SPLASH_WINDOW_LABEL: &str = "splash";
const MAIN_WINDOW_TITLE: &str = "Novium";
const MAIN_WINDOW_WIDTH: f64 = 1200.0;
const MAIN_WINDOW_HEIGHT: f64 = 760.0;
const MAIN_WINDOW_MIN_WIDTH: f64 = 900.0;
const MAIN_WINDOW_MIN_HEIGHT: f64 = 620.0;
static MAIN_REVEALED: AtomicBool = AtomicBool::new(false);
static SPLASH_STARTED_AT: OnceLock<Instant> = OnceLock::new();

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

fn find_monitor_for_point(monitors: &[Monitor], x: f64, y: f64) -> Option<&Monitor> {
    monitors.iter().find(|m| {
        let sf = m.scale_factor().max(1.0);
        let wa = m.work_area();
        let mx = wa.position.x as f64 / sf;
        let my = wa.position.y as f64 / sf;
        let mw = wa.size.width as f64 / sf;
        let mh = wa.size.height as f64 / sf;
        x >= mx - 64.0 && x < mx + mw + 64.0 && y >= my - 64.0 && y < my + mh + 64.0
    })
}

fn clamp_bounds_to_work_area(
    req_x: Option<f64>,
    req_y: Option<f64>,
    req_w: f64,
    req_h: f64,
    wa_x: f64,
    wa_y: f64,
    wa_w: f64,
    wa_h: f64,
) -> (f64, f64, f64, f64) {
    let max_w = (wa_w - 24.0).max(MAIN_WINDOW_MIN_WIDTH);
    let max_h = (wa_h - 16.0).max(MAIN_WINDOW_MIN_HEIGHT);
    let width = req_w.clamp(MAIN_WINDOW_MIN_WIDTH, max_w);
    let height = req_h.clamp(MAIN_WINDOW_MIN_HEIGHT, max_h);
    let center_x = wa_x + ((wa_w - width) / 2.0).max(0.0);
    let center_y = wa_y + ((wa_h - height) / 2.0).max(0.0);
    let (Some(x), Some(y)) = (req_x, req_y) else {
        return (center_x.round(), center_y.round(), width.round(), height.round());
    };
    let fits_x = x >= wa_x && (x + width) <= (wa_x + wa_w);
    let fits_y = y >= wa_y && (y + height) <= (wa_y + wa_h);
    if !fits_x || !fits_y {
        return (center_x.round(), center_y.round(), width.round(), height.round());
    }
    (x.round(), y.round(), width.round(), height.round())
}

pub fn apply_main_window_prefs(window: &WebviewWindow, app: &AppHandle, show_if_not_tray: bool) {
    let prefs = app
        .try_state::<AppState>()
        .and_then(|s| s.prefs.lock().ok().map(|g| g.clone()))
        .unwrap_or_else(|| json!({}));

    let bounds = prefs.get("mainWindowBounds").and_then(Value::as_object);
    let req_w = bounds
        .and_then(|b| b.get("width"))
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n >= MAIN_WINDOW_MIN_WIDTH)
        .unwrap_or(MAIN_WINDOW_WIDTH);
    let req_h = bounds
        .and_then(|b| b.get("height"))
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n >= MAIN_WINDOW_MIN_HEIGHT)
        .unwrap_or(MAIN_WINDOW_HEIGHT);
    let req_x = bounds
        .and_then(|b| b.get("x"))
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite());
    let req_y = bounds
        .and_then(|b| b.get("y"))
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite());

    let monitors = app.available_monitors().unwrap_or_default();
    let target_mon = match (req_x, req_y) {
        (Some(x), Some(y)) => find_monitor_for_point(&monitors, x, y),
        _ => None,
    }
    .cloned()
    .or_else(|| app.primary_monitor().ok().flatten());

    if let Some(mon) = target_mon {
        let sf = mon.scale_factor().max(1.0);
        let wa = mon.work_area();
        let (x, y, width, height) = clamp_bounds_to_work_area(
            req_x,
            req_y,
            req_w,
            req_h,
            wa.position.x as f64 / sf,
            wa.position.y as f64 / sf,
            wa.size.width as f64 / sf,
            wa.size.height as f64 / sf,
        );
        let _ = window.set_size(Size::Logical(LogicalSize { width, height }));
        let _ = window.set_position(Position::Logical(LogicalPosition { x, y }));
    } else {
        let _ = window.set_size(Size::Logical(LogicalSize { width: req_w, height: req_h }));
        let _ = window.center();
    }

    let zoom = prefs
        .get("windowZoomFactor")
        .and_then(Value::as_f64)
        .filter(|z| z.is_finite() && *z >= 0.5 && *z <= 2.5)
        .unwrap_or(1.0);
    if (zoom - 1.0).abs() > 0.001 {
        let _ = window.set_zoom(zoom);
    }

    let start_maximized = prefs
        .get("startMaximized")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if start_maximized {
        let _ = window.maximize();
    }

    if show_if_not_tray {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn create_splash_window(app: &AppHandle) {
    if MAIN_REVEALED.load(Ordering::Acquire) || app.get_webview_window(SPLASH_WINDOW_LABEL).is_some() {
        return;
    }
    let _ = SPLASH_STARTED_AT.set(Instant::now());
    let theme = app
        .try_state::<AppState>()
        .and_then(|s| {
            s.prefs
                .lock()
                .ok()
                .and_then(|p| p.get("appTheme").and_then(Value::as_str).map(str::to_string))
        })
        .unwrap_or_else(|| "oled".to_string());
    let clean_theme: String = theme
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    let url = if clean_theme.is_empty() {
        "splash.html".to_string()
    } else {
        format!("splash.html?theme={clean_theme}")
    };
    let _ = WebviewWindowBuilder::new(app, SPLASH_WINDOW_LABEL, WebviewUrl::App(url.into()))
        .title("Novium")
        .inner_size(300.0, 320.0)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .center()
        .visible(true)
        .build();
}

pub fn reveal_main_and_close_splash(app: &AppHandle) {
    if MAIN_REVEALED.swap(true, Ordering::AcqRel) {
        return;
    }
    let remaining_splash = SPLASH_STARTED_AT
        .get()
        .map(|t| Duration::from_millis(900).saturating_sub(t.elapsed()))
        .unwrap_or(Duration::ZERO);
    let handle = app.clone();
    std::thread::spawn(move || {
        if !remaining_splash.is_zero() {
            std::thread::sleep(remaining_splash);
        }
        if let Some(main_win) = handle.get_webview_window(MAIN_WINDOW_LABEL) {
            apply_main_window_prefs(&main_win, &handle, true);
        }
        std::thread::sleep(Duration::from_millis(140));
        if let Some(splash) = handle.get_webview_window(SPLASH_WINDOW_LABEL) {
            let _ = splash.close();
        }
    });
}

#[tauri::command]
pub fn boot_reveal_main_window(app: AppHandle) -> bool {
    reveal_main_and_close_splash(&app);
    true
}

pub fn save_main_window_bounds(app: &AppHandle, window: &WebviewWindow) {
    if window.is_minimized().unwrap_or(false) || window.is_maximized().unwrap_or(false) {
        return;
    }
    let sf = window.scale_factor().unwrap_or(1.0).max(1.0);
    let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) else {
        return;
    };
    let w = (size.width as f64 / sf).round();
    let h = (size.height as f64 / sf).round();
    if w < MAIN_WINDOW_MIN_WIDTH || h < MAIN_WINDOW_MIN_HEIGHT {
        return;
    }
    let x = (pos.x as f64 / sf).round();
    let y = (pos.y as f64 / sf).round();
    if let Some(state) = app.try_state::<AppState>() {
        let _ = preferences_update(
            json!({
                "mainWindowBounds": {
                    "x": x as i64,
                    "y": y as i64,
                    "width": w as i64,
                    "height": h as i64,
                }
            }),
            state,
        );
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
    .visible(false)
    .build()?;

    apply_main_window_prefs(&window, app, true);
    Ok(window)
}

pub fn destroy_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        save_main_window_bounds(app, &window);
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

#[tauri::command]
pub fn set_window_zoom(
    zoom_factor: f64,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let safe_zoom = if zoom_factor.is_finite() {
        zoom_factor.clamp(0.5, 2.5)
    } else {
        1.0
    };
    window.set_zoom(safe_zoom).map_err(|e| e.to_string())?;
    preferences_update(json!({ "windowZoomFactor": safe_zoom }), state)
}

#[tauri::command]
pub fn get_window_position(window: WebviewWindow) -> Value {
    let sf = window.scale_factor().unwrap_or(1.0).max(1.0);
    if let Ok(pos) = window.outer_position() {
        return json!({
            "x": (pos.x as f64 / sf).round() as i64,
            "y": (pos.y as f64 / sf).round() as i64,
        });
    }
    json!({ "x": 0, "y": 0 })
}

#[tauri::command]
pub fn get_display_workarea(app: AppHandle, window: WebviewWindow) -> Value {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(mon) = monitor {
        let sf = mon.scale_factor().max(1.0);
        let wa = mon.work_area();
        return json!({
            "x": (wa.position.x as f64 / sf).round() as i64,
            "y": (wa.position.y as f64 / sf).round() as i64,
            "width": (wa.size.width as f64 / sf).round() as i64,
            "height": (wa.size.height as f64 / sf).round() as i64,
        });
    }
    json!({ "x": 0, "y": 0, "width": 1280, "height": 720 })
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
    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        save_main_window_bounds(&app, &win);
    }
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
            if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                save_main_window_bounds(&app, &win);
            }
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

    #[test]
    fn test_clamp_bounds_recenters_offscreen_window() {
        // Off-right-edge saved bounds (276 + 1266 = 1542 > 1536) must re-center inside work area.
        let (x, y, w, h) = clamp_bounds_to_work_area(
            Some(276.0),
            Some(0.0),
            1266.0,
            814.0,
            0.0,
            0.0,
            1536.0,
            816.0,
        );
        assert!(w <= 1512.0 && h <= 800.0, "expected clamped size, got {w}x{h}");
        assert!(x >= 0.0 && x + w <= 1536.0, "expected centered inside width, got x={x} w={w}");
        assert!(y >= 0.0 && y + h <= 816.0, "expected centered inside height, got y={y} h={h}");
    }
}
