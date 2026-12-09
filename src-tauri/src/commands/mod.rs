use std::fs;
use std::io::{BufWriter, Write};
use std::path::Path;

use serde_json::{Map, Value};

pub mod achievements;
pub mod configs;
pub mod dashboard;
pub mod media;
pub mod notifications;
pub mod prefs;
pub mod presets;
pub mod themes;

pub fn atomic_write_json(target: &Path, value: &Value) -> std::io::Result<()> {
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;

    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    {
        let mut writer = BufWriter::new(tmp.as_file_mut());
        serde_json::to_writer_pretty(&mut writer, value)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        writer.write_all(b"\n")?;
        writer.flush()?;
    }
    tmp.persist(target).map_err(|e| e.error)?;
    Ok(())
}

pub fn read_json_safe(path: &Path) -> Option<Value> {
    let raw = fs::read_to_string(path).ok()?;
    let trimmed = raw.trim_start_matches('\u{FEFF}');
    serde_json::from_str::<Value>(trimmed).ok()
}

pub fn merge_json_objects_recursive(base: &mut Map<String, Value>, patch: &Map<String, Value>) {
    for (key, val) in patch {
        match (base.get_mut(key), val) {
            (Some(Value::Object(base_obj)), Value::Object(patch_obj)) => {
                merge_json_objects_recursive(base_obj, patch_obj);
            }
            _ => {
                base.insert(key.clone(), val.clone());
            }
        }
    }
}
