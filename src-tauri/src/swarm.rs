use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime};
use chrono::Utc;
use futures_util::future::join_all;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;
use crate::backends::{execute_backend_request, ApprovalBroker};
use crate::code_index::build_semantic_context_block;
use crate::engine::{
    build_quota_handoff_brief, diff_workspace_fingerprints, is_quota_or_rate_limit_error,
    strip_leaked_internal_prompt, ExecutionEngine,
};
use crate::error::{AxonError, AxonResult};
use crate::memory::{
    build_personal_memory_prompt_block, build_project_memory_prompt_block,
    load_or_init_project_memory, load_personal_memory,
};
use crate::orchestrator::{
    build_orchestrator_backend_request, execute_deterministic_gate,
    resolve_effective_provider_and_model,
};
use crate::privacy::{ensure_provider_allowed_by_privacy, ScrubContext};
use crate::process::JobProcessHandle;
use crate::security::{app_config_dir, canonicalize_root};
use crate::storage::{
    atomic_write_bytes, axonweft_dir, ensure_axonweft_dir, load_global_config, load_project_config,
};
use crate::timeline::{estimate_turn_cost_usd, record_telemetry, send_webhook_notification};
use crate::types::{
    AgentEvent, AgentPersona, CustomTeam, FlowEdge, FlowGraph, FlowNode, NodePort, NodeRunState,
    NodeType, QuotaLimitPromptPayload, SwarmMergeReport, SwarmMessage, SwarmRun, SwarmTask,
    TelemetryRecord,
};
use crate::worktree::{
    create_worktree, get_worktree_diff, merge_worktree_into_workspace,
};

fn snapshot_dir_fingerprints(root: &Path) -> BTreeMap<String, (u64, u128)> {
    let mut map = BTreeMap::new();
    collect_fp_rec(root, root, &mut map);
    map
}

fn collect_fp_rec(root: &Path, dir: &Path, out: &mut BTreeMap<String, (u64, u128)>) {
    if out.len() >= 100_000 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= 100_000 {
            break;
        }
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        let path = entry.path();
        if ft.is_dir() {
            if matches!(
                name.as_str(),
                ".axonweft" | ".git" | "node_modules" | "target" | "dist" | "build"
            ) {
                continue;
            }
            collect_fp_rec(root, &path, out);
        } else if ft.is_file() {
            if let Ok(rel) = path.strip_prefix(root) {
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                if let Ok(meta) = fs::metadata(&path) {
                    let mtime_ms = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                        .map(|d| d.as_millis())
                        .unwrap_or(0);
                    out.insert(rel_str, (meta.len(), mtime_ms));
                }
            }
        }
    }
}

const AGENTS_DIR: &str = "agents";
const TEAMS_DIR: &str = "teams";
const SWARMS_DIR: &str = "swarms";

#[derive(Default)]
struct ActiveSwarmControl {
    cancel: CancellationToken,
    paused_workers: HashSet<String>,
    steering_queues: HashMap<String, Vec<String>>,
}

pub struct SwarmManager {
    active: Arc<Mutex<HashMap<String, ActiveSwarmControl>>>,
}

impl Default for SwarmManager {
    fn default() -> Self {
        Self::new()
    }
}

impl SwarmManager {
    pub fn new() -> Self {
        Self {
            active: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn register_swarm(&self, swarm_id: &str) -> CancellationToken {
        let token = CancellationToken::new();
        if let Ok(mut map) = self.active.lock() {
            map.insert(
                swarm_id.to_string(),
                ActiveSwarmControl {
                    cancel: token.clone(),
                    paused_workers: HashSet::new(),
                    steering_queues: HashMap::new(),
                },
            );
        }
        token
    }

    pub fn unregister_swarm(&self, swarm_id: &str) {
        if let Ok(mut map) = self.active.lock() {
            map.remove(swarm_id);
        }
    }

    pub fn active_count(&self) -> usize {
        self.active.lock().map(|m| m.len()).unwrap_or(0)
    }

    pub fn stop_swarm(&self, swarm_id: &str) -> bool {
        if let Ok(mut map) = self.active.lock() {
            if let Some(ctrl) = map.remove(swarm_id) {
                ctrl.cancel.cancel();
                return true;
            }
        }
        false
    }

    pub fn stop_all(&self) {
        if let Ok(mut map) = self.active.lock() {
            for (_, ctrl) in map.drain() {
                ctrl.cancel.cancel();
            }
        }
    }

    pub fn set_worker_paused(&self, swarm_id: &str, task_id: &str, paused: bool) {
        if let Ok(mut map) = self.active.lock() {
            if let Some(ctrl) = map.get_mut(swarm_id) {
                if paused {
                    ctrl.paused_workers.insert(task_id.to_string());
                } else {
                    ctrl.paused_workers.remove(task_id);
                }
            }
        }
    }

    pub fn is_worker_paused(&self, swarm_id: &str, task_id: &str) -> bool {
        self.active
            .lock()
            .ok()
            .and_then(|m| m.get(swarm_id).map(|c| c.paused_workers.contains(task_id)))
            .unwrap_or(false)
    }

    pub fn push_steering(&self, swarm_id: &str, task_id: &str, note: String) {
        if let Ok(mut map) = self.active.lock() {
            if let Some(ctrl) = map.get_mut(swarm_id) {
                ctrl.steering_queues
                    .entry(task_id.to_string())
                    .or_default()
                    .push(note);
            }
        }
    }

    pub fn drain_steering(&self, swarm_id: &str, task_id: &str) -> Vec<String> {
        if let Ok(mut map) = self.active.lock() {
            if let Some(ctrl) = map.get_mut(swarm_id) {
                return ctrl.steering_queues.remove(task_id).unwrap_or_default();
            }
        }
        Vec::new()
    }
}

pub fn built_in_personas() -> Vec<AgentPersona> {
    vec![
        AgentPersona {
            id: "architect".to_string(),
            name: "Architect".to_string(),
            role: "Plan & Design".to_string(),
            color: "#4ad8ff".to_string(),
            description: "Plans file structure, interfaces, and clear steps before coding.".to_string(),
            system_prompt: "You are the Architect. Inspect the project, map the cleanest design, list exact files to change, and avoid unnecessary rewrites.".to_string(),
            role_slot: Some("architect".to_string()),
            provider_id: None,
            model: None,
            read_only: true,
            allowed_paths: Vec::new(),
            pinned_skills: Vec::new(),
            verify_command: None,
            scope: Some("global".to_string()),
            built_in: true,
        },
        AgentPersona {
            id: "frontend".to_string(),
            name: "UI Builder".to_string(),
            role: "Frontend & UX".to_string(),
            color: "#38bdf8".to_string(),
            description: "Builds clean, responsive screens, styles, and user interactions.".to_string(),
            system_prompt: "You are the UI Builder. Build clean, simple, responsive UI components that match the project style and keep controls easy to understand.".to_string(),
            role_slot: Some("coder".to_string()),
            provider_id: None,
            model: None,
            read_only: false,
            allowed_paths: Vec::new(),
            pinned_skills: Vec::new(),
            verify_command: None,
            scope: Some("global".to_string()),
            built_in: true,
        },
        AgentPersona {
            id: "backend".to_string(),
            name: "Backend Builder".to_string(),
            role: "API, Logic & Data".to_string(),
            color: "#34d399".to_string(),
            description: "Implements core logic, APIs, storage, and unit tests.".to_string(),
            system_prompt: "You are the Backend Builder. Write reliable, well-tested backend logic, keep types synchronized, and handle errors safely.".to_string(),
            role_slot: Some("coder".to_string()),
            provider_id: None,
            model: None,
            read_only: false,
            allowed_paths: Vec::new(),
            pinned_skills: Vec::new(),
            verify_command: None,
            scope: Some("global".to_string()),
            built_in: true,
        },
        AgentPersona {
            id: "security".to_string(),
            name: "Security Breaker".to_string(),
            role: "Audit & Edge Cases".to_string(),
            color: "#f87171".to_string(),
            description: "Hunts bugs, security flaws, race conditions, and missing checks.".to_string(),
            system_prompt: "You are the Security Breaker. Review the target code critically for bugs, injection/path leaks, broken edge cases, and regressions. Report exact file and line numbers.".to_string(),
            role_slot: Some("reviewer".to_string()),
            provider_id: None,
            model: None,
            read_only: true,
            allowed_paths: Vec::new(),
            pinned_skills: Vec::new(),
            verify_command: None,
            scope: Some("global".to_string()),
            built_in: true,
        },
        AgentPersona {
            id: "qa".to_string(),
            name: "QA Tester".to_string(),
            role: "Tests & Checks".to_string(),
            color: "#fbbf24".to_string(),
            description: "Writes tests, runs builds, and checks that everything works end-to-end.".to_string(),
            system_prompt: "You are the QA Tester. Add or run targeted unit/integration checks, verify builds pass cleanly, and summarize clear pass/fail proof.".to_string(),
            role_slot: Some("fast".to_string()),
            provider_id: None,
            model: None,
            read_only: false,
            allowed_paths: Vec::new(),
            pinned_skills: Vec::new(),
            verify_command: None,
            scope: Some("global".to_string()),
            built_in: true,
        },
        AgentPersona {
            id: "researcher".to_string(),
            name: "Researcher".to_string(),
            role: "Read & Summarize".to_string(),
            color: "#a78bfa".to_string(),
            description: "Reads code, docs, and logs to give fast, simple summaries.".to_string(),
            system_prompt: "You are the Researcher. Read files and docs quickly, gather concrete facts with file paths, and keep answers concise and clear.".to_string(),
            role_slot: Some("fast".to_string()),
            provider_id: None,
            model: None,
            read_only: true,
            allowed_paths: Vec::new(),
            pinned_skills: Vec::new(),
            verify_command: None,
            scope: Some("global".to_string()),
            built_in: true,
        },
    ]
}

fn load_personas_from_dir(dir: &Path) -> Vec<AgentPersona> {
    let mut out = Vec::new();
    if !dir.is_dir() {
        return out;
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) == Some("json") {
                if let Ok(raw) = fs::read_to_string(&p) {
                    if let Ok(persona) = serde_json::from_str::<AgentPersona>(&raw) {
                        out.push(persona);
                    }
                }
            }
        }
    }
    out
}

pub fn list_agent_personas(root: Option<&Path>) -> AxonResult<Vec<AgentPersona>> {
    let mut by_id: HashMap<String, AgentPersona> = HashMap::new();
    for p in built_in_personas() {
        by_id.insert(p.id.clone(), p);
    }
    if let Ok(global_dir) = app_config_dir() {
        for p in load_personas_from_dir(&global_dir.join(AGENTS_DIR)) {
            by_id.insert(p.id.clone(), p);
        }
    }
    if let Some(r) = root {
        if let Ok(canon) = canonicalize_root(r) {
            for p in load_personas_from_dir(&axonweft_dir(&canon).join(AGENTS_DIR)) {
                by_id.insert(p.id.clone(), p);
            }
        }
    }
    let mut list: Vec<AgentPersona> = by_id.into_values().collect();
    list.sort_by(|a, b| b.built_in.cmp(&a.built_in).then_with(|| a.name.cmp(&b.name)));
    Ok(list)
}

pub fn save_agent_persona(
    root: Option<&Path>,
    scope: &str,
    mut persona: AgentPersona,
) -> AxonResult<AgentPersona> {
    if persona.name.trim().is_empty() {
        return Err(AxonError::InvalidInput("Agent name cannot be empty.".to_string()));
    }
    if persona.id.trim().is_empty() {
        persona.id = format!("agent-{}", &Uuid::new_v4().to_string()[..8]);
    }
    persona.built_in = false;
    persona.scope = Some(if scope == "project" { "project" } else { "global" }.to_string());
    let safe_id: String = persona
        .id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let target_dir = if scope == "project" {
        let r = root.ok_or_else(|| AxonError::InvalidInput("No workspace open for project agent.".to_string()))?;
        let canon = canonicalize_root(r)?;
        let _ = ensure_axonweft_dir(&canon)?;
        axonweft_dir(&canon).join(AGENTS_DIR)
    } else {
        app_config_dir()?.join(AGENTS_DIR)
    };
    fs::create_dir_all(&target_dir)?;
    let bytes = serde_json::to_vec_pretty(&persona)?;
    atomic_write_bytes(&target_dir.join(format!("{safe_id}.json")), &bytes)?;
    Ok(persona)
}

pub fn delete_agent_persona(root: Option<&Path>, persona_id: &str) -> AxonResult<Vec<AgentPersona>> {
    let safe_id: String = persona_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if let Ok(global_dir) = app_config_dir() {
        let p = global_dir.join(AGENTS_DIR).join(format!("{safe_id}.json"));
        if p.is_file() {
            let _ = fs::remove_file(p);
        }
    }
    if let Some(r) = root {
        if let Ok(canon) = canonicalize_root(r) {
            let p = axonweft_dir(&canon).join(AGENTS_DIR).join(format!("{safe_id}.json"));
            if p.is_file() {
                let _ = fs::remove_file(p);
            }
        }
    }
    list_agent_personas(root)
}

pub fn built_in_custom_teams() -> Vec<CustomTeam> {
    vec![
        CustomTeam {
            id: "feature-team".to_string(),
            name: "Feature Team".to_string(),
            description: "Architect plans the scope, UI Builder implements, and QA Tester verifies.".to_string(),
            color: "#4ad8ff".to_string(),
            agent_ids: vec!["architect".to_string(), "frontend".to_string(), "qa".to_string()],
            shared_instructions: "Keep edits minimal, stay strictly inside the requested files, and verify the build before handing off.".to_string(),
            default_provider: None,
            default_model: None,
            use_worktrees: true,
            verify_command: None,
            scope: "global".to_string(),
            built_in: true,
        },
        CustomTeam {
            id: "fullstack-sprint".to_string(),
            name: "Fullstack Sprint".to_string(),
            description: "UI Builder, Backend Builder, and QA Tester working in parallel worktrees.".to_string(),
            color: "#34d399".to_string(),
            agent_ids: vec!["frontend".to_string(), "backend".to_string(), "qa".to_string()],
            shared_instructions: "Synchronize API types across frontend and backend, preserve existing contracts, and add unit coverage for changed paths.".to_string(),
            default_provider: None,
            default_model: None,
            use_worktrees: true,
            verify_command: None,
            scope: "global".to_string(),
            built_in: true,
        },
        CustomTeam {
            id: "security-audit".to_string(),
            name: "Security Audit".to_string(),
            description: "Researcher maps surfaces, Security Breaker hunts flaws, Architect proposes fixes.".to_string(),
            color: "#f87171".to_string(),
            agent_ids: vec!["researcher".to_string(), "security".to_string(), "architect".to_string()],
            shared_instructions: "Perform read-only auditing first. Report concrete file paths, line numbers, exploit conditions, and exact minimal patches.".to_string(),
            default_provider: None,
            default_model: None,
            use_worktrees: false,
            verify_command: None,
            scope: "global".to_string(),
            built_in: true,
        },
        CustomTeam {
            id: "research-build".to_string(),
            name: "Research & Build".to_string(),
            description: "Researcher gathers codebase context, Architect designs, Backend Builder ships.".to_string(),
            color: "#a78bfa".to_string(),
            agent_ids: vec!["researcher".to_string(), "architect".to_string(), "backend".to_string()],
            shared_instructions: "Ground every assumption in real workspace files before writing code.".to_string(),
            default_provider: None,
            default_model: None,
            use_worktrees: true,
            verify_command: None,
            scope: "global".to_string(),
            built_in: true,
        },
    ]
}

fn load_teams_from_dir(dir: &Path, scope_label: &str) -> Vec<CustomTeam> {
    let mut out = Vec::new();
    if !dir.is_dir() {
        return out;
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) == Some("json") {
                if let Ok(raw) = fs::read_to_string(&p) {
                    if let Ok(mut team) = serde_json::from_str::<CustomTeam>(&raw) {
                        if team.scope.trim().is_empty() {
                            team.scope = scope_label.to_string();
                        }
                        out.push(team);
                    }
                }
            }
        }
    }
    out
}

pub fn list_custom_teams(root: Option<&Path>) -> AxonResult<Vec<CustomTeam>> {
    let mut by_id: HashMap<String, CustomTeam> = HashMap::new();
    for team in built_in_custom_teams() {
        by_id.insert(team.id.clone(), team);
    }
    if let Ok(global_dir) = app_config_dir() {
        for team in load_teams_from_dir(&global_dir.join(TEAMS_DIR), "global") {
            by_id.insert(team.id.clone(), team);
        }
    }
    if let Some(r) = root {
        if let Ok(canon) = canonicalize_root(r) {
            for team in load_teams_from_dir(&axonweft_dir(&canon).join(TEAMS_DIR), "project") {
                by_id.insert(team.id.clone(), team);
            }
        }
    }
    let mut list: Vec<CustomTeam> = by_id.into_values().collect();
    list.sort_by(|a, b| a.built_in.cmp(&b.built_in).then_with(|| a.name.cmp(&b.name)));
    Ok(list)
}

pub fn save_custom_team(
    root: Option<&Path>,
    scope: &str,
    mut team: CustomTeam,
) -> AxonResult<CustomTeam> {
    if team.name.trim().is_empty() {
        return Err(AxonError::InvalidInput("Team name cannot be empty.".to_string()));
    }
    if team.agent_ids.is_empty() {
        return Err(AxonError::InvalidInput("Select at least one agent for this team.".to_string()));
    }
    if team.id.trim().is_empty() {
        team.id = format!("team-{}", &Uuid::new_v4().to_string()[..8]);
    }
    team.built_in = false;
    team.scope = if scope == "project" { "project" } else { "global" }.to_string();
    let safe_id: String = team
        .id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let target_dir = if team.scope == "project" {
        let r = root.ok_or_else(|| AxonError::InvalidInput("No workspace open for project team.".to_string()))?;
        let canon = canonicalize_root(r)?;
        let _ = ensure_axonweft_dir(&canon)?;
        axonweft_dir(&canon).join(TEAMS_DIR)
    } else {
        app_config_dir()?.join(TEAMS_DIR)
    };
    fs::create_dir_all(&target_dir)?;
    let bytes = serde_json::to_vec_pretty(&team)?;
    atomic_write_bytes(&target_dir.join(format!("{safe_id}.json")), &bytes)?;
    Ok(team)
}

pub fn delete_custom_team(root: Option<&Path>, team_id: &str) -> AxonResult<Vec<CustomTeam>> {
    let safe_id: String = team_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if let Ok(global_dir) = app_config_dir() {
        let p = global_dir.join(TEAMS_DIR).join(format!("{safe_id}.json"));
        if p.is_file() {
            let _ = fs::remove_file(p);
        }
    }
    if let Some(r) = root {
        if let Ok(canon) = canonicalize_root(r) {
            let p = axonweft_dir(&canon).join(TEAMS_DIR).join(format!("{safe_id}.json"));
            if p.is_file() {
                let _ = fs::remove_file(p);
            }
        }
    }
    list_custom_teams(root)
}

fn swarm_file_path(root: &Path, swarm_id: &str) -> PathBuf {
    let safe: String = swarm_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    axonweft_dir(root).join(SWARMS_DIR).join(format!("{safe}.json"))
}

pub fn save_swarm_run(root: &Path, run: &SwarmRun) -> AxonResult<()> {
    let _ = ensure_axonweft_dir(root)?;
    let dir = axonweft_dir(root).join(SWARMS_DIR);
    fs::create_dir_all(&dir)?;
    let bytes = serde_json::to_vec_pretty(run)?;
    atomic_write_bytes(&swarm_file_path(root, &run.id), &bytes)
}

pub fn load_swarm_run(root: &Path, swarm_id: &str) -> AxonResult<SwarmRun> {
    let canon = canonicalize_root(root)?;
    let path = swarm_file_path(&canon, swarm_id);
    if !path.is_file() {
        return Err(AxonError::NotFound(format!("Swarm `{swarm_id}` not found")));
    }
    let raw = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&raw)?)
}

pub fn list_swarm_runs(root: &Path) -> AxonResult<Vec<SwarmRun>> {
    let canon = canonicalize_root(root)?;
    let dir = axonweft_dir(&canon).join(SWARMS_DIR);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in fs::read_dir(dir)?.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) == Some("json") {
            if let Ok(raw) = fs::read_to_string(&p) {
                if let Ok(run) = serde_json::from_str::<SwarmRun>(&raw) {
                    out.push(run);
                }
            }
        }
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out.truncate(30);
    Ok(out)
}

pub fn delete_swarm_run(root: &Path, swarm_id: &str) -> AxonResult<Vec<SwarmRun>> {
    let canon = canonicalize_root(root)?;
    let p = swarm_file_path(&canon, swarm_id);
    if p.is_file() {
        let _ = fs::remove_file(p);
    }
    list_swarm_runs(&canon)
}

fn push_message(run: &mut SwarmRun, from: &str, to: Option<&str>, kind: &str, content: String) {
    run.messages.push(SwarmMessage {
        id: format!("sm-{}", &Uuid::new_v4().to_string()[..8]),
        timestamp: Utc::now().to_rfc3339(),
        from_agent: from.to_string(),
        to_agent: to.map(|s| s.to_string()),
        kind: kind.to_string(),
        content,
    });
    run.updated_at = Utc::now().to_rfc3339();
}

pub fn build_initial_swarm_tasks(
    goal: &str,
    preset_id: Option<&str>,
    selected_persona_ids: &[String],
    personas: &[AgentPersona],
    default_provider: &str,
    default_model: &str,
    global: &crate::types::GlobalConfig,
    config: &crate::types::ProjectConfig,
) -> Vec<SwarmTask> {
    let ids: Vec<String> = if !selected_persona_ids.is_empty() {
        selected_persona_ids.to_vec()
    } else {
        match preset_id.unwrap_or("feature-team") {
            "security-audit" => vec!["researcher".into(), "security".into(), "architect".into()],
            "fullstack-sprint" => vec!["frontend".into(), "backend".into(), "qa".into()],
            "research-build" => vec!["researcher".into(), "architect".into(), "backend".into()],
            _ => vec!["architect".into(), "frontend".into(), "qa".into()],
        }
    };

    let now = Utc::now().to_rfc3339();
    ids.into_iter()
        .enumerate()
        .map(|(idx, pid)| {
            let persona = personas.iter().find(|p| p.id == pid);
            let name = persona
                .map(|p| p.name.clone())
                .unwrap_or_else(|| format!("Agent {}", idx + 1));
            let role = persona
                .map(|p| p.role.clone())
                .unwrap_or_else(|| "Specialist".to_string());

            let (provider, model) = if let Some(p) = persona {
                if let (Some(pr), Some(mo)) = (
                    p.provider_id.as_deref().filter(|s| !s.trim().is_empty()),
                    p.model.as_deref().filter(|s| !s.trim().is_empty()),
                ) {
                    (pr.to_string(), mo.to_string())
                } else if let Some(slot) = p.role_slot.as_deref() {
                    resolve_effective_provider_and_model(global, config, None, None, Some(slot))
                } else {
                    (default_provider.to_string(), default_model.to_string())
                }
            } else {
                (default_provider.to_string(), default_model.to_string())
            };

            let task_title = format!("{name}: {role}");
            let task_desc = match pid.as_str() {
                "architect" => format!("Design the implementation plan, interfaces, and file scope for: {goal}"),
                "frontend" => format!("Build or refine the UI and UX layers for: {goal}"),
                "backend" => format!("Implement backend logic, APIs, and data layer for: {goal}"),
                "security" => format!("Audit security, edge cases, and failure modes for: {goal}"),
                "qa" => format!("Write and run verification checks/tests for: {goal}"),
                "researcher" => format!("Inspect the codebase and gather concise context for: {goal}"),
                _ => format!("Complete your `{role}` responsibilities for: {goal}"),
            };

            SwarmTask {
                id: format!("st-{}", &Uuid::new_v4().to_string()[..8]),
                title: task_title,
                description: task_desc,
                persona_id: pid,
                worker_name: name,
                status: "queued".to_string(),
                provider,
                model,
                worktree_id: None,
                worktree_path: None,
                branch_name: None,
                paused: false,
                steering_queue: Vec::new(),
                output_summary: String::new(),
                touched_files: Vec::new(),
                diff_stat: String::new(),
                tokens_used: 0,
                duration_ms: 0,
                started_at: now.clone(),
                updated_at: now.clone(),
            }
        })
        .collect()
}

/*
    Launch a multi-agent Swarm: decomposes the goal into tasks across selected
    personas, spins up isolated Git worktrees for parallel write agents when in
    a Git repository, runs workers concurrently, handles live mid-flight
    steering/pause signals, and emits real-time `axonweft:swarm-updated` events.
*/
pub async fn launch_swarm_run(
    app: AppHandle,
    engine: ExecutionEngine,
    swarm_manager: Arc<SwarmManager>,
    folder_path: String,
    goal: String,
    preset_id: Option<String>,
    persona_ids: Vec<String>,
    use_worktrees: bool,
) -> AxonResult<SwarmRun> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    let goal_trimmed = goal.trim();
    if goal_trimmed.is_empty() {
        return Err(AxonError::InvalidInput("Swarm goal cannot be empty.".to_string()));
    }

    let global = load_global_config().unwrap_or_default();
    let config = load_project_config(&root)?;
    let personas = list_agent_personas(Some(&root))?;
    let custom_teams = list_custom_teams(Some(&root)).unwrap_or_default();
    let active_team = preset_id
        .as_deref()
        .and_then(|pid| custom_teams.iter().find(|t| t.id == pid))
        .cloned();
    let effective_persona_ids = if !persona_ids.is_empty() {
        persona_ids
    } else if let Some(ref team) = active_team {
        team.agent_ids.clone()
    } else {
        Vec::new()
    };
    let team_default_provider = active_team
        .as_ref()
        .and_then(|t| t.default_provider.as_deref())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&config.default_provider);
    let team_default_model = active_team
        .as_ref()
        .and_then(|t| t.default_model.as_deref())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&config.default_model);
    let (coord_provider, coord_model) =
        resolve_effective_provider_and_model(&global, &config, None, None, Some("architect"));
    ensure_provider_allowed_by_privacy(&global, &coord_provider)?;

    let tasks = build_initial_swarm_tasks(
        goal_trimmed,
        preset_id.as_deref(),
        &effective_persona_ids,
        &personas,
        team_default_provider,
        team_default_model,
        &global,
        &config,
    );

    let now = Utc::now().to_rfc3339();
    let swarm_id = format!("swarm-{}", &Uuid::new_v4().to_string()[..8]);
    let short_title: String = goal_trimmed.chars().take(54).collect();

    let mut run = SwarmRun {
        id: swarm_id.clone(),
        title: short_title,
        goal: goal_trimmed.to_string(),
        preset_id,
        status: "running".to_string(),
        use_worktrees,
        coordinator_provider: coord_provider.clone(),
        coordinator_model: coord_model.clone(),
        tasks,
        messages: Vec::new(),
        merge_summary: None,
        created_at: now.clone(),
        updated_at: now,
    };

    let start_note = format!(
        "Swarm started with {} agents for goal: {}",
        run.tasks.len(),
        run.goal
    );
    push_message(&mut run, "Coordinator", None, "plan", start_note);
    save_swarm_run(&root, &run)?;
    let _ = app.emit("axonweft:swarm-updated", &run);

    let shared_run = Arc::new(Mutex::new(run.clone()));
    let cancel_token = swarm_manager.register_swarm(&swarm_id);

    let root_bg = root.clone();
    let app_bg = app.clone();
    let shared_bg = shared_run.clone();
    let mgr_bg = swarm_manager.clone();
    let swarm_id_bg = swarm_id.clone();
    let active_team_bg = active_team.clone();

    tokio::spawn(async move {
        let project_mem = load_or_init_project_memory(&root_bg)
            .ok()
            .map(|m| build_project_memory_prompt_block(&m))
            .unwrap_or_default();
        let personal_mem = load_personal_memory()
            .map(|m| build_personal_memory_prompt_block(&m))
            .unwrap_or_default();
        let semantic_ctx = if global.desktop.semantic_index_enabled {
            build_semantic_context_block(&root_bg, &goal, 4000).unwrap_or_default()
        } else {
            String::new()
        };

        let task_snapshots: Vec<SwarmTask> = shared_bg
            .lock()
            .map(|r| r.tasks.clone())
            .unwrap_or_default();

        let futures = task_snapshots.into_iter().map(|task| {
            let root_w = root_bg.clone();
            let app_w = app_bg.clone();
            let shared_w = shared_bg.clone();
            let mgr_w = mgr_bg.clone();
            let swarm_id_w = swarm_id_bg.clone();
            let cancel_w = cancel_token.clone();
            let engine_w = engine.clone();
            let global_w = global.clone();
            let config_w = config.clone();
            let personas_w = personas.clone();
            let project_mem_w = project_mem.clone();
            let personal_mem_w = personal_mem.clone();
            let semantic_ctx_w = semantic_ctx.clone();
            let goal_w = goal.clone();
            let team_w = active_team_bg.clone();

            async move {
                let persona = personas_w.iter().find(|p| p.id == task.persona_id).cloned();
                let read_only = persona.as_ref().map(|p| p.read_only).unwrap_or(false);
                let mut exec_dir = root_w.clone();
                let mut wt_id: Option<String> = None;
                let mut wt_path: Option<String> = None;
                let mut wt_branch: Option<String> = None;

                if use_worktrees && !read_only {
                    let wt_label = format!("swarm-{}-{}", &swarm_id_w, task.persona_id);
                    if let Ok(wt) = create_worktree(&root_w, &wt_label) {
                        exec_dir = PathBuf::from(&wt.path);
                        wt_id = Some(wt.id);
                        wt_path = Some(wt.path);
                        wt_branch = Some(wt.branch);
                    }
                }

                /* Wait while paused before starting execution. */
                while mgr_w.is_worker_paused(&swarm_id_w, &task.id) && !cancel_w.is_cancelled() {
                    tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                }
                if cancel_w.is_cancelled() {
                    return;
                }

                /* Pick up any live model hot-swap or steering notes queued before start. */
                let (mut cur_provider, mut cur_model) = shared_w
                    .lock()
                    .ok()
                    .and_then(|r| {
                        r.tasks
                            .iter()
                            .find(|t| t.id == task.id)
                            .map(|t| (t.provider.clone(), t.model.clone()))
                    })
                    .unwrap_or_else(|| (task.provider.clone(), task.model.clone()));
                let steer_notes = mgr_w.drain_steering(&swarm_id_w, &task.id);

                if let Ok(mut guard) = shared_w.lock() {
                    if let Some(t) = guard.tasks.iter_mut().find(|t| t.id == task.id) {
                        t.status = "running".to_string();
                        t.worktree_id = wt_id.clone();
                        t.worktree_path = wt_path.clone();
                        t.branch_name = wt_branch.clone();
                        t.started_at = Utc::now().to_rfc3339();
                        t.updated_at = Utc::now().to_rfc3339();
                    }
                    push_message(
                        &mut guard,
                        &task.worker_name,
                        Some("Coordinator"),
                        "status",
                        format!(
                            "Started on {cur_provider}/{cur_model}{}",
                            wt_branch
                                .as_deref()
                                .map(|b| format!(" in isolated branch `{b}`"))
                                .unwrap_or_default()
                        ),
                    );
                    let _ = save_swarm_run(&root_w, &guard);
                    let _ = app_w.emit("axonweft:swarm-updated", &*guard);
                }

                let before_fp = snapshot_dir_fingerprints(&exec_dir);
                let started = Instant::now();

                let persona_prompt = persona
                    .as_ref()
                    .map(|p| p.system_prompt.clone())
                    .unwrap_or_default();
                let team_instructions_block = team_w
                    .as_ref()
                    .map(|t| t.shared_instructions.trim())
                    .filter(|s| !s.is_empty())
                    .map(|inst| format!("\n\n## Shared Team Instructions\n{inst}\n"))
                    .unwrap_or_default();
                let allowed_paths_block = persona
                    .as_ref()
                    .filter(|p| !p.allowed_paths.is_empty())
                    .map(|p| {
                        format!(
                            "\n\n## Enforced File Scope\nOnly modify files matching: {}\n",
                            p.allowed_paths.join(", ")
                        )
                    })
                    .unwrap_or_default();
                let verify_cmd_block = persona
                    .as_ref()
                    .and_then(|p| p.verify_command.as_deref())
                    .or_else(|| team_w.as_ref().and_then(|t| t.verify_command.as_deref()))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|cmd| format!("\n\n## Verification Command\nRun `{cmd}` before finishing.\n"))
                    .unwrap_or_default();
                let steer_block = if steer_notes.is_empty() {
                    String::new()
                } else {
                    format!(
                        "\n\n## Live Steering From User\n{}\n",
                        steer_notes
                            .iter()
                            .map(|n| format!("- {n}"))
                            .collect::<Vec<_>>()
                            .join("\n")
                    )
                };

                let mut raw_prompt = format!(
                    "You are `{}` ({}) in an Axonweft Agent Team.\n{}\n\nOverall Goal: {}\nYour Task: {}{}{}{}{}{}{}{}\nKeep your work focused on your role and finish with a clear 3-6 bullet summary of what you found or changed.",
                    task.worker_name,
                    task.title,
                    persona_prompt,
                    goal_w,
                    task.description,
                    team_instructions_block,
                    allowed_paths_block,
                    verify_cmd_block,
                    steer_block,
                    if project_mem_w.is_empty() { String::new() } else { format!("\n\n{project_mem_w}") },
                    if personal_mem_w.is_empty() { String::new() } else { format!("\n\n{personal_mem_w}") },
                    if semantic_ctx_w.is_empty() { String::new() } else { format!("\n\n{semantic_ctx_w}") },
                );

                let mut scrubber = ScrubContext::default();
                let mut res: AxonResult<String>;
                let mut streamed: String;
                loop {
                    let scrubbed_prompt = scrubber.scrub(&raw_prompt, &global_w.privacy);
                    let (tx, mut rx) = mpsc::unbounded_channel::<AgentEvent>();
                    let drain = tokio::spawn(async move {
                        let mut text = String::new();
                        while let Some(ev) = rx.recv().await {
                            if let AgentEvent::TextDelta { text: delta, .. } = ev {
                                text.push_str(&delta);
                            }
                        }
                        text
                    });

                    let req = build_orchestrator_backend_request(
                        exec_dir.clone(),
                        &cur_provider,
                        &cur_model,
                        scrubbed_prompt,
                        read_only,
                        &config_w,
                        &global_w,
                    );

                    res = execute_backend_request(
                        req,
                        tx,
                        ApprovalBroker::default(),
                        JobProcessHandle::new_kill_on_close(),
                        cancel_w.clone(),
                    )
                    .await;
                    streamed = drain.await.unwrap_or_default();

                    let quota_err_detail: Option<String> = match &res {
                        Ok(out) => {
                            let check = if out.trim().is_empty() { &streamed } else { out };
                            if check.trim().len() < 400 && is_quota_or_rate_limit_error(check) {
                                Some(check.trim().to_string())
                            } else {
                                None
                            }
                        }
                        Err(err) => {
                            let s = err.to_string();
                            if is_quota_or_rate_limit_error(&s) || is_quota_or_rate_limit_error(&streamed) {
                                Some(s)
                            } else {
                                None
                            }
                        }
                    };

                    let Some(detail_text) = quota_err_detail else {
                        break;
                    };
                    if cancel_w.is_cancelled() {
                        break;
                    }

                    let interim_fp = snapshot_dir_fingerprints(&exec_dir);
                    let interim_touched = diff_workspace_fingerprints(&before_fp, &interim_fp);
                    let handoff = build_quota_handoff_brief(
                        "team",
                        &format!("{}: {}", task.worker_name, task.description),
                        &cur_provider,
                        &cur_model,
                        &detail_text,
                        &streamed,
                        &interim_touched,
                    );
                    let req_id = format!("quota-{}", &Uuid::new_v4().to_string()[..8]);
                    let rx_choice = engine_w.register_quota_prompt(&req_id);
                    let payload = QuotaLimitPromptPayload {
                        request_id: req_id.clone(),
                        source: "team".to_string(),
                        agent_name: Some(task.worker_name.clone()),
                        node_id: None,
                        node_title: Some(task.title.clone()),
                        swarm_id: Some(swarm_id_w.clone()),
                        task_id: Some(task.id.clone()),
                        provider: cur_provider.clone(),
                        model: cur_model.clone(),
                        detail: detail_text,
                        resets_at: None,
                        handoff_summary: handoff.clone(),
                        touched_files: interim_touched,
                    };
                    if let Ok(mut guard) = shared_w.lock() {
                        if let Some(t) = guard.tasks.iter_mut().find(|t| t.id == task.id) {
                            t.paused = true;
                            t.updated_at = Utc::now().to_rfc3339();
                        }
                        push_message(
                            &mut guard,
                            &task.worker_name,
                            Some("You"),
                            "status",
                            format!("Usage limit reached on {cur_provider}/{cur_model}. Waiting for model selection to continue."),
                        );
                        let _ = save_swarm_run(&root_w, &guard);
                        let _ = app_w.emit("axonweft:swarm-updated", &*guard);
                    }
                    let _ = app_w.emit("axonweft:quota-limit-prompt", &payload);

                    let choice = tokio::select! {
                        _ = cancel_w.cancelled() => None,
                        ans = rx_choice => ans.ok(),
                    };
                    if let Ok(mut guard) = shared_w.lock() {
                        if let Some(t) = guard.tasks.iter_mut().find(|t| t.id == task.id) {
                            t.paused = false;
                            t.updated_at = Utc::now().to_rfc3339();
                        }
                    }

                    match choice {
                        Some(resolution) if resolution.action == "continue" => {
                            let next_provider = resolution
                                .provider
                                .unwrap_or_else(|| cur_provider.clone());
                            let next_model = resolution
                                .model
                                .unwrap_or_else(|| cur_model.clone());
                            cur_provider = next_provider;
                            cur_model = next_model;
                            let extra_steer = resolution
                                .steering_note
                                .as_deref()
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(|n| format!("\n\nUser Handoff Note: {n}"))
                                .unwrap_or_default();
                            raw_prompt = format!(
                                "{raw_prompt}\n\n## Continuation Handoff (Quota Limit Reached)\n{handoff}{extra_steer}\nDo not redo completed file changes. Continue cleanly from where the prior model stopped."
                            );
                            if let Ok(mut guard) = shared_w.lock() {
                                if let Some(t) = guard.tasks.iter_mut().find(|t| t.id == task.id) {
                                    t.provider = cur_provider.clone();
                                    t.model = cur_model.clone();
                                    t.updated_at = Utc::now().to_rfc3339();
                                }
                                push_message(
                                    &mut guard,
                                    &task.worker_name,
                                    Some("Coordinator"),
                                    "status",
                                    format!("Continuing on {cur_provider}/{cur_model} with structured handoff."),
                                );
                                let _ = save_swarm_run(&root_w, &guard);
                                let _ = app_w.emit("axonweft:swarm-updated", &*guard);
                            }
                            continue;
                        }
                        _ => break,
                    }
                }
                let duration_ms = started.elapsed().as_millis() as u64;
                let after_fp = snapshot_dir_fingerprints(&exec_dir);
                let touched = diff_workspace_fingerprints(&before_fp, &after_fp);

                let diff_stat = wt_id
                    .as_deref()
                    .and_then(|id| get_worktree_diff(&root_w, id).ok())
                    .map(|d| {
                        let adds = d.0.lines().filter(|l| l.starts_with('+') && !l.starts_with("+++")).count();
                        let dels = d.0.lines().filter(|l| l.starts_with('-') && !l.starts_with("---")).count();
                        format!("+{adds} / -{dels}")
                    })
                    .unwrap_or_default();

                let (status, summary_text, ok_flag) = match res {
                    Ok(out) => {
                        let raw_out = if out.trim().is_empty() { streamed } else { out };
                        let clean = strip_leaked_internal_prompt(&scrubber.restore(&raw_out));
                        let _ = crate::project_db::append_full_handoff_record(
                            &root_w,
                            &swarm_id_w,
                            serde_json::json!({
                                "worker": task.worker_name,
                                "taskId": task.id,
                                "output": clean,
                            }),
                        );
                        let summary: String = clean.chars().take(12_000).collect();
                        ("done".to_string(), summary, true)
                    }
                    Err(err) => {
                        let st = if cancel_w.is_cancelled() { "stopped" } else { "failed" };
                        (st.to_string(), err.to_string(), false)
                    }
                };

                let in_tok = (raw_prompt.len() / 4) as u64;
                let out_tok = (summary_text.len() / 4) as u64;
                record_telemetry(TelemetryRecord {
                    timestamp: Utc::now().to_rfc3339(),
                    workspace: root_w.display().to_string(),
                    provider: cur_provider.clone(),
                    model: cur_model.clone(),
                    kind: "swarm".to_string(),
                    input_tokens: in_tok,
                    output_tokens: out_tok,
                    duration_ms,
                    estimated_cost_usd: estimate_turn_cost_usd(&cur_provider, &cur_model, in_tok, out_tok),
                    success: ok_flag,
                });

                if let Ok(mut guard) = shared_w.lock() {
                    if let Some(t) = guard.tasks.iter_mut().find(|t| t.id == task.id) {
                        t.status = status.clone();
                        t.output_summary = summary_text.clone();
                        t.touched_files = touched.clone();
                        t.diff_stat = diff_stat.clone();
                        t.tokens_used = in_tok.saturating_add(out_tok);
                        t.duration_ms = duration_ms;
                        t.updated_at = Utc::now().to_rfc3339();
                    }
                    push_message(
                        &mut guard,
                        &task.worker_name,
                        Some("Coordinator"),
                        if ok_flag { "handoff" } else { "status" },
                        if ok_flag {
                            format!(
                                "Finished ({} file(s) touched{}).\n{}",
                                touched.len(),
                                if diff_stat.is_empty() { String::new() } else { format!(", {diff_stat}") },
                                summary_text.chars().take(420).collect::<String>()
                            )
                        } else {
                            format!("Worker ended with status `{status}`: {summary_text}")
                        },
                    );
                    let _ = save_swarm_run(&root_w, &guard);
                    let _ = app_w.emit("axonweft:swarm-updated", &*guard);
                }
            }
        });

        join_all(futures).await;
        mgr_bg.unregister_swarm(&swarm_id_bg);

        let final_snapshot = if let Ok(mut guard) = shared_bg.lock() {
            let any_failed = guard.tasks.iter().any(|t| t.status == "failed");
            let all_stopped = guard.tasks.iter().all(|t| t.status == "stopped");
            guard.status = if all_stopped {
                "stopped".to_string()
            } else if any_failed {
                "partial".to_string()
            } else {
                "completed".to_string()
            };
            let review_note = format!(
                "Swarm finished ({}). Review worker outputs or click Merge Worktrees to combine branches.",
                guard.status
            );
            push_message(&mut guard, "Coordinator", None, "review", review_note);
            let _ = save_swarm_run(&root_bg, &guard);
            let _ = app_bg.emit("axonweft:swarm-updated", &*guard);
            let _ = app_bg.emit(
                "axonweft:inbox-alert",
                serde_json::json!({
                    "kind": "swarm",
                    "title": format!("Swarm {}: {}", guard.status, guard.title),
                    "swarmId": guard.id,
                }),
            );
            Some((guard.title.clone(), guard.status.clone()))
        } else {
            None
        };

        if let Some((title, status)) = final_snapshot {
            if global.webhook.enabled && global.webhook.notify_on_complete {
                let _ = send_webhook_notification(
                    &global,
                    "complete",
                    &format!("Swarm {status}: {title}"),
                )
                .await;
            }
        }
    });

    Ok(run)
}

pub fn steer_swarm_worker(
    app: &AppHandle,
    swarm_manager: &SwarmManager,
    folder_path: &str,
    swarm_id: &str,
    task_id: &str,
    instruction: &str,
) -> AxonResult<SwarmRun> {
    let root = canonicalize_root(Path::new(folder_path))?;
    let note = instruction.trim();
    if note.is_empty() {
        return Err(AxonError::InvalidInput("Steering message cannot be empty.".to_string()));
    }
    let mut run = load_swarm_run(&root, swarm_id)?;
    let target_name = run
        .tasks
        .iter()
        .find(|t| t.id == task_id)
        .map(|t| t.worker_name.clone())
        .ok_or_else(|| AxonError::NotFound(format!("Worker task `{task_id}` not found")))?;

    if let Some(t) = run.tasks.iter_mut().find(|t| t.id == task_id) {
        t.steering_queue.push(note.to_string());
        t.updated_at = Utc::now().to_rfc3339();
    }
    swarm_manager.push_steering(swarm_id, task_id, note.to_string());
    push_message(&mut run, "You", Some(&target_name), "steer", note.to_string());
    save_swarm_run(&root, &run)?;
    let _ = app.emit("axonweft:swarm-updated", &run);
    Ok(run)
}

pub fn toggle_pause_swarm_worker(
    app: &AppHandle,
    swarm_manager: &SwarmManager,
    folder_path: &str,
    swarm_id: &str,
    task_id: &str,
    paused: bool,
) -> AxonResult<SwarmRun> {
    let root = canonicalize_root(Path::new(folder_path))?;
    let mut run = load_swarm_run(&root, swarm_id)?;
    let target_name = run
        .tasks
        .iter()
        .find(|t| t.id == task_id)
        .map(|t| t.worker_name.clone())
        .ok_or_else(|| AxonError::NotFound(format!("Worker task `{task_id}` not found")))?;

    if let Some(t) = run.tasks.iter_mut().find(|t| t.id == task_id) {
        t.paused = paused;
        t.updated_at = Utc::now().to_rfc3339();
    }
    swarm_manager.set_worker_paused(swarm_id, task_id, paused);
    push_message(
        &mut run,
        "You",
        Some(&target_name),
        "status",
        if paused {
            format!("Paused {target_name}.")
        } else {
            format!("Resumed {target_name}.")
        },
    );
    save_swarm_run(&root, &run)?;
    let _ = app.emit("axonweft:swarm-updated", &run);
    Ok(run)
}

pub fn hot_swap_swarm_worker_model(
    app: &AppHandle,
    folder_path: &str,
    swarm_id: &str,
    task_id: &str,
    provider: &str,
    model: &str,
) -> AxonResult<SwarmRun> {
    let root = canonicalize_root(Path::new(folder_path))?;
    let mut run = load_swarm_run(&root, swarm_id)?;
    let target_name = run
        .tasks
        .iter()
        .find(|t| t.id == task_id)
        .map(|t| t.worker_name.clone())
        .ok_or_else(|| AxonError::NotFound(format!("Worker task `{task_id}` not found")))?;

    if let Some(t) = run.tasks.iter_mut().find(|t| t.id == task_id) {
        t.provider = provider.to_string();
        t.model = model.to_string();
        t.updated_at = Utc::now().to_rfc3339();
    }
    push_message(
        &mut run,
        "You",
        Some(&target_name),
        "status",
        format!("Swapped model to {provider}/{model}."),
    );
    save_swarm_run(&root, &run)?;
    let _ = app.emit("axonweft:swarm-updated", &run);
    Ok(run)
}

pub async fn merge_swarm_worktrees(
    app: &AppHandle,
    folder_path: &str,
    swarm_id: &str,
    verify_command: Option<String>,
) -> AxonResult<SwarmMergeReport> {
    let root = canonicalize_root(Path::new(folder_path))?;
    let mut run = load_swarm_run(&root, swarm_id)?;
    let config = load_project_config(&root)?;

    let mut merged_branches = Vec::new();
    let mut conflicts = Vec::new();

    for task in &run.tasks {
        if let Some(wt_id) = task.worktree_id.as_deref() {
            match merge_worktree_into_workspace(&root, wt_id) {
                Ok(msg) => {
                    merged_branches.push(format!(
                        "{}: {}",
                        task.branch_name.as_deref().unwrap_or(wt_id),
                        msg
                    ));
                }
                Err(err) => {
                    conflicts.push(format!(
                        "{} ({}): {}",
                        task.worker_name,
                        task.branch_name.as_deref().unwrap_or(wt_id),
                        err
                    ));
                }
            }
        }
    }

    let (verify_passed, verify_output) = if let Some(cmd) = verify_command
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        match execute_deterministic_gate(&root, cmd, None, &config.deny_rules, 180).await {
            Ok((passed, _, out)) => (Some(passed), out.chars().take(3000).collect()),
            Err(err) => (Some(false), err.to_string()),
        }
    } else {
        (None, String::new())
    };

    let summary = format!(
        "Merged {} branch(es), {} conflict(s){}.",
        merged_branches.len(),
        conflicts.len(),
        match verify_passed {
            Some(true) => ", verify passed",
            Some(false) => ", verify failed",
            None => "",
        }
    );

    run.merge_summary = Some(summary.clone());
    push_message(&mut run, "Merger", None, "merge", summary.clone());
    save_swarm_run(&root, &run)?;
    let _ = app.emit("axonweft:swarm-updated", &run);

    Ok(SwarmMergeReport {
        swarm_id: swarm_id.to_string(),
        merged_branches,
        conflicts,
        verify_passed,
        verify_output,
        summary,
    })
}

/*
    Convert any SwarmRun into a reusable Visual Canvas FlowGraph so the user
    can inspect, edit, version, or execute it headlessly with `axonweft-cli`.
*/
pub fn export_swarm_to_flow_graph(run: &SwarmRun) -> FlowGraph {
    let mut nodes = Vec::new();
    let mut edges = Vec::new();

    let goal_id = format!("swarm-goal-{}", &run.id);
    nodes.push(FlowNode {
        id: goal_id.clone(),
        node_type: NodeType::Node,
        title: format!("Swarm Goal: {}", run.title),
        tag: "COORDINATOR".to_string(),
        contract: run.goal.clone(),
        x: 60.0,
        y: 160.0,
        inputs: Some(Vec::new()),
        outputs: Some(vec![NodePort {
            id: "out-plan".to_string(),
            label: "Plan".to_string(),
            artifact_type: "plan".to_string(),
        }]),
        file: None,
        files: Vec::new(),
        notes: String::new(),
        accent_color: Some("#4ad8ff".to_string()),
        verify_command: None,
        provider: Some(run.coordinator_provider.clone()),
        model: Some(run.coordinator_model.clone()),
        model_slot: Some("architect".to_string()),
        agent_id: None,
        team_id: run.preset_id.clone(),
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
        run_state: NodeRunState::Idle,
    });

    let merge_id = format!("swarm-merge-{}", &run.id);
    for (idx, task) in run.tasks.iter().enumerate() {
        let nid = format!("swarm-worker-{}", task.id);
        nodes.push(FlowNode {
            id: nid.clone(),
            node_type: NodeType::Node,
            title: task.title.clone(),
            tag: task.worker_name.to_uppercase(),
            contract: task.description.clone(),
            x: 420.0,
            y: 40.0 + (idx as f64) * 210.0,
            inputs: Some(vec![NodePort {
                id: "in-plan".to_string(),
                label: "Goal".to_string(),
                artifact_type: "plan".to_string(),
            }]),
            outputs: Some(vec![NodePort {
                id: "out-diff".to_string(),
                label: "Output".to_string(),
                artifact_type: "diff".to_string(),
            }]),
            file: None,
            files: Vec::new(),
            notes: String::new(),
            accent_color: None,
            verify_command: None,
            provider: Some(task.provider.clone()),
            model: Some(task.model.clone()),
            model_slot: None,
            agent_id: Some(task.persona_id.clone()),
            team_id: run.preset_id.clone(),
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
            run_state: NodeRunState::Idle,
        });
        edges.push(FlowEdge {
            id: format!("e-goal-{}", task.id),
            source: goal_id.clone(),
            source_port: "out-plan".to_string(),
            target: nid.clone(),
            target_port: "in-plan".to_string(),
            max_loops: None,
            condition: None,
        });
        edges.push(FlowEdge {
            id: format!("e-merge-{}", task.id),
            source: nid,
            source_port: "out-diff".to_string(),
            target: merge_id.clone(),
            target_port: "in-workers".to_string(),
            max_loops: None,
            condition: None,
        });
    }

    nodes.push(FlowNode {
        id: merge_id,
        node_type: NodeType::Node,
        title: "Merge & Verify Swarm".to_string(),
        tag: "REVIEW".to_string(),
        contract: "Inspect combined worker changes, run verification tests, and approve merge.".to_string(),
        x: 820.0,
        y: 160.0,
        inputs: Some(vec![NodePort {
            id: "in-workers".to_string(),
            label: "Workers".to_string(),
            artifact_type: "diff".to_string(),
        }]),
        outputs: Some(vec![NodePort {
            id: "out-done".to_string(),
            label: "Merged".to_string(),
            artifact_type: "summary".to_string(),
        }]),
        file: None,
        files: Vec::new(),
        notes: String::new(),
        accent_color: Some("#32d78d".to_string()),
        verify_command: None,
        provider: None,
        model: None,
        model_slot: Some("reviewer".to_string()),
        agent_id: None,
        team_id: run.preset_id.clone(),
        execution_kind: "review".to_string(),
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
        run_state: NodeRunState::Idle,
    });

    FlowGraph {
        schema_version: crate::types::CURRENT_SCHEMA_VERSION.to_string(),
        nodes,
        edges,
        frames: Vec::new(),
        variables: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{GlobalConfig, ProjectConfig};

    #[test]
    fn builds_preset_tasks_and_exports_to_canvas_graph() {
        let personas = built_in_personas();
        assert!(personas.len() >= 6);
        let global = GlobalConfig::default();
        let cfg = ProjectConfig::default();
        let tasks = build_initial_swarm_tasks(
            "Build billing page",
            Some("fullstack-sprint"),
            &[],
            &personas,
            "claude",
            "claude-sonnet-4-6",
            &global,
            &cfg,
        );
        assert_eq!(tasks.len(), 3);
        let run = SwarmRun {
            id: "swarm-test1".to_string(),
            title: "Build billing page".to_string(),
            goal: "Build billing page".to_string(),
            preset_id: Some("fullstack-sprint".to_string()),
            status: "completed".to_string(),
            use_worktrees: true,
            coordinator_provider: "claude".to_string(),
            coordinator_model: "claude-sonnet-4-6".to_string(),
            tasks,
            messages: Vec::new(),
            merge_summary: None,
            created_at: Utc::now().to_rfc3339(),
            updated_at: Utc::now().to_rfc3339(),
        };
        let graph = export_swarm_to_flow_graph(&run);
        assert_eq!(graph.nodes.len(), 5);
        assert_eq!(graph.edges.len(), 6);
    }

    #[test]
    fn roundtrips_custom_teams_in_project_scope() {
        let dir = tempfile::tempdir().expect("tempdir");
        let saved = save_custom_team(
            Some(dir.path()),
            "project",
            CustomTeam {
                id: String::new(),
                name: "Rust Systems Squad".to_string(),
                description: "Builds and audits Rust modules.".to_string(),
                color: "#38bdf8".to_string(),
                agent_ids: vec!["architect".to_string(), "backend".to_string(), "qa".to_string()],
                shared_instructions: "Zero unwrap in production code.".to_string(),
                default_provider: Some("claude".to_string()),
                default_model: Some("claude-sonnet-4-6".to_string()),
                use_worktrees: true,
                verify_command: Some("cargo test".to_string()),
                scope: "project".to_string(),
                built_in: false,
            },
        )
        .expect("save custom team");
        assert!(!saved.id.is_empty());
        assert_eq!(saved.scope, "project");
        let listed = list_custom_teams(Some(dir.path())).expect("list custom teams");
        assert!(listed.iter().any(|t| t.id == saved.id && t.name == "Rust Systems Squad"));
        let after_del = delete_custom_team(Some(dir.path()), &saved.id).expect("delete custom team");
        assert!(!after_del.iter().any(|t| t.id == saved.id));
    }
}
