use std::path::{Component, Path, PathBuf, Prefix};

use percent_encoding::percent_decode_str;
use tauri::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use tauri::http::{Method, Request, Response, StatusCode};
use url::Url;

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

pub fn build_media_response(path: &Path) -> Response<Vec<u8>> {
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

    Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, mime_for_path(&canonical))
        .header(CACHE_CONTROL, "private, max-age=60")
        .body(bytes)
        .unwrap_or_else(|_| {
            error_response(StatusCode::INTERNAL_SERVER_ERROR, "Failed to build response")
        })
}

pub fn handle_achmedia_uri(uri_str: &str) -> Response<Vec<u8>> {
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

    build_media_response(&path)
}

pub fn handle_achmedia_request(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    match *request.method() {
        Method::GET => handle_achmedia_uri(&request.uri().to_string()),
        Method::HEAD => {
            let response = handle_achmedia_uri(&request.uri().to_string());
            let (parts, _body) = response.into_parts();
            Response::from_parts(parts, Vec::new())
        }
        _ => error_response(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed"),
    }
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
        assert_eq!(
            from_http,
            Some(PathBuf::from(r"C:\Games\My Game\hero.jpg"))
        );

        let from_scheme = decode_media_path("achmedia://localhost/C%3A%2FGames%2Fhero.jpg");
        assert_eq!(from_scheme, Some(PathBuf::from(r"C:\Games\hero.jpg")));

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
        let encoded = percent_encoding::utf8_percent_encode(
            &missing_file.to_string_lossy().replace('\\', "/"),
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
            Some("private, max-age=60")
        );
        assert_eq!(direct.body(), &png_bytes);

        let normalized = img_path.to_string_lossy().replace('\\', "/");
        let encoded: String = normalized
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
            Some("private, max-age=60")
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
}
