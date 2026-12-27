import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AppWindow,
  Camera,
  Clipboard,
  Loader2,
  Mic,
  Send,
  Command as QuickIcon,
  Users,
  X,
} from 'lucide-react';
import { tauriApi } from '../../lib/tauriApi';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { DesktopWindowInfo } from '../../types/domain';

export function QuickLauncherModal() {
  const open = useWorkspaceStore((s) => s.quickLauncherOpen);
  const setOpen = useWorkspaceStore((s) => s.setQuickLauncherOpen);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const sendChat = useWorkspaceStore((s) => s.sendChat);
  const launchSwarm = useWorkspaceStore((s) => s.launchSwarm);
  const addInlineAttachment = useWorkspaceStore((s) => s.addInlineAttachment);
  const setLiveVoiceOpen = useWorkspaceStore((s) => s.setLiveVoiceOpen);
  const createGeneralProject = useWorkspaceStore((s) => s.createGeneralProject);
  const openGeneralProject = useWorkspaceStore((s) => s.openGeneralProject);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const setWorkspaceMode = useLayoutStore((s) => s.setWorkspaceMode);

  const [prompt, setPrompt] = useState('');
  const [windows, setWindows] = useState<DesktopWindowInfo[]>([]);
  const [selectedWindow, setSelectedWindow] = useState<DesktopWindowInfo | null>(null);
  const [includeClipboard, setIncludeClipboard] = useState(false);
  const [includeScreen, setIncludeScreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    window.setTimeout(() => inputRef.current?.focus(), 30);
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      void tauriApi.listOpenDesktopWindows().then(setWindows).catch(() => {});
    }
  }, [open]);

  if (!open) return null;

  const ensureWorkspaceReady = async (): Promise<boolean> => {
    if (rootPath) return true;
    const proj = await createGeneralProject('Quick Chat', 'Everyday questions & notes', '');
    if (!proj) return false;
    await openGeneralProject(proj);
    return true;
  };

  const handleDispatch = async (mode: 'chat' | 'swarm') => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const ready = await ensureWorkspaceReady();
      if (!ready) {
        setBusy(false);
        return;
      }

      if (selectedWindow || includeClipboard || includeScreen) {
        try {
          const snap = await tauriApi.captureDesktopContext({
            windowTitle: selectedWindow?.title ?? null,
            processName: selectedWindow?.processName ?? null,
            includeClipboard,
            includeScreenshot: includeScreen,
          });
          if (snap.clipboardText) {
            addInlineAttachment({
              id: `ql-clip-${Date.now().toString(36)}`,
              name: 'clipboard.txt',
              path: 'clipboard://quick-ask',
              mimeType: 'text/plain',
              isImage: false,
              byteSize: snap.clipboardText.length,
              base64Data: null,
              textExcerpt: snap.clipboardText,
            });
          }
          if (snap.screenshotBase64) {
            addInlineAttachment({
              id: `ql-screen-${Date.now().toString(36)}`,
              name: 'screen-capture.png',
              path: 'clipboard://screen-capture.png',
              mimeType: 'image/png',
              isImage: true,
              byteSize: snap.screenshotBase64.length,
              base64Data: snap.screenshotBase64,
              textExcerpt: null,
            });
          }
        } catch {
          /* continue even if desktop capture unavailable */
        }
      }

      const fullPrompt = selectedWindow
        ? `[Context from open app: ${selectedWindow.processName} - ${selectedWindow.title}]\n\n${trimmed}`
        : trimmed;

      setPrompt('');
      setOpen(false);
      if (mode === 'swarm') {
        await launchSwarm({
          goal: fullPrompt,
          presetId: 'feature-team',
          personaIds: ['architect', 'frontend', 'qa'],
          useWorktrees: true,
        });
      } else {
        setWorkspaceMode('chat');
        await sendChat(fullPrompt);
      }
    } catch (err) {
      showToast(String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) setOpen(false);
      }}
      className="fixed inset-0 z-[110] bg-[var(--backdrop)] backdrop-blur-sm flex items-start justify-center pt-[14vh] px-4"
    >
      <div className="w-full max-w-[640px] rounded-2xl glass-modal p-4 space-y-3">
        <div className="flex items-center gap-2.5">
          <QuickIcon size={16} className="text-[var(--accent)] shrink-0" />
          <input
            ref={inputRef}
            value={prompt}
            onChange={(ev) => setPrompt(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Escape') {
                setOpen(false);
              } else if (ev.key === 'Enter' && !ev.shiftKey) {
                ev.preventDefault();
                void handleDispatch('chat');
              }
            }}
            placeholder="Quick Ask anything, or run an Agent Team..."
            className="flex-1 bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]"
          >
            <X size={14} />
          </button>
        </div>

        {/* Work with Open Apps + Quick Toggles */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setIncludeClipboard((v) => !v)}
              className={`h-7 px-2.5 rounded-xl text-[11px] flex items-center gap-1.5 transition-all ${
                includeClipboard
                  ? 'glass-gem font-medium'
                  : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Clipboard size={11} />
              <span>Clipboard</span>
            </button>

            <button
              type="button"
              onClick={() => setIncludeScreen((v) => !v)}
              className={`h-7 px-2.5 rounded-xl text-[11px] flex items-center gap-1.5 transition-all ${
                includeScreen
                  ? 'glass-gem font-medium'
                  : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Camera size={11} />
              <span>Screen</span>
            </button>

            {windows.length > 0 && (
              <div className="inline-flex items-center gap-1.5 h-7 px-2 rounded-xl glass-well">
                <AppWindow size={11} className="text-[var(--accent)] shrink-0" />
                <select
                  value={selectedWindow ? String(selectedWindow.pid) : ''}
                  onChange={(ev) => {
                    const found = windows.find((w) => String(w.pid) === ev.target.value) ?? null;
                    setSelectedWindow(found);
                  }}
                  className="bg-transparent text-[11px] text-[var(--foreground)] max-w-[170px] focus:outline-none"
                >
                  <option value="">Attach Open App...</option>
                  {windows.map((w) => (
                    <option key={`${w.pid}-${w.title}`} value={String(w.pid)}>
                      {w.processName}: {w.title.slice(0, 32)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setLiveVoiceOpen(true);
              }}
              className="h-7 px-2.5 rounded-xl glass-well text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center gap-1.5"
            >
              <Mic size={11} className="text-[var(--accent)]" />
              <span>Live Voice</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy || !prompt.trim()}
              onClick={() => void handleDispatch('swarm')}
              className="h-8 px-3 rounded-xl glass-pill text-xs text-[var(--foreground)] flex items-center gap-1.5 disabled:opacity-40"
            >
              <Users size={12} className="text-[var(--accent)]" />
              <span>Run Team</span>
            </button>
            <button
              type="button"
              disabled={busy || !prompt.trim()}
              onClick={() => void handleDispatch('chat')}
              className="h-8 px-3.5 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
            >
              {busy ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
              <span>Ask</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
