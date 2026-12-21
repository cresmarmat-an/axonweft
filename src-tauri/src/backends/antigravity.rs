use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use crate::backends::{ApprovalBroker, BackendRequest};
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_tokio_command, resolve_executable, JobProcessHandle};
use crate::types::{AgentEvent, ApprovalMode, PlanTaskEntry, TokenUsage};

/*
    Execute a turn against the official Antigravity CLI (`agy`).
    Supports primary ACP JSON-RPC stdio transport (`agy acp`) with live thinking
    chunks, tool call updates, image attachments, model selection, and proper
    optionId permission replies, plus headless stream-json transport.
*/
pub async fn run(
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    approvals: ApprovalBroker,
    job: JobProcessHandle,
    cancel: CancellationToken,
) -> AxonResult<String> {
    let resolved = resolve_executable("agy", req.custom_binary_override.as_deref())
        .ok_or_else(|| AxonError::ProviderUnavailable("Antigravity CLI (`agy`) not found".to_string()))?;

    if req.antigravity_transport == "stream-json" {
        run_stream_json(resolved, req, events_tx, job, cancel).await
    } else {
        run_acp(resolved, req, events_tx, approvals, job, cancel).await
    }
}

async fn run_acp(
    resolved: crate::process::ResolvedCommand,
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    approvals: ApprovalBroker,
    job: JobProcessHandle,
    cancel: CancellationToken,
) -> AxonResult<String> {
    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    cmd.arg("acp");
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
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open agy acp stdin".to_string()))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open agy acp stdout".to_string()))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open agy acp stderr".to_string()))?;

    let stderr_task = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr).lines();
        let mut buf = String::new();
        while let Ok(Some(line)) = reader.next_line().await {
            if !buf.is_empty() {
                buf.push('\n');
            }
            buf.push_str(&line);
        }
        buf
    });

    let init_req = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": 1,
            "clientCapabilities": {}
        }
    });
    write_jsonrpc_line(&mut stdin, &init_req).await?;

    let mut lines = BufReader::new(stdout).lines();
    let mut accumulated = String::new();
    let mut session_requested = false;
    let mut tried_session_load = false;
    let mut prompt_sent = false;
    let mut active_session_id = req.session_id.clone().unwrap_or_default();
    let mcp_entries: Vec<serde_json::Value> = req
        .mcp_servers
        .iter()
        .filter(|m| m.enabled && !m.command.trim().is_empty())
        .map(|m| {
            serde_json::json!({
                "name": m.name,
                "command": m.command,
                "args": m.args,
                "env": []
            })
        })
        .collect();

    loop {
        let line_res = tokio::select! {
            _ = cancel.cancelled() => {
                job.terminate_tree();
                let _ = child.kill().await;
                return Err(AxonError::Canceled);
            }
            line = lines.next_line() => line?,
        };
        let Some(raw) = line_res else {
            break;
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };

        if msg.get("id").and_then(|v| v.as_i64()) == Some(1) && !session_requested {
            if let Some(err_obj) = msg.get("error") {
                let err_msg = err_obj
                    .get("message")
                    .and_then(|v| v.as_str())
                    .unwrap_or("agy acp initialize failed");
                return Err(AxonError::ProcessFailed(err_msg.to_string()));
            }
            if !active_session_id.trim().is_empty() {
                let session_load = serde_json::json!({
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "session/load",
                    "params": {
                        "sessionId": active_session_id,
                        "cwd": req.workspace_root.display().to_string(),
                        "mcpServers": mcp_entries
                    }
                });
                write_jsonrpc_line(&mut stdin, &session_load).await?;
                tried_session_load = true;
            } else {
                let session_new = serde_json::json!({
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "session/new",
                    "params": {
                        "cwd": req.workspace_root.display().to_string(),
                        "mcpServers": mcp_entries
                    }
                });
                write_jsonrpc_line(&mut stdin, &session_new).await?;
            }
            session_requested = true;
            continue;
        }

        let rpc_msg_id = msg.get("id").and_then(|v| v.as_i64());
        if (rpc_msg_id == Some(2) || rpc_msg_id == Some(22)) && !prompt_sent {
            if let Some(err_obj) = msg.get("error") {
                if rpc_msg_id == Some(2) && tried_session_load {
                    tried_session_load = false;
                    active_session_id.clear();
                    let session_new = serde_json::json!({
                        "jsonrpc": "2.0",
                        "id": 22,
                        "method": "session/new",
                        "params": {
                            "cwd": req.workspace_root.display().to_string(),
                            "mcpServers": mcp_entries
                        }
                    });
                    write_jsonrpc_line(&mut stdin, &session_new).await?;
                    continue;
                }
                let err_msg = err_obj
                    .get("message")
                    .and_then(|v| v.as_str())
                    .unwrap_or("agy acp session/new failed");
                return Err(AxonError::ProcessFailed(err_msg.to_string()));
            }
            if let Some(sid) = msg.pointer("/result/sessionId").and_then(|v| v.as_str()) {
                active_session_id = sid.to_string();
            }
            if !active_session_id.trim().is_empty() {
                let _ = events_tx.send(AgentEvent::SessionInit {
                    provider: "antigravity".to_string(),
                    session_id: active_session_id.clone(),
                    model: req.model.clone(),
                });
            }

            let model_trim = req.model.trim();
            if !model_trim.is_empty() && model_trim != "default" {
                let set_model_req = serde_json::json!({
                    "jsonrpc": "2.0",
                    "id": 20,
                    "method": "session/set_model",
                    "params": {
                        "sessionId": active_session_id,
                        "modelId": model_trim
                    }
                });
                let _ = write_jsonrpc_line(&mut stdin, &set_model_req).await;
            }

            let mut prompt_blocks = Vec::new();
            for att in &req.attachments {
                if att.is_image {
                    if let Some(ref b64) = att.base64_data {
                        prompt_blocks.push(serde_json::json!({
                            "type": "image",
                            "data": b64,
                            "mimeType": att.mime_type
                        }));
                    }
                }
            }
            prompt_blocks.push(serde_json::json!({
                "type": "text",
                "text": req.prompt
            }));

            let prompt_req = serde_json::json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "session/prompt",
                "params": {
                    "sessionId": active_session_id,
                    "prompt": prompt_blocks
                }
            });
            write_jsonrpc_line(&mut stdin, &prompt_req).await?;
            prompt_sent = true;
            continue;
        }

        if msg.get("method").and_then(|v| v.as_str()) == Some("session/request_permission") {
            let rpc_id = msg.get("id").cloned().unwrap_or(serde_json::json!("1"));
            let tool_kind = msg
                .pointer("/params/toolCall/kind")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let tool_name = msg
                .pointer("/params/toolCall/name")
                .and_then(|v| v.as_str())
                .unwrap_or("Tool")
                .to_string();
            let tool_title = msg
                .pointer("/params/toolCall/title")
                .and_then(|v| v.as_str())
                .unwrap_or(&tool_name)
                .to_string();

            let auto_allow = !req.plan_only
                && (req.approval_mode == ApprovalMode::Auto
                    || (req.approval_mode == ApprovalMode::AcceptEdits
                        && matches!(tool_kind, "edit" | "read" | "search")));

            let approved = if req.plan_only || req.approval_mode == ApprovalMode::Plan {
                matches!(tool_kind, "read" | "search")
            } else if auto_allow {
                true
            } else {
                let req_id = format!("agy-perm-{}", rpc_id.to_string().trim_matches('"'));
                let diff = format_acp_tool_preview(msg.pointer("/params/toolCall"));
                let rx = approvals.register(req_id.clone());
                let _ = events_tx.send(AgentEvent::ApprovalRequest {
                    provider: "antigravity".to_string(),
                    request_id: req_id,
                    tool: tool_name,
                    file_path: tool_title,
                    diff,
                });
                tokio::select! {
                    _ = cancel.cancelled() => {
                        job.terminate_tree();
                        let _ = child.kill().await;
                        return Err(AxonError::Canceled);
                    }
                    res = rx => res.unwrap_or(false),
                }
            };

            let option_id = resolve_acp_permission_option_id(msg.pointer("/params/options"), approved);
            let reply = serde_json::json!({
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {
                    "outcome": {
                        "outcome": "selected",
                        "optionId": option_id
                    }
                }
            });
            write_jsonrpc_line(&mut stdin, &reply).await?;
            continue;
        }

        if msg.get("method").and_then(|v| v.as_str()) == Some("session/update") {
            if prompt_sent {
                if let Some(update) = msg.pointer("/params/update") {
                    handle_acp_session_update(update, &events_tx, &mut accumulated);
                }
            }
            continue;
        }

        if msg.get("id").and_then(|v| v.as_i64()) == Some(3) {
            if let Some(err_obj) = msg.get("error") {
                let err_msg = err_obj
                    .get("message")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Antigravity ACP prompt failed");
                let _ = events_tx.send(AgentEvent::Error {
                    provider: "antigravity".to_string(),
                    message: err_msg.to_string(),
                });
                drop(stdin);
                let _ = child.kill().await;
                return Err(AxonError::ProcessFailed(err_msg.to_string()));
            }

            let usage = msg.pointer("/result/usage").map(|u| TokenUsage {
                input_tokens: u.get("inputTokens").and_then(|v| v.as_u64()).unwrap_or(0),
                output_tokens: u.get("outputTokens").and_then(|v| v.as_u64()).unwrap_or(0),
            });
            let _ = events_tx.send(AgentEvent::TurnComplete {
                provider: "antigravity".to_string(),
                usage,
                status: msg
                    .pointer("/result/stopReason")
                    .and_then(|v| v.as_str())
                    .unwrap_or("end_turn")
                    .to_string(),
            });
            break;
        }
    }

    drop(stdin);
    let _ = child.kill().await;
    let _ = child.wait().await;
    let stderr_text = stderr_task.await.unwrap_or_default();
    if accumulated.trim().is_empty() && !stderr_text.trim().is_empty() {
        return Err(AxonError::ProcessFailed(stderr_text.trim().to_string()));
    }
    Ok(accumulated)
}

/*
    Resolve the exact ACP permission optionId advertised by the server (for example
    "allow" or "deny") instead of hardcoding a kind name that the server rejects.
*/
pub fn resolve_acp_permission_option_id(
    options: Option<&serde_json::Value>,
    approved: bool,
) -> String {
    if let Some(arr) = options.and_then(|v| v.as_array()) {
        for opt in arr {
            let kind = opt.get("kind").and_then(|v| v.as_str()).unwrap_or("");
            let opt_id = opt.get("optionId").and_then(|v| v.as_str());
            if approved && kind.starts_with("allow") {
                if let Some(id) = opt_id {
                    return id.to_string();
                }
            }
            if !approved && kind.starts_with("reject") {
                if let Some(id) = opt_id {
                    return id.to_string();
                }
            }
        }
    }
    if approved {
        "allow".to_string()
    } else {
        "deny".to_string()
    }
}

fn format_acp_tool_preview(tool_call: Option<&serde_json::Value>) -> String {
    let Some(tc) = tool_call else {
        return "Permission requested".to_string();
    };
    let name = tc.get("name").and_then(|v| v.as_str()).unwrap_or("tool");
    let title = tc.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let raw_input = tc.get("rawInput").or_else(|| tc.get("args"));
    let pretty = raw_input
        .and_then(|v| serde_json::to_string_pretty(v).ok())
        .unwrap_or_default();
    format!("Tool: {name}\nAction: {title}\n\n{pretty}")
}

fn handle_acp_session_update(
    update: &serde_json::Value,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    accumulated: &mut String,
) {
    let kind = update
        .get("sessionUpdate")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    match kind {
        "agent_thought_chunk" => {
            if let Some(text) = update.pointer("/content/text").and_then(|v| v.as_str()) {
                let _ = events_tx.send(AgentEvent::ReasoningDelta {
                    provider: "antigravity".to_string(),
                    text: text.to_string(),
                });
            }
        }
        "agent_message_chunk" => {
            if let Some(text) = update.pointer("/content/text").and_then(|v| v.as_str()) {
                accumulated.push_str(text);
                let _ = events_tx.send(AgentEvent::TextDelta {
                    provider: "antigravity".to_string(),
                    text: text.to_string(),
                });
            }
        }
        "tool_call" => {
            let call_id = update
                .get("toolCallId")
                .and_then(|v| v.as_str())
                .unwrap_or("call")
                .to_string();
            let tool = update
                .get("name")
                .or_else(|| update.get("kind"))
                .and_then(|v| v.as_str())
                .unwrap_or("Tool")
                .to_string();
            let target = update
                .get("title")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let input = update
                .get("rawInput")
                .or_else(|| update.get("input"))
                .or_else(|| update.get("args"))
                .or_else(|| update.get("arguments"))
                .cloned()
                .unwrap_or(serde_json::Value::Null);
            let _ = events_tx.send(AgentEvent::ToolCall {
                provider: "antigravity".to_string(),
                call_id,
                tool,
                target,
                input,
            });
        }
        "tool_call_update" => {
            let call_id = update
                .get("toolCallId")
                .and_then(|v| v.as_str())
                .unwrap_or("call")
                .to_string();
            let raw_input_opt = update
                .get("rawInput")
                .or_else(|| update.get("input"))
                .or_else(|| update.get("args"))
                .filter(|v| !v.is_null() && v.as_object().map(|m| !m.is_empty()).unwrap_or(true))
                .cloned();
            if let Some(updated_input) = raw_input_opt {
                let tool = update
                    .get("name")
                    .or_else(|| update.get("kind"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("Tool")
                    .to_string();
                let target = update
                    .get("title")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                let _ = events_tx.send(AgentEvent::ToolCall {
                    provider: "antigravity".to_string(),
                    call_id: call_id.clone(),
                    tool,
                    target,
                    input: updated_input,
                });
            }
            let status = update.get("status").and_then(|v| v.as_str()).unwrap_or("");
            if matches!(
                status,
                "completed" | "done" | "failed" | "error" | "cancelled" | "canceled"
            ) {
                let output = update
                    .pointer("/rawOutput/output")
                    .or_else(|| update.pointer("/rawOutput/stdout"))
                    .or_else(|| update.get("rawOutput"))
                    .or_else(|| update.pointer("/content/0/content/text"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.chars().take(4000).collect())
                    .unwrap_or_else(|| status.to_string());
                let _ = events_tx.send(AgentEvent::ToolResult {
                    provider: "antigravity".to_string(),
                    call_id,
                    output,
                    is_error: matches!(status, "failed" | "error" | "cancelled" | "canceled"),
                });
            }
        }
        "plan" => {
            if let Some(arr) = update.get("entries").and_then(|v| v.as_array()) {
                let entries: Vec<PlanTaskEntry> = arr
                    .iter()
                    .filter_map(|item| {
                        let title = item
                            .get("content")
                            .or_else(|| item.get("title"))
                            .and_then(|v| v.as_str())
                            .map(str::trim)
                            .filter(|s| !s.is_empty())?;
                        let raw_status = item
                            .get("status")
                            .and_then(|v| v.as_str())
                            .unwrap_or("pending")
                            .trim()
                            .to_ascii_lowercase();
                        let status = match raw_status.as_str() {
                            "completed" | "done" | "complete" => "done",
                            "in_progress" | "in-progress" | "active" => "in_progress",
                            _ => "pending",
                        };
                        Some(PlanTaskEntry {
                            title: title.to_string(),
                            status: status.to_string(),
                        })
                    })
                    .collect();
                if !entries.is_empty() {
                    let _ = events_tx.send(AgentEvent::PlanUpdate {
                        provider: "antigravity".to_string(),
                        entries,
                    });
                }
            }
        }
        "usage_update" => {
            let used = update.get("used").and_then(|v| v.as_u64()).unwrap_or(0);
            let size = update.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            if size > 0 {
                let _ = events_tx.send(AgentEvent::UsageUpdate {
                    provider: "antigravity".to_string(),
                    used_tokens: used,
                    context_size: size,
                    input_tokens: 0,
                    output_tokens: 0,
                    cost_usd: None,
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
        "user_message_chunk" | "available_commands_update" | "current_mode_update" => {}
        _ => {}
    }
}

async fn run_stream_json(
    resolved: crate::process::ResolvedCommand,
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    job: JobProcessHandle,
    cancel: CancellationToken,
) -> AxonResult<String> {
    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    cmd.args([
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--effort",
        req.effort.as_cli_flag(),
    ]);
    let model_trim = req.model.trim();
    if !model_trim.is_empty() && model_trim != "default" {
        cmd.args(["--model", model_trim]);
    }
    if let Some(conv) = req.session_id.as_deref().filter(|s| !s.trim().is_empty()) {
        cmd.args(["--conversation", conv]);
    }
    let mode = if req.plan_only || req.approval_mode == ApprovalMode::Plan {
        "plan"
    } else if req.approval_mode == ApprovalMode::AcceptEdits {
        "accept-edits"
    } else {
        "auto"
    };
    cmd.args(["--mode", mode]);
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
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open agy stdin".to_string()))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open agy stdout".to_string()))?;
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

    let payload = serde_json::json!({ "type": "user", "text": req.prompt });
    write_jsonrpc_line(&mut stdin, &payload).await?;
    drop(stdin);

    let mut lines = BufReader::new(stdout).lines();
    let mut accumulated = String::new();
    loop {
        let line_res = tokio::select! {
            _ = cancel.cancelled() => {
                job.terminate_tree();
                let _ = child.kill().await;
                return Err(AxonError::Canceled);
            }
            line = lines.next_line() => line?,
        };
        let Some(raw) = line_res else {
            break;
        };
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(raw.trim()) {
            let is_result = val.get("type").and_then(|v| v.as_str()) == Some("result");
            parse_agy_stream_line(&val, &events_tx, &mut accumulated);
            if is_result {
                break;
            }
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
            format!("agy exited with {status}")
        };
        return Err(AxonError::ProcessFailed(detail));
    }
    Ok(accumulated)
}

pub fn parse_agy_stream_line(
    val: &serde_json::Value,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    accumulated: &mut String,
) {
    match val.get("type").and_then(|v| v.as_str()).unwrap_or("") {
        "init" => {
            if let Some(cid) = val.get("conversation_id").and_then(|v| v.as_str()) {
                let _ = events_tx.send(AgentEvent::SessionInit {
                    provider: "antigravity".to_string(),
                    session_id: cid.to_string(),
                    model: val
                        .get("model")
                        .and_then(|v| v.as_str())
                        .unwrap_or("agy")
                        .to_string(),
                });
            }
        }
        "step_update" => {
            if let Some(text) = val.get("text").and_then(|v| v.as_str()) {
                accumulated.push_str(text);
                let _ = events_tx.send(AgentEvent::TextDelta {
                    provider: "antigravity".to_string(),
                    text: text.to_string(),
                });
            }
        }
        "result" => {
            if accumulated.is_empty() {
                if let Some(text) = val.get("text").and_then(|v| v.as_str()) {
                    accumulated.push_str(text);
                }
            }
            let _ = events_tx.send(AgentEvent::TurnComplete {
                provider: "antigravity".to_string(),
                usage: None,
                status: "success".to_string(),
            });
        }
        _ => {}
    }
}

async fn write_jsonrpc_line(
    stdin: &mut tokio::process::ChildStdin,
    value: &serde_json::Value,
) -> AxonResult<()> {
    let mut line = serde_json::to_string(value)?;
    line.push('\n');
    stdin.write_all(line.as_bytes()).await?;
    stdin.flush().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_agy_stream_json_events() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut acc = String::new();
        parse_agy_stream_line(
            &serde_json::json!({ "type": "step_update", "text": "compiled" }),
            &tx,
            &mut acc,
        );
        assert_eq!(acc, "compiled");
        assert!(rx.try_recv().is_ok());
    }

    #[test]
    fn resolves_real_acp_option_ids_for_allow_and_deny() {
        let options = serde_json::json!([
            { "kind": "allow_once", "name": "Allow", "optionId": "allow" },
            { "kind": "reject_once", "name": "Deny", "optionId": "deny" }
        ]);
        assert_eq!(resolve_acp_permission_option_id(Some(&options), true), "allow");
        assert_eq!(resolve_acp_permission_option_id(Some(&options), false), "deny");
    }

    #[test]
    fn routes_thought_and_message_chunks_separately() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut acc = String::new();
        handle_acp_session_update(
            &serde_json::json!({
                "sessionUpdate": "agent_thought_chunk",
                "content": { "type": "text", "text": "Checking files..." }
            }),
            &tx,
            &mut acc,
        );
        handle_acp_session_update(
            &serde_json::json!({
                "sessionUpdate": "agent_message_chunk",
                "content": { "type": "text", "text": "Done." }
            }),
            &tx,
            &mut acc,
        );
        assert_eq!(acc, "Done.");
        assert!(matches!(rx.try_recv(), Ok(AgentEvent::ReasoningDelta { .. })));
        assert!(matches!(rx.try_recv(), Ok(AgentEvent::TextDelta { .. })));
    }

    #[test]
    fn ignores_user_chunks_and_emits_plan_updates() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut acc = String::new();
        handle_acp_session_update(
            &serde_json::json!({
                "sessionUpdate": "user_message_chunk",
                "content": { "type": "text", "text": "You are operating inside Axonweft..." }
            }),
            &tx,
            &mut acc,
        );
        assert!(acc.is_empty());
        assert!(rx.try_recv().is_err());

        handle_acp_session_update(
            &serde_json::json!({
                "sessionUpdate": "plan",
                "entries": [
                    { "content": "Inspect codebase", "status": "completed" },
                    { "content": "Run unit tests", "status": "in_progress" }
                ]
            }),
            &tx,
            &mut acc,
        );
        match rx.try_recv() {
            Ok(AgentEvent::PlanUpdate { entries, .. }) => {
                assert_eq!(entries.len(), 2);
                assert_eq!(entries[0].status, "done");
                assert_eq!(entries[1].status, "in_progress");
            }
            other => panic!("Expected PlanUpdate, got {other:?}"),
        }
    }
}
