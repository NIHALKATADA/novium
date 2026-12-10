use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::app_state::AppState;
use crate::commands::presets::{pick_sample_header_url, pick_sample_icon_url, prepare_preset_bundle_from};

pub const NOTIFICATION_POPUP_LABEL_PREFIX: &str = "notification-popup-";
static POPUP_SEQ: AtomicU64 = AtomicU64::new(1);

fn compute_popup_position(
    screen_x: f64,
    screen_y: f64,
    screen_w: f64,
    screen_h: f64,
    win_w: f64,
    win_h: f64,
    position: &str,
    offset_x: f64,
    offset_y: f64,
) -> (f64, f64) {
    let margin = 24.0;
    let norm = position.trim().to_ascii_lowercase();
    let (base_x, base_y) = match norm.as_str() {
        "top-left" | "left-top" => (screen_x + margin, screen_y + margin),
        "top-right" | "right-top" => (screen_x + screen_w - win_w - margin, screen_y + margin),
        "center-top" | "top-center" => (screen_x + (screen_w - win_w) / 2.0, screen_y + margin),
        "middle-left" | "left-middle" => (screen_x + margin, screen_y + (screen_h - win_h) / 2.0),
        "middle-right" | "right-middle" => (
            screen_x + screen_w - win_w - margin,
            screen_y + (screen_h - win_h) / 2.0,
        ),
        "bottom-left" | "left-bottom" => (screen_x + margin, screen_y + screen_h - win_h - margin),
        "bottom-right" | "right-bottom" => (
            screen_x + screen_w - win_w - margin,
            screen_y + screen_h - win_h - margin,
        ),
        _ => (
            screen_x + (screen_w - win_w) / 2.0,
            screen_y + screen_h - win_h - margin,
        ),
    };

    let min_x = screen_x;
    let max_x = (screen_x + screen_w - win_w).max(screen_x);
    let min_y = screen_y;
    let max_y = (screen_y + screen_h - win_h).max(screen_y);
    (
        (base_x + offset_x).clamp(min_x, max_x),
        (base_y + offset_y).clamp(min_y, max_y),
    )
}

#[tauri::command]
pub fn list_notification_displays(app: AppHandle) -> Value {
    let mut out = Vec::new();
    if let Ok(monitors) = app.available_monitors() {
        for (idx, m) in monitors.into_iter().enumerate() {
            let size = m.size();
            let pos = m.position();
            let scale = m.scale_factor();
            let name = m
                .name()
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("Display {}", idx + 1));
            out.push(json!({
                "id": format!("display_{idx}"),
                "label": format!("{name} ({}x{})", size.width, size.height),
                "width": size.width,
                "height": size.height,
                "x": pos.x,
                "y": pos.y,
                "scaleFactor": scale,
                "primary": idx == 0,
            }));
        }
    }
    Value::Array(out)
}

#[tauri::command]
pub fn show_notification_popup(
    kind: String,
    request: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let prefs = state
        .prefs
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| json!({}));

    let kind_norm = kind.trim().to_ascii_lowercase();
    let sample_state = match kind_norm.as_str() {
        "rare" => "rare",
        "platinum" => "platinum",
        _ => request
            .get("previewState")
            .and_then(Value::as_str)
            .unwrap_or("normal"),
    };

    let scale = request
        .get("scale")
        .and_then(Value::as_f64)
        .filter(|n| *n > 0.0)
        .or_else(|| {
            let pref_key = match kind_norm.as_str() {
                "rare" => "rareNotificationScale",
                "platinum" => "platinumNotificationScale",
                "progress" => "progressNotificationScale",
                "playtime" => "playtimeNotificationScale",
                _ => "notificationScale",
            };
            prefs.get(pref_key).and_then(Value::as_f64)
        })
        .unwrap_or(1.0)
        .clamp(0.25, 3.5);

    let position = request
        .get("position")
        .and_then(Value::as_str)
        .map(ToString::to_string)
        .or_else(|| {
            let pref_key = match kind_norm.as_str() {
                "rare" => "rarePosition",
                "platinum" => "platinumPosition",
                "progress" => "progressPosition",
                _ => "position",
            };
            prefs.get(pref_key).and_then(Value::as_str).map(ToString::to_string)
        })
        .unwrap_or_else(|| "center-bottom".to_string());

    let offset_x = request
        .get("notificationOffsetX")
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let offset_y = request
        .get("notificationOffsetY")
        .and_then(Value::as_f64)
        .unwrap_or(0.0);

    let mut popup_url = "notification-popup.html".to_string();
    let (win_w, win_h);

    if kind_norm == "progress" {
        popup_url = "progress.html".to_string();
        win_w = (420.0 * scale).ceil();
        win_h = (130.0 * scale).ceil();
        let duration_ms = request
            .get("notificationDuration")
            .and_then(Value::as_f64)
            .filter(|n| *n > 0.0)
            .map(|s| s * 1000.0)
            .unwrap_or(5000.0);
        let icon_url = pick_sample_icon_url(&state.paths, "normal");
        if let Ok(mut guard) = state.notification_popup.lock() {
            *guard = Some(json!({
                "channel": "show-progress",
                "payload": {
                    "displayName": "Test Progress Notification",
                    "progress": 7,
                    "max_progress": 10,
                    "scale": scale,
                    "durationMs": duration_ms,
                    "icon": icon_url,
                    "config_path": "",
                }
            }));
        }
    } else if kind_norm == "playtime" {
        popup_url = "playtime.html".to_string();
        win_w = (500.0 * scale).ceil();
        win_h = (340.0 * scale).ceil();
        let duration_ms = request
            .get("notificationDuration")
            .and_then(Value::as_f64)
            .filter(|n| *n > 0.0)
            .map(|s| s * 1000.0)
            .unwrap_or(6000.0);
        let header_url = pick_sample_header_url(&state.paths);
        if let Ok(mut guard) = state.notification_popup.lock() {
            *guard = Some(json!({
                "channel": "show-playtime",
                "payload": {
                    "displayName": "Test Playtime Notification",
                    "description": "Now Playing",
                    "headerUrl": header_url,
                    "scale": scale,
                    "durationMs": duration_ms,
                }
            }));
        }
    } else {
        let use_san = request
            .get("useSanPreset")
            .and_then(Value::as_bool)
            .unwrap_or_else(|| prefs.get("useSanPreset").and_then(Value::as_bool).unwrap_or(false));
        let san_preset = if use_san {
            request
                .get("sanPreset")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(ToString::to_string)
        } else {
            None
        };
        let preset_name = request
            .get("preset")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(ToString::to_string)
            .or_else(|| {
                let key = match kind_norm.as_str() {
                    "rare" => "rarePreset",
                    "platinum" => "platinumPreset",
                    _ => "preset",
                };
                prefs.get(key).and_then(Value::as_str).map(ToString::to_string)
            })
            .unwrap_or_else(|| "default".to_string());

        let mut bundle_req = request.clone();
        if let Some(obj) = bundle_req.as_object_mut() {
            obj.insert("preview".to_string(), json!(false));
            obj.insert("sampleState".to_string(), json!(sample_state));
            obj.insert("preset".to_string(), json!(preset_name));
            obj.insert("position".to_string(), json!(position));
            obj.insert("scale".to_string(), json!(scale));
            if let Some(sp) = san_preset {
                obj.insert("sanPreset".to_string(), json!(sp));
            } else {
                obj.remove("sanPreset");
            }
        }
        let bundle = prepare_preset_bundle_from(&state.paths, &bundle_req);
        if bundle.get("ok").and_then(Value::as_bool) != Some(true) {
            return bundle;
        }
        let bw = bundle.get("width").and_then(Value::as_f64).unwrap_or(440.0);
        let bh = bundle.get("height").and_then(Value::as_f64).unwrap_or(140.0);
        win_w = (bw * scale + 32.0).ceil().max(260.0);
        win_h = (bh * scale + 32.0).ceil().max(90.0);

        let mut payload = bundle.get("payload").cloned().unwrap_or_else(|| json!({}));
        if let Some(obj) = payload.as_object_mut() {
            if kind_norm == "rare" {
                obj.insert("displayName".to_string(), json!("Silver Rare Test"));
                obj.insert(
                    "description".to_string(),
                    json!("This is a test rare achievement notification."),
                );
            } else if kind_norm == "platinum" {
                obj.insert("displayName".to_string(), json!("100% Completed"));
                obj.insert(
                    "description".to_string(),
                    json!("You've unlocked all achievements!"),
                );
                obj.insert("isPlatinum".to_string(), json!(true));
            }
        }

        if let Ok(mut guard) = state.notification_popup.lock() {
            *guard = Some(json!({
                "html": bundle["html"],
                "channel": "show-notification",
                "payload": payload,
            }));
        }
    }

    let monitor_opt = app
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| app.available_monitors().ok().and_then(|mut v| v.pop()));

    let (sx, sy, sw, sh) = if let Some(mon) = monitor_opt {
        let sf = mon.scale_factor().max(1.0);
        let pos = mon.position();
        let size = mon.size();
        (
            pos.x as f64 / sf,
            pos.y as f64 / sf,
            size.width as f64 / sf,
            size.height as f64 / sf,
        )
    } else {
        (0.0, 0.0, 1280.0, 720.0)
    };

    let popup_data = state
        .notification_popup
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or(Value::Null);

    let (wx, wy) = compute_popup_position(sx, sy, sw, sh, win_w, win_h, &position, offset_x, offset_y);
    let seq = POPUP_SEQ.fetch_add(1, Ordering::Relaxed);
    let label = format!("{NOTIFICATION_POPUP_LABEL_PREFIX}{seq}");
    let init_script = format!(
        "window.__achievementsPopupInitialData = {};",
        serde_json::to_string(&popup_data).unwrap_or_else(|_| "null".to_string())
    );
    let app_handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        for (existing_label, existing_win) in app_handle.webview_windows() {
            if existing_label.starts_with(NOTIFICATION_POPUP_LABEL_PREFIX)
                || existing_label == "notification-popup"
            {
                let _ = existing_win.destroy();
            }
        }
        match WebviewWindowBuilder::new(
            &app_handle,
            label,
            WebviewUrl::App(popup_url.into()),
        )
        .title("Achievement Notification")
        .inner_size(win_w, win_h)
        .position(wx, wy)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .visible(false)
        .shadow(false)
        .initialization_script(&init_script)
        .build()
        {
            Ok(win) => {
                let _ = win.set_ignore_cursor_events(true);
                let _ = win.show();
                let _ = win.set_always_on_top(true);
            }
            Err(err) => {
                eprintln!("[notifications] failed to build popup window: {err}");
            }
        }
    });

    json!({ "ok": true })
}

#[tauri::command]
pub fn get_notification_popup_payload(state: State<'_, AppState>) -> Value {
    state
        .notification_popup
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or(Value::Null)
}

#[tauri::command]
pub fn close_notification_popup(app: AppHandle, window: tauri::WebviewWindow) {
    let app_handle = app.clone();
    let target_label = window.label().to_string();
    let _ = app.run_on_main_thread(move || {
        if target_label.starts_with(NOTIFICATION_POPUP_LABEL_PREFIX) || target_label == "notification-popup" {
            if let Some(win) = app_handle.get_webview_window(&target_label) {
                let _ = win.destroy();
                return;
            }
        }
        for (existing_label, existing_win) in app_handle.webview_windows() {
            if existing_label.starts_with(NOTIFICATION_POPUP_LABEL_PREFIX)
                || existing_label == "notification-popup"
            {
                let _ = existing_win.destroy();
            }
        }
    });
}
