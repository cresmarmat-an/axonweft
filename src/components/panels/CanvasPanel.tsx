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
  Bug,
  CheckCircle2,
  Clock,
  Compass,
  Copy,
  Cpu,
  Eraser,
  FileCode2,
  Flame,
  GitCompare,
  Layers,
  LayoutTemplate,
  Map as MapIcon,
  Maximize2,
  Minus,
  Network,
  Pause,
  Pin,
  Play,
  Plus,
  Redo2,
  Repeat,
  ShieldAlert,
  SkipForward,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  Users,
  Variable,
  Wrench,
  X,
} from 'lucide-react';
import { getThemePreset } from '../../lib/appearance';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import {
  buildPortList,
  getNodeOutputs,
  MAX_NODE_PORTS,
  portSemanticColor,
} from '../../lib/nodePorts';
import { getConnectedProviders, resolveActiveModelSelection } from '../../lib/providers';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { GraphDiffSummary, NodePort } from '../../types/domain';
import { PopoverMenu, type PopoverSection } from '../ui/PopoverMenu';
import { nodeAccentColor, ProviderIcon } from '../ui/ProviderIcon';
import { InspectorPanel } from './InspectorPanel';
import { LogicNodeCard, type LogicFlowNode, type LogicNodeData } from './LogicNodeCard';
import { SpecPanel } from './SpecPanel';
import { SwarmPanel } from './SwarmPanel';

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
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const heatmapEnabled = useWorkspaceStore((s) => s.heatmapEnabled);
  const toggleHeatmap = useWorkspaceStore((s) => s.toggleHeatmap);
  const generateFlowFromPrompt = useWorkspaceStore((s) => s.generateFlowFromPrompt);
  const reverseMapRepoToCanvas = useWorkspaceStore((s) => s.reverseMapRepoToCanvas);
  const addFlowFrame = useWorkspaceStore((s) => s.addFlowFrame);
  const updateFlowFrame = useWorkspaceStore((s) => s.updateFlowFrame);
  const deleteFlowFrame = useWorkspaceStore((s) => s.deleteFlowFrame);
  const upsertWorkflowVariable = useWorkspaceStore((s) => s.upsertWorkflowVariable);
  const deleteWorkflowVariable = useWorkspaceStore((s) => s.deleteWorkflowVariable);
  const refreshNodeDrift = useWorkspaceStore((s) => s.refreshNodeDrift);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const canvasSubView = useWorkspaceStore((s) => s.canvasSubView);
  const setCanvasSubView = useWorkspaceStore((s) => s.setCanvasSubView);
  const wirePackets = useWorkspaceStore((s) => s.wirePackets);
  const flowDebugState = useWorkspaceStore((s) => s.flowDebugState);
  const architectureViolations = useWorkspaceStore((s) => s.architectureViolations);
  const saveWirePacketOverride = useWorkspaceStore((s) => s.saveWirePacketOverride);
  const controlFlowDebug = useWorkspaceStore((s) => s.controlFlowDebug);
  const checkArchitectureBoundaries = useWorkspaceStore((s) => s.checkArchitectureBoundaries);
  const refreshWirePackets = useWorkspaceStore((s) => s.refreshWirePackets);
  const setCanvasZoom = useWorkspaceStore((s) => s.setCanvasZoom);

  const openPanel = useLayoutStore((s) => s.openPanel);
  const canvasDrawerTab = useLayoutStore((s) => s.canvasDrawerTab);
  const setCanvasDrawerTab = useLayoutStore((s) => s.setCanvasDrawerTab);

  const { zoomIn, zoomOut, fitView, screenToFlowPosition, getZoom } = useReactFlow();

  const [zoomPct, setZoomPct] = useState(100);
  const [spacePanning, setSpacePanning] = useState(false);
  const [lintOpen, setLintOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [promptGenOpen, setPromptGenOpen] = useState(false);
  const [promptGoalDraft, setPromptGoalDraft] = useState('');
  const [promptVerifyDraft, setPromptVerifyDraft] = useState('');
  const [varsOpen, setVarsOpen] = useState(false);
  const [newVarKey, setNewVarKey] = useState('');
  const [newVarVal, setNewVarVal] = useState('');
  const [framesOpen, setFramesOpen] = useState(false);
  const [graphDiff, setGraphDiff] = useState<GraphDiffSummary | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [packetDraft, setPacketDraft] = useState('');
  const [packetPinnedDraft, setPacketPinnedDraft] = useState(false);
  const [archDrawerOpen, setArchDrawerOpen] = useState(false);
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
  const toolsBtnRef = useRef<HTMLButtonElement>(null);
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
              label: 'Connect a CLI in Settings / Models',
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
    void refreshWirePackets();
  }, [activeWorkflowId, rootPath, refreshWirePackets]);

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? graph?.edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [graph, selectedEdgeId]
  );

  useEffect(() => {
    if (!selectedEdgeId) return;
    const pkt = wirePackets[selectedEdgeId];
    setPacketDraft(pkt?.payloadJson ?? '{\n  "status": "ok"\n}');
    setPacketPinnedDraft(Boolean(pkt?.pinned));
  }, [selectedEdgeId, wirePackets]);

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
      const pkt = wirePackets[edge.id];
      const baseStroke = portSemanticColor(
        srcPort?.label ?? edge.sourcePort,
        srcNode?.accentColor ?? null
      );
      const stroke =
        selectedEdgeId === edge.id
          ? 'var(--accent)'
          : pkt?.pinned
            ? '#a78bfa'
            : pkt
              ? 'var(--success)'
              : baseStroke;
      return {
        id: edge.id,
        source: edge.source,
        sourceHandle: edge.sourcePort,
        target: edge.target,
        targetHandle: edge.targetPort,
        label: pkt?.pinned ? 'PINNED' : edge.maxLoops ? `max ${edge.maxLoops}x` : undefined,
        labelStyle: {
          fill: '#eef5ff',
          fontSize: 10,
          fontFamily: 'var(--font-mono), monospace',
          fontWeight: 500,
        },
        labelBgStyle: {
          fill: '#101829',
          fillOpacity: 0.94,
        },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 6,
        animated: isRunning || Boolean(pkt),
        style: { stroke, strokeWidth: selectedEdgeId === edge.id ? 2.6 : 1.75 },
      };
    });
  }, [graph, isRunning, wirePackets, selectedEdgeId]);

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
      className="relative flex-1 min-h-0 flex flex-col bg-transparent overflow-hidden"
      onClick={() => setContextMenu(null)}
    >
      <div className="h-10 px-2.5 bg-white/[0.02] shadow-[0_3px_10px_-6px_rgba(0,2,12,0.42)] flex items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto whitespace-nowrap hairline-scroll py-1.5">
          <div className="p-0.5 rounded-lg glass-well flex items-center gap-0.5 shrink-0 mr-1">
            <button
              type="button"
              onClick={() => setCanvasSubView('graph')}
              className={`h-6 px-2 rounded-md text-[11px] flex items-center gap-1 transition-all ${
                canvasSubView === 'graph'
                  ? 'glass-pill text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Network size={11} />
              <span>Graph</span>
            </button>
            <button
              type="button"
              onClick={() => setCanvasSubView('team')}
              className={`h-6 px-2 rounded-md text-[11px] flex items-center gap-1 transition-all ${
                canvasSubView === 'team'
                  ? 'glass-pill text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Users size={11} />
              <span>Team</span>
            </button>
          </div>
          {canvasSubView === 'graph' && workflows.map((wf) => {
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
                className={`group/wftab h-7 pl-2.5 pr-1.5 rounded-lg text-[11px] flex items-center gap-1.5 cursor-pointer transition-all shrink-0 max-w-[180px] ${
                  active
                    ? 'tab-pill-active'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.05]'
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
                    className="w-28 h-5 px-1.5 rounded-md glass-well text-[11px] text-[var(--foreground)] focus:outline-none"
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
          {canvasSubView === 'graph' && (
            <button
              type="button"
              title="New Workflow Canvas"
              onClick={() => createWorkflow()}
              className="h-6 px-2 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] inline-flex items-center gap-1 transition-colors shrink-0"
            >
              <Plus size={11} strokeWidth={2} />
              <span>Flow</span>
            </button>
          )}
        </div>

        {canvasSubView === 'graph' && (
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
            onClick={async () => {
              if (!graph) return;
              try {
                const laid = await tauriApi.tidyFlowGraph(graph);
                updateGraph(() => laid, true);
              } catch {
                tidyGraph();
              }
            }}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors disabled:opacity-30"
          >
            <LayoutTemplate size={13} strokeWidth={1.75} />
          </button>
          <button
            ref={toolsBtnRef}
            type="button"
            title="Canvas Tools"
            onClick={() => setToolsOpen((o) => !o)}
            className={`h-6 px-2 rounded-lg text-xs flex items-center gap-1 transition-all ${
              toolsOpen || heatmapEnabled
                ? 'glass-neu-tile-active text-[var(--accent)] font-medium'
                : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            <Wrench size={11} strokeWidth={1.75} />
            <span className="hidden lg:inline">Tools</span>
          </button>
          <button
            type="button"
            title="Check architecture import boundaries against Canvas wires"
            disabled={isEmpty}
            onClick={async () => {
              const v = await checkArchitectureBoundaries();
              if (v.length > 0) setArchDrawerOpen(true);
            }}
            className={`h-6 px-2 rounded-lg text-xs flex items-center gap-1 transition-all disabled:opacity-35 ${
              architectureViolations.length > 0
                ? 'bg-error/20 text-[var(--error)] font-medium'
                : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            <ShieldAlert size={11} strokeWidth={1.75} />
            <span className="hidden xl:inline">
              {architectureViolations.length > 0
                ? `${architectureViolations.length} Rules`
                : 'Rules'}
            </span>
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
            className={`h-6 px-2.5 rounded-lg text-xs flex items-center gap-1 transition-all ${
              canvasDrawerTab === 'inspector'
                ? 'glass-neu-tile-active font-medium'
                : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            <SlidersHorizontal size={11} strokeWidth={1.75} />
            <span className="hidden xl:inline">Inspect</span>
          </button>

          <button
            type="button"
            title="Toggle Compiled Spec Drawer"
            onClick={() => setCanvasDrawerTab(canvasDrawerTab === 'spec' ? null : 'spec')}
            className={`h-6 px-2.5 rounded-lg text-xs flex items-center gap-1 transition-all ${
              canvasDrawerTab === 'spec'
                ? 'glass-neu-tile-active font-medium'
                : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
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
            className="h-6 px-2.5 rounded-lg text-xs text-[var(--foreground)] glass-pill flex items-center gap-1 disabled:opacity-35"
          >
            <Compass size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
            <span>Plan</span>
          </button>

          <button
            ref={verifyBtnRef}
            type="button"
            title="Configure Bounded Verify-Until-Pass Loop"
            onClick={() => setVerifyOpen((o) => !o)}
            className={`h-6 px-2.5 rounded-lg text-xs flex items-center gap-1.5 transition-all ${
              verifyLoopEnabled
                ? 'glass-pill text-[var(--success)] shadow-[0_0_16px_-6px_var(--success)]'
                : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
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
            <>
              <button
                type="button"
                title={flowDebugState.paused ? 'Continue execution' : 'Pause at next stage'}
                onClick={() => void controlFlowDebug(flowDebugState.paused ? 'continue' : 'pause')}
                className="h-6 px-2 rounded-lg text-xs glass-pill text-[var(--foreground)] flex items-center gap-1"
              >
                {flowDebugState.paused ? <Play size={10} /> : <Pause size={10} />}
                <span>{flowDebugState.paused ? 'Continue' : 'Pause'}</span>
              </button>
              <button
                type="button"
                title="Step one node"
                onClick={() => void controlFlowDebug('step')}
                className="h-6 px-2 rounded-lg text-xs glass-pill text-[var(--accent)] flex items-center gap-1"
              >
                <SkipForward size={11} />
                <span>Step</span>
              </button>
              <button
                type="button"
                title="Stop Active Run"
                onClick={() => void stopRun()}
                className="h-6 px-2.5 rounded-lg text-xs font-medium bg-error/20 shadow-[0_0_16px_-4px_var(--error)] text-[var(--error)] hover:bg-error/30 flex items-center gap-1 transition-colors"
              >
                <Square size={10} strokeWidth={2} />
                <span>Stop</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={isEmpty}
                title="Run only changed stages (reuse verified cache)"
                onClick={() => void runFlow(false, null, false, true)}
                className="h-6 px-2.5 rounded-lg text-xs glass-pill text-[var(--foreground)] flex items-center gap-1 disabled:opacity-35"
              >
                <SkipForward size={11} strokeWidth={1.85} />
                <span className="hidden xl:inline">Changed</span>
              </button>
              <button
                type="button"
                disabled={isEmpty}
                title="Run all stages"
                onClick={() => void runFlow(false, null, false, false)}
                className="h-6 px-3 rounded-lg text-xs font-medium glass-gem flex items-center gap-1 disabled:opacity-35"
              >
                <Play size={11} strokeWidth={2} />
                <span>Run</span>
              </button>
            </>
          )}
        </div>
        )}
      </div>

      {canvasSubView === 'team' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <SwarmPanel />
        </div>
      ) : (
        <>

      {(varsOpen || (graph?.variables?.length ?? 0) > 0) && (
        <div className="px-3 py-1.5 bg-white/[0.02] flex flex-wrap items-center gap-1.5 shrink-0 text-[11px]">
          <span className="font-mono text-[10px] text-[var(--accent)] flex items-center gap-1 mr-1">
            <Variable size={11} /> Vars:
          </span>
          {(graph?.variables ?? []).map((v) => (
            <div key={v.key} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg glass-well">
              <span className="font-mono text-[var(--muted-foreground)]">{`{{${v.key}}}`}=</span>
              <input
                type="text"
                value={v.value}
                onChange={(ev) => upsertWorkflowVariable({ ...v, value: ev.target.value })}
                placeholder={v.defaultValue || 'value'}
                className="w-24 bg-transparent font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => deleteWorkflowVariable(v.key)}
                className="text-[var(--muted-foreground)] hover:text-[var(--error)]"
              >
                <X size={10} />
              </button>
            </div>
          ))}
          <input
            type="text"
            value={newVarKey}
            onChange={(ev) => setNewVarKey(ev.target.value)}
            placeholder="key"
            className="w-20 h-6 px-2 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
          />
          <input
            type="text"
            value={newVarVal}
            onChange={(ev) => setNewVarVal(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' && newVarKey.trim()) {
                upsertWorkflowVariable({
                  key: newVarKey.trim(),
                  description: newVarKey.trim(),
                  defaultValue: newVarVal.trim(),
                  value: newVarVal.trim(),
                });
                setNewVarKey('');
                setNewVarVal('');
              }
            }}
            placeholder="value"
            className="w-24 h-6 px-2 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              if (!newVarKey.trim()) return;
              upsertWorkflowVariable({
                key: newVarKey.trim(),
                description: newVarKey.trim(),
                defaultValue: newVarVal.trim(),
                value: newVarVal.trim(),
              });
              setNewVarKey('');
              setNewVarVal('');
            }}
            className="h-6 px-2 rounded-lg glass-pill text-[11px]"
          >
            + Var
          </button>
        </div>
      )}

      {(framesOpen || (graph?.frames?.length ?? 0) > 0) && (
        <div className="px-3 py-1.5 bg-white/[0.015] flex flex-wrap items-center gap-1.5 shrink-0 text-[11px]">
          <span className="font-mono text-[10px] text-[var(--accent)] flex items-center gap-1 mr-1">
            <Layers size={11} /> Context Frames:
          </span>
          {(graph?.frames ?? []).map((f) => (
            <div key={f.id} className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg glass-well">
              <input
                type="text"
                value={f.title}
                onChange={(ev) => updateFlowFrame(f.id, { title: ev.target.value })}
                className="w-28 bg-transparent text-[11px] font-medium text-[var(--foreground)] focus:outline-none"
              />
              <label className="flex items-center gap-1 text-[10px] text-[var(--muted-foreground)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(f.localOnly)}
                  onChange={(ev) => updateFlowFrame(f.id, { localOnly: ev.target.checked })}
                />
                Local-Only
              </label>
              <button
                type="button"
                onClick={() => deleteFlowFrame(f.id)}
                className="text-[var(--muted-foreground)] hover:text-[var(--error)]"
              >
                <X size={10} />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => addFlowFrame(`Zone ${(graph?.frames?.length ?? 0) + 1}`)}
            className="h-6 px-2 rounded-lg glass-pill text-[11px]"
          >
            + Frame
          </button>
        </div>
      )}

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
          ? 'bg-warning/12'
          : isPowerLoss
            ? 'bg-accent/12'
            : isCanceled
              ? 'bg-white/[0.04]'
              : 'bg-error/12';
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
          elevateEdgesOnSelect={false}
          elevateNodesOnSelect
          onNodesChange={handleNodesChange}
          onConnect={handleConnect}
          onEdgeClick={(ev, edge) => {
            ev.stopPropagation();
            setSelectedEdgeId((prev) => (prev === edge.id ? null : edge.id));
          }}
          onPaneClick={() => setSelectedEdgeId(null)}
          onMoveEnd={() => {
            const z = getZoom();
            setZoomPct(Math.round(z * 100));
            setCanvasZoom(z);
          }}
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
            <div className="pointer-events-auto max-w-sm rounded-2xl glass-panel p-5 text-center space-y-3">
              <div className="text-xs font-medium text-[var(--foreground)]">Clean Canvas</div>
              <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                Click Add Node, double-click anywhere, or right-click to create a customizable node
                with any number of input and output plugs.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openCreateDialog({ x: 120, y: 144 })}
                  className="h-7 px-3.5 rounded-xl glass-gem text-xs font-medium flex items-center gap-1"
                >
                  <Plus size={12} strokeWidth={2} />
                  <span>Add Node</span>
                </button>
                <button
                  type="button"
                  onClick={loadStarterFlow}
                  className="h-7 px-3.5 rounded-xl glass-pill text-xs text-[var(--foreground)]"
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

        {selectedEdge && (
          <div
            onClick={(ev) => ev.stopPropagation()}
            className="absolute top-3 right-3 z-30 w-[330px] rounded-2xl glass-popover p-3.5 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-[var(--foreground)] flex items-center gap-1.5">
                <Pin size={12} className={packetPinnedDraft ? 'text-violet-400' : 'text-[var(--accent)]'} />
                <span>Wire Packet Inspector</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEdgeId(null)}
                className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <X size={12} />
              </button>
            </div>
            <div className="font-mono text-[10.5px] text-[var(--muted-foreground)] flex items-center justify-between gap-2">
              <span className="truncate">
                {graph?.nodes.find((n) => n.id === selectedEdge.source)?.title ?? selectedEdge.source} ({selectedEdge.sourcePort})
              </span>
              <span className="text-[var(--accent)]">to</span>
              <span className="truncate">
                {graph?.nodes.find((n) => n.id === selectedEdge.target)?.title ?? selectedEdge.target} ({selectedEdge.targetPort})
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[var(--muted-foreground)]">Max loop retries</label>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() =>
                      updateGraph((prev) => ({
                        ...prev,
                        edges: prev.edges.map((e) =>
                          e.id === selectedEdge.id ? { ...e, maxLoops: n } : e
                        ),
                      }))
                    }
                    className={`h-6 px-2 rounded-md font-mono text-[10.5px] ${
                      (selectedEdge.maxLoops ?? 3) === n
                        ? 'glass-gem font-medium'
                        : 'glass-well text-[var(--muted-foreground)]'
                    }`}
                  >
                    {n}x
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
                <span>Payload (JSON / Diff / Trace)</span>
                <label className="inline-flex items-center gap-1 cursor-pointer text-[var(--foreground)]">
                  <input
                    type="checkbox"
                    checked={packetPinnedDraft}
                    onChange={(ev) => setPacketPinnedDraft(ev.target.checked)}
                  />
                  <span>Pin</span>
                </label>
              </div>
              <textarea
                rows={5}
                value={packetDraft}
                onChange={(ev) => setPacketDraft(ev.target.value)}
                className="w-full p-2 rounded-xl glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none resize-y"
              />
            </div>
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => {
                  updateGraph((prev) => ({
                    ...prev,
                    edges: prev.edges.filter((e) => e.id !== selectedEdge.id),
                  }));
                  setSelectedEdgeId(null);
                }}
                className="h-7 px-2.5 rounded-lg bg-error/15 text-[var(--error)] hover:bg-error/25 text-[11px] flex items-center gap-1"
              >
                <Trash2 size={11} />
                <span>Disconnect</span>
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    void saveWirePacketOverride(selectedEdge.id, packetDraft, packetPinnedDraft)
                  }
                  className="h-7 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--foreground)]"
                >
                  Save Packet
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await saveWirePacketOverride(selectedEdge.id, packetDraft, true);
                    setSelectedEdgeId(null);
                    await runFlow(false, selectedEdge.target, false, false);
                  }}
                  className="h-7 px-2.5 rounded-lg glass-gem text-[11px] font-medium flex items-center gap-1"
                >
                  <Play size={10} />
                  <span>Run Target</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {archDrawerOpen && architectureViolations.length > 0 && (
          <div
            onClick={(ev) => ev.stopPropagation()}
            className="absolute top-3 left-3 z-30 w-[340px] max-h-[60%] rounded-2xl glass-popover p-3.5 flex flex-col gap-2 text-xs overflow-hidden"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--error)] flex items-center gap-1.5">
                <ShieldAlert size={13} />
                <span>Architecture Violations ({architectureViolations.length})</span>
              </span>
              <button type="button" onClick={() => setArchDrawerOpen(false)}>
                <X size={12} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto hairline-scroll space-y-1.5">
              {architectureViolations.map((v, i) => (
                <div key={`${v.offendingFile}-${v.line}-${i}`} className="rounded-xl glass-well p-2 space-y-0.5">
                  <div className="font-medium text-[var(--foreground)]">{v.edgeHint}</div>
                  <div className="font-mono text-[10.5px] text-[var(--warning)]">
                    {v.offendingFile}:{v.line}
                  </div>
                  <div className="font-mono text-[10px] text-[var(--muted-foreground)] truncate">
                    {v.importStmt}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="pointer-events-none absolute bottom-3.5 inset-x-0 flex justify-center z-20 px-3">
          <div className="pointer-events-auto inline-flex items-center gap-1 p-1.5 rounded-2xl glass-popover">
            <button
              type="button"
              onClick={() => openCreateDialog()}
              className="h-7 px-3 rounded-xl glass-pill text-xs font-medium text-[var(--foreground)] flex items-center gap-1.5"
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
          <aside className="w-[320px] max-w-[44%] shrink-0 glass-dock-pane shadow-[-5px_0_14px_-6px_rgba(0,1,10,0.44)] flex flex-col overflow-hidden">
            <div className="h-9 px-2.5 bg-white/[0.02] flex items-center justify-between gap-1 shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCanvasDrawerTab('inspector')}
                  className={`h-6 px-2.5 rounded-lg text-xs flex items-center gap-1 transition-all ${
                    canvasDrawerTab === 'inspector'
                      ? 'glass-neu-tile-active font-medium'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06]'
                  }`}
                >
                  <SlidersHorizontal size={11} strokeWidth={1.75} />
                  <span>Inspector</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCanvasDrawerTab('spec')}
                  className={`h-6 px-2.5 rounded-lg text-xs flex items-center gap-1 transition-all ${
                    canvasDrawerTab === 'spec'
                      ? 'glass-neu-tile-active font-medium'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06]'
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
                className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]"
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
        </>
      )}

      <PopoverMenu
        open={toolsOpen}
        anchorRef={toolsBtnRef}
        onClose={() => setToolsOpen(false)}
        minWidth={256}
        sections={[
          {
            title: 'AI & Codebase Architecture',
            items: [
              {
                id: 'prompt-to-flow',
                label: 'Generate Flow from Prompt...',
                icon: <Cpu size={12} />,
                onSelect: () => setPromptGenOpen(true),
              },
              {
                id: 'reverse-map',
                label: 'Map Codebase to Canvas',
                icon: <Layers size={12} />,
                onSelect: () => void reverseMapRepoToCanvas(),
              },
              {
                id: 'check-drift',
                label: 'Detect Spec-vs-Code Drift',
                icon: <AlertTriangle size={12} />,
                onSelect: () => void refreshNodeDrift().then(() => showToast('Checked attached files for drift')),
              },
            ],
          },
          {
            title: 'Parameterized Flows & Zones',
            items: [
              {
                id: 'toggle-vars',
                label: varsOpen ? 'Hide Workflow Variables' : 'Workflow Variables ({{var}})',
                icon: <Variable size={12} />,
                onSelect: () => setVarsOpen((v) => !v),
              },
              {
                id: 'add-frame',
                label: 'Add Context Frame Zone',
                icon: <Layers size={12} />,
                onSelect: () => {
                  setFramesOpen(true);
                  addFlowFrame(`Zone ${(graph?.frames?.length ?? 0) + 1}`);
                },
              },
            ],
          },
          {
            title: 'Inspection & Sharing',
            items: [
              {
                id: 'toggle-heatmap',
                label: heatmapEnabled ? 'Hide Cost/Speed Heatmap' : 'Show Cost/Speed Heatmap',
                icon: <Flame size={12} />,
                active: heatmapEnabled,
                onSelect: toggleHeatmap,
              },
              {
                id: 'graph-diff',
                label: 'Visual Graph Diff vs Git HEAD',
                icon: <GitCompare size={12} />,
                onSelect: async () => {
                  if (!rootPath || !graph) return;
                  try {
                    const diff = await tauriApi.diffGraphAgainstHead(rootPath, graph, activeWorkflowId);
                    setGraphDiff(diff);
                  } catch (err) {
                    showToast(formatIpcError(err), 'error');
                  }
                },
              },
              {
                id: 'export-flow',
                label: 'Export Portable Flow (.json)',
                onSelect: () => void exportFlowJson(),
              },
              {
                id: 'import-flow',
                label: 'Import Portable Flow (.json)',
                onSelect: () => void importFlowJson(),
              },
            ],
          },
        ]}
      />

      {promptGenOpen &&
        createPortal(
          <div
            onClick={(ev) => {
              if (ev.target === ev.currentTarget) setPromptGenOpen(false);
            }}
            className="fixed inset-0 z-[90] bg-[var(--backdrop)] backdrop-blur-md flex items-center justify-center p-4"
          >
            <form
              onSubmit={async (ev) => {
                ev.preventDefault();
                if (!promptGoalDraft.trim()) return;
                await generateFlowFromPrompt(promptGoalDraft, promptVerifyDraft || undefined);
                setPromptGoalDraft('');
                setPromptGenOpen(false);
              }}
              className="w-full max-w-md rounded-2xl glass-modal p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold flex items-center gap-1.5">
                  <Cpu size={13} className="text-[var(--accent)]" />
                  <span>Generate Workflow from Goal</span>
                </div>
                <button type="button" onClick={() => setPromptGenOpen(false)}>
                  <X size={14} />
                </button>
              </div>
              <textarea
                rows={3}
                autoFocus
                value={promptGoalDraft}
                onChange={(ev) => setPromptGoalDraft(ev.target.value)}
                placeholder="e.g. Build JWT authentication middleware with refresh tokens, rate limiting, and unit tests..."
                className="w-full p-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
              />
              <input
                type="text"
                value={promptVerifyDraft}
                onChange={(ev) => setPromptVerifyDraft(ev.target.value)}
                placeholder="Optional verify gate command (e.g. npm test)"
                className="w-full h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPromptGenOpen(false)}
                  className="h-8 px-3 rounded-xl glass-pill text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!promptGoalDraft.trim()}
                  className="h-8 px-4 rounded-xl glass-gem text-xs font-medium disabled:opacity-40"
                >
                  Generate Flow
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {graphDiff &&
        createPortal(
          <div
            onClick={(ev) => {
              if (ev.target === ev.currentTarget) setGraphDiff(null);
            }}
            className="fixed inset-0 z-[90] bg-[var(--backdrop)] backdrop-blur-md flex items-center justify-center p-4"
          >
            <div className="w-full max-w-lg max-h-[75vh] rounded-2xl glass-modal p-5 flex flex-col gap-3 overflow-hidden">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold flex items-center gap-1.5">
                  <GitCompare size={13} className="text-[var(--accent)]" />
                  <span>Visual Graph Diff vs Git HEAD</span>
                </div>
                <button type="button" onClick={() => setGraphDiff(null)}>
                  <X size={14} />
                </button>
              </div>
              <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                <span className="px-2 py-0.5 rounded-md bg-success/15 text-[var(--success)]">
                  +{graphDiff.addedNodes} nodes
                </span>
                <span className="px-2 py-0.5 rounded-md bg-error/15 text-[var(--error)]">
                  -{graphDiff.removedNodes} nodes
                </span>
                <span className="px-2 py-0.5 rounded-md bg-warning/15 text-[var(--warning)]">
                  ~{graphDiff.modifiedNodes} modified
                </span>
                <span className="px-2 py-0.5 rounded-md glass-well text-[var(--muted-foreground)]">
                  +{graphDiff.addedEdges}/-{graphDiff.removedEdges} edges
                </span>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll space-y-1.5">
                {graphDiff.changes.length === 0 ? (
                  <div className="text-xs text-[var(--muted-foreground)]">
                    No structural node changes compared to Git HEAD.
                  </div>
                ) : (
                  graphDiff.changes.map((c) => (
                    <div key={c.nodeId} className="rounded-xl glass-card p-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[var(--foreground)]">{c.title}</span>
                        <span className="font-mono text-[10px] uppercase text-[var(--accent)]">
                          {c.change}
                        </span>
                      </div>
                      {c.details.length > 0 && (
                        <div className="text-[11px] text-[var(--muted-foreground)]">
                          {c.details.join(' | ')}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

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
                      updateGraph((prev) => ({
                        ...prev,
                        nodes: prev.nodes.map((n) =>
                          n.id === contextMenu.nodeId ? { ...n, breakpoint: !n.breakpoint } : n
                        ),
                      }));
                      setContextMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--sidebar)] text-[var(--foreground)] flex items-center gap-1.5"
                  >
                    <Bug size={11} className="text-[var(--error)]" />
                    <span>Toggle Breakpoint</span>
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
            className="fixed inset-0 z-[90] bg-[var(--backdrop)] backdrop-blur-md flex items-center justify-center p-4"
          >
            <form
              onSubmit={(ev) => {
                ev.preventDefault();
                submitCreateDialog();
              }}
              className="w-full max-w-lg rounded-2xl glass-modal overflow-hidden flex flex-col"
            >
              <div className="h-12 px-5 bg-white/[0.025] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
                  <Box size={14} strokeWidth={1.75} className="text-[var(--accent)]" />
                  <span>Create Node</span>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateDialog(null)}
                  className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors"
                >
                  <X size={14} strokeWidth={1.75} />
                </button>
              </div>

              <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto hairline-scroll">
                <div className="grid grid-cols-[1fr_96px] gap-2.5">
                  <div className="space-y-1">
                    <label className="text-xs text-[var(--muted-foreground)]">Node Name</label>
                    <input
                      ref={createTitleRef}
                      type="text"
                      value={draftTitle}
                      onChange={(ev) => setDraftTitle(ev.target.value)}
                      placeholder="e.g. Validate Auth, Fetch User, Run Tests"
                      className="w-full h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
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
                      className="w-full h-8 px-2.5 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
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
                    className="w-full p-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] leading-relaxed focus:outline-none resize-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl glass-card p-3 space-y-2">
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
                          className="h-6 w-6 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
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
                          className="h-6 w-6 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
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
                              className="flex-1 min-w-0 h-7 px-2.5 rounded-lg glass-well text-xs text-[var(--foreground)] focus:outline-none"
                            />
                            <button
                              type="button"
                              title="Remove input plug"
                              onClick={() =>
                                setDraftInputs((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-white/[0.08] shrink-0"
                            >
                              <X size={11} strokeWidth={1.75} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl glass-card p-3 space-y-2">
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
                          className="h-6 w-6 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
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
                          className="h-6 w-6 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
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
                              className="flex-1 min-w-0 h-7 px-2.5 rounded-lg glass-well text-xs text-[var(--foreground)] focus:outline-none"
                            />
                            <button
                              type="button"
                              title="Remove output plug"
                              onClick={() =>
                                setDraftOutputs((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-white/[0.08] shrink-0"
                            >
                              <X size={11} strokeWidth={1.75} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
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
                          className={`h-6 px-2.5 rounded-lg text-xs flex items-center gap-1.5 transition-all ${
                            active
                              ? 'glass-neu-tile-active text-[var(--foreground)]'
                              : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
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
                    className="w-full h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="px-5 py-3 bg-white/[0.02] flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  Plugs can also be edited directly on the node or in Inspector.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCreateDialog(null)}
                    className="h-8 px-3.5 rounded-xl glass-pill text-xs text-[var(--foreground)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="h-8 px-4 rounded-xl glass-gem text-xs font-medium flex items-center gap-1"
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
            style={{ top: verifyPos.top, left: verifyPos.left, width: 304 }}
            className="fixed z-[80] rounded-2xl glass-popover p-3.5 space-y-3"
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
                className={`h-6 px-2.5 rounded-lg text-xs font-medium transition-all ${
                  verifyLoopEnabled
                    ? 'bg-success/20 shadow-[0_0_14px_-4px_var(--success)] text-[var(--success)]'
                    : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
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
                className="w-full h-7 px-2.5 rounded-lg glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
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
                    className={`h-7 rounded-lg text-xs font-mono transition-all ${
                      verifyMaxIterations === count
                        ? 'glass-gem font-medium'
                        : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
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
