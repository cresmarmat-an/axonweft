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
use crate::process::{configure_tokio_command, resolve_executable};
use crate::security::{check_command_denied, TrustStore};
use crate::storage::load_project_config;
use crate::tasks::BackgroundTaskManager;
use crate::terminal::TerminalManager;
use crate::types::{McpProbeResult, McpServerConfig};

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

async fn dispatch_bridge_tool(
    app: &Option<AppHandle>,
    tasks: &BackgroundTaskManager,
    terminal: &TerminalManager,
    trust_store: &TrustStore,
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
    let _ = stream.set_read_timeout(Some(Duration::from_secs(70)));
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
    }

    #[tokio::test]
    async fn bridge_dispatches_task_list_and_rejects_bad_token() {
        let dir = tempfile::tempdir().expect("tempdir");
        let tasks = BackgroundTaskManager::default();
        let terminal = TerminalManager::default();
        let trust = TrustStore::with_path(dir.path().join("trusted.json"));
        let handle = start_harness_bridge(None, tasks, terminal, trust).expect("start bridge");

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
