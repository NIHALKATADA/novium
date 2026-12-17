use std::fs;
use std::path::{Component, Path, PathBuf, Prefix};

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use serde_json::{json, Value};

use crate::protocol::is_allowed_media_extension;

const MAX_DATA_URL_BYTES: u64 = 16 * 1024 * 1024;
const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico", "svg"];
const FONT_EXTENSIONS: &[&str] = &["ttf", "otf", "woff", "woff2"];

fn is_unsafe_file_path(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.chars().any(|ch| matches!(ch, '\0' | '\r' | '\n' | '\t'))
        || trimmed.starts_with("//")
        || trimmed.starts_with("\\\\")
        || trimmed.starts_with("/\\")
        || trimmed.starts_with("\\/")
    {
        return true;
    }
    path.components().any(|c| match c {
        Component::ParentDir => true,
        Component::Prefix(prefix) => !matches!(prefix.kind(), Prefix::Disk(_)),
        _ => false,
    })
}

fn is_writable_dir(dir: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(dir).map_err(|e| format!("Cannot create directory {}: {e}", dir.display()))?;
    let probe = dir.join(format!(".ach_write_probe_{}", std::process::id()));
    fs::write(&probe, b"ok").map_err(|e| format!("Directory is not writable {}: {e}", dir.display()))?;
    let _ = fs::remove_file(&probe);
    Ok(dir.to_path_buf())
}

fn default_screenshot_dir_path() -> PathBuf {
    dirs::picture_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Achievements Screenshots")
}

fn default_record_dir_path() -> PathBuf {
    dirs::video_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Achievements Records")
}

fn mime_for_extension(ext: &str) -> Option<&'static str> {
    match ext.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "svg" => Some("image/svg+xml"),
        "bmp" => Some("image/bmp"),
        "avif" => Some("image/avif"),
        "ico" => Some("image/x-icon"),
        "ttf" => Some("font/ttf"),
        "otf" => Some("font/otf"),
        "woff" => Some("font/woff"),
        "woff2" => Some("font/woff2"),
        _ => None,
    }
}

pub fn read_local_file_as_data_url(path: &Path, allowed_exts: &[&str]) -> Result<(String, String), String> {
    if is_unsafe_file_path(path) {
        return Err("Invalid file path.".to_string());
    }
    let meta = fs::metadata(path).map_err(|e| format!("File cannot be read: {e}"))?;
    if !meta.is_file() {
        return Err("Target path is not a file.".to_string());
    }
    if meta.len() > MAX_DATA_URL_BYTES {
        return Err("Selected file exceeds 16 MB size limit.".to_string());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if !allowed_exts.iter().any(|allowed| *allowed == ext) {
        return Err(format!("Unsupported file extension .{ext}"));
    }
    let mime = mime_for_extension(&ext).unwrap_or("application/octet-stream");
    let bytes = fs::read(path).map_err(|e| format!("Failed reading file: {e}"))?;
    let encoded = BASE64_STANDARD.encode(bytes);
    Ok((format!("data:{mime};base64,{encoded}"), mime.to_string()))
}

#[tauri::command]
pub async fn select_folder(default_path: Option<String>) -> Option<String> {
    tokio::task::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if let Some(dir) = default_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .filter(|p| p.is_dir())
        {
            dialog = dialog.set_directory(dir);
        }
        dialog.pick_folder().map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub async fn select_screenshot_folder(state: tauri::State<'_, crate::app_state::AppState>) -> Result<Option<String>, String> {
    let preferred = state
        .prefs
        .lock()
        .ok()
        .and_then(|p| p.get("screenshotFolder").and_then(Value::as_str).map(str::to_string))
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(default_screenshot_dir_path);

    let chosen = tokio::task::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if preferred.is_dir() {
            dialog = dialog.set_directory(preferred);
        }
        dialog.pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(folder) = chosen else {
        return Ok(None);
    };
    is_writable_dir(&folder)?;
    Ok(Some(folder.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn get_default_screenshot_folder() -> Option<String> {
    let dir = default_screenshot_dir_path();
    is_writable_dir(&dir)
        .ok()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn select_record_folder(state: tauri::State<'_, crate::app_state::AppState>) -> Result<Option<String>, String> {
    let preferred = state
        .prefs
        .lock()
        .ok()
        .and_then(|p| p.get("recordsFolder").and_then(Value::as_str).map(str::to_string))
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(default_record_dir_path);

    let chosen = tokio::task::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
        if preferred.is_dir() {
            dialog = dialog.set_directory(preferred);
        }
        dialog.pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(folder) = chosen else {
        return Ok(None);
    };
    is_writable_dir(&folder)?;
    Ok(Some(folder.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn get_default_record_folder() -> Option<String> {
    let dir = default_record_dir_path();
    is_writable_dir(&dir)
        .ok()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn select_file() -> Option<String> {
    tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .pick_file()
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub async fn select_image_file() -> Option<String> {
    tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("Images", IMAGE_EXTENSIONS)
            .pick_file()
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub async fn select_executable(current_path: Option<String>) -> Option<String> {
    tokio::task::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .add_filter("Executables", &["exe", "bat", "cmd", "lnk"]);
        if let Some(raw) = current_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let p = PathBuf::from(raw);
            let dir = if p.is_dir() {
                Some(p)
            } else {
                p.parent().map(Path::to_path_buf)
            };
            if let Some(d) = dir.filter(|d| d.is_dir()) {
                dialog = dialog.set_directory(d);
            }
        }
        dialog.pick_file().map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub fn read_local_image_data_url(file_path: String) -> Value {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return json!({ "success": false, "error": "Invalid image path." });
    }
    let path = Path::new(trimmed);
    if !is_allowed_media_extension(path)
        && !path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "bmp" | "avif" | "ico"))
    {
        return json!({ "success": false, "error": "Unsupported image format." });
    }
    match read_local_file_as_data_url(path, IMAGE_EXTENSIONS) {
        Ok((data_url, mime)) => json!({
            "success": true,
            "dataUrl": data_url,
            "mime": mime,
        }),
        Err(err) => json!({
            "success": false,
            "error": err,
        }),
    }
}

#[tauri::command]
pub async fn choose_san_preset_asset(asset_field: String) -> Value {
    let field = asset_field.trim().to_string();
    let is_font = field == "customFont";
    let is_game_icon = field == "gameIconImage";
    let is_hidden = field == "hiddenIndicatorImage";
    let supported = matches!(
        field.as_str(),
        "bgImg"
            | "customFont"
            | "hiddenIndicatorImage"
            | "customImageIcon"
            | "maskImage"
            | "logo"
            | "defaultAchIcon"
            | "gameIconImage"
    );
    if !supported {
        return json!({ "ok": false, "error": "Unsupported preset asset." });
    }

    let picked = tokio::task::spawn_blocking(move || {
        let mut exts: Vec<&str> = if is_font {
            FONT_EXTENSIONS.to_vec()
        } else {
            vec!["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif"]
        };
        if is_game_icon {
            exts.push("ico");
        }
        if is_hidden {
            exts.push("svg");
            exts.push("ico");
        }
        rfd::FileDialog::new()
            .add_filter(if is_font { "Fonts" } else { "Images" }, &exts)
            .pick_file()
    })
    .await
    .ok()
    .flatten();

    let Some(path) = picked else {
        return json!({ "ok": false, "canceled": true });
    };

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| format!(".{}", s.to_ascii_lowercase()))
        .unwrap_or_default();
    let allowed_exts: Vec<&str> = if is_font {
        FONT_EXTENSIONS.to_vec()
    } else {
        vec!["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico", "svg"]
    };

    match read_local_file_as_data_url(&path, &allowed_exts) {
        Ok((data_url, _mime)) => json!({
            "ok": true,
            "path": path.to_string_lossy().to_string(),
            "assetContent": data_url,
            "assetExtension": ext,
        }),
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_read_local_image_data_url_rejects_traversal_and_reads_png() {
        let tmp = tempfile::tempdir().unwrap();
        let img = tmp.path().join("sample.png");
        fs::write(&img, b"\x89PNG\r\n\x1a\n").unwrap();

        let ok = read_local_image_data_url(img.to_string_lossy().to_string());
        assert_eq!(ok["success"], true);
        assert!(ok["dataUrl"].as_str().unwrap().starts_with("data:image/png;base64,"));

        let bad = read_local_image_data_url("../secret.png".to_string());
        assert_eq!(bad["success"], false);
    }
}
