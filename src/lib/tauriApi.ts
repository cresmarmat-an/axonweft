import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import type {
  AgentEvent,
  ApiProviderTestResult,
  BackgroundTaskInfo,
  BrowserFetchResult,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  CompiledSpec,
  CustomApiProviderConfig,
  CustomCliConfig,
  CustomCliTestResult,
  FileEntry,
  FilePreview,
  FlowContinuationState,
  FlowGraph,
  FlowNode,
  GitWorkspaceStatus,
  GlobalConfig,
  LocalAiActionResult,
  LocalAiEndpointStatus,
  McpProbeResult,
  McpServerConfig,
  MediaFilePayload,
  NodeStateEvent,
  ProjectConfig,
  ProjectMemory,
  ProviderDetection,
  ProviderQuotaUsage,
  RunRecord,
  SearchMatch,
  SkillInfo,
  SnapshotMeta,
  StagedUpdateInfo,
  SubagentRunSummary,
  TurnRevertResult,
  UpdateCheckResult,
  UpdateProgressEvent,
  VoiceDictationEvent,
  VoiceRecordingResult,
  WorkflowCanvas,
  WorkspaceLoadResult,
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

export const tauriApi = {
  openWorkspace: (folderPath: string) =>
    invoke<WorkspaceLoadResult>('open_workspace', { folderPath }),

  getGlobalConfig: () => invoke<GlobalConfig>('get_global_config'),

  updateGlobalConfig: (config: GlobalConfig) =>
    invoke<GlobalConfig>('update_global_config', { config }),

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
  }) => invoke<ChatMessage>('send_chat_turn', params),

  spawnSubagentTurn: (params: {
    folderPath: string;
    provider: string;
    model: string;
    role: string;
    task: string;
    fileScope?: string[];
  }) => invoke<SubagentRunSummary>('spawn_subagent_turn', params),

  executeFlowRun: (params: {
    folderPath: string;
    graph: FlowGraph;
    planOnly: boolean;
    retryFromNodeId?: string | null;
    workflowId?: string | null;
    workflowName?: string | null;
    resumeContinuation?: boolean;
  }) =>
    invoke<RunRecord>('execute_flow_run', {
      folderPath: params.folderPath,
      graph: params.graph,
      planOnly: params.planOnly,
      retryFromNodeId: params.retryFromNodeId ?? null,
      workflowId: params.workflowId ?? null,
      workflowName: params.workflowName ?? null,
      resumeContinuation: params.resumeContinuation ?? false,
    }),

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

  onMemoryUpdated: (handler: (memory: ProjectMemory) => void): Promise<UnlistenFn> =>
    safeListen<ProjectMemory>('workspace://memory-updated', handler),

  onFlowContinuation: (
    handler: (continuation: FlowContinuationState | null) => void
  ): Promise<UnlistenFn> =>
    safeListen<FlowContinuationState | null>('workspace://flow-continuation', handler),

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
