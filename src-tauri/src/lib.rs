use std::path::PathBuf;
use std::sync::atomic::Ordering;

use tauri::{Manager, RunEvent, WindowEvent};

pub mod app_state;
pub mod commands;
pub mod paths;
pub mod protocol;
pub mod tray;
pub mod watchers;
pub mod window_mgr;

#[cfg(target_os = "windows")]
fn configure_webview2_browser_args(live_appdata: bool) {
    let roaming_dir = dirs::config_dir()
        .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."));
    let paths = paths::resolve_app_paths(PathBuf::from("."), roaming_dir, live_appdata);
    let prefs_val = commands::read_json_safe(&paths.preferences_write_path)
        .or_else(|| commands::read_json_safe(&paths.preferences_read_path));
    let disable_hw_accel = match prefs_val {
        Some(ref v) => {
            let migrated = v
                .get("hwAccelDefaultMigrated")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            let raw = v
                .get("disableHardwareAcceleration")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            if !migrated && raw { false } else { raw }
        }
        None => false,
    };

    let existing = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
    let next = build_webview2_browser_args(&existing, disable_hw_accel);
    if !next.is_empty() {
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", next);
    }
}

#[cfg(any(target_os = "windows", test))]
fn build_webview2_browser_args(existing: &str, disable_hw_accel: bool) -> String {
    let mut parts: Vec<String> = existing
        .split_whitespace()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    let mut desired = vec![
        "--renderer-process-limit=1",
        "--enable-low-end-device-mode",
        "--disable-gpu-compositing",
        "--disable-gpu-rasterization",
        "--disable-accelerated-2d-canvas",
        "--disable-webgl",
        "--disable-gpu-shader-disk-cache",
        "--num-raster-threads=1",
        "--js-flags=--max-old-space-size=64",
        "--disk-cache-size=16777216",
        "--media-cache-size=8388608",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-extensions",
        "--disable-sync",
        "--disable-spell-checking",
        "--disable-features=BackForwardCache,SpareRendererForSitePerProcess,MediaRouter,OptimizationHints,Translate,PaintHolding,SkiaGraphite,CanvasOopRasterization",
    ];
    if disable_hw_accel {
        desired.insert(0, "--disable-gpu");
    }
    for flag in desired {
        let key = flag.split('=').next().unwrap_or(flag);
        if !parts.iter().any(|p| p.split('=').next().unwrap_or(p) == key) {
            parts.push(flag.to_string());
        }
    }
    parts.join(" ")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let live_appdata = std::env::args().any(|arg| arg == "--live-appdata");
    if std::env::args().any(|arg| arg == "--game-watcher") {
        watchers::run_headless_game_watcher(live_appdata);
        return;
    }
    let force_start_in_tray = std::env::args().any(|arg| arg == "--start-in-tray");
    let _main_app_mutex = watchers::acquire_main_app_mutex();
    window_mgr::latch_startup_foreground();
    #[cfg(target_os = "windows")]
    configure_webview2_browser_args(live_appdata);

    let thumbs_roaming = dirs::config_dir()
        .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."));
    let thumbs_cache_dir = paths::resolve_app_paths(PathBuf::from("."), thumbs_roaming, live_appdata)
        .write_user_data_dir
        .join("cache")
        .join("thumbs");

    let app = tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("achmedia", move |_ctx, request, responder| {
            let thumbs_dir = thumbs_cache_dir.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let response =
                    protocol::handle_achmedia_request_with_cache(&request, Some(thumbs_dir.as_path()));
                responder.respond(response);
            });
        })
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if !argv.iter().any(|a| a == "--start-in-tray") {
                window_mgr::ensure_main_window_async(app);
            }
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
            let start_in_tray = force_start_in_tray
                || state
                    .prefs
                    .lock()
                    .ok()
                    .and_then(|p| p.get("startInTray").and_then(serde_json::Value::as_bool))
                    .unwrap_or(false);
            let overlay_shortcut = state
                .prefs
                .lock()
                .ok()
                .and_then(|p| p.get("overlayShortcut").and_then(serde_json::Value::as_str).map(str::to_string))
                .unwrap_or_default();
            let initial_prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| serde_json::json!({}));
            let _ = commands::playtime::sync_steam_localconfig_playtime(&state.paths, &initial_prefs);
            let launch_on_game_start = initial_prefs
                .get("launchOnGameStart")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(true);
            if launch_on_game_start {
                let _ = commands::system_data::sync_game_watcher_daemon(true, &state.paths);
            }
            app.manage(state);
            if let Some(st) = app.try_state::<app_state::AppState>() {
                commands::system_data::append_app_log(
                    &st.paths.logs_dir,
                    "INFO",
                    &format!("Novium v{} started.", env!("CARGO_PKG_VERSION")),
                );
            }
            tray::init_tray(app.handle())?;
            watchers::spawn_background_watchers(app.handle().clone());
            let epic_boot_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                commands::epic::sync_epic_official_configs_background(epic_boot_handle, "startup")
                    .await;
            });
            let unofficial_boot_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(4)).await;
                commands::folders::sync_unofficial_games_background(unofficial_boot_handle).await;
            });
            let mobile_boot_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                commands::mobile_sync::sync_on_startup_background(mobile_boot_handle).await;
            });
            commands::controller::sync_controller_prefs(app.handle(), &initial_prefs);
            commands::controller::spawn_controller_watcher(app.handle().clone());
            if !overlay_shortcut.trim().is_empty() {
                commands::overlay::spawn_overlay_hotkey_listener(app.handle().clone(), &overlay_shortcut);
            }

            if let Some(main_win) = app.get_webview_window(window_mgr::MAIN_WINDOW_LABEL) {
                let _ = main_win.set_background_color(Some(tauri::window::Color(9, 9, 11, 255)));
                if start_in_tray {
                    window_mgr::schedule_destroy_main_window(app.handle());
                } else {
                    if window_mgr::launched_in_background() {
                        window_mgr::set_no_activate_style(&main_win, true);
                    }
                    window_mgr::apply_main_window_prefs(&main_win, app.handle(), false);
                    window_mgr::create_splash_window(app.handle());
                    let fallback_handle = app.handle().clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(16000));
                        window_mgr::reveal_main_and_close_splash(&fallback_handle);
                    });
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label();
            if label == window_mgr::MAIN_WINDOW_LABEL {
                if let WindowEvent::Focused(focused) = event {
                    watchers::on_main_window_focus_changed(window.app_handle(), *focused);
                } else if matches!(event, WindowEvent::Resized(_) | WindowEvent::Destroyed) {
                    watchers::sync_window_power_state(window.app_handle());
                } else if let WindowEvent::CloseRequested { api, .. } = event {
                    let app_handle = window.app_handle().clone();
                    if let Some(win) = app_handle.get_webview_window(window_mgr::MAIN_WINDOW_LABEL) {
                        window_mgr::save_main_window_bounds(&app_handle, &win);
                    }
                    let allow_exit = app_handle
                        .try_state::<app_state::AppState>()
                        .map(|s| s.allow_exit.load(Ordering::SeqCst))
                        .unwrap_or(false);
                    let close_to_tray = window_mgr::should_close_to_tray(&app_handle);
                    if !allow_exit && close_to_tray {
                        api.prevent_close();
                        window_mgr::schedule_destroy_main_window(&app_handle);
                    } else {
                        if let Some(win) = app_handle.get_webview_window(window_mgr::MAIN_WINDOW_LABEL) {
                            window_mgr::hide_window_cleanly(&win);
                        }
                        if let Some(state) = app_handle.try_state::<app_state::AppState>() {
                            state.allow_exit.store(true, Ordering::SeqCst);
                        }
                    }
                }
            } else if matches!(event, WindowEvent::Destroyed)
                && (label.starts_with(commands::notifications::NOTIFICATION_POPUP_LABEL_PREFIX)
                    || label == "notification-popup")
            {
                commands::notifications::on_popup_window_destroyed(window.app_handle(), label);
            }
        })
        .invoke_handler(tauri::generate_handler![
            window_mgr::minimize_window,
            window_mgr::maximize_window,
            window_mgr::close_window,
            window_mgr::tray_action,
            window_mgr::set_window_zoom,
            window_mgr::get_window_position,
            window_mgr::get_display_workarea,
            window_mgr::boot_reveal_main_window,
            commands::prefs::boot_init,
            commands::prefs::load_preferences,
            commands::prefs::preferences_update,
            commands::prefs::save_dashboard_ui_state,
            commands::prefs::get_ui_translation,
            commands::prefs::app_get_version,
            commands::themes::themes_list,
            commands::themes::themes_reload,
            commands::themes::themes_save_custom,
            commands::configs::load_configs,
            commands::configs::get_config_by_name,
            commands::configs::blacklist_list,
            commands::configs::check_executable_exists,
            commands::configs::config_select_active,
            commands::configs::config_clear_active,
            commands::configs::config_get_active_selection,
            commands::configs::save_config,
            commands::configs::rename_and_save_config,
            commands::configs::delete_config,
            commands::configs::config_blacklist,
            commands::configs::blacklist_add_manual,
            commands::configs::blacklist_reset,
            commands::configs::blacklist_check,
            commands::configs::config_get_by_appid,
            commands::configs::config_set_achievement_language,
            commands::configs::x360recomp_set_profile,
            commands::achievements::load_achievement_data,
            commands::achievements::load_saved_achievements,
            commands::achievements::achievement_manual_state,
            commands::achievements::achievement_pins_set,
            commands::achievements::platinum_manual,
            commands::achievements::rarity_refresh_selected_config,
            commands::achievements::platinum_find_selected_config,
            commands::achievements::schema_regenerate,
            commands::dashboard::dashboard_summary_bootstrap,
            commands::dashboard::dashboard_summary_validate,
            commands::dashboard::dashboard_summary_upsert_many,
            commands::dashboard::dashboard_summary_invalidate_platform,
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
            commands::folders::folders_list,
            commands::folders::folders_add,
            commands::folders::folders_remove,
            commands::folders::folders_block,
            commands::folders::folders_unblock,
            commands::folders::folders_rescan,
            commands::folders::generate_auto_configs,
            commands::folders::generation_progress_get_active,
            commands::folders::boot_onboarding_state,
            commands::folders::boot_onboarding_discover,
            commands::folders::boot_onboarding_apply,
            commands::folders::boot_onboarding_skip,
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
            commands::epic::epic_official_status,
            commands::epic::epic_official_connect,
            commands::epic::epic_official_disconnect,
            commands::epic::epic_official_import_library,
            commands::epic::epic_official_pull_cloud_saves,
            commands::epic::resolve_epic_store_url,
            commands::epic::open_external_url,
            commands::dialogs::select_folder,
            commands::dialogs::select_screenshot_folder,
            commands::dialogs::get_default_screenshot_folder,
            commands::dialogs::select_record_folder,
            commands::dialogs::get_default_record_folder,
            commands::dialogs::select_file,
            commands::dialogs::select_image_file,
            commands::dialogs::select_executable,
            commands::dialogs::read_local_image_data_url,
            commands::dialogs::choose_san_preset_asset,
            commands::launch_store::launch_executable,
            commands::launch_store::find_game_executable,
            commands::launch_store::find_all_game_executables,
            commands::launch_store::cancel_executable_search,
            commands::launch_store::open_ea_app,
            commands::launch_store::resolve_gog_store_url,
            commands::launch_store::resolve_playstation_store_url,
            commands::launch_store::uplay_steam_appid,
            commands::artwork::config_set_custom_cover_path,
            commands::artwork::config_set_custom_header_path,
            commands::artwork::artwork_sources,
            commands::artwork::artwork_download,
            commands::artwork::artwork_ensure,
            commands::artwork::ensure_game_header,
            commands::artwork::redownload_game_header,
            commands::artwork::save_game_image,
            commands::artwork::dashboard_ensure_artwork,
            commands::artwork::dashboard_refresh_game_details,
            commands::artwork::covers_steam_product_assets,
            commands::artwork::covers_steamdb,
            commands::artwork::covers_steamgriddb,
            commands::artwork::covers_epic_catalog_images,
            commands::collections::collections_create,
            commands::collections::collections_update,
            commands::collections::collections_delete,
            commands::collections::collections_pick_image,
            commands::collections::collections_choose_image,
            commands::collections::collections_remove_image,
            commands::collections::collections_add_games,
            commands::collections::collections_remove_games,
            commands::system_data::startup_get_start_with_windows,
            commands::system_data::startup_set_start_with_windows,
            commands::system_data::startup_get_launch_on_game_start,
            commands::system_data::startup_set_launch_on_game_start,
            commands::system_data::settings_changelogs_list,
            commands::system_data::settings_logs_list_sources,
            commands::system_data::settings_logs_subscribe,
            commands::system_data::settings_logs_unsubscribe,
            commands::system_data::settings_logs_open_folder,
            commands::system_data::log_ui_event,
            commands::system_data::profile_backup_export,
            commands::system_data::profile_backup_choose_restore,
            commands::system_data::profile_backup_restore,
            commands::system_data::tray_recent_games,
            commands::system_data::tray_recent_game,
            commands::playtime::playtime_get_total,
            commands::playtime::playtime_set_total,
            commands::save_parsers::parse_stats_bin,
            commands::save_parsers::inspect_game_save_parser,
            commands::save_parsers::list_save_parser_specs,
            commands::save_parsers::save_custom_parser_spec,
            commands::overlay::toggle_overlay,
            commands::overlay::overlay_preview_opacity,
            commands::overlay::overlay_preview_background_transparency,
            commands::overlay::overlay_request_focus,
            commands::overlay::overlay_drag_region,
            commands::overlay::set_window_position,
            commands::overlay::ach_table_view_state,
            commands::overlay::ach_table_get_view_state,
            commands::overlay::request_current_config,
            commands::overlay::update_overlay_shortcut,
            commands::media_capture::achievement_media_list,
            commands::media_capture::achievement_media_gallery,
            commands::media_capture::open_achievement_media,
            commands::media_capture::record_replay_status,
            commands::media_capture::notification_screenshot_ready,
            commands::media_capture::notification_record_visible,
            commands::controller::overlay_controller_get_state,
            commands::accounts::steam_official_list_accounts,
            commands::accounts::steam_cloud_status,
            commands::accounts::steam_cloud_connect,
            commands::accounts::steam_cloud_disconnect,
            commands::accounts::steam_cloud_pull_saves,
            commands::accounts::steam_cloud_list_remote_games,
            commands::accounts::steam_cloud_pull_selected_saves,
            commands::accounts::retroachievements_status,
            commands::accounts::retroachievements_connect,
            commands::accounts::retroachievements_disconnect,
            commands::accounts::retroachievements_import_library,
            commands::accounts::xbox_pc_status,
            commands::accounts::xbox_pc_connect,
            commands::accounts::xbox_pc_disconnect,
            commands::accounts::xbox_pc_import_library,
            commands::achievement_enabler::achievement_enabler_open,
            commands::achievement_enabler::achievement_enabler_command,
            commands::system_data::app_update_download,
            commands::system_data::app_update_install,
            commands::save_backups::save_backup_status,
            commands::save_backups::save_backup_run,
            commands::save_backups::save_backup_restore,
            commands::save_backups::save_backup_cloud_sync,
            commands::save_backups::save_backup_open_folder,
            commands::save_backups::save_backup_game_slots,
            commands::save_backups::save_backup_rename_slot,
            commands::save_backups::save_backup_delete_slot,
            commands::save_backups::save_backup_set_cloud_filter,
            commands::save_backups::save_bundle_export,
            commands::save_backups::save_bundle_import_inspect,
            commands::save_backups::save_bundle_import_apply,
            commands::save_backups::save_backup_install_ludusavi,
            commands::mobile_sync::mobile_sync_status,
            commands::mobile_sync::mobile_sync_connect,
            commands::mobile_sync::mobile_sync_disconnect,
            commands::mobile_sync::mobile_sync_sync_now,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        match event {
            RunEvent::ExitRequested { api, .. } => {
                let allow_exit = app_handle
                    .try_state::<app_state::AppState>()
                    .map(|s| s.allow_exit.load(Ordering::SeqCst))
                    .unwrap_or(false);
                if !allow_exit {
                    api.prevent_exit();
                } else {
                    commands::media_capture::shutdown_recorder();
                }
            }
            RunEvent::Exit => {
                commands::media_capture::shutdown_recorder();
            }
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::build_webview2_browser_args;

    #[test]
    fn preserves_existing_cdp_port_and_applies_memory_flags() {
        let args = build_webview2_browser_args("--remote-debugging-port=9229", true);
        assert!(args.contains("--remote-debugging-port=9229"));
        assert!(args.split_whitespace().any(|f| f == "--disable-gpu"));
        assert!(args.contains("--renderer-process-limit=1"));
        assert!(args.contains("--enable-low-end-device-mode"));
        assert!(args.contains("--disable-gpu-compositing"));
        assert!(args.contains("--num-raster-threads=1"));
        let args_gpu = build_webview2_browser_args("--remote-debugging-port=9229", false);
        assert!(!args_gpu.split_whitespace().any(|f| f == "--disable-gpu"));
        assert!(args_gpu.contains("--remote-debugging-port=9229"));
        assert!(args_gpu.contains("--disable-gpu-compositing"));
        assert!(args_gpu.contains("--enable-low-end-device-mode"));
    }
}
