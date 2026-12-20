use std::path::PathBuf;
use std::process::Stdio;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;
use crate::backends::BackendRequest;
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_tokio_command, resolve_executable, JobProcessHandle};
use crate::types::{AgentEvent, ApprovalMode, ReasoningEffort};

fn codex_effort_value(effort: ReasoningEffort) -> &'static str {
    match effort {
        ReasoningEffort::Low => "low",
        ReasoningEffort::Medium => "medium",
        ReasoningEffort::High => "high",
        ReasoningEffort::XHigh | ReasoningEffort::Max => "xhigh",
    }
}

pub fn build_codex_exec_args(
    plan_only: bool,
    approval_mode: ApprovalMode,
    effort: ReasoningEffort,
    model: &str,
    image_paths: &[PathBuf],
) -> Vec<String> {
    let sandbox = if plan_only || approval_mode == ApprovalMode::Plan {
        "read-only"
    } else {
        "workspace-write"
    };
    let mut args = vec![
        "exec".to_string(),
        "--json".to_string(),
        "--skip-git-repo-check".to_string(),
        "--sandbox".to_string(),
        sandbox.to_string(),
        "-c".to_string(),
        format!("model_reasoning_effort=\"{}\"", codex_effort_value(effort)),
    ];
    let model_trim = model.trim();
    if !model_trim.is_empty() && model_trim != "default" {
        args.push("--model".to_string());
        args.push(model_trim.to_string());
    }
    for img in image_paths {
        args.push("-i".to_string());
        args.push(img.display().to_string());
    }
    args.push("-".to_string());
    args
}

/*
    Execute a turn against the official OpenAI Codex CLI (`codex exec --json -`),
    delivering the prompt over stdin to avoid Windows argument length limits.
*/
pub async fn run(
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    job: JobProcessHandle,
    cancel: CancellationToken,
) -> AxonResult<String> {
    let resolved = resolve_executable("codex", req.custom_binary_override.as_deref())
        .ok_or_else(|| AxonError::ProviderUnavailable("OpenAI Codex CLI (`codex`) not found".to_string()))?;

    let mut temp_images: Vec<PathBuf> = Vec::new();
    for att in &req.attachments {
        if att.is_image {
            if let Some(ref b64) = att.base64_data {
                if let Ok(bytes) = BASE64.decode(b64) {
                    let ext = att
                        .mime_type
                        .rsplit_once('/')
                        .map(|(_, e)| e)
                        .filter(|e| e.chars().all(|c| c.is_ascii_alphanumeric()))
                        .unwrap_or("png");
                    let tmp_path = std::env::temp_dir()
                        .join(format!("axonweft-codex-{}.{ext}", Uuid::new_v4().simple()));
                    if std::fs::write(&tmp_path, bytes).is_ok() {
                        temp_images.push(tmp_path);
                    }
                }
            }
        }
    }

    let exec_args = build_codex_exec_args(
        req.plan_only,
        req.approval_mode,
        req.effort,
        &req.model,
        &temp_images,
    );

    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    cmd.args(&exec_args);

    if req.strip_api_keys {
        cmd.env_remove("OPENAI_API_KEY");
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
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open codex stdout".to_string()))?;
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
    let mut stream_error: Option<String> = None;

    loop {
        let next = tokio::select! {
            _ = cancel.cancelled() => {
                job.terminate_tree();
                let _ = child.kill().await;
                for p in &temp_images {
                    let _ = std::fs::remove_file(p);
                }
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
            if let Some(err) = parse_codex_jsonl(&val, &events_tx, &mut accumulated) {
                stream_error = Some(err);
            }
        } else {
            accumulated.push_str(trimmed);
            accumulated.push('\n');
            let _ = events_tx.send(AgentEvent::TextDelta {
                provider: "codex".to_string(),
                text: format!("{trimmed}\n"),
            });
        }
    }

    let status = child.wait().await?;
    for p in &temp_images {
        let _ = std::fs::remove_file(p);
    }
    let stderr_text = match stderr_handle {
        Some(h) => h.await.unwrap_or_default(),
        None => String::new(),
    };
    if let Some(err_msg) = stream_error {
        return Err(AxonError::ProcessFailed(err_msg));
    }
    if !status.success() {
        let detail = if !stderr_text.trim().is_empty() {
            stderr_text.trim().to_string()
        } else if !accumulated.trim().is_empty() {
            accumulated.trim().to_string()
        } else {
            format!("codex exited with {status}")
        };
        return Err(AxonError::ProcessFailed(detail));
    }

    let _ = events_tx.send(AgentEvent::TurnComplete {
        provider: "codex".to_string(),
        usage: None,
        status: "success".to_string(),
    });
    Ok(accumulated)
}

pub fn parse_codex_jsonl(
    val: &serde_json::Value,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    accumulated: &mut String,
) -> Option<String> {
    let event_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let payload_type = val
        .pointer("/payload/type")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    if event_type == "thread.started" {
        if let Some(tid) = val.get("thread_id").and_then(|v| v.as_str()) {
            let _ = events_tx.send(AgentEvent::SessionInit {
                provider: "codex".to_string(),
                session_id: tid.to_string(),
                model: "codex".to_string(),
            });
        }
        return None;
    }

    if event_type == "error" || event_type == "turn.failed" {
        let msg = val
            .pointer("/error/message")
            .or_else(|| val.get("message"))
            .and_then(|v| v.as_str())
            .unwrap_or("Codex turn failed")
            .to_string();
        let _ = events_tx.send(AgentEvent::Error {
            provider: "codex".to_string(),
            message: msg.clone(),
        });
        return Some(msg);
    }

    if event_type == "token_count" || payload_type == "token_count" || val.get("rate_limits").is_some() {
        let info = val.pointer("/payload/info").or_else(|| val.get("info"));
        let context_size = info
            .and_then(|i| i.get("model_context_window"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let input_tokens = info
            .and_then(|i| i.pointer("/last_token_usage/input_tokens"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let output_tokens = info
            .and_then(|i| i.pointer("/last_token_usage/output_tokens"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let used_tokens = info
            .and_then(|i| i.pointer("/last_token_usage/total_tokens"))
            .and_then(|v| v.as_u64())
            .unwrap_or(input_tokens + output_tokens);

        let rl = val
            .pointer("/payload/rate_limits")
            .or_else(|| val.get("rate_limits"));
        let mut five_hour_utilization: Option<f64> = None;
        let mut five_hour_resets_at: Option<String> = None;
        let mut weekly_utilization: Option<f64> = None;
        let mut weekly_resets_at: Option<String> = None;
        if let Some(rl_val) = rl {
            for key in ["primary", "secondary"] {
                let Some(obj) = rl_val.get(key).and_then(|v| v.as_object()) else {
                    continue;
                };
                let Some(pct) = obj.get("used_percent").and_then(|v| v.as_f64()) else {
                    continue;
                };
                let window_minutes = obj
                    .get("window_minutes")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(if key == "primary" { 300 } else { 10080 });
                let resets = obj.get("resets_at").and_then(|v| {
                    v.as_i64()
                        .map(|n| n.to_string())
                        .or_else(|| v.as_str().map(|s| s.to_string()))
                });
                if window_minutes <= 360 {
                    five_hour_utilization = Some(pct.clamp(0.0, 100.0));
                    five_hour_resets_at = resets;
                } else if window_minutes >= 1440 {
                    weekly_utilization = Some(pct.clamp(0.0, 100.0));
                    weekly_resets_at = resets;
                }
            }
        }

        if context_size > 0
            || used_tokens > 0
            || five_hour_utilization.is_some()
            || weekly_utilization.is_some()
        {
            let _ = events_tx.send(AgentEvent::UsageUpdate {
                provider: "codex".to_string(),
                used_tokens,
                context_size,
                input_tokens,
                output_tokens,
                cost_usd: None,
                rate_limit_status: None,
                rate_limit_utilization: five_hour_utilization.or(weekly_utilization),
                rate_limit_resets_at: five_hour_resets_at.clone().or_else(|| weekly_resets_at.clone()),
                rate_limit_type: five_hour_utilization.map(|_| "five_hour".to_string()),
                five_hour_utilization,
                five_hour_resets_at,
                weekly_utilization,
                weekly_resets_at,
            });
        }
        return None;
    }

    let item_type = val
        .pointer("/item/type")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    if event_type == "item.started" && item_type == "command_execution" {
        let target = val
            .pointer("/item/command")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let call_id = val
            .pointer("/item/id")
            .and_then(|v| v.as_str())
            .unwrap_or("codex-cmd")
            .to_string();
        let _ = events_tx.send(AgentEvent::ToolCall {
            provider: "codex".to_string(),
            call_id,
            tool: "Command".to_string(),
            target,
            input: val.pointer("/item").cloned().unwrap_or(serde_json::Value::Null),
        });
        return None;
    }

    if event_type == "item.completed" {
        match item_type {
            "reasoning" => {
                if let Some(text) = val.pointer("/item/text").and_then(|v| v.as_str()) {
                    if !text.trim().is_empty() {
                        let _ = events_tx.send(AgentEvent::ReasoningDelta {
                            provider: "codex".to_string(),
                            text: format!("{text}\n"),
                        });
                    }
                }
                return None;
            }
            "command_execution" => {
                let call_id = val
                    .pointer("/item/id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("codex-cmd")
                    .to_string();
                let output = val
                    .pointer("/item/aggregated_output")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .chars()
                    .take(1200)
                    .collect();
                let exit_code = val
                    .pointer("/item/exit_code")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0);
                let _ = events_tx.send(AgentEvent::ToolResult {
                    provider: "codex".to_string(),
                    call_id,
                    output,
                    is_error: exit_code != 0,
                });
                return None;
            }
            "agent_message" => {
                if let Some(text) = val.pointer("/item/text").and_then(|v| v.as_str()) {
                    if !accumulated.is_empty() && !accumulated.ends_with('\n') {
                        accumulated.push('\n');
                    }
                    accumulated.push_str(text);
                    let _ = events_tx.send(AgentEvent::TextDelta {
                        provider: "codex".to_string(),
                        text: text.to_string(),
                    });
                }
                return None;
            }
            _ => {}
        }
    }

    if event_type.contains("message") || event_type.contains("item.completed") {
        if let Some(text) = val
            .pointer("/item/text")
            .or_else(|| val.get("text"))
            .and_then(|v| v.as_str())
        {
            accumulated.push_str(text);
            let _ = events_tx.send(AgentEvent::TextDelta {
                provider: "codex".to_string(),
                text: text.to_string(),
            });
        }
    } else if event_type.contains("command") || event_type.contains("tool") {
        let target = val
            .pointer("/item/command")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let _ = events_tx.send(AgentEvent::ToolCall {
            provider: "codex".to_string(),
            call_id: val
                .pointer("/item/id")
                .and_then(|v| v.as_str())
                .unwrap_or("codex-tool")
                .to_string(),
            tool: "Command".to_string(),
            target,
            input: val.clone(),
        });
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_valid_codex_exec_args_without_unsupported_approval_flag() {
        let args = build_codex_exec_args(
            false,
            ApprovalMode::AcceptEdits,
            ReasoningEffort::High,
            "gpt-5.3-codex",
            &[],
        );
        assert_eq!(args[0], "exec");
        assert!(args.contains(&"--json".to_string()));
        assert!(args.contains(&"--skip-git-repo-check".to_string()));
        assert!(args.contains(&"workspace-write".to_string()));
        assert!(!args.iter().any(|a| a == "--ask-for-approval"));
        assert_eq!(args.last().map(String::as_str), Some("-"));
    }

    #[test]
    fn parses_codex_thread_reasoning_command_and_message_events() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut acc = String::new();
        assert!(parse_codex_jsonl(
            &serde_json::json!({ "type": "thread.started", "thread_id": "thr-1" }),
            &tx,
            &mut acc,
        )
        .is_none());
        assert!(parse_codex_jsonl(
            &serde_json::json!({
                "type": "item.completed",
                "item": { "id": "r1", "type": "reasoning", "text": "Checking files" }
            }),
            &tx,
            &mut acc,
        )
        .is_none());
        assert!(parse_codex_jsonl(
            &serde_json::json!({
                "type": "item.started",
                "item": { "id": "c1", "type": "command_execution", "command": "npm test" }
            }),
            &tx,
            &mut acc,
        )
        .is_none());
        assert!(parse_codex_jsonl(
            &serde_json::json!({
                "type": "item.completed",
                "item": { "id": "c1", "type": "command_execution", "aggregated_output": "ok", "exit_code": 0 }
            }),
            &tx,
            &mut acc,
        )
        .is_none());
        assert!(parse_codex_jsonl(
            &serde_json::json!({
                "type": "item.completed",
                "item": { "id": "m1", "type": "agent_message", "text": "All tests pass." }
            }),
            &tx,
            &mut acc,
        )
        .is_none());
        assert_eq!(acc, "All tests pass.");
        assert!(matches!(rx.try_recv(), Ok(AgentEvent::SessionInit { .. })));
        assert!(matches!(rx.try_recv(), Ok(AgentEvent::ReasoningDelta { .. })));
        assert!(matches!(rx.try_recv(), Ok(AgentEvent::ToolCall { .. })));
        assert!(matches!(rx.try_recv(), Ok(AgentEvent::ToolResult { is_error: false, .. })));
        assert!(matches!(rx.try_recv(), Ok(AgentEvent::TextDelta { .. })));
    }
}
