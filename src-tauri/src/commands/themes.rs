use std::collections::HashMap;
use std::fs;
use std::path::Path;

use serde_json::{Map, Value};
use tauri::State;

use crate::app_state::AppState;
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;

fn is_valid_theme_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > 80 {
        return false;
    }
    if !bytes[0].is_ascii_lowercase() && !bytes[0].is_ascii_digit() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-'))
}

fn is_unsafe_key(key: &str) -> bool {
    matches!(key, "__proto__" | "constructor" | "prototype")
}

fn is_valid_css_key(key: &str) -> bool {
    !is_unsafe_key(key)
        && !key.is_empty()
        && key.len() <= 64
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_safe_css_value(val: &str) -> bool {
    if val
        .chars()
        .any(|ch| ch.is_control() || matches!(ch, ';' | '{' | '}' | '<' | '>' | '\\'))
    {
        return false;
    }
    let trimmed = val.trim();
    if trimmed.is_empty() || trimmed.len() > 512 {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    !(lower.contains("javascript:")
        || lower.contains("expression(")
        || lower.contains("@import")
        || lower.contains("url("))
}

fn sanitize_css_map(value: Option<&Value>, allow_bools: bool) -> Value {
    let mut out = Map::new();
    let Some(map) = value.and_then(Value::as_object) else {
        return Value::Object(out);
    };

    for (k, v) in map {
        if !is_valid_css_key(k) {
            continue;
        }
        match v {
            Value::Bool(b) if allow_bools => {
                out.insert(k.clone(), Value::Bool(*b));
            }
            Value::String(s) if is_safe_css_value(s) => {
                out.insert(k.clone(), Value::String(s.trim().to_string()));
            }
            Value::Number(n) => {
                out.insert(k.clone(), Value::Number(n.clone()));
            }
            _ => {}
        }
    }

    Value::Object(out)
}

fn normalize_theme_entry(raw: Value) -> Option<Value> {
    let obj = raw.as_object()?;
    let id = obj.get("id")?.as_str()?.trim().to_ascii_lowercase();
    if !is_valid_theme_id(&id) {
        return None;
    }

    let base = obj
        .get("base")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| is_valid_theme_id(s))
        .unwrap_or_else(|| id.clone());

    let name = obj
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| id.clone());

    let mut out = Map::new();
    if let Some(version) = obj.get("version") {
        if version.is_number() || version.is_string() {
            out.insert("version".to_string(), version.clone());
        }
    }
    out.insert("id".to_string(), Value::String(id));
    out.insert("name".to_string(), Value::String(name));
    out.insert("base".to_string(), Value::String(base));
    out.insert("tokens".to_string(), sanitize_css_map(obj.get("tokens"), false));
    out.insert(
        "overlayTokens".to_string(),
        sanitize_css_map(obj.get("overlayTokens"), false),
    );
    out.insert("effects".to_string(), sanitize_css_map(obj.get("effects"), true));

    Some(Value::Object(out))
}

fn scan_theme_dir(dir: &Path, by_id: &mut HashMap<String, Value>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let is_json = path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"));
        if !is_json {
            continue;
        }

        let Some(raw) = read_json_safe(&path) else {
            continue;
        };
        let Some(theme) = normalize_theme_entry(raw) else {
            continue;
        };
        if let Some(id) = theme.get("id").and_then(Value::as_str) {
            by_id.insert(id.to_string(), theme);
        }
    }
}

pub fn scan_themes(paths: &AppPaths) -> Result<Value, String> {
    let mut by_id = HashMap::new();
    scan_theme_dir(&paths.themes_default_dir, &mut by_id);
    scan_theme_dir(&paths.themes_user_dir, &mut by_id);
    if paths.write_themes_dir != paths.themes_user_dir {
        scan_theme_dir(&paths.write_themes_dir, &mut by_id);
    }

    let mut themes: Vec<Value> = by_id.into_values().collect();
    themes.sort_by(|a, b| {
        let a_name = a
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        let b_name = b
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        let a_id = a.get("id").and_then(Value::as_str).unwrap_or("");
        let b_id = b.get("id").and_then(Value::as_str).unwrap_or("");
        a_name.cmp(&b_name).then_with(|| a_id.cmp(b_id))
    });

    Ok(serde_json::json!({
        "folder": paths.write_themes_dir.to_string_lossy(),
        "themes": themes,
    }))
}

fn create_custom_theme_id(raw: &str) -> Option<String> {
    let mut slug = String::new();
    let mut last_dash = false;
    for ch in raw.chars() {
        let lc = ch.to_ascii_lowercase();
        if lc.is_ascii_alphanumeric() || matches!(lc, '.' | '_') {
            slug.push(lc);
            last_dash = false;
        } else if !last_dash && !slug.is_empty() {
            slug.push('-');
            last_dash = true;
        }
    }
    let trimmed = slug
        .trim_matches(|c: char| matches!(c, '.' | '_' | '-'))
        .chars()
        .take(72)
        .collect::<String>();
    if trimmed.is_empty() {
        return None;
    }
    let id = format!("custom-{trimmed}");
    if is_valid_theme_id(&id) {
        Some(id)
    } else {
        None
    }
}

fn is_builtin_theme_id(id: &str) -> bool {
    matches!(
        id,
        "dracula" | "dark" | "light" | "oled" | "metro" | "metro-dark" | "aero" | "aero-dark"
    )
}

pub fn save_custom_theme_to_disk(paths: &AppPaths, draft: &Value) -> Value {
    let Some(obj) = draft.as_object() else {
        return serde_json::json!({ "ok": false, "error": "Theme draft must be an object." });
    };
    let name: String = obj
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(80)
        .collect();
    if name.is_empty() {
        return serde_json::json!({ "ok": false, "error": "Theme name is required." });
    }
    let id_source = obj
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&name);
    let Some(id) = create_custom_theme_id(id_source) else {
        return serde_json::json!({ "ok": false, "error": "Theme name cannot be used." });
    };
    if is_builtin_theme_id(&id) {
        return serde_json::json!({ "ok": false, "error": "Theme name cannot be used." });
    }
    let base = obj
        .get("base")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| is_valid_theme_id(s))
        .unwrap_or_else(|| "dracula".to_string());

    let tokens = sanitize_css_map(obj.get("tokens"), false);
    if tokens.as_object().is_none_or(Map::is_empty) {
        return serde_json::json!({ "ok": false, "error": "Theme must contain at least one valid token." });
    }
    let overlay_tokens = sanitize_css_map(obj.get("overlayTokens"), false);
    let effects = sanitize_css_map(obj.get("effects"), true);

    let file_path = paths.write_themes_dir.join(format!("{id}.json"));
    if file_path.exists() {
        return serde_json::json!({
            "ok": false,
            "code": "THEME_EXISTS",
            "error": "A theme with this name already exists.",
        });
    }

    let payload = serde_json::json!({
        "id": id,
        "name": name,
        "version": 1,
        "source": "user",
        "base": base,
        "tokens": tokens,
        "overlayTokens": overlay_tokens,
        "effects": effects,
    });
    if let Err(err) = atomic_write_json(&file_path, &payload) {
        return serde_json::json!({ "ok": false, "error": err.to_string() });
    }
    let saved_theme = normalize_theme_entry(payload.clone()).unwrap_or(payload);
    match scan_themes(paths) {
        Ok(mut reg) => {
            if let Some(map) = reg.as_object_mut() {
                map.insert("ok".to_string(), Value::Bool(true));
                map.insert("theme".to_string(), saved_theme);
            }
            reg
        }
        Err(err) => serde_json::json!({ "ok": false, "error": err }),
    }
}

#[tauri::command]
pub fn themes_save_custom(draft: Value, state: State<'_, AppState>) -> Value {
    save_custom_theme_to_disk(&state.paths, &draft)
}

#[tauri::command]
pub fn themes_list(state: State<'_, AppState>) -> Result<Value, String> {
    scan_themes(&state.paths)
}

#[tauri::command]
pub fn themes_reload(state: State<'_, AppState>) -> Result<Value, String> {
    themes_list(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::resolve_app_paths;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn test_themes_list_scans_builtin_and_user_themes() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path().to_path_buf();
        let builtin_dir = root.join("ui/assets/themes");
        let roaming_dir = root.join("roaming");
        let user_dir = roaming_dir.join("Achievements/Themes");
        fs::create_dir_all(&builtin_dir).unwrap();
        fs::create_dir_all(&user_dir).unwrap();

        fs::write(
            builtin_dir.join("Dracula.json"),
            r##"{"id":"dracula","name":"Dracula","base":"dracula","tokens":{"app-bg":"#282a36"}}"##,
        )
        .unwrap();
        fs::write(
            user_dir.join("Aero Custom.json"),
            r##"{"id":"aero-custom","name":"Aero Custom","base":"aero","tokens":{"app-bg":"#c9e4f8"}}"##,
        )
        .unwrap();
        fs::write(user_dir.join("broken.json"), "{not valid json").unwrap();

        let fake_target = root.join("src-tauri/target/debug");
        fs::create_dir_all(&fake_target).unwrap();
        let paths = resolve_app_paths(fake_target, roaming_dir, false);

        let result = scan_themes(&paths).expect("scan_themes should succeed");
        assert_eq!(
            result["folder"],
            paths.write_themes_dir.to_string_lossy().as_ref()
        );

        let themes = result["themes"].as_array().expect("themes should be array");
        assert_eq!(themes.len(), 2);
        assert_eq!(themes[0]["id"], "aero-custom");
        assert_eq!(themes[0]["name"], "Aero Custom");
        assert_eq!(themes[1]["id"], "dracula");
        assert_eq!(themes[1]["name"], "Dracula");

        let saved = save_custom_theme_to_disk(
            &paths,
            &serde_json::json!({
                "name": "Neon Pulse",
                "base": "dracula",
                "tokens": { "app-bg": "#05070d", "app-accent": "#00ffaa" },
                "effects": { "glass": true }
            }),
        );
        assert_eq!(saved["ok"], true);
        assert_eq!(saved["theme"]["id"], "custom-neon-pulse");
    }

    #[test]
    fn test_themes_list_skips_unsafe_ids_and_scans_repo_themes() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path().to_path_buf();
        let builtin_dir = root.join("ui/assets/themes");
        fs::create_dir_all(&builtin_dir).unwrap();
        fs::write(
            builtin_dir.join("bad-id.json"),
            r##"{"id":"../bad","name":"Evil","tokens":{"app-bg":"#000"}}"##,
        )
        .unwrap();
        fs::write(
            builtin_dir.join("unsafe-css.json"),
            r##"{"id":"custom","name":"Custom","tokens":{"app-bg":"#000; background: url(http://evil)"}}"##,
        )
        .unwrap();

        let fake_target = root.join("src-tauri/target/debug");
        fs::create_dir_all(&fake_target).unwrap();
        let paths = resolve_app_paths(fake_target, root.join("roaming"), false);
        let result = scan_themes(&paths).unwrap();
        let themes = result["themes"].as_array().unwrap();
        assert_eq!(themes.len(), 1);
        assert_eq!(themes[0]["id"], "custom");
        assert!(themes[0]["tokens"].as_object().unwrap().is_empty());

        // Verify all 10 bundled repo themes parse and keep their tokens cleanly.
        let repo_themes_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("ui/assets/themes");
        let mut by_id = HashMap::new();
        scan_theme_dir(&repo_themes_dir, &mut by_id);
        assert_eq!(by_id.len(), 10);
        assert!(by_id["aero"]["effects"]["bodyBackground"].is_string());
    }

    #[test]
    fn test_themes_reject_css_key_injection_and_backslash_or_control_values() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path().to_path_buf();
        let builtin_dir = root.join("ui/assets/themes");
        fs::create_dir_all(&builtin_dir).unwrap();

        fs::write(
            builtin_dir.join("injection.json"),
            r##"{
                "id": "injected",
                "name": "Injected",
                "tokens": {
                    "app-bg": "#111111",
                    "app-bg: red; --evil": "#000000",
                    "bad/key": "#222222",
                    "backslash-val": "\\75rl(http://evil)",
                    "newline-val": "#333333\ncolor: red",
                    "__proto__": "#444444"
                },
                "effects": {
                    "glass": true,
                    "bad;effect": true,
                    "bodyBackground": "linear-gradient(#000, #111)\r\n"
                }
            }"##,
        )
        .unwrap();

        let fake_target = root.join("src-tauri/target/debug");
        fs::create_dir_all(&fake_target).unwrap();
        let paths = resolve_app_paths(fake_target, root.join("roaming"), false);
        let result = scan_themes(&paths).unwrap();
        let themes = result["themes"].as_array().unwrap();
        assert_eq!(themes.len(), 1);

        let tokens = themes[0]["tokens"].as_object().unwrap();
        assert_eq!(tokens.len(), 1);
        assert_eq!(tokens.get("app-bg"), Some(&serde_json::json!("#111111")));

        let effects = themes[0]["effects"].as_object().unwrap();
        assert_eq!(effects.len(), 1);
        assert_eq!(effects.get("glass"), Some(&serde_json::json!(true)));
    }
}
