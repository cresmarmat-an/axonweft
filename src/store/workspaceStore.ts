import { create } from 'zustand';
import {
  applyAppearanceToDom,
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
} from '../lib/appearance';
import { computeTidyLayout, previewSpecClient } from '../lib/compiler';
import {
  buildCanvasGraphFromSwarmRun,
  buildManifestFromSwarmRun,
} from '../lib/canvasStatus';
import { classifyFileKind, isBinaryMediaKind } from '../lib/mediaFiles';
import { buildPortList, getNodeInputs, getNodeOutputs } from '../lib/nodePorts';
import {
  computeConfigModelReconciliation,
  getConnectedProviders,
  resolveActiveModelSelection,
} from '../lib/providers';
import {
  getCachedLastOpenFolder,
  reconcileRestoredWorkspaceState,
  resolveWorkspaceActivity,
  setCachedLastOpenFolder,
  setCachedLayoutSnapshot,
} from '../lib/sessionPersistence';
import {
  formatIpcError,
  pickExternalFilesDialog,
  pickFolderDialog,
  pickOpenFlowJsonDialog,
  pickSaveChatMarkdownDialog,
  pickSaveFlowJsonDialog,
  pickSkillFileDialog,
  pickSkillFolderDialog,
  tauriApi,
} from '../lib/tauriApi';
import type {
  ActivityStep,
  AgentEvent,
  AgentPersona,
  AppearanceConfig,
  ApprovalMode,
  ArchitectureViolation,
  BackgroundTaskInfo,
  BrowserFetchResult,
  BrowserTab,
  ChatArtifact,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  CodeIndexStatus,
  CompiledSpec,
  CustomTeam,
  DiffPayload,
  ExecutionMode,
  FileEntry,
  FilePreview,
  FlowContinuationState,
  FlowDebugState,
  FlowFrame,
  FlowGraph,
  GeneralProject,
  GitWorkspaceStatus,
  GlobalConfig,
  InboxAlert,
  LspServerStatus,
  MediaFilePayload,
  MemoryTaskStatus,
  MissionRecord,
  ModelUsageStats,
  NodePort,
  NodeRunState,
  PersonalMemory,
  PinnedDoc,
  PinnedFact,
  ProjectConfig,
  ProjectMemory,
  ProviderDetection,
  ProviderQuotaUsage,
  QuotaLimitPromptPayload,
  QuotaLimitResolution,
  ReasoningEffort,
  RemoteCompanionConfig,
  RemoteCompanionStatus,
  RunManifest,
  RunRecord,
  SchemaSafetyIssue,
  SearchMatch,
  SkillInfo,
  SnapshotMeta,
  StagedUpdateInfo,
  SubagentRunSummary,
  SwarmMergeReport,
  SwarmRun,
  TurnSegment,
  UpdateCheckResult,
  UpdateProgressEvent,
  WirePacket,
  WorkflowCanvas,
  WorkflowVariable,
  WorkspaceDiagnostic,
  WorktreeInfo,
} from '../types/domain';
import { useLayoutStore } from './layoutStore';

export type SettingsTab =
  | 'providers'
  | 'appearance'
  | 'safety'
  | 'workspace'
  | 'extensions'
  | 'shortcuts';
export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface CreateNodeInput {
  title?: string;
  tag?: string;
  contract?: string;
  inputs?: NodePort[];
  outputs?: NodePort[];
  accentColor?: string | null;
  verifyCommand?: string | null;
  agentId?: string | null;
  teamId?: string | null;
  provider?: string | null;
  model?: string | null;
  files?: string[];
  pos?: { x: number; y: number };
}

export interface StreamingTurnState {
  provider: string;
  model?: string;
  statusLabel: string;
  thinkingText: string;
  text: string;
  steps: ActivityStep[];
  segments: TurnSegment[];
  pendingDiff: DiffPayload | null;
  startedAtMs: number;
}

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'installing'
  | 'up-to-date'
  | 'error';

export interface AppUpdateState {
  status: AppUpdateStatus;
  latestVersion: string | null;
  releaseUrl: string | null;
  releaseNotes: string | null;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  stagedInstallerPath: string | null;
  sha256: string | null;
  message: string | null;
  dismissedVersion: string | null;
  autoRestartCountdownSec: number | null;
}

interface WorkspaceStore {
  initialized: boolean;
  loadingWorkspace: boolean;
  loadingWorkspacePath: string | null;
  appVersion: string;
  updateState: AppUpdateState;
  globalConfig: GlobalConfig | null;
  appearance: AppearanceConfig;
  trustedFolders: string[];
  providers: ProviderDetection[];
  detectingProviders: boolean;

  rootPath: string | null;
  folderName: string;
  parentPath: string;
  trusted: boolean;
  gitBranch: string | null;
  gitStatus: GitWorkspaceStatus | null;
  selectedGitDiff: { path: string; diff: string } | null;

  graph: FlowGraph | null;
  workflows: WorkflowCanvas[];
  activeWorkflowId: string;
  projectMemory: ProjectMemory | null;
  undoStack: FlowGraph[];
  redoStack: FlowGraph[];
  selectedNodeId: string | null;
  selectedNodeIds: string[];
  scopedNodeId: string | null;

  config: ProjectConfig | null;
  spec: CompiledSpec | null;
  chat: ChatMessage[];
  chatSessions: ChatSession[];
  activeChatSessionId: string;
  runningChatSessionId: string | null;
  pendingAttachments: ChatAttachment[];
  runs: RunRecord[];
  flowContinuation: FlowContinuationState | null;
  snapshots: SnapshotMeta[];
  files: FileEntry[];
  fileFilter: string;
  selectedFilePath: string | null;
  filePreview: FilePreview | null;
  mediaPreviews: Record<string, MediaFilePayload>;
  loadingMediaPath: string | null;
  openFilePaths: string[];
  editorDrafts: Record<string, string>;
  searchQuery: string;
  searchResults: SearchMatch[];
  searchingFiles: boolean;

  isRunning: boolean;
  runProgressLabel: string | null;
  streamingTurn: StreamingTurnState | null;
  composerDraftRequest: { nonce: number; text: string } | null;
  contextPct: number;
  modelUsage: ModelUsageStats;
  quotaUsage: ProviderQuotaUsage | null;
  allProviderQuotas: Record<string, ProviderQuotaUsage>;
  loadingQuota: boolean;
  showMinimap: boolean;
  terminalCommandQueue: { id: number; command: string } | null;

  tasks: BackgroundTaskInfo[];
  taskLogs: Record<string, string[]>;
  skills: SkillInfo[];
  browserTabs: BrowserTab[];
  activeBrowserTabId: string;
  browserUrl: string;
  browserLoading: boolean;
  browserFetchResult: BrowserFetchResult | null;
  browserNonce: number;

  settingsOpen: boolean;
  settingsTab: SettingsTab;
  paletteOpen: boolean;
  paletteMode: 'commands' | 'files' | 'symbols';
  trustModalOpen: boolean;
  shortcutsOpen: boolean;
  overlayBlockCount: number;
  pendingTrustCallback: (() => void) | null;
  fullDiffPayload: { messageId?: string; diff: DiffPayload } | null;
  toasts: ToastItem[];

  runManifests: RunManifest[];
  nodeDriftBadges: Record<string, string[]>;
  pinnedDocs: PinnedDoc[];
  personalMemory: PersonalMemory | null;
  worktrees: WorktreeInfo[];
  diagnostics: WorkspaceDiagnostic[];
  missions: MissionRecord[];
  arenaOpen: boolean;
  arenaInitialMode: 'compare' | 'jury' | 'adversarial';
  heatmapEnabled: boolean;
  replayStepIndex: number | null;
  highlightedSpecNodeId: string | null;

  generalProjects: GeneralProject[];
  agentPersonas: AgentPersona[];
  customTeams: CustomTeam[];
  quotaLimitPrompt: QuotaLimitPromptPayload | null;
  swarmRuns: SwarmRun[];
  activeSwarmId: string | null;
  activeArtifact: ChatArtifact | null;
  artifactHistory: ChatArtifact[];
  quickLauncherOpen: boolean;
  liveVoiceOpen: boolean;
  inboxAlerts: InboxAlert[];
  lspStatuses: LspServerStatus[];
  codeIndexStatus: CodeIndexStatus | null;
  remoteStatus: RemoteCompanionStatus | null;
  wirePackets: Record<string, WirePacket>;
  flowDebugState: FlowDebugState;
  architectureViolations: ArchitectureViolation[];
  pinnedFacts: PinnedFact[];
  schemaIssues: SchemaSafetyIssue[];
  draftOnCanvas: boolean;
  canvasSubView: 'graph' | 'team';
  expandedNodeIds: string[];
  canvasZoom: number;

  initializeApp: () => Promise<void>;
  checkForUpdates: (opts?: { silent?: boolean }) => Promise<UpdateCheckResult | null>;
  downloadAndStageUpdate: () => Promise<StagedUpdateInfo | null>;
  downloadAndInstallUpdate: () => Promise<void>;
  applyStagedUpdate: () => Promise<void>;
  deferAutoUpdate: () => void;
  tickAutoUpdateCountdown: () => void;
  handleUpdateProgress: (ev: UpdateProgressEvent) => void;
  refreshProviders: () => Promise<void>;
  refreshSingleProvider: (providerId: string) => Promise<void>;
  refreshQuotaUsage: () => Promise<void>;
  refreshAllProviderQuotas: () => Promise<void>;
  openFolderPicker: () => Promise<void>;
  openWorkspaceFolder: (
    folderPath: string,
    opts?: { silentRestore?: boolean }
  ) => Promise<void>;
  closeWorkspaceFolder: () => void;
  removeRecentFolder: (folderPath: string) => Promise<void>;
  trustCurrentFolder: () => Promise<void>;
  revokeFolderTrust: (folderPath: string) => Promise<void>;
  requireTrust: (action: () => void) => boolean;

  selectNode: (nodeId: string | null) => void;
  setSelectedNodes: (nodeIds: string[]) => void;
  selectAllNodes: () => void;
  setScopedNode: (nodeId: string | null) => void;
  updateGraph: (updater: (prev: FlowGraph) => FlowGraph, pushUndo?: boolean) => void;
  addNode: (input?: CreateNodeInput) => void;
  setNodePorts: (nodeId: string, direction: 'inputs' | 'outputs', nextPorts: NodePort[]) => void;
  duplicateNode: (nodeId: string) => void;
  duplicateSelectedNodes: () => void;
  deleteNode: (nodeId: string) => void;
  deleteSelectedNodes: () => void;
  clearCanvas: () => void;
  loadStarterFlow: () => void;
  resetWorkspaceClean: () => Promise<void>;
  undo: () => void;
  redo: () => void;
  tidyGraph: () => void;
  toggleMinimap: () => void;
  createWorkflow: (name?: string) => void;
  switchWorkflow: (workflowId: string) => void;
  renameWorkflow: (workflowId: string, name: string) => void;
  duplicateWorkflow: (workflowId: string) => void;
  deleteWorkflow: (workflowId: string) => void;

  setProjectMemory: (memory: ProjectMemory) => void;
  refreshProjectMemory: () => Promise<void>;
  saveProjectMemory: (memory: ProjectMemory, silent?: boolean) => Promise<void>;
  addMemoryTask: (title: string, linkedFiles?: string[]) => Promise<void>;
  toggleMemoryTaskDone: (taskId: string) => Promise<void>;
  cycleMemoryTaskStatus: (taskId: string) => Promise<void>;
  markAllMemoryTasksDone: () => Promise<void>;
  clearCompletedMemoryTasks: () => Promise<void>;
  deleteMemoryTask: (taskId: string) => Promise<void>;
  addMemoryDecision: (summary: string, rationale?: string, linkedFiles?: string[]) => Promise<void>;
  toggleMemoryTaggedFile: (filePath: string) => Promise<void>;
  attachFileToMemoryNode: (nodeId: string, filePath: string) => Promise<void>;
  detachFileFromMemoryNode: (nodeId: string, filePath: string) => Promise<void>;
  toggleChatMessageChecklistItem: (
    messageId: string,
    itemText: string,
    itemOrdinal: number,
    nextChecked: boolean,
    segmentId?: string
  ) => Promise<void>;

  updateProjectConfig: (patch: Partial<ProjectConfig>) => Promise<void>;
  updateGlobalConfig: (patch: Partial<GlobalConfig>) => Promise<void>;
  updateAppearance: (patch: Partial<AppearanceConfig>) => Promise<void>;
  resetAppearance: () => Promise<void>;
  zoomInApp: () => Promise<void>;
  zoomOutApp: () => Promise<void>;
  resetAppZoom: () => Promise<void>;
  setActiveModel: (providerId: string, model: string) => Promise<void>;
  setEffort: (effort: ReasoningEffort) => Promise<void>;
  setApprovalMode: (mode: ApprovalMode) => Promise<void>;
  toggleExecutionMode: () => Promise<void>;

  setFileFilter: (filter: string) => Promise<void>;
  refreshFiles: () => Promise<void>;
  refreshGitStatus: () => Promise<void>;
  inspectGitDiff: (relPath: string) => Promise<void>;
  discardGitFile: (relPath: string) => Promise<boolean>;
  gitStageFile: (relPath: string) => Promise<void>;
  gitUnstageFile: (relPath: string) => Promise<void>;
  gitStageAll: () => Promise<void>;
  gitCommit: (message: string) => Promise<boolean>;
  selectFile: (relPath: string, openEditorPanel?: boolean) => Promise<void>;
  openMediaOrFile: (filePath: string, openEditorPanel?: boolean) => Promise<void>;
  setEditorDraft: (relPath: string, content: string) => void;
  revertEditorDraft: (relPath: string) => void;
  closeOpenFile: (relPath: string) => void;
  saveWorkspaceFile: (relPath: string, content: string) => Promise<boolean>;
  createWorkspaceFile: (relPath: string) => Promise<boolean>;
  createWorkspaceDir: (relPath: string) => Promise<boolean>;
  renameWorkspaceFile: (oldRelPath: string, newRelPath: string) => Promise<boolean>;
  renameWorkspaceDir: (oldRelPath: string, newRelPath: string) => Promise<boolean>;
  duplicateWorkspaceFile: (relPath: string) => Promise<boolean>;
  deleteWorkspaceFile: (relPath: string) => Promise<boolean>;
  deleteWorkspaceDir: (relPath: string) => Promise<boolean>;
  runWorkspaceSearch: (query: string) => Promise<void>;
  attachFileToSelectedNode: (relPath: string) => void;
  attachExternalFilesToNode: (nodeId: string) => Promise<void>;
  removeFileFromNode: (nodeId: string, filePath: string) => void;

  refreshTasks: () => Promise<void>;
  startBackgroundTask: (label: string, command: string) => Promise<void>;
  stopBackgroundTask: (id: string) => Promise<void>;
  removeBackgroundTask: (id: string) => Promise<void>;
  handleTaskOutput: (id: string, line: string) => void;
  handleTaskStatus: (task: BackgroundTaskInfo) => void;

  refreshSkills: () => Promise<void>;
  createSkill: (scope: string, name: string, description: string, body: string) => Promise<void>;
  installSkillFromGit: (scope: string, repoUrl: string) => Promise<void>;
  installSkillFromFolder: (scope: string) => Promise<void>;
  installSkillFromFile: (scope: string) => Promise<void>;
  toggleSkill: (skill: SkillInfo) => Promise<void>;
  deleteSkill: (skillId: string) => Promise<void>;

  createBrowserTab: (url?: string, activate?: boolean) => void;
  selectBrowserTab: (tabId: string) => void;
  closeBrowserTab: (tabId: string) => void;
  setBrowserTabMode: (tabId: string, mode: 'preview' | 'inspector') => void;
  setBrowserTabZoom: (tabId: string, zoomPct: number) => void;
  stepBrowserTabZoom: (tabId: string, delta: 'in' | 'out' | 'reset') => void;
  navigateBrowser: (url: string, openPanel?: boolean, tabId?: string) => Promise<void>;
  browserAction: (action: 'back' | 'forward' | 'reload') => Promise<void>;
  inspectBrowserUrl: (url?: string, tabId?: string) => Promise<void>;
  handleBrowserTabUpdate: (payload: {
    tabId: string;
    url?: string | null;
    title?: string | null;
    loading?: boolean | null;
  }) => void;

  createChatSession: () => void;
  selectChatSession: (sessionId: string) => void;
  closeChatSession: (sessionId: string) => void;
  renameChatSession: (sessionId: string, title: string) => void;
  toggleSessionSkillTag: (skillId: string) => void;
  toggleSessionFileTag: (relPath: string) => void;
  toggleSessionNodeTag: (nodeId: string) => void;
  toggleSessionWorkflowTag: (workflowId: string) => void;
  toggleSessionPinnedAgent: (agentKey: string) => void;
  clearSessionTags: () => void;
  launchSubagentDirect: (
    provider: string,
    model: string,
    role: string,
    task: string,
    fileScope?: string[],
    agentId?: string | null
  ) => Promise<void>;

  pickChatAttachments: () => Promise<void>;
  addInlineAttachment: (attachment: ChatAttachment) => void;
  removePendingAttachment: (id: string) => void;

  createManualSnapshot: (label?: string) => Promise<void>;
  restoreSnapshot: (snapshotId: string) => Promise<void>;

  sendChat: (prompt: string) => Promise<void>;
  continueInterruptedChat: (assistantMessageId?: string) => Promise<void>;
  requestComposerDraft: (text: string, opts?: { append?: boolean }) => void;
  consumeComposerDraftRequest: (nonce: number) => void;
  editAndResendMessage: (messageId: string, newText: string) => Promise<void>;
  revertToBeforeMessage: (messageId: string) => Promise<void>;
  clearChatSession: () => Promise<void>;
  compactChatSession: () => Promise<void>;
  exportChatMarkdown: () => Promise<void>;
  exportFlowJson: () => Promise<void>;
  importFlowJson: () => Promise<void>;
  runFlow: (
    planOnly: boolean,
    retryFromNodeId?: string | null,
    resumeContinuation?: boolean,
    dirtyOnly?: boolean
  ) => Promise<void>;
  resumeFlowContinuation: () => Promise<void>;
  dismissFlowContinuation: () => Promise<void>;
  setFlowContinuation: (continuation: FlowContinuationState | null) => void;
  stopRun: () => Promise<void>;
  resolveDiffApproval: (requestId: string, approved: boolean, messageId?: string) => Promise<void>;
  applyFlowPatch: (messageId: string, accept: boolean) => Promise<void>;
  queueTerminalCommand: (command: string) => void;
  consumeTerminalCommand: (id: number) => void;

  handleAgentEvent: (event: AgentEvent) => void;
  handleNodeStateEvent: (nodeId: string, state: NodeRunState, progressLabel?: string | null) => void;
  handleRunComplete: (record: RunRecord) => void;
  handleChatMessage: (message: ChatMessage) => void;

  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  setPaletteOpen: (open: boolean, mode?: 'commands' | 'files' | 'symbols') => void;
  setTrustModalOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  pushOverlayBlock: () => void;
  popOverlayBlock: () => void;
  setFullDiffPayload: (payload: { messageId?: string; diff: DiffPayload } | null) => void;
  showToast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;

  forkChatSessionFromMessage: (messageId: string) => void;
  toggleSessionDocTag: (docId: string) => void;
  attachSessionWorktree: (label?: string) => Promise<void>;
  mergeActiveSessionWorktree: () => Promise<void>;
  discardActiveSessionWorktree: () => Promise<void>;
  refreshRunManifests: () => Promise<void>;
  refreshNodeDrift: () => Promise<void>;
  refreshPinnedDocs: () => Promise<void>;
  refreshPersonalMemory: () => Promise<void>;
  savePersonalMemory: (mem: PersonalMemory) => Promise<void>;
  refreshWorktrees: () => Promise<void>;
  refreshDiagnostics: () => Promise<void>;
  refreshMissions: () => Promise<void>;
  generateFlowFromPrompt: (goal: string, verifyCmd?: string) => Promise<void>;
  reverseMapRepoToCanvas: () => Promise<void>;
  addFlowFrame: (title?: string) => void;
  updateFlowFrame: (frameId: string, patch: Partial<FlowFrame>) => void;
  deleteFlowFrame: (frameId: string) => void;
  upsertWorkflowVariable: (variable: WorkflowVariable) => void;
  deleteWorkflowVariable: (key: string) => void;
  rewindToNodeCheckpoint: (checkpointId: string) => Promise<void>;
  setArenaOpen: (open: boolean, mode?: 'compare' | 'jury' | 'adversarial') => void;
  toggleHeatmap: () => void;
  setReplayStepIndex: (idx: number | null) => void;
  setHighlightedSpecNodeId: (nodeId: string | null) => void;
  addRunManifest: (manifest: RunManifest) => void;
  upsertMissionState: (mission: MissionRecord) => void;

  refreshGeneralProjects: () => Promise<void>;
  createGeneralProject: (name: string, description: string, instructions: string, iconColor?: string) => Promise<GeneralProject | null>;
  deleteGeneralProject: (projectId: string) => Promise<void>;
  openGeneralProject: (project: GeneralProject) => Promise<void>;

  refreshAgentPersonas: () => Promise<void>;
  saveAgentPersona: (scope: 'project' | 'global', persona: AgentPersona) => Promise<void>;
  deleteAgentPersona: (personaId: string) => Promise<void>;

  refreshCustomTeams: () => Promise<void>;
  saveCustomTeam: (scope: 'project' | 'global', team: CustomTeam) => Promise<void>;
  deleteCustomTeam: (teamId: string) => Promise<void>;
  setActiveSessionAgent: (agentId: string | null) => void;
  setActiveSessionTeam: (teamId: string | null) => void;
  toggleSessionAgent: (agentId: string) => void;
  toggleSessionTeam: (teamId: string) => void;
  clearSessionAgentsAndTeams: () => void;
  setQuotaLimitPrompt: (payload: QuotaLimitPromptPayload | null) => void;
  resolveQuotaLimitPrompt: (resolution: QuotaLimitResolution) => Promise<void>;

  refreshSwarmRuns: () => Promise<void>;
  setActiveSwarmId: (id: string | null) => void;
  launchSwarm: (params: { goal: string; presetId?: string | null; personaIds: string[]; useWorktrees: boolean }) => Promise<SwarmRun | null>;
  steerSwarmWorker: (swarmId: string, taskId: string, instruction: string) => Promise<void>;
  togglePauseSwarmWorker: (swarmId: string, taskId: string, paused: boolean) => Promise<void>;
  hotSwapSwarmWorkerModel: (swarmId: string, taskId: string, provider: string, model: string) => Promise<void>;
  stopSwarm: (swarmId: string) => Promise<void>;
  deleteSwarm: (swarmId: string) => Promise<void>;
  mergeSwarmWorktrees: (swarmId: string, verifyCommand?: string) => Promise<SwarmMergeReport | null>;
  exportSwarmToCanvas: (swarmId: string) => Promise<void>;
  syncSwarmRunToCanvas: (run: SwarmRun, activate?: boolean) => void;
  handleSwarmUpdated: (run: SwarmRun) => void;

  openArtifact: (artifact: ChatArtifact) => void;
  closeArtifact: () => void;
  setQuickLauncherOpen: (open: boolean) => void;
  setLiveVoiceOpen: (open: boolean) => void;
  pushInboxAlert: (alert: Omit<InboxAlert, 'id' | 'timestamp'>) => void;
  dismissInboxAlert: (id: string) => void;
  refreshLspStatus: () => Promise<void>;
  refreshCodeIndex: () => Promise<void>;
  refreshRemoteStatus: () => Promise<void>;
  startRemoteCompanion: (cfg: RemoteCompanionConfig) => Promise<void>;
  stopRemoteCompanion: () => Promise<void>;
  setDraftOnCanvas: (enabled: boolean) => void;
  setCanvasSubView: (view: 'graph' | 'team') => void;
  toggleExpandNode: (nodeId: string) => void;
  setCanvasZoom: (zoom: number) => void;
  handleWirePacketEvent: (packet: WirePacket) => void;
  handleFlowDebugStateEvent: (debugState: FlowDebugState) => void;
  refreshWirePackets: () => Promise<void>;
  saveWirePacketOverride: (edgeId: string, payloadJson: string, pinned: boolean) => Promise<void>;
  controlFlowDebug: (action: 'pause' | 'step' | 'continue') => Promise<void>;
  invalidateFlowCache: () => Promise<void>;
  checkArchitectureBoundaries: () => Promise<ArchitectureViolation[]>;
  refreshPinnedFacts: () => Promise<void>;
  addPinnedFact: (statement: string, category: string, linkedFiles: string[]) => Promise<void>;
  verifyPinnedFact: (factId: string) => Promise<void>;
  removePinnedFact: (factId: string) => Promise<void>;
  refreshSchemaIssues: () => Promise<void>;
  setMonorepoScope: (scopePath: string | null) => Promise<void>;
}

let persistGraphTimer: number | null = null;
let workspaceSearchTimer: number | null = null;
let workspaceSearchSeq = 0;

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function normalizeBrowserInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'https://www.google.com';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (
    trimmed.startsWith('localhost') ||
    trimmed.startsWith('127.0.0.1') ||
    trimmed.startsWith('[::1]')
  ) {
    return `http://${trimmed}`;
  }
  const hasWhitespace = /\s/.test(trimmed);
  if (!hasWhitespace && trimmed.includes('.')) {
    return `https://${trimmed}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

function titleFromUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.hostname.includes('google.') && u.searchParams.get('q')) {
      return `Search: ${u.searchParams.get('q')}`;
    }
    return u.hostname.replace(/^www\./, '') || raw;
  } catch {
    return raw.slice(0, 24) || 'New Tab';
  }
}

function emptyUsage(): ModelUsageStats {
  return {
    contextUsed: 0,
    contextSize: 0,
    contextPct: 0,
    sessionInputTokens: 0,
    sessionOutputTokens: 0,
    sessionCostUsd: 0,
    turns: 0,
    rateLimitStatus: null,
    rateLimitUtilization: null,
    rateLimitResetsAt: null,
    rateLimitType: null,
    fiveHourUtilization: null,
    fiveHourResetsAt: null,
    weeklyUtilization: null,
    weeklyResetsAt: null,
    lastProvider: null,
    lastModel: null,
  };
}

function createEmptyChatSession(index: number, messages: ChatMessage[] = []): ChatSession {
  const now = new Date().toISOString();
  return {
    id: `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: `Chat ${index}`,
    createdAt: now,
    updatedAt: now,
    messages,
    sessionIds: {},
    taggedSkills: [],
    taggedFiles: [],
    taggedNodeIds: [],
    taggedWorkflows: [],
    pinnedAgents: [],
    contextUsed: 0,
    contextSize: 0,
    sessionInputTokens: 0,
    sessionOutputTokens: 0,
    sessionCostUsd: 0,
    turns: 0,
    rateLimitStatus: null,
    rateLimitUtilization: null,
    rateLimitResetsAt: null,
    rateLimitType: null,
    fiveHourUtilization: null,
    fiveHourResetsAt: null,
    weeklyUtilization: null,
    weeklyResetsAt: null,
    lastProvider: null,
    lastModel: null,
    activeAgentId: null,
    activeTeamId: null,
    selectedAgentIds: [],
    selectedTeamIds: [],
  };
}

function usageFromSession(session: ChatSession | undefined): ModelUsageStats {
  if (!session) return emptyUsage();
  const contextPct =
    session.contextSize > 0
      ? Math.min(100, Math.round((session.contextUsed / session.contextSize) * 100))
      : 0;
  return {
    contextUsed: session.contextUsed ?? 0,
    contextSize: session.contextSize ?? 0,
    contextPct,
    sessionInputTokens: session.sessionInputTokens ?? 0,
    sessionOutputTokens: session.sessionOutputTokens ?? 0,
    sessionCostUsd: session.sessionCostUsd ?? 0,
    turns: session.turns ?? 0,
    rateLimitStatus: session.rateLimitStatus ?? null,
    rateLimitUtilization: session.rateLimitUtilization ?? null,
    rateLimitResetsAt: session.rateLimitResetsAt ?? null,
    rateLimitType: session.rateLimitType ?? null,
    fiveHourUtilization: session.fiveHourUtilization ?? null,
    fiveHourResetsAt: session.fiveHourResetsAt ?? null,
    weeklyUtilization: session.weeklyUtilization ?? null,
    weeklyResetsAt: session.weeklyResetsAt ?? null,
    lastProvider: session.lastProvider ?? null,
    lastModel: session.lastModel ?? null,
  };
}

const BROWSER_ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];

function createInitialBrowserTab(rawUrl = 'https://www.google.com'): BrowserTab {
  const url = normalizeBrowserInput(rawUrl);
  return {
    id: `btab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    title: titleFromUrl(url),
    url,
    loading: false,
    fetchResult: null,
    nonce: 1,
    mode: 'preview',
    zoomPct: 100,
  };
}

const INITIAL_CHAT_SESSION = createEmptyChatSession(1);
const INITIAL_BROWSER_TAB = createInitialBrowserTab('https://www.google.com');
const MAX_TOOL_BATCH_STEPS = 8;
const INITIAL_UPDATE_STATE: AppUpdateState = {
  status: 'idle',
  latestVersion: null,
  releaseUrl: null,
  releaseNotes: null,
  downloadedBytes: 0,
  totalBytes: null,
  percent: null,
  stagedInstallerPath: null,
  sha256: null,
  message: null,
  dismissedVersion: null,
  autoRestartCountdownSec: null,
};

function isWorkspaceBusyForAutoRestart(state: WorkspaceStore): boolean {
  if (state.isRunning) return true;
  if (state.tasks.some((t) => t.status === 'running')) return true;
  if (
    state.selectedFilePath &&
    state.filePreview &&
    state.filePreview.path === state.selectedFilePath &&
    state.editorDrafts[state.selectedFilePath] !== undefined &&
    state.editorDrafts[state.selectedFilePath] !== state.filePreview.content
  ) {
    return true;
  }
  return false;
}

function isQuotaErrorText(raw: string): boolean {
  const lower = raw.toLowerCase();
  return [
    'rate limit',
    'rate_limit',
    'ratelimit',
    'quota',
    'usage limit',
    'limit reached',
    'resource_exhausted',
    'too many requests',
    ' 429',
    'status 429',
    'http 429',
    'hit your weekly limit',
    'hit your 5-hour limit',
    'out of credits',
    'insufficient_quota',
  ].some((needle) => lower.includes(needle));
}

function appendThoughtSegment(
  segments: TurnSegment[],
  chunk: string,
  provider?: string | null,
  model?: string | null
): TurnSegment[] {
  if (!chunk) return segments;
  const last = segments[segments.length - 1];
  if (
    last &&
    last.kind === 'thought' &&
    (last.provider ?? null) === (provider ?? null) &&
    (last.model ?? null) === (model ?? null)
  ) {
    return [...segments.slice(0, -1), { ...last, text: last.text + chunk }];
  }
  return [
    ...segments,
    {
      kind: 'thought',
      id: `seg-${segments.length + 1}`,
      text: chunk,
      provider: provider ?? null,
      model: model ?? null,
    },
  ];
}

function appendTextSegment(segments: TurnSegment[], chunk: string): TurnSegment[] {
  if (!chunk) return segments;
  const last = segments[segments.length - 1];
  if (last && last.kind === 'text') {
    return [...segments.slice(0, -1), { ...last, text: last.text + chunk }];
  }
  return [...segments, { kind: 'text', id: `seg-${segments.length + 1}`, text: chunk }];
}

function appendToolSegment(segments: TurnSegment[], step: ActivityStep): TurnSegment[] {
  const last = segments[segments.length - 1];
  if (
    last &&
    last.kind === 'tools' &&
    (last.model ?? null) === (step.model ?? null)
  ) {
    const hasRunning = last.steps.some((s) => s.status === 'running');
    if (last.steps.length < MAX_TOOL_BATCH_STEPS || hasRunning) {
      return [...segments.slice(0, -1), { ...last, steps: [...last.steps, step] }];
    }
  }
  return [
    ...segments,
    {
      kind: 'tools',
      id: `seg-${segments.length + 1}`,
      steps: [step],
      provider: step.provider ?? null,
      model: step.model ?? null,
    },
  ];
}

function upsertSubagentSegment(
  segments: TurnSegment[],
  agent: SubagentRunSummary
): TurnSegment[] {
  const idx = segments.findIndex((seg) => seg.kind === 'subagent' && seg.agent.id === agent.id);
  if (idx >= 0) {
    return segments.map((seg, i) =>
      i === idx && seg.kind === 'subagent' ? { ...seg, agent } : seg
    );
  }
  return [...segments, { kind: 'subagent', id: `subseg-${agent.id}`, agent }];
}

function updateToolResultInSegments(
  segments: TurnSegment[],
  callId: string,
  status: string,
  text: string | null,
  lineCount: number | null
): TurnSegment[] {
  const next = segments.map((seg) =>
    seg.kind === 'tools' ? { ...seg, steps: [...seg.steps] } : seg
  );
  if (callId) {
    for (let s = next.length - 1; s >= 0; s--) {
      const seg = next[s];
      if (seg.kind !== 'tools') continue;
      for (let i = seg.steps.length - 1; i >= 0; i--) {
        if (seg.steps[i].callId === callId) {
          seg.steps[i] = { ...seg.steps[i], status, text, lineCount };
          return next;
        }
      }
    }
  }
  for (let s = next.length - 1; s >= 0; s--) {
    const seg = next[s];
    if (seg.kind !== 'tools') continue;
    for (let i = seg.steps.length - 1; i >= 0; i--) {
      if (seg.steps[i].kind === 'tool' && seg.steps[i].status === 'running') {
        seg.steps[i] = { ...seg.steps[i], status, text, lineCount };
        return next;
      }
    }
  }
  return next;
}

function cloneGraph(graph: FlowGraph): FlowGraph {
  return JSON.parse(JSON.stringify(graph)) as FlowGraph;
}

function normalizeNodeFiles(node: { file?: string | null; files?: string[] }): string[] {
  const out: string[] = [];
  if (node.file && node.file.trim()) out.push(node.file.trim());
  for (const f of node.files ?? []) {
    const trimmed = f.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

function formatToolInputPreview(input: unknown, target?: string | null): string | null {
  const normalizeFull = (raw: string) => {
    const normalized = raw.replace(/\r\n/g, '\n').trim();
    return normalized.length <= 4000 ? normalized : `${normalized.slice(0, 3997)}...`;
  };
  if (typeof input === 'string' && input.trim()) {
    return normalizeFull(input);
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const rec = input as Record<string, unknown>;
    const preferred = [
      'command',
      'CommandLine',
      'command_line',
      'cmd',
      'script',
      'path',
      'Path',
      'file_path',
      'filePath',
      'pattern',
      'query',
      'prompt',
      'url',
      'label',
      'action',
    ];
    for (const key of preferred) {
      const val = rec[key];
      if (typeof val === 'string' && val.trim()) {
        let full = normalizeFull(val);
        if ((key === 'command' || key === 'cmd') && Array.isArray(rec.args)) {
          const joined = rec.args.filter((a): a is string => typeof a === 'string').join(' ');
          if (joined) full = normalizeFull(`${full} ${joined}`);
        }
        return `${key}=${full}`;
      }
    }
    if (Array.isArray(rec.args)) {
      const joined = rec.args.filter((a): a is string => typeof a === 'string').join(' ');
      if (joined) return `args=${normalizeFull(joined)}`;
    }
    for (const [k, v] of Object.entries(rec)) {
      if (typeof v === 'string' && v.trim()) {
        return `${k}=${normalizeFull(v)}`;
      }
    }
  }
  if (target && target.trim()) return normalizeFull(target);
  return null;
}

function upsertToolStepInState(
  steps: ActivityStep[],
  segments: TurnSegment[],
  incoming: ActivityStep
): { steps: ActivityStep[]; segments: TurnSegment[] } {
  const cid = incoming.callId;
  if (cid) {
    let existingIdx = -1;
    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i].callId === cid) {
        existingIdx = i;
        break;
      }
    }
    if (existingIdx >= 0) {
      const prev = steps[existingIdx];
      const nextLabel = prev.label === 'Tool' && incoming.label !== 'Tool' ? incoming.label : prev.label;
      const nextTarget = incoming.target && incoming.target.trim() ? incoming.target : prev.target;
      const nextPreview =
        incoming.inputPreview &&
        (!prev.inputPreview || incoming.inputPreview.length >= prev.inputPreview.length)
          ? incoming.inputPreview
          : prev.inputPreview;
      const merged: ActivityStep = {
        ...prev,
        label: nextLabel,
        target: nextTarget,
        inputPreview: nextPreview,
      };
      const nextSteps = steps.map((s, idx) => (idx === existingIdx ? merged : s));
      const nextSegments = segments.map((seg) =>
        seg.kind === 'tools'
          ? {
              ...seg,
              steps: seg.steps.map((st) => (st.callId === cid ? { ...st, ...merged } : st)),
            }
          : seg
      );
      return { steps: nextSteps, segments: nextSegments };
    }
  }
  return {
    steps: [...steps, incoming],
    segments: appendToolSegment(segments, incoming),
  };
}

function createStarterTemplateGraph(): FlowGraph {
  return {
    schemaVersion: '1.0',
    nodes: [
      {
        id: 'node-trigger-1',
        type: 'node',
        title: 'Entry Request',
        tag: 'HTTP',
        contract: 'Accept request payload and validate entry fields.',
        inputs: [],
        outputs: [{ id: 'out', label: 'Payload' }],
        x: 72,
        y: 160,
        files: [],
        notes: '',
        accentColor: null,
        runState: 'idle',
      },
      {
        id: 'node-guard-1',
        type: 'node',
        title: 'Verify Input',
        tag: 'CHECK',
        contract: 'Validate schema, bounds, and permissions before mutating state.',
        inputs: [{ id: 'in', label: 'Payload' }],
        outputs: [
          { id: 'true', label: 'Valid' },
          { id: 'false', label: 'Invalid' },
        ],
        x: 384,
        y: 160,
        files: [],
        notes: '',
        accentColor: '#d99b38',
        runState: 'idle',
      },
      {
        id: 'node-action-1',
        type: 'node',
        title: 'Core Logic',
        tag: 'STEP',
        contract: 'Run deterministic transform and persist output atomically.',
        inputs: [{ id: 'in', label: 'In' }],
        outputs: [{ id: 'out', label: 'Result' }],
        x: 696,
        y: 88,
        files: [],
        notes: '',
        accentColor: null,
        runState: 'idle',
      },
      {
        id: 'node-error-1',
        type: 'node',
        title: 'Return Error',
        tag: 'ERR',
        contract: 'Return structured 4xx error without partial writes.',
        inputs: [{ id: 'in', label: 'Error' }],
        outputs: [],
        x: 696,
        y: 264,
        files: [],
        notes: '',
        accentColor: '#dc5b5b',
        runState: 'idle',
      },
      {
        id: 'node-test-1',
        type: 'node',
        title: 'Verify Invariants',
        tag: 'TEST',
        contract: 'Verify invalid inputs reject cleanly and valid inputs persist.',
        inputs: [{ id: 'in', label: 'In' }],
        outputs: [],
        x: 1008,
        y: 88,
        files: [],
        notes: '',
        accentColor: '#3fb97c',
        runState: 'idle',
      },
    ],
    edges: [
      { id: 'edge-1', source: 'node-trigger-1', sourcePort: 'out', target: 'node-guard-1', targetPort: 'in' },
      { id: 'edge-2', source: 'node-guard-1', sourcePort: 'true', target: 'node-action-1', targetPort: 'in' },
      { id: 'edge-3', source: 'node-guard-1', sourcePort: 'false', target: 'node-error-1', targetPort: 'in' },
      { id: 'edge-4', source: 'node-action-1', sourcePort: 'out', target: 'node-test-1', targetPort: 'in' },
    ],
  };
}

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => {
  const initialResumeFolder = isTauriRuntime() ? getCachedLastOpenFolder() : null;
  return {
  initialized: false,
  loadingWorkspace: Boolean(initialResumeFolder),
  loadingWorkspacePath: initialResumeFolder,
  appVersion: '0.4.4',
  updateState: INITIAL_UPDATE_STATE,
  globalConfig: null,
  appearance: DEFAULT_APPEARANCE,
  trustedFolders: [],
  providers: [],
  detectingProviders: false,

  rootPath: null,
  folderName: '',
  parentPath: '',
  trusted: false,
  gitBranch: null,
  gitStatus: null,
  selectedGitDiff: null,

  graph: null,
  workflows: [],
  activeWorkflowId: 'wf-main',
  projectMemory: null,
  undoStack: [],
  redoStack: [],
  selectedNodeId: null,
  selectedNodeIds: [],
  scopedNodeId: null,

  config: null,
  spec: null,
  chat: [],
  chatSessions: [INITIAL_CHAT_SESSION],
  activeChatSessionId: INITIAL_CHAT_SESSION.id,
  runningChatSessionId: null,
  pendingAttachments: [],
  runs: [],
  flowContinuation: null,
  snapshots: [],
  files: [],
  fileFilter: '',
  selectedFilePath: null,
  filePreview: null,
  mediaPreviews: {},
  loadingMediaPath: null,
  openFilePaths: [],
  editorDrafts: {},
  searchQuery: '',
  searchResults: [],
  searchingFiles: false,

  isRunning: false,
  runProgressLabel: null,
  streamingTurn: null,
  composerDraftRequest: null,
  contextPct: 0,
  modelUsage: emptyUsage(),
  quotaUsage: null,
  allProviderQuotas: {},
  loadingQuota: false,
  showMinimap: false,
  terminalCommandQueue: null,

  tasks: [],
  taskLogs: {},
  skills: [],
  browserTabs: [INITIAL_BROWSER_TAB],
  activeBrowserTabId: INITIAL_BROWSER_TAB.id,
  browserUrl: INITIAL_BROWSER_TAB.url,
  browserLoading: false,
  browserFetchResult: null,
  browserNonce: 1,

  settingsOpen: false,
  settingsTab: 'providers',
  paletteOpen: false,
  paletteMode: 'commands',
  trustModalOpen: false,
  shortcutsOpen: false,
  overlayBlockCount: 0,
  pendingTrustCallback: null,
  fullDiffPayload: null,
  toasts: [],

  runManifests: [],
  nodeDriftBadges: {},
  pinnedDocs: [],
  personalMemory: null,
  worktrees: [],
  diagnostics: [],
  missions: [],
  arenaOpen: false,
  arenaInitialMode: 'compare',
  heatmapEnabled: false,
  replayStepIndex: null,
  highlightedSpecNodeId: null,

  generalProjects: [],
  agentPersonas: [],
  customTeams: [],
  quotaLimitPrompt: null,
  swarmRuns: [],
  activeSwarmId: null,
  activeArtifact: null,
  artifactHistory: [],
  quickLauncherOpen: false,
  liveVoiceOpen: false,
  inboxAlerts: [],
  lspStatuses: [],
  codeIndexStatus: null,
  remoteStatus: null,
  wirePackets: {},
  flowDebugState: { paused: false, pausedNodeId: null, stepMode: false, cachedNodeIds: [] },
  architectureViolations: [],
  pinnedFacts: [],
  schemaIssues: [],
  draftOnCanvas: false,
  canvasSubView: 'graph',
  expandedNodeIds: [],
  canvasZoom: 1,

  initializeApp: async () => {
    if (!isTauriRuntime()) {
      const appearance = applyAppearanceToDom(get().appearance);
      const previewMode =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('preview')
          : null;
      if (previewMode === 'skeleton-start') {
        set({ appearance, initialized: false, loadingWorkspace: false, loadingWorkspacePath: null });
        return;
      }
      if (previewMode === 'skeleton') {
        set({ appearance, initialized: true });
        return;
      }
      set({ appearance, initialized: true, loadingWorkspace: false, loadingWorkspacePath: null });
      return;
    }
    try {
      const [globalConfig, trustedFolders, appVersion] = await Promise.all([
        tauriApi.getGlobalConfig(),
        tauriApi.listTrustedFolders(),
        isTauriRuntime() ? tauriApi.getAppVersion().catch(() => '0.4.4') : Promise.resolve('0.4.4'),
      ]);
      if (globalConfig.layoutJson) {
        setCachedLayoutSnapshot(globalConfig.layoutJson);
        useLayoutStore.getState().hydrateFromJson(globalConfig.layoutJson);
      }
      const appearance = applyAppearanceToDom(globalConfig.appearance);
      const needsThemePersist =
        globalConfig.appearance?.theme !== appearance.theme ||
        (globalConfig.appearance?.themeVersion ?? 0) !== appearance.themeVersion;
      const mergedGlobalConfig = { ...globalConfig, appearance };
      const resumeFolder = mergedGlobalConfig.lastOpenFolder?.trim() || null;
      if (!resumeFolder) {
        setCachedLastOpenFolder(null);
      }
      set({
        appVersion,
        globalConfig: mergedGlobalConfig,
        appearance,
        trustedFolders,
        initialized: true,
        loadingWorkspace: Boolean(resumeFolder),
        loadingWorkspacePath: resumeFolder,
      });
      if (needsThemePersist && isTauriRuntime()) {
        void tauriApi.updateGlobalConfig(mergedGlobalConfig).catch(() => {});
      }

      // Run global background probes without blocking workspace restoration
      void Promise.allSettled([
        get().refreshProviders(),
        get().refreshSkills(),
        get().refreshTasks(),
        get().refreshGitStatus(),
        get().refreshQuotaUsage(),
        get().refreshGeneralProjects(),
        get().refreshAgentPersonas(),
        get().refreshCustomTeams(),
        get().refreshRemoteStatus(),
      ]);

      if (resumeFolder) {
        await get().openWorkspaceFolder(resumeFolder, { silentRestore: true });
      }
      if (isTauriRuntime()) {
        window.setTimeout(() => {
          void get().checkForUpdates({ silent: true });
        }, 2000);
      }
    } catch (err) {
      set({ initialized: true, loadingWorkspace: false, loadingWorkspacePath: null });
      get().showToast(formatIpcError(err), 'error');
    }
  },

  checkForUpdates: async (opts) => {
    if (!isTauriRuntime()) return null;
    const silent = opts?.silent ?? false;
    const cur = get().updateState;
    if (
      cur.status === 'downloading' ||
      cur.status === 'verifying' ||
      cur.status === 'installing'
    ) {
      return null;
    }
    if (silent && cur.status === 'ready') {
      return null;
    }
    const channel = get().globalConfig?.updateChannel ?? 'stable';
    if (!silent) {
      set((s) => ({
        updateState: {
          ...s.updateState,
          status: 'checking',
          message: `Checking GitHub Releases (${channel})...`,
        },
      }));
    }
    try {
      const res = await tauriApi.checkUpdates(channel);
      set((s) => ({
        appVersion: res.currentVersion || s.appVersion,
        updateState: {
          ...s.updateState,
          status: res.updateAvailable ? 'available' : 'up-to-date',
          latestVersion: res.latestVersion ?? null,
          releaseUrl: res.releaseUrl ?? null,
          releaseNotes: res.releaseNotes ?? null,
          message: res.message,
          dismissedVersion:
            !silent && res.latestVersion && s.updateState.dismissedVersion === res.latestVersion
              ? null
              : s.updateState.dismissedVersion,
        },
      }));
      if (res.updateAvailable && res.installerUrl) {
        const autoEnabled = get().globalConfig?.autoUpdate !== false;
        if (autoEnabled) {
          void get().downloadAndStageUpdate();
        } else if (!silent) {
          get().showToast(`Axonweft v${res.latestVersion} is available`, 'info');
        }
      } else if (!silent) {
        get().showToast(res.message, 'info');
      }
      return res;
    } catch (err) {
      const msg = formatIpcError(err);
      set((s) => ({
        updateState: {
          ...s.updateState,
          status: silent && s.updateState.status === 'idle' ? 'idle' : 'error',
          message: silent ? s.updateState.message : msg,
        },
      }));
      if (!silent) {
        get().showToast(`Update check failed: ${msg}`, 'error');
      }
      return null;
    }
  },

  downloadAndStageUpdate: async () => {
    if (!isTauriRuntime()) return null;
    const cur = get().updateState;
    if (
      cur.status === 'downloading' ||
      cur.status === 'verifying' ||
      cur.status === 'installing'
    ) {
      return null;
    }
    const channel = get().globalConfig?.updateChannel ?? 'stable';
    set((s) => ({
      updateState: {
        ...s.updateState,
        status: 'downloading',
        downloadedBytes: 0,
        percent: 0,
        dismissedVersion: null,
        message: s.updateState.latestVersion
          ? `Downloading Axonweft v${s.updateState.latestVersion}...`
          : 'Downloading update...',
      },
    }));
    try {
      const staged = await tauriApi.downloadUpdate(channel);
      const stateAfter = get();
      const autoEnabled = stateAfter.globalConfig?.autoUpdate !== false;
      const canAutoRestart =
        autoEnabled &&
        stateAfter.updateState.dismissedVersion !== staged.version &&
        !isWorkspaceBusyForAutoRestart(stateAfter);

      set((s) => ({
        updateState: {
          ...s.updateState,
          status: 'ready',
          latestVersion: staged.version,
          stagedInstallerPath: staged.installerPath,
          sha256: staged.sha256,
          releaseUrl: staged.releaseUrl ?? s.updateState.releaseUrl,
          releaseNotes: staged.releaseNotes ?? s.updateState.releaseNotes,
          percent: 100,
          autoRestartCountdownSec: canAutoRestart ? 6 : null,
          message: `Axonweft v${staged.version} downloaded and SHA-256 verified.`,
        },
      }));
      return staged;
    } catch (err) {
      const msg = formatIpcError(err);
      set((s) => ({
        updateState: {
          ...s.updateState,
          status: 'error',
          autoRestartCountdownSec: null,
          message: msg,
        },
      }));
      get().showToast(`Auto-update download failed: ${msg}`, 'error');
      return null;
    }
  },

  downloadAndInstallUpdate: async () => {
    const state = get();
    if (state.updateState.status === 'ready' && state.updateState.stagedInstallerPath) {
      await get().applyStagedUpdate();
      return;
    }
    const staged = await get().downloadAndStageUpdate();
    if (staged?.installerPath) {
      await get().applyStagedUpdate();
    }
  },

  applyStagedUpdate: async () => {
    const state = get();
    const path = state.updateState.stagedInstallerPath;
    if (!path || state.updateState.status === 'installing') return;
    const ver = state.updateState.latestVersion ?? '';
    set((s) => ({
      updateState: {
        ...s.updateState,
        status: 'installing',
        autoRestartCountdownSec: null,
        message: ver
          ? `Installing Axonweft v${ver} and restarting...`
          : 'Installing update and restarting...',
      },
    }));
    try {
      await tauriApi.installUpdate(path);
    } catch (err) {
      const msg = formatIpcError(err);
      set((s) => ({
        updateState: {
          ...s.updateState,
          status: 'ready',
          autoRestartCountdownSec: null,
          message: msg,
        },
      }));
      get().showToast(`Could not launch update installer: ${msg}`, 'error');
    }
  },

  deferAutoUpdate: () =>
    set((s) => ({
      updateState: {
        ...s.updateState,
        autoRestartCountdownSec: null,
        dismissedVersion: s.updateState.latestVersion ?? 'dismissed',
      },
    })),

  tickAutoUpdateCountdown: () => {
    const state = get();
    const sec = state.updateState.autoRestartCountdownSec;
    if (sec === null || state.updateState.status !== 'ready') return;
    if (isWorkspaceBusyForAutoRestart(state) || state.globalConfig?.autoUpdate === false) {
      set((s) => ({
        updateState: { ...s.updateState, autoRestartCountdownSec: null },
      }));
      return;
    }
    if (sec <= 1) {
      void get().applyStagedUpdate();
      return;
    }
    set((s) => ({
      updateState: { ...s.updateState, autoRestartCountdownSec: sec - 1 },
    }));
  },

  handleUpdateProgress: (ev) => {
    set((s) => {
      if (s.updateState.status === 'installing') return {};
      const nextStatus: AppUpdateStatus =
        ev.stage === 'verifying'
          ? 'verifying'
          : ev.stage === 'ready'
            ? 'ready'
            : ev.stage === 'error'
              ? 'error'
              : 'downloading';
      return {
        updateState: {
          ...s.updateState,
          status: nextStatus,
          latestVersion: ev.version || s.updateState.latestVersion,
          downloadedBytes: ev.downloadedBytes,
          totalBytes: ev.totalBytes ?? s.updateState.totalBytes,
          percent: ev.percent ?? s.updateState.percent,
          message: ev.message || s.updateState.message,
        },
      };
    });
  },

  refreshProviders: async () => {
    set({ detectingProviders: true });
    try {
      const providers = await tauriApi.detectProviders(get().rootPath);
      set({ providers, detectingProviders: false });
      const patch = computeConfigModelReconciliation(providers, get().config);
      if (patch) {
        if (get().rootPath) {
          await get().updateProjectConfig(patch);
        } else if (get().config) {
          set({ config: { ...get().config!, ...patch } });
        }
        void get().refreshQuotaUsage();
      }
    } catch (err) {
      set({ detectingProviders: false });
      get().showToast(formatIpcError(err), 'error');
    }
  },

  refreshSingleProvider: async (providerId: string) => {
    try {
      const updated = await tauriApi.detectSingleProvider(providerId, get().rootPath);
      if (!updated) {
        await get().refreshProviders();
        return;
      }
      const prev = get().providers;
      const exists = prev.some((p) => p.id === updated.id);
      const nextProviders = exists
        ? prev.map((p) => (p.id === updated.id ? updated : p))
        : [...prev, updated];
      set({ providers: nextProviders });
      const patch = computeConfigModelReconciliation(nextProviders, get().config);
      if (patch) {
        if (get().rootPath) {
          await get().updateProjectConfig(patch);
        } else if (get().config) {
          set({ config: { ...get().config!, ...patch } });
        }
        void get().refreshQuotaUsage();
      }
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  refreshQuotaUsage: async () => {
    await get().refreshAllProviderQuotas();
  },

  refreshAllProviderQuotas: async () => {
    const state = get();
    const resolved = resolveActiveModelSelection(state.providers, state.config);
    const activeProviderId = resolved.providerId;
    const activeModel = resolved.model || (state.config?.defaultModel ?? '');
    const connected = getConnectedProviders(state.providers);
    if (!isTauriRuntime()) {
      const existing = activeProviderId
        ? (state.allProviderQuotas[activeProviderId] ?? state.quotaUsage)
        : null;
      set({ quotaUsage: existing, loadingQuota: false });
      return;
    }
    if (connected.length === 0 && !activeProviderId) {
      set({ quotaUsage: null, loadingQuota: false });
      return;
    }
    set({ loadingQuota: true });
    try {
      const targets: { id: string; model: string }[] = connected.map((p) => ({
        id: p.id,
        model:
          p.id === activeProviderId && activeModel
            ? activeModel
            : p.models[0] ?? '',
      }));
      if (activeProviderId && !targets.some((t) => t.id === activeProviderId)) {
        targets.push({ id: activeProviderId, model: activeModel });
      }
      const results = await Promise.all(
        targets.map(async (t) => {
          try {
            const q = await tauriApi.getProviderQuotaUsage(t.id, t.model);
            return [t.id, q] as const;
          } catch {
            return null;
          }
        })
      );
      const nextMap: Record<string, ProviderQuotaUsage> = { ...get().allProviderQuotas };
      for (const entry of results) {
        if (entry) {
          nextMap[entry[0]] = entry[1];
        }
      }
      const activeQuota = activeProviderId ? (nextMap[activeProviderId] ?? null) : null;
      set({ allProviderQuotas: nextMap, quotaUsage: activeQuota, loadingQuota: false });
    } catch {
      set({ loadingQuota: false });
    }
  },

  openFolderPicker: async () => {
    const selected = await pickFolderDialog();
    if (selected) {
      await get().openWorkspaceFolder(selected);
    }
  },

  closeWorkspaceFolder: () => {
    setCachedLastOpenFolder(null);
    if (isTauriRuntime()) {
      void tauriApi.browserWebviewHideAll().catch(() => {});
      void tauriApi.terminalKillAll().catch(() => {});
    }
    const freshSession = createEmptyChatSession(1);
    set({
      loadingWorkspace: false,
      loadingWorkspacePath: null,
      rootPath: null,
      folderName: '',
      parentPath: '',
      trusted: false,
      gitBranch: null,
      gitStatus: null,
      selectedGitDiff: null,
      graph: null,
      workflows: [],
      activeWorkflowId: 'wf-main',
      projectMemory: null,
      undoStack: [],
      redoStack: [],
      selectedNodeId: null,
      selectedNodeIds: [],
      scopedNodeId: null,
      config: null,
      spec: null,
      chat: [],
      chatSessions: [freshSession],
      activeChatSessionId: freshSession.id,
      runningChatSessionId: null,
      pendingAttachments: [],
      runs: [],
      flowContinuation: null,
      snapshots: [],
      files: [],
      fileFilter: '',
      selectedFilePath: null,
      filePreview: null,
      mediaPreviews: {},
      loadingMediaPath: null,
      openFilePaths: [],
      editorDrafts: {},
      searchQuery: '',
      searchResults: [],
      searchingFiles: false,
      isRunning: false,
      runProgressLabel: null,
      streamingTurn: null,
      quotaLimitPrompt: null,
      trustModalOpen: false,
      pendingTrustCallback: null,
      wirePackets: {},
      architectureViolations: [],
      pinnedFacts: [],
      schemaIssues: [],
    });
    void get().updateGlobalConfig({ lastOpenFolder: null });
  },

  removeRecentFolder: async (folderPath) => {
    const gc = get().globalConfig;
    if (!gc) return;
    const next = gc.recentFolders.filter((p) => p !== folderPath);
    await get().updateGlobalConfig({ recentFolders: next });
  },

  openWorkspaceFolder: async (folderPath, opts) => {
    useLayoutStore.getState().setWorkspaceDrawerOpen(false);
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    set({
      loadingWorkspace: true,
      loadingWorkspacePath: folderPath,
      trustModalOpen: false,
    });
    try {
      const [loaded, globalConfig, savedActivity] = await Promise.all([
        tauriApi.openWorkspace(folderPath),
        tauriApi.getGlobalConfig(),
        resolveWorkspaceActivity(folderPath),
      ]);

      const normalizedGraph: FlowGraph = {
        ...loaded.graph,
        nodes: loaded.graph.nodes.map((n) => ({
          ...n,
          files: normalizeNodeFiles(n),
          notes: n.notes ?? '',
        })),
      };

      const nowIso = new Date().toISOString();
      const normalizedWorkflows: WorkflowCanvas[] =
        loaded.workflows && loaded.workflows.length > 0
          ? loaded.workflows.map((wf) => ({
              ...wf,
              graph: {
                ...wf.graph,
                nodes: wf.graph.nodes.map((n) => ({
                  ...n,
                  files: normalizeNodeFiles(n),
                  notes: n.notes ?? '',
                })),
              },
            }))
          : [
              {
                id: 'wf-main',
                name: 'Main Workflow',
                description: '',
                createdAt: nowIso,
                updatedAt: nowIso,
                graph: normalizedGraph,
              },
            ];
      const defaultWorkflowId =
        loaded.activeWorkflowId &&
        normalizedWorkflows.some((w) => w.id === loaded.activeWorkflowId)
          ? loaded.activeWorkflowId
          : normalizedWorkflows[0].id;

      const sessions =
        loaded.chatSessions && loaded.chatSessions.length > 0
          ? loaded.chatSessions.map((s) => ({
              ...s,
              taggedWorkflows: s.taggedWorkflows ?? [],
              pinnedAgents: s.pinnedAgents ?? [],
              activeAgentId: s.activeAgentId ?? null,
              activeTeamId: s.activeTeamId ?? null,
              selectedAgentIds:
                s.selectedAgentIds ?? (s.activeAgentId ? [s.activeAgentId] : []),
              selectedTeamIds:
                s.selectedTeamIds ?? (s.activeTeamId ? [s.activeTeamId] : []),
            }))
          : [createEmptyChatSession(1, loaded.chat ?? [])];

      const restored = reconcileRestoredWorkspaceState({
        files: loaded.files,
        workflows: normalizedWorkflows,
        defaultWorkflowId,
        sessions,
        saved: savedActivity,
      });

      const activeWfGraph =
        normalizedWorkflows.find((w) => w.id === restored.activeWorkflowId)?.graph ??
        normalizedGraph;
      const activeSession =
        sessions.find((s) => s.id === restored.activeChatSessionId) ?? sessions[0];
      const initialUsage = usageFromSession(activeSession);

      const restoredBrowserTabs = restored.browserTabs ?? [INITIAL_BROWSER_TAB];
      const restoredActiveBrowserId =
        restored.activeBrowserTabId ?? restoredBrowserTabs[0].id;
      const restoredActiveBrowser =
        restoredBrowserTabs.find((t) => t.id === restoredActiveBrowserId) ??
        restoredBrowserTabs[0];

      setCachedLastOpenFolder(loaded.rootPath);

      set({
        globalConfig,
        rootPath: loaded.rootPath,
        folderName: loaded.name,
        parentPath: loaded.parentPath,
        trusted: loaded.trusted,
        gitBranch: loaded.gitBranch ?? null,
        gitStatus: null,
        selectedGitDiff: null,
        graph: activeWfGraph,
        workflows: normalizedWorkflows,
        activeWorkflowId: restored.activeWorkflowId,
        projectMemory: loaded.memory ?? {
          schemaVersion: '1.0',
          overview: '',
          conventions: [],
          tasks: [],
          decisions: [],
          recentTurns: [],
          updatedAt: nowIso,
        },
        undoStack: [],
        redoStack: [],
        selectedNodeId: restored.selectedNodeId,
        selectedNodeIds: restored.selectedNodeIds,
        scopedNodeId: restored.scopedNodeId,
        showMinimap: restored.showMinimap,
        canvasSubView: restored.canvasSubView,
        config: loaded.config,
        spec: loaded.spec,
        chat: activeSession.messages,
        chatSessions: sessions,
        activeChatSessionId: activeSession.id,
        runningChatSessionId: null,
        contextPct: initialUsage.contextPct,
        modelUsage: initialUsage,
        pendingAttachments: [],
        runs: loaded.runs,
        runManifests: [],
        flowContinuation: loaded.flowContinuation ?? null,
        snapshots: loaded.snapshots,
        files: loaded.files,
        fileFilter: restored.fileFilter,
        searchQuery: '',
        searchResults: [],
        selectedFilePath: restored.selectedFilePath,
        filePreview: null,
        mediaPreviews: {},
        loadingMediaPath: null,
        openFilePaths: restored.openFilePaths,
        editorDrafts: { ...restored.unsavedEditorDrafts },
        browserTabs: restoredBrowserTabs,
        activeBrowserTabId: restoredActiveBrowserId,
        browserUrl: restoredActiveBrowser.url,
        browserLoading: false,
        trustModalOpen: false,
        pendingTrustCallback: null,
      });

      const fastLocalHydration = Promise.allSettled([
        restored.selectedFilePath
          ? get().selectFile(restored.selectedFilePath, false)
          : Promise.resolve(),
        get().refreshSkills(),
        get().refreshTasks(),
        get().refreshGitStatus(),
        get().refreshAgentPersonas(),
        get().refreshCustomTeams(),
        get().refreshSwarmRuns(),
        get().refreshRunManifests(),
        get().refreshPinnedFacts(),
        get().refreshPinnedDocs(),
        get().refreshPersonalMemory(),
        get().refreshWorktrees(),
        get().refreshMissions(),
      ]);

      await Promise.race([
        fastLocalHydration,
        new Promise<void>((resolve) => globalThis.setTimeout(resolve, 650)),
      ]);

      // Re-apply unsaved drafts in case selectFile populated filePreview after open
      if (Object.keys(restored.unsavedEditorDrafts).length > 0) {
        set((s) => ({
          editorDrafts: { ...s.editorDrafts, ...restored.unsavedEditorDrafts },
        }));
      }

      // Run external CLI/quota/LSP probes asynchronously so slow subprocesses never stall entry
      void get().refreshProviders();
      void get().refreshQuotaUsage();
      void get().refreshLspStatus();

      const elapsed =
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
      if (elapsed < 240) {
        await new Promise<void>((resolve) =>
          globalThis.setTimeout(resolve, Math.round(240 - elapsed))
        );
      }

      set({
        loadingWorkspace: false,
        loadingWorkspacePath: null,
        trustModalOpen: !loaded.trusted,
      });
      if (!opts?.silentRestore) {
        get().showToast(`Opened ${loaded.name}`, 'success');
      }
    } catch (err) {
      if (opts?.silentRestore) {
        setCachedLastOpenFolder(null);
        void get().updateGlobalConfig({ lastOpenFolder: null });
      }
      set({
        loadingWorkspace: false,
        loadingWorkspacePath: null,
      });
      get().showToast(
        opts?.silentRestore
          ? `Could not restore previous folder: ${formatIpcError(err)}`
          : formatIpcError(err),
        opts?.silentRestore ? 'info' : 'error'
      );
    }
  },

  trustCurrentFolder: async () => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const trustedFolders = await tauriApi.trustWorkspace(root);
      const cb = get().pendingTrustCallback;
      set({
        trusted: true,
        trustedFolders,
        trustModalOpen: false,
        pendingTrustCallback: null,
      });
      get().showToast(`Trusted ${get().folderName}`, 'success');
      if (cb) cb();
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  revokeFolderTrust: async (folderPath) => {
    try {
      const trustedFolders = await tauriApi.revokeWorkspaceTrust(folderPath);
      const current = get().rootPath;
      const revokedCurrent =
        current && current.toLowerCase() === folderPath.toLowerCase();
      set({
        trustedFolders,
        trusted: revokedCurrent ? false : get().trusted,
      });
      get().showToast('Revoked folder trust');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  requireTrust: (action) => {
    if (get().trusted) return true;
    set({ trustModalOpen: true, pendingTrustCallback: action });
    return false;
  },

  selectNode: (nodeId) =>
    set({
      selectedNodeId: nodeId,
      selectedNodeIds: nodeId ? [nodeId] : [],
    }),

  setSelectedNodes: (nodeIds) =>
    set({
      selectedNodeIds: nodeIds,
      selectedNodeId: nodeIds.length > 0 ? nodeIds[nodeIds.length - 1] : null,
    }),

  selectAllNodes: () => {
    const ids = (get().graph?.nodes ?? []).map((n) => n.id);
    set({
      selectedNodeIds: ids,
      selectedNodeId: ids[0] ?? null,
    });
  },

  setScopedNode: (nodeId) => set({ scopedNodeId: nodeId }),

  updateGraph: (updater, pushUndo = true) => {
    const state = get();
    if (!state.graph || !state.rootPath) return;
    const prev = cloneGraph(state.graph);
    const next = updater(cloneGraph(state.graph));
    const activeWf = state.workflows.find((w) => w.id === state.activeWorkflowId);
    const specLabel = activeWf?.name || state.folderName;
    const specPreview = previewSpecClient(specLabel, next, state.spec?.hash);
    const nowIso = new Date().toISOString();
    const nextWorkflows =
      state.workflows.length > 0
        ? state.workflows.map((wf) =>
            wf.id === state.activeWorkflowId ? { ...wf, graph: next, updatedAt: nowIso } : wf
          )
        : [
            {
              id: state.activeWorkflowId || 'wf-main',
              name: 'Main Workflow',
              description: '',
              createdAt: nowIso,
              updatedAt: nowIso,
              graph: next,
            },
          ];

    set({
      graph: next,
      workflows: nextWorkflows,
      spec: specPreview,
      undoStack: pushUndo ? [...state.undoStack.slice(-29), prev] : state.undoStack,
      redoStack: pushUndo ? [] : state.redoStack,
    });

    if (isTauriRuntime()) {
      const folderPath = state.rootPath;
      const activeId = state.activeWorkflowId || nextWorkflows[0].id;
      if (persistGraphTimer !== null) {
        globalThis.clearTimeout(persistGraphTimer);
      }
      persistGraphTimer = Number(
        globalThis.setTimeout(() => {
          tauriApi
            .persistWorkflows(folderPath, nextWorkflows, activeId)
            .then((compiled) => {
              set({ spec: compiled });
            })
            .catch((err) => get().showToast(formatIpcError(err), 'error'));
        }, 260)
      );
    }
  },

  createWorkflow: (name) => {
    const state = get();
    if (!state.rootPath) return;
    const now = new Date().toISOString();
    const idx = state.workflows.length + 1;
    const wf: WorkflowCanvas = {
      id: `wf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: name?.trim() || `Workflow ${idx}`,
      description: '',
      createdAt: now,
      updatedAt: now,
      graph: { schemaVersion: '1.0', nodes: [], edges: [] },
    };
    const nextWorkflows = [...state.workflows, wf];
    const specPreview = previewSpecClient(wf.name, wf.graph, state.spec?.hash);
    set({
      workflows: nextWorkflows,
      activeWorkflowId: wf.id,
      graph: wf.graph,
      spec: specPreview,
      undoStack: [],
      redoStack: [],
      selectedNodeId: null,
      selectedNodeIds: [],
      scopedNodeId: null,
    });
    void tauriApi
      .persistWorkflows(state.rootPath, nextWorkflows, wf.id)
      .then((compiled) => set({ spec: compiled }))
      .catch((err) => get().showToast(formatIpcError(err), 'error'));
  },

  switchWorkflow: (workflowId) => {
    const state = get();
    if (!state.rootPath || workflowId === state.activeWorkflowId) return;
    const target = state.workflows.find((w) => w.id === workflowId);
    if (!target) return;
    const firstNode = target.graph.nodes[0]?.id ?? null;
    const specPreview = previewSpecClient(target.name, target.graph, state.spec?.hash);
    set({
      activeWorkflowId: target.id,
      graph: target.graph,
      spec: specPreview,
      undoStack: [],
      redoStack: [],
      selectedNodeId: firstNode,
      selectedNodeIds: firstNode ? [firstNode] : [],
      scopedNodeId: null,
    });
    void tauriApi
      .persistWorkflows(state.rootPath, state.workflows, target.id)
      .then((compiled) => set({ spec: compiled }))
      .catch((err) => get().showToast(formatIpcError(err), 'error'));
  },

  renameWorkflow: (workflowId, name) => {
    const clean = name.trim();
    const state = get();
    if (!clean || !state.rootPath) return;
    const now = new Date().toISOString();
    const nextWorkflows = state.workflows.map((w) =>
      w.id === workflowId ? { ...w, name: clean, updatedAt: now } : w
    );
    set({ workflows: nextWorkflows });
    void tauriApi
      .persistWorkflows(state.rootPath, nextWorkflows, state.activeWorkflowId)
      .then((compiled) => set({ spec: compiled }))
      .catch((err) => get().showToast(formatIpcError(err), 'error'));
  },

  duplicateWorkflow: (workflowId) => {
    const state = get();
    if (!state.rootPath) return;
    const orig = state.workflows.find((w) => w.id === workflowId);
    if (!orig) return;
    const now = new Date().toISOString();
    const copy: WorkflowCanvas = {
      id: `wf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: `${orig.name} Copy`,
      description: orig.description,
      createdAt: now,
      updatedAt: now,
      graph: cloneGraph(orig.graph),
    };
    const nextWorkflows = [...state.workflows, copy];
    const specPreview = previewSpecClient(copy.name, copy.graph, state.spec?.hash);
    set({
      workflows: nextWorkflows,
      activeWorkflowId: copy.id,
      graph: copy.graph,
      spec: specPreview,
      undoStack: [],
      redoStack: [],
      selectedNodeId: copy.graph.nodes[0]?.id ?? null,
      selectedNodeIds: copy.graph.nodes[0] ? [copy.graph.nodes[0].id] : [],
    });
    void tauriApi
      .persistWorkflows(state.rootPath, nextWorkflows, copy.id)
      .then((compiled) => set({ spec: compiled }))
      .catch((err) => get().showToast(formatIpcError(err), 'error'));
  },

  deleteWorkflow: (workflowId) => {
    const state = get();
    if (!state.rootPath) return;
    if (state.workflows.length <= 1) {
      get().showToast('At least one workflow canvas is required', 'info');
      return;
    }
    const remaining = state.workflows.filter((w) => w.id !== workflowId);
    const nextActive =
      state.activeWorkflowId === workflowId
        ? remaining[0]
        : remaining.find((w) => w.id === state.activeWorkflowId) ?? remaining[0];
    const specPreview = previewSpecClient(nextActive.name, nextActive.graph, state.spec?.hash);
    set({
      workflows: remaining,
      activeWorkflowId: nextActive.id,
      graph: nextActive.graph,
      spec: specPreview,
      undoStack: [],
      redoStack: [],
      selectedNodeId: nextActive.graph.nodes[0]?.id ?? null,
      selectedNodeIds: nextActive.graph.nodes[0] ? [nextActive.graph.nodes[0].id] : [],
      scopedNodeId: null,
    });
    void tauriApi
      .persistWorkflows(state.rootPath, remaining, nextActive.id)
      .then((compiled) => set({ spec: compiled }))
      .catch((err) => get().showToast(formatIpcError(err), 'error'));
  },

  setProjectMemory: (memory) => set({ projectMemory: memory }),

  refreshProjectMemory: async () => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const memory = await tauriApi.getProjectMemory(root);
      set({ projectMemory: memory });
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  saveProjectMemory: async (memory, silent = false) => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const saved = await tauriApi.updateProjectMemory(root, memory);
      set({ projectMemory: saved });
      if (!silent) {
        get().showToast('Saved shared project memory', 'success');
      }
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  addMemoryTask: async (title, linkedFiles = []) => {
    const clean = title.trim();
    const cur = get().projectMemory;
    if (!clean || !cur) return;
    const now = new Date().toISOString();
    const cfg = get().config;
    const owner = cfg?.defaultModel
      ? cfg.defaultProvider
        ? `${cfg.defaultProvider} / ${cfg.defaultModel}`
        : cfg.defaultModel
      : null;
    const cleanFiles = Array.from(
      new Set(linkedFiles.map((f) => f.trim().replace(/\\/g, '/')).filter(Boolean))
    );
    const next: ProjectMemory = {
      ...cur,
      tasks: [
        ...cur.tasks,
        {
          id: `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          title: clean,
          status: 'pending',
          ownerModel: owner,
          linkedFiles: cleanFiles,
          updatedAt: now,
        },
      ],
    };
    await get().saveProjectMemory(next, true);
  },

  toggleMemoryTaskDone: async (taskId) => {
    const cur = get().projectMemory;
    if (!cur) return;
    const now = new Date().toISOString();
    const next: ProjectMemory = {
      ...cur,
      tasks: cur.tasks.map((t) =>
        t.id === taskId
          ? { ...t, status: t.status === 'done' ? 'pending' : 'done', updatedAt: now }
          : t
      ),
    };
    await get().saveProjectMemory(next, true);
  },

  cycleMemoryTaskStatus: async (taskId) => {
    const cur = get().projectMemory;
    if (!cur) return;
    const now = new Date().toISOString();
    const nextStatus = (s: MemoryTaskStatus): MemoryTaskStatus =>
      s === 'pending' ? 'in_progress' : s === 'in_progress' ? 'done' : 'pending';
    const next: ProjectMemory = {
      ...cur,
      tasks: cur.tasks.map((t) =>
        t.id === taskId ? { ...t, status: nextStatus(t.status), updatedAt: now } : t
      ),
    };
    await get().saveProjectMemory(next, true);
  },

  markAllMemoryTasksDone: async () => {
    const cur = get().projectMemory;
    if (!cur || cur.tasks.every((t) => t.status === 'done')) return;
    const now = new Date().toISOString();
    const next: ProjectMemory = {
      ...cur,
      tasks: cur.tasks.map((t) =>
        t.status === 'done' ? t : { ...t, status: 'done', updatedAt: now }
      ),
    };
    await get().saveProjectMemory(next, true);
  },

  clearCompletedMemoryTasks: async () => {
    const cur = get().projectMemory;
    if (!cur || !cur.tasks.some((t) => t.status === 'done')) return;
    const next: ProjectMemory = {
      ...cur,
      tasks: cur.tasks.filter((t) => t.status !== 'done'),
    };
    await get().saveProjectMemory(next, true);
  },

  deleteMemoryTask: async (taskId) => {
    const cur = get().projectMemory;
    if (!cur) return;
    const next: ProjectMemory = {
      ...cur,
      tasks: cur.tasks.filter((t) => t.id !== taskId),
    };
    await get().saveProjectMemory(next, true);
  },

  toggleChatMessageChecklistItem: async (messageId, itemText, itemOrdinal, nextChecked, segmentId) => {
    const toggleMarkdownOrdinal = (src: string, targetOrd: number, checked: boolean): string => {
      const lines = src.split('\n');
      let inFence = false;
      let seen = 0;
      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trimStart();
        if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
          inFence = !inFence;
          continue;
        }
        if (inFence) continue;
        const m = lines[i].match(/^(\s*[-*+]\s+\[)([ xX~-])(\]\s+.*)$/);
        if (m) {
          if (seen === targetOrd) {
            lines[i] = `${m[1]}${checked ? 'x' : ' '}${m[3]}`;
            break;
          }
          seen += 1;
        }
      }
      return lines.join('\n');
    };

    const normalizeKey = (raw: string): string => {
      let s = raw.replace(/[`*_]/g, '').trim();
      while (true) {
        const before = s;
        s = s.replace(/^\[[^\]]{1,16}\][\s:.-]*/, '');
        s = s.replace(/^step\s+\d+[\s:.-]+/i, '');
        s = s.replace(/^\d{1,3}[.):]\s+/, '');
        s = s.replace(/^n\d+[a-z0-9_-]*\s*[:-]\s*/i, '');
        if (s === before) break;
      }
      return s.replace(/\s+/g, ' ').toLowerCase();
    };

    const state = get();
    const nextSessions = state.chatSessions.map((sess) => {
      if (sess.id !== state.activeChatSessionId) return sess;
      const nextMsgs = sess.messages.map((msg) => {
        if (msg.id !== messageId) return msg;
        if (segmentId && msg.segments && msg.segments.length > 0) {
          const nextSegs = msg.segments.map((seg) =>
            seg.kind === 'text' && seg.id === segmentId
              ? { ...seg, text: toggleMarkdownOrdinal(seg.text, itemOrdinal, nextChecked) }
              : seg
          );
          const rebuiltText = nextSegs
            .filter((seg): seg is Extract<TurnSegment, { kind: 'text' }> => seg.kind === 'text')
            .map((seg) => seg.text)
            .join('\n\n');
          return {
            ...msg,
            segments: nextSegs,
            text: rebuiltText || msg.text,
          };
        }
        return {
          ...msg,
          text: toggleMarkdownOrdinal(msg.text, itemOrdinal, nextChecked),
        };
      });
      return { ...sess, messages: nextMsgs, updatedAt: new Date().toISOString() };
    });
    const active = nextSessions.find((s) => s.id === state.activeChatSessionId);
    set({ chatSessions: nextSessions, chat: active?.messages ?? state.chat });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }

    const curMem = get().projectMemory;
    const itemNorm = normalizeKey(itemText);
    if (curMem && itemNorm) {
      const targetStatus: MemoryTaskStatus = nextChecked ? 'done' : 'pending';
      let matched = false;
      const now = new Date().toISOString();
      const updatedTasks = curMem.tasks.map((t) => {
        const tn = normalizeKey(t.title);
        const isMatch =
          tn === itemNorm ||
          (Math.min(tn.length, itemNorm.length) >= 12 &&
            (tn.includes(itemNorm) || itemNorm.includes(tn)));
        if (isMatch && t.status !== targetStatus) {
          matched = true;
          return { ...t, status: targetStatus, updatedAt: now };
        }
        return t;
      });
      if (matched) {
        await get().saveProjectMemory({ ...curMem, tasks: updatedTasks }, true);
      }
    }
  },

  addMemoryDecision: async (summary, rationale = '', linkedFiles = []) => {
    const clean = summary.trim();
    const cur = get().projectMemory;
    if (!clean || !cur) return;
    const cfg = get().config;
    const author = cfg?.defaultModel
      ? cfg.defaultProvider
        ? `${cfg.defaultProvider} / ${cfg.defaultModel}`
        : cfg.defaultModel
      : null;
    const cleanFiles = Array.from(
      new Set(linkedFiles.map((f) => f.trim().replace(/\\/g, '/')).filter(Boolean))
    );
    const next: ProjectMemory = {
      ...cur,
      decisions: [
        ...cur.decisions,
        {
          id: `dec-${Date.now().toString(36)}`,
          summary: clean,
          rationale: rationale.trim(),
          authorModel: author,
          linkedFiles: cleanFiles,
          timestamp: new Date().toISOString(),
        },
      ],
    };
    await get().saveProjectMemory(next);
  },

  toggleMemoryTaggedFile: async (filePath) => {
    const clean = filePath.trim().replace(/\\/g, '/');
    const cur = get().projectMemory;
    if (!clean || !cur) return;
    const existing = cur.taggedFiles ?? [];
    const has = existing.some((p) => p.toLowerCase() === clean.toLowerCase());
    const nextFiles = has
      ? existing.filter((p) => p.toLowerCase() !== clean.toLowerCase())
      : [...existing, clean];
    await get().saveProjectMemory({ ...cur, taggedFiles: nextFiles }, true);
  },

  attachFileToMemoryNode: async (nodeId, filePath) => {
    const clean = filePath.trim().replace(/\\/g, '/');
    if (!clean) return;
    const cur = get().projectMemory;
    if (nodeId === 'hub:project') {
      if (!cur) return;
      const existing = cur.taggedFiles ?? [];
      if (existing.some((p) => p.toLowerCase() === clean.toLowerCase())) return;
      await get().saveProjectMemory({ ...cur, taggedFiles: [...existing, clean] }, true);
      return;
    }
    if (nodeId.startsWith('decision:')) {
      if (!cur) return;
      const decId = nodeId.slice('decision:'.length);
      const nextDecisions = cur.decisions.map((d) => {
        if (d.id !== decId) return d;
        const list = d.linkedFiles ?? [];
        if (list.some((p) => p.toLowerCase() === clean.toLowerCase())) return d;
        return { ...d, linkedFiles: [...list, clean] };
      });
      await get().saveProjectMemory({ ...cur, decisions: nextDecisions }, true);
      return;
    }
    if (nodeId.startsWith('task:')) {
      if (!cur) return;
      const taskId = nodeId.slice('task:'.length);
      const nextTasks = cur.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const list = t.linkedFiles ?? [];
        if (list.some((p) => p.toLowerCase() === clean.toLowerCase())) return t;
        return { ...t, linkedFiles: [...list, clean], updatedAt: new Date().toISOString() };
      });
      await get().saveProjectMemory({ ...cur, tasks: nextTasks }, true);
      return;
    }
    if (nodeId.startsWith('fact:')) {
      const factId = nodeId.slice('fact:'.length);
      const fact = get().pinnedFacts.find((f) => f.id === factId);
      if (!fact) return;
      const list = fact.linkedFiles ?? [];
      if (list.some((p) => p.toLowerCase() === clean.toLowerCase())) return;
      const nextLinked = [...list, clean];
      const root = get().rootPath;
      if (!root || !isTauriRuntime()) {
        set((s) => ({
          pinnedFacts: s.pinnedFacts.map((f) =>
            f.id === factId ? { ...f, linkedFiles: nextLinked } : f
          ),
        }));
        return;
      }
      try {
        await tauriApi.upsertPinnedFact(root, fact.statement, fact.category, nextLinked);
        await get().refreshPinnedFacts();
      } catch (err) {
        get().showToast(formatIpcError(err), 'error');
      }
    }
  },

  detachFileFromMemoryNode: async (nodeId, filePath) => {
    const targetLower = filePath.trim().replace(/\\/g, '/').toLowerCase();
    if (!targetLower) return;
    const cur = get().projectMemory;
    if (nodeId === 'hub:project') {
      if (!cur) return;
      const nextFiles = (cur.taggedFiles ?? []).filter((p) => p.toLowerCase() !== targetLower);
      await get().saveProjectMemory({ ...cur, taggedFiles: nextFiles }, true);
      return;
    }
    if (nodeId.startsWith('decision:')) {
      if (!cur) return;
      const decId = nodeId.slice('decision:'.length);
      const nextDecisions = cur.decisions.map((d) =>
        d.id === decId
          ? { ...d, linkedFiles: (d.linkedFiles ?? []).filter((p) => p.toLowerCase() !== targetLower) }
          : d
      );
      await get().saveProjectMemory({ ...cur, decisions: nextDecisions }, true);
      return;
    }
    if (nodeId.startsWith('task:')) {
      if (!cur) return;
      const taskId = nodeId.slice('task:'.length);
      const nextTasks = cur.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              linkedFiles: (t.linkedFiles ?? []).filter((p) => p.toLowerCase() !== targetLower),
              updatedAt: new Date().toISOString(),
            }
          : t
      );
      await get().saveProjectMemory({ ...cur, tasks: nextTasks }, true);
      return;
    }
    if (nodeId.startsWith('fact:')) {
      const factId = nodeId.slice('fact:'.length);
      const fact = get().pinnedFacts.find((f) => f.id === factId);
      if (!fact) return;
      const nextLinked = (fact.linkedFiles ?? []).filter((p) => p.toLowerCase() !== targetLower);
      const root = get().rootPath;
      if (!root || !isTauriRuntime()) {
        set((s) => ({
          pinnedFacts: s.pinnedFacts.map((f) =>
            f.id === factId ? { ...f, linkedFiles: nextLinked } : f
          ),
        }));
        return;
      }
      try {
        await tauriApi.upsertPinnedFact(root, fact.statement, fact.category, nextLinked);
        await get().refreshPinnedFacts();
      } catch (err) {
        get().showToast(formatIpcError(err), 'error');
      }
    }
  },

  addNode: (input) => {
    const id = `node-${Date.now().toString(36)}`;
    const title = input?.title?.trim() || 'New Node';
    const tag = (input?.tag ?? 'NODE').trim().toUpperCase().slice(0, 12);
    const contract = input?.contract ?? '';
    const inputs = input?.inputs ? input.inputs.map((p) => ({ ...p })) : buildPortList('in', 1);
    const outputs = input?.outputs ? input.outputs.map((p) => ({ ...p })) : buildPortList('out', 1);
    const pos = input?.pos;

    get().updateGraph((prev) => {
      const x = pos ? Math.round(pos.x / 8) * 8 : 80 + (prev.nodes.length % 4) * 304;
      const y = pos ? Math.round(pos.y / 8) * 8 : 88 + Math.floor(prev.nodes.length / 4) * 208;
      return {
        ...prev,
        nodes: [
          ...prev.nodes,
          {
            id,
            type: 'node',
            title,
            tag,
            contract,
            inputs,
            outputs,
            x,
            y,
            file: input?.files?.[0] ?? null,
            files: input?.files ? [...input.files] : [],
            notes: '',
            accentColor: input?.accentColor ?? null,
            verifyCommand: input?.verifyCommand?.trim() || null,
            provider: input?.provider ?? null,
            model: input?.model ?? null,
            agentId: input?.agentId ?? null,
            teamId: input?.teamId ?? null,
            runState: 'idle',
          },
        ],
      };
    });
    set({ selectedNodeId: id, selectedNodeIds: [id] });
  },

  setNodePorts: (nodeId, direction, nextPorts) => {
    const validIds = new Set(nextPorts.map((p) => p.id));
    get().updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              [direction]: nextPorts.map((p) => ({ ...p })),
            }
          : n
      ),
      edges: prev.edges.filter((edge) => {
        if (direction === 'inputs' && edge.target === nodeId) {
          return validIds.has(edge.targetPort);
        }
        if (direction === 'outputs' && edge.source === nodeId) {
          return validIds.has(edge.sourcePort);
        }
        return true;
      }),
    }));
  },

  duplicateNode: (nodeId) => {
    const graph = get().graph;
    const orig = graph?.nodes.find((n) => n.id === nodeId);
    if (!orig) return;
    const newId = `node-${Date.now().toString(36)}`;
    get().updateGraph((prev) => ({
      ...prev,
      nodes: [
        ...prev.nodes,
        {
          ...orig,
          id: newId,
          type: 'node',
          title: `${orig.title} Copy`,
          x: orig.x + 32,
          y: orig.y + 32,
          inputs: getNodeInputs(orig).map((p) => ({ ...p })),
          outputs: getNodeOutputs(orig).map((p) => ({ ...p })),
          files: [...(orig.files ?? [])],
          runState: 'idle',
        },
      ],
    }));
    set({ selectedNodeId: newId, selectedNodeIds: [newId] });
  },

  duplicateSelectedNodes: () => {
    const { graph, selectedNodeIds } = get();
    if (!graph || selectedNodeIds.length === 0) return;
    const targets = graph.nodes.filter((n) => selectedNodeIds.includes(n.id));
    if (targets.length === 0) return;

    const idMap = new Map<string, string>();
    const stamp = Date.now().toString(36);
    const clonedNodes = targets.map((orig, i) => {
      const newId = `node-${stamp}-${i}`;
      idMap.set(orig.id, newId);
      return {
        ...orig,
        id: newId,
        type: 'node' as const,
        title: `${orig.title} Copy`,
        x: orig.x + 40,
        y: orig.y + 40,
        inputs: getNodeInputs(orig).map((p) => ({ ...p })),
        outputs: getNodeOutputs(orig).map((p) => ({ ...p })),
        files: [...(orig.files ?? [])],
        runState: 'idle' as NodeRunState,
      };
    });

    const clonedEdges = graph.edges
      .filter((e) => idMap.has(e.source) && idMap.has(e.target))
      .map((e, i) => ({
        ...e,
        id: `edge-${stamp}-${i}`,
        source: idMap.get(e.source)!,
        target: idMap.get(e.target)!,
      }));

    get().updateGraph((prev) => ({
      ...prev,
      nodes: [...prev.nodes, ...clonedNodes],
      edges: [...prev.edges, ...clonedEdges],
    }));
    const newIds = clonedNodes.map((n) => n.id);
    set({ selectedNodeIds: newIds, selectedNodeId: newIds[0] ?? null });
    get().showToast(`Duplicated ${clonedNodes.length} nodes`);
  },

  deleteNode: (nodeId) => {
    get().updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => n.id !== nodeId),
      edges: prev.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
    }));
    const remainingIds = get().selectedNodeIds.filter((id) => id !== nodeId);
    set({
      selectedNodeIds: remainingIds,
      selectedNodeId: remainingIds[0] ?? null,
      scopedNodeId: get().scopedNodeId === nodeId ? null : get().scopedNodeId,
    });
  },

  deleteSelectedNodes: () => {
    const ids = get().selectedNodeIds;
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    get().updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => !idSet.has(n.id)),
      edges: prev.edges.filter((e) => !idSet.has(e.source) && !idSet.has(e.target)),
    }));
    set({
      selectedNodeIds: [],
      selectedNodeId: null,
      scopedNodeId: get().scopedNodeId && idSet.has(get().scopedNodeId!) ? null : get().scopedNodeId,
    });
    get().showToast(`Deleted ${ids.length} ${ids.length === 1 ? 'node' : 'nodes'}`);
  },

  clearCanvas: () => {
    if (!get().graph || get().graph!.nodes.length === 0) return;
    get().updateGraph((prev) => ({
      ...prev,
      nodes: [],
      edges: [],
    }));
    set({ selectedNodeId: null, selectedNodeIds: [], scopedNodeId: null });
    get().showToast('Cleared canvas (Ctrl+Z to undo)');
  },

  loadStarterFlow: () => {
    const starter = createStarterTemplateGraph();
    get().updateGraph(() => starter);
    set({
      selectedNodeId: starter.nodes[0]?.id ?? null,
      selectedNodeIds: starter.nodes[0] ? [starter.nodes[0].id] : [],
    });
    get().showToast('Loaded starter flow');
  },

  resetWorkspaceClean: async () => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const [graph, spec] = await tauriApi.resetWorkspaceClean(root);
      const freshSession = createEmptyChatSession(1);
      const nowIso = new Date().toISOString();
      const freshWorkflows: WorkflowCanvas[] = [
        {
          id: 'wf-main',
          name: 'Main Workflow',
          description: '',
          createdAt: nowIso,
          updatedAt: nowIso,
          graph,
        },
      ];
      set({
        graph,
        workflows: freshWorkflows,
        activeWorkflowId: 'wf-main',
        spec,
        chat: [],
        chatSessions: [freshSession],
        activeChatSessionId: freshSession.id,
        runningChatSessionId: null,
        pendingAttachments: [],
        selectedNodeId: null,
        selectedNodeIds: [],
        scopedNodeId: null,
        undoStack: [],
        redoStack: [],
        contextPct: 0,
        modelUsage: emptyUsage(),
      });
      void tauriApi.persistWorkflows(root, freshWorkflows, 'wf-main');
      await get().refreshFiles();
      get().showToast('Reset canvas and chat to a clean workspace', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  undo: () => {
    const state = get();
    if (!state.graph || state.undoStack.length === 0 || !state.rootPath) return;
    const previous = state.undoStack[state.undoStack.length - 1];
    const current = cloneGraph(state.graph);
    const nowIso = new Date().toISOString();
    const nextWorkflows = state.workflows.map((wf) =>
      wf.id === state.activeWorkflowId ? { ...wf, graph: previous, updatedAt: nowIso } : wf
    );
    set({
      graph: previous,
      workflows: nextWorkflows,
      undoStack: state.undoStack.slice(0, -1),
      redoStack: [...state.redoStack, current],
    });
    void tauriApi
      .persistWorkflows(state.rootPath, nextWorkflows, state.activeWorkflowId)
      .then((spec) => set({ spec }))
      .catch((err) => get().showToast(formatIpcError(err), 'error'));
  },

  redo: () => {
    const state = get();
    if (!state.graph || state.redoStack.length === 0 || !state.rootPath) return;
    const next = state.redoStack[state.redoStack.length - 1];
    const current = cloneGraph(state.graph);
    const nowIso = new Date().toISOString();
    const nextWorkflows = state.workflows.map((wf) =>
      wf.id === state.activeWorkflowId ? { ...wf, graph: next, updatedAt: nowIso } : wf
    );
    set({
      graph: next,
      workflows: nextWorkflows,
      redoStack: state.redoStack.slice(0, -1),
      undoStack: [...state.undoStack, current],
    });
    void tauriApi
      .persistWorkflows(state.rootPath, nextWorkflows, state.activeWorkflowId)
      .then((spec) => set({ spec }))
      .catch((err) => get().showToast(formatIpcError(err), 'error'));
  },

  tidyGraph: () => {
    get().updateGraph((prev) => computeTidyLayout(prev));
    get().showToast('Aligned flow layout');
  },

  toggleMinimap: () => set((s) => ({ showMinimap: !s.showMinimap })),

  updateProjectConfig: async (patch) => {
    const state = get();
    if (!state.rootPath || !state.config) return;
    const next: ProjectConfig = { ...state.config, ...patch };
    set({ config: next });
    try {
      await tauriApi.persistProjectConfig(state.rootPath, next);
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  updateGlobalConfig: async (patch) => {
    const state = get();
    if (!state.globalConfig) return;
    const next: GlobalConfig = { ...state.globalConfig, ...patch };
    set({ globalConfig: next });
    if (!isTauriRuntime()) return;
    try {
      await tauriApi.updateGlobalConfig(next);
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  updateAppearance: async (patch) => {
    const next = normalizeAppearance({ ...get().appearance, ...patch });
    applyAppearanceToDom(next);
    set({ appearance: next });
    if (get().globalConfig) {
      await get().updateGlobalConfig({ appearance: next });
    }
  },

  resetAppearance: async () => {
    await get().updateAppearance(DEFAULT_APPEARANCE);
    get().showToast('Reset appearance to defaults');
  },

  zoomInApp: async () => {
    const current = get().appearance.zoomPct;
    const nextZoom = Math.min(ZOOM_MAX, current + ZOOM_STEP);
    if (nextZoom === current) return;
    await get().updateAppearance({ zoomPct: nextZoom });
  },

  zoomOutApp: async () => {
    const current = get().appearance.zoomPct;
    const nextZoom = Math.max(ZOOM_MIN, current - ZOOM_STEP);
    if (nextZoom === current) return;
    await get().updateAppearance({ zoomPct: nextZoom });
  },

  resetAppZoom: async () => {
    if (get().appearance.zoomPct === 100) return;
    await get().updateAppearance({ zoomPct: 100 });
  },

  setActiveModel: async (providerId, model) => {
    await get().updateProjectConfig({
      defaultProvider: providerId,
      defaultModel: model,
    });
    void get().refreshQuotaUsage();
    get().showToast(`Active model: ${providerId} / ${model}`);
  },

  setEffort: async (effort) => {
    await get().updateProjectConfig({ effort });
    get().showToast(`Reasoning effort: ${effort}`);
  },

  setApprovalMode: async (approvalMode) => {
    await get().updateProjectConfig({ approvalMode });
    get().showToast(`Approval mode: ${approvalMode}`);
  },

  toggleExecutionMode: async () => {
    const current = get().config?.executionMode ?? 'dag';
    const next: ExecutionMode = current === 'dag' ? 'single-shot' : 'dag';
    await get().updateProjectConfig({ executionMode: next });
    get().showToast(
      `Execution engine: ${next === 'dag' ? 'Stage-by-Stage DAG' : 'Single-Shot Spec'}`
    );
  },

  setFileFilter: async (filter) => {
    set({ fileFilter: filter });
    await get().refreshFiles();
  },

  refreshFiles: async () => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const files = await tauriApi.scanFiles(root, get().fileFilter);
      set({ files });
      void get().refreshGitStatus();
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  refreshGitStatus: async () => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const status = await tauriApi.gitWorkspaceStatus(root);
      const activeDiff = get().selectedGitDiff;
      const stillChanged =
        activeDiff && status.changes.some((c) => c.path === activeDiff.path);
      set({
        gitStatus: status,
        gitBranch: status.branch ?? null,
        selectedGitDiff: stillChanged ? activeDiff : null,
      });
    } catch {
      /* ignore non-fatal git status probe failure */
    }
  },

  inspectGitDiff: async (relPath) => {
    const root = get().rootPath;
    if (!root) return;
    if (typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window)) {
      set({
        selectedGitDiff: {
          path: relPath,
          diff: [
            `--- a/${relPath}`,
            `+++ b/${relPath}`,
            '@@ -14,4 +14,8 @@ export function verifySessionRotation(token: string) {',
            '-  return decodeJwt(token);',
            '+  const parsed = decodeJwt(token);',
            '+  if (!parsed.rotationNonce) {',
            '+    throw new Error("Missing rotation nonce");',
            '+  }',
            '+  return parsed;',
          ].join('\n'),
        },
      });
      return;
    }
    try {
      const diff = await tauriApi.gitFileDiff(root, relPath);
      set({ selectedGitDiff: { path: relPath, diff } });
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  discardGitFile: async (relPath) => {
    const root = get().rootPath;
    if (!root) return false;
    if (!get().requireTrust(() => void get().discardGitFile(relPath))) return false;
    try {
      await tauriApi.gitDiscardFile(root, relPath);
      if (get().selectedGitDiff?.path === relPath) {
        set({ selectedGitDiff: null });
      }
      await get().refreshFiles();
      if (get().selectedFilePath === relPath) {
        try {
          const refreshed = await tauriApi.readFilePreview(root, relPath);
          set({ filePreview: refreshed });
        } catch {
          set({ selectedFilePath: null, filePreview: null });
        }
      }
      get().showToast(`Reverted ${relPath}`, 'success');
      return true;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return false;
    }
  },

  selectFile: async (relPath, openEditorPanel = true) => {
    await get().openMediaOrFile(relPath, openEditorPanel);
  },

  openMediaOrFile: async (filePath, openEditorPanel = true) => {
    const root = get().rootPath;
    const clean = filePath.trim();
    if (!clean) return;
    if (openEditorPanel) {
      useLayoutStore.getState().openPanel('editor');
    }
    if (!isTauriRuntime()) {
      const existing = get().mediaPreviews[clean];
      if (existing) {
        const previewObj: FilePreview | null =
          !isBinaryMediaKind(existing.kind) && existing.textContent !== null && existing.textContent !== undefined
            ? {
                path: clean,
                content: existing.textContent,
                truncated: existing.truncated,
                byteSize: existing.byteSize,
              }
            : null;
        set((s) => ({
          selectedFilePath: clean,
          loadingMediaPath: null,
          filePreview: previewObj,
          openFilePaths: s.openFilePaths.includes(clean)
            ? s.openFilePaths
            : [...s.openFilePaths, clean],
          editorDrafts:
            previewObj && s.editorDrafts[clean] === undefined
              ? { ...s.editorDrafts, [clean]: previewObj.content }
              : s.editorDrafts,
        }));
        return;
      }
    }
    set((s) => ({
      selectedFilePath: clean,
      loadingMediaPath: clean,
      openFilePaths: s.openFilePaths.includes(clean)
        ? s.openFilePaths
        : [...s.openFilePaths, clean],
    }));
    try {
      const media = await tauriApi.readMediaFile(root, clean);
      const isBinary = isBinaryMediaKind(media.kind);
      const previewObj: FilePreview | null =
        !isBinary && media.textContent !== null && media.textContent !== undefined
          ? {
              path: clean,
              content: media.textContent,
              truncated: media.truncated,
              byteSize: media.byteSize,
            }
          : null;

      set((s) => ({
        loadingMediaPath: s.loadingMediaPath === clean ? null : s.loadingMediaPath,
        mediaPreviews: { ...s.mediaPreviews, [clean]: media },
        filePreview: s.selectedFilePath === clean ? previewObj : s.filePreview,
        editorDrafts:
          previewObj && !media.isExternal && s.editorDrafts[clean] === undefined
            ? { ...s.editorDrafts, [clean]: previewObj.content }
            : s.editorDrafts,
      }));
    } catch (err) {
      const guessed = classifyFileKind(clean);
      if (root && !isBinaryMediaKind(guessed)) {
        try {
          const filePreview = await tauriApi.readFilePreview(root, clean);
          set((s) => ({
            loadingMediaPath: s.loadingMediaPath === clean ? null : s.loadingMediaPath,
            filePreview,
            editorDrafts:
              s.editorDrafts[clean] !== undefined
                ? s.editorDrafts
                : { ...s.editorDrafts, [clean]: filePreview.content },
          }));
          return;
        } catch {
          /* fall through to toast */
        }
      }
      set((s) => ({
        loadingMediaPath: s.loadingMediaPath === clean ? null : s.loadingMediaPath,
      }));
      get().showToast(formatIpcError(err), 'error');
    }
  },

  setEditorDraft: (relPath, content) =>
    set((s) => ({
      editorDrafts: { ...s.editorDrafts, [relPath]: content },
    })),

  revertEditorDraft: (relPath) =>
    set((s) => {
      if (s.filePreview?.path !== relPath) return {};
      return {
        editorDrafts: { ...s.editorDrafts, [relPath]: s.filePreview.content },
      };
    }),

  closeOpenFile: (relPath) => {
    const state = get();
    const remaining = state.openFilePaths.filter((p) => p !== relPath);
    const nextDrafts = { ...state.editorDrafts };
    delete nextDrafts[relPath];
    if (state.selectedFilePath !== relPath) {
      set({ openFilePaths: remaining, editorDrafts: nextDrafts });
      return;
    }
    const nextSelected = remaining[remaining.length - 1] ?? null;
    set({
      openFilePaths: remaining,
      editorDrafts: nextDrafts,
      selectedFilePath: nextSelected,
      filePreview: nextSelected ? state.filePreview : null,
    });
    if (nextSelected) {
      void get().selectFile(nextSelected, false);
    }
  },

  saveWorkspaceFile: async (relPath, content) => {
    const root = get().rootPath;
    if (!root) return false;
    if (!get().requireTrust(() => void get().saveWorkspaceFile(relPath, content))) return false;
    try {
      const updated = await tauriApi.writeWorkspaceFile(root, relPath, content);
      set((s) => ({
        filePreview: s.selectedFilePath === relPath ? updated : s.filePreview,
        editorDrafts: { ...s.editorDrafts, [relPath]: updated.content },
      }));
      void get().refreshGitStatus();
      get().showToast(`Saved ${relPath}`, 'success');
      return true;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return false;
    }
  },

  createWorkspaceFile: async (relPath) => {
    const root = get().rootPath;
    if (!root) return false;
    if (!get().requireTrust(() => void get().createWorkspaceFile(relPath))) return false;
    try {
      const created = await tauriApi.createWorkspaceFile(root, relPath);
      await get().refreshFiles();
      useLayoutStore.getState().openPanel('editor');
      set((s) => ({
        selectedFilePath: created.path,
        filePreview: created,
        openFilePaths: s.openFilePaths.includes(created.path)
          ? s.openFilePaths
          : [...s.openFilePaths, created.path],
        editorDrafts: { ...s.editorDrafts, [created.path]: created.content },
      }));
      get().showToast(`Created ${created.path}`, 'success');
      return true;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return false;
    }
  },

  createWorkspaceDir: async (relPath) => {
    const root = get().rootPath;
    if (!root) return false;
    if (!get().requireTrust(() => void get().createWorkspaceDir(relPath))) return false;
    try {
      const created = await tauriApi.createWorkspaceDir(root, relPath);
      await get().refreshFiles();
      get().showToast(`Created folder ${created}`, 'success');
      return true;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return false;
    }
  },

  renameWorkspaceFile: async (oldRelPath, newRelPath) => {
    const root = get().rootPath;
    if (!root) return false;
    if (!get().requireTrust(() => void get().renameWorkspaceFile(oldRelPath, newRelPath))) {
      return false;
    }
    try {
      const renamed = await tauriApi.renameWorkspaceFile(root, oldRelPath, newRelPath);
      await get().refreshFiles();
      let sessionsChanged = false;
      set((s) => {
        const nextOpen = s.openFilePaths.map((p) => (p === oldRelPath ? renamed.path : p));
        const nextDrafts = { ...s.editorDrafts };
        if (nextDrafts[oldRelPath] !== undefined) {
          nextDrafts[renamed.path] = renamed.content;
          delete nextDrafts[oldRelPath];
        }
        const nextSessions = s.chatSessions.map((sess) => {
          if (!sess.taggedFiles.includes(oldRelPath)) return sess;
          sessionsChanged = true;
          const mapped = sess.taggedFiles.map((fp) => (fp === oldRelPath ? renamed.path : fp));
          return { ...sess, taggedFiles: Array.from(new Set(mapped)) };
        });
        return {
          openFilePaths: nextOpen,
          editorDrafts: nextDrafts,
          chatSessions: nextSessions,
          ...(s.selectedFilePath === oldRelPath
            ? { selectedFilePath: renamed.path, filePreview: renamed }
            : {}),
        };
      });
      if (sessionsChanged) {
        void tauriApi.persistChatSessions(root, get().chatSessions);
      }
      const g = get().graph;
      if (g && g.nodes.some((n) => normalizeNodeFiles(n).includes(oldRelPath))) {
        get().updateGraph(
          (prev) => ({
            ...prev,
            nodes: prev.nodes.map((n) => {
              const cur = normalizeNodeFiles(n);
              if (!cur.includes(oldRelPath)) return n;
              const next = Array.from(
                new Set(cur.map((fp) => (fp === oldRelPath ? renamed.path : fp)))
              );
              return { ...n, files: next, file: next[0] ?? null };
            }),
          }),
          false
        );
      }
      get().showToast(`Renamed to ${renamed.path}`, 'success');
      return true;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return false;
    }
  },

  renameWorkspaceDir: async (oldRelPath, newRelPath) => {
    const root = get().rootPath;
    if (!root) return false;
    if (!get().requireTrust(() => void get().renameWorkspaceDir(oldRelPath, newRelPath))) {
      return false;
    }
    try {
      const renamedDir = await tauriApi.renameWorkspaceDir(root, oldRelPath, newRelPath);
      await get().refreshFiles();
      const remap = (p: string) =>
        p === oldRelPath
          ? renamedDir
          : p.startsWith(`${oldRelPath}/`)
            ? `${renamedDir}${p.slice(oldRelPath.length)}`
            : p;
      let sessionsChanged = false;
      set((s) => {
        const nextOpen = s.openFilePaths.map(remap);
        const nextDrafts: Record<string, string> = {};
        for (const [k, v] of Object.entries(s.editorDrafts)) {
          nextDrafts[remap(k)] = v;
        }
        const nextSelected = s.selectedFilePath ? remap(s.selectedFilePath) : null;
        const nextPreview =
          s.filePreview && nextSelected && remap(s.filePreview.path) !== s.filePreview.path
            ? { ...s.filePreview, path: remap(s.filePreview.path) }
            : s.filePreview;
        const nextSessions = s.chatSessions.map((sess) => {
          const mapped = sess.taggedFiles.map(remap);
          const changed = mapped.some((v, idx) => v !== sess.taggedFiles[idx]);
          if (!changed) return sess;
          sessionsChanged = true;
          return { ...sess, taggedFiles: Array.from(new Set(mapped)) };
        });
        return {
          openFilePaths: nextOpen,
          editorDrafts: nextDrafts,
          selectedFilePath: nextSelected,
          filePreview: nextPreview,
          chatSessions: nextSessions,
        };
      });
      if (sessionsChanged) {
        void tauriApi.persistChatSessions(root, get().chatSessions);
      }
      const g = get().graph;
      if (
        g &&
        g.nodes.some((n) => normalizeNodeFiles(n).some((fp) => remap(fp) !== fp))
      ) {
        get().updateGraph(
          (prev) => ({
            ...prev,
            nodes: prev.nodes.map((n) => {
              const cur = normalizeNodeFiles(n);
              if (!cur.some((fp) => remap(fp) !== fp)) return n;
              const next = Array.from(new Set(cur.map(remap)));
              return { ...n, files: next, file: next[0] ?? null };
            }),
          }),
          false
        );
      }
      get().showToast(`Renamed folder to ${renamedDir}`, 'success');
      return true;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return false;
    }
  },

  duplicateWorkspaceFile: async (relPath) => {
    const root = get().rootPath;
    if (!root) return false;
    if (!get().requireTrust(() => void get().duplicateWorkspaceFile(relPath))) return false;
    try {
      const created = await tauriApi.duplicateWorkspaceFile(root, relPath);
      await get().refreshFiles();
      useLayoutStore.getState().openPanel('editor');
      set((s) => ({
        selectedFilePath: created.path,
        filePreview: created,
        openFilePaths: s.openFilePaths.includes(created.path)
          ? s.openFilePaths
          : [...s.openFilePaths, created.path],
        editorDrafts: { ...s.editorDrafts, [created.path]: created.content },
      }));
      get().showToast(`Duplicated to ${created.path}`, 'success');
      return true;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return false;
    }
  },

  deleteWorkspaceFile: async (relPath) => {
    const root = get().rootPath;
    if (!root) return false;
    if (!get().requireTrust(() => void get().deleteWorkspaceFile(relPath))) return false;
    try {
      await tauriApi.deleteWorkspaceFile(root, relPath);
      await get().refreshFiles();
      const state = get();
      const remaining = state.openFilePaths.filter((p) => p !== relPath);
      const nextDrafts = { ...state.editorDrafts };
      delete nextDrafts[relPath];
      const nextSel =
        state.selectedFilePath === relPath
          ? remaining[remaining.length - 1] ?? null
          : state.selectedFilePath;
      let sessionsChanged = false;
      const nextSessions = state.chatSessions.map((sess) => {
        if (!sess.taggedFiles.includes(relPath)) return sess;
        sessionsChanged = true;
        return {
          ...sess,
          taggedFiles: sess.taggedFiles.filter((fp) => fp !== relPath),
        };
      });
      set({
        openFilePaths: remaining,
        editorDrafts: nextDrafts,
        selectedFilePath: nextSel,
        filePreview: state.selectedFilePath === relPath ? null : state.filePreview,
        chatSessions: nextSessions,
      });
      if (sessionsChanged) {
        void tauriApi.persistChatSessions(root, nextSessions);
      }
      if (state.graph && state.graph.nodes.some((n) => normalizeNodeFiles(n).includes(relPath))) {
        get().updateGraph(
          (prev) => ({
            ...prev,
            nodes: prev.nodes.map((n) => {
              const cur = normalizeNodeFiles(n);
              if (!cur.includes(relPath)) return n;
              const next = cur.filter((fp) => fp !== relPath);
              return { ...n, files: next, file: next[0] ?? null };
            }),
          }),
          false
        );
      }
      if (state.selectedFilePath === relPath && nextSel) {
        void get().selectFile(nextSel, false);
      }
      get().showToast(`Deleted ${relPath}`);
      return true;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return false;
    }
  },

  deleteWorkspaceDir: async (relPath) => {
    const root = get().rootPath;
    if (!root) return false;
    if (!get().requireTrust(() => void get().deleteWorkspaceDir(relPath))) return false;
    try {
      await tauriApi.deleteWorkspaceDir(root, relPath);
      await get().refreshFiles();
      const state = get();
      const matchesDir = (p: string) => p === relPath || p.startsWith(`${relPath}/`);
      const remaining = state.openFilePaths.filter((p) => !matchesDir(p));
      const nextDrafts: Record<string, string> = {};
      for (const [k, v] of Object.entries(state.editorDrafts)) {
        if (!matchesDir(k)) nextDrafts[k] = v;
      }
      const activeDeleted = Boolean(state.selectedFilePath && matchesDir(state.selectedFilePath));
      const nextSel = activeDeleted ? remaining[remaining.length - 1] ?? null : state.selectedFilePath;
      let sessionsChanged = false;
      const nextSessions = state.chatSessions.map((sess) => {
        if (!sess.taggedFiles.some(matchesDir)) return sess;
        sessionsChanged = true;
        return {
          ...sess,
          taggedFiles: sess.taggedFiles.filter((fp) => !matchesDir(fp)),
        };
      });
      set({
        openFilePaths: remaining,
        editorDrafts: nextDrafts,
        selectedFilePath: nextSel,
        filePreview: activeDeleted ? null : state.filePreview,
        chatSessions: nextSessions,
      });
      if (sessionsChanged) {
        void tauriApi.persistChatSessions(root, nextSessions);
      }
      if (state.graph && state.graph.nodes.some((n) => normalizeNodeFiles(n).some(matchesDir))) {
        get().updateGraph(
          (prev) => ({
            ...prev,
            nodes: prev.nodes.map((n) => {
              const cur = normalizeNodeFiles(n);
              if (!cur.some(matchesDir)) return n;
              const next = cur.filter((fp) => !matchesDir(fp));
              return { ...n, files: next, file: next[0] ?? null };
            }),
          }),
          false
        );
      }
      if (activeDeleted && nextSel) {
        void get().selectFile(nextSel, false);
      }
      get().showToast(`Deleted folder ${relPath}`);
      return true;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return false;
    }
  },

  runWorkspaceSearch: async (query) => {
    const root = get().rootPath;
    workspaceSearchSeq += 1;
    const seq = workspaceSearchSeq;
    if (workspaceSearchTimer !== null) {
      window.clearTimeout(workspaceSearchTimer);
      workspaceSearchTimer = null;
    }
    set({ searchQuery: query });
    if (!root || !query.trim()) {
      set({ searchResults: [], searchingFiles: false });
      return;
    }
    set({ searchingFiles: true });
    await new Promise<void>((resolve) => {
      workspaceSearchTimer = window.setTimeout(async () => {
        workspaceSearchTimer = null;
        try {
          const results = await tauriApi.searchWorkspaceFiles(root, query);
          if (seq === workspaceSearchSeq && get().searchQuery === query) {
            set({ searchResults: results, searchingFiles: false });
          }
        } catch (err) {
          if (seq === workspaceSearchSeq) {
            set({ searchingFiles: false });
            get().showToast(formatIpcError(err), 'error');
          }
        }
        resolve();
      }, 160);
    });
  },

  gitStageFile: async (relPath) => {
    const root = get().rootPath;
    if (!root) return;
    if (!get().requireTrust(() => void get().gitStageFile(relPath))) return;
    try {
      await tauriApi.gitStageFile(root, relPath);
      await get().refreshGitStatus();
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  gitUnstageFile: async (relPath) => {
    const root = get().rootPath;
    if (!root) return;
    if (!get().requireTrust(() => void get().gitUnstageFile(relPath))) return;
    try {
      await tauriApi.gitUnstageFile(root, relPath);
      await get().refreshGitStatus();
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  gitStageAll: async () => {
    const root = get().rootPath;
    if (!root) return;
    if (!get().requireTrust(() => void get().gitStageAll())) return;
    try {
      await tauriApi.gitStageAll(root);
      await get().refreshGitStatus();
      get().showToast('Staged all changes', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  gitCommit: async (message) => {
    const root = get().rootPath;
    if (!root) return false;
    if (!get().requireTrust(() => void get().gitCommit(message))) return false;
    try {
      const summary = await tauriApi.gitCommit(root, message);
      await get().refreshGitStatus();
      set({ selectedGitDiff: null });
      get().showToast(summary || 'Committed changes', 'success');
      return true;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return false;
    }
  },

  refreshTasks: async () => {
    try {
      const tasks = await tauriApi.listBackgroundTasks();
      const nextLogs: Record<string, string[]> = { ...get().taskLogs };
      for (const t of tasks) {
        if (!nextLogs[t.id] || nextLogs[t.id].length === 0) {
          nextLogs[t.id] = t.logTail;
        }
      }
      set({ tasks, taskLogs: nextLogs });
    } catch {
      /* ignore before backend ready */
    }
  },

  startBackgroundTask: async (label, command) => {
    const root = get().rootPath;
    if (!root) return;
    if (!get().requireTrust(() => void get().startBackgroundTask(label, command))) return;
    try {
      const info = await tauriApi.startBackgroundTask(root, label, command);
      set((s) => ({
        tasks: [info, ...s.tasks.filter((t) => t.id !== info.id)],
        taskLogs: { ...s.taskLogs, [info.id]: info.logTail },
      }));
      get().showToast(`Started task: ${info.label}`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  stopBackgroundTask: async (id) => {
    try {
      await tauriApi.stopBackgroundTask(id);
      await get().refreshTasks();
      get().showToast('Stopped background task');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  removeBackgroundTask: async (id) => {
    try {
      await tauriApi.removeBackgroundTask(id);
      set((s) => {
        const nextLogs = { ...s.taskLogs };
        delete nextLogs[id];
        return {
          tasks: s.tasks.filter((t) => t.id !== id),
          taskLogs: nextLogs,
        };
      });
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  handleTaskOutput: (id, line) => {
    set((s) => {
      const prev = s.taskLogs[id] ?? [];
      const next = prev.length >= 400 ? [...prev.slice(prev.length - 399), line] : [...prev, line];
      return { taskLogs: { ...s.taskLogs, [id]: next } };
    });
  },

  handleTaskStatus: (task) => {
    set((s) => {
      const exists = s.tasks.some((t) => t.id === task.id);
      const tasks = exists
        ? s.tasks.map((t) => (t.id === task.id ? task : t))
        : [task, ...s.tasks];
      return { tasks };
    });
  },

  refreshSkills: async () => {
    try {
      const skills = await tauriApi.listSkills(get().rootPath);
      set({ skills });
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  createSkill: async (scope, name, description, body) => {
    try {
      await tauriApi.createSkill(get().rootPath, scope, name, description, body);
      await get().refreshSkills();
      get().showToast(`Created skill: ${name}`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  installSkillFromGit: async (scope, repoUrl) => {
    try {
      const installed = await tauriApi.installSkillFromGit(get().rootPath, scope, repoUrl);
      await get().refreshSkills();
      get().showToast(`Installed ${installed.length} skill(s)`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  installSkillFromFolder: async (scope) => {
    const folder = await pickSkillFolderDialog();
    if (!folder) return;
    try {
      const skill = await tauriApi.installSkillFromPath(get().rootPath, scope, folder);
      await get().refreshSkills();
      get().showToast(`Installed skill: ${skill.name}`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  installSkillFromFile: async (scope) => {
    const file = await pickSkillFileDialog();
    if (!file) return;
    try {
      const skill = await tauriApi.installSkillFromPath(get().rootPath, scope, file);
      await get().refreshSkills();
      get().showToast(`Installed skill: ${skill.name}`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  toggleSkill: async (skill) => {
    const cfg = get().config;
    if (!cfg) {
      get().showToast('Open a workspace folder to toggle per-workspace skill pinning', 'info');
      return;
    }
    const disabled = new Set(cfg.disabledSkills ?? []);
    const pinned = new Set(cfg.pinnedSkills ?? []);
    if (skill.removable) {
      if (skill.enabled) disabled.add(skill.id);
      else disabled.delete(skill.id);
    } else {
      if (skill.enabled) pinned.delete(skill.id);
      else pinned.add(skill.id);
    }
    await get().updateProjectConfig({
      disabledSkills: Array.from(disabled),
      pinnedSkills: Array.from(pinned),
    });
    await get().refreshSkills();
  },

  deleteSkill: async (skillId) => {
    try {
      await tauriApi.deleteSkill(get().rootPath, skillId);
      await get().refreshSkills();
      get().showToast('Removed skill');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  createBrowserTab: (rawUrl = 'https://www.google.com', activate = true) => {
    const nextTab = createInitialBrowserTab(rawUrl);
    set((s) => ({
      browserTabs: [...s.browserTabs, nextTab],
      ...(activate
        ? {
            activeBrowserTabId: nextTab.id,
            browserUrl: nextTab.url,
            browserLoading: false,
            browserFetchResult: null,
            browserNonce: nextTab.nonce,
          }
        : {}),
    }));
  },

  selectBrowserTab: (tabId) => {
    const target = get().browserTabs.find((t) => t.id === tabId);
    if (!target) return;
    set({
      activeBrowserTabId: target.id,
      browserUrl: target.url,
      browserLoading: target.loading,
      browserFetchResult: target.fetchResult,
      browserNonce: target.nonce,
    });
  },

  closeBrowserTab: (tabId) => {
    if (isTauriRuntime()) {
      void tauriApi.browserWebviewClose(tabId).catch(() => {});
    }
    set((s) => {
      const remaining = s.browserTabs.filter((t) => t.id !== tabId);
      if (remaining.length === 0) {
        const fresh = createInitialBrowserTab('https://www.google.com');
        return {
          browserTabs: [fresh],
          activeBrowserTabId: fresh.id,
          browserUrl: fresh.url,
          browserLoading: false,
          browserFetchResult: null,
          browserNonce: fresh.nonce,
        };
      }
      const nextActive =
        s.activeBrowserTabId === tabId
          ? remaining[remaining.length - 1]
          : remaining.find((t) => t.id === s.activeBrowserTabId) ?? remaining[0];
      return {
        browserTabs: remaining,
        activeBrowserTabId: nextActive.id,
        browserUrl: nextActive.url,
        browserLoading: nextActive.loading,
        browserFetchResult: nextActive.fetchResult,
        browserNonce: nextActive.nonce,
      };
    });
  },

  setBrowserTabMode: (tabId, mode) => {
    const tab = get().browserTabs.find((t) => t.id === tabId);
    if (!tab) return;
    set((s) => ({
      browserTabs: s.browserTabs.map((t) => (t.id === tabId ? { ...t, mode } : t)),
    }));
    if (mode === 'inspector') {
      void get().inspectBrowserUrl(tab.url, tabId);
    }
  },

  setBrowserTabZoom: (tabId, zoomPct) => {
    const clamped = Math.max(25, Math.min(300, Math.round(zoomPct)));
    set((s) => ({
      browserTabs: s.browserTabs.map((t) =>
        t.id === tabId ? { ...t, zoomPct: clamped } : t
      ),
    }));
    if (isTauriRuntime()) {
      void tauriApi.browserWebviewSetZoom(tabId, clamped / 100).catch(() => {});
    }
  },

  stepBrowserTabZoom: (tabId, delta) => {
    const tab = get().browserTabs.find((t) => t.id === tabId);
    if (!tab) return;
    if (delta === 'reset') {
      get().setBrowserTabZoom(tabId, 100);
      return;
    }
    const current = tab.zoomPct ?? 100;
    if (delta === 'in') {
      const next = BROWSER_ZOOM_STEPS.find((step) => step > current) ?? 300;
      get().setBrowserTabZoom(tabId, next);
    } else {
      const lower = [...BROWSER_ZOOM_STEPS].reverse().find((step) => step < current) ?? 25;
      get().setBrowserTabZoom(tabId, lower);
    }
  },

  navigateBrowser: async (rawUrl, openPanelFlag = false, overrideTabId) => {
    const normalized = normalizeBrowserInput(rawUrl);
    if (openPanelFlag) {
      useLayoutStore.getState().openPanel('browser');
    }
    const targetId = overrideTabId ?? get().activeBrowserTabId;
    const targetTab = get().browserTabs.find((t) => t.id === targetId);
    const activeId = targetTab?.id ?? get().browserTabs[0]?.id;
    if (!activeId) return;

    const title = titleFromUrl(normalized);
    set((s) => ({
      activeBrowserTabId: activeId,
      browserUrl: normalized,
      browserNonce: s.browserNonce + 1,
      browserLoading: true,
      browserTabs: s.browserTabs.map((t) =>
        t.id === activeId
          ? { ...t, url: normalized, title, loading: true, nonce: t.nonce + 1 }
          : t
      ),
    }));

    if (isTauriRuntime()) {
      try {
        await tauriApi.browserWebviewNavigate(activeId, normalized);
      } catch (err) {
        get().showToast(formatIpcError(err), 'error');
      }
    }

    const updatedTab = get().browserTabs.find((t) => t.id === activeId);
    if (!isTauriRuntime() || updatedTab?.mode === 'inspector') {
      await get().inspectBrowserUrl(normalized, activeId);
    } else {
      window.setTimeout(() => {
        set((s) => ({
          browserTabs: s.browserTabs.map((t) =>
            t.id === activeId ? { ...t, loading: false } : t
          ),
          browserLoading: s.activeBrowserTabId === activeId ? false : s.browserLoading,
        }));
      }, 1500);
    }
  },

  browserAction: async (action) => {
    const tabId = get().activeBrowserTabId;
    if (!tabId) return;
    if (isTauriRuntime()) {
      try {
        await tauriApi.browserWebviewAction(tabId, action);
      } catch (err) {
        get().showToast(formatIpcError(err), 'error');
      }
    } else if (action === 'reload') {
      const tab = get().browserTabs.find((t) => t.id === tabId);
      if (tab) await get().navigateBrowser(tab.url, false, tabId);
    }
  },

  inspectBrowserUrl: async (overrideUrl, overrideTabId) => {
    const tabId = overrideTabId ?? get().activeBrowserTabId;
    const tab = get().browserTabs.find((t) => t.id === tabId);
    const target = (overrideUrl ?? tab?.url ?? get().browserUrl).trim();
    if (!target) return;
    set((s) => ({
      browserLoading: s.activeBrowserTabId === tabId ? true : s.browserLoading,
      browserTabs: s.browserTabs.map((t) => (t.id === tabId ? { ...t, loading: true } : t)),
    }));
    try {
      const result = await tauriApi.browserFetch(target);
      set((s) => ({
        browserTabs: s.browserTabs.map((t) =>
          t.id === tabId
            ? {
                ...t,
                url: result.finalUrl || target,
                title: result.title || titleFromUrl(result.finalUrl || target),
                fetchResult: result,
                loading: false,
              }
            : t
        ),
        ...(s.activeBrowserTabId === tabId
          ? {
              browserFetchResult: result,
              browserUrl: result.finalUrl || target,
              browserLoading: false,
            }
          : {}),
      }));
    } catch (err) {
      set((s) => ({
        browserLoading: s.activeBrowserTabId === tabId ? false : s.browserLoading,
        browserTabs: s.browserTabs.map((t) => (t.id === tabId ? { ...t, loading: false } : t)),
      }));
      get().showToast(formatIpcError(err), 'error');
    }
  },

  handleBrowserTabUpdate: (payload) => {
    set((s) => {
      const nextTabs = s.browserTabs.map((t) => {
        if (t.id !== payload.tabId) return t;
        const nextUrl = payload.url ?? t.url;
        const nextTitle =
          payload.title && payload.title.trim()
            ? payload.title.trim()
            : payload.url
              ? titleFromUrl(payload.url)
              : t.title;
        return {
          ...t,
          url: nextUrl,
          title: nextTitle,
          loading: payload.loading !== undefined && payload.loading !== null ? payload.loading : t.loading,
        };
      });
      const active = nextTabs.find((t) => t.id === s.activeBrowserTabId);
      return {
        browserTabs: nextTabs,
        ...(active
          ? {
              browserUrl: active.url,
              browserLoading: active.loading,
            }
          : {}),
      };
    });
  },

  createChatSession: () => {
    const state = get();
    const nextIdx = state.chatSessions.length + 1;
    const fresh = createEmptyChatSession(nextIdx);
    const nextSessions = [...state.chatSessions, fresh];
    set({
      chatSessions: nextSessions,
      activeChatSessionId: fresh.id,
      chat: [],
      pendingAttachments: [],
      contextPct: 0,
      modelUsage: emptyUsage(),
    });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
  },

  selectChatSession: (sessionId) => {
    const target = get().chatSessions.find((s) => s.id === sessionId);
    if (!target) return;
    const usage = usageFromSession(target);
    set({
      activeChatSessionId: target.id,
      chat: target.messages,
      contextPct: usage.contextPct,
      modelUsage: usage,
    });
  },

  closeChatSession: (sessionId) => {
    const state = get();
    if (state.isRunning && state.runningChatSessionId === sessionId) {
      get().showToast('Stop the active response before closing this chat tab', 'info');
      return;
    }
    const remaining = state.chatSessions.filter((s) => s.id !== sessionId);
    const nextSessions = remaining.length > 0 ? remaining : [createEmptyChatSession(1)];
    const nextActive =
      state.activeChatSessionId === sessionId
        ? nextSessions[nextSessions.length - 1]
        : nextSessions.find((s) => s.id === state.activeChatSessionId) ?? nextSessions[0];
    const usage = usageFromSession(nextActive);
    set({
      chatSessions: nextSessions,
      activeChatSessionId: nextActive.id,
      chat: nextActive.messages,
      contextPct: usage.contextPct,
      modelUsage: usage,
    });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
  },

  renameChatSession: (sessionId, title) => {
    const clean = title.trim();
    if (!clean) return;
    const state = get();
    const nextSessions = state.chatSessions.map((s) =>
      s.id === sessionId ? { ...s, title: clean, updatedAt: new Date().toISOString() } : s
    );
    set({ chatSessions: nextSessions });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
  },

  toggleSessionSkillTag: (skillId) => {
    const state = get();
    const nextSessions = state.chatSessions.map((s) => {
      if (s.id !== state.activeChatSessionId) return s;
      const exists = s.taggedSkills.includes(skillId);
      const taggedSkills = exists
        ? s.taggedSkills.filter((id) => id !== skillId)
        : [...s.taggedSkills, skillId];
      return { ...s, taggedSkills, updatedAt: new Date().toISOString() };
    });
    set({ chatSessions: nextSessions });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
  },

  toggleSessionFileTag: (relPath) => {
    const state = get();
    const nextSessions = state.chatSessions.map((s) => {
      if (s.id !== state.activeChatSessionId) return s;
      const exists = s.taggedFiles.includes(relPath);
      const taggedFiles = exists
        ? s.taggedFiles.filter((p) => p !== relPath)
        : [...s.taggedFiles, relPath];
      return { ...s, taggedFiles, updatedAt: new Date().toISOString() };
    });
    set({ chatSessions: nextSessions });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
  },

  toggleSessionNodeTag: (nodeId) => {
    const state = get();
    const nextSessions = state.chatSessions.map((s) => {
      if (s.id !== state.activeChatSessionId) return s;
      const exists = s.taggedNodeIds.includes(nodeId);
      const taggedNodeIds = exists
        ? s.taggedNodeIds.filter((id) => id !== nodeId)
        : [...s.taggedNodeIds, nodeId];
      return { ...s, taggedNodeIds, updatedAt: new Date().toISOString() };
    });
    set({ chatSessions: nextSessions });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
  },

  toggleSessionWorkflowTag: (workflowId) => {
    const state = get();
    const nextSessions = state.chatSessions.map((s) => {
      if (s.id !== state.activeChatSessionId) return s;
      const cur = s.taggedWorkflows ?? [];
      const exists = cur.includes(workflowId);
      const taggedWorkflows = exists
        ? cur.filter((id) => id !== workflowId)
        : [...cur, workflowId];
      return { ...s, taggedWorkflows, updatedAt: new Date().toISOString() };
    });
    set({ chatSessions: nextSessions });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
  },

  toggleSessionPinnedAgent: (agentKey) => {
    const state = get();
    const nextSessions = state.chatSessions.map((s) => {
      if (s.id !== state.activeChatSessionId) return s;
      const cur = s.pinnedAgents ?? [];
      const exists = cur.includes(agentKey);
      const pinnedAgents = exists
        ? cur.filter((k) => k !== agentKey)
        : [...cur, agentKey];
      return { ...s, pinnedAgents, updatedAt: new Date().toISOString() };
    });
    set({ chatSessions: nextSessions });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
  },

  clearSessionTags: () => {
    const state = get();
    const nextSessions = state.chatSessions.map((s) =>
      s.id === state.activeChatSessionId
        ? {
            ...s,
            taggedSkills: [],
            taggedFiles: [],
            taggedNodeIds: [],
            taggedWorkflows: [],
            pinnedAgents: [],
            updatedAt: new Date().toISOString(),
          }
        : s
    );
    set({ chatSessions: nextSessions });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
  },

  launchSubagentDirect: async (
    provider,
    model,
    role,
    task,
    fileScope = [],
    agentId = null
  ) => {
    const state = get();
    const cleanTask = task.trim();
    if (!state.rootPath || !cleanTask) return;
    if (
      !get().requireTrust(() =>
        void get().launchSubagentDirect(provider, model, role, cleanTask, fileScope, agentId)
      )
    ) {
      return;
    }
    const targetSessionId = state.activeChatSessionId;
    const matchedPersona = agentId
      ? state.agentPersonas.find((a) => a.id === agentId || a.name === agentId) ?? null
      : null;
    const targetLabel = matchedPersona
      ? `${matchedPersona.name} (${model || provider})`
      : `${provider}:${model}`;
    const userMsg: ChatMessage = {
      id: `local-sub-${Date.now()}`,
      timestamp: new Date().toISOString(),
      role: 'user',
      text: `/agent ${targetLabel} (${role}) ${cleanTask}`,
      activitySteps: [],
      segments: [],
    };
    set((s) => {
      const nextSessions = s.chatSessions.map((sess) =>
        sess.id === targetSessionId
          ? { ...sess, messages: [...sess.messages, userMsg], updatedAt: new Date().toISOString() }
          : sess
      );
      const active = nextSessions.find((sess) => sess.id === s.activeChatSessionId);
      return {
        chatSessions: nextSessions,
        chat: active?.messages ?? s.chat,
        runningChatSessionId: targetSessionId,
        isRunning: true,
        runProgressLabel: `Side Task (${targetLabel})`,
        streamingTurn: {
          provider,
          model,
          statusLabel: `Running ${role} side task with ${targetLabel}...`,
          thinkingText: '',
          text: '',
          steps: [],
          segments: [],
          pendingDiff: null,
          startedAtMs: Date.now(),
        },
      };
    });
    try {
      const summary = await tauriApi.spawnSubagentTurn({
        folderPath: state.rootPath,
        provider,
        model,
        role,
        task: cleanTask,
        fileScope,
        agentId,
      });
      const metaPrefix = summary.agentName
        ? `${summary.agentName} (${summary.role})`
        : `Side Task (${summary.role})`;
      const assistantMsg: ChatMessage = {
        id: `sub-msg-${Date.now()}`,
        timestamp: new Date().toISOString(),
        role: 'assistant',
        text: summary.outputExcerpt || summary.summary,
        meta: `${metaPrefix} | ${summary.provider} / ${summary.model}`,
        activitySteps: [],
        segments: [
          { kind: 'subagent', id: `subseg-${summary.id}`, agent: summary },
          ...(summary.outputExcerpt
            ? [{ kind: 'text' as const, id: `subtxt-${summary.id}`, text: summary.outputExcerpt }]
            : []),
        ],
        durationMs: summary.durationMs ?? null,
      };
      set((s) => {
        const nextSessions = s.chatSessions.map((sess) =>
          sess.id === targetSessionId
            ? {
                ...sess,
                messages: [...sess.messages, assistantMsg],
                updatedAt: new Date().toISOString(),
              }
            : sess
        );
        const active = nextSessions.find((sess) => sess.id === s.activeChatSessionId);
        return {
          chatSessions: nextSessions,
          chat: active?.messages ?? s.chat,
          isRunning: false,
          runningChatSessionId: null,
          runProgressLabel: null,
          streamingTurn: null,
        };
      });
      if (get().rootPath) {
        await tauriApi.persistChatSessions(get().rootPath as string, get().chatSessions);
      }
      await Promise.all([get().refreshFiles(), get().refreshGitStatus()]);
    } catch (err) {
      const errText = formatIpcError(err);
      const quotaHit = isQuotaErrorText(errText);
      const liveSnap = get().streamingTurn;
      const errMsg: ChatMessage = {
        id: `sub-err-${Date.now()}`,
        timestamp: new Date().toISOString(),
        role: 'assistant',
        text: liveSnap?.text ?? '',
        meta: `Subagent (${role}) | ${provider} / ${model || 'default'}`,
        activitySteps: liveSnap?.steps ?? [],
        segments: liveSnap?.segments ?? [],
        interrupted: {
          kind: quotaHit ? 'quota' : 'error',
          provider,
          model: model || 'default',
          detail: errText,
          resetsAt: null,
          hadPartialOutput: Boolean(liveSnap?.text.trim()),
        },
      };
      set((s) => {
        const nextSessions = s.chatSessions.map((sess) =>
          sess.id === targetSessionId
            ? {
                ...sess,
                messages: [...sess.messages, errMsg],
                updatedAt: new Date().toISOString(),
              }
            : sess
        );
        const active = nextSessions.find((sess) => sess.id === s.activeChatSessionId);
        return {
          chatSessions: nextSessions,
          chat: active?.messages ?? s.chat,
          isRunning: false,
          runningChatSessionId: null,
          runProgressLabel: null,
          streamingTurn: null,
        };
      });
      if (get().rootPath) {
        void tauriApi.persistChatSessions(get().rootPath as string, get().chatSessions);
      }
      get().showToast(errText, quotaHit ? 'info' : 'error');
    }
  },

  attachFileToSelectedNode: (relPath) => {
    const targetIds =
      get().selectedNodeIds.length > 0
        ? get().selectedNodeIds
        : get().selectedNodeId
          ? [get().selectedNodeId!]
          : [];
    if (targetIds.length === 0) {
      get().showToast('Select one or more Canvas nodes first');
      return;
    }
    const idSet = new Set(targetIds);
    get().updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        if (!idSet.has(n.id)) return n;
        const current = normalizeNodeFiles(n);
        if (!current.includes(relPath)) current.push(relPath);
        return { ...n, files: current, file: current[0] ?? null };
      }),
    }));
    get().showToast(`Attached ${relPath}`, 'success');
  },

  attachExternalFilesToNode: async (nodeId) => {
    const paths = await pickExternalFilesDialog('Attach Files to Node');
    if (paths.length === 0) return;
    get().updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        if (n.id !== nodeId) return n;
        const current = normalizeNodeFiles(n);
        for (const p of paths) {
          if (!current.includes(p)) current.push(p);
        }
        return { ...n, files: current, file: current[0] ?? null };
      }),
    }));
    get().showToast(`Attached ${paths.length} ${paths.length === 1 ? 'file' : 'files'}`, 'success');
  },

  removeFileFromNode: (nodeId, filePath) => {
    get().updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        if (n.id !== nodeId) return n;
        const next = normalizeNodeFiles(n).filter((f) => f !== filePath);
        return { ...n, files: next, file: next[0] ?? null };
      }),
    }));
  },

  pickChatAttachments: async () => {
    const paths = await pickExternalFilesDialog('Attach Images or External Files to Chat');
    if (paths.length === 0) return;
    const loaded: ChatAttachment[] = [];
    for (const p of paths) {
      try {
        const att = await tauriApi.readAttachment(p);
        loaded.push(att);
      } catch (err) {
        get().showToast(formatIpcError(err), 'error');
      }
    }
    if (loaded.length > 0) {
      set((s) => ({ pendingAttachments: [...s.pendingAttachments, ...loaded] }));
      get().showToast(`Attached ${loaded.length} ${loaded.length === 1 ? 'file' : 'files'}`, 'success');
    }
  },

  addInlineAttachment: (attachment) =>
    set((s) => ({ pendingAttachments: [...s.pendingAttachments, attachment] })),

  removePendingAttachment: (id) =>
    set((s) => ({ pendingAttachments: s.pendingAttachments.filter((a) => a.id !== id) })),

  createManualSnapshot: async (label = 'Manual Snapshot') => {
    const state = get();
    if (!state.rootPath || !state.graph) return;
    try {
      const snap = await tauriApi.createSnapshot(state.rootPath, label, state.graph);
      set({ snapshots: [snap, ...state.snapshots] });
      get().showToast(`Saved ${snap.id}`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  restoreSnapshot: async (snapshotId) => {
    const state = get();
    if (!state.rootPath) return;
    if (!get().requireTrust(() => void get().restoreSnapshot(snapshotId))) return;
    try {
      const [graph, note] = await tauriApi.restoreSnapshot(state.rootPath, snapshotId);
      const nowIso = new Date().toISOString();
      const nextWorkflows = state.workflows.map((wf) =>
        wf.id === state.activeWorkflowId ? { ...wf, graph, updatedAt: nowIso } : wf
      );
      const spec = await tauriApi.persistWorkflows(
        state.rootPath,
        nextWorkflows,
        state.activeWorkflowId
      );
      set({ graph, workflows: nextWorkflows, spec });
      await get().refreshFiles();
      get().showToast(note, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  sendChat: async (prompt) => {
    const state = get();
    const trimmed = prompt.trim();
    if ((!trimmed && state.pendingAttachments.length === 0) || !state.rootPath || !state.graph || !state.config) {
      return;
    }
    if (!get().requireTrust(() => void get().sendChat(trimmed))) return;
    if (getConnectedProviders(state.providers).length === 0) {
      get().showToast(
        'No connected CLI available. Connect and sign in to a CLI in Settings -> Providers.',
        'error'
      );
      get().openSettings('providers');
      return;
    }

    const targetSessionId = state.activeChatSessionId;
    const activeSession =
      state.chatSessions.find((s) => s.id === targetSessionId) ?? state.chatSessions[0];
    if (!activeSession) return;

    const scopedNode =
      state.graph.nodes.find((n) => n.id === state.scopedNodeId) ?? null;
    const taggedNodes = state.graph.nodes.filter((n) =>
      activeSession.taggedNodeIds.includes(n.id)
    );
    const attachments = [...state.pendingAttachments];
    const finalPrompt = trimmed || 'Inspect the attached file(s) and summarize.';

    let checkpointId: string | null = null;
    try {
      checkpointId = await tauriApi.createTurnCheckpoint(state.rootPath, state.graph);
    } catch {
      checkpointId = null;
    }

    const optimisticUser: ChatMessage = {
      id: `local-${Date.now()}`,
      timestamp: new Date().toISOString(),
      role: 'user',
      text: finalPrompt,
      scopeNodeTitle: scopedNode?.title ?? null,
      attachments,
      activitySteps: [],
      segments: [],
      checkpointId,
    };

    const autoTitle =
      activeSession.messages.length === 0 && /^Chat \d+$/.test(activeSession.title)
        ? finalPrompt.replace(/\s+/g, ' ').slice(0, 30) + (finalPrompt.length > 30 ? '...' : '')
        : activeSession.title;

    const selectedTeamIds =
      activeSession.selectedTeamIds && activeSession.selectedTeamIds.length > 0
        ? activeSession.selectedTeamIds
        : activeSession.activeTeamId
          ? [activeSession.activeTeamId]
          : [];
    const selectedAgentIds =
      activeSession.selectedAgentIds && activeSession.selectedAgentIds.length > 0
        ? activeSession.selectedAgentIds
        : activeSession.activeAgentId
          ? [activeSession.activeAgentId]
          : [];

    const selectedTeams = selectedTeamIds
      .map((tid) => state.customTeams.find((t) => t.id === tid))
      .filter((t): t is CustomTeam => Boolean(t));

    const collaboratorIds: string[] = [];
    for (const tm of selectedTeams) {
      for (const aid of tm.agentIds) {
        if (!collaboratorIds.includes(aid)) collaboratorIds.push(aid);
      }
    }
    for (const aid of selectedAgentIds) {
      if (!collaboratorIds.includes(aid)) collaboratorIds.push(aid);
    }

    const isMultiCollaboration = selectedTeams.length > 0 || collaboratorIds.length > 1;
    if (isMultiCollaboration) {
      const teamNames = selectedTeams.map((t) => t.name);
      const agentNames = collaboratorIds.map(
        (id) => state.agentPersonas.find((p) => p.id === id)?.name ?? id
      );
      const sharedRules = selectedTeams
        .map((t) =>
          t.sharedInstructions.trim()
            ? `[Team ${t.name}] ${t.sharedInstructions.trim()}`
            : ''
        )
        .filter(Boolean)
        .join('\n');
      const goalWithRules = sharedRules
        ? `${finalPrompt}\n\nShared Team Instructions:\n${sharedRules}`
        : finalPrompt;

      const collabNote: ChatMessage = {
        id: `collab-${Date.now()}`,
        timestamp: new Date().toISOString(),
        role: 'assistant',
        text: `Launched coordinated team run with ${collaboratorIds.length} collaborating agents (${agentNames.join(', ')})${
          teamNames.length > 0 ? ` from ${teamNames.join(', ')}` : ''
        }. Track live agent progress and merge changes in the Teams panel.`,
        activitySteps: [],
        segments: [],
      };
      const updatedSessions = state.chatSessions.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              title: autoTitle,
              updatedAt: new Date().toISOString(),
              messages: [...s.messages, optimisticUser, collabNote],
            }
          : s
      );
      set({
        chatSessions: updatedSessions,
        chat: [...activeSession.messages, optimisticUser, collabNote],
        pendingAttachments: [],
      });
      if (isTauriRuntime()) {
        void tauriApi.persistChatSessions(state.rootPath, updatedSessions);
      }
      await get().launchSwarm({
        goal: goalWithRules,
        presetId: selectedTeams.length === 1 ? selectedTeams[0].id : null,
        personaIds: collaboratorIds,
        useWorktrees:
          selectedTeams.length > 0 ? selectedTeams.some((t) => t.useWorktrees) : true,
      });
      return;
    }

    const singleAgentId = collaboratorIds.length === 1 ? collaboratorIds[0] : null;
    const priorMessages = activeSession.messages;
    const providerId = state.config.defaultProvider;
    const sessionIdOverride = activeSession.sessionIds[providerId] ?? null;

    const withUserSessions = state.chatSessions.map((s) =>
      s.id === activeSession.id
        ? {
            ...s,
            title: autoTitle,
            updatedAt: new Date().toISOString(),
            messages: [...s.messages, optimisticUser],
          }
        : s
    );

    set({
      chatSessions: withUserSessions,
      chat: [...priorMessages, optimisticUser],
      runningChatSessionId: activeSession.id,
      pendingAttachments: [],
      isRunning: true,
      runProgressLabel: `Chat (${state.config.defaultProvider})`,
      streamingTurn: {
        provider: state.config.defaultProvider,
        model: state.config.defaultModel,
        statusLabel: `Starting ${state.config.defaultProvider} (${state.config.defaultModel})...`,
        thinkingText: '',
        text: '',
        steps: [],
        segments: [],
        pendingDiff: null,
        startedAtMs: Date.now(),
      },
    });
    void tauriApi.persistChatSessions(state.rootPath, withUserSessions);

    try {
      const taggedWorkflows = state.workflows.filter((wf) =>
        (activeSession.taggedWorkflows ?? []).includes(wf.id)
      );
      const assistant = await tauriApi.sendChatTurn({
        folderPath: state.rootPath,
        prompt: finalPrompt,
        scopedNode,
        attachments,
        graph: state.graph,
        config: state.config,
        sessionIdOverride,
        isolatedSession: true,
        taggedSkills: activeSession.taggedSkills,
        taggedFiles: activeSession.taggedFiles,
        taggedNodes,
        priorMessages,
        sessionTitle: autoTitle,
        taggedWorkflows,
        pinnedAgents: activeSession.pinnedAgents ?? [],
        worktreeId: activeSession.worktreeId ?? null,
        taggedDocIds: activeSession.taggedDocIds ?? [],
        draftOnCanvas: state.draftOnCanvas,
        activeAgentId: singleAgentId,
      });
      set((s) => {
        const nextSessions = s.chatSessions.map((sess) => {
          if (sess.id !== activeSession.id) return sess;
          const nextIds = { ...sess.sessionIds };
          if (
            assistant.interrupted?.kind === 'error' &&
            !assistant.interrupted.hadPartialOutput &&
            sessionIdOverride
          ) {
            delete nextIds[providerId];
          }
          return {
            ...sess,
            sessionIds: nextIds,
            updatedAt: new Date().toISOString(),
            messages: [...sess.messages, assistant],
          };
        });
        const currentActive = nextSessions.find((sess) => sess.id === s.activeChatSessionId);
        return {
          chatSessions: nextSessions,
          chat: currentActive?.messages ?? s.chat,
          isRunning: false,
          runningChatSessionId: null,
          runProgressLabel: null,
          streamingTurn: null,
        };
      });
      if (get().rootPath) {
        await tauriApi.persistChatSessions(get().rootPath as string, get().chatSessions);
      }
      await Promise.all([get().refreshFiles(), get().refreshGitStatus()]);
      void get().refreshQuotaUsage();
      if (
        get().globalConfig?.voice?.readBackSummaries &&
        assistant.text.trim() &&
        typeof window !== 'undefined' &&
        'speechSynthesis' in window
      ) {
        try {
          window.speechSynthesis.cancel();
          const spoken = assistant.text
            .replace(/```[\s\S]*?```/g, ' code block omitted ')
            .replace(/[#*_`>[\]()]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 320);
          if (spoken) {
            const utter = new SpeechSynthesisUtterance(spoken);
            utter.rate = 1.08;
            window.speechSynthesis.speak(utter);
          }
        } catch {
          /* ignore speech synthesis errors */
        }
      }
      if (assistant.interrupted?.kind === 'quota') {
        get().showToast(
          'Quota limit reached. Continue anytime after reset or switch CLI/model to keep going.',
          'info'
        );
      }
      const postChat = get();
      if (
        postChat.globalConfig?.autoUpdate !== false &&
        postChat.updateState.status === 'ready' &&
        postChat.updateState.stagedInstallerPath &&
        postChat.updateState.latestVersion &&
        postChat.updateState.dismissedVersion !== postChat.updateState.latestVersion &&
        postChat.updateState.autoRestartCountdownSec === null &&
        !isWorkspaceBusyForAutoRestart(postChat)
      ) {
        set((s) => ({
          updateState: { ...s.updateState, autoRestartCountdownSec: 6 },
        }));
      }
    } catch (err) {
      const errText = formatIpcError(err);
      const quotaHit = isQuotaErrorText(errText);
      const liveSnap = get().streamingTurn;
      const errMsg: ChatMessage = {
        id: `err-${Date.now()}`,
        timestamp: new Date().toISOString(),
        role: 'assistant',
        text: liveSnap?.text ?? '',
        meta: `${state.config?.defaultProvider ?? 'backend'} | ${quotaHit ? 'Quota paused' : 'Error'}`,
        thinkingText: liveSnap?.thinkingText || null,
        activitySteps: liveSnap?.steps ?? [],
        segments: liveSnap?.segments ?? [],
        interrupted: {
          kind: quotaHit ? 'quota' : 'error',
          provider: state.config?.defaultProvider ?? 'backend',
          model: state.config?.defaultModel ?? 'default',
          detail: errText,
          resetsAt: null,
          hadPartialOutput: Boolean(liveSnap?.text.trim() || (liveSnap?.steps.length ?? 0) > 0),
        },
      };
      set((s) => {
        const nextSessions = s.chatSessions.map((sess) => {
          if (sess.id !== activeSession.id) return sess;
          const nextIds = { ...sess.sessionIds };
          if (!quotaHit && sessionIdOverride) delete nextIds[providerId];
          return {
            ...sess,
            sessionIds: nextIds,
            updatedAt: new Date().toISOString(),
            messages: [...sess.messages, errMsg],
          };
        });
        const currentActive = nextSessions.find((sess) => sess.id === s.activeChatSessionId);
        return {
          chatSessions: nextSessions,
          chat: currentActive?.messages ?? s.chat,
          isRunning: false,
          runningChatSessionId: null,
          runProgressLabel: null,
          streamingTurn: null,
        };
      });
      if (get().rootPath) {
        void tauriApi.persistChatSessions(get().rootPath as string, get().chatSessions);
      }
      void get().refreshQuotaUsage();
      get().showToast(errText, quotaHit ? 'info' : 'error');
    }
  },

  continueInterruptedChat: async (assistantMessageId) => {
    const state = get();
    if (!state.rootPath || state.isRunning) return;
    if (getConnectedProviders(state.providers).length === 0) {
      get().showToast(
        'No connected CLI available. Connect and sign in to a CLI in Settings -> Providers.',
        'error'
      );
      get().openSettings('providers');
      return;
    }
    const targetMsg = assistantMessageId
      ? state.chat.find((m) => m.id === assistantMessageId)
      : [...state.chat].reverse().find((m) => m.role === 'assistant');
    if (targetMsg?.interrupted?.isFlowRun && state.flowContinuation) {
      await get().resumeFlowContinuation();
      return;
    }
    if (targetMsg?.interrupted) {
      const resolved = resolveActiveModelSelection(state.providers, state.config);
      const switchedCli =
        resolved.connected && resolved.providerId !== targetMsg.interrupted.provider;
      const reasonLabel =
        targetMsg.interrupted.kind === 'power_loss'
          ? 'an unexpected power outage or exit'
          : targetMsg.interrupted.kind;
      const resumePrompt = switchedCli
        ? `Continue directly from where ${targetMsg.interrupted.provider} (${targetMsg.interrupted.model}) paused due to ${reasonLabel}. Inspect current workspace state if needed, do not repeat already-completed edits, and finish the remaining work.`
        : targetMsg.interrupted.kind === 'power_loss'
          ? 'The previous turn was interrupted by a sudden power outage or unexpected exit. Inspect the current workspace files and shared project memory, skip already-completed edits, and finish the remaining work cleanly.'
          : 'Continue from where you stopped without repeating completed steps.';
      await get().sendChat(resumePrompt);
      return;
    }
    await get().sendChat('Continue from where you stopped without repeating completed steps.');
  },

  requestComposerDraft: (text, opts) =>
    set((state) => {
      const prevText = opts?.append && state.composerDraftRequest?.text ? state.composerDraftRequest.text : '';
      const combined = prevText ? `${prevText}\n\n${text}` : text;
      return {
        composerDraftRequest: { nonce: Date.now() + Math.random(), text: combined },
      };
    }),

  consumeComposerDraftRequest: (nonce) =>
    set((s) => (s.composerDraftRequest?.nonce === nonce ? { composerDraftRequest: null } : {})),

  editAndResendMessage: async (messageId, newText) => {
    const state = get();
    const trimmed = newText.trim();
    if (!trimmed || !state.rootPath || state.isRunning) return;
    if (!get().requireTrust(() => void get().editAndResendMessage(messageId, trimmed))) return;
    const idx = state.chat.findIndex((m) => m.id === messageId);
    if (idx < 0) return;

    const targetMsg = state.chat[idx];
    const cpId = state.chat.slice(idx).find((m) => m.checkpointId)?.checkpointId ?? null;
    if (cpId) {
      try {
        const reverted = await tauriApi.restoreTurnCheckpoint(state.rootPath, cpId);
        set({
          graph: reverted.graph,
          ...(reverted.workflows && reverted.workflows.length > 0
            ? {
                workflows: reverted.workflows,
                activeWorkflowId: reverted.activeWorkflowId || reverted.workflows[0].id,
              }
            : {}),
          spec: reverted.spec,
          editorDrafts: {},
        });
        await Promise.all([get().refreshFiles(), get().refreshGitStatus()]);
      } catch (err) {
        get().showToast(formatIpcError(err), 'error');
      }
    }

    const kept = state.chat.slice(0, idx);
    const nextSessions = state.chatSessions.map((s) =>
      s.id === state.activeChatSessionId
        ? { ...s, messages: kept, sessionIds: {}, updatedAt: new Date().toISOString() }
        : s
    );
    set({
      chatSessions: nextSessions,
      chat: kept,
      pendingAttachments: targetMsg.attachments ?? [],
    });
    try {
      await tauriApi.persistChatSessions(state.rootPath, nextSessions);
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
    await get().sendChat(trimmed);
  },

  revertToBeforeMessage: async (messageId) => {
    const state = get();
    if (!state.rootPath || state.isRunning) return;
    if (!get().requireTrust(() => void get().revertToBeforeMessage(messageId))) return;

    const rawIdx = state.chat.findIndex((m) => m.id === messageId);
    if (rawIdx < 0) return;

    let userIdx = rawIdx;
    if (state.chat[userIdx].role !== 'user') {
      for (let i = userIdx - 1; i >= 0; i--) {
        if (state.chat[i].role === 'user') {
          userIdx = i;
          break;
        }
      }
    }

    const targetUserMsg = state.chat[userIdx];
    const cpId = state.chat.slice(userIdx).find((m) => m.checkpointId)?.checkpointId ?? null;
    let undoSummary: string | null = null;

    if (cpId) {
      try {
        const res = await tauriApi.restoreTurnCheckpoint(state.rootPath, cpId);
        undoSummary = res.summary;
        set({
          graph: res.graph,
          ...(res.workflows && res.workflows.length > 0
            ? {
                workflows: res.workflows,
                activeWorkflowId: res.activeWorkflowId || res.workflows[0].id,
              }
            : {}),
          spec: res.spec,
          editorDrafts: {},
        });
        await Promise.all([get().refreshFiles(), get().refreshGitStatus()]);
        const existingPaths = new Set(
          get()
            .files.filter((f) => !f.isDir)
            .map((f) => f.path)
        );
        const remainingOpen = get().openFilePaths.filter((p) => existingPaths.has(p));
        const currentSelected = get().selectedFilePath;
        const nextSelected =
          currentSelected && existingPaths.has(currentSelected)
            ? currentSelected
            : remainingOpen[0] ?? null;
        set({
          openFilePaths: remainingOpen,
          selectedFilePath: nextSelected,
          filePreview: nextSelected ? get().filePreview : null,
        });
        if (nextSelected) {
          await get().selectFile(nextSelected, false);
        }
      } catch (err) {
        get().showToast(`Could not undo workspace files: ${formatIpcError(err)}`, 'error');
        return;
      }
    }

    const kept = state.chat.slice(0, userIdx);
    const nextSessions = get().chatSessions.map((s) =>
      s.id === state.activeChatSessionId
        ? {
            ...s,
            messages: kept,
            sessionIds: {},
            updatedAt: new Date().toISOString(),
          }
        : s
    );

    const matchedScopeNode = targetUserMsg.scopeNodeTitle
      ? get().graph?.nodes.find((n) => n.title === targetUserMsg.scopeNodeTitle)?.id ?? null
      : null;

    set({
      chatSessions: nextSessions,
      chat: kept,
      pendingAttachments: targetUserMsg.attachments ?? [],
      scopedNodeId: matchedScopeNode,
      composerDraftRequest:
        targetUserMsg.role === 'user'
          ? { nonce: Date.now(), text: targetUserMsg.text }
          : null,
    });
    try {
      await tauriApi.persistChatSessions(state.rootPath, nextSessions);
      get().showToast(
        undoSummary
          ? `${undoSummary}. Prompt moved to chat box.`
          : 'Reverted turn and moved prompt to chat box.',
        'success'
      );
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  clearChatSession: async () => {
    const state = get();
    if (!state.rootPath || state.isRunning) return;
    const nextSessions = state.chatSessions.map((s) =>
      s.id === state.activeChatSessionId
        ? {
            ...s,
            messages: [],
            sessionIds: {},
            contextUsed: 0,
            contextSize: 0,
            updatedAt: new Date().toISOString(),
          }
        : s
    );
    set((s) => ({
      chatSessions: nextSessions,
      chat: [],
      pendingAttachments: [],
      contextPct: 0,
      modelUsage: {
        ...s.modelUsage,
        contextUsed: 0,
        contextSize: 0,
        contextPct: 0,
      },
    }));
    try {
      await tauriApi.persistChatSessions(state.rootPath, nextSessions);
      get().showToast('Cleared active chat tab and reset provider session', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  compactChatSession: async () => {
    const state = get();
    if (!state.rootPath || state.isRunning || state.chat.length === 0) return;
    const recent = state.chat.slice(-12);
    const lines: string[] = [
      '## Compacted Session Handoff',
      '',
      `Condensed ${state.chat.length} messages from workspace \`${state.folderName || 'workspace'}\`. Provider session IDs were reset so the next prompt starts with a fresh context window.`,
      '',
    ];
    for (const msg of recent) {
      const label = msg.role === 'user' ? 'User' : 'Assistant';
      const cleaned = msg.text.replace(/\s+/g, ' ').trim();
      const excerpt = cleaned.length > 260 ? `${cleaned.slice(0, 260)}...` : cleaned;
      const scope = msg.scopeNodeTitle ? ` [${msg.scopeNodeTitle}]` : '';
      lines.push(`- **${label}${scope}:** ${excerpt || '(empty)'}`);
    }
    const summaryMsg: ChatMessage = {
      id: `compact-${Date.now()}`,
      timestamp: new Date().toISOString(),
      role: 'assistant',
      text: lines.join('\n'),
      meta: 'Context compacted | Fresh provider session',
      activitySteps: [],
    };
    const nextChat = [summaryMsg];
    const nextSessions = state.chatSessions.map((s) =>
      s.id === state.activeChatSessionId
        ? {
            ...s,
            messages: nextChat,
            sessionIds: {},
            contextUsed: 0,
            updatedAt: new Date().toISOString(),
          }
        : s
    );
    set((s) => ({
      chatSessions: nextSessions,
      chat: nextChat,
      pendingAttachments: [],
      contextPct: 0,
      modelUsage: {
        ...s.modelUsage,
        contextUsed: 0,
        contextPct: 0,
      },
    }));
    try {
      await tauriApi.persistChatSessions(state.rootPath, nextSessions);
      get().showToast('Compacted chat context and reset provider session', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  exportChatMarkdown: async () => {
    const state = get();
    if (state.chat.length === 0) {
      get().showToast('No chat messages to export', 'info');
      return;
    }
    const slug = (state.folderName || 'axonweft').replace(/[^a-zA-Z0-9_-]+/g, '-');
    const dest = await pickSaveChatMarkdownDialog(`${slug}-chat.md`);
    if (!dest) return;
    const blocks: string[] = [
      `# Axonweft Chat Transcript: ${state.folderName || 'Workspace'}`,
      '',
      `Exported: ${new Date().toISOString()}`,
      '',
    ];
    for (const msg of state.chat) {
      const heading = msg.role === 'user' ? '## User' : '## Assistant';
      const meta = [msg.timestamp, msg.meta, msg.scopeNodeTitle ? `Node: ${msg.scopeNodeTitle}` : null]
        .filter(Boolean)
        .join(' | ');
      blocks.push(heading);
      if (meta) blocks.push(`_${meta}_`);
      blocks.push('');
      if (msg.thinkingText && msg.thinkingText.trim()) {
        blocks.push('<details><summary>Thinking</summary>');
        blocks.push('');
        blocks.push(msg.thinkingText.trim());
        blocks.push('');
        blocks.push('</details>');
        blocks.push('');
      }
      blocks.push(msg.text.trim() || '_Empty message_');
      blocks.push('');
    }
    try {
      await tauriApi.exportTextFile(dest, blocks.join('\n'));
      get().showToast('Exported chat transcript (.md)', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  exportFlowJson: async () => {
    const state = get();
    if (!state.graph) return;
    const slug = (state.folderName || 'axonweft').replace(/[^a-zA-Z0-9_-]+/g, '-');
    const dest = await pickSaveFlowJsonDialog(`${slug}-flow.json`);
    if (!dest) return;
    try {
      const json = JSON.stringify(state.graph, null, 2);
      await tauriApi.exportTextFile(dest, json);
      get().showToast(`Exported flow (${state.graph.nodes.length} nodes)`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  importFlowJson: async () => {
    const state = get();
    if (!state.rootPath || !state.graph) return;
    const src = await pickOpenFlowJsonDialog();
    if (!src) return;
    try {
      const imported = await tauriApi.importFlowJson(src);
      const normalized: FlowGraph = {
        ...imported,
        nodes: imported.nodes.map((n) => ({
          ...n,
          files: normalizeNodeFiles(n),
          notes: n.notes ?? '',
          runState: 'idle',
        })),
      };
      const laidOut = computeTidyLayout(normalized);
      get().updateGraph(() => laidOut, true);
      const firstId = laidOut.nodes[0]?.id ?? null;
      set({
        selectedNodeId: firstId,
        selectedNodeIds: firstId ? [firstId] : [],
        scopedNodeId: null,
      });
      get().showToast(`Imported flow (${laidOut.nodes.length} nodes)`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  runFlow: async (planOnly, retryFromNodeId = null, resumeContinuation = false, dirtyOnly = false) => {
    const state = get();
    if (!state.rootPath || !state.graph) return;
    if (
      !planOnly &&
      !get().requireTrust(() => void get().runFlow(planOnly, retryFromNodeId, resumeContinuation))
    ) {
      return;
    }
    if (getConnectedProviders(state.providers).length === 0) {
      get().showToast(
        'No connected CLI available. Connect and sign in to a CLI in Settings -> Providers.',
        'error'
      );
      get().openSettings('providers');
      return;
    }

    const activeWf = state.workflows.find((w) => w.id === state.activeWorkflowId);

    set({
      isRunning: true,
      runProgressLabel: planOnly
        ? 'Planning flow...'
        : resumeContinuation
          ? 'Resuming unfinished flow...'
          : 'Starting run...',
      streamingTurn: {
        provider: state.config?.defaultProvider ?? 'claude',
        model: state.config?.defaultModel ?? '',
        statusLabel: planOnly
          ? 'Auditing flow specification...'
          : resumeContinuation
            ? 'Continuing unfinished workflow from last verified stage...'
            : 'Executing flow...',
        thinkingText: '',
        text: '',
        steps: [],
        segments: [],
        pendingDiff: null,
        startedAtMs: Date.now(),
      },
    });

    const flowStartedAt = Date.now();
    try {
      const record = await tauriApi.executeFlowRun({
        folderPath: state.rootPath,
        graph: state.graph,
        planOnly,
        retryFromNodeId,
        workflowId: activeWf?.id ?? state.activeWorkflowId ?? null,
        workflowName: activeWf?.name ?? state.folderName ?? null,
        resumeContinuation,
        dirtyOnly,
      });
      const snapshots = await tauriApi.listSnapshots(state.rootPath);
      const latestAfter = get();
      const latestManifest = latestAfter.runManifests.find(
        (m) => m.workflowId === (activeWf?.id ?? state.activeWorkflowId)
      );
      const manifestByNode = new Map(
        (latestManifest?.nodes ?? []).map((n) => [n.nodeId, n])
      );
      const stageRows = (latestAfter.graph?.nodes ?? state.graph.nodes).map((n) => {
        const mNode = manifestByNode.get(n.id);
        return {
          nodeId: n.id,
          title: n.title,
          tag: n.tag || 'STAGE',
          provider: mNode?.provider ?? n.provider ?? state.config?.defaultProvider ?? 'claude',
          model: mNode?.model ?? n.model ?? state.config?.defaultModel ?? '',
          status: mNode?.status ?? n.runState,
          durationMs: mNode?.durationMs ?? null,
        };
      });
      const summaryMsg: ChatMessage = {
        id: `flow-card-${record.id}`,
        timestamp: new Date().toISOString(),
        role: 'assistant',
        text: record.errorMessage
          ? `Canvas workflow "${activeWf?.name ?? 'Main Canvas'}" finished with status ${record.status}: ${record.errorMessage}`
          : `Canvas workflow "${activeWf?.name ?? 'Main Canvas'}" completed (${stageRows.filter((st) => st.status === 'verified').length}/${stageRows.length} stages verified).`,
        meta: `${record.backendLabel || state.config?.defaultProvider || 'canvas'}`,
        activitySteps: [],
        segments: [],
        durationMs: latestManifest?.totalDurationMs ?? Math.max(0, Date.now() - flowStartedAt),
        flowRunCard: {
          workflowId: activeWf?.id ?? state.activeWorkflowId,
          workflowName: activeWf?.name ?? 'Main Canvas',
          status: record.status,
          totalDurationMs:
            latestManifest?.totalDurationMs ?? Math.max(0, Date.now() - flowStartedAt),
          failedNodeId: record.failedNodeId ?? null,
          stages: stageRows,
        },
      };
      set((s) => {
        const nextSessions = s.chatSessions.map((sess) =>
          sess.id === s.activeChatSessionId
            ? {
                ...sess,
                messages: [...sess.messages, summaryMsg],
                updatedAt: summaryMsg.timestamp,
              }
            : sess
        );
        const activeSess = nextSessions.find((sess) => sess.id === s.activeChatSessionId);
        return {
          isRunning: false,
          runProgressLabel: null,
          streamingTurn: null,
          snapshots,
          runs: s.runs.some((r) => r.id === record.id) ? s.runs : [record, ...s.runs],
          chatSessions: nextSessions,
          chat: activeSess?.messages ?? s.chat,
        };
      });
      await get().refreshFiles();
      void get().refreshQuotaUsage();
      get().showToast(`${record.kind}: ${record.status}`);
      const postFlow = get();
      if (
        postFlow.globalConfig?.autoUpdate !== false &&
        postFlow.updateState.status === 'ready' &&
        postFlow.updateState.stagedInstallerPath &&
        postFlow.updateState.latestVersion &&
        postFlow.updateState.dismissedVersion !== postFlow.updateState.latestVersion &&
        postFlow.updateState.autoRestartCountdownSec === null &&
        !isWorkspaceBusyForAutoRestart(postFlow)
      ) {
        set((s) => ({
          updateState: { ...s.updateState, autoRestartCountdownSec: 6 },
        }));
      }
    } catch (err) {
      set({ isRunning: false, runProgressLabel: null, streamingTurn: null });
      get().showToast(formatIpcError(err), 'error');
    }
  },

  resumeFlowContinuation: async () => {
    const state = get();
    const cont = state.flowContinuation;
    if (!cont || state.isRunning) return;
    if (
      cont.workflowId &&
      cont.workflowId !== state.activeWorkflowId &&
      state.workflows.some((w) => w.id === cont.workflowId)
    ) {
      get().switchWorkflow(cont.workflowId);
    }
    await get().runFlow(false, null, true);
  },

  dismissFlowContinuation: async () => {
    const root = get().rootPath;
    set({ flowContinuation: null });
    if (root && isTauriRuntime()) {
      try {
        await tauriApi.dismissFlowContinuation(root);
      } catch (err) {
        get().showToast(formatIpcError(err), 'error');
      }
    }
  },

  setFlowContinuation: (flowContinuation) => set({ flowContinuation }),

  stopRun: async () => {
    try {
      await tauriApi.stopActiveRun();
      set({
        isRunning: false,
        runningChatSessionId: null,
        runProgressLabel: null,
        streamingTurn: null,
      });
      get().showToast('Stopped active run');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  resolveDiffApproval: async (requestId, approved, messageId) => {
    try {
      await tauriApi.respondApproval(requestId, approved);
      const nextStatus = approved ? 'approved' : 'denied';
      set((s) => {
        const nextChat = s.chat.map((msg) =>
          (messageId && msg.id === messageId) || msg.diff?.requestId === requestId
            ? { ...msg, diff: msg.diff ? { ...msg.diff, status: nextStatus } : null }
            : msg
        );
        const nextSessions = s.chatSessions.map((sess) =>
          sess.id === s.activeChatSessionId ? { ...sess, messages: nextChat } : sess
        );
        return {
          streamingTurn:
            s.streamingTurn?.pendingDiff?.requestId === requestId
              ? {
                  ...s.streamingTurn,
                  pendingDiff: { ...s.streamingTurn.pendingDiff, status: nextStatus },
                }
              : s.streamingTurn,
          chat: nextChat,
          chatSessions: nextSessions,
          fullDiffPayload:
            s.fullDiffPayload?.diff.requestId === requestId ? null : s.fullDiffPayload,
        };
      });
      if (get().rootPath) {
        await tauriApi.persistChatSessions(get().rootPath as string, get().chatSessions);
      }
      get().showToast(approved ? 'Approved action' : 'Denied action', approved ? 'success' : 'error');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  applyFlowPatch: async (messageId, accept) => {
    const state = get();
    const target = state.chat.find((m) => m.id === messageId);
    if (!target?.flowPatch) return;
    if (accept) {
      const patch = target.flowPatch;
      get().updateGraph((prev) => {
        const nextGraph: FlowGraph = patch.replaceAll
          ? {
              ...prev,
              nodes: patch.nodesToAdd.map((n) => ({ ...n, files: normalizeNodeFiles(n) })),
              edges: patch.edgesToAdd,
            }
          : {
              ...prev,
              nodes: [
                ...prev.nodes,
                ...patch.nodesToAdd.map((n) => ({ ...n, files: normalizeNodeFiles(n) })),
              ],
              edges: [...prev.edges, ...patch.edgesToAdd],
            };
        return computeTidyLayout(nextGraph);
      });
    }
    const nextChat = state.chat.map((m) =>
      m.id === messageId && m.flowPatch
        ? { ...m, flowPatch: { ...m.flowPatch, status: accept ? 'applied' : 'discarded' } }
        : m
    );
    const nextSessions = state.chatSessions.map((s) =>
      s.id === state.activeChatSessionId ? { ...s, messages: nextChat } : s
    );
    set({ chat: nextChat, chatSessions: nextSessions });
    if (state.rootPath) {
      await tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
    get().showToast(accept ? 'Applied flow patch to Canvas' : 'Discarded flow patch', accept ? 'success' : 'info');
  },

  queueTerminalCommand: (command) =>
    set({ terminalCommandQueue: { id: Date.now(), command } }),

  consumeTerminalCommand: (id) =>
    set((s) => (s.terminalCommandQueue?.id === id ? { terminalCommandQueue: null } : {})),

  handleAgentEvent: (event) => {
    set((state) => {
      const targetSessionId = state.runningChatSessionId ?? state.activeChatSessionId;

      if (event.type === 'usageUpdate') {
        const nextSessions = state.chatSessions.map((sess) => {
          if (sess.id !== targetSessionId) return sess;
          return {
            ...sess,
            contextSize: event.contextSize > 0 ? event.contextSize : sess.contextSize,
            contextUsed: event.usedTokens > 0 ? event.usedTokens : sess.contextUsed,
            sessionInputTokens: sess.sessionInputTokens + (event.inputTokens ?? 0),
            sessionOutputTokens: sess.sessionOutputTokens + (event.outputTokens ?? 0),
            sessionCostUsd: sess.sessionCostUsd + (event.costUsd ?? 0),
            rateLimitStatus:
              event.rateLimitStatus !== undefined && event.rateLimitStatus !== null
                ? event.rateLimitStatus
                : sess.rateLimitStatus,
            rateLimitUtilization:
              event.rateLimitUtilization !== undefined && event.rateLimitUtilization !== null
                ? event.rateLimitUtilization
                : sess.rateLimitUtilization,
            rateLimitResetsAt:
              event.rateLimitResetsAt !== undefined && event.rateLimitResetsAt !== null
                ? event.rateLimitResetsAt
                : sess.rateLimitResetsAt,
            rateLimitType:
              event.rateLimitType !== undefined && event.rateLimitType !== null
                ? event.rateLimitType
                : sess.rateLimitType,
            fiveHourUtilization:
              event.fiveHourUtilization !== undefined && event.fiveHourUtilization !== null
                ? event.fiveHourUtilization
                : sess.fiveHourUtilization,
            fiveHourResetsAt:
              event.fiveHourResetsAt !== undefined && event.fiveHourResetsAt !== null
                ? event.fiveHourResetsAt
                : sess.fiveHourResetsAt,
            weeklyUtilization:
              event.weeklyUtilization !== undefined && event.weeklyUtilization !== null
                ? event.weeklyUtilization
                : sess.weeklyUtilization,
            weeklyResetsAt:
              event.weeklyResetsAt !== undefined && event.weeklyResetsAt !== null
                ? event.weeklyResetsAt
                : sess.weeklyResetsAt,
            lastProvider: event.provider || sess.lastProvider,
          };
        });
        const activeSession = nextSessions.find((s) => s.id === state.activeChatSessionId);
        const usage = usageFromSession(activeSession);
        let nextQuota = state.quotaUsage;
        if (
          event.fiveHourUtilization !== undefined &&
          event.fiveHourUtilization !== null ||
          event.weeklyUtilization !== undefined &&
          event.weeklyUtilization !== null
        ) {
          const baseQuota: ProviderQuotaUsage = nextQuota && nextQuota.provider === event.provider
            ? nextQuota
            : {
                provider: event.provider,
                model: state.config?.defaultModel ?? '',
                planTier: nextQuota?.planTier ?? null,
                fiveHour: null,
                weekly: null,
                modelWeekly: null,
                note: null,
                fetchedAt: new Date().toISOString(),
              };
          nextQuota = {
            ...baseQuota,
            fiveHour:
              event.fiveHourUtilization !== undefined && event.fiveHourUtilization !== null
                ? {
                    label: '5-Hour Limit',
                    usedPercent: event.fiveHourUtilization,
                    resetsAt: event.fiveHourResetsAt ?? baseQuota.fiveHour?.resetsAt ?? null,
                    status:
                      event.fiveHourUtilization >= 100
                        ? 'rejected'
                        : event.fiveHourUtilization >= 75
                          ? 'warning'
                          : 'ok',
                  }
                : baseQuota.fiveHour,
            weekly:
              event.weeklyUtilization !== undefined && event.weeklyUtilization !== null
                ? {
                    label: baseQuota.weekly?.label ?? 'Weekly Limit',
                    usedPercent: event.weeklyUtilization,
                    resetsAt: event.weeklyResetsAt ?? baseQuota.weekly?.resetsAt ?? null,
                    status:
                      event.weeklyUtilization >= 100
                        ? 'rejected'
                        : event.weeklyUtilization >= 75
                          ? 'warning'
                          : 'ok',
                  }
                : baseQuota.weekly,
            fetchedAt: new Date().toISOString(),
          };
        }
        return {
          chatSessions: nextSessions,
          contextPct: usage.contextPct,
          modelUsage: usage,
          quotaUsage: nextQuota,
        };
      }
      if (event.type === 'turnComplete') {
        const nextSessions = state.chatSessions.map((sess) => {
          if (sess.id !== targetSessionId) return sess;
          return {
            ...sess,
            turns: sess.turns + 1,
            sessionInputTokens: sess.sessionInputTokens + (event.usage?.inputTokens ?? 0),
            sessionOutputTokens: sess.sessionOutputTokens + (event.usage?.outputTokens ?? 0),
            lastProvider: event.provider || sess.lastProvider,
          };
        });
        const activeSession = nextSessions.find((s) => s.id === state.activeChatSessionId);
        const usage = usageFromSession(activeSession);
        return {
          chatSessions: nextSessions,
          modelUsage: usage,
        };
      }
      const current: StreamingTurnState = state.streamingTurn ?? {
        provider: state.config?.defaultProvider ?? 'backend',
        model: state.config?.defaultModel ?? '',
        statusLabel: 'Working...',
        thinkingText: '',
        text: '',
        steps: [],
        segments: [],
        pendingDiff: null,
        startedAtMs: Date.now(),
      };
      if (event.type === 'sessionInit') {
        const nextSessions = state.chatSessions.map((sess) => {
          if (sess.id !== targetSessionId) return sess;
          return {
            ...sess,
            sessionIds: {
              ...sess.sessionIds,
              [event.provider]: event.sessionId,
            },
            lastProvider: event.provider,
            lastModel: event.model,
          };
        });
        const activeSession = nextSessions.find((s) => s.id === state.activeChatSessionId);
        const usage = usageFromSession(activeSession);
        return {
          chatSessions: nextSessions,
          modelUsage: usage,
          streamingTurn: {
            ...current,
            provider: event.provider,
            model: event.model || current.model,
            statusLabel: `${event.provider} / Connected (${event.model}), waiting for response...`,
          },
        };
      }
      if (event.type === 'textDelta') {
        return {
          streamingTurn: {
            ...current,
            provider: event.provider,
            statusLabel: `${event.provider} / Streaming response...`,
            text: current.text + event.text,
            segments: appendTextSegment(current.segments, event.text),
          },
        };
      }
      if (event.type === 'reasoningDelta') {
        const stepProv = event.provider || current.provider;
        const stepModel = current.model || state.config?.defaultModel || '';
        return {
          streamingTurn: {
            ...current,
            provider: stepProv,
            statusLabel: `${stepProv} / Thinking...`,
            thinkingText: current.thinkingText + event.text,
            segments: appendThoughtSegment(current.segments, event.text, stepProv, stepModel || null),
          },
        };
      }
      if (event.type === 'toolCall') {
        const stepProv = event.provider || current.provider;
        const stepModel = current.model || state.config?.defaultModel || '';
        const inputPreview = formatToolInputPreview(event.input, event.target);
        const newStep: ActivityStep = {
          kind: 'tool',
          label: event.tool,
          callId: event.callId,
          target: event.target ?? null,
          inputPreview,
          lineCount: null,
          status: 'running',
          provider: stepProv,
          model: stepModel || null,
        };
        const merged = upsertToolStepInState(current.steps, current.segments, newStep);
        return {
          streamingTurn: {
            ...current,
            provider: stepProv,
            statusLabel: `${stepProv} / Running ${event.tool}...`,
            steps: merged.steps,
            segments: merged.segments,
          },
        };
      }
      if (event.type === 'toolResult') {
        const trimmed = event.output.trim();
        const statusVal = event.isError ? 'error' : 'ok';
        const textVal = trimmed ? event.output.slice(0, 4000) : null;
        const lineCount = trimmed ? Math.max(1, event.output.split('\n').length) : null;
        const nextSteps = [...current.steps];
        let matchedIdx = -1;
        if (event.callId) {
          for (let i = nextSteps.length - 1; i >= 0; i--) {
            if (nextSteps[i].callId === event.callId) {
              matchedIdx = i;
              break;
            }
          }
        }
        if (matchedIdx < 0) {
          for (let i = nextSteps.length - 1; i >= 0; i--) {
            if (nextSteps[i].kind === 'tool' && nextSteps[i].status === 'running') {
              matchedIdx = i;
              break;
            }
          }
        }
        if (matchedIdx >= 0) {
          nextSteps[matchedIdx] = {
            ...nextSteps[matchedIdx],
            status: statusVal,
            text: textVal,
            lineCount,
          };
        }
        return {
          streamingTurn: {
            ...current,
            steps: nextSteps,
            segments: updateToolResultInSegments(
              current.segments,
              event.callId,
              statusVal,
              textVal,
              lineCount
            ),
          },
        };
      }
      if (event.type === 'subagentUpdate') {
        return {
          streamingTurn: {
            ...current,
            statusLabel:
              event.agent.status === 'running'
                ? `Subagent (${event.agent.role}) | ${event.agent.provider} / ${event.agent.model}...`
                : `Subagent (${event.agent.role}) | ${event.agent.status}`,
            segments: upsertSubagentSegment(current.segments, event.agent),
          },
        };
      }
      if (event.type === 'planUpdate') {
        const doneCount = event.entries.filter((e) => e.status === 'done').length;
        const activeEntry = event.entries.find((e) => e.status === 'in_progress');
        const label = activeEntry
          ? `${event.provider} / ${activeEntry.title} (${doneCount}/${event.entries.length})`
          : `${event.provider} / Tasks ${doneCount}/${event.entries.length} done`;
        return {
          streamingTurn: {
            ...current,
            provider: event.provider,
            statusLabel: label,
          },
        };
      }
      if (event.type === 'approvalRequest') {
        return {
          streamingTurn: {
            ...current,
            provider: event.provider,
            pendingDiff: {
              filePath: event.filePath,
              unifiedDiff: event.diff,
              status: 'pending',
              requestId: event.requestId,
            },
          },
        };
      }
      return {};
    });
  },

  handleNodeStateEvent: (nodeId, runState, progressLabel) => {
    set((state) => {
      const nextGraph = state.graph
        ? {
            ...state.graph,
            nodes: state.graph.nodes.map((node) =>
              node.id === nodeId ? { ...node, runState } : node
            ),
          }
        : null;
      const nextWorkflows = nextGraph
        ? state.workflows.map((wf) =>
            wf.id === state.activeWorkflowId ? { ...wf, graph: nextGraph } : wf
          )
        : state.workflows;
      return {
        runProgressLabel: progressLabel ?? state.runProgressLabel,
        graph: nextGraph,
        workflows: nextWorkflows,
      };
    });
  },

  handleRunComplete: (record) => {
    set((state) => ({
      isRunning: false,
      runProgressLabel: null,
      runs: state.runs.some((r) => r.id === record.id)
        ? state.runs
        : [record, ...state.runs],
    }));
  },

  handleChatMessage: (message) => {
    let sessionsToPersist: ChatSession[] | null = null;
    let rootToPersist: string | null = null;
    set((state) => {
      const targetId = state.runningChatSessionId ?? state.activeChatSessionId;
      let changed = false;
      const nextSessions = state.chatSessions.map((sess) => {
        if (sess.id !== targetId) return sess;
        if (sess.messages.some((m) => m.id === message.id)) return sess;
        changed = true;
        return {
          ...sess,
          messages: [...sess.messages, message],
          updatedAt: new Date().toISOString(),
        };
      });
      if (!changed) return {};
      sessionsToPersist = nextSessions;
      rootToPersist = state.rootPath;
      const active = nextSessions.find((s) => s.id === state.activeChatSessionId);
      return {
        chatSessions: nextSessions,
        chat: active?.messages ?? state.chat,
      };
    });
    if (rootToPersist && sessionsToPersist) {
      void tauriApi.persistChatSessions(rootToPersist, sessionsToPersist);
    }
  },

  openSettings: (tab = 'providers') => set({ settingsOpen: true, settingsTab: tab }),
  closeSettings: () => set({ settingsOpen: false }),
  setPaletteOpen: (paletteOpen, mode) =>
    set((s) => ({
      paletteOpen,
      paletteMode: mode ?? (paletteOpen ? 'commands' : s.paletteMode),
    })),
  setTrustModalOpen: (trustModalOpen) => set({ trustModalOpen }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  pushOverlayBlock: () => set((s) => ({ overlayBlockCount: s.overlayBlockCount + 1 })),
  popOverlayBlock: () =>
    set((s) => ({ overlayBlockCount: Math.max(0, s.overlayBlockCount - 1) })),
  setFullDiffPayload: (fullDiffPayload) => set({ fullDiffPayload }),

  showToast: (message, tone) => {
    const inferredTone: ToastTone =
      tone ??
      (/fail|error|denied|cannot|missing|blocked|not found/i.test(message)
        ? 'error'
        : /saved|trusted|applied|approved|opened|copied|restored|added|ok|attached/i.test(message)
          ? 'success'
          : 'info');
    const id = `toast-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    set((state) => ({
      toasts: [...state.toasts.slice(-3), { id, message, tone: inferredTone }],
    }));
    globalThis.setTimeout(() => {
      set((state) => ({
        toasts: state.toasts.filter((t) => t.id !== id),
      }));
    }, 3600);
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),

  forkChatSessionFromMessage: (messageId) => {
    const state = get();
    const active = state.chatSessions.find((s) => s.id === state.activeChatSessionId);
    if (!active) return;
    const idx = active.messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return;
    const sliced = active.messages.slice(0, idx + 1);
    const now = new Date().toISOString();
    const forked: ChatSession = {
      ...createEmptyChatSession(state.chatSessions.length + 1, sliced),
      title: `${active.title.slice(0, 22)} (Fork)`,
      taggedSkills: [...active.taggedSkills],
      taggedFiles: [...active.taggedFiles],
      taggedNodeIds: [...active.taggedNodeIds],
      taggedWorkflows: [...(active.taggedWorkflows ?? [])],
      taggedDocIds: [...(active.taggedDocIds ?? [])],
      pinnedAgents: [...(active.pinnedAgents ?? [])],
      forkedFromSessionId: active.id,
      createdAt: now,
      updatedAt: now,
    };
    const nextSessions = [...state.chatSessions, forked];
    set({
      chatSessions: nextSessions,
      activeChatSessionId: forked.id,
      chat: forked.messages,
      contextPct: 0,
      modelUsage: emptyUsage(),
    });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
    get().showToast(`Forked chat into "${forked.title}"`, 'success');
  },

  toggleSessionDocTag: (docId) => {
    const state = get();
    const nextSessions = state.chatSessions.map((s) => {
      if (s.id !== state.activeChatSessionId) return s;
      const cur = s.taggedDocIds ?? [];
      const taggedDocIds = cur.includes(docId)
        ? cur.filter((id) => id !== docId)
        : [...cur, docId];
      return { ...s, taggedDocIds, updatedAt: new Date().toISOString() };
    });
    set({ chatSessions: nextSessions });
    if (state.rootPath) {
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
    }
  },

  attachSessionWorktree: async (label) => {
    const state = get();
    if (!state.rootPath) return;
    if (!get().requireTrust(() => void get().attachSessionWorktree(label))) return;
    const active = state.chatSessions.find((s) => s.id === state.activeChatSessionId);
    if (!active) return;
    try {
      const wt = await tauriApi.createGitWorktree(state.rootPath, label || active.title);
      const nextSessions = state.chatSessions.map((s) =>
        s.id === active.id ? { ...s, worktreeId: wt.id, updatedAt: new Date().toISOString() } : s
      );
      set((s) => ({ chatSessions: nextSessions, worktrees: [wt, ...s.worktrees] }));
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
      get().showToast(`Isolated Git worktree ready (${wt.branch})`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  mergeActiveSessionWorktree: async () => {
    const state = get();
    if (!state.rootPath) return;
    const active = state.chatSessions.find((s) => s.id === state.activeChatSessionId);
    if (!active?.worktreeId) return;
    try {
      const count = await tauriApi.mergeGitWorktree(state.rootPath, active.worktreeId);
      await tauriApi.removeGitWorktree(state.rootPath, active.worktreeId).catch(() => {});
      const nextSessions = state.chatSessions.map((s) =>
        s.id === active.id ? { ...s, worktreeId: null, updatedAt: new Date().toISOString() } : s
      );
      set({ chatSessions: nextSessions });
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
      await Promise.all([get().refreshFiles(), get().refreshGitStatus(), get().refreshWorktrees()]);
      get().showToast(`Merged ${count} changed files from worktree into workspace`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  discardActiveSessionWorktree: async () => {
    const state = get();
    if (!state.rootPath) return;
    const active = state.chatSessions.find((s) => s.id === state.activeChatSessionId);
    if (!active?.worktreeId) return;
    try {
      await tauriApi.removeGitWorktree(state.rootPath, active.worktreeId);
      const nextSessions = state.chatSessions.map((s) =>
        s.id === active.id ? { ...s, worktreeId: null, updatedAt: new Date().toISOString() } : s
      );
      set({ chatSessions: nextSessions });
      void tauriApi.persistChatSessions(state.rootPath, nextSessions);
      await get().refreshWorktrees();
      get().showToast('Discarded isolated worktree', 'info');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  refreshRunManifests: async () => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) return;
    try {
      const manifests = await tauriApi.getRunManifests(root);
      set({ runManifests: manifests });
    } catch {
      /* ignore */
    }
  },

  refreshNodeDrift: async () => {
    const { rootPath, graph } = get();
    if (!rootPath || !graph || !isTauriRuntime()) return;
    try {
      const badges = await tauriApi.detectNodeDrift(rootPath, graph);
      const map: Record<string, string[]> = {};
      for (const b of badges) map[b.nodeId] = b.changedFiles;
      set({ nodeDriftBadges: map });
    } catch {
      /* ignore */
    }
  },

  refreshPinnedDocs: async () => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) return;
    try {
      const docs = await tauriApi.getPinnedDocs(root);
      set({ pinnedDocs: docs });
    } catch {
      /* ignore */
    }
  },

  refreshPersonalMemory: async () => {
    if (!isTauriRuntime()) return;
    try {
      const mem = await tauriApi.getPersonalMemory();
      set({ personalMemory: mem });
    } catch {
      /* ignore */
    }
  },

  savePersonalMemory: async (mem) => {
    try {
      const saved = await tauriApi.updatePersonalMemory(mem);
      set({ personalMemory: saved });
      get().showToast('Saved personal memory across projects', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  refreshWorktrees: async () => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) return;
    try {
      const wts = await tauriApi.listGitWorktrees(root);
      set({ worktrees: wts });
    } catch {
      /* ignore */
    }
  },

  refreshDiagnostics: async () => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) return;
    try {
      const items = await tauriApi.getWorkspaceDiagnostics(root);
      set({ diagnostics: items });
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  refreshMissions: async () => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) return;
    try {
      const items = await tauriApi.listWorkspaceMissions(root);
      set({ missions: items });
    } catch {
      /* ignore */
    }
  },

  generateFlowFromPrompt: async (goal, verifyCmd) => {
    const trimmed = goal.trim();
    if (!trimmed) return;
    try {
      const generated = await tauriApi.generateFlowFromGoal(trimmed, verifyCmd || null);
      get().updateGraph(() => generated, true);
      get().showToast(`Generated ${generated.nodes.length}-stage workflow`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  reverseMapRepoToCanvas: async () => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const mapped = await tauriApi.reverseMapRepoToFlow(root);
      get().updateGraph(() => mapped, true);
      get().showToast(`Mapped ${mapped.nodes.length} modules from codebase`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  addFlowFrame: (title = 'Context Frame') => {
    get().updateGraph((prev) => {
      const count = (prev.frames ?? []).length;
      const frame: FlowFrame = {
        id: `frame-${Date.now().toString(36)}`,
        title,
        x: 48 + count * 40,
        y: 48 + count * 30,
        width: 580,
        height: 360,
        accentColor: '#5aa7e8',
        files: [],
        skills: [],
        modelSlot: null,
        localOnly: false,
      };
      return { ...prev, frames: [...(prev.frames ?? []), frame] };
    }, true);
  },

  updateFlowFrame: (frameId, patch) => {
    get().updateGraph((prev) => ({
      ...prev,
      frames: (prev.frames ?? []).map((f) => (f.id === frameId ? { ...f, ...patch } : f)),
    }));
  },

  deleteFlowFrame: (frameId) => {
    get().updateGraph((prev) => ({
      ...prev,
      frames: (prev.frames ?? []).filter((f) => f.id !== frameId),
    }));
  },

  upsertWorkflowVariable: (variable) => {
    const key = variable.key.trim();
    if (!key) return;
    get().updateGraph((prev) => {
      const cur = prev.variables ?? [];
      const exists = cur.some((v) => v.key === key);
      const next = exists
        ? cur.map((v) => (v.key === key ? { ...variable, key } : v))
        : [...cur, { ...variable, key }];
      return { ...prev, variables: next };
    });
  },

  deleteWorkflowVariable: (key) => {
    get().updateGraph((prev) => ({
      ...prev,
      variables: (prev.variables ?? []).filter((v) => v.key !== key),
    }));
  },

  rewindToNodeCheckpoint: async (checkpointId) => {
    const root = get().rootPath;
    if (!root || !checkpointId) return;
    if (!get().requireTrust(() => void get().rewindToNodeCheckpoint(checkpointId))) return;
    try {
      const res = await tauriApi.restoreTurnCheckpoint(root, checkpointId);
      set({ graph: res.graph, spec: res.spec, editorDrafts: {} });
      await Promise.all([get().refreshFiles(), get().refreshGitStatus()]);
      get().showToast(`Rewound workspace to node checkpoint (${res.summary})`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  setArenaOpen: (arenaOpen, mode) =>
    set((s) => ({ arenaOpen, arenaInitialMode: mode ?? s.arenaInitialMode })),

  toggleHeatmap: () => set((s) => ({ heatmapEnabled: !s.heatmapEnabled })),

  setReplayStepIndex: (replayStepIndex) => set({ replayStepIndex }),

  setHighlightedSpecNodeId: (highlightedSpecNodeId) => set({ highlightedSpecNodeId }),

  addRunManifest: (manifest) =>
    set((s) => ({
      runManifests: [manifest, ...s.runManifests.filter((m) => m.runId !== manifest.runId)].slice(0, 40),
    })),

  upsertMissionState: (mission) =>
    set((s) => ({
      missions: [mission, ...s.missions.filter((m) => m.id !== mission.id)],
    })),

  refreshGeneralProjects: async () => {
    if (!isTauriRuntime()) return;
    try {
      const items = await tauriApi.listGeneralProjects();
      set({ generalProjects: items });
    } catch {
      /* ignore */
    }
  },

  createGeneralProject: async (name, description, instructions, iconColor) => {
    if (!isTauriRuntime()) {
      const mock: GeneralProject = {
        id: `proj-${Date.now().toString(36)}`,
        name: name.trim(),
        slug: name.trim().toLowerCase().replace(/\s+/g, '-'),
        path: `~/Projects/${name.trim()}`,
        description,
        instructions,
        iconColor: iconColor ?? '#4ad8ff',
        fileCount: 0,
        pinnedUrls: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      set((s) => ({ generalProjects: [mock, ...s.generalProjects] }));
      return mock;
    }
    try {
      const created = await tauriApi.createGeneralProject(name, description, instructions, iconColor);
      set((s) => ({ generalProjects: [created, ...s.generalProjects] }));
      await tauriApi.trustWorkspace(created.path).catch(() => {});
      get().showToast(`Created project "${created.name}"`, 'success');
      return created;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return null;
    }
  },

  deleteGeneralProject: async (projectId) => {
    if (!isTauriRuntime()) {
      set((s) => ({ generalProjects: s.generalProjects.filter((p) => p.id !== projectId) }));
      return;
    }
    try {
      const next = await tauriApi.deleteGeneralProject(projectId);
      set({ generalProjects: next });
      get().showToast('Deleted project');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  openGeneralProject: async (project) => {
    useLayoutStore.getState().setWorkspaceMode('chat');
    await get().openWorkspaceFolder(project.path);
  },

  refreshAgentPersonas: async () => {
    if (!isTauriRuntime()) return;
    try {
      const items = await tauriApi.listAgentPersonas(get().rootPath);
      set({ agentPersonas: items });
    } catch {
      /* ignore */
    }
  },

  saveAgentPersona: async (scope, persona) => {
    if (!isTauriRuntime()) {
      set((s) => ({
        agentPersonas: [persona, ...s.agentPersonas.filter((p) => p.id !== persona.id)],
      }));
      return;
    }
    try {
      await tauriApi.saveAgentPersona(get().rootPath, scope, persona);
      await get().refreshAgentPersonas();
      get().showToast(`Saved agent "${persona.name}"`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  deleteAgentPersona: async (personaId) => {
    if (!isTauriRuntime()) {
      set((s) => ({ agentPersonas: s.agentPersonas.filter((p) => p.id !== personaId) }));
      return;
    }
    try {
      const next = await tauriApi.deleteAgentPersona(get().rootPath, personaId);
      set({ agentPersonas: next });
      get().showToast('Removed agent');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  refreshCustomTeams: async () => {
    if (!isTauriRuntime()) return;
    try {
      const items = await tauriApi.listCustomTeams(get().rootPath);
      set({ customTeams: items });
    } catch {
      /* ignore */
    }
  },

  saveCustomTeam: async (scope, team) => {
    if (!isTauriRuntime()) {
      const saved: CustomTeam = {
        ...team,
        id: team.id || `team-${Date.now().toString(36)}`,
        scope,
        builtIn: false,
      };
      set((s) => ({
        customTeams: [saved, ...s.customTeams.filter((t) => t.id !== saved.id)],
      }));
      return;
    }
    try {
      await tauriApi.saveCustomTeam(get().rootPath, scope, team);
      await get().refreshCustomTeams();
      get().showToast(`Saved team "${team.name}"`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  deleteCustomTeam: async (teamId) => {
    if (!isTauriRuntime()) {
      set((s) => ({ customTeams: s.customTeams.filter((t) => t.id !== teamId) }));
      return;
    }
    try {
      const next = await tauriApi.deleteCustomTeam(get().rootPath, teamId);
      set({ customTeams: next });
      get().showToast('Removed team');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  setActiveSessionAgent: (agentId) => {
    set((s) => {
      const nextSessions = s.chatSessions.map((sess) =>
        sess.id === s.activeChatSessionId
          ? {
              ...sess,
              activeAgentId: agentId,
              activeTeamId: agentId ? null : sess.activeTeamId,
              selectedAgentIds: agentId ? [agentId] : [],
              selectedTeamIds: agentId ? [] : (sess.selectedTeamIds ?? []),
            }
          : sess
      );
      if (s.rootPath && isTauriRuntime()) {
        void tauriApi.persistChatSessions(s.rootPath, nextSessions);
      }
      return { chatSessions: nextSessions };
    });
  },

  setActiveSessionTeam: (teamId) => {
    set((s) => {
      const nextSessions = s.chatSessions.map((sess) =>
        sess.id === s.activeChatSessionId
          ? {
              ...sess,
              activeTeamId: teamId,
              activeAgentId: teamId ? null : sess.activeAgentId,
              selectedTeamIds: teamId ? [teamId] : [],
              selectedAgentIds: teamId ? [] : (sess.selectedAgentIds ?? []),
            }
          : sess
      );
      if (s.rootPath && isTauriRuntime()) {
        void tauriApi.persistChatSessions(s.rootPath, nextSessions);
      }
      return { chatSessions: nextSessions };
    });
  },

  toggleSessionAgent: (agentId) => {
    set((s) => {
      const nextSessions = s.chatSessions.map((sess) => {
        if (sess.id !== s.activeChatSessionId) return sess;
        const curAgents =
          sess.selectedAgentIds && sess.selectedAgentIds.length > 0
            ? sess.selectedAgentIds
            : sess.activeAgentId
              ? [sess.activeAgentId]
              : [];
        const curTeams =
          sess.selectedTeamIds && sess.selectedTeamIds.length > 0
            ? sess.selectedTeamIds
            : sess.activeTeamId
              ? [sess.activeTeamId]
              : [];
        const exists = curAgents.includes(agentId);
        const nextAgents = exists
          ? curAgents.filter((id) => id !== agentId)
          : [...curAgents, agentId];
        return {
          ...sess,
          selectedAgentIds: nextAgents,
          selectedTeamIds: curTeams,
          activeAgentId: nextAgents.length === 1 && curTeams.length === 0 ? nextAgents[0] : null,
          activeTeamId: curTeams.length === 1 && nextAgents.length === 0 ? curTeams[0] : null,
        };
      });
      if (s.rootPath && isTauriRuntime()) {
        void tauriApi.persistChatSessions(s.rootPath, nextSessions);
      }
      return { chatSessions: nextSessions };
    });
  },

  toggleSessionTeam: (teamId) => {
    set((s) => {
      const nextSessions = s.chatSessions.map((sess) => {
        if (sess.id !== s.activeChatSessionId) return sess;
        const curAgents =
          sess.selectedAgentIds && sess.selectedAgentIds.length > 0
            ? sess.selectedAgentIds
            : sess.activeAgentId
              ? [sess.activeAgentId]
              : [];
        const curTeams =
          sess.selectedTeamIds && sess.selectedTeamIds.length > 0
            ? sess.selectedTeamIds
            : sess.activeTeamId
              ? [sess.activeTeamId]
              : [];
        const exists = curTeams.includes(teamId);
        const nextTeams = exists
          ? curTeams.filter((id) => id !== teamId)
          : [...curTeams, teamId];
        return {
          ...sess,
          selectedAgentIds: curAgents,
          selectedTeamIds: nextTeams,
          activeAgentId: curAgents.length === 1 && nextTeams.length === 0 ? curAgents[0] : null,
          activeTeamId: nextTeams.length === 1 && curAgents.length === 0 ? nextTeams[0] : null,
        };
      });
      if (s.rootPath && isTauriRuntime()) {
        void tauriApi.persistChatSessions(s.rootPath, nextSessions);
      }
      return { chatSessions: nextSessions };
    });
  },

  clearSessionAgentsAndTeams: () => {
    set((s) => {
      const nextSessions = s.chatSessions.map((sess) =>
        sess.id === s.activeChatSessionId
          ? {
              ...sess,
              activeAgentId: null,
              activeTeamId: null,
              selectedAgentIds: [],
              selectedTeamIds: [],
            }
          : sess
      );
      if (s.rootPath && isTauriRuntime()) {
        void tauriApi.persistChatSessions(s.rootPath, nextSessions);
      }
      return { chatSessions: nextSessions };
    });
  },

  setQuotaLimitPrompt: (quotaLimitPrompt) => set({ quotaLimitPrompt }),

  resolveQuotaLimitPrompt: async (resolution) => {
    set({ quotaLimitPrompt: null });
    if (isTauriRuntime()) {
      try {
        await tauriApi.resolveQuotaLimitPrompt(resolution);
      } catch (err) {
        get().showToast(formatIpcError(err), 'error');
      }
    }
    if (resolution.action === 'continue' && resolution.provider && resolution.model) {
      get().showToast(`Continuing on ${resolution.provider} / ${resolution.model}`, 'info');
    } else {
      get().showToast('Paused run with progress saved', 'info');
    }
  },

  refreshSwarmRuns: async () => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) return;
    try {
      const runs = await tauriApi.listSwarmRuns(root);
      set((s) => ({
        swarmRuns: runs,
        activeSwarmId: s.activeSwarmId ?? runs[0]?.id ?? null,
      }));
    } catch {
      /* ignore */
    }
  },

  setActiveSwarmId: (activeSwarmId) => set({ activeSwarmId }),

  launchSwarm: async ({ goal, presetId, personaIds, useWorktrees }) => {
    const root = get().rootPath;
    if (!root) {
      get().showToast('Open a folder or project first', 'error');
      return null;
    }
    if (!get().requireTrust(() => void get().launchSwarm({ goal, presetId, personaIds, useWorktrees }))) {
      return null;
    }
    try {
      const run = await tauriApi.launchSwarmRun({
        folderPath: root,
        goal,
        presetId: presetId ?? null,
        personaIds,
        useWorktrees,
      });
      set((s) => ({
        swarmRuns: [run, ...s.swarmRuns.filter((r) => r.id !== run.id)],
        activeSwarmId: run.id,
      }));
      get().syncSwarmRunToCanvas(run, true);
      useLayoutStore.getState().openPanel('swarm');
      get().showToast(`Team started (${run.tasks.length} agents)`, 'success');
      return run;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return null;
    }
  },

  steerSwarmWorker: async (swarmId, taskId, instruction) => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const updated = await tauriApi.steerSwarmWorker(root, swarmId, taskId, instruction);
      get().handleSwarmUpdated(updated);
      get().showToast('Sent live guidance to agent', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  togglePauseSwarmWorker: async (swarmId, taskId, paused) => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const updated = await tauriApi.togglePauseSwarmWorker(root, swarmId, taskId, paused);
      get().handleSwarmUpdated(updated);
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  hotSwapSwarmWorkerModel: async (swarmId, taskId, provider, model) => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const updated = await tauriApi.hotSwapSwarmWorkerModel(root, swarmId, taskId, provider, model);
      get().handleSwarmUpdated(updated);
      get().showToast(`Switched agent model to ${model}`, 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  stopSwarm: async (swarmId) => {
    try {
      await tauriApi.stopSwarmRun(swarmId);
      get().showToast('Stopped team run');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  deleteSwarm: async (swarmId) => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const next = await tauriApi.deleteSwarmRun(root, swarmId);
      set((s) => ({
        swarmRuns: next,
        activeSwarmId: s.activeSwarmId === swarmId ? (next[0]?.id ?? null) : s.activeSwarmId,
      }));
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  mergeSwarmWorktrees: async (swarmId, verifyCommand) => {
    const root = get().rootPath;
    if (!root) return null;
    try {
      const report = await tauriApi.mergeSwarmWorktrees(root, swarmId, verifyCommand ?? null);
      await Promise.all([get().refreshFiles(), get().refreshGitStatus(), get().refreshWorktrees()]);
      get().showToast(report.summary, report.conflicts.length > 0 ? 'error' : 'success');
      return report;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return null;
    }
  },

  exportSwarmToCanvas: async (swarmId) => {
    const root = get().rootPath;
    if (!root) return;
    try {
      const graph = await tauriApi.exportSwarmToCanvas(root, swarmId);
      get().updateGraph(() => graph, true);
      useLayoutStore.getState().setWorkspaceMode('canvas');
      get().showToast('Sent team plan to Flows', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  syncSwarmRunToCanvas: (run, activate = false) => {
    set((s) => {
      const wfId = `wf-team-${run.id}`;
      const wfName = `Team: ${run.title}`;
      const teamGraph = buildCanvasGraphFromSwarmRun(run, s.agentPersonas);
      const manifest = buildManifestFromSwarmRun(run);
      const nowIso = new Date().toISOString();
      const existing = s.workflows.find((w) => w.id === wfId);
      const nextWf = existing
        ? { ...existing, name: wfName, description: run.goal, graph: teamGraph, updatedAt: nowIso }
        : {
            id: wfId,
            name: wfName,
            description: run.goal,
            createdAt: run.createdAt || nowIso,
            updatedAt: nowIso,
            graph: teamGraph,
          };
      const nextWorkflows = existing
        ? s.workflows.map((w) => (w.id === wfId ? nextWf : w))
        : [nextWf, ...s.workflows];
      const shouldSelect = activate || s.activeWorkflowId === wfId;
      const nextManifests = [
        manifest,
        ...s.runManifests.filter((m) => m.runId !== manifest.runId),
      ].slice(0, 30);
      return {
        workflows: nextWorkflows,
        activeWorkflowId: shouldSelect ? wfId : s.activeWorkflowId,
        graph: shouldSelect ? teamGraph : s.graph,
        spec: shouldSelect ? previewSpecClient(s.folderName || wfName, teamGraph, s.spec?.hash) : s.spec,
        runManifests: nextManifests,
      };
    });
  },

  handleSwarmUpdated: (run) => {
    set((s) => ({
      swarmRuns: [run, ...s.swarmRuns.filter((r) => r.id !== run.id)].slice(0, 30),
    }));
    get().syncSwarmRunToCanvas(run, false);
  },

  openArtifact: (artifact) =>
    set((s) => {
      const existing = s.artifactHistory.filter((a) => a.id !== artifact.id);
      const sameTitleCount = existing.filter((a) => a.title === artifact.title).length;
      const versioned: ChatArtifact = {
        ...artifact,
        version: artifact.version || sameTitleCount + 1,
      };
      return {
        activeArtifact: versioned,
        artifactHistory: [versioned, ...existing].slice(0, 24),
      };
    }),

  closeArtifact: () => set({ activeArtifact: null }),

  setQuickLauncherOpen: (quickLauncherOpen) => set({ quickLauncherOpen }),

  setLiveVoiceOpen: (liveVoiceOpen) => set({ liveVoiceOpen }),

  pushInboxAlert: (alert) =>
    set((s) => ({
      inboxAlerts: [
        {
          ...alert,
          id: `alert-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          timestamp: new Date().toISOString(),
        },
        ...s.inboxAlerts,
      ].slice(0, 20),
    })),

  dismissInboxAlert: (id) =>
    set((s) => ({ inboxAlerts: s.inboxAlerts.filter((a) => a.id !== id) })),

  refreshLspStatus: async () => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) return;
    try {
      const statuses = await tauriApi.getLspStatus(root);
      set({ lspStatuses: statuses });
    } catch {
      /* ignore */
    }
  },

  refreshCodeIndex: async () => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) return;
    try {
      const st = await tauriApi.refreshCodeIndex(root);
      set({ codeIndexStatus: st });
    } catch {
      /* ignore */
    }
  },

  refreshRemoteStatus: async () => {
    if (!isTauriRuntime()) return;
    try {
      const st = await tauriApi.getRemoteCompanionStatus();
      set({ remoteStatus: st });
    } catch {
      /* ignore */
    }
  },

  startRemoteCompanion: async (cfg) => {
    try {
      const st = await tauriApi.startRemoteCompanion(cfg);
      set({ remoteStatus: st });
      await get().updateGlobalConfig({
        remoteCompanion: { ...cfg, enabled: true, token: st.token || cfg.token },
      });
      get().showToast('Phone control started', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  stopRemoteCompanion: async () => {
    try {
      const st = await tauriApi.stopRemoteCompanion();
      set({ remoteStatus: st });
      const prev = get().globalConfig?.remoteCompanion;
      if (prev) {
        await get().updateGlobalConfig({ remoteCompanion: { ...prev, enabled: false } });
      }
      get().showToast('Phone control stopped');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  setDraftOnCanvas: (draftOnCanvas) => set({ draftOnCanvas }),

  setCanvasSubView: (canvasSubView) => set({ canvasSubView }),

  toggleExpandNode: (nodeId) =>
    set((s) => ({
      expandedNodeIds: s.expandedNodeIds.includes(nodeId)
        ? s.expandedNodeIds.filter((id) => id !== nodeId)
        : [...s.expandedNodeIds, nodeId],
    })),

  setCanvasZoom: (canvasZoom) => set({ canvasZoom }),

  handleWirePacketEvent: (packet) =>
    set((s) => ({
      wirePackets: { ...s.wirePackets, [packet.edgeId]: packet },
    })),

  handleFlowDebugStateEvent: (flowDebugState) => set({ flowDebugState }),

  refreshWirePackets: async () => {
    const { rootPath, activeWorkflowId } = get();
    if (!rootPath || !isTauriRuntime()) return;
    try {
      const list = await tauriApi.getWirePackets(rootPath, activeWorkflowId || 'wf-main');
      const map: Record<string, WirePacket> = {};
      for (const p of list) map[p.edgeId] = p;
      set({ wirePackets: map });
    } catch {
      /* ignore */
    }
  },

  saveWirePacketOverride: async (edgeId, payloadJson, pinned) => {
    const { rootPath, activeWorkflowId } = get();
    if (!rootPath) return;
    if (!isTauriRuntime()) {
      set((s) => ({
        wirePackets: {
          ...s.wirePackets,
          [edgeId]: {
            ...(s.wirePackets[edgeId] ?? {
              id: `pkt-${Date.now()}`,
              workflowId: activeWorkflowId,
              edgeId,
              sourceNodeId: '',
              sourcePort: 'out',
              targetNodeId: '',
              targetPort: 'in',
              artifactType: 'json',
              summary: 'Pinned manual packet',
              touchedFiles: [],
              timestamp: new Date().toISOString(),
            }),
            payloadJson,
            pinned,
          },
        },
      }));
      get().showToast(pinned ? 'Wire packet pinned' : 'Wire packet updated', 'success');
      return;
    }
    try {
      const updated = await tauriApi.saveWirePacketOverride(
        rootPath,
        activeWorkflowId || 'wf-main',
        edgeId,
        payloadJson,
        pinned
      );
      set((s) => ({ wirePackets: { ...s.wirePackets, [edgeId]: updated } }));
      get().showToast(pinned ? 'Wire packet pinned' : 'Wire packet updated', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  controlFlowDebug: async (action) => {
    if (!isTauriRuntime()) {
      set((s) => ({
        flowDebugState: {
          ...s.flowDebugState,
          paused: action === 'pause',
          stepMode: action === 'step',
          pausedNodeId: action === 'continue' ? null : s.flowDebugState.pausedNodeId,
        },
      }));
      return;
    }
    try {
      const next = await tauriApi.flowDebugControl(action);
      set({ flowDebugState: next });
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  invalidateFlowCache: async () => {
    const { rootPath, activeWorkflowId } = get();
    if (!rootPath || !isTauriRuntime()) return;
    try {
      await tauriApi.invalidateFlowCache(rootPath, activeWorkflowId || 'wf-main');
      set((s) => ({
        flowDebugState: { ...s.flowDebugState, cachedNodeIds: [] },
      }));
      get().showToast('Cleared cached stage results', 'info');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  checkArchitectureBoundaries: async () => {
    const { rootPath, graph } = get();
    if (!rootPath || !graph) return [];
    if (!isTauriRuntime()) {
      get().showToast('Architecture boundaries verified (0 violations)', 'success');
      return get().architectureViolations;
    }
    try {
      const violations = await tauriApi.checkArchitectureBoundaries(rootPath, graph);
      set({ architectureViolations: violations });
      if (violations.length === 0) {
        get().showToast('Architecture boundaries clean (0 violations)', 'success');
      } else {
        get().showToast(
          `Found ${violations.length} architecture boundary ${violations.length === 1 ? 'violation' : 'violations'}`,
          'error'
        );
      }
      return violations;
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
      return [];
    }
  },

  refreshPinnedFacts: async () => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) return;
    try {
      const pinnedFacts = await tauriApi.listPinnedFacts(root);
      set({ pinnedFacts });
    } catch {
      /* ignore */
    }
  },

  addPinnedFact: async (statement, category, linkedFiles) => {
    const root = get().rootPath;
    if (!root || !statement.trim()) return;
    if (!isTauriRuntime()) {
      const localFact: PinnedFact = {
        id: `fact-${Date.now()}`,
        statement: statement.trim(),
        category: category || 'architecture',
        linkedFiles,
        fileHashes: {},
        stale: false,
        staleReason: null,
        createdAt: new Date().toISOString(),
        author: 'user',
      };
      set((s) => ({ pinnedFacts: [...s.pinnedFacts, localFact] }));
      return;
    }
    try {
      await tauriApi.upsertPinnedFact(root, statement, category, linkedFiles);
      await get().refreshPinnedFacts();
      get().showToast('Pinned architectural fact', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  verifyPinnedFact: async (factId) => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) {
      set((s) => ({
        pinnedFacts: s.pinnedFacts.map((f) =>
          f.id === factId ? { ...f, stale: false, staleReason: null } : f
        ),
      }));
      return;
    }
    try {
      const pinnedFacts = await tauriApi.refreshPinnedFact(root, factId);
      set({ pinnedFacts });
      get().showToast('Fact marked verified against current files', 'success');
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  removePinnedFact: async (factId) => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) {
      set((s) => ({ pinnedFacts: s.pinnedFacts.filter((f) => f.id !== factId) }));
      return;
    }
    try {
      const pinnedFacts = await tauriApi.deletePinnedFact(root, factId);
      set({ pinnedFacts });
    } catch (err) {
      get().showToast(formatIpcError(err), 'error');
    }
  },

  refreshSchemaIssues: async () => {
    const root = get().rootPath;
    if (!root || !isTauriRuntime()) return;
    try {
      const schemaIssues = await tauriApi.checkSchemaBreakingChanges(root);
      set({ schemaIssues });
    } catch {
      /* ignore */
    }
  },

  setMonorepoScope: async (scopePath) => {
    await get().updateProjectConfig({ scopePath });
    get().showToast(
      scopePath ? `Scoped workspace to ${scopePath}` : 'Showing entire workspace',
      'info'
    );
  },
};
});
