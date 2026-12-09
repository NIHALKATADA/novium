use std::path::PathBuf;
use std::sync::atomic::Ordering;

use tauri::{Manager, RunEvent, WindowEvent};

pub mod app_state;
pub mod paths;
pub mod tray;
pub mod window_mgr;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let live_appdata = std::env::args().any(|arg| arg == "--live-appdata");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            let _ = window_mgr::ensure_main_window(app);
        }))
        .setup(move |app| {
            let resource_dir = app
                .path()
                .resource_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let roaming_dir = dirs::config_dir()
                .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
                .unwrap_or_else(|| PathBuf::from("."));

            let resolved_paths = paths::resolve_app_paths(resource_dir, roaming_dir, live_appdata);
            app.manage(app_state::AppState::new(resolved_paths));
            tray::init_tray(app.handle())?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == window_mgr::MAIN_WINDOW_LABEL {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let app_handle = window.app_handle().clone();
                    let allow_exit = app_handle
                        .try_state::<app_state::AppState>()
                        .map(|s| s.allow_exit.load(Ordering::SeqCst))
                        .unwrap_or(false);
                    if !allow_exit {
                        api.prevent_close();
                        let app_for_destroy = app_handle.clone();
                        let _ = app_handle.run_on_main_thread(move || {
                            window_mgr::destroy_main_window(&app_for_destroy);
                        });
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            window_mgr::minimize_window,
            window_mgr::maximize_window,
            window_mgr::close_window,
            window_mgr::tray_action,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            let allow_exit = app_handle
                .try_state::<app_state::AppState>()
                .map(|s| s.allow_exit.load(Ordering::SeqCst))
                .unwrap_or(false);
            if !allow_exit {
                api.prevent_exit();
            }
        }
    });
}
