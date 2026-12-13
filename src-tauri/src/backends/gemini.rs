use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use crate::backends::BackendRequest;
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_tokio_command, resolve_executable, JobProcessHandle};
use crate::types::{AgentEvent, ApprovalMode};

/*
    Execute a turn against the official Gemini CLI (`gemini --output-format stream-json`),
    piping the compiled prompt over stdin.
*/
pub async fn run(
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    job: JobProcessHandle,
    cancel: CancellationToken,
) -> AxonResult<String> {
    let resolved = resolve_executable("gemini", req.custom_binary_override.as_deref())
        .ok_or_else(|| AxonError::ProviderUnavailable("Gemini CLI (`gemini`) not found".to_string()))?;

    let approval_mode = if req.approval_mode == ApprovalMode::AcceptEdits
        || req.approval_mode == ApprovalMode::Auto
    {
        "auto_edit"
    } else {
        "default"
    };

    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    cmd.args([
        "--output-format",
        "stream-json",
        "--approval-mode",
        approval_mode,
    ]);
    let model_trim = req.model.trim();
    if !model_trim.is_empty() && model_trim != "default" {
        cmd.args(["--model", model_trim]);
    }

    cmd.current_dir(&req.workspace_root);
    cmd.stdin(Stdio::piped());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    configure_tokio_command(&mut cmd);

    let mut child = cmd.spawn()?;
    if let Some(pid) = child.id() {
        job.assign_pid(pid);
    }

    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(req.prompt.as_bytes()).await?;
        stdin.flush().await?;
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open gemini stdout".to_string()))?;
    let stderr_handle = child.stderr.take().map(|stderr| {
        tokio::spawn(async move {
            let mut reader = BufReader::new(stderr).lines();
            let mut buf = String::new();
            while let Ok(Some(line)) = reader.next_line().await {
                if !buf.is_empty() {
                    buf.push('\n');
                }
                buf.push_str(&line);
            }
            buf
        })
    });
    let mut lines = BufReader::new(stdout).lines();
    let mut accumulated = String::new();
    let mut saw_result = false;

    loop {
        let next = tokio::select! {
            _ = cancel.cancelled() => {
                job.terminate_tree();
                let _ = child.kill().await;
                return Err(AxonError::Canceled);
            }
            line = lines.next_line() => line?,
        };
        let Some(raw) = next else {
            break;
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
            let is_result = val.get("type").and_then(|v| v.as_str()) == Some("result");
            parse_gemini_jsonl(&val, &events_tx, &mut accumulated);
            if is_result {
                saw_result = true;
                break;
            }
        } else {
            accumulated.push_str(trimmed);
            accumulated.push('\n');
            let _ = events_tx.send(AgentEvent::TextDelta {
                provider: "gemini".to_string(),
                text: format!("{trimmed}\n"),
            });
        }
    }

    let wait_res = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;
    let status = match wait_res {
        Ok(res) => Some(res?),
        Err(_) => {
            job.terminate_tree();
            let _ = child.kill().await;
            let _ = child.wait().await;
            None
        }
    };
    let stderr_text = match stderr_handle {
        Some(h) => tokio::time::timeout(Duration::from_secs(1), h)
            .await
            .ok()
            .and_then(|r| r.ok())
            .unwrap_or_default(),
        None => String::new(),
    };
    if !saw_result {
        if let Some(st) = status {
            if !st.success() {
                let detail = if !stderr_text.trim().is_empty() {
                    stderr_text.trim().to_string()
                } else {
                    format!("gemini exited with {st}")
                };
                return Err(AxonError::ProcessFailed(detail));
            }
        }
    }

    Ok(accumulated)
}

pub fn parse_gemini_jsonl(
    val: &serde_json::Value,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    accumulated: &mut String,
) {
    match val.get("type").and_then(|v| v.as_str()).unwrap_or("") {
        "init" => {
            if let Some(sid) = val.get("session_id").and_then(|v| v.as_str()) {
                let _ = events_tx.send(AgentEvent::SessionInit {
                    provider: "gemini".to_string(),
                    session_id: sid.to_string(),
                    model: val
                        .get("model")
                        .and_then(|v| v.as_str())
                        .unwrap_or("gemini")
                        .to_string(),
                });
            }
        }
        "message" => {
            if val.get("role").and_then(|v| v.as_str()) == Some("assistant") {
                if let Some(content) = val.get("content").and_then(|v| v.as_str()) {
                    accumulated.push_str(content);
                    let _ = events_tx.send(AgentEvent::TextDelta {
                        provider: "gemini".to_string(),
                        text: content.to_string(),
                    });
                }
            }
        }
        "tool_use" => {
            let tool = val
                .get("tool_name")
                .and_then(|v| v.as_str())
                .unwrap_or("Tool")
                .to_string();
            let call_id = val
                .get("tool_id")
                .and_then(|v| v.as_str())
                .unwrap_or("gemini-tool")
                .to_string();
            let _ = events_tx.send(AgentEvent::ToolCall {
                provider: "gemini".to_string(),
                call_id,
                tool,
                target: None,
                input: val.get("parameters").cloned().unwrap_or(serde_json::Value::Null),
            });
        }
        "result" => {
            let _ = events_tx.send(AgentEvent::TurnComplete {
                provider: "gemini".to_string(),
                usage: None,
                status: val
                    .get("status")
                    .and_then(|v| v.as_str())
                    .unwrap_or("success")
                    .to_string(),
            });
        }
        _ => {}
    }
}
