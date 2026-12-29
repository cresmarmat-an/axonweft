use std::io::{BufRead, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use uuid::Uuid;
use crate::browser::fetch_url_preview;
use crate::devtools::run_workspace_diagnostics;
use crate::engine::ExecutionEngine;
use crate::memory::{apply_mcp_memory_mutation, load_or_init_project_memory};
use crate::process::{configure_tokio_command, resolve_executable};
use crate::security::{check_command_denied, TrustStore};
use crate::storage::load_project_config;
use crate::symbols::index_workspace_symbols;
use crate::system_info::capture_screen_region_png_base64;
use crate::tasks::BackgroundTaskManager;
use crate::terminal::TerminalManager;
use crate::types::{McpProbeResult, McpServerConfig, SubagentSpec};

#[derive(Clone)]
pub struct HarnessBridgeHandle {
    pub port: u16,
    pub token: String,
    active_workspace: Arc<Mutex<Option<PathBuf>>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BrowserNavigatePayload {
    url: String,
    open_panel: bool,
}

#[derive(Deserialize)]
struct BridgeRpcRequest {
    token: String,
    tool: String,
    #[serde(default)]
    args: serde_json::Value,
}

#[derive(Serialize, Deserialize)]
struct BridgeRpcResponse {
    ok: bool,
    text: String,
}

impl HarnessBridgeHandle {
    pub fn set_active_workspace(&self, root: PathBuf) {
        if let Ok(mut guard) = self.active_workspace.lock() {
            *guard = Some(root);
        }
    }

    /*
        Build an McpServerConfig that points local agent CLIs (Claude Code,
        Antigravity ACP) back to this running Axonweft instance via
        `axonweft.exe --mcp-bridge <port> <token>`.
    */
    pub fn as_mcp_server_config(&self) -> Option<McpServerConfig> {
        let exe = std::env::current_exe().ok()?;
        Some(McpServerConfig {
            id: "axonweft-harness-builtin".to_string(),
            name: "axonweft".to_string(),
            command: exe.display().to_string(),
            args: vec![
                "--mcp-bridge".to_string(),
                self.port.to_string(),
                self.token.clone(),
            ],
            deferred: false,
            enabled: true,
        })
    }
}

/*
    Start the localhost-only authenticated RPC server that backs the built-in
    Axonweft MCP bridge so connected agents can open/inspect the Built-in
    Browser, run terminal commands, and manage Background Tasks natively.
*/
pub fn start_harness_bridge(
    app: Option<AppHandle>,
    tasks: BackgroundTaskManager,
    terminal: TerminalManager,
    trust_store: TrustStore,
    engine: ExecutionEngine,
) -> Option<HarnessBridgeHandle> {
    let std_listener = std::net::TcpListener::bind("127.0.0.1:0").ok()?;
    std_listener.set_nonblocking(true).ok()?;
    let port = std_listener.local_addr().ok()?.port();
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let active_workspace: Arc<Mutex<Option<PathBuf>>> = Arc::new(Mutex::new(None));

    let handle = HarnessBridgeHandle {
        port,
        token: token.clone(),
        active_workspace: active_workspace.clone(),
    };

    let server_fut = async move {
        let Ok(listener) = TcpListener::from_std(std_listener) else {
            return;
        };
        while let Ok((stream, _)) = listener.accept().await {
            let expected_token = token.clone();
            let app_ref = app.clone();
            let tasks_ref = tasks.clone();
            let term_ref = terminal.clone();
            let trust_ref = trust_store.clone();
            let engine_ref = engine.clone();
            let ws_ref = active_workspace.clone();

            tokio::spawn(async move {
                let (reader, mut writer) = stream.into_split();
                let mut lines = BufReader::new(reader).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if line.trim().is_empty() {
                        continue;
                    }
                    let resp = match serde_json::from_str::<BridgeRpcRequest>(&line) {
                        Ok(req) if req.token == expected_token => {
                            dispatch_bridge_tool(
                                &app_ref,
                                &tasks_ref,
                                &term_ref,
                                &trust_ref,
                                &engine_ref,
                                &ws_ref,
                                &req.tool,
                                &req.args,
                            )
                            .await
                        }
                        Ok(_) => BridgeRpcResponse {
                            ok: false,
                            text: "Unauthorized bridge token".to_string(),
                        },
                        Err(e) => BridgeRpcResponse {
                            ok: false,
                            text: format!("Invalid bridge request: {e}"),
                        },
                    };
                    if let Ok(mut encoded) = serde_json::to_string(&resp) {
                        encoded.push('\n');
                        if writer.write_all(encoded.as_bytes()).await.is_err() {
                            break;
                        }
                        let _ = writer.flush().await;
                    }
                }
            });
        }
    };

    if let Ok(rt) = tokio::runtime::Handle::try_current() {
        rt.spawn(server_fut);
    } else {
        tauri::async_runtime::spawn(server_fut);
    }

    Some(handle)
}

#[allow(clippy::too_many_arguments)]
async fn dispatch_bridge_tool(
    app: &Option<AppHandle>,
    tasks: &BackgroundTaskManager,
    terminal: &TerminalManager,
    trust_store: &TrustStore,
    engine: &ExecutionEngine,
    workspace: &Arc<Mutex<Option<PathBuf>>>,
    tool: &str,
    args: &serde_json::Value,
) -> BridgeRpcResponse {
    let cwd = workspace
        .lock()
        .ok()
        .and_then(|g| g.clone());

    match tool {
        "axonweft_browser_open" => {
            let url = args
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if url.is_empty() {
                return BridgeRpcResponse {
                    ok: false,
                    text: "Missing required `url` argument.".to_string(),
                };
            }
            if let Some(ref handle) = app {
                let _ = handle.emit(
                    "browser://navigate",
                    BrowserNavigatePayload {
                        url: url.to_string(),
                        open_panel: true,
                    },
                );
            }
            match fetch_url_preview(url).await {
                Ok(res) => BridgeRpcResponse {
                    ok: true,
                    text: format!(
                        "Opened Built-in Browser to {} (HTTP {}).\nTitle: {}\nFrame blocked: {}\n\nExcerpt:\n{}",
                        res.final_url,
                        res.status,
                        res.title,
                        res.frame_blocked,
                        res.text_excerpt.chars().take(3500).collect::<String>()
                    ),
                },
                Err(err) => BridgeRpcResponse {
                    ok: true,
                    text: format!(
                        "Opened Built-in Browser panel to {url}. (HTTP probe note: {err})"
                    ),
                },
            }
        }
        "axonweft_browser_fetch" => {
            let url = args
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            match fetch_url_preview(url).await {
                Ok(res) => {
                    let links_preview: Vec<String> = res
                        .links
                        .iter()
                        .take(15)
                        .map(|l| format!("- {} -> {}", l.label, l.href))
                        .collect();
                    BridgeRpcResponse {
                        ok: true,
                        text: format!(
                            "URL: {}\nHTTP Status: {}\nTitle: {}\nContent-Type: {}\n\nText:\n{}\n\nLinks:\n{}",
                            res.final_url,
                            res.status,
                            res.title,
                            res.content_type,
                            res.text_excerpt.chars().take(6000).collect::<String>(),
                            links_preview.join("\n")
                        ),
                    }
                }
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_terminal_run" => {
            let command = args
                .get("command")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let interactive = args
                .get("interactive")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if command.is_empty() {
                return BridgeRpcResponse {
                    ok: false,
                    text: "Missing required `command` argument.".to_string(),
                };
            }
            let Some(root) = cwd else {
                return BridgeRpcResponse {
                    ok: false,
                    text: "No active workspace open in Axonweft.".to_string(),
                };
            };
            if !trust_store.is_trusted(&root).unwrap_or(false) {
                return BridgeRpcResponse {
                    ok: false,
                    text: "Workspace is in Restricted Mode; trust the folder before running commands.".to_string(),
                };
            }
            if let Ok(cfg) = load_project_config(&root) {
                if let Some(rule) = check_command_denied(command, &cfg.deny_rules) {
                    return BridgeRpcResponse {
                        ok: false,
                        text: format!("Blocked by workspace deny rule: {rule}"),
                    };
                }
            }
            if interactive {
                let ids = terminal.active_ids();
                if let Some(first_id) = ids.first() {
                    if terminal.write_input(first_id, &format!("{command}\r")).is_ok() {
                        return BridgeRpcResponse {
                            ok: true,
                            text: format!(
                                "Sent `{command}` to active interactive terminal tab ({first_id})."
                            ),
                        };
                    }
                }
            }
            let mut cmd = if cfg!(windows) {
                let mut c = tokio::process::Command::new("powershell.exe");
                c.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command]);
                c
            } else {
                let mut c = tokio::process::Command::new("sh");
                c.args(["-lc", command]);
                c
            };
            cmd.current_dir(&root)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            configure_tokio_command(&mut cmd);

            match tokio::time::timeout(Duration::from_secs(60), cmd.output()).await {
                Ok(Ok(out)) => {
                    let stdout = String::from_utf8_lossy(&out.stdout);
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    let combined = format!("{stdout}{stderr}");
                    BridgeRpcResponse {
                        ok: out.status.success(),
                        text: format!(
                            "Exit code: {}\n{}",
                            out.status.code().unwrap_or(-1),
                            combined.chars().take(6000).collect::<String>()
                        ),
                    }
                }
                Ok(Err(e)) => BridgeRpcResponse {
                    ok: false,
                    text: format!("Failed to execute command: {e}"),
                },
                Err(_) => BridgeRpcResponse {
                    ok: false,
                    text: "Command timed out after 60s. Use axonweft_task_start for long-running servers.".to_string(),
                },
            }
        }
        "axonweft_task_start" => {
            let Some(root) = cwd else {
                return BridgeRpcResponse {
                    ok: false,
                    text: "No active workspace open in Axonweft.".to_string(),
                };
            };
            if !trust_store.is_trusted(&root).unwrap_or(false) {
                return BridgeRpcResponse {
                    ok: false,
                    text: "Workspace is in Restricted Mode; trust the folder before starting background tasks.".to_string(),
                };
            }
            let label = args
                .get("label")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let command = args
                .get("command")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if let Ok(cfg) = load_project_config(&root) {
                if let Some(rule) = check_command_denied(&command, &cfg.deny_rules) {
                    return BridgeRpcResponse {
                        ok: false,
                        text: format!("Blocked by workspace deny rule: {rule}"),
                    };
                }
            }
            match tasks.start(app.clone(), &root, label, command) {
                Ok(info) => BridgeRpcResponse {
                    ok: true,
                    text: serde_json::to_string_pretty(&info).unwrap_or_else(|_| info.id),
                },
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_task_list" => {
            let list = tasks.list();
            BridgeRpcResponse {
                ok: true,
                text: serde_json::to_string_pretty(&list).unwrap_or_else(|_| "[]".to_string()),
            }
        }
        "axonweft_task_logs" => {
            let id = args.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let tail = args.get("tail").and_then(|v| v.as_u64()).unwrap_or(60) as usize;
            match tasks.read_logs(id, tail) {
                Ok(lines) => BridgeRpcResponse {
                    ok: true,
                    text: lines.join("\n"),
                },
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_task_stop" => {
            let id = args.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let stopped = tasks.stop(id);
            BridgeRpcResponse {
                ok: stopped,
                text: if stopped {
                    format!("Stopped background task {id}.")
                } else {
                    format!("Background task {id} not found.")
                },
            }
        }
        "axonweft_list_agents" => {
            match engine.list_available_agents(cwd.as_deref()).await {
                Ok(list) => {
                    let compact: Vec<serde_json::Value> = list
                        .into_iter()
                        .map(|p| {
                            serde_json::json!({
                                "provider": p.id,
                                "name": p.name,
                                "models": p.models,
                                "status": p.status_detail
                            })
                        })
                        .collect();
                    BridgeRpcResponse {
                        ok: true,
                        text: serde_json::to_string_pretty(&compact)
                            .unwrap_or_else(|_| "[]".to_string()),
                    }
                }
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_spawn_agent" => {
            let Some(root) = cwd else {
                return BridgeRpcResponse {
                    ok: false,
                    text: "No active workspace open in Axonweft.".to_string(),
                };
            };
            if !trust_store.is_trusted(&root).unwrap_or(false) {
                return BridgeRpcResponse {
                    ok: false,
                    text: "Workspace is in Restricted Mode; trust the folder before spawning subagents.".to_string(),
                };
            }
            let provider = args
                .get("provider")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let model = args
                .get("model")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let role = args
                .get("role")
                .and_then(|v| v.as_str())
                .unwrap_or("code")
                .trim()
                .to_string();
            let task = args
                .get("task")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let file_scope: Vec<String> = args
                .get("fileScope")
                .or_else(|| args.get("file_scope"))
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| item.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();

            let agent_id = args
                .get("agentId")
                .or_else(|| args.get("agent_id"))
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());

            let spec = SubagentSpec {
                id: String::new(),
                provider,
                model,
                role,
                task,
                file_scope,
                agent_id,
            };
            match engine.run_subagent(app.clone(), root, spec).await {
                Ok(summary) => BridgeRpcResponse {
                    ok: summary.status != "failed",
                    text: serde_json::to_string_pretty(&summary)
                        .unwrap_or_else(|_| summary.summary),
                },
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_spawn_parallel_agents" => {
            let Some(root) = cwd else {
                return BridgeRpcResponse {
                    ok: false,
                    text: "No active workspace open in Axonweft.".to_string(),
                };
            };
            if !trust_store.is_trusted(&root).unwrap_or(false) {
                return BridgeRpcResponse {
                    ok: false,
                    text: "Workspace is in Restricted Mode; trust the folder before spawning subagents.".to_string(),
                };
            }
            let raw_agents = args
                .get("agents")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let mut specs = Vec::new();
            for item in raw_agents.into_iter().take(6) {
                let provider = item
                    .get("provider")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let model = item
                    .get("model")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let role = item
                    .get("role")
                    .and_then(|v| v.as_str())
                    .unwrap_or("explore")
                    .trim()
                    .to_string();
                let task = item
                    .get("task")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let file_scope: Vec<String> = item
                    .get("fileScope")
                    .or_else(|| item.get("file_scope"))
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str().map(String::from))
                            .collect()
                    })
                    .unwrap_or_default();
                let agent_id = item
                    .get("agentId")
                    .or_else(|| item.get("agent_id"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                if !task.is_empty() {
                    specs.push(SubagentSpec {
                        id: String::new(),
                        provider,
                        model,
                        role,
                        task,
                        file_scope,
                        agent_id,
                    });
                }
            }
            match engine.run_parallel_subagents(app.clone(), root, specs).await {
                Ok(results) => BridgeRpcResponse {
                    ok: true,
                    text: serde_json::to_string_pretty(&results)
                        .unwrap_or_else(|_| "[]".to_string()),
                },
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_memory_read" => {
            let Some(root) = cwd else {
                return BridgeRpcResponse {
                    ok: false,
                    text: "No active workspace open in Axonweft.".to_string(),
                };
            };
            match load_or_init_project_memory(&root) {
                Ok(mem) => BridgeRpcResponse {
                    ok: true,
                    text: serde_json::to_string_pretty(&mem).unwrap_or_else(|_| "{}".to_string()),
                },
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_memory_update" => {
            let Some(root) = cwd else {
                return BridgeRpcResponse {
                    ok: false,
                    text: "No active workspace open in Axonweft.".to_string(),
                };
            };
            match apply_mcp_memory_mutation(&root, args) {
                Ok(updated) => {
                    if let Some(ref handle) = app {
                        let _ = handle.emit("workspace://memory-updated", &updated);
                    }
                    BridgeRpcResponse {
                        ok: true,
                        text: serde_json::to_string_pretty(&updated)
                            .unwrap_or_else(|_| "Updated project memory.".to_string()),
                    }
                }
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_browser_capture" => {
            let x = args.get("x").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
            let y = args.get("y").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
            let width = args.get("width").and_then(|v| v.as_i64()).unwrap_or(1280) as i32;
            let height = args.get("height").and_then(|v| v.as_i64()).unwrap_or(800) as i32;
            match capture_screen_region_png_base64(x, y, width, height) {
                Ok(b64) => {
                    let saved_note = if let Some(ref root) = cwd {
                        let cap_dir = root.join(".axonweft").join("captures");
                        let _ = std::fs::create_dir_all(&cap_dir);
                        let cap_path = cap_dir.join(format!("capture-{}.png", &Uuid::new_v4().simple().to_string()[..8]));
                        if let Ok(raw) = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &b64) {
                            if std::fs::write(&cap_path, raw).is_ok() {
                                format!("Saved screenshot to {}", cap_path.display())
                            } else {
                                "Captured screenshot (base64 returned).".to_string()
                            }
                        } else {
                            "Captured screenshot.".to_string()
                        }
                    } else {
                        "Captured screenshot.".to_string()
                    };
                    BridgeRpcResponse {
                        ok: true,
                        text: format!("{saved_note}\nBytes(base64): {}", b64.len()),
                    }
                }
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_symbols_search" => {
            let Some(root) = cwd else {
                return BridgeRpcResponse {
                    ok: false,
                    text: "No active workspace open in Axonweft.".to_string(),
                };
            };
            let query = args.get("query").and_then(|v| v.as_str());
            match index_workspace_symbols(&root, query) {
                Ok(syms) => BridgeRpcResponse {
                    ok: true,
                    text: serde_json::to_string_pretty(&syms.into_iter().take(60).collect::<Vec<_>>())
                        .unwrap_or_else(|_| "[]".to_string()),
                },
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_diagnostics" => {
            let Some(root) = cwd else {
                return BridgeRpcResponse {
                    ok: false,
                    text: "No active workspace open in Axonweft.".to_string(),
                };
            };
            match run_workspace_diagnostics(&root) {
                Ok(diags) => BridgeRpcResponse {
                    ok: true,
                    text: serde_json::to_string_pretty(&diags).unwrap_or_else(|_| "[]".to_string()),
                },
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        "axonweft_semantic_search" => {
            let Some(root) = cwd else {
                return BridgeRpcResponse {
                    ok: false,
                    text: "No active workspace open in Axonweft.".to_string(),
                };
            };
            let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("");
            let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(8) as usize;
            match crate::code_index::search_semantic_codebase(&root, query, limit) {
                Ok(chunks) => BridgeRpcResponse {
                    ok: true,
                    text: serde_json::to_string_pretty(&chunks).unwrap_or_else(|_| "[]".to_string()),
                },
                Err(err) => BridgeRpcResponse {
                    ok: false,
                    text: err.to_string(),
                },
            }
        }
        other => BridgeRpcResponse {
            ok: false,
            text: format!("Unknown Axonweft bridge tool: {other}"),
        },
    }
}

pub fn probe_mcp_server(server: &McpServerConfig) -> McpProbeResult {
    match resolve_executable(&server.command, Some(&server.command)) {
        Some(resolved) => McpProbeResult {
            name: server.name.clone(),
            available: true,
            resolved_path: Some(resolved.display_path),
            detail: "Command binary resolved on host".to_string(),
        },
        None => McpProbeResult {
            name: server.name.clone(),
            available: false,
            resolved_path: None,
            detail: format!("Binary '{}' not found on PATH", server.command),
        },
    }
}

pub fn mcp_tool_definitions() -> serde_json::Value {
    serde_json::json!([
        {
            "name": "axonweft_browser_open",
            "description": "Open and navigate Axonweft's Built-in Browser panel to a URL (such as http://localhost:5173) and return the page status, title, and readable text.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "HTTP or HTTPS URL to open in the built-in browser." }
                },
                "required": ["url"]
            }
        },
        {
            "name": "axonweft_browser_fetch",
            "description": "Fetch a web page or localhost endpoint and inspect its HTTP status, title, readable text, and links without leaving the harness.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "HTTP or HTTPS URL to inspect." }
                },
                "required": ["url"]
            }
        },
        {
            "name": "axonweft_terminal_run",
            "description": "Run a shell command in the workspace (or send it to the user's active interactive ConPTY terminal tab when interactive=true).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "command": { "type": "string", "description": "Shell command to run." },
                    "interactive": { "type": "boolean", "description": "When true, writes directly into the open interactive Terminal tab." }
                },
                "required": ["command"]
            }
        },
        {
            "name": "axonweft_task_start",
            "description": "Start a long-running background task (such as a dev server `npm run dev` or file watcher) managed by Axonweft with live logs.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "label": { "type": "string", "description": "Short task label (e.g. Dev Server)." },
                    "command": { "type": "string", "description": "Shell command to run in the background." }
                },
                "required": ["command"]
            }
        },
        {
            "name": "axonweft_task_list",
            "description": "List all Axonweft background tasks and their current running/exited status.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            }
        },
        {
            "name": "axonweft_task_logs",
            "description": "Read the latest stdout/stderr log lines of an Axonweft background task.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Background task ID returned by axonweft_task_start." },
                    "tail": { "type": "integer", "description": "Number of recent log lines to return (default 60)." }
                },
                "required": ["id"]
            }
        },
        {
            "name": "axonweft_task_stop",
            "description": "Stop a running Axonweft background task by ID.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Background task ID to stop." }
                },
                "required": ["id"]
            }
        },
        {
            "name": "axonweft_list_agents",
            "description": "List all connected local CLIs (Claude Code, Antigravity, Codex, Custom CLIs, Direct API) and their live discovered models available for subagent delegation.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            }
        },
        {
            "name": "axonweft_spawn_agent",
            "description": "Spawn a subagent on ANY available provider and model to collaborate on the current project. Read-only roles (explore, plan, review) run without file locks; code role edits files within optional fileScope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "provider": { "type": "string", "description": "Provider ID such as claude, antigravity, codex, direct_api, or a custom CLI ID." },
                    "model": { "type": "string", "description": "Live model ID offered by that provider." },
                    "role": { "type": "string", "enum": ["explore", "plan", "code", "review"], "description": "Subagent role." },
                    "task": { "type": "string", "description": "Clear delegated prompt for the subagent." },
                    "fileScope": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Optional list of workspace-relative file or folder paths this coding subagent owns."
                    }
                },
                "required": ["provider", "model", "task"]
            }
        },
        {
            "name": "axonweft_spawn_parallel_agents",
            "description": "Spawn up to 6 subagents concurrently across any combination of connected CLIs and models and await all results.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "agents": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "provider": { "type": "string" },
                                "model": { "type": "string" },
                                "role": { "type": "string", "enum": ["explore", "plan", "code", "review"] },
                                "task": { "type": "string" },
                                "fileScope": { "type": "array", "items": { "type": "string" } }
                            },
                            "required": ["provider", "model", "task"]
                        }
                    }
                },
                "required": ["agents"]
            }
        },
        {
            "name": "axonweft_memory_read",
            "description": "Read the workspace's shared Project Memory (.axonweft/memory/project_memory.json) containing project overview, conventions, shared tasks, technical decisions, and recent cross-model turns.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            }
        },
        {
            "name": "axonweft_memory_update",
            "description": "Update shared Project Memory so all models, CLIs, and chat sessions stay synchronized on project goals, rules, task progress, and technical decisions. Always mark completed tasks status='done' before finishing a turn, and pass replaceTasks=true when replacing an outdated plan.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "overview": { "type": "string", "description": "Updated project overview." },
                    "conventions": { "type": "array", "items": { "type": "string" }, "description": "Conventions or coding rules to merge." },
                    "replaceConventions": { "type": "boolean", "description": "When true, replaces existing conventions instead of merging." },
                    "replaceTasks": { "type": "boolean", "description": "When true, replaces existing tasks with the provided tasks list to clear obsolete plan items." },
                    "removeTaskIds": { "type": "array", "items": { "type": "string" }, "description": "Task IDs to remove from the shared checklist." },
                    "clearCompletedTasks": { "type": "boolean", "description": "When true, removes already completed tasks before applying updates." },
                    "tasks": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": { "type": "string" },
                                "title": { "type": "string" },
                                "status": { "type": "string", "enum": ["pending", "in_progress", "done"] },
                                "done": { "type": "boolean", "description": "Shortcut boolean; true sets status to done." },
                                "ownerModel": { "type": "string" }
                            },
                            "required": ["title"]
                        }
                    },
                    "decision": {
                        "type": "object",
                        "properties": {
                            "summary": { "type": "string" },
                            "rationale": { "type": "string" }
                        },
                        "required": ["summary"]
                    },
                    "note": { "type": "string", "description": "Short decision or pitfall note to record." },
                    "authorModel": { "type": "string" }
                }
            }
        },
        {
            "name": "axonweft_browser_capture",
            "description": "Capture a PNG screenshot of the desktop or Built-in Browser region and save it inside .axonweft/captures/ for visual UI inspection.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "x": { "type": "integer", "description": "Left screen coordinate (default 0)." },
                    "y": { "type": "integer", "description": "Top screen coordinate (default 0)." },
                    "width": { "type": "integer", "description": "Capture width in pixels (default 1280)." },
                    "height": { "type": "integer", "description": "Capture height in pixels (default 800)." }
                }
            }
        },
        {
            "name": "axonweft_symbols_search",
            "description": "Search indexed code symbols (functions, classes, structs, traits, interfaces) across the workspace with file paths and exact line numbers.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Optional symbol name filter." }
                }
            }
        },
        {
            "name": "axonweft_diagnostics",
            "description": "Run live compiler and linter diagnostics (tsc, cargo check, ruff) in the workspace and return structured file/line errors.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            }
        },
        {
            "name": "axonweft_semantic_search",
            "description": "Search the local hybrid AST/BM25 codebase index for the most relevant functions, classes, and snippets matching a natural-language query.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Search query or concept." },
                    "limit": { "type": "integer", "description": "Max chunks to return (default 8)." }
                },
                "required": ["query"]
            }
        }
    ])
}

/*
    Pure-Rust stdio MCP JSON-RPC 2.0 server executed when invoked as
    `axonweft.exe --mcp-bridge <port> <token>`. Forwards every tool call
    to the running desktop app over 127.0.0.1:<port>.
*/
pub fn run_stdio_mcp_bridge(port: u16, token: String) {
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();

    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };

        let method = msg.get("method").and_then(|v| v.as_str()).unwrap_or("");
        let id = msg.get("id").cloned();

        if id.is_none() {
            continue;
        }

        let response = match method {
            "initialize" => serde_json::json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": "axonweft", "version": env!("CARGO_PKG_VERSION") }
                }
            }),
            "tools/list" => serde_json::json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "tools": mcp_tool_definitions() }
            }),
            "tools/call" => {
                let tool = msg
                    .pointer("/params/name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let args = msg
                    .pointer("/params/arguments")
                    .cloned()
                    .unwrap_or(serde_json::json!({}));

                let rpc_res = forward_bridge_call(port, &token, &tool, &args);
                serde_json::json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": rpc_res.text }],
                        "isError": !rpc_res.ok
                    }
                })
            }
            "ping" => serde_json::json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {}
            }),
            _ => serde_json::json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("Method not found: {method}") }
            }),
        };

        if let Ok(encoded) = serde_json::to_string(&response) {
            let _ = writeln!(out, "{encoded}");
            let _ = out.flush();
        }
    }
}

fn forward_bridge_call(
    port: u16,
    token: &str,
    tool: &str,
    args: &serde_json::Value,
) -> BridgeRpcResponse {
    let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) else {
        return BridgeRpcResponse {
            ok: false,
            text: "Could not reach running Axonweft desktop harness.".to_string(),
        };
    };
    let timeout_secs = if matches!(
        tool,
        "axonweft_spawn_agent" | "axonweft_spawn_parallel_agents"
    ) {
        600
    } else {
        70
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(timeout_secs)));
    let payload = serde_json::json!({
        "token": token,
        "tool": tool,
        "args": args
    });
    let Ok(mut encoded) = serde_json::to_string(&payload) else {
        return BridgeRpcResponse {
            ok: false,
            text: "Failed to encode bridge payload.".to_string(),
        };
    };
    encoded.push('\n');
    if stream.write_all(encoded.as_bytes()).is_err() || stream.flush().is_err() {
        return BridgeRpcResponse {
            ok: false,
            text: "Failed to write to Axonweft harness bridge.".to_string(),
        };
    }

    let mut reader = std::io::BufReader::new(stream);
    let mut line = String::new();
    match reader.read_line(&mut line) {
        Ok(n) if n > 0 => serde_json::from_str::<BridgeRpcResponse>(line.trim()).unwrap_or(
            BridgeRpcResponse {
                ok: false,
                text: "Invalid response from Axonweft harness bridge.".to_string(),
            },
        ),
        _ => BridgeRpcResponse {
            ok: false,
            text: "Axonweft harness bridge closed connection without reply.".to_string(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_tool_definitions_include_browser_terminal_and_tasks() {
        let defs = mcp_tool_definitions();
        let arr = defs.as_array().expect("tools array");
        let names: Vec<&str> = arr
            .iter()
            .filter_map(|t| t.get("name").and_then(|v| v.as_str()))
            .collect();
        assert!(names.contains(&"axonweft_browser_open"));
        assert!(names.contains(&"axonweft_browser_fetch"));
        assert!(names.contains(&"axonweft_terminal_run"));
        assert!(names.contains(&"axonweft_task_start"));
        assert!(names.contains(&"axonweft_task_logs"));
        assert!(names.contains(&"axonweft_list_agents"));
        assert!(names.contains(&"axonweft_spawn_agent"));
        assert!(names.contains(&"axonweft_spawn_parallel_agents"));
        assert!(names.contains(&"axonweft_memory_read"));
        assert!(names.contains(&"axonweft_memory_update"));
    }

    #[tokio::test]
    async fn bridge_dispatches_task_list_and_rejects_bad_token() {
        let dir = tempfile::tempdir().expect("tempdir");
        let tasks = BackgroundTaskManager::default();
        let terminal = TerminalManager::default();
        let trust = TrustStore::with_path(dir.path().join("trusted.json"));
        let diagnostics = Arc::new(
            crate::diagnostics::DiagnosticsLogger::open_default().expect("diag"),
        );
        let engine = ExecutionEngine::new(diagnostics, tasks.clone());
        let handle = start_harness_bridge(None, tasks, terminal, trust, engine).expect("start bridge");

        tokio::time::sleep(Duration::from_millis(50)).await;
        let port = handle.port;
        let good_token = handle.token.clone();

        let ok_res = tokio::task::spawn_blocking(move || {
            forward_bridge_call(port, &good_token, "axonweft_task_list", &serde_json::json!({}))
        })
        .await
        .expect("join");
        assert!(ok_res.ok);
        assert_eq!(ok_res.text.trim(), "[]");

        let bad_res = tokio::task::spawn_blocking(move || {
            forward_bridge_call(port, "wrong-token", "axonweft_task_list", &serde_json::json!({}))
        })
        .await
        .expect("join");
        assert!(!bad_res.ok);
    }
}
