import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  Database,
  ExternalLink,
  File,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  FolderOpen,
  GitBranch,
  Globe,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  Music,
  Network,
  PanelLeft,
  PanelLeftClose,
  Paperclip,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import axonIconUrl from '../../assets/axonweft-icon.png';
import { handleHorizontalWheel } from '../../lib/horizontalScroll';
import { base64ToBlobUrl, classifyFileKind, fileBasename, fileExtension } from '../../lib/mediaFiles';
import {
  buildMemoryKnowledgeGraph,
  computeEdgeBorderPoints,
  computeMemoryGraphFit,
  MEMORY_KIND_META,
  resolveExpandedCardLayout,
  type MemoryGraphNode,
  type MemoryNodeKind,
} from '../../lib/memoryGraph';
import {
  loadCachedWorkspaceActivity,
  saveWorkspaceActivity,
} from '../../lib/sessionPersistence';
import { formatIpcError, pickAnyFilesDialog, tauriApi } from '../../lib/tauriApi';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { MediaFileKind, MediaFilePayload, MemoryNodePosition } from '../../types/domain';
import { ProviderIcon } from '../ui/ProviderIcon';
import { AxonweftLogoMark } from '../ui/StudioArtwork';

type MemoryTableFilter =
  | 'memories'
  | 'file'
  | 'actors'
  | 'decision'
  | 'rules_facts'
  | 'task'
  | 'turn'
  | 'all';

type AddMemoryKind = 'tag_file' | 'decision' | 'rule' | 'fact' | 'task' | 'overview';

const TABLE_FILTERS: { id: MemoryTableFilter; label: string }[] = [
  { id: 'memories', label: 'Memories' },
  { id: 'file', label: 'Files & Assets' },
  { id: 'actors', label: 'Models & Agents' },
  { id: 'decision', label: 'Decisions' },
  { id: 'rules_facts', label: 'Rules & Facts' },
  { id: 'task', label: 'Tasks' },
  { id: 'turn', label: 'AI Work' },
  { id: 'all', label: 'All' },
];

const KIND_ORDER: Record<MemoryNodeKind, number> = {
  hub: 0,
  decision: 1,
  fact: 2,
  rule: 3,
  task: 4,
  turn: 5,
  doc: 6,
  file: 7,
  model: 8,
  agent: 9,
};

const ADD_KIND_HELP: Record<AddMemoryKind, string> = {
  tag_file:
    'Pin any file, image, video, audio, PDF, dataset, archive, or code file into the Memory Graph, or drag files directly from Files onto any card.',
  decision: 'Save an architectural or design choice, why it was made, and the exact files or assets it affects.',
  rule: 'Add a coding rule or convention automatically included in every prompt for this project.',
  fact: 'Pin an important fact tied to specific files or assets. Axonweft flags it for review if those files change.',
  task: 'Add a shared checklist item linked to target files so AI models and agents track it across sessions.',
  overview: 'Write a short summary of this repository so every AI model starts with shared context.',
};

/*
    Provide an immediate synchronous size estimate for an inline expanded card
    before ResizeObserver locks onto the measured content height.
*/
function estimateExpandedCardDimensions(
  node: MemoryGraphNode,
  connectionCount: number,
  tagPickerOpen: boolean,
  hasImage: boolean,
  hasCode: boolean,
  hasActions: boolean
): { width: number; height: number } {
  const width = tagPickerOpen ? 324 : 304;
  let height = 96;
  if (hasImage) {
    height += 96;
  } else if (hasCode) {
    height += 68;
  } else if (node.detail && node.detail !== node.fullTitle) {
    height += Math.min(76, Math.max(30, Math.ceil(node.detail.length / 40) * 16));
  }
  if (node.kind === 'file' && (node.meta?.editors?.length ?? 0) > 0) {
    height += 48;
  }
  if (tagPickerOpen) {
    height += 210;
  } else if (connectionCount > 0) {
    height += Math.min(120, 28 + Math.ceil(connectionCount / 2) * 26);
  }
  if (hasActions) {
    height += 38;
  }
  return { width, height: Math.max(152, Math.min(440, height)) };
}

const CODE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'rs',
  'py',
  'go',
  'java',
  'kt',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'rb',
  'php',
  'swift',
  'lua',
  'luau',
  'sh',
  'ps1',
  'bat',
  'css',
  'scss',
  'sass',
  'less',
  'html',
  'vue',
  'svelte',
  'zig',
]);

const ARCHIVE_EXTENSIONS = new Set(['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar']);
const SHEET_EXTENSIONS = new Set(['csv', 'tsv', 'xlsx', 'xls', 'ods', 'parquet']);
const DB_EXTENSIONS = new Set(['sql', 'sqlite', 'sqlite3', 'db', 'duckdb']);

function normalizeFileForWorkspace(rawPath: string, rootPath: string | null): string {
  const clean = rawPath.trim().replace(/\\/g, '/');
  if (!rootPath) return clean;
  const cleanRoot = rootPath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (cleanRoot && clean.toLowerCase().startsWith(`${cleanRoot.toLowerCase()}/`)) {
    return clean.slice(cleanRoot.length + 1);
  }
  return clean;
}

function classifyPickerBucket(filePath: string): 'media' | 'docs_data' | 'code' {
  const kind = classifyFileKind(filePath);
  if (kind === 'image' || kind === 'video' || kind === 'audio') return 'media';
  const ext = fileExtension(filePath);
  if (CODE_EXTENSIONS.has(ext)) return 'code';
  return 'docs_data';
}

function matchesTableFilter(node: MemoryGraphNode, filter: MemoryTableFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'memories') return node.isMemory;
  if (filter === 'decision') return node.kind === 'decision';
  if (filter === 'rules_facts') return node.kind === 'rule' || node.kind === 'fact';
  if (filter === 'task') return node.kind === 'task';
  if (filter === 'turn') return node.kind === 'turn';
  if (filter === 'actors') return node.kind === 'model' || node.kind === 'agent';
  if (filter === 'file') return node.kind === 'file';
  return true;
}

function fileExtStyle(ext?: string, fileKind?: MediaFileKind): { badge: string; color: string; bg: string } {
  const e = (ext || '').toLowerCase();
  if (fileKind === 'image') {
    return { badge: (e || 'IMG').toUpperCase().slice(0, 4), color: '#f472b6', bg: 'rgba(244, 114, 182, 0.16)' };
  }
  if (fileKind === 'video') {
    return { badge: (e || 'VID').toUpperCase().slice(0, 4), color: '#c084fc', bg: 'rgba(192, 132, 252, 0.16)' };
  }
  if (fileKind === 'audio') {
    return { badge: (e || 'AUD').toUpperCase().slice(0, 4), color: '#2dd4bf', bg: 'rgba(45, 212, 191, 0.16)' };
  }
  if (fileKind === 'pdf' || e === 'pdf') {
    return { badge: 'PDF', color: '#f87171', bg: 'rgba(248, 113, 113, 0.16)' };
  }
  if (SHEET_EXTENSIONS.has(e)) {
    return { badge: e.toUpperCase().slice(0, 4), color: '#4ade80', bg: 'rgba(74, 222, 128, 0.16)' };
  }
  if (ARCHIVE_EXTENSIONS.has(e)) {
    return { badge: e.toUpperCase().slice(0, 4), color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.16)' };
  }
  if (DB_EXTENSIONS.has(e)) {
    return { badge: e === 'sqlite3' ? 'SQL3' : e.toUpperCase().slice(0, 4), color: '#818cf8', bg: 'rgba(129, 140, 248, 0.16)' };
  }
  if (e === 'rs') return { badge: 'RS', color: '#fb923c', bg: 'rgba(251, 146, 60, 0.16)' };
  if (e === 'ts' || e === 'tsx') {
    return { badge: e.toUpperCase(), color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.16)' };
  }
  if (e === 'js' || e === 'jsx') {
    return { badge: e.toUpperCase(), color: '#fbbf24', bg: 'rgba(251, 191, 36, 0.16)' };
  }
  if (e === 'css' || e === 'scss') {
    return { badge: e.toUpperCase(), color: '#a78bfa', bg: 'rgba(167, 139, 250, 0.16)' };
  }
  if (e === 'md' || e === 'mdx') {
    return { badge: 'MD', color: '#34d399', bg: 'rgba(52, 211, 153, 0.16)' };
  }
  if (e === 'json' || e === 'toml' || e === 'yaml' || e === 'yml') {
    return { badge: e.toUpperCase().slice(0, 4), color: '#60a5fa', bg: 'rgba(96, 165, 250, 0.16)' };
  }
  return { badge: (e || 'FILE').toUpperCase().slice(0, 4), color: '#93c5fd', bg: 'rgba(147, 197, 253, 0.16)' };
}

function FileTypeIcon({
  ext,
  fileKind,
  size = 12,
}: {
  ext?: string;
  fileKind?: MediaFileKind;
  size?: number;
}) {
  const e = (ext || '').toLowerCase();
  if (fileKind === 'image') return <ImageIcon size={size} strokeWidth={1.85} />;
  if (fileKind === 'video') return <Film size={size} strokeWidth={1.85} />;
  if (fileKind === 'audio') return <Music size={size} strokeWidth={1.85} />;
  if (fileKind === 'markdown' || fileKind === 'pdf' || e === 'doc' || e === 'docx' || e === 'txt') {
    return <FileText size={size} strokeWidth={1.85} />;
  }
  if (SHEET_EXTENSIONS.has(e)) return <FileSpreadsheet size={size} strokeWidth={1.85} />;
  if (ARCHIVE_EXTENSIONS.has(e)) return <FileArchive size={size} strokeWidth={1.85} />;
  if (DB_EXTENSIONS.has(e)) return <Database size={size} strokeWidth={1.85} />;
  if (CODE_EXTENSIONS.has(e)) return <FileCode2 size={size} strokeWidth={1.85} />;
  return <File size={size} strokeWidth={1.85} />;
}

function MemoryNodeGlyph({
  node,
  imageUrl,
  size = 15,
}: {
  node: MemoryGraphNode;
  imageUrl?: string;
  size?: number;
}) {
  if (node.kind === 'hub') {
    return <AxonweftLogoMark size={size + 3} />;
  }
  if (node.kind === 'model') {
    return <ProviderIcon providerId={node.meta?.providerId || 'custom'} size={size} />;
  }
  if (node.kind === 'agent') {
    return (
      <span
        style={{ backgroundColor: `${node.color}22`, color: node.color }}
        className="w-5 h-5 rounded-[5px] inline-flex items-center justify-center shrink-0"
      >
        <Bot size={12} strokeWidth={1.85} />
      </span>
    );
  }
  if (node.kind === 'file') {
    if (node.meta?.fileKind === 'image') {
      if (imageUrl) {
        return (
          <img
            src={imageUrl}
            alt={node.label}
            className="w-6 h-6 rounded-[4px] object-cover bg-black/50 shrink-0"
          />
        );
      }
      return (
        <span className="w-5 h-5 rounded-[5px] bg-pink-400/15 text-pink-300 inline-flex items-center justify-center shrink-0">
          <ImageIcon size={12} strokeWidth={1.85} />
        </span>
      );
    }
    const style = fileExtStyle(node.meta?.fileExt, node.meta?.fileKind);
    return (
      <span
        style={{ backgroundColor: style.bg, color: style.color }}
        className="w-5 h-5 rounded-[5px] inline-flex items-center justify-center shrink-0"
      >
        <FileTypeIcon ext={node.meta?.fileExt} fileKind={node.meta?.fileKind} size={12} />
      </span>
    );
  }
  if (node.kind === 'decision') {
    return <GitBranch size={size - 1} strokeWidth={1.85} className="text-amber-400 shrink-0" />;
  }
  if (node.kind === 'fact') {
    return node.meta?.factStale ? (
      <AlertTriangle size={size - 1} strokeWidth={1.85} className="text-amber-300 shrink-0" />
    ) : (
      <ShieldCheck size={size - 1} strokeWidth={1.85} className="text-sky-400 shrink-0" />
    );
  }
  if (node.kind === 'rule') {
    return <BookMarked size={size - 1} strokeWidth={1.85} className="text-orange-400 shrink-0" />;
  }
  if (node.kind === 'task') {
    if (node.meta?.taskStatus === 'done') {
      return <CheckCircle2 size={size - 1} strokeWidth={1.85} className="text-emerald-400 shrink-0" />;
    }
    if (node.meta?.taskStatus === 'in_progress') {
      return <Clock size={size - 1} strokeWidth={1.85} className="text-sky-300 shrink-0" />;
    }
    return <Circle size={size - 1} strokeWidth={1.85} className="text-emerald-300/75 shrink-0" />;
  }
  if (node.kind === 'turn') {
    return <History size={size - 1} strokeWidth={1.85} className="text-slate-300 shrink-0" />;
  }
  return <Globe size={size - 1} strokeWidth={1.85} className="text-teal-300 shrink-0" />;
}

function WorkspaceFileMultiPicker({
  allPaths,
  selectedPaths,
  imageUrls,
  rootPath,
  onToggle,
  onBrowseDisk,
  placeholder = 'Search any workspace file or asset...',
}: {
  allPaths: string[];
  selectedPaths: string[];
  imageUrls: Record<string, string>;
  rootPath: string | null;
  onToggle: (path: string) => void;
  onBrowseDisk?: (paths: string[]) => void;
  placeholder?: string;
}) {
  const [query, setQuery] = useState('');
  const [kindTab, setKindTab] = useState<'all' | 'media' | 'docs_data' | 'code'>('all');

  const selectedSet = useMemo(
    () => new Set(selectedPaths.map((p) => p.toLowerCase())),
    [selectedPaths]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allPaths
      .filter((fp) => {
        if (kindTab !== 'all' && classifyPickerBucket(fp) !== kindTab) return false;
        if (!q) return true;
        return fp.toLowerCase().includes(q);
      })
      .slice(0, 48);
  }, [allPaths, query, kindTab]);

  const handleBrowse = async () => {
    if (!onBrowseDisk) return;
    try {
      const picked = await pickAnyFilesDialog('Tag Any File into Project Memory');
      if (picked.length === 0) return;
      const normalized = picked.map((p) => normalizeFileForWorkspace(p, rootPath));
      onBrowseDisk(normalized);
    } catch {
      // Ignore canceled OS file picker dialog.
    }
  };

  return (
    <div className="space-y-2">
      {selectedPaths.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedPaths.map((fp) => {
            const k = classifyFileKind(fp);
            const ext = fileExtension(fp);
            const img = imageUrls[fp.toLowerCase()];
            return (
              <span
                key={fp}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-xs)] glass-pill text-[10.5px] text-[var(--foreground)] max-w-full"
              >
                {k === 'image' && img ? (
                  <img src={img} alt={fp} className="w-3.5 h-3.5 rounded-[2px] object-cover shrink-0" />
                ) : (
                  <span className="text-sky-300 shrink-0 flex items-center">
                    <FileTypeIcon ext={ext} fileKind={k} size={10} />
                  </span>
                )}
                <span className="truncate font-mono">{fileBasename(fp)}</span>
                <button
                  type="button"
                  onClick={() => onToggle(fp)}
                  className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  <X size={10} />
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Search
            size={11}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)] pointer-events-none"
          />
          <input
            type="text"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
            placeholder={placeholder}
            className="w-full h-8 pl-7 pr-2.5 rounded-[var(--radius-sm)] glass-well text-[11.5px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
        </div>
        {onBrowseDisk && (
          <button
            type="button"
            title="Pick any file from disk (PDF, video, audio, CSV, zip, image, code, etc.)"
            onClick={() => void handleBrowse()}
            className="h-8 px-2.5 rounded-[var(--radius-sm)] glass-pill text-[11px] text-[var(--foreground)] inline-flex items-center gap-1.5 shrink-0"
          >
            <FolderOpen size={11} className="text-[var(--accent)]" />
            <span>Browse Disk...</span>
          </button>
        )}
      </div>

      <div
        onWheel={handleHorizontalWheel}
        className="flex items-center gap-1 overflow-x-auto whitespace-nowrap no-scrollbar"
      >
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'media', label: 'Media' },
            { id: 'docs_data', label: 'Docs & Data' },
            { id: 'code', label: 'Code' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setKindTab(tab.id)}
            className={`h-6 px-2.5 rounded-[var(--radius-xs)] text-[10.5px] shrink-0 transition-all ${
              kindTab === tab.id
                ? 'glass-pill text-[var(--foreground)] font-medium'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="max-h-40 overflow-y-auto hairline-scroll rounded-[var(--radius-sm)] bg-black/25 p-1 space-y-0.5">
        {filtered.length === 0 ? (
          <div className="px-2.5 py-3 text-center text-[11px] text-[var(--muted-foreground)]">
            No matching workspace files.
          </div>
        ) : (
          filtered.map((fp) => {
            const checked = selectedSet.has(fp.toLowerCase());
            const k = classifyFileKind(fp);
            const ext = fileExtension(fp);
            const style = fileExtStyle(ext, k);
            const img = imageUrls[fp.toLowerCase()];
            return (
              <button
                key={fp}
                type="button"
                onClick={() => onToggle(fp)}
                className={`w-full px-2 py-1.5 rounded-[var(--radius-xs)] flex items-center justify-between gap-2 text-left transition-all ${
                  checked ? 'glass-pill text-[var(--foreground)]' : 'hover:bg-white/[0.05] text-foreground/85'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {k === 'image' && img ? (
                    <img
                      src={img}
                      alt={fp}
                      className="w-6 h-6 rounded-[4px] object-cover bg-black/50 shrink-0"
                    />
                  ) : (
                    <span
                      style={{ backgroundColor: style.bg, color: style.color }}
                      className="w-6 h-6 rounded-[4px] font-mono text-[9px] font-semibold inline-flex items-center justify-center shrink-0"
                    >
                      {style.badge}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-medium text-[var(--foreground)] truncate">
                      {fileBasename(fp)}
                    </div>
                    <div className="text-[10px] font-mono text-[var(--muted-foreground)] truncate">
                      {fp}
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-[var(--radius-xs)] text-[10px] shrink-0 inline-flex items-center gap-1 ${
                    checked
                      ? 'bg-[var(--accent)]/20 text-[var(--accent)] font-medium'
                      : 'text-[var(--muted-foreground)]'
                  }`}
                >
                  {checked && <Check size={10} />}
                  <span>{checked ? 'Tagged' : 'Tag'}</span>
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export function MemoryPanel() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const folderName = useWorkspaceStore((s) => s.folderName);
  const memory = useWorkspaceStore((s) => s.projectMemory);
  const personalMemory = useWorkspaceStore((s) => s.personalMemory);
  const pinnedDocs = useWorkspaceStore((s) => s.pinnedDocs);
  const pinnedFacts = useWorkspaceStore((s) => s.pinnedFacts);
  const agentPersonas = useWorkspaceStore((s) => s.agentPersonas);
  const runManifests = useWorkspaceStore((s) => s.runManifests);
  const swarmRuns = useWorkspaceStore((s) => s.swarmRuns);
  const chatSessions = useWorkspaceStore((s) => s.chatSessions);
  const graph = useWorkspaceStore((s) => s.graph);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const files = useWorkspaceStore((s) => s.files);
  const storeMediaPreviews = useWorkspaceStore((s) => s.mediaPreviews);

  const refreshPinnedFacts = useWorkspaceStore((s) => s.refreshPinnedFacts);
  const addPinnedFact = useWorkspaceStore((s) => s.addPinnedFact);
  const verifyPinnedFact = useWorkspaceStore((s) => s.verifyPinnedFact);
  const removePinnedFact = useWorkspaceStore((s) => s.removePinnedFact);
  const refreshPersonalMemory = useWorkspaceStore((s) => s.refreshPersonalMemory);
  const savePersonalMemory = useWorkspaceStore((s) => s.savePersonalMemory);
  const refreshPinnedDocs = useWorkspaceStore((s) => s.refreshPinnedDocs);
  const toggleSessionDocTag = useWorkspaceStore((s) => s.toggleSessionDocTag);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const saveProjectMemory = useWorkspaceStore((s) => s.saveProjectMemory);
  const addMemoryTask = useWorkspaceStore((s) => s.addMemoryTask);
  const toggleMemoryTaskDone = useWorkspaceStore((s) => s.toggleMemoryTaskDone);
  const deleteMemoryTask = useWorkspaceStore((s) => s.deleteMemoryTask);
  const addMemoryDecision = useWorkspaceStore((s) => s.addMemoryDecision);
  const toggleMemoryTaggedFile = useWorkspaceStore((s) => s.toggleMemoryTaggedFile);
  const attachFileToMemoryNode = useWorkspaceStore((s) => s.attachFileToMemoryNode);
  const detachFileFromMemoryNode = useWorkspaceStore((s) => s.detachFileFromMemoryNode);
  const openMediaOrFile = useWorkspaceStore((s) => s.openMediaOrFile);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const [memTab, setMemTab] = useState<'graph' | 'personal' | 'docs'>(() => {
    if (!rootPath) return 'graph';
    const saved = loadCachedWorkspaceActivity(rootPath)?.memoryTab;
    return saved === 'personal' || saved === 'docs' ? saved : 'graph';
  });

  useEffect(() => {
    if (!rootPath) return;
    const saved = loadCachedWorkspaceActivity(rootPath)?.memoryTab;
    setMemTab(saved === 'personal' || saved === 'docs' ? saved : 'graph');
  }, [rootPath]);

  useEffect(() => {
    if (!rootPath) return;
    saveWorkspaceActivity(rootPath, { memoryTab: memTab });
  }, [rootPath, memTab]);
  const [tableDrawerOpen, setTableDrawerOpen] = useState(false);
  const [tableQuery, setTableQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<MemoryTableFilter>('memories');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [addDrawerOpen, setAddDrawerOpen] = useState(false);
  const [inspectorTagPickerOpen, setInspectorTagPickerOpen] = useState(false);
  const [addKind, setAddKind] = useState<AddMemoryKind>('tag_file');
  const [loadedMedia, setLoadedMedia] = useState<Record<string, MediaFilePayload>>({});
  const [dropTargetNodeId, setDropTargetNodeId] = useState<string | null>(null);
  const [canvasDropActive, setCanvasDropActive] = useState(false);

  // Full-bleed graph viewport measurement and pan/zoom/node-drag state
  const graphBoxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const expandedContentRef = useRef<HTMLDivElement>(null);
  const [measuredExpandedHeight, setMeasuredExpandedHeight] = useState<number | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number }>({
    width: 920,
    height: 620,
  });
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(0.76);
  const [panAnimating, setPanAnimating] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isDraggingNode, setIsDraggingNode] = useState(false);
  const [nodeOverrides, setNodeOverrides] = useState<Record<string, MemoryNodePosition>>({});
  const nodeOverridesRef = useRef<Record<string, MemoryNodePosition>>({});
  const layoutSaveTimerRef = useRef<number | null>(null);
  const userMovedCameraRef = useRef(false);
  const dragStateRef = useRef<
    | {
        mode: 'pan';
        startClientX: number;
        startClientY: number;
        startPanX: number;
        startPanY: number;
        moved: boolean;
      }
    | {
        mode: 'node';
        nodeId: string;
        startClientX: number;
        startClientY: number;
        startX: number;
        startY: number;
        wasAlreadySelected: boolean;
        moved: boolean;
      }
    | null
  >(null);

  // Creation / edit drafts
  const [overviewDraft, setOverviewDraft] = useState(memory?.overview ?? '');
  const [newRule, setNewRule] = useState('');
  const [newTask, setNewTask] = useState('');
  const [taskLinkedFiles, setTaskLinkedFiles] = useState<string[]>([]);
  const [newDecision, setNewDecision] = useState('');
  const [newRationale, setNewRationale] = useState('');
  const [decisionLinkedFiles, setDecisionLinkedFiles] = useState<string[]>([]);
  const [factStatement, setFactStatement] = useState('');
  const [factLinkedFiles, setFactLinkedFiles] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const [pmStyle, setPmStyle] = useState('');
  const [pmCommit, setPmCommit] = useState('');
  const [pmStack, setPmStack] = useState('');
  const [pmRules, setPmRules] = useState('');

  const [docUrlDraft, setDocUrlDraft] = useState('');
  const [docTitleDraft, setDocTitleDraft] = useState('');
  const [pinningDoc, setPinningDoc] = useState(false);

  useEffect(() => {
    void refreshPersonalMemory();
    void refreshPinnedDocs();
    void refreshPinnedFacts();
  }, [refreshPersonalMemory, refreshPinnedDocs, refreshPinnedFacts, rootPath]);

  useEffect(() => {
    nodeOverridesRef.current = nodeOverrides;
  }, [nodeOverrides]);

  useEffect(() => {
    setHoveredNodeId(null);
  }, [memTab]);

  const schedulePersistLayout = useCallback(
    (nextOverrides: Record<string, MemoryNodePosition>) => {
      if (!rootPath) return;
      if (layoutSaveTimerRef.current !== null) {
        window.clearTimeout(layoutSaveTimerRef.current);
      }
      layoutSaveTimerRef.current = window.setTimeout(() => {
        layoutSaveTimerRef.current = null;
        void tauriApi.saveMemoryGraphLayout(rootPath, nextOverrides).catch(() => {});
      }, 220);
    },
    [rootPath]
  );

  // Load persisted custom node coordinates from .axonweft/memory/graph_layout.json
  useEffect(() => {
    if (!rootPath) {
      setNodeOverrides({});
      return;
    }
    let cancelled = false;
    const loadLayout = () => {
      void tauriApi
        .loadMemoryGraphLayout(rootPath)
        .then((saved) => {
          if (!cancelled && saved && typeof saved === 'object') {
            setNodeOverrides(saved);
          }
        })
        .catch(() => {});
    };
    loadLayout();
    const onExternalLayout = () => {
      if (!dragStateRef.current) loadLayout();
    };
    window.addEventListener('axonweft-memory-layout-changed', onExternalLayout);
    return () => {
      cancelled = true;
      window.removeEventListener('axonweft-memory-layout-changed', onExternalLayout);
      if (layoutSaveTimerRef.current !== null) {
        window.clearTimeout(layoutSaveTimerRef.current);
        layoutSaveTimerRef.current = null;
      }
    };
  }, [rootPath]);

  useEffect(() => {
    if (!personalMemory) return;
    setPmStyle(personalMemory.codingStyle ?? '');
    setPmCommit(personalMemory.commitConventions ?? '');
    setPmStack((personalMemory.preferredStack ?? []).join(', '));
    setPmRules((personalMemory.globalRules ?? []).join('\n'));
  }, [personalMemory]);

  useEffect(() => {
    setOverviewDraft(memory?.overview ?? '');
  }, [memory?.overview]);

  useEffect(() => {
    setInspectorTagPickerOpen(false);
    setMeasuredExpandedHeight(null);
  }, [selectedNodeId]);

  useEffect(() => {
    setMeasuredExpandedHeight(null);
  }, [inspectorTagPickerOpen, addDrawerOpen]);

  // Dismiss drawers or node inspector cleanly with Escape
  useEffect(() => {
    if (memTab !== 'graph') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (addDrawerOpen) {
        setAddDrawerOpen(false);
      } else if (tableDrawerOpen) {
        setTableDrawerOpen(false);
      } else if (selectedNodeId) {
        setSelectedNodeId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [memTab, addDrawerOpen, tableDrawerOpen, selectedNodeId]);

  const mergedMediaPreviews = useMemo(
    () => ({ ...loadedMedia, ...storeMediaPreviews }),
    [loadedMedia, storeMediaPreviews]
  );

  // Build deterministic Blob/asset URLs for all image files in memory/workspace
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    const createdBlobUrls: string[] = [];
    const next: Record<string, string> = {};
    for (const [key, media] of Object.entries(mergedMediaPreviews)) {
      const normKey = key.replace(/\\/g, '/').toLowerCase();
      if (media?.kind === 'image' && media.base64Data) {
        try {
          const url = base64ToBlobUrl(media.base64Data, media.mimeType || 'image/png');
          createdBlobUrls.push(url);
          next[normKey] = url;
          if (media.path) {
            next[media.path.replace(/\\/g, '/').toLowerCase()] = url;
          }
        } catch {
          // Skip malformed base64 payload safely
        }
      }
    }
    if (!next['src/assets/axonweft-icon.png']) {
      next['src/assets/axonweft-icon.png'] = axonIconUrl;
    }
    setImageUrls(next);
    return () => {
      for (const u of createdBlobUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [mergedMediaPreviews]);

  // Keep SVG user units aligned 1:1 with the full-bleed graph container
  useEffect(() => {
    const el = graphBoxRef.current;
    if (!el) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setViewport({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [memTab]);

  const knowledgeGraph = useMemo(
    () =>
      buildMemoryKnowledgeGraph({
        folderName,
        memory,
        pinnedFacts,
        pinnedDocs,
        personalMemory,
        agentPersonas,
        runManifests,
        swarmRuns,
        chatSessions,
        flowNodes: graph?.nodes ?? [],
        gitStatus,
        mediaPreviews: mergedMediaPreviews,
      }),
    [
      folderName,
      memory,
      pinnedFacts,
      pinnedDocs,
      personalMemory,
      agentPersonas,
      runManifests,
      swarmRuns,
      chatSessions,
      graph?.nodes,
      gitStatus,
      mergedMediaPreviews,
    ]
  );

  // Quietly load actual image thumbnails and code previews in Tauri desktop runtime
  useEffect(() => {
    if (!rootPath || typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
    const missingPaths = knowledgeGraph.nodes
      .filter((n) => n.kind === 'file' && n.meta?.filePath)
      .map((n) => n.meta!.filePath!)
      .filter((fp) => !mergedMediaPreviews[fp] && !loadedMedia[fp])
      .slice(0, 20);
    if (missingPaths.length === 0) return;

    let cancelled = false;
    void Promise.all(
      missingPaths.map(async (fp) => {
        try {
          const media = await tauriApi.readMediaFile(rootPath, fp);
          if (!cancelled && media) {
            setLoadedMedia((prev) => (prev[fp] ? prev : { ...prev, [fp]: media }));
          }
        } catch {
          // Ignore unreadable or deleted files gracefully
        }
      })
    );
    return () => {
      cancelled = true;
    };
  }, [rootPath, knowledgeGraph.nodes, mergedMediaPreviews, loadedMedia]);

  const workspaceFilePaths = useMemo(() => {
    const set = new Set<string>();
    for (const f of files) {
      if (!f.isDir && !f.isAxonweft) {
        set.add(f.path.replace(/\\/g, '/'));
      }
    }
    for (const key of Object.keys(mergedMediaPreviews)) {
      set.add(key.replace(/\\/g, '/'));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [files, mergedMediaPreviews]);

  const adjacency = useMemo(() => {
    const map = new Map<string, { neighborId: string; relation: string }[]>();
    for (const e of knowledgeGraph.edges) {
      if (!map.has(e.source)) map.set(e.source, []);
      if (!map.has(e.target)) map.set(e.target, []);
      map.get(e.source)!.push({ neighborId: e.target, relation: e.relation });
      map.get(e.target)!.push({ neighborId: e.source, relation: e.relation });
    }
    return map;
  }, [knowledgeGraph.edges]);

  // Base card coordinates with persisted user overrides (before temporary push-aside)
  const baseNodesWithPos = useMemo(
    () =>
      knowledgeGraph.nodes.map((n) => {
        const ov = nodeOverrides[n.id];
        return ov ? { ...n, x: ov.x, y: ov.y } : n;
      }),
    [knowledgeGraph.nodes, nodeOverrides]
  );

  const baseNodeMap = useMemo(
    () => new Map(baseNodesWithPos.map((n) => [n.id, n])),
    [baseNodesWithPos]
  );

  const expandedNodeId = selectedNodeId && !addDrawerOpen ? selectedNodeId : null;

  const activeExpandedDims = useMemo(() => {
    if (!expandedNodeId) return null;
    const target = baseNodeMap.get(expandedNodeId);
    if (!target) return null;
    const connCount = (adjacency.get(target.id) ?? []).length;
    const hasImg = Boolean(
      target.kind === 'file' &&
        target.meta?.fileKind === 'image' &&
        target.meta?.filePath &&
        imageUrls[target.meta.filePath.toLowerCase()]
    );
    const hasCode = Boolean(target.kind === 'file' && target.meta?.codeSnippet);
    const hasActions = Boolean(
      target.meta?.filePath ||
        target.kind === 'hub' ||
        target.kind === 'decision' ||
        target.kind === 'fact' ||
        target.kind === 'task' ||
        target.meta?.ruleIndex !== undefined ||
        target.meta?.docUrl
    );
    const estimated = estimateExpandedCardDimensions(
      target,
      connCount,
      inspectorTagPickerOpen,
      hasImg,
      hasCode,
      hasActions
    );
    return {
      width: estimated.width,
      height: measuredExpandedHeight ?? estimated.height,
    };
  }, [expandedNodeId, baseNodeMap, adjacency, imageUrls, inspectorTagPickerOpen, measuredExpandedHeight]);

  const nodesWithPos = useMemo(
    () => resolveExpandedCardLayout(baseNodesWithPos, expandedNodeId, activeExpandedDims),
    [baseNodesWithPos, expandedNodeId, activeExpandedDims]
  );

  const nodeMap = useMemo(
    () => new Map(nodesWithPos.map((n) => [n.id, n])),
    [nodesWithPos]
  );

  // Paint the expanded card last in SVG DOM order so it sits cleanly above siblings during transitions
  const orderedNodesForRender = useMemo(() => {
    if (!expandedNodeId) return nodesWithPos;
    const rest: MemoryGraphNode[] = [];
    let expanded: MemoryGraphNode | null = null;
    for (const n of nodesWithPos) {
      if (n.id === expandedNodeId) {
        expanded = n;
      } else {
        rest.push(n);
      }
    }
    return expanded ? [...rest, expanded] : nodesWithPos;
  }, [nodesWithPos, expandedNodeId]);

  // Measure the expanded card's natural zoom-independent inner height for exact SVG sizing
  useEffect(() => {
    if (!expandedNodeId) return;
    const el = expandedContentRef.current;
    if (!el) return;
    const syncHeight = () => {
      const next = Math.max(140, Math.min(440, Math.ceil(el.offsetHeight) + 2));
      setMeasuredExpandedHeight((prev) =>
        prev !== null && Math.abs(prev - next) < 2 ? prev : next
      );
    };
    syncHeight();
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [expandedNodeId, inspectorTagPickerOpen, knowledgeGraph.nodes]);

  // Auto-fit card constellation cleanly on load or resize until user moves camera
  useEffect(() => {
    if (userMovedCameraRef.current || selectedNodeId) return;
    const fit = computeMemoryGraphFit(baseNodesWithPos, viewport.width, viewport.height);
    setZoom(fit.zoom);
    setPan({ x: fit.panX, y: fit.panY });
  }, [baseNodesWithPos, viewport.width, viewport.height, selectedNodeId]);

  const memoryCount = useMemo(
    () => nodesWithPos.filter((n) => n.isMemory).length,
    [nodesWithPos]
  );
  const fileCount = useMemo(
    () => nodesWithPos.filter((n) => n.kind === 'file').length,
    [nodesWithPos]
  );
  const actorCount = nodesWithPos.length - memoryCount - fileCount;

  const filteredTableNodes = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    return nodesWithPos
      .filter((n) => {
        if (!q || kindFilter !== 'memories') {
          if (!matchesTableFilter(n, kindFilter)) return false;
        }
        if (!q) return true;
        const editorNames = (n.meta?.editors ?? []).map((e) => e.label.toLowerCase()).join(' ');
        return (
          n.fullTitle.toLowerCase().includes(q) ||
          n.subtitle.toLowerCase().includes(q) ||
          n.detail.toLowerCase().includes(q) ||
          (n.meta?.filePath ?? '').toLowerCase().includes(q) ||
          editorNames.includes(q) ||
          MEMORY_KIND_META[n.kind].label.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const orderDiff = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
        if (orderDiff !== 0) return orderDiff;
        return b.degree - a.degree || a.fullTitle.localeCompare(b.fullTitle);
      });
  }, [nodesWithPos, tableQuery, kindFilter]);

  const matchedNodeIds = useMemo(() => {
    if (!tableDrawerOpen) return null;
    if (!tableQuery.trim() && (kindFilter === 'memories' || kindFilter === 'all')) return null;
    return new Set(filteredTableNodes.map((n) => n.id));
  }, [tableDrawerOpen, filteredTableNodes, tableQuery, kindFilter]);

  const focusNodeInGraph = useCallback(
    (node: MemoryGraphNode, fromDrawer = false) => {
      userMovedCameraRef.current = true;
      setSelectedNodeId(node.id);
      setAddDrawerOpen(false);
      const willCloseDrawer = fromDrawer && viewport.width < 760;
      if (willCloseDrawer) {
        setTableDrawerOpen(false);
      }
      const drawerStaysOpen = tableDrawerOpen && !willCloseDrawer;
      const targetBase = baseNodeMap.get(node.id) ?? node;
      const targetZoom = Math.max(zoom, 0.9);
      const xOffset = viewport.width >= 760 && drawerStaysOpen ? 150 : 0;
      setPanAnimating(true);
      setZoom(targetZoom);
      setPan({ x: -targetBase.x * targetZoom + xOffset, y: -targetBase.y * targetZoom });
      window.setTimeout(() => setPanAnimating(false), 380);
    },
    [zoom, viewport.width, tableDrawerOpen, baseNodeMap]
  );

  const resetGraphView = useCallback(() => {
    userMovedCameraRef.current = false;
    setSelectedNodeId(null);
    const fit = computeMemoryGraphFit(baseNodesWithPos, viewport.width, viewport.height);
    setPanAnimating(true);
    setZoom(fit.zoom);
    setPan({ x: fit.panX, y: fit.panY });
    window.setTimeout(() => setPanAnimating(false), 380);
  }, [baseNodesWithPos, viewport.width, viewport.height]);

  const clearCustomLayout = useCallback(() => {
    userMovedCameraRef.current = false;
    setNodeOverrides({});
    if (rootPath) {
      void tauriApi.saveMemoryGraphLayout(rootPath, {}).catch(() => {});
    }
    const fit = computeMemoryGraphFit(knowledgeGraph.nodes, viewport.width, viewport.height);
    setPanAnimating(true);
    setZoom(fit.zoom);
    setPan({ x: fit.panX, y: fit.panY });
    window.setTimeout(() => setPanAnimating(false), 380);
  }, [knowledgeGraph.nodes, viewport.width, viewport.height, rootPath]);

  const handleSvgPointerDown = (ev: React.PointerEvent<SVGSVGElement>) => {
    if (ev.button === 1) {
      // Middle mouse button hold-drag pans the graph from anywhere (including over cards)
      ev.preventDefault();
      ev.currentTarget.setPointerCapture(ev.pointerId);
      setHoveredNodeId(null);
      setPanAnimating(false);
      setIsPanning(true);
      dragStateRef.current = {
        mode: 'pan',
        startClientX: ev.clientX,
        startClientY: ev.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
        moved: false,
      };
      return;
    }

    if (ev.button === 0 && !(ev.target as HTMLElement).closest('[data-mem-node]')) {
      // Left click on empty graph space clears open drawers and node inspector
      if (tableDrawerOpen) setTableDrawerOpen(false);
      if (addDrawerOpen) setAddDrawerOpen(false);
      if (selectedNodeId) setSelectedNodeId(null);
    }
  };

  const handleNodePointerDown = (ev: React.PointerEvent, node: MemoryGraphNode) => {
    if (ev.button !== 0) return;
    // Allow interactive controls inside expanded cards to handle clicks and inputs natively
    const targetEl = ev.target as HTMLElement | null;
    if (targetEl?.closest('button, input, textarea, a, [data-no-card-drag="true"]')) {
      ev.stopPropagation();
      return;
    }
    ev.stopPropagation();
    svgRef.current?.setPointerCapture(ev.pointerId);
    userMovedCameraRef.current = true;
    setHoveredNodeId(null);
    setPanAnimating(false);
    const wasAlreadySelected = selectedNodeId === node.id && !addDrawerOpen;
    if (!wasAlreadySelected) {
      setSelectedNodeId(node.id);
    }
    setAddDrawerOpen(false);
    const baseNode = baseNodeMap.get(node.id) ?? node;
    dragStateRef.current = {
      mode: 'node',
      nodeId: node.id,
      startClientX: ev.clientX,
      startClientY: ev.clientY,
      startX: baseNode.x,
      startY: baseNode.y,
      wasAlreadySelected,
      moved: false,
    };
  };

  const handleSvgPointerMove = (ev: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const dx = ev.clientX - drag.startClientX;
    const dy = ev.clientY - drag.startClientY;
    const threshold = drag.mode === 'pan' ? 1 : 4;
    if (!drag.moved && Math.hypot(dx, dy) >= threshold) {
      drag.moved = true;
      userMovedCameraRef.current = true;
      if (drag.mode === 'node') {
        setIsDraggingNode(true);
      }
    }
    if (!drag.moved) return;
    if (drag.mode === 'pan') {
      setPan({ x: drag.startPanX + dx, y: drag.startPanY + dy });
    } else {
      setNodeOverrides((prev) => ({
        ...prev,
        [drag.nodeId]: {
          x: drag.startX + dx / zoom,
          y: drag.startY + dy / zoom,
        },
      }));
    }
  };

  const handleSvgPointerUp = () => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    setIsPanning(false);
    setIsDraggingNode(false);
    if (drag?.mode === 'node') {
      if (drag.moved) {
        schedulePersistLayout(nodeOverridesRef.current);
      } else if (drag.wasAlreadySelected) {
        setSelectedNodeId(null);
      }
    }
  };

  const handleGraphWheel = (ev: React.WheelEvent<SVGSVGElement>) => {
    userMovedCameraRef.current = true;
    const factor = ev.deltaY < 0 ? 1.1 : 0.91;
    setZoom((z) => Math.max(0.32, Math.min(2.2, Number((z * factor).toFixed(3)))));
  };

  const isAttachableKind = (kind?: string | null): boolean =>
    kind === 'hub' || kind === 'decision' || kind === 'fact' || kind === 'task';

  const hasFileDragPayload = (dt: DataTransfer): boolean =>
    dt.types.includes('application/x-axonweft-item') || dt.types.includes('Files');

  const handleGraphDragOver = (ev: React.DragEvent<HTMLDivElement>) => {
    if (!hasFileDragPayload(ev.dataTransfer)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
    setCanvasDropActive(true);
    const hit = (ev.target as HTMLElement | null)?.closest('[data-mem-node]');
    const hitId = hit?.getAttribute('data-mem-node') ?? null;
    const hitKind = hit?.getAttribute('data-mem-kind') ?? null;
    setDropTargetNodeId(hitId && isAttachableKind(hitKind) ? hitId : null);
  };

  const handleGraphDragLeave = (ev: React.DragEvent<HTMLDivElement>) => {
    if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
      setCanvasDropActive(false);
      setDropTargetNodeId(null);
    }
  };

  const handleGraphDrop = (ev: React.DragEvent<HTMLDivElement>) => {
    if (!hasFileDragPayload(ev.dataTransfer)) return;
    ev.preventDefault();
    setCanvasDropActive(false);
    const currentDropTarget = dropTargetNodeId;
    setDropTargetNodeId(null);

    const droppedPaths: string[] = [];
    const rawItem = ev.dataTransfer.getData('application/x-axonweft-item');
    if (rawItem) {
      try {
        const parsed = JSON.parse(rawItem) as { kind?: string; path?: string };
        if (parsed.kind === 'file' && parsed.path) {
          droppedPaths.push(normalizeFileForWorkspace(parsed.path, rootPath));
        }
      } catch {
        // Ignore malformed custom drag payload.
      }
    }
    if (droppedPaths.length === 0 && ev.dataTransfer.files.length > 0) {
      for (const file of Array.from(ev.dataTransfer.files)) {
        const maybePath = (file as File & { path?: string }).path || file.name;
        if (maybePath) droppedPaths.push(normalizeFileForWorkspace(maybePath, rootPath));
      }
    }
    if (droppedPaths.length === 0) return;

    const hitEl = (ev.target as HTMLElement | null)?.closest('[data-mem-node]');
    const hitId = hitEl?.getAttribute('data-mem-node') ?? currentDropTarget;
    const hitKind = hitEl?.getAttribute('data-mem-kind') ?? (hitId ? nodeMap.get(hitId)?.kind : null);

    if (hitId && isAttachableKind(hitKind)) {
      const targetNode = nodeMap.get(hitId);
      for (const fp of droppedPaths) {
        void attachFileToMemoryNode(hitId, fp);
      }
      setSelectedNodeId(hitId);
      const label = droppedPaths.length === 1 ? fileBasename(droppedPaths[0]) : `${droppedPaths.length} files`;
      showToast(`Linked ${label} to ${targetNode?.label ?? 'Memory'}`, 'success');
      return;
    }

    const box = graphBoxRef.current?.getBoundingClientRect();
    const baseWorldX = box
      ? Math.round(((ev.clientX - box.left - viewport.width / 2 - pan.x) / zoom) * 10) / 10
      : 0;
    const baseWorldY = box
      ? Math.round(((ev.clientY - box.top - viewport.height / 2 - pan.y) / zoom) * 10) / 10
      : 0;

    const nextOverrides: Record<string, MemoryNodePosition> = { ...nodeOverridesRef.current };
    let lastNodeId: string | null = null;
    droppedPaths.forEach((fp, idx) => {
      void attachFileToMemoryNode('hub:project', fp);
      const fid = `file:${fp.toLowerCase()}`;
      nextOverrides[fid] = {
        x: Math.round((baseWorldX + idx * 32) * 10) / 10,
        y: Math.round((baseWorldY + idx * 24) * 10) / 10,
      };
      lastNodeId = fid;
    });
    userMovedCameraRef.current = true;
    setNodeOverrides(nextOverrides);
    schedulePersistLayout(nextOverrides);
    if (lastNodeId) setSelectedNodeId(lastNodeId);
    const label = droppedPaths.length === 1 ? fileBasename(droppedPaths[0]) : `${droppedPaths.length} files`;
    showToast(`Tagged ${label} on Memory Graph`, 'success');
  };

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) ?? null : null;
  const activeFocusId = selectedNodeId;
  const focusNeighbors = useMemo(() => {
    if (!activeFocusId) return null;
    const set = new Set<string>([activeFocusId]);
    for (const entry of adjacency.get(activeFocusId) ?? []) {
      set.add(entry.neighborId);
    }
    return set;
  }, [activeFocusId, adjacency]);

  const hoverNeighbors = useMemo(() => {
    if (!hoveredNodeId || hoveredNodeId === selectedNodeId) return null;
    const set = new Set<string>();
    for (const entry of adjacency.get(hoveredNodeId) ?? []) {
      set.add(entry.neighborId);
    }
    return set;
  }, [hoveredNodeId, selectedNodeId, adjacency]);

  const selectedAttachedPaths = useMemo(() => {
    if (!selectedNode || !memory) return [];
    if (selectedNode.kind === 'hub') return memory.taggedFiles ?? [];
    return selectedNode.meta?.linkedFiles ?? [];
  }, [selectedNode, memory]);

  if (!memory) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-6 text-xs text-[var(--muted-foreground)] bg-transparent">
        Open a project folder to tag files, images, decisions, and explore how AI models and agents connect.
      </div>
    );
  }

  const handleSaveOverview = async () => {
    setSaving(true);
    await saveProjectMemory({ ...memory, overview: overviewDraft });
    setSaving(false);
    setAddDrawerOpen(false);
  };

  const handleAddRule = async () => {
    const clean = newRule.trim();
    if (!clean) return;
    setNewRule('');
    await saveProjectMemory({ ...memory, conventions: [...memory.conventions, clean] });
    setAddDrawerOpen(false);
  };

  const handleRemoveRule = async (idx: number) => {
    await saveProjectMemory({
      ...memory,
      conventions: memory.conventions.filter((_, i) => i !== idx),
    });
    setSelectedNodeId(null);
  };

  const handleAddTask = async () => {
    const clean = newTask.trim();
    if (!clean) return;
    setNewTask('');
    const filesCopy = [...taskLinkedFiles];
    setTaskLinkedFiles([]);
    await addMemoryTask(clean, filesCopy);
    setAddDrawerOpen(false);
  };

  const handleAddDecision = async () => {
    const clean = newDecision.trim();
    if (!clean) return;
    setNewDecision('');
    setNewRationale('');
    const filesCopy = [...decisionLinkedFiles];
    setDecisionLinkedFiles([]);
    await addMemoryDecision(clean, newRationale, filesCopy);
    setAddDrawerOpen(false);
  };

  const handleRemoveDecision = async (id: string) => {
    await saveProjectMemory({
      ...memory,
      decisions: memory.decisions.filter((d) => d.id !== id),
    });
    setSelectedNodeId(null);
  };

  const toggleDraftFile = (setter: React.Dispatch<React.SetStateAction<string[]>>, fp: string) => {
    setter((prev) =>
      prev.some((p) => p.toLowerCase() === fp.toLowerCase())
        ? prev.filter((p) => p.toLowerCase() !== fp.toLowerCase())
        : [...prev, fp]
    );
  };

  const selectedConnections = selectedNode
    ? (adjacency.get(selectedNode.id) ?? [])
        .map((entry) => {
          const node = nodeMap.get(entry.neighborId);
          return node ? { node, relation: entry.relation } : null;
        })
        .filter((x): x is { node: MemoryGraphNode; relation: string } => Boolean(x))
        .sort((a, b) => {
          if (a.relation === 'context' && b.relation !== 'context') return 1;
          if (b.relation === 'context' && a.relation !== 'context') return -1;
          return a.node.fullTitle.localeCompare(b.node.fullTitle);
        })
    : [];

  const canAttachFilesToSelected =
    selectedNode !== null &&
    (selectedNode.kind === 'hub' ||
      selectedNode.kind === 'decision' ||
      selectedNode.kind === 'fact' ||
      selectedNode.kind === 'task');

  return (
    <div className="relative flex-1 min-h-0 flex flex-col bg-transparent overflow-hidden">
      {/* Minimal Top Bar matching Canvas & Chat Drawer Pattern */}
      <div className="h-9 px-2.5 bg-white/[0.018] shadow-[0_3px_10px_-6px_rgba(0,2,12,0.42)] flex items-center justify-between gap-2 shrink-0 select-none">
        <div
          onWheel={handleHorizontalWheel}
          className="flex-1 flex items-center gap-1 min-w-0 overflow-x-auto whitespace-nowrap no-scrollbar"
        >
          {memTab === 'graph' && (
            <button
              type="button"
              title={tableDrawerOpen ? 'Close Memory List' : 'Open Memory List'}
              aria-label="Memory List"
              onClick={() => {
                setAddDrawerOpen(false);
                setTableDrawerOpen((o) => !o);
              }}
              className={`h-7 px-2 rounded-[var(--radius-xs)] inline-flex items-center gap-1.5 text-xs transition-colors shrink-0 mr-1 ${
                tableDrawerOpen
                  ? 'glass-neu-tile-active text-[var(--accent)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.07]'
              }`}
            >
              {tableDrawerOpen ? (
                <PanelLeftClose size={14} strokeWidth={1.75} />
              ) : (
                <PanelLeft size={14} strokeWidth={1.75} />
              )}
              <span>List</span>
            </button>
          )}

          {(
            [
              { id: 'graph', label: 'Graph', Icon: Network },
              { id: 'personal', label: 'Preferences', Icon: User },
              { id: 'docs', label: `Docs (${pinnedDocs.length})`, Icon: BookOpen },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = memTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setMemTab(id)}
                className={`h-7 px-2.5 rounded-[var(--radius-sm)] text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all ${
                  active
                    ? 'glass-pill text-[var(--foreground)] font-medium'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.05]'
                }`}
              >
                <Icon
                  size={12}
                  strokeWidth={1.75}
                  className={active ? 'text-[var(--accent)] shrink-0' : 'opacity-75 shrink-0'}
                />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {memTab === 'graph' && (
            <button
              type="button"
              onClick={() => {
                setTableDrawerOpen(false);
                setAddDrawerOpen((o) => !o);
              }}
              className={`h-7 px-2.5 rounded-[var(--radius-sm)] text-xs inline-flex items-center gap-1 transition-all shrink-0 ${
                addDrawerOpen ? 'glass-gem font-medium' : 'glass-pill text-[var(--foreground)]'
              }`}
            >
              <Plus size={12} strokeWidth={2} />
              <span>Add</span>
            </button>
          )}
        </div>
      </div>

      {memTab === 'personal' ? (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-5 text-xs">
          <div className="max-w-3xl mx-auto rounded-2xl glass-card p-5 space-y-4">
            <div>
              <div className="font-semibold text-[var(--foreground)]">My Preferences (Across All Projects)</div>
              <div className="text-xs text-[var(--muted-foreground)] mt-1 leading-relaxed">
                Your coding style, favorite stack, commit format, and global rules. Saved in ~/.axonweft/personal_memory.json and automatically shared with every AI model in every folder you open.
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] text-[var(--muted-foreground)]">Coding Style &amp; Preferences</label>
              <textarea
                rows={3}
                value={pmStyle}
                onChange={(ev) => setPmStyle(ev.target.value)}
                placeholder="e.g. Prefer clean modular TypeScript, strict error handling, concise naming..."
                className="w-full p-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-[11px] text-[var(--muted-foreground)]">Preferred Stack (comma-separated)</label>
                <input
                  type="text"
                  value={pmStack}
                  onChange={(ev) => setPmStack(ev.target.value)}
                  placeholder="TypeScript, React, Rust, Tailwind"
                  className="w-full h-9 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[11px] text-[var(--muted-foreground)]">Commit Conventions</label>
                <input
                  type="text"
                  value={pmCommit}
                  onChange={(ev) => setPmCommit(ev.target.value)}
                  placeholder="Conventional Commits (feat:, fix:, chore:)"
                  className="w-full h-9 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] text-[var(--muted-foreground)]">Global Rules (one per line)</label>
              <textarea
                rows={4}
                value={pmRules}
                onChange={(ev) => setPmRules(ev.target.value)}
                placeholder="Never commit secrets&#10;Always run tests before declaring done"
                className="w-full p-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  void savePersonalMemory({
                    codingStyle: pmStyle,
                    commitConventions: pmCommit,
                    preferredStack: pmStack
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                    globalRules: pmRules
                      .split('\n')
                      .map((s) => s.trim())
                      .filter(Boolean),
                    updatedAt: new Date().toISOString(),
                  })
                }
                className="h-9 px-4 rounded-xl glass-gem text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Save size={12} /> Save Preferences
              </button>
            </div>
          </div>
        </div>
      ) : memTab === 'docs' ? (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-5 text-xs">
          <div className="max-w-3xl mx-auto space-y-4">
            <div className="rounded-2xl glass-card p-5 space-y-3">
              <div>
                <div className="font-semibold text-[var(--foreground)] flex items-center gap-1.5">
                  <Globe size={13} className="text-[var(--accent)]" />
                  <span>Save Documentation Pages (@docs)</span>
                </div>
                <div className="text-xs text-[var(--muted-foreground)] mt-1 leading-relaxed">
                  Pin official docs locally so you can tag them with @docs in Chat instead of relying on stale model knowledge.
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px_auto] gap-2.5">
                <input
                  type="text"
                  value={docUrlDraft}
                  onChange={(ev) => setDocUrlDraft(ev.target.value)}
                  placeholder="https://docs.rs/... or https://react.dev/..."
                  className="h-9 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                />
                <input
                  type="text"
                  value={docTitleDraft}
                  onChange={(ev) => setDocTitleDraft(ev.target.value)}
                  placeholder="Short title (optional)"
                  className="h-9 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={pinningDoc || !docUrlDraft.trim() || !rootPath}
                  onClick={async () => {
                    if (!rootPath || !docUrlDraft.trim()) return;
                    setPinningDoc(true);
                    try {
                      await tauriApi.addPinnedDoc(rootPath, docUrlDraft.trim(), docTitleDraft.trim() || null);
                      setDocUrlDraft('');
                      setDocTitleDraft('');
                      await refreshPinnedDocs();
                      showToast('Fetched & pinned doc locally for @docs', 'success');
                    } catch (err) {
                      showToast(formatIpcError(err), 'error');
                    } finally {
                      setPinningDoc(false);
                    }
                  }}
                  className="h-9 px-4 rounded-xl glass-gem text-xs font-medium inline-flex items-center gap-1 disabled:opacity-40"
                >
                  {pinningDoc ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                  <span>Pin Doc</span>
                </button>
              </div>
            </div>
            {pinnedDocs.length === 0 ? (
              <div className="rounded-xl glass-well p-6 text-center text-xs text-[var(--muted-foreground)]">
                No reference docs saved yet. Paste any documentation URL above to cache it for this workspace.
              </div>
            ) : (
              <div className="space-y-2.5">
                {pinnedDocs.map((doc) => (
                  <div key={doc.id} className="rounded-xl glass-card p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--foreground)] truncate">{doc.title}</div>
                        <div className="font-mono text-[10.5px] text-[var(--muted-foreground)] truncate">
                          {doc.url} ({(doc.byteSize / 1024).toFixed(1)} KB)
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            toggleSessionDocTag(doc.id);
                            showToast(`Toggled @${doc.title} in active Chat`, 'info');
                          }}
                          className="h-7 px-2.5 rounded-lg glass-pill text-xs text-[var(--accent)]"
                        >
                          Tag in Chat
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!rootPath) return;
                            await tauriApi.removePinnedDoc(rootPath, doc.id);
                            await refreshPinnedDocs();
                          }}
                          className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)]"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <div className="text-xs text-[var(--muted-foreground)] line-clamp-2">
                      {doc.excerpt}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Full-Bleed Visual Graph Canvas with Non-Space-Taking Floating Drawers */
        <div
          ref={graphBoxRef}
          onDragOver={handleGraphDragOver}
          onDragLeave={handleGraphDragLeave}
          onDrop={handleGraphDrop}
          className={`relative flex-1 min-h-0 w-full overflow-hidden bg-black/[0.24] select-none transition-shadow ${
            canvasDropActive && !dropTargetNodeId
              ? 'shadow-[inset_0_0_0_2px_var(--accent)]'
              : ''
          }`}
        >
          <svg
            ref={svgRef}
            onMouseDown={(ev) => {
              if (ev.button === 1) ev.preventDefault();
            }}
            onAuxClick={(ev) => {
              if (ev.button === 1) ev.preventDefault();
            }}
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerCancel={handleSvgPointerUp}
            onWheel={handleGraphWheel}
            className={`w-full h-full ${isPanning ? 'cursor-grabbing' : 'cursor-default'}`}
            viewBox={`0 0 ${viewport.width} ${viewport.height}`}
          >
            <g
              transform={`translate(${viewport.width / 2 + pan.x}, ${viewport.height / 2 + pan.y}) scale(${zoom})`}
              style={{
                transition: panAnimating ? 'transform 340ms cubic-bezier(0.16, 1, 0.3, 1)' : 'none',
              }}
            >
              {/* Border-Clipped Interconnected Wires */}
              {knowledgeGraph.edges.map((edge) => {
                const src = nodeMap.get(edge.source);
                const tgt = nodeMap.get(edge.target);
                if (!src || !tgt) return null;
                const pts = computeEdgeBorderPoints(src, tgt);
                const isHighlighted =
                  focusNeighbors !== null
                    ? edge.source === activeFocusId || edge.target === activeFocusId
                    : matchedNodeIds !== null
                      ? matchedNodeIds.has(edge.source) || matchedNodeIds.has(edge.target)
                      : false;
                const isHoverPreview = Boolean(
                  !isHighlighted &&
                    hoveredNodeId &&
                    hoveredNodeId !== selectedNodeId &&
                    (edge.source === hoveredNodeId || edge.target === hoveredNodeId)
                );
                const isDimmed =
                  !isHoverPreview &&
                  ((focusNeighbors !== null && !isHighlighted) ||
                    (focusNeighbors === null && matchedNodeIds !== null && !isHighlighted));

                return (
                  <line
                    key={edge.id}
                    x1={pts.x1}
                    y1={pts.y1}
                    x2={pts.x2}
                    y2={pts.y2}
                    className={isHighlighted && selectedNodeId ? 'memory-wire-active' : undefined}
                    stroke={
                      isHighlighted
                        ? edge.relation === 'edited'
                          ? '#38bdf8'
                          : 'var(--accent)'
                        : isHoverPreview
                          ? '#7dd3fc'
                          : 'rgba(186, 206, 232, 0.25)'
                    }
                    strokeWidth={isHighlighted ? 1.85 : isHoverPreview ? 1.6 : 1}
                    strokeOpacity={isDimmed ? 0.08 : isHighlighted ? 0.92 : isHoverPreview ? 0.88 : 0.45}
                    style={{ transition: 'stroke 160ms ease, stroke-opacity 160ms ease, stroke-width 160ms ease' }}
                  />
                );
              })}

              {/* Midpoint Relation Badges on Highlighted 1-Hop Wires */}
              {activeFocusId &&
                knowledgeGraph.edges.map((edge) => {
                  if (edge.relation === 'context') return null;
                  if (edge.source !== activeFocusId && edge.target !== activeFocusId) return null;
                  const src = nodeMap.get(edge.source);
                  const tgt = nodeMap.get(edge.target);
                  if (!src || !tgt) return null;
                  const pts = computeEdgeBorderPoints(src, tgt);
                  const pillW = Math.max(44, edge.relation.length * 6.5 + 14);
                  // Hide midpoint pills on short wires so badges never clip behind card borders
                  if (Math.hypot(pts.x2 - pts.x1, pts.y2 - pts.y1) < pillW + 12) return null;
                  return (
                    <g
                      key={`rel:${edge.id}`}
                      transform={`translate(${pts.mx}, ${pts.my})`}
                      style={{ pointerEvents: 'none' }}
                    >
                      <rect
                        x={-pillW / 2}
                        y={-9.5}
                        width={pillW}
                        height={19}
                        rx={5}
                        fill="rgba(7, 14, 28, 0.94)"
                        stroke="rgba(56, 189, 248, 0.58)"
                        strokeWidth={1}
                      />
                      <text
                        y={3.5}
                        textAnchor="middle"
                        fill="#bae6fd"
                        fontSize={9.5}
                        fontWeight={600}
                        style={{ userSelect: 'none' }}
                      >
                        {edge.relation}
                      </text>
                    </g>
                  );
                })}

              {/* Rich Inline-Expandable Visual Cards (Actual Images, Code Cards, Provider Icons, Agent Badges) */}
              {orderedNodesForRender.map((node) => {
                const isSelected = selectedNodeId === node.id;
                const isExpanded = isSelected && !addDrawerOpen;
                const isHovered = hoveredNodeId === node.id;
                const isHoverNeighbor = Boolean(
                  !isSelected && !isHovered && hoverNeighbors?.has(node.id)
                );
                const isDropTarget = dropTargetNodeId === node.id;
                const isInFocus = focusNeighbors ? focusNeighbors.has(node.id) : true;
                const isMatched = matchedNodeIds ? matchedNodeIds.has(node.id) : true;
                const dimmed =
                  (focusNeighbors !== null && !isInFocus) ||
                  (focusNeighbors === null && matchedNodeIds !== null && !isMatched);
                const isImage = node.kind === 'file' && node.meta?.fileKind === 'image';
                const cardImgUrl = node.meta?.filePath
                  ? imageUrls[node.meta.filePath.toLowerCase()]
                  : undefined;
                const primaryEditor = node.meta?.editors?.[0];
                const extStyle =
                  node.kind === 'file'
                    ? fileExtStyle(node.meta?.fileExt, node.meta?.fileKind)
                    : null;

                const cardBg = isDropTarget
                  ? 'linear-gradient(180deg, rgba(24, 52, 86, 0.98) 0%, rgba(12, 30, 56, 0.98) 100%)'
                  : isExpanded
                    ? 'linear-gradient(180deg, rgba(20, 34, 58, 0.99) 0%, rgba(10, 20, 38, 0.99) 100%)'
                    : isSelected
                      ? 'linear-gradient(180deg, rgba(24, 42, 68, 0.98) 0%, rgba(12, 24, 44, 0.98) 100%)'
                      : isHovered
                        ? 'linear-gradient(180deg, rgba(25, 42, 68, 0.98) 0%, rgba(13, 25, 45, 0.98) 100%)'
                        : isHoverNeighbor
                          ? 'linear-gradient(180deg, rgba(20, 33, 54, 0.96) 0%, rgba(11, 20, 37, 0.97) 100%)'
                          : 'linear-gradient(180deg, rgba(16, 27, 45, 0.95) 0%, rgba(9, 17, 31, 0.96) 100%)';
                const cardShadow = isDropTarget
                  ? '0 0 0 2px var(--accent), 0 12px 30px rgba(0, 2, 12, 0.78)'
                  : isExpanded
                    ? `inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 0 0 1.6px ${node.color}, 0 18px 40px rgba(0, 2, 12, 0.82)`
                    : isSelected
                      ? `0 0 0 1.6px ${node.color}, 0 10px 26px rgba(0, 2, 12, 0.72)`
                      : isHovered
                        ? `inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 0 0 1.35px ${node.color}aa, 0 10px 24px rgba(0, 2, 12, 0.68)`
                        : isHoverNeighbor
                          ? 'inset 0 1px 0 rgba(255, 255, 255, 0.13), 0 0 0 1px rgba(125, 211, 252, 0.38), 0 6px 16px rgba(0, 2, 12, 0.56)'
                          : 'inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 6px 16px rgba(0, 2, 12, 0.52)';
                const hoverLiftY = isHovered && !isSelected && !isDropTarget ? -2 : 0;

                const onEnterCard = () => {
                  if (!dragStateRef.current) setHoveredNodeId(node.id);
                };
                const onLeaveCard = () => {
                  setHoveredNodeId((prev) => (prev === node.id ? null : prev));
                };

                return (
                  <g
                    key={node.id}
                    data-mem-node={node.id}
                    data-mem-kind={node.kind}
                    data-mem-expanded={isExpanded ? 'true' : 'false'}
                    data-mem-hovered={isHovered ? 'true' : 'false'}
                    data-mem-hover-neighbor={isHoverNeighbor ? 'true' : 'false'}
                    onPointerDown={(ev) => handleNodePointerDown(ev, node)}
                    onPointerEnter={onEnterCard}
                    onPointerLeave={onLeaveCard}
                    onMouseEnter={onEnterCard}
                    onMouseLeave={onLeaveCard}
                    onDoubleClick={(ev) => {
                      ev.stopPropagation();
                      if (node.meta?.filePath) {
                        openPanel('editor');
                        void openMediaOrFile(node.meta.filePath, false);
                      }
                    }}
                    className="cursor-pointer"
                    style={{
                      transform: `translate(${node.x}px, ${node.y + hoverLiftY}px)`,
                      opacity: dimmed ? (isHovered ? 0.92 : isHoverNeighbor ? 0.65 : 0.16) : 1,
                      transition: isDraggingNode
                        ? 'opacity 180ms ease'
                        : 'transform 240ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease',
                    }}
                  >
                    <foreignObject
                      x={-node.width / 2}
                      y={-node.height / 2}
                      width={node.width}
                      height={node.height}
                      style={{ overflow: 'visible' }}
                    >
                      <div
                        onPointerEnter={onEnterCard}
                        onPointerLeave={onLeaveCard}
                        onWheel={isExpanded ? (ev) => ev.stopPropagation() : undefined}
                        style={{
                          width: node.width,
                          height: node.height,
                          background: cardBg,
                          boxShadow: cardShadow,
                          borderRadius: isExpanded ? 'var(--radius-md)' : 'var(--radius-sm)',
                          transition: 'box-shadow 160ms ease, background 160ms ease',
                        }}
                        className={
                          isExpanded
                            ? 'w-full h-full overflow-y-auto hairline-scroll text-[var(--foreground)] select-none'
                            : 'w-full h-full overflow-hidden flex flex-col justify-between p-2 text-[var(--foreground)] select-none'
                        }
                      >
                        {isExpanded ? (
                          <div
                            ref={expandedContentRef}
                            className="p-3 text-xs space-y-2.5 text-[var(--foreground)]"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-xs)] glass-well text-[10px] font-medium text-[var(--foreground)]">
                                    <MemoryNodeGlyph node={node} imageUrl={cardImgUrl} size={11} />
                                    <span>
                                      {node.kind === 'file' && node.meta?.fileKind === 'image'
                                        ? 'Tagged Image'
                                        : MEMORY_KIND_META[node.kind].label}
                                    </span>
                                  </span>
                                  {node.meta?.gitCode && (
                                    <span className="px-1.5 py-0.5 rounded-[var(--radius-xs)] bg-amber-500/20 text-amber-300 font-mono text-[9.5px]">
                                      Git {node.meta.gitCode}
                                    </span>
                                  )}
                                  {node.meta?.factStale && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] bg-amber-500/15 text-amber-300 text-[9.5px]">
                                      <AlertTriangle size={10} />
                                      <span>Needs review</span>
                                    </span>
                                  )}
                                </div>
                                <div className="font-semibold text-[12.5px] text-[var(--foreground)] leading-snug break-words">
                                  {node.fullTitle}
                                </div>
                                <div className="text-[10px] text-[var(--muted-foreground)] truncate">
                                  {node.subtitle}
                                </div>
                              </div>
                              <button
                                type="button"
                                aria-label="Collapse card"
                                title="Collapse card"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  setSelectedNodeId(null);
                                }}
                                className="h-6 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] shrink-0"
                              >
                                <ChevronUp size={13} />
                              </button>
                            </div>

                            {isImage && cardImgUrl && (
                              <button
                                type="button"
                                title="Open full image in Viewer"
                                onClick={() => {
                                  if (!node.meta?.filePath) return;
                                  openPanel('editor');
                                  void openMediaOrFile(node.meta.filePath, false);
                                }}
                                className="w-full h-[88px] rounded-[var(--radius-sm)] overflow-hidden bg-black/55 shadow-[0_6px_18px_rgba(0,0,0,0.45)] block hover:brightness-110 transition-all"
                              >
                                <img
                                  src={cardImgUrl}
                                  alt={node.fullTitle}
                                  draggable={false}
                                  className="w-full h-full object-contain"
                                />
                              </button>
                            )}

                            {node.kind === 'file' && node.meta?.codeSnippet ? (
                              <pre
                                data-no-card-drag="true"
                                onWheel={(ev) => ev.stopPropagation()}
                                className="p-2 rounded-[var(--radius-xs)] bg-black/45 font-mono text-[10px] text-sky-100/85 overflow-x-auto whitespace-pre leading-relaxed max-h-20 hairline-scroll select-text"
                              >
                                {node.meta.codeSnippet}
                              </pre>
                            ) : (
                              node.detail !== node.fullTitle && (
                                <p
                                  data-no-card-drag="true"
                                  onWheel={(ev) => ev.stopPropagation()}
                                  className="text-[10.5px] text-foreground/80 leading-relaxed whitespace-pre-wrap max-h-24 overflow-y-auto hairline-scroll select-text"
                                >
                                  {node.detail}
                                </p>
                              )
                            )}

                            {node.kind === 'file' && (node.meta?.editors?.length ?? 0) > 0 && (
                              <div className="space-y-1">
                                <div className="text-[9.5px] font-mono uppercase tracking-wider text-[var(--muted-foreground)]">
                                  Edited &amp; Touched By
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {node.meta!.editors!.map((ed) => (
                                    <button
                                      key={ed.actorId}
                                      type="button"
                                      onClick={() => {
                                        const target = nodeMap.get(ed.actorId);
                                        if (target) focusNodeInGraph(target);
                                      }}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] glass-pill text-[10px] text-[var(--foreground)] hover:brightness-110"
                                    >
                                      {ed.kind === 'agent' ? (
                                        <Bot size={10} className="text-pink-300 shrink-0" />
                                      ) : (
                                        <ProviderIcon providerId={ed.providerId} size={10} />
                                      )}
                                      <span className="text-[9.5px] text-[var(--accent)]">
                                        {ed.action}:
                                      </span>
                                      <span>{ed.label}</span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}

                            {(inspectorTagPickerOpen && canAttachFilesToSelected) ||
                            selectedConnections.length > 0 ? (
                              <div
                                data-no-card-drag="true"
                                onWheel={(ev) => ev.stopPropagation()}
                                className="space-y-1.5"
                              >
                                <div className="text-[9.5px] font-mono uppercase tracking-wider text-[var(--muted-foreground)]">
                                  {inspectorTagPickerOpen && canAttachFilesToSelected
                                    ? 'Attach Files or Images'
                                    : `Interconnected (${selectedConnections.length})`}
                                </div>
                                {inspectorTagPickerOpen && canAttachFilesToSelected ? (
                                  <WorkspaceFileMultiPicker
                                    allPaths={workspaceFilePaths}
                                    selectedPaths={selectedAttachedPaths}
                                    imageUrls={imageUrls}
                                    rootPath={rootPath}
                                    onBrowseDisk={(paths) => {
                                      for (const fp of paths) {
                                        void attachFileToMemoryNode(node.id, fp);
                                      }
                                    }}
                                    onToggle={(fp) => {
                                      const exists = selectedAttachedPaths.some(
                                        (p) => p.toLowerCase() === fp.toLowerCase()
                                      );
                                      if (exists) {
                                        void detachFileFromMemoryNode(node.id, fp);
                                      } else {
                                        void attachFileToMemoryNode(node.id, fp);
                                      }
                                    }}
                                  />
                                ) : (
                                  <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto hairline-scroll pr-0.5">
                                    {selectedConnections.map(({ node: nb, relation }) => {
                                      const nbImg = nb.meta?.filePath
                                        ? imageUrls[nb.meta.filePath.toLowerCase()]
                                        : undefined;
                                      return (
                                        <button
                                          key={nb.id}
                                          type="button"
                                          onClick={() => focusNodeInGraph(nb)}
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] glass-well hover:bg-white/[0.08] text-[10px] text-[var(--foreground)] max-w-[190px]"
                                        >
                                          {nb.kind === 'model' ? (
                                            <ProviderIcon
                                              providerId={nb.meta?.providerId || 'custom'}
                                              size={10}
                                            />
                                          ) : nb.kind === 'file' &&
                                            nb.meta?.fileKind === 'image' &&
                                            nbImg ? (
                                            <img
                                              src={nbImg}
                                              alt={nb.label}
                                              className="w-3.5 h-3.5 rounded-[2px] object-cover shrink-0"
                                            />
                                          ) : (
                                            <span
                                              className="w-1.5 h-1.5 rounded-full shrink-0"
                                              style={{ backgroundColor: nb.color }}
                                            />
                                          )}
                                          {relation !== 'context' && (
                                            <span className="text-[9px] text-[var(--accent)] shrink-0">
                                              {relation}:
                                            </span>
                                          )}
                                          <span className="truncate">{nb.label}</span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            ) : null}

                            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                              {node.meta?.filePath && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    openPanel('editor');
                                    void openMediaOrFile(node.meta!.filePath!, false);
                                  }}
                                  className="h-6 px-2 rounded-[var(--radius-sm)] glass-pill text-[10.5px] text-[var(--accent)] inline-flex items-center gap-1"
                                >
                                  {node.meta.fileKind === 'image' ? (
                                    <ImageIcon size={10.5} />
                                  ) : (
                                    <FileCode2 size={10.5} />
                                  )}
                                  <span>
                                    {node.meta.fileKind === 'image'
                                      ? 'Open Image'
                                      : 'Open in Editor'}
                                  </span>
                                </button>
                              )}
                              {canAttachFilesToSelected && (
                                <button
                                  type="button"
                                  onClick={() => setInspectorTagPickerOpen((o) => !o)}
                                  className={`h-6 px-2 rounded-[var(--radius-sm)] text-[10.5px] inline-flex items-center gap-1 ${
                                    inspectorTagPickerOpen
                                      ? 'glass-gem font-medium'
                                      : 'glass-pill text-[var(--foreground)]'
                                  }`}
                                >
                                  <Paperclip size={10.5} />
                                  <span>Tag File</span>
                                </button>
                              )}
                              {node.meta?.taskId && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void toggleMemoryTaskDone(node.meta!.taskId!)}
                                    className="h-6 px-2 rounded-[var(--radius-sm)] glass-pill text-[10.5px] text-[var(--foreground)] inline-flex items-center gap-1"
                                  >
                                    {node.meta.taskStatus === 'done' ? (
                                      <Circle size={10.5} />
                                    ) : (
                                      <CheckCircle2 size={10.5} className="text-[var(--success)]" />
                                    )}
                                    <span>
                                      {node.meta.taskStatus === 'done' ? 'Reopen' : 'Done'}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void deleteMemoryTask(node.meta!.taskId!);
                                      setSelectedNodeId(null);
                                    }}
                                    className="h-6 px-2 rounded-[var(--radius-sm)] glass-well text-[10.5px] text-[var(--error)]"
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                              {node.meta?.factId && (
                                <>
                                  {node.meta.factStale && (
                                    <button
                                      type="button"
                                      onClick={() => void verifyPinnedFact(node.meta!.factId!)}
                                      className="h-6 px-2 rounded-[var(--radius-sm)] glass-pill text-[10.5px] text-[var(--success)] inline-flex items-center gap-1"
                                    >
                                      <AlertTriangle size={10.5} />
                                      <span>Verify</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void removePinnedFact(node.meta!.factId!);
                                      setSelectedNodeId(null);
                                    }}
                                    className="h-6 px-2 rounded-[var(--radius-sm)] glass-well text-[10.5px] text-[var(--error)]"
                                  >
                                    Remove
                                  </button>
                                </>
                              )}
                              {node.meta?.decisionId && (
                                <button
                                  type="button"
                                  onClick={() => void handleRemoveDecision(node.meta!.decisionId!)}
                                  className="h-6 px-2 rounded-[var(--radius-sm)] glass-well text-[10.5px] text-[var(--error)]"
                                >
                                  Remove
                                </button>
                              )}
                              {node.meta?.ruleIndex !== undefined && (
                                <button
                                  type="button"
                                  onClick={() => void handleRemoveRule(node.meta!.ruleIndex!)}
                                  className="h-6 px-2 rounded-[var(--radius-sm)] glass-well text-[10.5px] text-[var(--error)]"
                                >
                                  Remove
                                </button>
                              )}
                              {node.kind === 'hub' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAddKind('overview');
                                    setAddDrawerOpen(true);
                                  }}
                                  className="h-6 px-2 rounded-[var(--radius-sm)] glass-pill text-[10.5px] text-[var(--accent)] inline-flex items-center gap-1"
                                >
                                  <Layers size={10.5} />
                                  <span>Edit Overview</span>
                                </button>
                              )}
                              {node.meta?.docUrl && (
                                <a
                                  href={node.meta.docUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="h-6 px-2 rounded-[var(--radius-sm)] glass-pill text-[10.5px] text-[var(--accent)] inline-flex items-center gap-1"
                                >
                                  <ExternalLink size={10.5} />
                                  <span>Open URL</span>
                                </a>
                              )}
                            </div>
                          </div>
                        ) : isImage ? (
                          <>
                            <div className="relative w-full h-[62px] rounded-[4px] overflow-hidden bg-black/60 flex items-center justify-center shrink-0">
                              {cardImgUrl ? (
                                <img
                                  src={cardImgUrl}
                                  alt={node.label}
                                  draggable={false}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <ImageIcon size={20} className="text-pink-300/80" />
                              )}
                              <span
                                style={{
                                  backgroundColor: 'rgba(7, 13, 25, 0.85)',
                                  color: extStyle?.color ?? '#f472b6',
                                }}
                                className="absolute top-1 right-1 px-1.5 py-0.5 rounded-[3px] font-mono text-[8.5px] font-semibold"
                              >
                                {extStyle?.badge ?? 'IMG'}
                              </span>
                              {node.meta?.gitCode && (
                                <span className="absolute top-1 left-1 px-1 py-0.5 rounded-[3px] bg-amber-500/25 text-amber-200 font-mono text-[8.5px] font-semibold">
                                  {node.meta.gitCode}
                                </span>
                              )}
                            </div>
                            <div className="min-w-0 pt-1">
                              <div className="text-[10.5px] font-medium leading-tight truncate text-[var(--foreground)]">
                                {node.label}
                              </div>
                              <div className="mt-0.5 flex items-center justify-between gap-1 min-w-0 text-[9.5px] text-[var(--muted-foreground)]">
                                <div className="flex items-center gap-1 min-w-0">
                                  {primaryEditor ? (
                                    primaryEditor.kind === 'agent' ? (
                                      <Bot size={9.5} className="text-pink-300 shrink-0" />
                                    ) : (
                                      <ProviderIcon providerId={primaryEditor.providerId} size={10} />
                                    )
                                  ) : (
                                    <Paperclip size={9} className="text-sky-300 shrink-0" />
                                  )}
                                  <span className="truncate">{node.subtitle}</span>
                                </div>
                                {isHovered && (
                                  <ChevronDown size={10} className="text-sky-300/80 shrink-0" />
                                )}
                              </div>
                            </div>
                          </>
                        ) : node.kind === 'file' ? (
                          <>
                            <div className="flex items-center justify-between gap-1.5 min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  style={{
                                    backgroundColor: extStyle?.bg,
                                    color: extStyle?.color,
                                  }}
                                  className="px-1.5 py-0.5 rounded-[3px] font-mono text-[8.5px] font-semibold shrink-0"
                                >
                                  {extStyle?.badge}
                                </span>
                                <span className="font-mono text-[10.5px] font-medium truncate text-[var(--foreground)]">
                                  {node.label}
                                </span>
                              </div>
                              {node.meta?.gitCode && (
                                <span className="px-1 rounded-[3px] bg-amber-500/20 text-amber-300 font-mono text-[8.5px] font-semibold shrink-0">
                                  {node.meta.gitCode}
                                </span>
                              )}
                            </div>
                            {node.meta?.codeSnippet && (
                              <div className="font-mono text-[8.5px] text-sky-200/70 truncate bg-black/35 px-1.5 py-0.5 rounded-[3px]">
                                {node.meta.codeSnippet.split('\n')[0]}
                              </div>
                            )}
                            <div className="flex items-center justify-between gap-1 min-w-0 text-[9.5px] text-[var(--muted-foreground)]">
                              <div className="flex items-center gap-1 min-w-0">
                                {primaryEditor ? (
                                  primaryEditor.kind === 'agent' ? (
                                    <Bot size={9.5} className="text-pink-300 shrink-0" />
                                  ) : (
                                    <ProviderIcon providerId={primaryEditor.providerId} size={10} />
                                  )
                                ) : (
                                  <FileCode2 size={9.5} className="text-sky-300 shrink-0" />
                                )}
                                <span className="truncate">{node.subtitle}</span>
                              </div>
                              {isHovered && (
                                <ChevronDown size={10} className="text-sky-300/80 shrink-0" />
                              )}
                            </div>
                          </>
                        ) : node.kind === 'model' ? (
                          <div className="flex items-center gap-2 h-full min-w-0">
                            <div className="w-8 h-8 rounded-[6px] bg-white/[0.06] flex items-center justify-center shrink-0">
                              <ProviderIcon providerId={node.meta?.providerId || 'custom'} size={17} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-[11px] font-semibold leading-tight truncate text-[var(--foreground)]">
                                {node.label}
                              </div>
                              <div className="text-[9.5px] text-[var(--muted-foreground)] truncate mt-0.5">
                                {node.subtitle}
                              </div>
                            </div>
                            {isHovered && (
                              <ChevronDown size={11} className="text-sky-300/80 shrink-0" />
                            )}
                          </div>
                        ) : node.kind === 'agent' ? (
                          <div className="flex items-center gap-2 h-full min-w-0">
                            <div
                              style={{ backgroundColor: `${node.color}24`, color: node.color }}
                              className="w-8 h-8 rounded-[6px] flex items-center justify-center shrink-0"
                            >
                              <Bot size={16} strokeWidth={1.85} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-[11px] font-semibold leading-tight truncate text-[var(--foreground)]">
                                {node.label}
                              </div>
                              <div className="flex items-center gap-1 text-[9.5px] text-[var(--muted-foreground)] min-w-0 mt-0.5">
                                {node.meta?.providerId && node.meta.providerId !== 'custom' && (
                                  <ProviderIcon providerId={node.meta.providerId} size={9.5} />
                                )}
                                <span className="truncate">{node.subtitle}</span>
                              </div>
                            </div>
                            {isHovered && (
                              <ChevronDown size={11} className="text-sky-300/80 shrink-0" />
                            )}
                          </div>
                        ) : node.kind === 'hub' ? (
                          <div className="flex items-center gap-2.5 h-full min-w-0 px-0.5">
                            <AxonweftLogoMark size={26} />
                            <div className="min-w-0 flex-1">
                              <div className="text-[12px] font-semibold leading-tight truncate text-[var(--foreground)]">
                                {node.label}
                              </div>
                              <div className="text-[9.5px] text-sky-300/80 truncate mt-0.5">
                                {memoryCount} memories | {fileCount} files
                              </div>
                            </div>
                            {isHovered && (
                              <ChevronDown size={11} className="text-sky-300/80 shrink-0" />
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="flex items-start gap-1.5 min-w-0">
                              <div className="mt-0.5 shrink-0">
                                <MemoryNodeGlyph node={node} size={13} />
                              </div>
                              <div className="text-[10.5px] font-medium leading-tight line-clamp-2 text-[var(--foreground)]">
                                {node.label}
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-1.5 min-w-0 text-[9.5px] text-[var(--muted-foreground)]">
                              <div className="flex items-center gap-1 min-w-0">
                                {node.meta?.providerId && node.meta.providerId !== 'custom' && (
                                  <ProviderIcon providerId={node.meta.providerId} size={9.5} />
                                )}
                                <span className="truncate">
                                  {node.meta?.modelName || MEMORY_KIND_META[node.kind].short}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {(node.meta?.linkedFiles?.length ?? 0) > 0 && (
                                  <span className="inline-flex items-center gap-0.5 px-1 rounded-[3px] bg-white/[0.06] text-[9px] text-sky-300">
                                    <Paperclip size={8.5} />
                                    <span>{node.meta!.linkedFiles!.length}</span>
                                  </span>
                                )}
                                {isHovered && (
                                  <ChevronDown size={10} className="text-sky-300/80" />
                                )}
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    </foreignObject>
                  </g>
                );
              })}
            </g>
          </svg>

          {/* Top-Right Compact Zoom & Fit Pill */}
          <div className="absolute top-3 right-3 z-[6] flex items-center gap-1 p-1 rounded-[var(--radius-md)] glass-pill">
            <button
              type="button"
              title="Zoom out"
              onClick={() => {
                userMovedCameraRef.current = true;
                setZoom((z) => Math.max(0.32, Number((z * 0.85).toFixed(2))));
              }}
              className="h-6 w-6 rounded-[var(--radius-xs)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]"
            >
              <Minus size={12} />
            </button>
            <span className="px-1.5 font-mono text-[10.5px] text-[var(--muted-foreground)] tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              title="Zoom in"
              onClick={() => {
                userMovedCameraRef.current = true;
                setZoom((z) => Math.min(2.2, Number((z * 1.18).toFixed(2))));
              }}
              className="h-6 w-6 rounded-[var(--radius-xs)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]"
            >
              <Plus size={12} />
            </button>
            <button
              type="button"
              title="Fit graph in view"
              onClick={resetGraphView}
              className="h-6 w-6 rounded-[var(--radius-xs)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]"
            >
              <Maximize2 size={11} />
            </button>
            {Object.keys(nodeOverrides).length > 0 && (
              <button
                type="button"
                title="Reset saved custom card positions"
                onClick={clearCustomLayout}
                className="h-6 w-6 rounded-[var(--radius-xs)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--accent)] hover:bg-white/[0.08]"
              >
                <RotateCcw size={11} />
              </button>
            )}
          </div>

          {canvasDropActive && (
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-[16] px-3 py-1 rounded-[var(--radius-md)] glass-popover text-[11px] font-medium text-[var(--accent)]">
              {dropTargetNodeId
                ? `Drop to link file to ${nodeMap.get(dropTargetNodeId)?.label ?? 'card'}`
                : 'Drop on canvas to tag file here, or onto any card to link'}
            </div>
          )}

          {/* Closeable Left Floating Memory List Drawer (0px Layout Shift) */}
          {tableDrawerOpen && (
            <aside
              data-memory-list-drawer="true"
              className="absolute top-0 bottom-0 left-0 z-[18] w-[320px] max-w-[88%] glass-floating-drawer flex flex-col overflow-hidden animate-drawer-in"
            >
              <div className="px-3 pt-3 pb-2 space-y-2 shrink-0">
                <div className="relative">
                  <Search
                    size={12}
                    strokeWidth={1.75}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)] pointer-events-none"
                  />
                  <input
                    type="text"
                    value={tableQuery}
                    onChange={(ev) => setTableQuery(ev.target.value)}
                    placeholder="Find memory, file, image, model..."
                    className="w-full h-8 pl-8 pr-7 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                  />
                  {tableQuery && (
                    <button
                      type="button"
                      onClick={() => setTableQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>

                <div
                  onWheel={handleHorizontalWheel}
                  className="flex items-center gap-1 overflow-x-auto whitespace-nowrap no-scrollbar"
                >
                  {TABLE_FILTERS.map((f) => {
                    const active = kindFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setKindFilter(f.id)}
                        className={`h-6 px-2.5 rounded-[var(--radius-xs)] text-[11px] shrink-0 transition-all ${
                          active
                            ? 'glass-pill text-[var(--foreground)] font-medium'
                            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.05]'
                        }`}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="px-3 py-1.5 bg-white/[0.02] grid grid-cols-[1fr_56px_30px] items-center gap-2 text-[10px] font-mono uppercase tracking-wider text-[var(--muted-foreground)] shrink-0">
                <span>Item</span>
                <span>Type</span>
                <span className="text-right">Links</span>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll px-2 py-1.5 space-y-0.5">
                {filteredTableNodes.length === 0 ? (
                  <div className="px-3 py-8 text-center text-xs text-[var(--muted-foreground)]">
                    No matching items. Click + Add to tag files or save a memory.
                  </div>
                ) : (
                  filteredTableNodes.map((node) => {
                    const selected = selectedNodeId === node.id;
                    const hovered = hoveredNodeId === node.id;
                    const meta = MEMORY_KIND_META[node.kind];
                    const rowImgUrl = node.meta?.filePath
                      ? imageUrls[node.meta.filePath.toLowerCase()]
                      : undefined;
                    const rowProviderId =
                      node.kind !== 'model' ? node.meta?.providerId : undefined;
                    return (
                      <button
                        key={node.id}
                        type="button"
                        onMouseEnter={() => setHoveredNodeId(node.id)}
                        onMouseLeave={() =>
                          setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                        }
                        onClick={() => focusNodeInGraph(node, true)}
                        className={`w-full px-2 py-2 rounded-[var(--radius-sm)] grid grid-cols-[1fr_56px_30px] items-start gap-2 text-left transition-all duration-150 ${
                          selected
                            ? 'glass-pill text-[var(--foreground)]'
                            : hovered
                              ? 'bg-white/[0.06] text-[var(--foreground)]'
                              : 'text-foreground/85 hover:bg-white/[0.06] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <div className="mt-0.5 shrink-0">
                            <MemoryNodeGlyph node={node} imageUrl={rowImgUrl} size={14} />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[var(--foreground)] leading-snug line-clamp-2">
                              {node.fullTitle}
                            </div>
                            <div
                              className={`text-[10.5px] mt-0.5 flex items-center gap-1 min-w-0 ${
                                node.meta?.factStale ? 'text-amber-300' : 'text-[var(--muted-foreground)]'
                              }`}
                            >
                              {rowProviderId && rowProviderId !== 'custom' && (
                                <ProviderIcon providerId={rowProviderId} size={10} />
                              )}
                              <span className="truncate">{node.subtitle}</span>
                            </div>
                          </div>
                        </div>
                        <span className="mt-0.5 text-[10px] text-[var(--muted-foreground)] truncate">
                          {node.kind === 'file' && node.meta?.fileKind === 'image' ? 'Image' : meta.short}
                        </span>
                        <span className="mt-0.5 font-mono text-[10.5px] text-[var(--muted-foreground)] tabular-nums text-right">
                          {node.degree}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="px-3 py-2 bg-white/[0.015] flex items-center justify-between gap-2 text-[10.5px] text-[var(--muted-foreground)] shrink-0">
                <span>{memoryCount} memories</span>
                <span>
                  {fileCount} files | {actorCount} models &amp; agents
                </span>
              </div>
            </aside>
          )}

          {/* Unified Floating Right Drawer: Tag Files & Add Memory (0px Layout Shift) */}
          {addDrawerOpen && (
            <>
              <div
                aria-hidden="true"
                onClick={() => setAddDrawerOpen(false)}
                className="absolute inset-0 z-[18] bg-black/16 animate-backdrop-in"
              />
              <aside
                data-memory-add-drawer="true"
                className="absolute top-0 bottom-0 right-0 z-[20] w-[356px] max-w-[92%] glass-floating-drawer-right p-4 flex flex-col gap-3.5 text-xs overflow-y-auto hairline-scroll animate-drawer-right-in"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--foreground)]">Add to Memory</span>
                  <button
                    type="button"
                    aria-label="Close drawer"
                    onClick={() => setAddDrawerOpen(false)}
                    className="h-6 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]"
                  >
                    <X size={13} />
                  </button>
                </div>

                <div
                  onWheel={handleHorizontalWheel}
                  className="flex items-center gap-1 overflow-x-auto whitespace-nowrap no-scrollbar"
                >
                  {(
                    [
                      { id: 'tag_file', label: 'Tag Files' },
                      { id: 'decision', label: 'Decision' },
                      { id: 'rule', label: 'Rule' },
                      { id: 'fact', label: 'File Fact' },
                      { id: 'task', label: 'Task' },
                      { id: 'overview', label: 'Overview' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setAddKind(item.id)}
                      className={`h-7 px-2.5 rounded-[var(--radius-sm)] text-[11px] shrink-0 transition-all ${
                        addKind === item.id
                          ? 'glass-pill text-[var(--foreground)] font-medium'
                          : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="rounded-[var(--radius-sm)] glass-well px-3 py-2 text-[11px] text-[var(--muted-foreground)] leading-relaxed">
                  {ADD_KIND_HELP[addKind]}
                </div>

                {addKind === 'tag_file' && (
                  <WorkspaceFileMultiPicker
                    allPaths={workspaceFilePaths}
                    selectedPaths={memory.taggedFiles ?? []}
                    imageUrls={imageUrls}
                    rootPath={rootPath}
                    onBrowseDisk={(paths) => {
                      for (const fp of paths) {
                        void attachFileToMemoryNode('hub:project', fp);
                      }
                    }}
                    onToggle={(fp) => void toggleMemoryTaggedFile(fp)}
                    placeholder="Filter any file, image, video, PDF, CSV, code..."
                  />
                )}

                {addKind === 'decision' && (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">What was decided</label>
                      <input
                        value={newDecision}
                        onChange={(ev) => setNewDecision(ev.target.value)}
                        placeholder="e.g. Use rotation nonces in src-tauri/src/auth.rs"
                        className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">Why (Optional)</label>
                      <textarea
                        rows={2}
                        value={newRationale}
                        onChange={(ev) => setNewRationale(ev.target.value)}
                        placeholder="Why this trade-off was chosen..."
                        className="w-full p-2.5 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none resize-y"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">
                        Tag Related Files or Assets
                      </label>
                      <WorkspaceFileMultiPicker
                        allPaths={workspaceFilePaths}
                        selectedPaths={decisionLinkedFiles}
                        imageUrls={imageUrls}
                        rootPath={rootPath}
                        onBrowseDisk={(paths) =>
                          setDecisionLinkedFiles((prev) => Array.from(new Set([...prev, ...paths])))
                        }
                        onToggle={(fp) => toggleDraftFile(setDecisionLinkedFiles, fp)}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!newDecision.trim()}
                      onClick={() => void handleAddDecision()}
                      className="w-full h-9 rounded-[var(--radius-sm)] glass-gem text-xs font-medium disabled:opacity-40"
                    >
                      Save Decision
                    </button>
                  </div>
                )}

                {addKind === 'rule' && (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">Project Rule</label>
                      <input
                        value={newRule}
                        onChange={(ev) => setNewRule(ev.target.value)}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter') void handleAddRule();
                        }}
                        placeholder="e.g. Keep pure logic separated from IPC side effects"
                        className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!newRule.trim()}
                      onClick={() => void handleAddRule()}
                      className="w-full h-9 rounded-[var(--radius-sm)] glass-gem text-xs font-medium disabled:opacity-40"
                    >
                      Save Rule
                    </button>
                  </div>
                )}

                {addKind === 'fact' && (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">File-Guarded Fact</label>
                      <textarea
                        rows={2}
                        value={factStatement}
                        onChange={(ev) => setFactStatement(ev.target.value)}
                        placeholder="e.g. All payment writes must check idempotency key first"
                        className="w-full p-2.5 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none resize-y"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">
                        Guarded Files or Assets
                      </label>
                      <WorkspaceFileMultiPicker
                        allPaths={workspaceFilePaths}
                        selectedPaths={factLinkedFiles}
                        imageUrls={imageUrls}
                        rootPath={rootPath}
                        onBrowseDisk={(paths) =>
                          setFactLinkedFiles((prev) => Array.from(new Set([...prev, ...paths])))
                        }
                        onToggle={(fp) => toggleDraftFile(setFactLinkedFiles, fp)}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!factStatement.trim()}
                      onClick={async () => {
                        if (!factStatement.trim()) return;
                        await addPinnedFact(factStatement.trim(), 'architecture', factLinkedFiles);
                        setFactStatement('');
                        setFactLinkedFiles([]);
                        setAddDrawerOpen(false);
                      }}
                      className="w-full h-9 rounded-[var(--radius-sm)] glass-gem text-xs font-medium disabled:opacity-40"
                    >
                      Pin File Fact
                    </button>
                  </div>
                )}

                {addKind === 'task' && (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">Shared Task</label>
                      <input
                        value={newTask}
                        onChange={(ev) => setNewTask(ev.target.value)}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter') void handleAddTask();
                        }}
                        placeholder="Add task shared across models..."
                        className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">
                        Target Files or Assets (Optional)
                      </label>
                      <WorkspaceFileMultiPicker
                        allPaths={workspaceFilePaths}
                        selectedPaths={taskLinkedFiles}
                        imageUrls={imageUrls}
                        rootPath={rootPath}
                        onBrowseDisk={(paths) =>
                          setTaskLinkedFiles((prev) => Array.from(new Set([...prev, ...paths])))
                        }
                        onToggle={(fp) => toggleDraftFile(setTaskLinkedFiles, fp)}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!newTask.trim()}
                      onClick={() => void handleAddTask()}
                      className="w-full h-9 rounded-[var(--radius-sm)] glass-gem text-xs font-medium disabled:opacity-40"
                    >
                      Add Shared Task
                    </button>
                  </div>
                )}

                {addKind === 'overview' && (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--muted-foreground)]">Project Overview (Markdown)</label>
                      <textarea
                        rows={7}
                        value={overviewDraft}
                        onChange={(ev) => setOverviewDraft(ev.target.value)}
                        placeholder="Summarize project architecture, key goals, and invariants..."
                        className="w-full p-3 rounded-[var(--radius-sm)] glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none resize-y"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveOverview()}
                      className="w-full h-9 rounded-[var(--radius-sm)] glass-gem text-xs font-medium disabled:opacity-40"
                    >
                      {saving ? 'Saving...' : 'Save Overview'}
                    </button>
                  </div>
                )}
              </aside>
            </>
          )}
        </div>
      )}
    </div>
  );
}
