use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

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
    if expected_count < 0 || expected_count > 50_000 {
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
            // Look for key=value pairs in SteamAchievements-style flat section or Steam Data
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
