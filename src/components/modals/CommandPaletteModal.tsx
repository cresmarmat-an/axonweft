import { useEffect, useMemo, useRef, useState } from 'react';
import { FileCode2, Search, Terminal } from 'lucide-react';
import { THEME_PRESETS } from '../../lib/appearance';
import { fileBasename } from '../../lib/mediaFiles';
import { tauriApi } from '../../lib/tauriApi';
import { CORE_PANEL_ORDER, PANEL_LABELS, useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { CodeSymbol } from '../../types/domain';

interface PaletteItem {
  id: string;
  kind: 'file' | 'command';
  label: string;
  sublabel?: string;
  hint: string;
  badge?: string | null;
  run: (shiftKey?: boolean) => void;
}

/*
    Subsequence fuzzy scorer tuned for source file paths: rewards basename
    matches, contiguous runs, and segment-boundary hits so typing e.g. "ep"
    or "voice.rs" surfaces the right file immediately.
*/
function scoreFuzzyPath(target: string, rawQuery: string): number {
  const q = rawQuery.toLowerCase();
  if (!q) return 1;
  const hay = target.toLowerCase();
  const base = fileBasename(target).toLowerCase();
  if (base === q) return 1000;
  if (base.startsWith(q)) return 850 - base.length;
  const baseIdx = base.indexOf(q);
  if (baseIdx >= 0) return 700 - baseIdx * 4 - target.length * 0.2;
  const fullIdx = hay.indexOf(q);
  if (fullIdx >= 0) return 520 - fullIdx * 2 - target.length * 0.2;

  let qi = 0;
  let score = 0;
  let streak = 0;
  for (let hi = 0; hi < hay.length && qi < q.length; hi++) {
    if (hay[hi] === q[qi]) {
      streak += 1;
      const boundary = hi === 0 || hay[hi - 1] === '/' || hay[hi - 1] === '_' || hay[hi - 1] === '-';
      score += 12 + streak * 4 + (boundary ? 18 : 0);
      qi += 1;
    } else {
      streak = 0;
    }
  }
  return qi === q.length ? Math.max(1, score - target.length * 0.15) : -1;
}

export function CommandPaletteModal() {
  const open = useWorkspaceStore((s) => s.paletteOpen);
  const paletteMode = useWorkspaceStore((s) => s.paletteMode);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const files = useWorkspaceStore((s) => s.files);
  const openFilePaths = useWorkspaceStore((s) => s.openFilePaths);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const graph = useWorkspaceStore((s) => s.graph);
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen);
  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openMediaOrFile = useWorkspaceStore((s) => s.openMediaOrFile);
  const toggleSessionFileTag = useWorkspaceStore((s) => s.toggleSessionFileTag);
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
  const setArenaOpen = useWorkspaceStore((s) => s.setArenaOpen);
  const reverseMapRepoToCanvas = useWorkspaceStore((s) => s.reverseMapRepoToCanvas);
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const queueTerminalCommand = useWorkspaceStore((s) => s.queueTerminalCommand);
  const requestComposerDraft = useWorkspaceStore((s) => s.requestComposerDraft);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const togglePanel = useLayoutStore((s) => s.togglePanel);
  const openPanel = useLayoutStore((s) => s.openPanel);
  const applyPreset = useLayoutStore((s) => s.applyPreset);
  const savedProfiles = useLayoutStore((s) => s.savedProfiles);
  const applyNamedProfile = useLayoutStore((s) => s.applyNamedProfile);
  const saveNamedProfile = useLayoutStore((s) => s.saveNamedProfile);

  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [symbols, setSymbols] = useState<CodeSymbol[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery(
        paletteMode === 'commands' && rootPath
          ? '>'
          : paletteMode === 'symbols' && rootPath
            ? '@'
            : ''
      );
      setIndex(0);
      if (paletteMode === 'symbols' && rootPath) {
        void tauriApi.listWorkspaceSymbols(rootPath, null).then(setSymbols).catch(() => {});
      }
      window.setTimeout(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      }, 0);
    }
  }, [open, paletteMode, rootPath]);

  const isCommandQuery = !rootPath || query.startsWith('>');
  const isSymbolQuery = Boolean(rootPath && query.startsWith('@'));
  const effectiveQuery =
    query.startsWith('>') || query.startsWith('@') ? query.slice(1).trim() : query.trim();

  useEffect(() => {
    if (!open || !isSymbolQuery || !rootPath) return;
    if (symbols.length === 0) {
      void tauriApi.listWorkspaceSymbols(rootPath, effectiveQuery || null).then(setSymbols).catch(() => {});
    }
  }, [open, isSymbolQuery, rootPath, effectiveQuery, symbols.length]);

  const gitChangeMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of gitStatus?.changes ?? []) {
      m.set(c.path.replace(/\\/g, '/'), c.code);
    }
    return m;
  }, [gitStatus]);

  const items = useMemo<PaletteItem[]>(() => {
    if (isSymbolQuery && rootPath) {
      const q = effectiveQuery.toLowerCase();
      return symbols
        .filter((s) => !q || s.name.toLowerCase().includes(q) || s.file.toLowerCase().includes(q))
        .slice(0, 60)
        .map((sym, idx) => ({
          id: `sym:${sym.file}:${sym.line}:${idx}`,
          kind: 'file' as const,
          label: `${sym.name}`,
          sublabel: `${sym.file}:${sym.line}`,
          hint: sym.kind,
          run: () => {
            openPanel('editor');
            void openMediaOrFile(sym.file, false);
          },
        }));
    }
    if (!isCommandQuery && rootPath) {
      const openSet = new Set(openFilePaths);
      const scored: { score: number; item: PaletteItem }[] = [];
      for (const f of files) {
        if (f.isDir || f.isAxonweft || f.path === '.axonweft' || f.path.startsWith('.axonweft/')) {
          continue;
        }
        const s = scoreFuzzyPath(f.path, effectiveQuery);
        if (s < 0) continue;
        const norm = f.path.replace(/\\/g, '/');
        const gitBadge = gitChangeMap.get(norm) ?? null;
        const isOpen = openSet.has(f.path);
        const boost = (gitBadge ? 45 : 0) + (isOpen ? 30 : 0);
        const dirEnd = norm.lastIndexOf('/');
        const dirPath = dirEnd >= 0 ? norm.slice(0, dirEnd) : '';
        scored.push({
          score: s + boost,
          item: {
            id: `file:${f.path}`,
            kind: 'file',
            label: fileBasename(f.path),
            sublabel: dirPath,
            hint: isOpen ? 'Open' : 'File',
            badge: gitBadge,
            run: (shiftKey) => {
              if (shiftKey) {
                toggleSessionFileTag(f.path);
                openPanel('chat');
                showToast(`Tagged ${fileBasename(f.path)} in active Chat`, 'info');
              } else {
                openPanel('editor');
                void openMediaOrFile(f.path, false);
              }
            },
          },
        });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, 60).map((x) => x.item);
    }

    const base: PaletteItem[] = [
      {
        id: 'quick-ask',
        kind: 'command',
        label: 'Quick Ask (Floating Companion Bar)',
        hint: 'Alt+Shift+Space',
        run: () => useWorkspaceStore.getState().setQuickLauncherOpen(true),
      },
      {
        id: 'live-voice',
        kind: 'command',
        label: 'Live Voice (Hands-Free AI Voice)',
        hint: 'Voice',
        run: () => useWorkspaceStore.getState().setLiveVoiceOpen(true),
      },
      {
        id: 'mode-chat',
        kind: 'command',
        label: 'Mode: Chat',
        hint: 'Mode',
        run: () => useLayoutStore.getState().setWorkspaceMode('chat'),
      },
      {
        id: 'mode-build',
        kind: 'command',
        label: 'Mode: Code (Files + Editor + Terminal)',
        hint: 'Mode',
        run: () => useLayoutStore.getState().setWorkspaceMode('build'),
      },
      {
        id: 'mode-swarm',
        kind: 'command',
        label: 'Mode: Team (Custom Agent Swarm)',
        hint: 'Swarm',
        run: () => useLayoutStore.getState().setWorkspaceMode('swarm'),
      },
      {
        id: 'mode-canvas',
        kind: 'command',
        label: 'Mode: Flows (Visual Workflow Canvas)',
        hint: 'Flows',
        run: () => useLayoutStore.getState().setWorkspaceMode('canvas'),
      },
      {
        id: 'mode-review',
        kind: 'command',
        label: 'Mode: Review Inbox (Changes & Approvals)',
        hint: 'Review',
        run: () => useLayoutStore.getState().setWorkspaceMode('review'),
      },
      {
        id: 'refresh-code-index',
        kind: 'command',
        label: 'Refresh Smart Local Code Index',
        hint: 'Index',
        run: () => void useWorkspaceStore.getState().refreshCodeIndex(),
      },
      {
        id: 'open-folder',
        kind: 'command',
        label: 'Open Project Folder...',
        hint: 'Ctrl+O',
        run: () => void openFolderPicker(),
      },
      {
        id: 'settings-providers',
        kind: 'command',
        label: 'Settings: Providers & Local CLIs',
        hint: 'Settings',
        run: () => openSettings('providers'),
      },
      {
        id: 'settings-appearance',
        kind: 'command',
        label: 'Settings: Appearance, Themes & Fonts',
        hint: 'Appearance',
        run: () => openSettings('appearance'),
      },
      {
        id: 'settings-safety',
        kind: 'command',
        label: 'Settings: Safety & Rules',
        hint: 'Settings',
        run: () => openSettings('safety'),
      },
      {
        id: 'settings-workspace',
        kind: 'command',
        label: 'Settings: Workspace & Engine',
        hint: 'Settings',
        run: () => openSettings('workspace'),
      },
      {
        id: 'settings-extensions',
        kind: 'command',
        label: 'Settings: Skills, MCP Servers & Hooks',
        hint: 'Settings',
        run: () => openSettings('extensions'),
      },
      {
        id: 'zoom-in',
        kind: 'command',
        label: 'View: Zoom In Interface',
        hint: 'Ctrl++',
        run: () => void zoomInApp(),
      },
      {
        id: 'zoom-out',
        kind: 'command',
        label: 'View: Zoom Out Interface',
        hint: 'Ctrl+-',
        run: () => void zoomOutApp(),
      },
      {
        id: 'zoom-reset',
        kind: 'command',
        label: 'View: Reset Interface Zoom (100%)',
        hint: 'Ctrl+0',
        run: () => void resetAppZoom(),
      },
      ...THEME_PRESETS.map((theme) => ({
        id: `theme-${theme.id}`,
        kind: 'command' as const,
        label: `Theme: ${theme.name} (${theme.isLight ? 'Light' : 'Dark'})`,
        hint: 'Theme',
        run: () => void updateAppearance({ theme: theme.id }),
      })),
      {
        id: 'check-updates',
        kind: 'command',
        label: 'Check for Axonweft Updates',
        hint: 'Updater',
        run: () => void checkForUpdates({ silent: false }),
      },
      {
        id: 'keyboard-shortcuts',
        kind: 'command',
        label: 'Show Keyboard Shortcuts',
        hint: 'Ctrl+/',
        run: () => setShortcutsOpen(true),
      },
      {
        id: 'new-browser-tab',
        kind: 'command',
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
          id: 'quick-open-files',
          kind: 'command',
          label: 'Quick Open File...',
          hint: 'Ctrl+P',
          run: () => setPaletteOpen(true, 'files'),
        },
        {
          id: 'toggle-terminal',
          kind: 'command',
          label: 'Toggle Terminal Drawer',
          hint: 'Ctrl+`',
          run: () => togglePanel('terminal'),
        },
        {
          id: 'run-plan',
          kind: 'command',
          label: 'Workflow: Plan Flow (Read-Only Audit)',
          hint: 'Workflows',
          run: () => void runFlow(true),
        },
        {
          id: 'run-flow',
          kind: 'command',
          label: 'Workflow: Run Active Flow',
          hint: 'Workflows',
          run: () => void runFlow(false),
        },
        {
          id: 'save-snap',
          kind: 'command',
          label: 'Save .axonweft Snapshot',
          hint: 'Snapshot',
          run: () => void createManualSnapshot('Manual Snapshot'),
        },
        {
          id: 'tidy-flow',
          kind: 'command',
          label: 'Workflow: Tidy Node Layout',
          hint: 'Workflows',
          run: () => tidyGraph(),
        },
        {
          id: 'select-all-nodes',
          kind: 'command',
          label: 'Workflow: Select All Nodes',
          hint: 'Ctrl+A',
          run: () => selectAllNodes(),
        },
        {
          id: 'clear-canvas',
          kind: 'command',
          label: 'Workflow: Clear Active Canvas',
          hint: 'Workflows',
          run: () => clearCanvas(),
        },
        {
          id: 'reset-clean',
          kind: 'command',
          label: 'Reset Folder Canvas & Chat Clean',
          hint: 'Workspace',
          run: () => void resetWorkspaceClean(),
        },
        {
          id: 'new-workflow-canvas',
          kind: 'command',
          label: 'Workflow: Create New Canvas',
          hint: 'Workflows',
          run: () => {
            openPanel('canvas');
            createWorkflow();
          },
        },
        {
          id: 'open-project-memory',
          kind: 'command',
          label: 'Memory: Open Shared Project Memory',
          hint: 'Ctrl+7',
          run: () => openPanel('memory'),
        },
        {
          id: 'new-chat-tab',
          kind: 'command',
          label: 'Chat: New Session Tab',
          hint: 'Chat',
          run: () => {
            openPanel('chat');
            createChatSession();
          },
        },
        {
          id: 'new-chat-session',
          kind: 'command',
          label: 'Chat: Clear Active Tab (Reset Context)',
          hint: 'Chat',
          run: () => void clearChatSession(),
        },
        {
          id: 'search-files',
          kind: 'command',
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
          kind: 'command',
          label: 'Chat: Compact Context & Reset Provider Session',
          hint: 'Chat',
          run: () => void compactChatSession(),
        },
        {
          id: 'export-chat-md',
          kind: 'command',
          label: 'Chat: Export Transcript (.md)',
          hint: 'Chat',
          run: () => void exportChatMarkdown(),
        },
        {
          id: 'export-flow-json',
          kind: 'command',
          label: 'Workflow: Export Flow (.json)',
          hint: 'Workflows',
          run: () => void exportFlowJson(),
        },
        {
          id: 'import-flow-json',
          kind: 'command',
          label: 'Workflow: Import Flow (.json)',
          hint: 'Workflows',
          run: () => void importFlowJson(),
        },
        {
          id: 'refresh-git',
          kind: 'command',
          label: 'Git: Refresh Status & View Changes',
          hint: 'Git',
          run: () => {
            void refreshGitStatus();
            openPanel('files');
            window.setTimeout(() => {
              window.dispatchEvent(new CustomEvent('axonweft-focus-git-changes'));
            }, 40);
          },
        },
        {
          id: 'toggle-minimap',
          kind: 'command',
          label: 'Workflow: Toggle Minimap',
          hint: 'Workflows',
          run: () => toggleMinimap(),
        },
        {
          id: 'preset-default',
          kind: 'command',
          label: 'Layout Preset: Coding Studio (Default)',
          hint: 'Layout',
          run: () => applyPreset('default'),
        },
        {
          id: 'preset-build',
          kind: 'command',
          label: 'Layout Preset: Full IDE (With Terminal)',
          hint: 'Layout',
          run: () => applyPreset('build'),
        },
        {
          id: 'preset-architect',
          kind: 'command',
          label: 'Layout Preset: Workflows + Memory',
          hint: 'Layout',
          run: () => applyPreset('architect'),
        },
        {
          id: 'preset-split-studio',
          kind: 'command',
          label: 'Layout Preset: Web Preview (Editor + Browser)',
          hint: 'Layout',
          run: () => applyPreset('splitStudio'),
        },
        {
          id: 'jump-symbols',
          kind: 'command',
          label: 'Jump to Code Symbol (@)...',
          hint: 'Ctrl+Shift+O',
          run: () => setPaletteOpen(true, 'symbols'),
        },
        {
          id: 'open-compare-arena',
          kind: 'command',
          label: 'Arena: Multi-Model Compare Arena (Isolated Worktrees)',
          hint: 'Arena',
          run: () => setArenaOpen(true, 'compare'),
        },
        {
          id: 'open-consensus-jury',
          kind: 'command',
          label: 'Arena: Convene Consensus Jury',
          hint: 'Jury',
          run: () => setArenaOpen(true, 'jury'),
        },
        {
          id: 'open-adversarial-loop',
          kind: 'command',
          label: 'Arena: Adversarial Builder vs Breaker',
          hint: 'Swords',
          run: () => setArenaOpen(true, 'adversarial'),
        },
        {
          id: 'reverse-map-repo',
          kind: 'command',
          label: 'Workflow: Reverse-Map Codebase to Canvas',
          hint: 'Workflows',
          run: () => {
            openPanel('canvas');
            void reverseMapRepoToCanvas();
          },
        },
        {
          id: 'preset-pr-review',
          kind: 'command',
          label: 'Layout Profile: PR Review',
          hint: 'Layout',
          run: () => applyPreset('prReview'),
        },
        {
          id: 'save-layout-profile',
          kind: 'command',
          label: 'Layout Profile: Save Current Workspace Layout',
          hint: 'Layout',
          run: () => {
            saveNamedProfile(`Custom ${savedProfiles.length + 1}`);
            showToast('Saved current layout profile', 'success');
          },
        },
        ...savedProfiles.map((prof) => ({
          id: `saved-profile-${prof.id}`,
          kind: 'command' as const,
          label: `Layout Profile: ${prof.name}`,
          hint: 'Saved',
          run: () => applyNamedProfile(prof.id),
        })),
        ...(globalConfig?.actionMacros ?? []).map((macro) => ({
          id: `macro-${macro.id}`,
          kind: 'command' as const,
          label: `Macro: ${macro.name}`,
          hint: `${macro.steps.length} steps`,
          run: () => {
            for (const st of macro.steps) {
              if (st.startsWith('cmd:')) queueTerminalCommand(st.slice(4).trim());
              else if (st.startsWith('chat:')) requestComposerDraft(st.slice(5).trim());
              else queueTerminalCommand(st);
            }
            showToast(`Ran macro "${macro.name}"`, 'success');
          },
        })),
        {
          id: 'preset-focus',
          kind: 'command',
          label: 'Layout Preset: Agent Focus',
          hint: 'Layout',
          run: () => applyPreset('focus'),
        }
      );

      for (const pid of CORE_PANEL_ORDER) {
        base.push({
          id: `toggle-panel-${pid}`,
          kind: 'command',
          label: `Toggle Panel: ${PANEL_LABELS[pid]}`,
          hint: 'Panel',
          run: () => togglePanel(pid),
        });
      }

      for (const node of graph?.nodes ?? []) {
        base.push({
          id: `node-${node.id}`,
          kind: 'command',
          label: `Jump to Workflow Node: ${node.title}`,
          hint: node.tag,
          run: () => {
            selectNode(node.id);
            openPanel('inspector');
          },
        });
      }
    }

    const q = effectiveQuery.toLowerCase();
    if (!q) return base;
    return base.filter(
      (a) => a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q)
    );
  }, [
    isCommandQuery,
    rootPath,
    files,
    openFilePaths,
    gitChangeMap,
    graph,
    effectiveQuery,
    openFolderPicker,
    openMediaOrFile,
    toggleSessionFileTag,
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
    checkForUpdates,
    createWorkflow,
    toggleMinimap,
    applyPreset,
    togglePanel,
    selectNode,
    openPanel,
    setPaletteOpen,
    showToast,
  ]);

  if (!open) return null;

  return (
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) setPaletteOpen(false);
      }}
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-md flex items-start justify-center pt-[12vh] p-4"
    >
      <div className="w-full max-w-xl rounded-2xl glass-modal overflow-hidden">
        <div className="px-4 py-3 bg-white/[0.025] shadow-[0_6px_18px_-8px_rgba(0,2,12,0.55)] flex items-center gap-2.5">
          {isCommandQuery ? (
            <Terminal size={14} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
          ) : (
            <Search size={14} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
          )}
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
                setIndex((i) => Math.min(Math.max(0, items.length - 1), i + 1));
              } else if (ev.key === 'ArrowUp') {
                ev.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (ev.key === 'Enter' && items[index]) {
                ev.preventDefault();
                const chosen = items[index];
                if (chosen.id !== 'quick-open-files') {
                  setPaletteOpen(false);
                }
                chosen.run(ev.shiftKey);
              } else if (ev.key === 'Escape') {
                setPaletteOpen(false);
              }
            }}
            placeholder={
              isCommandQuery
                ? 'Type a command, theme, or layout preset...'
                : 'Type a file name to open (prefix with > for commands)...'
            }
            className="w-full bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
          {rootPath && (
            <button
              type="button"
              onClick={() => {
                setQuery(isCommandQuery ? '' : '>');
                setIndex(0);
                inputRef.current?.focus();
              }}
              className="px-2 py-0.5 rounded-lg glass-pill font-mono text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] shrink-0"
            >
              {isCommandQuery ? 'Files' : '> Cmds'}
            </button>
          )}
        </div>

        <div className="p-2 max-h-[360px] overflow-y-auto hairline-scroll space-y-1">
          {items.length === 0 ? (
            <div className="px-3 py-6 text-xs text-[var(--muted-foreground)] text-center">
              {isCommandQuery ? 'No matching commands' : 'No matching workspace files'}
            </div>
          ) : (
            items.map((item, i) => (
              <button
                key={item.id}
                type="button"
                onClick={(ev) => {
                  if (item.id !== 'quick-open-files') {
                    setPaletteOpen(false);
                  }
                  item.run(ev.shiftKey);
                }}
                className={`w-full px-3 py-2 rounded-xl text-xs text-left flex items-center justify-between gap-2.5 transition-all ${
                  i === index
                    ? 'glass-neu-tile-active text-[var(--foreground)] font-medium'
                    : 'text-foreground/85 hover:bg-white/[0.06]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {item.kind === 'file' && (
                    <FileCode2
                      size={12}
                      strokeWidth={1.75}
                      className="text-[var(--accent)] opacity-80 shrink-0"
                    />
                  )}
                  <span className="truncate">{item.label}</span>
                  {item.sublabel && (
                    <span className="font-mono text-[11px] text-[var(--muted-foreground)] truncate">
                      {item.sublabel}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {item.badge && (
                    <span className="px-1.5 py-0.5 rounded-md bg-warning/15 font-mono text-[10px] text-[var(--warning)]">
                      {item.badge}
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                    {item.hint}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>

        {!isCommandQuery && rootPath && (
          <div className="px-4 py-2 bg-white/[0.02] flex items-center justify-between text-[10px] font-mono text-[var(--muted-foreground)]">
            <span>Enter: open in Editor · Shift+Enter: tag in Chat</span>
            <span>&gt; for commands</span>
          </div>
        )}
      </div>
    </div>
  );
}
