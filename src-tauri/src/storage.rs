use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use crate::compiler::compile_graph;
use crate::error::{AxonError, AxonResult};
use crate::process::run_probe_command;
use crate::security::{app_config_dir, canonicalize_inside_root, canonicalize_root};
use crate::types::{
    ChatMessage, ChatSession, CompiledSpec, FlowContinuationState, FlowGraph, GlobalConfig,
    InFlightChatTurn, NodeRunState, ProjectConfig, RunRecord, SnapshotMeta, TurnInterruption,
    TurnRevertResult, WindowBoundsState, WorkflowCanvas, CURRENT_SCHEMA_VERSION,
};

const AXONWEFT_DIR: &str = ".axonweft";
const GRAPH_FILE: &str = "graph.json";
const WORKFLOWS_DIR: &str = "workflows";
const WORKFLOWS_INDEX_FILE: &str = "index.json";
const PROJECT_FILE: &str = "project.json";
const CHAT_FILE: &str = "chat.jsonl";
const SESSIONS_FILE: &str = "sessions.json";
const SPEC_FILE: &str = "spec.md";
const RUNS_FILE: &str = "runs.jsonl";
const FLOW_CONTINUATION_FILE: &str = "flow_continuation.json";
const CHAT_INFLIGHT_FILE: &str = "chat_turn_inflight.json";
const LOCK_FILE: &str = ".lock";
const SNAPSHOTS_DIR: &str = "snapshots";
const TURN_CHECKPOINTS_DIR: &str = "turn_checkpoints";
const TURN_BLOBS_DIR: &str = "blobs";
const MAX_CHECKPOINT_BLOB_BYTES: u64 = 2 * 1024 * 1024;
const MAX_CHECKPOINT_FILES: usize = 50_000;
const MAX_RETAINED_TURN_CHECKPOINTS: usize = 40;
const GLOBAL_CONFIG_FILE: &str = "config.json";
const WINDOW_STATE_FILE: &str = "window_state.json";
const UI_SESSIONS_FILE: &str = "ui_sessions.json";
const MAX_SAVED_UI_SESSIONS: usize = 30;

static WINDOW_STATE_LOCK: Mutex<()> = Mutex::new(());
static UI_SESSIONS_LOCK: Mutex<()> = Mutex::new(());

/*
    Atomically write bytes via a sibling temporary file, fsync to disk, and rename
    so crashes or power loss never produce truncated JSON or spec files.
*/
pub fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> AxonResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }

    let tmp_name = format!(
        ".{}.{}.tmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("axonweft"),
        Uuid::new_v4()
    );
    let tmp_path = path.with_file_name(tmp_name);

    let write_res = (|| -> AxonResult<()> {
        let mut file = File::create(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    #[cfg(windows)]
    {
        if path.exists() {
            let backup = path.with_file_name(format!(
                ".{}.{}.bak",
                path.file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("axonweft"),
                Uuid::new_v4()
            ));
            fs::rename(path, &backup)?;
            if let Err(err) = fs::rename(&tmp_path, path) {
                let _ = fs::rename(&backup, path);
                let _ = fs::remove_file(&tmp_path);
                return Err(err.into());
            }
            let _ = fs::remove_file(&backup);
            return Ok(());
        }
    }

    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }
    Ok(())
}

pub fn axonweft_dir(root: &Path) -> PathBuf {
    root.join(AXONWEFT_DIR)
}

pub fn ensure_axonweft_dir(root: &Path) -> AxonResult<PathBuf> {
    let canonical = canonicalize_root(root)?;
    let dir = axonweft_dir(&canonical);
    fs::create_dir_all(dir.join(SNAPSHOTS_DIR))?;
    Ok(dir)
}

pub fn load_global_config() -> AxonResult<GlobalConfig> {
    let path = app_config_dir()?.join(GLOBAL_CONFIG_FILE);
    if !path.exists() {
        return Ok(GlobalConfig::default());
    }
    let raw = fs::read_to_string(&path)?;
    let mut parsed: GlobalConfig = serde_json::from_str(&raw).unwrap_or_default();
    if parsed.schema_version != CURRENT_SCHEMA_VERSION {
        parsed.schema_version = CURRENT_SCHEMA_VERSION.to_string();
        let _ = save_global_config(&parsed);
    }
    Ok(parsed)
}

pub fn save_global_config(config: &GlobalConfig) -> AxonResult<()> {
    let path = app_config_dir()?.join(GLOBAL_CONFIG_FILE);
    let bytes = serde_json::to_vec_pretty(config)?;
    atomic_write_bytes(&path, &bytes)
}

pub fn record_recent_folder(root: &Path) -> AxonResult<GlobalConfig> {
    let canonical = canonicalize_root(root)?;
    let key = canonical.to_string_lossy().to_string();
    let mut config = load_global_config()?;
    config.recent_folders.retain(|existing| existing != &key);
    config.recent_folders.insert(0, key.clone());
    config.recent_folders.truncate(10);
    config.last_open_folder = Some(key);
    save_global_config(&config)?;
    Ok(config)
}

/*
    Persist native OS window size, position, and maximized state in a dedicated
    file isolated from config.json so resize/move events never race with
    frontend update_global_config writes.
*/
pub fn load_window_state() -> Option<WindowBoundsState> {
    let _guard = WINDOW_STATE_LOCK.lock().ok()?;
    let path = app_config_dir().ok()?.join(WINDOW_STATE_FILE);
    let raw = fs::read_to_string(&path).ok()?;
    let parsed: WindowBoundsState = serde_json::from_str(&raw).ok()?;
    if parsed.width < 320 || parsed.height < 240 {
        return None;
    }
    Some(parsed)
}

pub fn save_window_state(bounds: &WindowBoundsState) -> AxonResult<()> {
    let _guard = WINDOW_STATE_LOCK.lock().map_err(|_| {
        AxonError::InvalidInput("Window state lock poisoned".to_string())
    })?;
    let path = app_config_dir()?.join(WINDOW_STATE_FILE);
    let bytes = serde_json::to_vec_pretty(bounds)?;
    atomic_write_bytes(&path, &bytes)
}

/*
    Verify that a restored window rectangle has a reachable titlebar/body area
    on at least one currently connected monitor so an unplugged display never
    strands Axonweft off-screen.
*/
pub fn is_window_rect_visible_on_monitors(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    monitors: &[(i32, i32, u32, u32)],
) -> bool {
    if monitors.is_empty() {
        return true;
    }
    let x1 = x as i64;
    let y1 = y as i64;
    let x2 = x1 + width as i64;
    let y2 = y1 + height as i64;
    for &(mx, my, mw, mh) in monitors {
        let mx1 = mx as i64;
        let my1 = my as i64;
        let mx2 = mx1 + mw as i64;
        let my2 = my1 + mh as i64;
        let overlap_x = x2.min(mx2) - x1.max(mx1);
        let overlap_y = y2.min(my2) - y1.max(my1);
        if overlap_x >= 120 && overlap_y >= 60 && y1 >= my1 - 16 && y1 < my2 - 48 {
            return true;
        }
    }
    false
}

fn normalize_ui_session_key(folder_path: &str) -> String {
    let normalized = folder_path
        .trim()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_string();
    #[cfg(windows)]
    {
        normalized.to_lowercase()
    }
    #[cfg(not(windows))]
    {
        normalized
    }
}

pub fn load_workspace_ui_session(folder_path: &str) -> Option<serde_json::Value> {
    let key = normalize_ui_session_key(folder_path);
    if key.is_empty() {
        return None;
    }
    let _guard = UI_SESSIONS_LOCK.lock().ok()?;
    let path = app_config_dir().ok()?.join(UI_SESSIONS_FILE);
    let raw = fs::read_to_string(&path).ok()?;
    let map: BTreeMap<String, serde_json::Value> = serde_json::from_str(&raw).ok()?;
    map.get(&key).cloned()
}

pub fn save_workspace_ui_session(folder_path: &str, session: serde_json::Value) -> AxonResult<()> {
    let key = normalize_ui_session_key(folder_path);
    if key.is_empty() {
        return Ok(());
    }
    let _guard = UI_SESSIONS_LOCK.lock().map_err(|_| {
        AxonError::InvalidInput("UI session lock poisoned".to_string())
    })?;
    let path = app_config_dir()?.join(UI_SESSIONS_FILE);
    let mut map: BTreeMap<String, serde_json::Value> = fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    map.insert(key, session);
    if map.len() > MAX_SAVED_UI_SESSIONS {
        let mut by_age: Vec<(String, String)> = map
            .iter()
            .map(|(k, v)| {
                let ts = v
                    .get("updatedAt")
                    .and_then(|t| t.as_str())
                    .unwrap_or("")
                    .to_string();
                (ts, k.clone())
            })
            .collect();
        by_age.sort();
        let excess = map.len() - MAX_SAVED_UI_SESSIONS;
        for (_, old_key) in by_age.into_iter().take(excess) {
            map.remove(&old_key);
        }
    }
    let bytes = serde_json::to_vec_pretty(&map)?;
    atomic_write_bytes(&path, &bytes)
}

pub fn load_graph(root: &Path) -> AxonResult<FlowGraph> {
    let dir = axonweft_dir(&canonicalize_root(root)?);
    let path = dir.join(GRAPH_FILE);
    if !path.exists() {
        return Ok(FlowGraph::default());
    }

    let raw = fs::read_to_string(&path)?;
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        quarantine_corrupt_file(&dir, GRAPH_FILE, &raw);
        return Ok(FlowGraph::default());
    };
    let _ = migrate_json_if_needed(&dir, GRAPH_FILE, &mut value);
    match serde_json::from_value::<FlowGraph>(value) {
        Ok(mut graph) => {
            migrate_legacy_graph_providers(&mut graph);
            Ok(graph)
        }
        Err(_) => {
            quarantine_corrupt_file(&dir, GRAPH_FILE, &raw);
            Ok(FlowGraph::default())
        }
    }
}

fn migrate_legacy_graph_providers(graph: &mut FlowGraph) {
    for node in &mut graph.nodes {
        if node.provider.as_deref() == Some("gemini") {
            node.provider = Some("antigravity".to_string());
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowsIndex {
    active_workflow_id: String,
    order: Vec<String>,
}

fn sanitize_workflow_id(id: &str) -> String {
    let cleaned: String = id
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        .collect();
    if cleaned.is_empty() {
        format!("wf-{}", &Uuid::new_v4().simple().to_string()[..8])
    } else {
        cleaned
    }
}

/*
    Load all named Canvas workflows from .axonweft/workflows/, automatically
    migrating legacy .axonweft/graph.json as "Main Workflow" on first load.
*/
pub fn load_workflows(root: &Path) -> AxonResult<(Vec<WorkflowCanvas>, String)> {
    let canonical = canonicalize_root(root)?;
    let wf_dir = axonweft_dir(&canonical).join(WORKFLOWS_DIR);
    let index_path = wf_dir.join(WORKFLOWS_INDEX_FILE);

    if index_path.is_file() {
        if let Ok(raw_idx) = fs::read_to_string(&index_path) {
            if let Ok(idx) = serde_json::from_str::<WorkflowsIndex>(&raw_idx) {
                let mut workflows = Vec::new();
                for id in &idx.order {
                    let clean_id = sanitize_workflow_id(id);
                    let wf_path = wf_dir.join(format!("{clean_id}.json"));
                    if let Ok(raw_wf) = fs::read_to_string(&wf_path) {
                        if let Ok(mut wf) = serde_json::from_str::<WorkflowCanvas>(&raw_wf) {
                            migrate_legacy_graph_providers(&mut wf.graph);
                            workflows.push(wf);
                        }
                    }
                }
                if !workflows.is_empty() {
                    let active_id = if workflows.iter().any(|w| w.id == idx.active_workflow_id) {
                        idx.active_workflow_id
                    } else {
                        workflows[0].id.clone()
                    };
                    return Ok((workflows, active_id));
                }
            }
        }
    }

    let legacy_graph = load_graph(&canonical)?;
    let now = Utc::now().to_rfc3339();
    let main_wf = WorkflowCanvas {
        id: "wf-main".to_string(),
        name: "Main Workflow".to_string(),
        description: String::new(),
        created_at: now.clone(),
        updated_at: now,
        graph: legacy_graph,
    };
    let workflows = vec![main_wf];
    let _ = save_workflows(&canonical, &workflows, "wf-main");
    Ok((workflows, "wf-main".to_string()))
}

/*
    Atomically persist all named Canvas workflows under .axonweft/workflows/ and
    sync the active workflow's graph and compiled specification to graph.json and
    spec.md for backward compatibility.
*/
pub fn save_workflows(
    root: &Path,
    workflows: &[WorkflowCanvas],
    active_id: &str,
) -> AxonResult<CompiledSpec> {
    let canonical = canonicalize_root(root)?;
    let dir = ensure_axonweft_dir(&canonical)?;
    let wf_dir = dir.join(WORKFLOWS_DIR);
    fs::create_dir_all(&wf_dir)?;

    let effective_workflows: Vec<WorkflowCanvas> = if workflows.is_empty() {
        let now = Utc::now().to_rfc3339();
        vec![WorkflowCanvas {
            id: "wf-main".to_string(),
            name: "Main Workflow".to_string(),
            description: String::new(),
            created_at: now.clone(),
            updated_at: now,
            graph: FlowGraph::default(),
        }]
    } else {
        workflows
            .iter()
            .map(|wf| {
                let mut cloned = wf.clone();
                cloned.id = sanitize_workflow_id(&wf.id);
                migrate_legacy_graph_providers(&mut cloned.graph);
                cloned
            })
            .collect()
    };

    let resolved_active_id = if effective_workflows.iter().any(|w| w.id == active_id) {
        active_id.to_string()
    } else {
        effective_workflows[0].id.clone()
    };

    let mut keep_files: HashSet<String> = HashSet::new();
    keep_files.insert(WORKFLOWS_INDEX_FILE.to_string());
    let mut order = Vec::with_capacity(effective_workflows.len());

    for wf in &effective_workflows {
        let fname = format!("{}.json", wf.id);
        keep_files.insert(fname.clone());
        order.push(wf.id.clone());
        let bytes = serde_json::to_vec_pretty(wf)?;
        atomic_write_bytes(&wf_dir.join(&fname), &bytes)?;
    }

    let index = WorkflowsIndex {
        active_workflow_id: resolved_active_id.clone(),
        order,
    };
    let index_bytes = serde_json::to_vec_pretty(&index)?;
    atomic_write_bytes(&wf_dir.join(WORKFLOWS_INDEX_FILE), &index_bytes)?;

    if let Ok(entries) = fs::read_dir(&wf_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    if name.ends_with(".json") && !keep_files.contains(name) {
                        let _ = fs::remove_file(path);
                    }
                }
            }
        }
    }

    let active_graph = effective_workflows
        .iter()
        .find(|w| w.id == resolved_active_id)
        .map(|w| &w.graph)
        .unwrap_or(&effective_workflows[0].graph);

    save_graph(&canonical, active_graph)?;
    let folder_name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace");
    Ok(compile_graph(folder_name, active_graph))
}

pub fn save_graph(root: &Path, graph: &FlowGraph) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let bytes = serde_json::to_vec_pretty(graph)?;
    atomic_write_bytes(&dir.join(GRAPH_FILE), &bytes)?;

    let folder_name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace");
    let compiled = compile_graph(folder_name, graph);
    atomic_write_bytes(&dir.join(SPEC_FILE), compiled.markdown.as_bytes())?;
    Ok(())
}

pub fn load_project_config(root: &Path) -> AxonResult<ProjectConfig> {
    let dir = axonweft_dir(&canonicalize_root(root)?);
    let path = dir.join(PROJECT_FILE);
    if !path.exists() {
        return Ok(ProjectConfig::default());
    }

    let raw = fs::read_to_string(&path)?;
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        quarantine_corrupt_file(&dir, PROJECT_FILE, &raw);
        return Ok(ProjectConfig::default());
    };
    let _ = migrate_json_if_needed(&dir, PROJECT_FILE, &mut value);
    match serde_json::from_value::<ProjectConfig>(value) {
        Ok(mut config) => {
            if config.default_provider == "gemini" {
                config.default_provider = "antigravity".to_string();
                let _ = save_project_config(root, &config);
            }
            Ok(config)
        }
        Err(_) => {
            quarantine_corrupt_file(&dir, PROJECT_FILE, &raw);
            Ok(ProjectConfig::default())
        }
    }
}

fn quarantine_corrupt_file(axon_dir: &Path, filename: &str, raw: &str) {
    let backup_dir = axon_dir.join(SNAPSHOTS_DIR);
    let _ = fs::create_dir_all(&backup_dir);
    let backup_name = format!("corrupt-{}-{filename}.bak", Utc::now().timestamp());
    let _ = atomic_write_bytes(&backup_dir.join(backup_name), raw.as_bytes());
}

pub fn save_project_config(root: &Path, config: &ProjectConfig) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let bytes = serde_json::to_vec_pretty(config)?;
    atomic_write_bytes(&dir.join(PROJECT_FILE), &bytes)
}

fn migrate_json_if_needed(
    axon_dir: &Path,
    filename: &str,
    value: &mut serde_json::Value,
) -> AxonResult<()> {
    let existing_version = value
        .get("schemaVersion")
        .and_then(|v| v.as_str())
        .unwrap_or("0.0");

    if existing_version == CURRENT_SCHEMA_VERSION {
        return Ok(());
    }

    let backup_dir = axon_dir.join(SNAPSHOTS_DIR);
    fs::create_dir_all(&backup_dir)?;
    let backup_name = format!(
        "pre-migration-{}-{}-{filename}",
        existing_version.replace('.', "_"),
        Utc::now().timestamp()
    );
    let backup_bytes = serde_json::to_vec_pretty(value)?;
    let _ = atomic_write_bytes(&backup_dir.join(backup_name), &backup_bytes);

    if let Some(map) = value.as_object_mut() {
        map.insert(
            "schemaVersion".to_string(),
            serde_json::Value::String(CURRENT_SCHEMA_VERSION.to_string()),
        );
    }
    Ok(())
}

pub fn load_chat_messages(root: &Path) -> AxonResult<Vec<ChatMessage>> {
    let path = axonweft_dir(&canonicalize_root(root)?).join(CHAT_FILE);
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path)?;
    let mut messages = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(msg) = serde_json::from_str::<ChatMessage>(trimmed) {
            messages.push(msg);
        }
    }
    Ok(messages)
}

pub fn append_chat_message(root: &Path, message: &ChatMessage) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let path = dir.join(CHAT_FILE);
    let mut line = serde_json::to_string(message)?;
    line.push('\n');

    let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
    file.write_all(line.as_bytes())?;
    file.flush()?;
    Ok(())
}

pub fn rewrite_chat_messages(root: &Path, messages: &[ChatMessage]) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let mut buf = String::new();
    for message in messages {
        buf.push_str(&serde_json::to_string(message)?);
        buf.push('\n');
    }
    atomic_write_bytes(&dir.join(CHAT_FILE), buf.as_bytes())
}

fn default_chat_session(
    messages: Vec<ChatMessage>,
    session_ids: std::collections::HashMap<String, String>,
) -> ChatSession {
    let now = Utc::now().to_rfc3339();
    ChatSession {
        id: format!("chat-{}", Uuid::new_v4()),
        title: "Chat 1".to_string(),
        created_at: now.clone(),
        updated_at: now,
        messages,
        session_ids,
        tagged_skills: Vec::new(),
        tagged_files: Vec::new(),
        tagged_node_ids: Vec::new(),
        tagged_workflows: Vec::new(),
        pinned_agents: Vec::new(),
        context_used: 0,
        context_size: 0,
        session_input_tokens: 0,
        session_output_tokens: 0,
        session_cost_usd: 0.0,
        turns: 0,
        rate_limit_status: None,
        rate_limit_utilization: None,
        rate_limit_resets_at: None,
        rate_limit_type: None,
        five_hour_utilization: None,
        five_hour_resets_at: None,
        weekly_utilization: None,
        weekly_resets_at: None,
        last_provider: None,
        last_model: None,
        active_agent_id: None,
        active_team_id: None,
        selected_agent_ids: Vec::new(),
        selected_team_ids: Vec::new(),
    }
}

/*
    Load persisted multi-tab chat sessions from .axonweft/sessions.json,
    migrating any legacy chat.jsonl history into the first session cleanly.
*/
pub fn load_chat_sessions(root: &Path) -> AxonResult<Vec<ChatSession>> {
    let dir = axonweft_dir(&canonicalize_root(root)?);
    let path = dir.join(SESSIONS_FILE);
    if path.exists() {
        let raw = fs::read_to_string(&path)?;
        match serde_json::from_str::<Vec<ChatSession>>(&raw) {
            Ok(sessions) if !sessions.is_empty() => return Ok(sessions),
            Ok(_) => {}
            Err(_) => {
                quarantine_corrupt_file(&dir, SESSIONS_FILE, &raw);
            }
        }
    }

    let legacy_messages = load_chat_messages(root).unwrap_or_default();
    let legacy_ids = load_project_config(root)
        .map(|c| c.session_ids)
        .unwrap_or_default();
    Ok(vec![default_chat_session(legacy_messages, legacy_ids)])
}

pub fn save_chat_sessions(root: &Path, sessions: &[ChatSession]) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let bytes = serde_json::to_vec_pretty(sessions)?;
    atomic_write_bytes(&dir.join(SESSIONS_FILE), &bytes)?;
    if let Some(first) = sessions.first() {
        let _ = rewrite_chat_messages(root, &first.messages);
    }
    Ok(())
}

/*
    Reset the workspace to a clean empty graph and empty chat sessions while
    preserving snapshots and project provider settings.
*/
pub fn reset_workspace_clean(root: &Path) -> AxonResult<FlowGraph> {
    let empty = FlowGraph::default();
    save_graph(root, &empty)?;
    rewrite_chat_messages(root, &[])?;
    let fresh = vec![default_chat_session(Vec::new(), std::collections::HashMap::new())];
    save_chat_sessions(root, &fresh)?;
    let mut config = load_project_config(root)?;
    config.session_ids.clear();
    save_project_config(root, &config)?;
    let _ = clear_flow_continuation(root);
    let _ = clear_inflight_chat_turn(root);
    Ok(empty)
}

pub fn save_flow_continuation(root: &Path, state: &FlowContinuationState) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let bytes = serde_json::to_vec_pretty(state)?;
    atomic_write_bytes(&dir.join(FLOW_CONTINUATION_FILE), &bytes)
}

pub fn load_flow_continuation(root: &Path) -> AxonResult<Option<FlowContinuationState>> {
    let dir = axonweft_dir(&canonicalize_root(root)?);
    let path = dir.join(FLOW_CONTINUATION_FILE);
    if !path.is_file() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path)?;
    match serde_json::from_str::<FlowContinuationState>(&raw) {
        Ok(state) => Ok(Some(state)),
        Err(_) => {
            quarantine_corrupt_file(&dir, FLOW_CONTINUATION_FILE, &raw);
            let _ = fs::remove_file(&path);
            Ok(None)
        }
    }
}

pub fn clear_flow_continuation(root: &Path) -> AxonResult<()> {
    let path = axonweft_dir(&canonicalize_root(root)?).join(FLOW_CONTINUATION_FILE);
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    Ok(())
}

pub fn save_inflight_chat_turn(root: &Path, state: &InFlightChatTurn) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let bytes = serde_json::to_vec_pretty(state)?;
    atomic_write_bytes(&dir.join(CHAT_INFLIGHT_FILE), &bytes)
}

pub fn load_inflight_chat_turn(root: &Path) -> AxonResult<Option<InFlightChatTurn>> {
    let dir = axonweft_dir(&canonicalize_root(root)?);
    let path = dir.join(CHAT_INFLIGHT_FILE);
    if !path.is_file() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path)?;
    match serde_json::from_str::<InFlightChatTurn>(&raw) {
        Ok(state) => Ok(Some(state)),
        Err(_) => {
            let _ = fs::remove_file(&path);
            Ok(None)
        }
    }
}

pub fn clear_inflight_chat_turn(root: &Path) -> AxonResult<()> {
    let path = axonweft_dir(&canonicalize_root(root)?).join(CHAT_INFLIGHT_FILE);
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    Ok(())
}

/*
    Detect unfinished workflows or in-flight chat turns left behind after a
    sudden power outage or unexpected exit, transition them into resumable
    continuation states, and restore completed node indicators on the Canvas.
*/
pub fn reconcile_interrupted_state_on_open(
    root: &Path,
    is_running_in_process: bool,
    workflows: &mut [WorkflowCanvas],
    active_workflow_id: &str,
    chat_sessions: &mut [ChatSession],
    config: &ProjectConfig,
) -> Option<FlowContinuationState> {
    let mut flow_cont = load_flow_continuation(root).ok().flatten();
    if let Some(ref mut fc) = flow_cont {
        if fc.status == "running" && !is_running_in_process {
            fc.status = "paused".to_string();
            fc.reason_kind = "power_loss".to_string();
            fc.detail = "Workflow execution was interrupted by sudden power loss or unexpected exit. Completed stages and handoff context are preserved.".to_string();
            fc.updated_at = Utc::now().to_rfc3339();
            let _ = save_flow_continuation(root, fc);
        }

        let target_wf_idx = workflows
            .iter()
            .position(|w| w.id == fc.workflow_id)
            .or_else(|| workflows.iter().position(|w| w.id == active_workflow_id))
            .or_else(|| (!workflows.is_empty()).then_some(0));

        if let Some(idx) = target_wf_idx {
            let done_set: HashSet<&str> = fc.completed_node_ids.iter().map(String::as_str).collect();
            for node in &mut workflows[idx].graph.nodes {
                if done_set.contains(node.id.as_str()) {
                    node.run_state = NodeRunState::Verified;
                } else if fc.interrupted_node_id.as_deref() == Some(node.id.as_str()) {
                    node.run_state = if fc.reason_kind == "canceled" {
                        NodeRunState::Canceled
                    } else {
                        NodeRunState::Failed
                    };
                }
            }
        }
    }

    if !is_running_in_process {
        let inflight = load_inflight_chat_turn(root).ok().flatten();
        let mut sessions_modified = false;

        for sess in chat_sessions.iter_mut() {
            let needs_recovery = sess
                .messages
                .last()
                .is_some_and(|m| m.role == "user" && !m.text.trim().is_empty());
            if !needs_recovery {
                continue;
            }
            let matching_inflight = inflight.as_ref().filter(|inf| {
                inf.session_id
                    .as_deref()
                    .map(|sid| sid == sess.id)
                    .unwrap_or_else(|| {
                        sess.messages
                            .last()
                            .is_some_and(|m| m.text.trim() == inf.user_prompt.trim())
                    })
            });

            let provider = matching_inflight
                .map(|i| i.provider.clone())
                .or_else(|| sess.last_provider.clone())
                .unwrap_or_else(|| config.default_provider.clone());
            let model = matching_inflight
                .map(|i| i.model.clone())
                .or_else(|| sess.last_model.clone())
                .filter(|m| !m.trim().is_empty())
                .unwrap_or_else(|| {
                    if config.default_model.trim().is_empty() {
                        "default".to_string()
                    } else {
                        config.default_model.clone()
                    }
                });
            let partial_text = matching_inflight
                .map(|i| i.partial_text.clone())
                .unwrap_or_default();
            let thinking_text = matching_inflight
                .map(|i| i.thinking_text.clone())
                .filter(|t| !t.trim().is_empty());
            let steps = matching_inflight
                .map(|i| {
                    i.activity_steps
                        .iter()
                        .map(|s| {
                            let mut cloned = s.clone();
                            if cloned.status == "running" {
                                cloned.status = "canceled".to_string();
                            }
                            cloned
                        })
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            let had_partial = !partial_text.trim().is_empty() || !steps.is_empty();
            let recovered = ChatMessage {
                id: format!("recovered-{}", Uuid::new_v4()),
                timestamp: Utc::now().to_rfc3339(),
                role: "assistant".to_string(),
                text: partial_text,
                meta: Some(format!("{provider} / {model} (Interrupted)")),
                scope_node_title: sess.messages.last().and_then(|m| m.scope_node_title.clone()),
                attachments: Vec::new(),
                thinking_text,
                activity_summary: if steps.is_empty() {
                    None
                } else {
                    Some(format!("{} tool calls before interruption", steps.len()))
                },
                activity_steps: steps,
                segments: Vec::new(),
                checkpoint_id: None,
                interrupted: Some(TurnInterruption {
                    kind: "power_loss".to_string(),
                    provider,
                    model,
                    detail: "Turn was interrupted before completion (power loss or unexpected exit). Click Continue to resume from the current workspace state, or switch to another model.".to_string(),
                    resets_at: None,
                    had_partial_output: had_partial,
                    is_flow_run: false,
                }),
                duration_ms: None,
                diff: None,
                flow_patch: None,
                verification_badge: None,
                clarify_prompt: None,
                impact_report: None,
            };
            sess.messages.push(recovered);
            sess.updated_at = Utc::now().to_rfc3339();
            sessions_modified = true;
        }

        if sessions_modified {
            let _ = save_chat_sessions(root, chat_sessions);
        }
        if inflight.is_some() {
            let _ = clear_inflight_chat_turn(root);
        }
    }

    flow_cont
}

pub fn load_run_records(root: &Path) -> AxonResult<Vec<RunRecord>> {
    let path = axonweft_dir(&canonicalize_root(root)?).join(RUNS_FILE);
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path)?;
    let mut runs = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(record) = serde_json::from_str::<RunRecord>(trimmed) {
            runs.push(record);
        }
    }
    runs.reverse();
    Ok(runs)
}

pub fn append_run_record(root: &Path, record: &RunRecord) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let path = dir.join(RUNS_FILE);
    let mut line = serde_json::to_string(record)?;
    line.push('\n');

    let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
    file.write_all(line.as_bytes())?;
    file.flush()?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotPayload {
    meta: SnapshotMeta,
    graph: FlowGraph,
    #[serde(default)]
    backup_files: Vec<(String, String)>,
}

pub fn create_snapshot(root: &Path, label: &str, graph: &FlowGraph) -> AxonResult<SnapshotMeta> {
    let dir = ensure_axonweft_dir(root)?;
    let folder_name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace");
    let spec = compile_graph(folder_name, graph);
    let git_ref = capture_git_checkpoint(root);
    let backup_files = if git_ref.is_none() {
        capture_attached_file_backups(root, graph)
    } else {
        Vec::new()
    };

    let id = format!("snap-{}", Utc::now().format("%Y%m%d-%H%M%S-%3f"));
    let meta = SnapshotMeta {
        id: id.clone(),
        timestamp: Utc::now().to_rfc3339(),
        label: label.to_string(),
        spec_hash: spec.hash,
        node_count: graph.nodes.len(),
        git_ref,
    };

    let payload = SnapshotPayload {
        meta: meta.clone(),
        graph: graph.clone(),
        backup_files,
    };
    let bytes = serde_json::to_vec_pretty(&payload)?;
    atomic_write_bytes(&dir.join(SNAPSHOTS_DIR).join(format!("{id}.json")), &bytes)?;
    Ok(meta)
}

pub fn list_snapshots(root: &Path) -> AxonResult<Vec<SnapshotMeta>> {
    let snap_dir = axonweft_dir(&canonicalize_root(root)?).join(SNAPSHOTS_DIR);
    if !snap_dir.exists() {
        return Ok(Vec::new());
    }

    let mut items = Vec::new();
    for entry in fs::read_dir(snap_dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(payload) = serde_json::from_str::<SnapshotPayload>(&raw) {
                items.push(payload.meta);
            }
        }
    }
    items.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
    Ok(items)
}

pub fn restore_snapshot(root: &Path, snapshot_id: &str) -> AxonResult<(FlowGraph, String)> {
    let snap_path = axonweft_dir(&canonicalize_root(root)?)
        .join(SNAPSHOTS_DIR)
        .join(format!("{snapshot_id}.json"));
    let safe_path = canonicalize_inside_root(root, &snap_path)?;
    if !safe_path.exists() {
        return Err(AxonError::NotFound(format!("Snapshot {snapshot_id}")));
    }

    let raw = fs::read_to_string(&safe_path)?;
    let payload: SnapshotPayload = serde_json::from_str(&raw)?;
    save_graph(root, &payload.graph)?;

    let mut note = format!("Restored graph checkpoint {}", payload.meta.id);
    if let Some(git_ref) = payload.meta.git_ref.as_deref() {
        let checkout = run_probe_command("git", &["checkout", git_ref, "--", "."], Some(root), 8);
        if checkout.is_ok_and(|out| out.success) {
            note.push_str(&format!(" and git working tree ({})", &git_ref[..git_ref.len().min(8)]));
        }
    } else if !payload.backup_files.is_empty() {
        let mut restored_files = 0usize;
        for (rel_path, content) in &payload.backup_files {
            if let Ok(target) = canonicalize_inside_root(root, Path::new(rel_path)) {
                if atomic_write_bytes(&target, content.as_bytes()).is_ok() {
                    restored_files += 1;
                }
            }
        }
        if restored_files > 0 {
            note.push_str(&format!(" and {restored_files} backed-up files"));
        }
    }

    Ok((payload.graph, note))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TurnCheckpointManifest {
    id: String,
    timestamp: String,
    graph: FlowGraph,
    #[serde(default)]
    workflows: Vec<WorkflowCanvas>,
    #[serde(default)]
    active_workflow_id: String,
    files: BTreeMap<String, String>,
    #[serde(default)]
    large_files: Vec<String>,
    #[serde(default)]
    git_stash_ref: Option<String>,
}

fn is_ignored_checkpoint_dir(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        ".axonweft"
            | ".git"
            | "node_modules"
            | "target"
            | "dist"
            | "build"
            | ".next"
            | ".turbo"
            | ".venv"
            | "venv"
            | "__pycache__"
            | ".cache"
    )
}

fn collect_workspace_rel_files(root: &Path, dir: &Path, out: &mut Vec<String>) {
    if out.len() >= MAX_CHECKPOINT_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_CHECKPOINT_FILES {
            break;
        }
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        let path = entry.path();
        if ft.is_dir() {
            if is_ignored_checkpoint_dir(&name_str) {
                continue;
            }
            collect_workspace_rel_files(root, &path, out);
        } else if ft.is_file() {
            if let Ok(rel) = path.strip_prefix(root) {
                let normalized = rel.to_string_lossy().replace('\\', "/");
                if !normalized.is_empty() {
                    out.push(normalized);
                }
            }
        }
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/*
    Capture a content-addressed pre-turn workspace checkpoint (files + Canvas
    graph) under .axonweft/turn_checkpoints so reverting a chat turn can undo
    file edits, restore deleted files, and remove files created during that turn.
*/
pub fn create_turn_checkpoint(root: &Path, graph: &FlowGraph) -> AxonResult<String> {
    let canonical = canonicalize_root(root)?;
    let cp_dir = ensure_axonweft_dir(&canonical)?.join(TURN_CHECKPOINTS_DIR);
    let blobs_dir = cp_dir.join(TURN_BLOBS_DIR);
    fs::create_dir_all(&blobs_dir)?;

    let mut rel_files = Vec::new();
    collect_workspace_rel_files(&canonical, &canonical, &mut rel_files);

    let mut files: BTreeMap<String, String> = BTreeMap::new();
    let mut large_files: Vec<String> = Vec::new();

    for rel in rel_files {
        let abs = canonical.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        let Ok(meta) = fs::metadata(&abs) else {
            continue;
        };
        if meta.len() > MAX_CHECKPOINT_BLOB_BYTES {
            large_files.push(rel);
            continue;
        }
        let Ok(bytes) = fs::read(&abs) else {
            continue;
        };
        let hash = sha256_hex(&bytes);
        let blob_path = blobs_dir.join(&hash);
        if !blob_path.exists() {
            let _ = atomic_write_bytes(&blob_path, &bytes);
        }
        files.insert(rel, hash);
    }

    let git_stash_ref = capture_git_checkpoint(&canonical);
    let (workflows, active_workflow_id) = load_workflows(&canonical).unwrap_or_default();
    let short_id = Uuid::new_v4().simple().to_string();
    let id = format!(
        "turncp-{}-{}",
        Utc::now().format("%Y%m%d%H%M%S"),
        &short_id[..8]
    );
    let manifest = TurnCheckpointManifest {
        id: id.clone(),
        timestamp: Utc::now().to_rfc3339(),
        graph: graph.clone(),
        workflows,
        active_workflow_id,
        files,
        large_files,
        git_stash_ref,
    };
    let bytes = serde_json::to_vec(&manifest)?;
    atomic_write_bytes(&cp_dir.join(format!("{id}.json")), &bytes)?;
    prune_old_turn_checkpoints(&cp_dir);
    Ok(id)
}

fn prune_old_turn_checkpoints(cp_dir: &Path) {
    let Ok(entries) = fs::read_dir(cp_dir) else {
        return;
    };
    let mut manifests: Vec<(String, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            if !path.is_file() {
                return None;
            }
            let name = path.file_name()?.to_str()?.to_string();
            if name.starts_with("turncp-") && name.ends_with(".json") {
                Some((name, path))
            } else {
                None
            }
        })
        .collect();
    if manifests.len() <= MAX_RETAINED_TURN_CHECKPOINTS {
        return;
    }
    manifests.sort_by(|a, b| a.0.cmp(&b.0));
    let remove_count = manifests.len().saturating_sub(MAX_RETAINED_TURN_CHECKPOINTS);
    for (_, path) in manifests.into_iter().take(remove_count) {
        let _ = fs::remove_file(path);
    }
}

/*
    Restore the workspace files and Canvas graph to the exact pre-turn state
    recorded in a turn checkpoint, deleting any newly created files and restoring
    modified or deleted files atomically.
*/
pub fn restore_turn_checkpoint(root: &Path, checkpoint_id: &str) -> AxonResult<TurnRevertResult> {
    let clean_id = checkpoint_id.trim();
    if clean_id.is_empty()
        || !clean_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err(AxonError::InvalidInput(format!(
            "Invalid turn checkpoint id: {checkpoint_id}"
        )));
    }

    let canonical = canonicalize_root(root)?;
    let cp_dir = axonweft_dir(&canonical).join(TURN_CHECKPOINTS_DIR);
    let blobs_dir = cp_dir.join(TURN_BLOBS_DIR);
    let manifest_path = canonicalize_inside_root(&canonical, &cp_dir.join(format!("{clean_id}.json")))?;
    if !manifest_path.is_file() {
        return Err(AxonError::NotFound(format!("Turn checkpoint {clean_id}")));
    }

    let raw = fs::read_to_string(&manifest_path)?;
    let manifest: TurnCheckpointManifest = serde_json::from_str(&raw)?;

    let large_set: HashSet<&str> = manifest.large_files.iter().map(String::as_str).collect();
    let mut current_files = Vec::new();
    collect_workspace_rel_files(&canonical, &canonical, &mut current_files);

    let mut deleted_files = 0usize;
    for rel in current_files {
        if manifest.files.contains_key(&rel) || large_set.contains(rel.as_str()) {
            continue;
        }
        let native_rel = rel.replace('/', std::path::MAIN_SEPARATOR_STR);
        let Ok(target) = canonicalize_inside_root(&canonical, Path::new(&native_rel)) else {
            continue;
        };
        if target.is_file() && fs::remove_file(&target).is_ok() {
            deleted_files += 1;
            let mut parent = target.parent().map(Path::to_path_buf);
            while let Some(dir) = parent {
                if dir == canonical || !dir.starts_with(&canonical) {
                    break;
                }
                if fs::remove_dir(&dir).is_err() {
                    break;
                }
                parent = dir.parent().map(Path::to_path_buf);
            }
        }
    }

    let mut restored_files = 0usize;
    for (rel, expected_hash) in &manifest.files {
        let native_rel = rel.replace('/', std::path::MAIN_SEPARATOR_STR);
        let Ok(target) = canonicalize_inside_root(&canonical, Path::new(&native_rel)) else {
            continue;
        };
        if target.is_file() {
            if let Ok(existing_bytes) = fs::read(&target) {
                if sha256_hex(&existing_bytes) == *expected_hash {
                    continue;
                }
            }
        }
        let blob_path = blobs_dir.join(expected_hash);
        if let Ok(blob_bytes) = fs::read(&blob_path) {
            if atomic_write_bytes(&target, &blob_bytes).is_ok() {
                restored_files += 1;
            }
        }
    }

    for rel in &manifest.large_files {
        let native_rel = rel.replace('/', std::path::MAIN_SEPARATOR_STR);
        let target = canonical.join(&native_rel);
        if !target.exists() {
            let _ = run_probe_command("git", &["checkout", "--", rel], Some(&canonical), 6);
            if target.exists() {
                restored_files += 1;
            }
        }
    }

    if restored_files == 0 && manifest.files.is_empty() {
        if let Some(git_ref) = manifest.git_stash_ref.as_deref() {
            if run_probe_command("git", &["checkout", git_ref, "--", "."], Some(&canonical), 12)
                .is_ok_and(|o| o.success)
            {
                restored_files += 1;
            }
        }
    }

    let (restored_workflows, restored_active_id, spec) = if !manifest.workflows.is_empty() {
        let active_id = if manifest.active_workflow_id.is_empty() {
            manifest.workflows[0].id.clone()
        } else {
            manifest.active_workflow_id.clone()
        };
        let compiled = save_workflows(&canonical, &manifest.workflows, &active_id)?;
        (manifest.workflows, active_id, compiled)
    } else {
        save_graph(&canonical, &manifest.graph)?;
        let folder_name = canonical
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("workspace");
        let compiled = compile_graph(folder_name, &manifest.graph);
        let (wfs, aid) = load_workflows(&canonical).unwrap_or_default();
        (wfs, aid, compiled)
    };

    let summary = match (restored_files, deleted_files) {
        (0, 0) => "Reverted turn (no workspace files were modified)".to_string(),
        (r, 0) => format!(
            "Undid turn changes ({r} {} restored)",
            if r == 1 { "file" } else { "files" }
        ),
        (0, d) => format!(
            "Undid turn changes ({d} new {} removed)",
            if d == 1 { "file" } else { "files" }
        ),
        (r, d) => format!(
            "Undid turn changes ({r} {} restored, {d} new {} removed)",
            if r == 1 { "file" } else { "files" },
            if d == 1 { "file" } else { "files" }
        ),
    };

    Ok(TurnRevertResult {
        checkpoint_id: clean_id.to_string(),
        graph: manifest.graph,
        workflows: restored_workflows,
        active_workflow_id: restored_active_id,
        spec,
        restored_files,
        deleted_files,
        summary,
    })
}

fn capture_git_checkpoint(root: &Path) -> Option<String> {
    let is_repo = run_probe_command("git", &["rev-parse", "--is-inside-work-tree"], Some(root), 4)
        .ok()
        .is_some_and(|out| out.success && out.stdout.trim() == "true");
    if !is_repo {
        return None;
    }

    if let Ok(stash_out) = run_probe_command("git", &["stash", "create"], Some(root), 5) {
        let trimmed = stash_out.stdout.trim();
        if stash_out.success && !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }

    run_probe_command("git", &["rev-parse", "HEAD"], Some(root), 4)
        .ok()
        .filter(|out| out.success && !out.stdout.trim().is_empty())
        .map(|out| out.stdout.trim().to_string())
}

fn capture_attached_file_backups(root: &Path, graph: &FlowGraph) -> Vec<(String, String)> {
    let mut backups = Vec::new();
    let mut seen = HashSet::new();
    for node in &graph.nodes {
        let Some(rel) = node.file.as_deref().filter(|s| !s.trim().is_empty()) else {
            continue;
        };
        if !seen.insert(rel.to_string()) {
            continue;
        }
        if let Ok(abs) = canonicalize_inside_root(root, Path::new(rel)) {
            if let Ok(meta) = fs::metadata(&abs) {
                if meta.len() <= 256 * 1024 {
                    if let Ok(content) = fs::read_to_string(&abs) {
                        backups.push((rel.to_string(), content));
                    }
                }
            }
        }
    }
    backups
}

pub fn detect_git_branch(root: &Path) -> Option<String> {
    let out = run_probe_command("git", &["rev-parse", "--abbrev-ref", "HEAD"], Some(root), 4).ok()?;
    if !out.success {
        return None;
    }
    let branch = out.stdout.trim();
    if branch.is_empty() {
        None
    } else {
        Some(branch.to_string())
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct LockMetadata {
    pid: u32,
    acquired_at: String,
}

/*
    Per-workspace run lock combining an in-process mutex set with an on-disk
    .axonweft/.lock PID file so concurrent runs cannot collide across windows.
*/
pub struct RunLockManager {
    active_roots: Mutex<HashSet<PathBuf>>,
}

impl Default for RunLockManager {
    fn default() -> Self {
        Self {
            active_roots: Mutex::new(HashSet::new()),
        }
    }
}

pub struct RunLockGuard<'a> {
    manager: &'a RunLockManager,
    root: PathBuf,
    lock_file: PathBuf,
}

impl Drop for RunLockGuard<'_> {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.lock_file);
        if let Ok(mut guard) = self.manager.active_roots.lock() {
            guard.remove(&self.root);
        }
    }
}

impl RunLockManager {
    pub fn is_locked(&self, root: &Path) -> bool {
        let Ok(canonical) = canonicalize_root(root) else {
            return false;
        };
        self.active_roots
            .lock()
            .map(|guard| guard.contains(&canonical))
            .unwrap_or(false)
    }

    pub fn acquire<'a>(&'a self, root: &Path) -> AxonResult<RunLockGuard<'a>> {
        let canonical = canonicalize_root(root)?;
        let dir = ensure_axonweft_dir(&canonical)?;
        let lock_file = dir.join(LOCK_FILE);

        let mut active = self
            .active_roots
            .lock()
            .map_err(|_| AxonError::RunLocked("Lock manager poisoned".to_string()))?;

        if active.contains(&canonical) {
            return Err(AxonError::RunLocked(canonical.display().to_string()));
        }

        if lock_file.exists() {
            let stale = is_lock_file_stale(&lock_file);
            if !stale {
                return Err(AxonError::RunLocked(canonical.display().to_string()));
            }
            let _ = fs::remove_file(&lock_file);
        }

        let meta = LockMetadata {
            pid: std::process::id(),
            acquired_at: Utc::now().to_rfc3339(),
        };
        let bytes = serde_json::to_vec(&meta)?;
        atomic_write_bytes(&lock_file, &bytes)?;

        active.insert(canonical.clone());
        Ok(RunLockGuard {
            manager: self,
            root: canonical,
            lock_file,
        })
    }
}

fn is_lock_file_stale(lock_file: &Path) -> bool {
    let Ok(raw) = fs::read_to_string(lock_file) else {
        return true;
    };
    let Ok(meta) = serde_json::from_str::<LockMetadata>(&raw) else {
        return true;
    };
    if meta.pid == std::process::id() {
        return false;
    }
    !is_process_alive(meta.pid)
}

#[cfg(windows)]
fn is_process_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, STILL_ACTIVE};
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }
        let mut exit_code: u32 = 0;
        let ok = GetExitCodeProcess(handle, &mut exit_code);
        CloseHandle(handle);
        ok != 0 && exit_code == STILL_ACTIVE as u32
    }
}

#[cfg(not(windows))]
fn is_process_alive(_pid: u32) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn atomic_write_and_graph_roundtrip() {
        let dir = tempdir().expect("tempdir");
        let graph = FlowGraph::starter_template();
        save_graph(dir.path(), &graph).expect("save graph");

        let loaded = load_graph(dir.path()).expect("load graph");
        assert_eq!(loaded.nodes.len(), graph.nodes.len());
        assert!(dir.path().join(".axonweft/spec.md").exists());
    }

    #[test]
    fn migrates_legacy_schema_version_with_backup() {
        let dir = tempdir().expect("tempdir");
        let axon = ensure_axonweft_dir(dir.path()).expect("dir");
        let legacy = serde_json::json!({
            "schemaVersion": "0.9",
            "nodes": [],
            "edges": []
        });
        atomic_write_bytes(
            &axon.join(GRAPH_FILE),
            serde_json::to_vec(&legacy).expect("json").as_slice(),
        )
        .expect("write legacy");

        let migrated = load_graph(dir.path()).expect("load migrated");
        assert_eq!(migrated.schema_version, CURRENT_SCHEMA_VERSION);
        let backups: Vec<_> = fs::read_dir(axon.join(SNAPSHOTS_DIR))
            .expect("snapshots")
            .collect();
        assert!(!backups.is_empty());
    }

    #[test]
    fn run_lock_prevents_concurrent_runs_and_releases_on_drop() {
        let dir = tempdir().expect("tempdir");
        let manager = RunLockManager::default();

        let guard = manager.acquire(dir.path()).expect("acquire first lock");
        let second = manager.acquire(dir.path());
        assert!(matches!(second, Err(AxonError::RunLocked(_))));
        drop(guard);

        let third = manager.acquire(dir.path());
        assert!(third.is_ok());
    }

    #[test]
    fn snapshot_create_and_restore_roundtrip() {
        let dir = tempdir().expect("tempdir");
        let graph = FlowGraph::starter_template();
        let meta = create_snapshot(dir.path(), "pre-run", &graph).expect("snapshot");
        let listed = list_snapshots(dir.path()).expect("list");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, meta.id);

        let (restored, _) = restore_snapshot(dir.path(), &meta.id).expect("restore");
        assert_eq!(restored.nodes.len(), graph.nodes.len());
    }

    #[test]
    fn migrates_legacy_chat_and_roundtrips_multi_sessions() {
        let dir = tempdir().expect("tempdir");
        let msg = ChatMessage {
            id: "m1".to_string(),
            timestamp: "2026-01-01T00:00:00Z".to_string(),
            role: "user".to_string(),
            text: "legacy hello".to_string(),
            meta: None,
            scope_node_title: None,
            attachments: Vec::new(),
            thinking_text: None,
            activity_summary: None,
            activity_steps: Vec::new(),
            segments: Vec::new(),
            checkpoint_id: None,
            interrupted: None,
            duration_ms: None,
            diff: None,
            flow_patch: None,
            verification_badge: None,
            clarify_prompt: None,
            impact_report: None,
        };
        append_chat_message(dir.path(), &msg).expect("append");

        let migrated = load_chat_sessions(dir.path()).expect("migrate");
        assert_eq!(migrated.len(), 1);
        assert_eq!(migrated[0].messages.len(), 1);
        assert_eq!(migrated[0].messages[0].text, "legacy hello");

        let mut second = default_chat_session(Vec::new(), std::collections::HashMap::new());
        second.title = "Refactor Auth".to_string();
        second.tagged_skills.push("claude:clean-ui".to_string());
        let both = vec![migrated[0].clone(), second];
        save_chat_sessions(dir.path(), &both).expect("save sessions");

        let reloaded = load_chat_sessions(dir.path()).expect("reload");
        assert_eq!(reloaded.len(), 2);
        assert_eq!(reloaded[1].title, "Refactor Auth");
        assert_eq!(reloaded[1].tagged_skills, vec!["claude:clean-ui"]);
    }

    #[test]
    fn global_config_deserializes_legacy_json_with_default_appearance_and_roundtrips() {
        let legacy_json = serde_json::json!({
            "schemaVersion": CURRENT_SCHEMA_VERSION,
            "recentFolders": ["C:\\demo"],
            "enabledProviders": { "claude": true },
            "customBinaryPaths": {},
            "customClis": [],
            "directApiVendor": "anthropic",
            "directApiModel": "claude-sonnet-5-5",
            "directApiBaseUrl": null,
            "updateChannel": "stable",
            "layoutJson": null
        });
        let mut parsed: GlobalConfig =
            serde_json::from_value(legacy_json).expect("legacy global config should deserialize");
        assert_eq!(parsed.recent_folders, vec!["C:\\demo"]);
        assert!(parsed.auto_update);
        assert_eq!(parsed.appearance, crate::types::AppearanceConfig::default());

        parsed.auto_update = false;

        parsed.appearance.theme = "daylight".to_string();
        parsed.appearance.accent_color = "indigo".to_string();
        parsed.appearance.zoom_pct = 120;
        parsed.appearance.ui_font_size = 14;
        parsed.appearance.editor_font_size = 15;
        parsed.appearance.terminal_cursor_blink = false;

        let encoded = serde_json::to_string(&parsed).expect("serialize global config");
        let roundtrip: GlobalConfig =
            serde_json::from_str(&encoded).expect("deserialize roundtrip global config");
        assert_eq!(roundtrip.appearance, parsed.appearance);
    }

    #[test]
    fn turn_checkpoint_undoes_edits_restores_deleted_and_removes_new_files() {
        let dir = tempdir().expect("tempdir");
        let root = dir.path();
        fs::create_dir_all(root.join("src")).expect("mkdir src");
        fs::write(root.join("src/app.ts"), "export const v = 1;\n").expect("write app");
        fs::write(root.join("src/keep.ts"), "export const keep = true;\n").expect("write keep");

        let graph = FlowGraph::starter_template();
        let cp_id = create_turn_checkpoint(root, &graph).expect("create checkpoint");

        fs::write(root.join("src/app.ts"), "export const v = 999;\n").expect("modify app");
        fs::remove_file(root.join("src/keep.ts")).expect("delete keep");
        fs::create_dir_all(root.join("src/generated")).expect("mkdir generated");
        fs::write(root.join("src/generated/extra.ts"), "export const extra = 1;\n")
            .expect("write extra");

        let res = restore_turn_checkpoint(root, &cp_id).expect("restore checkpoint");
        assert_eq!(res.restored_files, 2);
        assert_eq!(res.deleted_files, 1);
        assert_eq!(
            fs::read_to_string(root.join("src/app.ts")).expect("read app"),
            "export const v = 1;\n"
        );
        assert_eq!(
            fs::read_to_string(root.join("src/keep.ts")).expect("read keep"),
            "export const keep = true;\n"
        );
        assert!(!root.join("src/generated/extra.ts").exists());
        assert!(!root.join("src/generated").exists());
    }

    #[test]
    fn migrates_legacy_graph_to_multi_workflows_and_migrates_gemini_provider() {
        let dir = tempdir().expect("tempdir");
        let root = dir.path();

        let mut legacy_cfg = ProjectConfig::default();
        legacy_cfg.default_provider = "gemini".to_string();
        save_project_config(root, &legacy_cfg).expect("save cfg");
        let migrated_cfg = load_project_config(root).expect("load cfg");
        assert_eq!(migrated_cfg.default_provider, "antigravity");

        let mut legacy_graph = FlowGraph::starter_template();
        legacy_graph.nodes[0].provider = Some("gemini".to_string());
        save_graph(root, &legacy_graph).expect("save graph");

        let (mut workflows, active_id) = load_workflows(root).expect("load workflows");
        assert_eq!(workflows.len(), 1);
        assert_eq!(active_id, "wf-main");
        assert_eq!(workflows[0].graph.nodes[0].provider.as_deref(), Some("antigravity"));

        workflows.push(WorkflowCanvas {
            id: "wf-deploy".to_string(),
            name: "Deploy Pipeline".to_string(),
            description: "Release flow".to_string(),
            created_at: Utc::now().to_rfc3339(),
            updated_at: Utc::now().to_rfc3339(),
            graph: FlowGraph::default(),
        });
        save_workflows(root, &workflows, "wf-deploy").expect("save workflows");

        let (reloaded, reloaded_active) = load_workflows(root).expect("reload");
        assert_eq!(reloaded.len(), 2);
        assert_eq!(reloaded_active, "wf-deploy");
        assert_eq!(reloaded[1].name, "Deploy Pipeline");
    }

    #[test]
    fn recovers_flow_and_chat_continuation_after_power_loss() {
        let dir = tempdir().expect("tempdir");
        let root = dir.path();

        let graph = FlowGraph::starter_template();
        save_graph(root, &graph).expect("save graph");
        let (mut workflows, active_id) = load_workflows(root).expect("load workflows");

        let running_cont = FlowContinuationState {
            run_id: "flow-1".to_string(),
            workflow_id: active_id.clone(),
            workflow_name: "Main Workflow".to_string(),
            spec_hash: "sha256:abc".to_string(),
            execution_mode: crate::types::ExecutionMode::Dag,
            plan_only: false,
            status: "running".to_string(),
            reason_kind: "running".to_string(),
            detail: "Running stage 2".to_string(),
            provider: "claude".to_string(),
            model: "claude-sonnet-5-5".to_string(),
            resets_at: None,
            total_nodes: graph.nodes.len(),
            completed_node_ids: vec!["node-trigger-1".to_string()],
            interrupted_node_id: Some("node-guard-1".to_string()),
            handoff_summaries: vec!["[Entry Request] Validated payload".to_string()],
            verify_attempt: 1,
            checkpoint_id: None,
            started_at: Utc::now().to_rfc3339(),
            updated_at: Utc::now().to_rfc3339(),
        };
        save_flow_continuation(root, &running_cont).expect("save flow cont");

        let user_msg = ChatMessage {
            id: "u1".to_string(),
            timestamp: Utc::now().to_rfc3339(),
            role: "user".to_string(),
            text: "Build the checkout API".to_string(),
            meta: None,
            scope_node_title: None,
            attachments: Vec::new(),
            thinking_text: None,
            activity_summary: None,
            activity_steps: Vec::new(),
            segments: Vec::new(),
            checkpoint_id: None,
            interrupted: None,
            duration_ms: None,
            diff: None,
            flow_patch: None,
            verification_badge: None,
            clarify_prompt: None,
            impact_report: None,
        };
        let mut sessions = vec![default_chat_session(
            vec![user_msg],
            std::collections::HashMap::new(),
        )];
        save_chat_sessions(root, &sessions).expect("save sessions");

        let inflight = InFlightChatTurn {
            session_id: Some(sessions[0].id.clone()),
            provider: "antigravity".to_string(),
            model: "gemini-4-neon-high".to_string(),
            user_prompt: "Build the checkout API".to_string(),
            partial_text: "Created src/checkout.ts".to_string(),
            thinking_text: String::new(),
            activity_steps: Vec::new(),
            started_at: Utc::now().to_rfc3339(),
            updated_at: Utc::now().to_rfc3339(),
        };
        save_inflight_chat_turn(root, &inflight).expect("save inflight");

        let cfg = ProjectConfig::default();
        let recovered = reconcile_interrupted_state_on_open(
            root,
            false,
            &mut workflows,
            &active_id,
            &mut sessions,
            &cfg,
        )
        .expect("flow continuation should be recovered");

        assert_eq!(recovered.status, "paused");
        assert_eq!(recovered.reason_kind, "power_loss");
        let n1 = workflows[0]
            .graph
            .nodes
            .iter()
            .find(|n| n.id == "node-trigger-1")
            .unwrap();
        let n2 = workflows[0]
            .graph
            .nodes
            .iter()
            .find(|n| n.id == "node-guard-1")
            .unwrap();
        assert_eq!(n1.run_state, NodeRunState::Verified);
        assert_eq!(n2.run_state, NodeRunState::Failed);

        assert_eq!(sessions[0].messages.len(), 2);
        let recovered_msg = &sessions[0].messages[1];
        assert_eq!(recovered_msg.role, "assistant");
        assert_eq!(recovered_msg.text, "Created src/checkout.ts");
        assert_eq!(
            recovered_msg.interrupted.as_ref().map(|i| i.kind.as_str()),
            Some("power_loss")
        );
        assert!(load_inflight_chat_turn(root).unwrap().is_none());
    }

    #[test]
    fn window_visibility_checks_primary_secondary_and_unplugged_monitors() {
        let monitors = vec![(0, 0, 1920, 1080), (-1920, 0, 1920, 1080)];
        assert!(is_window_rect_visible_on_monitors(120, 80, 1280, 800, &monitors));
        assert!(is_window_rect_visible_on_monitors(-1500, 100, 1200, 760, &monitors));
        // Unplugged right-hand display or Windows minimized sentinel coordinates
        assert!(!is_window_rect_visible_on_monitors(2600, 120, 1200, 800, &monitors));
        assert!(!is_window_rect_visible_on_monitors(-32000, -32000, 160, 40, &monitors));
    }

    #[test]
    fn global_config_serializes_last_open_folder_cleanly() {
        let mut cfg = GlobalConfig::default();
        assert!(cfg.last_open_folder.is_none());
        cfg.last_open_folder = Some("C:\\work\\axonweft".to_string());
        let json = serde_json::to_string(&cfg).expect("serialize global config");
        let parsed: GlobalConfig = serde_json::from_str(&json).expect("deserialize global config");
        assert_eq!(parsed.last_open_folder.as_deref(), Some("C:\\work\\axonweft"));
    }
}
