use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;
use futures_util::StreamExt;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;
use crate::backends::{ApprovalBroker, BackendRequest};
use crate::error::{AxonError, AxonResult};
use crate::files::{list_workspace_files, search_workspace_files};
use crate::process::{
    configure_std_command, configure_tokio_command, resolve_executable, run_probe_resolved,
    ResolvedCommand,
};
use crate::security::{canonicalize_inside_root, check_command_denied, check_path_denied};
use crate::storage::{atomic_write_bytes, load_project_config};
use crate::types::{
    AgentEvent, ApprovalMode, GlobalConfig, LocalAiActionResult, LocalAiEndpointStatus,
    ProviderDetection, TokenUsage,
};

pub const DEFAULT_LMSTUDIO_URL: &str = "http://127.0.0.1:1234/v1";
pub const DEFAULT_OLLAMA_URL: &str = "http://127.0.0.1:11434/v1";
pub const DEFAULT_LLAMACPP_URL: &str = "http://127.0.0.1:8080/v1";

#[derive(Debug, Clone)]
struct EndpointSpec {
    id: &'static str,
    base_url: String,
    is_ollama: bool,
}

fn normalize_base_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return String::new();
    }
    let cleaned = trimmed
        .trim_end_matches("/chat/completions")
        .trim_end_matches("/models")
        .trim_end_matches('/');
    cleaned.to_string()
}

fn resolve_lmstudio_cli() -> Option<ResolvedCommand> {
    if let Some(found) = resolve_executable("lms", None) {
        return Some(found);
    }
    if let Some(home) = dirs::home_dir() {
        let candidate = home.join(".lmstudio").join("bin").join("lms.exe");
        if candidate.is_file() {
            return resolve_executable("lms", candidate.to_str());
        }
    }
    None
}

fn resolve_ollama_cli() -> Option<ResolvedCommand> {
    if let Some(found) = resolve_executable("ollama", None) {
        return Some(found);
    }
    if let Some(local_app) = dirs::data_local_dir() {
        let candidate = local_app.join("Programs").join("Ollama").join("ollama.exe");
        if candidate.is_file() {
            return resolve_executable("ollama", candidate.to_str());
        }
    }
    None
}

fn resolve_llamacpp_cli() -> Option<ResolvedCommand> {
    resolve_executable("llama-server", None)
}

/*
    Scan standard LM Studio model caches for downloaded GGUF weights (skipping
    multimodal projector mmproj-* files) so users can see installed models even
    before launching the local server.
*/
fn scan_lmstudio_downloaded_models() -> Vec<String> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let roots = [
        home.join(".lmstudio").join("models"),
        home.join(".cache").join("lm-studio").join("models"),
    ];
    let mut found = Vec::new();
    for root in roots {
        if !root.is_dir() {
            continue;
        }
        collect_gguf_names(&root, 0, &mut found);
    }
    found.sort();
    found.dedup();
    found
}

fn collect_gguf_names(dir: &Path, depth: usize, out: &mut Vec<String>) {
    if depth > 4 || out.len() >= 64 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_gguf_names(&path, depth + 1, out);
        } else if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            let lower = name.to_ascii_lowercase();
            if lower.ends_with(".gguf") && !lower.starts_with("mmproj") {
                let stem = name.trim_end_matches(".gguf").trim_end_matches(".GGUF");
                if !stem.is_empty() {
                    out.push(stem.to_string());
                }
            }
        }
    }
}

async fn probe_openai_models(client: &reqwest::Client, base_url: &str) -> Option<Vec<String>> {
    let base = normalize_base_url(base_url);
    if base.is_empty() {
        return None;
    }
    let url = if base.ends_with("/v1") {
        format!("{base}/models")
    } else {
        format!("{base}/v1/models")
    };
    let resp = client.get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: serde_json::Value = resp.json().await.ok()?;
    let mut ids = Vec::new();
    if let Some(arr) = body.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(id) = item
                .get("id")
                .or_else(|| item.get("name"))
                .and_then(|v| v.as_str())
            {
                let clean = id.trim();
                if !clean.is_empty() && !clean.to_ascii_lowercase().contains("embed") {
                    ids.push(clean.to_string());
                }
            }
        }
    } else if let Some(arr) = body.get("models").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(id) = item
                .get("model")
                .or_else(|| item.get("name"))
                .or_else(|| item.get("id"))
                .and_then(|v| v.as_str())
            {
                let clean = id.trim();
                if !clean.is_empty() {
                    ids.push(clean.to_string());
                }
            }
        }
    }
    ids.sort();
    ids.dedup();
    Some(ids)
}

async fn probe_ollama_tags(client: &reqwest::Client, base_url: &str) -> Option<Vec<String>> {
    let root = normalize_base_url(base_url)
        .trim_end_matches("/v1")
        .trim_end_matches('/')
        .to_string();
    let url = format!("{root}/api/tags");
    let resp = client.get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: serde_json::Value = resp.json().await.ok()?;
    let mut ids = Vec::new();
    if let Some(arr) = body.get("models").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(name) = item
                .get("name")
                .or_else(|| item.get("model"))
                .and_then(|v| v.as_str())
            {
                let clean = name.trim();
                if !clean.is_empty() {
                    ids.push(clean.to_string());
                }
            }
        }
    }
    ids.sort();
    ids.dedup();
    Some(ids)
}

pub async fn discover_local_ai_endpoints(global: &GlobalConfig) -> Vec<LocalAiEndpointStatus> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(2500))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let custom_url = global
        .local_ai_base_url
        .as_deref()
        .map(normalize_base_url)
        .filter(|s| !s.is_empty());

    let lms_url = if global.local_ai_backend == "lmstudio" {
        custom_url.clone().unwrap_or_else(|| DEFAULT_LMSTUDIO_URL.to_string())
    } else {
        DEFAULT_LMSTUDIO_URL.to_string()
    };
    let ollama_url = if global.local_ai_backend == "ollama" {
        custom_url.clone().unwrap_or_else(|| DEFAULT_OLLAMA_URL.to_string())
    } else {
        DEFAULT_OLLAMA_URL.to_string()
    };
    let llama_url = if global.local_ai_backend == "llamacpp" {
        custom_url.clone().unwrap_or_else(|| DEFAULT_LLAMACPP_URL.to_string())
    } else {
        DEFAULT_LLAMACPP_URL.to_string()
    };

    let (lms_models, ollama_tags, ollama_v1, llama_models, custom_models, cli_info) = tokio::join!(
        probe_openai_models(&client, &lms_url),
        probe_ollama_tags(&client, &ollama_url),
        probe_openai_models(&client, &ollama_url),
        probe_openai_models(&client, &llama_url),
        async {
            if let Some(ref url) = custom_url {
                if url != &lms_url && url != &ollama_url && url != &llama_url {
                    return probe_openai_models(&client, url).await;
                }
            }
            None
        },
        tokio::task::spawn_blocking(|| {
            let lms_cli = resolve_lmstudio_cli();
            let ollama_cli = resolve_ollama_cli();
            let llama_cli = resolve_llamacpp_cli();
            let lms_disk = scan_lmstudio_downloaded_models();
            (lms_cli, ollama_cli, llama_cli, lms_disk)
        })
    );

    let (lms_cli, ollama_cli, llama_cli, lms_disk) = cli_info.unwrap_or((None, None, None, Vec::new()));

    let mut statuses = Vec::new();

    let lms_reachable = lms_models.is_some();
    let lms_running = lms_models.unwrap_or_default();
    let lms_detail = if lms_reachable && !lms_running.is_empty() {
        format!("Running ({} models ready)", lms_running.len())
    } else if lms_reachable {
        "Server running (load a model in LM Studio)".to_string()
    } else if lms_cli.is_some() && !lms_disk.is_empty() {
        format!("Installed ({} GGUF models on disk; server off)", lms_disk.len())
    } else if lms_cli.is_some() {
        "LM Studio CLI installed (server off)".to_string()
    } else {
        "Not running on localhost:1234".to_string()
    };
    statuses.push(LocalAiEndpointStatus {
        id: "lmstudio".to_string(),
        name: "LM Studio".to_string(),
        base_url: lms_url.clone(),
        reachable: lms_reachable,
        cli_installed: lms_cli.is_some(),
        cli_path: lms_cli.as_ref().map(|c| c.display_path.clone()),
        running_models: lms_running,
        downloaded_models: lms_disk,
        can_start: lms_cli.is_some(),
        detail: lms_detail,
    });

    let ollama_reachable = ollama_tags.is_some() || ollama_v1.is_some();
    let mut ollama_running = ollama_tags.unwrap_or_default();
    if let Some(v1) = ollama_v1 {
        for m in v1 {
            if !ollama_running.contains(&m) {
                ollama_running.push(m);
            }
        }
    }
    let ollama_detail = if ollama_reachable && !ollama_running.is_empty() {
        format!("Running ({} models ready)", ollama_running.len())
    } else if ollama_reachable {
        "Server running (pull a model via `ollama pull`)".to_string()
    } else if ollama_cli.is_some() {
        "Ollama CLI installed (server off)".to_string()
    } else {
        "Not installed (install from ollama.com)".to_string()
    };
    statuses.push(LocalAiEndpointStatus {
        id: "ollama".to_string(),
        name: "Ollama".to_string(),
        base_url: ollama_url.clone(),
        reachable: ollama_reachable,
        cli_installed: ollama_cli.is_some(),
        cli_path: ollama_cli.as_ref().map(|c| c.display_path.clone()),
        running_models: ollama_running,
        downloaded_models: Vec::new(),
        can_start: ollama_cli.is_some(),
        detail: ollama_detail,
    });

    let llama_reachable = llama_models.is_some();
    let llama_running = llama_models.unwrap_or_default();
    let llama_detail = if llama_reachable {
        format!("Running ({} models)", llama_running.len().max(1))
    } else if llama_cli.is_some() {
        "llama-server installed (start with --port 8080)".to_string()
    } else {
        "Not running on localhost:8080".to_string()
    };
    statuses.push(LocalAiEndpointStatus {
        id: "llamacpp".to_string(),
        name: "llama.cpp Server".to_string(),
        base_url: llama_url.clone(),
        reachable: llama_reachable,
        cli_installed: llama_cli.is_some(),
        cli_path: llama_cli.as_ref().map(|c| c.display_path.clone()),
        running_models: llama_running,
        downloaded_models: Vec::new(),
        can_start: false,
        detail: llama_detail,
    });

    if let Some(ref url) = custom_url {
        if url != &lms_url && url != &ollama_url && url != &llama_url {
            let reachable = custom_models.is_some();
            let running = custom_models.unwrap_or_default();
            statuses.push(LocalAiEndpointStatus {
                id: "custom".to_string(),
                name: "Custom Local Endpoint".to_string(),
                base_url: url.clone(),
                reachable,
                cli_installed: false,
                cli_path: None,
                running_models: running.clone(),
                downloaded_models: Vec::new(),
                can_start: false,
                detail: if reachable {
                    format!("Connected ({} models)", running.len())
                } else {
                    format!("Unreachable at {url}")
                },
            });
        }
    }

    statuses
}

pub async fn detect_local_ai_provider(global: &GlobalConfig) -> ProviderDetection {
    let enabled = global
        .enabled_providers
        .get("local_ai")
        .copied()
        .unwrap_or(true);
    let endpoints = discover_local_ai_endpoints(global).await;

    let preferred_id = global.local_ai_backend.as_str();
    let active_ep = endpoints
        .iter()
        .find(|e| e.id == preferred_id && e.reachable && !e.running_models.is_empty())
        .or_else(|| {
            endpoints
                .iter()
                .find(|e| e.reachable && !e.running_models.is_empty())
        })
        .or_else(|| endpoints.iter().find(|e| e.id == preferred_id && e.reachable))
        .or_else(|| endpoints.iter().find(|e| e.reachable));

    let any_installed = endpoints
        .iter()
        .any(|e| e.reachable || e.cli_installed || !e.downloaded_models.is_empty());

    let mut models = Vec::new();
    let mut active_url: Option<String> = None;
    let mut active_name = String::new();

    if let Some(ep) = active_ep {
        models = ep.running_models.clone();
        active_url = Some(ep.base_url.clone());
        active_name = ep.name.clone();
    } else {
        for ep in &endpoints {
            for m in &ep.running_models {
                if !models.contains(m) {
                    models.push(m.clone());
                }
            }
        }
    }

    let reachable = active_ep.is_some();
    let status_detail = if reachable && !models.is_empty() {
        format!(
            "{active_name} ready ({} local {})",
            models.len(),
            if models.len() == 1 { "model" } else { "models" }
        )
    } else if reachable {
        format!("{active_name} running; load or pull a model to start")
    } else if let Some(with_disk) = endpoints
        .iter()
        .find(|e| !e.downloaded_models.is_empty() && e.can_start)
    {
        format!(
            "{} detected ({} local models on disk; click Start Server)",
            with_disk.name,
            with_disk.downloaded_models.len()
        )
    } else if any_installed {
        "Local AI runtime installed (start LM Studio or Ollama server)".to_string()
    } else {
        "Connect LM Studio, Ollama, llama.cpp, or any OpenAI-compatible server".to_string()
    };

    ProviderDetection {
        id: "local_ai".to_string(),
        name: "Local AI (Offline)".to_string(),
        short_name: if active_name.is_empty() {
            "Local AI".to_string()
        } else {
            active_name
        },
        kind: "local_ai".to_string(),
        installed: any_installed || reachable,
        authenticated: reachable && !models.is_empty(),
        enabled,
        binary_path: active_url.or_else(|| {
            endpoints
                .iter()
                .find_map(|e| e.cli_path.clone())
        }),
        version: active_ep.map(|e| e.id.clone()),
        models,
        status_detail,
        supports_native_approval: true,
        login_command: None,
    }
}

/*
    Start a supported local model runtime (`lmstudio` or `ollama`) or test an
    explicit OpenAI-compatible base URL, returning live discovered models.
*/
pub async fn start_or_test_local_ai(
    backend: &str,
    custom_base_url: Option<&str>,
) -> AxonResult<LocalAiActionResult> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|e| AxonError::Http(e.to_string()))?;

    match backend {
        "lmstudio" => {
            let base = custom_base_url
                .map(normalize_base_url)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| DEFAULT_LMSTUDIO_URL.to_string());

            if let Some(existing) = probe_openai_models(&client, &base).await {
                if !existing.is_empty() {
                    return Ok(LocalAiActionResult {
                        ok: true,
                        backend: "lmstudio".to_string(),
                        base_url: base,
                        models: existing.clone(),
                        message: format!(
                            "LM Studio server is already running ({} models ready).",
                            existing.len()
                        ),
                    });
                }
            }

            let Some(lms_cmd) = resolve_lmstudio_cli() else {
                return Ok(LocalAiActionResult {
                    ok: false,
                    backend: "lmstudio".to_string(),
                    base_url: base,
                    models: Vec::new(),
                    message: "LM Studio CLI (`lms`) was not found. Open LM Studio or install it from lmstudio.ai.".to_string(),
                });
            };

            let start_out = tokio::task::spawn_blocking(move || {
                run_probe_resolved(&lms_cmd, &["server", "start"], None, 15, &[])
            })
            .await
            .map_err(|e| AxonError::ProcessFailed(format!("LM Studio start task failed: {e}")))?;

            let mut discovered = Vec::new();
            for _ in 0..8 {
                if let Some(models) = probe_openai_models(&client, &base).await {
                    discovered = models;
                    break;
                }
                tokio::time::sleep(Duration::from_millis(450)).await;
            }

            let reachable = probe_openai_models(&client, &base).await.is_some();
            if reachable {
                let msg = if discovered.is_empty() {
                    "LM Studio server started. Load a model in LM Studio (or run `lms load`) to chat.".to_string()
                } else {
                    format!(
                        "LM Studio server started with {} ready model(s).",
                        discovered.len()
                    )
                };
                Ok(LocalAiActionResult {
                    ok: true,
                    backend: "lmstudio".to_string(),
                    base_url: base,
                    models: discovered,
                    message: msg,
                })
            } else {
                let err_detail = start_out
                    .ok()
                    .map(|o| format!("{} {}", o.stdout.trim(), o.stderr.trim()))
                    .unwrap_or_default();
                Ok(LocalAiActionResult {
                    ok: false,
                    backend: "lmstudio".to_string(),
                    base_url: base,
                    models: Vec::new(),
                    message: if err_detail.trim().is_empty() {
                        "Could not verify LM Studio server on localhost:1234. Open LM Studio and enable Local Server.".to_string()
                    } else {
                        format!("LM Studio server start output: {}", err_detail.trim())
                    },
                })
            }
        }
        "ollama" => {
            let base = custom_base_url
                .map(normalize_base_url)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| DEFAULT_OLLAMA_URL.to_string());

            if let Some(existing) = probe_ollama_tags(&client, &base).await {
                return Ok(LocalAiActionResult {
                    ok: true,
                    backend: "ollama".to_string(),
                    base_url: base,
                    models: existing.clone(),
                    message: format!("Ollama is running ({} models).", existing.len()),
                });
            }

            let Some(ollama_cmd) = resolve_ollama_cli() else {
                return Ok(LocalAiActionResult {
                    ok: false,
                    backend: "ollama".to_string(),
                    base_url: base,
                    models: Vec::new(),
                    message: "Ollama CLI was not found. Install Ollama from ollama.com.".to_string(),
                });
            };

            let _ = tokio::task::spawn_blocking(move || {
                let mut cmd = Command::new(&ollama_cmd.program);
                cmd.args(&ollama_cmd.prefix_args);
                cmd.arg("serve");
                cmd.stdin(Stdio::null());
                cmd.stdout(Stdio::null());
                cmd.stderr(Stdio::null());
                configure_std_command(&mut cmd);
                let _ = cmd.spawn();
            })
            .await;

            for _ in 0..8 {
                if let Some(models) = probe_ollama_tags(&client, &base).await {
                    return Ok(LocalAiActionResult {
                        ok: true,
                        backend: "ollama".to_string(),
                        base_url: base,
                        models: models.clone(),
                        message: format!("Ollama server started ({} models).", models.len()),
                    });
                }
                tokio::time::sleep(Duration::from_millis(450)).await;
            }

            Ok(LocalAiActionResult {
                ok: false,
                backend: "ollama".to_string(),
                base_url: base,
                models: Vec::new(),
                message: "Started `ollama serve`, but localhost:11434 did not respond yet. Retry Detect in a moment.".to_string(),
            })
        }
        _ => {
            let base = custom_base_url
                .map(normalize_base_url)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| DEFAULT_LMSTUDIO_URL.to_string());
            let models = probe_openai_models(&client, &base)
                .await
                .or(probe_ollama_tags(&client, &base).await);
            match models {
                Some(list) => Ok(LocalAiActionResult {
                    ok: true,
                    backend: backend.to_string(),
                    base_url: base.clone(),
                    models: list.clone(),
                    message: if list.is_empty() {
                        format!("Connected to {base}, but no models were listed yet.")
                    } else {
                        format!("Connected to {base} ({} models available).", list.len())
                    },
                }),
                None => Ok(LocalAiActionResult {
                    ok: false,
                    backend: backend.to_string(),
                    base_url: base.clone(),
                    models: Vec::new(),
                    message: format!(
                        "No OpenAI-compatible server responded at {base}. Start your local model server and try again."
                    ),
                }),
            }
        }
    }
}

async fn resolve_active_local_endpoint(req: &BackendRequest) -> AxonResult<String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(2500))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    if let Some(ref custom) = req.local_ai_base_url {
        let norm = normalize_base_url(custom);
        if !norm.is_empty() {
            return Ok(norm);
        }
    }

    let candidates = [
        EndpointSpec {
            id: "lmstudio",
            base_url: DEFAULT_LMSTUDIO_URL.to_string(),
            is_ollama: false,
        },
        EndpointSpec {
            id: "ollama",
            base_url: DEFAULT_OLLAMA_URL.to_string(),
            is_ollama: true,
        },
        EndpointSpec {
            id: "llamacpp",
            base_url: DEFAULT_LLAMACPP_URL.to_string(),
            is_ollama: false,
        },
    ];

    let preferred = req.local_ai_backend.as_str();
    let ordered: Vec<&EndpointSpec> = candidates
        .iter()
        .filter(|c| c.id == preferred)
        .chain(candidates.iter().filter(|c| c.id != preferred))
        .collect();

    for spec in ordered {
        let probed = if spec.is_ollama {
            probe_ollama_tags(&client, &spec.base_url)
                .await
                .or(probe_openai_models(&client, &spec.base_url).await)
        } else {
            probe_openai_models(&client, &spec.base_url).await
        };
        if let Some(models) = probed {
            if req.model.trim().is_empty()
                || models.is_empty()
                || models.iter().any(|m| m == req.model.trim())
            {
                return Ok(spec.base_url.clone());
            }
        }
    }

    Err(AxonError::ProviderUnavailable(
        "No running local AI server detected (checked LM Studio :1234, Ollama :11434, llama.cpp :8080). Start your server in Settings > Providers.".to_string(),
    ))
}

fn build_local_agent_tools(read_only: bool) -> Vec<serde_json::Value> {
    let mut tools = vec![
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "list_files",
                "description": "List files and directories inside the current project workspace.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "filter": { "type": "string", "description": "Optional substring filter for relative paths" }
                    }
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "read_file",
                "description": "Read a text file inside the project workspace.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative file path" },
                        "start_line": { "type": "integer", "description": "Optional 1-indexed start line" },
                        "end_line": { "type": "integer", "description": "Optional 1-indexed end line" }
                    },
                    "required": ["path"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "search_files",
                "description": "Search text across project workspace files.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Text substring to search for" }
                    },
                    "required": ["query"]
                }
            }
        }),
    ];

    if !read_only {
        tools.push(serde_json::json!({
            "type": "function",
            "function": {
                "name": "write_file",
                "description": "Create or overwrite a file inside the workspace (gated by user approval).",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative file path" },
                        "content": { "type": "string", "description": "Complete file contents to write" }
                    },
                    "required": ["path", "content"]
                }
            }
        }));
        tools.push(serde_json::json!({
            "type": "function",
            "function": {
                "name": "edit_file",
                "description": "Replace an exact text snippet inside an existing workspace file.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative file path" },
                        "old_text": { "type": "string", "description": "Exact existing snippet to replace" },
                        "new_text": { "type": "string", "description": "Replacement snippet" }
                    },
                    "required": ["path", "old_text", "new_text"]
                }
            }
        }));
        tools.push(serde_json::json!({
            "type": "function",
            "function": {
                "name": "run_command",
                "description": "Run a shell command in the workspace root (gated by user approval).",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "command": { "type": "string", "description": "Command line to run in the workspace" }
                    },
                    "required": ["command"]
                }
            }
        }));
    }

    tools
}

#[derive(Debug, Default)]
struct StreamedToolCall {
    id: String,
    name: String,
    arguments: String,
}

struct StreamTurnOutcome {
    text: String,
    tool_calls: Vec<StreamedToolCall>,
    prompt_tokens: u64,
    completion_tokens: u64,
}

/*
    Execute a full autonomous local AI turn against any OpenAI-compatible
    endpoint (LM Studio, Ollama, llama.cpp, vLLM, etc.) with streaming text,
    reasoning-token support, native multi-round workspace tool calling, and
    graceful fallback when a local model template does not accept `tools`.
*/
pub async fn run(
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    approvals: ApprovalBroker,
    cancel: CancellationToken,
) -> AxonResult<String> {
    let base_url = resolve_active_local_endpoint(&req).await?;
    let endpoint_url = if base_url.ends_with("/v1") {
        format!("{base_url}/chat/completions")
    } else {
        format!("{base_url}/v1/chat/completions")
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|err| AxonError::Http(err.to_string()))?;

    let read_only = req.plan_only || req.approval_mode == ApprovalMode::Plan;
    let tools = build_local_agent_tools(read_only);

    let mut messages: Vec<serde_json::Value> = Vec::new();
    let mut sys_text = req
        .system_prompt
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    if !sys_text.is_empty() {
        sys_text.push_str("\n\n");
    }
    sys_text.push_str(
        "You are an expert local coding agent inside Axonweft. Use the provided workspace tools (list_files, read_file, search_files, write_file, edit_file, run_command) whenever inspecting or modifying the codebase. Keep answers concise, accurate, and grounded in actual file contents.",
    );
    messages.push(serde_json::json!({ "role": "system", "content": sys_text }));

    let mut user_parts: Vec<serde_json::Value> = Vec::new();
    let mut has_image = false;
    for att in &req.attachments {
        if att.is_image {
            if let Some(ref b64) = att.base64_data {
                has_image = true;
                user_parts.push(serde_json::json!({
                    "type": "image_url",
                    "image_url": { "url": format!("data:{};base64,{b64}", att.mime_type) }
                }));
            }
        }
    }
    if has_image {
        user_parts.push(serde_json::json!({ "type": "text", "text": req.prompt }));
        messages.push(serde_json::json!({ "role": "user", "content": user_parts }));
    } else {
        messages.push(serde_json::json!({ "role": "user", "content": req.prompt }));
    }

    let _ = events_tx.send(AgentEvent::SessionInit {
        provider: "local_ai".to_string(),
        session_id: format!("local-{}", Uuid::new_v4().simple()),
        model: req.model.clone(),
    });

    let mut total_in: u64 = 0;
    let mut total_out: u64 = 0;
    let mut final_output = String::new();
    let max_rounds = 10usize;

    for round in 0..max_rounds {
        if cancel.is_cancelled() {
            return Err(AxonError::Canceled);
        }

        let body = serde_json::json!({
            "model": req.model,
            "messages": messages,
            "stream": true,
            "temperature": 0.2,
            "stream_options": { "include_usage": true },
            "tools": tools,
            "tool_choice": "auto"
        });

        let resp = tokio::select! {
            _ = cancel.cancelled() => return Err(AxonError::Canceled),
            res = client.post(&endpoint_url).json(&body).send() => {
                res.map_err(|err| AxonError::Http(format!("Local AI request failed ({endpoint_url}): {err}")))?
            }
        };

        if !resp.status().is_success() {
            let status = resp.status();
            let err_body = resp.text().await.unwrap_or_default();
            if status.as_u16() == 400 && round == 0 {
                /*
                    Some small local GGUF chat templates reject the `tools`
                    parameter with HTTP 400; retry transparently without tools.
                */
                let fallback_body = serde_json::json!({
                    "model": req.model,
                    "messages": messages,
                    "stream": true,
                    "temperature": 0.2
                });
                let retry_resp = tokio::select! {
                    _ = cancel.cancelled() => return Err(AxonError::Canceled),
                    res = client.post(&endpoint_url).json(&fallback_body).send() => {
                        res.map_err(|err| AxonError::Http(format!("Local AI request failed: {err}")))?
                    }
                };
                if !retry_resp.status().is_success() {
                    let retry_err = retry_resp.text().await.unwrap_or_default();
                    return Err(AxonError::Http(format!(
                        "Local AI server returned error: {retry_err}"
                    )));
                }
                let outcome = consume_openai_sse(retry_resp, &events_tx, &cancel).await?;
                total_in += outcome.prompt_tokens;
                total_out += outcome.completion_tokens;
                final_output.push_str(&outcome.text);
                break;
            }
            return Err(AxonError::Http(format!(
                "Local AI server returned HTTP {}: {}",
                status.as_u16(),
                err_body.trim()
            )));
        }

        let outcome = consume_openai_sse(resp, &events_tx, &cancel).await?;
        total_in += outcome.prompt_tokens;
        total_out += outcome.completion_tokens;
        if !outcome.text.is_empty() {
            if !final_output.is_empty() && !final_output.ends_with('\n') {
                final_output.push('\n');
            }
            final_output.push_str(&outcome.text);
        }

        if outcome.tool_calls.is_empty() {
            break;
        }

        let assistant_tool_calls: Vec<serde_json::Value> = outcome
            .tool_calls
            .iter()
            .map(|tc| {
                serde_json::json!({
                    "id": tc.id,
                    "type": "function",
                    "function": {
                        "name": tc.name,
                        "arguments": tc.arguments
                    }
                })
            })
            .collect();

        messages.push(serde_json::json!({
            "role": "assistant",
            "content": if outcome.text.is_empty() { serde_json::Value::Null } else { serde_json::Value::String(outcome.text.clone()) },
            "tool_calls": assistant_tool_calls
        }));

        for tc in outcome.tool_calls {
            if cancel.is_cancelled() {
                return Err(AxonError::Canceled);
            }
            let parsed_args: serde_json::Value = serde_json::from_str(&tc.arguments)
                .unwrap_or_else(|_| serde_json::json!({ "raw": tc.arguments }));
            let target = parsed_args
                .get("path")
                .or_else(|| parsed_args.get("command"))
                .or_else(|| parsed_args.get("query"))
                .and_then(|v| v.as_str())
                .map(String::from);

            let _ = events_tx.send(AgentEvent::ToolCall {
                provider: "local_ai".to_string(),
                call_id: tc.id.clone(),
                tool: tc.name.clone(),
                target,
                input: parsed_args.clone(),
            });

            let (tool_out, is_error) = execute_local_tool(
                &tc.name,
                &parsed_args,
                &req,
                read_only,
                &events_tx,
                &approvals,
                &cancel,
            )
            .await;

            let _ = events_tx.send(AgentEvent::ToolResult {
                provider: "local_ai".to_string(),
                call_id: tc.id.clone(),
                output: tool_out.chars().take(1200).collect(),
                is_error,
            });

            messages.push(serde_json::json!({
                "role": "tool",
                "tool_call_id": tc.id,
                "content": tool_out
            }));
        }
    }

    if total_in > 0 || total_out > 0 {
        let _ = events_tx.send(AgentEvent::UsageUpdate {
            provider: "local_ai".to_string(),
            used_tokens: total_in + total_out,
            context_size: 32_768,
            input_tokens: total_in,
            output_tokens: total_out,
            cost_usd: Some(0.0),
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

    let _ = events_tx.send(AgentEvent::TurnComplete {
        provider: "local_ai".to_string(),
        usage: if total_in > 0 || total_out > 0 {
            Some(TokenUsage {
                input_tokens: total_in,
                output_tokens: total_out,
            })
        } else {
            None
        },
        status: "success".to_string(),
    });

    Ok(final_output)
}

async fn consume_openai_sse(
    resp: reqwest::Response,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    cancel: &CancellationToken,
) -> AxonResult<StreamTurnOutcome> {
    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();
    let mut text = String::new();
    let mut tool_map: BTreeMap<usize, StreamedToolCall> = BTreeMap::new();
    let mut prompt_tokens: u64 = 0;
    let mut completion_tokens: u64 = 0;

    while let Some(chunk_res) = tokio::select! {
        _ = cancel.cancelled() => return Err(AxonError::Canceled),
        item = stream.next() => item,
    } {
        let chunk = chunk_res.map_err(|err| AxonError::Http(err.to_string()))?;
        buffer.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].trim().to_string();
            buffer.drain(..=pos);
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let trimmed = data.trim();
            if trimmed.is_empty() || trimmed == "[DONE]" {
                continue;
            }
            let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
                continue;
            };

            if let Some(u) = val.get("usage") {
                if let Some(pt) = u.get("prompt_tokens").and_then(|v| v.as_u64()) {
                    prompt_tokens = pt;
                }
                if let Some(ct) = u.get("completion_tokens").and_then(|v| v.as_u64()) {
                    completion_tokens = ct;
                }
            }

            if let Some(delta) = val.pointer("/choices/0/delta") {
                if let Some(reasoning) = delta
                    .get("reasoning_content")
                    .or_else(|| delta.get("reasoning"))
                    .and_then(|v| v.as_str())
                {
                    if !reasoning.is_empty() {
                        let _ = events_tx.send(AgentEvent::ReasoningDelta {
                            provider: "local_ai".to_string(),
                            text: reasoning.to_string(),
                        });
                    }
                }
                if let Some(content) = delta.get("content").and_then(|v| v.as_str()) {
                    if !content.is_empty() {
                        text.push_str(content);
                        let _ = events_tx.send(AgentEvent::TextDelta {
                            provider: "local_ai".to_string(),
                            text: content.to_string(),
                        });
                    }
                }
                if let Some(tcs) = delta.get("tool_calls").and_then(|v| v.as_array()) {
                    for tc in tcs {
                        let idx = tc.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                        let entry = tool_map.entry(idx).or_default();
                        if let Some(id) = tc.get("id").and_then(|v| v.as_str()) {
                            if !id.is_empty() {
                                entry.id = id.to_string();
                            }
                        }
                        if let Some(name) = tc.pointer("/function/name").and_then(|v| v.as_str()) {
                            if !name.is_empty() {
                                entry.name.push_str(name);
                            }
                        }
                        if let Some(args) = tc
                            .pointer("/function/arguments")
                            .and_then(|v| v.as_str())
                        {
                            entry.arguments.push_str(args);
                        }
                    }
                }
            }
        }
    }

    let tool_calls = tool_map
        .into_values()
        .filter(|tc| !tc.name.trim().is_empty())
        .map(|mut tc| {
            if tc.id.trim().is_empty() {
                tc.id = format!("local-call-{}", &Uuid::new_v4().simple().to_string()[..8]);
            }
            tc
        })
        .collect();

    Ok(StreamTurnOutcome {
        text,
        tool_calls,
        prompt_tokens,
        completion_tokens,
    })
}

async fn execute_local_tool(
    name: &str,
    args: &serde_json::Value,
    req: &BackendRequest,
    read_only: bool,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    approvals: &ApprovalBroker,
    cancel: &CancellationToken,
) -> (String, bool) {
    let deny_rules = load_project_config(&req.workspace_root)
        .map(|c| c.deny_rules)
        .unwrap_or_default();

    match name {
        "list_files" => {
            let filter = args.get("filter").and_then(|v| v.as_str());
            match list_workspace_files(&req.workspace_root, filter) {
                Ok(entries) => {
                    let list: Vec<String> = entries
                        .into_iter()
                        .take(200)
                        .map(|e| if e.is_dir { format!("{}/", e.path) } else { e.path })
                        .collect();
                    (list.join("\n"), false)
                }
                Err(err) => (format!("Error listing files: {err}"), true),
            }
        }
        "search_files" => {
            let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("");
            match search_workspace_files(&req.workspace_root, query) {
                Ok(matches) => {
                    if matches.is_empty() {
                        ("No matches found.".to_string(), false)
                    } else {
                        let out: Vec<String> = matches
                            .into_iter()
                            .take(60)
                            .map(|m| format!("{}:{}: {}", m.path, m.line, m.preview))
                            .collect();
                        (out.join("\n"), false)
                    }
                }
                Err(err) => (format!("Search error: {err}"), true),
            }
        }
        "read_file" => {
            let rel = args.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
            if rel.is_empty() {
                return ("Missing required 'path' argument.".to_string(), true);
            }
            if let Some(rule) = check_path_denied(rel, "read", &deny_rules) {
                return (format!("Blocked by workspace deny rule: {rule}"), true);
            }
            let Ok(target) = canonicalize_inside_root(&req.workspace_root, Path::new(rel)) else {
                return (format!("Path '{rel}' escapes workspace root."), true);
            };
            let Ok(raw) = fs::read_to_string(&target) else {
                return (format!("Failed to read file '{rel}'."), true);
            };
            let start = args
                .get("start_line")
                .and_then(|v| v.as_u64())
                .map(|n| n.saturating_sub(1) as usize)
                .unwrap_or(0);
            let end = args
                .get("end_line")
                .and_then(|v| v.as_u64())
                .map(|n| n as usize)
                .unwrap_or(usize::MAX);
            let lines: Vec<String> = raw
                .lines()
                .enumerate()
                .skip(start)
                .take(end.saturating_sub(start).min(400))
                .map(|(i, l)| format!("{}: {l}", i + 1))
                .collect();
            let mut joined = lines.join("\n");
            if joined.len() > 24_000 {
                joined.truncate(24_000);
                joined.push_str("\n...[truncated]");
            }
            (joined, false)
        }
        "write_file" | "edit_file" => {
            if read_only {
                return ("File writes are disabled in Plan / Read-Only mode.".to_string(), true);
            }
            let rel = args.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
            if rel.is_empty() {
                return ("Missing required 'path' argument.".to_string(), true);
            }
            if let Some(rule) = check_path_denied(rel, "write", &deny_rules) {
                return (format!("Blocked by workspace deny rule: {rule}"), true);
            }
            let Ok(target) = canonicalize_inside_root(&req.workspace_root, Path::new(rel)) else {
                return (format!("Path '{rel}' escapes workspace root."), true);
            };
            let old_text = fs::read_to_string(&target).unwrap_or_default();
            let new_text = if name == "write_file" {
                args.get("content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string()
            } else {
                let needle = args.get("old_text").and_then(|v| v.as_str()).unwrap_or("");
                let repl = args.get("new_text").and_then(|v| v.as_str()).unwrap_or("");
                if needle.is_empty() || !old_text.contains(needle) {
                    return (
                        format!("Could not locate exact old_text snippet inside '{rel}'."),
                        true,
                    );
                }
                old_text.replacen(needle, repl, 1)
            };

            let diff = build_unified_preview(rel, &old_text, &new_text);
            let approved = if matches!(
                req.approval_mode,
                ApprovalMode::AcceptEdits | ApprovalMode::Auto
            ) {
                true
            } else {
                let req_id = format!("local-edit-{}", Uuid::new_v4());
                let rx = approvals.register(req_id.clone());
                let _ = events_tx.send(AgentEvent::ApprovalRequest {
                    provider: "local_ai".to_string(),
                    request_id: req_id,
                    tool: name.to_string(),
                    file_path: rel.to_string(),
                    diff,
                });
                tokio::select! {
                    _ = cancel.cancelled() => return ("Canceled by user.".to_string(), true),
                    res = rx => res.unwrap_or(false),
                }
            };
            if !approved {
                return (format!("User rejected edit to '{rel}'."), true);
            }
            match atomic_write_bytes(&target, new_text.as_bytes()) {
                Ok(()) => (format!("Saved '{rel}' ({} bytes).", new_text.len()), false),
                Err(err) => (format!("Write failed for '{rel}': {err}"), true),
            }
        }
        "run_command" => {
            if read_only {
                return ("Command execution is disabled in Plan / Read-Only mode.".to_string(), true);
            }
            let cmd_str = args
                .get("command")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if cmd_str.is_empty() {
                return ("Missing required 'command' argument.".to_string(), true);
            }
            if let Some(rule) = check_command_denied(cmd_str, &deny_rules) {
                return (format!("Command blocked by workspace deny rule: {rule}"), true);
            }
            let approved = if req.approval_mode == ApprovalMode::Auto {
                true
            } else {
                let req_id = format!("local-cmd-{}", Uuid::new_v4());
                let rx = approvals.register(req_id.clone());
                let _ = events_tx.send(AgentEvent::ApprovalRequest {
                    provider: "local_ai".to_string(),
                    request_id: req_id,
                    tool: "Bash".to_string(),
                    file_path: cmd_str.to_string(),
                    diff: format!("$ {cmd_str}\n"),
                });
                tokio::select! {
                    _ = cancel.cancelled() => return ("Canceled by user.".to_string(), true),
                    res = rx => res.unwrap_or(false),
                }
            };
            if !approved {
                return (format!("User rejected command `{cmd_str}`."), true);
            }

            let mut cmd = if cfg!(windows) {
                let mut c = tokio::process::Command::new("powershell.exe");
                c.args(["-NoLogo", "-NoProfile", "-Command", cmd_str]);
                c
            } else {
                let mut c = tokio::process::Command::new("sh");
                c.args(["-lc", cmd_str]);
                c
            };
            cmd.current_dir(&req.workspace_root);
            cmd.stdin(Stdio::null());
            cmd.stdout(Stdio::piped());
            cmd.stderr(Stdio::piped());
            configure_tokio_command(&mut cmd);

            let out_res = tokio::select! {
                _ = cancel.cancelled() => return ("Canceled by user.".to_string(), true),
                res = tokio::time::timeout(Duration::from_secs(60), cmd.output()) => res,
            };
            match out_res {
                Ok(Ok(out)) => {
                    let stdout = String::from_utf8_lossy(&out.stdout);
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    let mut combined = format!(
                        "exit_code: {}\n{}{}",
                        out.status.code().unwrap_or(-1),
                        stdout,
                        if stderr.trim().is_empty() {
                            String::new()
                        } else {
                            format!("\nstderr:\n{stderr}")
                        }
                    );
                    if combined.len() > 16_000 {
                        combined.truncate(16_000);
                        combined.push_str("\n...[truncated]");
                    }
                    (combined, !out.status.success())
                }
                Ok(Err(err)) => (format!("Failed to run command: {err}"), true),
                Err(_) => ("Command timed out after 60s.".to_string(), true),
            }
        }
        other => (format!("Unknown tool '{other}'."), true),
    }
}

fn build_unified_preview(rel_path: &str, old_text: &str, new_text: &str) -> String {
    let mut out = format!("--- a/{rel_path}\n+++ b/{rel_path}\n@@ -1 +1 @@\n");
    for line in old_text.lines().take(24) {
        out.push_str(&format!("-{line}\n"));
    }
    for line in new_text.lines().take(48) {
        out.push_str(&format!("+{line}\n"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_local_ai_base_urls_cleanly() {
        assert_eq!(
            normalize_base_url("http://127.0.0.1:1234/v1/chat/completions"),
            "http://127.0.0.1:1234/v1"
        );
        assert_eq!(
            normalize_base_url("http://localhost:11434/v1/models/"),
            "http://localhost:11434/v1"
        );
        assert_eq!(
            normalize_base_url("  http://127.0.0.1:8080/  "),
            "http://127.0.0.1:8080"
        );
    }

    #[test]
    fn builds_read_only_and_full_tool_schemas() {
        let ro = build_local_agent_tools(true);
        assert_eq!(ro.len(), 3);
        let full = build_local_agent_tools(false);
        assert_eq!(full.len(), 6);
    }
}
