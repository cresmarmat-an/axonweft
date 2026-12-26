import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  Check,
  Clock,
  Copy,
  FileCheck2,
  History,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { DevToolsDrawer } from './DevToolsDrawer';

const TASK_PRESETS = [
  { label: 'Dev Server', command: 'npm run dev' },
  { label: 'Typecheck', command: 'npx tsc --noEmit' },
  { label: 'Tests', command: 'npm test' },
];

export function RunsPanel() {
  const runs = useWorkspaceStore((s) => s.runs);
  const runManifests = useWorkspaceStore((s) => s.runManifests);
  const refreshRunManifests = useWorkspaceStore((s) => s.refreshRunManifests);
  const rewindToNodeCheckpoint = useWorkspaceStore((s) => s.rewindToNodeCheckpoint);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const flowContinuation = useWorkspaceStore((s) => s.flowContinuation);
  const snapshots = useWorkspaceStore((s) => s.snapshots);
  const tasks = useWorkspaceStore((s) => s.tasks);
  const taskLogs = useWorkspaceStore((s) => s.taskLogs);
  const isRunning = useWorkspaceStore((s) => s.isRunning);
  const runFlow = useWorkspaceStore((s) => s.runFlow);
  const resumeFlowContinuation = useWorkspaceStore((s) => s.resumeFlowContinuation);
  const dismissFlowContinuation = useWorkspaceStore((s) => s.dismissFlowContinuation);
  const createManualSnapshot = useWorkspaceStore((s) => s.createManualSnapshot);
  const restoreSnapshot = useWorkspaceStore((s) => s.restoreSnapshot);
  const startBackgroundTask = useWorkspaceStore((s) => s.startBackgroundTask);
  const stopBackgroundTask = useWorkspaceStore((s) => s.stopBackgroundTask);
  const removeBackgroundTask = useWorkspaceStore((s) => s.removeBackgroundTask);

  const [tab, setTab] = useState<'tasks' | 'history' | 'manifests' | 'devtools'>('tasks');
  const [replayIdx, setReplayIdx] = useState<number>(0);
  const [labelDraft, setLabelDraft] = useState('');
  const [cmdDraft, setCmdDraft] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [copiedTaskCmd, setCopiedTaskCmd] = useState(false);
  const [expandedRunTraces, setExpandedRunTraces] = useState<Record<string, boolean>>({});
  const logRef = useRef<HTMLDivElement>(null);

  const activeTask =
    tasks.find((t) => t.id === selectedTaskId) ?? tasks[0] ?? null;
  const activeLogs = activeTask ? (taskLogs[activeTask.id] ?? activeTask.logTail) : [];
  const runningCount = tasks.filter((t) => t.status === 'running').length;

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [activeLogs.length, activeTask?.id]);

  const handleLaunchTask = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!cmdDraft.trim()) return;
    await startBackgroundTask(labelDraft, cmdDraft);
    setLabelDraft('');
    setCmdDraft('');
  };

  return (
    <div className="flex-1 min-h-0 flex flex-row gap-2 p-2 bg-transparent overflow-hidden">
      <div className="flex-1 min-w-0 flex flex-col rounded-xl glass-panel overflow-hidden">
        <div className="px-3 py-2 bg-white/[0.02] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1 rounded-lg glass-well p-0.5">
            <button
              type="button"
              onClick={() => setTab('tasks')}
              className={`h-6 px-2.5 rounded-md text-xs flex items-center gap-1.5 transition-all ${
                tab === 'tasks'
                  ? 'glass-pill text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Activity size={11} strokeWidth={1.75} />
              <span>Background Tasks ({tasks.length})</span>
              {runningCount > 0 && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)] shadow-[0_0_8px_var(--success)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`h-6 px-2.5 rounded-md text-xs flex items-center gap-1.5 transition-all ${
                tab === 'history'
                  ? 'glass-pill text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <History size={11} strokeWidth={1.75} />
              <span>Flow Runs ({runs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('manifests');
                void refreshRunManifests();
              }}
              className={`h-6 px-2.5 rounded-md text-xs flex items-center gap-1.5 transition-all ${
                tab === 'manifests'
                  ? 'glass-pill text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <FileCheck2 size={11} strokeWidth={1.75} />
              <span>Manifests ({runManifests.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('devtools')}
              className={`h-6 px-2.5 rounded-md text-xs flex items-center gap-1.5 transition-all ${
                tab === 'devtools'
                  ? 'glass-pill text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Wrench size={11} strokeWidth={1.75} />
              <span>DevTools</span>
            </button>
          </div>

          {tab === 'tasks' && (
            <div className="hidden lg:flex items-center gap-1.5">
              {TASK_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => void startBackgroundTask(p.label, p.command)}
                  className="h-6 px-2.5 rounded-lg glass-pill text-[11px] font-mono text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  + {p.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {tab === 'devtools' ? (
          <DevToolsDrawer />
        ) : tab === 'manifests' ? (
          <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-3 space-y-3 text-xs">
            {runManifests.length === 0 ? (
              <div className="p-3 text-[var(--muted-foreground)]">
                No cryptographic run manifests recorded yet. Execute a workflow in DAG mode to capture SHA-256 manifests and per-node checkpoints.
              </div>
            ) : (
              runManifests.map((manifest, mIdx) => (
                <div key={manifest.runId} className="rounded-xl glass-card p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[var(--foreground)]">{manifest.workflowName}</span>
                      <span className="px-1.5 py-0.5 rounded-md glass-well font-mono text-[10px]">
                        {manifest.status}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                        {(manifest.totalDurationMs / 1000).toFixed(1)}s · {manifest.totalEstimatedTokens} tok · ${manifest.totalEstimatedCostUsd.toFixed(4)}
                      </span>
                    </div>
                    <span
                      title={`SHA-256: ${manifest.manifestSha256}`}
                      className="font-mono text-[10px] text-[var(--accent)]"
                    >
                      sha256:{manifest.manifestSha256.slice(0, 12)}
                    </span>
                  </div>

                  {mIdx === 0 && manifest.nodes.length > 0 && (
                    <div className="rounded-lg glass-well p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-[var(--foreground)]">
                          Time-Travel Replay Scrubber (Step {Math.min(replayIdx + 1, manifest.nodes.length)}/{manifest.nodes.length})
                        </span>
                        <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                          {manifest.nodes[Math.min(replayIdx, manifest.nodes.length - 1)]?.title}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, manifest.nodes.length - 1)}
                        value={Math.min(replayIdx, Math.max(0, manifest.nodes.length - 1))}
                        onChange={(ev) => {
                          const next = Number(ev.target.value);
                          setReplayIdx(next);
                          const target = manifest.nodes[next];
                          if (target) selectNode(target.nodeId);
                        }}
                        className="w-full accent-[var(--accent)]"
                      />
                    </div>
                  )}

                  <div className="space-y-1">
                    {manifest.nodes.map((n, ni) => (
                      <div
                        key={`${n.nodeId}-${ni}`}
                        className="px-2.5 py-1.5 rounded-lg glass-neu-slot flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--foreground)] truncate">
                            {n.title}{' '}
                            <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                              ({n.provider}/{n.model})
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-[var(--muted-foreground)]">
                            {n.status} · {(n.durationMs / 1000).toFixed(1)}s · {n.touchedFiles.length} files
                            {n.guardrailViolations.length > 0 ? ` · ${n.guardrailViolations.length} guardrail alert(s)` : ''}
                          </div>
                        </div>
                        {n.checkpointId && (
                          <button
                            type="button"
                            onClick={() => void rewindToNodeCheckpoint(n.checkpointId!)}
                            className="h-6 px-2 rounded-lg glass-pill text-[11px] flex items-center gap-1 shrink-0"
                          >
                            <RotateCcw size={10} /> Rewind
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : tab === 'tasks' ? (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <form
              onSubmit={(ev) => void handleLaunchTask(ev)}
              className="p-2.5 flex items-center gap-2 shrink-0"
            >
              <input
                type="text"
                value={labelDraft}
                onChange={(ev) => setLabelDraft(ev.target.value)}
                placeholder="Label (optional)"
                className="w-28 h-7 px-2.5 rounded-lg glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
              />
              <input
                type="text"
                value={cmdDraft}
                onChange={(ev) => setCmdDraft(ev.target.value)}
                placeholder="Background command (e.g. npm run dev, cargo watch)..."
                className="flex-1 h-7 px-2.5 rounded-lg glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!cmdDraft.trim()}
                className="h-7 px-3 rounded-lg glass-gem text-xs font-medium flex items-center gap-1 disabled:opacity-35 shrink-0"
              >
                <Plus size={11} strokeWidth={2} />
                <span>Start</span>
              </button>
            </form>

            {tasks.length === 0 ? (
              <div className="p-4 text-xs text-[var(--muted-foreground)]">
                No background tasks running. Start a dev server, watcher, or build command above, or ask the agent to launch one.
              </div>
            ) : (
              <div className="flex-1 min-h-0 grid grid-cols-[224px_1fr] gap-2 p-2.5 pt-0 overflow-hidden">
                <div className="overflow-y-auto hairline-scroll space-y-1.5 pr-1">
                  {tasks.map((task) => {
                    const selected = activeTask?.id === task.id;
                    const isRun = task.status === 'running';
                    return (
                      <div
                        key={task.id}
                        onClick={() => setSelectedTaskId(task.id)}
                        className={`p-2.5 rounded-xl cursor-pointer space-y-1 transition-all ${
                          selected ? 'glass-neu-tile-active' : 'glass-neu-slot'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0 text-xs font-medium text-[var(--foreground)]">
                            {isRun ? (
                              <Loader2 size={11} strokeWidth={2} className="animate-spin text-[var(--success)] shrink-0" />
                            ) : (
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  task.status === 'exited'
                                    ? 'bg-[var(--success)]'
                                    : task.status === 'failed'
                                      ? 'bg-[var(--error)]'
                                      : 'bg-[var(--muted-foreground)]'
                                }`}
                              />
                            )}
                            <span className="truncate">{task.label}</span>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {isRun ? (
                              <button
                                type="button"
                                title="Stop Task"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  void stopBackgroundTask(task.id);
                                }}
                                className="h-5 w-5 rounded flex items-center justify-center text-[var(--error)] hover:bg-white/[0.08]"
                              >
                                <Square size={10} strokeWidth={2} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                title="Restart Task"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  void startBackgroundTask(task.label, task.command);
                                }}
                                className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]"
                              >
                                <Play size={10} strokeWidth={2} />
                              </button>
                            )}
                            <button
                              type="button"
                              title="Remove Task"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                void removeBackgroundTask(task.id);
                              }}
                              className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-white/[0.08]"
                            >
                              <Trash2 size={10} strokeWidth={1.75} />
                            </button>
                          </div>
                        </div>
                        <div
                          title={task.command}
                          className="font-mono text-[11px] text-[var(--muted-foreground)] truncate"
                        >
                          {task.command}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-col min-w-0 min-h-0 rounded-xl glass-well overflow-hidden">
                  {activeTask && (
                    <div className="px-3 py-2 bg-white/[0.025] flex items-start justify-between gap-2 text-[11px] font-mono text-[var(--muted-foreground)] shrink-0">
                      <span className="whitespace-pre-wrap break-all select-text text-foreground/90 leading-snug">
                        {activeTask.command}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          title="Copy full command"
                          onClick={() => {
                            void navigator.clipboard.writeText(activeTask.command);
                            setCopiedTaskCmd(true);
                            window.setTimeout(() => setCopiedTaskCmd(false), 1200);
                          }}
                          className="h-5 px-1.5 rounded-md glass-pill text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center gap-1"
                        >
                          {copiedTaskCmd ? (
                            <Check size={10} strokeWidth={2} className="text-[var(--success)]" />
                          ) : (
                            <Copy size={10} strokeWidth={1.75} />
                          )}
                        </button>
                        <span>
                          {activeTask.status}
                          {activeTask.exitCode !== null && activeTask.exitCode !== undefined
                            ? ` (${activeTask.exitCode})`
                            : ''}
                        </span>
                      </div>
                    </div>
                  )}
                  <div
                    ref={logRef}
                    className="flex-1 min-h-0 overflow-auto hairline-scroll p-3 font-mono text-[11px] leading-relaxed text-foreground/85 select-text space-y-0.5"
                  >
                    {activeLogs.length === 0 ? (
                      <div className="text-[var(--muted-foreground)]">Waiting for output...</div>
                    ) : (
                      activeLogs.map((line, i) => (
                        <div key={i} className="whitespace-pre-wrap break-all">
                          {line}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-3 space-y-2.5">
            {flowContinuation && !isRunning && flowContinuation.status !== 'running' && (
              <div className="p-3 rounded-xl bg-warning/12 shadow-[0_8px_22px_-8px_rgba(0,1,10,0.7)] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--warning)] min-w-0">
                    {flowContinuation.reasonKind === 'canceled' ? (
                      <Clock size={12} strokeWidth={1.75} className="shrink-0" />
                    ) : (
                      <AlertTriangle size={12} strokeWidth={1.75} className="shrink-0" />
                    )}
                    <span className="truncate">
                      Unfinished Workflow: {flowContinuation.workflowName} (
                      {flowContinuation.completedNodeIds.length}/{flowContinuation.totalNodes} stages)
                    </span>
                  </div>
                  <button
                    type="button"
                    title="Dismiss unfinished workflow state"
                    onClick={() => void dismissFlowContinuation()}
                    className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    <X size={11} strokeWidth={1.75} />
                  </button>
                </div>
                {flowContinuation.detail && (
                  <div className="text-[11px] text-[var(--muted-foreground)] leading-relaxed">
                    {flowContinuation.detail}
                  </div>
                )}
                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => void resumeFlowContinuation()}
                    className="h-6 px-3 rounded-lg glass-gem text-xs font-medium inline-flex items-center gap-1"
                  >
                    <Play size={10} strokeWidth={2} />
                    <span>Continue Workflow</span>
                  </button>
                </div>
              </div>
            )}
            {runs.length === 0 ? (
              <div className="p-3 text-xs text-[var(--muted-foreground)]">
                No runs recorded yet. Click Plan or Run from the Canvas header.
              </div>
            ) : (
              runs.map((run) => {
                const statusTone =
                  run.status === 'OK'
                    ? 'text-[var(--success)] bg-success/15'
                    : run.status === 'Failed'
                      ? 'text-[var(--error)] bg-error/15'
                      : 'text-[var(--warning)] bg-warning/15';
                return (
                  <div
                    key={run.id}
                    className="p-3 rounded-xl glass-card space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 text-xs">
                        <span className={`px-2 py-0.5 rounded-md font-mono ${statusTone}`}>
                          {run.status}
                        </span>
                        <span className="font-medium text-[var(--foreground)]">{run.kind}</span>
                        <span className="px-2 py-0.5 rounded-md glass-well font-mono text-[var(--muted-foreground)]">
                          {run.backendLabel}
                        </span>
                      </div>
                      <span className="font-mono text-xs text-[var(--muted-foreground)]">
                        {run.specHash.replace('sha256:', '')}
                      </span>
                    </div>

                    {run.errorMessage && (
                      <div className="text-xs text-[var(--error)]">{run.errorMessage}</div>
                    )}

                    {run.toolTraces.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap">
                        {(expandedRunTraces[run.id]
                          ? run.toolTraces
                          : run.toolTraces.slice(0, 6)
                        ).map((trace, i) => (
                          <span
                            key={i}
                            className="px-2 py-0.5 rounded-md glass-well font-mono text-[11px] text-[var(--muted-foreground)] break-all select-text"
                          >
                            {trace}
                          </span>
                        ))}
                        {run.toolTraces.length > 6 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRunTraces((prev) => ({
                                ...prev,
                                [run.id]: !prev[run.id],
                              }))
                            }
                            className="px-2 py-0.5 rounded-md glass-pill font-mono text-[10px] text-[var(--foreground)]"
                          >
                            {expandedRunTraces[run.id]
                              ? 'Show less'
                              : `+${run.toolTraces.length - 6} more`}
                          </button>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="font-mono text-xs text-[var(--muted-foreground)] tabular-nums">
                        {new Date(run.timestamp).toLocaleTimeString()}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {run.failedNodeId && (
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() => void runFlow(false, run.failedNodeId)}
                            className="h-6 px-2.5 rounded-lg glass-pill text-xs text-[var(--foreground)] flex items-center gap-1 disabled:opacity-40"
                          >
                            <Play size={10} strokeWidth={2} />
                            <span>Retry from Node</span>
                          </button>
                        )}
                        {run.checkpointId && (
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() => void restoreSnapshot(run.checkpointId!)}
                            className="h-6 px-2.5 rounded-lg glass-pill text-xs text-[var(--foreground)] flex items-center gap-1 disabled:opacity-40"
                          >
                            <RotateCcw size={10} strokeWidth={1.75} />
                            <span>Rollback</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      <div className="w-64 shrink-0 flex flex-col rounded-xl glass-panel overflow-hidden">
        <div className="px-3 py-2 bg-white/[0.02] flex items-center justify-between">
          <span className="text-xs font-medium text-[var(--muted-foreground)]">
            Checkpoints ({snapshots.length})
          </span>
          <button
            type="button"
            onClick={() => void createManualSnapshot('Manual Snapshot')}
            className="h-6 px-2.5 rounded-lg glass-pill text-xs text-[var(--foreground)] flex items-center gap-1"
          >
            <Camera size={11} strokeWidth={1.75} />
            <span>Save</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-2.5 space-y-1.5">
          {snapshots.length === 0 ? (
            <div className="p-2 text-xs text-[var(--muted-foreground)]">
              No checkpoints stored in .axonweft/snapshots/.
            </div>
          ) : (
            snapshots.map((snap) => (
              <div
                key={snap.id}
                className="p-2.5 rounded-xl glass-neu-slot flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--foreground)] truncate">
                    {snap.label}
                  </div>
                  <div className="font-mono text-[11px] text-[var(--muted-foreground)] truncate">
                    {snap.specHash.replace('sha256:', '')} · {snap.nodeCount} nodes
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void restoreSnapshot(snap.id)}
                  className="h-6 px-2.5 rounded-lg glass-pill text-xs text-[var(--foreground)] shrink-0"
                >
                  Restore
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
