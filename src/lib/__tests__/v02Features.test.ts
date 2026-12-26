import { describe, expect, it } from 'vitest';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

describe('Axonweft v0.2.0 layout profiles & workspace orchestration store', () => {
  it('saves, applies, and deletes named workspace layout profiles', () => {
    const store = useLayoutStore.getState();
    store.applyPreset('prReview');
    expect(useLayoutStore.getState().activePreset).toBe('prReview');
    expect(useLayoutStore.getState().panels.editor.open).toBe(true);
    expect(useLayoutStore.getState().panels.chat.open).toBe(true);

    store.saveNamedProfile('My Review Setup');
    const saved = useLayoutStore.getState().savedProfiles;
    const found = saved.find((p) => p.name === 'My Review Setup');
    expect(found).toBeDefined();

    store.applyPreset('focus');
    expect(useLayoutStore.getState().panels.editor.open).toBe(false);

    store.applyNamedProfile(found!.id);
    expect(useLayoutStore.getState().panels.editor.open).toBe(true);

    store.deleteNamedProfile(found!.id);
    expect(useLayoutStore.getState().savedProfiles.some((p) => p.id === found!.id)).toBe(false);
  });

  it('forks chat sessions cleanly from any historical message', () => {
    const now = new Date().toISOString();
    useWorkspaceStore.setState({
      chatSessions: [
        {
          id: 's1',
          title: 'Main Chat',
          createdAt: now,
          updatedAt: now,
          messages: [
            { id: 'm1', timestamp: now, role: 'user', text: 'First', activitySteps: [] },
            { id: 'm2', timestamp: now, role: 'assistant', text: 'Reply 1', activitySteps: [] },
            { id: 'm3', timestamp: now, role: 'user', text: 'Second', activitySteps: [] },
          ],
          sessionIds: {},
          taggedSkills: ['rust'],
          taggedFiles: ['src/App.tsx'],
          taggedNodeIds: [],
          contextUsed: 0,
          contextSize: 0,
          sessionInputTokens: 0,
          sessionOutputTokens: 0,
          sessionCostUsd: 0,
          turns: 1,
        },
      ],
      activeChatSessionId: 's1',
    });

    useWorkspaceStore.getState().forkChatSessionFromMessage('m2');
    const state = useWorkspaceStore.getState();
    expect(state.chatSessions.length).toBe(2);
    expect(state.activeChatSessionId).not.toBe('s1');
    expect(state.chat.map((m) => m.id)).toEqual(['m1', 'm2']);
    const forked = state.chatSessions.find((s) => s.id === state.activeChatSessionId);
    expect(forked?.forkedFromSessionId).toBe('s1');
    expect(forked?.taggedFiles).toEqual(['src/App.tsx']);
  });

  it('manages workflow variables, context frames, and heatmap toggle', () => {
    useWorkspaceStore.setState({
      rootPath: 'C:/tmp/axonweft-test',
      graph: { schemaVersion: '1.0', nodes: [], edges: [], frames: [], variables: [] },
      workflows: [
        {
          id: 'wf-main',
          name: 'Main',
          description: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          graph: { schemaVersion: '1.0', nodes: [], edges: [], frames: [], variables: [] },
        },
      ],
      activeWorkflowId: 'wf-main',
    });

    useWorkspaceStore.getState().upsertWorkflowVariable({
      key: 'module',
      description: 'Target module',
      defaultValue: 'auth',
      value: 'billing',
    });
    expect(useWorkspaceStore.getState().graph?.variables?.[0]?.value).toBe('billing');

    useWorkspaceStore.getState().addFlowFrame('Local Privacy Zone');
    const frames = useWorkspaceStore.getState().graph?.frames ?? [];
    expect(frames.length).toBe(1);
    expect(frames[0].title).toBe('Local Privacy Zone');

    useWorkspaceStore.getState().updateFlowFrame(frames[0].id, { localOnly: true });
    expect(useWorkspaceStore.getState().graph?.frames?.[0]?.localOnly).toBe(true);

    useWorkspaceStore.getState().toggleHeatmap();
    expect(useWorkspaceStore.getState().heatmapEnabled).toBe(true);
  });
});
