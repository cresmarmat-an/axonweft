import { Check, GitCompare, X } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function FullDiffModal() {
  const payload = useWorkspaceStore((s) => s.fullDiffPayload);
  const setFullDiffPayload = useWorkspaceStore((s) => s.setFullDiffPayload);
  const resolveDiffApproval = useWorkspaceStore((s) => s.resolveDiffApproval);

  if (!payload) return null;

  const { diff, messageId } = payload;
  const lines = diff.unifiedDiff.split('\n');

  return (
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) setFullDiffPayload(null);
      }}
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[2px] flex items-center justify-center p-6"
    >
      <div className="w-full max-w-4xl max-h-[82vh] rounded-xl bg-[var(--card)] border border-[var(--card-border)] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--card-border)] bg-[var(--sidebar)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <GitCompare size={15} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
            <span className="font-mono text-xs font-medium text-[var(--foreground)] truncate">
              {diff.filePath}
            </span>
            <span className="px-2 py-0.5 rounded bg-[var(--card)] border border-[var(--card-border)] text-xs text-[var(--muted-foreground)] capitalize">
              {diff.status}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFullDiffPayload(null)}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>

        <div
          style={{ fontSize: 'var(--editor-font-size)' }}
          className="flex-1 min-h-0 overflow-auto hairline-scroll p-3 bg-[var(--background)] font-mono leading-relaxed"
        >
          {lines.map((line, idx) => {
            const isAdd = line.startsWith('+') && !line.startsWith('+++');
            const isDel = line.startsWith('-') && !line.startsWith('---');
            const rowBg = isAdd
              ? 'bg-[var(--success)]/12 text-[var(--success)]'
              : isDel
                ? 'bg-[var(--error)]/12 text-[var(--error)]'
                : 'text-[var(--foreground)]/80';
            return (
              <div key={idx} className={`flex gap-3 px-2 py-0.5 rounded-sm ${rowBg}`}>
                <span className="w-9 text-right text-[var(--muted-foreground)]/60 select-none shrink-0">
                  {idx + 1}
                </span>
                <span className="whitespace-pre">{line}</span>
              </div>
            );
          })}
        </div>

        <div className="px-4 py-3 border-t border-[var(--card-border)] bg-[var(--sidebar)] flex items-center justify-end gap-2">
          {diff.status === 'pending' && diff.requestId ? (
            <>
              <button
                type="button"
                onClick={() => void resolveDiffApproval(diff.requestId!, false, messageId)}
                className="h-8 px-3.5 rounded-lg border border-[var(--error)]/40 text-xs text-[var(--error)] hover:bg-[var(--error)]/15"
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
