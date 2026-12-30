use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, LogicalPosition, Manager, Position, State};

use crate::app_state::AppState;
use crate::commands::overlay::{open_or_toggle_overlay, OVERLAY_WINDOW_LABEL};

#[derive(Clone, Default, PartialEq, Eq)]
pub struct ControllerBinding {
    pub buttons_mask: u16,
    pub left_trigger: bool,
    pub right_trigger: bool,
    pub tokens: Vec<String>,
}

#[derive(Clone)]
struct ControllerRuntimeState {
    support_enabled: bool,
    toggle_binding: ControllerBinding,
    control_mode_binding: ControllerBinding,
    control_mode_active: bool,
    control_mode_user_index: Option<u32>,
    snap_index: usize,
}

static CONTROLLER_RUNNING: AtomicBool = AtomicBool::new(false);
static CONTROLLER_STATE: OnceLock<Mutex<ControllerRuntimeState>> = OnceLock::new();
static CONTROLLER_APP: OnceLock<AppHandle> = OnceLock::new();

fn runtime_state() -> &'static Mutex<ControllerRuntimeState> {
    CONTROLLER_STATE.get_or_init(|| {
        Mutex::new(ControllerRuntimeState {
            support_enabled: false,
            toggle_binding: parse_binding_tokens(&["BACK".into(), "START".into()]),
            control_mode_binding: parse_binding_tokens(&["LB".into(), "RB".into()]),
            control_mode_active: false,
            control_mode_user_index: None,
            snap_index: 0,
        })
    })
}

pub fn parse_binding_tokens(tokens: &[String]) -> ControllerBinding {
    let mut mask = 0u16;
    let mut lt = false;
    let mut rt = false;
    let mut normalized = Vec::new();
    for raw in tokens {
        let up = raw.trim().to_ascii_uppercase();
        if up.is_empty() {
            continue;
        }
        let bit = match up.as_str() {
            "UP" | "DPAD_UP" | "XBOX_DPAD_UP" => 0x0001,
            "DOWN" | "DPAD_DOWN" | "XBOX_DPAD_DOWN" => 0x0002,
            "LEFT" | "DPAD_LEFT" | "XBOX_DPAD_LEFT" => 0x0004,
            "RIGHT" | "DPAD_RIGHT" | "XBOX_DPAD_RIGHT" => 0x0008,
            "START" | "MENU" | "OPTIONS" | "XBOX_START" => 0x0010,
            "BACK" | "SELECT" | "VIEW" | "SHARE" | "XBOX_BACK" | "XBOX_VIEW" => 0x0020,
            "LSB" | "L3" | "LEFT_THUMB" | "LEFT_STICK" => 0x0040,
            "RSB" | "R3" | "RIGHT_THUMB" | "RIGHT_STICK" => 0x0080,
            "LB" | "L1" | "LEFT_SHOULDER" | "XBOX_LEFT_SHOULDER" => 0x0100,
            "RB" | "R1" | "RIGHT_SHOULDER" | "XBOX_RIGHT_SHOULDER" => 0x0200,
            "A" | "CROSS" | "XBOX_A" => 0x1000,
            "B" | "CIRCLE" | "XBOX_B" => 0x2000,
            "X" | "SQUARE" | "XBOX_X" => 0x4000,
            "Y" | "TRIANGLE" | "XBOX_Y" => 0x8000,
            "LT" | "L2" | "LEFT_TRIGGER" => {
                lt = true;
                normalized.push(up);
                continue;
            }
            "RT" | "R2" | "RIGHT_TRIGGER" => {
                rt = true;
                normalized.push(up);
                continue;
            }
            _ => continue,
        };
        mask |= bit;
        normalized.push(up);
    }
    ControllerBinding {
        buttons_mask: mask,
        left_trigger: lt,
        right_trigger: rt,
        tokens: normalized,
    }
}

pub fn binding_from_pref(prefs: &Value, key: &str, default_tokens: &[&str]) -> ControllerBinding {
    let tokens: Vec<String> = prefs
        .get(key)
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .filter(|v: &Vec<String>| !v.is_empty())
        .unwrap_or_else(|| default_tokens.iter().map(|s| (*s).to_string()).collect());
    parse_binding_tokens(&tokens)
}

pub fn binding_matches(binding: &ControllerBinding, buttons: u16, lt: u8, rt: u8) -> bool {
    if binding.buttons_mask == 0 && !binding.left_trigger && !binding.right_trigger {
        return false;
    }
    (buttons & binding.buttons_mask) == binding.buttons_mask
        && (!binding.left_trigger || lt >= 128)
        && (!binding.right_trigger || rt >= 128)
}

pub fn apply_radial_deadzone(raw_x: i16, raw_y: i16, deadzone: f64) -> (f64, f64) {
    let nx = (raw_x as f64 / 32767.0).clamp(-1.0, 1.0);
    let ny = (raw_y as f64 / 32767.0).clamp(-1.0, 1.0);
    let mag = (nx * nx + ny * ny).sqrt();
    if mag <= deadzone || mag <= 1e-6 {
        return (0.0, 0.0);
    }
    let norm = ((mag - deadzone) / (1.0 - deadzone)).min(1.0);
    (nx / mag * norm, ny / mag * norm)
}

fn state_payload(st: &ControllerRuntimeState) -> Value {
    json!({
        "supportEnabled": st.support_enabled,
        "toggleBinding": st.toggle_binding.tokens,
        "controlModeBinding": st.control_mode_binding.tokens,
        "controlModeActive": st.control_mode_active,
        "controlModeUserIndex": st.control_mode_user_index,
    })
}

pub fn sync_controller_prefs_global(prefs: &Value) {
    let enabled = prefs
        .get("overlayControllerSupportEnabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let toggle = binding_from_pref(prefs, "overlayControllerToggleBinding", &["BACK", "START"]);
    let mode = binding_from_pref(prefs, "overlayControllerControlModeBinding", &["LB", "RB"]);
    let payload = if let Ok(mut st) = runtime_state().lock() {
        st.support_enabled = enabled;
        st.toggle_binding = toggle;
        st.control_mode_binding = mode;
        if !enabled {
            st.control_mode_active = false;
            st.control_mode_user_index = None;
        }
        state_payload(&st)
    } else {
        return;
    };
    if let Some(app) = CONTROLLER_APP.get() {
        let _ = app.emit("overlay-controller-runtime-state", payload);
    }
}

pub fn sync_controller_prefs(app: &AppHandle, prefs: &Value) {
    let _ = CONTROLLER_APP.set(app.clone());
    sync_controller_prefs_global(prefs);
}

#[tauri::command]
pub fn overlay_controller_get_state(state: State<'_, AppState>) -> Value {
    if let Ok(st) = runtime_state().lock() {
        return state_payload(&st);
    }
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    json!({
        "supportEnabled": prefs.get("overlayControllerSupportEnabled").and_then(Value::as_bool).unwrap_or(false),
        "toggleBinding": ["BACK", "START"],
        "controlModeBinding": ["LB", "RB"],
        "controlModeActive": false,
        "controlModeUserIndex": null,
    })
}

#[cfg(target_os = "windows")]
mod win32_xinput {
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub struct XinputGamepad {
        pub w_buttons: u16,
        pub b_left_trigger: u8,
        pub b_right_trigger: u8,
        pub s_thumb_lx: i16,
        pub s_thumb_ly: i16,
        pub s_thumb_rx: i16,
        pub s_thumb_ry: i16,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub struct XinputState {
        pub dw_packet_number: u32,
        pub gamepad: XinputGamepad,
    }

    type XInputGetStateFn = unsafe extern "system" fn(u32, *mut XinputState) -> u32;

    unsafe extern "system" {
        fn LoadLibraryW(lp_lib_file_name: *const u16) -> *mut c_void;
        fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const u8) -> *mut c_void;
    }

    pub struct XInputLoader {
        get_state: XInputGetStateFn,
    }

    impl XInputLoader {
        pub fn load() -> Option<Self> {
            for dll in ["xinput1_4.dll", "xinput9_1_0.dll", "xinput1_3.dll"] {
                let wide: Vec<u16> = dll.encode_utf16().chain(std::iter::once(0)).collect();
                let module = unsafe { LoadLibraryW(wide.as_ptr()) };
                if module.is_null() {
                    continue;
                }
                let proc = unsafe { GetProcAddress(module, b"XInputGetState\0".as_ptr()) };
                if !proc.is_null() {
                    let get_state: XInputGetStateFn = unsafe { std::mem::transmute(proc) };
                    return Some(Self { get_state });
                }
            }
            None
        }

        pub fn poll(&self, user_index: u32) -> Option<XinputGamepad> {
            let mut state = XinputState::default();
            let res = unsafe { (self.get_state)(user_index, &mut state) };
            if res == 0 {
                Some(state.gamepad)
            } else {
                None
            }
        }
    }
}

fn move_overlay_by(app: &AppHandle, dx: f64, dy: f64) {
    let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) else {
        return;
    };
    let sf = win.scale_factor().unwrap_or(1.0).max(1.0);
    if let Ok(pos) = win.outer_position() {
        let next_x = (pos.x as f64 / sf) + dx;
        let next_y = (pos.y as f64 / sf) + dy;
        let _ = win.set_position(Position::Logical(LogicalPosition {
            x: next_x,
            y: next_y,
        }));
    }
}

fn cycle_overlay_snap(app: &AppHandle, snap_idx: usize) {
    let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) else {
        return;
    };
    let Ok(Some(mon)) = win.current_monitor().or_else(|_| app.primary_monitor()) else {
        return;
    };
    let sf = mon.scale_factor().max(1.0);
    let wa = mon.work_area();
    let sx = wa.position.x as f64 / sf;
    let sy = wa.position.y as f64 / sf;
    let sw = wa.size.width as f64 / sf;
    let sh = wa.size.height as f64 / sf;
    let Ok(size) = win.outer_size() else { return };
    let ww = size.width as f64 / sf;
    let wh = size.height as f64 / sf;
    let pad = 20.0;
    let (tx, ty) = match snap_idx % 4 {
        0 => (sx + sw - ww - pad, sy + pad),
        1 => (sx + sw - ww - pad, sy + sh - wh - pad),
        2 => (sx + pad, sy + sh - wh - pad),
        _ => (sx + pad, sy + pad),
    };
    let _ = win.set_position(Position::Logical(LogicalPosition { x: tx, y: ty }));
}

pub fn spawn_controller_watcher(app: AppHandle) {
    let _ = CONTROLLER_APP.set(app.clone());
    if CONTROLLER_RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    #[cfg(target_os = "windows")]
    std::thread::spawn(move || {
        let Some(loader) = win32_xinput::XInputLoader::load() else {
            CONTROLLER_RUNNING.store(false, Ordering::SeqCst);
            return;
        };
        let mut prev_toggle = [false; 4];
        let mut prev_mode = [false; 4];
        let mut prev_snap = [false; 4];
        let mut last_toggle = Instant::now() - Duration::from_secs(5);
        let mut last_mode = Instant::now() - Duration::from_secs(5);
        let mut last_scroll = Instant::now() - Duration::from_secs(5);
        let mut last_nudge = Instant::now() - Duration::from_secs(5);

        while CONTROLLER_RUNNING.load(Ordering::Relaxed) {
            let (enabled, toggle_b, mode_b, mode_active, mode_idx) = match runtime_state().lock() {
                Ok(st) => (
                    st.support_enabled,
                    st.toggle_binding.clone(),
                    st.control_mode_binding.clone(),
                    st.control_mode_active,
                    st.control_mode_user_index,
                ),
                Err(_) => {
                    std::thread::sleep(Duration::from_millis(250));
                    continue;
                }
            };

            // When disabled (e.g. when user delegates controller hotkeys to AntiMicroX), do zero XInput reads.
            if !enabled {
                prev_toggle = [false; 4];
                prev_mode = [false; 4];
                prev_snap = [false; 4];
                std::thread::sleep(Duration::from_millis(250));
                continue;
            }

            let overlay_vis = app
                .get_webview_window(OVERLAY_WINDOW_LABEL)
                .and_then(|w| w.is_visible().ok())
                .unwrap_or(false);

            if !overlay_vis && mode_active {
                if let Ok(mut st) = runtime_state().lock() {
                    st.control_mode_active = false;
                    st.control_mode_user_index = None;
                    let _ = app.emit("overlay-controller-runtime-state", state_payload(&st));
                }
            }

            let mut any_connected = false;
            for idx in 0..4u32 {
                let Some(gp) = loader.poll(idx) else {
                    prev_toggle[idx as usize] = false;
                    prev_mode[idx as usize] = false;
                    prev_snap[idx as usize] = false;
                    continue;
                };
                any_connected = true;

                let t_down = binding_matches(&toggle_b, gp.w_buttons, gp.b_left_trigger, gp.b_right_trigger);
                if t_down && !prev_toggle[idx as usize] && last_toggle.elapsed() >= Duration::from_millis(450) {
                    last_toggle = Instant::now();
                    open_or_toggle_overlay(&app, None, false);
                    let _ = app.emit("toggle-overlay-shortcut", json!({ "source": "controller", "userIndex": idx }));
                }
                prev_toggle[idx as usize] = t_down;

                let m_down = overlay_vis && binding_matches(&mode_b, gp.w_buttons, gp.b_left_trigger, gp.b_right_trigger);
                if m_down && !prev_mode[idx as usize] && last_mode.elapsed() >= Duration::from_millis(400) {
                    last_mode = Instant::now();
                    if let Ok(mut st) = runtime_state().lock() {
                        st.control_mode_active = !st.control_mode_active;
                        st.control_mode_user_index = if st.control_mode_active { Some(idx) } else { None };
                        let _ = app.emit("overlay-controller-runtime-state", state_payload(&st));
                    }
                }
                prev_mode[idx as usize] = m_down;

                if overlay_vis && mode_active && mode_idx.is_none_or(|owner| owner == idx) {
                    let snap_down = (gp.w_buttons & 0x8000) != 0; // Y cycles snap position
                    if snap_down && !prev_snap[idx as usize] {
                        let next_snap = runtime_state()
                            .lock()
                            .map(|mut st| {
                                let cur = st.snap_index;
                                st.snap_index = cur.wrapping_add(1);
                                cur
                            })
                            .unwrap_or(0);
                        cycle_overlay_snap(&app, next_snap);
                    }
                    prev_snap[idx as usize] = snap_down;

                    let (lx, ly) = apply_radial_deadzone(gp.s_thumb_lx, gp.s_thumb_ly, 7849.0 / 32767.0);
                    if lx.abs() > 0.0 || ly.abs() > 0.0 {
                        move_overlay_by(&app, lx * 14.0, -ly * 14.0);
                    }

                    if last_nudge.elapsed() >= Duration::from_millis(140) {
                        let mut ndx = 0.0;
                        let mut ndy = 0.0;
                        if (gp.w_buttons & 0x0001) != 0 { ndy -= 16.0; }
                        if (gp.w_buttons & 0x0002) != 0 { ndy += 16.0; }
                        if (gp.w_buttons & 0x0004) != 0 { ndx -= 16.0; }
                        if (gp.w_buttons & 0x0008) != 0 { ndx += 16.0; }
                        if ndx != 0.0 || ndy != 0.0 {
                            last_nudge = Instant::now();
                            move_overlay_by(&app, ndx, ndy);
                        }
                    }

                    let ry = (gp.s_thumb_ry as f64 / 32767.0).clamp(-1.0, 1.0);
                    if ry.abs() >= 0.55 && last_scroll.elapsed() >= Duration::from_millis(220) {
                        last_scroll = Instant::now();
                        let dir = if ry > 0.0 { "up" } else { "down" };
                        if let Some(ov) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
                            let _ = ov.emit("overlay:scroll-page", json!({ "direction": dir }));
                        }
                    }
                } else {
                    prev_snap[idx as usize] = false;
                }
            }

            let poll_delay = if !any_connected {
                Duration::from_millis(500)
            } else if !overlay_vis {
                Duration::from_millis(100)
            } else {
                Duration::from_millis(25)
            };
            std::thread::sleep(poll_delay);
        }
    });
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_binding_mask_and_radial_deadzone() {
        let toggle = parse_binding_tokens(&["Select".into(), "Start".into()]);
        assert_eq!(toggle.buttons_mask, 0x0020 | 0x0010);
        assert!(binding_matches(&toggle, 0x0030, 0, 0));
        assert!(!binding_matches(&toggle, 0x0010, 0, 0));

        let trig = parse_binding_tokens(&["L2".into(), "RB".into()]);
        assert_eq!(trig.buttons_mask, 0x0200);
        assert!(trig.left_trigger);
        assert!(binding_matches(&trig, 0x0200, 200, 0));
        assert!(!binding_matches(&trig, 0x0200, 50, 0));

        let (zx, zy) = apply_radial_deadzone(3000, -3000, 7849.0 / 32767.0);
        assert_eq!((zx, zy), (0.0, 0.0));
        let (mx, my) = apply_radial_deadzone(32767, 0, 7849.0 / 32767.0);
        assert!((mx - 1.0).abs() < 1e-6 && my.abs() < 1e-6);
    }
}
