pub mod antigravity;
pub mod claude;
pub mod codex;
pub mod custom_cli;
pub mod direct_api;
pub mod gemini;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;
use crate::error::{AxonError, AxonResult};
use crate::process::{resolve_executable, run_probe_resolved, JobProcessHandle};
use crate::security::SecretVault;
use crate::types::{
    AgentEvent, ApprovalMode, ChatAttachment, CustomCliConfig, DirectApiVendor, GlobalConfig,
    McpServerConfig, ProjectConfig, ProviderDetection, ReasoningEffort,
};

#[derive(Debug, Clone)]
pub struct BackendRequest {
    pub workspace_root: PathBuf,
    pub provider_id: String,
    pub model: String,
    pub prompt: String,
    pub attachments: Vec<ChatAttachment>,
    pub effort: ReasoningEffort,
    pub approval_mode: ApprovalMode,
    pub session_id: Option<String>,
    pub plan_only: bool,
    pub strip_api_keys: bool,
    pub antigravity_transport: String,
    pub custom_binary_override: Option<String>,
    pub custom_cli: Option<CustomCliConfig>,
    pub direct_api_vendor: DirectApiVendor,
    pub direct_api_base_url: Option<String>,
    pub mcp_servers: Vec<McpServerConfig>,
}

#[derive(Clone, Default)]
pub struct ApprovalBroker {
    pending: Arc<Mutex<HashMap<String, oneshot::Sender<bool>>>>,
}

impl ApprovalBroker {
    pub fn register(&self, request_id: String) -> oneshot::Receiver<bool> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut map) = self.pending.lock() {
            map.insert(request_id, tx);
        }
        rx
    }

    pub fn resolve(&self, request_id: &str, approved: bool) -> bool {
        let sender = self
            .pending
            .lock()
            .ok()
            .and_then(|mut map| map.remove(request_id));
        if let Some(tx) = sender {
            let _ = tx.send(approved);
            true
        } else {
            false
        }
    }

    pub fn cancel_all(&self) {
        if let Ok(mut map) = self.pending.lock() {
            for (_, tx) in map.drain() {
                let _ = tx.send(false);
            }
        }
    }
}

pub async fn detect_all_providers_async(
    global: GlobalConfig,
    project: Option<ProjectConfig>,
) -> Vec<ProviderDetection> {
    let strip = project.as_ref().map(|p| p.strip_api_keys).unwrap_or(true);
    let global_for_cli = global.clone();

    let mut results = tokio::task::spawn_blocking(move || {
        let mut items = Vec::new();
        items.push(detect_claude(&global_for_cli, strip));
        items.push(detect_antigravity(&global_for_cli));
        items.push(detect_codex(&global_for_cli, strip));
        items.push(detect_gemini(&global_for_cli));

        for custom in &global_for_cli.custom_clis {
            items.push(detect_custom_cli(custom));
        }
        items
    })
    .await
    .unwrap_or_default();

    results.push(detect_direct_api(&global).await);
    results
}

fn claude_catalog() -> Vec<String> {
    vec![
        "claude-sonnet-5-5",
        "claude-opus-5-5",
        "claude-fable-5-2",
        "claude-haiku-5-5",
        "sonnet",
        "opus",
        "fable",
        "haiku",
        "claude-sonnet-4-6",
        "claude-opus-4-6",
        "claude-haiku-4-5",
        "claude-3-7-sonnet-latest",
        "claude-3-5-sonnet-latest",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn antigravity_fallback_catalog() -> Vec<String> {
    vec![
        "gemini-3.1-pro-preview",
        "gemini-3-pro-preview",
        "gemini-3-flash-preview",
        "gemini-2.5-pro",
        "gemini-2.5-flash",
        "claude-opus-5-5",
        "claude-sonnet-5-5",
        "claude-sonnet-4-6",
        "claude-opus-4-6",
        "gpt-5-codex",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn codex_catalog() -> Vec<String> {
    vec![
        "gpt-6.2-astra",
        "gpt-6.1-sol",
        "gpt-6-luna",
        "gpt-5.3-codex",
        "gpt-5.2-codex",
        "gpt-5.1-codex-max",
        "gpt-5.1-codex",
        "gpt-5.1-codex-mini",
        "gpt-5-codex",
        "gpt-5",
        "gpt-5-mini",
        "o3-pro",
        "o3",
        "o4-mini",
        "gpt-4.1",
        "gpt-4.1-mini",
        "codex-mini-latest",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn gemini_fallback_catalog() -> Vec<String> {
    vec![
        "auto-gemini-3",
        "auto-gemini-2.5",
        "gemini-3.1-pro-preview",
        "gemini-3-pro-preview",
        "gemini-3-flash-preview",
        "gemini-2.5-pro",
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-2.0-flash",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn merge_unique_models(discovered: Vec<String>, fallback: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    for model in discovered.into_iter().chain(fallback.into_iter()) {
        let trimmed = model.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !out.iter().any(|existing: &String| existing == trimmed) {
            out.push(trimmed.to_string());
        }
    }
    out
}

fn parse_cli_model_list(stdout: &str) -> Vec<String> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    if let Ok(json_val) = serde_json::from_str::<serde_json::Value>(trimmed) {
        let mut from_json = Vec::new();
        let array = json_val
            .as_array()
            .or_else(|| json_val.get("models").and_then(|v| v.as_array()))
            .or_else(|| json_val.get("data").and_then(|v| v.as_array()));
        if let Some(items) = array {
            for item in items {
                if let Some(id) = item
                    .as_str()
                    .or_else(|| item.get("id").and_then(|v| v.as_str()))
                    .or_else(|| item.get("name").and_then(|v| v.as_str()))
                {
                    let clean = id.trim_start_matches("models/").trim();
                    if !clean.is_empty() {
                        from_json.push(clean.to_string());
                    }
                }
            }
        }
        if !from_json.is_empty() {
            return from_json;
        }
    }

    let mut out = Vec::new();
    for line in trimmed.lines() {
        let clean = line
            .trim()
            .trim_start_matches(['*', '-', '•', ' '])
            .trim();
        if clean.is_empty()
            || clean.starts_with("Available")
            || clean.starts_with("Usage")
            || clean.starts_with("MODEL")
            || clean.starts_with("---")
        {
            continue;
        }
        if let Some(token) = clean.split_whitespace().next() {
            let candidate = token.trim_matches(['`', ',', ';', ':']);
            if candidate.len() >= 2
                && candidate
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | ':'))
            {
                out.push(candidate.to_string());
            }
        }
    }
    out
}

fn detect_claude(global: &GlobalConfig, strip_api_key: bool) -> ProviderDetection {
    let custom_path = global.custom_binary_paths.get("claude").map(String::as_str);
    let enabled = global
        .enabled_providers
        .get("claude")
        .copied()
        .unwrap_or(true);
    let resolved = resolve_executable("claude", custom_path);
    let mut installed = false;
    let mut authenticated = false;
    let mut version = None;
    let mut binary_path = None;
    let mut status_detail = "Not installed on PATH".to_string();

    if let Some(cmd) = resolved {
        installed = true;
        binary_path = Some(cmd.display_path.clone());
        let removed: &[&str] = if strip_api_key {
            &["ANTHROPIC_API_KEY"]
        } else {
            &[]
        };

        if let Ok(ver) = run_probe_resolved(&cmd, &["--version"], None, 4, removed) {
            if ver.success {
                version = Some(ver.stdout.trim().to_string());
            }
        }

        match run_probe_resolved(&cmd, &["auth", "status"], None, 5, removed) {
            Ok(out) if out.success => {
                authenticated = true;
                status_detail = "Ready (local CLI session)".to_string();
            }
            Ok(out) => {
                let detail = out.stderr.trim();
                status_detail = if detail.is_empty() {
                    "Installed; sign in via Terminal (`claude auth login`)".to_string()
                } else {
                    format!("Sign in required ({detail})")
                };
            }
            Err(_) => {
                status_detail = "Installed (auth check timed out; verify in Terminal)".to_string();
            }
        }
    }

    ProviderDetection {
        id: "claude".to_string(),
        name: "Claude Code CLI".to_string(),
        short_name: "Claude".to_string(),
        kind: "cli".to_string(),
        installed,
        authenticated,
        enabled,
        binary_path,
        version,
        models: claude_catalog(),
        status_detail,
        supports_native_approval: true,
        login_command: Some("claude auth login".to_string()),
    }
}

fn detect_antigravity(global: &GlobalConfig) -> ProviderDetection {
    let custom_path = global
        .custom_binary_paths
        .get("antigravity")
        .map(String::as_str);
    let enabled = global
        .enabled_providers
        .get("antigravity")
        .copied()
        .unwrap_or(true);
    let resolved = resolve_executable("agy", custom_path);
    let mut installed = false;
    let mut authenticated = false;
    let mut version = None;
    let mut binary_path = None;
    let mut discovered = Vec::new();
    let mut status_detail = "Not installed on PATH".to_string();

    if let Some(cmd) = resolved {
        installed = true;
        binary_path = Some(cmd.display_path.clone());
        if let Ok(ver) = run_probe_resolved(&cmd, &["--version"], None, 4, &[]) {
            if ver.success {
                version = Some(ver.stdout.trim().to_string());
            }
        }
        match run_probe_resolved(&cmd, &["models"], None, 5, &[]) {
            Ok(out) if out.success => {
                authenticated = true;
                discovered = parse_cli_model_list(&out.stdout);
                status_detail = if discovered.is_empty() {
                    "Ready (ACP / stream-json)".to_string()
                } else {
                    format!("Ready ({} live models from agy)", discovered.len())
                };
            }
            _ => {
                status_detail = "Installed; sign in via Terminal (`agy acp --login`)".to_string();
            }
        }
    }

    ProviderDetection {
        id: "antigravity".to_string(),
        name: "Antigravity CLI".to_string(),
        short_name: "Antigravity".to_string(),
        kind: "cli".to_string(),
        installed,
        authenticated,
        enabled,
        binary_path,
        version,
        models: merge_unique_models(discovered, antigravity_fallback_catalog()),
        status_detail,
        supports_native_approval: true,
        login_command: Some("agy acp --login".to_string()),
    }
}

fn detect_codex(global: &GlobalConfig, strip_api_key: bool) -> ProviderDetection {
    let custom_path = global.custom_binary_paths.get("codex").map(String::as_str);
    let enabled = global
        .enabled_providers
        .get("codex")
        .copied()
        .unwrap_or(true);
    let resolved = resolve_executable("codex", custom_path);
    let mut installed = false;
    let mut authenticated = false;
    let mut version = None;
    let mut binary_path = None;
    let mut status_detail = "Not installed on PATH".to_string();

    if let Some(cmd) = resolved {
        installed = true;
        binary_path = Some(cmd.display_path.clone());
        let removed: &[&str] = if strip_api_key {
            &["OPENAI_API_KEY"]
        } else {
            &[]
        };

        if let Ok(ver) = run_probe_resolved(&cmd, &["--version"], None, 4, removed) {
            if ver.success {
                version = Some(ver.stdout.trim().to_string());
            }
        }
        match run_probe_resolved(&cmd, &["login", "status"], None, 5, removed) {
            Ok(out) if out.success => {
                authenticated = true;
                status_detail = "Ready (Codex login)".to_string();
            }
            _ => {
                status_detail = "Installed; sign in via Terminal (`codex login`)".to_string();
            }
        }
    }

    ProviderDetection {
        id: "codex".to_string(),
        name: "OpenAI Codex CLI".to_string(),
        short_name: "Codex".to_string(),
        kind: "cli".to_string(),
        installed,
        authenticated,
        enabled,
        binary_path,
        version,
        models: codex_catalog(),
        status_detail,
        supports_native_approval: false,
        login_command: Some("codex login".to_string()),
    }
}

fn detect_gemini(global: &GlobalConfig) -> ProviderDetection {
    let custom_path = global.custom_binary_paths.get("gemini").map(String::as_str);
    let enabled = global
        .enabled_providers
        .get("gemini")
        .copied()
        .unwrap_or(true);
    let resolved = resolve_executable("gemini", custom_path);
    let mut installed = false;
    let mut authenticated = false;
    let mut version = None;
    let mut binary_path = None;
    let mut discovered = Vec::new();
    let mut status_detail = "Not installed on PATH".to_string();

    if let Some(cmd) = resolved {
        installed = true;
        binary_path = Some(cmd.display_path.clone());
        if let Ok(ver) = run_probe_resolved(&cmd, &["--version"], None, 4, &[]) {
            if ver.success {
                version = Some(ver.stdout.trim().to_string());
                authenticated = true;
                status_detail = "Ready (Google OAuth / GEMINI_API_KEY)".to_string();
            }
        } else {
            status_detail = "Installed; authenticate via Terminal (`gemini`)".to_string();
        }
        if let Ok(out) = run_probe_resolved(&cmd, &["--list-models"], None, 5, &[]) {
            if out.success {
                discovered = parse_cli_model_list(&out.stdout);
            }
        }
    }

    ProviderDetection {
        id: "gemini".to_string(),
        name: "Gemini CLI".to_string(),
        short_name: "Gemini".to_string(),
        kind: "cli".to_string(),
        installed,
        authenticated,
        enabled,
        binary_path,
        version,
        models: merge_unique_models(discovered, gemini_fallback_catalog()),
        status_detail,
        supports_native_approval: false,
        login_command: Some("gemini".to_string()),
    }
}

fn detect_custom_cli(custom: &CustomCliConfig) -> ProviderDetection {
    let resolved = resolve_executable(&custom.binary, Some(&custom.binary));
    let mut installed = false;
    let mut version = None;
    let mut binary_path = None;
    let mut status_detail = format!("Binary '{}' not found", custom.binary);

    if let Some(cmd) = resolved {
        installed = true;
        binary_path = Some(cmd.display_path.clone());
        let args: Vec<&str> = if custom.status_args.is_empty() {
            vec!["--version"]
        } else {
            custom.status_args.iter().map(String::as_str).collect()
        };
        if let Ok(out) = run_probe_resolved(&cmd, &args, None, 4, &[]) {
            if out.success {
                version = Some(out.stdout.trim().to_string());
                status_detail = format!("Ready ({:?})", custom.protocol);
            } else {
                status_detail = "Binary found (status check returned non-zero)".to_string();
            }
        } else {
            status_detail = "Binary found".to_string();
        }
    }

    let models = if custom.models.is_empty() {
        vec!["default".to_string()]
    } else {
        custom.models.clone()
    };

    ProviderDetection {
        id: custom.id.clone(),
        name: custom.name.clone(),
        short_name: custom.name.clone(),
        kind: "custom_cli".to_string(),
        installed,
        authenticated: installed,
        enabled: custom.enabled,
        binary_path,
        version,
        models,
        status_detail,
        supports_native_approval: matches!(custom.protocol, crate::types::CustomCliProtocol::Acp),
        login_command: None,
    }
}

async fn detect_direct_api(global: &GlobalConfig) -> ProviderDetection {
    let vendor_name = match global.direct_api_vendor {
        DirectApiVendor::Anthropic => "anthropic",
        DirectApiVendor::Openai => "openai",
        DirectApiVendor::Gemini => "gemini",
    };
    let stored_key = SecretVault::get_api_key(vendor_name).ok().flatten();
    let has_key = stored_key.is_some();
    let enabled = global
        .enabled_providers
        .get("direct_api")
        .copied()
        .unwrap_or(false);

    let fallback = match global.direct_api_vendor {
        DirectApiVendor::Anthropic => claude_catalog(),
        DirectApiVendor::Openai => codex_catalog(),
        DirectApiVendor::Gemini => gemini_fallback_catalog(),
    };

    let live_models = if let Some(ref api_key) = stored_key {
        fetch_direct_api_models(global.direct_api_vendor, api_key, global.direct_api_base_url.as_deref())
            .await
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    let models = merge_unique_models(live_models.clone(), fallback);
    let status_detail = if has_key {
        if !live_models.is_empty() {
            format!(
                "Key in Credential Manager ({vendor_name} · {} live API models)",
                live_models.len()
            )
        } else {
            format!("Key stored in Credential Manager ({vendor_name})")
        }
    } else {
        format!("No {vendor_name} API key stored in Credential Manager")
    };

    ProviderDetection {
        id: "direct_api".to_string(),
        name: "Direct API (BYOK)".to_string(),
        short_name: "Direct API".to_string(),
        kind: "direct_api".to_string(),
        installed: true,
        authenticated: has_key,
        enabled,
        binary_path: Some("Windows Credential Manager".to_string()),
        version: Some(vendor_name.to_string()),
        models,
        status_detail,
        supports_native_approval: true,
        login_command: None,
    }
}

/*
    Query the configured Direct API vendor's /models endpoint when an API key is
    present so every model enabled on the user's account is surfaced automatically.
*/
async fn fetch_direct_api_models(
    vendor: DirectApiVendor,
    api_key: &str,
    custom_base_url: Option<&str>,
) -> Option<Vec<String>> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .ok()?;

    let resp = match vendor {
        DirectApiVendor::Anthropic => {
            let base = custom_base_url
                .filter(|s| !s.trim().is_empty())
                .map(|u| u.trim_end_matches("/messages").trim_end_matches('/'))
                .unwrap_or("https://api.anthropic.com/v1");
            client
                .get(format!("{base}/models?limit=100"))
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .send()
                .await
                .ok()?
        }
        DirectApiVendor::Openai => {
            let base = custom_base_url
                .filter(|s| !s.trim().is_empty())
                .map(|u| u.trim_end_matches("/chat/completions").trim_end_matches('/'))
                .unwrap_or("https://api.openai.com/v1");
            client
                .get(format!("{base}/models"))
                .bearer_auth(api_key)
                .send()
                .await
                .ok()?
        }
        DirectApiVendor::Gemini => {
            let base = custom_base_url
                .filter(|s| !s.trim().is_empty())
                .map(|u| u.trim_end_matches('/'))
                .unwrap_or("https://generativelanguage.googleapis.com/v1beta");
            client
                .get(format!("{base}/models?pageSize=100&key={api_key}"))
                .send()
                .await
                .ok()?
        }
    };

    if !resp.status().is_success() {
        return None;
    }

    let body: serde_json::Value = resp.json().await.ok()?;
    let mut ids = Vec::new();
    match vendor {
        DirectApiVendor::Anthropic | DirectApiVendor::Openai => {
            if let Some(arr) = body.get("data").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                        let keep = match vendor {
                            DirectApiVendor::Openai => {
                                id.starts_with("gpt-")
                                    || id.starts_with("o1")
                                    || id.starts_with("o3")
                                    || id.starts_with("o4")
                                    || id.contains("codex")
                            }
                            _ => true,
                        };
                        if keep {
                            ids.push(id.to_string());
                        }
                    }
                }
            }
        }
        DirectApiVendor::Gemini => {
            if let Some(arr) = body.get("models").and_then(|v| v.as_array()) {
                for item in arr {
                    let supports_generate = item
                        .get("supportedGenerationMethods")
                        .and_then(|v| v.as_array())
                        .is_none_or(|methods| {
                            methods
                                .iter()
                                .any(|m| m.as_str() == Some("generateContent"))
                        });
                    if supports_generate {
                        if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                            ids.push(name.trim_start_matches("models/").to_string());
                        }
                    }
                }
            }
        }
    }

    ids.sort();
    ids.reverse();
    Some(ids)
}

pub async fn execute_backend_request(
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    approvals: ApprovalBroker,
    job: JobProcessHandle,
    cancel: CancellationToken,
) -> AxonResult<String> {
    match req.provider_id.as_str() {
        "claude" => claude::run(req, events_tx, approvals, job, cancel).await,
        "antigravity" => antigravity::run(req, events_tx, approvals, job, cancel).await,
        "codex" => codex::run(req, events_tx, job, cancel).await,
        "gemini" => gemini::run(req, events_tx, job, cancel).await,
        "direct_api" => direct_api::run(req, events_tx, approvals, cancel).await,
        _ => {
            if req.custom_cli.is_some() {
                custom_cli::run(req, events_tx, approvals, job, cancel).await
            } else {
                Err(AxonError::ProviderUnavailable(format!(
                    "Unknown provider '{}'",
                    req.provider_id
                )))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_plain_and_json_cli_model_lists() {
        let plain = "Available models:\n- gemini-3-pro-preview (recommended)\n* claude-sonnet-5-5\n";
        assert_eq!(
            parse_cli_model_list(plain),
            vec!["gemini-3-pro-preview", "claude-sonnet-5-5"]
        );

        let json = r#"{"models":[{"name":"models/gemini-2.5-pro"},{"id":"claude-opus-5-5"}]}"#;
        assert_eq!(
            parse_cli_model_list(json),
            vec!["gemini-2.5-pro", "claude-opus-5-5"]
        );
    }

    #[test]
    fn merges_discovered_models_ahead_of_fallback_without_duplicates() {
        let merged = merge_unique_models(
            vec!["custom-live".to_string(), "gemini-2.5-pro".to_string()],
            vec!["gemini-2.5-pro".to_string(), "gemini-2.5-flash".to_string()],
        );
        assert_eq!(merged, vec!["custom-live", "gemini-2.5-pro", "gemini-2.5-flash"]);
    }
}
