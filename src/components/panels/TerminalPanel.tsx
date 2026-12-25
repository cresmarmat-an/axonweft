import { useEffect, useMemo, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {
  Pencil,
  Plus,
  RotateCw,
  ShieldAlert,
  Sparkles,
  Terminal as TermIcon,
  X,
} from 'lucide-react';
import { getThemePreset, resolveMonoFontStack } from '../../lib/appearance';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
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

    const term = new XTerm({
      cursorBlink: currentApp.terminalCursorBlink,
      fontSize: currentApp.editorFontSize,
      fontFamily: resolveMonoFontStack(currentApp.monoFont),
      theme: themePreset.terminalTheme,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    termRef.current = term;
    fitRef.current = fit;

    const dataDisp = term.onData((chunk) => {
      void tauriApi.terminalWrite(tabId, chunk);
    });

    let unlistenData: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    void tauriApi
      .onTerminalData((payload) => {
        if (payload.id === tabId) {
          term.write(payload.data);
          outputCbRef.current(tabId, payload.data);
        }
      })
      .then((fn) => {
        unlistenData = fn;
      });

    void tauriApi
      .onTerminalExit((payload) => {
        if (payload.id === tabId) term.writeln('\r\n[shell exited]');
      })
      .then((fn) => {
        unlistenExit = fn;
      });

    void tauriApi
      .terminalSpawn(tabId, rootPath, term.cols, term.rows)
      .catch((err) => showToast(formatIpcError(err), 'error'));

    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        fit.fit();
        void tauriApi.terminalResize(tabId, term.cols, term.rows);
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      dataDisp.dispose();
      unlistenData?.();
      unlistenExit?.();
      void tauriApi.terminalKill(tabId);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [tabId, rootPath, restartToken, showToast]);

  useEffect(() => {
    const term = termRef.current;
    const fit = fitRef.current;
    const el = containerRef.current;
    if (!term) return;

    const themePreset = getThemePreset(appearance.theme);
    term.options.theme = themePreset.terminalTheme;
    term.options.fontFamily = resolveMonoFontStack(appearance.monoFont);
    term.options.fontSize = appearance.editorFontSize;
    term.options.cursorBlink = appearance.terminalCursorBlink;

    if (fit && el && el.clientWidth > 0 && el.clientHeight > 0) {
      window.requestAnimationFrame(() => {
        fit.fit();
        void tauriApi.terminalResize(tabId, term.cols, term.rows);
      });
    }
  }, [
    tabId,
    appearance.theme,
    appearance.monoFont,
    appearance.editorFontSize,
    appearance.terminalCursorBlink,
  ]);

  useEffect(() => {
    if (active && fitRef.current && termRef.current) {
      window.requestAnimationFrame(() => {
        fitRef.current?.fit();
        if (termRef.current) {
          void tauriApi.terminalResize(tabId, termRef.current.cols, termRef.current.rows);
          termRef.current.focus();
        }
      });
    }
  }, [active, tabId]);

  return (
    <div
      ref={containerRef}
      className={active ? 'flex-1 min-h-0 p-2 overflow-hidden bg-[var(--background)]' : 'hidden'}
    />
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
  const showToast = useWorkspaceStore((s) => s.showToast);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const counterRef = useRef(1);
  const cancelRenameRef = useRef(false);
  const tailBuffersRef = useRef<Record<string, string>>({});

  const [tabs, setTabs] = useState<TerminalTabMeta[]>([{ id: 'term-1', label: 'Terminal 1' }]);
  const [activeId, setActiveId] = useState('term-1');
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
    const prev = tailBuffersRef.current[tabId] ?? '';
    const next = prev + stripAnsi(chunk);
    tailBuffersRef.current[tabId] = next.length > 6000 ? next.slice(next.length - 6000) : next;
  };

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

  if (!trusted || !rootPath) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 bg-[var(--background)]">
        <div className="text-center space-y-2 max-w-xs">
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
            className="h-7 px-3 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium"
          >
            Trust Folder
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--background)] overflow-hidden">
      <div className="h-8 px-2 border-b border-[var(--border)] bg-[var(--sidebar)] flex items-center justify-between gap-2 overflow-x-auto whitespace-nowrap hairline-scroll shrink-0">
        <div className="flex items-center gap-1 shrink-0">
          {tabs.map((tab) => {
            const isAct = tab.id === activeId;
            const isRenaming = renamingTabId === tab.id;
            return (
              <div
                key={tab.id}
                onClick={() => setActiveId(tab.id)}
                onDoubleClick={() => startRenameTab(tab.id, tab.label)}
                onContextMenu={(ev) => {
                  ev.preventDefault();
                  startRenameTab(tab.id, tab.label);
                }}
                title="Click to focus, double-click or right-click to rename"
                className={`group h-6 pl-2 pr-1 rounded-md text-xs flex items-center gap-1 cursor-pointer transition-colors shrink-0 ${
                  isRenaming ? 'max-w-[200px]' : 'max-w-[180px]'
                } ${
                  isAct
                    ? 'bg-[var(--card)] text-[var(--foreground)] font-medium border border-accent/40'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-background/70 border border-transparent'
                }`}
              >
                <TermIcon size={11} strokeWidth={1.75} className="shrink-0 opacity-80" />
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
                    className="w-28 h-5 px-1.5 rounded bg-[var(--background)] border border-[var(--accent)] text-xs text-[var(--foreground)] focus:outline-none"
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
                    className={`h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)] transition-opacity shrink-0 ${
                      isAct ? 'opacity-60 hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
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
                    className="h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--background)] opacity-60 group-hover:opacity-100 shrink-0"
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
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors shrink-0"
          >
            <Plus size={12} strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="hidden md:flex items-center gap-1">
            {quickCommands.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => void tauriApi.terminalWrite(activeId, `${cmd}\r`)}
                className="h-6 px-2 rounded-md bg-background/75 border border-[var(--border)] hover:border-accent/45 font-mono text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors shrink-0"
              >
                {cmd}
              </button>
            ))}
          </div>
          <button
            type="button"
            title="Send recent terminal output to AI Chat for debugging"
            onClick={debugRecentOutputInChat}
            className="h-6 px-2 rounded-md bg-accent/12 border border-accent/35 hover:bg-accent/20 text-[11px] font-medium text-[var(--accent)] inline-flex items-center gap-1 transition-colors shrink-0"
          >
            <Sparkles size={10} strokeWidth={1.75} />
            <span className="hidden sm:inline">Debug in Chat</span>
          </button>
          <button
            type="button"
            title="Restart Active Shell"
            onClick={restartActive}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] shrink-0"
          >
            <RotateCw size={11} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {tabs.map((tab) => (
        <TerminalInstance
          key={tab.id}
          tabId={tab.id}
          rootPath={rootPath}
          active={tab.id === activeId}
          restartToken={restartMap[tab.id] ?? 0}
          onOutputChunk={appendTailBuffer}
        />
      ))}
    </div>
  );
}
