import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  Cpu,
  FolderOpen,
  Loader2,
  SlidersHorizontal,
  Terminal,
  X,
} from 'lucide-react';
import { tauriApi } from '../../lib/tauriApi';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { WslDistroInfo } from '../../types/domain';
import { ProviderIcon } from '../ui/ProviderIcon';
import { AxonweftLogoMark } from '../ui/StudioArtwork';

function formatParentPath(folderPath: string): string {
  const normalized = folderPath.replace(/[\\/]+$/, '');
  const lastSep = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
  if (lastSep <= 0) return '';
  const parent = normalized.slice(0, lastSep);
  return parent.replace(/^[A-Za-z]:\\Users\\[^\\]+/i, '~').replace(/^\/(?:Users|home)\/[^/]+/, '~');
}

export function StartScreen() {
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const providers = useWorkspaceStore((s) => s.providers);
  const detectingProviders = useWorkspaceStore((s) => s.detectingProviders);
  const appVersion = useWorkspaceStore((s) => s.appVersion);
  const updateState = useWorkspaceStore((s) => s.updateState);
  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openWorkspaceFolder = useWorkspaceStore((s) => s.openWorkspaceFolder);
  const removeRecentFolder = useWorkspaceStore((s) => s.removeRecentFolder);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const updateGlobalConfig = useWorkspaceStore((s) => s.updateGlobalConfig);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const downloadAndInstallUpdate = useWorkspaceStore((s) => s.downloadAndInstallUpdate);
  const applyStagedUpdate = useWorkspaceStore((s) => s.applyStagedUpdate);

  const [wslDistros, setWslDistros] = useState<WslDistroInfo[]>([]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
    void tauriApi.getWslDistros().then(setWslDistros).catch(() => {});
  }, []);

  const recent = globalConfig?.recentFolders ?? [];
  const enabledProviders = providers.filter((p) => p.enabled);
  const readyCount = enabledProviders.filter(
    (p) => p.installed && p.authenticated && p.models.length > 0
  ).length;

  const isUpdateAvailable = updateState.status === 'available';
  const isUpdateReady = updateState.status === 'ready';
  const isUpdateBusy =
    updateState.status === 'checking' ||
    updateState.status === 'downloading' ||
    updateState.status === 'verifying' ||
    updateState.status === 'installing';

  const handleUpdateClick = () => {
    if (isUpdateBusy) return;
    if (isUpdateReady) {
      void applyStagedUpdate();
    } else if (isUpdateAvailable) {
      void downloadAndInstallUpdate();
    } else {
      void checkForUpdates({ silent: false });
    }
  };

  return (
    <main className="relative flex-1 min-h-0 flex flex-col items-center px-6 sm:px-10 py-6 overflow-y-auto overflow-x-hidden hairline-scroll select-none">
      {/* Velvety open-air backdrop */}
      <div
        aria-hidden="true"
        style={{
          background:
            'radial-gradient(ellipse 46% 38% at 46% 32%, rgba(255, 255, 255, 0.04) 0%, transparent 72%), radial-gradient(ellipse 44% 34% at 64% 24%, color-mix(in srgb, var(--ambient-2) 34%, transparent) 0%, transparent 74%), radial-gradient(ellipse 46% 32% at 42% 82%, color-mix(in srgb, var(--ambient-3) 34%, transparent) 0%, transparent 74%), radial-gradient(ellipse 80% 80% at 50% 50%, color-mix(in srgb, var(--surface-well) 68%, transparent) 0%, color-mix(in srgb, var(--surface-well) 92%, transparent) 100%)',
        }}
        className="pointer-events-none fixed inset-0"
      />

      <div className="relative z-10 w-full max-w-[820px] my-auto flex flex-col gap-7 animate-panel-in">
        {/* Centered floating emblem */}
        <div className="flex flex-col items-center gap-2.5">
          <div className="relative flex items-center justify-center">
            <span
              aria-hidden="true"
              style={{
                background:
                  'radial-gradient(circle, color-mix(in srgb, var(--accent) 44%, transparent) 0%, color-mix(in srgb, var(--ambient-2) 26%, transparent) 44%, transparent 74%)',
              }}
              className="absolute -inset-10 rounded-full blur-2xl pointer-events-none"
            />
            <AxonweftLogoMark size={56} glow />
          </div>
          <div className="text-center flex flex-col items-center gap-0.5">
            <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--foreground)]">
              Axonweft
            </h1>
            <button
              type="button"
              disabled={isUpdateBusy}
              onClick={handleUpdateClick}
              title={
                isUpdateReady
                  ? `Install v${updateState.latestVersion ?? ''} and restart`
                  : isUpdateAvailable
                    ? `Download and install v${updateState.latestVersion ?? ''}`
                    : 'Check for updates'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[var(--radius-sm)] text-[11.5px] font-mono transition-all disabled:opacity-70 ${
                isUpdateReady
                  ? 'glass-pill text-[var(--success)]'
                  : isUpdateAvailable
                    ? 'glass-pill text-[var(--accent)]'
                    : 'text-muted-foreground/75 hover:text-[var(--foreground)] hover:bg-white/[0.045]'
              }`}
            >
              {isUpdateBusy ? (
                <Loader2 size={11} strokeWidth={2} className="animate-spin text-[var(--accent)]" />
              ) : isUpdateAvailable || isUpdateReady ? (
                <ArrowDownToLine size={11} strokeWidth={2} />
              ) : null}
              <span>
                {isUpdateReady
                  ? `Restart to Install v${updateState.latestVersion}`
                  : isUpdateAvailable
                    ? `Download & Install v${updateState.latestVersion}`
                    : updateState.status === 'checking'
                      ? 'Checking updates...'
                      : `v${appVersion}`}
              </span>
            </button>
          </div>
        </div>

        {/* First-run nudge only when zero providers are ready */}
        {readyCount === 0 && globalConfig && !globalConfig.onboardingCompleted && (
          <div className="max-w-[540px] mx-auto w-full px-3.5 py-2.5 rounded-[var(--radius-md)] bg-accent/10 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <Cpu size={14} className="text-[var(--accent)] shrink-0" />
              <span className="text-foreground/90 truncate">
                Connect a CLI, API key, or local Ollama/LM Studio model to begin.
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => openSettings('providers')}
                className="h-6 px-2.5 rounded-[var(--radius-xs)] glass-gem text-[11px] font-medium"
              >
                Setup AI
              </button>
              <button
                type="button"
                title="Dismiss"
                onClick={() => void updateGlobalConfig({ onboardingCompleted: true })}
                className="h-6 w-6 rounded-[var(--radius-xs)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <X size={11} />
              </button>
            </div>
          </div>
        )}

        {/* Balanced 2-Column Open-Air Layout (triggers at 640px+) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5 items-start">
          {/* Left Column: Start Actions + Recent Folders */}
          <div className="space-y-6 min-w-0">
            <nav aria-label="Start actions" className="space-y-1">
              <div className="px-3 text-[11.5px] font-medium text-muted-foreground/75 pb-1">
                Start
              </div>

              <button
                type="button"
                onClick={() => void openFolderPicker()}
                className="group w-full px-3 py-2.5 rounded-[var(--radius-md)] hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.45)] flex items-center justify-between gap-3 transition-all duration-150"
              >
                <span className="flex items-center gap-3 text-[13.5px] font-medium text-[var(--foreground)]">
                  <FolderOpen
                    size={15}
                    strokeWidth={1.8}
                    className="text-[var(--accent)] opacity-90 group-hover:opacity-100 shrink-0"
                  />
                  <span>Open Folder</span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <kbd className="glass-keycap min-w-[36px] h-[22px] px-1.5 text-[10px]">CTRL</kbd>
                  <kbd className="glass-keycap min-w-[22px] h-[22px] px-1.5 text-[10px]">O</kbd>
                </span>
              </button>

              <button
                type="button"
                onClick={() => openSettings('providers')}
                className="group w-full px-3 py-2.5 rounded-[var(--radius-md)] hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.45)] flex items-center justify-between gap-3 transition-all duration-150"
              >
                <span className="flex items-center gap-3 text-[13.5px] font-medium text-[var(--foreground)]">
                  <Cpu
                    size={15}
                    strokeWidth={1.8}
                    className="text-[var(--muted-foreground)] group-hover:text-[var(--accent)] transition-colors shrink-0"
                  />
                  <span>Setup AI Models &amp; Local AI</span>
                </span>
                <span className="font-mono text-[11px] text-muted-foreground/75 tabular-nums shrink-0">
                  {readyCount}/{enabledProviders.length} ready
                </span>
              </button>

              <button
                type="button"
                onClick={() => openSettings('appearance')}
                className="group w-full px-3 py-2.5 rounded-[var(--radius-md)] hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.45)] flex items-center justify-between gap-3 transition-all duration-150"
              >
                <span className="flex items-center gap-3 text-[13.5px] font-medium text-[var(--foreground)]">
                  <SlidersHorizontal
                    size={15}
                    strokeWidth={1.8}
                    className="text-[var(--muted-foreground)] group-hover:text-[var(--accent)] transition-colors shrink-0"
                  />
                  <span>Settings</span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <kbd className="glass-keycap min-w-[36px] h-[22px] px-1.5 text-[10px]">CTRL</kbd>
                  <kbd className="glass-keycap min-w-[22px] h-[22px] px-1.5 text-[10px]">,</kbd>
                </span>
              </button>
            </nav>

            <section aria-label="Recent folders" className="space-y-1.5">
              <div className="px-3 text-[11.5px] font-medium text-muted-foreground/75">
                Recent Folders
              </div>
              {!globalConfig ? (
                <div className="space-y-1">
                  {[118, 96, 132, 108].map((w, idx) => (
                    <div
                      key={idx}
                      className="px-3 py-2 rounded-[var(--radius-md)] bg-white/[0.02] flex items-center justify-between gap-4"
                    >
                      <div
                        className="h-3.5 rounded-[var(--radius-sm)] skeleton-shimmer"
                        style={{ width: `${w}px` }}
                      />
                      <div className="h-3 w-28 rounded-[var(--radius-sm)] skeleton-shimmer skeleton-shimmer-subtle" />
                    </div>
                  ))}
                </div>
              ) : recent.length === 0 ? (
                <div className="px-3 py-2 text-[12px] text-muted-foreground/60">
                  No recent folders yet. Open a project folder to start.
                </div>
              ) : (
                <div className="space-y-0.5 max-h-[240px] overflow-y-auto hairline-scroll">
                  {recent.slice(0, 8).map((folderPath) => {
                    const segments = folderPath.split(/[\\/]/).filter(Boolean);
                    const name = segments[segments.length - 1] || folderPath;
                    const parentDir = formatParentPath(folderPath);
                    return (
                      <div
                        key={folderPath}
                        className="group relative flex items-center px-3 py-2 rounded-[var(--radius-md)] hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.42)] transition-all duration-150"
                      >
                        <button
                          type="button"
                          title={folderPath}
                          onClick={() => void openWorkspaceFolder(folderPath)}
                          className="flex-1 min-w-0 flex items-center justify-between gap-4 text-left group-hover:pr-6 transition-[padding] duration-150"
                        >
                          <span className="text-[13px] font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)] transition-colors shrink-0 max-w-[140px] truncate">
                            {name}
                          </span>
                          <span className="font-mono text-[11.5px] text-muted-foreground/70 min-w-0 truncate text-right">
                            {parentDir || folderPath}
                          </span>
                        </button>
                        <button
                          type="button"
                          title="Remove from recent folders"
                          onClick={() => void removeRecentFolder(folderPath)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] opacity-0 group-hover:opacity-100 hover:text-[var(--error)] hover:bg-white/[0.08] transition-all shrink-0"
                        >
                          <X size={11} strokeWidth={1.85} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right Column: AI Providers + WSL2 Environments */}
          <div className="space-y-6 min-w-0">
            <section aria-label="Providers" className="space-y-1.5">
              <div className="px-3 flex items-center justify-between gap-2 text-[11.5px]">
                <span className="font-medium text-muted-foreground/75">AI Providers</span>
                <button
                  type="button"
                  onClick={() => openSettings('providers')}
                  className="font-mono text-[11px] text-muted-foreground/75 hover:text-[var(--accent)] transition-colors"
                >
                  Configure
                </button>
              </div>
              <div className="space-y-0.5 max-h-[300px] overflow-y-auto hairline-scroll">
                {detectingProviders && enabledProviders.length === 0
                  ? [104, 122, 92, 114].map((w, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-4 px-3 py-2 rounded-[var(--radius-md)] bg-white/[0.02]"
                      >
                        <div className="flex items-center gap-3">
                          <div className="h-4 w-4 rounded-[var(--radius-sm)] skeleton-shimmer shrink-0" />
                          <div
                            className="h-3.5 rounded-[var(--radius-sm)] skeleton-shimmer"
                            style={{ width: `${w}px` }}
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="h-3 w-16 rounded-[var(--radius-sm)] skeleton-shimmer skeleton-shimmer-subtle" />
                          <div className="h-2 w-2 rounded-full skeleton-shimmer" />
                        </div>
                      </div>
                    ))
                  : enabledProviders.map((p) => {
                  const ready = p.installed && p.authenticated && p.models.length > 0;
                  const needsSetup = p.installed && !ready;
                  const statusLabel = ready
                    ? `${p.models.length} model${p.models.length === 1 ? '' : 's'}`
                    : needsSetup
                      ? 'Sign in'
                      : 'Not connected';
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => openSettings('providers')}
                      title={p.statusDetail}
                      className="group w-full flex items-center justify-between gap-4 px-3 py-2 rounded-[var(--radius-md)] hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.42)] transition-all duration-150 text-left"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span className="shrink-0 flex items-center">
                          <ProviderIcon providerId={p.id} size={14} />
                        </span>
                        <span className="text-[13px] font-medium text-[var(--foreground)] group-hover:text-[var(--accent)] transition-colors truncate">
                          {p.shortName}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-2 font-mono text-[11.5px] shrink-0">
                        <span
                          className={
                            ready
                              ? 'text-muted-foreground/75'
                              : needsSetup
                                ? 'text-[var(--warning)]'
                                : 'text-muted-foreground/55'
                          }
                        >
                          {statusLabel}
                        </span>
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            ready
                              ? 'bg-[var(--success)] shadow-[0_0_8px_var(--success)]'
                              : needsSetup
                                ? 'bg-[var(--warning)] shadow-[0_0_8px_var(--warning)]'
                                : 'bg-muted-foreground/40'
                          }`}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {wslDistros.length > 0 && (
              <section aria-label="WSL2 Environments" className="space-y-1.5">
                <div className="px-3 text-[11.5px] font-medium text-muted-foreground/75">
                  WSL2 Environments
                </div>
                <div className="space-y-0.5">
                  {wslDistros.slice(0, 4).map((d) => (
                    <button
                      key={d.name}
                      type="button"
                      onClick={() => void openWorkspaceFolder(d.uncRoot)}
                      className="group w-full flex items-center justify-between gap-4 px-3 py-2 rounded-[var(--radius-md)] hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.42)] transition-all duration-150 text-left"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Terminal size={13} className="text-[var(--accent)] opacity-80 shrink-0" />
                        <span className="text-[13px] font-medium text-[var(--foreground)] group-hover:text-[var(--accent)] truncate">
                          {d.name}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground/70 truncate">
                        {d.uncRoot}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
