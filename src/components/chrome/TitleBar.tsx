import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Copy,
  LayoutGrid,
  Minus,
  PanelLeft,
  PanelLeftClose,
  Search,
  Square,
  X,
} from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { PanelOrganizerPopover } from '../dock/PanelOrganizerPopover';

export function TitleBar() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const loadingWorkspace = useWorkspaceStore((s) => s.loadingWorkspace);
  const paletteOpen = useWorkspaceStore((s) => s.paletteOpen);
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen);
  const workspaceDrawerOpen = useLayoutStore((s) => s.workspaceDrawerOpen);
  const toggleWorkspaceDrawer = useLayoutStore((s) => s.toggleWorkspaceDrawer);
  const setWorkspaceDrawerOpen = useLayoutStore((s) => s.setWorkspaceDrawerOpen);

  const [maximized, setMaximized] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const layoutBtnRef = useRef<HTMLButtonElement>(null);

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
    'h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors shrink-0';

  if (loadingWorkspace) {
    return (
      <header
        data-skeleton="titlebar"
        className="relative z-[60] h-[38px] shrink-0 px-2.5 bg-transparent grid grid-cols-[minmax(max-content,1fr)_minmax(72px,460px)_minmax(max-content,1fr)] items-center gap-2 select-none"
      >
        <div className="flex items-center gap-1 min-w-0 h-full">
          <div className="h-7 w-7 rounded-[var(--radius-sm)] skeleton-shimmer shrink-0" />
          <div className="h-7 w-7 rounded-[var(--radius-sm)] skeleton-shimmer shrink-0" />
          <div
            data-tauri-drag-region
            onDoubleClick={handleToggleMax}
            className="flex-1 min-w-[8px] h-full"
          />
        </div>
        <div className="w-full h-[29px] rounded-[var(--radius-md)] skeleton-shimmer" />
        <div className="flex items-center justify-end gap-0.5 min-w-0 h-full">
          <div
            data-tauri-drag-region
            onDoubleClick={handleToggleMax}
            className="flex-1 min-w-[8px] h-full"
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
      </header>
    );
  }

  if (!rootPath) {
    return (
      <header className="relative z-[60] h-[36px] shrink-0 px-2.5 bg-transparent flex items-center justify-end gap-0.5 select-none">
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
          className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-white hover:bg-[var(--error)] transition-colors shrink-0"
        >
          <X size={13} strokeWidth={1.75} />
        </button>
      </header>
    );
  }

  return (
    <header className="relative z-[60] h-[38px] shrink-0 px-2.5 bg-transparent grid grid-cols-[minmax(max-content,1fr)_minmax(72px,460px)_minmax(max-content,1fr)] items-center gap-2 select-none">
      {/* Left: Workspace Drawer Toggle + Layout Presets Button + Window Drag Region */}
      <div className="flex items-center gap-1 min-w-0 h-full">
        <button
          type="button"
          title={workspaceDrawerOpen ? 'Close Workspace Drawer' : 'Open Workspace Drawer'}
          aria-label="Workspace Drawer"
          onClick={() => {
            setLayoutOpen(false);
            toggleWorkspaceDrawer();
          }}
          className={`h-7 w-7 rounded-[var(--radius-sm)] flex items-center justify-center transition-colors shrink-0 ${
            workspaceDrawerOpen
              ? 'glass-neu-tile-active text-[var(--accent)]'
              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.07]'
          }`}
        >
          {workspaceDrawerOpen ? (
            <PanelLeftClose size={14} strokeWidth={1.75} />
          ) : (
            <PanelLeft size={14} strokeWidth={1.75} />
          )}
        </button>

        <button
          ref={layoutBtnRef}
          type="button"
          title="Workspace Layouts & Dock Zones"
          aria-label="Workspace Layouts"
          onClick={() => {
            setWorkspaceDrawerOpen(false);
            setLayoutOpen((o) => !o);
          }}
          className={`h-7 w-7 rounded-[var(--radius-sm)] flex items-center justify-center transition-colors shrink-0 ${
            layoutOpen
              ? 'glass-neu-tile-active text-[var(--accent)]'
              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.07]'
          }`}
        >
          <LayoutGrid size={14} strokeWidth={1.75} />
        </button>

        <div
          data-tauri-drag-region
          onDoubleClick={handleToggleMax}
          className="flex-1 min-w-[8px] h-full"
        />
      </div>

      {/* Center: Wide Centered Search Bar (origin for CommandPaletteModal) */}
      <button
        id="axonweft-titlebar-search"
        type="button"
        title="Search files & commands (Ctrl+P)"
        aria-label="Search"
        onClick={() => setPaletteOpen(true, 'files')}
        className={`w-full min-w-0 h-[29px] px-2.5 sm:px-3.5 rounded-[var(--radius-md)] glass-pill bg-white/[0.075] hover:bg-white/[0.115] flex items-center justify-center sm:justify-between gap-2 text-xs text-foreground/80 hover:text-[var(--foreground)] transition-all overflow-hidden ${
          paletteOpen ? 'opacity-0 pointer-events-none' : ''
        }`}
      >
        <Search size={13} strokeWidth={1.8} className="shrink-0 opacity-80" />
        <span className="truncate font-normal">Search</span>
        <span className="hidden sm:inline font-mono text-[10.5px] opacity-75 shrink-0">Ctrl+P</span>
      </button>

      {/* Right: Window Drag Region + Window Controls Only */}
      <div className="flex items-center justify-end gap-0.5 min-w-0 h-full">
        <div
          data-tauri-drag-region
          onDoubleClick={handleToggleMax}
          className="flex-1 min-w-[8px] h-full"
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
          className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-white hover:bg-[var(--error)] transition-colors shrink-0"
        >
          <X size={13} strokeWidth={1.75} />
        </button>
      </div>

      <PanelOrganizerPopover
        open={layoutOpen}
        anchorRef={layoutBtnRef}
        onClose={() => setLayoutOpen(false)}
      />
    </header>
  );
}
