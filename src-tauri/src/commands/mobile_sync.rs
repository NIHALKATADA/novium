use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{DateTime, SecondsFormat, TimeZone, Utc};
use rand::RngCore;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::app_state::AppState;
use crate::commands::achievements::{read_achievement_data, read_saved_achievements};
use crate::commands::configs::{find_config_by_name, load_configs_from};
use crate::commands::dashboard::refresh_summary_entries_on_disk;
use crate::commands::system_data::append_app_log;
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;

const SNAPSHOT_SCHEMA: &str = "novium.sync.v1";
const DRIVE_FILE_NAME: &str = "novium-sync.json";
const GOOGLE_USERINFO_URL: &str = "https://www.googleapis.com/oauth2/v3/userinfo";
const GOOGLE_REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const DRIVE_FILES_URL: &str = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_URL: &str = "https://www.googleapis.com/upload/drive/v3/files";
const AUTH_FILE_NAME: &str = "google-drive-auth.json";
const THUMB_CACHE_FILE_NAME: &str = "mobile-sync-thumbs.json";
const AUTH_MODE_BROKER: &str = "broker";
const OAUTH_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_REMOTE_SNAPSHOT_BYTES: usize = 16 * 1024 * 1024;

static SYNC_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
static CONNECT_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

fn sync_mutex() -> &'static tokio::sync::Mutex<()> {
    SYNC_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn normalize_broker_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return None;
    }
    let parsed = url::Url::parse(trimmed).ok()?;
    let host = parsed.host_str()?;
    let allowed_scheme = match parsed.scheme() {
        "https" => !host.is_empty(),
        "http" => host == "127.0.0.1",
        _ => false,
    };
    if !allowed_scheme || !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return None;
    }
    Some(trimmed.to_string())
}

fn resolve_auth_broker_url() -> Option<String> {
    if let Ok(env_val) = std::env::var("NOVIUM_AUTH_BROKER_URL") {
        if let Some(url) = normalize_broker_url(&env_val) {
            return Some(url);
        }
    }
    if let Some(baked) = option_env!("NOVIUM_AUTH_BROKER_URL") {
        if let Some(url) = normalize_broker_url(baked) {
            return Some(url);
        }
    }
    None
}

#[derive(Debug, Clone, Default)]
struct DriveAuth {
    auth_mode: String,
    access_token: String,
    refresh_token: String,
    expires_at_ms: u64,
    email: String,
    connected_at_ms: u64,
    last_sync_at_ms: u64,
    last_sync_ok: Option<bool>,
    last_sync_message: String,
    games_count: u64,
    sync_file_id: String,
    last_payload_hash: String,
    last_remote_modified_ms: u64,
    last_remote_md5: String,
    last_local_fingerprint: String,
}

impl DriveAuth {
    fn is_connected(&self) -> bool {
        !self.refresh_token.is_empty() || !self.access_token.is_empty()
    }

    fn needs_reconnect(&self) -> bool {
        self.is_connected() && self.auth_mode != AUTH_MODE_BROKER
    }

    fn from_value(v: &Value) -> Self {
        let s = |key: &str| {
            v.get(key)
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string()
        };
        let n = |key: &str| v.get(key).and_then(value_as_u64).unwrap_or(0);
        Self {
            auth_mode: s("authMode"),
            access_token: s("accessToken"),
            refresh_token: s("refreshToken"),
            expires_at_ms: n("expiresAt"),
            email: s("email"),
            connected_at_ms: n("connectedAt"),
            last_sync_at_ms: n("lastSyncAt"),
            last_sync_ok: v.get("lastSyncOk").and_then(Value::as_bool),
            last_sync_message: s("lastSyncMessage"),
            games_count: n("lastGameCount"),
            sync_file_id: s("syncFileId"),
            last_payload_hash: s("lastPayloadHash"),
            last_remote_modified_ms: n("lastRemoteModifiedMs"),
            last_remote_md5: s("lastRemoteMd5"),
            last_local_fingerprint: s("lastLocalFingerprint"),
        }
    }

    fn to_value(&self) -> Value {
        json!({
            "authMode": self.auth_mode,
            "accessToken": self.access_token,
            "refreshToken": self.refresh_token,
            "expiresAt": self.expires_at_ms,
            "email": self.email,
            "connectedAt": self.connected_at_ms,
            "lastSyncAt": self.last_sync_at_ms,
            "lastSyncOk": self.last_sync_ok,
            "lastSyncMessage": self.last_sync_message,
            "lastGameCount": self.games_count,
            "syncFileId": self.sync_file_id,
            "lastPayloadHash": self.last_payload_hash,
            "lastRemoteModifiedMs": self.last_remote_modified_ms,
            "lastRemoteMd5": self.last_remote_md5,
            "lastLocalFingerprint": self.last_local_fingerprint,
        })
    }
}

fn auth_path(paths: &AppPaths) -> PathBuf {
    paths.write_user_data_dir.join(AUTH_FILE_NAME)
}

fn load_auth(paths: &AppPaths) -> Option<DriveAuth> {
    let bytes = std::fs::read(auth_path(paths)).ok()?;
    let secret = crate::commands::epic::token_secret();
    if let Ok(value) = crate::commands::epic::decrypt_tokens(&bytes, &secret) {
        return Some(DriveAuth::from_value(&value));
    }
    // Legacy plaintext fallback: log a warning and immediately upgrade to DPAPI-encrypted storage.
    let value = serde_json::from_slice::<Value>(&bytes).ok()?;
    let auth = DriveAuth::from_value(&value);
    append_app_log(
        &paths.logs_dir,
        "WARN",
        "Migrating legacy plaintext google-drive-auth.json to encrypted storage.",
    );
    let _ = save_auth(paths, &auth);
    Some(auth)
}

fn save_auth(paths: &AppPaths, auth: &DriveAuth) -> Result<(), String> {
    let secret = crate::commands::epic::token_secret();
    let encrypted = crate::commands::epic::encrypt_tokens(&auth.to_value(), &secret)?;
    crate::commands::epic::atomic_write_bytes(&auth_path(paths), &encrypted)
        .map_err(|e| format!("Failed to save Google Drive credentials: {e}"))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn ms_to_iso(ms: u64) -> String {
    Utc.timestamp_millis_opt(ms as i64)
        .single()
        .map(|dt| dt.to_rfc3339_opts(SecondsFormat::Millis, true))
        .unwrap_or_else(|| "1970-01-01T00:00:00.000Z".to_string())
}

fn ms_to_iso_opt(ms: u64) -> Value {
    if ms == 0 {
        Value::Null
    } else {
        Value::String(ms_to_iso(ms))
    }
}

fn status_json_with_broker(auth: Option<&DriveAuth>, broker_configured: bool) -> Value {
    match auth {
        Some(a) => {
            let connected = a.is_connected();
            let needs_reconnect = a.needs_reconnect();
            json!({
                "success": true,
                "connected": connected,
                "brokerConfigured": broker_configured,
                "needsReconnect": needs_reconnect,
                "email": if connected { Value::String(a.email.clone()) } else { Value::Null },
                "lastSyncAt": if connected { ms_to_iso_opt(a.last_sync_at_ms) } else { Value::Null },
                "lastSyncOk": if connected { json!(a.last_sync_ok) } else { Value::Null },
                "lastSyncMessage": if connected { Value::String(a.last_sync_message.clone()) } else { Value::String(String::new()) },
                "gamesCount": if connected { a.games_count } else { 0 },
            })
        }
        None => json!({
            "success": true,
            "connected": false,
            "brokerConfigured": broker_configured,
            "needsReconnect": false,
            "email": Value::Null,
            "lastSyncAt": Value::Null,
            "lastSyncOk": Value::Null,
            "lastSyncMessage": "",
            "gamesCount": 0,
        }),
    }
}

fn status_json(auth: Option<&DriveAuth>) -> Value {
    status_json_with_broker(auth, resolve_auth_broker_url().is_some())
}

// ---------------------------------------------------------------------------
// Snapshot building (novium.sync.v1, compatible with Novium Mobile)
// ---------------------------------------------------------------------------

fn value_as_u64(v: &Value) -> Option<u64> {
    match v {
        Value::Number(n) => n
            .as_u64()
            .or_else(|| n.as_f64().filter(|f| f.is_finite() && *f >= 0.0).map(|f| f.round() as u64)),
        Value::String(s) => {
            let t = s.trim();
            t.parse::<u64>()
                .ok()
                .or_else(|| t.parse::<f64>().ok().filter(|f| f.is_finite() && *f >= 0.0).map(|f| f.round() as u64))
        }
        _ => None,
    }
}

fn value_as_f64(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
}

fn value_as_bool(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_i64().is_some_and(|i| i != 0) || n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => matches!(
            s.trim().to_ascii_lowercase().as_str(),
            "true" | "1" | "yes"
        ),
        _ => false,
    }
}

fn parse_epoch_ms(v: &Value) -> Option<u64> {
    let raw = match v {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    if !raw.is_finite() || raw <= 0.0 {
        return None;
    }
    if raw > 100_000_000_000.0 {
        Some(raw.round() as u64)
    } else {
        Some((raw * 1000.0).round() as u64)
    }
}

fn parse_iso_or_epoch(v: Option<&Value>) -> Option<u64> {
    let v = v?;
    match v {
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                return None;
            }
            if let Ok(dt) = DateTime::parse_from_rfc3339(t) {
                return Some(dt.timestamp_millis().max(0) as u64);
            }
            parse_epoch_ms(v)
        }
        _ => parse_epoch_ms(v),
    }
}

fn normalize_title_key(value: &str) -> String {
    let lower = value.to_lowercase();
    let mut out = String::with_capacity(lower.len());
    let mut pending_space = false;
    for ch in lower.chars() {
        if ch.is_ascii_alphanumeric() {
            if pending_space && !out.is_empty() {
                out.push(' ');
            }
            out.push(ch);
            pending_space = false;
        } else {
            pending_space = true;
        }
    }
    out
}

fn humanize_achievement_id(id: &str) -> String {
    let mut spaced = String::with_capacity(id.len() + 8);
    let mut prev: Option<char> = None;
    for ch in id.chars() {
        if matches!(ch, '_' | '-' | '.') {
            spaced.push(' ');
            prev = Some(' ');
            continue;
        }
        if let Some(p) = prev {
            if (p.is_ascii_lowercase() || p.is_ascii_digit()) && ch.is_ascii_uppercase() {
                spaced.push(' ');
            }
        }
        spaced.push(ch);
        prev = Some(ch);
    }
    let collapsed = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = collapsed.chars();
    match chars.next() {
        Some(first) => {
            let mut out = String::new();
            out.extend(first.to_uppercase());
            out.push_str(chars.as_str());
            out
        }
        None => id.to_string(),
    }
}

fn platform_id(raw: &str) -> &'static str {
    let lc = raw.trim().to_ascii_lowercase();
    if lc.starts_with("steam") {
        "steam"
    } else if lc.starts_with("epic") {
        "epic"
    } else if lc.starts_with("playstation") || lc == "psn" {
        "playstation"
    } else if lc.starts_with("xbox") {
        "xbox"
    } else if lc.starts_with("nintendo") {
        "nintendo"
    } else if lc.contains("retro") {
        "retroachievements"
    } else if lc.contains("android") {
        "android"
    } else if lc.contains("emulator") {
        "emulator"
    } else if lc == "pc" || lc == "windows" {
        "pc"
    } else {
        "other"
    }
}

fn steam_portrait_cover_url(app_id: &str) -> Option<String> {
    let digits = app_id.trim();
    if !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()) {
        Some(format!(
            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{digits}/library_600x900.jpg"
        ))
    } else {
        None
    }
}

fn read_sidecar_map(paths: &AppPaths, file_name: &str) -> Map<String, Value> {
    let mut merged = Map::new();
    if paths.read_user_data_dir != paths.write_user_data_dir {
        if let Some(map) = read_json_safe(&paths.read_user_data_dir.join(file_name))
            .and_then(|v| v.as_object().cloned())
        {
            merged.extend(map);
        }
    }
    if let Some(map) = read_json_safe(&paths.write_user_data_dir.join(file_name))
        .and_then(|v| v.as_object().cloned())
    {
        merged.extend(map);
    }
    merged
}

fn read_dashboard_summary(paths: &AppPaths) -> Map<String, Value> {
    let extract = |dir: &Path| -> Option<Map<String, Value>> {
        let raw = read_json_safe(&dir.join("dashboard-summary.json"))?;
        let obj = raw.as_object()?;
        if let Some(entries) = obj.get("entries").and_then(Value::as_object) {
            Some(entries.clone())
        } else {
            Some(obj.clone())
        }
    };
    let mut merged = Map::new();
    if paths.read_user_data_dir != paths.write_user_data_dir {
        if let Some(map) = extract(&paths.read_user_data_dir) {
            merged.extend(map);
        }
    }
    if let Some(map) = extract(&paths.write_user_data_dir) {
        merged.extend(map);
    }
    merged
}

struct FinishedGamesIndex {
    raw: Vec<String>,
    exact_lower: HashSet<String>,
    normalized: HashSet<String>,
}

impl FinishedGamesIndex {
    fn from_prefs(prefs: &Value) -> Self {
        let mut raw = Vec::new();
        let mut exact_lower = HashSet::new();
        let mut normalized = HashSet::new();
        if let Some(items) = prefs.get("finishedGames").and_then(Value::as_array) {
            for item in items {
                let Some(s) = item.as_str() else {
                    continue;
                };
                let trimmed = s.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let lower = trimmed.to_lowercase();
                if exact_lower.insert(lower) {
                    raw.push(trimmed.to_string());
                }
                let norm = normalize_title_key(trimmed);
                if !norm.is_empty() {
                    normalized.insert(norm);
                }
            }
        }
        Self {
            raw,
            exact_lower,
            normalized,
        }
    }

    fn contains_any(&self, candidates: &[&str]) -> bool {
        if self.exact_lower.is_empty() && self.normalized.is_empty() {
            return false;
        }
        for candidate in candidates {
            let trimmed = candidate.trim();
            if trimmed.is_empty() {
                continue;
            }
            if self.exact_lower.contains(&trimmed.to_lowercase()) {
                return true;
            }
            let norm = normalize_title_key(trimmed);
            if !norm.is_empty() && self.normalized.contains(&norm) {
                return true;
            }
        }
        false
    }
}

fn push_unique_tag(tags: &mut Vec<String>, seen_tags: &mut HashSet<String>, raw: &str) {
    let t = raw.trim();
    if t.is_empty() || t.len() > 48 || tags.len() >= 4 {
        return;
    }
    if seen_tags.insert(t.to_ascii_lowercase()) {
        tags.push(t.to_string());
    }
}

fn read_game_details_metadata(cfg: &Value, schema_dir: Option<&Path>) -> (String, Vec<String>) {
    let mut developer = cfg
        .get("developer")
        .or_else(|| cfg.get("publisher"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let mut tags: Vec<String> = Vec::new();
    let mut seen_tags: HashSet<String> = HashSet::new();

    if let Some(arr) = cfg.get("tags").and_then(Value::as_array) {
        for item in arr {
            if let Some(s) = item.as_str() {
                push_unique_tag(&mut tags, &mut seen_tags, s);
            }
        }
    }

    let mut details_candidates: Vec<PathBuf> = Vec::new();
    if let Some(dir) = schema_dir {
        details_candidates.push(dir.join("game-details.json"));
    }
    if let Some(raw_cfg_path) = cfg.get("config_path").and_then(Value::as_str).map(str::trim) {
        if !raw_cfg_path.is_empty() {
            let p = PathBuf::from(raw_cfg_path);
            let dir = if p.is_file() {
                p.parent().map(Path::to_path_buf).unwrap_or(p)
            } else {
                p
            };
            let cand = dir.join("game-details.json");
            if !details_candidates.contains(&cand) {
                details_candidates.push(cand);
            }
        }
    }

    for cand in details_candidates {
        let Some(details) = read_json_safe(&cand) else {
            continue;
        };
        if developer.is_empty() {
            for key in ["developers", "publishers"] {
                if let Some(arr) = details.get(key).and_then(Value::as_array) {
                    if let Some(first) = arr
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::trim)
                        .find(|s| !s.is_empty())
                    {
                        developer = first.to_string();
                        break;
                    }
                }
            }
            if developer.is_empty() {
                for key in ["developer", "publisher"] {
                    if let Some(s) = details.get(key).and_then(Value::as_str).map(str::trim) {
                        if !s.is_empty() {
                            developer = s.to_string();
                            break;
                        }
                    }
                }
            }
        }
        if tags.is_empty() {
            if let Some(genres) = details.get("genres").and_then(Value::as_array) {
                for g in genres {
                    if let Some(s) = g.as_str() {
                        push_unique_tag(&mut tags, &mut seen_tags, s);
                    } else if let Some(s) = g
                        .get("description")
                        .or_else(|| g.get("name"))
                        .and_then(Value::as_str)
                    {
                        push_unique_tag(&mut tags, &mut seen_tags, s);
                    }
                }
            }
        }
        break;
    }

    (developer, tags)
}

struct NormalizedMapIndex<'a> {
    map: &'a Map<String, Value>,
    by_norm: HashMap<String, String>,
}

impl<'a> NormalizedMapIndex<'a> {
    fn new(map: &'a Map<String, Value>) -> Self {
        let mut by_norm = HashMap::with_capacity(map.len());
        for key in map.keys() {
            let norm = normalize_title_key(key);
            if !norm.is_empty() {
                by_norm.entry(norm).or_insert_with(|| key.clone());
            }
        }
        Self { map, by_norm }
    }

    fn find_key(&self, candidates: &[&str]) -> Option<String> {
        for candidate in candidates {
            let key = candidate.trim();
            if !key.is_empty() && self.map.contains_key(key) {
                return Some(key.to_string());
            }
        }
        for candidate in candidates {
            let needle = normalize_title_key(candidate);
            if !needle.is_empty() {
                if let Some(found) = self.by_norm.get(&needle) {
                    return Some(found.clone());
                }
            }
        }
        None
    }

    fn lookup(&self, candidates: &[&str]) -> Option<&'a Value> {
        let key = self.find_key(candidates)?;
        self.map.get(&key)
    }
}

#[derive(Debug, Clone)]
struct ThumbCacheEntry {
    mtime_ms: u64,
    size: u64,
    data_uri: String,
}

struct ThumbCache {
    path: PathBuf,
    entries: HashMap<String, ThumbCacheEntry>,
    dirty: bool,
}

impl ThumbCache {
    fn load(paths: &AppPaths) -> Self {
        let path = paths
            .write_user_data_dir
            .join("cache")
            .join(THUMB_CACHE_FILE_NAME);
        let mut entries = HashMap::new();
        if let Some(Value::Object(root)) = read_json_safe(&path) {
            for (k, v) in root {
                let Some(obj) = v.as_object() else {
                    continue;
                };
                let Some(mtime_ms) = obj.get("m").and_then(Value::as_u64) else {
                    continue;
                };
                let Some(size) = obj.get("s").and_then(Value::as_u64) else {
                    continue;
                };
                let Some(data_uri) = obj.get("d").and_then(Value::as_str) else {
                    continue;
                };
                if !data_uri.is_empty() {
                    entries.insert(
                        k,
                        ThumbCacheEntry {
                            mtime_ms,
                            size,
                            data_uri: data_uri.to_string(),
                        },
                    );
                }
            }
        }
        Self {
            path,
            entries,
            dirty: false,
        }
    }

    fn file_sig(path: &Path) -> Option<(u64, u64)> {
        let meta = std::fs::metadata(path).ok()?;
        let size = meta.len();
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        Some((mtime_ms, size))
    }

    fn get_or_encode<F>(&mut self, kind: &str, path: &Path, encode_fn: F) -> Option<String>
    where
        F: FnOnce(&Path) -> Option<String>,
    {
        let (mtime_ms, size) = Self::file_sig(path)?;
        let key = format!("{kind}:{}", path.to_string_lossy());
        if let Some(hit) = self.entries.get(&key) {
            if hit.mtime_ms == mtime_ms && hit.size == size {
                return Some(hit.data_uri.clone());
            }
        }
        let encoded = encode_fn(path)?;
        self.entries.insert(
            key,
            ThumbCacheEntry {
                mtime_ms,
                size,
                data_uri: encoded.clone(),
            },
        );
        self.dirty = true;
        Some(encoded)
    }

    fn save_if_dirty(&self) {
        if !self.dirty {
            return;
        }
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let mut obj = Map::with_capacity(self.entries.len());
        for (k, v) in &self.entries {
            obj.insert(
                k.clone(),
                json!({
                    "m": v.mtime_ms,
                    "s": v.size,
                    "d": v.data_uri,
                }),
            );
        }
        let _ = atomic_write_json(&self.path, &Value::Object(obj));
    }
}

fn find_map_key(map: &Map<String, Value>, candidates: &[&str]) -> Option<String> {
    for candidate in candidates {
        let key = candidate.trim();
        if key.is_empty() {
            continue;
        }
        if map.contains_key(key) {
            return Some(key.to_string());
        }
    }
    for candidate in candidates {
        let needle = normalize_title_key(candidate);
        if needle.is_empty() {
            continue;
        }
        if let Some((key, _)) = map.iter().find(|(k, _)| normalize_title_key(k) == needle) {
            return Some(key.clone());
        }
    }
    None
}

fn playtime_minutes_from_value(v: &Value) -> u64 {
    let ms = match v {
        Value::Object(map) => map
            .get("totalMs")
            .or_else(|| map.get("total_ms"))
            .or_else(|| map.get("ms"))
            .and_then(value_as_f64)
            .unwrap_or(0.0),
        other => value_as_f64(other).unwrap_or(0.0),
    };
    if !ms.is_finite() || ms <= 0.0 {
        return 0;
    }
    (ms / 60_000.0).round() as u64
}

fn localized_text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => {
            let trimmed = s.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        Value::Object(map) => {
            for key in ["english", "en", "en-US", "en_US"] {
                if let Some(text) = map.get(key).and_then(localized_text) {
                    return Some(text);
                }
            }
            map.values().find_map(localized_text)
        }
        Value::Array(items) => items.iter().find_map(localized_text),
        _ => None,
    }
}

#[derive(Debug, Clone)]
struct SchemaAchievement {
    id: String,
    name: String,
    description: String,
    hidden: bool,
    rarity: Option<f64>,
    icon: String,
    icon_gray: String,
    icon_url: String,
}

fn is_achievement_like(map: &Map<String, Value>) -> bool {
    ["name", "displayName", "display_name", "title", "description", "desc", "hidden"]
        .iter()
        .any(|key| map.contains_key(*key))
}

fn extract_schema_achievements(raw: &Value) -> Vec<SchemaAchievement> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    collect_schema_achievements(raw, None, &mut out, &mut seen);
    out
}

fn collect_schema_achievements(
    raw: &Value,
    fallback_id: Option<&str>,
    out: &mut Vec<SchemaAchievement>,
    seen: &mut HashSet<String>,
) {
    match raw {
        Value::Array(items) => {
            for item in items {
                collect_schema_item(item, None, out, seen);
            }
        }
        Value::Object(map) => {
            if let Some(nested) = map.get("achievements") {
                if nested.is_array() || nested.is_object() {
                    collect_schema_achievements(nested, fallback_id, out, seen);
                    return;
                }
            }
            if let Some(id) = fallback_id {
                collect_schema_item(raw, Some(id), out, seen);
            } else if is_achievement_like(map) {
                collect_schema_item(raw, None, out, seen);
            } else {
                for (key, value) in map {
                    if value.is_object() || value.is_string() || value.is_boolean() {
                        collect_schema_item(value, Some(key.as_str()), out, seen);
                    }
                }
            }
        }
        Value::String(s) => collect_schema_item(raw, Some(s.as_str()), out, seen),
        _ => {}
    }
}

fn collect_schema_item(
    raw: &Value,
    fallback_id: Option<&str>,
    out: &mut Vec<SchemaAchievement>,
    seen: &mut HashSet<String>,
) {
    match raw {
        Value::String(s) => {
            let id = s.trim();
            if id.is_empty() || !seen.insert(id.to_ascii_lowercase()) {
                return;
            }
            out.push(SchemaAchievement {
                id: id.to_string(),
                name: humanize_achievement_id(id),
                description: String::new(),
                hidden: false,
                rarity: None,
                icon: String::new(),
                icon_gray: String::new(),
                icon_url: String::new(),
            });
        }
        Value::Object(map) => {
            let raw_id = map
                .get("name")
                .or_else(|| map.get("apiname"))
                .or_else(|| map.get("apiName"))
                .or_else(|| map.get("id"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| fallback_id.map(str::trim).filter(|s| !s.is_empty()))
                .unwrap_or("");
            let display_name = map
                .get("displayName")
                .or_else(|| map.get("display_name"))
                .or_else(|| map.get("title"))
                .and_then(localized_text)
                .unwrap_or_default();
            let fallback_name = map.get("name").and_then(localized_text).unwrap_or_default();
            let name_candidate = if !display_name.is_empty() {
                display_name
            } else if raw_id.is_empty() || fallback_name != raw_id {
                fallback_name
            } else {
                String::new()
            };
            if raw_id.is_empty() && name_candidate.is_empty() {
                return;
            }
            let id = if raw_id.is_empty() {
                name_candidate.clone()
            } else {
                raw_id.to_string()
            };
            if !seen.insert(id.to_ascii_lowercase()) {
                return;
            }
            let name = if name_candidate.is_empty() {
                humanize_achievement_id(&id)
            } else {
                name_candidate
            };
            let description = map
                .get("description")
                .or_else(|| map.get("desc"))
                .and_then(localized_text)
                .unwrap_or_default();
            let hidden = map.get("hidden").map(value_as_bool).unwrap_or(false);
            let rarity = map
                .get("rarity")
                .or_else(|| map.get("percent"))
                .and_then(value_as_f64)
                .filter(|f| f.is_finite() && *f >= 0.0 && *f <= 100.0);
            let icon = map
                .get("icon")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("")
                .to_string();
            let icon_gray = map
                .get("icon_gray")
                .or_else(|| map.get("icongray"))
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("")
                .to_string();
            let icon_url = map
                .get("iconUrl")
                .or_else(|| map.get("unlockedIconLink"))
                .or_else(|| map.get("unlockedIconUrl"))
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("")
                .to_string();
            out.push(SchemaAchievement {
                id,
                name,
                description,
                hidden,
                rarity,
                icon,
                icon_gray,
                icon_url,
            });
        }
        _ => {}
    }
}

fn saved_entry_fields(v: &Value) -> (bool, Option<u64>) {
    match v {
        Value::Bool(b) => (*b, None),
        Value::Object(map) => {
            let unlocked = map
                .get("earned")
                .or_else(|| map.get("unlocked"))
                .or_else(|| map.get("achieved"))
                .map(value_as_bool)
                .unwrap_or(false);
            let timestamp = map
                .get("earned_time")
                .or_else(|| map.get("earnedTime"))
                .or_else(|| map.get("unlock_time"))
                .or_else(|| map.get("unlockTime"))
                .or_else(|| map.get("timestamp"))
                .and_then(parse_epoch_ms);
            (unlocked, timestamp)
        }
        _ => (false, None),
    }
}

const MAX_EMBEDDED_ACH_ICON_JPEG_BYTES: usize = 4 * 1024;
const MAX_TOTAL_EMBEDDED_ACH_ICON_BYTES: usize = 3_500_000;

fn open_local_image_sniffed(path: &Path) -> Option<image::DynamicImage> {
    let mut reader = image::ImageReader::open(path)
        .ok()?
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    reader.decode().ok()
}

fn encode_local_ach_icon_data_uri(path: &Path) -> Option<String> {
    use base64::Engine;
    use image::codecs::jpeg::JpegEncoder;
    use std::io::Cursor;

    let img = open_local_image_sniffed(path)?;
    let thumb = img.thumbnail(48, 48).to_rgb8();
    let mut buf = Vec::with_capacity(2048);
    let mut quality = 68u8;
    loop {
        buf.clear();
        let mut cursor = Cursor::new(&mut buf);
        let mut encoder = JpegEncoder::new_with_quality(&mut cursor, quality);
        encoder.encode_image(&thumb).ok()?;
        if buf.len() <= MAX_EMBEDDED_ACH_ICON_JPEG_BYTES || quality <= 40 {
            break;
        }
        quality = quality.saturating_sub(14);
    }
    if buf.is_empty() || buf.len() > MAX_EMBEDDED_ACH_ICON_JPEG_BYTES {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(&buf);
    Some(format!("data:image/jpeg;base64,{encoded}"))
}

fn resolve_schema_icon_path(
    paths: &AppPaths,
    schema_dir: Option<&Path>,
    platform_raw: &str,
    appid: &str,
    rel_icon: &str,
) -> Option<PathBuf> {
    let trimmed = rel_icon.trim().trim_start_matches(['/', '\\']);
    if trimmed.is_empty() || trimmed.contains("..") {
        return None;
    }
    if let Some(dir) = schema_dir {
        let candidate = dir.join(trimmed);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    let plat = platform_raw.trim().to_ascii_lowercase();
    let id = appid.trim();
    if plat.is_empty() || id.is_empty() {
        return None;
    }
    let dirs = [
        paths.write_schema_dir.join(&plat).join(id),
        paths.read_user_data_dir.join("schema").join(&plat).join(id),
        paths.read_user_data_dir.join("configs").join("schema").join(&plat).join(id),
    ];
    for dir in dirs {
        let candidate = dir.join(trimmed);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn resolve_achievement_icon_url(
    paths: &AppPaths,
    thumb_cache: &mut ThumbCache,
    schema_dir: Option<&Path>,
    platform_raw: &str,
    appid: &str,
    steam_app_id: &str,
    ach: &SchemaAchievement,
    allow_local_embed: bool,
    embedded_icon_bytes: &mut usize,
) -> Option<String> {
    for direct in [&ach.icon_url, &ach.icon, &ach.icon_gray] {
        let s = direct.trim();
        if s.starts_with("https://") && s.len() <= 2048 {
            return Some(s.to_string());
        }
    }
    let rel = if !ach.icon.trim().is_empty() {
        ach.icon.trim()
    } else {
        ach.icon_gray.trim()
    };
    if rel.is_empty() {
        return None;
    }
    let steam_id = if !appid.is_empty() && appid.chars().all(|c| c.is_ascii_digit()) {
        appid
    } else if !steam_app_id.is_empty() && steam_app_id.chars().all(|c| c.is_ascii_digit()) {
        steam_app_id
    } else {
        ""
    };
    if !steam_id.is_empty()
        && (platform_raw.trim().to_ascii_lowercase().starts_with("steam")
            || !steam_app_id.is_empty())
    {
        let file = rel.rsplit(['/', '\\']).next().unwrap_or(rel).trim();
        if !file.is_empty()
            && file
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        {
            return Some(format!(
                "https://shared.fastly.steamstatic.com/community_assets/images/apps/{steam_id}/{file}"
            ));
        }
    }
    if allow_local_embed && *embedded_icon_bytes < MAX_TOTAL_EMBEDDED_ACH_ICON_BYTES {
        if let Some(local_path) =
            resolve_schema_icon_path(paths, schema_dir, platform_raw, appid, rel)
        {
            if let Some(data_uri) =
                thumb_cache.get_or_encode("icon", &local_path, encode_local_ach_icon_data_uri)
            {
                if *embedded_icon_bytes + data_uri.len() <= MAX_TOTAL_EMBEDDED_ACH_ICON_BYTES {
                    *embedded_icon_bytes += data_uri.len();
                    return Some(data_uri);
                }
            }
        }
    }
    None
}

fn build_achievements_from_schema(
    paths: &AppPaths,
    thumb_cache: &mut ThumbCache,
    schema_dir: Option<&Path>,
    platform_raw: &str,
    appid: &str,
    steam_app_id: &str,
    allow_local_embed: bool,
    embedded_icon_bytes: &mut usize,
    schema: &[SchemaAchievement],
    saved: &Map<String, Value>,
) -> (Vec<Value>, usize, u64) {
    let saved_ci: HashMap<String, &Value> = if saved.is_empty() {
        HashMap::new()
    } else {
        saved
            .iter()
            .map(|(k, v)| (k.to_ascii_lowercase(), v))
            .collect()
    };
    let mut out = Vec::with_capacity(schema.len());
    let mut unlocked_count = 0usize;
    let mut latest_earned = 0u64;
    for ach in schema {
        let entry = saved
            .get(&ach.id)
            .or_else(|| saved_ci.get(&ach.id.to_ascii_lowercase()).copied());
        let (unlocked, earned_ms) = entry.map(saved_entry_fields).unwrap_or((false, None));
        if unlocked {
            unlocked_count += 1;
            if let Some(ms) = earned_ms {
                latest_earned = latest_earned.max(ms);
            }
        }
        let mut obj = Map::new();
        obj.insert("id".to_string(), json!(ach.id));
        obj.insert("name".to_string(), json!(ach.name));
        if !ach.description.is_empty() {
            obj.insert("description".to_string(), json!(ach.description));
        }
        if let Some(icon_url) = resolve_achievement_icon_url(
            paths,
            thumb_cache,
            schema_dir,
            platform_raw,
            appid,
            steam_app_id,
            ach,
            allow_local_embed,
            embedded_icon_bytes,
        ) {
            obj.insert("iconUrl".to_string(), json!(icon_url));
        }
        obj.insert("unlocked".to_string(), json!(unlocked));
        if unlocked {
            if let Some(ms) = earned_ms {
                obj.insert("unlockedAt".to_string(), json!(ms_to_iso(ms)));
            }
        }
        if let Some(rarity) = ach.rarity {
            obj.insert("rarityPercent".to_string(), json!(rarity));
        }
        if ach.hidden {
            obj.insert("hidden".to_string(), json!(true));
        }
        out.push(Value::Object(obj));
    }
    (out, unlocked_count, latest_earned)
}

fn build_achievements_from_saved(saved: &Map<String, Value>) -> (Vec<Value>, usize, u64) {
    let mut out = Vec::new();
    let mut unlocked_count = 0usize;
    let mut latest_earned = 0u64;
    for (key, value) in saved {
        let id = key.trim();
        if id.is_empty() {
            continue;
        }
        let (unlocked, earned_ms) = saved_entry_fields(value);
        if unlocked {
            unlocked_count += 1;
            if let Some(ms) = earned_ms {
                latest_earned = latest_earned.max(ms);
            }
        }
        let mut obj = Map::new();
        obj.insert("id".to_string(), json!(id));
        obj.insert("name".to_string(), json!(humanize_achievement_id(id)));
        obj.insert("unlocked".to_string(), json!(unlocked));
        if unlocked {
            if let Some(ms) = earned_ms {
                obj.insert("unlockedAt".to_string(), json!(ms_to_iso(ms)));
            }
        }
        out.push(Value::Object(obj));
    }
    out.sort_by(|a, b| {
        a.get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .cmp(b.get("id").and_then(Value::as_str).unwrap_or(""))
    });
    (out, unlocked_count, latest_earned)
}

fn http_cover_url(cfg: &Value) -> Option<String> {
    for key in ["coverUrl", "cover_url", "custom_cover_path"] {
        if let Some(raw) = cfg.get(key).and_then(Value::as_str).map(str::trim) {
            if raw.starts_with("http://") || raw.starts_with("https://") {
                return Some(raw.to_string());
            }
        }
    }
    None
}

const MAX_EMBEDDED_COVER_JPEG_BYTES: usize = 48 * 1024;
const MAX_TOTAL_EMBEDDED_COVER_BYTES: usize = 5 * 1024 * 1024;

fn encode_local_cover_data_uri(path: &Path) -> Option<String> {
    use base64::Engine;
    use image::codecs::jpeg::JpegEncoder;
    use std::io::Cursor;

    let img = open_local_image_sniffed(path)?;
    let thumb = img.thumbnail(260, 390).to_rgb8();
    let mut buf = Vec::with_capacity(16 * 1024);
    let mut quality = 74u8;
    loop {
        buf.clear();
        let mut cursor = Cursor::new(&mut buf);
        let mut encoder = JpegEncoder::new_with_quality(&mut cursor, quality);
        encoder.encode_image(&thumb).ok()?;
        if buf.len() <= MAX_EMBEDDED_COVER_JPEG_BYTES || quality <= 45 {
            break;
        }
        quality = quality.saturating_sub(12);
    }
    if buf.is_empty() || buf.len() > MAX_EMBEDDED_COVER_JPEG_BYTES {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(&buf);
    Some(format!("data:image/jpeg;base64,{encoded}"))
}

fn config_cover_url(
    paths: &AppPaths,
    thumb_cache: &mut ThumbCache,
    cfg: &Value,
    platform_raw: &str,
    appid: &str,
    embedded_bytes: &mut usize,
) -> Option<String> {
    if *embedded_bytes < MAX_TOTAL_EMBEDDED_COVER_BYTES {
        let resolved = crate::commands::dashboard::resolve_artwork_paths(
            paths,
            Some(cfg),
            None,
            None,
        );
        if let Some(local_path) = resolved.cover.or(resolved.header) {
            if let Some(data_uri) =
                thumb_cache.get_or_encode("cover", &local_path, encode_local_cover_data_uri)
            {
                if *embedded_bytes + data_uri.len() <= MAX_TOTAL_EMBEDDED_COVER_BYTES {
                    *embedded_bytes += data_uri.len();
                    return Some(data_uri);
                }
            }
        }
    }
    if let Some(url) = http_cover_url(cfg) {
        return Some(url);
    }
    let steam_app_id = cfg
        .get("steamAppId")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if platform_raw.trim().to_ascii_lowercase().starts_with("steam") {
        steam_portrait_cover_url(appid).or_else(|| steam_portrait_cover_url(steam_app_id))
    } else {
        steam_portrait_cover_url(steam_app_id)
    }
}

fn game_status(
    total: usize,
    unlocked: usize,
    playtime_minutes: u64,
    last_played_ms: Option<u64>,
    is_finished: bool,
) -> &'static str {
    if is_finished || (total > 0 && unlocked >= total) {
        "completed"
    } else if unlocked > 0 || playtime_minutes > 0 || last_played_ms.is_some() {
        "playing"
    } else {
        "backlog"
    }
}

fn build_game_json(
    title: &str,
    title_key: &str,
    platform_raw: &str,
    status: &str,
    is_finished: bool,
    cover_url: Option<String>,
    playtime_minutes: u64,
    added_at_ms: u64,
    updated_at_ms: u64,
    last_played_ms: Option<u64>,
    source_game_id: &str,
    developer: &str,
    tags: &[String],
    achievements: Vec<Value>,
    summary_total: usize,
    summary_unlocked: usize,
) -> Value {
    let mut obj = Map::new();
    obj.insert(
        "id".to_string(),
        json!(format!("desktop_{}", title_key.replace(' ', "_"))),
    );
    obj.insert("title".to_string(), json!(title));
    obj.insert("platform".to_string(), json!(platform_id(platform_raw)));
    obj.insert("status".to_string(), json!(status));
    obj.insert("finished".to_string(), json!(is_finished));
    if let Some(url) = cover_url {
        obj.insert("coverUrl".to_string(), json!(url));
    }
    obj.insert("playtimeMinutes".to_string(), json!(playtime_minutes));
    obj.insert("addedAt".to_string(), json!(ms_to_iso(added_at_ms)));
    obj.insert("updatedAt".to_string(), json!(ms_to_iso(updated_at_ms)));
    if let Some(ms) = last_played_ms {
        obj.insert("lastPlayedAt".to_string(), json!(ms_to_iso(ms)));
    }
    if !source_game_id.is_empty() {
        obj.insert("sourceGameId".to_string(), json!(source_game_id));
    }
    if !developer.is_empty() {
        obj.insert("developer".to_string(), json!(developer));
    }
    if !tags.is_empty() {
        obj.insert("tags".to_string(), json!(tags));
    }
    obj.insert("achievements".to_string(), Value::Array(achievements));
    if summary_total > 0 {
        obj.insert("summaryTotal".to_string(), json!(summary_total));
    }
    if summary_unlocked > 0 {
        obj.insert("summaryUnlocked".to_string(), json!(summary_unlocked));
    }
    Value::Object(obj)
}

pub fn build_snapshot(paths: &AppPaths, prefs: &Value, exported_at: DateTime<Utc>) -> Value {
    build_snapshot_with_preserved(paths, prefs, exported_at, &[])
}

fn build_snapshot_with_preserved(
    paths: &AppPaths,
    prefs: &Value,
    exported_at: DateTime<Utc>,
    preserved_mobile_games: &[Value],
) -> Value {
    let exported_at_ms = exported_at.timestamp_millis().max(0) as u64;
    let exported_iso = ms_to_iso(exported_at_ms);
    let mut configs = load_configs_from(paths, prefs).unwrap_or_default();
    let summary_map = read_dashboard_summary(paths);
    let playtime_map = read_sidecar_map(paths, "playtime-totals.json");
    let last_played_map = read_sidecar_map(paths, "playtime-last-played.json");
    let summary_idx = NormalizedMapIndex::new(&summary_map);
    let playtime_idx = NormalizedMapIndex::new(&playtime_map);
    let last_played_idx = NormalizedMapIndex::new(&last_played_map);
    let finished_index = FinishedGamesIndex::from_prefs(prefs);
    let mut thumb_cache = ThumbCache::load(paths);

    // Prioritize played, finished, and unlocked games first so they always
    // claim embedded artwork / icon byte budgets ahead of untouched backlog games.
    configs.sort_by_key(|cfg| {
        let name = cfg.get("name").and_then(Value::as_str).unwrap_or("");
        let title = cfg
            .get("displayName")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(name);
        let is_fin = finished_index.contains_any(&[name, title]);
        let has_lp = last_played_idx.lookup(&[title, name]).is_some();
        let has_pt = playtime_idx
            .lookup(&[title, name])
            .map(playtime_minutes_from_value)
            .unwrap_or(0)
            > 0;
        let has_unl = summary_idx
            .lookup(&[title, name])
            .and_then(|v| v.get("unlocked"))
            .and_then(value_as_u64)
            .unwrap_or(0)
            > 0;
        let tier = if has_lp || has_pt || is_fin || has_unl {
            0u8
        } else {
            1u8
        };
        (tier, title.to_lowercase())
    });

    let mut games: Vec<Value> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut matched_summary_keys: HashSet<String> = HashSet::new();
    let mut blacklisted_game_ids: Vec<String> = Vec::new();
    let mut blacklisted_id_set: HashSet<String> = HashSet::new();
    let mut blacklisted_summary_keys: HashSet<String> = HashSet::new();
    let mut finished_game_ids: Vec<String> = Vec::new();
    let mut desktop_configs: Vec<Value> = Vec::new();
    let mut desktop_playtime: Map<String, Value> = Map::new();
    let mut embedded_cover_bytes: usize = 0;
    let mut embedded_ach_icon_bytes: usize = 0;

    for cfg in &configs {
        let config_name = cfg
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if config_name.is_empty() {
            continue;
        }
        let title = cfg
            .get("displayName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(config_name)
            .to_string();
        let title_key = normalize_title_key(&title);
        if title_key.is_empty() {
            continue;
        }
        let game_id = format!("desktop_{}", title_key.replace(' ', "_"));
        let is_blacklisted = cfg
            .get("blacklisted")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if is_blacklisted {
            if blacklisted_id_set.insert(game_id.clone()) {
                blacklisted_game_ids.push(game_id);
            }
            let cfg_name_key = normalize_title_key(config_name);
            if !cfg_name_key.is_empty() {
                let alt_id = format!("desktop_{}", cfg_name_key.replace(' ', "_"));
                if blacklisted_id_set.insert(alt_id.clone()) {
                    blacklisted_game_ids.push(alt_id);
                }
            }
            if let Some(summary_key) = summary_idx.find_key(&[&title, config_name]) {
                matched_summary_keys.insert(summary_key.clone());
                blacklisted_summary_keys.insert(summary_key);
            }
            continue;
        }
        if !seen_ids.insert(game_id.clone()) {
            continue;
        }

        let platform_raw = cfg
            .get("platform")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let appid = cfg
            .get("appid")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let added_at_ms = parse_iso_or_epoch(cfg.get("addedAt")).unwrap_or(0);
        let added_display_ms = if added_at_ms == 0 { exported_at_ms } else { added_at_ms };

        if let Some(summary_key) = summary_idx.find_key(&[&title, config_name]) {
            matched_summary_keys.insert(summary_key);
        }
        let summary_entry = summary_map
            .get(&title)
            .or_else(|| summary_map.get(config_name))
            .or_else(|| summary_idx.lookup(&[&title, config_name]));
        let summary_obj = summary_entry.and_then(Value::as_object);
        let summary_total = summary_obj
            .and_then(|o| o.get("total"))
            .and_then(value_as_u64)
            .unwrap_or(0) as usize;
        let summary_unlocked = summary_obj
            .and_then(|o| o.get("unlocked"))
            .and_then(value_as_u64)
            .unwrap_or(0) as usize;
        let summary_updated_ms = summary_obj
            .and_then(|o| o.get("updated"))
            .and_then(parse_epoch_ms)
            .unwrap_or(0);

        let playtime_minutes = playtime_idx
            .lookup(&[&title, config_name])
            .map(playtime_minutes_from_value)
            .unwrap_or(0);
        let last_played_ms = last_played_idx
            .lookup(&[&title, config_name])
            .and_then(parse_epoch_ms);
        let is_finished = finished_index.contains_any(&[config_name, &title]);
        if is_finished {
            finished_game_ids.push(game_id.clone());
        }

        let schema_data = read_achievement_data(
            paths,
            prefs,
            config_name,
            Some(&json!({ "includeRarity": true })),
        )
        .ok();
        let schema_dir_buf = schema_data
            .as_ref()
            .and_then(|d| d.get("config_path"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                cfg.get("config_path")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(PathBuf::from)
            });
        let saved_data = read_saved_achievements(paths, prefs, config_name, None).ok();
        let schema_achievements = schema_data
            .as_ref()
            .and_then(|d| d.get("achievements"))
            .map(extract_schema_achievements)
            .unwrap_or_default();
        let saved_map = saved_data
            .as_ref()
            .and_then(|d| d.get("achievements"))
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();

        let steam_app_id = cfg
            .get("steamAppId")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let (achievements, total, unlocked, latest_earned_ms) = if !schema_achievements.is_empty() {
            let (achs, unlocked_count, latest) = build_achievements_from_schema(
                paths,
                &mut thumb_cache,
                schema_dir_buf.as_deref(),
                &platform_raw,
                &appid,
                steam_app_id,
                true,
                &mut embedded_ach_icon_bytes,
                &schema_achievements,
                &saved_map,
            );
            let total = achs.len();
            (achs, total, unlocked_count, latest)
        } else if !saved_map.is_empty() {
            let (achs, unlocked_count, latest) = build_achievements_from_saved(&saved_map);
            let total = achs.len();
            (achs, total, unlocked_count, latest)
        } else {
            let total = summary_total;
            let unlocked = if total > 0 {
                summary_unlocked.min(total)
            } else {
                summary_unlocked
            };
            (Vec::new(), total, unlocked, 0u64)
        };

        let updated_at_ms = added_display_ms
            .max(summary_updated_ms)
            .max(last_played_ms.unwrap_or(0))
            .max(latest_earned_ms);
        let status = game_status(total, unlocked, playtime_minutes, last_played_ms, is_finished);
        let cover_url = config_cover_url(
            paths,
            &mut thumb_cache,
            cfg,
            &platform_raw,
            &appid,
            &mut embedded_cover_bytes,
        );
        let (developer, tags) = read_game_details_metadata(cfg, schema_dir_buf.as_deref());

        games.push(build_game_json(
            &title,
            &title_key,
            &platform_raw,
            status,
            is_finished,
            cover_url,
            playtime_minutes,
            added_display_ms,
            if updated_at_ms == 0 { exported_at_ms } else { updated_at_ms },
            last_played_ms,
            &appid,
            &developer,
            &tags,
            achievements,
            total,
            unlocked,
        ));

        desktop_configs.push(json!({
            "name": config_name,
            "displayName": title,
            "platform": platform_raw,
            "appid": appid,
            "addedAt": ms_to_iso(added_display_ms),
        }));
        if playtime_minutes > 0 {
            desktop_playtime.insert(title.clone(), json!(playtime_minutes));
        }
    }

    for (summary_key, entry) in &summary_map {
        let title = summary_key.trim();
        if title.is_empty() {
            continue;
        }
        let title_key = normalize_title_key(title);
        if title_key.is_empty() || matched_summary_keys.contains(summary_key) {
            continue;
        }
        let game_id = format!("desktop_{}", title_key.replace(' ', "_"));
        if blacklisted_id_set.contains(&game_id) || !seen_ids.insert(game_id.clone()) {
            continue;
        }
        let summary_obj = entry.as_object();
        let total = summary_obj
            .and_then(|o| o.get("total"))
            .and_then(value_as_u64)
            .unwrap_or(0) as usize;
        let raw_unlocked = summary_obj
            .and_then(|o| o.get("unlocked"))
            .and_then(value_as_u64)
            .unwrap_or(0) as usize;
        let unlocked = if total > 0 {
            raw_unlocked.min(total)
        } else {
            raw_unlocked
        };
        let platform_raw = summary_obj
            .and_then(|o| o.get("platform"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let summary_updated_ms = summary_obj
            .and_then(|o| o.get("updated"))
            .and_then(parse_epoch_ms)
            .unwrap_or(0);
        let playtime_minutes = playtime_idx
            .lookup(&[title])
            .map(playtime_minutes_from_value)
            .unwrap_or(0);
        let last_played_ms = last_played_idx.lookup(&[title]).and_then(parse_epoch_ms);
        let is_finished = finished_index.contains_any(&[title]);
        if is_finished {
            finished_game_ids.push(game_id);
        }
        let status = game_status(total, unlocked, playtime_minutes, last_played_ms, is_finished);
        let updated_at_ms = summary_updated_ms
            .max(last_played_ms.unwrap_or(0))
            .max(if summary_updated_ms == 0 { exported_at_ms } else { 0 });
        let added_at_ms = if summary_updated_ms == 0 {
            exported_at_ms
        } else {
            summary_updated_ms
        };

        games.push(build_game_json(
            title,
            &title_key,
            &platform_raw,
            status,
            is_finished,
            None,
            playtime_minutes,
            added_at_ms,
            if updated_at_ms == 0 { exported_at_ms } else { updated_at_ms },
            last_played_ms,
            "",
            "",
            &[],
            Vec::new(),
            total,
            unlocked,
        ));
        if playtime_minutes > 0 {
            desktop_playtime.insert(title.to_string(), json!(playtime_minutes));
        }
    }

    // Preserve any non-desktop games added on Mobile (Nintendo/PSN/Xbox/Emulator/manual)
    // so Desktop syncs never erase them from the shared Google Drive snapshot.
    for mobile_game in preserved_mobile_games {
        let Some(id) = mobile_game
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if blacklisted_id_set.contains(id) || !seen_ids.insert(id.to_string()) {
            continue;
        }
        let is_finished = mobile_game.get("finished").and_then(Value::as_bool) == Some(true)
            || mobile_game.get("status").and_then(Value::as_str) == Some("completed");
        if is_finished {
            finished_game_ids.push(id.to_string());
        }
        games.push(mobile_game.clone());
    }

    thumb_cache.save_if_dirty();

    games.sort_by_cached_key(|g| {
        (
            g.get("title")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_lowercase(),
            g.get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
        )
    });

    blacklisted_game_ids.sort();
    finished_game_ids.sort();
    finished_game_ids.dedup();
    let filtered_summary_map: Map<String, Value> = summary_map
        .into_iter()
        .filter(|(k, _)| !blacklisted_summary_keys.contains(k))
        .collect();

    json!({
        "app": "Novium",
        "schema": SNAPSHOT_SCHEMA,
        "version": 1,
        "exportedAt": exported_iso,
        "games": games,
        "accounts": [],
        "blacklistedGameIds": blacklisted_game_ids,
        "finishedGameIds": finished_game_ids,
        "desktop": {
            "configFormat": "novium-desktop-configs-v1",
            "configs": desktop_configs,
            "achievementCaches": {},
            "playtimeTotals": Value::Object(desktop_playtime),
            "finishedGames": finished_index.raw,
            "dashboardSummary": { "entries": Value::Object(filtered_summary_map) },
        },
    })
}

// ---------------------------------------------------------------------------
// Google OAuth (system browser loopback + PKCE)
// ---------------------------------------------------------------------------

fn random_urlsafe_token(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

fn pkce_challenge(verifier: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(hasher.finalize())
}

fn build_broker_start_url(
    broker_base: &str,
    redirect_uri: &str,
    state: &str,
    challenge: &str,
) -> Result<String, String> {
    let base = broker_base.trim_end_matches('/');
    let mut url = url::Url::parse(&format!("{base}/v1/google/start"))
        .map_err(|e| format!("Invalid auth broker URL: {e}"))?;
    url.query_pairs_mut()
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("state", state)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256");
    Ok(url.to_string())
}

fn open_system_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not open your browser: {e}"))
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not open your browser: {e}"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not open your browser: {e}"))
    }
}

#[derive(Debug, PartialEq, Eq)]
enum CallbackOutcome {
    Ticket(String),
    Error(String),
    Mismatch,
    Ignore,
}

fn parse_callback_target(target: &str, expected_state: &str) -> CallbackOutcome {
    let trimmed = target.trim();
    if !trimmed.starts_with('/') {
        return CallbackOutcome::Ignore;
    }
    let Ok(url) = url::Url::parse(&format!("http://127.0.0.1{trimmed}")) else {
        return CallbackOutcome::Ignore;
    };
    if url.path() != "/" && url.path() != "/callback" {
        return CallbackOutcome::Ignore;
    }
    let mut ticket = String::new();
    let mut state = String::new();
    let mut error = String::new();
    let mut error_description = String::new();
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "ticket" => ticket = value.into_owned(),
            "state" => state = value.into_owned(),
            "error" => error = value.into_owned(),
            "error_description" => error_description = value.into_owned(),
            _ => {}
        }
    }
    if !error.is_empty() {
        if !state.is_empty() && state != expected_state {
            return CallbackOutcome::Mismatch;
        }
        return CallbackOutcome::Error(if error == "access_denied" {
            "Google sign-in was canceled.".to_string()
        } else if !error_description.is_empty() {
            format!("Google sign-in failed: {error_description}")
        } else {
            format!("Google sign-in failed: {error}")
        });
    }
    if ticket.is_empty() && state.is_empty() {
        return CallbackOutcome::Ignore;
    }
    if state != expected_state {
        return CallbackOutcome::Mismatch;
    }
    if ticket.is_empty() {
        return CallbackOutcome::Error("Google sign-in did not return an exchange ticket.".to_string());
    }
    CallbackOutcome::Ticket(ticket)
}

fn write_http_response(stream: &mut TcpStream, status_line: &str, title: &str, message: &str) {
    let body = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>{title}</title><style>body{{font-family:system-ui,Segoe UI,sans-serif;background:#0b0b0f;color:#f2f2f5;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}}main{{max-width:440px;padding:32px;text-align:center}}h1{{font-size:20px;margin:0 0 10px}}p{{color:#a1a1aa;line-height:1.5;margin:0}}</style></head><body><main><h1>{title}</h1><p>{message}</p></main></body></html>"
    );
    let response = format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

fn accept_oauth_callback(listener: TcpListener, expected_state: &str, timeout: Duration) -> Result<String, String> {
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Could not prepare local sign-in listener: {e}"))?;
    let deadline = Instant::now() + timeout;
    loop {
        if Instant::now() >= deadline {
            return Err("Google sign-in timed out. Try again.".to_string());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
                let mut buf = Vec::with_capacity(1024);
                let mut chunk = [0u8; 2048];
                while buf.len() < 16384 {
                    match stream.read(&mut chunk) {
                        Ok(0) => break,
                        Ok(n) => {
                            buf.extend_from_slice(&chunk[..n]);
                            if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
                let request = String::from_utf8_lossy(&buf);
                let first_line = request.lines().next().unwrap_or("");
                let target = first_line.split_whitespace().nth(1).unwrap_or("/");
                match parse_callback_target(target, expected_state) {
                    CallbackOutcome::Ticket(ticket) => {
                        write_http_response(
                            &mut stream,
                            "200 OK",
                            "Novium is connected",
                            "Google Drive sync is ready. You can close this tab and return to Novium.",
                        );
                        return Ok(ticket);
                    }
                    CallbackOutcome::Error(message) => {
                        write_http_response(
                            &mut stream,
                            "200 OK",
                            "Sign-in was not completed",
                            "You can close this tab and try again from Novium.",
                        );
                        return Err(message);
                    }
                    CallbackOutcome::Mismatch => {
                        write_http_response(
                            &mut stream,
                            "400 Bad Request",
                            "Sign-in could not be verified",
                            "Close this tab and start the connection again from Novium.",
                        );
                        return Err("Google sign-in response did not match this request. Try again.".to_string());
                    }
                    CallbackOutcome::Ignore => {
                        write_http_response(&mut stream, "404 Not Found", "Not found", "Nothing to see here.");
                    }
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(err) => return Err(format!("Local sign-in listener failed: {err}")),
        }
    }
}

async fn fetch_userinfo_email(client: &reqwest::Client, access_token: &str) -> Option<String> {
    let response = client
        .get(GOOGLE_USERINFO_URL)
        .bearer_auth(access_token)
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let body: Value = response.json().await.ok()?;
    body.get("email")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

async fn describe_token_error(response: reqwest::Response) -> String {
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let detail = body
        .get("error_description")
        .and_then(Value::as_str)
        .or_else(|| body.get("error").and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty());
    match detail {
        Some(detail) => format!("Google sign-in failed: {detail}"),
        None => format!("Google sign-in failed (HTTP {}).", status.as_u16()),
    }
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(15))
        .user_agent("Novium Desktop")
        .build()
        .map_err(|e| format!("Could not initialize HTTP client: {e}"))
}

// ---------------------------------------------------------------------------
// Google Drive appDataFolder sync
// ---------------------------------------------------------------------------

enum DriveFailure {
    Unauthorized,
    Other(String),
}

impl DriveFailure {
    fn into_message(self) -> String {
        match self {
            DriveFailure::Unauthorized => {
                "Google Drive authorization failed. Reconnect your Google account.".to_string()
            }
            DriveFailure::Other(message) => message,
        }
    }
}

async fn ensure_access_token(
    auth: &mut DriveAuth,
    paths: &AppPaths,
    client: &reqwest::Client,
    force_refresh: bool,
) -> Result<String, String> {
    if auth.auth_mode != AUTH_MODE_BROKER {
        return Err("Reconnect Google Drive once to upgrade sign-in.".to_string());
    }
    let now = now_ms();
    if !force_refresh && !auth.access_token.is_empty() && auth.expires_at_ms > now.saturating_add(60_000) {
        return Ok(auth.access_token.clone());
    }
    if auth.refresh_token.is_empty() {
        return Err("Google Drive session expired. Reconnect your Google account.".to_string());
    }
    let broker_base = resolve_auth_broker_url().ok_or_else(|| {
        "Google Drive sign-in service is not configured in this build yet.".to_string()
    })?;
    let response = client
        .post(format!("{broker_base}/v1/google/refresh"))
        .json(&json!({
            "refresh_token": auth.refresh_token.as_str(),
        }))
        .send()
        .await
        .map_err(|e| format!("Could not reach Novium sign-in service: {e}"))?;
    let status = response.status();
    if !status.is_success() {
        let text = response.text().await.unwrap_or_default();
        let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        if body.get("error").and_then(Value::as_str) == Some("invalid_grant") {
            return Err("Google Drive access expired or was revoked. Reconnect your Google account.".to_string());
        }
        let detail = body
            .get("error_description")
            .and_then(Value::as_str)
            .or_else(|| body.get("error").and_then(Value::as_str))
            .unwrap_or("token refresh failed");
        return Err(format!("Google Drive authorization failed: {detail}"));
    }
    let body: Value = response.json().await.map_err(|e| format!("Invalid Google token response: {e}"))?;
    let access_token = body
        .get("access_token")
        .and_then(Value::as_str)
        .map(str::to_string)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Google did not return a fresh access token.".to_string())?;
    let expires_in = body.get("expires_in").and_then(value_as_u64).unwrap_or(3600);
    auth.access_token = access_token.clone();
    auth.expires_at_ms = now.saturating_add(expires_in.saturating_mul(1000));
    if let Some(new_refresh) = body
        .get("refresh_token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        auth.refresh_token = new_refresh.to_string();
    }
    let _ = save_auth(paths, auth);
    Ok(access_token)
}

#[derive(Debug, Clone)]
struct DriveRemoteFileInfo {
    id: String,
    modified_ms: u64,
    size: u64,
    md5_checksum: String,
}

fn should_pull_remote_snapshot(auth: &DriveAuth, info: &DriveRemoteFileInfo) -> bool {
    if info.size == 0 {
        return false;
    }
    if !info.md5_checksum.is_empty() && !auth.last_remote_md5.is_empty() {
        return info.md5_checksum != auth.last_remote_md5;
    }
    if auth.last_remote_modified_ms > 0 && info.modified_ms > 0 {
        return info.modified_ms > auth.last_remote_modified_ms;
    }
    auth.last_sync_at_ms == 0 || info.modified_ms > auth.last_sync_at_ms.saturating_add(1500)
}

fn preserved_mobile_games_cache_path(paths: &AppPaths) -> PathBuf {
    paths
        .write_user_data_dir
        .join("cache")
        .join("mobile-preserved-games.json")
}

fn load_preserved_mobile_games(paths: &AppPaths) -> Vec<Value> {
    read_json_safe(&preserved_mobile_games_cache_path(paths))
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
}

fn save_preserved_mobile_games(paths: &AppPaths, games: &[Value]) {
    let path = preserved_mobile_games_cache_path(paths);
    if games.is_empty() {
        let _ = std::fs::remove_file(&path);
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = crate::commands::atomic_write_json(&path, &Value::Array(games.to_vec()));
}

fn is_retryable_status(status: u16) -> bool {
    matches!(status, 429 | 500 | 502 | 503 | 504)
}

async fn send_with_retry<F, Fut>(mut make_req: F) -> Result<reqwest::Response, String>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<reqwest::Response, reqwest::Error>>,
{
    let delays_ms = [400u64, 1200u64];
    for attempt in 0..=delays_ms.len() {
        match make_req().await {
            Ok(resp) => {
                if is_retryable_status(resp.status().as_u16()) && attempt < delays_ms.len() {
                    tokio::time::sleep(Duration::from_millis(delays_ms[attempt])).await;
                    continue;
                }
                return Ok(resp);
            }
            Err(err) => {
                if attempt < delays_ms.len() {
                    tokio::time::sleep(Duration::from_millis(delays_ms[attempt])).await;
                    continue;
                }
                return Err(err.to_string());
            }
        }
    }
    Err("request retries exhausted".to_string())
}

async fn drive_find_sync_file(
    client: &reqwest::Client,
    access_token: &str,
    cached_file_id: &str,
) -> Result<Option<DriveRemoteFileInfo>, DriveFailure> {
    if !cached_file_id.trim().is_empty() {
        let direct = send_with_retry(|| {
            client
                .get(format!("{DRIVE_FILES_URL}/{}", cached_file_id.trim()))
                .query(&[("fields", "id,name,modifiedTime,size,md5Checksum,trashed")])
                .bearer_auth(access_token)
                .send()
        })
        .await;
        if let Ok(resp) = direct {
            if resp.status().as_u16() == 401 {
                return Err(DriveFailure::Unauthorized);
            }
            if resp.status().is_success() {
                if let Ok(body) = resp.json::<Value>().await {
                    let trashed = body.get("trashed").and_then(Value::as_bool).unwrap_or(false);
                    if let Some(id) = body
                        .get("id")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        if !trashed {
                            return Ok(Some(DriveRemoteFileInfo {
                                id: id.to_string(),
                                modified_ms: parse_iso_or_epoch(body.get("modifiedTime")).unwrap_or(0),
                                size: body.get("size").and_then(value_as_u64).unwrap_or(0),
                                md5_checksum: body
                                    .get("md5Checksum")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .trim()
                                    .to_string(),
                            }));
                        }
                    }
                }
            }
        }
    }

    let response = send_with_retry(|| {
        client
            .get(DRIVE_FILES_URL)
            .query(&[
                ("spaces", "appDataFolder"),
                ("q", "name = 'novium-sync.json' and trashed = false"),
                ("fields", "files(id,name,modifiedTime,size,md5Checksum)"),
                ("orderBy", "modifiedTime desc"),
                ("pageSize", "10"),
            ])
            .bearer_auth(access_token)
            .send()
    })
    .await
    .map_err(|e| DriveFailure::Other(format!("Could not reach Google Drive: {e}")))?;
    if response.status().as_u16() == 401 {
        return Err(DriveFailure::Unauthorized);
    }
    if !response.status().is_success() {
        return Err(DriveFailure::Other(format!(
            "Google Drive rejected the sync file lookup (HTTP {}).",
            response.status().as_u16()
        )));
    }
    let body: Value = response
        .json()
        .await
        .map_err(|e| DriveFailure::Other(format!("Invalid Google Drive response: {e}")))?;
    let info = body
        .get("files")
        .and_then(Value::as_array)
        .and_then(|files| files.first())
        .and_then(|file| {
            let id = file
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())?;
            Some(DriveRemoteFileInfo {
                id: id.to_string(),
                modified_ms: parse_iso_or_epoch(file.get("modifiedTime")).unwrap_or(0),
                size: file.get("size").and_then(value_as_u64).unwrap_or(0),
                md5_checksum: file
                    .get("md5Checksum")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string(),
            })
        });
    Ok(info)
}

async fn drive_download_sync_file(
    client: &reqwest::Client,
    access_token: &str,
    file_id: &str,
) -> Result<Option<Value>, DriveFailure> {
    let response = send_with_retry(|| {
        client
            .get(format!("{DRIVE_FILES_URL}/{file_id}"))
            .query(&[("alt", "media")])
            .bearer_auth(access_token)
            .send()
    })
    .await
    .map_err(|e| DriveFailure::Other(format!("Could not download Google Drive snapshot: {e}")))?;
    if response.status().as_u16() == 401 {
        return Err(DriveFailure::Unauthorized);
    }
    if response.status().as_u16() == 404 {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(DriveFailure::Other(format!(
            "Google Drive rejected snapshot download (HTTP {}).",
            response.status().as_u16()
        )));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|e| DriveFailure::Other(format!("Failed reading Google Drive snapshot: {e}")))?;
    if bytes.is_empty() || bytes.len() > MAX_REMOTE_SNAPSHOT_BYTES {
        return Ok(None);
    }
    let parsed = serde_json::from_slice::<Value>(&bytes).ok();
    Ok(parsed)
}

async fn drive_create_sync_file(client: &reqwest::Client, access_token: &str) -> Result<String, DriveFailure> {
    let response = send_with_retry(|| {
        client
            .post(DRIVE_FILES_URL)
            .query(&[("fields", "id,name,modifiedTime,size")])
            .bearer_auth(access_token)
            .json(&json!({
                "name": DRIVE_FILE_NAME,
                "parents": ["appDataFolder"],
                "mimeType": "application/json",
            }))
            .send()
    })
    .await
    .map_err(|e| DriveFailure::Other(format!("Could not reach Google Drive: {e}")))?;
    if response.status().as_u16() == 401 {
        return Err(DriveFailure::Unauthorized);
    }
    if !response.status().is_success() {
        return Err(DriveFailure::Other(format!(
            "Could not create the Google Drive sync file (HTTP {}).",
            response.status().as_u16()
        )));
    }
    let body: Value = response
        .json()
        .await
        .map_err(|e| DriveFailure::Other(format!("Invalid Google Drive response: {e}")))?;
    body.get("id")
        .and_then(Value::as_str)
        .map(str::to_string)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DriveFailure::Other("Google Drive did not return a file id.".to_string()))
}

async fn drive_upload_media(
    client: &reqwest::Client,
    access_token: &str,
    file_id: &str,
    body_bytes: Vec<u8>,
) -> Result<(u64, String), DriveFailure> {
    let response = send_with_retry(|| {
        client
            .patch(format!("{DRIVE_UPLOAD_URL}/{file_id}"))
            .query(&[
                ("uploadType", "media"),
                ("fields", "id,name,modifiedTime,size,md5Checksum"),
            ])
            .bearer_auth(access_token)
            .header(reqwest::header::CONTENT_TYPE, "application/json; charset=utf-8")
            .body(body_bytes.clone())
            .send()
    })
    .await
    .map_err(|e| DriveFailure::Other(format!("Could not upload to Google Drive: {e}")))?;
    if response.status().as_u16() == 401 {
        return Err(DriveFailure::Unauthorized);
    }
    if !response.status().is_success() {
        return Err(DriveFailure::Other(format!(
            "Google Drive rejected the snapshot upload (HTTP {}).",
            response.status().as_u16()
        )));
    }
    let body = response.json::<Value>().await.unwrap_or_else(|_| json!({}));
    let modified_ms = parse_iso_or_epoch(body.get("modifiedTime")).unwrap_or(0);
    let md5 = body
        .get("md5Checksum")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    Ok((modified_ms, md5))
}

fn canonical_snapshot_hash(snapshot: &Value) -> String {
    let mut clone = snapshot.clone();
    let exported_at = clone
        .get("exportedAt")
        .and_then(Value::as_str)
        .map(str::to_string);
    if let Some(obj) = clone.as_object_mut() {
        obj.remove("exportedAt");
        if let Some(exp) = exported_at.as_deref() {
            if let Some(games) = obj.get_mut("games").and_then(Value::as_array_mut) {
                for g in games {
                    if let Some(gobj) = g.as_object_mut() {
                        if gobj.get("addedAt").and_then(Value::as_str) == Some(exp) {
                            gobj.remove("addedAt");
                        }
                        if gobj.get("updatedAt").and_then(Value::as_str) == Some(exp) {
                            gobj.remove("updatedAt");
                        }
                    }
                }
            }
            if let Some(configs) = obj
                .get_mut("desktop")
                .and_then(Value::as_object_mut)
                .and_then(|d| d.get_mut("configs"))
                .and_then(Value::as_array_mut)
            {
                for c in configs {
                    if let Some(cobj) = c.as_object_mut() {
                        if cobj.get("addedAt").and_then(Value::as_str) == Some(exp) {
                            cobj.remove("addedAt");
                        }
                    }
                }
            }
        }
    }
    let bytes = serde_json::to_vec(&clone).unwrap_or_default();
    let digest = Sha256::digest(&bytes);
    URL_SAFE_NO_PAD.encode(digest)
}

#[derive(Debug, Default)]
struct RemoteMergeOutcome {
    updated_prefs: Option<Value>,
    preserved_mobile_games: Vec<Value>,
    finished_updates: usize,
    playtime_updates: usize,
}

/// Merges newer Mobile edits from a remote Drive snapshot back into Desktop:
/// 1. Mobile finished/unfinished toggles (when `statusUpdatedAt > last_sync_at_ms`)
///    update `preferences.json`'s `finishedGames`.
/// 2. Higher Mobile playtime totals update `playtime-totals.json`.
/// 3. Non-desktop Mobile games (e.g. PlayStation/Xbox/Nintendo/manual) are
///    returned so Desktop preserves them in the re-uploaded snapshot.
fn merge_remote_snapshot_into_desktop(
    paths: &AppPaths,
    prefs: &Value,
    remote: &Value,
    last_sync_at_ms: u64,
) -> RemoteMergeOutcome {
    let mut outcome = RemoteMergeOutcome::default();
    let Some(remote_games) = remote.get("games").and_then(Value::as_array) else {
        return outcome;
    };

    let configs = load_configs_from(paths, prefs).unwrap_or_default();
    let mut desktop_by_id: HashMap<String, (String, String, bool)> = HashMap::new();
    let mut desktop_by_norm: HashMap<String, (String, String, bool)> = HashMap::new();
    for cfg in &configs {
        let config_name = cfg
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if config_name.is_empty() {
            continue;
        }
        let title = cfg
            .get("displayName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(config_name);
        let title_key = normalize_title_key(title);
        if title_key.is_empty() {
            continue;
        }
        let id = format!("desktop_{}", title_key.replace(' ', "_"));
        let is_blacklisted = cfg
            .get("blacklisted")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        desktop_by_id.insert(id, (config_name.to_string(), title.to_string(), is_blacklisted));
        desktop_by_norm.insert(
            title_key,
            (config_name.to_string(), title.to_string(), is_blacklisted),
        );
    }

    let mut finished_raw: Vec<String> = prefs
        .get("finishedGames")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let mut playtime_map = read_sidecar_map(paths, "playtime-totals.json");
    let mut prefs_dirty = false;
    let mut playtime_dirty = false;

    for rg in remote_games {
        let Some(rg_obj) = rg.as_object() else {
            continue;
        };
        let rg_id = rg_obj
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let rg_title = rg_obj
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let rg_norm = normalize_title_key(rg_title);
        let matched = desktop_by_id
            .get(rg_id)
            .or_else(|| desktop_by_norm.get(&rg_norm));

        let Some((config_name, _display_title, is_blacklisted)) = matched else {
            // Preserve Mobile-only games (not created by Desktop and not blacklisted).
            if !rg_id.is_empty() && !rg_id.starts_with("desktop_") {
                outcome.preserved_mobile_games.push(rg.clone());
            }
            continue;
        };
        if *is_blacklisted {
            continue;
        }

        // 1. Merge explicit Mobile finished/unfinished toggle if newer than last Desktop sync.
        let status_updated_ms = parse_iso_or_epoch(rg_obj.get("statusUpdatedAt")).unwrap_or(0);
        if status_updated_ms > last_sync_at_ms && status_updated_ms > 0 {
            let remote_finished = rg_obj.get("status").and_then(Value::as_str) == Some("completed")
                || rg_obj.get("finished").and_then(Value::as_bool) == Some(true);
            let target_norm = normalize_title_key(config_name);
            let currently_finished = finished_raw
                .iter()
                .any(|f| f.eq_ignore_ascii_case(config_name) || normalize_title_key(f) == target_norm);
            if remote_finished && !currently_finished {
                finished_raw.push(config_name.clone());
                prefs_dirty = true;
                outcome.finished_updates += 1;
            } else if !remote_finished && currently_finished {
                finished_raw.retain(|f| {
                    !f.eq_ignore_ascii_case(config_name) && normalize_title_key(f) != target_norm
                });
                prefs_dirty = true;
                outcome.finished_updates += 1;
            }
        }

        // 2. Merge Mobile playtime increases (never decrease Desktop playtime).
        let remote_minutes = rg_obj
            .get("playtimeMinutes")
            .and_then(value_as_u64)
            .unwrap_or(0);
        if remote_minutes > 0 {
            let remote_ms = remote_minutes.saturating_mul(60_000);
            let existing_key = find_map_key(&playtime_map, &[config_name, rg_title]);
            let existing_ms = existing_key
                .as_deref()
                .and_then(|k| playtime_map.get(k))
                .map(|v| playtime_minutes_from_value(v).saturating_mul(60_000))
                .unwrap_or(0);
            if remote_ms > existing_ms.saturating_add(60_000) {
                let target_key = existing_key.unwrap_or_else(|| config_name.clone());
                playtime_map.insert(
                    target_key,
                    json!({
                        "totalMs": remote_ms,
                        "updatedAt": now_ms(),
                        "source": "mobile-sync",
                    }),
                );
                playtime_dirty = true;
                outcome.playtime_updates += 1;
            }
        }
    }

    if prefs_dirty {
        let mut next_prefs = prefs.clone();
        if let Some(obj) = next_prefs.as_object_mut() {
            obj.insert("finishedGames".to_string(), json!(finished_raw));
            let prefs_path = paths.write_user_data_dir.join("preferences.json");
            let _ = atomic_write_json(&prefs_path, &next_prefs);
            outcome.updated_prefs = Some(next_prefs);
        }
    }
    if playtime_dirty {
        let pt_path = paths.write_user_data_dir.join("playtime-totals.json");
        let _ = atomic_write_json(&pt_path, &Value::Object(playtime_map));
    }
    outcome
}

fn file_mtime_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn dir_latest_json_mtime_ms(dir: &Path) -> u64 {
    let mut latest = file_mtime_ms(dir);
    let Ok(entries) = std::fs::read_dir(dir) else {
        return latest;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("json")).unwrap_or(false) {
            latest = latest.max(file_mtime_ms(&p));
        }
    }
    latest
}

/// Fast metadata-only scan of local files that contribute to the Mobile sync snapshot.
/// Excludes `preferences.json` (which rewrites on window-bounds saves) and
/// `dashboard-summary-cache.json` (which rewrites on boot); mobile-relevant pref keys
/// are hashed separately in `compute_local_library_fingerprint`.
fn latest_local_library_mtime_ms(paths: &AppPaths) -> u64 {
    let mut latest = 0u64;
    for path in [
        &paths.write_user_data_dir.join("playtime-totals.json"),
        &paths.read_user_data_dir.join("playtime-totals.json"),
        &preserved_mobile_games_cache_path(paths),
    ] {
        latest = latest.max(file_mtime_ms(path));
    }
    let read_configs_dir = paths.read_user_data_dir.join("configs");
    let read_ach_cache_dir = paths.read_user_data_dir.join("ach_cache");
    for dir in [
        paths.write_configs_dir.as_path(),
        read_configs_dir.as_path(),
        paths.write_ach_cache_dir.as_path(),
        read_ach_cache_dir.as_path(),
    ] {
        latest = latest.max(dir_latest_json_mtime_ms(dir));
    }
    latest
}

/// Computes a lightweight fingerprint combining library file mtimes and ONLY the
/// preference keys that affect the mobile sync snapshot (`finishedGames`, blacklists).
/// Runs in <2 ms with zero image/ThumbCache IO so unchanged startups never burn CPU/RAM.
fn compute_local_library_fingerprint(paths: &AppPaths, prefs: &Value) -> String {
    let mtime_ms = latest_local_library_mtime_ms(paths);
    let mobile_prefs = json!({
        "finishedGames": prefs.get("finishedGames").unwrap_or(&Value::Null),
        "blacklistedAppIds": prefs.get("blacklistedAppIds").unwrap_or(&Value::Null),
        "blacklistedConfigKeys": prefs.get("blacklistedConfigKeys").unwrap_or(&Value::Null),
        "hiddenGames": prefs.get("hiddenGames").unwrap_or(&Value::Null),
    });
    let mut hasher = Sha256::new();
    hasher.update(mtime_ms.to_le_bytes());
    if let Ok(bytes) = serde_json::to_vec(&mobile_prefs) {
        hasher.update(&bytes);
    }
    URL_SAFE_NO_PAD.encode(hasher.finalize())
}

async fn upload_snapshot_with_auth(
    paths: &AppPaths,
    prefs: &Value,
    auth: &mut DriveAuth,
    client: &reqwest::Client,
    state_prefs_sync: Option<&std::sync::Mutex<Value>>,
    allow_mtime_fast_skip: bool,
) -> Result<(String, u64, bool), String> {
    let _guard = sync_mutex().lock().await;

    // 1. Ensure valid OAuth token BEFORE building the snapshot.
    let mut token = ensure_access_token(auth, paths, client, false).await?;

    // 2. Check existing remote file metadata (reusing cached sync_file_id when valid).
    let remote_info = match drive_find_sync_file(client, &token, &auth.sync_file_id).await {
        Ok(info) => info,
        Err(DriveFailure::Unauthorized) => {
            token = ensure_access_token(auth, paths, client, true).await?;
            drive_find_sync_file(client, &token, &auth.sync_file_id)
                .await
                .map_err(DriveFailure::into_message)?
        }
        Err(other) => return Err(other.into_message()),
    };

    // 3. True two-way sync: only download the remote snapshot when its Drive
    //    md5Checksum / modifiedTime changed since our last sync. When skipped,
    //    preserve Mobile-only games from our small local cache file.
    let mut effective_prefs = prefs.clone();
    let mut preserved_mobile_games: Vec<Value> = Vec::new();
    let mut merged_from_mobile = false;

    if let Some(ref info) = remote_info {
        auth.sync_file_id = info.id.clone();
        if should_pull_remote_snapshot(auth, info) {
            let remote_json = match drive_download_sync_file(client, &token, &info.id).await {
                Ok(v) => v,
                Err(DriveFailure::Unauthorized) => {
                    token = ensure_access_token(auth, paths, client, true).await?;
                    drive_download_sync_file(client, &token, &info.id)
                        .await
                        .ok()
                        .flatten()
                }
                Err(_) => None,
            };
            if let Some(remote_doc) = remote_json {
                let paths_clone = paths.clone();
                let prefs_clone = effective_prefs.clone();
                let last_sync = auth.last_sync_at_ms;
                let merge_out = tokio::task::spawn_blocking(move || {
                    let out = merge_remote_snapshot_into_desktop(
                        &paths_clone,
                        &prefs_clone,
                        &remote_doc,
                        last_sync,
                    );
                    save_preserved_mobile_games(&paths_clone, &out.preserved_mobile_games);
                    out
                })
                .await
                .unwrap_or_default();
                if let Some(updated_prefs) = merge_out.updated_prefs {
                    effective_prefs = updated_prefs.clone();
                    if let Some(lock) = state_prefs_sync {
                        if let Ok(mut g) = lock.lock() {
                            *g = updated_prefs;
                        }
                    }
                    merged_from_mobile = true;
                }
                if merge_out.playtime_updates > 0 {
                    merged_from_mobile = true;
                }
                preserved_mobile_games = merge_out.preserved_mobile_games;
                if info.modified_ms > 0 {
                    auth.last_remote_modified_ms = info.modified_ms;
                }
                if !info.md5_checksum.is_empty() {
                    auth.last_remote_md5 = info.md5_checksum.clone();
                }
            }
        } else {
            // Fast path for background startup sync: when remote Drive MD5 is unchanged
            // AND neither library files nor mobile-relevant prefs changed since our last
            // sync, skip building the multi-MB snapshot & reading ThumbCache completely.
            if allow_mtime_fast_skip
                && !auth.last_payload_hash.is_empty()
                && auth.last_sync_at_ms > 0
            {
                let paths_for_stat = paths.clone();
                let prefs_for_stat = effective_prefs.clone();
                let current_fp = tokio::task::spawn_blocking(move || {
                    compute_local_library_fingerprint(&paths_for_stat, &prefs_for_stat)
                })
                .await
                .unwrap_or_default();
                if !current_fp.is_empty() && !auth.last_local_fingerprint.is_empty() && current_fp == auth.last_local_fingerprint {
                    if info.modified_ms > 0 {
                        auth.last_remote_modified_ms = info.modified_ms;
                    }
                    if !info.md5_checksum.is_empty() {
                        auth.last_remote_md5 = info.md5_checksum.clone();
                    }
                    auth.last_sync_ok = Some(true);
                    let games_count = auth.games_count;
                    auth.last_sync_message = format!("Library is up to date ({games_count} games)");
                    let _ = save_auth(paths, auth);
                    return Ok((auth.last_sync_message.clone(), games_count, false));
                }
            }
            let paths_clone = paths.clone();
            preserved_mobile_games = tokio::task::spawn_blocking(move || {
                load_preserved_mobile_games(&paths_clone)
            })
            .await
            .unwrap_or_default();
        }
    }

    // 4. Build snapshot off the async worker thread (with persistent ThumbCache!).
    let paths_for_build = paths.clone();
    let prefs_for_build = effective_prefs.clone();
    let preserved_for_build = preserved_mobile_games;
    let snapshot = tokio::task::spawn_blocking(move || {
        build_snapshot_with_preserved(&paths_for_build, &prefs_for_build, Utc::now(), &preserved_for_build)
    })
    .await
    .map_err(|e| format!("Failed building sync snapshot: {e}"))?;

    let games_count = snapshot
        .get("games")
        .and_then(Value::as_array)
        .map(|games| games.len() as u64)
        .unwrap_or(0);
    let payload_hash = canonical_snapshot_hash(&snapshot);

    // 5. Skip redundant multi-MB upload when content hash is identical and Drive file exists.
    if !merged_from_mobile
        && remote_info.is_some()
        && !auth.last_payload_hash.is_empty()
        && auth.last_payload_hash == payload_hash
    {
        if let Some(ref info) = remote_info {
            if info.modified_ms > 0 {
                auth.last_remote_modified_ms = info.modified_ms;
            }
            if !info.md5_checksum.is_empty() {
                auth.last_remote_md5 = info.md5_checksum.clone();
            }
        }
        auth.last_sync_at_ms = now_ms();
        auth.last_sync_ok = Some(true);
        auth.games_count = games_count;
        auth.last_local_fingerprint = compute_local_library_fingerprint(paths, &effective_prefs);
        auth.last_sync_message = format!("Library is up to date ({games_count} games)");
        let _ = save_auth(paths, auth);
        return Ok((auth.last_sync_message.clone(), games_count, false));
    }

    let body_bytes =
        serde_json::to_vec(&snapshot).map_err(|e| format!("Failed to encode snapshot: {e}"))?;

    let file_id = match remote_info {
        Some(info) => info.id,
        None => match drive_create_sync_file(client, &token).await {
            Ok(id) => id,
            Err(DriveFailure::Unauthorized) => {
                token = ensure_access_token(auth, paths, client, true).await?;
                drive_create_sync_file(client, &token)
                    .await
                    .map_err(DriveFailure::into_message)?
            }
            Err(other) => return Err(other.into_message()),
        },
    };
    auth.sync_file_id = file_id.clone();

    let upload_res = match drive_upload_media(client, &token, &file_id, body_bytes.clone()).await {
        Ok(meta) => Ok(meta),
        Err(DriveFailure::Unauthorized) => {
            token = ensure_access_token(auth, paths, client, true).await?;
            drive_upload_media(client, &token, &file_id, body_bytes)
                .await
                .map_err(DriveFailure::into_message)
        }
        Err(other) => Err(other.into_message()),
    };

    match upload_res {
        Ok((remote_mod_ms, remote_md5)) => {
            auth.last_sync_at_ms = now_ms();
            auth.last_sync_ok = Some(true);
            auth.games_count = games_count;
            auth.last_payload_hash = payload_hash;
            auth.last_local_fingerprint = compute_local_library_fingerprint(paths, &effective_prefs);
            if remote_mod_ms > 0 {
                auth.last_remote_modified_ms = remote_mod_ms;
            }
            if !remote_md5.is_empty() {
                auth.last_remote_md5 = remote_md5;
            }
            auth.last_sync_message = if merged_from_mobile {
                format!("Merged mobile edits and synced {games_count} games to Google Drive")
            } else {
                format!("Synced {games_count} games to Google Drive")
            };
            let _ = save_auth(paths, auth);
            Ok((auth.last_sync_message.clone(), games_count, merged_from_mobile))
        }
        Err(err) => {
            auth.last_sync_ok = Some(false);
            auth.last_sync_message = err.clone();
            let _ = save_auth(paths, auth);
            Err(err)
        }
    }
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn mobile_sync_status(state: State<'_, AppState>) -> Result<Value, String> {
    let paths = state.paths.clone();
    let auth = tokio::task::spawn_blocking(move || load_auth(&paths))
        .await
        .ok()
        .flatten();
    Ok(status_json(auth.as_ref()))
}

#[tauri::command]
pub async fn mobile_sync_connect(payload: Option<Value>, state: State<'_, AppState>) -> Result<Value, String> {
    if CONNECT_IN_FLIGHT
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(json!({
            "success": false,
            "error": "Google sign-in is already in progress. Complete it in your browser.",
        }));
    }
    let result = mobile_sync_connect_inner(payload, state).await;
    CONNECT_IN_FLIGHT.store(false, Ordering::SeqCst);
    Ok(result)
}

async fn mobile_sync_connect_inner(_payload: Option<Value>, state: State<'_, AppState>) -> Value {
    let paths = state.paths.clone();
    let prefs = state
        .prefs
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| json!({}));
    let existing = load_auth(&paths);
    let Some(broker_base) = resolve_auth_broker_url() else {
        return json!({
            "success": false,
            "error": "Google Drive sign-in service is not configured in this build yet. Set NOVIUM_AUTH_BROKER_URL to your deployed auth broker URL.",
        });
    };

    let listener = match TcpListener::bind("127.0.0.1:0") {
        Ok(listener) => listener,
        Err(err) => {
            return json!({
                "success": false,
                "error": format!("Could not start the local sign-in listener: {err}"),
            });
        }
    };
    let port = match listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(err) => {
            return json!({
                "success": false,
                "error": format!("Could not read the local sign-in port: {err}"),
            });
        }
    };
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");
    let verifier = random_urlsafe_token(64);
    let challenge = pkce_challenge(&verifier);
    let state_token = random_urlsafe_token(24);
    let auth_url = match build_broker_start_url(&broker_base, &redirect_uri, &state_token, &challenge) {
        Ok(url) => url,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    let expected_state = state_token.clone();
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<String, String>>();
    std::thread::spawn(move || {
        let result = accept_oauth_callback(listener, &expected_state, OAUTH_TIMEOUT);
        let _ = tx.send(result);
    });

    if let Err(err) = open_system_browser(&auth_url) {
        return json!({ "success": false, "error": err });
    }

    let ticket = match tokio::time::timeout(Duration::from_secs(190), rx).await {
        Ok(Ok(Ok(ticket))) => ticket,
        Ok(Ok(Err(err))) => {
            let canceled = err.contains("canceled");
            return json!({ "success": false, "canceled": canceled, "error": err });
        }
        Ok(Err(_)) => {
            return json!({ "success": false, "error": "Google sign-in was interrupted. Try again." });
        }
        Err(_) => {
            return json!({ "success": false, "error": "Google sign-in timed out. Try again." });
        }
    };

    let client = match http_client() {
        Ok(client) => client,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    let token_response = client
        .post(format!("{broker_base}/v1/google/token"))
        .json(&json!({
            "ticket": ticket.as_str(),
            "code_verifier": verifier.as_str(),
        }))
        .send()
        .await;
    let token_response = match token_response {
        Ok(response) => response,
        Err(err) => {
            return json!({
                "success": false,
                "error": format!("Could not reach Novium sign-in service: {err}"),
            });
        }
    };
    if !token_response.status().is_success() {
        let error = describe_token_error(token_response).await;
        return json!({ "success": false, "error": error });
    }
    let token_body: Value = match token_response.json().await {
        Ok(body) => body,
        Err(err) => {
            return json!({
                "success": false,
                "error": format!("Invalid Google token response: {err}"),
            });
        }
    };
    let access_token = token_body
        .get("access_token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if access_token.is_empty() {
        return json!({ "success": false, "error": "Google did not return an access token." });
    }
    let refresh_token = token_body
        .get("refresh_token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            existing
                .as_ref()
                .filter(|a| a.auth_mode == AUTH_MODE_BROKER)
                .map(|a| a.refresh_token.clone())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_default();
    let expires_in = token_body.get("expires_in").and_then(value_as_u64).unwrap_or(3600);
    let now = now_ms();
    let mut email = token_body
        .get("email")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_default();
    if email.is_empty() {
        email = fetch_userinfo_email(&client, &access_token).await.unwrap_or_default();
    }
    if email.is_empty() {
        email = "Google account".to_string();
    }

    let mut auth = DriveAuth {
        auth_mode: AUTH_MODE_BROKER.to_string(),
        access_token,
        refresh_token,
        expires_at_ms: now.saturating_add(expires_in.saturating_mul(1000)),
        email: email.clone(),
        connected_at_ms: now,
        last_sync_at_ms: existing.as_ref().map(|a| a.last_sync_at_ms).unwrap_or(0),
        last_sync_ok: existing.as_ref().and_then(|a| a.last_sync_ok),
        last_sync_message: existing.as_ref().map(|a| a.last_sync_message.clone()).unwrap_or_default(),
        games_count: existing.as_ref().map(|a| a.games_count).unwrap_or(0),
        sync_file_id: existing.as_ref().map(|a| a.sync_file_id.clone()).unwrap_or_default(),
        last_payload_hash: String::new(),
        last_remote_modified_ms: 0,
        last_remote_md5: String::new(),
        last_local_fingerprint: String::new(),
    };
    if let Err(err) = save_auth(&paths, &auth) {
        return json!({ "success": false, "error": err });
    }

    match upload_snapshot_with_auth(&paths, &prefs, &mut auth, &client, Some(&state.prefs), false).await {
        Ok((message, games_count, _)) => json!({
            "success": true,
            "connected": true,
            "email": email,
            "message": format!("Connected {email}. {message}."),
            "gamesCount": games_count,
            "status": status_json(Some(&auth)),
        }),
        Err(err) => json!({
            "success": true,
            "connected": true,
            "email": email,
            "syncOk": false,
            "warning": err.clone(),
            "message": format!("Connected {email}, but the first sync failed: {err}"),
            "status": status_json(Some(&auth)),
        }),
    }
}

#[tauri::command]
pub async fn mobile_sync_disconnect(state: State<'_, AppState>) -> Result<Value, String> {
    let paths = state.paths.clone();
    let existing = tokio::task::spawn_blocking({
        let p = paths.clone();
        move || load_auth(&p)
    })
    .await
    .ok()
    .flatten();

    // Best-effort OAuth token revocation so disconnecting truly revokes Google access.
    if let Some(auth) = existing {
        let token_to_revoke = if !auth.refresh_token.is_empty() {
            auth.refresh_token
        } else {
            auth.access_token
        };
        if !token_to_revoke.is_empty() {
            if let Ok(client) = http_client() {
                let _ = client
                    .post(GOOGLE_REVOKE_URL)
                    .form(&[("token", token_to_revoke.as_str())])
                    .timeout(Duration::from_secs(5))
                    .send()
                    .await;
            }
        }
    }

    let path = auth_path(&paths);
    if path.is_file() {
        if let Err(err) = std::fs::remove_file(&path) {
            return Ok(json!({
                "success": false,
                "connected": true,
                "error": format!("Could not remove local Google Drive credentials: {err}"),
            }));
        }
    }
    Ok(json!({ "success": true, "connected": false }))
}

#[tauri::command]
pub async fn mobile_sync_sync_now(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(mobile_sync_sync_now_inner(state).await)
}

async fn mobile_sync_sync_now_inner(state: State<'_, AppState>) -> Value {
    let paths = state.paths.clone();
    let prefs = state
        .prefs
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| json!({}));
    let Some(mut auth) = tokio::task::spawn_blocking({
        let p = paths.clone();
        move || load_auth(&p)
    })
    .await
    .ok()
    .flatten() else {
        return json!({
            "success": false,
            "connected": false,
            "error": "Google Drive is not connected.",
        });
    };
    if !auth.is_connected() {
        return json!({
            "success": false,
            "connected": false,
            "error": "Google Drive is not connected.",
        });
    }
    let client = match http_client() {
        Ok(client) => client,
        Err(err) => return json!({ "success": false, "connected": true, "error": err }),
    };
    match upload_snapshot_with_auth(&paths, &prefs, &mut auth, &client, Some(&state.prefs), false).await {
        Ok((message, games_count, merged)) => json!({
            "success": true,
            "connected": true,
            "message": message,
            "gamesCount": games_count,
            "mergedFromMobile": merged,
            "status": status_json(Some(&auth)),
        }),
        Err(err) => json!({
            "success": false,
            "connected": true,
            "error": err,
            "status": status_json(Some(&auth)),
        }),
    }
}

/// Silently syncs with Google Drive shortly after desktop boot so Mobile edits
/// (such as Finished toggles or playtime) appear without manual Sync clicks.
pub async fn sync_on_startup_background(app: tauri::AppHandle) {
    use tauri::{Emitter, Manager};

    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let paths = state.paths.clone();
    let Some(mut auth) = tokio::task::spawn_blocking({
        let p = paths.clone();
        move || load_auth(&p)
    })
    .await
    .ok()
    .flatten() else {
        return;
    };
    if !auth.is_connected() || auth.needs_reconnect() {
        return;
    }
    let prefs = state
        .prefs
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| json!({}));
    let Ok(client) = http_client() else {
        return;
    };
    match upload_snapshot_with_auth(&paths, &prefs, &mut auth, &client, Some(&state.prefs), true).await {
        Ok((message, games_count, merged)) => {
            append_app_log(
                &paths.logs_dir,
                "INFO",
                &format!("Startup phone sync: {message} ({games_count} games)."),
            );
            if merged {
                let _ = app.emit("configs:changed", json!({ "action": "mobile-sync" }));
            }
        }
        Err(err) => append_app_log(
            &paths.logs_dir,
            "WARN",
            &format!("Startup phone sync failed: {err}"),
        ),
    }
}

static DEBOUNCED_SYNC_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Schedules a debounced background sync (5s) after Desktop preference changes
/// that affect Mobile (`finishedGames`, `blacklistedAppIds`, `blacklistedConfigKeys`).
pub fn schedule_debounced_sync_detached(paths: AppPaths) {
    let gen = DEBOUNCED_SYNC_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        if DEBOUNCED_SYNC_GEN.load(std::sync::atomic::Ordering::SeqCst) != gen {
            return;
        }
        let Some(mut auth) = tokio::task::spawn_blocking({
            let p = paths.clone();
            move || load_auth(&p)
        })
        .await
        .ok()
        .flatten() else {
            return;
        };
        if !auth.is_connected() || auth.needs_reconnect() {
            return;
        }
        let prefs = tokio::task::spawn_blocking({
            let p = paths.clone();
            move || crate::commands::prefs::load_or_init_prefs(&p)
        })
        .await
        .unwrap_or_else(|_| json!({}));
        let Ok(client) = http_client() else {
            return;
        };
        match upload_snapshot_with_auth(&paths, &prefs, &mut auth, &client, None, false).await {
            Ok((message, games_count, _)) => append_app_log(
                &paths.logs_dir,
                "INFO",
                &format!("Auto phone sync: {message} ({games_count} games)."),
            ),
            Err(err) => append_app_log(
                &paths.logs_dir,
                "WARN",
                &format!("Auto phone sync failed: {err}"),
            ),
        }
    });
}

/// Uploads the desktop library snapshot to Google Drive after an exit-save backup.
/// Silently no-ops when the user has not connected Google Drive.
pub fn sync_after_exit(paths: &AppPaths, prefs: &Value, config_name: &str) {
    let Some(auth) = load_auth(paths) else {
        return;
    };
    if !auth.is_connected() {
        return;
    }
    let trimmed = config_name.trim();
    if !trimmed.is_empty() {
        let canonical = find_config_by_name(paths, prefs, trimmed)
            .ok()
            .and_then(|cfg| {
                cfg.get("name")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
            })
            .unwrap_or_else(|| trimmed.to_string());
        let _ = refresh_summary_entries_on_disk(paths, prefs, &[canonical]);
    }
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(err) => {
            append_app_log(
                &paths.logs_dir,
                "WARN",
                &format!("Phone sync skipped: could not start async runtime: {err}"),
            );
            return;
        }
    };
    runtime.block_on(async {
        let mut auth = auth;
        let client = match http_client() {
            Ok(client) => client,
            Err(err) => {
                append_app_log(
                    &paths.logs_dir,
                    "WARN",
                    &format!("Exit save phone sync failed for \"{trimmed}\": {err}"),
                );
                return;
            }
        };
        match upload_snapshot_with_auth(paths, prefs, &mut auth, &client, None, false).await {
            Ok((message, games_count, _)) => append_app_log(
                &paths.logs_dir,
                "INFO",
                &format!("Exit save phone sync: {message} ({games_count} games) after \"{trimmed}\"."),
            ),
            Err(err) => append_app_log(
                &paths.logs_dir,
                "WARN",
                &format!("Exit save phone sync failed for \"{trimmed}\": {err}"),
            ),
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::atomic_write_json;
    use std::path::Path;

    fn test_paths(temp: &Path) -> AppPaths {
        let paths = crate::paths::resolve_app_paths(
            temp.join("resources"),
            temp.join("roaming"),
            false,
        );
        std::fs::create_dir_all(&paths.write_configs_dir).unwrap();
        std::fs::create_dir_all(&paths.write_ach_cache_dir).unwrap();
        std::fs::create_dir_all(&paths.write_schema_dir).unwrap();
        std::fs::create_dir_all(&paths.write_user_data_dir).unwrap();
        paths
    }

    #[test]
    fn test_latest_local_library_mtime_ms_tracks_edits() {
        let dir = tempfile::tempdir().unwrap();
        let paths = test_paths(dir.path());
        let p1 = json!({"finishedGames": [], "windowBounds": {"x": 10}});
        let p2 = json!({"finishedGames": [], "windowBounds": {"x": 200}});
        let p3 = json!({"finishedGames": ["Hades"], "windowBounds": {"x": 200}});
        let fp1 = compute_local_library_fingerprint(&paths, &p1);
        let fp2 = compute_local_library_fingerprint(&paths, &p2);
        assert_eq!(fp1, fp2, "unrelated windowBounds pref edit must not bust fingerprint");
        let fp3 = compute_local_library_fingerprint(&paths, &p3);
        assert_ne!(fp1, fp3, "finishedGames edit must bust fingerprint");

        std::thread::sleep(Duration::from_millis(25));
        atomic_write_json(
            &paths.write_configs_dir.join("game.json"),
            &json!({"name": "game", "platform": "steam"}),
        )
        .unwrap();
        let t2 = latest_local_library_mtime_ms(&paths);
        assert!(t2 > 0);
        let fp4 = compute_local_library_fingerprint(&paths, &p3);
        assert_ne!(fp3, fp4, "config file edit must bust fingerprint");
    }

    #[test]
    fn test_platform_mapping_matches_mobile() {
        assert_eq!(platform_id("steam-official"), "steam");
        assert_eq!(platform_id("steam"), "steam");
        assert_eq!(platform_id("epic-official"), "epic");
        assert_eq!(platform_id("PSN"), "playstation");
        assert_eq!(platform_id("playstation-5"), "playstation");
        assert_eq!(platform_id("xbox-pc"), "xbox");
        assert_eq!(platform_id("nintendo-switch"), "nintendo");
        assert_eq!(platform_id("retroachievements"), "retroachievements");
        assert_eq!(platform_id("android"), "android");
        assert_eq!(platform_id("emulator"), "emulator");
        assert_eq!(platform_id("pc"), "pc");
        assert_eq!(platform_id("windows"), "pc");
        assert_eq!(platform_id("something-else"), "other");
    }

    #[test]
    fn test_normalize_title_key_and_humanize() {
        assert_eq!(normalize_title_key("  Black Myth: Wukong  "), "black myth wukong");
        assert_eq!(normalize_title_key("Batman\u{fffd}\u{fffd} Arkham Knight (Steam)"), "batman arkham knight steam");
        assert_eq!(humanize_achievement_id("ACH_SPECIAL_KILL"), "ACH SPECIAL KILL");
        assert_eq!(humanize_achievement_id("killSomeEnemies"), "Kill Some Enemies");
        assert_eq!(humanize_achievement_id("01_Prologue"), "01 Prologue");
    }

    #[test]
    fn test_pkce_challenge_rfc_vector() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(
            pkce_challenge(verifier),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn test_normalize_broker_url_validation() {
        assert_eq!(
            normalize_broker_url("https://novium-auth.example.workers.dev/"),
            Some("https://novium-auth.example.workers.dev".to_string())
        );
        assert_eq!(
            normalize_broker_url("http://127.0.0.1:8787/"),
            Some("http://127.0.0.1:8787".to_string())
        );
        assert_eq!(normalize_broker_url("http://evil.example"), None);
        assert_eq!(normalize_broker_url("https://example.com?foo=bar"), None);
        assert_eq!(normalize_broker_url(""), None);
    }

    #[test]
    fn test_build_broker_start_url_has_expected_params() {
        let url = build_broker_start_url(
            "https://novium-auth.example.workers.dev/",
            "http://127.0.0.1:43210/callback",
            "state-xyz-12345678",
            "challenge-abc",
        )
        .unwrap();
        let parsed = url::Url::parse(&url).unwrap();
        assert_eq!(parsed.host_str(), Some("novium-auth.example.workers.dev"));
        assert_eq!(parsed.path(), "/v1/google/start");
        let params: HashMap<String, String> = parsed.query_pairs().into_owned().collect();
        assert_eq!(
            params.get("redirect_uri").map(String::as_str),
            Some("http://127.0.0.1:43210/callback")
        );
        assert_eq!(params.get("code_challenge_method").map(String::as_str), Some("S256"));
        assert_eq!(params.get("code_challenge").map(String::as_str), Some("challenge-abc"));
        assert_eq!(params.get("state").map(String::as_str), Some("state-xyz-12345678"));
        assert!(!params.contains_key("client_id"));
    }

    #[test]
    fn test_callback_parsing() {
        assert_eq!(
            parse_callback_target("/callback?ticket=tkt123&state=st1", "st1"),
            CallbackOutcome::Ticket("tkt123".to_string())
        );
        assert_eq!(
            parse_callback_target("/?ticket=tkt456&state=st1", "st1"),
            CallbackOutcome::Ticket("tkt456".to_string())
        );
        assert_eq!(
            parse_callback_target("/callback?error=access_denied&state=st1", "st1"),
            CallbackOutcome::Error("Google sign-in was canceled.".to_string())
        );
        assert_eq!(
            parse_callback_target("/callback?error=access_denied&state=wrong", "st1"),
            CallbackOutcome::Mismatch
        );
        assert_eq!(
            parse_callback_target("/callback?ticket=tkt123&state=other", "st1"),
            CallbackOutcome::Mismatch
        );
        assert_eq!(parse_callback_target("/favicon.ico", "st1"), CallbackOutcome::Ignore);
        assert_eq!(parse_callback_target("http://evil.example/?ticket=x", "st1"), CallbackOutcome::Ignore);
    }

    #[test]
    fn test_legacy_auth_needs_reconnect() {
        let legacy = DriveAuth::from_value(&json!({
            "clientId": "old-id",
            "clientSecret": "old-secret",
            "accessToken": "tok",
            "refreshToken": "ref",
            "email": "player@gmail.com"
        }));
        assert!(legacy.is_connected());
        assert!(legacy.needs_reconnect());
        let st = status_json_with_broker(Some(&legacy), true);
        assert_eq!(st["connected"], true);
        assert_eq!(st["needsReconnect"], true);
        assert_eq!(st["brokerConfigured"], true);
        assert!(st.get("clientId").is_none());
        assert!(st.get("hasClientSecret").is_none());

        let broker = DriveAuth::from_value(&json!({
            "authMode": "broker",
            "accessToken": "tok",
            "refreshToken": "ref",
            "email": "player@gmail.com"
        }));
        assert!(broker.is_connected());
        assert!(!broker.needs_reconnect());
    }

    #[test]
    fn test_build_snapshot_from_desktop_data() {
        let temp = tempfile::tempdir().unwrap();
        let paths = test_paths(temp.path());
        let schema_dir = paths.write_schema_dir.join("steam").join("12345");
        std::fs::create_dir_all(&schema_dir).unwrap();
        std::fs::write(
            schema_dir.join("achievements.json"),
            serde_json::to_string(&json!([
                {
                    "name": "ACH_ONE",
                    "displayName": {"english": "First!"},
                    "description": {"english": "Do the first thing"},
                    "hidden": 0
                },
                {
                    "name": "ACH_TWO",
                    "displayName": "Second",
                    "description": "Do the second thing",
                    "hidden": 1
                }
            ]))
            .unwrap(),
        )
        .unwrap();
        std::fs::write(
            paths.write_ach_cache_dir.join("Test Game Deluxe_steam_achievements_cache.json"),
            serde_json::to_string(&json!({
                "ACH_ONE": {"earned": true, "earned_time": 1767323045},
                "ACH_TWO": {"earned": false, "earned_time": 0}
            }))
            .unwrap(),
        )
        .unwrap();
        let cfg = json!({
            "name": "Test Game Deluxe",
            "displayName": "Test Game: Deluxe",
            "platform": "steam",
            "appid": "12345",
            "addedAt": "2026-01-02T03:04:05Z",
            "config_path": schema_dir.to_string_lossy(),
            "save_path": "",
        });
        atomic_write_json(&paths.write_configs_dir.join("Test Game Deluxe.json"), &cfg).unwrap();
        atomic_write_json(
            &paths.write_user_data_dir.join("dashboard-summary.json"),
            &json!({
                "entries": {
                    "Test Game Deluxe": {
                        "unlocked": 1,
                        "total": 2,
                        "pct": 50,
                        "verified": true,
                        "platform": "steam",
                        "updated": 1767323045000u64
                    },
                    "Second Game (Steam)": {
                        "unlocked": 3,
                        "total": 10,
                        "pct": 30,
                        "verified": true,
                        "platform": "steam-official",
                        "updated": 1767323045000u64
                    }
                }
            }),
        )
        .unwrap();
        atomic_write_json(
            &paths.write_user_data_dir.join("playtime-totals.json"),
            &json!({
                "Test Game Deluxe": {"totalMs": 5_400_000u64, "updatedAt": 1767323045000u64},
                "Second Game (Steam)": {"totalMs": 3_600_000u64, "updatedAt": 1767323045000u64}
            }),
        )
        .unwrap();
        atomic_write_json(
            &paths.write_user_data_dir.join("playtime-last-played.json"),
            &json!({
                "Test Game Deluxe": 1767323045000u64,
                "Second Game (Steam)": 1767323045000u64
            }),
        )
        .unwrap();

        let exported_at = Utc.with_ymd_and_hms(2026, 1, 5, 12, 0, 0).unwrap();
        let snapshot = build_snapshot(&paths, &json!({}), exported_at);
        assert_eq!(snapshot["app"], "Novium");
        assert_eq!(snapshot["schema"], "novium.sync.v1");
        assert_eq!(snapshot["version"], 1);
        assert_eq!(snapshot["exportedAt"], "2026-01-05T12:00:00.000Z");
        assert_eq!(snapshot["accounts"], json!([]));

        let games = snapshot["games"].as_array().unwrap();
        assert_eq!(games.len(), 2);

        let first = games.iter().find(|g| g["title"] == "Test Game: Deluxe").unwrap();
        assert_eq!(first["id"], "desktop_test_game_deluxe");
        assert_eq!(first["platform"], "steam");
        assert_eq!(first["status"], "playing");
        assert_eq!(
            first["coverUrl"],
            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/12345/library_600x900.jpg"
        );
        assert_eq!(first["playtimeMinutes"], 90);
        assert_eq!(first["addedAt"], "2026-01-02T03:04:05.000Z");
        assert_eq!(first["lastPlayedAt"], "2026-01-02T03:04:05.000Z");
        assert_eq!(first["sourceGameId"], "12345");
        assert_eq!(first["summaryTotal"], 2);
        assert_eq!(first["summaryUnlocked"], 1);
        let achs = first["achievements"].as_array().unwrap();
        assert_eq!(achs.len(), 2);
        assert_eq!(achs[0]["id"], "ACH_ONE");
        assert_eq!(achs[0]["name"], "First!");
        assert_eq!(achs[0]["description"], "Do the first thing");
        assert_eq!(achs[0]["unlocked"], true);
        assert_eq!(achs[0]["unlockedAt"], "2026-01-02T03:04:05.000Z");
        assert_eq!(achs[1]["id"], "ACH_TWO");
        assert_eq!(achs[1]["unlocked"], false);
        assert_eq!(achs[1]["hidden"], true);
        assert!(achs[1].get("unlockedAt").is_none());

        let second = games.iter().find(|g| g["title"] == "Second Game (Steam)").unwrap();
        assert_eq!(second["id"], "desktop_second_game_steam");
        assert_eq!(second["platform"], "steam");
        assert_eq!(second["status"], "playing");
        assert_eq!(second["playtimeMinutes"], 60);
        assert_eq!(second["summaryTotal"], 10);
        assert_eq!(second["summaryUnlocked"], 3);
        assert_eq!(second["achievements"], json!([]));

        assert_eq!(snapshot["desktop"]["configFormat"], "novium-desktop-configs-v1");
        assert_eq!(snapshot["desktop"]["configs"].as_array().unwrap().len(), 1);
        assert_eq!(snapshot["desktop"]["playtimeTotals"]["Test Game: Deluxe"], 90);
        assert_eq!(snapshot["desktop"]["playtimeTotals"]["Second Game (Steam)"], 60);
        assert_eq!(
            snapshot["desktop"]["dashboardSummary"]["entries"]["Test Game Deluxe"]["total"],
            2
        );
    }

    #[test]
    fn test_build_snapshot_excludes_blacklisted_games() {
        let temp = tempfile::tempdir().unwrap();
        let paths = test_paths(temp.path());
        atomic_write_json(
            &paths.write_configs_dir.join("Visible Game.json"),
            &json!({
                "name": "Visible Game",
                "displayName": "Visible Game",
                "platform": "steam",
                "appid": "1001",
                "blacklisted": false
            }),
        )
        .unwrap();
        atomic_write_json(
            &paths.write_configs_dir.join("Hidden Flag Game.json"),
            &json!({
                "name": "Hidden Flag Game",
                "displayName": "Hidden Flag Game",
                "platform": "steam",
                "appid": "1002",
                "blacklisted": true
            }),
        )
        .unwrap();
        atomic_write_json(
            &paths.write_configs_dir.join("Pref Blacklisted Game.json"),
            &json!({
                "name": "Pref Blacklisted Game",
                "displayName": "Pref Blacklisted Game",
                "platform": "steam-official",
                "appid": "1003"
            }),
        )
        .unwrap();
        atomic_write_json(
            &paths.write_user_data_dir.join("dashboard-summary.json"),
            &json!({
                "entries": {
                    "Visible Game": { "unlocked": 5, "total": 10, "platform": "steam" },
                    "Hidden Flag Game": { "unlocked": 1, "total": 10, "platform": "steam" },
                    "Pref Blacklisted Game": { "unlocked": 2, "total": 10, "platform": "steam-official" }
                }
            }),
        )
        .unwrap();

        let prefs = json!({
            "blacklistedConfigKeys": ["1003::steam-official"]
        });
        let snapshot = build_snapshot(&paths, &prefs, Utc::now());
        let games = snapshot["games"].as_array().unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(games[0]["title"], "Visible Game");

        let blacklisted = snapshot["blacklistedGameIds"].as_array().unwrap();
        assert_eq!(
            blacklisted,
            &vec![
                json!("desktop_hidden_flag_game"),
                json!("desktop_pref_blacklisted_game")
            ]
        );
        let summary_entries = snapshot["desktop"]["dashboardSummary"]["entries"]
            .as_object()
            .unwrap();
        assert!(summary_entries.contains_key("Visible Game"));
        assert!(!summary_entries.contains_key("Hidden Flag Game"));
        assert!(!summary_entries.contains_key("Pref Blacklisted Game"));
    }

    #[test]
    fn test_saved_only_achievements_fallback() {
        let saved = json!({
            "ACH_ALPHA": {"earned": true, "earned_time": 1767323045u64},
            "ACH_BETA": {"earned": false, "earned_time": 0}
        });
        let map = saved.as_object().unwrap();
        let (achs, unlocked, latest) = build_achievements_from_saved(map);
        assert_eq!(achs.len(), 2);
        assert_eq!(unlocked, 1);
        assert_eq!(latest, 1_767_323_045_000);
        assert_eq!(achs[0]["name"], "ACH ALPHA");
        assert_eq!(achs[0]["unlocked"], true);
        assert_eq!(achs[0]["unlockedAt"], "2026-01-02T03:04:05.000Z");
        assert_eq!(achs[1]["unlocked"], false);
    }

    #[test]
    fn test_build_snapshot_syncs_finished_games_rarity_and_metadata() {
        let temp = tempfile::tempdir().unwrap();
        let paths = test_paths(temp.path());
        let schema_dir = paths.write_schema_dir.join("steam").join("1817070");
        std::fs::create_dir_all(&schema_dir).unwrap();
        std::fs::write(
            schema_dir.join("achievements.json"),
            serde_json::to_string(&json!([
                {
                    "name": "ACH_STORY",
                    "displayName": {"english": "Story Done"},
                    "description": {"english": "Beat the main story"},
                    "hidden": 0,
                    "icon": "img/a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2.jpg"
                },
                {
                    "name": "ACH_SECRET",
                    "displayName": {"english": "Ultra Rare"},
                    "description": {"english": "Secret challenge"},
                    "hidden": 1
                }
            ]))
            .unwrap(),
        )
        .unwrap();
        std::fs::write(
            schema_dir.join("achievementpercentages.json"),
            serde_json::to_string(&json!({
                "achievementpercentages": {
                    "achievements": [
                        {"name": "ACH_STORY", "percent": 68.4},
                        {"name": "ACH_SECRET", "percent": 2.1}
                    ]
                }
            }))
            .unwrap(),
        )
        .unwrap();
        std::fs::write(
            schema_dir.join("game-details.json"),
            serde_json::to_string(&json!({
                "developers": ["Insomniac Games"],
                "genres": ["Action", "Adventure"]
            }))
            .unwrap(),
        )
        .unwrap();
        atomic_write_json(
            &paths.write_configs_dir.join("Marvel's Spider-Man.json"),
            &json!({
                "name": "Marvel's Spider-Man",
                "displayName": "Marvel's Spider-Man",
                "platform": "steam",
                "appid": "1817070",
                "config_path": schema_dir.to_string_lossy(),
                "save_path": ""
            }),
        )
        .unwrap();
        atomic_write_json(
            &paths.write_configs_dir.join("Active RPG.json"),
            &json!({
                "name": "Active RPG",
                "displayName": "Active RPG",
                "platform": "steam",
                "appid": "99999"
            }),
        )
        .unwrap();

        // Curly apostrophe in prefs still matches straight apostrophe config name.
        let prefs = json!({
            "finishedGames": ["Marvel\u{2019}s Spider-Man"]
        });
        let snapshot = build_snapshot(&paths, &prefs, Utc::now());
        let games = snapshot["games"].as_array().unwrap();
        assert_eq!(games.len(), 2);

        let spidey = games.iter().find(|g| g["title"] == "Marvel's Spider-Man").unwrap();
        assert_eq!(spidey["status"], "completed");
        assert_eq!(spidey["finished"], true);
        assert_eq!(spidey["developer"], "Insomniac Games");
        assert_eq!(spidey["tags"], json!(["Action", "Adventure"]));
        let achs = spidey["achievements"].as_array().unwrap();
        assert_eq!(achs[0]["rarityPercent"], 68.4);
        assert_eq!(achs[1]["rarityPercent"], 2.1);
        assert_eq!(
            achs[0]["iconUrl"],
            "https://shared.fastly.steamstatic.com/community_assets/images/apps/1817070/a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2.jpg"
        );

        let rpg = games.iter().find(|g| g["title"] == "Active RPG").unwrap();
        assert_eq!(rpg["status"], "backlog");
        assert_eq!(rpg["finished"], false);

        assert_eq!(
            snapshot["finishedGameIds"],
            json!(["desktop_marvel_s_spider_man"])
        );
        assert_eq!(
            snapshot["desktop"]["finishedGames"],
            json!(["Marvel\u{2019}s Spider-Man"])
        );
    }

    #[test]
    fn test_thumb_cache_hits_and_two_way_mobile_merge() {
        let temp = tempfile::tempdir().unwrap();
        let paths = test_paths(temp.path());

        // 1. ThumbCache persists and serves cache hit without invoking encoder a second time.
        let dummy_img = temp.path().join("cover.jpg");
        std::fs::write(&dummy_img, b"fake-jpeg-bytes").unwrap();
        let mut cache = ThumbCache::load(&paths);
        let mut encode_calls = 0usize;
        let first = cache.get_or_encode("cover", &dummy_img, |_| {
            encode_calls += 1;
            Some("data:image/jpeg;base64,AAAA".to_string())
        });
        assert_eq!(first.as_deref(), Some("data:image/jpeg;base64,AAAA"));
        assert_eq!(encode_calls, 1);
        cache.save_if_dirty();

        let mut reloaded = ThumbCache::load(&paths);
        let second = reloaded.get_or_encode("cover", &dummy_img, |_| {
            encode_calls += 1;
            Some("data:image/jpeg;base64,BBBB".to_string())
        });
        assert_eq!(second.as_deref(), Some("data:image/jpeg;base64,AAAA"));
        assert_eq!(encode_calls, 1);

        // 2. Two-way merge pulls Mobile finished status, higher playtime, and preserves Mobile-only games.
        atomic_write_json(
            &paths.write_configs_dir.join("Phantom Blade Zero.json"),
            &json!({
                "name": "Phantom Blade Zero",
                "displayName": "Phantom Blade Zero",
                "platform": "steam",
                "appid": "4115450"
            }),
        )
        .unwrap();
        atomic_write_json(
            &paths.write_user_data_dir.join("playtime-totals.json"),
            &json!({
                "Phantom Blade Zero": {"totalMs": 60 * 60_000u64, "updatedAt": 1_767_000_000_000u64}
            }),
        )
        .unwrap();
        let prefs = json!({ "finishedGames": [] });
        let remote = json!({
            "games": [
                {
                    "id": "desktop_phantom_blade_zero",
                    "title": "Phantom Blade Zero",
                    "platform": "steam",
                    "status": "completed",
                    "finished": true,
                    "statusUpdatedAt": "2026-12-29T12:00:00.000Z",
                    "playtimeMinutes": 180
                },
                {
                    "id": "game_manual_zelda",
                    "title": "Tears of the Kingdom",
                    "platform": "nintendo",
                    "status": "playing",
                    "playtimeMinutes": 600
                }
            ]
        });
        let merge_out = merge_remote_snapshot_into_desktop(
            &paths,
            &prefs,
            &remote,
            1_767_000_000_000,
        );
        assert_eq!(merge_out.finished_updates, 1);
        assert_eq!(merge_out.playtime_updates, 1);
        assert_eq!(merge_out.preserved_mobile_games.len(), 1);
        assert_eq!(merge_out.preserved_mobile_games[0]["id"], "game_manual_zelda");
        let updated_prefs = merge_out.updated_prefs.unwrap();
        assert_eq!(updated_prefs["finishedGames"], json!(["Phantom Blade Zero"]));
        let merged_pt = read_sidecar_map(&paths, "playtime-totals.json");
        assert_eq!(playtime_minutes_from_value(&merged_pt["Phantom Blade Zero"]), 180);

        // Built snapshot includes both Desktop game (now finished) and preserved Mobile-only game.
        let snap1 = build_snapshot_with_preserved(
            &paths,
            &updated_prefs,
            Utc.with_ymd_and_hms(2026, 12, 29, 12, 5, 0).unwrap(),
            &merge_out.preserved_mobile_games,
        );
        let snap2 = build_snapshot_with_preserved(
            &paths,
            &updated_prefs,
            Utc.with_ymd_and_hms(2026, 12, 29, 12, 10, 0).unwrap(),
            &merge_out.preserved_mobile_games,
        );
        assert_eq!(snap1["games"].as_array().unwrap().len(), 2);
        // Canonical hash ignores exportedAt so identical libraries skip redundant uploads.
        assert_eq!(canonical_snapshot_hash(&snap1), canonical_snapshot_hash(&snap2));

        // Preserved mobile games cache round-trip and remote md5 skip check.
        save_preserved_mobile_games(&paths, &merge_out.preserved_mobile_games);
        let reloaded = load_preserved_mobile_games(&paths);
        assert_eq!(reloaded.len(), 1);
        assert_eq!(reloaded[0]["id"], "game_manual_zelda");

        let mut auth = DriveAuth {
            last_sync_at_ms: 1_767_000_000_000,
            last_remote_modified_ms: 1_767_000_000_000,
            last_remote_md5: "abc123".to_string(),
            ..Default::default()
        };
        let same = DriveRemoteFileInfo {
            id: "f1".to_string(),
            modified_ms: 1_767_000_005_000,
            size: 1024,
            md5_checksum: "abc123".to_string(),
        };
        assert!(!should_pull_remote_snapshot(&auth, &same));
        let changed = DriveRemoteFileInfo {
            md5_checksum: "def456".to_string(),
            ..same.clone()
        };
        assert!(should_pull_remote_snapshot(&auth, &changed));
        auth.last_remote_md5.clear();
        assert!(should_pull_remote_snapshot(&auth, &same));
    }

    #[test]
    fn test_status_json_without_auth() {
        let status = status_json_with_broker(None, false);
        assert_eq!(status["success"], true);
        assert_eq!(status["connected"], false);
        assert_eq!(status["brokerConfigured"], false);
        assert_eq!(status["needsReconnect"], false);
        assert!(status.get("clientId").is_none());
    }

    #[test]
    #[ignore = "reads the local desktop data folder"]
    fn live_snapshot_smoke() {
        let roaming = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .expect("APPDATA is set on Windows");
        let paths = crate::paths::resolve_app_paths(PathBuf::from("."), roaming, false);
        let prefs = read_json_safe(&paths.write_user_data_dir.join("preferences.json"))
            .unwrap_or_else(|| json!({}));
        let snapshot = build_snapshot(&paths, &prefs, Utc::now());
        let games = snapshot["games"].as_array().unwrap();
        let with_achievements = games
            .iter()
            .filter(|g| {
                g["achievements"]
                    .as_array()
                    .is_some_and(|items| !items.is_empty())
            })
            .count();
        let finished_count = games
            .iter()
            .filter(|g| g["finished"] == true || g["status"] == "completed")
            .count();
        let with_cover = games
            .iter()
            .filter(|g| g["coverUrl"].as_str().is_some_and(|s| !s.is_empty()))
            .count();
        let with_developer = games
            .iter()
            .filter(|g| g["developer"].as_str().is_some_and(|s| !s.is_empty()))
            .count();
        let mut total_achs = 0usize;
        let mut unlocked = 0usize;
        let mut with_icons = 0usize;
        let mut with_rarity = 0usize;
        let mut with_unlocked_at = 0usize;
        for g in games {
            if let Some(items) = g["achievements"].as_array() {
                total_achs += items.len();
                for a in items {
                    if a["unlocked"] == true {
                        unlocked += 1;
                        if a["unlockedAt"].as_str().is_some_and(|s| !s.is_empty()) {
                            with_unlocked_at += 1;
                        }
                    }
                    if a["iconUrl"].as_str().is_some_and(|s| !s.is_empty()) {
                        with_icons += 1;
                    }
                    if a["rarityPercent"].as_f64().is_some() {
                        with_rarity += 1;
                    }
                }
            }
        }
        let bytes = serde_json::to_string(&snapshot).unwrap().len();
        eprintln!(
            "live snapshot: {} games, {} finished, {} covers, {} developers, {} with achs ({} total, {} unlocked, {} timed, {} icons, {} rarity), {} bytes ({:.2} MB)",
            games.len(),
            finished_count,
            with_cover,
            with_developer,
            with_achievements,
            total_achs,
            unlocked,
            with_unlocked_at,
            with_icons,
            with_rarity,
            bytes,
            bytes as f64 / (1024.0 * 1024.0),
        );
        assert!(!games.is_empty(), "expected live desktop games in the snapshot");
        assert!(bytes < 16 * 1024 * 1024, "snapshot must stay under 16 MiB limit");
    }
}
