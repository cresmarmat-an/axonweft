export type NodeType = 'node' | 'trigger' | 'decision' | 'action' | 'error' | 'constraint';

export interface NodePort {
  id: string;
  label: string;
  artifactType?: string | null;
}

export interface NodeGuardrails {
  allowedPaths?: string[];
  maxChangedLines?: number | null;
  forbidNewDependencies?: boolean;
  maxLoops?: number | null;
}

export interface FlowFrame {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  accentColor?: string | null;
  files?: string[];
  skills?: string[];
  modelSlot?: string | null;
  provider?: string | null;
  model?: string | null;
  localOnly?: boolean;
  guardrails?: NodeGuardrails | null;
}

export interface WorkflowVariable {
  key: string;
  description?: string;
  defaultValue: string;
  value: string;
}

export type NodeExecutionKind =
  | 'ai'
  | 'gate'
  | 'review'
  | 'race'
  | 'critic'
  | 'foreach'
  | 'fanout'
  | 'subflow';

export type NodeRunState =
  | 'idle'
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'verified'
  | 'failed'
  | 'canceled';

export type ApprovalMode = 'default' | 'acceptEdits' | 'plan' | 'auto';
export type ExecutionMode = 'dag' | 'single-shot';
export type ReasoningEffort = 'Low' | 'Medium' | 'High' | 'XHigh' | 'Max';
export type CustomCliProtocol = 'acp' | 'ndjson' | 'plain';
export type DirectApiVendor = 'anthropic' | 'openai' | 'gemini';
export type HookEvent = 'SessionStart' | 'PreToolUse' | 'PostToolUse' | 'Stop';

export type WorkspaceMode = 'canvas' | 'chat' | 'build' | 'swarm';

export type PanelId =
  | 'canvas'
  | 'chat'
  | 'swarm'
  | 'files'
  | 'editor'
  | 'memory'
  | 'inspector'
  | 'spec'
  | 'terminal'
  | 'browser';

export type ZoneId = 'left' | 'center' | 'right' | 'bottom';
export type ZoneMode = 'tabs' | 'split';

export interface FlowNode {
  id: string;
  type: NodeType;
  title: string;
  tag: string;
  contract: string;
  x: number;
  y: number;
  inputs?: NodePort[];
  outputs?: NodePort[];
  file?: string | null;
  files?: string[];
  notes?: string;
  accentColor?: string | null;
  verifyCommand?: string | null;
  provider?: string | null;
  model?: string | null;
  modelSlot?: string | null;
  executionKind?: NodeExecutionKind | string;
  gateCommand?: string | null;
  gateExpectRegex?: string | null;
  subflowId?: string | null;
  guardrails?: NodeGuardrails | null;
  breakpoint?: boolean;
  raceTargets?: CompareModelTarget[];
  criticProvider?: string | null;
  criticModel?: string | null;
  foreachGlob?: string | null;
  batchSize?: number | null;
  boundFolder?: string | null;
  agentId?: string | null;
  teamId?: string | null;
  runState: NodeRunState;
}

export interface FlowEdge {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
  targetPort: string;
  maxLoops?: number | null;
  condition?: string | null;
}

export interface FlowGraph {
  schemaVersion: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  frames?: FlowFrame[];
  variables?: WorkflowVariable[];
}

export interface CustomCliConfig {
  id: string;
  name: string;
  binary: string;
  argsTemplate: string[];
  statusArgs: string[];
  modelsArgs?: string[];
  envVars?: Record<string, string>;
  promptMode?: 'stdin' | 'arg' | string;
  timeoutSecs?: number | null;
  protocol: CustomCliProtocol;
  models: string[];
  enabled: boolean;
}

export interface CustomApiProviderConfig {
  id: string;
  name: string;
  protocol: DirectApiVendor;
  baseUrl: string;
  defaultModel?: string;
  customModels?: string[];
  customHeaders?: Record<string, string>;
  requiresApiKey: boolean;
  enabled: boolean;
}

export interface ApiProviderTestResult {
  ok: boolean;
  latencyMs: number;
  models: string[];
  message: string;
}

export interface CustomCliTestResult {
  ok: boolean;
  binaryPath?: string | null;
  version?: string | null;
  models: string[];
  message: string;
}

export interface VoiceRecordingResult {
  sampleRate: number;
  durationMs: number;
  pcmBase64: string;
  wavBase64: string;
  peakLevel: number;
}

export interface HookConfig {
  id: string;
  event: HookEvent;
  command: string;
  enabled: boolean;
}

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  args: string[];
  deferred: boolean;
  enabled: boolean;
}

export interface ProjectConfig {
  schemaVersion: string;
  defaultProvider: string;
  defaultModel: string;
  effort: ReasoningEffort;
  approvalMode: ApprovalMode;
  executionMode: ExecutionMode;
  perNodeRouting: boolean;
  antigravityTransport: string;
  stripApiKeys: boolean;
  autoLoadRepoInstructions: boolean;
  syncSpecFile: boolean;
  preRunCheckpoint: boolean;
  verifyLoopEnabled: boolean;
  verifyCommand: string;
  verifyMaxIterations: number;
  maxTurns: number;
  autoCompactPct: number;
  gitStrategy: string;
  denyRules: string[];
  allowRules: string[];
  sessionIds: Record<string, string>;
  hooks: HookConfig[];
  mcpServers: McpServerConfig[];
  disabledSkills?: string[];
  pinnedSkills?: string[];
  scopePath?: string | null;
  accuracyMode?: boolean;
  secondOpinionVerifier?: boolean;
  autoFormatTouched?: boolean;
  strictBugfixTdd?: boolean;
}

export type ThemeId =
  | 'axon'
  | 'obsidian'
  | 'champagne'
  | 'graphite'
  | 'midnight'
  | 'espresso'
  | 'daylight'
  | 'paper';

export type AccentId =
  | 'default'
  | 'cyan'
  | 'champagne'
  | 'indigo'
  | 'sky'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'violet';

export type FontFamilyId =
  | 'space-grotesk'
  | 'inter'
  | 'segoe'
  | 'ibm-plex'
  | 'jetbrains'
  | 'cascadia'
  | 'fira'
  | 'consolas'
  | 'system'
  | 'mono-ui'
  | 'system-mono';
export type UiFontId = FontFamilyId;
export type MonoFontId = FontFamilyId;
export type RadiusPreset = 'sharp' | 'default' | 'rounded';
export type DensityPreset = 'compact' | 'default' | 'comfortable';

export interface AppearanceConfig {
  theme: ThemeId;
  accentColor: AccentId;
  uiFont: UiFontId;
  monoFont: MonoFontId;
  uiFontSize: number;
  editorFontSize: number;
  zoomPct: number;
  borderRadius: RadiusPreset;
  cornerRadiusPx?: number;
  uiDensity: DensityPreset;
  terminalCursorBlink: boolean;
  themeVersion?: number;
}

export type LocalAiBackendId = 'auto' | 'lmstudio' | 'ollama' | 'llamacpp' | 'custom';

export interface RoleSlotBinding {
  providerId: string;
  model: string;
}

export interface RoutingConfig {
  roleSlots: Record<string, RoleSlotBinding>;
  failoverChain: RoleSlotBinding[];
  autoFailoverOnQuota: boolean;
  autoRouteExploreToFast: boolean;
  smartVerifyEscalation: boolean;
}

export interface PrivacyConfig {
  scrubOutboundSecrets: boolean;
  customScrubPatterns: string[];
  airGappedMode: boolean;
}

export interface VoiceConfig {
  whisperModel: string;
  pushToTalkAutoSend: boolean;
  readBackSummaries: boolean;
}

export interface WebhookConfig {
  enabled: boolean;
  url: string;
  notifyOnComplete: boolean;
  notifyOnQuota: boolean;
  notifyOnReviewGate: boolean;
}

export interface PromptTemplate {
  id: string;
  slashName: string;
  title: string;
  body: string;
}

export interface ActionMacro {
  id: string;
  name: string;
  description: string;
  steps: string[];
}

export interface RemoteCompanionConfig {
  enabled: boolean;
  port: number;
  allowLan: boolean;
  token: string;
}

export interface DesktopConfig {
  quickLauncherHotkey: string;
  minimizeToTray: boolean;
  lspEnabled: boolean;
  semanticIndexEnabled: boolean;
  liveVoiceBargeIn: boolean;
}

export interface GlobalConfig {
  schemaVersion: string;
  recentFolders: string[];
  lastOpenFolder?: string | null;
  enabledProviders: Record<string, boolean>;
  customBinaryPaths: Record<string, string>;
  customClis: CustomCliConfig[];
  customApiProviders?: CustomApiProviderConfig[];
  directApiVendor: DirectApiVendor;
  directApiModel: string;
  directApiBaseUrl?: string | null;
  localAiBackend?: LocalAiBackendId | string;
  localAiBaseUrl?: string | null;
  localAiModel?: string;
  updateChannel: string;
  autoUpdate?: boolean;
  layoutJson?: unknown;
  appearance?: AppearanceConfig;
  routing?: RoutingConfig;
  privacy?: PrivacyConfig;
  voice?: VoiceConfig;
  webhook?: WebhookConfig;
  promptTemplates?: PromptTemplate[];
  actionMacros?: ActionMacro[];
  onboardingCompleted?: boolean;
  localAutocompleteEnabled?: boolean;
  localAutocompleteModel?: string;
  remoteCompanion?: RemoteCompanionConfig;
  desktop?: DesktopConfig;
}

export interface LocalAiEndpointStatus {
  id: string;
  name: string;
  baseUrl: string;
  reachable: boolean;
  cliInstalled: boolean;
  cliPath?: string | null;
  runningModels: string[];
  downloadedModels: string[];
  canStart: boolean;
  detail: string;
}

export interface LocalAiActionResult {
  ok: boolean;
  backend: string;
  baseUrl: string;
  models: string[];
  message: string;
}

export interface ProviderDetection {
  id: string;
  name: string;
  shortName: string;
  kind: string;
  installed: boolean;
  authenticated: boolean;
  enabled: boolean;
  binaryPath?: string | null;
  version?: string | null;
  models: string[];
  statusDetail: string;
  supportsNativeApproval: boolean;
  loginCommand?: string | null;
}

export interface ActivityStep {
  kind: string;
  label: string;
  callId?: string | null;
  target?: string | null;
  text?: string | null;
  status: string;
  inputPreview?: string | null;
  lineCount?: number | null;
  provider?: string | null;
  model?: string | null;
}

export interface WorkflowCanvas {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  graph: FlowGraph;
}

export type MemoryTaskStatus = 'pending' | 'in_progress' | 'done';

export interface MemoryTaskItem {
  id: string;
  title: string;
  status: MemoryTaskStatus;
  ownerModel?: string | null;
  linkedFiles?: string[];
  updatedAt: string;
}

export interface MemoryDecision {
  id: string;
  summary: string;
  rationale: string;
  authorModel?: string | null;
  linkedFiles?: string[];
  timestamp: string;
}

export interface MemoryTurnDigest {
  id: string;
  timestamp: string;
  sessionTitle: string;
  provider: string;
  model: string;
  role: string;
  summary: string;
  touchedFiles: string[];
}

export interface ProjectMemory {
  schemaVersion: string;
  overview: string;
  conventions: string[];
  tasks: MemoryTaskItem[];
  decisions: MemoryDecision[];
  recentTurns: MemoryTurnDigest[];
  taggedFiles?: string[];
  updatedAt: string;
}

export interface MemoryNodePosition {
  x: number;
  y: number;
}

export type SubagentRole = 'explore' | 'plan' | 'code' | 'review';

export interface SubagentRunSummary {
  id: string;
  provider: string;
  model: string;
  role: SubagentRole | string;
  task: string;
  status: 'running' | 'completed' | 'failed' | string;
  summary: string;
  outputExcerpt: string;
  touchedFiles: string[];
  durationMs?: number | null;
  agentName?: string | null;
}

export type MediaFileKind = 'markdown' | 'pdf' | 'image' | 'video' | 'audio' | 'text' | 'binary';

export interface MediaFilePayload {
  path: string;
  name: string;
  isExternal: boolean;
  mimeType: string;
  kind: MediaFileKind;
  byteSize: number;
  base64Data?: string | null;
  textContent?: string | null;
  truncated: boolean;
}

export type TurnSegment =
  | { kind: 'thought'; id: string; text: string; provider?: string | null; model?: string | null }
  | { kind: 'tools'; id: string; steps: ActivityStep[]; provider?: string | null; model?: string | null }
  | { kind: 'subagent'; id: string; agent: SubagentRunSummary }
  | { kind: 'text'; id: string; text: string };

export interface TurnInterruption {
  kind: 'quota' | 'power_loss' | 'error' | 'canceled' | string;
  provider: string;
  model: string;
  detail: string;
  resetsAt?: string | null;
  hadPartialOutput?: boolean;
  isFlowRun?: boolean;
}

export interface FlowContinuationState {
  runId: string;
  workflowId: string;
  workflowName: string;
  specHash: string;
  executionMode: ExecutionMode;
  planOnly: boolean;
  status: 'running' | 'paused' | string;
  reasonKind: 'quota' | 'power_loss' | 'error' | 'canceled' | string;
  detail: string;
  provider: string;
  model: string;
  resetsAt?: string | null;
  totalNodes: number;
  completedNodeIds: string[];
  interruptedNodeId?: string | null;
  handoffSummaries: string[];
  verifyAttempt: number;
  checkpointId?: string | null;
  startedAt: string;
  updatedAt: string;
}

export interface VoiceDictationEvent {
  status: 'listening' | 'level' | 'interim' | 'final' | 'stopped' | 'error' | string;
  text?: string | null;
  detail?: string | null;
  level?: number | null;
}

export interface DiffPayload {
  filePath: string;
  unifiedDiff: string;
  status: string;
  requestId?: string | null;
}

export interface ChatAttachment {
  id: string;
  name: string;
  path: string;
  mimeType: string;
  isImage: boolean;
  byteSize: number;
  base64Data?: string | null;
  textExcerpt?: string | null;
}

export interface FlowPatch {
  summary: string;
  replaceAll?: boolean;
  nodesToAdd: FlowNode[];
  edgesToAdd: FlowEdge[];
  status: string;
}

export interface FlowRunStageSummary {
  nodeId: string;
  title: string;
  tag: string;
  provider: string;
  model: string;
  status: NodeRunState | string;
  durationMs?: number | null;
}

export interface FlowRunCardSummary {
  workflowId: string;
  workflowName: string;
  status: string;
  totalDurationMs?: number | null;
  failedNodeId?: string | null;
  stages: FlowRunStageSummary[];
}

export interface ChatMessage {
  id: string;
  timestamp: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  meta?: string | null;
  scopeNodeTitle?: string | null;
  attachments?: ChatAttachment[];
  thinkingText?: string | null;
  activitySummary?: string | null;
  activitySteps: ActivityStep[];
  segments?: TurnSegment[];
  checkpointId?: string | null;
  interrupted?: TurnInterruption | null;
  durationMs?: number | null;
  diff?: DiffPayload | null;
  flowPatch?: FlowPatch | null;
  flowRunCard?: FlowRunCardSummary | null;
  verificationBadge?: string | null;
  clarifyPrompt?: ClarifyPrompt | null;
  impactReport?: ImpactReport | null;
}

export interface TurnRevertResult {
  checkpointId: string;
  graph: FlowGraph;
  workflows?: WorkflowCanvas[];
  activeWorkflowId?: string;
  spec: CompiledSpec;
  restoredFiles: number;
  deletedFiles: number;
  summary: string;
}

export interface RunRecord {
  id: string;
  timestamp: string;
  kind: string;
  status: string;
  specHash: string;
  backendLabel: string;
  nodeCount: number;
  checkpointId?: string | null;
  gitRef?: string | null;
  toolTraces: string[];
  errorMessage?: string | null;
  failedNodeId?: string | null;
}

export interface SnapshotMeta {
  id: string;
  timestamp: string;
  label: string;
  specHash: string;
  nodeCount: number;
  gitRef?: string | null;
}

export interface LintIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  nodeId?: string | null;
}

export interface CompiledNodeSection {
  nodeId: string;
  heading: string;
  startLine: number;
  endLine: number;
  estimatedTokens: number;
}

export interface CompiledSpec {
  markdown: string;
  hash: string;
  estimatedTokens: number;
  lintIssues: LintIssue[];
  orderedNodeIds: string[];
  nodeSections?: CompiledNodeSection[];
}

export interface FileEntry {
  path: string;
  name: string;
  isDir: boolean;
  depth: number;
  isAxonweft: boolean;
}

export interface FilePreview {
  path: string;
  content: string;
  truncated: boolean;
  byteSize: number;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  sessionIds: Record<string, string>;
  taggedSkills: string[];
  taggedFiles: string[];
  taggedNodeIds: string[];
  taggedWorkflows?: string[];
  taggedDocIds?: string[];
  pinnedAgents?: string[];
  activeAgentId?: string | null;
  activeTeamId?: string | null;
  selectedAgentIds?: string[];
  selectedTeamIds?: string[];
  worktreeId?: string | null;
  forkedFromSessionId?: string | null;
  contextUsed: number;
  contextSize: number;
  sessionInputTokens: number;
  sessionOutputTokens: number;
  sessionCostUsd: number;
  turns: number;
  rateLimitStatus?: string | null;
  rateLimitUtilization?: number | null;
  rateLimitResetsAt?: string | null;
  rateLimitType?: string | null;
  fiveHourUtilization?: number | null;
  fiveHourResetsAt?: string | null;
  weeklyUtilization?: number | null;
  weeklyResetsAt?: string | null;
  lastProvider?: string | null;
  lastModel?: string | null;
}

export interface QuotaWindow {
  label: string;
  usedPercent: number;
  resetsAt?: string | null;
  status?: string | null;
}

export interface ProviderQuotaUsage {
  provider: string;
  model: string;
  planTier?: string | null;
  fiveHour?: QuotaWindow | null;
  weekly?: QuotaWindow | null;
  modelWeekly?: QuotaWindow | null;
  note?: string | null;
  fetchedAt: string;
}

export interface SearchMatch {
  path: string;
  line: number;
  preview: string;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  loading: boolean;
  fetchResult: BrowserFetchResult | null;
  nonce: number;
  mode: 'preview' | 'inspector';
  zoomPct?: number;
}

export interface WorkspaceLoadResult {
  rootPath: string;
  name: string;
  parentPath: string;
  trusted: boolean;
  gitBranch?: string | null;
  graph: FlowGraph;
  workflows?: WorkflowCanvas[];
  activeWorkflowId?: string;
  memory?: ProjectMemory;
  config: ProjectConfig;
  chat: ChatMessage[];
  chatSessions?: ChatSession[];
  spec: CompiledSpec;
  runs: RunRecord[];
  snapshots: SnapshotMeta[];
  files: FileEntry[];
  flowContinuation?: FlowContinuationState | null;
}

export interface NodeStateEvent {
  nodeId: string;
  state: NodeRunState;
  progressLabel?: string | null;
}

export interface PlanTaskEntry {
  title: string;
  status: MemoryTaskStatus | string;
}

export type AgentEvent =
  | { type: 'sessionInit'; provider: string; sessionId: string; model: string }
  | { type: 'textDelta'; provider: string; text: string }
  | { type: 'reasoningDelta'; provider: string; text: string }
  | {
      type: 'toolCall';
      provider: string;
      callId: string;
      tool: string;
      target?: string | null;
      input: unknown;
    }
  | {
      type: 'approvalRequest';
      provider: string;
      requestId: string;
      tool: string;
      filePath: string;
      diff: string;
    }
  | { type: 'toolResult'; provider: string; callId: string; output: string; isError: boolean }
  | {
      type: 'usageUpdate';
      provider: string;
      usedTokens: number;
      contextSize: number;
      inputTokens?: number;
      outputTokens?: number;
      costUsd?: number | null;
      rateLimitStatus?: string | null;
      rateLimitUtilization?: number | null;
      rateLimitResetsAt?: string | null;
      rateLimitType?: string | null;
      fiveHourUtilization?: number | null;
      fiveHourResetsAt?: string | null;
      weeklyUtilization?: number | null;
      weeklyResetsAt?: string | null;
    }
  | { type: 'flowPatchProposed'; provider: string; patch: FlowPatch }
  | { type: 'subagentUpdate'; provider: string; agent: SubagentRunSummary }
  | { type: 'planUpdate'; provider: string; entries: PlanTaskEntry[] }
  | {
      type: 'turnComplete';
      provider: string;
      usage?: { inputTokens: number; outputTokens: number } | null;
      status: string;
    }
  | { type: 'error'; provider: string; message: string };

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion?: string | null;
  updateAvailable: boolean;
  releaseUrl?: string | null;
  installerUrl?: string | null;
  installerName?: string | null;
  installerSize?: number | null;
  expectedSha256?: string | null;
  sumsUrl?: string | null;
  releaseNotes?: string | null;
  publishedAt?: string | null;
  message: string;
}

export interface StagedUpdateInfo {
  version: string;
  installerPath: string;
  installerName: string;
  sha256: string;
  releaseUrl?: string | null;
  releaseNotes?: string | null;
}

export interface UpdateProgressEvent {
  stage: 'checking' | 'downloading' | 'verifying' | 'ready' | 'installing' | 'error' | string;
  version: string;
  downloadedBytes: number;
  totalBytes?: number | null;
  percent?: number | null;
  message: string;
}

export interface BackgroundTaskInfo {
  id: string;
  label: string;
  command: string;
  cwd: string;
  status: string;
  exitCode?: number | null;
  startedAt: string;
  logTail: string[];
}

export interface SkillInfo {
  id: string;
  name: string;
  description: string;
  scope: string;
  path: string;
  enabled: boolean;
  removable: boolean;
  body: string;
}

export interface BrowserLink {
  label: string;
  href: string;
}

export interface BrowserFetchResult {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  title: string;
  textExcerpt: string;
  links: BrowserLink[];
  frameBlocked: boolean;
}

export interface McpProbeResult {
  name: string;
  available: boolean;
  resolvedPath?: string | null;
  detail: string;
}

export interface GitFileChange {
  path: string;
  code: string;
  staged: boolean;
  untracked: boolean;
}

export interface GitWorkspaceStatus {
  isRepo: boolean;
  branch?: string | null;
  changes: GitFileChange[];
}

export interface ModelUsageStats {
  contextUsed: number;
  contextSize: number;
  contextPct: number;
  sessionInputTokens: number;
  sessionOutputTokens: number;
  sessionCostUsd: number;
  turns: number;
  rateLimitStatus: string | null;
  rateLimitUtilization: number | null;
  rateLimitResetsAt: string | null;
  rateLimitType: string | null;
  fiveHourUtilization: number | null;
  fiveHourResetsAt: string | null;
  weeklyUtilization: number | null;
  weeklyResetsAt: string | null;
  lastProvider: string | null;
  lastModel: string | null;
}

export interface NodeManifestEntry {
  nodeId: string;
  title: string;
  executionKind: string;
  provider: string;
  model: string;
  status: string;
  durationMs: number;
  estimatedTokens: number;
  estimatedCostUsd: number;
  checkpointId?: string | null;
  verifyExitCode?: number | null;
  touchedFiles: string[];
  outputExcerpt: string;
  handoffJson?: unknown;
  guardrailViolations: string[];
}

export interface RunManifest {
  runId: string;
  workflowId: string;
  workflowName: string;
  startedAt: string;
  completedAt: string;
  specHash: string;
  gitHeadBefore?: string | null;
  gitHeadAfter?: string | null;
  status: string;
  totalDurationMs: number;
  totalEstimatedTokens: number;
  totalEstimatedCostUsd: number;
  nodes: NodeManifestEntry[];
  manifestSha256: string;
}

export interface WorktreeInfo {
  id: string;
  label: string;
  path: string;
  branch: string;
  createdAt: string;
  changedFiles: string[];
}

export interface CompareModelTarget {
  provider: string;
  model: string;
  label?: string | null;
}

export interface CompareModelResult {
  provider: string;
  model: string;
  label: string;
  worktreeId?: string | null;
  status: string;
  output: string;
  diff: string;
  touchedFiles: string[];
  verifyPassed?: boolean | null;
  verifyOutput?: string | null;
  durationMs: number;
  estimatedTokens: number;
  estimatedCostUsd: number;
}

export interface CompareArenaResult {
  id: string;
  prompt: string;
  verifyCommand?: string | null;
  results: CompareModelResult[];
}

export interface JuryModelAnswer {
  provider: string;
  model: string;
  response: string;
  durationMs: number;
  status: string;
}

export interface JuryResult {
  prompt: string;
  answers: JuryModelAnswer[];
  synthesis: string;
}

export interface AdversarialRound {
  round: number;
  builderSummary: string;
  breakerFindings: string;
  issuesFound: boolean;
  verifyPassed?: boolean | null;
}

export interface AdversarialResult {
  builderLabel: string;
  breakerLabel: string;
  status: string;
  rounds: AdversarialRound[];
}

export interface PersonalMemory {
  codingStyle: string;
  preferredStack: string[];
  commitConventions: string;
  globalRules: string[];
  updatedAt: string;
}

export interface PinnedDoc {
  id: string;
  title: string;
  url: string;
  byteSize: number;
  updatedAt: string;
  excerpt: string;
}

export interface CodeSymbol {
  name: string;
  kind: string;
  file: string;
  line: number;
  signature: string;
}

export interface WorkspaceDiagnostic {
  tool: string;
  severity: string;
  file: string;
  line: number;
  col: number;
  message: string;
}

export interface LocalModelRecommendation {
  name: string;
  ollamaTag: string;
  role: string;
  minVramGb: number;
  sizeLabel: string;
  fitsHardware: boolean;
  reason: string;
}

export interface SystemHardwareInfo {
  cpuName: string;
  cpuCores: number;
  totalRamGb: number;
  gpuName?: string | null;
  gpuVramGb?: number | null;
  recommendations: LocalModelRecommendation[];
}

export interface TelemetryRecord {
  timestamp: string;
  workspace: string;
  provider: string;
  model: string;
  kind: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  estimatedCostUsd: number;
  success: boolean;
}

export interface TelemetryProviderRollup {
  provider: string;
  runs: number;
  tokens: number;
  estimatedCostUsd: number;
  avgDurationMs: number;
}

export interface TelemetrySummary {
  totalRuns: number;
  totalTokens: number;
  totalEstimatedCostUsd: number;
  successRatePct: number;
  byProvider: TelemetryProviderRollup[];
  recent: TelemetryRecord[];
}

export interface TimelineEntry {
  id: string;
  timestamp: string;
  label: string;
  fileCount: number;
  totalBytes: number;
}

export interface DependencyAuditIssue {
  ecosystem: string;
  package: string;
  version: string;
  severity: string;
  message: string;
}

export interface HttpPlaygroundRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string | null;
}

export interface HttpPlaygroundResponse {
  status: number;
  durationMs: number;
  headers: Record<string, string>;
  body: string;
  contentType: string;
}

export interface EnvCheckEntry {
  key: string;
  inEnv: boolean;
  inExample: boolean;
  maskedValue?: string | null;
  status: string;
}

export interface SqliteTableSummary {
  name: string;
  columns: string[];
  rowCount?: number | null;
}

export interface SqliteQueryResult {
  columns: string[];
  rows: string[][];
  truncated: boolean;
}

export interface GitBranchInfo {
  name: string;
  isCurrent: boolean;
  upstream?: string | null;
}

export interface GitPrInfo {
  number: number;
  title: string;
  author: string;
  state: string;
  url: string;
  diff: string;
}

export interface GraphDiffNodeChange {
  nodeId: string;
  title: string;
  change: string;
  details: string[];
}

export interface GraphDiffSummary {
  addedNodes: number;
  removedNodes: number;
  modifiedNodes: number;
  addedEdges: number;
  removedEdges: number;
  changes: GraphDiffNodeChange[];
}

export interface NodeDriftBadge {
  nodeId: string;
  changedFiles: string[];
}

export interface MissionRecord {
  id: string;
  title: string;
  prompt: string;
  provider: string;
  model: string;
  useWorktree: boolean;
  worktreeId?: string | null;
  verifyCommand?: string | null;
  maxTurns: number;
  maxMinutes: number;
  status: string;
  summary: string;
  schedule?: string;
  enabled?: boolean;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WslDistroInfo {
  name: string;
  uncRoot: string;
  isDefault: boolean;
}

export interface AgentPersona {
  id: string;
  name: string;
  role: string;
  color: string;
  description: string;
  systemPrompt: string;
  roleSlot?: string | null;
  providerId?: string | null;
  model?: string | null;
  readOnly: boolean;
  allowedPaths: string[];
  pinnedSkills: string[];
  verifyCommand?: string | null;
  scope?: 'global' | 'project' | string | null;
  builtIn: boolean;
}

export interface CustomTeam {
  id: string;
  name: string;
  description: string;
  color: string;
  agentIds: string[];
  sharedInstructions: string;
  defaultProvider?: string | null;
  defaultModel?: string | null;
  useWorktrees: boolean;
  verifyCommand?: string | null;
  scope: 'global' | 'project' | string;
  builtIn: boolean;
}

export interface QuotaLimitPromptPayload {
  requestId: string;
  source: 'chat' | 'canvas' | 'team' | string;
  agentName?: string | null;
  nodeId?: string | null;
  nodeTitle?: string | null;
  swarmId?: string | null;
  taskId?: string | null;
  provider: string;
  model: string;
  detail: string;
  resetsAt?: string | null;
  handoffSummary: string;
  touchedFiles: string[];
}

export interface QuotaLimitResolution {
  requestId: string;
  action: 'continue' | 'pause';
  provider?: string | null;
  model?: string | null;
  applyToRestOfRun: boolean;
  steeringNote?: string | null;
}

export interface SwarmTask {
  id: string;
  title: string;
  description: string;
  personaId: string;
  workerName: string;
  status: string;
  provider: string;
  model: string;
  worktreeId?: string | null;
  worktreePath?: string | null;
  branchName?: string | null;
  paused: boolean;
  steeringQueue: string[];
  outputSummary: string;
  touchedFiles: string[];
  diffStat: string;
  tokensUsed: number;
  durationMs: number;
  startedAt: string;
  updatedAt: string;
}

export interface SwarmMessage {
  id: string;
  timestamp: string;
  fromAgent: string;
  toAgent?: string | null;
  kind: string;
  content: string;
}

export interface SwarmRun {
  id: string;
  title: string;
  goal: string;
  presetId?: string | null;
  status: string;
  useWorktrees: boolean;
  coordinatorProvider: string;
  coordinatorModel: string;
  tasks: SwarmTask[];
  messages: SwarmMessage[];
  mergeSummary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SwarmMergeReport {
  swarmId: string;
  mergedBranches: string[];
  conflicts: string[];
  verifyPassed?: boolean | null;
  verifyOutput: string;
  summary: string;
}

export interface GeneralProject {
  id: string;
  name: string;
  slug: string;
  path: string;
  description: string;
  instructions: string;
  iconColor: string;
  fileCount: number;
  pinnedUrls: string[];
  createdAt: string;
  updatedAt: string;
}

export interface DesktopWindowInfo {
  pid: number;
  title: string;
  processName: string;
}

export interface DesktopContextSnapshot {
  windowTitle?: string | null;
  processName?: string | null;
  clipboardText?: string | null;
  screenshotBase64?: string | null;
}

export interface LspServerStatus {
  language: string;
  binary: string;
  available: boolean;
  running: boolean;
  diagnosticCount: number;
  detail: string;
}

export interface LspHoverInfo {
  file: string;
  line: number;
  col: number;
  contents: string;
}

export interface SemanticCodeChunk {
  file: string;
  symbol: string;
  kind: string;
  startLine: number;
  endLine: number;
  score: number;
  snippet: string;
}

export interface CodeIndexStatus {
  indexedFiles: number;
  totalChunks: number;
  updatedAt: string;
}

export interface RemoteCompanionStatus {
  running: boolean;
  url?: string | null;
  lanUrl?: string | null;
  token: string;
  activeWorkspace?: string | null;
  pendingApprovals: number;
  activeSwarms: number;
}

export interface ChatArtifact {
  id: string;
  messageId: string;
  title: string;
  kind: 'html' | 'svg' | 'mermaid' | 'markdown' | 'code';
  language: string;
  content: string;
  version: number;
  createdAt: string;
}

export interface InboxAlert {
  id: string;
  kind: 'swarm' | 'automation' | 'approval' | 'info';
  title: string;
  timestamp: string;
  swarmId?: string;
  missionId?: string;
}

export interface WirePacket {
  id: string;
  workflowId: string;
  edgeId: string;
  sourceNodeId: string;
  sourcePort: string;
  targetNodeId: string;
  targetPort: string;
  artifactType: string;
  summary: string;
  payloadJson: string;
  touchedFiles: string[];
  pinned: boolean;
  timestamp: string;
}

export interface FlowDebugState {
  paused: boolean;
  pausedNodeId?: string | null;
  stepMode: boolean;
  cachedNodeIds: string[];
}

export interface PinnedFact {
  id: string;
  statement: string;
  category: string;
  linkedFiles: string[];
  fileHashes: Record<string, string>;
  stale: boolean;
  staleReason?: string | null;
  createdAt: string;
  author: string;
}

export interface ArchitectureViolation {
  edgeHint: string;
  fromNodeId: string;
  fromFolder: string;
  toNodeId: string;
  toFolder: string;
  offendingFile: string;
  line: number;
  importStmt: string;
}

export interface ImpactReport {
  targetFiles: string[];
  directDependents: string[];
  relatedTests: string[];
  exportedSymbols: string[];
  recentBlame: string[];
  riskLevel: 'low' | 'medium' | 'high' | string;
}

export interface SchemaSafetyIssue {
  file: string;
  severity: 'high' | 'medium' | 'low' | string;
  kind: string;
  detail: string;
  line?: number | null;
}

export interface ClarifyOption {
  id: string;
  label: string;
  description: string;
}

export interface ClarifyPrompt {
  question: string;
  options: ClarifyOption[];
  answered?: string | null;
}
