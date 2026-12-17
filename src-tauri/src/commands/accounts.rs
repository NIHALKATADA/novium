use std::fs;
use std::path::PathBuf;

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::app_state::AppState;
use crate::commands::achievements::{
    read_achievement_data, read_saved_achievements, write_ach_cache_snapshot,
};
use crate::commands::configs::{sanitize_config_name, write_config_preserving_fields};
use crate::commands::prefs::preferences_update;
use crate::commands::{atomic_write_json, read_json_safe};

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
    }
    for cand in [r"C:\Program Files (x86)\Steam", r"C:\Program Files\Steam"] {
        let p = PathBuf::from(cand);
        if p.is_dir() {
            return Some(p);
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

fn ra_auth_path(state: &AppState) -> PathBuf {
    state.paths.write_user_data_dir.join("retroachievements-auth.json")
}

#[tauri::command]
pub fn retroachievements_status(state: State<'_, AppState>) -> Value {
    let p = ra_auth_path(&state);
    if let Some(val) = read_json_safe(&p) {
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
    let url = format!("{RA_API_ROOT}/API_GetUserProfile.php?u={username}&y={api_key}");
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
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
    atomic_write_json(&ra_auth_path(&state), &stored).map_err(|e| e.to_string())?;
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
    let Some(auth) = read_json_safe(&ra_auth_path(&state)) else {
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
    let prog_url = format!("{RA_API_ROOT}/API_GetUserCompletionProgress.php?u={username}&y={api_key}&c=500");
    let data: Value = client.get(&prog_url).send().await.map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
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
        let game_url = format!("{RA_API_ROOT}/API_GetGameInfoAndUserProgress.php?u={username}&y={api_key}&g={game_id}");
        if let Ok(resp) = client.get(&game_url).send().await {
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
    if let Some(val) = read_json_safe(&p) {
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
            .on_new_window(|_url, _feats| tauri::webview::NewWindowResponse::Allow)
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
                true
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

    let xbl_token = xbl_resp["Token"].as_str().unwrap_or("");
    let uhs = xbl_resp["DisplayClaims"]["xui"][0]["uhs"].as_str().unwrap_or("");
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

    let xsts_token = xsts_resp["Token"].as_str().unwrap_or("");
    let xuid = xsts_resp["DisplayClaims"]["xui"][0]["xid"].as_str().unwrap_or("");
    let gamertag = xsts_resp["DisplayClaims"]["xui"][0]["gtg"].as_str().unwrap_or("Xbox User");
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
    atomic_write_json(&xbox_auth_path(&st), &saved).map_err(|e| e.to_string())?;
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
    let Some(auth) = read_json_safe(&xbox_auth_path(&state)) else {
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
}
