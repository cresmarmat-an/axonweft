import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { THEME_PRESETS } from '../../lib/appearance';
import { PANEL_LABELS, PANEL_ORDER, useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

interface PaletteAction {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}

export function CommandPaletteModal() {
  const open = useWorkspaceStore((s) => s.paletteOpen);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const graph = useWorkspaceStore((s) => s.graph);
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen);
  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const createManualSnapshot = useWorkspaceStore((s) => s.createManualSnapshot);
  const tidyGraph = useWorkspaceStore((s) => s.tidyGraph);
  const clearCanvas = useWorkspaceStore((s) => s.clearCanvas);
  const selectAllNodes = useWorkspaceStore((s) => s.selectAllNodes);
  const resetWorkspaceClean = useWorkspaceStore((s) => s.resetWorkspaceClean);
  const toggleMinimap = useWorkspaceStore((s) => s.toggleMinimap);
  const runFlow = useWorkspaceStore((s) => s.runFlow);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const clearChatSession = useWorkspaceStore((s) => s.clearChatSession);
  const createChatSession = useWorkspaceStore((s) => s.createChatSession);
  const compactChatSession = useWorkspaceStore((s) => s.compactChatSession);
  const exportChatMarkdown = useWorkspaceStore((s) => s.exportChatMarkdown);
  const exportFlowJson = useWorkspaceStore((s) => s.exportFlowJson);
  const importFlowJson = useWorkspaceStore((s) => s.importFlowJson);
  const refreshGitStatus = useWorkspaceStore((s) => s.refreshGitStatus);
  const createBrowserTab = useWorkspaceStore((s) => s.createBrowserTab);
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen);
  const updateAppearance = useWorkspaceStore((s) => s.updateAppearance);
  const zoomInApp = useWorkspaceStore((s) => s.zoomInApp);
  const zoomOutApp = useWorkspaceStore((s) => s.zoomOutApp);
  const resetAppZoom = useWorkspaceStore((s) => s.resetAppZoom);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const createWorkflow = useWorkspaceStore((s) => s.createWorkflow);

  const togglePanel = useLayoutStore((s) => s.togglePanel);
  const openPanel = useLayoutStore((s) => s.openPanel);
  const applyPreset = useLayoutStore((s) => s.applyPreset);

  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const actions = useMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      {
        id: 'open-folder',
        label: 'Open Project Folder...',
        hint: 'Ctrl+O',
        run: () => void openFolderPicker(),
      },
      {
        id: 'settings-providers',
        label: 'Settings: Providers & Local CLIs',
        hint: 'Settings',
        run: () => openSettings('providers'),
      },
      {
        id: 'settings-appearance',
        label: 'Settings: Appearance, Themes & Fonts',
        hint: 'Appearance',
        run: () => openSettings('appearance'),
      },
      {
        id: 'settings-safety',
        label: 'Settings: Safety & Rules',
        hint: 'Settings',
        run: () => openSettings('safety'),
      },
      {
        id: 'settings-workspace',
        label: 'Settings: Workspace & Engine',
        hint: 'Settings',
        run: () => openSettings('workspace'),
      },
      {
        id: 'settings-extensions',
        label: 'Settings: Skills, MCP Servers & Hooks',
        hint: 'Settings',
        run: () => openSettings('extensions'),
      },
      {
        id: 'zoom-in',
        label: 'View: Zoom In Interface',
        hint: 'Ctrl++',
        run: () => void zoomInApp(),
      },
      {
        id: 'zoom-out',
        label: 'View: Zoom Out Interface',
        hint: 'Ctrl+-',
        run: () => void zoomOutApp(),
      },
      {
        id: 'zoom-reset',
        label: 'View: Reset Interface Zoom (100%)',
        hint: 'Ctrl+0',
        run: () => void resetAppZoom(),
      },
      ...THEME_PRESETS.map((theme) => ({
        id: `theme-${theme.id}`,
        label: `Theme: ${theme.name} (${theme.isLight ? 'Light' : 'Dark'})`,
        hint: 'Theme',
        run: () => void updateAppearance({ theme: theme.id }),
      })),
      {
        id: 'check-updates',
        label: 'Check for Axonweft Updates',
        hint: 'Updater',
        run: () => void checkForUpdates({ silent: false }),
      },
      {
        id: 'keyboard-shortcuts',
        label: 'Show Keyboard Shortcuts',
        hint: 'Ctrl+/',
        run: () => setShortcutsOpen(true),
      },
      {
        id: 'new-browser-tab',
        label: 'Browser: Open New Internet Tab',
        hint: 'Browser',
        run: () => {
          openPanel('browser');
          createBrowserTab('https://www.google.com', true);
        },
      },
    ];

    if (rootPath) {
      base.push(
        {
          id: 'run-plan',
          label: 'Plan Flow (Read-Only Audit)',
          hint: 'Canvas',
          run: () => void runFlow(true),
        },
        {
          id: 'run-flow',
          label: 'Run Flow',
          hint: 'Canvas',
          run: () => void runFlow(false),
        },
        {
          id: 'save-snap',
          label: 'Save .axonweft Snapshot',
          hint: 'Snapshot',
          run: () => void createManualSnapshot('Manual Snapshot'),
        },
        {
          id: 'tidy-flow',
          label: 'Tidy Flow Layout',
          hint: 'Canvas',
          run: () => tidyGraph(),
        },
        {
          id: 'select-all-nodes',
          label: 'Select All Canvas Nodes',
          hint: 'Ctrl+A',
          run: () => selectAllNodes(),
        },
        {
          id: 'clear-canvas',
          label: 'Clear Canvas (Start Clean)',
          hint: 'Canvas',
          run: () => clearCanvas(),
        },
        {
          id: 'reset-clean',
          label: 'Reset Folder Canvas & Chat Clean',
          hint: 'Workspace',
          run: () => void resetWorkspaceClean(),
        },
        {
          id: 'new-workflow-canvas',
          label: 'Canvas: Create New Workflow Canvas',
          hint: 'Workflows',
          run: () => {
            openPanel('canvas');
            createWorkflow();
          },
        },
        {
          id: 'open-project-memory',
          label: 'Memory: Open Shared Project Memory',
          hint: 'Ctrl+5',
          run: () => openPanel('memory'),
        },
        {
          id: 'new-chat-tab',
          label: 'New Chat Session Tab',
          hint: 'Chat',
          run: () => {
            openPanel('chat');
            createChatSession();
          },
        },
        {
          id: 'new-chat-session',
          label: 'Clear Active Chat Tab (Reset Context)',
          hint: 'Chat',
          run: () => void clearChatSession(),
        },
        {
          id: 'search-files',
          label: 'Search Text Across Workspace Files',
          hint: 'Ctrl+Shift+F',
          run: () => {
            openPanel('files');
            window.setTimeout(() => {
              window.dispatchEvent(new CustomEvent('axonweft-focus-file-search'));
            }, 40);
          },
        },
        {
          id: 'compact-chat',
          label: 'Compact Chat Context & Reset Provider Session',
          hint: 'Chat',
          run: () => void compactChatSession(),
        },
        {
          id: 'export-chat-md',
          label: 'Export Chat Transcript (.md)',
          hint: 'Chat',
          run: () => void exportChatMarkdown(),
        },
        {
          id: 'export-flow-json',
          label: 'Export Canvas Flow (.json)',
          hint: 'Canvas',
          run: () => void exportFlowJson(),
        },
        {
          id: 'import-flow-json',
          label: 'Import Canvas Flow (.json)',
          hint: 'Canvas',
          run: () => void importFlowJson(),
        },
        {
          id: 'refresh-git',
          label: 'Refresh Git Status & View Changes',
          hint: 'Git',
          run: () => {
            void refreshGitStatus();
            openPanel('files');
          },
        },
        {
          id: 'toggle-minimap',
          label: 'Toggle Canvas Minimap',
          hint: 'Canvas',
          run: () => toggleMinimap(),
        },
        {
          id: 'preset-default',
          label: 'Layout Preset: Default 3-Column',
          hint: 'Layout',
          run: () => applyPreset('default'),
        },
        {
          id: 'preset-split-studio',
          label: 'Layout Preset: Studio Split (Chat + Stage)',
          hint: 'Layout',
          run: () => applyPreset('splitStudio'),
        },
        {
          id: 'preset-architect',
          label: 'Layout Preset: Architect',
          hint: 'Layout',
          run: () => applyPreset('architect'),
        },
        {
          id: 'preset-build',
          label: 'Layout Preset: Build & Verify',
          hint: 'Layout',
          run: () => applyPreset('build'),
        },
        {
          id: 'preset-focus',
          label: 'Layout Preset: Focus Canvas',
          hint: 'Layout',
          run: () => applyPreset('focus'),
        }
      );

      for (const pid of PANEL_ORDER) {
        base.push({
          id: `toggle-${pid}`,
          label: `Toggle Panel: ${PANEL_LABELS[pid]}`,
          hint: 'Panel',
          run: () => togglePanel(pid),
        });
      }

      for (const node of graph?.nodes ?? []) {
        base.push({
          id: `node-${node.id}`,
          label: `Jump to Node: ${node.title}`,
          hint: node.tag,
          run: () => {
            selectNode(node.id);
            openPanel('inspector');
          },
        });
      }
    }

    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (a) => a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q)
    );
  }, [
    rootPath,
    graph,
    query,
    openFolderPicker,
    openSettings,
    runFlow,
    createManualSnapshot,
    tidyGraph,
    selectAllNodes,
    clearCanvas,
    resetWorkspaceClean,
    clearChatSession,
    createChatSession,
    compactChatSession,
    exportChatMarkdown,
    exportFlowJson,
    importFlowJson,
    refreshGitStatus,
    createBrowserTab,
    setShortcutsOpen,
    updateAppearance,
    zoomInApp,
    zoomOutApp,
    resetAppZoom,
    toggleMinimap,
    applyPreset,
    togglePanel,
    selectNode,
    openPanel,
  ]);

  if (!open) return null;

  return (
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) setPaletteOpen(false);
      }}
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[2px] flex items-start justify-center pt-[14vh] p-4"
    >
      <div className="w-full max-w-lg rounded-xl bg-[var(--card)] border border-[var(--card-border)] shadow-2xl overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-[var(--card-border)] bg-[var(--sidebar)] flex items-center gap-2.5">
          <Search size={14} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(ev) => {
              setQuery(ev.target.value);
              setIndex(0);
            }}
            onKeyDown={(ev) => {
              if (ev.key === 'ArrowDown') {
                ev.preventDefault();
                setIndex((i) => Math.min(actions.length - 1, i + 1));
              } else if (ev.key === 'ArrowUp') {
                ev.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (ev.key === 'Enter' && actions[index]) {
                ev.preventDefault();
                setPaletteOpen(false);
                actions[index].run();
              } else if (ev.key === 'Escape') {
                setPaletteOpen(false);
              }
            }}
            placeholder="Search commands, panels, layouts, or flow nodes..."
            className="w-full bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
        </div>

        <div className="p-1.5 max-h-80 overflow-y-auto hairline-scroll space-y-0.5">
          {actions.length === 0 ? (
            <div className="px-3 py-4 text-xs text-[var(--muted-foreground)] text-center">
              No matching commands
            </div>
          ) : (
            actions.map((item, i) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setPaletteOpen(false);
                  item.run();
                }}
                className={`w-full px-3 py-2 rounded-lg text-xs text-left flex items-center justify-between gap-2 transition-colors ${
                  i === index
                    ? 'bg-[var(--sidebar)] text-[var(--foreground)] font-medium'
                    : 'text-[var(--foreground)]/85 hover:bg-[var(--sidebar)]'
                }`}
              >
                <span className="truncate">{item.label}</span>
                <span className="font-mono text-xs text-[var(--muted-foreground)] shrink-0">
                  {item.hint}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
