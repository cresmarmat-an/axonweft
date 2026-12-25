import {
  ArrowRight,
  FolderOpen,
  Keyboard,
  Palette,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';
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
  const appVersion = useWorkspaceStore((s) => s.appVersion);
  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openWorkspaceFolder = useWorkspaceStore((s) => s.openWorkspaceFolder);
  const removeRecentFolder = useWorkspaceStore((s) => s.removeRecentFolder);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);

  const recent = globalConfig?.recentFolders ?? [];
  const enabledProviders = providers.filter((p) => p.enabled);
  const connectedProviders = enabledProviders.filter(
    (p) => p.installed && p.authenticated && p.models.length > 0
  );
  const totalModels = connectedProviders.reduce((sum, p) => sum + p.models.length, 0);

  return (
    <section className="relative flex-1 min-h-0 bg-[var(--content)] flex items-center justify-center p-6 overflow-y-auto hairline-scroll">
      <div
        aria-hidden="true"
        style={{
          background:
            'radial-gradient(ellipse 68% 48% at 50% 18%, color-mix(in srgb, var(--accent) 12%, transparent) 0%, transparent 72%)',
        }}
        className="pointer-events-none absolute inset-0"
      />

      <div className="relative w-full max-w-3xl rounded-2xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-elevated overflow-hidden">
        <div className="p-6 sm:p-7 border-b border-[var(--border)] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <AxonweftLogoMark size={42} glow />
            <div className="flex items-center gap-2.5 min-w-0">
              <h1 className="text-xl font-semibold tracking-[-0.03em] text-[var(--foreground)] m-0">
                Axon<span className="text-[var(--accent)]">weft</span>
              </h1>
              <span className="px-2 py-0.5 rounded-md bg-[var(--background)] border border-[var(--border)] font-mono text-[11px] text-[var(--muted-foreground)] shrink-0">
                v{appVersion}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void openFolderPicker()}
            className="h-9 px-4 rounded-xl bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-semibold hover:opacity-95 inline-flex items-center gap-2.5 transition-all btn-tactile btn-primary-depth shrink-0"
          >
            <FolderOpen size={14} strokeWidth={2} />
            <span>Open Project Folder</span>
            <kbd className="px-1.5 py-0.5 rounded bg-black/15 font-mono text-[10px] font-normal">
              Ctrl+O
            </kbd>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[1.25fr_0.95fr] divide-y md:divide-y-0 md:divide-x divide-[var(--border)]">
          <div className="p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
                Recent Workspaces
              </span>
              {recent.length > 0 && (
                <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                  {recent.length}
                </span>
              )}
            </div>

            {recent.length === 0 ? (
              <div className="rounded-xl bg-[var(--background)] border border-[var(--border)] surface-well px-4 py-8 text-center space-y-2">
                <FolderOpen size={18} strokeWidth={1.75} className="mx-auto text-[var(--muted-foreground)]" />
                <div className="text-xs text-[var(--muted-foreground)]">
                  No recent workspaces yet. Open any local repository to begin.
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-[var(--background)] border border-[var(--border)] surface-well divide-y divide-border/60 max-h-[268px] overflow-y-auto hairline-scroll">
                {recent.map((folderPath) => {
                  const segments = folderPath.split(/[\\/]/).filter(Boolean);
                  const name = segments[segments.length - 1] || folderPath;
                  const parentDir = formatParentPath(folderPath);
                  return (
                    <div
                      key={folderPath}
                      className="group flex items-center justify-between gap-2 px-3 py-2 hover:bg-card/65 transition-colors"
                    >
                      <button
                        type="button"
                        title={folderPath}
                        onClick={() => void openWorkspaceFolder(folderPath)}
                        className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                      >
                        <FolderOpen
                          size={14}
                          strokeWidth={1.75}
                          className="text-[var(--accent)] opacity-75 group-hover:opacity-100 transition-opacity shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-[var(--foreground)] truncate">
                            {name}
                          </div>
                          {parentDir && (
                            <div className="text-[11px] font-mono text-[var(--muted-foreground)] truncate">
                              {parentDir}
                            </div>
                          )}
                        </div>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          title="Open workspace"
                          onClick={() => void openWorkspaceFolder(folderPath)}
                          className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] opacity-0 group-hover:opacity-100 hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-all"
                        >
                          <ArrowRight size={12} strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          title="Remove from recent list"
                          onClick={() => void removeRecentFolder(folderPath)}
                          className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] opacity-0 group-hover:opacity-100 hover:text-[var(--error)] hover:bg-[var(--card)] transition-all"
                        >
                          <X size={11} strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="p-6 space-y-3 bg-background/25">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
                Connected AI Engines
              </span>
              <button
                type="button"
                onClick={() => openSettings('providers')}
                className="text-[11px] text-[var(--accent)] hover:underline inline-flex items-center gap-1"
              >
                <span>Configure</span>
                <ArrowRight size={10} strokeWidth={2} />
              </button>
            </div>

            <div className="space-y-2">
              {enabledProviders.map((p) => {
                const ready = p.installed && p.authenticated && p.models.length > 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openSettings('providers')}
                    title={p.statusDetail}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--background)] border border-[var(--border)] hover:border-accent/45 flex items-center justify-between gap-2.5 text-left transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-[var(--card)] border border-[var(--card-border)] flex items-center justify-center shrink-0">
                        <ProviderIcon providerId={p.id} size={14} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[var(--foreground)] truncate">
                          {p.name}
                        </div>
                        <div className="text-[11px] font-mono text-[var(--muted-foreground)] truncate">
                          {ready
                            ? `${p.models.length} live ${p.models.length === 1 ? 'model' : 'models'}`
                            : p.installed
                              ? 'Sign in required'
                              : 'Not detected'}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        ready
                          ? 'bg-[var(--success)]'
                          : p.installed
                            ? 'bg-[var(--warning)]'
                            : 'bg-muted-foreground/35'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <div className="pt-1 text-[11px] text-[var(--muted-foreground)] leading-relaxed">
              {connectedProviders.length > 0 ? (
                <span>
                  <strong className="text-[var(--foreground)] font-medium">
                    {connectedProviders.length}
                  </strong>{' '}
                  {connectedProviders.length === 1 ? 'engine' : 'engines'} ready with{' '}
                  <strong className="text-[var(--foreground)] font-medium">{totalModels}</strong>{' '}
                  live models across chat, subagents, and workflows.
                </span>
              ) : (
                <span>Connect Claude, Antigravity, Codex, or Direct API to start building.</span>
              )}
            </div>
          </div>
        </div>

        <div className="px-6 py-2.5 bg-background/55 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)]">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => openSettings('providers')}
              className="hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
            >
              <Settings size={11} strokeWidth={1.75} />
              <span>Providers</span>
            </button>
            <button
              type="button"
              onClick={() => openSettings('appearance')}
              className="hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
            >
              <Palette size={11} strokeWidth={1.75} />
              <span>Appearance</span>
            </button>
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
            >
              <Keyboard size={11} strokeWidth={1.75} />
              <span>Shortcuts</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void checkForUpdates({ silent: false })}
            className="hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
          >
            <RefreshCw size={11} strokeWidth={1.75} />
            <span>Check Updates</span>
          </button>
        </div>
      </div>
    </section>
  );
}
