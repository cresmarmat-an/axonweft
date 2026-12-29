import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  GitMerge,
  GripVertical,
  Loader2,
  MessageSquare,
  Network,
  Pause,
  Pencil,
  Play,
  Plus,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  Users,
} from 'lucide-react';
import { handleHorizontalWheel } from '../../lib/horizontalScroll';
import { getConnectedProviders } from '../../lib/providers';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { AgentPersona, CustomTeam, SwarmRun, SwarmTask } from '../../types/domain';
import { ProviderIcon } from '../ui/ProviderIcon';

function formatSwarmRunStatus(run: SwarmRun): string {
  const s = (run.status || '').toLowerCase();
  if (s === 'running') return 'Running';
  if (s === 'completed' || s === 'done') return 'Verified';
  if (s === 'failed' || s === 'error') return 'Failed';
  if (s === 'stopped' || s === 'canceled') return 'Stopped';
  if (s === 'pending' || s === 'queued' || !s) return 'Queued';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatSwarmTaskStatus(task: SwarmTask, tasks: SwarmTask[]): string {
  if (task.paused) return 'Paused';
  const s = (task.status || '').toLowerCase();
  if (s === 'running') return 'Running';
  if (s === 'done' || s === 'completed' || s === 'verified') return 'Verified';
  if (s === 'failed' || s === 'error') return 'Failed';
  if (s === 'waiting_approval') return 'Awaiting approval';
  if (s === 'pending' || s === 'queued' || s === 'idle' || !s) {
    const runningLead = tasks.find((t) => t.id !== task.id && t.status === 'running');
    return runningLead ? `Waiting on ${runningLead.workerName}` : 'Queued';
  }
  return s.charAt(0).toUpperCase() + s.slice(1);
}

type StudioTab = 'run' | 'teams' | 'agents';

const DEFAULT_PERSONAS: AgentPersona[] = [
  {
    id: 'architect',
    name: 'Architect',
    role: 'Plan & Design',
    color: '#4ad8ff',
    description: 'Plans structure, interfaces, and exact file scope before coding.',
    systemPrompt: 'Inspect the codebase, design the cleanest minimal architecture, and list exact files to edit.',
    readOnly: true,
    allowedPaths: [],
    pinnedSkills: [],
    scope: 'global',
    builtIn: true,
  },
  {
    id: 'frontend',
    name: 'UI Builder',
    role: 'Frontend & UX',
    color: '#38bdf8',
    description: 'Builds responsive screens, interactions, and styling.',
    systemPrompt: 'Build clean, responsive UI components matching the project design system.',
    readOnly: false,
    allowedPaths: [],
    pinnedSkills: [],
    scope: 'global',
    builtIn: true,
  },
  {
    id: 'backend',
    name: 'Backend Builder',
    role: 'API & Logic',
    color: '#34d399',
    description: 'Implements backend logic, APIs, storage, and tests.',
    systemPrompt: 'Write safe, tested backend code with synchronized frontend/backend contracts.',
    readOnly: false,
    allowedPaths: [],
    pinnedSkills: [],
    scope: 'global',
    builtIn: true,
  },
  {
    id: 'security',
    name: 'Security Breaker',
    role: 'Audit & Edge Cases',
    color: '#f87171',
    description: 'Finds bugs, leaks, race conditions, and missing checks.',
    systemPrompt: 'Audit target code for bugs, security risks, and regressions with exact file paths.',
    readOnly: true,
    allowedPaths: [],
    pinnedSkills: [],
    scope: 'global',
    builtIn: true,
  },
  {
    id: 'qa',
    name: 'QA Tester',
    role: 'Tests & Verification',
    color: '#fbbf24',
    description: 'Writes and runs targeted checks and verifies builds.',
    systemPrompt: 'Run verification commands and unit tests, reporting exact pass/fail results.',
    readOnly: false,
    allowedPaths: [],
    pinnedSkills: [],
    scope: 'global',
    builtIn: true,
  },
];

const DEFAULT_TEAMS: CustomTeam[] = [
  {
    id: 'feature-team',
    name: 'Feature Team',
    description: 'Architect plans, UI Builder implements, QA Tester verifies.',
    color: '#4ad8ff',
    agentIds: ['architect', 'frontend', 'qa'],
    sharedInstructions: 'Keep changes minimal and verify builds cleanly.',
    useWorktrees: true,
    scope: 'global',
    builtIn: true,
  },
  {
    id: 'fullstack-sprint',
    name: 'Fullstack Sprint',
    description: 'UI Builder, Backend Builder, and QA Tester in parallel branches.',
    color: '#34d399',
    agentIds: ['frontend', 'backend', 'qa'],
    sharedInstructions: 'Keep API types synced across frontend and backend.',
    useWorktrees: true,
    scope: 'global',
    builtIn: true,
  },
];

const COLOR_SWATCHES = ['#4ad8ff', '#38bdf8', '#34d399', '#fbbf24', '#f87171', '#a78bfa'];

export function SwarmPanel() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const providers = useWorkspaceStore((s) => s.providers);
  const storedPersonas = useWorkspaceStore((s) => s.agentPersonas);
  const storedTeams = useWorkspaceStore((s) => s.customTeams);
  const swarmRuns = useWorkspaceStore((s) => s.swarmRuns);
  const activeSwarmId = useWorkspaceStore((s) => s.activeSwarmId);

  const refreshAgentPersonas = useWorkspaceStore((s) => s.refreshAgentPersonas);
  const refreshCustomTeams = useWorkspaceStore((s) => s.refreshCustomTeams);
  const refreshSwarmRuns = useWorkspaceStore((s) => s.refreshSwarmRuns);
  const setActiveSwarmId = useWorkspaceStore((s) => s.setActiveSwarmId);
  const launchSwarm = useWorkspaceStore((s) => s.launchSwarm);
  const steerSwarmWorker = useWorkspaceStore((s) => s.steerSwarmWorker);
  const togglePauseSwarmWorker = useWorkspaceStore((s) => s.togglePauseSwarmWorker);
  const hotSwapSwarmWorkerModel = useWorkspaceStore((s) => s.hotSwapSwarmWorkerModel);
  const stopSwarm = useWorkspaceStore((s) => s.stopSwarm);
  const deleteSwarm = useWorkspaceStore((s) => s.deleteSwarm);
  const mergeSwarmWorktrees = useWorkspaceStore((s) => s.mergeSwarmWorktrees);
  const syncSwarmRunToCanvas = useWorkspaceStore((s) => s.syncSwarmRunToCanvas);
  const saveAgentPersona = useWorkspaceStore((s) => s.saveAgentPersona);
  const deleteAgentPersona = useWorkspaceStore((s) => s.deleteAgentPersona);
  const saveCustomTeam = useWorkspaceStore((s) => s.saveCustomTeam);
  const deleteCustomTeam = useWorkspaceStore((s) => s.deleteCustomTeam);
  const setActiveSessionAgent = useWorkspaceStore((s) => s.setActiveSessionAgent);
  const setActiveSessionTeam = useWorkspaceStore((s) => s.setActiveSessionTeam);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const personas = storedPersonas.length > 0 ? storedPersonas : DEFAULT_PERSONAS;
  const teams = storedTeams.length > 0 ? storedTeams : DEFAULT_TEAMS;

  const [tab, setTab] = useState<StudioTab>('run');
  const [runSubView, setRunSubView] = useState<'workers' | 'feed'>('workers');
  const [customizeAgentsOpen, setCustomizeAgentsOpen] = useState(false);

  const [goal, setGoal] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState<string>('feature-team');
  const [selectedIds, setSelectedIds] = useState<string[]>(['architect', 'frontend', 'qa']);
  const [useWorktrees, setUseWorktrees] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [merging, setMerging] = useState(false);
  const [verifyCmd, setVerifyCmd] = useState('');
  const [steerDrafts, setSteerDrafts] = useState<Record<string, string>>({});

  /* Dedicated full-width Team Editor sheet state */
  const [showTeamForm, setShowTeamForm] = useState(false);
  const [teamAdvancedOpen, setTeamAdvancedOpen] = useState(false);
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [teamName, setTeamName] = useState('');
  const [teamDesc, setTeamDesc] = useState('');
  const [teamColor, setTeamColor] = useState('#4ad8ff');
  const [teamAgentIds, setTeamAgentIds] = useState<string[]>(['architect', 'backend']);
  const [teamInstructions, setTeamInstructions] = useState('');
  const [teamModelKey, setTeamModelKey] = useState('');
  const [teamWorktrees, setTeamWorktrees] = useState(true);
  const [teamVerifyCmd, setTeamVerifyCmd] = useState('');
  const [teamScope, setTeamScope] = useState<'project' | 'global'>('project');

  /* Dedicated full-width Agent Editor sheet state */
  const [showAgentForm, setShowAgentForm] = useState(false);
  const [agentAdvancedOpen, setAgentAdvancedOpen] = useState(false);
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);
  const [agentName, setAgentName] = useState('');
  const [agentRole, setAgentRole] = useState('');
  const [agentColor, setAgentColor] = useState('#38bdf8');
  const [agentPrompt, setAgentPrompt] = useState('');
  const [agentModelKey, setAgentModelKey] = useState('');
  const [agentAllowedPaths, setAgentAllowedPaths] = useState('');
  const [agentVerifyCmd, setAgentVerifyCmd] = useState('');
  const [agentReadOnly, setAgentReadOnly] = useState(false);
  const [agentScope, setAgentScope] = useState<'project' | 'global'>('project');

  useEffect(() => {
    void refreshAgentPersonas();
    void refreshCustomTeams();
    if (rootPath) void refreshSwarmRuns();
  }, [rootPath, refreshAgentPersonas, refreshCustomTeams, refreshSwarmRuns]);

  const activeRun = swarmRuns.find((r) => r.id === activeSwarmId) ?? swarmRuns[0] ?? null;

  const connected = useMemo(() => getConnectedProviders(providers), [providers]);
  const modelOptions = useMemo(() => {
    const out: { key: string; provider: string; model: string; label: string }[] = [];
    for (const p of connected) {
      for (const m of p.models) {
        out.push({
          key: `${p.id}::${m}`,
          provider: p.id,
          model: m,
          label: `${p.shortName} / ${m}`,
        });
      }
    }
    return out;
  }, [connected]);

  const toggleRunAgent = (id: string) => {
    setSelectedTeamId('');
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const pickRunTeam = (team: CustomTeam) => {
    setSelectedTeamId(team.id);
    setSelectedIds(team.agentIds);
    setUseWorktrees(team.useWorktrees);
  };

  const handleLaunch = async () => {
    if (!goal.trim() || selectedIds.length === 0) return;
    setLaunching(true);
    const run = await launchSwarm({
      goal: goal.trim(),
      presetId: selectedTeamId || null,
      personaIds: selectedIds,
      useWorktrees,
    });
    if (run) {
      setGoal('');
      setRunSubView('workers');
    }
    setLaunching(false);
  };

  const openNewTeamForm = () => {
    setEditingTeamId(null);
    setTeamName('');
    setTeamDesc('');
    setTeamColor('#4ad8ff');
    setTeamAgentIds(['architect', 'backend']);
    setTeamInstructions('');
    setTeamModelKey('');
    setTeamWorktrees(true);
    setTeamVerifyCmd('');
    setTeamScope('project');
    setTeamAdvancedOpen(false);
    setShowTeamForm(true);
  };

  const editTeam = (team: CustomTeam) => {
    setEditingTeamId(team.builtIn ? null : team.id);
    setTeamName(team.builtIn ? `${team.name} Copy` : team.name);
    setTeamDesc(team.description);
    setTeamColor(team.color || '#4ad8ff');
    setTeamAgentIds(team.agentIds);
    setTeamInstructions(team.sharedInstructions);
    setTeamModelKey(
      team.defaultProvider && team.defaultModel
        ? `${team.defaultProvider}::${team.defaultModel}`
        : ''
    );
    setTeamWorktrees(team.useWorktrees);
    setTeamVerifyCmd(team.verifyCommand ?? '');
    setTeamScope(team.scope === 'global' ? 'global' : 'project');
    setTeamAdvancedOpen(Boolean(team.defaultModel || team.verifyCommand));
    setTab('teams');
    setShowTeamForm(true);
  };

  const handleSaveTeam = async () => {
    if (!teamName.trim() || teamAgentIds.length === 0) return;
    const [prov, ...rest] = teamModelKey ? teamModelKey.split('::') : [''];
    await saveCustomTeam(teamScope, {
      id: editingTeamId ?? `team-${Date.now().toString(36)}`,
      name: teamName.trim(),
      description: teamDesc.trim(),
      color: teamColor,
      agentIds: teamAgentIds,
      sharedInstructions: teamInstructions.trim(),
      defaultProvider: prov || null,
      defaultModel: rest.join('::') || null,
      useWorktrees: teamWorktrees,
      verifyCommand: teamVerifyCmd.trim() || null,
      scope: teamScope,
      builtIn: false,
    });
    setShowTeamForm(false);
    setEditingTeamId(null);
  };

  const openNewAgentForm = () => {
    setEditingAgentId(null);
    setAgentName('');
    setAgentRole('');
    setAgentColor('#38bdf8');
    setAgentPrompt('');
    setAgentModelKey('');
    setAgentAllowedPaths('');
    setAgentVerifyCmd('');
    setAgentReadOnly(false);
    setAgentScope('project');
    setAgentAdvancedOpen(false);
    setShowAgentForm(true);
  };

  const editAgent = (agent: AgentPersona) => {
    setEditingAgentId(agent.builtIn ? null : agent.id);
    setAgentName(agent.builtIn ? `${agent.name} Copy` : agent.name);
    setAgentRole(agent.role);
    setAgentColor(agent.color || '#38bdf8');
    setAgentPrompt(agent.systemPrompt);
    setAgentModelKey(
      agent.providerId && agent.model ? `${agent.providerId}::${agent.model}` : ''
    );
    setAgentAllowedPaths((agent.allowedPaths ?? []).join(', '));
    setAgentVerifyCmd(agent.verifyCommand ?? '');
    setAgentReadOnly(agent.readOnly);
    setAgentScope(agent.scope === 'global' ? 'global' : 'project');
    setAgentAdvancedOpen(
      Boolean((agent.allowedPaths && agent.allowedPaths.length > 0) || agent.verifyCommand)
    );
    setTab('agents');
    setShowAgentForm(true);
  };

  const handleSaveAgent = async () => {
    if (!agentName.trim() || !agentPrompt.trim()) return;
    const [prov, ...rest] = agentModelKey ? agentModelKey.split('::') : [''];
    await saveAgentPersona(agentScope, {
      id: editingAgentId ?? `agent-${Date.now().toString(36)}`,
      name: agentName.trim(),
      role: agentRole.trim() || 'Specialist',
      color: agentColor,
      description: agentPrompt.trim().slice(0, 100),
      systemPrompt: agentPrompt.trim(),
      roleSlot: null,
      providerId: prov || null,
      model: rest.join('::') || null,
      readOnly: agentReadOnly,
      allowedPaths: agentAllowedPaths
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      pinnedSkills: [],
      verifyCommand: agentVerifyCmd.trim() || null,
      scope: agentScope,
      builtIn: false,
    });
    setShowAgentForm(false);
    setEditingAgentId(null);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-transparent">
      {/* Unified Full-Width Sub-Header Bar */}
      <div className="h-10 px-3.5 bg-white/[0.018] shadow-[0_3px_10px_-6px_rgba(0,2,12,0.42)] flex items-center justify-between gap-2 shrink-0 select-none">
        <div
          onWheel={handleHorizontalWheel}
          className="flex items-center gap-1.5 min-w-0 overflow-x-auto whitespace-nowrap no-scrollbar"
        >
          {(
            [
              { id: 'run', label: 'Run', icon: Play },
              { id: 'teams', label: 'Teams', icon: Users },
              { id: 'agents', label: 'Agents', icon: Bot },
            ] as { id: StudioTab; label: string; icon: typeof Users }[]
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  if (item.id === 'teams') setShowTeamForm(false);
                  if (item.id === 'agents') setShowAgentForm(false);
                }}
                className={`h-7 px-3 rounded-[var(--radius-sm)] text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all ${
                  active
                    ? 'glass-pill text-[var(--foreground)] font-medium'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.05]'
                }`}
              >
                <Icon
                  size={12}
                  strokeWidth={1.85}
                  className={active ? 'text-[var(--accent)] shrink-0' : 'opacity-75 shrink-0'}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {tab === 'teams' && !showTeamForm && (
          <button
            type="button"
            onClick={openNewTeamForm}
            className="h-7 px-3 rounded-[var(--radius-sm)] glass-gem text-xs font-medium inline-flex items-center gap-1.5 shrink-0"
          >
            <Plus size={12} strokeWidth={2.2} />
            <span>New Team</span>
          </button>
        )}

        {tab === 'agents' && !showAgentForm && (
          <button
            type="button"
            onClick={openNewAgentForm}
            className="h-7 px-3 rounded-[var(--radius-sm)] glass-gem text-xs font-medium inline-flex items-center gap-1.5 shrink-0"
          >
            <Plus size={12} strokeWidth={2.2} />
            <span>New Agent</span>
          </button>
        )}
      </div>

      {/* TAB 1: RUN TEAM (Spacious single-flow composer + active run view) */}
      {tab === 'run' && (
        <div className="flex-1 min-h-0 flex flex-col gap-4 p-4 overflow-y-auto hairline-scroll">
          {/* Calm Team Launch Composer */}
          <div className="rounded-[var(--radius-md)] glass-card p-4 space-y-3 shrink-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div
                onWheel={handleHorizontalWheel}
                className="flex items-center gap-1.5 min-w-0 overflow-x-auto whitespace-nowrap no-scrollbar py-0.5"
              >
                {teams.map((tm) => (
                  <button
                    key={tm.id}
                    type="button"
                    onClick={() => pickRunTeam(tm)}
                    className={`h-7 px-3 rounded-[var(--radius-sm)] text-xs inline-flex items-center gap-1.5 shrink-0 transition-all ${
                      selectedTeamId === tm.id
                        ? 'glass-neu-tile-active text-[var(--foreground)] font-medium'
                        : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: tm.color || '#4ad8ff' }}
                    />
                    <span>{tm.name}</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setCustomizeAgentsOpen((o) => !o)}
                className={`h-7 px-2.5 rounded-[var(--radius-sm)] text-[11px] inline-flex items-center gap-1.5 shrink-0 transition-all ${
                  customizeAgentsOpen || !selectedTeamId
                    ? 'glass-neu-tile-active text-[var(--accent)]'
                    : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                <SlidersHorizontal size={11} />
                <span>Agents ({selectedIds.length})</span>
              </button>
            </div>

            {customizeAgentsOpen && (
              <div className="flex items-center gap-1.5 flex-wrap pt-1">
                {personas.map((p) => {
                  const active = selectedIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleRunAgent(p.id)}
                      className={`h-7 px-2.5 rounded-[var(--radius-sm)] text-[11.5px] inline-flex items-center gap-1.5 transition-all ${
                        active
                          ? 'glass-pill text-[var(--foreground)] font-medium'
                          : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: p.color || '#4ad8ff' }}
                      />
                      <span>{p.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-2.5 flex-wrap">
              <input
                value={goal}
                onChange={(ev) => setGoal(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' && !ev.shiftKey) {
                    ev.preventDefault();
                    void handleLaunch();
                  }
                }}
                placeholder="Describe what your team should build or verify..."
                className="flex-1 min-w-[200px] h-9 px-3.5 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-[var(--muted-foreground)] cursor-pointer px-1 shrink-0">
                <input
                  type="checkbox"
                  checked={useWorktrees}
                  onChange={(ev) => setUseWorktrees(ev.target.checked)}
                />
                <GitBranch size={12} className="text-[var(--accent)]" />
                <span>Worktrees</span>
              </label>
              <button
                type="button"
                disabled={launching || !goal.trim() || selectedIds.length === 0}
                onClick={() => void handleLaunch()}
                className="h-9 px-4 rounded-[var(--radius-sm)] glass-gem text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-45 shrink-0"
              >
                {launching ? <Loader2 size={12} className="animate-spin" /> : <Play size={11} />}
                <span>Launch</span>
              </button>
            </div>
          </div>

          {/* Active Run Area */}
          {!activeRun ? (
            <div className="flex-1 min-h-[220px] rounded-[var(--radius-md)] glass-card p-8 flex flex-col items-center justify-center text-center gap-2.5">
              <Users size={24} className="text-[var(--accent)] opacity-80" />
              <div className="text-sm font-medium text-[var(--foreground)]">
                Ready to run a team
              </div>
              <p className="text-xs text-[var(--muted-foreground)] max-w-sm leading-relaxed">
                Pick a team preset above, describe the task, and launch agents in parallel. You can inspect live progress on Canvas or build custom agents in the Agents tab.
              </p>
            </div>
          ) : (
            <div className="flex-1 min-h-[260px] rounded-[var(--radius-md)] glass-card p-4 flex flex-col gap-3.5">
              {/* Compact Run Switcher (only shown when multiple runs exist) */}
              {swarmRuns.length > 1 && (
                <div className="flex items-center justify-between gap-2 pb-1">
                  <select
                    value={activeRun.id}
                    onChange={(ev) => setActiveSwarmId(ev.target.value)}
                    className="flex-1 h-8 px-2.5 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  >
                    {swarmRuns.map((run) => (
                      <option key={run.id} value={run.id}>
                        {run.title} ({formatSwarmRunStatus(run)})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    title="Delete selected run"
                    onClick={() => void deleteSwarm(activeRun.id)}
                    className="h-8 w-8 rounded-[var(--radius-sm)] glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] shrink-0"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              )}

              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-[var(--foreground)] truncate">
                      {activeRun.title}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10.5px] shrink-0 ${
                        activeRun.status === 'running'
                          ? 'bg-accent/15 text-[var(--accent)]'
                          : activeRun.status === 'completed'
                            ? 'bg-success/15 text-[var(--success)]'
                            : 'glass-well text-[var(--muted-foreground)]'
                      }`}
                    >
                      {formatSwarmRunStatus(activeRun)}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                    {activeRun.goal}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                  {activeRun.status === 'running' && (
                    <button
                      type="button"
                      onClick={() => void stopSwarm(activeRun.id)}
                      className="h-8 px-3 rounded-[var(--radius-sm)] bg-error/15 text-[var(--error)] text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <Square size={10} />
                      <span>Stop</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      syncSwarmRunToCanvas(activeRun, true);
                      openPanel('canvas');
                    }}
                    className="h-8 px-3 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--foreground)] inline-flex items-center gap-1.5"
                  >
                    <Network size={12} className="text-[var(--accent)]" />
                    <span>View Live on Canvas</span>
                  </button>
                  <button
                    type="button"
                    disabled={merging}
                    onClick={async () => {
                      setMerging(true);
                      await mergeSwarmWorktrees(activeRun.id, verifyCmd || undefined);
                      setMerging(false);
                    }}
                    className="h-8 px-3 rounded-[var(--radius-sm)] glass-gem text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-45"
                  >
                    {merging ? <Loader2 size={12} className="animate-spin" /> : <GitMerge size={12} />}
                    <span>Merge</span>
                  </button>
                </div>
              </div>

              {/* Clean Sub-View Toggle: Workers vs Activity Feed */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="inline-flex items-center gap-1 p-0.5 rounded-[var(--radius-sm)] glass-well">
                  <button
                    type="button"
                    onClick={() => setRunSubView('workers')}
                    className={`h-7 px-3 rounded-[var(--radius-xs)] text-xs transition-all ${
                      runSubView === 'workers'
                        ? 'glass-pill text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    Workers ({activeRun.tasks.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRunSubView('feed')}
                    className={`h-7 px-3 rounded-[var(--radius-xs)] text-xs inline-flex items-center gap-1.5 transition-all ${
                      runSubView === 'feed'
                        ? 'glass-pill text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <MessageSquare size={11} />
                    <span>Activity Feed ({activeRun.messages.length})</span>
                  </button>
                </div>

                {activeRun.mergeSummary && (
                  <span className="text-xs text-[var(--success)] truncate max-w-[260px]">
                    {activeRun.mergeSummary}
                  </span>
                )}
              </div>

              {runSubView === 'workers' ? (
                <>
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                    {activeRun.tasks.map((task) => {
                      const persona = personas.find((p) => p.id === task.personaId);
                      const draft = steerDrafts[task.id] ?? '';
                      return (
                        <div
                          key={task.id}
                          className="rounded-[var(--radius-md)] glass-well p-3.5 flex flex-col justify-between gap-3"
                        >
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: persona?.color ?? '#4ad8ff' }}
                                />
                                <span className="text-xs font-semibold text-[var(--foreground)] truncate">
                                  {task.workerName}
                                </span>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded font-mono text-[10.5px] inline-flex items-center gap-1 shrink-0 ${
                                  task.status === 'done' || task.status === 'completed'
                                    ? 'bg-success/15 text-[var(--success)]'
                                    : task.status === 'running'
                                      ? 'bg-accent/15 text-[var(--accent)]'
                                      : task.status === 'failed'
                                        ? 'bg-error/15 text-[var(--error)]'
                                        : 'glass-card text-[var(--muted-foreground)]'
                                }`}
                              >
                                {task.status === 'running' && (
                                  <Loader2 size={10} className="animate-spin" />
                                )}
                                {(task.status === 'done' || task.status === 'completed') && (
                                  <CheckCircle2 size={10} />
                                )}
                                <span>{formatSwarmTaskStatus(task, activeRun.tasks)}</span>
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--muted-foreground)]">
                              <span className="inline-flex items-center gap-1.5 truncate">
                                <ProviderIcon providerId={task.provider} size={11} />
                                <span className="truncate">{task.model || task.provider}</span>
                              </span>
                              {task.diffStat && (
                                <span className="text-[var(--accent)] shrink-0">{task.diffStat}</span>
                              )}
                            </div>

                            <p className="text-xs text-foreground/85 leading-relaxed whitespace-pre-wrap line-clamp-3">
                              {task.outputSummary || task.description}
                            </p>
                          </div>

                          <div className="space-y-2 pt-1">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  void togglePauseSwarmWorker(activeRun.id, task.id, !task.paused)
                                }
                                className="h-7 px-2.5 rounded-[var(--radius-sm)] glass-pill text-[11px] inline-flex items-center gap-1 text-[var(--foreground)] shrink-0"
                              >
                                {task.paused ? <Play size={10} /> : <Pause size={10} />}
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
                                  className="flex-1 min-w-0 h-7 px-2 rounded-[var(--radius-sm)] glass-card font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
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

                            <div className="flex items-center gap-1.5">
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
                                placeholder={`Send instruction to ${task.workerName}...`}
                                className="flex-1 h-8 px-2.5 rounded-[var(--radius-sm)] glass-card text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={!draft.trim()}
                                onClick={() => {
                                  if (!draft.trim()) return;
                                  void steerSwarmWorker(activeRun.id, task.id, draft.trim());
                                  setSteerDrafts((prev) => ({ ...prev, [task.id]: '' }));
                                }}
                                className="h-8 w-8 rounded-[var(--radius-sm)] glass-pill flex items-center justify-center text-[var(--accent)] disabled:opacity-40 shrink-0"
                              >
                                <Send size={11} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="pt-1">
                    <input
                      value={verifyCmd}
                      onChange={(ev) => setVerifyCmd(ev.target.value)}
                      placeholder="Optional verify command before merging worktrees (e.g. npm test)"
                      className="w-full h-8 px-3 rounded-[var(--radius-sm)] glass-well font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                    />
                  </div>
                </>
              ) : (
                <div className="space-y-2">
                  {activeRun.messages.length === 0 ? (
                    <div className="py-8 text-center text-xs text-[var(--muted-foreground)]">
                      Handoffs and progress notes between agents appear here.
                    </div>
                  ) : (
                    activeRun.messages.map((m) => (
                      <div
                        key={m.id}
                        className="rounded-[var(--radius-sm)] glass-well p-3 space-y-1 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                          <span className="text-[var(--accent)] font-medium truncate">
                            {m.fromAgent}
                            {m.toAgent ? ` -> ${m.toAgent}` : ''}
                          </span>
                          <span className="text-[var(--muted-foreground)] uppercase shrink-0">
                            {m.kind}
                          </span>
                        </div>
                        <div className="text-foreground/90 whitespace-pre-wrap leading-relaxed">
                          {m.content}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CUSTOM TEAMS (Full-Width Directory OR Dedicated Team Editor) */}
      {tab === 'teams' && (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-4">
          {!showTeamForm ? (
            <div className="space-y-3.5 max-w-3xl mx-auto">
              <div className="text-xs text-[var(--muted-foreground)]">
                Drag any team onto Canvas or Chat, or click Use in Chat.
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                {teams.map((tm) => (
                  <div
                    key={tm.id}
                    draggable
                    onDragStart={(ev) => {
                      ev.dataTransfer.setData(
                        'application/x-axonweft-item',
                        JSON.stringify({ kind: 'team', id: tm.id, name: tm.name })
                      );
                      ev.dataTransfer.effectAllowed = 'copy';
                    }}
                    className="rounded-[var(--radius-md)] glass-card p-4 space-y-3 cursor-grab active:cursor-grabbing"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <GripVertical size={13} className="text-[var(--muted-foreground)] shrink-0" />
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: tm.color || '#4ad8ff' }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--foreground)] truncate">
                            {tm.name}
                          </div>
                          <div className="text-[11.5px] text-[var(--muted-foreground)] truncate mt-0.5">
                            {tm.description || `${tm.agentIds.length} member agents`}
                          </div>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-white/[0.06] font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                        {tm.builtIn ? 'built-in' : tm.scope}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {tm.agentIds.map((aid) => {
                        const ap = personas.find((p) => p.id === aid);
                        return (
                          <span
                            key={aid}
                            className="px-2 py-0.5 rounded-[var(--radius-xs)] glass-well text-[11px] text-[var(--foreground)]"
                          >
                            {ap?.name ?? aid}
                          </span>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSessionTeam(tm.id);
                          openPanel('chat');
                          showToast(`Selected team "${tm.name}" in Chat`, 'info');
                        }}
                        className="h-7 px-2.5 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--accent)]"
                      >
                        Use in Chat
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          pickRunTeam(tm);
                          setTab('run');
                        }}
                        className="h-7 px-2.5 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--foreground)]"
                      >
                        Run
                      </button>
                      <button
                        type="button"
                        onClick={() => editTeam(tm)}
                        className="h-7 px-2.5 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1"
                      >
                        <Pencil size={10} />
                        <span>{tm.builtIn ? 'Clone' : 'Edit'}</span>
                      </button>
                      {!tm.builtIn && (
                        <button
                          type="button"
                          onClick={() => void deleteCustomTeam(tm.id)}
                          className="h-7 w-7 rounded-[var(--radius-sm)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] ml-auto"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-2xl mx-auto rounded-[var(--radius-md)] glass-card p-5 space-y-4 text-xs animate-panel-in">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowTeamForm(false);
                    setEditingTeamId(null);
                  }}
                  className="h-7 px-2.5 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1.5"
                >
                  <ArrowLeft size={12} />
                  <span>Back to Teams</span>
                </button>
                <span className="font-semibold text-[var(--foreground)]">
                  {editingTeamId ? 'Edit Custom Team' : 'Create Custom Team'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[11px] text-[var(--muted-foreground)]">Team Name</label>
                  <input
                    value={teamName}
                    onChange={(ev) => setTeamName(ev.target.value)}
                    placeholder="e.g. Rust Systems Squad"
                    className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[11px] text-[var(--muted-foreground)]">Storage Scope</label>
                  <select
                    value={teamScope}
                    onChange={(ev) => setTeamScope(ev.target.value as 'project' | 'global')}
                    className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  >
                    <option value="project">Project (.axonweft)</option>
                    <option value="global">Global</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] text-[var(--muted-foreground)]">Description</label>
                <input
                  value={teamDesc}
                  onChange={(ev) => setTeamDesc(ev.target.value)}
                  placeholder="What this team specializes in"
                  className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none"
                />
              </div>

              <div className="space-y-2">
                <label className="text-[11px] text-[var(--muted-foreground)]">
                  Team Members ({teamAgentIds.length} selected)
                </label>
                <div className="flex flex-wrap gap-2">
                  {personas.map((p) => {
                    const chosen = teamAgentIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setTeamAgentIds((prev) =>
                            prev.includes(p.id)
                              ? prev.filter((id) => id !== p.id)
                              : [...prev, p.id]
                          )
                        }
                        className={`h-8 px-3 rounded-[var(--radius-sm)] text-xs inline-flex items-center gap-1.5 transition-all ${
                          chosen
                            ? 'glass-neu-tile-active text-[var(--foreground)] font-medium'
                            : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: p.color || '#4ad8ff' }}
                        />
                        <span>{p.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] text-[var(--muted-foreground)]">
                  Shared Team Instructions
                </label>
                <textarea
                  rows={4}
                  value={teamInstructions}
                  onChange={(ev) => setTeamInstructions(ev.target.value)}
                  placeholder="Rules, coding standards, or coordination guidelines followed by every agent in this team..."
                  className="w-full p-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none resize-y"
                />
              </div>

              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  {COLOR_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setTeamColor(c)}
                      style={{ backgroundColor: c }}
                      className={`w-5 h-5 rounded-full transition-transform ${
                        teamColor === c ? 'scale-110 ring-2 ring-white/75' : 'opacity-70'
                      }`}
                    />
                  ))}
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-[var(--muted-foreground)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={teamWorktrees}
                    onChange={(ev) => setTeamWorktrees(ev.target.checked)}
                  />
                  <span>Isolate in Git worktrees</span>
                </label>
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setTeamAdvancedOpen((o) => !o)}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  {teamAdvancedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span>Advanced Options (Default Model &amp; Verify Command)</span>
                </button>
                {teamAdvancedOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
                    <div className="space-y-1.5">
                      <label className="text-[11px] text-[var(--muted-foreground)]">
                        Default AI Model (Optional)
                      </label>
                      <select
                        value={teamModelKey}
                        onChange={(ev) => setTeamModelKey(ev.target.value)}
                        className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                      >
                        <option value="">Inherit per-agent / workspace default</option>
                        {modelOptions.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] text-[var(--muted-foreground)]">
                        Auto-Verify Command (Optional)
                      </label>
                      <input
                        value={teamVerifyCmd}
                        onChange={(ev) => setTeamVerifyCmd(ev.target.value)}
                        placeholder="e.g. npm test"
                        className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowTeamForm(false);
                    setEditingTeamId(null);
                  }}
                  className="h-9 px-4 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!teamName.trim() || teamAgentIds.length === 0}
                  onClick={() => void handleSaveTeam()}
                  className="h-9 px-5 rounded-[var(--radius-sm)] glass-gem text-xs font-medium disabled:opacity-40"
                >
                  {editingTeamId ? 'Save Team Changes' : 'Create Custom Team'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CUSTOM AGENTS (Full-Width Directory OR Dedicated Agent Editor) */}
      {tab === 'agents' && (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-4">
          {!showAgentForm ? (
            <div className="space-y-3.5 max-w-3xl mx-auto">
              <div className="text-xs text-[var(--muted-foreground)]">
                Drag any agent onto Canvas or Chat, or assign it inside a Custom Team.
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                {personas.map((ap) => (
                  <div
                    key={ap.id}
                    draggable
                    onDragStart={(ev) => {
                      ev.dataTransfer.setData(
                        'application/x-axonweft-item',
                        JSON.stringify({ kind: 'agent', id: ap.id, name: ap.name })
                      );
                      ev.dataTransfer.effectAllowed = 'copy';
                    }}
                    className="rounded-[var(--radius-md)] glass-card p-4 space-y-2.5 cursor-grab active:cursor-grabbing"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <GripVertical size={13} className="text-[var(--muted-foreground)] shrink-0" />
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: ap.color || '#4ad8ff' }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--foreground)] truncate">
                            {ap.name}
                          </div>
                          <div className="text-[11.5px] text-[var(--muted-foreground)] truncate mt-0.5">
                            {ap.role}
                            {ap.model ? ` / ${ap.model}` : ''}
                          </div>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-white/[0.06] font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                        {ap.readOnly ? 'read-only' : ap.builtIn ? 'built-in' : (ap.scope ?? 'project')}
                      </span>
                    </div>

                    <p className="text-xs text-foreground/80 line-clamp-2 leading-relaxed">
                      {ap.systemPrompt}
                    </p>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSessionAgent(ap.id);
                          openPanel('chat');
                          showToast(`Selected agent "${ap.name}" in Chat`, 'info');
                        }}
                        className="h-7 px-2.5 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--accent)]"
                      >
                        Use in Chat
                      </button>
                      <button
                        type="button"
                        onClick={() => editAgent(ap)}
                        className="h-7 px-2.5 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1"
                      >
                        <Pencil size={10} />
                        <span>{ap.builtIn ? 'Clone' : 'Edit'}</span>
                      </button>
                      {!ap.builtIn && (
                        <button
                          type="button"
                          onClick={() => void deleteAgentPersona(ap.id)}
                          className="h-7 w-7 rounded-[var(--radius-sm)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] ml-auto"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-2xl mx-auto rounded-[var(--radius-md)] glass-card p-5 space-y-4 text-xs animate-panel-in">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAgentForm(false);
                    setEditingAgentId(null);
                  }}
                  className="h-7 px-2.5 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1.5"
                >
                  <ArrowLeft size={12} />
                  <span>Back to Agents</span>
                </button>
                <span className="font-semibold text-[var(--foreground)]">
                  {editingAgentId ? 'Edit Custom Agent' : 'Create Custom Agent'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[11px] text-[var(--muted-foreground)]">Agent Name</label>
                  <input
                    value={agentName}
                    onChange={(ev) => setAgentName(ev.target.value)}
                    placeholder="e.g. Perf Auditor"
                    className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[11px] text-[var(--muted-foreground)]">Role Title</label>
                  <input
                    value={agentRole}
                    onChange={(ev) => setAgentRole(ev.target.value)}
                    placeholder="e.g. Profiling & Memory"
                    className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] text-[var(--muted-foreground)]">
                  Custom Agent Instructions (System Prompt)
                </label>
                <textarea
                  rows={5}
                  value={agentPrompt}
                  onChange={(ev) => setAgentPrompt(ev.target.value)}
                  placeholder="Exact instructions, constraints, output format, and domain rules for this agent..."
                  className="w-full p-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none resize-y"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[11px] text-[var(--muted-foreground)]">
                    Preferred AI Model
                  </label>
                  <select
                    value={agentModelKey}
                    onChange={(ev) => setAgentModelKey(ev.target.value)}
                    className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                  >
                    <option value="">Workspace default model</option>
                    {modelOptions.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[11px] text-[var(--muted-foreground)]">Storage Scope</label>
                  <select
                    value={agentScope}
                    onChange={(ev) => setAgentScope(ev.target.value as 'project' | 'global')}
                    className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] focus:outline-none"
                  >
                    <option value="project">Project (.axonweft)</option>
                    <option value="global">Global</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  {COLOR_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setAgentColor(c)}
                      style={{ backgroundColor: c }}
                      className={`w-5 h-5 rounded-full transition-transform ${
                        agentColor === c ? 'scale-110 ring-2 ring-white/75' : 'opacity-70'
                      }`}
                    />
                  ))}
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-[var(--muted-foreground)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={agentReadOnly}
                    onChange={(ev) => setAgentReadOnly(ev.target.checked)}
                  />
                  <span>Read-only access</span>
                </label>
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setAgentAdvancedOpen((o) => !o)}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  {agentAdvancedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span>Advanced Guardrails (Allowed Paths &amp; Verify Command)</span>
                </button>
                {agentAdvancedOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
                    <div className="space-y-1.5">
                      <label className="text-[11px] text-[var(--muted-foreground)]">
                        Allowed Paths (Optional globs)
                      </label>
                      <input
                        value={agentAllowedPaths}
                        onChange={(ev) => setAgentAllowedPaths(ev.target.value)}
                        placeholder="src/components/**, src/lib/**"
                        className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] text-[var(--muted-foreground)]">
                        Verify Command (Optional)
                      </label>
                      <input
                        value={agentVerifyCmd}
                        onChange={(ev) => setAgentVerifyCmd(ev.target.value)}
                        placeholder="e.g. cargo test"
                        className="w-full h-9 px-3 rounded-[var(--radius-sm)] glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAgentForm(false);
                    setEditingAgentId(null);
                  }}
                  className="h-9 px-4 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!agentName.trim() || !agentPrompt.trim()}
                  onClick={() => void handleSaveAgent()}
                  className="h-9 px-5 rounded-[var(--radius-sm)] glass-gem text-xs font-medium disabled:opacity-40"
                >
                  {editingAgentId ? 'Save Agent Changes' : 'Create Custom Agent'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
