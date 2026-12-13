import { useCallback, useEffect, useRef, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Eye,
  FileSearch,
  Globe,
  Loader2,
  Monitor,
  Plus,
  RotateCw,
  Smartphone,
  Tablet,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

const BOOKMARKS = [
  { label: 'Google', url: 'https://www.google.com' },
  { label: 'GitHub', url: 'https://github.com' },
  { label: 'MDN', url: 'https://developer.mozilla.org' },
  { label: 'localhost:5173', url: 'http://localhost:5173' },
  { label: 'localhost:3000', url: 'http://localhost:3000' },
  { label: 'localhost:8080', url: 'http://localhost:8080' },
];

type ViewportPreset = 'full' | 'desktop' | 'tablet' | 'mobile' | 'custom';

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function BrowserPanel() {
  const browserTabs = useWorkspaceStore((s) => s.browserTabs);
  const activeBrowserTabId = useWorkspaceStore((s) => s.activeBrowserTabId);
  const createBrowserTab = useWorkspaceStore((s) => s.createBrowserTab);
  const selectBrowserTab = useWorkspaceStore((s) => s.selectBrowserTab);
  const closeBrowserTab = useWorkspaceStore((s) => s.closeBrowserTab);
  const setBrowserTabMode = useWorkspaceStore((s) => s.setBrowserTabMode);
  const stepBrowserTabZoom = useWorkspaceStore((s) => s.stepBrowserTabZoom);
  const navigateBrowser = useWorkspaceStore((s) => s.navigateBrowser);
  const browserAction = useWorkspaceStore((s) => s.browserAction);

  const settingsOpen = useWorkspaceStore((s) => s.settingsOpen);
  const paletteOpen = useWorkspaceStore((s) => s.paletteOpen);
  const trustModalOpen = useWorkspaceStore((s) => s.trustModalOpen);
  const shortcutsOpen = useWorkspaceStore((s) => s.shortcutsOpen);
  const fullDiffPayload = useWorkspaceStore((s) => s.fullDiffPayload);
  const overlayBlockCount = useWorkspaceStore((s) => s.overlayBlockCount);
  const appZoomPct = useWorkspaceStore((s) => s.appearance.zoomPct);

  const draggingPanel = useLayoutStore((s) => s.draggingPanel);
  const resizingSash = useLayoutStore((s) => s.resizingSash);
  const maximizedPanel = useLayoutStore((s) => s.maximizedPanel);
  const leftWidth = useLayoutStore((s) => s.leftWidth);
  const rightWidth = useLayoutStore((s) => s.rightWidth);
  const bottomHeight = useLayoutStore((s) => s.bottomHeight);
  const browserPanelState = useLayoutStore((s) => s.panels.browser);
  const zoneMode = useLayoutStore((s) => s.zoneMode);
  const activeZoneTab = useLayoutStore((s) => s.activeTab);

  const activeTab =
    browserTabs.find((t) => t.id === activeBrowserTabId) ?? browserTabs[0];

  const [urlDraft, setUrlDraft] = useState(activeTab?.url ?? 'https://www.google.com');
  const [viewport, setViewport] = useState<ViewportPreset>('full');
  const [customWidthPx, setCustomWidthPx] = useState(1024);
  const [draggingFrameWidth, setDraggingFrameWidth] = useState(false);
  const [measuredDims, setMeasuredDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const lastSyncErrorRef = useRef<string | null>(null);

  const isZoneVisible =
    browserPanelState.open &&
    (maximizedPanel === 'browser' ||
      (maximizedPanel === null &&
        (zoneMode[browserPanelState.zone] === 'split' ||
          activeZoneTab[browserPanelState.zone] === 'browser')));

  const overlayBlocked = Boolean(
    settingsOpen ||
      paletteOpen ||
      trustModalOpen ||
      shortcutsOpen ||
      fullDiffPayload ||
      overlayBlockCount > 0 ||
      draggingPanel !== null ||
      resizingSash ||
      draggingFrameWidth
  );

  const tabZoomPct = activeTab?.zoomPct ?? 100;

  useEffect(() => {
    if (activeTab?.url) {
      setUrlDraft(activeTab.url);
    }
  }, [activeTab?.id, activeTab?.url]);

  const syncNativeWebview = useCallback(() => {
    const el = viewportRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      setMeasuredDims({ w: Math.round(r.width), h: Math.round(r.height) });
    }
    if (!isTauriRuntime()) return;
    if (!activeTab || !isZoneVisible || overlayBlocked || activeTab.mode !== 'preview') {
      void tauriApi.browserWebviewHideAll().catch(() => {});
      return;
    }
    if (!el) {
      void tauriApi.browserWebviewHideAll().catch(() => {});
      return;
    }
    const rect = el.getBoundingClientRect();
    const scale = appZoomPct / 100;
    const scaledWidth = Math.round(rect.width * scale);
    const scaledHeight = Math.round(rect.height * scale);
    const visible = scaledWidth >= 24 && scaledHeight >= 24;
    void tauriApi
      .browserWebviewSync({
        tabId: activeTab.id,
        url: activeTab.url,
        x: Math.round(rect.left * scale),
        y: Math.round(rect.top * scale),
        width: scaledWidth,
        height: scaledHeight,
        visible,
        zoomFactor: tabZoomPct / 100,
      })
      .then(() => {
        lastSyncErrorRef.current = null;
      })
      .catch((err) => {
        const msg = formatIpcError(err);
        if (lastSyncErrorRef.current !== `${activeTab.id}:${msg}`) {
          lastSyncErrorRef.current = `${activeTab.id}:${msg}`;
          useWorkspaceStore.getState().showToast(msg, 'error');
        }
      });
  }, [
    activeTab?.id,
    activeTab?.url,
    activeTab?.mode,
    isZoneVisible,
    overlayBlocked,
    appZoomPct,
    tabZoomPct,
  ]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(syncNativeWebview);
    const el = viewportRef.current;
    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        syncNativeWebview();
      });
      observer.observe(el);
    }
    window.addEventListener('resize', syncNativeWebview);
    return () => {
      window.cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', syncNativeWebview);
    };
  }, [
    syncNativeWebview,
    viewport,
    customWidthPx,
    leftWidth,
    rightWidth,
    bottomHeight,
    maximizedPanel,
    browserPanelState.zone,
    browserPanelState.open,
    isZoneVisible,
  ]);

  useEffect(() => {
    return () => {
      if (isTauriRuntime()) {
        void tauriApi.browserWebviewHideAll().catch(() => {});
      }
    };
  }, []);

  if (!activeTab) return null;

  const openExternal = () => {
    if (isTauriRuntime()) {
      void openUrl(activeTab.url).catch(() => {
        window.open(activeTab.url, '_blank', 'noopener,noreferrer');
      });
    } else {
      window.open(activeTab.url, '_blank', 'noopener,noreferrer');
    }
  };

  const resolvedFrameWidth =
    viewport === 'mobile'
      ? 390
      : viewport === 'tablet'
        ? 768
        : viewport === 'desktop'
          ? 1280
          : viewport === 'custom'
            ? customWidthPx
            : null;

  const startViewportWidthDrag = (side: 'left' | 'right', startX: number) => {
    const currentPx =
      resolvedFrameWidth ?? Math.round(viewportRef.current?.getBoundingClientRect().width ?? 1024);
    const maxStageW = Math.max(
      360,
      Math.round((stageRef.current?.getBoundingClientRect().width ?? 1600) - 24)
    );
    setViewport('custom');
    setCustomWidthPx(Math.min(maxStageW, Math.max(320, currentPx)));
    setDraggingFrameWidth(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const delta = side === 'right' ? dx * 2 : -dx * 2;
      const next = Math.min(Math.min(1600, maxStageW), Math.max(320, Math.round(currentPx + delta)));
      setCustomWidthPx(next);
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setDraggingFrameWidth(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const handleWheelZoom = (ev: React.WheelEvent) => {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    stepBrowserTabZoom(activeTab.id, ev.deltaY < 0 ? 'in' : 'out');
  };

  return (
    <div
      onWheel={handleWheelZoom}
      className="flex-1 min-h-0 flex flex-col bg-[var(--background)] overflow-hidden"
    >
      <div className="h-8 px-1.5 border-b border-[var(--card-border)] bg-[var(--background)]/85 flex items-center gap-1 overflow-x-auto whitespace-nowrap hairline-scroll shrink-0">
        {browserTabs.map((tab) => {
          const isActive = tab.id === activeTab.id;
          return (
            <div
              key={tab.id}
              onClick={() => selectBrowserTab(tab.id)}
              title={tab.url}
              className={`group h-6 pl-2 pr-1 rounded-md text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 max-w-[176px] ${
                isActive
                  ? 'bg-[var(--card)] text-[var(--foreground)] font-medium border border-[var(--card-border)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]/50'
              }`}
            >
              {tab.loading ? (
                <Loader2 size={10} strokeWidth={2} className="animate-spin text-[var(--success)] shrink-0" />
              ) : (
                <Globe size={10} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
              )}
              <span className="truncate">{tab.title || 'New Tab'}</span>
              <button
                type="button"
                title="Close Browser Tab"
                onClick={(ev) => {
                  ev.stopPropagation();
                  closeBrowserTab(tab.id);
                }}
                className="h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)] opacity-60 group-hover:opacity-100 shrink-0"
              >
                <X size={10} strokeWidth={1.75} />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          title="New Browser Tab"
          onClick={() => createBrowserTab('https://www.google.com', true)}
          className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] shrink-0"
        >
          <Plus size={12} strokeWidth={2} />
        </button>
      </div>

      <div className="px-2 py-1.5 border-b border-[var(--card-border)] bg-[var(--sidebar)] flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          title="Back"
          onClick={() => void browserAction('back')}
          className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] shrink-0"
        >
          <ArrowLeft size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="Forward"
          onClick={() => void browserAction('forward')}
          className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] shrink-0"
        >
          <ArrowRight size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="Reload"
          onClick={() => void browserAction('reload')}
          className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] shrink-0"
        >
          {activeTab.loading ? (
            <Loader2 size={13} strokeWidth={1.75} className="animate-spin text-[var(--success)]" />
          ) : (
            <RotateCw size={13} strokeWidth={1.75} />
          )}
        </button>

        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            void navigateBrowser(urlDraft, false, activeTab.id);
          }}
          className="flex-1 min-w-0 flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] focus-within:border-[var(--muted-foreground)] surface-well"
        >
          <Globe size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
          <input
            type="text"
            value={urlDraft}
            onChange={(ev) => setUrlDraft(ev.target.value)}
            onFocus={(ev) => ev.currentTarget.select()}
            placeholder="Search Google or enter URL (github.com, localhost:5173)..."
            className="flex-1 min-w-0 bg-transparent font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
          {activeTab.fetchResult && activeTab.mode === 'inspector' && (
            <span
              className={`font-mono text-[11px] shrink-0 ${
                activeTab.fetchResult.status >= 200 && activeTab.fetchResult.status < 400
                  ? 'text-[var(--success)]'
                  : 'text-[var(--error)]'
              }`}
            >
              {activeTab.fetchResult.status}
            </span>
          )}
        </form>

        <div className="h-7 p-0.5 rounded-md bg-[var(--background)] border border-[var(--card-border)] flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            title="Zoom Out Browser Page"
            disabled={tabZoomPct <= 25}
            onClick={() => stepBrowserTabZoom(activeTab.id, 'out')}
            className="h-6 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] disabled:opacity-35 transition-colors"
          >
            <ZoomOut size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Reset Browser Page Zoom to 100%"
            onClick={() => stepBrowserTabZoom(activeTab.id, 'reset')}
            className={`h-6 px-1.5 rounded font-mono text-[11px] tabular-nums transition-colors ${
              tabZoomPct !== 100
                ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]'
            }`}
          >
            {tabZoomPct}%
          </button>
          <button
            type="button"
            title="Zoom In Browser Page"
            disabled={tabZoomPct >= 300}
            onClick={() => stepBrowserTabZoom(activeTab.id, 'in')}
            className="h-6 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] disabled:opacity-35 transition-colors"
          >
            <ZoomIn size={12} strokeWidth={1.75} />
          </button>
        </div>

        <div className="h-7 p-0.5 rounded-md bg-[var(--background)] border border-[var(--card-border)] flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setBrowserTabMode(activeTab.id, 'preview')}
            className={`h-6 px-2 rounded text-[11px] flex items-center gap-1 ${
              activeTab.mode === 'preview'
                ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            <Eye size={11} strokeWidth={1.75} />
            <span>Live</span>
          </button>
          <button
            type="button"
            onClick={() => setBrowserTabMode(activeTab.id, 'inspector')}
            className={`h-6 px-2 rounded text-[11px] flex items-center gap-1 ${
              activeTab.mode === 'inspector'
                ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            <FileSearch size={11} strokeWidth={1.75} />
            <span>Inspect</span>
          </button>
        </div>

        <div className="hidden md:flex items-center gap-0.5 shrink-0">
          {(
            [
              { id: 'full', Icon: Monitor, title: 'Fill Panel Width (100%)' },
              { id: 'tablet', Icon: Tablet, title: 'Tablet Width (768px)' },
              { id: 'mobile', Icon: Smartphone, title: 'Mobile Width (390px)' },
            ] as { id: ViewportPreset; Icon: typeof Monitor; title: string }[]
          ).map(({ id, Icon, title }) => (
            <button
              key={id}
              type="button"
              title={title}
              onClick={() => setViewport(id)}
              className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors ${
                viewport === id
                  ? 'bg-[var(--card)] text-[var(--foreground)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Icon size={13} strokeWidth={1.75} />
            </button>
          ))}
        </div>

        <button
          type="button"
          title="Open in System Browser"
          onClick={openExternal}
          className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] shrink-0"
        >
          <ExternalLink size={13} strokeWidth={1.75} />
        </button>
      </div>

      <div className="px-2.5 py-1 border-b border-[var(--card-border)]/70 bg-[var(--background)] flex items-center justify-between gap-2 shrink-0 text-[11px]">
        <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap hairline-scroll min-w-0">
          <span className="text-[var(--muted-foreground)]">Quick:</span>
          {BOOKMARKS.map((bm) => (
            <button
              key={bm.url}
              type="button"
              onClick={() => void navigateBrowser(bm.url, false, activeTab.id)}
              className="px-2 py-0.5 rounded bg-[var(--sidebar)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] font-mono text-[var(--foreground)]/85 transition-colors"
            >
              {bm.label}
            </button>
          ))}
        </div>
        {resolvedFrameWidth !== null && (
          <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px] text-[var(--muted-foreground)]">
            <span className="tabular-nums">{resolvedFrameWidth}px</span>
            <button
              type="button"
              onClick={() => setViewport('full')}
              className="px-1.5 py-0.5 rounded bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-[var(--foreground)]"
            >
              Fit
            </button>
          </div>
        )}
      </div>

      {activeTab.loading && (
        <div className="h-[2px] w-full bg-[var(--card-border)] overflow-hidden shrink-0">
          <div className="h-full w-1/3 bg-[var(--success)] animate-pulse" />
        </div>
      )}

      {activeTab.mode === 'preview' ? (
        <div
          ref={stageRef}
          className="flex-1 min-h-0 flex items-stretch justify-center bg-[var(--surface-well)] overflow-hidden"
        >
          {resolvedFrameWidth !== null && (
            <div
              title="Drag to resize browser viewport width"
              onMouseDown={(ev) => startViewportWidthDrag('left', ev.clientX)}
              className="w-2.5 cursor-col-resize flex items-center justify-center group shrink-0"
            >
              <div className="w-1 h-12 rounded-full bg-[var(--card-border)] group-hover:bg-[var(--accent)] transition-colors" />
            </div>
          )}

          <div
            ref={viewportRef}
            style={{ width: resolvedFrameWidth !== null ? `${resolvedFrameWidth}px` : '100%' }}
            className={`relative h-full max-w-full bg-[var(--background)] ${
              resolvedFrameWidth !== null
                ? 'border-x border-[var(--card-border)] surface-card-shadow'
                : ''
            }`}
          >
            {isTauriRuntime() ? (
              <div className="h-full w-full flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[var(--muted-foreground)] select-none">
                <Globe size={18} strokeWidth={1.5} className="opacity-50" />
                <div className="font-mono text-[var(--foreground)]/80 truncate max-w-md">
                  {resizingSash || draggingFrameWidth
                    ? `Resizing Browser · ${measuredDims.w} x ${measuredDims.h} · ${tabZoomPct}%`
                    : overlayBlocked
                      ? 'Browser paused while menu or modal is open'
                      : activeTab.url}
                </div>
              </div>
            ) : (
              <iframe
                key={`${activeTab.id}-${activeTab.nonce}`}
                src={activeTab.url}
                title={activeTab.title}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
                style={{ zoom: `${tabZoomPct}%` }}
                className="w-full h-full border-0 bg-white"
              />
            )}
          </div>

          {resolvedFrameWidth !== null && (
            <div
              title="Drag to resize browser viewport width"
              onMouseDown={(ev) => startViewportWidthDrag('right', ev.clientX)}
              className="w-2.5 cursor-col-resize flex items-center justify-center group shrink-0"
            >
              <div className="w-1 h-12 rounded-full bg-[var(--card-border)] group-hover:bg-[var(--accent)] transition-colors" />
            </div>
          )}
        </div>
      ) : (
        <div
          style={{ fontSize: `${Math.round(13 * (tabZoomPct / 100))}px` }}
          className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-4 space-y-3 select-text"
        >
          {activeTab.fetchResult ? (
            <div className="w-full max-w-[880px] mx-auto space-y-3">
              <div className="rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-card-shadow p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[var(--foreground)] truncate">
                    {activeTab.fetchResult.title}
                  </div>
                  <span className="px-2 py-0.5 rounded bg-[var(--card)] font-mono text-[11px] text-[var(--foreground)] shrink-0">
                    HTTP {activeTab.fetchResult.status}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-[var(--muted-foreground)] truncate">
                  {activeTab.fetchResult.finalUrl} · {activeTab.fetchResult.contentType}
                </div>
              </div>

              <div className="rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-card-shadow p-3 space-y-1.5">
                <div className="text-xs font-medium text-[var(--foreground)]">Page Content</div>
                <pre className="text-xs font-mono text-[var(--foreground)]/85 whitespace-pre-wrap leading-relaxed m-0 max-h-[340px] overflow-y-auto hairline-scroll">
                  {activeTab.fetchResult.textExcerpt || '(empty response body)'}
                </pre>
              </div>

              {activeTab.fetchResult.links.length > 0 && (
                <div className="rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-card-shadow p-3 space-y-1.5">
                  <div className="text-xs font-medium text-[var(--foreground)]">
                    Discovered Links ({activeTab.fetchResult.links.length})
                  </div>
                  <div className="space-y-1">
                    {activeTab.fetchResult.links.map((link, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => void navigateBrowser(link.href, false, activeTab.id)}
                        className="w-full text-left px-2 py-1 rounded hover:bg-[var(--background)] flex items-center justify-between gap-2 text-xs transition-colors"
                      >
                        <span className="text-[var(--foreground)] truncate">{link.label}</span>
                        <span className="font-mono text-[11px] text-[var(--link)] truncate max-w-[55%]">
                          {link.href}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="w-full max-w-[880px] mx-auto rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] p-4 text-xs text-[var(--muted-foreground)] space-y-1.5">
              <div className="font-medium text-[var(--foreground)]">Page Inspector</div>
              <p>
                Loading HTTP headers, readable text, and discovered links for{' '}
                <span className="font-mono text-[var(--foreground)]">{activeTab.url}</span>.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
