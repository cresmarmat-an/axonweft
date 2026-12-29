import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Download,
  FolderOpen,
  GitBranch,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { getConnectedProviders } from '../../lib/providers';
import { handleHorizontalWheel } from '../../lib/horizontalScroll';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { ProviderDetection, ProviderQuotaUsage, QuotaWindow } from '../../types/domain';
import { ProviderIcon } from '../ui/ProviderIcon';

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatResetTime(raw: string | null | undefined, includeDate = false): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let dt: Date;
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    dt = new Date(num > 1e12 ? num : num * 1000);
  } else {
    dt = new Date(trimmed);
  }
  if (Number.isNaN(dt.getTime())) return trimmed;
  const diffMs = dt.getTime() - Date.now();
  if (includeDate || diffMs > 20 * 3600 * 1000) {
    return dt.toLocaleString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function quotaToneClass(pct: number, status?: string | null): { text: string; bar: string } {
  if ((status && /limit|reject/i.test(status)) || pct >= 95) {
    return { text: 'text-[var(--error)]', bar: 'bg-[var(--error)]' };
  }
  if (pct >= 75) {
    return { text: 'text-[var(--warning)]', bar: 'bg-[var(--warning)]' };
  }
  return { text: 'text-[var(--success)]', bar: 'bg-[var(--success)]' };
}

function compactQuotaParts(
  quota: ProviderQuotaUsage | null | undefined
): { tag: string; pct: number; status?: string | null }[] {
  if (!quota) return [];
  const parts: { tag: string; pct: number; status?: string | null }[] = [];
  const weeklyWin = quota.weekly ?? quota.modelWeekly;
  if (weeklyWin) {
    parts.push({
      tag: '7d',
      pct: Math.round(weeklyWin.usedPercent),
      status: weeklyWin.status,
    });
  }
  if (quota.fiveHour) {
    parts.push({
      tag: '5h',
      pct: Math.round(quota.fiveHour.usedPercent),
      status: quota.fiveHour.status,
    });
  }
  return parts;
}

function QuotaProgressRow({
  window,
  includeDate,
}: {
  window: QuotaWindow;
  includeDate: boolean;
}) {
  const tone = quotaToneClass(window.usedPercent, window.status);
  const reset = formatResetTime(window.resetsAt, includeDate);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[var(--muted-foreground)]">{window.label}</span>
        <span className={`font-mono tabular-nums ${tone.text}`}>
          {Math.round(window.usedPercent)}% used
        </span>
      </div>
      <div className="h-1.5 rounded-full glass-well overflow-hidden">
        <div
          style={{ width: `${Math.min(100, Math.max(0, window.usedPercent))}%` }}
          className={`h-full transition-all ${tone.bar}`}
        />
      </div>
      {reset && (
        <div className="text-[10px] font-mono text-[var(--muted-foreground)]">
          Resets {reset}
        </div>
      )}
    </div>
  );
}

export function StatusBar() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const gitBranch = useWorkspaceStore((s) => s.gitBranch);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const providers = useWorkspaceStore((s) => s.providers);
  const isRunning = useWorkspaceStore((s) => s.isRunning);
  const runProgressLabel = useWorkspaceStore((s) => s.runProgressLabel);
  const flowDebugState = useWorkspaceStore((s) => s.flowDebugState);
  const modelUsage = useWorkspaceStore((s) => s.modelUsage);
  const quotaUsage = useWorkspaceStore((s) => s.quotaUsage);
  const allProviderQuotas = useWorkspaceStore((s) => s.allProviderQuotas);
  const loadingQuota = useWorkspaceStore((s) => s.loadingQuota);
  const refreshAllProviderQuotas = useWorkspaceStore((s) => s.refreshAllProviderQuotas);
  const appearance = useWorkspaceStore((s) => s.appearance);
  const appVersion = useWorkspaceStore((s) => s.appVersion);
  const updateState = useWorkspaceStore((s) => s.updateState);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const downloadAndInstallUpdate = useWorkspaceStore((s) => s.downloadAndInstallUpdate);
  const applyStagedUpdate = useWorkspaceStore((s) => s.applyStagedUpdate);
  const resetAppZoom = useWorkspaceStore((s) => s.resetAppZoom);
  const tasks = useWorkspaceStore((s) => s.tasks);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const [usageOpen, setUsageOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ bottom: number; right: number }>({ bottom: 32, right: 12 });
  const usageStripRef = useRef<HTMLDivElement>(null);
  const usagePopRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!usageOpen) return;
    useWorkspaceStore.getState().pushOverlayBlock();
    const anchor = usageStripRef.current;
    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      setPopPos({
        bottom: Math.max(30, window.innerHeight - rect.top + 6),
        right: Math.max(8, window.innerWidth - rect.right),
      });
    }
    const onDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (
        usagePopRef.current &&
        !usagePopRef.current.contains(target) &&
        usageStripRef.current &&
        !usageStripRef.current.contains(target)
      ) {
        setUsageOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setUsageOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      useWorkspaceStore.getState().popOverlayBlock();
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [usageOpen]);

  const connectedProviders = useMemo(() => {
    const list = getConnectedProviders(providers);
    if (list.length > 0) return list;
    return providers.filter((p) => p.enabled).slice(0, 4);
  }, [providers]);

  const mergedQuotas = useMemo(() => {
    const map: Record<string, ProviderQuotaUsage> = { ...allProviderQuotas };
    if (quotaUsage && !map[quotaUsage.provider]) {
      map[quotaUsage.provider] = quotaUsage;
    }
    if (
      modelUsage.lastProvider &&
      (modelUsage.fiveHourUtilization !== null || modelUsage.weeklyUtilization !== null)
    ) {
      const existing = map[modelUsage.lastProvider];
      map[modelUsage.lastProvider] = {
        provider: modelUsage.lastProvider,
        model: modelUsage.lastModel ?? existing?.model ?? '',
        planTier: existing?.planTier ?? null,
        fiveHour:
          modelUsage.fiveHourUtilization !== null
            ? {
                label: '5-hour limit',
                usedPercent: modelUsage.fiveHourUtilization,
                resetsAt: modelUsage.fiveHourResetsAt ?? existing?.fiveHour?.resetsAt ?? null,
                status: modelUsage.rateLimitStatus,
              }
            : existing?.fiveHour ?? null,
        weekly:
          modelUsage.weeklyUtilization !== null
            ? {
                label: 'Weekly limit',
                usedPercent: modelUsage.weeklyUtilization,
                resetsAt: modelUsage.weeklyResetsAt ?? existing?.weekly?.resetsAt ?? null,
                status: modelUsage.rateLimitStatus,
              }
            : existing?.weekly ?? null,
        modelWeekly: existing?.modelWeekly ?? null,
        note: existing?.note ?? null,
        fetchedAt: existing?.fetchedAt ?? new Date().toISOString(),
      };
    }
    return map;
  }, [allProviderQuotas, quotaUsage, modelUsage]);

  const runningTasks = tasks.filter((t) => t.status === 'running').length;
  const gitChangedCount = gitStatus?.changes.length ?? 0;
  const highCtx = modelUsage.contextPct >= 75;

  const calmStatus = flowDebugState.paused
    ? 'Paused at breakpoint'
    : isRunning
      ? runProgressLabel || 'Running...'
      : gitChangedCount > 0
        ? `${gitChangedCount} ${gitChangedCount === 1 ? 'change' : 'changes'} to review`
        : 'Ready';

  const renderProviderBadge = (provider: ProviderDetection) => {
    const q = mergedQuotas[provider.id];
    const parts = compactQuotaParts(q);
    const isLocal = provider.id === 'local_ai';
    const summaryTitle =
      parts.length > 0
        ? `${provider.shortName}: ${parts.map((pt) => `${pt.tag} ${pt.pct}%`).join(' / ')}`
        : `${provider.shortName} usage quota`;

    return (
      <button
        key={provider.id}
        type="button"
        onClick={() => setUsageOpen((o) => !o)}
        title={summaryTitle}
        className="h-[20px] px-1.5 rounded-[var(--radius-xs)] hover:bg-white/[0.08] inline-flex items-center gap-1.5 font-mono text-[10.5px] tabular-nums transition-colors"
      >
        <ProviderIcon providerId={provider.id} size={12} />
        {parts.length > 0 ? (
          <span className="inline-flex items-center gap-1.5">
            {parts.map((pt) => {
              const tone = quotaToneClass(pt.pct, pt.status);
              return (
                <span key={pt.tag} className="inline-flex items-center gap-0.5">
                  <span className="text-[var(--muted-foreground)] opacity-75">{pt.tag}</span>
                  <span className={tone.text}>{pt.pct}%</span>
                </span>
              );
            })}
          </span>
        ) : (
          <span className="text-[var(--muted-foreground)]">
            {isLocal ? 'Local' : provider.installed ? 'OK' : 'Off'}
          </span>
        )}
      </button>
    );
  };

  return (
    <footer
      onWheel={handleHorizontalWheel}
      className="relative z-10 h-[26px] shrink-0 px-3 glass-footer shadow-[0_-3px_10px_-6px_rgba(0,2,12,0.46)] flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)] overflow-x-auto whitespace-nowrap no-scrollbar"
    >
      <div className="flex items-center gap-3 shrink-0">
        {rootPath ? (
          <button
            type="button"
            onClick={() => {
              if (gitChangedCount > 0) {
                openPanel('files');
                window.setTimeout(
                  () => window.dispatchEvent(new CustomEvent('axonweft-focus-git-changes')),
                  30
                );
              } else {
                openPanel('terminal');
              }
            }}
            title={gitChangedCount > 0 ? 'Inspect Git Changes in Files' : 'Open Terminal (Ctrl+`)'}
            className="flex items-center gap-1.5 hover:text-[var(--foreground)] transition-colors"
          >
            <GitBranch size={11} strokeWidth={1.75} />
            <span className="font-mono">{gitBranch ?? 'no-git'}</span>
            {gitChangedCount > 0 && (
              <span className="font-mono text-[var(--warning)] tabular-nums">
                ({gitChangedCount})
              </span>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void openFolderPicker()}
            title="Open Project Folder (Ctrl+O)"
            className="flex items-center gap-1.5 hover:text-[var(--foreground)] transition-colors"
          >
            <FolderOpen size={11} strokeWidth={1.75} />
            <span>No folder</span>
          </button>
        )}

        {rootPath && (
          <span
            className={`text-[11px] ${
              flowDebugState.paused
                ? 'text-[var(--warning)]'
                : isRunning
                  ? 'text-[var(--accent)]'
                  : 'text-[var(--muted-foreground)]'
            }`}
          >
            {calmStatus}
          </span>
        )}

        {rootPath && !trusted && (
          <button
            type="button"
            onClick={() => setTrustModalOpen(true)}
            title="Workspace Restricted"
            className="flex items-center gap-1 text-[var(--warning)] hover:opacity-90 transition-opacity"
          >
            <ShieldAlert size={11} strokeWidth={1.75} />
            <span>Restricted</span>
          </button>
        )}

        {tasks.length > 0 && (
          <button
            type="button"
            onClick={() => openPanel('terminal')}
            title="Open Terminal"
            className="flex items-center gap-1.5 font-mono hover:text-[var(--foreground)] transition-colors"
          >
            <Activity
              size={11}
              strokeWidth={1.75}
              className={runningTasks > 0 ? 'text-[var(--success)]' : 'text-[var(--muted-foreground)]'}
            />
            <span>
              {runningTasks > 0 ? `${runningTasks} running` : `${tasks.length} tasks`}
            </span>
          </button>
        )}
      </div>

      {/* Right: All AI Providers Quota Icons Strip + Zoom + Version */}
      <div className="flex items-center gap-2 shrink-0">
        {rootPath && (
          <div
            ref={usageStripRef}
            aria-label="AI Provider Usage Quotas"
            className="flex items-center gap-0.5"
          >
            {connectedProviders.length > 0 ? (
              connectedProviders.map((p) => renderProviderBadge(p))
            ) : (
              <button
                type="button"
                onClick={() => openSettings('providers')}
                className="h-[20px] px-1.5 rounded-[var(--radius-xs)] hover:bg-white/[0.08] font-mono text-[10.5px] text-[var(--warning)]"
              >
                Setup AI
              </button>
            )}
          </div>
        )}

        {appearance.zoomPct !== 100 && (
          <button
            type="button"
            onClick={() => void resetAppZoom()}
            title="Interface zoom level (click or press Ctrl+0 to reset to 100%)"
            className="px-1.5 py-0.5 rounded bg-white/[0.06] font-mono text-[11px] tabular-nums text-[var(--foreground)] transition-colors"
          >
            {appearance.zoomPct}%
          </button>
        )}

        {updateState.status === 'ready' ? (
          <button
            type="button"
            onClick={() => void applyStagedUpdate()}
            title={`Click to install verified Axonweft v${updateState.latestVersion ?? ''} and restart`}
            className="px-2 py-0.5 rounded-md bg-success/15 shadow-[0_0_14px_-4px_var(--success)] text-[var(--success)] font-mono text-[11px] flex items-center gap-1 hover:bg-success/25 transition-colors"
          >
            <RefreshCw size={10} strokeWidth={2} />
            <span>Restart to Update (v{updateState.latestVersion})</span>
          </button>
        ) : updateState.status === 'downloading' ||
          updateState.status === 'verifying' ||
          updateState.status === 'installing' ? (
          <button
            type="button"
            onClick={() => openSettings('extensions')}
            title={updateState.message ?? 'Updating Axonweft'}
            className="flex items-center gap-1 font-mono text-[11px] text-[var(--accent)]"
          >
            <Loader2 size={10} strokeWidth={2} className="animate-spin" />
            <span>
              {updateState.status === 'installing'
                ? 'Restarting...'
                : updateState.status === 'verifying'
                  ? 'Verifying...'
                  : `Updating${
                      updateState.percent !== null ? ` ${Math.round(updateState.percent)}%` : '...'
                    }`}
            </span>
          </button>
        ) : updateState.status === 'available' && updateState.latestVersion ? (
          <button
            type="button"
            onClick={() => void downloadAndInstallUpdate()}
            title={`Download and install Axonweft v${updateState.latestVersion}`}
            className="flex items-center gap-1 font-mono text-[11px] text-[var(--accent)] hover:underline"
          >
            <Download size={10} strokeWidth={1.75} />
            <span>Update v{updateState.latestVersion}</span>
          </button>
        ) : updateState.status === 'checking' ? (
          <span className="flex items-center gap-1 font-mono text-[11px] text-[var(--muted-foreground)]">
            <Loader2 size={10} strokeWidth={2} className="animate-spin" />
            <span>Checking...</span>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void checkForUpdates({ silent: false })}
            title="Click to check for Axonweft updates"
            className="font-mono text-[11px] hover:text-[var(--foreground)] transition-colors"
          >
            v{appVersion}
          </button>
        )}
      </div>

      {/* Unified All-Providers Usage Quotas Popover */}
      {usageOpen &&
        createPortal(
          <div
            ref={usagePopRef}
            style={{ bottom: popPos.bottom, right: popPos.right, width: 356 }}
            className="fixed z-[85] rounded-[var(--radius-lg)] glass-popover p-3.5 space-y-3 text-xs animate-popover-in"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-[var(--foreground)]">
                  AI Usage Quotas
                </span>
                <span className="text-[10px] font-mono text-[var(--muted-foreground)]">
                  Auto-syncs
                </span>
              </div>
              <button
                type="button"
                title="Sync all provider quotas now"
                disabled={loadingQuota}
                onClick={() => void refreshAllProviderQuotas()}
                className="h-6 w-6 rounded-[var(--radius-xs)] glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center justify-center disabled:opacity-40"
              >
                <RefreshCw
                  size={10}
                  strokeWidth={1.85}
                  className={loadingQuota ? 'animate-spin' : ''}
                />
              </button>
            </div>

            <div className="max-h-[290px] overflow-y-auto hairline-scroll space-y-2 pr-0.5">
              {connectedProviders.map((provider) => {
                const q = mergedQuotas[provider.id];
                const hasWindows = Boolean(q?.fiveHour || q?.weekly || q?.modelWeekly);
                return (
                  <div
                    key={provider.id}
                    className="rounded-[var(--radius-md)] glass-well p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 min-w-0">
                        <ProviderIcon providerId={provider.id} size={14} />
                        <span className="font-medium text-[var(--foreground)] truncate">
                          {provider.shortName}
                        </span>
                      </span>
                      <span className="font-mono text-[10px] text-[var(--muted-foreground)] truncate max-w-[140px]">
                        {q?.planTier || provider.models[0] || (provider.installed ? 'Connected' : 'Setup')}
                      </span>
                    </div>

                    {hasWindows ? (
                      <div className="space-y-1.5">
                        {q?.fiveHour && (
                          <QuotaProgressRow window={q.fiveHour} includeDate={false} />
                        )}
                        {q?.weekly && (
                          <QuotaProgressRow window={q.weekly} includeDate={true} />
                        )}
                        {q?.modelWeekly && (
                          <QuotaProgressRow window={q.modelWeekly} includeDate={true} />
                        )}
                      </div>
                    ) : (
                      <div className="text-[10.5px] text-[var(--muted-foreground)] leading-snug">
                        {q?.note ||
                          (provider.id === 'local_ai'
                            ? 'Local hardware inference (no cloud usage cap).'
                            : 'Quota windows are reported automatically during or after turns.')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--muted-foreground)]">Active Context Window</span>
                <span className="font-mono tabular-nums text-[var(--foreground)]">
                  {modelUsage.contextSize > 0
                    ? `${formatTokens(modelUsage.contextUsed)} / ${formatTokens(modelUsage.contextSize)} (${modelUsage.contextPct}%)`
                    : `${modelUsage.contextPct}%`}
                </span>
              </div>
              <div className="h-1.5 rounded-full glass-well overflow-hidden">
                <div
                  style={{ width: `${Math.min(100, modelUsage.contextPct)}%` }}
                  className={`h-full transition-all ${
                    highCtx ? 'bg-[var(--warning)]' : 'bg-[var(--success)]'
                  }`}
                />
              </div>
              <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--muted-foreground)]">
                <span>
                  {formatTokens(modelUsage.sessionInputTokens)} in / {formatTokens(modelUsage.sessionOutputTokens)} out
                </span>
                <span>
                  ${modelUsage.sessionCostUsd.toFixed(4)} ({modelUsage.turns}t)
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => {
                  setUsageOpen(false);
                  openSettings('providers');
                }}
                className="h-7 px-3 rounded-[var(--radius-sm)] glass-pill text-[11px] text-[var(--foreground)]"
              >
                Manage Providers
              </button>
            </div>
          </div>,
          document.body
        )}
    </footer>
  );
}
