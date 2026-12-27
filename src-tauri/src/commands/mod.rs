use std::fs;
use std::io::{BufWriter, Write};
use std::path::Path;

use serde_json::{Map, Value};

pub mod accounts;
pub mod achievement_enabler;
pub mod achievements;
pub mod artwork;
pub mod collections;
pub mod configs;
pub mod controller;
pub mod dashboard;
pub mod dialogs;
pub mod epic;
pub mod folders;
pub mod launch_store;
pub mod media;
pub mod media_capture;
pub mod mobile_sync;
pub mod notifications;
pub mod overlay;
pub mod playtime;
pub mod prefs;
pub mod presets;
pub mod save_backups;
pub mod save_parsers;
pub mod system_data;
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

#[cfg(target_os = "windows")]
pub mod win32_reg {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    #[derive(Clone, Copy)]
    pub enum RegRoot {
        CurrentUser,
        LocalMachine,
    }

    impl RegRoot {
        fn hkey(self) -> isize {
            match self {
                Self::CurrentUser => 0x8000_0001u32 as i32 as isize,
                Self::LocalMachine => 0x8000_0002u32 as i32 as isize,
            }
        }
    }

    const KEY_READ: u32 = 0x20019;
    const KEY_SET_VALUE: u32 = 0x0002;
    const REG_SZ: u32 = 1;

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegOpenKeyExW(
            hkey: isize,
            subkey: *const u16,
            options: u32,
            sam_desired: u32,
            result: *mut isize,
        ) -> i32;
        fn RegCreateKeyExW(
            hkey: isize,
            subkey: *const u16,
            reserved: u32,
            class_ptr: *const u16,
            options: u32,
            sam_desired: u32,
            sec_attrs: *const core::ffi::c_void,
            result: *mut isize,
            disposition: *mut u32,
        ) -> i32;
        fn RegQueryValueExW(
            hkey: isize,
            value_name: *const u16,
            reserved: *mut u32,
            reg_type: *mut u32,
            data: *mut u8,
            data_bytes: *mut u32,
        ) -> i32;
        fn RegSetValueExW(
            hkey: isize,
            value_name: *const u16,
            reserved: u32,
            reg_type: u32,
            data: *const u8,
            data_bytes: u32,
        ) -> i32;
        fn RegDeleteValueW(hkey: isize, value_name: *const u16) -> i32;
        fn RegCloseKey(hkey: isize) -> i32;
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Read a REG_SZ (or REG_EXPAND_SZ) registry string directly via advapi32 without spawning reg.exe.
    pub fn read_reg_sz(root: RegRoot, subkey: &str, value_name: &str) -> Option<String> {
        let sub_w = to_wide(subkey);
        let val_w = to_wide(value_name);
        let mut hkey: isize = 0;
        let open_rc = unsafe { RegOpenKeyExW(root.hkey(), sub_w.as_ptr(), 0, KEY_READ, &mut hkey) };
        if open_rc != 0 || hkey == 0 {
            return None;
        }
        let mut reg_type = 0u32;
        let mut byte_len = 0u32;
        let rc1 = unsafe {
            RegQueryValueExW(
                hkey,
                val_w.as_ptr(),
                core::ptr::null_mut(),
                &mut reg_type,
                core::ptr::null_mut(),
                &mut byte_len,
            )
        };
        if rc1 != 0 || byte_len == 0 || (reg_type != REG_SZ && reg_type != 2) {
            unsafe { RegCloseKey(hkey) };
            return None;
        }
        let mut buf = vec![0u8; byte_len as usize];
        let rc2 = unsafe {
            RegQueryValueExW(
                hkey,
                val_w.as_ptr(),
                core::ptr::null_mut(),
                &mut reg_type,
                buf.as_mut_ptr(),
                &mut byte_len,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if rc2 != 0 {
            return None;
        }
        let u16_count = (byte_len as usize) / 2;
        let mut u16s = Vec::with_capacity(u16_count);
        for chunk in buf[..u16_count * 2].chunks_exact(2) {
            let code = u16::from_le_bytes([chunk[0], chunk[1]]);
            if code == 0 {
                break;
            }
            u16s.push(code);
        }
        Some(OsString::from_wide(&u16s).to_string_lossy().into_owned())
    }

    /// Write a REG_SZ registry value directly via advapi32 without spawning reg.exe.
    pub fn write_reg_sz(root: RegRoot, subkey: &str, value_name: &str, data: &str) -> Result<(), String> {
        let sub_w = to_wide(subkey);
        let val_w = to_wide(value_name);
        let data_w = to_wide(data);
        let mut hkey: isize = 0;
        let mut disp = 0u32;
        let create_rc = unsafe {
            RegCreateKeyExW(
                root.hkey(),
                sub_w.as_ptr(),
                0,
                core::ptr::null(),
                0,
                KEY_SET_VALUE,
                core::ptr::null(),
                &mut hkey,
                &mut disp,
            )
        };
        if create_rc != 0 || hkey == 0 {
            return Err(format!("RegCreateKeyExW failed with error {create_rc}"));
        }
        let mut bytes = Vec::with_capacity(data_w.len() * 2);
        for w in data_w {
            bytes.extend_from_slice(&w.to_le_bytes());
        }
        let set_rc = unsafe {
            RegSetValueExW(hkey, val_w.as_ptr(), 0, REG_SZ, bytes.as_ptr(), bytes.len() as u32)
        };
        unsafe { RegCloseKey(hkey) };
        if set_rc != 0 {
            return Err(format!("RegSetValueExW failed with error {set_rc}"));
        }
        Ok(())
    }

    /// Delete a registry value directly via advapi32 without spawning reg.exe.
    pub fn delete_reg_value(root: RegRoot, subkey: &str, value_name: &str) {
        let sub_w = to_wide(subkey);
        let val_w = to_wide(value_name);
        let mut hkey: isize = 0;
        let open_rc = unsafe { RegOpenKeyExW(root.hkey(), sub_w.as_ptr(), 0, KEY_SET_VALUE, &mut hkey) };
        if open_rc == 0 && hkey != 0 {
            unsafe {
                let _ = RegDeleteValueW(hkey, val_w.as_ptr());
                let _ = RegCloseKey(hkey);
            }
        }
    }
}
