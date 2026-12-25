use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;
use crate::backends::{ApprovalBroker, BackendRequest};
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_tokio_command, resolve_executable, JobProcessHandle};
use crate::types::{AgentEvent, ApprovalMode, TokenUsage};

#[derive(Debug)]
pub enum ClaudeEventAction {
    Continue,
    WriteControl(serde_json::Value),
    Finished {
        is_error: bool,
        error_text: Option<String>,
    },
}

/*
    Execute a turn against the official local Claude Code CLI using bi-directional
    stream-json over stdio with native interactive permission control responses.
    Breaks cleanly upon receiving the final `result` frame and closes stdin so
    the CLI terminates promptly instead of waiting for another stdin turn.
*/
pub async fn run(
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    approvals: ApprovalBroker,
    job: JobProcessHandle,
    cancel: CancellationToken,
) -> AxonResult<String> {
    let resolved = resolve_executable("claude", req.custom_binary_override.as_deref())
        .ok_or_else(|| AxonError::ProviderUnavailable("Claude Code CLI (`claude`) not found".to_string()))?;

    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    cmd.args([
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-prompt-tool",
        "stdio",
    ]);

    let model_trim = req.model.trim();
    if !model_trim.is_empty() && model_trim != "default" {
        cmd.args(["--model", model_trim]);
    }
    cmd.args(["--effort", req.effort.as_cli_flag()]);
    if let Some(session_id) = req.session_id.as_deref().filter(|s| !s.trim().is_empty()) {
        cmd.args(["--resume", session_id]);
    }

    let perm_mode = if req.plan_only || req.approval_mode == ApprovalMode::Plan {
        "plan"
    } else if req.approval_mode == ApprovalMode::AcceptEdits {
        "acceptEdits"
    } else if req.approval_mode == ApprovalMode::Auto {
        "auto"
    } else {
        "default"
    };
    cmd.args(["--permission-mode", perm_mode]);

    let enabled_mcps: Vec<&crate::types::McpServerConfig> = req
        .mcp_servers
        .iter()
        .filter(|m| m.enabled && !m.command.trim().is_empty())
        .collect();
    if !enabled_mcps.is_empty() {
        let mut servers_map = serde_json::Map::new();
        for m in enabled_mcps {
            servers_map.insert(
                m.name.clone(),
                serde_json::json!({
                    "command": m.command,
                    "args": m.args
                }),
            );
        }
        let mcp_json = serde_json::json!({ "mcpServers": servers_map });
        let mcp_path = req.workspace_root.join(".axonweft").join("mcp-config.json");
        if let Some(parent) = mcp_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(encoded_mcp) = serde_json::to_string_pretty(&mcp_json) {
            if std::fs::write(&mcp_path, encoded_mcp).is_ok() {
                cmd.args(["--mcp-config", &mcp_path.display().to_string()]);
            }
        }
    }

    if req.strip_api_keys {
        cmd.env_remove("ANTHROPIC_API_KEY");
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

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open Claude CLI stdin".to_string()))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open Claude CLI stdout".to_string()))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open Claude CLI stderr".to_string()))?;

    let mut content_blocks: Vec<serde_json::Value> = Vec::new();
    for att in &req.attachments {
        if att.is_image {
            if let Some(ref b64) = att.base64_data {
                content_blocks.push(serde_json::json!({
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": att.mime_type,
                        "data": b64
                    }
                }));
            }
        }
    }
    content_blocks.push(serde_json::json!({
        "type": "text",
        "text": req.prompt
    }));

    let user_msg = serde_json::json!({
        "type": "user",
        "message": {
            "role": "user",
            "content": content_blocks
        }
    });
    let mut encoded = serde_json::to_string(&user_msg)?;
    encoded.push('\n');
    stdin.write_all(encoded.as_bytes()).await?;
    stdin.flush().await?;

    let stderr_handle = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr).lines();
        let mut collected = String::new();
        while let Ok(Some(line)) = reader.next_line().await {
            if !collected.is_empty() {
                collected.push('\n');
            }
            collected.push_str(&line);
        }
        collected
    });

    let mut lines = BufReader::new(stdout).lines();
    let mut accumulated_text = String::new();
    let mut saw_result = false;
    let mut result_error: Option<String> = None;

    loop {
        let next_line = tokio::select! {
            _ = cancel.cancelled() => {
                drop(stdin);
                job.terminate_tree();
                let _ = child.kill().await;
                return Err(AxonError::Canceled);
            }
            line = lines.next_line() => line?,
        };

        let Some(raw_line) = next_line else {
            break;
        };
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let Ok(payload) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            accumulated_text.push_str(trimmed);
            accumulated_text.push('\n');
            let _ = events_tx.send(AgentEvent::TextDelta {
                provider: "claude".to_string(),
                text: format!("{trimmed}\n"),
            });
            continue;
        };

        match parse_claude_stream_event(
            &payload,
            &events_tx,
            &approvals,
            &cancel,
            &mut accumulated_text,
        )
        .await?
        {
            ClaudeEventAction::Continue => {}
            ClaudeEventAction::WriteControl(control_resp) => {
                let mut resp_line = serde_json::to_string(&control_resp)?;
                resp_line.push('\n');
                stdin.write_all(resp_line.as_bytes()).await?;
                stdin.flush().await?;
            }
            ClaudeEventAction::Finished {
                is_error,
                error_text,
            } => {
                saw_result = true;
                if is_error {
                    result_error = error_text;
                }
                break;
            }
        }
    }

    drop(stdin);
    let wait_outcome = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;
    let status = match wait_outcome {
        Ok(res) => Some(res?),
        Err(_) => {
            job.terminate_tree();
            let _ = child.kill().await;
            let _ = child.wait().await;
            None
        }
    };
    let stderr_text = tokio::time::timeout(Duration::from_secs(1), stderr_handle)
        .await
        .ok()
        .and_then(|r| r.ok())
        .unwrap_or_default();

    if let Some(err_msg) = result_error {
        let _ = events_tx.send(AgentEvent::Error {
            provider: "claude".to_string(),
            message: err_msg.clone(),
        });
        return Err(AxonError::ProcessFailed(err_msg));
    }

    if !saw_result {
        if let Some(st) = status {
            if !st.success() {
                let detail = if !stderr_text.trim().is_empty() {
                    stderr_text.trim().to_string()
                } else if !accumulated_text.trim().is_empty() {
                    accumulated_text.trim().to_string()
                } else {
                    format!("Claude CLI exited with status {st}")
                };
                let _ = events_tx.send(AgentEvent::Error {
                    provider: "claude".to_string(),
                    message: detail.clone(),
                });
                return Err(AxonError::ProcessFailed(detail));
            }
        }
    }

    Ok(accumulated_text)
}

pub async fn parse_claude_stream_event(
    payload: &serde_json::Value,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    approvals: &ApprovalBroker,
    cancel: &CancellationToken,
    accumulated_text: &mut String,
) -> AxonResult<ClaudeEventAction> {
    let msg_type = payload.get("type").and_then(|v| v.as_str()).unwrap_or("");

    match msg_type {
        "system" => {
            if let Some(session_id) = payload.get("session_id").and_then(|v| v.as_str()) {
                let model = payload
                    .get("model")
                    .and_then(|v| v.as_str())
                    .unwrap_or("claude")
                    .to_string();
                let _ = events_tx.send(AgentEvent::SessionInit {
                    provider: "claude".to_string(),
                    session_id: session_id.to_string(),
                    model,
                });
            }
        }
        "stream_event" => {
            if let Some(delta) = payload.pointer("/event/delta") {
                if let Some(text) = delta.get("text").and_then(|v| v.as_str()) {
                    accumulated_text.push_str(text);
                    let _ = events_tx.send(AgentEvent::TextDelta {
                        provider: "claude".to_string(),
                        text: text.to_string(),
                    });
                } else if let Some(thinking) = delta.get("thinking").and_then(|v| v.as_str()) {
                    if !thinking.is_empty() {
                        let _ = events_tx.send(AgentEvent::ReasoningDelta {
                            provider: "claude".to_string(),
                            text: thinking.to_string(),
                        });
                    }
                }
            }
        }
        "assistant" => {
            if let Some(blocks) = payload.pointer("/message/content").and_then(|v| v.as_array()) {
                for block in blocks {
                    let kind = block.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    if kind == "tool_use" {
                        let call_id = block
                            .get("id")
                            .and_then(|v| v.as_str())
                            .unwrap_or("call")
                            .to_string();
                        let tool = block
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("Tool")
                            .to_string();
                        let input = block.get("input").cloned().unwrap_or(serde_json::Value::Null);
                        let target = input
                            .get("file_path")
                            .or_else(|| input.get("path"))
                            .or_else(|| input.get("command"))
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string());
                        let _ = events_tx.send(AgentEvent::ToolCall {
                            provider: "claude".to_string(),
                            call_id,
                            tool,
                            target,
                            input,
                        });
                    } else if kind == "thinking" {
                        if let Some(thinking) = block.get("thinking").and_then(|v| v.as_str()) {
                            if !thinking.trim().is_empty() {
                                let _ = events_tx.send(AgentEvent::ReasoningDelta {
                                    provider: "claude".to_string(),
                                    text: thinking.to_string(),
                                });
                            }
                        }
                    } else if kind == "text" && accumulated_text.is_empty() {
                        if let Some(text) = block.get("text").and_then(|v| v.as_str()) {
                            accumulated_text.push_str(text);
                            let _ = events_tx.send(AgentEvent::TextDelta {
                                provider: "claude".to_string(),
                                text: text.to_string(),
                            });
                        }
                    }
                }
            }
        }
        "user" => {
            if let Some(blocks) = payload.pointer("/message/content").and_then(|v| v.as_array()) {
                for block in blocks {
                    if block.get("type").and_then(|v| v.as_str()) == Some("tool_result") {
                        let call_id = block
                            .get("tool_use_id")
                            .and_then(|v| v.as_str())
                            .unwrap_or("call")
                            .to_string();
                        let is_error = block
                            .get("is_error")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        let output = extract_tool_result_text(block.get("content"));
                        let _ = events_tx.send(AgentEvent::ToolResult {
                            provider: "claude".to_string(),
                            call_id,
                            output,
                            is_error,
                        });
                    }
                }
            }
        }
        "control_request" => {
            let req_id = payload
                .get("request_id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            let tool = payload
                .pointer("/request/tool_name")
                .and_then(|v| v.as_str())
                .unwrap_or("Edit")
                .to_string();
            let input = payload
                .pointer("/request/input")
                .cloned()
                .unwrap_or(serde_json::Value::Null);
            let file_path = input
                .get("file_path")
                .or_else(|| input.get("path"))
                .and_then(|v| v.as_str())
                .unwrap_or("workspace")
                .to_string();
            let diff = serde_json::to_string_pretty(&input).unwrap_or_default();

            let rx = approvals.register(req_id.clone());
            let _ = events_tx.send(AgentEvent::ApprovalRequest {
                provider: "claude".to_string(),
                request_id: req_id.clone(),
                tool,
                file_path,
                diff,
            });

            let approved = tokio::select! {
                _ = cancel.cancelled() => return Err(AxonError::Canceled),
                res = rx => res.unwrap_or(false),
            };

            let behavior = if approved { "allow" } else { "deny" };
            let response = serde_json::json!({
                "type": "control_response",
                "response": {
                    "subtype": "success",
                    "request_id": req_id,
                    "response": {
                        "behavior": behavior,
                        "updatedInput": input
                    }
                }
            });
            return Ok(ClaudeEventAction::WriteControl(response));
        }
        "rate_limit_event" => {
            let status = payload
                .pointer("/rate_limit_info/status")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let kind = payload
                .pointer("/rate_limit_info/rateLimitType")
                .or_else(|| payload.pointer("/rate_limit_info/rate_limit_type"))
                .and_then(|v| v.as_str())
                .unwrap_or("quota");
            let parse_ratio_pct = |v: &serde_json::Value| -> Option<f64> {
                v.as_f64().map(|raw| {
                    let pct = if raw <= 1.0 { raw * 100.0 } else { raw };
                    (pct.clamp(0.0, 100.0) * 10.0).round() / 10.0
                })
            };
            let parse_reset = |v: &serde_json::Value| -> Option<String> {
                v.as_str()
                    .map(|s| s.to_string())
                    .or_else(|| v.as_i64().map(|ts| ts.to_string()))
            };
            let five_hour_utilization = payload
                .pointer("/rate_limit_info/unifiedWindows/five_hour/utilization")
                .and_then(parse_ratio_pct);
            let five_hour_resets_at = payload
                .pointer("/rate_limit_info/unifiedWindows/five_hour/resetsAt")
                .and_then(parse_reset);
            let weekly_utilization = payload
                .pointer("/rate_limit_info/unifiedWindows/seven_day/utilization")
                .and_then(parse_ratio_pct);
            let weekly_resets_at = payload
                .pointer("/rate_limit_info/unifiedWindows/seven_day/resetsAt")
                .and_then(parse_reset);

            let utilization = payload
                .pointer("/rate_limit_info/utilization")
                .or_else(|| payload.pointer("/rate_limit_info/percentUsed"))
                .and_then(parse_ratio_pct)
                .or(five_hour_utilization)
                .or(weekly_utilization);
            let resets_at = payload
                .pointer("/rate_limit_info/resetsAt")
                .or_else(|| payload.pointer("/rate_limit_info/resets_at"))
                .and_then(parse_reset)
                .or_else(|| five_hour_resets_at.clone())
                .or_else(|| weekly_resets_at.clone());
            if status == "rejected" {
                let msg = format!("Claude CLI rate limit reached ({kind}). Switch provider or wait for reset.");
                if accumulated_text.is_empty() {
                    accumulated_text.push_str(&msg);
                }
                let _ = events_tx.send(AgentEvent::UsageUpdate {
                    provider: "claude".to_string(),
                    used_tokens: 0,
                    context_size: 0,
                    input_tokens: 0,
                    output_tokens: 0,
                    cost_usd: None,
                    rate_limit_status: Some(format!("Rate limited ({kind})")),
                    rate_limit_utilization: utilization.or(Some(100.0)),
                    rate_limit_resets_at: resets_at,
                    rate_limit_type: Some(kind.to_string()),
                    five_hour_utilization,
                    five_hour_resets_at,
                    weekly_utilization,
                    weekly_resets_at,
                });
                let _ = events_tx.send(AgentEvent::Error {
                    provider: "claude".to_string(),
                    message: msg,
                });
            } else if !status.is_empty()
                || utilization.is_some()
                || five_hour_utilization.is_some()
                || weekly_utilization.is_some()
            {
                let status_label = if !status.is_empty() {
                    format!("{status} ({kind})")
                } else {
                    format!("active ({kind})")
                };
                let _ = events_tx.send(AgentEvent::UsageUpdate {
                    provider: "claude".to_string(),
                    used_tokens: 0,
                    context_size: 0,
                    input_tokens: 0,
                    output_tokens: 0,
                    cost_usd: None,
                    rate_limit_status: Some(status_label),
                    rate_limit_utilization: utilization,
                    rate_limit_resets_at: resets_at,
                    rate_limit_type: Some(kind.to_string()),
                    five_hour_utilization,
                    five_hour_resets_at,
                    weekly_utilization,
                    weekly_resets_at,
                });
            }
        }
        "result" => {
            let input_tokens = payload
                .pointer("/usage/input_tokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let output_tokens = payload
                .pointer("/usage/output_tokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let status = payload
                .get("subtype")
                .and_then(|v| v.as_str())
                .unwrap_or("success")
                .to_string();
            let is_error = payload
                .get("is_error")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);

            let total_cost_usd = payload.get("total_cost_usd").and_then(|v| v.as_f64());

            if let Some(model_usage) = payload.get("modelUsage").and_then(|v| v.as_object()) {
                if let Some(first) = model_usage.values().next() {
                    let context_size = first
                        .get("contextWindow")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0);
                    let in_tok = first.get("inputTokens").and_then(|v| v.as_u64()).unwrap_or(input_tokens);
                    let out_tok = first.get("outputTokens").and_then(|v| v.as_u64()).unwrap_or(output_tokens);
                    let used_tokens = in_tok
                        + first
                            .get("cacheReadInputTokens")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0)
                        + first
                            .get("cacheCreationInputTokens")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0)
                        + out_tok;
                    let cost_usd = total_cost_usd
                        .or_else(|| first.get("costUSD").and_then(|v| v.as_f64()));
                    if context_size > 0 || used_tokens > 0 || cost_usd.is_some() {
                        let _ = events_tx.send(AgentEvent::UsageUpdate {
                            provider: "claude".to_string(),
                            used_tokens,
                            context_size,
                            input_tokens: in_tok,
                            output_tokens: out_tok,
                            cost_usd,
                            rate_limit_status: None,
                            rate_limit_utilization: None,
                            rate_limit_resets_at: None,
                            rate_limit_type: None,
                            five_hour_utilization: None,
                            five_hour_resets_at: None,
                            weekly_utilization: None,
                            weekly_resets_at: None,
                        });
                    }
                }
            }

            let res_text = payload
                .get("result")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            if accumulated_text.is_empty() {
                if let Some(ref text) = res_text {
                    accumulated_text.push_str(text);
                    let _ = events_tx.send(AgentEvent::TextDelta {
                        provider: "claude".to_string(),
                        text: text.clone(),
                    });
                }
            }
            let _ = events_tx.send(AgentEvent::TurnComplete {
                provider: "claude".to_string(),
                usage: Some(TokenUsage {
                    input_tokens,
                    output_tokens,
                }),
                status: status.clone(),
            });

            let error_text = if is_error {
                res_text.or_else(|| Some(format!("Claude CLI turn failed ({status})")))
            } else {
                None
            };
            return Ok(ClaudeEventAction::Finished {
                is_error,
                error_text,
            });
        }
        _ => {}
    }

    Ok(ClaudeEventAction::Continue)
}

fn extract_tool_result_text(content: Option<&serde_json::Value>) -> String {
    match content {
        Some(serde_json::Value::String(s)) => s.chars().take(600).collect(),
        Some(serde_json::Value::Array(arr)) => arr
            .iter()
            .filter_map(|item| item.get("text").and_then(|v| v.as_str()))
            .collect::<Vec<_>>()
            .join("\n")
            .chars()
            .take(600)
            .collect(),
        _ => "completed".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn parses_claude_delta_control_request_and_finishes_on_result() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let approvals = ApprovalBroker::default();
        let cancel = CancellationToken::new();
        let mut acc = String::new();

        let delta = serde_json::json!({
            "type": "stream_event",
            "event": { "delta": { "text": "hello " } }
        });
        let action = parse_claude_stream_event(&delta, &tx, &approvals, &cancel, &mut acc)
            .await
            .expect("delta");
        assert!(matches!(action, ClaudeEventAction::Continue));
        assert_eq!(acc, "hello ");

        let broker_clone = approvals.clone();
        let approver = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(20)).await;
            broker_clone.resolve("req-42", true);
        });

        let ctrl = serde_json::json!({
            "type": "control_request",
            "request_id": "req-42",
            "request": { "tool_name": "Edit", "input": { "file_path": "src/main.rs" } }
        });
        let ctrl_action = parse_claude_stream_event(&ctrl, &tx, &approvals, &cancel, &mut acc)
            .await
            .expect("control");
        approver.await.expect("approver task");

        let ClaudeEventAction::WriteControl(resp) = ctrl_action else {
            panic!("expected WriteControl");
        };
        assert_eq!(
            resp.pointer("/response/response/behavior")
                .and_then(|v| v.as_str()),
            Some("allow")
        );

        let result_evt = serde_json::json!({
            "type": "result",
            "subtype": "success",
            "is_error": false,
            "result": "hello ",
            "modelUsage": {
                "claude-haiku-5-5": {
                    "inputTokens": 10,
                    "outputTokens": 5,
                    "cacheReadInputTokens": 100,
                    "cacheCreationInputTokens": 0,
                    "contextWindow": 200000
                }
            }
        });
        let fin = parse_claude_stream_event(&result_evt, &tx, &approvals, &cancel, &mut acc)
            .await
            .expect("result");
        assert!(matches!(
            fin,
            ClaudeEventAction::Finished {
                is_error: false,
                ..
            }
        ));
        assert!(rx.try_recv().is_ok());
    }

    #[test]
    fn agent_event_serializes_fields_in_camel_case() {
        let ev = AgentEvent::ApprovalRequest {
            provider: "claude".to_string(),
            request_id: "req-1".to_string(),
            tool: "Edit".to_string(),
            file_path: "src/app.ts".to_string(),
            diff: "+line".to_string(),
        };
        let val = serde_json::to_value(&ev).expect("serialize");
        assert_eq!(val.get("type").and_then(|v| v.as_str()), Some("approvalRequest"));
        assert_eq!(val.get("requestId").and_then(|v| v.as_str()), Some("req-1"));
        assert_eq!(val.get("filePath").and_then(|v| v.as_str()), Some("src/app.ts"));
        assert!(val.get("request_id").is_none());

        let usage = AgentEvent::UsageUpdate {
            provider: "claude".to_string(),
            used_tokens: 1000,
            context_size: 200000,
            input_tokens: 800,
            output_tokens: 200,
            cost_usd: Some(0.0025),
            rate_limit_status: None,
            rate_limit_utilization: Some(42.0),
            rate_limit_resets_at: Some("2026-12-07T08:00:00Z".to_string()),
            rate_limit_type: Some("five_hour".to_string()),
            five_hour_utilization: Some(42.0),
            five_hour_resets_at: Some("2026-12-07T08:00:00Z".to_string()),
            weekly_utilization: Some(71.0),
            weekly_resets_at: Some("2026-12-12T21:00:00Z".to_string()),
        };
        let uval = serde_json::to_value(&usage).expect("serialize usage");
        assert_eq!(uval.get("usedTokens").and_then(|v| v.as_u64()), Some(1000));
        assert_eq!(uval.get("contextSize").and_then(|v| v.as_u64()), Some(200000));
    }

    #[tokio::test]
    async fn claude_run_breaks_on_result_and_closes_stdin_without_deadlock() {
        let dir = tempfile::tempdir().expect("tempdir");
        let script_path = dir.path().join("mock-claude.js");
        let shim_path = dir.path().join("mock-claude.cmd");

        /*
            Simulate Claude CLI --input-format stream-json keeping the process
            alive after emitting `result` until stdin reaches EOF.
        */
        std::fs::write(
            &script_path,
            r#"const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
rl.once('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-mock', model: 'claude-haiku-5-5' }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi' } } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'hi' }));
});
rl.on('close', () => process.exit(0));
process.stdin.on('end', () => process.exit(0));
"#,
        )
        .expect("write mock script");

        std::fs::write(
            &shim_path,
            "@ECHO off\r\n\"%dp0%\\node.exe\" \"%dp0%\\mock-claude.js\" %*\r\n",
        )
        .expect("write mock shim");

        let req = BackendRequest {
            workspace_root: dir.path().to_path_buf(),
            provider_id: "claude".to_string(),
            model: "claude-haiku-5-5".to_string(),
            system_prompt: None,
            prompt: "say hi".to_string(),
            attachments: Vec::new(),
            effort: crate::types::ReasoningEffort::Low,
            approval_mode: ApprovalMode::AcceptEdits,
            session_id: None,
            plan_only: false,
            strip_api_keys: true,
            antigravity_transport: "acp".to_string(),
            custom_binary_override: Some(shim_path.display().to_string()),
            custom_cli: None,
            custom_api_provider: None,
            direct_api_vendor: crate::types::DirectApiVendor::Anthropic,
            direct_api_base_url: None,
            local_ai_backend: "auto".to_string(),
            local_ai_base_url: None,
            mcp_servers: Vec::new(),
        };

        let (tx, mut rx) = mpsc::unbounded_channel();
        let out = tokio::time::timeout(
            Duration::from_secs(20),
            run(
                req,
                tx,
                ApprovalBroker::default(),
                JobProcessHandle::new_kill_on_close(),
                CancellationToken::new(),
            ),
        )
        .await
        .expect("claude::run must not deadlock waiting for stdout EOF after result")
        .expect("claude::run should succeed");

        assert_eq!(out, "hi");
        let mut saw_delta = false;
        let mut saw_complete = false;
        while let Ok(ev) = rx.try_recv() {
            match ev {
                AgentEvent::TextDelta { text, .. } if text == "hi" => saw_delta = true,
                AgentEvent::TurnComplete { .. } => saw_complete = true,
                _ => {}
            }
        }
        assert!(saw_delta);
        assert!(saw_complete);
    }
}
