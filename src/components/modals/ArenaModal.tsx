import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  GitMerge,
  Loader2,
  Scale,
  ShieldAlert,
  Cpu as ArenaIcon,
  Swords,
  Trash2,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import { getConnectedProviders } from '../../lib/providers';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type {
  AdversarialResult,
  CompareArenaResult,
  CompareModelTarget,
  JuryResult,
} from '../../types/domain';
import { MarkdownView } from '../ui/MarkdownView';
import { ProviderIcon } from '../ui/ProviderIcon';

export function ArenaModal() {
  const open = useWorkspaceStore((s) => s.arenaOpen);
  const initialMode = useWorkspaceStore((s) => s.arenaInitialMode);
  const setArenaOpen = useWorkspaceStore((s) => s.setArenaOpen);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const providers = useWorkspaceStore((s) => s.providers);
  const config = useWorkspaceStore((s) => s.config);
  const refreshFiles = useWorkspaceStore((s) => s.refreshFiles);
  const refreshGitStatus = useWorkspaceStore((s) => s.refreshGitStatus);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [mode, setMode] = useState<'compare' | 'jury' | 'adversarial'>(initialMode);
  const [prompt, setPrompt] = useState('');
  const [verifyCmd, setVerifyCmd] = useState(config?.verifyCommand ?? '');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [builderKey, setBuilderKey] = useState('');
  const [breakerKey, setBreakerKey] = useState('');
  const [maxRounds, setMaxRounds] = useState(2);

  const [running, setRunning] = useState(false);
  const [compareResult, setCompareResult] = useState<CompareArenaResult | null>(null);
  const [juryResult, setJuryResult] = useState<JuryResult | null>(null);
  const [advResult, setAdvResult] = useState<AdversarialResult | null>(null);
  const [applyingWtId, setApplyingWtId] = useState<string | null>(null);

  const connected = useMemo(() => getConnectedProviders(providers), [providers]);
  const allTargets = useMemo<CompareModelTarget[]>(() => {
    const out: CompareModelTarget[] = [];
    for (const p of connected) {
      for (const m of p.models.slice(0, 6)) {
        out.push({ provider: p.id, model: m, label: `${p.shortName} / ${m}` });
      }
    }
    return out;
  }, [connected]);

  if (!open) return null;

  const effectiveSelected =
    selectedKeys.length > 0
      ? selectedKeys
      : allTargets.slice(0, 2).map((t) => `${t.provider}::${t.model}`);

  const effectiveBuilder =
    builderKey || (allTargets[0] ? `${allTargets[0].provider}::${allTargets[0].model}` : '');
  const effectiveBreaker =
    breakerKey ||
    (allTargets[1]
      ? `${allTargets[1].provider}::${allTargets[1].model}`
      : effectiveBuilder);

  const parseKey = (k: string): CompareModelTarget => {
    const [provider, ...rest] = k.split('::');
    const model = rest.join('::');
    return { provider, model, label: `${provider} / ${model}` };
  };

  const toggleTarget = (key: string) => {
    setSelectedKeys((prev) => {
      const cur = prev.length > 0 ? prev : effectiveSelected;
      if (cur.includes(key)) {
        return cur.length > 1 ? cur.filter((x) => x !== key) : cur;
      }
      return cur.length >= 4 ? [...cur.slice(1), key] : [...cur, key];
    });
  };

  const handleRun = async () => {
    if (!rootPath || !prompt.trim()) {
      showToast('Enter a task or question first', 'error');
      return;
    }
    if (allTargets.length === 0) {
      showToast('Connect at least one CLI or provider in Settings -> Providers', 'error');
      return;
    }
    setRunning(true);
    try {
      if (mode === 'compare') {
        const res = await tauriApi.startCompareArena({
          folderPath: rootPath,
          prompt: prompt.trim(),
          targets: effectiveSelected.map(parseKey),
          verifyCommand: verifyCmd.trim() || null,
        });
        setCompareResult(res);
      } else if (mode === 'jury') {
        const res = await tauriApi.startConsensusJury({
          folderPath: rootPath,
          prompt: prompt.trim(),
          targets: effectiveSelected.map(parseKey),
        });
        setJuryResult(res);
      } else {
        const res = await tauriApi.startAdversarialLoop({
          folderPath: rootPath,
          task: prompt.trim(),
          builder: parseKey(effectiveBuilder),
          breaker: parseKey(effectiveBreaker),
          verifyCommand: verifyCmd.trim() || null,
          maxRounds,
        });
        setAdvResult(res);
        await Promise.all([refreshFiles(), refreshGitStatus()]);
      }
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleApplyWinner = async (wtId: string) => {
    if (!rootPath) return;
    setApplyingWtId(wtId);
    try {
      const changed = await tauriApi.mergeGitWorktree(rootPath, wtId);
      if (compareResult) {
        for (const r of compareResult.results) {
          if (r.worktreeId) {
            await tauriApi.removeGitWorktree(rootPath, r.worktreeId).catch(() => {});
          }
        }
      }
      await Promise.all([refreshFiles(), refreshGitStatus()]);
      showToast(`Applied winner (${changed} files merged into workspace)`, 'success');
      setArenaOpen(false);
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    } finally {
      setApplyingWtId(null);
    }
  };

  const handleCleanupWorktrees = async () => {
    if (!rootPath || !compareResult) return;
    for (const r of compareResult.results) {
      if (r.worktreeId) {
        await tauriApi.removeGitWorktree(rootPath, r.worktreeId).catch(() => {});
      }
    }
    setCompareResult(null);
    showToast('Cleaned up Arena worktrees', 'info');
  };

  return (
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget && !running) setArenaOpen(false);
      }}
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[10px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-5xl h-[82vh] rounded-2xl glass-modal flex flex-col overflow-hidden">
        <div className="h-12 px-5 bg-white/[0.02] shadow-[0_3px_10px_-6px_rgba(0,2,12,0.45)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl glass-well p-0.5">
              {(
                [
                  { id: 'compare', label: 'Compare Arena', Icon: Trophy },
                  { id: 'jury', label: 'Consensus Jury', Icon: Scale },
                  { id: 'adversarial', label: 'Builder vs Breaker', Icon: Swords },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMode(id)}
                  className={`h-7 px-3 rounded-lg text-xs flex items-center gap-1.5 transition-all ${
                    mode === id
                      ? 'glass-gem font-medium'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <Icon size={12} strokeWidth={1.75} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={running}
            onClick={() => setArenaOpen(false)}
            className="h-8 w-8 rounded-lg glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-40"
          >
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-5 space-y-4">
          <div className="rounded-2xl glass-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs font-medium text-[var(--foreground)]">
                {mode === 'compare'
                  ? 'Run the same task in isolated Git worktrees across multiple models & merge the winner'
                  : mode === 'jury'
                    ? 'Query 2-4 independent models read-only and synthesize agreements, disagreements & risks'
                    : 'Pair a Builder model against an adversarial Breaker reviewer in an iterative attack/fix loop'}
              </div>
              {mode === 'compare' && (
                <button
                  type="button"
                  onClick={() =>
                    setPrompt(
                      'Inspect this repository, find one concrete bug or edge case, implement a minimal fix with a unit test, and keep all existing tests passing.'
                    )
                  }
                  className="h-6 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--accent)] flex items-center gap-1"
                >
                  <ArenaIcon size={11} strokeWidth={1.75} />
                  <span>Benchmark on My Repo</span>
                </button>
              )}
            </div>

            {mode === 'adversarial' ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--muted-foreground)]">Builder Model</label>
                  <select
                    value={effectiveBuilder}
                    onChange={(ev) => setBuilderKey(ev.target.value)}
                    className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  >
                    {allTargets.map((t) => {
                      const k = `${t.provider}::${t.model}`;
                      return (
                        <option key={k} value={k}>
                          {t.label}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--muted-foreground)]">Breaker Reviewer</label>
                  <select
                    value={effectiveBreaker}
                    onChange={(ev) => setBreakerKey(ev.target.value)}
                    className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  >
                    {allTargets.map((t) => {
                      const k = `${t.provider}::${t.model}`;
                      return (
                        <option key={k} value={k}>
                          {t.label}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--muted-foreground)]">Max Rounds</label>
                  <select
                    value={maxRounds}
                    onChange={(ev) => setMaxRounds(Number(ev.target.value))}
                    className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  >
                    {[1, 2, 3, 4].map((r) => (
                      <option key={r} value={r}>
                        {r} {r === 1 ? 'Round' : 'Rounds'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  Select 2-4 Models ({effectiveSelected.length} selected)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {allTargets.map((t) => {
                    const k = `${t.provider}::${t.model}`;
                    const active = effectiveSelected.includes(k);
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => toggleTarget(k)}
                        className={`h-7 px-2.5 rounded-xl text-xs flex items-center gap-1.5 transition-all ${
                          active
                            ? 'glass-neu-tile-active text-[var(--foreground)] font-medium'
                            : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <ProviderIcon providerId={t.provider} size={12} />
                        <span className="font-mono text-[11px]">{t.model}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <textarea
              rows={3}
              value={prompt}
              onChange={(ev) => setPrompt(ev.target.value)}
              placeholder={
                mode === 'jury'
                  ? 'Ask an architectural, security, or debugging question for multi-model consensus...'
                  : 'Describe the feature, refactor, or bug fix to implement and verify...'
              }
              className="w-full p-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none resize-y"
            />

            <div className="flex items-center justify-between gap-2 flex-wrap">
              {mode !== 'jury' ? (
                <input
                  type="text"
                  value={verifyCmd}
                  onChange={(ev) => setVerifyCmd(ev.target.value)}
                  placeholder="Optional verify command (e.g. npm test, cargo test)..."
                  className="flex-1 min-w-[220px] h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                />
              ) : (
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  Read-only Plan mode: zero files will be modified.
                </div>
              )}

              <button
                type="button"
                disabled={running || !prompt.trim()}
                onClick={() => void handleRun()}
                className="h-8 px-4 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
              >
                {running ? (
                  <>
                    <Loader2 size={13} strokeWidth={2} className="animate-spin" />
                    <span>Running...</span>
                  </>
                ) : (
                  <>
                    <ArenaIcon size={13} strokeWidth={1.75} />
                    <span>
                      {mode === 'compare'
                        ? 'Launch Arena'
                        : mode === 'jury'
                          ? 'Convene Jury'
                          : 'Start Adversarial Loop'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>

          {mode === 'compare' && compareResult && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-medium text-[var(--foreground)]">
                  Arena Results ({compareResult.results.length} models)
                </div>
                <button
                  type="button"
                  onClick={() => void handleCleanupWorktrees()}
                  className="h-7 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--muted-foreground)] hover:text-[var(--error)] flex items-center gap-1"
                >
                  <Trash2 size={11} strokeWidth={1.75} />
                  <span>Discard All Worktrees</span>
                </button>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {compareResult.results.map((r, idx) => (
                  <div key={`${r.provider}-${r.model}-${idx}`} className="rounded-2xl glass-card p-4 space-y-3 flex flex-col">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <ProviderIcon providerId={r.provider} size={14} />
                        <span className="text-xs font-semibold text-[var(--foreground)] truncate">
                          {r.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] font-mono shrink-0">
                        <span>{(r.durationMs / 1000).toFixed(1)}s</span>
                        <span className="text-[var(--muted-foreground)]">
                          ${r.estimatedCostUsd.toFixed(4)}
                        </span>
                        {r.verifyPassed === true && (
                          <span className="px-1.5 py-0.5 rounded-md bg-success/15 text-[var(--success)] flex items-center gap-1">
                            <CheckCircle2 size={10} /> PASS
                          </span>
                        )}
                        {r.verifyPassed === false && (
                          <span className="px-1.5 py-0.5 rounded-md bg-error/15 text-[var(--error)] flex items-center gap-1">
                            <XCircle size={10} /> FAIL
                          </span>
                        )}
                      </div>
                    </div>

                    {r.touchedFiles.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {r.touchedFiles.slice(0, 6).map((f) => (
                          <span
                            key={f}
                            className="px-2 py-0.5 rounded-md glass-well font-mono text-[10px] text-[var(--muted-foreground)]"
                          >
                            {f}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="max-h-44 overflow-auto hairline-scroll rounded-xl glass-well p-2.5 text-xs">
                      <MarkdownView content={r.output || '(no response)'} />
                    </div>

                    {r.diff && (
                      <pre className="max-h-40 overflow-auto hairline-scroll rounded-xl glass-well p-2.5 font-mono text-[10px] text-foreground/85 whitespace-pre-wrap">
                        {r.diff.slice(0, 3500)}
                      </pre>
                    )}

                    {r.worktreeId && (
                      <div className="pt-1 mt-auto flex justify-end">
                        <button
                          type="button"
                          disabled={applyingWtId !== null}
                          onClick={() => void handleApplyWinner(r.worktreeId!)}
                          className="h-7 px-3 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5"
                        >
                          {applyingWtId === r.worktreeId ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <GitMerge size={12} />
                          )}
                          <span>Apply Winner</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {mode === 'jury' && juryResult && (
            <div className="space-y-3">
              <div className="rounded-2xl glass-card p-4 space-y-2">
                <div className="text-xs font-semibold text-[var(--accent)] flex items-center gap-1.5">
                  <Scale size={13} />
                  <span>Consensus Synthesis</span>
                </div>
                <div className="text-xs">
                  <MarkdownView content={juryResult.synthesis} />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {juryResult.answers.map((ans, idx) => (
                  <div key={idx} className="rounded-2xl glass-card p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-medium">
                        <ProviderIcon providerId={ans.provider} size={12} />
                        <span>{ans.provider} / {ans.model}</span>
                      </span>
                      <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                        {(ans.durationMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                    <div className="max-h-52 overflow-auto hairline-scroll rounded-xl glass-well p-2.5 text-xs">
                      <MarkdownView content={ans.response} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {mode === 'adversarial' && advResult && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--foreground)]">
                  Builder: {advResult.builderLabel} vs Breaker: {advResult.breakerLabel}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-lg font-mono text-[11px] ${
                    advResult.status === 'clean'
                      ? 'bg-success/15 text-[var(--success)]'
                      : 'bg-warning/15 text-[var(--warning)]'
                  }`}
                >
                  {advResult.status.toUpperCase()}
                </span>
              </div>
              {advResult.rounds.map((rd) => (
                <div key={rd.round} className="rounded-2xl glass-card p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>Round {rd.round}</span>
                    <div className="flex items-center gap-1.5">
                      {rd.verifyPassed !== null && rd.verifyPassed !== undefined && (
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-mono ${
                            rd.verifyPassed
                              ? 'bg-success/15 text-[var(--success)]'
                              : 'bg-error/15 text-[var(--error)]'
                          }`}
                        >
                          Verify: {rd.verifyPassed ? 'PASS' : 'FAIL'}
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-mono flex items-center gap-1 ${
                          rd.issuesFound
                            ? 'bg-warning/15 text-[var(--warning)]'
                            : 'bg-success/15 text-[var(--success)]'
                        }`}
                      >
                        {rd.issuesFound ? <ShieldAlert size={10} /> : <CheckCircle2 size={10} />}
                        {rd.issuesFound ? 'Issues Found' : 'Breaker Clean'}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="rounded-xl glass-well p-3 space-y-1">
                      <div className="text-[11px] font-medium text-[var(--accent)]">Builder</div>
                      <div className="max-h-44 overflow-auto hairline-scroll text-xs">
                        <MarkdownView content={rd.builderSummary} />
                      </div>
                    </div>
                    <div className="rounded-xl glass-well p-3 space-y-1">
                      <div className="text-[11px] font-medium text-[var(--warning)]">Breaker Critique</div>
                      <div className="max-h-44 overflow-auto hairline-scroll text-xs">
                        <MarkdownView content={rd.breakerFindings} />
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
