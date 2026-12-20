import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Columns2,
  Eye,
  FileCode2,
  FilePenLine,
  FileText,
  Film,
  FolderTree,
  Image as ImageIcon,
  Loader2,
  Music,
  Paperclip,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  base64ToBlobUrl,
  classifyFileKind,
  fileBasename,
  formatFileBytes,
  isBinaryMediaKind,
  mediaKindBadge,
} from '../../lib/mediaFiles';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { MediaFileKind } from '../../types/domain';
import { MarkdownView } from '../ui/MarkdownView';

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

  const openPanel = useLayoutStore((s) => s.openPanel);

  const [savedContents, setSavedContents] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mdViewMode, setMdViewMode] = useState<'preview' | 'split' | 'source'>('preview');
  const [imageZoomPct, setImageZoomPct] = useState(100);
  const [imageFit, setImageFit] = useState(true);

  const gutterRef = useRef<HTMLDivElement>(null);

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
  }, [selectedFilePath]);

  const activeMedia = selectedFilePath ? mediaPreviews[selectedFilePath] ?? null : null;
  const activeKind: MediaFileKind = activeMedia?.kind ?? (selectedFilePath ? classifyFileKind(selectedFilePath) : 'text');
  const isExternal = activeMedia?.isExternal ?? false;
  const isBinary = isBinaryMediaKind(activeKind);

  const activePreview =
    !isBinary && selectedFilePath && filePreview && filePreview.path === selectedFilePath
      ? filePreview
      : !isBinary && selectedFilePath && activeMedia?.textContent !== undefined && activeMedia.textContent !== null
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

  const lineCount = useMemo(
    () => Math.max(1, activeDraft.split('\n').length),
    [activeDraft]
  );

  const lineNumbers = useMemo(() => {
    const nums: string[] = new Array(lineCount);
    for (let i = 0; i < lineCount; i += 1) {
      nums[i] = String(i + 1);
    }
    return nums.join('\n');
  }, [lineCount]);

  /*
      Create an object Blob URL for active binary previews (PDF, image, video,
      audio) and revoke it cleanly when switching files or unmounting.
  */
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

  const handleSave = async () => {
    if (!activePreview || isExternal || !isDirty || saving || activePreview.truncated) return;
    setSaving(true);
    const ok = await saveWorkspaceFile(activePreview.path, activeDraft);
    if (ok) {
      setSavedContents((prev) => ({ ...prev, [activePreview.path]: activeDraft }));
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

  if (openFilePaths.length === 0 || !selectedFilePath) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center bg-[var(--background)] p-6">
        <div className="w-full max-w-sm rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] p-6 text-center space-y-3">
          <FilePenLine
            size={20}
            strokeWidth={1.75}
            className="mx-auto text-[var(--muted-foreground)]"
          />
          <div className="text-xs font-medium text-[var(--foreground)]">
            Editor &amp; Media Preview
          </div>
          <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
            Open any code file, Markdown doc (.md), PDF (.pdf), image, video, or audio from Files
            or by clicking an attached file on a Canvas node.
          </p>
          <button
            type="button"
            onClick={() => openPanel('files')}
            className="h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] inline-flex items-center gap-1.5 transition-colors"
          >
            <FolderTree size={13} strokeWidth={1.75} />
            <span>Open Files Explorer</span>
          </button>
        </div>
      </div>
    );
  }

  const isLoading = loadingMediaPath === selectedFilePath && !activePreview && !activeMedia;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--background)] overflow-hidden">
      <div className="h-8 px-1.5 border-b border-[var(--border)] bg-[var(--sidebar)] chrome-bar flex items-center gap-1 overflow-x-auto whitespace-nowrap hairline-scroll shrink-0">
        {openFilePaths.map((path) => {
          const active = path === selectedFilePath;
          const dirty = isTabDirty(path);
          const tabKind = mediaPreviews[path]?.kind ?? classifyFileKind(path);
          return (
            <div
              key={path}
              title={path}
              onClick={() => void openMediaOrFile(path, false)}
              className={`h-6 pl-2 pr-1 rounded-md text-xs flex items-center gap-1.5 cursor-pointer transition-all shrink-0 ${
                active
                  ? 'bg-[var(--card)] text-[var(--foreground)] font-medium border border-[var(--card-border)] tab-elevated'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)]/70 border border-transparent'
              }`}
            >
              <MediaTabIcon kind={tabKind} />
              <span className="font-mono max-w-[150px] truncate">{fileBasename(path)}</span>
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

      <div className="h-8 px-2.5 border-b border-[var(--border)] bg-[var(--sidebar)]/70 chrome-bar flex items-center justify-between gap-2 shrink-0">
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
              className="flex-1 min-w-0 h-6 px-1.5 rounded bg-[var(--background)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--muted-foreground)]"
            />
            <button
              type="button"
              title="Confirm rename"
              onClick={() => void handleRenameSubmit()}
              className="h-6 w-6 rounded-md bg-[var(--foreground)] text-[var(--background)] flex items-center justify-center shrink-0"
            >
              <Check size={11} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Cancel rename"
              onClick={() => {
                setRenaming(false);
                setRenameDraft(activePreview.path);
              }}
              className="h-6 w-6 rounded-md border border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center shrink-0"
            >
              <X size={11} strokeWidth={1.75} />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 min-w-0 text-xs font-mono text-[var(--muted-foreground)]">
            <span className="px-1.5 py-0.5 rounded bg-[var(--card)] border border-[var(--border)] text-[10px] text-[var(--foreground)]/80 shrink-0">
              {mediaKindBadge(activeKind)}
            </span>
            {isExternal && (
              <span className="px-1.5 py-0.5 rounded bg-[var(--card)] border border-[var(--border)] text-[10px] text-[var(--muted-foreground)] shrink-0">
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
            {activeKind === 'markdown' && (
              <div className="flex items-center rounded-md border border-[var(--card-border)] bg-[var(--background)] p-0.5 mr-1">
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
              <div className="flex items-center gap-0.5 mr-1">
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
                  className="h-6 px-2 rounded-md bg-[var(--foreground)] text-[var(--background)] text-xs font-medium flex items-center gap-1 disabled:opacity-40"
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
              title="Tag / attach file to selected Canvas node(s)"
              onClick={() => attachFileToSelectedNode(selectedFilePath)}
              className="h-6 px-2 rounded-md bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] flex items-center gap-1 transition-colors"
            >
              <Paperclip size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
              <span>Attach</span>
            </button>

            {!isExternal && (
              <button
                type="button"
                title="Delete file"
                onClick={() => setConfirmDelete((c) => !c)}
                className={`h-6 w-6 rounded-md flex items-center justify-center transition-colors ${
                  confirmDelete
                    ? 'bg-[var(--error)]/15 text-[var(--error)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--card)]'
                }`}
              >
                <Trash2 size={11} strokeWidth={1.75} />
              </button>
            )}
          </div>
        )}
      </div>

      {confirmDelete && !isExternal && (
        <div className="px-2.5 py-2 border-b border-[var(--error)]/35 bg-[var(--error)]/10 flex items-center justify-between gap-2 text-xs shrink-0">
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

          <div className="h-6 px-2.5 border-t border-[var(--card-border)]/70 bg-[var(--sidebar)]/50 flex items-center justify-between text-[11px] font-mono text-[var(--muted-foreground)] shrink-0">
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
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {activePreview.truncated && (
            <div className="px-2.5 py-1 bg-[var(--warning)]/15 border-b border-[var(--warning)]/30 text-[11px] text-[var(--warning)] shrink-0">
              File exceeds inline text preview limit; editing disabled to prevent truncation.
            </div>
          )}

          {activeKind === 'markdown' && mdViewMode === 'preview' ? (
            <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll bg-[var(--background)] px-6 py-5">
              <div className="max-w-3xl mx-auto">
                <MarkdownView content={activeDraft} />
              </div>
            </div>
          ) : activeKind === 'markdown' && mdViewMode === 'split' ? (
            <div className="flex-1 min-h-0 grid grid-cols-2 divide-x divide-[var(--border)] overflow-hidden">
              <textarea
                spellCheck={false}
                readOnly={activePreview.truncated || isExternal}
                value={activeDraft}
                style={{ fontSize: 'var(--editor-font-size)' }}
                onChange={(ev) => setEditorDraft(activePreview.path, ev.target.value)}
                onKeyDown={(ev) => {
                  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
                    ev.preventDefault();
                    void handleSave();
                  }
                }}
                className="min-h-0 w-full h-full p-3 bg-[var(--background)] font-mono text-[var(--foreground)]/90 leading-relaxed focus:outline-none resize-none hairline-scroll overflow-auto"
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
                style={{ fontSize: 'var(--editor-font-size)' }}
                className="w-12 py-2.5 pr-2.5 pl-1.5 border-r border-[var(--border)] bg-[var(--sidebar)]/40 text-right font-mono leading-relaxed text-[var(--muted-foreground)]/60 select-none overflow-hidden shrink-0 whitespace-pre"
              >
                {lineNumbers}
              </div>
              <textarea
                spellCheck={false}
                readOnly={activePreview.truncated || isExternal}
                value={activeDraft}
                style={{ fontSize: 'var(--editor-font-size)' }}
                onScroll={(ev) => {
                  if (gutterRef.current) {
                    gutterRef.current.scrollTop = ev.currentTarget.scrollTop;
                  }
                }}
                onChange={(ev) => setEditorDraft(activePreview.path, ev.target.value)}
                onKeyDown={(ev) => {
                  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
                    ev.preventDefault();
                    void handleSave();
                  } else if (ev.key === 'Tab' && !activePreview.truncated && !isExternal) {
                    ev.preventDefault();
                    const el = ev.currentTarget;
                    const start = el.selectionStart;
                    const end = el.selectionEnd;
                    const next = `${activeDraft.slice(0, start)}  ${activeDraft.slice(end)}`;
                    setEditorDraft(activePreview.path, next);
                    window.requestAnimationFrame(() => {
                      el.selectionStart = el.selectionEnd = start + 2;
                    });
                  }
                }}
                className="flex-1 min-h-0 w-full p-2.5 bg-[var(--background)] font-mono text-[var(--foreground)]/90 leading-relaxed focus:outline-none resize-none hairline-scroll whitespace-pre overflow-auto"
              />
            </div>
          )}

          <div className="h-6 px-2.5 border-t border-[var(--card-border)]/70 bg-[var(--sidebar)]/50 flex items-center justify-between text-[11px] font-mono text-[var(--muted-foreground)] shrink-0">
            <div className="flex items-center gap-3">
              <span>{lineCount} lines</span>
              <span>{formatFileBytes(activePreview.byteSize)}</span>
            </div>
            <span className={isDirty ? 'text-[var(--warning)]' : ''}>
              {isExternal
                ? 'External preview (read-only)'
                : activePreview.truncated
                  ? 'Read-only preview'
                  : isDirty
                    ? 'Modified (Ctrl+S to save)'
                    : 'Saved'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
