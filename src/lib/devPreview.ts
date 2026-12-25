import { useLayoutStore } from '../store/layoutStore';
import { useWorkspaceStore } from '../store/workspaceStore';
import type { ChatSession, FileEntry, ProviderDetection } from '../types/domain';

/*
    Development-only browser preview hydrator (tree-shaken out of production
    bundles via import.meta.env.DEV) used for visual QA of Start Screen,
    Workspace Studio, Clickable Tagged Files, Local AI Setup, and Settings.
*/
export function maybeHydrateDevPreview() {
  if (typeof window === 'undefined' || '__TAURI_INTERNALS__' in window) return;
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('preview');
  if (!mode) return;

  const providers: ProviderDetection[] = [
    {
      id: 'claude',
      name: 'Claude Code CLI',
      shortName: 'Claude',
      kind: 'cli',
      installed: true,
      authenticated: true,
      enabled: true,
      binaryPath: 'claude',
      version: '2.1.298',
      models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
      statusDetail: 'Ready (3 live models from Claude CLI)',
      supportsNativeApproval: true,
      loginCommand: 'claude auth login',
    },
    {
      id: 'antigravity',
      name: 'Antigravity CLI',
      shortName: 'Antigravity',
      kind: 'cli',
      installed: true,
      authenticated: true,
      enabled: true,
      binaryPath: 'agy',
      version: '1.8.2',
      models: ['gemini-4-neon-high', 'gemini-4-carbon-high'],
      statusDetail: 'Ready (2 live models from agy)',
      supportsNativeApproval: true,
      loginCommand: 'agy acp --login',
    },
    {
      id: 'codex',
      name: 'OpenAI Codex CLI',
      shortName: 'Codex',
      kind: 'cli',
      installed: true,
      authenticated: true,
      enabled: true,
      binaryPath: 'codex',
      version: '0.42.0',
      models: ['gpt-6.3-astra', 'gpt-6.2-sol'],
      statusDetail: 'Ready (2 live models from Codex CLI)',
      supportsNativeApproval: false,
      loginCommand: 'codex login',
    },
    {
      id: 'local_ai',
      name: 'Local AI (Offline)',
      shortName: 'LM Studio',
      kind: 'local_ai',
      installed: true,
      authenticated: true,
      enabled: true,
      binaryPath: 'http://127.0.0.1:1234/v1',
      version: 'lmstudio',
      models: ['gemma-4-E2B-it-Q8_0'],
      statusDetail: 'LM Studio ready (1 local model)',
      supportsNativeApproval: true,
      loginCommand: null,
    },
    {
      id: 'direct_api',
      name: 'Direct API (BYOK)',
      shortName: 'Direct API',
      kind: 'direct_api',
      installed: true,
      authenticated: false,
      enabled: false,
      binaryPath: 'Windows Credential Manager',
      version: 'anthropic',
      models: [],
      statusDetail: 'No anthropic API key stored in Credential Manager',
      supportsNativeApproval: true,
      loginCommand: null,
    },
  ];

  const baseGlobal = {
    schemaVersion: '1.0',
    recentFolders: [
      'C:\\Users\\Cresmar Mat-an\\Desktop\\PROJECTS\\GITHUB\\cresmarmat-an\\axonweft',
      'C:\\Users\\Cresmar Mat-an\\Desktop\\PROJECTS\\ROBLOX\\BOMB MAYHEM',
      'C:\\Users\\Cresmar Mat-an\\Documents\\Axonweft',
    ],
    enabledProviders: {
      claude: true,
      antigravity: true,
      codex: true,
      local_ai: true,
      direct_api: false,
    },
    customBinaryPaths: {},
    customClis: [],
    directApiVendor: 'anthropic' as const,
    directApiModel: '',
    directApiBaseUrl: null,
    localAiBackend: 'lmstudio',
    localAiBaseUrl: 'http://127.0.0.1:1234/v1',
    localAiModel: 'gemma-4-E2B-it-Q8_0',
    updateChannel: 'stable',
    autoUpdate: true,
  };

  if (mode === 'start') {
    useWorkspaceStore.setState({
      initialized: true,
      appVersion: '0.1.5',
      globalConfig: baseGlobal,
      providers,
      rootPath: null,
    });
    return;
  }

  const nowIso = new Date().toISOString();
  const yesterdayIso = new Date(Date.now() - 30 * 3600 * 1000).toISOString();
  const sessions: ChatSession[] = [
    {
      id: 'sess-main',
      title: 'Minimal UI Overhaul',
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: [],
      sessionIds: {},
      taggedSkills: [],
      taggedFiles: ['src/App.tsx', 'src-tauri/src/voice.rs'],
      taggedNodeIds: [],
      taggedWorkflows: [],
      pinnedAgents: [],
      contextUsed: 18400,
      contextSize: 200000,
      sessionInputTokens: 14200,
      sessionOutputTokens: 4200,
      sessionCostUsd: 0,
      turns: 3,
      lastProvider: 'claude',
      lastModel: 'claude-sonnet-5-5',
    },
    {
      id: 'sess-local',
      title: 'Local Gemma 4 Agent Setup',
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: [],
      sessionIds: {},
      taggedSkills: [],
      taggedFiles: ['src-tauri/src/backends/local_ai.rs'],
      taggedNodeIds: [],
      taggedWorkflows: [],
      pinnedAgents: [],
      contextUsed: 6200,
      contextSize: 32768,
      sessionInputTokens: 4800,
      sessionOutputTokens: 1400,
      sessionCostUsd: 0,
      turns: 2,
      lastProvider: 'local_ai',
      lastModel: 'gemma-4-E2B-it-Q8_0',
    },
    {
      id: 'sess-voice',
      title: 'Fix Windows Voice Engine',
      createdAt: yesterdayIso,
      updatedAt: yesterdayIso,
      messages: [],
      sessionIds: {},
      taggedSkills: [],
      taggedFiles: [],
      taggedNodeIds: [],
      taggedWorkflows: [],
      pinnedAgents: [],
      contextUsed: 9800,
      contextSize: 200000,
      sessionInputTokens: 7100,
      sessionOutputTokens: 2700,
      sessionCostUsd: 0,
      turns: 4,
      lastProvider: 'claude',
      lastModel: 'claude-opus-5-5',
    },
  ];

  const files: FileEntry[] = [
    { path: 'src', name: 'src', isDir: true, depth: 0, isAxonweft: false },
    { path: 'src/App.tsx', name: 'App.tsx', isDir: false, depth: 1, isAxonweft: false },
    { path: 'src/index.css', name: 'index.css', isDir: false, depth: 1, isAxonweft: false },
    { path: 'src/lib', name: 'lib', isDir: true, depth: 1, isAxonweft: false },
    { path: 'src/lib/appearance.ts', name: 'appearance.ts', isDir: false, depth: 2, isAxonweft: false },
    { path: 'src-tauri', name: 'src-tauri', isDir: true, depth: 0, isAxonweft: false },
    { path: 'src-tauri/src/voice.rs', name: 'voice.rs', isDir: false, depth: 1, isAxonweft: false },
    {
      path: 'src-tauri/src/backends/local_ai.rs',
      name: 'local_ai.rs',
      isDir: false,
      depth: 1,
      isAxonweft: false,
    },
    { path: 'README.md', name: 'README.md', isDir: false, depth: 0, isAxonweft: false },
  ];

  const sampleCode = `import { useEffect } from 'react';
import { DockWorkspace } from './components/dock/DockWorkspace';
import { useWorkspaceStore } from './store/workspaceStore';

/*
    Primary Axonweft studio root: coordinates connected CLIs, local AI
    runtimes, persistent project memory, and live voice dictation.
*/
export function App() {
  const initializeApp = useWorkspaceStore((s) => s.initializeApp);

  useEffect(() => {
    void initializeApp();
  }, [initializeApp]);

  return <DockWorkspace renderPanel={(id) => null} />;
}
`;

  useLayoutStore.getState().applyPreset('default');

  useWorkspaceStore.setState({
    initialized: true,
    appVersion: '0.1.5',
    globalConfig: baseGlobal,
    providers,
    rootPath: 'C:\\Users\\Cresmar Mat-an\\Desktop\\PROJECTS\\GITHUB\\cresmarmat-an\\axonweft',
    folderName: 'axonweft',
    parentPath: 'C:\\Users\\Cresmar Mat-an\\Desktop\\PROJECTS\\GITHUB\\cresmarmat-an',
    trusted: true,
    gitBranch: 'main',
    files,
    chatSessions: sessions,
    activeChatSessionId: 'sess-main',
    chat: [],
    selectedFilePath: 'src/App.tsx',
    openFilePaths: ['src/App.tsx'],
    filePreview: {
      path: 'src/App.tsx',
      content: sampleCode,
      truncated: false,
      byteSize: sampleCode.length,
    },
    editorDrafts: { 'src/App.tsx': sampleCode },
    mediaPreviews: {
      'src/App.tsx': {
        path: 'src/App.tsx',
        name: 'App.tsx',
        isExternal: false,
        mimeType: 'text/typescript',
        kind: 'text',
        byteSize: sampleCode.length,
        base64Data: null,
        textContent: sampleCode,
        truncated: false,
      },
      'src-tauri/src/voice.rs': {
        path: 'src-tauri/src/voice.rs',
        name: 'voice.rs',
        isExternal: false,
        mimeType: 'text/plain',
        kind: 'text',
        byteSize: 280,
        base64Data: null,
        textContent:
          '/* Primary Windows SAPI desktop speech-to-text engine with real-time AudioLevel meter */\npub struct VoiceDictationManager {\n    active: Arc<Mutex<Option<ActiveVoiceSession>>>,\n}\n',
        truncated: false,
      },
    },
    config: {
      schemaVersion: '1.0',
      defaultProvider: 'claude',
      defaultModel: 'claude-sonnet-5-5',
      effort: 'High',
      approvalMode: 'default',
      executionMode: 'dag',
      perNodeRouting: true,
      antigravityTransport: 'acp',
      stripApiKeys: true,
      autoLoadRepoInstructions: true,
      syncSpecFile: true,
      preRunCheckpoint: true,
      verifyLoopEnabled: false,
      verifyCommand: '',
      verifyMaxIterations: 3,
      maxTurns: 25,
      autoCompactPct: 80,
      gitStrategy: 'commit-graph-and-spec',
      denyRules: ['rm -rf /', 'git push --force'],
      allowRules: ['Read(**)', 'Grep(**)'],
      sessionIds: {},
      hooks: [],
      mcpServers: [],
    },
    modelUsage: {
      contextUsed: 18400,
      contextSize: 200000,
      contextPct: 9,
      sessionInputTokens: 14200,
      sessionOutputTokens: 4200,
      sessionCostUsd: 0,
      turns: 3,
      rateLimitStatus: null,
      rateLimitUtilization: null,
      rateLimitResetsAt: null,
      rateLimitType: null,
      fiveHourUtilization: 18,
      fiveHourResetsAt: null,
      weeklyUtilization: 32,
      weeklyResetsAt: null,
      lastProvider: 'claude',
      lastModel: 'claude-sonnet-5-5',
    },
  });
}
