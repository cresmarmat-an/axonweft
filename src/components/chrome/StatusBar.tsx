import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Cpu,
  Download,
  GitBranch,
  Loader2,
  Palette,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { getThemePreset } from '../../lib/appearance';
import { resolveActiveModelSelection } from '../../lib/providers';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { QuotaWindow } from '../../types/domain';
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

export function StatusBar() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const gitBranch = useWorkspaceStore((s) => s.gitBranch);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const providers = useWorkspaceStore((s) => s.providers);
  const config = useWorkspaceStore((s) => s.config);
  const isRunning = useWorkspaceStore((s) => s.isRunning);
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
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);
  const toggleExecutionMode = useWorkspaceStore((s) => s.toggleExecutionMode);
  const openPanel = useLayoutStore((s) => s.openPanel);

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
  const activeProvider =
    resolvedSelection.provider ?? providers.find((p) => p.id === activeProviderId);
  const ready = resolvedSelection.connected;
  const runningTasks = tasks.filter((t) => t.status === 'running').length;
  const gitChangedCount = gitStatus?.changes.length ?? 0;
  const totalSessionTok = modelUsage.sessionInputTokens + modelUsage.sessionOutputTokens;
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
  const activeThemeName = getThemePreset(appearance.theme).name;

  return (
    <footer
      style={{ boxShadow: 'inset 0 1px 0 0 var(--surface-highlight)' }}
      className="relative z-10 h-[26px] shrink-0 px-2.5 bg-[var(--sidebar)] border-t border-[var(--border)] flex items-center justify-between gap-2 text-xs text-[var(--muted-foreground)] overflow-x-auto whitespace-nowrap hairline-scroll"
    >
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          disabled={!rootPath}
          onClick={() => {
            if (gitChangedCount > 0) {
              openPanel('files');
              window.setTimeout(() => {
                window.dispatchEvent(new CustomEvent('axonweft-focus-git-changes'));
              }, 30);
            } else {
              openPanel('terminal');
            }
          }}
          title={gitChangedCount > 0 ? 'Review Git Changes' : 'Open Terminal (Ctrl+`)'}
          className="flex items-center gap-1.5 hover:text-[var(--foreground)] transition-colors disabled:opacity-40"
        >
          <GitBranch size={12} strokeWidth={1.75} />
          <span className="font-mono">{gitBranch ?? 'no-git'}</span>
          {gitChangedCount > 0 && (
            <span className="font-mono text-[var(--warning)] tabular-nums">
              · {gitChangedCount} changed
            </span>
          )}
        </button>

        <button
          type="button"
          disabled={!rootPath}
          onClick={() => (trusted ? openSettings('safety') : setTrustModalOpen(true))}
          title="Workspace Trust Status"
          className="flex items-center gap-1.5 hover:text-[var(--foreground)] transition-colors disabled:opacity-40"
        >
          {!rootPath ? (
            <Shield size={12} strokeWidth={1.75} />
          ) : trusted ? (
            <ShieldCheck size={12} strokeWidth={1.75} className="text-[var(--success)]" />
          ) : (
            <ShieldAlert size={12} strokeWidth={1.75} className="text-[var(--warning)]" />
          )}
          <span className={!trusted && rootPath ? 'text-[var(--warning)]' : ''}>
            {rootPath ? (trusted ? 'Trusted' : 'Restricted') : 'No Folder'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => openSettings('providers')}
          title="Manage Connected CLIs & Active Model"
          className="flex items-center gap-1.5 hover:text-[var(--foreground)] transition-colors max-w-[230px]"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              ready ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
            }`}
          />
          <ProviderIcon providerId={activeProviderId} size={11} />
          <span className="font-mono truncate">
            {activeProvider
              ? ready && activeModel
                ? `${activeProvider.shortName} · ${activeModel}`
                : `${activeProvider.shortName} · ${ready ? 'Ready' : 'Setup'}`
              : 'CLI · Check'}
          </span>
        </button>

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
        <button
          type="button"
          disabled={!rootPath}
          onClick={() => void toggleExecutionMode()}
          title="Toggle Execution Mode (DAG / Single-Shot)"
          className="font-mono hover:text-[var(--foreground)] transition-colors disabled:opacity-40"
        >
          Engine: {config?.executionMode === 'single-shot' ? 'Single-Shot' : 'DAG'}
        </button>

        <button
          ref={usageBtnRef}
          type="button"
          onClick={() => setUsageOpen((o) => !o)}
          title="Model Usage, 5-Hour Limit, Weekly Limit, Tokens & Cost"
          className={`flex items-center gap-1.5 font-mono tabular-nums transition-colors ${
            isRateLimited
              ? 'text-[var(--error)]'
              : highCtx
                ? 'text-[var(--warning)]'
                : 'hover:text-[var(--foreground)]'
          }`}
        >
          <Cpu size={11} strokeWidth={1.75} />
          <span>{modelUsage.contextPct}% ctx</span>
          {effectiveFiveHour && (
            <span
              className={
                quotaToneClass(effectiveFiveHour.usedPercent, effectiveFiveHour.status).text
              }
            >
              · 5h: {Math.round(effectiveFiveHour.usedPercent)}%
            </span>
          )}
          {primaryWeeklyForPill && (
            <span
              className={
                quotaToneClass(primaryWeeklyForPill.usedPercent, primaryWeeklyForPill.status).text
              }
            >
              · 7d: {Math.round(primaryWeeklyForPill.usedPercent)}%
            </span>
          )}
          {totalSessionTok > 0 && (
            <span className="text-[var(--muted-foreground)]">· {formatTokens(totalSessionTok)} tok</span>
          )}
          {modelUsage.sessionCostUsd > 0 && (
            <span className="text-[var(--muted-foreground)]">
              · ${modelUsage.sessionCostUsd.toFixed(4)}
            </span>
          )}
          {isRateLimited && <span className="text-[var(--error)] font-medium">· Limited</span>}
        </button>

        {appearance.zoomPct !== 100 && (
          <button
            type="button"
            onClick={() => void resetAppZoom()}
            title="Interface zoom level (click or press Ctrl+0 to reset to 100%)"
            className="px-1.5 py-0.5 rounded bg-[var(--card)] border border-[var(--border)] font-mono text-[11px] tabular-nums text-[var(--foreground)] hover:border-[var(--muted-foreground)] transition-colors"
          >
            {appearance.zoomPct}%
          </button>
        )}

        <button
          type="button"
          onClick={() => openSettings('appearance')}
          title="Appearance, Theme & Font Settings"
          className="hidden sm:flex items-center gap-1 hover:text-[var(--foreground)] transition-colors"
        >
          <Palette size={11} strokeWidth={1.75} />
          <span>{activeThemeName}</span>
        </button>

        {updateState.status === 'ready' ? (
          <button
            type="button"
            onClick={() => void applyStagedUpdate()}
            title={`Click to install verified Axonweft v${updateState.latestVersion ?? ''} and restart`}
            className="px-1.5 py-0.5 rounded bg-success/15 border border-success/40 text-[var(--success)] font-mono text-[11px] flex items-center gap-1 hover:bg-success/25 transition-colors"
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
            style={{ bottom: popPos.bottom, right: popPos.right, width: 312 }}
            className="fixed z-[85] rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow p-3 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-medium text-[var(--foreground)] truncate">
                  Model Usage &amp; Limits
                </span>
                {quotaMatchesProvider && quotaUsage?.planTier && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--background)] border border-[var(--card-border)] font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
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
                  className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar)] disabled:opacity-40"
                >
                  <RefreshCw
                    size={11}
                    strokeWidth={1.75}
                    className={loadingQuota ? 'animate-spin' : ''}
                  />
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-1 border-t border-[var(--card-border)]">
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
                      <div className="h-1.5 rounded-full bg-[var(--background)] overflow-hidden border border-[var(--card-border)]">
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
                      <div className="h-1.5 rounded-full bg-[var(--background)] overflow-hidden border border-[var(--card-border)]">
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
                      <div className="h-1.5 rounded-full bg-[var(--background)] overflow-hidden border border-[var(--card-border)]">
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
                <div className="rounded-lg bg-[var(--background)] border border-[var(--card-border)] px-2.5 py-2 text-[11px] text-[var(--muted-foreground)] leading-relaxed">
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

            <div className="space-y-1 pt-1 border-t border-[var(--card-border)]">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--muted-foreground)]">Context Window</span>
                <span className="font-mono tabular-nums text-[var(--foreground)]">
                  {modelUsage.contextSize > 0
                    ? `${formatTokens(modelUsage.contextUsed)} / ${formatTokens(modelUsage.contextSize)} (${modelUsage.contextPct}%)`
                    : `${modelUsage.contextPct}%`}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--background)] overflow-hidden border border-[var(--card-border)]">
                <div
                  style={{ width: `${Math.min(100, modelUsage.contextPct)}%` }}
                  className={`h-full transition-all ${
                    highCtx ? 'bg-[var(--warning)]' : 'bg-[var(--success)]'
                  }`}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <div className="rounded-lg bg-[var(--background)] border border-[var(--card-border)] p-2">
                <div className="text-[11px] text-[var(--muted-foreground)]">Session Tokens</div>
                <div className="font-mono tabular-nums text-[var(--foreground)] mt-0.5">
                  {formatTokens(modelUsage.sessionInputTokens)} in / {formatTokens(modelUsage.sessionOutputTokens)} out
                </div>
              </div>
              <div className="rounded-lg bg-[var(--background)] border border-[var(--card-border)] p-2">
                <div className="text-[11px] text-[var(--muted-foreground)]">Est. Cost / Turns</div>
                <div className="font-mono tabular-nums text-[var(--foreground)] mt-0.5">
                  ${modelUsage.sessionCostUsd.toFixed(4)} · {modelUsage.turns}t
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setUsageOpen(false);
                  openSettings('providers');
                }}
                className="h-6 px-2.5 rounded-md bg-[var(--background)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-[11px] text-[var(--foreground)]"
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
