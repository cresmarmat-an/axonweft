use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use crate::error::{AxonError, AxonResult};
use crate::security::canonicalize_root;

struct ActivePtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalDataPayload {
    id: String,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExitPayload {
    id: String,
}

/*
    Multi-session interactive Windows ConPTY manager keyed by terminal tab ID
    so users can run parallel shells, dev servers, tests, and CLI logins.
*/
#[derive(Clone, Default)]
pub struct TerminalManager {
    sessions: Arc<Mutex<HashMap<String, ActivePtySession>>>,
}

impl TerminalManager {
    pub fn spawn(
        &self,
        app: AppHandle,
        id: String,
        cwd: &Path,
        cols: u16,
        rows: u16,
    ) -> AxonResult<()> {
        let canonical = canonicalize_root(cwd)?;
        self.kill(&id);

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(8),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|err| AxonError::ProcessFailed(format!("Failed to open ConPTY: {err}")))?;

        let shell = if cfg!(windows) {
            "powershell.exe"
        } else {
            "bash"
        };
        let mut cmd = CommandBuilder::new(shell);
        if cfg!(windows) {
            cmd.arg("-NoLogo");
            cmd.arg("-NoProfile");
        }
        cmd.cwd(canonical);

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|err| AxonError::ProcessFailed(format!("Failed to spawn shell: {err}")))?;

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|err| AxonError::ProcessFailed(format!("Failed to clone PTY reader: {err}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|err| AxonError::ProcessFailed(format!("Failed to open PTY writer: {err}")))?;

        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| AxonError::ProcessFailed("Terminal lock poisoned".to_string()))?;
            guard.insert(
                id.clone(),
                ActivePtySession {
                    master: pair.master,
                    writer,
                    child,
                },
            );
        }

        let sessions_ref = self.sessions.clone();
        std::thread::spawn(move || {
            let mut buffer = [0u8; 4096];
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) | Err(_) => {
                        if let Ok(mut map) = sessions_ref.lock() {
                            map.remove(&id);
                        }
                        let _ = app.emit("terminal://exit", TerminalExitPayload { id });
                        break;
                    }
                    Ok(count) => {
                        let text = String::from_utf8_lossy(&buffer[..count]).into_owned();
                        let _ = app.emit(
                            "terminal://data",
                            TerminalDataPayload {
                                id: id.clone(),
                                data: text,
                            },
                        );
                    }
                }
            }
        });

        Ok(())
    }

    pub fn write_input(&self, id: &str, data: &str) -> AxonResult<()> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| AxonError::ProcessFailed("Terminal lock poisoned".to_string()))?;
        let session = guard
            .get_mut(id)
            .ok_or_else(|| AxonError::NotFound(format!("No active terminal session '{id}'")))?;
        session.writer.write_all(data.as_bytes())?;
        session.writer.flush()?;
        Ok(())
    }

    pub fn active_ids(&self) -> Vec<String> {
        self.sessions
            .lock()
            .map(|g| g.keys().cloned().collect())
            .unwrap_or_default()
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> AxonResult<()> {
        let guard = self
            .sessions
            .lock()
            .map_err(|_| AxonError::ProcessFailed("Terminal lock poisoned".to_string()))?;
        if let Some(session) = guard.get(id) {
            session
                .master
                .resize(PtySize {
                    rows: rows.max(8),
                    cols: cols.max(20),
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|err| AxonError::ProcessFailed(format!("PTY resize failed: {err}")))?;
        }
        Ok(())
    }

    pub fn kill(&self, id: &str) {
        if let Ok(mut guard) = self.sessions.lock() {
            if let Some(mut session) = guard.remove(id) {
                let _ = session.child.kill();
            }
        }
    }

    pub fn kill_all(&self) {
        if let Ok(mut guard) = self.sessions.lock() {
            for (_, mut session) in guard.drain() {
                let _ = session.child.kill();
            }
        }
    }
}

impl Drop for TerminalManager {
    fn drop(&mut self) {
        if Arc::strong_count(&self.sessions) == 1 {
            self.kill_all();
        }
    }
}
