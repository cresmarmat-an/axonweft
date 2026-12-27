import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  GitBranch,
  GitMerge,
  Loader2,
  MessageSquare,
  Network,
  Pause,
  Play,
  Send,
  Play as LaunchIcon,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { getConnectedProviders } from '../../lib/providers';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { AgentPersona } from '../../types/domain';

const SWARM_PRESETS = [
  {
    id: 'feature-team',
    name: 'Build + Test',
    desc: 'Architect, UI Builder, QA Tester',
    personas: ['architect', 'frontend', 'qa'],
  },
  {
    id: 'fullstack-sprint',
    name: 'Full-Stack',
    desc: 'UI Builder, Backend Builder, QA Tester',
    personas: ['frontend', 'backend', 'qa'],
  },
  {
    id: 'security-audit',
    name: 'Bug & Security Check',
    desc: 'Researcher, Security Breaker, Architect',
    personas: ['researcher', 'security', 'architect'],
  },
  {
    id: 'research-build',
    name: 'Study + Build',
    desc: 'Researcher, Architect, Backend Builder',
    personas: ['researcher', 'architect', 'backend'],
  },
];

const DEFAULT_PREVIEW_PERSONAS: AgentPersona[] = [
  {
    id: 'architect',
    name: 'Architect',
    role: 'Plan & Design',
    color: '#4ad8ff',
    description: 'Plans steps and file changes before coding.',
    systemPrompt: 'Plan the cleanest design and exact files to change.',
    roleSlot: 'architect',
    readOnly: true,
    allowedPaths: [],
    pinnedSkills: [],
    builtIn: true,
  },
  {
    id: 'frontend',
    name: 'UI Builder',
    role: 'Frontend & UX',
    color: '#38bdf8',
    description: 'Builds clean, easy-to-use screens and styles.',
    systemPrompt: 'Build clean, responsive UI components.',
    roleSlot: 'coder',
    readOnly: false,
    allowedPaths: [],
    pinnedSkills: [],
    builtIn: true,
  },
  {
    id: 'backend',
    name: 'Backend Builder',
    role: 'API & Logic',
    color: '#34d399',
    description: 'Builds backend logic, storage, and tests.',
    systemPrompt: 'Implement reliable backend logic and tests.',
    roleSlot: 'coder',
    readOnly: false,
    allowedPaths: [],
    pinnedSkills: [],
    builtIn: true,
  },
  {
    id: 'security',
    name: 'Security Breaker',
    role: 'Bug & Safety Check',
    color: '#f87171',
    description: 'Finds bugs, leaks, and broken edge cases.',
    systemPrompt: 'Review critically for bugs and security risks.',
    roleSlot: 'reviewer',
    readOnly: true,
    allowedPaths: [],
    pinnedSkills: [],
    builtIn: true,
  },
  {
    id: 'qa',
    name: 'QA Tester',
    role: 'Tests & Proof',
    color: '#fbbf24',
    description: 'Runs tests and verifies builds pass.',
    systemPrompt: 'Write and run verification checks.',
    roleSlot: 'fast',
    readOnly: false,
    allowedPaths: [],
    pinnedSkills: [],
    builtIn: true,
  },
];

export function SwarmPanel() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const providers = useWorkspaceStore((s) => s.providers);
  const storedPersonas = useWorkspaceStore((s) => s.agentPersonas);
  const swarmRuns = useWorkspaceStore((s) => s.swarmRuns);
  const activeSwarmId = useWorkspaceStore((s) => s.activeSwarmId);

  const refreshAgentPersonas = useWorkspaceStore((s) => s.refreshAgentPersonas);
  const refreshSwarmRuns = useWorkspaceStore((s) => s.refreshSwarmRuns);
  const setActiveSwarmId = useWorkspaceStore((s) => s.setActiveSwarmId);
  const launchSwarm = useWorkspaceStore((s) => s.launchSwarm);
  const steerSwarmWorker = useWorkspaceStore((s) => s.steerSwarmWorker);
  const togglePauseSwarmWorker = useWorkspaceStore((s) => s.togglePauseSwarmWorker);
  const hotSwapSwarmWorkerModel = useWorkspaceStore((s) => s.hotSwapSwarmWorkerModel);
  const stopSwarm = useWorkspaceStore((s) => s.stopSwarm);
  const deleteSwarm = useWorkspaceStore((s) => s.deleteSwarm);
  const mergeSwarmWorktrees = useWorkspaceStore((s) => s.mergeSwarmWorktrees);
  const exportSwarmToCanvas = useWorkspaceStore((s) => s.exportSwarmToCanvas);
  const saveAgentPersona = useWorkspaceStore((s) => s.saveAgentPersona);
  const deleteAgentPersona = useWorkspaceStore((s) => s.deleteAgentPersona);

  const personas = storedPersonas.length > 0 ? storedPersonas : DEFAULT_PREVIEW_PERSONAS;

  const [goal, setGoal] = useState('');
  const [presetId, setPresetId] = useState<string>('feature-team');
  const [selectedIds, setSelectedIds] = useState<string[]>(['architect', 'frontend', 'qa']);
  const [useWorktrees, setUseWorktrees] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [merging, setMerging] = useState(false);
  const [verifyCmd, setVerifyCmd] = useState('');
  const [steerDrafts, setSteerDrafts] = useState<Record<string, string>>({});
  const [builderOpen, setBuilderOpen] = useState(false);

  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [newSlot, setNewSlot] = useState('coder');
  const [newColor, setNewColor] = useState('#4ad8ff');
  const [newReadOnly, setNewReadOnly] = useState(false);

  useEffect(() => {
    void refreshAgentPersonas();
    if (rootPath) void refreshSwarmRuns();
  }, [rootPath, refreshAgentPersonas, refreshSwarmRuns]);

  const activeRun = swarmRuns.find((r) => r.id === activeSwarmId) ?? swarmRuns[0] ?? null;

  const connected = getConnectedProviders(providers);
  const modelOptions: { key: string; provider: string; model: string; label: string }[] = [];
  for (const p of connected) {
    for (const m of p.models) {
      modelOptions.push({
        key: `${p.id}::${m}`,
        provider: p.id,
        model: m,
        label: `${p.shortName} / ${m}`,
      });
    }
  }

  const togglePersona = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const applyPreset = (preset: (typeof SWARM_PRESETS)[number]) => {
    setPresetId(preset.id);
    setSelectedIds(preset.personas);
  };

  const handleLaunch = async () => {
    if (!goal.trim() || selectedIds.length === 0) return;
    setLaunching(true);
    const run = await launchSwarm({
      goal: goal.trim(),
      presetId,
      personaIds: selectedIds,
      useWorktrees,
    });
    if (run) setGoal('');
    setLaunching(false);
  };

  const handleSaveCustomPersona = async () => {
    if (!newName.trim() || !newPrompt.trim()) return;
    await saveAgentPersona('project', {
      id: `agent-${Date.now().toString(36)}`,
      name: newName.trim(),
      role: newRole.trim() || 'Helper',
      color: newColor,
      description: newPrompt.trim().slice(0, 90),
      systemPrompt: newPrompt.trim(),
      roleSlot: newSlot || null,
      providerId: null,
      model: null,
      readOnly: newReadOnly,
      allowedPaths: [],
      pinnedSkills: [],
      builtIn: false,
    });
    setNewName('');
    setNewRole('');
    setNewPrompt('');
    setBuilderOpen(false);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-4 gap-3.5">
      {/* Header & Launcher */}
      <div className="rounded-2xl glass-card p-4 space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Users size={15} className="text-[var(--accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--foreground)]">Agent Team</h2>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                Run several AI models together in safe parallel branches and guide them live.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {SWARM_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                title={p.desc}
                onClick={() => applyPreset(p)}
                className={`h-7 px-2.5 rounded-xl text-[11px] transition-all ${
                  presetId === p.id
                    ? 'glass-gem font-medium'
                    : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {p.name}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setBuilderOpen((v) => !v)}
              className="h-7 px-2.5 rounded-xl glass-pill text-[11px] text-[var(--foreground)] flex items-center gap-1"
            >
              <UserPlus size={11} className="text-[var(--accent)]" />
              <span>New Agent</span>
            </button>
          </div>
        </div>

        {/* Selectable Agent Pills */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {personas.map((p) => {
            const active = selectedIds.includes(p.id);
            return (
              <div
                key={p.id}
                className={`inline-flex items-center gap-1.5 h-7 pl-2.5 pr-2 rounded-xl text-[11px] transition-all ${
                  active
                    ? 'glass-pill text-[var(--foreground)] font-medium'
                    : 'glass-well text-[var(--muted-foreground)] opacity-75 hover:opacity-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() => togglePersona(p.id)}
                  className="inline-flex items-center gap-1.5"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: p.color || '#4ad8ff' }}
                  />
                  <span>{p.name}</span>
                  <span className="text-[10px] opacity-65">({p.role})</span>
                </button>
                {!p.builtIn && (
                  <button
                    type="button"
                    title="Delete custom agent"
                    onClick={() => void deleteAgentPersona(p.id)}
                    className="text-[var(--muted-foreground)] hover:text-[var(--error)]"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Custom Agent Persona Builder */}
        {builderOpen && (
          <div className="rounded-xl glass-well p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--foreground)]">
                Create Custom Agent
              </span>
              <button
                type="button"
                onClick={() => setBuilderOpen(false)}
                className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <X size={12} />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input
                value={newName}
                onChange={(ev) => setNewName(ev.target.value)}
                placeholder="Name (e.g. Designer)"
                className="h-8 px-2.5 rounded-lg glass-card text-xs text-[var(--foreground)] focus:outline-none"
              />
              <input
                value={newRole}
                onChange={(ev) => setNewRole(ev.target.value)}
                placeholder="Short job (e.g. CSS Polish)"
                className="h-8 px-2.5 rounded-lg glass-card text-xs text-[var(--foreground)] focus:outline-none"
              />
              <select
                value={newSlot}
                onChange={(ev) => setNewSlot(ev.target.value)}
                className="h-8 px-2.5 rounded-lg glass-card text-xs text-[var(--foreground)] focus:outline-none"
              >
                <option value="architect">Slot: Architect</option>
                <option value="coder">Slot: Coder</option>
                <option value="fast">Slot: Fast</option>
                <option value="reviewer">Slot: Reviewer</option>
                <option value="local">Slot: Local AI</option>
              </select>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={newColor}
                  onChange={(ev) => setNewColor(ev.target.value)}
                  className="h-7 w-9 rounded bg-transparent cursor-pointer"
                />
                <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newReadOnly}
                    onChange={(ev) => setNewReadOnly(ev.target.checked)}
                  />
                  <span>Read-only</span>
                </label>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                value={newPrompt}
                onChange={(ev) => setNewPrompt(ev.target.value)}
                placeholder="Instructions for this agent..."
                className="flex-1 h-8 px-2.5 rounded-lg glass-card text-xs text-[var(--foreground)] focus:outline-none"
              />
              <button
                type="button"
                disabled={!newName.trim() || !newPrompt.trim()}
                onClick={() => void handleSaveCustomPersona()}
                className="h-8 px-3.5 rounded-lg glass-gem text-xs font-medium disabled:opacity-40"
              >
                Save Agent
              </button>
            </div>
          </div>
        )}

        {/* Goal Input Bar */}
        <div className="flex items-center gap-2 flex-wrap">
          <input
            value={goal}
            onChange={(ev) => setGoal(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' && !ev.shiftKey) {
                ev.preventDefault();
                void handleLaunch();
              }
            }}
            placeholder="Tell your team what to build, check, or fix..."
            className="flex-1 min-w-[240px] h-9 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />

          <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] cursor-pointer px-2">
            <input
              type="checkbox"
              checked={useWorktrees}
              onChange={(ev) => setUseWorktrees(ev.target.checked)}
            />
            <GitBranch size={11} className="text-[var(--accent)]" />
            <span>Safe branches</span>
          </label>

          <button
            type="button"
            disabled={launching || !goal.trim() || selectedIds.length === 0}
            onClick={() => void handleLaunch()}
            className="h-9 px-4 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5 disabled:opacity-45"
          >
            {launching ? <Loader2 size={12} className="animate-spin" /> : <LaunchIcon size={12} />}
            <span>Start Team ({selectedIds.length})</span>
          </button>
        </div>
      </div>

      {/* Main Mission Board + Live Activity Feed */}
      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[200px_1fr_320px] gap-3 overflow-hidden">
        {/* Past & Active Team Runs */}
        <div className="rounded-2xl glass-card p-3 flex flex-col gap-2 overflow-hidden">
          <div className="text-[11px] font-medium text-[var(--muted-foreground)] px-1">
            Team Runs ({swarmRuns.length})
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll space-y-1">
            {swarmRuns.length === 0 ? (
              <div className="text-[11px] text-[var(--muted-foreground)] px-1 py-4">
                No runs yet. Type a goal above to launch your first agent team.
              </div>
            ) : (
              swarmRuns.map((run) => {
                const selected = activeRun?.id === run.id;
                return (
                  <div
                    key={run.id}
                    onClick={() => setActiveSwarmId(run.id)}
                    className={`group px-2.5 py-2 rounded-xl cursor-pointer transition-all ${
                      selected ? 'glass-pill' : 'glass-neu-slot'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-medium text-[var(--foreground)] truncate">
                        {run.title}
                      </span>
                      <button
                        type="button"
                        title="Delete run"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          void deleteSwarm(run.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-[var(--error)]"
                      >
                        <Trash2 size={10} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-[var(--muted-foreground)] mt-0.5">
                      <span>{run.tasks.length} agents</span>
                      <span
                        className={
                          run.status === 'running'
                            ? 'text-[var(--accent)]'
                            : run.status === 'completed'
                              ? 'text-[var(--success)]'
                              : 'text-[var(--warning)]'
                        }
                      >
                        {run.status}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Worker Cards Board */}
        <div className="rounded-2xl glass-card p-3.5 flex flex-col gap-3 overflow-hidden">
          {!activeRun ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 px-6">
              <Users size={26} className="text-[var(--accent)] opacity-80" />
              <div className="text-xs font-medium text-[var(--foreground)]">
                Pick your agents and describe a goal
              </div>
              <p className="text-xs text-[var(--muted-foreground)] max-w-sm">
                Each agent runs on its own model and branch. Watch progress live, steer any worker,
                and merge finished changes in one click.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--foreground)] truncate">
                    {activeRun.title}
                  </div>
                  <div className="text-[11px] text-[var(--muted-foreground)] truncate">
                    {activeRun.goal}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {activeRun.status === 'running' && (
                    <button
                      type="button"
                      onClick={() => void stopSwarm(activeRun.id)}
                      className="h-7 px-2.5 rounded-xl bg-error/15 text-[var(--error)] text-[11px] font-medium flex items-center gap-1"
                    >
                      <Square size={10} />
                      <span>Stop</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void exportSwarmToCanvas(activeRun.id)}
                    className="h-7 px-2.5 rounded-xl glass-pill text-[11px] text-[var(--foreground)] flex items-center gap-1"
                  >
                    <Network size={11} className="text-[var(--accent)]" />
                    <span>Send to Flows</span>
                  </button>
                  <button
                    type="button"
                    disabled={merging}
                    onClick={async () => {
                      setMerging(true);
                      await mergeSwarmWorktrees(activeRun.id, verifyCmd || undefined);
                      setMerging(false);
                    }}
                    className="h-7 px-3 rounded-xl glass-gem text-[11px] font-medium flex items-center gap-1 disabled:opacity-45"
                  >
                    {merging ? <Loader2 size={11} className="animate-spin" /> : <GitMerge size={11} />}
                    <span>Merge Work</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll grid grid-cols-1 md:grid-cols-2 gap-2.5 pr-0.5">
                {activeRun.tasks.map((task) => {
                  const persona = personas.find((p) => p.id === task.personaId);
                  const draft = steerDrafts[task.id] ?? '';
                  return (
                    <div
                      key={task.id}
                      className="rounded-xl glass-well p-3 flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: persona?.color ?? '#4ad8ff' }}
                            />
                            <span className="text-xs font-semibold text-[var(--foreground)] truncate">
                              {task.workerName}
                            </span>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-md font-mono text-[10px] shrink-0 inline-flex items-center gap-1 ${
                              task.status === 'done'
                                ? 'bg-success/15 text-[var(--success)]'
                                : task.status === 'running'
                                  ? 'bg-accent/15 text-[var(--accent)]'
                                  : task.status === 'failed'
                                    ? 'bg-error/15 text-[var(--error)]'
                                    : 'glass-card text-[var(--muted-foreground)]'
                            }`}
                          >
                            {task.status === 'running' && (
                              <Loader2 size={9} className="animate-spin" />
                            )}
                            {task.status === 'done' && <CheckCircle2 size={9} />}
                            <span>{task.paused ? 'paused' : task.status}</span>
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[var(--muted-foreground)]">
                          <span className="truncate">
                            {task.provider} / {task.model || 'default'}
                          </span>
                          {task.diffStat && (
                            <span className="text-[var(--accent)] shrink-0">{task.diffStat}</span>
                          )}
                        </div>

                        {task.branchName && (
                          <div className="text-[10px] font-mono text-muted-foreground/80 flex items-center gap-1 truncate">
                            <GitBranch size={9} className="shrink-0" />
                            <span className="truncate">{task.branchName}</span>
                          </div>
                        )}

                        <p className="text-[11px] text-foreground/85 leading-relaxed whitespace-pre-wrap line-clamp-5">
                          {task.outputSummary || task.description}
                        </p>

                        {task.touchedFiles.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {task.touchedFiles.slice(0, 4).map((f) => (
                              <span
                                key={f}
                                className="px-1.5 py-0.5 rounded bg-white/[0.06] font-mono text-[10px] text-[var(--muted-foreground)] truncate max-w-[140px]"
                              >
                                {f.split('/').pop()}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Mid-flight controls: Pause, Swap Model, Live Steer */}
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void togglePauseSwarmWorker(activeRun.id, task.id, !task.paused)
                            }
                            className="h-6 px-2 rounded-lg glass-pill text-[10px] flex items-center gap-1 text-[var(--foreground)]"
                          >
                            {task.paused ? <Play size={9} /> : <Pause size={9} />}
                            <span>{task.paused ? 'Resume' : 'Pause'}</span>
                          </button>

                          {modelOptions.length > 0 && (
                            <select
                              value={`${task.provider}::${task.model}`}
                              onChange={(ev) => {
                                const [prov, ...rest] = ev.target.value.split('::');
                                void hotSwapSwarmWorkerModel(
                                  activeRun.id,
                                  task.id,
                                  prov,
                                  rest.join('::')
                                );
                              }}
                              className="flex-1 h-6 px-2 rounded-lg glass-card font-mono text-[10px] text-[var(--foreground)] focus:outline-none"
                            >
                              <option value={`${task.provider}::${task.model}`}>
                                Swap model...
                              </option>
                              {modelOptions.map((m) => (
                                <option key={m.key} value={m.key}>
                                  {m.label}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        <div className="flex items-center gap-1">
                          <input
                            value={draft}
                            onChange={(ev) =>
                              setSteerDrafts((prev) => ({ ...prev, [task.id]: ev.target.value }))
                            }
                            onKeyDown={(ev) => {
                              if (ev.key === 'Enter' && draft.trim()) {
                                ev.preventDefault();
                                void steerSwarmWorker(activeRun.id, task.id, draft.trim());
                                setSteerDrafts((prev) => ({ ...prev, [task.id]: '' }));
                              }
                            }}
                            placeholder={`Guide ${task.workerName}...`}
                            className="flex-1 h-7 px-2 rounded-lg glass-card text-[11px] text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={!draft.trim()}
                            onClick={() => {
                              if (!draft.trim()) return;
                              void steerSwarmWorker(activeRun.id, task.id, draft.trim());
                              setSteerDrafts((prev) => ({ ...prev, [task.id]: '' }));
                            }}
                            className="h-7 w-7 rounded-lg glass-pill flex items-center justify-center text-[var(--accent)] disabled:opacity-40"
                          >
                            <Send size={10} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 pt-1 shrink-0">
                <input
                  value={verifyCmd}
                  onChange={(ev) => setVerifyCmd(ev.target.value)}
                  placeholder="Optional test command on merge (e.g. npm test)"
                  className="flex-1 h-7 px-2.5 rounded-xl glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
                />
                {activeRun.mergeSummary && (
                  <span className="text-[11px] text-[var(--success)] truncate max-w-[220px]">
                    {activeRun.mergeSummary}
                  </span>
                )}
              </div>
            </>
          )}
        </div>

        {/* Live Team Message Board */}
        <div className="rounded-2xl glass-card p-3 flex flex-col gap-2 overflow-hidden">
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--foreground)] px-1">
            <span className="flex items-center gap-1.5">
              <MessageSquare size={12} className="text-[var(--accent)]" />
              <span>Team Feed</span>
            </span>
            <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
              {activeRun?.messages.length ?? 0} notes
            </span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll space-y-2 pr-0.5">
            {!activeRun || activeRun.messages.length === 0 ? (
              <div className="text-[11px] text-[var(--muted-foreground)] px-1 py-4">
                Agent handoffs, steering notes, and merge updates appear here live.
              </div>
            ) : (
              activeRun.messages.map((m) => (
                <div key={m.id} className="rounded-xl glass-well p-2.5 space-y-1 text-[11px]">
                  <div className="flex items-center justify-between gap-1 font-mono text-[10px]">
                    <span className="text-[var(--accent)] font-medium">
                      {m.fromAgent}
                      {m.toAgent ? ` -> ${m.toAgent}` : ''}
                    </span>
                    <span className="text-[var(--muted-foreground)] uppercase">{m.kind}</span>
                  </div>
                  <div className="text-foreground/90 whitespace-pre-wrap leading-relaxed">
                    {m.content}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
