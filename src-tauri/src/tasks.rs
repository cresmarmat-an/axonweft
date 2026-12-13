use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use chrono::Utc;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_tokio_command, JobProcessHandle};
use crate::security::canonicalize_root;
use crate::types::BackgroundTaskInfo;

const MAX_TASK_LOG_LINES: usize = 400;

struct TaskRuntime {
    info: BackgroundTaskInfo,
    logs: VecDeque<String>,
    cancel: CancellationToken,
    job: JobProcessHandle,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskOutputPayload {
    id: String,
    line: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskStatusPayload {
    task: BackgroundTaskInfo,
}

/*
    Managed asynchronous background task runner backed by Windows Job Objects
    (kill-on-close) so dev servers, file watchers, and long builds stream live
    logs without blocking Chat or leaving orphaned child processes on exit.
*/
#[derive(Clone, Default)]
pub struct BackgroundTaskManager {
    tasks: Arc<Mutex<HashMap<String, TaskRuntime>>>,
}

impl BackgroundTaskManager {
    pub fn list(&self) -> Vec<BackgroundTaskInfo> {
        let Ok(guard) = self.tasks.lock() else {
            return Vec::new();
        };
        let mut items: Vec<BackgroundTaskInfo> = guard.values().map(|rt| rt.info.clone()).collect();
        items.sort_by(|a, b| b.started_at.cmp(&a.started_at));
        items
    }

    pub fn read_logs(&self, id: &str, tail: usize) -> AxonResult<Vec<String>> {
        let guard = self
            .tasks
            .lock()
            .map_err(|_| AxonError::ProcessFailed("Task lock poisoned".to_string()))?;
        let rt = guard
            .get(id)
            .ok_or_else(|| AxonError::NotFound(format!("Background task '{id}' not found")))?;
        let count = rt.logs.len();
        let skip = count.saturating_sub(tail.max(1));
        Ok(rt.logs.iter().skip(skip).cloned().collect())
    }

    pub fn start(
        &self,
        app: Option<AppHandle>,
        cwd: &Path,
        label: String,
        command: String,
    ) -> AxonResult<BackgroundTaskInfo> {
        let trimmed_cmd = command.trim().to_string();
        if trimmed_cmd.is_empty() {
            return Err(AxonError::InvalidInput(
                "Background task command cannot be empty.".to_string(),
            ));
        }
        let canonical = canonicalize_root(cwd)?;
        let id = format!("task-{}", &Uuid::new_v4().to_string()[..8]);
        let display_label = if label.trim().is_empty() {
            trimmed_cmd.chars().take(40).collect()
        } else {
            label.trim().to_string()
        };

        let info = BackgroundTaskInfo {
            id: id.clone(),
            label: display_label,
            command: trimmed_cmd.clone(),
            cwd: canonical.display().to_string(),
            status: "running".to_string(),
            exit_code: None,
            started_at: Utc::now().to_rfc3339(),
            log_tail: Vec::new(),
        };

        let cancel = CancellationToken::new();
        let job = JobProcessHandle::new_kill_on_close();

        {
            let mut guard = self
                .tasks
                .lock()
                .map_err(|_| AxonError::ProcessFailed("Task lock poisoned".to_string()))?;
            guard.insert(
                id.clone(),
                TaskRuntime {
                    info: info.clone(),
                    logs: VecDeque::with_capacity(64),
                    cancel: cancel.clone(),
                    job: job.clone(),
                },
            );
        }

        if let Some(ref handle) = app {
            let _ = handle.emit("task://status", TaskStatusPayload { task: info.clone() });
        }

        let manager = self.clone();
        let task_id = id.clone();
        let fut = async move {
            manager
                .execute_task(app, task_id, canonical, trimmed_cmd, job, cancel)
                .await;
        };
        if let Ok(rt) = tokio::runtime::Handle::try_current() {
            rt.spawn(fut);
        } else {
            tauri::async_runtime::spawn(fut);
        }

        Ok(info)
    }

    async fn execute_task(
        &self,
        app: Option<AppHandle>,
        id: String,
        cwd: std::path::PathBuf,
        command_str: String,
        job: JobProcessHandle,
        cancel: CancellationToken,
    ) {
        let mut cmd = if cfg!(windows) {
            let mut c = Command::new("powershell.exe");
            c.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &command_str]);
            c
        } else {
            let mut c = Command::new("sh");
            c.args(["-lc", &command_str]);
            c
        };
        cmd.current_dir(&cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        configure_tokio_command(&mut cmd);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(err) => {
                self.push_log(&app, &id, format!("[spawn error] {err}"));
                self.finish_task(&app, &id, "failed", Some(-1));
                return;
            }
        };

        if let Some(pid) = child.id() {
            job.assign_pid(pid);
        }

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let mgr_out = self.clone();
        let app_out = app.clone();
        let id_out = id.clone();
        let out_handle = tokio::spawn(async move {
            if let Some(pipe) = stdout {
                let mut reader = BufReader::new(pipe).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    mgr_out.push_log(&app_out, &id_out, line);
                }
            }
        });

        let mgr_err = self.clone();
        let app_err = app.clone();
        let id_err = id.clone();
        let err_handle = tokio::spawn(async move {
            if let Some(pipe) = stderr {
                let mut reader = BufReader::new(pipe).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    mgr_err.push_log(&app_err, &id_err, line);
                }
            }
        });

        let wait_res = tokio::select! {
            _ = cancel.cancelled() => {
                job.terminate_tree();
                let _ = child.kill().await;
                let _ = child.wait().await;
                None
            }
            status = child.wait() => Some(status),
        };

        let _ = out_handle.await;
        let _ = err_handle.await;

        match wait_res {
            None => {
                self.push_log(&app, &id, "[stopped by user]".to_string());
                self.finish_task(&app, &id, "stopped", None);
            }
            Some(Ok(status)) => {
                let code = status.code();
                let state = if status.success() { "exited" } else { "failed" };
                self.finish_task(&app, &id, state, code);
            }
            Some(Err(err)) => {
                self.push_log(&app, &id, format!("[wait error] {err}"));
                self.finish_task(&app, &id, "failed", Some(-1));
            }
        }
    }

    fn push_log(&self, app: &Option<AppHandle>, id: &str, line: String) {
        if let Ok(mut guard) = self.tasks.lock() {
            if let Some(rt) = guard.get_mut(id) {
                if rt.logs.len() >= MAX_TASK_LOG_LINES {
                    rt.logs.pop_front();
                }
                rt.logs.push_back(line.clone());
                rt.info.log_tail = rt
                    .logs
                    .iter()
                    .rev()
                    .take(40)
                    .cloned()
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev()
                    .collect();
            }
        }
        if let Some(ref handle) = app {
            let _ = handle.emit(
                "task://output",
                TaskOutputPayload {
                    id: id.to_string(),
                    line,
                },
            );
        }
    }

    fn finish_task(&self, app: &Option<AppHandle>, id: &str, status: &str, exit_code: Option<i32>) {
        let updated = if let Ok(mut guard) = self.tasks.lock() {
            if let Some(rt) = guard.get_mut(id) {
                rt.info.status = status.to_string();
                rt.info.exit_code = exit_code;
                Some(rt.info.clone())
            } else {
                None
            }
        } else {
            None
        };
        if let (Some(handle), Some(task)) = (app, updated) {
            let _ = handle.emit("task://status", TaskStatusPayload { task });
        }
    }

    pub fn stop(&self, id: &str) -> bool {
        if let Ok(guard) = self.tasks.lock() {
            if let Some(rt) = guard.get(id) {
                rt.cancel.cancel();
                rt.job.terminate_tree();
                return true;
            }
        }
        false
    }

    pub fn remove(&self, id: &str) -> bool {
        self.stop(id);
        if let Ok(mut guard) = self.tasks.lock() {
            return guard.remove(id).is_some();
        }
        false
    }

    pub fn stop_all(&self) {
        if let Ok(guard) = self.tasks.lock() {
            for rt in guard.values() {
                rt.cancel.cancel();
                rt.job.terminate_tree();
            }
        }
    }
}

impl Drop for BackgroundTaskManager {
    fn drop(&mut self) {
        if Arc::strong_count(&self.tasks) == 1 {
            self.stop_all();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    use tempfile::tempdir;

    #[tokio::test]
    async fn background_task_runs_captures_logs_and_exits() {
        let dir = tempdir().expect("tempdir");
        let mgr = BackgroundTaskManager::default();
        let info = mgr
            .start(
                None,
                dir.path(),
                "Echo Test".to_string(),
                "Write-Output 'bg-task-ok'".to_string(),
            )
            .expect("start task");

        for _ in 0..40 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let list = mgr.list();
            if let Some(found) = list.iter().find(|t| t.id == info.id) {
                if found.status != "running" {
                    assert_eq!(found.status, "exited");
                    assert_eq!(found.exit_code, Some(0));
                    let logs = mgr.read_logs(&info.id, 20).expect("logs");
                    assert!(logs.iter().any(|l| l.contains("bg-task-ok")));
                    return;
                }
            }
        }
        panic!("background task did not complete within 4s");
    }
}
