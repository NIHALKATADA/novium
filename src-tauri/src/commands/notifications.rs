use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::app_state::AppState;
use crate::commands::presets::{pick_sample_header_url, pick_sample_icon_url, prepare_preset_bundle_from};

pub const NOTIFICATION_POPUP_LABEL_PREFIX: &str = "notification-popup-";
static POPUP_SEQ: AtomicU64 = AtomicU64::new(1);

#[cfg(target_os = "windows")]
mod win32_popup {
    use std::ffi::c_void;

    const HWND_TOPMOST: *mut c_void = (-1isize) as *mut c_void;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;

    unsafe extern "system" {
        fn EnableWindow(hwnd: *mut c_void, b_enable: i32) -> i32;
        fn SetWindowPos(
            hwnd: *mut c_void,
            hwnd_insert_after: *mut c_void,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            u_flags: u32,
        ) -> i32;
    }

    pub fn prepare_hidden_clickthrough(win: &tauri::WebviewWindow) {
        if let Ok(hwnd) = win.hwnd() {
            let raw = hwnd.0 as *mut c_void;
            unsafe {
                // WS_DISABLED (EnableWindow FALSE) passes mouse/keyboard input through to
                // underlying apps without adding WS_EX_LAYERED, which breaks DwmEnableBlurBehindWindow.
                let _ = EnableWindow(raw, 0);
            }
        }
    }

    pub fn reveal_topmost_noactivate(win: &tauri::WebviewWindow) {
        if let Ok(hwnd) = win.hwnd() {
            let raw = hwnd.0 as *mut c_void;
            unsafe {
                let _ = SetWindowPos(
                    raw,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            }
        }
    }
}

fn read_native_layout_overrides(
    paths: &crate::paths::AppPaths,
    preset_name: &str,
    category: Option<&str>,
) -> (Option<f64>, f64) {
    let lookup = if preset_name.eq_ignore_ascii_case("default") {
        "Default"
    } else {
        preset_name
    };
    let Some((folder, _)) = crate::commands::presets::resolve_native_preset_folder(paths, lookup, category)
    else {
        return (None, 0.0);
    };
    let manifest_path = folder.join("custom-preset.json");
    let Ok(raw) = std::fs::read_to_string(&manifest_path) else {
        return (None, 0.0);
    };
    let Ok(manifest) = serde_json::from_str::<Value>(&raw) else {
        return (None, 0.0);
    };
    let version = manifest.get("version").and_then(Value::as_i64).unwrap_or(0);
    if version < 3 {
        return (None, 0.0);
    }
    let scale = manifest
        .get("scale")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n > 0.0)
        .map(|pct| pct.clamp(10.0, 300.0) / 100.0);
    let gutter = manifest
        .get("windowGutter")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n >= 0.0)
        .unwrap_or(0.0);
    (scale, gutter)
}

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
    margin: f64,
) -> (f64, f64) {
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

    let popup_url = "notification-popup.html".to_string();
    let (win_w, win_h);
    let mut webview_zoom = 1.0_f64;
    let mut edge_margin = 0.0_f64;

    if kind_norm == "progress" {
        win_w = (420.0 * scale).ceil();
        win_h = (130.0 * scale).ceil();
        edge_margin = 20.0;
        let duration_ms = request
            .get("notificationDuration")
            .and_then(Value::as_f64)
            .filter(|n| *n > 0.0)
            .map(|s| s * 1000.0)
            .unwrap_or(5000.0);
        let icon_url = pick_sample_icon_url(&state.paths, "normal");
        if let Ok(mut guard) = state.notification_popup.lock() {
            *guard = Some(json!({
                "url": "progress.html",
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
        win_w = (500.0 * scale).ceil();
        win_h = (340.0 * scale).ceil();
        edge_margin = 20.0;
        let duration_ms = request
            .get("notificationDuration")
            .and_then(Value::as_f64)
            .filter(|n| *n > 0.0)
            .map(|s| s * 1000.0)
            .unwrap_or(6000.0);
        let header_url = pick_sample_header_url(&state.paths);
        if let Ok(mut guard) = state.notification_popup.lock() {
            *guard = Some(json!({
                "url": "playtime.html",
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

        let category = request.get("category").and_then(Value::as_str);
        let (designer_scale, window_gutter) = if san_preset.is_none() {
            read_native_layout_overrides(&state.paths, &preset_name, category)
        } else {
            (None, 0.0)
        };
        let effective_scale = if san_preset.is_none() && request.get("usePresetLayout").and_then(Value::as_bool) == Some(true) {
            designer_scale.unwrap_or(scale)
        } else if san_preset.is_none() {
            scale
        } else {
            scale
        };

        let mut bundle_req = request.clone();
        if let Some(obj) = bundle_req.as_object_mut() {
            obj.insert("preview".to_string(), json!(false));
            obj.insert("sampleState".to_string(), json!(sample_state));
            obj.insert("preset".to_string(), json!(preset_name));
            obj.insert("position".to_string(), json!(position));
            obj.insert("scale".to_string(), json!(if san_preset.is_some() { effective_scale } else { 1.0 }));
            if let Some(sp) = san_preset.as_ref() {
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
        let base_w = (bw + window_gutter * 2.0).max(bw);
        let base_h = (bh + window_gutter * 2.0).max(bh);
        if san_preset.is_none() {
            webview_zoom = effective_scale;
        }
        win_w = (base_w * effective_scale).ceil().max(120.0);
        win_h = (base_h * effective_scale).ceil().max(48.0);

        let mut payload = bundle.get("payload").cloned().unwrap_or_else(|| json!({}));
        if let Some(obj) = payload.as_object_mut() {
            if san_preset.is_none() {
                obj.insert("scale".to_string(), json!(1.0));
            }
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
        let wa = mon.work_area();
        (
            wa.position.x as f64 / sf,
            wa.position.y as f64 / sf,
            wa.size.width as f64 / sf,
            wa.size.height as f64 / sf,
        )
    } else {
        (0.0, 0.0, 1280.0, 720.0)
    };

    let (wx, wy) = compute_popup_position(sx, sy, sw, sh, win_w, win_h, &position, offset_x, offset_y, edge_margin);
    if let Ok(mut guard) = state.notification_popup.lock() {
        if let Some(popup_obj) = guard.as_mut().and_then(Value::as_object_mut) {
            if let Some(payload_obj) = popup_obj.get_mut("payload").and_then(Value::as_object_mut) {
                payload_obj.insert(
                    "__workArea".to_string(),
                    json!({ "x": sx, "y": sy, "width": sw, "height": sh }),
                );
                payload_obj.insert(
                    "__windowBounds".to_string(),
                    json!({ "x": wx, "y": wy, "width": win_w, "height": win_h }),
                );
            }
        }
    }
    let popup_data = state
        .notification_popup
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or(Value::Null);
    if popup_data.is_null() {
        return json!({ "ok": false, "error": "Notification popup payload is empty." });
    }

    let seq = POPUP_SEQ.fetch_add(1, Ordering::Relaxed);
    let label = format!("{NOTIFICATION_POPUP_LABEL_PREFIX}{seq}");
    let app_handle = app.clone();

    // WebviewWindowBuilder::build() must not run synchronously inside run_on_main_thread
    // or a sync invoke handler on Windows, or WebView2 controller creation can stall tao's event loop.
    std::thread::spawn(move || {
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
        .build()
        {
            Ok(win) => {
                if (webview_zoom - 1.0).abs() > 0.001 {
                    let _ = win.set_zoom(webview_zoom);
                }
                #[cfg(target_os = "windows")]
                win32_popup::prepare_hidden_clickthrough(&win);
                #[cfg(not(target_os = "windows"))]
                {
                    let _ = win.set_ignore_cursor_events(true);
                }
            }
            Err(err) => {
                eprintln!("[notifications] failed to build popup window: {err}");
            }
        }
    });

    json!({ "ok": true })
}

#[tauri::command]
pub fn reveal_notification_popup(window: tauri::WebviewWindow) {
    let target_label = window.label().to_string();
    if !target_label.starts_with(NOTIFICATION_POPUP_LABEL_PREFIX) && target_label != "notification-popup" {
        return;
    }
    #[cfg(target_os = "windows")]
    {
        let _ = window.show();
        let _ = AsRef::<tauri::Webview<_>>::as_ref(&window).show();
        win32_popup::reveal_topmost_noactivate(&window);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window.show();
        let _ = window.set_always_on_top(true);
    }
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
    let target_label = window.label().to_string();
    if target_label.starts_with(NOTIFICATION_POPUP_LABEL_PREFIX) || target_label == "notification-popup" {
        if let Some(win) = app.get_webview_window(&target_label) {
            let _ = win.destroy();
            return;
        }
    }
    for (existing_label, existing_win) in app.webview_windows() {
        if existing_label.starts_with(NOTIFICATION_POPUP_LABEL_PREFIX)
            || existing_label == "notification-popup"
        {
            let _ = existing_win.destroy();
        }
    }
}
