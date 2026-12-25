import { useMemo, useState } from 'react';
import { Check, GitCompare, Sparkles, X } from 'lucide-react';
import { buildSideBySideDiffRows, parseUnifiedDiffStats } from '../../lib/codeSyntax';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function FullDiffModal() {
  const payload = useWorkspaceStore((s) => s.fullDiffPayload);
  const setFullDiffPayload = useWorkspaceStore((s) => s.setFullDiffPayload);
  const resolveDiffApproval = useWorkspaceStore((s) => s.resolveDiffApproval);
  const requestComposerDraft = useWorkspaceStore((s) => s.requestComposerDraft);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const [viewMode, setViewMode] = useState<'unified' | 'split'>('unified');

  const stats = useMemo(
    () => (payload ? parseUnifiedDiffStats(payload.diff.unifiedDiff) : { additions: 0, deletions: 0 }),
    [payload]
  );

  const splitRows = useMemo(
    () => (payload && viewMode === 'split' ? buildSideBySideDiffRows(payload.diff.unifiedDiff) : []),
    [payload, viewMode]
  );

  if (!payload) return null;

  const { diff, messageId } = payload;
  const lines = diff.unifiedDiff.split('\n');

  const reviewWithAi = () => {
    const snippet = diff.unifiedDiff.slice(0, 6000);
    requestComposerDraft(
      `Review this diff in \`${diff.filePath}\` for bugs, edge cases, or unintended regressions:\n\`\`\`diff\n${snippet}\n\`\`\`\n`
    );
    setFullDiffPayload(null);
    openPanel('chat');
  };

  return (
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) setFullDiffPayload(null);
      }}
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[2px] flex items-center justify-center p-6"
    >
      <div className="w-full max-w-5xl max-h-[84vh] rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[var(--card-border)] bg-[var(--sidebar)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <GitCompare size={15} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
            <span className="font-mono text-xs font-medium text-[var(--foreground)] truncate">
              {diff.filePath}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[var(--card)] border border-[var(--card-border)] font-mono text-[11px] text-[var(--muted-foreground)] capitalize">
              {diff.status}
            </span>
            <span className="font-mono text-[11px] text-[var(--success)]">+{stats.additions}</span>
            <span className="font-mono text-[11px] text-[var(--error)]">-{stats.deletions}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center rounded-md border border-[var(--card-border)] bg-[var(--background)] p-0.5">
              {(['unified', 'split'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setViewMode(m)}
                  className={`h-6 px-2 rounded text-[11px] capitalize transition-colors ${
                    viewMode === m
                      ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={reviewWithAi}
              className="h-7 px-2.5 rounded-md bg-accent/12 border border-accent/35 text-[11px] font-medium text-[var(--accent)] hover:bg-accent/20 inline-flex items-center gap-1"
            >
              <Sparkles size={11} strokeWidth={1.75} />
              <span>AI Review</span>
            </button>
            <button
              type="button"
              onClick={() => setFullDiffPayload(null)}
              className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
            >
              <X size={14} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {viewMode === 'split' ? (
          <div
            style={{ fontSize: 'var(--editor-font-size)' }}
            className="flex-1 min-h-0 overflow-auto hairline-scroll bg-[var(--background)] font-mono leading-relaxed select-text"
          >
            <div className="min-w-[700px] divide-y divide-border/35">
              {splitRows.map((row, idx) =>
                row.leftKind === 'hunk' ? (
                  <div key={idx} className="px-3 py-1 bg-card/55 text-[11px] text-[var(--accent)]">
                    {row.leftText}
                  </div>
                ) : (
                  <div key={idx} className="grid grid-cols-2 divide-x divide-[var(--border)]">
                    <div
                      className={`flex gap-2 px-2 py-0.5 ${
                        row.leftKind === 'del'
                          ? 'bg-error/12 text-[var(--error)]'
                          : row.leftKind === 'empty'
                            ? 'bg-sidebar/30'
                            : 'text-foreground/85'
                      }`}
                    >
                      <span className="w-9 text-right text-muted-foreground/55 select-none shrink-0 tabular-nums">
                        {row.leftNum ?? ''}
                      </span>
                      <span className="whitespace-pre-wrap break-all">{row.leftText}</span>
                    </div>
                    <div
                      className={`flex gap-2 px-2 py-0.5 ${
                        row.rightKind === 'add'
                          ? 'bg-success/12 text-[var(--success)]'
                          : row.rightKind === 'empty'
                            ? 'bg-sidebar/30'
                            : 'text-foreground/85'
                      }`}
                    >
                      <span className="w-9 text-right text-muted-foreground/55 select-none shrink-0 tabular-nums">
                        {row.rightNum ?? ''}
                      </span>
                      <span className="whitespace-pre-wrap break-all">{row.rightText}</span>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        ) : (
          <div
            style={{ fontSize: 'var(--editor-font-size)' }}
            className="flex-1 min-h-0 overflow-auto hairline-scroll p-3 bg-[var(--background)] font-mono leading-relaxed select-text"
          >
            {lines.map((line, idx) => {
              const isAdd = line.startsWith('+') && !line.startsWith('+++');
              const isDel = line.startsWith('-') && !line.startsWith('---');
              const isHunk = line.startsWith('@@');
              const rowBg = isAdd
                ? 'bg-success/12 text-[var(--success)]'
                : isDel
                  ? 'bg-error/12 text-[var(--error)]'
                  : isHunk
                    ? 'bg-card/55 text-[var(--accent)]'
                    : 'text-foreground/80';
              return (
                <div key={idx} className={`flex gap-3 px-2 py-0.5 rounded-sm ${rowBg}`}>
                  <span className="w-9 text-right text-muted-foreground/60 select-none shrink-0 tabular-nums">
                    {idx + 1}
                  </span>
                  <span className="whitespace-pre">{line}</span>
                </div>
              );
            })}
          </div>
        )}

        <div className="px-4 py-3 border-t border-[var(--card-border)] bg-[var(--sidebar)] flex items-center justify-end gap-2">
          {diff.status === 'pending' && diff.requestId ? (
            <>
              <button
                type="button"
                onClick={() => void resolveDiffApproval(diff.requestId!, false, messageId)}
                className="h-8 px-3.5 rounded-lg border border-error/40 text-xs text-[var(--error)] hover:bg-error/15"
              >
                Deny Edit
              </button>
              <button
                type="button"
                onClick={() => void resolveDiffApproval(diff.requestId!, true, messageId)}
                className="h-8 px-4 rounded-lg bg-[var(--success)] text-white text-xs font-medium flex items-center gap-1.5 hover:opacity-90"
              >
                <Check size={14} strokeWidth={2} />
                <span>Approve &amp; Apply</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setFullDiffPayload(null)}
              className="h-8 px-3.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] text-xs text-[var(--foreground)]"
            >
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
