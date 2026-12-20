import { ArrowRight, FolderOpen, Palette, RefreshCw, Settings } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { ProviderIcon } from '../ui/ProviderIcon';
import { AxonweftBlockWordmark } from '../ui/StudioArtwork';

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
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);

  const recent = globalConfig?.recentFolders ?? [];
  const enabledProviders = providers.filter((p) => p.enabled);
  const connectedProviders = enabledProviders.filter(
    (p) => p.installed && p.authenticated && p.models.length > 0
  );
  const connectedCount = connectedProviders.length;

  return (
    <section className="flex-1 min-h-0 bg-[var(--content)] flex items-center justify-center p-6 overflow-y-auto hairline-scroll">
      <div className="w-full max-w-lg rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-elevated overflow-hidden">
        <div className="p-6 pb-5 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <AxonweftBlockWordmark cell={6} gap={1.5} className="text-[var(--foreground)]" />
            <span className="px-2 py-0.5 rounded-md bg-[var(--background)] border border-[var(--border)] font-mono text-[11px] text-[var(--muted-foreground)] shrink-0">
              v{appVersion}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[1.25fr_1fr] gap-2">
            <button
              type="button"
              onClick={() => void openFolderPicker()}
              className="h-9 px-3.5 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium hover:opacity-95 flex items-center justify-between gap-2 transition-all btn-tactile btn-primary-depth"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <FolderOpen size={14} strokeWidth={1.75} className="shrink-0" />
                <span className="truncate">Open Project Folder</span>
              </span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/15 font-mono text-[10px] shrink-0">
                Ctrl+O
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => openSettings('providers')}
              className="h-9 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] flex items-center justify-between gap-2 transition-all btn-tactile"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                {connectedCount > 0 ? (
                  <span className="inline-flex items-center gap-1 text-[var(--muted-foreground)] shrink-0">
                    {connectedProviders.slice(0, 3).map((p) => (
                      <ProviderIcon key={p.id} providerId={p.id} size={12} />
                    ))}
                  </span>
                ) : (
                  <Settings size={13} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                )}
                <span className="truncate">
                  {connectedCount > 0
                    ? `${connectedCount} ${connectedCount === 1 ? 'CLI' : 'CLIs'} Ready`
                    : 'Configure CLIs'}
                </span>
              </span>
              <ArrowRight size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
            </button>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-medium text-[var(--muted-foreground)]">
              Recent Workspaces
            </div>

            {recent.length === 0 ? (
              <div className="rounded-lg bg-[var(--background)] border border-[var(--border)] surface-well px-3.5 py-4 text-xs text-muted-foreground/80">
                No recent workspaces yet. Open any local folder to begin.
              </div>
            ) : (
              <div className="rounded-lg bg-[var(--background)] border border-[var(--border)] surface-well divide-y divide-border/60 max-h-56 overflow-y-auto hairline-scroll">
                {recent.map((folderPath) => {
                  const segments = folderPath.split(/[\\/]/).filter(Boolean);
                  const name = segments[segments.length - 1] || folderPath;
                  const parentDir = formatParentPath(folderPath);
                  return (
                    <button
                      key={folderPath}
                      type="button"
                      title={folderPath}
                      onClick={() => void openWorkspaceFolder(folderPath)}
                      className="group w-full h-9 px-3 hover:bg-card/65 text-left flex items-center justify-between gap-3 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <FolderOpen
                          size={13}
                          strokeWidth={1.75}
                          className="text-[var(--muted-foreground)] group-hover:text-[var(--foreground)] transition-colors shrink-0"
                        />
                        <span className="text-xs font-medium text-[var(--foreground)] truncate">
                          {name}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-2 min-w-0 shrink-0 max-w-[54%]">
                        {parentDir && (
                          <span className="text-[11px] font-mono text-[var(--muted-foreground)] truncate">
                            {parentDir}
                          </span>
                        )}
                        <ArrowRight
                          size={11}
                          strokeWidth={1.75}
                          className="text-[var(--muted-foreground)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-2.5 bg-background/55 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)]">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            {enabledProviders.map((p) => {
              const ready = p.installed && p.authenticated && p.models.length > 0;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => openSettings('providers')}
                  title={p.statusDetail}
                  className={`inline-flex items-center gap-1.5 font-mono transition-colors ${
                    ready
                      ? 'text-[var(--foreground)] hover:opacity-85'
                      : 'text-muted-foreground/75 hover:text-[var(--foreground)]'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      ready ? 'bg-[var(--success)]' : 'bg-muted-foreground/40'
                    }`}
                  />
                  <span>{p.shortName}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void checkForUpdates({ silent: false })}
              className="hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
            >
              <RefreshCw size={11} strokeWidth={1.75} />
              <span>Updates</span>
            </button>
            <button
              type="button"
              onClick={() => openSettings('appearance')}
              className="hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
            >
              <Palette size={11} strokeWidth={1.75} />
              <span>Appearance</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
