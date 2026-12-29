import { useEffect, useMemo, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {
  AlertTriangle,
  Columns2,
  FileCode2,
  Pencil,
  Plus,
  RotateCw,
  Search,
  ShieldAlert,
  Wrench as DebugIcon,
  Terminal as TermIcon,
  X,
} from 'lucide-react';
import { getThemePreset, resolveMonoFontStack } from '../../lib/appearance';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { handleHorizontalWheel } from '../../lib/horizontalScroll';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

interface TerminalTabMeta {
  id: string;
  label: string;
}

const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)/g;

function stripAnsi(raw: string): string {
  return raw.replace(ANSI_ESCAPE_RE, '').replace(/\r/g, '');
}

function TerminalInstance({
  tabId,
  rootPath,
  active,
  restartToken,
  onOutputChunk,
}: {
  tabId: string;
  rootPath: string;
  active: boolean;
  restartToken: number;
  onOutputChunk: (tabId: string, chunk: string) => void;
}) {
  const showToast = useWorkspaceStore((s) => s.showToast);
  const appearance = useWorkspaceStore((s) => s.appearance);
  const containerRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const outputCbRef = useRef(onOutputChunk);
  outputCbRef.current = onOutputChunk;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const currentApp = useWorkspaceStore.getState().appearance;
    const themePreset = getThemePreset(currentApp.theme);
    const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

    const term = new XTerm({
      allowTransparency: true,
      cursorBlink: currentApp.terminalCursorBlink,
      cursorStyle: 'bar',
      cursorWidth: 2,
      lineHeight: 1.38,
      scrollback: 5000,
      fontSize: currentApp.editorFontSize,
      fontFamily: resolveMonoFontStack(currentApp.monoFont),
      theme: {
        ...themePreset.terminalTheme,
        background: '#00000000',
      },
    });
    let disposed = false;
    let opened = false;
    const pendingChunks: string[] = [];

    const fit = new FitAddon();
    term.loadAddon(fit);

    const safeFitAndResize = (focusAfter = false) => {
      if (disposed || !opened || termRef.current !== term) return;
      if (el.clientWidth < 16 || el.clientHeight < 16) return;
      try {
        fit.fit();
        if (inTauri) {
          void tauriApi.terminalResize(tabId, term.cols, term.rows);
        }
        if (focusAfter) {
          term.focus();
        }
      } catch {
        /* Ignore transient xterm renderer measurement race during unmount or hidden layout. */
      }
    };

    const dataDisp = term.onData((chunk) => {
      if (!opened || disposed) return;
      if (inTauri) {
        void tauriApi.terminalWrite(tabId, chunk);
      } else if (chunk === '\r') {
        term.write(`\r\nPS ${rootPath}> `);
      } else if (chunk === '\x7f') {
        term.write('\b \b');
      } else {
        term.write(chunk);
      }
    });

    let unlistenData: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;
    let fitRaf = 0;

    const openRaf = window.requestAnimationFrame(() => {
      if (disposed || !containerRef.current) return;
      try {
        term.open(el);
        opened = true;
        termRef.current = term;
        fitRef.current = fit;
      } catch {
        return;
      }

      if (!inTauri) {
        term.writeln(`\x1b[90mWindows PowerShell\x1b[0m`);
        term.write(`PS ${rootPath}> `);
      } else if (pendingChunks.length > 0) {
        for (const chunk of pendingChunks.splice(0)) {
          term.write(chunk);
        }
      }

      fitRaf = window.requestAnimationFrame(() => {
        safeFitAndResize(false);
      });

      if (inTauri) {
        void tauriApi
          .terminalSpawn(tabId, rootPath, term.cols, term.rows)
          .catch((err) => {
            if (!disposed) showToast(formatIpcError(err), 'error');
          });
      }
    });

    if (inTauri) {
      void tauriApi
        .onTerminalData((payload) => {
          if (!disposed && payload.id === tabId) {
            if (opened) {
              term.write(payload.data);
            } else {
              pendingChunks.push(payload.data);
            }
            outputCbRef.current(tabId, payload.data);
          }
        })
        .then((fn) => {
          if (disposed) fn();
          else unlistenData = fn;
        });

      void tauriApi
        .onTerminalExit((payload) => {
          if (!disposed && payload.id === tabId) {
            if (opened) {
              term.writeln('\r\n[shell exited]');
            } else {
              pendingChunks.push('\r\n[shell exited]\r\n');
            }
          }
        })
        .then((fn) => {
          if (disposed) fn();
          else unlistenExit = fn;
        });
    }

    const observer = new ResizeObserver(() => {
      safeFitAndResize(false);
    });
    observer.observe(el);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(openRaf);
      window.cancelAnimationFrame(fitRaf);
      observer.disconnect();
      dataDisp.dispose();
      unlistenData?.();
      unlistenExit?.();
      if (inTauri && opened) {
        void tauriApi.terminalKill(tabId);
      }
      termRef.current = null;
      fitRef.current = null;
      if (opened) {
        try {
          term.dispose();
        } catch {
          /* Ignore xterm dispose cleanup race */
        }
      }
    };
  }, [tabId, rootPath, restartToken, showToast]);

  useEffect(() => {
    const term = termRef.current;
    const fit = fitRef.current;
    const el = containerRef.current;
    if (!term) return;

    const themePreset = getThemePreset(appearance.theme);
    term.options.theme = {
      ...themePreset.terminalTheme,
      background: '#00000000',
    };
    term.options.fontFamily = resolveMonoFontStack(appearance.monoFont);
    term.options.fontSize = appearance.editorFontSize;
    term.options.cursorBlink = appearance.terminalCursorBlink;

    if (fit && el && el.clientWidth >= 16 && el.clientHeight >= 16) {
      const raf = window.requestAnimationFrame(() => {
        if (termRef.current !== term) return;
        try {
          fit.fit();
          if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
            void tauriApi.terminalResize(tabId, term.cols, term.rows);
          }
        } catch {
          /* Ignore transient xterm layout race */
        }
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [
    tabId,
    appearance.theme,
    appearance.monoFont,
    appearance.editorFontSize,
    appearance.terminalCursorBlink,
  ]);

  useEffect(() => {
    const el = containerRef.current;
    if (active && fitRef.current && termRef.current && el) {
      const term = termRef.current;
      const fit = fitRef.current;
      const raf = window.requestAnimationFrame(() => {
        if (termRef.current !== term || el.clientWidth < 16 || el.clientHeight < 16) return;
        try {
          fit.fit();
          if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
            void tauriApi.terminalResize(tabId, term.cols, term.rows);
          }
          term.focus();
        } catch {
          /* Ignore transient xterm layout race */
        }
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [active, tabId]);

  const isLightTheme = getThemePreset(appearance.theme).isLight;

  return (
    <div
      className={
        active
          ? `flex-1 min-h-0 px-3.5 py-2.5 overflow-hidden ${
              isLightTheme ? 'bg-white/35' : 'bg-black/22'
            }`
          : 'hidden'
      }
    >
      <div ref={containerRef} className="w-full h-full" />
    </div>
  );
}

export function TerminalPanel() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const files = useWorkspaceStore((s) => s.files);
  const terminalCommandQueue = useWorkspaceStore((s) => s.terminalCommandQueue);
  const consumeTerminalCommand = useWorkspaceStore((s) => s.consumeTerminalCommand);
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);
  const requestComposerDraft = useWorkspaceStore((s) => s.requestComposerDraft);
  const openMediaOrFile = useWorkspaceStore((s) => s.openMediaOrFile);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const counterRef = useRef(1);
  const cancelRenameRef = useRef(false);
  const tailBuffersRef = useRef<Record<string, string>>({});

  const [tabs, setTabs] = useState<TerminalTabMeta[]>([{ id: 'term-1', label: 'Terminal 1' }]);
  const [activeId, setActiveId] = useState('term-1');
  const [splitMode, setSplitMode] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [detectedErrorLine, setDetectedErrorLine] = useState<string | null>(null);
  const [detectedFileRef, setDetectedFileRef] = useState<{ path: string; line: number } | null>(null);
  const [restartMap, setRestartMap] = useState<Record<string, number>>({});
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [tabTitleDraft, setTabTitleDraft] = useState('');

  /*
      Infer high-signal quick commands from actual project manifests present in
      the opened repository instead of showing irrelevant hardcoded commands.
  */
  const quickCommands = useMemo(() => {
    const fileSet = new Set(files.map((f) => f.path.toLowerCase()));
    const cmds: string[] = ['git status'];
    if (fileSet.has('package.json')) {
      cmds.push('npm test', 'npm run build');
    }
    if (fileSet.has('cargo.toml') || fileSet.has('src-tauri/cargo.toml')) {
      cmds.push('cargo test');
    }
    if (fileSet.has('pyproject.toml') || fileSet.has('requirements.txt')) {
      cmds.push('pytest');
    }
    if (fileSet.has('go.mod')) {
      cmds.push('go test ./...');
    }
    return cmds.slice(0, 4);
  }, [files]);

  useEffect(() => {
    counterRef.current = 1;
    tailBuffersRef.current = {};
    setTabs([{ id: 'term-1', label: 'Terminal 1' }]);
    setActiveId('term-1');
    setRestartMap({});
    setRenamingTabId(null);
  }, [rootPath]);

  useEffect(() => {
    if (!terminalCommandQueue || !trusted || !rootPath) return;
    const queued = terminalCommandQueue;
    consumeTerminalCommand(queued.id);
    const timer = window.setTimeout(() => {
      void tauriApi.terminalWrite(activeId, `${queued.command}\r`);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [terminalCommandQueue, activeId, trusted, rootPath, consumeTerminalCommand]);

  const appendTailBuffer = (tabId: string, chunk: string) => {
    const cleanChunk = stripAnsi(chunk);
    const prev = tailBuffersRef.current[tabId] ?? '';
    const next = prev + cleanChunk;
    tailBuffersRef.current[tabId] = next.length > 10000 ? next.slice(next.length - 10000) : next;

    const lines = cleanChunk.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (/(?:error\[E\d+\]|error TS\d+|SyntaxError|TypeError|ReferenceError|FAIL\s|panicked at|Traceback)/i.test(trimmed)) {
        setDetectedErrorLine(trimmed.slice(0, 140));
      }
      const locMatch = trimmed.match(/([A-Za-z0-9_./\\-]+\.(?:ts|tsx|js|jsx|rs|py|go|css|json)):(\d+)/);
      if (locMatch) {
        const relPath = locMatch[1].replace(/\\/g, '/').replace(/^\.\//, '');
        const lineNum = Number(locMatch[2]);
        if (relPath && Number.isFinite(lineNum)) {
          setDetectedFileRef({ path: relPath, line: lineNum });
        }
      }
    }
  };

  const toggleSplitPane = () => {
    if (!splitMode && tabs.length < 2) {
      counterRef.current += 1;
      const newId = `term-${counterRef.current}`;
      setTabs((prev) => [...prev, { id: newId, label: `Terminal ${counterRef.current}` }]);
    }
    setSplitMode((s) => !s);
  };

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!searchOpen || !q) return [];
    const buf = tailBuffersRef.current[activeId] ?? '';
    return buf
      .split('\n')
      .filter((l) => l.toLowerCase().includes(q))
      .slice(-15);
  }, [searchOpen, searchQuery, activeId, detectedErrorLine]);

  const debugRecentOutputInChat = () => {
    const raw = (tailBuffersRef.current[activeId] ?? '').trim();
    if (!raw) {
      showToast('No terminal output captured yet in this tab', 'info');
      return;
    }
    const tailLines = raw.split('\n').slice(-55).join('\n').trim();
    requestComposerDraft(
      `Help me diagnose and fix this terminal output:\n\`\`\`text\n${tailLines}\n\`\`\`\n`
    );
    openPanel('chat');
    showToast('Sent recent terminal output to AI Chat', 'info');
  };

  const startRenameTab = (tabId: string, currentLabel: string) => {
    cancelRenameRef.current = false;
    setRenamingTabId(tabId);
    setTabTitleDraft(currentLabel);
  };

  const commitRenameTab = (tabId: string) => {
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false;
      setRenamingTabId(null);
      return;
    }
    const trimmed = tabTitleDraft.trim().slice(0, 60);
    if (trimmed) {
      setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, label: trimmed } : t)));
    }
    setRenamingTabId(null);
  };

  const addTab = () => {
    counterRef.current += 1;
    const id = `term-${counterRef.current}`;
    setTabs((prev) => [...prev, { id, label: `Terminal ${counterRef.current}` }]);
    setActiveId(id);
  };

  const closeTab = (id: string) => {
    if (tabs.length <= 1) return;
    void tauriApi.terminalKill(id);
    delete tailBuffersRef.current[id];
    if (renamingTabId === id) setRenamingTabId(null);
    const next = tabs.filter((t) => t.id !== id);
    setTabs(next);
    if (activeId === id) setActiveId(next[next.length - 1].id);
  };

  const restartActive = () => {
    tailBuffersRef.current[activeId] = '';
    setRestartMap((m) => ({ ...m, [activeId]: (m[activeId] ?? 0) + 1 }));
  };

  useEffect(() => {
    const activeEl = document.querySelector<HTMLElement>(`[data-term-tab="${activeId}"]`);
    activeEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [activeId, tabs.length]);

  if (!trusted || !rootPath) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 bg-transparent">
        <div className="text-center space-y-2.5 max-w-xs rounded-2xl glass-card p-5">
          <ShieldAlert size={18} strokeWidth={1.75} className="mx-auto text-[var(--warning)]" />
          <div className="text-xs font-medium text-[var(--foreground)]">
            Terminal Disabled in Restricted Mode
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">
            Trust this folder before launching interactive Windows ConPTY shells.
          </p>
          <button
            type="button"
            onClick={() => setTrustModalOpen(true)}
            className="h-7 px-3.5 rounded-lg glass-gem text-xs font-medium"
          >
            Trust Folder
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-transparent overflow-hidden">
      <div className="h-10 px-3 bg-white/[0.02] shadow-[0_3px_10px_-6px_rgba(0,2,12,0.42)] flex items-center justify-between gap-2 shrink-0">
        <div
          onWheel={handleHorizontalWheel}
          className="flex-1 flex items-center gap-1 min-w-0 overflow-x-auto whitespace-nowrap no-scrollbar py-1.5"
        >
          {tabs.map((tab) => {
            const isAct = tab.id === activeId;
            const isRenaming = renamingTabId === tab.id;
            return (
              <div
                key={tab.id}
                data-term-tab={tab.id}
                onClick={() => setActiveId(tab.id)}
                onDoubleClick={() => startRenameTab(tab.id, tab.label)}
                onContextMenu={(ev) => {
                  ev.preventDefault();
                  startRenameTab(tab.id, tab.label);
                }}
                title="Click to focus, double-click or right-click to rename"
                className={`group h-7 pl-2.5 pr-1.5 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer transition-all shrink-0 ${
                  isRenaming ? 'max-w-[208px]' : 'max-w-[184px]'
                } ${
                  isAct
                    ? 'tab-pill-active'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.05]'
                }`}
              >
                <TermIcon
                  size={11}
                  strokeWidth={1.85}
                  className={`shrink-0 ${isAct ? 'text-[var(--accent)]' : 'opacity-75'}`}
                />
                {isRenaming ? (
                  <input
                    autoFocus
                    type="text"
                    maxLength={60}
                    value={tabTitleDraft}
                    onFocus={(ev) => ev.currentTarget.select()}
                    onClick={(ev) => ev.stopPropagation()}
                    onDoubleClick={(ev) => ev.stopPropagation()}
                    onChange={(ev) => setTabTitleDraft(ev.target.value)}
                    onBlur={() => commitRenameTab(tab.id)}
                    onKeyDown={(ev) => {
                      ev.stopPropagation();
                      if (ev.key === 'Enter') {
                        commitRenameTab(tab.id);
                      } else if (ev.key === 'Escape') {
                        cancelRenameRef.current = true;
                        setRenamingTabId(null);
                      }
                    }}
                    className="w-28 h-5 px-1.5 rounded-md glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  />
                ) : (
                  <span className="truncate">{tab.label}</span>
                )}
                {!isRenaming && (
                  <button
                    type="button"
                    title={`Rename ${tab.label}`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      startRenameTab(tab.id, tab.label);
                    }}
                    className={`h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-opacity shrink-0 ${
                      isAct ? 'opacity-55 hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    <Pencil size={9} strokeWidth={1.75} />
                  </button>
                )}
                {tabs.length > 1 && (
                  <button
                    type="button"
                    title={`Close ${tab.label}`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      closeTab(tab.id);
                    }}
                    className="h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-white/[0.08] opacity-60 group-hover:opacity-100 shrink-0"
                  >
                    <X size={10} strokeWidth={1.75} />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            title="New Terminal Tab"
            onClick={addTab}
            className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors shrink-0"
          >
            <Plus size={13} strokeWidth={1.85} />
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div
            onWheel={handleHorizontalWheel}
            className="hidden md:flex items-center gap-1.5 max-w-[260px] overflow-x-auto whitespace-nowrap no-scrollbar"
          >
            {quickCommands.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => void tauriApi.terminalWrite(activeId, `${cmd}\r`)}
                className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.10] shadow-[0_1px_4px_-1px_rgba(0,1,10,0.40)] font-mono text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors shrink-0"
              >
                {cmd}
              </button>
            ))}
          </div>
          <button
            type="button"
            title="Split Terminal Side-by-Side"
            onClick={toggleSplitPane}
            className={`h-7 w-7 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
              splitMode
                ? 'glass-neu-tile-active text-[var(--accent)]'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]'
            }`}
          >
            <Columns2 size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Search Terminal Output"
            onClick={() => setSearchOpen((o) => !o)}
            className={`h-7 w-7 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
              searchOpen
                ? 'glass-neu-tile-active text-[var(--accent)]'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]'
            }`}
          >
            <Search size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Send recent terminal output to AI Chat for debugging"
            onClick={debugRecentOutputInChat}
            className="h-7 px-2.5 rounded-lg bg-accent/15 hover:bg-accent/22 shadow-[0_1px_5px_-1px_rgba(0,1,10,0.42)] text-[11px] font-medium text-[var(--accent)] inline-flex items-center gap-1.5 transition-colors shrink-0"
          >
            <DebugIcon size={11} strokeWidth={1.75} />
            <span className="hidden sm:inline">Debug in Chat</span>
          </button>
          <button
            type="button"
            title="Restart Active Shell"
            onClick={restartActive}
            className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors shrink-0"
          >
            <RotateCw size={12} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {searchOpen && (
        <div className="px-3 py-1.5 bg-white/[0.03] flex flex-col gap-1.5 shrink-0">
          <div className="flex items-center gap-2">
            <Search size={11} className="text-[var(--muted-foreground)]" />
            <input
              autoFocus
              type="text"
              value={searchQuery}
              onChange={(ev) => setSearchQuery(ev.target.value)}
              placeholder="Search captured terminal scrollback..."
              className="flex-1 h-6 px-2 rounded-lg glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
            />
            <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
              {searchMatches.length} matches
            </span>
            <button
              type="button"
              onClick={() => setSearchOpen(false)}
              className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              <X size={12} />
            </button>
          </div>
          {searchMatches.length > 0 && (
            <div className="max-h-24 overflow-y-auto hairline-scroll rounded-lg glass-well p-1.5 font-mono text-[10px] space-y-0.5">
              {searchMatches.map((m, i) => (
                <div key={i} className="truncate text-foreground/85">
                  {m}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className={`flex-1 min-h-0 flex ${splitMode && tabs.length >= 2 ? 'flex-row gap-1' : 'flex-col'} overflow-hidden`}>
        {(() => {
          const secondId =
            splitMode && tabs.length >= 2
              ? tabs.find((t) => t.id !== activeId)?.id ?? null
              : null;
          return tabs.map((tab) => {
            const visible = tab.id === activeId || tab.id === secondId;
            return (
              <TerminalInstance
                key={tab.id}
                tabId={tab.id}
                rootPath={rootPath}
                active={visible}
                restartToken={restartMap[tab.id] ?? 0}
                onOutputChunk={appendTailBuffer}
              />
            );
          });
        })()}
      </div>

      {(detectedErrorLine || detectedFileRef) && (
        <div className="px-3 py-1.5 bg-white/[0.03] flex items-center justify-between gap-2 text-[11px] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {detectedErrorLine && (
              <span className="inline-flex items-center gap-1.5 text-[var(--error)] truncate">
                <AlertTriangle size={11} className="shrink-0" />
                <span className="font-mono truncate">{detectedErrorLine}</span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {detectedFileRef && (
              <button
                type="button"
                onClick={() => void openMediaOrFile(detectedFileRef.path, true)}
                className="h-6 px-2 rounded-lg glass-pill font-mono text-[10px] text-[var(--foreground)] flex items-center gap-1"
              >
                <FileCode2 size={10} />
                <span>
                  {detectedFileRef.path.split('/').pop()}:{detectedFileRef.line}
                </span>
              </button>
            )}
            {detectedErrorLine && (
              <button
                type="button"
                onClick={() => {
                  debugRecentOutputInChat();
                  setDetectedErrorLine(null);
                }}
                className="h-6 px-2.5 rounded-lg glass-gem text-[10px] font-medium flex items-center gap-1"
              >
                <DebugIcon size={10} /> Fix in Chat
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setDetectedErrorLine(null);
                setDetectedFileRef(null);
              }}
              className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              <X size={11} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
