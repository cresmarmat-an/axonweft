import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  Clock,
  FileCode2,
  GitBranch,
  GitMerge,
  RefreshCw,
  RotateCcw,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { tauriApi } from '../../lib/tauriApi';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

type ReviewTab = 'changes' | 'teams' | 'approvals' | 'tasks';

export function ReviewPanel() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const selectedGitDiff = useWorkspaceStore((s) => s.selectedGitDiff);
  const chat = useWorkspaceStore((s) => s.chat);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const swarmRuns = useWorkspaceStore((s) => s.swarmRuns);
  const missions = useWorkspaceStore((s) => s.missions);
  const inboxAlerts = useWorkspaceStore((s) => s.inboxAlerts);

  const refreshGitStatus = useWorkspaceStore((s) => s.refreshGitStatus);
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
  const refreshMissions = useWorkspaceStore((s) => s.refreshMissions);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const setWorkspaceMode = useLayoutStore((s) => s.setWorkspaceMode);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const [tab, setTab] = useState<ReviewTab>('changes');
  const [commitMsg, setCommitMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!rootPath) return;
    void Promise.all([refreshGitStatus(), refreshWorktrees(), refreshMissions()]);
  }, [rootPath, refreshGitStatus, refreshWorktrees, refreshMissions]);

  const pendingApprovals = chat.filter(
    (m) => m.diff && m.diff.status === 'pending' && m.diff.requestId
  );
  const changes = gitStatus?.changes ?? [];
  const activeSwarmsWithDiff = swarmRuns.filter((r) =>
    r.tasks.some((t) => t.worktreeId || t.touchedFiles.length > 0)
  );

  const handleCommit = async () => {
    if (!commitMsg.trim()) return;
    setBusy(true);
    await gitStageAll();
    const ok = await gitCommit(commitMsg.trim());
    if (ok) setCommitMsg('');
    setBusy(false);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-4 gap-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold text-[var(--foreground)]">Review Inbox</h2>
          <p className="text-xs text-[var(--muted-foreground)]">
            Check file changes, approve AI edits, and merge team work in one place.
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="p-1 rounded-xl glass-well flex items-center gap-1">
            {(
              [
                { id: 'changes', label: `Changes (${changes.length})` },
                { id: 'teams', label: `Branches (${worktrees.length + activeSwarmsWithDiff.length})` },
                {
                  id: 'approvals',
                  label: `Needs You (${pendingApprovals.length + inboxAlerts.length})`,
                },
                { id: 'tasks', label: `Auto Tasks (${missions.length})` },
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
              void refreshMissions();
            }}
            className="h-8 w-8 rounded-xl glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {tab === 'changes' && (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-3 overflow-hidden">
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

            <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll space-y-1">
              {changes.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">
                  No file changes yet. Everything is clean.
                </div>
              ) : (
                changes.map((c) => {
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
                          title={c.staged ? 'Unstage' : 'Stage'}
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
                          title="Undo file changes"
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
                })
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
                  placeholder="Save message (git commit)..."
                  className="flex-1 h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busy || !commitMsg.trim()}
                  onClick={() => void handleCommit()}
                  className="h-8 px-3 rounded-xl glass-gem text-xs font-medium disabled:opacity-45"
                >
                  Save
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl glass-card p-3.5 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between pb-2 text-xs">
              <span className="font-mono text-[var(--foreground)] truncate">
                {selectedGitDiff ? selectedGitDiff.path : 'Click any file to view what changed'}
              </span>
            </div>
            <div className="flex-1 min-h-0 overflow-auto hairline-scroll rounded-xl glass-well p-3 font-mono text-xs leading-relaxed">
              {!selectedGitDiff ? (
                <div className="h-full flex items-center justify-center text-[var(--muted-foreground)]">
                  Select a modified file on the left to inspect its diff.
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
                No parallel branches or team work yet
              </div>
              <p className="text-xs text-[var(--muted-foreground)]">
                Start an Agent Team or a Worktree chat to review and merge separate branches here.
              </p>
              <button
                type="button"
                onClick={() => setWorkspaceMode('swarm')}
                className="h-8 px-3.5 rounded-xl glass-gem text-xs font-medium mt-1"
              >
                Open Team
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
                        {run.tasks.length} agents · Status: {run.status}
                        {run.mergeSummary ? ` · ${run.mergeSummary}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void mergeSwarmWorktrees(run.id)}
                      className="h-7 px-3 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5"
                    >
                      <GitMerge size={12} />
                      <span>Merge Team Work</span>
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
                        showToast('Removed branch copy');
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
              Nothing is waiting for you right now.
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

      {tab === 'tasks' && (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll space-y-2.5">
          {missions.length === 0 ? (
            <div className="rounded-2xl glass-card p-8 text-center text-xs text-[var(--muted-foreground)]">
              No scheduled auto tasks yet. Create them in Terminal DevTools (Missions tab).
            </div>
          ) : (
            missions.map((m) => (
              <div
                key={m.id}
                className="rounded-2xl glass-card p-4 flex items-center justify-between gap-3 flex-wrap"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-semibold text-[var(--foreground)] flex items-center gap-1.5">
                    <Clock size={12} className="text-[var(--accent)]" />
                    <span>{m.title}</span>
                    <span className="px-1.5 py-0.5 rounded-md glass-well font-mono text-[10px] text-[var(--muted-foreground)]">
                      {m.schedule || 'manual'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                    {m.summary || m.prompt}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-lg glass-well font-mono text-[11px] text-[var(--accent)]">
                  {m.status}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
