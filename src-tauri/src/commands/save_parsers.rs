use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use flate2::read::{GzDecoder, ZlibDecoder};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::State;

use crate::app_state::AppState;
use crate::commands::achievements::{normalize_platform_token, read_achievement_data};
use crate::commands::configs::find_config_by_name;
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;

const MAX_SCAN_FILES: usize = 48;
const MAX_FILE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_TOKENS: usize = 4096;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ParserMatchSpec {
    #[serde(default)]
    pub appids: Vec<String>,
    #[serde(default)]
    pub platforms: Vec<String>,
    #[serde(default)]
    pub name_contains: Vec<String>,
    #[serde(default)]
    pub save_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProgressCounterSpec {
    pub key: String,
    pub max: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AchievementRuleSpec {
    pub achievement: String,
    #[serde(default)]
    pub all_tokens: Vec<String>,
    #[serde(default)]
    pub any_tokens: Vec<String>,
    #[serde(default)]
    pub true_flags: Vec<String>,
    #[serde(default)]
    pub min_counters: BTreeMap<String, f64>,
    #[serde(default)]
    pub progress_counter: Option<ProgressCounterSpec>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveParserSpec {
    pub id: String,
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_auto_engine")]
    pub engine: String,
    #[serde(default, rename = "match")]
    pub r#match: ParserMatchSpec,
    #[serde(default)]
    pub save_paths: Vec<String>,
    #[serde(default)]
    pub file_globs: Vec<String>,
    #[serde(default)]
    pub rules: Vec<AchievementRuleSpec>,
    #[serde(default)]
    pub built_in: bool,
}

fn default_true() -> bool {
    true
}

fn default_auto_engine() -> String {
    "auto".to_string()
}

#[derive(Debug, Default)]
pub struct SaveSignals {
    pub detected_engines: BTreeSet<String>,
    pub files_scanned: usize,
    pub latest_mtime: i64,
    pub tokens: BTreeSet<String>,
    pub tokens_lower: HashSet<String>,
    pub counters: BTreeMap<String, f64>,
    pub booleans: BTreeMap<String, bool>,
    pub format_notes: BTreeSet<String>,
    pub compressed_or_encrypted: bool,
}

impl SaveSignals {
    fn push_token(&mut self, raw: &str) {
        let trimmed = raw.trim();
        if trimmed.len() < 4 || trimmed.len() > 128 {
            return;
        }
        let lower = trimmed.to_ascii_lowercase();
        if self.tokens.len() < MAX_TOKENS && self.tokens_lower.insert(lower) {
            self.tokens.insert(trimmed.to_string());
        }
    }

    fn set_bool(&mut self, key: &str, val: bool) {
        let norm = key.trim().to_ascii_lowercase();
        if !norm.is_empty() {
            self.booleans.insert(norm, val);
            if val {
                self.push_token(key);
            }
        }
    }

    fn set_counter(&mut self, key: &str, val: f64) {
        let norm = key.trim().to_ascii_lowercase();
        if !norm.is_empty() && val.is_finite() {
            self.counters
                .entry(norm)
                .and_modify(|prev| {
                    if val > *prev {
                        *prev = val;
                    }
                })
                .or_insert(val);
        }
    }
}

fn crc32_ieee(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn build_crc_name_map(schema_items: &[Value]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for item in schema_items {
        if let Some(name) = ["name", "apiname", "apiName", "id"]
            .iter()
            .find_map(|k| item.get(*k).and_then(Value::as_str))
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let hash = format!("{:08x}", crc32_ieee(name.as_bytes()));
            map.insert(hash, name.to_string());
        }
    }
    map
}

fn normalize_epoch(raw: i64) -> Value {
    if raw <= 0 {
        Value::Null
    } else if raw > 10_000_000_000 {
        json!(raw / 1000)
    } else {
        json!(raw)
    }
}

pub fn parse_stats_bin_bytes(buf: &[u8]) -> Result<Map<String, Value>, String> {
    if buf.len() < 4 {
        return Err("stats.bin too small".to_string());
    }
    let expected_count = i32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]);
    if !(0..=50_000).contains(&expected_count) {
        return Err("Unexpected stats count header".to_string());
    }
    let rest = &buf[4..];
    if rest.len() != (expected_count as usize) * 24 {
        return Err("Unexpected stats count in stats.bin".to_string());
    }
    let mut out = Map::new();
    for chunk in rest.chunks_exact(24) {
        let crc = format!("{:02x}{:02x}{:02x}{:02x}", chunk[3], chunk[2], chunk[1], chunk[0]);
        let unlock_time = i32::from_le_bytes([chunk[8], chunk[9], chunk[10], chunk[11]]) as i64;
        let achieved = i32::from_le_bytes([chunk[20], chunk[21], chunk[22], chunk[23]]);
        if achieved == 0 || achieved == 1 {
            out.insert(
                crc,
                json!({
                    "earned": achieved == 1,
                    "earned_time": normalize_epoch(unlock_time),
                }),
            );
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn parse_stats_bin(file_path: String) -> Result<Value, String> {
    let bytes = fs::read(file_path.trim()).map_err(|e| e.to_string())?;
    let map = parse_stats_bin_bytes(&bytes)?;
    Ok(Value::Object(map))
}

fn decode_text_auto(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s);
    }
    if bytes.contains(&0) && bytes.len() >= 4 && bytes[1] == 0 {
        let u16s: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s);
    }
    String::from_utf8_lossy(bytes)
        .trim_start_matches('\u{FEFF}')
        .to_string()
}

fn parse_ini_sections(text: &str) -> Vec<(String, HashMap<String, String>)> {
    let mut sections: Vec<(String, HashMap<String, String>)> = Vec::new();
    let mut cur_sec = String::new();
    let mut cur_map: HashMap<String, String> = HashMap::new();

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with(';') || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') && line.len() > 2 {
            if !cur_sec.is_empty() || !cur_map.is_empty() {
                sections.push((std::mem::take(&mut cur_sec), std::mem::take(&mut cur_map)));
            }
            cur_sec = line[1..line.len() - 1].trim().to_string();
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().trim_matches('"').to_string();
            if !key.is_empty() {
                cur_map.insert(key, val);
            }
        }
    }
    if !cur_sec.is_empty() || !cur_map.is_empty() {
        sections.push((cur_sec, cur_map));
    }
    sections
}

fn parse_bool_token(s: &str) -> bool {
    matches!(s.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes")
}

fn parse_ini_file_snapshot(path: &Path, crc_map: &HashMap<String, String>) -> Option<Map<String, Value>> {
    let bytes = fs::read(path).ok()?;
    let text = decode_text_auto(&bytes);
    let sections = parse_ini_sections(&text);
    if sections.is_empty() {
        return None;
    }

    let mut out = Map::new();
    for (sec_name, kv) in sections {
        let trimmed_sec = sec_name.trim();
        if trimmed_sec.is_empty()
            || trimmed_sec.eq_ignore_ascii_case("steamachievements")
            || trimmed_sec.eq_ignore_ascii_case("general")
        {
            continue;
        }
        let ach_val = ["achieved", "earned", "unlock", "unlocked"]
            .iter()
            .find_map(|k| kv.get(*k))
            .is_some_and(|v| parse_bool_token(v));
        let time_val = ["unlocktime", "unlockedtime", "timestamp", "earned_time", "earnedtime", "time"]
            .iter()
            .find_map(|k| kv.get(*k))
            .and_then(|v| v.trim().parse::<i64>().ok())
            .unwrap_or(0);
        let cur_prog = ["curprogress", "progress"]
            .iter()
            .find_map(|k| kv.get(*k))
            .and_then(|v| v.trim().parse::<f64>().ok());
        let max_prog = ["maxprogress", "max_progress", "max"]
            .iter()
            .find_map(|k| kv.get(*k))
            .and_then(|v| v.trim().parse::<f64>().ok());

        let earned = ach_val || time_val > 0;
        let canonical = crc_map
            .get(&trimmed_sec.to_ascii_lowercase())
            .cloned()
            .unwrap_or_else(|| trimmed_sec.to_string());
        let mut entry = Map::new();
        entry.insert("earned".to_string(), json!(earned));
        entry.insert(
            "earned_time".to_string(),
            if earned && time_val > 0 {
                normalize_epoch(time_val)
            } else {
                Value::Null
            },
        );
        if let Some(p) = cur_prog {
            entry.insert("progress".to_string(), json!(p));
        }
        if let Some(mp) = max_prog {
            entry.insert("max_progress".to_string(), json!(mp));
        }
        out.insert(canonical, Value::Object(entry));
    }

    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

fn find_file_ci(dir: &Path, target_name: &str, depth: usize) -> Option<PathBuf> {
    if depth > 2 || !dir.is_dir() {
        return None;
    }
    let entries = fs::read_dir(dir).ok()?;
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file()
            && p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.eq_ignore_ascii_case(target_name))
        {
            return Some(p);
        } else if p.is_dir() && depth < 2 {
            subdirs.push(p);
        }
    }
    for sub in subdirs {
        if let Some(found) = find_file_ci(&sub, target_name, depth + 1) {
            return Some(found);
        }
    }
    None
}

fn parse_ps4_xml_snapshot(path: &Path) -> Option<Map<String, Value>> {
    let text = fs::read_to_string(path).ok()?;
    let mut out = Map::new();
    let mut pos = 0usize;
    while let Some(rel) = text[pos..].find("<trophy") {
        let start = pos + rel;
        let Some(end_rel) = text[start..].find('>') else {
            break;
        };
        let tag = &text[start..=start + end_rel];
        pos = start + end_rel + 1;

        let extract_attr = |attr: &str| -> Option<String> {
            for quote in ['"', '\''] {
                let pat = format!("{attr}={quote}");
                if let Some(i) = tag.find(&pat) {
                    let rest = &tag[i + pat.len()..];
                    if let Some(e) = rest.find(quote) {
                        return Some(rest[..e].trim().to_string());
                    }
                }
            }
            None
        };

        let Some(id) = extract_attr("id").filter(|s| !s.is_empty()) else {
            continue;
        };
        let unlocked = extract_attr("unlockstate")
            .is_some_and(|v| v.eq_ignore_ascii_case("true"))
            || extract_attr("unlocked")
                .is_some_and(|v| v.eq_ignore_ascii_case("yes") || v.eq_ignore_ascii_case("true"));
        let ts = extract_attr("timestamp")
            .and_then(|s| s.parse::<i64>().ok())
            .unwrap_or(0);
        out.insert(
            id,
            json!({
                "earned": unlocked,
                "earned_time": if unlocked && ts > 0 { normalize_epoch(ts) } else { Value::Null },
            }),
        );
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

fn parse_rpcs3_tropusr(path: &Path) -> Option<Map<String, Value>> {
    let buf = fs::read(path).ok()?;
    let len = buf.len();
    if len < 0x40 {
        return None;
    }
    let u32_be = |off: usize| -> Option<u32> {
        buf.get(off..off + 4)
            .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    };
    let header_end = len.min(0x600);
    for off in (0..header_end.saturating_sub(24)).step_by(4) {
        if u32_be(off) != Some(6) {
            continue;
        }
        let Some(entry_size) = u32_be(off + 4).map(|v| v as usize) else {
            continue;
        };
        let Some(count) = u32_be(off + 12).map(|v| v as usize) else {
            continue;
        };
        let Some(base_off) = u32_be(off + 20).map(|v| v as usize) else {
            continue;
        };
        if !(0x10..=0x400).contains(&entry_size) || !(1..=5000).contains(&count) || base_off >= len {
            continue;
        }
        let stride = entry_size + 0x10;
        let mut out = Map::new();
        for tid in 0..count {
            let entry = base_off + tid * stride;
            if entry + 0x24 > len {
                break;
            }
            let id = u32_be(entry + 0x10).unwrap_or(tid as u32);
            let flag = u32_be(entry + 0x14).unwrap_or(0);
            let ts = u32_be(entry + 0x20).unwrap_or(0) as i64;
            if flag == 0 || flag == 1 {
                out.insert(
                    id.to_string(),
                    json!({
                        "earned": flag == 1,
                        "earned_time": if flag == 1 && ts > 0 { json!(ts) } else { Value::Null },
                    }),
                );
            }
        }
        if !out.is_empty() {
            return Some(out);
        }
    }
    None
}

pub fn read_platform_save_snapshot(
    save_dir: &Path,
    schema_items: &[Value],
) -> Option<Map<String, Value>> {
    if !save_dir.exists() {
        return None;
    }
    let crc_map = build_crc_name_map(schema_items);

    // 1. ShadPS4 / PS4 TROP.XML
    for xml_name in ["TROP.XML", "trophy_progress.xml"] {
        if let Some(p) = find_file_ci(save_dir, xml_name, 2) {
            if let Some(map) = parse_ps4_xml_snapshot(&p) {
                return Some(map);
            }
        }
    }

    // 2. RPCS3 TROPUSR.DAT
    if let Some(tropusr) = find_file_ci(save_dir, "TROPUSR.DAT", 2) {
        if let Some(map) = parse_rpcs3_tropusr(&tropusr) {
            return Some(map);
        }
    }

    // 3. INI variants (achievements.ini, Stats/achievements.ini, user_stats.ini)
    for ini_name in ["achievements.ini", "user_stats.ini", "stats.ini"] {
        if let Some(ini_path) = find_file_ci(save_dir, ini_name, 2) {
            if let Some(map) = parse_ini_file_snapshot(&ini_path, &crc_map) {
                return Some(map);
            }
        }
    }

    // 4. Steam / emulator stats.bin
    if let Some(bin_path) = find_file_ci(save_dir, "stats.bin", 2) {
        if let Ok(bytes) = fs::read(&bin_path) {
            if let Ok(raw) = parse_stats_bin_bytes(&bytes) {
                let mut resolved = Map::new();
                for (crc, val) in raw {
                    let key = crc_map.get(&crc.to_ascii_lowercase()).cloned().unwrap_or(crc);
                    resolved.insert(key, val);
                }
                return Some(resolved);
            }
        }
    }

    None
}

// ============================================================================
// Modular Engine Extractors & Per-Game Save Parser Specs
// ============================================================================

fn extract_ascii_tokens(bytes: &[u8], signals: &mut SaveSignals) {
    let mut cur = Vec::new();
    for &b in bytes {
        if matches!(b, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'-' | b'.' | b'/') {
            cur.push(b);
        } else {
            if cur.len() >= 4 {
                if let Ok(s) = std::str::from_utf8(&cur) {
                    if s.bytes().any(|c| c.is_ascii_alphabetic()) {
                        signals.push_token(s);
                    }
                }
            }
            cur.clear();
        }
    }
    if cur.len() >= 4 {
        if let Ok(s) = std::str::from_utf8(&cur) {
            if s.bytes().any(|c| c.is_ascii_alphabetic()) {
                signals.push_token(s);
            }
        }
    }
}

fn try_inflate_embedded_streams(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.starts_with(&[0x1F, 0x8B]) {
        let mut gz = GzDecoder::new(bytes);
        let mut out = Vec::new();
        if gz.read_to_end(&mut out).is_ok() && !out.is_empty() {
            return Some(out);
        }
    }
    let scan_limit = bytes.len().min(65536);
    for off in 0..scan_limit.saturating_sub(2) {
        if bytes[off] == 0x78 && matches!(bytes[off + 1], 0x01 | 0x5E | 0x9C | 0xDA) {
            let mut dec = ZlibDecoder::new(&bytes[off..]);
            let mut out = Vec::new();
            if dec.read_to_end(&mut out).is_ok() && out.len() >= 8 {
                return Some(out);
            }
        }
    }
    None
}

fn flatten_json_signals(prefix: &str, value: &Value, signals: &mut SaveSignals) {
    match value {
        Value::Bool(b) => {
            if !prefix.is_empty() {
                signals.set_bool(prefix, *b);
            }
        }
        Value::Number(n) => {
            if !prefix.is_empty() {
                if let Some(f) = n.as_f64() {
                    signals.set_counter(prefix, f);
                }
            }
        }
        Value::String(s) => {
            signals.push_token(s);
            if !prefix.is_empty() {
                let low = s.trim().to_ascii_lowercase();
                if matches!(low.as_str(), "true" | "false") {
                    signals.set_bool(prefix, low == "true");
                } else {
                    signals.push_token(&format!("{prefix}={}", s.trim()));
                }
            }
        }
        Value::Array(arr) => {
            for (i, item) in arr.iter().take(512).enumerate() {
                let next = if prefix.is_empty() {
                    i.to_string()
                } else {
                    format!("{prefix}[{i}]")
                };
                flatten_json_signals(&next, item, signals);
            }
        }
        Value::Object(map) => {
            for (k, v) in map {
                signals.push_token(k);
                let next = if prefix.is_empty() {
                    k.clone()
                } else {
                    format!("{prefix}.{k}")
                };
                flatten_json_signals(&next, v, signals);
            }
        }
        Value::Null => {}
    }
}

fn read_fstring_at(bytes: &[u8], off: usize) -> Option<(String, usize)> {
    let hdr = bytes.get(off..off + 4)?;
    let raw_len = i32::from_le_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]);
    let body_off = off + 4;
    if raw_len > 0 && raw_len <= 1024 {
        let len = raw_len as usize;
        let slice = bytes.get(body_off..body_off + len)?;
        let s = std::str::from_utf8(slice).ok()?.trim_end_matches('\0').to_string();
        return Some((s, body_off + len));
    }
    if raw_len < 0 && raw_len >= -1024 {
        let u16_count = (-raw_len) as usize;
        let byte_len = u16_count.checked_mul(2)?;
        let slice = bytes.get(body_off..body_off + byte_len)?;
        let u16s: Vec<u16> = slice
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        let s = String::from_utf16_lossy(&u16s).trim_end_matches('\0').to_string();
        return Some((s, body_off + byte_len));
    }
    None
}

fn extract_unreal_gvas_signals(bytes: &[u8], signals: &mut SaveSignals) {
    signals.detected_engines.insert("unreal_gvas".to_string());
    // Scan Unreal tagged property names: <FString name> <FString type> where type ends in "Property"
    let mut off = 4usize;
    while off + 16 < bytes.len() {
        if let Some((prop_name, after_name)) = read_fstring_at(bytes, off) {
            if !prop_name.is_empty()
                && prop_name.chars().all(|c| c.is_ascii_graphic() || c == ' ')
            {
                if let Some((prop_type, after_type)) = read_fstring_at(bytes, after_name) {
                    if prop_type == "BoolProperty" {
                        signals.push_token(&prop_name);
                        // Standard GVAS BoolProperty stores 8-byte size(0), then 1-byte value
                        if let Some(&bval) = bytes.get(after_type + 8) {
                            if bval == 0 || bval == 1 {
                                signals.set_bool(&prop_name, bval == 1);
                            }
                        }
                        off = after_type;
                        continue;
                    } else if prop_type == "IntProperty" || prop_type == "UInt32Property" {
                        signals.push_token(&prop_name);
                        if let Some(chunk) = bytes.get(after_type + 9..after_type + 13) {
                            let val = i32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                            signals.set_counter(&prop_name, val as f64);
                        }
                        off = after_type;
                        continue;
                    } else if prop_type == "FloatProperty" {
                        signals.push_token(&prop_name);
                        if let Some(chunk) = bytes.get(after_type + 9..after_type + 13) {
                            let val = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                            signals.set_counter(&prop_name, val as f64);
                        }
                        off = after_type;
                        continue;
                    } else if prop_type == "StrProperty" || prop_type == "NameProperty" {
                        signals.push_token(&prop_name);
                        if let Some((val, _)) = read_fstring_at(bytes, after_type + 9) {
                            signals.push_token(&val);
                        }
                        off = after_type;
                        continue;
                    }
                }
            }
        }
        off += 1;
    }
    extract_ascii_tokens(bytes, signals);
}

fn extract_void_engine_signals(bytes: &[u8], signals: &mut SaveSignals) {
    signals.detected_engines.insert("void_engine".to_string());
    if bytes.windows(4).any(|w| w == b"OOD\0") {
        signals.compressed_or_encrypted = true;
        signals.format_notes.insert(
            "Detected Arkane Void Engine SAVE container with Oodle (OOD) payload compression; uncompressed header/preview tokens are scanned while compressed gameplay state requires Oodle decompression.".to_string(),
        );
    }
    extract_ascii_tokens(bytes, signals);
}

pub fn extract_signals_from_bytes(path: &Path, bytes: &[u8], engine_hint: &str, signals: &mut SaveSignals) {
    if bytes.is_empty() {
        return;
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    // 1. Magic-byte dispatch first (highest signal fidelity)
    if bytes.starts_with(b"GVAS") {
        extract_unreal_gvas_signals(bytes, signals);
        return;
    }
    if bytes.get(4..8) == Some(b"SAVE") || ext == "dloop" || engine_hint == "void_engine" {
        if bytes.get(4..8) == Some(b"SAVE") {
            extract_void_engine_signals(bytes, signals);
            return;
        }
    }
    if bytes.starts_with(b"PBZS") {
        signals.detected_engines.insert("custom_pbzs".to_string());
        signals.compressed_or_encrypted = true;
        signals.format_notes.insert(
            "Detected encrypted/compressed PBZS save container; header metadata scanned.".to_string(),
        );
        extract_ascii_tokens(bytes, signals);
        return;
    }

    // 2. Zlib / gzip wrapped payload (e.g. compressed JSON or GVAS)
    if let Some(inflated) = try_inflate_embedded_streams(bytes) {
        signals.detected_engines.insert("zlib_stream".to_string());
        if inflated.starts_with(b"GVAS") {
            extract_unreal_gvas_signals(&inflated, signals);
            return;
        }
        if let Ok(text) = std::str::from_utf8(&inflated) {
            if let Ok(v) = serde_json::from_str::<Value>(text.trim()) {
                signals.detected_engines.insert("json".to_string());
                flatten_json_signals("", &v, signals);
                return;
            }
        }
        extract_ascii_tokens(&inflated, signals);
    }

    // 3. JSON text saves
    let trimmed_text = decode_text_auto(bytes);
    let t = trimmed_text.trim();
    if (ext == "json" || t.starts_with('{') || t.starts_with('[')) && t.len() >= 2 {
        if let Ok(v) = serde_json::from_str::<Value>(t) {
            signals.detected_engines.insert("json".to_string());
            flatten_json_signals("", &v, signals);
            return;
        }
    }

    // 4. INI / CFG / text KV saves
    if matches!(ext.as_str(), "ini" | "cfg" | "txt") || engine_hint == "text_kv" {
        let secs = parse_ini_sections(&trimmed_text);
        if !secs.is_empty() {
            signals.detected_engines.insert("text_kv".to_string());
            for (sec, kv) in secs {
                signals.push_token(&sec);
                for (k, v) in kv {
                    let full_key = if sec.is_empty() {
                        k.clone()
                    } else {
                        format!("{sec}.{k}")
                    };
                    if let Ok(num) = v.trim().parse::<f64>() {
                        signals.set_counter(&full_key, num);
                    } else if matches!(v.trim().to_ascii_lowercase().as_str(), "true" | "false") {
                        signals.set_bool(&full_key, parse_bool_token(&v));
                    }
                    signals.push_token(&k);
                    signals.push_token(&v);
                }
            }
            return;
        }
    }

    // 5. Generic binary token fallback
    signals.detected_engines.insert("binary_tokens".to_string());
    extract_ascii_tokens(bytes, signals);
}

fn expand_env_vars(raw: &str) -> String {
    let mut out = raw.to_string();
    for key in ["USERPROFILE", "LOCALAPPDATA", "APPDATA", "PROGRAMDATA"] {
        if let Ok(val) = std::env::var(key) {
            let needle = format!("%{key}%");
            out = out.replace(&needle, &val);
            let lower_needle = format!("%{}%", key.to_ascii_lowercase());
            out = out.replace(&lower_needle, &val);
        }
    }
    out
}

fn glob_matches(pattern: &str, name: &str) -> bool {
    let p = pattern.trim().to_ascii_lowercase();
    let n = name.trim().to_ascii_lowercase();
    if p.is_empty() || p == "*" {
        return true;
    }
    if let Some(ext) = p.strip_prefix("*.") {
        return n.ends_with(&format!(".{ext}"));
    }
    if let Some(prefix) = p.strip_suffix('*') {
        return n.starts_with(prefix);
    }
    if let Some(suffix) = p.strip_prefix('*') {
        return n.ends_with(suffix);
    }
    n == p
}

fn collect_save_files(dir: &Path, globs: &[String], depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 4 || !dir.is_dir() || out.len() >= MAX_SCAN_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        if out.len() >= MAX_SCAN_FILES {
            break;
        }
        let p = entry.path();
        if p.is_dir() {
            subdirs.push(p);
            continue;
        }
        let Some(fname) = p.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let low = fname.to_ascii_lowercase();
        if low.ends_with(".png")
            || low.ends_with(".jpg")
            || low.ends_with(".jpeg")
            || low.ends_with(".webp")
            || low.ends_with(".bk")
            || low.ends_with(".bka")
        {
            continue;
        }
        if !globs.is_empty() && !globs.iter().any(|g| glob_matches(g, fname)) {
            continue;
        }
        if let Ok(meta) = p.metadata() {
            if meta.len() > 0 && meta.len() <= MAX_FILE_BYTES {
                out.push(p);
            }
        }
    }
    for sub in subdirs {
        collect_save_files(&sub, globs, depth + 1, out);
    }
}

pub fn user_parsers_dir(paths: &AppPaths) -> PathBuf {
    paths.write_user_data_dir.join("save_parsers")
}

pub fn builtin_parser_specs() -> Vec<SaveParserSpec> {
    vec![SaveParserSpec {
        id: "deathloop-void-engine".to_string(),
        name: "DEATHLOOP (Void Engine)".to_string(),
        enabled: true,
        engine: "void_engine".to_string(),
        r#match: ParserMatchSpec {
            appids: vec![
                "524e461c5cd04677b563cc723f9da02c".to_string(),
                "1252330".to_string(),
            ],
            platforms: vec!["epic-official".to_string(), "epic".to_string(), "steam".to_string()],
            name_contains: vec!["deathloop".to_string()],
            save_files: vec!["*.dloop".to_string(), "title.data".to_string()],
        },
        save_paths: vec![
            "%USERPROFILE%\\Saved Games\\Arkane Studios\\Deathloop\\base\\savegame".to_string(),
        ],
        file_globs: vec!["*.dloop".to_string(), "title.data".to_string()],
        rules: vec![],
        built_in: true,
    }]
}

pub fn load_all_parser_specs(paths: &AppPaths) -> Vec<SaveParserSpec> {
    let mut by_id: BTreeMap<String, SaveParserSpec> = BTreeMap::new();
    for spec in builtin_parser_specs() {
        by_id.insert(spec.id.to_ascii_lowercase(), spec);
    }
    let dirs_to_scan = [user_parsers_dir(paths), paths.read_user_data_dir.join("save_parsers")];
    for dir in dirs_to_scan {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("json")) {
                if let Some(raw) = read_json_safe(&p) {
                    if let Ok(mut spec) = serde_json::from_value::<SaveParserSpec>(raw) {
                        if !spec.id.trim().is_empty() {
                            spec.built_in = false;
                            by_id.insert(spec.id.to_ascii_lowercase(), spec);
                        }
                    }
                }
            }
        }
    }
    by_id.into_values().collect()
}

fn spec_matches_config(spec: &SaveParserSpec, config: &Value) -> bool {
    if !spec.enabled {
        return false;
    }
    let appid = config
        .get("appid")
        .or_else(|| config.get("appId"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let platform = normalize_platform_token(config.get("platform").and_then(Value::as_str).unwrap_or(""));
    let name = config
        .get("displayName")
        .or_else(|| config.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();

    if !spec.r#match.platforms.is_empty()
        && !spec.r#match.platforms.iter().any(|p| normalize_platform_token(p) == platform)
    {
        return false;
    }
    if !appid.is_empty() && spec.r#match.appids.iter().any(|a| a.trim().eq_ignore_ascii_case(&appid)) {
        return true;
    }
    if !name.is_empty()
        && spec
            .r#match
            .name_contains
            .iter()
            .any(|needle| !needle.trim().is_empty() && name.contains(&needle.trim().to_ascii_lowercase()))
    {
        return true;
    }
    false
}

fn resolve_save_dirs_for_config(
    paths: &AppPaths,
    config: &Value,
    spec: Option<&SaveParserSpec>,
) -> Vec<PathBuf> {
    let mut dirs_out: Vec<PathBuf> = Vec::new();
    let mut push_dir = |p: PathBuf| {
        if p.exists() && !dirs_out.iter().any(|existing| existing == &p) {
            dirs_out.push(p);
        }
    };

    if let Some(sp) = config.get("save_path").and_then(Value::as_str).map(str::trim) {
        if !sp.is_empty() {
            let expanded = expand_env_vars(sp);
            let p = PathBuf::from(expanded);
            if p.is_file() {
                if let Some(parent) = p.parent() {
                    push_dir(parent.to_path_buf());
                }
            } else {
                push_dir(p);
            }
        }
    }

    if let Some(matched) = spec {
        for raw in &matched.save_paths {
            let expanded = expand_env_vars(raw);
            push_dir(PathBuf::from(expanded));
        }
    }

    let appid = config
        .get("appid")
        .or_else(|| config.get("appId"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if !appid.is_empty() {
        let steam_cloud_stage = paths.write_user_data_dir.join("cloud-saves").join("steam").join(appid);
        push_dir(steam_cloud_stage);
        let epic_cloud_stage = paths.write_user_data_dir.join("cloud-saves").join("epic").join(appid);
        push_dir(epic_cloud_stage);

        if appid.chars().all(|c| c.is_ascii_digit()) {
            if let Some(steam_root) = crate::commands::accounts::read_steam_root_dir() {
                let steam_userdata = steam_root.join("userdata");
                if let Ok(entries) = fs::read_dir(steam_userdata) {
                    for entry in entries.flatten() {
                        let cand = entry.path().join(appid);
                        push_dir(cand);
                    }
                }
            }
        }
    }

    dirs_out
}

fn evaluate_rule(rule: &AchievementRuleSpec, signals: &SaveSignals) -> Option<Value> {
    let ach_id = rule.achievement.trim();
    if ach_id.is_empty() {
        return None;
    }

    let has_condition = !rule.all_tokens.is_empty()
        || !rule.any_tokens.is_empty()
        || !rule.true_flags.is_empty()
        || !rule.min_counters.is_empty();

    let all_ok = rule
        .all_tokens
        .iter()
        .all(|t| signals.tokens_lower.contains(&t.trim().to_ascii_lowercase()));
    let any_ok = rule.any_tokens.is_empty()
        || rule
            .any_tokens
            .iter()
            .any(|t| signals.tokens_lower.contains(&t.trim().to_ascii_lowercase()));
    let flags_ok = rule
        .true_flags
        .iter()
        .all(|k| signals.booleans.get(&k.trim().to_ascii_lowercase()).copied() == Some(true));
    let counters_ok = rule
        .min_counters
        .iter()
        .all(|(k, min_v)| signals.counters.get(&k.trim().to_ascii_lowercase()).copied().unwrap_or(0.0) >= *min_v);

    let earned = has_condition && all_ok && any_ok && flags_ok && counters_ok;

    let mut entry = Map::new();
    entry.insert("earned".to_string(), json!(earned));
    if earned && signals.latest_mtime > 0 {
        entry.insert("earned_time".to_string(), json!(signals.latest_mtime));
    } else {
        entry.insert("earned_time".to_string(), Value::Null);
    }
    entry.insert("source".to_string(), json!("save_parser"));
    if let Some(pc) = &rule.progress_counter {
        if let Some(cur) = signals.counters.get(&pc.key.trim().to_ascii_lowercase()) {
            entry.insert("progress".to_string(), json!(*cur));
            entry.insert("max_progress".to_string(), json!(pc.max));
        }
    }

    if earned || entry.contains_key("progress") {
        Some(Value::Object(entry))
    } else {
        None
    }
}

pub fn evaluate_game_save_parsers(
    paths: &AppPaths,
    config: &Value,
    schema_items: &[Value],
) -> Value {
    evaluate_game_save_parsers_inner(paths, config, schema_items, false)
}

pub fn evaluate_game_save_parsers_for_rules(
    paths: &AppPaths,
    config: &Value,
    schema_items: &[Value],
) -> Value {
    evaluate_game_save_parsers_inner(paths, config, schema_items, true)
}

fn evaluate_game_save_parsers_inner(
    paths: &AppPaths,
    config: &Value,
    _schema_items: &[Value],
    require_rules: bool,
) -> Value {
    let specs = load_all_parser_specs(paths);
    let matched_spec = specs.iter().find(|s| spec_matches_config(s, config)).cloned();
    if require_rules && !matched_spec.as_ref().is_some_and(|s| !s.rules.is_empty()) {
        return json!({
            "inferredCount": 0,
            "inferred": {},
        });
    }
    let dirs = resolve_save_dirs_for_config(paths, config, matched_spec.as_ref());
    let engine_hint = matched_spec.as_ref().map(|s| s.engine.as_str()).unwrap_or("auto");
    let globs = matched_spec
        .as_ref()
        .map(|s| s.file_globs.clone())
        .unwrap_or_default();

    let mut signals = SaveSignals::default();
    let mut files = Vec::new();
    for dir in &dirs {
        collect_save_files(dir, &globs, 0, &mut files);
    }
    files.truncate(MAX_SCAN_FILES);

    for f in &files {
        if let Ok(meta) = f.metadata() {
            if let Ok(mod_time) = meta.modified() {
                if let Ok(dur) = mod_time.duration_since(UNIX_EPOCH) {
                    signals.latest_mtime = signals.latest_mtime.max(dur.as_secs() as i64);
                }
            }
        }
        if let Ok(bytes) = fs::read(f) {
            signals.files_scanned += 1;
            extract_signals_from_bytes(f, &bytes, engine_hint, &mut signals);
        }
    }

    let mut inferred = Map::new();
    if let Some(spec) = &matched_spec {
        for rule in &spec.rules {
            if let Some(val) = evaluate_rule(rule, &signals) {
                inferred.insert(rule.achievement.clone(), val);
            }
        }
    }

    json!({
        "matchedSpecId": matched_spec.as_ref().map(|s| s.id.clone()),
        "matchedSpecName": matched_spec.as_ref().map(|s| s.name.clone()),
        "ruleCount": matched_spec.as_ref().map(|s| s.rules.len()).unwrap_or(0),
        "resolvedSaveDirs": dirs.iter().map(|d| d.to_string_lossy().to_string()).collect::<Vec<_>>(),
        "filesScanned": signals.files_scanned,
        "detectedEngines": signals.detected_engines.into_iter().collect::<Vec<_>>(),
        "compressedOrEncrypted": signals.compressed_or_encrypted,
        "formatNotes": signals.format_notes.into_iter().collect::<Vec<_>>(),
        "sampleTokens": signals.tokens.into_iter().take(24).collect::<Vec<_>>(),
        "sampleCounters": signals.counters.into_iter().take(16).collect::<BTreeMap<_, _>>(),
        "sampleBooleans": signals.booleans.into_iter().take(16).collect::<BTreeMap<_, _>>(),
        "inferredCount": inferred.len(),
        "inferred": inferred,
        "userParsersDir": user_parsers_dir(paths).to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub fn inspect_game_save_parser(
    config_name: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let prefs = state
        .prefs
        .lock()
        .map_err(|_| "failed to lock preferences state".to_string())?
        .clone();
    let cfg = find_config_by_name(&state.paths, &prefs, &config_name)?;
    let schema_rows = read_achievement_data(&state.paths, &prefs, &config_name, Some(&json!({ "includeRarity": false })))
        .ok()
        .and_then(|v| v.get("achievements").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    Ok(evaluate_game_save_parsers(&state.paths, &cfg, &schema_rows))
}

#[tauri::command]
pub fn list_save_parser_specs(state: State<'_, AppState>) -> Result<Value, String> {
    let specs = load_all_parser_specs(&state.paths);
    Ok(json!({
        "specs": specs,
        "userParsersDir": user_parsers_dir(&state.paths).to_string_lossy().to_string(),
    }))
}

#[tauri::command]
pub fn save_custom_parser_spec(
    spec: Value,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let mut parsed: SaveParserSpec =
        serde_json::from_value(spec).map_err(|e| format!("Invalid save parser spec: {e}"))?;
    let clean_id: String = parsed
        .id
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let clean_id = clean_id.trim_matches('-').to_string();
    if clean_id.is_empty() {
        return Err("Save parser spec id is required.".to_string());
    }
    parsed.id = clean_id.clone();
    parsed.built_in = false;
    let dir = user_parsers_dir(&state.paths);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating save_parsers dir: {e}"))?;
    let target = dir.join(format!("{clean_id}.json"));
    let serialized = serde_json::to_value(&parsed).map_err(|e| e.to_string())?;
    atomic_write_json(&target, &serialized).map_err(|e| e.to_string())?;
    Ok(json!({
        "ok": true,
        "id": clean_id,
        "path": target.to_string_lossy().to_string(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn test_parse_stats_bin_and_ini_decoding() {
        // Build minimal 1-entry stats.bin with CRC "01020304" -> little-endian bytes [04,03,02,01]
        let mut buf = Vec::new();
        buf.extend_from_slice(&1i32.to_le_bytes());
        let mut rec = [0u8; 24];
        rec[0..4].copy_from_slice(&[0x04, 0x03, 0x02, 0x01]);
        rec[8..12].copy_from_slice(&1700000100i32.to_le_bytes());
        rec[20..24].copy_from_slice(&1i32.to_le_bytes());
        buf.extend_from_slice(&rec);

        let parsed = parse_stats_bin_bytes(&buf).unwrap();
        assert_eq!(parsed["01020304"]["earned"], true);
        assert_eq!(parsed["01020304"]["earned_time"], 1700000100);

        let ini_text = "[ACH_WIN]\nAchieved=1\nUnlockTime=1700000200\nCurProgress=5\nMaxProgress=10\n";
        let tmp = tempfile::tempdir().unwrap();
        let ini_file = tmp.path().join("achievements.ini");
        fs::write(&ini_file, ini_text).unwrap();
        let snap = parse_ini_file_snapshot(&ini_file, &HashMap::new()).unwrap();
        assert_eq!(snap["ACH_WIN"]["earned"], true);
        assert_eq!(snap["ACH_WIN"]["progress"], 5.0);
        assert_eq!(snap["ACH_WIN"]["max_progress"], 10.0);
    }

    fn fstring(s: &str) -> Vec<u8> {
        let mut out = Vec::new();
        let bytes = s.as_bytes();
        out.extend_from_slice(&((bytes.len() + 1) as i32).to_le_bytes());
        out.extend_from_slice(bytes);
        out.push(0);
        out
    }

    #[test]
    fn test_unreal_gvas_extractor_and_rule_eval() {
        let mut buf = Vec::new();
        buf.extend_from_slice(b"GVAS");
        buf.extend_from_slice(&[0u8; 16]);
        // BoolProperty: bDefeatedFirstBoss = true
        buf.extend_from_slice(&fstring("bDefeatedFirstBoss"));
        buf.extend_from_slice(&fstring("BoolProperty"));
        buf.extend_from_slice(&0i64.to_le_bytes());
        buf.push(1);
        buf.push(0);
        // IntProperty: KillsCount = 42
        buf.extend_from_slice(&fstring("KillsCount"));
        buf.extend_from_slice(&fstring("IntProperty"));
        buf.extend_from_slice(&4i64.to_le_bytes());
        buf.push(0);
        buf.extend_from_slice(&42i32.to_le_bytes());

        let mut signals = SaveSignals::default();
        extract_signals_from_bytes(Path::new("slot1.sav"), &buf, "auto", &mut signals);
        assert!(signals.detected_engines.contains("unreal_gvas"));
        assert_eq!(signals.booleans.get("bdefeatedfirstboss"), Some(&true));
        assert_eq!(signals.counters.get("killscount"), Some(&42.0));

        let rule = AchievementRuleSpec {
            achievement: "ACH_BOSS_1".to_string(),
            true_flags: vec!["bDefeatedFirstBoss".to_string()],
            min_counters: BTreeMap::from([("KillsCount".to_string(), 10.0)]),
            ..Default::default()
        };
        let evaluated = evaluate_rule(&rule, &signals).unwrap();
        assert_eq!(evaluated["earned"], true);
        assert_eq!(evaluated["source"], "save_parser");
    }

    #[test]
    fn test_zlib_json_and_void_engine_extraction() {
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(br#"{"flags":{"tutorialDone":true},"stats":{"collectibles":12}}"#)
            .unwrap();
        let compressed = enc.finish().unwrap();

        let mut signals = SaveSignals::default();
        extract_signals_from_bytes(Path::new("savegame.dat"), &compressed, "auto", &mut signals);
        assert!(signals.detected_engines.contains("json"));
        assert_eq!(signals.booleans.get("flags.tutorialdone"), Some(&true));
        assert_eq!(signals.counters.get("stats.collectibles"), Some(&12.0));

        let mut void_buf = vec![0x8a, 0x38, 0xdb, 0x29];
        void_buf.extend_from_slice(b"SAVE\x01\x00\x00\x00user1\0\0OOD\0trinketCharacter30");
        let mut void_sig = SaveSignals::default();
        extract_signals_from_bytes(Path::new("title.data"), &void_buf, "void_engine", &mut void_sig);
        assert!(void_sig.detected_engines.contains("void_engine"));
        assert!(void_sig.compressed_or_encrypted);
        assert!(void_sig.tokens_lower.contains("trinketcharacter30"));
    }

    #[test]
    fn test_modular_user_spec_loads_and_matches_game() {
        let tmp = tempfile::tempdir().unwrap();
        let mut paths = crate::paths::resolve_app_paths(tmp.path().to_path_buf(), tmp.path().to_path_buf(), false);
        paths.write_user_data_dir = tmp.path().join("write");
        let save_dir = tmp.path().join("my_indie_saves");
        fs::create_dir_all(&save_dir).unwrap();
        fs::write(
            save_dir.join("progress.json"),
            r#"{"story":{"endingReached":true},"secrets":15}"#,
        )
        .unwrap();

        let custom_dir = user_parsers_dir(&paths);
        fs::create_dir_all(&custom_dir).unwrap();
        let spec = json!({
            "id": "custom-indie-game",
            "name": "Custom Indie Parser",
            "enabled": true,
            "engine": "json",
            "match": {
                "appids": ["999999"],
                "platforms": ["epic-official"],
                "nameContains": ["custom indie"]
            },
            "savePaths": [save_dir.to_string_lossy()],
            "fileGlobs": ["*.json"],
            "rules": [
                {
                    "achievement": "ACH_ENDING",
                    "trueFlags": ["story.endingReached"],
                    "minCounters": { "secrets": 10 },
                    "progressCounter": { "key": "secrets", "max": 20 }
                }
            ]
        });
        atomic_write_json(&custom_dir.join("custom-indie-game.json"), &spec).unwrap();

        let cfg = json!({
            "name": "Custom Indie Game",
            "appid": "999999",
            "platform": "epic-official",
            "save_path": ""
        });
        let eval = evaluate_game_save_parsers(&paths, &cfg, &[]);
        assert_eq!(eval["matchedSpecId"], "custom-indie-game");
        assert_eq!(eval["filesScanned"], 1);
        assert_eq!(eval["inferredCount"], 1);
        assert_eq!(eval["inferred"]["ACH_ENDING"]["earned"], true);
        assert_eq!(eval["inferred"]["ACH_ENDING"]["progress"], 15.0);
    }
}
