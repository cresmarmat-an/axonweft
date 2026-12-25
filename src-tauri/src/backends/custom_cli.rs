use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use crate::backends::{ApprovalBroker, BackendRequest};
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_tokio_command, resolve_executable, JobProcessHandle};
use crate::types::{AgentEvent, CustomCliProtocol};

/*
    Execute a turn against a user-registered Custom CLI binary supporting ACP,
    NDJSON, or plain UTF-8 stdout streaming with prompt delivery over stdin.
*/
pub async fn run(
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    _approvals: ApprovalBroker,
    job: JobProcessHandle,
    cancel: CancellationToken,
) -> AxonResult<String> {
    let custom = req.custom_cli.as_ref().ok_or_else(|| {
        AxonError::ProviderUnavailable(format!("Missing Custom CLI definition for {}", req.provider_id))
    })?;

    let resolved = resolve_executable(&custom.binary, Some(&custom.binary)).ok_or_else(|| {
        AxonError::ProviderUnavailable(format!("Custom CLI binary '{}' not found", custom.binary))
    })?;

    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    let model_val = if req.model.trim() == "default" {
        ""
    } else {
        req.model.trim()
    };
    let mut expanded_args: Vec<String> = Vec::new();
    let mut prompt_injected_in_args = false;
    let mut idx = 0usize;
    while idx < custom.args_template.len() {
        let arg = &custom.args_template[idx];
        if (arg == "--model" || arg == "-m")
            && custom
                .args_template
                .get(idx + 1)
                .is_some_and(|next| next == "{model}")
            && model_val.is_empty()
        {
            idx += 2;
            continue;
        }
        if arg.contains("{prompt}") {
            prompt_injected_in_args = true;
        }
        let expanded = arg
            .replace("{model}", model_val)
            .replace("{effort}", req.effort.as_cli_flag())
            .replace("{prompt}", &req.prompt);
        if !expanded.is_empty() {
            expanded_args.push(expanded);
        }
        idx += 1;
    }
    if !prompt_injected_in_args && custom.prompt_mode.eq_ignore_ascii_case("arg") {
        expanded_args.push(req.prompt.clone());
        prompt_injected_in_args = true;
    }
    cmd.args(expanded_args);
    for (k, v) in &custom.env_vars {
        if !k.trim().is_empty() {
            cmd.env(k.trim(), v);
        }
    }

    cmd.current_dir(&req.workspace_root);
    cmd.stdin(if prompt_injected_in_args && custom.protocol != CustomCliProtocol::Acp {
        Stdio::null()
    } else {
        Stdio::piped()
    });
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    configure_tokio_command(&mut cmd);

    let mut child = cmd.spawn()?;
    if let Some(pid) = child.id() {
        job.assign_pid(pid);
    }

    if let Some(mut stdin) = child.stdin.take() {
        if custom.protocol == CustomCliProtocol::Acp {
            let init = serde_json::json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "session/prompt",
                "params": { "prompt": [{ "type": "text", "text": req.prompt }] }
            });
            let mut line = serde_json::to_string(&init)?;
            line.push('\n');
            stdin.write_all(line.as_bytes()).await?;
        } else if !prompt_injected_in_args {
            stdin.write_all(req.prompt.as_bytes()).await?;
        }
        stdin.flush().await?;
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AxonError::ProcessFailed("Failed to open custom CLI stdout".to_string()))?;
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

        let chunk_opt = match custom.protocol {
            CustomCliProtocol::Acp => {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(raw.trim()) {
                    let update_kind = val
                        .pointer("/params/update/sessionUpdate")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    if matches!(
                        update_kind,
                        "user_message_chunk"
                            | "available_commands_update"
                            | "current_mode_update"
                            | "agent_thought_chunk"
                    ) {
                        None
                    } else if update_kind == "agent_message_chunk" {
                        val.pointer("/params/update/content/text")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                    } else if val.get("jsonrpc").is_some() {
                        None
                    } else {
                        val.get("text")
                            .or_else(|| val.get("delta"))
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                    }
                } else {
                    Some(format!("{raw}\n"))
                }
            }
            CustomCliProtocol::Ndjson => {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(raw.trim()) {
                    let role = val.get("role").and_then(|v| v.as_str()).unwrap_or("");
                    if role == "user" || role == "system" {
                        None
                    } else {
                        val.get("text")
                            .or_else(|| val.get("delta"))
                            .or_else(|| val.pointer("/params/update/content/text"))
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                    }
                } else {
                    Some(format!("{raw}\n"))
                }
            }
            CustomCliProtocol::Plain => Some(format!("{raw}\n")),
        };

        if let Some(chunk) = chunk_opt {
            accumulated.push_str(&chunk);
            let _ = events_tx.send(AgentEvent::TextDelta {
                provider: custom.id.clone(),
                text: chunk,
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
            format!("Custom CLI '{}' exited with {status}", custom.name)
        };
        return Err(AxonError::ProcessFailed(detail));
    }

    let _ = events_tx.send(AgentEvent::TurnComplete {
        provider: custom.id.clone(),
        usage: None,
        status: "success".to_string(),
    });
    Ok(accumulated)
}
