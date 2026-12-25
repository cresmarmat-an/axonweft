pub mod antigravity;
pub mod claude;
pub mod codex;
pub mod custom_cli;
pub mod direct_api;
pub mod local_ai;

use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use chrono::Utc;
use futures_util::future::join_all;
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;
use crate::error::{AxonError, AxonResult};
use crate::process::{
    configure_std_command, resolve_executable, run_probe_resolved, run_probe_resolved_with_env,
    JobProcessHandle, ProbeOutput, ResolvedCommand,
};
use crate::security::{app_config_dir, SecretVault};
use crate::storage::atomic_write_bytes;
use crate::types::{
    AgentEvent, ApiProviderTestResult, ApprovalMode, ChatAttachment, CustomApiProviderConfig,
    CustomCliConfig, CustomCliTestResult, DirectApiVendor, GlobalConfig, McpServerConfig,
    ProjectConfig, ProviderDetection, ReasoningEffort,
};

const PROVIDER_MODELS_CACHE_FILE: &str = "provider_models_cache.json";

#[derive(Debug, Clone)]
pub struct BackendRequest {
    pub workspace_root: PathBuf,
    pub provider_id: String,
    pub model: String,
    pub system_prompt: Option<String>,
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
    pub custom_api_provider: Option<CustomApiProviderConfig>,
    pub direct_api_vendor: DirectApiVendor,
    pub direct_api_base_url: Option<String>,
    pub local_ai_backend: String,
    pub local_ai_base_url: Option<String>,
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

fn load_provider_models_cache() -> HashMap<String, Vec<String>> {
    let Ok(dir) = app_config_dir() else {
        return HashMap::new();
    };
    let path = dir.join(PROVIDER_MODELS_CACHE_FILE);
    let Ok(raw) = fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, Vec<String>>>(&raw).unwrap_or_default()
}

fn load_cached_provider_models(provider_id: &str) -> Vec<String> {
    load_provider_models_cache()
        .remove(provider_id)
        .unwrap_or_default()
}

fn save_cached_provider_models(provider_id: &str, models: &[String]) {
    if models.is_empty() {
        return;
    }
    let Ok(dir) = app_config_dir() else {
        return;
    };
    let path = dir.join(PROVIDER_MODELS_CACHE_FILE);
    let mut map = load_provider_models_cache();
    map.insert(provider_id.to_string(), models.to_vec());
    if let Ok(bytes) = serde_json::to_vec_pretty(&map) {
        let _ = atomic_write_bytes(&path, &bytes);
    }
}

/*
    Run a CLI probe with automatic single retry when the first attempt hits a
    cold-start timeout on Windows, avoiding flaky empty model lists.
*/
fn run_probe_with_retry(
    resolved: &ResolvedCommand,
    args: &[&str],
    timeout_secs: u64,
    removed_env: &[&str],
    extra_env: &[(&str, &str)],
) -> AxonResult<ProbeOutput> {
    match run_probe_resolved_with_env(resolved, args, None, timeout_secs, removed_env, extra_env) {
        Ok(out) => Ok(out),
        Err(first_err) => {
            if first_err.to_string().contains("timed out") {
                run_probe_resolved_with_env(
                    resolved,
                    args,
                    None,
                    timeout_secs.saturating_add(6),
                    removed_env,
                    extra_env,
                )
            } else {
                Err(first_err)
            }
        }
    }
}

/*
    Probe all configured local CLIs, Local AI runtimes, custom API providers,
    and Direct API concurrently so live model discovery completes in one
    parallel round-trip with deterministic display ordering.
*/
pub async fn detect_all_providers_async(
    global: GlobalConfig,
    project: Option<ProjectConfig>,
) -> Vec<ProviderDetection> {
    let strip = project.as_ref().map(|p| p.strip_api_keys).unwrap_or(true);

    let g_claude = global.clone();
    let g_agy = global.clone();
    let g_codex = global.clone();
    let g_local = global.clone();
    let g_direct = global.clone();
    let custom_clis = global.custom_clis.clone();
    let custom_apis = global.custom_api_providers.clone();

    let claude_fut = detect_claude_async(g_claude, strip);
    let agy_fut = tokio::task::spawn_blocking(move || detect_antigravity(&g_agy));
    let codex_fut = tokio::task::spawn_blocking(move || detect_codex(&g_codex, strip));
    let local_fut = local_ai::detect_local_ai_provider(&g_local);
    let custom_api_futs = join_all(custom_apis.into_iter().map(detect_custom_api_provider));
    let custom_cli_futs = join_all(
        custom_clis
            .into_iter()
            .map(|custom| tokio::task::spawn_blocking(move || detect_custom_cli(&custom))),
    );
    let direct_fut = detect_direct_api(&g_direct);

    let (claude_res, agy_res, codex_res, local_res, custom_api_results, custom_cli_results, direct_res) = tokio::join!(
        claude_fut,
        agy_fut,
        codex_fut,
        local_fut,
        custom_api_futs,
        custom_cli_futs,
        direct_fut
    );

    let mut results = Vec::new();
    results.push(claude_res);
    if let Ok(agy) = agy_res {
        results.push(agy);
    }
    if let Ok(codex) = codex_res {
        results.push(codex);
    }
    results.push(local_res);
    for api_prov in custom_api_results {
        results.push(api_prov);
    }
    for item in custom_cli_results {
        if let Ok(custom) = item {
            results.push(custom);
        }
    }
    results.push(direct_res);
    results
}

/*
    Refresh a single provider by ID so retrying or testing one CLI or API does
    not force every other provider to re-run probes.
*/
pub async fn detect_single_provider_async(
    provider_id: String,
    global: GlobalConfig,
    project: Option<ProjectConfig>,
) -> Option<ProviderDetection> {
    let strip = project.as_ref().map(|p| p.strip_api_keys).unwrap_or(true);
    match provider_id.as_str() {
        "claude" => Some(detect_claude_async(global, strip).await),
        "antigravity" => tokio::task::spawn_blocking(move || detect_antigravity(&global))
            .await
            .ok(),
        "codex" => tokio::task::spawn_blocking(move || detect_codex(&global, strip))
            .await
            .ok(),
        "local_ai" => Some(local_ai::detect_local_ai_provider(&global).await),
        "direct_api" => Some(detect_direct_api(&global).await),
        _ => {
            if let Some(api) = global
                .custom_api_providers
                .iter()
                .find(|p| p.id == provider_id)
                .cloned()
            {
                return Some(detect_custom_api_provider(api).await);
            }
            if let Some(cli) = global
                .custom_clis
                .iter()
                .find(|c| c.id == provider_id)
                .cloned()
            {
                return tokio::task::spawn_blocking(move || detect_custom_cli(&cli))
                    .await
                    .ok();
            }
            None
        }
    }
}

fn dedup_preserve_order(items: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    for item in items {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !out.iter().any(|existing: &String| existing == trimmed) {
            out.push(trimmed.to_string());
        }
    }
    out
}

/*
    Parse live model lists printed by local CLIs in either JSON format
    (such as `gemini models -o json`) or plain-text / tab-separated formats
    (such as `agy models` and `gemini --list-models`), ignoring indented
    metadata lines and header labels.
*/
pub fn parse_cli_model_list(stdout: &str) -> Vec<String> {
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
                    .or_else(|| item.get("modelId").and_then(|v| v.as_str()))
                    .or_else(|| item.get("id").and_then(|v| v.as_str()))
                    .or_else(|| item.get("slug").and_then(|v| v.as_str()))
                    .or_else(|| item.get("value").and_then(|v| v.as_str()))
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
            return dedup_preserve_order(from_json);
        }
    }

    let has_top_level_entries = trimmed.lines().any(|line| {
        let t = line.trim();
        if t.is_empty() || line.starts_with("  ") || line.starts_with('\t') {
            return false;
        }
        let lower = t.to_ascii_lowercase();
        !(lower.starts_with("available")
            || lower.starts_with("usage")
            || lower.starts_with("model ")
            || lower.starts_with("models:")
            || lower.starts_with("fetching")
            || t.starts_with("---")
            || t.ends_with(':'))
    });

    let mut out = Vec::new();
    for raw_line in trimmed.lines() {
        let trimmed_line = raw_line.trim();
        if trimmed_line.is_empty() {
            continue;
        }

        let is_bulleted = trimmed_line.starts_with("- ")
            || trimmed_line.starts_with("* ")
            || trimmed_line.starts_with("• ");
        let is_indented = raw_line.starts_with("  ") || raw_line.starts_with('\t');
        if has_top_level_entries && is_indented && !is_bulleted {
            continue;
        }

        let clean = trimmed_line
            .trim_start_matches(['*', '-', '•', ' '])
            .trim();
        let lower = clean.to_ascii_lowercase();
        if clean.is_empty()
            || lower.starts_with("available")
            || lower.starts_with("usage")
            || lower.starts_with("fetching")
            || lower.starts_with("description:")
            || lower.starts_with("context limit:")
            || lower.starts_with("context:")
            || clean.starts_with("MODEL")
            || clean.starts_with("---")
        {
            continue;
        }

        let first_col = clean.split('\t').next().unwrap_or(clean).trim();
        if let Some(raw_token) = first_col.split_whitespace().next() {
            if raw_token.ends_with(':') {
                continue;
            }
            let candidate = raw_token.trim_matches(['`', ',', ';', ':']);
            let cand_lower = candidate.to_ascii_lowercase();
            if matches!(
                cand_lower.as_str(),
                "description" | "context" | "available" | "usage" | "fetching" | "models" | "model"
            ) {
                continue;
            }
            if candidate.len() >= 2
                && candidate
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | ':'))
            {
                out.push(candidate.to_string());
            }
        }
    }
    dedup_preserve_order(out)
}

fn parse_semver_prefix(raw: &str) -> Option<(u32, u32, u32)> {
    let token = raw.trim().split_whitespace().next()?;
    let mut parts = token.trim_start_matches('v').split('.');
    let major: u32 = parts.next()?.parse().ok()?;
    let minor: u32 = parts.next()?.parse().ok()?;
    let patch_part = parts.next()?;
    let patch_digits: String = patch_part.chars().take_while(|c| c.is_ascii_digit()).collect();
    let patch: u32 = patch_digits.parse().ok()?;
    Some((major, minor, patch))
}

/*
    Read Claude Code CLI's live synced model-catalog cache directory and return
    the ordered list of model IDs offered to the logged-in organization and
    compatible with the installed CLI version.
*/
pub fn parse_claude_model_catalog_dir(
    catalog_dir: &Path,
    org_id: Option<&str>,
    cli_version: Option<&str>,
) -> Vec<String> {
    if !catalog_dir.is_dir() {
        return Vec::new();
    }

    let installed_semver = cli_version.and_then(parse_semver_prefix);
    let mut candidates: Vec<(bool, bool, i64, Vec<String>)> = Vec::new();

    let Ok(entries) = fs::read_dir(catalog_dir) else {
        return Vec::new();
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !file_name.ends_with(".json") || file_name.ends_with(".badges.json") {
            continue;
        }

        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
            continue;
        };
        let Some(models_arr) = val.pointer("/catalog/config/models").and_then(|v| v.as_array()) else {
            continue;
        };

        let fetched_at = val.get("fetchedAt").and_then(|v| v.as_i64()).unwrap_or(0);
        let surface = val
            .pointer("/catalog/surface")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let org_uuid = val.get("organizationUuid").and_then(|v| v.as_str());
        let matches_org = org_id.is_some_and(|oid| {
            !oid.is_empty() && (file_name.starts_with(oid) || org_uuid == Some(oid))
        });
        let is_cc_surface = surface.eq_ignore_ascii_case("cc");

        let mut ids = Vec::new();
        for item in models_arr {
            let Some(id) = item.get("id").and_then(|v| v.as_str()) else {
                continue;
            };
            if let Some(min_ver_str) = item
                .get("min_claude_code_version")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
            {
                if let (Some(inst), Some(min_v)) = (installed_semver, parse_semver_prefix(min_ver_str)) {
                    if inst < min_v {
                        continue;
                    }
                }
            }
            let clean = id.trim();
            if !clean.is_empty() {
                ids.push(clean.to_string());
            }
        }

        let deduped = dedup_preserve_order(ids);
        if !deduped.is_empty() {
            candidates.push((matches_org, is_cc_surface, fetched_at, deduped));
        }
    }

    candidates.sort_by(|a, b| (b.0, b.1, b.2).cmp(&(a.0, a.1, a.2)));
    candidates.into_iter().next().map(|c| c.3).unwrap_or_default()
}

fn read_claude_settings_model(config_dir: &Path) -> Option<String> {
    let raw = fs::read_to_string(config_dir.join("settings.json")).ok()?;
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    val.get("model")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

async fn fetch_claude_oauth_models(config_dir: &Path) -> Vec<String> {
    let creds_path = config_dir.join(".credentials.json");
    let Ok(raw) = fs::read_to_string(&creds_path) else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return Vec::new();
    };
    let expires_at = val
        .pointer("/claudeAiOauth/expiresAt")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    if expires_at <= Utc::now().timestamp_millis() + 5_000 {
        return Vec::new();
    }
    let Some(token) = val
        .pointer("/claudeAiOauth/accessToken")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    else {
        return Vec::new();
    };

    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
    else {
        return Vec::new();
    };
    let Ok(resp) = client
        .get("https://api.anthropic.com/v1/models?limit=100")
        .header("Authorization", format!("Bearer {token}"))
        .header("anthropic-beta", "oauth-2025-04-20")
        .header("anthropic-version", "2023-06-01")
        .send()
        .await
    else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(body) = resp.json::<serde_json::Value>().await else {
        return Vec::new();
    };
    let mut ids = Vec::new();
    if let Some(arr) = body.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                ids.push(id.to_string());
            }
        }
    }
    dedup_preserve_order(ids)
}

/*
    Parse Codex CLI's local `~/.codex/models_cache.json`, returning only models
    marked visible (`visibility == "list"` or unspecified) in Codex's priority order.
*/
pub fn parse_codex_models_cache_json(raw: &str) -> Vec<String> {
    let Ok(val) = serde_json::from_str::<serde_json::Value>(raw) else {
        return Vec::new();
    };
    let Some(arr) = val.get("models").and_then(|v| v.as_array()) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in arr {
        let vis = item
            .get("visibility")
            .and_then(|v| v.as_str())
            .unwrap_or("list");
        if vis.eq_ignore_ascii_case("hide") || vis.eq_ignore_ascii_case("none") {
            continue;
        }
        if let Some(slug) = item
            .get("slug")
            .or_else(|| item.get("id"))
            .and_then(|v| v.as_str())
        {
            let clean = slug.trim();
            if !clean.is_empty() {
                out.push(clean.to_string());
            }
        }
    }
    dedup_preserve_order(out)
}

fn read_codex_config_model(codex_home: &Path) -> Option<String> {
    let raw = fs::read_to_string(codex_home.join("config.toml")).ok()?;
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if trimmed.starts_with('[') {
            break;
        }
        if let Some(rest) = trimmed.strip_prefix("model") {
            let rest = rest.trim_start();
            if let Some(rhs) = rest.strip_prefix('=') {
                let value = rhs
                    .split('#')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .trim_matches(['"', '\''])
                    .trim();
                if !value.is_empty() {
                    return Some(value.to_string());
                }
            }
        }
    }
    None
}

/*
    Query `codex app-server` over stdio JSON-RPC (`initialize` -> `model/list`)
    when a newly authenticated Codex CLI has not written `models_cache.json` yet.
*/
fn probe_codex_app_server_models(resolved: &ResolvedCommand, removed_env: &[&str]) -> Vec<String> {
    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    cmd.arg("app-server");
    cmd.stdin(Stdio::piped());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::null());
    for env_var in removed_env {
        cmd.env_remove(env_var);
    }
    configure_std_command(&mut cmd);

    let Ok(mut child) = cmd.spawn() else {
        return Vec::new();
    };
    let Some(mut stdin) = child.stdin.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Vec::new();
    };
    let Some(stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Vec::new();
    };

    let init_line = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "clientInfo": { "name": "axonweft", "version": env!("CARGO_PKG_VERSION") }
        }
    });
    let list_line = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "model/list",
        "params": {}
    });
    let _ = writeln!(stdin, "{init_line}");
    let _ = writeln!(stdin, "{list_line}");
    let _ = stdin.flush();
    drop(stdin);

    let (tx, rx) = std::sync::mpsc::channel::<Vec<String>>();
    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            let Ok(val) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
                continue;
            };
            if val.get("id").and_then(|v| v.as_i64()) == Some(2) {
                let arr = val
                    .pointer("/result/data")
                    .or_else(|| val.pointer("/result/models"))
                    .and_then(|v| v.as_array());
                let mut models = Vec::new();
                if let Some(items) = arr {
                    for item in items {
                        if let Some(id) = item
                            .get("id")
                            .or_else(|| item.get("model"))
                            .or_else(|| item.get("slug"))
                            .and_then(|v| v.as_str())
                        {
                            models.push(id.to_string());
                        }
                    }
                }
                let _ = tx.send(dedup_preserve_order(models));
                return;
            }
        }
        let _ = tx.send(Vec::new());
    });

    let deadline = Instant::now() + Duration::from_secs(18);
    let discovered = loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break Vec::new();
        }
        match rx.recv_timeout(remaining.min(Duration::from_millis(100))) {
            Ok(models) => break models,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break Vec::new(),
        }
    };

    let _ = child.kill();
    let _ = child.wait();
    discovered
}

struct ClaudeProbeResult {
    detection: ProviderDetection,
    config_dir: Option<PathBuf>,
}

async fn detect_claude_async(global: GlobalConfig, strip_api_key: bool) -> ProviderDetection {
    let mut probe = tokio::task::spawn_blocking(move || detect_claude_blocking(&global, strip_api_key))
        .await
        .unwrap_or_else(|_| ClaudeProbeResult {
            detection: ProviderDetection {
                id: "claude".to_string(),
                name: "Claude Code CLI".to_string(),
                short_name: "Claude".to_string(),
                kind: "cli".to_string(),
                installed: false,
                authenticated: false,
                enabled: true,
                binary_path: None,
                version: None,
                models: Vec::new(),
                status_detail: "Detection task failed".to_string(),
                supports_native_approval: true,
                login_command: Some("claude auth login".to_string()),
            },
            config_dir: None,
        });

    if probe.detection.installed && probe.detection.authenticated && probe.detection.models.is_empty() {
        if let Some(ref cfg_dir) = probe.config_dir {
            let mut oauth_models = fetch_claude_oauth_models(cfg_dir).await;
            if let Some(cfg_model) = read_claude_settings_model(cfg_dir) {
                if !oauth_models.iter().any(|m| m == &cfg_model) {
                    oauth_models.push(cfg_model);
                }
            }
            probe.detection.models = dedup_preserve_order(oauth_models);
            if !probe.detection.models.is_empty() {
                save_cached_provider_models("claude", &probe.detection.models);
                probe.detection.status_detail = format!(
                    "Ready ({} live models from Claude CLI)",
                    probe.detection.models.len()
                );
            }
        }
        if probe.detection.models.is_empty() {
            let cached = load_cached_provider_models("claude");
            if !cached.is_empty() {
                probe.detection.models = cached;
                probe.detection.status_detail = format!(
                    "Ready ({} cached models · click Refresh to sync)",
                    probe.detection.models.len()
                );
            }
        }
    } else if !probe.detection.models.is_empty() {
        save_cached_provider_models("claude", &probe.detection.models);
    }

    probe.detection
}

fn has_claude_disk_credentials(config_dir: &Path) -> bool {
    let creds_path = config_dir.join(".credentials.json");
    let Ok(raw) = fs::read_to_string(creds_path) else {
        return false;
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return false;
    };
    val.pointer("/claudeAiOauth/accessToken")
        .and_then(|v| v.as_str())
        .is_some_and(|s| !s.trim().is_empty())
}

fn detect_claude_blocking(global: &GlobalConfig, strip_api_key: bool) -> ClaudeProbeResult {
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
    let mut models = Vec::new();
    let mut config_dir = dirs::home_dir().map(|h| h.join(".claude"));
    let mut org_id: Option<String> = None;
    let mut status_detail = "Not installed on PATH".to_string();

    if let Some(cmd) = resolved {
        installed = true;
        binary_path = Some(cmd.display_path.clone());
        let removed: &[&str] = if strip_api_key {
            &["ANTHROPIC_API_KEY"]
        } else {
            &[]
        };

        let ver_cmd = cmd.clone();
        let ver_removed: Vec<&'static str> = if strip_api_key {
            vec!["ANTHROPIC_API_KEY"]
        } else {
            Vec::new()
        };
        let ver_thread = std::thread::spawn(move || {
            run_probe_resolved(&ver_cmd, &["--version"], None, 10, &ver_removed)
                .ok()
                .filter(|v| v.success)
                .map(|v| v.stdout.trim().to_string())
                .filter(|s| !s.is_empty())
        });

        let auth_res = run_probe_with_retry(&cmd, &["auth", "status"], 20, removed, &[]);
        version = ver_thread.join().ok().flatten();

        match auth_res {
            Ok(out) => {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(out.stdout.trim()) {
                    authenticated = json
                        .get("loggedIn")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(out.success);
                    if let Some(dir) = json.get("configDirectory").and_then(|v| v.as_str()) {
                        if !dir.trim().is_empty() {
                            config_dir = Some(PathBuf::from(dir));
                        }
                    }
                    org_id = json
                        .get("orgId")
                        .and_then(|v| v.as_str())
                        .map(String::from);
                } else {
                    authenticated = out.success;
                }

                if authenticated {
                    if let Some(ref cfg_dir) = config_dir {
                        models = parse_claude_model_catalog_dir(
                            &cfg_dir.join("cache").join("model-catalog"),
                            org_id.as_deref(),
                            version.as_deref(),
                        );
                        if !models.is_empty() {
                            if let Some(cfg_model) = read_claude_settings_model(cfg_dir) {
                                if !models.iter().any(|m| m == &cfg_model) {
                                    models.push(cfg_model);
                                }
                            }
                        }
                    }
                    status_detail = if models.is_empty() {
                        "Ready (local CLI session)".to_string()
                    } else {
                        format!("Ready ({} live models from Claude CLI)", models.len())
                    };
                } else {
                    let detail = out.stderr.trim();
                    status_detail = if detail.is_empty() {
                        "Installed; sign in via Terminal (`claude auth login`)".to_string()
                    } else {
                        format!("Sign in required ({detail})")
                    };
                }
            }
            Err(_) => {
                let disk_authed = config_dir
                    .as_deref()
                    .is_some_and(has_claude_disk_credentials);
                if let Some(ref cfg_dir) = config_dir {
                    models = parse_claude_model_catalog_dir(
                        &cfg_dir.join("cache").join("model-catalog"),
                        None,
                        version.as_deref(),
                    );
                    if let Some(cfg_model) = read_claude_settings_model(cfg_dir) {
                        if !models.iter().any(|m| m == &cfg_model) {
                            models.push(cfg_model);
                        }
                    }
                }
                if models.is_empty() {
                    models = load_cached_provider_models("claude");
                }
                if disk_authed || !models.is_empty() {
                    authenticated = true;
                    status_detail = format!(
                        "Ready ({} cached models · auth check timed out)",
                        models.len()
                    );
                } else {
                    status_detail = "Auth check timed out; click Retry or verify in Terminal".to_string();
                }
            }
        }
    }

    ClaudeProbeResult {
        detection: ProviderDetection {
            id: "claude".to_string(),
            name: "Claude Code CLI".to_string(),
            short_name: "Claude".to_string(),
            kind: "cli".to_string(),
            installed,
            authenticated,
            enabled,
            binary_path,
            version,
            models,
            status_detail,
            supports_native_approval: true,
            login_command: Some("claude auth login".to_string()),
        },
        config_dir,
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
    let mut models = Vec::new();
    let mut status_detail = "Not installed on PATH".to_string();

    if let Some(cmd) = resolved {
        installed = true;
        binary_path = Some(cmd.display_path.clone());

        let ver_cmd = cmd.clone();
        let ver_thread = std::thread::spawn(move || {
            run_probe_resolved(&ver_cmd, &["--version"], None, 10, &[])
                .ok()
                .filter(|v| v.success)
                .map(|v| v.stdout.trim().to_string())
                .filter(|s| !s.is_empty())
        });

        let models_res = run_probe_with_retry(&cmd, &["models"], 28, &[], &[]);
        version = ver_thread.join().ok().flatten();

        match models_res {
            Ok(out) if out.success => {
                authenticated = true;
                models = parse_cli_model_list(&out.stdout);
                if !models.is_empty() {
                    save_cached_provider_models("antigravity", &models);
                } else {
                    let cached = load_cached_provider_models("antigravity");
                    if !cached.is_empty() {
                        models = cached;
                    }
                }
                status_detail = if models.is_empty() {
                    "Ready (ACP / stream-json)".to_string()
                } else {
                    format!("Ready ({} live models from agy)", models.len())
                };
            }
            Ok(out) => {
                let combined = format!("{} {}", out.stdout, out.stderr).to_ascii_lowercase();
                let is_auth_err = combined.contains("login")
                    || combined.contains("sign in")
                    || combined.contains("unauthenticated")
                    || combined.contains("unauthorized")
                    || combined.contains("auth");
                if is_auth_err {
                    status_detail = "Installed; sign in via Terminal (`agy acp --login`)".to_string();
                } else {
                    let cached = load_cached_provider_models("antigravity");
                    if !cached.is_empty() {
                        authenticated = true;
                        models = cached;
                        status_detail = format!(
                            "Ready ({} cached models · click Retry to sync)",
                            models.len()
                        );
                    } else {
                        let snippet = out.stderr.trim();
                        status_detail = if snippet.is_empty() {
                            "Installed; sign in via Terminal (`agy acp --login`)".to_string()
                        } else {
                            format!("CLI check failed: {}", snippet.lines().next().unwrap_or(snippet))
                        };
                    }
                }
            }
            Err(_) => {
                let cached = load_cached_provider_models("antigravity");
                if !cached.is_empty() {
                    authenticated = true;
                    models = cached;
                    status_detail = format!(
                        "Ready ({} cached models · live probe timed out)",
                        models.len()
                    );
                } else {
                    status_detail = "Probe timed out waiting for `agy models`; click Retry".to_string();
                }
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
        models,
        status_detail,
        supports_native_approval: true,
        login_command: Some("agy acp --login".to_string()),
    }
}

fn has_codex_disk_auth(codex_home: &Path) -> bool {
    let auth_path = codex_home.join("auth.json");
    let Ok(raw) = fs::read_to_string(auth_path) else {
        return false;
    };
    let trimmed = raw.trim();
    trimmed.len() > 20 && (trimmed.contains("token") || trimmed.contains("OPENAI_API_KEY"))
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
    let mut models = Vec::new();
    let mut status_detail = "Not installed on PATH".to_string();

    if let Some(cmd) = resolved {
        installed = true;
        binary_path = Some(cmd.display_path.clone());
        let removed: &[&str] = if strip_api_key {
            &["OPENAI_API_KEY"]
        } else {
            &[]
        };

        let ver_cmd = cmd.clone();
        let ver_removed: Vec<&'static str> = if strip_api_key {
            vec!["OPENAI_API_KEY"]
        } else {
            Vec::new()
        };
        let ver_thread = std::thread::spawn(move || {
            run_probe_resolved(&ver_cmd, &["--version"], None, 10, &ver_removed)
                .ok()
                .filter(|v| v.success)
                .map(|v| v.stdout.trim().to_string())
                .filter(|s| !s.is_empty())
        });

        let codex_home = std::env::var_os("CODEX_HOME")
            .map(PathBuf::from)
            .or_else(|| dirs::home_dir().map(|h| h.join(".codex")));

        let login_res = run_probe_with_retry(&cmd, &["login", "status"], 18, removed, &[]);
        version = ver_thread.join().ok().flatten();

        let (is_authed, timed_out) = match login_res {
            Ok(out) => {
                let not_logged = out.stdout.to_ascii_lowercase().contains("not logged in")
                    || out.stderr.to_ascii_lowercase().contains("not logged in");
                (out.success && !not_logged, false)
            }
            Err(_) => {
                let disk_ok = codex_home.as_deref().is_some_and(has_codex_disk_auth);
                (disk_ok, true)
            }
        };

        if is_authed {
            authenticated = true;
            if let Some(ref home_dir) = codex_home {
                if let Ok(raw) = fs::read_to_string(home_dir.join("models_cache.json")) {
                    models = parse_codex_models_cache_json(&raw);
                }
            }
            if models.is_empty() {
                models = probe_codex_app_server_models(&cmd, removed);
            }
            if let Some(ref home_dir) = codex_home {
                if let Some(cfg_model) = read_codex_config_model(home_dir) {
                    if !models.iter().any(|m| m == &cfg_model) {
                        models.insert(0, cfg_model);
                    }
                }
            }
            if !models.is_empty() {
                save_cached_provider_models("codex", &models);
            } else {
                models = load_cached_provider_models("codex");
            }
            status_detail = if models.is_empty() {
                "Ready (Codex login)".to_string()
            } else if timed_out {
                format!("Ready ({} cached models · auth check timed out)", models.len())
            } else {
                format!("Ready ({} live models from Codex CLI)", models.len())
            };
        } else if timed_out {
            let cached = load_cached_provider_models("codex");
            if !cached.is_empty() {
                authenticated = true;
                models = cached;
                status_detail = format!("Ready ({} cached models · click Retry to sync)", models.len());
            } else {
                status_detail = "Probe timed out waiting for `codex login status`; click Retry".to_string();
            }
        } else {
            status_detail = "Installed; sign in via Terminal (`codex login`)".to_string();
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
        models,
        status_detail,
        supports_native_approval: false,
        login_command: Some("codex login".to_string()),
    }
}

pub fn test_custom_cli_blocking(custom: &CustomCliConfig) -> CustomCliTestResult {
    let det = detect_custom_cli(custom);
    if !det.installed {
        return CustomCliTestResult {
            ok: false,
            binary_path: None,
            version: None,
            models: Vec::new(),
            message: det.status_detail,
        };
    }
    let msg = if let Some(ref v) = det.version {
        format!(
            "Found {} ({}) · {} model(s)",
            det.binary_path.as_deref().unwrap_or(&custom.binary),
            v.lines().next().unwrap_or(v),
            det.models.len()
        )
    } else {
        format!(
            "Found {} · {} model(s)",
            det.binary_path.as_deref().unwrap_or(&custom.binary),
            det.models.len()
        )
    };
    CustomCliTestResult {
        ok: true,
        binary_path: det.binary_path,
        version: det.version,
        models: det.models,
        message: msg,
    }
}

fn detect_custom_cli(custom: &CustomCliConfig) -> ProviderDetection {
    let resolved = resolve_executable(&custom.binary, Some(&custom.binary));
    let mut installed = false;
    let mut version = None;
    let mut binary_path = None;
    let mut models = Vec::new();
    let mut status_detail = format!("Binary '{}' not found on PATH", custom.binary);
    let timeout_secs = custom.timeout_secs.unwrap_or(14).clamp(4, 60);
    let env_pairs: Vec<(&str, &str)> = custom
        .env_vars
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_str()))
        .collect();

    if let Some(cmd) = resolved {
        installed = true;
        binary_path = Some(cmd.display_path.clone());
        let args: Vec<&str> = if custom.status_args.is_empty() {
            vec!["--version"]
        } else {
            custom.status_args.iter().map(String::as_str).collect()
        };
        if let Ok(out) = run_probe_resolved_with_env(&cmd, &args, None, timeout_secs, &[], &env_pairs) {
            if out.success {
                let first_line = out.stdout.trim().lines().next().unwrap_or("").trim();
                if !first_line.is_empty() {
                    version = Some(first_line.to_string());
                }
                status_detail = format!("Ready ({:?})", custom.protocol);
            } else {
                status_detail = "Binary found (status check returned non-zero)".to_string();
            }
        } else {
            status_detail = "Binary found".to_string();
        }

        let configured = dedup_preserve_order(custom.models.clone());
        let mut discovered = Vec::new();
        if !custom.models_args.is_empty() {
            let m_args: Vec<&str> = custom.models_args.iter().map(String::as_str).collect();
            if let Ok(out) =
                run_probe_resolved_with_env(&cmd, &m_args, None, timeout_secs, &[], &env_pairs)
            {
                if out.success {
                    discovered = parse_cli_model_list(&out.stdout);
                }
            }
        } else if configured.is_empty() || configured == ["default"] {
            for probe_args in [&["models", "-o", "json"][..], &["models"][..], &["--list-models"][..]] {
                if let Ok(out) = run_probe_resolved_with_env(
                    &cmd,
                    probe_args,
                    None,
                    timeout_secs.min(12),
                    &[],
                    &env_pairs,
                ) {
                    if out.success {
                        let parsed = parse_cli_model_list(&out.stdout);
                        if !parsed.is_empty() {
                            discovered = parsed;
                            break;
                        }
                    }
                }
            }
        }

        let mut merged = configured;
        for m in discovered {
            if !merged.iter().any(|e| e == &m) {
                merged.push(m);
            }
        }
        if merged.len() > 1 {
            merged.retain(|m| m != "default");
        }
        if merged.is_empty() {
            merged = load_cached_provider_models(&custom.id);
        }
        if merged.is_empty() {
            merged = vec!["default".to_string()];
        } else if merged != ["default"] {
            save_cached_provider_models(&custom.id, &merged);
        }
        models = merged;
    }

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

async fn detect_custom_api_provider(prov: CustomApiProviderConfig) -> ProviderDetection {
    let stored_key = SecretVault::get_api_key(&prov.id).ok().flatten();
    let has_key = stored_key.as_deref().is_some_and(|k| !k.trim().is_empty());
    let authenticated = has_key || !prov.requires_api_key;
    let protocol_label = match prov.protocol {
        DirectApiVendor::Anthropic => "anthropic",
        DirectApiVendor::Openai => "openai-compatible",
        DirectApiVendor::Gemini => "gemini",
    };

    let mut models: Vec<String> = dedup_preserve_order(
        prov.custom_models
            .iter()
            .cloned()
            .chain((!prov.default_model.trim().is_empty()).then(|| prov.default_model.clone()))
            .collect(),
    );

    let mut live_count = 0usize;
    let mut fetch_err: Option<String> = None;

    if authenticated {
        match fetch_api_provider_models(
            prov.protocol,
            stored_key.as_deref(),
            Some(prov.base_url.as_str()),
            &prov.custom_headers,
        )
        .await
        {
            Ok(live) => {
                live_count = live.len();
                for m in live {
                    if !models.iter().any(|e| e == &m) {
                        models.push(m);
                    }
                }
                if !models.is_empty() {
                    save_cached_provider_models(&prov.id, &models);
                }
            }
            Err(err) => {
                fetch_err = Some(err);
                if models.is_empty() {
                    models = load_cached_provider_models(&prov.id);
                }
            }
        }
    }

    let status_detail = if !authenticated {
        "Add API key in Settings > Providers".to_string()
    } else if live_count > 0 {
        format!("Connected ({protocol_label} · {} models)", models.len())
    } else if !models.is_empty() {
        if let Some(ref e) = fetch_err {
            format!("Ready ({} manual/cached models · {e})", models.len())
        } else {
            format!("Ready ({} configured models)", models.len())
        }
    } else if let Some(e) = fetch_err {
        format!("Connection check failed: {e}")
    } else {
        format!("Connected to {} (add a model ID if endpoint omits /models)", prov.base_url)
    };

    ProviderDetection {
        id: prov.id.clone(),
        name: prov.name.clone(),
        short_name: prov.name.clone(),
        kind: "custom_api".to_string(),
        installed: true,
        authenticated,
        enabled: prov.enabled,
        binary_path: Some(prov.base_url.clone()),
        version: Some(protocol_label.to_string()),
        models,
        status_detail,
        supports_native_approval: true,
        login_command: None,
    }
}

pub async fn test_api_provider_async(
    prov: CustomApiProviderConfig,
    api_key_override: Option<String>,
) -> ApiProviderTestResult {
    let started = Instant::now();
    let effective_key = api_key_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| SecretVault::get_api_key(&prov.id).ok().flatten());

    if prov.requires_api_key && effective_key.is_none() {
        return ApiProviderTestResult {
            ok: false,
            latency_ms: started.elapsed().as_millis() as u64,
            models: Vec::new(),
            message: "Paste an API key (or disable 'Requires API key' for keyless local gateways).".to_string(),
        };
    }

    let manual = dedup_preserve_order(
        prov.custom_models
            .iter()
            .cloned()
            .chain((!prov.default_model.trim().is_empty()).then(|| prov.default_model.clone()))
            .collect(),
    );

    match fetch_api_provider_models(
        prov.protocol,
        effective_key.as_deref(),
        Some(prov.base_url.as_str()),
        &prov.custom_headers,
    )
    .await
    {
        Ok(live) => {
            let mut merged = manual;
            for m in live {
                if !merged.iter().any(|e| e == &m) {
                    merged.push(m);
                }
            }
            let latency_ms = started.elapsed().as_millis() as u64;
            ApiProviderTestResult {
                ok: true,
                latency_ms,
                models: merged.clone(),
                message: if merged.is_empty() {
                    format!("Endpoint reachable in {latency_ms}ms (no models listed; add a manual model ID).")
                } else {
                    format!(
                        "Connected in {latency_ms}ms · discovered {} model(s).",
                        merged.len()
                    )
                },
            }
        }
        Err(err) => {
            let latency_ms = started.elapsed().as_millis() as u64;
            ApiProviderTestResult {
                ok: false,
                latency_ms,
                models: manual,
                message: err,
            }
        }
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

    let live_models = if let Some(ref api_key) = stored_key {
        fetch_api_provider_models(
            global.direct_api_vendor,
            Some(api_key.as_str()),
            global.direct_api_base_url.as_deref(),
            &HashMap::new(),
        )
        .await
        .unwrap_or_default()
    } else {
        Vec::new()
    };

    let mut models = if has_key {
        dedup_preserve_order(live_models)
    } else {
        Vec::new()
    };
    if !models.is_empty() {
        save_cached_provider_models("direct_api", &models);
    } else if has_key {
        models = load_cached_provider_models("direct_api");
    }

    let status_detail = if has_key {
        if !models.is_empty() {
            format!(
                "Key in Credential Manager ({vendor_name} · {} live API models)",
                models.len()
            )
        } else {
            format!("Key stored in Credential Manager ({vendor_name}; no models returned)")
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

pub fn should_keep_openai_compat_model(id: &str, is_official_openai: bool) -> bool {
    let lower = id.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return false;
    }
    if lower.contains("embedding")
        || lower.starts_with("whisper")
        || lower.starts_with("tts-")
        || lower.starts_with("dall-e")
        || lower.starts_with("omni-moderation")
        || lower.starts_with("text-moderation")
        || lower.starts_with("babbage-")
        || lower.starts_with("davinci-")
        || lower.contains("audio-transcribe")
        || lower.contains("realtime")
    {
        return false;
    }
    if is_official_openai {
        return lower.starts_with("gpt-")
            || lower.starts_with("o1")
            || lower.starts_with("o3")
            || lower.starts_with("o4")
            || lower.starts_with("chatgpt-")
            || lower.contains("codex");
    }
    true
}

/*
    Query any Anthropic, OpenAI-compatible (OpenRouter, Groq, DeepSeek, xAI,
    Mistral, Together, Fireworks, GitHub Models, Azure, LiteLLM, vLLM, etc.),
    or Gemini /models endpoint with custom headers and generous timeout.
*/
async fn fetch_api_provider_models(
    vendor: DirectApiVendor,
    api_key: Option<&str>,
    custom_base_url: Option<&str>,
    custom_headers: &HashMap<String, String>,
) -> Result<Vec<String>, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let trimmed_base = custom_base_url
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let is_official_openai = vendor == DirectApiVendor::Openai
        && trimmed_base.is_none_or(|u| u.to_ascii_lowercase().contains("api.openai.com"));

    let mut rb = match vendor {
        DirectApiVendor::Anthropic => {
            let base = trimmed_base
                .map(|u| u.trim_end_matches("/messages").trim_end_matches('/'))
                .unwrap_or("https://api.anthropic.com/v1");
            let url = if base.ends_with("/models") {
                base.to_string()
            } else {
                format!("{base}/models?limit=100")
            };
            let mut req = client
                .get(url)
                .header("anthropic-version", "2023-06-01");
            if let Some(key) = api_key {
                req = req.header("x-api-key", key);
            }
            req
        }
        DirectApiVendor::Openai => {
            let base = trimmed_base
                .map(|u| u.trim_end_matches("/chat/completions").trim_end_matches('/'))
                .unwrap_or("https://api.openai.com/v1");
            let url = if base.ends_with("/models") {
                base.to_string()
            } else {
                format!("{base}/models")
            };
            let mut req = client.get(url);
            if let Some(key) = api_key {
                req = req.bearer_auth(key);
            }
            req
        }
        DirectApiVendor::Gemini => {
            let base = trimmed_base
                .map(|u| u.trim_end_matches('/'))
                .unwrap_or("https://generativelanguage.googleapis.com/v1beta");
            let url = if let Some(key) = api_key {
                format!("{base}/models?pageSize=100&key={key}")
            } else {
                format!("{base}/models?pageSize=100")
            };
            client.get(url)
        }
    };

    for (k, v) in custom_headers {
        let name = k.trim();
        let val = v.trim();
        if !name.is_empty() && !val.is_empty() {
            rb = rb.header(name, val);
        }
    }

    let resp = rb
        .send()
        .await
        .map_err(|e| format!("Request failed: {e}"))?;

    if !resp.status().is_success() {
        let code = resp.status();
        let snippet = resp.text().await.unwrap_or_default();
        let brief = snippet.trim().chars().take(140).collect::<String>();
        return Err(if brief.is_empty() {
            format!("HTTP {code}")
        } else {
            format!("HTTP {code}: {brief}")
        });
    }

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid JSON response: {e}"))?;

    let mut ids = Vec::new();
    match vendor {
        DirectApiVendor::Anthropic | DirectApiVendor::Openai => {
            let array = body
                .get("data")
                .and_then(|v| v.as_array())
                .or_else(|| body.get("models").and_then(|v| v.as_array()))
                .or_else(|| body.as_array());
            if let Some(arr) = array {
                for item in arr {
                    if let Some(id) = item
                        .as_str()
                        .or_else(|| item.get("id").and_then(|v| v.as_str()))
                        .or_else(|| item.get("name").and_then(|v| v.as_str()))
                    {
                        let keep = match vendor {
                            DirectApiVendor::Openai => {
                                should_keep_openai_compat_model(id, is_official_openai)
                            }
                            _ => true,
                        };
                        if keep {
                            ids.push(id.trim().to_string());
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

    if is_official_openai || vendor == DirectApiVendor::Anthropic || vendor == DirectApiVendor::Gemini {
        ids.sort();
        ids.reverse();
    }
    Ok(dedup_preserve_order(ids))
}

pub async fn execute_backend_request(
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    approvals: ApprovalBroker,
    job: JobProcessHandle,
    cancel: CancellationToken,
) -> AxonResult<String> {
    if req.custom_api_provider.is_some() {
        return direct_api::run(req, events_tx, approvals, cancel).await;
    }
    match req.provider_id.as_str() {
        "claude" => claude::run(req, events_tx, approvals, job, cancel).await,
        "antigravity" | "gemini" => antigravity::run(req, events_tx, approvals, job, cancel).await,
        "codex" => codex::run(req, events_tx, job, cancel).await,
        "local_ai" => local_ai::run(req, events_tx, approvals, cancel).await,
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
    use tempfile::tempdir;

    #[test]
    fn parses_gemini_json_and_indented_list_models_without_metadata_noise() {
        let gemini_json = r#"[
            {"modelId": "auto", "id": "auto", "name": "Auto", "displayName": "Auto"},
            {"modelId": "gemini-2.5-pro", "id": "gemini-2.5-pro", "name": "gemini-2.5-pro"},
            {"modelId": "gemini-3.5-flash", "id": "gemini-3.5-flash", "name": "gemini-3.5-flash"}
        ]"#;
        assert_eq!(
            parse_cli_model_list(gemini_json),
            vec!["auto", "gemini-2.5-pro", "gemini-3.5-flash"]
        );

        let gemini_text = "\
Available Gemini Models:

auto (Auto)
  Description:   Let Gemini CLI decide the best model for the task
  Context limit: 1,048,576 input tokens / 65,536 output tokens

gemini-2.5-pro (gemini-2.5-pro)
  Context limit: 1,048,576 input tokens / 65,536 output tokens

gemini-3.5-flash (gemini-3.5-flash)
  Context limit: 1,048,576 input tokens / 65,536 output tokens
";
        assert_eq!(
            parse_cli_model_list(gemini_text),
            vec!["auto", "gemini-2.5-pro", "gemini-3.5-flash"]
        );
    }

    #[test]
    fn parses_agy_tab_separated_and_bulleted_cli_model_lists() {
        let agy_out = "gemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n";
        assert_eq!(
            parse_cli_model_list(agy_out),
            vec!["gemini-4-neon-high", "claude-opus-5-5-high"]
        );

        let bulleted = "Available models:\n- gemini-3-pro-preview (recommended)\n* claude-sonnet-5-5\n";
        assert_eq!(
            parse_cli_model_list(bulleted),
            vec!["gemini-3-pro-preview", "claude-sonnet-5-5"]
        );
    }

    #[test]
    fn parses_claude_model_catalog_dir_respecting_surface_badges_and_min_version() {
        let dir = tempdir().expect("tempdir");
        fs::write(
            dir.path().join("org-1-cc.badges.json"),
            r#"{"fetchedAt":9999,"catalog":{"surface":"cc","config":{"models":[{"id":"badge-only"}]}}}"#,
        )
        .expect("write badges");
        fs::write(
            dir.path().join("org-1-cc.json"),
            r#"{
                "fetchedAt": 5000,
                "catalog": {
                    "surface": "cc",
                    "config": {
                        "models": [
                            {"id": "claude-opus-5-5", "min_claude_code_version": "2.1.280"},
                            {"id": "claude-sonnet-5-5", "min_claude_code_version": ""},
                            {"id": "claude-future-9", "min_claude_code_version": "9.0.0"}
                        ]
                    }
                }
            }"#,
        )
        .expect("write cc catalog");

        let found = parse_claude_model_catalog_dir(
            dir.path(),
            Some("org-1"),
            Some("2.1.298 (Claude Code)"),
        );
        assert_eq!(found, vec!["claude-opus-5-5", "claude-sonnet-5-5"]);
    }

    #[test]
    fn parses_codex_models_cache_filtering_hidden_entries() {
        let raw = r#"{
            "models": [
                {"slug": "gpt-6.3-astra", "visibility": "list"},
                {"slug": "gpt-reserve", "visibility": "hide"},
                {"slug": "gpt-6.2-sol", "visibility": "list"},
                {"slug": "codex-auto-review", "visibility": "hide"},
                {"slug": "gpt-6-luna"}
            ]
        }"#;
        assert_eq!(
            parse_codex_models_cache_json(raw),
            vec!["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6-luna"]
        );
    }

    #[test]
    fn keeps_third_party_openai_compat_models_while_filtering_non_chat_noise() {
        assert!(should_keep_openai_compat_model("anthropic/claude-sonnet-4", false));
        assert!(should_keep_openai_compat_model("deepseek-reasoner", false));
        assert!(should_keep_openai_compat_model("llama-3.3-70b-versatile", false));
        assert!(!should_keep_openai_compat_model("text-embedding-3-large", false));
        assert!(!should_keep_openai_compat_model("whisper-1", false));
        assert!(should_keep_openai_compat_model("gpt-4o", true));
        assert!(!should_keep_openai_compat_model("anthropic/claude-sonnet-4", true));
    }
}
