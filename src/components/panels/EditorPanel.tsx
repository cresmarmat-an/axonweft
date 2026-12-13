import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FileCode2,
  FilePenLine,
  FolderTree,
  Loader2,
  Paperclip,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fileBasename(relPath: string): string {
  const parts = relPath.split('/');
  return parts[parts.length - 1] ?? relPath;
}

export function EditorPanel() {
  const openFilePaths = useWorkspaceStore((s) => s.openFilePaths);
  const selectedFilePath = useWorkspaceStore((s) => s.selectedFilePath);
  const filePreview = useWorkspaceStore((s) => s.filePreview);
  const editorDrafts = useWorkspaceStore((s) => s.editorDrafts);
  const selectFile = useWorkspaceStore((s) => s.selectFile);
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
  }, [selectedFilePath]);

  const activePreview =
    selectedFilePath && filePreview && filePreview.path === selectedFilePath
      ? filePreview
      : null;

  const activeDraft = activePreview
    ? editorDrafts[activePreview.path] ?? activePreview.content
    : '';

  const isDirty = Boolean(activePreview && activeDraft !== activePreview.content);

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

  const handleSave = async () => {
    if (!activePreview || !isDirty || saving || activePreview.truncated) return;
    setSaving(true);
    const ok = await saveWorkspaceFile(activePreview.path, activeDraft);
    if (ok) {
      setSavedContents((prev) => ({ ...prev, [activePreview.path]: activeDraft }));
    }
    setSaving(false);
  };

  const handleRenameSubmit = async () => {
    if (!activePreview) return;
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
            No file open in Editor
          </div>
          <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
            Click any file in the Files panel to open, edit, and save it here with Ctrl+S.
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

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--background)] overflow-hidden">
      <div className="h-8 px-1.5 border-b border-[var(--border)] bg-[var(--sidebar)] flex items-center gap-1 overflow-x-auto whitespace-nowrap hairline-scroll shrink-0">
        {openFilePaths.map((path) => {
          const active = path === selectedFilePath;
          const dirty = isTabDirty(path);
          return (
            <div
              key={path}
              title={path}
              onClick={() => void selectFile(path, false)}
              className={`h-6 pl-2 pr-1 rounded-md text-xs flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 ${
                active
                  ? 'bg-[var(--card)] text-[var(--foreground)] font-medium border border-[var(--card-border)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)]/70 border border-transparent'
              }`}
            >
              <FileCode2 size={11} strokeWidth={1.75} className="opacity-80 shrink-0" />
              <span className="font-mono max-w-[140px] truncate">{fileBasename(path)}</span>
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

      <div className="h-8 px-2.5 border-b border-[var(--border)] bg-[var(--sidebar)]/60 flex items-center justify-between gap-2 shrink-0">
        {renaming && activePreview ? (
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

        {activePreview && !renaming && (
          <div className="flex items-center gap-1 shrink-0">
            {isDirty && (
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
            <button
              type="button"
              title="Attach file to selected Canvas node(s)"
              onClick={() => attachFileToSelectedNode(activePreview.path)}
              className="h-6 px-2 rounded-md bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] flex items-center gap-1 transition-colors"
            >
              <Paperclip size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
              <span>Attach</span>
            </button>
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
          </div>
        )}
      </div>

      {confirmDelete && activePreview && (
        <div className="px-2.5 py-2 border-b border-[var(--error)]/35 bg-[var(--error)]/10 flex items-center justify-between gap-2 text-xs shrink-0">
          <span className="truncate text-[var(--foreground)]">
            Delete file <span className="font-mono text-[var(--error)]">{activePreview.path}</span>?
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={async () => {
                const target = activePreview.path;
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

      {!activePreview ? (
        <div className="flex-1 min-h-0 flex items-center justify-center text-xs text-[var(--muted-foreground)] gap-2">
          <Loader2 size={13} strokeWidth={2} className="animate-spin" />
          <span className="font-mono">Loading {selectedFilePath}...</span>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {activePreview.truncated && (
            <div className="px-2.5 py-1 bg-[var(--warning)]/15 border-b border-[var(--warning)]/30 text-[11px] text-[var(--warning)] shrink-0">
              File exceeds 512 KB preview limit; editing disabled to prevent truncation.
            </div>
          )}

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
              readOnly={activePreview.truncated}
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
                } else if (ev.key === 'Tab' && !activePreview.truncated) {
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

          <div className="h-6 px-2.5 border-t border-[var(--card-border)]/70 bg-[var(--sidebar)]/50 flex items-center justify-between text-[11px] font-mono text-[var(--muted-foreground)] shrink-0">
            <div className="flex items-center gap-3">
              <span>{lineCount} lines</span>
              <span>{formatBytes(activePreview.byteSize)}</span>
            </div>
            <span className={isDirty ? 'text-[var(--warning)]' : ''}>
              {activePreview.truncated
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
