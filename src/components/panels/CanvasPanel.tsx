import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  type Connection,
  type Edge,
  type NodeChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertCircle,
  AlertTriangle,
  Box,
  CheckCircle2,
  Clock,
  Compass,
  Copy,
  Eraser,
  FileCode2,
  LayoutTemplate,
  Map as MapIcon,
  Maximize2,
  Minus,
  Play,
  Plus,
  Redo2,
  Repeat,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { getThemePreset } from '../../lib/appearance';
import {
  buildPortList,
  getNodeOutputs,
  MAX_NODE_PORTS,
  portSemanticColor,
} from '../../lib/nodePorts';
import { getConnectedProviders, resolveActiveModelSelection } from '../../lib/providers';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { NodePort } from '../../types/domain';
import { PopoverMenu, type PopoverSection } from '../ui/PopoverMenu';
import { nodeAccentColor, ProviderIcon } from '../ui/ProviderIcon';
import { InspectorPanel } from './InspectorPanel';
import { LogicNodeCard, type LogicFlowNode, type LogicNodeData } from './LogicNodeCard';
import { SpecPanel } from './SpecPanel';

const NODE_TYPES = { logic: LogicNodeCard };

const CREATE_ACCENT_SWATCHES: { label: string; value: string | null }[] = [
  { label: 'Auto', value: null },
  { label: 'Slate', value: '#8c919e' },
  { label: 'Emerald', value: '#3fb97c' },
  { label: 'Amber', value: '#d99b38' },
  { label: 'Coral', value: '#dc5b5b' },
  { label: 'Sky', value: '#5aa7e8' },
  { label: 'Violet', value: '#a78bfa' },
];

interface ContextMenuState {
  x: number;
  y: number;
  nodeId: string | null;
  flowPos: { x: number; y: number };
}

interface CreateDialogState {
  pos?: { x: number; y: number };
}

function CanvasInner() {
  const graph = useWorkspaceStore((s) => s.graph);
  const workflows = useWorkspaceStore((s) => s.workflows);
  const activeWorkflowId = useWorkspaceStore((s) => s.activeWorkflowId);
  const spec = useWorkspaceStore((s) => s.spec);
  const config = useWorkspaceStore((s) => s.config);
  const providers = useWorkspaceStore((s) => s.providers);
  const flowContinuation = useWorkspaceStore((s) => s.flowContinuation);
  const selectedNodeIds = useWorkspaceStore((s) => s.selectedNodeIds);
  const isRunning = useWorkspaceStore((s) => s.isRunning);
  const runProgressLabel = useWorkspaceStore((s) => s.runProgressLabel);
  const showMinimap = useWorkspaceStore((s) => s.showMinimap);
  const appearanceTheme = useWorkspaceStore((s) => s.appearance.theme);
  const undoStackLen = useWorkspaceStore((s) => s.undoStack.length);
  const redoStackLen = useWorkspaceStore((s) => s.redoStack.length);

  const createWorkflow = useWorkspaceStore((s) => s.createWorkflow);
  const switchWorkflow = useWorkspaceStore((s) => s.switchWorkflow);
  const renameWorkflow = useWorkspaceStore((s) => s.renameWorkflow);
  const duplicateWorkflow = useWorkspaceStore((s) => s.duplicateWorkflow);
  const deleteWorkflow = useWorkspaceStore((s) => s.deleteWorkflow);

  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const setSelectedNodes = useWorkspaceStore((s) => s.setSelectedNodes);
  const selectAllNodes = useWorkspaceStore((s) => s.selectAllNodes);
  const setScopedNode = useWorkspaceStore((s) => s.setScopedNode);
  const updateGraph = useWorkspaceStore((s) => s.updateGraph);
  const addNode = useWorkspaceStore((s) => s.addNode);
  const duplicateNode = useWorkspaceStore((s) => s.duplicateNode);
  const duplicateSelectedNodes = useWorkspaceStore((s) => s.duplicateSelectedNodes);
  const deleteNode = useWorkspaceStore((s) => s.deleteNode);
  const deleteSelectedNodes = useWorkspaceStore((s) => s.deleteSelectedNodes);
  const clearCanvas = useWorkspaceStore((s) => s.clearCanvas);
  const loadStarterFlow = useWorkspaceStore((s) => s.loadStarterFlow);
  const undo = useWorkspaceStore((s) => s.undo);
  const redo = useWorkspaceStore((s) => s.redo);
  const tidyGraph = useWorkspaceStore((s) => s.tidyGraph);
  const toggleMinimap = useWorkspaceStore((s) => s.toggleMinimap);
  const runFlow = useWorkspaceStore((s) => s.runFlow);
  const resumeFlowContinuation = useWorkspaceStore((s) => s.resumeFlowContinuation);
  const dismissFlowContinuation = useWorkspaceStore((s) => s.dismissFlowContinuation);
  const setActiveModel = useWorkspaceStore((s) => s.setActiveModel);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const stopRun = useWorkspaceStore((s) => s.stopRun);
  const updateProjectConfig = useWorkspaceStore((s) => s.updateProjectConfig);
  const exportFlowJson = useWorkspaceStore((s) => s.exportFlowJson);
  const importFlowJson = useWorkspaceStore((s) => s.importFlowJson);

  const openPanel = useLayoutStore((s) => s.openPanel);
  const canvasDrawerTab = useLayoutStore((s) => s.canvasDrawerTab);
  const setCanvasDrawerTab = useLayoutStore((s) => s.setCanvasDrawerTab);

  const { zoomIn, zoomOut, fitView, screenToFlowPosition, getZoom } = useReactFlow();

  const [zoomPct, setZoomPct] = useState(100);
  const [spacePanning, setSpacePanning] = useState(false);
  const [lintOpen, setLintOpen] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [switchModelOpen, setSwitchModelOpen] = useState(false);
  const [verifyCmdDraft, setVerifyCmdDraft] = useState('');
  const [verifyPos, setVerifyPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [renamingWfId, setRenamingWfId] = useState<string | null>(null);
  const [wfNameDraft, setWfNameDraft] = useState('');
  const cancelWfRenameRef = useRef(false);

  const [createDialog, setCreateDialog] = useState<CreateDialogState | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftTag, setDraftTag] = useState('NODE');
  const [draftContract, setDraftContract] = useState('');
  const [draftInputs, setDraftInputs] = useState<NodePort[]>(() => buildPortList('in', 1));
  const [draftOutputs, setDraftOutputs] = useState<NodePort[]>(() => buildPortList('out', 1));
  const [draftAccent, setDraftAccent] = useState<string | null>(null);
  const [draftVerifyCmd, setDraftVerifyCmd] = useState('');

  const lintBtnRef = useRef<HTMLButtonElement>(null);
  const verifyBtnRef = useRef<HTMLButtonElement>(null);
  const switchModelBtnRef = useRef<HTMLButtonElement>(null);
  const verifyPopRef = useRef<HTMLDivElement>(null);
  const createTitleRef = useRef<HTMLInputElement>(null);

  const connectedProviders = useMemo(() => getConnectedProviders(providers), [providers]);
  const activeSelection = useMemo(
    () => resolveActiveModelSelection(providers, config),
    [providers, config]
  );
  const switchModelSections = useMemo<PopoverSection[]>(() => {
    if (connectedProviders.length === 0) {
      return [
        {
          title: 'Connected CLIs',
          items: [
            {
              id: 'open-providers',
              label: 'Connect a CLI in Settings -> Providers',
              onSelect: () => openSettings('providers'),
            },
          ],
        },
      ];
    }
    return connectedProviders.map((p) => ({
      title: `${p.name} (${p.models.length})`,
      items: p.models.map((m) => ({
        id: `${p.id}:${m}`,
        label: m,
        icon: <ProviderIcon providerId={p.id} size={12} />,
        statusDot: 'ready' as const,
        active: activeSelection.providerId === p.id && activeSelection.model === m,
        onSelect: () => void setActiveModel(p.id, m),
      })),
    }));
  }, [connectedProviders, activeSelection, setActiveModel, openSettings]);

  const openCreateDialog = useCallback((pos?: { x: number; y: number }) => {
    setContextMenu(null);
    setDraftTitle('');
    setDraftTag('NODE');
    setDraftContract('');
    setDraftInputs(buildPortList('in', 1));
    setDraftOutputs(buildPortList('out', 1));
    setDraftAccent(null);
    setDraftVerifyCmd('');
    setCreateDialog({ pos });
  }, []);

  const submitCreateDialog = useCallback(() => {
    if (!createDialog) return;
    addNode({
      title: draftTitle.trim() || 'New Node',
      tag: draftTag.trim().toUpperCase().slice(0, 12),
      contract: draftContract,
      inputs: draftInputs.map((p, idx) => ({
        ...p,
        label: p.label.trim() || (draftInputs.length === 1 ? 'In' : `In ${idx + 1}`),
      })),
      outputs: draftOutputs.map((p, idx) => ({
        ...p,
        label: p.label.trim() || (draftOutputs.length === 1 ? 'Out' : `Out ${idx + 1}`),
      })),
      accentColor: draftAccent,
      verifyCommand: draftVerifyCmd.trim() || null,
      pos: createDialog.pos,
    });
    setCreateDialog(null);
  }, [
    createDialog,
    addNode,
    draftTitle,
    draftTag,
    draftContract,
    draftInputs,
    draftOutputs,
    draftAccent,
    draftVerifyCmd,
  ]);

  useEffect(() => {
    setVerifyCmdDraft(config?.verifyCommand ?? '');
  }, [config?.verifyCommand]);

  useEffect(() => {
    if (!createDialog) return;
    useWorkspaceStore.getState().pushOverlayBlock();
    const timer = window.setTimeout(() => createTitleRef.current?.focus(), 0);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setCreateDialog(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      useWorkspaceStore.getState().popOverlayBlock();
      window.removeEventListener('keydown', onKey);
    };
  }, [Boolean(createDialog)]);

  useEffect(() => {
    if (!verifyOpen) return;
    useWorkspaceStore.getState().pushOverlayBlock();
    const anchor = verifyBtnRef.current;
    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      const width = 296;
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
      const top = Math.min(rect.bottom + 6, window.innerHeight - 250);
      setVerifyPos({ top, left });
    }
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (
        verifyPopRef.current &&
        !verifyPopRef.current.contains(target) &&
        verifyBtnRef.current &&
        !verifyBtnRef.current.contains(target)
      ) {
        setVerifyOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setVerifyOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      useWorkspaceStore.getState().popOverlayBlock();
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [verifyOpen]);

  useEffect(() => {
    if (!contextMenu) return;
    useWorkspaceStore.getState().pushOverlayBlock();
    return () => {
      useWorkspaceStore.getState().popOverlayBlock();
    };
  }, [Boolean(contextMenu)]);

  const nodeVerifyCount = useMemo(
    () => (graph?.nodes ?? []).filter((n) => Boolean(n.verifyCommand?.trim())).length,
    [graph]
  );
  const verifyLoopEnabled = Boolean(config?.verifyLoopEnabled);
  const verifyMaxIterations = config?.verifyMaxIterations ?? 3;

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (createDialog) return;
      const tag = (document.activeElement?.tagName ?? '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (ev.code === 'Space') {
        ev.preventDefault();
        setSpacePanning(true);
      } else if ((ev.key === 'Delete' || ev.key === 'Backspace') && selectedNodeIds.length > 0) {
        ev.preventDefault();
        deleteSelectedNodes();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a') {
        ev.preventDefault();
        selectAllNodes();
      } else if (
        (ev.ctrlKey || ev.metaKey) &&
        ev.key.toLowerCase() === 'd' &&
        selectedNodeIds.length > 0
      ) {
        ev.preventDefault();
        duplicateSelectedNodes();
      } else if (ev.key === 'Escape') {
        setContextMenu(null);
        setVerifyOpen(false);
        if (selectedNodeIds.length > 0) {
          setSelectedNodes([]);
        }
      }
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      if (ev.code === 'Space') setSpacePanning(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    createDialog,
    selectedNodeIds.length,
    deleteSelectedNodes,
    duplicateSelectedNodes,
    selectAllNodes,
    setSelectedNodes,
  ]);

  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);

  const rfNodes: LogicFlowNode[] = useMemo(() => {
    if (!graph) return [];
    return graph.nodes.map((node) => ({
      id: node.id,
      type: 'logic',
      position: { x: node.x, y: node.y },
      selected: selectedSet.has(node.id),
      data: { node },
    }));
  }, [graph, selectedSet]);

  const rfEdges: Edge[] = useMemo(() => {
    if (!graph) return [];
    const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
    return graph.edges.map((edge) => {
      const srcNode = nodeMap.get(edge.source);
      const srcPort = srcNode
        ? getNodeOutputs(srcNode).find((p) => p.id === edge.sourcePort)
        : undefined;
      const stroke = portSemanticColor(
        srcPort?.label ?? edge.sourcePort,
        srcNode?.accentColor ?? null
      );
      return {
        id: edge.id,
        source: edge.source,
        sourceHandle: edge.sourcePort,
        target: edge.target,
        targetHandle: edge.targetPort,
        animated: isRunning,
        style: { stroke },
      };
    });
  }, [graph, isRunning]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<LogicFlowNode>[]) => {
      const selectChanges = changes.filter(
        (c): c is Extract<NodeChange<LogicFlowNode>, { type: 'select' }> => c.type === 'select'
      );
      if (selectChanges.length > 0) {
        const nextSet = new Set(useWorkspaceStore.getState().selectedNodeIds);
        for (const ch of selectChanges) {
          if (ch.selected) nextSet.add(ch.id);
          else nextSet.delete(ch.id);
        }
        setSelectedNodes(Array.from(nextSet));
      }

      const posMoves = changes.filter(
        (c): c is Extract<NodeChange<LogicFlowNode>, { type: 'position' }> =>
          c.type === 'position' && Boolean(c.position)
      );
      if (posMoves.length > 0) {
        const pushUndo = posMoves.some((m) => m.dragging === false);
        updateGraph((prev) => {
          const map = new Map(posMoves.map((m) => [m.id, m.position!]));
          return {
            ...prev,
            nodes: prev.nodes.map((n) => {
              const p = map.get(n.id);
              return p
                ? { ...n, x: Math.round(p.x / 8) * 8, y: Math.round(p.y / 8) * 8 }
                : n;
            }),
          };
        }, pushUndo);
      }
    },
    [updateGraph, setSelectedNodes]
  );

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      const source = conn.source;
      const target = conn.target;
      const sourcePort = conn.sourceHandle ?? 'out';
      const targetPort = conn.targetHandle ?? 'in';
      updateGraph((prev) => {
        const exists = prev.edges.some(
          (e) =>
            e.source === source &&
            e.sourcePort === sourcePort &&
            e.target === target &&
            e.targetPort === targetPort
        );
        if (exists) return prev;
        return {
          ...prev,
          edges: [
            ...prev.edges,
            {
              id: `edge-${Date.now().toString(36)}`,
              source,
              sourcePort,
              target,
              targetPort,
            },
          ],
        };
      });
    },
    [updateGraph]
  );

  const lintIssues = spec?.lintIssues ?? [];
  const errorCount = lintIssues.filter((i) => i.severity === 'error').length;
  const shortSpec = (spec?.hash ?? 'pending').replace('sha256:', '');
  const isEmpty = (graph?.nodes.length ?? 0) === 0;
  const themePreset = getThemePreset(appearanceTheme);

  return (
    <div
      className="relative flex-1 min-h-0 flex flex-col bg-[var(--content)] overflow-hidden"
      onClick={() => setContextMenu(null)}
    >
      <div className="h-9 px-2 border-b border-[var(--border)] chrome-bar flex items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto whitespace-nowrap hairline-scroll">
          {workflows.map((wf) => {
            const active = wf.id === activeWorkflowId;
            const isRenaming = renamingWfId === wf.id;
            return (
              <div
                key={wf.id}
                onClick={() => switchWorkflow(wf.id)}
                onDoubleClick={(ev) => {
                  ev.stopPropagation();
                  cancelWfRenameRef.current = false;
                  setRenamingWfId(wf.id);
                  setWfNameDraft(wf.name);
                }}
                title={`${wf.name} (${wf.graph.nodes.length} nodes) - double-click to rename`}
                className={`group/wftab h-6 pl-2 pr-1 rounded-md text-[11px] flex items-center gap-1.5 cursor-pointer transition-all shrink-0 max-w-[180px] ${
                  active
                    ? 'tab-elevated text-[var(--foreground)] font-medium'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-card/55 border border-transparent'
                }`}
              >
                {isRenaming ? (
                  <input
                    autoFocus
                    value={wfNameDraft}
                    onFocus={(ev) => ev.currentTarget.select()}
                    onClick={(ev) => ev.stopPropagation()}
                    onDoubleClick={(ev) => ev.stopPropagation()}
                    onChange={(ev) => setWfNameDraft(ev.target.value)}
                    onBlur={() => {
                      if (cancelWfRenameRef.current) {
                        cancelWfRenameRef.current = false;
                        setRenamingWfId(null);
                        return;
                      }
                      if (wfNameDraft.trim()) renameWorkflow(wf.id, wfNameDraft.trim());
                      setRenamingWfId(null);
                    }}
                    onKeyDown={(ev) => {
                      ev.stopPropagation();
                      if (ev.key === 'Enter') {
                        ev.preventDefault();
                        cancelWfRenameRef.current = false;
                        if (wfNameDraft.trim()) renameWorkflow(wf.id, wfNameDraft.trim());
                        setRenamingWfId(null);
                      } else if (ev.key === 'Escape') {
                        ev.preventDefault();
                        cancelWfRenameRef.current = true;
                        setRenamingWfId(null);
                      }
                    }}
                    className="w-28 h-5 px-1 rounded bg-[var(--background)] border border-[var(--muted-foreground)] text-[11px] text-[var(--foreground)] focus:outline-none"
                  />
                ) : (
                  <>
                    <span className="truncate">{wf.name}</span>
                    <span className="font-mono text-[10px] text-[var(--muted-foreground)] tabular-nums shrink-0">
                      {wf.graph.nodes.length}
                    </span>
                  </>
                )}
                {!isRenaming && (
                  <button
                    type="button"
                    title={`Duplicate ${wf.name}`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      duplicateWorkflow(wf.id);
                    }}
                    className="h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)] opacity-0 group-hover/wftab:opacity-100 transition-opacity shrink-0"
                  >
                    <Copy size={9} strokeWidth={1.75} />
                  </button>
                )}
                {workflows.length > 1 && !isRenaming && (
                  <button
                    type="button"
                    title={`Delete ${wf.name}`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      deleteWorkflow(wf.id);
                    }}
                    className={`h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--background)] transition-opacity shrink-0 ${
                      active ? 'opacity-65 hover:opacity-100' : 'opacity-0 group-hover/wftab:opacity-100'
                    }`}
                  >
                    <X size={10} strokeWidth={1.75} />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            title="New Workflow Canvas"
            onClick={() => createWorkflow()}
            className="h-6 px-2 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] inline-flex items-center gap-1 transition-colors shrink-0"
          >
            <Plus size={11} strokeWidth={2} />
            <span>Flow</span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            title="Undo (Ctrl+Z)"
            disabled={undoStackLen === 0}
            onClick={undo}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors disabled:opacity-30"
          >
            <Undo2 size={13} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Redo (Ctrl+Y)"
            disabled={redoStackLen === 0}
            onClick={redo}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors disabled:opacity-30"
          >
            <Redo2 size={13} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Auto-Layout Flow"
            disabled={isEmpty}
            onClick={tidyGraph}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors disabled:opacity-30"
          >
            <LayoutTemplate size={13} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Clear Canvas (Start Clean)"
            disabled={isEmpty}
            onClick={clearCanvas}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--card)] transition-colors disabled:opacity-30"
          >
            <Eraser size={13} strokeWidth={1.75} />
          </button>

          <div className="h-3.5 w-px bg-[var(--card-border)] mx-0.5" />

          <button
            ref={lintBtnRef}
            type="button"
            title="Pre-Flight Spec Lint"
            onClick={() => setLintOpen((o) => !o)}
            className={`h-6 px-2 rounded-md text-xs flex items-center gap-1.5 transition-colors ${
              errorCount > 0
                ? 'text-[var(--error)] hover:bg-[var(--card)]'
                : lintIssues.length > 0
                  ? 'text-[var(--warning)] hover:bg-[var(--card)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]'
            }`}
          >
            {errorCount > 0 || lintIssues.length > 0 ? (
              <AlertCircle size={12} strokeWidth={1.75} />
            ) : (
              <CheckCircle2 size={12} strokeWidth={1.75} className="text-[var(--success)]" />
            )}
            <span className="tabular-nums">{lintIssues.length} Lint</span>
          </button>

          {runProgressLabel && (
            <span className="h-6 px-2 rounded-md text-xs font-mono text-[var(--foreground)] bg-[var(--card)] border border-[var(--card-border)] flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]" />
              <span className="truncate max-w-[140px]">{runProgressLabel}</span>
            </span>
          )}

          <button
            type="button"
            title="Toggle Node Inspector Drawer"
            onClick={() =>
              setCanvasDrawerTab(canvasDrawerTab === 'inspector' ? null : 'inspector')
            }
            className={`h-6 px-2 rounded-md text-xs border flex items-center gap-1 transition-colors btn-tactile ${
              canvasDrawerTab === 'inspector'
                ? 'bg-[var(--card)] border-accent/55 text-[var(--accent)] font-medium'
                : 'bg-[var(--card)] border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:border-[var(--muted-foreground)]'
            }`}
          >
            <SlidersHorizontal size={11} strokeWidth={1.75} />
            <span className="hidden xl:inline">Inspect</span>
          </button>

          <button
            type="button"
            title="Toggle Compiled Spec Drawer"
            onClick={() => setCanvasDrawerTab(canvasDrawerTab === 'spec' ? null : 'spec')}
            className={`h-6 px-2 rounded-md text-xs border flex items-center gap-1 transition-colors btn-tactile ${
              canvasDrawerTab === 'spec'
                ? 'bg-[var(--card)] border-accent/55 text-[var(--accent)] font-medium'
                : 'bg-[var(--card)] border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:border-[var(--muted-foreground)]'
            }`}
          >
            <FileCode2 size={11} strokeWidth={1.75} />
            <span className="hidden xl:inline">Spec</span>
          </button>

          <button
            type="button"
            disabled={isRunning || isEmpty}
            title="Audit Flow (Read-only Plan)"
            onClick={() => void runFlow(true)}
            className="h-6 px-2 rounded-md text-xs text-[var(--foreground)] bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] flex items-center gap-1 transition-colors disabled:opacity-35 btn-tactile"
          >
            <Compass size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
            <span>Plan</span>
          </button>

          <button
            ref={verifyBtnRef}
            type="button"
            title="Configure Bounded Verify-Until-Pass Loop"
            onClick={() => setVerifyOpen((o) => !o)}
            className={`h-6 px-2 rounded-md text-xs border flex items-center gap-1.5 transition-colors btn-tactile ${
              verifyLoopEnabled
                ? 'bg-[var(--card)] border-success/60 text-[var(--foreground)]'
                : 'bg-[var(--card)] border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:border-[var(--muted-foreground)]'
            }`}
          >
            <Repeat
              size={11}
              strokeWidth={1.75}
              className={verifyLoopEnabled ? 'text-[var(--success)]' : 'text-[var(--muted-foreground)]'}
            />
            <span className="tabular-nums">
              {verifyLoopEnabled ? `Verify ${verifyMaxIterations}x` : 'Verify'}
            </span>
          </button>

          {isRunning ? (
            <button
              type="button"
              title="Stop Active Run"
              onClick={() => void stopRun()}
              className="h-6 px-2.5 rounded-md text-xs font-medium bg-[var(--card)] border border-[var(--error)] text-[var(--error)] hover:bg-[var(--background)] flex items-center gap-1 transition-colors btn-tactile"
            >
              <Square size={10} strokeWidth={2} />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isEmpty}
              title="Compile & Execute Flow"
              onClick={() => void runFlow(false)}
              className="h-6 px-2.5 rounded-md text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-95 flex items-center gap-1 transition-all disabled:opacity-35 btn-tactile btn-primary-depth"
            >
              <Play size={11} strokeWidth={2} />
              <span>Run</span>
            </button>
          )}
        </div>
      </div>

      {flowContinuation && !isRunning && flowContinuation.status !== 'running' && (() => {
        const isQuota = flowContinuation.reasonKind === 'quota';
        const isPowerLoss = flowContinuation.reasonKind === 'power_loss';
        const isCanceled = flowContinuation.reasonKind === 'canceled';
        const pausedNodeTitle = flowContinuation.interruptedNodeId
          ? workflows
              .find((w) => w.id === flowContinuation.workflowId)
              ?.graph.nodes.find((n) => n.id === flowContinuation.interruptedNodeId)?.title ??
            graph?.nodes.find((n) => n.id === flowContinuation.interruptedNodeId)?.title ??
            null
          : null;
        const switchedSelection = Boolean(
          activeSelection.connected &&
            activeSelection.model &&
            (activeSelection.providerId !== flowContinuation.provider ||
              activeSelection.model !== flowContinuation.model)
        );
        const bannerTone = isQuota
          ? 'bg-warning/10 border-warning/35'
          : isPowerLoss
            ? 'bg-accent/10 border-accent/35'
            : isCanceled
              ? 'bg-[var(--card)] border-[var(--card-border)]'
              : 'bg-error/10 border-error/35';
        const titleTone = isQuota
          ? 'text-[var(--warning)]'
          : isPowerLoss
            ? 'text-[var(--foreground)]'
            : isCanceled
              ? 'text-[var(--foreground)]'
              : 'text-[var(--error)]';
        const reasonHeading = isQuota
          ? `Quota limit paused "${flowContinuation.workflowName}"`
          : isPowerLoss
            ? `Unfinished workflow "${flowContinuation.workflowName}" recovered after exit / power loss`
            : isCanceled
              ? `Paused workflow "${flowContinuation.workflowName}"`
              : `Workflow "${flowContinuation.workflowName}" interrupted`;
        return (
          <div className={`px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs ${bannerTone}`}>
            <div className="flex items-start gap-2 min-w-0 flex-1">
              {isCanceled ? (
                <Clock size={14} strokeWidth={1.75} className="text-[var(--muted-foreground)] mt-0.5 shrink-0" />
              ) : (
                <AlertTriangle size={14} strokeWidth={1.75} className={`mt-0.5 shrink-0 ${titleTone}`} />
              )}
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`font-medium ${titleTone}`}>{reasonHeading}</span>
                  <span className="px-1.5 py-0.5 rounded bg-background/80 border border-[var(--card-border)] font-mono text-[10px] text-[var(--foreground)] tabular-nums">
                    {flowContinuation.completedNodeIds.length}/{flowContinuation.totalNodes} stages verified
                  </span>
                  {pausedNodeTitle && (
                    <span className="font-mono text-[10px] text-[var(--muted-foreground)] truncate max-w-[200px]">
                      Next: {pausedNodeTitle}
                    </span>
                  )}
                </div>
                {flowContinuation.detail && (
                  <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                    {flowContinuation.detail}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void resumeFlowContinuation()}
                className="h-6 px-2.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-95 text-xs font-medium inline-flex items-center gap-1.5 transition-opacity btn-tactile btn-primary-depth"
              >
                <Play size={10} strokeWidth={2} />
                <span>
                  {switchedSelection
                    ? `Continue with ${activeSelection.provider?.shortName ?? activeSelection.providerId} / ${activeSelection.model}`
                    : 'Continue Workflow'}
                </span>
              </button>
              <button
                ref={switchModelBtnRef}
                type="button"
                onClick={() => setSwitchModelOpen((o) => !o)}
                className="h-6 px-2 rounded-md bg-[var(--background)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] inline-flex items-center gap-1 transition-colors btn-tactile"
              >
                <ProviderIcon providerId={activeSelection.providerId || flowContinuation.provider} size={11} />
                <span>Switch CLI / Model</span>
              </button>
              <button
                type="button"
                title="Dismiss unfinished workflow banner"
                onClick={() => void dismissFlowContinuation()}
                className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)] transition-colors"
              >
                <X size={12} strokeWidth={1.75} />
              </button>
            </div>
          </div>
        );
      })()}

      <div className="flex-1 min-h-0 flex flex-row overflow-hidden">
        <div
          className={`relative flex-1 min-w-0 min-h-0 ${spacePanning ? 'cursor-grab' : ''}`}
        onDoubleClick={(ev) => {
          const target = ev.target as HTMLElement;
          if (target.closest('.react-flow__node')) return;
          const pos = screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
          openCreateDialog(pos);
        }}
        onContextMenu={(ev) => {
          ev.preventDefault();
          const target = ev.target as HTMLElement;
          const nodeEl = target.closest('.react-flow__node') as HTMLElement | null;
          const nodeId = nodeEl?.getAttribute('data-id') ?? null;
          if (nodeId && !selectedSet.has(nodeId)) selectNode(nodeId);
          setContextMenu({
            x: Math.min(ev.clientX, window.innerWidth - 230),
            y: Math.min(ev.clientY, window.innerHeight - 280),
            nodeId,
            flowPos: screenToFlowPosition({ x: ev.clientX, y: ev.clientY }),
          });
        }}
      >
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={NODE_TYPES}
          onNodesChange={handleNodesChange}
          onConnect={handleConnect}
          onEdgeClick={(_, edge) => {
            updateGraph((prev) => ({
              ...prev,
              edges: prev.edges.filter((e) => e.id !== edge.id),
            }));
          }}
          onMoveEnd={() => setZoomPct(Math.round(getZoom() * 100))}
          snapToGrid
          snapGrid={[8, 8]}
          selectionOnDrag={!spacePanning}
          selectionMode={SelectionMode.Partial}
          multiSelectionKeyCode={['Shift', 'Control', 'Meta']}
          panOnDrag={spacePanning ? [0, 1] : [1]}
          zoomOnDoubleClick={false}
          minZoom={0.45}
          maxZoom={1.6}
          fitView
        >
          {showMinimap && !isEmpty && (
            <MiniMap
              pannable
              zoomable
              nodeColor={(n) => {
                const data = n.data as LogicNodeData | undefined;
                return data
                  ? data.node.accentColor || nodeAccentColor(data.node.type)
                  : '#8c919e';
              }}
              maskColor={themePreset.minimapMask}
            />
          )}
        </ReactFlow>

        {isEmpty && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 z-10">
            <div className="pointer-events-auto max-w-sm rounded-xl bg-sidebar/95 border border-[var(--card-border)] p-5 text-center space-y-3 surface-card-shadow">
              <div className="text-xs font-medium text-[var(--foreground)]">Clean Canvas</div>
              <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                Click Add Node, double-click anywhere, or right-click to create a customizable node
                with any number of input and output plugs.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openCreateDialog({ x: 120, y: 144 })}
                  className="h-7 px-3 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium hover:opacity-95 flex items-center gap-1 btn-tactile btn-primary-depth"
                >
                  <Plus size={12} strokeWidth={2} />
                  <span>Add Node</span>
                </button>
                <button
                  type="button"
                  onClick={loadStarterFlow}
                  className="h-7 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] btn-tactile"
                >
                  Starter Template
                </button>
              </div>
            </div>
          </div>
        )}

        {selectedNodeIds.length > 1 && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 px-2.5 py-1 rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-popover-shadow flex items-center gap-2 text-xs">
            <span className="font-mono text-[var(--foreground)]">
              {selectedNodeIds.length} selected
            </span>
            <div className="h-3.5 w-px bg-[var(--card-border)]" />
            <button
              type="button"
              onClick={duplicateSelectedNodes}
              className="h-6 px-2 rounded-md text-[var(--foreground)] hover:bg-[var(--card)] flex items-center gap-1"
            >
              <Copy size={12} strokeWidth={1.75} />
              <span>Duplicate</span>
            </button>
            <button
              type="button"
              onClick={deleteSelectedNodes}
              className="h-6 px-2 rounded-md text-[var(--error)] hover:bg-error/15 flex items-center gap-1"
            >
              <Trash2 size={12} strokeWidth={1.75} />
              <span>Delete All</span>
            </button>
            <button
              type="button"
              title="Clear selection"
              onClick={() => setSelectedNodes([])}
              className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
            >
              <X size={12} strokeWidth={1.75} />
            </button>
          </div>
        )}

        <div className="pointer-events-none absolute bottom-3.5 inset-x-0 flex justify-center z-20 px-3">
          <div className="pointer-events-auto inline-flex items-center gap-1 p-1 rounded-xl bg-sidebar/92 backdrop-blur-md border border-[var(--card-border)] surface-popover-shadow">
            <button
              type="button"
              onClick={() => openCreateDialog()}
              className="h-7 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs font-medium text-[var(--foreground)] flex items-center gap-1.5 transition-colors"
            >
              <Plus size={13} strokeWidth={1.75} />
              <span>Add Node</span>
            </button>

            <div className="h-4 w-px bg-[var(--card-border)] mx-0.5" />

            <button
              type="button"
              title="Zoom Out"
              onClick={() => {
                void zoomOut();
                window.setTimeout(() => setZoomPct(Math.round(getZoom() * 100)), 180);
              }}
              className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
            >
              <Minus size={13} strokeWidth={1.75} />
            </button>
            <span className="px-1.5 font-mono tabular-nums text-xs text-[var(--muted-foreground)]">
              {zoomPct}%
            </span>
            <button
              type="button"
              title="Zoom In"
              onClick={() => {
                void zoomIn();
                window.setTimeout(() => setZoomPct(Math.round(getZoom() * 100)), 180);
              }}
              className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
            >
              <Plus size={13} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Reset Zoom / Fit Flow"
              onClick={() => {
                void fitView({ padding: 0.18 });
                window.setTimeout(() => setZoomPct(Math.round(getZoom() * 100)), 180);
              }}
              className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
            >
              <Maximize2 size={12} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Toggle Minimap"
              onClick={toggleMinimap}
              className={`h-7 w-7 rounded-lg flex items-center justify-center transition-colors ${
                showMinimap
                  ? 'bg-[var(--card)] text-[var(--foreground)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]'
              }`}
            >
              <MapIcon size={13} strokeWidth={1.75} />
            </button>

            <div className="hidden sm:block h-4 w-px bg-[var(--card-border)] mx-0.5" />

            <button
              type="button"
              title="Open Compiled Spec"
              onClick={() => openPanel('spec')}
              className="hidden sm:flex h-7 px-2 rounded-lg text-xs font-mono text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] items-center gap-1 transition-colors"
            >
              <FileCode2 size={12} strokeWidth={1.75} />
              <span className="tabular-nums">{shortSpec}</span>
            </button>
          </div>
        </div>
        </div>

        {canvasDrawerTab && (
          <aside className="w-[320px] max-w-[44%] shrink-0 border-l border-[var(--border)] bg-[var(--sidebar)] flex flex-col overflow-hidden">
            <div className="h-8 px-2 border-b border-[var(--border)] bg-background/40 flex items-center justify-between gap-1 shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCanvasDrawerTab('inspector')}
                  className={`h-6 px-2 rounded-md text-xs flex items-center gap-1 transition-colors ${
                    canvasDrawerTab === 'inspector'
                      ? 'bg-[var(--card)] text-[var(--foreground)] font-medium border border-accent/40'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <SlidersHorizontal size={11} strokeWidth={1.75} />
                  <span>Inspector</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCanvasDrawerTab('spec')}
                  className={`h-6 px-2 rounded-md text-xs flex items-center gap-1 transition-colors ${
                    canvasDrawerTab === 'spec'
                      ? 'bg-[var(--card)] text-[var(--foreground)] font-medium border border-accent/40'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <FileCode2 size={11} strokeWidth={1.75} />
                  <span>Compiled Spec</span>
                </button>
              </div>
              <button
                type="button"
                title="Close drawer"
                onClick={() => setCanvasDrawerTab(null)}
                className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
              >
                <X size={12} strokeWidth={1.75} />
              </button>
            </div>
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {canvasDrawerTab === 'inspector' ? <InspectorPanel /> : <SpecPanel />}
            </div>
          </aside>
        )}
      </div>

      <PopoverMenu
        open={switchModelOpen}
        anchorRef={switchModelBtnRef}
        onClose={() => setSwitchModelOpen(false)}
        searchable
        searchPlaceholder="Switch CLI / model to continue..."
        minWidth={264}
        sections={switchModelSections}
      />

      <PopoverMenu
        open={lintOpen}
        anchorRef={lintBtnRef}
        onClose={() => setLintOpen(false)}
        minWidth={300}
        sections={[
          {
            title: 'Pre-Flight Spec Lint',
            items:
              lintIssues.length === 0
                ? [
                    {
                      id: 'ok',
                      label: 'No lint errors or warnings detected',
                      statusDot: 'ready',
                      onSelect: () => {},
                    },
                  ]
                : lintIssues.map((issue, idx) => ({
                    id: `${issue.code}-${idx}`,
                    label: issue.message,
                    hint: issue.code,
                    statusDot: issue.severity === 'error' ? 'warn' : 'muted',
                    onSelect: () => {
                      if (issue.nodeId) {
                        selectNode(issue.nodeId);
                        openPanel('inspector');
                      }
                    },
                  })),
          },
        ]}
      />

      {contextMenu && (
        <div
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onClick={(ev) => ev.stopPropagation()}
          className="fixed z-50 w-56 p-1.5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow space-y-0.5"
        >
          {contextMenu.nodeId ? (
            <>
              <div className="px-2.5 py-1 text-xs font-medium text-[var(--muted-foreground)] truncate">
                {selectedNodeIds.length > 1
                  ? `${selectedNodeIds.length} Selected Nodes`
                  : (graph?.nodes.find((n) => n.id === contextMenu.nodeId)?.title ?? 'Node')}
              </div>
              {selectedNodeIds.length <= 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setScopedNode(contextMenu.nodeId);
                      openPanel('chat');
                      setContextMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--foreground)]"
                  >
                    Focus in Chats
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      selectNode(contextMenu.nodeId);
                      openPanel('inspector');
                      setContextMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--foreground)]"
                  >
                    Inspect Node &amp; Plugs
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  if (selectedNodeIds.length > 1) duplicateSelectedNodes();
                  else duplicateNode(contextMenu.nodeId!);
                  setContextMenu(null);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--foreground)]"
              >
                {selectedNodeIds.length > 1
                  ? `Duplicate ${selectedNodeIds.length} Nodes`
                  : 'Duplicate Node'}
              </button>
              <div className="my-1 border-t border-[var(--card-border)]" />
              <button
                type="button"
                onClick={() => {
                  if (selectedNodeIds.length > 1) deleteSelectedNodes();
                  else deleteNode(contextMenu.nodeId!);
                  setContextMenu(null);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--error)]"
              >
                {selectedNodeIds.length > 1
                  ? `Delete ${selectedNodeIds.length} Nodes`
                  : 'Delete Node'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => openCreateDialog(contextMenu.flowPos)}
                className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] font-medium flex items-center gap-2"
              >
                <Plus size={13} strokeWidth={1.75} />
                <span>Add Node Here...</span>
              </button>
              <div className="my-1 border-t border-[var(--card-border)]" />
              <button
                type="button"
                onClick={() => {
                  selectAllNodes();
                  setContextMenu(null);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--foreground)]"
              >
                Select All Nodes (Ctrl+A)
              </button>
              <button
                type="button"
                onClick={() => {
                  tidyGraph();
                  setContextMenu(null);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--foreground)]"
              >
                Tidy Layout
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  void exportFlowJson();
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--foreground)]"
              >
                Export Flow (.json)
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  void importFlowJson();
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--foreground)]"
              >
                Import Flow (.json)
              </button>
              <button
                type="button"
                onClick={() => {
                  clearCanvas();
                  setContextMenu(null);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--error)]"
              >
                Clear Canvas
              </button>
            </>
          )}
        </div>
      )}

      {createDialog &&
        createPortal(
          <div
            onClick={(ev) => {
              if (ev.target === ev.currentTarget) setCreateDialog(null);
            }}
            className="fixed inset-0 z-[90] bg-[var(--backdrop)] backdrop-blur-[2px] flex items-center justify-center p-4"
          >
            <form
              onSubmit={(ev) => {
                ev.preventDefault();
                submitCreateDialog();
              }}
              className="w-full max-w-lg rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow overflow-hidden flex flex-col"
            >
              <div className="h-11 px-4 border-b border-[var(--card-border)] chrome-bar flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--foreground)]">
                  <Box size={14} strokeWidth={1.75} className="text-[var(--accent)]" />
                  <span>Create Node</span>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateDialog(null)}
                  className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
                >
                  <X size={14} strokeWidth={1.75} />
                </button>
              </div>

              <div className="p-4 space-y-3.5 max-h-[75vh] overflow-y-auto hairline-scroll">
                <div className="grid grid-cols-[1fr_96px] gap-2.5">
                  <div className="space-y-1">
                    <label className="text-xs text-[var(--muted-foreground)]">Node Name</label>
                    <input
                      ref={createTitleRef}
                      type="text"
                      value={draftTitle}
                      onChange={(ev) => setDraftTitle(ev.target.value)}
                      placeholder="e.g. Validate Auth, Fetch User, Run Tests"
                      className="w-full h-8 px-2.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:border-[var(--muted-foreground)] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-[var(--muted-foreground)]">Tag</label>
                    <input
                      type="text"
                      value={draftTag}
                      onChange={(ev) =>
                        setDraftTag(ev.target.value.toUpperCase().slice(0, 12))
                      }
                      placeholder="NODE"
                      className="w-full h-8 px-2 rounded-lg bg-[var(--background)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:border-[var(--muted-foreground)] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs text-[var(--muted-foreground)]">
                    What This Node Does
                  </label>
                  <textarea
                    rows={2}
                    value={draftContract}
                    onChange={(ev) => setDraftContract(ev.target.value)}
                    placeholder="Describe the behavior, rule, branch condition, or task for this node..."
                    className="w-full p-2.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] leading-relaxed focus:border-[var(--muted-foreground)] focus:outline-none resize-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--foreground)]">
                        Input Plugs
                      </span>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          title="Decrease input plugs"
                          disabled={draftInputs.length <= 0}
                          onClick={() =>
                            setDraftInputs((prev) =>
                              buildPortList('in', prev.length - 1, prev)
                            )
                          }
                          className="h-6 w-6 rounded-md bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
                        >
                          <Minus size={11} strokeWidth={2} />
                        </button>
                        <span className="w-6 text-center font-mono text-xs tabular-nums text-[var(--foreground)]">
                          {draftInputs.length}
                        </span>
                        <button
                          type="button"
                          title="Increase input plugs"
                          disabled={draftInputs.length >= MAX_NODE_PORTS}
                          onClick={() =>
                            setDraftInputs((prev) =>
                              buildPortList('in', prev.length + 1, prev)
                            )
                          }
                          className="h-6 w-6 rounded-md bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
                        >
                          <Plus size={11} strokeWidth={2} />
                        </button>
                      </div>
                    </div>

                    {draftInputs.length === 0 ? (
                      <div className="py-1 text-[11px] text-[var(--muted-foreground)]">
                        0 inputs (entry / trigger node)
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {draftInputs.map((port, idx) => (
                          <div key={port.id} className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={port.label}
                              onChange={(ev) => {
                                const val = ev.target.value.slice(0, 24);
                                setDraftInputs((prev) =>
                                  prev.map((p, i) => (i === idx ? { ...p, label: val } : p))
                                );
                              }}
                              placeholder={`In ${idx + 1}`}
                              className="flex-1 min-w-0 h-7 px-2 rounded-md bg-[var(--card)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:border-[var(--muted-foreground)] focus:outline-none"
                            />
                            <button
                              type="button"
                              title="Remove input plug"
                              onClick={() =>
                                setDraftInputs((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--card)] shrink-0"
                            >
                              <X size={11} strokeWidth={1.75} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--foreground)]">
                        Output Plugs
                      </span>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          title="Decrease output plugs"
                          disabled={draftOutputs.length <= 0}
                          onClick={() =>
                            setDraftOutputs((prev) =>
                              buildPortList('out', prev.length - 1, prev)
                            )
                          }
                          className="h-6 w-6 rounded-md bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
                        >
                          <Minus size={11} strokeWidth={2} />
                        </button>
                        <span className="w-6 text-center font-mono text-xs tabular-nums text-[var(--foreground)]">
                          {draftOutputs.length}
                        </span>
                        <button
                          type="button"
                          title="Increase output plugs"
                          disabled={draftOutputs.length >= MAX_NODE_PORTS}
                          onClick={() =>
                            setDraftOutputs((prev) =>
                              buildPortList('out', prev.length + 1, prev)
                            )
                          }
                          className="h-6 w-6 rounded-md bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
                        >
                          <Plus size={11} strokeWidth={2} />
                        </button>
                      </div>
                    </div>

                    {draftOutputs.length === 0 ? (
                      <div className="py-1 text-[11px] text-[var(--muted-foreground)]">
                        0 outputs (terminal / sink node)
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {draftOutputs.map((port, idx) => (
                          <div key={port.id} className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={port.label}
                              onChange={(ev) => {
                                const val = ev.target.value.slice(0, 24);
                                setDraftOutputs((prev) =>
                                  prev.map((p, i) => (i === idx ? { ...p, label: val } : p))
                                );
                              }}
                              placeholder={`Out ${idx + 1}`}
                              className="flex-1 min-w-0 h-7 px-2 rounded-md bg-[var(--card)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:border-[var(--muted-foreground)] focus:outline-none"
                            />
                            <button
                              type="button"
                              title="Remove output plug"
                              onClick={() =>
                                setDraftOutputs((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--card)] shrink-0"
                            >
                              <X size={11} strokeWidth={1.75} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs text-[var(--muted-foreground)]">Accent Color</label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {CREATE_ACCENT_SWATCHES.map((swatch) => {
                      const active = draftAccent === swatch.value;
                      return (
                        <button
                          key={swatch.label}
                          type="button"
                          title={swatch.label}
                          onClick={() => setDraftAccent(swatch.value)}
                          className={`h-6 px-2 rounded-md border text-xs flex items-center gap-1.5 transition-colors ${
                            active
                              ? 'border-[var(--foreground)] bg-[var(--sidebar)] text-[var(--foreground)]'
                              : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:border-[var(--muted-foreground)]'
                          }`}
                        >
                          {swatch.value ? (
                            <span
                              style={{ backgroundColor: swatch.value }}
                              className="w-2.5 h-2.5 rounded-full"
                            />
                          ) : (
                            <span>Auto</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs text-[var(--muted-foreground)]">
                    Verify Command (Optional Exit-0 Check)
                  </label>
                  <input
                    type="text"
                    value={draftVerifyCmd}
                    onChange={(ev) => setDraftVerifyCmd(ev.target.value)}
                    placeholder="e.g. npm test or cargo test"
                    className="w-full h-8 px-2.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:border-[var(--muted-foreground)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="px-4 py-2.5 border-t border-[var(--card-border)] bg-[var(--sidebar)] flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  Plugs can also be edited directly on the node or in Inspector.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCreateDialog(null)}
                    className="h-7 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="h-7 px-3 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium hover:opacity-95 flex items-center gap-1 transition-all btn-tactile btn-primary-depth"
                  >
                    <Plus size={12} strokeWidth={2} />
                    <span>Create Node</span>
                  </button>
                </div>
              </div>
            </form>
          </div>,
          document.body
        )}

      {verifyOpen &&
        createPortal(
          <div
            ref={verifyPopRef}
            style={{ top: verifyPos.top, left: verifyPos.left, width: 296 }}
            className="fixed z-[80] rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow p-3 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-[var(--foreground)]">
                  Verify-Until-Pass Loop
                </div>
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  Bounded test-repair loop with stall breaker.
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  void updateProjectConfig({
                    verifyLoopEnabled: !verifyLoopEnabled,
                    verifyCommand: verifyCmdDraft.trim(),
                  })
                }
                className={`h-6 px-2.5 rounded-md text-xs font-medium border transition-colors ${
                  verifyLoopEnabled
                    ? 'bg-success/15 border-success/50 text-[var(--success)]'
                    : 'bg-[var(--background)] border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {verifyLoopEnabled ? 'Enabled' : 'Off'}
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-[var(--muted-foreground)]">
                Verification Command (must exit 0)
              </label>
              <input
                type="text"
                value={verifyCmdDraft}
                onChange={(ev) => setVerifyCmdDraft(ev.target.value)}
                onBlur={() =>
                  void updateProjectConfig({ verifyCommand: verifyCmdDraft.trim() })
                }
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter') {
                    ev.preventDefault();
                    void updateProjectConfig({ verifyCommand: verifyCmdDraft.trim() });
                  }
                }}
                placeholder="e.g. npm test, cargo test, npx tsc --noEmit"
                className="w-full h-7 px-2 rounded-md bg-[var(--background)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:border-[var(--muted-foreground)] focus:outline-none"
              />
              {nodeVerifyCount > 0 && (
                <div className="text-[11px] text-[var(--success)]">
                  + {nodeVerifyCount} node verify{' '}
                  {nodeVerifyCount === 1 ? 'command' : 'commands'} detected
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-[var(--muted-foreground)]">Max Attempts</label>
              <div className="grid grid-cols-3 gap-1.5">
                {[2, 3, 5].map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => void updateProjectConfig({ verifyMaxIterations: count })}
                    className={`h-7 rounded-md border text-xs font-mono transition-colors ${
                      verifyMaxIterations === count
                        ? 'bg-[var(--foreground)] text-[var(--background)] border-[var(--foreground)] font-medium'
                        : 'bg-[var(--background)] text-[var(--muted-foreground)] border-[var(--card-border)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {count}x
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-1 border-t border-[var(--card-border)] flex items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--muted-foreground)]">
                Stops early if error repeats.
              </span>
              <button
                type="button"
                disabled={
                  isRunning ||
                  isEmpty ||
                  (!verifyCmdDraft.trim() && nodeVerifyCount === 0)
                }
                onClick={async () => {
                  await updateProjectConfig({
                    verifyLoopEnabled: true,
                    verifyCommand: verifyCmdDraft.trim(),
                  });
                  setVerifyOpen(false);
                  void runFlow(false);
                }}
                className="h-7 px-2.5 rounded-md bg-[var(--foreground)] text-[var(--background)] text-xs font-medium hover:opacity-90 disabled:opacity-35 shrink-0"
              >
                Run &amp; Verify
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export function CanvasPanel() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}
