use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use crate::backends::BackendRequest;
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_tokio_command, resolve_executable, JobProcessHandle};
use crate::types::{AgentEvent, ApprovalMode};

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

    let sandbox = if req.plan_only || req.approval_mode == ApprovalMode::Plan {
        "read-only"
    } else {
        "workspace-write"
    };
    let approval = if req.approval_mode == ApprovalMode::Auto {
        "never"
    } else {
        "on-request"
    };

    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    cmd.args([
        "exec",
        "--json",
        "--sandbox",
        sandbox,
        "--ask-for-approval",
        approval,
    ]);
    let model_trim = req.model.trim();
    if !model_trim.is_empty() && model_trim != "default" {
        cmd.args(["--model", model_trim]);
    }
    cmd.arg("-");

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
            parse_codex_jsonl(&val, &events_tx, &mut accumulated);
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
    let stderr_text = match stderr_handle {
        Some(h) => h.await.unwrap_or_default(),
        None => String::new(),
    };
    if !status.success() {
        let detail = if !stderr_text.trim().is_empty() {
            stderr_text.trim().to_string()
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
) {
    let event_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let payload_type = val
        .pointer("/payload/type")
        .and_then(|v| v.as_str())
        .unwrap_or("");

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
        return;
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
}
