import { describe, expect, it } from 'vitest';
import {
  buildMemoryKnowledgeGraph,
  computeCardAttachedPopoverPosition,
  resolveExpandedCardLayout,
  type MemoryGraphNode,
} from '../memoryGraph';
import {
  normalizeWorkspaceKey,
  reconcileRestoredWorkspaceState,
} from '../sessionPersistence';
import { computeResponsiveDockLayout } from '../dockLayout';
import { computeDockSkeletonLayout } from '../../components/ui/WorkspaceSkeleton';
import type { ChatSession, FileEntry, PanelId, ProjectMemory, WorkflowCanvas } from '../../types/domain';
import type { PanelPlacement } from '../../store/layoutStore';

describe('Axonweft v0.4.2 dynamic memory graph and asset support', () => {
  it('attaches the selected node inspector to the right by default and flips left near the right edge', () => {
    const rightPos = computeCardAttachedPopoverPosition({
      nodeX: 0,
      nodeY: 0,
      nodeWidth: 174,
      nodeHeight: 58,
      zoom: 1,
      panX: 0,
      panY: 0,
      viewportWidth: 1000,
      viewportHeight: 640,
      popoverWidth: 336,
      popoverHeight: 260,
    });
    expect(rightPos.placement).toBe('right');
    expect(rightPos.left).toBe(500 + 87 + 14);
    expect(rightPos.top).toBeGreaterThanOrEqual(12);

    const leftFlip = computeCardAttachedPopoverPosition({
      nodeX: 360,
      nodeY: 0,
      nodeWidth: 174,
      nodeHeight: 58,
      zoom: 1,
      panX: 0,
      panY: 0,
      viewportWidth: 1000,
      viewportHeight: 640,
      popoverWidth: 336,
      popoverHeight: 260,
    });
    expect(leftFlip.placement).toBe('left');
    expect(leftFlip.left).toBe(500 + 360 - 87 - 14 - 336);
  });

  it('keeps the card-attached inspector clear of an open left list drawer and clamps to viewport', () => {
    const pos = computeCardAttachedPopoverPosition({
      nodeX: -240,
      nodeY: -240,
      nodeWidth: 174,
      nodeHeight: 58,
      zoom: 1,
      panX: 0,
      panY: 0,
      viewportWidth: 820,
      viewportHeight: 500,
      popoverWidth: 336,
      popoverHeight: 280,
      leftObstruction: 324,
    });
    expect(pos.left).toBeGreaterThanOrEqual(336);
    expect(pos.top).toBeGreaterThanOrEqual(12);
    expect(pos.left + 336).toBeLessThanOrEqual(820 - 12);
    expect(pos.top + 280).toBeLessThanOrEqual(500 - 12);
  });

  it('builds graph cards for arbitrary file types including pdf, video, csv, archive, image, and code', () => {
    const memory: ProjectMemory = {
      schemaVersion: '2',
      overview: 'Multi-modal engineering repo',
      conventions: [],
      tasks: [],
      decisions: [
        {
          id: 'd-assets',
          summary: 'Track design spec PDF and benchmark CSV in Memory',
          rationale: 'Keep non-code artifacts searchable alongside source files',
          authorModel: 'gpt-6.3-astra',
          linkedFiles: ['docs/spec.pdf', 'data/benchmarks.csv'],
          timestamp: '2026-12-30T00:00:00Z',
        },
      ],
      recentTurns: [],
      taggedFiles: [
        'media/walkthrough.mp4',
        'assets/bundle.zip',
        'assets/banner.png',
        'src/main.rs',
      ],
      updatedAt: '2026-12-30T00:00:00Z',
    };

    const g = buildMemoryKnowledgeGraph({
      folderName: 'demo-repo',
      memory,
      pinnedFacts: [],
      pinnedDocs: [],
    });

    const filePaths = g.nodes
      .filter((n) => n.kind === 'file')
      .map((n) => n.meta?.filePath);

    expect(filePaths).toEqual(
      expect.arrayContaining([
        'docs/spec.pdf',
        'data/benchmarks.csv',
        'media/walkthrough.mp4',
        'assets/bundle.zip',
        'assets/banner.png',
        'src/main.rs',
      ])
    );

    const pdfNode = g.nodes.find((n) => n.meta?.filePath === 'docs/spec.pdf');
    expect(pdfNode?.meta?.fileKind).toBe('pdf');
    expect(pdfNode?.meta?.fileExt).toBe('pdf');

    const videoNode = g.nodes.find((n) => n.meta?.filePath === 'media/walkthrough.mp4');
    expect(videoNode?.meta?.fileKind).toBe('video');

    const imgNode = g.nodes.find((n) => n.meta?.filePath === 'assets/banner.png');
    expect(imgNode?.meta?.fileKind).toBe('image');
    expect(imgNode?.height).toBeGreaterThan(80);
  });

  it('expands a card inline while keeping it anchored and pushing tight neighbors clear without overlap', () => {
    const baseNodes: MemoryGraphNode[] = [
      {
        id: 'center',
        kind: 'turn',
        label: 'Workflow run',
        fullTitle: 'Workflow run (6 nodes)',
        subtitle: 'antigravity',
        detail: 'Detailed summary',
        color: '#94a3b8',
        x: 0,
        y: 0,
        width: 176,
        height: 60,
        radius: 20,
        degree: 4,
        isMemory: true,
      },
      {
        id: 'right',
        kind: 'file',
        label: 'index.html',
        fullTitle: 'index.html',
        subtitle: 'Edited',
        detail: 'index.html',
        color: '#38bdf8',
        x: 196,
        y: 0,
        width: 176,
        height: 60,
        radius: 20,
        degree: 1,
        isMemory: false,
      },
      {
        id: 'bottom',
        kind: 'file',
        label: 'styles.css',
        fullTitle: 'styles.css',
        subtitle: 'Edited',
        detail: 'styles.css',
        color: '#38bdf8',
        x: 10,
        y: 84,
        width: 176,
        height: 60,
        radius: 20,
        degree: 1,
        isMemory: false,
      },
      {
        id: 'top',
        kind: 'model',
        label: 'gemini-4-neon',
        fullTitle: 'gemini-4-neon',
        subtitle: 'antigravity',
        detail: 'model',
        color: '#60a5fa',
        x: -10,
        y: -82,
        width: 176,
        height: 60,
        radius: 20,
        degree: 1,
        isMemory: false,
      },
    ];

    const expanded = resolveExpandedCardLayout(baseNodes, 'center', {
      width: 304,
      height: 310,
    });

    const center = expanded.find((n) => n.id === 'center')!;
    expect(center.x).toBe(0);
    expect(center.y).toBe(0);
    expect(center.width).toBe(304);
    expect(center.height).toBe(310);

    // Every pair of nodes must have zero AABB overlap after expansion
    for (let i = 0; i < expanded.length; i++) {
      for (let j = i + 1; j < expanded.length; j++) {
        const a = expanded[i];
        const b = expanded[j];
        const overlapX = (a.width + b.width) / 2 - Math.abs(b.x - a.x);
        const overlapY = (a.height + b.height) / 2 - Math.abs(b.y - a.y);
        expect(overlapX > 0 && overlapY > 0).toBe(false);
      }
    }

    // Collapsing returns the original base node list untouched
    const collapsed = resolveExpandedCardLayout(baseNodes, null, null);
    expect(collapsed).toBe(baseNodes);
    expect(baseNodes[1].x).toBe(196);
    expect(baseNodes[2].y).toBe(84);
  });

  it('computes H-frame dock skeleton tracks matching active zones, canvas fallback, and maximized mode', () => {
    const panels: Record<PanelId, PanelPlacement> = {
      canvas: { open: true, zone: 'center' },
      chat: { open: true, zone: 'right' },
      swarm: { open: false, zone: 'right' },
      files: { open: true, zone: 'left' },
      editor: { open: false, zone: 'center' },
      terminal: { open: true, zone: 'bottom' },
      browser: { open: false, zone: 'right' },
      memory: { open: false, zone: 'center' },
      inspector: { open: false, zone: 'right' },
      spec: { open: false, zone: 'right' },
    };

    const hFrame = computeDockSkeletonLayout({
      panels,
      activeZoneTab: { left: 'files', center: 'canvas', bottom: 'terminal', right: 'chat' },
      colWeights: [0.6, 1.5, 0.9],
      rowWeights: [1.4, 0.6],
      maximizedPanel: null,
    });
    expect(hFrame.slots.map((s) => `${s.zone}:${s.activePanel}`)).toEqual([
      'left:files',
      'center:canvas',
      'bottom:terminal',
      'right:chat',
    ]);
    expect(hFrame.gridTemplateColumns.split('minmax(').length - 1).toBe(3);
    expect(hFrame.gridTemplateRows.split('minmax(').length - 1).toBe(2);

    const maximized = computeDockSkeletonLayout({
      panels,
      activeZoneTab: { left: 'files', center: 'canvas', bottom: 'terminal', right: 'chat' },
      colWeights: [0.6, 1.5, 0.9],
      rowWeights: [1.4, 0.6],
      maximizedPanel: 'chat',
    });
    expect(maximized.slots).toHaveLength(1);
    expect(maximized.slots[0].activePanel).toBe('chat');
    expect(maximized.gridTemplateColumns).toBe('minmax(0, 1fr)');
    expect(maximized.gridTemplateRows).toBe('minmax(0, 1fr)');

    const allClosed: Record<PanelId, PanelPlacement> = {
      ...panels,
      canvas: { open: false, zone: 'center' },
      chat: { open: false, zone: 'right' },
      files: { open: false, zone: 'left' },
      terminal: { open: false, zone: 'bottom' },
    };
    const fallback = computeDockSkeletonLayout({
      panels: allClosed,
      activeZoneTab: { left: null, center: null, bottom: null, right: null },
      colWeights: [0.6, 1.5, 0.9],
      rowWeights: [1.4, 0.6],
      maximizedPanel: null,
    });
    expect(fallback.slots).toHaveLength(1);
    expect(fallback.slots[0].activePanel).toBe('canvas');

    // Medium split width folds 3 columns into 2 spacious columns without mutating saved layout
    const medium = computeResponsiveDockLayout({
      panels,
      activeZoneTab: { left: 'files', center: 'canvas', bottom: 'terminal', right: 'chat' },
      colWeights: [0.6, 1.5, 0.9],
      rowWeights: [1.4, 0.6],
      maximizedPanel: null,
      focusedPanel: 'files',
      stageWidth: 700,
      stageHeight: 800,
    });
    expect(medium.mode).toBe('medium');
    expect(medium.gridTemplateColumns.split('minmax(').length - 1).toBe(2);
    const sideSlot = medium.slots.find((s) => s.zone === 'right');
    expect(sideSlot?.panelIds).toEqual(['chat', 'files']);
    expect(sideSlot?.activePanel).toBe('files');

    // Narrow portrait window (372px stage width) folds into 1 full-width tabbed slot
    const compact = computeResponsiveDockLayout({
      panels,
      activeZoneTab: { left: 'files', center: 'canvas', bottom: 'terminal', right: 'chat' },
      colWeights: [0.6, 1.5, 0.9],
      rowWeights: [1.4, 0.6],
      maximizedPanel: null,
      focusedPanel: 'chat',
      stageWidth: 372,
      stageHeight: 800,
    });
    expect(compact.mode).toBe('compact');
    expect(compact.slots).toHaveLength(1);
    expect(compact.gridTemplateColumns).toBe('minmax(0, 1fr)');
    expect(compact.gridTemplateRows).toBe('minmax(0, 1fr)');
    expect(compact.slots[0].panelIds).toEqual(['canvas', 'chat', 'files', 'terminal']);
    expect(compact.slots[0].activePanel).toBe('chat');

    // Vertically short window merges bottom split into center tabs
    const shortWin = computeResponsiveDockLayout({
      panels,
      activeZoneTab: { left: 'files', center: 'canvas', bottom: 'terminal', right: 'chat' },
      colWeights: [0.6, 1.5, 0.9],
      rowWeights: [1.4, 0.6],
      maximizedPanel: null,
      focusedPanel: 'terminal',
      stageWidth: 1120,
      stageHeight: 360,
    });
    expect(shortWin.hasMiddleSplit).toBe(false);
    expect(shortWin.gridTemplateRows).toBe('minmax(0, 1fr)');
    const centerMerged = shortWin.slots.find((s) => s.zone === 'center');
    expect(centerMerged?.panelIds).toEqual(['canvas', 'terminal']);
    expect(centerMerged?.activePanel).toBe('terminal');
  });

  it('reconciles saved workspace activity and drops deleted files or stale sessions safely', () => {
    expect(normalizeWorkspaceKey('C:\\Work\\Axonweft\\')).toBe('c:/work/axonweft');

    const files: FileEntry[] = [
      { path: 'src/App.tsx', name: 'App.tsx', isDir: false, depth: 1, isAxonweft: false },
      { path: 'src/main.tsx', name: 'main.tsx', isDir: false, depth: 1, isAxonweft: false },
    ];
    const workflows: WorkflowCanvas[] = [
      {
        id: 'wf-main',
        name: 'Main',
        description: '',
        createdAt: '2026-12-30T00:00:00Z',
        updatedAt: '2026-12-30T00:00:00Z',
        graph: { schemaVersion: '1.0', nodes: [], edges: [] },
      },
      {
        id: 'wf-auth',
        name: 'Auth Flow',
        description: '',
        createdAt: '2026-12-30T00:00:00Z',
        updatedAt: '2026-12-30T00:00:00Z',
        graph: {
          schemaVersion: '1.0',
          nodes: [
            {
              id: 'n-login',
              type: 'node',
              title: 'Login',
              tag: 'AUTH',
              contract: '',
              x: 0,
              y: 0,
              runState: 'idle',
            },
          ],
          edges: [],
        },
      },
    ];
    const sessions: ChatSession[] = [
      {
        id: 'sess-1',
        title: 'Chat 1',
        messages: [],
        taggedSkills: [],
        taggedFiles: [],
        taggedNodeIds: [],
        sessionIds: {},
        contextUsed: 0,
        contextSize: 200000,
        sessionInputTokens: 0,
        sessionOutputTokens: 0,
        sessionCostUsd: 0,
        turns: 0,
        createdAt: '2026-12-30T00:00:00Z',
        updatedAt: '2026-12-30T00:00:00Z',
      },
      {
        id: 'sess-2',
        title: 'Auth refactor',
        messages: [],
        taggedSkills: [],
        taggedFiles: [],
        taggedNodeIds: [],
        sessionIds: {},
        contextUsed: 0,
        contextSize: 200000,
        sessionInputTokens: 0,
        sessionOutputTokens: 0,
        sessionCostUsd: 0,
        turns: 0,
        createdAt: '2026-12-30T00:00:00Z',
        updatedAt: '2026-12-30T00:00:00Z',
      },
    ];

    const restored = reconcileRestoredWorkspaceState({
      files,
      workflows,
      defaultWorkflowId: 'wf-main',
      sessions,
      saved: {
        version: 1,
        updatedAt: '2026-12-30T01:00:00Z',
        activeWorkflowId: 'wf-auth',
        selectedNodeId: 'n-login',
        selectedNodeIds: ['n-login', 'n-deleted'],
        activeChatSessionId: 'sess-2',
        openFilePaths: ['src/main.tsx', 'src/deleted.ts', 'src/App.tsx'],
        selectedFilePath: 'src/main.tsx',
        unsavedEditorDrafts: {
          'src/main.tsx': '// unsaved edit',
          'src/deleted.ts': '// stale draft',
        },
        showMinimap: true,
        fileFilter: 'App',
      },
    });

    expect(restored.activeWorkflowId).toBe('wf-auth');
    expect(restored.selectedNodeId).toBe('n-login');
    expect(restored.selectedNodeIds).toEqual(['n-login']);
    expect(restored.activeChatSessionId).toBe('sess-2');
    expect(restored.openFilePaths).toEqual(['src/main.tsx', 'src/App.tsx']);
    expect(restored.selectedFilePath).toBe('src/main.tsx');
    expect(restored.unsavedEditorDrafts).toEqual({ 'src/main.tsx': '// unsaved edit' });
    expect(restored.showMinimap).toBe(true);
    expect(restored.fileFilter).toBe('App');
  });
});
