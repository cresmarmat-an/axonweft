import { useEffect, useMemo, useState } from 'react';
import {
  Folder,
  FolderOpen,
  FolderTree,
  Lock,
  LogOut,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

const EMPTY_FOLDERS: string[] = [];

function basenameOfPath(folderPath: string): string {
  const parts = folderPath.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || folderPath;
}

function parentDirOfPath(folderPath: string): string {
  const normalized = folderPath.replace(/[\\/]+$/, '');
  const idx = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
  if (idx <= 0) return '';
  return normalized
    .slice(0, idx)
    .replace(/^[A-Za-z]:\\Users\\[^\\]+/i, '~')
    .replace(/^\/(?:Users|home)\/[^/]+/, '~');
}

/*
    Floating Workspace Drawer starting strictly below the TitleBar at left=0
    (covering the 48px Activity Rail and left workspace edge without displacing
    or shrinking any docked panes).
*/
export function WorkspaceDrawer() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const folderName = useWorkspaceStore((s) => s.folderName);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const files = useWorkspaceStore((s) => s.files);
  const config = useWorkspaceStore((s) => s.config);
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const recentFolders = globalConfig?.recentFolders ?? EMPTY_FOLDERS;
  const airGapped = Boolean(globalConfig?.privacy?.airGappedMode);

  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openWorkspaceFolder = useWorkspaceStore((s) => s.openWorkspaceFolder);
  const closeWorkspaceFolder = useWorkspaceStore((s) => s.closeWorkspaceFolder);
  const setMonorepoScope = useWorkspaceStore((s) => s.setMonorepoScope);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);

  const setWorkspaceDrawerOpen = useLayoutStore((s) => s.setWorkspaceDrawerOpen);

  const [query, setQuery] = useState('');

  useEffect(() => {
    useWorkspaceStore.getState().pushOverlayBlock();
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setWorkspaceDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      useWorkspaceStore.getState().popOverlayBlock();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [setWorkspaceDrawerOpen]);

  const topLevelDirs = useMemo(() => {
    const dirs = files
      .filter((f) => f.isDir && f.depth === 0 && !f.isAxonweft)
      .map((f) => f.path);
    return Array.from(new Set(dirs)).sort((a, b) => a.localeCompare(b));
  }, [files]);

  const activeScope = config?.scopePath?.trim() || null;
  const trimmedQ = query.trim().toLowerCase();

  const filteredFolders = useMemo(() => {
    const list = recentFolders.slice(0, 12);
    if (!trimmedQ) return list;
    return list.filter(
      (fp) =>
        basenameOfPath(fp).toLowerCase().includes(trimmedQ) ||
        fp.toLowerCase().includes(trimmedQ)
    );
  }, [recentFolders, trimmedQ]);

  const filteredScopes = useMemo(() => {
    const list = topLevelDirs.slice(0, 20);
    if (!trimmedQ) return list;
    return list.filter((dir) => dir.toLowerCase().includes(trimmedQ));
  }, [topLevelDirs, trimmedQ]);

  return (
    <>
      <div
        aria-hidden="true"
        onClick={() => setWorkspaceDrawerOpen(false)}
        className="absolute inset-0 z-[44] bg-black/20 animate-backdrop-in"
      />
      <aside
        aria-label="Workspace Drawer"
        className="absolute top-0 left-0 bottom-0 z-[45] w-[280px] max-w-[86vw] glass-floating-drawer flex flex-col overflow-hidden animate-drawer-in select-none"
      >
        <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
            Workspace
          </span>
          <button
            type="button"
            title="Open Folder (Ctrl+O)"
            onClick={() => void openFolderPicker()}
            className="h-7 px-2.5 rounded-[var(--radius-sm)] glass-pill text-xs font-medium text-[var(--foreground)] inline-flex items-center gap-1.5 shrink-0"
          >
            <FolderOpen size={12} strokeWidth={1.9} />
            <span>Open</span>
          </button>
        </div>

        <div className="px-3.5 pb-3 shrink-0">
          <div className="relative">
            <Search
              size={12}
              strokeWidth={1.75}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)] pointer-events-none"
            />
            <input
              type="text"
              value={query}
              onChange={(ev) => setQuery(ev.target.value)}
              placeholder="Search folders & scopes..."
              className="w-full h-8 pl-8 pr-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll px-3.5 pb-4 space-y-4">
          {rootPath && (
            <div className="p-3 rounded-[var(--radius-md)] glass-well space-y-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <Folder size={14} strokeWidth={1.9} className="text-[var(--accent)] shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[var(--foreground)] truncate">
                    {folderName || basenameOfPath(rootPath)}
                  </div>
                  <div className="font-mono text-[10.5px] text-[var(--muted-foreground)] truncate mt-0.5">
                    {parentDirOfPath(rootPath) || rootPath}
                  </div>
                </div>
              </div>

              {(!trusted || airGapped) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {!trusted && (
                    <button
                      type="button"
                      onClick={() => setTrustModalOpen(true)}
                      className="h-5 px-2 rounded-[var(--radius-xs)] bg-warning/15 text-[10px] font-mono text-[var(--warning)] inline-flex items-center gap-1"
                    >
                      <ShieldAlert size={9} />
                      <span>Restricted</span>
                    </button>
                  )}
                  {airGapped && (
                    <button
                      type="button"
                      onClick={() => openSettings('safety')}
                      className="h-5 px-2 rounded-[var(--radius-xs)] bg-success/15 text-[10px] font-mono text-[var(--success)] inline-flex items-center gap-1"
                    >
                      <Lock size={9} />
                      <span>Offline</span>
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setWorkspaceDrawerOpen(false);
                  closeWorkspaceFolder();
                }}
                className="w-full h-8 px-3 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <LogOut size={12} strokeWidth={1.8} />
                <span>Close Folder</span>
              </button>
            </div>
          )}

          {topLevelDirs.length > 1 && (
            <div className="space-y-1.5">
              <div className="px-1.5 text-[10.5px] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
                Package Scope
              </div>
              <div className="space-y-1">
                {(!trimmedQ || 'entire workspace all'.includes(trimmedQ)) && (
                  <button
                    type="button"
                    onClick={() => void setMonorepoScope(null)}
                    className={`w-full px-2.5 py-2 rounded-[var(--radius-sm)] text-xs text-left flex items-center gap-2 transition-all ${
                      !activeScope
                        ? 'glass-pill text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.045]'
                    }`}
                  >
                    <FolderTree
                      size={12}
                      className={!activeScope ? 'text-[var(--accent)] shrink-0' : 'opacity-65 shrink-0'}
                    />
                    <span className="truncate">Entire Workspace (All)</span>
                  </button>
                )}
                {filteredScopes.map((dir) => {
                  const active = activeScope === dir;
                  return (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => void setMonorepoScope(dir)}
                      className={`w-full px-2.5 py-2 rounded-[var(--radius-sm)] text-xs text-left flex items-center gap-2 transition-all ${
                        active
                          ? 'glass-pill text-[var(--foreground)] font-medium'
                          : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.045]'
                      }`}
                    >
                      <FolderTree
                        size={12}
                        className={active ? 'text-[var(--accent)] shrink-0' : 'opacity-60 shrink-0'}
                      />
                      <span className="truncate font-mono text-[11.5px]">{dir}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="px-1.5 text-[10.5px] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
              Recent Folders
            </div>
            {filteredFolders.length === 0 ? (
              <div className="px-2 py-2 text-xs text-[var(--muted-foreground)]">
                No matching folders.
              </div>
            ) : (
              <div className="space-y-1">
                {filteredFolders.map((fp) => {
                  const active = fp === rootPath;
                  const name = basenameOfPath(fp);
                  const parent = parentDirOfPath(fp);
                  return (
                    <button
                      key={fp}
                      type="button"
                      title={fp}
                      onClick={() => {
                        if (!active) {
                          void openWorkspaceFolder(fp);
                        }
                      }}
                      className={`w-full px-2.5 py-2 rounded-[var(--radius-sm)] text-left transition-all ${
                        active
                          ? 'glass-pill text-[var(--foreground)]'
                          : 'text-foreground/85 hover:bg-white/[0.045]'
                      }`}
                    >
                      <div className="text-xs font-medium text-[var(--foreground)] truncate">
                        {name}
                      </div>
                      {parent && (
                        <div className="font-mono text-[10.5px] text-[var(--muted-foreground)] truncate mt-0.5">
                          {parent}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
