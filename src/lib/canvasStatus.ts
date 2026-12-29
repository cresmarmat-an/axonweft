import type {
  AgentPersona,
  FlowEdge,
  FlowGraph,
  FlowNode,
  NodeManifestEntry,
  NodeRunState,
  RunManifest,
  SwarmRun,
  SwarmTask,
} from '../types/domain';

export interface StageStatusSummary {
  label: string;
  tone: 'error' | 'warning' | 'running' | 'success' | 'neutral';
  total: number;
  verified: number;
  running: number;
  queued: number;
  failed: number;
}

/*
    Build a human-specific DAG execution readiness/progress label for the
    Canvas status bar. Never falls back to vague labels like 'pending' or
    raw hex hashes.
*/
export function buildStageStatusSummary(params: {
  nodes: FlowNode[];
  lintErrorCount: number;
  isRunning: boolean;
}): StageStatusSummary {
  const { nodes, lintErrorCount, isRunning } = params;
  const total = nodes.length;
  const running = nodes.filter((n) => n.runState === 'running').length;
  const verified = nodes.filter((n) => n.runState === 'verified').length;
  const failed = nodes.filter((n) => n.runState === 'failed').length;
  const explicitlyQueued = nodes.filter((n) => n.runState === 'queued').length;
  const waitingApproval = nodes.filter((n) => n.runState === 'waiting_approval').length;
  const remainingDuringRun = nodes.filter(
    (n) => n.runState === 'queued' || n.runState === 'idle'
  ).length;

  if (lintErrorCount > 0) {
    return {
      label: `${lintErrorCount} ${lintErrorCount === 1 ? 'issue' : 'issues'} to fix`,
      tone: 'error',
      total,
      verified,
      running,
      queued: explicitlyQueued,
      failed,
    };
  }

  if (total === 0) {
    return {
      label: '0 stages',
      tone: 'neutral',
      total: 0,
      verified: 0,
      running: 0,
      queued: 0,
      failed: 0,
    };
  }

  if (waitingApproval > 0) {
    return {
      label: `${waitingApproval} awaiting approval`,
      tone: 'warning',
      total,
      verified,
      running,
      queued: remainingDuringRun,
      failed,
    };
  }

  if (isRunning) {
    const lead = running > 0 ? `${running} running` : `${verified}/${total} verified`;
    const tail =
      remainingDuringRun > 0
        ? `, ${remainingDuringRun} ${remainingDuringRun === 1 ? 'node' : 'nodes'} queued`
        : '';
    return {
      label: `${lead}${tail}`,
      tone: 'running',
      total,
      verified,
      running,
      queued: remainingDuringRun,
      failed,
    };
  }

  if (failed > 0) {
    return {
      label: `${failed} failed, ${verified}/${total} verified`,
      tone: 'error',
      total,
      verified,
      running,
      queued: explicitlyQueued,
      failed,
    };
  }

  if (explicitlyQueued > 0 && verified > 0) {
    return {
      label: `${verified}/${total} verified, ${explicitlyQueued} ${explicitlyQueued === 1 ? 'node' : 'nodes'} queued`,
      tone: 'warning',
      total,
      verified,
      running,
      queued: explicitlyQueued,
      failed,
    };
  }

  if (explicitlyQueued > 0) {
    return {
      label: `${explicitlyQueued} ${explicitlyQueued === 1 ? 'node' : 'nodes'} queued`,
      tone: 'warning',
      total,
      verified,
      running,
      queued: explicitlyQueued,
      failed,
    };
  }

  if (verified === total) {
    return {
      label: `All ${total} ${total === 1 ? 'stage' : 'stages'} verified`,
      tone: 'success',
      total,
      verified,
      running,
      queued: 0,
      failed: 0,
    };
  }

  if (verified > 0) {
    const remaining = total - verified;
    return {
      label: `${verified}/${total} verified, ${remaining} ${remaining === 1 ? 'stage' : 'stages'} ready`,
      tone: 'neutral',
      total,
      verified,
      running,
      queued: 0,
      failed: 0,
    };
  }

  return {
    label: `${total} ${total === 1 ? 'stage' : 'stages'} ready`,
    tone: 'neutral',
    total,
    verified: 0,
    running: 0,
    queued: 0,
    failed: 0,
  };
}

export function buildStageStatusLabel(params: {
  nodes: FlowNode[];
  lintErrorCount: number;
  isRunning: boolean;
}): string {
  return buildStageStatusSummary(params).label;
}

function mapSwarmStatusToRunState(task: SwarmTask): NodeRunState {
  if (task.paused) return 'canceled';
  const s = (task.status || '').toLowerCase();
  if (s === 'done' || s === 'completed' || s === 'verified') return 'verified';
  if (s === 'running') return 'running';
  if (s === 'failed' || s === 'error') return 'failed';
  if (s === 'canceled' || s === 'cancelled') return 'canceled';
  return 'queued';
}

function classifySwarmTier(task: SwarmTask, persona?: AgentPersona | null): 0 | 1 | 2 {
  const hay = `${task.personaId} ${task.workerName} ${persona?.role ?? ''}`.toLowerCase();
  if (/(architect|plan|lead|design|spec|coord)/.test(hay)) return 0;
  if (/(qa|test|verify|security|audit|review|critic)/.test(hay)) return 2;
  return 1;
}

/*
    Convert a live SwarmRun into a multi-column Canvas FlowGraph so launching
    a Custom Team from Chat or Teams immediately visualizes its real-time
    agent topology on the permanent Canvas.
*/
export function buildCanvasGraphFromSwarmRun(
  run: SwarmRun,
  personas: AgentPersona[]
): FlowGraph {
  const personaMap = new Map(personas.map((p) => [p.id, p]));
  const buckets: [SwarmTask[], SwarmTask[], SwarmTask[]] = [[], [], []];

  for (const task of run.tasks) {
    const persona = personaMap.get(task.personaId);
    const tier = classifySwarmTier(task, persona);
    buckets[tier].push(task);
  }

  const nonEmptyTiers = buckets.filter((b) => b.length > 0);
  const nodes: FlowNode[] = [];
  const tierNodeIds: string[][] = [];

  nonEmptyTiers.forEach((tierTasks, colIdx) => {
    const x = 64 + colIdx * 340;
    const ids: string[] = [];
    const totalHeight = (tierTasks.length - 1) * 188;
    const startY = Math.max(48, Math.round(220 - totalHeight / 2));

    tierTasks.forEach((task, rowIdx) => {
      const persona = personaMap.get(task.personaId);
      const nodeId = `team-node-${task.id}`;
      ids.push(nodeId);
      const isFirstCol = colIdx === 0;
      const isLastCol = colIdx === nonEmptyTiers.length - 1;

      nodes.push({
        id: nodeId,
        type: colIdx === 0 ? 'trigger' : isLastCol && nonEmptyTiers.length > 1 ? 'constraint' : 'node',
        title: task.workerName || task.title,
        tag: (persona?.role ?? task.personaId ?? 'AGENT')
          .split(/[\s&/]+/)[0]
          .toUpperCase()
          .slice(0, 10),
        contract: task.description || run.goal,
        x,
        y: startY + rowIdx * 188,
        inputs: isFirstCol ? [] : [{ id: 'in', label: 'Handoff', artifactType: 'handoff' }],
        outputs: isLastCol
          ? [{ id: 'out', label: 'Result', artifactType: 'diff' }]
          : [{ id: 'out', label: colIdx === 0 ? 'Plan' : 'Diff', artifactType: colIdx === 0 ? 'plan' : 'diff' }],
        files: task.touchedFiles ?? [],
        accentColor: persona?.color ?? '#4ad8ff',
        provider: task.provider || null,
        model: task.model || null,
        agentId: task.personaId || null,
        teamId: run.presetId ?? null,
        executionKind: 'ai',
        runState: mapSwarmStatusToRunState(task),
      });
    });

    tierNodeIds.push(ids);
  });

  const edges: FlowEdge[] = [];
  for (let colIdx = 0; colIdx < tierNodeIds.length - 1; colIdx++) {
    const sources = tierNodeIds[colIdx];
    const targets = tierNodeIds[colIdx + 1];
    for (const src of sources) {
      for (const tgt of targets) {
        edges.push({
          id: `team-edge-${src}-${tgt}`,
          source: src,
          sourcePort: 'out',
          target: tgt,
          targetPort: 'in',
        });
      }
    }
  }

  return {
    schemaVersion: '1.0',
    nodes,
    edges,
    frames: [],
    variables: [],
  };
}

export function buildManifestFromSwarmRun(run: SwarmRun): RunManifest {
  const nodes: NodeManifestEntry[] = run.tasks.map((task) => ({
    nodeId: `team-node-${task.id}`,
    title: task.workerName || task.title,
    executionKind: 'ai',
    provider: task.provider || run.coordinatorProvider,
    model: task.model || run.coordinatorModel,
    status: mapSwarmStatusToRunState(task),
    durationMs: task.durationMs ?? 0,
    estimatedTokens: task.tokensUsed ?? 0,
    estimatedCostUsd: 0,
    touchedFiles: task.touchedFiles ?? [],
    outputExcerpt: task.outputSummary || task.description,
    guardrailViolations: [],
  }));

  const totalDurationMs = nodes.reduce((acc, n) => acc + n.durationMs, 0);
  const totalEstimatedTokens = nodes.reduce((acc, n) => acc + n.estimatedTokens, 0);

  return {
    runId: `swarm-${run.id}`,
    workflowId: `wf-team-${run.id}`,
    workflowName: `Team: ${run.title}`,
    startedAt: run.createdAt,
    completedAt: run.updatedAt,
    specHash: `team:${run.id}`,
    status: run.status,
    totalDurationMs,
    totalEstimatedTokens,
    totalEstimatedCostUsd: 0,
    nodes,
    manifestSha256: `team-${run.id}`,
  };
}
