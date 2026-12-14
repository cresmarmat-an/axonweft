import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FolderCog,
  KeyRound,
  Loader2,
  Minus,
  Palette,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  DENSITY_PRESETS,
  EDITOR_FONT_MAX,
  EDITOR_FONT_MIN,
  MONO_FONT_PRESETS,
  RADIUS_PRESETS,
  THEME_PRESETS,
  UI_FONT_MAX,
  UI_FONT_MIN,
  UI_FONT_PRESETS,
  ZOOM_MAX,
  ZOOM_MIN,
} from '../../lib/appearance';
import { formatIpcError, pickSaveDiagnosticsDialog, tauriApi } from '../../lib/tauriApi';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore, type SettingsTab } from '../../store/workspaceStore';
import type {
  ApprovalMode,
  CustomCliProtocol,
  DirectApiVendor,
  HookEvent,
  MonoFontId,
  UiFontId,
} from '../../types/domain';
import { ProviderIcon } from '../ui/ProviderIcon';

const TABS: { id: SettingsTab; label: string; Icon: typeof Cpu }[] = [
  { id: 'providers', label: 'Providers', Icon: Cpu },
  { id: 'appearance', label: 'Appearance', Icon: Palette },
  { id: 'safety', label: 'Safety & Rules', Icon: Shield },
  { id: 'workspace', label: 'Workspace', Icon: FolderCog },
  { id: 'extensions', label: 'Extensions & App', Icon: Puzzle },
];

function PillSwitch({
  checked,
  onChange,
  title,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={() => onChange(!checked)}
      className={`w-9 h-5 rounded-full p-0.5 transition-colors shrink-0 ${
        checked
          ? 'bg-[var(--primary)]'
          : 'bg-[var(--card)] border border-[var(--card-border)]'
      }`}
    >
      <span
        className={`block w-4 h-4 rounded-full transition-transform ${
          checked
            ? 'translate-x-4 bg-[var(--primary-foreground)]'
            : 'translate-x-0 bg-[var(--muted-foreground)]'
        }`}
      />
    </button>
  );
}

function ToggleCard({
  label,
  desc,
  checked,
  onChange,
}: {
  label: string;
  desc: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-[var(--background)] border border-[var(--card-border)] px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="text-xs font-medium text-[var(--foreground)]">{label}</div>
        <div className="text-xs text-[var(--muted-foreground)]">{desc}</div>
      </div>
      <PillSwitch checked={checked} onChange={onChange} />
    </div>
  );
}

export function SettingsModal() {
  const open = useWorkspaceStore((s) => s.settingsOpen);
  const tab = useWorkspaceStore((s) => s.settingsTab);
  const providers = useWorkspaceStore((s) => s.providers);
  const detecting = useWorkspaceStore((s) => s.detectingProviders);
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const appearance = useWorkspaceStore((s) => s.appearance);
  const config = useWorkspaceStore((s) => s.config);
  const trustedFolders = useWorkspaceStore((s) => s.trustedFolders);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const skills = useWorkspaceStore((s) => s.skills);
  const appVersion = useWorkspaceStore((s) => s.appVersion);
  const updateState = useWorkspaceStore((s) => s.updateState);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const downloadAndStageUpdate = useWorkspaceStore((s) => s.downloadAndStageUpdate);
  const applyStagedUpdate = useWorkspaceStore((s) => s.applyStagedUpdate);

  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const closeSettings = useWorkspaceStore((s) => s.closeSettings);
  const refreshProviders = useWorkspaceStore((s) => s.refreshProviders);
  const refreshSkills = useWorkspaceStore((s) => s.refreshSkills);
  const createSkill = useWorkspaceStore((s) => s.createSkill);
  const installSkillFromGit = useWorkspaceStore((s) => s.installSkillFromGit);
  const installSkillFromFolder = useWorkspaceStore((s) => s.installSkillFromFolder);
  const installSkillFromFile = useWorkspaceStore((s) => s.installSkillFromFile);
  const toggleSkill = useWorkspaceStore((s) => s.toggleSkill);
  const deleteSkill = useWorkspaceStore((s) => s.deleteSkill);
  const updateGlobalConfig = useWorkspaceStore((s) => s.updateGlobalConfig);
  const updateAppearance = useWorkspaceStore((s) => s.updateAppearance);
  const resetAppearance = useWorkspaceStore((s) => s.resetAppearance);
  const zoomInApp = useWorkspaceStore((s) => s.zoomInApp);
  const zoomOutApp = useWorkspaceStore((s) => s.zoomOutApp);
  const resetAppZoom = useWorkspaceStore((s) => s.resetAppZoom);
  const updateProjectConfig = useWorkspaceStore((s) => s.updateProjectConfig);
  const revokeFolderTrust = useWorkspaceStore((s) => s.revokeFolderTrust);
  const resetWorkspaceClean = useWorkspaceStore((s) => s.resetWorkspaceClean);
  const queueTerminalCommand = useWorkspaceStore((s) => s.queueTerminalCommand);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const [expandedProvider, setExpandedProvider] = useState<string | null>(null);
  const [showAddCustom, setShowAddCustom] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customBin, setCustomBin] = useState('');
  const [customArgs, setCustomArgs] = useState('--model {model}');
  const [customModels, setCustomModels] = useState('default');
  const [customProto, setCustomProto] = useState<CustomCliProtocol>('ndjson');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);

  const [newRule, setNewRule] = useState('');
  const [hookEvent, setHookEvent] = useState<HookEvent>('PreToolUse');
  const [hookCommand, setHookCommand] = useState('');
  const [mcpName, setMcpName] = useState('');
  const [mcpCmd, setMcpCmd] = useState('');
  const [mcpProbeMap, setMcpProbeMap] = useState<Record<string, { ok: boolean; detail: string }>>(
    {}
  );
  const [skillScope, setSkillScope] = useState<'project' | 'global'>('project');
  const [skillGitUrl, setSkillGitUrl] = useState('');
  const [skillSearch, setSkillSearch] = useState('');
  const [showCreateSkill, setShowCreateSkill] = useState(false);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillDesc, setNewSkillDesc] = useState('');
  const [newSkillBody, setNewSkillBody] = useState('');
  const [installingSkill, setInstallingSkill] = useState(false);

  if (!open) return null;

  const toggleProviderEnabled = async (providerId: string, nextVal: boolean) => {
    if (!globalConfig) return;
    if (globalConfig.customClis.some((c) => c.id === providerId)) {
      await updateGlobalConfig({
        customClis: globalConfig.customClis.map((c) =>
          c.id === providerId ? { ...c, enabled: nextVal } : c
        ),
      });
    } else {
      await updateGlobalConfig({
        enabledProviders: { ...globalConfig.enabledProviders, [providerId]: nextVal },
      });
    }
    await refreshProviders();
  };

  const handleAddCustomCli = async () => {
    if (!globalConfig || !customName.trim() || !customBin.trim()) return;
    const id = `custom-${Date.now().toString(36)}`;
    const parsedModels = customModels
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    await updateGlobalConfig({
      customClis: [
        ...globalConfig.customClis,
        {
          id,
          name: customName.trim(),
          binary: customBin.trim(),
          argsTemplate: customArgs
            .split(/\s+/)
            .map((s) => s.trim())
            .filter(Boolean),
          statusArgs: ['--version'],
          protocol: customProto,
          models: parsedModels.length > 0 ? parsedModels : ['default'],
          enabled: true,
        },
      ],
    });
    setCustomName('');
    setCustomBin('');
    setCustomModels('default');
    setShowAddCustom(false);
    await refreshProviders();
    showToast('Added custom CLI adapter');
  };

  const handleSaveApiKey = async () => {
    if (!globalConfig || !apiKeyDraft.trim()) return;
    try {
      await tauriApi.setDirectApiKey(globalConfig.directApiVendor, apiKeyDraft.trim());
      setApiKeyDraft('');
      await refreshProviders();
      showToast(`Saved ${globalConfig.directApiVendor} key and refreshed live models`);
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const handleDeleteApiKey = async () => {
    if (!globalConfig) return;
    try {
      await tauriApi.deleteDirectApiKey(globalConfig.directApiVendor);
      await refreshProviders();
      showToast('Removed key from Windows Credential Manager');
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const launchSignInInTerminal = (loginCmd: string) => {
    closeSettings();
    openPanel('terminal');
    queueTerminalCommand(loginCmd);
    showToast(`Sent "${loginCmd}" to Terminal`);
  };

  const handleExportLogs = async () => {
    const dest = await pickSaveDiagnosticsDialog();
    if (!dest) return;
    try {
      const saved = await tauriApi.exportRedactedLogs(dest);
      showToast(`Exported redacted logs to ${saved}`);
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const handleCheckUpdates = async () => {
    await checkForUpdates({ silent: false });
  };

  const activeFlagPreview = () => {
    const mode = config?.approvalMode ?? 'default';
    const provider = config?.defaultProvider ?? 'claude';
    if (provider === 'claude') {
      return `claude --effort ${(config?.effort ?? 'High').toLowerCase()} --permission-mode ${mode}`;
    }
    if (provider === 'antigravity') {
      return `agy ${config?.antigravityTransport === 'stream-json' ? '--mode ' + mode : 'acp'}`;
    }
    if (provider === 'codex') {
      return `codex exec --sandbox ${mode === 'plan' ? 'read-only' : 'workspace-write'} --ask-for-approval ${mode === 'auto' ? 'never' : 'on-request'} -`;
    }
    if (provider === 'gemini') {
      return `gemini --approval-mode ${mode === 'acceptEdits' || mode === 'auto' ? 'auto_edit' : 'default'}`;
    }
    return `${provider} (mode=${mode})`;
  };

  return (
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) closeSettings();
      }}
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-3xl h-[584px] max-h-[88vh] rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-popover-shadow flex flex-col overflow-hidden">
        <div className="h-11 px-4 border-b border-[var(--border)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--foreground)]">
            <Settings size={14} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
            <span>Settings</span>
            <span className="text-xs font-mono text-[var(--muted-foreground)]">
              {tab === 'appearance' ? 'Global Appearance' : '.axonweft/project.json'}
            </span>
          </div>
          <button
            type="button"
            title="Close"
            onClick={closeSettings}
            className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
          <nav
            aria-label="Settings Categories"
            className="sm:w-[176px] shrink-0 border-b sm:border-b-0 sm:border-r border-[var(--card-border)] p-2 flex sm:flex-col gap-1 overflow-x-auto whitespace-nowrap hairline-scroll bg-[var(--background)]/40"
          >
            {TABS.map(({ id, label, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => openSettings(id)}
                  className={`h-8 px-2.5 rounded-lg text-xs flex items-center gap-2 transition-colors shrink-0 ${
                    active
                      ? 'bg-[var(--card)] border border-[var(--card-border)] text-[var(--foreground)] font-medium'
                      : 'border border-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]'
                  }`}
                >
                  <Icon size={13} strokeWidth={1.75} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-4 space-y-4">
            {tab === 'appearance' && (
              <div className="space-y-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-[var(--foreground)]">
                      Appearance &amp; Interface
                    </div>
                    <div className="text-xs text-[var(--muted-foreground)]">
                      Customize themes, accent colors, fonts, text sizes, zoom scale, and density.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void resetAppearance()}
                    className="h-7 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] flex items-center gap-1.5 shrink-0"
                  >
                    <RotateCcw size={11} strokeWidth={1.75} />
                    <span>Reset Defaults</span>
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="font-medium text-[var(--foreground)]">Color Theme</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {THEME_PRESETS.map((preset) => {
                      const active = appearance.theme === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => void updateAppearance({ theme: preset.id })}
                          className={`rounded-xl border p-2 text-left transition-all space-y-2 ${
                            active
                              ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/40 bg-[var(--card)]'
                              : 'border-[var(--card-border)] bg-[var(--background)] hover:border-[var(--muted-foreground)]'
                          }`}
                        >
                          <div
                            style={{
                              backgroundColor: preset.vars['--background'],
                              borderColor: preset.vars['--card-border'],
                            }}
                            className="h-12 rounded-lg border p-1.5 flex gap-1.5 overflow-hidden"
                          >
                            <div
                              style={{
                                backgroundColor: preset.vars['--sidebar'],
                                borderColor: preset.vars['--border'],
                              }}
                              className="w-1/3 rounded-sm border p-1 space-y-1"
                            >
                              <div
                                style={{ backgroundColor: preset.vars['--foreground'] }}
                                className="h-1 w-3/4 rounded-full opacity-75"
                              />
                              <div
                                style={{ backgroundColor: preset.vars['--muted-foreground'] }}
                                className="h-1 w-1/2 rounded-full opacity-55"
                              />
                            </div>
                            <div
                              style={{
                                backgroundColor: preset.vars['--content'],
                                borderColor: preset.vars['--border'],
                              }}
                              className="flex-1 rounded-sm border p-1 flex flex-col justify-between"
                            >
                              <div
                                style={{
                                  backgroundColor: preset.vars['--card'],
                                  borderColor: preset.vars['--card-border'],
                                }}
                                className="h-4 rounded-sm border flex items-center gap-1 px-1"
                              >
                                <span
                                  style={{ backgroundColor: preset.vars['--success'] }}
                                  className="w-1.5 h-1.5 rounded-full"
                                />
                                <span
                                  style={{ backgroundColor: preset.vars['--foreground'] }}
                                  className="h-1 flex-1 rounded-full opacity-70"
                                />
                              </div>
                              <div className="flex items-center gap-1">
                                <span
                                  style={{ backgroundColor: preset.vars['--syntax-keyword'] }}
                                  className="h-1 w-4 rounded-full"
                                />
                                <span
                                  style={{ backgroundColor: preset.vars['--syntax-string'] }}
                                  className="h-1 w-3 rounded-full"
                                />
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-1.5">
                            <div className="min-w-0">
                              <div className="font-medium text-[var(--foreground)] truncate">
                                {preset.name}
                              </div>
                              <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                                {preset.description}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <span className="px-1.5 py-0.5 rounded bg-[var(--sidebar)] border border-[var(--border)] font-mono text-[10px] text-[var(--muted-foreground)]">
                                {preset.isLight ? 'Light' : 'Dark'}
                              </span>
                              {active && (
                                <Check size={12} strokeWidth={2.2} className="text-[var(--accent)]" />
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--foreground)]">Accent Color</span>
                    <span className="text-[11px] text-[var(--muted-foreground)]">
                      Tints primary buttons, toggles, and focus states
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ACCENT_PRESETS.map((accent) => {
                      const active = appearance.accentColor === accent.id;
                      return (
                        <button
                          key={accent.id}
                          type="button"
                          onClick={() => void updateAppearance({ accentColor: accent.id })}
                          className={`h-7 px-2.5 rounded-lg border flex items-center gap-1.5 text-xs transition-colors ${
                            active
                              ? 'bg-[var(--card)] border-[var(--accent)] text-[var(--foreground)] font-medium'
                              : 'bg-[var(--sidebar)] border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:border-[var(--muted-foreground)]'
                          }`}
                        >
                          <span
                            style={{ backgroundColor: accent.swatch }}
                            className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15"
                          />
                          <span>{accent.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-[var(--foreground)]">Interface Zoom</div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        Use Ctrl++ to zoom in, Ctrl+- to zoom out, and Ctrl+0 to reset.
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-[var(--card)] border border-[var(--card-border)] font-mono tabular-nums text-[var(--foreground)]">
                      {appearance.zoomPct}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      title="Zoom Out (Ctrl+-)"
                      disabled={appearance.zoomPct <= ZOOM_MIN}
                      onClick={() => void zoomOutApp()}
                      className="h-7 w-7 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] flex items-center justify-center text-[var(--foreground)] disabled:opacity-35 shrink-0"
                    >
                      <Minus size={12} strokeWidth={2} />
                    </button>
                    <input
                      type="range"
                      min={ZOOM_MIN}
                      max={ZOOM_MAX}
                      step={5}
                      value={appearance.zoomPct}
                      onChange={(ev) =>
                        void updateAppearance({ zoomPct: Number(ev.target.value) })
                      }
                      className="flex-1 accent-[var(--accent)] cursor-pointer"
                    />
                    <button
                      type="button"
                      title="Zoom In (Ctrl++)"
                      disabled={appearance.zoomPct >= ZOOM_MAX}
                      onClick={() => void zoomInApp()}
                      className="h-7 w-7 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] flex items-center justify-center text-[var(--foreground)] disabled:opacity-35 shrink-0"
                    >
                      <Plus size={12} strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      disabled={appearance.zoomPct === 100}
                      onClick={() => void resetAppZoom()}
                      className="h-7 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] disabled:opacity-35 shrink-0"
                    >
                      100%
                    </button>
                  </div>
                </div>

                <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 space-y-3">
                  <div className="font-medium text-[var(--foreground)]">
                    Typography &amp; Font Sizes
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">
                        UI Font Family
                      </label>
                      <select
                        value={appearance.uiFont}
                        onChange={(ev) =>
                          void updateAppearance({ uiFont: ev.target.value as UiFontId })
                        }
                        className="w-full h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--muted-foreground)]"
                      >
                        {UI_FONT_PRESETS.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">
                        Code &amp; Terminal Font
                      </label>
                      <select
                        value={appearance.monoFont}
                        onChange={(ev) =>
                          void updateAppearance({ monoFont: ev.target.value as MonoFontId })
                        }
                        className="w-full h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--muted-foreground)]"
                      >
                        {MONO_FONT_PRESETS.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--muted-foreground)]">UI Text Size</span>
                        <span className="font-mono tabular-nums text-[var(--foreground)]">
                          {appearance.uiFontSize}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={UI_FONT_MIN}
                        max={UI_FONT_MAX}
                        step={1}
                        value={appearance.uiFontSize}
                        onChange={(ev) =>
                          void updateAppearance({ uiFontSize: Number(ev.target.value) })
                        }
                        className="w-full accent-[var(--accent)] cursor-pointer"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--muted-foreground)]">
                          Editor &amp; Terminal Size
                        </span>
                        <span className="font-mono tabular-nums text-[var(--foreground)]">
                          {appearance.editorFontSize}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={EDITOR_FONT_MIN}
                        max={EDITOR_FONT_MAX}
                        step={1}
                        value={appearance.editorFontSize}
                        onChange={(ev) =>
                          void updateAppearance({ editorFontSize: Number(ev.target.value) })
                        }
                        className="w-full accent-[var(--accent)] cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="rounded-lg bg-[var(--sidebar)] border border-[var(--border)] p-2.5 space-y-1.5">
                    <div className="text-[11px] text-[var(--muted-foreground)]">
                      Live Typography Preview
                    </div>
                    <div className="text-[var(--foreground)] leading-relaxed">
                      Axonweft compiles visual logic flows into deterministic prompts and verifies
                      results cleanly.
                    </div>
                    <div
                      style={{ fontSize: 'var(--editor-font-size)' }}
                      className="font-mono px-2 py-1.5 rounded bg-[var(--background)] border border-[var(--border)] text-[var(--foreground)] overflow-x-auto"
                    >
                      <span className="text-[var(--syntax-keyword)]">const</span>{' '}
                      <span className="text-[var(--syntax-type)]">workspace</span> ={' '}
                      <span className="text-[var(--syntax-string)]">&quot;Axonweft&quot;</span>;{' '}
                      <span className="text-[var(--muted-foreground)]">
                        {`// zoom ${appearance.zoomPct}%`}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3 space-y-2">
                    <div className="font-medium text-[var(--foreground)]">Corner Radius</div>
                    <div className="grid grid-cols-3 gap-1">
                      {RADIUS_PRESETS.map((r) => {
                        const active = appearance.borderRadius === r.id;
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => void updateAppearance({ borderRadius: r.id })}
                            className={`h-7 rounded-lg border text-xs transition-colors ${
                              active
                                ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent font-medium'
                                : 'bg-[var(--sidebar)] border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                            }`}
                          >
                            {r.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3 space-y-2">
                    <div className="font-medium text-[var(--foreground)]">Workspace Density</div>
                    <div className="grid grid-cols-3 gap-1">
                      {DENSITY_PRESETS.map((d) => {
                        const active = appearance.uiDensity === d.id;
                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => void updateAppearance({ uiDensity: d.id })}
                            className={`h-7 rounded-lg border text-xs transition-colors ${
                              active
                                ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent font-medium'
                                : 'bg-[var(--sidebar)] border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                            }`}
                          >
                            {d.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <ToggleCard
                  label="Terminal Blinking Cursor"
                  desc="Toggle blinking cursor animation across all interactive terminal tabs."
                  checked={appearance.terminalCursorBlink}
                  onChange={(next) => void updateAppearance({ terminalCursorBlink: next })}
                />
              </div>
            )}

            {tab === 'providers' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-[var(--foreground)]">
                      Local CLIs &amp; Providers
                    </div>
                    <div className="text-xs text-[var(--muted-foreground)]">
                      Spawns official local CLIs over stdio and discovers all available models.
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={detecting}
                      onClick={() => void refreshProviders()}
                      className="h-7 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] flex items-center gap-1.5"
                    >
                      <RefreshCw size={12} strokeWidth={1.75} className={detecting ? 'animate-spin' : ''} />
                      <span>Detect</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddCustom((v) => !v)}
                      className="h-7 px-2.5 rounded-lg bg-[var(--foreground)] text-[var(--background)] text-xs font-medium flex items-center gap-1 hover:opacity-90"
                    >
                      <Plus size={12} strokeWidth={2} />
                      <span>Custom CLI</span>
                    </button>
                  </div>
                </div>

                {showAddCustom && (
                  <div className="rounded-xl bg-[var(--background)] border border-[var(--foreground)]/35 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[var(--foreground)]">
                        Add Custom Local CLI / ACP
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAddCustom(false)}
                        className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder="Name (e.g. OpenCode CLI)"
                        className="h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                      />
                      <input
                        value={customBin}
                        onChange={(e) => setCustomBin(e.target.value)}
                        placeholder="Binary (e.g. opencode)"
                        className="h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={customProto}
                        onChange={(e) => setCustomProto(e.target.value as CustomCliProtocol)}
                        className="h-8 px-2 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                      >
                        <option value="acp">ACP JSON-RPC</option>
                        <option value="ndjson">NDJSON stream-json</option>
                        <option value="plain">Plain stdout</option>
                      </select>
                      <input
                        value={customArgs}
                        onChange={(e) => setCustomArgs(e.target.value)}
                        placeholder="Args (--model {model})"
                        className="sm:col-span-2 h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        value={customModels}
                        onChange={(e) => setCustomModels(e.target.value)}
                        placeholder="Models (comma-separated)"
                        className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handleAddCustomCli()}
                        className="h-8 px-3 rounded-lg bg-[var(--foreground)] text-[var(--background)] text-xs font-medium hover:opacity-90 shrink-0"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  {providers.map((p) => {
                    const expanded = expandedProvider === p.id;
                    const ready = p.installed && p.authenticated;
                    return (
                      <div
                        key={p.id}
                        className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] px-3.5 py-2.5"
                      >
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="h-7 w-7 rounded-lg bg-[var(--card)] border border-[var(--card-border)] flex items-center justify-center text-[var(--foreground)] shrink-0">
                              <ProviderIcon providerId={p.id} size={14} />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-medium text-[var(--foreground)]">
                                  {p.name}
                                </span>
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    ready
                                      ? 'bg-[var(--success)]'
                                      : p.installed
                                        ? 'bg-[var(--warning)]'
                                        : 'bg-[var(--muted-foreground)]/40'
                                  }`}
                                />
                                <span className="font-mono text-xs text-[var(--muted-foreground)]">
                                  {ready && p.models.length > 0
                                    ? `${p.models.length} live models`
                                    : ready
                                      ? '0 models'
                                      : 'Not connected'}
                                </span>
                              </div>
                              <div className="text-xs text-[var(--muted-foreground)] truncate">
                                {p.statusDetail}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {p.installed && !p.authenticated && p.loginCommand && rootPath && (
                              <button
                                type="button"
                                onClick={() => launchSignInInTerminal(p.loginCommand!)}
                                className="h-7 px-2.5 rounded-lg bg-[var(--foreground)] text-[var(--background)] text-xs font-medium flex items-center gap-1 hover:opacity-90"
                              >
                                <Terminal size={11} strokeWidth={1.75} />
                                <span>Sign In</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setExpandedProvider(expanded ? null : p.id)}
                              className="h-7 px-2 rounded-lg text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] flex items-center gap-1"
                            >
                              {expanded ? (
                                <ChevronDown size={12} strokeWidth={1.75} />
                              ) : (
                                <ChevronRight size={12} strokeWidth={1.75} />
                              )}
                              <span>Options</span>
                            </button>

                            <PillSwitch
                              checked={p.enabled}
                              title="Expose models in Chat & Canvas"
                              onChange={(next) => void toggleProviderEnabled(p.id, next)}
                            />
                          </div>
                        </div>

                        {expanded && (
                          <div className="pt-3 mt-2.5 border-t border-[var(--card-border)] space-y-2.5 text-xs">
                            {p.id === 'direct_api' && globalConfig ? (
                              <div className="space-y-2">
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                                  <select
                                    value={globalConfig.directApiVendor}
                                    onChange={(ev) =>
                                      void updateGlobalConfig({
                                        directApiVendor: ev.target.value as DirectApiVendor,
                                      }).then(() => refreshProviders())
                                    }
                                    className="h-8 px-2 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                                  >
                                    <option value="anthropic">Anthropic</option>
                                    <option value="openai">OpenAI</option>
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
                                    className="sm:col-span-2 h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                                  />
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type={showApiKey ? 'text' : 'password'}
                                    value={apiKeyDraft}
                                    onChange={(ev) => setApiKeyDraft(ev.target.value)}
                                    placeholder="Paste API key (Windows Credential Manager)..."
                                    className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setShowApiKey((v) => !v)}
                                    className="h-8 w-8 rounded-lg bg-[var(--card)] border border-[var(--card-border)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                                  >
                                    {showApiKey ? <EyeOff size={13} /> : <Eye size={13} />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveApiKey()}
                                    className="h-8 px-3 rounded-lg bg-[var(--foreground)] text-[var(--background)] text-xs font-medium flex items-center gap-1"
                                  >
                                    <KeyRound size={12} strokeWidth={1.75} />
                                    <span>Save</span>
                                  </button>
                                  {p.authenticated && (
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteApiKey()}
                                      className="h-8 px-2.5 rounded-lg border border-[var(--error)]/40 text-xs text-[var(--error)]"
                                    >
                                      Clear
                                    </button>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <>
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
                                    className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => void refreshProviders()}
                                    className="h-8 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] text-xs text-[var(--foreground)]"
                                  >
                                    Detect
                                  </button>
                                </div>

                                {p.id === 'antigravity' && config && (
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[var(--muted-foreground)]">
                                      Stdio Transport
                                    </span>
                                    <div className="inline-flex p-0.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] gap-0.5">
                                      {(['acp', 'stream-json'] as const).map((t) => (
                                        <button
                                          key={t}
                                          type="button"
                                          onClick={() =>
                                            void updateProjectConfig({ antigravityTransport: t })
                                          }
                                          className={`h-6 px-2.5 rounded text-xs ${
                                            config.antigravityTransport === t
                                              ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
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
                                      className="accent-[var(--foreground)]"
                                    />
                                    <span>
                                      Strip conflicting API key env vars (prefer CLI subscription login)
                                    </span>
                                  </label>
                                )}

                                <div className="text-xs text-[var(--muted-foreground)]">
                                  {p.models.length > 0 ? (
                                    <>
                                      Offered models:{' '}
                                      <span className="font-mono text-[var(--foreground)]/85">
                                        {p.models.slice(0, 6).join(', ')}
                                        {p.models.length > 6 ? ` +${p.models.length - 6} more` : ''}
                                      </span>
                                    </>
                                  ) : (
                                    <span>
                                      Sign in and click Detect to load models offered by this CLI.
                                    </span>
                                  )}
                                </div>

                                {p.kind === 'custom_cli' && globalConfig && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void updateGlobalConfig({
                                        customClis: globalConfig.customClis.filter(
                                          (c) => c.id !== p.id
                                        ),
                                      }).then(() => refreshProviders())
                                    }
                                    className="h-7 px-2.5 rounded-lg border border-[var(--card-border)] text-xs text-[var(--error)] flex items-center gap-1"
                                  >
                                    <Trash2 size={11} strokeWidth={1.75} />
                                    <span>Remove</span>
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {tab === 'safety' && (
              <div className="space-y-3.5">
                {config && (
                  <>
                    <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 space-y-2.5">
                      <div className="text-xs font-medium text-[var(--foreground)]">
                        Tool Approval Mode
                      </div>
                      <select
                        value={config.approvalMode}
                        onChange={(ev) =>
                          void updateProjectConfig({
                            approvalMode: ev.target.value as ApprovalMode,
                          })
                        }
                        className="w-full h-9 px-3 rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                      >
                        <option value="default">Ask before edits and shell commands</option>
                        <option value="acceptEdits">Accept file edits automatically</option>
                        <option value="plan">Plan (read-only audit mode)</option>
                        <option value="auto">Auto (sandboxed execution)</option>
                      </select>
                      <div className="px-2.5 py-1.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--muted-foreground)]">
                        {activeFlagPreview()}
                      </div>
                    </div>

                    <ToggleCard
                      label="Pre-Run Checkpoint & Rollback"
                      desc="Save an automatic graph and git checkpoint before mutating runs"
                      checked={config.preRunCheckpoint}
                      onChange={(checked) =>
                        void updateProjectConfig({ preRunCheckpoint: checked })
                      }
                    />

                    <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 space-y-2.5">
                      <div className="text-xs font-medium text-[var(--foreground)]">Deny Rules</div>
                      <div className="flex flex-wrap gap-1.5">
                        {config.denyRules.map((rule) => (
                          <span
                            key={rule}
                            className="px-2 py-0.5 rounded-md bg-[var(--error)]/12 border border-[var(--error)]/30 font-mono text-xs text-[var(--error)] flex items-center gap-1.5"
                          >
                            <span>{rule}</span>
                            <button
                              type="button"
                              onClick={() =>
                                void updateProjectConfig({
                                  denyRules: config.denyRules.filter((r) => r !== rule),
                                })
                              }
                            >
                              <X size={10} strokeWidth={2} />
                            </button>
                          </span>
                        ))}
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          value={newRule}
                          onChange={(ev) => setNewRule(ev.target.value)}
                          placeholder="Add deny rule (e.g. Bash(rm *))"
                          className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!newRule.trim()) return;
                            void updateProjectConfig({
                              denyRules: [...config.denyRules, newRule.trim()],
                            });
                            setNewRule('');
                          }}
                          className="h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] text-xs text-[var(--foreground)]"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  </>
                )}

                <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 space-y-2">
                  <div className="text-xs font-medium text-[var(--foreground)]">
                    Trusted Folders ({trustedFolders.length})
                  </div>
                  {trustedFolders.length === 0 ? (
                    <div className="text-xs text-[var(--muted-foreground)]">
                      No folders are currently trusted.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {trustedFolders.map((folder) => (
                        <div
                          key={folder}
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] flex items-center justify-between gap-2"
                        >
                          <span className="font-mono text-xs text-[var(--foreground)] truncate">
                            {folder}
                          </span>
                          <button
                            type="button"
                            onClick={() => void revokeFolderTrust(folder)}
                            className="px-2 py-0.5 rounded-md border border-[var(--error)]/40 text-xs text-[var(--error)] shrink-0"
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'workspace' && (
              <div className="space-y-3">
                {!config ? (
                  <div className="text-xs text-[var(--muted-foreground)]">
                    Open a project folder to configure workspace settings.
                  </div>
                ) : (
                  <>
                    <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="space-y-1">
                        <label className="text-[var(--muted-foreground)]">Execution Mode</label>
                        <select
                          value={config.executionMode}
                          onChange={(ev) =>
                            void updateProjectConfig({
                              executionMode: ev.target.value as 'dag' | 'single-shot',
                            })
                          }
                          className="w-full h-9 px-2.5 rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                        >
                          <option value="dag">Stage-by-Stage DAG</option>
                          <option value="single-shot">Single-Shot Spec</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[var(--muted-foreground)]">Git Strategy</label>
                        <select
                          value={config.gitStrategy}
                          onChange={(ev) =>
                            void updateProjectConfig({ gitStrategy: ev.target.value })
                          }
                          className="w-full h-9 px-2.5 rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                        >
                          <option value="commit-graph-and-spec">Commit graph.json + spec.md</option>
                          <option value="ignore-all">Gitignore entire .axonweft/</option>
                          <option value="commit-all">Track all .axonweft/ artifacts</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[var(--muted-foreground)]">Max Turns</label>
                        <input
                          type="number"
                          min={1}
                          max={200}
                          value={config.maxTurns}
                          onChange={(ev) =>
                            void updateProjectConfig({
                              maxTurns: Math.max(1, Number(ev.target.value) || 25),
                            })
                          }
                          className="w-full h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[var(--muted-foreground)]">
                          Auto-Compaction (%)
                        </label>
                        <input
                          type="number"
                          min={40}
                          max={95}
                          value={config.autoCompactPct}
                          onChange={(ev) =>
                            void updateProjectConfig({
                              autoCompactPct: Math.min(95, Math.max(40, Number(ev.target.value) || 80)),
                            })
                          }
                          className="w-full h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                        />
                      </div>
                    </div>

                    <ToggleCard
                      label="Per-Node Provider & Model Routing"
                      desc="Honor per-node CLI and model overrides during DAG runs"
                      checked={config.perNodeRouting}
                      onChange={(checked) => void updateProjectConfig({ perNodeRouting: checked })}
                    />

                    <ToggleCard
                      label="Auto-Load Repo Instructions"
                      desc="Include CLAUDE.md, AGENTS.md, or GEMINI.md when present"
                      checked={config.autoLoadRepoInstructions}
                      onChange={(checked) =>
                        void updateProjectConfig({ autoLoadRepoInstructions: checked })
                      }
                    />

                    <ToggleCard
                      label="Sync .axonweft/spec.md"
                      desc="Atomically update compiled markdown spec on every graph change"
                      checked={config.syncSpecFile}
                      onChange={(checked) => void updateProjectConfig({ syncSpecFile: checked })}
                    />

                    <div className="flex items-center justify-between gap-3 rounded-xl bg-[var(--background)] border border-[var(--error)]/30 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[var(--foreground)]">
                          Reset Workspace to Clean State
                        </div>
                        <div className="text-xs text-[var(--muted-foreground)]">
                          Clear all Canvas nodes, edges, and chat history (snapshots remain intact).
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void resetWorkspaceClean()}
                        className="h-7 px-3 rounded-lg border border-[var(--error)]/40 text-xs text-[var(--error)] hover:bg-[var(--error)]/10 shrink-0"
                      >
                        Reset Clean
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {tab === 'extensions' && (
              <div className="space-y-3.5 text-xs">
                {config && (
                  <>
                    <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 space-y-2">
                      <div className="font-medium text-[var(--foreground)]">Lifecycle Hooks</div>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={hookEvent}
                          onChange={(ev) => setHookEvent(ev.target.value as HookEvent)}
                          className="h-8 px-2 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)]"
                        >
                          <option value="SessionStart">SessionStart</option>
                          <option value="PreToolUse">PreToolUse</option>
                          <option value="PostToolUse">PostToolUse</option>
                          <option value="Stop">Stop</option>
                        </select>
                        <input
                          value={hookCommand}
                          onChange={(ev) => setHookCommand(ev.target.value)}
                          placeholder="Command (e.g. git status --short)"
                          className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!hookCommand.trim()) return;
                            void updateProjectConfig({
                              hooks: [
                                ...config.hooks,
                                {
                                  id: `hook-${Date.now().toString(36)}`,
                                  event: hookEvent,
                                  command: hookCommand.trim(),
                                  enabled: true,
                                },
                              ],
                            });
                            setHookCommand('');
                          }}
                          className="h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] text-[var(--foreground)]"
                        >
                          Add
                        </button>
                      </div>
                      {config.hooks.map((h) => (
                        <div
                          key={h.id}
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] flex items-center justify-between gap-2"
                        >
                          <span className="font-mono text-[var(--foreground)] truncate">
                            [{h.event}] {h.command}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void updateProjectConfig({
                                hooks: config.hooks.filter((item) => item.id !== h.id),
                              })
                            }
                            className="text-[var(--error)]"
                          >
                            <Trash2 size={12} strokeWidth={1.75} />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-medium text-[var(--foreground)]">
                            MCP Servers (Live Tool Wiring)
                          </div>
                          <div className="text-[11px] text-[var(--muted-foreground)]">
                            Passed directly to Claude (`--mcp-config`) and Antigravity (`acp` `mcpServers`).
                          </div>
                        </div>
                      </div>

                      <div className="px-2.5 py-2 rounded-lg bg-[var(--sidebar)] border border-[var(--success)]/35 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-mono text-[var(--foreground)]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)] shrink-0" />
                            <span>axonweft (Built-in Harness MCP)</span>
                          </div>
                          <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                            browser_open · browser_fetch · terminal_run · task_start · task_logs · task_stop
                          </div>
                        </div>
                        <span className="px-1.5 py-0.5 rounded bg-[var(--card)] font-mono text-[11px] text-[var(--success)] shrink-0">
                          Active
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          value={mcpName}
                          onChange={(ev) => setMcpName(ev.target.value)}
                          placeholder="Name"
                          className="w-28 h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                        />
                        <input
                          value={mcpCmd}
                          onChange={(ev) => setMcpCmd(ev.target.value)}
                          placeholder="Command & args (e.g. npx -y @modelcontextprotocol/server-filesystem .)"
                          className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!mcpName.trim() || !mcpCmd.trim()) return;
                            const parts = mcpCmd.trim().split(/\s+/);
                            void updateProjectConfig({
                              mcpServers: [
                                ...config.mcpServers,
                                {
                                  id: `mcp-${Date.now().toString(36)}`,
                                  name: mcpName.trim(),
                                  command: parts[0],
                                  args: parts.slice(1),
                                  deferred: false,
                                  enabled: true,
                                },
                              ],
                            });
                            setMcpName('');
                            setMcpCmd('');
                          }}
                          className="h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-[var(--foreground)]"
                        >
                          Add
                        </button>
                      </div>
                      {config.mcpServers.map((m) => {
                        const probe = mcpProbeMap[m.id];
                        return (
                          <div
                            key={m.id}
                            className="px-2.5 py-1.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[var(--foreground)] truncate">
                                {m.name}: {m.command} {m.args.join(' ')}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await tauriApi.probeMcpServer(m);
                                    setMcpProbeMap((prev) => ({
                                      ...prev,
                                      [m.id]: {
                                        ok: res.available,
                                        detail: res.resolvedPath ?? res.detail,
                                      },
                                    }));
                                  }}
                                  className="h-6 px-2 rounded bg-[var(--card)] border border-[var(--card-border)] text-[11px] text-[var(--foreground)] hover:border-[var(--muted-foreground)]"
                                >
                                  Test
                                </button>
                                <PillSwitch
                                  checked={m.enabled}
                                  title="Enable MCP server"
                                  onChange={(next) =>
                                    void updateProjectConfig({
                                      mcpServers: config.mcpServers.map((item) =>
                                        item.id === m.id ? { ...item, enabled: next } : item
                                      ),
                                    })
                                  }
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateProjectConfig({
                                      mcpServers: config.mcpServers.filter((item) => item.id !== m.id),
                                    })
                                  }
                                  className="text-[var(--error)]"
                                >
                                  <Trash2 size={12} strokeWidth={1.75} />
                                </button>
                              </div>
                            </div>
                            {probe && (
                              <div
                                className={`font-mono text-[11px] truncate ${
                                  probe.ok ? 'text-[var(--success)]' : 'text-[var(--error)]'
                                }`}
                              >
                                {probe.ok ? `OK: ${probe.detail}` : probe.detail}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="font-medium text-[var(--foreground)]">
                        Skills ({skills.length} discovered across Axonweft &amp; Host CLIs)
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        Discovers ~/.claude/skills, ~/.codex/skills, ~/.gemini/skills, ~/.agents/skills, and project skills. Pin ON to inject full rules into every provider.
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={skillScope}
                        onChange={(ev) => setSkillScope(ev.target.value as 'project' | 'global')}
                        className="h-7 px-2 rounded-md bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)]"
                      >
                        <option value="project">Project</option>
                        <option value="global">Global</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void refreshSkills()}
                        title="Rescan Skills"
                        className="h-7 w-7 rounded-md bg-[var(--card)] border border-[var(--card-border)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                      >
                        <RefreshCw size={12} strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <input
                      value={skillGitUrl}
                      onChange={(ev) => setSkillGitUrl(ev.target.value)}
                      placeholder="Install from Git repo URL (https://github.com/...)"
                      className="flex-1 min-w-[200px] h-8 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={installingSkill || !skillGitUrl.trim()}
                      onClick={async () => {
                        setInstallingSkill(true);
                        await installSkillFromGit(skillScope, skillGitUrl);
                        setSkillGitUrl('');
                        setInstallingSkill(false);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-[var(--foreground)] text-[var(--background)] font-medium disabled:opacity-40"
                    >
                      {installingSkill ? 'Installing...' : 'Install Git'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void installSkillFromFolder(skillScope)}
                      className="h-8 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-[var(--foreground)]"
                    >
                      Import Folder
                    </button>
                    <button
                      type="button"
                      onClick={() => void installSkillFromFile(skillScope)}
                      className="h-8 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-[var(--foreground)]"
                    >
                      Import .md
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCreateSkill((v) => !v)}
                      className="h-8 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-[var(--foreground)] flex items-center gap-1"
                    >
                      <Plus size={11} strokeWidth={2} />
                      <span>New</span>
                    </button>
                  </div>

                  {showCreateSkill && (
                    <div className="rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] p-2.5 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <input
                          value={newSkillName}
                          onChange={(ev) => setNewSkillName(ev.target.value)}
                          placeholder="Skill Name (e.g. Strict Rust)"
                          className="h-7 px-2 rounded bg-[var(--background)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                        />
                        <input
                          value={newSkillDesc}
                          onChange={(ev) => setNewSkillDesc(ev.target.value)}
                          placeholder="Short description"
                          className="h-7 px-2 rounded bg-[var(--background)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                        />
                      </div>
                      <textarea
                        rows={3}
                        value={newSkillBody}
                        onChange={(ev) => setNewSkillBody(ev.target.value)}
                        placeholder="Markdown instructions for this skill..."
                        className="w-full p-2 rounded bg-[var(--background)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none resize-y"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setShowCreateSkill(false)}
                          className="h-7 px-2.5 rounded border border-[var(--card-border)] text-[var(--muted-foreground)]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={!newSkillName.trim() || !newSkillBody.trim()}
                          onClick={async () => {
                            await createSkill(skillScope, newSkillName, newSkillDesc, newSkillBody);
                            setNewSkillName('');
                            setNewSkillDesc('');
                            setNewSkillBody('');
                            setShowCreateSkill(false);
                          }}
                          className="h-7 px-3 rounded bg-[var(--foreground)] text-[var(--background)] font-medium disabled:opacity-40"
                        >
                          Save Skill
                        </button>
                      </div>
                    </div>
                  )}

                  <input
                    value={skillSearch}
                    onChange={(ev) => setSkillSearch(ev.target.value)}
                    placeholder="Filter discovered skills by name or source (claude, codex, project)..."
                    className="w-full h-7 px-2.5 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                  />

                  <div className="max-h-56 overflow-y-auto hairline-scroll space-y-1.5 pr-0.5">
                    {skills
                      .filter((s) => {
                        const q = skillSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          s.name.toLowerCase().includes(q) ||
                          s.scope.toLowerCase().includes(q) ||
                          s.description.toLowerCase().includes(q)
                        );
                      })
                      .map((skill) => (
                        <div
                          key={skill.id}
                          className="px-2.5 py-2 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-[var(--foreground)] truncate">
                                {skill.name}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-[var(--card)] font-mono text-[10px] text-[var(--muted-foreground)] uppercase shrink-0">
                                {skill.scope}
                              </span>
                              {!skill.removable && !skill.enabled && (
                                <span className="text-[10px] font-mono text-[var(--muted-foreground)] shrink-0">
                                  catalog
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                              {skill.description || skill.path}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <PillSwitch
                              checked={skill.enabled}
                              title={
                                skill.removable
                                  ? 'Enable skill'
                                  : 'Pin external CLI skill directly into every prompt'
                              }
                              onChange={() => void toggleSkill(skill)}
                            />
                            {skill.removable && (
                              <button
                                type="button"
                                title="Delete skill"
                                onClick={() => void deleteSkill(skill.id)}
                                className="text-[var(--error)]"
                              >
                                <Trash2 size={12} strokeWidth={1.75} />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>

                <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium text-[var(--foreground)]">
                      App &amp; Diagnostics (Axonweft v{appVersion})
                    </div>
                    {updateState.sha256 && updateState.status === 'ready' && (
                      <span
                        title={`SHA-256: ${updateState.sha256}`}
                        className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--success)]/12 border border-[var(--success)]/35 text-[var(--success)]"
                      >
                        SHA-256 verified
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--foreground)]">
                        Auto-Update from GitHub Releases
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        Automatically check, download, verify SHA-256 checksums, and install new
                        releases when idle.
                      </div>
                    </div>
                    <PillSwitch
                      checked={globalConfig?.autoUpdate !== false}
                      onChange={(next) => {
                        void updateGlobalConfig({ autoUpdate: next });
                        if (next && updateState.status === 'available') {
                          void downloadAndStageUpdate();
                        }
                      }}
                      title="Toggle automatic GitHub updates"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <select
                        value={globalConfig?.updateChannel ?? 'stable'}
                        onChange={(ev) =>
                          void updateGlobalConfig({ updateChannel: ev.target.value })
                        }
                        className="h-8 px-2 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none"
                      >
                        <option value="stable">Stable</option>
                        <option value="beta">Beta</option>
                      </select>
                      <button
                        type="button"
                        disabled={
                          updateState.status === 'checking' ||
                          updateState.status === 'downloading' ||
                          updateState.status === 'verifying' ||
                          updateState.status === 'installing'
                        }
                        onClick={() => void handleCheckUpdates()}
                        className="h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-[var(--foreground)] inline-flex items-center gap-1.5 disabled:opacity-45"
                      >
                        {updateState.status === 'checking' ? (
                          <Loader2 size={12} strokeWidth={2} className="animate-spin" />
                        ) : (
                          <RefreshCw size={12} strokeWidth={1.75} />
                        )}
                        <span>Check Updates</span>
                      </button>

                      {updateState.status === 'available' && updateState.latestVersion && (
                        <button
                          type="button"
                          onClick={() => void downloadAndStageUpdate()}
                          className="h-8 px-3 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] font-medium inline-flex items-center gap-1.5 hover:opacity-90"
                        >
                          <Download size={12} strokeWidth={2} />
                          <span>Download v{updateState.latestVersion}</span>
                        </button>
                      )}

                      {updateState.status === 'ready' && updateState.latestVersion && (
                        <button
                          type="button"
                          onClick={() => void applyStagedUpdate()}
                          className="h-8 px-3 rounded-lg bg-[var(--success)] text-[var(--background)] font-medium inline-flex items-center gap-1.5 hover:opacity-90"
                        >
                          <RefreshCw size={12} strokeWidth={2} />
                          <span>Update &amp; Restart (v{updateState.latestVersion})</span>
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleExportLogs()}
                      className="h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-[var(--foreground)] flex items-center gap-1.5"
                    >
                      <Download size={12} strokeWidth={1.75} />
                      <span>Export Redacted Logs</span>
                    </button>
                  </div>

                  {(updateState.status === 'downloading' || updateState.status === 'verifying') &&
                    updateState.percent !== null && (
                      <div className="space-y-1">
                        <div className="h-1.5 rounded-full bg-[var(--sidebar)] border border-[var(--card-border)] overflow-hidden">
                          <div
                            style={{
                              width: `${Math.min(100, Math.max(0, Math.round(updateState.percent)))}%`,
                            }}
                            className="h-full bg-[var(--accent)] transition-all"
                          />
                        </div>
                      </div>
                    )}

                  {updateState.message && (
                    <div
                      className={`font-mono text-xs ${
                        updateState.status === 'error'
                          ? 'text-[var(--error)]'
                          : updateState.status === 'ready'
                            ? 'text-[var(--success)]'
                            : 'text-[var(--muted-foreground)]'
                      }`}
                    >
                      {updateState.message}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
