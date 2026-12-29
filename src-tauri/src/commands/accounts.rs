use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::app_state::AppState;
use crate::commands::achievements::{
    read_achievement_data, read_saved_achievements, write_ach_cache_snapshot,
};
use crate::commands::configs::{sanitize_config_name, write_config_preserving_fields};
use crate::commands::prefs::preferences_update;
use crate::commands::atomic_write_json;

const RA_API_ROOT: &str = "https://retroachievements.org/API";
const STEAM_ID64_BASE: u64 = 76561197960265728;

pub fn read_steam_root_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        use crate::commands::win32_reg::{read_reg_sz, RegRoot};
        for (root, key, val) in [
            (RegRoot::CurrentUser, r"Software\Valve\Steam", "SteamPath"),
            (RegRoot::LocalMachine, r"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"),
            (RegRoot::LocalMachine, r"SOFTWARE\Valve\Steam", "InstallPath"),
        ] {
            if let Some(raw) = read_reg_sz(root, key, val) {
                let p = PathBuf::from(raw.trim());
                if p.is_dir() {
                    return Some(p);
                }
            }
        }
        for cand in [r"C:\Program Files (x86)\Steam", r"C:\Program Files\Steam"] {
            let p = PathBuf::from(cand);
            if p.is_dir() {
                return Some(p);
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = dirs::home_dir() {
            let mac_steam = home.join("Library").join("Application Support").join("Steam");
            if mac_steam.is_dir() {
                return Some(mac_steam);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(home) = dirs::home_dir() {
            let candidates = [
                home.join(".local").join("share").join("Steam"),
                home.join(".steam").join("steam"),
                home.join(".steam").join("root"),
                home.join(".var")
                    .join("app")
                    .join("com.valvesoftware.Steam")
                    .join(".local")
                    .join("share")
                    .join("Steam"),
                home.join("snap")
                    .join("steam")
                    .join("common")
                    .join(".local")
                    .join("share")
                    .join("Steam"),
            ];
            for cand in candidates {
                if cand.is_dir() {
                    return Some(cand);
                }
            }
        }
    }

    None
}

fn parse_loginusers_vdf(text: &str) -> Vec<Value> {
    let mut accounts = Vec::new();
    let mut tokens = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' {
            let mut s = String::new();
            for ch in chars.by_ref() {
                if ch == '"' {
                    break;
                }
                s.push(ch);
            }
            tokens.push(s);
        } else if matches!(c, '{' | '}') {
            tokens.push(c.to_string());
        }
    }

    let mut depth = 0usize;
    let mut cur_id = String::new();
    let mut cur_props: Map<String, Value> = Map::new();
    let mut i = 0usize;
    while i < tokens.len() {
        let tok = &tokens[i];
        if tok == "{" {
            depth += 1;
            i += 1;
            continue;
        }
        if tok == "}" {
            if depth == 2 && !cur_id.is_empty() {
                let steamid64: u64 = cur_id.parse().unwrap_or(0);
                let account_id = steamid64.saturating_sub(STEAM_ID64_BASE);
                accounts.push(json!({
                    "steamid64": cur_id,
                    "accountId": account_id.to_string(),
                    "accountName": cur_props.get("AccountName").and_then(Value::as_str).unwrap_or(""),
                    "personaName": cur_props.get("PersonaName").and_then(Value::as_str).unwrap_or(""),
                    "mostRecent": cur_props.get("MostRecent").and_then(Value::as_str) == Some("1"),
                }));
                cur_id.clear();
                cur_props.clear();
            }
            depth = depth.saturating_sub(1);
            i += 1;
            continue;
        }
        if depth == 1 && tokens.get(i + 1).is_some_and(|t| t == "{") && tok.chars().all(|c| c.is_ascii_digit()) {
            cur_id = tok.clone();
            cur_props.clear();
            i += 1;
            continue;
        }
        if depth == 2 && i + 1 < tokens.len() && tokens[i + 1] != "{" && tokens[i + 1] != "}" {
            cur_props.insert(tok.clone(), json!(tokens[i + 1]));
            i += 2;
            continue;
        }
        i += 1;
    }
    accounts
}

#[tauri::command]
pub fn steam_official_list_accounts() -> Value {
    let Some(root) = read_steam_root_dir() else {
        return json!({ "steamRoot": "", "loginUsersPath": "", "accounts": [] });
    };
    let vdf = root.join("config").join("loginusers.vdf");
    let accounts = fs::read_to_string(&vdf)
        .map(|txt| parse_loginusers_vdf(&txt))
        .unwrap_or_default();
    json!({
        "steamRoot": root.to_string_lossy().to_string(),
        "loginUsersPath": vdf.to_string_lossy().to_string(),
        "accounts": accounts,
    })
}

fn write_encrypted_json(path: &Path, payload: &Value) -> Result<(), String> {
    let secret = crate::commands::epic::token_secret();
    let encrypted = crate::commands::epic::encrypt_tokens(payload, &secret)?;
    crate::commands::epic::atomic_write_bytes(path, &encrypted)
        .map_err(|e| format!("Failed to save credentials: {e}"))
}

/// Reads an auth file written by `write_encrypted_json`. Falls back to the legacy
/// plaintext JSON format so existing users keep their login until the next write
/// re-encrypts the file.
fn read_encrypted_json(path: &Path) -> Option<Value> {
    let bytes = fs::read(path).ok()?;
    let secret = crate::commands::epic::token_secret();
    if let Ok(val) = crate::commands::epic::decrypt_tokens(&bytes, &secret) {
        return Some(val);
    }
    serde_json::from_slice::<Value>(&bytes).ok()
}

fn ra_auth_path(state: &AppState) -> PathBuf {
    state.paths.write_user_data_dir.join("retroachievements-auth.json")
}

#[tauri::command]
pub fn retroachievements_status(state: State<'_, AppState>) -> Value {
    let p = ra_auth_path(&state);
    if let Some(val) = read_encrypted_json(&p) {
        let user = val.get("username").and_then(Value::as_str).unwrap_or("");
        if !user.is_empty() {
            return json!({
                "success": true,
                "connected": true,
                "configured": true,
                "username": user,
                "ulid": val["ulid"],
                "userId": val["userId"],
                "userPic": val["userPic"],
            });
        }
    }
    json!({ "success": true, "connected": false, "configured": false })
}

#[tauri::command]
pub async fn retroachievements_connect(
    payload: Value,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let username = payload
        .get("username")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let api_key = payload
        .get("webApiKey")
        .or_else(|| payload.get("apiKey"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if username.is_empty() || api_key.is_empty() {
        return Ok(json!({ "success": false, "error": "Username and Web API key are required." }));
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("Achievements")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(format!("{RA_API_ROOT}/API_GetUserProfile.php"))
        .query(&[("u", username.as_str()), ("y", api_key.as_str())])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Ok(json!({ "success": false, "error": format!("RetroAchievements returned HTTP {}", resp.status()) }));
    }
    let profile: Value = resp.json().await.map_err(|e| e.to_string())?;
    let resolved_user = profile["User"].as_str().unwrap_or(&username).to_string();
    let stored = json!({
        "username": resolved_user,
        "webApiKey": api_key,
        "ulid": profile["ULID"],
        "userId": profile["ID"],
        "userPic": profile["UserPic"],
    });
    write_encrypted_json(&ra_auth_path(&state), &stored)?;
    Ok(json!({
        "success": true,
        "connected": true,
        "configured": true,
        "username": resolved_user,
        "ulid": stored["ulid"],
        "userId": stored["userId"],
        "userPic": stored["userPic"],
    }))
}

#[tauri::command]
pub fn retroachievements_disconnect(state: State<'_, AppState>) -> Value {
    let p = ra_auth_path(&state);
    if p.is_file() {
        let _ = fs::remove_file(p);
    }
    json!({ "success": true, "connected": false })
}

#[tauri::command]
pub async fn retroachievements_import_library(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let Some(auth) = read_encrypted_json(&ra_auth_path(&state)) else {
        return Ok(json!({ "success": false, "error": "RetroAchievements not connected." }));
    };
    let username = auth["username"].as_str().unwrap_or("").to_string();
    let api_key = auth["webApiKey"].as_str().unwrap_or("").to_string();
    if username.is_empty() || api_key.is_empty() {
        return Ok(json!({ "success": false, "error": "RetroAchievements credentials missing." }));
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("Achievements")
        .build()
        .map_err(|e| e.to_string())?;
    let data: Value = client
        .get(format!("{RA_API_ROOT}/API_GetUserCompletionProgress.php"))
        .query(&[
            ("u", username.as_str()),
            ("y", api_key.as_str()),
            ("c", "500"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let rows = data["Results"].as_array().cloned().unwrap_or_default();

    let mut created = 0usize;
    let mut updated = 0usize;
    for row in &rows {
        let game_id = row["GameID"].as_u64().map(|n| n.to_string()).or_else(|| row["GameID"].as_str().map(str::to_string)).unwrap_or_default();
        let title = row["Title"].as_str().unwrap_or("").trim();
        if game_id.is_empty() || title.is_empty() {
            continue;
        }
        let cfg_name = sanitize_config_name(&format!("{title} (RetroAchievements)"));
        if cfg_name.is_empty() {
            continue;
        }
        let schema_dir = state.paths.write_schema_dir.join("retroachievements").join(&game_id);
        let _ = fs::create_dir_all(&schema_dir);
        let cfg_path = state.paths.write_configs_dir.join(format!("{cfg_name}.json"));
        let existed = cfg_path.is_file();

        let _ = write_config_preserving_fields(
            &state.paths,
            &json!({
                "name": cfg_name,
                "displayName": title,
                "appid": game_id,
                "platform": "retroachievements",
                "config_path": schema_dir.to_string_lossy().to_string(),
                "save_path": schema_dir.to_string_lossy().to_string(),
            }),
        );
        if existed {
            updated += 1;
        } else {
            created += 1;
        }

        // Sync achievements for each game
        if let Ok(resp) = client
            .get(format!("{RA_API_ROOT}/API_GetGameInfoAndUserProgress.php"))
            .query(&[
                ("u", username.as_str()),
                ("y", api_key.as_str()),
                ("g", game_id.as_str()),
            ])
            .send()
            .await
        {
            if let Ok(detail) = resp.json::<Value>().await {
                if let Some(ach_obj) = detail["Achievements"].as_object() {
                    let mut schema_arr = Vec::new();
                    let mut saved_map = Map::new();
                    for (ach_id, item) in ach_obj {
                        let disp = item["Title"].as_str().unwrap_or(ach_id);
                        let desc = item["Description"].as_str().unwrap_or("");
                        let badge = item["BadgeName"].as_str().unwrap_or("");
                        let icon = if badge.is_empty() {
                            String::new()
                        } else {
                            format!("https://media.retroachievements.org/Badge/{badge}.png")
                        };
                        schema_arr.push(json!({
                            "name": ach_id,
                            "displayName": disp,
                            "description": desc,
                            "icon": icon,
                            "hidden": 0,
                        }));
                        let earned = item.get("DateEarned").and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty());
                        if earned {
                            saved_map.insert(ach_id.clone(), json!({ "earned": true, "earned_time": Value::Null }));
                        }
                    }
                    let _ = atomic_write_json(&schema_dir.join("achievements.json"), &Value::Array(schema_arr));
                    let _ = write_ach_cache_snapshot(&state.paths, &cfg_name, "retroachievements", &username, &saved_map);
                }
            }
        }
    }

    let summary_write_path = state.paths.write_user_data_dir.join("dashboard-summary.json");
    if summary_write_path.is_file() {
        let _ = fs::remove_file(summary_write_path);
    }
    let _ = app.emit("configs:changed", json!({ "platform": "retroachievements", "created": created }));
    Ok(json!({
        "success": true,
        "provider": "RetroAchievements",
        "libraryTotal": rows.len(),
        "created": created,
        "updated": updated,
        "failed": 0,
    }))
}

fn xbox_auth_path(state: &AppState) -> PathBuf {
    state.paths.write_user_data_dir.join("xbox-pc-auth.json")
}

#[tauri::command]
pub fn xbox_pc_status(state: State<'_, AppState>) -> Value {
    let p = xbox_auth_path(&state);
    if let Some(val) = read_encrypted_json(&p) {
        let connected = val.get("xuid").and_then(Value::as_str).is_some_and(|s| !s.is_empty())
            || val.get("xstsToken").and_then(Value::as_str).is_some_and(|s| !s.is_empty());
        if connected {
            return json!({
                "success": true,
                "connected": true,
                "configured": true,
                "gamertag": val["gamertag"],
                "xuid": val["xuid"],
            });
        }
    }
    json!({ "success": true, "connected": false, "configured": false })
}

#[tauri::command]
pub async fn xbox_pc_connect(app: AppHandle) -> Result<Value, String> {
    const XBOX_CLIENT_ID: &str = "00000000402b5328";
    const XBOX_AUTH_URL: &str = "https://login.live.com/oauth20_authorize.srf?client_id=00000000402b5328&response_type=code&redirect_uri=https%3A%2F%2Flogin.live.com%2Foauth20_desktop.srf&scope=Xboxlive.signin%20Xboxlive.offline_access";

    if let Some(existing) = app.get_webview_window("xbox-auth") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(json!({ "success": false, "pending": true, "error": "Sign-in window already open." }));
    }

    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let tx_cell = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
    let app_handle = app.clone();

    std::thread::spawn(move || {
        let tx_nav = tx_cell.clone();
        let app_nav = app_handle.clone();
        let url = url::Url::parse(XBOX_AUTH_URL).expect("valid xbox auth url");
        let built = WebviewWindowBuilder::new(&app_handle, "xbox-auth", WebviewUrl::External(url))
            .title("Connect Xbox / Microsoft - Achievements")
            .inner_size(520.0, 720.0)
            .center()
            .incognito(true)
            .on_new_window(|url, _feats| {
                if url.scheme() == "https" {
                    tauri::webview::NewWindowResponse::Allow
                } else {
                    tauri::webview::NewWindowResponse::Deny
                }
            })
            .on_navigation(move |nav_url| {
                let s = nav_url.as_str();
                if s.starts_with("https://login.live.com/oauth20_desktop.srf") {
                    if let Some((_, code)) = nav_url.query_pairs().find(|(k, _)| k == "code") {
                        if let Some(sender) = tx_nav.lock().ok().and_then(|mut g| g.take()) {
                            let _ = sender.send(Some(code.to_string()));
                        }
                        if let Some(w) = app_nav.get_webview_window("xbox-auth") {
                            let _ = w.destroy();
                        }
                        return false;
                    }
                }
                matches!(nav_url.scheme(), "https" | "about")
            })
            .build();
        if built.is_err() {
            if let Some(sender) = tx_cell.lock().ok().and_then(|mut g| g.take()) {
                let _ = sender.send(None);
            }
        }
    });

    let Some(auth_code) = rx.await.ok().flatten() else {
        return Ok(json!({ "success": false, "canceled": true, "error": "Xbox login canceled." }));
    };

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("Achievements")
        .build()
        .map_err(|e| e.to_string())?;
    let token_resp: Value = client
        .post("https://login.live.com/oauth20_token.srf")
        .form(&[
            ("client_id", XBOX_CLIENT_ID),
            ("code", auth_code.as_str()),
            ("grant_type", "authorization_code"),
            ("redirect_uri", "https://login.live.com/oauth20_desktop.srf"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let access_token = token_resp["access_token"].as_str().unwrap_or("");
    if access_token.is_empty() {
        return Ok(json!({ "success": false, "error": "Could not obtain Microsoft access token." }));
    }

    let xbl_resp: Value = client
        .post("https://user.auth.xboxlive.com/user/authenticate")
        .header("x-xbl-contract-version", "1")
        .json(&json!({
            "Properties": {
                "AuthMethod": "RPS",
                "SiteName": "user.auth.xboxlive.com",
                "RpsTicket": format!("d={access_token}"),
            },
            "RelyingParty": "http://auth.xboxlive.com",
            "TokenType": "JWT"
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let xbl_token = xbl_resp.get("Token").and_then(Value::as_str).unwrap_or("");
    let uhs = xbl_resp
        .get("DisplayClaims")
        .and_then(|v| v.get("xui"))
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(|v| v.get("uhs"))
        .and_then(Value::as_str)
        .unwrap_or("");
    if xbl_token.is_empty() || uhs.is_empty() {
        return Ok(json!({ "success": false, "error": "Xbox Live authentication failed." }));
    }
    let xsts_resp: Value = client
        .post("https://xsts.auth.xboxlive.com/xsts/authorize")
        .header("x-xbl-contract-version", "1")
        .json(&json!({
            "Properties": { "SandboxId": "RETAIL", "UserTokens": [xbl_token] },
            "RelyingParty": "http://xboxlive.com",
            "TokenType": "JWT"
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let xsts_token = xsts_resp.get("Token").and_then(Value::as_str).unwrap_or("");
    let xsts_xui = xsts_resp
        .get("DisplayClaims")
        .and_then(|v| v.get("xui"))
        .and_then(Value::as_array)
        .and_then(|arr| arr.first());
    let xuid = xsts_xui
        .and_then(|v| v.get("xid"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let gamertag = xsts_xui
        .and_then(|v| v.get("gtg"))
        .and_then(Value::as_str)
        .unwrap_or("Xbox User");
    if xsts_token.is_empty() || xuid.is_empty() {
        return Ok(json!({ "success": false, "error": "Xbox XSTS authorization failed." }));
    }

    let st = app.state::<AppState>();
    let saved = json!({
        "gamertag": gamertag,
        "xuid": xuid,
        "uhs": uhs,
        "xstsToken": xsts_token,
        "refreshToken": token_resp["refresh_token"],
    });
    write_encrypted_json(&xbox_auth_path(&st), &saved)?;
    let _ = preferences_update(json!({ "xboxPcXuid": xuid }), st);
    Ok(json!({
        "success": true,
        "connected": true,
        "configured": true,
        "gamertag": gamertag,
        "xuid": xuid,
    }))
}

#[tauri::command]
pub fn xbox_pc_disconnect(state: State<'_, AppState>) -> Value {
    let p = xbox_auth_path(&state);
    if p.is_file() {
        let _ = fs::remove_file(p);
    }
    json!({ "success": true, "connected": false })
}

#[tauri::command]
pub async fn xbox_pc_import_library(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let Some(auth) = read_encrypted_json(&xbox_auth_path(&state)) else {
        return Ok(json!({ "success": false, "error": "Xbox PC not connected." }));
    };
    let xuid = auth["xuid"].as_str().unwrap_or("");
    let uhs = auth["uhs"].as_str().unwrap_or("");
    let xsts = auth["xstsToken"].as_str().unwrap_or("");
    if xuid.is_empty() || uhs.is_empty() || xsts.is_empty() {
        return Ok(json!({ "success": false, "error": "Xbox authentication incomplete; reconnect account." }));
    }
    let auth_header = format!("XBL3.0 x={uhs};{xsts}");
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("Achievements")
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!(
        "https://titlehub.xboxlive.com/users/xuid({xuid})/titles/titlehistory/decoration/achievement,image"
    );
    let resp = client
        .get(&url)
        .header("Authorization", &auth_header)
        .header("x-xbl-contract-version", "2")
        .header("Accept-Language", "en-US")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Ok(json!({ "success": false, "error": format!("Xbox TitleHub HTTP {}", resp.status()) }));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let titles = body["titles"].as_array().cloned().unwrap_or_default();
    let mut created = 0usize;
    for t in &titles {
        let tid = t["titleId"].as_str().unwrap_or("").trim();
        let name = t["name"].as_str().unwrap_or("").trim();
        let total_ach = t["achievement"]["totalAchievements"].as_u64().unwrap_or(0);
        if tid.is_empty() || name.is_empty() || total_ach == 0 {
            continue;
        }
        let cfg_name = sanitize_config_name(&format!("{name} (Xbox PC)"));
        if cfg_name.is_empty() {
            continue;
        }
        let schema_dir = state.paths.write_schema_dir.join("xbox-pc").join(tid);
        let _ = fs::create_dir_all(&schema_dir);
        let _ = write_config_preserving_fields(
            &state.paths,
            &json!({
                "name": cfg_name,
                "displayName": name,
                "appid": tid,
                "platform": "xbox-pc",
                "config_path": schema_dir.to_string_lossy().to_string(),
                "save_path": schema_dir.to_string_lossy().to_string(),
            }),
        );
        created += 1;
    }

    let _ = app.emit("configs:changed", json!({ "platform": "xbox-pc", "created": created }));
    let _ = (read_achievement_data, read_saved_achievements);
    Ok(json!({
        "success": true,
        "provider": "Xbox PC",
        "libraryTotal": titles.len(),
        "created": created,
    }))
}

fn steam_cloud_auth_path(paths: &crate::paths::AppPaths) -> PathBuf {
    paths.write_user_data_dir.join("steam-cloud-auth.json")
}

fn load_steam_cloud_auth(paths: &crate::paths::AppPaths) -> Option<Value> {
    let p = steam_cloud_auth_path(paths);
    let bytes = fs::read(p).ok()?;
    crate::commands::epic::decrypt_tokens(&bytes, &crate::commands::epic::token_secret()).ok()
}

fn save_steam_cloud_auth(paths: &crate::paths::AppPaths, payload: &Value) -> Result<(), String> {
    let secret = crate::commands::epic::token_secret();
    let encrypted = crate::commands::epic::encrypt_tokens(payload, &secret)?;
    crate::commands::epic::atomic_write_bytes(&steam_cloud_auth_path(paths), &encrypted)
        .map_err(|e| format!("Failed to save Steam Cloud credentials: {e}"))
}

fn extract_steam_id_from_cookie(raw_val: &str) -> String {
    let clean = raw_val.trim();
    let digits: String = clean.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.len() >= 16 { digits } else { String::new() }
}

fn html_decode_basic(raw: &str) -> String {
    raw.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

fn strip_html_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    html_decode_basic(out.trim())
}

fn extract_first_href(raw_html: &str) -> Option<String> {
    let lower = raw_html.to_ascii_lowercase();
    let pos = lower.find("href=")?;
    let rest = &raw_html[pos + 5..];
    let mut chars = rest.chars();
    let quote = chars.next()?;
    if quote == '"' || quote == '\'' {
        let end = rest[1..].find(quote)?;
        Some(html_decode_basic(&rest[1..1 + end]))
    } else {
        let val: String = rest.chars().take_while(|c| !c.is_whitespace() && *c != '>').collect();
        Some(html_decode_basic(&val))
    }
}

fn normalize_steam_remote_url(raw_url: &str) -> Option<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return None;
    }
    let resolved = if trimmed.starts_with('/') {
        format!("https://store.steampowered.com{trimmed}")
    } else {
        trimmed.to_string()
    };
    if is_allowed_steam_download_host(&resolved) {
        Some(resolved)
    } else {
        None
    }
}

fn is_allowed_steam_download_host(raw_url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw_url) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    host == "store.steampowered.com"
        || host.ends_with(".steampowered.com")
        || host == "steamusercontent.com"
        || host.ends_with(".steamusercontent.com")
        || host == "steamstatic.com"
        || host.ends_with(".steamstatic.com")
        || host.ends_with(".akamaihd.net")
        || host.ends_with(".storage.googleapis.com")
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SteamCloudFileEntry {
    folder: String,
    filename: String,
    download_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SteamRemoteOverviewEntry {
    appid: String,
    game_name: String,
    file_count: usize,
    total_size: String,
}

fn parse_steam_remote_storage_overview_html(html: &str) -> Vec<SteamRemoteOverviewEntry> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let lower = html.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(tr_rel) = lower[cursor..].find("<tr") {
        let tr_start = cursor + tr_rel;
        let Some(tr_end_rel) = lower[tr_start..].find("</tr>") else {
            break;
        };
        let row_html = &html[tr_start..tr_start + tr_end_rel];
        let row_lower = &lower[tr_start..tr_start + tr_end_rel];
        cursor = tr_start + tr_end_rel + 5;

        let mut cells = Vec::new();
        let mut found_appid = String::new();
        let mut td_cur = 0usize;
        while let Some(td_rel) = row_lower[td_cur..].find("<td") {
            let td_start = td_cur + td_rel;
            let Some(gt_rel) = row_lower[td_start..].find('>') else {
                break;
            };
            let content_start = td_start + gt_rel + 1;
            let Some(td_end_rel) = row_lower[content_start..].find("</td>") else {
                break;
            };
            let cell_raw = &row_html[content_start..content_start + td_end_rel];
            if found_appid.is_empty() {
                if let Some(href) = extract_first_href(cell_raw) {
                    let full = if href.starts_with('/') {
                        format!("https://store.steampowered.com{href}")
                    } else {
                        href
                    };
                    if let Ok(parsed) = url::Url::parse(&full) {
                        if let Some((_, aid)) = parsed.query_pairs().find(|(k, _)| k.eq_ignore_ascii_case("appid")) {
                            let digits: String = aid.trim().chars().filter(|c| c.is_ascii_digit()).collect();
                            if !digits.is_empty() {
                                found_appid = digits;
                            }
                        }
                    }
                }
            }
            cells.push(strip_html_tags(cell_raw));
            td_cur = content_start + td_end_rel + 5;
        }

        if !found_appid.is_empty() && seen.insert(found_appid.clone()) {
            let game_name = cells.first().cloned().unwrap_or_default();
            let file_count = cells
                .get(1)
                .and_then(|s| s.replace(',', "").trim().parse::<usize>().ok())
                .unwrap_or(0);
            let total_size = cells.get(2).cloned().unwrap_or_default();
            out.push(SteamRemoteOverviewEntry {
                appid: found_appid,
                game_name,
                file_count,
                total_size,
            });
        }
    }
    out
}

fn parse_steam_remote_storage_html(html: &str) -> Vec<SteamCloudFileEntry> {
    let mut out = Vec::new();
    let lower = html.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(tr_rel) = lower[cursor..].find("<tr") {
        let tr_start = cursor + tr_rel;
        let Some(tr_end_rel) = lower[tr_start..].find("</tr>") else {
            break;
        };
        let row_html = &html[tr_start..tr_start + tr_end_rel];
        let row_lower = &lower[tr_start..tr_start + tr_end_rel];
        cursor = tr_start + tr_end_rel + 5;

        let mut cells = Vec::new();
        let mut cell_href: Option<String> = None;
        let mut td_cur = 0usize;
        while let Some(td_rel) = row_lower[td_cur..].find("<td") {
            let td_start = td_cur + td_rel;
            let Some(gt_rel) = row_lower[td_start..].find('>') else {
                break;
            };
            let content_start = td_start + gt_rel + 1;
            let Some(td_end_rel) = row_lower[content_start..].find("</td>") else {
                break;
            };
            let cell_raw = &row_html[content_start..content_start + td_end_rel];
            if cell_href.is_none() {
                if let Some(href) = extract_first_href(cell_raw) {
                    if let Some(norm) = normalize_steam_remote_url(&href) {
                        cell_href = Some(norm);
                    }
                }
            }
            cells.push(strip_html_tags(cell_raw));
            td_cur = content_start + td_end_rel + 5;
        }

        if let Some(url) = cell_href {
            let (folder, filename) = if cells.len() >= 2 {
                (cells[0].clone(), cells[1].clone())
            } else if let Some(first) = cells.first() {
                (String::new(), first.clone())
            } else {
                continue;
            };
            if !filename.trim().is_empty() {
                out.push(SteamCloudFileEntry {
                    folder,
                    filename,
                    download_url: url,
                });
            }
        }
    }
    out
}

#[tauri::command]
pub fn steam_cloud_status(state: State<'_, AppState>) -> Value {
    if let Some(auth) = load_steam_cloud_auth(&state.paths) {
        let cookie_hdr = auth.get("cookieHeader").and_then(Value::as_str).unwrap_or("").trim();
        let steam_id = auth.get("steamId").and_then(Value::as_str).unwrap_or("").trim();
        if !cookie_hdr.is_empty() {
            return json!({
                "success": true,
                "connected": true,
                "steamId": steam_id,
            });
        }
    }
    json!({ "success": true, "connected": false, "steamId": "" })
}

#[tauri::command]
pub fn steam_cloud_disconnect(state: State<'_, AppState>) -> Value {
    let p = steam_cloud_auth_path(&state.paths);
    if p.is_file() {
        let _ = fs::remove_file(p);
    }
    json!({ "success": true, "connected": false })
}

fn is_steam_post_login_url(url: &url::Url) -> bool {
    let host = url.host_str().unwrap_or("");
    let path = url.path();
    matches!(host, "store.steampowered.com" | "steamcommunity.com")
        && !path.starts_with("/login")
        && !path.starts_with("/join")
}

fn extract_steam_cookies_for_window(
    win: &tauri::WebviewWindow,
    hint_url: Option<&url::Url>,
) -> Option<(String, String)> {
    let owned_cur;
    let cur_url = if let Some(u) = hint_url {
        u
    } else {
        owned_cur = win.url().ok()?;
        &owned_cur
    };
    if !is_steam_post_login_url(cur_url) {
        return None;
    }
    let store_remote = url::Url::parse("https://store.steampowered.com/account/remotestorage").ok()?;
    let store_root = url::Url::parse("https://store.steampowered.com/").ok()?;
    let mut cookies = win.cookies_for_url(store_remote).unwrap_or_default();
    if let Ok(extra) = win.cookies_for_url(store_root) {
        cookies.extend(extra);
    }
    let mut secure_val = String::new();
    let mut seen = std::collections::HashSet::new();
    let mut pairs = Vec::new();
    for c in &cookies {
        let cname = c.name().trim();
        let cval = c.value().trim();
        if cname.is_empty() || cval.is_empty() || !seen.insert(cname.to_string()) {
            continue;
        }
        if cname == "steamLoginSecure" {
            secure_val = cval.to_string();
        }
        pairs.push(format!("{cname}={cval}"));
    }
    if secure_val.is_empty() {
        return None;
    }
    let steam_id = extract_steam_id_from_cookie(&secure_val);
    Some((pairs.join("; "), steam_id))
}

#[tauri::command]
pub async fn steam_cloud_connect(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    const STEAM_CLOUD_URL: &str = "https://store.steampowered.com/login/?redir=account%2Fremotestorage";

    if let Some(existing) = app.get_webview_window("steam-cloud-auth") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(json!({ "success": false, "pending": true, "error": "Steam sign-in window already open." }));
    }

    let (tx, mut rx) = tokio::sync::oneshot::channel::<Option<(String, String)>>();
    let tx_cell = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
    let window_ready = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let cookie_check_due = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let latest_url: std::sync::Arc<std::sync::Mutex<Option<url::Url>>> =
        std::sync::Arc::new(std::sync::Mutex::new(None));
    let window_ready_worker = window_ready.clone();
    let cookie_check_load = cookie_check_due.clone();
    let latest_url_nav = latest_url.clone();
    let latest_url_load = latest_url.clone();
    let app_handle = app.clone();

    // Never call window.url(), window.cookies_for_url(), or window.destroy() inside tao/WebView2
    // callbacks (doing so sends a sync message back to the same UI loop and deadlocks WM_CLOSE).
    let tx_close = tx_cell.clone();
    let tx_err = tx_cell.clone();
    std::thread::spawn(move || {
        let url = url::Url::parse(STEAM_CLOUD_URL).expect("valid steam cloud auth url");
        let built = WebviewWindowBuilder::new(&app_handle, "steam-cloud-auth", WebviewUrl::External(url))
            .title("Sign in to Steam Cloud - Novium")
            .inner_size(520.0, 740.0)
            .center()
            .on_new_window(|u, _feats| {
                if u.scheme() == "https" {
                    tauri::webview::NewWindowResponse::Allow
                } else {
                    tauri::webview::NewWindowResponse::Deny
                }
            })
            .on_navigation(move |nav_url| {
                if let Ok(mut g) = latest_url_nav.lock() {
                    *g = Some(nav_url.clone());
                }
                matches!(nav_url.scheme(), "https" | "about")
            })
            .on_page_load(move |_window, payload| {
                if let Ok(mut g) = latest_url_load.lock() {
                    *g = Some(payload.url().clone());
                }
                if matches!(payload.event(), PageLoadEvent::Finished) && is_steam_post_login_url(payload.url()) {
                    cookie_check_load.store(true, std::sync::atomic::Ordering::SeqCst);
                }
            })
            .build();
        match built {
            Ok(win) => {
                window_ready_worker.store(true, std::sync::atomic::Ordering::SeqCst);
                let _ = win.set_focus();
                win.on_window_event(move |event| {
                    if matches!(event, WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed) {
                        if let Some(sender) = tx_close.lock().ok().and_then(|mut g| g.take()) {
                            let _ = sender.send(None);
                        }
                    }
                });
            }
            Err(_) => {
                if let Some(sender) = tx_err.lock().ok().and_then(|mut g| g.take()) {
                    let _ = sender.send(None);
                }
            }
        }
    });

    let mut fallback_ticks = 0u32;
    let auth_result = loop {
        match rx.try_recv() {
            Ok(res) => break res,
            Err(tokio::sync::oneshot::error::TryRecvError::Closed) => break None,
            Err(tokio::sync::oneshot::error::TryRecvError::Empty) => {
                let due = cookie_check_due.swap(false, std::sync::atomic::Ordering::SeqCst);
                fallback_ticks = fallback_ticks.saturating_add(1);
                let hinted = latest_url.lock().ok().and_then(|g| g.clone());
                let should_probe = due || (fallback_ticks % 8 == 0 && hinted.as_ref().is_some_and(is_steam_post_login_url));
                if should_probe {
                    if let Some(win) = app.get_webview_window("steam-cloud-auth") {
                        if let Some(found) = extract_steam_cookies_for_window(&win, hinted.as_ref()) {
                            if let Some(sender) = tx_cell.lock().ok().and_then(|mut g| g.take()) {
                                drop(sender);
                            }
                            break Some(found);
                        }
                    }
                }
                if window_ready.load(std::sync::atomic::Ordering::SeqCst)
                    && app.get_webview_window("steam-cloud-auth").is_none()
                {
                    break None;
                }
                tokio::time::sleep(std::time::Duration::from_millis(120)).await;
            }
        }
    };

    if let Some(win) = app.get_webview_window("steam-cloud-auth") {
        let _ = win.destroy();
    }

    let Some((cookie_header, steam_id)) = auth_result else {
        return Ok(json!({ "success": false, "canceled": true, "error": "Steam Cloud sign-in canceled." }));
    };

    save_steam_cloud_auth(
        &state.paths,
        &json!({
            "cookieHeader": cookie_header,
            "steamId": steam_id,
        }),
    )?;

    crate::commands::system_data::append_app_log(
        &state.paths.logs_dir,
        "INFO",
        &format!("Steam Cloud connected (steamId={steam_id})."),
    );
    Ok(json!({
        "success": true,
        "connected": true,
        "steamId": steam_id,
    }))
}

async fn explain_missing_steam_cloud_saves(client: &reqwest::Client, appid: &str) -> (String, Option<&'static str>) {
    let url = format!("https://store.steampowered.com/api/appdetails?appids={appid}&l=english");
    if let Ok(resp) = client.get(&url).send().await {
        if let Ok(root) = resp.json::<Value>().await {
            let data = &root[appid]["data"];
            if data.is_object() {
                let has_steam_cloud = data["categories"]
                    .as_array()
                    .is_some_and(|cats| cats.iter().any(|c| c["id"].as_u64() == Some(23)));
                if !has_steam_cloud {
                    let mut meta = String::new();
                    if let Some(drm) = data["drm_notice"].as_str() {
                        meta.push_str(drm);
                        meta.push(' ');
                    }
                    for field in ["publishers", "developers"] {
                        if let Some(arr) = data[field].as_array() {
                            for item in arr {
                                if let Some(s) = item.as_str() {
                                    meta.push_str(s);
                                    meta.push(' ');
                                }
                            }
                        }
                    }
                    let lower = meta.to_ascii_lowercase();
                    if lower.contains("ubisoft") || lower.contains("uplay") {
                        return (
                            "This game does not use Steam Cloud — its cloud saves are in Ubisoft Connect. Use Back Up Saves to back up local Ubisoft saves to Google Drive.".to_string(),
                            Some("Ubisoft Connect"),
                        );
                    }
                    if lower.contains("ea app") || lower.contains("electronic arts") || lower.contains("origin") {
                        return (
                            "This game does not use Steam Cloud — its cloud saves are in the EA App. Use Back Up Saves to back up local saves to Google Drive.".to_string(),
                            Some("EA App"),
                        );
                    }
                    if lower.contains("rockstar") {
                        return (
                            "This game does not use Steam Cloud — its cloud saves are in Rockstar Games Launcher. Use Back Up Saves to back up local saves to Google Drive.".to_string(),
                            Some("Rockstar Games Launcher"),
                        );
                    }
                    return (
                        "This game does not support Steam Cloud saves on Steam. Use Back Up Saves to back up its local save folder.".to_string(),
                        None,
                    );
                }
                return (
                    "No Steam Cloud save files have been uploaded to Steam Remote Storage for this game yet.".to_string(),
                    None,
                );
            }
        }
    }
    (
        "No Steam Cloud save files found on Steam Remote Storage for this game.".to_string(),
        None,
    )
}

async fn pull_steam_cloud_for_config(
    app: &AppHandle,
    paths: &crate::paths::AppPaths,
    prefs: &Value,
    config_name: &str,
    cookie_header: &str,
    client: &reqwest::Client,
) -> Result<Value, String> {
    let cfg = match crate::commands::configs::find_config_by_name(paths, prefs, config_name) {
        Ok(c) => c,
        Err(err) => return Ok(json!({ "ok": false, "configName": config_name, "error": err })),
    };
    let appid = cfg
        .get("appid")
        .or_else(|| cfg.get("appId"))
        .or_else(|| cfg.get("steamAppId"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
        .unwrap_or("")
        .to_string();
    if appid.is_empty() {
        return Ok(json!({ "ok": false, "configName": config_name, "error": "Missing numeric Steam AppID for this game." }));
    }

    let list_url = format!("https://store.steampowered.com/account/remotestorageapp/?appid={appid}");
    let resp = client
        .get(&list_url)
        .header("Cookie", cookie_header)
        .send()
        .await
        .map_err(|e| format!("Failed querying Steam Remote Storage: {e}"))?;
    let final_path = resp.url().path().to_string();
    if final_path.contains("/login") || matches!(resp.status().as_u16(), 401 | 403) {
        return Ok(json!({
            "ok": false,
            "configName": config_name,
            "needsAuth": true,
            "error": "Steam Cloud session expired. Reconnect Steam Cloud."
        }));
    }
    if !resp.status().is_success() {
        return Ok(json!({
            "ok": false,
            "configName": config_name,
            "error": format!("Steam Remote Storage returned HTTP {}", resp.status().as_u16())
        }));
    }

    let html = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading Steam Remote Storage HTML: {e}"))?;
    if html.contains("g_strLoginURL") && !html.contains("remotestorageapp") {
        return Ok(json!({
            "ok": false,
            "configName": config_name,
            "needsAuth": true,
            "error": "Steam Cloud session expired. Reconnect Steam Cloud."
        }));
    }

    let entries = parse_steam_remote_storage_html(&html);
    if entries.is_empty() {
        let (reason, third_party) = explain_missing_steam_cloud_saves(client, &appid).await;
        crate::commands::system_data::append_app_log(
            &paths.logs_dir,
            "INFO",
            &format!("Steam Remote Storage has 0 files for {config_name} (appid={appid}): {reason}"),
        );
        return Ok(json!({
            "ok": false,
            "configName": config_name,
            "appid": appid,
            "thirdPartyCloud": third_party,
            "error": reason
        }));
    }

    let staging_dir = paths
        .write_user_data_dir
        .join("cloud-saves")
        .join("steam")
        .join(&appid);
    fs::create_dir_all(&staging_dir)
        .map_err(|e| format!("Failed creating Steam save staging dir: {e}"))?;

    let mut downloaded = 0usize;
    for entry in &entries {
        let joined_rel = if entry.folder.trim().is_empty() {
            entry.filename.trim().to_string()
        } else {
            format!("{}/{}", entry.folder.trim(), entry.filename.trim())
        };
        let Some(rel_path) = crate::commands::save_backups::sanitize_cloud_relative_path(&joined_rel) else {
            continue;
        };
        let mut req = client.get(&entry.download_url);
        if url::Url::parse(&entry.download_url)
            .ok()
            .and_then(|u| u.host_str().map(|h| h.ends_with("steampowered.com")))
            .unwrap_or(false)
        {
            req = req.header("Cookie", cookie_header);
        }
        const MAX_STEAM_CLOUD_FILE_BYTES: u64 = 64 * 1024 * 1024;
        let resp = req
            .send()
            .await
            .map_err(|e| format!("Failed downloading Steam Cloud file: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Steam Cloud download failed (HTTP {}).", resp.status()));
        }
        if let Some(len) = resp.content_length() {
            if len > MAX_STEAM_CLOUD_FILE_BYTES {
                return Err(format!(
                    "Steam Cloud file exceeds maximum allowed size ({} MB).",
                    MAX_STEAM_CLOUD_FILE_BYTES / (1024 * 1024)
                ));
            }
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Failed reading Steam Cloud file bytes: {e}"))?;
        if bytes.len() as u64 > MAX_STEAM_CLOUD_FILE_BYTES {
            return Err(format!(
                "Steam Cloud file exceeds maximum allowed size ({} MB).",
                MAX_STEAM_CLOUD_FILE_BYTES / (1024 * 1024)
            ));
        }
        crate::commands::epic::atomic_write_bytes(&staging_dir.join(rel_path), &bytes)
            .map_err(|e| format!("Failed saving Steam Cloud file: {e}"))?;
        downloaded += 1;
    }

    if downloaded == 0 {
        return Ok(json!({ "ok": false, "configName": config_name, "error": "No safe Steam Cloud save paths found." }));
    }

    let app_for_sync = app.clone();
    let cfg_clone = cfg.clone();
    let paths_clone = paths.clone();
    let prefs_clone = prefs.clone();
    let sync_res = tokio::task::spawn_blocking(move || {
        crate::commands::save_backups::backup_cloud_pull_and_sync(
            &app_for_sync,
            &paths_clone,
            &prefs_clone,
            &cfg_clone,
            &staging_dir,
            "cloud-pull",
            "Steam Cloud Sync",
        )
    })
    .await
    .map_err(|e| e.to_string())?;

    match sync_res {
        Ok(entry) => {
            crate::commands::system_data::append_app_log(
                &paths.logs_dir,
                "INFO",
                &format!("Pulled {downloaded} Steam Cloud file(s) for {config_name} (appid={appid})."),
            );
            Ok(json!({
                "ok": true,
                "provider": "steam",
                "configName": config_name,
                "appid": appid,
                "filesDownloaded": downloaded,
                "entry": entry,
            }))
        }
        Err(err) => Ok(json!({ "ok": false, "configName": config_name, "error": err })),
    }
}

#[tauri::command]
pub async fn steam_cloud_pull_saves(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let config_name = payload
        .get("configName")
        .or_else(|| payload.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if config_name.is_empty() {
        return Ok(json!({ "ok": false, "error": "configName is required." }));
    }

    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let Some(auth) = load_steam_cloud_auth(&paths) else {
        return Ok(json!({
            "ok": false,
            "needsAuth": true,
            "error": "Sign in to Steam Cloud first."
        }));
    };
    let cookie_header = auth
        .get("cookieHeader")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if cookie_header.is_empty() {
        return Ok(json!({
            "ok": false,
            "needsAuth": true,
            "error": "Steam Cloud session missing. Sign in again."
        }));
    }

    let client = crate::commands::epic::build_http_client(30)?;
    pull_steam_cloud_for_config(&app, &paths, &prefs, &config_name, &cookie_header, &client).await
}

#[tauri::command]
pub async fn steam_cloud_list_remote_games(state: State<'_, AppState>) -> Result<Value, String> {
    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let Some(auth) = load_steam_cloud_auth(&paths) else {
        return Ok(json!({ "ok": false, "needsAuth": true, "error": "Sign in to Steam Cloud first." }));
    };
    let cookie_header = auth
        .get("cookieHeader")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if cookie_header.is_empty() {
        return Ok(json!({ "ok": false, "needsAuth": true, "error": "Steam Cloud session missing. Sign in again." }));
    }

    let client = crate::commands::epic::build_http_client(30)?;
    let resp = client
        .get("https://store.steampowered.com/account/remotestorage")
        .header("Cookie", &cookie_header)
        .send()
        .await
        .map_err(|e| format!("Failed loading Steam Remote Storage list: {e}"))?;
    let final_path = resp.url().path().to_string();
    if final_path.contains("/login") || matches!(resp.status().as_u16(), 401 | 403) {
        return Ok(json!({ "ok": false, "needsAuth": true, "error": "Steam Cloud session expired. Sign in again." }));
    }
    if !resp.status().is_success() {
        return Ok(json!({ "ok": false, "error": format!("Steam Remote Storage returned HTTP {}", resp.status().as_u16()) }));
    }
    let html = resp.text().await.map_err(|e| format!("Failed reading Steam Remote Storage HTML: {e}"))?;
    if html.contains("g_strLoginURL") && !html.contains("remotestorageapp") {
        return Ok(json!({ "ok": false, "needsAuth": true, "error": "Steam Cloud session expired. Sign in again." }));
    }

    let overview = parse_steam_remote_storage_overview_html(&html);
    let configs = crate::commands::configs::load_configs_from(&paths, &prefs).unwrap_or_default();
    let mut cfg_by_appid = std::collections::HashMap::<String, (String, String)>::new();
    for cfg in &configs {
        let appid = cfg.get("appid").and_then(Value::as_str).unwrap_or("").trim();
        let name = cfg.get("name").and_then(Value::as_str).unwrap_or("").trim();
        let display = cfg
            .get("displayName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(name);
        if !appid.is_empty() && !name.is_empty() && appid.chars().all(|c| c.is_ascii_digit()) {
            cfg_by_appid.entry(appid.to_string()).or_insert_with(|| (name.to_string(), display.to_string()));
        }
    }

    let mut games: Vec<Value> = overview
        .into_iter()
        .map(|item| {
            let matched = cfg_by_appid.get(&item.appid).cloned();
            let config_name = matched.as_ref().map(|m| m.0.clone()).unwrap_or_default();
            let display_name = matched
                .as_ref()
                .map(|m| m.1.clone())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| item.game_name.clone());
            json!({
                "appid": item.appid,
                "configName": config_name,
                "displayName": display_name,
                "fileCount": item.file_count,
                "totalSize": item.total_size,
                "inLibrary": !config_name.is_empty(),
            })
        })
        .collect();

    games.sort_by(|a, b| {
        let al = a["inLibrary"].as_bool().unwrap_or(false);
        let bl = b["inLibrary"].as_bool().unwrap_or(false);
        bl.cmp(&al).then_with(|| {
            a["displayName"]
                .as_str()
                .unwrap_or("")
                .to_ascii_lowercase()
                .cmp(&b["displayName"].as_str().unwrap_or("").to_ascii_lowercase())
        })
    });

    Ok(json!({
        "ok": true,
        "games": games,
    }))
}

#[tauri::command]
pub async fn steam_cloud_pull_selected_saves(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let config_names: Vec<String> = payload
        .get("configNames")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    if config_names.is_empty() {
        return Ok(json!({ "ok": false, "error": "No games selected for Steam Cloud sync." }));
    }

    let prefs = state.prefs.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({}));
    let paths = state.paths.clone();
    let Some(auth) = load_steam_cloud_auth(&paths) else {
        return Ok(json!({ "ok": false, "needsAuth": true, "error": "Sign in to Steam Cloud first." }));
    };
    let cookie_header = auth
        .get("cookieHeader")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if cookie_header.is_empty() {
        return Ok(json!({ "ok": false, "needsAuth": true, "error": "Steam Cloud session missing. Sign in again." }));
    }

    let client = crate::commands::epic::build_http_client(30)?;
    let total = config_names.len();
    let mut synced_count = 0usize;
    let mut failed_count = 0usize;
    let mut files_downloaded = 0usize;
    let mut results = Vec::new();

    for (idx, cfg_name) in config_names.iter().enumerate() {
        let _ = app.emit(
            "steam-cloud:sync-progress",
            json!({
                "current": idx + 1,
                "total": total,
                "configName": cfg_name,
                "status": "syncing",
            }),
        );
        match pull_steam_cloud_for_config(&app, &paths, &prefs, cfg_name, &cookie_header, &client).await {
            Ok(res) => {
                if res.get("needsAuth").and_then(Value::as_bool) == Some(true) {
                    return Ok(res);
                }
                if res.get("ok").and_then(Value::as_bool) == Some(true) {
                    synced_count += 1;
                    files_downloaded += res.get("filesDownloaded").and_then(Value::as_u64).unwrap_or(0) as usize;
                } else {
                    failed_count += 1;
                }
                results.push(res);
            }
            Err(err) => {
                failed_count += 1;
                results.push(json!({ "ok": false, "configName": cfg_name, "error": err }));
            }
        }
    }

    let _ = app.emit(
        "steam-cloud:sync-progress",
        json!({
            "current": total,
            "total": total,
            "status": "done",
            "syncedCount": synced_count,
            "filesDownloaded": files_downloaded,
        }),
    );

    Ok(json!({
        "ok": synced_count > 0 || failed_count == 0,
        "syncedCount": synced_count,
        "failedCount": failed_count,
        "filesDownloaded": files_downloaded,
        "results": results,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_loginusers_vdf_extracts_accounts() {
        let sample = r#"
        "users"
        {
            "76561198000000001"
            {
                "AccountName" "playerone"
                "PersonaName" "Player One"
                "MostRecent" "1"
            }
        }
        "#;
        let accts = parse_loginusers_vdf(sample);
        assert_eq!(accts.len(), 1);
        assert_eq!(accts[0]["accountName"], "playerone");
        assert_eq!(accts[0]["personaName"], "Player One");
        assert_eq!(accts[0]["mostRecent"], true);
    }

    #[test]
    fn test_parse_steam_remote_storage_html_extracts_safe_entries() {
        let html = r#"
        <table>
          <tr><th>Folder</th><th>File Name</th><th>Size</th><th>Date</th><th>Action</th></tr>
          <tr>
            <td>WinAppDataLocal/Saved</td>
            <td>slot0.sav</td>
            <td>12 KB</td>
            <td>Dec 17</td>
            <td><a href="https://store.steampowered.com/account/remotestorageapp/?appid=1252330&amp;file=1">Download</a></td>
          </tr>
          <tr>
            <td>BadHost</td>
            <td>evil.exe</td>
            <td>1 KB</td>
            <td>Dec 17</td>
            <td><a href="https://evil.example.com/payload.exe">Download</a></td>
          </tr>
        </table>
        "#;
        let entries = super::parse_steam_remote_storage_html(html);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].folder, "WinAppDataLocal/Saved");
        assert_eq!(entries[0].filename, "slot0.sav");
        assert_eq!(
            entries[0].download_url,
            "https://store.steampowered.com/account/remotestorageapp/?appid=1252330&file=1"
        );
    }

    #[test]
    fn test_parse_steam_remote_storage_overview_and_hosts() {
        let html = r#"
        <table>
          <tr><th>Game Name</th><th>Number of Files</th><th>Total Size</th><th></th></tr>
          <tr>
            <td>Cyberpunk 2077</td>
            <td>14</td>
            <td>28.4 MB</td>
            <td><a href="/account/remotestorageapp/?appid=1091500">Show Files</a></td>
          </tr>
        </table>
        "#;
        let games = super::parse_steam_remote_storage_overview_html(html);
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].appid, "1091500");
        assert_eq!(games[0].file_count, 14);
        assert!(super::is_allowed_steam_download_host("https://steamcloud-us-west1.storage.googleapis.com/abc"));
        assert!(super::is_allowed_steam_download_host("https://steamusercontent.com/ugc/123"));
    }
}
