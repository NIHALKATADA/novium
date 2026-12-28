use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::app_state::AppState;
use crate::commands::configs::{find_config_by_name, sanitize_config_name, write_config_preserving_fields};
use crate::commands::dashboard::{path_to_achmedia_url, resolve_dashboard_artwork};

fn image_ext_from_url(url: &str, bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return "png";
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        return "webp";
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return "gif";
    }
    let low = url.to_ascii_lowercase();
    if low.contains(".png") {
        return "png";
    }
    if low.contains(".webp") {
        return "webp";
    }
    if low.contains(".avif") {
        return "avif";
    }
    "jpg"
}

fn target_image_dir_from_paths(paths: &crate::paths::AppPaths, platform: &str, appid: &str) -> PathBuf {
    let safe_plat = sanitize_config_name(platform);
    let plat = if safe_plat.is_empty() {
        "steam".to_string()
    } else {
        safe_plat.to_ascii_lowercase()
    };
    let safe_id = sanitize_config_name(appid);
    paths.write_images_dir.join(plat).join(safe_id)
}

fn target_image_dir(state: &AppState, platform: &str, appid: &str) -> PathBuf {
    target_image_dir_from_paths(&state.paths, platform, appid)
}

fn filename_for_artwork_type(art_type: &str, appid: &str, ext: &str) -> String {
    match art_type.trim().to_ascii_lowercase().as_str() {
        "cover" => {
            let safe_id = sanitize_config_name(appid);
            if safe_id.is_empty() {
                format!("cover.{ext}")
            } else {
                format!("{safe_id}.{ext}")
            }
        }
        "hero" => format!("hero.{ext}"),
        _ => format!("header.{ext}"),
    }
}

fn steam_cdn_urls(appid: &str) -> Vec<(&'static str, String)> {
    let id = appid.trim();
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Vec::new();
    }
    vec![
        ("cover", format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{id}/library_600x900_2x.jpg")),
        ("cover", format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{id}/library_600x900.jpg")),
        ("header", format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{id}/header_2x.jpg")),
        ("header", format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{id}/header.jpg")),
        ("hero", format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{id}/library_hero_2x.jpg")),
        ("hero", format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{id}/library_hero.jpg")),
    ]
}

const MAX_ARTWORK_BYTES: usize = 15 * 1024 * 1024;

fn validate_artwork_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err("Invalid artwork URL.".to_string());
    }
    let parsed = url::Url::parse(trimmed).map_err(|_| "Invalid artwork URL.".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Artwork URL must use https.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Artwork URL must not contain credentials.".to_string());
    }
    let Some(host) = parsed.host_str() else {
        return Err("Artwork URL missing host.".to_string());
    };
    let lower_host = host.trim_end_matches('.').to_ascii_lowercase();
    if lower_host.is_empty()
        || lower_host == "localhost"
        || lower_host.ends_with(".localhost")
        || lower_host.ends_with(".local")
        || lower_host.ends_with(".internal")
    {
        return Err("Artwork URL host is not allowed.".to_string());
    }
    let host_unbracketed = lower_host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = host_unbracketed.parse::<std::net::IpAddr>() {
        let disallowed = match ip {
            std::net::IpAddr::V4(v4) => {
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    || v4.is_broadcast()
                    || v4.is_multicast()
                    || (v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64)
            }
            std::net::IpAddr::V6(v6) => {
                v6.is_loopback()
                    || v6.is_unspecified()
                    || v6.is_multicast()
                    || (v6.segments()[0] & 0xfe00) == 0xfc00
                    || (v6.segments()[0] & 0xffc0) == 0xfe80
            }
        };
        if disallowed {
            return Err("Artwork URL IP address is not allowed.".to_string());
        }
    }
    Ok(parsed.to_string())
}

async fn download_bytes(url: &str) -> Result<Vec<u8>, String> {
    let safe_url = validate_artwork_url(url)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("Achievements")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(&safe_url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let _ = validate_artwork_url(resp.url().as_str())?;
    if let Some(len) = resp.content_length() {
        if len > MAX_ARTWORK_BYTES as u64 {
            return Err("Artwork payload exceeds size limit.".to_string());
        }
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if bytes.is_empty() {
        return Err("Empty image payload".to_string());
    }
    if bytes.len() > MAX_ARTWORK_BYTES {
        return Err("Artwork payload exceeds size limit.".to_string());
    }
    Ok(bytes.to_vec())
}

fn parse_store_browse_assets_for_type(assets: &Value, appid: &str, art_type: &str) -> Vec<String> {
    let Some(obj) = assets.as_object() else {
        return Vec::new();
    };
    let fmt = obj
        .get("asset_url_format")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let base_fmt = if fmt.is_empty() {
        format!("steam/apps/{appid}/${{FILENAME}}")
    } else {
        fmt.to_string()
    };
    let keys: &[&str] = match art_type {
        "cover" => &["library_capsule_2x", "library_capsule"],
        "hero" => &["library_hero_2x", "library_hero", "page_background"],
        _ => &["header_2x", "header", "main_capsule_2x", "main_capsule"],
    };
    let mut urls = Vec::new();
    for key in keys {
        let Some(rel) = obj.get(*key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let path_part = base_fmt.replace("${FILENAME}", rel);
        let full = if path_part.starts_with("http://") || path_part.starts_with("https://") {
            path_part
        } else {
            format!("https://shared.fastly.steamstatic.com/store_item_assets/{}", path_part.trim_start_matches('/'))
        };
        if !urls.contains(&full) {
            urls.push(full);
        }
    }
    urls
}

async fn fetch_steam_hashed_artwork_urls(appid: &str, art_type: &str) -> Vec<String> {
    let id = appid.trim();
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Vec::new();
    }
    let Ok(app_num) = id.parse::<u64>() else {
        return Vec::new();
    };
    let Ok(client) = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("Achievements")
        .build()
    else {
        return Vec::new();
    };

    let mut urls = Vec::new();
    let input_json = json!({
        "ids": [{ "appid": app_num }],
        "context": { "language": "english", "country_code": "US" },
        "data_request": { "include_assets": true }
    })
    .to_string();
    let browse_url = format!(
        "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json={}",
        percent_encoding::utf8_percent_encode(&input_json, percent_encoding::NON_ALPHANUMERIC)
    );
    if let Ok(resp) = client.get(&browse_url).send().await {
        if resp.status().is_success() {
            if let Ok(body) = resp.json::<Value>().await {
                if let Some(assets) = body
                    .pointer("/response/store_items/0/assets")
                {
                    urls.extend(parse_store_browse_assets_for_type(assets, id, art_type));
                }
            }
        }
    }

    if art_type != "cover" || urls.is_empty() {
        let appdetails_url = format!("https://store.steampowered.com/api/appdetails?appids={id}");
        if let Ok(resp) = client.get(&appdetails_url).send().await {
            if resp.status().is_success() {
                if let Ok(body) = resp.json::<Value>().await {
                    if let Some(data) = body.get(id).and_then(|v| v.get("data")) {
                        let fields: &[&str] = match art_type {
                            "hero" => &["background_raw", "background"],
                            "header" => &["header_image", "capsule_image"],
                            _ => &["header_image", "capsule_image"],
                        };
                        for field in fields {
                            if let Some(u) = data.get(*field).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
                                if !urls.iter().any(|x| x == u) {
                                    urls.push(u.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    urls
}

async fn save_first_working_artwork(
    urls: &[String],
    dir: &Path,
    art_type: &str,
    appid: &str,
) -> Option<(PathBuf, String)> {
    let _ = fs::create_dir_all(dir);
    for url in urls {
        if let Ok(bytes) = download_bytes(url).await {
            let ext = image_ext_from_url(url, &bytes);
            let out_file = dir.join(filename_for_artwork_type(art_type, appid, ext));
            if fs::write(&out_file, &bytes).is_ok() {
                let media_url = path_to_achmedia_url(&out_file);
                if !media_url.is_empty() {
                    return Some((out_file, media_url));
                }
            }
        }
    }
    None
}

/// Downloads a Steam cover into the local cache if missing, returning `true` when newly saved.
pub async fn ensure_steam_cover_if_missing(
    paths: &crate::paths::AppPaths,
    platform: &str,
    appid: &str,
) -> bool {
    ensure_steam_artwork_in_dir(paths, platform, appid, appid, "cover").await
}

/// Downloads a high-resolution Steam hero background into the local cache if missing.
pub async fn ensure_steam_hero_if_missing(
    paths: &crate::paths::AppPaths,
    platform: &str,
    appid: &str,
) -> bool {
    ensure_steam_artwork_in_dir(paths, platform, appid, appid, "hero").await
}

/// Downloads Steam artwork (`cover`, `header`) for a target `<platform>/<save_id>` cache dir if missing.
pub async fn ensure_steam_artwork_in_dir(
    paths: &crate::paths::AppPaths,
    platform: &str,
    save_id: &str,
    steam_appid: &str,
    art_type: &str,
) -> bool {
    let steam_id = steam_appid.trim();
    let dest_id = save_id.trim();
    if dest_id.is_empty() || steam_id.is_empty() || !steam_id.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    let dir = target_image_dir_from_paths(paths, platform, dest_id);
    if dir.is_dir() {
        for ext in ["jpg", "jpeg", "png", "webp", "avif", "gif", "bmp"] {
            let name = filename_for_artwork_type(art_type, dest_id, ext);
            if dir.join(name).is_file() {
                return false;
            }
        }
    }
    let mut urls: Vec<String> = steam_cdn_urls(steam_id)
        .into_iter()
        .filter(|(k, _)| *k == art_type)
        .map(|(_, u)| u)
        .collect();
    if save_first_working_artwork(&urls, &dir, art_type, dest_id).await.is_some() {
        return true;
    }
    urls = fetch_steam_hashed_artwork_urls(steam_id, art_type).await;
    save_first_working_artwork(&urls, &dir, art_type, dest_id).await.is_some()
}

#[tauri::command]
pub fn config_set_custom_cover_path(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let config_name = payload.get("configName").and_then(Value::as_str).unwrap_or("").trim();
    let cover_path = payload.get("coverPath").and_then(Value::as_str).unwrap_or("").trim();
    if !cover_path.is_empty() && !Path::new(cover_path).is_file() {
        return json!({ "success": false, "error": "Custom cover file is not readable." });
    }
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let Ok(mut cfg) = find_config_by_name(&state.paths, &prefs, config_name) else {
        return json!({ "success": false, "error": "Config not found." });
    };
    if let Some(obj) = cfg.as_object_mut() {
        obj.insert("custom_cover_path".to_string(), Value::String(cover_path.to_string()));
    }
    match write_config_preserving_fields(&state.paths, &cfg) {
        Ok(saved) => {
            let _ = app.emit("update-image", json!({ "configName": config_name, "type": "cover" }));
            let _ = app.emit("configs:changed", json!({ "configName": config_name }));
            json!({ "success": true, "config": saved, "url": path_to_achmedia_url(Path::new(cover_path)) })
        }
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn config_set_custom_header_path(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let config_name = payload.get("configName").and_then(Value::as_str).unwrap_or("").trim();
    let header_path = payload.get("headerPath").and_then(Value::as_str).unwrap_or("").trim();
    if !header_path.is_empty() && !Path::new(header_path).is_file() {
        return json!({ "success": false, "error": "Custom header file is not readable." });
    }
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let Ok(mut cfg) = find_config_by_name(&state.paths, &prefs, config_name) else {
        return json!({ "success": false, "error": "Config not found." });
    };
    if let Some(obj) = cfg.as_object_mut() {
        obj.insert("custom_header_path".to_string(), Value::String(header_path.to_string()));
    }
    match write_config_preserving_fields(&state.paths, &cfg) {
        Ok(saved) => {
            let _ = app.emit("update-image", json!({ "configName": config_name, "type": "header" }));
            let _ = app.emit("configs:changed", json!({ "configName": config_name }));
            json!({ "success": true, "config": saved, "url": path_to_achmedia_url(Path::new(header_path)) })
        }
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub async fn artwork_sources(payload: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let config_name = payload.get("configName").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let art_type = payload.get("type").and_then(Value::as_str).unwrap_or("all").trim().to_string();
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let cfg = find_config_by_name(&state.paths, &prefs, &config_name)?;
    let appid = cfg["appid"].as_str().unwrap_or("").trim().to_string();
    let platform = cfg["platform"].as_str().unwrap_or("").trim().to_string();
    let title = cfg["displayName"]
        .as_str()
        .or_else(|| cfg["name"].as_str())
        .unwrap_or(&config_name)
        .to_string();

    let mut sources = Vec::new();
    let mut seen_urls = std::collections::HashSet::new();
    let mut seq = 0usize;
    let kinds_for_browse: &[&str] = match art_type.as_str() {
        "cover" | "header" | "hero" => &[art_type.as_str()],
        _ => &["cover", "header", "hero"],
    };

    for &kind in kinds_for_browse {
        for url in fetch_steam_hashed_artwork_urls(&appid, kind).await {
            if seen_urls.insert(url.clone()) {
                seq += 1;
                sources.push(json!({
                    "id": format!("steam-store:{kind}:{seq}"),
                    "provider": "steam-store",
                    "type": kind,
                    "label": format!("Steam Store ({kind})"),
                    "url": url,
                }));
            }
        }
    }

    for (kind, url) in steam_cdn_urls(&appid) {
        if (art_type == "all" || art_type == kind) && seen_urls.insert(url.clone()) {
            seq += 1;
            sources.push(json!({
                "id": format!("steam-cdn:{kind}:{seq}"),
                "provider": "steam-cdn",
                "type": kind,
                "label": format!("Steam CDN ({kind})"),
                "url": url,
            }));
        }
    }

    Ok(json!({
        "sources": sources,
        "configName": config_name,
        "appid": appid,
        "platform": platform,
        "title": title,
    }))
}

#[tauri::command]
pub async fn artwork_download(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let config_name = payload
        .get("configName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let art_type = payload
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("cover")
        .trim()
        .to_ascii_lowercase();
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let cfg = find_config_by_name(&state.paths, &prefs, &config_name)?;
    let appid = cfg["appid"].as_str().unwrap_or("").trim().to_string();
    let platform = cfg["platform"].as_str().unwrap_or("steam").trim().to_string();

    let explicit_url = payload.get("url").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
    let mut urls: Vec<String> = Vec::new();
    if let Some(u) = explicit_url {
        urls.push(u.to_string());
    } else {
        for (k, u) in steam_cdn_urls(&appid) {
            if k == art_type {
                urls.push(u);
            }
        }
    }

    let dir = target_image_dir(&state, &platform, &appid);
    let saved = match save_first_working_artwork(&urls, &dir, &art_type, &appid).await {
        Some(res) => Some(res),
        None if explicit_url.is_none() => {
            let fallback_urls = fetch_steam_hashed_artwork_urls(&appid, &art_type).await;
            save_first_working_artwork(&fallback_urls, &dir, &art_type, &appid).await
        }
        None => None,
    };

    if let Some((out_file, media_url)) = saved {
        let out_str = out_file.to_string_lossy().to_string();
        let _ = app.emit(
            "update-image",
            json!({
                "configName": config_name,
                "appid": appid,
                "platform": platform,
                "type": art_type,
                "url": media_url,
            }),
        );
        return Ok(json!({
            "success": true,
            "path": out_str,
            "url": media_url,
            "results": [{ "ok": true, "type": art_type, "path": out_str, "url": media_url }],
        }));
    }

    Ok(json!({
        "success": false,
        "error": "Could not download artwork from available sources.",
        "results": [{ "ok": false, "type": art_type }],
    }))
}

#[tauri::command]
pub async fn artwork_ensure(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let config_name = payload.get("configName").and_then(Value::as_str).unwrap_or("").trim();
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let existing = resolve_dashboard_artwork(&state.paths, &prefs, config_name)
        .unwrap_or_else(|_| json!({}));
    let art_type = payload.get("type").and_then(Value::as_str).unwrap_or("cover").trim();
    if let Some(url) = existing.get(art_type).and_then(|v| v.get("url")).and_then(Value::as_str).filter(|s| !s.is_empty()) {
        return Ok(json!({
            "success": true,
            "cached": true,
            "artwork": existing,
            "results": [{ "ok": true, "type": art_type, "url": url }],
        }));
    }
    artwork_download(payload, app, state).await
}

#[tauri::command]
pub async fn ensure_game_header(
    appid: Option<String>,
    platform: Option<String>,
    config_name: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let name = config_name.unwrap_or_default();
    if !name.trim().is_empty() {
        return artwork_ensure(json!({ "configName": name, "type": "header" }), app, state).await;
    }
    let id = appid.unwrap_or_default();
    let plat = platform.unwrap_or_else(|| "steam".to_string());
    let dir = target_image_dir(&state, &plat, &id);
    let urls: Vec<String> = steam_cdn_urls(&id)
        .into_iter()
        .filter(|(k, _)| *k == "header")
        .map(|(_, u)| u)
        .collect();
    let saved = match save_first_working_artwork(&urls, &dir, "header", &id).await {
        Some(res) => Some(res),
        None => {
            let fallback_urls = fetch_steam_hashed_artwork_urls(&id, "header").await;
            save_first_working_artwork(&fallback_urls, &dir, "header", &id).await
        }
    };
    if let Some((out, url)) = saved {
        let out_str = out.to_string_lossy().to_string();
        return Ok(json!({
            "success": true,
            "path": out_str,
            "url": url,
            "results": [{ "ok": true, "type": "header", "path": out_str, "url": url }],
        }));
    }
    Ok(json!({ "success": false, "results": [{ "ok": false, "type": "header" }] }))
}

#[tauri::command]
pub async fn redownload_game_header(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    artwork_download(json!({ "configName": payload.get("configName").cloned().unwrap_or(payload), "type": "header" }), app, state).await
}

#[tauri::command]
pub fn save_game_image(
    appid: String,
    platform: Option<String>,
    source_path: String,
    kind: Option<String>,
    state: State<'_, AppState>,
) -> Value {
    let src = Path::new(source_path.trim());
    if !src.is_file() {
        return json!({ "success": false, "error": "Source image not found." });
    }
    let plat = platform.as_deref().unwrap_or("steam");
    let art_type = kind.as_deref().unwrap_or("cover");
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("jpg");
    let dir = target_image_dir(&state, plat, &appid);
    let _ = fs::create_dir_all(&dir);
    let dst = dir.join(filename_for_artwork_type(art_type, &appid, ext));
    match fs::copy(src, &dst) {
        Ok(_) => json!({ "success": true, "path": dst.to_string_lossy().to_string(), "url": path_to_achmedia_url(&dst) }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    }
}

#[tauri::command]
pub async fn dashboard_ensure_artwork(
    config_name: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let current = resolve_dashboard_artwork(&state.paths, &prefs, &config_name)?;
    if current["hero"].is_null() || current["cover"].is_null() {
        if let Ok(cfg) = find_config_by_name(&state.paths, &prefs, &config_name) {
            let platform = cfg["platform"].as_str().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("steam");
            let dest_id = cfg["appid"].as_str().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("");
            let steam_id = cfg
                .get("steam_appid")
                .or_else(|| cfg.get("steamAppId"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
                .or_else(|| {
                    (!dest_id.is_empty() && dest_id.chars().all(|c| c.is_ascii_digit()))
                        .then_some(dest_id)
                });
            if let Some(sid) = steam_id {
                let save_id = if dest_id.is_empty() { sid } else { dest_id };
                if current["hero"].is_null() {
                    let _ = ensure_steam_artwork_in_dir(&state.paths, platform, save_id, sid, "hero").await;
                }
                if current["cover"].is_null() {
                    let _ = ensure_steam_artwork_in_dir(&state.paths, platform, save_id, sid, "cover").await;
                }
            }
        }
    }
    resolve_dashboard_artwork(&state.paths, &prefs, &config_name)
}

#[tauri::command]
pub async fn dashboard_refresh_game_details(
    config_name: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let artwork = resolve_dashboard_artwork(&state.paths, &prefs, &config_name)?;
    Ok(json!({
        "artwork": artwork,
        "result": { "ok": true, "code": "refreshed" }
    }))
}

#[tauri::command]
pub fn covers_steam_product_assets(payload: Value) -> Value {
    let id = payload
        .get("appid")
        .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))
        .unwrap_or_default();
    if id.is_empty() {
        return Value::Null;
    }
    json!({
        "cover": format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{id}/library_600x900_2x.jpg"),
        "header": format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{id}/header.jpg"),
        "hero": format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{id}/library_hero.jpg"),
    })
}

#[tauri::command]
pub fn covers_steamdb(payload: Value) -> Value {
    covers_steam_product_assets(payload)
}

#[tauri::command]
pub fn covers_steamgriddb(_payload: Value) -> Value {
    Value::Null
}

#[tauri::command]
pub fn covers_epic_catalog_images(_payload: Value) -> Value {
    Value::Null
}

#[cfg(test)]
mod tests {
    use super::{parse_store_browse_assets_for_type, validate_artwork_url};
    use serde_json::json;

    #[test]
    fn test_validate_artwork_url_blocks_ssrf_and_allows_public_https() {
        assert!(validate_artwork_url(
            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1817070/library_600x900.jpg"
        )
        .is_ok());
        assert!(validate_artwork_url("http://shared.fastly.steamstatic.com/header.jpg").is_err());
        assert!(validate_artwork_url("https://localhost/secret").is_err());
        assert!(validate_artwork_url("https://127.0.0.1/secret").is_err());
        assert!(validate_artwork_url("https://169.254.169.254/latest/meta-data/").is_err());
        assert!(validate_artwork_url("https://192.168.1.10/img.png").is_err());
        assert!(validate_artwork_url("https://10.0.0.1/img.png").is_err());
        assert!(validate_artwork_url("https://[::1]/img.png").is_err());
        assert!(validate_artwork_url("https://user:pass@cdn.example.com/a.jpg").is_err());
    }

    #[test]
    fn test_parse_store_browse_assets_resolves_hashed_capsule_and_header() {
        let assets = json!({
            "asset_url_format": "steam/apps/4115450/${FILENAME}?t=1793261976",
            "library_capsule_2x": "471e7785/library_capsule_2x.jpg",
            "library_capsule": "471e7785/library_capsule.jpg",
            "header": "7f882f88/header.jpg",
            "library_hero_2x": "1cd52ca8/library_hero_2x.jpg"
        });
        let covers = parse_store_browse_assets_for_type(&assets, "4115450", "cover");
        assert_eq!(
            covers,
            vec![
                "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4115450/471e7785/library_capsule_2x.jpg?t=1793261976",
                "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4115450/471e7785/library_capsule.jpg?t=1793261976",
            ]
        );
        let headers = parse_store_browse_assets_for_type(&assets, "4115450", "header");
        assert_eq!(
            headers[0],
            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4115450/7f882f88/header.jpg?t=1793261976"
        );
    }
}
