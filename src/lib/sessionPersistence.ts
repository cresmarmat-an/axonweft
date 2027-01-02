import type { BrowserTab, ChatSession, FileEntry, WorkflowCanvas } from '../types/domain';
import { tauriApi } from './tauriApi';

const LAST_OPEN_FOLDER_KEY = 'axonweft:lastOpenFolder';
const CACHED_LAYOUT_KEY = 'axonweft:layoutSnapshot';
const WORKSPACE_ACTIVITY_PREFIX = 'axonweft:workspaceActivity:';
const MAX_DRAFT_CHARS = 256_000;
const MAX_SAVED_OPEN_FILES = 24;

export interface CanvasViewportSnapshot {
  x: number;
  y: number;
  zoom: number;
}

export interface WorkspaceActivitySnapshot {
  version: 1;
  updatedAt: string;
  activeWorkflowId?: string | null;
  selectedNodeId?: string | null;
  selectedNodeIds?: string[];
  scopedNodeId?: string | null;
  showMinimap?: boolean;
  canvasSubView?: 'graph' | 'team';
  canvasViewports?: Record<string, CanvasViewportSnapshot>;
  activeChatSessionId?: string | null;
  chatDraftsBySession?: Record<string, string>;
  openFilePaths?: string[];
  selectedFilePath?: string | null;
  unsavedEditorDrafts?: Record<string, string>;
  fileFilter?: string;
  browserTabs?: BrowserTab[];
  activeBrowserTabId?: string | null;
  memoryTab?: 'graph' | 'personal' | 'docs';
}

function safeStorage(): Storage | null {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      globalThis.localStorage &&
      typeof globalThis.localStorage.getItem === 'function' &&
      typeof globalThis.localStorage.setItem === 'function' &&
      typeof globalThis.localStorage.removeItem === 'function'
    ) {
      return globalThis.localStorage;
    }
  } catch {
    /* ignore inaccessible browser storage */
  }
  return null;
}

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function normalizeWorkspaceKey(folderPath: string): string {
  const clean = folderPath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!clean) return '';
  if (/^[a-zA-Z]:/.test(clean) || clean.startsWith('//')) {
    return clean.toLowerCase();
  }
  return clean;
}

export function getCachedLastOpenFolder(): string | null {
  const store = safeStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(LAST_OPEN_FOLDER_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function setCachedLastOpenFolder(folderPath: string | null): void {
  const store = safeStorage();
  if (!store) return;
  try {
    if (folderPath && folderPath.trim()) {
      store.setItem(LAST_OPEN_FOLDER_KEY, folderPath.trim());
    } else {
      store.removeItem(LAST_OPEN_FOLDER_KEY);
    }
  } catch {
    /* ignore storage quota */
  }
}

export function getCachedLayoutSnapshot(): unknown | null {
  const store = safeStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(CACHED_LAYOUT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

export function setCachedLayoutSnapshot(snapshot: unknown): void {
  const store = safeStorage();
  if (!store) return;
  try {
    store.setItem(CACHED_LAYOUT_KEY, JSON.stringify(snapshot));
  } catch {
    /* ignore storage quota */
  }
}

function parseSnapshot(raw: unknown): WorkspaceActivitySnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Partial<WorkspaceActivitySnapshot>;
  if (rec.version !== 1) return null;
  return {
    ...rec,
    version: 1,
    updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : '',
  };
}

export function loadCachedWorkspaceActivity(folderPath: string): WorkspaceActivitySnapshot | null {
  const key = normalizeWorkspaceKey(folderPath);
  if (!key) return null;
  const store = safeStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(`${WORKSPACE_ACTIVITY_PREFIX}${key}`);
    if (!raw) return null;
    return parseSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

function sanitizeDraftMap(drafts: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!drafts) return undefined;
  const out: Record<string, string> = {};
  for (const [fp, content] of Object.entries(drafts)) {
    if (typeof content === 'string' && content.length <= MAX_DRAFT_CHARS) {
      out[fp] = content;
    }
  }
  return out;
}

let pendingDiskTimer: number | null = null;
let pendingDiskPayload: { folderPath: string; snapshot: WorkspaceActivitySnapshot } | null = null;

export function flushPendingWorkspaceActivity(): void {
  if (pendingDiskTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(pendingDiskTimer);
    pendingDiskTimer = null;
  }
  if (!pendingDiskPayload || !isTauriEnv()) return;
  const { folderPath, snapshot } = pendingDiskPayload;
  pendingDiskPayload = null;
  void tauriApi.saveWorkspaceUiSession(folderPath, snapshot).catch(() => {});
}

export function saveWorkspaceActivity(
  folderPath: string,
  patch: Partial<WorkspaceActivitySnapshot>,
  flushDisk = false
): WorkspaceActivitySnapshot {
  const prev = loadCachedWorkspaceActivity(folderPath) ?? {
    version: 1 as const,
    updatedAt: '',
  };

  const merged: WorkspaceActivitySnapshot = {
    ...prev,
    ...patch,
    version: 1,
    updatedAt: new Date().toISOString(),
    ...(patch.openFilePaths !== undefined
      ? { openFilePaths: patch.openFilePaths.slice(0, MAX_SAVED_OPEN_FILES) }
      : {}),
    ...(patch.unsavedEditorDrafts !== undefined
      ? { unsavedEditorDrafts: sanitizeDraftMap(patch.unsavedEditorDrafts) }
      : {}),
  };

  const key = normalizeWorkspaceKey(folderPath);
  const store = safeStorage();
  if (key && store) {
    try {
      store.setItem(`${WORKSPACE_ACTIVITY_PREFIX}${key}`, JSON.stringify(merged));
    } catch {
      // Retry without unsaved editor drafts if storage quota is tight
      try {
        const slim: WorkspaceActivitySnapshot = { ...merged, unsavedEditorDrafts: {} };
        store.setItem(`${WORKSPACE_ACTIVITY_PREFIX}${key}`, JSON.stringify(slim));
      } catch {
        /* ignore storage quota */
      }
    }
  }

  if (isTauriEnv() && key) {
    pendingDiskPayload = { folderPath, snapshot: merged };
    if (flushDisk) {
      flushPendingWorkspaceActivity();
    } else if (typeof window !== 'undefined') {
      if (pendingDiskTimer !== null) {
        window.clearTimeout(pendingDiskTimer);
      }
      pendingDiskTimer = window.setTimeout(() => {
        pendingDiskTimer = null;
        flushPendingWorkspaceActivity();
      }, 450);
    }
  }

  return merged;
}

export async function resolveWorkspaceActivity(
  folderPath: string
): Promise<WorkspaceActivitySnapshot | null> {
  const localSnap = loadCachedWorkspaceActivity(folderPath);
  if (!isTauriEnv()) return localSnap;
  try {
    const rawDisk = await tauriApi.getWorkspaceUiSession(folderPath);
    const diskSnap = parseSnapshot(rawDisk);
    if (!diskSnap) return localSnap;
    if (!localSnap) return diskSnap;
    return diskSnap.updatedAt > localSnap.updatedAt ? diskSnap : localSnap;
  } catch {
    return localSnap;
  }
}

export interface ReconciledWorkspaceActivity {
  activeWorkflowId: string;
  selectedNodeId: string | null;
  selectedNodeIds: string[];
  scopedNodeId: string | null;
  showMinimap: boolean;
  canvasSubView: 'graph' | 'team';
  activeChatSessionId: string;
  openFilePaths: string[];
  selectedFilePath: string | null;
  unsavedEditorDrafts: Record<string, string>;
  fileFilter: string;
  browserTabs: BrowserTab[] | null;
  activeBrowserTabId: string | null;
}

/*
    Reconcile a saved UI activity snapshot against the current workspace files,
    workflows, and chat sessions on disk, dropping stale or deleted entries
    without losing valid open tabs, selections, or unsaved editor drafts.
*/
export function reconcileRestoredWorkspaceState(params: {
  files: FileEntry[];
  workflows: WorkflowCanvas[];
  defaultWorkflowId: string;
  sessions: ChatSession[];
  saved: WorkspaceActivitySnapshot | null;
}): ReconciledWorkspaceActivity {
  const { files, workflows, defaultWorkflowId, sessions, saved } = params;

  const activeWorkflowId =
    saved?.activeWorkflowId && workflows.some((w) => w.id === saved.activeWorkflowId)
      ? saved.activeWorkflowId
      : defaultWorkflowId;

  const activeWorkflow =
    workflows.find((w) => w.id === activeWorkflowId) ?? workflows[0] ?? null;
  const validNodeIds = new Set((activeWorkflow?.graph.nodes ?? []).map((n) => n.id));
  const defaultNodeId = activeWorkflow?.graph.nodes[0]?.id ?? null;

  const restoredNodeIds = (saved?.selectedNodeIds ?? []).filter((id) => validNodeIds.has(id));
  let selectedNodeId: string | null =
    saved?.selectedNodeId && validNodeIds.has(saved.selectedNodeId)
      ? saved.selectedNodeId
      : restoredNodeIds[0] ?? null;
  let selectedNodeIds = restoredNodeIds;
  if (!saved && defaultNodeId) {
    selectedNodeId = defaultNodeId;
    selectedNodeIds = [defaultNodeId];
  } else if (selectedNodeId && !selectedNodeIds.includes(selectedNodeId)) {
    selectedNodeIds = [selectedNodeId, ...selectedNodeIds];
  }

  const scopedNodeId =
    saved?.scopedNodeId && validNodeIds.has(saved.scopedNodeId) ? saved.scopedNodeId : null;

  const activeChatSessionId =
    saved?.activeChatSessionId && sessions.some((s) => s.id === saved.activeChatSessionId)
      ? saved.activeChatSessionId
      : sessions[0]?.id ?? 'session-1';

  const existingFiles = new Set(
    files.filter((f) => !f.isDir).map((f) => f.path)
  );
  const firstFile = files.find((f) => !f.isDir && !f.isAxonweft)?.path ?? null;

  const savedOpenFiles = (saved?.openFilePaths ?? []).filter((fp) => {
    if (!fp || !fp.trim()) return false;
    return existingFiles.has(fp);
  });
  const dedupedOpen = Array.from(new Set(savedOpenFiles));

  let openFilePaths: string[];
  let selectedFilePath: string | null;
  if (saved && saved.openFilePaths !== undefined) {
    openFilePaths = dedupedOpen;
    if (saved.selectedFilePath && dedupedOpen.includes(saved.selectedFilePath)) {
      selectedFilePath = saved.selectedFilePath;
    } else {
      selectedFilePath = dedupedOpen[dedupedOpen.length - 1] ?? null;
    }
  } else {
    openFilePaths = firstFile ? [firstFile] : [];
    selectedFilePath = firstFile;
  }

  const openSet = new Set(openFilePaths);
  const unsavedEditorDrafts: Record<string, string> = {};
  for (const [fp, content] of Object.entries(saved?.unsavedEditorDrafts ?? {})) {
    if (openSet.has(fp) && typeof content === 'string') {
      unsavedEditorDrafts[fp] = content;
    }
  }

  const validBrowserTabs =
    saved?.browserTabs && saved.browserTabs.length > 0
      ? saved.browserTabs
          .filter((t) => t && typeof t.id === 'string' && typeof t.url === 'string')
          .map((t) => ({ ...t, loading: false }))
      : null;
  const activeBrowserTabId =
    validBrowserTabs &&
    saved?.activeBrowserTabId &&
    validBrowserTabs.some((t) => t.id === saved.activeBrowserTabId)
      ? saved.activeBrowserTabId
      : validBrowserTabs?.[0]?.id ?? null;

  return {
    activeWorkflowId,
    selectedNodeId,
    selectedNodeIds,
    scopedNodeId,
    showMinimap: Boolean(saved?.showMinimap),
    canvasSubView: saved?.canvasSubView === 'team' ? 'team' : 'graph',
    activeChatSessionId,
    openFilePaths,
    selectedFilePath,
    unsavedEditorDrafts,
    fileFilter: typeof saved?.fileFilter === 'string' ? saved.fileFilter : '',
    browserTabs: validBrowserTabs,
    activeBrowserTabId,
  };
}
