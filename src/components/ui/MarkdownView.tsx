import { memo, useMemo, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Check, CheckSquare, Copy, GitBranch, Loader2, Play, Square } from 'lucide-react';
import {
  parseMarkdown,
  stripLeakedInternalPrompt,
  tokenizeCodeLine,
  type CodeTokenKind,
  type MdBlock,
  type MdInline,
} from '../../lib/markdown';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

interface MarkdownViewProps {
  content: string;
  compact?: boolean;
  isStreaming?: boolean;
  className?: string;
  completedTaskKeys?: ReadonlySet<string>;
  onToggleTask?: (itemOrdinal: number, plainText: string, nextChecked: boolean) => void;
}

export function normalizeTaskTitleKey(raw: string): string {
  let s = raw.replace(/[`*_]/g, '').trim();
  while (true) {
    const before = s;
    s = s.replace(/^\[[^\]]{1,16}\][\s:.-]*/, '');
    s = s.replace(/^step\s+\d+[\s:.-]+/i, '');
    s = s.replace(/^\d{1,3}[.):]\s+/, '');
    s = s.replace(/^n\d+[a-z0-9_-]*\s*[:-]\s*/i, '');
    if (s === before) break;
  }
  return s.replace(/\s+/g, ' ').toLowerCase();
}

function extractInlineText(nodes: MdInline[]): string {
  let out = '';
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out += node.text;
        break;
      case 'code':
        out += node.code;
        break;
      case 'strong':
      case 'em':
      case 'strike':
      case 'link':
        out += extractInlineText(node.children);
        break;
    }
  }
  return out.trim();
}

const TOKEN_CLASSES: Record<CodeTokenKind, string> = {
  plain: 'text-foreground/90',
  keyword: 'text-[var(--syntax-keyword)]',
  string: 'text-[var(--syntax-string)]',
  comment: 'text-muted-foreground/75 italic',
  number: 'text-[var(--syntax-number)]',
  type: 'text-[var(--syntax-type)]',
  add: 'diff-add block px-1 -mx-1 rounded',
  del: 'diff-del block px-1 -mx-1 rounded',
  meta: 'text-[var(--syntax-keyword)] opacity-85',
};

function openExternalLink(href: string) {
  const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  if (inTauri) {
    void openUrl(href).catch(() => {
      window.open(href, '_blank', 'noopener,noreferrer');
    });
  } else {
    window.open(href, '_blank', 'noopener,noreferrer');
  }
}

function renderInline(nodes: MdInline[], keyPrefix: string): React.ReactNode {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
        return <span key={key}>{node.text}</span>;
      case 'code':
        return (
          <code
            key={key}
            className="px-1 py-0.5 rounded bg-[var(--background)] border border-card-border/80 font-mono text-[11px] text-[var(--foreground)] break-all"
          >
            {node.code}
          </code>
        );
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-[var(--foreground)]">
            {renderInline(node.children, key)}
          </strong>
        );
      case 'em':
        return (
          <em key={key} className="italic">
            {renderInline(node.children, key)}
          </em>
        );
      case 'strike':
        return (
          <del key={key} className="line-through text-[var(--muted-foreground)]">
            {renderInline(node.children, key)}
          </del>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            onClick={(ev) => {
              ev.preventDefault();
              openExternalLink(node.href);
            }}
            className="text-[var(--link)] hover:underline underline-offset-2 break-all cursor-pointer"
          >
            {renderInline(node.children, key)}
          </a>
        );
      default:
        return null;
    }
  });
}

function CodeBlockCard({
  lang,
  code,
  closed,
  isStreaming,
}: {
  lang: string;
  code: string;
  closed: boolean;
  isStreaming?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  if (lang === 'axonweft-flow-patch') {
    const isBuilding = !closed && isStreaming;
    return (
      <div className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-2 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[var(--foreground)]">
          {isBuilding ? (
            <Loader2 size={12} strokeWidth={1.75} className="animate-spin text-[var(--success)] shrink-0" />
          ) : (
            <GitBranch size={12} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
          )}
          <span className="font-medium">
            {isBuilding ? 'Generating Canvas Flow Patch...' : 'Canvas Flow Patch Prepared'}
          </span>
        </div>
        <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
          {isBuilding ? 'streaming' : 'ready'}
        </span>
      </div>
    );
  }

  const lines = code.split('\n');
  const normLang = lang.trim().toLowerCase();
  const isRunnableShell = [
    'bash',
    'sh',
    'zsh',
    'shell',
    'powershell',
    'ps1',
    'pwsh',
    'cmd',
    'console',
  ].includes(normLang);

  const handleCopy = () => {
    void navigator.clipboard.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const handleRunInTerminal = () => {
    const trimmed = code.trim();
    if (!trimmed) return;
    useLayoutStore.getState().openPanel('terminal');
    useWorkspaceStore.getState().queueTerminalCommand(trimmed);
    useWorkspaceStore.getState().showToast('Sent command to Terminal', 'info');
  };

  return (
    <div className="rounded-xl border border-[var(--card-border)] bg-[var(--surface-well)] surface-well overflow-hidden">
      <div className="h-7 px-2.5 border-b border-card-border/80 bg-sidebar/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-[11px] text-foreground/80 truncate">
            {lang || 'text'}
          </span>
          <span className="font-mono text-[10px] text-muted-foreground/75 tabular-nums shrink-0">
            {lines.length} {lines.length === 1 ? 'line' : 'lines'}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {isRunnableShell && (
            <button
              type="button"
              title="Run snippet in integrated Terminal"
              onClick={handleRunInTerminal}
              className="h-5 px-1.5 rounded text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] flex items-center gap-1 transition-colors"
            >
              <Play size={10} strokeWidth={2} className="text-[var(--success)]" />
              <span>Run</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="h-5 px-1.5 rounded text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] flex items-center gap-1 transition-colors"
          >
            {copied ? (
              <>
                <Check size={11} strokeWidth={2} className="text-[var(--success)]" />
                <span className="text-[var(--success)]">Copied</span>
              </>
            ) : (
              <>
                <Copy size={11} strokeWidth={1.75} />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>
      <pre
        style={{ fontSize: 'var(--editor-font-size)' }}
        className="p-2.5 overflow-x-auto hairline-scroll font-mono leading-relaxed m-0"
      >
        <code>
          {lines.map((line, lineIdx) => {
            const tokens = tokenizeCodeLine(line, lang);
            return (
              <div key={lineIdx} className="min-h-[1.35em]">
                {tokens.length === 0 ? ' ' : tokens.map((tok, tokIdx) => (
                  <span key={tokIdx} className={TOKEN_CLASSES[tok.kind]}>
                    {tok.text}
                  </span>
                ))}
              </div>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

function renderBlocks(
  blocks: MdBlock[],
  keyPrefix: string,
  compact: boolean,
  isStreaming: boolean | undefined,
  taskCtx: {
    ordinal: number;
    completedTaskKeys?: ReadonlySet<string>;
    onToggleTask?: (itemOrdinal: number, plainText: string, nextChecked: boolean) => void;
  },
): React.ReactNode {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-b-${idx}`;
    switch (block.type) {
      case 'heading': {
        const sizes: Record<number, string> = compact
          ? {
              1: 'text-xs font-semibold text-[var(--foreground)] pt-1',
              2: 'text-xs font-semibold text-[var(--foreground)] pt-1',
              3: 'text-xs font-medium text-[var(--foreground)] pt-0.5',
              4: 'text-xs font-medium text-[var(--foreground)]',
              5: 'text-xs font-medium text-[var(--muted-foreground)]',
              6: 'text-xs font-medium text-[var(--muted-foreground)]',
            }
          : {
              1: 'text-sm font-semibold text-[var(--foreground)] pb-1 border-b border-[var(--card-border)] pt-1',
              2: 'text-[13px] font-semibold text-[var(--foreground)] pb-0.5 border-b border-card-border/70 pt-1',
              3: 'text-xs font-semibold text-[var(--foreground)] pt-1',
              4: 'text-xs font-medium text-[var(--foreground)] pt-0.5',
              5: 'text-xs font-medium text-[var(--muted-foreground)]',
              6: 'text-xs font-medium text-[var(--muted-foreground)]',
            };
        return (
          <div key={key} className={sizes[block.level]}>
            {renderInline(block.content, key)}
          </div>
        );
      }

      case 'paragraph':
        return (
          <p key={key} className="leading-relaxed whitespace-pre-wrap break-words m-0">
            {renderInline(block.content, key)}
          </p>
        );

      case 'code':
        return (
          <CodeBlockCard
            key={key}
            lang={block.lang}
            code={block.code}
            closed={block.closed}
            isStreaming={isStreaming}
          />
        );

      case 'blockquote':
        return (
          <blockquote
            key={key}
            className="border-l-2 border-muted-foreground/45 pl-3 py-0.5 text-[var(--muted-foreground)] space-y-1.5 m-0"
          >
            {renderBlocks(block.blocks, key, compact, isStreaming, taskCtx)}
          </blockquote>
        );

      case 'hr':
        return <hr key={key} className="border-0 border-t border-[var(--card-border)] my-2" />;

      case 'table':
        return (
          <div
            key={key}
            className="rounded-lg border border-[var(--card-border)] overflow-x-auto hairline-scroll bg-background/75"
          >
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--card-border)] bg-sidebar/80">
                  {block.headers.map((cell, colIdx) => (
                    <th
                      key={`${key}-h-${colIdx}`}
                      style={{ textAlign: block.alignments[colIdx] ?? 'left' }}
                      className="px-2.5 py-1.5 font-medium text-[var(--foreground)] whitespace-nowrap"
                    >
                      {renderInline(cell, `${key}-h-${colIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-card-border/70">
                {block.rows.map((row, rowIdx) => (
                  <tr key={`${key}-r-${rowIdx}`} className="hover:bg-card/40">
                    {row.map((cell, colIdx) => (
                      <td
                        key={`${key}-r-${rowIdx}-c-${colIdx}`}
                        style={{ textAlign: block.alignments[colIdx] ?? 'left' }}
                        className="px-2.5 py-1.5 text-foreground/90 align-top"
                      >
                        {renderInline(cell, `${key}-r-${rowIdx}-c-${colIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );

      case 'list': {
        const ListTag = block.ordered ? 'ol' : 'ul';
        return (
          <ListTag
            key={key}
            start={block.ordered ? block.start : undefined}
            className={`space-y-1 m-0 ${
              block.ordered ? 'list-decimal pl-5' : 'pl-4'
            }`}
          >
            {block.items.map((item, itemIdx) => {
              const itemKey = `${key}-i-${itemIdx}`;
              const isTask = typeof item.checked === 'boolean';
              const itemOrdinal = isTask ? taskCtx.ordinal++ : -1;
              const itemPlain = isTask ? extractInlineText(item.content) : '';
              const itemKeyNorm = isTask ? normalizeTaskTitleKey(itemPlain) : '';
              const effectiveChecked = Boolean(
                isTask &&
                  (item.checked ||
                    (itemKeyNorm && taskCtx.completedTaskKeys?.has(itemKeyNorm)))
              );
              return (
                <li
                  key={itemKey}
                  className={
                    isTask
                      ? 'list-none -ml-4 flex items-start gap-1.5 leading-relaxed'
                      : block.ordered
                        ? 'leading-relaxed pl-0.5'
                        : 'list-disc leading-relaxed'
                  }
                >
                  {isTask ? (
                    <>
                      {taskCtx.onToggleTask && !isStreaming ? (
                        <button
                          type="button"
                          title={effectiveChecked ? 'Mark unchecked' : 'Mark checked'}
                          onClick={() =>
                            taskCtx.onToggleTask?.(itemOrdinal, itemPlain, !effectiveChecked)
                          }
                          className="mt-0.5 shrink-0 hover:opacity-80 transition-opacity"
                        >
                          {effectiveChecked ? (
                            <CheckSquare
                              size={12}
                              strokeWidth={1.75}
                              className="text-[var(--success)]"
                            />
                          ) : (
                            <Square
                              size={12}
                              strokeWidth={1.75}
                              className="text-[var(--muted-foreground)]"
                            />
                          )}
                        </button>
                      ) : effectiveChecked ? (
                        <CheckSquare
                          size={12}
                          strokeWidth={1.75}
                          className="text-[var(--success)] mt-0.5 shrink-0"
                        />
                      ) : (
                        <Square
                          size={12}
                          strokeWidth={1.75}
                          className="text-[var(--muted-foreground)] mt-0.5 shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className={effectiveChecked ? 'text-[var(--muted-foreground)] line-through' : ''}>
                          {renderInline(item.content, itemKey)}
                        </div>
                        {item.children.length > 0 && (
                          <div className="space-y-1.5 pt-0.5">
                            {renderBlocks(item.children, itemKey, compact, isStreaming, taskCtx)}
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="space-y-1">
                      <div>{renderInline(item.content, itemKey)}</div>
                      {item.children.length > 0 && (
                        <div className="space-y-1.5 pt-0.5">
                          {renderBlocks(item.children, itemKey, compact, isStreaming, taskCtx)}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ListTag>
        );
      }

      default:
        return null;
    }
  });
}

export const MarkdownView = memo(function MarkdownView({
  content,
  compact = false,
  isStreaming = false,
  className = '',
  completedTaskKeys,
  onToggleTask,
}: MarkdownViewProps) {
  const blocks = useMemo(
    () => parseMarkdown(stripLeakedInternalPrompt(content)),
    [content]
  );

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div
      className={`text-xs text-foreground/90 ${
        compact ? 'space-y-1.5' : 'space-y-2.5'
      } ${className}`}
    >
      {renderBlocks(blocks, 'md', compact, isStreaming, {
        ordinal: 0,
        completedTaskKeys,
        onToggleTask,
      })}
    </div>
  );
});
