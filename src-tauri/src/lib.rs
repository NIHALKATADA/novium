use std::path::PathBuf;
use std::sync::atomic::Ordering;

use tauri::{Manager, RunEvent, WindowEvent};

pub mod app_state;
pub mod commands;
pub mod paths;
pub mod protocol;
pub mod tray;
pub mod window_mgr;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let live_appdata = std::env::args().any(|arg| arg == "--live-appdata");

    let app = tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("achmedia", |_ctx, request, responder| {
            tauri::async_runtime::spawn_blocking(move || {
                let response = protocol::handle_achmedia_request(&request);
                responder.respond(response);
            });
        })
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
            let state = app_state::AppState::new(resolved_paths);
            state.hydrate_from_disk();
            app.manage(state);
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
                    let close_to_tray = window_mgr::should_close_to_tray(&app_handle);
                    if !allow_exit && close_to_tray {
                        api.prevent_close();
                        window_mgr::schedule_destroy_main_window(&app_handle);
                    } else if let Some(state) = app_handle.try_state::<app_state::AppState>() {
                        state.allow_exit.store(true, Ordering::SeqCst);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            window_mgr::minimize_window,
            window_mgr::maximize_window,
            window_mgr::close_window,
            window_mgr::tray_action,
            commands::prefs::boot_init,
            commands::prefs::load_preferences,
            commands::prefs::preferences_update,
            commands::prefs::save_dashboard_ui_state,
            commands::prefs::get_ui_translation,
            commands::prefs::app_get_version,
            commands::themes::themes_list,
            commands::themes::themes_reload,
            commands::configs::load_configs,
            commands::configs::get_config_by_name,
            commands::configs::blacklist_list,
            commands::configs::check_executable_exists,
            commands::configs::config_select_active,
            commands::configs::config_clear_active,
            commands::configs::config_get_active_selection,
            commands::achievements::load_achievement_data,
            commands::achievements::load_saved_achievements,
            commands::dashboard::dashboard_summary_bootstrap,
            commands::dashboard::dashboard_summary_validate,
            commands::dashboard::dashboard_artwork,
            commands::dashboard::check_local_game_image_meta,
            commands::dashboard::check_local_game_header_meta,
            commands::dashboard::dashboard_set_open,
            commands::dashboard::dashboard_is_open,
            commands::media::resolve_icon_url,
            commands::media::get_sound_files,
            commands::media::get_sound_path,
            commands::media::load_presets,
            commands::media::load_san_presets,
            commands::media::collections_list,
            commands::media::folders_list,
            commands::media::playtime_get_totals,
            commands::media::playtime_last_played,
            commands::presets::load_native_preset_draft,
            commands::presets::list_native_preset_logos,
            commands::presets::list_san_designer_templates,
            commands::presets::load_san_preset_draft,
            commands::presets::save_custom_preset,
            commands::presets::save_san_custom_preset,
            commands::presets::prepare_preset_bundle,
            commands::notifications::list_notification_displays,
            commands::notifications::show_notification_popup,
            commands::notifications::reveal_notification_popup,
            commands::notifications::get_notification_popup_payload,
            commands::notifications::close_notification_popup,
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
