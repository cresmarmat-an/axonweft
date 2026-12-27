import { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Brain,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  FolderTree,
  Globe,
  Lock,
  Menu,
  MessageSquare,
  Mic,
  Minus,
  Network,
  Search,
  Settings,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { WorkspaceMode } from '../../types/domain';
import { ActivityUpdateButton } from '../ui/ActivityUpdateButton';
import { PopoverMenu } from '../ui/PopoverMenu';

const WORKSPACE_MODES: {
  id: WorkspaceMode;
  label: string;
  shortcut: string;
  Icon: typeof MessageSquare;
}[] = [
  { id: 'canvas', label: 'Canvas', shortcut: 'Ctrl+1', Icon: Network },
  { id: 'chat', label: 'Chat', shortcut: 'Ctrl+2', Icon: MessageSquare },
  { id: 'build', label: 'Code', shortcut: 'Ctrl+3', Icon: Code2 },
  { id: 'review', label: 'Review', shortcut: 'Ctrl+4', Icon: CheckCircle2 },
];

export function TitleBar() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const folderName = useWorkspaceStore((s) => s.folderName);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const files = useWorkspaceStore((s) => s.files);
  const config = useWorkspaceStore((s) => s.config);
  const airGapped = useWorkspaceStore((s) => Boolean(s.globalConfig?.privacy?.airGappedMode));

  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen);
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen);
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);
  const setQuickLauncherOpen = useWorkspaceStore((s) => s.setQuickLauncherOpen);
  const setLiveVoiceOpen = useWorkspaceStore((s) => s.setLiveVoiceOpen);
  const setMonorepoScope = useWorkspaceStore((s) => s.setMonorepoScope);
  const createChatSession = useWorkspaceStore((s) => s.createChatSession);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const gitChangeCount = useWorkspaceStore((s) => s.gitStatus?.changes.length ?? 0);
  const activeSwarmCount = useWorkspaceStore(
    (s) => s.swarmRuns.filter((r) => r.status === 'running').length
  );
  const inboxAlertCount = useWorkspaceStore((s) => s.inboxAlerts.length);
  const schemaIssueCount = useWorkspaceStore((s) => s.schemaIssues.length);

  const activeMode = useLayoutStore((s) => s.activeMode);
  const setWorkspaceMode = useLayoutStore((s) => s.setWorkspaceMode);
  const panels = useLayoutStore((s) => s.panels);
  const togglePanel = useLayoutStore((s) => s.togglePanel);
  const applyPreset = useLayoutStore((s) => s.applyPreset);

  const [maximized, setMaximized] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const scopeBtnRef = useRef<HTMLButtonElement>(null);

  const topLevelDirs = useMemo(() => {
    const dirs = files
      .filter((f) => f.isDir && f.depth === 0 && !f.isAxonweft)
      .map((f) => f.path);
    return Array.from(new Set(dirs)).sort((a, b) => a.localeCompare(b));
  }, [files]);

  const activeScope = config?.scopePath?.trim() || null;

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

  const btnBase =
    'h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors shrink-0';

  if (!rootPath) {
    return (
      <header className="relative z-20 h-[36px] shrink-0 px-2.5 bg-transparent flex items-center justify-end gap-0.5 select-none">
        <div
          data-tauri-drag-region
          onDoubleClick={handleToggleMax}
          className="flex-1 h-full"
        />
        <button type="button" title="Minimize" onClick={handleMinimize} className={btnBase}>
          <Minus size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title={maximized ? 'Restore' : 'Maximize'}
          onClick={handleToggleMax}
          className={btnBase}
        >
          {maximized ? <Copy size={11} strokeWidth={1.75} /> : <Square size={11} strokeWidth={1.75} />}
        </button>
        <button
          type="button"
          title="Close"
          onClick={handleClose}
          className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-white hover:bg-[var(--error)] transition-colors shrink-0"
        >
          <X size={13} strokeWidth={1.75} />
        </button>
      </header>
    );
  }

  return (
    <header className="relative z-20 h-[38px] shrink-0 px-2.5 bg-white/[0.02] shadow-[0_3px_10px_-6px_rgba(0,2,12,0.48)] backdrop-blur-xl flex items-center justify-between gap-2 select-none">
      <div className="flex items-center gap-1.5 min-w-0 flex-1 h-full">
        <button
          ref={menuBtnRef}
          type="button"
          title="Menu"
          onClick={() => setMenuOpen((o) => !o)}
          className={`h-7 w-7 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
            menuOpen
              ? 'glass-neu-tile-open text-[var(--accent)]'
              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]'
          }`}
        >
          <Menu size={15} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          title="Open another folder (Ctrl+O)"
          onClick={() => void openFolderPicker()}
          className="h-[26px] px-2 rounded-lg text-[11.5px] font-medium text-[var(--foreground)] hover:bg-white/[0.06] truncate max-w-[140px] shrink-0 transition-colors"
        >
          {folderName || 'Workspace'}
        </button>

        {topLevelDirs.length > 0 && (
          <button
            ref={scopeBtnRef}
            type="button"
            title="Monorepo package scope filter"
            onClick={() => setScopeOpen((o) => !o)}
            className={`h-[24px] px-2 rounded-lg text-[11px] font-mono inline-flex items-center gap-1 shrink-0 transition-colors ${
              activeScope
                ? 'glass-pill text-[var(--accent)]'
                : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            <FolderTree size={11} strokeWidth={1.75} />
            <span className="max-w-[96px] truncate">{activeScope ?? 'All'}</span>
            <ChevronDown size={10} />
          </button>
        )}

        {!trusted && (
          <button
            type="button"
            onClick={() => setTrustModalOpen(true)}
            className="h-5 px-2 rounded-md bg-warning/15 text-[10px] font-mono text-[var(--warning)] shrink-0"
          >
            Restricted
          </button>
        )}

        {airGapped && (
          <button
            type="button"
            title="Local-only offline mode is active"
            onClick={() => openSettings('safety')}
            className="h-5 px-2 rounded-md bg-success/15 text-[10px] font-mono text-[var(--success)] inline-flex items-center gap-1 shrink-0"
          >
            <Lock size={9} />
            <span>Offline</span>
          </button>
        )}

        <div
          data-tauri-drag-region
          onDoubleClick={handleToggleMax}
          className="flex-1 min-w-[12px] h-full"
        />
      </div>

      <nav aria-label="Workspace Views" className="flex items-center gap-1 p-0.5 rounded-xl glass-well shrink-0">
        {WORKSPACE_MODES.map(({ id, label, shortcut, Icon }) => {
          const active = activeMode === id || (activeMode === 'swarm' && id === 'canvas');
          const badge =
            id === 'canvas'
              ? activeSwarmCount
              : id === 'review'
                ? gitChangeCount + inboxAlertCount + schemaIssueCount
                : 0;
          return (
            <button
              key={id}
              type="button"
              title={`${label} (${shortcut})`}
              onClick={() => setWorkspaceMode(id)}
              className={`h-[24px] px-3 rounded-lg text-[11.5px] flex items-center gap-1.5 transition-all ${
                active
                  ? 'glass-gem font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06]'
              }`}
            >
              <Icon size={12} strokeWidth={1.85} />
              <span>{label}</span>
              {badge > 0 && (
                <span
                  className={`px-1 rounded font-mono text-[9.5px] leading-tight ${
                    active ? 'bg-black/20 text-current' : 'bg-accent/20 text-[var(--accent)]'
                  }`}
                >
                  {badge > 9 ? '9+' : badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex items-center justify-end gap-0.5 min-w-0 flex-1 h-full">
        <div
          data-tauri-drag-region
          onDoubleClick={handleToggleMax}
          className="flex-1 min-w-[12px] h-full"
        />

        <button
          type="button"
          title="Project Memory & Pinned Facts"
          onClick={() => togglePanel('memory')}
          className={`${btnBase} ${panels.memory?.open ? 'text-[var(--accent)] bg-white/[0.08]' : ''}`}
        >
          <Brain size={13} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          title="Terminal Drawer (Ctrl+`)"
          onClick={() => togglePanel('terminal')}
          className={`${btnBase} ${panels.terminal?.open ? 'text-[var(--accent)] bg-white/[0.08]' : ''}`}
        >
          <Terminal size={13} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          title="Built-in Browser (Ctrl+Shift+B)"
          onClick={() => togglePanel('browser')}
          className={`${btnBase} ${panels.browser?.open ? 'text-[var(--accent)] bg-white/[0.08]' : ''}`}
        >
          <Globe size={13} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          title="Voice Mode"
          onClick={() => setLiveVoiceOpen(true)}
          className={btnBase}
        >
          <Mic size={13} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          title="Search files & commands (Ctrl+P)"
          onClick={() => setPaletteOpen(true, 'files')}
          className={btnBase}
        >
          <Search size={13} strokeWidth={1.75} />
        </button>

        <ActivityUpdateButton />

        <button
          type="button"
          title="Settings (Ctrl+,)"
          onClick={() => openSettings('providers')}
          className={btnBase}
        >
          <Settings size={13} strokeWidth={1.75} />
        </button>

        <button type="button" title="Minimize" onClick={handleMinimize} className={btnBase}>
          <Minus size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title={maximized ? 'Restore' : 'Maximize'}
          onClick={handleToggleMax}
          className={btnBase}
        >
          {maximized ? <Copy size={11} strokeWidth={1.75} /> : <Square size={11} strokeWidth={1.75} />}
        </button>
        <button
          type="button"
          title="Close"
          onClick={handleClose}
          className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-white hover:bg-[var(--error)] transition-colors shrink-0"
        >
          <X size={13} strokeWidth={1.75} />
        </button>
      </div>

      <PopoverMenu
        open={scopeOpen}
        anchorRef={scopeBtnRef}
        onClose={() => setScopeOpen(false)}
        minWidth={200}
        sections={[
          {
            title: 'Package Scope',
            items: [
              {
                id: 'scope-all',
                label: 'Entire Workspace (All)',
                active: !activeScope,
                onSelect: () => void setMonorepoScope(null),
              },
              ...topLevelDirs.slice(0, 16).map((dir) => ({
                id: `scope-${dir}`,
                label: dir,
                active: activeScope === dir,
                onSelect: () => void setMonorepoScope(dir),
              })),
            ],
          },
        ]}
      />

      <PopoverMenu
        open={menuOpen}
        anchorRef={menuBtnRef}
        onClose={() => setMenuOpen(false)}
        minWidth={228}
        sections={[
          {
            title: 'Workspace',
            items: [
              {
                id: 'menu-open-folder',
                label: 'Open Folder...',
                hint: 'Ctrl+O',
                onSelect: () => void openFolderPicker(),
              },
              {
                id: 'menu-new-chat',
                label: 'New Chat',
                onSelect: () => {
                  createChatSession();
                  setWorkspaceMode('chat');
                },
              },
              {
                id: 'menu-quick-ask',
                label: 'Quick Ask',
                hint: 'Alt+Shift+Space',
                onSelect: () => setQuickLauncherOpen(true),
              },
              {
                id: 'menu-palette',
                label: 'Command Palette',
                hint: 'Ctrl+Shift+P',
                onSelect: () => setPaletteOpen(true, 'commands'),
              },
            ],
          },
          {
            title: 'Panels',
            items: [
              {
                id: 'panel-files',
                label: 'Files Explorer',
                active: panels.files?.open,
                onSelect: () => togglePanel('files'),
              },
              {
                id: 'panel-editor',
                label: 'Code Editor',
                active: panels.editor?.open,
                onSelect: () => togglePanel('editor'),
              },
              {
                id: 'panel-memory',
                label: 'Project Memory',
                active: panels.memory?.open,
                onSelect: () => togglePanel('memory'),
              },
              {
                id: 'panel-runs',
                label: 'Run History',
                active: panels.runs?.open,
                onSelect: () => togglePanel('runs'),
              },
              {
                id: 'layout-reset',
                label: 'Reset Layout',
                onSelect: () => applyPreset('canvas'),
              },
            ],
          },
          {
            title: 'Settings',
            items: [
              {
                id: 'menu-models',
                label: 'Models & Local AI',
                hint: 'Ctrl+,',
                onSelect: () => openSettings('providers'),
              },
              {
                id: 'menu-appearance',
                label: 'Appearance',
                onSelect: () => openSettings('appearance'),
              },
              {
                id: 'menu-shortcuts',
                label: 'Shortcuts',
                hint: 'Ctrl+/',
                onSelect: () => setShortcutsOpen(true),
              },
              {
                id: 'menu-updates',
                label: 'Check for Updates',
                onSelect: () => void checkForUpdates({ silent: false }),
              },
            ],
          },
        ]}
      />
    </header>
  );
}
