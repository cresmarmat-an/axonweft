use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use chrono::Utc;
use serde::Serialize;
use crate::error::AxonResult;
use crate::security::{app_logs_dir, redact_sensitive_text};

const MAX_LOG_BYTES: u64 = 10 * 1024 * 1024;
const MAX_ROTATED_FILES: usize = 5;
const CURRENT_LOG_NAME: &str = "axonweft.jsonl";

#[derive(Serialize)]
struct DiagnosticEntry<'a> {
    timestamp: String,
    level: &'a str,
    subsystem: &'a str,
    message: String,
}

pub struct DiagnosticsLogger {
    dir: PathBuf,
    write_guard: Mutex<()>,
}

impl DiagnosticsLogger {
    pub fn open_default() -> AxonResult<Self> {
        let dir = app_logs_dir()?;
        Ok(Self {
            dir,
            write_guard: Mutex::new(()),
        })
    }

    pub fn log(&self, level: &str, subsystem: &str, message: &str) {
        let Ok(_lock) = self.write_guard.lock() else {
            return;
        };
        let active_path = self.dir.join(CURRENT_LOG_NAME);
        let _ = self.rotate_if_needed(&active_path);

        let entry = DiagnosticEntry {
            timestamp: Utc::now().to_rfc3339(),
            level,
            subsystem,
            message: redact_sensitive_text(message),
        };
        let Ok(mut line) = serde_json::to_string(&entry) else {
            return;
        };
        line.push('\n');

        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&active_path) {
            let _ = file.write_all(line.as_bytes());
        }
    }

    fn rotate_if_needed(&self, active_path: &Path) -> AxonResult<()> {
        let Ok(meta) = fs::metadata(active_path) else {
            return Ok(());
        };
        if meta.len() < MAX_LOG_BYTES {
            return Ok(());
        }

        for idx in (1..MAX_ROTATED_FILES).rev() {
            let src = self.dir.join(format!("axonweft.{idx}.jsonl"));
            let dst = self.dir.join(format!("axonweft.{}.jsonl", idx + 1));
            if src.exists() {
                let _ = fs::rename(&src, &dst);
            }
        }
        let first_backup = self.dir.join("axonweft.1.jsonl");
        let _ = fs::rename(active_path, first_backup);
        Ok(())
    }

    pub fn export_bundle(&self, destination: &Path) -> AxonResult<String> {
        let _lock = self.write_guard.lock().map_err(|_| {
            std::io::Error::new(std::io::ErrorKind::Other, "Diagnostics lock poisoned")
        })?;

        let mut combined = String::new();
        combined.push_str(&format!(
            "# Axonweft Redacted Diagnostics Bundle ({})\n",
            Utc::now().to_rfc3339()
        ));

        let mut files = vec![self.dir.join(CURRENT_LOG_NAME)];
        for idx in 1..=MAX_ROTATED_FILES {
            files.push(self.dir.join(format!("axonweft.{idx}.jsonl")));
        }

        for file_path in files {
            if let Ok(raw) = fs::read_to_string(&file_path) {
                combined.push_str(&format!("\n## {}\n", file_path.display()));
                combined.push_str(&redact_sensitive_text(&raw));
            }
        }

        fs::write(destination, combined.as_bytes())?;
        Ok(destination.display().to_string())
    }
}
