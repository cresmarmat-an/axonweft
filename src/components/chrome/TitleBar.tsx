import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  CheckCircle2,
  Code2,
  Copy,
  Lock,
  Menu,
  MessageSquare,
  Mic,
  Minus,
  Network,
  Search,
  Sparkles,
  Square,
  Users,
  X,
} from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { WorkspaceMode } from '../../types/domain';
import { PopoverMenu } from '../ui/PopoverMenu';

const WORKSPACE_MODES: { id: WorkspaceMode; label: string; Icon: typeof MessageSquare }[] = [
  { id: 'chat', label: 'Chat', Icon: MessageSquare },
  { id: 'build', label: 'Code', Icon: Code2 },
  { id: 'swarm', label: 'Team', Icon: Users },
  { id: 'canvas', label: 'Flows', Icon: Network },
  { id: 'review', label: 'Review', Icon: CheckCircle2 },
];

export function TitleBar() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const folderName = useWorkspaceStore((s) => s.folderName);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const airGapped = useWorkspaceStore((s) => Boolean(s.globalConfig?.privacy?.airGappedMode));

  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen);
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen);
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);
  const setQuickLauncherOpen = useWorkspaceStore((s) => s.setQuickLauncherOpen);
  const setLiveVoiceOpen = useWorkspaceStore((s) => s.setLiveVoiceOpen);
  const createChatSession = useWorkspaceStore((s) => s.createChatSession);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const gitChangeCount = useWorkspaceStore((s) => s.gitStatus?.changes.length ?? 0);
  const activeSwarmCount = useWorkspaceStore(
    (s) => s.swarmRuns.filter((r) => r.status === 'running').length
  );
  const inboxAlertCount = useWorkspaceStore((s) => s.inboxAlerts.length);

  const activeMode = useLayoutStore((s) => s.activeMode);
  const setWorkspaceMode = useLayoutStore((s) => s.setWorkspaceMode);
  const panels = useLayoutStore((s) => s.panels);
  const openPanel = useLayoutStore((s) => s.openPanel);
  const togglePanel = useLayoutStore((s) => s.togglePanel);
  const applyPreset = useLayoutStore((s) => s.applyPreset);

  const [maximized, setMaximized] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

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

        {rootPath && !trusted && (
          <button
            type="button"
            onClick={() => setTrustModalOpen(true)}
            className="h-5 px-2 rounded-md bg-warning/15 shadow-[0_0_8px_-3px_var(--warning)] text-[10px] font-mono text-[var(--warning)] shrink-0"
          >
            Restricted
          </button>
        )}

        {airGapped && (
          <button
            type="button"
            title="Air-Gapped Offline Lock is active (Local AI only)"
            onClick={() => openSettings('safety')}
            className="h-5 px-2 rounded-md bg-success/15 text-[10px] font-mono text-[var(--success)] inline-flex items-center gap-1 shrink-0"
          >
            <Lock size={9} />
            <span>Local Only</span>
          </button>
        )}

        <div
          data-tauri-drag-region
          onDoubleClick={handleToggleMax}
          className="flex-1 min-w-[16px] h-full"
        />
      </div>

      <div className="flex items-center gap-1 p-0.5 rounded-xl glass-well shrink-0">
        {WORKSPACE_MODES.map(({ id, label, Icon }) => {
          const active = activeMode === id;
          const badge =
            id === 'swarm'
              ? activeSwarmCount
              : id === 'review'
                ? gitChangeCount + inboxAlertCount
                : 0;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setWorkspaceMode(id)}
              className={`h-[24px] px-2.5 rounded-lg text-[11.5px] flex items-center gap-1.5 transition-all ${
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
      </div>

      <div className="flex items-center justify-end gap-1 min-w-0 flex-1 h-full">
        <div
          data-tauri-drag-region
          onDoubleClick={handleToggleMax}
          className="flex-1 min-w-[12px] h-full"
        />

        <button
          type="button"
          title="Quick Ask (Alt+Shift+Space)"
          onClick={() => setQuickLauncherOpen(true)}
          className="h-[26px] px-2.5 rounded-lg glass-well text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center gap-1.5 shrink-0 transition-colors"
        >
          <Sparkles size={11} className="text-[var(--accent)]" />
          <span className="hidden xl:inline truncate max-w-[120px]">{folderName || 'Quick Ask'}</span>
        </button>

        <button
          type="button"
          title="Live Voice Mode"
          onClick={() => setLiveVoiceOpen(true)}
          className={btnBase}
        >
          <Mic size={13} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          title="Search files & commands (Ctrl+P)"
          onClick={() => setPaletteOpen(true, rootPath ? 'files' : 'commands')}
          className={btnBase}
        >
          <Search size={13} strokeWidth={1.75} />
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
              ...(rootPath
                ? [
                    {
                      id: 'menu-new-chat',
                      label: 'New Chat',
                      onSelect: () => {
                        createChatSession();
                        openPanel('chat');
                      },
                    },
                  ]
                : []),
              {
                id: 'menu-palette',
                label: 'Show All Commands',
                hint: 'Ctrl+Shift+P',
                onSelect: () => setPaletteOpen(true, 'commands'),
              },
            ],
          },
          ...(rootPath
            ? [
                {
                  title: 'Panels & Layouts',
                  items: [
                    {
                      id: 'panel-editor',
                      label: 'Editor',
                      hint: 'Ctrl+3',
                      active: panels.editor?.open,
                      onSelect: () => togglePanel('editor'),
                    },
                    {
                      id: 'panel-memory',
                      label: 'Project Memory',
                      hint: 'Ctrl+7',
                      active: panels.memory?.open,
                      onSelect: () => togglePanel('memory'),
                    },
                    {
                      id: 'panel-runs',
                      label: 'Runs & Tasks',
                      hint: 'Ctrl+8',
                      active: panels.runs?.open,
                      onSelect: () => togglePanel('runs'),
                    },
                    {
                      id: 'layout-reset',
                      label: 'Reset Studio Layout',
                      onSelect: () => applyPreset('default'),
                    },
                  ],
                },
              ]
            : []),
          {
            title: 'Preferences',
            items: [
              {
                id: 'menu-models',
                label: 'AI Models & Local AI',
                hint: 'Ctrl+,',
                onSelect: () => openSettings('providers'),
              },
              {
                id: 'menu-appearance',
                label: 'Appearance & Themes',
                onSelect: () => openSettings('appearance'),
              },
              {
                id: 'menu-shortcuts',
                label: 'Keyboard Shortcuts',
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
