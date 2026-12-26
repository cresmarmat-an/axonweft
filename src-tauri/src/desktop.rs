use std::process::Command;
use tauri::{AppHandle, Emitter, Manager};
use crate::error::AxonResult;
use crate::process::configure_std_command;
use crate::system_info::capture_screen_region_png_base64;
use crate::types::{DesktopContextSnapshot, DesktopWindowInfo};

/*
    List open desktop application windows so the user can attach context from
    another running app ("Work with Apps") in one click.
*/
pub fn list_open_desktop_windows() -> AxonResult<Vec<DesktopWindowInfo>> {
    #[cfg(windows)]
    {
        let script = r#"
Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim().Length -gt 0 } |
  Select-Object -First 24 Id, ProcessName, MainWindowTitle |
  ConvertTo-Json -Compress
"#;
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script]);
        configure_std_command(&mut cmd);
        let Ok(out) = cmd.output() else {
            return Ok(Vec::new());
        };
        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() {
            return Ok(Vec::new());
        }
        let parsed: serde_json::Value = match serde_json::from_str(&raw) {
            Ok(v) => v,
            Err(_) => return Ok(Vec::new()),
        };
        let items = match parsed {
            serde_json::Value::Array(arr) => arr,
            obj @ serde_json::Value::Object(_) => vec![obj],
            _ => Vec::new(),
        };
        let mut windows = Vec::new();
        for item in items {
            let pid = item.get("Id").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let process_name = item
                .get("ProcessName")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let title = item
                .get("MainWindowTitle")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if !title.is_empty() && !process_name.eq_ignore_ascii_case("axonweft") {
                windows.push(DesktopWindowInfo {
                    pid,
                    title,
                    process_name,
                });
            }
        }
        Ok(windows)
    }
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
}

pub fn read_system_clipboard_text() -> Option<String> {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-Clipboard -Raw -ErrorAction SilentlyContinue",
        ]);
        configure_std_command(&mut cmd);
        let out = cmd.output().ok()?;
        let txt = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if txt.is_empty() {
            None
        } else {
            Some(txt.chars().take(16_000).collect())
        }
    }
    #[cfg(not(windows))]
    {
        None
    }
}

pub fn capture_desktop_context(
    window_title: Option<String>,
    process_name: Option<String>,
    include_clipboard: bool,
    include_screenshot: bool,
) -> AxonResult<DesktopContextSnapshot> {
    let clipboard_text = if include_clipboard {
        read_system_clipboard_text()
    } else {
        None
    };
    let screenshot_base64 = if include_screenshot {
        capture_screen_region_png_base64(0, 0, 1280, 800).ok()
    } else {
        None
    };
    Ok(DesktopContextSnapshot {
        window_title,
        process_name,
        clipboard_text,
        screenshot_base64,
    })
}

/*
    Register the global Windows Quick Launcher shortcut (Alt+Shift+Space) on a
    lightweight native Win32 message-pump thread so pressing it from any app
    summons Axonweft and opens the floating Quick Ask companion bar.
*/
pub fn start_global_hotkey_listener(app: AppHandle) {
    #[cfg(windows)]
    {
        use std::mem::zeroed;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_NOREPEAT, MOD_SHIFT, VK_SPACE,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, MSG, WM_HOTKEY};

        std::thread::spawn(move || unsafe {
            const HOTKEY_ID: i32 = 0x51A1;
            let ok = RegisterHotKey(
                std::ptr::null_mut(),
                HOTKEY_ID,
                MOD_ALT | MOD_SHIFT | MOD_NOREPEAT,
                VK_SPACE as u32,
            );
            if ok == 0 {
                return;
            }
            let mut msg: MSG = zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                if msg.message == WM_HOTKEY && msg.wParam == HOTKEY_ID as usize {
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.show();
                        let _ = win.unminimize();
                        let _ = win.set_focus();
                    }
                    let _ = app.emit("axonweft:open-quick-launcher", serde_json::json!({}));
                }
            }
            UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID);
        });
    }
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}
