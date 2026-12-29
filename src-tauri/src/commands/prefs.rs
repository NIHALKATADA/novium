use std::path::Path;
use std::sync::Mutex;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde_json::{json, Map, Value};
use tauri::State;

use crate::app_state::AppState;
use crate::commands::{atomic_write_json, merge_json_objects_recursive, read_json_safe};
use crate::paths::AppPaths;

const ENCRYPTED_PREF_SECRET_PREFIX: &str = "dpapi:v2:";

fn encrypt_pref_secret(plain: &str) -> Result<String, String> {
    let secret = crate::commands::epic::token_secret();
    let encrypted = crate::commands::epic::encrypt_tokens(&json!(plain), &secret)?;
    Ok(format!("{ENCRYPTED_PREF_SECRET_PREFIX}{}", B64.encode(encrypted)))
}

fn decrypt_pref_secret(stored: &str) -> Option<String> {
    let encoded = stored.strip_prefix(ENCRYPTED_PREF_SECRET_PREFIX)?;
    let raw = B64.decode(encoded).ok()?;
    let secret = crate::commands::epic::token_secret();
    match crate::commands::epic::decrypt_tokens(&raw, &secret).ok()? {
        Value::String(plain) => Some(plain),
        _ => None,
    }
}

fn decrypt_preferences_from_disk(mut prefs: Value) -> Value {
    if let Some(map) = prefs.as_object_mut() {
        if let Some(Value::String(stored)) = map.get("steamApiKey") {
            if let Some(plain) = decrypt_pref_secret(stored) {
                map.insert("steamApiKey".to_string(), Value::String(plain));
            }
        }
    }
    prefs
}

fn encrypt_preferences_for_disk(prefs: &Value) -> Result<Value, String> {
    let mut out = prefs.clone();
    if let Some(map) = out.as_object_mut() {
        if let Some(Value::String(plain)) = map.get("steamApiKey").cloned() {
            if !plain.trim().is_empty() && !plain.starts_with(ENCRYPTED_PREF_SECRET_PREFIX) {
                let encrypted = encrypt_pref_secret(&plain)?;
                map.insert("steamApiKey".to_string(), Value::String(encrypted));
            }
        }
    }
    Ok(out)
}

pub fn default_preferences() -> Value {
    let mut map = Map::new();
    let entries: &[(&str, Value)] = &[
        ("appTheme", json!("dracula")),
        ("dashboardCardLayout", json!("portrait")),
        ("language", json!("english")),
        ("uiLanguage", json!("english")),
        ("achievementLanguageManual", json!(false)),
        ("disableHardwareAcceleration", json!(false)),
        ("hwAccelDefaultMigrated", json!(true)),
        ("disablePlaytime", json!(false)),
        ("autoSaveBackupOnExit", json!(true)),
        ("showDashboardOnStart", json!(true)),
        ("finishedGames", json!([])),
        ("startMaximized", json!(false)),
        ("closeToTray", json!(true)),
        ("startInTray", json!(false)),
        ("launchOnGameStart", json!(true)),
        ("minimizeToTrayOnPlay", json!(false)),
        ("settingsCompactMode", json!(true)),
        ("showHiddenDescription", json!(false)),
        ("showBlacklistedGames", json!(false)),
        ("hideZeroCompletionGames", json!(false)),
        ("disablePlatinum", json!(false)),
        ("disableProgress", json!(false)),
        ("disableUpdate", json!(false)),
        ("disableAchievementScreenshot", json!(false)),
        ("disableAchievementRecords", json!(true)),
        ("disableProcessNameWatcher", json!(false)),
        ("lumaPlayWatcherEnabled", json!(false)),
        ("forceGlobalOverlayShortcuts", json!(false)),
        ("overlayControllerSupportEnabled", json!(false)),
        ("overlayControllerBackend", json!("auto")),
        ("overlayControllerToggleBinding", json!(["BACK", "START"])),
        ("overlayControllerControlModeBinding", json!(["LB", "RB"])),
        ("showCreateManualConfig", json!(false)),
        ("showNotificationRarityPercentage", json!(true)),
        ("trophyModeEnabled", json!(false)),
        ("trophyModeGoldThreshold", json!(20)),
        ("trophyModeSilverThreshold", json!(50)),
        ("ignoreLeadingArticlesSort", json!(true)),
        ("dashboard3dEffects", json!(false)),
        ("dashboard3dTiltX", json!(5)),
        ("dashboard3dTiltY", json!(5)),
        ("dashboard3dZoom", json!(102)),
        ("dashboard3dLift", json!(2)),
        ("dashboard3dPerspective", json!(900)),
        ("dashboard3dFollowMs", json!(100)),
        ("dashboard3dReturnMs", json!(200)),
        ("dashboardPreviewEnabled", json!(false)),
        ("dashboardPreviewAlwaysVisible", json!(false)),
        ("dashboardPreviewOnSelect", json!(false)),
        ("dashboardPreviewOnHover", json!(false)),
        ("dashboardContextBackground", json!(false)),
        ("dashboardControllerHints", json!(false)),
        ("dashboardCustomDensity", json!(false)),
        ("dashboardPortraitCardWidth", json!(160)),
        ("dashboardLandscapeCardWidth", json!(300)),
        ("dashboardMinCardsPerRow", json!(1)),
        ("dashboardMaxCardsPerRow", json!(0)),
        ("dashboardCardSpacing", json!(16)),
        ("dashboardRowSpacing", json!(16)),
        ("dashboardCardTitleLines", json!(1)),
        ("dashboardRecentPlayedLimit", json!(5)),
        ("dashboardRecentUnlocksLimit", json!(5)),
        ("dashboardAlmostCompletedLimit", json!(5)),
        ("dashboardCollapsedSections", json!([])),
        ("dashboardPreviewSize", json!({})),
        (
            "dashboardUiState",
            json!({
                "viewSections": "collections,configs,lastPlayed,almostComplete,recentUnlocks",
                "collectionFilter": "all",
                "platformFilter": "all"
            }),
        ),
        ("schemaLanguages", json!(["english"])),
        ("overlayShortcut", json!("")),
        ("overlayInteractShortcut", json!("\\")),
        ("overlayOpacity", json!(100)),
        ("overlayBackgroundTransparency", json!(0)),
        ("sound", json!("mute")),
        ("soundVolume", json!(100)),
        ("preset", json!("Clean")),
        ("position", json!("center-bottom")),
        ("notificationScale", json!(1)),
        ("notificationDuration", json!(0)),
        ("playtimeNotificationScale", json!(1)),
        ("windowZoomFactor", json!(1)),
        ("onScreenKeyboardEnabled", json!(false)),
        ("steamApiKey", json!("")),
        ("steamOfficialSteamId", json!("")),
        ("epicOfficialAccountId", json!("")),
        ("quickSetupCompleted", json!(false)),
        ("quickStartDismissed", json!(false)),
        ("quickStartCompletedSteps", json!({})),
        ("tutorialCompleted", json!(false)),
    ];
    for (k, v) in entries {
        map.insert((*k).to_string(), v.clone());
    }
    Value::Object(map)
}

fn mask_secret(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.chars().count() <= 4 {
        return "****".to_string();
    }
    let tail: String = trimmed
        .chars()
        .rev()
        .take(4)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("****{tail}")
}

pub fn sanitize_preferences_for_renderer(raw: &Value) -> Value {
    let mut obj = raw.as_object().cloned().unwrap_or_default();
    let masked = match obj.remove("steamApiKey") {
        Some(Value::String(s)) => mask_secret(&s),
        Some(_) => String::new(),
        None => obj
            .get("steamApiKeyMasked")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
    };
    obj.insert("steamApiKeyMasked".to_string(), Value::String(masked));
    Value::Object(obj)
}

pub fn load_or_init_prefs(paths: &AppPaths) -> Value {
    let mut base = default_preferences();
    let source_path = if paths.preferences_write_path.exists() {
        &paths.preferences_write_path
    } else {
        &paths.preferences_read_path
    };

    let mut migrated = false;
    if let Some(Value::Object(disk_map)) = read_json_safe(source_path) {
        if let Some(base_map) = base.as_object_mut() {
            let has_hw_flag = disk_map
                .get("hwAccelDefaultMigrated")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            merge_json_objects_recursive(base_map, &disk_map);
            if !has_hw_flag {
                if base_map
                    .get("disableHardwareAcceleration")
                    .and_then(Value::as_bool)
                    == Some(true)
                {
                    base_map.insert("disableHardwareAcceleration".to_string(), json!(false));
                }
                base_map.insert("hwAccelDefaultMigrated".to_string(), json!(true));
                migrated = true;
            }
        }
    }

    if migrated {
        let _ = crate::commands::atomic_write_json(&paths.preferences_write_path, &base);
    }

    decrypt_preferences_from_disk(base)
}

pub fn load_or_init_ui_state(paths: &AppPaths, prefs: &Value) -> Value {
    let mut base = prefs
        .get("dashboardUiState")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();

    if let Some(Value::Object(disk_map)) = read_json_safe(&paths.ui_state_write_path) {
        for (k, v) in disk_map {
            let is_empty_string = v.as_str().is_some_and(|s| s.trim().is_empty());
            if !v.is_null() && !is_empty_string {
                base.insert(k, v);
            }
        }
    }

    Value::Object(base)
}

fn empty_object() -> Value {
    Value::Object(Map::new())
}

fn stage_merged_object(
    current: &Value,
    patch: &Value,
    skip_keys: &[&str],
    default_base: fn() -> Value,
    err_msg: &str,
) -> Result<Value, String> {
    let patch_map = patch.as_object().ok_or_else(|| err_msg.to_string())?;
    let mut candidate = if current.is_object() {
        current.clone()
    } else {
        default_base()
    };

    if let Some(map) = candidate.as_object_mut() {
        for (k, v) in patch_map {
            if skip_keys.contains(&k.as_str()) {
                continue;
            }
            map.insert(k.clone(), v.clone());
        }
    }

    Ok(candidate)
}

fn persist_state_update(
    cache: &Mutex<Value>,
    write_lock: &Mutex<()>,
    write_path: &Path,
    patch: &Value,
    skip_keys: &[&str],
    default_base: fn() -> Value,
    lock_label: &str,
    err_msg: &str,
    encrypt_secrets: bool,
) -> Result<Value, String> {
    let _write_guard = write_lock
        .lock()
        .map_err(|_| format!("failed to lock {lock_label} writer"))?;

    let snapshot = {
        let guard = cache
            .lock()
            .map_err(|_| format!("failed to lock {lock_label}"))?;
        guard.clone()
    };

    let candidate = stage_merged_object(&snapshot, patch, skip_keys, default_base, err_msg)?;
    let disk_candidate = if encrypt_secrets {
        encrypt_preferences_for_disk(&candidate)?
    } else {
        candidate.clone()
    };
    atomic_write_json(write_path, &disk_candidate).map_err(|e| e.to_string())?;

    {
        let mut guard = cache
            .lock()
            .map_err(|_| format!("failed to lock {lock_label}"))?;
        *guard = candidate.clone();
    }

    Ok(candidate)
}

pub fn apply_preferences_update(
    prefs: &mut Value,
    patch: Value,
    write_path: &Path,
) -> Result<Value, String> {
    // Never let a masked placeholder overwrite or pollute the stored key field.
    let candidate = stage_merged_object(
        prefs,
        &patch,
        &["steamApiKeyMasked"],
        default_preferences,
        "preferences patch must be a JSON object",
    )?;
    let disk_candidate = encrypt_preferences_for_disk(&candidate)?;
    atomic_write_json(write_path, &disk_candidate).map_err(|e| e.to_string())?;
    *prefs = candidate;
    Ok(sanitize_preferences_for_renderer(prefs))
}

pub fn apply_ui_state_update(
    ui_state: &mut Value,
    patch: Value,
    write_path: &Path,
) -> Result<Value, String> {
    let candidate = stage_merged_object(
        ui_state,
        &patch,
        &[],
        empty_object,
        "dashboard UI state patch must be a JSON object",
    )?;
    atomic_write_json(write_path, &candidate).map_err(|e| e.to_string())?;
    *ui_state = candidate;
    Ok(ui_state.clone())
}

fn normalize_locale_lang(raw: Option<&str>) -> String {
    let candidate = raw.unwrap_or("").trim().to_ascii_lowercase();
    if candidate.is_empty() {
        return "english".to_string();
    }
    if candidate == "es-419" || candidate == "latam" {
        return "latam".to_string();
    }
    if candidate
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        candidate
    } else {
        "english".to_string()
    }
}

pub fn load_ui_translation(themes_default_dir: &Path, lang: Option<&str>) -> Value {
    let normalized = normalize_locale_lang(lang);
    let Some(locales_dir) = themes_default_dir.parent().map(|p| p.join("locales")) else {
        return Value::Object(Map::new());
    };

    let mut merged = match read_json_safe(&locales_dir.join("english.json")) {
        Some(Value::Object(map)) => map,
        _ => Map::new(),
    };

    if normalized != "english" {
        let lang_path = locales_dir.join(format!("{normalized}.json"));
        if let Some(Value::Object(localized)) = read_json_safe(&lang_path) {
            for (k, v) in localized {
                merged.insert(k, v);
            }
        }
    }

    Value::Object(merged)
}

#[tauri::command]
pub fn boot_init(state: State<'_, AppState>) -> Result<Value, String> {
    let (sanitized_prefs, disable_playtime) = {
        let prefs = state
            .prefs
            .lock()
            .map_err(|_| "failed to lock preferences state".to_string())?;
        let disable_playtime = prefs
            .get("disablePlaytime")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        (sanitize_preferences_for_renderer(&prefs), disable_playtime)
    };

    let ui_state = {
        let guard = state
            .ui_state
            .lock()
            .map_err(|_| "failed to lock UI state".to_string())?;
        guard.clone()
    };

    let platform = if cfg!(windows) {
        "win32"
    } else {
        std::env::consts::OS
    };

    Ok(json!({
        "preferences": sanitized_prefs,
        "dashboardUiState": ui_state,
        "disablePlaytime": disable_playtime,
        "version": env!("CARGO_PKG_VERSION"),
        "platform": platform,
    }))
}

#[tauri::command]
pub fn load_preferences(state: State<'_, AppState>) -> Result<Value, String> {
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?;
    Ok(sanitize_preferences_for_renderer(&prefs))
}

#[tauri::command]
pub fn preferences_update(
    patch: Value,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let committed = persist_state_update(
        &state.prefs,
        &state.prefs_write_lock,
        &state.paths.preferences_write_path,
        &patch,
        &["steamApiKeyMasked"],
        default_preferences,
        "preferences state",
        "preferences patch must be a JSON object",
        true,
    )?;
    if let Some(obj) = patch.as_object() {
        if obj.keys().any(|k| k.starts_with("overlayController")) {
            crate::commands::controller::sync_controller_prefs_global(&committed);
        }
        if obj.keys().any(|k| k == "disableAchievementRecords" || k.starts_with("record")) {
            crate::commands::media_capture::sync_recorder_state(&state.paths, &committed);
        }
        if obj.keys().any(|k| {
            k == "finishedGames" || k == "blacklistedAppIds" || k == "blacklistedConfigKeys"
        }) {
            crate::commands::mobile_sync::schedule_debounced_sync_detached(state.paths.clone());
        }
    }
    Ok(sanitize_preferences_for_renderer(&committed))
}

#[tauri::command]
pub fn save_dashboard_ui_state(patch: Value, state: State<'_, AppState>) -> Result<Value, String> {
    persist_state_update(
        &state.ui_state,
        &state.ui_state_write_lock,
        &state.paths.ui_state_write_path,
        &patch,
        &[],
        empty_object,
        "UI state",
        "dashboard UI state patch must be a JSON object",
        false,
    )
}

#[tauri::command]
pub fn get_ui_translation(lang: Option<String>, state: State<'_, AppState>) -> Value {
    let effective_lang = lang
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            state.prefs.lock().ok().and_then(|prefs| {
                prefs
                    .get("uiLanguage")
                    .or_else(|| prefs.get("language"))
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
        });
    load_ui_translation(&state.paths.themes_default_dir, effective_lang.as_deref())
}

#[tauri::command]
pub fn app_get_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::atomic_write_json;
    use crate::paths::resolve_app_paths;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn test_corrupt_preferences_falls_back_to_defaults() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);

        fs::create_dir_all(&paths.write_user_data_dir).unwrap();
        fs::write(&paths.preferences_write_path, "{broken json").unwrap();

        let prefs = load_or_init_prefs(&paths);
        assert_eq!(prefs["appTheme"], "dracula");
        assert_eq!(prefs["dashboardCardLayout"], "portrait");
        assert_eq!(prefs["disableHardwareAcceleration"], false);
        assert_eq!(prefs["hwAccelDefaultMigrated"], true);
        assert_eq!(prefs["closeToTray"], true);
    }

    #[test]
    fn test_hw_accel_default_migration_runs_once() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        fs::create_dir_all(&paths.write_user_data_dir).unwrap();

        // Legacy prefs without hwAccelDefaultMigrated flip true -> false once
        let legacy = serde_json::json!({ "disableHardwareAcceleration": true });
        atomic_write_json(&paths.preferences_write_path, &legacy).unwrap();
        let migrated = load_or_init_prefs(&paths);
        assert_eq!(migrated["disableHardwareAcceleration"], false);
        assert_eq!(migrated["hwAccelDefaultMigrated"], true);

        // Explicit future opt-out after migration must be preserved
        let opt_out = serde_json::json!({
            "disableHardwareAcceleration": true,
            "hwAccelDefaultMigrated": true
        });
        atomic_write_json(&paths.preferences_write_path, &opt_out).unwrap();
        let persisted = load_or_init_prefs(&paths);
        assert_eq!(persisted["disableHardwareAcceleration"], true);
        assert_eq!(persisted["hwAccelDefaultMigrated"], true);
    }

    #[test]
    fn test_atomic_write_updates_file_cleanly() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let target = tmp.path().join("nested").join("preferences.json");

        let payload = serde_json::json!({
            "appTheme": "oled",
            "disablePlaytime": true
        });
        atomic_write_json(&target, &payload).expect("atomic write should succeed");

        let read_back: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&target).unwrap()).unwrap();
        assert_eq!(read_back, payload);

        let parent = target.parent().unwrap();
        let entries: Vec<_> = fs::read_dir(parent)
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(entries, vec!["preferences.json".to_string()]);
    }

    #[test]
    fn test_preferences_update_merges_and_masks_secret() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);

        let mut prefs = default_preferences();
        prefs["steamApiKey"] = serde_json::json!("SECRET1234");

        let sanitized = apply_preferences_update(
            &mut prefs,
            serde_json::json!({ "appTheme": "oled" }),
            &paths.preferences_write_path,
        )
        .expect("update should succeed");

        let disk: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&paths.preferences_write_path).unwrap())
                .unwrap();
        let stored_key = disk["steamApiKey"].as_str().unwrap_or("");
        assert!(stored_key.starts_with(ENCRYPTED_PREF_SECRET_PREFIX));
        assert!(!stored_key.contains("SECRET1234"));
        assert_eq!(disk["appTheme"], "oled");

        let reloaded = load_or_init_prefs(&paths);
        assert_eq!(reloaded["steamApiKey"], "SECRET1234");
        assert_eq!(reloaded["appTheme"], "oled");

        assert!(sanitized.get("steamApiKey").is_none());
        assert_eq!(sanitized["steamApiKeyMasked"], "****1234");
        assert_eq!(sanitized["appTheme"], "oled");
    }

    #[test]
    fn test_legacy_plaintext_steam_api_key_loads() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        fs::create_dir_all(&paths.write_user_data_dir).unwrap();
        fs::write(
            &paths.preferences_write_path,
            r#"{"steamApiKey":"LEGACYKEY99","appTheme":"dracula"}"#,
        )
        .unwrap();
        let prefs = load_or_init_prefs(&paths);
        assert_eq!(prefs["steamApiKey"], "LEGACYKEY99");
    }

    #[test]
    fn test_save_dashboard_ui_state_merges_and_persists() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let roaming = tmp.path().join("roaming");
        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), roaming, false);
        let prefs = default_preferences();
        let mut ui_state = load_or_init_ui_state(&paths, &prefs);

        let merged = apply_ui_state_update(
            &mut ui_state,
            serde_json::json!({ "platformFilter": "steam" }),
            &paths.ui_state_write_path,
        )
        .expect("ui state update should succeed");

        assert_eq!(merged["platformFilter"], "steam");
        assert_eq!(merged["collectionFilter"], "all");
        let reloaded = load_or_init_ui_state(&paths, &prefs);
        assert_eq!(reloaded["platformFilter"], "steam");
    }

    #[test]
    fn test_get_ui_translation_merges_english_and_rejects_traversal() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let themes_dir = tmp.path().join("ui/assets/themes");
        let locales_dir = tmp.path().join("ui/assets/locales");
        fs::create_dir_all(&themes_dir).unwrap();
        fs::create_dir_all(&locales_dir).unwrap();

        fs::write(
            locales_dir.join("english.json"),
            r#"{"hello":"Hello","onlyEnglish":"Fallback"}"#,
        )
        .unwrap();
        fs::write(
            locales_dir.join("latam.json"),
            r#"{"hello":"Hola"}"#,
        )
        .unwrap();

        let latam = load_ui_translation(&themes_dir, Some("es-419"));
        assert_eq!(latam["hello"], "Hola");
        assert_eq!(latam["onlyEnglish"], "Fallback");

        let safe_fallback = load_ui_translation(&themes_dir, Some("../evil"));
        assert_eq!(safe_fallback["hello"], "Hello");
    }

    #[test]
    fn test_preferences_update_write_failure_preserves_in_memory_state() {
        let tmp = tempfile::tempdir().expect("tempdir");
        // Block parent directory creation by creating a regular file at the parent path.
        let blocking_file = tmp.path().join("not-a-dir");
        fs::write(&blocking_file, "occupied").unwrap();
        let bad_target = blocking_file.join("preferences.json");

        let mut prefs = default_preferences();
        prefs["steamApiKey"] = serde_json::json!("SECRET1234");
        let original = prefs.clone();

        let err = apply_preferences_update(
            &mut prefs,
            serde_json::json!({ "appTheme": "oled" }),
            &bad_target,
        )
        .expect_err("write to blocked path should fail");
        assert!(!err.is_empty());
        assert_eq!(prefs, original);

        let paths = resolve_app_paths(PathBuf::from(r"C:\app\resources"), tmp.path().to_path_buf(), false);
        let state = AppState::new(paths);
        *state.prefs.lock().unwrap() = original.clone();
        let state_err = persist_state_update(
            &state.prefs,
            &state.prefs_write_lock,
            &bad_target,
            &serde_json::json!({ "appTheme": "oled" }),
            &["steamApiKeyMasked"],
            default_preferences,
            "preferences state",
            "preferences patch must be a JSON object",
            true,
        )
        .expect_err("persisted update to blocked path should fail");
        assert!(!state_err.is_empty());
        assert_eq!(*state.prefs.lock().unwrap(), original);
    }

    #[test]
    fn test_ui_state_update_write_failure_preserves_in_memory_state() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let blocking_file = tmp.path().join("not-a-dir");
        fs::write(&blocking_file, "occupied").unwrap();
        let bad_target = blocking_file.join("dashboard-ui-state.json");

        let mut ui_state = serde_json::json!({ "platformFilter": "all" });
        let original = ui_state.clone();

        let err = apply_ui_state_update(
            &mut ui_state,
            serde_json::json!({ "platformFilter": "steam" }),
            &bad_target,
        )
        .expect_err("write to blocked path should fail");
        assert!(!err.is_empty());
        assert_eq!(ui_state, original);
    }
}
