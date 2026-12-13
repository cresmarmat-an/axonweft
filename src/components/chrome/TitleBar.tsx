import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Camera,
  Copy,
  FileCode2,
  FilePenLine,
  FolderOpen,
  FolderTree,
  Globe,
  History,
  LayoutGrid,
  MessageSquare,
  Minus,
  Network,
  Palette,
  Search,
  Settings,
  SlidersHorizontal,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { PanelId } from '../../types/domain';
import { PanelOrganizerPopover } from '../dock/PanelOrganizerPopover';

const PANEL_ICONS: Record<PanelId, { label: string; shortcut: string; Icon: typeof Network }> = {
  canvas: { label: 'Canvas', shortcut: 'Ctrl+1', Icon: Network },
  chat: { label: 'Chats', shortcut: 'Ctrl+2', Icon: MessageSquare },
  files: { label: 'Files', shortcut: 'Ctrl+3', Icon: FolderTree },
  editor: { label: 'Editor', shortcut: 'Ctrl+4', Icon: FilePenLine },
  inspector: { label: 'Inspector', shortcut: 'Ctrl+5', Icon: SlidersHorizontal },
  spec: { label: 'Spec', shortcut: 'Ctrl+6', Icon: FileCode2 },
  runs: { label: 'Runs & Tasks', shortcut: 'Ctrl+7', Icon: History },
  terminal: { label: 'Terminal', shortcut: 'Ctrl+8', Icon: Terminal },
  browser: { label: 'Browser', shortcut: 'Ctrl+9', Icon: Globe },
};

const PANEL_RAIL: PanelId[] = [
  'canvas',
  'chat',
  'files',
  'editor',
  'inspector',
  'spec',
  'runs',
  'terminal',
  'browser',
];

export function TitleBar() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const folderName = useWorkspaceStore((s) => s.folderName);
  const parentPath = useWorkspaceStore((s) => s.parentPath);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const providers = useWorkspaceStore((s) => s.providers);
  const config = useWorkspaceStore((s) => s.config);
  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen);
  const createManualSnapshot = useWorkspaceStore((s) => s.createManualSnapshot);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);

  const panels = useLayoutStore((s) => s.panels);
  const togglePanel = useLayoutStore((s) => s.togglePanel);

  const [organizerOpen, setOrganizerOpen] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const orgAnchorRef = useRef<HTMLButtonElement>(null);

  const activeProvider = providers.find((p) => p.id === (config?.defaultProvider ?? 'claude'));
  const providerReady = Boolean(activeProvider?.installed && activeProvider?.authenticated);

  useEffect(() => {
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

  const handleMinimize = () => void getCurrentWindow().minimize();
  const handleToggleMax = () => void getCurrentWindow().toggleMaximize();
  const handleClose = () => void getCurrentWindow().close();

  const btnBase =
    'h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors shrink-0';

  return (
    <header
      style={{ boxShadow: 'inset 0 -1px 0 0 var(--border), 0 1px 8px -2px rgba(0, 0, 0, 0.25)' }}
      className="relative z-10 h-[38px] shrink-0 px-2.5 bg-[var(--sidebar)] grid grid-cols-[1fr_auto_1fr] items-center gap-2 select-none"
    >
      <div className="flex items-center gap-0.5 min-w-0 overflow-x-auto whitespace-nowrap hairline-scroll">
        <button
          type="button"
          title="Select Project Folder (Ctrl+O)"
          onClick={() => void openFolderPicker()}
          className={btnBase}
        >
          <FolderOpen size={14} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          title="Search & Commands (Ctrl+K)"
          onClick={() => setPaletteOpen(true)}
          className={btnBase}
        >
          <Search size={14} strokeWidth={1.75} />
        </button>

        {rootPath && (
          <button
            type="button"
            title="Save .axonweft Snapshot"
            onClick={() => void createManualSnapshot('Manual Snapshot')}
            className={btnBase}
          >
            <Camera size={14} strokeWidth={1.75} />
          </button>
        )}

        <button
          ref={orgAnchorRef}
          type="button"
          title="Organize Panels & Layouts"
          disabled={!rootPath}
          onClick={() => setOrganizerOpen((o) => !o)}
          className={`${btnBase} disabled:opacity-35 ${
            organizerOpen ? 'bg-[var(--card)] text-[var(--foreground)]' : ''
          }`}
        >
          <LayoutGrid size={14} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          title="Appearance, Themes & Fonts"
          onClick={() => openSettings('appearance')}
          className={btnBase}
        >
          <Palette size={14} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          title="Settings & Connected CLIs"
          onClick={() => openSettings('providers')}
          className={`${btnBase} relative`}
        >
          <Settings size={14} strokeWidth={1.75} />
          <span
            className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
              providerReady ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
            }`}
          />
        </button>
      </div>

      <div
        data-tauri-drag-region
        onDoubleClick={handleToggleMax}
        className="h-full flex items-center justify-center px-2 min-w-0"
      >
        {rootPath ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              title="Switch Project Folder (Ctrl+O)"
              onClick={() => void openFolderPicker()}
              className="h-6 px-2 rounded-md hover:bg-[var(--card)] flex items-center gap-1 text-xs transition-colors min-w-0"
            >
              <span className="hidden xl:inline font-mono text-[var(--muted-foreground)] opacity-70 truncate max-w-[180px]">
                {parentPath}\
              </span>
              <span className="font-medium text-[var(--foreground)] tracking-[-0.01em] truncate max-w-[180px]">
                {folderName}
              </span>
            </button>
            {!trusted && (
              <button
                type="button"
                onClick={() => setTrustModalOpen(true)}
                className="px-1.5 py-0.5 rounded bg-[var(--background)] border border-[var(--warning)]/50 text-[11px] font-mono text-[var(--warning)] shrink-0"
              >
                Restricted
              </button>
            )}
          </div>
        ) : null}
      </div>

      <div
        data-tauri-drag-region
        className="flex items-center justify-end gap-1.5 min-w-0 h-full"
      >
        {rootPath && (
          <div className="flex items-center gap-0.5 overflow-x-auto whitespace-nowrap hairline-scroll">
            {PANEL_RAIL.map((id) => {
              const { label, shortcut, Icon } = PANEL_ICONS[id];
              const isOpen = panels[id].open;
              return (
                <button
                  key={id}
                  type="button"
                  title={`Toggle ${label} (${shortcut})`}
                  onClick={() => togglePanel(id)}
                  className={`h-7 w-7 rounded-md flex items-center justify-center transition-all shrink-0 ${
                    isOpen
                      ? 'bg-[var(--card)] text-[var(--foreground)] border border-[var(--card-border)] surface-card-shadow'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] border border-transparent'
                  }`}
                >
                  <Icon size={14} strokeWidth={1.75} />
                </button>
              );
            })}
          </div>
        )}

        <div className="flex items-center gap-0.5 pl-1 border-l border-[var(--border)] shrink-0">
          <button
            type="button"
            title="Minimize"
            onClick={handleMinimize}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
          >
            <Minus size={13} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title={maximized ? 'Restore' : 'Maximize'}
            onClick={handleToggleMax}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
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
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-white hover:bg-[var(--error)] transition-colors"
          >
            <X size={13} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <PanelOrganizerPopover
        open={organizerOpen}
        anchorRef={orgAnchorRef}
        onClose={() => setOrganizerOpen(false)}
      />
    </header>
  );
}
