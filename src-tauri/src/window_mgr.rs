#[cfg(target_os = "windows")]
use std::sync::atomic::AtomicIsize;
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
const SMART_GAP: f64 = 12.0;
const CASCADE_STEP: f64 = 40.0;
static MAIN_REVEALED: AtomicBool = AtomicBool::new(false);
static LAUNCHED_WITH_EXTERNAL_FG: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "windows")]
static STARTUP_EXTERNAL_FG_HWND: AtomicIsize = AtomicIsize::new(0);
static SPLASH_STARTED_AT: OnceLock<Instant> = OnceLock::new();

#[derive(Debug, Clone, Copy, PartialEq)]
struct RectF {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl RectF {
    fn right(self) -> f64 {
        self.x + self.w
    }
    fn bottom(self) -> f64 {
        self.y + self.h
    }
    fn area(self) -> f64 {
        self.w.max(0.0) * self.h.max(0.0)
    }
    fn intersection_area(self, other: RectF) -> f64 {
        let ix0 = self.x.max(other.x);
        let iy0 = self.y.max(other.y);
        let ix1 = self.right().min(other.right());
        let iy1 = self.bottom().min(other.bottom());
        (ix1 - ix0).max(0.0) * (iy1 - iy0).max(0.0)
    }
}

#[cfg(target_os = "windows")]
mod win32_windows {
    use super::RectF;
    use std::ffi::c_void;

    const GW_OWNER: u32 = 4;
    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOOLWINDOW: isize = 0x0000_0080;
    const WS_EX_NOACTIVATE: isize = 0x0800_0000;
    const DWMWA_TRANSITIONS_FORCEDISABLED: u32 = 3;
    const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
    const DWMWA_CLOAKED: u32 = 14;

    #[repr(C)]
    #[derive(Default)]
    struct RECT {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmGetWindowAttribute(
            hwnd: *mut c_void,
            dw_attribute: u32,
            pv_attribute: *mut c_void,
            cb_attribute: u32,
        ) -> i32;
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            dw_attribute: u32,
            pv_attribute: *const c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    unsafe extern "system" {
        fn EnumWindows(
            lp_enum_func: unsafe extern "system" fn(*mut c_void, isize) -> i32,
            l_param: isize,
        ) -> i32;
        fn GetWindowThreadProcessId(hwnd: *mut c_void, lpdw_process_id: *mut u32) -> u32;
        fn IsWindowVisible(hwnd: *mut c_void) -> i32;
        fn IsIconic(hwnd: *mut c_void) -> i32;
        fn GetWindow(hwnd: *mut c_void, u_cmd: u32) -> *mut c_void;
        fn GetWindowLongPtrW(hwnd: *mut c_void, n_index: i32) -> isize;
        fn SetWindowLongPtrW(hwnd: *mut c_void, n_index: i32, dw_new_long: isize) -> isize;
        fn GetWindowRect(hwnd: *mut c_void, lp_rect: *mut RECT) -> i32;
        fn GetClassNameW(hwnd: *mut c_void, lp_class_name: *mut u16, n_max_count: i32) -> i32;
        fn GetForegroundWindow() -> *mut c_void;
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

    const HWND_BOTTOM: isize = 1;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;

    struct CollectCtx {
        self_pid: u32,
        scale_factor: f64,
        out: Vec<RectF>,
    }

    fn is_shell_class(cls: &str) -> bool {
        matches!(
            cls,
            "Progman"
                | "WorkerW"
                | "Shell_TrayWnd"
                | "Shell_SecondaryTrayWnd"
                | "Windows.UI.Core.CoreWindow"
                | "ForegroundStaging"
        )
    }

    unsafe extern "system" fn enum_cb(hwnd: *mut c_void, l_param: isize) -> i32 {
        let ctx = &mut *(l_param as *mut CollectCtx);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 || pid == ctx.self_pid {
            return 1;
        }
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return 1;
        }
        if !GetWindow(hwnd, GW_OWNER).is_null() {
            return 1;
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if (ex & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) != 0 {
            return 1;
        }
        let mut cloaked = 0u32;
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast::<c_void>(),
            std::mem::size_of::<u32>() as u32,
        ) == 0
            && cloaked != 0
        {
            return 1;
        }

        let mut cls_buf = [0u16; 128];
        let cls_len = GetClassNameW(hwnd, cls_buf.as_mut_ptr(), cls_buf.len() as i32);
        if cls_len > 0 {
            let cls = String::from_utf16_lossy(&cls_buf[..cls_len as usize]);
            if is_shell_class(&cls) {
                return 1;
            }
        }

        let mut rect = RECT::default();
        let hr = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut rect as *mut RECT).cast::<c_void>(),
            std::mem::size_of::<RECT>() as u32,
        );
        if hr != 0 && GetWindowRect(hwnd, &mut rect) == 0 {
            return 1;
        }

        let sf = ctx.scale_factor.max(1.0);
        let w = (rect.right - rect.left) as f64 / sf;
        let h = (rect.bottom - rect.top) as f64 / sf;
        if w >= 120.0 && h >= 100.0 {
            ctx.out.push(RectF {
                x: rect.left as f64 / sf,
                y: rect.top as f64 / sf,
                w,
                h,
            });
        }
        1
    }

    pub fn list_other_window_rects(scale_factor: f64) -> Vec<RectF> {
        let mut ctx = CollectCtx {
            self_pid: std::process::id(),
            scale_factor,
            out: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(enum_cb, (&mut ctx as *mut CollectCtx) as isize);
        }
        ctx.out
    }

    pub fn current_external_fg_hwnd() -> isize {
        unsafe {
            let fg = GetForegroundWindow();
            if fg.is_null() {
                return 0;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(fg, &mut pid);
            if pid == 0 || pid == std::process::id() {
                return 0;
            }
            let mut cls_buf = [0u16; 64];
            let cls_len = GetClassNameW(fg, cls_buf.as_mut_ptr(), cls_buf.len() as i32);
            let cls = if cls_len > 0 {
                String::from_utf16_lossy(&cls_buf[..cls_len as usize])
            } else {
                String::new()
            };
            if is_shell_class(&cls) {
                0
            } else {
                fg as isize
            }
        }
    }

    pub fn external_app_has_foreground() -> bool {
        current_external_fg_hwnd() != 0
    }

    pub fn set_window_no_activate_style(window: &super::WebviewWindow, enable: bool) {
        let Ok(hwnd) = window.hwnd() else {
            return;
        };
        let raw = hwnd.0 as *mut c_void;
        unsafe {
            let cur = GetWindowLongPtrW(raw, GWL_EXSTYLE);
            let next = if enable {
                cur | WS_EX_NOACTIVATE
            } else {
                cur & !WS_EX_NOACTIVATE
            };
            if next != cur {
                let _ = SetWindowLongPtrW(raw, GWL_EXSTYLE, next);
            }
        }
    }

    pub fn show_window_no_activate(window: &super::WebviewWindow, _preferred_fg: isize) -> bool {
        let Ok(hwnd) = window.hwnd() else {
            return false;
        };
        let raw = hwnd.0 as *mut c_void;
        unsafe {
            let orig_ex = GetWindowLongPtrW(raw, GWL_EXSTYLE);
            let _ = SetWindowLongPtrW(raw, GWL_EXSTYLE, orig_ex | WS_EX_NOACTIVATE);
            // Insert at HWND_BOTTOM with WS_EX_NOACTIVATE | SWP_NOACTIVATE so background reveals
            // stay behind ALL open/maximized windows (even behind non-foreground maximized windows
            // or when a topmost overlay owns focus).
            let ok = SetWindowPos(
                raw,
                HWND_BOTTOM as *mut c_void,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
            ok != 0
        }
    }

    pub fn push_window_to_bottom_no_activate(window: &super::WebviewWindow) {
        let Ok(hwnd) = window.hwnd() else {
            return;
        };
        let raw = hwnd.0 as *mut c_void;
        unsafe {
            let _ = SetWindowPos(
                raw,
                HWND_BOTTOM as *mut c_void,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }

    pub fn disable_dwm_transitions(window: &super::WebviewWindow) {
        let Ok(hwnd) = window.hwnd() else {
            return;
        };
        let raw = hwnd.0 as *mut c_void;
        let disable: i32 = 1;
        unsafe {
            let _ = DwmSetWindowAttribute(
                raw,
                DWMWA_TRANSITIONS_FORCEDISABLED,
                (&disable as *const i32).cast::<c_void>(),
                std::mem::size_of::<i32>() as u32,
            );
        }
    }

    pub fn bring_window_to_front(window: &super::WebviewWindow) {
        let Ok(hwnd) = window.hwnd() else {
            return;
        };
        let raw = hwnd.0 as *mut c_void;
        unsafe {
            let cur = GetWindowLongPtrW(raw, GWL_EXSTYLE);
            let next = cur & !WS_EX_NOACTIVATE;
            if next != cur {
                let _ = SetWindowLongPtrW(raw, GWL_EXSTYLE, next);
            }
            let _ = SetWindowPos(
                raw,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win32_windows {
    use super::RectF;
    pub fn list_other_window_rects(_scale_factor: f64) -> Vec<RectF> {
        Vec::new()
    }
    pub fn current_external_fg_hwnd() -> isize {
        0
    }
    pub fn external_app_has_foreground() -> bool {
        false
    }
    pub fn set_window_no_activate_style(_window: &super::WebviewWindow, _enable: bool) {}
    pub fn show_window_no_activate(_window: &super::WebviewWindow, _preferred_fg: isize) -> bool {
        false
    }
    pub fn push_window_to_bottom_no_activate(_window: &super::WebviewWindow) {}
    pub fn disable_dwm_transitions(_window: &super::WebviewWindow) {}
    pub fn bring_window_to_front(_window: &super::WebviewWindow) {}
}

pub fn latch_startup_foreground() {
    let fg = win32_windows::current_external_fg_hwnd();
    STARTUP_EXTERNAL_FG_HWND.store(fg, Ordering::Release);
    LAUNCHED_WITH_EXTERNAL_FG.store(fg != 0, Ordering::Release);
}

pub fn launched_in_background() -> bool {
    LAUNCHED_WITH_EXTERNAL_FG.load(Ordering::Acquire) || win32_windows::external_app_has_foreground()
}

pub fn set_no_activate_style(window: &WebviewWindow, enable: bool) {
    win32_windows::set_window_no_activate_style(window, enable);
}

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

fn resolve_smart_bounds(
    base: RectF,
    work_area: RectF,
    other_windows: &[RectF],
) -> RectF {
    let wa_area = work_area.area();
    if wa_area <= 1.0 {
        return base;
    }

    // Ignore fullscreen / maximized backdrop windows covering nearly the entire monitor work area
    // so Novium isn't needlessly displaced when the user already fills the screen with a browser/IDE.
    let blockers: Vec<RectF> = other_windows
        .iter()
        .copied()
        .filter(|r| {
            let overlap_wa = r.intersection_area(work_area);
            overlap_wa > 1.0 && (overlap_wa / wa_area) < 0.92
        })
        .collect();

    if blockers.is_empty() {
        return base;
    }

    let score_rect = |cand: RectF| -> (i64, i64, i64) {
        let total_overlap: f64 = blockers.iter().map(|b| cand.intersection_area(*b)).sum();
        // Penalize identical top-left alignment so even unavoidable partial overlaps stay visibly cascaded.
        let cascade_penalty = if blockers
            .iter()
            .any(|b| (cand.x - b.x).abs() < 28.0 && (cand.y - b.y).abs() < 28.0)
        {
            25_000i64
        } else {
            0
        };
        let area_penalty = ((base.area() - cand.area()).max(0.0) * 0.15).round() as i64;
        let dist = ((cand.x - base.x).hypot(cand.y - base.y)).round() as i64;
        (total_overlap.round() as i64 + cascade_penalty, area_penalty, dist)
    };

    if score_rect(base).0 == 0 {
        return base;
    }

    let mut candidates: Vec<RectF> = vec![base];
    let max_x = (work_area.right() - base.w).max(work_area.x);
    let max_y = (work_area.bottom() - base.h).max(work_area.y);

    let push_clamped = |out: &mut Vec<RectF>, cx: f64, cy: f64, cw: f64, ch: f64| {
        let w = cw.clamp(MAIN_WINDOW_MIN_WIDTH, work_area.w.max(MAIN_WINDOW_MIN_WIDTH)).round();
        let h = ch.clamp(MAIN_WINDOW_MIN_HEIGHT, work_area.h.max(MAIN_WINDOW_MIN_HEIGHT)).round();
        let x = cx.clamp(work_area.x, (work_area.right() - w).max(work_area.x)).round();
        let y = cy.clamp(work_area.y, (work_area.bottom() - h).max(work_area.y)).round();
        let cand = RectF { x, y, w, h };
        if !out.iter().any(|existing| {
            (existing.x - cand.x).abs() < 1.0
                && (existing.y - cand.y).abs() < 1.0
                && (existing.w - cand.w).abs() < 1.0
                && (existing.h - cand.h).abs() < 1.0
        }) {
            out.push(cand);
        }
    };

    // Corners & edge snaps at desired size
    for &(cx, cy) in &[
        (work_area.x, work_area.y),
        (max_x, work_area.y),
        (work_area.x, max_y),
        (max_x, max_y),
        (work_area.x, base.y),
        (max_x, base.y),
        (base.x, work_area.y),
        (base.x, max_y),
    ] {
        push_clamped(&mut candidates, cx, cy, base.w, base.h);
    }

    // Blocker-adjacent positions (same size + shrunk horizontal/vertical fit down to min window size)
    for b in &blockers {
        // Cascade diagonally from each overlapping blocker
        for step in 1..=4 {
            let d = CASCADE_STEP * step as f64;
            push_clamped(&mut candidates, b.x + d, b.y + d, base.w, base.h);
            push_clamped(&mut candidates, b.x - d, b.y + d, base.w, base.h);
        }

        // Fit cleanly to right of blocker
        let right_x = b.right() + SMART_GAP;
        let right_avail = work_area.right() - right_x;
        if right_avail >= MAIN_WINDOW_MIN_WIDTH {
            push_clamped(&mut candidates, right_x, work_area.y, base.w.min(right_avail), base.h);
            push_clamped(&mut candidates, right_x, base.y, base.w.min(right_avail), base.h);
        }

        // Fit cleanly to left of blocker
        let left_avail = b.x - SMART_GAP - work_area.x;
        if left_avail >= MAIN_WINDOW_MIN_WIDTH {
            let fit_w = base.w.min(left_avail);
            push_clamped(&mut candidates, b.x - SMART_GAP - fit_w, work_area.y, fit_w, base.h);
            push_clamped(&mut candidates, b.x - SMART_GAP - fit_w, base.y, fit_w, base.h);
        }

        // Fit cleanly below blocker
        let below_y = b.bottom() + SMART_GAP;
        let below_avail = work_area.bottom() - below_y;
        if below_avail >= MAIN_WINDOW_MIN_HEIGHT {
            push_clamped(&mut candidates, work_area.x, below_y, base.w, base.h.min(below_avail));
        }

        // Fit cleanly above blocker
        let above_avail = b.y - SMART_GAP - work_area.y;
        if above_avail >= MAIN_WINDOW_MIN_HEIGHT {
            let fit_h = base.h.min(above_avail);
            push_clamped(&mut candidates, work_area.x, b.y - SMART_GAP - fit_h, base.w, fit_h);
        }
    }

    candidates
        .into_iter()
        .min_by_key(|c| score_rect(*c))
        .unwrap_or(base)
}

fn resolve_target_monitor_and_bounds(app: &AppHandle, prefs: &Value) -> (Option<Monitor>, RectF) {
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
        let wa_rect = RectF {
            x: wa.position.x as f64 / sf,
            y: wa.position.y as f64 / sf,
            w: wa.size.width as f64 / sf,
            h: wa.size.height as f64 / sf,
        };
        let (x, y, w, h) = clamp_bounds_to_work_area(
            req_x,
            req_y,
            req_w,
            req_h,
            wa_rect.x,
            wa_rect.y,
            wa_rect.w,
            wa_rect.h,
        );
        let base = RectF { x, y, w, h };
        let others = win32_windows::list_other_window_rects(sf);
        let resolved = resolve_smart_bounds(base, wa_rect, &others);
        (Some(mon), resolved)
    } else {
        (
            None,
            RectF {
                x: 0.0,
                y: 0.0,
                w: req_w,
                h: req_h,
            },
        )
    }
}

pub fn apply_main_window_prefs(window: &WebviewWindow, app: &AppHandle, show_if_not_tray: bool) {
    apply_main_window_prefs_inner(window, app, show_if_not_tray, false);
}

fn apply_main_window_prefs_inner(
    window: &WebviewWindow,
    app: &AppHandle,
    show_if_not_tray: bool,
    user_requested: bool,
) {
    if user_requested {
        LAUNCHED_WITH_EXTERNAL_FG.store(false, Ordering::Release);
    }
    let prefs = app
        .try_state::<AppState>()
        .and_then(|s| s.prefs.lock().ok().map(|g| g.clone()))
        .unwrap_or_else(|| json!({}));

    let (target_mon, rect) = resolve_target_monitor_and_bounds(app, &prefs);
    if target_mon.is_some() {
        let _ = window.set_size(Size::Logical(LogicalSize {
            width: rect.w,
            height: rect.h,
        }));
        let _ = window.set_position(Position::Logical(LogicalPosition {
            x: rect.x,
            y: rect.y,
        }));
    } else {
        let _ = window.set_size(Size::Logical(LogicalSize {
            width: rect.w,
            height: rect.h,
        }));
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
    let background_open = !user_requested
        && (win32_windows::external_app_has_foreground()
            || LAUNCHED_WITH_EXTERNAL_FG.load(Ordering::Acquire));
    if start_maximized && !background_open {
        let _ = window.maximize();
    }

    if show_if_not_tray {
        if background_open {
            let fg_hint = STARTUP_EXTERNAL_FG_HWND.load(Ordering::Acquire);
            if !win32_windows::show_window_no_activate(window, fg_hint) {
                let _ = window.show();
            }
            // Clear WS_EX_NOACTIVATE after show settles on the UI thread while keeping the
            // window pinned at HWND_BOTTOM only if the launch is still in background mode.
            let win_clone = window.clone();
            let app_clone = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(250));
                let _ = app_clone.run_on_main_thread(move || {
                    win32_windows::set_window_no_activate_style(&win_clone, false);
                    if LAUNCHED_WITH_EXTERNAL_FG.load(Ordering::Acquire) {
                        win32_windows::push_window_to_bottom_no_activate(&win_clone);
                    }
                });
            });
        } else {
            win32_windows::bring_window_to_front(window);
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

pub fn create_splash_window(app: &AppHandle) {
    if MAIN_REVEALED.load(Ordering::Acquire) || app.get_webview_window(SPLASH_WINDOW_LABEL).is_some() {
        return;
    }
    let has_external_fg = launched_in_background();
    if has_external_fg {
        // An external (e.g. maximized) app owns foreground: skip the splash card so
        // launch never flashes or interrupts the user's active window.
        return;
    }
    let _ = SPLASH_STARTED_AT.set(Instant::now());
    let (prefs_snapshot, theme) = app
        .try_state::<AppState>()
        .and_then(|s| s.prefs.lock().ok().map(|g| g.clone()))
        .map(|p| {
            let t = p
                .get("appTheme")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| "oled".to_string());
            (p, t)
        })
        .unwrap_or_else(|| (json!({}), "oled".to_string()));
    let clean_theme: String = theme
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    let url = if clean_theme.is_empty() {
        "splash.html".to_string()
    } else {
        format!("splash.html?theme={clean_theme}")
    };
    let (target_mon, target_rect) = resolve_target_monitor_and_bounds(app, &prefs_snapshot);
    let mut builder = WebviewWindowBuilder::new(app, SPLASH_WINDOW_LABEL, WebviewUrl::App(url.into()))
        .title("Novium")
        .inner_size(300.0, 320.0)
        .decorations(false)
        .transparent(true)
        .always_on_top(false)
        .focused(false)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false);
    if target_mon.is_some() {
        let sx = (target_rect.x + (target_rect.w - 300.0) / 2.0).round();
        let sy = (target_rect.y + (target_rect.h - 320.0) / 2.0).round();
        builder = builder.position(sx, sy);
    } else {
        builder = builder.center();
    }
    if let Ok(splash) = builder.build() {
        let _ = splash.show();
        let _ = splash.set_focus();
    }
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
        let ui_handle = handle.clone();
        if handle
            .run_on_main_thread(move || {
                if let Some(splash) = ui_handle.get_webview_window(SPLASH_WINDOW_LABEL) {
                    win32_windows::disable_dwm_transitions(&splash);
                    let _ = splash.hide();
                }
                if let Some(main_win) = ui_handle.get_webview_window(MAIN_WINDOW_LABEL) {
                    let _ = main_win.set_background_color(Some(tauri::window::Color(9, 9, 11, 255)));
                    apply_main_window_prefs(&main_win, &ui_handle, true);
                }
            })
            .is_err()
        {
            MAIN_REVEALED.store(false, Ordering::Release);
            return;
        }
        std::thread::sleep(Duration::from_millis(80));
        let splash_handle = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            if let Some(splash) = splash_handle.get_webview_window(SPLASH_WINDOW_LABEL) {
                win32_windows::disable_dwm_transitions(&splash);
                let _ = splash.hide();
                let _ = splash.close();
            }
        });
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
    LAUNCHED_WITH_EXTERNAL_FG.store(false, Ordering::Release);
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let was_max = window.is_maximized().unwrap_or(false);
        win32_windows::bring_window_to_front(&window);
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        let _ = window.show();
        if was_max {
            let _ = window.unmaximize();
            let _ = window.maximize();
        }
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
    .background_color(tauri::window::Color(9, 9, 11, 255))
    .visible(false)
    .build()?;

    apply_main_window_prefs_inner(&window, app, true, true);
    Ok(window)
}

/// Safe entrypoint for main-thread callbacks (tray clicks, single-instance) and
/// sync commands: focuses an existing main window directly, or builds a fresh
/// main window on a worker thread so WebView2 init never deadlocks the UI loop.
pub fn ensure_main_window_async(app: &AppHandle) {
    if app.get_webview_window(MAIN_WINDOW_LABEL).is_some() {
        let _ = ensure_main_window(app);
        return;
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        let _ = ensure_main_window(&handle);
    });
}

pub fn hide_window_cleanly(window: &WebviewWindow) {
    win32_windows::disable_dwm_transitions(window);
    let _ = window.hide();
}

pub fn destroy_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        save_main_window_bounds(app, &window);
        hide_window_cleanly(&window);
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
    LAUNCHED_WITH_EXTERNAL_FG.store(false, Ordering::Release);
    win32_windows::bring_window_to_front(&window);
    let currently_maximized = window.is_maximized().map_err(|e| e.to_string())?;
    let next_maximized = if currently_maximized {
        window.unmaximize().map_err(|e| e.to_string())?;
        false
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        true
    };
    let _ = window.show();
    let _ = window.set_focus();
    Ok(next_maximized)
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
        .unwrap_or(true)
}

#[tauri::command]
pub fn close_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        save_main_window_bounds(&app, &win);
        hide_window_cleanly(&win);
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
            ensure_main_window_async(&app);
            Ok(())
        }
        Some(TrayAction::Hide) => {
            schedule_destroy_main_window(&app);
            Ok(())
        }
        Some(TrayAction::Exit) => {
            if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                save_main_window_bounds(&app, &win);
                hide_window_cleanly(&win);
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

    #[test]
    fn test_resolve_smart_bounds_preserves_clear_position() {
        let wa = RectF { x: 0.0, y: 0.0, w: 1536.0, h: 816.0 };
        let base = RectF { x: 100.0, y: 40.0, w: 920.0, h: 700.0 };
        let blocker = RectF { x: 1050.0, y: 40.0, w: 460.0, h: 700.0 };
        let out = resolve_smart_bounds(base, wa, &[blocker]);
        assert_eq!(out, base);
    }

    #[test]
    fn test_resolve_smart_bounds_avoids_left_side_window() {
        let wa = RectF { x: 0.0, y: 0.0, w: 1536.0, h: 816.0 };
        let base = RectF { x: 168.0, y: 28.0, w: 1200.0, h: 760.0 };
        let left_app = RectF { x: 0.0, y: 0.0, w: 600.0, h: 800.0 };
        let out = resolve_smart_bounds(base, wa, &[left_app]);
        assert!(
            out.intersection_area(left_app) < 1.0,
            "expected zero overlap with left app, got {out:?}"
        );
        assert!(out.x >= left_app.right() + SMART_GAP - 1.0);
        assert!(out.w >= MAIN_WINDOW_MIN_WIDTH && out.right() <= wa.right());
    }

    #[test]
    fn test_resolve_smart_bounds_cascades_and_minimizes_unavoidable_overlap() {
        let wa = RectF { x: 0.0, y: 0.0, w: 1536.0, h: 816.0 };
        let base = RectF { x: 168.0, y: 28.0, w: 1200.0, h: 760.0 };
        let center_app = RectF { x: 168.0, y: 28.0, w: 900.0, h: 700.0 };
        let out = resolve_smart_bounds(base, wa, &[center_app]);
        assert!(
            out.intersection_area(center_app) < base.intersection_area(center_app),
            "expected lower overlap than stacking directly on top: out={out:?}"
        );
        assert!(
            (out.x - center_app.x).abs() >= 28.0 || (out.y - center_app.y).abs() >= 28.0,
            "expected visible title/edge separation from center_app: out={out:?}"
        );
    }

    #[test]
    fn test_resolve_smart_bounds_ignores_maximized_backdrop() {
        let wa = RectF { x: 0.0, y: 0.0, w: 1536.0, h: 816.0 };
        let base = RectF { x: 168.0, y: 28.0, w: 1200.0, h: 760.0 };
        let maximized = RectF { x: 0.0, y: 0.0, w: 1536.0, h: 816.0 };
        let out = resolve_smart_bounds(base, wa, &[maximized]);
        assert_eq!(out, base);
    }
}
