import { describe, expect, it } from 'vitest';
import {
  CORNER_RADIUS_DEFAULT,
  CURRENT_THEME_VERSION,
  DEFAULT_APPEARANCE,
  MONO_FONT_PRESETS,
  UI_FONT_PRESETS,
} from '../appearance';
import {
  buildCanvasGraphFromSwarmRun,
  buildStageStatusLabel,
} from '../canvasStatus';
import {
  buildMemoryKnowledgeGraph,
  computeEdgeBorderPoints,
  computeMemoryGraphFit,
} from '../memoryGraph';
import {
  CURRENT_LAYOUT_VERSION,
  DEFAULT_COL_WEIGHTS,
  DEFAULT_ROW_WEIGHTS,
  DOCK_ZONES,
  SIDEBAR_PANEL_ORDER,
  useLayoutStore,
} from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { FlowNode, SwarmRun } from '../../types/domain';

describe('Axonweft v0.4.1 workspace upgrades', () => {
  it('enforces 5px default corners and shared Space Grotesk default font for UI and Code/Terminal', () => {
    expect(CORNER_RADIUS_DEFAULT).toBe(5);
    expect(CURRENT_THEME_VERSION).toBe(5);
    expect(DEFAULT_APPEARANCE.cornerRadiusPx).toBe(5);
    expect(DEFAULT_APPEARANCE.uiFont).toBe('space-grotesk');
    expect(DEFAULT_APPEARANCE.monoFont).toBe('space-grotesk');
    expect(UI_FONT_PRESETS).toEqual(MONO_FONT_PRESETS);
  });

  it('uses a 4-zone H-frame dock (Left, Center, Bottom, Right) with permanent Canvas omitted from sidebar rail', () => {
    expect(DOCK_ZONES).toEqual(['left', 'center', 'bottom', 'right']);
    expect(CURRENT_LAYOUT_VERSION).toBe(12);
    expect(useLayoutStore.getState().panels.memory.zone).toBe('center');
    expect(SIDEBAR_PANEL_ORDER).not.toContain('canvas');
    expect(SIDEBAR_PANEL_ORDER).not.toContain('review');
    expect(SIDEBAR_PANEL_ORDER).not.toContain('runs');
    const layout = useLayoutStore.getState();

    layout.applyPreset('grid2x2');
    const s = useLayoutStore.getState();
    expect(s.panels.files).toEqual({ open: true, zone: 'left' });
    expect(s.panels.canvas).toEqual({ open: true, zone: 'center' });
    expect(s.panels.terminal).toEqual({ open: true, zone: 'bottom' });
    expect(s.panels.chat).toEqual({ open: true, zone: 'right' });

    /* Moving a panel updates its H-frame zone cleanly. */
    layout.movePanelToZone('terminal', 'right');
    expect(useLayoutStore.getState().panels.terminal).toEqual({ open: true, zone: 'right' });

    /* Canvas can never be closed; closing all other panels leaves Canvas open. */
    layout.closePanel('canvas');
    expect(useLayoutStore.getState().panels.canvas.open).toBe(true);
    layout.togglePanel('canvas');
    expect(useLayoutStore.getState().panels.canvas.open).toBe(true);

    layout.closePanel('chat');
    layout.closePanel('terminal');
    layout.closePanel('files');
    expect(useLayoutStore.getState().panels.canvas.open).toBe(true);
    expect(useLayoutStore.getState().panels.chat.open).toBe(false);

    /* Supports resizing 3-column and 2-row weights and resetting to balanced H-frame defaults. */
    layout.setColWeights([0.4, 1.8, 0.8]);
    layout.setRowWeights([1.5, 0.5]);
    expect(useLayoutStore.getState().colWeights).toEqual([0.4, 1.8, 0.8]);
    expect(useLayoutStore.getState().rowWeights).toEqual([1.5, 0.5]);
    layout.resetGridWeights();
    expect(useLayoutStore.getState().colWeights).toEqual(DEFAULT_COL_WEIGHTS);
    expect(useLayoutStore.getState().rowWeights).toEqual(DEFAULT_ROW_WEIGHTS);
  });

  it('supports closing a folder back to the Start Screen', () => {
    useWorkspaceStore.setState({
      rootPath: 'C:\\demo\\repo',
      folderName: 'repo',
      trusted: true,
    });
    expect(useWorkspaceStore.getState().rootPath).toBe('C:\\demo\\repo');
    useWorkspaceStore.getState().closeWorkspaceFolder();
    expect(useWorkspaceStore.getState().rootPath).toBeNull();
    expect(useWorkspaceStore.getState().folderName).toBe('');
  });

  it('enforces exclusive single-target selection (Model, Custom Agent, or Custom Team) in Chat', () => {
    const store = useWorkspaceStore.getState();
    store.clearSessionAgentsAndTeams();

    store.setActiveSessionAgent('architect');
    let sess = useWorkspaceStore
      .getState()
      .chatSessions.find((s) => s.id === useWorkspaceStore.getState().activeChatSessionId);
    expect(sess?.activeAgentId).toBe('architect');
    expect(sess?.activeTeamId).toBeNull();

    /* Selecting a Custom Team replaces any active Agent cleanly. */
    store.setActiveSessionTeam('feature-team');
    sess = useWorkspaceStore
      .getState()
      .chatSessions.find((s) => s.id === useWorkspaceStore.getState().activeChatSessionId);
    expect(sess?.activeTeamId).toBe('feature-team');
    expect(sess?.activeAgentId).toBeNull();

    /* Selecting a direct Model clears both Agent and Team cleanly. */
    store.clearSessionAgentsAndTeams();
    sess = useWorkspaceStore
      .getState()
      .chatSessions.find((s) => s.id === useWorkspaceStore.getState().activeChatSessionId);
    expect(sess?.activeAgentId).toBeNull();
    expect(sess?.activeTeamId).toBeNull();
    expect(sess?.selectedAgentIds).toEqual([]);
    expect(sess?.selectedTeamIds).toEqual([]);
  });

  it('stores and resolves interactive quota limit prompts cleanly', async () => {
    const store = useWorkspaceStore.getState();
    store.setQuotaLimitPrompt({
      requestId: 'quota-test-1',
      source: 'canvas',
      agentName: 'Backend Builder',
      nodeId: 'node-1',
      nodeTitle: 'Build API',
      provider: 'claude',
      model: 'claude-sonnet-5-5',
      detail: '5-hour limit reached',
      resetsAt: '23:00',
      handoffSummary: 'Completed routes',
      touchedFiles: ['src/api.ts'],
    });
    expect(useWorkspaceStore.getState().quotaLimitPrompt?.requestId).toBe('quota-test-1');

    await store.resolveQuotaLimitPrompt({
      requestId: 'quota-test-1',
      action: 'continue',
      provider: 'codex',
      model: 'gpt-6.3-astra',
      applyToRestOfRun: true,
      steeringNote: 'Finish unit tests',
    });
    expect(useWorkspaceStore.getState().quotaLimitPrompt).toBeNull();
  });

  it('toggles the share-space Workspace Drawer from layoutStore', () => {
    const layout = useLayoutStore.getState();
    layout.setWorkspaceDrawerOpen(false);
    expect(useLayoutStore.getState().workspaceDrawerOpen).toBe(false);

    layout.toggleWorkspaceDrawer();
    expect(useLayoutStore.getState().workspaceDrawerOpen).toBe(true);

    layout.toggleWorkspaceDrawer();
    expect(useLayoutStore.getState().workspaceDrawerOpen).toBe(false);
  });

  it('builds concrete Canvas stage status labels without vague pending strings', () => {
    const makeNode = (id: string, runState: FlowNode['runState']): FlowNode => ({
      id,
      type: 'node',
      title: `Stage ${id}`,
      tag: 'CODE',
      contract: 'Implement stage',
      x: 0,
      y: 0,
      runState,
    });

    const ready = buildStageStatusLabel({
      nodes: [makeNode('1', 'idle'), makeNode('2', 'idle')],
      lintErrorCount: 0,
      isRunning: false,
    });
    expect(ready).toBe('2 stages ready');

    const running = buildStageStatusLabel({
      nodes: [makeNode('1', 'running'), makeNode('2', 'queued'), makeNode('3', 'idle')],
      lintErrorCount: 0,
      isRunning: true,
    });
    expect(running).toBe('1 running, 2 nodes queued');

    const issues = buildStageStatusLabel({
      nodes: [makeNode('1', 'idle')],
      lintErrorCount: 2,
      isRunning: false,
    });
    expect(issues).toBe('2 issues to fix');

    const failed = buildStageStatusLabel({
      nodes: [makeNode('1', 'verified'), makeNode('2', 'failed')],
      lintErrorCount: 0,
      isRunning: false,
    });
    expect(failed).toBe('1 failed, 1/2 verified');

    const allVerified = buildStageStatusLabel({
      nodes: [makeNode('1', 'verified'), makeNode('2', 'verified')],
      lintErrorCount: 0,
      isRunning: false,
    });
    expect(allVerified).toBe('All 2 stages verified');

    for (const label of [ready, running, issues, failed, allVerified]) {
      expect(label.toLowerCase()).not.toContain('pending');
    }
  });

  it('stamps runtime provider and model onto streamingTurn segments and activity steps', () => {
    const store = useWorkspaceStore.getState();
    useWorkspaceStore.setState({
      streamingTurn: {
        provider: 'claude',
        model: 'claude-haiku-5-5',
        text: '',
        thinkingText: '',
        steps: [],
        segments: [],
        pendingDiff: null,
        startedAtMs: Date.now(),
        statusLabel: 'Starting...',
      },
    });

    store.handleAgentEvent({
      type: 'sessionInit',
      provider: 'claude',
      sessionId: 'cli-sess-1',
      model: 'claude-sonnet-5-5',
    });
    store.handleAgentEvent({
      type: 'reasoningDelta',
      provider: 'claude',
      text: 'Inspecting module boundaries',
    });
    store.handleAgentEvent({
      type: 'toolCall',
      provider: 'claude',
      callId: 'call-1',
      tool: 'Read',
      target: 'src/App.tsx',
      input: { path: 'src/App.tsx' },
    });

    const turn = useWorkspaceStore.getState().streamingTurn;
    expect(turn?.model).toBe('claude-sonnet-5-5');
    expect(turn?.steps[0]?.provider).toBe('claude');
    expect(turn?.steps[0]?.model).toBe('claude-sonnet-5-5');
    const thoughtSeg = turn?.segments.find((s) => s.kind === 'thought');
    const toolsSeg = turn?.segments.find((s) => s.kind === 'tools');
    expect(thoughtSeg?.kind === 'thought' ? thoughtSeg.model : null).toBe('claude-sonnet-5-5');
    expect(toolsSeg?.kind === 'tools' ? toolsSeg.model : null).toBe('claude-sonnet-5-5');
  });

  it('maps a live Team SwarmRun onto a connected multi-column Canvas workflow graph', () => {
    const now = new Date().toISOString();
    const run: SwarmRun = {
      id: 'swarm-unit-1',
      title: 'Auth Overhaul',
      goal: 'Ship token rotation with tests',
      presetId: 'feature-team',
      status: 'running',
      useWorktrees: true,
      coordinatorProvider: 'claude',
      coordinatorModel: 'claude-sonnet-5-5',
      tasks: [
        {
          id: 't1',
          title: 'Plan schema',
          description: 'Design auth tables',
          personaId: 'architect',
          workerName: 'Architect',
          status: 'done',
          provider: 'claude',
          model: 'claude-opus-5-5',
          paused: false,
          steeringQueue: [],
          outputSummary: 'Schema complete',
          touchedFiles: ['src/schema.ts'],
          diffStat: '+20',
          tokensUsed: 1200,
          durationMs: 2500,
          startedAt: now,
          updatedAt: now,
        },
        {
          id: 't2',
          title: 'Build API',
          description: 'Implement endpoints',
          personaId: 'backend',
          workerName: 'Backend Builder',
          status: 'running',
          provider: 'codex',
          model: 'gpt-6.3-astra',
          paused: false,
          steeringQueue: [],
          outputSummary: 'Writing handlers',
          touchedFiles: ['src/api.rs'],
          diffStat: '+85',
          tokensUsed: 3400,
          durationMs: 4000,
          startedAt: now,
          updatedAt: now,
        },
        {
          id: 't3',
          title: 'Verify tests',
          description: 'Run test suite',
          personaId: 'qa',
          workerName: 'QA Tester',
          status: 'queued',
          provider: 'local_ai',
          model: 'gemma-4-E2B-it-Q8_0',
          paused: false,
          steeringQueue: [],
          outputSummary: '',
          touchedFiles: [],
          diffStat: '',
          tokensUsed: 0,
          durationMs: 0,
          startedAt: now,
          updatedAt: now,
        },
      ],
      messages: [],
      mergeSummary: null,
      createdAt: now,
      updatedAt: now,
    };

    const graph = buildCanvasGraphFromSwarmRun(run, []);
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges.length).toBeGreaterThanOrEqual(2);
    expect(graph.nodes.find((n) => n.id === 'team-node-t1')?.runState).toBe('verified');
    expect(graph.nodes.find((n) => n.id === 'team-node-t2')?.runState).toBe('running');
    expect(graph.nodes.find((n) => n.id === 'team-node-t3')?.runState).toBe('queued');

    useWorkspaceStore.getState().syncSwarmRunToCanvas(run, true);
    const wf = useWorkspaceStore.getState().workflows.find((w) => w.id === 'wf-team-swarm-unit-1');
    expect(wf).toBeDefined();
    expect(useWorkspaceStore.getState().activeWorkflowId).toBe('wf-team-swarm-unit-1');
  });

  it('builds a connected Memory Knowledge Graph linking decisions, facts, models, agents, and files', () => {
    const now = new Date().toISOString();
    const graph = buildMemoryKnowledgeGraph({
      folderName: 'axonweft',
      memory: {
        schemaVersion: '1.0',
        overview: 'Multi-CLI visual agent orchestrator',
        conventions: ['Use Space Grotesk'],
        tasks: [
          { id: 't1', title: 'Add nonce guard', status: 'done', ownerModel: 'claude-opus-5-5', updatedAt: now },
        ],
        decisions: [
          {
            id: 'd1',
            summary: 'Hash refresh tokens in src-tauri/src/auth.rs',
            rationale: 'Prevent replay',
            authorModel: 'claude / claude-opus-5-5',
            linkedFiles: ['src-tauri/src/auth.rs', 'docs/auth-flow-diagram.svg'],
            timestamp: now,
          },
        ],
        taggedFiles: ['src/assets/axonweft-icon.png'],
        recentTurns: [
          {
            id: 'rt1',
            timestamp: now,
            sessionTitle: 'Auth',
            provider: 'codex',
            model: 'gpt-6.3-astra',
            role: 'coder',
            summary: 'Implemented auth handler',
            touchedFiles: ['src-tauri/src/auth.rs', 'docs/auth-flow-diagram.svg'],
          },
        ],
        updatedAt: now,
      },
      pinnedFacts: [
        {
          id: 'f1',
          statement: 'Validate rotation nonce before writes',
          category: 'security',
          linkedFiles: ['src-tauri/src/auth.rs'],
          fileHashes: {},
          stale: false,
          staleReason: null,
          createdAt: now,
          author: 'architect',
        },
      ],
      pinnedDocs: [],
      agentPersonas: [
        {
          id: 'architect',
          name: 'Architect',
          role: 'Plan',
          color: '#4ad8ff',
          description: 'Plans architecture',
          systemPrompt: 'Plan edits',
          providerId: 'claude',
          model: 'claude-opus-5-5',
          readOnly: true,
          builtIn: false,
          allowedPaths: [],
          pinnedSkills: [],
        },
      ],
    });

    const hub = graph.nodes.find((n) => n.kind === 'hub');
    const decision = graph.nodes.find((n) => n.kind === 'decision');
    const fact = graph.nodes.find((n) => n.kind === 'fact');
    const model = graph.nodes.find((n) => n.kind === 'model' && n.label === 'claude-opus-5-5');
    const agent = graph.nodes.find((n) => n.kind === 'agent' && n.label === 'Architect');
    const codeFile = graph.nodes.find((n) => n.kind === 'file' && n.label === 'auth.rs');
    const diagramImg = graph.nodes.find((n) => n.kind === 'file' && n.label === 'auth-flow-diagram.svg');
    const iconImg = graph.nodes.find((n) => n.kind === 'file' && n.label === 'axonweft-icon.png');

    expect(hub?.isMemory).toBe(true);
    expect(decision?.isMemory).toBe(true);
    expect(decision?.fullTitle).toBe('Hash refresh tokens in src-tauri/src/auth.rs');
    expect(fact?.isMemory).toBe(true);
    expect(fact?.fullTitle).toBe('Validate rotation nonce before writes');
    expect(model?.isMemory).toBe(false);
    expect(agent?.isMemory).toBe(false);
    expect(codeFile?.isMemory).toBe(false);
    expect(codeFile?.meta?.fileKind).toBe('text');
    expect(diagramImg?.meta?.fileKind).toBe('image');
    expect(iconImg?.meta?.fileKind).toBe('image');

    // Verify full edit provenance records both Codex (edited) and Claude (decided)
    expect(codeFile?.meta?.editors?.some((e) => e.providerId === 'codex' && e.action === 'edited')).toBe(true);
    expect(codeFile?.meta?.editors?.some((e) => e.providerId === 'claude' && e.action === 'decided')).toBe(true);
    expect(codeFile?.meta?.editors?.some((e) => e.kind === 'agent' && e.label === 'Architect')).toBe(true);
    expect(graph.edges.length).toBeGreaterThanOrEqual(8);

    // Guarantee zero AABB overlaps between any pair of cards
    for (let i = 0; i < graph.nodes.length; i++) {
      for (let j = i + 1; j < graph.nodes.length; j++) {
        const a = graph.nodes[i];
        const b = graph.nodes[j];
        const overlapsX = Math.abs(a.x - b.x) < (a.width + b.width) / 2;
        const overlapsY = Math.abs(a.y - b.y) < (a.height + b.height) / 2;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }

    const fit = computeMemoryGraphFit(graph.nodes, 900, 620);
    expect(fit.zoom).toBeGreaterThanOrEqual(0.36);
    expect(fit.zoom).toBeLessThanOrEqual(1.05);
    expect(Number.isFinite(fit.panX)).toBe(true);
    expect(Number.isFinite(fit.panY)).toBe(true);

    if (model && codeFile) {
      const borderPts = computeEdgeBorderPoints(model, codeFile);
      expect(Number.isFinite(borderPts.x1)).toBe(true);
      expect(Number.isFinite(borderPts.y2)).toBe(true);
      expect(Number.isFinite(borderPts.mx)).toBe(true);
    }

    useWorkspaceStore.getState().openSettings('shortcuts');
    expect(useWorkspaceStore.getState().settingsTab).toBe('shortcuts');
    useWorkspaceStore.getState().closeSettings();
  });
});
