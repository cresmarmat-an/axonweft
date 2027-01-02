pub mod backends;
pub mod browser;
pub mod code_index;
pub mod compiler;
pub mod desktop;
pub mod devtools;
pub mod diagnostics;
pub mod engine;
pub mod error;
pub mod files;
pub mod git;
pub mod lsp;
pub mod mcp_bridge;
pub mod memory;
pub mod orchestrator;
pub mod privacy;
pub mod process;
pub mod project_db;
pub mod projects;
pub mod remote;
pub mod safety_guards;
pub mod scheduler;
pub mod security;
pub mod skills;
pub mod storage;
pub mod swarm;
pub mod symbols;
pub mod system_info;
pub mod tasks;
pub mod terminal;
pub mod timeline;
pub mod types;
pub mod updater;
pub mod usage;
pub mod voice;
pub mod worktree;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Position, RunEvent, Size, State,
    WindowEvent,
};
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
use crate::compiler::{
    auto_layout_graph, compile_graph, diff_flow_graphs, generate_flow_from_prompt,
};
use crate::devtools::{
    execute_http_playground, inspect_sqlite_schema, inspect_workspace_env, run_local_ci_gate,
    run_workspace_diagnostics, run_sqlite_readonly_query,
};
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
    detect_canvas_node_drift, git_apply_patch_text as git_apply_patch_impl,
    git_checkout_branch as git_checkout_impl, git_commit as git_commit_impl,
    git_create_pr as git_create_pr_impl, git_discard_file as git_discard_impl,
    git_fetch_pr_diff as git_fetch_pr_impl, git_file_diff as git_diff_impl,
    git_list_branches as git_list_branches_impl, git_load_graph_at_head,
    git_stage_all as git_stage_all_impl, git_stage_file as git_stage_impl,
    git_unstage_file as git_unstage_impl, git_workspace_status as git_status_impl,
};
use crate::mcp_bridge::{
    probe_mcp_server as bridge_probe_mcp_server, start_harness_bridge, HarnessBridgeHandle,
};
use crate::memory::{
    delete_pinned_doc, list_pinned_docs, load_memory_graph_layout as memory_load_graph_layout,
    load_or_init_project_memory, load_personal_memory, pin_doc_url,
    save_memory_graph_layout as memory_save_graph_layout, save_personal_memory,
    save_project_memory,
};
use crate::orchestrator::{
    local_fim_autocomplete, run_adversarial_loop, run_autonomous_mission, run_compare_arena,
    run_consensus_jury,
};
use crate::privacy::audit_workspace_dependencies;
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
    create_turn_checkpoint as storage_create_turn_checkpoint, detect_git_branch,
    is_window_rect_visible_on_monitors, list_snapshots, load_chat_messages, load_chat_sessions,
    load_global_config, load_graph, load_project_config, load_run_records, load_window_state,
    load_workflows, load_workspace_ui_session, reconcile_interrupted_state_on_open,
    record_recent_folder, reset_workspace_clean as storage_reset_workspace_clean, restore_snapshot,
    restore_turn_checkpoint as storage_restore_turn_checkpoint, rewrite_chat_messages,
    save_chat_sessions, save_global_config, save_graph, save_project_config, save_window_state,
    save_workflows, save_workspace_ui_session as storage_save_workspace_ui_session,
};
use crate::project_db::{
    delete_pinned_fact as db_delete_pinned_fact, invalidate_node_cache as db_invalidate_node_cache,
    list_pinned_facts as db_list_pinned_facts, load_wire_packets as db_load_wire_packets,
    refresh_pinned_fact_hashes as db_refresh_pinned_fact, update_wire_packet as db_update_wire_packet,
    upsert_pinned_fact as db_upsert_pinned_fact,
};
use crate::safety_guards::{
    analyze_change_impact as sg_analyze_change_impact,
    detect_schema_breaking_changes as sg_detect_schema_breaking_changes,
};
use crate::symbols::{
    check_canvas_architecture_boundaries as sym_check_arch_boundaries, find_related_files,
    index_workspace_symbols, reverse_map_workspace_to_graph,
};
use crate::system_info::{
    capture_screen_region_png_base64, detect_system_hardware, list_wsl_distros,
    pull_or_load_local_model,
};
use crate::tasks::BackgroundTaskManager;
use crate::terminal::TerminalManager;
use crate::timeline::{
    create_timeline_entry, delete_mission, export_audit_bundle, get_telemetry_summary,
    list_missions, list_run_manifests, list_timeline_entries, restore_timeline_entry,
    send_webhook_notification, upsert_mission,
};
use crate::code_index::{build_or_refresh_code_index, search_semantic_codebase as search_code_index};
use crate::desktop::{
    capture_desktop_context as desktop_capture_context,
    list_open_desktop_windows as desktop_list_windows,
};
use crate::lsp::LspManager;
use crate::projects::{
    create_general_project as projects_create, delete_general_project as projects_delete,
    import_file_to_project as projects_import_file, list_general_projects as projects_list,
    update_general_project as projects_update,
};
use crate::remote::RemoteCompanionManager;
use crate::scheduler::compute_next_run_at;
use crate::swarm::{
    delete_agent_persona as swarm_delete_persona, delete_custom_team as swarm_delete_team,
    delete_swarm_run as swarm_delete_run, export_swarm_to_flow_graph,
    hot_swap_swarm_worker_model as swarm_hot_swap, launch_swarm_run as swarm_launch_run,
    list_agent_personas as swarm_list_personas, list_custom_teams as swarm_list_teams,
    list_swarm_runs as swarm_list_runs, load_swarm_run as swarm_load_run,
    merge_swarm_worktrees as swarm_merge_worktrees, save_agent_persona as swarm_save_persona,
    save_custom_team as swarm_save_team, steer_swarm_worker as swarm_steer_worker,
    toggle_pause_swarm_worker as swarm_toggle_pause, SwarmManager,
};
use crate::types::{
    AdversarialResult, AgentPersona, ApiProviderTestResult, ArchitectureViolation,
    BackgroundTaskInfo, BrowserFetchResult, ChatAttachment, ChatMessage, ChatSession,
    CodeIndexStatus, CodeSymbol, CompareArenaResult, CompareModelTarget, CompiledSpec,
    CustomApiProviderConfig, CustomCliConfig, CustomCliTestResult, CustomTeam,
    DependencyAuditIssue,
    DesktopContextSnapshot, DesktopWindowInfo, EnvCheckEntry, FileEntry, FilePreview,
    FlowContinuationState, FlowDebugState, FlowGraph, FlowNode, GeneralProject, GitBranchInfo,
    GitPrInfo, GitWorkspaceStatus, GlobalConfig, GraphDiffSummary, HttpPlaygroundRequest,
    HttpPlaygroundResponse, ImpactReport, JuryResult, LocalAiActionResult, LocalAiEndpointStatus,
    LspHoverInfo, LspServerStatus, McpProbeResult, McpServerConfig, MediaFilePayload,
    MemoryNodePosition, MissionRecord, NodeDriftBadge, PersonalMemory, PinnedDoc, PinnedFact,
    ProjectConfig,
    ProjectMemory, ProviderDetection, ProviderQuotaUsage, QuotaLimitResolution,
    RemoteCompanionConfig,
    RemoteCompanionStatus, RunManifest, RunRecord, SchemaSafetyIssue, SearchMatch,
    SemanticCodeChunk, SkillInfo, SnapshotMeta, SqliteQueryResult, SqliteTableSummary,
    StagedUpdateInfo, SubagentRunSummary, SubagentSpec, SwarmMergeReport, SwarmRun,
    SystemHardwareInfo, TelemetrySummary, TimelineEntry, TurnRevertResult, UpdateCheckResult,
    VoiceRecordingResult, WebhookConfig, WindowBoundsState, WirePacket, WorkflowCanvas,
    WorkspaceDiagnostic, WorkspaceLoadResult, WslDistroInfo,
};
use crate::updater::{
    check_github_updates, download_github_update, install_staged_update,
};
use crate::usage::fetch_provider_quota_usage;
use crate::voice::{transcribe_wav_offline, VoiceDictationManager};
use crate::worktree::{
    create_worktree as wt_create_worktree, get_worktree_diff as wt_get_diff,
    list_worktrees as wt_list_worktrees, merge_worktree_into_workspace as wt_merge_worktree,
    remove_worktree as wt_remove_worktree,
};

pub struct AppState {
    pub trust_store: TrustStore,
    pub watcher: WorkspaceWatcher,
    pub terminal: TerminalManager,
    pub tasks: BackgroundTaskManager,
    pub engine: ExecutionEngine,
    pub voice: VoiceDictationManager,
    pub swarm: Arc<SwarmManager>,
    pub lsp: LspManager,
    pub remote: RemoteCompanionManager,
    pub bridge: Arc<Mutex<Option<HarnessBridgeHandle>>>,
    pub diagnostics: Arc<DiagnosticsLogger>,
    pub window_bounds: Arc<Mutex<WindowBoundsState>>,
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
    state.remote.set_active_workspace(root.clone());
    if load_global_config()
        .map(|g| g.desktop.semantic_index_enabled)
        .unwrap_or(true)
    {
        let root_for_idx = root.clone();
        std::thread::spawn(move || {
            let _ = build_or_refresh_code_index(&root_for_idx);
        });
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
fn get_workspace_ui_session(folder_path: String) -> Option<serde_json::Value> {
    load_workspace_ui_session(&folder_path)
}

#[tauri::command]
fn save_workspace_ui_session(folder_path: String, session: serde_json::Value) -> AxonResult<()> {
    storage_save_workspace_ui_session(&folder_path, session)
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
    worktree_id: Option<String>,
    tagged_doc_ids: Option<Vec<String>>,
    draft_on_canvas: Option<bool>,
    active_agent_id: Option<String>,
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
            worktree_id,
            tagged_doc_ids.unwrap_or_default(),
            draft_on_canvas.unwrap_or(false),
            active_agent_id,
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
    agent_id: Option<String>,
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
                agent_id,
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
    dirty_only: Option<bool>,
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
            dirty_only.unwrap_or(false),
        )
        .await
}

#[tauri::command]
fn flow_debug_control(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
) -> FlowDebugState {
    state.engine.debug_control(&app, &action)
}

#[tauri::command]
fn get_wire_packets(folder_path: String, workflow_id: String) -> AxonResult<Vec<WirePacket>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    db_load_wire_packets(&root, &workflow_id)
}

#[tauri::command]
fn save_wire_packet_override(
    app: AppHandle,
    folder_path: String,
    workflow_id: String,
    edge_id: String,
    payload_json: String,
    pinned: bool,
) -> AxonResult<WirePacket> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    let updated = db_update_wire_packet(&root, &workflow_id, &edge_id, &payload_json, pinned)?;
    let _ = app.emit("flow://wire-packet", &updated);
    Ok(updated)
}

#[tauri::command]
fn invalidate_flow_cache(folder_path: String, workflow_id: String) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    db_invalidate_node_cache(&root, &workflow_id)
}

#[tauri::command]
fn check_architecture_boundaries(
    folder_path: String,
    graph: FlowGraph,
) -> AxonResult<Vec<ArchitectureViolation>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    sym_check_arch_boundaries(&root, &graph)
}

#[tauri::command]
fn analyze_files_impact(folder_path: String, files: Vec<String>) -> AxonResult<ImpactReport> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    sg_analyze_change_impact(&root, &files)
}

#[tauri::command]
fn check_schema_breaking_changes(folder_path: String) -> AxonResult<Vec<SchemaSafetyIssue>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    sg_detect_schema_breaking_changes(&root)
}

#[tauri::command]
fn list_pinned_facts(folder_path: String) -> AxonResult<Vec<PinnedFact>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    db_list_pinned_facts(&root)
}

#[tauri::command]
fn upsert_pinned_fact(
    folder_path: String,
    statement: String,
    category: String,
    linked_files: Vec<String>,
) -> AxonResult<PinnedFact> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    db_upsert_pinned_fact(&root, &statement, &category, linked_files, "user")
}

#[tauri::command]
fn refresh_pinned_fact(folder_path: String, fact_id: String) -> AxonResult<Vec<PinnedFact>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    db_refresh_pinned_fact(&root, &fact_id)
}

#[tauri::command]
fn delete_pinned_fact(folder_path: String, fact_id: String) -> AxonResult<Vec<PinnedFact>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    db_delete_pinned_fact(&root, &fact_id)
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
fn resolve_quota_limit_prompt(
    state: State<'_, AppState>,
    resolution: QuotaLimitResolution,
) -> bool {
    state.engine.resolve_quota_prompt(resolution)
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

#[tauri::command]
fn tidy_flow_graph(graph: FlowGraph) -> FlowGraph {
    auto_layout_graph(&graph)
}

#[tauri::command]
fn generate_flow_from_goal(goal: String, verify_command: Option<String>) -> FlowGraph {
    generate_flow_from_prompt(&goal, verify_command.as_deref())
}

#[tauri::command]
fn reverse_map_repo_to_flow(folder_path: String) -> AxonResult<FlowGraph> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    reverse_map_workspace_to_graph(&root)
}

#[tauri::command]
fn diff_graph_against_head(
    folder_path: String,
    graph: FlowGraph,
    workflow_id: Option<String>,
) -> AxonResult<GraphDiffSummary> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    let head_graph = git_load_graph_at_head(&root, workflow_id.as_deref()).unwrap_or_default();
    Ok(diff_flow_graphs(&head_graph, &graph))
}

#[tauri::command]
fn detect_node_drift(folder_path: String, graph: FlowGraph) -> AxonResult<Vec<NodeDriftBadge>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    detect_canvas_node_drift(&root, &graph)
}

#[tauri::command]
fn list_workspace_symbols(
    folder_path: String,
    query: Option<String>,
) -> AxonResult<Vec<CodeSymbol>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    index_workspace_symbols(&root, query.as_deref())
}

#[tauri::command]
fn find_related_workspace_files(
    folder_path: String,
    rel_path: String,
) -> AxonResult<Vec<String>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    find_related_files(&root, &rel_path)
}

#[tauri::command]
fn get_personal_memory() -> AxonResult<PersonalMemory> {
    load_personal_memory()
}

#[tauri::command]
fn load_memory_graph_layout(
    folder_path: String,
) -> AxonResult<BTreeMap<String, MemoryNodePosition>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    memory_load_graph_layout(&root)
}

#[tauri::command]
fn save_memory_graph_layout(
    folder_path: String,
    positions: BTreeMap<String, MemoryNodePosition>,
) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    memory_save_graph_layout(&root, &positions)
}

#[tauri::command]
fn update_personal_memory(memory: PersonalMemory) -> AxonResult<PersonalMemory> {
    save_personal_memory(&memory)
}

#[tauri::command]
fn get_pinned_docs(folder_path: String) -> AxonResult<Vec<PinnedDoc>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    list_pinned_docs(&root)
}

#[tauri::command]
async fn add_pinned_doc(
    folder_path: String,
    url: String,
    title: Option<String>,
) -> AxonResult<PinnedDoc> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    pin_doc_url(&root, title.as_deref(), &url).await
}

#[tauri::command]
fn remove_pinned_doc(folder_path: String, id: String) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    delete_pinned_doc(&root, &id)
}

#[tauri::command]
fn create_git_worktree(
    state: State<'_, AppState>,
    folder_path: String,
    label: String,
) -> AxonResult<crate::types::WorktreeInfo> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    wt_create_worktree(&root, &label)
}

#[tauri::command]
fn list_git_worktrees(folder_path: String) -> AxonResult<Vec<crate::types::WorktreeInfo>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    wt_list_worktrees(&root)
}

#[tauri::command]
fn diff_git_worktree(
    folder_path: String,
    worktree_id: String,
) -> AxonResult<(String, Vec<String>)> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    wt_get_diff(&root, &worktree_id)
}

#[tauri::command]
fn merge_git_worktree(
    state: State<'_, AppState>,
    folder_path: String,
    worktree_id: String,
) -> AxonResult<usize> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    wt_merge_worktree(&root, &worktree_id)
}

#[tauri::command]
fn remove_git_worktree(
    state: State<'_, AppState>,
    folder_path: String,
    worktree_id: String,
) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    wt_remove_worktree(&root, &worktree_id)
}

#[tauri::command]
async fn start_compare_arena(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    prompt: String,
    targets: Vec<CompareModelTarget>,
    verify_command: Option<String>,
) -> AxonResult<CompareArenaResult> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    run_compare_arena(&state.engine, Some(app), root, prompt, targets, verify_command).await
}

#[tauri::command]
async fn start_consensus_jury(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    prompt: String,
    targets: Vec<CompareModelTarget>,
) -> AxonResult<JuryResult> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    run_consensus_jury(&state.engine, Some(app), root, prompt, targets).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn start_adversarial_loop(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    task: String,
    builder: CompareModelTarget,
    breaker: CompareModelTarget,
    verify_command: Option<String>,
    max_rounds: Option<u8>,
) -> AxonResult<AdversarialResult> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    run_adversarial_loop(
        &state.engine,
        Some(app),
        root,
        task,
        builder,
        breaker,
        verify_command,
        max_rounds.unwrap_or(2),
    )
    .await
}

#[tauri::command]
fn get_system_hardware_info() -> SystemHardwareInfo {
    detect_system_hardware()
}

#[tauri::command]
async fn pull_local_ai_model(
    app: AppHandle,
    backend: String,
    model_tag: String,
    base_url: Option<String>,
) -> AxonResult<String> {
    let _ = base_url;
    tokio::task::spawn_blocking(move || pull_or_load_local_model(&app, &backend, &model_tag))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Local model pull task failed: {e}")))?
}

#[tauri::command]
fn get_wsl_distros() -> Vec<WslDistroInfo> {
    list_wsl_distros()
}

#[tauri::command]
fn capture_screen_region(x: i32, y: i32, width: i32, height: i32) -> AxonResult<String> {
    capture_screen_region_png_base64(x, y, width, height)
}

#[tauri::command]
async fn get_workspace_diagnostics(folder_path: String) -> AxonResult<Vec<WorkspaceDiagnostic>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    tokio::task::spawn_blocking(move || run_workspace_diagnostics(&root))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Diagnostics task failed: {e}")))?
}

#[tauri::command]
async fn http_playground_send(req: HttpPlaygroundRequest) -> AxonResult<HttpPlaygroundResponse> {
    let global = load_global_config()?;
    execute_http_playground(req, &global).await
}

#[tauri::command]
fn check_workspace_env(folder_path: String) -> AxonResult<Vec<EnvCheckEntry>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    inspect_workspace_env(&root)
}

#[tauri::command]
fn sqlite_inspect_schema(
    folder_path: String,
    rel_db_path: String,
) -> AxonResult<Vec<SqliteTableSummary>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    inspect_sqlite_schema(&root, &rel_db_path)
}

#[tauri::command]
fn sqlite_run_query(
    folder_path: String,
    rel_db_path: String,
    sql: String,
) -> AxonResult<SqliteQueryResult> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    run_sqlite_readonly_query(&root, &rel_db_path, &sql)
}

#[tauri::command]
async fn run_pre_push_ci_gate(
    state: State<'_, AppState>,
    folder_path: String,
) -> AxonResult<serde_json::Value> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    tokio::task::spawn_blocking(move || run_local_ci_gate(&root))
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Local CI gate task failed: {e}")))?
}

#[tauri::command]
fn git_apply_hunk_patch(
    state: State<'_, AppState>,
    folder_path: String,
    patch: String,
    reverse: bool,
) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    git_apply_patch_impl(&root, &patch, reverse)
}

#[tauri::command]
fn git_list_branches(folder_path: String) -> AxonResult<Vec<GitBranchInfo>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    git_list_branches_impl(&root)
}

#[tauri::command]
fn git_checkout_branch(
    state: State<'_, AppState>,
    folder_path: String,
    branch: String,
    create: bool,
) -> AxonResult<String> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    git_checkout_impl(&root, &branch, create)
}

#[tauri::command]
fn git_create_pr(
    state: State<'_, AppState>,
    folder_path: String,
    title: String,
    body: String,
    base: Option<String>,
) -> AxonResult<String> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    git_create_pr_impl(&root, &title, &body, base.as_deref())
}

#[tauri::command]
fn git_fetch_pr_diff(folder_path: String, pr_ref: String) -> AxonResult<GitPrInfo> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    git_fetch_pr_impl(&root, &pr_ref)
}

#[tauri::command]
fn create_workspace_timeline_entry(
    state: State<'_, AppState>,
    folder_path: String,
    label: String,
) -> AxonResult<TimelineEntry> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    create_timeline_entry(&root, &label)
}

#[tauri::command]
fn list_workspace_timeline_entries(folder_path: String) -> AxonResult<Vec<TimelineEntry>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    list_timeline_entries(&root)
}

#[tauri::command]
fn restore_workspace_timeline_entry(
    state: State<'_, AppState>,
    folder_path: String,
    entry_id: String,
) -> AxonResult<TurnRevertResult> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    restore_timeline_entry(&root, &entry_id)
}

#[tauri::command]
fn get_run_manifests(folder_path: String) -> AxonResult<Vec<RunManifest>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    list_run_manifests(&root)
}

#[tauri::command]
fn get_usage_telemetry() -> AxonResult<TelemetrySummary> {
    get_telemetry_summary()
}

#[tauri::command]
fn export_workspace_audit_bundle(
    folder_path: String,
    destination_path: String,
) -> AxonResult<String> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    export_audit_bundle(&root, Path::new(&destination_path))
}

#[tauri::command]
fn audit_dependencies(folder_path: String) -> AxonResult<Vec<DependencyAuditIssue>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    audit_workspace_dependencies(&root)
}

#[tauri::command]
async fn test_webhook_config(config: WebhookConfig) -> AxonResult<bool> {
    let mut global = load_global_config().unwrap_or_default();
    global.webhook = config;
    global.webhook.enabled = true;
    global.webhook.notify_on_complete = true;
    send_webhook_notification(
        &global,
        "complete",
        "Axonweft Webhook Test: connection verified from settings.",
    )
    .await?;
    Ok(true)
}

#[tauri::command]
fn list_workspace_missions(folder_path: String) -> AxonResult<Vec<MissionRecord>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    list_missions(&root)
}

#[tauri::command]
fn save_workspace_mission(
    folder_path: String,
    mut mission: MissionRecord,
) -> AxonResult<MissionRecord> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    if mission.enabled && mission.next_run_at.is_none() {
        mission.next_run_at = compute_next_run_at(&mission.schedule, chrono::Utc::now());
    }
    upsert_mission(&root, mission)
}

#[tauri::command]
fn remove_workspace_mission(folder_path: String, mission_id: String) -> AxonResult<()> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    delete_mission(&root, &mission_id)
}

#[tauri::command]
async fn launch_workspace_mission(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    mission: MissionRecord,
) -> AxonResult<MissionRecord> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    run_autonomous_mission(&state.engine, Some(app), root, mission).await
}

#[tauri::command]
async fn request_local_autocomplete(
    prefix: String,
    suffix: String,
    language: String,
) -> AxonResult<String> {
    let global = load_global_config()?;
    local_fim_autocomplete(&global, &prefix, &suffix, &language).await
}

#[tauri::command]
fn list_general_projects() -> AxonResult<Vec<GeneralProject>> {
    projects_list()
}

#[tauri::command]
fn create_general_project(
    name: String,
    description: String,
    instructions: String,
    icon_color: Option<String>,
) -> AxonResult<GeneralProject> {
    projects_create(&name, &description, &instructions, icon_color.as_deref())
}

#[tauri::command]
fn update_general_project(
    project_id: String,
    name: Option<String>,
    description: Option<String>,
    instructions: Option<String>,
    pinned_urls: Option<Vec<String>>,
) -> AxonResult<GeneralProject> {
    projects_update(
        &project_id,
        name.as_deref(),
        description.as_deref(),
        instructions.as_deref(),
        pinned_urls,
    )
}

#[tauri::command]
fn delete_general_project(project_id: String) -> AxonResult<Vec<GeneralProject>> {
    projects_delete(&project_id)
}

#[tauri::command]
fn import_file_to_project(project_id: String, source_path: String) -> AxonResult<GeneralProject> {
    projects_import_file(&project_id, &source_path)
}

#[tauri::command]
fn list_agent_personas(folder_path: Option<String>) -> AxonResult<Vec<AgentPersona>> {
    let p = folder_path.as_deref().map(Path::new);
    swarm_list_personas(p)
}

#[tauri::command]
fn save_agent_persona(
    folder_path: Option<String>,
    scope: String,
    persona: AgentPersona,
) -> AxonResult<AgentPersona> {
    let p = folder_path.as_deref().map(Path::new);
    swarm_save_persona(p, &scope, persona)
}

#[tauri::command]
fn delete_agent_persona(
    folder_path: Option<String>,
    persona_id: String,
) -> AxonResult<Vec<AgentPersona>> {
    let p = folder_path.as_deref().map(Path::new);
    swarm_delete_persona(p, &persona_id)
}

#[tauri::command]
fn list_custom_teams(folder_path: Option<String>) -> AxonResult<Vec<CustomTeam>> {
    let p = folder_path.as_deref().map(Path::new);
    swarm_list_teams(p)
}

#[tauri::command]
fn save_custom_team(
    folder_path: Option<String>,
    scope: String,
    team: CustomTeam,
) -> AxonResult<CustomTeam> {
    let p = folder_path.as_deref().map(Path::new);
    swarm_save_team(p, &scope, team)
}

#[tauri::command]
fn delete_custom_team(
    folder_path: Option<String>,
    team_id: String,
) -> AxonResult<Vec<CustomTeam>> {
    let p = folder_path.as_deref().map(Path::new);
    swarm_delete_team(p, &team_id)
}

#[tauri::command]
fn list_swarm_runs(folder_path: String) -> AxonResult<Vec<SwarmRun>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    swarm_list_runs(&root)
}

#[tauri::command]
async fn launch_swarm_run(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    goal: String,
    preset_id: Option<String>,
    persona_ids: Vec<String>,
    use_worktrees: bool,
) -> AxonResult<SwarmRun> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    swarm_launch_run(
        app,
        state.engine.clone(),
        state.swarm.clone(),
        folder_path,
        goal,
        preset_id,
        persona_ids,
        use_worktrees,
    )
    .await
}

#[tauri::command]
fn steer_swarm_worker(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    swarm_id: String,
    task_id: String,
    instruction: String,
) -> AxonResult<SwarmRun> {
    swarm_steer_worker(&app, &state.swarm, &folder_path, &swarm_id, &task_id, &instruction)
}

#[tauri::command]
fn toggle_pause_swarm_worker(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    swarm_id: String,
    task_id: String,
    paused: bool,
) -> AxonResult<SwarmRun> {
    swarm_toggle_pause(&app, &state.swarm, &folder_path, &swarm_id, &task_id, paused)
}

#[tauri::command]
fn hot_swap_swarm_worker_model(
    app: AppHandle,
    folder_path: String,
    swarm_id: String,
    task_id: String,
    provider: String,
    model: String,
) -> AxonResult<SwarmRun> {
    swarm_hot_swap(&app, &folder_path, &swarm_id, &task_id, &provider, &model)
}

#[tauri::command]
fn stop_swarm_run(state: State<'_, AppState>, swarm_id: String) -> bool {
    state.swarm.stop_swarm(&swarm_id)
}

#[tauri::command]
fn delete_swarm_run(folder_path: String, swarm_id: String) -> AxonResult<Vec<SwarmRun>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    swarm_delete_run(&root, &swarm_id)
}

#[tauri::command]
async fn merge_swarm_worktrees(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    swarm_id: String,
    verify_command: Option<String>,
) -> AxonResult<SwarmMergeReport> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    require_trusted(&state, &root)?;
    swarm_merge_worktrees(&app, &folder_path, &swarm_id, verify_command).await
}

#[tauri::command]
fn export_swarm_to_canvas(folder_path: String, swarm_id: String) -> AxonResult<FlowGraph> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    let run = swarm_load_run(&root, &swarm_id)?;
    Ok(export_swarm_to_flow_graph(&run))
}

#[tauri::command]
fn list_open_desktop_windows() -> AxonResult<Vec<DesktopWindowInfo>> {
    desktop_list_windows()
}

#[tauri::command]
fn capture_desktop_context(
    window_title: Option<String>,
    process_name: Option<String>,
    include_clipboard: bool,
    include_screenshot: bool,
) -> AxonResult<DesktopContextSnapshot> {
    desktop_capture_context(window_title, process_name, include_clipboard, include_screenshot)
}

#[tauri::command]
fn get_lsp_status(
    state: State<'_, AppState>,
    folder_path: String,
) -> AxonResult<Vec<LspServerStatus>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    Ok(state.lsp.status(&root))
}

#[tauri::command]
fn lsp_check_file(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
    content: String,
) -> AxonResult<Vec<WorkspaceDiagnostic>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    state.lsp.check_file_diagnostics(&root, &rel_path, &content)
}

#[tauri::command]
fn lsp_hover_symbol(
    state: State<'_, AppState>,
    folder_path: String,
    rel_path: String,
    line: usize,
    col: usize,
) -> AxonResult<Option<LspHoverInfo>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    state.lsp.hover_symbol(&root, &rel_path, line, col)
}

#[tauri::command]
fn refresh_code_index(folder_path: String) -> AxonResult<CodeIndexStatus> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    build_or_refresh_code_index(&root)
}

#[tauri::command]
fn search_semantic_codebase(
    folder_path: String,
    query: String,
    limit: Option<usize>,
) -> AxonResult<Vec<SemanticCodeChunk>> {
    let root = canonicalize_root(Path::new(&folder_path))?;
    search_code_index(&root, &query, limit.unwrap_or(10))
}

#[tauri::command]
fn get_remote_companion_status(state: State<'_, AppState>) -> RemoteCompanionStatus {
    state.remote.status(&state.swarm)
}

#[tauri::command]
async fn start_remote_companion(
    app: AppHandle,
    state: State<'_, AppState>,
    config: RemoteCompanionConfig,
) -> AxonResult<RemoteCompanionStatus> {
    state
        .remote
        .start(app, state.engine.clone(), state.swarm.clone(), config)
        .await
}

#[tauri::command]
fn stop_remote_companion(state: State<'_, AppState>) -> RemoteCompanionStatus {
    state.remote.stop();
    state.remote.status(&state.swarm)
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
    let swarm = Arc::new(SwarmManager::new());
    let lsp = LspManager::new();
    let remote = RemoteCompanionManager::new();
    let saved_window_state = load_window_state();
    let window_bounds = Arc::new(Mutex::new(
        saved_window_state.clone().unwrap_or_default(),
    ));
    let app_state = AppState {
        trust_store,
        watcher: WorkspaceWatcher::default(),
        terminal,
        tasks,
        engine,
        voice,
        swarm,
        lsp,
        remote,
        bridge: Arc::new(Mutex::new(None)),
        diagnostics,
        window_bounds: window_bounds.clone(),
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .setup(move |app| {
            if let Some(main_win) = app.get_webview_window("main") {
                let initial = saved_window_state.clone().unwrap_or_default();
                let monitors: Vec<(i32, i32, u32, u32)> = main_win
                    .available_monitors()
                    .unwrap_or_default()
                    .into_iter()
                    .map(|m| {
                        let pos = m.position();
                        let size = m.size();
                        (pos.x, pos.y, size.width, size.height)
                    })
                    .collect();
                let w = initial.width.max(640);
                let h = initial.height.max(480);
                let _ = main_win.set_size(Size::Physical(PhysicalSize::new(w, h)));
                if saved_window_state.is_some()
                    && is_window_rect_visible_on_monitors(initial.x, initial.y, w, h, &monitors)
                {
                    let _ = main_win.set_position(Position::Physical(PhysicalPosition::new(
                        initial.x, initial.y,
                    )));
                } else {
                    let _ = main_win.center();
                }
                if initial.maximized {
                    let _ = main_win.maximize();
                }
                let _ = main_win.show();
                let _ = main_win.set_focus();

                let bounds_ref = window_bounds.clone();
                let win_ref = main_win.clone();
                let last_persisted = Arc::new(Mutex::new(
                    std::time::Instant::now()
                        .checked_sub(std::time::Duration::from_secs(5))
                        .unwrap_or_else(std::time::Instant::now),
                ));
                main_win.on_window_event(move |event| {
                    let force_flush = matches!(
                        event,
                        WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed
                    );
                    if !force_flush
                        && !matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_))
                    {
                        return;
                    }
                    let minimized = win_ref.is_minimized().unwrap_or(false);
                    let snapshot = {
                        let Ok(mut guard) = bounds_ref.lock() else {
                            return;
                        };
                        if !minimized {
                            let is_max = win_ref.is_maximized().unwrap_or(false);
                            guard.maximized = is_max;
                            if !is_max {
                                if let (Ok(pos), Ok(size)) =
                                    (win_ref.outer_position(), win_ref.inner_size())
                                {
                                    if size.width >= 320
                                        && size.height >= 240
                                        && pos.x > -16_000
                                        && pos.y > -16_000
                                    {
                                        guard.x = pos.x;
                                        guard.y = pos.y;
                                        guard.width = size.width;
                                        guard.height = size.height;
                                    }
                                }
                            }
                        }
                        guard.clone()
                    };

                    let should_write = if force_flush {
                        true
                    } else if let Ok(mut ts) = last_persisted.lock() {
                        if ts.elapsed() >= std::time::Duration::from_millis(400) {
                            *ts = std::time::Instant::now();
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    };
                    if should_write {
                        let _ = save_window_state(&snapshot);
                    }
                });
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

            if let (Ok(open_i), Ok(quit_i)) = (
                MenuItem::with_id(app, "tray_open", "Open Axonweft", true, None::<&str>),
                MenuItem::with_id(app, "tray_quit", "Quit Axonweft", true, None::<&str>),
            ) {
                if let Ok(menu) = Menu::with_items(app, &[&open_i, &quit_i]) {
                    let mut builder = TrayIconBuilder::with_id("axonweft-tray")
                        .menu(&menu)
                        .tooltip("Axonweft")
                        .on_menu_event(|app_h, ev| match ev.id.as_ref() {
                            "tray_open" => {
                                if let Some(w) = app_h.get_webview_window("main") {
                                    let _ = w.show();
                                    let _ = w.unminimize();
                                    let _ = w.set_focus();
                                }
                            }
                            "tray_quit" => {
                                app_h.exit(0);
                            }
                            _ => {}
                        })
                        .on_tray_icon_event(|tray, event| {
                            if let TrayIconEvent::Click {
                                button: MouseButton::Left,
                                button_state: MouseButtonState::Up,
                                ..
                            } = event
                            {
                                let app_h = tray.app_handle();
                                if let Some(w) = app_h.get_webview_window("main") {
                                    let _ = w.show();
                                    let _ = w.unminimize();
                                    let _ = w.set_focus();
                                }
                            }
                        });
                    if let Some(icon) = app.default_window_icon().cloned() {
                        builder = builder.icon(icon);
                    }
                    let _ = builder.build(app);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_workspace,
            get_global_config,
            update_global_config,
            get_workspace_ui_session,
            save_workspace_ui_session,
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
            resolve_quota_limit_prompt,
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
            tidy_flow_graph,
            generate_flow_from_goal,
            reverse_map_repo_to_flow,
            diff_graph_against_head,
            detect_node_drift,
            list_workspace_symbols,
            find_related_workspace_files,
            get_personal_memory,
            update_personal_memory,
            load_memory_graph_layout,
            save_memory_graph_layout,
            get_pinned_docs,
            add_pinned_doc,
            remove_pinned_doc,
            create_git_worktree,
            list_git_worktrees,
            diff_git_worktree,
            merge_git_worktree,
            remove_git_worktree,
            start_compare_arena,
            start_consensus_jury,
            start_adversarial_loop,
            get_system_hardware_info,
            pull_local_ai_model,
            get_wsl_distros,
            capture_screen_region,
            get_workspace_diagnostics,
            http_playground_send,
            check_workspace_env,
            sqlite_inspect_schema,
            sqlite_run_query,
            run_pre_push_ci_gate,
            git_apply_hunk_patch,
            git_list_branches,
            git_checkout_branch,
            git_create_pr,
            git_fetch_pr_diff,
            create_workspace_timeline_entry,
            list_workspace_timeline_entries,
            restore_workspace_timeline_entry,
            get_run_manifests,
            get_usage_telemetry,
            export_workspace_audit_bundle,
            audit_dependencies,
            test_webhook_config,
            list_workspace_missions,
            save_workspace_mission,
            remove_workspace_mission,
            launch_workspace_mission,
            request_local_autocomplete,
            list_general_projects,
            create_general_project,
            update_general_project,
            delete_general_project,
            import_file_to_project,
            list_agent_personas,
            save_agent_persona,
            delete_agent_persona,
            list_custom_teams,
            save_custom_team,
            delete_custom_team,
            list_swarm_runs,
            launch_swarm_run,
            steer_swarm_worker,
            toggle_pause_swarm_worker,
            hot_swap_swarm_worker_model,
            stop_swarm_run,
            delete_swarm_run,
            merge_swarm_worktrees,
            export_swarm_to_canvas,
            list_open_desktop_windows,
            capture_desktop_context,
            get_lsp_status,
            lsp_check_file,
            lsp_hover_symbol,
            refresh_code_index,
            search_semantic_codebase,
            get_remote_companion_status,
            start_remote_companion,
            stop_remote_companion,
            flow_debug_control,
            get_wire_packets,
            save_wire_packet_override,
            invalidate_flow_cache,
            check_architecture_boundaries,
            analyze_files_impact,
            check_schema_breaking_changes,
            list_pinned_facts,
            upsert_pinned_fact,
            refresh_pinned_fact,
            delete_pinned_fact,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Axonweft");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<AppState>();
            if let Ok(guard) = state.window_bounds.lock() {
                let _ = save_window_state(&guard);
            }
            close_all_browser_webviews(app_handle);
            state.voice.stop(None);
            state.swarm.stop_all();
            state.lsp.shutdown_all();
            state.remote.stop();
            state.engine.stop_active();
            state.tasks.stop_all();
            state.terminal.kill_all();
        }
    });
}
