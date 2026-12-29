import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Handle,
  Position,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  ChevronDown,
  Copy,
  FileCode2,
  FileText,
  Film,
  FolderTree,
  Image as ImageIcon,
  Maximize2,
  MessageSquare,
  Minimize2,
  Music,
  Paperclip,
  Play,
  Plus,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { classifyFileKind, fileBasename } from '../../lib/mediaFiles';
import {
  appendPort,
  getNodeInputs,
  getNodeOutputs,
  MAX_NODE_PORTS,
  portSemanticColor,
} from '../../lib/nodePorts';
import {
  getConnectedProviders,
  resolveActiveModelSelection,
} from '../../lib/providers';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { FlowNode, NodeRunState } from '../../types/domain';
import { PopoverMenu, type PopoverSection } from '../ui/PopoverMenu';
import { NodeTypeIcon, ProviderIcon } from '../ui/ProviderIcon';

export type LogicNodeData = {
  node: FlowNode;
};

export type LogicFlowNode = Node<LogicNodeData, 'logic'>;

const RUN_BADGE: Record<NodeRunState, { label: string; cls: string } | null> = {
  idle: null,
  queued: { label: 'Queued', cls: 'glass-well text-[var(--muted-foreground)]' },
  running: { label: 'Running', cls: 'glass-gem font-medium' },
  waiting_approval: {
    label: 'Awaiting approval',
    cls: 'bg-warning/20 text-[var(--warning)] font-medium',
  },
  verified: { label: 'Verified', cls: 'bg-success/15 text-[var(--success)]' },
  failed: {
    label: 'Failed',
    cls: 'bg-error/20 text-[var(--error)] font-medium',
  },
  canceled: { label: 'Paused', cls: 'bg-warning/15 text-[var(--warning)]' },
};

export const LogicNodeCard = memo(function LogicNodeCard({
  data,
  selected,
}: NodeProps<LogicFlowNode>) {
  const { node } = data;
  const updateNodeInternals = useUpdateNodeInternals();
  const providers = useWorkspaceStore((s) => s.providers);
  const agentPersonas = useWorkspaceStore((s) => s.agentPersonas);
  const customTeams = useWorkspaceStore((s) => s.customTeams);
  const config = useWorkspaceStore((s) => s.config);
  const graph = useWorkspaceStore((s) => s.graph);
  const isRunning = useWorkspaceStore((s) => s.isRunning);
  const runFlow = useWorkspaceStore((s) => s.runFlow);
  const selectedCount = useWorkspaceStore((s) => s.selectedNodeIds.length);
  const nodeDriftBadges = useWorkspaceStore((s) => s.nodeDriftBadges);
  const heatmapEnabled = useWorkspaceStore((s) => s.heatmapEnabled);
  const runManifests = useWorkspaceStore((s) => s.runManifests);
  const canvasZoom = useWorkspaceStore((s) => s.canvasZoom);
  const expandedNodeIds = useWorkspaceStore((s) => s.expandedNodeIds);
  const toggleExpandNode = useWorkspaceStore((s) => s.toggleExpandNode);
  const architectureViolations = useWorkspaceStore((s) => s.architectureViolations);
  const flowDebugState = useWorkspaceStore((s) => s.flowDebugState);
  const sendChat = useWorkspaceStore((s) => s.sendChat);
  const setHighlightedSpecNodeId = useWorkspaceStore((s) => s.setHighlightedSpecNodeId);
  const updateGraph = useWorkspaceStore((s) => s.updateGraph);
  const setNodePorts = useWorkspaceStore((s) => s.setNodePorts);
  const duplicateNode = useWorkspaceStore((s) => s.duplicateNode);
  const deleteNode = useWorkspaceStore((s) => s.deleteNode);
  const setScopedNode = useWorkspaceStore((s) => s.setScopedNode);
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const attachExternalFilesToNode = useWorkspaceStore((s) => s.attachExternalFilesToNode);
  const openMediaOrFile = useWorkspaceStore((s) => s.openMediaOrFile);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const [editingField, setEditingField] = useState<'title' | 'tag' | 'contract' | null>(null);
  const [draft, setDraft] = useState('');
  const [editingPort, setEditingPort] = useState<{
    direction: 'inputs' | 'outputs';
    id: string;
  } | null>(null);
  const [portDraft, setPortDraft] = useState('');
  const [modelPopOpen, setModelPopOpen] = useState(false);
  const [wbTab, setWbTab] = useState<'output' | 'files' | 'ask'>('output');
  const [inlinePrompt, setInlinePrompt] = useState('');
  const modelBtnRef = useRef<HTMLButtonElement>(null);
  const cancelEditRef = useRef(false);

  const isExpanded = expandedNodeIds.includes(node.id);
  const isCompactZoom = canvasZoom < 0.65 && !isExpanded;
  const nodeViolations = useMemo(
    () => architectureViolations.filter((v) => v.fromNodeId === node.id),
    [architectureViolations, node.id]
  );
  const isCached = flowDebugState.cachedNodeIds.includes(node.id);
  const lastManifestNode = useMemo(
    () => runManifests[0]?.nodes.find((m) => m.nodeId === node.id) ?? null,
    [runManifests, node.id]
  );

  const inputs = useMemo(() => getNodeInputs(node), [node]);
  const outputs = useMemo(() => getNodeOutputs(node), [node]);
  const inputSig = inputs.map((p) => p.id).join('|');
  const outputSig = outputs.map((p) => p.id).join('|');

  const attachedFiles =
    node.files && node.files.length > 0
      ? node.files
      : node.file
        ? [node.file]
        : [];

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      updateNodeInternals(node.id);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [
    node.id,
    inputSig,
    outputSig,
    selected,
    node.contract,
    attachedFiles.length,
    node.verifyCommand,
    isExpanded,
    isCompactZoom,
    updateNodeInternals,
  ]);

  const badgeBase = RUN_BADGE[node.runState];
  const queueOrder = useMemo(() => {
    if (node.runState !== 'queued' || !graph) return null;
    const queuedList = graph.nodes.filter((n) => n.runState === 'queued');
    const idx = queuedList.findIndex((n) => n.id === node.id);
    return idx >= 0 ? idx + 1 : null;
  }, [node.runState, node.id, graph]);

  const badge = useMemo(() => {
    if (!badgeBase) return null;
    if (node.runState === 'verified' && lastManifestNode && lastManifestNode.durationMs > 0) {
      return {
        ...badgeBase,
        label: `Verified ${(lastManifestNode.durationMs / 1000).toFixed(1)}s`,
      };
    }
    if (node.runState === 'queued' && queueOrder !== null) {
      return { ...badgeBase, label: `Queued #${queueOrder}` };
    }
    if (node.runState === 'failed' && lastManifestNode?.verifyExitCode != null) {
      return { ...badgeBase, label: `Failed (exit ${lastManifestNode.verifyExitCode})` };
    }
    return badgeBase;
  }, [badgeBase, node.runState, lastManifestNode, queueOrder]);
  const headerTint =
    node.accentColor ||
    (node.type === 'decision'
      ? 'var(--warning)'
      : node.type === 'error'
        ? 'var(--error)'
        : node.type === 'constraint'
          ? 'var(--success)'
          : null);

  const startEdit = (field: 'title' | 'tag' | 'contract') => {
    cancelEditRef.current = false;
    setEditingPort(null);
    setDraft(field === 'title' ? node.title : field === 'tag' ? node.tag : node.contract);
    setEditingField(field);
  };

  const commitEdit = () => {
    if (cancelEditRef.current) {
      cancelEditRef.current = false;
      setEditingField(null);
      return;
    }
    if (!editingField) return;
    const trimmed = draft.trim();
    updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === node.id
          ? {
              ...n,
              title: editingField === 'title' && trimmed ? trimmed : n.title,
              tag: editingField === 'tag' ? trimmed.toUpperCase().slice(0, 12) : n.tag,
              contract: editingField === 'contract' ? draft : n.contract,
            }
          : n
      ),
    }));
    setEditingField(null);
  };

  const startPortEdit = (direction: 'inputs' | 'outputs', id: string, currentLabel: string) => {
    cancelEditRef.current = false;
    setEditingField(null);
    setPortDraft(currentLabel);
    setEditingPort({ direction, id });
  };

  const commitPortEdit = () => {
    if (cancelEditRef.current) {
      cancelEditRef.current = false;
      setEditingPort(null);
      return;
    }
    if (!editingPort) return;
    const trimmed = portDraft.trim();
    const list = editingPort.direction === 'inputs' ? inputs : outputs;
    if (trimmed) {
      setNodePorts(
        node.id,
        editingPort.direction,
        list.map((p) => (p.id === editingPort.id ? { ...p, label: trimmed.slice(0, 24) } : p))
      );
    }
    setEditingPort(null);
  };

  const setNodeRoute = (providerId: string | null, modelName: string | null, modelSlot: string | null = null) => {
    updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === node.id ? { ...n, provider: providerId, model: modelName, modelSlot } : n
      ),
    }));
  };

  const setNodeAssignment = (agentId: string | null, teamId: string | null) => {
    updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === node.id ? { ...n, agentId, teamId } : n
      ),
    }));
  };

  const connectedProviders = getConnectedProviders(providers);
  const resolvedDefault = resolveActiveModelSelection(providers, config);
  const assignedAgent = node.agentId
    ? agentPersonas.find((a) => a.id === node.agentId) ?? null
    : null;
  const assignedTeam = node.teamId
    ? customTeams.find((t) => t.id === node.teamId) ?? null
    : null;
  const driftFiles = nodeDriftBadges[node.id] ?? [];
  const heatEntry = heatmapEnabled
    ? runManifests[0]?.nodes.find((m) => m.nodeId === node.id) ?? null
    : null;
  const execKind = (node.executionKind || 'ai').toLowerCase();

  const modelSections: PopoverSection[] = [
    {
      items: [
        {
          id: 'inherit',
          label: `Inherit Default (${resolvedDefault.model || 'Connect CLI'})`,
          active: !node.provider && !node.model && !node.modelSlot && !node.agentId && !node.teamId,
          onSelect: () => {
            setNodeRoute(null, null, null);
            setNodeAssignment(null, null);
          },
        },
      ],
    },
    ...(agentPersonas.length > 0
      ? [
          {
            title: 'Custom Agents',
            items: agentPersonas.map((a) => ({
              id: `agent:${a.id}`,
              label: `${a.name} (${a.role})`,
              active: node.agentId === a.id,
              onSelect: () => setNodeAssignment(node.agentId === a.id ? null : a.id, node.teamId ?? null),
            })),
          },
        ]
      : []),
    ...(customTeams.length > 0
      ? [
          {
            title: 'Custom Teams',
            items: customTeams.map((t) => ({
              id: `team:${t.id}`,
              label: `${t.name} (${t.agentIds.length})`,
              active: node.teamId === t.id,
              onSelect: () => setNodeAssignment(node.agentId ?? null, node.teamId === t.id ? null : t.id),
            })),
          },
        ]
      : []),
    ...connectedProviders.map((p) => ({
      title: `${p.name} (${p.models.length})`,
      items: p.models.map((m) => ({
        id: `${p.id}:${m}`,
        label: m,
        icon: <ProviderIcon providerId={p.id} size={12} />,
        statusDot: 'ready' as const,
        active: !node.modelSlot && node.provider === p.id && node.model === m,
        onSelect: () => setNodeRoute(p.id, m, null),
      })),
    })),
  ];

  const depthTone =
    node.runState === 'failed'
      ? 'shadow-[0_10px_24px_-6px_rgba(0,1,10,0.68),0_0_14px_-4px_var(--error)]'
      : node.runState === 'waiting_approval'
        ? 'shadow-[0_10px_24px_-6px_rgba(0,1,10,0.68),0_0_14px_-4px_var(--warning)]'
        : node.runState === 'running'
          ? 'shadow-[0_10px_24px_-6px_rgba(0,1,10,0.68),0_0_16px_-4px_var(--accent)]'
          : selected
            ? 'shadow-[0_12px_26px_-6px_rgba(0,1,10,0.72),0_0_14px_-5px_var(--accent)]'
            : '';

  const activeProviderId = node.provider ?? resolvedDefault.providerId;
  const activeModelLabel = node.modelSlot
    ? node.modelSlot
    : execKind === 'gate'
      ? 'Shell Gate'
      : execKind === 'review'
        ? 'Review Gate'
        : execKind === 'race'
          ? 'Model Race'
          : execKind === 'critic'
            ? 'Builder / Critic'
            : execKind === 'foreach'
              ? `Batch (${node.batchSize ?? 4})`
              : node.model
                ? node.model
                : `Inherit (${resolvedDefault.model || 'Connect CLI'})`;

  const showPlugsSection = inputs.length > 0 || outputs.length > 0 || Boolean(selected);

  return (
    <div
      onMouseEnter={() => setHighlightedSpecNodeId(node.id)}
      onMouseLeave={() => setHighlightedSpecNodeId(null)}
      className={`relative transition-all ${isExpanded ? 'w-[428px]' : 'w-[268px]'}`}
    >
      {selected && selectedCount <= 1 && (
        <div
          onMouseDown={(ev) => ev.stopPropagation()}
          className="absolute -top-9 left-0 z-30 h-7 px-1 rounded-xl glass-popover flex items-center gap-0.5"
        >
          <button
            type="button"
            disabled={isRunning}
            title="Run from this stage onward"
            onClick={() => void runFlow(false, node.id, false, false)}
            className="h-5 px-1.5 rounded-md flex items-center gap-1 text-[10.5px] font-medium text-[var(--accent)] hover:bg-white/[0.08] disabled:opacity-35 transition-colors"
          >
            <Play size={10} strokeWidth={2.2} />
            <span>Run</span>
          </button>
          <div className="h-3.5 w-px bg-white/[0.08] mx-0.5" />
          <button
            type="button"
            title={isExpanded ? 'Collapse Workbench' : 'Expand Inline Workbench'}
            onClick={() => toggleExpandNode(node.id)}
            className="h-5 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--accent)] hover:bg-white/[0.08] transition-colors"
          >
            {isExpanded ? <Minimize2 size={11} strokeWidth={1.75} /> : <Maximize2 size={11} strokeWidth={1.75} />}
          </button>
          <button
            type="button"
            title={node.breakpoint ? 'Remove Breakpoint' : 'Set Breakpoint'}
            onClick={() =>
              updateGraph((prev) => ({
                ...prev,
                nodes: prev.nodes.map((n) =>
                  n.id === node.id ? { ...n, breakpoint: !n.breakpoint } : n
                ),
              }))
            }
            className="h-5 w-6 rounded-md flex items-center justify-center hover:bg-white/[0.08] transition-colors"
          >
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                node.breakpoint ? 'bg-[var(--error)] shadow-[0_0_8px_var(--error)]' : 'bg-white/25'
              }`}
            />
          </button>
          <button
            type="button"
            title="Focus in Chat"
            onClick={() => {
              setScopedNode(node.id);
              openPanel('chat');
            }}
            className="h-5 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors"
          >
            <MessageSquare size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Inspect Node & Plugs"
            onClick={() => {
              selectNode(node.id);
              openPanel('inspector');
            }}
            className="h-5 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors"
          >
            <SlidersHorizontal size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Tag & Attach Files (.md, .pdf, images, videos, code)"
            onClick={() => void attachExternalFilesToNode(node.id)}
            className="h-5 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors"
          >
            <Paperclip size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Duplicate Node"
            onClick={() => duplicateNode(node.id)}
            className="h-5 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors"
          >
            <Copy size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Delete Node"
            onClick={() => deleteNode(node.id)}
            className="h-5 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-white/[0.08] transition-colors"
          >
            <Trash2 size={12} strokeWidth={1.75} />
          </button>
        </div>
      )}

      <div
        className={`relative rounded-2xl glass-node-card transition-shadow ${depthTone}`}
      >
        <div
          style={{
            borderTopLeftRadius: 'var(--radius-2xl, 18px)',
            borderTopRightRadius: 'var(--radius-2xl, 18px)',
            background: headerTint
              ? `linear-gradient(180deg, color-mix(in srgb, ${headerTint} 26%, transparent) 0%, color-mix(in srgb, ${headerTint} 10%, transparent) 100%)`
              : 'rgba(255, 255, 255, 0.04)',
          }}
          className="px-3.5 py-2.5 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1 text-xs font-semibold tracking-[-0.01em] text-[var(--foreground)]">
            {node.breakpoint && (
              <span
                title="Debugger breakpoint active"
                className="w-2.5 h-2.5 rounded-full bg-[var(--error)] shadow-[0_0_8px_var(--error)] shrink-0"
              />
            )}
            <span className="shrink-0 flex items-center">
              <NodeTypeIcon type={node.type} size={13} tint={headerTint} />
            </span>
            {editingField === 'title' ? (
              <input
                autoFocus
                value={draft}
                onMouseDown={(ev) => ev.stopPropagation()}
                onChange={(ev) => setDraft(ev.target.value)}
                onBlur={commitEdit}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter') commitEdit();
                  if (ev.key === 'Escape') {
                    cancelEditRef.current = true;
                    setEditingField(null);
                  }
                }}
                className="w-full px-1.5 py-0.5 rounded-md glass-well text-xs font-medium text-[var(--foreground)] focus:outline-none"
              />
            ) : (
              <span
                onDoubleClick={(ev) => {
                  ev.stopPropagation();
                  startEdit('title');
                }}
                title="Double-click to rename node"
                className="truncate cursor-text"
              >
                {node.title}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {nodeViolations.length > 0 && (
              <span
                title={`${nodeViolations.length} architecture import violations`}
                className="px-1.5 py-0.5 rounded-md bg-error/25 text-[var(--error)] font-mono text-[10px] leading-none inline-flex items-center gap-0.5"
              >
                <ShieldAlert size={9} />
                {nodeViolations.length}
              </span>
            )}
            {isCached && (
              <span className="px-1.5 py-0.5 rounded-md bg-success/15 text-[var(--success)] font-mono text-[10px] leading-none">
                CACHED
              </span>
            )}
            {execKind !== 'ai' && (
              <span className="px-1.5 py-0.5 rounded-md bg-accent/20 text-[var(--accent)] font-mono text-[10px] leading-none uppercase">
                {execKind === 'fanout'
                  ? 'FAN'
                  : execKind === 'subflow'
                    ? 'SUB'
                    : execKind === 'foreach'
                      ? 'BATCH'
                      : execKind}
              </span>
            )}
            {driftFiles.length > 0 && (
              <span
                title={`Upstream or attached files changed since last run: ${driftFiles.join(', ')}`}
                className="px-1.5 py-0.5 rounded-md bg-warning/20 text-[var(--warning)] font-mono text-[10px] leading-none"
              >
                Upstream changed
              </span>
            )}
            {badge && (
              <span className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] leading-none whitespace-nowrap ${badge.cls}`}>
                {badge.label}
              </span>
            )}
            {editingField === 'tag' ? (
              <input
                autoFocus
                value={draft}
                onMouseDown={(ev) => ev.stopPropagation()}
                onChange={(ev) => setDraft(ev.target.value.toUpperCase().slice(0, 12))}
                onBlur={commitEdit}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter') commitEdit();
                  if (ev.key === 'Escape') {
                    cancelEditRef.current = true;
                    setEditingField(null);
                  }
                }}
                placeholder="TAG"
                className="w-16 px-1.5 py-0.5 rounded-md glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
              />
            ) : node.tag || selected ? (
              <span
                onDoubleClick={(ev) => {
                  ev.stopPropagation();
                  startEdit('tag');
                }}
                title="Double-click to edit tag"
                className={`px-1.5 py-0.5 rounded-md glass-well font-mono text-[10px] leading-none cursor-text ${
                  node.tag
                    ? 'text-foreground/85'
                    : 'text-muted-foreground/45'
                }`}
              >
                {node.tag || 'TAG'}
              </span>
            ) : null}
          </div>
        </div>

        {!isCompactZoom && (
        <div className="px-3.5 py-2.5 min-h-[46px] text-xs text-[var(--muted-foreground)] leading-relaxed">
          {editingField === 'contract' ? (
            <textarea
              autoFocus
              rows={3}
              value={draft}
              onMouseDown={(ev) => ev.stopPropagation()}
              onChange={(ev) => setDraft(ev.target.value)}
              onBlur={commitEdit}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' && !ev.shiftKey) {
                  ev.preventDefault();
                  commitEdit();
                }
                if (ev.key === 'Escape') {
                  cancelEditRef.current = true;
                  setEditingField(null);
                }
              }}
              placeholder="Describe what this node does..."
              className="w-full p-2 rounded-lg glass-well text-xs text-[var(--foreground)] focus:outline-none resize-none"
            />
          ) : (
            <div
              onDoubleClick={(ev) => {
                ev.stopPropagation();
                startEdit('contract');
              }}
              title="Double-click to describe what this node does"
              className={`whitespace-pre-line line-clamp-3 cursor-text ${
                !node.contract.trim() ? 'opacity-50 italic' : ''
              }`}
            >
              {node.contract.trim() || 'Double-click to describe what this node does...'}
            </div>
          )}

          {(assignedAgent || assignedTeam) && (
            <div className="mt-2 flex flex-wrap gap-1">
              {assignedAgent && (
                <span
                  title={`Assigned Agent: ${assignedAgent.name} (${assignedAgent.role})`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-xs)] glass-well text-[10.5px] font-medium text-[var(--foreground)]"
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: assignedAgent.color || '#4ad8ff' }}
                  />
                  <span className="truncate max-w-[140px]">{assignedAgent.name}</span>
                </span>
              )}
              {assignedTeam && (
                <span
                  title={`Assigned Team: ${assignedTeam.name}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-xs)] glass-well text-[10.5px] font-medium text-[var(--accent)]"
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: assignedTeam.color || '#34d399' }}
                  />
                  <span className="truncate max-w-[140px]">{assignedTeam.name}</span>
                </span>
              )}
            </div>
          )}

          {attachedFiles.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {attachedFiles.slice(0, 3).map((fp) => {
                const shortName = fileBasename(fp);
                const kind = classifyFileKind(fp);
                return (
                  <button
                    key={fp}
                    type="button"
                    title={`Click to preview ${fp}`}
                    onMouseDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      void openMediaOrFile(fp, true);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg glass-well hover:text-[var(--foreground)] text-xs font-mono text-[var(--muted-foreground)] max-w-[185px] transition-colors cursor-pointer"
                  >
                    {kind === 'image' ? (
                      <ImageIcon size={11} strokeWidth={1.75} className="text-sky-400 shrink-0" />
                    ) : kind === 'video' ? (
                      <Film size={11} strokeWidth={1.75} className="text-violet-400 shrink-0" />
                    ) : kind === 'audio' ? (
                      <Music size={11} strokeWidth={1.75} className="text-emerald-400 shrink-0" />
                    ) : kind === 'pdf' || kind === 'markdown' ? (
                      <FileText size={11} strokeWidth={1.75} className="text-amber-400 shrink-0" />
                    ) : (
                      <FileCode2 size={11} strokeWidth={1.75} className="shrink-0" />
                    )}
                    <span className="truncate">{shortName}</span>
                  </button>
                );
              })}
              {attachedFiles.length > 3 && (
                <button
                  type="button"
                  title="View all attached files in Inspector"
                  onMouseDown={(ev) => ev.stopPropagation()}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    selectNode(node.id);
                    openPanel('inspector');
                  }}
                  className="px-2 py-0.5 rounded-lg glass-well font-mono text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
                >
                  +{attachedFiles.length - 3}
                </button>
              )}
            </div>
          )}

          {node.verifyCommand?.trim() && (
            <div
              title={`Verify command: ${node.verifyCommand}`}
              className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg glass-well text-[11px] font-mono text-[var(--success)] max-w-full"
            >
              <Terminal size={10} strokeWidth={1.75} className="shrink-0" />
              <span className="truncate">{node.verifyCommand}</span>
            </div>
          )}

          {node.boundFolder?.trim() && (
            <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg glass-well text-[10.5px] font-mono text-[var(--accent)] max-w-full">
              <FolderTree size={10} strokeWidth={1.75} className="shrink-0" />
              <span className="truncate">{node.boundFolder}</span>
            </div>
          )}

          {heatEntry && (
            <div className="mt-1.5 px-2 py-1 rounded-lg bg-accent/15 font-mono text-[10px] text-[var(--foreground)] flex items-center justify-between gap-2">
              <span>{(heatEntry.durationMs / 1000).toFixed(1)}s</span>
              <span>{heatEntry.estimatedTokens} tok</span>
              <span>${heatEntry.estimatedCostUsd.toFixed(4)}</span>
            </div>
          )}

          {isExpanded && (
            <div
              onMouseDown={(ev) => ev.stopPropagation()}
              className="mt-2.5 pt-2.5 space-y-2 border-t border-white/[0.06]"
            >
              <div className="flex items-center gap-1 p-0.5 rounded-lg glass-well w-fit">
                {(['output', 'files', 'ask'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setWbTab(t)}
                    className={`h-5 px-2 rounded-md text-[10.5px] capitalize ${
                      wbTab === t
                        ? 'glass-pill text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)]'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {wbTab === 'output' && (
                <div className="rounded-xl glass-well p-2.5 font-mono text-[11px] text-foreground/85 max-h-32 overflow-y-auto hairline-scroll whitespace-pre-wrap">
                  {lastManifestNode?.outputExcerpt ||
                    'Run this workflow to inspect live output, touched files, and handoff payloads here.'}
                </div>
              )}
              {wbTab === 'files' && (
                <div className="space-y-1 max-h-32 overflow-y-auto hairline-scroll">
                  {(lastManifestNode?.touchedFiles.length
                    ? lastManifestNode.touchedFiles
                    : attachedFiles
                  ).length === 0 ? (
                    <div className="text-[11px] text-[var(--muted-foreground)]">
                      No attached or modified files yet.
                    </div>
                  ) : (
                    (lastManifestNode?.touchedFiles.length
                      ? lastManifestNode.touchedFiles
                      : attachedFiles
                    ).map((fp) => (
                      <button
                        key={fp}
                        type="button"
                        onClick={() => void openMediaOrFile(fp, true)}
                        className="w-full px-2 py-1 rounded-lg glass-well text-left font-mono text-[10.5px] text-[var(--foreground)] hover:text-[var(--accent)] truncate"
                      >
                        {fp}
                      </button>
                    ))
                  )}
                </div>
              )}
              {wbTab === 'ask' && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={inlinePrompt}
                    onChange={(ev) => setInlinePrompt(ev.target.value)}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' && inlinePrompt.trim()) {
                        setScopedNode(node.id);
                        const txt = inlinePrompt.trim();
                        setInlinePrompt('');
                        void sendChat(txt);
                      }
                    }}
                    placeholder={`Ask about ${node.title}...`}
                    className="flex-1 h-7 px-2.5 rounded-lg glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!inlinePrompt.trim()}
                    onClick={() => {
                      if (!inlinePrompt.trim()) return;
                      setScopedNode(node.id);
                      const txt = inlinePrompt.trim();
                      setInlinePrompt('');
                      void sendChat(txt);
                    }}
                    className="h-7 px-2.5 rounded-lg glass-gem text-[11px] font-medium flex items-center gap-1 disabled:opacity-40"
                  >
                    <Send size={10} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        )}

        {showPlugsSection && (
          <div className="py-1.5 bg-black/10 grid grid-cols-2 gap-x-2">
            <div className="space-y-0.5 min-w-0">
              {inputs.map((port) => {
                const tone = portSemanticColor(port.label, node.accentColor);
                const isSemanticTone =
                  tone === 'var(--error)' || tone === 'var(--success)' || tone === 'var(--warning)';
                const isEditing =
                  editingPort?.direction === 'inputs' && editingPort.id === port.id;

                return (
                  <div
                    key={port.id}
                    className="relative group/port min-h-[24px] pl-3.5 pr-1 flex items-center gap-1"
                  >
                    <Handle
                      id={port.id}
                      type="target"
                      position={Position.Left}
                      style={{ top: '50%', backgroundColor: tone }}
                      className="!w-3 !h-3 !border-0 shadow-[0_0_10px_rgba(0,0,0,0.75)]"
                    />
                    {isEditing ? (
                      <input
                        autoFocus
                        value={portDraft}
                        onMouseDown={(ev) => ev.stopPropagation()}
                        onChange={(ev) => setPortDraft(ev.target.value)}
                        onBlur={commitPortEdit}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter') commitPortEdit();
                          if (ev.key === 'Escape') {
                            cancelEditRef.current = true;
                            setEditingPort(null);
                          }
                        }}
                        className="w-full min-w-0 px-1.5 py-0.5 rounded-md glass-well text-[11px] text-[var(--foreground)] focus:outline-none"
                      />
                    ) : (
                      <span
                        onDoubleClick={(ev) => {
                          ev.stopPropagation();
                          startPortEdit('inputs', port.id, port.label);
                        }}
                        title={`Input plug "${port.label}" (double-click to rename)`}
                        style={isSemanticTone ? { color: tone } : undefined}
                        className={`text-[11px] truncate cursor-text ${
                          isSemanticTone ? 'font-medium' : 'text-foreground/85'
                        }`}
                      >
                        {port.label}
                      </span>
                    )}
                    {!isEditing && (
                      <button
                        type="button"
                        title={`Remove input "${port.label}"`}
                        onMouseDown={(ev) => ev.stopPropagation()}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setNodePorts(
                            node.id,
                            'inputs',
                            inputs.filter((p) => p.id !== port.id)
                          );
                        }}
                        className={`ml-auto h-4 w-4 rounded flex items-center justify-center shrink-0 text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-white/[0.08] transition-opacity ${
                          selected
                            ? 'opacity-65 hover:opacity-100'
                            : 'opacity-0 group-hover/port:opacity-80'
                        }`}
                      >
                        <X size={10} strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                );
              })}

              {selected && inputs.length < MAX_NODE_PORTS && (
                <div className="pl-3 pr-1 pt-0.5">
                  <button
                    type="button"
                    title="Add input plug"
                    onMouseDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setNodePorts(node.id, 'inputs', appendPort('in', inputs));
                    }}
                    className="h-5 px-1.5 rounded text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06] flex items-center gap-1 transition-colors"
                  >
                    <Plus size={10} strokeWidth={2} />
                    <span>Input</span>
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-0.5 min-w-0">
              {outputs.map((port) => {
                const tone = portSemanticColor(port.label, node.accentColor);
                const isSemanticTone =
                  tone === 'var(--error)' || tone === 'var(--success)' || tone === 'var(--warning)';
                const isEditing =
                  editingPort?.direction === 'outputs' && editingPort.id === port.id;

                return (
                  <div
                    key={port.id}
                    className="relative group/port min-h-[24px] pl-1 pr-3.5 flex items-center justify-end gap-1"
                  >
                    {!isEditing && (
                      <button
                        type="button"
                        title={`Remove output "${port.label}"`}
                        onMouseDown={(ev) => ev.stopPropagation()}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setNodePorts(
                            node.id,
                            'outputs',
                            outputs.filter((p) => p.id !== port.id)
                          );
                        }}
                        className={`mr-auto h-4 w-4 rounded flex items-center justify-center shrink-0 text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-white/[0.08] transition-opacity ${
                          selected
                            ? 'opacity-65 hover:opacity-100'
                            : 'opacity-0 group-hover/port:opacity-80'
                        }`}
                      >
                        <X size={10} strokeWidth={1.75} />
                      </button>
                    )}
                    {isEditing ? (
                      <input
                        autoFocus
                        value={portDraft}
                        onMouseDown={(ev) => ev.stopPropagation()}
                        onChange={(ev) => setPortDraft(ev.target.value)}
                        onBlur={commitPortEdit}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter') commitPortEdit();
                          if (ev.key === 'Escape') {
                            cancelEditRef.current = true;
                            setEditingPort(null);
                          }
                        }}
                        className="w-full min-w-0 px-1.5 py-0.5 rounded-md glass-well text-[11px] text-right text-[var(--foreground)] focus:outline-none"
                      />
                    ) : (
                      <span
                        onDoubleClick={(ev) => {
                          ev.stopPropagation();
                          startPortEdit('outputs', port.id, port.label);
                        }}
                        title={`Output plug "${port.label}" (double-click to rename)`}
                        style={isSemanticTone ? { color: tone } : undefined}
                        className={`text-[11px] truncate text-right cursor-text ${
                          isSemanticTone ? 'font-medium' : 'text-foreground/85'
                        }`}
                      >
                        {port.label}
                      </span>
                    )}
                    <Handle
                      id={port.id}
                      type="source"
                      position={Position.Right}
                      style={{ top: '50%', backgroundColor: tone }}
                      className="!w-3 !h-3 !border-0 shadow-[0_0_10px_rgba(0,0,0,0.75)]"
                    />
                  </div>
                );
              })}

              {selected && outputs.length < MAX_NODE_PORTS && (
                <div className="pl-1 pr-3 pt-0.5 flex justify-end">
                  <button
                    type="button"
                    title="Add output plug"
                    onMouseDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setNodePorts(node.id, 'outputs', appendPort('out', outputs));
                    }}
                    className="h-5 px-1.5 rounded text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06] flex items-center gap-1 transition-colors"
                  >
                    <Plus size={10} strokeWidth={2} />
                    <span>Output</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {lastManifestNode && !isCompactZoom && (() => {
          const configuredModel = node.model || assignedAgent?.model || resolvedDefault.model || '';
          const ranModel = lastManifestNode.model || lastManifestNode.provider;
          const modelDiffers =
            Boolean(configuredModel) &&
            Boolean(ranModel) &&
            ranModel.toLowerCase() !== configuredModel.toLowerCase();
          const failedHere =
            node.runState === 'failed' || lastManifestNode.status === 'failed';
          return (
            <div
              onMouseDown={(ev) => ev.stopPropagation()}
              className="px-3.5 py-1.5 bg-black/20 space-y-1.5 text-[10.5px]"
            >
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span
                  title={`Last executed by ${lastManifestNode.provider} / ${ranModel}`}
                  className={`inline-flex items-center gap-1 font-mono min-w-0 ${
                    modelDiffers ? 'text-[var(--warning)]' : 'text-[var(--muted-foreground)]'
                  }`}
                >
                  <span className="shrink-0 opacity-75">Ran:</span>
                  <ProviderIcon providerId={lastManifestNode.provider} size={10} />
                  <span className="truncate">{ranModel}</span>
                </span>
                {lastManifestNode.touchedFiles.length > 0 && (
                  <div className="flex items-center gap-1 shrink-0">
                    {lastManifestNode.touchedFiles.slice(0, 1).map((fp) => (
                      <button
                        key={fp}
                        type="button"
                        title={`Open modified file ${fp}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          openPanel('editor');
                          void openMediaOrFile(fp, false);
                        }}
                        className="px-1.5 py-0.5 rounded glass-well font-mono text-[10px] text-[var(--accent)] hover:text-[var(--foreground)] max-w-[96px] truncate"
                      >
                        {fileBasename(fp)}
                      </button>
                    ))}
                    {lastManifestNode.touchedFiles.length > 1 && (
                      <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                        +{lastManifestNode.touchedFiles.length - 1}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {failedHere && (
                <div className="space-y-1.5">
                  {lastManifestNode.outputExcerpt && (
                    <div className="px-2 py-1 rounded-md bg-error/10 font-mono text-[10px] text-[var(--error)] line-clamp-2 whitespace-pre-wrap">
                      {lastManifestNode.outputExcerpt}
                    </div>
                  )}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        void runFlow(false, node.id, false, false);
                      }}
                      className="h-5 px-2 rounded-md glass-pill text-[10px] font-medium text-[var(--foreground)] inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <Play size={9} strokeWidth={2} />
                      <span>Retry From Here</span>
                    </button>
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setModelPopOpen(true);
                      }}
                      className="h-5 px-2 rounded-md glass-well text-[10px] text-[var(--accent)] hover:text-[var(--foreground)]"
                    >
                      Switch Model
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        <button
          ref={modelBtnRef}
          type="button"
          onMouseDown={(ev) => ev.stopPropagation()}
          onClick={(ev) => {
            ev.stopPropagation();
            setModelPopOpen((o) => !o);
          }}
          className="w-full rounded-b-2xl pl-3.5 pr-2.5 py-2 bg-black/15 hover:bg-white/[0.05] flex items-center justify-between gap-1.5 text-left transition-colors"
        >
          <span className="flex items-center gap-2 min-w-0 text-[var(--muted-foreground)]">
            <span className="shrink-0 flex items-center">
              <ProviderIcon providerId={activeProviderId} size={12} />
            </span>
            <span className="text-xs text-[var(--foreground)] truncate">{activeModelLabel}</span>
          </span>
          <ChevronDown size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
        </button>

        <PopoverMenu
          open={modelPopOpen}
          anchorRef={modelBtnRef}
          onClose={() => setModelPopOpen(false)}
          searchable
          searchPlaceholder="Filter connected CLI models..."
          sections={modelSections}
          minWidth={252}
        />
      </div>
    </div>
  );
});
