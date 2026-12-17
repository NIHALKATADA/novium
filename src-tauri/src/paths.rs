use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub read_user_data_dir: PathBuf,
    pub write_user_data_dir: PathBuf,
    pub configs_dir: PathBuf,
    pub write_configs_dir: PathBuf,
    pub ach_cache_dir: PathBuf,
    pub write_ach_cache_dir: PathBuf,
    pub write_schema_dir: PathBuf,
    pub write_images_dir: PathBuf,
    pub epic_tokens_read_path: PathBuf,
    pub epic_tokens_write_path: PathBuf,
    pub preferences_read_path: PathBuf,
    pub preferences_write_path: PathBuf,
    pub ui_state_write_path: PathBuf,
    pub themes_user_dir: PathBuf,
    pub write_themes_dir: PathBuf,
    pub themes_default_dir: PathBuf,
    pub presets_default_dir: PathBuf,
    pub sounds_default_dir: PathBuf,
    pub collections_path: PathBuf,
    pub write_collections_path: PathBuf,
    pub logs_dir: PathBuf,
}

fn resolve_bundled_dir(
    resource_dir: &Path,
    packaged_candidates: &[&str],
    dev_rel: &str,
) -> PathBuf {
    for candidate in packaged_candidates {
        let p = resource_dir.join(candidate);
        if p.exists() {
            return p;
        }
    }

    let direct_dev = resource_dir.join(dev_rel);
    if direct_dev.exists() {
        return direct_dev;
    }

    for ancestor in resource_dir.ancestors().take(5) {
        let candidate = ancestor.join(dev_rel);
        if candidate.exists() {
            return candidate;
        }
    }

    let cwd_rel = Path::new(dev_rel);
    if cwd_rel.exists() {
        return cwd_rel.to_path_buf();
    }

    direct_dev
}

pub fn resolve_app_paths(
    resource_dir: PathBuf,
    roaming_dir: PathBuf,
    live_appdata: bool,
) -> AppPaths {
    let read_user_data_dir = roaming_dir.join("Achievements");
    let write_user_data_dir = if live_appdata {
        read_user_data_dir.clone()
    } else {
        roaming_dir.join("Achievements-Tauri")
    };

    let configs_dir = read_user_data_dir.join("configs");
    let write_configs_dir = write_user_data_dir.join("configs");
    let ach_cache_dir = read_user_data_dir.join("ach_cache");
    let write_ach_cache_dir = write_user_data_dir.join("ach_cache");
    let write_schema_dir = write_user_data_dir.join("schema");
    let write_images_dir = write_user_data_dir.join("images");
    let epic_tokens_read_path = read_user_data_dir.join("epic_tokens.enc");
    let epic_tokens_write_path = write_user_data_dir.join("epic_tokens.enc");
    let preferences_read_path = read_user_data_dir.join("preferences.json");
    let preferences_write_path = write_user_data_dir.join("preferences.json");
    let ui_state_write_path = write_user_data_dir.join("dashboard-ui-state.json");
    let themes_user_dir = read_user_data_dir.join("Themes");
    let write_themes_dir = write_user_data_dir.join("Themes");
    let collections_path = read_user_data_dir.join("collections.json");
    let write_collections_path = write_user_data_dir.join("collections.json");
    let logs_dir = write_user_data_dir.join("logs");

    let themes_default_dir = resolve_bundled_dir(
        &resource_dir,
        &["assets/themes", "ui/assets/themes"],
        "ui/assets/themes",
    );
    let presets_default_dir =
        resolve_bundled_dir(&resource_dir, &["presets", "ui/presets"], "ui/presets");
    let sounds_default_dir =
        resolve_bundled_dir(&resource_dir, &["sounds", "ui/sounds"], "ui/sounds");

    AppPaths {
        read_user_data_dir,
        write_user_data_dir,
        configs_dir,
        write_configs_dir,
        ach_cache_dir,
        write_ach_cache_dir,
        write_schema_dir,
        write_images_dir,
        epic_tokens_read_path,
        epic_tokens_write_path,
        preferences_read_path,
        preferences_write_path,
        ui_state_write_path,
        themes_user_dir,
        write_themes_dir,
        themes_default_dir,
        presets_default_dir,
        sounds_default_dir,
        collections_path,
        write_collections_path,
        logs_dir,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn test_isolated_write_dir_by_default() {
        let resource_dir = PathBuf::from(r"C:\app\resources");
        let roaming_dir = PathBuf::from(r"C:\Users\Test\AppData\Roaming");

        let paths = resolve_app_paths(resource_dir, roaming_dir, false);

        assert!(
            paths.write_user_data_dir.ends_with("Achievements-Tauri"),
            "expected write_user_data_dir to end with Achievements-Tauri, got {:?}",
            paths.write_user_data_dir
        );
        assert!(
            paths.read_user_data_dir.ends_with("Achievements"),
            "expected read_user_data_dir to end with Achievements, got {:?}",
            paths.read_user_data_dir
        );
        assert!(paths.preferences_write_path.starts_with(&paths.write_user_data_dir));
        assert!(paths.ui_state_write_path.starts_with(&paths.write_user_data_dir));
        assert!(paths.configs_dir.starts_with(&paths.read_user_data_dir));
        assert!(paths.ach_cache_dir.starts_with(&paths.read_user_data_dir));
        assert!(paths.themes_user_dir.starts_with(&paths.read_user_data_dir));
        assert!(paths.collections_path.starts_with(&paths.read_user_data_dir));
    }

    #[test]
    fn test_live_appdata_flag_shares_dir() {
        let resource_dir = PathBuf::from(r"C:\app\resources");
        let roaming_dir = PathBuf::from(r"C:\Users\Test\AppData\Roaming");

        let paths = resolve_app_paths(resource_dir, roaming_dir, true);

        assert_eq!(paths.write_user_data_dir, paths.read_user_data_dir);
        assert_eq!(paths.preferences_write_path, paths.preferences_read_path);
    }

    #[test]
    fn test_dev_resource_fallback_resolves_ui_dirs() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path().to_path_buf();
        std::fs::create_dir_all(root.join("ui/assets/themes")).unwrap();
        std::fs::create_dir_all(root.join("ui/presets")).unwrap();
        std::fs::create_dir_all(root.join("ui/sounds")).unwrap();
        let fake_target = root.join("src-tauri/target/debug");
        std::fs::create_dir_all(&fake_target).unwrap();

        let paths = resolve_app_paths(fake_target, root.join("roaming"), false);
        assert_eq!(paths.themes_default_dir, root.join("ui/assets/themes"));
        assert_eq!(paths.presets_default_dir, root.join("ui/presets"));
        assert_eq!(paths.sounds_default_dir, root.join("ui/sounds"));
    }
}
