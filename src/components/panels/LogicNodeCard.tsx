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
  Image as ImageIcon,
  MessageSquare,
  Music,
  Paperclip,
  Plus,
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
  queued: { label: 'QUEUE', cls: 'bg-[var(--background)] text-[var(--muted-foreground)]' },
  running: { label: 'RUN', cls: 'bg-[var(--foreground)] text-[var(--background)] font-medium' },
  waiting_approval: {
    label: 'WAIT',
    cls: 'bg-[var(--background)] border border-[var(--warning)]/50 text-[var(--warning)] font-medium',
  },
  verified: { label: 'OK', cls: 'bg-[var(--background)] text-[var(--success)]' },
  failed: {
    label: 'FAIL',
    cls: 'bg-[var(--background)] border border-[var(--error)]/50 text-[var(--error)] font-medium',
  },
  canceled: { label: 'STOP', cls: 'bg-[var(--background)] text-[var(--warning)]' },
};

export const LogicNodeCard = memo(function LogicNodeCard({
  data,
  selected,
}: NodeProps<LogicFlowNode>) {
  const { node } = data;
  const updateNodeInternals = useUpdateNodeInternals();
  const providers = useWorkspaceStore((s) => s.providers);
  const config = useWorkspaceStore((s) => s.config);
  const selectedCount = useWorkspaceStore((s) => s.selectedNodeIds.length);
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
  const modelBtnRef = useRef<HTMLButtonElement>(null);
  const cancelEditRef = useRef(false);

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
    updateNodeInternals,
  ]);

  const badge = RUN_BADGE[node.runState];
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

  const setNodeRoute = (providerId: string | null, modelName: string | null) => {
    updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === node.id ? { ...n, provider: providerId, model: modelName } : n
      ),
    }));
  };

  const connectedProviders = getConnectedProviders(providers);
  const resolvedDefault = resolveActiveModelSelection(providers, config);

  const modelSections: PopoverSection[] = [
    {
      items: [
        {
          id: 'inherit',
          label: `Inherit Default (${resolvedDefault.model || 'Connect CLI'})`,
          active: !node.provider && !node.model,
          onSelect: () => setNodeRoute(null, null),
        },
      ],
    },
    ...connectedProviders.map((p) => ({
      title: `${p.name} (${p.models.length})`,
      items: p.models.map((m) => ({
        id: `${p.id}:${m}`,
        label: m,
        icon: <ProviderIcon providerId={p.id} size={12} />,
        statusDot: 'ready' as const,
        active: node.provider === p.id && node.model === m,
        onSelect: () => setNodeRoute(p.id, m),
      })),
    })),
  ];

  const borderTone =
    node.runState === 'failed'
      ? 'border-[var(--error)] ring-1 ring-[var(--error)]/40'
      : node.runState === 'waiting_approval'
        ? 'border-[var(--warning)] ring-1 ring-[var(--warning)]/40'
        : node.runState === 'running'
          ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/45'
          : selected
            ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/35'
            : 'border-[var(--card-border)] hover:border-[var(--muted-foreground)]';

  const activeProviderId = node.provider ?? resolvedDefault.providerId;
  const activeModelLabel = node.model
    ? node.model
    : `Inherit (${resolvedDefault.model || 'Connect CLI'})`;

  const showPlugsSection = inputs.length > 0 || outputs.length > 0 || Boolean(selected);

  return (
    <div className="relative w-[268px]">
      {selected && selectedCount <= 1 && (
        <div
          onMouseDown={(ev) => ev.stopPropagation()}
          className="absolute -top-9 left-0 z-30 h-7 px-1 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] surface-popover-shadow flex items-center gap-0.5"
        >
          <button
            type="button"
            title="Focus in Chats"
            onClick={() => {
              setScopedNode(node.id);
              openPanel('chat');
            }}
            className="h-5 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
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
            className="h-5 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
          >
            <SlidersHorizontal size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Tag & Attach Files (.md, .pdf, images, videos, code)"
            onClick={() => void attachExternalFilesToNode(node.id)}
            className="h-5 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
          >
            <Paperclip size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Duplicate Node"
            onClick={() => duplicateNode(node.id)}
            className="h-5 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
          >
            <Copy size={12} strokeWidth={1.75} />
          </button>
          <div className="h-3 w-px bg-[var(--card-border)] mx-0.5" />
          <button
            type="button"
            title="Delete Node"
            onClick={() => deleteNode(node.id)}
            className="h-5 w-6 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--card)] transition-colors"
          >
            <Trash2 size={12} strokeWidth={1.75} />
          </button>
        </div>
      )}

      <div
        className={`relative rounded-xl bg-[var(--card)] border surface-elevated transition-shadow ${borderTone}`}
      >
        <div
          style={{
            borderTopLeftRadius: 'max(0px, calc(var(--radius-xl, 10px) - 1px))',
            borderTopRightRadius: 'max(0px, calc(var(--radius-xl, 10px) - 1px))',
            background: headerTint
              ? `linear-gradient(180deg, color-mix(in srgb, ${headerTint} 26%, var(--card)) 0%, color-mix(in srgb, ${headerTint} 16%, var(--card)) 100%)`
              : 'color-mix(in srgb, var(--foreground) 4%, var(--card))',
            borderBottomColor: headerTint
              ? `color-mix(in srgb, ${headerTint} 34%, var(--border))`
              : 'var(--border)',
          }}
          className="px-3 py-2 border-b flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1 text-xs font-semibold tracking-[-0.01em] text-[var(--foreground)]">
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
                className="w-full px-1 py-0.5 rounded bg-[var(--background)] border border-[var(--muted-foreground)] text-xs font-medium text-[var(--foreground)] focus:outline-none"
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
            {badge && (
              <span className={`px-1.5 py-0.5 rounded font-mono text-xs leading-none ${badge.cls}`}>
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
                className="w-16 px-1 py-0.5 rounded bg-[var(--background)] border border-[var(--muted-foreground)] font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
              />
            ) : node.tag || selected ? (
              <span
                onDoubleClick={(ev) => {
                  ev.stopPropagation();
                  startEdit('tag');
                }}
                title="Double-click to edit tag"
                className={`px-1.5 py-0.5 rounded bg-[var(--background)]/55 border border-[var(--border)]/70 font-mono text-[10px] leading-none cursor-text ${
                  node.tag
                    ? 'text-[var(--foreground)]/85'
                    : 'text-[var(--muted-foreground)]/45'
                }`}
              >
                {node.tag || 'TAG'}
              </span>
            ) : null}
          </div>
        </div>

        <div className="px-3 py-2.5 min-h-[46px] text-xs text-[var(--muted-foreground)] leading-relaxed">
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
              className="w-full p-1.5 rounded bg-[var(--background)] border border-[var(--muted-foreground)] text-xs text-[var(--foreground)] focus:outline-none resize-none"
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
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[var(--background)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] hover:text-[var(--foreground)] text-xs font-mono text-[var(--muted-foreground)] max-w-[185px] transition-colors cursor-pointer"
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
                  className="px-1.5 py-0.5 rounded-md bg-[var(--background)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] font-mono text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
                >
                  +{attachedFiles.length - 3}
                </button>
              )}
            </div>
          )}

          {node.verifyCommand?.trim() && (
            <div
              title={`Verify command: ${node.verifyCommand}`}
              className="mt-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[var(--background)] border border-[var(--card-border)] text-[11px] font-mono text-[var(--success)] max-w-full"
            >
              <Terminal size={10} strokeWidth={1.75} className="shrink-0" />
              <span className="truncate">{node.verifyCommand}</span>
            </div>
          )}
        </div>

        {showPlugsSection && (
          <div className="border-t border-[var(--border)] py-1.5 grid grid-cols-2 gap-x-2">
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
                      className="!w-3 !h-3 !border-2 !border-[var(--card)]"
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
                        className="w-full min-w-0 px-1 py-0.5 rounded bg-[var(--background)] border border-[var(--muted-foreground)] text-[11px] text-[var(--foreground)] focus:outline-none"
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
                          isSemanticTone ? 'font-medium' : 'text-[var(--foreground)]/85'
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
                        className={`ml-auto h-4 w-4 rounded flex items-center justify-center shrink-0 text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--background)] transition-opacity ${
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
                    className="h-5 px-1.5 rounded text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)] flex items-center gap-1 transition-colors"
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
                        className={`mr-auto h-4 w-4 rounded flex items-center justify-center shrink-0 text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--background)] transition-opacity ${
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
                        className="w-full min-w-0 px-1 py-0.5 rounded bg-[var(--background)] border border-[var(--muted-foreground)] text-[11px] text-right text-[var(--foreground)] focus:outline-none"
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
                          isSemanticTone ? 'font-medium' : 'text-[var(--foreground)]/85'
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
                      className="!w-3 !h-3 !border-2 !border-[var(--card)]"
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
                    className="h-5 px-1.5 rounded text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)] flex items-center gap-1 transition-colors"
                  >
                    <Plus size={10} strokeWidth={2} />
                    <span>Output</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        <button
          ref={modelBtnRef}
          type="button"
          onMouseDown={(ev) => ev.stopPropagation()}
          onClick={(ev) => {
            ev.stopPropagation();
            setModelPopOpen((o) => !o);
          }}
          className="w-full rounded-b-xl pl-3.5 pr-2.5 py-1.5 border-t border-[var(--border)] bg-[var(--background)]/35 hover:bg-[var(--background)]/70 flex items-center justify-between gap-1.5 text-left transition-colors"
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
