import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FileCode2,
  FilePenLine,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Loader2,
  Maximize2,
  Minus,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { handleHorizontalWheel } from '../../lib/horizontalScroll';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { FileEntry, GitBranchInfo, GitFileChange } from '../../types/domain';

interface TreeNode {
  path: string;
  name: string;
  isDir: boolean;
  isAxonweft: boolean;
  children: TreeNode[];
}

interface ExplorerMenuState {
  x: number;
  y: number;
  target: TreeNode | null;
}

function buildFileTree(entries: FileEntry[]): TreeNode[] {
  const rootNodes: TreeNode[] = [];
  const map = new Map<string, TreeNode>();

  const ensureNode = (path: string, isDir: boolean, isAxonweft: boolean): TreeNode => {
    const existing = map.get(path);
    if (existing) {
      if (isDir) existing.isDir = true;
      return existing;
    }
    const parts = path.split('/');
    const name = parts[parts.length - 1] ?? path;
    const node: TreeNode = {
      path,
      name,
      isDir,
      isAxonweft: isAxonweft || path === '.axonweft' || path.startsWith('.axonweft/'),
      children: [],
    };
    map.set(path, node);

    if (parts.length === 1) {
      rootNodes.push(node);
    } else {
      const parentPath = parts.slice(0, -1).join('/');
      const parent = ensureNode(parentPath, true, node.isAxonweft);
      parent.children.push(node);
    }
    return node;
  };

  for (const entry of entries) {
    if (
      entry.isAxonweft ||
      entry.path === '.axonweft' ||
      entry.path.startsWith('.axonweft/')
    ) {
      continue;
    }
    ensureNode(entry.path, entry.isDir, false);
  }

  const sortTree = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) {
      if (n.children.length > 0) sortTree(n.children);
    }
  };

  sortTree(rootNodes);
  return rootNodes;
}

function gitBadgeStyle(status: string): string {
  if (status === 'D') return 'text-[var(--error)]';
  if (status === 'A' || status === '??') return 'text-[var(--success)]';
  return 'text-[var(--warning)]';
}

function fileIconTone(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'text-sky-400';
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.mjs')) {
    return 'text-amber-400';
  }
  if (lower.endsWith('.rs')) return 'text-orange-400';
  if (
    lower.endsWith('.json') ||
    lower.endsWith('.toml') ||
    lower.endsWith('.yaml') ||
    lower.endsWith('.yml')
  ) {
    return 'text-emerald-400';
  }
  if (lower.endsWith('.md') || lower.endsWith('.mdx')) return 'text-violet-400';
  if (lower.endsWith('.css') || lower.endsWith('.scss') || lower.endsWith('.html')) {
    return 'text-indigo-400';
  }
  return 'text-[var(--muted-foreground)]';
}

function parentDirOf(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx >= 0 ? relPath.slice(0, idx) : '';
}

function ancestorDirs(dirPath: string): string[] {
  if (!dirPath) return [];
  const parts = dirPath.split('/');
  const out: string[] = [];
  for (let i = 1; i <= parts.length; i += 1) {
    out.push(parts.slice(0, i).join('/'));
  }
  return out;
}

export function computeVirtualWindow(
  totalRows: number,
  scrollTop: number,
  viewportHeight: number,
  rowHeight = 26,
  overscan = 16
): { start: number; end: number; topPad: number; bottomPad: number } {
  const safeHeight = Math.max(viewportHeight, 320);
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const visibleCount = Math.ceil(safeHeight / rowHeight) + overscan * 2;
  const end = Math.min(totalRows, start + visibleCount);
  return {
    start,
    end,
    topPad: start * rowHeight,
    bottomPad: Math.max(0, (totalRows - end) * rowHeight),
  };
}

function flattenVisibleTree(
  nodes: TreeNode[],
  collapsedDirs: Set<string>,
  depth = 0,
  out: { node: TreeNode; depth: number }[] = []
): { node: TreeNode; depth: number }[] {
  for (const node of nodes) {
    out.push({ node, depth });
    if (node.isDir && !collapsedDirs.has(node.path) && node.children.length > 0) {
      flattenVisibleTree(node.children, collapsedDirs, depth + 1, out);
    }
  }
  return out;
}

export function FilesPanel() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const files = useWorkspaceStore((s) => s.files);
  const scopePath = useWorkspaceStore((s) => s.config?.scopePath ?? null);
  const fileFilter = useWorkspaceStore((s) => s.fileFilter);
  const selectedFilePath = useWorkspaceStore((s) => s.selectedFilePath);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const selectedGitDiff = useWorkspaceStore((s) => s.selectedGitDiff);
  const searchQuery = useWorkspaceStore((s) => s.searchQuery);
  const searchResults = useWorkspaceStore((s) => s.searchResults);
  const searchingFiles = useWorkspaceStore((s) => s.searchingFiles);
  const chatSessions = useWorkspaceStore((s) => s.chatSessions);
  const activeChatSessionId = useWorkspaceStore((s) => s.activeChatSessionId);
  const setFileFilter = useWorkspaceStore((s) => s.setFileFilter);
  const refreshFiles = useWorkspaceStore((s) => s.refreshFiles);
  const refreshGitStatus = useWorkspaceStore((s) => s.refreshGitStatus);
  const inspectGitDiff = useWorkspaceStore((s) => s.inspectGitDiff);
  const discardGitFile = useWorkspaceStore((s) => s.discardGitFile);
  const gitStageFile = useWorkspaceStore((s) => s.gitStageFile);
  const gitUnstageFile = useWorkspaceStore((s) => s.gitUnstageFile);
  const gitStageAll = useWorkspaceStore((s) => s.gitStageAll);
  const gitCommit = useWorkspaceStore((s) => s.gitCommit);
  const selectFile = useWorkspaceStore((s) => s.selectFile);
  const createWorkspaceFile = useWorkspaceStore((s) => s.createWorkspaceFile);
  const createWorkspaceDir = useWorkspaceStore((s) => s.createWorkspaceDir);
  const renameWorkspaceFile = useWorkspaceStore((s) => s.renameWorkspaceFile);
  const renameWorkspaceDir = useWorkspaceStore((s) => s.renameWorkspaceDir);
  const duplicateWorkspaceFile = useWorkspaceStore((s) => s.duplicateWorkspaceFile);
  const deleteWorkspaceFile = useWorkspaceStore((s) => s.deleteWorkspaceFile);
  const deleteWorkspaceDir = useWorkspaceStore((s) => s.deleteWorkspaceDir);
  const toggleSessionFileTag = useWorkspaceStore((s) => s.toggleSessionFileTag);
  const runWorkspaceSearch = useWorkspaceStore((s) => s.runWorkspaceSearch);
  const attachFileToSelectedNode = useWorkspaceStore((s) => s.attachFileToSelectedNode);
  const setFullDiffPayload = useWorkspaceStore((s) => s.setFullDiffPayload);
  const requestComposerDraft = useWorkspaceStore((s) => s.requestComposerDraft);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const [tab, setTab] = useState<'explorer' | 'search' | 'changes'>('explorer');
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [inlineCreate, setInlineCreate] = useState<{
    parentDir: string;
    kind: 'file' | 'dir';
  } | null>(null);
  const [inlineCreateName, setInlineCreateName] = useState('');
  const [renamingItem, setRenamingItem] = useState<{ path: string; isDir: boolean } | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<{ path: string; isDir: boolean } | null>(
    null
  );
  const [contextMenu, setContextMenu] = useState<ExplorerMenuState | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [committing, setCommitting] = useState(false);
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [newBranchDraft, setNewBranchDraft] = useState('');
  const [prPanelOpen, setPrPanelOpen] = useState(false);
  const [prTitleDraft, setPrTitleDraft] = useState('');
  const [prBodyDraft, setPrBodyDraft] = useState('');
  const [prReviewRef, setPrReviewRef] = useState('');
  const [prBusy, setPrBusy] = useState(false);
  const [treeScrollTop, setTreeScrollTop] = useState(0);
  const [treeViewportH, setTreeViewportH] = useState(540);
  const explorerScrollRef = useRef<HTMLDivElement>(null);

  const loadBranches = async () => {
    if (!rootPath) return;
    try {
      const list = await tauriApi.gitListBranches(rootPath);
      setBranches(list);
    } catch {
      /* ignore */
    }
  };

  const menuRef = useRef<HTMLDivElement>(null);
  const cancelRenameRef = useRef(false);
  const renameBusyRef = useRef(false);
  const createBusyRef = useRef(false);

  useEffect(() => {
    const onOpenSearch = () => setTab('search');
    const onOpenChanges = () => {
      setTab('changes');
      void refreshGitStatus();
    };
    window.addEventListener('axonweft-focus-file-search', onOpenSearch);
    window.addEventListener('axonweft-focus-git-changes', onOpenChanges);
    return () => {
      window.removeEventListener('axonweft-focus-file-search', onOpenSearch);
      window.removeEventListener('axonweft-focus-git-changes', onOpenChanges);
    };
  }, [refreshGitStatus]);

  useEffect(() => {
    if (!contextMenu) return;
    useWorkspaceStore.getState().pushOverlayBlock();
    const onDown = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        setContextMenu(null);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      useWorkspaceStore.getState().popOverlayBlock();
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [Boolean(contextMenu)]);

  const activeSession = useMemo(
    () => chatSessions.find((s) => s.id === activeChatSessionId) ?? chatSessions[0],
    [chatSessions, activeChatSessionId]
  );
  const taggedFileSet = useMemo(
    () => new Set(activeSession?.taggedFiles ?? []),
    [activeSession?.taggedFiles]
  );

  const gitChangeMap = useMemo(() => {
    const map = new Map<string, GitFileChange>();
    for (const c of gitStatus?.changes ?? []) {
      map.set(c.path, c);
    }
    return map;
  }, [gitStatus]);

  const changesCount = gitStatus?.changes.length ?? 0;

  const scopedFiles = useMemo(() => {
    const scope = scopePath?.trim().replace(/^\/+|\/+$/g, '');
    if (!scope) return files;
    return files.filter((f) => f.path === scope || f.path.startsWith(`${scope}/`));
  }, [files, scopePath]);

  const tree = useMemo(() => buildFileTree(scopedFiles), [scopedFiles]);
  const flatVisibleRows = useMemo(
    () => flattenVisibleTree(tree, collapsedDirs),
    [tree, collapsedDirs]
  );
  const useVirtualizedTree = flatVisibleRows.length > 180 && !inlineCreate && !renamingItem;
  const virtualWin = useMemo(
    () => computeVirtualWindow(flatVisibleRows.length, treeScrollTop, treeViewportH, 26, 18),
    [flatVisibleRows.length, treeScrollTop, treeViewportH]
  );

  const allDirPaths = useMemo(() => {
    const dirs: string[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (n.isDir) {
          dirs.push(n.path);
          walk(n.children);
        }
      }
    };
    walk(tree);
    return dirs;
  }, [tree]);

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const expandDirPath = (dirPath: string) => {
    if (!dirPath) return;
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      for (const anc of ancestorDirs(dirPath)) {
        next.delete(anc);
      }
      return next;
    });
  };

  const beginInlineCreate = (parentDir: string, kind: 'file' | 'dir') => {
    setContextMenu(null);
    setRenamingItem(null);
    if (parentDir) expandDirPath(parentDir);
    setInlineCreate({ parentDir, kind });
    setInlineCreateName('');
  };

  const commitInlineCreate = async () => {
    if (!inlineCreate || createBusyRef.current) return;
    const cleaned = inlineCreateName
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');
    if (!cleaned) {
      setInlineCreate(null);
      return;
    }
    createBusyRef.current = true;
    const targetPath = inlineCreate.parentDir ? `${inlineCreate.parentDir}/${cleaned}` : cleaned;
    const kind = inlineCreate.kind;
    try {
      const ok =
        kind === 'file'
          ? await createWorkspaceFile(targetPath)
          : await createWorkspaceDir(targetPath);
      if (ok) {
        if (kind === 'dir') {
          expandDirPath(targetPath);
        }
        setInlineCreateName('');
        setInlineCreate(null);
      }
    } finally {
      createBusyRef.current = false;
    }
  };

  const beginRename = (path: string, isDir: boolean, currentName: string) => {
    cancelRenameRef.current = false;
    renameBusyRef.current = false;
    setContextMenu(null);
    setInlineCreate(null);
    setRenamingItem({ path, isDir });
    setRenameDraft(currentName);
  };

  const commitRename = async () => {
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false;
      setRenamingItem(null);
      return;
    }
    if (!renamingItem || renameBusyRef.current) return;
    const cleaned = renameDraft
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');
    if (!cleaned) {
      setRenamingItem(null);
      return;
    }
    const parent = parentDirOf(renamingItem.path);
    const nextPath = cleaned.includes('/')
      ? cleaned
      : parent
        ? `${parent}/${cleaned}`
        : cleaned;
    if (nextPath === renamingItem.path) {
      setRenamingItem(null);
      return;
    }
    renameBusyRef.current = true;
    const item = renamingItem;
    setRenamingItem(null);
    try {
      const ok = item.isDir
        ? await renameWorkspaceDir(item.path, nextPath)
        : await renameWorkspaceFile(item.path, nextPath);
      if (ok) {
        setRenameDraft('');
      }
    } finally {
      renameBusyRef.current = false;
    }
  };

  const openMenuAt = (ev: React.MouseEvent, target: TreeNode | null) => {
    ev.preventDefault();
    ev.stopPropagation();
    const menuWidth = 212;
    const menuHeight = target?.isDir ? 210 : target ? 290 : 165;
    setContextMenu({
      x: Math.max(8, Math.min(ev.clientX, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(ev.clientY, window.innerHeight - menuHeight - 8)),
      target,
    });
  };

  const isFiltering = fileFilter.trim().length > 0;
  const allCollapsed = allDirPaths.length > 0 && collapsedDirs.size >= allDirPaths.length;

  const renderInlineCreateRow = (depth: number) => {
    if (!inlineCreate) return null;
    const isFile = inlineCreate.kind === 'file';
    return (
      <div
        style={{ paddingLeft: `${(isFile ? 20 : 8) + depth * 12}px` }}
        className="pr-1.5 py-1 flex items-center gap-1.5"
      >
        {isFile ? (
          <FilePlus2 size={12} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
        ) : (
          <FolderPlus size={12} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
        )}
        <input
          autoFocus
          type="text"
          value={inlineCreateName}
          onChange={(ev) => setInlineCreateName(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              void commitInlineCreate();
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              setInlineCreate(null);
            }
          }}
          placeholder={
            isFile
              ? inlineCreate.parentDir
                ? `New file in ${inlineCreate.parentDir}...`
                : 'New file (e.g. src/app.ts)...'
              : inlineCreate.parentDir
                ? `New folder in ${inlineCreate.parentDir}...`
                : 'New folder (e.g. src/utils)...'
          }
          className="flex-1 min-w-0 h-6 px-2 rounded-md glass-well shadow-[0_0_12px_-3px_var(--accent)] font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
        />
        <button
          type="button"
          title="Create"
          onClick={() => void commitInlineCreate()}
          className="h-6 w-6 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] flex items-center justify-center shrink-0"
        >
          <Check size={11} strokeWidth={2} />
        </button>
        <button
          type="button"
          title="Cancel"
          onClick={() => setInlineCreate(null)}
          className="h-6 w-6 rounded-md border border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center shrink-0"
        >
          <X size={11} strokeWidth={1.75} />
        </button>
      </div>
    );
  };

  const renderNodes = (nodes: TreeNode[], depth: number) =>
    nodes.map((node) => {
      const isRenaming = renamingItem?.path === node.path;

      if (node.isDir) {
        const isOpen = isFiltering || !collapsedDirs.has(node.path);
        const creatingInsideHere = inlineCreate?.parentDir === node.path;

        return (
          <div key={node.path}>
            <div
              onContextMenu={(ev) => openMenuAt(ev, node)}
              style={{ paddingLeft: `${6 + depth * 12}px` }}
              className={`group w-full pr-1 py-0.5 rounded-md text-xs flex items-center gap-1 transition-colors ${
                creatingInsideHere
                  ? 'bg-card/70 text-[var(--foreground)]'
                  : 'text-foreground/85 hover:bg-[var(--background)]'
              }`}
            >
              {isRenaming ? (
                <div className="flex-1 min-w-0 flex items-center gap-1 py-0.5">
                  <FolderOpen
                    size={12}
                    strokeWidth={1.75}
                    className="shrink-0 text-[var(--accent)]"
                  />
                  <input
                    autoFocus
                    type="text"
                    value={renameDraft}
                    onFocus={(ev) => ev.currentTarget.select()}
                    onChange={(ev) => setRenameDraft(ev.target.value)}
                    onBlur={() => void commitRename()}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter') {
                        ev.preventDefault();
                        void commitRename();
                      } else if (ev.key === 'Escape') {
                        ev.preventDefault();
                        cancelRenameRef.current = true;
                        setRenamingItem(null);
                      }
                    }}
                    className="flex-1 min-w-0 h-5 px-1.5 rounded-md glass-well shadow-[0_0_12px_-3px_var(--accent)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
                  />
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => toggleDir(node.path)}
                    className="flex-1 min-w-0 py-0.5 text-left flex items-center gap-1"
                  >
                    {isOpen ? (
                      <ChevronDown
                        size={12}
                        strokeWidth={1.75}
                        className="text-[var(--muted-foreground)] shrink-0"
                      />
                    ) : (
                      <ChevronRight
                        size={12}
                        strokeWidth={1.75}
                        className="text-[var(--muted-foreground)] shrink-0"
                      />
                    )}
                    {isOpen ? (
                      <FolderOpen
                        size={12}
                        strokeWidth={1.75}
                        className="shrink-0 text-[var(--muted-foreground)]"
                      />
                    ) : (
                      <Folder
                        size={12}
                        strokeWidth={1.75}
                        className="shrink-0 text-[var(--muted-foreground)]"
                      />
                    )}
                    <span className="truncate font-mono">{node.name}</span>
                  </button>
                  <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 transition-opacity shrink-0">
                    <button
                      type="button"
                      title={`New file inside ${node.path}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        beginInlineCreate(node.path, 'file');
                      }}
                      className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                    >
                      <FilePlus2 size={10} strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      title={`New folder inside ${node.path}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        beginInlineCreate(node.path, 'dir');
                      }}
                      className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                    >
                      <FolderPlus size={10} strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      title={`Rename folder ${node.path}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        beginRename(node.path, true, node.name);
                      }}
                      className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                    >
                      <Pencil size={10} strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      title={`Delete folder ${node.path}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setConfirmDelete({ path: node.path, isDir: true });
                      }}
                      className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--card)]"
                    >
                      <Trash2 size={10} strokeWidth={1.75} />
                    </button>
                  </div>
                </>
              )}
            </div>
            {isOpen && (node.children.length > 0 || creatingInsideHere) && (
              <div className="relative">
                <div
                  style={{ left: `${11 + depth * 12}px` }}
                  className="pointer-events-none absolute top-0 bottom-1 w-px bg-border/70"
                />
                {creatingInsideHere && renderInlineCreateRow(depth + 1)}
                {renderNodes(node.children, depth + 1)}
              </div>
            )}
          </div>
        );
      }

      const isSelected = node.path === selectedFilePath;
      const isTaggedInChat = taggedFileSet.has(node.path);
      const change = gitChangeMap.get(node.path);

      return (
        <div
          key={node.path}
          draggable={!isRenaming}
          onDragStart={(ev) => {
            if (isRenaming) return;
            ev.dataTransfer.setData(
              'application/x-axonweft-item',
              JSON.stringify({ kind: 'file', path: node.path, name: node.name })
            );
            ev.dataTransfer.effectAllowed = 'copy';
          }}
          onContextMenu={(ev) => openMenuAt(ev, node)}
          style={{ paddingLeft: `${20 + depth * 12}px` }}
          className={`group w-full pr-1 py-0.5 rounded-md text-xs flex items-center gap-1 transition-colors ${
            isSelected
              ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
              : 'text-foreground/80 hover:bg-[var(--background)]'
          }`}
        >
          {isRenaming ? (
            <div className="flex-1 min-w-0 flex items-center gap-1.5 py-0.5">
              <FileCode2
                size={12}
                strokeWidth={1.75}
                className={`shrink-0 ${fileIconTone(node.name)}`}
              />
              <input
                autoFocus
                type="text"
                value={renameDraft}
                onFocus={(ev) => {
                  const dot = renameDraft.lastIndexOf('.');
                  if (dot > 0) ev.currentTarget.setSelectionRange(0, dot);
                  else ev.currentTarget.select();
                }}
                onChange={(ev) => setRenameDraft(ev.target.value)}
                onBlur={() => void commitRename()}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter') {
                    ev.preventDefault();
                    void commitRename();
                  } else if (ev.key === 'Escape') {
                    ev.preventDefault();
                    cancelRenameRef.current = true;
                    setRenamingItem(null);
                  }
                }}
                className="flex-1 min-w-0 h-5 px-1.5 rounded-md glass-well shadow-[0_0_12px_-3px_var(--accent)] font-mono text-xs text-[var(--foreground)] focus:outline-none"
              />
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void selectFile(node.path, true)}
                title={`Open ${node.path} in Editor`}
                className="flex-1 min-w-0 py-0.5 text-left flex items-center gap-1.5"
              >
                <FileCode2
                  size={12}
                  strokeWidth={1.75}
                  className={`shrink-0 ${fileIconTone(node.name)}`}
                />
                <span className="truncate font-mono flex-1">{node.name}</span>
                {change && (
                  <span className={`font-mono text-[10px] shrink-0 ${gitBadgeStyle(change.code)}`}>
                    {change.code}
                  </span>
                )}
              </button>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  title={
                    isTaggedInChat
                      ? `Untag ${node.path} from active Chat session`
                      : `Tag ${node.path} in active Chat session`
                  }
                  onClick={(ev) => {
                    ev.stopPropagation();
                    toggleSessionFileTag(node.path);
                  }}
                  className={`h-5 w-5 rounded flex items-center justify-center hover:bg-[var(--card)] transition-opacity ${
                    isTaggedInChat
                      ? 'opacity-100 text-[var(--warning)]'
                      : 'opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <AtSign size={10} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  title={`Attach ${node.path} to selected Canvas node(s)`}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    attachFileToSelectedNode(node.path);
                  }}
                  className="opacity-0 group-hover:opacity-100 h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-opacity"
                >
                  <Paperclip size={10} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  title={`Rename ${node.path}`}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    beginRename(node.path, false, node.name);
                  }}
                  className="opacity-0 group-hover:opacity-100 h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-opacity"
                >
                  <Pencil size={10} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  title={`Delete file ${node.path}`}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setConfirmDelete({ path: node.path, isDir: false });
                  }}
                  className="opacity-0 group-hover:opacity-100 h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--card)] transition-opacity"
                >
                  <Trash2 size={10} strokeWidth={1.75} />
                </button>
              </div>
            </>
          )}
        </div>
      );
    });

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-transparent overflow-hidden">
      <div className="h-9 px-3 bg-white/[0.018] shadow-[0_3px_10px_-6px_rgba(0,2,12,0.42)] flex items-center justify-between gap-1.5 shrink-0 select-none">
        <div
          onWheel={handleHorizontalWheel}
          className="flex-1 flex items-center gap-1 min-w-0 overflow-x-auto whitespace-nowrap no-scrollbar"
        >
          <button
            type="button"
            onClick={() => setTab('explorer')}
            className={`h-6 px-2.5 rounded-[var(--radius-sm)] text-xs transition-all whitespace-nowrap shrink-0 ${
              tab === 'explorer'
                ? 'glass-pill text-[var(--foreground)] font-medium'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.05]'
            }`}
          >
            Explorer
          </button>
          <button
            type="button"
            onClick={() => setTab('search')}
            className={`h-6 px-2.5 rounded-[var(--radius-sm)] text-xs inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
              tab === 'search'
                ? 'glass-pill text-[var(--foreground)] font-medium'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.05]'
            }`}
          >
            <Search
              size={11}
              strokeWidth={1.75}
              className={tab === 'search' ? 'text-[var(--accent)] shrink-0' : 'opacity-75 shrink-0'}
            />
            <span>Search</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('changes');
              void refreshGitStatus();
              void loadBranches();
            }}
            className={`h-6 px-2.5 rounded-[var(--radius-sm)] text-xs inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
              tab === 'changes'
                ? 'glass-pill text-[var(--foreground)] font-medium'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.05]'
            }`}
          >
            <GitBranch
              size={11}
              strokeWidth={1.75}
              className={tab === 'changes' ? 'text-[var(--accent)] shrink-0' : 'opacity-75 shrink-0'}
            />
            <span>Changes</span>
            {changesCount > 0 && (
              <span className="px-1 rounded bg-warning/20 text-[var(--warning)] font-mono text-[10px] tabular-nums">
                {changesCount}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          title={tab === 'changes' ? 'Refresh Git Status' : 'Refresh Files & Git'}
          onClick={() => void (tab === 'changes' ? refreshGitStatus() : refreshFiles())}
          className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] shrink-0"
        >
          <RefreshCw size={11} strokeWidth={1.75} />
        </button>
      </div>

      {tab === 'search' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              void runWorkspaceSearch(searchQuery);
            }}
            className="px-2.5 py-2 border-b border-[var(--card-border)] flex items-center gap-1.5 shrink-0"
          >
            <Search size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
            <input
              autoFocus
              type="text"
              value={searchQuery}
              onChange={(ev) => void runWorkspaceSearch(ev.target.value)}
              placeholder="Search text across workspace files (Ctrl+Shift+F)..."
              className="w-full bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            {searchingFiles && (
              <Loader2 size={11} strokeWidth={2} className="animate-spin text-[var(--success)] shrink-0" />
            )}
          </form>
          <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-1.5 space-y-1">
            {!searchQuery.trim() ? (
              <div className="px-3 py-6 text-xs text-[var(--muted-foreground)] text-center">
                Type a keyword to search across workspace source files.
              </div>
            ) : searchResults.length === 0 && !searchingFiles ? (
              <div className="px-3 py-6 text-xs text-[var(--muted-foreground)] text-center">
                No matches for "{searchQuery}".
              </div>
            ) : (
              searchResults.map((m, idx) => (
                <button
                  key={`${m.path}:${m.line}:${idx}`}
                  type="button"
                  onClick={() => void selectFile(m.path, true)}
                  className="w-full px-2 py-1.5 rounded-md text-left hover:bg-[var(--background)] space-y-0.5 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="truncate text-[var(--foreground)]">{m.path}</span>
                    <span className="text-[var(--muted-foreground)] shrink-0">:{m.line}</span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-[var(--muted-foreground)]">
                    {m.preview}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      ) : tab === 'changes' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {!gitStatus?.isRepo ? (
            <div className="px-3 py-6 text-xs text-[var(--muted-foreground)] text-center">
              This folder is not a Git repository.
            </div>
          ) : (
            <>
              <div className="px-2 py-1.5 bg-white/[0.02] space-y-1.5 shrink-0">
                <div className="flex items-center gap-1.5">
                  <select
                    value={gitStatus.branch ?? ''}
                    onChange={async (ev) => {
                      if (!rootPath || !ev.target.value) return;
                      try {
                        await tauriApi.gitCheckoutBranch(rootPath, ev.target.value, false);
                        await Promise.all([refreshGitStatus(), refreshFiles(), loadBranches()]);
                        showToast(`Switched to branch ${ev.target.value}`, 'success');
                      } catch (err) {
                        showToast(formatIpcError(err), 'error');
                      }
                    }}
                    className="flex-1 min-w-0 h-6 px-2 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
                  >
                    {branches.length === 0 && (
                      <option value={gitStatus.branch ?? ''}>{gitStatus.branch ?? 'HEAD'}</option>
                    )}
                    {branches.map((b) => (
                      <option key={b.name} value={b.name}>
                        {b.isCurrent ? `* ${b.name}` : b.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    title="GitHub PR Studio (Create PR & AI PR Review)"
                    onClick={() => setPrPanelOpen((o) => !o)}
                    className={`h-6 px-2 rounded-lg text-[11px] flex items-center gap-1 shrink-0 ${
                      prPanelOpen ? 'glass-gem font-medium' : 'glass-pill text-[var(--foreground)]'
                    }`}
                  >
                    <GitPullRequest size={11} />
                    <span>PR</span>
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={newBranchDraft}
                    onChange={(ev) => setNewBranchDraft(ev.target.value)}
                    placeholder="New branch name..."
                    className="flex-1 min-w-0 h-6 px-2 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!newBranchDraft.trim()}
                    onClick={async () => {
                      if (!rootPath || !newBranchDraft.trim()) return;
                      try {
                        await tauriApi.gitCheckoutBranch(rootPath, newBranchDraft.trim(), true);
                        setNewBranchDraft('');
                        await Promise.all([refreshGitStatus(), loadBranches()]);
                        showToast('Created & checked out branch', 'success');
                      } catch (err) {
                        showToast(formatIpcError(err), 'error');
                      }
                    }}
                    className="h-6 px-2 rounded-lg glass-pill text-[11px] disabled:opacity-40"
                  >
                    + Branch
                  </button>
                </div>
                {prPanelOpen && (
                  <div className="rounded-xl glass-card p-2.5 space-y-2 text-[11px]">
                    <div className="font-medium text-[var(--foreground)]">Create GitHub PR</div>
                    <input
                      type="text"
                      value={prTitleDraft}
                      onChange={(ev) => setPrTitleDraft(ev.target.value)}
                      placeholder="PR title..."
                      className="w-full h-7 px-2 rounded-lg glass-well text-xs text-[var(--foreground)] focus:outline-none"
                    />
                    <textarea
                      rows={2}
                      value={prBodyDraft}
                      onChange={(ev) => setPrBodyDraft(ev.target.value)}
                      placeholder="PR description..."
                      className="w-full p-2 rounded-lg glass-well text-xs text-[var(--foreground)] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={prBusy || !prTitleDraft.trim()}
                      onClick={async () => {
                        if (!rootPath || !prTitleDraft.trim()) return;
                        setPrBusy(true);
                        try {
                          const url = await tauriApi.gitCreatePr(rootPath, prTitleDraft.trim(), prBodyDraft.trim());
                          setPrTitleDraft('');
                          setPrBodyDraft('');
                          showToast(`Created PR: ${url}`, 'success');
                        } catch (err) {
                          showToast(formatIpcError(err), 'error');
                        } finally {
                          setPrBusy(false);
                        }
                      }}
                      className="w-full h-7 rounded-lg glass-gem text-xs font-medium disabled:opacity-40"
                    >
                      Create PR via gh CLI
                    </button>
                    <div className="pt-1 font-medium text-[var(--foreground)]">AI PR Review</div>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={prReviewRef}
                        onChange={(ev) => setPrReviewRef(ev.target.value)}
                        placeholder="PR #number or URL..."
                        className="flex-1 h-7 px-2 rounded-lg glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={prBusy || !prReviewRef.trim()}
                        onClick={async () => {
                          if (!rootPath || !prReviewRef.trim()) return;
                          setPrBusy(true);
                          try {
                            const pr = await tauriApi.gitFetchPrDiff(rootPath, prReviewRef.trim());
                            requestComposerDraft(
                              `Review GitHub PR #${pr.number} "${pr.title}" by @${pr.author} (${pr.url}) for bugs, security risks, edge cases, and missing tests:\n\`\`\`diff\n${pr.diff.slice(0, 8000)}\n\`\`\`\n`
                            );
                            openPanel('chat');
                            showToast(`Loaded PR #${pr.number} into Chat for AI review`, 'success');
                          } catch (err) {
                            showToast(formatIpcError(err), 'error');
                          } finally {
                            setPrBusy(false);
                          }
                        }}
                        className="h-7 px-2.5 rounded-lg glass-pill text-xs text-[var(--accent)] disabled:opacity-40"
                      >
                        Review
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {gitStatus.changes.length === 0 ? (
                <div className="px-3 py-6 text-xs text-[var(--muted-foreground)] text-center space-y-1">
                  <div className="font-mono text-[var(--foreground)]">{gitStatus.branch ?? 'HEAD'}</div>
                  <div>Working tree is clean.</div>
                </div>
              ) : (
                <>
              <form
                onSubmit={async (ev) => {
                  ev.preventDefault();
                  if (!commitMessage.trim() || committing) return;
                  setCommitting(true);
                  const ok = await gitCommit(commitMessage);
                  if (ok) setCommitMessage('');
                  setCommitting(false);
                }}
                className="p-2 border-b border-[var(--card-border)] bg-background/60 space-y-1.5 shrink-0"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={commitMessage}
                    onChange={(ev) => setCommitMessage(ev.target.value)}
                    placeholder="Commit message for staged changes..."
                    className="flex-1 min-w-0 h-7 px-2 rounded-md bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:border-[var(--muted-foreground)]"
                  />
                  <button
                    type="submit"
                    disabled={committing || !commitMessage.trim()}
                    title="Commit staged changes"
                    className="h-7 px-2.5 rounded-md bg-[var(--foreground)] text-[var(--background)] text-xs font-medium flex items-center gap-1 disabled:opacity-35 shrink-0"
                  >
                    <GitCommitHorizontal size={12} strokeWidth={1.75} />
                    <span>Commit</span>
                  </button>
                </div>
                <div className="flex items-center justify-between gap-1.5 text-[11px] text-[var(--muted-foreground)]">
                  <span className="font-mono truncate">
                    {gitStatus.changes.filter((c) => c.staged).length} staged / {gitStatus.changes.length} changed
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      title="Draft a conventional commit message from changed files"
                      onClick={() => {
                        const targetList = gitStatus.changes.some((c) => c.staged)
                          ? gitStatus.changes.filter((c) => c.staged)
                          : gitStatus.changes;
                        const names = targetList
                          .slice(0, 3)
                          .map((c) => c.path.split('/').pop() ?? c.path);
                        const hasOnlyAdded = targetList.every(
                          (c) => c.code === 'A' || c.code === '??'
                        );
                        const hasDocs = targetList.every((c) => c.path.endsWith('.md'));
                        const prefix = hasDocs ? 'docs' : hasOnlyAdded ? 'feat' : 'update';
                        const extra = targetList.length > 3 ? ` (+${targetList.length - 3} more)` : '';
                        setCommitMessage(`${prefix}: update ${names.join(', ')}${extra}`);
                      }}
                      className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
                    >
                      Draft
                    </button>
                    <button
                      type="button"
                      title="Ask AI agent to review all modified files for bugs and regressions"
                      onClick={() => {
                        const summary = gitStatus.changes
                          .slice(0, 20)
                          .map((c) => `- [${c.code}] \`${c.path}\``)
                          .join('\n');
                        requestComposerDraft(
                          `Review my current git changes for bugs, edge cases, type errors, or missing tests:\n${summary}\n\nInspect the diffs and report concrete findings.`
                        );
                        openPanel('chat');
                      }}
                      className="text-[var(--accent)] hover:underline inline-flex items-center gap-0.5"
                    >
                      <FileCode2 size={10} strokeWidth={1.75} />
                      <span>AI Review</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void gitStageAll()}
                      className="text-[var(--foreground)] hover:underline"
                    >
                      Stage All
                    </button>
                  </div>
                </div>
              </form>

              <div className="h-[40%] min-h-[100px] overflow-y-auto hairline-scroll p-1.5 space-y-0.5">
                {gitStatus.changes.map((c) => {
                  const active = selectedGitDiff?.path === c.path;
                  return (
                    <div
                      key={c.path}
                      className={`group w-full px-2 py-1 rounded-md text-xs flex items-center gap-2 transition-colors ${
                        active
                          ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                          : 'text-foreground/80 hover:bg-[var(--background)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void inspectGitDiff(c.path)}
                        className="flex-1 min-w-0 text-left flex items-center gap-2"
                      >
                        <span className={`font-mono text-[10px] w-5 shrink-0 ${gitBadgeStyle(c.code)}`}>
                          {c.code}
                        </span>
                        <span className="truncate font-mono flex-1">{c.path}</span>
                      </button>
                      {c.staged && (
                        <span className="text-[10px] font-mono text-[var(--success)] shrink-0">staged</span>
                      )}
                      <button
                        type="button"
                        title={c.staged ? 'Unstage file' : 'Stage file'}
                        onClick={() =>
                          void (c.staged ? gitUnstageFile(c.path) : gitStageFile(c.path))
                        }
                        className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar)] shrink-0"
                      >
                        {c.staged ? (
                          <Minus size={11} strokeWidth={2} />
                        ) : (
                          <Plus size={11} strokeWidth={2} />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex-1 min-h-0 flex flex-col m-1.5 rounded-xl glass-well overflow-hidden">
                <div className="h-8 px-2.5 bg-white/[0.025] flex items-center justify-between gap-1.5 shrink-0">
                  <span className="text-xs font-mono text-[var(--muted-foreground)] truncate">
                    {selectedGitDiff?.path ?? 'Select a changed file to view diff'}
                  </span>
                  {selectedGitDiff && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title="Open Full Diff Modal"
                        onClick={() =>
                          setFullDiffPayload({
                            diff: {
                              filePath: selectedGitDiff.path,
                              unifiedDiff: selectedGitDiff.diff,
                              status: 'approved',
                            },
                          })
                        }
                        className="h-6 w-6 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] flex items-center justify-center"
                      >
                        <Maximize2 size={11} strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        title="Open in Editor panel"
                        onClick={() => void selectFile(selectedGitDiff.path, true)}
                        className="h-6 px-2.5 rounded-md glass-pill text-xs text-[var(--foreground)]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        title="Discard working tree changes for this file"
                        onClick={() => void discardGitFile(selectedGitDiff.path)}
                        className="h-6 px-2 rounded-md bg-error/15 hover:bg-error/25 text-[var(--error)] text-xs flex items-center gap-1 transition-colors"
                      >
                        <Undo2 size={11} strokeWidth={1.75} />
                        <span>Revert</span>
                      </button>
                    </div>
                  )}
                </div>

                {selectedGitDiff ? (
                  <div className="flex-1 min-h-0 overflow-auto hairline-scroll p-2 font-mono text-[11px] leading-relaxed">
                    {selectedGitDiff.diff.split('\n').map((line, i) => {
                      const cls =
                        line.startsWith('+') && !line.startsWith('+++')
                          ? 'diff-add'
                          : line.startsWith('-') && !line.startsWith('---')
                            ? 'diff-del'
                            : line.startsWith('@@')
                              ? 'text-[var(--warning)]'
                              : 'text-foreground/80';
                      return (
                        <div key={i} className={`px-1.5 whitespace-pre ${cls}`}>
                          {line || ' '}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="px-3 py-4 text-xs text-[var(--muted-foreground)]">
                    Click any changed file above to inspect its unified Git diff or revert edits.
                  </div>
                )}
              </div>
                </>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="px-2.5 py-2 border-b border-[var(--card-border)] flex items-center gap-1.5 shrink-0">
            <Search size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
            <input
              type="text"
              value={fileFilter}
              onChange={(ev) => void setFileFilter(ev.target.value)}
              placeholder="Filter files..."
              className="w-full bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            <button
              type="button"
              title="New File at Workspace Root"
              onClick={() =>
                inlineCreate?.parentDir === '' && inlineCreate.kind === 'file'
                  ? setInlineCreate(null)
                  : beginInlineCreate('', 'file')
              }
              className={`h-5 w-5 rounded flex items-center justify-center shrink-0 ${
                inlineCreate?.parentDir === '' && inlineCreate.kind === 'file'
                  ? 'bg-[var(--card)] text-[var(--foreground)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]'
              }`}
            >
              <FilePlus2 size={11} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="New Folder at Workspace Root"
              onClick={() =>
                inlineCreate?.parentDir === '' && inlineCreate.kind === 'dir'
                  ? setInlineCreate(null)
                  : beginInlineCreate('', 'dir')
              }
              className={`h-5 w-5 rounded flex items-center justify-center shrink-0 ${
                inlineCreate?.parentDir === '' && inlineCreate.kind === 'dir'
                  ? 'bg-[var(--card)] text-[var(--foreground)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]'
              }`}
            >
              <FolderPlus size={11} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title={allCollapsed ? 'Expand All Folders' : 'Collapse All Folders'}
              onClick={() => setCollapsedDirs(allCollapsed ? new Set() : new Set(allDirPaths))}
              className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] shrink-0"
            >
              {allCollapsed ? (
                <ChevronsUpDown size={11} strokeWidth={1.75} />
              ) : (
                <ChevronsDownUp size={11} strokeWidth={1.75} />
              )}
            </button>
          </div>

          {confirmDelete && (
            <div className="mx-2 mt-1.5 px-2.5 py-2 rounded-xl bg-error/15 shadow-[0_6px_16px_-6px_rgba(0,1,10,0.7)] flex items-center justify-between gap-2 text-xs shrink-0">
              <span className="truncate text-[var(--foreground)]">
                Delete {confirmDelete.isDir ? 'folder' : 'file'}{' '}
                <span className="font-mono text-[var(--error)]">{confirmDelete.path}</span>?
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    const target = confirmDelete;
                    setConfirmDelete(null);
                    if (target.isDir) {
                      await deleteWorkspaceDir(target.path);
                    } else {
                      await deleteWorkspaceFile(target.path);
                    }
                  }}
                  className="h-6 px-2.5 rounded-lg bg-[var(--error)] text-white text-[11px] font-medium"
                >
                  Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(null)}
                  className="h-6 px-2 rounded-lg glass-pill text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div
            ref={explorerScrollRef}
            onScroll={(ev) => {
              const el = ev.currentTarget;
              setTreeScrollTop(el.scrollTop);
              if (el.clientHeight > 0 && Math.abs(el.clientHeight - treeViewportH) > 20) {
                setTreeViewportH(el.clientHeight);
              }
            }}
            onContextMenu={(ev) => openMenuAt(ev, null)}
            className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-1.5 space-y-0.5"
          >
            {inlineCreate?.parentDir === '' && renderInlineCreateRow(0)}
            {tree.length === 0 && !inlineCreate ? (
              <div className="px-2 py-6 text-xs text-[var(--muted-foreground)] text-center space-y-1">
                <div>Empty folder</div>
                <div className="text-[11px] opacity-75">
                  Right-click or use the toolbar above to create files and folders.
                </div>
              </div>
            ) : useVirtualizedTree ? (
              <div>
                {virtualWin.topPad > 0 && <div style={{ height: `${virtualWin.topPad}px` }} />}
                {flatVisibleRows.slice(virtualWin.start, virtualWin.end).map(({ node, depth }) => {
                  const isOpen = !collapsedDirs.has(node.path);
                  const isSelected = node.path === selectedFilePath;
                  const change = gitChangeMap.get(node.path);
                  if (node.isDir) {
                    return (
                      <div
                        key={node.path}
                        style={{ paddingLeft: `${6 + depth * 12}px`, height: '26px' }}
                        onContextMenu={(ev) => openMenuAt(ev, node)}
                        className="group w-full pr-1 rounded-md text-xs flex items-center gap-1 text-[var(--foreground)] hover:bg-[var(--background)]"
                      >
                        <button
                          type="button"
                          onClick={() => toggleDir(node.path)}
                          className="flex-1 min-w-0 flex items-center gap-1 text-left"
                        >
                          {isOpen ? (
                            <ChevronDown size={11} className="text-[var(--muted-foreground)] shrink-0" />
                          ) : (
                            <ChevronRight size={11} className="text-[var(--muted-foreground)] shrink-0" />
                          )}
                          {isOpen ? (
                            <FolderOpen size={12} className="text-[var(--accent)] shrink-0" />
                          ) : (
                            <Folder size={12} className="text-[var(--muted-foreground)] shrink-0" />
                          )}
                          <span className="truncate font-mono">{node.name}</span>
                        </button>
                      </div>
                    );
                  }
                  return (
                    <div
                      key={node.path}
                      style={{ paddingLeft: `${20 + depth * 12}px`, height: '26px' }}
                      onContextMenu={(ev) => openMenuAt(ev, node)}
                      className={`group w-full pr-1 rounded-md text-xs flex items-center gap-1 ${
                        isSelected
                          ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                          : 'text-foreground/80 hover:bg-[var(--background)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void selectFile(node.path, true)}
                        className="flex-1 min-w-0 text-left flex items-center gap-1.5"
                      >
                        <FileCode2 size={12} className={`shrink-0 ${fileIconTone(node.name)}`} />
                        <span className="truncate font-mono flex-1">{node.name}</span>
                        {change && (
                          <span className={`font-mono text-[10px] shrink-0 ${gitBadgeStyle(change.code)}`}>
                            {change.code}
                          </span>
                        )}
                      </button>
                    </div>
                  );
                })}
                {virtualWin.bottomPad > 0 && <div style={{ height: `${virtualWin.bottomPad}px` }} />}
              </div>
            ) : (
              renderNodes(tree, 0)
            )}
          </div>
        </div>
      )}

      {contextMenu &&
        createPortal(
          <div
            ref={menuRef}
            style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px`, width: 212 }}
            className="fixed z-[92] p-1.5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow space-y-0.5 text-xs"
          >
            {contextMenu.target?.isDir ? (
              <>
                <div className="px-2 py-1 font-mono text-[11px] text-[var(--muted-foreground)] truncate">
                  {contextMenu.target.path}/
                </div>
                <button
                  type="button"
                  onClick={() => beginInlineCreate(contextMenu.target!.path, 'file')}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <FilePlus2 size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>New File Inside...</span>
                </button>
                <button
                  type="button"
                  onClick={() => beginInlineCreate(contextMenu.target!.path, 'dir')}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <FolderPlus size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>New Folder Inside...</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    beginRename(contextMenu.target!.path, true, contextMenu.target!.name)
                  }
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <Pencil size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>Rename Folder...</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(contextMenu.target!.path);
                    showToast(`Copied ${contextMenu.target!.path}`, 'success');
                    setContextMenu(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <Copy size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>Copy Relative Path</span>
                </button>
                <div className="my-1 border-t border-[var(--card-border)]" />
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete({ path: contextMenu.target!.path, isDir: true });
                    setContextMenu(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-error/12 text-[var(--error)] flex items-center gap-2"
                >
                  <Trash2 size={12} strokeWidth={1.75} />
                  <span>Delete Folder...</span>
                </button>
              </>
            ) : contextMenu.target ? (
              <>
                <div className="px-2 py-1 font-mono text-[11px] text-[var(--muted-foreground)] truncate">
                  {contextMenu.target.path}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void selectFile(contextMenu.target!.path, true);
                    setContextMenu(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <FilePenLine size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>Open in Editor</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    beginInlineCreate(parentDirOf(contextMenu.target!.path), 'file')
                  }
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <FilePlus2 size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>New Sibling File...</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    beginRename(contextMenu.target!.path, false, contextMenu.target!.name)
                  }
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <Pencil size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>Rename / Move...</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetPath = contextMenu.target!.path;
                    setContextMenu(null);
                    void duplicateWorkspaceFile(targetPath);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <Copy size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>Duplicate File</span>
                </button>
                <div className="my-1 border-t border-[var(--card-border)]" />
                <button
                  type="button"
                  onClick={() => {
                    toggleSessionFileTag(contextMenu.target!.path);
                    setContextMenu(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2">
                    <AtSign size={12} strokeWidth={1.75} className="text-[var(--warning)]" />
                    <span>Tag in Active Chat</span>
                  </span>
                  {taggedFileSet.has(contextMenu.target.path) && (
                    <Check size={12} strokeWidth={2} className="text-[var(--success)]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    attachFileToSelectedNode(contextMenu.target!.path);
                    setContextMenu(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <Paperclip size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>Attach to Canvas Node</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(contextMenu.target!.path);
                    showToast(`Copied ${contextMenu.target!.path}`, 'success');
                    setContextMenu(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <Copy size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>Copy Relative Path</span>
                </button>
                <div className="my-1 border-t border-[var(--card-border)]" />
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete({ path: contextMenu.target!.path, isDir: false });
                    setContextMenu(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-error/12 text-[var(--error)] flex items-center gap-2"
                >
                  <Trash2 size={12} strokeWidth={1.75} />
                  <span>Delete File...</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => beginInlineCreate('', 'file')}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <FilePlus2 size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>New File at Root...</span>
                </button>
                <button
                  type="button"
                  onClick={() => beginInlineCreate('', 'dir')}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <FolderPlus size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>New Folder at Root...</span>
                </button>
                <div className="my-1 border-t border-[var(--card-border)]" />
                <button
                  type="button"
                  onClick={() => {
                    setCollapsedDirs(allCollapsed ? new Set() : new Set(allDirPaths));
                    setContextMenu(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  {allCollapsed ? (
                    <ChevronsUpDown size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  ) : (
                    <ChevronsDownUp size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  )}
                  <span>{allCollapsed ? 'Expand All Folders' : 'Collapse All Folders'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    void refreshFiles();
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-2"
                >
                  <RefreshCw size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  <span>Refresh Explorer</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
