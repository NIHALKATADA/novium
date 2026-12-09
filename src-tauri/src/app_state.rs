use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

use serde_json::{Map, Value};

use crate::paths::AppPaths;

pub struct AppState {
    #[allow(dead_code)]
    pub paths: AppPaths,
    pub allow_exit: AtomicBool,
    #[allow(dead_code)]
    pub prefs: Mutex<Value>,
    #[allow(dead_code)]
    pub ui_state: Mutex<Value>,
    #[allow(dead_code)]
    pub active_config: Mutex<Option<String>>,
    #[allow(dead_code)]
    pub dashboard_open: AtomicBool,
}

impl AppState {
    pub fn new(paths: AppPaths) -> Self {
        Self {
            paths,
            allow_exit: AtomicBool::new(false),
            prefs: Mutex::new(Value::Object(Map::new())),
            ui_state: Mutex::new(Value::Object(Map::new())),
            active_config: Mutex::new(None),
            dashboard_open: AtomicBool::new(false),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::resolve_app_paths;
    use std::path::PathBuf;
    use std::sync::atomic::Ordering;

    #[test]
    fn test_app_state_new_initializes_allow_exit_false() {
        let paths = resolve_app_paths(
            PathBuf::from(r"C:\app\resources"),
            PathBuf::from(r"C:\Users\Test\AppData\Roaming"),
            false,
        );
        let state = AppState::new(paths.clone());

        assert!(!state.allow_exit.load(Ordering::SeqCst));
        assert!(!state.dashboard_open.load(Ordering::SeqCst));
        assert!(state.active_config.lock().unwrap().is_none());
        assert_eq!(*state.prefs.lock().unwrap(), serde_json::json!({}));
        assert_eq!(*state.ui_state.lock().unwrap(), serde_json::json!({}));
        assert_eq!(state.paths.write_user_data_dir, paths.write_user_data_dir);
    }
}
