use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use tauri::State;
use zip::write::SimpleFileOptions as FileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::app_state::AppState;
use crate::commands::configs::has_path_traversal;
use crate::commands::dashboard::path_to_achmedia_url;
use crate::commands::read_json_safe;
use crate::paths::AppPaths;
use crate::protocol::is_allowed_media_extension;

const SAN_BUILTIN_PRESET_ID_PREFIX: &str = "san-builtin:";
const SAN_TEMPLATE_LIST: &[(&str, &str)] = &[
    ("default", "Default"),
    ("xqjan", "Steam"),
    ("steamdeck", "Steam Deck"),
    ("epicgames", "Epic Games"),
    ("xboxone", "Xbox One"),
    ("xbox360", "Xbox 360"),
    ("ps5", "PlayStation 5"),
    ("ps4", "PlayStation 4"),
    ("ps3", "PlayStation 3"),
    ("windows", "Windows"),
    ("gfwl", "Games for Windows Live"),
];

fn ui_root_dir(paths: &AppPaths) -> PathBuf {
    paths
        .presets_default_dir
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| paths.presets_default_dir.clone())
}

fn san_runtime_dir(paths: &AppPaths) -> PathBuf {
    let ui_root = ui_root_dir(paths);
    let candidate = ui_root.join("assets").join("san-runtime");
    if candidate.is_dir() {
        candidate
    } else {
        paths.presets_default_dir.join("assets").join("san-runtime")
    }
}

fn is_safe_single_name(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return false;
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.bytes().any(|b| b < 0x20) {
        return false;
    }
    !has_path_traversal(trimmed)
}

fn sanitize_preset_name(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| !matches!(c, '\u{0000}'..='\u{001f}' | '\u{007f}'))
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '-'
            } else {
                c
            }
        })
        .collect();
    cleaned
        .trim()
        .trim_end_matches(['.', ' '])
        .chars()
        .take(80)
        .collect()
}

fn is_reserved_windows_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    )
}

fn native_preset_search_roots(paths: &AppPaths, category: Option<&str>) -> Vec<PathBuf> {
    let cat = category.unwrap_or("").trim().to_ascii_lowercase();
    let user_dirs = vec![
        paths.write_user_data_dir.join("presets").join(".preview"),
        paths.write_user_data_dir.join("presets").join("Users Presets"),
        paths.read_user_data_dir.join("presets").join("Users Presets"),
        paths.presets_default_dir.join("Users Presets"),
        paths.read_user_data_dir.join("presets"),
    ];
    let default_dirs = vec![
        paths.presets_default_dir.join("Default Presets"),
        paths.read_user_data_dir.join("presets").join("Default Presets"),
    ];
    match cat.as_str() {
        "users" => {
            let mut out = user_dirs;
            out.extend(default_dirs);
            out
        }
        "default" => {
            let mut out = default_dirs;
            out.extend(user_dirs);
            out
        }
        _ => {
            vec![
                paths.write_user_data_dir.join("presets").join(".preview"),
                paths.write_user_data_dir.join("presets").join("Users Presets"),
                paths.read_user_data_dir.join("presets").join("Users Presets"),
                paths.presets_default_dir.join("Default Presets"),
                paths.read_user_data_dir.join("presets").join("Default Presets"),
                paths.presets_default_dir.join("Users Presets"),
                paths.read_user_data_dir.join("presets"),
            ]
        }
    }
}

pub fn resolve_native_preset_folder(
    paths: &AppPaths,
    name: &str,
    category: Option<&str>,
) -> Option<(PathBuf, &'static str)> {
    let trimmed = name.trim();
    if !is_safe_single_name(trimmed) {
        return None;
    }

    let user_roots = [
        paths.write_user_data_dir.join("presets").join(".preview"),
        paths.write_user_data_dir.join("presets").join("Users Presets"),
        paths.read_user_data_dir.join("presets").join("Users Presets"),
        paths.presets_default_dir.join("Users Presets"),
    ];
    for root in native_preset_search_roots(paths, category) {
        let candidate = root.join(trimmed);
        if candidate.join("index.html").is_file() {
            let resolved_cat = if user_roots.iter().any(|u| root == *u) {
                "users"
            } else {
                "default"
            };
            return Some((candidate, resolved_cat));
        }
    }
    None
}

fn extract_attr_value(tag: &str, attr: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let needle = format!("{attr}=");
    let start = lower.find(&needle)?;
    let rest = tag[start + needle.len()..].trim_start();
    let quote = rest.as_bytes().first().copied()?;
    if quote == b'"' || quote == b'\'' {
        let inner = &rest[1..];
        let end = inner.find(quote as char)?;
        Some(inner[..end].to_string())
    } else {
        let end = rest
            .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
            .unwrap_or(rest.len());
        Some(rest[..end].to_string())
    }
}

pub fn parse_preset_dimensions(html: &str) -> (u32, u32) {
    let mut pos = 0;
    let lower = html.to_ascii_lowercase();
    while let Some(rel_idx) = lower[pos..].find("<meta") {
        let start = pos + rel_idx;
        let end = lower[start..].find('>').map(|i| start + i + 1).unwrap_or(html.len());
        let tag = &html[start..end];
        if let (Some(w_raw), Some(h_raw)) = (extract_attr_value(tag, "width"), extract_attr_value(tag, "height")) {
            if let (Ok(w), Ok(h)) = (w_raw.trim().parse::<u32>(), h_raw.trim().parse::<u32>()) {
                if w > 0 && h > 0 {
                    return (w, h);
                }
            }
        }
        pos = end;
    }
    (400, 200)
}

pub fn parse_preset_duration_ms(html: &str) -> u32 {
    let mut pos = 0;
    let lower = html.to_ascii_lowercase();
    while let Some(rel_idx) = lower[pos..].find("<meta") {
        let start = pos + rel_idx;
        let end = lower[start..].find('>').map(|i| start + i + 1).unwrap_or(html.len());
        let tag = &html[start..end];
        if extract_attr_value(tag, "name")
            .map(|v| v.eq_ignore_ascii_case("duration"))
            .unwrap_or(false)
        {
            if let Some(content) = extract_attr_value(tag, "content") {
                if let Ok(ms) = content.trim().parse::<f64>() {
                    if ms.is_finite() && ms > 0.0 {
                        return (ms as u32).clamp(1000, 60000);
                    }
                }
            }
        }
        pos = end;
    }
    5000
}

fn collect_authored_css(folder: &Path, html: &str) -> String {
    let mut out = String::new();
    let lower = html.to_ascii_lowercase();

    // Extract inline <style> blocks
    let mut pos = 0;
    while let Some(rel) = lower[pos..].find("<style") {
        let start = pos + rel;
        let Some(open_end_rel) = lower[start..].find('>') else {
            break;
        };
        let content_start = start + open_end_rel + 1;
        let Some(close_rel) = lower[content_start..].find("</style>") else {
            break;
        };
        out.push_str(&html[content_start..content_start + close_rel]);
        out.push('\n');
        pos = content_start + close_rel + 8;
    }

    // Extract linked local CSS except generated achievements-custom.css
    pos = 0;
    while let Some(rel) = lower[pos..].find("<link") {
        let start = pos + rel;
        let end = lower[start..].find('>').map(|i| start + i + 1).unwrap_or(html.len());
        let tag = &html[start..end];
        let is_stylesheet = extract_attr_value(tag, "rel")
            .map(|r| r.eq_ignore_ascii_case("stylesheet"))
            .unwrap_or(false);
        if is_stylesheet {
            if let Some(href) = extract_attr_value(tag, "href") {
                let clean_href = href.split(['?', '#']).next().unwrap_or("").trim();
                if !clean_href.is_empty()
                    && !clean_href.contains("://")
                    && !clean_href.eq_ignore_ascii_case("achievements-custom.css")
                    && !has_path_traversal(clean_href)
                {
                    let css_path = folder.join(clean_href.replace('/', "\\"));
                    if css_path.is_file() {
                        if let Ok(css_text) = fs::read_to_string(&css_path) {
                            out.push_str(&css_text);
                            out.push('\n');
                        }
                    }
                }
            }
        }
        pos = end;
    }
    out
}

fn detect_border_state(manifest: Option<&Value>, authored_css: &str) -> bool {
    if let Some(m) = manifest {
        if let Some(changed) = m.get("changedFields").and_then(Value::as_array) {
            if changed.iter().any(|v| v.as_str() == Some("useoutline")) {
                return m.get("useoutline").and_then(Value::as_bool).unwrap_or(false);
            }
            if changed.iter().any(|v| v.as_str() == Some("borderWidth")) {
                return m
                    .get("borderWidth")
                    .and_then(Value::as_f64)
                    .map(|n| n > 0.0)
                    .unwrap_or(false);
            }
        }
    }
    let lowered = authored_css.to_ascii_lowercase();
    lowered.contains("border:") && !lowered.contains("border: none") && !lowered.contains("border: 0")
}

fn normalize_relative_preset_path(raw: &str) -> &str {
    let mut s = raw.trim();
    while let Some(rest) = s.strip_prefix("./").or_else(|| s.strip_prefix(".\\")) {
        s = rest.trim_start_matches(['/', '\\']);
    }
    s
}

fn rewrite_css_urls(folder: &Path, css: &str) -> String {
    let mut result = String::with_capacity(css.len());
    let lower = css.to_ascii_lowercase();
    let mut cursor = 0;
    while let Some(rel) = lower[cursor..].find("url(") {
        let match_start = cursor + rel;
        result.push_str(&css[cursor..match_start]);
        let arg_start = match_start + 4;
        if let Some(close_rel) = css[arg_start..].find(')') {
            let raw_arg = css[arg_start..arg_start + close_rel].trim();
            let unquoted = raw_arg
                .trim_matches(|c| c == '"' || c == '\'')
                .trim();
            let raw_clean = unquoted.split(['?', '#']).next().unwrap_or("");
            let clean = normalize_relative_preset_path(raw_clean);
            if !clean.is_empty()
                && !clean.starts_with("http://")
                && !clean.starts_with("https://")
                && !clean.starts_with("data:")
                && !clean.starts_with("blob:")
                && !clean.starts_with("achmedia:")
                && !has_path_traversal(clean)
            {
                let target = folder.join(clean.replace('/', "\\"));
                if target.is_file() && is_allowed_media_extension(&target) {
                    let suffix = &unquoted[raw_clean.len()..];
                    result.push_str("url(\"");
                    result.push_str(&path_to_achmedia_url(&target));
                    result.push_str(suffix);
                    result.push_str("\")");
                    cursor = arg_start + close_rel + 1;
                    continue;
                }
            }
            result.push_str(&css[match_start..arg_start + close_rel + 1]);
            cursor = arg_start + close_rel + 1;
        } else {
            result.push_str(&css[match_start..arg_start]);
            cursor = arg_start;
        }
    }
    result.push_str(&css[cursor..]);
    result
}

fn strip_missing_ps5_font(folder: &Path, css: &str) -> String {
    if folder.join("ps5-font.ttf").is_file() {
        return css.to_string();
    }
    let mut out = css.replace("\"PS5 Font\"", "\"Segoe UI\"").replace("'PS5 Font'", "'Segoe UI'");
    if let Some(idx) = out.to_ascii_lowercase().find("ps5-font.ttf") {
        // Remove the surrounding @font-face rule if present so the browser does not 404 it
        let before = &out[..idx];
        if let Some(ff_start) = before.to_ascii_lowercase().rfind("@font-face") {
            if let Some(close_rel) = out[idx..].find('}') {
                let mut cleaned = String::with_capacity(out.len());
                cleaned.push_str(&out[..ff_start]);
                cleaned.push_str(&out[idx + close_rel + 1..]);
                out = cleaned;
            }
        }
    }
    out
}

fn rewrite_native_preset_html(
    paths: &AppPaths,
    folder: &Path,
    preview_mode: bool,
) -> Result<String, String> {
    let raw_html = fs::read_to_string(folder.join("index.html")).map_err(|e| e.to_string())?;
    let mut out = String::with_capacity(raw_html.len() + 2048);
    let lower = raw_html.to_ascii_lowercase();
    let mut cursor = 0;

    // Rewrite inline <link rel="stylesheet"> tags to <style> blocks with rewritten URLs,
    // and rewrite relative src attributes on <img>/<script> to http://achmedia.localhost/... or http://tauri.localhost/...
    while cursor < raw_html.len() {
        let next_link = lower[cursor..].find("<link").map(|i| cursor + i);
        let next_style = lower[cursor..].find("<style").map(|i| cursor + i);
        let next_src = lower[cursor..].find("src=").map(|i| cursor + i);
        let next_pos = [next_link, next_style, next_src].into_iter().flatten().min();
        let Some(pos) = next_pos else {
            out.push_str(&raw_html[cursor..]);
            break;
        };

        out.push_str(&raw_html[cursor..pos]);

        if Some(pos) == next_link {
            let end = lower[pos..].find('>').map(|i| pos + i + 1).unwrap_or(raw_html.len());
            let tag = &raw_html[pos..end];
            let is_stylesheet = extract_attr_value(tag, "rel")
                .map(|r| r.eq_ignore_ascii_case("stylesheet"))
                .unwrap_or(false);
            if is_stylesheet {
                if let Some(href) = extract_attr_value(tag, "href") {
                    let raw_href = href.split(['?', '#']).next().unwrap_or("").trim();
                    let clean_href = normalize_relative_preset_path(raw_href);
                    if !clean_href.is_empty()
                        && !clean_href.contains("://")
                        && !has_path_traversal(clean_href)
                    {
                        let css_path = folder.join(clean_href.replace('/', "\\"));
                        if css_path.is_file() {
                            if let Ok(css_raw) = fs::read_to_string(&css_path) {
                                let cleaned = strip_missing_ps5_font(folder, &css_raw);
                                let rewritten = rewrite_css_urls(folder, &cleaned);
                                out.push_str("<style>\n");
                                out.push_str(&rewritten);
                                out.push_str("\n</style>");
                                cursor = end;
                                continue;
                            }
                        } else if clean_href.eq_ignore_ascii_case("achievements-custom.css") {
                            cursor = end;
                            continue;
                        }
                    }
                }
            }
            out.push_str(tag);
            cursor = end;
        } else if Some(pos) == next_style {
            let Some(open_end_rel) = lower[pos..].find('>') else {
                out.push_str(&raw_html[pos..]);
                break;
            };
            let content_start = pos + open_end_rel + 1;
            let Some(close_rel) = lower[content_start..].find("</style>") else {
                out.push_str(&raw_html[pos..]);
                break;
            };
            let css_raw = &raw_html[content_start..content_start + close_rel];
            let cleaned = strip_missing_ps5_font(folder, css_raw);
            let rewritten = rewrite_css_urls(folder, &cleaned);
            out.push_str(&raw_html[pos..content_start]);
            out.push_str(&rewritten);
            out.push_str("</style>");
            cursor = content_start + close_rel + 8;
        } else {
            // src="..."
            if let Some(val) = extract_attr_value(&raw_html[pos..], "src") {
                let after_eq = &raw_html[pos + 4..];
                let quote_len = after_eq
                    .chars()
                    .next()
                    .filter(|c| *c == '"' || *c == '\'')
                    .map(|_| val.len() + 2)
                    .unwrap_or(val.len());
                let raw_clean = val.split(['?', '#']).next().unwrap_or("").trim();
                let clean = normalize_relative_preset_path(raw_clean);
                let end_attr = pos + 4 + quote_len;
                if !clean.is_empty()
                    && !clean.contains("://")
                    && !clean.starts_with("data:")
                    && !clean.starts_with("blob:")
                    && !has_path_traversal(clean)
                {
                    let candidate = folder.join(clean.replace('/', "\\"));
                    if candidate.is_file() {
                        if clean.eq_ignore_ascii_case("achievements-designer.js") {
                            out.push_str("src=\"http://tauri.localhost/utils/notification-preset-designer.js\"");
                            cursor = end_attr.min(raw_html.len());
                            continue;
                        }
                        if is_allowed_media_extension(&candidate) {
                            let suffix = &val[raw_clean.len()..];
                            out.push_str(&format!(
                                "src=\"{}{}\"",
                                path_to_achmedia_url(&candidate),
                                suffix
                            ));
                            cursor = end_attr.min(raw_html.len());
                            continue;
                        }
                    }
                }
                out.push_str(&raw_html[pos..end_attr.min(raw_html.len())]);
                cursor = end_attr.min(raw_html.len());
            } else {
                out.push_str(&raw_html[pos..pos + 4]);
                cursor = pos + 4;
            }
        }
    }

    // Build head injection scripts (inlined so about:srcdoc iframes never stall or fail origin checks)
    let ui_root = ui_root_dir(paths);
    let mut inject = String::from(
        "<meta name=\"color-scheme\" content=\"dark light\" />\n<base href=\"http://tauri.localhost/\">\n<style>html,body{background:transparent!important;}</style>\n",
    );
    if preview_mode {
        if let Ok(clock_js) = fs::read_to_string(ui_root.join("utils").join("notification-preview-clock.js")) {
            inject.push_str("<script>\n");
            inject.push_str(&clock_js);
            inject.push_str("\n</script>\n");
        }
    }
    if let Ok(bridge_js) = fs::read_to_string(ui_root.join("utils").join("preset-preview-bridge.js")) {
        inject.push_str("<script>\n");
        inject.push_str(&bridge_js);
        inject.push_str("\n</script>\n");
    }
    let image_source = read_json_safe(&folder.join("custom-preset.json"))
        .and_then(|m| m.get("imageSource").and_then(Value::as_str).map(ToString::to_string));
    let has_designer_js = folder.join("achievements-designer.js").is_file();
    if let Ok(designer_js) = fs::read_to_string(folder.join("achievements-designer.js")) {
        if let Some(first_line) = designer_js
            .lines()
            .find(|l| l.trim_start().starts_with("window.__achievementsDesignerOptions"))
        {
            inject.push_str("<script>");
            inject.push_str(first_line);
            inject.push_str("</script>\n");
        }
    }
    if let Some(ref src_mode) = image_source {
        let encoded = serde_json::to_string(src_mode).unwrap_or_else(|_| "\"original\"".to_string());
        inject.push_str(&format!(
            "<script>window.__achievementsDesignerOptions = Object.assign(window.__achievementsDesignerOptions || {{}}, {{ imageSource: {encoded} }});</script>\n"
        ));
    }
    if has_designer_js || image_source.is_some() {
        if let Ok(runtime_js) = fs::read_to_string(ui_root.join("utils").join("notification-preset-designer.js")) {
            inject.push_str("<script>\n");
            inject.push_str(&runtime_js);
            inject.push_str("\n</script>\n");
        }
    }
    if folder.join("achievements-custom.css").is_file() && !out.contains("achievements-custom.css") {
        if let Ok(custom_css) = fs::read_to_string(folder.join("achievements-custom.css")) {
            let rewritten = rewrite_css_urls(folder, &custom_css);
            inject.push_str("<style id=\"achievements-custom-css\">\n");
            inject.push_str(&rewritten);
            inject.push_str("\n</style>\n");
        }
    }

    let lower_out = out.to_ascii_lowercase();
    if let Some(head_idx) = lower_out.find("<head>") {
        let insert_at = head_idx + 6;
        let mut final_html = String::with_capacity(out.len() + inject.len());
        final_html.push_str(&out[..insert_at]);
        final_html.push('\n');
        final_html.push_str(&inject);
        final_html.push_str(&out[insert_at..]);
        Ok(final_html)
    } else if let Some(head_idx) = lower_out.find("<head ") {
        if let Some(close_rel) = lower_out[head_idx..].find('>') {
            let insert_at = head_idx + close_rel + 1;
            let mut final_html = String::with_capacity(out.len() + inject.len());
            final_html.push_str(&out[..insert_at]);
            final_html.push('\n');
            final_html.push_str(&inject);
            final_html.push_str(&out[insert_at..]);
            Ok(final_html)
        } else {
            Ok(format!("{inject}\n{out}"))
        }
    } else {
        Ok(format!("{inject}\n{out}"))
    }
}

fn san_presets_dirs(paths: &AppPaths) -> Vec<PathBuf> {
    vec![
        paths.write_user_data_dir.join("san-presets").join(".preview"),
        paths.write_user_data_dir.join("san-presets"),
        paths.read_user_data_dir.join("san-presets"),
        paths.read_user_data_dir.join("presets").join("san"),
    ]
}

fn san_builtin_default_customisation(key: &str) -> Value {
    let elems = match key {
        "steamdeck" | "xbox360" => json!(["unlockmsg", "title"]),
        _ => json!(["unlockmsg", "title", "desc"]),
    };
    let (roundness, icon_roundness) = if key == "xbox360" { (100, 100) } else { (25, 20) };
    json!({
        "preset": key,
        "elems": elems,
        "bgstyle": "solid",
        "primarycolor": "#203e7a",
        "secondarycolor": "#0c2a66",
        "tertiarycolor": "#ffffff",
        "fontcolor": "#ffffff",
        "unlockmsgfontcolor": "#ffffff",
        "titlefontcolor": "#ffffff",
        "descfontcolor": "#ffffff",
        "fontsize": 100,
        "scale": 100,
        "roundness": roundness,
        "iconroundness": icon_roundness,
        "displaytime": 8,
        "showpercent": "rare",
        "percentbadgecolor": "#203e7a",
        "percentbadgefontcolor": "#ffffff",
        "percentbadgepos": "bottomcenter",
        "logo": "http://tauri.localhost/assets/san-runtime/img/sanlogo.svg",
        "defaultAchIcon": "http://tauri.localhost/assets/san-runtime/img/achicon.png",
        "useoutline": false,
        "usecustomfontsizes": false,
        "usecustomfontcolors": false,
        "showhiddenicon": true,
        "ssdelay": 0,
    })
}

fn find_san_archive_path(paths: &AppPaths, id: &str) -> Option<PathBuf> {
    let trimmed = id.trim();
    if trimmed.is_empty() || has_path_traversal(trimmed) {
        return None;
    }
    let file_name = if trimmed.to_ascii_lowercase().ends_with(".san") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.san")
    };
    if !is_safe_single_name(&file_name) {
        return None;
    }
    for dir in san_presets_dirs(paths) {
        let candidate = dir.join(&file_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn read_san_archive_theme(archive_path: &Path) -> Result<Value, String> {
    let file = fs::File::open(archive_path).map_err(|e| e.to_string())?;
    let mut zip = ZipArchive::new(file).map_err(|e| e.to_string())?;
    for entry_name in ["usertheme.json", "customisation.json"] {
        if let Ok(entry) = zip.by_name(entry_name) {
            if entry.size() > 4 * 1024 * 1024 {
                return Err("SAN preset theme file is too large.".to_string());
            }
            let mut text = String::new();
            let mut limited = entry.take(4 * 1024 * 1024 + 1);
            limited
                .read_to_string(&mut text)
                .map_err(|e| e.to_string())?;
            if text.len() > 4 * 1024 * 1024 {
                return Err("SAN preset theme file is too large.".to_string());
            }
            let clean = text.trim_start_matches('\u{FEFF}');
            let parsed: Value = serde_json::from_str(clean).map_err(|e| e.to_string())?;
            if entry_name == "customisation.json" && parsed.get("customisation").is_none() {
                return Ok(json!({ "customisation": parsed }));
            }
            return Ok(parsed);
        }
    }
    Err("SAN preset theme is missing.".to_string())
}

const SAN_ARCHIVE_MAX_ENTRIES: usize = 4096;
const SAN_ARCHIVE_MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
const SAN_ARCHIVE_MAX_TOTAL_BYTES: u64 = 256 * 1024 * 1024;

/// Returns a normalized forward-slash relative path if (and only if) the archive entry
/// is a plain relative file path that cannot escape the extraction root on Windows.
fn is_safe_san_archive_rel(raw: &str) -> Option<String> {
    let rel = raw.replace('\\', "/");
    if rel.is_empty() || rel.starts_with('/') || rel.len() > 512 {
        return None;
    }
    let mut parts = Vec::new();
    for part in rel.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return None;
        }
        if part.ends_with(' ') || part.ends_with('.') {
            return None;
        }
        if part
            .chars()
            .any(|c| c < '\u{20}' || matches!(c, ':' | '/' | '\\' | '<' | '>' | '"' | '|' | '?' | '*'))
        {
            return None;
        }
        let stem = part
            .split('.')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if matches!(
            stem.as_str(),
            "con" | "prn" | "aux" | "nul"
                | "com1" | "com2" | "com3" | "com4" | "com5" | "com6" | "com7" | "com8" | "com9"
                | "lpt1" | "lpt2" | "lpt3" | "lpt4" | "lpt5" | "lpt6" | "lpt7" | "lpt8" | "lpt9"
        ) {
            return None;
        }
        parts.push(part);
    }
    if parts.is_empty() {
        return None;
    }
    Some(parts.join("/"))
}

fn extract_san_archive_to_cache(
    paths: &AppPaths,
    id: &str,
    archive_path: &Path,
) -> Result<PathBuf, String> {
    let safe_id = sanitize_preset_name(id);
    let cache_dir = paths
        .write_user_data_dir
        .join("san-cache")
        .join(if safe_id.is_empty() { "preview" } else { &safe_id });
    if cache_dir.exists() {
        let _ = fs::remove_dir_all(&cache_dir);
    }
    fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;

    let file = fs::File::open(archive_path).map_err(|e| e.to_string())?;
    let mut zip = ZipArchive::new(file).map_err(|e| e.to_string())?;
    if zip.len() > SAN_ARCHIVE_MAX_ENTRIES {
        return Err("SAN preset contains too many files.".to_string());
    }
    let mut total_written: u64 = 0;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let Ok(entry_name) = entry.name() else {
            continue;
        };
        let Some(rel) = is_safe_san_archive_rel(&entry_name) else {
            continue;
        };
        let out_path = cache_dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        if !out_path.starts_with(&cache_dir) {
            continue;
        }
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut buf = Vec::new();
        {
            let mut limited = (&mut entry).take(SAN_ARCHIVE_MAX_FILE_BYTES + 1);
            limited.read_to_end(&mut buf).map_err(|e| e.to_string())?;
        }
        if buf.len() as u64 > SAN_ARCHIVE_MAX_FILE_BYTES {
            return Err("SAN preset contains an oversized file.".to_string());
        }
        total_written = total_written.saturating_add(buf.len() as u64);
        if total_written > SAN_ARCHIVE_MAX_TOTAL_BYTES {
            return Err("SAN preset expands to too much data.".to_string());
        }
        fs::write(&out_path, &buf).map_err(|e| e.to_string())?;
    }
    Ok(cache_dir)
}

fn san_preset_dimensions(preset_key: &str) -> (u32, u32) {
    match preset_key {
        "default" => (300, 50),
        "xqjan" => (300, 62),
        "steamdeck" => (300, 44),
        "epicgames" => (300, 60),
        "xboxone" => (350, 75),
        "xbox360" => (300, 56),
        "ps5" => (360, 72),
        "ps4" => (330, 70),
        "ps3" => (300, 62),
        "windows" => (300, 120),
        "gfwl" => (300, 74),
        _ => (340, 70),
    }
}

fn rewrite_san_asset_value(cache_dir: &Path, val: &Value) -> Value {
    match val {
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty()
                || trimmed.contains("://")
                || trimmed.starts_with("data:")
                || has_path_traversal(trimmed)
            {
                return val.clone();
            }
            let rel = trimmed.trim_start_matches("./").replace('/', "\\");
            let candidate = cache_dir.join(&rel);
            if candidate.is_file() {
                Value::String(path_to_achmedia_url(&candidate))
            } else {
                val.clone()
            }
        }
        Value::Array(arr) => Value::Array(arr.iter().map(|v| rewrite_san_asset_value(cache_dir, v)).collect()),
        _ => val.clone(),
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let name = entry.file_name();
        let target = dst.join(&name);
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

fn build_native_custom_css(draft: &Value) -> String {
    let changed: HashSet<String> = draft
        .get("changedFields")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default();

    let mut vars = Vec::new();
    let mut rules = Vec::new();

    if let Some(bg) = draft.get("background").and_then(Value::as_str) {
        if changed.contains("background") || changed.contains("backgroundMode") {
            let mode = draft
                .get("backgroundMode")
                .and_then(Value::as_str)
                .unwrap_or("inherit");
            if mode == "colors" {
                let bg2 = draft
                    .get("background2")
                    .and_then(Value::as_str)
                    .unwrap_or(bg);
                let angle = draft.get("gradientAngle").and_then(Value::as_f64).unwrap_or(90.0);
                let use_grad = draft.get("gradient").and_then(Value::as_bool).unwrap_or(false)
                    || changed.contains("background2");
                if use_grad {
                    rules.push(format!(
                        ".ach, .ach-inner, .notification, .achievement-banner, .achievement-container, .dock {{ background: linear-gradient({angle}deg, {bg}, {bg2}) !important; }}"
                    ));
                } else {
                    rules.push(format!(
                        ".ach, .ach-inner, .notification, .achievement-banner, .achievement-container, .dock {{ background: {bg} !important; }}"
                    ));
                }
            }
        }
    }
    if changed.contains("radius") {
        if let Some(r) = draft.get("radius").and_then(Value::as_f64) {
            rules.push(format!(
                ".ach, .ach-inner, .notification, .achievement-banner, .achievement-container, .dock {{ border-radius: {r}px !important; }}"
            ));
        }
    }
    if changed.contains("opacity") {
        if let Some(o) = draft.get("opacity").and_then(Value::as_f64) {
            rules.push(format!(
                ".ach, .notification, .achievement-banner, .achievement-container {{ opacity: {:.3} !important; }}",
                (o / 100.0).clamp(0.05, 1.0)
            ));
        }
    }
    if changed.contains("text") {
        if let Some(c) = draft.get("text").and_then(Value::as_str) {
            rules.push(format!(
                ".title, .title-inner, .unlock-msg, .achievement-title {{ color: {c} !important; }}"
            ));
        }
    }
    if changed.contains("mutedText") {
        if let Some(c) = draft.get("mutedText").and_then(Value::as_str) {
            rules.push(format!(
                ".detail, .desc, .achievement-description {{ color: {c} !important; }}"
            ));
        }
    }
    if changed.contains("fontFamily") {
        if let Some(f) = draft.get("fontFamily").and_then(Value::as_str) {
            if f != "inherit" && !f.is_empty() {
                rules.push(format!(
                    "body, .ach, .title, .detail {{ font-family: \"{}\", sans-serif !important; }}",
                    f.replace('"', "")
                ));
            }
        }
    }
    if changed.contains("useoutline") || changed.contains("accent") || changed.contains("borderWidth") {
        let outline = draft.get("useoutline").and_then(Value::as_bool).unwrap_or(true);
        if !outline {
            rules.push(
                ".ach, .ach-inner, .notification, .achievement-banner, .achievement-container { border-color: transparent !important; border-width: 0 !important; }"
                    .to_string(),
            );
        } else if changed.contains("accent") || changed.contains("borderWidth") {
            let accent = draft.get("accent").and_then(Value::as_str).unwrap_or("#6ee7ff");
            let bw = draft.get("borderWidth").and_then(Value::as_f64).unwrap_or(1.0);
            rules.push(format!(
                ".ach, .ach-inner, .notification, .achievement-banner, .achievement-container {{ border: {bw}px solid {accent} !important; }}"
            ));
        }
    }
    if changed.contains("scale") {
        if let Some(s) = draft.get("scale").and_then(Value::as_f64) {
            vars.push(format!("--scale: {:.3};", (s / 100.0).clamp(0.1, 4.0)));
        }
    }

    let mut css = String::new();
    if !vars.is_empty() {
        css.push_str(":root { ");
        css.push_str(&vars.join(" "));
        css.push_str(" }\n");
    }
    for rule in rules {
        css.push_str(&rule);
        css.push('\n');
    }
    css
}

pub fn load_native_preset_draft_from(
    paths: &AppPaths,
    name: &str,
    category: Option<&str>,
) -> Value {
    let trimmed = name.trim();
    if !is_safe_single_name(trimmed) {
        return json!({ "ok": false, "error": "Preset name is invalid." });
    }
    let Some((folder, resolved_cat)) = resolve_native_preset_folder(paths, trimmed, category) else {
        return json!({ "ok": false, "error": "Preset is unavailable." });
    };
    let html = match fs::read_to_string(folder.join("index.html")) {
        Ok(h) => h,
        Err(_) => return json!({ "ok": false, "error": "Preset is unavailable." }),
    };
    let authored_css = collect_authored_css(&folder, &html);
    let manifest = read_json_safe(&folder.join("custom-preset.json"));
    let (raw_w, raw_h) = parse_preset_dimensions(&html);
    let gutter = manifest
        .as_ref()
        .and_then(|m| m.get("windowGutter"))
        .and_then(Value::as_u64)
        .unwrap_or(0) as u32;
    let duration_ms = parse_preset_duration_ms(&html);
    let useoutline = detect_border_state(manifest.as_ref(), &authored_css);

    json!({
        "ok": true,
        "name": trimmed,
        "category": resolved_cat,
        "manifest": manifest,
        "dimensions": {
            "width": raw_w.saturating_sub(gutter.saturating_mul(2)).max(120),
            "height": raw_h.saturating_sub(gutter.saturating_mul(2)).max(40),
        },
        "html": html,
        "authoredCss": authored_css,
        "appearance": { "useoutline": useoutline },
        "durationMs": duration_ms,
    })
}

pub fn list_native_preset_logos_from(paths: &AppPaths) -> Value {
    let mut logos = Vec::new();
    let mut seen = HashSet::new();
    let san_img = san_runtime_dir(paths).join("img");

    let mut scan_dir = |dir: &Path, cat: &str| {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let Some(ext) = p.extension().and_then(|e| e.to_str()) else {
                continue;
            };
            if !matches!(ext.to_ascii_lowercase().as_str(), "png" | "svg" | "jpg" | "jpeg" | "webp") {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().to_string();
            let id = format!("{cat}:{file_name}");
            if seen.insert(id.to_ascii_lowercase()) {
                let label = p
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&file_name)
                    .to_string();
                logos.push(json!({ "id": id, "label": label, "category": cat }));
            }
        }
    };

    scan_dir(&san_img.join("ra"), "RetroAchievements");
    scan_dir(&san_img, "SAN");
    Value::Array(logos)
}

pub fn list_san_designer_templates_from(paths: &AppPaths) -> Value {
    let preset_root = san_runtime_dir(paths).join("notify").join("presets");
    let list: Vec<Value> = SAN_TEMPLATE_LIST
        .iter()
        .filter(|(key, _)| preset_root.join(key).join("index.html").is_file())
        .map(|(key, label)| {
            json!({
                "id": format!("{SAN_BUILTIN_PRESET_ID_PREFIX}{key}"),
                "label": label,
            })
        })
        .collect();
    Value::Array(list)
}

pub fn load_san_preset_draft_from(paths: &AppPaths, id: &str) -> Value {
    let trimmed = id.trim();
    if let Some(key) = trimmed.strip_prefix(SAN_BUILTIN_PRESET_ID_PREFIX) {
        if let Some((_, label)) = SAN_TEMPLATE_LIST.iter().find(|(k, _)| *k == key) {
            return json!({
                "ok": true,
                "id": trimmed,
                "label": label,
                "presetKey": key,
                "customisation": san_builtin_default_customisation(key),
                "assets": {},
            });
        }
        return json!({ "ok": false, "error": "SAN template is unavailable." });
    }

    let Some(archive_path) = find_san_archive_path(paths, trimmed) else {
        return json!({ "ok": false, "error": "SAN preset is unavailable." });
    };
    let theme = match read_san_archive_theme(&archive_path) {
        Ok(t) => t,
        Err(err) => return json!({ "ok": false, "error": err }),
    };
    let customisation = theme
        .get("customisation")
        .cloned()
        .unwrap_or_else(|| json!({}));
    let preset_key = customisation
        .get("preset")
        .and_then(Value::as_str)
        .unwrap_or("default")
        .to_ascii_lowercase();
    let label = theme
        .get("label")
        .and_then(Value::as_str)
        .unwrap_or(trimmed)
        .to_string();

    json!({
        "ok": true,
        "id": trimmed,
        "label": label,
        "presetKey": preset_key,
        "customisation": customisation,
        "assets": {},
    })
}

pub fn save_custom_preset_from(paths: &AppPaths, draft: &Value) -> Value {
    let temporary = draft.get("temporary").and_then(Value::as_bool).unwrap_or(false);
    let raw_name = draft.get("name").and_then(Value::as_str).unwrap_or("");
    let clean_name = sanitize_preset_name(raw_name);
    if clean_name.is_empty() || !is_safe_single_name(&clean_name) {
        return json!({ "ok": false, "error": "Preset name is required." });
    }
    if is_reserved_windows_name(&clean_name) {
        return json!({ "ok": false, "error": "Preset name is reserved by Windows." });
    }
    if !temporary && clean_name.to_ascii_lowercase().starts_with(".achievements-") {
        return json!({ "ok": false, "error": "This preset name is reserved for previews." });
    }

    let target_root = if temporary {
        paths.write_user_data_dir.join("presets").join(".preview")
    } else {
        paths.write_user_data_dir.join("presets").join("Users Presets")
    };
    let final_target = target_root.join(&clean_name);
    let update = !temporary && draft.get("update").and_then(Value::as_bool).unwrap_or(false);

    if final_target.exists() {
        if temporary {
            let _ = fs::remove_dir_all(&final_target);
        } else if !update {
            return json!({
                "ok": false,
                "code": "PRESET_EXISTS",
                "error": "A preset with this name already exists.",
            });
        }
    } else if update {
        return json!({ "ok": false, "error": "The preset to update no longer exists." });
    }

    let mode = draft.get("mode").and_then(Value::as_str).unwrap_or("existing");
    let base_name = draft.get("base").and_then(Value::as_str).unwrap_or("Default").trim();
    let base_cat = draft.get("baseCategory").and_then(Value::as_str);

    if fs::create_dir_all(&final_target).is_err() {
        return json!({ "ok": false, "error": "Could not create preset directory." });
    }

    if mode == "scratch" {
        let scratch_html = r#"<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="duration" content="8000" /><link rel="stylesheet" href="style.css"></head>
<body><div class="ach"><img class="icon" alt=""><div class="text_wrap"><div class="title"></div><div class="detail"></div></div></div>
<script>
(() => {
  const show = (data = {}) => {
    const root = document.querySelector('.ach');
    document.querySelector('.title').textContent = data.displayName || data.title || 'Achievement Unlocked';
    document.querySelector('.detail').textContent = data.description || 'Achievement unlocked';
    const icon = document.querySelector('.icon');
    const src = data.iconPath || data.icon || '';
    if (src) icon.src = /^file:/i.test(src) ? src : 'file:///' + String(src).replace(/\\/g, '/');
    const duration = Math.min(60000, Math.max(1000, Number(data.durationMs) || 8000));
    root.getAnimations().forEach((item) => item.cancel());
    root.animate([
      { transform: 'translateY(120%)', offset: 0 },
      { transform: 'translateY(0)', offset: 0.08 },
      { transform: 'translateY(0)', offset: 0.92 },
      { transform: 'translateY(120%)', offset: 1 }
    ], { duration, fill: 'both', easing: 'ease' });
    requestAnimationFrame(() => requestAnimationFrame(() => window.api?.notificationRenderReady?.()));
    setTimeout(() => window.api?.closeNotificationWindow?.(), duration);
  };
  if (window.api?.onNotification) window.api.onNotification(show);
})();
</script></body></html>"#;
        let scratch_css = "*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;background:transparent;overflow:hidden}.ach{display:flex;align-items:center;gap:12px;padding:12px 16px;background:#171a21;color:#fff;border-radius:10px;border:1px solid rgba(255,255,255,.16)}.icon{width:56px;height:56px;flex:none;object-fit:cover;border-radius:6px}.text_wrap{display:flex;min-width:0;flex:1;flex-direction:column;gap:4px}.title{font-weight:700;font-size:15px}.detail{font-size:13px;opacity:.85}.title,.detail{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n";
        let _ = fs::write(final_target.join("index.html"), scratch_html);
        let _ = fs::write(final_target.join("style.css"), scratch_css);
    } else if !update {
        let Some((src_folder, _)) = resolve_native_preset_folder(paths, base_name, base_cat) else {
            return json!({ "ok": false, "error": "Preset base is unavailable." });
        };
        if let Err(err) = copy_dir_recursive(&src_folder, &final_target) {
            return json!({ "ok": false, "error": err.to_string() });
        }
    }

    let custom_css = build_native_custom_css(draft);
    if !custom_css.is_empty() {
        let _ = fs::write(final_target.join("achievements-custom.css"), custom_css);
    }

    let mut manifest = draft.clone();
    if let Some(obj) = manifest.as_object_mut() {
        obj.insert("version".to_string(), json!(3));
        obj.insert("name".to_string(), json!(clean_name));
    }
    let _ = fs::write(
        final_target.join("custom-preset.json"),
        serde_json::to_string_pretty(&manifest).unwrap_or_else(|_| "{}".to_string()),
    );

    let html = fs::read_to_string(final_target.join("index.html")).unwrap_or_default();
    let (w, h) = parse_preset_dimensions(&html);
    let duration_ms = draft
        .get("displayTime")
        .and_then(Value::as_f64)
        .filter(|n| *n > 0.0)
        .map(|s| (s * 1000.0).round() as u32)
        .unwrap_or_else(|| parse_preset_duration_ms(&html));

    json!({
        "ok": true,
        "name": clean_name,
        "category": "users",
        "updated": update,
        "dimensions": { "width": w, "height": h },
        "durationMs": duration_ms,
    })
}

pub fn save_san_custom_preset_from(paths: &AppPaths, draft: &Value) -> Value {
    let temporary = draft.get("temporary").and_then(Value::as_bool).unwrap_or(false);
    let raw_name = draft.get("name").and_then(Value::as_str).unwrap_or("");
    let clean_name = sanitize_preset_name(if temporary && raw_name.trim().is_empty() {
        ".achievements-live-preview"
    } else {
        raw_name
    });
    if clean_name.is_empty() || !is_safe_single_name(&clean_name) {
        return json!({ "ok": false, "error": "SAN preset name is required." });
    }
    if !temporary && clean_name.starts_with(".achievements-live-preview") {
        return json!({ "ok": false, "error": "This preset name is reserved for temporary previews." });
    }

    let folder = if temporary {
        paths.write_user_data_dir.join("san-presets").join(".preview")
    } else {
        paths.write_user_data_dir.join("san-presets")
    };
    if fs::create_dir_all(&folder).is_err() {
        return json!({ "ok": false, "error": "Could not create san-presets directory." });
    }
    let target = folder.join(format!("{clean_name}.san"));
    let update = !temporary && draft.get("update").and_then(Value::as_bool).unwrap_or(false);
    if target.exists() {
        if temporary {
            let _ = fs::remove_file(&target);
        } else if !update {
            return json!({
                "ok": false,
                "code": "PRESET_EXISTS",
                "error": "A SAN preset with this name already exists.",
            });
        }
    }

    let base_id = draft.get("baseId").and_then(Value::as_str).unwrap_or("");
    let mut base_theme = if let Some(key) = base_id.strip_prefix(SAN_BUILTIN_PRESET_ID_PREFIX) {
        json!({
            "label": clean_name,
            "source": "imported",
            "customisation": san_builtin_default_customisation(key),
        })
    } else if let Some(src_path) = find_san_archive_path(paths, base_id) {
        match read_san_archive_theme(&src_path) {
            Ok(t) => t,
            Err(e) => return json!({ "ok": false, "error": e }),
        }
    } else {
        return json!({ "ok": false, "error": "SAN preset base is unavailable." });
    };

    if let Some(patch_obj) = draft.get("customisation").and_then(Value::as_object) {
        let cust = base_theme
            .as_object_mut()
            .and_then(|o| {
                if !o.contains_key("customisation") {
                    o.insert("customisation".to_string(), json!({}));
                }
                o.get_mut("customisation")
            })
            .and_then(Value::as_object_mut);
        if let Some(target_cust) = cust {
            for (k, v) in patch_obj {
                target_cust.insert(k.clone(), v.clone());
            }
        }
    }
    if !update {
        if let Some(obj) = base_theme.as_object_mut() {
            obj.insert("label".to_string(), json!(clean_name));
            obj.insert("source".to_string(), json!("imported"));
        }
    }

    let file = match fs::File::create(&target) {
        Ok(f) => f,
        Err(e) => return json!({ "ok": false, "error": e.to_string() }),
    };
    let mut writer = ZipWriter::new(file);
    let opts = FileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let theme_bytes = serde_json::to_vec_pretty(&base_theme).unwrap_or_else(|_| b"{}".to_vec());
    if writer.start_file("usertheme.json", opts).is_err()
        || writer.write_all(&theme_bytes).is_err()
        || writer.finish().is_err()
    {
        return json!({ "ok": false, "error": "Failed to write SAN preset archive." });
    }

    let id = if temporary {
        format!(".preview/{clean_name}")
    } else {
        clean_name.clone()
    };
    json!({
        "ok": true,
        "id": clean_name,
        "previewId": id,
        "name": clean_name,
        "updated": update,
    })
}

pub fn pick_sample_header_url(paths: &AppPaths) -> String {
    let ui_root = ui_root_dir(paths);
    let candidates = [
        ui_root.join("assets").join("novium-wallpaper.png"),
        ui_root.join("assets").join("san-runtime").join("img").join("gameart").join("gameart0.jpg"),
    ];
    for c in candidates {
        if c.is_file() {
            return path_to_achmedia_url(&c);
        }
    }
    String::new()
}

pub fn pick_sample_icon_url(paths: &AppPaths, sample_state: &str) -> String {
    let ui_root = ui_root_dir(paths);
    let san_img = san_runtime_dir(paths).join("img");
    if sample_state == "platinum" {
        let p = san_img.join("sanlogotrophy.svg");
        if p.is_file() {
            return path_to_achmedia_url(&p);
        }
    }
    let icon = ui_root.join("assets").join("icon.png");
    if icon.is_file() {
        path_to_achmedia_url(&icon)
    } else {
        "http://tauri.localhost/assets/icon.png".to_string()
    }
}

fn load_san_preset_markup(paths: &AppPaths, preset_key: &str) -> (String, (u32, u32)) {
    let presets_root = san_runtime_dir(paths).join("notify").join("presets");
    let safe_key = if is_safe_single_name(preset_key)
        && preset_key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        preset_key
    } else {
        "default"
    };
    let candidate = presets_root.join(safe_key).join("index.html");
    let fallback = presets_root.join("default").join("index.html");
    let raw = fs::read_to_string(&candidate)
        .or_else(|_| fs::read_to_string(&fallback))
        .unwrap_or_default();

    let (mw, mh) = parse_preset_dimensions(&raw);
    let dims = if raw.to_ascii_lowercase().contains("<meta") && (mw != 400 || mh != 200) {
        (mw, mh)
    } else {
        san_preset_dimensions(preset_key)
    };

    // Strip leading <meta ...> layout declaration tags and rewrite ../img/ to runtime origin
    let mut stripped = raw.as_str();
    loop {
        let trimmed = stripped.trim_start();
        if trimmed.to_ascii_lowercase().starts_with("<meta") {
            if let Some(gt) = trimmed.find('>') {
                stripped = &trimmed[gt + 1..];
                continue;
            }
        }
        stripped = trimmed;
        break;
    }

    let html = stripped
        .replace("src=\"../img/", "src=\"http://tauri.localhost/assets/san-runtime/img/")
        .replace("src='../img/", "src='http://tauri.localhost/assets/san-runtime/img/");

    (html, dims)
}

pub fn build_san_theme_payload(paths: &AppPaths, san_id: &str) -> Result<Value, String> {
    let (cache_dir, theme) = if let Some(key) = san_id.strip_prefix(SAN_BUILTIN_PRESET_ID_PREFIX) {
        (san_runtime_dir(paths), json!({ "label": key, "customisation": san_builtin_default_customisation(key) }))
    } else if let Some(archive_path) = find_san_archive_path(paths, san_id) {
        let theme = read_san_archive_theme(&archive_path)?;
        let cache = extract_san_archive_to_cache(paths, san_id, &archive_path)?;
        (cache, theme)
    } else {
        return Err("SAN preset is unavailable.".to_string());
    };

    let mut cust = theme
        .get("customisation")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let preset_key = cust
        .get("preset")
        .and_then(Value::as_str)
        .unwrap_or("default")
        .to_ascii_lowercase();
    let css_key = if is_safe_single_name(&preset_key)
        && preset_key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        preset_key.as_str()
    } else {
        "default"
    };
    let (preset_html, (w, h)) = load_san_preset_markup(paths, css_key);
    let scale = cust
        .get("scale")
        .and_then(Value::as_f64)
        .filter(|n| *n > 0.0)
        .map(|s| s / 100.0)
        .unwrap_or(1.0);
    let layout_w = ((w as f64) * scale).ceil().max(1.0) as u32;
    let layout_h = ((h as f64) * scale).ceil().max(1.0) as u32;
    let runtime_font_size = (0.8 + 0.03 * (layout_w.max(layout_h) as f64)).clamp(0.8, 200.0);
    let gutter = ((20.0 * scale).round() as u32).max(16);
    let width = (layout_w + gutter * 2).max(260);
    let height = (layout_h + gutter * 2).max(90);

    for key in ["bgimg", "customfont", "hiddenicon", "customimgicon", "maskimg", "logo", "defaultAchIcon"] {
        if let Some(val) = cust.get(key).cloned() {
            cust.insert(key.to_string(), rewrite_san_asset_value(&cache_dir, &val));
        }
    }
    if cust.get("defaultAchIcon").and_then(Value::as_str).unwrap_or("").trim().is_empty() {
        cust.insert(
            "defaultAchIcon".to_string(),
            json!("http://tauri.localhost/assets/san-runtime/img/achicon.png"),
        );
    }

    Ok(json!({
        "id": san_id,
        "presetKey": css_key,
        "width": width,
        "height": height,
        "layoutWidth": layout_w,
        "layoutHeight": layout_h,
        "windowGutter": gutter,
        "runtimeFontSize": runtime_font_size,
        "presetDimensions": {
            "width": w,
            "height": h,
        },
        "presetHtml": preset_html,
        "customisation": Value::Object(cust),
        "runtime": {
            "globalCssUrl": "http://tauri.localhost/assets/san-runtime/dist/app/global.css",
            "baseCssUrl": "http://tauri.localhost/assets/san-runtime/notify/base.css",
            "baseAnimCssUrl": "http://tauri.localhost/assets/san-runtime/notify/baseanim.css",
            "presetCssUrl": format!("http://tauri.localhost/assets/san-runtime/notify/presets/{css_key}/styles.css"),
        }
    }))
}

fn resolve_request_media_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("data:")
        || lower.starts_with("blob:")
        || lower.starts_with("achmedia:")
    {
        return Some(trimmed.to_string());
    }
    let p = Path::new(trimmed);
    if !has_path_traversal(trimmed) && is_allowed_media_extension(p) && p.is_file() {
        let u = path_to_achmedia_url(p);
        if !u.is_empty() {
            return Some(u);
        }
    }
    None
}

fn derive_rarity_tier(is_rare: bool, explicit_tier: Option<&str>, rarity_pct: Option<f64>) -> String {
    if let Some(t) = explicit_tier.map(str::trim).filter(|s| !s.is_empty()) {
        return t.to_ascii_lowercase();
    }
    if !is_rare {
        return String::new();
    }
    // Matches ui/utils/trophy-mode.js non-trophy rare tiers (gold <= 1%, silver <= 5%, bronze > 5%).
    match rarity_pct.filter(|p| p.is_finite()) {
        Some(p) if p <= 1.0 => "gold".to_string(),
        Some(p) if p <= 5.0 => "silver".to_string(),
        Some(_) => "bronze".to_string(),
        None => "silver".to_string(),
    }
}

pub fn prepare_preset_bundle_from(paths: &AppPaths, request: &Value) -> Value {
    let preview_mode = request.get("preview").and_then(Value::as_bool).unwrap_or(true);
    let sample_state = request
        .get("sampleState")
        .and_then(Value::as_str)
        .or_else(|| request.get("previewState").and_then(Value::as_str))
        .unwrap_or("normal");
    let header_path = request
        .get("headerPath")
        .and_then(Value::as_str)
        .and_then(resolve_request_media_url)
        .unwrap_or_else(|| pick_sample_header_url(paths));
    let explicit_icon = request
        .get("iconPath")
        .or_else(|| request.get("icon"))
        .and_then(Value::as_str)
        .and_then(resolve_request_media_url);
    let icon_path = explicit_icon.unwrap_or_else(|| pick_sample_icon_url(paths, sample_state));

    let is_platinum = request
        .get("isPlatinum")
        .and_then(Value::as_bool)
        .unwrap_or(sample_state == "platinum");
    let is_rare = request
        .get("isRare")
        .and_then(Value::as_bool)
        .unwrap_or(sample_state == "rare");
    let explicit_display_name = request
        .get("displayName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let explicit_description = request
        .get("description")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let has_explicit_copy = explicit_display_name.is_some();
    let test_preset = request
        .get("testPreset")
        .and_then(Value::as_bool)
        .unwrap_or(!has_explicit_copy || preview_mode);
    let ach_name = request
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("ACHIEVEMENTS_PREVIEW")
        .to_string();
    let rarity_pct = request
        .get("rarityPct")
        .filter(|v| v.is_number() || v.is_null())
        .cloned()
        .unwrap_or_else(|| if is_rare { json!(4.2) } else { Value::Null });
    let rarity_pct_f64 = rarity_pct.as_f64().filter(|p| p.is_finite());
    let rarity_tier = derive_rarity_tier(
        is_rare,
        request.get("rarityTier").and_then(Value::as_str),
        rarity_pct_f64,
    );
    let show_rarity_pct = request
        .get("showRarityPercentage")
        .and_then(Value::as_bool)
        .unwrap_or(is_rare);
    let display_name = explicit_display_name.unwrap_or_else(|| {
        if is_platinum {
            "100% Completed".to_string()
        } else if is_rare {
            "Rare Achievement Unlocked".to_string()
        } else {
            "Test Achievement Notification".to_string()
        }
    });
    let description = explicit_description.unwrap_or_else(|| {
        if is_platinum {
            "You've unlocked all achievements!".to_string()
        } else if is_rare {
            if let Some(p) = rarity_pct_f64 {
                format!("Only {:.1}% of players unlocked this rare achievement.", p)
            } else {
                "Only 4.2% of players unlocked this rare achievement.".to_string()
            }
        } else {
            "This is a test achievement notification for this app.".to_string()
        }
    });

    let san_id = request
        .get("sanPreset")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if let Some(id) = san_id {
        let san_theme = match build_san_theme_payload(paths, id) {
            Ok(t) => t,
            Err(err) => return json!({ "ok": false, "error": err }),
        };
        let ui_root = ui_root_dir(paths);
        let raw_san_html = match fs::read_to_string(ui_root.join("san-notification.html")) {
            Ok(h) => h,
            Err(e) => return json!({ "ok": false, "error": e.to_string() }),
        };
        let mut inject = String::from(
            "<meta name=\"color-scheme\" content=\"dark light\" />\n<base href=\"http://tauri.localhost/\">\n<style>html,body{background:transparent!important;}</style>\n",
        );
        if preview_mode {
            if let Ok(clock_js) = fs::read_to_string(ui_root.join("utils").join("notification-preview-clock.js")) {
                inject.push_str("<script>\n");
                inject.push_str(&clock_js);
                inject.push_str("\n</script>\n");
            }
        }
        if let Ok(bridge_js) = fs::read_to_string(ui_root.join("utils").join("preset-preview-bridge.js")) {
            inject.push_str("<script>\n");
            inject.push_str(&bridge_js);
            inject.push_str("\n</script>\n");
        }
        let html = if let Some(idx) = raw_san_html.to_ascii_lowercase().find("<head>") {
            format!(
                "{}\n{}{}",
                &raw_san_html[..idx + 6],
                inject,
                &raw_san_html[idx + 6..]
            )
        } else {
            format!("{inject}{raw_san_html}")
        };
        let width = san_theme.get("width").and_then(Value::as_u64).unwrap_or(360);
        let height = san_theme.get("height").and_then(Value::as_u64).unwrap_or(110);
        let req_duration_ms = request
            .get("notificationDuration")
            .and_then(Value::as_f64)
            .filter(|n| *n > 0.0)
            .map(|s| (s * 1000.0).round() as u64);
        let duration_ms = req_duration_ms.unwrap_or_else(|| {
            san_theme
                .get("customisation")
                .and_then(|c| c.get("displaytime"))
                .and_then(Value::as_f64)
                .filter(|n| *n > 0.0)
                .map(|s| (s * 1000.0).round() as u64)
                .unwrap_or(8000)
        });
        return json!({
            "ok": true,
            "isSan": true,
            "html": html,
            "width": width,
            "height": height,
            "durationMs": duration_ms,
            "headerPath": header_path,
            "gameIconPath": icon_path,
            "payload": {
                "name": ach_name,
                "displayName": display_name,
                "description": description,
                "iconPath": icon_path,
                "headerPath": header_path,
                "gameIconPath": icon_path,
                "sanTheme": san_theme,
                "isPlatinum": is_platinum,
                "isRare": is_rare,
                "rarityPct": rarity_pct,
                "rarityTier": rarity_tier,
                "showRarityPercentage": show_rarity_pct,
                "preset": "default",
                "position": request.get("position").and_then(Value::as_str).unwrap_or("center-bottom"),
                "scale": request.get("scale").and_then(Value::as_f64).unwrap_or(1.0),
                "durationMs": duration_ms,
                "testPreset": test_preset,
            }
        });
    }

    let preset_name = request
        .get("preset")
        .and_then(Value::as_str)
        .unwrap_or("default")
        .trim();
    let category = request.get("category").and_then(Value::as_str);
    let lookup_name = if preset_name.eq_ignore_ascii_case("default") {
        "Default"
    } else {
        preset_name
    };
    let Some((folder, _cat)) = resolve_native_preset_folder(paths, lookup_name, category)
        .or_else(|| resolve_native_preset_folder(paths, "Default", None))
    else {
        return json!({ "ok": false, "error": "Preset renderer is unavailable." });
    };

    let html = match rewrite_native_preset_html(paths, &folder, preview_mode) {
        Ok(h) => h,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    let raw_idx = fs::read_to_string(folder.join("index.html")).unwrap_or_default();
    let (w, h) = parse_preset_dimensions(&raw_idx);
    let duration_ms = request
        .get("notificationDuration")
        .and_then(Value::as_f64)
        .filter(|n| *n > 0.0)
        .map(|s| (s * 1000.0).round() as u32)
        .unwrap_or_else(|| parse_preset_duration_ms(&raw_idx));
    let image_source = read_json_safe(&folder.join("custom-preset.json"))
        .and_then(|m| m.get("imageSource").and_then(Value::as_str).map(ToString::to_string))
        .or_else(|| request.get("imageSource").and_then(Value::as_str).map(ToString::to_string))
        .unwrap_or_else(|| "original".to_string());
    let game_icon_path = request
        .get("gameIconPath")
        .or_else(|| request.get("coverPath"))
        .and_then(Value::as_str)
        .and_then(resolve_request_media_url)
        .unwrap_or_else(|| header_path.clone());
    json!({
        "ok": true,
        "isSan": false,
        "html": html,
        "width": w,
        "height": h,
        "durationMs": duration_ms,
        "headerPath": header_path,
        "gameIconPath": game_icon_path,
        "payload": {
            "name": ach_name,
            "displayName": display_name,
            "description": description,
            "iconPath": icon_path,
            "headerPath": header_path,
            "gameIconPath": game_icon_path,
            "imageSource": image_source,
            "isPlatinum": is_platinum,
            "isRare": is_rare,
            "rarityPct": rarity_pct,
            "rarityTier": rarity_tier,
            "showRarityPercentage": show_rarity_pct,
            "preset": lookup_name,
            "position": request.get("position").and_then(Value::as_str).unwrap_or("center-bottom"),
            "scale": request.get("scale").and_then(Value::as_f64).unwrap_or(1.0),
            "durationMs": duration_ms,
            "testPreset": test_preset,
        }
    })
}

#[tauri::command]
pub fn load_native_preset_draft(
    name: String,
    category: Option<String>,
    state: State<'_, AppState>,
) -> Value {
    load_native_preset_draft_from(&state.paths, &name, category.as_deref())
}

#[tauri::command]
pub fn list_native_preset_logos(state: State<'_, AppState>) -> Value {
    list_native_preset_logos_from(&state.paths)
}

#[tauri::command]
pub fn list_san_designer_templates(state: State<'_, AppState>) -> Value {
    list_san_designer_templates_from(&state.paths)
}

#[tauri::command]
pub fn load_san_preset_draft(id: String, state: State<'_, AppState>) -> Value {
    load_san_preset_draft_from(&state.paths, &id)
}

#[tauri::command]
pub fn save_custom_preset(draft: Value, state: State<'_, AppState>) -> Value {
    save_custom_preset_from(&state.paths, &draft)
}

#[tauri::command]
pub fn save_san_custom_preset(draft: Value, state: State<'_, AppState>) -> Value {
    save_san_custom_preset_from(&state.paths, &draft)
}

#[tauri::command]
pub fn prepare_preset_bundle(request: Value, state: State<'_, AppState>) -> Value {
    prepare_preset_bundle_from(&state.paths, &request)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::resolve_app_paths;

    fn test_paths(tmp: &Path) -> AppPaths {
        let ui = tmp.join("ui");
        fs::create_dir_all(ui.join("presets/Default Presets/Clean")).unwrap();
        fs::create_dir_all(ui.join("assets/san-runtime/notify/presets/default")).unwrap();
        fs::create_dir_all(ui.join("assets/san-runtime/img")).unwrap();
        fs::create_dir_all(ui.join("utils")).unwrap();
        fs::write(ui.join("utils/notification-preview-clock.js"), "window.__achievementsPreviewClock={};").unwrap();
        fs::write(ui.join("utils/preset-preview-bridge.js"), "window.__achievementsBridgeInstalled=true;").unwrap();
        fs::write(ui.join("assets/san-runtime/img/sanlogotrophy.svg"), "<svg/>").unwrap();
        fs::write(
            ui.join("presets/Default Presets/Clean/index.html"),
            r#"<!doctype html><html><head><meta width="500" height="125" /><meta name="duration" content="5000" /><link rel="stylesheet" href="style.css" /></head><body><div class="ach"><img class="icon"><img class="badge" src="./psicon.png"></div></body></html>"#,
        )
        .unwrap();
        fs::write(ui.join("presets/Default Presets/Clean/psicon.png"), b"PNG").unwrap();
        fs::write(
            ui.join("presets/Default Presets/Clean/style.css"),
            ".ach { border: 1px solid #fff; }",
        )
        .unwrap();
        fs::write(
            ui.join("san-notification.html"),
            "<!doctype html><html><head></head><body></body></html>",
        )
        .unwrap();
        fs::write(
            ui.join("assets/san-runtime/notify/presets/default/index.html"),
            r#"<meta width="300" height="50"><div class="wrapper" id="outerwrapper"><img src="../img/achicon.png" id="achicon"></div>"#,
        )
        .unwrap();

        resolve_app_paths(ui, tmp.join("roaming"), false)
    }

    #[test]
    fn test_load_native_draft_and_prepare_bundle() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = test_paths(tmp.path());

        let draft = load_native_preset_draft_from(&paths, "Clean", Some("default"));
        assert_eq!(draft["ok"], true);
        assert_eq!(draft["dimensions"]["width"], 500);
        assert_eq!(draft["dimensions"]["height"], 125);
        assert_eq!(draft["durationMs"], 5000);
        assert_eq!(draft["appearance"]["useoutline"], true);

        let bundle = prepare_preset_bundle_from(
            &paths,
            &json!({ "preset": "Clean", "preview": true, "sampleState": "normal" }),
        );
        assert_eq!(bundle["ok"], true);
        let html = bundle["html"].as_str().unwrap();
        assert!(html.contains("__achievementsPreviewClock"));
        assert!(html.contains("__achievementsBridgeInstalled"));
        assert!(html.contains("color-scheme"));
        assert!(html.contains(".ach { border: 1px solid #fff; }"));
        assert!(!html.contains("./psicon.png"), "relative ./ asset should be rewritten: {html}");
        assert!(html.contains("http://achmedia.localhost/"));

        let san_bundle = prepare_preset_bundle_from(
            &paths,
            &json!({ "sanPreset": "san-builtin:default", "preview": true, "sampleState": "normal" }),
        );
        assert_eq!(san_bundle["ok"], true);
        let san_theme = &san_bundle["payload"]["sanTheme"];
        let preset_html = san_theme["presetHtml"].as_str().unwrap();
        assert!(preset_html.contains("outerwrapper"));
        assert!(preset_html.contains("http://tauri.localhost/assets/san-runtime/img/achicon.png"));
        assert_eq!(san_theme["presetDimensions"]["width"], 300);
        assert_eq!(san_theme["presetDimensions"]["height"], 50);
        let rt_font = san_theme["runtimeFontSize"].as_f64().unwrap();
        assert!((rt_font - 9.8).abs() < 0.05, "expected ~9.8px root rem, got {rt_font}");
    }

    #[test]
    fn test_save_custom_and_san_preset_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = test_paths(tmp.path());

        let saved_native = save_custom_preset_from(
            &paths,
            &json!({
                "name": ".achievements-live-preview-test",
                "temporary": true,
                "mode": "existing",
                "base": "Clean",
                "baseCategory": "default",
                "changedFields": ["background", "backgroundMode"],
                "backgroundMode": "colors",
                "background": "#123456"
            }),
        );
        assert_eq!(saved_native["ok"], true);
        let preview_bundle = prepare_preset_bundle_from(
            &paths,
            &json!({ "preset": ".achievements-live-preview-test", "preview": true }),
        );
        assert_eq!(preview_bundle["ok"], true);
        assert!(preview_bundle["html"].as_str().unwrap().contains("#123456"));

        let saved_san = save_san_custom_preset_from(
            &paths,
            &json!({
                "name": "MySan",
                "baseId": "san-builtin:default",
                "customisation": { "primarycolor": "#654321" }
            }),
        );
        assert_eq!(saved_san["ok"], true);

        let loaded_san = load_san_preset_draft_from(&paths, "MySan");
        assert_eq!(loaded_san["ok"], true);
        assert_eq!(loaded_san["customisation"]["primarycolor"], "#654321");
    }

    #[test]
    fn test_san_archive_extraction_blocks_zip_slip_and_traversal_names() {
        assert_eq!(is_safe_san_archive_rel("images/icon.png").as_deref(), Some("images/icon.png"));
        assert!(is_safe_san_archive_rel("../evil.txt").is_none());
        assert!(is_safe_san_archive_rel("../../evil.txt").is_none());
        assert!(is_safe_san_archive_rel("a/../../evil.txt").is_none());
        assert!(is_safe_san_archive_rel("/absolute/evil.txt").is_none());
        assert!(is_safe_san_archive_rel("C:/Users/evil.txt").is_none());
        assert!(is_safe_san_archive_rel("C:\\Users\\evil.txt").is_none());
        assert!(is_safe_san_archive_rel("file.txt:ads").is_none());
        assert!(is_safe_san_archive_rel("CON.txt").is_none());
        assert!(is_safe_san_archive_rel("dir/name ").is_none());
        assert!(is_safe_san_archive_rel("dir/name.").is_none());
        assert!(is_safe_san_archive_rel("").is_none());

        let tmp = tempfile::tempdir().unwrap();
        let paths = test_paths(tmp.path());
        let archive_path = tmp.path().join("malicious.san");
        {
            let f = fs::File::create(&archive_path).unwrap();
            let mut w = ZipWriter::new(f);
            let opts = FileOptions::default();
            w.start_file("usertheme.json", opts).unwrap();
            w.write_all(br#"{"label":"Evil"}"#).unwrap();
            w.start_file("../escaped.txt", opts).unwrap();
            w.write_all(b"escaped").unwrap();
            w.start_file("C:/novium-zip-slip-test.txt", opts).unwrap();
            w.write_all(b"escaped-drive").unwrap();
            w.start_file("assets/ok.png", opts).unwrap();
            w.write_all(b"PNG").unwrap();
            w.finish().unwrap();
        }

        let cache = extract_san_archive_to_cache(&paths, "Evil", &archive_path).unwrap();
        assert!(cache.join("assets").join("ok.png").is_file());
        assert!(!paths.write_user_data_dir.join("san-cache").join("escaped.txt").exists());
        assert!(!paths.write_user_data_dir.join("escaped.txt").exists());
        assert!(!paths.write_user_data_dir.join("novium-zip-slip-test.txt").exists());
        assert!(!std::path::Path::new("C:/novium-zip-slip-test.txt").exists());
    }

    #[test]
    fn test_san_theme_preset_key_traversal_falls_back_to_default_html() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = test_paths(tmp.path());
        let (html, _dims) = load_san_preset_markup(&paths, "../../../secret");
        assert!(html.contains("outerwrapper"));
    }

    #[test]
    fn test_prepare_preset_bundle_rare_and_platinum_copy_and_flags() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = test_paths(tmp.path());

        let normal = prepare_preset_bundle_from(
            &paths,
            &json!({ "preset": "Clean", "sampleState": "normal", "preview": true }),
        );
        assert_eq!(normal["ok"], true);
        assert_eq!(normal["payload"]["isRare"], false);
        assert_eq!(normal["payload"]["displayName"], "Test Achievement Notification");
        assert_eq!(normal["payload"]["showRarityPercentage"], false);

        let rare = prepare_preset_bundle_from(
            &paths,
            &json!({ "preset": "Clean", "sampleState": "rare", "preview": true }),
        );
        assert_eq!(rare["ok"], true);
        assert_eq!(rare["payload"]["isRare"], true);
        assert_eq!(rare["payload"]["displayName"], "Rare Achievement Unlocked");
        assert_eq!(rare["payload"]["rarityPct"], 4.2);
        assert_eq!(rare["payload"]["rarityTier"], "silver");
        assert_eq!(rare["payload"]["showRarityPercentage"], true);
        assert_ne!(rare["payload"]["displayName"], normal["payload"]["displayName"]);

        assert_eq!(derive_rarity_tier(true, None, Some(0.8)), "gold");
        assert_eq!(derive_rarity_tier(true, None, Some(4.2)), "silver");
        assert_eq!(derive_rarity_tier(true, None, Some(8.5)), "bronze");
        assert_eq!(derive_rarity_tier(true, Some("GOLD"), Some(8.5)), "gold");
        assert_eq!(derive_rarity_tier(false, None, Some(0.5)), "");

        let platinum = prepare_preset_bundle_from(
            &paths,
            &json!({ "preset": "Clean", "sampleState": "platinum", "preview": true }),
        );
        assert_eq!(platinum["ok"], true);
        assert_eq!(platinum["payload"]["isPlatinum"], true);
        assert_eq!(platinum["payload"]["displayName"], "100% Completed");
    }
}
