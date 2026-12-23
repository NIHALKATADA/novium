use std::collections::{HashMap, VecDeque};
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

use serde_json::{Map, Value};

use crate::commands::prefs::{load_or_init_prefs, load_or_init_ui_state};
use crate::paths::AppPaths;

#[derive(Debug, Clone)]
pub struct PendingNotification {
    pub kind: String,
    pub request: Value,
}

#[derive(Debug, Clone)]
pub struct ActiveNotification {
    pub label: String,
    pub building: bool,
    pub started_at: std::time::Instant,
}

pub struct AppState {
    pub paths: AppPaths,
    pub allow_exit: AtomicBool,
    pub prefs: Mutex<Value>,
    pub ui_state: Mutex<Value>,
    pub prefs_write_lock: Mutex<()>,
    pub ui_state_write_lock: Mutex<()>,
    pub active_config: Mutex<Option<String>>,
    pub dashboard_open: AtomicBool,
    pub notification_popup: Mutex<Option<Value>>,
    pub notification_payloads: Mutex<HashMap<String, Value>>,
    pub notification_queue: Mutex<VecDeque<PendingNotification>>,
    pub active_notification_label: Mutex<Option<ActiveNotification>>,
    pub exe_search_cancel: AtomicBool,
    pub generation_progress: Mutex<Option<Value>>,
    pub pending_restore_tokens: Mutex<HashMap<String, std::path::PathBuf>>,
    pub pending_save_import_tokens: Mutex<HashMap<String, std::path::PathBuf>>,
    pub ach_table_view_state: Mutex<Value>,
}

impl AppState {
    pub fn new(paths: AppPaths) -> Self {
        Self {
            paths,
            allow_exit: AtomicBool::new(false),
            prefs: Mutex::new(Value::Object(Map::new())),
            ui_state: Mutex::new(Value::Object(Map::new())),
            prefs_write_lock: Mutex::new(()),
            ui_state_write_lock: Mutex::new(()),
            active_config: Mutex::new(None),
            dashboard_open: AtomicBool::new(false),
            notification_popup: Mutex::new(None),
            notification_payloads: Mutex::new(HashMap::new()),
            notification_queue: Mutex::new(VecDeque::new()),
            active_notification_label: Mutex::new(None),
            exe_search_cancel: AtomicBool::new(false),
            generation_progress: Mutex::new(None),
            pending_restore_tokens: Mutex::new(HashMap::new()),
            pending_save_import_tokens: Mutex::new(HashMap::new()),
            ach_table_view_state: Mutex::new(Value::Null),
        }
    }

    pub fn hydrate_from_disk(&self) {
        let loaded_prefs = load_or_init_prefs(&self.paths);
        let loaded_ui_state = load_or_init_ui_state(&self.paths, &loaded_prefs);
        if let Ok(mut guard) = self.prefs.lock() {
            *guard = loaded_prefs;
        }
        if let Ok(mut guard) = self.ui_state.lock() {
            *guard = loaded_ui_state;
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
