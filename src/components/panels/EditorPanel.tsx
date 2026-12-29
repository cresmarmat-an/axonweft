import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Columns2,
  Eye,
  FileCode2,
  FileText,
  Film,
  FolderTree,
  GitCompare,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  Music,
  Network,
  Paperclip,
  Pencil,
  Replace,
  RotateCcw,
  Save,
  Search,
  Code2 as EditActionIcon,
  Terminal,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  buildSideBySideDiffRows,
  computeCursorLineCol,
  detectCodeLanguage,
  findAllMatches,
  parseUnifiedDiffStats,
  tokenClassForKind,
} from '../../lib/codeSyntax';
import { tokenizeCodeLine } from '../../lib/markdown';
import {
  base64ToBlobUrl,
  classifyFileKind,
  fileBasename,
  formatFileBytes,
  isBinaryMediaKind,
  mediaKindBadge,
} from '../../lib/mediaFiles';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { handleHorizontalWheel } from '../../lib/horizontalScroll';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { MediaFileKind, WorkspaceDiagnostic } from '../../types/domain';
import { MarkdownView } from '../ui/MarkdownView';

const MAX_HIGHLIGHT_LINES = 2600;

function MediaTabIcon({ kind }: { kind: MediaFileKind }) {
  switch (kind) {
    case 'markdown':
    case 'pdf':
      return <FileText size={11} strokeWidth={1.75} className="opacity-85 shrink-0" />;
    case 'image':
      return <ImageIcon size={11} strokeWidth={1.75} className="opacity-85 shrink-0" />;
    case 'video':
      return <Film size={11} strokeWidth={1.75} className="opacity-85 shrink-0" />;
    case 'audio':
      return <Music size={11} strokeWidth={1.75} className="opacity-85 shrink-0" />;
    default:
      return <FileCode2 size={11} strokeWidth={1.75} className="opacity-80 shrink-0" />;
  }
}

export function EditorPanel() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const files = useWorkspaceStore((s) => s.files);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const openFilePaths = useWorkspaceStore((s) => s.openFilePaths);
  const selectedFilePath = useWorkspaceStore((s) => s.selectedFilePath);
  const filePreview = useWorkspaceStore((s) => s.filePreview);
  const mediaPreviews = useWorkspaceStore((s) => s.mediaPreviews);
  const loadingMediaPath = useWorkspaceStore((s) => s.loadingMediaPath);
  const editorDrafts = useWorkspaceStore((s) => s.editorDrafts);
  const openMediaOrFile = useWorkspaceStore((s) => s.openMediaOrFile);
  const setEditorDraft = useWorkspaceStore((s) => s.setEditorDraft);
  const revertEditorDraft = useWorkspaceStore((s) => s.revertEditorDraft);
  const closeOpenFile = useWorkspaceStore((s) => s.closeOpenFile);
  const saveWorkspaceFile = useWorkspaceStore((s) => s.saveWorkspaceFile);
  const renameWorkspaceFile = useWorkspaceStore((s) => s.renameWorkspaceFile);
  const deleteWorkspaceFile = useWorkspaceStore((s) => s.deleteWorkspaceFile);
  const attachFileToSelectedNode = useWorkspaceStore((s) => s.attachFileToSelectedNode);
  const gitStageFile = useWorkspaceStore((s) => s.gitStageFile);
  const discardGitFile = useWorkspaceStore((s) => s.discardGitFile);
  const requestComposerDraft = useWorkspaceStore((s) => s.requestComposerDraft);
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const openPanel = useLayoutStore((s) => s.openPanel);
  const togglePanel = useLayoutStore((s) => s.togglePanel);

  const [savedContents, setSavedContents] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mdViewMode, setMdViewMode] = useState<'preview' | 'split' | 'source'>('preview');
  const [imageZoomPct, setImageZoomPct] = useState(100);
  const [imageFit, setImageFit] = useState(true);

  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceDraft, setReplaceDraft] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [gotoOpen, setGotoOpen] = useState(false);
  const [gotoDraft, setGotoDraft] = useState('');

  const [cursorInfo, setCursorInfo] = useState({ line: 1, col: 1, selLen: 0, selStart: 0, selEnd: 0 });
  const [fileDiags, setFileDiags] = useState<WorkspaceDiagnostic[]>([]);
  const [diffMode, setDiffMode] = useState(false);
  const [diffLayout, setDiffLayout] = useState<'unified' | 'split'>('unified');
  const [fileDiffText, setFileDiffText] = useState<string | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [ghostSuggestion, setGhostSuggestion] = useState<string>('');
  const ghostTimerRef = useRef<number | null>(null);

  const gutterRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const gotoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!filePreview) return;
    setSavedContents((prev) =>
      prev[filePreview.path] === filePreview.content
        ? prev
        : { ...prev, [filePreview.path]: filePreview.content }
    );
  }, [filePreview]);

  useEffect(() => {
    setRenaming(false);
    setConfirmDelete(false);
    setRenameDraft(selectedFilePath ?? '');
    setImageZoomPct(100);
    setImageFit(true);
    setDiffMode(false);
    setFileDiffText(null);
    setCursorInfo({ line: 1, col: 1, selLen: 0, selStart: 0, selEnd: 0 });
  }, [selectedFilePath]);

  const activeMedia = selectedFilePath ? mediaPreviews[selectedFilePath] ?? null : null;
  const activeKind: MediaFileKind =
    activeMedia?.kind ?? (selectedFilePath ? classifyFileKind(selectedFilePath) : 'text');
  const isExternal = activeMedia?.isExternal ?? false;
  const isBinary = isBinaryMediaKind(activeKind);

  const activePreview =
    !isBinary && selectedFilePath && filePreview && filePreview.path === selectedFilePath
      ? filePreview
      : !isBinary &&
          selectedFilePath &&
          activeMedia?.textContent !== undefined &&
          activeMedia.textContent !== null
        ? {
            path: selectedFilePath,
            content: activeMedia.textContent,
            truncated: activeMedia.truncated,
            byteSize: activeMedia.byteSize,
          }
        : null;

  const activeDraft = activePreview
    ? editorDrafts[activePreview.path] ?? activePreview.content
    : '';

  const isDirty = Boolean(activePreview && !isExternal && activeDraft !== activePreview.content);
  const langInfo = useMemo(
    () => detectCodeLanguage(selectedFilePath ?? ''),
    [selectedFilePath]
  );

  const gitChangeForFile = useMemo(() => {
    if (!selectedFilePath || !gitStatus) return null;
    const norm = selectedFilePath.replace(/\\/g, '/');
    return gitStatus.changes.find((c) => c.path.replace(/\\/g, '/') === norm) ?? null;
  }, [selectedFilePath, gitStatus]);

  const lines = useMemo(() => activeDraft.split('\n'), [activeDraft]);
  const lineCount = Math.max(1, lines.length);

  const highlightedLines = useMemo(() => {
    if (lines.length > MAX_HIGHLIGHT_LINES) return null;
    return lines.map((line) => tokenizeCodeLine(line, langInfo.id));
  }, [lines, langInfo.id]);

  const matches = useMemo(
    () => (findOpen && findQuery ? findAllMatches(activeDraft, findQuery, matchCase) : []),
    [findOpen, findQuery, activeDraft, matchCase]
  );

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [findQuery, matchCase, selectedFilePath]);

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!isBinary || !activeMedia?.base64Data) {
      setBlobUrl(null);
      return;
    }
    const url = base64ToBlobUrl(activeMedia.base64Data, activeMedia.mimeType);
    setBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [isBinary, activeMedia?.path, activeMedia?.base64Data, activeMedia?.mimeType]);

  const loadInlineDiff = async () => {
    if (!rootPath || !selectedFilePath || isExternal) return;
    setLoadingDiff(true);
    try {
      const raw = await tauriApi.gitFileDiff(rootPath, selectedFilePath);
      setFileDiffText(raw || 'No unstaged diff lines for this file.');
      setDiffMode(true);
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    } finally {
      setLoadingDiff(false);
    }
  };

  const syncSelectionState = (el: HTMLTextAreaElement) => {
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? start;
    const { line, col } = computeCursorLineCol(el.value, start);
    setCursorInfo({ line, col, selLen: Math.max(0, end - start), selStart: start, selEnd: end });
  };

  const syncScrollPositions = (el: HTMLTextAreaElement) => {
    if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = el.scrollTop;
      highlightRef.current.scrollLeft = el.scrollLeft;
    }
  };

  const jumpToMatch = (idx: number) => {
    if (matches.length === 0 || !textareaRef.current) return;
    const safeIdx = ((idx % matches.length) + matches.length) % matches.length;
    setActiveMatchIdx(safeIdx);
    const m = matches[safeIdx];
    const el = textareaRef.current;
    el.focus();
    el.setSelectionRange(m.start, m.end);
    syncSelectionState(el);
    const lineHeight = 20;
    el.scrollTop = Math.max(0, (m.line - 5) * lineHeight);
    syncScrollPositions(el);
  };

  const replaceCurrentMatch = () => {
    if (!activePreview || isExternal || activePreview.truncated || matches.length === 0) return;
    const safeIdx = ((activeMatchIdx % matches.length) + matches.length) % matches.length;
    const m = matches[safeIdx];
    const next = `${activeDraft.slice(0, m.start)}${replaceDraft}${activeDraft.slice(m.end)}`;
    setEditorDraft(activePreview.path, next);
  };

  const replaceAllMatches = () => {
    if (!activePreview || isExternal || activePreview.truncated || matches.length === 0) return;
    let cursor = 0;
    let out = '';
    for (const m of matches) {
      out += activeDraft.slice(cursor, m.start) + replaceDraft;
      cursor = m.end;
    }
    out += activeDraft.slice(cursor);
    setEditorDraft(activePreview.path, out);
    showToast(`Replaced ${matches.length} occurrences`, 'success');
  };

  const jumpToLineNumber = (targetLineNum: number) => {
    const el = textareaRef.current;
    if (!el) return;
    const clamped = Math.max(1, Math.min(lineCount, Math.floor(targetLineNum)));
    let offset = 0;
    for (let i = 0; i < clamped - 1; i++) {
      offset += lines[i].length + 1;
    }
    el.focus();
    el.setSelectionRange(offset, offset);
    syncSelectionState(el);
    el.scrollTop = Math.max(0, (clamped - 6) * 20);
    syncScrollPositions(el);
    setGotoOpen(false);
    setGotoDraft('');
  };

  const sendSelectionToChat = () => {
    if (!selectedFilePath) return;
    const el = textareaRef.current;
    const start = el?.selectionStart ?? cursorInfo.selStart;
    const end = el?.selectionEnd ?? cursorInfo.selEnd;
    if (end > start && activeDraft) {
      const startPos = computeCursorLineCol(activeDraft, start);
      const endPos = computeCursorLineCol(activeDraft, end);
      const snippet = activeDraft.slice(start, end).slice(0, 4000);
      const lineRef =
        startPos.line === endPos.line
          ? `L${startPos.line}`
          : `L${startPos.line}-L${endPos.line}`;
      requestComposerDraft(
        `Regarding \`${selectedFilePath}\` (${lineRef}):\n\`\`\`${langInfo.id}\n${snippet}\n\`\`\`\n\n`
      );
      openPanel('chat');
      showToast(`Sent ${fileBasename(selectedFilePath)}:${lineRef} to Chat`, 'info');
      return;
    }
    requestComposerDraft(`Inspect \`${selectedFilePath}\` and `);
    openPanel('chat');
    showToast(`Pinned ${fileBasename(selectedFilePath)} to Chat composer`, 'info');
  };

  const sendSelectionActionToChat = (actionLabel: string, promptPrefix: string) => {
    if (!selectedFilePath || !activeDraft) return;
    const el = textareaRef.current;
    const start = el?.selectionStart ?? cursorInfo.selStart;
    const end = el?.selectionEnd ?? cursorInfo.selEnd;
    if (end <= start) return;
    const startPos = computeCursorLineCol(activeDraft, start);
    const endPos = computeCursorLineCol(activeDraft, end);
    const snippet = activeDraft.slice(start, end).slice(0, 4000);
    const lineRef =
      startPos.line === endPos.line ? `L${startPos.line}` : `L${startPos.line}-L${endPos.line}`;
    requestComposerDraft(
      `${promptPrefix} in \`${selectedFilePath}\` (${lineRef}):\n\`\`\`${langInfo.id}\n${snippet}\n\`\`\`\n`
    );
    openPanel('chat');
    showToast(`Sent selection to Chat (${actionLabel})`, 'info');
  };

  const triggerLocalGhostAutocomplete = (text: string, cursorOffset: number) => {
    if (ghostTimerRef.current !== null) {
      window.clearTimeout(ghostTimerRef.current);
      ghostTimerRef.current = null;
    }
    setGhostSuggestion('');
    if (!globalConfig?.localAutocompleteEnabled || isBinary || isExternal) return;
    const prefix = text.slice(Math.max(0, cursorOffset - 1200), cursorOffset);
    const suffix = text.slice(cursorOffset, cursorOffset + 400);
    if (prefix.trim().length < 8) return;
    ghostTimerRef.current = window.setTimeout(() => {
      void tauriApi
        .requestLocalAutocomplete(prefix, suffix, langInfo.id)
        .then((suggestion) => {
          if (suggestion && suggestion.trim()) {
            setGhostSuggestion(suggestion);
          }
        })
        .catch(() => {});
    }, 480);
  };

  const applySingleHunkRevert = async (hunkBlock: string) => {
    if (!rootPath || !fileDiffText) return;
    const headerLines = fileDiffText
      .split('\n')
      .filter((l) => l.startsWith('diff --git') || l.startsWith('index ') || l.startsWith('--- ') || l.startsWith('+++ '))
      .slice(0, 4);
    const patch = `${headerLines.join('\n')}\n${hunkBlock}\n`;
    try {
      await tauriApi.gitApplyHunkPatch(rootPath, patch, true);
      showToast('Reverted hunk cleanly', 'success');
      await loadInlineDiff();
      if (selectedFilePath) void openMediaOrFile(selectedFilePath, false);
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const askAiReviewFileDiff = () => {
    if (!selectedFilePath || !fileDiffText) return;
    const trimmedDiff = fileDiffText.slice(0, 6000);
    requestComposerDraft(
      `Review the current git diff in \`${selectedFilePath}\` for bugs, edge cases, regressions, or missing tests:\n\`\`\`diff\n${trimmedDiff}\n\`\`\`\n`
    );
    openPanel('chat');
  };

  const handleSave = async () => {
    if (!activePreview || isExternal || !isDirty || saving || activePreview.truncated) return;
    setSaving(true);
    const ok = await saveWorkspaceFile(activePreview.path, activeDraft);
    if (ok) {
      setSavedContents((prev) => ({ ...prev, [activePreview.path]: activeDraft }));
      if (rootPath && globalConfig?.desktop?.lspEnabled !== false) {
        void tauriApi
          .lspCheckFile(rootPath, activePreview.path, activeDraft)
          .then(setFileDiags)
          .catch(() => {});
      }
    }
    setSaving(false);
  };

  const handleRenameSubmit = async () => {
    if (!activePreview || isExternal) return;
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === activePreview.path) {
      setRenaming(false);
      return;
    }
    const ok = await renameWorkspaceFile(activePreview.path, trimmed);
    if (ok) {
      setRenaming(false);
    }
  };

  const isTabDirty = (path: string): boolean => {
    const draft = editorDrafts[path];
    if (draft === undefined) return false;
    if (filePreview && filePreview.path === path) {
      return draft !== filePreview.content;
    }
    const knownSaved = savedContents[path];
    return knownSaved !== undefined && draft !== knownSaved;
  };

  const quickFiles = useMemo(() => {
    const changed = (gitStatus?.changes ?? []).slice(0, 6).map((c) => ({
      path: c.path,
      badge: c.code,
    }));
    if (changed.length > 0) return changed;
    return files
      .filter((f) => !f.isDir && !f.isAxonweft && !f.path.startsWith('.axonweft/'))
      .slice(0, 8)
      .map((f) => ({ path: f.path, badge: null as string | null }));
  }, [gitStatus, files]);

  if (openFilePaths.length === 0 || !selectedFilePath) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center bg-transparent p-6 overflow-y-auto hairline-scroll">
        <div className="w-full max-w-xl space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              {
                label: 'Quick Open',
                hint: 'Ctrl+P',
                Icon: Search,
                onClick: () => setPaletteOpen(true, 'files'),
              },
              {
                label: 'Search Code',
                hint: 'Ctrl+Shift+F',
                Icon: FolderTree,
                onClick: () => {
                  openPanel('files');
                  window.setTimeout(
                    () => window.dispatchEvent(new CustomEvent('axonweft-focus-file-search')),
                    40
                  );
                },
              },
              {
                label: 'Terminal',
                hint: 'Ctrl+`',
                Icon: Terminal,
                onClick: () => togglePanel('terminal'),
              },
              {
                label: 'Workflows',
                hint: 'Ctrl+6',
                Icon: Network,
                onClick: () => openPanel('canvas'),
              },
            ].map(({ label, hint, Icon, onClick }) => (
              <button
                key={label}
                type="button"
                onClick={onClick}
                className="rounded-2xl glass-card glass-card-interactive p-3.5 text-left space-y-2"
              >
                <Icon size={15} strokeWidth={1.75} className="text-[var(--accent)]" />
                <div>
                  <div className="text-xs font-medium text-[var(--foreground)]">{label}</div>
                  <div className="text-[10px] font-mono text-[var(--muted-foreground)] mt-0.5">
                    {hint}
                  </div>
                </div>
              </button>
            ))}
          </div>

          {quickFiles.length > 0 && (
            <div className="rounded-2xl glass-panel overflow-hidden">
              <div className="px-4 py-2.5 bg-white/[0.02] flex items-center justify-between text-[11px] font-medium text-[var(--muted-foreground)]">
                <span>
                  {gitStatus && gitStatus.changes.length > 0
                    ? `Modified Files (${gitStatus.changes.length})`
                    : 'Workspace Files'}
                </span>
                <button
                  type="button"
                  onClick={() => setPaletteOpen(true, 'files')}
                  className="font-mono text-[10px] text-[var(--accent)] hover:underline"
                >
                  Browse all (Ctrl+P)
                </button>
              </div>
              <div className="p-1.5 space-y-0.5">
                {quickFiles.map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => void openMediaOrFile(item.path, false)}
                    className="w-full px-3 py-2 rounded-lg hover:bg-white/[0.06] flex items-center justify-between gap-2 text-left transition-colors"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <FileCode2
                        size={12}
                        strokeWidth={1.75}
                        className="text-[var(--muted-foreground)] shrink-0"
                      />
                      <span className="font-mono text-xs text-[var(--foreground)] truncate">
                        {item.path}
                      </span>
                    </span>
                    {item.badge && (
                      <span className="px-1.5 py-0.5 rounded-md bg-warning/15 font-mono text-[10px] text-[var(--warning)] shrink-0">
                        {item.badge}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const isLoading = loadingMediaPath === selectedFilePath && !activePreview && !activeMedia;
  const diffStats = fileDiffText ? parseUnifiedDiffStats(fileDiffText) : null;
  const splitRows =
    diffMode && diffLayout === 'split' && fileDiffText
      ? buildSideBySideDiffRows(fileDiffText)
      : [];

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-black/20 overflow-hidden">
      <div
        onWheel={handleHorizontalWheel}
        className="h-10 px-2.5 bg-white/[0.02] shadow-[0_3px_10px_-6px_rgba(0,2,12,0.42)] flex items-center gap-1 overflow-x-auto whitespace-nowrap no-scrollbar py-1.5 shrink-0"
      >
        {openFilePaths.map((path) => {
          const active = path === selectedFilePath;
          const dirty = isTabDirty(path);
          const tabKind = mediaPreviews[path]?.kind ?? classifyFileKind(path);
          return (
            <div
              key={path}
              title={path}
              onClick={() => void openMediaOrFile(path, false)}
              className={`h-7 pl-2.5 pr-1.5 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer transition-all shrink-0 ${
                active
                  ? 'tab-pill-active'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06]'
              }`}
            >
              <MediaTabIcon kind={tabKind} />
              <span className="font-mono max-w-[160px] truncate">{fileBasename(path)}</span>
              {dirty && (
                <span
                  title="Unsaved changes"
                  className="w-1.5 h-1.5 rounded-full bg-[var(--warning)] shrink-0"
                />
              )}
              <button
                type="button"
                title={`Close ${path}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  closeOpenFile(path);
                }}
                className="h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar)] shrink-0"
              >
                <X size={10} strokeWidth={1.75} />
              </button>
            </div>
          );
        })}
      </div>

      <div className="h-8 px-2.5 bg-white/[0.015] shadow-[0_3px_10px_-6px_rgba(0,2,12,0.38)] flex items-center justify-between gap-2 shrink-0">
        {renaming && activePreview && !isExternal ? (
          <div className="flex items-center gap-1 flex-1 min-w-0">
            <input
              autoFocus
              type="text"
              value={renameDraft}
              onChange={(ev) => setRenameDraft(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') void handleRenameSubmit();
                if (ev.key === 'Escape') {
                  setRenaming(false);
                  setRenameDraft(activePreview.path);
                }
              }}
              className="flex-1 min-w-0 h-6 px-2 rounded-md glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
            />
            <button
              type="button"
              title="Confirm rename"
              onClick={() => void handleRenameSubmit()}
              className="h-6 w-6 rounded-md glass-gem flex items-center justify-center shrink-0"
            >
              <Check size={11} strokeWidth={2} />
            </button>
            <button
              type="button"
              title="Cancel rename"
              onClick={() => {
                setRenaming(false);
                setRenameDraft(activePreview.path);
              }}
              className="h-6 w-6 rounded-md glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center shrink-0"
            >
              <X size={11} strokeWidth={1.75} />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 min-w-0 text-xs font-mono text-[var(--muted-foreground)]">
            <span className="px-1.5 py-0.5 rounded-md bg-white/[0.06] text-[10px] text-[var(--accent)] shrink-0">
              {isBinary ? mediaKindBadge(activeKind) : langInfo.label}
            </span>
            {isExternal && (
              <span className="px-1.5 py-0.5 rounded-md bg-white/[0.05] text-[10px] text-[var(--muted-foreground)] shrink-0">
                External
              </span>
            )}
            <span className="truncate" title={selectedFilePath}>
              {selectedFilePath}
            </span>
            {isDirty && (
              <span
                title="Unsaved changes (Ctrl+S to save)"
                className="w-1.5 h-1.5 rounded-full bg-[var(--warning)] shrink-0"
              />
            )}
          </div>
        )}

        {!renaming && (
          <div className="flex items-center gap-1 shrink-0">
            {!isBinary && activePreview && (
              <>
                <button
                  type="button"
                  title="Send selected lines or file to AI Chat (Ctrl+L)"
                  onClick={sendSelectionToChat}
                  className="h-6 px-2.5 rounded-lg glass-pill text-[11px] font-medium text-[var(--accent)] flex items-center gap-1"
                >
                  <MessageSquarePlus size={11} strokeWidth={1.75} />
                  <span className="hidden sm:inline">
                    {cursorInfo.selLen > 0 ? 'Ask AI (Selection)' : 'Ask AI'}
                  </span>
                </button>

                <button
                  type="button"
                  title="Find & Replace in File (Ctrl+F)"
                  onClick={() => {
                    setFindOpen((o) => !o);
                    window.setTimeout(() => findInputRef.current?.focus(), 20);
                  }}
                  className={`h-6 w-6 rounded-lg flex items-center justify-center transition-all ${
                    findOpen
                      ? 'glass-neu-tile-active'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]'
                  }`}
                >
                  <Search size={11} strokeWidth={1.75} />
                </button>
              </>
            )}

            {gitChangeForFile && !isExternal && !isBinary && (
              <button
                type="button"
                disabled={loadingDiff}
                title="Toggle inline Git Diff for this modified file"
                onClick={() => {
                  if (diffMode) {
                    setDiffMode(false);
                  } else {
                    void loadInlineDiff();
                  }
                }}
                className={`h-6 px-2.5 rounded-lg text-[11px] font-mono flex items-center gap-1 transition-all ${
                  diffMode
                    ? 'bg-warning/20 shadow-[0_0_16px_-4px_var(--warning)] text-[var(--warning)] font-medium'
                    : 'glass-pill text-[var(--foreground)]'
                }`}
              >
                <GitCompare size={11} strokeWidth={1.75} />
                <span>{diffMode ? 'Code' : 'Diff'}</span>
              </button>
            )}

            {activeKind === 'markdown' && !diffMode && (
              <div className="flex items-center rounded-md border border-[var(--card-border)] bg-[var(--background)] p-0.5">
                {(
                  [
                    { id: 'preview', label: 'Preview', Icon: Eye },
                    { id: 'split', label: 'Split', Icon: Columns2 },
                    { id: 'source', label: 'Source', Icon: FileCode2 },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMdViewMode(id)}
                    className={`h-5 px-1.5 rounded text-[11px] inline-flex items-center gap-1 transition-colors ${
                      mdViewMode === id
                        ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <Icon size={10} strokeWidth={1.75} />
                    <span className="hidden sm:inline">{label}</span>
                  </button>
                ))}
              </div>
            )}

            {activeKind === 'image' && (
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  title="Zoom out"
                  onClick={() => {
                    setImageFit(false);
                    setImageZoomPct((z) => Math.max(25, z - 25));
                  }}
                  className="h-6 w-6 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] flex items-center justify-center"
                >
                  <ZoomOut size={11} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  title="Toggle fit to pane"
                  onClick={() => {
                    setImageFit((f) => !f);
                    setImageZoomPct(100);
                  }}
                  className="h-6 px-1.5 rounded-md font-mono text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                >
                  {imageFit ? 'Fit' : `${imageZoomPct}%`}
                </button>
                <button
                  type="button"
                  title="Zoom in"
                  onClick={() => {
                    setImageFit(false);
                    setImageZoomPct((z) => Math.min(400, z + 25));
                  }}
                  className="h-6 w-6 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] flex items-center justify-center"
                >
                  <ZoomIn size={11} strokeWidth={1.75} />
                </button>
              </div>
            )}

            {isDirty && activePreview && !isExternal && (
              <>
                <button
                  type="button"
                  title="Revert unsaved edits"
                  onClick={() => revertEditorDraft(activePreview.path)}
                  className="h-6 w-6 rounded-md border border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center"
                >
                  <RotateCcw size={11} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  disabled={saving || activePreview.truncated}
                  title="Save file (Ctrl+S)"
                  onClick={() => void handleSave()}
                  className="h-6 px-2 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium flex items-center gap-1 disabled:opacity-40"
                >
                  <Save size={11} strokeWidth={1.75} />
                  <span>{saving ? 'Saving...' : 'Save'}</span>
                </button>
              </>
            )}

            {!isExternal && !isBinary && activePreview && (
              <button
                type="button"
                title="Rename file"
                onClick={() => {
                  setRenameDraft(activePreview.path);
                  setRenaming(true);
                }}
                className="h-6 w-6 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] flex items-center justify-center"
              >
                <Pencil size={11} strokeWidth={1.75} />
              </button>
            )}

            <button
              type="button"
              title="Attach file to selected Canvas node(s)"
              onClick={() => attachFileToSelectedNode(selectedFilePath)}
              className="h-6 w-6 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] flex items-center justify-center transition-colors"
            >
              <Paperclip size={11} strokeWidth={1.75} />
            </button>

            {!isExternal && (
              <button
                type="button"
                title="Delete file"
                onClick={() => setConfirmDelete((c) => !c)}
                className={`h-6 w-6 rounded-md flex items-center justify-center transition-colors ${
                  confirmDelete
                    ? 'bg-error/15 text-[var(--error)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--card)]'
                }`}
              >
                <Trash2 size={11} strokeWidth={1.75} />
              </button>
            )}
          </div>
        )}
      </div>

      {findOpen && !isBinary && activePreview && !diffMode && (
        <div className="px-2.5 py-1.5 border-b border-[var(--border)] bg-sidebar/90 flex flex-wrap items-center gap-1.5 text-xs shrink-0">
          <div className="flex items-center gap-1 flex-1 min-w-[180px] max-w-xs h-7 px-2 rounded-md bg-[var(--background)] border border-[var(--card-border)] focus-within:border-[var(--accent)]">
            <Search size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
            <input
              ref={findInputRef}
              type="text"
              value={findQuery}
              onChange={(ev) => setFindQuery(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') {
                  ev.preventDefault();
                  jumpToMatch(ev.shiftKey ? activeMatchIdx - 1 : activeMatchIdx + 1);
                } else if (ev.key === 'Escape') {
                  setFindOpen(false);
                }
              }}
              placeholder="Find in file..."
              className="flex-1 min-w-0 bg-transparent text-xs text-[var(--foreground)] focus:outline-none"
            />
            <span className="font-mono text-[10px] text-[var(--muted-foreground)] tabular-nums shrink-0">
              {matches.length > 0 ? `${activeMatchIdx + 1}/${matches.length}` : findQuery ? '0/0' : ''}
            </span>
          </div>

          <button
            type="button"
            title="Match Case"
            onClick={() => setMatchCase((c) => !c)}
            className={`h-7 px-2 rounded-lg font-mono text-[11px] transition-all ${
              matchCase
                ? 'glass-neu-tile-active'
                : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            Aa
          </button>

          <button
            type="button"
            title="Previous Match (Shift+Enter)"
            disabled={matches.length === 0}
            onClick={() => jumpToMatch(activeMatchIdx - 1)}
            className="h-7 w-7 rounded-md bg-[var(--background)] border border-[var(--card-border)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-35"
          >
            <ArrowUp size={11} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Next Match (Enter)"
            disabled={matches.length === 0}
            onClick={() => jumpToMatch(activeMatchIdx + 1)}
            className="h-7 w-7 rounded-md bg-[var(--background)] border border-[var(--card-border)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-35"
          >
            <ArrowDown size={11} strokeWidth={1.75} />
          </button>

          {!isExternal && !activePreview.truncated && (
            <button
              type="button"
              title="Toggle Replace"
              onClick={() => setReplaceOpen((r) => !r)}
              className={`h-7 px-2.5 rounded-lg text-[11px] inline-flex items-center gap-1 transition-all ${
                replaceOpen
                  ? 'glass-neu-tile-active'
                  : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Replace size={11} strokeWidth={1.75} />
              <span>Replace</span>
            </button>
          )}

          {replaceOpen && !isExternal && !activePreview.truncated && (
            <>
              <input
                type="text"
                value={replaceDraft}
                onChange={(ev) => setReplaceDraft(ev.target.value)}
                placeholder="Replace with..."
                className="h-7 w-40 px-2 rounded-md bg-[var(--background)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                disabled={matches.length === 0}
                onClick={replaceCurrentMatch}
                className="h-7 px-2 rounded-md bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-[11px] text-[var(--foreground)] disabled:opacity-35"
              >
                One
              </button>
              <button
                type="button"
                disabled={matches.length === 0}
                onClick={replaceAllMatches}
                className="h-7 px-2 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-[11px] font-medium disabled:opacity-35"
              >
                All
              </button>
            </>
          )}

          <button
            type="button"
            title="Close Find (Esc)"
            onClick={() => setFindOpen(false)}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] ml-auto"
          >
            <X size={12} strokeWidth={1.75} />
          </button>
        </div>
      )}

      {gotoOpen && !isBinary && activePreview && !diffMode && (
        <div className="px-2.5 py-1.5 border-b border-[var(--border)] bg-sidebar/90 flex items-center gap-2 text-xs shrink-0">
          <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
            Go to line (1-{lineCount}):
          </span>
          <input
            ref={gotoInputRef}
            autoFocus
            type="number"
            min={1}
            max={lineCount}
            value={gotoDraft}
            onChange={(ev) => setGotoDraft(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter') {
                ev.preventDefault();
                const parsed = Number(gotoDraft);
                if (Number.isFinite(parsed) && parsed >= 1) jumpToLineNumber(parsed);
              } else if (ev.key === 'Escape') {
                setGotoOpen(false);
              }
            }}
            className="w-24 h-6 px-2 rounded bg-[var(--background)] border border-[var(--accent)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setGotoOpen(false)}
            className="text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            Cancel
          </button>
        </div>
      )}

      {confirmDelete && !isExternal && (
        <div className="mx-2.5 my-1.5 px-3 py-2 rounded-xl bg-error/15 shadow-[0_6px_16px_-6px_rgba(0,1,10,0.7)] flex items-center justify-between gap-2 text-xs shrink-0">
          <span className="truncate text-[var(--foreground)]">
            Delete file <span className="font-mono text-[var(--error)]">{selectedFilePath}</span>?
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={async () => {
                const target = selectedFilePath;
                setConfirmDelete(false);
                await deleteWorkspaceFile(target);
              }}
              className="h-6 px-2 rounded bg-[var(--error)] text-white text-[11px] font-medium"
            >
              Delete
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="h-6 px-2 rounded border border-[var(--card-border)] text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex-1 min-h-0 flex items-center justify-center text-xs text-[var(--muted-foreground)] gap-2">
          <Loader2 size={13} strokeWidth={2} className="animate-spin" />
          <span className="font-mono">Loading {fileBasename(selectedFilePath)}...</span>
        </div>
      ) : diffMode && fileDiffText !== null ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="px-2.5 py-1.5 border-b border-[var(--border)] bg-sidebar/60 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <span className="text-[var(--foreground)] font-medium">Git Diff</span>
              {diffStats && (
                <>
                  <span className="text-[var(--success)]">+{diffStats.additions}</span>
                  <span className="text-[var(--error)]">-{diffStats.deletions}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <div className="flex items-center rounded-md border border-[var(--card-border)] bg-[var(--background)] p-0.5">
                {(['unified', 'split'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setDiffLayout(mode)}
                    className={`h-5 px-2 rounded text-[11px] capitalize ${
                      diffLayout === mode
                        ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={askAiReviewFileDiff}
                className="h-6 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--accent)] inline-flex items-center gap-1"
              >
                <EditActionIcon size={11} strokeWidth={1.75} />
                <span>Review with AI</span>
              </button>
              <button
                type="button"
                onClick={() => void gitStageFile(selectedFilePath)}
                className="h-6 px-2.5 rounded-lg bg-success/15 hover:bg-success/25 text-[11px] text-[var(--success)] inline-flex items-center gap-1 transition-colors"
              >
                <Check size={11} strokeWidth={2} />
                <span>Stage</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void discardGitFile(selectedFilePath);
                  setDiffMode(false);
                }}
                className="h-6 px-2.5 rounded-lg bg-error/15 hover:bg-error/25 text-[11px] text-[var(--error)] inline-flex items-center gap-1 transition-colors"
              >
                <Undo2 size={11} strokeWidth={1.75} />
                <span>Discard</span>
              </button>
            </div>
          </div>

          {diffLayout === 'split' ? (
            <div
              style={{ fontSize: 'var(--editor-font-size)' }}
              className="flex-1 min-h-0 overflow-auto hairline-scroll bg-black/20 font-mono leading-relaxed select-text"
            >
              <div className="min-w-[680px] space-y-px">
                {splitRows.map((row, idx) =>
                  row.leftKind === 'hunk' ? (
                    <div
                      key={idx}
                      className="px-3 py-1 bg-white/[0.04] text-[11px] text-[var(--accent)]"
                    >
                      {row.leftText}
                    </div>
                  ) : (
                    <div key={idx} className="grid grid-cols-2 gap-1">
                      <div
                        className={`flex gap-2 px-2 py-0.5 ${
                          row.leftKind === 'del'
                            ? 'bg-error/12 text-[var(--error)]'
                            : row.leftKind === 'empty'
                              ? 'bg-sidebar/30'
                              : 'text-foreground/85'
                        }`}
                      >
                        <span className="w-8 text-right text-muted-foreground/55 select-none shrink-0 tabular-nums">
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
                        <span className="w-8 text-right text-muted-foreground/55 select-none shrink-0 tabular-nums">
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
              className="flex-1 min-h-0 overflow-auto hairline-scroll p-2.5 bg-[var(--background)] font-mono leading-relaxed select-text space-y-2"
            >
              {(() => {
                const rawLines = fileDiffText.split('\n');
                const hunks: { header: string; lines: string[]; fullBlock: string }[] = [];
                let current: { header: string; lines: string[] } | null = null;
                for (const line of rawLines) {
                  if (line.startsWith('@@')) {
                    if (current) {
                      hunks.push({ ...current, fullBlock: [current.header, ...current.lines].join('\n') });
                    }
                    current = { header: line, lines: [] };
                  } else if (current) {
                    current.lines.push(line);
                  }
                }
                if (current) {
                  hunks.push({ ...current, fullBlock: [current.header, ...current.lines].join('\n') });
                }
                if (hunks.length === 0) {
                  return rawLines.map((line, idx) => (
                    <div key={idx} className="px-2 py-0.5 text-foreground/85 whitespace-pre">
                      {line}
                    </div>
                  ));
                }
                return hunks.map((hunk, hIdx) => (
                  <div key={hIdx} className="rounded-xl glass-well overflow-hidden">
                    <div className="px-2.5 py-1 bg-white/[0.04] flex items-center justify-between gap-2 text-[11px] text-[var(--accent)]">
                      <span className="truncate">{hunk.header}</span>
                      <button
                        type="button"
                        onClick={() => void applySingleHunkRevert(hunk.fullBlock)}
                        className="h-5 px-2 rounded-md bg-error/15 hover:bg-error/25 text-[10px] text-[var(--error)] shrink-0"
                      >
                        Revert Hunk
                      </button>
                    </div>
                    <div className="py-1">
                      {hunk.lines.map((line, idx) => {
                        const isAdd = line.startsWith('+') && !line.startsWith('+++');
                        const isDel = line.startsWith('-') && !line.startsWith('---');
                        const cls = isAdd
                          ? 'bg-success/12 text-[var(--success)]'
                          : isDel
                            ? 'bg-error/12 text-[var(--error)]'
                            : 'text-foreground/85';
                        return (
                          <div key={idx} className={`flex gap-3 px-2 py-0.5 ${cls}`}>
                            <span className="w-7 text-right text-muted-foreground/50 select-none shrink-0 tabular-nums">
                              {idx + 1}
                            </span>
                            <span className="whitespace-pre">{line}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ));
              })()}
            </div>
          )}
        </div>
      ) : isBinary ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {activeMedia?.truncated ? (
            <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-[var(--warning)]">
              This file ({formatFileBytes(activeMedia.byteSize)}) exceeds the 64 MB inline preview
              limit.
            </div>
          ) : activeKind === 'pdf' && blobUrl ? (
            <div className="flex-1 min-h-0 bg-[var(--content)] overflow-hidden">
              <iframe
                src={blobUrl}
                title={activeMedia?.name ?? 'PDF Document'}
                className="w-full h-full border-0 bg-white"
              />
            </div>
          ) : activeKind === 'image' && blobUrl ? (
            <div className="flex-1 min-h-0 overflow-auto hairline-scroll bg-[var(--content)] flex items-center justify-center p-6">
              <img
                src={blobUrl}
                alt={activeMedia?.name ?? 'Image preview'}
                style={
                  imageFit
                    ? { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }
                    : { width: `${imageZoomPct}%`, maxWidth: 'none', height: 'auto' }
                }
                className="rounded-lg border border-[var(--card-border)] shadow-lg"
              />
            </div>
          ) : activeKind === 'video' && blobUrl ? (
            <div className="flex-1 min-h-0 overflow-auto bg-[var(--content)] flex items-center justify-center p-6">
              <video
                controls
                src={blobUrl}
                className="max-w-full max-h-full rounded-xl border border-[var(--card-border)] bg-black shadow-xl"
              />
            </div>
          ) : activeKind === 'audio' && blobUrl ? (
            <div className="flex-1 min-h-0 bg-[var(--content)] flex items-center justify-center p-6">
              <div className="w-full max-w-md rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] p-5 space-y-3 text-center">
                <Music size={22} strokeWidth={1.75} className="mx-auto text-[var(--foreground)]" />
                <div className="text-xs font-medium text-[var(--foreground)] truncate">
                  {activeMedia?.name}
                </div>
                <audio controls src={blobUrl} className="w-full" />
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-[var(--muted-foreground)]">
              Binary file preview is not available for{' '}
              <span className="font-mono ml-1 text-[var(--foreground)]">
                {fileBasename(selectedFilePath)}
              </span>
              .
            </div>
          )}

          <div className="h-6 px-2.5 border-t border-card-border/70 bg-sidebar/50 flex items-center justify-between text-[11px] font-mono text-[var(--muted-foreground)] shrink-0">
            <span>{activeMedia?.mimeType ?? activeKind}</span>
            <span>{activeMedia ? formatFileBytes(activeMedia.byteSize) : ''}</span>
          </div>
        </div>
      ) : !activePreview ? (
        <div className="flex-1 min-h-0 flex items-center justify-center text-xs text-[var(--muted-foreground)] gap-2">
          <Loader2 size={13} strokeWidth={2} className="animate-spin" />
          <span className="font-mono">Loading {selectedFilePath}...</span>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
          {cursorInfo.selLen > 0 && !isBinary && activePreview && (
            <div className="px-2.5 py-1.5 bg-white/[0.03] flex items-center gap-1.5 flex-wrap shrink-0">
              <span className="text-[10px] font-mono text-[var(--muted-foreground)] mr-1">
                Selection ({cursorInfo.selLen} chars):
              </span>
              {[
                { label: 'Explain', prefix: 'Explain clearly what this code does' },
                { label: 'Refactor', prefix: 'Refactor this code to be cleaner and safer' },
                { label: 'Fix', prefix: 'Identify and fix any bugs or edge cases' },
                { label: 'Write Tests', prefix: 'Write comprehensive unit tests for this code' },
              ].map((act) => (
                <button
                  key={act.label}
                  type="button"
                  onClick={() => sendSelectionActionToChat(act.label, act.prefix)}
                  className="h-6 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--foreground)] hover:text-[var(--accent)]"
                >
                  {act.label}
                </button>
              ))}
            </div>
          )}

          {ghostSuggestion && (
            <div className="px-3 py-1.5 bg-accent/12 flex items-center justify-between gap-2 text-[11px] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-1.5 py-0.5 rounded bg-accent/20 text-[var(--accent)] font-mono text-[10px] shrink-0">
                  Local AI
                </span>
                <span className="font-mono text-foreground/85 truncate">{ghostSuggestion}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const el = textareaRef.current;
                    if (!el || !activePreview) return;
                    const pos = el.selectionStart;
                    const next = `${activeDraft.slice(0, pos)}${ghostSuggestion}${activeDraft.slice(pos)}`;
                    setEditorDraft(activePreview.path, next);
                    setGhostSuggestion('');
                  }}
                  className="h-5 px-2 rounded-md glass-gem text-[10px] font-medium"
                >
                  Tab Accept
                </button>
                <button
                  type="button"
                  onClick={() => setGhostSuggestion('')}
                  className="h-5 px-1.5 rounded-md glass-pill text-[10px]"
                >
                  Esc
                </button>
              </div>
            </div>
          )}
          {activePreview.truncated && (
            <div className="px-3 py-1.5 bg-warning/15 text-[11px] text-[var(--warning)] shrink-0">
              File exceeds inline text preview limit; editing disabled to prevent truncation.
            </div>
          )}

          {activeKind === 'markdown' && mdViewMode === 'preview' ? (
            <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll bg-transparent px-6 py-5">
              <div className="max-w-3xl mx-auto">
                <MarkdownView content={activeDraft} />
              </div>
            </div>
          ) : activeKind === 'markdown' && mdViewMode === 'split' ? (
            <div className="flex-1 min-h-0 grid grid-cols-2 gap-1 overflow-hidden">
              <textarea
                ref={textareaRef}
                spellCheck={false}
                readOnly={activePreview.truncated || isExternal}
                value={activeDraft}
                style={{ fontSize: 'var(--editor-font-size)' }}
                onChange={(ev) => setEditorDraft(activePreview.path, ev.target.value)}
                onSelect={(ev) => syncSelectionState(ev.currentTarget)}
                onKeyUp={(ev) => syncSelectionState(ev.currentTarget)}
                onClick={(ev) => syncSelectionState(ev.currentTarget)}
                onKeyDown={(ev) => {
                  const mod = ev.ctrlKey || ev.metaKey;
                  if (mod && ev.key.toLowerCase() === 's') {
                    ev.preventDefault();
                    void handleSave();
                  } else if (mod && ev.key.toLowerCase() === 'l') {
                    ev.preventDefault();
                    sendSelectionToChat();
                  } else if (mod && ev.key.toLowerCase() === 'f') {
                    ev.preventDefault();
                    setFindOpen(true);
                    window.setTimeout(() => findInputRef.current?.focus(), 20);
                  }
                }}
                className="min-h-0 w-full h-full p-3 bg-[var(--background)] font-mono text-foreground/90 leading-relaxed focus:outline-none resize-none hairline-scroll overflow-auto"
              />
              <div className="min-h-0 overflow-y-auto hairline-scroll bg-[var(--content)] px-5 py-4">
                <MarkdownView content={activeDraft} />
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex overflow-hidden">
              <div
                ref={gutterRef}
                aria-hidden="true"
                style={{ fontSize: 'var(--editor-font-size)', lineHeight: '1.6' }}
                className="w-12 py-2.5 pr-2.5 pl-1.5 border-r border-[var(--border)] bg-sidebar/40 text-right font-mono select-none overflow-hidden shrink-0 tabular-nums"
              >
                {lines.map((_, idx) => (
                  <div
                    key={idx}
                    className={
                      idx + 1 === cursorInfo.line
                        ? 'text-[var(--accent)] font-medium'
                        : 'text-muted-foreground/55'
                    }
                  >
                    {idx + 1}
                  </div>
                ))}
              </div>

              <div className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
                {highlightedLines && (
                  <pre
                    ref={highlightRef}
                    aria-hidden="true"
                    style={{
                      fontSize: 'var(--editor-font-size)',
                      lineHeight: '1.6',
                      tabSize: 2,
                    }}
                    className="pointer-events-none absolute inset-0 m-0 p-2.5 font-mono whitespace-pre overflow-hidden select-none"
                  >
                    {highlightedLines.map((tokens, lineIdx) => (
                      <div key={lineIdx}>
                        {tokens.length === 0 ? (
                          ' '
                        ) : (
                          tokens.map((tok, tIdx) => (
                            <span key={tIdx} className={tokenClassForKind(tok.kind)}>
                              {tok.text}
                            </span>
                          ))
                        )}
                      </div>
                    ))}
                  </pre>
                )}

                <textarea
                  ref={textareaRef}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  readOnly={activePreview.truncated || isExternal}
                  value={activeDraft}
                  style={{
                    fontSize: 'var(--editor-font-size)',
                    lineHeight: '1.6',
                    tabSize: 2,
                    color: highlightedLines ? 'transparent' : 'var(--foreground)',
                    caretColor: 'var(--accent)',
                  }}
                  onScroll={(ev) => syncScrollPositions(ev.currentTarget)}
                  onChange={(ev) => {
                    setEditorDraft(activePreview.path, ev.target.value);
                    syncSelectionState(ev.currentTarget);
                    triggerLocalGhostAutocomplete(ev.target.value, ev.currentTarget.selectionStart);
                  }}
                  onSelect={(ev) => syncSelectionState(ev.currentTarget)}
                  onKeyUp={(ev) => syncSelectionState(ev.currentTarget)}
                  onClick={(ev) => syncSelectionState(ev.currentTarget)}
                  onKeyDown={(ev) => {
                    const mod = ev.ctrlKey || ev.metaKey;
                    if (mod && ev.key.toLowerCase() === 's') {
                      ev.preventDefault();
                      void handleSave();
                    } else if (mod && ev.key.toLowerCase() === 'f') {
                      ev.preventDefault();
                      setFindOpen(true);
                      setReplaceOpen(false);
                      window.setTimeout(() => findInputRef.current?.focus(), 20);
                    } else if (mod && ev.key.toLowerCase() === 'h') {
                      ev.preventDefault();
                      setFindOpen(true);
                      setReplaceOpen(true);
                      window.setTimeout(() => findInputRef.current?.focus(), 20);
                    } else if (mod && ev.key.toLowerCase() === 'g') {
                      ev.preventDefault();
                      setGotoOpen(true);
                      setGotoDraft(String(cursorInfo.line));
                      window.setTimeout(() => gotoInputRef.current?.select(), 20);
                    } else if (mod && ev.key.toLowerCase() === 'l') {
                      ev.preventDefault();
                      sendSelectionToChat();
                    } else if (ev.key === 'Escape' && ghostSuggestion) {
                      ev.preventDefault();
                      setGhostSuggestion('');
                    } else if (ev.key === 'Tab' && !activePreview.truncated && !isExternal) {
                      ev.preventDefault();
                      const el = ev.currentTarget;
                      const start = el.selectionStart;
                      const end = el.selectionEnd;
                      const insertion = ghostSuggestion || '  ';
                      const next = `${activeDraft.slice(0, start)}${insertion}${activeDraft.slice(end)}`;
                      setEditorDraft(activePreview.path, next);
                      if (ghostSuggestion) setGhostSuggestion('');
                      window.requestAnimationFrame(() => {
                        el.selectionStart = el.selectionEnd = start + insertion.length;
                        syncSelectionState(el);
                      });
                    }
                  }}
                  className="relative z-10 w-full h-full m-0 p-2.5 bg-transparent font-mono focus:outline-none resize-none hairline-scroll whitespace-pre overflow-auto"
                />
              </div>
            </div>
          )}

          <div className="h-6 px-2.5 border-t border-card-border/70 bg-sidebar/50 flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--muted-foreground)] shrink-0">
            <div className="flex items-center gap-3">
              <button
                type="button"
                title="Go to Line (Ctrl+G)"
                onClick={() => {
                  setGotoOpen((o) => !o);
                  setGotoDraft(String(cursorInfo.line));
                }}
                className="hover:text-[var(--foreground)] tabular-nums"
              >
                Ln {cursorInfo.line}, Col {cursorInfo.col}
                {cursorInfo.selLen > 0 ? ` (${cursorInfo.selLen} sel)` : ''}
              </button>
              <span>{lineCount} lines</span>
              <span>{formatFileBytes(activePreview.byteSize)}</span>
              {fileDiags.length > 0 && (
                <span
                  title={fileDiags[0]?.message}
                  className="px-1.5 py-0.5 rounded bg-error/15 text-[var(--error)]"
                >
                  {fileDiags.length} issue{fileDiags.length === 1 ? '' : 's'} (Ln {fileDiags[0]?.line})
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden sm:inline text-muted-foreground/75">{langInfo.label}</span>
              <span className={isDirty ? 'text-[var(--warning)]' : ''}>
                {isExternal
                  ? 'External (read-only)'
                  : activePreview.truncated
                    ? 'Read-only preview'
                    : isDirty
                      ? 'Modified (Ctrl+S)'
                      : 'Saved'}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
