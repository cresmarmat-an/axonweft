use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use chrono::Utc;
use serde::Serialize;
use crate::error::AxonResult;
use crate::security::{app_logs_dir, redact_sensitive_text};
use crate::types::UpdateCheckResult;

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

pub async fn check_github_updates(channel: &str) -> AxonResult<UpdateCheckResult> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .user_agent(format!("axonweft/{current}"))
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|err| crate::error::AxonError::Http(err.to_string()))?;

    let url = if channel == "beta" {
        "https://api.github.com/repos/cresmarmat-an/axonweft/releases"
    } else {
        "https://api.github.com/repos/cresmarmat-an/axonweft/releases/latest"
    };

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|err| crate::error::AxonError::Http(err.to_string()))?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateCheckResult {
            current_version: current,
            latest_version: None,
            update_available: false,
            release_url: Some("https://github.com/cresmarmat-an/axonweft/releases".to_string()),
            message: "No published GitHub release found yet for this channel.".to_string(),
        });
    }

    if !resp.status().is_success() {
        return Ok(UpdateCheckResult {
            current_version: current,
            latest_version: None,
            update_available: false,
            release_url: None,
            message: format!("Update server responded with HTTP {}.", resp.status().as_u16()),
        });
    }

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|err| crate::error::AxonError::Http(err.to_string()))?;

    let release_obj = if body.is_array() {
        body.as_array().and_then(|arr| arr.first()).cloned()
    } else {
        Some(body)
    };

    let Some(release) = release_obj else {
        return Ok(UpdateCheckResult {
            current_version: current,
            latest_version: None,
            update_available: false,
            release_url: None,
            message: "No releases available yet.".to_string(),
        });
    };

    let tag = release
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim_start_matches('v')
        .to_string();
    let html_url = release
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let update_available = !tag.is_empty() && tag != current;
    let message = if update_available {
        format!("Version {tag} is available on the {channel} channel.")
    } else {
        format!("Axonweft v{current} is up to date ({channel}).")
    };

    Ok(UpdateCheckResult {
        current_version: current,
        latest_version: if tag.is_empty() { None } else { Some(tag) },
        update_available,
        release_url: html_url,
        message,
    })
}
