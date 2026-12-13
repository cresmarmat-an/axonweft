import { useState } from 'react';
import { AlertCircle, CheckCircle2, Code2, Copy, Eye } from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { MarkdownView } from '../ui/MarkdownView';

export function SpecPanel() {
  const spec = useWorkspaceStore((s) => s.spec);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const openPanel = useLayoutStore((s) => s.openPanel);
  const [viewMode, setViewMode] = useState<'rendered' | 'raw'>('rendered');

  if (!spec) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center text-xs text-[var(--muted-foreground)] bg-[var(--sidebar)]">
        No specification compiled yet.
      </div>
    );
  }

  const copySpec = () => {
    void navigator.clipboard.writeText(spec.markdown);
    showToast('Copied compiled spec.md');
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--sidebar)] overflow-hidden">
      <div className="h-8 px-3 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0 bg-[var(--background)]/40">
        <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-[var(--muted-foreground)] min-w-0">
          <span className="text-[var(--foreground)] truncate">
            {spec.hash.replace('sha256:', '')}
          </span>
          <span className="shrink-0">~{spec.estimatedTokens} tok</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="h-6 p-0.5 rounded-md bg-[var(--background)] border border-[var(--card-border)] flex items-center">
            <button
              type="button"
              onClick={() => setViewMode('rendered')}
              className={`h-5 px-1.5 rounded text-[11px] flex items-center gap-1 transition-colors ${
                viewMode === 'rendered'
                  ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Eye size={10} strokeWidth={1.75} />
              <span>Preview</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('raw')}
              className={`h-5 px-1.5 rounded text-[11px] flex items-center gap-1 transition-colors ${
                viewMode === 'raw'
                  ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Code2 size={10} strokeWidth={1.75} />
              <span>Raw .md</span>
            </button>
          </div>
          <button
            type="button"
            onClick={copySpec}
            className="h-6 px-2 rounded-md bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] flex items-center gap-1 transition-colors"
          >
            <Copy size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
            <span>Copy</span>
          </button>
        </div>
      </div>

      {spec.lintIssues.length > 0 && (
        <div className="px-3 py-2 border-b border-[var(--card-border)] flex flex-wrap gap-1.5 shrink-0">
          {spec.lintIssues.map((issue, idx) => (
            <button
              key={`${issue.code}-${idx}`}
              type="button"
              onClick={() => {
                if (issue.nodeId) {
                  selectNode(issue.nodeId);
                  openPanel('inspector');
                }
              }}
              className="px-2 py-0.5 rounded-md bg-[var(--background)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs flex items-center gap-1.5 transition-colors"
            >
              {issue.severity === 'error' ? (
                <AlertCircle size={11} strokeWidth={1.75} className="text-[var(--error)] shrink-0" />
              ) : (
                <CheckCircle2 size={11} strokeWidth={1.75} className="text-[var(--warning)] shrink-0" />
              )}
              <span className="font-mono text-[var(--muted-foreground)]">{issue.code}</span>
            </button>
          ))}
        </div>
      )}

      {viewMode === 'rendered' ? (
        <div className="flex-1 min-h-0 overflow-auto hairline-scroll p-4 sm:p-6 select-text bg-[var(--background)]">
          <div className="w-full max-w-[860px] mx-auto">
            <MarkdownView content={spec.markdown} />
          </div>
        </div>
      ) : (
        <div
          style={{ fontSize: 'var(--editor-font-size)' }}
          className="flex-1 min-h-0 overflow-auto hairline-scroll py-2 px-3 font-mono leading-relaxed select-text bg-[var(--background)]"
        >
          {spec.markdown.split('\n').map((line, idx) => (
            <div key={idx} className="flex gap-3">
              <span className="w-7 text-right text-[var(--muted-foreground)]/55 select-none shrink-0 tabular-nums">
                {idx + 1}
              </span>
              <span className="text-[var(--foreground)]/90 whitespace-pre-wrap">{line}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
