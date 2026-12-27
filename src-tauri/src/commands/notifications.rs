use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Monitor, State, WebviewUrl, WebviewWindowBuilder};

use crate::app_state::{ActiveNotification, AppState, PendingNotification};
use crate::commands::presets::{pick_sample_header_url, pick_sample_icon_url, prepare_preset_bundle_from};

pub(crate) const NOTIFICATION_POPUP_LABEL_PREFIX: &str = "notification-popup-";
const MAX_NOTIFICATION_QUEUE: usize = 20;
static POPUP_SEQ: AtomicU64 = AtomicU64::new(1);
static POPUP_TRIM_SCHEDULED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
mod win32_popup {
    use std::ffi::c_void;

    const HWND_TOPMOST: *mut c_void = (-1isize) as *mut c_void;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOPMOST: isize = 0x0000_0008;
    const WS_EX_TOOLWINDOW: isize = 0x0000_0080;
    const WS_EX_NOACTIVATE: isize = 0x0800_0000;

    unsafe extern "system" {
        fn EnableWindow(hwnd: *mut c_void, b_enable: i32) -> i32;
        fn IsWindow(hwnd: *mut c_void) -> i32;
        #[cfg(target_pointer_width = "64")]
        fn GetWindowLongPtrW(hwnd: *mut c_void, n_index: i32) -> isize;
        #[cfg(target_pointer_width = "64")]
        fn SetWindowLongPtrW(hwnd: *mut c_void, n_index: i32, dw_new_long: isize) -> isize;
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
                #[cfg(target_pointer_width = "64")]
                {
                    let ex = GetWindowLongPtrW(raw, GWL_EXSTYLE);
                    let target = ex | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                    if target != ex {
                        let _ = SetWindowLongPtrW(raw, GWL_EXSTYLE, target);
                    }
                }
            }
        }
    }

    pub fn reveal_topmost_noactivate(win: &tauri::WebviewWindow) {
        if let Ok(hwnd) = win.hwnd() {
            let raw = hwnd.0 as *mut c_void;
            unsafe {
                if IsWindow(raw) == 0 {
                    return;
                }
                #[cfg(target_pointer_width = "64")]
                {
                    let ex = GetWindowLongPtrW(raw, GWL_EXSTYLE);
                    let target = ex | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                    if target != ex {
                        let _ = SetWindowLongPtrW(raw, GWL_EXSTYLE, target);
                    }
                }
                let _ = SetWindowPos(
                    raw,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                );
            }
        }
    }

    pub fn pulse_topmost(hwnd_raw: usize) {
        let raw = hwnd_raw as *mut c_void;
        unsafe {
            if IsWindow(raw) == 0 {
                return;
            }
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

struct ProfilePrefKeys {
    offset_key: &'static str,
    preset_key: Option<&'static str>,
    san_key: Option<&'static str>,
    pos_key: &'static str,
    scale_key: &'static str,
    dur_key: &'static str,
}

fn resolve_emulator_prefix(platform: &str) -> Option<&'static str> {
    match platform.trim().to_ascii_lowercase().as_str() {
        "xenia" => Some("xenia"),
        "x360recomp" | "xbox360-recomp" => Some("x360recomp"),
        "ps3recomp" => Some("ps3recomp"),
        "ps4recomp" => Some("ps4recomp"),
        "rpcs3" => Some("rpcs3"),
        "shadps4" => Some("shadps4"),
        "kytyps5" | "kyty-ps5" => Some("kytyps5"),
        _ => None,
    }
}

fn profile_pref_keys(kind_norm: &str, platform: &str) -> ProfilePrefKeys {
    if kind_norm == "emulator" {
        if let Some(prefix) = resolve_emulator_prefix(platform) {
            return match prefix {
                "xenia" => ProfilePrefKeys {
                    offset_key: "xenia",
                    preset_key: Some("xeniaPreset"),
                    san_key: Some("xeniaSanPreset"),
                    pos_key: "xeniaPosition",
                    scale_key: "xeniaNotificationScale",
                    dur_key: "xeniaNotificationDuration",
                },
                "x360recomp" => ProfilePrefKeys {
                    offset_key: "x360recomp",
                    preset_key: Some("x360recompPreset"),
                    san_key: Some("x360recompSanPreset"),
                    pos_key: "x360recompPosition",
                    scale_key: "x360recompNotificationScale",
                    dur_key: "x360recompNotificationDuration",
                },
                "ps3recomp" => ProfilePrefKeys {
                    offset_key: "ps3recomp",
                    preset_key: Some("ps3recompPreset"),
                    san_key: Some("ps3recompSanPreset"),
                    pos_key: "ps3recompPosition",
                    scale_key: "ps3recompNotificationScale",
                    dur_key: "ps3recompNotificationDuration",
                },
                "ps4recomp" => ProfilePrefKeys {
                    offset_key: "ps4recomp",
                    preset_key: Some("ps4recompPreset"),
                    san_key: Some("ps4recompSanPreset"),
                    pos_key: "ps4recompPosition",
                    scale_key: "ps4recompNotificationScale",
                    dur_key: "ps4recompNotificationDuration",
                },
                "rpcs3" => ProfilePrefKeys {
                    offset_key: "rpcs3",
                    preset_key: Some("rpcs3Preset"),
                    san_key: Some("rpcs3SanPreset"),
                    pos_key: "rpcs3Position",
                    scale_key: "rpcs3NotificationScale",
                    dur_key: "rpcs3NotificationDuration",
                },
                "shadps4" => ProfilePrefKeys {
                    offset_key: "shadps4",
                    preset_key: Some("shadps4Preset"),
                    san_key: Some("shadps4SanPreset"),
                    pos_key: "shadps4Position",
                    scale_key: "shadps4NotificationScale",
                    dur_key: "shadps4NotificationDuration",
                },
                _ => ProfilePrefKeys {
                    offset_key: "kytyps5",
                    preset_key: Some("kytyps5Preset"),
                    san_key: Some("kytyps5SanPreset"),
                    pos_key: "kytyps5Position",
                    scale_key: "kytyps5NotificationScale",
                    dur_key: "kytyps5NotificationDuration",
                },
            };
        }
    }

    match kind_norm {
        "rare" => ProfilePrefKeys {
            offset_key: "rare",
            preset_key: Some("rarePreset"),
            san_key: Some("rareSanPreset"),
            pos_key: "rarePosition",
            scale_key: "rareNotificationScale",
            dur_key: "rareNotificationDuration",
        },
        "platinum" => ProfilePrefKeys {
            offset_key: "platinum",
            preset_key: Some("platinumPreset"),
            san_key: Some("platinumSanPreset"),
            pos_key: "platinumPosition",
            scale_key: "platinumNotificationScale",
            dur_key: "platinumNotificationDuration",
        },
        "progress" => ProfilePrefKeys {
            offset_key: "progress",
            preset_key: Some("progressPreset"),
            san_key: None,
            pos_key: "progressPosition",
            scale_key: "progressNotificationScale",
            dur_key: "progressNotificationDuration",
        },
        "playtime" => ProfilePrefKeys {
            offset_key: "playtime",
            preset_key: None,
            san_key: None,
            pos_key: "playtimePosition",
            scale_key: "playtimeNotificationScale",
            dur_key: "playtimeNotificationDuration",
        },
        _ => ProfilePrefKeys {
            offset_key: "main",
            preset_key: Some("preset"),
            san_key: Some("sanPreset"),
            pos_key: "position",
            scale_key: "notificationScale",
            dur_key: "notificationDuration",
        },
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

    let dx = offset_x.round().clamp(-4096.0, 4096.0);
    let dy = offset_y.round().clamp(-4096.0, 4096.0);
    if dx == 0.0 && dy == 0.0 {
        let min_x = screen_x;
        let max_x = (screen_x + screen_w - win_w).max(screen_x);
        let min_y = screen_y;
        let max_y = (screen_y + screen_h - win_h).max(screen_y);
        return (base_x.clamp(min_x, max_x), base_y.clamp(min_y, max_y));
    }

    // Matches ui/utils/notification-placement.js: positive edge offsets move inward; negative move outward.
    let horiz_right = norm.ends_with("right") || norm.starts_with("right");
    let vert_bottom = !norm.starts_with("middle") && !norm.contains("top");
    let x = if horiz_right { base_x - dx } else { base_x + dx };
    let y = if vert_bottom { base_y - dy } else { base_y + dy };
    (x.round(), y.round())
}

fn monitor_id_for(idx: usize, mon: &Monitor) -> String {
    let pos = mon.position();
    let size = mon.size();
    let raw_name = mon.name().map(|s| s.trim()).unwrap_or("");
    if !raw_name.is_empty() {
        format!("display:{raw_name}:{},{},{}x{}", pos.x, pos.y, size.width, size.height)
    } else {
        format!("display_{idx}")
    }
}

fn monitor_matches_pref(idx: usize, mon: &Monitor, pref_id: &str) -> bool {
    let target = pref_id.trim();
    if target.is_empty() {
        return false;
    }
    let id = monitor_id_for(idx, mon);
    if id == target || format!("display_{idx}") == target || format!("electron:{idx}") == target {
        return true;
    }
    if let Some(name) = mon.name() {
        if name.eq_ignore_ascii_case(target) {
            return true;
        }
    }
    false
}

fn resolve_target_monitor(app: &AppHandle, pref_monitor_id: &str) -> (String, Option<Monitor>) {
    let primary = app.primary_monitor().ok().flatten();
    let monitors = app.available_monitors().unwrap_or_default();

    if !pref_monitor_id.trim().is_empty() {
        for (idx, mon) in monitors.iter().enumerate() {
            if monitor_matches_pref(idx, mon, pref_monitor_id) {
                return (monitor_id_for(idx, mon), Some(mon.clone()));
            }
        }
    }

    if let Some(prim) = primary {
        let idx = monitors
            .iter()
            .position(|m| m.position() == prim.position() && m.size() == prim.size())
            .unwrap_or(0);
        return (monitor_id_for(idx, &prim), Some(prim));
    }

    if let Some(first) = monitors.into_iter().next() {
        return (monitor_id_for(0, &first), Some(first));
    }

    (String::new(), None)
}

pub fn resolve_target_monitor_bounds(
    app: &AppHandle,
    pref_monitor_id: &str,
) -> Option<(i32, i32, u32, u32)> {
    let (_, mon_opt) = resolve_target_monitor(app, pref_monitor_id);
    mon_opt.map(|m| {
        let pos = m.position();
        let size = m.size();
        (pos.x, pos.y, size.width, size.height)
    })
}

#[tauri::command]
pub fn list_notification_displays(app: AppHandle, state: State<'_, AppState>) -> Value {
    let preferred_id = state
        .prefs
        .lock()
        .ok()
        .and_then(|p| p.get("notificationMonitorId").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_default();

    let primary_pos_size = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| (*m.position(), *m.size()));

    let mut displays = Vec::new();
    if let Ok(monitors) = app.available_monitors() {
        for (idx, m) in monitors.into_iter().enumerate() {
            let sf = m.scale_factor().max(1.0);
            let wa = m.work_area();
            let pos = m.position();
            let size = m.size();
            let is_primary = primary_pos_size
                .map(|(pp, ps)| pp == *pos && ps == *size)
                .unwrap_or(idx == 0);
            let id = monitor_id_for(idx, &m);
            let label = m
                .name()
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("Display {}", idx + 1));
            displays.push(json!({
                "id": id,
                "displayId": idx.to_string(),
                "label": label,
                "primary": is_primary,
                "scaleFactor": sf,
                "bounds": {
                    "x": (pos.x as f64 / sf).round() as i64,
                    "y": (pos.y as f64 / sf).round() as i64,
                    "width": (size.width as f64 / sf).round() as i64,
                    "height": (size.height as f64 / sf).round() as i64,
                },
                "workArea": {
                    "x": (wa.position.x as f64 / sf).round() as i64,
                    "y": (wa.position.y as f64 / sf).round() as i64,
                    "width": (wa.size.width as f64 / sf).round() as i64,
                    "height": (wa.size.height as f64 / sf).round() as i64,
                },
            }));
        }
    }

    let (active_id, _) = resolve_target_monitor(&app, &preferred_id);
    json!({
        "preferredId": preferred_id,
        "activeId": active_id,
        "displays": displays,
    })
}

fn read_offset_value(request: &Value, prefs: &Value, profile_key: &str, axis: &str) -> f64 {
    let req_key = format!("notificationOffset{axis}");
    if let Some(v) = request.get(&req_key).and_then(Value::as_f64).filter(|n| n.is_finite()) {
        return v;
    }
    let pref_key = format!("{profile_key}NotificationOffset{axis}");
    if let Some(v) = prefs.get(&pref_key).and_then(Value::as_f64).filter(|n| n.is_finite()) {
        return v;
    }
    let main_key = format!("mainNotificationOffset{axis}");
    prefs
        .get(&main_key)
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite())
        .unwrap_or(0.0)
}

fn dispatch_popup_now(app: &AppHandle, state: &AppState, kind: &str, request: &Value) -> Value {
    let prefs = state
        .prefs
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| json!({}));

    let kind_norm = kind.trim().to_ascii_lowercase();
    let platform = request.get("platform").and_then(Value::as_str).unwrap_or("");
    let keys = profile_pref_keys(&kind_norm, platform);

    let sample_state = match kind_norm.as_str() {
        "rare" => "rare",
        "platinum" => "platinum",
        _ => request
            .get("previewState")
            .or_else(|| request.get("sampleState"))
            .and_then(Value::as_str)
            .unwrap_or("normal"),
    };

    let scale = request
        .get("scale")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n > 0.0)
        .or_else(|| prefs.get(keys.scale_key).and_then(Value::as_f64).filter(|n| *n > 0.0))
        .unwrap_or(1.0)
        .clamp(0.25, 3.5);

    let position = request
        .get("position")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or_else(|| {
            prefs
                .get(keys.pos_key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
        })
        .or_else(|| {
            prefs
                .get("position")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
        })
        .unwrap_or_else(|| "center-bottom".to_string());

    let offset_x = read_offset_value(request, &prefs, keys.offset_key, "X");
    let offset_y = read_offset_value(request, &prefs, keys.offset_key, "Y");

    let requested_dur = request
        .get("notificationDuration")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n > 0.0)
        .or_else(|| {
            prefs
                .get(keys.dur_key)
                .and_then(Value::as_f64)
                .filter(|n| n.is_finite() && *n > 0.0)
        });

    let popup_url = "notification-popup.html".to_string();
    let (win_w, win_h);
    let mut webview_zoom = 1.0_f64;
    let mut edge_margin = 0.0_f64;
    let mut built_popup_data: Value;

    if kind_norm == "progress" {
        win_w = (420.0 * scale).ceil();
        win_h = (130.0 * scale).ceil();
        edge_margin = 20.0;
        let duration_ms = requested_dur.map(|s| s * 1000.0).unwrap_or(5000.0);
        let title = request
            .get("displayName")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Test Progress Notification");
        let prog_val = request.get("progress").and_then(Value::as_f64).unwrap_or(7.0);
        let max_prog = request.get("max_progress").and_then(Value::as_f64).unwrap_or(10.0);
        let icon_url = request
            .get("iconPath")
            .or_else(|| request.get("icon"))
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| pick_sample_icon_url(&state.paths, "normal"));
        built_popup_data = json!({
            "url": "progress.html",
            "channel": "show-progress",
            "payload": {
                "displayName": title,
                "progress": prog_val,
                "max_progress": max_prog,
                "scale": scale,
                "durationMs": duration_ms,
                "position": position,
                "icon": icon_url,
                "config_path": request.get("config_path").and_then(Value::as_str).unwrap_or(""),
            }
        });
    } else if kind_norm == "playtime" {
        win_w = (500.0 * scale).ceil();
        win_h = (340.0 * scale).ceil();
        edge_margin = 20.0;
        let duration_ms = requested_dur.map(|s| s * 1000.0).unwrap_or(6000.0);
        let title = request
            .get("displayName")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Test Playtime Notification");
        let desc = request
            .get("description")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Now Playing");
        let header_url = request
            .get("headerUrl")
            .or_else(|| request.get("headerPath"))
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| pick_sample_header_url(&state.paths));
        built_popup_data = json!({
            "url": "playtime.html",
            "channel": "show-playtime",
            "payload": {
                "displayName": title,
                "description": desc,
                "headerUrl": header_url,
                "scale": scale,
                "durationMs": duration_ms,
                "position": position,
            }
        });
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
                .or_else(|| {
                    keys.san_key
                        .and_then(|sk| prefs.get(sk).and_then(Value::as_str))
                        .filter(|s| !s.trim().is_empty())
                        .map(ToString::to_string)
                })
        } else {
            None
        };
        let preset_name = request
            .get("preset")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(ToString::to_string)
            .or_else(|| {
                keys.preset_key
                    .and_then(|pk| prefs.get(pk).and_then(Value::as_str))
                    .filter(|s| !s.trim().is_empty())
                    .map(ToString::to_string)
            })
            .or_else(|| prefs.get("preset").and_then(Value::as_str).map(ToString::to_string))
            .unwrap_or_else(|| "default".to_string());

        let category = request.get("category").and_then(Value::as_str);
        let (designer_scale, window_gutter) = if san_preset.is_none() {
            read_native_layout_overrides(&state.paths, &preset_name, category)
        } else {
            (None, 0.0)
        };
        let effective_scale = if san_preset.is_none()
            && request.get("usePresetLayout").and_then(Value::as_bool) == Some(true)
        {
            designer_scale.unwrap_or(scale)
        } else {
            scale
        };

        let show_rarity_pct = request
            .get("showRarityPercentage")
            .and_then(Value::as_bool)
            .or_else(|| prefs.get("showNotificationRarityPercentage").and_then(Value::as_bool))
            .unwrap_or(true);

        let mut bundle_req = request.clone();
        if let Some(obj) = bundle_req.as_object_mut() {
            obj.insert("preview".to_string(), json!(false));
            obj.insert("sampleState".to_string(), json!(sample_state));
            obj.insert("preset".to_string(), json!(preset_name));
            obj.insert("position".to_string(), json!(position));
            obj.insert("showRarityPercentage".to_string(), json!(show_rarity_pct));
            if kind_norm == "rare" && !obj.contains_key("isRare") {
                obj.insert("isRare".to_string(), json!(true));
            }
            if kind_norm == "platinum" && !obj.contains_key("isPlatinum") {
                obj.insert("isPlatinum".to_string(), json!(true));
            }
            obj.insert(
                "scale".to_string(),
                json!(if san_preset.is_some() { effective_scale } else { 1.0 }),
            );
            if let Some(dur) = requested_dur {
                obj.insert("notificationDuration".to_string(), json!(dur));
            }
            if let Some(sp) = san_preset.as_ref() {
                obj.insert("sanPreset".to_string(), json!(sp));
            } else {
                obj.remove("sanPreset");
            }
        }
        let bundle = prepare_preset_bundle_from(&state.paths, &bundle_req);
        if bundle.get("ok").and_then(Value::as_bool) != Some(true) {
            let reason = bundle.get("error").and_then(Value::as_str).unwrap_or("unknown preset bundle error");
            crate::commands::system_data::append_app_log(
                &state.paths.logs_dir,
                "ERROR",
                &format!("Notification popup skipped for kind={kind_norm} (preset={preset_name}): {reason}"),
            );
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
            if let Some(cfg_name) = request.get("configName").and_then(Value::as_str) {
                obj.insert("configName".to_string(), json!(cfg_name));
            }
            if request.get("captureUnlock").and_then(Value::as_bool) == Some(true) {
                obj.insert("captureUnlock".to_string(), json!(true));
            }
            if !obj.contains_key("showRarityPercentage") {
                obj.insert("showRarityPercentage".to_string(), json!(show_rarity_pct));
            }
            if kind_norm == "rare" {
                obj.insert("isRare".to_string(), json!(true));
            } else if kind_norm == "platinum"
                && request.get("displayName").and_then(Value::as_str).is_none_or(|s| s.trim().is_empty())
            {
                obj.insert("displayName".to_string(), json!("100% Completed"));
                obj.insert(
                    "description".to_string(),
                    json!("You've unlocked all achievements!"),
                );
                obj.insert("isPlatinum".to_string(), json!(true));
            }
        }

        built_popup_data = json!({
            "html": bundle["html"],
            "channel": "show-notification",
            "payload": payload,
        });
    }

    let pref_monitor_id = prefs
        .get("notificationMonitorId")
        .and_then(Value::as_str)
        .unwrap_or("");
    let (_, monitor_opt) = resolve_target_monitor(app, pref_monitor_id);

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
    if let Some(popup_obj) = built_popup_data.as_object_mut() {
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

    let seq = POPUP_SEQ.fetch_add(1, Ordering::Relaxed);
    let label = format!("{NOTIFICATION_POPUP_LABEL_PREFIX}{seq}");

    if let Ok(mut guard) = state.notification_popup.lock() {
        *guard = Some(built_popup_data.clone());
    }
    if let Ok(mut map) = state.notification_payloads.lock() {
        map.insert(label.clone(), built_popup_data);
    }
    if let Ok(mut active) = state.active_notification_label.lock() {
        *active = Some(ActiveNotification {
            label: label.clone(),
            building: true,
            started_at: Instant::now(),
        });
    }

    let title_for_log = request
        .get("displayName")
        .and_then(Value::as_str)
        .unwrap_or(&kind_norm)
        .to_string();
    crate::commands::system_data::append_app_log(
        &state.paths.logs_dir,
        "INFO",
        &format!(
            "Dispatching popup [{}] kind={} title=\"{}\" pos={} ({},{}) size={}x{}",
            label, kind_norm, title_for_log, position, wx, wy, win_w, win_h
        ),
    );
    let logs_dir_err = state.paths.logs_dir.clone();
    let app_handle = app.clone();
    std::thread::spawn(move || {
        match WebviewWindowBuilder::new(
            &app_handle,
            label.clone(),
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
                if let Some(st) = app_handle.try_state::<AppState>() {
                    if let Ok(mut active) = st.active_notification_label.lock() {
                        if let Some(cur) = active.as_mut().filter(|a| a.label == label) {
                            cur.building = false;
                        }
                    }
                }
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
                crate::commands::system_data::append_app_log(
                    &logs_dir_err,
                    "ERROR",
                    &format!("Failed to build popup window [{label}]: {err}"),
                );
                if let Some(st) = app_handle.try_state::<AppState>() {
                    if let Ok(mut active) = st.active_notification_label.lock() {
                        if active.as_ref().is_some_and(|a| a.label == label) {
                            *active = None;
                        }
                    }
                    if let Ok(mut map) = st.notification_payloads.lock() {
                        map.remove(&label);
                    }
                    let next_opt = st.notification_queue.lock().ok().and_then(|mut q| q.pop_front());
                    if let Some(next) = next_opt {
                        let _ = dispatch_popup_now(&app_handle, &st, &next.kind, &next.request);
                    }
                }
            }
        }
    });

    json!({ "ok": true })
}

pub fn dispatch_notification_from_backend(
    app: &AppHandle,
    state: &AppState,
    kind: &str,
    request: Value,
) -> Value {
    let active_snapshot = state.active_notification_label.lock().ok().and_then(|g| g.clone());
    let mut has_active_win = false;
    if let Some(act) = active_snapshot {
        let fresh = act.started_at.elapsed() < Duration::from_secs(70);
        if fresh && (act.building || app.get_webview_window(&act.label).is_some()) {
            has_active_win = true;
        } else if !fresh {
            if let Some(stale_win) = app.get_webview_window(&act.label) {
                let _ = stale_win.destroy();
            }
            if let Ok(mut map) = state.notification_payloads.lock() {
                map.remove(&act.label);
            }
            if let Ok(mut cur) = state.active_notification_label.lock() {
                if cur.as_ref().is_some_and(|c| c.label == act.label) {
                    *cur = None;
                }
            }
        }
    }

    if has_active_win {
        if let Ok(mut q) = state.notification_queue.lock() {
            while q.len() >= MAX_NOTIFICATION_QUEUE {
                q.pop_front();
            }
            q.push_back(PendingNotification {
                kind: kind.to_string(),
                request,
            });
            crate::commands::system_data::append_app_log(
                &state.paths.logs_dir,
                "INFO",
                &format!("Queued notification kind={kind} behind active popup (queue_len={})", q.len()),
            );
            return json!({ "ok": true, "queued": true, "queueLen": q.len() });
        }
    }

    dispatch_popup_now(app, state, kind, &request)
}

#[tauri::command]
pub fn show_notification_popup(
    kind: String,
    request: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    dispatch_notification_from_backend(&app, &state, &kind, request)
}

#[tauri::command]
pub fn reveal_notification_popup(window: tauri::WebviewWindow, state: State<'_, AppState>) {
    let target_label = window.label().to_string();
    if !target_label.starts_with(NOTIFICATION_POPUP_LABEL_PREFIX) && target_label != "notification-popup" {
        return;
    }
    crate::commands::system_data::append_app_log(
        &state.paths.logs_dir,
        "INFO",
        &format!("Popup revealed on screen [{target_label}]"),
    );
    #[cfg(target_os = "windows")]
    {
        let _ = window.show();
        let _ = AsRef::<tauri::Webview<_>>::as_ref(&window).show();
        win32_popup::reveal_topmost_noactivate(&window);
        if let Ok(hwnd) = window.hwnd() {
            let hwnd_raw = hwnd.0 as usize;
            let app_clone = window.app_handle().clone();
            let lbl = target_label.clone();
            std::thread::spawn(move || {
                for _ in 0..10 {
                    std::thread::sleep(Duration::from_millis(350));
                    if app_clone.get_webview_window(&lbl).is_none() {
                        break;
                    }
                    win32_popup::pulse_topmost(hwnd_raw);
                }
            });
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window.show();
        let _ = window.set_always_on_top(true);
    }
}

#[tauri::command]
pub fn get_notification_popup_payload(window: tauri::WebviewWindow, state: State<'_, AppState>) -> Value {
    let label = window.label().to_string();
    if let Ok(map) = state.notification_payloads.lock() {
        if let Some(val) = map.get(&label) {
            return val.clone();
        }
    }
    state
        .notification_popup
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or(Value::Null)
}

fn maybe_clear_idle_popup_state(app: &AppHandle, state: &AppState) {
    let no_payloads = state
        .notification_payloads
        .lock()
        .map(|m| m.is_empty())
        .unwrap_or(false);
    let no_active = state
        .active_notification_label
        .lock()
        .map(|g| g.is_none())
        .unwrap_or(false);
    if no_payloads && no_active {
        if let Ok(mut last) = state.notification_popup.lock() {
            *last = None;
        }
        if POPUP_TRIM_SCHEDULED
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
        {
            let app_clone = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(1500));
                POPUP_TRIM_SCHEDULED.store(false, Ordering::SeqCst);
                let still_idle = app_clone
                    .try_state::<AppState>()
                    .and_then(|st| st.active_notification_label.lock().ok().map(|g| g.is_none()))
                    .unwrap_or(false);
                if still_idle {
                    crate::watchers::trim_process_tree_working_set();
                }
            });
        }
    }
}

pub fn on_popup_window_destroyed(app: &AppHandle, label: &str) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if let Ok(mut map) = state.notification_payloads.lock() {
        map.remove(label);
    }
    let mut was_active = false;
    if let Ok(mut active) = state.active_notification_label.lock() {
        if active.as_ref().is_some_and(|a| a.label == label) {
            *active = None;
            was_active = true;
        }
    }
    if was_active {
        let next_opt = state
            .notification_queue
            .lock()
            .ok()
            .and_then(|mut q| q.pop_front());
        if let Some(next) = next_opt {
            let _ = dispatch_popup_now(app, &state, &next.kind, &next.request);
            return;
        }
    }
    maybe_clear_idle_popup_state(app, &state);
}

#[tauri::command]
pub fn close_notification_popup(
    app: AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) {
    let target_label = window.label().to_string();
    let is_popup_caller =
        target_label.starts_with(NOTIFICATION_POPUP_LABEL_PREFIX) || target_label == "notification-popup";

    if is_popup_caller {
        if let Ok(mut map) = state.notification_payloads.lock() {
            map.remove(&target_label);
        }
        if let Ok(mut active) = state.active_notification_label.lock() {
            if active.as_ref().is_some_and(|a| a.label == target_label) {
                *active = None;
            }
        }
        if let Some(win) = app.get_webview_window(&target_label) {
            let _ = win.destroy();
        }
    } else {
        if let Ok(mut map) = state.notification_payloads.lock() {
            map.clear();
        }
        if let Ok(mut active) = state.active_notification_label.lock() {
            *active = None;
        }
        for (existing_label, existing_win) in app.webview_windows() {
            if existing_label.starts_with(NOTIFICATION_POPUP_LABEL_PREFIX)
                || existing_label == "notification-popup"
            {
                let _ = existing_win.destroy();
            }
        }
    }

    let next_opt = state
        .notification_queue
        .lock()
        .ok()
        .and_then(|mut q| q.pop_front());
    if let Some(next) = next_opt {
        let _ = dispatch_popup_now(&app, &state, &next.kind, &next.request);
    } else {
        maybe_clear_idle_popup_state(&app, &state);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_compute_popup_position_placement_parity() {
        // Zero offset clamps safely inside work area.
        assert_eq!(
            compute_popup_position(0.0, 0.0, 1920.0, 1080.0, 400.0, 120.0, "bottom-right", 0.0, 0.0, 20.0),
            (1500.0, 940.0)
        );
        // Positive offset on bottom-right moves inward (-x, -y).
        assert_eq!(
            compute_popup_position(0.0, 0.0, 1920.0, 1080.0, 400.0, 120.0, "bottom-right", 50.0, 30.0, 20.0),
            (1450.0, 910.0)
        );
        // Positive offset on top-left moves inward (+x, +y).
        assert_eq!(
            compute_popup_position(0.0, 0.0, 1920.0, 1080.0, 400.0, 120.0, "top-left", 25.0, 15.0, 20.0),
            (45.0, 35.0)
        );
        // Multi-monitor origin shift + emulator profile lookup.
        let rpcs3 = profile_pref_keys("emulator", "rpcs3");
        assert_eq!(rpcs3.offset_key, "rpcs3");
        assert_eq!(rpcs3.pos_key, "rpcs3Position");
        // center-bottom with zero edge margin sits flush on work-area bottom edge.
        assert_eq!(
            compute_popup_position(0.0, 0.0, 1536.0, 816.0, 500.0, 125.0, "center-bottom", 0.0, 0.0, 0.0),
            (518.0, 691.0)
        );
    }
}
