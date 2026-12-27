import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  FileCode2,
  GitBranch,
  GitMerge,
  History,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { GitFileChange } from '../../types/domain';

type ReviewTab = 'changes' | 'teams' | 'approvals' | 'history' | 'ci';
type RiskTier = 'high' | 'core' | 'low';

export function classifyChangeRisk(filePath: string): RiskTier {
  const lower = filePath.toLowerCase();
  if (
    /(\.test\.|\.spec\.|_test\.|^tests\/|\/tests\/|\/__tests__\/|\.md$|\.txt$|assets\/|screenshots\/)/.test(
      lower
    )
  ) {
    return 'low';
  }
  if (
    /(auth|security|token|password|secret|crypto|payment|billing|stripe|migration|schema|database|cargo\.toml|package\.json|\.env|permission|rbac)/.test(
      lower
    )
  ) {
    return 'high';
  }
  return 'core';
}

export function sortChangesRiskFirst(changes: GitFileChange[]): {
  tier: RiskTier;
  title: string;
  items: GitFileChange[];
}[] {
  const high: GitFileChange[] = [];
  const core: GitFileChange[] = [];
  const low: GitFileChange[] = [];
  for (const c of changes) {
    const tier = classifyChangeRisk(c.path);
    if (tier === 'high') high.push(c);
    else if (tier === 'low') low.push(c);
    else core.push(c);
  }
  const groups: { tier: RiskTier; title: string; items: GitFileChange[] }[] = [];
  if (high.length > 0) groups.push({ tier: 'high', title: 'High Risk (Auth / Schema / Config)', items: high });
  if (core.length > 0) groups.push({ tier: 'core', title: 'Core Logic', items: core });
  if (low.length > 0) groups.push({ tier: 'low', title: 'Tests & Docs', items: low });
  return groups;
}

export function ReviewPanel() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const selectedGitDiff = useWorkspaceStore((s) => s.selectedGitDiff);
  const chat = useWorkspaceStore((s) => s.chat);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const swarmRuns = useWorkspaceStore((s) => s.swarmRuns);
  const snapshots = useWorkspaceStore((s) => s.snapshots);
  const inboxAlerts = useWorkspaceStore((s) => s.inboxAlerts);
  const schemaIssues = useWorkspaceStore((s) => s.schemaIssues);

  const refreshGitStatus = useWorkspaceStore((s) => s.refreshGitStatus);
  const refreshSchemaIssues = useWorkspaceStore((s) => s.refreshSchemaIssues);
  const inspectGitDiff = useWorkspaceStore((s) => s.inspectGitDiff);
  const gitStageFile = useWorkspaceStore((s) => s.gitStageFile);
  const gitUnstageFile = useWorkspaceStore((s) => s.gitUnstageFile);
  const discardGitFile = useWorkspaceStore((s) => s.discardGitFile);
  const gitStageAll = useWorkspaceStore((s) => s.gitStageAll);
  const gitCommit = useWorkspaceStore((s) => s.gitCommit);
  const selectFile = useWorkspaceStore((s) => s.selectFile);
  const resolveDiffApproval = useWorkspaceStore((s) => s.resolveDiffApproval);
  const refreshWorktrees = useWorkspaceStore((s) => s.refreshWorktrees);
  const mergeSwarmWorktrees = useWorkspaceStore((s) => s.mergeSwarmWorktrees);
  const dismissInboxAlert = useWorkspaceStore((s) => s.dismissInboxAlert);
  const createManualSnapshot = useWorkspaceStore((s) => s.createManualSnapshot);
  const restoreSnapshot = useWorkspaceStore((s) => s.restoreSnapshot);
  const setCanvasSubView = useWorkspaceStore((s) => s.setCanvasSubView);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const setWorkspaceMode = useLayoutStore((s) => s.setWorkspaceMode);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const [tab, setTab] = useState<ReviewTab>('changes');
  const [commitMsg, setCommitMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [ciRunning, setCiRunning] = useState(false);
  const [ciReport, setCiReport] = useState<{
    ok: boolean;
    steps: { label: string; command: string; ok: boolean; exitCode: number | null; output: string }[];
  } | null>(null);

  useEffect(() => {
    if (!rootPath) return;
    void Promise.all([refreshGitStatus(), refreshWorktrees(), refreshSchemaIssues()]);
  }, [rootPath, refreshGitStatus, refreshWorktrees, refreshSchemaIssues]);

  const pendingApprovals = chat.filter(
    (m) => m.diff && m.diff.status === 'pending' && m.diff.requestId
  );
  const changes = gitStatus?.changes ?? [];
  const groupedChanges = useMemo(() => sortChangesRiskFirst(changes), [changes]);
  const orderedFlatChanges = useMemo(
    () => groupedChanges.flatMap((g) => g.items),
    [groupedChanges]
  );
  const activeSwarmsWithDiff = swarmRuns.filter((r) =>
    r.tasks.some((t) => t.worktreeId || t.touchedFiles.length > 0)
  );

  useEffect(() => {
    if (tab !== 'changes' || orderedFlatChanges.length === 0) return;
    const onKey = (ev: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const curIdx = selectedGitDiff
        ? orderedFlatChanges.findIndex((c) => c.path === selectedGitDiff.path)
        : -1;
      if (ev.key === 'j' || ev.key === 'ArrowDown') {
        ev.preventDefault();
        const next = orderedFlatChanges[Math.min(orderedFlatChanges.length - 1, curIdx + 1)];
        if (next) void inspectGitDiff(next.path);
      } else if (ev.key === 'k' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const prev = orderedFlatChanges[Math.max(0, curIdx <= 0 ? 0 : curIdx - 1)];
        if (prev) void inspectGitDiff(prev.path);
      } else if (ev.key === ' ' && curIdx >= 0) {
        ev.preventDefault();
        const cur = orderedFlatChanges[curIdx];
        if (cur) void (cur.staged ? gitUnstageFile(cur.path) : gitStageFile(cur.path));
      } else if (ev.key === 'r' && curIdx >= 0) {
        ev.preventDefault();
        const cur = orderedFlatChanges[curIdx];
        if (cur && window.confirm(`Revert uncommitted changes to ${cur.path}?`)) {
          void discardGitFile(cur.path);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab, orderedFlatChanges, selectedGitDiff, inspectGitDiff, gitStageFile, gitUnstageFile, discardGitFile]);

  const handleCommit = async () => {
    if (!commitMsg.trim()) return;
    setBusy(true);
    await gitStageAll();
    const ok = await gitCommit(commitMsg.trim());
    if (ok) {
      setCommitMsg('');
      void refreshSchemaIssues();
    }
    setBusy(false);
  };

  const handleRunCiGate = async () => {
    if (!rootPath || ciRunning) return;
    setCiRunning(true);
    try {
      const res = await tauriApi.runPrePushCiGate(rootPath);
      setCiReport(res);
      showToast(res.ok ? 'All checks passed' : 'One or more checks failed', res.ok ? 'success' : 'error');
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    } finally {
      setCiRunning(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-4 gap-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold text-[var(--foreground)]">Review</h2>
          <p className="text-xs text-[var(--muted-foreground)]">
            Risk-first diffs, breaking-change checks, branches, and rollback checkpoints (j/k navigate, Space stage, r revert).
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="p-1 rounded-xl glass-well flex items-center gap-1">
            {(
              [
                { id: 'changes', label: `Changes (${changes.length})` },
                { id: 'teams', label: `Branches (${worktrees.length + activeSwarmsWithDiff.length})` },
                { id: 'approvals', label: `Approvals (${pendingApprovals.length + inboxAlerts.length})` },
                { id: 'history', label: `History (${snapshots.length})` },
                { id: 'ci', label: 'Checks' },
              ] as { id: ReviewTab; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`h-7 px-3 rounded-lg text-xs transition-all ${
                  tab === item.id
                    ? 'glass-gem font-medium'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            title="Refresh"
            onClick={() => {
              void refreshGitStatus();
              void refreshWorktrees();
              void refreshSchemaIssues();
            }}
            className="h-8 w-8 rounded-xl glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {schemaIssues.length > 0 && (
        <div className="rounded-2xl bg-error/12 p-3 space-y-1.5 text-xs shrink-0">
          <div className="font-semibold text-[var(--error)] flex items-center gap-1.5">
            <ShieldAlert size={13} />
            <span>Breaking Change Guard ({schemaIssues.length} {schemaIssues.length === 1 ? 'warning' : 'warnings'})</span>
          </div>
          <div className="space-y-1 max-h-24 overflow-y-auto hairline-scroll">
            {schemaIssues.map((issue, idx) => (
              <div key={`${issue.file}-${idx}`} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--foreground)] truncate">{issue.detail}</span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-error/20 text-[var(--error)] shrink-0">
                  {issue.file}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'changes' && (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-3 overflow-hidden">
          <div className="rounded-2xl glass-card p-3 flex flex-col gap-2.5 overflow-hidden">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--foreground)]">
                Modified Files ({changes.length})
              </span>
              {gitStatus?.branch && (
                <span className="font-mono text-[11px] text-[var(--accent)] flex items-center gap-1">
                  <GitBranch size={11} />
                  {gitStatus.branch}
                </span>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll space-y-3">
              {changes.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">
                  Working tree is clean.
                </div>
              ) : (
                groupedChanges.map((group) => (
                  <div key={group.tier} className="space-y-1">
                    <div
                      className={`px-1 text-[10.5px] font-medium flex items-center gap-1.5 ${
                        group.tier === 'high'
                          ? 'text-[var(--warning)]'
                          : 'text-[var(--muted-foreground)]'
                      }`}
                    >
                      {group.tier === 'high' && <AlertTriangle size={10} />}
                      <span>{group.title}</span>
                      <span className="font-mono opacity-75">({group.items.length})</span>
                    </div>
                    {group.items.map((c) => {
                      const active = selectedGitDiff?.path === c.path;
                      return (
                        <div
                          key={c.path}
                          onClick={() => void inspectGitDiff(c.path)}
                          className={`px-2.5 py-2 rounded-xl cursor-pointer flex items-center justify-between gap-2 transition-all ${
                            active ? 'glass-pill' : 'glass-neu-slot'
                          }`}
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-accent/15 text-[var(--accent)] shrink-0">
                              {c.code || 'M'}
                            </span>
                            <span className="text-xs text-[var(--foreground)] truncate">{c.path}</span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              title="Open in Code"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                void selectFile(c.path, true);
                                openPanel('editor');
                              }}
                              className="h-6 w-6 rounded-lg hover:bg-white/[0.08] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                            >
                              <FileCode2 size={11} />
                            </button>
                            <button
                              type="button"
                              title={c.staged ? 'Unstage (Space)' : 'Stage (Space)'}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                void (c.staged ? gitUnstageFile(c.path) : gitStageFile(c.path));
                              }}
                              className={`h-6 w-6 rounded-lg flex items-center justify-center ${
                                c.staged
                                  ? 'text-[var(--success)] bg-success/15'
                                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]'
                              }`}
                            >
                              <Check size={11} />
                            </button>
                            <button
                              type="button"
                              title="Revert file (r)"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                void discardGitFile(c.path);
                              }}
                              className="h-6 w-6 rounded-lg hover:bg-error/15 flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)]"
                            >
                              <RotateCcw size={11} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))
              )}
            </div>

            {changes.length > 0 && (
              <div className="pt-1 flex items-center gap-1.5">
                <input
                  value={commitMsg}
                  onChange={(ev) => setCommitMsg(ev.target.value)}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter') void handleCommit();
                  }}
                  placeholder="Commit message..."
                  className="flex-1 h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busy || !commitMsg.trim()}
                  onClick={() => void handleCommit()}
                  className="h-8 px-3 rounded-xl glass-gem text-xs font-medium disabled:opacity-45"
                >
                  Commit
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl glass-card p-3.5 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between pb-2 text-xs">
              <span className="font-mono text-[var(--foreground)] truncate">
                {selectedGitDiff ? selectedGitDiff.path : 'Select a file to inspect its diff'}
              </span>
            </div>
            <div className="flex-1 min-h-0 overflow-auto hairline-scroll rounded-xl glass-well p-3 font-mono text-xs leading-relaxed">
              {!selectedGitDiff ? (
                <div className="h-full flex items-center justify-center text-[var(--muted-foreground)]">
                  Select a modified file on the left or press j / k to step through diffs.
                </div>
              ) : (
                selectedGitDiff.diff.split(/\r?\n/).map((line, i) => (
                  <div
                    key={i}
                    className={`px-1.5 whitespace-pre-wrap break-all ${
                      line.startsWith('+') && !line.startsWith('+++')
                        ? 'diff-add'
                        : line.startsWith('-') && !line.startsWith('---')
                          ? 'diff-del'
                          : line.startsWith('@@')
                            ? 'text-[var(--accent)]'
                            : 'text-foreground/80'
                    }`}
                  >
                    {line || ' '}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'teams' && (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll space-y-3">
          {activeSwarmsWithDiff.length === 0 && worktrees.length === 0 ? (
            <div className="rounded-2xl glass-card p-8 text-center space-y-2">
              <Users size={22} className="mx-auto text-[var(--accent)] opacity-80" />
              <div className="text-xs font-medium text-[var(--foreground)]">
                No parallel branches or team runs yet
              </div>
              <p className="text-xs text-[var(--muted-foreground)]">
                Launch a Team run inside Canvas or start an isolated worktree to review and merge branches here.
              </p>
              <button
                type="button"
                onClick={() => {
                  setCanvasSubView('team');
                  setWorkspaceMode('canvas');
                }}
                className="h-8 px-3.5 rounded-xl glass-gem text-xs font-medium mt-1"
              >
                Open Canvas Team
              </button>
            </div>
          ) : (
            <>
              {activeSwarmsWithDiff.map((run) => (
                <div key={run.id} className="rounded-2xl glass-card p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="text-xs font-semibold text-[var(--foreground)]">
                        {run.title}
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        {run.tasks.length} agents / Status: {run.status}
                        {run.mergeSummary ? ` / ${run.mergeSummary}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void mergeSwarmWorktrees(run.id)}
                      className="h-7 px-3 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5"
                    >
                      <GitMerge size={12} />
                      <span>Merge Team</span>
                    </button>
                  </div>
                </div>
              ))}

              {worktrees.map((wt) => (
                <div
                  key={wt.id}
                  className="rounded-2xl glass-card p-4 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--foreground)] flex items-center gap-1.5">
                      <GitBranch size={12} className="text-[var(--accent)]" />
                      <span>{wt.label}</span>
                      <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                        ({wt.branch})
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--muted-foreground)]">
                      {wt.changedFiles.length} file(s) changed
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        if (!rootPath) return;
                        try {
                          await tauriApi.mergeGitWorktree(rootPath, wt.id);
                          await Promise.all([refreshGitStatus(), refreshWorktrees()]);
                          showToast(`Merged "${wt.label}"`, 'success');
                        } catch (err) {
                          showToast(String(err), 'error');
                        }
                      }}
                      className="h-7 px-3 rounded-xl glass-gem text-xs font-medium"
                    >
                      Merge
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!rootPath) return;
                        await tauriApi.removeGitWorktree(rootPath, wt.id);
                        await refreshWorktrees();
                        showToast('Removed branch worktree');
                      }}
                      className="h-7 px-2.5 rounded-xl glass-pill text-xs text-[var(--error)] flex items-center gap-1"
                    >
                      <Trash2 size={11} />
                      <span>Discard</span>
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {tab === 'approvals' && (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll space-y-2.5">
          {pendingApprovals.length === 0 && inboxAlerts.length === 0 ? (
            <div className="rounded-2xl glass-card p-8 text-center text-xs text-[var(--muted-foreground)]">
              No pending approvals or alerts.
            </div>
          ) : (
            <>
              {pendingApprovals.map((m) => (
                <div key={m.id} className="rounded-2xl glass-card p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[var(--foreground)] flex items-center gap-1.5">
                      <AlertCircle size={13} className="text-[var(--warning)]" />
                      <span>Approval needed: {m.diff?.filePath}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          m.diff?.requestId &&
                          void resolveDiffApproval(m.diff.requestId, true, m.id)
                        }
                        className="h-7 px-3 rounded-lg glass-gem text-xs font-medium"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          m.diff?.requestId &&
                          void resolveDiffApproval(m.diff.requestId, false, m.id)
                        }
                        className="h-7 px-3 rounded-lg bg-error/15 text-[var(--error)] text-xs font-medium"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                  <pre className="p-2.5 rounded-xl glass-well font-mono text-[11px] max-h-40 overflow-auto hairline-scroll">
                    {m.diff?.unifiedDiff}
                  </pre>
                </div>
              ))}

              {inboxAlerts.map((a) => (
                <div
                  key={a.id}
                  className="rounded-2xl glass-card px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Bell size={13} className="text-[var(--accent)] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--foreground)] truncate">
                        {a.title}
                      </div>
                      <div className="text-[10px] text-[var(--muted-foreground)]">
                        {new Date(a.timestamp).toLocaleTimeString()}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissInboxAlert(a.id)}
                    className="h-6 w-6 rounded-lg hover:bg-white/[0.08] flex items-center justify-center text-[var(--muted-foreground)]"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--foreground)]">
              Workspace Checkpoints
            </span>
            <button
              type="button"
              onClick={() => void createManualSnapshot('Manual Checkpoint')}
              className="h-7 px-3 rounded-xl glass-pill text-xs text-[var(--foreground)] flex items-center gap-1.5"
            >
              <History size={12} />
              <span>Save Checkpoint</span>
            </button>
          </div>
          {snapshots.length === 0 ? (
            <div className="rounded-2xl glass-card p-8 text-center text-xs text-[var(--muted-foreground)]">
              No saved checkpoints yet. Checkpoints are captured automatically before workflow runs.
            </div>
          ) : (
            snapshots.map((snap) => (
              <div
                key={snap.id}
                className="rounded-2xl glass-card px-4 py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--foreground)] flex items-center gap-2">
                    <span>{snap.label}</span>
                    <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                      {snap.nodeCount} nodes
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-[var(--muted-foreground)]">
                    {new Date(snap.timestamp).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void restoreSnapshot(snap.id)}
                  className="h-7 px-3 rounded-xl glass-pill text-xs text-[var(--warning)] flex items-center gap-1"
                >
                  <RotateCcw size={11} />
                  <span>Restore</span>
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'ci' && (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll space-y-3">
          <div className="rounded-2xl glass-card p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[var(--foreground)]">
                Pre-Push Verification Gate
              </div>
              <div className="text-[11px] text-[var(--muted-foreground)]">
                Runs local typecheck, build, and test commands for this workspace before committing or pushing.
              </div>
            </div>
            <button
              type="button"
              disabled={ciRunning}
              onClick={() => void handleRunCiGate()}
              className="h-8 px-4 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5 disabled:opacity-45"
            >
              {ciRunning ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
              <span>{ciRunning ? 'Running...' : 'Run Checks'}</span>
            </button>
          </div>
          {ciReport && (
            <div className="space-y-2">
              {ciReport.steps.map((step, i) => (
                <div key={i} className="rounded-2xl glass-card p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
                      {step.ok ? (
                        <CheckCircle2 size={13} className="text-[var(--success)]" />
                      ) : (
                        <Clock size={13} className="text-[var(--error)]" />
                      )}
                      <span>{step.label}</span>
                    </span>
                    <span className="font-mono text-[10.5px] text-[var(--muted-foreground)]">
                      {step.command} (exit {step.exitCode ?? -1})
                    </span>
                  </div>
                  {step.output && (
                    <pre className="p-2.5 rounded-xl glass-well font-mono text-[11px] max-h-36 overflow-auto hairline-scroll whitespace-pre-wrap">
                      {step.output}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
