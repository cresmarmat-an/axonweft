import { ArrowRight, FolderOpen, Palette, RefreshCw, Settings } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { ProviderIcon } from '../ui/ProviderIcon';
import { AxonweftBlockWordmark } from '../ui/StudioArtwork';

export function StartScreen() {
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const providers = useWorkspaceStore((s) => s.providers);
  const appVersion = useWorkspaceStore((s) => s.appVersion);
  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openWorkspaceFolder = useWorkspaceStore((s) => s.openWorkspaceFolder);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);

  const recent = globalConfig?.recentFolders ?? [];
  const connectedCount = providers.filter(
    (p) => p.installed && p.authenticated && p.enabled && p.models.length > 0
  ).length;

  return (
    <section className="flex-1 min-h-0 bg-[var(--content)] flex items-center justify-center p-6 overflow-y-auto hairline-scroll">
      <div className="w-full max-w-xl space-y-6">
        <div className="rounded-2xl bg-[var(--sidebar)] border border-[var(--card-border)] p-7 space-y-6 surface-elevated">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <AxonweftBlockWordmark cell={6} gap={1.5} className="text-[var(--foreground)]" />
              <span className="px-2 py-0.5 rounded-md bg-[var(--background)] border border-[var(--border)] font-mono text-[11px] text-[var(--muted-foreground)]">
                v{appVersion}
              </span>
            </div>
            <p className="text-xs text-[var(--muted-foreground)] leading-relaxed max-w-lg">
              Multi-CLI AI coding studio with persistent project memory, cross-model subagents,
              visual workflow canvases, built-in browser, and rich media previews stored locally
              inside <span className="font-mono text-[var(--foreground)]">.axonweft/</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {providers
              .filter((p) => p.enabled)
              .map((p) => {
                const ready = p.installed && p.authenticated && p.models.length > 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openSettings('providers')}
                    title={p.statusDetail}
                    className={`h-7 px-2.5 rounded-lg border text-[11px] font-mono inline-flex items-center gap-1.5 transition-colors ${
                      ready
                        ? 'bg-[var(--background)] border-[var(--card-border)] text-[var(--foreground)] hover:border-[var(--muted-foreground)]'
                        : 'bg-[var(--background)]/50 border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <ProviderIcon providerId={p.id} size={12} />
                    <span>{p.shortName}</span>
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        ready ? 'bg-[var(--success)]' : 'bg-[var(--muted-foreground)]/40'
                      }`}
                    />
                  </button>
                );
              })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void openFolderPicker()}
              className="h-9 px-3.5 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium hover:opacity-95 flex items-center justify-between gap-2 transition-all btn-tactile btn-primary-depth"
            >
              <span className="inline-flex items-center gap-2">
                <FolderOpen size={14} strokeWidth={1.75} />
                <span>Open Project Folder</span>
              </span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/15 font-mono text-[10px]">Ctrl+O</kbd>
            </button>

            <button
              type="button"
              onClick={() => openSettings('providers')}
              className="h-9 px-3.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] flex items-center justify-between gap-2 transition-all btn-tactile"
            >
              <span className="inline-flex items-center gap-2">
                <Settings size={13} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                <span>
                  {connectedCount > 0
                    ? `${connectedCount} ${connectedCount === 1 ? 'CLI' : 'CLIs'} Connected`
                    : 'Configure Local CLIs'}
                </span>
              </span>
              <ArrowRight size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
            </button>
          </div>

          <div className="pt-4 border-t border-[var(--border)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--muted-foreground)]">
                Recent Workspaces
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void checkForUpdates({ silent: false })}
                  className="text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
                >
                  <RefreshCw size={11} strokeWidth={1.75} />
                  <span>Check Updates</span>
                </button>
                <button
                  type="button"
                  onClick={() => openSettings('appearance')}
                  className="text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
                >
                  <Palette size={11} strokeWidth={1.75} />
                  <span>Appearance</span>
                </button>
              </div>
            </div>

            {recent.length === 0 ? (
              <div className="rounded-lg bg-[var(--background)] border border-[var(--border)] surface-well px-3 py-3 text-xs text-[var(--muted-foreground)]/80">
                No recent workspaces yet. Open any local repository folder to begin.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto hairline-scroll">
                {recent.map((folderPath) => {
                  const segments = folderPath.split(/[\\/]/);
                  const name = segments[segments.length - 1] || folderPath;
                  return (
                    <button
                      key={folderPath}
                      type="button"
                      onClick={() => void openWorkspaceFolder(folderPath)}
                      className="group w-full px-3 py-2 rounded-lg bg-[var(--background)] border border-[var(--border)] hover:border-[var(--muted-foreground)] surface-well text-left flex items-center justify-between gap-3 transition-colors"
                    >
                      <span className="text-xs font-medium text-[var(--foreground)] shrink-0">
                        {name}
                      </span>
                      <span className="text-[11px] font-mono text-[var(--muted-foreground)] truncate">
                        {folderPath}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
