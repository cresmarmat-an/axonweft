import { useEffect, useState } from 'react';
import {
  Check,
  Cpu,
  Download,
  FolderCog,
  Keyboard,
  Loader2,
  Minus,
  Palette,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  CORNER_RADIUS_DEFAULT,
  CORNER_RADIUS_MAX,
  CORNER_RADIUS_MIN,
  EDITOR_FONT_MAX,
  EDITOR_FONT_MIN,
  MONO_FONT_PRESETS,
  THEME_PRESETS,
  UI_FONT_MAX,
  UI_FONT_MIN,
  UI_FONT_PRESETS,
  ZOOM_MAX,
  ZOOM_MIN,
} from '../../lib/appearance';
import { formatIpcError, pickSaveDiagnosticsDialog, tauriApi } from '../../lib/tauriApi';
import { useWorkspaceStore, type SettingsTab } from '../../store/workspaceStore';
import type {
  ApprovalMode,
  HookEvent,
  MonoFontId,
  UiFontId,
} from '../../types/domain';
import { LiquidSlider } from '../ui/LiquidSlider';
import {
  ExtensionsAndVoiceSection,
  PrivacySection,
  RoutingAndHardwareSection,
  WorkspaceIndexSection,
} from './AdvancedSettingsCards';
import { ProvidersSettingsSection } from './ProvidersSettingsSection';
import { SHORTCUT_GROUPS } from './ShortcutsModal';

const TABS: { id: SettingsTab; label: string; Icon: typeof Cpu }[] = [
  { id: 'providers', label: 'Providers', Icon: Cpu },
  { id: 'appearance', label: 'Appearance', Icon: Palette },
  { id: 'safety', label: 'Safety & Rules', Icon: Shield },
  { id: 'workspace', label: 'Workspace', Icon: FolderCog },
  { id: 'extensions', label: 'Skills & App', Icon: Puzzle },
  { id: 'shortcuts', label: 'Shortcuts', Icon: Keyboard },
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
      style={
        checked
          ? {
              background:
                'linear-gradient(180deg, color-mix(in srgb, var(--success) 88%, white 18%) 0%, var(--success) 100%)',
              boxShadow:
                '0 0 18px -3px color-mix(in srgb, var(--success) 78%, transparent), 0 4px 10px rgba(0,1,10,0.55)',
            }
          : {
              boxShadow: 'inset 0 4px 10px rgba(0,1,10,0.74), inset 0 1px 4px rgba(0,0,0,0.55)',
            }
      }
      className={`w-11 h-6 rounded-full p-0.5 transition-all shrink-0 ${
        checked ? '' : 'bg-black/35'
      }`}
    >
      <span
        style={{
          background: checked
            ? 'linear-gradient(180deg, #ffffff 0%, rgba(236,250,244,0.92) 100%)'
            : 'linear-gradient(180deg, rgba(255,255,255,0.75) 0%, rgba(200,210,226,0.55) 100%)',
          boxShadow: '0 3px 8px rgba(0,1,10,0.56)',
        }}
        className={`block w-5 h-5 rounded-full transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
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
    <div className="flex items-center justify-between gap-3 rounded-2xl glass-card px-4 py-3">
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
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const appearance = useWorkspaceStore((s) => s.appearance);
  const config = useWorkspaceStore((s) => s.config);
  const trustedFolders = useWorkspaceStore((s) => s.trustedFolders);
  const skills = useWorkspaceStore((s) => s.skills);
  const appVersion = useWorkspaceStore((s) => s.appVersion);
  const updateState = useWorkspaceStore((s) => s.updateState);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const downloadAndStageUpdate = useWorkspaceStore((s) => s.downloadAndStageUpdate);
  const applyStagedUpdate = useWorkspaceStore((s) => s.applyStagedUpdate);

  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const closeSettings = useWorkspaceStore((s) => s.closeSettings);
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
  const showToast = useWorkspaceStore((s) => s.showToast);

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
  const [settingsSearch, setSettingsSearch] = useState('');
  const [shortcutFilter, setShortcutFilter] = useState('');
  const [skillSearch, setSkillSearch] = useState('');
  const [showCreateSkill, setShowCreateSkill] = useState(false);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillDesc, setNewSkillDesc] = useState('');
  const [newSkillBody, setNewSkillBody] = useState('');
  const [installingSkill, setInstallingSkill] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        closeSettings();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, closeSettings]);

  if (!open) return null;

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
    return `${provider} (mode=${mode})`;
  };

  return (
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) closeSettings();
      }}
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[10px] flex items-center justify-center p-4 animate-backdrop-in"
    >
      <div className="w-full max-w-5xl h-[720px] max-h-[90vh] rounded-2xl glass-modal flex flex-col overflow-hidden animate-modal-in">
        <div className="h-12 px-5 shadow-[0_3px_10px_-6px_rgba(0,2,12,0.46)] bg-white/[0.02] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 text-sm font-medium text-[var(--foreground)] shrink-0">
            <Settings size={15} strokeWidth={1.75} className="text-[var(--accent)]" />
            <span>Settings</span>
          </div>

          <div className="flex-1 max-w-xs relative">
            <input
              type="text"
              value={settingsSearch}
              onChange={(ev) => {
                const q = ev.target.value;
                setSettingsSearch(q);
                const lower = q.trim().toLowerCase();
                if (!lower) return;
                if (/shortcut|hotkey|keybind|keys/.test(lower)) {
                  openSettings('shortcuts');
                } else if (/theme|font|color|radius|zoom|glass|dark|light|edge/.test(lower)) {
                  openSettings('appearance');
                } else if (/privacy|secret|scrub|air|offline|trust|deny|audit|approve/.test(lower)) {
                  openSettings('safety');
                } else if (/git|dag|turn|compact|reset|sync|workspace|lsp|index/.test(lower)) {
                  openSettings('workspace');
                } else if (/voice|mic|whisper|mcp|skill|hook|update/.test(lower)) {
                  openSettings('extensions');
                } else if (/model|cli|ollama|local|slot|api|claude|codex|antigravity|gpu/.test(lower)) {
                  openSettings('providers');
                }
              }}
              placeholder="Find a setting (theme, edges, local AI, voice)..."
              className="w-full h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            {settingsSearch && (
              <button
                type="button"
                onClick={() => setSettingsSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <X size={11} />
              </button>
            )}
          </div>

          <button
            type="button"
            title="Close"
            onClick={closeSettings}
            className="h-8 w-8 rounded-lg glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] shrink-0"
          >
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
          <nav
            aria-label="Settings Categories"
            className="sm:w-[212px] shrink-0 shadow-[4px_0_12px_-6px_rgba(0,2,12,0.44)] p-3.5 flex sm:flex-col gap-1.5 overflow-x-auto whitespace-nowrap no-scrollbar bg-black/[0.10]"
          >
            {TABS.map(({ id, label, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => openSettings(id)}
                  className={`h-9 px-3.5 rounded-xl text-xs flex items-center gap-2.5 transition-all shrink-0 ${
                    active
                      ? 'glass-gem font-semibold'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.07]'
                  }`}
                >
                  <Icon size={14} strokeWidth={active ? 2 : 1.75} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-6 space-y-5">
            {tab === 'appearance' && (
              <div className="space-y-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-[var(--foreground)]">
                      Appearance &amp; Interface
                    </div>
                    <div className="text-xs text-[var(--muted-foreground)]">
                      Customize themes, accent colors, fonts, text sizes, edge roundness, and zoom scale.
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
                          className={`rounded-xl p-2 text-left transition-all space-y-2 ${
                            active
                              ? 'glass-neu-tile-active text-[var(--foreground)]'
                              : 'glass-well hover:bg-white/[0.04]'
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
                                  style={{ backgroundColor: preset.vars['--primary'] }}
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
                                {preset.id === 'axon' ? 'Default' : preset.isLight ? 'Light' : 'Dark'}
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

                <div className="rounded-2xl glass-card p-4 space-y-2.5">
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
                          className={`h-7 px-3 rounded-lg flex items-center gap-1.5 text-xs transition-all ${
                            active
                              ? 'glass-neu-tile-active text-[var(--foreground)] font-medium'
                              : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          <span
                            style={{ backgroundColor: accent.swatch }}
                            className="w-2.5 h-2.5 rounded-full shrink-0 shadow-[0_1px_4px_rgba(0,0,0,0.45)]"
                          />
                          <span>{accent.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-2xl glass-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-medium text-[var(--foreground)]">
                        UI Edge Roundness
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        Adjust corners across buttons, settings panels, cards, inputs, and dialogs from square (0px) to plush (24px).
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        style={{
                          borderRadius: `${appearance.cornerRadiusPx ?? CORNER_RADIUS_DEFAULT}px`,
                        }}
                        className="w-7 h-7 bg-accent/25 glass-pill inline-block transition-all"
                        title="Live edge preview"
                      />
                      <span className="px-2.5 py-1 rounded-lg glass-pill font-mono tabular-nums text-[var(--foreground)] min-w-[52px] text-center">
                        {appearance.cornerRadiusPx ?? CORNER_RADIUS_DEFAULT}px
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 py-0.5">
                    <span className="font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                      {CORNER_RADIUS_MIN}px
                    </span>
                    <LiquidSlider
                      ariaLabel="UI Edge Roundness"
                      min={CORNER_RADIUS_MIN}
                      max={CORNER_RADIUS_MAX}
                      step={1}
                      value={appearance.cornerRadiusPx ?? CORNER_RADIUS_DEFAULT}
                      onChange={(next) => void updateAppearance({ cornerRadiusPx: next })}
                      className="flex-1"
                    />
                    <span className="font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                      {CORNER_RADIUS_MAX}px
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { label: 'Square (0px)', px: 0 },
                      { label: 'Default (5px)', px: 5 },
                      { label: 'Medium (10px)', px: 10 },
                      { label: 'Soft (16px)', px: 16 },
                      { label: 'Plush (24px)', px: 24 },
                    ].map((stop) => {
                      const active =
                        (appearance.cornerRadiusPx ?? CORNER_RADIUS_DEFAULT) === stop.px;
                      return (
                        <button
                          key={stop.px}
                          type="button"
                          onClick={() => void updateAppearance({ cornerRadiusPx: stop.px })}
                          className={`h-7 px-3 rounded-lg text-[11px] transition-all ${
                            active
                              ? 'glass-gem font-semibold'
                              : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          {stop.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-2xl glass-card p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-[var(--foreground)]">Interface Zoom</div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        Use Ctrl++ to zoom in, Ctrl+- to zoom out, and Ctrl+0 to reset.
                      </div>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-lg glass-pill font-mono tabular-nums text-[var(--foreground)]">
                      {appearance.zoomPct}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 py-1">
                    <button
                      type="button"
                      title="Zoom Out (Ctrl+-)"
                      disabled={appearance.zoomPct <= ZOOM_MIN}
                      onClick={() => void zoomOutApp()}
                      className="h-7 w-7 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)] disabled:opacity-35 shrink-0"
                    >
                      <Minus size={12} strokeWidth={2} />
                    </button>
                    <LiquidSlider
                      ariaLabel="Interface Zoom"
                      min={ZOOM_MIN}
                      max={ZOOM_MAX}
                      step={5}
                      value={appearance.zoomPct}
                      onChange={(next) => void updateAppearance({ zoomPct: next })}
                      className="flex-1"
                    />
                    <button
                      type="button"
                      title="Zoom In (Ctrl++)"
                      disabled={appearance.zoomPct >= ZOOM_MAX}
                      onClick={() => void zoomInApp()}
                      className="h-7 w-7 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)] disabled:opacity-35 shrink-0"
                    >
                      <Plus size={12} strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      disabled={appearance.zoomPct === 100}
                      onClick={() => void resetAppZoom()}
                      className="h-7 px-3 rounded-lg glass-pill text-xs text-[var(--foreground)] disabled:opacity-35 shrink-0"
                    >
                      100%
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl glass-card p-4 space-y-3">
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
                        className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--accent)]"
                      >
                        {UI_FONT_PRESETS.map((f) => (
                          <option key={f.id} value={f.id} className="bg-[var(--sidebar)] text-[var(--foreground)]">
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
                        className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--accent)]"
                      >
                        {MONO_FONT_PRESETS.map((f) => (
                          <option key={f.id} value={f.id} className="bg-[var(--sidebar)] text-[var(--foreground)]">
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
                      <LiquidSlider
                        ariaLabel="UI Text Size"
                        min={UI_FONT_MIN}
                        max={UI_FONT_MAX}
                        step={1}
                        value={appearance.uiFontSize}
                        onChange={(next) => void updateAppearance({ uiFontSize: next })}
                        className="w-full"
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
                      <LiquidSlider
                        ariaLabel="Editor & Terminal Size"
                        min={EDITOR_FONT_MIN}
                        max={EDITOR_FONT_MAX}
                        step={1}
                        value={appearance.editorFontSize}
                        onChange={(next) => void updateAppearance({ editorFontSize: next })}
                        className="w-full"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === 'shortcuts' && (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-[var(--foreground)]">
                      Keyboard Shortcuts
                    </div>
                    <div className="text-xs text-[var(--muted-foreground)]">
                      Quick keys for navigation, Canvas workflows, Chat, Voice, and Editor.
                    </div>
                  </div>
                  <input
                    type="text"
                    value={shortcutFilter}
                    onChange={(ev) => setShortcutFilter(ev.target.value)}
                    placeholder="Filter shortcuts..."
                    className="w-56 h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                  />
                </div>

                {SHORTCUT_GROUPS.map((group) => {
                  const q = shortcutFilter.trim().toLowerCase();
                  const filtered = q
                    ? group.items.filter(
                        (it) =>
                          it.keys.toLowerCase().includes(q) ||
                          it.desc.toLowerCase().includes(q)
                      )
                    : group.items;
                  if (filtered.length === 0) return null;
                  return (
                    <div key={group.title} className="rounded-2xl glass-card p-4 space-y-2.5">
                      <div className="text-[11px] font-mono uppercase tracking-wider text-[var(--muted-foreground)]">
                        {group.title}
                      </div>
                      <div className="space-y-1">
                        {filtered.map((item) => (
                          <div
                            key={item.keys}
                            className="px-3 py-2 rounded-xl glass-well flex items-center justify-between gap-4"
                          >
                            <span className="text-foreground/90">{item.desc}</span>
                            <kbd className="glass-keycap shrink-0">{item.keys}</kbd>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {tab === 'providers' && (
              <div className="space-y-4">
                <ProvidersSettingsSection
                  onCloseSettings={closeSettings}
                  renderSwitch={(checked, onChange, title) => (
                    <PillSwitch checked={checked} onChange={onChange} title={title} />
                  )}
                />
                <RoutingAndHardwareSection />
              </div>
            )}

            {tab === 'safety' && (
              <div className="space-y-3.5">
                {config && (
                  <>
                    <div className="rounded-2xl glass-card p-4 space-y-2.5">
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
                        className="w-full h-9 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                      >
                        <option value="default">Ask before edits and shell commands</option>
                        <option value="acceptEdits">Accept file edits automatically</option>
                        <option value="plan">Plan (read-only audit mode)</option>
                        <option value="auto">Auto (sandboxed execution)</option>
                      </select>
                      <div className="px-3 py-2 rounded-xl glass-well font-mono text-xs text-[var(--muted-foreground)]">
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

                    <div className="rounded-2xl glass-card p-4 space-y-2.5">
                      <div className="text-xs font-medium text-[var(--foreground)]">Deny Rules</div>
                      <div className="flex flex-wrap gap-1.5">
                        {config.denyRules.map((rule) => (
                          <span
                            key={rule}
                            className="px-2.5 py-0.5 rounded-lg bg-error/15 font-mono text-xs text-[var(--error)] flex items-center gap-1.5"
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
                          className="flex-1 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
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
                          className="h-8 px-3.5 rounded-xl glass-pill text-xs text-[var(--foreground)]"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  </>
                )}

                <div className="rounded-2xl glass-card p-4 space-y-2.5">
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
                          className="px-3 py-2 rounded-xl glass-well flex items-center justify-between gap-2"
                        >
                          <span className="font-mono text-xs text-[var(--foreground)] truncate">
                            {folder}
                          </span>
                          <button
                            type="button"
                            onClick={() => void revokeFolderTrust(folder)}
                            className="px-2.5 py-0.5 rounded-lg bg-error/15 hover:bg-error/25 text-xs text-[var(--error)] shrink-0 transition-colors"
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <PrivacySection />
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
                    <div className="rounded-2xl glass-card p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="space-y-1">
                        <label className="text-[var(--muted-foreground)]">Execution Mode</label>
                        <select
                          value={config.executionMode}
                          onChange={(ev) =>
                            void updateProjectConfig({
                              executionMode: ev.target.value as 'dag' | 'single-shot',
                            })
                          }
                          className="w-full h-9 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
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
                          className="w-full h-9 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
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
                          className="w-full h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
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
                          className="w-full h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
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

                    <WorkspaceIndexSection />

                    <div className="flex items-center justify-between gap-3 rounded-2xl bg-error/10 shadow-[0_8px_22px_-8px_rgba(0,1,10,0.75)] px-4 py-3">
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
                        className="h-7 px-3 rounded-lg bg-error/15 hover:bg-error/25 text-xs text-[var(--error)] font-medium shrink-0 transition-colors"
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
                <ExtensionsAndVoiceSection />
                {config && (
                  <>
                    <div className="rounded-2xl glass-card p-4 space-y-2.5">
                      <div className="font-medium text-[var(--foreground)]">Lifecycle Hooks</div>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={hookEvent}
                          onChange={(ev) => setHookEvent(ev.target.value as HookEvent)}
                          className="h-8 px-2.5 py-0 leading-normal rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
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
                          className="flex-1 h-8 px-2.5 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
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
                          className="h-8 px-3 rounded-xl glass-pill text-[var(--foreground)]"
                        >
                          Add
                        </button>
                      </div>
                      {config.hooks.map((h) => (
                        <div
                          key={h.id}
                          className="px-3 py-2 rounded-xl glass-well flex items-center justify-between gap-2"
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

                    <div className="rounded-2xl glass-card p-4 space-y-2.5">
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

                      <div className="px-3 py-2.5 rounded-xl glass-well shadow-[0_0_18px_-8px_var(--success)] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-mono text-[var(--foreground)]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)] shrink-0" />
                            <span>axonweft (Built-in Harness MCP)</span>
                          </div>
                          <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                            browser_open, browser_fetch, browser_capture, symbols_search, diagnostics, terminal_run, task_*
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
                          className="w-28 h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                        />
                        <input
                          value={mcpCmd}
                          onChange={(ev) => setMcpCmd(ev.target.value)}
                          placeholder="Command & args (e.g. npx -y @modelcontextprotocol/server-filesystem .)"
                          className="flex-1 h-8 px-2.5 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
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
                          className="h-8 px-3 rounded-xl glass-pill text-[var(--foreground)]"
                        >
                          Add
                        </button>
                      </div>
                      {config.mcpServers.map((m) => {
                        const probe = mcpProbeMap[m.id];
                        return (
                          <div
                            key={m.id}
                            className="px-3 py-2 rounded-xl glass-well space-y-1"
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
                                  className="h-6 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--foreground)]"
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

                <div className="rounded-2xl glass-card p-4 space-y-2.5">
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
                        className="h-8 px-2.5 py-0 leading-normal rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                      >
                        <option value="project">Project</option>
                        <option value="global">Global</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void refreshSkills()}
                        title="Rescan Skills"
                        className="h-8 w-8 rounded-xl glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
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
                      className="flex-1 min-w-[200px] h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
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
                      className="h-8 px-3 rounded-xl glass-gem font-medium disabled:opacity-40"
                    >
                      {installingSkill ? 'Installing...' : 'Install Git'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void installSkillFromFolder(skillScope)}
                      className="h-8 px-3 rounded-xl glass-pill text-[var(--foreground)]"
                    >
                      Import Folder
                    </button>
                    <button
                      type="button"
                      onClick={() => void installSkillFromFile(skillScope)}
                      className="h-8 px-3 rounded-xl glass-pill text-[var(--foreground)]"
                    >
                      Import .md
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCreateSkill((v) => !v)}
                      className="h-8 px-3 rounded-xl glass-pill text-[var(--foreground)] flex items-center gap-1"
                    >
                      <Plus size={11} strokeWidth={2} />
                      <span>New</span>
                    </button>
                  </div>

                  {showCreateSkill && (
                    <div className="rounded-xl glass-well p-3 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <input
                          value={newSkillName}
                          onChange={(ev) => setNewSkillName(ev.target.value)}
                          placeholder="Skill Name (e.g. Strict Rust)"
                          className="h-8 px-2.5 rounded-lg glass-card text-xs text-[var(--foreground)] focus:outline-none"
                        />
                        <input
                          value={newSkillDesc}
                          onChange={(ev) => setNewSkillDesc(ev.target.value)}
                          placeholder="Short description"
                          className="h-8 px-2.5 rounded-lg glass-card text-xs text-[var(--foreground)] focus:outline-none"
                        />
                      </div>
                      <textarea
                        rows={3}
                        value={newSkillBody}
                        onChange={(ev) => setNewSkillBody(ev.target.value)}
                        placeholder="Markdown instructions for this skill..."
                        className="w-full p-2.5 rounded-lg glass-card font-mono text-xs text-[var(--foreground)] focus:outline-none resize-y"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setShowCreateSkill(false)}
                          className="h-7 px-3 rounded-lg glass-pill text-[var(--muted-foreground)]"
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
                          className="h-7 px-3.5 rounded-lg glass-gem font-medium disabled:opacity-40"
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
                    className="w-full h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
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
                          className="px-3 py-2 rounded-xl glass-well flex items-center justify-between gap-2"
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

                <div className="rounded-2xl glass-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium text-[var(--foreground)]">
                      App &amp; Diagnostics (Axonweft v{appVersion})
                    </div>
                    {updateState.sha256 && updateState.status === 'ready' && (
                      <span
                        title={`SHA-256: ${updateState.sha256}`}
                        className="font-mono text-[10px] px-2 py-0.5 rounded-md bg-success/15 text-[var(--success)]"
                      >
                        SHA-256 verified
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-xl glass-well px-3.5 py-2.5">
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
                        className="h-8 px-2.5 py-0 leading-normal rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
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
                        className="h-8 px-3 rounded-xl glass-pill text-[var(--foreground)] inline-flex items-center gap-1.5 disabled:opacity-45"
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
                          className="h-8 px-3.5 rounded-xl glass-gem font-medium inline-flex items-center gap-1.5"
                        >
                          <Download size={12} strokeWidth={2} />
                          <span>Download v{updateState.latestVersion}</span>
                        </button>
                      )}

                      {updateState.status === 'ready' && updateState.latestVersion && (
                        <button
                          type="button"
                          onClick={() => void applyStagedUpdate()}
                          className="h-8 px-3.5 rounded-xl bg-[var(--success)] text-[var(--background)] shadow-[0_6px_18px_-4px_var(--success)] font-medium inline-flex items-center gap-1.5 hover:opacity-95"
                        >
                          <RefreshCw size={12} strokeWidth={2} />
                          <span>Update &amp; Restart (v{updateState.latestVersion})</span>
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleExportLogs()}
                      className="h-8 px-3 rounded-xl glass-pill text-[var(--foreground)] flex items-center gap-1.5"
                    >
                      <Download size={12} strokeWidth={1.75} />
                      <span>Export Redacted Logs</span>
                    </button>
                  </div>

                  {(updateState.status === 'downloading' || updateState.status === 'verifying') &&
                    updateState.percent !== null && (
                      <div className="space-y-1">
                        <div className="h-1.5 rounded-full glass-well overflow-hidden">
                          <div
                            style={{
                              width: `${Math.min(100, Math.max(0, Math.round(updateState.percent)))}%`,
                            }}
                            className="h-full glass-slider-fill transition-all"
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
