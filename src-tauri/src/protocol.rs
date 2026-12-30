use std::path::{Component, Path, PathBuf, Prefix};

use percent_encoding::percent_decode_str;
use sha1::{Digest, Sha1};
use tauri::http::header::{CACHE_CONTROL, CONTENT_LENGTH, CONTENT_TYPE};
use tauri::http::{Method, Request, Response, StatusCode};
use url::Url;

const MEDIA_CACHE_CONTROL: &str = "private, max-age=3600";

const RESIZABLE_IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp"];

const ALLOWED_MEDIA_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "avif", "ico", "ttf", "otf", "woff", "woff2",
    "mp3", "wav", "ogg", "mp4", "mkv", "webm", "mov",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DecodeError {
    InvalidUri,
    Forbidden,
}

fn has_parent_traversal_segment(path_str: &str) -> bool {
    path_str.split(['/', '\\']).any(|seg| seg == "..")
}

fn has_unc_or_device_prefix_str(path_str: &str) -> bool {
    path_str.starts_with("//")
        || path_str.starts_with("\\\\")
        || path_str.starts_with("/\\")
        || path_str.starts_with("\\/")
}

fn has_disallowed_path_components(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    if raw.starts_with("//") || raw.starts_with("\\\\") {
        return true;
    }

    path.components().any(|component| match component {
        Component::ParentDir => true,
        Component::Prefix(prefix) => !matches!(prefix.kind(), Prefix::Disk(_)),
        _ => false,
    })
}

fn extract_raw_path_slice(uri_str: &str) -> Option<&str> {
    let after_scheme = uri_str.split_once("://")?.1;
    let path_start = after_scheme.find(['/', '\\'])?;
    let from_sep = &after_scheme[path_start..];
    let end = from_sep.find(['?', '#']).unwrap_or(from_sep.len());
    Some(&from_sep[..end])
}

fn strip_leading_slash_for_windows_drive(decoded: &str) -> &str {
    if let Some(rest) = decoded.strip_prefix('/') {
        let bytes = rest.as_bytes();
        if bytes.len() >= 3
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && (bytes[2] == b'/' || bytes[2] == b'\\')
        {
            return rest;
        }
    }
    decoded
}

fn decode_media_path_checked(uri_str: &str) -> Result<PathBuf, DecodeError> {
    if let Some(raw_slice) = extract_raw_path_slice(uri_str) {
        let raw_decoded = percent_decode_str(raw_slice)
            .decode_utf8()
            .map_err(|_| DecodeError::InvalidUri)?;
        if raw_decoded.contains('\0') {
            return Err(DecodeError::InvalidUri);
        }
        let without_ctrl: String = raw_decoded
            .chars()
            .filter(|c| !matches!(c, '\t' | '\r' | '\n'))
            .collect();
        if has_parent_traversal_segment(&raw_decoded)
            || has_parent_traversal_segment(&without_ctrl)
        {
            return Err(DecodeError::Forbidden);
        }
        if has_unc_or_device_prefix_str(&raw_decoded)
            || has_unc_or_device_prefix_str(&without_ctrl)
        {
            return Err(DecodeError::Forbidden);
        }
    }

    if uri_str
        .bytes()
        .any(|b| matches!(b, b'\t' | b'\r' | b'\n' | b'\0'))
    {
        return Err(DecodeError::InvalidUri);
    }

    let url = Url::parse(uri_str).map_err(|_| DecodeError::InvalidUri)?;
    match url.scheme() {
        "http" => {
            if url.host_str() != Some("achmedia.localhost") {
                return Err(DecodeError::InvalidUri);
            }
        }
        "achmedia" => match url.host_str() {
            None | Some("") | Some("localhost") => {}
            Some(_) => return Err(DecodeError::InvalidUri),
        },
        _ => return Err(DecodeError::InvalidUri),
    }

    let decoded = percent_decode_str(url.path())
        .decode_utf8()
        .map_err(|_| DecodeError::InvalidUri)?;
    if decoded.contains('\0') {
        return Err(DecodeError::InvalidUri);
    }
    if has_parent_traversal_segment(&decoded) {
        return Err(DecodeError::Forbidden);
    }
    if has_unc_or_device_prefix_str(&decoded) {
        return Err(DecodeError::Forbidden);
    }

    let trimmed = strip_leading_slash_for_windows_drive(&decoded);
    if trimmed.is_empty() || trimmed == "/" {
        return Err(DecodeError::InvalidUri);
    }
    if has_unc_or_device_prefix_str(trimmed) {
        return Err(DecodeError::Forbidden);
    }

    #[cfg(windows)]
    let path = PathBuf::from(trimmed.replace('/', "\\"));
    #[cfg(not(windows))]
    let path = PathBuf::from(trimmed);

    if has_disallowed_path_components(&path) {
        return Err(DecodeError::Forbidden);
    }

    Ok(path)
}

pub fn decode_media_path(uri_str: &str) -> Option<PathBuf> {
    decode_media_path_checked(uri_str).ok()
}

pub fn is_allowed_media_extension(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let lower = ext.to_ascii_lowercase();
    ALLOWED_MEDIA_EXTENSIONS.contains(&lower.as_str())
}

pub fn mime_for_path(path: &Path) -> &'static str {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return "application/octet-stream";
    };
    match ext.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "mp4" => "video/mp4",
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        _ => "application/octet-stream",
    }
}

fn error_response(status: StatusCode, message: &'static str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(CACHE_CONTROL, "no-store")
        .body(message.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn snap_thumb_width(raw_w: u32) -> Option<u32> {
    if raw_w == 0 || raw_w > 1280 {
        None
    } else if raw_w <= 256 {
        Some(256)
    } else if raw_w <= 320 {
        Some(300)
    } else if raw_w <= 400 {
        Some(400)
    } else if raw_w <= 480 {
        Some(480)
    } else if raw_w <= 640 {
        Some(640)
    } else if raw_w <= 960 {
        Some(960)
    } else {
        Some(1280)
    }
}

fn parse_requested_thumb_width(uri_str: &str) -> Option<u32> {
    let url = Url::parse(uri_str).ok()?;
    for (k, v) in url.query_pairs() {
        if k == "w" {
            if let Ok(parsed) = v.trim().parse::<u32>() {
                return snap_thumb_width(parsed);
            }
            return None;
        }
    }
    None
}

fn is_resizable_image_extension(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let lower = ext.to_ascii_lowercase();
    RESIZABLE_IMAGE_EXTENSIONS.contains(&lower.as_str())
}

fn compute_thumb_cache_stem(canonical: &Path, mtime_secs: u64, file_len: u64, target_w: u32) -> String {
    let mut hasher = Sha1::new();
    hasher.update(canonical.to_string_lossy().as_bytes());
    hasher.update(b"|");
    hasher.update(mtime_secs.to_string().as_bytes());
    hasher.update(b"|");
    hasher.update(file_len.to_string().as_bytes());
    hasher.update(b"|");
    hasher.update(target_w.to_string().as_bytes());
    let digest = hasher.finalize();
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn build_resized_media_bytes(
    canonical: &Path,
    thumbs_dir: &Path,
    target_w: u32,
) -> Option<(Vec<u8>, &'static str)> {
    let meta = std::fs::metadata(canonical).ok()?;
    if !meta.is_file() {
        return None;
    }
    let mtime_secs = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let stem = compute_thumb_cache_stem(canonical, mtime_secs, meta.len(), target_w);
    let jpg_path = thumbs_dir.join(format!("{stem}.jpg"));
    if let Ok(cached) = std::fs::read(&jpg_path) {
        if !cached.is_empty() {
            return Some((cached, "image/jpeg"));
        }
    }
    let png_path = thumbs_dir.join(format!("{stem}.png"));
    if let Ok(cached) = std::fs::read(&png_path) {
        if !cached.is_empty() {
            return Some((cached, "image/png"));
        }
    }

    let img = image::open(canonical).ok()?;
    if img.width() <= target_w {
        return None;
    }
    let resized = img.resize(target_w, u32::MAX, image::imageops::FilterType::Triangle);
    let has_alpha = resized.color().has_alpha();
    let (ext, mime) = if has_alpha {
        ("png", "image/png")
    } else {
        ("jpg", "image/jpeg")
    };
    let mut encoded: Vec<u8> = Vec::new();
    if has_alpha {
        resized
            .write_to(&mut std::io::Cursor::new(&mut encoded), image::ImageFormat::Png)
            .ok()?;
    } else {
        let rgb = resized.to_rgb8();
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut encoded, 85);
        encoder.encode_image(&rgb).ok()?;
    }
    if encoded.is_empty() {
        return None;
    }

    if std::fs::create_dir_all(thumbs_dir).is_ok() {
        let final_path = thumbs_dir.join(format!("{stem}.{ext}"));
        let tmp_path = thumbs_dir.join(format!("{stem}.{ext}.{}.tmp", std::process::id()));
        if std::fs::write(&tmp_path, &encoded).is_ok() {
            if std::fs::rename(&tmp_path, &final_path).is_err() {
                let _ = std::fs::remove_file(&tmp_path);
            }
        }
    }

    Some((encoded, mime))
}

fn build_media_response_inner(
    path: &Path,
    head_only: bool,
    thumb_width: Option<u32>,
    thumbs_dir: Option<&Path>,
) -> Response<Vec<u8>> {
    if has_disallowed_path_components(path) || !is_allowed_media_extension(path) {
        return error_response(StatusCode::FORBIDDEN, "Forbidden");
    }

    let canonical = match std::fs::canonicalize(path) {
        Ok(p) => p,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return error_response(StatusCode::NOT_FOUND, "Not Found");
        }
        Err(err) if err.kind() == std::io::ErrorKind::PermissionDenied => {
            return error_response(StatusCode::FORBIDDEN, "Forbidden");
        }
        Err(_) => {
            return error_response(StatusCode::NOT_FOUND, "Not Found");
        }
    };

    if !canonical.is_file() {
        return error_response(StatusCode::NOT_FOUND, "Not Found");
    }

    if !is_allowed_media_extension(&canonical) {
        return error_response(StatusCode::FORBIDDEN, "Forbidden");
    }

    if head_only {
        let meta = match std::fs::metadata(&canonical) {
            Ok(m) => m,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                return error_response(StatusCode::NOT_FOUND, "Not Found");
            }
            Err(err) if err.kind() == std::io::ErrorKind::PermissionDenied => {
                return error_response(StatusCode::FORBIDDEN, "Forbidden");
            }
            Err(_) => {
                return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Failed to stat media");
            }
        };
        return Response::builder()
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, mime_for_path(&canonical))
            .header(CONTENT_LENGTH, meta.len().to_string())
            .header(CACHE_CONTROL, MEDIA_CACHE_CONTROL)
            .body(Vec::new())
            .unwrap_or_else(|_| {
                error_response(StatusCode::INTERNAL_SERVER_ERROR, "Failed to build response")
            });
    }

    if let (Some(target_w), Some(cache_dir)) = (thumb_width, thumbs_dir) {
        if is_resizable_image_extension(&canonical) {
            if let Some((resized_bytes, mime)) =
                build_resized_media_bytes(&canonical, cache_dir, target_w)
            {
                let len_str = resized_bytes.len().to_string();
                return Response::builder()
                    .status(StatusCode::OK)
                    .header(CONTENT_TYPE, mime)
                    .header(CONTENT_LENGTH, len_str)
                    .header(CACHE_CONTROL, MEDIA_CACHE_CONTROL)
                    .body(resized_bytes)
                    .unwrap_or_else(|_| {
                        error_response(StatusCode::INTERNAL_SERVER_ERROR, "Failed to build response")
                    });
            }
        }
    }

    let bytes = match std::fs::read(&canonical) {
        Ok(data) => data,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return error_response(StatusCode::NOT_FOUND, "Not Found");
        }
        Err(err) if err.kind() == std::io::ErrorKind::PermissionDenied => {
            return error_response(StatusCode::FORBIDDEN, "Forbidden");
        }
        Err(_) => {
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Failed to read media");
        }
    };

    let len_str = bytes.len().to_string();
    Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, mime_for_path(&canonical))
        .header(CONTENT_LENGTH, len_str)
        .header(CACHE_CONTROL, MEDIA_CACHE_CONTROL)
        .body(bytes)
        .unwrap_or_else(|_| {
            error_response(StatusCode::INTERNAL_SERVER_ERROR, "Failed to build response")
        })
}

pub fn build_media_response(path: &Path) -> Response<Vec<u8>> {
    build_media_response_inner(path, false, None, None)
}

fn handle_achmedia_uri_inner(
    uri_str: &str,
    head_only: bool,
    thumbs_dir: Option<&Path>,
) -> Response<Vec<u8>> {
    let path = match decode_media_path_checked(uri_str) {
        Ok(p) => p,
        Err(DecodeError::InvalidUri) => {
            return error_response(StatusCode::BAD_REQUEST, "Bad Request");
        }
        Err(DecodeError::Forbidden) => {
            return error_response(StatusCode::FORBIDDEN, "Forbidden");
        }
    };

    if !is_allowed_media_extension(&path) {
        return error_response(StatusCode::FORBIDDEN, "Forbidden");
    }

    let thumb_width = if head_only {
        None
    } else {
        parse_requested_thumb_width(uri_str)
    };
    build_media_response_inner(&path, head_only, thumb_width, thumbs_dir)
}

pub fn handle_achmedia_uri(uri_str: &str) -> Response<Vec<u8>> {
    handle_achmedia_uri_inner(uri_str, false, None)
}

pub fn handle_achmedia_request_with_cache(
    request: &Request<Vec<u8>>,
    thumbs_dir: Option<&Path>,
) -> Response<Vec<u8>> {
    let uri = request.uri().to_string();
    match *request.method() {
        Method::GET => handle_achmedia_uri_inner(&uri, false, thumbs_dir),
        Method::HEAD => handle_achmedia_uri_inner(&uri, true, None),
        _ => error_response(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed"),
    }
}

pub fn handle_achmedia_request(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    handle_achmedia_request_with_cache(request, None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    #[test]
    fn test_allows_png_webp_mp3_and_blocks_exe_json() {
        for ext in [
            "png", "PNG", "jpg", "jpeg", "webp", "gif", "svg", "mp3", "wav", "ogg",
        ] {
            let p = PathBuf::from(format!("C:\\Games\\hero.{ext}"));
            assert!(
                is_allowed_media_extension(&p),
                "expected extension .{ext} to be allowed"
            );
        }

        for ext in ["exe", "json", "js", "dll", "bat", "html", "txt"] {
            let p = PathBuf::from(format!("C:\\Games\\payload.{ext}"));
            assert!(
                !is_allowed_media_extension(&p),
                "expected extension .{ext} to be blocked"
            );
        }

        assert!(!is_allowed_media_extension(Path::new("C:\\Games\\noext")));
    }

    #[test]
    fn test_decode_media_path_accepts_http_localhost_and_custom_scheme_and_blocks_traversal() {
        let from_http =
            decode_media_path("http://achmedia.localhost/C%3A%2FGames%2FMy%20Game%2Fhero.jpg");
        #[cfg(windows)]
        assert_eq!(
            from_http,
            Some(PathBuf::from(r"C:\Games\My Game\hero.jpg"))
        );
        #[cfg(not(windows))]
        assert_eq!(
            from_http,
            Some(PathBuf::from("C:/Games/My Game/hero.jpg"))
        );

        let from_scheme = decode_media_path("achmedia://localhost/C%3A%2FGames%2Fhero.jpg");
        #[cfg(windows)]
        assert_eq!(from_scheme, Some(PathBuf::from(r"C:\Games\hero.jpg")));
        #[cfg(not(windows))]
        assert_eq!(from_scheme, Some(PathBuf::from("C:/Games/hero.jpg")));

        #[cfg(not(windows))]
        assert_eq!(
            decode_media_path("http://achmedia.localhost/Users/test/hero.jpg"),
            Some(PathBuf::from("/Users/test/hero.jpg"))
        );

        assert_eq!(
            decode_media_path("achmedia://localhost/C%3A%2F..%2FWindows%2Fwin.ini"),
            None
        );
        assert_eq!(
            decode_media_path("http://achmedia.localhost/C%3A%2Ffoo%2F..%2Fbar.png"),
            None
        );
        assert_eq!(
            decode_media_path("http://achmedia.localhost/C:/foo/../bar.png"),
            None
        );
        assert_eq!(
            decode_media_path("http://achmedia.localhost/C%3A%5Cfoo%5C..%5Cbar.png"),
            None
        );
        assert_eq!(
            decode_media_path(r"http://achmedia.localhost\foo\..\bar.png"),
            None
        );
        assert_eq!(
            decode_media_path(r"http://achmedia.localhost\foo\%2e%2e\bar.png"),
            None
        );
        assert_eq!(
            decode_media_path("http://achmedia.localhost/C:/foo/.\t./bar.png"),
            None
        );
        assert_eq!(decode_media_path("https://example.com/hero.png"), None);
        assert_eq!(decode_media_path("http://achmedia.localhost/"), None);
    }

    #[test]
    fn test_rejects_traversal_and_disallowed_extension_with_403() {
        let exe_resp = handle_achmedia_uri("http://achmedia.localhost/C%3A%2FGames%2Fgame.exe");
        assert_eq!(exe_resp.status().as_u16(), 403);

        let json_resp =
            handle_achmedia_uri("achmedia://localhost/C%3A%2FGames%2Fachievements.json");
        assert_eq!(json_resp.status().as_u16(), 403);

        let trav_scheme =
            handle_achmedia_uri("achmedia://localhost/C%3A%2F..%2FWindows%2Fwin.ini");
        assert_eq!(trav_scheme.status().as_u16(), 403);

        let trav_http = handle_achmedia_uri("http://achmedia.localhost/C%3A%2Ffoo%2F..%2Fbar.png");
        assert_eq!(trav_http.status().as_u16(), 403);

        let trav_raw = handle_achmedia_uri("http://achmedia.localhost/C:/foo/../bar.png");
        assert_eq!(trav_raw.status().as_u16(), 403);

        let trav_backslash_after_host =
            handle_achmedia_uri(r"http://achmedia.localhost\foo\..\bar.png");
        assert_eq!(trav_backslash_after_host.status().as_u16(), 403);

        let trav_encoded_backslash_after_host =
            handle_achmedia_uri(r"http://achmedia.localhost\foo\%2e%2e\bar.png");
        assert_eq!(trav_encoded_backslash_after_host.status().as_u16(), 403);

        let trav_tab_obfuscated =
            handle_achmedia_uri("http://achmedia.localhost/C:/foo/.\t./bar.png");
        assert_eq!(trav_tab_obfuscated.status().as_u16(), 403);

        let invalid_resp = handle_achmedia_uri("not a valid uri");
        assert_eq!(invalid_resp.status().as_u16(), 400);

        let missing_dir = tempfile::tempdir().expect("tempdir");
        let missing_file = missing_dir.path().join("does_not_exist.png");
        let missing_raw = missing_file.to_string_lossy().replace('\\', "/");
        let missing_clean = missing_raw.strip_prefix('/').unwrap_or(&missing_raw);
        let encoded = percent_encoding::utf8_percent_encode(
            missing_clean,
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string();
        let missing_resp = handle_achmedia_uri(&format!("http://achmedia.localhost/{encoded}"));
        assert_eq!(missing_resp.status().as_u16(), 404);
    }

    #[test]
    fn test_rejects_unc_and_windows_device_paths_before_canonicalize() {
        for uri in [
            "http://achmedia.localhost//server/share/hero.png",
            "http://achmedia.localhost//192.168.1.50/share/hero.png",
            "achmedia://localhost//server/share/img.png",
            r"http://achmedia.localhost\\server\share\hero.png",
            r"http://achmedia.localhost/\\server\share\hero.png",
            "http://achmedia.localhost//?/C:/hero.png",
            "http://achmedia.localhost//./CON.png",
        ] {
            assert_eq!(
                decode_media_path(uri),
                None,
                "expected decode_media_path to reject {uri}"
            );
            assert_eq!(
                handle_achmedia_uri(uri).status().as_u16(),
                403,
                "expected HTTP 403 for {uri}"
            );
        }

        for raw_path in [
            "//server/share/hero.png",
            r"\\server\share\hero.png",
            r"\\?\C:\hero.png",
            r"\\.\CON.png",
            "//?/C:/hero.png",
        ] {
            let resp = build_media_response(Path::new(raw_path));
            assert_eq!(
                resp.status().as_u16(),
                403,
                "expected build_media_response 403 for {raw_path}"
            );
        }
    }

    #[test]
    fn test_serves_valid_temp_image() {
        let dir = tempfile::tempdir().expect("tempdir");
        let img_path = dir.path().join("badge icon.png");
        let png_bytes: Vec<u8> = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00];
        std::fs::write(&img_path, &png_bytes).expect("write temp png");

        let direct = build_media_response(&img_path);
        assert_eq!(direct.status().as_u16(), 200);
        assert_eq!(
            direct.headers().get("content-type").and_then(|v| v.to_str().ok()),
            Some("image/png")
        );
        assert_eq!(
            direct
                .headers()
                .get("cache-control")
                .and_then(|v| v.to_str().ok()),
            Some("private, max-age=3600")
        );
        assert_eq!(direct.body(), &png_bytes);

        let normalized = img_path.to_string_lossy().replace('\\', "/");
        let clean = normalized.strip_prefix('/').unwrap_or(&normalized);
        let encoded: String = clean
            .split('/')
            .map(|seg| {
                percent_encoding::utf8_percent_encode(seg, percent_encoding::NON_ALPHANUMERIC)
                    .to_string()
            })
            .collect::<Vec<_>>()
            .join("%2F");
        let uri = format!("http://achmedia.localhost/{encoded}");
        let via_uri = handle_achmedia_uri(&uri);
        assert_eq!(via_uri.status().as_u16(), 200);
        assert_eq!(
            via_uri
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok()),
            Some("image/png")
        );
        assert_eq!(
            via_uri
                .headers()
                .get("cache-control")
                .and_then(|v| v.to_str().ok()),
            Some("private, max-age=3600")
        );
        assert_eq!(via_uri.body(), &png_bytes);
    }

    #[test]
    fn test_mime_for_path_and_read_only_methods() {
        assert_eq!(mime_for_path(Path::new("a.png")), "image/png");
        assert_eq!(mime_for_path(Path::new("a.JPG")), "image/jpeg");
        assert_eq!(mime_for_path(Path::new("a.jpeg")), "image/jpeg");
        assert_eq!(mime_for_path(Path::new("a.webp")), "image/webp");
        assert_eq!(mime_for_path(Path::new("a.gif")), "image/gif");
        assert_eq!(mime_for_path(Path::new("a.svg")), "image/svg+xml");
        assert_eq!(mime_for_path(Path::new("a.mp3")), "audio/mpeg");
        assert_eq!(mime_for_path(Path::new("a.wav")), "audio/wav");
        assert_eq!(mime_for_path(Path::new("a.ogg")), "audio/ogg");

        let post_req = Request::builder()
            .method(Method::POST)
            .uri("http://achmedia.localhost/C%3A%2FGames%2Fhero.png")
            .body(Vec::new())
            .expect("request");
        let post_resp = handle_achmedia_request(&post_req);
        assert_eq!(post_resp.status().as_u16(), 405);
    }

    #[test]
    fn test_head_returns_empty_body_and_content_headers() {
        let dir = tempfile::tempdir().expect("tempdir");
        let img_path = dir.path().join("head_test.png");
        let payload = vec![1u8, 2, 3, 4, 5, 6, 7, 8];
        std::fs::write(&img_path, &payload).expect("write temp file");
        let normalized = img_path.to_string_lossy().replace('\\', "/");
        let clean = normalized.strip_prefix('/').unwrap_or(&normalized);
        let encoded: String = clean
            .split('/')
            .map(|seg| {
                percent_encoding::utf8_percent_encode(seg, percent_encoding::NON_ALPHANUMERIC)
                    .to_string()
            })
            .collect::<Vec<_>>()
            .join("%2F");
        let req = Request::builder()
            .method(Method::HEAD)
            .uri(format!("http://achmedia.localhost/{encoded}"))
            .body(Vec::new())
            .expect("request");
        let resp = handle_achmedia_request(&req);
        assert_eq!(resp.status().as_u16(), 200);
        assert!(resp.body().is_empty());
        assert_eq!(
            resp.headers().get("content-type").and_then(|v| v.to_str().ok()),
            Some("image/png")
        );
        assert_eq!(
            resp.headers().get("content-length").and_then(|v| v.to_str().ok()),
            Some("8")
        );
    }

    #[test]
    fn test_thumb_downscale_caches_and_preserves_traversal_guard() {
        let dir = tempfile::tempdir().expect("tempdir");
        let thumbs_dir = dir.path().join("thumbs");
        let src_path = dir.path().join("tall_cover.png");
        let img = image::RgbImage::from_fn(1200, 1600, |x, y| {
            image::Rgb([(x % 256) as u8, (y % 256) as u8, 128])
        });
        img.save(&src_path).expect("save 1200x1600 png");

        let normalized = src_path.to_string_lossy().replace('\\', "/");
        let clean = normalized.strip_prefix('/').unwrap_or(&normalized);
        let encoded: String = clean
            .split('/')
            .map(|seg| {
                percent_encoding::utf8_percent_encode(seg, percent_encoding::NON_ALPHANUMERIC)
                    .to_string()
            })
            .collect::<Vec<_>>()
            .join("%2F");
        let req = Request::builder()
            .method(Method::GET)
            .uri(format!("http://achmedia.localhost/{encoded}?w=400"))
            .body(Vec::new())
            .expect("request");

        let first = handle_achmedia_request_with_cache(&req, Some(&thumbs_dir));
        assert_eq!(first.status().as_u16(), 200);
        assert_eq!(
            first.headers().get("content-type").and_then(|v| v.to_str().ok()),
            Some("image/jpeg")
        );
        let decoded = image::load_from_memory(first.body()).expect("decode thumb");
        assert_eq!(decoded.width(), 400);

        let cached_files: Vec<_> = std::fs::read_dir(&thumbs_dir)
            .expect("read thumbs dir")
            .filter_map(|e| e.ok())
            .collect();
        assert_eq!(cached_files.len(), 1);

        let second = handle_achmedia_request_with_cache(&req, Some(&thumbs_dir));
        assert_eq!(second.status().as_u16(), 200);
        assert_eq!(second.body(), first.body());

        let trav_req = Request::builder()
            .method(Method::GET)
            .uri("http://achmedia.localhost/C%3A%2Ffoo%2F..%2Fbar.png?w=400")
            .body(Vec::new())
            .expect("trav request");
        let trav_resp = handle_achmedia_request_with_cache(&trav_req, Some(&thumbs_dir));
        assert_eq!(trav_resp.status().as_u16(), 403);
    }
}
