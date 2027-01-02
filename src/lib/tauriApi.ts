import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import type {
  AdversarialResult,
  AgentEvent,
  AgentPersona,
  ApiProviderTestResult,
  ArchitectureViolation,
  BackgroundTaskInfo,
  BrowserFetchResult,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  CodeIndexStatus,
  CodeSymbol,
  CompareArenaResult,
  CompareModelTarget,
  CompiledSpec,
  CustomApiProviderConfig,
  CustomCliConfig,
  CustomCliTestResult,
  CustomTeam,
  DependencyAuditIssue,
  DesktopContextSnapshot,
  DesktopWindowInfo,
  EnvCheckEntry,
  FileEntry,
  FilePreview,
  FlowContinuationState,
  FlowDebugState,
  FlowGraph,
  FlowNode,
  GeneralProject,
  GitBranchInfo,
  GitPrInfo,
  GitWorkspaceStatus,
  GlobalConfig,
  GraphDiffSummary,
  HttpPlaygroundRequest,
  HttpPlaygroundResponse,
  ImpactReport,
  JuryResult,
  LocalAiActionResult,
  LocalAiEndpointStatus,
  LspHoverInfo,
  LspServerStatus,
  McpProbeResult,
  McpServerConfig,
  MediaFilePayload,
  MemoryNodePosition,
  MissionRecord,
  NodeDriftBadge,
  NodeStateEvent,
  PersonalMemory,
  PinnedDoc,
  PinnedFact,
  ProjectConfig,
  ProjectMemory,
  ProviderDetection,
  ProviderQuotaUsage,
  QuotaLimitPromptPayload,
  QuotaLimitResolution,
  RemoteCompanionConfig,
  RemoteCompanionStatus,
  RunManifest,
  RunRecord,
  SchemaSafetyIssue,
  SearchMatch,
  SemanticCodeChunk,
  SkillInfo,
  SnapshotMeta,
  SqliteQueryResult,
  SqliteTableSummary,
  StagedUpdateInfo,
  SubagentRunSummary,
  SwarmMergeReport,
  SwarmRun,
  SystemHardwareInfo,
  TelemetrySummary,
  TimelineEntry,
  TurnRevertResult,
  UpdateCheckResult,
  UpdateProgressEvent,
  VoiceDictationEvent,
  VoiceRecordingResult,
  WebhookConfig,
  WirePacket,
  WorkflowCanvas,
  WorkspaceDiagnostic,
  WorkspaceLoadResult,
  WorktreeInfo,
  WslDistroInfo,
} from '../types/domain';

export function formatIpcError(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const obj = err as { message?: string; code?: string };
    if (obj.message) return obj.message;
  }
  return 'Unexpected backend error';
}

export async function pickFolderDialog(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Select Project Folder',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickAnyFilesDialog(
  title = 'Select Any File to Tag'
): Promise<string[]> {
  const selected = await open({
    directory: false,
    multiple: true,
    title,
  });
  if (typeof selected === 'string') return [selected];
  if (Array.isArray(selected)) return selected;
  return [];
}

export async function pickExternalFilesDialog(
  title = 'Attach Documents, Media, or Code Files'
): Promise<string[]> {
  const selected = await open({
    directory: false,
    multiple: true,
    title,
    filters: [
      {
        name: 'Documents, Media & Code',
        extensions: [
          'md',
          'mdx',
          'markdown',
          'pdf',
          'png',
          'jpg',
          'jpeg',
          'webp',
          'gif',
          'svg',
          'bmp',
          'ico',
          'avif',
          'mp4',
          'webm',
          'mov',
          'm4v',
          'ogv',
          'mp3',
          'wav',
          'ogg',
          'flac',
          'm4a',
          'txt',
          'json',
          'ts',
          'tsx',
          'js',
          'jsx',
          'rs',
          'py',
          'html',
          'css',
          'yaml',
          'yml',
          'toml',
        ],
      },
      { name: 'Markdown & PDF', extensions: ['md', 'mdx', 'markdown', 'pdf', 'txt'] },
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico', 'avif'] },
      { name: 'Videos & Audio', extensions: ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mp3', 'wav', 'ogg', 'flac', 'm4a'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickSaveDiagnosticsDialog(): Promise<string | null> {
  const selected = await save({
    title: 'Export Redacted Diagnostics Bundle',
    defaultPath: 'axonweft-diagnostics.txt',
    filters: [{ name: 'Log Bundle', extensions: ['txt', 'log'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSkillFolderDialog(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Select Skill Folder (containing SKILL.md)',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSkillFileDialog(): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    title: 'Select SKILL.md File',
    filters: [{ name: 'Markdown Skill', extensions: ['md'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSaveFlowJsonDialog(defaultName = 'axonweft-flow.json'): Promise<string | null> {
  const selected = await save({
    title: 'Export Canvas Flow JSON',
    defaultPath: defaultName,
    filters: [{ name: 'Axonweft Flow JSON', extensions: ['json'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickOpenFlowJsonDialog(): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    title: 'Import Canvas Flow JSON',
    filters: [{ name: 'Axonweft Flow JSON', extensions: ['json'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSaveChatMarkdownDialog(defaultName = 'axonweft-chat.md'): Promise<string | null> {
  const selected = await save({
    title: 'Export Chat Transcript (.md)',
    defaultPath: defaultName,
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSaveAuditBundleDialog(defaultName = 'axonweft-audit-bundle.json'): Promise<string | null> {
  const selected = await save({
    title: 'Export Tamper-Evident Audit Bundle',
    defaultPath: defaultName,
    filters: [{ name: 'JSON Audit Bundle', extensions: ['json'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export const tauriApi = {
  openWorkspace: (folderPath: string) =>
    invoke<WorkspaceLoadResult>('open_workspace', { folderPath }),

  getGlobalConfig: () => invoke<GlobalConfig>('get_global_config'),

  updateGlobalConfig: (config: GlobalConfig) =>
    invoke<GlobalConfig>('update_global_config', { config }),

  getWorkspaceUiSession: (folderPath: string) =>
    invoke<unknown | null>('get_workspace_ui_session', { folderPath }),

  saveWorkspaceUiSession: (folderPath: string, session: unknown) =>
    invoke<void>('save_workspace_ui_session', { folderPath, session }),

  listTrustedFolders: () => invoke<string[]>('list_trusted_folders'),

  trustWorkspace: (folderPath: string) =>
    invoke<string[]>('trust_workspace', { folderPath }),

  revokeWorkspaceTrust: (folderPath: string) =>
    invoke<string[]>('revoke_workspace_trust', { folderPath }),

  persistGraph: (folderPath: string, graph: FlowGraph) =>
    invoke<CompiledSpec>('persist_graph', { folderPath, graph }),

  persistWorkflows: (
    folderPath: string,
    workflows: WorkflowCanvas[],
    activeWorkflowId: string
  ) =>
    invoke<CompiledSpec>('persist_workflows', {
      folderPath,
      workflows,
      activeWorkflowId,
    }),

  getProjectMemory: (folderPath: string) =>
    invoke<ProjectMemory>('get_project_memory', { folderPath }),

  updateProjectMemory: (folderPath: string, memory: ProjectMemory) =>
    invoke<ProjectMemory>('update_project_memory', { folderPath, memory }),

  readMediaFile: (folderPath: string | null, filePath: string) =>
    invoke<MediaFilePayload>('read_media_file', { folderPath, filePath }),

  persistProjectConfig: (folderPath: string, config: ProjectConfig) =>
    invoke<ProjectConfig>('persist_project_config', { folderPath, config }),

  persistChatHistory: (folderPath: string, messages: ChatMessage[]) =>
    invoke<void>('persist_chat_history', { folderPath, messages }),

  persistChatSessions: (folderPath: string, sessions: ChatSession[]) =>
    invoke<void>('persist_chat_sessions', { folderPath, sessions }),

  resetWorkspaceClean: (folderPath: string) =>
    invoke<[FlowGraph, CompiledSpec]>('reset_workspace_clean', { folderPath }),

  createSnapshot: (folderPath: string, label: string, graph: FlowGraph) =>
    invoke<SnapshotMeta>('create_workspace_snapshot', { folderPath, label, graph }),

  listSnapshots: (folderPath: string) =>
    invoke<SnapshotMeta[]>('list_workspace_snapshots', { folderPath }),

  restoreSnapshot: (folderPath: string, snapshotId: string) =>
    invoke<[FlowGraph, string]>('restore_workspace_snapshot', { folderPath, snapshotId }),

  createTurnCheckpoint: (folderPath: string, graph: FlowGraph) =>
    invoke<string>('create_turn_checkpoint', { folderPath, graph }),

  restoreTurnCheckpoint: (folderPath: string, checkpointId: string) =>
    invoke<TurnRevertResult>('restore_turn_checkpoint', { folderPath, checkpointId }),

  scanFiles: (folderPath: string, filter?: string) =>
    invoke<FileEntry[]>('scan_workspace_files', {
      folderPath,
      filter: filter && filter.trim() ? filter : null,
    }),

  readFilePreview: (folderPath: string, relPath: string) =>
    invoke<FilePreview>('read_file_preview', { folderPath, relPath }),

  writeWorkspaceFile: (folderPath: string, relPath: string, content: string) =>
    invoke<FilePreview>('write_workspace_file', { folderPath, relPath, content }),

  createWorkspaceFile: (folderPath: string, relPath: string) =>
    invoke<FilePreview>('create_workspace_file', { folderPath, relPath }),

  createWorkspaceDir: (folderPath: string, relPath: string) =>
    invoke<string>('create_workspace_dir', { folderPath, relPath }),

  renameWorkspaceFile: (folderPath: string, oldRelPath: string, newRelPath: string) =>
    invoke<FilePreview>('rename_workspace_file', { folderPath, oldRelPath, newRelPath }),

  renameWorkspaceDir: (folderPath: string, oldRelPath: string, newRelPath: string) =>
    invoke<string>('rename_workspace_dir', { folderPath, oldRelPath, newRelPath }),

  duplicateWorkspaceFile: (folderPath: string, relPath: string) =>
    invoke<FilePreview>('duplicate_workspace_file', { folderPath, relPath }),

  deleteWorkspaceFile: (folderPath: string, relPath: string) =>
    invoke<void>('delete_workspace_file', { folderPath, relPath }),

  deleteWorkspaceDir: (folderPath: string, relPath: string) =>
    invoke<void>('delete_workspace_dir', { folderPath, relPath }),

  searchWorkspaceFiles: (folderPath: string, query: string) =>
    invoke<SearchMatch[]>('search_workspace_files', { folderPath, query }),

  gitWorkspaceStatus: (folderPath: string) =>
    invoke<GitWorkspaceStatus>('git_workspace_status', { folderPath }),

  gitFileDiff: (folderPath: string, relPath: string) =>
    invoke<string>('git_file_diff', { folderPath, relPath }),

  gitDiscardFile: (folderPath: string, relPath: string) =>
    invoke<void>('git_discard_file', { folderPath, relPath }),

  gitStageFile: (folderPath: string, relPath: string) =>
    invoke<void>('git_stage_file', { folderPath, relPath }),

  gitUnstageFile: (folderPath: string, relPath: string) =>
    invoke<void>('git_unstage_file', { folderPath, relPath }),

  gitStageAll: (folderPath: string) =>
    invoke<void>('git_stage_all', { folderPath }),

  gitCommit: (folderPath: string, message: string) =>
    invoke<string>('git_commit', { folderPath, message }),

  exportTextFile: (destinationPath: string, content: string) =>
    invoke<string>('export_text_file', { destinationPath, content }),

  importFlowJson: (sourcePath: string) =>
    invoke<FlowGraph>('import_flow_json', { sourcePath }),

  readAttachment: (filePath: string) =>
    invoke<ChatAttachment>('read_attachment', { filePath }),

  browserFetch: (url: string) => invoke<BrowserFetchResult>('browser_fetch', { url }),

  browserWebviewSync: (params: {
    tabId: string;
    url: string;
    x: number;
    y: number;
    width: number;
    height: number;
    visible: boolean;
    zoomFactor?: number;
  }) => invoke<void>('browser_webview_sync', params),

  browserWebviewSetZoom: (tabId: string, zoomFactor: number) =>
    invoke<void>('browser_webview_set_zoom', { tabId, zoomFactor }),

  browserWebviewNavigate: (tabId: string, url: string) =>
    invoke<string>('browser_webview_navigate', { tabId, url }),

  browserWebviewAction: (tabId: string, action: 'back' | 'forward' | 'reload') =>
    invoke<void>('browser_webview_action', { tabId, action }),

  browserWebviewClose: (tabId: string) =>
    invoke<void>('browser_webview_close', { tabId }),

  browserWebviewHideAll: () => invoke<void>('browser_webview_hide_all'),

  listBackgroundTasks: () => invoke<BackgroundTaskInfo[]>('list_background_tasks'),

  startBackgroundTask: (folderPath: string, label: string, command: string) =>
    invoke<BackgroundTaskInfo>('start_background_task', { folderPath, label, command }),

  stopBackgroundTask: (id: string) => invoke<boolean>('stop_background_task', { id }),

  removeBackgroundTask: (id: string) => invoke<boolean>('remove_background_task', { id }),

  readBackgroundTaskLogs: (id: string, tail = 150) =>
    invoke<string[]>('read_background_task_logs', { id, tail }),

  listSkills: (folderPath?: string | null) =>
    invoke<SkillInfo[]>('list_skills', { folderPath: folderPath ?? null }),

  createSkill: (
    folderPath: string | null,
    scope: string,
    name: string,
    description: string,
    body: string
  ) => invoke<SkillInfo>('create_skill', { folderPath, scope, name, description, body }),

  installSkillFromPath: (folderPath: string | null, scope: string, sourcePath: string) =>
    invoke<SkillInfo>('install_skill_from_path', { folderPath, scope, sourcePath }),

  installSkillFromGit: (folderPath: string | null, scope: string, repoUrl: string) =>
    invoke<SkillInfo[]>('install_skill_from_git', { folderPath, scope, repoUrl }),

  deleteSkill: (folderPath: string | null, skillId: string) =>
    invoke<void>('delete_skill', { folderPath, skillId }),

  probeMcpServer: (server: McpServerConfig) =>
    invoke<McpProbeResult>('probe_mcp_server', { server }),

  detectProviders: (folderPath?: string | null) =>
    invoke<ProviderDetection[]>('detect_providers', {
      folderPath: folderPath ?? null,
    }),

  detectSingleProvider: (providerId: string, folderPath?: string | null) =>
    invoke<ProviderDetection | null>('detect_single_provider', {
      providerId,
      folderPath: folderPath ?? null,
    }),

  testApiProvider: (provider: CustomApiProviderConfig, apiKeyOverride?: string | null) =>
    invoke<ApiProviderTestResult>('test_api_provider', {
      provider,
      apiKeyOverride: apiKeyOverride ?? null,
    }),

  testCustomCli: (cli: CustomCliConfig) =>
    invoke<CustomCliTestResult>('test_custom_cli', { cli }),

  discoverLocalAi: () => invoke<LocalAiEndpointStatus[]>('discover_local_ai'),

  startLocalAiServer: (backend: string, baseUrl?: string | null) =>
    invoke<LocalAiActionResult>('start_local_ai_server', {
      backend,
      baseUrl: baseUrl ?? null,
    }),

  getProviderQuotaUsage: (providerId: string, model: string) =>
    invoke<ProviderQuotaUsage>('get_provider_quota_usage', {
      providerId,
      model,
    }),

  setDirectApiKey: (vendor: string, apiKey: string) =>
    invoke<void>('set_direct_api_key', { vendor, apiKey }),

  deleteDirectApiKey: (vendor: string) =>
    invoke<void>('delete_direct_api_key', { vendor }),

  sendChatTurn: (params: {
    folderPath: string;
    prompt: string;
    scopedNode: FlowNode | null;
    attachments: ChatAttachment[];
    graph: FlowGraph;
    config: ProjectConfig;
    sessionIdOverride?: string | null;
    isolatedSession?: boolean;
    taggedSkills?: string[];
    taggedFiles?: string[];
    taggedNodes?: FlowNode[];
    priorMessages?: ChatMessage[];
    sessionTitle?: string | null;
    taggedWorkflows?: WorkflowCanvas[];
    pinnedAgents?: string[];
    worktreeId?: string | null;
    taggedDocIds?: string[];
    draftOnCanvas?: boolean;
    activeAgentId?: string | null;
  }) => invoke<ChatMessage>('send_chat_turn', params),

  spawnSubagentTurn: (params: {
    folderPath: string;
    provider: string;
    model: string;
    role: string;
    task: string;
    fileScope?: string[];
    agentId?: string | null;
  }) =>
    invoke<SubagentRunSummary>('spawn_subagent_turn', {
      folderPath: params.folderPath,
      provider: params.provider,
      model: params.model,
      role: params.role,
      task: params.task,
      fileScope: params.fileScope,
      agentId: params.agentId ?? null,
    }),

  loadMemoryGraphLayout: async (
    folderPath: string
  ): Promise<Record<string, MemoryNodePosition>> => {
    if (typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window)) {
      try {
        const raw = window.localStorage.getItem(`axonweft.memoryLayout.${folderPath}`);
        return raw ? (JSON.parse(raw) as Record<string, MemoryNodePosition>) : {};
      } catch {
        return {};
      }
    }
    return invoke<Record<string, MemoryNodePosition>>('load_memory_graph_layout', {
      folderPath,
    });
  },

  saveMemoryGraphLayout: async (
    folderPath: string,
    positions: Record<string, MemoryNodePosition>
  ): Promise<void> => {
    if (typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window)) {
      try {
        window.localStorage.setItem(
          `axonweft.memoryLayout.${folderPath}`,
          JSON.stringify(positions)
        );
      } catch {
        // Ignore browser storage quota errors in preview mode.
      }
      return;
    }
    return invoke<void>('save_memory_graph_layout', { folderPath, positions });
  },

  executeFlowRun: (params: {
    folderPath: string;
    graph: FlowGraph;
    planOnly: boolean;
    retryFromNodeId?: string | null;
    workflowId?: string | null;
    workflowName?: string | null;
    resumeContinuation?: boolean;
    dirtyOnly?: boolean;
  }) =>
    invoke<RunRecord>('execute_flow_run', {
      folderPath: params.folderPath,
      graph: params.graph,
      planOnly: params.planOnly,
      retryFromNodeId: params.retryFromNodeId ?? null,
      workflowId: params.workflowId ?? null,
      workflowName: params.workflowName ?? null,
      resumeContinuation: params.resumeContinuation ?? false,
      dirtyOnly: params.dirtyOnly ?? false,
    }),

  flowDebugControl: (action: 'pause' | 'step' | 'continue') =>
    invoke<FlowDebugState>('flow_debug_control', { action }),

  getWirePackets: (folderPath: string, workflowId: string) =>
    invoke<WirePacket[]>('get_wire_packets', { folderPath, workflowId }),

  saveWirePacketOverride: (
    folderPath: string,
    workflowId: string,
    edgeId: string,
    payloadJson: string,
    pinned: boolean
  ) =>
    invoke<WirePacket>('save_wire_packet_override', {
      folderPath,
      workflowId,
      edgeId,
      payloadJson,
      pinned,
    }),

  invalidateFlowCache: (folderPath: string, workflowId: string) =>
    invoke<void>('invalidate_flow_cache', { folderPath, workflowId }),

  checkArchitectureBoundaries: (folderPath: string, graph: FlowGraph) =>
    invoke<ArchitectureViolation[]>('check_architecture_boundaries', { folderPath, graph }),

  analyzeFilesImpact: (folderPath: string, files: string[]) =>
    invoke<ImpactReport>('analyze_files_impact', { folderPath, files }),

  checkSchemaBreakingChanges: (folderPath: string) =>
    invoke<SchemaSafetyIssue[]>('check_schema_breaking_changes', { folderPath }),

  listPinnedFacts: (folderPath: string) =>
    invoke<PinnedFact[]>('list_pinned_facts', { folderPath }),

  upsertPinnedFact: (
    folderPath: string,
    statement: string,
    category: string,
    linkedFiles: string[]
  ) =>
    invoke<PinnedFact>('upsert_pinned_fact', {
      folderPath,
      statement,
      category,
      linkedFiles,
    }),

  refreshPinnedFact: (folderPath: string, factId: string) =>
    invoke<PinnedFact[]>('refresh_pinned_fact', { folderPath, factId }),

  deletePinnedFact: (folderPath: string, factId: string) =>
    invoke<PinnedFact[]>('delete_pinned_fact', { folderPath, factId }),

  dismissFlowContinuation: (folderPath: string) =>
    invoke<void>('dismiss_flow_continuation', { folderPath }),

  voiceStartDictation: (language?: string | null) =>
    invoke<void>('voice_start_dictation', { language: language ?? null }),

  voiceStopDictation: () => invoke<VoiceRecordingResult | null>('voice_stop_dictation'),

  voiceTranscribeOffline: (wavBase64: string, language?: string | null) =>
    invoke<string>('voice_transcribe_offline', {
      wavBase64,
      language: language ?? null,
    }),

  stopActiveRun: () => invoke<boolean>('stop_active_run'),

  respondApproval: (requestId: string, approved: boolean) =>
    invoke<boolean>('respond_approval', { requestId, approved }),

  resolveQuotaLimitPrompt: (resolution: QuotaLimitResolution) =>
    invoke<boolean>('resolve_quota_limit_prompt', { resolution }),

  terminalSpawn: (id: string, folderPath: string, cols: number, rows: number) =>
    invoke<void>('terminal_spawn', { id, folderPath, cols, rows }),

  terminalWrite: (id: string, data: string) =>
    invoke<void>('terminal_write', { id, data }),

  terminalResize: (id: string, cols: number, rows: number) =>
    invoke<void>('terminal_resize', { id, cols, rows }),

  terminalKill: (id: string) => invoke<void>('terminal_kill', { id }),

  terminalKillAll: () => invoke<void>('terminal_kill_all'),

  exportRedactedLogs: (destinationPath: string) =>
    invoke<string>('export_redacted_logs', { destinationPath }),

  getAppVersion: () => invoke<string>('get_app_version'),

  checkUpdates: (channel: string) =>
    invoke<UpdateCheckResult>('check_updates', { channel }),

  downloadUpdate: (channel: string) =>
    invoke<StagedUpdateInfo>('download_update', { channel }),

  installUpdate: (installerPath: string) =>
    invoke<void>('install_update', { installerPath }),

  tidyFlowGraph: (graph: FlowGraph) => invoke<FlowGraph>('tidy_flow_graph', { graph }),

  generateFlowFromGoal: (goal: string, verifyCommand?: string | null) =>
    invoke<FlowGraph>('generate_flow_from_goal', {
      goal,
      verifyCommand: verifyCommand ?? null,
    }),

  reverseMapRepoToFlow: (folderPath: string) =>
    invoke<FlowGraph>('reverse_map_repo_to_flow', { folderPath }),

  diffGraphAgainstHead: (folderPath: string, graph: FlowGraph, workflowId?: string | null) =>
    invoke<GraphDiffSummary>('diff_graph_against_head', {
      folderPath,
      graph,
      workflowId: workflowId ?? null,
    }),

  detectNodeDrift: (folderPath: string, graph: FlowGraph) =>
    invoke<NodeDriftBadge[]>('detect_node_drift', { folderPath, graph }),

  listWorkspaceSymbols: (folderPath: string, query?: string | null) =>
    invoke<CodeSymbol[]>('list_workspace_symbols', {
      folderPath,
      query: query ?? null,
    }),

  findRelatedWorkspaceFiles: (folderPath: string, relPath: string) =>
    invoke<string[]>('find_related_workspace_files', { folderPath, relPath }),

  getPersonalMemory: () => invoke<PersonalMemory>('get_personal_memory'),

  updatePersonalMemory: (memory: PersonalMemory) =>
    invoke<PersonalMemory>('update_personal_memory', { memory }),

  getPinnedDocs: (folderPath: string) =>
    invoke<PinnedDoc[]>('get_pinned_docs', { folderPath }),

  addPinnedDoc: (folderPath: string, url: string, title?: string | null) =>
    invoke<PinnedDoc>('add_pinned_doc', { folderPath, url, title: title ?? null }),

  removePinnedDoc: (folderPath: string, id: string) =>
    invoke<void>('remove_pinned_doc', { folderPath, id }),

  createGitWorktree: (folderPath: string, label: string) =>
    invoke<WorktreeInfo>('create_git_worktree', { folderPath, label }),

  listGitWorktrees: (folderPath: string) =>
    invoke<WorktreeInfo[]>('list_git_worktrees', { folderPath }),

  diffGitWorktree: (folderPath: string, worktreeId: string) =>
    invoke<[string, string[]]>('diff_git_worktree', { folderPath, worktreeId }),

  mergeGitWorktree: (folderPath: string, worktreeId: string) =>
    invoke<number>('merge_git_worktree', { folderPath, worktreeId }),

  removeGitWorktree: (folderPath: string, worktreeId: string) =>
    invoke<void>('remove_git_worktree', { folderPath, worktreeId }),

  startCompareArena: (params: {
    folderPath: string;
    prompt: string;
    targets: CompareModelTarget[];
    verifyCommand?: string | null;
  }) =>
    invoke<CompareArenaResult>('start_compare_arena', {
      folderPath: params.folderPath,
      prompt: params.prompt,
      targets: params.targets,
      verifyCommand: params.verifyCommand ?? null,
    }),

  startConsensusJury: (params: {
    folderPath: string;
    prompt: string;
    targets: CompareModelTarget[];
  }) => invoke<JuryResult>('start_consensus_jury', params),

  startAdversarialLoop: (params: {
    folderPath: string;
    task: string;
    builder: CompareModelTarget;
    breaker: CompareModelTarget;
    verifyCommand?: string | null;
    maxRounds?: number;
  }) =>
    invoke<AdversarialResult>('start_adversarial_loop', {
      folderPath: params.folderPath,
      task: params.task,
      builder: params.builder,
      breaker: params.breaker,
      verifyCommand: params.verifyCommand ?? null,
      maxRounds: params.maxRounds ?? 2,
    }),

  getSystemHardwareInfo: () => invoke<SystemHardwareInfo>('get_system_hardware_info'),

  pullLocalAiModel: (backend: string, modelTag: string, baseUrl?: string | null) =>
    invoke<string>('pull_local_ai_model', {
      backend,
      modelTag,
      baseUrl: baseUrl ?? null,
    }),

  getWslDistros: () => invoke<WslDistroInfo[]>('get_wsl_distros'),

  captureScreenRegion: (x: number, y: number, width: number, height: number) =>
    invoke<string>('capture_screen_region', { x, y, width, height }),

  getWorkspaceDiagnostics: (folderPath: string) =>
    invoke<WorkspaceDiagnostic[]>('get_workspace_diagnostics', { folderPath }),

  httpPlaygroundSend: (req: HttpPlaygroundRequest) =>
    invoke<HttpPlaygroundResponse>('http_playground_send', { req }),

  checkWorkspaceEnv: (folderPath: string) =>
    invoke<EnvCheckEntry[]>('check_workspace_env', { folderPath }),

  sqliteInspectSchema: (folderPath: string, relDbPath: string) =>
    invoke<SqliteTableSummary[]>('sqlite_inspect_schema', { folderPath, relDbPath }),

  sqliteRunQuery: (folderPath: string, relDbPath: string, sql: string) =>
    invoke<SqliteQueryResult>('sqlite_run_query', { folderPath, relDbPath, sql }),

  runPrePushCiGate: (folderPath: string) =>
    invoke<{ ok: boolean; steps: { label: string; command: string; ok: boolean; exitCode: number | null; output: string }[] }>(
      'run_pre_push_ci_gate',
      { folderPath }
    ),

  gitApplyHunkPatch: (folderPath: string, patch: string, reverse: boolean) =>
    invoke<void>('git_apply_hunk_patch', { folderPath, patch, reverse }),

  gitListBranches: (folderPath: string) =>
    invoke<GitBranchInfo[]>('git_list_branches', { folderPath }),

  gitCheckoutBranch: (folderPath: string, branch: string, create: boolean) =>
    invoke<string>('git_checkout_branch', { folderPath, branch, create }),

  gitCreatePr: (folderPath: string, title: string, body: string, base?: string | null) =>
    invoke<string>('git_create_pr', { folderPath, title, body, base: base ?? null }),

  gitFetchPrDiff: (folderPath: string, prRef: string) =>
    invoke<GitPrInfo>('git_fetch_pr_diff', { folderPath, prRef }),

  createWorkspaceTimelineEntry: (folderPath: string, label: string) =>
    invoke<TimelineEntry>('create_workspace_timeline_entry', { folderPath, label }),

  listWorkspaceTimelineEntries: (folderPath: string) =>
    invoke<TimelineEntry[]>('list_workspace_timeline_entries', { folderPath }),

  restoreWorkspaceTimelineEntry: (folderPath: string, entryId: string) =>
    invoke<TurnRevertResult>('restore_workspace_timeline_entry', { folderPath, entryId }),

  getRunManifests: (folderPath: string) =>
    invoke<RunManifest[]>('get_run_manifests', { folderPath }),

  getUsageTelemetry: () => invoke<TelemetrySummary>('get_usage_telemetry'),

  exportWorkspaceAuditBundle: (folderPath: string, destinationPath: string) =>
    invoke<string>('export_workspace_audit_bundle', { folderPath, destinationPath }),

  auditDependencies: (folderPath: string) =>
    invoke<DependencyAuditIssue[]>('audit_dependencies', { folderPath }),

  testWebhookConfig: (config: WebhookConfig) =>
    invoke<boolean>('test_webhook_config', { config }),

  listWorkspaceMissions: (folderPath: string) =>
    invoke<MissionRecord[]>('list_workspace_missions', { folderPath }),

  saveWorkspaceMission: (folderPath: string, mission: MissionRecord) =>
    invoke<MissionRecord>('save_workspace_mission', { folderPath, mission }),

  removeWorkspaceMission: (folderPath: string, missionId: string) =>
    invoke<void>('remove_workspace_mission', { folderPath, missionId }),

  launchWorkspaceMission: (folderPath: string, mission: MissionRecord) =>
    invoke<MissionRecord>('launch_workspace_mission', { folderPath, mission }),

  requestLocalAutocomplete: (prefix: string, suffix: string, language: string) =>
    invoke<string>('request_local_autocomplete', { prefix, suffix, language }),

  listGeneralProjects: () => invoke<GeneralProject[]>('list_general_projects'),

  createGeneralProject: (
    name: string,
    description: string,
    instructions: string,
    iconColor?: string | null
  ) =>
    invoke<GeneralProject>('create_general_project', {
      name,
      description,
      instructions,
      iconColor: iconColor ?? null,
    }),

  updateGeneralProject: (params: {
    projectId: string;
    name?: string | null;
    description?: string | null;
    instructions?: string | null;
    pinnedUrls?: string[] | null;
  }) =>
    invoke<GeneralProject>('update_general_project', {
      projectId: params.projectId,
      name: params.name ?? null,
      description: params.description ?? null,
      instructions: params.instructions ?? null,
      pinnedUrls: params.pinnedUrls ?? null,
    }),

  deleteGeneralProject: (projectId: string) =>
    invoke<GeneralProject[]>('delete_general_project', { projectId }),

  importFileToProject: (projectId: string, sourcePath: string) =>
    invoke<GeneralProject>('import_file_to_project', { projectId, sourcePath }),

  listAgentPersonas: (folderPath?: string | null) =>
    invoke<AgentPersona[]>('list_agent_personas', { folderPath: folderPath ?? null }),

  saveAgentPersona: (folderPath: string | null, scope: string, persona: AgentPersona) =>
    invoke<AgentPersona>('save_agent_persona', { folderPath, scope, persona }),

  deleteAgentPersona: (folderPath: string | null, personaId: string) =>
    invoke<AgentPersona[]>('delete_agent_persona', { folderPath, personaId }),

  listCustomTeams: (folderPath?: string | null) =>
    invoke<CustomTeam[]>('list_custom_teams', { folderPath: folderPath ?? null }),

  saveCustomTeam: (folderPath: string | null, scope: string, team: CustomTeam) =>
    invoke<CustomTeam>('save_custom_team', { folderPath, scope, team }),

  deleteCustomTeam: (folderPath: string | null, teamId: string) =>
    invoke<CustomTeam[]>('delete_custom_team', { folderPath, teamId }),

  listSwarmRuns: (folderPath: string) =>
    invoke<SwarmRun[]>('list_swarm_runs', { folderPath }),

  launchSwarmRun: (params: {
    folderPath: string;
    goal: string;
    presetId?: string | null;
    personaIds: string[];
    useWorktrees: boolean;
  }) =>
    invoke<SwarmRun>('launch_swarm_run', {
      folderPath: params.folderPath,
      goal: params.goal,
      presetId: params.presetId ?? null,
      personaIds: params.personaIds,
      useWorktrees: params.useWorktrees,
    }),

  steerSwarmWorker: (
    folderPath: string,
    swarmId: string,
    taskId: string,
    instruction: string
  ) =>
    invoke<SwarmRun>('steer_swarm_worker', { folderPath, swarmId, taskId, instruction }),

  togglePauseSwarmWorker: (
    folderPath: string,
    swarmId: string,
    taskId: string,
    paused: boolean
  ) =>
    invoke<SwarmRun>('toggle_pause_swarm_worker', { folderPath, swarmId, taskId, paused }),

  hotSwapSwarmWorkerModel: (
    folderPath: string,
    swarmId: string,
    taskId: string,
    provider: string,
    model: string
  ) =>
    invoke<SwarmRun>('hot_swap_swarm_worker_model', {
      folderPath,
      swarmId,
      taskId,
      provider,
      model,
    }),

  stopSwarmRun: (swarmId: string) => invoke<boolean>('stop_swarm_run', { swarmId }),

  deleteSwarmRun: (folderPath: string, swarmId: string) =>
    invoke<SwarmRun[]>('delete_swarm_run', { folderPath, swarmId }),

  mergeSwarmWorktrees: (
    folderPath: string,
    swarmId: string,
    verifyCommand?: string | null
  ) =>
    invoke<SwarmMergeReport>('merge_swarm_worktrees', {
      folderPath,
      swarmId,
      verifyCommand: verifyCommand ?? null,
    }),

  exportSwarmToCanvas: (folderPath: string, swarmId: string) =>
    invoke<FlowGraph>('export_swarm_to_canvas', { folderPath, swarmId }),

  listOpenDesktopWindows: () => invoke<DesktopWindowInfo[]>('list_open_desktop_windows'),

  captureDesktopContext: (params: {
    windowTitle?: string | null;
    processName?: string | null;
    includeClipboard: boolean;
    includeScreenshot: boolean;
  }) =>
    invoke<DesktopContextSnapshot>('capture_desktop_context', {
      windowTitle: params.windowTitle ?? null,
      processName: params.processName ?? null,
      includeClipboard: params.includeClipboard,
      includeScreenshot: params.includeScreenshot,
    }),

  getLspStatus: (folderPath: string) =>
    invoke<LspServerStatus[]>('get_lsp_status', { folderPath }),

  lspCheckFile: (folderPath: string, relPath: string, content: string) =>
    invoke<WorkspaceDiagnostic[]>('lsp_check_file', { folderPath, relPath, content }),

  lspHoverSymbol: (folderPath: string, relPath: string, line: number, col: number) =>
    invoke<LspHoverInfo | null>('lsp_hover_symbol', { folderPath, relPath, line, col }),

  refreshCodeIndex: (folderPath: string) =>
    invoke<CodeIndexStatus>('refresh_code_index', { folderPath }),

  searchSemanticCodebase: (folderPath: string, query: string, limit?: number) =>
    invoke<SemanticCodeChunk[]>('search_semantic_codebase', {
      folderPath,
      query,
      limit: limit ?? 10,
    }),

  getRemoteCompanionStatus: () => invoke<RemoteCompanionStatus>('get_remote_companion_status'),

  startRemoteCompanion: (config: RemoteCompanionConfig) =>
    invoke<RemoteCompanionStatus>('start_remote_companion', { config }),

  stopRemoteCompanion: () => invoke<RemoteCompanionStatus>('stop_remote_companion'),

  onSwarmUpdated: (handler: (run: SwarmRun) => void): Promise<UnlistenFn> =>
    safeListen<SwarmRun>('axonweft:swarm-updated', handler),

  onQuotaLimitPrompt: (handler: (payload: QuotaLimitPromptPayload) => void): Promise<UnlistenFn> =>
    safeListen<QuotaLimitPromptPayload>('axonweft:quota-limit-prompt', handler),

  onOpenQuickLauncher: (handler: () => void): Promise<UnlistenFn> =>
    safeListen<unknown>('axonweft:open-quick-launcher', () => handler()),

  onInboxAlert: (
    handler: (payload: { kind: string; title: string; swarmId?: string; missionId?: string }) => void
  ): Promise<UnlistenFn> =>
    safeListen('axonweft:inbox-alert', handler),

  onRunManifest: (handler: (manifest: RunManifest) => void): Promise<UnlistenFn> =>
    safeListen<RunManifest>('run://manifest', handler),

  onLocalModelPullProgress: (
    handler: (payload: { backend: string; model: string; status: string; percent?: number | null }) => void
  ): Promise<UnlistenFn> =>
    safeListen('local-ai://pull-progress', handler),

  onMissionUpdated: (handler: (mission: MissionRecord) => void): Promise<UnlistenFn> =>
    safeListen<MissionRecord>('workspace://mission-updated', handler),

  onUpdateProgress: (handler: (payload: UpdateProgressEvent) => void): Promise<UnlistenFn> =>
    safeListen<UpdateProgressEvent>('updater://progress', handler),

  onAgentEvent: (handler: (event: AgentEvent) => void): Promise<UnlistenFn> =>
    safeListen<AgentEvent>('agent://event', handler),

  onNodeState: (handler: (event: NodeStateEvent) => void): Promise<UnlistenFn> =>
    safeListen<NodeStateEvent>('run://node-state', handler),

  onRunComplete: (handler: (record: RunRecord) => void): Promise<UnlistenFn> =>
    safeListen<RunRecord>('run://complete', handler),

  onChatMessage: (handler: (message: ChatMessage) => void): Promise<UnlistenFn> =>
    safeListen<ChatMessage>('chat://message', handler),

  onFilesChanged: (handler: (rootPath: string) => void): Promise<UnlistenFn> =>
    safeListen<string>('workspace://files-changed', handler),

  onWorkspaceStateChanged: (handler: (rootPath: string) => void): Promise<UnlistenFn> =>
    safeListen<string>('workspace://state-changed', handler),

  onMemoryUpdated: (handler: (memory: ProjectMemory) => void): Promise<UnlistenFn> =>
    safeListen<ProjectMemory>('workspace://memory-updated', handler),

  onFlowContinuation: (
    handler: (continuation: FlowContinuationState | null) => void
  ): Promise<UnlistenFn> =>
    safeListen<FlowContinuationState | null>('workspace://flow-continuation', handler),

  onWirePacket: (handler: (packet: WirePacket) => void): Promise<UnlistenFn> =>
    safeListen<WirePacket>('flow://wire-packet', handler),

  onFlowDebugState: (handler: (state: FlowDebugState) => void): Promise<UnlistenFn> =>
    safeListen<FlowDebugState>('flow://debug-state', handler),

  onVoiceEvent: (handler: (event: VoiceDictationEvent) => void): Promise<UnlistenFn> =>
    safeListen<VoiceDictationEvent>('voice://event', handler),

  onTerminalData: (
    handler: (payload: { id: string; data: string }) => void
  ): Promise<UnlistenFn> =>
    safeListen<{ id: string; data: string }>('terminal://data', handler),

  onTerminalExit: (handler: (payload: { id: string }) => void): Promise<UnlistenFn> =>
    safeListen<{ id: string }>('terminal://exit', handler),

  onTerminalAgentCommand: (
    handler: (payload: { command: string }) => void
  ): Promise<UnlistenFn> =>
    safeListen<{ command: string }>('terminal://agent-command', handler),

  onTaskOutput: (handler: (payload: { id: string; line: string }) => void): Promise<UnlistenFn> =>
    safeListen<{ id: string; line: string }>('task://output', handler),

  onTaskStatus: (
    handler: (payload: { task: BackgroundTaskInfo }) => void
  ): Promise<UnlistenFn> =>
    safeListen<{ task: BackgroundTaskInfo }>('task://status', handler),

  onBrowserNavigate: (
    handler: (payload: { url: string; openPanel?: boolean }) => void
  ): Promise<UnlistenFn> =>
    safeListen<{ url: string; openPanel?: boolean }>('browser://navigate', handler),

  onBrowserTabUpdate: (
    handler: (payload: {
      tabId: string;
      url?: string | null;
      title?: string | null;
      loading?: boolean | null;
    }) => void
  ): Promise<UnlistenFn> =>
    safeListen<{
      tabId: string;
      url?: string | null;
      title?: string | null;
      loading?: boolean | null;
    }>('browser://tab-update', handler),

  onBrowserNewTab: (
    handler: (payload: { url: string }) => void
  ): Promise<UnlistenFn> =>
    safeListen<{ url: string }>('browser://new-tab', handler),
};

function safeListen<T>(event: string, handler: (payload: T) => void): Promise<UnlistenFn> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
    return Promise.resolve(() => {});
  }
  return listen<T>(event, (ev) => handler(ev.payload));
}
