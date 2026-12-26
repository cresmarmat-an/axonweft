import { useState } from 'react';
import { AlertCircle, CheckCircle2, Code2, Copy, Eye } from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { MarkdownView } from '../ui/MarkdownView';

export function SpecPanel() {
  const spec = useWorkspaceStore((s) => s.spec);
  const selectedNodeId = useWorkspaceStore((s) => s.selectedNodeId);
  const highlightedSpecNodeId = useWorkspaceStore((s) => s.highlightedSpecNodeId);
  const setHighlightedSpecNodeId = useWorkspaceStore((s) => s.setHighlightedSpecNodeId);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const openPanel = useLayoutStore((s) => s.openPanel);
  const [viewMode, setViewMode] = useState<'rendered' | 'raw'>('rendered');

  const activeFocusNodeId = highlightedSpecNodeId ?? selectedNodeId;
  const sections = spec?.nodeSections ?? [];
  const activeSection = sections.find((s) => s.nodeId === activeFocusNodeId) ?? null;

  if (!spec) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center text-xs text-[var(--muted-foreground)] bg-transparent">
        No specification compiled yet.
      </div>
    );
  }

  const copySpec = () => {
    void navigator.clipboard.writeText(spec.markdown);
    showToast('Copied compiled spec.md');
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-transparent overflow-hidden">
      <div className="h-9 px-3 bg-white/[0.02] shadow-[0_6px_16px_-10px_rgba(0,2,12,0.55)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-[var(--muted-foreground)] min-w-0">
          <span className="text-[var(--foreground)] truncate">
            {spec.hash.replace('sha256:', '')}
          </span>
          <span className="shrink-0">~{spec.estimatedTokens} tok</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="h-6 p-0.5 rounded-lg glass-well flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setViewMode('rendered')}
              className={`h-5 px-2 rounded-md text-[11px] flex items-center gap-1 transition-all ${
                viewMode === 'rendered'
                  ? 'glass-pill text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Eye size={10} strokeWidth={1.75} />
              <span>Preview</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('raw')}
              className={`h-5 px-2 rounded-md text-[11px] flex items-center gap-1 transition-all ${
                viewMode === 'raw'
                  ? 'glass-pill text-[var(--foreground)] font-medium'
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
            className="h-6 px-2.5 rounded-lg glass-pill text-xs text-[var(--foreground)] flex items-center gap-1"
          >
            <Copy size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
            <span>Copy</span>
          </button>
        </div>
      </div>

      {spec.lintIssues.length > 0 && (
        <div className="px-3 py-2 flex flex-wrap gap-1.5 shrink-0">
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
              className="px-2 py-0.5 rounded-lg glass-pill text-xs flex items-center gap-1.5"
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

      {sections.length > 0 && (
        <div className="px-3 py-2 bg-white/[0.015] space-y-1.5 shrink-0">
          <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--muted-foreground)]">
            Live Node &lt;-&gt; Spec X-Ray (Token Weight)
          </div>
          <div className="flex flex-wrap gap-1">
            {sections.map((sec) => {
              const active = sec.nodeId === activeFocusNodeId;
              const sharePct = spec.estimatedTokens > 0
                ? Math.max(4, Math.round((sec.estimatedTokens / spec.estimatedTokens) * 100))
                : 10;
              return (
                <button
                  key={sec.nodeId}
                  type="button"
                  onMouseEnter={() => setHighlightedSpecNodeId(sec.nodeId)}
                  onMouseLeave={() => setHighlightedSpecNodeId(null)}
                  onClick={() => {
                    selectNode(sec.nodeId);
                    setViewMode('raw');
                  }}
                  className={`px-2 py-1 rounded-lg text-[10px] font-mono flex items-center gap-1.5 transition-all ${
                    active ? 'glass-gem font-medium' : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <span className="truncate max-w-[110px]">{sec.heading}</span>
                  <span className="opacity-75">~{sec.estimatedTokens}t ({sharePct}%)</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {viewMode === 'rendered' ? (
        <div className="flex-1 min-h-0 overflow-auto hairline-scroll p-4 sm:p-6 select-text bg-transparent">
          <div className="w-full max-w-[860px] mx-auto">
            <MarkdownView content={spec.markdown} />
          </div>
        </div>
      ) : (
        <div
          style={{ fontSize: 'var(--editor-font-size)' }}
          className="flex-1 min-h-0 overflow-auto hairline-scroll py-3 px-4 font-mono leading-relaxed select-text bg-transparent"
        >
          {spec.markdown.split('\n').map((line, idx) => {
            const lineNum = idx + 1;
            const inActive =
              activeSection !== null &&
              lineNum >= activeSection.startLine &&
              lineNum <= activeSection.endLine;
            return (
              <div
                key={idx}
                className={`flex gap-3 rounded-sm px-1 ${inActive ? 'bg-accent/15' : ''}`}
              >
                <span className="w-7 text-right text-muted-foreground/55 select-none shrink-0 tabular-nums">
                  {lineNum}
                </span>
                <span className="text-foreground/90 whitespace-pre-wrap">{line}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
