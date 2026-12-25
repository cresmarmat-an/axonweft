pub mod backends;
pub mod browser;
pub mod compiler;
pub mod diagnostics;
pub mod engine;
pub mod error;
pub mod files;
pub mod git;
pub mod mcp_bridge;
pub mod memory;
pub mod process;
pub mod security;
pub mod skills;
pub mod storage;
pub mod tasks;
pub mod terminal;
pub mod types;
pub mod updater;
pub mod usage;
pub mod voice;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use crate::backends::local_ai::{discover_local_ai_endpoints, start_or_test_local_ai};
use crate::backends::{
    detect_all_providers_async, detect_single_provider_async, test_api_provider_async,
    test_custom_cli_blocking,
};
use crate::browser::{
    action_browser_webview, close_all_browser_webviews, close_browser_webview, fetch_url_preview,
    hide_all_browser_webviews, navigate_browser_webview, set_browser_webview_zoom,
    sync_browser_webview,
};
use crate::compiler::compile_graph;
use crate::diagnostics::DiagnosticsLogger;
use crate::engine::ExecutionEngine;
use crate::error::{AxonError, AxonResult};
use crate::files::{
    create_workspace_dir as fs_create_workspace_dir,
    create_workspace_file as fs_create_workspace_file,
    delete_workspace_dir as fs_delete_workspace_dir,
    delete_workspace_file as fs_delete_workspace_file,
    duplicate_workspace_file as fs_duplicate_workspace_file, list_workspace_files,
    read_external_attachment, read_media_file_payload, read_workspace_file_preview,
    rename_workspace_dir as fs_rename_workspace_dir,
    rename_workspace_file as fs_rename_workspace_file,
    search_workspace_files as fs_search_workspace_files,
    write_workspace_file as fs_write_workspace_file, WorkspaceWatcher,
};
use crate::git::{
    git_commit as git_commit_impl, git_discard_file as git_discard_impl,
    git_file_diff as git_diff_impl, git_stage_all as git_stage_all_impl,
    git_stage_file as git_stage_impl, git_unstage_file as git_unstage_impl,
    git_workspace_status as git_status_impl,
};
use crate::mcp_bridge::{
    probe_mcp_server as bridge_probe_mcp_server, start_harness_bridge, HarnessBridgeHandle,
};
use crate::memory::{load_or_init_project_memory, save_project_memory};
use crate::security::{
    canonicalize_root, check_command_denied, check_path_denied, SecretVault, TrustStore,
};
use crate::skills::{
    create_skill as skills_create_skill, delete_skill as skills_delete_skill,
    install_skill_from_git as skills_install_git, install_skill_from_path as skills_install_path,
    list_skills as skills_list_skills,
};
use crate::storage::{
    atomic_write_bytes, clear_flow_continuation, create_snapshot,
    create_turn_checkpoint as storage_create_turn_checkpoint, detect_git_branch, list_snapshots,
    load_chat_messages, load_chat_sessions, load_global_config, load_graph, load_project_config,
    load_run_records, load_workflows, reconcile_interrupted_state_on_open, record_recent_folder,
    reset_workspace_clean as storage_reset_workspace_clean, restore_snapshot,
    restore_turn_checkpoint as storage_restore_turn_checkpoint, rewrite_chat_messages,
    save_chat_sessions, save_global_config, save_graph, save_project_config, save_workflows,
};
use crate::tasks::BackgroundTaskManager;
use crate::terminal::TerminalManager;
use crate::types::{
    ApiProviderTestResult, BackgroundTaskInfo, BrowserFetchResult, ChatAttachment, ChatMessage,
    ChatSession, CompiledSpec, CustomApiProviderConfig, CustomCliConfig, CustomCliTestResult,
    FileEntry, FilePreview, FlowContinuationState, FlowGraph, FlowNode, GitWorkspaceStatus,
    GlobalConfig, LocalAiActionResult, LocalAiEndpointStatus, McpProbeResult, McpServerConfig,
    MediaFilePayload, ProjectConfig, ProjectMemory, ProviderDetection, ProviderQuotaUsage,
    RunRecord, SearchMatch, SkillInfo, SnapshotMeta, StagedUpdateInfo, SubagentRunSummary,
    SubagentSpec, TurnRevertResult, UpdateCheckResult, VoiceRecordingResult, WorkflowCanvas,
    WorkspaceLoadResult,
};
use crate::updater::{
    check_github_updates, download_github_update, install_staged_update,
};
use crate::usage::fetch_provider_quota_usage;
use crate::voice::{transcribe_wav_offline, VoiceDictationManager};

pub struct AppState {
    pub trust_store: TrustStore,
    pub watcher: WorkspaceWatcher,
    pub terminal: TerminalManager,
    pub tasks: BackgroundTaskManager,
    pub engine: ExecutionEngine,
    pub voice: VoiceDictationManager,
    pub bridge: Arc<Mutex<Option<HarnessBridgeHandle>>>,
    pub diagnostics: Arc<DiagnosticsLogger>,
}

fn require_trusted(state: &AppState, folder: &Path) -> AxonResult<()> {
    if !state.trust_store.is_trusted(folder)? {
        return Err(AxonError::UntrustedWorkspace(folder.display().to_string()));
    }
    Ok(())
}

fn enforce_path_policy(root: &Path, rel_path: &str, mode: &str) -> AxonResult<()> {
    if let Ok(cfg) = load_project_config(root) {
        if let Some(rule) = check_path_denied(rel_path, mode, &cfg.deny_rules) {
            return Err(AxonError::InvalidInput(format!(
                "Blocked by workspace deny rule: {rule}"
            )));
        }
    }
    Ok(())
}

fn enforce_command_policy(root: &Path, command: &str) -> AxonResult<()> {
    if let Ok(cfg) = load_project_config(root) {
        if let Some(rule) = check_command_denied(command, &cfg.deny_rules) {
            return Err(AxonError::InvalidInput(format!(
                "Command blocked by workspace deny rule: {rule}"
            )));
        }
    }
    Ok(())
}

#[tauri::command]
fn open_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
) -> AxonResult<WorkspaceLoadResult> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    let trusted = state.trust_store.is_trusted(&root)?;
    let _ = record_recent_folder(&root);

    if let Ok(guard) = state.bridge.lock() {
        if let Some(ref handle) = *guard {
            handle.set_active_workspace(root.clone());
        }
    }

    let (mut workflows, active_workflow_id) = load_workflows(&root)?;
    let memory = load_or_init_project_memory(&root)?;
    let config = load_project_config(&root)?;
    let mut chat_sessions = load_chat_sessions(&root)?;
    let flow_continuation = reconcile_interrupted_state_on_open(
        &root,
        state.engine.is_workspace_locked(&root),
        &mut workflows,
        &active_workflow_id,
        &mut chat_sessions,
        &config,
    );
    let graph = workflows
        .iter()
        .find(|w| w.id == active_workflow_id)
        .map(|w| w.graph.clone())
        .unwrap_or_else(|| load_graph(&root).unwrap_or_default());
    let chat = chat_sessions
        .first()
        .map(|s| s.messages.clone())
        .unwrap_or_else(|| load_chat_messages(&root).unwrap_or_default());
    let runs = load_run_records(&root)?;
    let snapshots = list_snapshots(&root)?;
    let files = list_workspace_files(&root, None)?;
    let git_branch = detect_git_branch(&root);

    let name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace")
        .to_string();
    let parent_path = root
        .parent()
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    let spec = compile_graph(&name, &graph);

    let _ = state.watcher.watch(app, &root);
    state
        .diagnostics
        .log("info", "workspace", &format!("Opened workspace {}", root.display()));

    Ok(WorkspaceLoadResult {
        root_path: root.display().to_string(),
        name,
        parent_path,
        trusted,
        git_branch,
        graph,
        workflows,
        active_workflow_id,
        memory,
        config,
        chat,
        chat_sessions,
        spec,
        runs,
        snapshots,
        files,
        flow_continuation,
    })
}

#[tauri::command]
fn get_global_config() -> AxonResult<GlobalConfig> {
    load_global_config()
}

#[tauri::command]
fn update_global_config(config: GlobalConfig) -> AxonResult<GlobalConfig> {
    save_global_config(&config)?;
    Ok(config)
}

#[tauri::command]
fn list_trusted_folders(state: State<'_, AppState>) -> AxonResult<Vec<String>> {
    state.trust_store.list_trusted()
}

#[tauri::command]
fn trust_workspace(state: State<'_, AppState>, folder_path: String) -> AxonResult<Vec<String>> {
    state.trust_store.trust_folder(Path::new(&folder_path))
}

#[tauri::command]
fn revoke_workspace_trust(state: State<'_, AppState>, folder_path: String) -> AxonResult<Vec<String>> {
    state.trust_store.revoke_folder(Path::new(&folder_path))
}

#[tauri::command]
fn persist_graph(folder_path: String, graph: FlowGraph) -> AxonResult<CompiledSpec> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    save_graph(&root, &graph)?;
    let name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace");
    Ok(compile_graph(name, &graph))
}

#[tauri::command]
fn persist_workflows(
    folder_path: String,
    workflows: Vec<WorkflowCanvas>,
    active_workflow_id: String,
) -> AxonResult<CompiledSpec> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    save_workflows(&root, &workflows, &active_workflow_id)
}

#[tauri::command]
fn get_project_memory(folder_path: String) -> AxonResult<ProjectMemory> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    load_or_init_project_memory(&root)
}

#[tauri::command]
fn update_project_memory(
    app: AppHandle,
    folder_path: String,
    memory: ProjectMemory,
) -> AxonResult<ProjectMemory> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    let saved = save_project_memory(&root, &memory)?;
    let _ = app.emit("workspace://memory-updated", &saved);
    Ok(saved)
}

#[tauri::command]
fn read_media_file(
    folder_path: Option<String>,
    file_path: String,
) -> AxonResult<MediaFilePayload> {
    let root_opt = match folder_path.as_deref() {
        Some(fp) if !fp.trim().is_empty() => Some(canonicalize_root(Path::new(fp))?),
        _ => None,
    };
    read_media_file_payload(root_opt.as_deref(), &file_path)
}

#[tauri::command]
fn persist_project_config(folder_path: String, config: ProjectConfig) -> AxonResult<ProjectConfig> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    save_project_config(&root, &config)?;
    Ok(config)
}

#[tauri::command]
fn persist_chat_history(folder_path: String, messages: Vec<ChatMessage>) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    rewrite_chat_messages(&root, &messages)
}

#[tauri::command]
fn persist_chat_sessions(folder_path: String, sessions: Vec<ChatSession>) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    save_chat_sessions(&root, &sessions)
}

#[tauri::command]
fn create_workspace_snapshot(
    folder_path: String,
    label: String,
    graph: FlowGraph,
) -> AxonResult<SnapshotMeta> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    create_snapshot(&root, &label, &graph)
}

#[tauri::command]
fn list_workspace_snapshots(folder_path: String) -> AxonResult<Vec<SnapshotMeta>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    list_snapshots(&root)
}

#[tauri::command]
fn restore_workspace_snapshot(
    state: State<'_, AppState>,
    folder_path: String,
    snapshot_id: String,
) -> AxonResult<(FlowGraph, String)> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    restore_snapshot(&root, &snapshot_id)
}

#[tauri::command]
fn create_turn_checkpoint(
    state: State<'_, AppState>,
    folder_path: String,
    graph: FlowGraph,
) -> AxonResult<String> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    storage_create_turn_checkpoint(&root, &graph)
}

#[tauri::command]
fn restore_turn_checkpoint(
    state: State<'_, AppState>,
    folder_path: String,
    checkpoint_id: String,
) -> AxonResult<TurnRevertResult> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    storage_restore_turn_checkpoint(&root, &checkpoint_id)
}

#[tauri::command]
fn scan_workspace_files(folder_path: String, filter: Option<String>) -> AxonResult<Vec<FileEntry>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    list_workspace_files(&root, filter.as_deref())
}

#[tauri::command]
fn read_file_preview(folder_path: String, rel_path: String) -> AxonResult<FilePreview> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    enforce_path_policy(&root, &rel_path, "read")?;
    read_workspace_file_preview(&root, &rel_path)
}

#[tauri::command]
fn write_workspace_file(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
    content: String,
) -> AxonResult<FilePreview> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    enforce_path_policy(&root, &rel_path, "write")?;
    fs_write_workspace_file(&root, &rel_path, &content)
}

#[tauri::command]
fn create_workspace_file(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
) -> AxonResult<FilePreview> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    enforce_path_policy(&root, &rel_path, "write")?;
    fs_create_workspace_file(&root, &rel_path)
}

#[tauri::command]
fn create_workspace_dir(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
) -> AxonResult<String> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    enforce_path_policy(&root, &rel_path, "write")?;
    fs_create_workspace_dir(&root, &rel_path)
}

#[tauri::command]
fn rename_workspace_file(
    state: State<'_, AppState>,
    folder_path: String,
    old_rel_path: String,
    new_rel_path: String,
) -> AxonResult<FilePreview> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    enforce_path_policy(&root, &old_rel_path, "write")?;
    enforce_path_policy(&root, &new_rel_path, "write")?;
    fs_rename_workspace_file(&root, &old_rel_path, &new_rel_path)
}

#[tauri::command]
fn rename_workspace_dir(
    state: State<'_, AppState>,
    folder_path: String,
    old_rel_path: String,
    new_rel_path: String,
) -> AxonResult<String> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    enforce_path_policy(&root, &old_rel_path, "write")?;
    enforce_path_policy(&root, &new_rel_path, "write")?;
    fs_rename_workspace_dir(&root, &old_rel_path, &new_rel_path)
}

#[tauri::command]
fn duplicate_workspace_file(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
) -> AxonResult<FilePreview> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    enforce_path_policy(&root, &rel_path, "write")?;
    fs_duplicate_workspace_file(&root, &rel_path)
}

#[tauri::command]
fn delete_workspace_file(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    enforce_path_policy(&root, &rel_path, "write")?;
    fs_delete_workspace_file(&root, &rel_path)
}

#[tauri::command]
fn delete_workspace_dir(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    enforce_path_policy(&root, &rel_path, "write")?;
    fs_delete_workspace_dir(&root, &rel_path)
}

#[tauri::command]
fn search_workspace_files(folder_path: String, query: String) -> AxonResult<Vec<SearchMatch>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    fs_search_workspace_files(&root, &query)
}

#[tauri::command]
fn git_stage_file(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    git_stage_impl(&root, &rel_path)
}

#[tauri::command]
fn git_unstage_file(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    git_unstage_impl(&root, &rel_path)
}

#[tauri::command]
fn git_stage_all(state: State<'_, AppState>, folder_path: String) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    git_stage_all_impl(&root)
}

#[tauri::command]
fn git_commit(
    state: State<'_, AppState>,
    folder_path: String,
    message: String,
) -> AxonResult<String> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    git_commit_impl(&root, &message)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn browser_webview_sync(
    app: AppHandle,
    tab_id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
    zoom_factor: Option<f64>,
) -> AxonResult<()> {
    let z = zoom_factor.unwrap_or(1.0);
    tokio::task::spawn_blocking(move || {
        sync_browser_webview(&app, &tab_id, &url, x, y, width, height, visible, z)
    })
    .await
    .map_err(|e| AxonError::ProcessFailed(format!("Browser sync task failed: {e}")))?
}

#[tauri::command]
async fn browser_webview_set_zoom(
    app: AppHandle,
    tab_id: String,
    zoom_factor: f64,
) -> AxonResult<()> {
    tokio::task::spawn_blocking(move || set_browser_webview_zoom(&app, &tab_id, zoom_factor))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Browser zoom task failed: {e}")))?
}

#[tauri::command]
async fn browser_webview_navigate(
    app: AppHandle,
    tab_id: String,
    url: String,
) -> AxonResult<String> {
    tokio::task::spawn_blocking(move || navigate_browser_webview(&app, &tab_id, &url))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Browser navigate task failed: {e}")))?
}

#[tauri::command]
async fn browser_webview_action(
    app: AppHandle,
    tab_id: String,
    action: String,
) -> AxonResult<()> {
    tokio::task::spawn_blocking(move || action_browser_webview(&app, &tab_id, &action))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Browser action task failed: {e}")))?
}

#[tauri::command]
async fn browser_webview_close(app: AppHandle, tab_id: String) -> AxonResult<()> {
    tokio::task::spawn_blocking(move || close_browser_webview(&app, &tab_id))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Browser close task failed: {e}")))?;
    Ok(())
}

#[tauri::command]
async fn browser_webview_hide_all(app: AppHandle) -> AxonResult<()> {
    tokio::task::spawn_blocking(move || hide_all_browser_webviews(&app))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Browser hide task failed: {e}")))?;
    Ok(())
}

#[tauri::command]
fn git_workspace_status(folder_path: String) -> AxonResult<GitWorkspaceStatus> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    git_status_impl(&root)
}

#[tauri::command]
fn git_file_diff(folder_path: String, rel_path: String) -> AxonResult<String> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    enforce_path_policy(&root, &rel_path, "read")?;
    git_diff_impl(&root, &rel_path)
}

#[tauri::command]
fn git_discard_file(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    enforce_path_policy(&root, &rel_path, "write")?;
    git_discard_impl(&root, &rel_path)
}

#[tauri::command]
fn export_text_file(destination_path: String, content: String) -> AxonResult<String> {
    let dst = PathBuf::from(&destination_path);
    atomic_write_bytes(&dst, content.as_bytes())?;
    Ok(dst.display().to_string())
}

#[tauri::command]
fn import_flow_json(source_path: String) -> AxonResult<FlowGraph> {
    let raw = std::fs::read_to_string(Path::new(&source_path))?;
    let graph: FlowGraph = serde_json::from_str(&raw)?;
    Ok(graph)
}

#[tauri::command]
fn read_attachment(file_path: String) -> AxonResult<ChatAttachment> {
    read_external_attachment(Path::new(&file_path))
}

#[tauri::command]
fn reset_workspace_clean(folder_path: String) -> AxonResult<(FlowGraph, CompiledSpec)> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    let graph = storage_reset_workspace_clean(&root)?;
    let name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace");
    let spec = compile_graph(name, &graph);
    Ok((graph, spec))
}

#[tauri::command]
async fn browser_fetch(url: String) -> AxonResult<BrowserFetchResult> {
    fetch_url_preview(&url).await
}

#[tauri::command]
fn list_background_tasks(state: State<'_, AppState>) -> Vec<BackgroundTaskInfo> {
    state.tasks.list()
}

#[tauri::command]
fn start_background_task(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    label: String,
    command: String,
) -> AxonResult<BackgroundTaskInfo> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    enforce_command_policy(&root, &command)?;
    state.tasks.start(Some(app), &root, label, command)
}

#[tauri::command]
fn stop_background_task(state: State<'_, AppState>, id: String) -> bool {
    state.tasks.stop(&id)
}

#[tauri::command]
fn remove_background_task(state: State<'_, AppState>, id: String) -> bool {
    state.tasks.remove(&id)
}

#[tauri::command]
fn read_background_task_logs(
    state: State<'_, AppState>,
    id: String,
    tail: Option<usize>,
) -> AxonResult<Vec<String>> {
    state.tasks.read_logs(&id, tail.unwrap_or(120))
}

#[tauri::command]
fn list_skills(folder_path: Option<String>) -> AxonResult<Vec<SkillInfo>> {
    let cfg = folder_path
        .as_deref()
        .and_then(|p| load_project_config(Path::new(p)).ok());
    let disabled = cfg.as_ref().map(|c| c.disabled_skills.clone()).unwrap_or_default();
    let pinned = cfg.as_ref().map(|c| c.pinned_skills.clone()).unwrap_or_default();
    skills_list_skills(folder_path.as_deref().map(Path::new), &disabled, &pinned)
}

#[tauri::command]
fn create_skill(
    folder_path: Option<String>,
    scope: String,
    name: String,
    description: String,
    body: String,
) -> AxonResult<SkillInfo> {
    skills_create_skill(
        folder_path.as_deref().map(Path::new),
        &scope,
        &name,
        &description,
        &body,
    )
}

#[tauri::command]
fn install_skill_from_path(
    folder_path: Option<String>,
    scope: String,
    source_path: String,
) -> AxonResult<SkillInfo> {
    skills_install_path(
        folder_path.as_deref().map(Path::new),
        &scope,
        Path::new(&source_path),
    )
}

#[tauri::command]
async fn install_skill_from_git(
    folder_path: Option<String>,
    scope: String,
    repo_url: String,
) -> AxonResult<Vec<SkillInfo>> {
    tokio::task::spawn_blocking(move || {
        skills_install_git(
            folder_path.as_deref().map(Path::new),
            &scope,
            &repo_url,
        )
    })
    .await
    .map_err(|e| AxonError::ProcessFailed(format!("Skill install worker failed: {e}")))?
}

#[tauri::command]
fn delete_skill(folder_path: Option<String>, skill_id: String) -> AxonResult<()> {
    skills_delete_skill(folder_path.as_deref().map(Path::new), &skill_id)
}

#[tauri::command]
fn probe_mcp_server(server: McpServerConfig) -> McpProbeResult {
    bridge_probe_mcp_server(&server)
}

#[tauri::command]
async fn detect_providers(folder_path: Option<String>) -> AxonResult<Vec<ProviderDetection>> {
    let global = load_global_config()?;
    let project = folder_path
        .as_deref()
        .and_then(|p| load_project_config(Path::new(p)).ok());
    Ok(detect_all_providers_async(global, project).await)
}

#[tauri::command]
async fn detect_single_provider(
    provider_id: String,
    folder_path: Option<String>,
) -> AxonResult<Option<ProviderDetection>> {
    let global = load_global_config()?;
    let project = folder_path
        .as_deref()
        .and_then(|p| load_project_config(Path::new(p)).ok());
    Ok(detect_single_provider_async(provider_id, global, project).await)
}

#[tauri::command]
async fn test_api_provider(
    provider: CustomApiProviderConfig,
    api_key_override: Option<String>,
) -> AxonResult<ApiProviderTestResult> {
    Ok(test_api_provider_async(provider, api_key_override).await)
}

#[tauri::command]
async fn test_custom_cli(cli: CustomCliConfig) -> AxonResult<CustomCliTestResult> {
    tokio::task::spawn_blocking(move || test_custom_cli_blocking(&cli))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Custom CLI probe task failed: {e}")))
}

#[tauri::command]
async fn discover_local_ai() -> AxonResult<Vec<LocalAiEndpointStatus>> {
    let global = load_global_config()?;
    Ok(discover_local_ai_endpoints(&global).await)
}

#[tauri::command]
async fn start_local_ai_server(
    backend: String,
    base_url: Option<String>,
) -> AxonResult<LocalAiActionResult> {
    start_or_test_local_ai(&backend, base_url.as_deref()).await
}

#[tauri::command]
async fn get_provider_quota_usage(
    provider_id: String,
    model: String,
) -> AxonResult<ProviderQuotaUsage> {
    Ok(fetch_provider_quota_usage(&provider_id, &model).await)
}

#[tauri::command]
fn set_direct_api_key(vendor: String, api_key: String) -> AxonResult<()> {
    SecretVault::set_api_key(&vendor, &api_key)
}

#[tauri::command]
fn delete_direct_api_key(vendor: String) -> AxonResult<()> {
    SecretVault::delete_api_key(&vendor)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn send_chat_turn(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    prompt: String,
    scoped_node: Option<FlowNode>,
    attachments: Vec<ChatAttachment>,
    graph: FlowGraph,
    config: ProjectConfig,
    session_id_override: Option<String>,
    isolated_session: Option<bool>,
    tagged_skills: Option<Vec<String>>,
    tagged_files: Option<Vec<String>>,
    tagged_nodes: Option<Vec<FlowNode>>,
    prior_messages: Option<Vec<ChatMessage>>,
    session_title: Option<String>,
    tagged_workflows: Option<Vec<WorkflowCanvas>>,
    pinned_agents: Option<Vec<String>>,
) -> AxonResult<ChatMessage> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    state
        .engine
        .run_chat_turn(
            app,
            root,
            prompt,
            scoped_node,
            attachments,
            graph,
            config,
            session_id_override,
            isolated_session.unwrap_or(false),
            tagged_skills.unwrap_or_default(),
            tagged_files.unwrap_or_default(),
            tagged_nodes.unwrap_or_default(),
            prior_messages,
            session_title,
            tagged_workflows.unwrap_or_default(),
            pinned_agents.unwrap_or_default(),
        )
        .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn spawn_subagent_turn(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    provider: String,
    model: String,
    role: String,
    task: String,
    file_scope: Option<Vec<String>>,
) -> AxonResult<SubagentRunSummary> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    state
        .engine
        .run_subagent(
            Some(app),
            root,
            SubagentSpec {
                id: String::new(),
                provider,
                model,
                role,
                task,
                file_scope: file_scope.unwrap_or_default(),
            },
        )
        .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn execute_flow_run(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    graph: FlowGraph,
    plan_only: bool,
    retry_from_node_id: Option<String>,
    workflow_id: Option<String>,
    workflow_name: Option<String>,
    resume_continuation: Option<bool>,
) -> AxonResult<RunRecord> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    if !plan_only {
        require_trusted(&state, &root)?;
    }
    state
        .engine
        .run_flow(
            app,
            root,
            graph,
            plan_only,
            retry_from_node_id,
            workflow_id,
            workflow_name,
            resume_continuation.unwrap_or(false),
        )
        .await
}

#[tauri::command]
fn dismiss_flow_continuation(app: AppHandle, folder_path: String) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    clear_flow_continuation(&root)?;
    let _ = app.emit(
        "workspace://flow-continuation",
        Option::<FlowContinuationState>::None,
    );
    Ok(())
}

#[tauri::command]
async fn voice_start_dictation(
    app: AppHandle,
    state: State<'_, AppState>,
    language: Option<String>,
) -> AxonResult<()> {
    let result = state.voice.start(app, language);
    if let Err(ref err) = result {
        state
            .diagnostics
            .log("error", "voice", &format!("Voice dictation start error: {err}"));
    }
    result
}

#[tauri::command]
async fn voice_stop_dictation(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AxonResult<Option<VoiceRecordingResult>> {
    let voice = state.voice.clone();
    tokio::task::spawn_blocking(move || voice.stop_and_collect(Some(&app)))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Voice stop task failed: {e}")))
}

#[tauri::command]
async fn voice_transcribe_offline(
    wav_base64: String,
    language: Option<String>,
) -> AxonResult<String> {
    tokio::task::spawn_blocking(move || transcribe_wav_offline(&wav_base64, language.as_deref()))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Offline speech fallback failed: {e}")))?
}

#[tauri::command]
fn stop_active_run(state: State<'_, AppState>) -> bool {
    state.engine.stop_active()
}

#[tauri::command]
fn respond_approval(state: State<'_, AppState>, request_id: String, approved: bool) -> bool {
    state.engine.resolve_approval(&request_id, approved)
}

#[tauri::command]
fn terminal_spawn(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    folder_path: String,
    cols: u16,
    rows: u16,
) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    state.terminal.spawn(app, id, &root, cols, rows)
}

#[tauri::command]
fn terminal_write(state: State<'_, AppState>, id: String, data: String) -> AxonResult<()> {
    state.terminal.write_input(&id, &data)
}

#[tauri::command]
fn terminal_resize(state: State<'_, AppState>, id: String, cols: u16, rows: u16) -> AxonResult<()> {
    state.terminal.resize(&id, cols, rows)
}

#[tauri::command]
fn terminal_kill(state: State<'_, AppState>, id: String) {
    state.terminal.kill(&id);
}

#[tauri::command]
fn terminal_kill_all(state: State<'_, AppState>) {
    state.terminal.kill_all();
}

#[tauri::command]
fn export_redacted_logs(state: State<'_, AppState>, destination_path: String) -> AxonResult<String> {
    state
        .diagnostics
        .export_bundle(PathBuf::from(destination_path).as_path())
}

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
async fn check_updates(channel: String) -> AxonResult<UpdateCheckResult> {
    check_github_updates(&channel).await
}

#[tauri::command]
async fn download_update(
    app: AppHandle,
    state: State<'_, AppState>,
    channel: String,
) -> AxonResult<StagedUpdateInfo> {
    download_github_update(Some(&app), &state.diagnostics, &channel).await
}

#[tauri::command]
async fn install_update(
    app: AppHandle,
    state: State<'_, AppState>,
    installer_path: String,
) -> AxonResult<()> {
    install_staged_update(app, &state.diagnostics, &installer_path)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let diagnostics = Arc::new(
        DiagnosticsLogger::open_default().expect("initialize diagnostics directory"),
    );

    let diag_for_panic = diagnostics.clone();
    std::panic::set_hook(Box::new(move |info| {
        let loc = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_else(|| "unknown".to_string());
        diag_for_panic.log("error", "panic", &format!("Panic at {loc}: {info}"));
    }));

    let trust_store = TrustStore::open_default().expect("initialize trust store");
    let tasks = BackgroundTaskManager::default();
    let terminal = TerminalManager::default();
    let engine = ExecutionEngine::new(diagnostics.clone(), tasks.clone());
    let voice = VoiceDictationManager::default();
    let app_state = AppState {
        trust_store,
        watcher: WorkspaceWatcher::default(),
        terminal,
        tasks,
        engine,
        voice,
        bridge: Arc::new(Mutex::new(None)),
        diagnostics,
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .setup(|app| {
            if let Some(main_win) = app.get_webview_window("main") {
                let _ = main_win.maximize();
            }
            let state = app.state::<AppState>();
            if let Some(handle) = start_harness_bridge(
                Some(app.handle().clone()),
                state.tasks.clone(),
                state.terminal.clone(),
                state.trust_store.clone(),
                state.engine.clone(),
            ) {
                state.engine.set_bridge(handle.clone());
                if let Ok(mut guard) = state.bridge.lock() {
                    *guard = Some(handle);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_workspace,
            get_global_config,
            update_global_config,
            list_trusted_folders,
            trust_workspace,
            revoke_workspace_trust,
            persist_graph,
            persist_workflows,
            get_project_memory,
            update_project_memory,
            read_media_file,
            persist_project_config,
            persist_chat_history,
            persist_chat_sessions,
            create_workspace_snapshot,
            list_workspace_snapshots,
            restore_workspace_snapshot,
            create_turn_checkpoint,
            restore_turn_checkpoint,
            scan_workspace_files,
            read_file_preview,
            write_workspace_file,
            create_workspace_file,
            create_workspace_dir,
            rename_workspace_file,
            rename_workspace_dir,
            duplicate_workspace_file,
            delete_workspace_file,
            delete_workspace_dir,
            search_workspace_files,
            git_workspace_status,
            git_file_diff,
            git_discard_file,
            git_stage_file,
            git_unstage_file,
            git_stage_all,
            git_commit,
            export_text_file,
            import_flow_json,
            read_attachment,
            reset_workspace_clean,
            browser_fetch,
            browser_webview_sync,
            browser_webview_set_zoom,
            browser_webview_navigate,
            browser_webview_action,
            browser_webview_close,
            browser_webview_hide_all,
            list_background_tasks,
            start_background_task,
            stop_background_task,
            remove_background_task,
            read_background_task_logs,
            list_skills,
            create_skill,
            install_skill_from_path,
            install_skill_from_git,
            delete_skill,
            probe_mcp_server,
            detect_providers,
            detect_single_provider,
            test_api_provider,
            test_custom_cli,
            discover_local_ai,
            start_local_ai_server,
            get_provider_quota_usage,
            set_direct_api_key,
            delete_direct_api_key,
            send_chat_turn,
            spawn_subagent_turn,
            execute_flow_run,
            dismiss_flow_continuation,
            voice_start_dictation,
            voice_stop_dictation,
            voice_transcribe_offline,
            stop_active_run,
            respond_approval,
            terminal_spawn,
            terminal_write,
            terminal_resize,
            terminal_kill,
            terminal_kill_all,
            export_redacted_logs,
            get_app_version,
            check_updates,
            download_update,
            install_update,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Axonweft");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            close_all_browser_webviews(app_handle);
            let state = app_handle.state::<AppState>();
            state.voice.stop(None);
            state.engine.stop_active();
            state.tasks.stop_all();
            state.terminal.kill_all();
        }
    });
}
