use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aes_gcm::aead::{AeadInPlace, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce, Tag};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::DateTime;
use rand::RngCore;
use reqwest::Client;
use scrypt::Params as ScryptParams;
use serde_json::{json, Map, Value};
use sha1::{Digest, Sha1};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::sync::{oneshot, Semaphore};
use url::Url;

use crate::app_state::AppState;
use crate::commands::achievements::{
    read_achievement_data, read_saved_achievements, resolve_scoped_account_id,
    write_ach_cache_snapshot,
};
use crate::commands::configs::{is_app_blacklisted, load_configs_from, sanitize_config_name};
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;

const EPIC_ACCOUNT_AUTH_BASE: &str =
    "https://account-public-service-prod03.ol.epicgames.com/account/api";
const EPIC_AUTHORIZATION_URL: &str = "https://www.epicgames.com/id/authorize";
const EPIC_LOGIN_URL: &str = "https://www.epicgames.com/id/login";
const DEFAULT_EPIC_REDIRECT_URI: &str = "https://www.epicgames.com/id/api/redirect";
const DEFAULT_EPIC_TOKEN_SECRET: &str = "epic_default_passphrase";
const EPIC_LAUNCHER_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) EpicGamesLauncher";
const EPIC_CLIENT_ID: &str = "34a02cf8f4414e29b15921876da36f9a";
const EPIC_BASIC_TOKEN: &str =
    "MzRhMDJjZjhmNDQxNGUyOWIxNTkyMTg3NmRhMzZmOWE6ZGFhZmJjY2M3Mzc3NDUwMzlkZmZlNTNkOTRmYzc2Y2Y=";

const EPIC_GRAPHQL_URL: &str = "https://launcher.store.epicgames.com/graphql";
const EPIC_PUBLIC_ACHIEVEMENTS_BASE: &str =
    "https://api.epicgames.dev/epic/achievements/v1/public/achievements";
const EPIC_LIBRARY_ASSETS_URL: &str =
    "https://library-service.live.use1a.on.epicgames.com/library/api/public/items";
const EPIC_LIBRARY_PLAYTIME_BASE: &str =
    "https://library-service.live.use1a.on.epicgames.com/library/api/public/playtime/account";
const EPIC_ECOM_ENTITLEMENTS_BASE: &str =
    "https://api.epicgames.dev/epic/ecom/v4/identities";
const EPIC_CATALOG_BASE_URL: &str =
    "https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/namespace";
const EPIC_PRODUCT_MAPPING_URL: &str =
    "https://store-content.ak.epicgames.com/api/content/productmapping/";
const EPIC_STORE_CONTENT_BASE: &str =
    "https://store-content.ak.epicgames.com/api/en-US/content/products";
const EPIC_DATASTORAGE_SAVESYNC_BASE: &str =
    "https://datastorage-public-service-prod.ol.epicgames.com/api/v1/access/egstore/savesync";

const EPIC_AUTH_WINDOW_PREFIX: &str = "epic-official-auth-";
const EPIC_AUTH_CALLBACK_HOST: &str = "epic-auth-callback.localhost";
const EPIC_OFFICIAL_IMPORT_META_FILE: &str = "epic-official-import-meta.json";
const EPIC_IMPORT_CONCURRENCY: usize = 4;

static EPIC_AUTH_WINDOW_SEQ: AtomicU64 = AtomicU64::new(1);
static EPIC_CONNECT_INFLIGHT: AtomicBool = AtomicBool::new(false);
static EPIC_IMPORT_JOB_SEQ: AtomicU64 = AtomicU64::new(1);

const EPIC_AUTH_BRIDGE_JS: &str = r#"
(function () {
  try {
    var host = ((window.location && window.location.hostname) || "").toLowerCase();
    var isEpicHost = host === "epicgames.com" || host.endsWith(".epicgames.com");
    if (!isEpicHost && host !== "localhost" && host !== "127.0.0.1") {
      return;
    }
    var dispatched = false;
    function validCode(raw) {
      var code = String(raw || "").trim().replace(/^["']|["']$/g, "");
      return /^[a-zA-Z0-9_-]{20,256}$/.test(code) ? code : "";
    }
    function extractFromText(text) {
      if (!text) return "";
      try {
        var parsed = JSON.parse(text);
        var direct = validCode(parsed && (parsed.authorizationCode || parsed.code));
        if (direct) return direct;
        var redir = String((parsed && parsed.redirectUrl) || "");
        var rm = redir.match(/[?&]code=([a-zA-Z0-9_-]{20,256})/i);
        if (rm && rm[1]) return validCode(rm[1]);
      } catch (_) {}
      var match =
        text.match(/localhost\/launcher\/authorized\?code=([a-zA-Z0-9_-]{20,256})/i) ||
        text.match(/["']authorizationCode["']\s*:\s*["']([a-zA-Z0-9_-]{20,256})["']/i) ||
        text.match(/["']code["']\s*:\s*["']([a-zA-Z0-9_-]{20,256})["']/i);
      return match && match[1] ? validCode(match[1]) : "";
    }
    function scan() {
      if (dispatched) return;
      var href = String((window.location && window.location.href) || "");
      var path = "";
      try {
        var u = new URL(href);
        path = (u.pathname || "").toLowerCase();
        var isCallbackPath =
          (u.hostname === "localhost" || u.hostname === "127.0.0.1") &&
          path.indexOf("/launcher/authorized") >= 0;
        var uHost = u.hostname.toLowerCase();
        var isEpicRedirect =
          (uHost === "epicgames.com" || uHost.endsWith(".epicgames.com")) &&
          path.indexOf("/id/api/redirect") === 0;
        if (isCallbackPath || isEpicRedirect) {
          var qCode = validCode(u.searchParams.get("code"));
          if (qCode) {
            dispatched = true;
            window.location.replace("https://epic-auth-callback.localhost/?code=" + encodeURIComponent(qCode));
            return;
          }
          var qErr = u.searchParams.get("error_description") || u.searchParams.get("error");
          if (qErr) {
            dispatched = true;
            window.location.replace("https://epic-auth-callback.localhost/?error=" + encodeURIComponent(qErr));
            return;
          }
        }
      } catch (_) {}
      var bodyText = (document.body ? document.body.innerText : "").trim();
      var looksLikeJsonOrRedirect =
        path.indexOf("/id/api/redirect") === 0 ||
        (bodyText.charAt(0) === "{" && bodyText.indexOf("}") > 0);
      var extracted = looksLikeJsonOrRedirect ? extractFromText(bodyText) : "";
      if (!extracted && path.indexOf("/id/api/redirect") === 0) {
        extracted = extractFromText(document.documentElement ? document.documentElement.outerHTML : "");
      }
      if (extracted) {
        dispatched = true;
        window.location.replace("https://epic-auth-callback.localhost/?code=" + encodeURIComponent(extracted));
      }
    }
    document.addEventListener("DOMContentLoaded", scan);
    window.addEventListener("load", scan);
    setInterval(scan, 250);
  } catch (_) {}
})();
"#;

#[derive(Debug, Clone)]
struct EpicAuthConfig {
    client_id: String,
    client_secret: String,
    basic_token: String,
    redirect_uri: String,
    token_type: String,
    configured: bool,
    source: String,
}

#[derive(Debug, Clone, Default)]
struct EpicAsset {
    namespace: String,
    app_name: String,
    catalog_item_id: String,
    product_id: String,
    title: String,
    store_slug: String,
    status: String,
    active: bool,
}

#[derive(Debug, Clone, Default)]
struct EpicLocalInstall {
    install_location: String,
    executable_path: String,
    process_name: String,
    additional_args: String,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn build_http_client(timeout_secs: u64) -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(timeout_secs.max(5)))
        .user_agent(EPIC_LAUNCHER_USER_AGENT)
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))
}

pub(crate) fn atomic_write_bytes(target: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    std::io::Write::write_all(tmp.as_file_mut(), bytes)?;
    std::io::Write::flush(tmp.as_file_mut())?;
    tmp.persist(target).map_err(|e| e.error)?;
    Ok(())
}

fn env_trimmed(name: &str) -> String {
    std::env::var(name)
        .ok()
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn strip_basic_prefix(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 6 && trimmed[..6].eq_ignore_ascii_case("basic ") {
        trimmed[6..].trim().to_string()
    } else {
        trimmed.to_string()
    }
}

fn get_epic_auth_config() -> EpicAuthConfig {
    let env_client_id = env_trimmed("EPIC_CLIENT_ID");
    let env_client_secret = env_trimmed("EPIC_CLIENT_SECRET");
    let env_basic_token = strip_basic_prefix(&env_trimmed("EPIC_BASIC_TOKEN"));
    let disable_oauth = env_trimmed("EPIC_DISABLE_OAUTH") == "1";

    let fallback_client_id = if disable_oauth { "" } else { EPIC_CLIENT_ID };
    let fallback_basic_token = if disable_oauth { "" } else { EPIC_BASIC_TOKEN };

    let basic_token = if !env_basic_token.is_empty() {
        env_basic_token.clone()
    } else {
        fallback_basic_token.to_string()
    };
    let effective_client_id = if !env_client_id.is_empty() {
        env_client_id.clone()
    } else {
        fallback_client_id.to_string()
    };
    let redirect_uri = {
        let v = env_trimmed("EPIC_REDIRECT_URI");
        if v.is_empty() {
            DEFAULT_EPIC_REDIRECT_URI.to_string()
        } else {
            v
        }
    };
    let token_type = {
        let v = env_trimmed("EPIC_TOKEN_TYPE");
        if !v.is_empty() {
            v
        } else if !fallback_basic_token.is_empty() && basic_token == fallback_basic_token {
            "eg1".to_string()
        } else {
            String::new()
        }
    };
    let source = if !env_client_id.is_empty() || !env_client_secret.is_empty() || !env_basic_token.is_empty() {
        "env".to_string()
    } else if !fallback_basic_token.is_empty() {
        "epic".to_string()
    } else {
        String::new()
    };

    EpicAuthConfig {
        configured: !effective_client_id.is_empty()
            && (!env_client_secret.is_empty() || !basic_token.is_empty()),
        client_id: effective_client_id,
        client_secret: env_client_secret,
        basic_token,
        redirect_uri,
        token_type,
        source,
    }
}

fn build_epic_login_url(cfg: &EpicAuthConfig) -> Result<String, String> {
    if cfg.client_id.is_empty() {
        return Err("epic-auth-client-missing".to_string());
    }
    if cfg.source == "epic" {
        let mut url = Url::parse(EPIC_LOGIN_URL).map_err(|e| e.to_string())?;
        url.query_pairs_mut().append_pair("responseType", "code");
        return Ok(url.to_string());
    }
    let mut url = Url::parse(EPIC_AUTHORIZATION_URL).map_err(|e| e.to_string())?;
    url.query_pairs_mut()
        .append_pair("client_id", &cfg.client_id)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", &cfg.redirect_uri);
    Ok(url.to_string())
}

pub fn normalize_epic_account_id(value: Option<&str>) -> String {
    let raw = value.unwrap_or("").trim();
    if (16..=64).contains(&raw.len())
        && raw.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
    {
        raw.to_string()
    } else {
        String::new()
    }
}

fn normalize_epic_auth_code(value: Option<&str>) -> String {
    let code = value
        .unwrap_or("")
        .trim()
        .trim_matches(|c| c == '"' || c == '\'');
    if (20..=256).contains(&code.len())
        && code
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        code.to_string()
    } else {
        String::new()
    }
}

fn extract_auth_result_from_url(raw_url: &Url, cfg: &EpicAuthConfig) -> Option<Result<String, String>> {
    let host = raw_url.host_str().unwrap_or("").to_ascii_lowercase();
    let path = raw_url.path().to_ascii_lowercase();

    let is_synthetic_callback = host == EPIC_AUTH_CALLBACK_HOST;
    let is_localhost_callback =
        (host == "localhost" || host == "127.0.0.1") && path.contains("/launcher/authorized");
    let configured_redirect = Url::parse(&cfg.redirect_uri).ok();
    let matches_configured_redirect = configured_redirect.as_ref().is_some_and(|ru| {
        ru.host_str().map(|h| h.to_ascii_lowercase()) == Some(host.clone())
            && path.starts_with(&ru.path().to_ascii_lowercase())
    });

    if !is_synthetic_callback && !is_localhost_callback && !matches_configured_redirect {
        return None;
    }

    let mut code = String::new();
    let mut err_code = String::new();
    let mut err_desc = String::new();
    for (k, v) in raw_url.query_pairs() {
        match k.as_ref() {
            "code" => code = normalize_epic_auth_code(Some(v.as_ref())),
            "error" => err_code = v.into_owned(),
            "error_description" => err_desc = v.into_owned(),
            _ => {}
        }
    }

    if !code.is_empty() {
        return Some(Ok(code));
    }
    if !err_desc.is_empty() {
        return Some(Err(err_desc));
    }
    if !err_code.is_empty() {
        return Some(Err(err_code));
    }
    None
}

pub(crate) fn token_secret() -> String {
    let env_secret = env_trimmed("EPIC_TOKEN_SECRET");
    if env_secret.is_empty() {
        DEFAULT_EPIC_TOKEN_SECRET.to_string()
    } else {
        env_secret
    }
}

#[cfg(target_os = "windows")]
mod dpapi {
    use core::ffi::c_void;
    use std::ptr;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    unsafe extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            data_descr: *const u16,
            optional_entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt_struct: *mut c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            data_in: *const DataBlob,
            data_descr: *mut *mut u16,
            optional_entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt_struct: *mut c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LocalFree(hmem: *mut c_void) -> *mut c_void;
    }

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    fn blob_from_slice(data: &[u8]) -> Result<DataBlob, String> {
        let len = u32::try_from(data.len()).map_err(|_| "Secret payload is too large".to_string())?;
        Ok(DataBlob {
            cb_data: len,
            pb_data: data.as_ptr() as *mut u8,
        })
    }

    fn take_out_blob(out: &DataBlob) -> Result<Vec<u8>, String> {
        if out.pb_data.is_null() || out.cb_data == 0 {
            return Ok(Vec::new());
        }
        let bytes = unsafe { std::slice::from_raw_parts(out.pb_data, out.cb_data as usize) }.to_vec();
        unsafe {
            LocalFree(out.pb_data as *mut c_void);
        }
        Ok(bytes)
    }

    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, String> {
        let input = blob_from_slice(plain)?;
        let mut out = DataBlob {
            cb_data: 0,
            pb_data: ptr::null_mut(),
        };
        let ok = unsafe {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(format!(
                "Windows DPAPI encryption failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        take_out_blob(&out)
    }

    pub fn unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> {
        let input = blob_from_slice(cipher)?;
        let mut out = DataBlob {
            cb_data: 0,
            pb_data: ptr::null_mut(),
        };
        let ok = unsafe {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(format!(
                "Windows DPAPI decryption failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        take_out_blob(&out)
    }
}

pub(crate) fn encrypt_tokens(payload: &Value, secret: &str) -> Result<Vec<u8>, String> {
    #[cfg(target_os = "windows")]
    {
        let _ = secret;
        let plain = serde_json::to_vec(payload).map_err(|e| e.to_string())?;
        let protected = dpapi::protect(&plain)?;
        let envelope = json!({
            "v": 2,
            "dpapi": B64.encode(protected),
        });
        return serde_json::to_vec(&envelope).map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "windows"))]
    {
        encrypt_tokens_v1(payload, secret)
    }
}

#[cfg_attr(target_os = "windows", allow(dead_code))]
fn encrypt_tokens_v1(payload: &Value, secret: &str) -> Result<Vec<u8>, String> {
    let mut salt = [0u8; 16];
    let mut iv = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut salt);
    rand::thread_rng().fill_bytes(&mut iv);

    let params = ScryptParams::new(14, 8, 1, 32).map_err(|e| e.to_string())?;
    let mut key = [0u8; 32];
    scrypt::scrypt(secret.as_bytes(), &salt, &params, &mut key).map_err(|e| e.to_string())?;

    let mut buffer = serde_json::to_vec(payload).map_err(|e| e.to_string())?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let nonce = Nonce::from_slice(&iv);
    let tag = cipher
        .encrypt_in_place_detached(nonce, b"", &mut buffer)
        .map_err(|e| format!("Epic token encrypt failed: {e}"))?;

    let envelope = json!({
        "v": 1,
        "s": B64.encode(salt),
        "i": B64.encode(iv),
        "t": B64.encode(tag.as_slice()),
        "c": B64.encode(&buffer),
    });
    serde_json::to_vec(&envelope).map_err(|e| e.to_string())
}

pub(crate) fn decrypt_tokens(raw: &[u8], secret: &str) -> Result<Value, String> {
    let envelope: Value = serde_json::from_slice(raw).map_err(|e| e.to_string())?;
    let version = envelope.get("v").and_then(Value::as_u64).unwrap_or(1);
    if version == 2 {
        #[cfg(target_os = "windows")]
        {
            let protected = B64
                .decode(envelope["dpapi"].as_str().unwrap_or(""))
                .map_err(|e| e.to_string())?;
            let plain = dpapi::unprotect(&protected)?;
            return serde_json::from_slice(&plain).map_err(|e| e.to_string());
        }
        #[cfg(not(target_os = "windows"))]
        {
            return Err("DPAPI-protected credentials can only be decrypted on Windows".to_string());
        }
    }
    decrypt_tokens_v1(&envelope, secret)
}

fn decrypt_tokens_v1(envelope: &Value, secret: &str) -> Result<Value, String> {
    let salt = B64
        .decode(envelope["s"].as_str().unwrap_or(""))
        .map_err(|e| e.to_string())?;
    let iv = B64
        .decode(envelope["i"].as_str().unwrap_or(""))
        .map_err(|e| e.to_string())?;
    let tag_bytes = B64
        .decode(envelope["t"].as_str().unwrap_or(""))
        .map_err(|e| e.to_string())?;
    let mut ct = B64
        .decode(envelope["c"].as_str().unwrap_or(""))
        .map_err(|e| e.to_string())?;

    if iv.len() != 12 || tag_bytes.len() != 16 {
        return Err("Invalid encrypted Epic token header".to_string());
    }

    let params = ScryptParams::new(14, 8, 1, 32).map_err(|e| e.to_string())?;
    let mut key = [0u8; 32];
    scrypt::scrypt(secret.as_bytes(), &salt, &params, &mut key).map_err(|e| e.to_string())?;

    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let nonce = Nonce::from_slice(&iv);
    let tag = Tag::from_slice(&tag_bytes);
    cipher
        .decrypt_in_place_detached(nonce, b"", &mut ct, tag)
        .map_err(|_| "Failed to decrypt Epic tokens".to_string())?;

    serde_json::from_slice(&ct).map_err(|e| e.to_string())
}

fn disconnected_marker_path(paths: &AppPaths) -> PathBuf {
    paths.write_user_data_dir.join(".epic-disconnected")
}

fn load_saved_epic_token(paths: &AppPaths) -> Option<Value> {
    let secret = token_secret();
    if paths.epic_tokens_write_path.is_file() {
        let bytes = fs::read(&paths.epic_tokens_write_path).ok()?;
        return decrypt_tokens(&bytes, &secret).ok();
    }
    if paths.epic_tokens_read_path != paths.epic_tokens_write_path
        && !disconnected_marker_path(paths).is_file()
        && paths.epic_tokens_read_path.is_file()
    {
        let bytes = fs::read(&paths.epic_tokens_read_path).ok()?;
        return decrypt_tokens(&bytes, &secret).ok();
    }
    None
}

fn normalize_token_lifetimes(mut token: Value) -> Value {
    if let Some(obj) = token.as_object_mut() {
        let expires_in = obj
            .get("expires_in")
            .and_then(Value::as_u64)
            .filter(|&n| n > 0)
            .unwrap_or(3600);
        let offset_secs = expires_in.saturating_sub(60);
        let expires_at = now_ms().saturating_add(offset_secs.saturating_mul(1000));
        obj.insert("expires_at".to_string(), json!(expires_at));
    }
    token
}

fn save_epic_token(paths: &AppPaths, token: Value) -> Result<Value, String> {
    let normalized = normalize_token_lifetimes(token);
    let secret = token_secret();
    let encrypted = encrypt_tokens(&normalized, &secret)?;
    let marker = disconnected_marker_path(paths);
    if marker.is_file() {
        let _ = fs::remove_file(&marker);
    }
    atomic_write_bytes(&paths.epic_tokens_write_path, &encrypted)
        .map_err(|e| format!("Failed to save Epic token: {e}"))?;
    Ok(normalized)
}

fn build_status_payload(paths: &AppPaths) -> Value {
    let cfg = get_epic_auth_config();
    let token = load_saved_epic_token(paths);
    let access_token = token
        .as_ref()
        .and_then(|t| t.get("access_token"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let account_id = normalize_epic_account_id(
        token.as_ref().and_then(|t| t.get("account_id")).and_then(Value::as_str),
    );
    let display_name = token
        .as_ref()
        .and_then(|t| {
            t.get("displayName")
                .or_else(|| t.get("display_name"))
                .and_then(Value::as_str)
        })
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let expires_at = token
        .as_ref()
        .and_then(|t| t.get("expires_at"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let has_refresh = token
        .as_ref()
        .and_then(|t| t.get("refresh_token"))
        .and_then(Value::as_str)
        .is_some_and(|s| !s.trim().is_empty());

    json!({
        "success": true,
        "configured": cfg.configured,
        "configSource": cfg.source,
        "connected": !access_token.is_empty() && !account_id.is_empty(),
        "accountId": account_id,
        "displayName": display_name,
        "expiresAt": expires_at,
        "needsRefresh": has_refresh && now_ms() >= expires_at,
    })
}

fn update_epic_account_pref(state: &AppState, account_id: &str) {
    let _write_lock = match state.prefs_write_lock.lock() {
        Ok(g) => g,
        Err(_) => return,
    };
    let mut updated_prefs = None;
    if let Ok(mut prefs_guard) = state.prefs.lock() {
        if let Some(obj) = prefs_guard.as_object_mut() {
            obj.insert("epicOfficialAccountId".to_string(), json!(account_id));
        }
        updated_prefs = Some(prefs_guard.clone());
    }
    if let Some(ref prefs_val) = updated_prefs {
        let _ = atomic_write_json(&state.paths.preferences_write_path, prefs_val);
    }
}

async fn request_epic_token(
    client: &Client,
    cfg: &EpicAuthConfig,
    grant: Vec<(&str, String)>,
) -> Result<Value, String> {
    if !cfg.configured {
        return Err("epic-auth-client-missing".to_string());
    }
    let mut form: Vec<(String, String)> = grant
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect();

    let is_auth_code = form
        .iter()
        .any(|(k, v)| k == "grant_type" && v == "authorization_code");
    if is_auth_code && cfg.source != "epic" {
        form.push(("redirect_uri".to_string(), cfg.redirect_uri.clone()));
    }
    if !cfg.token_type.is_empty() && !form.iter().any(|(k, _)| k == "token_type") {
        form.push(("token_type".to_string(), cfg.token_type.clone()));
    }

    let basic = if !cfg.basic_token.is_empty() {
        cfg.basic_token.clone()
    } else {
        B64.encode(format!("{}:{}", cfg.client_id, cfg.client_secret).as_bytes())
    };

    let res = client
        .post(format!("{EPIC_ACCOUNT_AUTH_BASE}/oauth/token"))
        .header("Authorization", format!("basic {basic}"))
        .form(&form)
        .send()
        .await
        .map_err(|e| format!("Epic token request failed: {e}"))?;

    let status = res.status();
    let payload: Value = res.json().await.unwrap_or_else(|_| json!({}));
    if !status.is_success() {
        let detail = payload
            .get("errorMessage")
            .or_else(|| payload.get("error_description"))
            .or_else(|| payload.get("error"))
            .or_else(|| payload.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("");
        return Err(if detail.is_empty() {
            format!("Epic token {}", status.as_u16())
        } else {
            format!("Epic token {}: {detail}", status.as_u16())
        });
    }

    Ok(normalize_token_lifetimes(payload))
}

async fn ensure_epic_access_token(
    client: &Client,
    paths: &AppPaths,
    force_refresh: bool,
) -> Result<Value, String> {
    let existing = load_saved_epic_token(paths).ok_or_else(|| "epic-token-missing".to_string())?;
    let access_token = existing
        .get("access_token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let expires_at = existing.get("expires_at").and_then(Value::as_u64).unwrap_or(0);

    if !force_refresh && !access_token.is_empty() && expires_at > now_ms() {
        return Ok(existing);
    }

    let refresh_token = existing
        .get("refresh_token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if refresh_token.is_empty() {
        return Err("epic-refresh-token-missing".to_string());
    }

    let cfg = get_epic_auth_config();
    let mut refreshed = request_epic_token(
        client,
        &cfg,
        vec![
            ("grant_type", "refresh_token".to_string()),
            ("refresh_token", refresh_token),
        ],
    )
    .await?;

    if let Some(obj) = refreshed.as_object_mut() {
        if obj
            .get("account_id")
            .and_then(Value::as_str)
            .is_none_or(|s| s.trim().is_empty())
        {
            if let Some(prev_id) = existing.get("account_id").cloned() {
                obj.insert("account_id".to_string(), prev_id);
            }
        }
        if obj
            .get("displayName")
            .and_then(Value::as_str)
            .is_none_or(|s| s.trim().is_empty())
        {
            if let Some(prev_name) = existing.get("displayName").cloned() {
                obj.insert("displayName".to_string(), prev_name);
            }
        }
    }

    save_epic_token(paths, refreshed)
}

async fn wait_for_epic_auth_code(app: &AppHandle, cfg: &EpicAuthConfig) -> Result<String, String> {
    let login_url = build_epic_login_url(cfg)?;
    let parsed_login = Url::parse(&login_url).map_err(|e| e.to_string())?;

    let (tx, rx) = oneshot::channel::<Result<String, String>>();
    let tx_slot = Arc::new(Mutex::new(Some(tx)));

    let seq = EPIC_AUTH_WINDOW_SEQ.fetch_add(1, Ordering::Relaxed);
    let label = format!("{EPIC_AUTH_WINDOW_PREFIX}{seq}");

    let app_handle = app.clone();
    let cfg_nav = cfg.clone();
    let cfg_load = cfg.clone();
    let tx_nav = Arc::clone(&tx_slot);
    let tx_load = Arc::clone(&tx_slot);
    let tx_close = Arc::clone(&tx_slot);
    let tx_build = Arc::clone(&tx_slot);
    let window_ready = Arc::new(AtomicBool::new(false));
    let window_ready_worker = Arc::clone(&window_ready);

    // Build secondary WebView2 window on a worker thread so tao's main loop never deadlocks.
    std::thread::spawn(move || {
        for (existing_label, existing_win) in app_handle.webview_windows() {
            if existing_label.starts_with(EPIC_AUTH_WINDOW_PREFIX) {
                let _ = existing_win.destroy();
            }
        }

        let builder = WebviewWindowBuilder::new(&app_handle, &label, WebviewUrl::External(parsed_login))
            .title("Connect Epic - Achievements")
            .inner_size(980.0, 720.0)
            .center()
            .incognito(true)
            .skip_taskbar(false)
            .minimizable(true)
            .maximizable(true)
            .resizable(true)
            .user_agent(EPIC_LAUNCHER_USER_AGENT)
            .initialization_script(EPIC_AUTH_BRIDGE_JS)
            .on_new_window(move |url, _features| {
                if url.scheme() == "https" {
                    tauri::webview::NewWindowResponse::Allow
                } else {
                    tauri::webview::NewWindowResponse::Deny
                }
            })
            .on_navigation(move |url| {
                if let Some(res) = extract_auth_result_from_url(url, &cfg_nav) {
                    if let Some(sender) = tx_nav.lock().ok().and_then(|mut g| g.take()) {
                        let _ = sender.send(res);
                    }
                    return false;
                }
                matches!(url.scheme(), "https" | "about")
            })
            .on_page_load(move |_win, payload| {
                if let Some(res) = extract_auth_result_from_url(payload.url(), &cfg_load) {
                    if let Some(sender) = tx_load.lock().ok().and_then(|mut g| g.take()) {
                        let _ = sender.send(res);
                    }
                }
            });

        match builder.build() {
            Ok(win) => {
                window_ready_worker.store(true, Ordering::SeqCst);
                let _ = win.set_focus();
                win.on_window_event(move |event| {
                    if matches!(event, WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed) {
                        if let Some(sender) = tx_close.lock().ok().and_then(|mut g| g.take()) {
                            let _ = sender.send(Err("epic-auth-cancelled".to_string()));
                        }
                    }
                });
            }
            Err(err) => {
                if let Some(sender) = tx_build.lock().ok().and_then(|mut g| g.take()) {
                    let _ = sender.send(Err(format!("Failed to open Connect Epic window: {err}")));
                }
            }
        }
    });

    let label_watch = format!("{EPIC_AUTH_WINDOW_PREFIX}{seq}");
    let mut rx = rx;
    let auth_result = loop {
        match rx.try_recv() {
            Ok(res) => break res,
            Err(tokio::sync::oneshot::error::TryRecvError::Closed) => {
                break Err("epic-auth-cancelled".to_string());
            }
            Err(tokio::sync::oneshot::error::TryRecvError::Empty) => {
                if window_ready.load(Ordering::SeqCst)
                    && app.get_webview_window(&label_watch).is_none()
                {
                    break Err("epic-auth-cancelled".to_string());
                }
                tokio::time::sleep(Duration::from_millis(120)).await;
            }
        }
    };

    for (existing_label, existing_win) in app.webview_windows() {
        if existing_label.starts_with(EPIC_AUTH_WINDOW_PREFIX) {
            let _ = existing_win.destroy();
        }
    }

    auth_result
}

#[tauri::command]
pub fn epic_official_status(state: State<'_, AppState>) -> Value {
    build_status_payload(&state.paths)
}

#[tauri::command]
pub async fn epic_official_connect(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    if EPIC_CONNECT_INFLIGHT
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        for (existing_label, existing_win) in app.webview_windows() {
            if existing_label.starts_with(EPIC_AUTH_WINDOW_PREFIX) {
                let _ = existing_win.unminimize();
                let _ = existing_win.show();
                let _ = existing_win.set_focus();
            }
        }
        return Ok(json!({
            "success": false,
            "pending": true,
            "error": "Epic login window is already open."
        }));
    }

    let cfg = get_epic_auth_config();
    let result = async {
        let code = wait_for_epic_auth_code(&app, &cfg).await?;
        let client = build_http_client(15)?;
        let token = request_epic_token(
            &client,
            &cfg,
            vec![("grant_type", "authorization_code".to_string()), ("code", code)],
        )
        .await?;
        let saved = save_epic_token(&state.paths, token)?;
        let account_id = normalize_epic_account_id(saved.get("account_id").and_then(Value::as_str));
        if !account_id.is_empty() {
            update_epic_account_pref(&state, &account_id);
        }
        Ok::<Value, String>(build_status_payload(&state.paths))
    }
    .await;

    EPIC_CONNECT_INFLIGHT.store(false, Ordering::SeqCst);

    match result {
        Ok(payload) => Ok(payload),
        Err(err) => Ok(json!({
            "success": false,
            "error": err,
        })),
    }
}

#[tauri::command]
pub fn epic_official_disconnect(app: AppHandle, state: State<'_, AppState>) -> Value {
    for (existing_label, existing_win) in app.webview_windows() {
        if existing_label.starts_with(EPIC_AUTH_WINDOW_PREFIX) {
            let _ = existing_win.destroy();
        }
    }
    if state.paths.epic_tokens_write_path.is_file() {
        let _ = fs::remove_file(&state.paths.epic_tokens_write_path);
    }
    if state.paths.epic_tokens_read_path != state.paths.epic_tokens_write_path
        && state.paths.epic_tokens_read_path.is_file()
    {
        let _ = atomic_write_bytes(&disconnected_marker_path(&state.paths), b"1");
    }
    update_epic_account_pref(&state, "");
    json!({
        "success": true,
        "connected": false,
    })
}

fn first_non_empty_str<'a>(candidates: &[Option<&'a str>]) -> String {
    for item in candidates {
        if let Some(s) = item {
            let t = s.trim();
            if !t.is_empty() {
                return t.to_string();
            }
        }
    }
    String::new()
}

fn json_str<'a>(val: &'a Value, keys: &[&str]) -> Option<&'a str> {
    for k in keys {
        if let Some(s) = val.get(*k).and_then(Value::as_str) {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return Some(trimmed);
            }
        }
    }
    None
}

fn sanitize_file_segment(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_underscore = false;
    for ch in input.trim().chars() {
        let is_bad = ch.is_control()
            || ch.is_whitespace()
            || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*');
        if is_bad {
            if !prev_underscore && !out.is_empty() {
                out.push('_');
                prev_underscore = true;
            }
        } else {
            out.push(ch);
            prev_underscore = ch == '_';
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    if trimmed.is_empty() {
        "epic_asset".to_string()
    } else {
        trimmed
    }
}

fn sanitize_config_file_name(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_space = false;
    for ch in input.trim().chars() {
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            continue;
        }
        if ch.is_whitespace() {
            if !prev_space && !out.is_empty() {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    let trimmed = out.trim().to_string();
    if trimmed.is_empty() {
        "Epic Official Game".to_string()
    } else {
        trimmed
    }
}

fn normalize_epic_store_slug(value: &str) -> String {
    let mut text = value.trim().to_string();
    if text.is_empty() {
        return String::new();
    }
    let lower = text.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        if let Ok(parsed) = Url::parse(&text) {
            text = parsed.path().to_string();
        }
    }
    let trimmed_path = text.trim_matches('/');
    let mut parts: Vec<&str> = trimmed_path.split('/').collect();
    if parts.len() >= 2 && (parts[0].eq_ignore_ascii_case("p") || parts[0].eq_ignore_ascii_case("product")) {
        parts.remove(0);
    } else if parts.len() >= 3
        && (parts[1].eq_ignore_ascii_case("p") || parts[1].eq_ignore_ascii_case("product"))
    {
        parts.drain(0..2);
    }
    let candidate = parts.first().copied().unwrap_or("").trim();
    if candidate.is_empty() || candidate.chars().any(char::is_whitespace) {
        String::new()
    } else {
        candidate.to_string()
    }
}

fn normalize_rows(value: &Value) -> Vec<Value> {
    if let Some(arr) = value.as_array() {
        return arr.clone();
    }
    if let Some(obj) = value.as_object() {
        for key in ["records", "Records", "items", "Items", "elements", "Elements"] {
            if let Some(arr) = obj.get(key).and_then(Value::as_array) {
                return arr.clone();
            }
        }
        return obj.values().cloned().collect();
    }
    Vec::new()
}

fn normalize_epic_entitlement(ent: &Value) -> EpicAsset {
    EpicAsset {
        namespace: first_non_empty_str(&[json_str(ent, &["namespace", "Namespace", "sandboxId", "SandboxId", "sandbox_id"])]),
        app_name: first_non_empty_str(&[json_str(ent, &["appName", "AppName", "app_name", "appId", "AppId", "artifactId", "ArtifactId"])]),
        catalog_item_id: first_non_empty_str(&[json_str(ent, &["catalogItemId", "CatalogItemId", "catalog_item_id"])]),
        product_id: first_non_empty_str(&[json_str(ent, &["productId", "ProductId", "product_id"])]),
        title: first_non_empty_str(&[json_str(ent, &["title", "Title", "displayName", "DisplayName", "entitlementName", "appName", "namespace"])]),
        store_slug: normalize_epic_store_slug(&first_non_empty_str(&[json_str(ent, &["epic_store_slug", "epicStoreSlug", "storeSlug", "slug", "productSlug", "urlSlug", "url"])])),
        status: first_non_empty_str(&[json_str(ent, &["status", "Status"])]),
        active: ent.get("active").and_then(Value::as_bool).unwrap_or(true),
    }
}

fn normalize_epic_library_asset(asset: &Value) -> EpicAsset {
    let meta = asset
        .get("metadata")
        .or_else(|| asset.get("Metadata"))
        .unwrap_or(&Value::Null);
    EpicAsset {
        namespace: first_non_empty_str(&[json_str(asset, &["namespace", "Namespace", "sandboxId", "SandboxId", "sandbox_id"])]),
        app_name: first_non_empty_str(&[
            json_str(asset, &["appName", "AppName", "app_name", "appId", "AppId"]),
            json_str(meta, &["appId", "AppId"]),
        ]),
        catalog_item_id: first_non_empty_str(&[
            json_str(asset, &["catalogItemId", "CatalogItemId", "catalog_item_id", "catalogItemID"]),
            json_str(meta, &["catalogItemId", "catalogItemID"]),
        ]),
        product_id: first_non_empty_str(&[
            json_str(asset, &["productId", "ProductId", "product_id"]),
            json_str(meta, &["productId", "ProductId", "product_id"]),
        ]),
        title: first_non_empty_str(&[
            json_str(asset, &["title", "Title", "displayName", "DisplayName"]),
            json_str(meta, &["title", "displayName", "name"]),
            json_str(asset, &["appName", "namespace"]),
        ]),
        store_slug: normalize_epic_store_slug(&first_non_empty_str(&[
            json_str(asset, &["epic_store_slug", "epicStoreSlug", "storeSlug", "slug", "productSlug", "urlSlug", "url"]),
            json_str(meta, &["epic_store_slug", "epicStoreSlug", "storeSlug", "slug", "productSlug", "urlSlug", "url"]),
        ])),
        status: String::new(),
        active: true,
    }
}

fn normalize_epic_owned_game(game: &Value) -> EpicAsset {
    let app_name = first_non_empty_str(&[json_str(game, &["gameId", "GameId", "appName", "AppName", "app_name", "appId", "AppId", "productId", "ProductId"])]);
    let namespace = first_non_empty_str(&[json_str(game, &["namespace", "Namespace", "sandboxId", "SandboxId", "sandbox_id"])]);
    EpicAsset {
        namespace: namespace.clone(),
        app_name: app_name.clone(),
        catalog_item_id: first_non_empty_str(&[json_str(game, &["catalogItemId", "CatalogItemId", "catalog_item_id", "catalogItemID"])]),
        product_id: first_non_empty_str(&[json_str(game, &["productId", "ProductId", "product_id"])]),
        title: first_non_empty_str(&[
            json_str(game, &["title", "Title", "displayName", "DisplayName"]),
            Some(app_name.as_str()),
            Some(namespace.as_str()),
        ]),
        store_slug: normalize_epic_store_slug(&first_non_empty_str(&[json_str(game, &["epic_store_slug", "epicStoreSlug", "storeSlug", "slug", "productSlug", "urlSlug", "url"])])),
        status: String::new(),
        active: true,
    }
}

fn merge_epic_import_assets(entries: Vec<EpicAsset>) -> Vec<EpicAsset> {
    let mut order: Vec<String> = Vec::new();
    let mut merged: HashMap<String, EpicAsset> = HashMap::new();

    for entry in entries {
        let ns = entry.namespace.trim().to_ascii_lowercase();
        let cat = entry.catalog_item_id.trim().to_ascii_lowercase();
        let app = entry.app_name.trim().to_ascii_lowercase();
        let prod = entry.product_id.trim().to_ascii_lowercase();

        let key = if !cat.is_empty() {
            format!("{ns}|catalog|{cat}")
        } else if !app.is_empty() {
            format!("{ns}|app|{app}")
        } else if !prod.is_empty() {
            format!("{ns}|product|{prod}")
        } else if !ns.is_empty() {
            format!("{ns}|namespace")
        } else {
            continue;
        };

        if let Some(existing) = merged.get_mut(&key) {
            if existing.namespace.is_empty() {
                existing.namespace = entry.namespace;
            }
            if existing.app_name.is_empty() {
                existing.app_name = entry.app_name;
            }
            if existing.catalog_item_id.is_empty() {
                existing.catalog_item_id = entry.catalog_item_id;
            }
            if existing.product_id.is_empty() {
                existing.product_id = entry.product_id;
            }
            if existing.title.is_empty() {
                existing.title = entry.title;
            }
            if existing.store_slug.is_empty() {
                existing.store_slug = entry.store_slug;
            }
            if existing.status.is_empty() && !entry.status.trim().is_empty() {
                existing.status = entry.status;
            }
            if !existing.active && entry.active {
                existing.active = true;
            }
        } else {
            order.push(key.clone());
            merged.insert(key, entry);
        }
    }

    order.into_iter().filter_map(|k| merged.remove(&k)).collect()
}

fn epic_auth_header_value(token: &Value) -> String {
    let access_token = token
        .get("access_token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let token_type = token
        .get("token_type")
        .and_then(Value::as_str)
        .unwrap_or("bearer")
        .trim();
    if access_token.is_empty() {
        String::new()
    } else {
        format!("{token_type} {access_token}")
    }
}

async fn fetch_epic_entitlements_legacy(
    client: &Client,
    account_id: &str,
    auth_header: &str,
) -> Result<Vec<Value>, String> {
    let mut all = Vec::new();
    let mut start: u64 = 0;
    let count: u64 = 1000;

    for _page in 0..100 {
        let url = format!(
            "https://entitlement-public-service-prod08.ol.epicgames.com/entitlement/api/account/{account_id}/entitlements"
        );
        let mut req = client
            .get(&url)
            .header("User-Agent", "EpicGamesLauncher")
            .header("Accept", "application/json")
            .query(&[("start", start), ("count", count)]);
        if !auth_header.is_empty() {
            req = req.header("Authorization", auth_header);
        }
        let res = req.send().await.map_err(|e| e.to_string())?;
        let status = res.status();
        if !status.is_success() {
            return Err(format!("Epic legacy entitlements {}", status.as_u16()));
        }
        let payload: Value = res.json().await.unwrap_or_else(|_| json!([]));
        let page_items = normalize_rows(&payload);
        let returned_len = page_items.len() as u64;
        all.extend(page_items);
        if returned_len < count {
            break;
        }
        start += returned_len;
    }
    Ok(all)
}

async fn fetch_epic_entitlements(
    client: &Client,
    account_id: &str,
    auth_header: &str,
) -> Result<Vec<Value>, String> {
    let mut all = Vec::new();
    let mut start: u64 = 0;
    let count: u64 = 1000;

    for _page in 0..100 {
        let url = format!("{EPIC_ECOM_ENTITLEMENTS_BASE}/{account_id}/entitlements");
        let mut req = client
            .get(&url)
            .header("User-Agent", "EpicGamesLauncher")
            .header("Accept", "application/json")
            .query(&[("start", start), ("count", count)]);
        if !auth_header.is_empty() {
            req = req.header("Authorization", auth_header);
        }
        let res = req.send().await.map_err(|e| e.to_string())?;
        let status = res.status();
        if !status.is_success() {
            if start == 0 {
                if let Ok(legacy) = fetch_epic_entitlements_legacy(client, account_id, auth_header).await {
                    return Ok(legacy);
                }
            }
            return Err(format!("Epic entitlements {}", status.as_u16()));
        }
        let payload: Value = res.json().await.unwrap_or_else(|_| json!({}));
        let page_items = if let Some(arr) = payload
            .get("entitlements")
            .or_else(|| payload.get("records"))
            .or_else(|| payload.get("items"))
            .or_else(|| payload.get("elements"))
            .and_then(Value::as_array)
        {
            arr.clone()
        } else {
            normalize_rows(&payload)
        };
        let returned_len = page_items.len() as u64;
        all.extend(page_items);

        let next_start = payload
            .get("paging")
            .and_then(|p| p.get("next").and_then(Value::as_u64))
            .or_else(|| {
                let p = payload.get("paging")?;
                let p_start = p.get("start").and_then(Value::as_u64)?;
                let p_count = p.get("count").and_then(Value::as_u64)?;
                let p_total = p.get("total").and_then(Value::as_u64)?;
                (p_start + p_count < p_total).then_some(p_start + p_count)
            })
            .or_else(|| payload.get("next").and_then(Value::as_u64))
            .or_else(|| (returned_len == count).then_some(start + returned_len));

        match next_start {
            Some(ns) if ns > start => start = ns,
            _ => break,
        }
    }
    Ok(all)
}

async fn fetch_epic_library_assets(
    client: &Client,
    auth_header: &str,
) -> Result<Vec<Value>, String> {
    let mut all = Vec::new();
    let mut cursor = String::new();

    for _page in 0..100 {
        let mut params = vec![
            ("includeMetadata", "true".to_string()),
            ("limit", "1000".to_string()),
        ];
        if !cursor.is_empty() {
            params.push(("cursor", cursor.clone()));
        }
        let mut req = client.get(EPIC_LIBRARY_ASSETS_URL).query(&params);
        if !auth_header.is_empty() {
            req = req.header("Authorization", auth_header);
        }
        let res = req.send().await.map_err(|e| e.to_string())?;
        let status = res.status();
        if !status.is_success() {
            return Err(format!("Epic library assets {}", status.as_u16()));
        }
        let payload: Value = res.json().await.unwrap_or_else(|_| json!({}));
        let page_items = normalize_rows(&payload);
        all.extend(page_items);

        let next_cursor = payload
            .get("responseMetadata")
            .and_then(|m| m.get("nextCursor"))
            .or_else(|| payload.get("nextCursor"))
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        if next_cursor.is_empty() || next_cursor == cursor {
            break;
        }
        cursor = next_cursor;
    }

    Ok(all)
}

async fn fetch_epic_owned_games(
    client: &Client,
    account_id: &str,
    auth_header: &str,
) -> Result<Vec<Value>, String> {
    let url = format!("https://www.epicgames.com/account/v2/accounts/{account_id}/ownedGames");
    let mut req = client.get(&url);
    if !auth_header.is_empty() {
        req = req.header("Authorization", auth_header);
    }
    let res = req.send().await.map_err(|e| e.to_string())?;
    let status = res.status();
    if !status.is_success() {
        return Err(format!("Epic owned games {}", status.as_u16()));
    }
    let payload: Value = res.json().await.unwrap_or_else(|_| json!({}));
    Ok(payload
        .get("ownedGames")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_else(|| normalize_rows(&payload)))
}

async fn fetch_epic_catalog_item(
    client: &Client,
    namespace: &str,
    catalog_item_id: &str,
    auth_header: &str,
) -> Option<Value> {
    if namespace.is_empty() || catalog_item_id.is_empty() {
        return None;
    }
    let url = format!("{EPIC_CATALOG_BASE_URL}/{namespace}/bulk/items");
    let mut req = client.get(&url).query(&[
        ("id", catalog_item_id),
        ("country", "US"),
        ("locale", "en-US"),
        ("includeMainGameDetails", "true"),
    ]);
    if !auth_header.is_empty() {
        req = req.header("Authorization", auth_header);
    }
    let res = req.send().await.ok()?;
    if !res.status().is_success() {
        return None;
    }
    let raw: Value = res.json().await.ok()?;
    let items = raw
        .get("elements")
        .or_else(|| raw.get("items"))
        .or_else(|| raw.get("data"))
        .unwrap_or(&raw);
    if let Some(arr) = items.as_array() {
        arr.iter()
            .find(|entry| {
                json_str(entry, &["id", "catalogItemId"]).is_some_and(|id| id == catalog_item_id)
            })
            .or_else(|| arr.first())
            .cloned()
    } else if let Some(obj) = items.as_object() {
        obj.get(catalog_item_id).cloned().or_else(|| Some(items.clone()))
    } else {
        None
    }
}

fn extract_catalog_categories(item: &Value) -> Vec<String> {
    item.get("categories")
        .or_else(|| item.get("Categories"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|c| {
                    c.get("path")
                        .or_else(|| c.get("Path"))
                        .and_then(Value::as_str)
                        .or_else(|| c.as_str())
                        .map(|s| s.trim().to_ascii_lowercase())
                        .filter(|s| !s.is_empty())
                })
                .collect()
        })
        .unwrap_or_default()
}

fn catalog_item_looks_playable(item: Option<&Value>) -> bool {
    let Some(item) = item.filter(|v| v.is_object()) else {
        return true;
    };
    let categories = extract_catalog_categories(item);
    if !categories.is_empty() && !categories.iter().any(|c| c == "applications") {
        return false;
    }
    if categories
        .iter()
        .any(|c| matches!(c.as_str(), "digitalextras" | "plugins" | "plugins/engine"))
    {
        return false;
    }
    let main_game = item.get("mainGameItem").or_else(|| item.get("MainGameItem"));
    if main_game.is_some_and(|v| !v.is_null())
        && !categories.iter().any(|c| c == "addons/launchable")
    {
        return false;
    }
    true
}

fn extract_store_slug_from_catalog(item: Option<&Value>) -> String {
    let Some(item) = item.filter(|v| v.is_object()) else {
        return String::new();
    };
    let direct = first_non_empty_str(&[json_str(
        item,
        &["productSlug", "ProductSlug", "urlSlug", "UrlSlug", "slug", "Slug", "url", "Url"],
    )]);
    let normalized = normalize_epic_store_slug(&direct);
    if !normalized.is_empty() {
        return normalized;
    }
    if let Some(attrs) = item.get("customAttributes") {
        let wanted = ["com.epicgames.app.productslug", "com.epicgames.app.slug", "productslug", "urlslug"];
        if let Some(arr) = attrs.as_array() {
            for entry in arr {
                let k = json_str(entry, &["key", "name"]).unwrap_or("").to_ascii_lowercase();
                if wanted.contains(&k.as_str()) {
                    let v = first_non_empty_str(&[json_str(entry, &["value", "Value"])]);
                    let s = normalize_epic_store_slug(&v);
                    if !s.is_empty() {
                        return s;
                    }
                }
            }
        } else if let Some(obj) = attrs.as_object() {
            for (k, v) in obj {
                if wanted.contains(&k.trim().to_ascii_lowercase().as_str()) {
                    let raw = v
                        .get("value")
                        .or_else(|| v.get("Value"))
                        .and_then(Value::as_str)
                        .or_else(|| v.as_str())
                        .unwrap_or("");
                    let s = normalize_epic_store_slug(raw);
                    if !s.is_empty() {
                        return s;
                    }
                }
            }
        }
    }
    String::new()
}

async fn epic_graphql(
    client: &Client,
    query: &str,
    variables: Value,
    auth_header: Option<&str>,
) -> Result<Value, String> {
    let mut req = client
        .post(EPIC_GRAPHQL_URL)
        .header("Accept", "application/json")
        .header("User-Agent", "EpicGamesLauncher")
        .json(&json!({ "query": query, "variables": variables }));
    if let Some(hdr) = auth_header.filter(|s| !s.is_empty()) {
        req = req.header("Authorization", hdr);
    }
    let res = req.send().await.map_err(|e| format!("Epic GraphQL request failed: {e}"))?;
    let status = res.status();
    let payload: Value = res.json().await.unwrap_or_else(|_| json!({}));
    if !status.is_success() {
        return Err(format!("Epic GraphQL {}", status.as_u16()));
    }
    if let Some(errors) = payload.get("errors").and_then(Value::as_array) {
        if !errors.is_empty() {
            let msg = errors
                .iter()
                .filter_map(|e| e.get("message").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("; ");
            return Err(if msg.is_empty() {
                "Epic GraphQL error".to_string()
            } else {
                msg
            });
        }
    }
    Ok(payload)
}

async fn fetch_epic_public_product_achievements(
    client: &Client,
    product_id: &str,
) -> Result<(String, Vec<Value>), String> {
    let url = format!("{EPIC_PUBLIC_ACHIEVEMENTS_BASE}/product/{product_id}/locale/en?includeAchievements=true");
    let res = client
        .get(&url)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = res.status();
    if !status.is_success() {
        return Err(format!("Epic public achievements {}", status.as_u16()));
    }
    let payload: Value = res.json().await.unwrap_or_else(|_| json!({}));
    let rows = payload
        .get("achievements")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut actual_product_id = product_id.to_string();
    for entry in &rows {
        let ach = entry.get("achievement").unwrap_or(entry);
        if let Some(cand) = json_str(ach, &["productId", "product_id"]) {
            actual_product_id = cand.to_string();
            break;
        }
    }
    if actual_product_id == product_id {
        if let Some(pid) = payload.get("productId").and_then(Value::as_str) {
            let trimmed = pid.trim();
            if !trimmed.is_empty() {
                actual_product_id = trimmed.to_string();
            }
        }
    }
    Ok((actual_product_id, rows))
}

async fn fetch_epic_schema_by_sandbox(
    client: &Client,
    sandbox_id: &str,
) -> Result<(String, String, Vec<Value>), String> {
    const QUERY: &str = r#"
      query Achievement($SandboxId: String!, $Locale: String!) {
        Achievement {
          productAchievementsRecordBySandbox(sandboxId: $SandboxId, locale: $Locale) {
            productId
            sandboxId
            totalAchievements
            totalProductXP
            achievements {
              achievement {
                name
                unlockedDisplayName
                unlockedDescription
                unlockedIconLink
                lockedIconLink
                XP
                hidden
                rarity { percent }
              }
            }
          }
        }
      }
    "#;
    let payload = epic_graphql(
        client,
        QUERY,
        json!({ "SandboxId": sandbox_id, "Locale": "en-US" }),
        None,
    )
    .await?;
    let record = payload
        .get("data")
        .and_then(|d| d.get("Achievement"))
        .and_then(|a| a.get("productAchievementsRecordBySandbox"))
        .or_else(|| {
            payload
                .get("Achievement")
                .and_then(|a| a.get("productAchievementsRecordBySandbox"))
        })
        .filter(|v| !v.is_null())
        .ok_or_else(|| "epic-achievements-schema-missing".to_string())?;
    let pid = json_str(record, &["productId"]).unwrap_or("").to_string();
    let sbx = json_str(record, &["sandboxId"]).unwrap_or(sandbox_id).to_string();
    let rows = record
        .get("achievements")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    Ok((pid, sbx, rows))
}

struct EpicFetchedSchema {
    product_id: String,
    achievements: Vec<Value>,
}

async fn fetch_best_epic_schema(
    client: &Client,
    product_id: &str,
    sandbox_id: &str,
    fallback_id: &str,
) -> Result<EpicFetchedSchema, String> {
    let mut candidates = Vec::new();
    for id in [sandbox_id, product_id, fallback_id] {
        let t = id.trim();
        if !t.is_empty() && !candidates.iter().any(|c| c == t) {
            candidates.push(t.to_string());
        }
    }

    let mut last_err = String::from("epic-achievements-schema-empty");
    for pub_id in candidates {
        match fetch_epic_public_product_achievements(client, &pub_id).await {
            Ok((resolved_pid, rows)) if !rows.is_empty() => {
                let effective_pid = if !resolved_pid.is_empty() {
                    resolved_pid
                } else if !product_id.trim().is_empty() {
                    product_id.trim().to_string()
                } else {
                    pub_id
                };
                return Ok(EpicFetchedSchema {
                    product_id: effective_pid,
                    achievements: rows,
                });
            }
            Ok(_) => {}
            Err(err) => last_err = err,
        }
    }

    if !sandbox_id.trim().is_empty() {
        match fetch_epic_schema_by_sandbox(client, sandbox_id.trim()).await {
            Ok((pid, _sbx, rows)) if !rows.is_empty() => {
                let effective_pid = if !pid.is_empty() {
                    pid
                } else if !product_id.trim().is_empty() {
                    product_id.trim().to_string()
                } else {
                    fallback_id.trim().to_string()
                };
                return Ok(EpicFetchedSchema {
                    product_id: effective_pid,
                    achievements: rows,
                });
            }
            Ok(_) => {}
            Err(err) => last_err = err,
        }
    }

    Err(last_err)
}

fn is_no_achievements_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    if lower.contains("429")
        || lower.contains("500")
        || lower.contains("502")
        || lower.contains("503")
        || lower.contains("504")
        || lower.contains("timeout")
    {
        return false;
    }
    lower.contains("empty")
        || lower.contains("missing")
        || lower.contains("404")
        || lower.contains("not found")
        || lower.contains("schema")
}

fn ext_from_image_url(raw_url: &str, default_ext: &str) -> String {
    if let Ok(parsed) = Url::parse(raw_url) {
        if let Some(ext) = Path::new(parsed.path()).extension().and_then(|e| e.to_str()) {
            let low = ext.trim().to_ascii_lowercase();
            if matches!(low.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "avif" | "bmp") {
                return format!(".{low}");
            }
        }
    }
    default_ext.to_string()
}

async fn download_binary_cached(client: &Client, url: &str, dest: &Path) -> bool {
    if url.trim().is_empty() {
        return false;
    }
    if dest.is_file() && fs::metadata(dest).is_ok_and(|m| m.len() > 0) {
        return true;
    }
    let Ok(parsed) = Url::parse(url.trim()) else {
        return false;
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return false;
    }
    let Ok(res) = client.get(parsed).send().await else {
        return false;
    };
    const MAX_ASSET_BYTES: usize = 25 * 1024 * 1024;
    if !res.status().is_success() {
        return false;
    }
    if res.content_length().is_some_and(|len| len > MAX_ASSET_BYTES as u64) {
        return false;
    }
    let Ok(bytes) = res.bytes().await else {
        return false;
    };
    if bytes.is_empty() || bytes.len() > MAX_ASSET_BYTES {
        return false;
    }
    atomic_write_bytes(dest, &bytes).is_ok()
}

fn icon_file_name_for_url(raw_url: &str, fallback_name: &str) -> Option<(Url, String)> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = Url::parse(trimmed).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    let mut hasher = Sha1::new();
    hasher.update(trimmed.as_bytes());
    let digest = hasher.finalize();
    let hash_hex: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();

    let url_stem = Path::new(parsed.path())
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let base = sanitize_file_segment(if url_stem.is_empty() {
        fallback_name
    } else {
        url_stem
    });
    let ext = ext_from_image_url(trimmed, ".png");
    Some((parsed, format!("{base}_{hash_hex}{ext}")))
}

async fn write_epic_official_schema(
    client: &Client,
    safe_appid: &str,
    dest_dir: &Path,
    schema: &EpicFetchedSchema,
) -> Result<(usize, bool), String> {
    let img_dir = dest_dir.join("img");
    fs::create_dir_all(&img_dir).map_err(|e| e.to_string())?;
    let achievements_path = dest_dir.join("achievements.json");
    let sidecar_path = dest_dir.join("achievementpercentages.json");

    struct ParsedAchRow {
        api_name: String,
        display_name: String,
        description: String,
        hidden: bool,
        icon_url: String,
        icon_gray_url: String,
        rarity_pct: Option<f64>,
    }

    let mut items = Vec::new();
    let mut unique_downloads: HashMap<String, String> = HashMap::new();

    for entry in &schema.achievements {
        let ach = entry.get("achievement").unwrap_or(entry);
        let api_name = first_non_empty_str(&[json_str(
            ach,
            &["name", "id", "apiName", "achievementName"],
        )]);
        if api_name.is_empty() {
            continue;
        }
        let display_name = first_non_empty_str(&[json_str(
            ach,
            &["unlockedDisplayName", "lockedDisplayName", "displayName"],
        )]);
        let description = first_non_empty_str(&[json_str(
            ach,
            &["unlockedDescription", "lockedDescription", "description"],
        )]);
        let hidden = ach.get("hidden").and_then(Value::as_bool).unwrap_or(false);
        let icon_url = first_non_empty_str(&[json_str(
            ach,
            &["unlockedIconLink", "unlockedIcon", "unlockedIconUrl"],
        )]);
        let icon_gray_url = first_non_empty_str(&[json_str(
            ach,
            &["lockedIconLink", "lockedIcon", "lockedIconUrl"],
        )]);
        let rarity_pct = ach
            .get("rarity")
            .and_then(|r| r.get("percent"))
            .or_else(|| entry.get("rarity").and_then(|r| r.get("percent")))
            .and_then(Value::as_f64)
            .filter(|n| n.is_finite() && *n >= 0.0);

        if let Some((_, fname)) = icon_file_name_for_url(&icon_url, &api_name) {
            unique_downloads.entry(icon_url.clone()).or_insert(fname);
        }
        if let Some((_, fname)) = icon_file_name_for_url(&icon_gray_url, &format!("{api_name}_gray")) {
            unique_downloads.entry(icon_gray_url.clone()).or_insert(fname);
        }

        items.push(ParsedAchRow {
            api_name,
            display_name,
            description,
            hidden,
            icon_url,
            icon_gray_url,
            rarity_pct,
        });
    }

    if items.is_empty() {
        return Err("epic-achievements-schema-empty".to_string());
    }

    // Download unique achievement icons in bounded parallel batches (16x faster than sequential).
    let icon_sem = Arc::new(Semaphore::new(16));
    let mut icon_tasks = Vec::with_capacity(unique_downloads.len());
    for (url, file_name) in unique_downloads {
        let target = img_dir.join(&file_name);
        let rel = format!("img/{file_name}");
        if target.is_file() && fs::metadata(&target).is_ok_and(|m| m.len() > 0) {
            icon_tasks.push(tokio::spawn(async move { (url, Some(rel)) }));
            continue;
        }
        let sem = Arc::clone(&icon_sem);
        let client = client.clone();
        icon_tasks.push(tokio::spawn(async move {
            let Ok(_permit) = sem.acquire().await else {
                return (url, None);
            };
            if download_binary_cached(&client, &url, &target).await {
                (url, Some(rel))
            } else {
                (url, None)
            }
        }));
    }

    let mut url_to_rel: HashMap<String, String> = HashMap::new();
    for t in icon_tasks {
        if let Ok((url, Some(rel))) = t.await {
            url_to_rel.insert(url, rel);
        }
    }

    let mut parsed_rows = Vec::with_capacity(items.len());
    let mut rarity_rows = Vec::new();
    for item in items {
        let icon_rel = url_to_rel.get(&item.icon_url).cloned().unwrap_or_default();
        let icon_gray_rel = url_to_rel
            .get(&item.icon_gray_url)
            .cloned()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| icon_rel.clone());

        parsed_rows.push(json!({
            "hidden": if item.hidden { 1 } else { 0 },
            "displayName": {
                "english": if item.display_name.is_empty() { item.api_name.clone() } else { item.display_name },
            },
            "description": {
                "english": item.description,
            },
            "icon": icon_rel,
            "icon_gray": icon_gray_rel,
            "iconUrl": item.icon_url,
            "iconGrayUrl": item.icon_gray_url,
            "name": item.api_name,
        }));

        if let Some(pct) = item.rarity_pct {
            let rounded = (pct * 10000.0).round() / 10000.0;
            rarity_rows.push(json!({
                "name": item.api_name,
                "percent": rounded,
            }));
        }
    }

    let prev_ach = read_json_safe(&achievements_path);
    let next_ach = Value::Array(parsed_rows.clone());
    let ach_changed = prev_ach.as_ref() != Some(&next_ach);
    if ach_changed {
        atomic_write_json(&achievements_path, &next_ach).map_err(|e| e.to_string())?;
    }

    let effective_pid = if !schema.product_id.is_empty() {
        schema.product_id.as_str()
    } else {
        safe_appid
    };
    let mut sidecar_changed = false;
    if !rarity_rows.is_empty() {
        let sidecar_val = json!({
            "appid": effective_pid,
            "source": "epic-public",
            "achievementpercentages": {
                "achievements": rarity_rows,
            },
            "achievements": rarity_rows,
        });
        let prev_sidecar = read_json_safe(&sidecar_path);
        if prev_sidecar.as_ref() != Some(&sidecar_val) {
            atomic_write_json(&sidecar_path, &sidecar_val).map_err(|e| e.to_string())?;
            sidecar_changed = true;
        }
    }

    Ok((parsed_rows.len(), ach_changed || sidecar_changed))
}

fn catalog_image_urls(item: &Value, preferred_types: &[&str]) -> Vec<String> {
    let Some(images) = item
        .get("keyImages")
        .or_else(|| item.get("KeyImages"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    let mut urls = Vec::new();
    for wanted in preferred_types {
        for img in images {
            let kind = json_str(img, &["type", "Type"]).unwrap_or("");
            if kind.eq_ignore_ascii_case(wanted) {
                if let Some(u) = json_str(img, &["url", "Url"]) {
                    if !urls.iter().any(|x| x == u) {
                        urls.push(u.to_string());
                    }
                }
            }
        }
    }
    urls
}

fn existing_artwork_file(dir: &Path, stem: &str) -> Option<PathBuf> {
    for ext in ["jpg", "jpeg", "png", "webp"] {
        let p = dir.join(format!("{stem}.{ext}"));
        if p.is_file() && fs::metadata(&p).is_ok_and(|m| m.len() > 0) {
            return Some(p);
        }
    }
    None
}

async fn cache_epic_store_images(
    client: &Client,
    paths: &AppPaths,
    product_id: &str,
    catalog_item: Option<&Value>,
    store_slug: &str,
) -> (bool, bool) {
    if product_id.trim().is_empty() {
        return (false, false);
    }
    let safe_product_id = sanitize_config_name(product_id);
    if safe_product_id.is_empty() {
        return (false, false);
    }
    let image_dir = paths
        .write_images_dir
        .join("epic-official")
        .join(&safe_product_id);
    let mut portrait_saved = existing_artwork_file(&image_dir, &safe_product_id).is_some();
    let mut header_saved = existing_artwork_file(&image_dir, "header").is_some();

    if let Some(item) = catalog_item {
        if !portrait_saved {
            for url in catalog_image_urls(item, &["DieselGameBoxTall", "OfferImageTall"]) {
                let ext = ext_from_image_url(&url, ".jpg");
                let dest = image_dir.join(format!("{safe_product_id}{ext}"));
                if download_binary_cached(client, &url, &dest).await {
                    portrait_saved = true;
                    break;
                }
            }
        }
        if !header_saved {
            for url in catalog_image_urls(item, &["DieselGameBoxWide", "DieselGameBox", "OfferImageWide"]) {
                let ext = ext_from_image_url(&url, ".jpg");
                let dest = image_dir.join(format!("header{ext}"));
                if download_binary_cached(client, &url, &dest).await {
                    header_saved = true;
                    break;
                }
            }
        }
    }

    if (!portrait_saved || !header_saved) && !store_slug.trim().is_empty() {
        let store_url = format!("{EPIC_STORE_CONTENT_BASE}/{}", store_slug.trim());
        if let Ok(res) = client.get(&store_url).send().await {
            if res.status().is_success() {
                if let Ok(data) = res.json::<Value>().await {
                    let hero = data.get("hero").or_else(|| {
                        data.get("pages").and_then(Value::as_array).and_then(|pages| {
                            pages
                                .iter()
                                .filter_map(|p| p.get("data").and_then(|d| d.get("hero")).or_else(|| p.get("hero")))
                                .find(|h| h.get("portraitBackgroundImageUrl").is_some() || h.get("backgroundImageUrl").is_some())
                        })
                    });
                    if let Some(hero_obj) = hero {
                        if !portrait_saved {
                            if let Some(url) = hero_obj.get("portraitBackgroundImageUrl").and_then(Value::as_str) {
                                let ext = ext_from_image_url(url, ".jpg");
                                let dest = image_dir.join(format!("{safe_product_id}{ext}"));
                                portrait_saved = download_binary_cached(client, url, &dest).await;
                            }
                        }
                        if !header_saved {
                            if let Some(url) = hero_obj.get("backgroundImageUrl").and_then(Value::as_str) {
                                let ext = ext_from_image_url(url, ".jpg");
                                let dest = image_dir.join(format!("header{ext}"));
                                header_saved = download_binary_cached(client, url, &dest).await;
                            }
                        }
                    }
                }
            }
        }
    }

    (portrait_saved, header_saved)
}

fn resolve_local_epic_installs() -> (HashMap<String, EpicLocalInstall>, HashMap<String, EpicLocalInstall>) {
    let mut by_ns_cat = HashMap::new();
    let mut by_app = HashMap::new();

    let program_data = std::env::var_os("ProgramData")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
    let data_root = program_data.join("Epic").join("EpicGamesLauncher").join("Data");

    let manifests_dir = data_root.join("Manifests");
    if let Ok(entries) = fs::read_dir(&manifests_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("item")) {
                if let Some(raw) = read_json_safe(&p) {
                    let install_loc = first_non_empty_str(&[json_str(&raw, &["InstallLocation", "installLocation"])]);
                    let launch_exe = first_non_empty_str(&[json_str(&raw, &["LaunchExecutable", "launchExecutable"])]);
                    let exe_path = if !install_loc.is_empty() && !launch_exe.is_empty() {
                        Path::new(&install_loc).join(&launch_exe).to_string_lossy().into_owned()
                    } else {
                        String::new()
                    };
                    let mut proc_names = Vec::new();
                    if let Some(arr) = raw.get("ProcessNames").and_then(Value::as_array) {
                        for item in arr {
                            if let Some(s) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                                proc_names.push(s.to_string());
                            }
                        }
                    }
                    if let Some(mw) = json_str(&raw, &["MainWindowProcessName"]) {
                        proc_names.push(mw.to_string());
                    }
                    if !launch_exe.is_empty() {
                        if let Some(fname) = Path::new(&launch_exe).file_name().and_then(|n| n.to_str()) {
                            proc_names.push(fname.to_string());
                        }
                    }
                    proc_names.sort();
                    proc_names.dedup();

                    let info = EpicLocalInstall {
                        install_location: install_loc,
                        executable_path: exe_path,
                        process_name: proc_names.join(", "),
                        additional_args: first_non_empty_str(&[json_str(&raw, &["LaunchCommand", "launchCommand"])]),
                    };
                    let ns = first_non_empty_str(&[json_str(&raw, &["CatalogNamespace", "catalogNamespace"])]).to_ascii_lowercase();
                    let cat = first_non_empty_str(&[json_str(&raw, &["CatalogItemId", "catalogItemId"])]).to_ascii_lowercase();
                    let app = first_non_empty_str(&[json_str(&raw, &["AppName", "appName"])]).to_ascii_lowercase();
                    if !ns.is_empty() && !cat.is_empty() {
                        by_ns_cat.insert(format!("{ns}|{cat}"), info.clone());
                    }
                    if !app.is_empty() {
                        by_app.insert(app, info);
                    }
                }
            }
        }
    }

    (by_ns_cat, by_app)
}

fn parse_unlock_time_ms(value: Option<&str>) -> u64 {
    let raw = value.unwrap_or("").trim();
    if raw.is_empty() {
        return 0;
    }
    DateTime::parse_from_rfc3339(raw)
        .ok()
        .map(|dt| dt.timestamp_millis().max(0) as u64)
        .unwrap_or(0)
}

fn build_epic_official_snapshot(player_rows: &[Value], schema_achievements: &[Value]) -> Map<String, Value> {
    let mut out = Map::new();
    for entry in schema_achievements {
        let key = first_non_empty_str(&[json_str(entry, &["name", "api"])]);
        if !key.is_empty() {
            out.insert(key, json!({ "earned": false, "earned_time": 0 }));
        }
    }
    for row in player_rows {
        let ach = row.get("playerAchievement").unwrap_or(row);
        let key = first_non_empty_str(&[json_str(ach, &["achievementName", "name", "apiName"])]);
        if key.is_empty() {
            continue;
        }
        let earned = ach.get("unlocked").and_then(Value::as_bool) == Some(true);
        let earned_time = if earned {
            parse_unlock_time_ms(ach.get("unlockDate").and_then(Value::as_str))
        } else {
            0
        };
        out.insert(key, json!({ "earned": earned, "earned_time": earned_time }));
    }
    out
}

async fn fetch_epic_player_achievements(
    client: &Client,
    account_id: &str,
    product_id: &str,
    auth_header: &str,
) -> Result<(String, String, u64, u64, Vec<Value>), String> {
    const QUERY: &str = r#"
      query playerProfileAchievementsByProductId($EpicAccountId: String!, $ProductId: String!) {
        PlayerProfile {
          playerProfile(epicAccountId: $EpicAccountId) {
            epicAccountId
            displayName
            productAchievements(productId: $ProductId) {
              ... on PlayerProductAchievementsResponseSuccess {
                data {
                  totalXP
                  totalUnlocked
                  playerAchievements {
                    playerAchievement {
                      achievementName
                      unlocked
                      unlockDate
                      XP
                    }
                  }
                }
              }
            }
          }
        }
      }
    "#;
    let payload = epic_graphql(
        client,
        QUERY,
        json!({ "EpicAccountId": account_id, "ProductId": product_id }),
        Some(auth_header),
    )
    .await?;
    let profile = payload
        .get("data")
        .and_then(|d| d.get("PlayerProfile"))
        .and_then(|p| p.get("playerProfile"))
        .or_else(|| payload.get("PlayerProfile").and_then(|p| p.get("playerProfile")))
        .unwrap_or(&Value::Null);
    let prod_ach = profile.get("productAchievements").unwrap_or(&Value::Null);
    let data = prod_ach.get("data").unwrap_or(prod_ach);
    let rows = data
        .get("playerAchievements")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let res_aid = json_str(profile, &["epicAccountId"]).unwrap_or(account_id).to_string();
    let res_name = json_str(profile, &["displayName"]).unwrap_or("").to_string();
    let total_xp = data.get("totalXP").and_then(Value::as_u64).unwrap_or(0);
    let total_unlocked = data.get("totalUnlocked").and_then(Value::as_u64).unwrap_or(0);
    Ok((res_aid, res_name, total_unlocked, total_xp, rows))
}

fn preserve_epic_earned_from_existing(
    mut snapshot: Map<String, Value>,
    existing_saved: &Map<String, Value>,
) -> Map<String, Value> {
    for (k, prev_val) in existing_saved {
        let Some(prev_obj) = prev_val.as_object() else {
            continue;
        };
        if prev_obj.get("earned").and_then(Value::as_bool) != Some(true) {
            continue;
        }
        let next_earned = snapshot
            .get(k)
            .and_then(|v| v.get("earned"))
            .and_then(Value::as_bool)
            == Some(true);
        if !next_earned {
            snapshot.insert(k.clone(), prev_val.clone());
        } else if let Some(next_obj) = snapshot.get_mut(k).and_then(Value::as_object_mut) {
            let next_ts = next_obj.get("earned_time").and_then(Value::as_u64).unwrap_or(0);
            let prev_ts = prev_obj.get("earned_time").and_then(Value::as_u64).unwrap_or(0);
            if next_ts == 0 && prev_ts > 0 {
                next_obj.insert("earned_time".to_string(), json!(prev_ts));
            }
        }
    }
    snapshot
}

async fn sync_epic_config_with_token(
    client: &Client,
    paths: &AppPaths,
    prefs: &Value,
    token: &Value,
    config: &Value,
    schema_achievements: &[Value],
) -> Result<(Map<String, Value>, bool), String> {
    let config_name = config.get("name").and_then(Value::as_str).unwrap_or("");
    let existing_saved = read_saved_achievements(paths, prefs, config_name, None)
        .ok()
        .and_then(|v| v.get("achievements").and_then(Value::as_object).cloned())
        .unwrap_or_default();

    if config
        .get("epic_no_achievements")
        .and_then(Value::as_bool)
        == Some(true)
    {
        return Ok((existing_saved, false));
    }

    let account_id = first_non_empty_str(&[
        Some(&resolve_scoped_account_id(prefs, None, "epic-official")),
        token.get("account_id").and_then(Value::as_str),
        config.get("epic_account_id").and_then(Value::as_str),
    ]);
    let account_id = normalize_epic_account_id(Some(&account_id));
    if account_id.is_empty() {
        return Err("epic-account-id-required".to_string());
    }
    let product_id = first_non_empty_str(&[
        config.get("epic_product_id").and_then(Value::as_str),
        config.get("epicProductId").and_then(Value::as_str),
        config.get("appid").and_then(Value::as_str),
    ]);
    if product_id.is_empty() {
        return Err("productId-required".to_string());
    }

    let auth_header = epic_auth_header_value(token);
    let (_, _, _, _, mut player_rows) = match fetch_epic_player_achievements(
        client,
        &account_id,
        &product_id,
        &auth_header,
    )
    .await
    {
        Ok(res) => res,
        Err(err) if err.contains("401") => {
            let refreshed = ensure_epic_access_token(client, paths, true).await?;
            let retry_hdr = epic_auth_header_value(&refreshed);
            fetch_epic_player_achievements(client, &account_id, &product_id, &retry_hdr).await?
        }
        Err(err) => return Err(err),
    };

    if player_rows.is_empty() {
        let ns = first_non_empty_str(&[
            config.get("epic_namespace").and_then(Value::as_str),
            config.get("epicNamespace").and_then(Value::as_str),
        ]);
        if !ns.is_empty() && ns == product_id {
            if let Ok(schema) = fetch_best_epic_schema(client, "", &ns, &product_id).await {
                if !schema.product_id.is_empty() && schema.product_id != product_id {
                    if let Ok((_, _, _, _, retry_rows)) = fetch_epic_player_achievements(
                        client,
                        &account_id,
                        &schema.product_id,
                        &auth_header,
                    )
                    .await
                    {
                        if !retry_rows.is_empty() {
                            player_rows = retry_rows;
                        }
                    }
                }
            }
        }
    }

    let raw_snapshot = build_epic_official_snapshot(&player_rows, schema_achievements);
    let snapshot = preserve_epic_earned_from_existing(raw_snapshot, &existing_saved);
    let prev_earned = existing_saved
        .values()
        .filter(|v| v.get("earned").and_then(Value::as_bool) == Some(true))
        .count();
    let next_earned = snapshot
        .values()
        .filter(|v| v.get("earned").and_then(Value::as_bool) == Some(true))
        .count();
    let changed = snapshot != existing_saved || next_earned != prev_earned;
    let _ = write_ach_cache_snapshot(paths, config_name, "epic-official", &account_id, &snapshot);
    Ok((snapshot, changed))
}

pub async fn sync_epic_achievements_for_config(
    paths: &AppPaths,
    prefs: &Value,
    config: &Value,
    schema_achievements: &[Value],
) -> Result<Map<String, Value>, String> {
    let client = build_http_client(15)?;
    let token = ensure_epic_access_token(&client, paths, false).await?;
    let (snapshot, _) =
        sync_epic_config_with_token(&client, paths, prefs, &token, config, schema_achievements)
            .await?;
    Ok(snapshot)
}

fn parse_epic_playtime_map(raw: &Value) -> HashMap<String, u64> {
    let mut map = HashMap::new();
    let Some(items) = raw.as_array() else {
        return map;
    };
    for item in items {
        let Some(artifact_id) = json_str(item, &["artifactId", "appName"]) else {
            continue;
        };
        let secs = item
            .get("totalTime")
            .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f.max(0.0) as u64)))
            .unwrap_or(0);
        if secs == 0 {
            continue;
        }
        let key = artifact_id.trim().to_ascii_lowercase();
        let ms = secs.saturating_mul(1000);
        map.entry(key)
            .and_modify(|prev: &mut u64| *prev = (*prev).max(ms))
            .or_insert(ms);
    }
    map
}

fn emit_dashboard_summary_subset(app: &AppHandle, paths: &AppPaths, stems: &[String]) {
    if stems.is_empty() {
        return;
    }
    let ds_path = paths.write_user_data_dir.join("dashboard-summary.json");
    let Some(entries_obj) = read_json_safe(&ds_path)
        .and_then(|v| v.get("entries").and_then(Value::as_object).cloned())
    else {
        return;
    };
    let mut subset = Map::new();
    for stem in stems {
        if let Some(entry) = entries_obj.get(stem) {
            subset.insert(stem.clone(), entry.clone());
        }
    }
    if !subset.is_empty() {
        let _ = app.emit("dashboard:summary-updated", json!({ "entries": subset }));
    }
}

async fn sync_epic_playtime_for_configs(
    client: &Client,
    paths: &AppPaths,
    token: &Value,
    epic_configs: &[Value],
) -> Vec<(String, u64)> {
    let auth_header = epic_auth_header_value(token);
    let account_id = normalize_epic_account_id(json_str(token, &["account_id", "accountId"]));
    if auth_header.is_empty() || account_id.is_empty() || epic_configs.is_empty() {
        return Vec::new();
    }

    let url = format!("{EPIC_LIBRARY_PLAYTIME_BASE}/{account_id}/all");
    let Ok(res) = client
        .get(&url)
        .header("Authorization", &auth_header)
        .header("Accept", "application/json")
        .header("User-Agent", EPIC_LAUNCHER_USER_AGENT)
        .send()
        .await
    else {
        return Vec::new();
    };
    if !res.status().is_success() {
        return Vec::new();
    }
    let Ok(raw) = res.json::<Value>().await else {
        return Vec::new();
    };
    let by_artifact = parse_epic_playtime_map(&raw);
    if by_artifact.is_empty() {
        return Vec::new();
    }

    let ds_entries = read_json_safe(&paths.write_user_data_dir.join("dashboard-summary.json"))
        .and_then(|v| v.get("entries").and_then(Value::as_object).cloned())
        .unwrap_or_default();

    let mut updates = Vec::new();
    for cfg in epic_configs {
        let Some(name) = cfg.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let app_name = cfg
            .get("epic_app_name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if app_name.is_empty() {
            continue;
        }
        let Some(&total_ms) = by_artifact.get(&app_name) else {
            continue;
        };
        let last_unlock_ms = ds_entries
            .get(name)
            .and_then(|e| e.get("updated"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        updates.push((name.to_string(), total_ms, last_unlock_ms));
    }

    crate::commands::playtime::upsert_external_playtime_batch(paths, &updates, "epic-library-service")
}

fn normalize_title_for_steam_match(raw: &str) -> String {
    let cleaned = raw
        .to_ascii_lowercase()
        .replace('\u{2122}', "")
        .replace('\u{00ae}', "")
        .replace('\u{00a9}', "")
        .replace('\u{2019}', "")
        .replace('\u{2018}', "")
        .replace('\'', "")
        .replace('&', " and ");
    let mut out = String::with_capacity(cleaned.len());
    let mut prev_space = true;
    for ch in cleaned.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn load_steamdb_title_index(paths: &AppPaths) -> HashMap<String, String> {
    let mut index: HashMap<String, (u64, String)> = HashMap::new();
    for dir in [&paths.write_user_data_dir, &paths.read_user_data_dir] {
        let db_path = dir.join("steamdb.json");
        if !db_path.is_file() {
            continue;
        }
        let Some(Value::Array(items)) = read_json_safe(&db_path) else {
            continue;
        };
        for item in items {
            let Some(aid_num) = item.get("appid").and_then(|v| {
                v.as_u64()
                    .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
            }) else {
                continue;
            };
            if aid_num == 0 {
                continue;
            }
            let Some(name) = item.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };
            let key = normalize_title_for_steam_match(name);
            if key.is_empty() {
                continue;
            }
            match index.get_mut(&key) {
                Some((best_num, best_str)) => {
                    if aid_num < *best_num {
                        *best_num = aid_num;
                        *best_str = aid_num.to_string();
                    }
                }
                None => {
                    index.insert(key, (aid_num, aid_num.to_string()));
                }
            }
        }
        if !index.is_empty() {
            break;
        }
    }
    index.into_iter().map(|(k, (_, s))| (k, s)).collect()
}

fn load_deleted_config_tombstones(paths: &AppPaths) -> HashSet<String> {
    read_json_safe(&paths.write_configs_dir.join(".deleted_configs.json"))
        .and_then(|v| v.as_array().cloned())
        .map(|arr| {
            arr.into_iter()
                .filter_map(|v| v.as_str().map(|s| s.trim().to_ascii_lowercase()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

async fn resolve_steam_appid_for_title(
    client: &Client,
    steamdb_index: &HashMap<String, String>,
    title: &str,
) -> Option<String> {
    let target_key = normalize_title_for_steam_match(title);
    if target_key.is_empty() {
        return None;
    }
    if let Some(hit) = steamdb_index.get(&target_key) {
        return Some(hit.clone());
    }
    let url = Url::parse_with_params(
        "https://store.steampowered.com/api/storesearch/",
        &[("term", title.trim()), ("l", "english"), ("cc", "us")],
    )
    .ok()?;
    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    let items = body.get("items").and_then(Value::as_array)?;
    for item in items {
        let item_type = item.get("type").and_then(Value::as_str).unwrap_or("");
        if !item_type.is_empty() && !item_type.eq_ignore_ascii_case("app") {
            continue;
        }
        let Some(name) = item.get("name").and_then(Value::as_str) else {
            continue;
        };
        if normalize_title_for_steam_match(name) != target_key {
            continue;
        }
        if let Some(id) = item.get("id").and_then(|v| {
            v.as_u64()
                .map(|n| n.to_string())
                .or_else(|| v.as_str().map(str::to_string))
        }) {
            if !id.is_empty() {
                return Some(id);
            }
        }
    }
    None
}

async fn write_epic_no_achievements_fallback(
    client: &Client,
    paths: &AppPaths,
    asset: &EpicAsset,
    cat_item: Option<&Value>,
    title_base: &str,
    product_id: &str,
    stem: &str,
    account_id: &str,
    existing_match: Option<&Value>,
    local_install: Option<&EpicLocalInstall>,
    steamdb_index: &HashMap<String, String>,
) -> Result<(Value, bool, Option<String>), String> {
    let schema_root = paths.write_schema_dir.join("epic-official");
    let schema_dir = schema_root.join(sanitize_file_segment(product_id));
    fs::create_dir_all(&schema_dir).map_err(|e| e.to_string())?;

    let steam_appid = if let Some(prev_sid) = existing_match
        .and_then(|c| json_str(c, &["steamAppId", "steam_appid"]))
        .filter(|s| !s.is_empty() && s.chars().all(|ch| ch.is_ascii_digit()))
    {
        Some(prev_sid.to_string())
    } else {
        resolve_steam_appid_for_title(client, steamdb_index, title_base).await
    };

    let mut schema_changed = false;
    let mut achievement_source = "none";
    let ach_path = schema_dir.join("achievements.json");
    let has_non_empty_schema = read_json_safe(&ach_path)
        .and_then(|v| v.as_array().map(|a| !a.is_empty()))
        .unwrap_or(false);

    if let Some(ref sid) = steam_appid {
        if has_non_empty_schema {
            achievement_source = "steam-fallback";
        } else if let Ok((count, icons)) = crate::commands::folders::fetch_and_write_steam_schema(client, sid, &schema_dir).await {
            if count > 0 {
                crate::commands::folders::spawn_steam_icon_downloads(client.clone(), icons);
                achievement_source = "steam-fallback";
                schema_changed = true;
            }
        }
    }

    if achievement_source == "none" && !ach_path.is_file() {
        atomic_write_json(&ach_path, &json!([])).map_err(|e| e.to_string())?;
        schema_changed = true;
    }

    let catalog_slug = extract_store_slug_from_catalog(cat_item);
    let store_slug = first_non_empty_str(&[
        (!catalog_slug.is_empty()).then_some(catalog_slug.as_str()),
        (!asset.store_slug.is_empty()).then_some(asset.store_slug.as_str()),
        existing_match.and_then(|c| json_str(c, &["epic_store_slug"])),
    ]);
    let (portrait_saved, header_saved) =
        cache_epic_store_images(client, paths, product_id, cat_item, &store_slug).await;
    if let Some(ref sid) = steam_appid {
        if !portrait_saved {
            let _ = crate::commands::artwork::ensure_steam_artwork_in_dir(
                paths,
                "epic-official",
                product_id,
                sid,
                "cover",
            )
            .await;
        }
        if !header_saved {
            let _ = crate::commands::artwork::ensure_steam_artwork_in_dir(
                paths,
                "epic-official",
                product_id,
                sid,
                "header",
            )
            .await;
        }
    }

    let display_name = existing_match
        .and_then(|c| json_str(c, &["displayName"]))
        .map(str::to_string)
        .unwrap_or_else(|| {
            if title_base.to_ascii_lowercase().ends_with("(epic official)") {
                title_base.to_string()
            } else {
                format!("{title_base} (Epic Official)")
            }
        });

    let prev_obj = existing_match.and_then(Value::as_object).cloned().unwrap_or_default();
    let mut next_obj = prev_obj.clone();
    next_obj.insert("name".to_string(), json!(stem));
    next_obj.insert("displayName".to_string(), json!(display_name));
    next_obj.insert("appid".to_string(), json!(product_id));
    next_obj.insert("platform".to_string(), json!("epic-official"));
    next_obj.insert("epic_product_id".to_string(), json!(product_id));
    next_obj.insert("epic_namespace".to_string(), json!(asset.namespace));
    next_obj.insert(
        "epic_catalog_item_id".to_string(),
        json!(first_non_empty_str(&[
            (!asset.catalog_item_id.is_empty()).then_some(asset.catalog_item_id.as_str()),
            prev_obj.get("epic_catalog_item_id").and_then(Value::as_str),
        ])),
    );
    next_obj.insert(
        "epic_app_name".to_string(),
        json!(first_non_empty_str(&[
            (!asset.app_name.is_empty()).then_some(asset.app_name.as_str()),
            prev_obj.get("epic_app_name").and_then(Value::as_str),
        ])),
    );
    next_obj.insert(
        "epic_account_id".to_string(),
        json!(first_non_empty_str(&[
            (!account_id.is_empty()).then_some(account_id),
            prev_obj.get("epic_account_id").and_then(Value::as_str),
        ])),
    );
    next_obj.insert("epic_store_slug".to_string(), json!(store_slug));
    next_obj.insert("epic_no_achievements".to_string(), json!(true));
    next_obj.insert("achievement_source".to_string(), json!(achievement_source));
    if let Some(ref sid) = steam_appid {
        next_obj.insert("steamAppId".to_string(), json!(sid));
    }
    if !next_obj.contains_key("addedAt") {
        next_obj.insert("addedAt".to_string(), json!(chrono::Utc::now().to_rfc3339()));
    }
    next_obj.insert("config_path".to_string(), json!(schema_dir.to_string_lossy()));
    next_obj.insert(
        "save_path".to_string(),
        json!(first_non_empty_str(&[
            prev_obj.get("save_path").and_then(Value::as_str),
            local_install.map(|l| l.install_location.as_str()),
        ])),
    );
    next_obj.insert(
        "executable".to_string(),
        json!(first_non_empty_str(&[
            prev_obj.get("executable").and_then(Value::as_str),
            local_install.map(|l| l.executable_path.as_str()),
        ])),
    );
    next_obj.insert(
        "arguments".to_string(),
        json!(first_non_empty_str(&[
            prev_obj.get("arguments").and_then(Value::as_str),
            local_install.map(|l| l.additional_args.as_str()),
        ])),
    );
    next_obj.insert(
        "process_name".to_string(),
        json!(first_non_empty_str(&[
            prev_obj.get("process_name").and_then(Value::as_str),
            local_install.map(|l| l.process_name.as_str()),
        ])),
    );

    let config_file_path = paths.write_configs_dir.join(format!("{stem}.json"));
    let next_val = Value::Object(next_obj);
    let config_changed = existing_match != Some(&next_val) || !config_file_path.is_file();
    if config_changed {
        atomic_write_json(&config_file_path, &next_val).map_err(|e| e.to_string())?;
    }
    Ok((next_val, config_changed || schema_changed, steam_appid))
}

fn is_no_ach_recently_checked(entry: &Value, max_age_secs: i64) -> bool {
    let Some(ts) = entry.get("lastChecked").and_then(Value::as_str) else {
        return false;
    };
    let Ok(dt) = DateTime::parse_from_rfc3339(ts) else {
        return false;
    };
    (chrono::Utc::now().timestamp() - dt.timestamp()).abs() < max_age_secs
}

async fn reconcile_missing_epic_library_games_quiet(
    app: &AppHandle,
    client: &Client,
    paths: &AppPaths,
    prefs: &Value,
    token: &Value,
    existing_epic_configs: &[Value],
) {
    let auth_header = epic_auth_header_value(token);
    let account_id = normalize_epic_account_id(json_str(token, &["account_id", "accountId"]));
    if auth_header.is_empty() || account_id.is_empty() {
        return;
    }

    let mut raw_assets = Vec::new();
    if let Ok(a) = fetch_epic_library_assets(client, &auth_header).await {
        raw_assets.extend(a.iter().map(normalize_epic_library_asset));
    }
    if let Ok(e) = fetch_epic_entitlements(client, &account_id, &auth_header).await {
        raw_assets.extend(e.iter().map(normalize_epic_entitlement));
    }
    let assets = merge_epic_import_assets(raw_assets);
    if assets.is_empty() {
        return;
    }

    let mut known_keys: HashSet<String> = HashSet::new();
    let mut used_stems: HashSet<String> = HashSet::new();
    for cfg in existing_epic_configs {
        if let Some(stem) = cfg.get("name").and_then(Value::as_str) {
            used_stems.insert(stem.to_ascii_lowercase());
        }
        for key in ["epic_product_id", "appid", "epic_namespace", "epic_catalog_item_id", "epic_app_name"] {
            if let Some(v) = cfg.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
                known_keys.insert(v.to_ascii_lowercase());
            }
        }
    }

    let meta_path = paths.write_user_data_dir.join(EPIC_OFFICIAL_IMPORT_META_FILE);
    let mut no_ach_map = read_json_safe(&meta_path)
        .and_then(|v| v.get("noAchievements").and_then(Value::as_object).cloned())
        .unwrap_or_default();

    let candidates: Vec<EpicAsset> = assets
        .into_iter()
        .filter(|a| {
            let pid_hit = !a.product_id.is_empty() && known_keys.contains(&a.product_id.to_ascii_lowercase());
            let app_hit = !a.app_name.is_empty() && known_keys.contains(&a.app_name.to_ascii_lowercase());
            let cat_hit = !a.catalog_item_id.is_empty() && known_keys.contains(&a.catalog_item_id.to_ascii_lowercase());
            if pid_hit || app_hit || cat_hit {
                return false;
            }
            if (!a.product_id.is_empty() && is_app_blacklisted(prefs, &a.product_id, "epic-official"))
                || (!a.catalog_item_id.is_empty() && is_app_blacklisted(prefs, &a.catalog_item_id, "epic-official"))
            {
                return false;
            }
            let meta_key = format!(
                "ns:{}|cat:{}|prod:{}|app:{}",
                a.namespace.to_ascii_lowercase(),
                a.catalog_item_id.to_ascii_lowercase(),
                a.product_id.to_ascii_lowercase(),
                a.app_name.to_ascii_lowercase()
            );
            no_ach_map.get(&meta_key).is_none_or(|e| {
                e.get("imported").and_then(Value::as_bool) != Some(true)
                    || !is_no_ach_recently_checked(e, 12 * 3600)
            })
        })
        .collect();

    if candidates.is_empty() {
        return;
    }

    let (install_by_app, install_by_cat) = resolve_local_epic_installs();
    let tombstones = load_deleted_config_tombstones(paths);
    let paths_for_db = paths.clone();
    let steamdb_index = tokio::task::spawn_blocking(move || load_steamdb_title_index(&paths_for_db))
        .await
        .unwrap_or_default();
    let schema_root = paths.write_schema_dir.join("epic-official");
    let sem = Arc::new(Semaphore::new(EPIC_IMPORT_CONCURRENCY));
    let mut meta_dirty = false;
    let mut new_configs = Vec::new();
    let mut new_stems = Vec::new();

    let mut handles = Vec::new();
    for asset in candidates {
        let permit_sem = Arc::clone(&sem);
        let client = client.clone();
        let auth_header = auth_header.clone();
        handles.push(tokio::spawn(async move {
            let _permit = permit_sem.acquire().await.ok()?;
            let cat_item = fetch_epic_catalog_item(&client, &asset.namespace, &asset.catalog_item_id, &auth_header).await;
            if !catalog_item_looks_playable(cat_item.as_ref()) {
                return None;
            }
            let title = first_non_empty_str(&[
                cat_item.as_ref().and_then(|c| json_str(c, &["title", "Title"])),
                (!asset.title.is_empty()).then_some(asset.title.as_str()),
            ]);
            let fallback_id = first_non_empty_str(&[
                (!asset.product_id.is_empty()).then_some(asset.product_id.as_str()),
                (!asset.catalog_item_id.is_empty()).then_some(asset.catalog_item_id.as_str()),
                Some(asset.namespace.as_str()),
            ]);
            let schema_res = fetch_best_epic_schema(&client, &asset.product_id, &asset.namespace, &fallback_id).await;
            Some((asset, cat_item, title, schema_res))
        }));
    }

    for h in handles {
        let Ok(Some((asset, cat_item, title_base, schema_res))) = h.await else {
            continue;
        };
        let meta_key = format!(
            "ns:{}|cat:{}|prod:{}|app:{}",
            asset.namespace.to_ascii_lowercase(),
            asset.catalog_item_id.to_ascii_lowercase(),
            asset.product_id.to_ascii_lowercase(),
            asset.app_name.to_ascii_lowercase()
        );
        let local_install = install_by_app
            .get(&asset.app_name.to_ascii_lowercase())
            .or_else(|| install_by_cat.get(&asset.catalog_item_id.to_ascii_lowercase()));

        let schema = match schema_res {
            Ok(s) if !s.achievements.is_empty() => s,
            Ok(_) => {
                let product_id = first_non_empty_str(&[
                    (!asset.product_id.is_empty()).then_some(asset.product_id.as_str()),
                    (!asset.catalog_item_id.is_empty()).then_some(asset.catalog_item_id.as_str()),
                    Some(asset.namespace.as_str()),
                ]);
                if product_id.is_empty() || is_app_blacklisted(prefs, &product_id, "epic-official") {
                    continue;
                }
                let clean_title = if title_base.is_empty() { product_id.clone() } else { title_base };
                let display_name = if clean_title.to_ascii_lowercase().ends_with("(epic official)") {
                    clean_title.clone()
                } else {
                    format!("{clean_title} (Epic Official)")
                };
                let base_lc = sanitize_config_file_name(&display_name).to_ascii_lowercase();
                if tombstones.contains(&base_lc) {
                    continue;
                }
                let stem = {
                    let base = sanitize_config_file_name(&display_name);
                    let mut candidate = base.clone();
                    let mut n = 2usize;
                    while used_stems.contains(&candidate.to_ascii_lowercase()) {
                        candidate = format!("{base} ({n})");
                        n += 1;
                    }
                    used_stems.insert(candidate.to_ascii_lowercase());
                    candidate
                };
                if let Ok((next_val, _, steam_appid)) = write_epic_no_achievements_fallback(
                    client,
                    paths,
                    &asset,
                    cat_item.as_ref(),
                    &clean_title,
                    &product_id,
                    &stem,
                    &account_id,
                    None,
                    local_install,
                    &steamdb_index,
                )
                .await
                {
                    no_ach_map.insert(
                        meta_key,
                        json!({
                            "appName": asset.app_name,
                            "catalogItemId": asset.catalog_item_id,
                            "lastChecked": chrono::Utc::now().to_rfc3339(),
                            "namespace": asset.namespace,
                            "productId": product_id,
                            "reason": "Epic public schema empty",
                            "status": "no-achievements",
                            "imported": true,
                            "steamAppId": steam_appid,
                            "title": clean_title,
                        }),
                    );
                    meta_dirty = true;
                    new_stems.push(stem);
                    new_configs.push(next_val);
                }
                continue;
            }
            Err(err) => {
                if is_no_achievements_error(&err) {
                    let product_id = first_non_empty_str(&[
                        (!asset.product_id.is_empty()).then_some(asset.product_id.as_str()),
                        (!asset.catalog_item_id.is_empty()).then_some(asset.catalog_item_id.as_str()),
                        Some(asset.namespace.as_str()),
                    ]);
                    if product_id.is_empty() || is_app_blacklisted(prefs, &product_id, "epic-official") {
                        continue;
                    }
                    let clean_title = if title_base.is_empty() { product_id.clone() } else { title_base };
                    let display_name = if clean_title.to_ascii_lowercase().ends_with("(epic official)") {
                        clean_title.clone()
                    } else {
                        format!("{clean_title} (Epic Official)")
                    };
                    let base_lc = sanitize_config_file_name(&display_name).to_ascii_lowercase();
                    if tombstones.contains(&base_lc) {
                        continue;
                    }
                    let stem = {
                        let base = sanitize_config_file_name(&display_name);
                        let mut candidate = base.clone();
                        let mut n = 2usize;
                        while used_stems.contains(&candidate.to_ascii_lowercase()) {
                            candidate = format!("{base} ({n})");
                            n += 1;
                        }
                        used_stems.insert(candidate.to_ascii_lowercase());
                        candidate
                    };
                    if let Ok((next_val, _, steam_appid)) = write_epic_no_achievements_fallback(
                        client,
                        paths,
                        &asset,
                        cat_item.as_ref(),
                        &clean_title,
                        &product_id,
                        &stem,
                        &account_id,
                        None,
                        local_install,
                        &steamdb_index,
                    )
                    .await
                    {
                        no_ach_map.insert(
                            meta_key,
                            json!({
                                "appName": asset.app_name,
                                "catalogItemId": asset.catalog_item_id,
                                "lastChecked": chrono::Utc::now().to_rfc3339(),
                                "namespace": asset.namespace,
                                "productId": product_id,
                                "reason": err,
                                "status": "no-achievements",
                                "imported": true,
                                "steamAppId": steam_appid,
                                "title": clean_title,
                            }),
                        );
                        meta_dirty = true;
                        new_stems.push(stem);
                        new_configs.push(next_val);
                    }
                }
                continue;
            }
        };
        let product_id = if schema.product_id.is_empty() {
            asset.product_id.clone()
        } else {
            schema.product_id.clone()
        };
        if product_id.is_empty() || is_app_blacklisted(prefs, &product_id, "epic-official") {
            continue;
        }
        let clean_title = if title_base.is_empty() { product_id.clone() } else { title_base };
        let display_name = if clean_title.to_ascii_lowercase().ends_with("(epic official)") {
            clean_title.clone()
        } else {
            format!("{clean_title} (Epic Official)")
        };
        let stem = {
            let base = sanitize_config_file_name(&display_name);
            let mut candidate = base.clone();
            let mut n = 2usize;
            while used_stems.contains(&candidate.to_ascii_lowercase()) {
                candidate = format!("{base} ({n})");
                n += 1;
            }
            used_stems.insert(candidate.to_ascii_lowercase());
            candidate
        };
        let schema_dir = schema_root.join(sanitize_file_segment(&product_id));
        if write_epic_official_schema(client, &product_id, &schema_dir, &schema).await.is_err() {
            continue;
        }
        let catalog_slug = extract_store_slug_from_catalog(cat_item.as_ref());
        let store_slug = first_non_empty_str(&[
            (!catalog_slug.is_empty()).then_some(catalog_slug.as_str()),
            (!asset.store_slug.is_empty()).then_some(asset.store_slug.as_str()),
        ]);
        cache_epic_store_images(client, paths, &product_id, cat_item.as_ref(), &store_slug).await;
        let local_install = install_by_app
            .get(&asset.app_name.to_ascii_lowercase())
            .or_else(|| install_by_cat.get(&asset.catalog_item_id.to_ascii_lowercase()));

        let next_val = json!({
            "name": stem,
            "displayName": display_name,
            "appid": product_id,
            "platform": "epic-official",
            "epic_product_id": product_id,
            "epic_namespace": asset.namespace,
            "epic_catalog_item_id": asset.catalog_item_id,
            "epic_app_name": asset.app_name,
            "epic_account_id": account_id,
            "epic_store_slug": store_slug,
            "config_path": schema_dir.to_string_lossy(),
            "save_path": local_install.map(|l| l.install_location.as_str()).unwrap_or(""),
            "executable": local_install.map(|l| l.executable_path.as_str()).unwrap_or(""),
            "arguments": local_install.map(|l| l.additional_args.as_str()).unwrap_or(""),
            "process_name": local_install.map(|l| l.process_name.as_str()).unwrap_or(""),
        });
        if atomic_write_json(&paths.write_configs_dir.join(format!("{stem}.json")), &next_val).is_ok() {
            let schema_rows = read_json_safe(&schema_dir.join("achievements.json"))
                .and_then(|v| v.as_array().cloned())
                .unwrap_or_default();
            let _ = sync_epic_config_with_token(client, paths, prefs, token, &next_val, &schema_rows).await;
            new_stems.push(stem);
            new_configs.push(next_val);
        }
    }

    if meta_dirty {
        let _ = atomic_write_json(
            &meta_path,
            &json!({ "version": 1, "updatedAt": chrono::Utc::now().to_rfc3339(), "noAchievements": no_ach_map }),
        );
    }

    if !new_stems.is_empty() {
        let pt_updates = sync_epic_playtime_for_configs(client, paths, token, &new_configs).await;
        for (stem, total_ms) in pt_updates {
            let _ = app.emit("playtime:update", json!({ "configName": stem, "totalMs": total_ms }));
        }
        let _ = crate::commands::dashboard::refresh_summary_entries_on_disk(paths, prefs, &new_stems);
        emit_dashboard_summary_subset(app, paths, &new_stems);
        let _ = app.emit("configs:changed", json!({ "source": "epic-official-startup-import", "created": new_stems.len() }));
    }
}

pub async fn sync_epic_official_configs_background(app: AppHandle, reason: &str) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let paths = state.paths.clone();
    if load_saved_epic_token(&paths).is_none() {
        return;
    }
    let prefs = match state.prefs.lock() {
        Ok(g) => g.clone(),
        Err(_) => return,
    };
    let Ok(client) = build_http_client(15) else {
        return;
    };
    let Ok(token) = ensure_epic_access_token(&client, &paths, false).await else {
        let _ = app.emit(
            "epic-official:background-ready",
            json!({ "reason": reason, "synced": 0, "changed": 0 }),
        );
        return;
    };

    let configs = load_configs_from(&paths, &prefs).unwrap_or_default();
    let epic_configs: Vec<Value> = configs
        .into_iter()
        .filter(|cfg| {
            cfg.get("platform")
                .and_then(Value::as_str)
                .is_some_and(|p| p.trim().eq_ignore_ascii_case("epic-official"))
                && cfg.get("blacklisted").and_then(Value::as_bool) != Some(true)
        })
        .collect();

    let playtime_updated = if !epic_configs.is_empty() {
        sync_epic_playtime_for_configs(&client, &paths, &token, &epic_configs).await
    } else {
        Vec::new()
    };
    for (stem, total_ms) in &playtime_updated {
        let _ = app.emit("playtime:update", json!({ "configName": stem, "totalMs": *total_ms }));
    }

    let mut synced_stems = Vec::new();
    let mut changed_stems = Vec::new();
    if !epic_configs.is_empty() {
        let sem = Arc::new(Semaphore::new(EPIC_IMPORT_CONCURRENCY));
        let mut handles = Vec::with_capacity(epic_configs.len());
        for cfg in &epic_configs {
            let permit_sem = Arc::clone(&sem);
            let client = client.clone();
            let paths = paths.clone();
            let prefs = prefs.clone();
            let token = token.clone();
            let cfg = cfg.clone();
            handles.push(tokio::spawn(async move {
                let _permit = permit_sem.acquire().await.ok()?;
                let name = cfg.get("name").and_then(Value::as_str)?.trim().to_string();
                if name.is_empty() {
                    return None;
                }
                let schema_rows = read_achievement_data(&paths, &prefs, &name, None)
                    .ok()
                    .and_then(|v| v.get("achievements").and_then(Value::as_array).cloned())
                    .unwrap_or_default();
                match sync_epic_config_with_token(&client, &paths, &prefs, &token, &cfg, &schema_rows)
                    .await
                {
                    Ok((_snap, changed)) => Some((name, changed)),
                    Err(_) => None,
                }
            }));
        }

        for h in handles {
            if let Ok(Some((name, changed))) = h.await {
                if changed {
                    changed_stems.push(name.clone());
                }
                synced_stems.push(name);
            }
        }
    }

    if !changed_stems.is_empty() {
        let _ = crate::commands::dashboard::refresh_summary_entries_on_disk(
            &paths,
            &prefs,
            &changed_stems,
        );
        emit_dashboard_summary_subset(&app, &paths, &changed_stems);
    }

    for stem in &changed_stems {
        let _ = app.emit("refresh-achievements-table", json!({ "configName": stem }));
    }
    if !changed_stems.is_empty() || !playtime_updated.is_empty() {
        let _ = app.emit(
            "configs:changed",
            json!({ "source": "epic-official-background-sync" }),
        );
    }

    if reason == "startup" {
        reconcile_missing_epic_library_games_quiet(
            &app,
            &client,
            &paths,
            &prefs,
            &token,
            &epic_configs,
        )
        .await;
    }

    let _ = app.emit(
        "epic-official:background-ready",
        json!({
            "reason": reason,
            "synced": synced_stems.len(),
            "changed": changed_stems.len(),
        }),
    );
}

fn emit_import_progress(app: &AppHandle, job_id: &str, payload: Value) {
    let mut obj = payload.as_object().cloned().unwrap_or_default();
    obj.insert("id".to_string(), json!(job_id));
    obj.insert("kind".to_string(), json!("epic-official-import"));
    obj.insert("scope".to_string(), json!("batch"));
    let _ = app.emit("generation:progress:update", Value::Object(obj));
}

#[tauri::command]
pub async fn epic_official_import_library(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let paths = state.paths.clone();
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();

    let job_seq = EPIC_IMPORT_JOB_SEQ.fetch_add(1, Ordering::Relaxed);
    let job_id = format!("epic-official-import:{job_seq}");
    let _ = app.emit(
        "generation:progress:start",
        json!({
            "id": job_id,
            "kind": "epic-official-import",
            "scope": "batch",
            "status": "running",
            "itemName": "Epic Official",
            "phase": "fetchingLibrary",
            "current": 0,
            "total": 0,
            "percent": 5,
        }),
    );

    let client = match build_http_client(15) {
        Ok(c) => c,
        Err(err) => {
            let _ = app.emit(
                "generation:progress:end",
                json!({ "id": job_id, "kind": "epic-official-import", "status": "failed", "phase": "failed", "detail": err }),
            );
            return Ok(json!({ "success": false, "message": err }));
        }
    };

    let token = match ensure_epic_access_token(&client, &paths, false).await {
        Ok(t) => t,
        Err(err) => {
            let _ = app.emit(
                "generation:progress:end",
                json!({ "id": job_id, "kind": "epic-official-import", "status": "failed", "phase": "failed", "detail": err }),
            );
            return Ok(json!({ "success": false, "message": err }));
        }
    };

    let account_id = normalize_epic_account_id(token.get("account_id").and_then(Value::as_str));
    let auth_header = epic_auth_header_value(&token);

    let entitlements = fetch_epic_entitlements(&client, &account_id, &auth_header)
        .await
        .unwrap_or_default();
    emit_import_progress(
        &app,
        &job_id,
        json!({ "itemName": "Epic Official", "phase": "fetchingLibrary", "percent": 6 }),
    );
    let library_assets = fetch_epic_library_assets(&client, &auth_header)
        .await
        .unwrap_or_default();
    let owned_games = if entitlements.is_empty() && library_assets.is_empty() {
        fetch_epic_owned_games(&client, &account_id, &auth_header)
            .await
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    let mut combined = Vec::new();
    for item in &entitlements {
        combined.push(normalize_epic_entitlement(item));
    }
    for item in &library_assets {
        combined.push(normalize_epic_library_asset(item));
    }
    for item in &owned_games {
        combined.push(normalize_epic_owned_game(item));
    }
    let merged = merge_epic_import_assets(combined);
    let mut assets: Vec<EpicAsset> = merged
        .into_iter()
        .filter(|a| {
            if a.namespace.trim().is_empty() || a.namespace.eq_ignore_ascii_case("ue") || !a.active {
                return false;
            }
            let st = a.status.trim().to_ascii_uppercase();
            st.is_empty() || st == "ACTIVE"
        })
        .collect();
    // Process base game titles before longer editions/DLCs so shared productIds map to the main title first.
    assets.sort_by(|a, b| a.title.len().cmp(&b.title.len()).then_with(|| a.title.cmp(&b.title)));

    let total_assets = assets.len();
    let existing_configs = load_configs_from(&paths, &prefs).unwrap_or_default();
    let mut by_product_id: HashMap<String, Value> = HashMap::new();
    let mut by_namespace: HashMap<String, Value> = HashMap::new();
    let mut used_config_stems: HashSet<String> = HashSet::new();
    for cfg in &existing_configs {
        if let Some(stem) = cfg.get("name").and_then(Value::as_str) {
            used_config_stems.insert(stem.to_ascii_lowercase());
        }
        if cfg
            .get("platform")
            .and_then(Value::as_str)
            .is_some_and(|p| p.eq_ignore_ascii_case("epic-official"))
        {
            if let Some(pid) = json_str(cfg, &["epic_product_id", "epicProductId", "appid"]) {
                by_product_id.insert(pid.to_string(), cfg.clone());
            }
            if let Some(ns) = json_str(cfg, &["epic_namespace", "epicNamespace", "epic_sandbox_id"]) {
                by_namespace.insert(ns.to_string(), cfg.clone());
            }
        }
    }

    let meta_path = paths.write_user_data_dir.join(EPIC_OFFICIAL_IMPORT_META_FILE);
    let import_meta = Arc::new(Mutex::new(
        read_json_safe(&meta_path)
            .and_then(|v| v.get("noAchievements").and_then(Value::as_object).cloned())
            .unwrap_or_default(),
    ));
    let used_stems_lock = Arc::new(Mutex::new(used_config_stems));
    let claimed_products: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let (local_by_ns_cat, local_by_app) = resolve_local_epic_installs();
    let tombstones = Arc::new(load_deleted_config_tombstones(&paths));
    let paths_for_db = paths.clone();
    let steamdb_index = Arc::new(
        tokio::task::spawn_blocking(move || load_steamdb_title_index(&paths_for_db))
            .await
            .unwrap_or_default(),
    );
    let schema_root = paths.write_schema_dir.join("epic-official");
    let _ = fs::create_dir_all(&paths.write_configs_dir);

    let sem = Arc::new(Semaphore::new(EPIC_IMPORT_CONCURRENCY));
    let completed = Arc::new(AtomicU64::new(0));
    let created = Arc::new(AtomicU64::new(0));
    let updated = Arc::new(AtomicU64::new(0));
    let unchanged = Arc::new(AtomicU64::new(0));
    let without_achievements = Arc::new(AtomicU64::new(0));
    let blacklisted_skipped = Arc::new(AtomicU64::new(0));
    let failed = Arc::new(AtomicU64::new(0));
    let last_configs_emit_ms = Arc::new(AtomicU64::new(0));
    let synced_stems: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let meta_changed = Arc::new(AtomicBool::new(false));

    let mut handles = Vec::with_capacity(assets.len());
    for asset in assets {
        let permit_sem = Arc::clone(&sem);
        let client = client.clone();
        let app = app.clone();
        let job_id = job_id.clone();
        let paths = paths.clone();
        let prefs = prefs.clone();
        let auth_header = auth_header.clone();
        let account_id = account_id.clone();
        let schema_root = schema_root.clone();
        let existing_match = by_product_id
            .get(&asset.product_id)
            .or_else(|| by_namespace.get(&asset.namespace))
            .cloned();
        let import_meta = Arc::clone(&import_meta);
        let used_stems_lock = Arc::clone(&used_stems_lock);
        let claimed_products = Arc::clone(&claimed_products);
        let local_install = local_by_ns_cat
            .get(&format!(
                "{}|{}",
                asset.namespace.to_ascii_lowercase(),
                asset.catalog_item_id.to_ascii_lowercase()
            ))
            .or_else(|| local_by_app.get(&asset.app_name.to_ascii_lowercase()))
            .cloned();
        let completed = Arc::clone(&completed);
        let created = Arc::clone(&created);
        let updated = Arc::clone(&updated);
        let unchanged = Arc::clone(&unchanged);
        let without_achievements = Arc::clone(&without_achievements);
        let blacklisted_skipped = Arc::clone(&blacklisted_skipped);
        let failed = Arc::clone(&failed);
        let last_configs_emit_ms = Arc::clone(&last_configs_emit_ms);
        let synced_stems = Arc::clone(&synced_stems);
        let meta_changed = Arc::clone(&meta_changed);
        let tombstones = Arc::clone(&tombstones);
        let steamdb_index = Arc::clone(&steamdb_index);

        handles.push(tokio::spawn(async move {
            let _permit = match permit_sem.acquire().await {
                Ok(p) => p,
                Err(_) => return,
            };

            let bl_id = first_non_empty_str(&[
                existing_match
                    .as_ref()
                    .and_then(|c| json_str(c, &["epic_product_id", "epicProductId", "appid"])),
                (!asset.product_id.is_empty()).then_some(asset.product_id.as_str()),
                Some(asset.namespace.as_str()),
            ]);
            if is_app_blacklisted(&prefs, &bl_id, "epic-official") {
                blacklisted_skipped.fetch_add(1, Ordering::Relaxed);
                let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                let pct = 8 + ((done as f64 / total_assets.max(1) as f64) * 90.0).round() as u64;
                emit_import_progress(
                    &app,
                    &job_id,
                    json!({ "itemName": asset.title, "phase": "checkingGame", "current": done, "total": total_assets, "percent": pct.min(98) }),
                );
                return;
            }

            let meta_key = [
                (!asset.namespace.is_empty()).then(|| format!("ns:{}", asset.namespace.to_ascii_lowercase())),
                (!asset.catalog_item_id.is_empty()).then(|| format!("cat:{}", asset.catalog_item_id.to_ascii_lowercase())),
                (!asset.product_id.is_empty()).then(|| format!("prod:{}", asset.product_id.to_ascii_lowercase())),
                (!asset.app_name.is_empty()).then(|| format!("app:{}", asset.app_name.to_ascii_lowercase())),
            ]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join("|");

            if existing_match.is_none() && !meta_key.is_empty() {
                let skip_cached = import_meta
                    .lock()
                    .ok()
                    .and_then(|g| g.get(&meta_key).cloned())
                    .is_some_and(|entry| {
                        entry.get("imported").and_then(Value::as_bool) == Some(true)
                            && is_no_ach_recently_checked(&entry, 12 * 3600)
                    });
                if skip_cached {
                    without_achievements.fetch_add(1, Ordering::Relaxed);
                    let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                    let pct = 8 + ((done as f64 / total_assets.max(1) as f64) * 90.0).round() as u64;
                    emit_import_progress(
                        &app,
                        &job_id,
                        json!({ "itemName": asset.title, "phase": "checkingGame", "current": done, "total": total_assets, "percent": pct.min(98) }),
                    );
                    return;
                }
            }

            let catalog_item = if !asset.catalog_item_id.is_empty() {
                fetch_epic_catalog_item(&client, &asset.namespace, &asset.catalog_item_id, &auth_header).await
            } else {
                None
            };
            let catalog_playable = catalog_item_looks_playable(catalog_item.as_ref());
            let title_base = sanitize_config_file_name(&first_non_empty_str(&[
                catalog_item
                    .as_ref()
                    .and_then(|c| json_str(c, &["title", "Title", "displayName", "DisplayName"])),
                (!asset.title.is_empty()).then_some(asset.title.as_str()),
                (!asset.app_name.is_empty()).then_some(asset.app_name.as_str()),
            ]));

            let catalog_slug = extract_store_slug_from_catalog(catalog_item.as_ref());
            let fallback_id = first_non_empty_str(&[
                (!asset.product_id.is_empty()).then_some(asset.product_id.as_str()),
                (!asset.catalog_item_id.is_empty()).then_some(asset.catalog_item_id.as_str()),
                Some(asset.namespace.as_str()),
            ]);

            let schema = match fetch_best_epic_schema(&client, &asset.product_id, &asset.namespace, &fallback_id).await {
                Ok(s) if !s.achievements.is_empty() => s,
                Ok(_) => {
                    if !catalog_playable {
                        let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                        let pct = 8 + ((done as f64 / total_assets.max(1) as f64) * 90.0).round() as u64;
                        emit_import_progress(
                            &app,
                            &job_id,
                            json!({ "itemName": title_base, "phase": "checkingGame", "current": done, "total": total_assets, "percent": pct.min(98) }),
                        );
                        return;
                    }
                    without_achievements.fetch_add(1, Ordering::Relaxed);
                    let product_id = fallback_id.clone();
                    let already_claimed = {
                        let mut g = claimed_products.lock().unwrap();
                        !g.insert(product_id.to_ascii_lowercase())
                    };
                    if (!already_claimed || existing_match.is_some())
                        && !product_id.is_empty()
                        && !is_app_blacklisted(&prefs, &product_id, "epic-official")
                    {
                        let display_name = existing_match
                            .as_ref()
                            .and_then(|c| json_str(c, &["displayName"]))
                            .map(str::to_string)
                            .unwrap_or_else(|| format!("{title_base} (Epic Official)"));
                        let stem_opt = existing_match
                            .as_ref()
                            .and_then(|c| json_str(c, &["name"]))
                            .map(str::to_string)
                            .or_else(|| {
                                let base = sanitize_config_file_name(&display_name);
                                if tombstones.contains(&base.to_ascii_lowercase()) {
                                    return None;
                                }
                                let mut guard = used_stems_lock.lock().unwrap();
                                let mut candidate = base.clone();
                                let mut suffix = 2;
                                while guard.contains(&candidate.to_ascii_lowercase())
                                    || paths.write_configs_dir.join(format!("{candidate}.json")).exists()
                                {
                                    candidate = format!("{base} {suffix}");
                                    suffix += 1;
                                }
                                guard.insert(candidate.to_ascii_lowercase());
                                Some(candidate)
                            });
                        if let Some(stem) = stem_opt {
                            if let Ok((_next_val, changed, steam_appid)) = write_epic_no_achievements_fallback(
                                &client,
                                &paths,
                                &asset,
                                catalog_item.as_ref(),
                                &title_base,
                                &product_id,
                                &stem,
                                &account_id,
                                existing_match.as_ref(),
                                local_install.as_ref(),
                                &steamdb_index,
                            )
                            .await
                            {
                                if changed {
                                    if existing_match.is_some() {
                                        updated.fetch_add(1, Ordering::Relaxed);
                                    } else {
                                        created.fetch_add(1, Ordering::Relaxed);
                                    }
                                } else {
                                    unchanged.fetch_add(1, Ordering::Relaxed);
                                }
                                if let Ok(mut st) = synced_stems.lock() {
                                    st.push(stem);
                                }
                                if !meta_key.is_empty() {
                                    if let Ok(mut g) = import_meta.lock() {
                                        g.insert(
                                            meta_key,
                                            json!({
                                                "namespace": asset.namespace,
                                                "catalogItemId": asset.catalog_item_id,
                                                "productId": product_id,
                                                "appName": asset.app_name,
                                                "title": title_base,
                                                "status": "no-achievements",
                                                "reason": "Epic public schema empty",
                                                "imported": true,
                                                "steamAppId": steam_appid,
                                                "lastChecked": chrono::Utc::now().to_rfc3339(),
                                            }),
                                        );
                                        meta_changed.store(true, Ordering::Relaxed);
                                    }
                                }
                            }
                        }
                    }
                    let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                    let pct = 8 + ((done as f64 / total_assets.max(1) as f64) * 90.0).round() as u64;
                    emit_import_progress(
                        &app,
                        &job_id,
                        json!({ "itemName": title_base, "phase": "checkingGame", "current": done, "total": total_assets, "percent": pct.min(98) }),
                    );
                    return;
                }
                Err(err) => {
                    if !catalog_playable {
                        // non-playable DLC/extras skipped cleanly
                    } else if is_no_achievements_error(&err) {
                        without_achievements.fetch_add(1, Ordering::Relaxed);
                        let product_id = fallback_id.clone();
                        let already_claimed = {
                            let mut g = claimed_products.lock().unwrap();
                            !g.insert(product_id.to_ascii_lowercase())
                        };
                        if (!already_claimed || existing_match.is_some())
                            && !product_id.is_empty()
                            && !is_app_blacklisted(&prefs, &product_id, "epic-official")
                        {
                            let display_name = existing_match
                                .as_ref()
                                .and_then(|c| json_str(c, &["displayName"]))
                                .map(str::to_string)
                                .unwrap_or_else(|| format!("{title_base} (Epic Official)"));
                            let stem_opt = existing_match
                                .as_ref()
                                .and_then(|c| json_str(c, &["name"]))
                                .map(str::to_string)
                                .or_else(|| {
                                    let base = sanitize_config_file_name(&display_name);
                                    if tombstones.contains(&base.to_ascii_lowercase()) {
                                        return None;
                                    }
                                    let mut guard = used_stems_lock.lock().unwrap();
                                    let mut candidate = base.clone();
                                    let mut suffix = 2;
                                    while guard.contains(&candidate.to_ascii_lowercase())
                                        || paths.write_configs_dir.join(format!("{candidate}.json")).exists()
                                    {
                                        candidate = format!("{base} {suffix}");
                                        suffix += 1;
                                    }
                                    guard.insert(candidate.to_ascii_lowercase());
                                    Some(candidate)
                                });
                            if let Some(stem) = stem_opt {
                                if let Ok((_next_val, changed, steam_appid)) = write_epic_no_achievements_fallback(
                                    &client,
                                    &paths,
                                    &asset,
                                    catalog_item.as_ref(),
                                    &title_base,
                                    &product_id,
                                    &stem,
                                    &account_id,
                                    existing_match.as_ref(),
                                    local_install.as_ref(),
                                    &steamdb_index,
                                )
                                .await
                                {
                                    if changed {
                                        if existing_match.is_some() {
                                            updated.fetch_add(1, Ordering::Relaxed);
                                        } else {
                                            created.fetch_add(1, Ordering::Relaxed);
                                        }
                                    } else {
                                        unchanged.fetch_add(1, Ordering::Relaxed);
                                    }
                                    if let Ok(mut st) = synced_stems.lock() {
                                        st.push(stem);
                                    }
                                    if !meta_key.is_empty() {
                                        if let Ok(mut g) = import_meta.lock() {
                                            g.insert(
                                                meta_key,
                                                json!({
                                                    "namespace": asset.namespace,
                                                    "catalogItemId": asset.catalog_item_id,
                                                    "productId": product_id,
                                                    "appName": asset.app_name,
                                                    "title": title_base,
                                                    "status": "no-achievements",
                                                    "reason": err,
                                                    "imported": true,
                                                    "steamAppId": steam_appid,
                                                    "lastChecked": chrono::Utc::now().to_rfc3339(),
                                                }),
                                            );
                                            meta_changed.store(true, Ordering::Relaxed);
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        failed.fetch_add(1, Ordering::Relaxed);
                    }
                    let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                    let pct = 8 + ((done as f64 / total_assets.max(1) as f64) * 90.0).round() as u64;
                    emit_import_progress(
                        &app,
                        &job_id,
                        json!({ "itemName": title_base, "phase": "checkingGame", "current": done, "total": total_assets, "percent": pct.min(98) }),
                    );
                    return;
                }
            };

            let product_id = first_non_empty_str(&[
                (!schema.product_id.is_empty()).then_some(schema.product_id.as_str()),
                (!asset.product_id.is_empty()).then_some(asset.product_id.as_str()),
                Some(asset.namespace.as_str()),
            ]);

            // Prevent duplicate DLC/edition configs claiming the same Epic productId concurrently.
            let already_claimed = {
                let mut g = claimed_products.lock().unwrap();
                !g.insert(product_id.to_ascii_lowercase())
            };
            if already_claimed && existing_match.is_none() {
                let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                let pct = 8 + ((done as f64 / total_assets.max(1) as f64) * 90.0).round() as u64;
                emit_import_progress(
                    &app,
                    &job_id,
                    json!({ "itemName": title_base, "phase": "checkingGame", "current": done, "total": total_assets, "percent": pct.min(98) }),
                );
                return;
            }

            if let Ok(mut g) = import_meta.lock() {
                if !meta_key.is_empty() && g.remove(&meta_key).is_some() {
                    meta_changed.store(true, Ordering::Relaxed);
                }
            }

            let schema_dir = schema_root.join(sanitize_file_segment(&product_id));
            let (_ach_count, schema_changed) =
                match write_epic_official_schema(&client, &product_id, &schema_dir, &schema).await {
                    Ok(res) => res,
                    Err(_) => {
                        failed.fetch_add(1, Ordering::Relaxed);
                        let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                        let pct = 8 + ((done as f64 / total_assets.max(1) as f64) * 90.0).round() as u64;
                        emit_import_progress(
                            &app,
                            &job_id,
                            json!({ "itemName": title_base, "phase": "checkingGame", "current": done, "total": total_assets, "percent": pct.min(98) }),
                        );
                        return;
                    }
                };

            let resolved_slug = first_non_empty_str(&[
                (!catalog_slug.is_empty()).then_some(catalog_slug.as_str()),
                (!asset.store_slug.is_empty()).then_some(asset.store_slug.as_str()),
            ]);
            let _ = cache_epic_store_images(
                &client,
                &paths,
                &product_id,
                catalog_item.as_ref(),
                &resolved_slug,
            )
            .await;

            let display_name = existing_match
                .as_ref()
                .and_then(|c| json_str(c, &["displayName"]))
                .map(str::to_string)
                .unwrap_or_else(|| format!("{title_base} (Epic Official)"));

            let stem = existing_match
                .as_ref()
                .and_then(|c| json_str(c, &["name"]))
                .map(str::to_string)
                .unwrap_or_else(|| {
                    let base = sanitize_config_file_name(&display_name);
                    let mut guard = used_stems_lock.lock().unwrap();
                    let mut candidate = base.clone();
                    let mut suffix = 2;
                    while guard.contains(&candidate.to_ascii_lowercase())
                        || paths.write_configs_dir.join(format!("{candidate}.json")).exists()
                    {
                        candidate = format!("{base} {suffix}");
                        suffix += 1;
                    }
                    guard.insert(candidate.to_ascii_lowercase());
                    candidate
                });

            let config_file_path = paths.write_configs_dir.join(format!("{stem}.json"));
            let prev_obj = existing_match
                .as_ref()
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();

            let mut next_obj = prev_obj.clone();
            next_obj.insert("name".to_string(), json!(stem));
            next_obj.insert("displayName".to_string(), json!(display_name));
            next_obj.insert("appid".to_string(), json!(product_id));
            next_obj.insert("platform".to_string(), json!("epic-official"));
            next_obj.insert("epic_product_id".to_string(), json!(product_id));
            next_obj.insert("epic_namespace".to_string(), json!(asset.namespace));
            next_obj.insert(
                "epic_catalog_item_id".to_string(),
                json!(first_non_empty_str(&[
                    (!asset.catalog_item_id.is_empty()).then_some(asset.catalog_item_id.as_str()),
                    prev_obj.get("epic_catalog_item_id").and_then(Value::as_str),
                ])),
            );
            next_obj.insert(
                "epic_app_name".to_string(),
                json!(first_non_empty_str(&[
                    (!asset.app_name.is_empty()).then_some(asset.app_name.as_str()),
                    prev_obj.get("epic_app_name").and_then(Value::as_str),
                ])),
            );
            next_obj.insert(
                "epic_account_id".to_string(),
                json!(first_non_empty_str(&[
                    (!account_id.is_empty()).then_some(account_id.as_str()),
                    prev_obj.get("epic_account_id").and_then(Value::as_str),
                ])),
            );
            next_obj.insert(
                "epic_store_slug".to_string(),
                json!(first_non_empty_str(&[
                    (!catalog_slug.is_empty()).then_some(catalog_slug.as_str()),
                    (!asset.store_slug.is_empty()).then_some(asset.store_slug.as_str()),
                    prev_obj.get("epic_store_slug").and_then(Value::as_str),
                ])),
            );
            next_obj.insert("config_path".to_string(), json!(schema_dir.to_string_lossy()));
            next_obj.insert(
                "save_path".to_string(),
                json!(first_non_empty_str(&[
                    prev_obj.get("save_path").and_then(Value::as_str),
                    local_install.as_ref().map(|l| l.install_location.as_str()),
                ])),
            );
            next_obj.insert(
                "executable".to_string(),
                json!(first_non_empty_str(&[
                    prev_obj.get("executable").and_then(Value::as_str),
                    local_install.as_ref().map(|l| l.executable_path.as_str()),
                ])),
            );
            next_obj.insert(
                "arguments".to_string(),
                json!(first_non_empty_str(&[
                    prev_obj.get("arguments").and_then(Value::as_str),
                    local_install.as_ref().map(|l| l.additional_args.as_str()),
                ])),
            );
            next_obj.insert(
                "process_name".to_string(),
                json!(first_non_empty_str(&[
                    prev_obj.get("process_name").and_then(Value::as_str),
                    local_install.as_ref().map(|l| l.process_name.as_str()),
                ])),
            );

            let next_val = Value::Object(next_obj);
            let config_changed = existing_match.as_ref() != Some(&next_val) || !config_file_path.is_file();
            if config_changed || schema_changed {
                if atomic_write_json(&config_file_path, &next_val).is_err() {
                    failed.fetch_add(1, Ordering::Relaxed);
                } else if existing_match.is_some() {
                    updated.fetch_add(1, Ordering::Relaxed);
                } else {
                    created.fetch_add(1, Ordering::Relaxed);
                }
            } else {
                unchanged.fetch_add(1, Ordering::Relaxed);
            }

            let schema_rows = read_json_safe(&schema_dir.join("achievements.json"))
                .and_then(|v| v.as_array().cloned())
                .unwrap_or_default();
            // Seed ach_cache immediately per game so achievements & unlock % appear without waiting for the entire batch.
            let _ = sync_epic_achievements_for_config(&paths, &prefs, &next_val, &schema_rows).await;
            if let Ok(mut st) = synced_stems.lock() {
                st.push(stem.clone());
            }

            let now = now_ms();
            let prev_emit = last_configs_emit_ms.load(Ordering::Relaxed);
            if now.saturating_sub(prev_emit) >= 1500
                && last_configs_emit_ms
                    .compare_exchange(prev_emit, now, Ordering::SeqCst, Ordering::Relaxed)
                    .is_ok()
            {
                let _ = app.emit("configs:changed", json!({ "source": "epic-official-import-partial" }));
            }

            let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
            let pct = 8 + ((done as f64 / total_assets.max(1) as f64) * 90.0).round() as u64;
            emit_import_progress(
                &app,
                &job_id,
                json!({ "itemName": title_base, "phase": "checkingGame", "current": done, "total": total_assets, "percent": pct.min(98) }),
            );
        }));
    }

    for h in handles {
        let _ = h.await;
    }

    if meta_changed.load(Ordering::Relaxed) {
        if let Ok(g) = import_meta.lock() {
            let payload = json!({
                "version": 1,
                "updatedAt": chrono::Utc::now().to_rfc3339(),
                "noAchievements": *g,
            });
            let _ = atomic_write_json(&meta_path, &payload);
        }
    }

    // Update dashboard summary entries on disk for synced Epic configs immediately.
    let stems = synced_stems.lock().map(|g| g.clone()).unwrap_or_default();
    if !stems.is_empty() {
        let _ = crate::commands::dashboard::refresh_summary_entries_on_disk(&paths, &prefs, &stems);
    }

    let c_cnt = created.load(Ordering::Relaxed);
    let u_cnt = updated.load(Ordering::Relaxed);
    let s_cnt = unchanged.load(Ordering::Relaxed);
    let w_cnt = without_achievements.load(Ordering::Relaxed);
    let b_cnt = blacklisted_skipped.load(Ordering::Relaxed);
    let f_cnt = failed.load(Ordering::Relaxed);

    let all_failed = f_cnt > 0 && f_cnt as usize >= total_assets;
    let partial = f_cnt > 0 && !all_failed;

    let _ = app.emit("configs:changed", json!({ "source": "epic-official-import" }));
    let _ = app.emit(
        "epic-official:background-ready",
        json!({ "reason": "import-library", "synced": stems.len(), "changed": c_cnt + u_cnt }),
    );
    let _ = app.emit(
        "generation:progress:end",
        json!({
            "id": job_id,
            "kind": "epic-official-import",
            "status": if all_failed { "failed" } else if partial { "partial" } else { "success" },
            "phase": if all_failed { "failed" } else { "completed" },
            "failed": f_cnt,
            "current": total_assets,
            "total": total_assets,
            "percent": 100,
        }),
    );

    Ok(json!({
        "success": !all_failed,
        "partial": partial,
        "accountId": account_id,
        "totalAssets": total_assets,
        "created": c_cnt,
        "updated": u_cnt,
        "skippedUnchanged": s_cnt,
        "withoutAchievements": w_cnt,
        "blacklistedSkipped": b_cnt,
        "failed": f_cnt,
    }))
}

#[tauri::command]
pub async fn resolve_epic_store_url(input: Value) -> Result<Value, String> {
    let explicit_slug = normalize_epic_store_slug(&first_non_empty_str(&[
        input.get("epic_store_slug").and_then(Value::as_str),
        input.get("epicStoreSlug").and_then(Value::as_str),
        input.get("slug").and_then(Value::as_str),
    ]));
    if !explicit_slug.is_empty() {
        return Ok(json!(format!("https://store.epicgames.com/en-US/p/{explicit_slug}")));
    }

    let candidates: Vec<String> = ["epic_app_name", "epic_catalog_item_id", "epic_namespace", "epic_product_id", "appid"]
        .iter()
        .filter_map(|k| input.get(*k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string))
        .collect();
    if candidates.is_empty() {
        return Ok(Value::Null);
    }

    let client = build_http_client(15)?;
    let Ok(res) = client.get(EPIC_PRODUCT_MAPPING_URL).send().await else {
        return Ok(Value::Null);
    };
    if !res.status().is_success() {
        return Ok(Value::Null);
    }
    let map: Value = res.json().await.unwrap_or(Value::Null);
    if let Some(obj) = map.as_object() {
        for cand in candidates {
            if let Some(slug) = obj
                .get(&cand)
                .or_else(|| obj.get(&cand.to_ascii_lowercase()))
                .and_then(Value::as_str)
            {
                let clean = normalize_epic_store_slug(slug);
                if !clean.is_empty() {
                    return Ok(json!(format!("https://store.epicgames.com/en-US/p/{clean}")));
                }
            }
        }
    }
    Ok(Value::Null)
}

fn extract_epic_savesync_files(payload: &Value) -> Vec<(String, String)> {
    let Some(files) = payload.get("files").and_then(Value::as_object) else {
        return Vec::new();
    };
    let mut out: Vec<(String, String)> = files
        .iter()
        .filter_map(|(name, meta)| {
            let link = meta.get("readLink").and_then(Value::as_str)?.trim();
            if link.is_empty() {
                None
            } else {
                Some((name.clone(), link.to_string()))
            }
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

fn find_legendary_exe() -> Option<PathBuf> {
    if let Some(path_env) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let cand = dir.join("legendary.exe");
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    if let Some(local_app) = dirs::data_local_dir() {
        for cand in [
            local_app.join("Programs").join("Heroic").join("resources").join("app.asar.unpacked").join("build").join("bin").join("x64").join("win32").join("legendary.exe"),
            local_app.join("legendary").join("legendary.exe"),
        ] {
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
}

async fn fetch_epic_savesync_listing(
    client: &Client,
    paths: &AppPaths,
    account_id: &str,
    app_name: &str,
    manifests: bool,
) -> Result<Value, String> {
    let suffix = if manifests { "manifests/" } else { "" };
    let url = format!("{EPIC_DATASTORAGE_SAVESYNC_BASE}/{account_id}/{app_name}/{suffix}");
    for force_refresh in [false, true] {
        let token = ensure_epic_access_token(client, paths, force_refresh).await?;
        let access = token
            .get("access_token")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if access.is_empty() {
            return Err("epic-token-missing".to_string());
        }
        let resp = client
            .get(&url)
            .header("Authorization", format!("bearer {access}"))
            .send()
            .await
            .map_err(|e| format!("Epic cloud save lookup failed: {e}"))?;
        let status = resp.status();
        if matches!(status.as_u16(), 401 | 403) && !force_refresh {
            continue;
        }
        if status.as_u16() == 404 {
            return Ok(json!({ "files": {} }));
        }
        if !status.is_success() {
            return Err(format!("Epic cloud save HTTP {}", status.as_u16()));
        }
        return resp
            .json::<Value>()
            .await
            .map_err(|e| format!("Invalid Epic cloud save listing: {e}"));
    }
    Err("Epic authentication rejected cloud save request.".to_string())
}

#[tauri::command]
pub async fn epic_official_pull_cloud_saves(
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
    let cfg = match crate::commands::configs::find_config_by_name(&paths, &prefs, &config_name) {
        Ok(c) => c,
        Err(err) => return Ok(json!({ "ok": false, "error": err })),
    };

    let epic_app_name = cfg
        .get("epic_app_name")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    if epic_app_name.is_empty() {
        return Ok(json!({ "ok": false, "error": "Game is missing Epic app metadata." }));
    }

    let client = build_http_client(30)?;
    let token_val = match ensure_epic_access_token(&client, &paths, false).await {
        Ok(t) => t,
        Err(err) => {
            return Ok(json!({
                "ok": false,
                "needsAuth": true,
                "error": if err.contains("missing") {
                    "Connect Epic Games in Settings -> Accounts first."
                } else {
                    "Epic sign-in expired. Reconnect Epic Games in Settings."
                }
            }));
        }
    };

    let account_id = normalize_epic_account_id(
        cfg.get("epic_account_id")
            .and_then(Value::as_str)
            .or_else(|| token_val.get("account_id").and_then(Value::as_str)),
    );
    if account_id.is_empty() {
        return Ok(json!({ "ok": false, "needsAuth": true, "error": "Epic account ID not found." }));
    }

    let listing = fetch_epic_savesync_listing(&client, &paths, &account_id, &epic_app_name, false).await?;
    let all_entries = extract_epic_savesync_files(&listing);
    let direct_files: Vec<(String, String)> = all_entries
        .iter()
        .filter(|(rel, _)| !rel.ends_with(".manifest") && !rel.ends_with(".manifest.tmp"))
        .cloned()
        .collect();

    let safe_folder = sanitize_file_segment(&epic_app_name);
    let staging_dir = paths
        .write_user_data_dir
        .join("cloud-saves")
        .join("epic")
        .join(if safe_folder.is_empty() { "epic-game" } else { &safe_folder });

    let mut downloaded = 0usize;
    if !direct_files.is_empty() {
        fs::create_dir_all(&staging_dir).map_err(|e| format!("Failed to prepare save staging dir: {e}"))?;
        for (rel_raw, url) in &direct_files {
            let trimmed_rel = rel_raw
                .strip_prefix(&format!("{epic_app_name}/"))
                .unwrap_or(rel_raw.as_str());
            let Some(rel_path) = crate::commands::save_backups::sanitize_cloud_relative_path(trimmed_rel) else {
                continue;
            };
            let dest = staging_dir.join(rel_path);
            let bytes = client
                .get(url)
                .send()
                .await
                .map_err(|e| format!("Failed downloading Epic cloud save file: {e}"))?
                .bytes()
                .await
                .map_err(|e| format!("Failed reading Epic cloud save bytes: {e}"))?;
            atomic_write_bytes(&dest, &bytes)
                .map_err(|e| format!("Failed writing staged save file: {e}"))?;
            downloaded += 1;
        }
    } else {
        let manifests_listing = if all_entries.is_empty() {
            fetch_epic_savesync_listing(&client, &paths, &account_id, &epic_app_name, true).await?
        } else {
            listing
        };
        let manifest_entries = extract_epic_savesync_files(&manifests_listing);
        if manifest_entries.is_empty() {
            return Ok(json!({
                "ok": false,
                "error": "No Epic Cloud saves found for this game on your account."
            }));
        }
        let Some(legendary_exe) = find_legendary_exe() else {
            return Ok(json!({
                "ok": false,
                "manifestOnly": true,
                "error": "Epic stores this game's cloud saves as compressed Launcher manifests. Sync the game once via Epic Games Launcher or install legendary CLI to unpack them locally."
            }));
        };
        fs::create_dir_all(&staging_dir).map_err(|e| format!("Failed to create staging dir: {e}"))?;
        let app_clone = epic_app_name.clone();
        let stage_clone = staging_dir.clone();
        let status_res = tokio::task::spawn_blocking(move || -> Result<(), String> {
            let mut cmd = std::process::Command::new(&legendary_exe);
            cmd.args(["download-saves", &app_clone, "--save-path"])
                .arg(&stage_clone)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::piped());
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000);
            }
            let out = cmd.output().map_err(|e| format!("Failed to run legendary: {e}"))?;
            if out.status.success() {
                Ok(())
            } else {
                Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
            }
        })
        .await
        .map_err(|e| e.to_string())?;
        if let Err(err) = status_res {
            return Ok(json!({ "ok": false, "error": format!("legendary download-saves failed: {err}") }));
        }
        downloaded = fs::read_dir(&staging_dir).map(|r| r.count()).unwrap_or(0);
    }

    if downloaded == 0 {
        return Ok(json!({ "ok": false, "error": "No usable save files were downloaded from Epic Cloud." }));
    }

    let app_for_sync = app.clone();
    let cfg_clone = cfg.clone();
    let sync_res = tokio::task::spawn_blocking(move || {
        crate::commands::save_backups::backup_cloud_pull_and_sync(
            &app_for_sync,
            &paths,
            &prefs,
            &cfg_clone,
            &staging_dir,
            "cloud-pull",
            "Epic Cloud Sync",
        )
    })
    .await
    .map_err(|e| e.to_string())?;

    match sync_res {
        Ok(entry) => Ok(json!({
            "ok": true,
            "provider": "epic",
            "filesDownloaded": downloaded,
            "entry": entry,
        })),
        Err(err) => Ok(json!({ "ok": false, "error": err })),
    }
}

#[tauri::command]
pub fn open_external_url(url: String) -> Value {
    let Ok(parsed) = Url::parse(url.trim()) else {
        return json!({ "success": false, "error": "Invalid URL" });
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return json!({ "success": false, "error": "Unsupported URL scheme" });
    }
    #[cfg(target_os = "windows")]
    {
        match std::process::Command::new("explorer.exe").arg(parsed.as_str()).spawn() {
            Ok(_) => json!({ "success": true }),
            Err(e) => json!({ "success": false, "error": e.to_string() }),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        json!({ "success": false, "error": "Unsupported platform" })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_token_encrypt_decrypt_roundtrip() {
        let payload = json!({
            "access_token": "tok_abc123",
            "refresh_token": "ref_xyz789",
            "account_id": "0123456789abcdef0123456789abcdef",
            "displayName": "TestUser",
            "expires_in": 7200
        });
        let normalized = normalize_token_lifetimes(payload);
        let encrypted = encrypt_tokens(&normalized, DEFAULT_EPIC_TOKEN_SECRET).unwrap();
        let envelope: Value = serde_json::from_slice(&encrypted).unwrap();
        #[cfg(target_os = "windows")]
        assert_eq!(envelope["v"], 2);
        #[cfg(not(target_os = "windows"))]
        assert_eq!(envelope["v"], 1);
        assert!(!String::from_utf8_lossy(&encrypted).contains("tok_abc123"));
        let decrypted = decrypt_tokens(&encrypted, DEFAULT_EPIC_TOKEN_SECRET).unwrap();
        assert_eq!(decrypted["access_token"], "tok_abc123");
        assert_eq!(decrypted["account_id"], "0123456789abcdef0123456789abcdef");
        assert!(decrypted["expires_at"].as_u64().unwrap_or(0) > 0);
    }

    #[test]
    fn test_legacy_v1_tokens_still_decrypt() {
        let payload = json!({
            "access_token": "legacy_tok",
            "refresh_token": "legacy_ref",
        });
        let encrypted = encrypt_tokens_v1(&payload, "legacy-secret").unwrap();
        let envelope: Value = serde_json::from_slice(&encrypted).unwrap();
        assert_eq!(envelope["v"], 1);
        let decrypted = decrypt_tokens(&encrypted, "legacy-secret").unwrap();
        assert_eq!(decrypted["access_token"], "legacy_tok");
        assert_eq!(decrypted["refresh_token"], "legacy_ref");
    }

    #[test]
    fn test_extract_auth_result_filters_third_party_urls() {
        let cfg = get_epic_auth_config();
        // Third-party OAuth callback (not epic redirect) must NOT be hijacked prematurely
        let google_url = Url::parse("https://accounts.google.com/o/oauth2/auth?code=12345678901234567890abcd").unwrap();
        assert!(extract_auth_result_from_url(&google_url, &cfg).is_none());

        // Synthetic bridge callback must resolve code
        let callback_url = Url::parse("https://epic-auth-callback.localhost/?code=abcd1234567890abcdef1234").unwrap();
        assert_eq!(
            extract_auth_result_from_url(&callback_url, &cfg).unwrap().unwrap(),
            "abcd1234567890abcdef1234"
        );

        // Launcher authorized redirect resolves code
        let launcher_url = Url::parse("https://localhost/launcher/authorized?code=abcd1234567890abcdef5678").unwrap();
        assert_eq!(
            extract_auth_result_from_url(&launcher_url, &cfg).unwrap().unwrap(),
            "abcd1234567890abcdef5678"
        );
    }

    #[test]
    fn test_merge_epic_import_assets_deduplicates_and_fills_fields() {
        let entries = vec![
            EpicAsset {
                namespace: "ns1".to_string(),
                catalog_item_id: "cat1".to_string(),
                app_name: "".to_string(),
                product_id: "".to_string(),
                title: "Alan Wake".to_string(),
                store_slug: "".to_string(),
                status: "ACTIVE".to_string(),
                active: true,
            },
            EpicAsset {
                namespace: "ns1".to_string(),
                catalog_item_id: "cat1".to_string(),
                app_name: "app_aw".to_string(),
                product_id: "prod_aw".to_string(),
                title: "".to_string(),
                store_slug: "alan-wake".to_string(),
                status: "".to_string(),
                active: true,
            },
        ];
        let merged = merge_epic_import_assets(entries);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].app_name, "app_aw");
        assert_eq!(merged[0].product_id, "prod_aw");
        assert_eq!(merged[0].store_slug, "alan-wake");
    }

    #[test]
    fn test_build_epic_official_snapshot_maps_schema_and_unlocks() {
        let schema = vec![
            json!({ "name": "ACH_ONE" }),
            json!({ "name": "ACH_TWO" }),
        ];
        let rows = vec![json!({
            "playerAchievement": {
                "achievementName": "ACH_ONE",
                "unlocked": true,
                "unlockDate": "2026-01-15T12:30:00Z"
            }
        })];
        let snap = build_epic_official_snapshot(&rows, &schema);
        assert_eq!(snap["ACH_ONE"]["earned"], true);
        assert!(snap["ACH_ONE"]["earned_time"].as_u64().unwrap() > 0);
        assert_eq!(snap["ACH_TWO"]["earned"], false);
        assert_eq!(snap["ACH_TWO"]["earned_time"], 0);
    }

    #[test]
    fn test_preserve_epic_earned_from_existing_prevents_regression() {
        let mut next = Map::new();
        next.insert("ACH_ONE".to_string(), json!({ "earned": false, "earned_time": 0 }));
        next.insert("ACH_TWO".to_string(), json!({ "earned": true, "earned_time": 0 }));

        let mut prev = Map::new();
        prev.insert("ACH_ONE".to_string(), json!({ "earned": true, "earned_time": 1752924886890u64 }));
        prev.insert("ACH_TWO".to_string(), json!({ "earned": true, "earned_time": 1752952702651u64 }));

        let merged = preserve_epic_earned_from_existing(next, &prev);
        assert_eq!(merged["ACH_ONE"]["earned"], true);
        assert_eq!(merged["ACH_ONE"]["earned_time"], 1752924886890u64);
        assert_eq!(merged["ACH_TWO"]["earned"], true);
        assert_eq!(merged["ACH_TWO"]["earned_time"], 1752952702651u64);
    }

    #[test]
    fn test_parse_epic_playtime_map_converts_seconds_to_ms() {
        let raw = json!([
            { "artifactId": "d36336f190094951873ed6138ac208d8", "totalTime": 170170 },
            { "artifactId": "Sugar", "totalTime": 1108 },
            { "artifactId": "ZeroTime", "totalTime": 0 }
        ]);
        let parsed = parse_epic_playtime_map(&raw);
        assert_eq!(parsed.get("d36336f190094951873ed6138ac208d8"), Some(&170_170_000));
        assert_eq!(parsed.get("sugar"), Some(&1_108_000));
        assert!(!parsed.contains_key("zerotime"));
    }

    #[test]
    fn test_normalize_title_and_steamdb_lookup() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let paths = crate::paths::resolve_app_paths(root.join("res"), root.join("roaming"), false);
        std::fs::create_dir_all(&paths.read_user_data_dir).unwrap();
        std::fs::write(
            paths.read_user_data_dir.join("steamdb.json"),
            r#"[
                {"appid":48000,"name":"LIMBO"},
                {"appid":3270520,"name":"Limbo"},
                {"appid":1252330,"name":"DEATHLOOP"},
                {"appid":289070,"name":"Sid Meier’s Civilization® VI"}
            ]"#,
        )
        .unwrap();

        let index = super::load_steamdb_title_index(&paths);
        assert_eq!(index.get(&super::normalize_title_for_steam_match("Limbo")), Some(&"48000".to_string()));
        assert_eq!(index.get(&super::normalize_title_for_steam_match("DEATHLOOP")), Some(&"1252330".to_string()));
        assert_eq!(
            index.get(&super::normalize_title_for_steam_match("Sid Meier's Civilization VI")),
            Some(&"289070".to_string())
        );
    }

    #[test]
    fn test_extract_epic_savesync_files_filters_and_sorts() {
        let payload = json!({
            "files": {
                "Slot2/save.sav": { "readLink": "https://cdn.example/s2" },
                "EmptyLink.sav": { "readLink": "   " },
                "Slot1/save.sav": { "readLink": "https://cdn.example/s1" }
            }
        });
        let extracted = super::extract_epic_savesync_files(&payload);
        assert_eq!(
            extracted,
            vec![
                ("Slot1/save.sav".to_string(), "https://cdn.example/s1".to_string()),
                ("Slot2/save.sav".to_string(), "https://cdn.example/s2".to_string()),
            ]
        );
    }
}
