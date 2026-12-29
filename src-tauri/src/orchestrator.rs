use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};
use chrono::Utc;
use futures_util::future::join_all;
use regex::Regex;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;
use crate::backends::{execute_backend_request, ApprovalBroker, BackendRequest};
use crate::compiler::EffectiveNodeContext;
use crate::engine::{
    diff_workspace_fingerprints, strip_leaked_internal_prompt, ExecutionEngine,
};
use crate::error::{AxonError, AxonResult};
use crate::memory::{
    build_personal_memory_prompt_block, build_project_memory_prompt_block, load_or_init_project_memory,
    load_personal_memory,
};
use crate::privacy::{ensure_provider_allowed_by_privacy, ScrubContext};
use crate::process::{configure_std_command, configure_tokio_command, JobProcessHandle};
use crate::security::check_command_denied;
use crate::storage::{load_global_config, load_project_config};
use crate::timeline::{
    estimate_turn_cost_usd, record_telemetry, send_webhook_notification, upsert_mission,
};
use crate::types::{
    AdversarialResult, AdversarialRound, AgentEvent, ApprovalMode, CompareArenaResult,
    CompareModelResult, CompareModelTarget, FlowNode, GlobalConfig, JuryModelAnswer, JuryResult,
    MissionRecord, NodeGuardrails, ProjectConfig, RoleSlotBinding, TelemetryRecord,
};
use crate::worktree::{create_worktree, get_worktree_diff};

/*
    Resolve the effective (provider_id, model) for a node, subagent, or turn by
    honoring Context Frame local-only constraints, model-agnostic Role Slots
    (`@slot:architect`, `@slot:coder`, `@slot:fast`, `@slot:reviewer`,
    `@slot:local`), explicit node/frame overrides, and auto-routing rules.
*/
pub fn resolve_effective_provider_and_model(
    global: &GlobalConfig,
    config: &ProjectConfig,
    node: Option<&FlowNode>,
    frame_ctx: Option<&EffectiveNodeContext>,
    role_hint: Option<&str>,
) -> (String, String) {
    let local_only = frame_ctx.is_some_and(|c| c.local_only) || global.privacy.air_gapped_mode;
    if local_only {
        if let Some(binding) = global.routing.role_slots.get("local") {
            if !binding.provider_id.trim().is_empty() {
                return (binding.provider_id.clone(), binding.model.clone());
            }
        }
        return ("local_ai".to_string(), global.local_ai_model.clone());
    }

    let raw_slot = node
        .and_then(|n| n.model_slot.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            frame_ctx
                .and_then(|c| c.model_slot.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty())
        });

    if let Some(slot_raw) = raw_slot {
        let slot_key = slot_raw
            .strip_prefix("@slot:")
            .unwrap_or(slot_raw)
            .trim()
            .to_ascii_lowercase();
        if let Some(binding) = global.routing.role_slots.get(&slot_key) {
            if !binding.provider_id.trim().is_empty() {
                return (binding.provider_id.clone(), binding.model.clone());
            }
        }
    }

    if let Some(hint) = role_hint {
        let lower_hint = hint.trim().to_ascii_lowercase();
        if matches!(lower_hint.as_str(), "explore" | "search")
            && global.routing.auto_route_explore_to_fast
        {
            if let Some(fast) = global.routing.role_slots.get("fast") {
                if !fast.provider_id.trim().is_empty() {
                    return (fast.provider_id.clone(), fast.model.clone());
                }
            }
        }
        if let Some(slot_binding) = global.routing.role_slots.get(&lower_hint) {
            if !slot_binding.provider_id.trim().is_empty() {
                return (slot_binding.provider_id.clone(), slot_binding.model.clone());
            }
        }
    }

    if config.per_node_routing {
        if let Some(n) = node {
            let p = n
                .provider
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    frame_ctx
                        .and_then(|c| c.provider.as_deref())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                });
            let m = n
                .model
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    frame_ctx
                        .and_then(|c| c.model.as_deref())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                });
            if let Some(provider_id) = p {
                return (
                    provider_id.to_string(),
                    m.unwrap_or(&config.default_model).to_string(),
                );
            }
            if let Some(model_name) = m {
                return (config.default_provider.clone(), model_name.to_string());
            }
        }
    }

    (config.default_provider.clone(), config.default_model.clone())
}

/*
    Select the next eligible failover (provider_id, model) from the configured
    failover chain when a provider hits quota or rate limits.
*/
pub fn pick_quota_failover_target(
    global: &GlobalConfig,
    current_provider: &str,
    current_model: &str,
    attempted: &HashSet<String>,
) -> Option<RoleSlotBinding> {
    if !global.routing.auto_failover_on_quota {
        return None;
    }
    for candidate in &global.routing.failover_chain {
        let pid = candidate.provider_id.trim();
        if pid.is_empty() {
            continue;
        }
        let key = format!("{pid}::{}", candidate.model.trim());
        let current_key = format!("{}::{}", current_provider.trim(), current_model.trim());
        if key == current_key || attempted.contains(&key) {
            continue;
        }
        if ensure_provider_allowed_by_privacy(global, pid).is_err() {
            continue;
        }
        return Some(candidate.clone());
    }
    None
}

/*
    Execute a zero-LLM deterministic gate node shell command and optionally
    match stdout/stderr against an expected regular expression.
*/
pub async fn execute_deterministic_gate(
    root: &Path,
    command_str: &str,
    expect_regex: Option<&str>,
    deny_rules: &[String],
    timeout_secs: u64,
) -> AxonResult<(bool, Option<i32>, String)> {
    let trimmed = command_str.trim();
    if trimmed.is_empty() {
        return Err(AxonError::InvalidInput(
            "Deterministic gate node has no command configured.".to_string(),
        ));
    }
    if let Some(rule) = check_command_denied(trimmed, deny_rules) {
        return Ok((
            false,
            None,
            format!("Gate command blocked by workspace deny rule: {rule}"),
        ));
    }

    let mut cmd = if cfg!(windows) {
        let mut c = tokio::process::Command::new("powershell.exe");
        c.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", trimmed]);
        c
    } else {
        let mut c = tokio::process::Command::new("sh");
        c.args(["-lc", trimmed]);
        c
    };
    cmd.current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_tokio_command(&mut cmd);

    let timed = tokio::time::timeout(Duration::from_secs(timeout_secs.clamp(5, 300)), cmd.output())
        .await;

    match timed {
        Ok(Ok(out)) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let stderr = String::from_utf8_lossy(&out.stderr);
            let combined = match (stdout.trim().is_empty(), stderr.trim().is_empty()) {
                (false, false) => format!("{stdout}\n{stderr}"),
                (false, true) => stdout.into_owned(),
                (true, false) => stderr.into_owned(),
                (true, true) => "(no output)".to_string(),
            };
            let exit_code = out.status.code();
            let mut passed = out.status.success();
            if passed {
                if let Some(pattern) = expect_regex.map(str::trim).filter(|s| !s.is_empty()) {
                    match Regex::new(pattern) {
                        Ok(re) => {
                            if !re.is_match(&combined) {
                                passed = false;
                            }
                        }
                        Err(e) => {
                            return Ok((
                                false,
                                exit_code,
                                format!("Invalid gate regex `{pattern}`: {e}\n\n{combined}"),
                            ));
                        }
                    }
                }
            }
            Ok((passed, exit_code, combined))
        }
        Ok(Err(e)) => Err(AxonError::ProcessFailed(format!(
            "Failed to run deterministic gate `{trimmed}`: {e}"
        ))),
        Err(_) => Ok((
            false,
            None,
            format!("Gate command timed out after {timeout_secs}s"),
        )),
    }
}

fn path_matches_allowed_rule(rel_path: &str, rule: &str) -> bool {
    let norm_path = rel_path.replace('\\', "/").trim_start_matches("./").to_string();
    let norm_rule = rule.replace('\\', "/").trim().trim_start_matches("./").to_string();
    if norm_rule.is_empty() || norm_rule == "*" || norm_rule == "**" {
        return true;
    }
    if let Some(prefix) = norm_rule.strip_suffix("/**") {
        let p = prefix.trim_end_matches('/');
        return norm_path == p || norm_path.starts_with(&format!("{p}/"));
    }
    if let Some(prefix) = norm_rule.strip_suffix("/*") {
        let p = prefix.trim_end_matches('/');
        if let Some(rest) = norm_path.strip_prefix(&format!("{p}/")) {
            return !rest.contains('/');
        }
        return false;
    }
    if let Some(prefix) = norm_rule.strip_suffix('*') {
        return norm_path.starts_with(prefix);
    }
    norm_path == norm_rule || norm_path.starts_with(&format!("{}/", norm_rule.trim_end_matches('/')))
}

fn count_changed_lines_for_files(root: &Path, touched_files: &[String]) -> usize {
    if touched_files.is_empty() {
        return 0;
    }
    let mut cmd = std::process::Command::new("git");
    cmd.args(["diff", "--numstat", "--"])
        .args(touched_files)
        .current_dir(root)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    configure_std_command(&mut cmd);
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            let mut total = 0usize;
            for line in text.lines() {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 2 {
                    let add = parts[0].parse::<usize>().unwrap_or(0);
                    let del = parts[1].parse::<usize>().unwrap_or(0);
                    total = total.saturating_add(add).saturating_add(del);
                }
            }
            if total > 0 {
                return total;
            }
        }
    }
    let mut fallback = 0usize;
    for rel in touched_files {
        if let Ok(content) = std::fs::read_to_string(root.join(rel)) {
            fallback = fallback.saturating_add(content.lines().count());
        }
    }
    fallback
}

/*
    Programmatically verify post-node mutations against declared guardrails:
    allowed file paths, max changed lines, and forbidden new dependencies.
*/
pub fn evaluate_node_guardrails(
    root: &Path,
    before_fp: &BTreeMap<String, (u64, u128)>,
    after_fp: &BTreeMap<String, (u64, u128)>,
    guardrails: &NodeGuardrails,
) -> Vec<String> {
    let touched = diff_workspace_fingerprints(before_fp, after_fp);
    let mut violations = Vec::new();
    if touched.is_empty() {
        return violations;
    }

    if !guardrails.allowed_paths.is_empty() {
        for rel in &touched {
            let allowed = guardrails
                .allowed_paths
                .iter()
                .any(|rule| path_matches_allowed_rule(rel, rule));
            if !allowed {
                violations.push(format!(
                    "Disallowed edit outside allowedPaths: `{rel}`"
                ));
            }
        }
    }

    if let Some(max_lines) = guardrails.max_changed_lines {
        if max_lines > 0 {
            let changed_lines = count_changed_lines_for_files(root, &touched);
            if changed_lines > max_lines as usize {
                violations.push(format!(
                    "Changed line budget exceeded: {changed_lines} lines changed (max {max_lines})"
                ));
            }
        }
    }

    if guardrails.forbid_new_dependencies {
        let dep_manifests = [
            "package.json",
            "cargo.toml",
            "pyproject.toml",
            "requirements.txt",
            "go.mod",
        ];
        for rel in &touched {
            let fname = Path::new(rel)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if dep_manifests.contains(&fname.as_str()) {
                violations.push(format!(
                    "Dependency manifest modified while forbidNewDependencies is enabled: `{rel}`"
                ));
            }
        }
    }

    violations
}

/*
    Build a structured cross-CLI handoff JSON packet passed downstream between
    heterogeneous models and saved inside the cryptographic RunManifest.
*/
pub fn build_structured_handoff_json(
    node: &FlowNode,
    provider: &str,
    model: &str,
    touched_files: &[String],
    output: &str,
    verify_passed: Option<bool>,
    violations: &[String],
) -> serde_json::Value {
    let summary_line = output
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("```"))
        .unwrap_or("Stage completed")
        .chars()
        .take(280)
        .collect::<String>();
    serde_json::json!({
        "nodeId": node.id,
        "title": node.title,
        "tag": node.tag,
        "executionKind": node.execution_kind,
        "provider": provider,
        "model": model,
        "summary": summary_line,
        "touchedFiles": touched_files,
        "verifyPassed": verify_passed,
        "guardrailViolations": violations,
        "timestamp": Utc::now().to_rfc3339(),
    })
}

/*
    Fast local FIM ghost autocomplete calling Ollama or an OpenAI-compatible
    local server (LM Studio / llama.cpp) with tight token and timeout limits so
    editor typing stays crisp and zero-cost.
*/
pub async fn local_fim_autocomplete(
    global: &GlobalConfig,
    prefix: &str,
    suffix: &str,
    language: &str,
) -> AxonResult<String> {
    if !global.local_autocomplete_enabled {
        return Ok(String::new());
    }
    let model = if !global.local_autocomplete_model.trim().is_empty() {
        global.local_autocomplete_model.trim().to_string()
    } else if !global.local_ai_model.trim().is_empty() {
        global.local_ai_model.trim().to_string()
    } else {
        return Ok(String::new());
    };

    let base_url = global
        .local_ai_base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_end_matches('/').to_string())
        .unwrap_or_else(|| {
            if global.local_ai_backend == "lmstudio" {
                "http://127.0.0.1:1234".to_string()
            } else {
                "http://127.0.0.1:11434".to_string()
            }
        });

    let tail_prefix: String = prefix
        .chars()
        .rev()
        .take(1400)
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    let head_suffix: String = suffix.chars().take(400).collect();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .build()
        .map_err(|e| AxonError::ProcessFailed(format!("HTTP client error: {e}")))?;

    if base_url.contains("11434") || global.local_ai_backend == "ollama" {
        let url = format!("{base_url}/api/generate");
        let body = serde_json::json!({
            "model": model,
            "prompt": tail_prefix,
            "suffix": head_suffix,
            "stream": false,
            "options": {
                "num_predict": 48,
                "temperature": 0.1,
                "stop": ["\n\n", "```"]
            }
        });
        if let Ok(resp) = client.post(&url).json(&body).send().await {
            if resp.status().is_success() {
                if let Ok(val) = resp.json::<serde_json::Value>().await {
                    if let Some(text) = val.get("response").and_then(|v| v.as_str()) {
                        return Ok(clean_fim_suggestion(text));
                    }
                }
            }
        }
    }

    let chat_url = if base_url.ends_with("/v1") {
        format!("{base_url}/chat/completions")
    } else {
        format!("{base_url}/v1/chat/completions")
    };
    let body = serde_json::json!({
        "model": model,
        "temperature": 0.1,
        "max_tokens": 48,
        "messages": [
            {
                "role": "system",
                "content": format!("You are a concise inline {language} code completion engine. Return ONLY the missing code to insert at <CURSOR>, with no markdown fences and no explanation.")
            },
            {
                "role": "user",
                "content": format!("{tail_prefix}<CURSOR>{head_suffix}")
            }
        ]
    });
    if let Ok(resp) = client.post(&chat_url).json(&body).send().await {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<serde_json::Value>().await {
                if let Some(text) = val
                    .pointer("/choices/0/message/content")
                    .and_then(|v| v.as_str())
                {
                    return Ok(clean_fim_suggestion(text));
                }
            }
        }
    }
    Ok(String::new())
}

fn clean_fim_suggestion(raw: &str) -> String {
    let trimmed = raw
        .trim_start_matches("```")
        .trim_end_matches("```")
        .replace("\r\n", "\n");
    let first_chunk = trimmed.split("\n\n").next().unwrap_or(&trimmed);
    first_chunk.chars().take(240).collect()
}

pub(crate) fn build_orchestrator_backend_request(
    workspace_root: PathBuf,
    provider_id: &str,
    model: &str,
    prompt: String,
    plan_only: bool,
    config: &ProjectConfig,
    global: &GlobalConfig,
) -> BackendRequest {
    let custom_cli = global
        .custom_clis
        .iter()
        .find(|c| c.id == provider_id)
        .cloned();
    let custom_api_provider = global
        .custom_api_providers
        .iter()
        .find(|p| p.id == provider_id)
        .cloned();
    BackendRequest {
        workspace_root,
        provider_id: provider_id.to_string(),
        model: model.to_string(),
        system_prompt: None,
        prompt,
        attachments: Vec::new(),
        effort: config.effort,
        approval_mode: if plan_only {
            ApprovalMode::Plan
        } else {
            ApprovalMode::AcceptEdits
        },
        session_id: None,
        plan_only,
        strip_api_keys: config.strip_api_keys,
        antigravity_transport: config.antigravity_transport.clone(),
        custom_binary_override: global.custom_binary_paths.get(provider_id).cloned(),
        custom_cli,
        custom_api_provider,
        direct_api_vendor: global.direct_api_vendor,
        direct_api_base_url: global.direct_api_base_url.clone(),
        local_ai_backend: global.local_ai_backend.clone(),
        local_ai_base_url: global.local_ai_base_url.clone(),
        mcp_servers: Vec::new(),
    }
}

async fn run_single_isolated_prompt(
    workspace_root: PathBuf,
    provider_id: String,
    model: String,
    prompt: String,
    plan_only: bool,
    config: &ProjectConfig,
    global: &GlobalConfig,
) -> (Result<String, String>, u64) {
    if let Err(err) = ensure_provider_allowed_by_privacy(global, &provider_id) {
        return (Err(err.to_string()), 0);
    }

    let mut scrubber = ScrubContext::default();
    let outbound_prompt = scrubber.scrub(&prompt, &global.privacy);
    let req = build_orchestrator_backend_request(
        workspace_root,
        &provider_id,
        &model,
        outbound_prompt,
        plan_only,
        config,
        global,
    );

    let started = Instant::now();
    let (tx, mut rx) = mpsc::unbounded_channel::<AgentEvent>();
    let drain = tokio::spawn(async move {
        let mut partial = String::new();
        while let Some(ev) = rx.recv().await {
            if let AgentEvent::TextDelta { text, .. } = ev {
                partial.push_str(&text);
            }
        }
        partial
    });

    let res = execute_backend_request(
        req,
        tx,
        ApprovalBroker::default(),
        JobProcessHandle::new_kill_on_close(),
        CancellationToken::new(),
    )
    .await;
    let partial = drain.await.unwrap_or_default();
    let duration_ms = started.elapsed().as_millis() as u64;

    match res {
        Ok(text) => {
            let effective = if text.trim().is_empty() { partial } else { text };
            let restored = scrubber.restore(&strip_leaked_internal_prompt(&effective));
            (Ok(restored), duration_ms)
        }
        Err(err) => (Err(err.to_string()), duration_ms),
    }
}

/*
    Multi-Model Compare Arena: spin up an isolated Git worktree per selected
    model target, run the same prompt in parallel, execute an optional
    verification command on each branch, and return side-by-side diffs, pass
    rates, timings, and estimated costs so the user can merge the winner.
*/
pub async fn run_compare_arena(
    _engine: &ExecutionEngine,
    app: Option<AppHandle>,
    root: PathBuf,
    prompt: String,
    targets: Vec<CompareModelTarget>,
    verify_command: Option<String>,
) -> AxonResult<CompareArenaResult> {
    if prompt.trim().is_empty() {
        return Err(AxonError::InvalidInput("Compare prompt cannot be empty.".to_string()));
    }
    if targets.is_empty() {
        return Err(AxonError::InvalidInput(
            "Select at least one model target for Compare Arena.".to_string(),
        ));
    }
    let global = load_global_config()?;
    let config = load_project_config(&root).unwrap_or_default();
    let mem_block = load_or_init_project_memory(&root)
        .map(|m| build_project_memory_prompt_block(&m))
        .unwrap_or_default();
    let personal_block = load_personal_memory()
        .map(|m| build_personal_memory_prompt_block(&m))
        .unwrap_or_default();

    let arena_id = format!("arena-{}", &Uuid::new_v4().simple().to_string()[..8]);
    let workspace_name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace")
        .to_string();

    let capped: Vec<CompareModelTarget> = targets.into_iter().take(4).collect();
    let futs = capped.into_iter().enumerate().map(|(idx, target)| {
        let root_ref = root.clone();
        let prompt_ref = prompt.clone();
        let verify_ref = verify_command.clone();
        let config_ref = config.clone();
        let global_ref = global.clone();
        let mem_ref = mem_block.clone();
        let personal_ref = personal_block.clone();
        let ws_name = workspace_name.clone();
        let app_ref = app.clone();

        async move {
            let label = target.label.clone().unwrap_or_else(|| {
                if target.model.trim().is_empty() {
                    target.provider.clone()
                } else {
                    format!("{} / {}", target.provider, target.model)
                }
            });
            let wt_opt = create_worktree(&root_ref, &format!("arena-{}-{}", idx + 1, target.provider)).ok();
            let run_root = wt_opt
                .as_ref()
                .map(|w| PathBuf::from(&w.path))
                .unwrap_or_else(|| root_ref.clone());
            let plan_only = wt_opt.is_none();

            if let Some(ref handle) = app_ref {
                let _ = handle.emit(
                    "arena://progress",
                    serde_json::json!({ "label": label, "status": "running" }),
                );
            }

            let full_prompt = format!(
                "{personal_ref}{mem_ref}Implement the following task cleanly and concisely in this workspace:\n\n{prompt_ref}"
            );
            let (exec_res, duration_ms) = run_single_isolated_prompt(
                run_root.clone(),
                target.provider.clone(),
                target.model.clone(),
                full_prompt.clone(),
                plan_only,
                &config_ref,
                &global_ref,
            )
            .await;

            let (status, output) = match exec_res {
                Ok(text) => ("completed".to_string(), text),
                Err(err) => ("failed".to_string(), err),
            };

            let (diff, touched_files) = if let Some(ref wt) = wt_opt {
                get_worktree_diff(&root_ref, &wt.id).unwrap_or_default()
            } else {
                (String::new(), Vec::new())
            };

            let (verify_passed, verify_output) = if status == "completed" {
                if let Some(cmd) = verify_ref.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                    match execute_deterministic_gate(&run_root, cmd, None, &config_ref.deny_rules, 120).await {
                        Ok((ok, _, out)) => (Some(ok), Some(out.chars().take(2000).collect())),
                        Err(e) => (Some(false), Some(e.to_string())),
                    }
                } else {
                    (None, None)
                }
            } else {
                (None, None)
            };

            let in_tokens = (full_prompt.len() / 4) as u64;
            let out_tokens = (output.len() / 4) as u64;
            let cost = estimate_turn_cost_usd(&target.provider, &target.model, in_tokens, out_tokens);
            record_telemetry(TelemetryRecord {
                timestamp: Utc::now().to_rfc3339(),
                workspace: ws_name,
                provider: target.provider.clone(),
                model: target.model.clone(),
                kind: "compare_arena".to_string(),
                input_tokens: in_tokens,
                output_tokens: out_tokens,
                duration_ms,
                estimated_cost_usd: cost,
                success: status == "completed" && verify_passed != Some(false),
            });

            if let Some(ref handle) = app_ref {
                let _ = handle.emit(
                    "arena://progress",
                    serde_json::json!({ "label": label, "status": status }),
                );
            }

            CompareModelResult {
                provider: target.provider,
                model: target.model,
                label,
                worktree_id: wt_opt.map(|w| w.id),
                status,
                output,
                diff,
                touched_files,
                verify_passed,
                verify_output,
                duration_ms,
                estimated_tokens: (in_tokens + out_tokens) as usize,
                estimated_cost_usd: cost,
            }
        }
    });

    let results = join_all(futs).await;
    Ok(CompareArenaResult {
        id: arena_id,
        prompt,
        verify_command,
        results,
    })
}

/*
    Consensus Jury Mode: query 2-4 heterogeneous models in parallel read-only
    Plan mode on an architectural or security question and synthesize a concise
    Agreements / Disagreements / Recommendation brief.
*/
pub async fn run_consensus_jury(
    _engine: &ExecutionEngine,
    _app: Option<AppHandle>,
    root: PathBuf,
    prompt: String,
    targets: Vec<CompareModelTarget>,
) -> AxonResult<JuryResult> {
    if prompt.trim().is_empty() {
        return Err(AxonError::InvalidInput("Jury question cannot be empty.".to_string()));
    }
    if targets.is_empty() {
        return Err(AxonError::InvalidInput(
            "Select at least one model for Consensus Jury.".to_string(),
        ));
    }
    let global = load_global_config()?;
    let config = load_project_config(&root).unwrap_or_default();
    let mem_block = load_or_init_project_memory(&root)
        .map(|m| build_project_memory_prompt_block(&m))
        .unwrap_or_default();
    let workspace_name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace")
        .to_string();

    let jury_prompt = format!(
        "{mem_block}You are serving on a read-only technical Consensus Jury for this repository. Do NOT edit files.\n\
         Answer concisely with:\n\
         1. Recommended approach\n\
         2. Key trade-offs or risks\n\
         3. Concrete next steps\n\nQuestion:\n{prompt}"
    );

    let capped: Vec<CompareModelTarget> = targets.into_iter().take(4).collect();
    let futs = capped.into_iter().map(|target| {
        let root_ref = root.clone();
        let prompt_ref = jury_prompt.clone();
        let config_ref = config.clone();
        let global_ref = global.clone();
        let ws_name = workspace_name.clone();

        async move {
            let (res, duration_ms) = run_single_isolated_prompt(
                root_ref,
                target.provider.clone(),
                target.model.clone(),
                prompt_ref.clone(),
                true,
                &config_ref,
                &global_ref,
            )
            .await;

            let (status, response) = match res {
                Ok(text) => ("ok".to_string(), text),
                Err(err) => ("failed".to_string(), err),
            };
            let in_tok = (prompt_ref.len() / 4) as u64;
            let out_tok = (response.len() / 4) as u64;
            record_telemetry(TelemetryRecord {
                timestamp: Utc::now().to_rfc3339(),
                workspace: ws_name,
                provider: target.provider.clone(),
                model: target.model.clone(),
                kind: "consensus_jury".to_string(),
                input_tokens: in_tok,
                output_tokens: out_tok,
                duration_ms,
                estimated_cost_usd: estimate_turn_cost_usd(
                    &target.provider,
                    &target.model,
                    in_tok,
                    out_tok,
                ),
                success: status == "ok",
            });

            JuryModelAnswer {
                provider: target.provider,
                model: target.model,
                response,
                duration_ms,
                status,
            }
        }
    });

    let answers = join_all(futs).await;
    let ok_answers: Vec<&JuryModelAnswer> = answers.iter().filter(|a| a.status == "ok").collect();
    let synthesis = if ok_answers.len() >= 2 {
        let judge = ok_answers[0];
        let mut judge_prompt = format!(
            "Synthesize the following {} independent model answers into a sharp Consensus Jury report with three headings:\n\
             ## Agreements\n## Disagreements & Risks\n## Recommended Action\n\nOriginal Question:\n{prompt}\n\n",
            ok_answers.len()
        );
        for ans in &ok_answers {
            judge_prompt.push_str(&format!(
                "### {} / {}\n{}\n\n",
                ans.provider,
                ans.model,
                ans.response.chars().take(2200).collect::<String>()
            ));
        }
        match run_single_isolated_prompt(
            root,
            judge.provider.clone(),
            judge.model.clone(),
            judge_prompt,
            true,
            &config,
            &global,
        )
        .await
        .0
        {
            Ok(s) if !s.trim().is_empty() => s,
            _ => build_fallback_jury_synthesis(&ok_answers),
        }
    } else {
        build_fallback_jury_synthesis(&ok_answers)
    };

    Ok(JuryResult {
        prompt,
        answers,
        synthesis,
    })
}

fn build_fallback_jury_synthesis(answers: &[&JuryModelAnswer]) -> String {
    if answers.is_empty() {
        return "No models returned a successful jury response.".to_string();
    }
    let mut out = String::from("## Jury Summary\n\n");
    for ans in answers {
        let first = ans
            .response
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .unwrap_or("Response received");
        out.push_str(&format!("- **{} / {}**: {first}\n", ans.provider, ans.model));
    }
    out
}

/*
    Adversarial Builder vs. Breaker Mode: one model implements changes while a
    second independent model critiques the resulting diff for bugs, edge cases,
    and security issues until the Breaker reports clean or max_rounds finishes.
*/
#[allow(clippy::too_many_arguments)]
pub async fn run_adversarial_loop(
    _engine: &ExecutionEngine,
    app: Option<AppHandle>,
    root: PathBuf,
    task: String,
    builder: CompareModelTarget,
    breaker: CompareModelTarget,
    verify_command: Option<String>,
    max_rounds: u8,
) -> AxonResult<AdversarialResult> {
    if task.trim().is_empty() {
        return Err(AxonError::InvalidInput("Adversarial task cannot be empty.".to_string()));
    }
    let global = load_global_config()?;
    let config = load_project_config(&root).unwrap_or_default();
    let mem_block = load_or_init_project_memory(&root)
        .map(|m| build_project_memory_prompt_block(&m))
        .unwrap_or_default();
    let rounds_cap = max_rounds.clamp(1, 4);
    let builder_label = format!("{} / {}", builder.provider, builder.model);
    let breaker_label = format!("{} / {}", breaker.provider, breaker.model);

    let mut rounds = Vec::new();
    let mut prior_critique: Option<String> = None;
    let mut final_status = "completed".to_string();

    for round in 1..=rounds_cap {
        if let Some(ref handle) = app {
            let _ = handle.emit(
                "adversarial://round",
                serde_json::json!({ "round": round, "phase": "builder" }),
            );
        }

        let builder_prompt = match prior_critique {
            None => format!(
                "{mem_block}You are the BUILDER in an adversarial implementation loop (Round {round}/{rounds_cap}).\n\
                 Implement the requested task cleanly, thoroughly, and defensively:\n\n{task}"
            ),
            Some(ref critique) => format!(
                "{mem_block}You are the BUILDER in Round {round}/{rounds_cap}.\n\
                 An independent code reviewer (Breaker) found these issues in your implementation:\n\n{critique}\n\n\
                 Fix every valid defect cleanly without introducing regressions.\nOriginal Task:\n{task}"
            ),
        };

        let (b_res, _) = run_single_isolated_prompt(
            root.clone(),
            builder.provider.clone(),
            builder.model.clone(),
            builder_prompt,
            false,
            &config,
            &global,
        )
        .await;
        let builder_summary = match b_res {
            Ok(txt) => txt,
            Err(err) => {
                final_status = "failed".to_string();
                rounds.push(AdversarialRound {
                    round,
                    builder_summary: format!("Builder failed: {err}"),
                    breaker_findings: String::new(),
                    issues_found: true,
                    verify_passed: Some(false),
                });
                break;
            }
        };

        let verify_passed = if let Some(cmd) = verify_command
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            match execute_deterministic_gate(&root, cmd, None, &config.deny_rules, 120).await {
                Ok((ok, _, _)) => Some(ok),
                Err(_) => Some(false),
            }
        } else {
            None
        };

        if let Some(ref handle) = app {
            let _ = handle.emit(
                "adversarial://round",
                serde_json::json!({ "round": round, "phase": "breaker" }),
            );
        }

        let diff_excerpt = capture_git_diff_excerpt(&root);
        let breaker_prompt = format!(
            "You are the BREAKER (adversarial code & security reviewer, read-only, do NOT edit files) for Round {round}/{rounds_cap}.\n\
             Task:\n{task}\n\n\
             Builder Summary:\n{}\n\n\
             Current Workspace Diff:\n```diff\n{diff_excerpt}\n```\n\n\
             Hunt aggressively for logic bugs, edge cases, race conditions, missing error handling, and security vulnerabilities.\n\
             If no concrete defects remain, begin your response with `CLEAN:` followed by a brief verification note.\n\
             Otherwise begin with `ISSUES:` followed by a concise bulleted list of concrete defects.",
            builder_summary.chars().take(2000).collect::<String>()
        );
        let (k_res, _) = run_single_isolated_prompt(
            root.clone(),
            breaker.provider.clone(),
            breaker.model.clone(),
            breaker_prompt,
            true,
            &config,
            &global,
        )
        .await;
        let breaker_findings = match k_res {
            Ok(txt) => txt,
            Err(err) => format!("Breaker error: {err}"),
        };

        let clean_verdict = breaker_findings
            .trim_start()
            .to_ascii_uppercase()
            .starts_with("CLEAN:");
        let issues_found = !clean_verdict || verify_passed == Some(false);

        rounds.push(AdversarialRound {
            round,
            builder_summary: builder_summary.chars().take(2500).collect(),
            breaker_findings: breaker_findings.chars().take(2500).collect(),
            issues_found,
            verify_passed,
        });

        if !issues_found {
            final_status = "clean".to_string();
            break;
        }
        prior_critique = Some(breaker_findings);
    }

    Ok(AdversarialResult {
        builder_label,
        breaker_label,
        status: final_status,
        rounds,
    })
}

fn capture_git_diff_excerpt(root: &Path) -> String {
    let mut cmd = std::process::Command::new("git");
    cmd.args(["diff", "--no-color"])
        .current_dir(root)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    configure_std_command(&mut cmd);
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            let txt = String::from_utf8_lossy(&out.stdout);
            if !txt.trim().is_empty() {
                return txt.chars().take(8000).collect();
            }
        }
    }
    "(no unstaged git diff available)".to_string()
}

/*
    Execute a background Autonomous Mission inside an optional isolated Git
    worktree with time budget enforcement, optional verification command,
    persistent status tracking, and webhook notification upon completion.
*/
pub async fn run_autonomous_mission(
    _engine: &ExecutionEngine,
    app: Option<AppHandle>,
    root: PathBuf,
    mut mission: MissionRecord,
) -> AxonResult<MissionRecord> {
    let global = load_global_config()?;
    let config = load_project_config(&root).unwrap_or_default();
    ensure_provider_allowed_by_privacy(&global, &mission.provider)?;

    if mission.use_worktree && mission.worktree_id.is_none() {
        if let Ok(wt) = create_worktree(&root, &mission.title) {
            mission.worktree_id = Some(wt.id);
        }
    }

    let exec_root = if let Some(ref wt_id) = mission.worktree_id {
        let candidate = root.join(".axonweft").join("worktrees").join(wt_id);
        if candidate.is_dir() {
            candidate
        } else {
            root.clone()
        }
    } else {
        root.clone()
    };

    mission.status = "running".to_string();
    mission.summary = format!("Running mission on {}...", mission.provider);
    mission = upsert_mission(&root, mission)?;
    if let Some(ref handle) = app {
        let _ = handle.emit("workspace://mission-updated", &mission);
    }

    let mem_block = load_or_init_project_memory(&root)
        .map(|m| build_project_memory_prompt_block(&m))
        .unwrap_or_default();
    let personal_block = load_personal_memory()
        .map(|m| build_personal_memory_prompt_block(&m))
        .unwrap_or_default();
    let mission_prompt = format!(
        "{personal_block}{mem_block}AUTONOMOUS MISSION: {}\nMax turn budget: {} turns.\n\
         Complete the goal carefully, verify your work, and provide a concise summary of all changes.\n\n{}",
        mission.title, mission.max_turns, mission.prompt
    );

    let timeout_secs = u64::from(mission.max_minutes.clamp(1, 180)) * 60;
    let run_fut = run_single_isolated_prompt(
        exec_root.clone(),
        mission.provider.clone(),
        mission.model.clone(),
        mission_prompt.clone(),
        false,
        &config,
        &global,
    );

    let outcome = tokio::time::timeout(Duration::from_secs(timeout_secs), run_fut).await;
    match outcome {
        Ok((Ok(text), duration_ms)) => {
            let mut verify_note = String::new();
            let mut verified_ok = true;
            if let Some(cmd) = mission
                .verify_command
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                match execute_deterministic_gate(&exec_root, cmd, None, &config.deny_rules, 180).await {
                    Ok((ok, code, _)) => {
                        verified_ok = ok;
                        verify_note = format!(
                            " | Verify `{cmd}`: {}",
                            if ok {
                                "PASS".to_string()
                            } else {
                                format!("FAIL (exit {})", code.unwrap_or(-1))
                            }
                        );
                    }
                    Err(e) => {
                        verified_ok = false;
                        verify_note = format!(" | Verify error: {e}");
                    }
                }
            }
            mission.status = if verified_ok {
                "completed".to_string()
            } else {
                "needs_review".to_string()
            };
            let first = text
                .lines()
                .map(str::trim)
                .find(|l| !l.is_empty())
                .unwrap_or("Mission completed.")
                .chars()
                .take(400)
                .collect::<String>();
            mission.summary = format!("{first}{verify_note}");
            let in_tok = (mission_prompt.len() / 4) as u64;
            let out_tok = (text.len() / 4) as u64;
            record_telemetry(TelemetryRecord {
                timestamp: Utc::now().to_rfc3339(),
                workspace: root
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("workspace")
                    .to_string(),
                provider: mission.provider.clone(),
                model: mission.model.clone(),
                kind: "mission".to_string(),
                input_tokens: in_tok,
                output_tokens: out_tok,
                duration_ms,
                estimated_cost_usd: estimate_turn_cost_usd(
                    &mission.provider,
                    &mission.model,
                    in_tok,
                    out_tok,
                ),
                success: verified_ok,
            });
        }
        Ok((Err(err), _)) => {
            mission.status = "failed".to_string();
            mission.summary = format!("Mission failed: {err}");
        }
        Err(_) => {
            mission.status = "timed_out".to_string();
            mission.summary = format!("Mission exceeded {} minute limit.", mission.max_minutes);
        }
    }

    mission = upsert_mission(&root, mission)?;
    if let Some(ref handle) = app {
        let _ = handle.emit("workspace://mission-updated", &mission);
    }
    let _ = send_webhook_notification(
        &global,
        "complete",
        &format!("Mission '{}' ({}): {}", mission.title, mission.status, mission.summary),
    )
    .await;
    Ok(mission)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{NodeRunState, NodeType};
    use tempfile::tempdir;

    #[test]
    fn resolves_role_slots_and_local_only_privacy_overrides() {
        let mut global = GlobalConfig::default();
        global.routing.role_slots.insert(
            "architect".to_string(),
            RoleSlotBinding {
                provider_id: "claude".to_string(),
                model: "claude-opus".to_string(),
            },
        );
        global.routing.role_slots.insert(
            "fast".to_string(),
            RoleSlotBinding {
                provider_id: "local_ai".to_string(),
                model: "qwen2.5-coder:7b".to_string(),
            },
        );
        global.routing.auto_route_explore_to_fast = true;

        let config = ProjectConfig::default();
        let node = FlowNode {
            id: "n1".to_string(),
            node_type: NodeType::Node,
            title: "Plan".to_string(),
            tag: "ARCH".to_string(),
            contract: "Design schema".to_string(),
            x: 0.0,
            y: 0.0,
            inputs: None,
            outputs: None,
            file: None,
            files: Vec::new(),
            notes: String::new(),
            accent_color: None,
            verify_command: None,
            provider: None,
            model: None,
            model_slot: Some("@slot:architect".to_string()),
            execution_kind: "ai".to_string(),
            gate_command: None,
            gate_expect_regex: None,
            subflow_id: None,
            guardrails: None,
            breakpoint: false,
            race_targets: Vec::new(),
            critic_provider: None,
            critic_model: None,
            foreach_glob: None,
            batch_size: None,
            bound_folder: None,
            agent_id: None,
            team_id: None,
            run_state: NodeRunState::Idle,
        };

        let (p, m) = resolve_effective_provider_and_model(&global, &config, Some(&node), None, None);
        assert_eq!(p, "claude");
        assert_eq!(m, "claude-opus");

        let (p_exp, _) =
            resolve_effective_provider_and_model(&global, &config, None, None, Some("explore"));
        assert_eq!(p_exp, "local_ai");

        let mut frame_ctx = EffectiveNodeContext::default();
        frame_ctx.local_only = true;
        global.local_ai_model = "deepseek-r1:14b".to_string();
        let (p_loc, m_loc) = resolve_effective_provider_and_model(
            &global,
            &config,
            Some(&node),
            Some(&frame_ctx),
            None,
        );
        assert_eq!(p_loc, "local_ai");
        assert_eq!(m_loc, "deepseek-r1:14b");
    }

    #[test]
    fn picks_next_quota_failover_candidate_skipping_attempted() {
        let mut global = GlobalConfig::default();
        global.routing.auto_failover_on_quota = true;
        global.routing.failover_chain = vec![
            RoleSlotBinding {
                provider_id: "claude".to_string(),
                model: "sonnet".to_string(),
            },
            RoleSlotBinding {
                provider_id: "codex".to_string(),
                model: "o3".to_string(),
            },
            RoleSlotBinding {
                provider_id: "local_ai".to_string(),
                model: "qwen2.5-coder:14b".to_string(),
            },
        ];

        let mut attempted = HashSet::new();
        attempted.insert("claude::sonnet".to_string());
        let next = pick_quota_failover_target(&global, "claude", "sonnet", &attempted)
            .expect("should pick codex");
        assert_eq!(next.provider_id, "codex");

        global.privacy.air_gapped_mode = true;
        let local_only = pick_quota_failover_target(&global, "claude", "sonnet", &attempted)
            .expect("should skip cloud codex and pick local_ai");
        assert_eq!(local_only.provider_id, "local_ai");
    }

    #[tokio::test]
    async fn deterministic_gate_evaluates_exit_code_and_regex() {
        let dir = tempdir().expect("tempdir");
        let (ok, code, out) = execute_deterministic_gate(
            dir.path(),
            "Write-Output 'PASS: 12 tests'",
            Some("PASS:\\s+\\d+"),
            &[],
            15,
        )
        .await
        .expect("gate runs");
        assert!(ok);
        assert_eq!(code, Some(0));
        assert!(out.contains("PASS: 12"));

        let (ok2, _, _) = execute_deterministic_gate(
            dir.path(),
            "Write-Output 'PASS: 12 tests'",
            Some("NO_SUCH_TOKEN"),
            &[],
            15,
        )
        .await
        .expect("gate runs");
        assert!(!ok2);
    }

    #[test]
    fn guardrails_detect_disallowed_paths_and_new_dependencies() {
        let dir = tempdir().expect("tempdir");
        std::fs::create_dir_all(dir.path().join("src")).expect("mkdir");
        std::fs::write(dir.path().join("src/app.ts"), "export const a = 1;\n").expect("write");
        std::fs::write(dir.path().join("package.json"), "{}\n").expect("write");

        let mut before = BTreeMap::new();
        before.insert("src/app.ts".to_string(), (10u64, 1u128));
        let mut after = BTreeMap::new();
        after.insert("src/app.ts".to_string(), (20u64, 2u128));
        after.insert("package.json".to_string(), (3u64, 2u128));
        after.insert("secrets/key.txt".to_string(), (10u64, 2u128));

        let guardrails = NodeGuardrails {
            allowed_paths: vec!["src/**".to_string()],
            max_changed_lines: None,
            forbid_new_dependencies: true,
            require_verify_pass: false,
            max_loops: None,
        };
        let violations = evaluate_node_guardrails(dir.path(), &before, &after, &guardrails);
        assert!(violations.iter().any(|v| v.contains("secrets/key.txt")));
        assert!(violations.iter().any(|v| v.contains("package.json")));
        assert!(!violations.iter().any(|v| v.contains("src/app.ts")));
    }
}
