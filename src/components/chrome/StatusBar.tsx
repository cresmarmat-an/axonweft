import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Cpu,
  Download,
  FolderOpen,
  GitBranch,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { resolveActiveModelSelection } from '../../lib/providers';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { QuotaWindow } from '../../types/domain';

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

export function StatusBar() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const gitBranch = useWorkspaceStore((s) => s.gitBranch);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const providers = useWorkspaceStore((s) => s.providers);
  const config = useWorkspaceStore((s) => s.config);
  const isRunning = useWorkspaceStore((s) => s.isRunning);
  const runProgressLabel = useWorkspaceStore((s) => s.runProgressLabel);
  const flowDebugState = useWorkspaceStore((s) => s.flowDebugState);
  const modelUsage = useWorkspaceStore((s) => s.modelUsage);
  const quotaUsage = useWorkspaceStore((s) => s.quotaUsage);
  const loadingQuota = useWorkspaceStore((s) => s.loadingQuota);
  const refreshQuotaUsage = useWorkspaceStore((s) => s.refreshQuotaUsage);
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
  const setWorkspaceMode = useLayoutStore((s) => s.setWorkspaceMode);

  const [usageOpen, setUsageOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ bottom: number; right: number }>({ bottom: 32, right: 12 });
  const usageBtnRef = useRef<HTMLButtonElement>(null);
  const usagePopRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!usageOpen) return;
    useWorkspaceStore.getState().pushOverlayBlock();
    const anchor = usageBtnRef.current;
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
        usageBtnRef.current &&
        !usageBtnRef.current.contains(target)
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

  const resolvedSelection = resolveActiveModelSelection(providers, config);
  const activeProviderId = resolvedSelection.providerId;
  const activeModel = resolvedSelection.model;
  const ready = resolvedSelection.connected;
  const runningTasks = tasks.filter((t) => t.status === 'running').length;
  const gitChangedCount = gitStatus?.changes.length ?? 0;
  const isRateLimited = Boolean(
    modelUsage.rateLimitStatus && /limit|reject/i.test(modelUsage.rateLimitStatus)
  );
  const highCtx = modelUsage.contextPct >= 75;

  const quotaMatchesProvider = quotaUsage?.provider === activeProviderId;
  const liveMatchesProvider = modelUsage.lastProvider === activeProviderId;

  const effectiveFiveHour: QuotaWindow | null =
    isRunning && liveMatchesProvider && modelUsage.fiveHourUtilization !== null
      ? {
          label: '5-hour limit',
          usedPercent: modelUsage.fiveHourUtilization,
          resetsAt:
            modelUsage.fiveHourResetsAt ??
            (quotaMatchesProvider ? quotaUsage?.fiveHour?.resetsAt : null),
          status: modelUsage.rateLimitStatus,
        }
      : quotaMatchesProvider && quotaUsage?.fiveHour
        ? quotaUsage.fiveHour
        : liveMatchesProvider && modelUsage.fiveHourUtilization !== null
          ? {
              label: '5-hour limit',
              usedPercent: modelUsage.fiveHourUtilization,
              resetsAt: modelUsage.fiveHourResetsAt,
              status: modelUsage.rateLimitStatus,
            }
          : null;

  const effectiveWeekly: QuotaWindow | null =
    isRunning && liveMatchesProvider && modelUsage.weeklyUtilization !== null
      ? {
          label: 'Weekly limit',
          usedPercent: modelUsage.weeklyUtilization,
          resetsAt:
            modelUsage.weeklyResetsAt ??
            (quotaMatchesProvider ? quotaUsage?.weekly?.resetsAt : null),
          status: modelUsage.rateLimitStatus,
        }
      : quotaMatchesProvider && quotaUsage?.weekly
        ? quotaUsage.weekly
        : liveMatchesProvider && modelUsage.weeklyUtilization !== null
          ? {
              label: 'Weekly limit',
              usedPercent: modelUsage.weeklyUtilization,
              resetsAt: modelUsage.weeklyResetsAt,
              status: modelUsage.rateLimitStatus,
            }
          : null;

  const effectiveModelWeekly: QuotaWindow | null =
    quotaMatchesProvider && quotaUsage?.modelWeekly ? quotaUsage.modelWeekly : null;

  const primaryWeeklyForPill = effectiveModelWeekly ?? effectiveWeekly;

  const calmStatus = flowDebugState.paused
    ? 'Paused at breakpoint'
    : isRunning
      ? runProgressLabel || 'Running...'
      : gitChangedCount > 0
        ? `${gitChangedCount} ${gitChangedCount === 1 ? 'change' : 'changes'} to review`
        : 'Ready';

  return (
    <footer className="relative z-10 h-[26px] shrink-0 px-3.5 glass-footer shadow-[0_-3px_10px_-6px_rgba(0,2,12,0.46)] flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)] overflow-x-auto whitespace-nowrap hairline-scroll">
      <div className="flex items-center gap-3 shrink-0">
        {rootPath ? (
          <button
            type="button"
            onClick={() => {
              if (gitChangedCount > 0) {
                setWorkspaceMode('review');
              } else {
                openPanel('terminal');
              }
            }}
            title={gitChangedCount > 0 ? 'Review Changes' : 'Open Terminal (Ctrl+`)'}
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
            onClick={() => openPanel('runs')}
            title="View Background Tasks"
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

      <div className="flex items-center gap-3 shrink-0">
        {rootPath && (
          <button
            ref={usageBtnRef}
            type="button"
            onClick={() => setUsageOpen((o) => !o)}
            title="Inspect 5-Hour Limit, Weekly Limit, Context & Token Usage"
            className={`flex items-center gap-1.5 font-mono tabular-nums transition-colors ${
              isRateLimited
                ? 'text-[var(--error)]'
                : highCtx
                  ? 'text-[var(--warning)]'
                  : 'hover:text-[var(--foreground)]'
            }`}
          >
            <Cpu size={11} strokeWidth={1.75} />
            {effectiveFiveHour ? (
              <span
                className={
                  quotaToneClass(effectiveFiveHour.usedPercent, effectiveFiveHour.status).text
                }
              >
                5h {Math.round(effectiveFiveHour.usedPercent)}%
              </span>
            ) : (
              <span>{modelUsage.contextPct}% ctx</span>
            )}
            {primaryWeeklyForPill && (
              <span
                className={
                  quotaToneClass(primaryWeeklyForPill.usedPercent, primaryWeeklyForPill.status).text
                }
              >
                / 7d {Math.round(primaryWeeklyForPill.usedPercent)}%
              </span>
            )}
            {isRateLimited && <span className="text-[var(--error)] font-medium">Limited</span>}
          </button>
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

      {usageOpen &&
        createPortal(
          <div
            ref={usagePopRef}
            style={{ bottom: popPos.bottom, right: popPos.right, width: 318 }}
            className="fixed z-[85] rounded-2xl glass-popover p-3.5 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-medium text-[var(--foreground)] truncate">
                  Model Usage &amp; Limits
                </span>
                {quotaMatchesProvider && quotaUsage?.planTier && (
                  <span className="px-1.5 py-0.5 rounded-md glass-well font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                    {quotaUsage.planTier}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  title={activeModel || 'No CLI connected'}
                  className="font-mono text-[11px] text-[var(--muted-foreground)] truncate max-w-[116px]"
                >
                  {activeModel || 'No CLI connected'}
                </span>
                <button
                  type="button"
                  title="Refresh 5-hour & weekly limits"
                  disabled={loadingQuota}
                  onClick={() => void refreshQuotaUsage()}
                  className="h-5 w-5 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] disabled:opacity-40 transition-colors"
                >
                  <RefreshCw
                    size={11}
                    strokeWidth={1.75}
                    className={loadingQuota ? 'animate-spin' : ''}
                  />
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {effectiveFiveHour || effectiveWeekly || effectiveModelWeekly ? (
                <>
                  {effectiveFiveHour && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--muted-foreground)]">
                          {effectiveFiveHour.label}
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            quotaToneClass(effectiveFiveHour.usedPercent, effectiveFiveHour.status).text
                          }`}
                        >
                          {Math.round(effectiveFiveHour.usedPercent)}% used
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full glass-well overflow-hidden">
                        <div
                          style={{ width: `${Math.min(100, Math.max(0, effectiveFiveHour.usedPercent))}%` }}
                          className={`h-full transition-all ${
                            quotaToneClass(effectiveFiveHour.usedPercent, effectiveFiveHour.status).bar
                          }`}
                        />
                      </div>
                      {formatResetTime(effectiveFiveHour.resetsAt, false) && (
                        <div className="text-[10px] font-mono text-[var(--muted-foreground)]">
                          Resets {formatResetTime(effectiveFiveHour.resetsAt, false)}
                        </div>
                      )}
                    </div>
                  )}

                  {effectiveWeekly && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--muted-foreground)]">
                          {effectiveWeekly.label}
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            quotaToneClass(effectiveWeekly.usedPercent, effectiveWeekly.status).text
                          }`}
                        >
                          {Math.round(effectiveWeekly.usedPercent)}% used
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full glass-well overflow-hidden">
                        <div
                          style={{ width: `${Math.min(100, Math.max(0, effectiveWeekly.usedPercent))}%` }}
                          className={`h-full transition-all ${
                            quotaToneClass(effectiveWeekly.usedPercent, effectiveWeekly.status).bar
                          }`}
                        />
                      </div>
                      {formatResetTime(effectiveWeekly.resetsAt, true) && (
                        <div className="text-[10px] font-mono text-[var(--muted-foreground)]">
                          Resets {formatResetTime(effectiveWeekly.resetsAt, true)}
                        </div>
                      )}
                    </div>
                  )}

                  {effectiveModelWeekly && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--muted-foreground)]">
                          {effectiveModelWeekly.label}
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            quotaToneClass(
                              effectiveModelWeekly.usedPercent,
                              effectiveModelWeekly.status
                            ).text
                          }`}
                        >
                          {Math.round(effectiveModelWeekly.usedPercent)}% used
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full glass-well overflow-hidden">
                        <div
                          style={{
                            width: `${Math.min(100, Math.max(0, effectiveModelWeekly.usedPercent))}%`,
                          }}
                          className={`h-full transition-all ${
                            quotaToneClass(
                              effectiveModelWeekly.usedPercent,
                              effectiveModelWeekly.status
                            ).bar
                          }`}
                        />
                      </div>
                      {formatResetTime(effectiveModelWeekly.resetsAt, true) && (
                        <div className="text-[10px] font-mono text-[var(--muted-foreground)]">
                          Resets {formatResetTime(effectiveModelWeekly.resetsAt, true)}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded-xl glass-well px-3 py-2 text-[11px] text-[var(--muted-foreground)] leading-relaxed">
                  {loadingQuota
                    ? `Checking 5-hour & weekly limits for ${activeModel}...`
                    : (quotaMatchesProvider && quotaUsage?.note) ||
                      (ready
                        ? '5-hour and weekly quota windows are not reported for this provider yet.'
                        : 'Sign in to this provider CLI to inspect 5-hour and weekly quota limits.')}
                </div>
              )}
              {quotaMatchesProvider && quotaUsage?.note && (effectiveFiveHour || effectiveWeekly) && (
                <div className="text-[10px] text-[var(--muted-foreground)] leading-snug">
                  {quotaUsage.note}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--muted-foreground)]">Context Window</span>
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
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl glass-well p-2.5">
                <div className="text-[11px] text-[var(--muted-foreground)]">Session Tokens</div>
                <div className="font-mono tabular-nums text-[var(--foreground)] mt-0.5">
                  {formatTokens(modelUsage.sessionInputTokens)} in / {formatTokens(modelUsage.sessionOutputTokens)} out
                </div>
              </div>
              <div className="rounded-xl glass-well p-2.5">
                <div className="text-[11px] text-[var(--muted-foreground)]">Est. Cost / Turns</div>
                <div className="font-mono tabular-nums text-[var(--foreground)] mt-0.5">
                  ${modelUsage.sessionCostUsd.toFixed(4)} ({modelUsage.turns}t)
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setUsageOpen(false);
                  openSettings('providers');
                }}
                className="h-7 px-3 rounded-lg glass-pill text-[11px] text-[var(--foreground)]"
              >
                Switch Model / CLI
              </button>
            </div>
          </div>,
          document.body
        )}
    </footer>
  );
}
