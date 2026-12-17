use std::fs;
use std::path::Path;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::app_state::AppState;
use crate::commands::configs::sanitize_config_name;
use crate::commands::dashboard::path_to_achmedia_url;
use crate::commands::{atomic_write_json, read_json_safe};
use crate::paths::AppPaths;

fn load_collections_vec(paths: &AppPaths) -> Vec<Value> {
    let source = if paths.write_collections_path.is_file() {
        &paths.write_collections_path
    } else {
        &paths.collections_path
    };
    let Some(raw) = read_json_safe(source) else {
        return Vec::new();
    };
    match raw {
        Value::Object(obj) => obj
            .get("collections")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default(),
        Value::Array(arr) => arr,
        _ => Vec::new(),
    }
}

fn save_collections_vec(paths: &AppPaths, list: &[Value]) -> Result<(), String> {
    atomic_write_json(
        &paths.write_collections_path,
        &json!({ "version": 1, "collections": list }),
    )
    .map_err(|e| e.to_string())
}

fn save_collection_image_file(paths: &AppPaths, col_id: &str, src_path: &str) -> Result<String, String> {
    let src = Path::new(src_path.trim());
    if !src.is_file() {
        return Err("Collection image file not found.".to_string());
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif"))
        .unwrap_or_else(|| "png".to_string());
    let img_dir = paths.write_user_data_dir.join("collection-images");
    fs::create_dir_all(&img_dir).map_err(|e| e.to_string())?;
    let safe_id = sanitize_config_name(col_id);
    let target = img_dir.join(format!("{safe_id}.{ext}"));
    fs::copy(src, &target).map_err(|e| e.to_string())?;
    Ok(path_to_achmedia_url(&target))
}

fn gen_collection_id() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("col-{now:x}")
}

#[tauri::command]
pub fn collections_create(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let name: String = payload
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(64)
        .collect();
    if name.is_empty() {
        return json!({ "success": false, "error": "Collection name is required." });
    }
    let color = payload
        .get("color")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.starts_with('#') && s.len() == 7)
        .unwrap_or("#8be9fd")
        .to_ascii_lowercase();
    let icon = payload
        .get("icon")
        .and_then(Value::as_str)
        .unwrap_or("folder")
        .to_string();

    let id = gen_collection_id();
    let mut image_url = String::new();
    if let Some(src) = payload
        .get("imageSourcePath")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Ok(u) = save_collection_image_file(&state.paths, &id, src) {
            image_url = u;
        }
    }

    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let entry = json!({
        "id": id,
        "name": name,
        "color": color,
        "icon": icon,
        "games": payload.get("games").and_then(Value::as_array).cloned().unwrap_or_default(),
        "imageUrl": if image_url.is_empty() { Value::Null } else { Value::String(image_url) },
        "createdAt": now_ms,
        "updatedAt": now_ms,
    });

    let mut list = load_collections_vec(&state.paths);
    list.push(entry.clone());
    if let Err(err) = save_collections_vec(&state.paths, &list) {
        return json!({ "success": false, "error": err });
    }
    let _ = app.emit("collections:changed", json!({ "reason": "create", "id": id }));
    json!({ "success": true, "collection": entry, "collections": list })
}

#[tauri::command]
pub fn collections_update(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let id = payload.get("id").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if id.is_empty() {
        return json!({ "success": false, "error": "Collection id is required." });
    }
    let mut list = load_collections_vec(&state.paths);
    let Some(item) = list.iter_mut().find(|c| c["id"].as_str() == Some(&id)) else {
        return json!({ "success": false, "error": "Collection not found." });
    };
    if let Some(obj) = item.as_object_mut() {
        if let Some(name) = payload.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
            obj.insert("name".to_string(), json!(name.chars().take(64).collect::<String>()));
        }
        if let Some(color) = payload.get("color").and_then(Value::as_str).map(str::trim).filter(|s| s.starts_with('#')) {
            obj.insert("color".to_string(), json!(color.to_ascii_lowercase()));
        }
        if let Some(icon) = payload.get("icon").and_then(Value::as_str) {
            obj.insert("icon".to_string(), json!(icon));
        }
        if let Some(games) = payload.get("games").and_then(Value::as_array) {
            obj.insert("games".to_string(), Value::Array(games.clone()));
        }
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        obj.insert("updatedAt".to_string(), json!(now_ms));
    }
    let updated = item.clone();
    if let Err(err) = save_collections_vec(&state.paths, &list) {
        return json!({ "success": false, "error": err });
    }
    let _ = app.emit("collections:changed", json!({ "reason": "update", "id": id }));
    json!({ "success": true, "collection": updated, "collections": list })
}

#[tauri::command]
pub fn collections_delete(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let id = payload
        .as_str()
        .or_else(|| payload.get("id").and_then(Value::as_str))
        .unwrap_or("")
        .trim()
        .to_string();
    let mut list = load_collections_vec(&state.paths);
    let before = list.len();
    list.retain(|c| c["id"].as_str() != Some(&id));
    if list.len() == before {
        return json!({ "success": false, "error": "Collection not found." });
    }
    if let Err(err) = save_collections_vec(&state.paths, &list) {
        return json!({ "success": false, "error": err });
    }
    let _ = app.emit("collections:changed", json!({ "reason": "delete", "id": id }));
    json!({ "success": true, "collections": list })
}

#[tauri::command]
pub async fn collections_pick_image(title: Option<String>) -> Value {
    let dialog_title = title.unwrap_or_else(|| "Choose Collection Image".to_string());
    let picked = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title(dialog_title)
            .add_filter("Images", &["png", "jpg", "jpeg", "webp", "gif"])
            .pick_file()
    })
    .await
    .ok()
    .flatten();

    let Some(path) = picked else {
        return json!({ "success": true, "canceled": true });
    };
    let path_str = path.to_string_lossy().to_string();
    json!({
        "success": true,
        "canceled": false,
        "path": path_str,
        "imageUrl": path_to_achmedia_url(Path::new(&path_str)),
    })
}

#[tauri::command]
pub async fn collections_choose_image(
    id: Value,
    title: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let col_id = id
        .as_str()
        .map(str::to_string)
        .or_else(|| id.get("id").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_default();
    let dialog_title = title.unwrap_or_else(|| "Choose Collection Image".to_string());
    let picked = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title(dialog_title)
            .add_filter("Images", &["png", "jpg", "jpeg", "webp", "gif"])
            .pick_file()
    })
    .await
    .ok()
    .flatten();

    let Some(path) = picked else {
        return Ok(json!({ "success": true, "canceled": true }));
    };
    let url = save_collection_image_file(&state.paths, &col_id, &path.to_string_lossy())?;
    let mut list = load_collections_vec(&state.paths);
    if let Some(item) = list.iter_mut().find(|c| c["id"].as_str() == Some(&col_id)) {
        if let Some(obj) = item.as_object_mut() {
            obj.insert("imageUrl".to_string(), json!(url));
        }
    }
    save_collections_vec(&state.paths, &list)?;
    let _ = app.emit("collections:changed", json!({ "reason": "image", "id": col_id }));
    Ok(json!({ "success": true, "canceled": false, "imageUrl": url, "collections": list }))
}

#[tauri::command]
pub fn collections_remove_image(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let col_id = payload
        .as_str()
        .or_else(|| payload.get("id").and_then(Value::as_str))
        .unwrap_or("")
        .trim()
        .to_string();
    let mut list = load_collections_vec(&state.paths);
    if let Some(item) = list.iter_mut().find(|c| c["id"].as_str() == Some(&col_id)) {
        if let Some(obj) = item.as_object_mut() {
            obj.insert("imageUrl".to_string(), Value::Null);
        }
    }
    if let Err(err) = save_collections_vec(&state.paths, &list) {
        return json!({ "success": false, "error": err });
    }
    let _ = app.emit("collections:changed", json!({ "reason": "remove-image", "id": col_id }));
    json!({ "success": true, "collections": list })
}

fn game_entry_key(v: &Value) -> String {
    v.get("configName")
        .or_else(|| v.get("name"))
        .and_then(Value::as_str)
        .or_else(|| v.as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

#[tauri::command]
pub fn collections_add_games(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let col_id = payload.get("id").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let incoming = payload
        .get("games")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut list = load_collections_vec(&state.paths);
    let Some(item) = list.iter_mut().find(|c| c["id"].as_str() == Some(&col_id)) else {
        return json!({ "success": false, "error": "Collection not found." });
    };
    if let Some(obj) = item.as_object_mut() {
        let mut games = obj
            .get("games")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for g in incoming {
            let k = game_entry_key(&g);
            if !k.is_empty() && !games.iter().any(|existing| game_entry_key(existing) == k) {
                games.push(g);
            }
        }
        obj.insert("games".to_string(), Value::Array(games));
    }
    if let Err(err) = save_collections_vec(&state.paths, &list) {
        return json!({ "success": false, "error": err });
    }
    let _ = app.emit("collections:changed", json!({ "reason": "add-games", "id": col_id }));
    json!({ "success": true, "collections": list })
}

#[tauri::command]
pub fn collections_remove_games(
    payload: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Value {
    let col_id = payload.get("id").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let to_remove: Vec<String> = payload
        .get("games")
        .and_then(Value::as_array)
        .map(|a| a.iter().map(game_entry_key).filter(|s| !s.is_empty()).collect())
        .unwrap_or_default();
    let mut list = load_collections_vec(&state.paths);
    let Some(item) = list.iter_mut().find(|c| c["id"].as_str() == Some(&col_id)) else {
        return json!({ "success": false, "error": "Collection not found." });
    };
    if let Some(obj) = item.as_object_mut() {
        let mut games = obj
            .get("games")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        games.retain(|g| !to_remove.contains(&game_entry_key(g)));
        obj.insert("games".to_string(), Value::Array(games));
    }
    if let Err(err) = save_collections_vec(&state.paths, &list) {
        return json!({ "success": false, "error": err });
    }
    let _ = app.emit("collections:changed", json!({ "reason": "remove-games", "id": col_id }));
    json!({ "success": true, "collections": list })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::resolve_app_paths;

    #[test]
    fn test_collections_roundtrip_save_and_load() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = resolve_app_paths(tmp.path().join("res"), tmp.path().join("roam"), false);
        let list = vec![json!({
            "id": "col-1",
            "name": "Favorites",
            "color": "#8be9fd",
            "games": ["Halo"]
        })];
        save_collections_vec(&paths, &list).unwrap();
        let loaded = load_collections_vec(&paths);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0]["name"], "Favorites");
    }
}
