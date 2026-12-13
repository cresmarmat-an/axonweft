import { FolderOpen, Palette } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function StartScreen() {
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const providers = useWorkspaceStore((s) => s.providers);
  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openWorkspaceFolder = useWorkspaceStore((s) => s.openWorkspaceFolder);
  const openSettings = useWorkspaceStore((s) => s.openSettings);

  const primaryReady = providers.find((p) => p.installed && p.authenticated && p.enabled);
  const recent = globalConfig?.recentFolders ?? [];

  return (
    <section className="flex-1 min-h-0 dot-grid flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl bg-[var(--sidebar)] border border-[var(--card-border)] p-6 space-y-5 surface-elevated">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-[var(--card)] border border-[var(--border)] flex items-center justify-center text-[var(--foreground)] shrink-0">
            <FolderOpen size={18} strokeWidth={1.75} />
          </div>
          <div className="space-y-1 min-w-0">
            <h1 className="text-sm font-semibold tracking-[-0.015em] text-[var(--foreground)]">
              Open a project folder in Axonweft
            </h1>
            <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
              Logic graphs, compiled specs, and chat history stay locally inside{' '}
              <span className="font-mono text-[var(--foreground)]">&lt;folder&gt;/.axonweft/</span>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void openFolderPicker()}
            className="h-9 px-3 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium hover:opacity-90 flex items-center justify-center gap-2 transition-all btn-tactile"
          >
            <FolderOpen size={14} strokeWidth={1.75} />
            <span>Open Folder</span>
          </button>

          <button
            type="button"
            onClick={() => openSettings('providers')}
            className="h-9 px-3 rounded-lg bg-[var(--background)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] flex items-center justify-center gap-2 transition-all btn-tactile"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                primaryReady ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
              }`}
            />
            <span className="truncate">
              {primaryReady ? `${primaryReady.shortName}: Ready` : 'Configure CLIs'}
            </span>
          </button>
        </div>

        <div className="pt-3.5 border-t border-[var(--border)] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--muted-foreground)]">
              Recent Folders
            </span>
            <button
              type="button"
              onClick={() => openSettings('appearance')}
              className="text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
            >
              <Palette size={11} strokeWidth={1.75} />
              <span>Appearance</span>
            </button>
          </div>
          {recent.length === 0 ? (
            <div className="text-xs text-[var(--muted-foreground)]/75 py-1">
              No recent folders yet.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto hairline-scroll">
              {recent.map((folderPath) => {
                const segments = folderPath.split(/[\\/]/);
                const name = segments[segments.length - 1] || folderPath;
                return (
                  <button
                    key={folderPath}
                    type="button"
                    onClick={() => void openWorkspaceFolder(folderPath)}
                    className="w-full px-3 py-2 rounded-lg bg-[var(--background)] border border-[var(--border)] hover:border-[var(--muted-foreground)] text-left flex items-center justify-between gap-3 transition-colors"
                  >
                    <span className="text-xs font-medium text-[var(--foreground)] shrink-0">
                      {name}
                    </span>
                    <span className="text-xs font-mono text-[var(--muted-foreground)] truncate">
                      {folderPath}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
