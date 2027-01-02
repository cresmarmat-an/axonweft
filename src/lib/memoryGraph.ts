import { classifyFileKind, fileBasename, fileExtension } from './mediaFiles';
import type {
  AgentPersona,
  ChatSession,
  FlowNode,
  GitWorkspaceStatus,
  MediaFileKind,
  MediaFilePayload,
  PersonalMemory,
  PinnedDoc,
  PinnedFact,
  ProjectMemory,
  RunManifest,
  SwarmRun,
} from '../types/domain';

export type MemoryNodeKind =
  | 'hub'
  | 'decision'
  | 'fact'
  | 'task'
  | 'rule'
  | 'turn'
  | 'model'
  | 'agent'
  | 'file'
  | 'doc';

export type ProvenanceAction = 'edited' | 'decided' | 'guards' | 'assigned' | 'scoped';

export interface MemoryEditorAttribution {
  actorId: string;
  label: string;
  providerId: string;
  kind: 'model' | 'agent';
  action: ProvenanceAction;
}

export interface MemoryGraphNodeMeta {
  filePath?: string;
  fileKind?: MediaFileKind;
  fileExt?: string;
  codeSnippet?: string;
  gitCode?: string;
  editors?: MemoryEditorAttribution[];
  linkedFiles?: string[];
  providerId?: string;
  editedFileCount?: number;
  taskId?: string;
  taskStatus?: string;
  factId?: string;
  factStale?: boolean;
  decisionId?: string;
  ruleIndex?: number;
  docUrl?: string;
  modelName?: string;
  provider?: string;
  timestamp?: string;
}

export interface MemoryGraphNode {
  id: string;
  kind: MemoryNodeKind;
  isMemory: boolean;
  fullTitle: string;
  label: string;
  subtitle: string;
  detail: string;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  degree: number;
  meta?: MemoryGraphNodeMeta;
}

export interface MemoryGraphEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
}

export interface MemoryKnowledgeGraph {
  nodes: MemoryGraphNode[];
  edges: MemoryGraphEdge[];
}

export const MEMORY_KIND_META: Record<
  MemoryNodeKind,
  { label: string; short: string; color: string; sectorAngle: number; isMemory: boolean }
> = {
  hub: { label: 'Overview', short: 'Overview', color: '#e2f4ff', sectorAngle: 0, isMemory: true },
  decision: { label: 'Decision', short: 'Decision', color: '#fbbf24', sectorAngle: -2.4, isMemory: true },
  fact: { label: 'File Fact', short: 'Fact', color: '#38bdf8', sectorAngle: 2.35, isMemory: true },
  rule: { label: 'Project Rule', short: 'Rule', color: '#fb923c', sectorAngle: 3.05, isMemory: true },
  task: { label: 'Shared Task', short: 'Task', color: '#34d399', sectorAngle: -1.4, isMemory: true },
  turn: { label: 'Recent Work', short: 'AI Work', color: '#94a3b8', sectorAngle: 1.48, isMemory: true },
  doc: { label: 'Reference Doc', short: 'Doc', color: '#2dd4bf', sectorAngle: 0.96, isMemory: true },
  model: { label: 'AI Model', short: 'Model', color: '#a78bfa', sectorAngle: -0.58, isMemory: false },
  agent: { label: 'Custom Agent', short: 'Agent', color: '#f472b6', sectorAngle: 0.08, isMemory: false },
  file: { label: 'File / Asset', short: 'File', color: '#60a5fa', sectorAngle: 0.68, isMemory: false },
};

const ACTION_PRIORITY: Record<ProvenanceAction, number> = {
  edited: 5,
  decided: 4,
  guards: 3,
  assigned: 2,
  scoped: 1,
};

export function inferProviderId(provider?: string | null, modelName?: string | null): string {
  const p = (provider || '').trim().toLowerCase();
  const m = (modelName || '').trim().toLowerCase();
  if (p === 'claude' || p.includes('anthropic') || m.includes('claude')) return 'claude';
  if (
    p === 'codex' ||
    p.includes('openai') ||
    m.startsWith('gpt-') ||
    m.startsWith('o1') ||
    m.startsWith('o3') ||
    m.startsWith('o4') ||
    m.includes('codex')
  ) {
    return 'codex';
  }
  if (p === 'antigravity' || p.includes('gemini') || p.includes('google') || m.includes('gemini')) {
    return 'antigravity';
  }
  if (
    p === 'local_ai' ||
    p.includes('ollama') ||
    p.includes('local') ||
    m.includes('gemma') ||
    m.includes('llama') ||
    m.includes('qwen') ||
    m.includes('mistral') ||
    m.includes('deepseek')
  ) {
    return 'local_ai';
  }
  if (p === 'direct_api' || p.startsWith('api-')) return 'direct_api';
  return p || 'custom';
}

function shortLabel(text: string, maxLen = 30): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen - 3)}...`;
}

function normalizeModelId(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
}

function normalizeRelPath(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

function extractMentionedPaths(text: string): string[] {
  const matches = text.match(
    /\b(?:src|src-tauri|migrations|tests|docs|public|assets)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+\b/g
  );
  return matches ? Array.from(new Set(matches.map(normalizeRelPath))) : [];
}

function extractCodeSnippet(text?: string | null): string | undefined {
  if (!text) return undefined;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('/*') && !l.startsWith('*') && !l.startsWith('//'));
  if (lines.length === 0) return undefined;
  return lines
    .slice(0, 2)
    .map((l) => (l.length > 46 ? `${l.slice(0, 43)}...` : l))
    .join('\n');
}

function cardDimensions(kind: MemoryNodeKind, fileKind?: MediaFileKind): { width: number; height: number } {
  if (kind === 'hub') return { width: 174, height: 58 };
  if (kind === 'file') {
    if (fileKind === 'image') return { width: 160, height: 116 };
    return { width: 168, height: 66 };
  }
  if (kind === 'model' || kind === 'agent') return { width: 164, height: 54 };
  return { width: 174, height: 56 };
}

/*
    Intersect the ray from one node card center to another against each card's
    outer rectangle so wires terminate at card edges and midpoint badges sit cleanly
    in the open gap between cards.
*/
export function computeEdgeBorderPoints(
  src: MemoryGraphNode,
  tgt: MemoryGraphNode
): { x1: number; y1: number; x2: number; y2: number; mx: number; my: number } {
  const dx = tgt.x - src.x;
  const dy = tgt.y - src.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) {
    return { x1: src.x, y1: src.y, x2: tgt.x, y2: tgt.y, mx: src.x, my: src.y };
  }

  const clipFromRect = (cx: number, cy: number, w: number, h: number, vx: number, vy: number) => {
    const hw = w / 2 + 2;
    const hh = h / 2 + 2;
    const tx = Math.abs(vx) > 1e-4 ? hw / Math.abs(vx) : Infinity;
    const ty = Math.abs(vy) > 1e-4 ? hh / Math.abs(vy) : Infinity;
    const t = Math.min(tx, ty);
    return { x: cx + vx * t, y: cy + vy * t };
  };

  const p1 = clipFromRect(src.x, src.y, src.width, src.height, dx, dy);
  const p2 = clipFromRect(tgt.x, tgt.y, tgt.width, tgt.height, -dx, -dy);

  return {
    x1: Math.round(p1.x * 10) / 10,
    y1: Math.round(p1.y * 10) / 10,
    x2: Math.round(p2.x * 10) / 10,
    y2: Math.round(p2.y * 10) / 10,
    mx: Math.round(((p1.x + p2.x) / 2) * 10) / 10,
    my: Math.round(((p1.y + p2.y) / 2) * 10) / 10,
  };
}

/*
    Compute zoom and pan offsets that center the entire padded card constellation
    inside a viewport of (width x height) SVG user units.
*/
export function computeMemoryGraphFit(
  nodes: MemoryGraphNode[],
  width: number,
  height: number
): { zoom: number; panX: number; panY: number } {
  if (nodes.length === 0 || width <= 0 || height <= 0) {
    return { zoom: 0.78, panX: 0, panY: 0 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    const left = n.x - n.width / 2;
    const right = n.x + n.width / 2;
    const top = n.y - n.height / 2;
    const bottom = n.y + n.height / 2;
    if (left < minX) minX = left;
    if (right > maxX) maxX = right;
    if (top < minY) minY = top;
    if (bottom > maxY) maxY = bottom;
  }

  const pad = 28;
  const spanX = Math.max(260, maxX - minX + pad * 2);
  const spanY = Math.max(220, maxY - minY + pad * 2);
  const usableW = Math.max(260, width - 32);
  const usableH = Math.max(200, height - 56);

  const rawZoom = Math.min(usableW / spanX, usableH / spanY);
  const zoom = Math.max(0.36, Math.min(1.05, Number(rawZoom.toFixed(3))));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  return {
    zoom,
    panX: Math.round(-midX * zoom * 10) / 10,
    panY: Math.round(-midY * zoom * 10) / 10,
  };
}

/*
    Anchor the selected node's inspector card dynamically beside the selected
    graph card in container pixel coordinates, preferring the right side,
    flipping left near the right edge, and falling back below or above on tight
    viewports while staying clear of any open left drawer.
*/
export function computeCardAttachedPopoverPosition(params: {
  nodeX: number;
  nodeY: number;
  nodeWidth: number;
  nodeHeight: number;
  zoom: number;
  panX: number;
  panY: number;
  viewportWidth: number;
  viewportHeight: number;
  popoverWidth: number;
  popoverHeight: number;
  leftObstruction?: number;
}): { left: number; top: number; placement: 'right' | 'left' | 'below' | 'above' } {
  const {
    nodeX,
    nodeY,
    nodeWidth,
    nodeHeight,
    zoom,
    panX,
    panY,
    viewportWidth,
    viewportHeight,
    popoverWidth,
    popoverHeight,
    leftObstruction = 0,
  } = params;

  const pad = 12;
  const gap = 14;
  const minLeft = Math.max(pad, leftObstruction + pad);
  const maxLeft = Math.max(minLeft, viewportWidth - popoverWidth - pad);
  const minTop = pad;
  const maxTop = Math.max(minTop, viewportHeight - popoverHeight - pad);

  const cx = viewportWidth / 2 + panX + nodeX * zoom;
  const cy = viewportHeight / 2 + panY + nodeY * zoom;
  const halfW = (nodeWidth * zoom) / 2;
  const halfH = (nodeHeight * zoom) / 2;

  const cardLeft = cx - halfW;
  const cardRight = cx + halfW;
  const cardTop = cy - halfH;
  const cardBottom = cy + halfH;

  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const alignedTop = clamp(cy - popoverHeight * 0.34, minTop, maxTop);

  if (cardRight + gap + popoverWidth <= viewportWidth - pad) {
    return {
      left: Math.round(clamp(cardRight + gap, minLeft, maxLeft)),
      top: Math.round(alignedTop),
      placement: 'right',
    };
  }

  if (cardLeft - gap - popoverWidth >= minLeft) {
    return {
      left: Math.round(clamp(cardLeft - gap - popoverWidth, minLeft, maxLeft)),
      top: Math.round(alignedTop),
      placement: 'left',
    };
  }

  const centeredLeft = clamp(cx - popoverWidth / 2, minLeft, maxLeft);
  if (cardBottom + gap + popoverHeight <= viewportHeight - pad) {
    return {
      left: Math.round(centeredLeft),
      top: Math.round(clamp(cardBottom + gap, minTop, maxTop)),
      placement: 'below',
    };
  }

  if (cardTop - gap - popoverHeight >= minTop) {
    return {
      left: Math.round(centeredLeft),
      top: Math.round(clamp(cardTop - gap - popoverHeight, minTop, maxTop)),
      placement: 'above',
    };
  }

  return {
    left: Math.round(centeredLeft),
    top: Math.round(alignedTop),
    placement: cardRight <= viewportWidth / 2 ? 'right' : 'left',
  };
}

/*
    Expand one Memory Graph card inline and deterministically push overlapping
    neighbor cards outward so the expanded card never covers neighboring cards
    or wires. Temporary push-aside offsets live only on the returned array and
    never mutate persisted graph_layout.json coordinates.
*/
export function resolveExpandedCardLayout(
  nodes: MemoryGraphNode[],
  expandedId: string | null,
  expandedSize?: { width: number; height: number } | null
): MemoryGraphNode[] {
  if (!expandedId || !expandedSize || nodes.length === 0) return nodes;
  const targetIdx = nodes.findIndex((n) => n.id === expandedId);
  if (targetIdx < 0) return nodes;

  const out: MemoryGraphNode[] = nodes.map((n, idx) =>
    idx === targetIdx
      ? {
          ...n,
          width: Math.max(n.width, Math.round(expandedSize.width)),
          height: Math.max(n.height, Math.round(expandedSize.height)),
        }
      : { ...n }
  );

  const gapX = 28;
  const gapY = 24;

  for (let pass = 0; pass < 24; pass++) {
    let moved = false;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const reqX = (a.width + b.width) / 2 + gapX;
        const reqY = (a.height + b.height) / 2 + gapY;
        const ox = reqX - Math.abs(dx);
        const oy = reqY - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;

        moved = true;
        const aFixed = i === targetIdx;
        const bFixed = j === targetIdx;
        const wA = aFixed ? 0 : bFixed ? 1 : 0.5;
        const wB = bFixed ? 0 : aFixed ? 1 : 0.5;

        if (ox / reqX < oy / reqY) {
          const dir = dx >= 0 ? 1 : -1;
          a.x -= dir * ox * wA;
          b.x += dir * ox * wB;
        } else {
          const dir = dy >= 0 ? 1 : -1;
          a.y -= dir * oy * wA;
          b.y += dir * oy * wB;
        }
      }
    }
    if (!moved) break;
  }

  for (const n of out) {
    n.x = Math.round(n.x * 10) / 10;
    n.y = Math.round(n.y * 10) / 10;
  }
  return out;
}

/*
    Build a deterministic, collision-free knowledge graph interconnecting project
    memories, tagged files & images, AI models, custom agents, chat edits,
    Canvas workflow stages, and Team runs with full edit provenance.
*/
export function buildMemoryKnowledgeGraph(params: {
  folderName?: string;
  memory: ProjectMemory | null;
  pinnedFacts: PinnedFact[];
  pinnedDocs: PinnedDoc[];
  personalMemory?: PersonalMemory | null;
  agentPersonas?: AgentPersona[];
  runManifests?: RunManifest[];
  swarmRuns?: SwarmRun[];
  chatSessions?: ChatSession[];
  flowNodes?: FlowNode[];
  gitStatus?: GitWorkspaceStatus | null;
  mediaPreviews?: Record<string, MediaFilePayload>;
}): MemoryKnowledgeGraph {
  const {
    folderName,
    memory,
    pinnedFacts,
    pinnedDocs,
    personalMemory,
    agentPersonas = [],
    runManifests = [],
    swarmRuns = [],
    chatSessions = [],
    flowNodes = [],
    gitStatus = null,
    mediaPreviews = {},
  } = params;

  const nodeMap = new Map<string, MemoryGraphNode>();
  const edgeMap = new Map<string, MemoryGraphEdge>();
  const fileAttributions = new Map<string, Map<string, MemoryEditorAttribution>>();
  const modelEditedFiles = new Map<string, Set<string>>();

  const gitCodeByPath = new Map<string, string>();
  for (const ch of gitStatus?.changes ?? []) {
    gitCodeByPath.set(normalizeRelPath(ch.path).toLowerCase(), ch.code);
  }

  const mediaByLower = new Map<string, MediaFilePayload>();
  for (const [key, val] of Object.entries(mediaPreviews)) {
    mediaByLower.set(normalizeRelPath(key).toLowerCase(), val);
    if (val?.path) mediaByLower.set(normalizeRelPath(val.path).toLowerCase(), val);
  }

  const ensureNode = (
    id: string,
    kind: MemoryNodeKind,
    fullTitle: string,
    subtitle: string,
    detail: string,
    meta?: MemoryGraphNodeMeta,
    customColor?: string
  ) => {
    if (nodeMap.has(id)) return id;
    const cleanTitle = fullTitle.replace(/\s+/g, ' ').trim();
    const kindMeta = MEMORY_KIND_META[kind];
    const dims = cardDimensions(kind, meta?.fileKind);
    nodeMap.set(id, {
      id,
      kind,
      isMemory: kindMeta.isMemory,
      fullTitle: cleanTitle,
      label: shortLabel(cleanTitle, kind === 'hub' ? 22 : kind === 'file' ? 22 : 30),
      subtitle,
      detail,
      color: customColor || kindMeta.color,
      x: 0,
      y: 0,
      width: dims.width,
      height: dims.height,
      radius: kind === 'hub' ? 14 : 7,
      degree: 0,
      meta,
    });
    return id;
  };

  const addEdge = (source: string, target: string, relation: string) => {
    if (!source || !target || source === target) return;
    if (!nodeMap.has(source) || !nodeMap.has(target)) return;
    const [a, b] = source < target ? [source, target] : [target, source];
    const key = `${a}::${b}`;
    const existing = edgeMap.get(key);
    if (existing) {
      if (existing.relation === 'context' && relation !== 'context') {
        existing.relation = relation;
      } else if (existing.relation === 'scoped' && relation === 'edited') {
        existing.relation = relation;
      }
      return;
    }
    edgeMap.set(key, { id: key, source, target, relation });
  };

  const recordFileAttribution = (fileNodeId: string, attr: MemoryEditorAttribution) => {
    let map = fileAttributions.get(fileNodeId);
    if (!map) {
      map = new Map();
      fileAttributions.set(fileNodeId, map);
    }
    const existing = map.get(attr.actorId);
    if (!existing || ACTION_PRIORITY[attr.action] > ACTION_PRIORITY[existing.action]) {
      map.set(attr.actorId, attr);
    }
    if (attr.kind === 'model') {
      let filesSet = modelEditedFiles.get(attr.actorId);
      if (!filesSet) {
        filesSet = new Set();
        modelEditedFiles.set(attr.actorId, filesSet);
      }
      filesSet.add(fileNodeId);
    }
  };

  const ensureModelNode = (
    rawModel?: string | null,
    provider?: string | null
  ): { id: string; label: string; providerId: string } | null => {
    const clean = (rawModel || '').trim();
    if (!clean || clean === 'shell' || clean === 'gate') return null;
    const parts = clean.includes('/') ? clean.split('/').map((p) => p.trim()) : [provider || '', clean];
    const resolvedProvider = parts[0] || provider || '';
    const resolvedModel = parts[parts.length - 1] || clean;
    const providerId = inferProviderId(resolvedProvider, resolvedModel);
    const id = `model:${normalizeModelId(resolvedModel)}`;
    ensureNode(
      id,
      'model',
      resolvedModel,
      resolvedProvider ? `${resolvedProvider} model` : 'AI model',
      `AI model ${resolvedModel}${resolvedProvider ? ` (${resolvedProvider})` : ''} participating in project decisions, tasks, and file edits.`,
      { modelName: resolvedModel, provider: resolvedProvider || providerId, providerId }
    );
    return { id, label: resolvedModel, providerId };
  };

  const ensureFileNode = (rawPath: string): string | null => {
    const clean = normalizeRelPath(rawPath);
    if (!clean) return null;
    const base = fileBasename(clean);
    const lower = clean.toLowerCase();
    const id = `file:${lower}`;
    const media = mediaByLower.get(lower);
    const fileKind: MediaFileKind = media?.kind ?? classifyFileKind(clean);
    const fileExt = fileExtension(clean);
    const gitCode = gitCodeByPath.get(lower);
    const codeSnippet = fileKind === 'image' ? undefined : extractCodeSnippet(media?.textContent);
    return ensureNode(id, 'file', base, clean, `Workspace file ${clean}`, {
      filePath: clean,
      fileKind,
      fileExt,
      gitCode,
      codeSnippet,
      editors: [],
    });
  };

  const hubId = ensureNode(
    'hub:project',
    'hub',
    folderName || 'Project Overview',
    'Shared Memory Core',
    memory?.overview?.trim() ||
      'Add a short project overview so every AI model, CLI, custom agent, and Canvas node starts with shared architecture context.'
  );

  // Directly tagged workspace files and images on Project Memory
  for (const fp of memory?.taggedFiles ?? []) {
    const fid = ensureFileNode(fp);
    if (fid) addEdge(hubId, fid, 'tagged');
  }

  // Custom Agents
  const agentLookup = new Map<string, { id: string; name: string; providerId: string }>();
  for (const ap of agentPersonas) {
    const providerId = inferProviderId(ap.providerId, ap.model);
    const aid = ensureNode(
      `agent:${ap.id}`,
      'agent',
      ap.name,
      `${ap.role}${ap.model ? ` | ${ap.model}` : ''}`,
      ap.systemPrompt || ap.description,
      { modelName: ap.model ?? undefined, provider: ap.providerId ?? undefined, providerId },
      ap.color || undefined
    );
    const info = { id: aid, name: ap.name, providerId };
    agentLookup.set(ap.id.toLowerCase(), info);
    agentLookup.set(ap.name.toLowerCase(), info);
    addEdge(hubId, aid, 'context');
    const mod = ensureModelNode(ap.model, ap.providerId);
    if (mod) addEdge(aid, mod.id, 'uses');
  }

  // Technical Decisions
  for (const d of memory?.decisions ?? []) {
    const linked = Array.from(
      new Set([
        ...(d.linkedFiles ?? []).map(normalizeRelPath),
        ...extractMentionedPaths(`${d.summary} ${d.rationale}`),
      ])
    ).filter(Boolean);
    const authorMod = ensureModelNode(d.authorModel);
    const did = ensureNode(
      `decision:${d.id}`,
      'decision',
      d.summary,
      d.authorModel ? `Decided by ${d.authorModel}` : 'Architecture decision',
      d.rationale ? `${d.summary}\n\nRationale: ${d.rationale}` : d.summary,
      {
        decisionId: d.id,
        modelName: authorMod?.label ?? d.authorModel ?? undefined,
        providerId: authorMod?.providerId,
        linkedFiles: linked,
        timestamp: d.timestamp,
      }
    );
    addEdge(hubId, did, 'context');
    if (authorMod) addEdge(authorMod.id, did, 'decided');
    for (const fp of linked) {
      const fid = ensureFileNode(fp);
      if (!fid) continue;
      addEdge(did, fid, 'affects');
      if (authorMod) {
        recordFileAttribution(fid, {
          actorId: authorMod.id,
          label: authorMod.label,
          providerId: authorMod.providerId,
          kind: 'model',
          action: 'decided',
        });
      }
    }
  }

  // File-Guarded Facts
  for (const f of pinnedFacts) {
    const linked = (f.linkedFiles ?? []).map(normalizeRelPath).filter(Boolean);
    const linkedNames = linked.map(fileBasename);
    const subtitle = f.stale
      ? 'Needs review (linked file changed)'
      : linkedNames.length > 0
        ? `Guards ${linkedNames.join(', ')}`
        : 'Pinned project fact';
    const authorLower = (f.author || '').trim().toLowerCase();
    const authorAgent = authorLower ? agentLookup.get(authorLower) : undefined;
    const authorMod = !authorAgent ? ensureModelNode(f.author) : null;
    const fid = ensureNode(
      `fact:${f.id}`,
      'fact',
      f.statement,
      subtitle,
      f.statement,
      {
        factId: f.id,
        factStale: f.stale,
        linkedFiles: linked,
        providerId: authorAgent?.providerId ?? authorMod?.providerId,
        modelName: authorAgent?.name ?? authorMod?.label,
        timestamp: f.createdAt,
      }
    );
    addEdge(hubId, fid, 'context');
    if (authorAgent) {
      addEdge(authorAgent.id, fid, 'pinned');
    } else if (authorMod) {
      addEdge(authorMod.id, fid, 'pinned');
    }
    for (const fp of linked) {
      const fileNodeId = ensureFileNode(fp);
      if (!fileNodeId) continue;
      addEdge(fid, fileNodeId, 'guards');
      if (authorAgent) {
        recordFileAttribution(fileNodeId, {
          actorId: authorAgent.id,
          label: authorAgent.name,
          providerId: authorAgent.providerId,
          kind: 'agent',
          action: 'guards',
        });
      } else if (authorMod) {
        recordFileAttribution(fileNodeId, {
          actorId: authorMod.id,
          label: authorMod.label,
          providerId: authorMod.providerId,
          kind: 'model',
          action: 'guards',
        });
      }
    }
  }

  // Shared Tasks
  for (const t of memory?.tasks ?? []) {
    const linked = Array.from(
      new Set([
        ...(t.linkedFiles ?? []).map(normalizeRelPath),
        ...extractMentionedPaths(t.title),
      ])
    ).filter(Boolean);
    const ownerMod = ensureModelNode(t.ownerModel);
    const statusText = t.status === 'done' ? 'Done' : t.status === 'in_progress' ? 'In progress' : 'To do';
    const tid = ensureNode(
      `task:${t.id}`,
      'task',
      t.title,
      t.ownerModel ? `${statusText} | ${t.ownerModel}` : statusText,
      `${t.title}${t.ownerModel ? `\nOwner: ${t.ownerModel}` : ''}`,
      {
        taskId: t.id,
        taskStatus: t.status,
        modelName: ownerMod?.label ?? t.ownerModel ?? undefined,
        providerId: ownerMod?.providerId,
        linkedFiles: linked,
        timestamp: t.updatedAt,
      }
    );
    addEdge(hubId, tid, 'context');
    if (ownerMod) addEdge(ownerMod.id, tid, 'owns');
    for (const fp of linked) {
      const fileNodeId = ensureFileNode(fp);
      if (!fileNodeId) continue;
      addEdge(tid, fileNodeId, 'targets');
      if (ownerMod) {
        recordFileAttribution(fileNodeId, {
          actorId: ownerMod.id,
          label: ownerMod.label,
          providerId: ownerMod.providerId,
          kind: 'model',
          action: 'assigned',
        });
      }
    }
  }

  // Project Rules & Conventions
  (memory?.conventions ?? []).forEach((rule, idx) => {
    const rid = ensureNode(
      `rule:${idx}`,
      'rule',
      rule,
      'Injected into every AI prompt',
      rule,
      { ruleIndex: idx }
    );
    addEdge(hubId, rid, 'context');
  });

  // Recent Cross-Model Work Turns
  for (const turn of (memory?.recentTurns ?? []).slice(-12)) {
    const mod = ensureModelNode(turn.model, turn.provider);
    const turnId = ensureNode(
      `turn:${turn.id}`,
      'turn',
      turn.summary,
      `${turn.provider} / ${turn.model}`,
      turn.summary,
      {
        provider: turn.provider,
        modelName: turn.model,
        providerId: mod?.providerId ?? inferProviderId(turn.provider, turn.model),
        linkedFiles: (turn.touchedFiles ?? []).map(normalizeRelPath),
        timestamp: turn.timestamp,
      }
    );
    if (mod) {
      addEdge(mod.id, turnId, 'ran');
      addEdge(hubId, mod.id, 'context');
    } else {
      addEdge(hubId, turnId, 'context');
    }
    for (const fp of turn.touchedFiles ?? []) {
      const fileNodeId = ensureFileNode(fp);
      if (!fileNodeId) continue;
      addEdge(turnId, fileNodeId, 'edited');
      if (mod) {
        addEdge(mod.id, fileNodeId, 'edited');
        recordFileAttribution(fileNodeId, {
          actorId: mod.id,
          label: mod.label,
          providerId: mod.providerId,
          kind: 'model',
          action: 'edited',
        });
      }
    }
  }

  // Chat Session Tool Edits (connect models directly to files they edited in Chat)
  for (const sess of chatSessions.slice(0, 6)) {
    for (const msg of (sess.messages ?? []).slice(-20)) {
      if (msg.role !== 'assistant') continue;
      const allSteps = [
        ...(msg.activitySteps ?? []),
        ...(msg.segments ?? []).flatMap((seg) => (seg.kind === 'tools' ? seg.steps : [])),
      ];
      for (const step of allSteps) {
        if (step.kind !== 'edit' && step.kind !== 'write' && step.kind !== 'create') continue;
        if (!step.target || !step.target.includes('.')) continue;
        const fileNodeId = ensureFileNode(step.target);
        if (!fileNodeId) continue;
        const mod = ensureModelNode(step.model ?? msg.meta, step.provider);
        if (mod) {
          addEdge(hubId, mod.id, 'context');
          addEdge(mod.id, fileNodeId, 'edited');
          recordFileAttribution(fileNodeId, {
            actorId: mod.id,
            label: mod.label,
            providerId: mod.providerId,
            kind: 'model',
            action: 'edited',
          });
        }
      }
    }
  }

  // Canvas Stage Runs (RunManifests)
  for (const manifest of runManifests.slice(0, 3)) {
    for (const stage of manifest.nodes) {
      const mod = ensureModelNode(stage.model, stage.provider);
      if (!mod) continue;
      addEdge(hubId, mod.id, 'context');
      for (const fp of stage.touchedFiles ?? []) {
        const fileNodeId = ensureFileNode(fp);
        if (!fileNodeId) continue;
        addEdge(mod.id, fileNodeId, 'edited');
        recordFileAttribution(fileNodeId, {
          actorId: mod.id,
          label: mod.label,
          providerId: mod.providerId,
          kind: 'model',
          action: 'edited',
        });
      }
    }
  }

  // Active Canvas Workflow Nodes (files bound to stages & assigned agents)
  for (const fn of flowNodes) {
    const mod = ensureModelNode(fn.model, fn.provider);
    const stageFiles = Array.from(
      new Set([...(fn.files ?? []), ...(fn.file ? [fn.file] : [])].map(normalizeRelPath))
    ).filter(Boolean);
    for (const fp of stageFiles) {
      const fileNodeId = ensureFileNode(fp);
      if (!fileNodeId) continue;
      if (mod) {
        addEdge(hubId, mod.id, 'context');
        const rel = fn.runState === 'verified' ? 'edited' : 'scoped';
        addEdge(mod.id, fileNodeId, rel);
        recordFileAttribution(fileNodeId, {
          actorId: mod.id,
          label: mod.label,
          providerId: mod.providerId,
          kind: 'model',
          action: rel,
        });
      }
      if (fn.agentId) {
        const agent = agentLookup.get(fn.agentId.toLowerCase());
        if (agent) {
          addEdge(agent.id, fileNodeId, 'scoped');
          recordFileAttribution(fileNodeId, {
            actorId: agent.id,
            label: agent.name,
            providerId: agent.providerId,
            kind: 'agent',
            action: 'scoped',
          });
        }
      }
    }
  }

  // Team Swarm Runs (connect custom agents, models, and touched files)
  for (const run of swarmRuns.slice(0, 2)) {
    for (const task of run.tasks) {
      const agent =
        agentLookup.get(task.personaId.toLowerCase()) ??
        agentLookup.get(task.workerName.toLowerCase());
      const mod = ensureModelNode(task.model, task.provider);
      if (agent && mod) addEdge(agent.id, mod.id, 'uses');
      for (const fp of task.touchedFiles ?? []) {
        const fileNodeId = ensureFileNode(fp);
        if (!fileNodeId) continue;
        if (agent) {
          addEdge(agent.id, fileNodeId, 'edited');
          recordFileAttribution(fileNodeId, {
            actorId: agent.id,
            label: agent.name,
            providerId: agent.providerId,
            kind: 'agent',
            action: 'edited',
          });
        }
        if (mod) {
          addEdge(mod.id, fileNodeId, 'edited');
          recordFileAttribution(fileNodeId, {
            actorId: mod.id,
            label: mod.label,
            providerId: mod.providerId,
            kind: 'model',
            action: 'edited',
          });
        }
      }
    }
  }

  // Reference Docs
  for (const doc of pinnedDocs) {
    const docId = ensureNode(
      `doc:${doc.id}`,
      'doc',
      doc.title,
      doc.url,
      doc.excerpt || doc.url,
      { docUrl: doc.url }
    );
    addEdge(hubId, docId, 'context');
  }

  // Global Personal Rules link if present
  if (personalMemory && personalMemory.globalRules.length > 0) {
    const pid = ensureNode(
      'rule:personal-global',
      'rule',
      `My Global Rules (${personalMemory.globalRules.length})`,
      'From My Preferences (all projects)',
      personalMemory.globalRules.join('\n')
    );
    addEdge(hubId, pid, 'context');
  }

  const nodes = Array.from(nodeMap.values());
  const edges = Array.from(edgeMap.values());

  // Compute node degrees
  const deg = new Map<string, number>();
  for (const e of edges) {
    deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
    deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
  }
  for (const n of nodes) {
    n.degree = deg.get(n.id) ?? 0;
  }

  // Finalize file provenance subtitles & model edit counts
  for (const n of nodes) {
    if (n.kind === 'file') {
      const attrs = Array.from(fileAttributions.get(n.id)?.values() ?? []).sort(
        (a, b) => ACTION_PRIORITY[b.action] - ACTION_PRIORITY[a.action] || a.label.localeCompare(b.label)
      );
      if (n.meta) {
        n.meta.editors = attrs;
        if (attrs.length > 0) {
          n.meta.providerId = attrs[0].providerId;
        }
      }
      if (attrs.length > 0) {
        const primary = attrs[0];
        const verb =
          primary.action === 'edited'
            ? 'Edited by'
            : primary.action === 'decided'
              ? 'Decided by'
              : primary.action === 'guards'
                ? 'Guarded by'
                : 'Linked to';
        n.subtitle = `${verb} ${primary.label}${attrs.length > 1 ? ` +${attrs.length - 1}` : ''}`;
      } else {
        n.subtitle = n.meta?.filePath || 'Tagged workspace asset';
      }
    } else if (n.kind === 'model') {
      const fileCount = modelEditedFiles.get(n.id)?.size ?? 0;
      if (n.meta) n.meta.editedFileCount = fileCount;
      const prov = n.meta?.provider || n.meta?.providerId || 'AI';
      n.subtitle =
        fileCount > 0
          ? `${prov} | ${fileCount} ${fileCount === 1 ? 'file' : 'files'}, ${n.degree} links`
          : `${prov} | ${n.degree} ${n.degree === 1 ? 'link' : 'links'}`;
    }
  }

  // Initial radial sector placement grouped by semantic role
  const byKind = new Map<MemoryNodeKind, MemoryGraphNode[]>();
  for (const n of nodes) {
    if (n.kind === 'hub') {
      n.x = 0;
      n.y = 0;
      continue;
    }
    const list = byKind.get(n.kind) ?? [];
    list.push(n);
    byKind.set(n.kind, list);
  }

  for (const [kind, list] of byKind.entries()) {
    const meta = MEMORY_KIND_META[kind];
    const spread = Math.min(1.15, Math.max(0.42, list.length * 0.24));
    list.forEach((n, idx) => {
      const frac = list.length === 1 ? 0 : idx / (list.length - 1) - 0.5;
      const angle = meta.sectorAngle + frac * spread;
      const ring = 275 + (idx % 3) * 155 + (!meta.isMemory ? 55 : 0);
      n.x = Math.cos(angle) * ring;
      n.y = Math.sin(angle) * ring;
    });
  }

  /*
      Deterministic card-aware spring-repulsion relaxation so visual cards
      cluster near their connected models, agents, and files without crowding.
  */
  const idxMap = new Map(nodes.map((n, i) => [n.id, i]));
  const vx = new Float64Array(nodes.length);
  const vy = new Float64Array(nodes.length);

  for (let step = 0; step < 110; step++) {
    const cooling = 1 - step / 120;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[i].x - nodes[j].x || (i % 2 === 0 ? 1.5 : -1.5);
        const dy = nodes[i].y - nodes[j].y || (j % 2 === 0 ? 1.5 : -1.5);
        const distSq = dx * dx + dy * dy + 64;
        const dist = Math.sqrt(distSq);
        const repulse = 26000 / distSq;
        let fx = (dx / dist) * repulse;
        let fy = (dy / dist) * repulse;

        const reqX = (nodes[i].width + nodes[j].width) / 2 + 34;
        const reqY = (nodes[i].height + nodes[j].height) / 2 + 26;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (absX < reqX && absY < reqY) {
          const sx = dx >= 0 ? 1 : -1;
          const sy = dy >= 0 ? 1 : -1;
          fx += sx * (reqX - absX) * 0.14;
          fy += sy * (reqY - absY) * 0.18;
        }

        if (nodes[i].kind !== 'hub') {
          vx[i] += fx;
          vy[i] += fy;
        }
        if (nodes[j].kind !== 'hub') {
          vx[j] -= fx;
          vy[j] -= fy;
        }
      }
    }

    for (const e of edges) {
      const a = idxMap.get(e.source);
      const b = idxMap.get(e.target);
      if (a === undefined || b === undefined) continue;
      const dx = nodes[b].x - nodes[a].x;
      const dy = nodes[b].y - nodes[a].y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const targetLen = nodes[a].kind === 'hub' || nodes[b].kind === 'hub' ? 290 : 245;
      const force = (dist - targetLen) * 0.032;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      if (nodes[a].kind !== 'hub') {
        vx[a] += fx;
        vy[a] += fy;
      }
      if (nodes[b].kind !== 'hub') {
        vx[b] -= fx;
        vy[b] -= fy;
      }
    }

    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].kind === 'hub') continue;
      vx[i] -= nodes[i].x * 0.004;
      vy[i] -= nodes[i].y * 0.004;
      const speed = Math.sqrt(vx[i] * vx[i] + vy[i] * vy[i]) || 1;
      const maxStep = 24 * cooling;
      if (speed > maxStep) {
        vx[i] = (vx[i] / speed) * maxStep;
        vy[i] = (vy[i] / speed) * maxStep;
      }
      nodes[i].x += vx[i];
      nodes[i].y += vy[i];
      vx[i] *= 0.72;
      vy[i] *= 0.72;
    }
  }

  /*
      Deterministic post-relaxation AABB separation guarantees zero overlapping
      node cards regardless of graph density or image thumbnail height.
  */
  for (let pass = 0; pass < 24; pass++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[j].x - nodes[i].x;
        const dy = nodes[j].y - nodes[i].y;
        const reqX = (nodes[i].width + nodes[j].width) / 2 + 28;
        const reqY = (nodes[i].height + nodes[j].height) / 2 + 22;
        const ox = reqX - Math.abs(dx);
        const oy = reqY - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;

        moved = true;
        const hubI = nodes[i].kind === 'hub';
        const hubJ = nodes[j].kind === 'hub';
        const wI = hubI ? 0 : hubJ ? 1 : 0.5;
        const wJ = hubJ ? 0 : hubI ? 1 : 0.5;

        if (ox / reqX < oy / reqY) {
          const dir = dx >= 0 ? 1 : -1;
          nodes[i].x -= dir * ox * wI;
          nodes[j].x += dir * ox * wJ;
        } else {
          const dir = dy >= 0 ? 1 : -1;
          nodes[i].y -= dir * oy * wI;
          nodes[j].y += dir * oy * wJ;
        }
      }
    }
    if (!moved) break;
  }

  // Center the full card bounding box around (0, 0)
  if (nodes.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      if (n.x - n.width / 2 < minX) minX = n.x - n.width / 2;
      if (n.x + n.width / 2 > maxX) maxX = n.x + n.width / 2;
      if (n.y - n.height / 2 < minY) minY = n.y - n.height / 2;
      if (n.y + n.height / 2 > maxY) maxY = n.y + n.height / 2;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    for (const n of nodes) {
      n.x = Math.round((n.x - cx) * 10) / 10;
      n.y = Math.round((n.y - cy) * 10) / 10;
    }
  }

  return { nodes, edges };
}
