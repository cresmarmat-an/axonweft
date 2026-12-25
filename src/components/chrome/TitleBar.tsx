import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  ArrowDownToLine,
  Copy,
  FolderOpen,
  LayoutGrid,
  Loader2,
  MessageSquare,
  Minus,
  Palette,
  Plus,
  Search,
  Settings,
  Square,
  X,
} from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { PanelOrganizerPopover } from '../dock/PanelOrganizerPopover';

export function TitleBar() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const folderName = useWorkspaceStore((s) => s.folderName);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const providers = useWorkspaceStore((s) => s.providers);
  const config = useWorkspaceStore((s) => s.config);
  const chatSessions = useWorkspaceStore((s) => s.chatSessions);
  const activeChatSessionId = useWorkspaceStore((s) => s.activeChatSessionId);
  const runningChatSessionId = useWorkspaceStore((s) => s.runningChatSessionId);
  const isRunning = useWorkspaceStore((s) => s.isRunning);
  const updateState = useWorkspaceStore((s) => s.updateState);

  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);
  const createChatSession = useWorkspaceStore((s) => s.createChatSession);
  const selectChatSession = useWorkspaceStore((s) => s.selectChatSession);
  const closeChatSession = useWorkspaceStore((s) => s.closeChatSession);
  const renameChatSession = useWorkspaceStore((s) => s.renameChatSession);
  const downloadAndInstallUpdate = useWorkspaceStore((s) => s.downloadAndInstallUpdate);
  const applyStagedUpdate = useWorkspaceStore((s) => s.applyStagedUpdate);

  const openPanel = useLayoutStore((s) => s.openPanel);

  const [organizerOpen, setOrganizerOpen] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const cancelRenameRef = useRef(false);
  const orgAnchorRef = useRef<HTMLButtonElement>(null);

  const activeProvider = providers.find((p) => p.id === (config?.defaultProvider ?? 'claude'));
  const providerReady = Boolean(activeProvider?.installed && activeProvider?.authenticated);

  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
    let active = true;
    const win = getCurrentWindow();
    void win.isMaximized().then((m) => {
      if (active) setMaximized(m);
    });
    const unlistenPromise = win.onResized(async () => {
      const m = await win.isMaximized();
      if (active) setMaximized(m);
    });
    return () => {
      active = false;
      void unlistenPromise.then((fn) => fn());
    };
  }, []);

  const handleMinimize = () => {
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      void getCurrentWindow().minimize();
    }
  };
  const handleToggleMax = () => {
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      void getCurrentWindow().toggleMaximize();
    }
  };
  const handleClose = () => {
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      void getCurrentWindow().close();
    }
  };

  const startSessionRename = (sessionId: string, currentTitle: string) => {
    cancelRenameRef.current = false;
    setRenamingSessionId(sessionId);
    setRenameDraft(currentTitle);
  };

  const commitSessionRename = () => {
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false;
      setRenamingSessionId(null);
      return;
    }
    if (renamingSessionId && renameDraft.trim()) {
      renameChatSession(renamingSessionId, renameDraft.trim());
    }
    setRenamingSessionId(null);
  };

  const showInstallUpdateIcon =
    updateState.status === 'available' ||
    updateState.status === 'downloading' ||
    updateState.status === 'verifying' ||
    updateState.status === 'ready' ||
    updateState.status === 'installing';

  const updateBusy =
    updateState.status === 'downloading' ||
    updateState.status === 'verifying' ||
    updateState.status === 'installing';

  const updateTitle =
    updateState.status === 'ready'
      ? `Install Axonweft v${updateState.latestVersion ?? ''} and restart`
      : updateState.status === 'installing'
        ? `Installing Axonweft v${updateState.latestVersion ?? ''}...`
        : updateState.status === 'verifying'
          ? `Verifying SHA-256 checksum for v${updateState.latestVersion ?? ''}...`
          : updateState.status === 'downloading'
            ? `Downloading Axonweft v${updateState.latestVersion ?? ''}${
                updateState.percent !== null ? ` (${Math.round(updateState.percent)}%)` : '...'
              }`
            : `Download and install Axonweft v${updateState.latestVersion ?? ''}`;

  const handleInstallUpdateClick = () => {
    if (updateBusy) return;
    if (updateState.status === 'ready') {
      void applyStagedUpdate();
    } else {
      void downloadAndInstallUpdate();
    }
  };

  const btnBase =
    'h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors shrink-0';

  return (
    <header
      style={{ boxShadow: 'inset 0 -1px 0 0 var(--border), 0 2px 10px -4px rgba(0, 0, 0, 0.45)' }}
      className="relative z-20 h-[38px] shrink-0 px-2 bg-[var(--sidebar)] chrome-bar flex items-center gap-1.5 select-none"
    >
      <div className="flex items-center gap-1 min-w-0 max-w-[70%] overflow-x-auto whitespace-nowrap hairline-scroll">
        <button
          type="button"
          title="Switch Project Folder (Ctrl+O)"
          onClick={() => void openFolderPicker()}
          className="h-7 px-2 rounded-md bg-background/80 border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] inline-flex items-center gap-1.5 transition-colors shrink-0 max-w-[180px] btn-tactile"
        >
          <FolderOpen size={13} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
          <span className="font-medium tracking-[-0.01em] truncate">
            {rootPath ? folderName : 'Open Folder'}
          </span>
        </button>

        {rootPath && !trusted && (
          <button
            type="button"
            onClick={() => setTrustModalOpen(true)}
            className="h-6 px-1.5 rounded-md bg-warning/12 border border-warning/45 text-[11px] font-mono text-[var(--warning)] shrink-0"
          >
            Restricted
          </button>
        )}

        <button
          type="button"
          title={
            rootPath
              ? 'Quick Open Files (Ctrl+P) or Commands (Ctrl+K)'
              : 'Search & Commands (Ctrl+K)'
          }
          onClick={() => setPaletteOpen(true, rootPath ? 'files' : 'commands')}
          className="h-7 px-2 rounded-md bg-background/70 border border-[var(--border)] hover:border-accent/50 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1.5 transition-colors shrink-0"
        >
          <Search size={12} strokeWidth={1.75} className="shrink-0" />
          <span className="hidden md:inline">{rootPath ? 'Search files...' : 'Commands'}</span>
          <kbd className="hidden lg:inline px-1 py-0.5 rounded bg-[var(--sidebar)] border border-[var(--border)] font-mono text-[10px] leading-none">
            {rootPath ? 'Ctrl+P' : 'Ctrl+K'}
          </kbd>
        </button>

        {rootPath && (
          <div className="flex items-center gap-1 ml-1 min-w-0">
            {chatSessions.map((sess) => {
              const active = sess.id === activeChatSessionId;
              const running = isRunning && runningChatSessionId === sess.id;
              const isRenaming = renamingSessionId === sess.id;
              const tagCount =
                sess.taggedSkills.length +
                sess.taggedFiles.length +
                sess.taggedNodeIds.length +
                (sess.taggedWorkflows?.length ?? 0) +
                (sess.pinnedAgents?.length ?? 0);
              return (
                <div
                  key={sess.id}
                  onClick={() => {
                    selectChatSession(sess.id);
                    openPanel('chat');
                  }}
                  onDoubleClick={(ev) => {
                    ev.stopPropagation();
                    startSessionRename(sess.id, sess.title);
                  }}
                  onContextMenu={(ev) => {
                    ev.preventDefault();
                    startSessionRename(sess.id, sess.title);
                  }}
                  title={`${sess.title} (double-click to rename)`}
                  className={`group/ctab h-7 pl-2 pr-1 rounded-md text-xs flex items-center gap-1.5 cursor-pointer transition-all shrink-0 max-w-[175px] ${
                    active
                      ? 'bg-[var(--card)] text-[var(--foreground)] font-medium border border-accent/40 tab-elevated'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-card/55 border border-transparent'
                  }`}
                >
                  {running ? (
                    <Loader2 size={11} strokeWidth={2} className="animate-spin text-[var(--success)] shrink-0" />
                  ) : (
                    <MessageSquare size={11} strokeWidth={1.75} className="opacity-70 shrink-0" />
                  )}
                  {isRenaming ? (
                    <input
                      autoFocus
                      value={renameDraft}
                      onFocus={(ev) => ev.currentTarget.select()}
                      onClick={(ev) => ev.stopPropagation()}
                      onDoubleClick={(ev) => ev.stopPropagation()}
                      onChange={(ev) => setRenameDraft(ev.target.value)}
                      onBlur={commitSessionRename}
                      onKeyDown={(ev) => {
                        ev.stopPropagation();
                        if (ev.key === 'Enter') {
                          ev.preventDefault();
                          commitSessionRename();
                        } else if (ev.key === 'Escape') {
                          ev.preventDefault();
                          cancelRenameRef.current = true;
                          setRenamingSessionId(null);
                        }
                      }}
                      className="w-24 h-5 px-1 rounded bg-[var(--background)] border border-[var(--muted-foreground)] text-xs text-[var(--foreground)] focus:outline-none"
                    />
                  ) : (
                    <span className="truncate">{sess.title}</span>
                  )}
                  {tagCount > 0 && !isRenaming && (
                    <span className="px-1 rounded bg-[var(--background)] border border-[var(--border)] text-[10px] font-mono text-[var(--muted-foreground)] shrink-0">
                      @{tagCount}
                    </span>
                  )}
                  {chatSessions.length > 1 && !isRenaming && (
                    <button
                      type="button"
                      title={`Close ${sess.title}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        closeChatSession(sess.id);
                      }}
                      className={`h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar)] transition-opacity shrink-0 ${
                        active ? 'opacity-65 hover:opacity-100' : 'opacity-0 group-hover/ctab:opacity-100'
                      }`}
                    >
                      <X size={10} strokeWidth={1.75} />
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              title="New Chat Session"
              onClick={() => {
                createChatSession();
                openPanel('chat');
              }}
              className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors shrink-0"
            >
              <Plus size={13} strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>

      <div
        data-tauri-drag-region
        onDoubleClick={handleToggleMax}
        className="flex-1 min-w-[64px] h-full"
      />

      <div className="flex items-center justify-end gap-0.5 shrink-0 h-full">
        {rootPath && (
          <button
            ref={orgAnchorRef}
            type="button"
            title="Organize Panels & Presets"
            onClick={() => setOrganizerOpen((o) => !o)}
            className={`${btnBase} ${organizerOpen ? 'bg-[var(--card)] text-[var(--foreground)]' : ''}`}
          >
            <LayoutGrid size={13} strokeWidth={1.75} />
          </button>
        )}

        <button
          type="button"
          title="Appearance, Themes & Fonts"
          onClick={() => openSettings('appearance')}
          className={btnBase}
        >
          <Palette size={13} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          title="Settings & Connected CLIs"
          onClick={() => openSettings('providers')}
          className={`${btnBase} relative mr-1`}
        >
          <Settings size={13} strokeWidth={1.75} />
          <span
            className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
              providerReady ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
            }`}
          />
        </button>

        {showInstallUpdateIcon && (
          <button
            type="button"
            title={updateTitle}
            disabled={updateBusy}
            onClick={handleInstallUpdateClick}
            className={`relative h-7 w-7 rounded-md flex items-center justify-center transition-colors shrink-0 ${
              updateState.status === 'ready'
                ? 'text-[var(--success)] hover:bg-success/15'
                : 'text-[var(--accent)] hover:bg-[var(--card)]'
            } disabled:opacity-75`}
          >
            {updateBusy ? (
              <Loader2 size={13} strokeWidth={2} className="animate-spin" />
            ) : (
              <ArrowDownToLine size={14} strokeWidth={2} />
            )}
            {!updateBusy && (
              <span
                className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${
                  updateState.status === 'ready' ? 'bg-[var(--success)]' : 'bg-[var(--accent)]'
                }`}
              />
            )}
          </button>
        )}
        <button
          type="button"
          title="Minimize"
          onClick={handleMinimize}
          className={btnBase}
        >
          <Minus size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title={maximized ? 'Restore' : 'Maximize'}
          onClick={handleToggleMax}
          className={btnBase}
        >
          {maximized ? (
            <Copy size={11} strokeWidth={1.75} />
          ) : (
            <Square size={11} strokeWidth={1.75} />
          )}
        </button>
        <button
          type="button"
          title="Close"
          onClick={handleClose}
          className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-white hover:bg-[var(--error)] transition-colors shrink-0"
        >
          <X size={13} strokeWidth={1.75} />
        </button>
      </div>

      <PanelOrganizerPopover
        open={organizerOpen}
        anchorRef={orgAnchorRef}
        onClose={() => setOrganizerOpen(false)}
      />
    </header>
  );
}
