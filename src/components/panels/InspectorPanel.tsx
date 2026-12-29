import { useRef, useState } from 'react';
import {
  ChevronDown,
  Eye,
  FileCode2,
  FileText,
  Film,
  FolderPlus,
  Image as ImageIcon,
  Minus,
  Music,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { classifyFileKind, fileBasename, mediaKindBadge } from '../../lib/mediaFiles';
import {
  appendPort,
  buildPortList,
  getNodeInputs,
  getNodeOutputs,
  MAX_NODE_PORTS,
  portSemanticColor,
} from '../../lib/nodePorts';
import {
  getConnectedProviders,
  resolveActiveModelSelection,
} from '../../lib/providers';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { PopoverMenu, type PopoverSection } from '../ui/PopoverMenu';
import { ProviderIcon } from '../ui/ProviderIcon';

const ACCENT_SWATCHES: { label: string; value: string | null }[] = [
  { label: 'Auto', value: null },
  { label: 'Slate', value: '#8c919e' },
  { label: 'Emerald', value: '#3fb97c' },
  { label: 'Amber', value: '#d99b38' },
  { label: 'Coral', value: '#dc5b5b' },
  { label: 'Sky', value: '#5aa7e8' },
  { label: 'Violet', value: '#a78bfa' },
];

export function InspectorPanel() {
  const graph = useWorkspaceStore((s) => s.graph);
  const workflows = useWorkspaceStore((s) => s.workflows);
  const selectedNodeId = useWorkspaceStore((s) => s.selectedNodeId);
  const selectedNodeIds = useWorkspaceStore((s) => s.selectedNodeIds);
  const providers = useWorkspaceStore((s) => s.providers);
  const agentPersonas = useWorkspaceStore((s) => s.agentPersonas);
  const customTeams = useWorkspaceStore((s) => s.customTeams);
  const config = useWorkspaceStore((s) => s.config);
  const updateGraph = useWorkspaceStore((s) => s.updateGraph);
  const setNodePorts = useWorkspaceStore((s) => s.setNodePorts);
  const deleteNode = useWorkspaceStore((s) => s.deleteNode);
  const deleteSelectedNodes = useWorkspaceStore((s) => s.deleteSelectedNodes);
  const attachExternalFilesToNode = useWorkspaceStore((s) => s.attachExternalFilesToNode);
  const removeFileFromNode = useWorkspaceStore((s) => s.removeFileFromNode);
  const openMediaOrFile = useWorkspaceStore((s) => s.openMediaOrFile);

  const [modelOpen, setModelOpen] = useState(false);
  const [manualFileDraft, setManualFileDraft] = useState('');
  const modelRef = useRef<HTMLButtonElement>(null);

  if (selectedNodeIds.length > 1) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-4 space-y-3 bg-transparent">
        <div className="text-xs font-medium text-[var(--foreground)]">
          {selectedNodeIds.length} Nodes Selected
        </div>
        <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
          Use the Files panel to attach a file to all selected nodes, or delete them together.
        </p>
        <button
          type="button"
          onClick={deleteSelectedNodes}
          className="w-full h-8 rounded-xl bg-error/15 hover:bg-error/25 shadow-[0_6px_16px_-6px_rgba(0,1,10,0.65)] text-xs text-[var(--error)] font-medium flex items-center justify-center gap-1.5 transition-colors"
        >
          <Trash2 size={13} strokeWidth={1.75} />
          <span>Delete {selectedNodeIds.length} Nodes</span>
        </button>
      </div>
    );
  }

  const node = graph?.nodes.find((n) => n.id === selectedNodeId) ?? null;

  if (!node) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 text-xs text-[var(--muted-foreground)] bg-transparent text-center">
        Select a node on the Canvas to customize its plugs, behavior, files, notes, and routing.
      </div>
    );
  }

  const updateField = (patch: Partial<typeof node>) => {
    updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === node.id ? { ...n, ...patch } : n)),
    }));
  };

  const inputs = getNodeInputs(node);
  const outputs = getNodeOutputs(node);

  const attachedFiles =
    node.files && node.files.length > 0 ? node.files : node.file ? [node.file] : [];

  const addManualFile = () => {
    const trimmed = manualFileDraft.trim();
    if (!trimmed) return;
    const next = attachedFiles.includes(trimmed) ? attachedFiles : [...attachedFiles, trimmed];
    updateField({ files: next, file: next[0] ?? null });
    setManualFileDraft('');
  };

  const connectedProviders = getConnectedProviders(providers);
  const resolvedDefault = resolveActiveModelSelection(providers, config);
  const activeProviderId = node.provider ?? resolvedDefault.providerId;

  const modelSections: PopoverSection[] = [
    {
      items: [
        {
          id: 'inherit',
          label: `Inherit Default (${resolvedDefault.model || 'Connect CLI'})`,
          active: !node.provider && !node.model,
          onSelect: () => updateField({ provider: null, model: null }),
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
        onSelect: () => updateField({ provider: p.id, model: m }),
      })),
    })),
  ];

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden hairline-scroll p-3.5 space-y-4 bg-transparent">
      <div className="grid grid-cols-[minmax(0,1fr)_72px] gap-2">
        <div className="space-y-1 min-w-0">
          <label className="text-xs text-[var(--muted-foreground)]">Title</label>
          <input
            type="text"
            value={node.title}
            onChange={(ev) => updateField({ title: ev.target.value })}
            className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
          />
        </div>
        <div className="space-y-1 min-w-0">
          <label className="text-xs text-[var(--muted-foreground)]">Tag</label>
          <input
            type="text"
            value={node.tag}
            onChange={(ev) => updateField({ tag: ev.target.value.toUpperCase().slice(0, 12) })}
            placeholder="NODE"
            className="w-full h-8 px-2 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
          />
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="rounded-xl glass-card p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--foreground)]">Input Plugs</span>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                title="Remove last input plug"
                disabled={inputs.length <= 0}
                onClick={() =>
                  setNodePorts(node.id, 'inputs', buildPortList('in', inputs.length - 1, inputs))
                }
                className="h-6 w-6 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
              >
                <Minus size={11} strokeWidth={2} />
              </button>
              <span className="w-6 text-center font-mono text-xs tabular-nums text-[var(--foreground)]">
                {inputs.length}
              </span>
              <button
                type="button"
                title="Add input plug"
                disabled={inputs.length >= MAX_NODE_PORTS}
                onClick={() => setNodePorts(node.id, 'inputs', appendPort('in', inputs))}
                className="h-6 w-6 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
              >
                <Plus size={11} strokeWidth={2} />
              </button>
            </div>
          </div>

          {inputs.length === 0 ? (
            <div className="text-[11px] text-[var(--muted-foreground)]">
              No inputs (entry / trigger node)
            </div>
          ) : (
            <div className="space-y-1.5">
              {inputs.map((port, idx) => {
                const dotColor = portSemanticColor(port.label, node.accentColor);
                return (
                  <div key={port.id} className="flex items-center gap-1.5">
                    <span
                      style={{ backgroundColor: dotColor }}
                      className="w-2 h-2 rounded-full shrink-0"
                    />
                    <input
                      type="text"
                      value={port.label}
                      onChange={(ev) => {
                        const val = ev.target.value.slice(0, 24);
                        setNodePorts(
                          node.id,
                          'inputs',
                          inputs.map((p) => (p.id === port.id ? { ...p, label: val } : p))
                        );
                      }}
                      placeholder={`In ${idx + 1}`}
                      className="flex-1 min-w-0 h-7 px-2.5 rounded-lg glass-well text-xs text-[var(--foreground)] focus:outline-none"
                    />
                    <button
                      type="button"
                      title={`Remove input "${port.label}"`}
                      onClick={() =>
                        setNodePorts(
                          node.id,
                          'inputs',
                          inputs.filter((p) => p.id !== port.id)
                        )
                      }
                      className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-white/[0.08] shrink-0 transition-colors"
                    >
                      <X size={11} strokeWidth={1.75} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl glass-card p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--foreground)]">Output Plugs</span>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                title="Remove last output plug"
                disabled={outputs.length <= 0}
                onClick={() =>
                  setNodePorts(
                    node.id,
                    'outputs',
                    buildPortList('out', outputs.length - 1, outputs)
                  )
                }
                className="h-6 w-6 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
              >
                <Minus size={11} strokeWidth={2} />
              </button>
              <span className="w-6 text-center font-mono text-xs tabular-nums text-[var(--foreground)]">
                {outputs.length}
              </span>
              <button
                type="button"
                title="Add output plug"
                disabled={outputs.length >= MAX_NODE_PORTS}
                onClick={() => setNodePorts(node.id, 'outputs', appendPort('out', outputs))}
                className="h-6 w-6 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)] disabled:opacity-35"
              >
                <Plus size={11} strokeWidth={2} />
              </button>
            </div>
          </div>

          {outputs.length === 0 ? (
            <div className="text-[11px] text-[var(--muted-foreground)]">
              No outputs (terminal / sink node)
            </div>
          ) : (
            <div className="space-y-1.5">
              {outputs.map((port, idx) => {
                const dotColor = portSemanticColor(port.label, node.accentColor);
                return (
                  <div key={port.id} className="flex items-center gap-1.5">
                    <span
                      style={{ backgroundColor: dotColor }}
                      className="w-2 h-2 rounded-full shrink-0"
                    />
                    <input
                      type="text"
                      value={port.label}
                      onChange={(ev) => {
                        const val = ev.target.value.slice(0, 24);
                        setNodePorts(
                          node.id,
                          'outputs',
                          outputs.map((p) => (p.id === port.id ? { ...p, label: val } : p))
                        );
                      }}
                      placeholder={`Out ${idx + 1}`}
                      className="flex-1 min-w-0 h-7 px-2.5 rounded-lg glass-well text-xs text-[var(--foreground)] focus:outline-none"
                    />
                    <button
                      type="button"
                      title={`Remove output "${port.label}"`}
                      onClick={() =>
                        setNodePorts(
                          node.id,
                          'outputs',
                          outputs.filter((p) => p.id !== port.id)
                        )
                      }
                      className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-white/[0.08] shrink-0 transition-colors"
                    >
                      <X size={11} strokeWidth={1.75} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs text-[var(--muted-foreground)]">Title Background</label>
        <div className="flex flex-wrap items-center gap-1.5">
          {ACCENT_SWATCHES.map((swatch) => {
            const active = (node.accentColor ?? null) === swatch.value;
            return (
              <button
                key={swatch.label}
                type="button"
                title={swatch.label}
                onClick={() => updateField({ accentColor: swatch.value })}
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
        <label className="text-xs text-[var(--muted-foreground)]">Execution Mode</label>
        <div className="grid grid-cols-4 gap-1">
          {(
            [
              { id: 'ai', label: 'AI' },
              { id: 'gate', label: 'Gate' },
              { id: 'review', label: 'Review' },
              { id: 'race', label: 'Race' },
              { id: 'critic', label: 'Critic' },
              { id: 'foreach', label: 'Batch' },
              { id: 'subflow', label: 'Sub' },
            ] as const
          ).map((k) => {
            const active = (node.executionKind || 'ai') === k.id;
            return (
              <button
                key={k.id}
                type="button"
                onClick={() => updateField({ executionKind: k.id })}
                className={`h-7 rounded-lg text-[11px] transition-all ${
                  active
                    ? 'glass-gem font-medium'
                    : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {k.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl glass-card p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-[var(--foreground)]">Debugger Breakpoint</span>
          <input
            type="checkbox"
            checked={Boolean(node.breakpoint)}
            onChange={(ev) => updateField({ breakpoint: ev.target.checked })}
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] text-[var(--muted-foreground)]">
            Bound Module Folder (Architecture Rules)
          </label>
          <input
            type="text"
            value={node.boundFolder ?? ''}
            onChange={(ev) => updateField({ boundFolder: ev.target.value || null })}
            placeholder="e.g. src/components or src-tauri/src"
            className="w-full h-7 px-2.5 rounded-lg glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
          />
        </div>
      </div>

      {(node.executionKind || 'ai') === 'race' && (
        <div className="rounded-xl glass-card p-3 space-y-2">
          <div className="text-xs font-medium text-[var(--accent)]">
            Multi-Model Worktree Race
          </div>
          <p className="text-[11px] text-[var(--muted-foreground)]">
            Runs connected models in parallel isolated Git worktrees, runs the verify command as judge, and merges the first passing result.
          </p>
          <input
            type="text"
            value={node.verifyCommand ?? ''}
            onChange={(ev) => updateField({ verifyCommand: ev.target.value || null })}
            placeholder="Judge test command (e.g. npm test)"
            className="w-full h-7 px-2.5 rounded-lg glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
          />
        </div>
      )}

      {(node.executionKind || 'ai') === 'critic' && (
        <div className="rounded-xl glass-card p-3 space-y-2">
          <div className="text-xs font-medium text-[var(--accent)]">
            Cross-Model Builder / Critic Loop
          </div>
          <p className="text-[11px] text-[var(--muted-foreground)]">
            Primary model implements the contract; Critic model audits the diff and routes Approve or Reject.
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              value={node.criticProvider ?? ''}
              onChange={(ev) => updateField({ criticProvider: ev.target.value || null })}
              placeholder="Critic CLI (default reviewer)"
              className="h-7 px-2.5 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
            />
            <input
              type="text"
              value={node.criticModel ?? ''}
              onChange={(ev) => updateField({ criticModel: ev.target.value || null })}
              placeholder="Critic model (optional)"
              className="h-7 px-2.5 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
            />
          </div>
        </div>
      )}

      {(node.executionKind || 'ai') === 'foreach' && (
        <div className="rounded-xl glass-card p-3 space-y-2">
          <div className="text-xs font-medium text-[var(--accent)]">
            Batch For-Each Runner
          </div>
          <input
            type="text"
            value={node.foreachGlob ?? ''}
            onChange={(ev) => updateField({ foreachGlob: ev.target.value || null })}
            placeholder="File glob (e.g. src/**/*.ts)"
            className="w-full h-7 px-2.5 rounded-lg glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)]">
            <span>Files per fresh context batch</span>
            <input
              type="number"
              min={1}
              max={20}
              value={node.batchSize ?? 4}
              onChange={(ev) =>
                updateField({ batchSize: Math.max(1, Math.min(20, Number(ev.target.value) || 4)) })
              }
              className="w-16 h-7 px-2 rounded-lg glass-well font-mono text-xs text-center text-[var(--foreground)] focus:outline-none"
            />
          </div>
        </div>
      )}

      {(node.executionKind || 'ai') === 'gate' && (
        <div className="rounded-xl glass-card p-3 space-y-2">
          <div className="text-xs font-medium text-[var(--accent)]">
            Deterministic Gate (Zero LLM Tokens)
          </div>
          <input
            type="text"
            value={node.gateCommand ?? ''}
            onChange={(ev) => updateField({ gateCommand: ev.target.value || null })}
            placeholder="Shell command (e.g. npm test or cargo check)"
            className="w-full h-7 px-2.5 rounded-lg glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
          />
          <input
            type="text"
            value={node.gateExpectRegex ?? ''}
            onChange={(ev) => updateField({ gateExpectRegex: ev.target.value || null })}
            placeholder="Optional stdout regex (e.g. PASS|0 failed)"
            className="w-full h-7 px-2.5 rounded-lg glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
          />
        </div>
      )}

      {(node.executionKind || 'ai') === 'subflow' && (
        <div className="space-y-1">
          <label className="text-xs text-[var(--muted-foreground)]">Referenced Sub-Flow</label>
          <select
            value={node.subflowId ?? ''}
            onChange={(ev) => updateField({ subflowId: ev.target.value || null })}
            className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
          >
            <option value="">Select workflow canvas...</option>
            {workflows.map((wf) => (
              <option key={wf.id} value={wf.id}>
                {wf.name} ({wf.graph.nodes.length} nodes)
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="space-y-1">
          <label className="text-xs text-[var(--muted-foreground)]">Custom Agent</label>
          <select
            value={node.agentId ?? ''}
            onChange={(ev) => updateField({ agentId: ev.target.value || null })}
            className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
          >
            <option value="">None</option>
            {agentPersonas.map((ap) => (
              <option key={ap.id} value={ap.id}>
                {ap.name} ({ap.role})
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-xs text-[var(--muted-foreground)]">Custom Team</label>
          <select
            value={node.teamId ?? ''}
            onChange={(ev) => updateField({ teamId: ev.target.value || null })}
            className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
          >
            <option value="">None</option>
            {customTeams.map((tm) => (
              <option key={tm.id} value={tm.id}>
                {tm.name} ({tm.agentIds.length})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs text-[var(--muted-foreground)]">Backend &amp; Model</label>
        <button
          ref={modelRef}
          type="button"
          onClick={() => setModelOpen((o) => !o)}
          className="w-full h-8 px-3 rounded-xl glass-pill text-xs text-[var(--foreground)] flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2 min-w-0">
            <ProviderIcon providerId={activeProviderId} size={13} />
            <span className="truncate font-mono">
              {node.model
                ? `${node.provider ?? 'cli'} / ${node.model}`
                : `Inherit (${resolvedDefault.model || 'Connect CLI'})`}
            </span>
          </span>
          <ChevronDown size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
        </button>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs text-[var(--muted-foreground)]">
            Attached Files ({attachedFiles.length})
          </label>
          <button
            type="button"
            onClick={() => void attachExternalFilesToNode(node.id)}
            className="h-6 px-2.5 rounded-lg glass-pill text-xs text-[var(--foreground)] flex items-center gap-1"
          >
            <FolderPlus size={11} strokeWidth={1.75} />
            <span>Browse</span>
          </button>
        </div>

        {attachedFiles.length > 0 && (
          <div className="space-y-1">
            {attachedFiles.map((fp) => {
              const kind = classifyFileKind(fp);
              return (
                <div
                  key={fp}
                  className="px-2.5 py-1.5 rounded-xl glass-neu-slot flex items-center justify-between gap-1.5"
                >
                  <button
                    type="button"
                    title={`Open & preview ${fp}`}
                    onClick={() => void openMediaOrFile(fp, true)}
                    className="flex items-center gap-1.5 min-w-0 flex-1 text-left font-mono text-xs text-foreground/90 hover:text-[var(--foreground)]"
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
                      <FileCode2 size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                    )}
                    <span className="truncate">{fileBasename(fp)}</span>
                    <span className="px-1.5 py-0.2 rounded bg-white/[0.06] text-[9px] text-[var(--muted-foreground)] shrink-0">
                      {mediaKindBadge(kind)}
                    </span>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      title={`Preview ${fileBasename(fp)}`}
                      onClick={() => void openMediaOrFile(fp, true)}
                      className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] shrink-0"
                    >
                      <Eye size={11} strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      title="Remove file"
                      onClick={() => removeFileFromNode(node.id, fp)}
                      className="text-[var(--muted-foreground)] hover:text-[var(--error)] shrink-0"
                    >
                      <X size={11} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={manualFileDraft}
            onChange={(ev) => setManualFileDraft(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter') {
                ev.preventDefault();
                addManualFile();
              }
            }}
            placeholder="Add file path (e.g. src/app.tsx)..."
            className="flex-1 h-7 px-2.5 rounded-lg glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
          <button
            type="button"
            title="Add file path"
            onClick={addManualFile}
            className="h-7 w-7 rounded-lg glass-pill flex items-center justify-center text-[var(--foreground)]"
          >
            <Plus size={12} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs text-[var(--muted-foreground)]">
          What This Node Does (Contract / Logic Spec)
        </label>
        <textarea
          rows={5}
          value={node.contract}
          onChange={(ev) => updateField({ contract: ev.target.value })}
          placeholder="Specify inputs, outputs, invariants, or implementation steps..."
          className="w-full p-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] leading-relaxed focus:outline-none resize-y"
        />
      </div>

      <div className="space-y-1">
        <label className="text-xs text-[var(--muted-foreground)]">Custom Notes / Constraints</label>
        <textarea
          rows={3}
          value={node.notes ?? ''}
          onChange={(ev) => updateField({ notes: ev.target.value })}
          placeholder="Extra context, edge cases, or prompt instructions for this node..."
          className="w-full p-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] leading-relaxed focus:outline-none resize-y"
        />
      </div>

      <div className="space-y-1">
        <label className="text-xs text-[var(--muted-foreground)]">
          Verify Command (Exit 0 Check)
        </label>
        <input
          type="text"
          value={node.verifyCommand ?? ''}
          onChange={(ev) => updateField({ verifyCommand: ev.target.value || null })}
          placeholder="e.g. npm test or cargo test"
          className="w-full h-8 px-2.5 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
        />
        <p className="text-[11px] text-[var(--muted-foreground)] leading-snug">
          Optional check run automatically when Verify-Until-Pass Loop is enabled.
        </p>
      </div>

      <div className="rounded-xl glass-card p-3 space-y-2">
        <div className="text-xs font-medium text-[var(--foreground)]">Enforced Node Guardrails</div>
        <div className="space-y-1">
          <label className="text-[11px] text-[var(--muted-foreground)]">
            Allowed File Paths (comma-separated globs)
          </label>
          <input
            type="text"
            value={(node.guardrails?.allowedPaths ?? []).join(', ')}
            onChange={(ev) => {
              const paths = ev.target.value
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              updateField({
                guardrails: { ...(node.guardrails ?? {}), allowedPaths: paths },
              });
            }}
            placeholder="e.g. src/components/**, src/lib/**"
            className="w-full h-7 px-2.5 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label className="text-[11px] text-[var(--muted-foreground)]">Max Lines</label>
            <input
              type="number"
              min={0}
              value={node.guardrails?.maxChangedLines ?? ''}
              onChange={(ev) =>
                updateField({
                  guardrails: {
                    ...(node.guardrails ?? {}),
                    maxChangedLines: ev.target.value ? Number(ev.target.value) : null,
                  },
                })
              }
              placeholder="Unlimited"
              className="w-full h-7 px-2 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] text-[var(--muted-foreground)]">Max Loops (0-3)</label>
            <input
              type="number"
              min={0}
              max={3}
              value={node.guardrails?.maxLoops ?? ''}
              onChange={(ev) =>
                updateField({
                  guardrails: {
                    ...(node.guardrails ?? {}),
                    maxLoops: ev.target.value ? Math.min(3, Math.max(0, Number(ev.target.value))) : null,
                  },
                })
              }
              placeholder="2"
              className="w-full h-7 px-2 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-[11px] text-[var(--muted-foreground)] cursor-pointer pt-0.5">
          <input
            type="checkbox"
            checked={Boolean(node.guardrails?.forbidNewDependencies)}
            onChange={(ev) =>
              updateField({
                guardrails: {
                  ...(node.guardrails ?? {}),
                  forbidNewDependencies: ev.target.checked,
                },
              })
            }
          />
          <span>Forbid new package dependencies (package.json / Cargo.toml)</span>
        </label>
      </div>

      <div className="pt-2">
        <button
          type="button"
          onClick={() => deleteNode(node.id)}
          className="w-full h-8 rounded-xl bg-error/15 hover:bg-error/25 shadow-[0_6px_16px_-6px_rgba(0,1,10,0.65)] text-xs text-[var(--error)] font-medium flex items-center justify-center gap-1.5 transition-colors"
        >
          <Trash2 size={13} strokeWidth={1.75} />
          <span>Delete Node</span>
        </button>
      </div>

      <PopoverMenu
        open={modelOpen}
        anchorRef={modelRef}
        onClose={() => setModelOpen(false)}
        searchable
        searchPlaceholder="Filter connected CLI models..."
        minWidth={252}
        sections={modelSections}
      />
    </div>
  );
}
