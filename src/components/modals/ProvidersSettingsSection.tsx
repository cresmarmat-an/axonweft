import { useEffect, useState, type ReactNode } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { handleHorizontalWheel } from '../../lib/horizontalScroll';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type {
  ApiProviderTestResult,
  CustomApiProviderConfig,
  CustomCliConfig,
  CustomCliProtocol,
  CustomCliTestResult,
  DirectApiVendor,
  LocalAiEndpointStatus,
} from '../../types/domain';
import { ProviderIcon } from '../ui/ProviderIcon';

type ProviderCategory = 'all' | 'cli' | 'local' | 'api' | 'custom_cli';

interface ApiPreset {
  id: string;
  label: string;
  name: string;
  protocol: DirectApiVendor;
  baseUrl: string;
  requiresApiKey: boolean;
  keyHint: string;
  defaultModels?: string[];
}

const API_PROVIDER_PRESETS: ApiPreset[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    name: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresApiKey: true,
    keyHint: 'sk-or-v1-...',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    name: 'Anthropic API',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    requiresApiKey: true,
    keyHint: 'sk-ant-...',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    name: 'OpenAI API',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    requiresApiKey: true,
    keyHint: 'sk-...',
  },
  {
    id: 'gemini',
    label: 'Gemini API',
    name: 'Google Gemini API',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresApiKey: true,
    keyHint: 'AIza...',
  },
  {
    id: 'groq',
    label: 'Groq',
    name: 'Groq',
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    requiresApiKey: true,
    keyHint: 'gsk_...',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    name: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    requiresApiKey: true,
    keyHint: 'sk-...',
  },
  {
    id: 'xai',
    label: 'xAI Grok',
    name: 'xAI (Grok)',
    protocol: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    requiresApiKey: true,
    keyHint: 'xai-...',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    name: 'Mistral AI',
    protocol: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    requiresApiKey: true,
    keyHint: 'API key...',
  },
  {
    id: 'together',
    label: 'Together',
    name: 'Together AI',
    protocol: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    requiresApiKey: true,
    keyHint: 'API key...',
  },
  {
    id: 'fireworks',
    label: 'Fireworks',
    name: 'Fireworks AI',
    protocol: 'openai',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    requiresApiKey: true,
    keyHint: 'fw_...',
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    name: 'Perplexity',
    protocol: 'openai',
    baseUrl: 'https://api.perplexity.ai',
    requiresApiKey: true,
    keyHint: 'pplx-...',
    defaultModels: ['sonar-pro', 'sonar', 'sonar-reasoning-pro'],
  },
  {
    id: 'github',
    label: 'GitHub Models',
    name: 'GitHub Models',
    protocol: 'openai',
    baseUrl: 'https://models.inference.ai.azure.com',
    requiresApiKey: true,
    keyHint: 'ghp_... or github_pat_...',
  },
  {
    id: 'custom',
    label: 'Custom Endpoint',
    name: 'Custom API',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:4000/v1',
    requiresApiKey: false,
    keyHint: 'Optional API key...',
  },
];

interface CliTemplate {
  label: string;
  name: string;
  binary: string;
  protocol: CustomCliProtocol;
  args: string;
  modelsArgs: string;
  promptMode: 'stdin' | 'arg';
  models: string;
}

const CLI_TEMPLATES: CliTemplate[] = [
  {
    label: 'Aider',
    name: 'Aider CLI',
    binary: 'aider',
    protocol: 'plain',
    args: '--yes-always --no-stream --model {model} --message {prompt}',
    modelsArgs: '--list-models',
    promptMode: 'arg',
    models: 'default',
  },
  {
    label: 'Goose',
    name: 'Goose CLI',
    binary: 'goose',
    protocol: 'plain',
    args: 'run --text {prompt}',
    modelsArgs: '',
    promptMode: 'arg',
    models: 'default',
  },
  {
    label: 'Qwen Code',
    name: 'Qwen Code CLI',
    binary: 'qwen',
    protocol: 'plain',
    args: '--model {model} -p {prompt}',
    modelsArgs: 'models',
    promptMode: 'arg',
    models: 'default',
  },
  {
    label: 'ACP Agent',
    name: 'Custom ACP Agent',
    binary: '',
    protocol: 'acp',
    args: '--acp --model {model}',
    modelsArgs: 'models',
    promptMode: 'stdin',
    models: 'default',
  },
  {
    label: 'Custom Binary',
    name: '',
    binary: '',
    protocol: 'ndjson',
    args: '--model {model}',
    modelsArgs: '',
    promptMode: 'stdin',
    models: 'default',
  },
];

const LOCAL_URL_PRESETS = [
  { label: 'LM Studio :1234', url: 'http://127.0.0.1:1234/v1' },
  { label: 'Ollama :11434', url: 'http://127.0.0.1:11434/v1' },
  { label: 'llama.cpp :8080', url: 'http://127.0.0.1:8080/v1' },
  { label: 'vLLM :8000', url: 'http://127.0.0.1:8000/v1' },
  { label: 'Jan :1337', url: 'http://127.0.0.1:1337/v1' },
];

function parseHeadersText(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key && val) out[key] = val;
  }
  return out;
}

function formatHeadersText(headers?: Record<string, string>): string {
  if (!headers) return '';
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

function parseEnvText(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function formatEnvText(env?: Record<string, string>): string {
  if (!env) return '';
  return Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

interface ProvidersSettingsSectionProps {
  renderSwitch: (checked: boolean, onChange: (next: boolean) => void, title?: string) => ReactNode;
  onCloseSettings: () => void;
}

export function ProvidersSettingsSection({
  renderSwitch,
  onCloseSettings,
}: ProvidersSettingsSectionProps) {
  const providers = useWorkspaceStore((s) => s.providers);
  const detecting = useWorkspaceStore((s) => s.detectingProviders);
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const config = useWorkspaceStore((s) => s.config);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const refreshProviders = useWorkspaceStore((s) => s.refreshProviders);
  const refreshSingleProvider = useWorkspaceStore((s) => s.refreshSingleProvider);
  const updateGlobalConfig = useWorkspaceStore((s) => s.updateGlobalConfig);
  const updateProjectConfig = useWorkspaceStore((s) => s.updateProjectConfig);
  const queueTerminalCommand = useWorkspaceStore((s) => s.queueTerminalCommand);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const [category, setCategory] = useState<ProviderCategory>('all');
  const [expandedProvider, setExpandedProvider] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  /* Local AI state */
  const [localEndpoints, setLocalEndpoints] = useState<LocalAiEndpointStatus[]>([]);
  const [loadingLocal, setLoadingLocal] = useState(false);
  const [startingLocalId, setStartingLocalId] = useState<string | null>(null);
  const [customLocalUrl, setCustomLocalUrl] = useState(globalConfig?.localAiBaseUrl ?? '');
  const [localStatusNote, setLocalStatusNote] = useState<string | null>(null);

  /* Easy + Advanced API Provider wizard state */
  const [showApiWizard, setShowApiWizard] = useState(false);
  const [editingApiId, setEditingApiId] = useState<string | null>(null);
  const [apiPresetId, setApiPresetId] = useState<string>('openrouter');
  const [apiName, setApiName] = useState('OpenRouter');
  const [apiProtocol, setApiProtocol] = useState<DirectApiVendor>('openai');
  const [apiBaseUrl, setApiBaseUrl] = useState('https://openrouter.ai/api/v1');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiShowKey, setApiShowKey] = useState(false);
  const [apiRequiresKey, setApiRequiresKey] = useState(true);
  const [apiCustomModels, setApiCustomModels] = useState('');
  const [apiHeadersText, setApiHeadersText] = useState('');
  const [apiShowAdvanced, setApiShowAdvanced] = useState(false);
  const [apiTesting, setApiTesting] = useState(false);
  const [apiTestResult, setApiTestResult] = useState<ApiProviderTestResult | null>(null);

  /* Easy + Advanced Custom CLI wizard state */
  const [showCliWizard, setShowCliWizard] = useState(false);
  const [editingCliId, setEditingCliId] = useState<string | null>(null);
  const [cliName, setCliName] = useState('');
  const [cliBin, setCliBin] = useState('');
  const [cliProto, setCliProto] = useState<CustomCliProtocol>('plain');
  const [cliArgs, setCliArgs] = useState('--model {model}');
  const [cliModelsArgs, setCliModelsArgs] = useState('');
  const [cliModels, setCliModels] = useState('default');
  const [cliPromptMode, setCliPromptMode] = useState<'stdin' | 'arg'>('stdin');
  const [cliTimeoutSecs, setCliTimeoutSecs] = useState('14');
  const [cliEnvText, setCliEnvText] = useState('');
  const [cliShowAdvanced, setCliShowAdvanced] = useState(false);
  const [cliTesting, setCliTesting] = useState(false);
  const [cliTestResult, setCliTestResult] = useState<CustomCliTestResult | null>(null);

  /* Legacy direct_api / per-provider inline key update state */
  const [inlineKeyDrafts, setInlineKeyDrafts] = useState<Record<string, string>>({});
  const [inlineShowKey, setInlineShowKey] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setCustomLocalUrl(globalConfig?.localAiBaseUrl ?? '');
  }, [globalConfig?.localAiBaseUrl]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
      setLocalEndpoints([
        {
          id: 'lmstudio',
          name: 'LM Studio',
          baseUrl: 'http://127.0.0.1:1234/v1',
          reachable: false,
          cliInstalled: true,
          cliPath: 'lms',
          runningModels: [],
          downloadedModels: ['gemma-4-E2B-it-Q8_0'],
          canStart: true,
          detail: 'Installed (1 GGUF model on disk; click Start Server)',
        },
        {
          id: 'ollama',
          name: 'Ollama',
          baseUrl: 'http://127.0.0.1:11434/v1',
          reachable: false,
          cliInstalled: false,
          cliPath: null,
          runningModels: [],
          downloadedModels: [],
          canStart: false,
          detail: 'Install from ollama.com for 1-click local models',
        },
        {
          id: 'llamacpp',
          name: 'llama.cpp Server',
          baseUrl: 'http://127.0.0.1:8080/v1',
          reachable: false,
          cliInstalled: false,
          cliPath: null,
          runningModels: [],
          downloadedModels: [],
          canStart: false,
          detail: 'Run llama-server --port 8080',
        },
      ]);
      return;
    }
    let active = true;
    setLoadingLocal(true);
    void tauriApi
      .discoverLocalAi()
      .then((list) => {
        if (active) setLocalEndpoints(list);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingLocal(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshLocalEndpoints = async () => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
    setLoadingLocal(true);
    try {
      const list = await tauriApi.discoverLocalAi();
      setLocalEndpoints(list);
    } catch {
      /* ignore probe errors */
    } finally {
      setLoadingLocal(false);
    }
  };

  const handleStartOrTestLocal = async (backendId: string, urlOverride?: string) => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
      showToast('Local server controls run inside the Axonweft desktop app.', 'info');
      return;
    }
    setStartingLocalId(backendId);
    setLocalStatusNote(null);
    try {
      const res = await tauriApi.startLocalAiServer(backendId, urlOverride ?? null);
      setLocalStatusNote(res.message);
      if (globalConfig) {
        await updateGlobalConfig({
          localAiBackend: backendId,
          localAiBaseUrl: urlOverride?.trim() || null,
          enabledProviders: { ...globalConfig.enabledProviders, local_ai: true },
        });
      }
      await Promise.all([refreshLocalEndpoints(), refreshSingleProvider('local_ai')]);
      showToast(res.message, res.ok ? 'success' : 'info');
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    } finally {
      setStartingLocalId(null);
    }
  };

  const handleRefreshSingle = async (providerId: string) => {
    setRefreshingId(providerId);
    try {
      await refreshSingleProvider(providerId);
    } finally {
      setRefreshingId(null);
    }
  };

  const toggleProviderEnabled = async (providerId: string, nextVal: boolean) => {
    if (!globalConfig) return;
    if (globalConfig.customClis.some((c) => c.id === providerId)) {
      await updateGlobalConfig({
        customClis: globalConfig.customClis.map((c) =>
          c.id === providerId ? { ...c, enabled: nextVal } : c
        ),
      });
    } else if ((globalConfig.customApiProviders ?? []).some((a) => a.id === providerId)) {
      await updateGlobalConfig({
        customApiProviders: (globalConfig.customApiProviders ?? []).map((a) =>
          a.id === providerId ? { ...a, enabled: nextVal } : a
        ),
      });
    } else {
      await updateGlobalConfig({
        enabledProviders: { ...globalConfig.enabledProviders, [providerId]: nextVal },
      });
    }
    await refreshSingleProvider(providerId);
  };

  const selectApiPreset = (preset: ApiPreset) => {
    setApiPresetId(preset.id);
    setApiName(preset.name);
    setApiProtocol(preset.protocol);
    setApiBaseUrl(preset.baseUrl);
    setApiRequiresKey(preset.requiresApiKey);
    setApiCustomModels((preset.defaultModels ?? []).join(', '));
    setApiTestResult(null);
    if (preset.id === 'custom') {
      setApiShowAdvanced(true);
    }
  };

  const openNewApiWizard = () => {
    setEditingApiId(null);
    selectApiPreset(API_PROVIDER_PRESETS[0]);
    setApiKeyInput('');
    setApiHeadersText('');
    setApiShowAdvanced(false);
    setApiTestResult(null);
    setShowCliWizard(false);
    setShowApiWizard(true);
  };

  const openEditApiWizard = (cfg: CustomApiProviderConfig) => {
    setEditingApiId(cfg.id);
    setApiPresetId('custom');
    setApiName(cfg.name);
    setApiProtocol(cfg.protocol);
    setApiBaseUrl(cfg.baseUrl);
    setApiRequiresKey(cfg.requiresApiKey);
    setApiCustomModels((cfg.customModels ?? []).join(', '));
    setApiHeadersText(formatHeadersText(cfg.customHeaders));
    setApiKeyInput('');
    setApiShowAdvanced(true);
    setApiTestResult(null);
    setShowCliWizard(false);
    setShowApiWizard(true);
  };

  const buildApiDraftConfig = (): CustomApiProviderConfig => {
    const id = editingApiId ?? `api-${apiPresetId}-${Date.now().toString(36)}`;
    const parsedModels = apiCustomModels
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      id,
      name: apiName.trim() || 'Custom API',
      protocol: apiProtocol,
      baseUrl: apiBaseUrl.trim(),
      defaultModel: parsedModels[0] ?? '',
      customModels: parsedModels,
      customHeaders: parseHeadersText(apiHeadersText),
      requiresApiKey: apiRequiresKey,
      enabled: true,
    };
  };

  const handleTestApiWizard = async () => {
    if (!apiBaseUrl.trim()) {
      showToast('Enter a Base URL first.', 'error');
      return;
    }
    setApiTesting(true);
    setApiTestResult(null);
    try {
      const draft = buildApiDraftConfig();
      const res = await tauriApi.testApiProvider(draft, apiKeyInput.trim() || null);
      setApiTestResult(res);
    } catch (err) {
      setApiTestResult({
        ok: false,
        latencyMs: 0,
        models: [],
        message: formatIpcError(err),
      });
    } finally {
      setApiTesting(false);
    }
  };

  const handleSaveApiWizard = async () => {
    if (!globalConfig) return;
    if (!apiName.trim() || !apiBaseUrl.trim()) {
      showToast('Provider name and Base URL are required.', 'error');
      return;
    }
    const draft = buildApiDraftConfig();
    try {
      if (apiKeyInput.trim()) {
        await tauriApi.setDirectApiKey(draft.id, apiKeyInput.trim());
      }
      const existing = globalConfig.customApiProviders ?? [];
      const nextList = editingApiId
        ? existing.map((item) => (item.id === editingApiId ? draft : item))
        : [...existing, draft];
      await updateGlobalConfig({ customApiProviders: nextList });
      setShowApiWizard(false);
      setEditingApiId(null);
      setApiKeyInput('');
      setApiTestResult(null);
      await refreshSingleProvider(draft.id);
      showToast(`Connected ${draft.name}`, 'success');
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const applyCliTemplate = (tpl: CliTemplate) => {
    setCliName(tpl.name);
    setCliBin(tpl.binary);
    setCliProto(tpl.protocol);
    setCliArgs(tpl.args);
    setCliModelsArgs(tpl.modelsArgs);
    setCliPromptMode(tpl.promptMode);
    setCliModels(tpl.models);
    setCliTestResult(null);
  };

  const openNewCliWizard = () => {
    setEditingCliId(null);
    applyCliTemplate(CLI_TEMPLATES[0]);
    setCliTimeoutSecs('14');
    setCliEnvText('');
    setCliShowAdvanced(false);
    setShowApiWizard(false);
    setShowCliWizard(true);
  };

  const openEditCliWizard = (cfg: CustomCliConfig) => {
    setEditingCliId(cfg.id);
    setCliName(cfg.name);
    setCliBin(cfg.binary);
    setCliProto(cfg.protocol);
    setCliArgs(cfg.argsTemplate.join(' '));
    setCliModelsArgs((cfg.modelsArgs ?? []).join(' '));
    setCliModels(cfg.models.join(', '));
    setCliPromptMode(cfg.promptMode === 'arg' ? 'arg' : 'stdin');
    setCliTimeoutSecs(String(cfg.timeoutSecs ?? 14));
    setCliEnvText(formatEnvText(cfg.envVars));
    setCliShowAdvanced(true);
    setCliTestResult(null);
    setShowApiWizard(false);
    setShowCliWizard(true);
  };

  const buildCliDraftConfig = (): CustomCliConfig => {
    const id = editingCliId ?? `custom-${Date.now().toString(36)}`;
    const parsedModels = cliModels
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedTimeout = Number.parseInt(cliTimeoutSecs, 10);
    return {
      id,
      name: cliName.trim() || cliBin.trim() || 'Custom CLI',
      binary: cliBin.trim(),
      argsTemplate: cliArgs
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean),
      statusArgs: ['--version'],
      modelsArgs: cliModelsArgs
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean),
      envVars: parseEnvText(cliEnvText),
      promptMode: cliPromptMode,
      timeoutSecs: Number.isFinite(parsedTimeout) ? Math.min(60, Math.max(4, parsedTimeout)) : 14,
      protocol: cliProto,
      models: parsedModels.length > 0 ? parsedModels : ['default'],
      enabled: true,
    };
  };

  const handleTestCliWizard = async () => {
    if (!cliBin.trim()) {
      showToast('Enter a binary name or full path first.', 'error');
      return;
    }
    setCliTesting(true);
    setCliTestResult(null);
    try {
      const res = await tauriApi.testCustomCli(buildCliDraftConfig());
      setCliTestResult(res);
    } catch (err) {
      setCliTestResult({
        ok: false,
        models: [],
        message: formatIpcError(err),
      });
    } finally {
      setCliTesting(false);
    }
  };

  const handleSaveCliWizard = async () => {
    if (!globalConfig) return;
    if (!cliName.trim() || !cliBin.trim()) {
      showToast('CLI name and binary are required.', 'error');
      return;
    }
    const draft = buildCliDraftConfig();
    const nextList = editingCliId
      ? globalConfig.customClis.map((c) => (c.id === editingCliId ? draft : c))
      : [...globalConfig.customClis, draft];
    await updateGlobalConfig({ customClis: nextList });
    setShowCliWizard(false);
    setEditingCliId(null);
    setCliTestResult(null);
    await refreshSingleProvider(draft.id);
    showToast(`Saved ${draft.name}`, 'success');
  };

  const handleSaveInlineKey = async (keyAccount: string, providerId: string) => {
    const val = (inlineKeyDrafts[providerId] ?? '').trim();
    if (!val) return;
    try {
      await tauriApi.setDirectApiKey(keyAccount, val);
      setInlineKeyDrafts((prev) => ({ ...prev, [providerId]: '' }));
      if (providerId === 'direct_api' && globalConfig) {
        await updateGlobalConfig({
          enabledProviders: { ...globalConfig.enabledProviders, direct_api: true },
        });
      }
      await refreshSingleProvider(providerId);
      showToast('API key saved in Windows Credential Manager', 'success');
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const handleDeleteInlineKey = async (keyAccount: string, providerId: string) => {
    try {
      await tauriApi.deleteDirectApiKey(keyAccount);
      await refreshSingleProvider(providerId);
      showToast('API key removed from Windows Credential Manager', 'info');
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const launchSignInInTerminal = (command: string) => {
    queueTerminalCommand(command);
    onCloseSettings();
    openPanel('terminal');
    showToast(`Launched \`${command}\` in Terminal`, 'info');
  };

  const activePresetMeta =
    API_PROVIDER_PRESETS.find((p) => p.id === apiPresetId) ?? API_PROVIDER_PRESETS[0];

  const filteredProviders = providers.filter((p) => {
    if (category === 'all') return true;
    if (category === 'cli') return p.kind === 'cli';
    if (category === 'local') return p.id === 'local_ai';
    if (category === 'api') return p.kind === 'custom_api' || p.kind === 'direct_api';
    if (category === 'custom_cli') return p.kind === 'custom_cli';
    return true;
  });

  const readyCount = providers.filter(
    (p) => p.enabled && p.installed && p.authenticated && p.models.length > 0
  ).length;

  return (
    <div className="space-y-5">
      {/* Spacious Two-Tier Header: Actions on Top, Clean Category Filter Pills Below */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-[var(--foreground)]">
              Connected AI Providers
            </span>
            <span className="px-2 py-0.5 rounded-[var(--radius-xs)] glass-well font-mono text-[10.5px] text-[var(--success)] tabular-nums">
              {readyCount} ready
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={detecting}
              onClick={() => void Promise.all([refreshProviders(), refreshLocalEndpoints()])}
              className="h-8 px-3 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--foreground)] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw size={12} strokeWidth={1.75} className={detecting ? 'animate-spin' : ''} />
              <span>{detecting ? 'Detecting...' : 'Detect All'}</span>
            </button>
            <button
              type="button"
              onClick={() => (showCliWizard ? setShowCliWizard(false) : openNewCliWizard())}
              className={`h-8 px-3 rounded-[var(--radius-sm)] text-xs inline-flex items-center gap-1.5 transition-all ${
                showCliWizard
                  ? 'glass-neu-tile-open text-[var(--accent)]'
                  : 'glass-pill text-[var(--foreground)]'
              }`}
            >
              <Terminal size={12} strokeWidth={1.85} />
              <span>Custom CLI</span>
            </button>
            <button
              type="button"
              onClick={() => (showApiWizard ? setShowApiWizard(false) : openNewApiWizard())}
              className="h-8 px-3.5 rounded-[var(--radius-sm)] glass-gem text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus size={13} strokeWidth={2.2} />
              <span>Connect API</span>
            </button>
          </div>
        </div>

        <div
          onWheel={handleHorizontalWheel}
          className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap no-scrollbar py-0.5"
        >
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'cli', label: 'CLIs' },
              { id: 'local', label: 'Local AI' },
              { id: 'api', label: 'API Keys' },
              { id: 'custom_cli', label: 'Custom CLIs' },
            ] as { id: ProviderCategory; label: string }[]
          ).map((item) => {
            const active = category === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setCategory(item.id)}
                className={`h-8 px-3.5 rounded-[var(--radius-sm)] text-xs transition-all shrink-0 ${
                  active
                    ? 'glass-pill text-[var(--foreground)] font-medium'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Easy + Advanced Any-API Provider Setup Wizard */}
      {showApiWizard && (
        <div className="rounded-2xl glass-card p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap size={14} strokeWidth={1.9} className="text-[var(--accent)]" />
              <span className="text-xs font-semibold text-[var(--foreground)]">
                {editingApiId ? `Edit ${apiName}` : 'Connect Any Cloud, Gateway, or Self-Hosted API'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowApiWizard(false);
                setEditingApiId(null);
              }}
              className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              Cancel
            </button>
          </div>

          {!editingApiId && (
            <div className="space-y-1.5">
              <div className="text-[11px] text-[var(--muted-foreground)]">
                Pick a preset or choose Custom Endpoint to connect any provider:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {API_PROVIDER_PRESETS.map((preset) => {
                  const selected = apiPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => selectApiPreset(preset)}
                      className={`h-7 px-2.5 rounded-lg text-[11px] transition-all ${
                        selected
                          ? 'glass-gem font-semibold'
                          : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-[11px] text-[var(--muted-foreground)]">Display Name</label>
              <input
                value={apiName}
                onChange={(e) => setApiName(e.target.value)}
                placeholder="e.g. OpenRouter, Groq, Company Gateway"
                className="w-full h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-[var(--muted-foreground)]">
                API Key {apiRequiresKey ? '(Windows Credential Manager)' : '(Optional)'}
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type={apiShowKey ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={
                    editingApiId
                      ? 'Leave blank to keep stored key...'
                      : activePresetMeta.keyHint
                  }
                  className="flex-1 min-w-0 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setApiShowKey((v) => !v)}
                  className="h-8 w-8 rounded-xl glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] shrink-0"
                >
                  {apiShowKey ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setApiShowAdvanced((v) => !v)}
              className="text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1"
            >
              <SlidersHorizontal size={11} strokeWidth={1.75} />
              <span>
                {apiShowAdvanced
                  ? 'Hide Advanced Options'
                  : 'Advanced (Base URL, Protocol, Custom Headers, Manual Models)'}
              </span>
            </button>
            <span className="font-mono text-[10px] text-[var(--muted-foreground)] truncate max-w-[280px]">
              {apiBaseUrl}
            </span>
          </div>

          {apiShowAdvanced && (
            <div className="rounded-xl glass-well p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--muted-foreground)]">API Protocol</label>
                  <select
                    value={apiProtocol}
                    onChange={(e) => setApiProtocol(e.target.value as DirectApiVendor)}
                    className="w-full h-8 px-2.5 rounded-lg bg-black/25 text-xs text-[var(--foreground)] focus:outline-none"
                  >
                    <option value="openai">OpenAI-Compatible</option>
                    <option value="anthropic">Anthropic Messages</option>
                    <option value="gemini">Google Gemini</option>
                  </select>
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] text-[var(--muted-foreground)]">Base URL</label>
                  <input
                    value={apiBaseUrl}
                    onChange={(e) => setApiBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="w-full h-8 px-2.5 rounded-lg bg-black/25 font-mono text-xs text-[var(--foreground)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[var(--muted-foreground)]">
                  Manual / Extra Model IDs (optional, comma-separated)
                </label>
                <input
                  value={apiCustomModels}
                  onChange={(e) => setApiCustomModels(e.target.value)}
                  placeholder="Leave empty to auto-discover via /models, or add IDs like deepseek-reasoner, sonar-pro"
                  className="w-full h-8 px-2.5 rounded-lg bg-black/25 font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[var(--muted-foreground)]">
                  Custom HTTP Headers (optional, one per line: Header-Name: value)
                </label>
                <textarea
                  rows={2}
                  value={apiHeadersText}
                  onChange={(e) => setApiHeadersText(e.target.value)}
                  placeholder={'HTTP-Referer: https://your-app.dev\nX-Title: Axonweft'}
                  className="w-full p-2 rounded-lg bg-black/25 font-mono text-[11px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none resize-none"
                />
              </div>

              <label className="flex items-center gap-2 text-[11px] text-[var(--muted-foreground)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={apiRequiresKey}
                  onChange={(e) => setApiRequiresKey(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>Requires API key (uncheck for keyless local / LAN / LiteLLM gateways)</span>
              </label>
            </div>
          )}

          {apiTestResult && (
            <div
              className={`px-3 py-2 rounded-xl text-[11px] space-y-1 ${
                apiTestResult.ok
                  ? 'bg-success/12 text-[var(--success)]'
                  : 'bg-error/12 text-[var(--error)]'
              }`}
            >
              <div className="font-medium">{apiTestResult.message}</div>
              {apiTestResult.models.length > 0 && (
                <div className="font-mono text-[10px] text-foreground/80 truncate">
                  {apiTestResult.models.slice(0, 6).join(', ')}
                  {apiTestResult.models.length > 6
                    ? ` +${apiTestResult.models.length - 6} more`
                    : ''}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={apiTesting}
              onClick={() => void handleTestApiWizard()}
              className="h-8 px-3.5 rounded-xl glass-pill text-xs text-[var(--foreground)] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {apiTesting ? (
                <Loader2 size={12} strokeWidth={2} className="animate-spin" />
              ) : (
                <Globe size={12} strokeWidth={1.75} />
              )}
              <span>{apiTesting ? 'Testing...' : 'Test Connection'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSaveApiWizard()}
              className="h-8 px-4 rounded-xl glass-gem text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Check size={13} strokeWidth={2.2} />
              <span>{editingApiId ? 'Save Changes' : 'Save & Connect'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Easy + Advanced Custom CLI / ACP Wizard */}
      {showCliWizard && (
        <div className="rounded-2xl glass-card p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal size={14} strokeWidth={1.9} className="text-[var(--accent)]" />
              <span className="text-xs font-semibold text-[var(--foreground)]">
                {editingCliId ? `Edit ${cliName}` : 'Add Any Custom CLI or ACP Agent'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowCliWizard(false);
                setEditingCliId(null);
              }}
              className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              Cancel
            </button>
          </div>

          {!editingCliId && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--muted-foreground)] mr-1">Templates:</span>
              {CLI_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => applyCliTemplate(tpl)}
                  className="h-6 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--foreground)]"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              value={cliName}
              onChange={(e) => setCliName(e.target.value)}
              placeholder="Display name (e.g. Aider CLI)"
              className="h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            <input
              value={cliBin}
              onChange={(e) => setCliBin(e.target.value)}
              placeholder="Binary or full path (e.g. aider, goose, C:\...\agent.exe)"
              className="h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={cliProto}
              onChange={(e) => setCliProto(e.target.value as CustomCliProtocol)}
              className="h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
            >
              <option value="acp">ACP JSON-RPC</option>
              <option value="ndjson">NDJSON stream-json</option>
              <option value="plain">Plain stdout</option>
            </select>
            <input
              value={cliArgs}
              onChange={(e) => setCliArgs(e.target.value)}
              placeholder="Args (--model {model} {prompt})"
              className="sm:col-span-2 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setCliShowAdvanced((v) => !v)}
            className="text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1"
          >
            <SlidersHorizontal size={11} strokeWidth={1.75} />
            <span>
              {cliShowAdvanced
                ? 'Hide Advanced CLI Settings'
                : 'Advanced (Model Discovery Command, Prompt Mode, Timeout, Env Vars)'}
            </span>
          </button>

          {cliShowAdvanced && (
            <div className="rounded-xl glass-well p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--muted-foreground)]">
                    Prompt Delivery
                  </label>
                  <select
                    value={cliPromptMode}
                    onChange={(e) => setCliPromptMode(e.target.value === 'arg' ? 'arg' : 'stdin')}
                    className="w-full h-8 px-2.5 rounded-lg bg-black/25 text-xs text-[var(--foreground)] focus:outline-none"
                  >
                    <option value="stdin">Pipe via stdin</option>
                    <option value="arg">CLI argument ({'{prompt}'})</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--muted-foreground)]">
                    Model List Args
                  </label>
                  <input
                    value={cliModelsArgs}
                    onChange={(e) => setCliModelsArgs(e.target.value)}
                    placeholder="e.g. models or --list-models"
                    className="w-full h-8 px-2.5 rounded-lg bg-black/25 font-mono text-xs text-[var(--foreground)] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--muted-foreground)]">
                    Probe Timeout (s)
                  </label>
                  <input
                    type="number"
                    min={4}
                    max={60}
                    value={cliTimeoutSecs}
                    onChange={(e) => setCliTimeoutSecs(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg bg-black/25 font-mono text-xs text-[var(--foreground)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[var(--muted-foreground)]">
                  Manual / Fallback Models (comma-separated)
                </label>
                <input
                  value={cliModels}
                  onChange={(e) => setCliModels(e.target.value)}
                  placeholder="default, sonnet, gpt-4o"
                  className="w-full h-8 px-2.5 rounded-lg bg-black/25 font-mono text-xs text-[var(--foreground)] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[var(--muted-foreground)]">
                  Environment Variables (optional, one per line: KEY=VALUE)
                </label>
                <textarea
                  rows={2}
                  value={cliEnvText}
                  onChange={(e) => setCliEnvText(e.target.value)}
                  placeholder={'OPENAI_BASE_URL=http://127.0.0.1:1234/v1'}
                  className="w-full p-2 rounded-lg bg-black/25 font-mono text-[11px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none resize-none"
                />
              </div>
            </div>
          )}

          {cliTestResult && (
            <div
              className={`px-3 py-2 rounded-xl text-[11px] space-y-1 ${
                cliTestResult.ok
                  ? 'bg-success/12 text-[var(--success)]'
                  : 'bg-error/12 text-[var(--error)]'
              }`}
            >
              <div className="font-medium">{cliTestResult.message}</div>
              {cliTestResult.models.length > 0 && (
                <div className="font-mono text-[10px] text-foreground/80 truncate">
                  Models: {cliTestResult.models.slice(0, 6).join(', ')}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={cliTesting}
              onClick={() => void handleTestCliWizard()}
              className="h-8 px-3.5 rounded-xl glass-pill text-xs text-[var(--foreground)] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {cliTesting ? (
                <Loader2 size={12} strokeWidth={2} className="animate-spin" />
              ) : (
                <Cpu size={12} strokeWidth={1.75} />
              )}
              <span>{cliTesting ? 'Probing...' : 'Test Binary'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSaveCliWizard()}
              className="h-8 px-4 rounded-xl glass-gem text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Check size={13} strokeWidth={2.2} />
              <span>{editingCliId ? 'Save CLI' : 'Add CLI'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Easy Local AI Setup Section */}
      {(category === 'all' || category === 'local') && (
        <div className="rounded-2xl glass-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-xl glass-pill flex items-center justify-center shrink-0">
                <Server size={14} strokeWidth={1.75} className="text-[var(--accent)]" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--foreground)]">
                  Local AI Runtimes (Offline / Zero API Key)
                </div>
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  Auto-detect LM Studio, Ollama, llama.cpp, vLLM, Jan, or any LAN server.
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={loadingLocal}
              onClick={() => void Promise.all([refreshLocalEndpoints(), refreshSingleProvider('local_ai')])}
              className="h-7 px-3 rounded-lg glass-pill text-xs text-[var(--foreground)] flex items-center gap-1.5 shrink-0"
            >
              <RefreshCw size={11} strokeWidth={1.75} className={loadingLocal ? 'animate-spin' : ''} />
              <span>Scan Local</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {localEndpoints
              .filter((ep) => ep.id !== 'custom')
              .map((ep) => {
                const busy = startingLocalId === ep.id;
                return (
                  <div
                    key={ep.id}
                    className={`rounded-xl p-3 flex flex-col justify-between gap-2.5 transition-all ${
                      ep.reachable
                        ? 'glass-card shadow-[0_4px_14px_-4px_rgba(0,1,10,0.48),0_0_12px_-5px_var(--success)]'
                        : 'glass-well'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--foreground)]">
                          {ep.name}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] ${
                            ep.reachable
                              ? 'bg-success/15 text-[var(--success)]'
                              : ep.cliInstalled
                                ? 'bg-warning/15 text-[var(--warning)]'
                                : 'bg-white/[0.06] text-[var(--muted-foreground)]'
                          }`}
                        >
                          {ep.reachable ? 'Running' : ep.cliInstalled ? 'Off' : 'Not Found'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)] leading-snug">
                        {ep.detail}
                      </div>
                      {ep.runningModels.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {ep.runningModels.slice(0, 3).map((m) => (
                            <span
                              key={m}
                              className="px-1.5 py-0.5 rounded-md bg-white/[0.06] font-mono text-[10px] text-[var(--foreground)] truncate max-w-full"
                            >
                              {m}
                            </span>
                          ))}
                        </div>
                      )}
                      {ep.runningModels.length === 0 && ep.downloadedModels.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {ep.downloadedModels.slice(0, 2).map((m) => (
                            <span
                              key={m}
                              className="px-1.5 py-0.5 rounded-md bg-white/[0.05] font-mono text-[10px] text-[var(--muted-foreground)] truncate max-w-full"
                            >
                              {m}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {ep.reachable ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleStartOrTestLocal(ep.id, ep.baseUrl)}
                          className="flex-1 h-7 px-3 rounded-lg glass-pill text-[11px] text-[var(--foreground)] font-medium"
                        >
                          {busy ? 'Checking...' : 'Use Endpoint'}
                        </button>
                      ) : ep.canStart ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleStartOrTestLocal(ep.id, ep.baseUrl)}
                          className="flex-1 h-7 px-3 rounded-lg glass-gem text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          {busy ? (
                            <Loader2 size={11} strokeWidth={2} className="animate-spin" />
                          ) : (
                            <Play size={11} strokeWidth={2.2} />
                          )}
                          <span>{busy ? 'Starting...' : 'Start Server'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleStartOrTestLocal(ep.id, ep.baseUrl)}
                          className="flex-1 h-7 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        >
                          {busy ? 'Testing...' : 'Test Port'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>

          <div className="space-y-1.5 pt-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <input
                value={customLocalUrl}
                onChange={(ev) => setCustomLocalUrl(ev.target.value)}
                placeholder="Custom local/LAN URL (e.g. http://127.0.0.1:1234/v1)"
                className="flex-1 min-w-[220px] h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
              />
              <button
                type="button"
                disabled={startingLocalId === 'custom'}
                onClick={() =>
                  void handleStartOrTestLocal(
                    'custom',
                    customLocalUrl.trim() || 'http://127.0.0.1:1234/v1'
                  )
                }
                className="h-8 px-3.5 rounded-xl glass-pill text-xs font-medium text-[var(--foreground)] shrink-0"
              >
                {startingLocalId === 'custom' ? 'Connecting...' : 'Connect & Test'}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {LOCAL_URL_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setCustomLocalUrl(preset.url)}
                  className="px-2 py-0.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] font-mono text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {localStatusNote && (
            <div className="text-[11px] font-mono text-[var(--accent)] px-1">
              {localStatusNote}
            </div>
          )}
        </div>
      )}

      {/* Connected Providers List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="text-xs font-medium text-[var(--foreground)]">
            Configured Providers{' '}
            <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
              ({readyCount} ready)
            </span>
          </div>
          <div className="text-[11px] text-[var(--muted-foreground)]">
            Click Refresh on any provider to retry just that connection
          </div>
        </div>

        {filteredProviders.map((p) => {
          const expanded = expandedProvider === p.id;
          const ready = p.installed && p.authenticated && p.models.length > 0;
          const isRefreshing = refreshingId === p.id;
          const customApiCfg = (globalConfig?.customApiProviders ?? []).find((a) => a.id === p.id);
          const customCliCfg = (globalConfig?.customClis ?? []).find((c) => c.id === p.id);

          return (
            <div key={p.id} className="rounded-2xl glass-card px-4 py-3">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="h-8 w-8 rounded-xl glass-well flex items-center justify-center text-[var(--foreground)] shrink-0">
                    <ProviderIcon providerId={p.id} size={15} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-medium text-[var(--foreground)]">
                        {p.name}
                      </span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          ready
                            ? 'bg-[var(--success)]'
                            : p.installed
                              ? 'bg-[var(--warning)]'
                              : 'bg-muted-foreground/40'
                        }`}
                      />
                      <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                        {p.models.length > 0
                          ? `${p.models.length} model${p.models.length === 1 ? '' : 's'}`
                          : p.installed && p.authenticated
                            ? '0 models'
                            : 'Not connected'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                      {p.statusDetail}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {p.installed && !p.authenticated && p.loginCommand && rootPath && (
                    <button
                      type="button"
                      onClick={() => launchSignInInTerminal(p.loginCommand!)}
                      className="h-7 px-2.5 rounded-lg glass-gem text-xs font-semibold flex items-center gap-1"
                    >
                      <Terminal size={11} strokeWidth={1.85} />
                      <span>Sign In</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isRefreshing || detecting}
                    title={`Retry / refresh ${p.name}`}
                    onClick={() => void handleRefreshSingle(p.id)}
                    className="h-7 w-7 rounded-lg glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-45"
                  >
                    <RefreshCw
                      size={11}
                      strokeWidth={1.85}
                      className={isRefreshing ? 'animate-spin text-[var(--accent)]' : ''}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => setExpandedProvider(expanded ? null : p.id)}
                    className="h-7 px-2 rounded-lg text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06] flex items-center gap-1"
                  >
                    {expanded ? (
                      <ChevronDown size={12} strokeWidth={1.75} />
                    ) : (
                      <ChevronRight size={12} strokeWidth={1.75} />
                    )}
                    <span>Setup</span>
                  </button>

                  {renderSwitch(
                    p.enabled,
                    (next) => void toggleProviderEnabled(p.id, next),
                    'Expose models in Chat, Subagents & Canvas'
                  )}
                </div>
              </div>

              {expanded && (
                <div className="pt-3 mt-3 space-y-2.5 text-xs bg-black/[0.12] rounded-xl p-3">
                  {p.kind === 'custom_api' && customApiCfg ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-mono text-[11px] text-[var(--muted-foreground)] truncate">
                          {customApiCfg.baseUrl} ({customApiCfg.protocol})
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditApiWizard(customApiCfg)}
                            className="h-7 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--foreground)] inline-flex items-center gap-1"
                          >
                            <Pencil size={11} strokeWidth={1.75} />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!globalConfig) return;
                              await tauriApi.deleteDirectApiKey(customApiCfg.id).catch(() => {});
                              await updateGlobalConfig({
                                customApiProviders: (globalConfig.customApiProviders ?? []).filter(
                                  (a) => a.id !== customApiCfg.id
                                ),
                              });
                              await refreshProviders();
                              showToast(`Removed ${customApiCfg.name}`, 'info');
                            }}
                            className="h-7 px-2.5 rounded-lg bg-error/15 hover:bg-error/25 text-[11px] text-[var(--error)] inline-flex items-center gap-1"
                          >
                            <Trash2 size={11} strokeWidth={1.75} />
                            <span>Remove</span>
                          </button>
                        </div>
                      </div>

                      {customApiCfg.requiresApiKey && (
                        <div className="flex items-center gap-1.5">
                          <input
                            type={inlineShowKey[p.id] ? 'text' : 'password'}
                            value={inlineKeyDrafts[p.id] ?? ''}
                            onChange={(ev) =>
                              setInlineKeyDrafts((prev) => ({ ...prev, [p.id]: ev.target.value }))
                            }
                            placeholder="Update API key (Windows Credential Manager)..."
                            className="flex-1 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setInlineShowKey((prev) => ({ ...prev, [p.id]: !prev[p.id] }))
                            }
                            className="h-8 w-8 rounded-xl glass-pill flex items-center justify-center text-[var(--muted-foreground)]"
                          >
                            {inlineShowKey[p.id] ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSaveInlineKey(customApiCfg.id, p.id)}
                            className="h-8 px-3 rounded-xl glass-gem text-xs font-medium inline-flex items-center gap-1"
                          >
                            <KeyRound size={12} strokeWidth={1.75} />
                            <span>Save</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ) : p.id === 'direct_api' && globalConfig ? (
                    <div className="space-y-2.5">
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        Quick BYOK slot (or click <span className="text-[var(--foreground)] font-medium">Connect API</span> above to add unlimited named providers simultaneously).
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <select
                          value={globalConfig.directApiVendor}
                          onChange={(ev) =>
                            void updateGlobalConfig({
                              directApiVendor: ev.target.value as DirectApiVendor,
                            }).then(() => refreshSingleProvider('direct_api'))
                          }
                          className="h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                        >
                          <option value="anthropic">Anthropic</option>
                          <option value="openai">OpenAI / Compatible</option>
                          <option value="gemini">Gemini</option>
                        </select>
                        <input
                          value={globalConfig.directApiBaseUrl ?? ''}
                          onChange={(ev) =>
                            void updateGlobalConfig({
                              directApiBaseUrl: ev.target.value.trim() || null,
                            })
                          }
                          placeholder="Optional custom endpoint URL"
                          className="sm:col-span-2 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type={inlineShowKey.direct_api ? 'text' : 'password'}
                          value={inlineKeyDrafts.direct_api ?? ''}
                          onChange={(ev) =>
                            setInlineKeyDrafts((prev) => ({
                              ...prev,
                              direct_api: ev.target.value,
                            }))
                          }
                          placeholder="Paste API key (Windows Credential Manager)..."
                          className="flex-1 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setInlineShowKey((prev) => ({
                              ...prev,
                              direct_api: !prev.direct_api,
                            }))
                          }
                          className="h-8 w-8 rounded-xl glass-pill flex items-center justify-center text-[var(--muted-foreground)]"
                        >
                          {inlineShowKey.direct_api ? <EyeOff size={13} /> : <Eye size={13} />}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleSaveInlineKey(globalConfig.directApiVendor, 'direct_api')
                          }
                          className="h-8 px-3 rounded-xl glass-gem text-xs font-medium flex items-center gap-1"
                        >
                          <KeyRound size={12} strokeWidth={1.75} />
                          <span>Save</span>
                        </button>
                        {p.authenticated && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleDeleteInlineKey(globalConfig.directApiVendor, 'direct_api')
                            }
                            className="h-8 px-3 rounded-xl bg-error/15 hover:bg-error/25 text-xs text-[var(--error)]"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      {p.id !== 'local_ai' && (
                        <div className="flex items-center gap-1.5">
                          <input
                            value={globalConfig?.customBinaryPaths[p.id] ?? ''}
                            onChange={(ev) => {
                              if (!globalConfig) return;
                              void updateGlobalConfig({
                                customBinaryPaths: {
                                  ...globalConfig.customBinaryPaths,
                                  [p.id]: ev.target.value,
                                },
                              });
                            }}
                            placeholder={p.binaryPath ?? `Auto-detect ${p.id} on PATH`}
                            className="flex-1 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRefreshSingle(p.id)}
                            className="h-8 px-3 rounded-xl glass-pill text-xs text-[var(--foreground)]"
                          >
                            Detect
                          </button>
                        </div>
                      )}

                      {p.id === 'antigravity' && config && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--muted-foreground)]">Stdio Transport</span>
                          <div className="inline-flex p-0.5 rounded-lg glass-well gap-0.5">
                            {(['acp', 'stream-json'] as const).map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() =>
                                  void updateProjectConfig({ antigravityTransport: t })
                                }
                                className={`h-6 px-2.5 rounded-md text-xs ${
                                  config.antigravityTransport === t
                                    ? 'tab-pill-active'
                                    : 'text-[var(--muted-foreground)]'
                                }`}
                              >
                                {t === 'acp' ? 'ACP' : 'stream-json'}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {(p.id === 'claude' || p.id === 'codex') && config && (
                        <label className="flex items-center gap-2 text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={config.stripApiKeys}
                            onChange={(ev) =>
                              void updateProjectConfig({
                                stripApiKeys: ev.target.checked,
                              })
                            }
                            className="accent-[var(--accent)]"
                          />
                          <span>
                            Strip conflicting API key env vars (prefer CLI subscription login)
                          </span>
                        </label>
                      )}

                      {p.kind === 'custom_cli' && customCliCfg && globalConfig && (
                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => openEditCliWizard(customCliCfg)}
                            className="h-7 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--foreground)] inline-flex items-center gap-1"
                          >
                            <Pencil size={11} strokeWidth={1.75} />
                            <span>Edit CLI</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void updateGlobalConfig({
                                customClis: globalConfig.customClis.filter((c) => c.id !== p.id),
                              }).then(() => refreshProviders())
                            }
                            className="h-7 px-2.5 rounded-lg bg-error/15 hover:bg-error/25 text-[11px] text-[var(--error)] inline-flex items-center gap-1"
                          >
                            <Trash2 size={11} strokeWidth={1.75} />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}
                    </>
                  )}

                  {/* Discovered Models Preview */}
                  <div className="space-y-1">
                    {p.models.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {p.models.slice(0, 12).map((m) => (
                          <span
                            key={m}
                            className="px-2 py-0.5 rounded-md bg-white/[0.06] font-mono text-[10px] text-foreground/85"
                          >
                            {m}
                          </span>
                        ))}
                        {p.models.length > 12 && (
                          <span className="px-2 py-0.5 font-mono text-[10px] text-[var(--muted-foreground)]">
                            +{p.models.length - 12} more
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        {p.loginCommand
                          ? `Sign in via Terminal (\`${p.loginCommand}\`) and click Refresh to load live models.`
                          : 'Configure credentials or start the server, then click Refresh to load live models.'}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {filteredProviders.length === 0 && (
          <div className="rounded-2xl glass-well p-6 text-center space-y-2">
            <div className="text-xs text-[var(--muted-foreground)]">
              No providers in this category yet.
            </div>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={openNewApiWizard}
                className="h-7 px-3 rounded-lg glass-gem text-xs font-semibold"
              >
                Connect API Provider
              </button>
              <button
                type="button"
                onClick={openNewCliWizard}
                className="h-7 px-3 rounded-lg glass-pill text-xs text-[var(--foreground)]"
              >
                Add Custom CLI
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
